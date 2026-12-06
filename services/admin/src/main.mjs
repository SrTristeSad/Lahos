import {Pool} from 'pg';
import {createAdmin} from './app.mjs';
if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL is required');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:5});
const app=await createAdmin({pool,identityUrl:process.env.IDENTITY_URL,identityKey:process.env.IDENTITY_ADMIN_KEY,trustUrl:process.env.TRUST_URL,reportKey:process.env.ADMIN_REPORTS_KEY});
// Intentionally not configurable to a public interface in this foundation.
const server=app.listen(Number(process.env.PORT??4109),'127.0.0.1');
server.requestTimeout=15000;server.headersTimeout=10000;
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.close(async()=>{await pool.end();process.exit(0);}));
