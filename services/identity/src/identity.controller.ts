import { Body, Controller, Get, Post, Delete, Param, Headers, Put, ParseUUIDPipe, HttpCode, BadRequestException } from '@nestjs/common';
import { IsEmail, IsString, Length, IsUUID, IsBoolean } from 'class-validator';
import { IdentityService } from './identity.service';
class Credentials {
 @IsEmail() @Length(3,254) email!: string;
 @IsString() @Length(12,128) password!: string;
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
 @Post('auth/login') @HttpCode(200) login(@Body() body:Credentials){return this.service.login(body.email,body.password);}
 @Post('auth/logout') @HttpCode(204) logout(@Headers('authorization') auth?:string){return this.service.logout(auth);}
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
