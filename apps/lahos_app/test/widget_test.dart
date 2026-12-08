import 'dart:convert';
import 'dart:typed_data' as typed;
import 'package:flutter_test/flutter_test.dart';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:lahos_app/core/api.dart';
import 'package:lahos_app/core/session.dart';
import 'package:lahos_app/main.dart';

http.Response reply(Object body,[int status=200])=>http.Response(jsonEncode(body),status,headers:{'content-type':'application/json'});
String token(String value)=>List.filled(64,value).join();
// Widget tests deliberately isolate HTTP streaming from frame scheduling.
// The real Gateway transport is exercised separately with MockClient.
class HealthGateway extends Gateway {
  final bool healthy;
  final calls=<Json>[];
  HealthGateway({required this.healthy}):super(Uri.parse('https://example.invalid'),client:MockClient((_)async=>throw StateError('Unexpected network')));
  @override
  Future<dynamic> call(String method,String path,{String? token,String? profile,Json? body,Map<String,String>? query,typed.Uint8List? binary,String? mediaKind}) async {
    calls.add({'method':method,'path':path,'token':token,'profile':profile,'body':body});
    if(path!='/v1/health'||!healthy){throw const ApiError(503);}
    return {'status':'ok'};
  }
}
void main(){
  test('unverified account never enters social app',()async{
    final paths=<String>[];
    final api=Gateway(Uri.parse('https://example.invalid'),client:MockClient((r)async{
      paths.add(r.url.path);
      if(r.url.path.endsWith('/login'))return reply({'accessToken':token('a'),'expiresIn':86400,'ageVerified':true});
      expect(r.headers['authorization'],'Bearer ${token('a')}');
      return reply({'ageVerified':false,'state':'pending'});
    }));
    final s=Session(api);await s.login('fixture@example.test','fixture-password');
    expect(s.phase,Phase.ageRequired);expect(paths,['/v1/auth/login','/v1/age-verification']);s.dispose();
  });
  test('approved age and revoked session',()async{
    bool revoked=false;
    final api=Gateway(Uri.parse('https://example.invalid'),client:MockClient((r)async{
      if(r.url.path.endsWith('/login'))return reply({'accessToken':token('b'),'expiresIn':86400});
      if(revoked)return reply({},401);
      if(r.url.path.endsWith('/age-verification'))return reply({'ageVerified':true,'state':'approved'});
      if(r.url.path.endsWith('/profiles'))return reply([{'id':'fixture-id','display_name':'Fixture','slot':0,'interaction_default':true}]);
      return reply({'items':[]});
    }));
    final s=Session(api);await s.login('fixture@example.test','fixture-password');
    expect(s.phase,Phase.ready);expect(s.selectedProfile,'fixture-id');revoked=true;
    await expectLater(s.auth('GET','/v1/social/feed',profile:true),throwsA(isA<ApiError>()));
    expect(s.phase,Phase.signedOut);expect(s.profiles,isEmpty);s.dispose();
  });
  test('HTTP denied by default',(){
    expect(()=>Gateway(Uri.parse('http://127.0.0.1:4100')),throwsArgumentError);
    expect(()=>Gateway(Uri.parse('http://example.invalid'),localDebug:true),throwsArgumentError);
  });
  testWidgets('login renders without social destinations',(tester)async{
    final s=Session(Gateway(Uri.parse('https://example.invalid'),client:MockClient((_)async=>reply({},503))));
    await tester.pumpWidget(LahosApp(session:s));
    expect(find.text('Entrar'),findsWidgets);expect(find.text('Shorts'),findsNothing);
  });
  test('health transport sends no authorization or profile header',()async{
    final requests=<http.Request>[];
    final api=Gateway(Uri.parse('https://example.invalid'),client:MockClient((r)async{
      requests.add(r);return reply({'status':'ok'});
    }));
    try{
      expect(await api.call('GET','/v1/health'),{'status':'ok'});
      expect(requests.single.url.path,'/v1/health');
      expect(requests.single.headers.containsKey('authorization'),isFalse);
      expect(requests.single.headers.containsKey('x-profile-id'),isFalse);
      expect(requests.single.body,isEmpty);
    }finally{api.close();}
  });
  for(final healthy in [true,false]){
    testWidgets('connection feedback healthy=$healthy',(tester)async{
      final api=HealthGateway(healthy:healthy);
      final s=Session(api);
      await tester.pumpWidget(LahosApp(session:s));
      await tester.ensureVisible(find.text('Testar conexão'));
      await tester.tap(find.text('Testar conexão'));
      await tester.pumpAndSettle();
      expect(api.calls.single,{'method':'GET','path':'/v1/health','token':null,'profile':null,'body':null});
      expect(find.textContaining(healthy?'Gateway e Identity responderam':'Não foi possível alcançar o serviço de identidade'),findsOneWidget);
      expect(find.text('Shorts'),findsNothing);
      await tester.pumpWidget(const SizedBox.shrink());
    });
  }
  testWidgets('recovery preview does not collect credentials or call API',(tester)async{
    final api=HealthGateway(healthy:true);
    final s=Session(api);
    await tester.pumpWidget(LahosApp(session:s));
    await tester.ensureVisible(find.text('Esqueci minha senha'));
    await tester.tap(find.text('Esqueci minha senha'));
    await tester.pumpAndSettle();
    expect(find.text('Recuperar conta'),findsOneWidget);
    expect(find.text('Ainda indisponível'),findsOneWidget);
    expect(find.byType(TextField),findsNothing);
    final send=find.widgetWithText(FilledButton,'Solicitar código');
    await tester.ensureVisible(send);
    expect(tester.widget<FilledButton>(send).onPressed,isNull);
    expect(api.calls,isEmpty);
    await tester.scrollUntilVisible(find.text('Voltar ao login'),120,scrollable:find.byType(Scrollable).first);
    await tester.tap(find.text('Voltar ao login'));
    await tester.pumpAndSettle();
    expect(find.text('Entrar'),findsWidgets);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
