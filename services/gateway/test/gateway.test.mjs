import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { createGateway } from '../src/gateway.mjs';
async function listen(server,t){
 server.listen(0,'127.0.0.1');await once(server,'listening');
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 return 'http://127.0.0.1:'+server.address().port;
}
test('routes identity and forwards authorization',async t=>{
 const upstream=await listen(http.createServer((req,res)=>{
  res.setHeader('content-type','application/json');res.end(JSON.stringify({path:req.url,auth:req.headers.authorization}));
 }),t);
 const base=await listen(createGateway({identityUrl:upstream}),t);
 const response=await fetch(base+'/v1/profiles',{headers:{authorization:'Bearer test'}});
 assert.equal(response.status,200);
 assert.deepEqual(await response.json(),{path:'/v1/profiles',auth:'Bearer test'});
 assert.ok(response.headers.get('x-request-id'));
});
test('rejects unknown routes',async t=>{
 const base=await listen(createGateway(),t);
 assert.equal((await fetch(base+'/internal/accounts')).status,404);
});
test('health does not depend on upstream',async t=>{
 const base=await listen(createGateway(),t);
 assert.equal((await fetch(base+'/health')).status,200);
});
test('rejects oversized request',async t=>{
 const base=await listen(createGateway(),t);
 const response=await fetch(base+'/v1/auth/login',{method:'POST',body:'x'.repeat(70000)});
 assert.equal(response.status,413);
});
test('handles upstream failure',async t=>{
 const upstream=await listen(http.createServer((req,res)=>{res.writeHead(500);res.end('private error');}),t);
 const base=await listen(createGateway({identityUrl:upstream}),t);
 const response=await fetch(base+'/v1/profiles');
 assert.equal(response.status,502);
 assert.deepEqual(await response.json(),{message:'Identity service unavailable'});
});


test('normal Gateway has no restricted-mode routes',async()=>{
 const gateway=createGateway();gateway.listen(0,'127.0.0.1');await new Promise(r=>gateway.once('listening',r));
 try{
  for(const path of ['/internal/v1/restricted-mode/unlock','/v1/restricted-mode/unlock','/internal/v1/restricted-mode/check','/internal/v1/restricted-mode/lock']){
   const response=await fetch('http://127.0.0.1:'+gateway.address().port+path,{method:'POST',headers:{'content-type':'application/json','x-service-key':'e'.repeat(64),'x-app-edition':'full'},body:'{}'});
   assert.equal(response.status,404);await response.text();
  }
 }finally{await new Promise(r=>gateway.close(r));}
});

test('account mail remains inaccessible through the public gateway',async t=>{
 let forwarded=0;
 const upstream=await listen(http.createServer((req,res)=>{forwarded++;res.writeHead(200).end('{}');}),t);
 const base=await listen(createGateway({identityUrl:upstream}),t);
 for(const [method,path] of [
  ['GET','/v1/auth/email-status'],
  ['POST','/v1/auth/email-code'],
  ['POST','/v1/auth/email-confirm'],
  ['POST','/v1/auth/recovery-request'],
  ['POST','/v1/auth/recovery-confirm'],
  ['POST','/internal/v1/deliver']
 ]){
  const res=await fetch(base+path,{method,headers:{'authorization':'Bearer '+'a'.repeat(64),'content-type':'application/json'},...(method==='POST'?{body:'{}'}:{})});
  assert.equal(res.status,404);await res.text();
 }
 assert.equal(forwarded,0);
});

test('MFA enrollment and completion remain private',async t=>{
 let forwarded=0;
 const upstream=await listen(http.createServer((req,res)=>{forwarded++;res.end('{}');}),t);
 const base=await listen(createGateway({identityUrl:upstream}),t);
 for(const [method,path] of [['GET','status'],['POST','begin'],['POST','confirm'],['POST','login'],['POST','disable'],['POST','replacement/begin'],['POST','replacement/confirm']]){
  const response=await fetch(base+'/v1/auth/mfa/'+path,{method,headers:{'content-type':'application/json'},...(method==='POST'?{body:'{}'}:{})});
  assert.equal(response.status,404);await response.text();
 }
 assert.equal(forwarded,0);
});

test('JSON response cap rejects declared and streamed oversized responses without forwarding partial content',async t=>{
 const upstream=await listen(http.createServer((req,res)=>{
  res.setHeader('content-type','application/json');
  const oversized='x'.repeat(1048577);
  if(req.url.endsWith('/health')){
   res.setHeader('content-length',Buffer.byteLength(oversized));
   res.end(oversized);
  }else{
   res.write('x'.repeat(524288));
   res.end('x'.repeat(524289));
  }
 }),t);
 const base=await listen(createGateway({identityUrl:upstream}),t);
 for(const path of ['/v1/health','/v1/profiles']){
  const response=await fetch(base+path);
  assert.equal(response.status,502);
  assert.deepEqual(await response.json(),{message:'Identity service unavailable'});
 }
});
test('JSON concurrency is bounded and health remains accessible',async t=>{
 let unblock,entered;
 const started=new Promise(resolve=>{entered=resolve;});
 const blocked=new Promise(resolve=>{unblock=resolve;});
 const upstream=await listen(http.createServer(async(req,res)=>{
  entered();await blocked;
  res.setHeader('content-type','application/json');res.end('{}');
 }),t);
 const base=await listen(createGateway({identityUrl:upstream,maxJsonInFlight:1,maxJsonPerService:1}),t);
 const first=fetch(base+'/v1/profiles');
 await started;
 try{
  const response=await fetch(base+'/v1/profiles');
  assert.equal(response.status,429);
  assert.equal(response.headers.get('retry-after'),'1');
  assert.equal((await fetch(base+'/health')).status,200);
 }finally{unblock();}
 assert.equal((await first).status,200);
 assert.equal((await fetch(base+'/v1/profiles')).status,200);
});
test('disconnect aborts the upstream response and frees the JSON slot',async t=>{
 let entered,closed;
 const started=new Promise(resolve=>{entered=resolve;});
 const disconnected=new Promise(resolve=>{closed=resolve;});
 const upstream=await listen(http.createServer((req,res)=>{
  if(req.url==='/v1/health'){res.end('{}');return;}
  res.on('close',closed);
  res.writeHead(200,{'content-type':'application/json'});
  res.write('{"pending":');entered();
 }),t);
 const base=await listen(createGateway({identityUrl:upstream,maxJsonInFlight:1,maxJsonPerService:1}),t);
 const request=http.get(base+'/v1/profiles');
 request.on('error',()=>{});
 await started;request.destroy();
 await Promise.race([disconnected,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(new Error('Upstream not cancelled')),2000);timer.unref();})]);
 let status=429;
 for(let i=0;i<20&&status===429;i++){
  const response=await fetch(base+'/v1/health');
  status=response.status;await response.text();
  if(status===429)await new Promise(resolve=>setTimeout(resolve,25));
 }
 assert.equal(status,200);
});
