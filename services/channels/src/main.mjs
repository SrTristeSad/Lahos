import {Pool} from 'pg';
import {createChannels} from './app.mjs';
if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL is required');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:5});
const allowUnverified=process.env.NODE_ENV!=='production'&&process.env.ALLOW_UNVERIFIED_DEV==='true';
const app=createChannels({pool,moderationKey:process.env.ADMIN_MODERATION_KEY,identityUrl:process.env.IDENTITY_URL??'http://127.0.0.1:4101',trustUrl:process.env.TRUST_URL??'http://127.0.0.1:4102',identityKey:process.env.IDENTITY_CHANNELS_KEY,trustKey:process.env.TRUST_CHANNELS_KEY,allowUnverified,mediaUrl:process.env.MEDIA_URL,mediaKey:process.env.CHANNELS_MEDIA_KEY,allowChannelMedia:process.env.NODE_ENV!=='production'&&process.env.ALLOW_CHANNEL_MEDIA_DEV==='true'});
const server=app.listen(Number(process.env.PORT??4105),process.env.HOST??'127.0.0.1');
server.requestTimeout=15000;server.headersTimeout=10000;
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.close(async()=>{await pool.end();process.exit(0);}));
