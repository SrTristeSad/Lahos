import 'dart:typed_data';

const mediaKinds=['photo','video','short'];
int mediaLimit(String kind)=>kind=='photo'?8*1024*1024:32*1024*1024;
bool validMedia(String kind,Uint8List bytes){
  if(!mediaKinds.contains(kind)||bytes.isEmpty||bytes.length>mediaLimit(kind)){return false;}
  final jpeg=bytes.length>=3&&bytes[0]==255&&bytes[1]==216&&bytes[2]==255;
  const signature=[137,80,78,71,13,10,26,10];
  final png=bytes.length>=8&&List.generate(8,(i)=>bytes[i]==signature[i]).every((v)=>v);
  final mp4=bytes.length>=12&&String.fromCharCodes(bytes.sublist(4,8))=='ftyp';
  return kind=='photo'?(jpeg||png):mp4;
}
class MediaDraft{
  final String profileId,kind;
  final Uint8List bytes;
  MediaDraft(this.profileId,this.kind,this.bytes);
}
