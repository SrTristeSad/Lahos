import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/session.dart';
import 'feed.dart' show field, profileLabel, dateLabel;
import '../core/refresh_hints.dart';
import 'feed_api.dart';
import 'messenger_api.dart';
import 'profiles_api.dart';
import 'group.dart';

Future<String?> askText(BuildContext context,String title,String label,int limit)=>showDialog<String>(
  context:context,builder:(_)=>_TextDialog(title:title,label:label,limit:limit),
);
class _TextDialog extends StatefulWidget{
  final String title,label;
  final int limit;
  const _TextDialog({required this.title,required this.label,required this.limit});
  @override State<_TextDialog> createState()=>_TextDialogState();
}
class _TextDialogState extends State<_TextDialog>{
  final controller=TextEditingController();
  @override void dispose(){controller.dispose();super.dispose();}
  @override Widget build(BuildContext context)=>AlertDialog(title:Text(widget.title),content:TextField(controller:controller,maxLength:widget.limit,decoration:InputDecoration(labelText:widget.label)),actions:[
    TextButton(onPressed:()=>Navigator.pop(context),child:const Text('Cancelar')),
    FilledButton(onPressed:(){if(controller.text.trim().isNotEmpty){Navigator.pop(context,controller.text.trim());}},child:const Text('Confirmar')),
  ]);
}
class MessengerScreen extends StatefulWidget{
  final Session session;
  const MessengerScreen({super.key,required this.session});
  @override State<MessengerScreen> createState()=>_MessengerScreenState();
}
class _MessengerScreenState extends State<MessengerScreen>{
  late final api=MessengerApi(widget.session);
  bool groups=true,busy=false;
  List<Json> items=[];
  Json? selected;
  String? error,cursor;
  late final RefreshHints hints;
  @override void initState(){super.initState();load();hints=RefreshHints(widget.session.realtime,(e)=>e.type=='direct.changed'||e.type=='ready',(){if(mounted&&!groups&&selected==null&&!busy&&widget.session.isForeground){load();}});}
  @override void dispose(){hints.dispose();super.dispose();}
  Future<void> load({bool more=false})async{
    if(busy){return;}
    setState((){busy=true;error=null;});
    try{
      final result=groups?await api.groups():await api.chats(cursor:more?cursor:null);
      final rows=groups?asList(result['items']):await namedRows(widget.session,asList(result['items']),key:'peerProfileId');
      if(!mounted){return;}
      setState((){
        final ids=items.map((x)=>x['id']).toSet();
        items=more?[...items,...rows.where((x)=>!ids.contains(x['id']))]:rows;
        cursor=result['nextCursor'] is String?result['nextCursor'] as String:null;
      });
    }catch(e){if(mounted){setState((){items=[];cursor=null;error=errorText(e);});}}
    finally{if(mounted){setState(()=>busy=false);}}
  }
  Future<void> start({bool join=false})async{
    final value=await askText(context,groups?(join?'Participar de supergrupo':'Criar supergrupo'):'Nova conversa',groups&&!join?'Nome':'ID exato',groups&&!join?100:36);
    if(!mounted||busy||value==null){return;}
    setState((){busy=true;error=null;});
    try{
      if(groups&&join){await api.join(value);}
      else{
        final row=groups?await api.createGroup(value):await api.openChat(value);
        if(!FeedApi.validId(field(row,'id'))){throw const ApiError(0);}
        if(mounted){setState(()=>selected=row);}
      }
    }catch(e){if(mounted){setState(()=>error='${errorText(e)} Atualize a lista antes de repetir.');}}
    finally{if(mounted){setState(()=>busy=false);}}
    if(mounted&&selected==null&&error==null){await load();}
  }
  void close(){setState(()=>selected=null);load();}
  @override Widget build(BuildContext context){
    final row=selected;
    if(row!=null){
      return groups?GroupPage(key:ValueKey(row['id']),session:widget.session,id:field(row,'id'),name:field(row,'name'),onClose:close):DirectPage(key:ValueKey(row['id']),session:widget.session,id:field(row,'id'),peer:field(row,'peerProfileId'),peerName:field(row,'resolvedName'),onClose:close);
    }
    return RefreshIndicator(onRefresh:()=>load(),child:ListView(physics:const AlwaysScrollableScrollPhysics(),padding:const EdgeInsets.all(12),children:[
      Text('Chat',style:Theme.of(context).textTheme.headlineSmall),
      Text('Interagindo como ${profileLabel(widget.session,widget.session.selectedProfile??'')}'),
      const SizedBox(height:12),
      SegmentedButton<bool>(segments:const [ButtonSegment(value:true,label:Text('Supergrupos')),ButtonSegment(value:false,label:Text('Conversas'))],selected:{groups},onSelectionChanged:busy?null:(v){setState((){groups=v.first;items=[];cursor=null;});load();}),
      Wrap(spacing:8,children:[
        FilledButton.icon(onPressed:busy?null:()=>start(),icon:const Icon(Icons.add),label:Text(groups?'Criar grupo':'Nova conversa')),
        if(groups)OutlinedButton(onPressed:busy?null:()=>start(join:true),child:const Text('Entrar por ID')),
        IconButton(onPressed:busy?null:()=>load(),icon:const Icon(Icons.refresh),tooltip:'Atualizar'),
      ]),
      if(error!=null)Text(error!),if(busy)const LinearProgressIndicator(),
      if(!busy&&error==null&&items.isEmpty)const Text('Nenhuma conversa disponível para este perfil.'),
      for(final p in items)Card(child:ListTile(
        leading:Icon(groups?Icons.groups_outlined:Icons.chat_bubble_outline),
        title:Text(groups?field(p,'name'):resolvedName(p,profileLabel(widget.session,field(p,'peerProfileId')))),
        subtitle:Text(groups?'Participação: ${p['presentationState']??'—'}':'Não lidas: ${p['unread']??'—'}'),
        onTap:busy||!FeedApi.validId(field(p,'id'))?null:()=>setState(()=>selected=p),
      )),
      if(cursor!=null)OutlinedButton(onPressed:busy?null:()=>load(more:true),child:const Text('Carregar mais')),
    ]));
  }
}
class DirectPage extends StatefulWidget{
  final Session session;
  final String id,peer,peerName;
  final VoidCallback onClose;
  const DirectPage({super.key,required this.session,required this.id,required this.peer,this.peerName='',required this.onClose});
  @override State<DirectPage> createState()=>_DirectPageState();
}
class _DirectPageState extends State<DirectPage>{
  late final api=MessengerApi(widget.session);
  final composer=TextEditingController();
  List<Json> items=[];
  String? cursor,error,notice;
  bool busy=false,writing=false;
  late final RefreshHints hints;
  bool browsingHistory=false;
  @override void initState(){super.initState();load();hints=RefreshHints(widget.session.realtime,(e)=>e.type=='ready'||(e.type=='direct.changed'&&e.resourceId==widget.id),(){if(mounted&&!busy&&!writing&&!browsingHistory&&widget.session.isForeground){load();}});}
  @override void dispose(){hints.dispose();composer.dispose();super.dispose();}
  Future<void> load({bool more=false})async{
    if(busy){return;}
    setState((){busy=true;error=null;});
    try{
      final result=await api.directMessages(widget.id,cursor:more?cursor:null);
      final rows=asList(result['items']);
      if(!mounted){return;}
      setState((){
        final ids=items.map((x)=>x['id']).toSet();
        items=more?[...items,...rows.where((x)=>!ids.contains(x['id']))]:rows;
        cursor=result['nextCursor']?.toString();browsingHistory=more;
      });
    }catch(e){if(mounted){setState((){items=[];cursor=null;error=errorText(e);});}}
    finally{if(mounted){setState(()=>busy=false);}}
  }
  Future<void> send()async{
    if(writing||busy||composer.text.trim().isEmpty){return;}
    setState((){writing=true;notice=null;error=null;});
    try{await api.sendDirect(widget.id,composer.text);if(!mounted){return;}composer.clear();await load();}
    catch(e){if(mounted){setState(()=>error='${errorText(e)} Atualize antes de reenviar.');}}
    finally{if(mounted){setState(()=>writing=false);}}
  }
  Future<void> markRead()async{
    if(items.isEmpty||busy||writing){return;}
    setState((){writing=true;notice=null;error=null;});
    try{await api.readDirect(widget.id,items.first['id'].toString());if(mounted){setState(()=>notice='Leitura registrada.');}}
    catch(e){if(mounted){setState(()=>error=errorText(e));}}
    finally{if(mounted){setState(()=>writing=false);}}
  }
  @override Widget build(BuildContext context)=>Column(children:[
    Row(children:[IconButton(onPressed:writing?null:widget.onClose,icon:const Icon(Icons.arrow_back),tooltip:'Voltar'),Expanded(child:Text(widget.peerName.isNotEmpty?widget.peerName:widget.peer.isEmpty?'Conversa privada':profileLabel(widget.session,widget.peer),maxLines:2,overflow:TextOverflow.ellipsis)),IconButton(onPressed:busy||writing?null:()=>load(),icon:const Icon(Icons.refresh),tooltip:'Atualizar')]),
    if(error!=null)Text(error!),if(notice!=null)Text(notice!),if(busy)const LinearProgressIndicator(),
    if(browsingHistory)const Text('Histórico aberto. Atualize para voltar às mensagens recentes.'),
    Expanded(child:ListView(reverse:true,padding:const EdgeInsets.all(12),children:[
      for(final m in items)Align(alignment:m['profileId']==widget.session.selectedProfile?Alignment.centerRight:Alignment.centerLeft,child:Card(child:Padding(padding:const EdgeInsets.all(12),child:Column(crossAxisAlignment:CrossAxisAlignment.start,mainAxisSize:MainAxisSize.min,children:[Text(field(m,'text')),Text(dateLabel(field(m,'createdAt')),style:Theme.of(context).textTheme.bodySmall)])))),
      if(cursor!=null)OutlinedButton(onPressed:busy||writing?null:()=>load(more:true),child:const Text('Mensagens anteriores')),
      if(!busy&&items.isEmpty&&error==null)const Center(child:Text('Nenhuma mensagem.')),
    ])),
    TextButton(onPressed:items.isEmpty||busy||writing?null:markRead,child:const Text('Marcar mensagens exibidas como lidas')),
    Padding(padding:const EdgeInsets.all(8),child:Row(children:[
      Expanded(child:TextField(controller:composer,enabled:!busy&&!writing,minLines:1,maxLines:3,maxLength:4000,decoration:const InputDecoration(hintText:'Mensagem'))),
      IconButton(onPressed:busy||writing?null:send,icon:const Icon(Icons.send),tooltip:'Enviar mensagem'),
    ])),
  ]);
}
