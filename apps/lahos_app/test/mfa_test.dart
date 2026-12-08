import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter/material.dart';
import 'package:qr_flutter/qr_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:lahos_app/core/api.dart';
import 'package:lahos_app/core/session.dart';
import 'package:lahos_app/core/mfa_data.dart';
import 'package:lahos_app/features/mfa.dart';
import 'package:lahos_app/main.dart';

const factor='00000000-0000-4000-8000-000000000001';
const secret='GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
final challenge=List.filled(64,'b').join();
final token=List.filled(64,'a').join();
final codes=List.generate(10,(i)=>'ABCDEF00-12345678-ABCDEF12-${i.toString().padLeft(8,'0')}');
http.Response reply(Object data,[int status=200])=>http.Response(jsonEncode(data),status,headers:{'content-type':'application/json'});
void main(){
  test('MFA challenge never grants access and requires explicit test configuration',()async{
    final calls=<http.Request>[];
    Gateway gateway()=>Gateway(Uri.parse('https://localhost'),client:MockClient((r)async{
      calls.add(r);
      if(r.url.path=='/v1/auth/login'){return reply({'mfaRequired':true,'challenge':challenge,'expiresIn':300});}
      if(r.url.path=='/v1/auth/mfa/login'){return reply({'accessToken':token,'expiresIn':86400});}
      return reply({'ageVerified':false,'state':'pending'});
    }));
    final normal=Session(gateway());
    try{
      await expectLater(normal.login('fixture@example.test','fixture-password'),throwsA(isA<ApiError>()));
      expect(normal.signedIn,isFalse);expect(normal.phase,Phase.signedOut);
    }finally{normal.dispose();}
    final s=Session(gateway(),enableMfaTest:true);
    try{
      await s.login('fixture@example.test','fixture-password');
      expect(s.phase,Phase.mfaChallenge);expect(s.signedIn,isFalse);
      await s.completeMfaLogin('123456');
      final request=calls.firstWhere((r)=>r.url.path=='/v1/auth/mfa/login');
      expect(request.headers.containsKey('authorization'),isFalse);
      expect(jsonDecode(request.body),{'challenge':challenge,'code':'123456'});
      expect(s.phase,Phase.ageRequired);expect(s.signedIn,isTrue);
    }finally{s.dispose();}
  });
  test('enrollment response, revoked session and in-memory recovery display',()async{
    final requests=<http.Request>[];
    final s=Session(Gateway(Uri.parse('https://localhost'),client:MockClient((r)async{
      requests.add(r);
      switch(r.url.path){
        case '/v1/auth/login':return reply({'accessToken':token,'expiresIn':86400});
        case '/v1/age-verification':return reply({'ageVerified':false,'state':'pending'});
        case '/v1/auth/mfa/status':return reply({'available':true,'enabled':false,'pending':false});
        case '/v1/auth/mfa/begin':return reply({'factorId':factor,'uri':'otpauth://totp/Lahos%3Afixture%40example.test?secret=$secret&issuer=Lahos&algorithm=SHA1&digits=6&period=30','expiresIn':600});
        case '/v1/auth/mfa/confirm':return reply({'recoveryCodes':codes,'reauthenticate':true});
        default:return reply({},404);
      }
    })),enableMfaTest:true);
    try{
      await s.login('fixture@example.test','fixture-password');
      expect((await s.mfaStatus())['enabled'],isFalse);
      final pending=await s.beginMfa('fixture-password');
      expect(pending.secret,secret);expect(pending.factorId,factor);
      expect(Uri.parse(pending.provisioningUri).queryParameters['secret'],secret);
      await s.confirmMfa(factor,'123456');
      expect(requests.last.headers['authorization'],'Bearer $token');
      expect(requests.last.headers.containsKey('x-profile-id'),isFalse);
      expect(s.phase,Phase.mfaRecovery);expect(s.signedIn,isFalse);
      expect(s.recoveryCodes,codes);
      s.setForeground(false);
      expect(s.recoveryCodes,isEmpty);expect(s.phase,Phase.signedOut);
    }finally{s.dispose();}
  });
  test('reject malformed recovery sets and remote provisioning URIs',(){
    expect(()=>parseRecoveryCodes({'reauthenticate':true,'recoveryCodes':List.filled(10,codes.first)}),throwsA(isA<ApiError>()));
    expect(()=>MfaEnrollment.fromJson({'factorId':factor,'uri':'https://example.test/?secret=$secret','expiresIn':600}),throwsA(isA<ApiError>()));
  });
  testWidgets('provisioning QR uses validated local URI and white quiet zone',(tester)async{
    final pending=MfaEnrollment.fromJson({'factorId':factor,'uri':'otpauth://totp/Lahos%3Afixture%40example.test?secret=$secret&issuer=Lahos&algorithm=SHA1&digits=6&period=30','expiresIn':600});
    await tester.pumpWidget(MaterialApp(theme:ThemeData.dark(),home:Scaffold(body:Center(child:MfaProvisioningQr(enrollment:pending)))));
    await tester.pumpAndSettle();
    final qr=tester.widget<QrImageView>(find.byType(QrImageView));
    expect(qr.backgroundColor,Colors.white);
    expect(qr.semanticsLabel,'Código QR privado do autenticador');
    expect(tester.takeException(),isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });
  testWidgets('normal MFA settings are inert and never ask for credentials',(tester)async{
    var calls=0;
    final s=Session(Gateway(Uri.parse('https://example.invalid'),client:MockClient((_)async{calls++;return reply({},503);})));
    try{
      await tester.pumpWidget(MaterialApp(home:Scaffold(body:MfaSettings(session:s,onClose:(){}))));
      expect(find.textContaining('Ainda indisponível nesta versão'),findsOneWidget);
      expect(find.byType(TextField),findsNothing);
      expect(tester.widget<FilledButton>(find.widgetWithText(FilledButton,'Configurar autenticador')).onPressed,isNull);
      expect(calls,0);
      await tester.pumpWidget(const SizedBox.shrink());
    }finally{s.dispose();}
  });
  testWidgets('challenge is cancelled when leaving the foreground',(tester)async{
    // Synchronous Gateway fixture avoids fake-async transport delays.
    final s=Session(ChallengeGateway(),enableMfaTest:true);
    await tester.pumpWidget(LahosApp(session:s));
    await s.login('fixture@example.test','fixture-password');
    await tester.pumpAndSettle();
    expect(find.text('Confirme o segundo fator'),findsOneWidget);
    expect(find.text('Shorts'),findsNothing);
    s.setForeground(false);
    await tester.pumpAndSettle();
    expect(find.text('Confirme o segundo fator'),findsNothing);
    expect(find.text('Entrar'),findsWidgets);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
class ChallengeGateway extends Gateway{
  ChallengeGateway():super(Uri.parse('https://localhost'));
  @override Future<dynamic> call(String method,String path,{String? token,String? profile,Json? body,Map<String,String>? query,Uint8List? binary,String? mediaKind})async{
    if(path=='/v1/auth/login'){return {'mfaRequired':true,'challenge':challenge,'expiresIn':300};}
    throw const ApiError(503);
  }
}
