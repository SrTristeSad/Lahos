import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
const MAX=32*1024*1024;
const asset=/^\/v1\/media\/assets\/[0-9a-f-]{36}(?:\/(?:file|thumbnail))?$/i;
const channelFile=/^\/v1\/channels\/[0-9a-f-]{36}\/entries\/[0-9a-f-]{36}\/media\/(file|thumbnail)$/i;
const groupFile=/^\/v1\/messenger\/groups\/[0-9a-f-]{36}\/messages\/[0-9a-f-]{36}\/media\/(file|thumbnail)$/i;
export function createMediaProxy(upstream,channels,messenger){
 let active=0;
 return async(req,res,requestId)=>{
  const raw=req.url??'';
  const upload=req.method==='POST'&&raw==='/v1/media/assets';
  const fromChannel=req.method==='GET'&&channelFile.test(raw);
  const fromGroup=req.method==='GET'&&groupFile.test(raw);
  if(!upload&&!fromGroup&&!fromChannel&&!(req.method==='GET'&&(asset.test(raw)||raw==='/v1/media/capabilities'||raw==='/v1/media/assets')))return false;
  const reply=(status,message)=>{res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'});res.end(JSON.stringify({message}));};
  if(active>=8){reply(429,'Media capacity reached');return true;}
  const headers={'x-request-id':requestId};
  for(const k of ['authorization','x-profile-id','content-type','content-length','x-media-kind','content-encoding','range'])if(typeof req.headers[k]==='string')headers[k]=req.headers[k];
  if(upload){
   if(!headers['content-length']||!/^\d+$/.test(headers['content-length'])){reply(411,'Content-Length required');return true;}
   if(Number(headers['content-length'])>MAX||Number(headers['content-length'])<1){reply(413,'Invalid upload size');return true;}
  }else if(Number(headers['content-length']??0)>0||req.headers['transfer-encoding']){reply(400,'Unexpected body');return true;}
  active++;
  const abort=new AbortController();
  const onClose=()=>{if(!res.writableFinished)abort.abort();};
  res.once('close',onClose);
  try{
   const response=await fetch(new URL(raw,fromGroup?messenger:fromChannel?channels:upstream),{method:req.method,headers,...(upload?{body:req,duplex:'half'}:{}),redirect:'error',signal:AbortSignal.any([abort.signal,AbortSignal.timeout(60000)])});
   if(response.status>=500){await response.body?.cancel();reply(502,'Media service unavailable');return true;}
   const h={'content-type':response.headers.get('content-type')??'application/octet-stream','cache-control':'no-store','x-content-type-options':'nosniff'};
   const length=response.headers.get('content-length');
   if(length&&!response.headers.get('content-encoding'))h['content-length']=length;
   for(const k of ['content-range','accept-ranges']){const v=response.headers.get(k);if(v)h[k]=v;}
   res.writeHead(response.status,h);
   if(response.body)await pipeline(Readable.fromWeb(response.body),res);else res.end();
  }catch{if(!res.headersSent&&!res.destroyed)reply(503,'Media service unavailable');else res.destroy();}
  finally{active--;res.removeListener('close',onClose);}
  return true;
 };
}
