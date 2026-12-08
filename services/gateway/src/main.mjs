import { createGateway } from './gateway.mjs';
const labMfa=process.env.LAHOS_LAB_MFA==='true';
if(labMfa&&(process.env.NODE_ENV!=='test'||process.env.HOST!=='127.0.0.1'||process.env.PORT!=='44100'||process.env.IDENTITY_URL!=='http://127.0.0.1:44101')){
 throw new Error('MFA laboratory requires isolated loopback endpoints');
}
const server=createGateway({labMfa,identityUrl:process.env.IDENTITY_URL,socialUrl:process.env.SOCIAL_URL,messengerUrl:process.env.MESSENGER_URL,channelsUrl:process.env.CHANNELS_URL,mediaUrl:process.env.MEDIA_URL,discoveryUrl:process.env.DISCOVERY_URL,notificationsUrl:process.env.NOTIFICATIONS_URL});
server.listen(Number(process.env.PORT??4100),process.env.HOST??'127.0.0.1');
for(const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>server.close(()=>process.exit(0)));
