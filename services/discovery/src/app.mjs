import http from 'node:http';
import {rankShorts,suggestCreators} from './rank.mjs';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function createDiscovery({channelsUrl='http://127.0.0.1:4105',now=Date.now}={}){
 const upstream=new URL(channelsUrl);
 if(!['http:','https:'].includes(upstream.protocol)||upstream.username||upstream.password||upstream.pathname!=='/'||upstream.search||upstream.hash)throw new Error('Invalid Channels URL');
 let active=0;
 return http.createServer({requestTimeout:10000,headersTimeout:5000},async(req,res)=>{
  const send=(status,body)=>{if(!res.destroyed){res.writeHead(status,{'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff'});res.end(JSON.stringify(body));}};
  if(req.method==='GET'&&req.url==='/health')return send(200,{status:'ok',service:'discovery'});
  if(req.method!=='GET'||!['/v1/discovery/shorts','/v1/discovery/channels'].includes(req.url))return send(404,{message:'Not found'});
  if(Number(req.headers['content-length']??0)>0||req.headers['transfer-encoding'])return send(400,{message:'Unexpected body'});
  const auth=req.headers.authorization,profile=req.headers['x-profile-id'];
  if(typeof auth!=='string'||!/^Bearer [a-f0-9]{64}$/.test(auth))return send(401,{message:'Unauthorized'});
  if(profile!==undefined&&(typeof profile!=='string'||!UUID.test(profile)))return send(400,{message:'Invalid profile'});
  if(active>=16)return send(429,{message:'Discovery capacity reached'});
  active++;
  const abort=new AbortController(),close=()=>{if(!res.writableFinished)abort.abort();};
  res.once('close',close);
  try{
   // Channels authenticates the user and evaluates blocks/bans. Never query
   // the other service's database or use an elevated service identity.
   const result=await fetch(new URL('/v1/shorts/feed?mode=for-you',upstream),{headers:{authorization:auth,...(profile?{'x-profile-id':profile}:{})},redirect:'error',signal:AbortSignal.any([abort.signal,AbortSignal.timeout(6000)])});
   if([400,401,403,404,429].includes(result.status)){await result.body?.cancel();return send(result.status,{message:'Discovery unavailable'});}
   if(!result.ok){await result.body?.cancel();return send(503,{message:'Discovery unavailable'});}
   let bytes=0;const chunks=[];
   for await(const chunk of result.body){bytes+=chunk.length;if(bytes>512*1024){abort.abort();throw new Error('Upstream response too large');}chunks.push(Buffer.from(chunk));}
   const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
   if(data.mode!=='for-you'||!Array.isArray(data.items)||data.items.length>20)throw new Error('Invalid candidates');
   const ranked=rankShorts(data.items,now());
   if(req.url==='/v1/discovery/channels')return send(200,{algorithm:'shorts-creators-v1',items:suggestCreators(ranked)});
   return send(200,{algorithm:'recent-engagement-v1',items:ranked});
  }catch{return send(503,{message:'Discovery unavailable'});}
  finally{active--;res.removeListener('close',close);}
 });
}
