import express from 'express';
import {timingSafeEqual} from 'node:crypto';
import {UUID} from './storage.mjs';
const hex=/^[a-f0-9]{64}$/;
export function installClassification(app,{pool,key,enabled,ApiError}){
 if(enabled&&!hex.test(key??''))throw new Error('Missing classification key');
 function authorize(req,res,next){
  if(!enabled)return res.status(404).json({message:'Unavailable'});
  const provided=req.get('x-service-key');
  if(!hex.test(provided??'')||!timingSafeEqual(Buffer.from(provided),Buffer.from(key)))return res.status(401).json({message:'Unauthorized service'});
  next();
 }
 // This is a synthetic internal decision contract, not a classifier.
 // No public route or trusted production reviewer exists yet.
 app.post('/internal/v1/classification/decision',authorize,express.json({limit:'4kb'}),async(req,res)=>{
  const b=req.body,fields=['eventId','assetId','decision','reason'];
  if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).length!==fields.length||fields.some(k=>!Object.hasOwn(b,k))||typeof b.eventId!=='string'||!UUID.test(b.eventId)||typeof b.assetId!=='string'||!UUID.test(b.assetId)||!['standard','restricted','blocked'].includes(b.decision)||typeof b.reason!=='string'||b.reason.trim().length<10||b.reason.trim().length>1000)throw new ApiError(400,'Invalid classification');
  const eventId=b.eventId.toLowerCase(),assetId=b.assetId.toLowerCase(),decision=b.decision,reason=b.reason.trim(),c=await pool.connect();
  try{
   await c.query('BEGIN');
   await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,4106004))',[eventId]);
   const prior=await c.query('SELECT * FROM classification_events WHERE id=$1',[eventId]);
   if(prior.rowCount){
    const p=prior.rows[0];
    if(p.asset_id!==assetId||p.decision!==decision||p.reason!==reason)throw new ApiError(409,'Conflicting classification event');
   }else{
    const current=await c.query('SELECT state,classification FROM assets WHERE id=$1 FOR UPDATE',[assetId]);
    if(!current.rowCount)throw new ApiError(404,'Asset unavailable');
    const row=current.rows[0];
    if(row.state!=='ready')throw new ApiError(409,'Asset not processed');
    // A permitted asset can be quarantined. Nothing can be released after
    // quarantine or promoted from restricted to standard in this milestone.
    if(row.classification!=='pending'&&!(decision==='blocked'&&['standard','restricted'].includes(row.classification)))throw new ApiError(409,'Classification transition denied');
    await c.query('UPDATE assets SET classification=$2,updated_at=now() WHERE id=$1',[assetId,decision]);
    await c.query('INSERT INTO classification_events(id,asset_id,decision,reason) VALUES($1,$2,$3,$4)',[eventId,assetId,decision,reason]);
   }
   await c.query('COMMIT');res.json({eventId,recorded:true});
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
 });
}
