import {Pool} from 'pg';
import {createTrust} from './app.mjs';
if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL is required');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:5});
const app=createTrust({pool,identityUrl:process.env.IDENTITY_URL??'http://127.0.0.1:4101',identityKey:process.env.IDENTITY_TRUST_KEY,adminKey:process.env.ADMIN_REPORTS_KEY,callerKeys:{social:process.env.CALLER_KEY_SOCIAL,messenger:process.env.CALLER_KEY_MESSENGER,channels:process.env.CALLER_KEY_CHANNELS}});
const server=app.listen(Number(process.env.PORT??4102),process.env.HOST??'127.0.0.1');
server.requestTimeout=15000;
server.headersTimeout=10000;
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.close(async()=>{await pool.end();process.exit(0);}));
