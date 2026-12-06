import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,symlink,rm,chmod} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {sanitizeSnapshot,readInfrastructure} from '../src/infrastructure.mjs';
export function fixture(now=Date.now()){
 return {format:1,collectedAt:new Date(now).toISOString(),release:'a'.repeat(40),maintenance:false,host:{cpuPercent:32,memory:{usedPercent:41,totalBytes:1024,availableBytes:604,secret:'never'},disks:{}},services:{identity:{activeState:'active',api:{ok:true,status:200,latencyMs:2},token:'never'}},queues:{media:{queued:2,password:'never'}},postgres:null,alerts:[],backups:{items:[{name:'lahos-20261206T010000Z-abcdef12',createdAt:'2026-12-06T01:00:00Z',path:'/secret'}],truncated:false},password:'never'};
}
test('snapshot whitelist, stale state and unknown metrics',()=>{
 const now=Date.now(),result=sanitizeSnapshot(fixture(now-240000),now);
 assert.equal(result.stale,true);assert.equal(result.ageSeconds,240);
 assert.equal(result.host.cpuPercent,32);assert.equal(result.queues.media.queued,2);
 assert.equal(result.queues.media.ready,null);assert.equal(result.services.gateway.activeState,'unknown');
 assert.ok(!JSON.stringify(result).includes('never'));assert.ok(!JSON.stringify(result).includes('/secret'));
 assert.throws(()=>sanitizeSnapshot(fixture(now+60000),now));
});
test('snapshot file validation refuses links and writable files',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'lahos-snapshot-'));
 try{
  const file=join(dir,'snapshot.json');await writeFile(file,JSON.stringify(fixture()),{mode:0o600});
  assert.equal((await readInfrastructure(file,process.getuid())).host.cpuPercent,32);
  await symlink(file,join(dir,'link'));await assert.rejects(readInfrastructure(join(dir,'link'),process.getuid()));
  await chmod(file,0o666);await assert.rejects(readInfrastructure(file,process.getuid()));
  await chmod(file,0o600);await writeFile(file,'x'.repeat(65537));await assert.rejects(readInfrastructure(file,process.getuid()));
 }finally{await rm(dir,{recursive:true,force:true});}
});
