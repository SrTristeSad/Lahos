import {ApiError,UUID,tx} from './security.mjs';
const hex=/^[a-f0-9]{64}$/;
const id=v=>{if(typeof v!=='string'||!UUID.test(v))throw new ApiError(400,'Invalid identifier');return v.toLowerCase();};
const dto=r=>({id:r.id,administratorId:r.administrator_id,targetProfileId:r.target_profile_id,action:r.action,reason:r.reason,state:r.state,createdAt:r.created_at,completedAt:r.completed_at,resultSuspended:r.result_suspended});
export function installPenalties(app,{pool,actor,requireRole,identityUrl,identityKey}){
 const base='/admin/v1/penalties';
 const upstream=new URL(identityUrl??'http://127.0.0.1:4101');
 if(!['http:','https:'].includes(upstream.protocol)||upstream.username||upstream.password||upstream.pathname!=='/'||upstream.search||upstream.hash)throw new Error('Invalid Identity URL');
 if(identityKey&&!hex.test(identityKey))throw new Error('Invalid Identity admin key');
 app.get(base,async(req,res)=>{
  const a=await actor(req);requireRole(a,['owner','auditor']);
  const after=req.query.cursor===undefined?null:id(req.query.cursor);
  const {rows}=await pool.query('SELECT * FROM penalty_operations WHERE ($1::uuid IS NULL OR (created_at,id)<(SELECT created_at,id FROM penalty_operations WHERE id=$1)) ORDER BY created_at DESC,id DESC LIMIT 50',[after]);
  res.json({items:rows.map(dto),nextCursor:rows.length===50?rows.at(-1).id:null});
 });
 app.post(base,async(req,res)=>{
  const a=await actor(req);requireRole(a,['owner']);
  if(!identityKey)throw new ApiError(503,'Penalty integration not configured');
  const b=req.body;
  if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).length!==4||!['operationId','targetProfileId','action','reason'].every(k=>Object.hasOwn(b,k)))throw new ApiError(400,'Invalid operation');
  const operationId=id(b.operationId),profileId=id(b.targetProfileId),action=b.action,reason=typeof b.reason==='string'?b.reason.trim():'';
  if(!['suspend','reinstate'].includes(action)||reason.length<10||reason.length>1000)throw new ApiError(400,'Invalid penalty');
  // Commit the intent before calling Identity. Same UUID retries recover an ambiguous response.
  const intent=await tx(pool,async c=>{
   const current=await actor(req,c,true);requireRole(current,['owner']);
   await c.query('INSERT INTO penalty_operations(id,administrator_id,target_profile_id,action,reason) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING',[operationId,current.id,profileId,action,reason]);
   const {rows:[row]}=await c.query('SELECT * FROM penalty_operations WHERE id=$1',[operationId]);
   if(row.administrator_id!==current.id||row.target_profile_id!==profileId||row.action!==action||row.reason!==reason)throw new ApiError(409,'Conflicting operation');
   return row;
  });
  if(intent.state!=='pending')return res.json(dto(intent));
  const completed=await tx(pool,async c=>{
   const current=await actor(req,c,true);requireRole(current,['owner']);
   const {rows:[row]}=await c.query('SELECT * FROM penalty_operations WHERE id=$1 FOR UPDATE',[operationId]);
   if(row.state!=='pending')return row;
   let response;
   try{response=await fetch(new URL('/internal/v1/account-penalty',upstream),{method:'POST',headers:{'content-type':'application/json','x-service-key':identityKey},body:JSON.stringify({operationId,profileId,administratorId:current.id,action,reason}),redirect:'error',signal:AbortSignal.timeout(4000)});}catch{throw new ApiError(503,'Outcome unknown; retry same operation ID');}
   if(response.status===404){
    await response.body?.cancel();
    const {rows:[updated]}=await c.query("UPDATE penalty_operations SET state='rejected',completed_at=now() WHERE id=$1 RETURNING *",[operationId]);return updated;
   }
   if(!response.ok){await response.body?.cancel();throw new ApiError(503,'Outcome unknown; retry same operation ID');}
   const result=await response.json();
   if(result.operationId!==operationId||result.suspended!==(action==='suspend'))throw new ApiError(503,'Invalid response; retry same operation ID');
   const {rows:[updated]}=await c.query("UPDATE penalty_operations SET state='applied',completed_at=now(),result_suspended=$2 WHERE id=$1 RETURNING *",[operationId,result.suspended]);
   return updated;
  });
  res.status(completed.state==='rejected'?404:200).json(dto(completed));
 });
}
