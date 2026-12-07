import {timingSafeEqual} from 'node:crypto';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const keyPattern=/^[a-f0-9]{64}$/;
const emailPattern=/^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9.-]*[a-zA-Z0-9])?\.[a-zA-Z]{2,63}$/;
const purposes=new Set(['verify-email','recover-password']);
export class DeliveryError extends Error {
 constructor(status,message){super(message);this.status=status;}
}
export function authorized(expected,received){
 return typeof expected==='string'&&keyPattern.test(expected)&&typeof received==='string'&&keyPattern.test(received)&&timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(received,'hex'));
}
export function validate(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||
    Object.keys(input).sort().join(',')!=='code,deliveryId,expiresInMinutes,purpose,to'){
  throw new DeliveryError(400,'Invalid delivery');
 }
 const {deliveryId,purpose,to,code,expiresInMinutes}=input;
 if(typeof deliveryId!=='string'||!uuid.test(deliveryId)||!purposes.has(purpose)||
    typeof to!=='string'||to.length>254||!emailPattern.test(to)||to.split('@')[0].length>64||
    typeof code!=='string'||!/^[0-9]{8}$/.test(code)||
    !Number.isInteger(expiresInMinutes)||expiresInMinutes<1||expiresInMinutes>15){
  throw new DeliveryError(400,'Invalid delivery');
 }
 return {deliveryId,purpose,to,code,expiresInMinutes};
}
export function message(input){
 const {deliveryId,purpose,to,code,expiresInMinutes}=validate(input);
 const subject=purpose==='verify-email'?'Lahos: confirme seu e-mail':'Lahos: recuperação de conta';
 const action=purpose==='verify-email'?'confirmar seu endereço de e-mail':'solicitar a recuperação da sua conta';
 return {deliveryId,to,subject,text:
  'Você recebeu este e-mail para '+action+'.\n\nCódigo: '+code+
  '\nValidade: '+expiresInMinutes+' minutos.\n\nNão compartilhe este código. Se não solicitou esta operação, ignore esta mensagem.'};
}
// A relay is an operator-managed HTTPS adapter, not a specific email vendor.
// It receives one fixed-template message and an idempotency identifier.
// No user-controlled URL, redirects, response-body logging, or retries.
export function createRelay({url,token,fetcher=fetch}={}){
 if(!url||!token){return null;}
 const endpoint=new URL(url);
 if(endpoint.protocol!=='https:'||endpoint.username||endpoint.password||endpoint.hash||endpoint.search||
    !/^[a-zA-Z0-9._~-]{32,256}$/.test(token)){
  throw new Error('Invalid mail relay configuration');
 }
 return async input=>{
  const payload=message(input);
  let response;
  try{
   response=await fetcher(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
    headers:{'content-type':'application/json','authorization':'Bearer '+token,'idempotency-key':payload.deliveryId},
    body:JSON.stringify(payload)});
  }catch{throw new DeliveryError(503,'Delivery unavailable');}
  try{
   if(response.status!==202)throw new DeliveryError(503,'Delivery unavailable');
  }finally{await response.body?.cancel().catch(()=>{});}
 };
}
