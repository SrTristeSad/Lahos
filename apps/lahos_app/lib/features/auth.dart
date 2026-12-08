import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/session.dart';
import 'account_security.dart';
import 'account_mail.dart';

class AuthScreen extends StatefulWidget{
  final Session session;
  const AuthScreen({super.key,required this.session});
  @override State<AuthScreen> createState()=>_AuthScreenState();
}
class _AuthScreenState extends State<AuthScreen>{
  final form=GlobalKey<FormState>();
  final email=TextEditingController(),password=TextEditingController(),name=TextEditingController();
  bool register=false,busy=false,showRecovery=false;String? error,info;
  bool checkingConnection=false;
  String? connectionNotice;
  @override void dispose(){email.dispose();password.dispose();name.dispose();super.dispose();}
  Future<void> checkConnection()async{
    if(busy||checkingConnection){return;}
    setState((){checkingConnection=true;connectionNotice=null;});
    try{
      final result=asObject(await widget.session.api.call('GET','/v1/health'));
      if(result['status']!='ok'){throw const ApiError(503);}
      if(mounted){setState(()=>connectionNotice='Gateway e Identity responderam. Isso não confirma autorização ou disponibilidade dos demais serviços.');}
    }catch(_){
      if(mounted){setState(()=>connectionNotice='Não foi possível alcançar o serviço de identidade. Confira o servidor e, no teste USB, o adb reverse.');}
    }finally{if(mounted){setState(()=>checkingConnection=false);}}
  }
  Future<void> submit()async{
    if(busy||!form.currentState!.validate())return;
    setState((){busy=true;error=null;info=null;});
    try{
      if(register){
        await widget.session.register(email.text,password.text,name.text);
        if(mounted)setState((){register=false;info='Conta criada. Entre para verificar a maioridade.';});
      }else{await widget.session.login(email.text,password.text);}
    }catch(e){if(mounted)setState(()=>error=errorText(e));}
    finally{if(mounted){password.clear();setState(()=>busy=false);}}
  }
  @override Widget build(BuildContext context){
    if(showRecovery){return Scaffold(body:SafeArea(child:AccountMailScreen(purpose:AccountMailPurpose.recovery,onClose:()=>setState(()=>showRecovery=false))));}
    return Scaffold(body:SafeArea(child:Center(child:SingleChildScrollView(
    padding:const EdgeInsets.all(24),child:ConstrainedBox(constraints:const BoxConstraints(maxWidth:420),
    child:Form(key:form,child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
      Text('lahos',style:Theme.of(context).textTheme.displayMedium?.copyWith(fontWeight:FontWeight.w800,letterSpacing:-2)),
      const Text('Seu espaço. Seu jeito.'),const SizedBox(height:24),
      Text(register?'Criar conta':'Entrar',style:Theme.of(context).textTheme.headlineSmall),
      if(widget.session.notice!=null)Text(widget.session.notice!),
      if(info!=null)Text(info!),if(error!=null)Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error)),
      if(register)TextFormField(controller:name,enabled:!busy,maxLength:80,decoration:const InputDecoration(labelText:'Nome público'),validator:(v)=>(v??'').trim().isEmpty?'Informe um nome.':null),
      TextFormField(controller:email,enabled:!busy,keyboardType:TextInputType.emailAddress,maxLength:254,decoration:const InputDecoration(labelText:'E-mail'),validator:(v)=>(v??'').contains('@')?null:'Informe um e-mail.'),
      TextFormField(controller:password,enabled:!busy,obscureText:true,maxLength:128,decoration:const InputDecoration(labelText:'Senha'),validator:(v)=>(v??'').length<12?'Use pelo menos 12 caracteres.':null),
      const SizedBox(height:12),FilledButton(onPressed:busy?null:submit,child:Text(busy?'Processando…':register?'Criar conta':'Entrar')),
      TextButton(onPressed:busy?null:()=>setState((){register=!register;error=null;info=null;password.clear();}),child:Text(register?'Já tenho conta':'Criar uma conta')),
      if(!register)TextButton(onPressed:busy||checkingConnection?null:(){password.clear();setState(()=>showRecovery=true);},child:const Text('Esqueci minha senha')),
      OutlinedButton(onPressed:busy||checkingConnection?null:checkConnection,child:Text(checkingConnection?'Verificando…':'Testar conexão')),
      if(connectionNotice!=null)Semantics(liveRegion:true,child:Text(connectionNotice!)),
      const Text('Rede social exclusiva para maiores de 18 anos. O cadastro não comprova a maioridade.'),
    ])))))));
  }
}
class AgeScreen extends StatefulWidget{
  final Session session;
  const AgeScreen({super.key,required this.session});
  @override State<AgeScreen> createState()=>_AgeScreenState();
}
class _AgeScreenState extends State<AgeScreen>{
  bool busy=false,showSecurity=false;String? error;
  Future<void> start()async{
    if(busy)return;setState((){busy=true;error=null;});
    try{await widget.session.startVerification();}
    catch(e){if(mounted)setState(()=>error=errorText(e));}
    finally{if(mounted)setState(()=>busy=false);}
  }
  @override Widget build(BuildContext context){
    final s=widget.session;
    if(showSecurity){return Scaffold(appBar:AppBar(title:const Text('Lahos')),body:SafeArea(child:AccountSecurity(session:s,onClose:()=>setState(()=>showSecurity=false))));}
    final labels={'not_started':'Não iniciada','pending':'Pendente','approved':'Aprovada','rejected':'Rejeitada','expired':'Expirada','revoked':'Revogada'};
    return Scaffold(appBar:AppBar(title:const Text('Maioridade'),actions:[TextButton(onPressed:busy?null:s.logout,child:const Text('Sair'))]),body:SafeArea(child:ListView(padding:const EdgeInsets.all(24),children:[
      const Icon(Icons.verified_user_outlined,size:64),const SizedBox(height:16),
      Text(s.phase==Phase.unavailable?'Acesso não confirmado':'Confirme sua maioridade',style:Theme.of(context).textTheme.headlineSmall),
      const Text('As áreas sociais exigem aprovação do servidor.'),const SizedBox(height:16),
      Text('Estado: ${labels[s.ageState]??'Indisponível'}'),
      if(s.expiresAt!=null)Text('Validade: ${s.expiresAt}'),
      if(s.notice!=null)Text(s.notice!),if(error!=null)Text(error!),
      const SizedBox(height:12),
      const Text('A integração com um provedor real ainda não está disponível. Não envie documentos ou dados biométricos.'),
      if(s.phase==Phase.ageRequired&&s.ageState!='pending')FilledButton(onPressed:busy?null:start,child:const Text('Solicitar verificação')),
      OutlinedButton(onPressed:busy?null:s.refreshAge,child:const Text('Consultar novamente')),
      OutlinedButton(onPressed:busy?null:()=>setState(()=>showSecurity=true),child:const Text('Segurança da conta')),
    ])));
  }
}
