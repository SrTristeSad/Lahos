import {createDiscovery} from './app.mjs';
const server=createDiscovery({channelsUrl:process.env.CHANNELS_URL});
server.listen(Number(process.env.PORT??4107),process.env.HOST??'127.0.0.1');
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.close(()=>process.exit(0)));
