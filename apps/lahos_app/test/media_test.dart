import 'dart:convert';
import 'dart:typed_data';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:lahos_app/core/api.dart';
import 'package:lahos_app/core/media_data.dart';
import 'package:lahos_app/core/session.dart';

const profile='00000000-0000-4000-8000-000000000001';
http.Response reply(Object value,[int status=200])=>http.Response(jsonEncode(value),status,headers:{'content-type':'application/json'});
void main(){
  test('file signature and limits match server contracts',(){
    final jpeg=Uint8List.fromList([255,216,255,0]);
    expect(validMedia('photo',jpeg),isTrue);
    expect(validMedia('short',jpeg),isFalse);
    expect(validMedia('video',Uint8List.fromList([0,0,0,12,102,116,121,112,0,0,0,0])),isTrue);
    expect(validMedia('photo',Uint8List(mediaLimit('photo')+1)),isFalse);
    expect(validMedia('other',jpeg),isFalse);
  });
  test('upload requires explicit debug opt-in and fresh server capabilities',()async{
    bool enabled=false;
    final calls=<http.Request>[];
    final session=Session(Gateway(Uri.parse('https://example.invalid'),client:MockClient((r)async{
      if(r.url.path.endsWith('/login')){return reply({'accessToken':List.filled(64,'a').join(),'expiresIn':86400});}
      if(r.url.path.endsWith('/age-verification')){return reply({'ageVerified':true,'state':'approved'});}
      if(r.url.path=='/v1/profiles'){return reply([{'id':profile,'display_name':'Fixture','slot':0,'interaction_default':true}]);}
      calls.add(r);
      if(r.url.path.endsWith('/capabilities')){return reply({'uploadEnabled':enabled,'syntheticOnly':true,'publicationEnabled':false});}
      return reply({'id':'fixture','state':'queued','classification':'pending'},202);
    })),enableMediaDev:true);
    try{
      await session.login('fixture@example.test','fixture-password');
      final bytes=Uint8List.fromList([255,216,255,0]);
      await session.stageMedia('photo',()async=>bytes);
      expect(calls,isEmpty);
      await expectLater(session.uploadMedia(),throwsA(isA<ApiError>()));
      expect(calls.length,1);
      enabled=true;
      final result=await session.uploadMedia();
      expect(result['classification'],'pending');
      expect(calls.last.url.path,'/v1/media/assets');
      expect(calls.last.headers['content-type'],'application/octet-stream');
      expect(calls.last.headers['x-media-kind'],'photo');
      expect(calls.last.headers['x-profile-id'],profile);
      expect(calls.last.bodyBytes,bytes);
      expect(session.mediaDraft,isNull);
      await session.stageMedia('photo',()async=>bytes);
      session.setForeground(false);
      expect(session.mediaDraft,isNull);
    }finally{session.dispose();}
  });
}
