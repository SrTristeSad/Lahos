import '../core/api.dart';
import '../core/session.dart';
import 'feed_api.dart';

class ChannelsApi {
  final Session session;
  ChannelsApi(this.session);
  static const sections=<String,List<String>>{
    'traditional':['timeline'],
    'video':['community','videos'],
    'shorts':['shorts'],
  };
  String _id(String id){
    if(!FeedApi.validId(id)){throw const ApiError(400);}
    return id.toLowerCase();
  }
  String _channel(String id)=>'/v1/channels/${_id(id)}';
  String _entry(String channel,String entry)=>'${_channel(channel)}/entries/${_id(entry)}';
  String _text(String value,int max,{bool nonEmpty=false}){
    final result=value.trim();
    if(result.length>max||(nonEmpty&&result.isEmpty)){throw const ApiError(400);}
    return result;
  }
  Future<Json> list({String? cursor})async=>asObject(await session.auth('GET','/v1/channels',profile:true,query:cursor==null?null:{'cursor':_id(cursor)}));
  Future<Json> create(String name,String kind)async{
    if(!sections.containsKey(kind)){throw const ApiError(400);}
    return asObject(await session.auth('POST','/v1/channels',profile:true,body:{'name':_text(name,100,nonEmpty:true),'kind':kind}));
  }
  Future<Json> detail(String id)async=>asObject(await session.auth('GET',_channel(id),profile:true));
  Future<void> subscribe(String id,bool enabled)async{
    await session.auth(enabled?'PUT':'DELETE','${_channel(id)}/subscription',profile:true);
  }
  Future<Json> entries(String id,String section,{String? cursor})async{
    if(!sections.values.any((s)=>s.contains(section))){throw const ApiError(400);}
    return asObject(await session.auth('GET','${_channel(id)}/entries',profile:true,query:{'section':section,if(cursor!=null)'cursor':_id(cursor)}));
  }
  Future<Json> drafts(String id)async=>asObject(await session.auth('GET','${_channel(id)}/drafts',profile:true));
  Future<void> publishText(String id,String kind,String section,String title,String text)async{
    if(!((kind=='traditional'&&section=='timeline')||(kind=='video'&&section=='community'))){throw const ApiError(400);}
    await session.auth('POST','${_channel(id)}/entries',profile:true,body:{'kind':'text','section':section,'title':_text(title,150),'text':_text(text,5000,nonEmpty:true)});
  }
  Future<Json> entry(String channel,String entry)async=>asObject(await session.auth('GET',_entry(channel,entry),profile:true));
  Future<Json> comments(String channel,String entry,{String? cursor})async=>asObject(await session.auth('GET','${_entry(channel,entry)}/comments',profile:true,query:cursor==null?null:{'cursor':_id(cursor)}));
  Future<void> like(String channel,String entry,bool enabled)async{
    await session.auth(enabled?'PUT':'DELETE','${_entry(channel,entry)}/like',profile:true);
  }
  Future<void> comment(String channel,String entry,String text)async{
    await session.auth('POST','${_entry(channel,entry)}/comments',profile:true,body:{'text':_text(text,2000,nonEmpty:true)});
  }
  Future<void> removeEntry(String channel,String entry)async{
    await session.auth('DELETE',_entry(channel,entry),profile:true);
  }
  Future<void> removeComment(String channel,String entry,String comment)async{
    await session.auth('DELETE','${_entry(channel,entry)}/comments/${_id(comment)}',profile:true);
  }
  Future<void> ban(String channel,String comment,bool enabled)async{
    await session.auth('POST','${_channel(channel)}/bans/${enabled?'add':'remove'}',profile:true,body:{'commentId':_id(comment)});
  }
  Future<void> report(String channel,String category,{String? entry,String? comment})async{
    if(!['spam','harassment','illegal','nonconsensual','underage','other'].contains(category)||(comment!=null&&entry==null)){throw const ApiError(400);}
    final path=entry==null?_channel(channel):_entry(channel,entry);
    final target=comment==null?path:'$path/comments/${_id(comment)}';
    await session.auth('POST','$target/report',profile:true,body:{'category':category});
  }
}
