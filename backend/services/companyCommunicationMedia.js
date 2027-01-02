import {CommunicationError} from './companyCommunicationPolicy.js';
export const MAX_MEDIA_SIZE=6*1024*1024; // <= 8 MiB encoded; global JSON limit is 10 MiB
const starts=(b,bytes)=>b.length>=bytes.length&&bytes.every((v,i)=>b[i]===v);
const at=(b,i,s)=>b.subarray(i,i+s.length).toString('ascii')===s;
const checks={
 'image/jpeg':b=>starts(b,[255,216,255]),'image/png':b=>starts(b,[137,80,78,71,13,10,26,10]),
 'image/webp':b=>at(b,0,'RIFF')&&at(b,8,'WEBP'),
 'video/mp4':b=>at(b,4,'ftyp'),'video/webm':b=>starts(b,[26,69,223,163]),
 'audio/webm':b=>starts(b,[26,69,223,163]),'audio/ogg':b=>at(b,0,'OggS'),
 'audio/mp4':b=>at(b,4,'ftyp'),'audio/m4a':b=>at(b,4,'ftyp'),'audio/x-m4a':b=>at(b,4,'ftyp'),
 'audio/wav':b=>at(b,0,'RIFF')&&at(b,8,'WAVE'),'audio/x-wav':b=>at(b,0,'RIFF')&&at(b,8,'WAVE'),
 'audio/mpeg':b=>at(b,0,'ID3')||(b[0]===255&&(b[1]&224)===224),'audio/aac':b=>b[0]===255&&(b[1]&246)===240,
 'audio/3gpp':b=>at(b,4,'ftyp')
};
export function decodeMedia({data,mimeType,name,kind}){
 const mime=typeof mimeType==='string'?mimeType.split(';')[0].trim().toLowerCase():'';
 const prefix=kind==='voice'?'audio/':kind==='image'?'image/':kind==='video'?'video/':'';
 if(!prefix||!mime.startsWith(prefix)||!checks[mime])throw new CommunicationError(415,'Unsupported media format.');
 if(typeof data!=='string'||data.length>Math.ceil(MAX_MEDIA_SIZE/3)*4+100)throw new CommunicationError(413,'Maximum attachment size is 6 MB.');
 const raw=data.startsWith('data:')?data.slice(data.indexOf(',')+1):data;
 if(!raw||!/^([A-Za-z0-9+/]{4})*([A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(raw))throw new CommunicationError(400,'Invalid media data.');
 const buffer=Buffer.from(raw,'base64');
 if(buffer.length>MAX_MEDIA_SIZE)throw new CommunicationError(413,'Maximum attachment size is 6 MB.');
 if(!buffer.length||!checks[mime](buffer))throw new CommunicationError(415,'Media contents do not match the declared format.');
 // Server-generated filenames never carry executable paths or caller-provided headers.
 const fileName=(typeof name==='string'?name:'').replace(/[\x00-\x1f\x7f/\\]/g,'_').slice(0,100)||kind;
 return {buffer,mime,fileName};
}
export function parseRange(range,size){
 if(!range)return null;
 const m=/^bytes=(\d*)-(\d*)$/.exec(range);if(!m||(!m[1]&&!m[2]))return false;
 let start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]));let end=m[1]?(m[2]?Math.min(Number(m[2]),size-1):size-1):size-1;
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end<start||start>=size)return false;
 return {start,end};
}
export function sendMediaBytes(req,res,buffer,mime){
 const range=parseRange(req.headers.range,buffer.length);res.set({'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Accept-Ranges':'bytes','Content-Type':mime,'Content-Disposition':'inline'});
 if(range===false){res.set('Content-Range',`bytes */${buffer.length}`);return res.status(416).end();}
 if(range){res.set('Content-Range',`bytes ${range.start}-${range.end}/${buffer.length}`);return res.status(206).send(buffer.subarray(range.start,range.end+1));}
 return res.status(200).send(buffer);
}
