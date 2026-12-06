import 'reflect-metadata';
import 'dotenv/config';
import { Module, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { InternalController } from './internal.controller';
import { IdentityController } from './identity.controller';
import { IdentityService, Database } from './identity.service';
@Module({controllers:[IdentityController,InternalController],providers:[IdentityService,Database]})
class AppModule {}
async function main() {
 const app = await NestFactory.create(AppModule);
 app.enableShutdownHooks();
 app.useGlobalPipes(new ValidationPipe({whitelist:true,forbidNonWhitelisted:true,transform:true}));
 await app.listen(Number(process.env.PORT ?? 4101),process.env.HOST ?? '127.0.0.1');
}
main().catch(err=>{console.error('Identity startup failed',err);process.exit(1);});
