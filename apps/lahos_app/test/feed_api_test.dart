import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:lahos_app/core/api.dart';
import 'package:lahos_app/core/session.dart';
import 'package:lahos_app/features/feed_api.dart';

http.Response jsonReply(Object value)=>http.Response(jsonEncode(value),200,headers:{'content-type':'application/json'});
const pub='00000000-0000-4000-8000-000000000001';
const alias='00000000-0000-4000-8000-000000000002';
const post='00000000-0000-4000-8000-000000000003';
void main(){
  test('feed uses selected profile and exact report contract',()async{
    final requests=<http.Request>[];
    final s=Session(Gateway(Uri.parse('https://example.invalid'),client:MockClient((r)async{
      if(r.url.path.endsWith('/login'))return jsonReply({'accessToken':List.filled(64,'a').join(),'expiresIn':86400});
      if(r.url.path.endsWith('/age-verification'))return jsonReply({'ageVerified':true,'state':'approved'});
      if(r.url.path.endsWith('/profiles'))return jsonReply([{'id':pub,'display_name':'Public','slot':0},{'id':alias,'display_name':'Alias','slot':1,'interaction_default':true}]);
      requests.add(r);
      if(r.url.path.endsWith('/report'))return http.Response('Accepted',202);
      if(r.method=='GET')return jsonReply({'items':[]});
      return http.Response('',204);
    })));
    try{
      await s.login('fixture@example.test','fixture-password');
      final feed=FeedApi(s);
      await expectLater(feed.publish('hello'),throwsA(isA<ApiError>()));
      await expectLater(feed.list(following:true),throwsA(isA<ApiError>()));
      expect(requests,isEmpty);
      await feed.list();
      await feed.like(post,true);
      await feed.comment(post,'hello');
      await feed.report(post,'spam');
      expect(requests.map((r)=>r.method),['GET','PUT','POST','POST']);
      expect(requests.every((r)=>r.headers['x-profile-id']==alias),isTrue);
      expect(requests.last.url.path,'/v1/social/posts/$post/report');
      expect(jsonDecode(requests.last.body),{'category':'spam'});
    }finally{s.dispose();}
  });
  test('social calls denied without approved session',()async{
    final s=Session(Gateway(Uri.parse('https://example.invalid'),client:MockClient((_)async=>throw StateError('must not call network'))));
    try{await expectLater(FeedApi(s).list(),throwsA(isA<ApiError>()));}
    finally{s.dispose();}
  });
}
