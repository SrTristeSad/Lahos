import {createMail} from './server.mjs';
import {createRelay} from './delivery.mjs';

// Deliberately not registered in LahosCTL or exposed by Gateway yet.
const key=process.env.MAIL_SERVICE_KEY;
const enabled=process.env.MAIL_DELIVERY_ENABLED==='true';
if(enabled&&(!/^[a-f0-9]{64}$/.test(key??'')||!process.env.MAIL_RELAY_URL||!process.env.MAIL_RELAY_TOKEN)){
 throw new Error('Incomplete mail delivery configuration');
}
const deliver=enabled?createRelay({url:process.env.MAIL_RELAY_URL,token:process.env.MAIL_RELAY_TOKEN}):null;
const port=Number(process.env.PORT??4110);
if(!Number.isInteger(port)||port<1024||port>65535)throw new Error('Invalid port');
const server=createMail({serviceKey:key,deliver});
server.listen(port,'127.0.0.1');
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.close(()=>process.exit(0)));
