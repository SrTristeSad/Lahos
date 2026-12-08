import 'api.dart';

final _uuid=RegExp(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$');
final _token=RegExp(r'^[a-f0-9]{64}$');
final _totp=RegExp(r'^[0-9]{6}$');
final _recovery=RegExp(r'^[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{8}){3}$');
bool validMfaCode(String code)=>_totp.hasMatch(code)||_recovery.hasMatch(code);
bool validTotp(String code)=>_totp.hasMatch(code);
bool validChallenge(String challenge)=>_token.hasMatch(challenge);
bool validFactor(String factor)=>_uuid.hasMatch(factor);
class MfaEnrollment{
  final String factorId,secret,provisioningUri;
  final DateTime expiresAt;
  const MfaEnrollment(this.factorId,this.secret,this.provisioningUri,this.expiresAt);
  factory MfaEnrollment.fromJson(Json data){
    final id=data['factorId'],raw=data['uri'],seconds=data['expiresIn'];
    if(id is! String||!validFactor(id)||raw is! String||raw.length>1024||seconds is! int||seconds<1||seconds>600){throw const ApiError(0);}
    final uri=Uri.tryParse(raw);
    final params=uri?.queryParameters;
    final secret=params?['secret'];
    if(uri==null||uri.scheme!='otpauth'||uri.host!='totp'||uri.userInfo.isNotEmpty||uri.hasPort||uri.hasFragment||params==null||
        uri.pathSegments.length!=1||!uri.pathSegments.single.startsWith('Lahos:')||
        params.length!=5||uri.queryParametersAll.values.any((values)=>values.length!=1)||
        secret==null||!RegExp(r'^[A-Z2-7]{32}$').hasMatch(secret)||params['issuer']!='Lahos'||params['algorithm']!='SHA1'||params['digits']!='6'||params['period']!='30'){
      throw const ApiError(0);
    }
    return MfaEnrollment(id,secret,raw,DateTime.now().add(Duration(seconds:seconds)));
  }
}
List<String> parseRecoveryCodes(Json data){
  final codes=data['recoveryCodes'];
  if(data['reauthenticate']!=true||codes is! List||codes.length!=10||codes.any((v)=>v is! String||!_recovery.hasMatch(v))||codes.toSet().length!=10){throw const ApiError(0);}
  return List<String>.unmodifiable(codes.cast<String>());
}
