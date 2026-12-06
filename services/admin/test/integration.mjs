import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {bootstrapOwner} from '../src/security.mjs';
import {createAdmin} from '../src/app.mjs';
import {createGateway} from '../../gateway/src/gateway.mjs';
test('separate admin auth, roles, audit and revocation',async()=>{
 const pool=new Pool({connectionString:process.env.ADMIN_DATABASE_URL});
 const owner=await bootstrapOwner(pool,'owner','test-owner-password-123');
 await assert.rejects(bootstrapOwner(pool,'another','test-owner-password-123'),e=>e.status===409);
 const identity='http://127.0.0.1:4201',key='d'.repeat(64);
 const child=spawn(process.execPath,['../identity/dist/main.js'],{env:{...process.env,HOST:'127.0.0.1',PORT:'4201',SERVICE_KEY_ADMIN:key,SUBJECT_KEY:'b'.repeat(64),SERVICE_KEY_MESSENGER:'c'.repeat(64)},stdio:'inherit'});
 const app=await createAdmin({pool,identityUrl:identity,identityKey:key}),server=app.listen(0,'127.0.0.1');await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port;
 const gateway=createGateway();gateway.listen(0,'127.0.0.1');await once(gateway,'listening');
 async function call(method,path,body,token){
  const response=await fetch(base+'/admin/v1'+path,{method,headers:{...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});
  return {status:response.status,data:response.status===204?null:await response.json()};
 }
 try{
  let healthy=false;
  for(let i=0;i<100;i++){if(child.exitCode!==null)throw new Error('Identity exited');try{if((await fetch(identity+'/v1/health')).ok){healthy=true;break;}}catch{}await new Promise(r=>setTimeout(r,150));}
  assert.ok(healthy);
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
  const email=randomUUID()+'@example.test',password='test-social-password-123';
  async function social(method,path,body,token){
   const response=await fetch(identity+path,{method,headers:{...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});
   return {status:response.status,data:response.status===204?null:await response.json()};
  }
  const registered=await social('POST','/v1/auth/register',{email,password,displayName:'Synthetic'});assert.equal(registered.status,201);
  const pub=registered.data.profileId;
  const login1=await social('POST','/v1/auth/login',{email,password});assert.equal(login1.status,200);const old=login1.data.accessToken;
  const alias=await social('POST','/v1/profiles',{displayName:'Alias'},old);assert.equal(alias.status,201);
  const login2=await social('POST','/v1/auth/login',{email,password});assert.equal(login2.status,200);
  const op={operationId:randomUUID(),targetProfileId:alias.data.id,action:'suspend',reason:'Synthetic moderation test'};
  assert.equal((await call('POST','/penalties',op,mt)).status,401);
  const auditorLogin=await call('POST','/auth/login',{username:'audit',password:'test-admin-password-123'});assert.equal(auditorLogin.status,200);
  assert.equal((await call('POST','/penalties',op,auditorLogin.data.accessToken)).status,403);
  const suspend=await call('POST','/penalties',op,token);assert.equal(suspend.status,200);assert.equal(suspend.data.state,'applied');
  assert.equal((await social('GET','/v1/profiles',null,old)).status,401);
  assert.equal((await social('GET','/v1/profiles',null,login2.data.accessToken)).status,401);
  assert.equal((await social('POST','/v1/auth/login',{email,password})).status,401);
  const target=await fetch(identity+'/internal/v1/messenger-target',{method:'POST',headers:{'content-type':'application/json','x-service-key':'c'.repeat(64)},body:JSON.stringify({profileId:pub})});assert.equal(target.status,404);
  const untrusted=await fetch(identity+'/internal/v1/account-penalty',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({operationId:randomUUID(),profileId:pub,administratorId:owner.id,action:'reinstate',reason:'Unauthorized test'})});assert.equal(untrusted.status,401);
  const restore=await call('POST','/penalties',{operationId:randomUUID(),targetProfileId:pub,action:'reinstate',reason:'Synthetic appeal accepted'},token);assert.equal(restore.status,200);assert.equal(restore.data.resultSuspended,false);
  assert.equal((await call('POST','/penalties',op,token)).status,200);
  assert.equal((await call('POST','/penalties',{...op,reason:'Changed reason test'},token)).status,409);
  const newLogin=await social('POST','/v1/auth/login',{email,password});assert.equal(newLogin.status,200);
  assert.equal((await social('GET','/v1/profiles',null,old)).status,401);
  const history=await call('GET','/penalties',null,auditorLogin.data.accessToken);assert.equal(history.status,200);assert.equal(history.data.items.length,2);assert.ok(history.data.items.every(x=>!('accountId' in x)));
  for(let i=0;i<3;i++)assert.equal((await call('POST','/auth/login',{username:'owner',password:'incorrect-password-123'})).status,401);
  assert.equal((await call('POST','/auth/login',{username:'owner',password:'test-owner-password-123'})).status,429);
 }finally{
  await Promise.all([server,gateway].map(s=>new Promise(r=>s.close(r))));await pool.end();
  if(child.exitCode===null)await new Promise(r=>{child.once('exit',r);child.kill();});
 }
});
