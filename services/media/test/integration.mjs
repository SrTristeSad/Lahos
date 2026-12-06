import {test,before,after} from 'node:test';
import {Pool} from 'pg';
import assert from 'node:assert/strict';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {createGateway} from '../../gateway/src/gateway.mjs';
const run=promisify(execFile);
const identity='http://127.0.0.1:4193',media='http://127.0.0.1:4198',channels='http://127.0.0.1:4197',trust='http://127.0.0.1:4194',messenger='http://127.0.0.1:4196',discovery='http://127.0.0.1:4199',children=[];
let root,gateway,base,env;
async function start(args,extra,health){
 const c=spawn(process.execPath,args,{env:{...process.env,...extra},stdio:'inherit'});children.push(c);
 for(let i=0;i<100;i++){if(c.exitCode!==null)throw new Error('Service exited');try{if((await fetch(health)).ok)return;}catch{}await new Promise(r=>setTimeout(r,200));}
 throw new Error('Startup timeout');
}
before(async()=>{
 root=await mkdtemp(join(tmpdir(),'lahos-media-'));
 env={...process.env,DATABASE_URL:process.env.MEDIA_DATABASE_URL,MEDIA_ROOT:root,PORT:'4198',HOST:'127.0.0.1',IDENTITY_URL:identity,IDENTITY_MEDIA_KEY:'f'.repeat(64),NODE_ENV:'test',ALLOW_CLASSIFICATION_DEV:'true',CLASSIFICATION_DEV_KEY:'6'.repeat(64),ALLOW_UNVERIFIED_DEV:'true',ALLOW_CHANNEL_MEDIA_DEV:'true',CHANNELS_MEDIA_KEY:'9'.repeat(64),MESSENGER_MEDIA_KEY:'8'.repeat(64),ALLOW_GROUP_MEDIA_DEV:'true'};
 await start(['../identity/dist/main.js'],{PORT:'4193',HOST:'127.0.0.1',SUBJECT_KEY:'b'.repeat(64),SERVICE_KEY_MEDIA:'f'.repeat(64),SERVICE_KEY_TRUST:'a'.repeat(64),SERVICE_KEY_CHANNELS:'e'.repeat(64),SERVICE_KEY_MESSENGER:'d'.repeat(64)},identity+'/v1/health');
 await start(['src/main.mjs'],env,media+'/health');
 await start(['../trust/src/main.mjs'],{PORT:'4194',HOST:'127.0.0.1',DATABASE_URL:process.env.TRUST_DATABASE_URL,IDENTITY_URL:identity,IDENTITY_TRUST_KEY:'a'.repeat(64),CALLER_KEY_CHANNELS:'c'.repeat(64),CALLER_KEY_MESSENGER:'7'.repeat(64)},trust+'/health');
 await start(['../channels/src/main.mjs'],{PORT:'4197',HOST:'127.0.0.1',DATABASE_URL:process.env.CHANNELS_DATABASE_URL,IDENTITY_URL:identity,TRUST_URL:trust,MEDIA_URL:media,IDENTITY_CHANNELS_KEY:'e'.repeat(64),TRUST_CHANNELS_KEY:'c'.repeat(64),CHANNELS_MEDIA_KEY:'9'.repeat(64),NODE_ENV:'test',ALLOW_UNVERIFIED_DEV:'true',ALLOW_CHANNEL_MEDIA_DEV:'true'},channels+'/health');
 await start(['../messenger/src/main.mjs'],{PORT:'4196',HOST:'127.0.0.1',DATABASE_URL:process.env.MESSENGER_DATABASE_URL,IDENTITY_URL:identity,TRUST_URL:trust,MEDIA_URL:media,IDENTITY_MESSENGER_KEY:'d'.repeat(64),TRUST_MESSENGER_KEY:'7'.repeat(64),MESSENGER_MEDIA_KEY:'8'.repeat(64),NODE_ENV:'test',ALLOW_UNVERIFIED_DEV:'true',ALLOW_GROUP_MEDIA_DEV:'true'},messenger+'/health');
 await start(['../discovery/src/main.mjs'],{PORT:'4199',HOST:'127.0.0.1',CHANNELS_URL:channels},discovery+'/health');
 gateway=createGateway({identityUrl:identity,mediaUrl:media,channelsUrl:channels,messengerUrl:messenger,discoveryUrl:discovery});gateway.listen(0,'127.0.0.1');await once(gateway,'listening');base='http://127.0.0.1:'+gateway.address().port;
});
after(async()=>{
 if(gateway)await new Promise(r=>gateway.close(r));
 await Promise.all(children.map(c=>c.exitCode!==null?Promise.resolve():new Promise(r=>{c.once('exit',r);c.kill();})));
 if(root)await rm(root,{recursive:true,force:true});
});
async function account(){
 const email=randomUUID()+'@example.test',password='test-password-12345';
 const reg=await fetch(identity+'/v1/auth/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password,displayName:'Test'})});
 assert.equal(reg.status,201);const {profileId}=await reg.json();
 const login=await fetch(identity+'/v1/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password})});
 assert.equal(login.status,200);return {id:profileId,token:(await login.json()).accessToken};
}
const auth=u=>({authorization:'Bearer '+u.token,'x-profile-id':u.id});
const upload=(u,kind,body)=>fetch(base+'/v1/media/assets',{method:'POST',headers:{...auth(u),'content-type':'application/octet-stream','x-media-kind':kind},body});
const get=(u,id,suffix='')=>fetch(base+'/v1/media/assets/'+id+suffix,{headers:auth(u)});
const worker=()=>run(process.execPath,['src/worker.mjs','--once'],{env,timeout:200000});
const classify=(assetId,decision='standard',eventId=randomUUID(),key='6'.repeat(64),url=media)=>fetch(url+'/internal/v1/classification/decision',{method:'POST',headers:{'content-type':'application/json','x-service-key':key},body:JSON.stringify({eventId,assetId,decision,reason:'Synthetic fixture decision'})});
async function approve(assetId){const response=await classify(assetId);assert.equal(response.status,200);await response.json();}
test('private image, video and short processing through Gateway',async()=>{
 const a=await account(),b=await account();
 const image=join(root,'fixture.png'),video=join(root,'fixture.mp4'),landscape=join(root,'landscape.mp4');
 await run('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=c=blue:s=64x96','-frames:v','1','-threads','1',image]);
 for(const [file,size] of [[video,'64x96'],[landscape,'96x64']])await run('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=c=red:s='+size+':r=10','-t','1','-c:v','libx264','-threads','1','-pix_fmt','yuv420p',file]);
 const cap=await fetch(base+'/v1/media/capabilities',{headers:auth(a)});assert.equal(cap.status,200);assert.equal((await cap.json()).uploadEnabled,true);
 assert.equal((await fetch(base+'/v1/media/assets')).status,401);
 const img=await readFile(image);
 assert.equal((await upload(a,'photo',Buffer.from('not media'))).status,415);
 const response=await upload(a,'photo',img);assert.equal(response.status,202);const asset=await response.json();assert.equal(asset.state,'queued');
 const own=await (await fetch(base+'/v1/media/assets',{headers:auth(a)})).json();assert.ok(own.items.some(x=>x.id===asset.id));
 const other=await (await fetch(base+'/v1/media/assets',{headers:auth(b)})).json();assert.equal(other.items.length,0);
 const alternate=await fetch(identity+'/v1/profiles',{method:'POST',headers:{...auth(a),'content-type':'application/json'},body:JSON.stringify({displayName:'Synthetic alternate'})});assert.equal(alternate.status,201);
 const alternateId=(await alternate.json()).id;
 const aliasList=await (await fetch(base+'/v1/media/assets',{headers:{...auth(a),'x-profile-id':alternateId}})).json();assert.equal(aliasList.items.length,0);
 assert.equal((await get({token:a.token,id:alternateId},asset.id)).status,404);
 assert.equal((await get(b,asset.id)).status,404);assert.equal((await get(a,asset.id,'/file')).status,404);
 await worker();
 const ready=await (await get(a,asset.id)).json();assert.equal(ready.state,'ready');assert.equal(ready.classification,'pending');assert.ok(ready.width>0);
 assert.equal((await get(a,asset.id,'/file')).status,404);
 assert.equal((await classify(asset.id,'standard',randomUUID(),'0'.repeat(64))).status,401);
 assert.equal((await classify(asset.id,'standard',randomUUID(),'6'.repeat(64),base)).status,404);
 await approve(asset.id);
 const file=await get(a,asset.id,'/file');assert.equal(file.status,200);assert.match(file.headers.get('content-type'),/image\/jpeg/);assert.ok((await file.arrayBuffer()).byteLength>0);
 const v=await upload(a,'short',await readFile(video));assert.equal(v.status,202);const short=await v.json();await worker();
 const sv=await (await get(a,short.id)).json();assert.equal(sv.state,'ready');assert.ok(sv.height>sv.width);
 assert.equal((await get(a,short.id,'/thumbnail')).status,404);await approve(short.id);
 const thumb=await get(a,short.id,'/thumbnail');assert.equal(thumb.status,200);await thumb.arrayBuffer();
 const bad=await upload(a,'short',await readFile(landscape));assert.equal(bad.status,202);const badId=(await bad.json()).id;await worker();
 assert.equal((await (await get(a,badId)).json()).state,'failed');
 assert.equal((await get(a,badId,'/file')).status,404);
 const corrupt=await upload(a,'photo',Buffer.from([255,216,255,0,0]));assert.equal(corrupt.status,202);const corruptId=(await corrupt.json()).id;await worker();
 assert.equal((await (await get(a,corruptId)).json()).state,'failed');
});

test('channel media publish, Range, private asset, bans and deletion',async()=>{
 const a=await account(),b=await account();
 const response=await upload(a,'short',await readFile(join(root,'fixture.mp4')));
 assert.equal(response.status,202);const asset=await response.json();
 const call=(u,method,path,body,headers={})=>fetch(base+path,{method,headers:{...auth(u),...(body?{'content-type':'application/json'}:{}),...headers},body:body?JSON.stringify(body):undefined});
 const channel=await call(a,'POST','/v1/channels',{name:'Synthetic shorts',kind:'shorts'});assert.equal(channel.status,201);
 const p='/v1/channels/'+(await channel.json()).id;
 const draft=await call(a,'POST',p+'/entries',{kind:'short',section:'shorts',title:'Test',text:''});assert.equal(draft.status,201);
 const q=p+'/entries/'+(await draft.json()).id;
 assert.equal((await call(a,'PUT',q+'/publish-media',{assetId:asset.id})).status,404);
 await worker();
 assert.equal((await call(a,'PUT',q+'/publish-media',{assetId:asset.id})).status,404);
 await approve(asset.id);
 assert.equal((await call(b,'PUT',q+'/publish-media',{assetId:asset.id})).status,403);
 assert.equal((await call(b,'GET',q+'/media/file')).status,404);
 const published=await call(a,'PUT',q+'/publish-media',{assetId:asset.id});assert.equal(published.status,200);assert.equal((await published.json()).hasMedia,true);
 assert.equal((await call(a,'PUT',q+'/publish-media',{assetId:asset.id})).status,200);
 assert.equal((await get(b,asset.id,'/file')).status,404);
 const part=await call(b,'GET',q+'/media/file',null,{range:'bytes=0-15'});assert.equal(part.status,206);assert.match(part.headers.get('content-range'),/^bytes 0-15\//);assert.equal((await part.arrayBuffer()).byteLength,16);
 const thumb=await call(b,'GET',q+'/media/thumbnail');assert.equal(thumb.status,200);await thumb.arrayBuffer();
 const comment=await call(b,'POST',q+'/comments',{text:'Synthetic'});assert.equal(comment.status,201);const {id:commentId}=await comment.json();
 assert.equal((await call(a,'POST',p+'/bans/add',{commentId})).status,204);
 assert.equal((await call(b,'GET',q+'/media/file')).status,404);
 assert.equal((await call(a,'POST',p+'/bans/remove',{commentId})).status,204);
 const event=randomUUID();assert.equal((await classify(asset.id,'blocked',event)).status,200);
 assert.equal((await classify(asset.id,'blocked',event)).status,200);
 assert.equal((await classify(asset.id,'standard',event)).status,409);
 assert.equal((await call(b,'GET',q+'/media/file')).status,404);
 assert.equal((await call(b,'GET',q+'/media/thumbnail')).status,404);
 assert.equal((await get(a,asset.id,'/file')).status,404);
 assert.equal((await classify(asset.id,'standard')).status,409);
 assert.equal((await call(a,'DELETE',q)).status,204);
 assert.equal((await call(b,'GET',q+'/media/file')).status,404);
 assert.equal((await fetch(base+'/internal/v1/channel-claims/'+q.split('/').at(-1)+'/'+asset.id+'/file')).status,404);
});

test('group gallery uses original message and respects approval and ban',async()=>{
 const a=await account(),b=await account(),viewer=await account(),outsider=await account();
 const request=(u,method,path,body)=>fetch(base+path,{method,headers:{...auth(u),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
 const group=await request(a,'POST','/v1/messenger/groups',{name:'Gallery test'});assert.equal(group.status,201);
 const p='/v1/messenger/groups/'+(await group.json()).id;
 const call=(u,method,path,body)=>request(u,method,p+path,body);
 assert.equal((await call(b,'POST','/join')).status,204);
 assert.equal((await call(viewer,'POST','/join')).status,204);
 assert.equal((await call(a,'PUT','/settings',{presentationRequired:false,moderationMode:'media_review'})).status,204);
 assert.equal((await call(b,'POST','/messages',{text:'Plain text'})).status,201);
 const up=await upload(b,'photo',await readFile(join(root,'fixture.png')));assert.equal(up.status,202);const asset=await up.json();await worker();await approve(asset.id);
 const body={messageId:randomUUID(),assetId:asset.id,kind:'photo',text:''};
 assert.equal((await call(a,'POST','/media-messages',body)).status,404);
 const created=await call(b,'POST','/media-messages',body);assert.equal(created.status,201);const msg=await created.json();
 assert.equal(msg.reviewState,'pending');assert.equal(msg.mediaKind,'photo');
 assert.equal((await call(b,'POST','/media-messages',body)).status,200);
 assert.equal((await (await call(viewer,'GET','/gallery?kind=photo')).json()).items.length,0);
 const path='/messages/'+msg.id;
 assert.equal((await call(viewer,'GET',path+'/media/file')).status,404);
 const preview=await call(a,'GET',path+'/media/file');assert.equal(preview.status,200);await preview.arrayBuffer();
 assert.equal((await call(a,'POST','/moderation/messages/'+msg.id,{decision:'approved'})).status,204);
 const gallery=await (await call(viewer,'GET','/gallery?kind=photo')).json();assert.equal(gallery.items[0].id,msg.id);
 assert.equal((await call(viewer,'PUT',path+'/like')).status,204);
 const general=await (await call(a,'GET','/messages')).json();assert.equal(general.items.find(x=>x.id===msg.id).likes,1);
 assert.equal((await (await call(a,'GET','/gallery?kind=photo')).json()).items[0].likes,1);
 assert.equal((await (await call(a,'GET','/gallery?kind=video')).json()).items.length,0);
 const collection=await call(a,'POST','/collections',{name:'Photos',kind:'photo',keyword:null});assert.equal(collection.status,201);
 assert.equal((await (await call(viewer,'GET','/collections/'+(await collection.json()).id)).json()).items[0].id,msg.id);
 assert.equal((await call(outsider,'GET',path+'/media/file')).status,404);
 assert.equal((await call(a,'POST','/bans/add',{targetProfileId:viewer.id})).status,204);
 assert.equal((await call(viewer,'GET',path+'/media/file')).status,403);
});


test('independent Shorts feed reuses entries, filters subscriptions and respects bans',async()=>{
 const creator=await account(),other=await account(),viewer=await account();
 const call=(u,method,path,body)=>fetch(base+path,{method,headers:{...auth(u),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
 const feed=async(mode,after)=>{
  const res=await call(viewer,'GET','/v1/shorts/feed?mode='+mode+(after?'&cursor='+after:''));
  assert.equal(res.status,200);return res.json();
 };
 async function channel(u,name){
  const response=await call(u,'POST','/v1/channels',{name,kind:'shorts'});assert.equal(response.status,201);return '/v1/channels/'+(await response.json()).id;
 }
 async function draft(u,path,title){
  const response=await call(u,'POST',path+'/entries',{kind:'short',section:'shorts',title,text:''});
  assert.equal(response.status,201);return (await response.json()).id;
 }
 async function publish(u,path,entryId){
  const response=await upload(u,'short',await readFile(join(root,'fixture.mp4')));
  assert.equal(response.status,202);const {id:assetId}=await response.json();await worker();await approve(assetId);
  assert.equal((await call(u,'PUT',path+'/entries/'+entryId+'/publish-media',{assetId})).status,200);
 }
 const p=await channel(creator,'Shorts creator A'),q=await channel(other,'Shorts creator B');
 const first=await draft(creator,p,'First draft'),second=await draft(other,q,'Second draft');
 const hidden=await draft(creator,p,'Unpublished');
 await publish(other,q,second);
 await publish(creator,p,first);
 const initial=await feed('for-you');
 assert.deepEqual(initial.items.map(x=>x.id),[first,second]);
 assert.ok(initial.items.every(x=>x.hasMedia&&!('assetId' in x)&&!('owner_subject' in x)));
 assert.equal(initial.items[0].mediaPath,p+'/entries/'+first+'/media/file');
 assert.equal((await feed('for-you',first)).items[0].id,second);
 const recommendations=await call(viewer,'GET','/v1/discovery/shorts');assert.equal(recommendations.status,200);assert.deepEqual(new Set((await recommendations.json()).items.map(x=>x.id)),new Set([first,second]));
 assert.equal((await feed('following')).items.length,0);
 assert.equal((await call(viewer,'PUT',p+'/subscription')).status,204);
 const suggestions=await call(viewer,'GET','/v1/discovery/channels');assert.equal(suggestions.status,200);assert.deepEqual((await suggestions.json()).items.map(x=>x.id),[q.split('/').at(-1)]);
 assert.deepEqual((await feed('following')).items.map(x=>x.id),[first]);
 const path=p+'/entries/'+first;
 assert.equal((await call(viewer,'PUT',path+'/like')).status,204);
 const comment=await call(viewer,'POST',path+'/comments',{text:'Synthetic comment'});
 assert.equal(comment.status,201);const {id:commentId}=await comment.json();
 const item=(await feed('following')).items[0];
 assert.equal(item.likes,1);assert.equal(item.liked,true);assert.equal(item.comments,1);assert.equal(item.subscribed,true);
 const bytes=await call(viewer,'GET',item.mediaPath);assert.equal(bytes.status,200);await bytes.arrayBuffer();
 assert.equal((await call(creator,'POST',p+'/bans/add',{commentId})).status,204);
 assert.deepEqual((await feed('for-you')).items.map(x=>x.id),[second]);
 const restricted=await call(viewer,'GET','/v1/discovery/shorts');assert.equal(restricted.status,200);assert.deepEqual((await restricted.json()).items.map(x=>x.id),[second]);
 assert.equal((await feed('following')).items.length,0);
 assert.equal((await call(viewer,'GET',item.mediaPath)).status,404);
 assert.equal((await call(creator,'POST',p+'/bans/remove',{commentId})).status,204);
 assert.equal((await call(creator,'DELETE',path)).status,204);
 assert.deepEqual((await feed('for-you')).items.map(x=>x.id),[second]);
 assert.ok(!(await feed('for-you')).items.some(x=>x.id===hidden));
 assert.equal((await call(viewer,'GET','/v1/shorts/feed?mode=unknown')).status,400);
 assert.equal((await fetch(base+'/v1/shorts/feed')).status,401);
});


test('restricted media stays inaccessible to owners and ordinary publication routes',async()=>{
 const a=await account(),response=await upload(a,'photo',await readFile(join(root,'fixture.png')));
 assert.equal(response.status,202);const {id}=await response.json();await worker();
 assert.equal((await classify(id,'restricted')).status,200);
 assert.equal((await (await get(a,id)).json()).classification,'restricted');
 assert.equal((await get(a,id,'/file')).status,404);
 assert.equal((await classify(id,'standard')).status,409);
 const call=(method,path,body)=>fetch(base+path,{method,headers:{...auth(a),...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
 const channel=await call('POST','/v1/channels',{name:'Synthetic classification',kind:'traditional'});assert.equal(channel.status,201);
 const p='/v1/channels/'+(await channel.json()).id;
 const draft=await call('POST',p+'/entries',{kind:'photo',section:'timeline',title:'Synthetic',text:''});assert.equal(draft.status,201);
 const q=p+'/entries/'+(await draft.json()).id;
 assert.equal((await call('PUT',q+'/publish-media',{assetId:id})).status,404);
 assert.equal((await call('GET',q+'/media/file')).status,404);
 const group=await call('POST','/v1/messenger/groups',{name:'Synthetic classification'});assert.equal(group.status,201);
 assert.equal((await call('POST','/v1/messenger/groups/'+(await group.json()).id+'/media-messages',{messageId:randomUUID(),assetId:id,kind:'photo',text:''})).status,404);
 const strict='http://127.0.0.1:4205';
 await start(['src/main.mjs'],{...env,PORT:'4205',NODE_ENV:'production'},strict+'/health');
 assert.equal((await classify(id,'blocked',randomUUID(),'6'.repeat(64),strict)).status,404);
 const strictUpload=await fetch(strict+'/v1/media/assets',{method:'POST',headers:{...auth(a),'content-type':'application/octet-stream','x-media-kind':'photo'},body:Buffer.from([255,216,255])});assert.equal(strictUpload.status,403);
});

test('offline quarantine records immutable decision, prevents worker and file access',async()=>{
 const db=new Pool({connectionString:process.env.MEDIA_DATABASE_URL});
 try{
  const a=await account(),img=await readFile(join(root,'fixture.png'));
  const queuedResponse=await upload(a,'photo',img);assert.equal(queuedResponse.status,202);
  const queued=(await queuedResponse.json()).id,operation=randomUUID(),reason='Synthetic quarantine fixture';
  const action=(op,target,why)=>db.query('SELECT quarantine_asset($1,$2,$3) AS result',[op,target,why]);
  const first=(await action(operation,queued,reason)).rows[0].result;
  assert.equal(first.previousClassification,'pending');assert.equal(first.classification,'blocked');
  assert.deepEqual((await action(operation,queued,reason)).rows[0].result,first);
  await assert.rejects(action(operation,queued,'Conflicting fixture reason'),e=>e.code==='23505');
  await assert.rejects(db.query("UPDATE assets SET classification='standard' WHERE id=$1",[queued]),e=>e.code==='23514');
  await worker();const meta=await (await get(a,queued)).json();
  assert.equal(meta.classification,'blocked');assert.equal(meta.state,'queued');
  assert.equal((await get(a,queued,'/file')).status,404);
  assert.deepEqual(await readFile(join(root,queued+'.source')),img);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM quarantine_events WHERE asset_id=$1',[queued])).rows[0].n,1);
  const readyResponse=await upload(a,'photo',img);assert.equal(readyResponse.status,202);
  const ready=(await readyResponse.json()).id;await worker();await approve(ready);
  const file=await get(a,ready,'/file');assert.equal(file.status,200);await file.arrayBuffer();
  const result=(await action(randomUUID(),ready,'Synthetic ready quarantine')).rows[0].result;
  assert.equal(result.previousClassification,'standard');
  assert.equal((await get(a,ready,'/file')).status,404);
  assert.ok((await readFile(join(root,ready+'.jpg'))).length>0);
  assert.equal((await classify(ready,'standard')).status,409);
  assert.equal((await fetch(base+'/internal/v1/quarantine',{method:'POST'})).status,404);
 }finally{await db.end();}
});
