import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/session.dart';
import '../core/refresh_hints.dart';
import 'feed.dart' show field,profileLabel,dateLabel,confirm;
import 'channels.dart' show reportReason;
import 'feed_api.dart';
import 'messenger_api.dart';
import 'profiles_api.dart';

const participation={'pending':'Aguardando aprovação','rejected':'Apresentação rejeitada','approved':'Aprovada','not_required':'Livre'};
const roles={'owner':'Proprietário','admin':'Administrador','member':'Membro'};
const modes={'free':'Livre','review':'Revisar mensagens','media_review':'Revisar mídias'};
const collectionKinds={'text':'Texto','keyword':'Palavra-chave','highlights':'Destaques','photo':'Fotos','video':'Vídeos','media':'Mídias'};
const viewNames={'messages':'Geral','highlights':'Destaques','presentations':'Apresentações','my-pending':'Minhas pendências','collections':'Coleções','moderation/presentations':'Revisar apresentações','moderation/messages':'Revisar mensagens','settings':'Configurações','replies':'Respostas','collection':'Coleção'};

class GroupPage extends StatefulWidget{
  final Session session;
  final String id,name;
  final VoidCallback onClose;
  const GroupPage({super.key,required this.session,required this.id,required this.name,required this.onClose});
  @override State<GroupPage> createState()=>_GroupPageState();
}
class _GroupPageState extends State<GroupPage>{
  late final api=MessengerApi(widget.session);
  final composer=TextEditingController(),target=TextEditingController(),collectionName=TextEditingController(),keyword=TextEditingController();
  Json? settings,parent,collection;
  List<Json> items=[];
  String view='messages',collectionKind='text';
  String? cursor,error,notice;
  bool busy=false,writing=false,requirePresentation=false;
  String moderationMode='free';
  bool get accepted=>['approved','not_required'].contains(settings?['presentationState']);
  bool get moderator=>['owner','admin'].contains(settings?['role']);
  bool get owner=>settings?['role']=='owner';
  bool get disabled=>busy||writing;
  late final RefreshHints hints;
  bool browsingHistory=false;
  @override void initState(){super.initState();load();hints=RefreshHints(widget.session.realtime,(e)=>e.type=='ready'||(e.type=='group.changed'&&e.resourceId==widget.id),(){if(mounted&&!disabled&&!browsingHistory&&widget.session.isForeground&&['messages','highlights','replies','collection'].contains(view)){load();}});}
  @override void dispose(){hints.dispose();widget.session.realtime.watchGroup(null);composer.dispose();target.dispose();collectionName.dispose();keyword.dispose();super.dispose();}
  List<String> choices(bool mod)=>['messages','highlights','presentations','my-pending','collections',if(mod)...['moderation/presentations','moderation/messages','settings']];
  Future<void> load({bool more=false})async{
    if(busy){return;}
    setState((){busy=true;error=null;});
    try{
      final current=await api.settings(widget.id);
      final allowed=['approved','not_required'].contains(current['presentationState']);
      final mod=['owner','admin'].contains(current['role']);
      var selected=view;
      if(!choices(mod).contains(selected)&&selected!='replies'&&selected!='collection'){selected='messages';}
      Json page={'items':[]};
      if(allowed){
        switch(selected){
          case 'messages':
          case 'highlights':
          case 'replies':
          case 'collection':
            page=await api.messages(widget.id,cursor:more?cursor:null,highlights:selected=='highlights',parent:selected=='replies'?field(parent??{},'id'):null,collection:selected=='collection'?field(collection??{},'id'):null);
            break;
          case 'collections':
            page=await api.collections(widget.id);
            break;
          case 'settings':
            break;
          default:
            page=await api.queue(widget.id,selected);
        }
      }
      final rows=asList(page['items']);
      // The standard edition never renders media messages or their captions.
      final filtered=await namedRows(widget.session,rows.where((r)=>r['mediaKind']==null).toList());
      if(!mounted){return;}
      setState((){
        settings=current;view=selected;
        requirePresentation=current['presentationRequired']==true;
        moderationMode=modes.containsKey(current['moderationMode'])?current['moderationMode'] as String:'free';
        final ids=items.map((x)=>x['id']).toSet();
        items=more?[...items,...filtered.where((x)=>!ids.contains(x['id']))]:filtered;
        cursor=page['nextCursor'] is String?page['nextCursor'] as String:null;browsingHistory=more;
      });
      widget.session.realtime.watchGroup(allowed?widget.id:null);
    }catch(e){if(mounted){widget.session.realtime.watchGroup(null);setState((){settings=null;items=[];cursor=null;parent=null;collection=null;view='messages';error=errorText(e);});}}
    finally{if(mounted){setState(()=>busy=false);}}
  }
  void select(String next,{Json? reply,Json? selectedCollection}){
    if(disabled){return;}
    setState((){view=next;parent=reply;collection=selectedCollection;items=[];cursor=null;browsingHistory=false;notice=null;composer.clear();});
    load();
  }
  Future<void> action(Future<void> Function() work,String success,{bool reload=true,bool close=false})async{
    if(disabled){return;}
    setState((){writing=true;error=null;notice=null;});
    try{
      await work();
      if(!mounted){return;}
      if(close){widget.onClose();return;}
      if(reload){await load();}
      if(mounted){setState(()=>notice=success);}
    }catch(e){if(mounted){setState(()=>error='${errorText(e)} Confira o estado antes de repetir.');}}
    finally{if(mounted){setState(()=>writing=false);}}
  }
  Future<void> sendMessage()async{
    if(disabled||composer.text.trim().isEmpty||!accepted){return;}
    setState((){writing=true;error=null;notice=null;});
    try{
      final reply=await api.sendGroup(widget.id,composer.text,parent:view=='replies'?field(parent??{},'id'):null);
      if(!mounted){return;}
      composer.clear();
      await load();
      if(mounted){setState(()=>notice=reply['reviewState']=='pending'?'Mensagem enviada para aprovação.':'Mensagem enviada.');}
    }catch(e){if(mounted){setState(()=>error='${errorText(e)} Atualize antes de reenviar.');}}
    finally{if(mounted){setState(()=>writing=false);}}
  }
  Future<void> sendPresentation()async{
    if(composer.text.trim().isEmpty){return;}
    await action(()async{await api.presentation(widget.id,composer.text);if(mounted){composer.clear();}},'Apresentação enviada para análise.');
  }
  Future<void> review(Json row,bool presentation,String decision)async{
    if(!await confirm(context,decision=='approved'?'Aprovar':'Rejeitar','Confirmar esta decisão sobre o item exibido?')||!mounted){return;}
    await action(()=>api.review(widget.id,field(row,presentation?'profileId':'id'),presentation,decision,original:presentation?field(row,'text'):null),'Decisão registrada.');
  }
  Future<void> report(Json row)async{
    final reason=await reportReason(context);
    if(reason==null||!mounted){return;}
    await action(()=>api.report(widget.id,field(row,'id'),reason),'Denúncia recebida.',reload:false);
  }
  Future<void> memberAction(String type)async{
    final id=target.text.trim();
    if(!FeedApi.validId(id)){setState(()=>error='Informe um ID de perfil válido.');return;}
    if(!await confirm(context,'Alterar participação','Aplicar esta ação ao membro indicado?')||!mounted){return;}
    await action(()=>type=='ban'||type=='unban'?api.ban(widget.id,id,type=='ban'):api.role(widget.id,id,type),'Operação registrada.');
  }
  Future<void> createCollection()async{
    if(collectionName.text.trim().isEmpty){return;}
    await action(()async{
      await api.createCollection(widget.id,collectionName.text,collectionKind,collectionKind=='keyword'?keyword.text:null);
      if(mounted){collectionName.clear();keyword.clear();}
    },'Coleção criada.');
  }
  Future<void> deleteCollection(Json row)async{
    if(!await confirm(context,'Excluir coleção','Remover apenas a coleção? As mensagens originais permanecem.')||!mounted){return;}
    await action(()=>api.deleteCollection(widget.id,field(row,'id')),'Coleção excluída.');
  }
  Widget messageCard(Json m){
    final id=field(m,'id');
    final normal=['messages','highlights','replies','collection'].contains(view);
    final presentation=view=='moderation/presentations'||view=='presentations';
    final pending=view=='moderation/messages'||view=='moderation/presentations';
    return Card(child:Padding(padding:const EdgeInsets.all(12),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
      Text(resolvedName(m,profileLabel(widget.session,field(m,'profileId'))),style:const TextStyle(fontWeight:FontWeight.bold)),
      Text(field(m,'text')),
      if(field(m,'createdAt').isNotEmpty)Text(dateLabel(field(m,'createdAt')),style:Theme.of(context).textTheme.bodySmall),
      if(view=='my-pending')Text(m['reviewState']=='pending'?'Aguardando aprovação':'Rejeitada'),
      if(pending)Wrap(spacing:8,children:[
        FilledButton.tonal(onPressed:disabled?null:()=>review(m,presentation,'approved'),child:const Text('Aprovar')),
        OutlinedButton(onPressed:disabled?null:()=>review(m,presentation,'rejected'),child:const Text('Rejeitar')),
      ]),
      if(normal&&FeedApi.validId(id))Wrap(children:[
        if(m['liked'] is bool&&m['likes'] is int)TextButton.icon(onPressed:disabled?null:()=>action(()=>api.like(widget.id,id,m['liked']!=true),'Curtida atualizada.'),icon:Icon(m['liked']==true?Icons.favorite:Icons.favorite_border),label:Text('${m['likes']} · ${m['liked']==true?'Descurtir':'Curtir'}')),
        if(view!='replies'&&m['parentId']==null)TextButton(onPressed:disabled?null:()=>select('replies',reply:m),child:Text('Respostas (${m['replies']??'—'})')),
        TextButton(onPressed:disabled?null:()=>report(m),child:const Text('Denunciar')),
      ]),
      if(owner&&field(m,'profileId').isNotEmpty)SelectableText('ID: ${field(m,'profileId')}',style:Theme.of(context).textTheme.bodySmall),
    ])));
  }
  Widget settingsPanel()=>Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
    SwitchListTile(title:const Text('Exigir apresentação de novos membros'),value:requirePresentation,onChanged:disabled?null:(v)=>setState(()=>requirePresentation=v)),
    DropdownButton<String>(isExpanded:true,value:moderationMode,items:modes.entries.map((e)=>DropdownMenuItem(value:e.key,child:Text(e.value))).toList(),onChanged:disabled?null:(v){if(v!=null){setState(()=>moderationMode=v);}}),
    FilledButton(onPressed:disabled?null:()=>action(()=>api.setSettings(widget.id,requirePresentation,moderationMode),'Configurações salvas.'),child:const Text('Salvar configurações')),
    if(owner)...[
      const Divider(),const Text('Gerenciar membro por ID exato'),
      TextField(controller:target,enabled:!disabled,maxLength:36,decoration:const InputDecoration(labelText:'ID do perfil')),
      Wrap(children:[
        TextButton(onPressed:disabled?null:()=>memberAction('admin'),child:const Text('Promover')),
        TextButton(onPressed:disabled?null:()=>memberAction('member'),child:const Text('Remover cargo')),
        TextButton(onPressed:disabled?null:()=>memberAction('ban'),child:const Text('Banir')),
        TextButton(onPressed:disabled?null:()=>memberAction('unban'),child:const Text('Desbanir')),
      ]),
    ],
  ]);
  Widget collectionsPanel()=>Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
    const Text('Coleções filtram as mensagens existentes; não duplicam conteúdo. Mídias permanecem indisponíveis.'),
    if(moderator)Card(child:Padding(padding:const EdgeInsets.all(12),child:Column(children:[
      TextField(controller:collectionName,maxLength:80,enabled:!disabled,decoration:const InputDecoration(labelText:'Nome da coleção')),
      DropdownButton<String>(isExpanded:true,value:collectionKind,items:collectionKinds.entries.map((e)=>DropdownMenuItem(value:e.key,child:Text(e.value))).toList(),onChanged:disabled?null:(v){if(v!=null){setState(()=>collectionKind=v);}}),
      if(collectionKind=='keyword')TextField(controller:keyword,maxLength:80,enabled:!disabled,decoration:const InputDecoration(labelText:'Palavra-chave')),
      FilledButton(onPressed:disabled?null:createCollection,child:const Text('Criar coleção')),
    ]))),
    for(final c in items)Card(child:ListTile(title:Text(field(c,'name')),subtitle:Text(collectionKinds[c['kind']]??'Coleção'),onTap:disabled?null:()=>select('collection',selectedCollection:c),trailing:moderator?IconButton(onPressed:disabled?null:()=>deleteCollection(c),icon:const Icon(Icons.delete_outline),tooltip:'Excluir coleção'):null)),
  ]);
  @override Widget build(BuildContext context)=>ListView(padding:const EdgeInsets.all(12),children:[
    Row(children:[
      IconButton(onPressed:writing?null:widget.onClose,icon:const Icon(Icons.arrow_back),tooltip:'Voltar aos grupos'),
      Expanded(child:Text(widget.name.isEmpty?'Supergrupo':widget.name,style:Theme.of(context).textTheme.titleLarge)),
      IconButton(onPressed:disabled?null:()=>load(),icon:const Icon(Icons.refresh),tooltip:'Atualizar grupo'),
    ]),
    SelectableText('ID: ${widget.id}',style:Theme.of(context).textTheme.bodySmall),
    Text('Participando como ${profileLabel(widget.session,widget.session.selectedProfile??'')}'),
    if(error!=null)Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error)),
    if(notice!=null)Text(notice!),if(busy)const LinearProgressIndicator(),
    if(browsingHistory)const Text('Histórico aberto. Atualize para voltar às mensagens recentes.'),
    if(settings!=null)...[
      Text('${roles[settings!['role']]??'Membro'} · ${participation[settings!['presentationState']]??'Indisponível'}'),
      if(settings!['role']=='member')TextButton(onPressed:disabled?null:()async{
        if(await confirm(context,'Sair do supergrupo','Encerrar a participação deste perfil?')&&mounted){await action(()=>api.leave(widget.id),'Participação encerrada.',close:true);}
      },child:const Text('Sair do grupo')),
      if(!accepted)...[
        const Text('Envie sua apresentação e aguarde a análise. As conversas permanecem bloqueadas até a aprovação.'),
        TextField(controller:composer,enabled:!disabled,maxLength:2000,minLines:2,maxLines:5,decoration:const InputDecoration(labelText:'Sua apresentação')),
        FilledButton(onPressed:disabled?null:sendPresentation,child:const Text('Enviar apresentação')),
      ]else...[
        Wrap(spacing:6,children:[for(final option in choices(moderator))ChoiceChip(label:Text(viewNames[option]??option),selected:view==option,onSelected:disabled?null:(_)=>select(option))]),
        if(view=='settings')settingsPanel()
        else if(view=='collections')collectionsPanel()
        else...[
          if(view=='replies'||view=='collection')TextButton.icon(onPressed:disabled?null:()=>select(view=='replies'?'messages':'collections'),icon:const Icon(Icons.arrow_back),label:Text(view=='replies'?'Voltar ao Geral':'Voltar às coleções')),
          if(view=='replies'&&parent!=null)const Text('Respostas à mensagem selecionada.'),
          if(view=='collection'&&collection!=null)Text(field(collection!,'name'),style:Theme.of(context).textTheme.titleMedium),
          if(view=='messages'||view=='replies')...[
            TextField(controller:composer,enabled:!disabled,maxLength:4000,minLines:1,maxLines:4,decoration:InputDecoration(labelText:view=='replies'?'Sua resposta':'Sua mensagem')),
            FilledButton(onPressed:disabled?null:sendMessage,child:const Text('Enviar')),
          ],
          if(!busy&&items.isEmpty)const Text('Nenhum registro disponível nesta página.'),
          for(final item in items)messageCard(item),
          if(cursor!=null)OutlinedButton(onPressed:disabled?null:()=>load(more:true),child:const Text('Carregar mais')),
        ],
      ],
    ],
  ]);
}
