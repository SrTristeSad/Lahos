import {randomUUID} from 'node:crypto';
import express from 'express';
const types={social:['profile','post','post_comment'],channels:['channel','channel_entry','channel_comment'],messenger:['group_message']};
const categories=['spam','harassment','illegal','nonconsensual','underage','other'];
export function installReports(app,{pool,actor,uuid,ApiError,validKey,adminKey}){
 const base='/internal/v1/reports';
 const id=v=>{if(typeof v!=='string'||!uuid.test(v))throw new ApiError(400,'Invalid identifier');return v.toLowerCase();};
 function exact(body,keys){if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==keys.length||keys.some(k=>!Object.hasOwn(body,k)))throw new ApiError(400,'Invalid report');}
 const admin=(req,res,next)=>{if(!validKey(req.get('x-service-key'),adminKey))return res.status(401).json({message:'Unauthorized service'});next();};
 const dto=r=>({id:r.id,targetType:r.target_type,targetId:r.target_id,containerId:r.container_id,category:r.category,evidenceText:r.evidence_text,state:r.state,createdAt:r.created_at,reviewedAt:r.reviewed_at,reviewerId:r.reviewer_id,decisionNote:r.decision_note});
 app.post(base+'/submit',async(req,res)=>{
  exact(req.body,['actorProfileId','targetType','targetId','containerId','category','evidenceText']);
  const {targetType,category,evidenceText}=req.body;
  if(!types[req.caller]?.includes(targetType)||!categories.includes(category)||typeof evidenceText!=='string'||evidenceText.length>5000)throw new ApiError(400,'Invalid report');
  const reporter=await actor(req,id(req.body.actorProfileId)),targetId=id(req.body.targetId);
  const containerId=req.body.containerId===null?null:id(req.body.containerId);
  if(['post_comment','channel_entry','channel_comment','group_message'].includes(targetType)!==(containerId!==null))throw new ApiError(400,'Invalid container');
  const c=await pool.connect();
  try{
   await c.query('BEGIN');
   await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,4102002))',[reporter]);
   const duplicate=await c.query('SELECT 1 FROM reports WHERE reporter_subject=$1 AND target_type=$2 AND target_id=$3',[reporter,targetType,targetId]);
   if(!duplicate.rowCount){
    const {rows:[n]}=await c.query("SELECT count(*)::int AS total FROM reports WHERE reporter_subject=$1 AND created_at>now()-interval '24 hours'",[reporter]);
    if(n.total>=10)throw new ApiError(429,'Daily report limit reached');
    await c.query('INSERT INTO reports(id,reporter_subject,target_type,target_id,container_id,category,evidence_text) VALUES($1,$2,$3,$4,$5,$6,$7)',[randomUUID(),reporter,targetType,targetId,containerId,category,evidenceText]);
   }
   await c.query('COMMIT');res.sendStatus(204);
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
 });
 app.get(base+'/admin',admin,async(req,res)=>{
  const state=req.query.state??'open',after=req.query.cursor===undefined?null:id(req.query.cursor);
  if(!['open','dismissed','escalated'].includes(state))throw new ApiError(400,'Invalid state');
  const {rows}=await pool.query('SELECT * FROM reports WHERE state=$1 AND ($2::uuid IS NULL OR (created_at,id)>(SELECT created_at,id FROM reports WHERE id=$2)) ORDER BY created_at,id LIMIT 50',[state,after]);
  res.json({items:rows.map(dto),nextCursor:rows.length===50?rows.at(-1).id:null});
 });
 app.get(base+'/admin/:reportId',admin,async(req,res)=>{
  const {rows}=await pool.query('SELECT * FROM reports WHERE id=$1',[id(req.params.reportId)]);
  if(!rows[0])throw new ApiError(404,'Report unavailable');
  const {evidenceText,...metadata}=dto(rows[0]);res.json(metadata);
 });
 app.post(base+'/admin/:reportId/decision',admin,async(req,res)=>{
  exact(req.body,['reviewerId','decision','note']);
  const reviewer=id(req.body.reviewerId),reportId=id(req.params.reportId),{decision}=req.body,note=typeof req.body.note==='string'?req.body.note.trim():'';
  if(!['dismissed','escalated'].includes(decision)||note.length<10||note.length>1000)throw new ApiError(400,'Invalid decision');
  const {rows}=await pool.query("UPDATE reports SET state=$1,reviewer_id=$2,decision_note=$3,reviewed_at=now() WHERE id=$4 AND state='open' RETURNING *",[decision,reviewer,note,reportId]);
  if(rows[0])return res.json(dto(rows[0]));
  const prior=await pool.query('SELECT * FROM reports WHERE id=$1',[reportId]);
  if(!prior.rowCount)throw new ApiError(404,'Report unavailable');
  const p=prior.rows[0];
  if(p.state===decision&&p.reviewer_id===reviewer&&p.decision_note===note)return res.json(dto(p));
  throw new ApiError(409,'Report already reviewed');
 });
}
