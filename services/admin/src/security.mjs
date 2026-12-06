import argon2 from 'argon2';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
export class ApiError extends Error{constructor(status,message){super(message);this.status=status;}}
export const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function usernameOf(value){
 if(typeof value!=='string')throw new ApiError(400,'Invalid username');
 const username=value.trim().toLowerCase();
 if(!/^[a-z0-9][a-z0-9_.-]{2,63}$/.test(username))throw new ApiError(400,'Invalid username');
 return username;
}
export function passwordOf(value){
 if(typeof value!=='string'||value.length<16||value.length>128)throw new ApiError(400,'Password must contain 16 to 128 characters');
 return value;
}
export const hashPassword=password=>argon2.hash(password,{type:argon2.argon2id,memoryCost:65536,timeCost:3,parallelism:1});
export const verifyPassword=(hash,password)=>argon2.verify(hash,password);
export const newToken=()=> 'admin_'+randomBytes(32).toString('hex');
export const tokenHash=token=>createHash('sha256').update(token).digest('hex');
export function bearer(req){
 const header=req.get('authorization')??'';
 const match=/^Bearer (admin_[a-f0-9]{64})$/.exec(header);
 if(!match)throw new ApiError(401,'Unauthorized');
 return tokenHash(match[1]);
}
export async function tx(pool,fn){
 const c=await pool.connect();
 try{await c.query('BEGIN');const out=await fn(c);await c.query('COMMIT');return out;}
 catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
}
export async function audit(c,actor,action,target=null){
 await c.query('INSERT INTO admin_audit(administrator_id,action,target_id) VALUES($1,$2,$3)',[actor,action,target]);
}
export async function bootstrapOwner(pool,rawUsername,rawPassword){
 const username=usernameOf(rawUsername),password=passwordOf(rawPassword);
 const hash=await hashPassword(password),id=randomUUID();
 return tx(pool,async c=>{
  await c.query('SELECT pg_advisory_xact_lock(4109001)');
  if((await c.query('SELECT 1 FROM administrators LIMIT 1')).rowCount)throw new ApiError(409,'Bootstrap already completed');
  await c.query("INSERT INTO administrators(id,username,password_hash,role) VALUES($1,$2,$3,'owner')",[id,username,hash]);
  await audit(c,id,'bootstrap',id);return {id,username,role:'owner'};
 });
}
