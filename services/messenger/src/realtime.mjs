import {WebSocketServer,WebSocket} from 'ws';

export function attachRealtime(server,events){
 const wss=new WebSocketServer({noServer:true,maxPayload:2048,perMessageDeflate:false});
 const states=new Map();
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
 const send=(ws,data)=>{
  if(ws.readyState!==WebSocket.OPEN)return;
  if(ws.bufferedAmount>65536){ws.terminate();return;}
  ws.send(JSON.stringify(data));
 };
 server.on('upgrade',(req,socket,head)=>{
  if(req.url!=='/v1/messenger/realtime'||wss.clients.size>=500){socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');return;}
  wss.handleUpgrade(req,socket,head,ws=>wss.emit('connection',ws));
 });
 wss.on('connection',ws=>{
  const state={ready:false,busy:false,alive:true,auth:null,profileId:null,groups:new Set(),lastCommand:0};
  states.set(ws,state);
  const deadline=setTimeout(()=>{if(!state.ready)ws.close(1008,'Authentication required');},5000);
  ws.on('error',()=>ws.terminate());
  ws.on('close',()=>{clearTimeout(deadline);states.delete(ws);});
  ws.on('pong',()=>{state.alive=true;});
  ws.on('message',async(raw,binary)=>{
   if(state.busy||binary){ws.close(1008,'Unexpected message');return;}
   state.busy=true;
   try{
    const data=JSON.parse(raw.toString());
    if(state.ready){
     if(!['group.subscribe','group.unsubscribe'].includes(data.type)||typeof data.groupId!=='string'||!uuid.test(data.groupId))throw new Error('Invalid command');
     const groupId=data.groupId.toLowerCase();
     if(Date.now()-state.lastCommand<150){send(ws,{type:'error',code:'slow_down'});return;}
     state.lastCommand=Date.now();
     if(data.type==='group.unsubscribe'){
      state.groups.delete(groupId);send(ws,{type:'group.unsubscribed',groupId});return;
     }
     if(state.groups.size>=20&&!state.groups.has(groupId)){send(ws,{type:'error',code:'subscription_limit'});return;}
     try{
      const a=await events.authorize(state.auth,state.profileId);
      await events.groupAccess(a,groupId);
      if(ws.readyState!==WebSocket.OPEN)return;
      state.groups.add(groupId);send(ws,{type:'group.subscribed',groupId});
     }catch{send(ws,{type:'error',code:'group_unavailable'});}
     return;
    }
    if(data.type!=='auth'||typeof data.token!=='string'||!/^[a-f0-9]{64}$/.test(data.token)||typeof data.profileId!=='string')throw new Error('Invalid auth');
    const auth='Bearer '+data.token;
    const a=await events.authorize(auth,data.profileId);
    if(ws.readyState!==WebSocket.OPEN)return;
    state.auth=auth;state.profileId=a.profileId;state.ready=true;clearTimeout(deadline);
    send(ws,{type:'ready'});
   }catch{ws.close(1008,'Authentication failed');}
   finally{state.busy=false;}
  });
 });
 events.publish=(chatId,profiles)=>{
  for(const [ws,state] of states){
   if(!state.ready||!profiles.includes(state.profileId)||state.checking)continue;
   state.checking=true;
   // Recheck authorization and bilateral blocks for every event. Payload
   // contains no message body; clients retrieve data over authorized HTTP.
   (async()=>{
    try{
     const a=await events.authorize(state.auth,state.profileId);
     await events.access(a,chatId);
     send(ws,{type:'direct.changed',chatId});
    }catch{ /* fail closed; no event */ }
    finally{state.checking=false;}
   })();
  }
 };
 events.publishGroup=(groupId,messageId,actorProfileId)=>{
  for(const [ws,state] of states){
   if(!state.ready||!state.groups.has(groupId)||state.checkingGroup)continue;
   state.checkingGroup=true;
   (async()=>{
    try{
     const a=await events.authorize(state.auth,state.profileId);
     if(await events.groupVisible(a,groupId,messageId,actorProfileId)&&state.groups.has(groupId)){
      send(ws,{type:'group.changed',groupId});
     }
    }catch{ /* No event on revoked membership, ban or failed dependency. */ }
    finally{state.checkingGroup=false;}
   })();
  }
 };
 const heartbeat=setInterval(()=>{
  for(const [ws,state] of states){
   if(!state.alive){ws.terminate();continue;}
   state.alive=false;ws.ping();
   if(state.ready&&!state.rechecking){
    state.rechecking=true;
    events.authorize(state.auth,state.profileId).catch(()=>ws.close(1008,'Session expired')).finally(()=>{state.rechecking=false;});
   }
  }
 },30000);
 heartbeat.unref();
 return ()=>{clearInterval(heartbeat);for(const ws of wss.clients)ws.terminate();wss.close();};
}
