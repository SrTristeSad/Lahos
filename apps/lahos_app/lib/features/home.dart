import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/session.dart';
import 'feed.dart';
import 'channels.dart';
import 'messenger.dart';
import 'notifications.dart';

class HomeScreen extends StatefulWidget{
  final Session session;
  const HomeScreen({super.key,required this.session});
  @override State<HomeScreen> createState()=>_HomeScreenState();
}
class _HomeScreenState extends State<HomeScreen>{
  int tab=0;
  bool showNotifications=false;
  @override Widget build(BuildContext context){
    final s=widget.session;
    final views=[
      FeedScreen(key:ValueKey('feed-${s.selectedProfile}'),session:s),
      ChannelsScreen(key:ValueKey('channels-${s.selectedProfile}'),session:s),
      const Center(child:Padding(padding:EdgeInsets.all(24),child:Text('Shorts ainda está indisponível. A distribuição de mídia depende da moderação e verificação de conteúdo.',textAlign:TextAlign.center))),
      MessengerScreen(key:ValueKey('chat-${s.selectedProfile}'),session:s),
      ProfileScreen(session:s),
    ];
    return Scaffold(appBar:AppBar(title:const Text('lahos',style:TextStyle(fontWeight:FontWeight.w800)),actions:[IconButton(onPressed:()=>setState(()=>showNotifications=!showNotifications),tooltip:'Notificações',icon:const Icon(Icons.notifications_outlined)),IconButton(onPressed:s.refreshAge,tooltip:'Consultar autorização',icon:const Icon(Icons.verified_user_outlined))]),body:SafeArea(child:showNotifications?NotificationsScreen(key:ValueKey('notifications-${s.selectedProfile}'),session:s,onClose:()=>setState(()=>showNotifications=false)):views[tab]),bottomNavigationBar:NavigationBar(selectedIndex:tab,onDestinationSelected:(v)=>setState((){tab=v;showNotifications=false;}),destinations:const [
      NavigationDestination(icon:Icon(Icons.home_outlined),selectedIcon:Icon(Icons.home),label:'Feed'),
      NavigationDestination(icon:Icon(Icons.video_library_outlined),label:'Canais'),
      NavigationDestination(icon:Icon(Icons.play_circle_outline),label:'Shorts'),
      NavigationDestination(icon:Icon(Icons.chat_bubble_outline),label:'Chat'),
      NavigationDestination(icon:Icon(Icons.person_outline),label:'Perfil'),
    ]));
  }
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
