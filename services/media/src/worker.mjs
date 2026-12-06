import {Pool} from 'pg';
import {setTimeout as sleep} from 'node:timers/promises';
import {prepareRoot} from './storage.mjs';
import {processAsset,cleanupSource,cleanupOutputs} from './process.mjs';
if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL is required');
const root=await prepareRoot(process.env.MEDIA_ROOT);
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:2});
const lock=await pool.connect();
let stopping=false,lockLost=false;
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{stopping=true;});
lock.on('error',()=>{lockLost=true;stopping=true;});
try{
 const {rows:[lease]}=await lock.query('SELECT pg_try_advisory_lock(4106002) AS acquired');
 if(!lease.acquired)throw new Error('Another worker is active');
 // Recover jobs interrupted before a terminal database update.
 await lock.query("UPDATE assets SET state='queued',updated_at=now() WHERE state='processing' AND classification<>'blocked'");
 do{
  const {rows}=await lock.query("UPDATE assets SET state='processing',updated_at=now() WHERE id=(SELECT id FROM assets WHERE state='queued' AND classification<>'blocked' ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *");
  const a=rows[0];
  if(a){
   let result;
   try{await cleanupOutputs(root,a.id);result=await processAsset(root,a);}catch{
    if(lockLost)throw new Error('Worker lease lost');
    await cleanupOutputs(root,a.id);
    await lock.query("UPDATE assets SET state='failed',updated_at=now() WHERE id=$1",[a.id]);
    await cleanupSource(root,a.id);
   }
   if(result){
    if(lockLost)throw new Error('Worker lease lost');
    await lock.query("UPDATE assets SET state='ready',width=$2,height=$3,duration_seconds=$4,output_bytes=$5,updated_at=now() WHERE id=$1",[a.id,result.width,result.height,result.duration,result.bytes]);
    await cleanupSource(root,a.id);
   }
  }else if(!process.argv.includes('--once'))await sleep(1000);
  if(process.argv.includes('--once'))break;
 }while(!stopping);
}finally{if(!lockLost)await lock.query('SELECT pg_advisory_unlock(4106002)').catch(()=>{});lock.release(lockLost);await pool.end();}
