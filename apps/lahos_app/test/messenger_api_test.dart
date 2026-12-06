import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:lahos_app/core/api.dart';
import 'package:lahos_app/core/session.dart';
import 'package:lahos_app/features/messenger_api.dart';

const profile='00000000-0000-4000-8000-000000000001';
const group='00000000-0000-4000-8000-000000000002';
const item='00000000-0000-4000-8000-000000000003';
http.Response reply(Object value)=>http.Response(jsonEncode(value),200,headers:{'content-type':'application/json'});
void main(){
  test('group and direct calls retain exact selected identity and payloads',()async{
    final requests=<http.Request>[];
    final session=Session(Gateway(Uri.parse('https://example.invalid'),client:MockClient((r)async{
      if(r.url.path.endsWith('/login')){return reply({'accessToken':List.filled(64,'a').join(),'expiresIn':86400});}
      if(r.url.path.endsWith('/age-verification')){return reply({'ageVerified':true,'state':'approved'});}
      if(r.url.path.endsWith('/profiles')){return reply([{'id':profile,'display_name':'Fixture','slot':1,'interaction_default':true},{'id':item,'display_name':'Public','slot':0}]);}
      requests.add(r);
      if(r.url.path.endsWith('/report')){return http.Response('Accepted',202);}
      return reply({'id':item,'items':[],'reviewState':'pending'});
    })));
    try{
      await session.login('fixture@example.test','fixture-password');
      final api=MessengerApi(session);
      await api.openChat(item);
      await api.directMessages(group,cursor:'9223372036854775807');
      await api.readDirect(group,'9');
      await api.sendGroup(group,'reply',parent:item);
      await api.review(group,item,true,'approved',original:'Original presentation');
      await api.createCollection(group,'Keyword','keyword','test');
      await api.report(group,item,'spam');
      expect(requests.every((r)=>r.headers['x-profile-id']==profile),isTrue);
      expect(jsonDecode(requests[0].body),{'targetProfileId':item});
      expect(requests[1].url.queryParameters,{'cursor':'9223372036854775807'});
      expect(jsonDecode(requests[2].body),{'messageId':'9'});
      expect(requests[3].url.path,'/v1/messenger/groups/$group/messages/$item/replies');
      expect(jsonDecode(requests[4].body),{'decision':'approved','text':'Original presentation'});
      expect(jsonDecode(requests[5].body),{'name':'Keyword','kind':'keyword','keyword':'test'});
      expect(requests.last.url.path,'/v1/messenger/groups/$group/messages/$item/report');
      expect(()=>api.sequence('9223372036854775808'),throwsA(isA<ApiError>()));
      expect(()=>api.sequence('-1'),throwsA(isA<ApiError>()));
    }finally{session.dispose();}
  });
}
