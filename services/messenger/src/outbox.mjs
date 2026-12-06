const hex=/^[0-9a-f]{64}$/;
export function startOutbox({pool,notificationsUrl,ingestKey}){
 const upstream=new URL(notificationsUrl);
 if(!['http:','https:'].includes(upstream.protocol)||upstream.username||upstream.password||upstream.pathname!=='/'||upstream.search||upstream.hash||!hex.test(ingestKey??''))throw new Error('Invalid Notifications configuration');
 let stopping=false,timer,active;
 async function deliver(){
  const c=await pool.connect();
  try{
   await c.query('BEGIN');
   const {rows}=await c.query('SELECT * FROM notification_outbox WHERE next_attempt_at<=now() ORDER BY next_attempt_at,created_at,id LIMIT 1 FOR UPDATE SKIP LOCKED');
   const row=rows[0];
   if(row){
    let delivered=false;
    try{
     const response=await fetch(new URL('/internal/v1/events/direct-message',upstream),{method:'POST',headers:{'content-type':'application/json','x-service-key':ingestKey},body:JSON.stringify({eventId:row.id,recipientProfileId:row.recipient_profile_id,chatId:row.chat_id}),redirect:'error',signal:AbortSignal.timeout(4000)});
     delivered=response.status===204;await response.body?.cancel();
    }catch{}
    if(delivered)await c.query('DELETE FROM notification_outbox WHERE id=$1',[row.id]);
    else await c.query("UPDATE notification_outbox SET attempts=LEAST(attempts+1,20),next_attempt_at=now()+make_interval(secs=>LEAST(300,2^LEAST(attempts,8))::double precision) WHERE id=$1",[row.id]);
   }
   await c.query('COMMIT');
   return !!row;
  }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
 }
 function tick(){
  if(stopping)return;
  active=deliver().then(found=>found?100:1000,()=>2000).then(delay=>{if(!stopping)timer=setTimeout(tick,delay);});
 }
 tick();
 return async()=>{stopping=true;clearTimeout(timer);await active;};
}
