import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/session.dart';

class HomeScreen extends StatefulWidget{
  final Session session;
  const HomeScreen({super.key,required this.session});
  @override State<HomeScreen> createState()=>_HomeScreenState();
}
class _HomeScreenState extends State<HomeScreen>{
  int tab=0;
  @override Widget build(BuildContext context){
    final s=widget.session;
    final views=[
      RemoteList(key:ValueKey('feed-'+(s.selectedProfile??'')),session:s,path:'/v1/social/feed',kind:'feed'),
      RemoteList(key:ValueKey('channels-'+(s.selectedProfile??'')),session:s,path:'/v1/channels',kind:'channels'),
      const Center(child:Padding(padding:EdgeInsets.all(24),child:Text('Shorts ainda está indisponível. A distribuição de mídia depende da moderação e verificação de conteúdo.',textAlign:TextAlign.center))),
      ChatScreen(key:ValueKey('chat-'+(s.selectedProfile??'')),session:s),
      ProfileScreen(session:s),
    ];
    return Scaffold(appBar:AppBar(title:const Text('lahos',style:TextStyle(fontWeight:FontWeight.w800)),actions:[IconButton(onPressed:s.refreshAge,tooltip:'Consultar autorização',icon:const Icon(Icons.verified_user_outlined))]),body:SafeArea(child:views[tab]),bottomNavigationBar:NavigationBar(selectedIndex:tab,onDestinationSelected:(v)=>setState(()=>tab=v),destinations:const [
      NavigationDestination(icon:Icon(Icons.home_outlined),selectedIcon:Icon(Icons.home),label:'Feed'),
      NavigationDestination(icon:Icon(Icons.video_library_outlined),label:'Canais'),
      NavigationDestination(icon:Icon(Icons.play_circle_outline),label:'Shorts'),
      NavigationDestination(icon:Icon(Icons.chat_bubble_outline),label:'Chat'),
      NavigationDestination(icon:Icon(Icons.person_outline),label:'Perfil'),
    ]));
  }
}
class ChatScreen extends StatefulWidget{
  final Session session;
  const ChatScreen({super.key,required this.session});
  @override State<ChatScreen> createState()=>_ChatScreenState();
}
class _ChatScreenState extends State<ChatScreen>{
  bool groups=true;
  @override Widget build(BuildContext context)=>Column(children:[
    Padding(padding:const EdgeInsets.all(12),child:SegmentedButton<bool>(segments:const [ButtonSegment(value:true,label:Text('Supergrupos')),ButtonSegment(value:false,label:Text('Conversas'))],selected:{groups},onSelectionChanged:(v)=>setState(()=>groups=v.first))),
    Expanded(child:RemoteList(key:ValueKey(groups),session:widget.session,path:groups?'/v1/messenger/groups':'/v1/messenger/direct',kind:groups?'groups':'direct')),
  ]);
}
class RemoteList extends StatefulWidget{
  final Session session;
  final String path,kind;
  const RemoteList({super.key,required this.session,required this.path,required this.kind});
  @override State<RemoteList> createState()=>_RemoteListState();
}
class _RemoteListState extends State<RemoteList>{
  List<Json> items=[];String? cursor,error;bool busy=false;int generation=0;
  @override void initState(){super.initState();load();}
  Future<void> load({bool more=false})async{
    if(busy)return;
    final current=++generation;
    setState((){busy=true;error=null;});
    try{
      final result=asObject(await widget.session.auth('GET',widget.path,profile:true,query:more&&cursor!=null?{'cursor':cursor!}:null));
      final list=asList(result['items']);
      if(!mounted||current!=generation)return;
      setState((){
        if(more){final ids=items.map((p)=>p['id']).toSet();items=[...items,...list.where((p)=>!ids.contains(p['id']))];}
        else{items=list;}
        cursor=result['nextCursor'] is String?result['nextCursor'] as String:null;
      });
    }catch(e){
      if(mounted&&current==generation){setState((){items=[];cursor=null;error=errorText(e);});}
      // Recheck authorization only after a real denial, not automatically retrying lists.
      if(e is ApiError&&e.status==403&&mounted){await widget.session.refreshAge();}
    }finally{if(mounted&&current==generation)setState(()=>busy=false);}
  }
  String text(dynamic v)=>v is String?v:'—';
  Widget card(Json p)=>switch(widget.kind){
    'feed'=>Card(child:ListTile(leading:const CircleAvatar(child:Icon(Icons.person_outline)),title:Text('Perfil '+text(p['profileId'])),subtitle:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[const SizedBox(height:8),Text(text(p['text'])),const SizedBox(height:8),Text(text(p['createdAt']))]))),
    'channels'=>Card(child:ListTile(leading:const Icon(Icons.video_library_outlined),title:Text(text(p['name'])),subtitle:Text({'traditional':'Timeline','video':'Vídeos','shorts':'Shorts'}[p['kind']]??'Canal'))),
    'groups'=>Card(child:ListTile(leading:const Icon(Icons.groups_outlined),title:Text(text(p['name'])),subtitle:Text('Participação: '+text(p['presentationState'])))),
    _=>Card(child:ListTile(leading:const Icon(Icons.chat_bubble_outline),title:Text('Perfil '+text(p['peerProfileId'])),subtitle:Text('Não lidas: '+(p['unread']??'—').toString()))),
  };
  @override Widget build(BuildContext context)=>RefreshIndicator(onRefresh:()=>load(),child:ListView(physics:const AlwaysScrollableScrollPhysics(),padding:const EdgeInsets.all(12),children:[
    Row(mainAxisAlignment:MainAxisAlignment.spaceBetween,children:[Text({'feed':'Feed','channels':'Canais','groups':'Supergrupos','direct':'Conversas'}[widget.kind]??'',style:Theme.of(context).textTheme.headlineSmall),IconButton(onPressed:busy?null:()=>load(),icon:const Icon(Icons.refresh),tooltip:'Atualizar')]),
    if(error!=null)Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error)),
    if(busy)const LinearProgressIndicator(),
    if(!busy&&error==null&&items.isEmpty)const Padding(padding:EdgeInsets.all(16),child:Text('Nenhum registro disponível.')),
    ...items.map(card),
    if(cursor!=null)OutlinedButton(onPressed:busy?null:()=>load(more:true),child:const Text('Carregar mais')),
  ]));
}
class ProfileScreen extends StatefulWidget{
  final Session session;
  const ProfileScreen({super.key,required this.session});
  @override State<ProfileScreen> createState()=>_ProfileScreenState();
}
class _ProfileScreenState extends State<ProfileScreen>{
  bool busy=false;String? error;
  Future<void> perform(Future<void> Function() action)async{
    if(busy)return;setState((){busy=true;error=null;});
    try{await action();}catch(e){if(mounted)setState(()=>error=errorText(e));}
    finally{if(mounted)setState(()=>busy=false);}
  }
  Future<void> create()async{
    final name=await showDialog<String>(context:context,builder:(_)=>const _NameDialog());
    if(name!=null&&mounted)await perform(()=>widget.session.createProfile(name));
  }
  @override Widget build(BuildContext context){
    final s=widget.session;
    return ListView(padding:const EdgeInsets.all(16),children:[
      Text('Meus perfis',style:Theme.of(context).textTheme.headlineSmall),
      const Text('Um perfil público e até dois alternativos. A preferência de interação é salva na conta.'),
      if(error!=null)Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error)),
      for(final p in s.profiles)Card(child:ListTile(leading:Icon(p['id']==s.selectedProfile?Icons.check_circle:Icons.person_outline),title:Text(p['display_name'] as String),subtitle:Text(p['slot']==0?'Público':'Alternativo'),onTap:busy?null:()=>perform(()=>s.chooseProfile(p['id'] as String)))),
      if(s.profiles.length<3)OutlinedButton(onPressed:busy?null:create,child:const Text('Criar perfil alternativo')),
      OutlinedButton(onPressed:busy?null:s.refreshAge,child:const Text('Consultar verificação')),
      FilledButton.tonal(onPressed:busy?null:s.logout,child:const Text('Sair')),
    ]);
  }
}
class _NameDialog extends StatefulWidget{
  const _NameDialog();
  @override State<_NameDialog> createState()=>_NameDialogState();
}
class _NameDialogState extends State<_NameDialog>{
  final controller=TextEditingController();
  @override void dispose(){controller.dispose();super.dispose();}
  @override Widget build(BuildContext context)=>AlertDialog(title:const Text('Perfil alternativo'),content:TextField(controller:controller,maxLength:80,decoration:const InputDecoration(labelText:'Nome')),actions:[TextButton(onPressed:()=>Navigator.pop(context),child:const Text('Cancelar')),FilledButton(onPressed:(){if(controller.text.trim().isNotEmpty)Navigator.pop(context,controller.text.trim());},child:const Text('Criar'))]);
}
