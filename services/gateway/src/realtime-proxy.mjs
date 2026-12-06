import http from 'node:http';
import https from 'node:https';

export function attachRealtimeProxy(server,upstream){
 let connections=0;
 server.on('upgrade',(req,socket,head)=>{
  if(req.url!=='/v1/messenger/realtime'||req.method!=='GET'||req.headers.upgrade?.toLowerCase()!=='websocket'||connections>=500){
   socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');return;
  }
  connections++;
  let remote;
  const request=(upstream.protocol==='https:'?https:http).request(new URL('/v1/messenger/realtime',upstream),{
   method:'GET',headers:{connection:'Upgrade',upgrade:'websocket','sec-websocket-key':req.headers['sec-websocket-key']??'','sec-websocket-version':req.headers['sec-websocket-version']??''}
  });
  socket.once('close',()=>{connections--;request.destroy();remote?.destroy();});
  socket.on('error',()=>socket.destroy());
  request.setTimeout(5000,()=>request.destroy(new Error('Upgrade timeout')));
  request.on('error',()=>socket.destroy());
  request.on('response',response=>{response.resume();socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');});
  request.on('upgrade',(response,peer,extra)=>{
   remote=peer;peer.setTimeout(0);socket.setTimeout(0);
   peer.on('error',()=>socket.destroy());peer.once('close',()=>socket.destroy());
   if(socket.destroyed){peer.destroy();return;}
   socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+response.headers['sec-websocket-accept']+'\r\n\r\n');
   if(extra.length)socket.write(extra);
   if(head.length)peer.write(head);
   socket.pipe(peer).pipe(socket);
  });
  request.end();
 });
}
