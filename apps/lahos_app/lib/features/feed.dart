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
  final composer=TextEditingController(),blockedId=TextEditingController();
  List<Json> posts=[];
  String? cursor,error,notice,detailId;
  bool following=false,loading=false,writing=false,manageBlocks=false;
  @override void initState(){super.initState();load();}
  @override void dispose(){composer.dispose();blockedId.dispose();super.dispose();}
  Future<void> load({bool more=false})async{
    if(loading)return;
    setState((){loading=true;error=null;});
    try{
      final page=await api.list(following:following,cursor:more?cursor:null);
      final rows=await namedRows(widget.session,asList(page['items']));
      if(!mounted)return;
      setState((){
        final known=posts.map((x)=>x['id']).toSet();
        posts=more?[...posts,...rows.where((x)=>!known.contains(x['id']))]:rows;
        cursor=page['nextCursor'] is String?page['nextCursor'] as String:null;
      });
    }catch(e){if(mounted)setState((){posts=[];cursor=null;error=errorText(e);});}
    finally{if(mounted)setState(()=>loading=false);}
  }
  Future<void> publish()async{
    if(writing||loading||composer.text.trim().isEmpty)return;
    setState((){writing=true;error=null;notice=null;});
    try{
      await api.publish(composer.text);
      if(!mounted)return;
      composer.clear();setState(()=>notice='Publicação criada.');await load();
    }catch(e){if(mounted)setState(()=>error='${errorText(e)} Atualize o feed antes de tentar publicar novamente.');}
    finally{if(mounted)setState(()=>writing=false);}
  }
  Future<void> unblock()async{
    final id=blockedId.text.trim();
    if(writing||loading||!FeedApi.validId(id)){setState(()=>error='Informe um ID de perfil válido.');return;}
    if(!await confirm(context,'Desbloquear perfil','Remover o bloqueio da conta associada ao ID informado?')||!mounted)return;
    setState((){writing=true;error=null;notice=null;});
    try{await api.block(id,false);if(!mounted)return;blockedId.clear();setState(()=>notice='Bloqueio removido.');await load();}
    catch(e){if(mounted)setState(()=>error=errorText(e));}
    finally{if(mounted)setState(()=>writing=false);}
  }
  @override Widget build(BuildContext context){
    if(detailId!=null){
      return PostDetail(key:ValueKey(detailId),session:widget.session,id:detailId!,onClose:(){
        setState(()=>detailId=null);load();
      });
    }
    return RefreshIndicator(onRefresh:()=>load(),child:ListView(physics:const AlwaysScrollableScrollPhysics(),padding:const EdgeInsets.all(12),children:[
      Row(children:[Expanded(child:Text('Feed',style:Theme.of(context).textTheme.headlineSmall)),IconButton(onPressed:loading||writing?null:()=>load(),tooltip:'Atualizar feed',icon:const Icon(Icons.refresh))]),
      Text('Interagindo como ${profileLabel(widget.session,widget.session.selectedProfile??'')}'),
      if(api.publicProfile)Padding(padding:const EdgeInsets.symmetric(vertical:12),child:SegmentedButton<bool>(
        segments:const [ButtonSegment(value:false,label:Text('Todos')),ButtonSegment(value:true,label:Text('Seguindo'))],
        selected:{following},onSelectionChanged:loading||writing?null:(v){setState((){following=v.first;posts=[];cursor=null;});load();},
      )),
      if(api.publicProfile&&!following)Card(child:Padding(padding:const EdgeInsets.all(12),child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
        TextField(controller:composer,enabled:!writing,minLines:2,maxLines:5,maxLength:5000,decoration:const InputDecoration(hintText:'O que você quer compartilhar?',border:OutlineInputBorder())),
        FilledButton(onPressed:writing||loading?null:publish,child:const Text('Publicar')),
      ]))) else if(!api.publicProfile)const Text('Perfis alternativos podem comentar e curtir. Publicações pessoais usam o perfil público.'),
      TextButton(onPressed:writing?null:()=>setState(()=>manageBlocks=!manageBlocks),child:Text(manageBlocks?'Fechar bloqueios':'Gerenciar bloqueios')),
      if(manageBlocks)Card(child:Padding(padding:const EdgeInsets.all(12),child:Column(children:[
        const Text('Para desbloquear, informe o ID exato do perfil. A API ainda não oferece uma lista de bloqueios.'),
        TextField(controller:blockedId,maxLength:36,enabled:!writing,decoration:const InputDecoration(labelText:'ID do perfil')),
        OutlinedButton(onPressed:writing||loading?null:unblock,child:const Text('Desbloquear')),
      ]))),
      if(error!=null)Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error)),
      if(notice!=null)Text(notice!),if(loading)const LinearProgressIndicator(),
      if(!loading&&error==null&&posts.isEmpty)const Padding(padding:EdgeInsets.all(16),child:Text('Nenhuma publicação nesta página.')),
      for(final post in posts)Card(child:Padding(padding:const EdgeInsets.all(14),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
        Row(children:[const CircleAvatar(child:Icon(Icons.person_outline)),const SizedBox(width:10),Expanded(child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[Text(resolvedName(post,profileLabel(widget.session,field(post,'profileId'))),style:const TextStyle(fontWeight:FontWeight.w600)),Text(dateLabel(field(post,'createdAt')),style:Theme.of(context).textTheme.bodySmall)]))]),
        const SizedBox(height:12),Text(field(post,'text')),const SizedBox(height:8),
        TextButton.icon(onPressed:loading||writing||!FeedApi.validId(field(post,'id'))?null:()=>setState(()=>detailId=field(post,'id')),icon:const Icon(Icons.chat_bubble_outline),label:const Text('Ver publicação e comentários')),
      ]))),
      if(cursor!=null)OutlinedButton(onPressed:loading||writing?null:()=>load(more:true),child:const Text('Carregar mais')),
    ]));
  }
}
class PostDetail extends StatefulWidget{
  final Session session;
  final String id;
  final VoidCallback onClose;
  const PostDetail({super.key,required this.session,required this.id,required this.onClose});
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
      final current=(await namedRows(widget.session,[await api.detail(widget.id)])).single;
      final page=await api.comments(widget.id,cursor:more?cursor:null);
      final rows=await namedRows(widget.session,asList(page['items']));
      if(!mounted)return;
      setState((){
        post=current;
        final known=comments.map((x)=>x['id']).toSet();
        comments=more?[...comments,...rows.where((x)=>!known.contains(x['id']))]:rows;
        cursor=page['nextCursor'] is String?page['nextCursor'] as String:null;
      });
    }catch(e){if(mounted)setState((){post=null;comments=[];cursor=null;error=errorText(e);});}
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
    await action(()=>api.block(target,true),close:true);
  }
  Future<void> remove({String? commentId})async{
    if(!await confirm(context,'Excluir conteúdo','Deseja retirar este conteúdo?')||!mounted)return;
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
                TextButton(onPressed:disabled?null:()=>action(()=>api.follow(author,true),success:'Perfil seguido.',reload:false),child:const Text('Seguir')),
                TextButton(onPressed:disabled?null:()=>action(()=>api.follow(author,false),success:'Perfil não seguido.',reload:false),child:const Text('Deixar de seguir')),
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
