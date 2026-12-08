import { Injectable, OnModuleDestroy, UnauthorizedException, ConflictException, NotFoundException, BadRequestException, HttpException } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { randomUUID, randomBytes, createHash, createHmac } from 'node:crypto';
import * as argon2 from 'argon2';
import {PasswordWork} from './password-work';
import {mfaKeys} from './mfa-config';
import {generateTotpSecret,sealSecret,openSecret,provisioningUri,matchingCounter,generateRecoveryCodes,recoveryMac} from './mfa-totp';
import {consumeTotpCounter,consumeRecoveryMac} from './mfa-store';
import {accountMailConfig,newCode,codeMac,matches,deliverCode,Purpose} from './account-mail';
@Injectable()
export class Database implements OnModuleDestroy {
 readonly pool:Pool;
 constructor(){
  if(!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  this.pool=new Pool({connectionString:process.env.DATABASE_URL,max:5});
 }
 async tx<T>(fn:(c:PoolClient)=>Promise<T>):Promise<T>{
  const c=await this.pool.connect();
  try{await c.query('BEGIN');const result=await fn(c);await c.query('COMMIT');return result;}
  catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 }
 async onModuleDestroy(){await this.pool.end();}
}
const digest=(token:string)=>createHash('sha256').update(token).digest('hex');
@Injectable()
export class IdentityService {
 constructor(private readonly db:Database){}
 private readonly passwordWork=new PasswordWork();
 private readonly dummyHash=this.passwordWork.run(()=>argon2.hash(randomBytes(32),{type:argon2.argon2id}));
 private hashPassword(password:string){return this.passwordWork.run(()=>argon2.hash(password,{type:argon2.argon2id}));}
 private verifyPassword(hash:string,password:string){return this.passwordWork.run(()=>argon2.verify(hash,password));}
 private async reserveLogin(email:string){
  const {rows}=await this.db.pool.query(`INSERT INTO login_limits(email_key,window_start,attempts) VALUES($1,now(),1)
  ON CONFLICT(email_key) DO UPDATE SET attempts=CASE WHEN login_limits.window_start<=now()-interval '15 minutes' THEN 1 ELSE LEAST(login_limits.attempts+1,6) END,
  window_start=CASE WHEN login_limits.window_start<=now()-interval '15 minutes' THEN now() ELSE login_limits.window_start END RETURNING attempts`,[digest(email)]);
  if(rows[0].attempts>5) throw new HttpException('Too many login attempts',429);
 }
 async resolve(auth:string|undefined,profileId:string,scope:string,serviceKey:string){
  const account=await this.account(auth);
  const {rows}=await this.db.pool.query('SELECT p.id,a.age_verified_at FROM profiles p JOIN accounts a ON a.id=p.account_id WHERE p.id=$1 AND p.account_id=$2 AND p.deleted_at IS NULL',[profileId,account]);
  if(!rows[0]) throw new NotFoundException();
  return {profileId,ageVerified:!!rows[0].age_verified_at,subject:createHmac('sha256',serviceKey).update(scope+':'+account).digest('hex')};
 }
 async trustTarget(profileId:string,subjectKey:string){
  const {rows}=await this.db.pool.query('SELECT account_id FROM profiles WHERE id=$1',[profileId]);
  if(!rows[0]) throw new NotFoundException();
  return {subject:createHmac('sha256',subjectKey).update('trust:'+rows[0].account_id).digest('hex')};
 }
 async socialActor(auth:string|undefined,profileId:string|undefined,subjectKey:string){
  const account=await this.account(auth);
  const {rows}=await this.db.pool.query('SELECT p.id,p.slot,a.age_verified_at FROM profiles p JOIN accounts a ON a.id=p.account_id WHERE p.account_id=$1 AND p.deleted_at IS NULL AND (($2::uuid IS NULL AND p.slot=0) OR p.id=$2)',[account,profileId??null]);
  if(!rows[0]) throw new NotFoundException();
  return {profileId:rows[0].id,isPublic:rows[0].slot===0,ageVerified:!!rows[0].age_verified_at,subject:createHmac('sha256',subjectKey).update('social:'+account).digest('hex')};
 }
 async publicTarget(profileId:string){
  const {rows}=await this.db.pool.query('SELECT p.id FROM profiles p JOIN accounts a ON a.id=p.account_id WHERE p.id=$1 AND p.slot=0 AND p.deleted_at IS NULL AND a.suspended_at IS NULL',[profileId]);
  if(!rows[0]) throw new NotFoundException();
  return {profileId:rows[0].id};
 }
 async messengerTarget(profileId:string){
  const {rows}=await this.db.pool.query('SELECT p.id,a.age_verified_at FROM profiles p JOIN accounts a ON a.id=p.account_id WHERE p.id=$1 AND p.deleted_at IS NULL AND a.suspended_at IS NULL',[profileId]);
  if(!rows[0]) throw new NotFoundException();
  return {profileId:rows[0].id,ageVerified:!!rows[0].age_verified_at};
 }
 async channelActor(auth:string|undefined,profileId:string|undefined,subjectKey:string){
  const account=await this.account(auth);
  const {rows}=await this.db.pool.query('SELECT p.id,a.age_verified_at FROM profiles p JOIN accounts a ON a.id=p.account_id JOIN preferences pref ON pref.account_id=a.id WHERE p.account_id=$1 AND p.deleted_at IS NULL AND p.id=coalesce($2::uuid,pref.interaction_profile_id)',[account,profileId??null]);
  if(!rows[0]) throw new NotFoundException();
  return {profileId:rows[0].id,ageVerified:!!rows[0].age_verified_at,subject:createHmac('sha256',subjectKey).update('channels:'+account).digest('hex')};
 }
 async adminProfile(profileId:string){
  // Exact target only. Never expose the account ID, email, slot or other profiles.
  const {rows}=await this.db.pool.query('SELECT p.id,p.display_name,p.deleted_at,a.age_verified_at,a.suspended_at FROM profiles p JOIN accounts a ON a.id=p.account_id WHERE p.id=$1',[profileId]);
  if(!rows[0])throw new NotFoundException();
  const row=rows[0];
  return {profileId:row.id,displayName:row.deleted_at?null:row.display_name,deleted:!!row.deleted_at,ageVerified:!!row.age_verified_at,suspended:!!row.suspended_at};
 }
 async applyPenalty(input:{operationId:string;profileId:string;administratorId:string;action:'suspend'|'reinstate';reason:string}){
  return this.db.tx(async c=>{
   // Serialize same operation even if a malformed retry targets another account.
   await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,4109002))',[input.operationId]);
   const existing=await c.query('SELECT * FROM account_penalties WHERE operation_id=$1',[input.operationId]);
   if(existing.rowCount){
    const p=existing.rows[0];
    if(p.target_profile_id!==input.profileId||p.administrator_id!==input.administratorId||p.action!==input.action||p.reason!==input.reason)throw new ConflictException('Conflicting operation');
    return {operationId:input.operationId,suspended:p.suspended_after,appliedAt:p.created_at};
   }
   const target=await c.query('SELECT a.id,a.suspended_at FROM accounts a JOIN profiles p ON p.account_id=a.id WHERE p.id=$1 FOR UPDATE OF a',[input.profileId]);
   if(!target.rowCount)throw new NotFoundException();
   const account=target.rows[0].id,suspended=input.action==='suspend';
   if(suspended){
    await c.query('UPDATE accounts SET suspended_at=coalesce(suspended_at,now()) WHERE id=$1',[account]);
    await c.query('DELETE FROM sessions WHERE account_id=$1',[account]);
    await c.query('DELETE FROM mfa_login_challenges WHERE account_id=$1',[account]);
    await c.query('DELETE FROM mfa_totp_factors WHERE account_id=$1 AND enabled_at IS NULL',[account]);
   }else await c.query('UPDATE accounts SET suspended_at=NULL WHERE id=$1',[account]);
   const result=await c.query('INSERT INTO account_penalties(operation_id,account_id,target_profile_id,administrator_id,action,reason,suspended_after) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING created_at',[input.operationId,account,input.profileId,input.administratorId,input.action,input.reason,suspended]);
   return {operationId:input.operationId,suspended,appliedAt:result.rows[0].created_at};
  });
 }
 // The external adapter is deliberately not implemented here. Only a
 // configured, authenticated server-side adapter can record its decisions.
 private ageDto(row:{state?:string;id?:string;expires_at?:Date;decided_at?:Date}|undefined,verified:boolean){
  return {ageVerified:verified,state:row?.state??'not_started',requestId:row?.id??null,expiresAt:row?.state==='pending'?row.expires_at:null,verifiedAt:verified?row?.decided_at??null:null};
 }
 async ageStatus(auth?:string){
  const account=await this.account(auth);
  const {rows}=await this.db.pool.query(`SELECT a.age_verified_at, v.id,
   CASE WHEN v.state='pending' AND v.expires_at<=now() THEN 'expired' ELSE v.state END AS state,
   v.expires_at,v.decided_at
   FROM accounts a LEFT JOIN LATERAL (SELECT * FROM age_verification_requests WHERE account_id=a.id ORDER BY created_at DESC,id DESC LIMIT 1) v ON true WHERE a.id=$1`,[account]);
  return this.ageDto(rows[0],!!rows[0]?.age_verified_at);
 }
 async startAgeVerification(auth?:string){
  if(!/^[a-f0-9]{64}$/.test(process.env.AGE_VERIFIER_KEY??''))throw new HttpException('Age verification provider unavailable',503);
  const account=await this.account(auth);
  return this.db.tx(async c=>{
   const fresh=await c.query('SELECT id,age_verified_at FROM accounts WHERE id=$1 AND suspended_at IS NULL FOR UPDATE',[account]);
   if(!fresh.rowCount||!(await c.query('SELECT 1 FROM sessions WHERE account_id=$1 AND token_hash=$2 AND expires_at>now() FOR UPDATE',[account,this.token(auth)])).rowCount)throw new UnauthorizedException();
   await c.query("UPDATE age_verification_requests SET state='expired' WHERE account_id=$1 AND state='pending' AND expires_at<=now()",[account]);
   const active=await c.query("SELECT * FROM age_verification_requests WHERE account_id=$1 AND state IN ('pending','approved')",[account]);
   if(active.rowCount)return this.ageDto(active.rows[0],!!fresh.rows[0].age_verified_at);
   const recent=await c.query("SELECT count(*)::int AS total FROM age_verification_requests WHERE account_id=$1 AND created_at>now()-interval '24 hours'",[account]);
   if(recent.rows[0].total>=3)throw new HttpException('Verification request limit reached',429);
   const {rows}=await c.query('INSERT INTO age_verification_requests(id,account_id) VALUES($1,$2) RETURNING *',[randomUUID(),account]);
   return this.ageDto(rows[0],false);
  });
 }
 async recordAgeDecision(input:{eventId:string;requestId:string;decision:'approved'|'rejected'|'revoked'}){
  return this.db.tx(async c=>{
   await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,4101004))',[input.eventId]);
   const prior=await c.query('SELECT * FROM age_verification_events WHERE id=$1',[input.eventId]);
   if(prior.rowCount){
    const e=prior.rows[0];
    if(e.request_id!==input.requestId||e.decision!==input.decision)throw new ConflictException('Conflicting verification event');
    return {eventId:input.eventId,recorded:true};
   }
   const target=await c.query('SELECT account_id FROM age_verification_requests WHERE id=$1',[input.requestId]);
   if(!target.rowCount)throw new NotFoundException();
   const account=target.rows[0].account_id;
   const locked=await c.query('SELECT suspended_at FROM accounts WHERE id=$1 FOR UPDATE',[account]);
   const current=await c.query('SELECT *,expires_at>now() AS current_request FROM age_verification_requests WHERE id=$1 FOR UPDATE',[input.requestId]);
   const row=current.rows[0];
   if(input.decision==='revoked'){
    if(row.state!=='approved')throw new ConflictException('Verification is not approved');
    await c.query("UPDATE age_verification_requests SET state='revoked',revoked_at=now() WHERE id=$1",[row.id]);
    await c.query('UPDATE accounts SET age_verified_at=NULL WHERE id=$1',[account]);
    await c.query('DELETE FROM sessions WHERE account_id=$1',[account]);
    await c.query('DELETE FROM mfa_login_challenges WHERE account_id=$1',[account]);
    await c.query('DELETE FROM mfa_totp_factors WHERE account_id=$1 AND enabled_at IS NULL',[account]);
   }else{
    if(row.state!=='pending'||!row.current_request||locked.rows[0].suspended_at)throw new ConflictException('Verification request unavailable');
    await c.query('UPDATE age_verification_requests SET state=$2,decided_at=now() WHERE id=$1',[row.id,input.decision]);
    if(input.decision==='approved')await c.query('UPDATE accounts SET age_verified_at=now() WHERE id=$1',[account]);
   }
   await c.query('INSERT INTO age_verification_events(id,request_id,decision) VALUES($1,$2,$3)',[input.eventId,input.requestId,input.decision]);
   return {eventId:input.eventId,recorded:true};
  });
 }
 // Restricted mode is a dormant, development-only authorization protocol.
 // No content endpoint consumes these grants yet.
 private restrictedHashing=0;
 private async restrictedSession(auth?:string){
  const sessionHash=this.token(auth);
  const {rows}=await this.db.pool.query('SELECT s.account_id,s.restricted_generation,a.password_hash,a.age_verified_at FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token_hash=$1 AND s.expires_at>now() AND a.suspended_at IS NULL',[sessionHash]);
  if(!rows[0])throw new UnauthorizedException();
  return {sessionHash,account:rows[0].account_id as string,generation:rows[0].restricted_generation as string,passwordHash:rows[0].password_hash as string,verified:!!rows[0].age_verified_at};
 }
 async unlockRestricted(auth:string|undefined,password:string){
  const initial=await this.restrictedSession(auth);
  if(!initial.verified)throw new HttpException('Age verification required',403);
  if(this.restrictedHashing>=2)throw new HttpException('Authentication busy',429);
  this.restrictedHashing++;
  try{
   const {rows}=await this.db.pool.query(`INSERT INTO restricted_attempts(account_id,window_start,attempts) VALUES($1,now(),1)
    ON CONFLICT(account_id) DO UPDATE SET attempts=CASE WHEN restricted_attempts.window_start<=now()-interval '15 minutes' THEN 1 ELSE LEAST(restricted_attempts.attempts+1,6) END,
    window_start=CASE WHEN restricted_attempts.window_start<=now()-interval '15 minutes' THEN now() ELSE restricted_attempts.window_start END RETURNING attempts`,[initial.account]);
   if(rows[0].attempts>5)throw new HttpException('Too many unlock attempts',429);
   if(!(await this.verifyPassword(initial.passwordHash,password)))throw new UnauthorizedException('Invalid credentials');
   const grant='restricted_'+randomBytes(32).toString('hex');
   return await this.db.tx(async c=>{
    // Lock account before session to match age-revocation and suspension.
    const fresh=await c.query('SELECT id FROM accounts WHERE id=$1 AND suspended_at IS NULL AND age_verified_at IS NOT NULL AND password_hash=$2 FOR UPDATE',[initial.account,initial.passwordHash]);
    if(!fresh.rowCount)throw new UnauthorizedException();
    const session=await c.query('SELECT restricted_generation FROM sessions WHERE token_hash=$1 AND account_id=$2 AND expires_at>now() FOR UPDATE',[initial.sessionHash,initial.account]);
    if(!session.rowCount)throw new UnauthorizedException();
    if(session.rows[0].restricted_generation!==initial.generation)throw new ConflictException('Session changed; unlock again');
    await c.query('UPDATE sessions SET restricted_generation=restricted_generation+1 WHERE token_hash=$1',[initial.sessionHash]);
    const {rows:grants}=await c.query(`INSERT INTO restricted_grants(session_hash,grant_hash,expires_at)
     SELECT token_hash,$2,LEAST(expires_at,now()+interval '5 minutes') FROM sessions WHERE token_hash=$1
     ON CONFLICT(session_hash) DO UPDATE SET grant_hash=excluded.grant_hash,expires_at=excluded.expires_at,created_at=now() RETURNING expires_at`,[initial.sessionHash,digest(grant)]);
    return {restrictedToken:grant,expiresAt:grants[0].expires_at};
   });
  }finally{this.restrictedHashing--;}
 }
 async lockRestricted(auth?:string){
  const sessionHash=this.token(auth);
  await this.db.tx(async c=>{
   const session=await c.query('UPDATE sessions SET restricted_generation=restricted_generation+1 WHERE token_hash=$1 AND expires_at>now() RETURNING token_hash',[sessionHash]);
   if(!session.rowCount)throw new UnauthorizedException();
   await c.query('DELETE FROM restricted_grants WHERE session_hash=$1',[sessionHash]);
  });
  return {locked:true};
 }
 async checkRestricted(auth:string|undefined,grant:string){
  const sessionHash=this.token(auth);
  const {rows}=await this.db.pool.query(`SELECT EXISTS(SELECT 1 FROM restricted_grants g JOIN sessions s ON s.token_hash=g.session_hash JOIN accounts a ON a.id=s.account_id
   WHERE g.session_hash=$1 AND g.grant_hash=$2 AND g.expires_at>now() AND s.expires_at>now() AND a.suspended_at IS NULL AND a.age_verified_at IS NOT NULL) AS allowed`,[sessionHash,digest(grant)]);
  return {allowed:rows[0].allowed===true};
 }
 async health(){await this.db.pool.query('SELECT 1');return {status:'ok',service:'identity'};}
 private token(auth?:string){
  const match=auth?.match(/^Bearer ([a-f0-9]{64})$/);
  if(!match) throw new UnauthorizedException();
  return digest(match[1]);
 }
 private async account(auth?:string):Promise<string>{
  const {rows}=await this.db.pool.query('SELECT s.account_id FROM sessions s JOIN accounts a ON a.id=s.account_id WHERE s.token_hash=$1 AND s.expires_at>now() AND a.suspended_at IS NULL',[this.token(auth)]);
  if(!rows[0]) throw new UnauthorizedException();
  return rows[0].account_id;
 }
 async register(email:string,password:string,name:string){
  if(!name.trim()) throw new BadRequestException('Name required');
  const hash=await this.hashPassword(password);
  const id=randomUUID(),profile=randomUUID();
  try{
   await this.db.tx(async c=>{
    await c.query('INSERT INTO accounts(id,email,password_hash) VALUES($1,$2,$3)',[id,email.trim().toLowerCase(),hash]);
    await c.query('INSERT INTO profiles(id,account_id,slot,display_name) VALUES($1,$2,0,$3)',[profile,id,name.trim()]);
    await c.query('INSERT INTO preferences VALUES($1,$2)',[id,profile]);
   });
  }catch(e){if((e as {code?:string}).code==='23505') throw new ConflictException('Registration unavailable');throw e;}
  return {profileId:profile,ageVerified:false};
 }
 private async issueSession(c:PoolClient,account:string,ageVerified:boolean){
  const token=randomBytes(32).toString('hex');
  await c.query('DELETE FROM sessions WHERE account_id=$1 AND expires_at<=now()',[account]);
  await c.query('DELETE FROM sessions WHERE token_hash IN (SELECT token_hash FROM sessions WHERE account_id=$1 ORDER BY expires_at DESC,id DESC OFFSET 19)',[account]);
  await c.query("INSERT INTO sessions(token_hash,account_id,expires_at) VALUES($1,$2,now()+interval '24 hours')",[digest(token),account]);
  return {accessToken:token,expiresIn:86400,ageVerified};
 }
 async login(email:string,password:string){
  const normalized=email.trim().toLowerCase();
  await this.reserveLogin(normalized);
  const {rows}=await this.db.pool.query('SELECT id,password_hash,age_verified_at,suspended_at FROM accounts WHERE email=$1',[normalized]);
  const user=rows[0];
  const valid=await this.verifyPassword(user?.password_hash ?? await this.dummyHash,password);
  if(!user || !valid || user.suspended_at) throw new UnauthorizedException('Invalid credentials');
  return this.db.tx(async c=>{
   const fresh=await c.query('SELECT age_verified_at FROM accounts WHERE id=$1 AND password_hash=$2 AND suspended_at IS NULL FOR UPDATE',[user.id,user.password_hash]);
   if(!fresh.rowCount)throw new UnauthorizedException('Invalid credentials');
   const factor=await c.query('SELECT factor_id FROM mfa_totp_factors WHERE account_id=$1 AND enabled_at IS NOT NULL',[user.id]);
   if(factor.rowCount){
    mfaKeys(); // Fail closed even if test configuration is removed.
    const challenge=randomBytes(32).toString('hex');
    await c.query("INSERT INTO mfa_login_challenges(account_id,factor_id,challenge_hash,expires_at) VALUES($1,$2,$3,now()+interval '5 minutes') ON CONFLICT(account_id) DO UPDATE SET factor_id=excluded.factor_id,challenge_hash=excluded.challenge_hash,expires_at=excluded.expires_at",[user.id,factor.rows[0].factor_id,digest(challenge)]);
    return {mfaRequired:true,challenge,expiresIn:300};
   }
   return this.issueSession(c,user.id,!!fresh.rows[0].age_verified_at);
  });
 }
 private async mfaAttempt(c:PoolClient,account:string,purpose:'enroll'|'login'|'manage'){
  const {rows}=await c.query("INSERT INTO mfa_attempts(account_id,purpose,window_start,attempts) VALUES($1,$2,now(),1) ON CONFLICT(account_id,purpose) DO UPDATE SET attempts=CASE WHEN mfa_attempts.window_start<=now()-interval '15 minutes' THEN 1 ELSE LEAST(mfa_attempts.attempts+1,6) END,window_start=CASE WHEN mfa_attempts.window_start<=now()-interval '15 minutes' THEN now() ELSE mfa_attempts.window_start END RETURNING attempts",[account,purpose]);
  return rows[0].attempts<=5;
 }
 private mfaHashing=0;
 async mfaStatus(auth?:string){
  const account=await this.account(auth);
  const {rows}=await this.db.pool.query('SELECT enabled_at,pending_expires_at>now() AS pending FROM mfa_totp_factors WHERE account_id=$1',[account]);
  let available=false;try{mfaKeys();available=true;}catch{}
  return {available,enabled:!!rows[0]?.enabled_at,pending:rows[0]?.pending===true};
 }
 async beginMfa(auth:string|undefined,password:string){
  const keys=mfaKeys(),account=await this.account(auth);
  if(this.mfaHashing>=2)throw new HttpException('Authentication busy',429);
  this.mfaHashing++;
  try{
   const initial=await this.db.tx(async c=>{
    await this.lockActive(c,account,auth);
    if((await c.query('SELECT 1 FROM mfa_totp_factors WHERE account_id=$1 AND enabled_at IS NOT NULL',[account])).rowCount)throw new ConflictException('Second factor already enabled');
    const {rows}=await c.query('SELECT email,password_hash FROM accounts WHERE id=$1',[account]);
    const allowed=await this.mfaAttempt(c,account,'enroll');
    return {allowed,email:rows[0].email as string,hash:rows[0].password_hash as string};
   });
   if(!initial.allowed)throw new HttpException('Too many enrollment attempts',429);
   if(!await this.verifyPassword(initial.hash,password))throw new UnauthorizedException('Invalid credentials');
   const secret=generateTotpSecret(),factorId=randomUUID(),sealed=sealSecret(secret,keys.encryptionKey,account,factorId);
   return await this.db.tx(async c=>{
    await this.lockActive(c,account,auth);
    if(!(await c.query('SELECT 1 FROM accounts WHERE id=$1 AND password_hash=$2',[account,initial.hash])).rowCount)throw new UnauthorizedException();
    if((await c.query('SELECT 1 FROM mfa_totp_factors WHERE account_id=$1 AND enabled_at IS NOT NULL',[account])).rowCount)throw new ConflictException('Second factor already enabled');
    await c.query('DELETE FROM mfa_totp_factors WHERE account_id=$1 AND enabled_at IS NULL',[account]);
    await c.query("INSERT INTO mfa_totp_factors(account_id,factor_id,secret_nonce,secret_ciphertext,secret_tag,pending_expires_at,pending_session_hash) VALUES($1,$2,$3,$4,$5,now()+interval '10 minutes',$6)",[account,factorId,sealed.nonce,sealed.ciphertext,sealed.tag,this.token(auth)]);
    return {factorId,uri:provisioningUri(secret,initial.email),expiresIn:600};
   });
  }finally{this.mfaHashing--;}
 }
 async confirmMfa(auth:string|undefined,factorId:string,code:string){
  const keys=mfaKeys(),account=await this.account(auth);
  const result=await this.db.tx(async c=>{
   await this.lockActive(c,account,auth);
   if(!await this.mfaAttempt(c,account,'enroll'))return {limited:true};
   const {rows}=await c.query('SELECT * FROM mfa_totp_factors WHERE account_id=$1 AND factor_id=$2 AND pending_session_hash=$3 AND enabled_at IS NULL AND pending_expires_at>now() FOR UPDATE',[account,factorId,this.token(auth)]);
   if(!rows[0])return null;
   const row=rows[0];
   const secret=openSecret({nonce:row.secret_nonce,ciphertext:row.secret_ciphertext,tag:row.secret_tag},keys.encryptionKey,account,factorId);
   const counter=matchingCounter(secret,code,Math.floor(Date.now()/1000),null);
   if(counter===null)return null;
   const {codes,macs}=generateRecoveryCodes(keys.recoveryKey,account,factorId);
   await c.query('UPDATE mfa_totp_factors SET enabled_at=now(),pending_expires_at=NULL,pending_session_hash=NULL,last_counter=$3 WHERE account_id=$1 AND factor_id=$2',[account,factorId,counter.toString()]);
   for(const mac of macs)await c.query('INSERT INTO mfa_recovery_codes(account_id,factor_id,code_mac) VALUES($1,$2,$3)',[account,factorId,mac]);
   await c.query('DELETE FROM sessions WHERE account_id=$1',[account]);
   await c.query('UPDATE account_challenges SET consumed_at=COALESCE(consumed_at,now()) WHERE account_id=$1',[account]);
   return {recoveryCodes:codes,reauthenticate:true};
  });
  if(!result)throw new UnauthorizedException('Invalid or expired factor code');
  if('limited' in result)throw new HttpException('Too many enrollment attempts',429);
  return result;
 }
 // A sensitive factor change must reauthenticate the password and consume
 // an unused second factor under the account lock. No email-only fallback.
 private async manageMfa(auth:string|undefined,password:string,code:string,action:'replace'|'disable'){
  const keys=mfaKeys(),account=await this.account(auth);
  if(this.mfaHashing>=2)throw new HttpException('Authentication busy',429);
  this.mfaHashing++;
  try{
   const initial=await this.db.tx(async c=>{
    await this.lockActive(c,account,auth);
    const {rows}=await c.query('SELECT a.email,a.password_hash,f.factor_id FROM accounts a JOIN mfa_totp_factors f ON f.account_id=a.id WHERE a.id=$1 AND f.enabled_at IS NOT NULL',[account]);
    if(!rows[0])throw new ConflictException('Second factor not enabled');
    const allowed=await this.mfaAttempt(c,account,'manage');
    return {allowed,email:rows[0].email as string,hash:rows[0].password_hash as string,factorId:rows[0].factor_id as string};
   });
   if(!initial.allowed)throw new HttpException('Too many factor management attempts',429);
   if(!await this.verifyPassword(initial.hash,password))throw new UnauthorizedException('Invalid credentials');
   const result=await this.db.tx(async c=>{
    await this.lockActive(c,account,auth);
    if(!(await c.query('SELECT 1 FROM accounts WHERE id=$1 AND password_hash=$2',[account,initial.hash])).rowCount)return null;
    const {rows}=await c.query('SELECT * FROM mfa_totp_factors WHERE account_id=$1 AND factor_id=$2 AND enabled_at IS NOT NULL FOR UPDATE',[account,initial.factorId]);
    if(!rows[0])return null;
    const row=rows[0];
    let valid=false;
    if(/^[0-9]{6}$/.test(code)){
     const secret=openSecret({nonce:row.secret_nonce,ciphertext:row.secret_ciphertext,tag:row.secret_tag},keys.encryptionKey,account,initial.factorId);
     const counter=matchingCounter(secret,code,Math.floor(Date.now()/1000),BigInt(row.last_counter));
     if(counter!==null)valid=await consumeTotpCounter(c,account,initial.factorId,counter);
    }else{
     const mac=recoveryMac(code,keys.recoveryKey,account,initial.factorId);
     if(mac)valid=await consumeRecoveryMac(c,account,initial.factorId,mac);
    }
    if(!valid)return null;
    if(action==='disable'){
     // Deletion cascades to the old recovery set, replacement and login challenge.
     await c.query('DELETE FROM mfa_totp_factors WHERE account_id=$1 AND factor_id=$2',[account,initial.factorId]);
     await this.invalidateMfaChange(c,account);
     return {disabled:true,reauthenticate:true};
    }
    const secret=generateTotpSecret(),factorId=randomUUID(),sealed=sealSecret(secret,keys.encryptionKey,account,factorId);
    await c.query('DELETE FROM mfa_replacements WHERE account_id=$1',[account]);
    await c.query("INSERT INTO mfa_replacements(account_id,old_factor_id,new_factor_id,secret_nonce,secret_ciphertext,secret_tag,session_hash,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,now()+interval '10 minutes')",[account,initial.factorId,factorId,sealed.nonce,sealed.ciphertext,sealed.tag,this.token(auth)]);
    return {factorId,uri:provisioningUri(secret,initial.email),expiresIn:600};
   });
   if(!result)throw new UnauthorizedException('Invalid credentials or second factor');
   return result;
  }finally{this.mfaHashing--;}
 }
 private async invalidateMfaChange(c:PoolClient,account:string){
  await c.query('DELETE FROM mfa_login_challenges WHERE account_id=$1',[account]);
  await c.query('DELETE FROM sessions WHERE account_id=$1',[account]);
  await c.query('UPDATE account_challenges SET consumed_at=COALESCE(consumed_at,now()) WHERE account_id=$1',[account]);
 }
 async disableMfa(auth:string|undefined,password:string,code:string){
  await this.manageMfa(auth,password,code,'disable');
 }
 async beginMfaReplacement(auth:string|undefined,password:string,code:string){
  return this.manageMfa(auth,password,code,'replace');
 }
 async confirmMfaReplacement(auth:string|undefined,factorId:string,code:string){
  const keys=mfaKeys(),account=await this.account(auth);
  const result=await this.db.tx(async c=>{
   await this.lockActive(c,account,auth);
   if(!await this.mfaAttempt(c,account,'manage'))return {limited:true};
   const {rows}=await c.query('SELECT r.* FROM mfa_replacements r JOIN mfa_totp_factors f ON f.account_id=r.account_id AND f.factor_id=r.old_factor_id WHERE r.account_id=$1 AND r.new_factor_id=$2 AND r.session_hash=$3 AND r.expires_at>now() AND f.enabled_at IS NOT NULL FOR UPDATE OF r,f',[account,factorId,this.token(auth)]);
   if(!rows[0])return null;
   const row=rows[0];
   const secret=openSecret({nonce:row.secret_nonce,ciphertext:row.secret_ciphertext,tag:row.secret_tag},keys.encryptionKey,account,factorId);
   const counter=matchingCounter(secret,code,Math.floor(Date.now()/1000),null);
   if(counter===null)return null;
   const {codes,macs}=generateRecoveryCodes(keys.recoveryKey,account,factorId);
   // All changes commit together: the original factor survives a failure.
   await c.query('DELETE FROM mfa_totp_factors WHERE account_id=$1 AND factor_id=$2',[account,row.old_factor_id]);
   await c.query('INSERT INTO mfa_totp_factors(account_id,factor_id,secret_nonce,secret_ciphertext,secret_tag,enabled_at,last_counter) VALUES($1,$2,$3,$4,$5,now(),$6)',[account,factorId,row.secret_nonce,row.secret_ciphertext,row.secret_tag,counter.toString()]);
   for(const mac of macs)await c.query('INSERT INTO mfa_recovery_codes(account_id,factor_id,code_mac) VALUES($1,$2,$3)',[account,factorId,mac]);
   await this.invalidateMfaChange(c,account);
   return {recoveryCodes:codes,reauthenticate:true};
  });
  if(!result)throw new UnauthorizedException('Invalid or expired replacement');
  if('limited' in result)throw new HttpException('Too many factor management attempts',429);
  return result;
 }
 async completeMfa(challenge:string,code:string){
  const keys=mfaKeys(),hash=digest(challenge);
  const found=await this.db.pool.query('SELECT account_id FROM mfa_login_challenges WHERE challenge_hash=$1',[hash]);
  if(!found.rowCount)throw new UnauthorizedException('Invalid or expired challenge');
  const account=found.rows[0].account_id;
  const result=await this.db.tx(async c=>{
   const user=await c.query('SELECT age_verified_at FROM accounts WHERE id=$1 AND suspended_at IS NULL FOR UPDATE',[account]);
   if(!user.rowCount)return null;
   const {rows}=await c.query('SELECT f.* FROM mfa_login_challenges l JOIN mfa_totp_factors f ON f.account_id=l.account_id AND f.factor_id=l.factor_id WHERE l.account_id=$1 AND l.challenge_hash=$2 AND l.expires_at>now() AND f.enabled_at IS NOT NULL FOR UPDATE OF l,f',[account,hash]);
   if(!rows[0])return null;
   if(!await this.mfaAttempt(c,account,'login'))return {limited:true};
   const row=rows[0],factorId=row.factor_id;
   let valid=false;
   if(/^[0-9]{6}$/.test(code)){
    const secret=openSecret({nonce:row.secret_nonce,ciphertext:row.secret_ciphertext,tag:row.secret_tag},keys.encryptionKey,account,factorId);
    const counter=matchingCounter(secret,code,Math.floor(Date.now()/1000),BigInt(row.last_counter));
    if(counter!==null)valid=await consumeTotpCounter(c,account,factorId,counter);
   }else{
    const mac=recoveryMac(code,keys.recoveryKey,account,factorId);
    if(mac)valid=await consumeRecoveryMac(c,account,factorId,mac);
   }
   if(!valid)return null;
   await c.query('DELETE FROM mfa_login_challenges WHERE account_id=$1',[account]);
   return this.issueSession(c,account,!!user.rows[0].age_verified_at);
  });
  if(!result)throw new UnauthorizedException('Invalid or expired challenge');
  if('limited' in result)throw new HttpException('Too many second factor attempts',429);
  return result;
 }
 async logout(auth?:string){await this.db.pool.query('DELETE FROM sessions WHERE token_hash=$1',[this.token(auth)]);}
 // Session metadata is private to the account, not the interaction profile.
 private async lockActive(c:PoolClient,account:string,auth?:string){
  if(!(await c.query('SELECT id FROM accounts WHERE id=$1 AND suspended_at IS NULL FOR UPDATE',[account])).rowCount)throw new UnauthorizedException();
  if(!(await c.query('SELECT 1 FROM sessions WHERE account_id=$1 AND token_hash=$2 AND expires_at>now()',[account,this.token(auth)])).rowCount)throw new UnauthorizedException();
 }
 async sessions(auth?:string){
  const account=await this.account(auth);
  return this.db.tx(async c=>{
   await this.lockActive(c,account,auth);
   const {rows}=await c.query('SELECT id,created_at,expires_at,(token_hash=$2) AS current FROM sessions WHERE account_id=$1 AND expires_at>now() ORDER BY (token_hash=$2) DESC,expires_at DESC,id DESC LIMIT 20',[account,this.token(auth)]);
   return {items:rows.map(r=>({id:r.id,createdAt:r.created_at,expiresAt:r.expires_at,current:r.current}))};
  });
 }
 async revokeSession(auth:string|undefined,id:string){
  const account=await this.account(auth);
  await this.db.tx(async c=>{
   await this.lockActive(c,account,auth);
   const result=await c.query('DELETE FROM sessions WHERE account_id=$1 AND id=$2 AND expires_at>now()',[account,id]);
   if(!result.rowCount)throw new NotFoundException();
  });
 }
 async revokeOtherSessions(auth?:string){
  const account=await this.account(auth);
  await this.db.tx(async c=>{
   await this.lockActive(c,account,auth);
   await c.query('DELETE FROM sessions WHERE account_id=$1 AND token_hash<>$2',[account,this.token(auth)]);
  });
 }
 private changingPasswords=0;
 async changePassword(auth:string|undefined,currentPassword:string,newPassword:string){
  if(currentPassword===newPassword||newPassword.trim().length<12)throw new BadRequestException('Choose a different password');
  const account=await this.account(auth);
  if(this.changingPasswords>=2)throw new HttpException('Authentication busy',429);
  this.changingPasswords++;
  try{
   const initial=await this.db.tx(async c=>{
    await this.lockActive(c,account,auth);
    const {rows}=await c.query("INSERT INTO password_change_limits(account_id,window_start,attempts) VALUES($1,now(),1) ON CONFLICT(account_id) DO UPDATE SET attempts=CASE WHEN password_change_limits.window_start<=now()-interval '15 minutes' THEN 1 ELSE LEAST(password_change_limits.attempts+1,6) END, window_start=CASE WHEN password_change_limits.window_start<=now()-interval '15 minutes' THEN now() ELSE password_change_limits.window_start END RETURNING attempts",[account]);
    const user=await c.query('SELECT password_hash FROM accounts WHERE id=$1',[account]);
    return {attempts:rows[0].attempts,passwordHash:user.rows[0].password_hash as string};
   });
   if(initial.attempts>5)throw new HttpException('Too many password change attempts',429);
   if(!await this.verifyPassword(initial.passwordHash,currentPassword))throw new HttpException('Current password incorrect',403);
   const hash=await this.hashPassword(newPassword);
   await this.db.tx(async c=>{
    await this.lockActive(c,account,auth);
    const result=await c.query('UPDATE accounts SET password_hash=$1 WHERE id=$2 AND password_hash=$3 RETURNING email',[hash,account,initial.passwordHash]);
    if(!result.rowCount)throw new ConflictException('Credentials changed');
    await c.query('DELETE FROM sessions WHERE account_id=$1',[account]);
    await c.query('DELETE FROM mfa_login_challenges WHERE account_id=$1',[account]);
    await c.query('DELETE FROM mfa_totp_factors WHERE account_id=$1 AND enabled_at IS NULL',[account]);
    await c.query('DELETE FROM password_change_limits WHERE account_id=$1',[account]);
    // An authenticated successful change resets the previous login bucket.
    await c.query('DELETE FROM login_limits WHERE email_key=$1',[digest(result.rows[0].email)]);
    await c.query('UPDATE account_challenges SET consumed_at=COALESCE(consumed_at,now()) WHERE account_id=$1',[account]);
   });
  }finally{this.changingPasswords--;}
 }
 // Account mail is a development-only contract; no public Gateway route yet.
 private mailOperations=0;
 private mailWindow=0;
 private mailRequests=0;
 private reserveMail(){
  const now=Date.now();
  if(now-this.mailWindow>=60000){this.mailWindow=now;this.mailRequests=0;}
  if(this.mailOperations>=2||this.mailRequests>=30)throw new HttpException('Account mail busy',429);
  this.mailOperations++;this.mailRequests++;
 }
 async emailStatus(auth?:string){
  const account=await this.account(auth);
  const {rows}=await this.db.pool.query('SELECT email_verified_at FROM accounts WHERE id=$1',[account]);
  let enabled=false;
  try{accountMailConfig();enabled=true;}catch{}
  return {emailVerified:!!rows[0]?.email_verified_at,available:enabled};
 }
 private async issueCode(account:string,purpose:Purpose,auth?:string){
  const cfg=accountMailConfig();
  const id=randomUUID(),code=newCode();
  const address=await this.db.tx(async c=>{
   const {rows}=await c.query('SELECT email,email_verified_at,suspended_at FROM accounts WHERE id=$1 FOR UPDATE',[account]);
   const user=rows[0];
   if(!user||user.suspended_at)return null;
   if(purpose==='verify-email'){
    await this.lockActive(c,account,auth);
    if(user.email_verified_at)return null;
   }else if(!user.email_verified_at||(await c.query('SELECT 1 FROM mfa_totp_factors WHERE account_id=$1 AND enabled_at IS NOT NULL',[account])).rowCount)return null;
   // One live challenge per purpose; no replacement during its lifetime.
   // New issues are capped independently per account and purpose.
   const issued=await c.query("INSERT INTO account_challenges(account_id,purpose,id,code_mac,expires_at,issued) VALUES($1,$2,$3,$4,now()+interval '10 minutes',1) ON CONFLICT(account_id,purpose) DO UPDATE SET id=excluded.id,code_mac=excluded.code_mac,expires_at=excluded.expires_at,attempts=0,consumed_at=NULL,issued=CASE WHEN account_challenges.window_start<=now()-interval '1 hour' THEN 1 ELSE account_challenges.issued+1 END,window_start=CASE WHEN account_challenges.window_start<=now()-interval '1 hour' THEN now() ELSE account_challenges.window_start END WHERE account_challenges.expires_at<=now() AND (account_challenges.window_start<=now()-interval '1 hour' OR account_challenges.issued<3) RETURNING id",[account,purpose,id,codeMac(cfg.codeKey,id,purpose,code)]);
   return issued.rowCount?user.email as string:null;
  });
  // Keep the challenge/cooldown even on an ambiguous delivery failure.
  if(address)await deliverCode(cfg.mailKey,id,purpose,address,code);
 }
 async requestEmailCode(auth?:string){
  accountMailConfig();
  const account=await this.account(auth);
  this.reserveMail();
  try{await this.issueCode(account,'verify-email',auth);return {accepted:true};}
  finally{this.mailOperations--;}
 }
 async requestRecovery(email:string){
  accountMailConfig();
  this.reserveMail();
  try{
   const {rows}=await this.db.pool.query('SELECT id FROM accounts WHERE email=$1 AND email_verified_at IS NOT NULL AND suspended_at IS NULL',[email.trim().toLowerCase()]);
   if(rows[0])await this.issueCode(rows[0].id,'recover-password');
   // Identical status and response for unknown, unverified, suspended and eligible.
   // Delivery timing can differ: do not expose through Gateway in this stage.
   return {accepted:true};
  }finally{this.mailOperations--;}
 }
 private async consumeCode(c:PoolClient,account:string,purpose:Purpose,code:string,key:string){
  const {rows}=await c.query('SELECT id,code_mac FROM account_challenges WHERE account_id=$1 AND purpose=$2 AND consumed_at IS NULL AND attempts<5 AND expires_at>now() FOR UPDATE',[account,purpose]);
  if(!rows[0])return false;
  const valid=matches(rows[0].code_mac,codeMac(key,rows[0].id,purpose,code));
  // A failed attempt commits rather than being rolled back by an exception.
  await c.query('UPDATE account_challenges SET attempts=attempts+1,consumed_at=CASE WHEN $3 THEN now() ELSE consumed_at END WHERE account_id=$1 AND purpose=$2',[account,purpose,valid]);
  return valid;
 }
 async confirmEmailCode(auth:string|undefined,code:string){
  const cfg=accountMailConfig(),account=await this.account(auth);
  this.reserveMail();
  try{
   const valid=await this.db.tx(async c=>{
    await this.lockActive(c,account,auth);
    if(!await this.consumeCode(c,account,'verify-email',code,cfg.codeKey))return false;
    await c.query('UPDATE accounts SET email_verified_at=now() WHERE id=$1 AND email_verified_at IS NULL',[account]);
    return true;
   });
   if(!valid)throw new HttpException('Invalid or expired code',400);
  }finally{this.mailOperations--;}
 }
 async recoverPassword(email:string,code:string,password:string){
  const cfg=accountMailConfig();
  if(password.trim().length<12)throw new BadRequestException('Invalid password');
  this.reserveMail();
  try{
   const valid=await this.db.tx(async c=>{
    // Lock account first, in the same order as password changes and suspension.
    const {rows}=await c.query('SELECT id,email FROM accounts WHERE email=$1 AND email_verified_at IS NOT NULL AND suspended_at IS NULL FOR UPDATE',[email.trim().toLowerCase()]);
    if(!rows[0])return false;
    const account=rows[0].id;
    if((await c.query('SELECT 1 FROM mfa_totp_factors WHERE account_id=$1 AND enabled_at IS NOT NULL',[account])).rowCount)return false;
    if(!await this.consumeCode(c,account,'recover-password',code,cfg.codeKey))return false;
    // Only a valid code reaches the expensive password hash. The bounded
    // operation count limits concurrency; failure rolls back consumption.
    const hash=await this.hashPassword(password);
    await c.query('UPDATE accounts SET password_hash=$1 WHERE id=$2',[hash,account]);
    await c.query('DELETE FROM sessions WHERE account_id=$1',[account]);
    await c.query('DELETE FROM mfa_login_challenges WHERE account_id=$1',[account]);
    await c.query('DELETE FROM mfa_totp_factors WHERE account_id=$1 AND enabled_at IS NULL',[account]);
    await c.query('DELETE FROM password_change_limits WHERE account_id=$1',[account]);
    await c.query('DELETE FROM login_limits WHERE email_key=$1',[digest(rows[0].email)]);
    await c.query('UPDATE account_challenges SET consumed_at=COALESCE(consumed_at,now()) WHERE account_id=$1',[account]);
    return true;
   });
   if(!valid)throw new HttpException('Invalid or expired code',400);
  }finally{this.mailOperations--;}
 }
 async profiles(auth?:string){
  const account=await this.account(auth);
  const {rows}=await this.db.pool.query('SELECT p.id,p.slot,p.display_name,p.bio,p.bio_visible,(p.id=pr.interaction_profile_id) AS interaction_default FROM profiles p JOIN preferences pr ON pr.account_id=p.account_id WHERE p.account_id=$1 AND p.deleted_at IS NULL ORDER BY p.slot',[account]);
  return rows;
 }
 async profileCards(ids:string[]){
  const {rows}=await this.db.pool.query('SELECT p.id,p.display_name,CASE WHEN p.bio_visible THEN p.bio ELSE NULL END AS bio FROM profiles p JOIN accounts a ON a.id=p.account_id WHERE p.id=ANY($1::uuid[]) AND p.deleted_at IS NULL AND a.suspended_at IS NULL AND a.age_verified_at IS NOT NULL',[ids]);
  return {items:rows.map(p=>({profileId:p.id,displayName:p.display_name,bio:p.bio}))};
 }
 async updateProfile(auth:string|undefined,id:string,input:{displayName:string;bio:string;bioVisible:boolean}){
  const account=await this.account(auth),name=input.displayName.trim(),bio=input.bio.trim();
  if(!name||name.length>80||bio.length>500)throw new BadRequestException('Invalid profile');
  await this.db.tx(async c=>{
   if(!(await c.query('SELECT id FROM accounts WHERE id=$1 AND suspended_at IS NULL FOR UPDATE',[account])).rowCount)throw new UnauthorizedException();
   if(!(await c.query('SELECT 1 FROM sessions WHERE token_hash=$1 AND account_id=$2 AND expires_at>now()',[this.token(auth),account])).rowCount)throw new UnauthorizedException();
   const result=await c.query('UPDATE profiles SET display_name=$1,bio=$2,bio_visible=$3 WHERE id=$4 AND account_id=$5 AND deleted_at IS NULL',[name,bio,input.bioVisible,id,account]);
   if(!result.rowCount)throw new NotFoundException();
  });
 }
 async createProfile(auth:string|undefined,name:string){
  const account=await this.account(auth);
  if(!name.trim()) throw new BadRequestException('Name required');
  return this.db.tx(async c=>{
   await this.lockActive(c,account,auth);
   const {rows}=await c.query('SELECT slot FROM profiles WHERE account_id=$1 AND deleted_at IS NULL',[account]);
   const slot=[1,2].find(s=>!rows.some(r=>r.slot===s));
   if(slot===undefined) throw new ConflictException('Two alternate profiles already active');
   const id=randomUUID();
   await c.query('INSERT INTO profiles(id,account_id,slot,display_name) VALUES($1,$2,$3,$4)',[id,account,slot,name.trim()]);
   return {id,displayName:name.trim(),slot};
  });
 }
 async removeProfile(auth:string|undefined,id:string){
  const account=await this.account(auth);
  await this.db.tx(async c=>{
   await this.lockActive(c,account,auth);
   const {rows}=await c.query('SELECT slot FROM profiles WHERE id=$1 AND account_id=$2 AND deleted_at IS NULL',[id,account]);
   if(!rows[0]) throw new NotFoundException();
   if(rows[0].slot===0) throw new BadRequestException('Public profile cannot be deleted separately');
   await c.query('UPDATE preferences SET interaction_profile_id=(SELECT id FROM profiles WHERE account_id=$1 AND slot=0 AND deleted_at IS NULL) WHERE account_id=$1 AND interaction_profile_id=$2',[account,id]);
   await c.query("UPDATE profiles SET deleted_at=now(),display_name='',bio='',bio_visible=false WHERE id=$1",[id]);
  });
 }
 async preference(auth:string|undefined,id:string){
  const account=await this.account(auth);
  return this.db.tx(async c=>{
   await this.lockActive(c,account,auth);
   const {rowCount}=await c.query('SELECT id FROM profiles WHERE id=$1 AND account_id=$2 AND deleted_at IS NULL',[id,account]);
   if(!rowCount) throw new NotFoundException();
   await c.query('UPDATE preferences SET interaction_profile_id=$1 WHERE account_id=$2',[id,account]);
   return {profileId:id};
  });
 }
}
