import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {generateTotpSecret,base32,provisioningUri,readMfaKeys,sealSecret,openSecret,counterAt,totpAtCounter,matchingCounter,generateRecoveryCodes,recoveryMac} from '../dist/mfa-totp.js';
import {consumeTotpCounter,consumeRecoveryMac} from '../dist/mfa-store.js';

const secret=Buffer.from('12345678901234567890');
const account=randomUUID(),factor=randomUUID();
const keys=readMfaKeys('a'.repeat(64),'b'.repeat(64));
test('RFC 6238 SHA1 vectors truncated to six digits and base32 encoding',()=>{
 for(const [time,expected] of [[59,'287082'],[1111111109,'081804'],[1111111111,'050471'],[1234567890,'005924'],[2000000000,'279037'],[20000000000,'353130']]){
  assert.equal(totpAtCounter(secret,counterAt(time)),expected);
 }
 assert.equal(base32(secret),'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
 assert.equal(generateTotpSecret().length,20);
 const uri=new URL(provisioningUri(secret,'fixture+tag@example.test'));
 assert.equal(uri.protocol,'otpauth:');
 assert.equal(uri.hostname,'totp');
 assert.equal(decodeURIComponent(uri.pathname),'/Lahos:fixture+tag@example.test');
 assert.deepEqual(Object.fromEntries(uri.searchParams),{secret:base32(secret),issuer:'Lahos',algorithm:'SHA1',digits:'6',period:'30'});
});
test('adjacent clock step and monotonic anti-replay',()=>{
 const now=1234567890,step=counterAt(now);
 for(const offset of [-1n,0n,1n]){
  const code=totpAtCounter(secret,step+offset);
  assert.equal(matchingCounter(secret,code,now,null),step+offset);
  assert.equal(matchingCounter(secret,code,now,step+offset),null);
 }
 assert.equal(matchingCounter(secret,totpAtCounter(secret,step+2n),now,null),null);
 assert.equal(matchingCounter(secret,'abc123',now,null),null);
 assert.equal(matchingCounter(secret,'1234567',now,null),null);
});
test('AES-GCM binds secret to account and factor and rejects tampering',()=>{
 const sealed=sealSecret(secret,keys.encryptionKey,account,factor);
 assert.deepEqual(openSecret(sealed,keys.encryptionKey,account,factor),secret);
 assert.notDeepEqual(sealed.nonce,sealSecret(secret,keys.encryptionKey,account,factor).nonce);
 assert.notDeepEqual(sealed.ciphertext,secret);
 for(const [a,f,k] of [[randomUUID(),factor,keys.encryptionKey],[account,randomUUID(),keys.encryptionKey],[account,factor,keys.recoveryKey]]){
  assert.throws(()=>openSecret(sealed,k,a,f));
 }
 const tag=Buffer.from(sealed.tag);tag[0]^=1;
 assert.throws(()=>openSecret({...sealed,tag},keys.encryptionKey,account,factor));
 assert.throws(()=>readMfaKeys('a'.repeat(64),'a'.repeat(64)));
});
test('recovery codes have independent scoped MACs and strict format',()=>{
 const {codes,macs}=generateRecoveryCodes(keys.recoveryKey,account,factor);
 assert.equal(codes.length,10);assert.equal(new Set(codes).size,10);assert.equal(new Set(macs).size,10);
 for(let i=0;i<codes.length;i++){
  assert.match(codes[i],/^[0-9A-F]{8}(?:-[0-9A-F]{8}){3}$/);
  assert.match(macs[i],/^[a-f0-9]{64}$/);
  assert.equal(recoveryMac(codes[i].toLowerCase(),keys.recoveryKey,account,factor),macs[i]);
  assert.notEqual(recoveryMac(codes[i],keys.recoveryKey,randomUUID(),factor),macs[i]);
  assert.notEqual(recoveryMac(codes[i],keys.recoveryKey,account,randomUUID()),macs[i]);
 }
 assert.equal(recoveryMac('1234',keys.recoveryKey,account,factor),null);
});
test('database consumption is single-use and scoped; pending factor cannot authenticate',async()=>{
 const pool=new Pool({connectionString:process.env.DATABASE_URL});
 const c=await pool.connect();
 try{
  await c.query('BEGIN');
  await c.query('INSERT INTO accounts(id,email,password_hash) VALUES($1,$2,$3)',[account,account+'@example.test','synthetic-fixture-not-a-password-hash']);
  const sealed=sealSecret(secret,keys.encryptionKey,account,factor);
  await c.query("INSERT INTO mfa_totp_factors(account_id,factor_id,secret_nonce,secret_ciphertext,secret_tag,pending_expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '10 minutes')",[account,factor,sealed.nonce,sealed.ciphertext,sealed.tag]);
  const {macs}=generateRecoveryCodes(keys.recoveryKey,account,factor);
  await c.query('INSERT INTO mfa_recovery_codes(account_id,factor_id,code_mac) VALUES($1,$2,$3)',[account,factor,macs[0]]);
  assert.equal(await consumeTotpCounter(c,account,factor,100n),false);
  assert.equal(await consumeRecoveryMac(c,account,factor,macs[0]),false);
  // Simulate future enrollment inside this rolled-back fixture only.
  await c.query('UPDATE mfa_totp_factors SET enabled_at=now(),pending_expires_at=NULL,last_counter=100 WHERE account_id=$1',[account]);
  assert.equal(await consumeTotpCounter(c,account,factor,100n),false);
  assert.equal(await consumeTotpCounter(c,account,randomUUID(),101n),false);
  assert.equal(await consumeTotpCounter(c,account,factor,101n),true);
  assert.equal(await consumeTotpCounter(c,account,factor,101n),false);
  assert.equal(await consumeTotpCounter(c,account,factor,99n),false);
  assert.equal(await consumeRecoveryMac(c,account,randomUUID(),macs[0]),false);
  assert.equal(await consumeRecoveryMac(c,account,factor,macs[0]),true);
  assert.equal(await consumeRecoveryMac(c,account,factor,macs[0]),false);
  await c.query('DELETE FROM mfa_totp_factors WHERE account_id=$1',[account]);
  assert.equal((await c.query('SELECT count(*)::int n FROM mfa_recovery_codes WHERE account_id=$1',[account])).rows[0].n,0);
 }finally{await c.query('ROLLBACK');c.release();await pool.end();}
});

test('MFA keys are disabled outside explicitly enabled isolated test mode',async()=>{
 const {mfaKeys}=await import('../dist/mfa-config.js');
 const names=['NODE_ENV','MFA_TEST_ENABLED','MFA_ENCRYPTION_KEY','MFA_RECOVERY_KEY'];
 const saved=Object.fromEntries(names.map(k=>[k,process.env[k]]));
 try{
  Object.assign(process.env,{NODE_ENV:'production',MFA_TEST_ENABLED:'true',MFA_ENCRYPTION_KEY:'1'.repeat(64),MFA_RECOVERY_KEY:'2'.repeat(64)});
  assert.throws(()=>mfaKeys(),e=>e.getStatus()===503);
  process.env.NODE_ENV='test';process.env.MFA_TEST_ENABLED='false';
  assert.throws(()=>mfaKeys(),e=>e.getStatus()===503);
  process.env.MFA_TEST_ENABLED='true';delete process.env.MFA_RECOVERY_KEY;
  assert.throws(()=>mfaKeys(),e=>e.getStatus()===503);
  process.env.MFA_RECOVERY_KEY='2'.repeat(64);
  assert.equal(mfaKeys().encryptionKey.length,32);
 }finally{
  for(const k of names){if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];}
 }
});
