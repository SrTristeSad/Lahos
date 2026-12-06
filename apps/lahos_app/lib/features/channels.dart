import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/session.dart';
import 'channels_api.dart';
import 'feed.dart' show field, dateLabel, profileLabel, confirm;
import 'feed_api.dart';
import 'profiles_api.dart';

const channelLabels={'traditional':'Tradicional','video':'Vídeos','shorts':'Shorts'};
const sectionLabels={'timeline':'Timeline','community':'Comunidade','videos':'Vídeos','shorts':'Shorts','drafts':'Rascunhos'};
const reportLabels={'spam':'Spam','harassment':'Assédio','illegal':'Conteúdo ilegal','nonconsensual':'Conteúdo não consensual','underage':'Envolvimento de menores','other':'Outro motivo'};
Future<String?> reportReason(BuildContext context)=>showDialog<String>(
  context:context,builder:(ctx)=>SimpleDialog(title:const Text('Motivo da denúncia'),children:[
    for(final r in reportLabels.entries)SimpleDialogOption(onPressed:()=>Navigator.pop(ctx,r.key),child:Text(r.value)),
    SimpleDialogOption(onPressed:()=>Navigator.pop(ctx),child:const Text('Cancelar')),
  ]),
);
class ChannelsScreen extends StatefulWidget{
  final Session session;
  const ChannelsScreen({super.key,required this.session});
  @override State<ChannelsScreen> createState()=>_ChannelsScreenState();
}
class _ChannelsScreenState extends State<ChannelsScreen>{
  late final api=ChannelsApi(widget.session);
  List<Json> items=[];
  String? cursor,error,selected;
  bool busy=false;
  @override void initState(){super.initState();load();}
  Future<void> load({bool more=false})async{
    if(busy){return;}
    setState((){busy=true;error=null;});
    try{
      final page=await api.list(cursor:more?cursor:null);
      final rows=asList(page['items']);
      if(!mounted){return;}
      setState((){
        final ids=items.map((x)=>x['id']).toSet();
        items=more?[...items,...rows.where((x)=>!ids.contains(x['id']))]:rows;
        cursor=page['nextCursor'] is String?page['nextCursor'] as String:null;
      });
    }catch(e){if(mounted){setState((){items=[];cursor=null;error=errorText(e);});}}
    finally{if(mounted){setState(()=>busy=false);}}
  }
  Future<void> create()async{
    final input=await showDialog<Json>(context:context,builder:(_)=>const _CreateChannel());
    if(!mounted||input==null||busy){return;}
    setState((){busy=true;error=null;});
    try{
      final result=await api.create(field(input,'name'),field(input,'kind'));
      final id=field(result,'id');
      if(!FeedApi.validId(id)){throw const ApiError(0);}
      if(mounted){setState(()=>selected=id);}
    }catch(e){if(mounted){setState(()=>error='${errorText(e)} Atualize antes de repetir.');}}
    finally{if(mounted){setState(()=>busy=false);}}
  }
  @override Widget build(BuildContext context){
    if(selected!=null){
      return ChannelPage(key:ValueKey(selected),session:widget.session,id:selected!,onClose:(){setState(()=>selected=null);load();});
    }
    return RefreshIndicator(onRefresh:()=>load(),child:ListView(physics:const AlwaysScrollableScrollPhysics(),padding:const EdgeInsets.all(12),children:[
      Row(children:[Expanded(child:Text('Canais',style:Theme.of(context).textTheme.headlineSmall)),IconButton(onPressed:busy?null:()=>load(),icon:const Icon(Icons.refresh),tooltip:'Atualizar canais')]),
      FilledButton.icon(onPressed:busy?null:create,icon:const Icon(Icons.add),label:const Text('Criar canal')),
      if(error!=null)Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error)),
      if(busy)const LinearProgressIndicator(),
      if(!busy&&error==null&&items.isEmpty)const Text('Nenhum canal disponível nesta página.'),
      for(final c in items)Card(child:ListTile(
        leading:Icon(c['kind']=='shorts'?Icons.play_circle_outline:c['kind']=='video'?Icons.video_library_outlined:Icons.view_stream_outlined),
        title:Text(field(c,'name')),subtitle:Text(channelLabels[c['kind']]??'Canal'),trailing:const Icon(Icons.chevron_right),
        onTap:busy||!FeedApi.validId(field(c,'id'))?null:()=>setState(()=>selected=field(c,'id')),
      )),
      if(cursor!=null)OutlinedButton(onPressed:busy?null:()=>load(more:true),child:const Text('Carregar mais')),
    ]));
  }
}
class _CreateChannel extends StatefulWidget{
  const _CreateChannel();
  @override State<_CreateChannel> createState()=>_CreateChannelState();
}
class _CreateChannelState extends State<_CreateChannel>{
  final name=TextEditingController();
  String kind='traditional';
  @override void dispose(){name.dispose();super.dispose();}
  @override Widget build(BuildContext context)=>AlertDialog(title:const Text('Criar canal'),content:SingleChildScrollView(child:Column(mainAxisSize:MainAxisSize.min,children:[
    TextField(controller:name,maxLength:100,decoration:const InputDecoration(labelText:'Nome do canal')),
    DropdownButton<String>(isExpanded:true,value:kind,items:channelLabels.entries.map((e)=>DropdownMenuItem(value:e.key,child:Text(e.value))).toList(),onChanged:(v){if(v!=null){setState(()=>kind=v);}}),
    const Text('Canais de vídeos e Shorts podem ser criados, mas a publicação de mídia continua indisponível.'),
  ])),actions:[
    TextButton(onPressed:()=>Navigator.pop(context),child:const Text('Cancelar')),
    FilledButton(onPressed:(){if(name.text.trim().isNotEmpty){Navigator.pop(context,{'name':name.text,'kind':kind});}},child:const Text('Criar')),
  ]);
}
class ChannelPage extends StatefulWidget{
  final Session session;
  final String id;
  final VoidCallback onClose;
  const ChannelPage({super.key,required this.session,required this.id,required this.onClose});
  @override State<ChannelPage> createState()=>_ChannelPageState();
}
class _ChannelPageState extends State<ChannelPage>{
  late final api=ChannelsApi(widget.session);
  final title=TextEditingController(),body=TextEditingController(),banId=TextEditingController();
  Json? channel,selectedEntry;
  List<Json> items=[];
  String? section,cursor,error,notice;
  bool busy=false,writing=false,manage=false;
  @override void initState(){super.initState();load();}
  @override void dispose(){title.dispose();body.dispose();banId.dispose();super.dispose();}
  Future<void> load({bool more=false})async{
    if(busy){return;}
    setState((){busy=true;error=null;});
    try{
      final current=await api.detail(widget.id);
      final choices=ChannelsApi.sections[current['kind']];
      if(choices==null){throw const ApiError(0);}
      final owner=current['canManage']==true;
      final available=[...choices,if(owner)'drafts'];
      final nextSection=available.contains(section)?section!:choices.first;
      final page=nextSection=='drafts'?await api.drafts(widget.id):await api.entries(widget.id,nextSection,cursor:more?cursor:null);
      final rows=asList(page['items']).where((x)=>nextSection=='drafts'||x['kind']=='text').toList();
      if(!mounted){return;}
      setState((){
        channel=current;section=nextSection;
        final ids=items.map((x)=>x['id']).toSet();
        items=more?[...items,...rows.where((x)=>!ids.contains(x['id']))]:rows;
        cursor=page['nextCursor'] is String?page['nextCursor'] as String:null;
      });
    }catch(e){if(mounted){setState((){channel=null;items=[];cursor=null;error=errorText(e);});}}
    finally{if(mounted){setState(()=>busy=false);}}
  }
  Future<void> action(Future<void> Function() fn,String success,{bool clear=false,bool refresh=true})async{
    if(writing||busy){return;}
    setState((){writing=true;error=null;notice=null;});
    try{
      await fn();if(!mounted){return;}
      if(clear){title.clear();body.clear();}
      if(refresh){await load();}
      if(mounted){setState(()=>notice=success);}
    }catch(e){if(mounted){setState(()=>error='${errorText(e)} Confira o estado antes de repetir.');}}
    finally{if(mounted){setState(()=>writing=false);}}
  }
  Future<void> report()async{
    final reason=await reportReason(context);
    if(reason!=null&&mounted){await action(()=>api.report(widget.id,reason),'Denúncia recebida.',refresh:false);}
  }
  Future<void> remove(String id)async{
    if(await confirm(context,'Excluir publicação','Retirar esta publicação ou rascunho do canal?')&&mounted){
      await action(()=>api.removeEntry(widget.id,id),'Conteúdo retirado.');
    }
  }
  Future<void> ban(bool enabled)async{
    final id=banId.text.trim();
    if(!FeedApi.validId(id)){setState(()=>error='Informe um ID de comentário válido.');return;}
    if(await confirm(context,enabled?'Banir do canal':'Revogar banimento','A ação afeta a conta que criou o comentário indicado, sem revelar outros perfis.')&&mounted){
      await action(()=>api.ban(widget.id,id,enabled),enabled?'Banimento registrado.':'Banimento revogado.');
    }
  }
  @override Widget build(BuildContext context){
    final c=channel;
    if(selectedEntry!=null){
      return ChannelEntryPage(key:ValueKey(selectedEntry!['id']),session:widget.session,channelId:widget.id,entryId:field(selectedEntry!,'id'),owner:c?['canManage']==true,onClose:(){setState(()=>selectedEntry=null);load();});
    }
    final owner=c?['canManage']==true;
    final disabled=busy||writing;
    final choices=c==null?<String>[]:[...?ChannelsApi.sections[c['kind']],if(owner)'drafts'];
    final textAllowed=owner&&(section=='timeline'||section=='community');
    return ListView(padding:const EdgeInsets.all(12),children:[
      Row(children:[IconButton(onPressed:writing?null:widget.onClose,tooltip:'Voltar aos canais',icon:const Icon(Icons.arrow_back)),Expanded(child:Text(c==null?'Canal':field(c,'name'),style:Theme.of(context).textTheme.titleLarge)),IconButton(onPressed:disabled?null:()=>load(),icon:const Icon(Icons.refresh),tooltip:'Atualizar canal')]),
      if(error!=null)Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error)),
      if(notice!=null)Text(notice!),if(busy)const LinearProgressIndicator(),
      if(c!=null)...[
        Text('${channelLabels[c['kind']]??'Canal'} · ${c['subscribers']??'—'} inscritos'),
        Wrap(spacing:8,children:[
          if(owner)const Chip(label:Text('Você administra este canal')),
          if(!owner&&c['subscribed'] is bool)FilledButton(onPressed:disabled?null:()=>action(()=>api.subscribe(widget.id,c['subscribed']!=true),c['subscribed']==true?'Inscrição cancelada.':'Inscrição realizada.'),child:Text(c['subscribed']==true?'Cancelar inscrição':'Inscrever-se')),
          TextButton(onPressed:disabled?null:report,child:const Text('Denunciar canal')),
          if(owner)TextButton(onPressed:disabled?null:()=>setState(()=>manage=!manage),child:const Text('Moderação')),
        ]),
        if(owner&&manage)Card(child:Padding(padding:const EdgeInsets.all(12),child:Column(children:[
          const Text('Banimento por comentário. Guarde o ID antes de retirar o comentário; não há lista de banimentos na API.'),
          TextField(controller:banId,enabled:!disabled,maxLength:36,decoration:const InputDecoration(labelText:'ID do comentário')),
          Wrap(children:[TextButton(onPressed:disabled?null:()=>ban(true),child:const Text('Banir')),TextButton(onPressed:disabled?null:()=>ban(false),child:const Text('Revogar'))]),
        ]))),
        Wrap(spacing:8,children:[for(final name in choices)ChoiceChip(label:Text(sectionLabels[name]??name),selected:section==name,onSelected:disabled?null:(_){setState((){section=name;items=[];cursor=null;});load();})]),
        if(textAllowed)Card(child:Padding(padding:const EdgeInsets.all(12),child:Column(children:[
          TextField(controller:title,enabled:!disabled,maxLength:150,decoration:const InputDecoration(labelText:'Título (opcional)')),
          TextField(controller:body,enabled:!disabled,maxLength:5000,minLines:2,maxLines:5,decoration:const InputDecoration(labelText:'Publicação')),
          FilledButton(onPressed:disabled?null:(){if(body.text.trim().isNotEmpty){action(()=>api.publishText(widget.id,field(c,'kind'),section!,title.text,body.text),'Publicação criada.',clear:true);}},child:const Text('Publicar texto')),
        ]))),
        if(section=='videos'||section=='shorts'||section=='drafts')const Padding(padding:EdgeInsets.all(12),child:Text('Envio e reprodução de mídia indisponíveis nesta versão. Rascunhos existentes podem ser consultados pelo proprietário.')),
        if(!busy&&items.isEmpty)const Padding(padding:EdgeInsets.all(12),child:Text('Nenhum conteúdo nesta página.')),
        for(final item in items)Card(child:Padding(padding:const EdgeInsets.all(12),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
          if(field(item,'title').isNotEmpty)Text(field(item,'title'),style:const TextStyle(fontWeight:FontWeight.bold)),
          Text(field(item,'text')),Text(dateLabel(field(item,'createdAt'))),
          if(item['kind']!='text')const Text('Arquivo indisponível'),
          Wrap(children:[
            if(item['kind']=='text'&&section!='drafts')TextButton(onPressed:disabled||!FeedApi.validId(field(item,'id'))?null:()=>setState(()=>selectedEntry=item),child:const Text('Ver comentários')),
            if(owner)TextButton(onPressed:disabled?null:()=>remove(field(item,'id')),child:const Text('Excluir')),
          ]),
        ]))),
        if(cursor!=null)OutlinedButton(onPressed:disabled?null:()=>load(more:true),child:const Text('Carregar mais')),
      ],
    ]);
  }
}
class ChannelEntryPage extends StatefulWidget{
  final Session session;
  final String channelId,entryId;
  final bool owner;
  final VoidCallback onClose;
  const ChannelEntryPage({super.key,required this.session,required this.channelId,required this.entryId,required this.owner,required this.onClose});
  @override State<ChannelEntryPage> createState()=>_ChannelEntryPageState();
}
class _ChannelEntryPageState extends State<ChannelEntryPage>{
  late final api=ChannelsApi(widget.session);
  final text=TextEditingController();
  Json? entry;
  List<Json> comments=[];
  String? cursor,error,notice;
  bool busy=false,writing=false;
  @override void initState(){super.initState();load();}
  @override void dispose(){text.dispose();super.dispose();}
  Future<void> load({bool more=false})async{
    if(busy){return;}
    setState((){busy=true;error=null;});
    try{
      final current=await api.entry(widget.channelId,widget.entryId);
      if(current['kind']!='text'){throw const ApiError(404);}
      final page=await api.comments(widget.channelId,widget.entryId,cursor:more?cursor:null);
      final rows=await namedRows(widget.session,asList(page['items']));
      if(!mounted){return;}
      setState((){
        entry=current;
        final ids=comments.map((x)=>x['id']).toSet();
        comments=more?[...comments,...rows.where((x)=>!ids.contains(x['id']))]:rows;
        cursor=page['nextCursor'] is String?page['nextCursor'] as String:null;
      });
    }catch(e){if(mounted){setState((){entry=null;comments=[];cursor=null;error=errorText(e);});}}
    finally{if(mounted){setState(()=>busy=false);}}
  }
  Future<void> action(Future<void> Function() fn,String success,{bool clear=false,bool refresh=true})async{
    if(writing||busy){return;}
    setState((){writing=true;notice=null;error=null;});
    try{
      await fn();if(!mounted){return;}
      if(clear){text.clear();}
      if(refresh){await load();}
      if(mounted){setState(()=>notice=success);}
    }catch(e){if(mounted){setState(()=>error='${errorText(e)} Confira o estado antes de repetir.');}}
    finally{if(mounted){setState(()=>writing=false);}}
  }
  Future<void> report({String? comment})async{
    final reason=await reportReason(context);
    if(reason!=null&&mounted){await action(()=>api.report(widget.channelId,reason,entry:widget.entryId,comment:comment),'Denúncia recebida.',refresh:false);}
  }
  Future<void> remove(String id)async{
    if(await confirm(context,'Excluir comentário','Retirar este comentário?')&&mounted){
      await action(()=>api.removeComment(widget.channelId,widget.entryId,id),'Comentário retirado.');
    }
  }
  @override Widget build(BuildContext context){
    final e=entry,disabled=busy||writing;
    return ListView(padding:const EdgeInsets.all(12),children:[
      Row(children:[IconButton(onPressed:writing?null:widget.onClose,icon:const Icon(Icons.arrow_back),tooltip:'Voltar ao canal'),const Expanded(child:Text('Publicação do canal')),IconButton(onPressed:disabled?null:()=>load(),icon:const Icon(Icons.refresh),tooltip:'Atualizar')]),
      if(error!=null)Text(error!),if(notice!=null)Text(notice!),if(busy)const LinearProgressIndicator(),
      if(e!=null)...[
        Text(field(e,'title'),style:Theme.of(context).textTheme.titleLarge),Text(field(e,'text')),
        Wrap(children:[
          if(e['liked'] is bool&&e['likes'] is int)TextButton.icon(onPressed:disabled?null:()=>action(()=>api.like(widget.channelId,widget.entryId,e['liked']!=true),'Curtida atualizada.'),icon:Icon(e['liked']==true?Icons.favorite:Icons.favorite_border),label:Text('${e['likes']} · ${e['liked']==true?'Descurtir':'Curtir'}')),
          TextButton(onPressed:disabled?null:()=>report(),child:const Text('Denunciar')),
        ]),
        const Divider(),Text('Comentários',style:Theme.of(context).textTheme.titleLarge),
        TextField(controller:text,enabled:!disabled,maxLength:2000,minLines:1,maxLines:4,decoration:const InputDecoration(labelText:'Seu comentário')),
        FilledButton(onPressed:disabled?null:(){if(text.text.trim().isNotEmpty){action(()=>api.comment(widget.channelId,widget.entryId,text.text),'Comentário enviado.',clear:true);}},child:const Text('Comentar')),
        if(!busy&&comments.isEmpty)const Text('Nenhum comentário nesta página.'),
        for(final c in comments)Card(child:Padding(padding:const EdgeInsets.all(12),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
          Text(resolvedName(c,profileLabel(widget.session,field(c,'profileId'))),style:const TextStyle(fontWeight:FontWeight.bold)),Text(field(c,'text')),Text(dateLabel(field(c,'createdAt'))),
          if(widget.owner)SelectableText('ID: ${field(c,'id')}',style:Theme.of(context).textTheme.bodySmall),
          Wrap(children:[
            TextButton(onPressed:disabled?null:()=>report(comment:field(c,'id')),child:const Text('Denunciar')),
            if(widget.owner||widget.session.profiles.any((p)=>p['id']==c['profileId']))TextButton(onPressed:disabled?null:()=>remove(field(c,'id')),child:const Text('Excluir')),
          ]),
        ]))),
        if(cursor!=null)OutlinedButton(onPressed:disabled?null:()=>load(more:true),child:const Text('Mais comentários')),
      ],
    ]);
  }
}
