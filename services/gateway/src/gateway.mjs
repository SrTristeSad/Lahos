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
 ['PUT',/^\/v1\/social\/posts\/[0-9a-f-]{36}\/like$/i],
 ['DELETE',/^\/v1\/social\/posts\/[0-9a-f-]{36}(?:\/like)?$/i],
 ['DELETE',/^\/v1\/social\/comments\/[0-9a-f-]{36}$/i],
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
const json = (res,status,body) => {
 res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});
 res.end(JSON.stringify(body));
};
export function createGateway({identityUrl='http://127.0.0.1:4101',socialUrl='http://127.0.0.1:4103',messengerUrl='http://127.0.0.1:4104',channelsUrl='http://127.0.0.1:4105',mediaUrl='http://127.0.0.1:4106',discoveryUrl='http://127.0.0.1:4107',notificationsUrl='http://127.0.0.1:4108',timeoutMs=10000,labMfa=false}={}) {
 const identity=new URL(identityUrl),social=new URL(socialUrl),messenger=new URL(messengerUrl),channels=new URL(channelsUrl),media=new URL(mediaUrl),discovery=new URL(discoveryUrl),notifications=new URL(notificationsUrl);
 for(const u of [identity,social,messenger,channels,media,discovery,notifications])if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw new Error('Invalid service URL');
 if(labMfa&&(process.env.NODE_ENV!=='test'||identity.origin!=='http://127.0.0.1:44101'))throw new Error('Invalid MFA laboratory configuration');
 const mediaProxy=createMediaProxy(media,channels,messenger);
 const server=http.createServer({requestTimeout:15000,headersTimeout:10000},async(req,res)=>{
  const requestId=randomUUID();
  res.setHeader('x-request-id',requestId);
  res.setHeader('x-content-type-options','nosniff');
  res.setHeader('cache-control','no-store');
  if(req.url==='/health' && req.method==='GET') return json(res,200,{status:'ok',service:'gateway'});
  if(await mediaProxy(req,res,requestId))return;
  const raw=req.url??'';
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
  try {
   const chunks=[];let size=0;
   for await(const chunk of req){
    size+=chunk.length;
    if(size>MAX_BODY){json(res,413,{message:'Request too large'});return;}
    chunks.push(chunk);
   }
   const headers={'x-request-id':requestId};
   for(const key of ['authorization','content-type','x-profile-id']) if(typeof req.headers[key]==='string') headers[key]=req.headers[key];
   const body=Buffer.concat(chunks);
   if(body.length && !['POST','PUT'].includes(req.method)) return json(res,400,{message:'Unexpected request body'});
   const response=await fetch(new URL(req.url,upstream),{method:req.method,headers,body:body.length?body:undefined,redirect:'manual',signal:AbortSignal.timeout(timeoutMs)});
   if(response.status>=300 && response.status<400) return json(res,502,{message:'Unexpected upstream redirect'});
   if(response.status===204){res.writeHead(204);return res.end();}
   if(response.status>=500) return json(res,502,{message:unavailable});
   const data=await response.arrayBuffer();
   res.writeHead(response.status,{'content-type':response.headers.get('content-type')??'application/json'});
   res.end(Buffer.from(data));
  } catch {
   if(!res.headersSent) json(res,503,{message:unavailable});
   else res.end();
  }
 });
 attachRealtimeProxy(server,messenger);
 return server;
}
