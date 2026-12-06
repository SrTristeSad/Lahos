import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {Pool} from 'pg';
import {bootstrapOwner} from '../src/security.mjs';
import {createAdmin} from '../src/app.mjs';
import {createGateway} from '../../gateway/src/gateway.mjs';
test('separate admin auth, roles, audit and revocation',async()=>{
 const pool=new Pool({connectionString:process.env.ADMIN_DATABASE_URL});
 const owner=await bootstrapOwner(pool,'owner','test-owner-password-123');
 await assert.rejects(bootstrapOwner(pool,'another','test-owner-password-123'),e=>e.status===409);
 const app=await createAdmin({pool}),server=app.listen(0,'127.0.0.1');await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port;
 const gateway=createGateway();gateway.listen(0,'127.0.0.1');await once(gateway,'listening');
 async function call(method,path,body,token){
  const response=await fetch(base+'/admin/v1'+path,{method,headers:{...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});
  return {status:response.status,data:response.status===204?null:await response.json()};
 }
 try{
  assert.equal((await call('GET','/me',null,'a'.repeat(64))).status,401);
  assert.equal((await fetch('http://127.0.0.1:'+gateway.address().port+'/admin/v1/me')).status,404);
  assert.equal((await call('POST','/auth/login',{username:'owner',password:'incorrect-password-123'})).status,401);
  const login=await call('POST','/auth/login',{username:'owner',password:'test-owner-password-123'});
  assert.equal(login.status,200);const token=login.data.accessToken;assert.match(token,/^admin_[a-f0-9]{64}$/);assert.equal(login.data.expiresIn,7200);
  assert.equal((await call('GET','/me',null,token)).data.id,owner.id);
  assert.equal((await call('POST','/administrators',{username:'second-owner',password:'test-admin-password-123',role:'owner'},token)).status,400);
  const mod=await call('POST','/administrators',{username:'mod',password:'test-admin-password-123',role:'moderator'},token);
  const aud=await call('POST','/administrators',{username:'audit',password:'test-admin-password-123',role:'auditor'},token);
  assert.equal(mod.status,201);assert.equal(aud.status,201);assert.ok(!('password_hash' in mod.data));
  const mt=(await call('POST','/auth/login',{username:'mod',password:'test-admin-password-123'})).data.accessToken;
  const at=(await call('POST','/auth/login',{username:'audit',password:'test-admin-password-123'})).data.accessToken;
  assert.equal((await call('GET','/administrators',null,mt)).status,403);
  assert.equal((await call('GET','/audit',null,mt)).status,403);
  assert.equal((await call('GET','/audit',null,at)).status,200);
  assert.equal((await call('PUT','/administrators/'+owner.id+'/disable',null,token)).status,400);
  assert.equal((await call('PUT','/administrators/'+mod.data.id+'/disable',null,token)).status,204);
  assert.equal((await call('GET','/me',null,mt)).status,401);
  assert.equal((await call('POST','/auth/login',{username:'mod',password:'test-admin-password-123'})).status,401);
  const logs=await call('GET','/audit',null,at);
  assert.ok(logs.data.items.some(x=>x.action==='administrator.disable'&&x.targetId===mod.data.id));
  assert.ok(logs.data.items.some(x=>x.action==='bootstrap'));
  assert.equal((await call('POST','/auth/logout',null,at)).status,204);
  assert.equal((await call('GET','/me',null,at)).status,401);
  for(let i=0;i<3;i++)assert.equal((await call('POST','/auth/login',{username:'owner',password:'incorrect-password-123'})).status,401);
  assert.equal((await call('POST','/auth/login',{username:'owner',password:'test-owner-password-123'})).status,429);
 }finally{
  await Promise.all([server,gateway].map(s=>new Promise(r=>s.close(r))));await pool.end();
 }
});
