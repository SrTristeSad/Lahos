import express from 'express';
import {installRemovals} from './removals.mjs';
import {randomUUID} from 'node:crypto';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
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
const entryDto=e=>({id:e.id,channelId:e.channel_id,kind:e.kind,section:e.section,title:e.title,text:e.body,state:e.state,hasMedia:!!e.asset_id,createdAt:e.created_at});
const commentDto=c=>({id:c.id,profileId:c.profile_id,text:c.body,createdAt:c.created_at});
export function createChannels({pool,identityUrl,trustUrl,identityKey,trustKey,allowUnverified=false,mediaUrl='http://127.0.0.1:4106',mediaKey,allowChannelMedia=false,moderationKey}){
 const identity=upstream(identityUrl),trust=upstream(trustUrl),media=upstream(mediaUrl);
 if(allowChannelMedia&&!hex.test(mediaKey??''))throw new Error('Missing Media credential');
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

 // Independent Shorts surface; all interactions and playback still use the
 // canonical channel entry. The initial discovery mode is chronological.
 app.get('/v1/shorts/feed',async(req,res)=>{
  if(!allowChannelMedia)throw new ApiError(404,'Shorts unavailable');
  const a=await actor(req),mode=req.query.mode??'for-you',after=cursor(req);
  if(!['for-you','following'].includes(mode)||Object.keys(req.query).some(k=>!['mode','cursor'].includes(k)))throw new ApiError(400,'Invalid feed query');
  const {rows}=await pool.query(`
   SELECT e.*, c.name AS channel_name,c.owner_subject,c.owner_profile_id,
    EXISTS(SELECT 1 FROM subscriptions s WHERE s.channel_id=c.id AND s.subject=$1) AS subscribed,
    (SELECT count(*)::int FROM entry_likes l WHERE l.entry_id=e.id) AS likes,
    EXISTS(SELECT 1 FROM entry_likes l WHERE l.entry_id=e.id AND l.subject=$1) AS liked,
    (SELECT count(*)::int FROM entry_comments x WHERE x.entry_id=e.id AND x.deleted_at IS NULL) AS comments
   FROM entries e JOIN channels c ON c.id=e.channel_id
   WHERE c.kind='shorts' AND e.kind='short' AND e.section='shorts'
    AND e.state='published' AND e.deleted_at IS NULL AND e.asset_id IS NOT NULL
    AND ($2::boolean=false OR EXISTS(SELECT 1 FROM subscriptions s WHERE s.channel_id=c.id AND s.subject=$1))
    AND ($3::uuid IS NULL OR (e.published_at,e.id)<(SELECT published_at,id FROM entries WHERE id=$3 AND kind='short' AND state='published'))
   ORDER BY e.published_at DESC,e.id DESC LIMIT 20
  `,[a.subject,mode==='following',after]);
  // Check each distinct creator channel once per page. Dependency failures
  // fail closed. Cursor advances through scanned rows, not just visible rows.
  const checks=new Map();
  for(const row of rows)if(!checks.has(row.channel_id))checks.set(row.channel_id,visible(a,{id:row.channel_id,owner_subject:row.owner_subject,owner_profile_id:row.owner_profile_id}));
  const access=await Promise.all([...checks].map(async([cid,check])=>[cid,await check]));
  const allowed=new Map(access);
  const items=rows.filter(row=>allowed.get(row.channel_id)).map(row=>{
   const resource=base+'/'+row.channel_id+'/entries/'+row.id;
   return {...entryDto(row),publishedAt:row.published_at,channel:{id:row.channel_id,name:row.channel_name},subscribed:row.subscribed,likes:row.likes,liked:row.liked,comments:row.comments,mediaPath:resource+'/media/file',thumbnailPath:resource+'/media/thumbnail'};
  });
  res.json({mode,items,nextCursor:rows.length===20?rows.at(-1).id:null});
 });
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
  const {rows}=await pool.query("INSERT INTO entries(id,channel_id,kind,section,title,body,state,published_at) VALUES($1,$2,$3,$4,$5,$6,$7,CASE WHEN $7='published' THEN now() ELSE NULL END) RETURNING *",[randomUUID(),c.id,kind,section,title,body,kind==='text'?'published':'draft']);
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
 app.put(base+'/:channelId/entries/:entryId/publish-media',async(req,res)=>{
  if(!allowChannelMedia)throw new ApiError(403,'Media publishing is not enabled');
  const a=await actor(req),c=await channel(a,req.params.channelId);owner(a,c);
  exact(req.body,['assetId']);
  const entryId=id(req.params.entryId),assetId=id(req.body.assetId);
  const {rows}=await pool.query('SELECT * FROM entries WHERE channel_id=$1 AND id=$2 AND deleted_at IS NULL',[c.id,entryId]);
  const en=rows[0];
  if(!en||en.kind==='text')throw new ApiError(404,'Draft unavailable');
  if(en.state==='published'){
   if(en.asset_id!==assetId)throw new ApiError(409,'Entry already published');
   return res.json(entryDto(en));
  }
  let claim;
  try{claim=await fetch(new URL('/internal/v1/channel-claims',media),{method:'POST',headers:{'content-type':'application/json','x-service-key':mediaKey,'x-profile-id':a.profileId,authorization:a.auth},body:JSON.stringify({assetId,entryId,kind:en.kind}),redirect:'error',signal:AbortSignal.timeout(5000)});}catch{throw new ApiError(503,'Media unavailable');}
  if([400,401,403,404,409].includes(claim.status))throw new ApiError(claim.status,'Asset unavailable');
  if(!claim.ok)throw new ApiError(503,'Media unavailable');
  const meta=await claim.json();
  if(meta.id!==assetId||meta.state!=='ready'||meta.kind!==en.kind)throw new ApiError(503,'Invalid media response');
  const update=await pool.query("UPDATE entries SET state='published',asset_id=$1,published_at=now() WHERE channel_id=$2 AND id=$3 AND deleted_at IS NULL AND state='draft' RETURNING *",[assetId,c.id,entryId]);
  if(!update.rowCount){
   const prior=await pool.query("SELECT * FROM entries WHERE channel_id=$1 AND id=$2 AND asset_id=$3 AND deleted_at IS NULL AND state='published'",[c.id,entryId,assetId]);
   if(!prior.rowCount)throw new ApiError(409,'Entry unavailable');return res.json(entryDto(prior.rows[0]));
  }
  res.json(entryDto(update.rows[0]));
 });
 for(const type of ['file','thumbnail'])app.get(base+'/:channelId/entries/:entryId/media/'+type,async(req,res)=>{
  if(!allowChannelMedia)throw new ApiError(404,'Media unavailable');
  const a=await actor(req),c=await channel(a,req.params.channelId),en=await entry(a,c,req.params.entryId);
  if(!en.asset_id||(type==='thumbnail'&&en.kind==='photo'))throw new ApiError(404,'Media unavailable');
  const range=req.get('range');
  if(range&&!/^bytes=(?:[0-9]{1,16}-[0-9]{0,16}|-[0-9]{1,16})$/.test(range))throw new ApiError(400,'Invalid range');
  const controller=new AbortController();
  const close=()=>{if(!res.writableFinished)controller.abort();};res.once('close',close);
  try{
   const response=await fetch(new URL('/internal/v1/channel-claims/'+en.id+'/'+en.asset_id+'/'+type,media),{headers:{'x-service-key':mediaKey,...(range?{range}:{})},redirect:'error',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(60000)])});
   if(response.status===416){const value=response.headers.get('content-range');if(value)res.set('Content-Range',value);res.status(416).end();return;}
   if(response.status===404)throw new ApiError(404,'Media unavailable');
   if(![200,206].includes(response.status)||!response.body)throw new ApiError(503,'Media unavailable');
   const expected=type==='thumbnail'||en.kind==='photo'?'image/jpeg':'video/mp4';
   if(response.headers.get('content-type')?.split(';')[0]!==expected)throw new ApiError(503,'Invalid media response');
   res.set('Content-Type',expected);res.set('X-Content-Type-Options','nosniff');
   for(const header of ['content-length','content-range','accept-ranges']){const v=response.headers.get(header);if(v)res.set(header,v);}
   res.status(response.status);await pipeline(Readable.fromWeb(response.body),res);
  }finally{res.removeListener('close',close);}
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
  const authors=new Map();
  for(const row of rows)if(!authors.has(row.profile_id))authors.set(row.profile_id,blocked(a,row.profile_id));
  const checks=await Promise.all(rows.map(r=>authors.get(r.profile_id)));res.json(page(rows,rows.filter((_,i)=>!checks[i]).map(commentDto)));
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

 async function submitReport(a,body,targetType,targetId,containerId,evidenceText){
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||!['spam','harassment','illegal','nonconsensual','underage','other'].includes(body.category))throw new ApiError(400,'Invalid report category');
  let response;
  try{response=await fetch(new URL('/internal/v1/reports/submit',trust),{method:'POST',headers:{authorization:a.auth,'content-type':'application/json','x-service-name':'channels','x-service-key':trustKey},body:JSON.stringify({actorProfileId:a.profileId,targetType,targetId,containerId,category:body.category,evidenceText:String(evidenceText??'').slice(0,5000)}),redirect:'error',signal:AbortSignal.timeout(5000)});}catch{throw new ApiError(503,'Trust unavailable');}
  if([400,401,403,404,429].includes(response.status))throw new ApiError(response.status,'Report unavailable');
  if(response.status!==204)throw new ApiError(503,'Trust unavailable');
 }

 app.post(base+'/:channelId/report',async(req,res)=>{
  const a=await actor(req),c=await channel(a,req.params.channelId);
  await submitReport(a,req.body,'channel',c.id,null,c.name);res.sendStatus(202);
 });
 app.post(base+'/:channelId/entries/:entryId/report',async(req,res)=>{
  const a=await actor(req),c=await channel(a,req.params.channelId),en=await entry(a,c,req.params.entryId);
  if(en.asset_id&&!allowChannelMedia)throw new ApiError(404,'Entry unavailable');
  await submitReport(a,req.body,'channel_entry',en.id,c.id,en.title+'\n'+en.body);res.sendStatus(202);
 });
 app.post(base+'/:channelId/entries/:entryId/comments/:commentId/report',async(req,res)=>{
  const a=await actor(req),c=await channel(a,req.params.channelId),en=await entry(a,c,req.params.entryId);
  if(en.asset_id&&!allowChannelMedia)throw new ApiError(404,'Entry unavailable');
  const {rows}=await pool.query('SELECT * FROM entry_comments WHERE id=$1 AND entry_id=$2 AND deleted_at IS NULL',[id(req.params.commentId),en.id]);
  if(!rows[0]||await blocked(a,rows[0].profile_id))throw new ApiError(404,'Comment unavailable');
  await submitReport(a,req.body,'channel_comment',rows[0].id,en.id,rows[0].body);res.sendStatus(202);
 });
 installRemovals(app,{pool,key:moderationKey,ApiError});
 app.use((req,res)=>res.status(404).json({message:'Not found'}));
 app.use((err,req,res,next)=>{if(res.headersSent)return next(err);if(err instanceof ApiError)return res.status(err.status).json({message:err.message});if(err.type==='entity.too.large')return res.status(413).json({message:'Request too large'});if(err.type==='entity.parse.failed')return res.status(400).json({message:'Invalid JSON'});res.status(503).json({message:'Channels unavailable'});});
 return app;
}
