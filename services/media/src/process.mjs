import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {stat,rename,unlink} from 'node:fs/promises';
import {assetPath,MAX_OUTPUT} from './storage.mjs';
const run=promisify(execFile);
const demux={jpeg:'mjpeg',png:'png_pipe',mp4:'mov'};
const rm=path=>unlink(path).catch(e=>{if(e.code!=='ENOENT')throw e;});
async function probe(path,format){
 const {stdout}=await run('ffprobe',['-v','error','-protocol_whitelist','file,pipe','-f',demux[format],'-show_streams','-show_format','-of','json',path],{timeout:15000,maxBuffer:512*1024});
 const data=JSON.parse(stdout),videos=data.streams.filter(s=>s.codec_type==='video');
 if(videos.length!==1||videos[0].disposition?.attached_pic)throw new Error('Invalid video stream');
 const v=videos[0],width=Number(v.width),height=Number(v.height),duration=Number(data.format?.duration);
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<2||height<2||width>4096||height>4096||width*height>12582912)throw new Error('Unsupported dimensions');
 return {width,height,duration};
}
const common=['-nostdin','-hide_banner','-v','error','-xerror','-y','-filter_threads','1','-threads','1','-protocol_whitelist','file,pipe'];
const scale="scale=1280:1280:force_original_aspect_ratio=decrease:force_divisible_by=2";
const convert=async args=>run('ffmpeg',[...common,...args],{timeout:180000,maxBuffer:256*1024});
export async function processAsset(root,a){
 const source=assetPath(root,a.id,'source'),photo=a.kind==='photo';
 const temp=assetPath(root,a.id,photo?'tmp.jpg':'tmp.mp4'),output=assetPath(root,a.id,photo?'jpg':'mp4');
 const thumbTemp=assetPath(root,a.id,'tmp.thumb.jpg'),thumb=assetPath(root,a.id,'thumb.jpg');
 try{
  const input=await probe(source,a.input_format);
  const limit=a.kind==='short'?60:120;
  if(!photo&&(!Number.isFinite(input.duration)||input.duration<=0||input.duration>limit))throw new Error('Invalid duration');
  const base=['-f',demux[a.input_format],'-i',source,'-map','0:v:0','-map_metadata','-1','-map_chapters','-1','-sn','-dn','-vf',scale];
  if(photo){
   await convert([...base,'-an','-frames:v','1','-threads','1','-c:v','mjpeg','-q:v','4','-f','image2','-update','1',temp]);
  }else{
   await convert([...base,'-map','0:a:0?','-c:v','libx264','-preset','veryfast','-crf','25','-pix_fmt','yuv420p','-threads','1','-c:a','aac','-b:a','96k','-movflags','+faststart','-t',String(limit),'-f','mp4',temp]);
  }
  const meta=await probe(temp,photo?'jpeg':'mp4'),bytes=(await stat(temp)).size;
  if(bytes<1||bytes>MAX_OUTPUT||(!photo&&(!Number.isFinite(meta.duration)||meta.duration<=0||meta.duration>limit+0.25))||(a.kind==='short'&&meta.height<=meta.width))throw new Error('Output validation failed');
  if(!photo){
   await convert(['-f','mov','-i',temp,'-map','0:v:0','-an','-map_metadata','-1','-vf','scale=480:480:force_original_aspect_ratio=decrease:force_divisible_by=2','-frames:v','1','-threads','1','-c:v','mjpeg','-q:v','5','-f','image2','-update','1',thumbTemp]);
   await rename(thumbTemp,thumb);
  }
  await rename(temp,output);
  return {width:meta.width,height:meta.height,duration:photo?null:meta.duration,bytes};
 }finally{await Promise.all([rm(temp),rm(thumbTemp)]);}
}
export async function cleanupSource(root,id){await rm(assetPath(root,id,'source'));}
export async function cleanupOutputs(root,id){await Promise.all(['jpg','mp4','thumb.jpg','tmp.jpg','tmp.mp4','tmp.thumb.jpg'].map(s=>rm(assetPath(root,id,s))));}
