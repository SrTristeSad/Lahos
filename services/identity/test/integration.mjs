import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
const base='http://127.0.0.1:4191/v1';
let child;
before(async()=>{
 child=spawn(process.execPath,['dist/main.js'],{env:{...process.env,PORT:'4191',HOST:'127.0.0.1',SERVICE_KEY_TRUST:'a'.repeat(64),SUBJECT_KEY:'b'.repeat(64)},stdio:'inherit'});
 for(let i=0;i<100;i++){
  if(child.exitCode!==null) throw new Error('Identity exited');
  try{if((await fetch(base+'/health')).ok)return;}catch{}
  await new Promise(r=>setTimeout(r,200));
 }
 throw new Error('Identity did not become ready');
});
after(async()=>{if(child && child.exitCode===null){const exited=new Promise(r=>child.once('exit',r));child.kill();await exited;}});
async function call(method,path,body,token){
 const res=await fetch(base+path,{method,headers:{...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});
 return {status:res.status,data:res.status===204?null:await res.json()};
}
test('account lifecycle, profile limits, isolation and revocation',async()=>{
 const password='test-password-strong-123';
 const make=async()=>{
  const email=randomUUID()+'@example.test';
  const registration=await call('POST','/auth/register',{email,password,displayName:'Public'});
  assert.equal(registration.status,201);
  assert.equal(registration.data.ageVerified,false);
  assert.equal((await call('POST','/auth/login',{email,password:'incorrect-password'})).status,401);
  const login=await call('POST','/auth/login',{email,password});
  assert.equal(login.status,200);
  return {token:login.data.accessToken,id:registration.data.profileId};
 };
 const a=await make(),b=await make();
 const resolve=async(profileId,key,token)=>fetch('http://127.0.0.1:4191/internal/v1/resolve-profile',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token,'x-service-name':'trust','x-service-key':key},body:JSON.stringify({profileId})});
 assert.equal((await resolve(a.id,'c'.repeat(64),a.token)).status,401);
 assert.equal((await resolve(b.id,'a'.repeat(64),a.token)).status,404);
 const principal=await (await resolve(a.id,'a'.repeat(64),a.token)).json();
 assert.equal(principal.profileId,a.id);
 assert.equal(principal.ageVerified,false);
 assert.ok(!('accountId' in principal));
 assert.equal((await call('GET','/profiles')).status,401);
 const initial=await call('GET','/profiles',null,a.token);
 assert.equal(initial.data.length,1);
 assert.equal(initial.data[0].id,a.id);
 assert.equal(initial.data[0].interaction_default,true);
 assert.ok(!('account_id' in initial.data[0]));
 const results=await Promise.all([1,2,3].map(i=>call('POST','/profiles',{displayName:'Alias '+i},a.token)));
 assert.deepEqual(results.map(r=>r.status).sort(),[201,201,409]);
 const alias=results.find(r=>r.status===201).data.id;
 assert.equal((await (await resolve(alias,'a'.repeat(64),a.token)).json()).subject,principal.subject);
 assert.equal((await call('PUT','/preferences/interaction-profile',{profileId:alias},b.token)).status,404);
 assert.equal((await call('DELETE','/profiles/'+alias,null,b.token)).status,404);
 assert.equal((await call('PUT','/preferences/interaction-profile',{profileId:alias},a.token)).status,200);
 assert.equal((await call('DELETE','/profiles/'+a.id,null,a.token)).status,400);
 assert.equal((await call('DELETE','/profiles/'+alias,null,a.token)).status,204);
 const profiles=await call('GET','/profiles',null,a.token);
 assert.equal(profiles.data.length,2);
 assert.equal(profiles.data.find(p=>p.id===a.id).interaction_default,true);
 const replacement=await call('POST','/profiles',{displayName:'New alias'},a.token);
 assert.equal(replacement.status,201);
 assert.notEqual(replacement.data.id,alias);
 assert.equal((await call('POST','/auth/logout',null,a.token)).status,204);
 assert.equal((await call('GET','/profiles',null,a.token)).status,401);
});

test('login attempt limit applies to unknown accounts',async()=>{
 const email=randomUUID()+'@example.test';
 for(let i=0;i<5;i++) assert.equal((await call('POST','/auth/login',{email,password:'invalid-password'})).status,401);
 assert.equal((await call('POST','/auth/login',{email,password:'invalid-password'})).status,429);
});
