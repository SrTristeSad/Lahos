import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/session.dart';
import 'feed.dart' show field,dateLabel,confirm;
import 'account_mail.dart';
import 'mfa.dart';

class AccountSecurity extends StatefulWidget{
  final Session session;
  final VoidCallback onClose;
  const AccountSecurity({super.key,required this.session,required this.onClose});
  @override State<AccountSecurity> createState()=>_AccountSecurityState();
}
class _AccountSecurityState extends State<AccountSecurity>{
  final current=TextEditingController(),next=TextEditingController(),repeat=TextEditingController();
  List<Json> sessions=[];
  bool busy=false,changing=false,showEmail=false,showMfa=false;
  String? error,notice;
  @override void initState(){super.initState();load();}
  @override void dispose(){current.dispose();next.dispose();repeat.dispose();super.dispose();}
  Future<void> load()async{
    if(busy){return;}
    setState((){busy=true;error=null;});
    try{
      final rows=await widget.session.activeSessions();
      if(mounted){setState(()=>sessions=rows);}
    }catch(e){if(mounted){setState((){sessions=[];error=errorText(e);});}}
    finally{if(mounted){setState(()=>busy=false);}}
  }
  Future<void> revoke(Json? row)async{
    if(busy){return;}
    final accepted=await confirm(context,'Encerrar sessões',row==null?'Encerrar todas as outras sessões da conta, mantendo esta?':'Encerrar a sessão selecionada?');
    if(!accepted||!mounted||busy){return;}
    setState((){busy=true;error=null;notice=null;});
    try{
      if(row==null){await widget.session.revokeOthers();}
      else{await widget.session.revokeSession(field(row,'id'));}
      if(mounted){setState(()=>notice='Sessão ou sessões encerradas.');}
    }catch(e){if(mounted){setState(()=>error=errorText(e));}}
    finally{if(mounted){setState(()=>busy=false);}}
    if(mounted&&error==null){await load();}
  }
  void clearPasswords(){current.clear();next.clear();repeat.clear();}
  Future<void> save()async{
    if(busy){return;}
    if(current.text.length<12||next.text.trim().length<12||next.text.length>128||next.text!=repeat.text||current.text==next.text){
      setState(()=>error='Informe a senha atual e uma nova senha diferente, com pelo menos 12 caracteres. Confira a confirmação.');
      return;
    }
    final accepted=await confirm(context,'Alterar senha','Todas as sessões serão encerradas, inclusive esta. Deseja continuar?');
    if(!accepted||!mounted||busy){return;}
    final old=current.text,replacement=next.text;
    clearPasswords();
    setState((){busy=true;error=null;notice=null;});
    try{await widget.session.changePassword(old,replacement);}
    on ApiError catch(e){
      if(mounted){setState(()=>error=e.status==403?'Não foi possível confirmar a senha atual.':errorText(e));}
    }catch(e){if(mounted){setState(()=>error=errorText(e));}}
    finally{if(mounted){setState(()=>busy=false);}}
  }
  @override Widget build(BuildContext context){
    if(showMfa){return MfaSettings(session:widget.session,onClose:()=>setState(()=>showMfa=false));}
    if(showEmail){return AccountMailScreen(purpose:AccountMailPurpose.verification,onClose:()=>setState(()=>showEmail=false));}
    return ListView(padding:const EdgeInsets.all(16),children:[
    Row(children:[
      IconButton(onPressed:busy?null:widget.onClose,icon:const Icon(Icons.arrow_back),tooltip:'Voltar'),
      Expanded(child:Text('Segurança da conta',style:Theme.of(context).textTheme.titleLarge)),
      IconButton(onPressed:busy?null:load,icon:const Icon(Icons.refresh),tooltip:'Atualizar sessões'),
    ]),
    const Text('Estas sessões pertencem à conta inteira, independentemente do perfil utilizado.'),
    if(error!=null)Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error)),
    if(notice!=null)Text(notice!),
    if(busy)const LinearProgressIndicator(),
    const SizedBox(height:12),
    for(final row in sessions)Card(child:ListTile(
      leading:Icon(row['current']==true?Icons.phone_android:Icons.devices_outlined),
      title:Text(row['current']==true?'Sessão atual':'Outra sessão'),
      subtitle:Text('Início: ${row['createdAt']==null?'Não registrado':dateLabel(field(row,'createdAt'))}\nExpira: ${dateLabel(field(row,'expiresAt'))}'),
      trailing:row['current']==true?null:TextButton(onPressed:busy?null:()=>revoke(row),child:const Text('Encerrar')),
    )),
    if(!busy&&sessions.isEmpty&&error==null)const Text('Nenhuma sessão retornada.'),
    OutlinedButton(onPressed:busy||!sessions.any((row)=>row['current']==false)?null:()=>revoke(null),child:const Text('Encerrar outras sessões')),
    const Divider(),
    OutlinedButton(onPressed:busy?null:(){clearPasswords();setState((){changing=false;showMfa=true;});},child:const Text('Autenticação em dois fatores')),
    const Divider(),
    Text('E-mail',style:Theme.of(context).textTheme.titleLarge),
    OutlinedButton(onPressed:busy?null:(){clearPasswords();setState((){changing=false;showEmail=true;});},child:const Text('Confirmar e-mail')),
    const Divider(),
    Text('Senha',style:Theme.of(context).textTheme.titleLarge),
    const Text('Não existe recuperação por e-mail nesta versão. Guarde sua senha em local seguro.'),
    if(!changing)OutlinedButton(onPressed:busy?null:()=>setState(()=>changing=true),child:const Text('Alterar senha')),
    if(changing)...[
      TextField(controller:current,obscureText:true,enableSuggestions:false,autocorrect:false,maxLength:128,enabled:!busy,decoration:const InputDecoration(labelText:'Senha atual')),
      TextField(controller:next,obscureText:true,enableSuggestions:false,autocorrect:false,maxLength:128,enabled:!busy,decoration:const InputDecoration(labelText:'Nova senha')),
      TextField(controller:repeat,obscureText:true,enableSuggestions:false,autocorrect:false,maxLength:128,enabled:!busy,decoration:const InputDecoration(labelText:'Confirmar nova senha')),
      FilledButton(onPressed:busy?null:save,child:const Text('Salvar nova senha')),
      TextButton(onPressed:busy?null:(){clearPasswords();setState(()=>changing=false);},child:const Text('Cancelar')),
    ],
  ]);
  }
}
