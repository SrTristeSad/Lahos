import { Body, Controller, Get, Post, Delete, Param, Headers, Put, ParseUUIDPipe, HttpCode, Header, BadRequestException } from '@nestjs/common';
import { IsEmail, IsString, Length, IsUUID, IsBoolean, Matches } from 'class-validator';
import { IdentityService } from './identity.service';
class Credentials {
 @IsEmail() @Length(3,254) email!: string;
 @IsString() @Length(12,128) password!: string;
}
class PasswordChange {
 @IsString() @Length(12,128) currentPassword!:string;
 @IsString() @Length(12,128) newPassword!:string;
}
class EmailCode {
 @IsString() @Matches(/^[0-9]{8}$/) code!:string;
}
class RecoveryRequest {
 @IsEmail() @Length(3,254) email!:string;
}
class RecoveryConfirm extends RecoveryRequest {
 @IsString() @Matches(/^[0-9]{8}$/) code!:string;
 @IsString() @Length(12,128) newPassword!:string;
}
class MfaBegin {
 @IsString() @Length(12,128) password!:string;
}
class MfaConfirm {
 @IsUUID() factorId!:string;
 @IsString() @Matches(/^[0-9]{6}$/) code!:string;
}
class MfaManage {
 @IsString() @Length(12,128) password!:string;
 @IsString() @Matches(/^(?:[0-9]{6}|[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{8}){3})$/) code!:string;
}
class MfaLogin {
 @IsString() @Matches(/^[a-f0-9]{64}$/) challenge!:string;
 @IsString() @Matches(/^(?:[0-9]{6}|[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{8}){3})$/) code!:string;
}
class Registration extends Credentials {
 @IsString() @Length(1,80) displayName!: string;
}
class ProfileInput {
 @IsString() @Length(1,80) displayName!: string;
}
class ProfileUpdate {
 @IsString() @Length(1,80) displayName!:string;
 @IsString() @Length(0,500) bio!:string;
 @IsBoolean() bioVisible!:boolean;
}
class PreferenceInput { @IsUUID() profileId!: string; }
@Controller('v1')
export class IdentityController {
 constructor(private readonly service:IdentityService){}
 @Get('health') health(){return this.service.health();}
 @Post('auth/register') register(@Body() body:Registration){return this.service.register(body.email,body.password,body.displayName);}
 @Post('auth/login') @HttpCode(200) @Header('Cache-Control','no-store') login(@Body() body:Credentials){return this.service.login(body.email,body.password);}
 // Direct Identity test routes, deliberately absent from Gateway.
 @Get('auth/mfa/status') @Header('Cache-Control','no-store')
 mfaStatus(@Headers('authorization') auth?:string){return this.service.mfaStatus(auth);}
 @Post('auth/mfa/begin') @HttpCode(200) @Header('Cache-Control','no-store')
 mfaBegin(@Body() body:MfaBegin,@Headers('authorization') auth?:string){return this.service.beginMfa(auth,body.password);}
 @Post('auth/mfa/confirm') @HttpCode(200) @Header('Cache-Control','no-store')
 mfaConfirm(@Body() body:MfaConfirm,@Headers('authorization') auth?:string){return this.service.confirmMfa(auth,body.factorId,body.code);}
 @Post('auth/mfa/login') @HttpCode(200) @Header('Cache-Control','no-store')
 mfaLogin(@Body() body:MfaLogin){return this.service.completeMfa(body.challenge,body.code);}
 @Post('auth/mfa/disable') @HttpCode(204) @Header('Cache-Control','no-store')
 mfaDisable(@Body() body:MfaManage,@Headers('authorization') auth?:string){return this.service.disableMfa(auth,body.password,body.code);}
 @Post('auth/mfa/replacement/begin') @HttpCode(200) @Header('Cache-Control','no-store')
 mfaReplace(@Body() body:MfaManage,@Headers('authorization') auth?:string){return this.service.beginMfaReplacement(auth,body.password,body.code);}
 @Post('auth/mfa/replacement/confirm') @HttpCode(200) @Header('Cache-Control','no-store')
 mfaReplaceConfirm(@Body() body:MfaConfirm,@Headers('authorization') auth?:string){return this.service.confirmMfaReplacement(auth,body.factorId,body.code);}
 @Post('auth/logout') @HttpCode(204) logout(@Headers('authorization') auth?:string){return this.service.logout(auth);}
 @Get('auth/sessions') sessions(@Headers('authorization') auth?:string){return this.service.sessions(auth);}
 @Delete('auth/sessions/:id') @HttpCode(204) revokeSession(@Param('id',ParseUUIDPipe) id:string,@Headers('authorization') auth?:string){return this.service.revokeSession(auth,id);}
 @Post('auth/sessions/revoke-others') @HttpCode(204) revokeOthers(@Headers('authorization') auth?:string){return this.service.revokeOtherSessions(auth);}
 @Put('auth/password') @HttpCode(204) changePassword(@Body() body:PasswordChange,@Headers('authorization') auth?:string){return this.service.changePassword(auth,body.currentPassword,body.newPassword);}
 // Not included in Gateway routes; synthetic development only.
 @Get('auth/email-status') emailStatus(@Headers('authorization') auth?:string){return this.service.emailStatus(auth);}
 @Post('auth/email-code') @HttpCode(202)
 emailCode(@Headers('authorization') auth?:string){return this.service.requestEmailCode(auth);}
 @Post('auth/email-confirm') @HttpCode(204)
 emailConfirm(@Body() body:EmailCode,@Headers('authorization') auth?:string){return this.service.confirmEmailCode(auth,body.code);}
 @Post('auth/recovery-request') @HttpCode(202)
 recoveryRequest(@Body() body:RecoveryRequest){return this.service.requestRecovery(body.email);}
 @Post('auth/recovery-confirm') @HttpCode(204)
 recoveryConfirm(@Body() body:RecoveryConfirm){return this.service.recoverPassword(body.email,body.code,body.newPassword);}
 @Get('age-verification') ageStatus(@Headers('authorization') auth?:string){return this.service.ageStatus(auth);}
 @Post('age-verification/request') @HttpCode(200)
 ageRequest(@Body() body:unknown,@Headers('authorization') auth?:string){
  if(body!==undefined&&(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).length))throw new BadRequestException('No verification data accepted');
  return this.service.startAgeVerification(auth);
 }
 @Get('profiles') profiles(@Headers('authorization') auth?:string){return this.service.profiles(auth);}
 @Post('profiles') create(@Body() body:ProfileInput,@Headers('authorization') auth?:string){return this.service.createProfile(auth,body.displayName);}
 @Put('profiles/:id') @HttpCode(204)
 update(@Param('id',ParseUUIDPipe) id:string,@Body() body:ProfileUpdate,@Headers('authorization') auth?:string){return this.service.updateProfile(auth,id,body);}
 @Delete('profiles/:id') @HttpCode(204) remove(@Param('id',ParseUUIDPipe) id:string,@Headers('authorization') auth?:string){return this.service.removeProfile(auth,id);}
 @Put('preferences/interaction-profile') preference(@Body() body:PreferenceInput,@Headers('authorization') auth?:string){return this.service.preference(auth,body.profileId);}
}
