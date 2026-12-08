import express from 'express';
import {installRemovals} from './removals.mjs';
import {installDirect} from './direct.mjs';
import {randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,hex=/^[0-9a-f]{64}$/;
class ApiError extends Error{constructor(status,message){super(message);this.status=status;}}
function id(v){if(typeof v!=='string'||!uuid.test(v))throw new ApiError(400,'Invalid identifier');return v.toLowerCase();}
function field(body,key,max){
 if(!body||Array.isArray(body)||Object.keys(body).length!==1||typeof body[key]!=='string')throw new ApiError(400,'Invalid body');
 const value=body[key].trim();if(!value||value.length>max)throw new ApiError(400,'Invalid length');return value;
}
function url(v){const u=new URL(v);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw new Error('Invalid dependency URL');return u;}
const dto=r=>({reviewState:r.review_state,mediaKind:r.media_kind??null,id:r.id,groupId:r.group_id,profileId:r.author_profile_id,text:r.body,parentId:r.parent_id,createdAt:r.created_at,...(r.likes!==undefined?{likes:r.likes,replies:r.replies,liked:r.liked}: {})});
export function createMessenger({pool,identityUrl,trustUrl,identityKey,trustKey,allowUnverified=false,events={},mediaUrl='http://127.0.0.1:4106',mediaKey,allowGroupMedia=false,notificationAccessKey,moderationKey}){
 const identity=url(identityUrl),trust=url(trustUrl),media=url(mediaUrl);
 if(allowGroupMedia&&!hex.test(mediaKey??''))throw new Error('Missing Media credential');
 if(!hex.test(identityKey??'')||!hex.test(trustKey??''))throw new Error('Missing credentials');
 const app=express();app.disable('x-powered-by');app.use((req,res,next)=>{res.set('Cache-Control','no-store');next();});app.use(express.json({limit:'32kb'}));
 app.get('/health',async(req,res)=>{await pool.query('SELECT 1');res.json({status:'ok',service:'messenger'});});
 async function call(base,path,key,auth,body){
  let r;try{r=await fetch(new URL('/internal/v1/'+path,base),{method:'POST',headers:{'content-type':'application/json',authorization:auth,'x-service-name':'messenger','x-service-key':key},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(4000)});}catch{throw new ApiError(503,'Dependency unavailable');}
  if([400,401,403,404].includes(r.status))throw new ApiError(r.status,'Request denied');
  if(!r.ok)throw new ApiError(503,'Dependency unavailable');
  return r.status===204?null:r.json();
 }
 async function actor(req){
  const auth=req.get('authorization');if(!auth||!/^Bearer [a-f0-9]{64}$/.test(auth))throw new ApiError(401,'Unauthorized');
  const profileId=id(req.get('x-profile-id'));
  const a=await call(identity,'resolve-profile',identityKey,auth,{profileId});
  if(!a||a.profileId.toLowerCase()!==profileId||!hex.test(a.subject??''))throw new ApiError(503,'Invalid identity');
  if(a.ageVerified!==true&&!allowUnverified)throw new ApiError(403,'Age verification required');
  return {...a,profileId,auth};
 }
 async function checkBan(a,groupId){
  const r=await call(trust,'bans/check',trustKey,a.auth,{actorProfileId:a.profileId,resourceId:groupId});
  if(typeof r?.restricted!=='boolean')throw new ApiError(503,'Invalid restriction response');
  if(r.restricted)throw new ApiError(403,'Group unavailable');
 }
 async function blocked(a,targetProfileId){
  if(a.profileId===targetProfileId)return false;
  const r=await call(trust,'blocks/check',trustKey,a.auth,{actorProfileId:a.profileId,targetProfileId});
  if(typeof r?.restricted!=='boolean')throw new ApiError(503,'Invalid restriction response');
  return r.restricted;
 }
 async function member(req,{pending=false}={}){
  const a=await actor(req),groupId=id(req.params.groupId);
  const {rows}=await pool.query('SELECT m.role,m.profile_id,m.presentation_state,g.presentation_required,g.moderation_mode FROM memberships m JOIN groups g ON g.id=m.group_id WHERE m.group_id=$1 AND m.subject=$2',[groupId,a.subject]);
  if(!rows[0]||rows[0].profile_id!==a.profileId)throw new ApiError(404,'Group unavailable');
  await checkBan(a,groupId);
  if(!pending&&!['not_required','approved'].includes(rows[0].presentation_state))throw new ApiError(403,'Presentation approval required');
  return {...a,groupId,role:rows[0].role,presentationState:rows[0].presentation_state,presentationRequired:rows[0].presentation_required,moderationMode:rows[0].moderation_mode};
 }
 // The same membership and ban checks protect HTTP and WebSocket subscriptions.
 events.groupAccess=async(a,groupId)=>{
  const {rows}=await pool.query("SELECT 1 FROM memberships WHERE group_id=$1 AND subject=$2 AND profile_id=$3 AND presentation_state IN ('approved','not_required')",[id(groupId),a.subject,a.profileId]);
  if(!rows[0])throw new ApiError(404,'Group unavailable');
  await checkBan(a,groupId);
 };
 events.groupVisible=async(a,groupId,messageId,actorProfileId)=>{
  await events.groupAccess(a,groupId);
  const {rows}=await pool.query("SELECT m.author_profile_id,p.author_profile_id AS parent_author FROM messages m LEFT JOIN messages p ON p.id=m.parent_id AND p.group_id=m.group_id WHERE m.id=$1 AND m.group_id=$2 AND m.review_state='approved' AND (m.parent_id IS NULL OR p.review_state='approved')",[messageId,groupId]);
  if(!rows[0])return false;
  for(const profileId of new Set([rows[0].author_profile_id,rows[0].parent_author,actorProfileId].filter(Boolean))){
   if(await blocked(a,profileId))return false;
  }
  return true;
 };
 async function message(a,messageId){
  const {rows}=await pool.query("SELECT m.* FROM messages m WHERE m.id=$1 AND m.group_id=$2 AND m.review_state='approved' AND (m.parent_id IS NULL OR EXISTS(SELECT 1 FROM messages p WHERE p.id=m.parent_id AND p.group_id=m.group_id AND p.review_state='approved'))",[id(messageId),a.groupId]);
  if(!rows[0]||await blocked(a,rows[0].author_profile_id))throw new ApiError(404,'Message unavailable');return rows[0];
 }
 app.post('/v1/messenger/groups',async(req,res)=>{
  const a=await actor(req),name=field(req.body,'name',100),groupId=randomUUID(),c=await pool.connect();
  try{await c.query('BEGIN');await c.query('INSERT INTO groups(id,name) VALUES($1,$2)',[groupId,name]);await c.query("INSERT INTO memberships(group_id,subject,profile_id,role) VALUES($1,$2,$3,'owner')",[groupId,a.subject,a.profileId]);await c.query('COMMIT');}
  catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
  res.status(201).json({id:groupId,name});
 });
 app.post('/v1/messenger/groups/:groupId/join',async(req,res)=>{
  const a=await actor(req),groupId=id(req.params.groupId);
  if(!(await pool.query('SELECT 1 FROM groups WHERE id=$1',[groupId])).rowCount)throw new ApiError(404,'Group unavailable');
  await checkBan(a,groupId);
  const {rowCount}=await pool.query("INSERT INTO memberships(group_id,subject,profile_id,role,presentation_state) SELECT id,$2,$3,'member',CASE WHEN presentation_required THEN 'pending' ELSE 'not_required' END FROM groups WHERE id=$1 ON CONFLICT(group_id,subject) DO UPDATE SET profile_id=memberships.profile_id WHERE memberships.profile_id=excluded.profile_id",[groupId,a.subject,a.profileId]);
  if(!rowCount)throw new ApiError(409,'Account already joined');res.sendStatus(204);
 });
 app.post('/v1/messenger/groups/:groupId/leave',async(req,res)=>{
  const a=await actor(req),groupId=id(req.params.groupId);
  const {rowCount}=await pool.query("DELETE FROM memberships WHERE group_id=$1 AND subject=$2 AND profile_id=$3 AND role='member'",[groupId,a.subject,a.profileId]);
  if(!rowCount)throw new ApiError(404,'Membership unavailable');res.sendStatus(204);
 });
 app.get('/v1/messenger/groups',async(req,res)=>{
  const a=await actor(req);
  const {rows}=await pool.query('SELECT g.id,g.name,m.role,m.presentation_state AS \"presentationState\" FROM groups g JOIN memberships m ON m.group_id=g.id WHERE m.subject=$1 AND m.profile_id=$2 ORDER BY m.created_at DESC LIMIT 100',[a.subject,a.profileId]);
  const allowed=[];
  for(const g of rows){try{await checkBan(a,g.id);allowed.push(g);}catch(e){if(!(e instanceof ApiError)||e.status!==403)throw e;}}
  res.json({items:allowed});
 });
 async function write(req,res,parentId=null){
  const a=await member(req);if(parentId){const p=await message(a,parentId);if(p.parent_id)throw new ApiError(400,'Reply to the original message');}
  const body=field(req.body,'text',4000);
  // Derive moderation state from the current configuration in the insert.
  const {rows}=await pool.query("INSERT INTO messages(id,group_id,author_profile_id,author_subject,body,parent_id,review_state) SELECT $1,g.id,$3,$4,$5,$6,CASE WHEN g.moderation_mode='review' AND m.role='member' THEN 'pending' ELSE 'approved' END FROM groups g JOIN memberships m ON m.group_id=g.id AND m.subject=$4 AND m.profile_id=$3 WHERE g.id=$2 AND m.presentation_state IN ('not_required','approved') RETURNING messages.*",[randomUUID(),a.groupId,a.profileId,a.subject,body,parentId]);
  if(!rows[0])throw new ApiError(403,'Membership unavailable');
  res.status(201).json(dto(rows[0]));
  if(rows[0].review_state==='approved')events.publishGroup?.(a.groupId,rows[0].id,a.profileId);
 }
 app.post('/v1/messenger/groups/:groupId/messages',(req,res)=>write(req,res));
 app.post('/v1/messenger/groups/:groupId/messages/:messageId/replies',(req,res)=>write(req,res,id(req.params.messageId)));
 async function list(req,res,parentId=null,highlight=false,collection=null){
  const a=await member(req);if(parentId)await message(a,parentId);
  const cursor=req.query.cursor===undefined?null:id(req.query.cursor);
  const stats="SELECT m.*, (SELECT count(*)::int FROM message_likes l WHERE l.message_id=m.id) AS likes, reply_stats.replies, reply_stats.participants, EXISTS(SELECT 1 FROM message_likes l WHERE l.message_id=m.id AND l.subject=$4) AS liked";
  const filter=" FROM messages m CROSS JOIN LATERAL (SELECT count(*)::int AS replies,(count(DISTINCT r.author_subject) FILTER (WHERE r.author_subject<>m.author_subject))::int AS participants FROM messages r WHERE r.parent_id=m.id AND r.review_state='approved') reply_stats WHERE m.group_id=$1 AND m.review_state='approved' AND m.parent_id IS NOT DISTINCT FROM $2::uuid AND ($3::uuid IS NULL OR (m.created_at,m.id)<(SELECT created_at,id FROM messages WHERE id=$3 AND group_id=$1))";
  // Highlight ordering uses a bounded recent candidate set and ranks in JS.
  const keyword=collection?.kind==='keyword'?collection.keyword:null;
  const mediaFilter=collection?.kind??null;
  const {rows}=await pool.query(stats+filter+" AND ($5::text IS NULL OR strpos(lower(m.body),lower($5))>0) AND ($6::text IS NULL OR $6 NOT IN ('text','photo','video','media') OR ($6='text' AND m.asset_id IS NULL) OR ($6='media' AND m.asset_id IS NOT NULL) OR m.media_kind=$6) AND ($7::boolean OR m.asset_id IS NULL) ORDER BY m.created_at DESC,m.id DESC LIMIT "+(highlight?100:20),[a.groupId,parentId,highlight?null:cursor,a.subject,keyword,mediaFilter,allowGroupMedia]);
  const checks=new Map();
  for(const row of rows)if(!checks.has(row.author_profile_id))checks.set(row.author_profile_id,blocked(a,row.author_profile_id));
  const visible=await Promise.all(rows.map(async r=>!(await checks.get(r.author_profile_id))));
  let items=rows.filter((_,i)=>visible[i]);
  if(highlight)items=items.filter(r=>Date.now()-new Date(r.created_at).getTime()<7*86400000&&r.likes+r.replies>0).sort((a,b)=>(b.likes+3*b.participants+Math.min(b.replies,5))-(a.likes+3*a.participants+Math.min(a.replies,5))).slice(0,20);
  res.json({items:items.map(dto),nextCursor:!highlight&&rows.length===20?rows.at(-1).id:null});
 }
 app.get('/v1/messenger/groups/:groupId/messages',(req,res)=>list(req,res));
 app.get('/v1/messenger/groups/:groupId/messages/:messageId/replies',(req,res)=>list(req,res,id(req.params.messageId)));
 app.get('/v1/messenger/groups/:groupId/highlights',(req,res)=>list(req,res,null,true));
 for(const method of ['put','delete'])app[method]('/v1/messenger/groups/:groupId/messages/:messageId/like',async(req,res)=>{
  const a=await member(req),m=await message(a,req.params.messageId);
  const result=method==='put'?await pool.query('INSERT INTO message_likes(message_id,subject) VALUES($1,$2) ON CONFLICT DO NOTHING',[m.id,a.subject]):await pool.query('DELETE FROM message_likes WHERE message_id=$1 AND subject=$2',[m.id,a.subject]);
  res.sendStatus(204);
  if(result.rowCount)events.publishGroup?.(a.groupId,m.id,a.profileId);
 });
 app.post('/v1/messenger/groups/:groupId/bans/:action',async(req,res)=>{
  const a=await member(req);if(a.role!=='owner')throw new ApiError(403,'Forbidden');
  const action=req.params.action;if(!['add','remove'].includes(action))throw new ApiError(404,'Not found');
  const targetProfileId=id(field(req.body,'targetProfileId',36));
  const {rows}=await pool.query("SELECT role FROM memberships WHERE group_id=$1 AND profile_id=$2",[a.groupId,targetProfileId]);
  if(!rows[0]||rows[0].role==='owner')throw new ApiError(404,'Member unavailable');
  await call(trust,'bans/'+action,trustKey,a.auth,{actorProfileId:a.profileId,targetProfileId,resourceId:a.groupId});res.sendStatus(204);
 });

 function moderator(a){if(!['owner','admin'].includes(a.role))throw new ApiError(403,'Forbidden');}
 function exact(body,keys){if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==keys.length||keys.some(k=>!Object.hasOwn(body,k)))throw new ApiError(400,'Invalid body');}
 const collectionDto=r=>({id:r.id,name:r.name,kind:r.kind,keyword:r.keyword});
 app.get('/v1/messenger/groups/:groupId/settings',async(req,res)=>{
  const a=await member(req,{pending:true});
  res.json({presentationRequired:a.presentationRequired,moderationMode:a.moderationMode,presentationState:a.presentationState,role:a.role});
 });
 app.put('/v1/messenger/groups/:groupId/settings',async(req,res)=>{
  const a=await member(req);moderator(a);
  exact(req.body,['presentationRequired','moderationMode']);
  const {presentationRequired,moderationMode}=req.body;
  if(typeof presentationRequired!=='boolean'||!['free','review','media_review'].includes(moderationMode))throw new ApiError(400,'Invalid settings');
  await pool.query('UPDATE groups SET presentation_required=$1,moderation_mode=$2 WHERE id=$3',[presentationRequired,moderationMode,a.groupId]);
  // Do not retroactively gate existing members. When disabled, release only
  // members awaiting an introduction, not any ban maintained by Trust.
  if(!presentationRequired)await pool.query("UPDATE memberships SET presentation_state='not_required' WHERE group_id=$1 AND presentation_state IN ('pending','rejected')",[a.groupId]);
  res.sendStatus(204);
 });
 app.put('/v1/messenger/groups/:groupId/members/:profileId/role',async(req,res)=>{
  const a=await member(req);if(a.role!=='owner')throw new ApiError(403,'Forbidden');
  const role=field(req.body,'role',10);
  if(!['member','admin'].includes(role))throw new ApiError(400,'Invalid role');
  const target=id(req.params.profileId);
  const {rowCount}=await pool.query("UPDATE memberships SET role=$1 WHERE group_id=$2 AND profile_id=$3 AND role<>'owner' AND presentation_state IN ('approved','not_required')",[role,a.groupId,target]);
  if(!rowCount)throw new ApiError(404,'Member unavailable');res.sendStatus(204);
 });
 app.put('/v1/messenger/groups/:groupId/presentation',async(req,res)=>{
  const a=await member(req,{pending:true}),text=field(req.body,'text',2000);
  // A reviewed introduction is not silently replaced; a new version needs review.
  const {rowCount}=await pool.query("UPDATE memberships SET presentation=$1,presentation_state='pending',presentation_reviewed_at=NULL WHERE group_id=$2 AND subject=$3 AND profile_id=$4 AND role='member' AND presentation_state IN ('pending','rejected')",[text,a.groupId,a.subject,a.profileId]);
  if(!rowCount)throw new ApiError(409,'Presentation is not awaiting submission');res.sendStatus(204);
 });
 app.get('/v1/messenger/groups/:groupId/presentations',async(req,res)=>{
  const a=await member(req);
  const {rows}=await pool.query("SELECT profile_id,presentation FROM memberships WHERE group_id=$1 AND presentation_state='approved' ORDER BY presentation_reviewed_at DESC,profile_id LIMIT 50",[a.groupId]);
  const visible=await Promise.all(rows.map(async r=>!(await blocked(a,r.profile_id))));
  res.json({items:rows.filter((_,i)=>visible[i]).map(r=>({profileId:r.profile_id,text:r.presentation}))});
 });
 app.get('/v1/messenger/groups/:groupId/moderation/presentations',async(req,res)=>{
  const a=await member(req);moderator(a);
  const {rows}=await pool.query("SELECT profile_id,presentation FROM memberships WHERE group_id=$1 AND presentation_state='pending' AND presentation IS NOT NULL ORDER BY created_at,profile_id LIMIT 50",[a.groupId]);
  res.json({items:rows.map(r=>({profileId:r.profile_id,text:r.presentation}))});
 });
 app.post('/v1/messenger/groups/:groupId/moderation/presentations/:profileId',async(req,res)=>{
  const a=await member(req);moderator(a);
  exact(req.body,['decision','text']);
  const {decision,text}=req.body;
  if(!['approved','rejected'].includes(decision)||typeof text!=='string'||text.length>2000)throw new ApiError(400,'Invalid decision');
  // Compare the reviewed content to avoid approving an edited submission.
  const {rowCount}=await pool.query("UPDATE memberships SET presentation_state=$1,presentation_reviewed_at=now() WHERE group_id=$2 AND profile_id=$3 AND presentation_state='pending' AND presentation=$4",[decision,a.groupId,id(req.params.profileId),text]);
  if(!rowCount)throw new ApiError(409,'Presentation unavailable or changed');res.sendStatus(204);
 });
 app.get('/v1/messenger/groups/:groupId/moderation/messages',async(req,res)=>{
  const a=await member(req);moderator(a);
  const {rows}=await pool.query("SELECT * FROM messages WHERE group_id=$1 AND review_state='pending' AND (parent_id IS NULL OR EXISTS(SELECT 1 FROM messages p WHERE p.id=messages.parent_id AND p.review_state='approved')) ORDER BY created_at,id LIMIT 50",[a.groupId]);
  res.json({items:rows.map(dto)});
 });
 app.get('/v1/messenger/groups/:groupId/my-pending',async(req,res)=>{
  const a=await member(req);
  const {rows}=await pool.query("SELECT * FROM messages WHERE group_id=$1 AND author_subject=$2 AND review_state IN ('pending','rejected') AND (parent_id IS NULL OR EXISTS(SELECT 1 FROM messages p WHERE p.id=messages.parent_id AND p.review_state='approved')) ORDER BY created_at DESC,id DESC LIMIT 50",[a.groupId,a.subject]);
  res.json({items:rows.map(dto)});
 });
 app.post('/v1/messenger/groups/:groupId/moderation/messages/:messageId',async(req,res)=>{
  const a=await member(req);moderator(a);
  const decision=field(req.body,'decision',10);
  if(!['approved','rejected'].includes(decision))throw new ApiError(400,'Invalid decision');
  const messageId=id(req.params.messageId);
  const {rowCount}=await pool.query("UPDATE messages SET review_state=$1,reviewed_at=now(),reviewed_by=$2 WHERE group_id=$3 AND id=$4 AND review_state='pending' AND (parent_id IS NULL OR EXISTS(SELECT 1 FROM messages p WHERE p.id=messages.parent_id AND p.review_state='approved'))",[decision,a.profileId,a.groupId,messageId]);
  if(!rowCount)throw new ApiError(409,'Message unavailable or already reviewed');res.sendStatus(204);
  if(decision==='approved')events.publishGroup?.(a.groupId,messageId);
 });
 app.get('/v1/messenger/groups/:groupId/collections',async(req,res)=>{
  const a=await member(req);
  const {rows}=await pool.query('SELECT * FROM group_collections WHERE group_id=$1 ORDER BY created_at,id LIMIT 50',[a.groupId]);
  res.json({items:rows.map(collectionDto)});
 });
 app.post('/v1/messenger/groups/:groupId/collections',async(req,res)=>{
  const a=await member(req);moderator(a);
  exact(req.body,['name','kind','keyword']);
  const {kind,keyword}=req.body;
  const name=typeof req.body.name==='string'?req.body.name.trim():'';
  if(!name||name.length>80||!['text','keyword','highlights','photo','video','media'].includes(kind)||(kind==='keyword'?(typeof keyword!=='string'||!keyword.trim()||keyword.trim().length>80):keyword!==null))throw new ApiError(400,'Invalid collection');
  const c=await pool.connect();
  try{
   await c.query('BEGIN');await c.query('SELECT id FROM groups WHERE id=$1 FOR UPDATE',[a.groupId]);
   const {rows:[count]}=await c.query('SELECT count(*)::int AS total FROM group_collections WHERE group_id=$1',[a.groupId]);
   if(count.total>=30)throw new ApiError(409,'Collection limit reached');
   const {rows}=await c.query('INSERT INTO group_collections(id,group_id,name,kind,keyword) VALUES($1,$2,$3,$4,$5) RETURNING *',[randomUUID(),a.groupId,name,kind,kind==='keyword'?keyword.trim():null]);
   await c.query('COMMIT');res.status(201).json(collectionDto(rows[0]));
  }catch(e){await c.query('ROLLBACK');if(e.code==='23505')throw new ApiError(409,'Collection name already exists');throw e;}finally{c.release();}
 });
 app.get('/v1/messenger/groups/:groupId/collections/:collectionId',async(req,res)=>{
  const a=await member(req);
  const {rows}=await pool.query('SELECT * FROM group_collections WHERE group_id=$1 AND id=$2',[a.groupId,id(req.params.collectionId)]);
  if(!rows[0])throw new ApiError(404,'Collection unavailable');
  return list(req,res,null,rows[0].kind==='highlights',rows[0]);
 });
 app.delete('/v1/messenger/groups/:groupId/collections/:collectionId',async(req,res)=>{
  const a=await member(req);moderator(a);
  if(!(await pool.query('DELETE FROM group_collections WHERE group_id=$1 AND id=$2',[a.groupId,id(req.params.collectionId)])).rowCount)throw new ApiError(404,'Collection unavailable');
  res.sendStatus(204);
 });
 async function targetActive(a,profileId){
  const target=await call(identity,'messenger-target',identityKey,a.auth,{profileId});
  if(!target||target.profileId!==profileId||(target.ageVerified!==true&&!allowUnverified))throw new ApiError(404,'Conversation unavailable');
 }
 installDirect(app,{pool,actor,blocked,targetActive,id,field,ApiError,events,notificationAccessKey});

 app.get('/v1/messenger/groups/:groupId/gallery',async(req,res)=>{
  if(!allowGroupMedia)throw new ApiError(404,'Gallery unavailable');
  const kind=req.query.kind??'media';
  if(!['photo','video','media'].includes(kind))throw new ApiError(400,'Invalid gallery kind');
  return list(req,res,null,false,{kind});
 });
 app.post('/v1/messenger/groups/:groupId/media-messages',async(req,res)=>{
  if(!allowGroupMedia)throw new ApiError(403,'Media disabled');
  const a=await member(req);exact(req.body,['messageId','assetId','kind','text']);
  const messageId=id(req.body.messageId),assetId=id(req.body.assetId),kind=req.body.kind;
  if(!['photo','video'].includes(kind)||typeof req.body.text!=='string'||req.body.text.length>4000)throw new ApiError(400,'Invalid media message');
  const body=req.body.text.trim();
  const existing=await pool.query('SELECT * FROM messages WHERE id=$1',[messageId]);
  function same(r){return r.group_id===a.groupId&&r.author_subject===a.subject&&r.author_profile_id===a.profileId&&r.asset_id===assetId&&r.media_kind===kind&&r.body===body;}
  if(existing.rowCount){if(existing.rows[0].review_state==='removed')throw new ApiError(404,'Message unavailable');if(!same(existing.rows[0]))throw new ApiError(409,'Message ID unavailable');return res.status(200).json(dto(existing.rows[0]));}
  let claim;
  try{claim=await fetch(new URL('/internal/v1/group-claims',media),{method:'POST',headers:{authorization:a.auth,'x-profile-id':a.profileId,'x-service-key':mediaKey,'content-type':'application/json'},body:JSON.stringify({assetId,entryId:messageId,kind}),redirect:'error',signal:AbortSignal.timeout(5000)});}catch{throw new ApiError(503,'Media unavailable');}
  if([400,401,403,404,409].includes(claim.status))throw new ApiError(claim.status,'Asset unavailable');
  if(!claim.ok)throw new ApiError(503,'Media unavailable');
  const meta=await claim.json();if(meta.id!==assetId||meta.kind!==kind||meta.state!=='ready')throw new ApiError(503,'Invalid media response');
  const {rows}=await pool.query("INSERT INTO messages(id,group_id,author_profile_id,author_subject,body,asset_id,media_kind,review_state) SELECT $1,g.id,$3,$4,$5,$6,$7,CASE WHEN g.moderation_mode IN ('review','media_review') AND m.role='member' THEN 'pending' ELSE 'approved' END FROM groups g JOIN memberships m ON m.group_id=g.id AND m.subject=$4 AND m.profile_id=$3 WHERE g.id=$2 AND m.presentation_state IN ('approved','not_required') ON CONFLICT DO NOTHING RETURNING messages.*",[messageId,a.groupId,a.profileId,a.subject,body,assetId,kind]);
  if(!rows[0]){
   const prior=await pool.query('SELECT * FROM messages WHERE id=$1',[messageId]);
   if(prior.rows[0]?.review_state==='removed')throw new ApiError(404,'Message unavailable');if(!prior.rowCount||!same(prior.rows[0]))throw new ApiError(409,'Message unavailable');return res.status(200).json(dto(prior.rows[0]));
  }
  res.status(201).json(dto(rows[0]));
  if(rows[0].review_state==='approved')events.publishGroup?.(a.groupId,messageId,a.profileId);
 });
 for(const type of ['file','thumbnail'])app.get('/v1/messenger/groups/:groupId/messages/:messageId/media/'+type,async(req,res)=>{
  if(!allowGroupMedia)throw new ApiError(404,'Media unavailable');
  const a=await member(req);
  const {rows}=await pool.query('SELECT * FROM messages WHERE id=$1 AND group_id=$2',[id(req.params.messageId),a.groupId]);
  const en=rows[0];
  if(!en||!en.asset_id||(type==='thumbnail'&&en.media_kind==='photo'))throw new ApiError(404,'Media unavailable');
  // Pending content is available for review only, never through the gallery.
  if(en.review_state!=='approved'&&!(en.review_state==='pending'&&(en.author_subject===a.subject||['owner','admin'].includes(a.role))))throw new ApiError(404,'Media unavailable');
  if(en.review_state==='approved'&&await blocked(a,en.author_profile_id))throw new ApiError(404,'Media unavailable');
  const range=req.get('range');
  if(range&&!/^bytes=(?:[0-9]{1,16}-[0-9]{0,16}|-[0-9]{1,16})$/.test(range))throw new ApiError(400,'Invalid range');
  const controller=new AbortController(),close=()=>{if(!res.writableFinished)controller.abort();};res.once('close',close);
  try{
   const response=await fetch(new URL('/internal/v1/group-claims/'+en.id+'/'+en.asset_id+'/'+type,media),{headers:{'x-service-key':mediaKey,...(range?{range}:{})},redirect:'error',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(60000)])});
   if(response.status===416){const value=response.headers.get('content-range');if(value)res.set('Content-Range',value);res.status(416).end();return;}
   if(response.status===404)throw new ApiError(404,'Media unavailable');
   if(![200,206].includes(response.status)||!response.body)throw new ApiError(503,'Media unavailable');
   const expected=type==='thumbnail'||en.media_kind==='photo'?'image/jpeg':'video/mp4';
   if(response.headers.get('content-type')?.split(';')[0]!==expected)throw new ApiError(503,'Invalid media response');
   res.set('Content-Type',expected);res.set('X-Content-Type-Options','nosniff');
   for(const header of ['content-length','content-range','accept-ranges']){const v=response.headers.get(header);if(v)res.set(header,v);}
   res.status(response.status);await pipeline(Readable.fromWeb(response.body),res);
  }finally{res.removeListener('close',close);}
 });

 async function submitReport(a,body,targetType,targetId,containerId,evidenceText){
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||!['spam','harassment','illegal','nonconsensual','underage','other'].includes(body.category))throw new ApiError(400,'Invalid report category');
  let response;
  try{response=await fetch(new URL('/internal/v1/reports/submit',trust),{method:'POST',headers:{authorization:a.auth,'content-type':'application/json','x-service-name':'messenger','x-service-key':trustKey},body:JSON.stringify({actorProfileId:a.profileId,targetType,targetId,containerId,category:body.category,evidenceText:String(evidenceText??'').slice(0,5000)}),redirect:'error',signal:AbortSignal.timeout(5000)});}catch{throw new ApiError(503,'Trust unavailable');}
  if([400,401,403,404,429].includes(response.status))throw new ApiError(response.status,'Report unavailable');
  if(response.status!==204)throw new ApiError(503,'Trust unavailable');
 }

 app.post('/v1/messenger/groups/:groupId/messages/:messageId/report',async(req,res)=>{
  const a=await member(req),en=await message(a,req.params.messageId);
  if(en.asset_id&&!allowGroupMedia)throw new ApiError(404,'Message unavailable');
  if(en.parent_id)await message(a,en.parent_id);
  await submitReport(a,req.body,'group_message',en.id,a.groupId,en.body);res.sendStatus(202);
 });
 installRemovals(app,{pool,key:moderationKey,ApiError});
 app.use((req,res)=>res.status(404).json({message:'Not found'}));
 app.use((err,req,res,next)=>{if(res.headersSent)return next(err);if(err instanceof ApiError)return res.status(err.status).json({message:err.message});if(err.type==='entity.too.large')return res.status(413).json({message:'Request too large'});if(err.type==='entity.parse.failed')return res.status(400).json({message:'Invalid JSON'});res.status(503).json({message:'Messenger unavailable'});});
 return app;
}
