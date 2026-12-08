import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomUUID,createHash} from 'node:crypto';
import http from 'node:http';
import {once} from 'node:events';
import {Pool} from 'pg';
import {counterAt,totpAtCounter} from '../dist/mfa-totp.js';
const base='http://127.0.0.1:4191/v1';
let child,mail;
const deliveries=[];
before(async()=>{
 mail=http.createServer(async(req,res)=>{
  const chunks=[];for await(const chunk of req)chunks.push(chunk);
  if(req.method!=='POST'||req.url!=='/internal/v1/deliver'||req.headers['x-service-key']!=='8'.repeat(64)){res.writeHead(401).end();return;}
  deliveries.push(JSON.parse(Buffer.concat(chunks)));res.writeHead(202).end();
 });
 mail.listen(4110,'127.0.0.1');await once(mail,'listening');
 child=spawn(process.execPath,['dist/main.js'],{env:{...process.env,PORT:'4191',HOST:'127.0.0.1',SERVICE_KEY_TRUST:'a'.repeat(64),AGE_VERIFIER_KEY:'d'.repeat(64),NODE_ENV:'test',MFA_TEST_ENABLED:'true',MFA_ENCRYPTION_KEY:'1'.repeat(64),MFA_RECOVERY_KEY:'2'.repeat(64),ACCOUNT_MAIL_ENABLED:'true',ACCOUNT_CODE_KEY:'7'.repeat(64),ACCOUNT_MAIL_KEY:'8'.repeat(64),ALLOW_RESTRICTED_MODE_DEV:'true',RESTRICTED_MODE_DEV_KEY:'e'.repeat(64),SUBJECT_KEY:'b'.repeat(64)},stdio:'inherit'});
 for(let i=0;i<100;i++){
  if(child.exitCode!==null) throw new Error('Identity exited');
  try{if((await fetch(base+'/health')).ok)return;}catch{}
  await new Promise(r=>setTimeout(r,200));
 }
 throw new Error('Identity did not become ready');
});
after(async()=>{if(child && child.exitCode===null){const exited=new Promise(r=>child.once('exit',r));child.kill();await exited;}if(mail)await new Promise(resolve=>mail.close(resolve));});
async function call(method,path,body,token){
 const res=await fetch(base+path,{method,headers:{...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});
 return {status:res.status,data:res.status===204?null:await res.json()};
}
test('account lifecycle, profile limits, isolation and revocation',async()=>{
 const password='test-password-strong-123';
 const make=async()=>{
  const email=randomUUID()+'@example.test';
  const registration=await call('POST','/auth/register',{email,password,displayName:'Public'});
  assert.equal(registration.status,201);
  assert.equal(registration.data.ageVerified,false);
  assert.equal((await call('POST','/auth/login',{email,password:'incorrect-password'})).status,401);
  const login=await call('POST','/auth/login',{email,password});
  assert.equal(login.status,200);
  return {token:login.data.accessToken,id:registration.data.profileId};
 };
 const a=await make(),b=await make();
 const resolve=async(profileId,key,token)=>fetch('http://127.0.0.1:4191/internal/v1/resolve-profile',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token,'x-service-name':'trust','x-service-key':key},body:JSON.stringify({profileId})});
 assert.equal((await resolve(a.id,'c'.repeat(64),a.token)).status,401);
 assert.equal((await resolve(b.id,'a'.repeat(64),a.token)).status,404);
 const principal=await (await resolve(a.id,'a'.repeat(64),a.token)).json();
 assert.equal(principal.profileId,a.id);
 assert.equal(principal.ageVerified,false);
 assert.ok(!('accountId' in principal));
 assert.equal((await call('GET','/profiles')).status,401);
 const initial=await call('GET','/profiles',null,a.token);
 assert.equal(initial.data.length,1);
 assert.equal(initial.data[0].id,a.id);
 assert.equal(initial.data[0].interaction_default,true);
 assert.ok(!('account_id' in initial.data[0]));
 const results=await Promise.all([1,2,3].map(i=>call('POST','/profiles',{displayName:'Alias '+i},a.token)));
 assert.deepEqual(results.map(r=>r.status).sort(),[201,201,409]);
 const alias=results.find(r=>r.status===201).data.id;
 assert.equal((await (await resolve(alias,'a'.repeat(64),a.token)).json()).subject,principal.subject);
 assert.equal((await call('PUT','/preferences/interaction-profile',{profileId:alias},b.token)).status,404);
 assert.equal((await call('DELETE','/profiles/'+alias,null,b.token)).status,404);
 assert.equal((await call('PUT','/preferences/interaction-profile',{profileId:alias},a.token)).status,200);
 assert.equal((await call('DELETE','/profiles/'+a.id,null,a.token)).status,400);
 assert.equal((await call('DELETE','/profiles/'+alias,null,a.token)).status,204);
 const profiles=await call('GET','/profiles',null,a.token);
 assert.equal(profiles.data.length,2);
 assert.equal(profiles.data.find(p=>p.id===a.id).interaction_default,true);
 const replacement=await call('POST','/profiles',{displayName:'New alias'},a.token);
 assert.equal(replacement.status,201);
 assert.notEqual(replacement.data.id,alias);
 assert.equal((await call('POST','/auth/logout',null,a.token)).status,204);
 assert.equal((await call('GET','/profiles',null,a.token)).status,401);
});

test('login attempt limit applies to unknown accounts',async()=>{
 const email=randomUUID()+'@example.test';
 for(let i=0;i<5;i++) assert.equal((await call('POST','/auth/login',{email,password:'invalid-password'})).status,401);
 assert.equal((await call('POST','/auth/login',{email,password:'invalid-password'})).status,429);
});


test('age verification is account-wide, provider-only, idempotent and revocable',async()=>{
 const email=randomUUID()+'@example.test',password='test-age-password-12345';
 const reg=await call('POST','/auth/register',{email,password,displayName:'Synthetic'});
 assert.equal(reg.status,201);
 const login=await call('POST','/auth/login',{email,password});assert.equal(login.status,200);const token=login.data.accessToken;
 const alias=await call('POST','/profiles',{displayName:'Synthetic alias'},token);assert.equal(alias.status,201);
 assert.equal((await call('GET','/age-verification',null,token)).data.state,'not_started');
 assert.equal((await call('POST','/age-verification/request',{ageVerified:true},token)).status,400);
 const requests=await Promise.all([call('POST','/age-verification/request',{},token),call('POST','/age-verification/request',{},token)]);
 assert.ok(requests.every(x=>x.status===200&&x.data.state==='pending'&&!x.data.ageVerified));
 const requestId=requests[0].data.requestId;assert.equal(requests[1].data.requestId,requestId);
 const send=(decision,eventId,key='d'.repeat(64),extra={})=>fetch('http://127.0.0.1:4191/internal/v1/age-verification/decision',{method:'POST',headers:{'content-type':'application/json','x-service-key':key},body:JSON.stringify({requestId,eventId,decision,...extra})});
 assert.equal((await send('approved',randomUUID(),'0'.repeat(64))).status,401);
 assert.equal((await send('approved',randomUUID(),'d'.repeat(64),{birthDate:'2000-01-01'})).status,400);
 const approve=randomUUID();assert.equal((await send('approved',approve)).status,200);
 assert.equal((await send('approved',approve)).status,200);
 assert.equal((await send('rejected',approve)).status,409);
 const status=await call('GET','/age-verification',null,token);assert.equal(status.data.state,'approved');assert.equal(status.data.ageVerified,true);
 for(const profileId of [reg.data.profileId,alias.data.id]){
  const check=await fetch('http://127.0.0.1:4191/internal/v1/resolve-profile',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token,'x-service-name':'trust','x-service-key':'a'.repeat(64)},body:JSON.stringify({profileId})});assert.equal(check.status,200);assert.equal((await check.json()).ageVerified,true);
 }
 assert.equal((await send('revoked',randomUUID())).status,200);
 assert.equal((await call('GET','/age-verification',null,token)).status,401);
 const again=await call('POST','/auth/login',{email,password});assert.equal(again.status,200);assert.equal(again.data.ageVerified,false);
 assert.equal((await call('GET','/age-verification',null,again.data.accessToken)).data.state,'revoked');
 assert.equal((await send('approved',approve)).status,200); // old event cannot restore age
 assert.equal((await call('GET','/age-verification',null,again.data.accessToken)).data.ageVerified,false);
 assert.equal((await send('approved',randomUUID())).status,409);
 const next=await call('POST','/age-verification/request',{},again.data.accessToken);assert.equal(next.status,200);assert.notEqual(next.data.requestId,requestId);
 const rejected=await fetch('http://127.0.0.1:4191/internal/v1/age-verification/decision',{method:'POST',headers:{'content-type':'application/json','x-service-key':'d'.repeat(64)},body:JSON.stringify({requestId:next.data.requestId,eventId:randomUUID(),decision:'rejected'})});
 assert.equal(rejected.status,200);assert.equal((await call('GET','/age-verification',null,again.data.accessToken)).data.state,'rejected');
});


test('restricted authorization is opt-in, session-bound and revoked on lock or age loss',async()=>{
 const email=randomUUID()+'@example.test',password='test-restricted-password-123';
 const reg=await call('POST','/auth/register',{email,password,displayName:'Synthetic'});assert.equal(reg.status,201);
 const login=await call('POST','/auth/login',{email,password});assert.equal(login.status,200);const token=login.data.accessToken;
 const second=await call('POST','/auth/login',{email,password});assert.equal(second.status,200);const other=second.data.accessToken;
 const internal=async(path,body,auth=token,key='e'.repeat(64),port=4191)=>{
  const r=await fetch('http://127.0.0.1:'+port+'/internal/v1/restricted-mode/'+path,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+auth,'x-service-key':key},body:JSON.stringify(body)});
  return {status:r.status,data:await r.json()};
 };
 assert.equal((await internal('unlock',{password},token,'0'.repeat(64))).status,401);
 assert.equal((await internal('unlock',{password})).status,403);
 const req=await call('POST','/age-verification/request',{},token);assert.equal(req.status,200);
 const decide=decision=>fetch('http://127.0.0.1:4191/internal/v1/age-verification/decision',{method:'POST',headers:{'content-type':'application/json','x-service-key':'d'.repeat(64)},body:JSON.stringify({requestId:req.data.requestId,eventId:randomUUID(),decision})});
 assert.equal((await decide('approved')).status,200);
 assert.equal((await internal('unlock',{password:'incorrect-password-123'})).status,401);
 const a=await internal('unlock',{password});assert.equal(a.status,200);assert.match(a.data.restrictedToken,/^restricted_[a-f0-9]{64}$/);
 assert.ok(Date.parse(a.data.expiresAt)>Date.now()&&Date.parse(a.data.expiresAt)<=Date.now()+301000);
 const check=(value,auth=token)=>internal('check',{restrictedToken:value},auth);
 assert.equal((await check(a.data.restrictedToken)).data.allowed,true);
 assert.equal((await check(a.data.restrictedToken,other)).data.allowed,false);
 assert.equal((await call('GET','/profiles',null,a.data.restrictedToken)).status,401);
 assert.equal((await internal('lock',{})).status,200);
 assert.equal((await check(a.data.restrictedToken)).data.allowed,false);
 assert.equal((await call('GET','/profiles',null,token)).status,200);
 const b=await internal('unlock',{password});assert.equal(b.status,200);
 assert.equal((await check(b.data.restrictedToken)).data.allowed,true);
 const c=await internal('unlock',{password});assert.equal(c.status,200);
 assert.equal((await check(b.data.restrictedToken)).data.allowed,false);
 assert.equal((await check(c.data.restrictedToken)).data.allowed,true);
 assert.equal((await decide('revoked')).status,200);
 assert.equal((await check(c.data.restrictedToken)).data.allowed,false);
 assert.equal((await call('GET','/profiles',null,token)).status,401);
 const next=await call('POST','/auth/login',{email,password});assert.equal(next.status,200);assert.equal(next.data.ageVerified,false);
 assert.equal((await internal('unlock',{password},next.data.accessToken)).status,403);
});

test('production refuses restricted-mode development credentials',async()=>{
 const prod=spawn(process.execPath,['dist/main.js'],{env:{...process.env,PORT:'4192',HOST:'127.0.0.1',NODE_ENV:'production',ALLOW_RESTRICTED_MODE_DEV:'true',RESTRICTED_MODE_DEV_KEY:'e'.repeat(64)},stdio:'inherit'});
 try{
  let ready=false;
  for(let i=0;i<100;i++){if(prod.exitCode!==null)throw new Error('Identity exited');try{if((await fetch('http://127.0.0.1:4192/v1/health')).ok){ready=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}
  assert.ok(ready);
  const res=await fetch('http://127.0.0.1:4192/internal/v1/restricted-mode/unlock',{method:'POST',headers:{'content-type':'application/json','x-service-key':'e'.repeat(64),authorization:'Bearer '+'a'.repeat(64)},body:JSON.stringify({password:'test-password-12345'})});assert.equal(res.status,401);
 }finally{if(prod.exitCode===null)await new Promise(r=>{prod.once('exit',r);prod.kill();});}
});

test('sessions are account scoped and password changes revoke every token',async()=>{
 const password='synthetic-current-password-123',next='synthetic-new-password-123';
 const email=randomUUID()+'@example.test',otherEmail=randomUUID()+'@example.test';
 for(const e of [email,otherEmail])assert.equal((await call('POST','/auth/register',{email:e,password,displayName:'Session fixture'})).status,201);
 const login=async(e,p=password)=>(await call('POST','/auth/login',{email:e,password:p})).data.accessToken;
 const a=await login(email),b=await login(email),other=await login(otherEmail);
 const list=await call('GET','/auth/sessions',null,a);assert.equal(list.status,200);
 assert.equal(list.data.items.length,2);assert.equal(list.data.items[0].current,true);
 for(const row of list.data.items){
  assert.deepEqual(Object.keys(row).sort(),['createdAt','current','expiresAt','id']);
  assert.ok(Date.parse(row.createdAt)>0);
 }
 const victim=list.data.items.find(x=>!x.current).id;
 assert.equal((await call('DELETE','/auth/sessions/'+victim,null,other)).status,404);
 assert.equal((await call('DELETE','/auth/sessions/'+victim,null,a)).status,204);
 assert.equal((await call('GET','/profiles',null,b)).status,401);
 const c=await login(email);
 assert.equal((await call('POST','/auth/sessions/revoke-others',null,a)).status,204);
 assert.equal((await call('GET','/profiles',null,c)).status,401);
 assert.equal((await call('GET','/profiles',null,a)).status,200);
 const d=await login(email);
 assert.equal((await call('PUT','/auth/password',{currentPassword:'incorrect-password',newPassword:next},a)).status,403);
 assert.equal((await call('GET','/profiles',null,a)).status,200);
 assert.equal((await call('PUT','/auth/password',{currentPassword:password,newPassword:password},a)).status,400);
 assert.equal((await call('PUT','/auth/password',{currentPassword:password,newPassword:next},a)).status,204);
 for(const token of [a,d])assert.equal((await call('GET','/profiles',null,token)).status,401);
 assert.equal((await call('GET','/profiles',null,other)).status,200);
 assert.equal((await call('POST','/auth/login',{email,password})).status,401);
 const fresh=await login(email,next);assert.ok(fresh);
 assert.equal((await call('GET','/age-verification',null,fresh)).data.ageVerified,false);
 const current=(await call('GET','/auth/sessions',null,fresh)).data.items[0];
 assert.equal((await call('DELETE','/auth/sessions/'+current.id,null,fresh)).status,204);
 assert.equal((await call('GET','/profiles',null,fresh)).status,401);
});

test('email confirmation and recovery codes are private, single-use, limited and revoke sessions',async()=>{
 const email=randomUUID()+'@example.test',password='test-account-current-password',next='test-account-recovered-password';
 const db=new Pool({connectionString:process.env.DATABASE_URL});
 try{
  assert.equal((await call('POST','/auth/register',{email,password,displayName:'Mail fixture'})).status,201);
  const token=(await call('POST','/auth/login',{email,password})).data.accessToken;
  assert.deepEqual((await call('GET','/auth/email-status',null,token)).data,{emailVerified:false,available:true});
  assert.equal((await call('POST','/auth/email-code',{},null)).status,401);
  const start=deliveries.length;
  for(const e of [email,randomUUID()+'@example.test']){
   const res=await call('POST','/auth/recovery-request',{email:e});
   assert.equal(res.status,202);assert.deepEqual(res.data,{accepted:true});
  }
  assert.equal(deliveries.length,start);
  const request=await call('POST','/auth/email-code',{},token);
  assert.equal(request.status,202);assert.deepEqual(request.data,{accepted:true});
  const fixture=deliveries.at(-1);assert.equal(fixture.to,email);assert.equal(fixture.purpose,'verify-email');assert.match(fixture.code,/^[0-9]{8}$/);
  assert.equal((await call('POST','/auth/email-code',{},token)).status,202);
  assert.equal(deliveries.length,start+1);
  const stored=(await db.query('SELECT code_mac FROM account_challenges WHERE id=$1',[fixture.deliveryId])).rows[0];
  assert.match(stored.code_mac,/^[a-f0-9]{64}$/);assert.notEqual(stored.code_mac,fixture.code);
  const wrong=fixture.code==='00000000'?'00000001':'00000000';
  assert.equal((await call('POST','/auth/email-confirm',{code:wrong},token)).status,400);
  assert.equal((await call('POST','/auth/email-confirm',{code:fixture.code},token)).status,204);
  assert.equal((await call('POST','/auth/email-confirm',{code:fixture.code},token)).status,400);
  assert.equal((await call('GET','/auth/email-status',null,token)).data.emailVerified,true);
  assert.equal((await call('GET','/age-verification',null,token)).data.ageVerified,false);
  assert.equal((await call('POST','/auth/recovery-request',{email})).status,202);
  const recovery=deliveries.at(-1);assert.equal(recovery.purpose,'recover-password');
  const wrongRecovery=recovery.code==='00000000'?'00000001':'00000000';
  for(let i=0;i<5;i++)assert.equal((await call('POST','/auth/recovery-confirm',{email,code:wrongRecovery,newPassword:next})).status,400);
  assert.equal((await call('POST','/auth/recovery-confirm',{email,code:recovery.code,newPassword:next})).status,400);
  assert.equal((await call('GET','/profiles',null,token)).status,200);
  // Force expiry in the isolated fixture, never in real data.
  await db.query("UPDATE account_challenges SET expires_at=now()-interval '1 second' WHERE id=$1",[recovery.deliveryId]);
  assert.equal((await call('POST','/auth/recovery-confirm',{email,code:recovery.code,newPassword:next})).status,400);
  assert.equal((await call('POST','/auth/recovery-request',{email})).status,202);
  const fresh=deliveries.at(-1);assert.notEqual(fresh.deliveryId,recovery.deliveryId);
  assert.equal((await call('POST','/auth/recovery-confirm',{email,code:fresh.code,newPassword:next})).status,204);
  assert.equal((await call('GET','/profiles',null,token)).status,401);
  assert.equal((await call('POST','/auth/recovery-confirm',{email,code:fresh.code,newPassword:next})).status,400);
  assert.equal((await call('POST','/auth/login',{email,password})).status,401);
  const login=await call('POST','/auth/login',{email,password:next});
  assert.equal(login.status,200);assert.equal(login.data.ageVerified,false);
 }finally{await db.end();}
});

test('password change invalidates outstanding email confirmation challenge',async()=>{
 const email=randomUUID()+'@example.test',password='synthetic-original-password',next='synthetic-replacement-password';
 assert.equal((await call('POST','/auth/register',{email,password,displayName:'Invalidation fixture'})).status,201);
 const token=(await call('POST','/auth/login',{email,password})).data.accessToken;
 assert.equal((await call('POST','/auth/email-code',{},token)).status,202);
 const code=deliveries.at(-1).code;
 assert.equal((await call('PUT','/auth/password',{currentPassword:password,newPassword:next},token)).status,204);
 const fresh=(await call('POST','/auth/login',{email,password:next})).data.accessToken;
 assert.ok(fresh);
 assert.equal((await call('POST','/auth/email-confirm',{code},fresh)).status,400);
 assert.equal((await call('GET','/auth/email-status',null,fresh)).data.emailVerified,false);
});

function decodeFixtureBase32(encoded){
 const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';let value=0,bits=0;const bytes=[];
 for(const char of encoded){value=(value<<5)|alphabet.indexOf(char);bits+=5;if(bits>=8){bits-=8;bytes.push((value>>>bits)&255);}}
 return Buffer.from(bytes);
}
test('MFA enrollment binds session, revokes tokens, prevents password-only and replay; recovery codes single-use',async()=>{
 const email=randomUUID()+'@example.test',password='synthetic-mfa-password-123';
 const registered=await call('POST','/auth/register',{email,password,displayName:'MFA fixture'});
 assert.equal(registered.status,201);
 const login=()=>call('POST','/auth/login',{email,password});
 const a=(await login()).data.accessToken,b=(await login()).data.accessToken;
 assert.equal((await call('POST','/auth/email-code',{},a)).status,202);
 assert.equal((await call('POST','/auth/email-confirm',{code:deliveries.at(-1).code},a)).status,204);
 assert.equal((await call('POST','/auth/recovery-request',{email})).status,202);
 const oldRecovery=deliveries.at(-1).code;
 assert.deepEqual((await call('GET','/auth/mfa/status',null,a)).data,{available:true,enabled:false,pending:false});
 assert.equal((await call('POST','/auth/mfa/begin',{password:'incorrect-password'},a)).status,401);
 const begun=await call('POST','/auth/mfa/begin',{password},a);
 assert.equal(begun.status,200);
 const secret=decodeFixtureBase32(new URL(begun.data.uri).searchParams.get('secret'));
 const current=counterAt(Math.floor(Date.now()/1000));
 const first=totpAtCounter(secret,current);
 assert.equal((await call('POST','/auth/mfa/confirm',{factorId:begun.data.factorId,code:first},b)).status,401);
 const confirmed=await call('POST','/auth/mfa/confirm',{factorId:begun.data.factorId,code:first},a);
 assert.equal(confirmed.status,200);assert.equal(confirmed.data.recoveryCodes.length,10);
 for(const token of [a,b])assert.equal((await call('GET','/profiles',null,token)).status,401);
 const firstLogin=await login();
 assert.equal(firstLogin.status,200);assert.equal(firstLogin.data.mfaRequired,true);assert.equal(firstLogin.data.accessToken,undefined);
 const challenge=firstLogin.data.challenge;
 assert.equal((await call('GET','/profiles',null,challenge)).status,401);
 assert.equal((await call('POST','/auth/mfa/login',{challenge,code:first})).status,401);
 const secondCode=totpAtCounter(secret,current+1n);
 const success=await call('POST','/auth/mfa/login',{challenge,code:secondCode});
 assert.equal(success.status,200);assert.ok(success.data.accessToken);assert.equal(success.data.ageVerified,false);
 assert.equal((await call('POST','/auth/mfa/login',{challenge,code:secondCode})).status,401);
 const again=(await login()).data.challenge;
 const recovery=confirmed.data.recoveryCodes[0];
 assert.equal((await call('POST','/auth/mfa/login',{challenge:again,code:recovery})).status,200);
 const third=(await login()).data.challenge;
 assert.equal((await call('POST','/auth/mfa/login',{challenge:third,code:recovery})).status,401);
 assert.equal((await call('GET','/auth/mfa/status',null,success.data.accessToken)).data.enabled,true);
 assert.equal((await call('POST','/auth/mfa/begin',{password},success.data.accessToken)).status,409);
 const delivered=deliveries.length;
 assert.equal((await call('POST','/auth/recovery-request',{email})).status,202);
 assert.equal(deliveries.length,delivered);
 assert.equal((await call('POST','/auth/recovery-confirm',{email,code:oldRecovery,newPassword:'synthetic-reset-password'},null)).status,400);
 assert.equal((await call('GET','/profiles',null,success.data.accessToken)).status,200);
});

test('MFA replacement preserves old protection until confirmation and disable reauthenticates',async()=>{
 const email=randomUUID()+'@example.test',password='synthetic-management-password';
 assert.equal((await call('POST','/auth/register',{email,password,displayName:'Management fixture'})).status,201);
 const login=()=>call('POST','/auth/login',{email,password});
 const token=(await login()).data.accessToken;
 const begun=await call('POST','/auth/mfa/begin',{password},token);
 assert.equal(begun.status,200);
 const secret=decodeFixtureBase32(new URL(begun.data.uri).searchParams.get('secret'));
 const enrollment=await call('POST','/auth/mfa/confirm',{factorId:begun.data.factorId,code:totpAtCounter(secret,counterAt(Math.floor(Date.now()/1000)))},token);
 assert.equal(enrollment.status,200);
 const old=enrollment.data.recoveryCodes;
 const loginWith=async code=>{
  const challenge=(await login()).data.challenge;
  return call('POST','/auth/mfa/login',{challenge,code});
 };
 const a=(await loginWith(old[0])).data.accessToken;
 const b=(await loginWith(old[1])).data.accessToken;
 assert.ok(a&&b);
 assert.equal((await call('POST','/auth/mfa/disable',{password:'incorrect-password',code:old[2]},a)).status,401);
 const pending=await call('POST','/auth/mfa/replacement/begin',{password,code:old[2]},a);
 assert.equal(pending.status,200);
 assert.equal((await call('GET','/auth/mfa/status',null,a)).data.enabled,true);
 // Old credentials are still usable for a challenge already issued while replacement is pending.
 const challenge=(await login()).data.challenge;
 assert.ok(challenge);
 const replacementSecret=decodeFixtureBase32(new URL(pending.data.uri).searchParams.get('secret'));
 const newCode=totpAtCounter(replacementSecret,counterAt(Math.floor(Date.now()/1000)));
 assert.equal((await call('POST','/auth/mfa/replacement/confirm',{factorId:pending.data.factorId,code:newCode},b)).status,401);
 const replacement=await call('POST','/auth/mfa/replacement/confirm',{factorId:pending.data.factorId,code:newCode},a);
 assert.equal(replacement.status,200);assert.equal(replacement.data.recoveryCodes.length,10);
 for(const session of [a,b])assert.equal((await call('GET','/profiles',null,session)).status,401);
 assert.equal((await call('POST','/auth/mfa/login',{challenge,code:old[3]})).status,401);
 const afterReplace=await login();
 assert.equal(afterReplace.data.mfaRequired,true);
 assert.equal((await call('POST','/auth/mfa/login',{challenge:afterReplace.data.challenge,code:old[3]})).status,401);
 const fresh=await call('POST','/auth/mfa/login',{challenge:afterReplace.data.challenge,code:replacement.data.recoveryCodes[0]});
 assert.equal(fresh.status,200);
 assert.equal((await call('POST','/auth/mfa/disable',{password,code:replacement.data.recoveryCodes[1]},fresh.data.accessToken)).status,204);
 assert.equal((await call('GET','/profiles',null,fresh.data.accessToken)).status,401);
 // Six password logins exceed the normal five-attempt window. Verify the
 // limiter, then simulate expiry solely in the disposable database.
 assert.equal((await login()).status,429);
 const pool=new Pool({connectionString:process.env.DATABASE_URL});
 try{
  await pool.query("UPDATE login_limits SET window_start=now()-interval '16 minutes' WHERE email_key=$1",[createHash('sha256').update(email).digest('hex')]);
 }finally{await pool.end();}
 const final=await login();assert.equal(final.status,200);assert.ok(final.data.accessToken);assert.equal(final.data.mfaRequired,undefined);
 assert.equal((await call('GET','/auth/mfa/status',null,final.data.accessToken)).data.enabled,false);
});
