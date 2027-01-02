import api from './api';
const defaultBase='/company-messages';
const MAX_SIZE=6*1024*1024;
export const makeMessageId=()=>globalThis.crypto.randomUUID();
const payloadWithId=p=>({...p,clientMessageId:p.clientMessageId||makeMessageId()});
const blobToBase64=blob=>new Promise((resolve,reject)=>{if(!blob||blob.size>MAX_SIZE)return reject(new Error('Maximum attachment size is 6 MB.'));const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(new Error('Unable to read attachment.'));reader.readAsDataURL(blob);});
export async function sendMessage(payload,BASE=defaultBase){return (await api.post(BASE,payloadWithId(payload),{timeout:75000})).data;}
export async function sendVoiceMessage({audioBlob,...payload},BASE=defaultBase){return (await api.post(`${BASE}/voice`,payloadWithId({...payload,audioData:await blobToBase64(audioBlob),audioMimeType:audioBlob.type||payload.audioMimeType}),{timeout:90000})).data;}
export async function sendMediaMessage({file,...payload},BASE=defaultBase){if(!file||!(/^(image|video)\//.test(file.type)))throw new Error('Select an image or video.');return (await api.post(`${BASE}/media`,payloadWithId({...payload,messageType:file.type.startsWith('image/')?'image':'video',mediaData:await blobToBase64(file),mediaMimeType:file.type,mediaName:file.name}),{timeout:90000})).data;}
export async function getMessages(params={},signal,BASE=defaultBase){return (await api.get(BASE,{params,signal})).data;}
export async function getThread(id,params={},signal,BASE=defaultBase){return (await api.get(`${BASE}/${id}/thread`,{params,signal})).data;}
export async function markAsRead(id,BASE=defaultBase){return (await api.put(`${BASE}/${id}/read`)).data;}
export async function getUnreadCount(signal,BASE=defaultBase){return (await api.get(`${BASE}/unread-count`,{signal})).data;}
export async function getContacts(signal,BASE=defaultBase){return (await api.get(`${BASE}/contacts`,{signal})).data;}
export async function getMessageMedia(url,signal){
 if(typeof url!=='string'||!/^\/api\/(?:company-messages|support-messages)\/(?:[a-f0-9]{24}\/media|voice\/audio\/[A-Za-z0-9_-]+\.(?:webm|ogg|m4a|wav|mp3|aac|3gp))$/.test(url))throw new Error('Media URL unavailable.');
 return (await api.get(url.slice(4),{responseType:'blob',signal,timeout:75000})).data;
}
