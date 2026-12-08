import '../core/api.dart';
import '../core/session.dart';

class FeedApi {
  final Session session;
  FeedApi(this.session);
  static final _uuid=RegExp(r'^[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}$');
  static bool validId(String id)=>_uuid.hasMatch(id);
  String _id(String id){if(!validId(id))throw const ApiError(400);return id.toLowerCase();}
  String _post(String id)=>'/v1/social/posts/${_id(id)}';
  bool get publicProfile=>session.profiles.any((p)=>p['id']==session.selectedProfile&&p['slot']==0);
  Future<Json> list({bool following=false,String? cursor})async{
    if(following&&!publicProfile)throw const ApiError(403);
    return asObject(await session.auth('GET',following?'/v1/social/following-feed':'/v1/social/feed',profile:true,query:cursor==null?null:{'cursor':_id(cursor)}));
  }
  Future<Json> detail(String id)async=>asObject(await session.auth('GET',_post(id),profile:true));
  Future<Json> comments(String id,{String? cursor})async=>asObject(await session.auth('GET','${_post(id)}/comments',profile:true,query:cursor==null?null:{'cursor':_id(cursor)}));
  Future<Json> publish(String text)async{
    if(!publicProfile)throw const ApiError(403);
    return asObject(await session.auth('POST','/v1/social/posts',profile:true,body:{'text':_text(text,5000)}));
  }
  Future<Json> edit(String id,String text)async{
    if(!publicProfile)throw const ApiError(403);
    return asObject(await session.auth('PUT',_post(id),profile:true,body:{'text':_text(text,5000)}));
  }
  Future<void> comment(String id,String text)async{
    await session.auth('POST','${_post(id)}/comments',profile:true,body:{'text':_text(text,2000)});
  }
  Future<void> like(String id,bool liked)async{
    await session.auth(liked?'PUT':'DELETE','${_post(id)}/like',profile:true);
  }
  Future<void> removePost(String id)async{await session.auth('DELETE',_post(id),profile:true);}
  Future<void> removeComment(String id)async{await session.auth('DELETE','/v1/social/comments/${_id(id)}',profile:true);}
  Future<void> follow(String id,bool enabled)async{
    if(!publicProfile)throw const ApiError(403);
    await session.auth(enabled?'PUT':'DELETE','/v1/social/follows/${_id(id)}',profile:true);
  }
  Future<Json> blocks({String? cursor})async=>asObject(await session.auth('GET','/v1/social/blocks',profile:true,query:cursor==null?null:{'cursor':_id(cursor)}));
  Future<void> removeBlock(String id)async{await session.auth('DELETE','/v1/social/blocks/${_id(id)}',profile:true);}
  Future<void> block(String id,bool enabled)async{
    await session.auth('POST','/v1/social/blocks/${enabled?'add':'remove'}',profile:true,body:{'targetProfileId':_id(id)});
  }
  Future<void> report(String id,String category,{String? commentId})async{
    if(!['spam','harassment','illegal','nonconsensual','underage','other'].contains(category))throw const ApiError(400);
    final path=commentId==null?_post(id):'${_post(id)}/comments/${_id(commentId)}';
    await session.auth('POST','$path/report',profile:true,body:{'category':category});
  }
  String _text(String v,int limit){
    final text=v.trim();if(text.isEmpty||text.length>limit)throw const ApiError(400);return text;
  }
}
