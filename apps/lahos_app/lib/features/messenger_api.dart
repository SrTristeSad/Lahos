import '../core/api.dart';
import '../core/session.dart';
import 'feed_api.dart';

class MessengerApi {
  final Session session;
  MessengerApi(this.session);
  String id(String value){
    if(!FeedApi.validId(value)){throw const ApiError(400);}
    return value.toLowerCase();
  }
  String sequence(String value){
    final n=BigInt.tryParse(value);
    if(!RegExp(r'^[0-9]{1,19}$').hasMatch(value)||n==null||n>BigInt.parse('9223372036854775807')){throw const ApiError(400);}
    return value;
  }
  String text(String value,int max){
    final v=value.trim();
    if(v.isEmpty||v.length>max){throw const ApiError(400);}
    return v;
  }
  String group(String g)=>'/v1/messenger/groups/${id(g)}';
  String direct(String c)=>'/v1/messenger/direct/${id(c)}';
  Future<Json> get(String path,{Map<String,String>? query})async=>asObject(await session.auth('GET',path,profile:true,query:query));
  Future<dynamic> send(String method,String path,{Json? body})=>session.auth(method,path,profile:true,body:body);
  Future<Json> groups()=>get('/v1/messenger/groups');
  Future<Json> chats({String? cursor})=>get('/v1/messenger/direct',query:cursor==null?null:{'cursor':id(cursor)});
  Future<Json> createGroup(String name)async=>asObject(await send('POST','/v1/messenger/groups',body:{'name':text(name,100)}));
  Future<void> join(String g)async{await send('POST','${group(g)}/join');}
  Future<void> leave(String g)async{await send('POST','${group(g)}/leave');}
  Future<Json> openChat(String peer)async=>asObject(await send('POST','/v1/messenger/direct',body:{'targetProfileId':id(peer)}));
  Future<Json> directMessages(String c,{String? cursor})=>get('${direct(c)}/messages',query:cursor==null?null:{'cursor':sequence(cursor)});
  Future<void> sendDirect(String c,String value)async{await send('POST','${direct(c)}/messages',body:{'text':text(value,4000)});}
  Future<void> readDirect(String c,String message)async{await send('PUT','${direct(c)}/read',body:{'messageId':sequence(message)});}
  Future<Json> settings(String g)=>get('${group(g)}/settings');
  Future<void> setSettings(String g,bool presentation,String mode)async{
    if(!['free','review','media_review'].contains(mode)){throw const ApiError(400);}
    await send('PUT','${group(g)}/settings',body:{'presentationRequired':presentation,'moderationMode':mode});
  }
  Future<void> presentation(String g,String value)async{await send('PUT','${group(g)}/presentation',body:{'text':text(value,2000)});}
  Future<Json> messages(String g,{String? cursor,String? parent,String? collection,bool highlights=false}){
    final path=parent!=null?'${group(g)}/messages/${id(parent)}/replies':collection!=null?'${group(g)}/collections/${id(collection)}':highlights?'${group(g)}/highlights':'${group(g)}/messages';
    return get(path,query:cursor==null?null:{'cursor':id(cursor)});
  }
  Future<Json> sendGroup(String g,String value,{String? parent})async=>asObject(await send('POST',parent==null?'${group(g)}/messages':'${group(g)}/messages/${id(parent)}/replies',body:{'text':text(value,4000)}));
  Future<void> like(String g,String message,bool value)async{await send(value?'PUT':'DELETE','${group(g)}/messages/${id(message)}/like');}
  Future<void> report(String g,String message,String category)async{
    if(!['spam','harassment','illegal','nonconsensual','underage','other'].contains(category)){throw const ApiError(400);}
    await send('POST','${group(g)}/messages/${id(message)}/report',body:{'category':category});
  }
  Future<Json> queue(String g,String kind){
    if(!['presentations','messages','my-pending','moderation/presentations','moderation/messages'].contains(kind)){throw const ApiError(400);}
    return get('${group(g)}/$kind');
  }
  Future<void> review(String g,String target,bool presentation,String decision,{String? original})async{
    if(!['approved','rejected'].contains(decision)||(presentation&&original==null)){throw const ApiError(400);}
    final kind=presentation?'presentations':'messages';
    await send('POST','${group(g)}/moderation/$kind/${id(target)}',body:{'decision':decision,if(presentation)'text':original});
  }
  Future<Json> collections(String g)=>get('${group(g)}/collections');
  Future<void> createCollection(String g,String name,String kind,String? keyword)async{
    if(!['text','keyword','highlights','photo','video','media'].contains(kind)){throw const ApiError(400);}
    await send('POST','${group(g)}/collections',body:{'name':text(name,80),'kind':kind,'keyword':kind=='keyword'?text(keyword??'',80):null});
  }
  Future<void> deleteCollection(String g,String c)async{await send('DELETE','${group(g)}/collections/${id(c)}');}
  Future<void> role(String g,String profile,String role)async{
    if(!['admin','member'].contains(role)){throw const ApiError(400);}
    await send('PUT','${group(g)}/members/${id(profile)}/role',body:{'role':role});
  }
  Future<void> ban(String g,String profile,bool enabled)async{
    await send('POST','${group(g)}/bans/${enabled?'add':'remove'}',body:{'targetProfileId':id(profile)});
  }
}
