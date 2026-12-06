import express from 'express';
import {randomUUID} from 'node:crypto';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,hex=/^[a-f0-9]{64}$/;
class ApiError extends Error{constructor(status,message){super(message);this.status=status;}}
const id=v=>{if(typeof v!=='string'||!uuid.test(v))throw new ApiError(400,'Invalid identifier');return v.toLowerCase();};
function exact(body,keys){if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==keys.length||keys.some(k=>!Object.hasOwn(body,k)))throw new ApiError(400,'Invalid body');}
function text(v,max,min=0){if(typeof v!=='string'||v.trim().length<min||v.trim().length>max)throw new ApiError(400,'Invalid text');return v.trim();}
function upstream(v){const u=new URL(v);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw new Error('Invalid dependency URL');return u;}
const layout={
 traditional:{timeline:['text','photo','video']},
 video:{community:['text','photo'],videos:['video']},
 shorts:{shorts:['short']}
};
const channelDto=c=>({id:c.id,name:c.name,kind:c.kind,createdAt:c.created_at});
const entryDto=e=>({id:e.id,channelId:e.channel_id,kind:e.kind,section:e.section,title:e.title,text:e.body,state:e.state,createdAt:e.created_at});
const commentDto=c=>({id:c.id,profileId:c.profile_id,text:c.body,createdAt:c.created_at});
export function createChannels({pool,identityUrl,trustUrl,identityKey,trustKey,allowUnverified=false}){
 const identity=upstream(identityUrl),trust=upstream(trustUrl);
 if(!hex.test(identityKey??'')||!hex.test(trustKey??''))throw new Error('Missing credentials');
 const app=express();app.disable('x-powered-by');app.use((req,res,next)=>{res.set('Cache-Control','no-store');next();});app.use(express.json({limit:'32kb'}));
 const base='/v1/channels';
 app.get('/health',async(req,res)=>{await pool.query('SELECT 1');res.json({status:'ok',service:'channels'});});
 async function call(url,path,key,auth,body){
  let r;try{r=await fetch(new URL('/internal/v1/'+path,url),{method:'POST',headers:{'content-type':'application/json',authorization:auth,'x-service-name':'channels','x-service-key':key},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(4000)});}catch{throw new ApiError(503,'Dependency unavailable');}
  if([400,401,403,404].includes(r.status))throw new ApiError(r.status,'Request denied');
  if(!r.ok)throw new ApiError(503,'Dependency unavailable');return r.status===204?null:r.json();
 }
 async function actor(req){
  const auth=req.get('authorization');if(!auth||!/^Bearer [a-f0-9]{64}$/.test(auth))throw new ApiError(401,'Unauthorized');
  const selected=req.get('x-profile-id');
  const a=await call(identity,'channel-actor',identityKey,auth,selected?{profileId:id(selected)}:{});
  if(!a||!uuid.test(a.profileId??'')||!hex.test(a.subject??''))throw new ApiError(503,'Invalid identity');
  if(a.ageVerified!==true&&!allowUnverified)throw new ApiError(403,'Age verification required');return {...a,auth};
 }
 async function blocked(a,profileId){
  if(a.profileId===profileId)return false;
  const result=await call(trust,'blocks/check',trustKey,a.auth,{actorProfileId:a.profileId,targetProfileId:profileId});
  if(typeof result?.restricted!=='boolean')throw new ApiError(503,'Invalid restriction response');return result.restricted;
 }
 async function visible(a,c){
  if(c.owner_subject===a.subject)return true;
  if(await blocked(a,c.owner_profile_id))return false;
  const b=await call(trust,'bans/check',trustKey,a.auth,{actorProfileId:a.profileId,resourceId:c.id});
  if(typeof b?.restricted!=='boolean')throw new ApiError(503,'Invalid restriction response');return !b.restricted;
 }
 async function channel(a,v){
  const {rows}=await pool.query('SELECT * FROM channels WHERE id=$1',[id(v)]);
  if(!rows[0]||!(await visible(a,rows[0])))throw new ApiError(404,'Channel unavailable');return rows[0];
 }
 function owner(a,c){if(a.subject!==c.owner_subject)throw new ApiError(403,'Forbidden');}
 async function entry(a,c,v){
  const {rows}=await pool.query("SELECT * FROM entries WHERE channel_id=$1 AND id=$2 AND deleted_at IS NULL AND state='published'",[c.id,id(v)]);
  if(!rows[0])throw new ApiError(404,'Entry unavailable');return rows[0];
 }
 const cursor=req=>req.query.cursor===undefined?null:id(req.query.cursor);
 const page=(rows,items)=>({items,nextCursor:rows.length===20?rows.at(-1).id:null});
 app.post(base,async(req,res)=>{
  const a=await actor(req);exact(req.body,['name','kind']);
  const name=text(req.body.name,100,1),kind=req.body.kind;
  if(typeof kind!=='string'||!Object.hasOwn(layout,kind))throw new ApiError(400,'Invalid channel kind');
  const {rows}=await pool.query('INSERT INTO channels(id,owner_subject,owner_profile_id,name,kind) VALUES($1,$2,$3,$4,$5) RETURNING *',[randomUUID(),a.subject,a.profileId,name,kind]);
  res.status(201).json(channelDto(rows[0]));
 });
 app.get(base,async(req,res)=>{
  const a=await actor(req),after=cursor(req);
  const {rows}=await pool.query('SELECT * FROM channels WHERE ($1::uuid IS NULL OR (created_at,id)<(SELECT created_at,id FROM channels WHERE id=$1)) ORDER BY created_at DESC,id DESC LIMIT 20',[after]);
  const checks=await Promise.all(rows.map(c=>visible(a,c)));res.json(page(rows,rows.filter((_,i)=>checks[i]).map(channelDto)));
 });
 app.get(base+'/:channelId',async(req,res)=>{
  const a=await actor(req),c=await channel(a,req.params.channelId);
  const {rows}=await pool.query('SELECT count(*)::int AS subscribers,coalesce(bool_or(subject=$2),false) AS subscribed FROM subscriptions WHERE channel_id=$1',[c.id,a.subject]);
  res.json({...channelDto(c),...rows[0],canManage:c.owner_subject===a.subject});
 });
 for(const method of ['put','delete'])app[method](base+'/:channelId/subscription',async(req,res)=>{
  const a=await actor(req),cid=id(req.params.channelId);
  if(method==='put'){const c=await channel(a,cid);if(c.owner_subject===a.subject)throw new ApiError(400,'Cannot subscribe to own channel');await pool.query('INSERT INTO subscriptions(channel_id,subject) VALUES($1,$2) ON CONFLICT DO NOTHING',[cid,a.subject]);}
  else await pool.query('DELETE FROM subscriptions WHERE channel_id=$1 AND subject=$2',[cid,a.subject]);res.sendStatus(204);
 });
 app.post(base+'/:channelId/entries',async(req,res)=>{
  const a=await actor(req),c=await channel(a,req.params.channelId);owner(a,c);
  exact(req.body,['kind','section','title','text']);
  const {kind,section}=req.body;
  if(typeof section!=='string'||!Object.hasOwn(layout[c.kind],section)||!layout[c.kind][section].includes(kind))throw new ApiError(400,'Content incompatible with channel');
  const title=text(req.body.title,150),body=text(req.body.text,5000,kind==='text'?1:0);
  if(kind!=='text'&&!title)throw new ApiError(400,'Title required');
  const {rows}=await pool.query('INSERT INTO entries(id,channel_id,kind,section,title,body,state) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',[randomUUID(),c.id,kind,section,title,body,kind==='text'?'published':'draft']);
  res.status(201).json(entryDto(rows[0]));
 });
 app.get(base+'/:channelId/entries',async(req,res)=>{
  const a=await actor(req),c=await channel(a,req.params.channelId),after=cursor(req),section=req.query.section;
  if(typeof section!=='string'||!Object.hasOwn(layout[c.kind],section))throw new ApiError(400,'Invalid section');
  const {rows}=await pool.query("SELECT * FROM entries WHERE channel_id=$1 AND section=$2 AND deleted_at IS NULL AND state='published' AND ($3::uuid IS NULL OR (created_at,id)<(SELECT created_at,id FROM entries WHERE id=$3 AND channel_id=$1 AND section=$2 AND state='published')) ORDER BY created_at DESC,id DESC LIMIT 20",[c.id,section,after]);
  res.json(page(rows,rows.map(entryDto)));
 });
 app.get(base+'/:channelId/drafts',async(req,res)=>{
  const a=await actor(req),c=await channel(a,req.params.channelId);owner(a,c);
  const {rows}=await pool.query("SELECT * FROM entries WHERE channel_id=$1 AND state='draft' AND deleted_at IS NULL ORDER BY created_at DESC,id DESC LIMIT 50",[c.id]);
  res.json({items:rows.map(entryDto)});
 });
 app.delete(base+'/:channelId/entries/:entryId',async(req,res)=>{
  const a=await actor(req),c=await channel(a,req.params.channelId);owner(a,c);
  if(!(await pool.query('UPDATE entries SET deleted_at=now() WHERE channel_id=$1 AND id=$2 AND deleted_at IS NULL',[c.id,id(req.params.entryId)])).rowCount)throw new ApiError(404,'Entry unavailable');res.sendStatus(204);
 });
 app.get(base+'/:channelId/entries/:entryId',async(req,res)=>{
  const a=await actor(req),c=await channel(a,req.params.channelId),en=await entry(a,c,req.params.entryId);
  const {rows}=await pool.query('SELECT count(*)::int AS likes,coalesce(bool_or(subject=$2),false) AS liked FROM entry_likes WHERE entry_id=$1',[en.id,a.subject]);res.json({...entryDto(en),...rows[0]});
 });
 for(const method of ['put','delete'])app[method](base+'/:channelId/entries/:entryId/like',async(req,res)=>{
  const a=await actor(req),c=await channel(a,req.params.channelId),en=await entry(a,c,req.params.entryId);
  if(method==='put')await pool.query('INSERT INTO entry_likes(entry_id,subject) VALUES($1,$2) ON CONFLICT DO NOTHING',[en.id,a.subject]);
  else await pool.query('DELETE FROM entry_likes WHERE entry_id=$1 AND subject=$2',[en.id,a.subject]);res.sendStatus(204);
 });
 app.post(base+'/:channelId/entries/:entryId/comments',async(req,res)=>{
  const a=await actor(req),c=await channel(a,req.params.channelId),en=await entry(a,c,req.params.entryId);exact(req.body,['text']);
  const {rows}=await pool.query('INSERT INTO entry_comments(id,entry_id,profile_id,subject,body) VALUES($1,$2,$3,$4,$5) RETURNING *',[randomUUID(),en.id,a.profileId,a.subject,text(req.body.text,2000,1)]);res.status(201).json(commentDto(rows[0]));
 });
 app.get(base+'/:channelId/entries/:entryId/comments',async(req,res)=>{
  const a=await actor(req),c=await channel(a,req.params.channelId),en=await entry(a,c,req.params.entryId),after=cursor(req);
  const {rows}=await pool.query('SELECT * FROM entry_comments WHERE entry_id=$1 AND deleted_at IS NULL AND ($2::uuid IS NULL OR (created_at,id)<(SELECT created_at,id FROM entry_comments WHERE id=$2 AND entry_id=$1)) ORDER BY created_at DESC,id DESC LIMIT 20',[en.id,after]);
  const checks=await Promise.all(rows.map(r=>blocked(a,r.profile_id)));res.json(page(rows,rows.filter((_,i)=>!checks[i]).map(commentDto)));
 });
 app.delete(base+'/:channelId/entries/:entryId/comments/:commentId',async(req,res)=>{
  const a=await actor(req),c=await channel(a,req.params.channelId),en=await entry(a,c,req.params.entryId);
  const {rowCount}=await pool.query('UPDATE entry_comments SET deleted_at=now() WHERE entry_id=$1 AND id=$2 AND deleted_at IS NULL AND (subject=$3 OR $4::boolean)',[en.id,id(req.params.commentId),a.subject,c.owner_subject===a.subject]);
  if(!rowCount)throw new ApiError(404,'Comment unavailable');res.sendStatus(204);
 });
 app.post(base+'/:channelId/bans/:action',async(req,res)=>{
  const a=await actor(req),c=await channel(a,req.params.channelId);owner(a,c);
  if(!['add','remove'].includes(req.params.action))throw new ApiError(404,'Not found');
  exact(req.body,['commentId']);
  const {rows}=await pool.query('SELECT ec.profile_id FROM entry_comments ec JOIN entries e ON e.id=ec.entry_id WHERE ec.id=$1 AND e.channel_id=$2',[id(req.body.commentId),c.id]);
  if(!rows[0])throw new ApiError(404,'Comment unavailable');
  await call(trust,'bans/'+req.params.action,trustKey,a.auth,{actorProfileId:a.profileId,targetProfileId:rows[0].profile_id,resourceId:c.id});res.sendStatus(204);
 });
 app.use((req,res)=>res.status(404).json({message:'Not found'}));
 app.use((err,req,res,next)=>{if(res.headersSent)return next(err);if(err instanceof ApiError)return res.status(err.status).json({message:err.message});if(err.type==='entity.too.large')return res.status(413).json({message:'Request too large'});if(err.type==='entity.parse.failed')return res.status(400).json({message:'Invalid JSON'});res.status(503).json({message:'Channels unavailable'});});
 return app;
}
