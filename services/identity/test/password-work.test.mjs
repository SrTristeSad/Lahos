import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PasswordWork} from '../dist/password-work.js';
test('shared native password work rejects overload and releases slots on success and failure',async()=>{
 const budget=new PasswordWork();
 let release;
 const wait=new Promise(resolve=>{release=resolve;});
 const first=budget.run(async()=>{await wait;return 'first';});
 const second=budget.run(async()=>{await wait;throw new Error('fixture failure');});
 const failure=assert.rejects(second,{message:'fixture failure'});
 let entered=false;
 try{
  await assert.rejects(budget.run(async()=>{entered=true;}),error=>error.getStatus()===429);
  assert.equal(entered,false);
 }finally{release();}
 assert.equal(await first,'first');
 await failure;
 assert.equal(await budget.run(async()=>42),42);
 await assert.rejects(budget.run(()=>{throw new Error('synchronous failure');}));
 assert.equal(await budget.run(async()=>true),true);
});
