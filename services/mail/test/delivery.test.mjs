import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createMail} from '../src/server.mjs';
import {createRelay,message,validate} from '../src/delivery.mjs';

const key='a'.repeat(64);
const fixture={deliveryId:'00000000-0000-4000-8000-000000000001',purpose:'verify-email',to:'fixture@example.test',code:'12345678',expiresInMinutes:10};
async function withServer(options,fn){
 const server=createMail(options);
 server.listen(0,'127.0.0.1');
 await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port;
 try{await fn(base);}finally{await new Promise(resolve=>server.close(resolve));}
}
function send(base,input=fixture,secret=key){
 return fetch(base+'/internal/v1/deliver',{method:'POST',headers:{'content-type':'application/json','x-service-key':secret},body:JSON.stringify(input)});
}
test('disabled transport fails closed and internal route requires credentials',async()=>{
 await withServer({serviceKey:key},async base=>{
  assert.equal((await send(base,fixture,'b'.repeat(64))).status,401);
  assert.equal((await send(base)).status,503);
  assert.equal((await fetch(base+'/v1/mail')).status,404);
  assert.deepEqual(await (await fetch(base+'/health')).json(),{status:'ok',service:'mail',deliveryConfigured:false});
 });
});
test('fixed template, strict shape, no code or address in response',async()=>{
 const deliveries=[];
 await withServer({serviceKey:key,deliver:async value=>deliveries.push(message(value))},async base=>{
  for(const bad of [{...fixture,text:'arbitrary'},{...fixture,to:'a@example.test\r\nBcc: b@example.test'},{...fixture,code:'1234'},{...fixture,expiresInMinutes:60}]){
   assert.equal((await send(base,bad)).status,400);
  }
  const res=await send(base);
  assert.equal(res.status,202);
  assert.deepEqual(await res.json(),{accepted:true,deliveryId:fixture.deliveryId});
  assert.equal(deliveries.length,1);
  assert.equal(deliveries[0].to,fixture.to);
  assert.ok(deliveries[0].text.includes(fixture.code));
  assert.throws(()=>validate({...fixture,purpose:'arbitrary'}));
 });
});
test('relay requires HTTPS, uses fixed request and does not expose provider failures',async()=>{
 assert.throws(()=>createRelay({url:'http://example.test',token:'a'.repeat(32)}));
 assert.equal(createRelay({}),null);
 let calls=0;
 const deliver=createRelay({url:'https://relay.example.test/deliver',token:'b'.repeat(32),fetcher:async(url,opts)=>{
  calls++;
  assert.equal(url.toString(),'https://relay.example.test/deliver');
  assert.equal(opts.redirect,'error');
  assert.equal(opts.headers['idempotency-key'],fixture.deliveryId);
  assert.equal(opts.headers.authorization,'Bearer '+'b'.repeat(32));
  assert.deepEqual(JSON.parse(opts.body),message(fixture));
  return new Response('private provider detail',{status:502});
 }});
 await assert.rejects(deliver(fixture),{message:'Delivery unavailable',status:503});
 assert.equal(calls,1);
});
test('parallel duplicate and bounded delivery attempts',async()=>{
 let release;
 const waiting=new Promise(resolve=>{release=resolve;});
 let entered;
 const started=new Promise(resolve=>{entered=resolve;});
 await withServer({serviceKey:key,deliver:async()=>{entered();await waiting;}},async base=>{
  const first=send(base);
  await started;
  try{assert.equal((await send(base)).status,409);}
  finally{release();}
  assert.equal((await first).status,202);
 });
 let count=0;
 await withServer({serviceKey:key,deliver:async()=>{count++;},clock:()=>0},async base=>{
  for(let i=0;i<30;i++)assert.equal((await send(base)).status,202);
  assert.equal((await send(base)).status,429);
  assert.equal(count,30);
 });
});
