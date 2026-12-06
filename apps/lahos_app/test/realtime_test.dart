import 'dart:async';
import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:lahos_app/core/realtime.dart';

class FakeSocket implements RealtimeSocket{
  final incoming=StreamController<dynamic>();
  final sent=<String>[];
  bool closed=false;
  @override Stream<dynamic> get messages=>incoming.stream;
  @override void send(String value){sent.add(value);}
  @override Future<void> close()async{closed=true;unawaited(incoming.close());}
}
const profile='00000000-0000-4000-8000-000000000001';
const alternate='00000000-0000-4000-8000-000000000002';
const group='00000000-0000-4000-8000-000000000003';
Future<void> tick()=>Future<void>.delayed(Duration.zero);
void main(){
  test('auth is not in URL, group hints are scoped, profile switch closes socket',()async{
    final sockets=<FakeSocket>[];
    final rt=Realtime(Uri.parse('https://example.invalid'),connect:(uri)async{
      expect(uri.toString(),'wss://example.invalid/v1/messenger/realtime');
      final socket=FakeSocket();sockets.add(socket);return socket;
    });
    final events=<RealtimeEvent>[];
    final sub=rt.events.listen(events.add);
    final token=List.filled(64,'a').join();
    try{
      rt.bind(token,profile);await tick();
      expect(jsonDecode(sockets[0].sent.single),{'type':'auth','token':token,'profileId':profile});
      sockets[0].incoming.add(jsonEncode({'type':'ready'}));await tick();
      rt.watchGroup(group);await tick();
      expect(sockets[0].closed,isTrue);
      sockets[1].incoming.add(jsonEncode({'type':'ready'}));await tick();
      expect(jsonDecode(sockets[1].sent.last),{'type':'group.subscribe','groupId':group});
      sockets[1].incoming.add(jsonEncode({'type':'group.changed','groupId':alternate}));
      sockets[1].incoming.add(jsonEncode({'type':'group.changed','groupId':group,'text':'ignored'}));await tick();
      expect(events.where((e)=>e.type=='group.changed').map((e)=>e.resourceId),[group]);
      rt.bind(token,alternate);await tick();
      expect(sockets[1].closed,isTrue);
      expect(jsonDecode(sockets[2].sent.single)['profileId'],alternate);
      rt.bind(null,null);await tick();expect(sockets[2].closed,isTrue);
    }finally{await sub.cancel();rt.dispose();}
  });
  test('late handshake does not send old credentials',()async{
    final first=Completer<RealtimeSocket>();
    final socket=FakeSocket();
    final rt=Realtime(Uri.parse('https://example.invalid'),connect:(_)=>first.future);
    try{
      rt.bind(List.filled(64,'a').join(),profile);
      rt.bind(null,null);
      first.complete(socket);await tick();
      expect(socket.sent,isEmpty);expect(socket.closed,isTrue);
    }finally{rt.dispose();}
  });
}
