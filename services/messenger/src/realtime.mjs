import {WebSocketServer,WebSocket} from 'ws';

export function attachRealtime(server,events){
 const wss=new WebSocketServer({noServer:true,maxPayload:2048,perMessageDeflate:false});
 const states=new Map();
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
  const state={ready:false,busy:false,alive:true,auth:null,profileId:null};
  states.set(ws,state);
  const deadline=setTimeout(()=>{if(!state.ready)ws.close(1008,'Authentication required');},5000);
  ws.on('error',()=>ws.terminate());
  ws.on('close',()=>{clearTimeout(deadline);states.delete(ws);});
  ws.on('pong',()=>{state.alive=true;});
  ws.on('message',async(raw,binary)=>{
   if(state.ready||state.busy||binary){ws.close(1008,'Unexpected message');return;}
   state.busy=true;
   try{
    const data=JSON.parse(raw.toString());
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
