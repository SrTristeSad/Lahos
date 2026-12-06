import {ApiError,UUID,tx} from './security.mjs';
export function installReports(app,{pool,actor,requireRole,trustUrl,reportKey}){
 const upstream=new URL(trustUrl??'http://127.0.0.1:4102'),base='/admin/v1/reports';
 if(!['http:','https:'].includes(upstream.protocol)||upstream.username||upstream.password||upstream.pathname!=='/'||upstream.search||upstream.hash)throw new Error('Invalid Trust URL');
 if(reportKey&&!/^[a-f0-9]{64}$/.test(reportKey))throw new Error('Invalid report key');
 async function call(path,body){
  if(!reportKey)throw new ApiError(503,'Reports integration not configured');
  let r;try{r=await fetch(new URL(path,upstream),{method:body?'POST':'GET',headers:{'x-service-key':reportKey,...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(4000)});}catch{throw new ApiError(503,'Trust unavailable');}
  if([400,404,409].includes(r.status))throw new ApiError(r.status,'Report unavailable');
  if(!r.ok)throw new ApiError(503,'Trust unavailable');return r.json();
 }
 app.get(base,async(req,res)=>{
  const a=await actor(req);requireRole(a,['owner','moderator','auditor']);
  const state=req.query.state??'open',cursor=req.query.cursor;
  if(!['open','dismissed','escalated'].includes(state)||(cursor!==undefined&&(typeof cursor!=='string'||!UUID.test(cursor))))throw new ApiError(400,'Invalid query');
  // Auditors may review resolved decisions but do not receive open evidence.
  if(a.role==='auditor'&&state==='open')throw new ApiError(403,'Forbidden');
  const query=new URLSearchParams({state,...(cursor?{cursor}:{})});
  const result=await call('/internal/v1/reports/admin?'+query);
  if(a.role==='auditor')result.items=result.items.map(({evidenceText,...row})=>row);
  res.json(result);
 });
 app.post(base+'/:reportId/decision',async(req,res)=>{
  const reportId=req.params.reportId,body=req.body;
  if(!UUID.test(reportId)||!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length!==2||!['dismissed','escalated'].includes(body.decision)||typeof body.note!=='string'||body.note.trim().length<10||body.note.trim().length>1000)throw new ApiError(400,'Invalid decision');
  const result=await tx(pool,async c=>{
   const a=await actor(req,c,true);requireRole(a,['owner','moderator']);
   return call('/internal/v1/reports/admin/'+reportId+'/decision',{reviewerId:a.id,decision:body.decision,note:body.note.trim()});
  });
  res.json(result);
 });
}
