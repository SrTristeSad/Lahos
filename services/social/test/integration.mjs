import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import http from 'node:http';
import {once} from 'node:events';
import {createSocial} from '../src/app.mjs';
const identity='http://127.0.0.1:4193',trust='http://127.0.0.1:4194',social='http://127.0.0.1:4195';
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
 await start(['../identity/dist/main.js'],{PORT:'4193',HOST:'127.0.0.1',SERVICE_KEY_TRUST:'a'.repeat(64),SUBJECT_KEY:'b'.repeat(64),SERVICE_KEY_SOCIAL:'f'.repeat(64),AGE_VERIFIER_KEY:'9'.repeat(64)},identity+'/v1/health');
 await start(['../trust/src/main.mjs'],{PORT:'4194',HOST:'127.0.0.1',DATABASE_URL:process.env.TRUST_DATABASE_URL,IDENTITY_URL:identity,IDENTITY_TRUST_KEY:'a'.repeat(64),CALLER_KEY_SOCIAL:'c'.repeat(64)},trust+'/health');
 await start(['src/main.mjs'],{PORT:'4195',HOST:'127.0.0.1',DATABASE_URL:process.env.SOCIAL_DATABASE_URL,IDENTITY_URL:identity,TRUST_URL:trust,IDENTITY_SOCIAL_KEY:'f'.repeat(64),TRUST_SOCIAL_KEY:'c'.repeat(64),NODE_ENV:'test',ALLOW_UNVERIFIED_DEV:'true'},social+'/health');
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
test('feed, ownership, account-level likes, comments and blocks',async()=>{
 const a=await account(),b=await account();
 const alias=await call(identity,'POST','/v1/profiles',{displayName:'Alias'},b.token);
 assert.equal(alias.status,201);
 const alt=alias.data.id;
 assert.equal((await call(social,'GET','/v1/social/feed')).status,401);
 assert.equal((await call(social,'POST','/v1/social/posts',{text:'no'},b.token,alt)).status,403);
 const post=await call(social,'POST','/v1/social/posts',{text:'Hello Lahos'},a.token);
 assert.equal(post.status,201);assert.deepEqual(Object.keys(post.data).sort(),['createdAt','id','profileId','text']);
 const p='/v1/social/posts/'+post.data.id;
 assert.equal((await call(social,'PUT','/v1/social/follows/'+alt,null,a.token)).status,404);
 assert.equal((await call(social,'PUT','/v1/social/follows/'+a.id,null,b.token)).status,204);
 assert.equal((await call(social,'GET','/v1/social/following-feed',null,b.token)).data.items[0].id,post.data.id);
 assert.equal((await call(social,'DELETE','/v1/social/follows/'+a.id,null,b.token)).status,204);
 assert.equal((await call(social,'GET','/v1/social/following-feed',null,b.token)).data.items.length,0);
 assert.equal((await call(social,'GET','/v1/social/feed',null,b.token)).data.items[0].id,post.data.id);
 assert.equal((await call(social,'PUT',p+'/like',null,b.token,alt)).status,204);
 assert.equal((await call(social,'PUT',p+'/like',null,b.token)).status,204);
 assert.equal((await call(social,'GET',p,null,a.token)).data.likes,1);
 const comment=await call(social,'POST',p+'/comments',{text:'Hi'},b.token,alt);
 assert.equal(comment.status,201);assert.equal(comment.data.profileId,alt);
 assert.equal((await call(social,'GET',p+'/comments',null,a.token)).data.items[0].profileId,alt);
 assert.equal((await call(social,'DELETE',p,null,b.token)).status,404);
 assert.equal((await call(social,'POST','/v1/social/blocks/add',{targetProfileId:alt},a.token)).status,204);
 assert.equal((await call(social,'GET',p,null,b.token)).status,404);
 assert.equal((await call(social,'POST',p+'/comments',{text:'blocked'},b.token)).status,404);
 assert.equal((await call(social,'GET',p+'/comments',null,a.token)).data.items.length,0);
 const listed=await call(social,'GET','/v1/social/blocks',null,a.token);
 assert.equal(listed.status,200);assert.equal(listed.data.items.length,1);
 const block=listed.data.items[0];
 assert.deepEqual(Object.keys(block).sort(),['blockId','createdAt','targetProfileId']);
 assert.equal(block.targetProfileId,alt);assert.equal(listed.data.nextCursor,null);
 assert.deepEqual((await call(social,'GET','/v1/social/blocks',null,b.token)).data,{items:[],nextCursor:null});
 assert.equal((await call(social,'DELETE','/v1/social/blocks/'+block.blockId,null,b.token)).status,404);
 assert.equal((await call(social,'GET',p,null,b.token)).status,404);
 assert.equal((await call(social,'DELETE','/v1/social/blocks/'+block.blockId,null,a.token)).status,204);
 assert.equal((await call(social,'DELETE','/v1/social/blocks/'+block.blockId,null,a.token)).status,404);
 assert.deepEqual((await call(social,'GET','/v1/social/blocks',null,a.token)).data,{items:[],nextCursor:null});
 assert.equal((await call(social,'GET',p,null,b.token)).status,200);
 assert.equal((await call(social,'DELETE',p+'/like',null,b.token)).status,204);
 assert.equal((await call(social,'GET',p,null,a.token)).data.likes,0);
});


test('social production age gate follows trusted verification and revocation',async()=>{
 const strict='http://127.0.0.1:4204';
 await start(['src/main.mjs'],{PORT:'4204',HOST:'127.0.0.1',DATABASE_URL:process.env.SOCIAL_DATABASE_URL,IDENTITY_URL:identity,TRUST_URL:trust,IDENTITY_SOCIAL_KEY:'f'.repeat(64),TRUST_SOCIAL_KEY:'c'.repeat(64),NODE_ENV:'production',ALLOW_UNVERIFIED_DEV:'true'},strict+'/health');
 const a=await account();
 assert.equal((await call(strict,'GET','/v1/social/feed',null,a.token,a.id)).status,403);
 const req=await call(identity,'POST','/v1/age-verification/request',{},a.token);assert.equal(req.status,200);
 const decision=async value=>fetch(identity+'/internal/v1/age-verification/decision',{method:'POST',headers:{'content-type':'application/json','x-service-key':'9'.repeat(64)},body:JSON.stringify({eventId:randomUUID(),requestId:req.data.requestId,decision:value})});
 assert.equal((await decision('approved')).status,200);
 assert.equal((await call(strict,'GET','/v1/social/feed',null,a.token,a.id)).status,200);
 assert.equal((await decision('revoked')).status,200);
 assert.equal((await call(strict,'GET','/v1/social/feed',null,a.token,a.id)).status,401);
});

test('profile cards expose no account relationships and respect bio visibility, blocks and deletion',async()=>{
 const a=await account(),b=await account();
 async function approve(user){
  const req=await call(identity,'POST','/v1/age-verification/request',{},user.token);assert.equal(req.status,200);
  const r=await fetch(identity+'/internal/v1/age-verification/decision',{method:'POST',headers:{'content-type':'application/json','x-service-key':'9'.repeat(64)},body:JSON.stringify({eventId:randomUUID(),requestId:req.data.requestId,decision:'approved'})});assert.equal(r.status,200);
 }
 await approve(a);await approve(b);
 const alt=(await call(identity,'POST','/v1/profiles',{displayName:'Alternate'},b.token)).data.id;
 const path='/v1/profiles/'+alt,lookup='/v1/social/profiles/'+alt;
 assert.equal((await call(identity,'PUT',path,{displayName:'Edited',bio:'Private biography',bioVisible:false},a.token)).status,404);
 assert.equal((await call(identity,'PUT',path,{displayName:'Edited',bio:'Private biography',bioVisible:false},b.token)).status,204);
 const card=await call(social,'GET',lookup,null,a.token);assert.equal(card.status,200);assert.deepEqual(card.data,{profileId:alt,displayName:'Edited',bio:null});
 assert.equal((await call(identity,'PUT',path,{displayName:'Edited',bio:'Visible biography',bioVisible:true},b.token)).status,204);
 const page=await call(social,'POST','/v1/social/profile-cards',{profileIds:[b.id,alt,randomUUID()]},a.token);
 assert.equal(page.status,200);assert.equal(page.data.items.length,2);assert.deepEqual(page.data.items.find(x=>x.profileId===alt),{profileId:alt,displayName:'Edited',bio:'Visible biography'});
 assert.equal((await call(social,'POST','/v1/social/profile-cards',{profileIds:[alt,alt]},a.token)).status,400);
 assert.equal((await call(social,'POST','/v1/social/blocks/add',{targetProfileId:b.id},a.token)).status,204);
 assert.equal((await call(social,'GET',lookup,null,a.token)).status,404);
 assert.equal((await call(social,'POST','/v1/social/profile-cards',{profileIds:[b.id,alt]},a.token)).data.items.length,0);
 assert.equal((await call(social,'POST','/v1/social/blocks/remove',{targetProfileId:alt},a.token)).status,204);
 assert.equal((await call(identity,'DELETE',path,null,b.token)).status,204);
 assert.equal((await call(social,'GET',lookup,null,a.token)).status,404);
 assert.equal((await call(identity,'POST','/internal/v1/profile-cards',{profileIds:[b.id]},a.token)).status,401);
});

test('feed restriction checks coalesce only within a page and fail closed',async t=>{
 const own=randomUUID(),author=randomUUID(),other=randomUUID();
 let restriction=false,unavailable=false,checks=0;
 async function listen(server){
  server.listen(0,'127.0.0.1');await once(server,'listening');
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  return 'http://127.0.0.1:'+server.address().port;
 }
 const identityUrl=await listen(http.createServer((req,res)=>{
  req.resume();res.setHeader('content-type','application/json');
  res.end(JSON.stringify({profileId:own,subject:'a'.repeat(64),ageVerified:true,isPublic:true}));
 }));
 const trustUrl=await listen(http.createServer(async(req,res)=>{
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  const input=JSON.parse(Buffer.concat(chunks));
  assert.equal(input.actorProfileId,own);checks++;
  res.setHeader('content-type','application/json');
  if(unavailable){res.writeHead(503).end('{}');return;}
  res.end(JSON.stringify({restricted:restriction&&input.targetProfileId===author}));
 }));
 const rows=Array.from({length:20},(_,i)=>({id:randomUUID(),author_profile_id:i===19?other:author,body:'Synthetic',created_at:'2026-01-01T00:00:00Z'}));
 const app=createSocial({pool:{query:async(sql,params)=>({rows:sql.includes('ANY($1::uuid[])')?params[0].map(id=>({id,likes:0,liked:false,comments:0})):rows})},identityUrl,trustUrl,identityKey:'a'.repeat(64),trustKey:'b'.repeat(64)});
 const base=await listen(http.createServer(app));
 const feed=()=>call(base,'GET','/v1/social/feed',null,'a'.repeat(64),own);
 const first=await feed();assert.equal(first.status,200);assert.equal(first.data.items.length,20);assert.equal(checks,2);
 restriction=true;
 const second=await feed();assert.equal(second.status,200);assert.equal(second.data.items.length,1);
 assert.equal(second.data.items[0].profileId,other);assert.equal(second.data.nextCursor,rows.at(-1).id);assert.equal(checks,4);
 unavailable=true;
 assert.equal((await feed()).status,503);
});

test('feed aggregates account likes, active comments, and edits only from owning public profile',async()=>{
 const a=await account(),b=await account();
 const alias=(await call(identity,'POST','/v1/profiles',{displayName:'Alias'},a.token)).data.id;
 const created=(await call(social,'POST','/v1/social/posts',{text:'Original'},a.token)).data;
 const path='/v1/social/posts/'+created.id;
 assert.equal((await call(social,'PUT',path,{text:'Not mine'},b.token)).status,404);
 assert.equal((await call(social,'PUT',path,{text:'Wrong profile'},a.token,alias)).status,403);
 assert.equal((await call(social,'PUT',path,{text:' '},a.token)).status,400);
 assert.equal((await call(social,'PUT',path+'/like',null,b.token)).status,204);
 assert.equal((await call(social,'PUT',path+'/like',null,b.token)).status,204);
 const comment=await call(social,'POST',path+'/comments',{text:'Comment'},b.token);
 assert.equal(comment.status,201);
 const edited=await call(social,'PUT',path,{text:'Edited'},a.token);
 assert.equal(edited.status,200);assert.equal(edited.data.text,'Edited');
 assert.equal(edited.data.createdAt,created.createdAt);assert.ok(edited.data.editedAt);
 assert.equal(edited.data.likes,1);assert.equal(edited.data.liked,false);assert.equal(edited.data.comments,1);
 const same=await call(social,'PUT',path,{text:'Edited'},a.token);
 assert.equal(same.data.editedAt,edited.data.editedAt);
 const feed=await call(social,'GET','/v1/social/feed',null,b.token);
 const item=feed.data.items.find(x=>x.id===created.id);
 assert.equal(item.text,'Edited');assert.equal(item.likes,1);assert.equal(item.liked,true);assert.equal(item.comments,1);
 assert.equal(Object.hasOwn(item,'author_subject'),false);
 assert.equal((await call(social,'DELETE','/v1/social/comments/'+comment.data.id,null,b.token)).status,204);
 assert.equal((await call(social,'GET',path,null,b.token)).data.comments,0);
 assert.equal((await call(social,'DELETE',path,null,a.token)).status,204);
 assert.equal((await call(social,'PUT',path,{text:'Deleted'},a.token)).status,404);
});
