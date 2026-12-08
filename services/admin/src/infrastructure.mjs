import {open} from 'node:fs/promises';
import {constants} from 'node:fs';
const units=['identity','trust','media','media-worker','social','messenger','channels','discovery','notifications','admin','mail','gateway'];
const databases=units.filter(x=>!['media-worker','discovery','gateway','mail'].includes(x)).map(x=>'lahos_'+x);
const disks=['system','code','media','backup'];
const queueFields={media:['queued','processing','ready','failed','blocked','restricted','pendingClassification','oldestQueuedSeconds','oldestProcessingSeconds'],messenger:['pending','due','retried','oldestSeconds'],trust:['open','escalated','oldestOpenSeconds']};
const states=['active','inactive','failed','activating','deactivating','reloading','maintenance','unknown','refreshing'];
const alertCodes=['cpu_unavailable','cpu_high_sample','memory_unavailable','memory_high','disk_unavailable','disk_critical','disk_high','unit_not_active','api_unavailable','postgres_metrics_unavailable','connections_high','database_missing','queue_metrics_unavailable','media_queue_old','media_processing_old','notification_queue_old','maintenance_marker'];
const resources=new Set(['host','postgres','lahos',...units,...databases,...disks]);
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
const n=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=Number.MAX_SAFE_INTEGER?v:null;
const percent=v=>n(v)!==null&&v<=100?v:null;
const pick=(v,keys)=>object(v)?Object.fromEntries(keys.map(k=>[k,n(v[k])])):null;
const timestamp=v=>typeof v==='string'&&v.length<=40&&/^\d{4}-\d{2}-\d{2}T/.test(v)&&Number.isFinite(Date.parse(v))?new Date(v).toISOString():null;
export function sanitizeSnapshot(raw,now=Date.now()){
 if(!object(raw)||raw.format!==1||!object(raw.host)||!object(raw.services)||!object(raw.queues))throw new Error('Invalid snapshot');
 const collectedAt=timestamp(raw.collectedAt);
 if(!collectedAt||Date.parse(collectedAt)>now+30000)throw new Error('Invalid timestamp');
 const ageSeconds=Math.max(0,Math.floor((now-Date.parse(collectedAt))/1000));
 const host=raw.host;
 const mem=pick(host.memory,['totalBytes','availableBytes','swapTotalBytes','swapFreeBytes']);
 if(mem)mem.usedPercent=percent(host.memory.usedPercent);
 const result={
  format:1,collectedAt,ageSeconds,stale:ageSeconds>180,maintenance:raw.maintenance===true,
  release:typeof raw.release==='string'&&/^[a-f0-9]{40}$/.test(raw.release)?raw.release:null,
  host:{cpuPercent:percent(host.cpuPercent),logicalCPUs:n(host.logicalCPUs),memory:mem,loadAverage:Array.isArray(host.loadAverage)&&host.loadAverage.length===3?host.loadAverage.map(n):null,
   disks:Object.fromEntries(disks.map(k=>{const d=host.disks?.[k],value=pick(d,['totalBytes','usedBytes','availableBytes']);if(value)value.usedPercent=percent(d.usedPercent);return [k,value];}))},
  services:Object.fromEntries(units.map(k=>{const u=raw.services[k]??{},api=u.api;return [k,{activeState:states.includes(u.activeState)?u.activeState:'unknown',restarts:n(u.restarts),memoryBytes:n(u.memoryBytes),cpuUsageNs:n(u.cpuUsageNs),api:k==='media-worker'?null:{ok:api?.ok===true,status:n(api?.status),latencyMs:n(api?.latencyMs)}}];})),
  postgres:object(raw.postgres)?{maxConnections:n(raw.postgres.maxConnections),totalConnections:n(raw.postgres.totalConnections),databases:Object.fromEntries(databases.map(k=>[k,pick(raw.postgres.databases?.[k],['connections','bytes'])]))}:null,
  queues:Object.fromEntries(Object.entries(queueFields).map(([k,keys])=>[k,pick(raw.queues[k],keys)])),
  alerts:Array.isArray(raw.alerts)?raw.alerts.slice(0,100).filter(x=>object(x)&&alertCodes.includes(x.code)&&resources.has(x.resource)&&['warning','critical'].includes(x.level)).map(x=>({code:x.code,resource:x.resource,level:x.level})):[],
  backups:null
 };
 if(object(raw.backups)&&Array.isArray(raw.backups.items)){
  const items=raw.backups.items.slice(0,20).filter(x=>object(x)&&typeof x.name==='string'&&/^lahos-\d{8}T\d{6}Z-[a-f0-9]{8}$/.test(x.name)&&timestamp(x.createdAt)).map(x=>({name:x.name,createdAt:timestamp(x.createdAt)}));
  result.backups={items,truncated:raw.backups.truncated===true};
 }
 return result;
}
export async function readInfrastructure(path='/run/lahos-monitor/snapshot.json',expectedUid=0){
 // Never spawn commands, follow symlinks or open a caller-supplied path.
 const fd=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const st=await fd.stat();
  if(!st.isFile()||st.uid!==expectedUid||st.nlink!==1||(st.mode&0o022)!==0||st.size>65536||st.size<2)throw new Error('Unsafe snapshot');
  const data=Buffer.alloc(65537);
  let offset=0;
  while(offset<data.length){const {bytesRead}=await fd.read(data,offset,data.length-offset,null);if(!bytesRead)break;offset+=bytesRead;}
  if(offset>65536)throw new Error('Snapshot too large');
  return sanitizeSnapshot(JSON.parse(data.subarray(0,offset).toString('utf8')));
 }finally{await fd.close();}
}
