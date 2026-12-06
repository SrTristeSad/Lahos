import 'package:flutter/material.dart';
import '../core/session.dart';
import 'feed.dart';
import 'channels.dart';
import 'messenger.dart';
import 'notifications.dart';
import 'profiles.dart';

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
      ProfileScreen(key:ValueKey('profiles-${s.selectedProfile}'),session:s),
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
