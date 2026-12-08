import {HttpException} from '@nestjs/common';
import {readMfaKeys} from './mfa-totp';
export function mfaKeys(){
 // Enrollment and challenge completion are deliberately limited to
 // isolated test instances. Existing enabled factors never fail open.
 if(process.env.NODE_ENV!=='test'||process.env.MFA_TEST_ENABLED!=='true'){
  throw new HttpException('Second factor unavailable',503);
 }
 try{return readMfaKeys(process.env.MFA_ENCRYPTION_KEY??'',process.env.MFA_RECOVERY_KEY??'');}
 catch{throw new HttpException('Second factor unavailable',503);}
}
