import {timingSafeEqual} from 'node:crypto';
const types={
  "channel_entry": {
    "select": "SELECT id FROM entries WHERE id=$1 AND channel_id=$2 AND state='published' FOR UPDATE",
    "remove": "UPDATE entries SET deleted_at=coalesce(deleted_at,now()) WHERE id=$1 AND channel_id=$2",
    "container": true
  },
  "channel_comment": {
    "select": "SELECT id FROM entry_comments WHERE id=$1 AND entry_id=$2 FOR UPDATE",
    "remove": "UPDATE entry_comments SET deleted_at=coalesce(deleted_at,now()) WHERE id=$1 AND entry_id=$2",
    "container": true
  }
};
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i,hex=/^[a-f0-9]{64}$/;
export function installRemovals(app,{pool,key,ApiError}){
 if(key&&!hex.test(key))throw new Error('Invalid moderation key');
 app.post('/internal/v1/content-removals',async(req,res)=>{
  const supplied=req.get('x-service-key');
  if(!hex.test(key??'')||!hex.test(supplied??'')||!timingSafeEqual(Buffer.from(supplied),Buffer.from(key)))throw new ApiError(401,'Unauthorized service');
  const b=req.body,fields=['operationId','reportId','targetType','targetId','containerId','administratorId','reason'];
  if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).length!==fields.length||fields.some(k=>!Object.hasOwn(b,k)))throw new ApiError(400,'Invalid operation');
  const type=Object.hasOwn(types,b.targetType)?types[b.targetType]:null;
  if(!type||!['operationId','reportId','targetId','administratorId'].every(k=>typeof b[k]==='string'&&uuid.test(b[k]))||(type.container?typeof b.containerId!=='string'||!uuid.test(b.containerId):b.containerId!==null)||typeof b.reason!=='string'||b.reason.length<10||b.reason.length>1000)throw new ApiError(400,'Invalid operation');
  const args=[b.operationId.toLowerCase(),b.reportId.toLowerCase(),b.targetType,b.targetId.toLowerCase(),b.containerId?.toLowerCase()??null,b.administratorId.toLowerCase(),b.reason];
  const c=await pool.connect();
  try{
   await c.query('BEGIN');
   await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,4109003))',[args[0]]);
   const prior=await c.query('SELECT * FROM content_removals WHERE operation_id=$1',[args[0]]);
   if(prior.rowCount){
    const r=prior.rows[0];
    if([r.operation_id,r.report_id,r.target_type,r.target_id,r.container_id,r.administrator_id,r.reason].some((v,i)=>v!==args[i]))throw new ApiError(409,'Conflicting operation');
   }else{
    const target=type.container?[args[3],args[4]]:[args[3]];
    if(!(await c.query(type.select,target)).rowCount)throw new ApiError(404,'Target unavailable');
    await c.query(type.remove,target);
    await c.query('INSERT INTO content_removals(operation_id,report_id,target_type,target_id,container_id,administrator_id,reason) VALUES($1,$2,$3,$4,$5,$6,$7)',args);
   }
   await c.query('COMMIT');res.json({operationId:args[0],removed:true});
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
 });
}
