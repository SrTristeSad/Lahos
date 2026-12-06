import {test} from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {Pool} from 'pg';
import {fileURLToPath} from 'node:url';
import {bootstrapOwner} from '../src/security.mjs';
import {createAdmin} from '../src/app.mjs';
import {sanitizeSnapshot} from '../src/infrastructure.mjs';
import {createGateway} from '../../gateway/src/gateway.mjs';
test('separate admin auth, roles, audit and revocation',async()=>{
 const pool=new Pool({connectionString:process.env.ADMIN_DATABASE_URL});
 const owner=await bootstrapOwner(pool,'owner','test-owner-password-123');
 await assert.rejects(bootstrapOwner(pool,'another','test-owner-password-123'),e=>e.status===409);
 const identity='http://127.0.0.1:4201',trust='http://127.0.0.1:4202',socialUrl='http://127.0.0.1:4203',key='d'.repeat(64);
 const child=spawn(process.execPath,['../identity/dist/main.js'],{env:{...process.env,HOST:'127.0.0.1',PORT:'4201',SERVICE_KEY_ADMIN:key,SUBJECT_KEY:'b'.repeat(64),SERVICE_KEY_MESSENGER:'c'.repeat(64),SERVICE_KEY_TRUST:'a'.repeat(64),SERVICE_KEY_SOCIAL:'f'.repeat(64)},stdio:'inherit'});
 const children=[child];
 const app=await createAdmin({pool,infrastructureReader:async()=>sanitizeSnapshot({format:1,collectedAt:new Date().toISOString(),host:{cpuPercent:12},services:{},queues:{},password:'synthetic private field'}),webRoot:fileURLToPath(new URL('../web/dist/',import.meta.url)),identityUrl:identity,identityKey:key,trustUrl:trust,reportKey:'9'.repeat(64),moderation:{social:{url:socialUrl,key:'6'.repeat(64)}}}),server=app.listen(0,'127.0.0.1');await once(server,'listening');
 const base='http://127.0.0.1:'+server.address().port;
 const gateway=createGateway({identityUrl:identity,socialUrl});gateway.listen(0,'127.0.0.1');await once(gateway,'listening');
 async function call(method,path,body,token){
  const response=await fetch(base+'/admin/v1'+path,{method,headers:{...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});
  return {status:response.status,data:response.status===204?null:await response.json()};
 }
 try{
  const page=await fetch(base+'/');assert.equal(page.status,200);
  assert.match(page.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.equal(page.headers.get('cache-control'),'no-store');
  const html=await page.text();assert.match(html,/Lahos Admin/);
  const asset=html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];assert.ok(asset);
  assert.equal((await fetch(base+asset)).status,200);
  assert.equal((await fetch(base+'/admin/v1/unknown')).status,404);
  let healthy=false;
  for(let i=0;i<100;i++){if(child.exitCode!==null)throw new Error('Identity exited');try{if((await fetch(identity+'/v1/health')).ok){healthy=true;break;}}catch{}await new Promise(r=>setTimeout(r,150));}
  assert.ok(healthy);
  async function start(file,env,health){
   const c=spawn(process.execPath,[file],{env:{...process.env,...env},stdio:'inherit'});children.push(c);
   for(let i=0;i<100;i++){if(c.exitCode!==null)throw new Error('Service exited');try{if((await fetch(health)).ok)return;}catch{}await new Promise(r=>setTimeout(r,150));}
   throw new Error('Startup timeout');
  }
  await start('../trust/src/main.mjs',{PORT:'4202',HOST:'127.0.0.1',DATABASE_URL:process.env.TRUST_DATABASE_URL,IDENTITY_URL:identity,IDENTITY_TRUST_KEY:'a'.repeat(64),CALLER_KEY_SOCIAL:'8'.repeat(64),ADMIN_REPORTS_KEY:'9'.repeat(64)},trust+'/health');
  await start('../social/src/main.mjs',{PORT:'4203',HOST:'127.0.0.1',DATABASE_URL:process.env.SOCIAL_DATABASE_URL,IDENTITY_URL:identity,TRUST_URL:trust,IDENTITY_SOCIAL_KEY:'f'.repeat(64),TRUST_SOCIAL_KEY:'8'.repeat(64),ADMIN_MODERATION_KEY:'6'.repeat(64),NODE_ENV:'test',ALLOW_UNVERIFIED_DEV:'true'},socialUrl+'/health');
  assert.equal((await call('GET','/me',null,'a'.repeat(64))).status,401);
  assert.equal((await fetch('http://127.0.0.1:'+gateway.address().port+'/admin/v1/me')).status,404);
  assert.equal((await call('POST','/auth/login',{username:'owner',password:'incorrect-password-123'})).status,401);
  const login=await call('POST','/auth/login',{username:'owner',password:'test-owner-password-123'});
  assert.equal(login.status,200);const token=login.data.accessToken;assert.match(token,/^admin_[a-f0-9]{64}$/);assert.equal(login.data.expiresIn,7200);
  assert.equal((await call('GET','/me',null,token)).data.id,owner.id);
  assert.equal((await call('POST','/administrators',{username:'second-owner',password:'test-admin-password-123',role:'owner'},token)).status,400);
  const mod=await call('POST','/administrators',{username:'mod',password:'test-admin-password-123',role:'moderator'},token);
  const aud=await call('POST','/administrators',{username:'audit',password:'test-admin-password-123',role:'auditor'},token);
  assert.equal(mod.status,201);assert.equal(aud.status,201);assert.ok(!('password_hash' in mod.data));
  const mt=(await call('POST','/auth/login',{username:'mod',password:'test-admin-password-123'})).data.accessToken;
  const at=(await call('POST','/auth/login',{username:'audit',password:'test-admin-password-123'})).data.accessToken;
  assert.equal((await call('GET','/infrastructure',null,null)).status,401);
  assert.equal((await call('GET','/infrastructure',null,mt)).status,403);
  const infra=await call('GET','/infrastructure',null,token);assert.equal(infra.status,200);assert.equal(infra.data.host.cpuPercent,12);assert.ok(!('password' in infra.data));
  assert.equal((await call('GET','/infrastructure',null,at)).status,200);
  assert.equal((await call('POST','/infrastructure',{},token)).status,404);
  assert.equal((await fetch('http://127.0.0.1:'+gateway.address().port+'/admin/v1/infrastructure')).status,404);
  assert.equal((await call('GET','/administrators',null,mt)).status,403);
  assert.equal((await call('GET','/audit',null,mt)).status,403);
  assert.equal((await call('GET','/audit',null,at)).status,200);
  const reporterEmail=randomUUID()+'@example.test',reportedEmail=randomUUID()+'@example.test',reportPassword='test-report-password-123';
  async function api(base,method,path,body,token,profile){
   const r=await fetch(base+path,{method,headers:{...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{}),...(profile?{'x-profile-id':profile}:{})},body:body?JSON.stringify(body):undefined});
   return {status:r.status,data:r.status===204||r.status===202?null:await r.json()};
  }
  async function makeUser(email){
   const reg=await api(identity,'POST','/v1/auth/register',{email,password:reportPassword,displayName:'Synthetic'});assert.equal(reg.status,201);
   const log=await api(identity,'POST','/v1/auth/login',{email,password:reportPassword});assert.equal(log.status,200);return {id:reg.data.profileId,token:log.data.accessToken};
  }
  const reporter=await makeUser(reporterEmail),reported=await makeUser(reportedEmail);
  const aliasReport=await api(identity,'POST','/v1/profiles',{displayName:'Report alias'},reporter.token);assert.equal(aliasReport.status,201);
  const publicBase='http://127.0.0.1:'+gateway.address().port;
  const post=await api(publicBase,'POST','/v1/social/posts',{text:'Synthetic reported text'},reported.token,reported.id);assert.equal(post.status,201);
  const path='/v1/social/posts/'+post.data.id+'/report';
  assert.equal((await api(publicBase,'POST',path,{category:'spam'},reporter.token,reporter.id)).status,202);
  assert.equal((await api(publicBase,'POST',path,{category:'other'},reporter.token,aliasReport.data.id)).status,202);
  assert.equal((await api(publicBase,'POST','/v1/social/posts/'+randomUUID()+'/report',{category:'spam'},reporter.token,reporter.id)).status,404);
  assert.equal((await call('GET','/reports',null,at)).status,403);
  const queue=await call('GET','/reports',null,mt);assert.equal(queue.status,200);
  const records=queue.data.items.filter(x=>x.targetId===post.data.id);assert.equal(records.length,1);
  const report=records[0];assert.equal(report.evidenceText,'Synthetic reported text');assert.ok(!('reporter_subject' in report)&&!('reporterProfileId' in report));
  const review='/reports/'+report.id+'/decision',decision={decision:'escalated',note:'Synthetic review decision'};
  assert.equal((await call('POST',review,decision,at)).status,403);
  assert.equal((await call('POST',review,decision,mt)).status,200);
  assert.equal((await call('POST',review,decision,mt)).status,200);
  assert.equal((await call('POST',review,{decision:'dismissed',note:'Conflicting decision'},mt)).status,409);
  const auditReports=await call('GET','/reports?state=escalated',null,at);assert.equal(auditReports.status,200);assert.ok(auditReports.data.items.some(x=>x.id===report.id&&!('evidenceText' in x)));
  assert.equal((await api(publicBase,'GET','/v1/social/posts/'+post.data.id,null,reported.token,reported.id)).status,200);
  const removal={operationId:randomUUID(),reportId:report.id,reason:'Synthetic removal decision'};
  assert.equal((await call('POST','/removals',removal,mt)).status,403);
  assert.equal((await call('POST','/removals',removal,at)).status,403);
  const removed=await call('POST','/removals',removal,token);
  assert.equal(removed.status,200);assert.equal(removed.data.state,'applied');
  assert.equal((await call('POST','/removals',removal,token)).status,200);
  assert.equal((await call('POST','/removals',{...removal,reason:'Changed removal decision'},token)).status,409);
  assert.equal((await api(publicBase,'GET','/v1/social/posts/'+post.data.id,null,reported.token,reported.id)).status,404);
  const historyRemoval=await call('GET','/removals',null,at);
  assert.equal(historyRemoval.status,200);assert.equal(historyRemoval.data.items[0].reportId,report.id);
  const preserved=await call('GET','/reports?state=escalated',null,token);
  assert.equal(preserved.data.items.find(x=>x.id===report.id).evidenceText,'Synthetic reported text');
  assert.equal((await api(publicBase,'POST','/internal/v1/content-removals',{},reported.token,reported.id)).status,404);
  assert.equal((await api(socialUrl,'POST','/internal/v1/content-removals',{},reported.token,reported.id)).status,401);
  assert.equal((await call('PUT','/administrators/'+owner.id+'/disable',null,token)).status,400);
  assert.equal((await call('PUT','/administrators/'+mod.data.id+'/disable',null,token)).status,204);
  assert.equal((await call('GET','/me',null,mt)).status,401);
  assert.equal((await call('POST','/auth/login',{username:'mod',password:'test-admin-password-123'})).status,401);
  const logs=await call('GET','/audit',null,at);
  assert.ok(logs.data.items.some(x=>x.action==='administrator.disable'&&x.targetId===mod.data.id));
  assert.ok(logs.data.items.some(x=>x.action==='bootstrap'));
  assert.equal((await call('POST','/auth/logout',null,at)).status,204);
  assert.equal((await call('GET','/me',null,at)).status,401);
  const email=randomUUID()+'@example.test',password='test-social-password-123';
  async function social(method,path,body,token){
   const response=await fetch(identity+path,{method,headers:{...(body?{'content-type':'application/json'}:{}),...(token?{authorization:'Bearer '+token}:{})},body:body?JSON.stringify(body):undefined});
   return {status:response.status,data:response.status===204?null:await response.json()};
  }
  const registered=await social('POST','/v1/auth/register',{email,password,displayName:'Synthetic'});assert.equal(registered.status,201);
  const pub=registered.data.profileId;
  const login1=await social('POST','/v1/auth/login',{email,password});assert.equal(login1.status,200);const old=login1.data.accessToken;
  const alias=await social('POST','/v1/profiles',{displayName:'Alias'},old);assert.equal(alias.status,201);
  const login2=await social('POST','/v1/auth/login',{email,password});assert.equal(login2.status,200);
  const lookup=await call('GET','/profiles/'+alias.data.id,null,token);
  assert.equal(lookup.status,200);assert.deepEqual(Object.keys(lookup.data).sort(),['ageVerified','deleted','displayName','profileId','suspended'].sort());
  assert.equal(lookup.data.displayName,'Alias');assert.equal(lookup.data.suspended,false);
  assert.equal((await call('GET','/profiles/'+pub,null,null)).status,401);
  assert.equal((await call('GET','/profiles/'+pub,null,mt)).status,401);
  assert.equal((await call('GET','/profiles/'+randomUUID(),null,token)).status,404);
  const denied=await fetch(identity+'/internal/v1/admin-profile',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({profileId:pub})});assert.equal(denied.status,401);
  assert.equal((await fetch(publicBase+'/admin/v1/profiles/'+pub)).status,404);
  const op={operationId:randomUUID(),targetProfileId:alias.data.id,action:'suspend',reason:'Synthetic moderation test'};
  assert.equal((await call('POST','/penalties',op,mt)).status,401);
  const auditorLogin=await call('POST','/auth/login',{username:'audit',password:'test-admin-password-123'});assert.equal(auditorLogin.status,200);
  assert.equal((await call('POST','/penalties',op,auditorLogin.data.accessToken)).status,403);
  const suspend=await call('POST','/penalties',op,token);assert.equal(suspend.status,200);assert.equal(suspend.data.state,'applied');
  assert.equal((await call('GET','/profiles/'+pub,null,token)).data.suspended,true);
  assert.equal((await call('GET','/profiles/'+pub,null,auditorLogin.data.accessToken)).status,403);
  assert.equal((await social('GET','/v1/profiles',null,old)).status,401);
  assert.equal((await social('GET','/v1/profiles',null,login2.data.accessToken)).status,401);
  assert.equal((await social('POST','/v1/auth/login',{email,password})).status,401);
  const target=await fetch(identity+'/internal/v1/messenger-target',{method:'POST',headers:{'content-type':'application/json','x-service-key':'c'.repeat(64)},body:JSON.stringify({profileId:pub})});assert.equal(target.status,404);
  const untrusted=await fetch(identity+'/internal/v1/account-penalty',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({operationId:randomUUID(),profileId:pub,administratorId:owner.id,action:'reinstate',reason:'Unauthorized test'})});assert.equal(untrusted.status,401);
  const restore=await call('POST','/penalties',{operationId:randomUUID(),targetProfileId:pub,action:'reinstate',reason:'Synthetic appeal accepted'},token);assert.equal(restore.status,200);assert.equal(restore.data.resultSuspended,false);
  assert.equal((await call('POST','/penalties',op,token)).status,200);
  assert.equal((await call('POST','/penalties',{...op,reason:'Changed reason test'},token)).status,409);
  const newLogin=await social('POST','/v1/auth/login',{email,password});assert.equal(newLogin.status,200);
  assert.equal((await social('GET','/v1/profiles',null,old)).status,401);
  const history=await call('GET','/penalties',null,auditorLogin.data.accessToken);assert.equal(history.status,200);assert.equal(history.data.items.length,2);assert.ok(history.data.items.every(x=>!('accountId' in x)));
  for(let i=0;i<3;i++)assert.equal((await call('POST','/auth/login',{username:'owner',password:'incorrect-password-123'})).status,401);
  assert.equal((await call('POST','/auth/login',{username:'owner',password:'test-owner-password-123'})).status,429);
 }finally{
  await Promise.all([server,gateway].map(s=>new Promise(r=>s.close(r))));await pool.end();
  await Promise.all(children.map(c=>c.exitCode!==null?Promise.resolve():new Promise(r=>{c.once('exit',r);c.kill();})));
 }
});
