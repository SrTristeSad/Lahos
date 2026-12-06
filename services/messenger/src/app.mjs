import express from 'express';
import {randomUUID} from 'node:crypto';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,hex=/^[0-9a-f]{64}$/;
class ApiError extends Error{constructor(status,message){super(message);this.status=status;}}
function id(v){if(typeof v!=='string'||!uuid.test(v))throw new ApiError(400,'Invalid identifier');return v.toLowerCase();}
function field(body,key,max){
 if(!body||Array.isArray(body)||Object.keys(body).length!==1||typeof body[key]!=='string')throw new ApiError(400,'Invalid body');
 const value=body[key].trim();if(!value||value.length>max)throw new ApiError(400,'Invalid length');return value;
}
function url(v){const u=new URL(v);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw new Error('Invalid dependency URL');return u;}
const dto=r=>({id:r.id,groupId:r.group_id,profileId:r.author_profile_id,text:r.body,parentId:r.parent_id,createdAt:r.created_at,...(r.likes!==undefined?{likes:r.likes,replies:r.replies,liked:r.liked}: {})});
export function createMessenger({pool,identityUrl,trustUrl,identityKey,trustKey,allowUnverified=false}){
 const identity=url(identityUrl),trust=url(trustUrl);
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
 async function member(req){
  const a=await actor(req),groupId=id(req.params.groupId);
  const {rows}=await pool.query('SELECT role,profile_id FROM memberships WHERE group_id=$1 AND subject=$2',[groupId,a.subject]);
  if(!rows[0]||rows[0].profile_id!==a.profileId)throw new ApiError(404,'Group unavailable');
  await checkBan(a,groupId);return {...a,groupId,role:rows[0].role};
 }
 async function message(a,messageId){
  const {rows}=await pool.query('SELECT * FROM messages WHERE id=$1 AND group_id=$2',[id(messageId),a.groupId]);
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
  const {rowCount}=await pool.query("INSERT INTO memberships(group_id,subject,profile_id,role) VALUES($1,$2,$3,'member') ON CONFLICT(group_id,subject) DO UPDATE SET profile_id=memberships.profile_id WHERE memberships.profile_id=excluded.profile_id",[groupId,a.subject,a.profileId]);
  if(!rowCount)throw new ApiError(409,'Account already joined');res.sendStatus(204);
 });
 app.post('/v1/messenger/groups/:groupId/leave',async(req,res)=>{
  const a=await actor(req),groupId=id(req.params.groupId);
  const {rowCount}=await pool.query("DELETE FROM memberships WHERE group_id=$1 AND subject=$2 AND profile_id=$3 AND role='member'",[groupId,a.subject,a.profileId]);
  if(!rowCount)throw new ApiError(404,'Membership unavailable');res.sendStatus(204);
 });
 app.get('/v1/messenger/groups',async(req,res)=>{
  const a=await actor(req);
  const {rows}=await pool.query('SELECT g.id,g.name,m.role FROM groups g JOIN memberships m ON m.group_id=g.id WHERE m.subject=$1 AND m.profile_id=$2 ORDER BY m.created_at DESC LIMIT 100',[a.subject,a.profileId]);
  const allowed=[];
  for(const g of rows){try{await checkBan(a,g.id);allowed.push(g);}catch(e){if(!(e instanceof ApiError)||e.status!==403)throw e;}}
  res.json({items:allowed});
 });
 async function write(req,res,parentId=null){
  const a=await member(req);if(parentId){const p=await message(a,parentId);if(p.parent_id)throw new ApiError(400,'Reply to the original message');}
  const body=field(req.body,'text',4000);
  const {rows}=await pool.query('INSERT INTO messages(id,group_id,author_profile_id,author_subject,body,parent_id) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[randomUUID(),a.groupId,a.profileId,a.subject,body,parentId]);
  res.status(201).json(dto(rows[0]));
 }
 app.post('/v1/messenger/groups/:groupId/messages',(req,res)=>write(req,res));
 app.post('/v1/messenger/groups/:groupId/messages/:messageId/replies',(req,res)=>write(req,res,id(req.params.messageId)));
 async function list(req,res,parentId=null,highlight=false){
  const a=await member(req);if(parentId)await message(a,parentId);
  const cursor=req.query.cursor===undefined?null:id(req.query.cursor);
  const stats="SELECT m.*, (SELECT count(*)::int FROM message_likes l WHERE l.message_id=m.id) AS likes, (SELECT count(*)::int FROM messages r WHERE r.parent_id=m.id) AS replies, EXISTS(SELECT 1 FROM message_likes l WHERE l.message_id=m.id AND l.subject=$4) AS liked";
  const filter=" FROM messages m WHERE m.group_id=$1 AND m.parent_id IS NOT DISTINCT FROM $2::uuid AND ($3::uuid IS NULL OR (m.created_at,m.id)<(SELECT created_at,id FROM messages WHERE id=$3 AND group_id=$1))";
  // Highlight ordering uses a bounded recent candidate set and ranks in JS.
  const {rows}=await pool.query(stats+filter+" ORDER BY m.created_at DESC,m.id DESC LIMIT "+(highlight?100:20),[a.groupId,parentId,highlight?null:cursor,a.subject]);
  const visible=await Promise.all(rows.map(async r=>!(await blocked(a,r.author_profile_id))));
  let items=rows.filter((_,i)=>visible[i]);
  if(highlight)items=items.filter(r=>Date.now()-new Date(r.created_at).getTime()<7*86400000&&r.likes+r.replies>0).sort((a,b)=>(b.likes+3*b.replies)-(a.likes+3*a.replies)).slice(0,20);
  res.json({items:items.map(dto),nextCursor:!highlight&&rows.length===20?rows.at(-1).id:null});
 }
 app.get('/v1/messenger/groups/:groupId/messages',(req,res)=>list(req,res));
 app.get('/v1/messenger/groups/:groupId/messages/:messageId/replies',(req,res)=>list(req,res,id(req.params.messageId)));
 app.get('/v1/messenger/groups/:groupId/highlights',(req,res)=>list(req,res,null,true));
 for(const method of ['put','delete'])app[method]('/v1/messenger/groups/:groupId/messages/:messageId/like',async(req,res)=>{
  const a=await member(req),m=await message(a,req.params.messageId);
  if(method==='put')await pool.query('INSERT INTO message_likes(message_id,subject) VALUES($1,$2) ON CONFLICT DO NOTHING',[m.id,a.subject]);
  else await pool.query('DELETE FROM message_likes WHERE message_id=$1 AND subject=$2',[m.id,a.subject]);res.sendStatus(204);
 });
 app.post('/v1/messenger/groups/:groupId/bans/:action',async(req,res)=>{
  const a=await member(req);if(a.role!=='owner')throw new ApiError(403,'Forbidden');
  const action=req.params.action;if(!['add','remove'].includes(action))throw new ApiError(404,'Not found');
  const targetProfileId=id(field(req.body,'targetProfileId',36));
  const {rows}=await pool.query("SELECT role FROM memberships WHERE group_id=$1 AND profile_id=$2",[a.groupId,targetProfileId]);
  if(!rows[0]||rows[0].role==='owner')throw new ApiError(404,'Member unavailable');
  await call(trust,'bans/'+action,trustKey,a.auth,{actorProfileId:a.profileId,targetProfileId,resourceId:a.groupId});res.sendStatus(204);
 });
 app.use((req,res)=>res.status(404).json({message:'Not found'}));
 app.use((err,req,res,next)=>{if(res.headersSent)return next(err);if(err instanceof ApiError)return res.status(err.status).json({message:err.message});if(err.type==='entity.too.large')return res.status(413).json({message:'Request too large'});if(err.type==='entity.parse.failed')return res.status(400).json({message:'Invalid JSON'});res.status(503).json({message:'Messenger unavailable'});});
 return app;
}
