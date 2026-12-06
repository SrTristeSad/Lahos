import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:math';

typedef SocketConnector=Future<RealtimeSocket> Function(Uri uri);
abstract class RealtimeSocket {
  Stream<dynamic> get messages;
  void send(String value);
  Future<void> close();
}
class _NativeSocket implements RealtimeSocket{
  final WebSocket socket;
  _NativeSocket(this.socket);
  @override Stream<dynamic> get messages=>socket;
  @override void send(String value)=>socket.add(value);
  @override Future<void> close()async{await socket.close();}
}
Future<RealtimeSocket> nativeConnector(Uri uri)async{
  final client=HttpClient()..connectionTimeout=const Duration(seconds:5);
  client.findProxy=(_)=>'DIRECT';
  try{
    final socket=await WebSocket.connect(uri.toString(),customClient:client,compression:CompressionOptions.compressionOff);
    return _NativeSocket(socket);
  }finally{client.close();}
}
class RealtimeEvent{
  final String type;
  final String? resourceId;
  const RealtimeEvent(this.type,[this.resourceId]);
}
class Realtime {
  final Uri endpoint;
  final SocketConnector connect;
  final bool enabled;
  final _events=StreamController<RealtimeEvent>.broadcast(sync:true);
  Stream<RealtimeEvent> get events=>_events.stream;
  String? _token,_profile,_group;
  RealtimeSocket? _socket;
  StreamSubscription<dynamic>? _subscription;
  Timer? _retry,_authTimeout;
  int _generation=0,_attempt=0;
  bool _ready=false,_disposed=false,_connecting=false;
  static final _uuid=RegExp(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
  Realtime(Uri base,{this.enabled=true,this.connect=nativeConnector})
    :endpoint=base.replace(scheme:base.scheme=='https'?'wss':'ws',path:'/v1/messenger/realtime');
  void bind(String? token,String? profile){
    if(_disposed||!enabled){return;}
    if(token==_token&&profile==_profile){return;}
    _token=token;_profile=profile;_group=null;_attempt=0;
    _restart();
  }
  // One open group per socket. Restart on changing it so no subscription
  // commands can overlap the server's asynchronous authorization.
  void watchGroup(String? id){
    if(_disposed||!enabled||_token==null||_profile==null||id==_group){return;}
    if(id!=null&&!_uuid.hasMatch(id)){return;}
    _group=id;_attempt=0;_restart();
  }
  void _disconnect(){
    _generation++;
    _ready=false;_connecting=false;
    _retry?.cancel();_retry=null;_authTimeout?.cancel();_authTimeout=null;
    final subscription=_subscription;_subscription=null;
    if(subscription!=null){unawaited(subscription.cancel());}
    final socket=_socket;_socket=null;
    if(socket!=null){unawaited(_close(socket));}
  }
  Future<void> _close(RealtimeSocket socket)async{
    try{await socket.close();}catch(_){}
  }
  void _restart(){
    _disconnect();
    if(_token!=null&&_profile!=null&&!_disposed){unawaited(_open());}
  }
  Future<void> _open()async{
    if(_connecting||_disposed||_token==null||_profile==null){return;}
    final generation=_generation;
    _connecting=true;
    try{
      // If the handshake finishes after a profile change, close it without
      // sending credentials. A timed-out handshake is closed when it finishes.
      final pending=connect(endpoint);
      unawaited(pending.then<void>((socket){
        if(_disposed||generation!=_generation){unawaited(_close(socket));}
      },onError:(Object _){}));
      final socket=await pending.timeout(const Duration(seconds:8));
      if(_disposed||generation!=_generation){await _close(socket);return;}
      _socket=socket;_connecting=false;
      _subscription=socket.messages.listen((raw)=>_message(raw,generation),
        onError:(Object _)=>_failed(generation),onDone:()=>_failed(generation),cancelOnError:true);
      _authTimeout=Timer(const Duration(seconds:6),()=>_failed(generation));
      socket.send(jsonEncode({'type':'auth','token':_token,'profileId':_profile}));
    }catch(_){_failed(generation);}
  }
  void _message(dynamic raw,int generation){
    if(_disposed||generation!=_generation||raw is! String||raw.length>2048){return;}
    try{
      final value=jsonDecode(raw);
      if(value is! Map<String,dynamic>){return;}
      if(value['type']=='ready'&&!_ready){
        _ready=true;_attempt=0;_authTimeout?.cancel();
        final group=_group;
        if(group!=null){_socket?.send(jsonEncode({'type':'group.subscribe','groupId':group}));}
        _events.add(const RealtimeEvent('ready'));return;
      }
      if(!_ready){return;}
      if(value['type']=='direct.changed'&&value['chatId'] is String&&_uuid.hasMatch(value['chatId'] as String)){
        _events.add(RealtimeEvent('direct.changed',value['chatId'] as String));
      }else if(value['type']=='group.changed'&&_group!=null&&value['groupId']==_group){
        _events.add(RealtimeEvent('group.changed',_group));
      }
    }catch(_){/* Ignore malformed hints, never render their contents. */}
  }
  void _failed(int generation){
    if(_disposed||generation!=_generation){return;}
    _disconnect();
    if(_token==null||_profile==null){return;}
    final delay=min(60,2*(1<<min(_attempt,5)));
    _attempt++;
    _retry=Timer(Duration(seconds:delay,milliseconds:Random().nextInt(750)),()=>unawaited(_open()));
  }
  void dispose(){
    _disposed=true;_token=null;_profile=null;_group=null;
    _disconnect();unawaited(_events.close());
  }
}
