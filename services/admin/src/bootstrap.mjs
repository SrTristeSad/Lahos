import {Pool} from 'pg';
import {bootstrapOwner} from './security.mjs';
if(!process.env.DATABASE_URL)throw new Error('DATABASE_URL is required');
if(process.stdin.isTTY||process.argv.length!==3){
 console.error('Usage: provide password via stdin (not an argument), and username as the only argument.');
 process.exit(2);
}
const chunks=[];let length=0;
for await(const chunk of process.stdin){
 length+=chunk.length;if(length>1024){console.error('Password too long');process.exit(2);}
 chunks.push(chunk);
}
const password=Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/,'');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});
try{const result=await bootstrapOwner(pool,process.argv[2],password);console.log('Owner created: '+result.username);}
catch{console.error('Bootstrap failed. Check database, username, password length or existing administrator.');process.exitCode=1;}
finally{await pool.end();}
