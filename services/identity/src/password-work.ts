import {HttpException} from '@nestjs/common';

// Shared budget across all password hashing paths in this Identity process.
// Reject instead of queuing unbounded password data or native work.
export class PasswordWork {
 private active=0;
 async run<T>(work:()=>Promise<T>):Promise<T>{
  if(this.active>=2)throw new HttpException('Authentication busy',429);
  this.active++;
  try{return await work();}
  finally{this.active--;}
 }
}
