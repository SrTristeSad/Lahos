import {Pool} from 'pg';
import {fileURLToPath} from 'node:url';
import {createAdmin} from './app.mjs';
if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL is required');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:5});
const app=await createAdmin({pool,webRoot:fileURLToPath(new URL('../web/dist/',import.meta.url)),identityUrl:process.env.IDENTITY_URL,identityKey:process.env.IDENTITY_ADMIN_KEY,trustUrl:process.env.TRUST_URL,reportKey:process.env.ADMIN_REPORTS_KEY,moderation:{social:{url:process.env.SOCIAL_URL,key:process.env.SOCIAL_MODERATION_KEY},channels:{url:process.env.CHANNELS_URL,key:process.env.CHANNELS_MODERATION_KEY},messenger:{url:process.env.MESSENGER_URL,key:process.env.MESSENGER_MODERATION_KEY}}});
// Intentionally not configurable to a public interface in this foundation.
const server=app.listen(Number(process.env.PORT??4109),'127.0.0.1');
server.requestTimeout=15000;server.headersTimeout=10000;
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.close(async()=>{await pool.end();process.exit(0);}));
