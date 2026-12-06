import {randomUUID,timingSafeEqual} from 'node:crypto';

export function installDirect(app,{pool,actor,blocked,targetActive,id,field,ApiError,events,notificationAccessKey}){
 const base='/v1/messenger/direct';
 const peer=(chat,profile)=>chat.profile_a===profile?chat.profile_b:chat.profile_a;
 const chatDto=(chat,profile)=>({id:chat.id,peerProfileId:peer(chat,profile),createdAt:chat.created_at});
 const messageDto=m=>({id:m.seq,chatId:m.chat_id,profileId:m.sender_profile_id,text:m.body,createdAt:m.created_at});
 const seq=v=>{
  if(typeof v!=='string'||!/^[0-9]{1,19}$/.test(v)||BigInt(v)>9223372036854775807n)throw new ApiError(400,'Invalid message cursor');
  return v;
 };
 async function permitted(a,other){
  await targetActive(a,other);
  if(await blocked(a,other))throw new ApiError(404,'Conversation unavailable');
 }
 async function access(a,chatId){
  const {rows}=await pool.query('SELECT * FROM direct_chats WHERE id=$1 AND (profile_a=$2 OR profile_b=$2)',[id(chatId),a.profileId]);
  if(!rows[0])throw new ApiError(404,'Conversation unavailable');
  await permitted(a,peer(rows[0],a.profileId));
  return rows[0];
 }
 app.post('/internal/v1/notification-access',async(req,res)=>{
  const key=req.get('x-service-key');
  if(!/^[a-f0-9]{64}$/.test(notificationAccessKey??'')||!/^[a-f0-9]{64}$/.test(key??'')||!timingSafeEqual(Buffer.from(key),Buffer.from(notificationAccessKey)))throw new ApiError(401,'Unauthorized service');
  const a=await actor(req);
  try{await access(a,field(req.body,'chatId',36));res.json({allowed:true});}
  catch(e){if(e instanceof ApiError&&e.status===404)return res.json({allowed:false});throw e;}
 });
 events.authorize=async(auth,profileId)=>actor({get:k=>k==='authorization'?auth:k==='x-profile-id'?profileId:undefined});
 events.access=async(a,chatId)=>access(a,chatId);
 app.post(base,async(req,res)=>{
  const a=await actor(req),other=id(field(req.body,'targetProfileId',36));
  if(other===a.profileId)throw new ApiError(400,'Invalid recipient');
  await permitted(a,other);
  const {rows}=await pool.query('INSERT INTO direct_chats(id,profile_a,profile_b) VALUES($1,LEAST($2::uuid,$3::uuid),GREATEST($2::uuid,$3::uuid)) ON CONFLICT(profile_a,profile_b) DO UPDATE SET profile_a=excluded.profile_a RETURNING *',[randomUUID(),a.profileId,other]);
  res.status(201).json(chatDto(rows[0],a.profileId));
 });
 app.get(base,async(req,res)=>{
  const a=await actor(req),cursor=req.query.cursor===undefined?null:id(req.query.cursor);
  const {rows}=await pool.query(`SELECT c.*, (SELECT count(*)::int FROM direct_messages m WHERE m.chat_id=c.id AND m.sender_profile_id<>$1 AND m.seq>coalesce((SELECT last_seq FROM direct_reads d WHERE d.chat_id=c.id AND d.profile_id=$1),0)) AS unread
   FROM direct_chats c WHERE (c.profile_a=$1 OR c.profile_b=$1) AND ($2::uuid IS NULL OR (c.created_at,c.id)<(SELECT created_at,id FROM direct_chats WHERE id=$2 AND (profile_a=$1 OR profile_b=$1))) ORDER BY c.created_at DESC,c.id DESC LIMIT 20`,[a.profileId,cursor]);
  const visible=await Promise.all(rows.map(async c=>{try{await permitted(a,peer(c,a.profileId));return true;}catch(e){if(e instanceof ApiError&&e.status===404)return false;throw e;}}));
  res.json({items:rows.filter((_,i)=>visible[i]).map(c=>({...chatDto(c,a.profileId),unread:c.unread})),nextCursor:rows.length===20?rows.at(-1).id:null});
 });
 app.get(base+'/:chatId/messages',async(req,res)=>{
  const a=await actor(req),chat=await access(a,req.params.chatId);
  const cursor=req.query.cursor===undefined?null:seq(req.query.cursor);
  const {rows}=await pool.query('SELECT * FROM direct_messages WHERE chat_id=$1 AND ($2::bigint IS NULL OR seq<$2) ORDER BY seq DESC LIMIT 30',[chat.id,cursor]);
  res.json({items:rows.map(messageDto),nextCursor:rows.length===30?rows.at(-1).seq:null});
 });
 app.post(base+'/:chatId/messages',async(req,res)=>{
  const a=await actor(req),chat=await access(a,req.params.chatId),body=field(req.body,'text',4000),c=await pool.connect();
  let row;
  try{
   await c.query('BEGIN');
   await c.query('SELECT id FROM direct_chats WHERE id=$1 FOR UPDATE',[chat.id]);
   const {rows}=await c.query('INSERT INTO direct_messages(chat_id,sender_profile_id,body) VALUES($1,$2,$3) RETURNING *',[chat.id,a.profileId,body]);
   row=rows[0];
   await c.query('INSERT INTO notification_outbox(id,recipient_profile_id,chat_id) VALUES($1,$2,$3)',[randomUUID(),peer(chat,a.profileId),chat.id]);
   await c.query('COMMIT');
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
  res.status(201).json(messageDto(row));
  events.publish?.(chat.id,[chat.profile_a,chat.profile_b]);
 });
 app.put(base+'/:chatId/read',async(req,res)=>{
  const a=await actor(req),chat=await access(a,req.params.chatId);
  const last=seq(field(req.body,'messageId',19));
  const {rowCount}=await pool.query('INSERT INTO direct_reads(chat_id,profile_id,last_seq) SELECT $1,$2,seq FROM direct_messages WHERE chat_id=$1 AND seq=$3 ON CONFLICT(chat_id,profile_id) DO UPDATE SET last_seq=GREATEST(direct_reads.last_seq,excluded.last_seq)',[chat.id,a.profileId,last]);
  if(!rowCount)throw new ApiError(404,'Message unavailable');
  res.sendStatus(204);
 });
}
