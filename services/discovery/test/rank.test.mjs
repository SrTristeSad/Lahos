import {test} from 'node:test';
import assert from 'node:assert/strict';
import {rankShorts,suggestCreators} from '../src/rank.mjs';
const now=Date.parse('2026-01-02T00:00:00Z');
const c1='10000000-0000-4000-8000-000000000001',c2='10000000-0000-4000-8000-000000000002';
const fixture=(n,channel,likes=5,subscribed=false)=>({id:'20000000-0000-4000-8000-'+String(n).padStart(12,'0'),channelId:channel,channel:{id:channel,name:'Synthetic'},kind:'short',section:'shorts',state:'published',hasMedia:true,title:'Test',text:'',publishedAt:new Date(now).toISOString(),likes,comments:0,subscribed,owner_subject:'secret',assetId:'private'});
test('ranking prefers recent engagement, diversifies and sanitizes',()=>{
 const a=fixture(1,c1,20),b=fixture(2,c1,19),c=fixture(3,c2,15);
 const ranked=rankShorts([b,c,a,a,{...fixture(4,c2),state:'draft'}],now);
 assert.deepEqual(ranked.map(x=>x.id),[a.id,c.id,b.id]);
 assert.ok(ranked.every(x=>!('owner_subject' in x)&&!('assetId' in x)));
 assert.equal(ranked[0].mediaPath,'/v1/channels/'+c1+'/entries/'+a.id+'/media/file');
 assert.deepEqual(suggestCreators(rankShorts([{...a,subscribed:true},c],now)).map(x=>x.id),[c2]);
});
test('freshness penalizes stale items',()=>{
 const old={...fixture(1,c1,100),publishedAt:'2025-10-01T00:00:00Z'},fresh=fixture(2,c2,2);
 assert.equal(rankShorts([old,fresh],now)[0].id,fresh.id);
});
