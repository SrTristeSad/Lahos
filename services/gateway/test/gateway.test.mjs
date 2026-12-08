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
