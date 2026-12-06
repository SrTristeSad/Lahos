import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:lahos_app/core/api.dart';
import 'package:lahos_app/core/session.dart';
import 'package:lahos_app/features/channels_api.dart';

const profile='00000000-0000-4000-8000-000000000001';
const channel='00000000-0000-4000-8000-000000000002';
const entry='00000000-0000-4000-8000-000000000003';
const comment='00000000-0000-4000-8000-000000000004';
http.Response reply(Object value)=>http.Response(jsonEncode(value),200,headers:{'content-type':'application/json'});
void main(){
  test('channel routes use the selected profile and enforce text layouts',()async{
    final requests=<http.Request>[];
    final session=Session(Gateway(Uri.parse('https://example.invalid'),client:MockClient((r)async{
      if(r.url.path.endsWith('/login')){return reply({'accessToken':List.filled(64,'a').join(),'expiresIn':86400});}
      if(r.url.path.endsWith('/age-verification')){return reply({'ageVerified':true,'state':'approved'});}
      if(r.url.path.endsWith('/profiles')){return reply([{'id':profile,'display_name':'Fixture','slot':0,'interaction_default':true}]);}
      requests.add(r);
      if(r.url.path.endsWith('/report')){return http.Response('Accepted',202);}
      if(r.method=='GET'){return reply({'items':[]});}
      if(r.url.path=='/v1/channels'){return reply({'id':channel});}
      return http.Response('',204);
    })));
    try{
      await session.login('fixture@example.test','fixture-password');
      final api=ChannelsApi(session);
      await expectLater(api.publishText(channel,'shorts','shorts','title','text'),throwsA(isA<ApiError>()));
      await expectLater(api.publishText(channel,'video','videos','title','text'),throwsA(isA<ApiError>()));
      expect(requests,isEmpty);
      for(final kind in ChannelsApi.sections.keys){
        await api.create('Fixture',kind);
      }
      await api.entries(channel,'community');
      await api.publishText(channel,'video','community','title','text');
      await api.subscribe(channel,true);
      await api.like(channel,entry,true);
      await api.comment(channel,entry,'text');
      await api.ban(channel,comment,true);
      await api.report(channel,'spam',entry:entry,comment:comment);
      expect(requests.every((r)=>r.headers['x-profile-id']==profile),isTrue);
      expect(requests.take(3).map((r)=>jsonDecode(r.body)['kind']),['traditional','video','shorts']);
      expect(requests[3].url.queryParameters,{'section':'community'});
      expect(jsonDecode(requests[4].body),{'kind':'text','section':'community','title':'title','text':'text'});
      expect(requests[5].method,'PUT');
      expect(requests[5].url.path,'/v1/channels/$channel/subscription');
      expect(requests[8].url.path,'/v1/channels/$channel/bans/add');
      expect(jsonDecode(requests[8].body),{'commentId':comment});
      expect(requests.last.url.path,'/v1/channels/$channel/entries/$entry/comments/$comment/report');
      expect(jsonDecode(requests.last.body),{'category':'spam'});
    }finally{session.dispose();}
  });
}
