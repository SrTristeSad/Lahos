import express from 'express';
import {installRemovals} from './removals.mjs';
import {randomUUID} from 'node:crypto';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hex=/^[0-9a-f]{64}$/;
class ApiError extends Error {constructor(status,message){super(message);this.status=status;}}
function id(value){if(typeof value!=='string'||!uuid.test(value))throw new ApiError(400,'Invalid identifier');return value.toLowerCase();}
function textBody(body,max){
 if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||typeof body.text!=='string')throw new ApiError(400,'Invalid body');
 const text=body.text.trim();if(!text||text.length>max)throw new ApiError(400,'Invalid text length');return text;
}
function upstream(value){
 const u=new URL(value);if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw new Error('Invalid service URL');return u;
}
const dto=r=>({id:r.id,profileId:r.author_profile_id,text:r.body,createdAt:r.created_at});
export function createSocial({pool,identityUrl,trustUrl,identityKey,trustKey,allowUnverified=false,moderationKey}){
 const identity=upstream(identityUrl),trust=upstream(trustUrl);
 if(!hex.test(identityKey??'')||!hex.test(trustKey??''))throw new Error('Missing service credentials');
 const app=express();app.disable('x-powered-by');
 app.use((req,res,next)=>{res.set('Cache-Control','no-store');next();});
 app.use(express.json({limit:'32kb'}));
 app.get('/health',async(req,res)=>{await pool.query('SELECT 1');res.json({status:'ok',service:'social'});});
 async function call(base,path,key,auth,body){
  let r;
  try{r=await fetch(new URL(path,base),{method:'POST',headers:{'content-type':'application/json',authorization:auth,'x-service-name':'social','x-service-key':key},body:JSON.stringify(body),signal:AbortSignal.timeout(4000),redirect:'error'});}
  catch{throw new ApiError(503,'Dependency unavailable');}
  if(r.status===401)throw new ApiError(401,'Unauthorized');
  if(r.status===404)throw new ApiError(404,'Not found');
  if(!r.ok)throw new ApiError(503,'Dependency unavailable');
  return r.status===204?null:r.json();
 }
 async function actor(req){
  const auth=req.get('authorization');
  if(!auth||!/^Bearer [a-f0-9]{64}$/.test(auth))throw new ApiError(401,'Unauthorized');
  const selected=req.get('x-profile-id');
  const a=await call(identity,'/internal/v1/social-actor',identityKey,auth,selected?{profileId:id(selected)}:{});
  if(!a||!hex.test(a.subject??'')||!uuid.test(a.profileId??'')||typeof a.isPublic!=='boolean')throw new ApiError(503,'Invalid identity');
  if(a.ageVerified!==true&&!allowUnverified)throw new ApiError(403,'Age verification required');
  return {...a,auth};
 }
 async function blocked(a,target){
  if(a.profileId===target)return false;
  const r=await call(trust,'/internal/v1/blocks/check',trustKey,a.auth,{actorProfileId:a.profileId,targetProfileId:target});
  if(typeof r?.restricted!=='boolean')throw new ApiError(503,'Invalid restriction response');
  return r.restricted;
 }
 // Exact IDs only, bounded batch; no search by account or profile slot.
 async function cards(a,ids){
  const response=await call(identity,'/internal/v1/profile-cards',identityKey,a.auth,{profileIds:ids});
  if(!Array.isArray(response?.items)||response.items.length>ids.length)throw new ApiError(503,'Invalid profiles');
  const allowed=new Set(ids),seen=new Set();
  for(const p of response.items){
   if(!allowed.has(p?.profileId)||seen.has(p.profileId)||typeof p.displayName!=='string'||p.displayName.length>160||(p.bio!==null&&(typeof p.bio!=='string'||p.bio.length>1000)))throw new ApiError(503,'Invalid profiles');
   seen.add(p.profileId);
  }
  const visible=await Promise.all(response.items.map(async p=>!(await blocked(a,p.profileId))));
  return response.items.filter((_,i)=>visible[i]).map(p=>({profileId:p.profileId,displayName:p.displayName,bio:p.bio}));
 }
 app.post('/v1/social/profile-cards',async(req,res)=>{
  const a=await actor(req);
  if(!req.body||Object.keys(req.body).length!==1||!Array.isArray(req.body.profileIds)||req.body.profileIds.length<1||req.body.profileIds.length>20)throw new ApiError(400,'Invalid profiles');
  const ids=req.body.profileIds.map(id);
  if(new Set(ids).size!==ids.length)throw new ApiError(400,'Duplicate profiles');
  res.json({items:await cards(a,ids)});
 });
 app.get('/v1/social/profiles/:id',async(req,res)=>{
  const a=await actor(req),target=id(req.params.id);
  const found=await cards(a,[target]);if(!found.length)throw new ApiError(404,'Not found');
  res.json(found[0]);
 });
 async function postFor(a,postId){
  const {rows}=await pool.query('SELECT * FROM posts WHERE id=$1 AND deleted_at IS NULL',[id(postId)]);
  const p=rows[0];if(!p||await blocked(a,p.author_profile_id))throw new ApiError(404,'Not found');return p;
 }
 function cursor(req){return req.query.cursor===undefined?null:id(req.query.cursor);}
 // Only aggregate visible post IDs, with one bounded query per page.
 // Counts are totals, not a list of the identities behind interactions.
 async function postStats(a,rows){
  if(!rows.length)return [];
  const ids=rows.map(r=>r.id);
  const {rows:counts}=await pool.query("SELECT p.id, (SELECT count(*)::int FROM likes l WHERE l.post_id=p.id) AS likes, EXISTS(SELECT 1 FROM likes l WHERE l.post_id=p.id AND l.subject=$2) AS liked, (SELECT count(*)::int FROM comments c WHERE c.post_id=p.id AND c.deleted_at IS NULL) AS comments FROM posts p WHERE p.id=ANY($1::uuid[]) AND p.deleted_at IS NULL",[ids,a.subject]);
  const byId=new Map(counts.map(r=>[r.id,r]));
  return rows.filter(r=>byId.has(r.id)).map(r=>{
   const stats=byId.get(r.id);
   return {...dto(r),editedAt:r.edited_at??null,likes:stats.likes,liked:stats.liked,comments:stats.comments};
  });
 }
 async function page(a,rows,withStats=false){
  // Bound work and fail closed if Trust is unavailable. Never serialize subjects.
  // Share only this page's checks by exact profile ID, including in-flight
  // promises. No cross-request cache and no mapping of alternate profiles.
  const checks=new Map();
  for(const row of rows)if(!checks.has(row.author_profile_id))checks.set(row.author_profile_id,blocked(a,row.author_profile_id));
  const allowed=await Promise.all(rows.map(async r=>!(await checks.get(r.author_profile_id))));
  const visible=rows.filter((_,i)=>allowed[i]);
  return {items:withStats?await postStats(a,visible):visible.map(dto),nextCursor:rows.length===20?rows.at(-1).id:null};
 }
 app.post('/v1/social/posts',async(req,res)=>{
  const a=await actor(req);if(!a.isPublic)throw new ApiError(403,'Personal posts require public profile');
  const text=textBody(req.body,5000);
  const {rows}=await pool.query('INSERT INTO posts(id,author_profile_id,author_subject,body) VALUES($1,$2,$3,$4) RETURNING *',[randomUUID(),a.profileId,a.subject,text]);
  res.status(201).json(dto(rows[0]));
 });
 app.put('/v1/social/follows/:id',async(req,res)=>{
  const a=await actor(req),target=id(req.params.id);
  if(!a.isPublic||a.profileId===target)throw new ApiError(400,'Invalid follow');
  await call(identity,'/internal/v1/public-target',identityKey,a.auth,{profileId:target});
  if(await blocked(a,target))throw new ApiError(404,'Not found');
  await pool.query('INSERT INTO follows(follower_profile_id,target_profile_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[a.profileId,target]);
  res.sendStatus(204);
 });
 app.delete('/v1/social/follows/:id',async(req,res)=>{
  const a=await actor(req);
  if(!a.isPublic)throw new ApiError(403,'Public profile required');
  await pool.query('DELETE FROM follows WHERE follower_profile_id=$1 AND target_profile_id=$2',[a.profileId,id(req.params.id)]);
  res.sendStatus(204);
 });
 app.get('/v1/social/following-feed',async(req,res)=>{
  const a=await actor(req),after=cursor(req);
  if(!a.isPublic)throw new ApiError(403,'Public profile required');
  const {rows}=await pool.query('SELECT p.* FROM posts p JOIN follows f ON f.target_profile_id=p.author_profile_id WHERE f.follower_profile_id=$1 AND p.deleted_at IS NULL AND ($2::uuid IS NULL OR (p.created_at,p.id)<(SELECT created_at,id FROM posts WHERE id=$2)) ORDER BY p.created_at DESC,p.id DESC LIMIT 20',[a.profileId,after]);
  res.json(await page(a,rows,true));
 });
 app.get('/v1/social/feed',async(req,res)=>{
  const a=await actor(req),after=cursor(req);
  const {rows}=await pool.query('SELECT * FROM posts WHERE deleted_at IS NULL AND ($1::uuid IS NULL OR (created_at,id)<(SELECT created_at,id FROM posts WHERE id=$1)) ORDER BY created_at DESC,id DESC LIMIT 20',[after]);
  res.json(await page(a,rows,true));
 });
 app.get('/v1/social/posts/:id',async(req,res)=>{
  const a=await actor(req),p=await postFor(a,req.params.id);
  const [item]=await postStats(a,[p]);if(!item)throw new ApiError(404,'Not found');
  res.json(item);
 });
 app.put('/v1/social/posts/:id',async(req,res)=>{
  const a=await actor(req);
  if(!a.isPublic)throw new ApiError(403,'Personal posts require public profile');
  const body=textBody(req.body,5000);
  const {rows}=await pool.query("UPDATE posts SET body=$1,edited_at=CASE WHEN body<>$1 THEN now() ELSE edited_at END WHERE id=$2 AND author_subject=$3 AND author_profile_id=$4 AND deleted_at IS NULL RETURNING *",[body,id(req.params.id),a.subject,a.profileId]);
  if(!rows[0])throw new ApiError(404,'Not found');
  const [item]=await postStats(a,rows);if(!item)throw new ApiError(404,'Not found');
  res.json(item);
 });
 app.delete('/v1/social/posts/:id',async(req,res)=>{
  const a=await actor(req);
  const {rowCount}=await pool.query('UPDATE posts SET deleted_at=now() WHERE id=$1 AND author_subject=$2 AND deleted_at IS NULL',[id(req.params.id),a.subject]);
  if(!rowCount)throw new ApiError(404,'Not found');res.sendStatus(204);
 });
 app.put('/v1/social/posts/:id/like',async(req,res)=>{
  const a=await actor(req),p=await postFor(a,req.params.id);
  await pool.query('INSERT INTO likes(post_id,subject,profile_id) VALUES($1,$2,$3) ON CONFLICT(post_id,subject) DO NOTHING',[p.id,a.subject,a.profileId]);
  res.sendStatus(204);
 });
 app.delete('/v1/social/posts/:id/like',async(req,res)=>{
  const a=await actor(req);
  await pool.query('DELETE FROM likes WHERE post_id=$1 AND subject=$2',[id(req.params.id),a.subject]);
  res.sendStatus(204);
 });
 app.post('/v1/social/posts/:id/comments',async(req,res)=>{
  const a=await actor(req),p=await postFor(a,req.params.id),text=textBody(req.body,2000);
  const {rows}=await pool.query('INSERT INTO comments(id,post_id,author_profile_id,author_subject,body) VALUES($1,$2,$3,$4,$5) RETURNING *',[randomUUID(),p.id,a.profileId,a.subject,text]);
  res.status(201).json(dto(rows[0]));
 });
 app.get('/v1/social/posts/:id/comments',async(req,res)=>{
  const a=await actor(req),p=await postFor(a,req.params.id),after=cursor(req);
  const {rows}=await pool.query('SELECT * FROM comments WHERE post_id=$1 AND deleted_at IS NULL AND ($2::uuid IS NULL OR (created_at,id)<(SELECT created_at,id FROM comments WHERE id=$2 AND post_id=$1)) ORDER BY created_at DESC,id DESC LIMIT 20',[p.id,after]);
  res.json(await page(a,rows));
 });
 app.delete('/v1/social/comments/:id',async(req,res)=>{
  const a=await actor(req);
  const {rowCount}=await pool.query('UPDATE comments SET deleted_at=now() WHERE id=$1 AND author_subject=$2 AND deleted_at IS NULL',[id(req.params.id),a.subject]);
  if(!rowCount)throw new ApiError(404,'Not found');res.sendStatus(204);
 });
 app.get('/v1/social/blocks',async(req,res)=>{
  const a=await actor(req),next=cursor(req);
  const page=await call(trust,'/internal/v1/blocks/list',trustKey,a.auth,{actorProfileId:a.profileId,...(next?{cursor:next}:{})});
  if(!page||!Array.isArray(page.items)||page.items.length>20||
   page.items.some(r=>!uuid.test(r?.blockId??'')||(r.targetProfileId!==null&&!uuid.test(r.targetProfileId??''))||typeof r.createdAt!=='string')||
   new Set(page.items.map(r=>r.blockId)).size!==page.items.length||
   (page.nextCursor!==null&&(!uuid.test(page.nextCursor??'')||page.nextCursor===next||page.nextCursor!==page.items.at(-1)?.blockId)))throw new ApiError(503,'Invalid block list');
  res.json({items:page.items.map(r=>({blockId:r.blockId,targetProfileId:r.targetProfileId,createdAt:r.createdAt})),nextCursor:page.nextCursor});
 });
 app.delete('/v1/social/blocks/:id',async(req,res)=>{
  const a=await actor(req);
  await call(trust,'/internal/v1/blocks/remove-by-id',trustKey,a.auth,{actorProfileId:a.profileId,blockId:id(req.params.id)});
  res.sendStatus(204);
 });
 for(const action of ['add','remove']){
  app.post('/v1/social/blocks/'+action,async(req,res)=>{
   const a=await actor(req);
   if(!req.body||Object.keys(req.body).length!==1)throw new ApiError(400,'Invalid body');
   await call(trust,'/internal/v1/blocks/'+action,trustKey,a.auth,{actorProfileId:a.profileId,targetProfileId:id(req.body.targetProfileId)});
   res.sendStatus(204);
  });
 }

 async function submitReport(a,body,targetType,targetId,containerId,evidenceText){
  if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==1||!['spam','harassment','illegal','nonconsensual','underage','other'].includes(body.category))throw new ApiError(400,'Invalid report category');
  let response;
  try{response=await fetch(new URL('/internal/v1/reports/submit',trust),{method:'POST',headers:{authorization:a.auth,'content-type':'application/json','x-service-name':'social','x-service-key':trustKey},body:JSON.stringify({actorProfileId:a.profileId,targetType,targetId,containerId,category:body.category,evidenceText:String(evidenceText??'').slice(0,5000)}),redirect:'error',signal:AbortSignal.timeout(5000)});}catch{throw new ApiError(503,'Trust unavailable');}
  if([400,401,403,404,429].includes(response.status))throw new ApiError(response.status,'Report unavailable');
  if(response.status!==204)throw new ApiError(503,'Trust unavailable');
 }

 app.post('/v1/social/profiles/:id/report',async(req,res)=>{
  const a=await actor(req),target=id(req.params.id);
  const found=await cards(a,[target]);if(!found.length)throw new ApiError(404,'Not found');
  await submitReport(a,req.body,'profile',target,null,found[0].displayName+'\n'+(found[0].bio??''));res.sendStatus(202);
 });
 app.post('/v1/social/posts/:id/report',async(req,res)=>{
  const a=await actor(req),p=await postFor(a,req.params.id);
  await submitReport(a,req.body,'post',p.id,null,p.body);res.sendStatus(202);
 });
 app.post('/v1/social/posts/:id/comments/:commentId/report',async(req,res)=>{
  const a=await actor(req),p=await postFor(a,req.params.id);
  const {rows}=await pool.query('SELECT * FROM comments WHERE id=$1 AND post_id=$2 AND deleted_at IS NULL',[id(req.params.commentId),p.id]);
  if(!rows[0]||await blocked(a,rows[0].author_profile_id))throw new ApiError(404,'Not found');
  await submitReport(a,req.body,'post_comment',rows[0].id,p.id,rows[0].body);res.sendStatus(202);
 });
 installRemovals(app,{pool,key:moderationKey,ApiError});
 app.use((req,res)=>res.status(404).json({message:'Not found'}));
 app.use((err,req,res,next)=>{
  if(res.headersSent)return next(err);
  if(err instanceof ApiError)return res.status(err.status).json({message:err.message});
  if(err.type==='entity.too.large')return res.status(413).json({message:'Request too large'});
  if(err.type==='entity.parse.failed')return res.status(400).json({message:'Invalid JSON'});
  res.status(503).json({message:'Social unavailable'});
 });
 return app;
}
