import 'dart:typed_data';
import 'package:file_selector/file_selector.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import '../core/api.dart';
import '../core/media_data.dart';
import '../core/session.dart';
import 'feed.dart' show field,dateLabel,confirm;

const labels={'photo':'Foto','video':'Vídeo','short':'Short vertical'};
const states={'queued':'Na fila','processing':'Processando','ready':'Processado','failed':'Falha'};
const classifications={'pending':'Aguardando classificação','standard':'Classificação comum','restricted':'Restrito','blocked':'Bloqueado'};
Future<Uint8List?> pickFixture(String kind)async{
  final group=kind=='photo'?const XTypeGroup(label:'Imagem de teste',extensions:['jpg','jpeg','png'],mimeTypes:['image/jpeg','image/png']):const XTypeGroup(label:'Vídeo de teste',extensions:['mp4'],mimeTypes:['video/mp4']);
  final file=await openFile(acceptedTypeGroups:[group]);
  if(file==null){return null;}
  final max=mediaLimit(kind),size=await file.length();
  if(size<1||size>max){throw const ApiError(413);}
  final bytes=BytesBuilder(copy:false);
  await for(final chunk in file.openRead()){
    if(bytes.length+chunk.length>max){throw const ApiError(413);}
    bytes.add(chunk);
  }
  final value=bytes.takeBytes();
  if(value.length!=size||!validMedia(kind,value)){throw const ApiError(415);}
  return value;
}
class MediaScreen extends StatefulWidget{
  final Session session;
  final VoidCallback onClose;
  const MediaScreen({super.key,required this.session,required this.onClose});
  @override State<MediaScreen> createState()=>_MediaScreenState();
}
class _MediaScreenState extends State<MediaScreen>{
  List<Json> items=[];
  bool loading=false,uploading=false,serverEnabled=false,confirmed=false;
  String kind='photo';
  String? error,notice;
  bool get dev=>kDebugMode&&widget.session.enableMediaDev&&serverEnabled;
  @override void initState(){super.initState();load();}
  Future<void> load()async{
    if(loading){return;}
    setState((){loading=true;error=null;serverEnabled=false;});
    try{
      final caps=asObject(await widget.session.auth('GET','/v1/media/capabilities',profile:true));
      final data=asObject(await widget.session.auth('GET','/v1/media/assets',profile:true));
      if(!mounted){return;}
      setState((){
        items=asList(data['items']);
        serverEnabled=caps['uploadEnabled']==true&&caps['syntheticOnly']==true&&caps['publicationEnabled']==false;
      });
    }catch(e){if(mounted){setState((){items=[];error=errorText(e);});}}
    finally{if(mounted){setState(()=>loading=false);}}
  }
  Future<void> select()async{
    final session=widget.session,selectedKind=kind;
    if(!dev||loading||uploading||session.pickingMedia){return;}
    if(!await confirm(context,'Selecionar arquivo de teste','Use apenas uma imagem ou vídeo sintético, sem pessoas ou dados pessoais. O arquivo não será enviado agora.')||!mounted){return;}
    setState((){error=null;notice=null;confirmed=false;});
    try{await session.stageMedia(selectedKind,()=>pickFixture(selectedKind));}
    catch(e){if(mounted){setState(()=>error=errorText(e));}}
  }
  Future<void> upload()async{
    if(!dev||!confirmed||loading||uploading||widget.session.mediaDraft==null){return;}
    setState((){uploading=true;error=null;notice=null;confirmed=false;});
    try{
      final row=await widget.session.uploadMedia();
      if(!mounted){return;}
      setState(()=>notice='Arquivo recebido para processamento: ${field(row,'id')}');
      await load();
    }catch(e){
      if(mounted){setState(()=>error='${errorText(e)} Atualize a lista antes de selecionar e enviar novamente.');}
    }finally{if(mounted){setState(()=>uploading=false);}}
  }
  @override Widget build(BuildContext context){
    final draft=widget.session.mediaDraft;
    return RefreshIndicator(onRefresh:load,child:ListView(physics:const AlwaysScrollableScrollPhysics(),padding:const EdgeInsets.all(16),children:[
      Row(children:[IconButton(onPressed:uploading?null:widget.onClose,icon:const Icon(Icons.arrow_back),tooltip:'Voltar'),Expanded(child:Text('Minhas mídias',style:Theme.of(context).textTheme.titleLarge)),IconButton(onPressed:loading||uploading?null:load,icon:const Icon(Icons.refresh),tooltip:'Atualizar processamento')]),
      const Text('Arquivos privados do perfil ativo. Processamento e classificação não equivalem à autorização de publicação.'),
      if(error!=null)Text(error!,style:TextStyle(color:Theme.of(context).colorScheme.error)),
      if(notice!=null)Text(notice!),
      if(loading||uploading)const LinearProgressIndicator(),
      if(!dev)const Card(child:Padding(padding:EdgeInsets.all(16),child:Text('Envio indisponível. A produção permanece bloqueada até a integração de verificação e moderação.'))),
      if(dev)Card(child:Padding(padding:const EdgeInsets.all(12),child:Column(crossAxisAlignment:CrossAxisAlignment.stretch,children:[
        const Text('Ambiente de desenvolvimento · somente arquivos sintéticos',style:TextStyle(fontWeight:FontWeight.bold)),
        const Text('JPEG/PNG até 8 MiB. MP4 até 32 MiB; Shorts devem ser verticais. O servidor valida o conteúdo técnico. Não use mídia real de usuários.'),
        DropdownButton<String>(value:kind,isExpanded:true,items:labels.entries.map((e)=>DropdownMenuItem(value:e.key,child:Text(e.value))).toList(),onChanged:loading||uploading||widget.session.pickingMedia?null:(v){if(v!=null){setState(()=>kind=v);}}),
        OutlinedButton(onPressed:loading||uploading||widget.session.pickingMedia?null:select,child:Text(widget.session.pickingMedia?'Selecionando…':'Selecionar arquivo de teste')),
        if(draft!=null)...[
          Text('Selecionado: ${labels[draft.kind]} · ${(draft.bytes.length/1048576).toStringAsFixed(2)} MiB'),
          CheckboxListTile(value:confirmed,onChanged:uploading?null:(v)=>setState(()=>confirmed=v==true),title:const Text('Confirmo que é um arquivo sintético de teste, sem dados pessoais.')),
          FilledButton(onPressed:confirmed&&!loading&&!uploading?upload:null,child:const Text('Enviar para processamento')),
          TextButton(onPressed:uploading?null:(){widget.session.discardMedia();setState(()=>confirmed=false);},child:const Text('Descartar seleção')),
        ],
      ]))),
      const SizedBox(height:12),Text('Processamento',style:Theme.of(context).textTheme.titleLarge),
      if(!loading&&items.isEmpty&&error==null)const Text('Nenhum arquivo encontrado neste perfil.'),
      for(final item in items)Card(child:ListTile(
        leading:Icon(item['kind']=='photo'?Icons.image_outlined:Icons.video_file_outlined),
        title:Text('${labels[item['kind']]??'Mídia'} · ${states[item['state']]??'Estado indisponível'}'),
        subtitle:Column(crossAxisAlignment:CrossAxisAlignment.start,children:[
          Text(classifications[item['classification']]??'Classificação indisponível'),
          Text(dateLabel(field(item,'createdAt'))),
          SelectableText(field(item,'id')),
          if(item['width'] is int&&item['height'] is int)Text('${item['width']} × ${item['height']}'),
        ]),
      )),
      const Text('Sem prévia, reprodução, publicação, avatar ou capa. Consulte novamente para acompanhar o estado.'),
    ]));
  }
}
