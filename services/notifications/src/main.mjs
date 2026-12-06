import {Pool} from 'pg';
import {createNotifications} from './app.mjs';
if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL is required');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:5});
const app=createNotifications({pool,identityUrl:process.env.IDENTITY_URL??'http://127.0.0.1:4101',messengerUrl:process.env.MESSENGER_URL??'http://127.0.0.1:4104',identityKey:process.env.IDENTITY_NOTIFICATIONS_KEY,ingestKey:process.env.MESSENGER_NOTIFICATIONS_KEY,accessKey:process.env.NOTIFICATIONS_MESSENGER_KEY,allowUnverified:process.env.NODE_ENV!=='production'&&process.env.ALLOW_UNVERIFIED_DEV==='true'});
const server=app.listen(Number(process.env.PORT??4108),process.env.HOST??'127.0.0.1');
server.requestTimeout=15000;server.headersTimeout=10000;
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.close(async()=>{await pool.end();process.exit(0);}));
