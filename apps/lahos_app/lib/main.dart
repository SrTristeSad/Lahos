import 'package:flutter/material.dart';
import 'core/api.dart';
import 'core/session.dart';
import 'features/auth.dart';
import 'features/home.dart';
import 'features/mfa.dart';

void main(){
  try{runApp(LahosApp(session:Session(Gateway.fromEnvironment(),enableRealtime:true,enableMediaDev:const bool.fromEnvironment('LAHOS_MEDIA_DEV'),enableMfaTest:const bool.fromEnvironment('LAHOS_MFA_LAB'))));}
  on ArgumentError{runApp(const MaterialApp(home:Scaffold(body:Center(child:Text('Configuração inválida do servidor.')))));}
}
class LahosApp extends StatefulWidget{
  final Session session;
  const LahosApp({super.key,required this.session});
  @override State<LahosApp> createState()=>_LahosAppState();
}
class _LahosAppState extends State<LahosApp> with WidgetsBindingObserver{
  @override void initState(){super.initState();WidgetsBinding.instance.addObserver(this);}
  @override void didChangeAppLifecycleState(AppLifecycleState state){
    widget.session.setForeground(state==AppLifecycleState.resumed);
    if(state==AppLifecycleState.resumed&&widget.session.signedIn){widget.session.refreshAge();}
  }
  @override void dispose(){WidgetsBinding.instance.removeObserver(this);widget.session.dispose();super.dispose();}
  @override Widget build(BuildContext context)=>MaterialApp(
    title:'Lahos',debugShowCheckedModeBanner:false,
    theme:ThemeData(colorScheme:ColorScheme.fromSeed(seedColor:const Color(0xff7957b3)),useMaterial3:true),
    darkTheme:ThemeData(colorScheme:ColorScheme.fromSeed(seedColor:const Color(0xffb496f0),brightness:Brightness.dark),useMaterial3:true),
    home:ListenableBuilder(listenable:widget.session,builder:(context,_)=>switch(widget.session.phase){
      Phase.signedOut=>AuthScreen(session:widget.session),
      Phase.mfaChallenge=>MfaLoginScreen(session:widget.session),
      Phase.mfaRecovery=>MfaRecoveryScreen(session:widget.session),
      Phase.checking=>const Scaffold(body:Center(child:CircularProgressIndicator())),
      Phase.ageRequired||Phase.unavailable=>AgeScreen(session:widget.session),
      Phase.ready=>HomeScreen(session:widget.session),
    }),
  );
}
