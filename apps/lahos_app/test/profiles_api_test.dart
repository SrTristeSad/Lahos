import 'dart:convert';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:lahos_app/core/api.dart';
import 'package:lahos_app/core/session.dart';
import 'package:lahos_app/features/profiles_api.dart';

const profile='00000000-0000-4000-8000-000000000001';
const other='00000000-0000-4000-8000-000000000002';
http.Response reply(Object value)=>http.Response(jsonEncode(value),200,headers:{'content-type':'application/json'});
void main(){
  test('profile cards use exact IDs and active profile, owner update uses private route',()async{
    final calls=<http.Request>[];
    final session=Session(Gateway(Uri.parse('https://example.invalid'),client:MockClient((r)async{
      if(r.url.path.endsWith('/login')){return reply({'accessToken':List.filled(64,'a').join(),'expiresIn':86400});}
      if(r.url.path.endsWith('/age-verification')){return reply({'ageVerified':true,'state':'approved'});}
      if(r.url.path=='/v1/profiles'){return reply([{'id':profile,'display_name':'Fixture','slot':0,'interaction_default':true}]);}
      calls.add(r);
      if(r.url.path.endsWith('/profile-cards')){return reply({'items':[{'profileId':other,'displayName':'Other','bio':null}]});}
      return http.Response('',204);
    })));
    try{
      await session.login('fixture@example.test','fixture-password');
      final names=await ProfilesApi(session).names([other,other,'invalid']);
      expect(names,{other:'Other'});
      expect(jsonDecode(calls.first.body),{'profileIds':[other]});
      expect(calls.first.headers['x-profile-id'],profile);
      await session.updateProfile(profile,'Name','Bio',false);
      expect(calls.last.url.path,'/v1/profiles/$profile');
      expect(jsonDecode(calls.last.body),{'displayName':'Name','bio':'Bio','bioVisible':false});
      await expectLater(session.deleteAlternate(profile),throwsA(isA<ApiError>()));
      expect(calls.length,2);
    }finally{session.dispose();}
  });
}
