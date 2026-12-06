import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:lahos_app/core/api.dart';
import 'package:lahos_app/core/session.dart';

const sid='00000000-0000-4000-8000-000000000001';
http.Response reply(Object value,[int status=200])=>http.Response(jsonEncode(value),status,headers:{'content-type':'application/json'});
void main(){
  test('unverified session may manage own security and password change signs out',()async{
    final calls=<http.Request>[];
    bool incorrect=true;
    final session=Session(Gateway(Uri.parse('https://example.invalid'),client:MockClient((r)async{
      if(r.url.path.endsWith('/login')){return reply({'accessToken':List.filled(64,'a').join(),'expiresIn':86400});}
      if(r.url.path.endsWith('/age-verification')){return reply({'ageVerified':false,'state':'pending'});}
      calls.add(r);
      if(r.method=='GET'){return reply({'items':[{'id':sid,'current':true,'createdAt':null,'expiresAt':'2026-12-07T00:00:00Z'}]});}
      if(r.url.path.endsWith('/password')&&incorrect){return reply({},403);}
      return http.Response('',204);
    })));
    try{
      await session.login('fixture@example.test','fixture-password');
      expect(session.phase,Phase.ageRequired);
      expect((await session.activeSessions()).single['id'],sid);
      await session.revokeOthers();
      await expectLater(session.changePassword('fixture-password','replacement-password'),throwsA(isA<ApiError>()));
      expect(session.signedIn,isTrue);
      incorrect=false;
      await session.changePassword('fixture-password','replacement-password');
      expect(session.phase,Phase.signedOut);
      expect(session.signedIn,isFalse);
      expect(calls.every((r)=>!r.headers.containsKey('x-profile-id')),isTrue);
      expect(calls.last.method,'PUT');
      expect(jsonDecode(calls.last.body),{'currentPassword':'fixture-password','newPassword':'replacement-password'});
    }finally{session.dispose();}
  });
}
