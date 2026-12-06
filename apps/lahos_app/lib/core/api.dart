import 'dart:async';
import 'dart:convert';
import 'dart:typed_data' as typed;
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'media_data.dart';

typedef Json = Map<String,dynamic>;
class ApiError implements Exception {
  final int status;
  const ApiError(this.status);
  String get message => switch(status) {
    400 => 'Confira os dados informados.',
    401 => 'Credenciais inválidas ou sessão encerrada.',
    403 => 'Acesso indisponível para esta conta.',
    404 => 'Recurso indisponível.',
    413 => 'Arquivo maior que o limite permitido.',
    415 => 'Formato de arquivo não aceito.',
    409 => 'Operação indisponível ou conflitante.',
    429 => 'Muitas tentativas. Tente mais tarde.',
    503 => 'Serviço temporariamente indisponível.',
    _ => 'Não foi possível confirmar a resposta do servidor.',
  };
}
String errorText(Object e)=>e is ApiError?e.message:'Não foi possível concluir a operação.';
Json asObject(dynamic value){
  if(value is! Map<String,dynamic>)throw const ApiError(0);
  return value;
}
List<Json> asList(dynamic value){
  if(value is! List)throw const ApiError(0);
  return value.map(asObject).toList(growable:false);
}
class Gateway {
  final Uri base;
  final http.Client client;
  Gateway(this.base,{http.Client? client,bool localDebug=false}):client=client??http.Client(){
    final local=['127.0.0.1','localhost','10.0.2.2'].contains(base.host);
    if(!base.hasAuthority||base.host.isEmpty||base.userInfo.isNotEmpty||base.hasQuery||base.hasFragment||
        !['','/'].contains(base.path)||!(base.scheme=='https'||(kDebugMode&&localDebug&&local&&base.scheme=='http'))){
      throw ArgumentError('Gateway inválido');
    }
  }
  factory Gateway.fromEnvironment()=>Gateway(
    Uri.parse(const String.fromEnvironment('LAHOS_API_URL',defaultValue:'https://lahos.invalid')),
    localDebug:const bool.fromEnvironment('LAHOS_ALLOW_LOCAL_HTTP'),
  );
  Future<dynamic> call(String method,String path,{String? token,String? profile,Json? body,Map<String,String>? query,typed.Uint8List? binary,String? mediaKind})async{
    if(binary!=null&&(!kDebugMode||method!='POST'||path!='/v1/media/assets'||body!=null||mediaKind==null||!validMedia(mediaKind,binary))){throw const ApiError(400);}
    if(!path.startsWith('/v1/')||path.contains('..')||path.contains('?')||path.contains('#'))throw ArgumentError('Rota inválida');
    final req=http.Request(method,base.replace(path:path,queryParameters:query))
      ..followRedirects=false
      ..headers['Accept']='application/json';
    if(token!=null)req.headers['Authorization']='Bearer $token';
    if(profile!=null)req.headers['X-Profile-Id']=profile;
    if(body!=null){req.headers['Content-Type']='application/json';req.body=jsonEncode(body);}
    if(binary!=null){req.headers['Content-Type']='application/octet-stream';req.headers['X-Media-Kind']=mediaKind!;req.bodyBytes=binary;}
    final timeout=Duration(seconds:binary==null?15:65);
    try{
      final response=await client.send(req).timeout(timeout);
      if(response.statusCode<200||response.statusCode>=300){
        final sub=response.stream.listen((_){});
        await sub.cancel();throw ApiError(response.statusCode);
      }
      if(response.statusCode==204)return null;
      if(response.statusCode==202&&method=='POST'&&path.endsWith('/report')){
        final sub=response.stream.listen((_){ });await sub.cancel();return null;
      }
      final bytes=<int>[];
      await for(final chunk in response.stream.timeout(const Duration(seconds:15))){
        if(bytes.length+chunk.length>1048576)throw const ApiError(0);
        bytes.addAll(chunk);
      }
      if(!(response.headers['content-type']??'').contains('application/json'))throw const ApiError(0);
      return jsonDecode(utf8.decode(bytes));
    }on ApiError{rethrow;}catch(_){throw const ApiError(0);}
  }
  void close()=>client.close();
}
