import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
const identity='http://127.0.0.1:4193',trust='http://127.0.0.1:4194',messenger='http://127.0.0.1:4196';
const children=[];
async function start(args,env,health){
 const child=spawn(process.execPath,args,{env:{...process.env,...env},stdio:'inherit'});
 children.push(child);
 for(let i=0;i<100;i++){
  if(child.exitCode!==null)throw new Error('Service exited');
  try{if((await fetch(health)).ok)return;}catch{}
  await new Promise(r=>setTimeout(r,200));
 }throw new Error('Startup timeout');
}
before(async()=>{
 await start(['../identity/dist/main.js'],{PORT:'4193',HOST:'127.0.0.1',SERVICE_KEY_TRUST:'a'.repeat(64),SUBJECT_KEY:'b'.repeat(64),SERVICE_KEY_MESSENGER:'f'.repeat(64)},identity+'/v1/health');
 await start(['../trust/src/main.mjs'],{PORT:'4194',HOST:'127.0.0.1',DATABASE_URL:process.env.TRUST_DATABASE_URL,IDENTITY_URL:identity,IDENTITY_TRUST_KEY:'a'.repeat(64),CALLER_KEY_MESSENGER:'c'.repeat(64)},trust+'/health');
 await start(['src/main.mjs'],{PORT:'4196',HOST:'127.0.0.1',DATABASE_URL:process.env.MESSENGER_DATABASE_URL,IDENTITY_URL:identity,TRUST_URL:trust,IDENTITY_MESSENGER_KEY:'f'.repeat(64),TRUST_MESSENGER_KEY:'c'.repeat(64),NODE_ENV:'test',ALLOW_UNVERIFIED_DEV:'true'},messenger+'/health');
});
after(async()=>{await Promise.all(children.map(c=>c.exitCode!==null?Promise.resolve():new Promise(r=>{c.once('exit',r);c.kill();})));});
async function call(base,method,path,body,token,profile){
 const r=await fetch(base+path,{method,headers:{...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{}),...(profile?{'x-profile-id':profile}:{})},body:body?JSON.stringify(body):undefined});
 return {status:r.status,data:r.status===204?null:await r.json()};
}
async function account(){
 const email=randomUUID()+'@example.test',password='test-password-12345';
 const reg=await call(identity,'POST','/v1/auth/register',{email,password,displayName:'Test'});
 assert.equal(reg.status,201);
 const login=await call(identity,'POST','/v1/auth/login',{email,password});
 assert.equal(login.status,200);return {id:reg.data.profileId,token:login.data.accessToken};
}
test('membership, threads, likes, highlights and account ban',async()=>{
 const a=await account(),b=await account();
 const alias=await call(identity,'POST','/v1/profiles',{displayName:'Alias'},b.token);
 assert.equal(alias.status,201);const alt=alias.data.id;
 const group=await call(messenger,'POST','/v1/messenger/groups',{name:'Test group'},a.token,a.id);
 assert.equal(group.status,201);
 const p='/v1/messenger/groups/'+group.data.id;
 assert.equal((await call(messenger,'GET',p+'/messages',null,b.token,alt)).status,404);
 assert.equal((await call(messenger,'POST',p+'/join',null,b.token,alt)).status,204);
 assert.equal((await call(messenger,'POST',p+'/join',null,b.token,b.id)).status,409);
 const msg=await call(messenger,'POST',p+'/messages',{text:'Hello group'},a.token,a.id);
 assert.equal(msg.status,201);assert.ok(!('author_subject' in msg.data));
 const q=p+'/messages/'+msg.data.id;
 assert.equal((await call(messenger,'PUT',q+'/like',null,b.token,alt)).status,204);
 assert.equal((await call(messenger,'PUT',q+'/like',null,b.token,alt)).status,204);
 const reply=await call(messenger,'POST',q+'/replies',{text:'Hello'},b.token,alt);
 assert.equal(reply.status,201);
 const root=await call(messenger,'GET',p+'/messages',null,a.token,a.id);
 assert.equal(root.data.items.length,1);assert.equal(root.data.items[0].likes,1);assert.equal(root.data.items[0].replies,1);
 assert.equal((await call(messenger,'GET',q+'/replies',null,a.token,a.id)).data.items[0].id,reply.data.id);
 assert.equal((await call(messenger,'GET',p+'/highlights',null,a.token,a.id)).data.items[0].id,msg.data.id);
 assert.equal((await call(messenger,'POST',p+'/bans/add',{targetProfileId:a.id},b.token,alt)).status,403);
 assert.equal((await call(messenger,'POST',p+'/bans/add',{targetProfileId:alt},a.token,a.id)).status,204);
 assert.equal((await call(messenger,'GET',p+'/messages',null,b.token,alt)).status,403);
 assert.equal((await call(messenger,'POST',p+'/join',null,b.token,b.id)).status,403);
 assert.equal((await call(messenger,'POST',p+'/bans/remove',{targetProfileId:alt},a.token,a.id)).status,204);
 assert.equal((await call(messenger,'GET',p+'/messages',null,b.token,alt)).status,200);
});

test('introductions, review queue, admin delegation and live collections',async()=>{
 const owner=await account(),newbie=await account(),admin=await account();
 const group=await call(messenger,'POST','/v1/messenger/groups',{name:'Moderated'},owner.token,owner.id);
 assert.equal(group.status,201);
 const p='/v1/messenger/groups/'+group.data.id;
 const as=(u,method,path,body=null)=>call(messenger,method,p+path,body,u.token,u.id);
 assert.equal((await as(admin,'POST','/join')).status,204);
 assert.equal((await as(owner,'PUT','/members/'+admin.id+'/role',{role:'admin'})).status,204);
 assert.equal((await as(admin,'PUT','/settings',{presentationRequired:true,moderationMode:'review'})).status,204);
 assert.equal((await as(newbie,'POST','/join')).status,204);
 assert.equal((await as(newbie,'GET','/settings')).data.presentationState,'pending');
 assert.equal((await as(newbie,'GET','/messages')).status,403);
 assert.equal((await as(newbie,'PUT','/presentation',{text:'First introduction'})).status,204);
 const pending=await as(admin,'GET','/moderation/presentations');
 assert.equal(pending.data.items[0].text,'First introduction');
 assert.equal((await as(newbie,'PUT','/presentation',{text:'Updated introduction'})).status,204);
 assert.equal((await as(admin,'POST','/moderation/presentations/'+newbie.id,{decision:'approved',text:'First introduction'})).status,409);
 assert.equal((await as(admin,'POST','/moderation/presentations/'+newbie.id,{decision:'rejected',text:'Updated introduction'})).status,204);
 assert.equal((await as(newbie,'POST','/messages',{text:'Not yet'})).status,403);
 assert.equal((await as(newbie,'PUT','/presentation',{text:'Approved intro'})).status,204);
 assert.equal((await as(admin,'POST','/moderation/presentations/'+newbie.id,{decision:'approved',text:'Approved intro'})).status,204);
 assert.equal((await as(newbie,'GET','/presentations')).data.items[0].text,'Approved intro');
 assert.equal((await as(newbie,'GET','/moderation/messages')).status,403);
 const msg=await as(newbie,'POST','/messages',{text:'Photography club'});
 assert.equal(msg.status,201);assert.equal(msg.data.reviewState,'pending');
 assert.equal((await as(owner,'GET','/messages')).data.items.length,0);
 assert.equal((await as(owner,'PUT','/messages/'+msg.data.id+'/like')).status,404);
 assert.equal((await as(newbie,'GET','/my-pending')).data.items[0].id,msg.data.id);
 assert.equal((await as(admin,'GET','/moderation/messages')).data.items[0].id,msg.data.id);
 const col=await as(admin,'POST','/collections',{name:'Photography',kind:'keyword',keyword:'photography'});
 assert.equal(col.status,201);
 assert.equal((await as(owner,'GET','/collections/'+col.data.id)).data.items.length,0);
 assert.equal((await as(admin,'POST','/moderation/messages/'+msg.data.id,{decision:'approved'})).status,204);
 assert.equal((await as(owner,'GET','/collections/'+col.data.id)).data.items[0].id,msg.data.id);
 const other=await as(owner,'POST','/messages',{text:'Unrelated'});
 assert.equal(other.data.reviewState,'approved');
 assert.equal((await as(owner,'GET','/collections/'+col.data.id)).data.items.length,1);
 const rejected=await as(newbie,'POST','/messages',{text:'Photography rejected'});
 assert.equal((await as(admin,'POST','/moderation/messages/'+rejected.data.id,{decision:'rejected'})).status,204);
 assert.equal((await as(owner,'GET','/messages')).data.items.length,2);
 assert.equal((await as(newbie,'POST','/collections',{name:'No',kind:'text',keyword:null})).status,403);
 assert.equal((await as(admin,'DELETE','/collections/'+col.data.id)).status,204);
 assert.equal((await as(owner,'GET','/messages')).data.items.length,2);
});
