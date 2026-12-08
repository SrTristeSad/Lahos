import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/session.dart';
import 'feed_api.dart';
import 'profiles_api.dart';

String field(Json row,String key)=>row[key] is String?row[key] as String:'';
String profileLabel(Session session,String id){
  for(final p in session.profiles){
    if(id==session.selectedProfile&&p['id']==id)return field(p,'display_name');
  }
  return id.isEmpty?'Perfil indisponível':'Perfil $id';
}
String dateLabel(String raw){
  final d=DateTime.tryParse(raw)?.toLocal();
  if(d==null)return '';
  String pad(int n)=>n.toString().padLeft(2,'0');
  return '${pad(d.day)}/${pad(d.month)}/${d.year} · ${pad(d.hour)}:${pad(d.minute)}';
}
Future<bool> confirm(BuildContext context,String title,String text)async=>
  await showDialog<bool>(context:context,builder:(ctx)=>AlertDialog(title:Text(title),content:Text(text),actions:[
    TextButton(onPressed:()=>Navigator.pop(ctx,false),child:const Text('Cancelar')),
    FilledButton(onPressed:()=>Navigator.pop(ctx,true),child:const Text('Confirmar')),
  ]))??false;

class FeedScreen extends StatefulWidget{
  final Session session;
  const FeedScreen({super.key,required this.session});
  @override State<FeedScreen> createState()=>_FeedScreenState();
}
class _FeedScreenState extends State<FeedScreen>{
  late final FeedApi api=FeedApi(widget.session);
  final composer=TextEditingController(),scroll=ScrollController();
  final cursors=<String>{};
  List<Json> posts=[],blocks=[];
  String? blockCursor,blockError;
  bool blockLoading=false;
  final blockCursors=<String>{};
  String? cursor,error,notice,detailId;
  bool following=false,loading=false,writing=false,manageBlocks=false,invalidated=false,loaded=false,emptyPage=false,limitReached=false;
  static const maxPages=20;
  int pages=0;
  @override void initState(){super.initState();scroll.addListener(nearEnd);load();}
  @override void dispose(){scroll.removeListener(nearEnd);scroll.dispose();composer.dispose();super.dispose();}
  void nearEnd(){
    // Do not spin on an empty filtered page or retry a failed request
    // automatically. The explicit continuation button remains available.
    if(!scroll.hasClients||detailId!=null||loading||writing||error!=null||emptyPage||cursor==null||limitReached)return;
    if(scroll.position.extentAfter<320){load(more:true);}
  }
  void reset(){
    posts=[];cursor=null;pages=0;cursors.clear();emptyPage=false;limitReached=false;loaded=false;
  }
  bool get canRead=>widget.session.isForeground&&widget.session.phase==Phase.ready;
  Future<void> load({bool more=false})async{
    if(loading||!canRead||(more&&(cursor==null||limitReached)))return;
    final requested=more?cursor:null,owner=widget.session.selectedProfile,mode=following;
    setState((){loading=true;error=null;});
    try{
      final page=await api.list(following:mode,cursor:requested);
      final raw=asList(page['items']);
      final next=page['nextCursor'];
      if(raw.length>20||raw.any((row)=>!FeedApi.validId(field(row,'id'))||!FeedApi.validId(field(row,'profileId')))|| 
         (next!=null&&(next is! String||!FeedApi.validId(next)||next==requested||(more&&cursors.contains(next))))){throw const ApiError(0);}
      final rows=await namedRows(widget.session,raw,requireCurrent:true);
      if(!mounted||!canRead||owner!=widget.session.selectedProfile||mode!=following)return;
      setState((){
        if(!more)reset();
        final known=posts.map((x)=>x['id']).toSet();
        posts=[...posts,...rows.where((x)=>known.add(x['id']))];
        cursor=next as String?;
        if(cursor!=null)cursors.add(cursor!);
        pages++;loaded=true;emptyPage=rows.isEmpty;
        limitReached=pages>=maxPages&&cursor!=null;
      });
    }catch(e){
      if(mounted){
        setState((){
          // Only retain previously loaded content on a known temporary
          // server/capacity failure of a continuation, never on permission
          // loss, ambiguous stale-session responses or explicit refresh.
          final temporary=e is ApiError&&(e.status==429||e.status>=500);
          if(!more||!temporary||!canRead||owner!=widget.session.selectedProfile)reset();
          error=errorText(e);
        });
      }
    }finally{if(mounted)setState(()=>loading=false);}
  }
  Future<void> publish()async{
    if(writing||loading||composer.text.trim().isEmpty)return;
    setState((){writing=true;error=null;notice=null;});
    try{
      final created=await api.publish(composer.text);
      if(!mounted||!canRead)return;
      composer.clear();
      if(!loaded||!FeedApi.validId(field(created,'id'))||field(created,'profileId')!=widget.session.selectedProfile){
        await load();
      }else{
        setState((){
          posts=[{...created,'likes':0,'liked':false,'comments':0},...posts.where((row)=>row['id']!=created['id'])];
          if(posts.length>400){posts=posts.take(400).toList();limitReached=true;}
          emptyPage=false;
        });
      }
      if(mounted)setState(()=>notice='Publicação criada.');
    }catch(e){if(mounted)setState(()=>error='${errorText(e)} Atualize o feed antes de tentar publicar novamente.');}
    finally{if(mounted)setState(()=>writing=false);}
  }
  Future<void> loadBlocks({bool more=false})async{
    if(blockLoading||!canRead||!manageBlocks||(more&&blockCursor==null))return;
    final owner=widget.session.selectedProfile,requested=more?blockCursor:null;
    setState((){blockLoading=true;blockError=null;if(!more){blocks=[];blockCursor=null;blockCursors.clear();}});
    try{
      final page=await api.blocks(cursor:requested);
      final rows=asList(page['items']),next=page['nextCursor'];
      if(rows.length>20||rows.any((r)=>!FeedApi.validId(field(r,'blockId'))||(r['targetProfileId']!=null&&!FeedApi.validId(field(r,'targetProfileId')))||DateTime.tryParse(field(r,'createdAt'))==null)||
        (next!=null&&(next is! String||!FeedApi.validId(next)||next==requested||blockCursors.contains(next))))throw const ApiError(0);
      if(!mounted||!canRead||!manageBlocks||owner!=widget.session.selectedProfile)return;
      setState((){
        final known=blocks.map((r)=>r['blockId']).toSet();
        blocks=[...blocks,...rows.where((r)=>known.add(r['blockId']))];
        blockCursor=next as String?;
        if(blockCursor!=null)blockCursors.add(blockCursor!);
      });
    }catch(e){if(mounted)setState((){
      if(!canRead||owner!=widget.session.selectedProfile||(e is ApiError&&(e.status==401||e.status==403))){blocks=[];blockCursor=null;blockCursors.clear();}
      blockError=errorText(e);
    });}
    finally{if(mounted)setState(()=>blockLoading=false);}
  }
  Future<void> unblock(Json row)async{
    final id=field(row,'blockId');
    if(writing||loading||blockLoading||!FeedApi.validId(id))return;
    final owner=widget.session.selectedProfile;
    if(!await confirm(context,'Desbloquear perfil','Remover o bloqueio da conta associada a este perfil?')||!mounted||!canRead||owner!=widget.session.selectedProfile||writing||blockLoading)return;
    setState((){writing=true;blockError=null;notice=null;reset();});
    try{
      await api.removeBlock(id);
      if(!mounted||!canRead||owner!=widget.session.selectedProfile)return;
      setState((){blocks=blocks.where((r)=>r['blockId']!=id).toList();notice='Bloqueio removido.';});
      await load();
    }catch(e){if(mounted){setState(()=>blockError=errorText(e));await loadBlocks();}}
    finally{if(mounted)setState(()=>writing=false);}
  }
  void updatePost(Json value){
    final id=field(value,'id');
    if(!mounted||!canRead||!FeedApi.validId(id))return;
    setState(()=>posts=posts.map((row)=>row['id']==id?{...row,...value}:row).toList());
  }
  bool validEngagement(Json row)=>row['likes'] is int&&(row['likes'] as int)>=0&&row['liked'] is bool&&row['comments'] is int&&(row['comments'] as int)>=0;
  bool ownsPost(Json row)=>api.publicProfile&&field(row,'profileId')==widget.session.selectedProfile;
  Future<void> changeCard(Json row,Future<Json> Function() operation)async{
    if(writing||loading||!canRead)return;
    final id=field(row,'id'),owner=widget.session.selectedProfile;
    setState((){writing=true;error=null;notice=null;});
    try{
      final value=await operation();
      if(!mounted||!canRead||owner!=widget.session.selectedProfile)return;
      if(field(value,'id')!=id||field(value,'profileId')!=field(row,'profileId')||!validEngagement(value)){throw const ApiError(0);}
      updatePost(value);
    }catch(e){
      if(!mounted)return;
      setState((){
        if(!canRead||owner!=widget.session.selectedProfile||(e is ApiError&&(e.status==401||e.status==403))){reset();}
        else if(e is ApiError&&e.status==404){posts=posts.where((p)=>p['id']!=id).toList();}
        else{
          // A request may have committed before the response was lost.
          // Hide counters and require fresh data instead of guessing.
          posts=posts.map((p)=>p['id']==id?{...p,'likes':null,'liked':null,'comments':null}:p).toList();
        }
      });
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content:Text('${errorText(e)} Consulte o estado atual antes de repetir.')));
    }finally{if(mounted)setState(()=>writing=false);}
  }
  Future<void> toggleLike(Json row)=>changeCard(row,()async{
    final id=field(row,'id');
    await api.like(id,row['liked']!=true);
    return api.detail(id);
  });
  Future<void> editCard(Json row)async{
    if(!ownsPost(row)||loading||writing)return;
    final text=await showDialog<String>(context:context,builder:(_)=>_EditPostDialog(initial:field(row,'text')));
    if(text==null||!mounted||!ownsPost(row))return;
    await changeCard(row,()=>api.edit(field(row,'id'),text));
  }
  void openPost(String id){
    if(loading||writing||!FeedApi.validId(id))return;
    setState((){detailId=id;invalidated=false;});
  }
  void closePost(){
    final reload=invalidated;
    setState((){detailId=null;invalidated=false;if(reload)reset();});
    if(reload)load();
  }
  Widget header(BuildContext context)=>Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
      Row(children:[Expanded(child:Text('Feed',style:Theme.of(context).textTheme.headlineSmall)),IconButton(onPressed:loading||writing?null:()=>load(),tooltip:'Atualizar feed',icon:const Icon(Icons.refresh))]),
      Text('Interagindo como ${profileLabel(widget.session,widget.session.selectedProfile??'')}'),
      if(api.publicProfile)Padding(padding:const EdgeInsets.symmetric(vertical:12),child:SegmentedButton<bool>(
        segments:const [ButtonSegment(value:false,label:Text('Todos')),ButtonSegment(value:true,label:Text('Seguindo'))],
        selected:{following},onSelectionChanged:loading||writing?null:(v){
          if(v.first==following)return;
          setState((){following=v.first;reset();notice=null;});if(scroll.hasClients)scroll.jumpTo(0);load();
        },
      )),
      if(api.publicProfile&&!following)Card(child:Padding(padding:const EdgeInsets.all(12),child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
        TextField(controller:composer,enabled:!writing,minLines:2,maxLines:5,maxLength:5000,decoration:const InputDecoration(hintText:'O que você quer compartilhar?',border:OutlineInputBorder())),
        FilledButton(onPressed:writing||loading?null:publish,child:const Text('Publicar')),
      ]))) else if(!api.publicProfile)const Text('Perfis alternativos podem comentar e curtir. Publicações pessoais usam o perfil público.'),
      TextButton(onPressed:writing||blockLoading?null:(){
        setState(()=>manageBlocks=!manageBlocks);
        if(manageBlocks){loadBlocks();}else{setState((){blocks=[];blockCursor=null;blockError=null;blockCursors.clear();});}
      },child:Text(manageBlocks?'Fechar bloqueios':'Gerenciar bloqueios')),
      if(manageBlocks)Card(child:Padding(padding:const EdgeInsets.all(12),child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
        const Text('Contas bloqueadas',style:TextStyle(fontWeight:FontWeight.bold)),
        const Text('O bloqueio vale para a conta inteira, sem revelar seus outros perfis.'),
        if(blockLoading)const LinearProgressIndicator(),
        if(blockError!=null)Text(blockError!),
        if(!blockLoading&&blockError==null&&blocks.isEmpty)const Text('Nenhuma conta bloqueada.'),
        for(final row in blocks)ListTile(
          key:ValueKey(field(row,'blockId')),
          leading:const Icon(Icons.block),
          title:Text(field(row,'targetProfileId').isEmpty?'Bloqueio antigo':'Perfil ${field(row,'targetProfileId').split('-').last}'),
          subtitle:Text(dateLabel(field(row,'createdAt'))),
          trailing:TextButton(onPressed:writing||loading||blockLoading?null:()=>unblock(row),child:const Text('Desbloquear')),
        ),
        if(blockError!=null)OutlinedButton(onPressed:writing||blockLoading?null:()=>loadBlocks(),child:const Text('Atualizar bloqueios'))
        else if(blockCursor!=null)OutlinedButton(onPressed:writing||blockLoading?null:()=>loadBlocks(more:true),child:const Text('Mais bloqueios')),
      ]))),
      if(notice!=null)Text(notice!),
  ]);
  Widget card(BuildContext context,Json post)=>Card(key:ValueKey(field(post,'id')),child:Padding(padding:const EdgeInsets.all(14),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
        Row(children:[const CircleAvatar(child:Icon(Icons.person_outline)),const SizedBox(width:10),Expanded(child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[Text(resolvedName(post,profileLabel(widget.session,field(post,'profileId'))),style:const TextStyle(fontWeight:FontWeight.w600)),Text(dateLabel(field(post,'createdAt'))+(post['editedAt'] is String?' · editada':''),style:Theme.of(context).textTheme.bodySmall)])),PopupMenuButton<String>(tooltip:'Opções da publicação',enabled:!loading&&!writing,onSelected:(value){if(value=='edit'){editCard(post);}else{openPost(field(post,'id'));}},itemBuilder:(_)=>[if(ownsPost(post))const PopupMenuItem(value:'edit',child:Text('Editar publicação')),const PopupMenuItem(value:'detail',child:Text('Ver detalhes e opções'))])]),
        const SizedBox(height:12),Text(field(post,'text')),const SizedBox(height:8),
        if(validEngagement(post))Wrap(spacing:6,children:[
          TextButton.icon(onPressed:loading||writing?null:()=>toggleLike(post),icon:Icon(post['liked']==true?Icons.favorite:Icons.favorite_border),label:Text('${post['likes']} · ${post['liked']==true?'Descurtir':'Curtir'}')),
          TextButton.icon(onPressed:loading||writing?null:()=>openPost(field(post,'id')),icon:const Icon(Icons.chat_bubble_outline),label:Text('${post['comments']} comentários')),
        ])else TextButton.icon(onPressed:loading||writing?null:()=>changeCard(post,()=>api.detail(field(post,'id'))),icon:const Icon(Icons.refresh),label:const Text('Consultar interações')),
        TextButton(onPressed:loading||writing?null:()=>openPost(field(post,'id')),child:const Text('Ver publicação e comentários')),
  ])));
  Widget footer(BuildContext context)=>Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
    if(loading)const Padding(padding:EdgeInsets.all(12),child:LinearProgressIndicator()),
    if(error!=null)Padding(padding:const EdgeInsets.all(12),child:Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error))),
    if(!loading&&error==null&&posts.isEmpty)Padding(padding:const EdgeInsets.all(16),child:Text(cursor==null?'Nenhuma publicação nesta página.':'Nenhuma publicação visível nesta página. Você pode continuar.')),
    if(limitReached)...[
      const Text('Limite de leitura desta sessão do feed atingido. Atualize para voltar ao início.'),
      OutlinedButton(onPressed:loading||writing?null:()=>load(),child:const Text('Atualizar feed')),
    ]else if(cursor!=null)
      OutlinedButton(onPressed:loading||writing?null:()=>load(more:true),child:Text(error==null?'Carregar mais':'Tentar novamente'))
    else if(error!=null)
      OutlinedButton(onPressed:loading||writing?null:()=>load(),child:const Text('Tentar novamente')),
  ]);
  @override Widget build(BuildContext context){
    // Keep the same scrollable mounted while a detail is open; the list
    // is neither visible nor interactive. Do not retain across profile/tab.
    return IndexedStack(index:detailId==null?0:1,children:[
      RefreshIndicator(onRefresh:()=>writing?Future<void>.value():load(),child:ListView.builder(
        controller:scroll,physics:const AlwaysScrollableScrollPhysics(),padding:const EdgeInsets.all(12),itemCount:posts.length+2,
        itemBuilder:(context,index)=>index==0?header(context):index==posts.length+1?footer(context):card(context,posts[index-1]),
      )),
      if(detailId!=null)PostDetail(key:ValueKey(detailId),session:widget.session,id:detailId!,onClose:closePost,onInvalidate:()=>invalidated=true,onUpdated:updatePost),
    ]);
  }
}
class PostDetail extends StatefulWidget{
  final Session session;
  final String id;
  final VoidCallback onClose,onInvalidate;
  final ValueChanged<Json>? onUpdated;
  const PostDetail({super.key,required this.session,required this.id,required this.onClose,required this.onInvalidate,this.onUpdated});
  @override State<PostDetail> createState()=>_PostDetailState();
}
class _PostDetailState extends State<PostDetail>{
  late final FeedApi api=FeedApi(widget.session);
  final composer=TextEditingController();
  Json? post;
  List<Json> comments=[];
  String? cursor,error,notice;
  bool loading=false,writing=false;
  @override void initState(){super.initState();load();}
  @override void dispose(){composer.dispose();super.dispose();}
  Future<void> load({bool more=false})async{
    if(loading)return;
    setState((){loading=true;error=null;});
    try{
      final current=(await namedRows(widget.session,[await api.detail(widget.id)],requireCurrent:true)).single;
      final page=await api.comments(widget.id,cursor:more?cursor:null);
      final rows=await namedRows(widget.session,asList(page['items']),requireCurrent:true);
      if(!mounted)return;
      setState((){
        post=current;
        final known=comments.map((x)=>x['id']).toSet();
        comments=more?[...comments,...rows.where((x)=>!known.contains(x['id']))]:rows;
        cursor=page['nextCursor'] is String?page['nextCursor'] as String:null;
      });
      widget.onUpdated?.call(current);
    }catch(e){if(mounted){setState((){
      final temporary=e is ApiError&&(e.status==429||e.status>=500);
      if(!more||!temporary){post=null;comments=[];cursor=null;}
      if(e is ApiError&&(e.status==401||e.status==403||e.status==404)){widget.onInvalidate();}
      error=errorText(e);
    });}}
    finally{if(mounted)setState(()=>loading=false);}
  }
  Future<void> action(Future<void> Function() fn,{String? success,bool close=false,bool clear=false,bool reload=true})async{
    if(writing||loading)return;
    setState((){writing=true;error=null;notice=null;});
    try{
      await fn();if(!mounted)return;
      if(clear)composer.clear();
      if(close){widget.onClose();return;}
      if(reload)await load();
      if(mounted)setState(()=>notice=success);
    }catch(e){if(mounted)setState(()=>error='${errorText(e)} Consulte o estado atual antes de repetir.');}
    finally{if(mounted)setState(()=>writing=false);}
  }
  Future<void> report({String? commentId})async{
    if(writing||loading)return;
    final category=await showDialog<String>(context:context,builder:(_)=>const _ReportDialog());
    if(category==null||!mounted)return;
    await action(()=>api.report(widget.id,category,commentId:commentId),success:'Denúncia recebida para análise.',reload:false);
  }
  Future<void> block(String target)async{
    if(!await confirm(context,'Bloquear perfil','O bloqueio vale para a conta associada a esse perfil. Deseja continuar?')||!mounted)return;
    widget.onInvalidate();
    await action(()=>api.block(target,true),close:true);
  }
  Future<void> remove({String? commentId})async{
    if(!await confirm(context,'Excluir conteúdo','Deseja retirar este conteúdo?')||!mounted)return;
    if(commentId==null)widget.onInvalidate();
    await action(()=>commentId==null?api.removePost(widget.id):api.removeComment(commentId),close:commentId==null);
  }
  @override Widget build(BuildContext context){
    final p=post;
    final disabled=writing||loading;
    final author=p==null?'':field(p,'profileId');
    final own=widget.session.profiles.any((x)=>x['id']==author);
    return ListView(padding:const EdgeInsets.all(12),children:[
      Row(children:[IconButton(onPressed:writing?null:widget.onClose,icon:const Icon(Icons.arrow_back),tooltip:'Voltar ao feed'),const Expanded(child:Text('Publicação')),IconButton(onPressed:disabled?null:()=>load(),icon:const Icon(Icons.refresh),tooltip:'Atualizar publicação')]),
      if(error!=null)Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error)),
      if(notice!=null)Text(notice!),if(loading)const LinearProgressIndicator(),
      if(p!=null)...[
        Card(child:Padding(padding:const EdgeInsets.all(14),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
          Text(resolvedName(p,profileLabel(widget.session,author)),style:const TextStyle(fontWeight:FontWeight.bold)),Text(dateLabel(field(p,'createdAt'))),const SizedBox(height:12),Text(field(p,'text')),
          Wrap(spacing:6,children:[
            if(p['liked'] is bool&&p['likes'] is int)TextButton.icon(onPressed:disabled?null:()=>action(()=>api.like(widget.id,p['liked']!=true)),icon:Icon(p['liked']==true?Icons.favorite:Icons.favorite_border),label:Text('${p['likes']} · ${p['liked']==true?'Descurtir':'Curtir'}')),
            TextButton(onPressed:disabled?null:()=>report(),child:const Text('Denunciar')),
            if(own)TextButton(onPressed:disabled?null:()=>remove(),child:const Text('Excluir')),
            if(!own&&FeedApi.validId(author))...[
              TextButton(onPressed:disabled?null:()=>block(author),child:const Text('Bloquear')),
              if(api.publicProfile)...[
                TextButton(onPressed:disabled?null:()=>action((){widget.onInvalidate();return api.follow(author,true);},success:'Perfil seguido.',reload:false),child:const Text('Seguir')),
                TextButton(onPressed:disabled?null:()=>action((){widget.onInvalidate();return api.follow(author,false);},success:'Perfil não seguido.',reload:false),child:const Text('Deixar de seguir')),
              ],
            ],
          ]),
        ]))),
        const SizedBox(height:12),Text('Comentários',style:Theme.of(context).textTheme.titleLarge),
        TextField(controller:composer,enabled:!disabled,minLines:1,maxLines:4,maxLength:2000,decoration:const InputDecoration(labelText:'Escreva um comentário')),
        FilledButton(onPressed:disabled?null:(){if(composer.text.trim().isNotEmpty)action(()=>api.comment(widget.id,composer.text),clear:true,success:'Comentário enviado.');},child:const Text('Comentar')),
        if(!loading&&comments.isEmpty)const Text('Nenhum comentário nesta página.'),
        for(final c in comments)Card(child:Padding(padding:const EdgeInsets.all(12),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
          Text(resolvedName(c,profileLabel(widget.session,field(c,'profileId'))),style:const TextStyle(fontWeight:FontWeight.w600)),Text(field(c,'text')),Text(dateLabel(field(c,'createdAt'))),
          Wrap(children:[
            TextButton(onPressed:disabled?null:()=>report(commentId:field(c,'id')),child:const Text('Denunciar')),
            if(widget.session.profiles.any((x)=>x['id']==c['profileId']))TextButton(onPressed:disabled?null:()=>remove(commentId:field(c,'id')),child:const Text('Excluir')),
          ]),
        ]))),
        if(cursor!=null)OutlinedButton(onPressed:disabled?null:()=>load(more:true),child:const Text('Mais comentários')),
      ],
    ]);
  }
}
class _EditPostDialog extends StatefulWidget{
  final String initial;
  const _EditPostDialog({required this.initial});
  @override State<_EditPostDialog> createState()=>_EditPostDialogState();
}
class _EditPostDialogState extends State<_EditPostDialog>{
  late String value=widget.initial;
  @override Widget build(BuildContext context)=>AlertDialog(
    title:const Text('Editar publicação'),
    content:SingleChildScrollView(child:TextFormField(initialValue:value,minLines:3,maxLines:8,maxLength:5000,onChanged:(text)=>setState(()=>value=text),decoration:const InputDecoration(labelText:'Texto da publicação'))),
    actions:[
      TextButton(onPressed:()=>Navigator.pop(context),child:const Text('Cancelar')),
      FilledButton(onPressed:value.trim().isEmpty||value.length>5000||value.trim()==widget.initial?null:()=>Navigator.pop(context,value.trim()),child:const Text('Salvar')),
    ],
  );
}
class _ReportDialog extends StatefulWidget{
  const _ReportDialog();
  @override State<_ReportDialog> createState()=>_ReportDialogState();
}
class _ReportDialogState extends State<_ReportDialog>{
  String? selected;
  static const categories={'spam':'Spam','harassment':'Assédio','illegal':'Conteúdo ilegal','nonconsensual':'Conteúdo não consensual','underage':'Envolvimento de menores','other':'Outro motivo'};
  @override Widget build(BuildContext context)=>AlertDialog(title:const Text('Denunciar conteúdo'),content:Column(mainAxisSize:MainAxisSize.min,crossAxisAlignment:CrossAxisAlignment.stretch,children:[
    const Text('Selecione o motivo. A denúncia será analisada, sem penalidade automática.'),
    const SizedBox(height:12),
    DropdownButton<String>(isExpanded:true,value:selected,hint:const Text('Motivo'),items:categories.entries.map((e)=>DropdownMenuItem(value:e.key,child:Text(e.value))).toList(),onChanged:(v)=>setState(()=>selected=v)),
  ]),actions:[TextButton(onPressed:()=>Navigator.pop(context),child:const Text('Cancelar')),FilledButton(onPressed:selected==null?null:()=>Navigator.pop(context,selected),child:const Text('Enviar denúncia'))]);
}
