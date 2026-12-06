import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/session.dart';
import '../core/refresh_hints.dart';
import 'feed.dart' show field,dateLabel;
import 'feed_api.dart';
import 'messenger.dart' show DirectPage;

class NotificationsApi{
  final Session session;
  NotificationsApi(this.session);
  String id(String value){
    if(!FeedApi.validId(value)){throw const ApiError(400);}
    return value.toLowerCase();
  }
  Future<Json> list({bool unread=false,String? cursor})async=>asObject(await session.auth('GET','/v1/notifications',profile:true,query:{'unread':unread?'true':'false',if(cursor!=null)'cursor':id(cursor)}));
  Future<void> markRead(String value)async{
    await session.auth('PUT','/v1/notifications/${id(value)}/read',profile:true);
  }
}
class NotificationsScreen extends StatefulWidget{
  final Session session;
  final VoidCallback onClose;
  const NotificationsScreen({super.key,required this.session,required this.onClose});
  @override State<NotificationsScreen> createState()=>_NotificationsScreenState();
}
class _NotificationsScreenState extends State<NotificationsScreen>{
  late final api=NotificationsApi(widget.session);
  late final RefreshHints hints;
  List<Json> items=[];
  String? cursor,error,chatId;
  bool unread=false,busy=false,writing=false,browsingHistory=false;
  @override void initState(){
    super.initState();load();
    hints=RefreshHints(widget.session.realtime,(e)=>e.type=='direct.changed'||e.type=='ready',(){
      if(mounted&&!busy&&!writing&&!browsingHistory&&chatId==null&&widget.session.isForeground){load();}
    });
  }
  @override void dispose(){hints.dispose();super.dispose();}
  Future<void> load({bool more=false})async{
    if(busy){return;}
    setState((){busy=true;error=null;});
    try{
      final page=await api.list(unread:unread,cursor:more?cursor:null);
      final rows=asList(page['items']).where((r)=>r['type']=='direct.message').toList();
      if(!mounted){return;}
      setState((){
        final known=items.map((x)=>x['id']).toSet();
        items=more?[...items,...rows.where((x)=>!known.contains(x['id']))]:rows;
        cursor=page['nextCursor'] is String?page['nextCursor'] as String:null;
        browsingHistory=more;
      });
    }catch(e){if(mounted){setState((){items=[];cursor=null;error=errorText(e);});}}
    finally{if(mounted){setState(()=>busy=false);}}
  }
  Future<void> read(Json row)async{
    if(busy||writing){return;}
    setState((){writing=true;error=null;});
    try{await api.markRead(field(row,'id'));if(mounted){await load();}}
    catch(e){if(mounted){setState(()=>error=errorText(e));}}
    finally{if(mounted){setState(()=>writing=false);}}
  }
  @override Widget build(BuildContext context){
    if(chatId!=null){
      return DirectPage(key:ValueKey(chatId),session:widget.session,id:chatId!,peer:'',onClose:(){setState(()=>chatId=null);load();});
    }
    return ListView(padding:const EdgeInsets.all(12),children:[
      Row(children:[IconButton(onPressed:writing?null:widget.onClose,icon:const Icon(Icons.arrow_back),tooltip:'Voltar'),Expanded(child:Text('Notificações',style:Theme.of(context).textTheme.titleLarge)),IconButton(onPressed:busy||writing?null:()=>load(),icon:const Icon(Icons.refresh),tooltip:'Atualizar')]),
      const Text('Notificações do perfil ativo. Sem prévias de mensagens.'),
      SwitchListTile(title:const Text('Somente não lidas'),value:unread,onChanged:busy||writing?null:(v){setState((){unread=v;items=[];cursor=null;browsingHistory=false;});load();}),
      if(error!=null)Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error)),
      if(busy)const LinearProgressIndicator(),
      if(!busy&&items.isEmpty&&error==null)const Text('Nenhuma notificação nesta página.'),
      for(final row in items)Card(child:ListTile(
        leading:Icon(row['readAt']==null?Icons.notifications_active_outlined:Icons.notifications_none),
        title:const Text('Nova mensagem privada'),
        subtitle:Text(dateLabel(field(row,'createdAt'))),
        onTap:busy||writing||!FeedApi.validId(field(row,'chatId'))?null:()=>setState(()=>chatId=field(row,'chatId')),
        trailing:row['readAt']==null?IconButton(onPressed:busy||writing?null:()=>read(row),tooltip:'Marcar notificação como lida',icon:const Icon(Icons.check)):null,
      )),
      if(cursor!=null)OutlinedButton(onPressed:busy||writing?null:()=>load(more:true),child:const Text('Carregar mais')),
      if(browsingHistory)const Text('Atualize para voltar às notificações recentes.'),
    ]);
  }
}
