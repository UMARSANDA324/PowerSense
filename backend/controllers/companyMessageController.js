import CompanyMessage from '../models/CompanyMessage.js';
import User from '../models/UserModel.js';
import Company from '../models/Company.js';
import mongoose from 'mongoose';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {actorScope, supportScope, visibleQuery, directTarget, assertReply, notify, staffRoles, superRoles, isOwner, id, validId, CommunicationError} from '../services/companyCommunicationPolicy.js';
import {decodeMedia, sendMediaBytes, MAX_MEDIA_SIZE} from '../services/companyCommunicationMedia.js';
const legacyDir=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../uploads/voice');
const fail=(res,e)=>{if(e instanceof CommunicationError)return res.status(e.status).json({success:false,message:e.message});console.error('[Communication]',e?.name||'Error');return res.status(500).json({success:false,message:'Communication service unavailable. Try again.'});};
const scopeFor=req=>req.baseUrl.endsWith('/support-messages')?supportScope(req.user):actorScope(req.user);
const and=(...conditions)=>({$and:conditions});
const boundedInt=(v,max,fallback)=>typeof v==='string'&&/^\d+$/.test(v)?Math.max(1,Math.min(max,Number(v))):fallback;
const dto=m=>{const {mediaData,payloadHash,readBy,clientMessageId,...safe}=m;return safe;};
// Query by explicitly authorized message IDs only. Resolve contact display names
// with an explicit projection so cross-tenant owner replies display correctly.
async function display(rows,scope){
 const ids=[...new Set(rows.flatMap(m=>[id(m.sender),id(m.recipient)]).filter(validId))].map(v=>new mongoose.Types.ObjectId(v));
 const people=ids.length?await User.collection.find({_id:{$in:ids}},{projection:{_id:1,fullName:1,role:1}}).toArray():[];
 const byId=new Map(people.map(p=>[id(p._id),p]));
 return rows.map(m=>{const v=dto(m);if(scope?.support){ const customer=id(m.supportCustomer);return {...v,sender:id(m.sender)===customer?{_id:m.sender,fullName:scope.user.role==="user"?"You":(byId.get(customer)?.fullName||"Customer")}:{_id:scope.user.role==="user"?"provider":m.sender,fullName:"Company support"},recipient:null}; }return {...v,sender:byId.get(id(m.sender))||{_id:m.sender,fullName:'Former staff member'},recipient:m.recipient?(byId.get(id(m.recipient))||{_id:m.recipient,fullName:'Former staff member'}):null};});
}
const threadQuery=root=>({$or:[{_id:root},{parentId:root}]});
const unreadFilter=scope=>scope.support?and(visibleQuery(scope),{sender:{$ne:scope.userId},"readBy.userId":{$ne:scope.userId}},scope.user.role==="user"?{$expr:{$ne:["$sender","$supportCustomer"]}}:{$expr:{$eq:["$sender","$supportCustomer"]}}):and(visibleQuery(scope),{sender:{$ne:scope.userId}},{$or:[{recipient:scope.userId,recipientType:'direct',isRead:false},{recipientType:{$in:['all_admins','all_super_admins']},'readBy.userId':{$ne:scope.userId}}]});
async function readThread(scope,root){
 const inThread=threadQuery(root);
 if(scope.support)return (await CompanyMessage.updateMany(and(unreadFilter(scope),inThread),{$push:{readBy:{userId:scope.userId,readAt:new Date()}}},{timestamps:false})).modifiedCount;
 const direct=and(visibleQuery(scope),inThread,{recipient:scope.userId,recipientType:'direct',isRead:false});
 const broadcasts=and(visibleQuery(scope),inThread,{recipientType:{$in:['all_admins','all_super_admins']},sender:{$ne:scope.userId},'readBy.userId':{$ne:scope.userId}});
 const a=await CompanyMessage.updateMany(direct,{$set:{isRead:true},$push:{readBy:{userId:scope.userId,readAt:new Date()}}},{timestamps:false});
 const b=await CompanyMessage.updateMany(broadcasts,{$push:{readBy:{userId:scope.userId,readAt:new Date()}}},{timestamps:false});
 return a.modifiedCount+b.modifiedCount;
}
async function getRoot(scope,raw){
 if(!validId(raw))throw new CommunicationError(404,'Conversation not found.');
 const root=await CompanyMessage.findOne(and(visibleQuery(scope),{_id:raw,parentId:null})).lean();
 if(!root)throw new CommunicationError(404,'Conversation not found.');return root;
}
let indexReady;
const ensureIndex=()=>indexReady??=(CompanyMessage.createIndexes().catch(e=>{indexReady=undefined;throw e;}));
async function submit(req,res,kind){
 try{
  const scope=await scopeFor(req);const b=req.body||{};
  const recipientType=scope.support?'support':b.recipientType??'direct';
  if(!['direct','all_admins','all_super_admins','support'].includes(recipientType))throw new CommunicationError(400,'Invalid recipient type.');
  const subject=b.subject??'';const caption=b.body??'';
  if(typeof subject!=='string'||subject.length>160||typeof caption!=='string'||caption.length>4000||(!caption.trim()&&kind==='text'))throw new CommunicationError(400,'Enter a valid message (maximum 4000 characters).');
  let recipient=null,companyId=scope.companyId,supportCustomer;
  if(!scope.support&&recipientType==='support')throw new CommunicationError(403,'Use provider support.');
  if(scope.support){if(b.recipientId)throw new CommunicationError(400,'Support is company-routed.');if(!b.parentId&&scope.user.role!=='user')throw new CommunicationError(403,'Staff reply to existing requests only.');supportCustomer=scope.userId;}
  if(!scope.support&&recipientType==='direct')({recipient,companyId}=await directTarget(scope,b.recipientId));
  else if(!scope.support&&recipientType==='all_super_admins'){if(!isOwner(scope.user))throw new CommunicationError(403,'Only Platform Owner can send this broadcast.');companyId=null;}
  else if(!scope.support&&(!superRoles.includes(scope.user.role)||!companyId))throw new CommunicationError(403,'Company broadcast requires a company super admin.');
  let root=null;
  if(b.parentId){if(!scope.support&&recipientType!=='direct')throw new CommunicationError(400,'Replies must be direct.');root=await getRoot(scope,b.parentId);if(scope.support)supportCustomer=root.supportCustomer;else assertReply(scope,root,recipient);}
  let media=null;
  if(kind!=='text')media=decodeMedia({kind,data:kind==='voice'?b.audioData:b.mediaData,mimeType:kind==='voice'?b.audioMimeType:b.mediaMimeType,name:b.mediaName});
  const key=b.clientMessageId;
  if(key!==undefined&&(typeof key!=='string'||!/^[A-Za-z0-9_-]{16,80}$/.test(key)))throw new CommunicationError(400,'Invalid message request ID.');
  const payloadHash=crypto.createHash('sha256').update(JSON.stringify([recipientType,id(recipient),id(root?._id),id(supportCustomer),subject.trim(),caption.trim(),kind,media?.mime,media?.fileName,kind==='voice'?Math.max(0,Math.min(3600,Number(b.audioDuration)||0)):null])).update(media?.buffer||Buffer.alloc(0)).digest('hex');
  const messageId=new mongoose.Types.ObjectId();
  const body=caption.trim()||`[${kind==='voice'?'Voice Message':kind==='image'?'Image':'Video'}]`;
  const metadata=media?{mediaData:media.buffer,mediaMimeType:media.mime,mediaName:media.fileName,mediaUrl:`/api/${scope.support?"support-messages":"company-messages"}/${messageId}/media`,fileSize:media.buffer.length,...(kind==='voice'?{audioMimeType:media.mime,audioUrl:`/api/${scope.support?"support-messages":"company-messages"}/${messageId}/media`,audioDuration:Number.isFinite(Number(b.audioDuration))?Math.max(0,Math.min(3600,Number(b.audioDuration))):0}:{})}:{};
  let msg,replayed=false;
  if(key){await ensureIndex();const existing=await CompanyMessage.findOne(and(visibleQuery(scope),{sender:scope.userId,clientMessageId:key})).select('+payloadHash').lean();if(existing){if(existing.payloadHash!==payloadHash)throw new CommunicationError(409,'This message request already has another payload.');msg=existing;replayed=true;}}
  if(!msg){try{const created=await CompanyMessage.create({_id:messageId,companyId,sender:scope.userId,recipient,recipientType,...(scope.support?{supportCustomer}:{} ),subject:subject.trim(),body,parentId:root?._id??null,messageType:kind,...(key?{clientMessageId:key,payloadHash}:{}),...metadata});msg=created.toObject();}catch(e){if(e.code!==11000||!key)throw e;msg=await CompanyMessage.findOne(and(visibleQuery(scope),{sender:scope.userId,clientMessageId:key})).select('+payloadHash').lean();if(!msg||msg.payloadHash!==payloadHash)throw new CommunicationError(409,'This message request already has another payload.');replayed=true;}}
  if(root&&!replayed){if(root.recipientType==='direct'||scope.support)await CompanyMessage.updateOne({_id:root._id},{$set:{updatedAt:new Date()}});await readThread(scope,root._id);}
  if(!replayed)notify(req.io,scope,msg);
  return res.status(replayed?200:201).json({success:true,data:(await display([msg],scope))[0],replayed});
 }catch(e){return fail(res,e);}
}
export const sendMessageController=(req,res)=>submit(req,res,'text');
export const sendVoiceMessageController=(req,res)=>submit(req,res,'voice');
export const sendMediaMessageController=(req,res)=>['image','video'].includes(req.body?.messageType)?submit(req,res,req.body.messageType):res.status(400).json({success:false,message:'Choose image or video.'});
export async function getConversationsController(req,res){try{
 const scope=await scopeFor(req);const search=typeof req.query.search==='string'?req.query.search.trim().slice(0,100):'';
 const query=and(visibleQuery(scope),{parentId:null},...(search?[{$or:[{subject:{$regex:search.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),$options:'i'}},{body:{$regex:search.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),$options:'i'}}]}]:[]));
 const limit=boundedInt(req.query.limit,100,50),page=boundedInt(req.query.page,1000,1);
 const roots=await CompanyMessage.find(query).sort({updatedAt:-1,_id:-1}).skip((page-1)*limit).limit(limit+1).lean();
 const more=roots.length>limit;const selected=roots.slice(0,limit);
 const unread=await CompanyMessage.aggregate([{$match:and(unreadFilter(scope),{$or:[{_id:{$in:selected.map(x=>x._id)}},{parentId:{$in:selected.map(x=>x._id)}}]})},{$group:{_id:{$ifNull:['$parentId','$_id']},count:{$sum:1}}}]);
 const counts=new Map(unread.map(v=>[id(v._id),v.count]));
 const list=await display(selected.map(x=>({...x,unreadCount:counts.get(id(x._id))||0})),scope);
 res.json({success:true,data:list,page,hasMore:more});
}catch(e){return fail(res,e);}}
export async function getThreadController(req,res){try{
 const scope=await scopeFor(req);const root=await getRoot(scope,req.params.id);
 const limit=boundedInt(req.query.limit,100,50),page=boundedInt(req.query.page,1000,1);
 const replies=await CompanyMessage.find(and(visibleQuery(scope),{parentId:root._id})).sort({createdAt:-1,_id:-1}).skip((page-1)*limit).limit(limit+1).lean();
 res.json({success:true,data:{root:(await display([root],scope))[0],replies:await display(replies.slice(0,limit).reverse(),scope),hasMore:replies.length>limit,page}});
}catch(e){return fail(res,e);}}
export async function markAsReadController(req,res){try{const scope=await scopeFor(req);const root=await getRoot(scope,req.params.id);const changed=await readThread(scope,root._id);if(changed)req.io?.to('comm_user_'+id(scope.userId)).emit('unreadCountUpdated',{changed:true});if(changed&&root.recipientType==='direct'){const other=id(root.sender)===id(scope.userId)?id(root.recipient):id(root.sender);req.io?.to('comm_user_'+other).emit('company.message.created',{changed:true});}res.json({success:true});}catch(e){return fail(res,e);}}
export async function getUnreadCountController(req,res){try{const scope=await scopeFor(req);res.json({success:true,count:await CompanyMessage.countDocuments(unreadFilter(scope))});}catch(e){return fail(res,e);}}
export async function getCompanyContactsController(req,res){try{
 const scope=await scopeFor(req);if(scope.support)return res.json({success:true,data:[]});const contacts=await User.find({_id:{$ne:scope.userId},isActive:true,...(isOwner(scope.user)?{role:{$in:superRoles}}:{companyId:scope.companyId,role:{$in:staffRoles}})}).select('_id fullName role companyId').limit(1000).sort({fullName:1}).lean();
 let active=contacts;if(isOwner(scope.user)){const companyIds=contacts.map(x=>x.companyId).filter(validId);const companies=await Company.find({_id:{$in:companyIds},status:'active'}).select('_id name code').lean();const map=new Map(companies.map(x=>[id(x),x]));active=contacts.filter(x=>map.has(id(x.companyId))).map(x=>({...x,companyId:map.get(id(x.companyId))}));}
 return res.json({success:true,data:active});
}catch(e){return fail(res,e);}}
export async function getMessageMediaController(req,res){try{
 const scope=await scopeFor(req);if(!validId(req.params.id))throw new CommunicationError(404,'Media unavailable.');
 const msg=await CompanyMessage.findOne(and(visibleQuery(scope),{_id:req.params.id})).select('+mediaData').lean();
 if(!msg?.mediaData||!msg.mediaMimeType)throw new CommunicationError(404,'Media unavailable.');
 const buf=Buffer.isBuffer(msg.mediaData)?msg.mediaData:Buffer.from(msg.mediaData.buffer||msg.mediaData);
 if(buf.length>MAX_MEDIA_SIZE)throw new CommunicationError(404,'Media unavailable.');
 return sendMediaBytes(req,res,buf,msg.mediaMimeType);
}catch(e){return fail(res,e);}}
export async function getVoiceAudioStreamController(req,res){try{
 const scope=await scopeFor(req);const filename=req.params.filename;
 if(!/^[A-Za-z0-9_-]+\.(webm|ogg|m4a|wav|mp3|aac|3gp)$/.test(filename))throw new CommunicationError(404,'Media unavailable.');
 const msg=await CompanyMessage.findOne(and(visibleQuery(scope),{audioUrl:`/api/company-messages/voice/audio/${filename}`})).lean();
 if(!msg)throw new CommunicationError(404,'Media unavailable.');
 const file=path.join(legacyDir,filename);let buf;try{const stat=await fs.stat(file);if(!stat.isFile()||stat.size>10*1024*1024)throw new Error();buf=await fs.readFile(file);}catch{throw new CommunicationError(404,'Historical recording unavailable.');}
 return sendMediaBytes(req,res,buf,msg.audioMimeType||'audio/webm');
}catch(e){return fail(res,e);}}
