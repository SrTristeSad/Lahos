import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
const identity='http://127.0.0.1:4193',trust='http://127.0.0.1:4194';
const keys={social:'c'.repeat(64),messenger:'d'.repeat(64),channels:'e'.repeat(64)};
const children=[];
async function start(args,env,health){
 const child=spawn(process.execPath,args,{env:{...process.env,...env},stdio:'inherit'});
 children.push(child);
 for(let i=0;i<100;i++){
  if(child.exitCode!==null)throw new Error('Service exited');
  try{if((await fetch(health)).ok)return;}catch{}
  await new Promise(r=>setTimeout(r,200));
 }
 throw new Error('Startup timeout');
}
before(async()=>{
 await start(['../identity/dist/main.js'],{PORT:'4193',HOST:'127.0.0.1',SERVICE_KEY_TRUST:'a'.repeat(64),SUBJECT_KEY:'b'.repeat(64)},identity+'/v1/health');
 await start(['src/main.mjs'],{PORT:'4194',HOST:'127.0.0.1',DATABASE_URL:process.env.TRUST_DATABASE_URL,IDENTITY_URL:identity,IDENTITY_TRUST_KEY:'a'.repeat(64),CALLER_KEY_SOCIAL:keys.social,CALLER_KEY_MESSENGER:keys.messenger,CALLER_KEY_CHANNELS:keys.channels},trust+'/health');
});
after(async()=>{await Promise.all(children.map(child=>child.exitCode!==null?Promise.resolve():new Promise(r=>{child.once('exit',r);child.kill();})));});
async function post(base,path,body,token,headers={}){
 const res=await fetch(base+path,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{}),...headers},body:JSON.stringify(body)});
 return {status:res.status,data:res.status===204?null:await res.json()};
}
async function account(){
 const email=randomUUID()+'@example.test',password='test-password-12345';
 const reg=await post(identity,'/v1/auth/register',{email,password,displayName:'Test'});
 assert.equal(reg.status,201);
 const login=await post(identity,'/v1/auth/login',{email,password});
 assert.equal(login.status,200);
 return {id:reg.data.profileId,token:login.data.accessToken};
}
const invoke=(caller,path,body,token,key=keys[caller])=>post(trust,'/internal/v1/'+path,body,token,{'x-service-name':caller,'x-service-key':key});
test('account restrictions survive alias deletion; callers isolated',async()=>{
 const a=await account(),b=await account();
 const alias=await post(identity,'/v1/profiles',{displayName:'Alias'},b.token);
 assert.equal(alias.status,201);
 const aliasId=alias.data.id,resourceId=randomUUID();
 const ban={actorProfileId:a.id,targetProfileId:aliasId,resourceId};
 assert.equal((await invoke('messenger','bans/add',ban,a.token,'0'.repeat(64))).status,401);
 assert.equal((await invoke('social','bans/add',ban,a.token)).status,403);
 assert.equal((await invoke('messenger','bans/add',ban,b.token)).status,404);
 assert.equal((await invoke('messenger','bans/add',ban,a.token)).status,204);
 assert.deepEqual((await invoke('messenger','bans/check',{actorProfileId:b.id,resourceId},b.token)).data,{restricted:true});
 assert.deepEqual((await invoke('channels','bans/check',{actorProfileId:b.id,resourceId},b.token)).data,{restricted:false});
 const deleted=await fetch(identity+'/v1/profiles/'+aliasId,{method:'DELETE',headers:{authorization:'Bearer '+b.token}});
 assert.equal(deleted.status,204);
 const replacement=await post(identity,'/v1/profiles',{displayName:'Replacement'},b.token);
 assert.equal(replacement.status,201);
 assert.deepEqual((await invoke('messenger','bans/check',{actorProfileId:replacement.data.id,resourceId},b.token)).data,{restricted:true});
 assert.equal((await invoke('messenger','bans/remove',ban,a.token)).status,204);
 assert.deepEqual((await invoke('messenger','bans/check',{actorProfileId:b.id,resourceId},b.token)).data,{restricted:false});
 const block={actorProfileId:a.id,targetProfileId:aliasId};
 assert.equal((await invoke('social','blocks/add',block,a.token)).status,204);
 assert.deepEqual((await invoke('messenger','blocks/check',{actorProfileId:replacement.data.id,targetProfileId:a.id},b.token)).data,{restricted:true});
 assert.equal((await invoke('social','blocks/remove',{actorProfileId:a.id,targetProfileId:b.id},a.token)).status,204);
 assert.deepEqual((await invoke('social','blocks/check',{actorProfileId:a.id,targetProfileId:b.id},a.token)).data,{restricted:false});
});
