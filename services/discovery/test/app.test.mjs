import {test} from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {once} from 'node:events';
import {createDiscovery} from '../src/app.mjs';
const token='Bearer '+'a'.repeat(64),profile='10000000-0000-4000-8000-000000000001';
async function listen(server){server.listen(0,'127.0.0.1');await once(server,'listening');return 'http://127.0.0.1:'+server.address().port;}
test('delegates user permission and fails closed on unavailable upstream',async()=>{
 let mode=200,seen;
 const mock=http.createServer((req,res)=>{seen={url:req.url,auth:req.headers.authorization,profile:req.headers['x-profile-id'],key:req.headers['x-service-key']};res.writeHead(mode,{'content-type':'application/json'});res.end(JSON.stringify({mode:'for-you',items:[]}));});
 const channelsUrl=await listen(mock),app=createDiscovery({channelsUrl}),base=await listen(app);
 try{
  assert.equal((await fetch(base+'/v1/discovery/shorts')).status,401);
  const response=await fetch(base+'/v1/discovery/shorts',{headers:{authorization:token,'x-profile-id':profile,'x-service-key':'forged'}});
  assert.equal(response.status,200);assert.deepEqual((await response.json()).items,[]);
  assert.deepEqual(seen,{url:'/v1/shorts/feed?mode=for-you',auth:token,profile,key:undefined});
  mode=403;assert.equal((await fetch(base+'/v1/discovery/channels',{headers:{authorization:token}})).status,403);
  mode=503;assert.equal((await fetch(base+'/v1/discovery/shorts',{headers:{authorization:token}})).status,503);
  assert.equal((await fetch(base+'/internal/v1/anything')).status,404);
 }finally{await Promise.all([mock,app].map(s=>new Promise(r=>s.close(r))));}
});
