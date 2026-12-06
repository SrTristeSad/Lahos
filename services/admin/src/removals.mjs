import {ApiError,UUID,tx} from './security.mjs';
const kind={post:'social',post_comment:'social',channel_entry:'channels',channel_comment:'channels',group_message:'messenger'};
const id=v=>{if(typeof v!=='string'||!UUID.test(v))throw new ApiError(400,'Invalid identifier');return v.toLowerCase();};
const dto=r=>({id:r.id,reportId:r.report_id,administratorId:r.administrator_id,targetType:r.target_type,targetId:r.target_id,containerId:r.container_id,reason:r.reason,state:r.state,createdAt:r.created_at,completedAt:r.completed_at});
function service(url,key){
 const upstream=new URL(url);
 if(!['http:','https:'].includes(upstream.protocol)||upstream.username||upstream.password||upstream.pathname!=='/'||upstream.search||upstream.hash)throw new Error('Invalid moderation URL');
 if(key&&!/^[a-f0-9]{64}$/.test(key))throw new Error('Invalid moderation key');
 return {upstream,key};
}
export function installRemovals(app,{pool,actor,requireRole,trustUrl,reportKey,moderation={}}){
 const trust=service(trustUrl??'http://127.0.0.1:4102',reportKey);
 const services=Object.fromEntries(Object.entries({social:4103,channels:4105,messenger:4104}).map(([k,p])=>[k,service(moderation[k]?.url??'http://127.0.0.1:'+p,moderation[k]?.key)]));
 async function call(s,path,body){
  if(!s.key)throw new ApiError(503,'Moderation integration not configured');
  try{return await fetch(new URL(path,s.upstream),{method:body?'POST':'GET',headers:{'x-service-key':s.key,...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(4000)});}
  catch{throw new ApiError(503,'Outcome unknown; retry same operation ID');}
 }
 const base='/admin/v1/removals';
 app.get(base,async(req,res)=>{
  const a=await actor(req);requireRole(a,['owner','auditor']);
  const cursor=req.query.cursor===undefined?null:id(req.query.cursor);
  const {rows}=await pool.query('SELECT * FROM removal_operations WHERE ($1::uuid IS NULL OR (created_at,id)<(SELECT created_at,id FROM removal_operations WHERE id=$1)) ORDER BY created_at DESC,id DESC LIMIT 50',[cursor]);
  res.json({items:rows.map(dto),nextCursor:rows.length===50?rows.at(-1).id:null});
 });
 app.post(base,async(req,res)=>{
  const a=await actor(req);requireRole(a,['owner']);
  const b=req.body;
  if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).length!==3||!['operationId','reportId','reason'].every(k=>Object.hasOwn(b,k)))throw new ApiError(400,'Invalid operation');
  const op=id(b.operationId),reportId=id(b.reportId),reason=typeof b.reason==='string'?b.reason.trim():'';
  if(reason.length<10||reason.length>1000)throw new ApiError(400,'Invalid reason');
  const prior=await pool.query('SELECT * FROM removal_operations WHERE id=$1',[op]);
  let target=prior.rows[0];
  if(!target){
   const result=await call(trust,'/internal/v1/reports/admin/'+reportId);
   if(result.status===404)throw new ApiError(404,'Report unavailable');
   if(!result.ok)throw new ApiError(503,'Trust unavailable');
   const report=await result.json();
   if(report.id!==reportId||report.state!=='escalated'||!Object.hasOwn(kind,report.targetType))throw new ApiError(409,'Report is not eligible for removal');
   target={target_type:report.targetType,target_id:id(report.targetId),container_id:report.containerId===null?null:id(report.containerId)};
  }
  const intent=await tx(pool,async c=>{
   const current=await actor(req,c,true);requireRole(current,['owner']);
   await c.query('INSERT INTO removal_operations(id,report_id,administrator_id,target_type,target_id,container_id,reason) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',[op,reportId,current.id,target.target_type,target.target_id,target.container_id,reason]);
   const {rows:[r]}=await c.query('SELECT * FROM removal_operations WHERE id=$1',[op]);
   if(r.report_id!==reportId||r.administrator_id!==current.id||r.reason!==reason)throw new ApiError(409,'Conflicting operation');
   return r;
  });
  if(intent.state!=='pending')return res.status(intent.state==='rejected'?404:200).json(dto(intent));
  const final=await tx(pool,async c=>{
   const current=await actor(req,c,true);requireRole(current,['owner']);
   const {rows:[r]}=await c.query('SELECT * FROM removal_operations WHERE id=$1 FOR UPDATE',[op]);
   if(r.state!=='pending')return r;
   const result=await call(services[kind[r.target_type]],'/internal/v1/content-removals',{operationId:op,reportId,administratorId:current.id,targetType:r.target_type,targetId:r.target_id,containerId:r.container_id,reason:r.reason});
   let state;
   if(result.status===404){await result.body?.cancel();state='rejected';}
   else{
    if(!result.ok)throw new ApiError(503,'Outcome unknown; retry same operation ID');
    const value=await result.json();
    if(value.operationId!==op||value.removed!==true)throw new ApiError(503,'Invalid removal response');
    state='applied';
   }
   const {rows:[updated]}=await c.query('UPDATE removal_operations SET state=$2,completed_at=now() WHERE id=$1 RETURNING *',[op,state]);return updated;
  });
  res.status(final.state==='rejected'?404:200).json(dto(final));
 });
}
