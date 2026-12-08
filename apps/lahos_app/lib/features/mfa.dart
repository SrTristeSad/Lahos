import 'dart:async';
import 'package:flutter/material.dart';
import 'package:qr_flutter/qr_flutter.dart';
import '../core/api.dart';
import '../core/session.dart';
import '../core/mfa_data.dart';

class MfaSettings extends StatefulWidget{
  final Session session;
  final VoidCallback onClose;
  const MfaSettings({super.key,required this.session,required this.onClose});
  @override State<MfaSettings> createState()=>_MfaSettingsState();
}
class _MfaSettingsState extends State<MfaSettings> with WidgetsBindingObserver{
  final password=TextEditingController(),code=TextEditingController();
  Json? status;
  MfaEnrollment? enrollment;
  String? action,error;
  bool busy=false;
  int epoch=0;
  Timer? enrollmentTimer;
  @override void initState(){super.initState();WidgetsBinding.instance.addObserver(this);if(widget.session.mfaTestAllowed){load();}}
  @override void dispose(){WidgetsBinding.instance.removeObserver(this);enrollmentTimer?.cancel();password.dispose();code.dispose();super.dispose();}
  @override void didChangeAppLifecycleState(AppLifecycleState state){
    if(state!=AppLifecycleState.resumed&&mounted){epoch++;enrollmentTimer?.cancel();password.clear();code.clear();setState((){enrollment=null;action=null;busy=false;});}
  }
  Future<void> perform(Future<void> Function(int) task)async{
    if(busy){return;}
    final attempt=++epoch;
    setState((){busy=true;error=null;});
    try{await task(attempt);}
    catch(e){if(mounted&&attempt==epoch){setState(()=>error=errorText(e));}}
    finally{if(mounted&&attempt==epoch){setState(()=>busy=false);}}
  }
  Future<void> load()=>perform((attempt)async{
    final value=await widget.session.mfaStatus();
    if(mounted&&attempt==epoch){setState(()=>status=value);}
  });
  Future<void> begin()async{
    final pw=password.text,old=code.text,selected=action;
    password.clear();code.clear();
    await perform((attempt)async{
      if(selected=='disable'){await widget.session.disableMfa(pw,old);return;}
      final pending=await widget.session.beginMfa(pw,oldCode:selected=='replace'?old:null);
      if(mounted&&attempt==epoch){
        enrollmentTimer?.cancel();
        enrollmentTimer=Timer(pending.expiresAt.difference(DateTime.now()),(){
          if(mounted&&enrollment==pending){epoch++;code.clear();setState((){enrollment=null;action=null;busy=false;error='Configuração expirada. Inicie novamente.';});}
        });
        setState(()=>enrollment=pending);
      }
    });
  }
  Future<void> finish()async{
    final pending=enrollment;
    if(pending==null||!DateTime.now().isBefore(pending.expiresAt)){setState((){enrollment=null;action=null;error='Configuração expirada. Inicie novamente.';});return;}
    final value=code.text;code.clear();
    await perform((_)=>widget.session.confirmMfa(pending.factorId,value,replacement:action=='replace'));
  }
  void cancel(){enrollmentTimer?.cancel();password.clear();code.clear();setState((){action=null;enrollment=null;error=null;});}
  @override Widget build(BuildContext context){
    final available=widget.session.mfaTestAllowed&&status?['available']==true;
    final enabled=status?['enabled']==true;
    return ListView(padding:const EdgeInsets.all(20),children:[
      Row(children:[IconButton(onPressed:busy?null:widget.onClose,tooltip:'Voltar',icon:const Icon(Icons.arrow_back)),Expanded(child:Text('Autenticação em dois fatores',style:Theme.of(context).textTheme.titleLarge))]),
      const Icon(Icons.shield_outlined,size:64),const SizedBox(height:12),
      const Text('Use um aplicativo autenticador para gerar códigos de seis dígitos a cada 30 segundos.'),
      if(!widget.session.mfaTestAllowed)...[
        const Card(child:Padding(padding:EdgeInsets.all(16),child:Text('Ainda indisponível nesta versão. Nenhum código ou senha será solicitado.'))),
        const FilledButton(onPressed:null,child:Text('Configurar autenticador')),
      ]else...[
        const Text('Ambiente sintético de testes. Não utilize uma conta real.'),
        if(error!=null)Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error)),
        if(busy)const LinearProgressIndicator(),
        if(!available)OutlinedButton(onPressed:busy?null:load,child:const Text('Consultar disponibilidade')),
        if(available&&action==null)...[
          Text(enabled?'Autenticador ativo':'Autenticador não configurado'),
          if(!enabled)FilledButton(onPressed:busy?null:()=>setState(()=>action='enable'),child:const Text('Configurar autenticador')),
          if(enabled)...[
            OutlinedButton(onPressed:busy?null:()=>setState(()=>action='replace'),child:const Text('Substituir autenticador')),
            OutlinedButton(onPressed:busy?null:()=>setState(()=>action='disable'),child:const Text('Desativar autenticador')),
          ],
        ],
        if(available&&action!=null&&enrollment==null)...[
          Text(action=='disable'?'Desativar a proteção e encerrar todas as sessões?':'Confirme sua identidade.'),
          TextField(controller:password,obscureText:true,autocorrect:false,enableSuggestions:false,maxLength:128,enabled:!busy,decoration:const InputDecoration(labelText:'Senha atual')),
          if(action!='enable')TextField(controller:code,obscureText:true,autocorrect:false,enableSuggestions:false,maxLength:35,enabled:!busy,decoration:const InputDecoration(labelText:'Código atual ou de recuperação')),
          FilledButton(onPressed:busy?null:begin,child:Text(action=='disable'?'Confirmar desativação':'Continuar')),
          TextButton(onPressed:busy?null:cancel,child:const Text('Cancelar')),
        ],
        if(available&&enrollment!=null)...[
          const Text('Escaneie com o aplicativo autenticador em outro aparelho.'),
          Center(child:MfaProvisioningQr(enrollment:enrollment!)),
          const Text('Ou adicione manualmente: Lahos, TOTP, SHA1, 6 dígitos, 30 segundos. Mantenha o Lahos aberto durante a configuração.'),
          Text(enrollment!.secret,style:Theme.of(context).textTheme.titleMedium),
          const Text('Chave privada: não compartilhe. Validade da configuração: até dez minutos.'),
          TextField(controller:code,keyboardType:TextInputType.number,obscureText:true,autocorrect:false,enableSuggestions:false,maxLength:6,enabled:!busy,decoration:const InputDecoration(labelText:'Código do novo autenticador')),
          FilledButton(onPressed:busy?null:finish,child:const Text('Confirmar autenticador')),
          TextButton(onPressed:busy?null:cancel,child:const Text('Cancelar')),
        ],
      ],
    ]);
  }
}
// Render the validated otpauth URI entirely on-device; no image requests,
// network generator, clipboard or export. White quiet zone in both themes.
class MfaProvisioningQr extends StatelessWidget{
  final MfaEnrollment enrollment;
  const MfaProvisioningQr({super.key,required this.enrollment});
  @override Widget build(BuildContext context)=>LayoutBuilder(builder:(context,constraints){
    final size=constraints.maxWidth.clamp(0.0,260.0).toDouble();
    return QrImageView(
      data:enrollment.provisioningUri,size:size,version:QrVersions.auto,
      padding:const EdgeInsets.all(20),backgroundColor:Colors.white,
      errorCorrectionLevel:QrErrorCorrectLevel.M,
      semanticsLabel:'Código QR privado do autenticador',
      errorStateBuilder:(_,_)=>const Center(child:Text('QR indisponível. Use a chave manual.')),
    );
  });
}
class MfaLoginScreen extends StatefulWidget{
  final Session session;
  const MfaLoginScreen({super.key,required this.session});
  @override State<MfaLoginScreen> createState()=>_MfaLoginScreenState();
}
class _MfaLoginScreenState extends State<MfaLoginScreen>{
  final code=TextEditingController();
  bool busy=false;
  String? error;
  @override void dispose(){code.dispose();super.dispose();}
  Future<void> submit()async{
    if(busy){return;}
    final value=code.text.trim();code.clear();setState((){busy=true;error=null;});
    try{await widget.session.completeMfaLogin(value);}
    catch(e){if(mounted){setState(()=>error=errorText(e));}}
    finally{if(mounted){setState(()=>busy=false);}}
  }
  @override Widget build(BuildContext context)=>Scaffold(body:SafeArea(child:ListView(padding:const EdgeInsets.all(24),children:[
    const Icon(Icons.shield_outlined,size:64),Text('Confirme o segundo fator',style:Theme.of(context).textTheme.headlineSmall),
    const Text('Use um código atual do autenticador ou um código de recuperação ainda não utilizado.'),
    if(error!=null)Text(error!),
    TextField(controller:code,obscureText:true,autocorrect:false,enableSuggestions:false,maxLength:35,enabled:!busy,decoration:const InputDecoration(labelText:'Código de segurança')),
    FilledButton(onPressed:busy?null:submit,child:const Text('Confirmar login')),
    TextButton(onPressed:widget.session.closeMfaFlow,child:const Text('Voltar ao login')),
  ])));
}
class MfaRecoveryScreen extends StatefulWidget{
  final Session session;
  const MfaRecoveryScreen({super.key,required this.session});
  @override State<MfaRecoveryScreen> createState()=>_MfaRecoveryScreenState();
}
class _MfaRecoveryScreenState extends State<MfaRecoveryScreen>{
  bool saved=false;
  @override Widget build(BuildContext context)=>Scaffold(body:SafeArea(child:ListView(padding:const EdgeInsets.all(24),children:[
    Text('Códigos de recuperação',style:Theme.of(context).textTheme.headlineSmall),
    const Text('Guarde-os offline. Cada código funciona uma vez. Esta tela será encerrada ao sair do aplicativo ou em cinco minutos. Não compartilhe nem capture a tela.'),
    const SizedBox(height:12),
    for(final code in widget.session.recoveryCodes)Padding(padding:const EdgeInsets.symmetric(vertical:4),child:Text(code,style:const TextStyle(fontFamily:'monospace'))),
    CheckboxListTile(value:saved,onChanged:(value)=>setState(()=>saved=value??false),title:const Text('Guardei os códigos em local seguro')),
    FilledButton(onPressed:saved?widget.session.closeMfaFlow:null,child:const Text('Voltar ao login')),
  ])));
}
