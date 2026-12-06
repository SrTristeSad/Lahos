import express from 'express';
import {installClassification} from './classification.mjs';
import {randomUUID,timingSafeEqual} from 'node:crypto';
import {writeFile,unlink} from 'node:fs/promises';
import {assetPath,formatOf,MAX_UPLOAD,UUID} from './storage.mjs';
const hex=/^[0-9a-f]{64}$/;
class ApiError extends Error{constructor(status,message){super(message);this.status=status;}}
const dto=r=>({id:r.id,kind:r.kind,state:r.state,classification:r.classification,width:r.width,height:r.height,durationSeconds:r.duration_seconds,outputBytes:r.output_bytes,createdAt:r.created_at});
export function createMedia({pool,root,identityUrl,identityKey,allowUnverified=false,channelKey,allowChannelMedia=false,groupKey,allowGroupMedia=false,classificationKey,allowClassification=false,allowUploads=false}){
 const upstream=new URL(identityUrl);
 if(!['http:','https:'].includes(upstream.protocol)||upstream.username||upstream.password||upstream.pathname!=='/'||upstream.search||upstream.hash||!hex.test(identityKey??''))throw new Error('Invalid Identity configuration');
 const app=express();app.disable('x-powered-by');
 app.use((req,res,next)=>{res.set('Cache-Control','no-store');res.set('X-Content-Type-Options','nosniff');next();});
 app.get('/health',async(req,res)=>{await pool.query('SELECT 1');res.json({status:'ok',service:'media'});});
 async function actor(req){
  const auth=req.get('authorization'),profileId=req.get('x-profile-id');
  if(!auth||!/^Bearer [a-f0-9]{64}$/.test(auth))throw new ApiError(401,'Unauthorized');
  if(!profileId||!UUID.test(profileId))throw new ApiError(400,'Profile required');
  let r;try{r=await fetch(new URL('/internal/v1/resolve-profile',upstream),{method:'POST',headers:{authorization:auth,'content-type':'application/json','x-service-name':'media','x-service-key':identityKey},body:JSON.stringify({profileId:profileId.toLowerCase()}),redirect:'error',signal:AbortSignal.timeout(4000)});}catch{throw new ApiError(503,'Identity unavailable');}
  if([401,404].includes(r.status))throw new ApiError(r.status,'Unauthorized profile');
  if(!r.ok)throw new ApiError(503,'Identity unavailable');
  const a=await r.json();
  if(!hex.test(a.subject??'')||a.profileId!==profileId.toLowerCase())throw new ApiError(503,'Invalid identity response');
  if(a.ageVerified!==true&&!allowUnverified)throw new ApiError(403,'Age verification required');return a;
 }
 app.get('/v1/media/capabilities',async(req,res)=>{
  await actor(req);
  res.json({uploadEnabled:allowUploads,syntheticOnly:true,publicationEnabled:false,photoMaxBytes:8*1024*1024,videoMaxBytes:MAX_UPLOAD,formats:{photo:['jpeg','png'],video:['mp4'],short:['mp4']}});
 });
 app.get('/v1/media/assets',async(req,res)=>{
  const a=await actor(req);
  if(Object.keys(req.query).length)throw new ApiError(400,'Invalid query');
  const {rows}=await pool.query('SELECT * FROM assets WHERE owner_subject=$1 AND owner_profile_id=$2 ORDER BY created_at DESC,id DESC LIMIT 20',[a.subject,a.profileId]);
  res.json({items:rows.map(dto)});
 });
 let uploads=0;
 function uploadGate(req,res,next){
  if(!allowUploads)return res.status(403).json({message:'Development uploads disabled'});
  next();
 }
 function reserve(req,res,next){
  if(uploads>=2)return res.status(429).json({message:'Upload capacity reached'});
  const raw=req.get('content-length');
  if(!raw||!/^\d+$/.test(raw))return res.status(411).json({message:'Content-Length required'});
  const length=Number(raw);
  if(length<1||length>MAX_UPLOAD)return res.status(413).json({message:'Invalid upload size'});
  if(req.get('content-encoding')&&req.get('content-encoding')!=='identity')return res.status(415).json({message:'Compression not accepted'});
  if(req.get('content-type')!=='application/octet-stream')return res.status(415).json({message:'Binary body required'});
  if(!['photo','video','short'].includes(req.get('x-media-kind')))return res.status(400).json({message:'Invalid media kind'});
  uploads++;let done=false;
  const release=()=>{if(!done){done=true;uploads--;}};
  res.once('finish',release);res.once('close',release);next();
 }
 app.post('/v1/media/assets',uploadGate,reserve,async(req,res,next)=>{req.actor=await actor(req);next();},express.raw({type:'application/octet-stream',limit:MAX_UPLOAD,inflate:false}),async(req,res)=>{
  const a=req.actor,kind=req.get('x-media-kind'),body=req.body;
  if(!Buffer.isBuffer(body)||!body.length||body.length!==Number(req.get('content-length')))throw new ApiError(400,'Invalid binary body');
  const format=formatOf(body);
  if(kind==='photo'?!['jpeg','png'].includes(format):format!=='mp4')throw new ApiError(415,'Unsupported file format');
  if(kind==='photo'&&body.length>8*1024*1024)throw new ApiError(413,'Photo exceeds limit');
  const id=randomUUID(),file=assetPath(root,id,'source'),c=await pool.connect();let written=false;
  try{
   await c.query('BEGIN');
   // Serialize quota reservations across API processes.
   await c.query('SELECT pg_advisory_xact_lock(4106001)');
   const {rows:[count]}=await c.query("SELECT count(*)::int AS total,count(*) FILTER(WHERE owner_subject=$1)::int AS own FROM assets",[a.subject]);
   if(count.total>=200||count.own>=20)throw new ApiError(429,'Storage quota reached');
   await writeFile(file,body,{flag:'wx',mode:0o600});written=true;
   const {rows}=await c.query('INSERT INTO assets(id,owner_subject,owner_profile_id,kind,input_format,input_bytes) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[id,a.subject,a.profileId,kind,format,body.length]);
   await c.query('COMMIT');res.status(202).json(dto(rows[0]));
  }catch(e){await c.query('ROLLBACK').catch(()=>{});if(written)await unlink(file).catch(()=>{});throw e;}finally{c.release();}
 });
 async function owned(req){
  const a=await actor(req),id=req.params.assetId;
  if(!UUID.test(id??''))throw new ApiError(400,'Invalid asset');
  const {rows}=await pool.query('SELECT * FROM assets WHERE id=$1 AND owner_subject=$2 AND owner_profile_id=$3',[id,a.subject,a.profileId]);
  if(!rows[0])throw new ApiError(404,'Asset unavailable');return rows[0];
 }
 app.get('/v1/media/assets/:assetId',async(req,res)=>res.json(dto(await owned(req))));
 for(const type of ['file','thumbnail'])app.get('/v1/media/assets/:assetId/'+type,async(req,res,next)=>{
  const a=await owned(req);
  if(!allowUploads||a.state!=='ready'||a.classification!=='standard'||(type==='thumbnail'&&a.kind==='photo'))throw new ApiError(404,'File unavailable');
  const suffix=type==='thumbnail'?'thumb.jpg':a.kind==='photo'?'jpg':'mp4';
  res.type(suffix==='mp4'?'video/mp4':'image/jpeg');
  res.sendFile(assetPath(root,a.id,suffix),{acceptRanges:false,cacheControl:false,dotfiles:'deny'},err=>{if(err)next(err);});
 });
 for(const [scope,enabled,serviceKey] of [['channel',allowChannelMedia,channelKey],['group',allowGroupMedia,groupKey]]){
 function claimAuth(req,res,next){
  if(!enabled)return res.status(404).json({message:'Unavailable'});
  const key=req.get('x-service-key');
  if(!hex.test(serviceKey??'')||!hex.test(key??'')||!timingSafeEqual(Buffer.from(key),Buffer.from(serviceKey)))return res.status(401).json({message:'Unauthorized service'});
  next();
 }
 app.post('/internal/v1/'+scope+'-claims',claimAuth,express.json({limit:'4kb'}),async(req,res)=>{
  const a=await actor(req),body=req.body;
  if(!body||Object.keys(body).length!==3||!UUID.test(body.assetId??'')||!UUID.test(body.entryId??'')||!(scope==='group'?['photo','video']:['photo','video','short']).includes(body.kind))throw new ApiError(400,'Invalid claim');
  const c=await pool.connect();
  try{
   await c.query('BEGIN');
   const {rows}=await c.query("SELECT * FROM assets WHERE id=$1 AND owner_subject=$2 AND owner_profile_id=$3 AND kind=$4 AND state='ready' AND classification='standard' FOR UPDATE",[body.assetId,a.subject,a.profileId,body.kind]);
   if(!rows[0])throw new ApiError(404,'Asset unavailable');
   const result=await c.query('INSERT INTO channel_claims(asset_id,entry_id,claim_scope) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING asset_id',[body.assetId,body.entryId,scope]);
   if(!result.rowCount){
    const prior=await c.query('SELECT 1 FROM channel_claims WHERE asset_id=$1 AND entry_id=$2 AND claim_scope=$3',[body.assetId,body.entryId,scope]);
    if(!prior.rowCount)throw new ApiError(409,'Asset or entry already claimed');
   }
   await c.query('COMMIT');res.json(dto(rows[0]));
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
 });
 for(const type of ['file','thumbnail'])app.get('/internal/v1/'+scope+'-claims/:entryId/:assetId/'+type,claimAuth,async(req,res,next)=>{
  const {entryId,assetId}=req.params;
  if(!UUID.test(entryId)||!UUID.test(assetId))throw new ApiError(400,'Invalid claim');
  const {rows}=await pool.query("SELECT a.* FROM assets a JOIN channel_claims c ON c.asset_id=a.id WHERE c.entry_id=$1 AND a.id=$2 AND a.state='ready' AND a.classification='standard' AND c.claim_scope=$3",[entryId,assetId,scope]);
  const a=rows[0];
  if(!a||(type==='thumbnail'&&a.kind==='photo'))throw new ApiError(404,'File unavailable');
  const suffix=type==='thumbnail'?'thumb.jpg':a.kind==='photo'?'jpg':'mp4';
  res.type(suffix==='mp4'?'video/mp4':'image/jpeg');
  res.sendFile(assetPath(root,a.id,suffix),{acceptRanges:true,cacheControl:false,dotfiles:'deny',lastModified:false},err=>{if(err){if(err.status===416&&!res.headersSent){if(err.headers?.['Content-Range'])res.set('Content-Range',err.headers['Content-Range']);res.status(416).end();}else next(err);}});
 });

 }
 installClassification(app,{pool,key:classificationKey,enabled:allowClassification,ApiError});
 app.use((req,res)=>res.status(404).json({message:'Not found'}));
 app.use((err,req,res,next)=>{if(res.headersSent)return next(err);if(err instanceof ApiError)return res.status(err.status).json({message:err.message});if(err.type==='entity.too.large')return res.status(413).json({message:'Upload too large'});if(err.status===404)return res.status(404).json({message:'File unavailable'});if(err.status===400||err.status===415)return res.status(err.status).json({message:'Invalid upload'});res.status(503).json({message:'Media unavailable'});});
 return app;
}
