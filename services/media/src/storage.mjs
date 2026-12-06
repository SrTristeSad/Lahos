import {mkdir} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
export const MAX_UPLOAD=32*1024*1024;
export const MAX_OUTPUT=64*1024*1024;
export const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function prepareRoot(root){
 if(!root||!isAbsolute(root))throw new Error('MEDIA_ROOT must be an absolute path');
 await mkdir(root,{recursive:true,mode:0o700});return root;
}
export function assetPath(root,id,suffix){
 if(!UUID.test(id)||!['source','jpg','mp4','thumb.jpg','tmp.jpg','tmp.mp4','tmp.thumb.jpg'].includes(suffix))throw new Error('Invalid storage path');
 return join(root,id.toLowerCase()+'.'+suffix);
}
export function formatOf(body){
 if(body.length>=3&&body[0]===255&&body[1]===216&&body[2]===255)return 'jpeg';
 if(body.length>=8&&body.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'png';
 if(body.length>=12&&body.toString('ascii',4,8)==='ftyp')return 'mp4';
 return null;
}
