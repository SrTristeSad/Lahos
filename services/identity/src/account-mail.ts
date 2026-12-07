import {randomInt,createHmac,timingSafeEqual} from 'node:crypto';
import {HttpException} from '@nestjs/common';

export type Purpose='verify-email'|'recover-password';
const hex=/^[a-f0-9]{64}$/;
export function accountMailConfig(){
 // Deliberately non-production and not in the public Gateway allowlist.
 const codeKey=process.env.ACCOUNT_CODE_KEY,mailKey=process.env.ACCOUNT_MAIL_KEY;
 if(process.env.NODE_ENV==='production'||process.env.ACCOUNT_MAIL_ENABLED!=='true'||
    !codeKey||!mailKey||!hex.test(codeKey)||!hex.test(mailKey)||codeKey===mailKey){
  throw new HttpException('Account mail unavailable',503);
 }
 return {codeKey,mailKey};
}
export function newCode(){return randomInt(0,100000000).toString().padStart(8,'0');}
export function codeMac(key:string,id:string,purpose:Purpose,code:string){
 return createHmac('sha256',Buffer.from(key,'hex')).update('lahos-account-code-v1:'+id+':'+purpose+':'+code).digest('hex');
}
export function matches(stored:string,computed:string){
 return hex.test(stored)&&hex.test(computed)&&timingSafeEqual(Buffer.from(stored,'hex'),Buffer.from(computed,'hex'));
}
export async function deliverCode(mailKey:string,deliveryId:string,purpose:Purpose,to:string,code:string){
 // Fixed private destination; never use an address supplied by a client.
 try{
  const response=await fetch('http://127.0.0.1:4110/internal/v1/deliver',{
   method:'POST',redirect:'error',signal:AbortSignal.timeout(9000),
   headers:{'content-type':'application/json','x-service-key':mailKey},
   body:JSON.stringify({deliveryId,purpose,to,code,expiresInMinutes:10})
  });
  const accepted=response.status===202;
  await response.body?.cancel().catch(()=>{});
  return accepted;
 }catch{return false;}
}
