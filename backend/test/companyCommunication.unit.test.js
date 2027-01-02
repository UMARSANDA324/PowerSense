import test from 'node:test';import assert from 'node:assert/strict';
import {decodeMedia,parseRange,MAX_MEDIA_SIZE} from '../services/companyCommunicationMedia.js';
import {actorScope,visibleQuery,assertReply,notify,CommunicationError} from '../services/companyCommunicationPolicy.js';
const oid=n=>String(n).padStart(24,'0');
const user={_id:oid(1),isActive:true,role:'admin',companyId:oid(2)};
const scope={user,userId:user._id,companyId:user.companyId};
const raw=b=>Buffer.from(b).toString('base64');
test('media accepts bounded JPEG PNG WebM WAV and video MP4 signatures only',()=>{
 for(const [kind,mime,bytes] of [['image','image/jpeg',[255,216,255,0]],['image','image/png',[137,80,78,71,13,10,26,10]],['voice','audio/webm',[26,69,223,163,0]],['voice','audio/wav',Buffer.from('RIFF1234WAVE')],['video','video/mp4',Buffer.from('0000ftypisom')]])assert.equal(decodeMedia({kind,mimeType:mime,data:raw(bytes),name:'sample'}).mime,mime);
});
test('malformed oversized and server-unsafe types rejected',()=>{
 for(const [kind,mime,data,status] of [['image','image/svg+xml',raw('<svg/>'),415],['video','video/mp4',raw('not video'),415],['image','image/png','&&&',400],['voice','audio/webm','a'.repeat(Math.ceil(MAX_MEDIA_SIZE/3)*4+101),413]])assert.throws(()=>decodeMedia({kind,mimeType:mime,data}),e=>e.status===status);
});
test('range requests bounded correctly',()=>{assert.deepEqual(parseRange('bytes=0-3',10),{start:0,end:3});assert.deepEqual(parseRange('bytes=-3',10),{start:7,end:9});assert.deepEqual(parseRange('bytes=8-',10),{start:8,end:9});for(const x of ['bytes=10-','bytes=-0','bytes=3-1','bytes=1-2,4-5','0-2'])assert.equal(parseRange(x,10),false);});
test('normal users and inactive staff cannot access internal communication',async()=>{await assert.rejects(actorScope({...user,role:'user'}),e=>e.status===403);await assert.rejects(actorScope({...user,isActive:false}),e=>e.status===403);});
test('scope has no cross-company direct read and no super broadcast for ordinary staff',()=>{const q=visibleQuery(scope);assert.deepEqual(q.$or[0].companyId,user.companyId);assert.ok(!q.$or.some(x=>x.recipientType==='all_super_admins'));assert.equal(q.$or[1].companyId,user.companyId);});
test('reply recipient must match direct counterpart and broadcast sender',()=>{const root={sender:user._id,recipient:oid(3),recipientType:'direct'};assert.doesNotThrow(()=>assertReply(scope,root,oid(3)));assert.throws(()=>assertReply(scope,root,user._id),CommunicationError);const broadcast={sender:oid(4),recipientType:'all_admins'};assert.doesNotThrow(()=>assertReply(scope,broadcast,oid(4)));assert.throws(()=>assertReply(scope,broadcast,oid(3)),CommunicationError);});
test('direct socket invalidation targets only specific participants, not whole company',()=>{const rooms=[],events=[];const chain={to:r=>{rooms.push(r);return chain;},emit:(e,p)=>events.push([e,p])};notify(chain,scope,{recipientType:'direct',recipient:oid(3),companyId:user.companyId,body:'private'});assert.deepEqual(rooms,['comm_user_'+user._id,'comm_user_'+oid(3)]);assert.deepEqual(events,[['company.message.created',{changed:true}]]);});
