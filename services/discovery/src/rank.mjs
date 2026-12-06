const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const count=v=>Number.isSafeInteger(v)&&v>=0?v:0;
export function normalizeShort(row){
 if(!row||!UUID.test(row.id??'')||!UUID.test(row.channelId??'')||row.channel?.id!==row.channelId||row.kind!=='short'||row.section!=='shorts'||row.state!=='published'||row.hasMedia!==true||typeof row.channel.name!=='string'||typeof row.title!=='string'||typeof row.text!=='string'||typeof row.subscribed!=='boolean'||!Number.isFinite(Date.parse(row.publishedAt)))return null;
 const path='/v1/channels/'+row.channelId+'/entries/'+row.id;
 return {id:row.id,channelId:row.channelId,channel:{id:row.channelId,name:row.channel.name},kind:'short',title:row.title,text:row.text,publishedAt:row.publishedAt,likes:count(row.likes),comments:count(row.comments),liked:row.liked===true,subscribed:row.subscribed,mediaPath:path+'/media/file',thumbnailPath:path+'/media/thumbnail'};
}
export function score(row,now){
 const hours=Math.max(0,(now-Date.parse(row.publishedAt))/3600000);
 // Bounded engagement and time decay; no individual behavior tracking.
 return (1+Math.log1p(Math.min(row.likes,100000))+1.5*Math.log1p(Math.min(row.comments,100000)))/(1+hours/48);
}
export function rankShorts(input,now=Date.now()){
 const unique=new Map();
 for(const raw of input){const row=normalizeShort(raw);if(row&&!unique.has(row.id))unique.set(row.id,row);}
 const remaining=[...unique.values()].map(row=>({row,score:score(row,now)}));
 const result=[],perChannel=new Map();
 while(remaining.length&&result.length<20){
  remaining.sort((a,b)=>{
   const adjusted=x=>x.score/(1+0.8*(perChannel.get(x.row.channelId)??0));
   return adjusted(b)-adjusted(a)||Date.parse(b.row.publishedAt)-Date.parse(a.row.publishedAt)||a.row.id.localeCompare(b.row.id);
  });
  const {row}=remaining.shift();
  perChannel.set(row.channelId,(perChannel.get(row.channelId)??0)+1);
  result.push(row);
 }
 return result;
}
export function suggestCreators(ranked){
 const unique=new Map();
 for(const row of ranked){
  if(row.subscribed||unique.has(row.channelId))continue;
  unique.set(row.channelId,{id:row.channelId,name:row.channel.name,kind:'shorts',sampleEntryId:row.id});
 }
 return [...unique.values()].slice(0,10);
}
