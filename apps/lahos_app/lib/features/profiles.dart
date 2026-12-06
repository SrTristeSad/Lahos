import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/session.dart';
import 'feed.dart' show field,confirm;
import 'channels.dart' show reportReason;
import 'feed_api.dart';
import 'profiles_api.dart';
import 'account_security.dart';
import 'messenger.dart' show askText;

class ProfileScreen extends StatefulWidget{
  final Session session;
  const ProfileScreen({super.key,required this.session});
  @override State<ProfileScreen> createState()=>_ProfileScreenState();
}
class _ProfileScreenState extends State<ProfileScreen>{
  late final api=ProfilesApi(widget.session);
  final lookupId=TextEditingController(),name=TextEditingController(),bio=TextEditingController();
  Json? target,editing;
  bool visible=false,busy=false,showSecurity=false;
  String? error,notice;
  @override void dispose(){lookupId.dispose();name.dispose();bio.dispose();super.dispose();}
  Future<void> perform(Future<void> Function() action,{String? success})async{
    if(busy){return;}
    setState((){busy=true;error=null;notice=null;});
    try{
      await action();
      if(mounted){setState(()=>notice=success);}
    }catch(e){if(mounted){setState(()=>error=errorText(e));}}
    finally{if(mounted){setState(()=>busy=false);}}
  }
  Future<void> create()async{
    final value=await askText(context,'Perfil alternativo','Nome',80);
    if(value!=null&&mounted){await perform(()=>widget.session.createProfile(value),success:'Perfil criado.');}
  }
  void edit(Json p){
    setState((){editing=p;name.text=field(p,'display_name');bio.text=field(p,'bio');visible=p['bio_visible']==true;error=null;notice=null;target=null;});
  }
  Future<void> save()async{
    final p=editing;
    if(p==null||name.text.trim().isEmpty||busy){return;}
    await perform(()async{
      await widget.session.updateProfile(field(p,'id'),name.text,bio.text,visible);
      if(mounted){setState(()=>editing=null);}
    },success:'Perfil atualizado.');
  }
  Future<void> remove(Json p)async{
    if(!await confirm(context,'Excluir perfil alternativo','Esta identidade não poderá ser recuperada. Mensagens e registros anteriores podem permanecer; o identificador não será reutilizado.')||!mounted){return;}
    await perform(()=>widget.session.deleteAlternate(field(p,'id')),success:'Perfil excluído.');
  }
  Future<void> lookup()async{
    if(busy){return;}
    setState(()=>target=null);
    await perform(()async{
      final card=await api.lookup(lookupId.text.trim());
      if(mounted){setState(()=>target=card);}
    });
  }
  Future<void> report()async{
    final id=field(target??{},'profileId');
    final reason=await reportReason(context);
    if(reason!=null&&mounted){await perform(()=>api.report(id,reason),success:'Denúncia recebida para análise.');}
  }
  Future<void> block()async{
    final id=field(target??{},'profileId');
    if(!await confirm(context,'Bloquear perfil','Bloquear a conta associada sem revelar outras identidades?')||!mounted){return;}
    await perform(()async{
      await FeedApi(widget.session).block(id,true);
      if(mounted){setState(()=>target=null);}
    },success:'Bloqueio registrado.');
  }
  Widget identityCard(Json p)=>Card(child:Padding(padding:const EdgeInsets.all(12),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
    Row(children:[
      CircleAvatar(child:Icon(p['id']==widget.session.selectedProfile?Icons.check:Icons.person_outline)),
      const SizedBox(width:12),
      Expanded(child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
        Text(field(p,'display_name'),style:const TextStyle(fontWeight:FontWeight.bold)),
        Text(p['slot']==0?'Perfil público':'Perfil alternativo'),
      ])),
    ]),
    SelectableText('ID: ${field(p,'id')}',style:Theme.of(context).textTheme.bodySmall),
    if(field(p,'bio').isNotEmpty)Text(field(p,'bio')),
    Text(p['bio_visible']==true?'Biografia visível a contas autorizadas':'Biografia privada'),
    Wrap(spacing:8,children:[
      TextButton(onPressed:busy?null:()=>edit(p),child:const Text('Editar')),
      if(p['id']!=widget.session.selectedProfile)TextButton(onPressed:busy?null:()=>perform(()=>widget.session.chooseProfile(field(p,'id'))),child:const Text('Usar este perfil')),
      if(p['slot']!=0)TextButton(onPressed:busy?null:()=>remove(p),child:const Text('Excluir')),
    ]),
  ])));
  @override Widget build(BuildContext context){
    final s=widget.session,p=editing,t=target;
    if(showSecurity){return AccountSecurity(session:s,onClose:()=>setState(()=>showSecurity=false));}
    return ListView(padding:const EdgeInsets.all(16),children:[
      Text('Meus perfis',style:Theme.of(context).textTheme.headlineSmall),
      const Text('Um perfil público e até dois alternativos. Somente você vê esta lista de identidades.'),
      if(error!=null)Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error)),
      if(notice!=null)Text(notice!),
      if(busy)const LinearProgressIndicator(),
      if(p!=null)Card(child:Padding(padding:const EdgeInsets.all(12),child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
        const Text('Editar identidade',style:TextStyle(fontWeight:FontWeight.bold)),
        TextField(controller:name,maxLength:80,enabled:!busy,decoration:const InputDecoration(labelText:'Nome')),
        TextField(controller:bio,maxLength:500,minLines:2,maxLines:5,enabled:!busy,decoration:const InputDecoration(labelText:'Biografia')),
        SwitchListTile(title:const Text('Exibir biografia'),subtitle:const Text('Apenas contas verificadas e não bloqueadas podem consultar.'),value:visible,onChanged:busy?null:(v)=>setState(()=>visible=v)),
        FilledButton(onPressed:busy?null:save,child:const Text('Salvar')),
        TextButton(onPressed:busy?null:()=>setState(()=>editing=null),child:const Text('Cancelar')),
      ]))) else ...[
        for(final p in s.profiles)identityCard(p),
        if(s.profiles.length<3)OutlinedButton(onPressed:busy?null:create,child:const Text('Criar perfil alternativo')),
      ],
      const Divider(),
      Text('Consultar outro perfil',style:Theme.of(context).textTheme.titleLarge),
      const Text('Informe o ID exato. Não há busca por e-mail ou lista de perfis ligados a uma conta.'),
      TextField(controller:lookupId,maxLength:36,enabled:!busy,onChanged:(_)=>setState(()=>target=null),decoration:const InputDecoration(labelText:'ID do perfil')),
      OutlinedButton(onPressed:busy?null:lookup,child:const Text('Consultar')),
      if(t!=null)Card(child:Padding(padding:const EdgeInsets.all(12),child:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
        const CircleAvatar(child:Icon(Icons.person_outline)),
        Text(field(t,'displayName'),style:Theme.of(context).textTheme.titleLarge),
        SelectableText('ID: ${field(t,'profileId')}'),
        if(t['bio'] is String&&field(t,'bio').isNotEmpty)Text(field(t,'bio')),
        Wrap(children:[
          TextButton(onPressed:busy?null:report,child:const Text('Denunciar')),
          if(!s.profiles.any((p)=>p['id']==t['profileId']))TextButton(onPressed:busy?null:block,child:const Text('Bloquear')),
        ]),
      ]))),
      const Divider(),
      const Text('Avatar e capa: envio de mídia indisponível nesta versão.'),
      OutlinedButton(onPressed:busy?null:()=>setState(()=>showSecurity=true),child:const Text('Segurança da conta')),
      OutlinedButton(onPressed:busy?null:s.refreshAge,child:const Text('Consultar verificação')),
      FilledButton.tonal(onPressed:busy?null:s.logout,child:const Text('Sair')),
    ]);
  }
}
