import express from 'express';
import {installReports} from './reports.mjs';
import { timingSafeEqual } from 'node:crypto';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hex=/^[0-9a-f]{64}$/;
class ApiError extends Error { constructor(status,message){super(message);this.status=status;} }
function validKey(key,expected){
 return typeof key==='string' && typeof expected==='string' && hex.test(key) && hex.test(expected) && timingSafeEqual(Buffer.from(key),Buffer.from(expected));
}
function input(body,fields){
 if(!body || typeof body!=='object' || Array.isArray(body) || Object.keys(body).length!==fields.length || fields.some(f=>typeof body[f]!=='string'||!uuid.test(body[f]))) throw new ApiError(400,'Invalid request');
 return body;
}
export function createTrust({pool,identityUrl,identityKey,callerKeys,adminKey}){
 const base=new URL(identityUrl);
 if(!['http:','https:'].includes(base.protocol)||base.username||base.password||base.pathname!=='/'||base.search||base.hash||!hex.test(identityKey??'')) throw new Error('Invalid Identity configuration');
 const app=express();
 app.disable('x-powered-by');
 app.use((req,res,next)=>{res.set('Cache-Control','no-store');next();});
 app.get('/health',async(req,res)=>{await pool.query('SELECT 1');res.json({status:'ok',service:'trust'});});
 app.use('/internal/v1',(req,res,next)=>{
  // Administrative credential is scoped strictly to the report queue.
  if(req.path==='/reports/admin'||/^\/reports\/admin\/[0-9a-f-]{36}(?:\/decision)?$/i.test(req.path))return next();
  const caller=req.get('x-service-name');
  if(!['social','messenger','channels'].includes(caller)||!validKey(req.get('x-service-key'),callerKeys[caller])) return res.status(401).json({message:'Unauthorized service'});
  req.caller=caller;next();
 },express.json({limit:'8kb'}));
 async function identity(path,profileId,auth){
  let response;
  try{response=await fetch(new URL('/internal/v1/'+path,base),{method:'POST',headers:{'content-type':'application/json','x-service-name':'trust','x-service-key':identityKey,...(auth?{authorization:auth}:{})},body:JSON.stringify({profileId}),redirect:'error',signal:AbortSignal.timeout(5000)});}
  catch{throw new ApiError(503,'Identity unavailable');}
  if(response.status===401||response.status===404) throw new ApiError(response.status,'Identity unavailable or unauthorized');
  if(!response.ok) throw new ApiError(503,'Identity unavailable');
  const data=await response.json();
  if(!hex.test(data.subject??'')) throw new ApiError(503,'Invalid identity response');
  return data.subject;
 }
 async function actor(req,id){
  const auth=req.get('authorization');
  if(!auth||!/^Bearer [a-f0-9]{64}$/.test(auth)) throw new ApiError(401,'Unauthorized');
  return identity('resolve-profile',id,auth);
 }
 const target=id=>identity('trust-target',id);
 const resourceType=req=>{
  if(req.caller==='messenger')return 'group';
  if(req.caller==='channels')return 'channel';
  throw new ApiError(403,'Forbidden service');
 };
 app.post('/internal/v1/blocks/add',async(req,res)=>{
  if(req.caller!=='social')throw new ApiError(403,'Forbidden service');
  const {actorProfileId,targetProfileId}=input(req.body,['actorProfileId','targetProfileId']);
  const a=await actor(req,actorProfileId),b=await target(targetProfileId);
  if(a===b)throw new ApiError(400,'Cannot block own account');
  await pool.query('INSERT INTO user_blocks(blocker,blocked,target_profile_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[a,b,targetProfileId]);
  res.sendStatus(204);
 });
 app.post('/internal/v1/blocks/remove',async(req,res)=>{
  if(req.caller!=='social')throw new ApiError(403,'Forbidden service');
  const {actorProfileId,targetProfileId}=input(req.body,['actorProfileId','targetProfileId']);
  const a=await actor(req,actorProfileId),b=await target(targetProfileId);
  await pool.query('DELETE FROM user_blocks WHERE blocker=$1 AND blocked=$2',[a,b]);
  res.sendStatus(204);
 });
 // Management is outgoing-only and scoped to the authenticated account.
 // Return the originally selected profile, never resolve other aliases.
 app.post('/internal/v1/blocks/list',async(req,res)=>{
  if(req.caller!=='social')throw new ApiError(403,'Forbidden service');
  const fields=req.body?.cursor===undefined?['actorProfileId']:['actorProfileId','cursor'];
  const {actorProfileId,cursor}=input(req.body,fields);
  const a=await actor(req,actorProfileId);
  const {rows}=await pool.query('SELECT block_id,target_profile_id,created_at FROM user_blocks WHERE blocker=$1 AND ($2::uuid IS NULL OR block_id>$2) ORDER BY block_id LIMIT 21',[a,cursor??null]);
  const page=rows.slice(0,20);
  res.json({items:page.map(r=>({blockId:r.block_id,targetProfileId:r.target_profile_id,createdAt:r.created_at})),nextCursor:rows.length>20?page.at(-1).block_id:null});
 });
 app.post('/internal/v1/blocks/remove-by-id',async(req,res)=>{
  if(req.caller!=='social')throw new ApiError(403,'Forbidden service');
  const {actorProfileId,blockId}=input(req.body,['actorProfileId','blockId']);
  const a=await actor(req,actorProfileId);
  const {rowCount}=await pool.query('DELETE FROM user_blocks WHERE blocker=$1 AND block_id=$2',[a,blockId]);
  if(!rowCount)throw new ApiError(404,'Not found');
  res.sendStatus(204);
 });
 app.post('/internal/v1/blocks/check',async(req,res)=>{
  const {actorProfileId,targetProfileId}=input(req.body,['actorProfileId','targetProfileId']);
  const a=await actor(req,actorProfileId),b=await target(targetProfileId);
  const {rows}=await pool.query('SELECT EXISTS(SELECT 1 FROM user_blocks WHERE (blocker=$1 AND blocked=$2) OR (blocker=$2 AND blocked=$1)) AS restricted',[a,b]);
  res.json({restricted:rows[0].restricted});
 });
 // Only trusted resource services may call mutations AFTER verifying moderator
 // permission and resource membership. These routes must never be public.
 for(const action of ['add','remove']){
  app.post('/internal/v1/bans/'+action,async(req,res)=>{
   const type=resourceType(req);
   const {actorProfileId,targetProfileId,resourceId}=input(req.body,['actorProfileId','targetProfileId','resourceId']);
   const a=await actor(req,actorProfileId),b=await target(targetProfileId);
   if(a===b)throw new ApiError(400,'Cannot ban own account');
   if(action==='add')await pool.query('INSERT INTO resource_bans(resource_type,resource_id,subject) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[type,resourceId,b]);
   else await pool.query('DELETE FROM resource_bans WHERE resource_type=$1 AND resource_id=$2 AND subject=$3',[type,resourceId,b]);
   res.sendStatus(204);
  });
 }
 app.post('/internal/v1/bans/check',async(req,res)=>{
  const type=resourceType(req);
  const {actorProfileId,resourceId}=input(req.body,['actorProfileId','resourceId']);
  const a=await actor(req,actorProfileId);
  const {rows}=await pool.query('SELECT EXISTS(SELECT 1 FROM resource_bans WHERE resource_type=$1 AND resource_id=$2 AND subject=$3) AS restricted',[type,resourceId,a]);
  res.json({restricted:rows[0].restricted});
 });
 installReports(app,{pool,actor,uuid,ApiError,validKey,adminKey});
 app.use((req,res)=>res.status(404).json({message:'Not found'}));
 app.use((err,req,res,next)=>{
  if(res.headersSent)return next(err);
  if(err instanceof ApiError)return res.status(err.status).json({message:err.message});
  if(err.type==='entity.too.large')return res.status(413).json({message:'Request too large'});
  if(err.type==='entity.parse.failed')return res.status(400).json({message:'Invalid JSON'});
  res.status(503).json({message:'Trust unavailable'});
 });
 return app;
}
