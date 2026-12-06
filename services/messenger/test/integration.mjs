import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {once} from 'node:events';
import {WebSocket} from 'ws';
import {createGateway} from '../../gateway/src/gateway.mjs';
const identity='http://127.0.0.1:4193',trust='http://127.0.0.1:4194',messenger='http://127.0.0.1:4196',notifications='http://127.0.0.1:4200';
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
 await start(['../identity/dist/main.js'],{PORT:'4193',HOST:'127.0.0.1',SERVICE_KEY_TRUST:'a'.repeat(64),SUBJECT_KEY:'b'.repeat(64),SERVICE_KEY_MESSENGER:'f'.repeat(64),SERVICE_KEY_NOTIFICATIONS:'e'.repeat(64)},identity+'/v1/health');
 await start(['../trust/src/main.mjs'],{PORT:'4194',HOST:'127.0.0.1',DATABASE_URL:process.env.TRUST_DATABASE_URL,IDENTITY_URL:identity,IDENTITY_TRUST_KEY:'a'.repeat(64),CALLER_KEY_MESSENGER:'c'.repeat(64),CALLER_KEY_SOCIAL:'7'.repeat(64)},trust+'/health');
 await start(['src/main.mjs'],{PORT:'4196',HOST:'127.0.0.1',DATABASE_URL:process.env.MESSENGER_DATABASE_URL,IDENTITY_URL:identity,TRUST_URL:trust,IDENTITY_MESSENGER_KEY:'f'.repeat(64),TRUST_MESSENGER_KEY:'c'.repeat(64),NOTIFICATIONS_URL:notifications,MESSENGER_NOTIFICATIONS_KEY:'8'.repeat(64),NOTIFICATIONS_MESSENGER_KEY:'9'.repeat(64),NODE_ENV:'test',ALLOW_UNVERIFIED_DEV:'true'},messenger+'/health');
 await start(['../notifications/src/main.mjs'],{PORT:'4200',HOST:'127.0.0.1',DATABASE_URL:process.env.NOTIFICATIONS_DATABASE_URL,IDENTITY_URL:identity,MESSENGER_URL:messenger,IDENTITY_NOTIFICATIONS_KEY:'e'.repeat(64),MESSENGER_NOTIFICATIONS_KEY:'8'.repeat(64),NOTIFICATIONS_MESSENGER_KEY:'9'.repeat(64),NODE_ENV:'test',ALLOW_UNVERIFIED_DEV:'true'},notifications+'/health');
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

test('direct messages through Gateway, unread state, profile isolation and realtime',async()=>{
 const a=await account(),b=await account(),outsider=await account();
 const alias=await call(identity,'POST','/v1/profiles',{displayName:'Private alias'},b.token);
 assert.equal(alias.status,201);const alt=alias.data.id;
 const gateway=createGateway({messengerUrl:messenger,identityUrl:identity});
 gateway.listen(0,'127.0.0.1');await once(gateway,'listening');
 const base='http://127.0.0.1:'+gateway.address().port;
 const ws=new WebSocket(base.replace('http:','ws:')+'/v1/messenger/realtime');
 try{
  await once(ws,'open');
  const ready=once(ws,'message',{signal:AbortSignal.timeout(5000)});
  ws.send(JSON.stringify({type:'auth',token:b.token,profileId:alt}));
  assert.deepEqual(JSON.parse((await ready)[0]),{type:'ready'});
  const chat=await call(base,'POST','/v1/messenger/direct',{targetProfileId:alt},a.token,a.id);
  assert.equal(chat.status,201);assert.equal(chat.data.peerProfileId,alt);
  const path='/v1/messenger/direct/'+chat.data.id;
  const pending=once(ws,'message',{signal:AbortSignal.timeout(5000)});
  const sent=await call(base,'POST',path+'/messages',{text:'Private message'},a.token,a.id);
  assert.equal(sent.status,201);assert.equal(typeof sent.data.id,'string');
  assert.deepEqual(JSON.parse((await pending)[0]),{type:'direct.changed',chatId:chat.data.id});
  assert.equal((await call(base,'GET',path+'/messages',null,b.token,b.id)).status,404);
  assert.equal((await call(base,'GET',path+'/messages',null,outsider.token,outsider.id)).status,404);
  const inbox=await call(base,'GET','/v1/messenger/direct',null,b.token,alt);
  assert.equal(inbox.data.items[0].unread,1);
  assert.equal((await call(base,'GET',path+'/messages',null,b.token,alt)).data.items[0].text,'Private message');
  assert.equal((await call(base,'PUT',path+'/read',{messageId:sent.data.id},b.token,alt)).status,204);
  assert.equal((await call(base,'GET','/v1/messenger/direct',null,b.token,alt)).data.items[0].unread,0);
  const reverse=await call(base,'POST','/v1/messenger/direct',{targetProfileId:a.id},b.token,alt);
  assert.equal(reverse.data.id,chat.data.id);
  const deleted=await fetch(identity+'/v1/profiles/'+alt,{method:'DELETE',headers:{authorization:'Bearer '+b.token}});
  assert.equal(deleted.status,204);
  assert.equal((await call(base,'POST',path+'/messages',{text:'No delivery'},a.token,a.id)).status,404);
 }finally{
  ws.terminate();
  await new Promise(resolve=>gateway.close(resolve));
 }
});


test('group realtime protects pending messages and checks current memberships',async()=>{
 const owner=await account(),member=await account(),outsider=await account();
 const group=await call(messenger,'POST','/v1/messenger/groups',{name:'Realtime'},owner.token,owner.id);
 assert.equal(group.status,201);
 const groupId=group.data.id,p='/v1/messenger/groups/'+groupId;
 const as=(u,method,path,body=null)=>call(messenger,method,p+path,body,u.token,u.id);
 assert.equal((await as(member,'POST','/join')).status,204);
 assert.equal((await as(owner,'PUT','/settings',{presentationRequired:false,moderationMode:'review'})).status,204);
 const clients=[];
 async function connect(u){
  const ws=new WebSocket(messenger.replace('http:','ws:')+'/v1/messenger/realtime');clients.push(ws);
  await once(ws,'open');
  const ready=once(ws,'message',{signal:AbortSignal.timeout(5000)});
  ws.send(JSON.stringify({type:'auth',token:u.token,profileId:u.id}));
  assert.deepEqual(JSON.parse((await ready)[0]),{type:'ready'});
  return ws;
 }
 async function subscribe(ws){
  const pending=once(ws,'message',{signal:AbortSignal.timeout(5000)});
  ws.send(JSON.stringify({type:'group.subscribe',groupId}));
  return JSON.parse((await pending)[0]);
 }
 try{
  const o=await connect(owner),b=await connect(member),x=await connect(outsider);
  assert.deepEqual(await subscribe(x),{type:'error',code:'group_unavailable'});
  assert.deepEqual(await subscribe(o),{type:'group.subscribed',groupId});
  assert.deepEqual(await subscribe(b),{type:'group.subscribed',groupId});
  const ownerEvents=[],memberEvents=[],outsideEvents=[];
  o.on('message',raw=>ownerEvents.push(JSON.parse(raw)));
  b.on('message',raw=>memberEvents.push(JSON.parse(raw)));
  x.on('message',raw=>outsideEvents.push(JSON.parse(raw)));
  const msg=await as(member,'POST','/messages',{text:'Pending realtime'});
  assert.equal(msg.data.reviewState,'pending');
  await new Promise(r=>setTimeout(r,300));
  assert.deepEqual(ownerEvents,[]);assert.deepEqual(memberEvents,[]);
  const ownerChange=once(o,'message',{signal:AbortSignal.timeout(5000)});
  const memberChange=once(b,'message',{signal:AbortSignal.timeout(5000)});
  assert.equal((await as(owner,'POST','/moderation/messages/'+msg.data.id,{decision:'approved'})).status,204);
  assert.deepEqual(JSON.parse((await ownerChange)[0]),{type:'group.changed',groupId});
  assert.deepEqual(JSON.parse((await memberChange)[0]),{type:'group.changed',groupId});
  assert.equal((await as(owner,'POST','/bans/add',{targetProfileId:member.id})).status,204);
  const second=once(o,'message',{signal:AbortSignal.timeout(5000)});
  assert.equal((await as(owner,'POST','/messages',{text:'After ban'})).status,201);
  await second;
  await new Promise(r=>setTimeout(r,400));
  assert.equal(memberEvents.length,1);assert.equal(outsideEvents.length,0);
 }finally{for(const ws of clients)ws.terminate();}
});


test('durable direct notifications, profile privacy, idempotency and block filtering',async()=>{
 const sender=await account(),recipient=await account();
 const alias=await call(identity,'POST','/v1/profiles',{displayName:'Notification alias'},recipient.token);
 assert.equal(alias.status,201);const alt=alias.data.id;
 const gateway=createGateway({identityUrl:identity,messengerUrl:messenger,notificationsUrl:notifications});
 gateway.listen(0,'127.0.0.1');await once(gateway,'listening');const base='http://127.0.0.1:'+gateway.address().port;
 const inbox=(profile,suffix='')=>call(base,'GET','/v1/notifications'+suffix,null,recipient.token,profile);
 try{
  const chat=await call(base,'POST','/v1/messenger/direct',{targetProfileId:alt},sender.token,sender.id);
  assert.equal(chat.status,201);const chatId=chat.data.id;
  const message=await call(base,'POST','/v1/messenger/direct/'+chatId+'/messages',{text:'Private test body'},sender.token,sender.id);
  assert.equal(message.status,201);
  let items=[];
  for(let i=0;i<80;i++){
   const response=await inbox(alt);assert.equal(response.status,200);items=response.data.items;
   if(items.some(x=>x.chatId===chatId))break;await new Promise(r=>setTimeout(r,150));
  }
  const n=items.find(x=>x.chatId===chatId);assert.ok(n);assert.equal(n.type,'direct.message');assert.equal(n.readAt,null);
  assert.ok(!('text' in n)&&!('senderProfileId' in n)&&!('recipientProfileId' in n));
  assert.equal((await inbox(recipient.id)).data.items.length,0);
  assert.equal((await call(base,'GET','/v1/notifications',null,sender.token,sender.id)).data.items.length,0);
  const event={eventId:n.id,recipientProfileId:alt,chatId};
  const retry=await fetch(notifications+'/internal/v1/events/direct-message',{method:'POST',headers:{'content-type':'application/json','x-service-key':'8'.repeat(64)},body:JSON.stringify(event)});
  assert.equal(retry.status,204);assert.equal((await inbox(alt)).data.items.filter(x=>x.chatId===chatId).length,1);
  assert.equal((await call(base,'PUT','/v1/notifications/'+n.id+'/read',null,recipient.token,recipient.id)).status,404);
  assert.equal((await call(base,'PUT','/v1/notifications/'+n.id+'/read',null,recipient.token,alt)).status,204);
  assert.equal((await inbox(alt,'?unread=true')).data.items.length,0);
  assert.ok((await inbox(alt)).data.items[0].readAt);
  const block=await fetch(trust+'/internal/v1/blocks/add',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+recipient.token,'x-service-name':'social','x-service-key':'7'.repeat(64)},body:JSON.stringify({actorProfileId:alt,targetProfileId:sender.id})});
  assert.equal(block.status,204);
  assert.equal((await inbox(alt)).data.items.length,0);
  assert.equal((await call(base,'POST','/internal/v1/events/direct-message',event,recipient.token,alt)).status,404);
  assert.equal((await call(base,'POST','/internal/v1/notification-access',{chatId},recipient.token,alt)).status,404);
 }finally{await new Promise(r=>gateway.close(r));}
});
