import { Body, Controller, Headers, Post, HttpCode, UnauthorizedException } from '@nestjs/common';
import { IsUUID, IsOptional, IsIn, IsString, Length, Matches, IsArray, ArrayMinSize, ArrayMaxSize, ArrayUnique } from 'class-validator';
import { timingSafeEqual } from 'node:crypto';
import { IdentityService } from './identity.service';
class ResolveInput { @IsUUID() profileId!:string; }
class ProfileCardsInput {
 @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @ArrayUnique() @IsUUID('all',{each:true}) profileIds!:string[];
}
class PenaltyInput {
 @IsUUID() operationId!:string;
 @IsUUID() profileId!:string;
 @IsUUID() administratorId!:string;
 @IsIn(['suspend','reinstate']) action!:'suspend'|'reinstate';
 @IsString() @Length(10,1000) reason!:string;
}
class AgeDecisionInput {
 @IsUUID() eventId!:string;
 @IsUUID() requestId!:string;
 @IsIn(['approved','rejected','revoked']) decision!:'approved'|'rejected'|'revoked';
}
class RestrictedUnlockInput { @IsString() @Length(12,128) password!:string; }
class RestrictedCheckInput { @IsString() @Matches(/^restricted_[a-f0-9]{64}$/) restrictedToken!:string; }
class SocialActorInput { @IsOptional() @IsUUID() profileId?:string; }
@Controller('internal/v1')
export class InternalController {
 constructor(private readonly identity:IdentityService){}
 private restrictedAccess(key?:string){
  const expected=process.env.RESTRICTED_MODE_DEV_KEY;
  if(process.env.NODE_ENV==='production'||process.env.ALLOW_RESTRICTED_MODE_DEV!=='true'||!expected||!/^[a-f0-9]{64}$/.test(expected)||!key||!/^[a-f0-9]{64}$/.test(key)||!timingSafeEqual(Buffer.from(key),Buffer.from(expected)))throw new UnauthorizedException();
 }
 @Post('restricted-mode/unlock') @HttpCode(200)
 restrictedUnlock(@Body() body:RestrictedUnlockInput,@Headers('authorization') auth?:string,@Headers('x-service-key') key?:string){
  this.restrictedAccess(key);return this.identity.unlockRestricted(auth,body.password);
 }
 @Post('restricted-mode/check') @HttpCode(200)
 restrictedCheck(@Body() body:RestrictedCheckInput,@Headers('authorization') auth?:string,@Headers('x-service-key') key?:string){
  this.restrictedAccess(key);return this.identity.checkRestricted(auth,body.restrictedToken);
 }
 @Post('restricted-mode/lock') @HttpCode(200)
 restrictedLock(@Headers('authorization') auth?:string,@Headers('x-service-key') key?:string){
  this.restrictedAccess(key);return this.identity.lockRestricted(auth);
 }
 @Post('age-verification/decision') @HttpCode(200)
 ageDecision(@Body() body:AgeDecisionInput,@Headers('x-service-key') key?:string){
  const expected=process.env.AGE_VERIFIER_KEY;
  if(!expected||!/^[a-f0-9]{64}$/.test(expected)||!key||!/^[a-f0-9]{64}$/.test(key)||!timingSafeEqual(Buffer.from(key),Buffer.from(expected)))throw new UnauthorizedException();
  return this.identity.recordAgeDecision({eventId:body.eventId.toLowerCase(),requestId:body.requestId.toLowerCase(),decision:body.decision});
 }
 @Post('admin-profile') @HttpCode(200)
 adminProfile(@Body() body:ResolveInput,@Headers('x-service-key') key?:string){
  const expected=process.env.SERVICE_KEY_ADMIN;
  if(!expected||!/^[a-f0-9]{64}$/.test(expected)||!key||!/^[a-f0-9]{64}$/.test(key)||!timingSafeEqual(Buffer.from(key),Buffer.from(expected)))throw new UnauthorizedException();
  return this.identity.adminProfile(body.profileId.toLowerCase());
 }
 @Post('account-penalty') @HttpCode(200)
 penalty(@Body() body:PenaltyInput,@Headers('x-service-key') key?:string){
  const expected=process.env.SERVICE_KEY_ADMIN;
  if(!expected||!/^[a-f0-9]{64}$/.test(expected)||!key||!/^[a-f0-9]{64}$/.test(key)||!timingSafeEqual(Buffer.from(key),Buffer.from(expected)))throw new UnauthorizedException();
  return this.identity.applyPenalty({...body,operationId:body.operationId.toLowerCase(),profileId:body.profileId.toLowerCase(),administratorId:body.administratorId.toLowerCase()});
 }
 @Post('channel-actor') @HttpCode(200)
 channelActor(@Body() body:SocialActorInput,@Headers('authorization') auth?:string,@Headers('x-service-key') key?:string){
  const expected=process.env.SERVICE_KEY_CHANNELS,subjectKey=process.env.SUBJECT_KEY;
  if(!expected || !subjectKey || !/^[a-f0-9]{64}$/.test(expected) || !/^[a-f0-9]{64}$/.test(subjectKey) || !key || !/^[a-f0-9]{64}$/.test(key) || !timingSafeEqual(Buffer.from(key),Buffer.from(expected))) throw new UnauthorizedException();
  return this.identity.channelActor(auth,body.profileId,subjectKey);
 }
 @Post('profile-cards') @HttpCode(200)
 profileCards(@Body() body:ProfileCardsInput,@Headers('x-service-key') key?:string){
  const expected=process.env.SERVICE_KEY_SOCIAL;
  if(!expected||!/^[a-f0-9]{64}$/.test(expected)||!key||!/^[a-f0-9]{64}$/.test(key)||!timingSafeEqual(Buffer.from(key),Buffer.from(expected)))throw new UnauthorizedException();
  return this.identity.profileCards(body.profileIds);
 }
 @Post('public-target') @HttpCode(200)
 publicTarget(@Body() body:ResolveInput,@Headers('x-service-key') key?:string){
  const expected=process.env.SERVICE_KEY_SOCIAL;
  if(!expected || !/^[a-f0-9]{64}$/.test(expected) || !key || !/^[a-f0-9]{64}$/.test(key) || !timingSafeEqual(Buffer.from(key),Buffer.from(expected))) throw new UnauthorizedException();
  return this.identity.publicTarget(body.profileId);
 }
 @Post('social-actor') @HttpCode(200)
 socialActor(@Body() body:SocialActorInput,@Headers('authorization') auth?:string,@Headers('x-service-key') key?:string){
  const expected=process.env.SERVICE_KEY_SOCIAL,subjectKey=process.env.SUBJECT_KEY;
  if(!expected || !subjectKey || !/^[a-f0-9]{64}$/.test(expected) || !/^[a-f0-9]{64}$/.test(subjectKey) || !key || !/^[a-f0-9]{64}$/.test(key) || !timingSafeEqual(Buffer.from(key),Buffer.from(expected))) throw new UnauthorizedException();
  return this.identity.socialActor(auth,body.profileId,subjectKey);
 }
 @Post('messenger-target') @HttpCode(200)
 messengerTarget(@Body() body:ResolveInput,@Headers('x-service-key') key?:string){
  const expected=process.env.SERVICE_KEY_MESSENGER;
  if(!expected || !/^[a-f0-9]{64}$/.test(expected) || !key || !/^[a-f0-9]{64}$/.test(key) || !timingSafeEqual(Buffer.from(key),Buffer.from(expected))) throw new UnauthorizedException();
  return this.identity.messengerTarget(body.profileId);
 }
 @Post('trust-target') @HttpCode(200)
 target(@Body() body:ResolveInput,@Headers('x-service-key') key?:string){
  const expected=process.env.SERVICE_KEY_TRUST;
  const subjectKey=process.env.SUBJECT_KEY;
  if(!expected || !subjectKey || !/^[a-f0-9]{64}$/.test(expected) || !/^[a-f0-9]{64}$/.test(subjectKey) || !key || !/^[a-f0-9]{64}$/.test(key) || !timingSafeEqual(Buffer.from(key),Buffer.from(expected))) throw new UnauthorizedException();
  return this.identity.trustTarget(body.profileId,subjectKey);
 }
 @Post('resolve-profile') @HttpCode(200)
 resolve(@Body() body:ResolveInput,@Headers('authorization') auth?:string,@Headers('x-service-name') name?:string,@Headers('x-service-key') key?:string){
  if(!name || !['social','channels','messenger','trust','media','discovery','notifications'].includes(name)) throw new UnauthorizedException();
  const expected=process.env['SERVICE_KEY_'+name.toUpperCase()];
  const subjectKey=process.env.SUBJECT_KEY;
  if(!expected || !subjectKey || !/^[a-f0-9]{64}$/.test(expected) || !/^[a-f0-9]{64}$/.test(subjectKey) || !key || !/^[a-f0-9]{64}$/.test(key) || !timingSafeEqual(Buffer.from(key),Buffer.from(expected))) throw new UnauthorizedException();
  return this.identity.resolve(auth,body.profileId,name,subjectKey);
 }
}
