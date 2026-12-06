import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {spawn,execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID} from 'node:crypto';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {createGateway} from '../../gateway/src/gateway.mjs';
const run=promisify(execFile);
const identity='http://127.0.0.1:4193',media='http://127.0.0.1:4198',children=[];
let root,gateway,base,env;
async function start(args,extra,health){
 const c=spawn(process.execPath,args,{env:{...process.env,...extra},stdio:'inherit'});children.push(c);
 for(let i=0;i<100;i++){if(c.exitCode!==null)throw new Error('Service exited');try{if((await fetch(health)).ok)return;}catch{}await new Promise(r=>setTimeout(r,200));}
 throw new Error('Startup timeout');
}
before(async()=>{
 root=await mkdtemp(join(tmpdir(),'lahos-media-'));
 env={...process.env,DATABASE_URL:process.env.MEDIA_DATABASE_URL,MEDIA_ROOT:root,PORT:'4198',HOST:'127.0.0.1',IDENTITY_URL:identity,IDENTITY_MEDIA_KEY:'f'.repeat(64),NODE_ENV:'test',ALLOW_UNVERIFIED_DEV:'true'};
 await start(['../identity/dist/main.js'],{PORT:'4193',HOST:'127.0.0.1',SUBJECT_KEY:'b'.repeat(64),SERVICE_KEY_MEDIA:'f'.repeat(64)},identity+'/v1/health');
 await start(['src/main.mjs'],env,media+'/health');
 gateway=createGateway({identityUrl:identity,mediaUrl:media});gateway.listen(0,'127.0.0.1');await once(gateway,'listening');base='http://127.0.0.1:'+gateway.address().port;
});
after(async()=>{
 if(gateway)await new Promise(r=>gateway.close(r));
 await Promise.all(children.map(c=>c.exitCode!==null?Promise.resolve():new Promise(r=>{c.once('exit',r);c.kill();})));
 if(root)await rm(root,{recursive:true,force:true});
});
async function account(){
 const email=randomUUID()+'@example.test',password='test-password-12345';
 const reg=await fetch(identity+'/v1/auth/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password,displayName:'Test'})});
 assert.equal(reg.status,201);const {profileId}=await reg.json();
 const login=await fetch(identity+'/v1/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password})});
 assert.equal(login.status,200);return {id:profileId,token:(await login.json()).accessToken};
}
const auth=u=>({authorization:'Bearer '+u.token,'x-profile-id':u.id});
const upload=(u,kind,body)=>fetch(base+'/v1/media/assets',{method:'POST',headers:{...auth(u),'content-type':'application/octet-stream','x-media-kind':kind},body});
const get=(u,id,suffix='')=>fetch(base+'/v1/media/assets/'+id+suffix,{headers:auth(u)});
const worker=()=>run(process.execPath,['src/worker.mjs','--once'],{env,timeout:200000});
test('private image, video and short processing through Gateway',async()=>{
 const a=await account(),b=await account();
 const image=join(root,'fixture.png'),video=join(root,'fixture.mp4'),landscape=join(root,'landscape.mp4');
 await run('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=c=blue:s=64x96','-frames:v','1','-threads','1',image]);
 for(const [file,size] of [[video,'64x96'],[landscape,'96x64']])await run('ffmpeg',['-v','error','-y','-f','lavfi','-i','color=c=red:s='+size+':r=10','-t','1','-c:v','libx264','-threads','1','-pix_fmt','yuv420p',file]);
 const img=await readFile(image);
 assert.equal((await upload(a,'photo',Buffer.from('not media'))).status,415);
 const response=await upload(a,'photo',img);assert.equal(response.status,202);const asset=await response.json();assert.equal(asset.state,'queued');
 assert.equal((await get(b,asset.id)).status,404);assert.equal((await get(a,asset.id,'/file')).status,404);
 await worker();
 const ready=await (await get(a,asset.id)).json();assert.equal(ready.state,'ready');assert.ok(ready.width>0);
 const file=await get(a,asset.id,'/file');assert.equal(file.status,200);assert.match(file.headers.get('content-type'),/image\/jpeg/);assert.ok((await file.arrayBuffer()).byteLength>0);
 const v=await upload(a,'short',await readFile(video));assert.equal(v.status,202);const short=await v.json();await worker();
 const sv=await (await get(a,short.id)).json();assert.equal(sv.state,'ready');assert.ok(sv.height>sv.width);
 const thumb=await get(a,short.id,'/thumbnail');assert.equal(thumb.status,200);await thumb.arrayBuffer();
 const bad=await upload(a,'short',await readFile(landscape));assert.equal(bad.status,202);const badId=(await bad.json()).id;await worker();
 assert.equal((await (await get(a,badId)).json()).state,'failed');
 assert.equal((await get(a,badId,'/file')).status,404);
 const corrupt=await upload(a,'photo',Buffer.from([255,216,255,0,0]));assert.equal(corrupt.status,202);const corruptId=(await corrupt.json()).id;await worker();
 assert.equal((await (await get(a,corruptId)).json()).state,'failed');
});
