import mongoose from 'mongoose';
import Company from '../models/Company.js';
import User from '../models/UserModel.js';
export const staffRoles=['admin','regional-admin','super-admin','company-super-admin'];
export const superRoles=['super-admin','company-super-admin'];
export const id=v=>String(v?._id||v||'');
export const validId=v=>/^[a-fA-F0-9]{24}$/.test(id(v));
export const isOwner=u=>u?.role==='platform-owner';
export const isStaff=u=>staffRoles.includes(u?.role);
export class CommunicationError extends Error {constructor(status,message){super(message);this.status=status;}}
export async function actorScope(user){
 if(!user?.isActive||!validId(user._id)||(!isOwner(user)&&!isStaff(user)))throw new CommunicationError(403,'Internal communication is limited to authorized staff.');
 if(isOwner(user))return {user,userId:user._id,companyId:null};
 if(!validId(user.companyId))throw new CommunicationError(403,'An active company assignment is required.');
 const company=await Company.findById(user.companyId).select('status').lean();
 if(company?.status!=='active')throw new CommunicationError(403,'An active company assignment is required.');
 return {user,userId:user._id,companyId:user.companyId};
}
export function visibleQuery(scope){
 const {user,userId,companyId}=scope;
 const direct={$or:[{sender:userId},{recipient:userId}],recipientType:'direct',...(isOwner(user)?{}:{companyId})};
 if(scope.support)return {recipientType:"support",companyId,...(user.role==="user"?{supportCustomer:userId}:{})};
 const alternatives=[direct];
 if(isOwner(user)) alternatives.push({recipientType:'all_super_admins',sender:userId});
 if(superRoles.includes(user.role)) alternatives.push({recipientType:'all_super_admins'});
 if(isStaff(user))alternatives.push({recipientType:'all_admins',companyId});
 return {$or:alternatives};
}
// Deliberately bypass the User model's tenant filter ONLY for a single explicit
// recipient; the result is never exposed until role/active/company checks pass.
const lookup=async userId=>User.collection.findOne({_id:new mongoose.Types.ObjectId(id(userId))},{projection:{_id:1,role:1,companyId:1,isActive:1}});
export async function directTarget(scope,targetId){
 if(!validId(targetId)||id(targetId)===id(scope.userId))throw new CommunicationError(400,'Select a valid recipient.');
 const target=await lookup(targetId);
 if(!target?.isActive)throw new CommunicationError(403,'Recipient unavailable.');
 if(isOwner(scope.user)){
  if(!superRoles.includes(target.role)||!validId(target.companyId))throw new CommunicationError(403,'Recipient unavailable.');
  const company=await Company.findById(target.companyId).select('status').lean();
  if(company?.status!=='active')throw new CommunicationError(403,'Recipient unavailable.');
  return {recipient:target._id,companyId:target.companyId};
 }
 if(isOwner(target)&&superRoles.includes(scope.user.role))return {recipient:target._id,companyId:scope.companyId};
 if(!isStaff(target)||id(target.companyId)!==id(scope.companyId))throw new CommunicationError(403,'Recipient unavailable.');
 return {recipient:target._id,companyId:scope.companyId};
}
export function assertReply(scope,root,target){
 if(root.recipientType==='direct'){
  const other=id(root.sender)===id(scope.userId)?id(root.recipient):id(root.sender);
  if(id(target)!==other)throw new CommunicationError(403,'Reply must remain in the original conversation.');
 } else if(id(root.sender)===id(scope.userId)||id(root.sender)!==id(target))throw new CommunicationError(403,'Broadcast replies go privately to the original sender.');
}
export function notify(io,scope,msg){
 if(!io)return;
 let room=io.to('comm_user_'+id(scope.userId));
 if(msg.recipientType==='support')room=room.to('comm_user_'+id(msg.supportCustomer)).to('support_company_'+id(msg.companyId));
 else if(msg.recipientType==='direct')room=room.to('comm_user_'+id(msg.recipient));
 else if(msg.recipientType==='all_admins')room=room.to('comm_company_'+id(msg.companyId));
 else if(msg.recipientType==='all_super_admins')room=room.to('comm_role_super-admin').to('comm_role_company-super-admin');
 room.emit('company.message.created',{changed:true});
}

export async function supportScope(user){
 if(!user?.isActive||!validId(user._id)||!validId(user.companyId)||!(user.role==='user'||superRoles.includes(user.role))) throw new CommunicationError(403,'Provider support unavailable.');
 const company=await Company.findById(user.companyId).select('status').lean();
 if(company?.status!=='active')throw new CommunicationError(403,'Provider support unavailable.');
 return {user,userId:user._id,companyId:user.companyId,support:true};
}
