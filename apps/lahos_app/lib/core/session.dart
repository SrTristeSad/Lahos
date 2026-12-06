import 'dart:async';
import 'dart:typed_data' as typed;
import 'package:flutter/foundation.dart';
import 'api.dart';
import 'realtime.dart';
import 'media_data.dart';

enum Phase { signedOut, checking, ageRequired, ready, unavailable }
class Session extends ChangeNotifier {
  final Gateway api;
  final Realtime realtime;
  final bool enableMediaDev;
  bool get mediaDevelopmentAllowed=>enableMediaDev&&kDebugMode&&['localhost','127.0.0.1','10.0.2.2'].contains(api.base.host);
  MediaDraft? _mediaDraft;
  bool _pickingMedia=false;
  bool get pickingMedia=>_pickingMedia;
  MediaDraft? get mediaDraft=>phase==Phase.ready&&_mediaDraft?.profileId==selectedProfile?_mediaDraft:null;
  bool _foreground=true;
  int _profileEpoch=0;
  String? _token;
  DateTime? _expiry;
  Timer? _timer;
  int _generation=0;
  bool _disposed=false;
  Phase phase=Phase.signedOut;
  String ageState='not_started';
  String? expiresAt,notice,selectedProfile;
  List<Json> profiles=[];
  Session(this.api,{bool enableRealtime=false,this.enableMediaDev=false,SocketConnector connector=nativeConnector}):realtime=Realtime(api.base,enabled:enableRealtime,connect:connector);
  bool get signedIn=>_token!=null;
  bool get isForeground=>_foreground;
  void _notify(){
    if(_disposed){return;}
    final active=_foreground&&phase==Phase.ready;
    if(phase!=Phase.checking&&(phase!=Phase.ready||_mediaDraft?.profileId!=selectedProfile)){_mediaDraft=null;}
    realtime.bind(active?_token:null,active?selectedProfile:null);
    notifyListeners();
  }
  void setForeground(bool value){
    _foreground=value;
    if(!value){_profileEpoch++;_mediaDraft=null;realtime.bind(null,null);}
  }
  void _clear([String? reason]){
    _generation++;_timer?.cancel();_mediaDraft=null;_token=null;_expiry=null;
    profiles=[];selectedProfile=null;ageState='not_started';expiresAt=null;
    phase=Phase.signedOut;notice=reason;_notify();
  }
  Future<void> register(String email,String password,String name)async{
    await api.call('POST','/v1/auth/register',body:{'email':email.trim(),'password':password,'displayName':name.trim()});
  }
  Future<void> login(String email,String password)async{
    final generation=++_generation;
    final data=asObject(await api.call('POST','/v1/auth/login',body:{'email':email.trim(),'password':password}));
    if(_disposed||generation!=_generation)return;
    final token=data['accessToken'],seconds=data['expiresIn'];
    if(token is! String||!RegExp(r'^[a-f0-9]{64}$').hasMatch(token)||seconds is! int||seconds<=0||seconds>86400)throw const ApiError(0);
    _token=token;_expiry=DateTime.now().add(Duration(seconds:seconds));notice=null;
    _timer?.cancel();_timer=Timer(Duration(seconds:seconds),()=>_clear('Sessão expirada.'));
    await refreshAge();
  }
  Future<dynamic> auth(String method,String path,{Json? body,Map<String,String>? query,bool profile=false,typed.Uint8List? binary,String? mediaKind})async{
    if(binary!=null&&(!mediaDevelopmentAllowed||!profile)){throw const ApiError(403);}
    if(profile&&(phase!=Phase.ready||selectedProfile==null||!_foreground))throw const ApiError(403);
    final token=_token;
    if(token==null||_expiry==null||!DateTime.now().isBefore(_expiry!)){_clear('Entre novamente.');throw const ApiError(401);}
    final generation=_generation;
    final activeProfile=selectedProfile;
    final epoch=_profileEpoch;
    try{
      final value=await api.call(method,path,token:token,profile:profile?activeProfile:null,body:body,query:query,binary:binary,mediaKind:mediaKind);
      if(_disposed||generation!=_generation||(profile&&(phase!=Phase.ready||activeProfile!=selectedProfile||epoch!=_profileEpoch||!_foreground)))throw const ApiError(0);
      return value;
    }on ApiError catch(e){if(generation==_generation&&e.status==401&&(!profile||(epoch==_profileEpoch&&activeProfile==selectedProfile)))_clear('Sessão inválida ou revogada.');rethrow;}
  }
  Future<void> refreshAge()async{
    if(!signedIn||phase==Phase.checking)return;
    final generation=_generation;
    _profileEpoch++;phase=Phase.checking;profiles=[];selectedProfile=null;notice=null;_notify();
    try{
      final status=asObject(await auth('GET','/v1/age-verification'));
      ageState=status['state'] is String?status['state'] as String:'unknown';
      expiresAt=status['expiresAt'] is String?status['expiresAt'] as String:null;
      if(status['ageVerified']!=true||ageState!='approved'){phase=Phase.ageRequired;}
      else{await reloadProfiles(notify:false);if(generation!=_generation)return;phase=Phase.ready;}
    }catch(e){if(generation==_generation){phase=Phase.unavailable;notice=errorText(e);}}
    finally{if(generation==_generation)_notify();}
  }
  Future<void> startVerification()async{
    await auth('POST','/v1/age-verification/request',body:{});
    await refreshAge();
  }
  Future<void> reloadProfiles({bool notify=true})async{
    final items=asList(await auth('GET','/v1/profiles'));
    if(items.isEmpty||items.any((p)=>p['id'] is! String||p['display_name'] is! String))throw const ApiError(0);
    final public=items.where((p)=>p['slot']==0);
    if(public.isEmpty)throw const ApiError(0);
    final defaults=items.where((p)=>p['interaction_default']==true);
    final next=(defaults.isEmpty?public.first:defaults.first)['id'] as String;
    if(next!=selectedProfile){_profileEpoch++;}
    profiles=items;selectedProfile=next;
    if(notify)_notify();
  }
  Future<void> chooseProfile(String id)async{
    if(phase!=Phase.ready||!profiles.any((p)=>p['id']==id))throw const ApiError(403);
    await auth('PUT','/v1/preferences/interaction-profile',body:{'profileId':id});
    await reloadProfiles();
  }
  Future<void> createProfile(String name)async{
    if(phase!=Phase.ready)throw const ApiError(403);
    await auth('POST','/v1/profiles',body:{'displayName':name.trim()});
    await reloadProfiles();
  }
  Future<void> updateProfile(String id,String name,String bio,bool visible)async{
    if(phase!=Phase.ready||!profiles.any((p)=>p['id']==id)){throw const ApiError(403);}
    await auth('PUT','/v1/profiles/$id',body:{'displayName':name.trim(),'bio':bio.trim(),'bioVisible':visible});
    await reloadProfiles();
  }
  Future<void> deleteAlternate(String id)async{
    if(phase!=Phase.ready||!profiles.any((p)=>p['id']==id&&p['slot']!=0)){throw const ApiError(403);}
    await auth('DELETE','/v1/profiles/$id');
    await reloadProfiles();
  }
  // The Android system picker may temporarily take the app out of the
  // foreground. Keep the selection only after the same session and identity
  // have passed the resume authorization check.
  Future<void> stageMedia(String kind,Future<typed.Uint8List?> Function() picker)async{
    final owner=selectedProfile,generation=_generation;
    if(!mediaDevelopmentAllowed||!_foreground||phase!=Phase.ready||owner==null||_pickingMedia||!mediaKinds.contains(kind)){throw const ApiError(403);}
    _pickingMedia=true;_mediaDraft=null;_notify();
    try{
      final bytes=await picker();
      if(bytes==null){return;}
      if(!validMedia(kind,bytes)){throw const ApiError(415);}
      for(var i=0;i<100&&!_disposed&&generation==_generation&&(!_foreground||phase==Phase.checking);i++){
        await Future<void>.delayed(const Duration(milliseconds:200));
      }
      if(_disposed||generation!=_generation||!_foreground||phase!=Phase.ready||selectedProfile!=owner){throw const ApiError(403);}
      _mediaDraft=MediaDraft(owner,kind,bytes);
    }finally{_pickingMedia=false;_notify();}
  }
  void discardMedia(){_mediaDraft=null;_notify();}
  Future<Json> uploadMedia()async{
    final draft=mediaDraft;
    if(draft==null||!mediaDevelopmentAllowed||!_foreground){throw const ApiError(403);}
    final capabilities=asObject(await auth('GET','/v1/media/capabilities',profile:true));
    if(capabilities['uploadEnabled']!=true||capabilities['syntheticOnly']!=true||capabilities['publicationEnabled']!=false||mediaDraft!=draft){throw const ApiError(403);}
    // An uncertain response must not automatically repeat the upload.
    discardMedia();
    return asObject(await auth('POST','/v1/media/assets',profile:true,binary:draft.bytes,mediaKind:draft.kind));
  }
  Future<List<Json>> activeSessions()async{
    if(!_foreground){throw const ApiError(403);}
    return asList(asObject(await auth('GET','/v1/auth/sessions'))['items']);
  }
  Future<void> revokeSession(String id)async{
    if(!_foreground||!RegExp(r'^[0-9a-fA-F-]{36}
    final token=_token;_clear('Sessão local encerrada.');
    if(token==null)return;
    try{await api.call('POST','/v1/auth/logout',token:token);}
    catch(_){if(!signedIn){notice='Sessão local encerrada; revogação no servidor não confirmada.';_notify();}}
  }
  @override void dispose(){realtime.dispose();_mediaDraft=null;_disposed=true;_generation++;_timer?.cancel();_token=null;api.close();super.dispose();}
}
).hasMatch(id)){throw const ApiError(400);}
    await auth('DELETE','/v1/auth/sessions/$id');
  }
  Future<void> revokeOthers()async{
    if(!_foreground){throw const ApiError(403);}
    await auth('POST','/v1/auth/sessions/revoke-others');
  }
  Future<void> changePassword(String current,String next)async{
    if(!_foreground){throw const ApiError(403);}
    final generation=_generation;
    try{
      await auth('PUT','/v1/auth/password',body:{'currentPassword':current,'newPassword':next});
      if(!_disposed&&generation==_generation){_clear('Senha alterada. Entre novamente.');}
    }on ApiError catch(e){
      if(!_disposed&&generation==_generation&&(e.status==0||e.status>=500)){
        _clear('Resultado da alteração não confirmado. Entre novamente; não repita automaticamente.');
      }
      rethrow;
    }
  }
  Future<void> logout()async{
    final token=_token;_clear('Sessão local encerrada.');
    if(token==null)return;
    try{await api.call('POST','/v1/auth/logout',token:token);}
    catch(_){if(!signedIn){notice='Sessão local encerrada; revogação no servidor não confirmada.';_notify();}}
  }
  @override void dispose(){realtime.dispose();_mediaDraft=null;_disposed=true;_generation++;_timer?.cancel();_token=null;api.close();super.dispose();}
}
