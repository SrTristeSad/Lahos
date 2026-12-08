import http from 'node:http';
import {createMediaProxy} from './media-proxy.mjs';
import {attachRealtimeProxy} from './realtime-proxy.mjs';
import { randomUUID } from 'node:crypto';

const routes = [
 ['GET', /^\/v1\/auth\/sessions$/],
 ['DELETE', /^\/v1\/auth\/sessions\/[0-9a-f-]{36}$/i],
 ['POST', /^\/v1\/auth\/sessions\/revoke-others$/],
 ['PUT', /^\/v1\/auth\/password$/],
 ['GET', /^\/v1\/age-verification$/],
 ['POST', /^\/v1\/age-verification\/request$/],
 ['GET', /^\/v1\/health$/],
 ['POST', /^\/v1\/auth\/(register|login|logout)$/],
 ['GET', /^\/v1\/profiles$/],
 ['POST', /^\/v1\/profiles$/],
 ['PUT', /^\/v1\/profiles\/[0-9a-f-]{36}$/i],
 ['DELETE', /^\/v1\/profiles\/[0-9a-f-]{36}$/i],
 ['PUT', /^\/v1\/preferences\/interaction-profile$/]
];
const labMfaRoutes=[
 ['GET',/^\/v1\/auth\/mfa\/status$/],
 ['POST',/^\/v1\/auth\/mfa\/(?:begin|confirm|login|disable|replacement\/begin|replacement\/confirm)$/]
];
const socialRoutes=[
 ['POST',/^\/v1\/social\/profile-cards$/],
 ['GET',/^\/v1\/social\/profiles\/[0-9a-f-]{36}$/i],
 ['POST',/^\/v1\/social\/(?:profiles\/[0-9a-f-]{36}|posts\/[0-9a-f-]{36}(?:\/comments\/[0-9a-f-]{36})?)\/report$/i],
 ['GET',/^\/v1\/social\/(feed|following-feed)$/],
 ['PUT',/^\/v1\/social\/follows\/[0-9a-f-]{36}$/i],
 ['DELETE',/^\/v1\/social\/follows\/[0-9a-f-]{36}$/i],
 ['POST',/^\/v1\/social\/posts$/],
 ['GET',/^\/v1\/social\/posts\/[0-9a-f-]{36}(?:\/comments)?$/i],
 ['POST',/^\/v1\/social\/posts\/[0-9a-f-]{36}\/comments$/i],
 ['PUT',/^\/v1\/social\/posts\/[0-9a-f-]{36}(?:\/like)?$/i],
 ['DELETE',/^\/v1\/social\/posts\/[0-9a-f-]{36}(?:\/like)?$/i],
 ['DELETE',/^\/v1\/social\/comments\/[0-9a-f-]{36}$/i],
 ['GET',/^\/v1\/social\/blocks$/],
 ['DELETE',/^\/v1\/social\/blocks\/[0-9a-f-]{36}$/i],
 ['POST',/^\/v1\/social\/blocks\/(add|remove)$/]
];
const messengerRoutes=[
 ['POST',/^\/v1\/messenger\/groups\/[0-9a-f-]{36}\/messages\/[0-9a-f-]{36}\/report$/i],
 ['POST',/^\/v1\/messenger\/groups\/[0-9a-f-]{36}\/media-messages$/i],
 ['GET',/^\/v1\/messenger\/groups\/[0-9a-f-]{36}\/gallery$/i],
 ['GET',/^\/v1\/messenger\/direct$/],
 ['POST',/^\/v1\/messenger\/direct$/],
 ['GET',/^\/v1\/messenger\/direct\/[0-9a-f-]{36}\/messages$/i],
 ['POST',/^\/v1\/messenger\/direct\/[0-9a-f-]{36}\/messages$/i],
 ['PUT',/^\/v1\/messenger\/direct\/[0-9a-f-]{36}\/read$/i],
 ['GET',/^\/v1\/messenger\/groups\/[0-9a-f-]{36}\/(settings|presentations|my-pending|collections|moderation\/(messages|presentations))$/i],
 ['PUT',/^\/v1\/messenger\/groups\/[0-9a-f-]{36}\/(settings|presentation|members\/[0-9a-f-]{36}\/role)$/i],
 ['POST',/^\/v1\/messenger\/groups\/[0-9a-f-]{36}\/(collections|moderation\/(messages|presentations)\/[0-9a-f-]{36})$/i],
 ['GET',/^\/v1\/messenger\/groups\/[0-9a-f-]{36}\/collections\/[0-9a-f-]{36}$/i],
 ['DELETE',/^\/v1\/messenger\/groups\/[0-9a-f-]{36}\/collections\/[0-9a-f-]{36}$/i],
 ['GET',/^\/v1\/messenger\/groups$/],
 ['POST',/^\/v1\/messenger\/groups$/],
 ['POST',/^\/v1\/messenger\/groups\/[0-9a-f-]{36}\/(join|leave|messages|bans\/(add|remove))$/i],
 ['GET',/^\/v1\/messenger\/groups\/[0-9a-f-]{36}\/(messages|highlights)$/i],
 ['GET',/^\/v1\/messenger\/groups\/[0-9a-f-]{36}\/messages\/[0-9a-f-]{36}\/replies$/i],
 ['POST',/^\/v1\/messenger\/groups\/[0-9a-f-]{36}\/messages\/[0-9a-f-]{36}\/replies$/i],
 ['PUT',/^\/v1\/messenger\/groups\/[0-9a-f-]{36}\/messages\/[0-9a-f-]{36}\/like$/i],
 ['DELETE',/^\/v1\/messenger\/groups\/[0-9a-f-]{36}\/messages\/[0-9a-f-]{36}\/like$/i]
];
const channelRoutes=[
 ['POST',/^\/v1\/channels\/[0-9a-f-]{36}(?:\/entries\/[0-9a-f-]{36}(?:\/comments\/[0-9a-f-]{36})?)?\/report$/i],
 ['GET',/^\/v1\/shorts\/feed$/],
 ['PUT',/^\/v1\/channels\/[0-9a-f-]{36}\/entries\/[0-9a-f-]{36}\/publish-media$/i],
 ['GET',/^\/v1\/channels$/],
 ['POST',/^\/v1\/channels$/],
 ['GET',/^\/v1\/channels\/[0-9a-f-]{36}(?:\/(entries|drafts))?$/i],
 ['POST',/^\/v1\/channels\/[0-9a-f-]{36}\/(entries|bans\/(add|remove))$/i],
 ['PUT',/^\/v1\/channels\/[0-9a-f-]{36}\/(subscription|entries\/[0-9a-f-]{36}\/like)$/i],
 ['DELETE',/^\/v1\/channels\/[0-9a-f-]{36}\/(subscription|entries\/[0-9a-f-]{36}(?:\/like|\/comments\/[0-9a-f-]{36})?)$/i],
 ['GET',/^\/v1\/channels\/[0-9a-f-]{36}\/entries\/[0-9a-f-]{36}(?:\/comments)?$/i],
 ['POST',/^\/v1\/channels\/[0-9a-f-]{36}\/entries\/[0-9a-f-]{36}\/comments$/i]
];
const discoveryRoutes=[['GET',/^\/v1\/discovery\/(shorts|channels)$/]];
const notificationsRoutes=[['GET',/^\/v1\/notifications$/],['PUT',/^\/v1\/notifications\/[0-9a-f-]{36}\/read$/i]];
const MAX_BODY = 65536;
const MAX_RESPONSE = 1048576;
class ResponseTooLarge extends Error {}
async function boundedResponse(response,limit){
 const declared=response.headers.get('content-length');
 if(declared!==null&&Number(declared)>limit){
  await response.body?.cancel().catch(()=>{});
  throw new ResponseTooLarge();
 }
 if(!response.body)return Buffer.alloc(0);
 const reader=response.body.getReader();
 const chunks=[];let size=0,finished=false;
 try{
  while(true){
   const {value,done}=await reader.read();
   if(done){finished=true;break;}
   size+=value.byteLength;
   if(size>limit)throw new ResponseTooLarge();
   chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks,size);
 }finally{
  if(!finished)await reader.cancel().catch(()=>{});
  reader.releaseLock();
 }
}

const json = (res,status,body) => {
 res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});
 res.end(JSON.stringify(body));
};
export function createGateway({identityUrl='http://127.0.0.1:4101',socialUrl='http://127.0.0.1:4103',messengerUrl='http://127.0.0.1:4104',channelsUrl='http://127.0.0.1:4105',mediaUrl='http://127.0.0.1:4106',discoveryUrl='http://127.0.0.1:4107',notificationsUrl='http://127.0.0.1:4108',timeoutMs=10000,labMfa=false,maxJsonInFlight=64,maxJsonPerService=16}={}) {
 const identity=new URL(identityUrl),social=new URL(socialUrl),messenger=new URL(messengerUrl),channels=new URL(channelsUrl),media=new URL(mediaUrl),discovery=new URL(discoveryUrl),notifications=new URL(notificationsUrl);
 for(const u of [identity,social,messenger,channels,media,discovery,notifications])if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw new Error('Invalid service URL');
 if(labMfa&&(process.env.NODE_ENV!=='test'||identity.origin!=='http://127.0.0.1:44101'))throw new Error('Invalid MFA laboratory configuration');
 if(!Number.isInteger(maxJsonInFlight)||maxJsonInFlight<1||maxJsonInFlight>64||!Number.isInteger(maxJsonPerService)||maxJsonPerService<1||maxJsonPerService>16)throw new Error('Invalid JSON capacity');
 let active=0;
 const activeByService=new Map();
 const mediaProxy=createMediaProxy(media,channels,messenger);
 const server=http.createServer({requestTimeout:15000,headersTimeout:10000,connectionsCheckingInterval:1000,maxHeaderSize:16384},async(req,res)=>{
  const requestId=randomUUID();
  res.setHeader('x-request-id',requestId);
  res.setHeader('x-content-type-options','nosniff');
  res.setHeader('cache-control','no-store');
  if(req.url==='/health' && req.method==='GET') return json(res,200,{status:'ok',service:'gateway'});
  const raw=req.url??'';
  if(raw.length>4096){res.setHeader('connection','close');return json(res,414,{message:'Request target too long'});}
  if(await mediaProxy(req,res,requestId))return;
  const path=raw.split('?')[0];
  const socialMatch=socialRoutes.some(([method,re])=>method===req.method&&re.test(path));
  const identityMatch=routes.some(([method,re])=>method===req.method&&re.test(raw))||(labMfa&&labMfaRoutes.some(([method,re])=>method===req.method&&re.test(raw)));
  const messengerMatch=messengerRoutes.some(([method,re])=>method===req.method&&re.test(path));
  const channelMatch=channelRoutes.some(([method,re])=>method===req.method&&re.test(path));
  const discoveryMatch=discoveryRoutes.some(([method,re])=>method===req.method&&re.test(raw));
  const notificationsMatch=notificationsRoutes.some(([method,re])=>method===req.method&&re.test(path));
  if(!notificationsMatch&&!discoveryMatch&&!channelMatch&&!messengerMatch&&!socialMatch&&!identityMatch)return json(res,404,{message:'Route not found'});
  const upstream=notificationsMatch?notifications:discoveryMatch?discovery:channelMatch?channels:messengerMatch?messenger:socialMatch?social:identity;
  const unavailable=notificationsMatch?'Notifications service unavailable':discoveryMatch?'Discovery service unavailable':channelMatch?'Channels service unavailable':messengerMatch?'Messenger service unavailable':socialMatch?'Social service unavailable':'Identity service unavailable';
  const declared=req.headers['content-length'];
  if(declared!==undefined&&(!/^\d+$/.test(declared)||Number(declared)>MAX_BODY)){
   res.setHeader('connection','close');return json(res,413,{message:'Request too large'});
  }
  if(!['POST','PUT'].includes(req.method)&&(Number(declared??0)>0||req.headers['transfer-encoding'])){
   res.setHeader('connection','close');return json(res,400,{message:'Unexpected request body'});
  }
  const service=upstream.origin;
  if(active>=maxJsonInFlight||(activeByService.get(service)??0)>=maxJsonPerService){
   res.setHeader('connection','close');res.setHeader('retry-after','1');
   return json(res,429,{message:'Gateway capacity reached'});
  }
  active++;activeByService.set(service,(activeByService.get(service)??0)+1);
  const abort=new AbortController();
  let released=false,workDone=false,responseDone=false;
  const release=()=>{
   if(released||!workDone||!responseDone)return;
   released=true;active--;
   const remaining=(activeByService.get(service)??1)-1;
   if(remaining)activeByService.set(service,remaining);else activeByService.delete(service);
  };
  const finish=()=>{responseDone=true;release();};
  res.once('finish',finish);
  res.once('close',()=>{if(!res.writableFinished)abort.abort();finish();});
  try {
   const chunks=[];let size=0;
   for await(const chunk of req.iterator({destroyOnReturn:false})){
    size+=chunk.length;
    if(size>MAX_BODY){res.setHeader('connection','close');json(res,413,{message:'Request too large'});return;}
    chunks.push(chunk);
   }
   const headers={'x-request-id':requestId};
   for(const key of ['authorization','content-type','x-profile-id']) if(typeof req.headers[key]==='string') headers[key]=req.headers[key];
   const body=Buffer.concat(chunks);
   if(body.length && !['POST','PUT'].includes(req.method)) return json(res,400,{message:'Unexpected request body'});
   if(abort.signal.aborted||res.destroyed)return;
   const response=await fetch(new URL(req.url,upstream),{method:req.method,headers,body:body.length?body:undefined,redirect:'manual',signal:AbortSignal.any([abort.signal,AbortSignal.timeout(timeoutMs)])});
   if(response.status>=300 && response.status<400){await response.body?.cancel().catch(()=>{});return json(res,502,{message:'Unexpected upstream redirect'});}
   if(response.status===204){res.writeHead(204);return res.end();}
   if(response.status>=500){await response.body?.cancel().catch(()=>{});return json(res,502,{message:unavailable});}
   const data=await boundedResponse(response,MAX_RESPONSE);
   if(res.destroyed)return;
   res.writeHead(response.status,{'content-type':response.headers.get('content-type')??'application/json'});
   res.end(data);
  } catch(error) {
   if(res.destroyed)return;
   if(!res.headersSent) json(res,error instanceof ResponseTooLarge?502:503,{message:unavailable});
   else res.destroy();
  }finally{workDone=true;release();}
 });
 attachRealtimeProxy(server,messenger);
 return server;
}
