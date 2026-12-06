import express from 'express';
import {timingSafeEqual} from 'node:crypto';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,hex=/^[0-9a-f]{64}$/;
class ApiError extends Error{constructor(status,message){super(message);this.status=status;}}
const id=v=>{if(typeof v!=='string'||!uuid.test(v))throw new ApiError(400,'Invalid identifier');return v.toLowerCase();};
function url(v){const u=new URL(v);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw new Error('Invalid dependency URL');return u;}
const dto=r=>({id:r.id,type:r.kind,chatId:r.chat_id,createdAt:r.created_at,readAt:r.read_at});
export function createNotifications({pool,identityUrl,messengerUrl,identityKey,ingestKey,accessKey,allowUnverified=false}){
 const identity=url(identityUrl),messenger=url(messengerUrl);
 if(![identityKey,ingestKey,accessKey].every(k=>hex.test(k??'')))throw new Error('Missing credentials');
 const app=express();app.disable('x-powered-by');app.use((req,res,next)=>{res.set('Cache-Control','no-store');next();});app.use(express.json({limit:'8kb'}));
 app.get('/health',async(req,res)=>{await pool.query('SELECT 1');res.json({status:'ok',service:'notifications'});});
 async function call(upstream,path,headers,body){
  try{return await fetch(new URL(path,upstream),{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(4000)});}
  catch{throw new ApiError(503,'Dependency unavailable');}
 }
 async function actor(req){
  const auth=req.get('authorization');if(!auth||!/^Bearer [a-f0-9]{64}$/.test(auth))throw new ApiError(401,'Unauthorized');
  const profileId=id(req.get('x-profile-id'));
  const response=await call(identity,'/internal/v1/resolve-profile',{authorization:auth,'x-service-name':'notifications','x-service-key':identityKey},{profileId});
  if([401,404].includes(response.status))throw new ApiError(response.status,'Unauthorized profile');
  if(!response.ok)throw new ApiError(503,'Identity unavailable');
  const a=await response.json();if(a.profileId!==profileId||!hex.test(a.subject??''))throw new ApiError(503,'Invalid identity');
  if(a.ageVerified!==true&&!allowUnverified)throw new ApiError(403,'Age verification required');
  return {profileId,auth};
 }
 async function visible(a,chatId){
  const response=await call(messenger,'/internal/v1/notification-access',{authorization:a.auth,'x-profile-id':a.profileId,'x-service-key':accessKey},{chatId});
  if(response.status===404||response.status===403)return false;
  if(!response.ok)throw new ApiError(503,'Messenger unavailable');
  const body=await response.json();if(typeof body?.allowed!=='boolean')throw new ApiError(503,'Invalid access response');return body.allowed;
 }
 app.post('/internal/v1/events/direct-message',async(req,res)=>{
  const key=req.get('x-service-key');
  if(!hex.test(key??'')||!timingSafeEqual(Buffer.from(key),Buffer.from(ingestKey)))throw new ApiError(401,'Unauthorized service');
  const body=req.body;
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==3||!['eventId','recipientProfileId','chatId'].every(k=>Object.hasOwn(body,k)))throw new ApiError(400,'Invalid event');
  const eventId=id(body.eventId),recipient=id(body.recipientProfileId),chatId=id(body.chatId);
  const result=await pool.query("INSERT INTO notifications(id,recipient_profile_id,kind,chat_id) VALUES($1,$2,'direct.message',$3) ON CONFLICT DO NOTHING",[eventId,recipient,chatId]);
  if(!result.rowCount){
   const prior=await pool.query("SELECT 1 FROM notifications WHERE id=$1 AND recipient_profile_id=$2 AND chat_id=$3 AND kind='direct.message'",[eventId,recipient,chatId]);
   if(!prior.rowCount)throw new ApiError(409,'Conflicting event');
  }
  res.sendStatus(204);
 });
 app.get('/v1/notifications',async(req,res)=>{
  const a=await actor(req),after=req.query.cursor===undefined?null:id(req.query.cursor),unread=req.query.unread??'false';
  if(!['true','false'].includes(unread)||Object.keys(req.query).some(k=>!['cursor','unread'].includes(k)))throw new ApiError(400,'Invalid query');
  const {rows}=await pool.query('SELECT * FROM notifications WHERE recipient_profile_id=$1 AND ($2::boolean=false OR read_at IS NULL) AND ($3::uuid IS NULL OR (created_at,id)<(SELECT created_at,id FROM notifications WHERE id=$3 AND recipient_profile_id=$1)) ORDER BY created_at DESC,id DESC LIMIT 20',[a.profileId,unread==='true',after]);
  const checks=new Map();
  for(const row of rows)if(!checks.has(row.chat_id))checks.set(row.chat_id,visible(a,row.chat_id));
  const access=new Map(await Promise.all([...checks].map(async([k,v])=>[k,await v])));
  res.json({items:rows.filter(row=>access.get(row.chat_id)).map(dto),nextCursor:rows.length===20?rows.at(-1).id:null});
 });
 app.put('/v1/notifications/:notificationId/read',async(req,res)=>{
  const a=await actor(req),notificationId=id(req.params.notificationId);
  if(req.body&&Object.keys(req.body).length)throw new ApiError(400,'Unexpected body');
  const {rows}=await pool.query('SELECT chat_id FROM notifications WHERE id=$1 AND recipient_profile_id=$2',[notificationId,a.profileId]);
  if(!rows[0]||!(await visible(a,rows[0].chat_id)))throw new ApiError(404,'Notification unavailable');
  await pool.query('UPDATE notifications SET read_at=coalesce(read_at,now()) WHERE id=$1 AND recipient_profile_id=$2',[notificationId,a.profileId]);
  res.sendStatus(204);
 });
 app.use((req,res)=>res.status(404).json({message:'Not found'}));
 app.use((err,req,res,next)=>{if(res.headersSent)return next(err);if(err instanceof ApiError)return res.status(err.status).json({message:err.message});if(err.type==='entity.too.large')return res.status(413).json({message:'Request too large'});if(err.type==='entity.parse.failed')return res.status(400).json({message:'Invalid JSON'});res.status(503).json({message:'Notifications unavailable'});});
 return app;
}
