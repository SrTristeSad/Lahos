import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
const identity='http://127.0.0.1:4193',trust='http://127.0.0.1:4194',channels='http://127.0.0.1:4197';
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
 await start(['../identity/dist/main.js'],{PORT:'4193',HOST:'127.0.0.1',SERVICE_KEY_TRUST:'a'.repeat(64),SUBJECT_KEY:'b'.repeat(64),SERVICE_KEY_CHANNELS:'f'.repeat(64)},identity+'/v1/health');
 await start(['../trust/src/main.mjs'],{PORT:'4194',HOST:'127.0.0.1',DATABASE_URL:process.env.TRUST_DATABASE_URL,IDENTITY_URL:identity,IDENTITY_TRUST_KEY:'a'.repeat(64),CALLER_KEY_CHANNELS:'c'.repeat(64)},trust+'/health');
 await start(['src/main.mjs'],{PORT:'4197',HOST:'127.0.0.1',DATABASE_URL:process.env.CHANNELS_DATABASE_URL,IDENTITY_URL:identity,TRUST_URL:trust,IDENTITY_CHANNELS_KEY:'f'.repeat(64),TRUST_CHANNELS_KEY:'c'.repeat(64),NODE_ENV:'test',ALLOW_UNVERIFIED_DEV:'true'},channels+'/health');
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
test('channel formats, draft isolation, default identity and account restrictions',async()=>{
 const a=await account(),b=await account();
 const alias=await call(identity,'POST','/v1/profiles',{displayName:'Alias'},b.token);
 assert.equal(alias.status,201);
 assert.equal((await call(identity,'PUT','/v1/preferences/interaction-profile',{profileId:alias.data.id},b.token)).status,200);
 const api=(u,method,path,body=null,profile)=>call(channels,method,'/v1/channels'+path,body,u.token,profile);
 const ch=await api(a,'POST','',{name:'Creator',kind:'video'});
 assert.equal(ch.status,201);assert.ok(!('owner_subject' in ch.data));assert.ok(!('ownerProfileId' in ch.data));
 const p='/'+ch.data.id;
 assert.equal((await api(b,'POST',p+'/entries',{kind:'text',section:'community',title:'',text:'Unauthorized'})).status,403);
 assert.equal((await api(a,'POST',p+'/entries',{kind:'short',section:'shorts',title:'No',text:''})).status,400);
 const post=await api(a,'POST',p+'/entries',{kind:'text',section:'community',title:'',text:'Community'});
 assert.equal(post.status,201);assert.equal(post.data.state,'published');
 const draft=await api(a,'POST',p+'/entries',{kind:'video',section:'videos',title:'Video draft',text:''});
 assert.equal(draft.status,201);assert.equal(draft.data.state,'draft');
 assert.equal((await api(b,'GET',p+'/drafts')).status,403);
 assert.equal((await api(a,'GET',p+'/drafts')).data.items[0].id,draft.data.id);
 assert.equal((await api(b,'GET',p+'/entries?section=videos')).data.items.length,0);
 assert.equal((await api(b,'GET',p+'/entries/'+draft.data.id)).status,404);
 assert.equal((await api(b,'PUT',p+'/subscription')).status,204);
 assert.equal((await api(b,'PUT',p+'/subscription',null,b.id)).status,204);
 assert.equal((await api(a,'GET',p)).data.subscribers,1);
 const q=p+'/entries/'+post.data.id;
 assert.equal((await api(b,'PUT',q+'/like')).status,204);
 assert.equal((await api(b,'PUT',q+'/like',null,b.id)).status,204);
 assert.equal((await api(a,'GET',q)).data.likes,1);
 const comment=await api(b,'POST',q+'/comments',{text:'Hello'});
 assert.equal(comment.status,201);assert.equal(comment.data.profileId,alias.data.id);
 assert.equal((await api(b,'POST',p+'/bans/add',{commentId:comment.data.id})).status,403);
 assert.equal((await api(a,'POST',p+'/bans/add',{commentId:comment.data.id})).status,204);
 assert.equal((await api(b,'GET',p,null,b.id)).status,404);
 assert.equal((await api(a,'POST',p+'/bans/remove',{commentId:comment.data.id})).status,204);
 assert.equal((await api(b,'GET',p,null,b.id)).status,200);
 const short=await api(a,'POST','',{name:'Shorts',kind:'shorts'});assert.equal(short.status,201);
 assert.equal((await api(a,'POST','/'+short.data.id+'/entries',{kind:'text',section:'community',title:'',text:'No'})).status,400);
 const sd=await api(a,'POST','/'+short.data.id+'/entries',{kind:'short',section:'shorts',title:'Short draft',text:''});
 assert.equal(sd.status,201);assert.equal(sd.data.state,'draft');
 const normal=await api(a,'POST','',{name:'Traditional',kind:'traditional'});
 assert.equal((await api(a,'POST','/'+normal.data.id+'/entries',{kind:'text',section:'timeline',title:'',text:'Timeline'})).status,201);
});
