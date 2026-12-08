import {createCipheriv,createDecipheriv,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';

// RFC 4226 / 6238: HMAC-SHA1, six digits, 30-second steps.
const stepSeconds=30;
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hexKey=/^[0-9a-f]{64}$/;
const maxCounter=0x7fffffffffffffffn;
export type SealedSecret={nonce:Buffer;ciphertext:Buffer;tag:Buffer};

function requireKey(key:Buffer){
 if(key.length!==32)throw new Error('Invalid MFA key');
}
function factorScope(accountId:string,factorId:string){
 if(!uuid.test(accountId)||!uuid.test(factorId))throw new Error('Invalid MFA scope');
 return accountId+':'+factorId;
}
function aad(accountId:string,factorId:string){
 return Buffer.from('lahos:mfa:totp:v1:'+factorScope(accountId,factorId),'utf8');
}
function requireSecret(secret:Buffer){
 if(secret.length!==20)throw new Error('Invalid TOTP secret');
}
export function readMfaKeys(encryptionHex:string,recoveryHex:string){
 if(!hexKey.test(encryptionHex)||!hexKey.test(recoveryHex)||encryptionHex===recoveryHex){
  throw new Error('Independent MFA keys required');
 }
 return {encryptionKey:Buffer.from(encryptionHex,'hex'),recoveryKey:Buffer.from(recoveryHex,'hex')};
}
export function generateTotpSecret(){return randomBytes(20);}
export function base32(secret:Buffer){
 requireSecret(secret);
 let bits=0,value=0,out='';
 for(const byte of secret){
  value=(value<<8)|byte;bits+=8;
  while(bits>=5){bits-=5;out+=alphabet[(value>>>bits)&31];}
 }
 if(bits)out+=alphabet[(value<<(5-bits))&31];
 return out;
}
export function provisioningUri(secret:Buffer,email:string){
 requireSecret(secret);
 if(typeof email!=='string'||email.length<3||email.length>254||!email.includes('@')||/[\x00-\x1f\x7f]/.test(email)){
  throw new Error('Invalid provisioning label');
 }
 const params=new URLSearchParams({secret:base32(secret),issuer:'Lahos',algorithm:'SHA1',digits:'6',period:'30'});
 return 'otpauth://totp/'+encodeURIComponent('Lahos:'+email)+'?'+params.toString();
}
export function sealSecret(secret:Buffer,key:Buffer,accountId:string,factorId:string):SealedSecret{
 requireSecret(secret);requireKey(key);
 const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,nonce);
 cipher.setAAD(aad(accountId,factorId));
 return {nonce,ciphertext:Buffer.concat([cipher.update(secret),cipher.final()]),tag:cipher.getAuthTag()};
}
export function openSecret(sealed:SealedSecret,key:Buffer,accountId:string,factorId:string){
 requireKey(key);
 if(sealed.nonce.length!==12||sealed.ciphertext.length!==20||sealed.tag.length!==16){
  throw new Error('Invalid encrypted factor');
 }
 const decipher=createDecipheriv('aes-256-gcm',key,sealed.nonce);
 decipher.setAAD(aad(accountId,factorId));decipher.setAuthTag(sealed.tag);
 const secret=Buffer.concat([decipher.update(sealed.ciphertext),decipher.final()]);
 requireSecret(secret);return secret;
}
export function counterAt(unixSeconds:number){
 if(!Number.isSafeInteger(unixSeconds)||unixSeconds<0)throw new Error('Invalid TOTP timestamp');
 return BigInt(Math.floor(unixSeconds/stepSeconds));
}
export function totpAtCounter(secret:Buffer,counter:bigint){
 requireSecret(secret);
 if(counter<0n||counter>maxCounter)throw new Error('Invalid TOTP counter');
 const input=Buffer.alloc(8);input.writeBigUInt64BE(counter);
 const hash=createHmac('sha1',secret).update(input).digest();
 const offset=hash[hash.length-1]&15;
 const number=(hash.readUInt32BE(offset)&0x7fffffff)%1000000;
 return number.toString().padStart(6,'0');
}
// Return the accepted counter, never just a boolean. Persist it atomically
// before issuing credentials. Accept one adjacent step for clock skew.
export function matchingCounter(secret:Buffer,code:string,unixSeconds:number,lastAccepted:bigint|null){
 requireSecret(secret);
 if(!/^[0-9]{6}$/.test(code))return null;
 const current=counterAt(unixSeconds);
 const input=Buffer.from(code,'ascii');
 let accepted:bigint|null=null;
 for(const counter of [current-1n,current,current+1n]){
  if(counter<0n||counter>maxCounter)continue;
  const match=timingSafeEqual(input,Buffer.from(totpAtCounter(secret,counter),'ascii'));
  if(match&&(lastAccepted===null||counter>lastAccepted))accepted=counter;
 }
 return accepted;
}
// 128 random bits, formatted for offline storage. Never persist plaintext.
export function generateRecoveryCode(){
 return randomBytes(16).toString('hex').match(/.{8}/g)!.join('-').toUpperCase();
}
export function recoveryMac(code:string,key:Buffer,accountId:string,factorId:string){
 requireKey(key);
 const scope=factorScope(accountId,factorId);
 const normalized=code.trim().toUpperCase();
 if(!/^[0-9A-F]{8}(?:-[0-9A-F]{8}){3}$/.test(normalized))return null;
 return createHmac('sha256',key).update('lahos:mfa:recovery:v1:'+scope+':'+normalized).digest('hex');
}
export function generateRecoveryCodes(key:Buffer,accountId:string,factorId:string){
 const codes:string[]=[],macs:string[]=[];
 while(codes.length<10){
  const code=generateRecoveryCode(),mac=recoveryMac(code,key,accountId,factorId)!;
  if(!macs.includes(mac)){codes.push(code);macs.push(mac);}
 }
 return {codes,macs};
}
