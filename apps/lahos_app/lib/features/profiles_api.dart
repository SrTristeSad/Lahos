import '../core/api.dart';
import '../core/session.dart';
import 'feed_api.dart';

class ProfilesApi {
  final Session session;
  ProfilesApi(this.session);
  String id(String value){
    if(!FeedApi.validId(value)){throw const ApiError(400);}
    return value.toLowerCase();
  }
  Future<Json> lookup(String value)async=>asObject(await session.auth('GET','/v1/social/profiles/${id(value)}',profile:true));
  Future<void> report(String value,String category)async{
    await session.auth('POST','/v1/social/profiles/${id(value)}/report',profile:true,body:{'category':category});
  }
  Future<Map<String,String>> names(Iterable<String> ids)async{
    final unique=ids.where(FeedApi.validId).map((v)=>v.toLowerCase()).toSet().toList();
    final names=<String,String>{};
    for(var offset=0;offset<unique.length;offset+=20){
      final end=offset+20<unique.length?offset+20:unique.length;
      final batch=unique.sublist(offset,end);
      final result=asObject(await session.auth('POST','/v1/social/profile-cards',profile:true,body:{'profileIds':batch}));
      for(final row in asList(result['items'])){
        final key=row['profileId'],name=row['displayName'];
        if(key is String&&batch.contains(key)&&name is String&&name.isNotEmpty){names[key]=name;}
      }
    }
    return names;
  }
}
// Enrich only the rows fetched for the mounted screen, with no shared cache.
// Unavailable names are not synthesized; HTTP data remains authoritative.
Future<List<Json>> namedRows(Session session,List<Json> rows,{String key='profileId',bool requireCurrent=false})async{
  try{
    final names=await ProfilesApi(session).names(rows.map((r)=>r[key] is String?r[key] as String:''));
    return rows.map((r)=><String,dynamic>{...r,'resolvedName':names[r[key]]}).toList();
  }on ApiError catch(e){
    if(e.status==401||(requireCurrent&&(e.status==403||e.status==0))){rethrow;}
    return rows;
  }
}
String resolvedName(Json row,String fallback){
  final value=row['resolvedName'];
  return value is String&&value.isNotEmpty?value:fallback;
}
