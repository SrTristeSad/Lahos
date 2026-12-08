import 'package:flutter/material.dart';

enum AccountMailPurpose { verification,recovery }

// UI foundation only. No network client, input controllers, stored
// addresses, codes or passwords until the server contract is public.
class AccountMailScreen extends StatelessWidget{
  final AccountMailPurpose purpose;
  final VoidCallback onClose;
  const AccountMailScreen({super.key,required this.purpose,required this.onClose});
  @override Widget build(BuildContext context){
    final verification=purpose==AccountMailPurpose.verification;
    return ListView(padding:const EdgeInsets.all(20),children:[
      Row(children:[
        IconButton(onPressed:onClose,tooltip:'Voltar',icon:const Icon(Icons.arrow_back)),
        Expanded(child:Text(verification?'Confirmar e-mail':'Recuperar conta',style:Theme.of(context).textTheme.titleLarge)),
      ]),
      const SizedBox(height:16),
      const Icon(Icons.mark_email_unread_outlined,size:64),
      const SizedBox(height:16),
      Text(verification?'Confirme o endereço cadastrado':'Recupere o acesso à sua conta',style:Theme.of(context).textTheme.headlineSmall),
      const SizedBox(height:8),
      const Card(child:Padding(padding:EdgeInsets.all(16),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
        Text('Ainda indisponível',style:TextStyle(fontWeight:FontWeight.bold)),
        SizedBox(height:4),
        Text('O envio de e-mails ainda não foi habilitado. Nenhum endereço, código ou senha será solicitado nesta tela.'),
      ]))),
      const SizedBox(height:12),
      Text('Como vai funcionar',style:Theme.of(context).textTheme.titleMedium),
      ListTile(leading:const Icon(Icons.mail_outline),title:Text(verification?'Solicitar código para o endereço cadastrado':'Solicitar código para um e-mail já confirmado')),
      const ListTile(leading:Icon(Icons.pin_outlined),title:Text('Confirmar código de oito dígitos'),subtitle:Text('Validade de 10 minutos; uso único.')),
      ListTile(leading:Icon(verification?Icons.verified_outlined:Icons.lock_reset),title:Text(verification?'Confirmar propriedade do e-mail':'Definir uma nova senha'),subtitle:Text(verification?'Não substitui a verificação de maioridade.':'As sessões anteriores serão encerradas.')),
      const SizedBox(height:12),
      const FilledButton(onPressed:null,child:Text('Solicitar código')),
      TextButton(onPressed:onClose,child:Text(verification?'Voltar à segurança da conta':'Voltar ao login')),
    ]);
  }
}
