import express from 'express';
import {readInfrastructure} from './infrastructure.mjs';
import {installWeb} from './web.mjs';
import {installRemovals} from './removals.mjs';
import {installReports} from './reports.mjs';
import {installPenalties} from './penalties.mjs';
import {randomUUID,randomBytes} from 'node:crypto';
import {ApiError,UUID,usernameOf,passwordOf,hashPassword,verifyPassword,newToken,tokenHash,bearer,tx,audit} from './security.mjs';
const dto=r=>({id:r.id,username:r.username,role:r.role,disabledAt:r.disabled_at,createdAt:r.created_at});
function exact(body,keys){
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==keys.length||keys.some(k=>!Object.hasOwn(body,k)))throw new ApiError(400,'Invalid body');
}
const id=v=>{if(typeof v!=='string'||!UUID.test(v))throw new ApiError(400,'Invalid identifier');return v.toLowerCase();};
export async function createAdmin({pool,identityUrl,identityKey,trustUrl,reportKey,moderation,webRoot,infrastructureReader=readInfrastructure}){
 const dummy=await hashPassword(randomBytes(32).toString('hex'));
 const app=express();app.disable('x-powered-by');
 app.use((req,res,next)=>{res.set('Cache-Control','no-store');res.set('X-Content-Type-Options','nosniff');next();});
 app.use(express.json({limit:'8kb'}));
 let hashing=0;
 async function limitedHash(fn){
  if(hashing>=2)throw new ApiError(429,'Authentication busy');
  hashing++;try{return await fn();}finally{hashing--;}
 }
 async function actor(req,db=pool,lock=false){
  const digest=bearer(req);
  const {rows}=await db.query('SELECT a.* FROM admin_sessions s JOIN administrators a ON a.id=s.administrator_id WHERE s.token_hash=$1 AND s.expires_at>now() AND a.disabled_at IS NULL'+(lock?' FOR UPDATE OF a,s':''),[digest]);
  if(!rows[0])throw new ApiError(401,'Unauthorized');return {...rows[0],digest};
 }
 function requireRole(a,roles){if(!roles.includes(a.role))throw new ApiError(403,'Forbidden');}
 async function reserve(username){
  return tx(pool,async c=>{
   const {rows:[global]}=await c.query("INSERT INTO admin_global_limit(id,window_start,attempts) VALUES(true,now(),1) ON CONFLICT(id) DO UPDATE SET attempts=CASE WHEN admin_global_limit.window_start<=now()-interval '15 minutes' THEN 1 ELSE LEAST(admin_global_limit.attempts+1,31) END,window_start=CASE WHEN admin_global_limit.window_start<=now()-interval '15 minutes' THEN now() ELSE admin_global_limit.window_start END RETURNING attempts");
   if(global.attempts>30)return false;
   if(!(await c.query('SELECT 1 FROM administrators WHERE username=$1',[username])).rowCount)return true;
   const {rows:[local]}=await c.query("INSERT INTO admin_login_limits(username,window_start,attempts) VALUES($1,now(),1) ON CONFLICT(username) DO UPDATE SET attempts=CASE WHEN admin_login_limits.window_start<=now()-interval '15 minutes' THEN 1 ELSE LEAST(admin_login_limits.attempts+1,6) END,window_start=CASE WHEN admin_login_limits.window_start<=now()-interval '15 minutes' THEN now() ELSE admin_login_limits.window_start END RETURNING attempts",[username]);
   return local.attempts<=5;
  });
 }
 app.get('/health',async(req,res)=>{await pool.query('SELECT 1');res.json({status:'ok',service:'admin'});});
 app.post('/admin/v1/auth/login',async(req,res)=>{
  exact(req.body,['username','password']);
  const username=usernameOf(req.body.username),password=passwordOf(req.body.password);
  if(!(await reserve(username)))throw new ApiError(429,'Too many login attempts');
  const {rows}=await pool.query('SELECT * FROM administrators WHERE username=$1',[username]),candidate=rows[0];
  const valid=await limitedHash(()=>verifyPassword(candidate?.password_hash??dummy,password));
  if(!candidate||!valid||candidate.disabled_at)throw new ApiError(401,'Invalid credentials');
  const token=newToken();
  await tx(pool,async c=>{
   const fresh=await c.query('SELECT 1 FROM administrators WHERE id=$1 AND disabled_at IS NULL AND password_hash=$2 FOR UPDATE',[candidate.id,candidate.password_hash]);
   if(!fresh.rowCount)throw new ApiError(401,'Invalid credentials');
   await c.query('DELETE FROM admin_sessions WHERE expires_at<=now()');
   await c.query("INSERT INTO admin_sessions(token_hash,administrator_id,expires_at) VALUES($1,$2,now()+interval '2 hours')",[tokenHash(token),candidate.id]);
   await audit(c,candidate.id,'login');
  });
  res.json({accessToken:token,expiresIn:7200,administrator:dto(candidate)});
 });
 app.get('/admin/v1/me',async(req,res)=>res.json(dto(await actor(req))));
 app.post('/admin/v1/auth/logout',async(req,res)=>{
  await tx(pool,async c=>{const a=await actor(req,c,true);await c.query('DELETE FROM admin_sessions WHERE token_hash=$1',[a.digest]);await audit(c,a.id,'logout');});
  res.sendStatus(204);
 });
 app.get('/admin/v1/administrators',async(req,res)=>{
  const a=await actor(req);requireRole(a,['owner']);
  const {rows}=await pool.query('SELECT id,username,role,disabled_at,created_at FROM administrators ORDER BY created_at,id LIMIT 100');
  res.json({items:rows.map(dto)});
 });
 app.post('/admin/v1/administrators',async(req,res)=>{
  const a=await actor(req);requireRole(a,['owner']);exact(req.body,['username','password','role']);
  const username=usernameOf(req.body.username),password=passwordOf(req.body.password),role=req.body.role;
  if(!['moderator','auditor'].includes(role))throw new ApiError(400,'Invalid role');
  const hash=await limitedHash(()=>hashPassword(password)),target=randomUUID();
  const result=await tx(pool,async c=>{
   const current=await actor(req,c,true);requireRole(current,['owner']);
   const {rows:[total]}=await c.query('SELECT count(*)::int AS count FROM administrators');
   if(total.count>=100)throw new ApiError(409,'Administrator limit reached');
   const {rows}=await c.query('INSERT INTO administrators(id,username,password_hash,role) VALUES($1,$2,$3,$4) RETURNING *',[target,username,hash,role]);
   await audit(c,current.id,'administrator.create',target);return rows[0];
  });
  res.status(201).json(dto(result));
 });
 app.put('/admin/v1/administrators/:administratorId/disable',async(req,res)=>{
  const target=id(req.params.administratorId);
  await tx(pool,async c=>{
   const a=await actor(req,c,true);requireRole(a,['owner']);
   if(target===a.id)throw new ApiError(400,'Cannot disable owner');
   const {rows}=await c.query("UPDATE administrators SET disabled_at=now() WHERE id=$1 AND role<>'owner' AND disabled_at IS NULL RETURNING id",[target]);
   if(!rows[0])throw new ApiError(404,'Administrator unavailable');
   await c.query('DELETE FROM admin_sessions WHERE administrator_id=$1',[target]);
   await audit(c,a.id,'administrator.disable',target);
  });
  res.sendStatus(204);
 });
 app.get('/admin/v1/audit',async(req,res)=>{
  const a=await actor(req);requireRole(a,['owner','auditor']);
  const after=req.query.cursor??null;
  if(after!==null&&(typeof after!=='string'||!/^\d{1,19}$/.test(after)||BigInt(after)>9223372036854775807n))throw new ApiError(400,'Invalid cursor');
  const {rows}=await pool.query('SELECT id,administrator_id,action,target_id,created_at FROM admin_audit WHERE ($1::bigint IS NULL OR id<$1) ORDER BY id DESC LIMIT 50',[after]);
  res.json({items:rows.map(row=>({id:row.id,administratorId:row.administrator_id,action:row.action,targetId:row.target_id,createdAt:row.created_at})),nextCursor:rows.length===50?rows.at(-1).id:null});
 });
 // Owner-only exact target lookup. No search by email or alias enumeration.
 app.get('/admin/v1/profiles/:profileId',async(req,res)=>{
  const current=await actor(req);requireRole(current,['owner']);
  const profileId=id(req.params.profileId);
  if(!identityKey||!/^[a-f0-9]{64}$/.test(identityKey))throw new ApiError(503,'Identity unavailable');
  let response;
  try{response=await fetch(new URL('/internal/v1/admin-profile',identityUrl??'http://127.0.0.1:4101'),{method:'POST',headers:{'content-type':'application/json','x-service-key':identityKey},body:JSON.stringify({profileId}),redirect:'error',signal:AbortSignal.timeout(4000)});}
  catch{throw new ApiError(503,'Identity unavailable');}
  if(response.status===404)throw new ApiError(404,'Profile unavailable');
  if(!response.ok)throw new ApiError(503,'Identity unavailable');
  const p=await response.json();
  if(p.profileId!==profileId||typeof p.deleted!=='boolean'||typeof p.suspended!=='boolean'||typeof p.ageVerified!=='boolean'||(p.displayName!==null&&typeof p.displayName!=='string'))throw new ApiError(503,'Invalid Identity response');
  res.json({profileId:p.profileId,displayName:p.displayName,deleted:p.deleted,ageVerified:p.ageVerified,suspended:p.suspended});
 });
 app.get('/admin/v1/infrastructure',async(req,res)=>{
  const current=await actor(req);requireRole(current,['owner','auditor']);
  try{res.json(await infrastructureReader());}catch{throw new ApiError(503,'Infrastructure snapshot unavailable');}
 });
 installPenalties(app,{pool,actor,requireRole,identityUrl,identityKey});
 installReports(app,{pool,actor,requireRole,trustUrl,reportKey});
 installRemovals(app,{pool,actor,requireRole,trustUrl,reportKey,moderation});
 installWeb(app,webRoot);
 app.use((req,res)=>res.status(404).json({message:'Not found'}));
 app.use((err,req,res,next)=>{if(res.headersSent)return next(err);if(err instanceof ApiError)return res.status(err.status).json({message:err.message});if(err.code==='23505')return res.status(409).json({message:'Administrator already exists'});if(err.type==='entity.parse.failed')return res.status(400).json({message:'Invalid JSON'});if(err.type==='entity.too.large')return res.status(413).json({message:'Request too large'});res.status(503).json({message:'Admin unavailable'});});
 return app;
}
