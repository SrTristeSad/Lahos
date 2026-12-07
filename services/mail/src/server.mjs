import http from 'node:http';
import {authorized,validate,DeliveryError} from './delivery.mjs';

const LIMIT=4096;
async function readJson(req){
 if(req.headers['content-type']!=='application/json')throw new DeliveryError(415,'JSON required');
 const length=req.headers['content-length'];
 if(length!==undefined&&(!/^\d+$/.test(length)||Number(length)>LIMIT))throw new DeliveryError(413,'Request too large');
 const chunks=[];let size=0;
 for await(const chunk of req){
  size+=chunk.length;
  if(size>LIMIT)throw new DeliveryError(413,'Request too large');
  chunks.push(chunk);
 }
 try{return JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{throw new DeliveryError(400,'Invalid JSON');}
}
export function createMail({serviceKey,deliver,clock=Date.now}={}){
 let active=0,windowStart=clock(),sent=0;
 const pending=new Set();
 const server=http.createServer(async(req,res)=>{
  const reply=(status,body)=>{
   if(res.destroyed||res.writableEnded)return;
   res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff','connection':'close'});
   res.end(JSON.stringify(body));
  };
  try{
   if(req.method==='GET'&&req.url==='/health')return reply(200,{status:'ok',service:'mail',deliveryConfigured:typeof deliver==='function'});
   if(req.method!=='POST'||req.url!=='/internal/v1/deliver')return reply(404,{message:'Not found'});
   if(!authorized(serviceKey,req.headers['x-service-key']))return reply(401,{message:'Unauthorized'});
   if(typeof deliver!=='function')return reply(503,{message:'Delivery unavailable'});
   if(active>=2)return reply(429,{message:'Delivery busy'});
   if(clock()-windowStart>=60000){windowStart=clock();sent=0;}
   if(sent>=30)return reply(429,{message:'Delivery limit'});
   active++;sent++;
   try{
    const input=validate(await readJson(req));
    if(pending.has(input.deliveryId))throw new DeliveryError(409,'Delivery in progress');
    pending.add(input.deliveryId);
    try{await deliver(input);}finally{pending.delete(input.deliveryId);}
    reply(202,{accepted:true,deliveryId:input.deliveryId});
   }finally{active--;}
  }catch(error){
   // Never include recipient, code, provider response or request data.
   reply(error instanceof DeliveryError?error.status:503,{message:error instanceof DeliveryError?error.message:'Delivery unavailable'});
  }
 });
 server.requestTimeout=10000;
 server.headersTimeout=5000;
 server.keepAliveTimeout=1000;
 server.maxConnections=32;
 server.maxHeadersCount=30;
 return server;
}
