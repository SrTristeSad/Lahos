import { Injectable, OnModuleDestroy, UnauthorizedException, ConflictException, NotFoundException, BadRequestException, HttpException } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';
import { randomUUID, randomBytes, createHash, createHmac } from 'node:crypto';
import * as argon2 from 'argon2';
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
 private readonly dummyHash=argon2.hash(randomBytes(32),{type:argon2.argon2id});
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
   }else await c.query('UPDATE accounts SET suspended_at=NULL WHERE id=$1',[account]);
   const result=await c.query('INSERT INTO account_penalties(operation_id,account_id,target_profile_id,administrator_id,action,reason,suspended_after) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING created_at',[input.operationId,account,input.profileId,input.administratorId,input.action,input.reason,suspended]);
   return {operationId:input.operationId,suspended,appliedAt:result.rows[0].created_at};
  });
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
  const hash=await argon2.hash(password,{type:argon2.argon2id});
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
 async login(email:string,password:string){
  const normalized=email.trim().toLowerCase();
  await this.reserveLogin(normalized);
  const {rows}=await this.db.pool.query('SELECT id,password_hash,age_verified_at,suspended_at FROM accounts WHERE email=$1',[normalized]);
  const user=rows[0];
  const valid=await argon2.verify(user?.password_hash ?? await this.dummyHash,password);
  if(!user || !valid || user.suspended_at) throw new UnauthorizedException('Invalid credentials');
  const token=randomBytes(32).toString('hex');
  const ageVerified=await this.db.tx(async c=>{
   const fresh=await c.query('SELECT age_verified_at FROM accounts WHERE id=$1 AND password_hash=$2 AND suspended_at IS NULL FOR UPDATE',[user.id,user.password_hash]);
   if(!fresh.rowCount)throw new UnauthorizedException('Invalid credentials');
   await c.query("INSERT INTO sessions VALUES($1,$2,now()+interval '24 hours')",[digest(token),user.id]);
   return !!fresh.rows[0].age_verified_at;
  });
  return {accessToken:token,expiresIn:86400,ageVerified};
 }
 async logout(auth?:string){await this.db.pool.query('DELETE FROM sessions WHERE token_hash=$1',[this.token(auth)]);}
 async profiles(auth?:string){
  const account=await this.account(auth);
  const {rows}=await this.db.pool.query('SELECT p.id,p.slot,p.display_name,p.bio,(p.id=pr.interaction_profile_id) AS interaction_default FROM profiles p JOIN preferences pr ON pr.account_id=p.account_id WHERE p.account_id=$1 AND p.deleted_at IS NULL ORDER BY p.slot',[account]);
  return rows;
 }
 async createProfile(auth:string|undefined,name:string){
  const account=await this.account(auth);
  if(!name.trim()) throw new BadRequestException('Name required');
  return this.db.tx(async c=>{
   if(!(await c.query('SELECT id FROM accounts WHERE id=$1 AND suspended_at IS NULL FOR UPDATE',[account])).rowCount)throw new UnauthorizedException();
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
   if(!(await c.query('SELECT id FROM accounts WHERE id=$1 AND suspended_at IS NULL FOR UPDATE',[account])).rowCount)throw new UnauthorizedException();
   const {rows}=await c.query('SELECT slot FROM profiles WHERE id=$1 AND account_id=$2 AND deleted_at IS NULL',[id,account]);
   if(!rows[0]) throw new NotFoundException();
   if(rows[0].slot===0) throw new BadRequestException('Public profile cannot be deleted separately');
   await c.query('UPDATE preferences SET interaction_profile_id=(SELECT id FROM profiles WHERE account_id=$1 AND slot=0 AND deleted_at IS NULL) WHERE account_id=$1 AND interaction_profile_id=$2',[account,id]);
   await c.query("UPDATE profiles SET deleted_at=now(),display_name='',bio='' WHERE id=$1",[id]);
  });
 }
 async preference(auth:string|undefined,id:string){
  const account=await this.account(auth);
  return this.db.tx(async c=>{
   if(!(await c.query('SELECT id FROM accounts WHERE id=$1 AND suspended_at IS NULL FOR UPDATE',[account])).rowCount)throw new UnauthorizedException();
   const {rowCount}=await c.query('SELECT id FROM profiles WHERE id=$1 AND account_id=$2 AND deleted_at IS NULL',[id,account]);
   if(!rowCount) throw new NotFoundException();
   await c.query('UPDATE preferences SET interaction_profile_id=$1 WHERE account_id=$2',[id,account]);
   return {profileId:id};
  });
 }
}
