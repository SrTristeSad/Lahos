import 'dart:async';
import 'package:flutter/foundation.dart';
import 'api.dart';
import 'realtime.dart';

enum Phase { signedOut, checking, ageRequired, ready, unavailable }
class Session extends ChangeNotifier {
  final Gateway api;
  final Realtime realtime;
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
  Session(this.api,{bool enableRealtime=false,SocketConnector connector=nativeConnector}):realtime=Realtime(api.base,enabled:enableRealtime,connect:connector);
  bool get signedIn=>_token!=null;
  bool get isForeground=>_foreground;
  void _notify(){
    if(_disposed){return;}
    final active=_foreground&&phase==Phase.ready;
    realtime.bind(active?_token:null,active?selectedProfile:null);
    notifyListeners();
  }
  void setForeground(bool value){
    _foreground=value;
    if(!value){_profileEpoch++;realtime.bind(null,null);}
  }
  void _clear([String? reason]){
    _generation++;_timer?.cancel();_token=null;_expiry=null;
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
  Future<dynamic> auth(String method,String path,{Json? body,Map<String,String>? query,bool profile=false})async{
    if(profile&&(phase!=Phase.ready||selectedProfile==null||!_foreground))throw const ApiError(403);
    final token=_token;
    if(token==null||_expiry==null||!DateTime.now().isBefore(_expiry!)){_clear('Entre novamente.');throw const ApiError(401);}
    final generation=_generation;
    final activeProfile=selectedProfile;
    final epoch=_profileEpoch;
    try{
      final value=await api.call(method,path,token:token,profile:profile?activeProfile:null,body:body,query:query);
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
  Future<void> logout()async{
    final token=_token;_clear('Sessão local encerrada.');
    if(token==null)return;
    try{await api.call('POST','/v1/auth/logout',token:token);}
    catch(_){if(!signedIn){notice='Sessão local encerrada; revogação no servidor não confirmada.';_notify();}}
  }
  @override void dispose(){realtime.dispose();_disposed=true;_generation++;_timer?.cancel();_token=null;api.close();super.dispose();}
}
