import express from 'express';
import fs from 'node:fs';
import { createServer } from 'node:http';
import { Server as SocketServer } from 'socket.io';
import { io as socketClient } from 'socket.io-client';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { enforceMobileSurface } from "../middleware/mobileSurface.js";
import { softProtect } from '../middleware/authMiddleware.js';
import { tenantScopeStorage } from '../utils/tenantScope.js';
import authRoutes from '../routes/authRoute.js';
import platformSecurityRoutes from '../routes/platformSecurityRoutes.js';
import AccountDeletionRequest from '../models/AccountDeletionRequest.js';
import powerRoutes from '../routes/powerRoutes.js';
import notificationRoutes from '../routes/notificationRoutes.js';
import reportRoutes from '../routes/reportRoutes.js';
import User from '../models/UserModel.js';
import Company from '../models/Company.js';
import State from '../models/Location/State.js';
import Country from '../models/Location/Country.js';
import LGA from '../models/Location/LGA.js';
import Ward from '../models/Location/Ward.js';
import Feeder from '../models/Location/Feeder.js';
import PowerStatus from '../models/PowerStatus.js';
import PowerLog from '../models/PowerLog.js';
import cacheService from '../services/cacheService.js';
import generateToken from '../utils/generateToken.js';
import { installRealtimeSession } from '../services/realtimeSession.js';
import { initRedis, getRedisClient, closeRedis, isRedisConnected } from '../config/redis.js';
import { getMetrics as getCacheMetrics } from '../services/cacheService.js';
import MobileSession from '../models/MobileSession.js';
import DevicePushRegistration from '../models/DevicePushRegistration.js';
import Report from '../models/Report.js';
import Notification from '../models/Notification.js';
import { deliverMulticast } from '../utils/pushNotificationHelper.js';

// Only explicitly connected disposable local services. Never import app boot or
// read a real .env. No real provider credentials, email, AI, or FCM calls.
if (fs.existsSync(new URL("../.env", import.meta.url))) throw new Error("Remove real .env from the disposable test checkout");
const mongoBase = process.env.NIKOLA_TEST_MONGO_URI;
const redisUri = process.env.NIKOLA_TEST_REDIS_URL;
if (!/^mongodb:\/\/127\.0\.0\.1:\d+\/nikola_mobile_qa$/.test(mongoBase || "") ||
    !/^redis:\/\/127\.0\.0\.1:\d+\/15$/.test(redisUri || "")) throw new Error("Explicit loopback fixture MongoDB and Redis URLs required");
for (const k of Object.keys(process.env)) if (/^(GEMINI|FIREBASE|SMTP|EMAIL_|MONGO_URI|MONGODB_URI|REDIS_URL)/.test(k)) delete process.env[k];
process.env.JWT_SECRET = randomBytes(32).toString("hex");
process.env.REDIS_URL = redisUri; process.env.NODE_ENV = "test";
mongoose.set("autoIndex", false); mongoose.set("autoCreate", false); mongoose.set("bufferCommands", false);
const dbName = "nikola_mobile_qa_" + randomBytes(5).toString("hex");
const uri = mongoBase.replace(/nikola_mobile_qa$/,dbName);
const oid = () => new mongoose.Types.ObjectId();
let server, io, createdFixture = false; const clients = [], tests = [], tenants = [];
let cacheEnabled = true;
const originalGet = cacheService.get, originalSet = cacheService.set;
cacheService.get = async key => cacheEnabled ? originalGet(key) : null;
cacheService.set = async (key,value,ttl) => cacheEnabled ? originalSet(key,value,ttl) : false;
async function resetCache(on = true) {
  cacheEnabled = on;
  for (const tenant of tenants) await cacheService.delByPattern("nikola:"+tenant+":*");
}
function check(name, condition, detail = "") { tests.push({name,pass:!!condition,detail}); console.log((condition?"PASS":"FAIL"), name, detail); }
async function request(base, path, token, method="GET", body, headers={}) {
 const r = await fetch(base+path,{method,headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{}),...headers},...(body?{body:JSON.stringify(body)}:{})});
 return {status:r.status,data:await r.json()};
}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const device=()=>randomBytes(24).toString("hex");
const fcm=()=> "synthetic-fcm-"+randomBytes(24).toString("hex");
async function openSocket(base,token) {
 const client=socketClient(base,{auth:{token},transports:["websocket"],reconnection:false,forceNew:true});
 clients.push(client);
 await new Promise((resolve,reject)=>{client.once("connect",resolve);client.once("connect_error",reject);setTimeout(()=>reject(new Error("Socket fixture timeout")),3000).unref?.();});
 return client;
}
try{
 await mongoose.connect(uri,{serverSelectionTimeoutMS:3000,autoIndex:false,autoCreate:false});
 assert.equal(mongoose.connection.db.databaseName,dbName); assert.equal((await mongoose.connection.db.listCollections().toArray()).length,0); createdFixture=true; await initRedis(); assert.equal(isRedisConnected(),true);
 const c=oid(),c2=oid(),country=oid(),s1=oid(),s2=oid(),s3=oid(),l1=oid(),l2=oid(),w1=oid(),w2=oid(),f1=oid(),f2=oid(),f3=oid(),missing=oid(),u1=oid(),u2=oid(),ua=oid(),u3=oid(),staff=oid(),ev1=oid(),ev2=oid(),ev3=oid();
 tenants.push(String(c),String(c2));
 const when=new Date('2026-12-31T12:00:00Z'), pass='SyntheticOnly!'+randomBytes(6).toString('hex'),hash=await bcrypt.hash(pass,4);
 await Company.collection.insertMany([{_id:c,name:'QA Tenant Alpha',shortName:'QA A',code:'QA-A',status:'active',coverageStates:[s1,s2]},{_id:c2,name:'QA Tenant Beta',shortName:'QA B',code:'QA-B',status:'active'}]);
 await Country.collection.insertOne({_id:country,name:'QA Country',isActive:true,status:'active'});
 await State.collection.insertMany([{_id:s1,name:'QA State One',country,isActive:true,status:'active'},{_id:s2,name:'QA State Two',country,isActive:true,status:'active'},{_id:s3,name:'QA State Other',country,isActive:true,status:'active'}]);
 await LGA.collection.insertMany([{_id:l1,name:'QA LGA One',state:s1,companyId:c},{_id:l2,name:'QA LGA Two',state:s2,companyId:c}]);
 await Ward.collection.insertMany([{_id:w1,name:'QA Ward One',lga:l1,state:s1,companyId:c},{_id:w2,name:'QA Ward Two',lga:l2,state:s2,companyId:c}]);
 await Feeder.collection.insertMany([{_id:f1,name:'QA Feeder One',companyId:c,wards:[w1],band:'A'},{_id:f2,name:'QA Feeder Two',companyId:c,wards:[w2],band:'B'},{_id:f3,name:'QA Feeder Other Tenant',companyId:c2,wards:[]},{_id:missing,name:'QA Feeder No Record',companyId:c,wards:[w1]}]);
 const fixtures=[{_id:u1,email:'qa-one@example.invalid',feeder:'QA Feeder One',state:'QA State One',companyId:c,role:'user',assignedFeeders:[]},{_id:u2,email:'qa-two@example.invalid',feeder:'QA Feeder Two',state:'QA State Two',companyId:c,role:'user',assignedFeeders:[]},{_id:ua,email:'qa-admin@example.invalid',feeder:'QA Feeder One',state:'QA State One',companyId:c,role:'admin',assignedFeeders:[f1]},{_id:u3,email:'qa-other@example.invalid',feeder:'QA Feeder Other Tenant',state:'QA State Other',companyId:c2,role:'user',assignedFeeders:[]},{_id:staff,email:'qa-staff@example.invalid',role:'admin',companyId:c,assignedFeeders:[f1,f2]}].map((x,i)=>({...x,fullName:'Synthetic User '+i,password:hash,isActive:true,referralCode:'QAFIXTURE'+i,notificationPreference:'off',authVersion:0}));
 await User.collection.insertMany(fixtures);
 await PowerStatus.collection.insertMany([{feeder:f1,companyId:c,status:'on',isActive:true,lastUpdated:when,updatedBy:staff,updatedAt:when},{feeder:f2,companyId:c,status:'off',isActive:false,lastUpdated:when,updatedBy:staff,updatedAt:when},{feeder:f3,companyId:c2,status:'maintenance',isActive:false,lastUpdated:when,updatedBy:staff,updatedAt:when}]);
 await PowerLog.collection.insertMany([{_id:ev1,feeder:f1,feederName:'QA Feeder One',companyId:c,status:'on',timestamp:when,updatedBy:staff},{_id:ev2,feeder:f2,feederName:'QA Feeder Two',companyId:c,status:'off',timestamp:when,updatedBy:staff},{_id:ev3,feeder:f3,feederName:'QA Feeder Other Tenant',companyId:c2,status:'maintenance',timestamp:when,updatedBy:staff}]);
 const app=express();app.use(express.json());app.use(softProtect);app.use(enforceMobileSurface); // mirror tenant plugin context without app boot/cron/provider
 app.use((req,res,next)=>tenantScopeStorage.run({authenticated:!!req.user,companyId:req.user?.companyId||null,isPlatformOwner:req.user?.role==='platform-owner'},next));
 app.use((req,res,next)=>{req.io=io;next()});
 app.use('/api/auth',authRoutes);app.use('/api/platform-security',platformSecurityRoutes);app.use('/api/power',powerRoutes);app.use('/api/notifications',notificationRoutes);app.use('/api/reports',reportRoutes);
 server=createServer(app);io=new SocketServer(server);installRealtimeSession(io,{recheckMs:100});app.use((req,res,next)=>next());await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
 const t1=generateToken(u1),t2=generateToken(u2),ta=generateToken(ua),t3=generateToken(u3);
 let una=await request(base,'/api/power/status',null);check('unauthenticated power rejected',una.status===401,`HTTP ${una.status}`);
 let login=await request(base,'/api/auth/login',null,'POST',{email:fixtures[0].email,password:pass});check('synthetic login Bearer contract',login.status===200&&login.data.success===true&&typeof login.data.token==='string'&&login.data.user?.companyId===String(c),`HTTP ${login.status}`);
 let profile=await request(base,'/api/auth/profile',login.data.token||t1);check('profile provider identity',profile.status===200&&profile.data?.company?._id===String(c)&&!('password' in profile.data),`HTTP ${profile.status}`);
 let token=jwt.decode(t1);check('legacy web JWT remains compatible',token.exp-token.iat===30*86400);
 const dev1=device(),dev2=device();
 const mobile=await request(base,'/api/auth/mobile/login',null,'POST',{email:fixtures[0].email,password:pass,deviceId:dev1});
 check('mobile login uses dedicated contract',mobile.status===200&&typeof mobile.data.refreshToken==='string');
 const claim=jwt.decode(mobile.data.accessToken||t1);check('mobile access JWT short lived and audience bound',claim.exp-claim.iat===900&&claim.aud==='nikola-mobile');
 const rejectAdmin=await request(base,'/api/auth/mobile/login',null,'POST',{email:fixtures[2].email,password:pass,deviceId:dev2});
 check('operator cannot use consumer mobile login',rejectAdmin.status===401);
 const signupBody={fullName:"QA Mobile Signup",email:"qa-signup@example.invalid",password:pass,deviceId:device(),countryId:String(country),
   stateId:String(s1),lgaId:String(l1),wardId:String(w1),feederId:String(f1),role:"platform-owner",companyId:String(c2)};
 const registered=await request(base,"/api/auth/mobile/register",null,"POST",signupBody);
 check("mobile signup derives verified tenant and consumer role",registered.status===201&&registered.data.user?.role==="user"&&registered.data.user.companyId===String(c));
 const invalidSignup=await request(base,"/api/auth/mobile/register",null,"POST",{...signupBody,email:"qa-mismatch@example.invalid",deviceId:device(),feederId:String(f2)});
 check("mobile signup rejects mismatched ward and feeder",invalidSignup.status===400);
 const duplicateSignup=await request(base,"/api/auth/mobile/register",null,"POST",{...signupBody,deviceId:device()});
 check("mobile duplicate signup does not create another account",duplicateSignup.status===409&&await User.countDocuments({email:signupBody.email})===1);

 await resetCache(false);let a=await request(base,'/api/power/status',t1),b=await request(base,'/api/power/status',t2);check('cold default status scoped',a.data?.feeder?._id===String(f1)&&b.data?.feeder?._id===String(f2),`A=${a.status}, B=${b.status}`);
 await resetCache(); a=await request(base,'/api/power/status',t1);await delay(50);const beforeHits=getCacheMetrics().hits;await request(base,'/api/power/status',t1);check('real Redis warm hit observed',getCacheMetrics().hits>beforeHits);b=await request(base,'/api/power/status',t2);check('warm default status scoped',b.data?.feeder?._id===String(f2),`B received own feeder=${b.data?.feeder?._id===String(f2)}`);
 await resetCache();let d=await request(base,'/api/power/status?feeder='+String(f1),t2);check('cold explicit wrong-scope feeder denied',d.status===403,`HTTP ${d.status}`);
 await resetCache();await request(base,'/api/power/status?feeder='+String(f1),t1);await delay(50);d=await request(base,'/api/power/status?feeder='+String(f1),t2);check('warm explicit wrong-scope feeder denied',d.status===403,`HTTP ${d.status}`);
 await resetCache(false);let no=await request(base,'/api/power/status?feeder='+String(missing),t1);check('missing status not represented as ON',no.data?.status!=='on'&&no.data?.isActive!==true,`HTTP ${no.status}, onFallback=${no.data?.isActive===true}`);
 await resetCache(false);let h1=await request(base,'/api/power/history',t1),h2=await request(base,'/api/power/history',t2);check('cold history own feeder',h1.data?.events?.[0]?._id===String(ev1)&&h2.data?.events?.[0]?._id===String(ev2),`events A=${h1.data?.events?.length}, B=${h2.data?.events?.length}`);
 await resetCache();await request(base,'/api/power/history',t1);await delay(50);h2=await request(base,'/api/power/history',t2);check('warm history own feeder',h2.data?.events?.[0]?._id===String(ev2),`B own feeder=${h2.data?.events?.[0]?._id===String(ev2)}`);
 await resetCache(false);let detail=await request(base,'/api/power/history/'+String(ev1),t2);check('history detail matches consumer list scope',detail.status===403||detail.status===404,`HTTP ${detail.status}`);
 await resetCache(false);let filtered=await request(base,'/api/power/history?feederId='+String(f2),ta);check('admin requested filter cannot replace assigned scope',filtered.status===403||filtered.data?.events?.length===0,`HTTP ${filtered.status}, events=${filtered.data?.events?.length}`);
 await resetCache(false);let cross=await request(base,'/api/power/history/'+String(ev3),t1);check('cross-company history detail denied',cross.status===403||cross.status===404,`HTTP ${cross.status}`);
 await resetCache();let arr=await request(base,'/api/power/history?format=array',t1);await delay(50);let obj=await request(base,'/api/power/history',t1);let arr2=await request(base,'/api/power/history?format=array',t1);check('history legacy array contract stable with cache',Array.isArray(arr.data)&&!Array.isArray(obj.data)&&Array.isArray(arr2.data),`cold array=${Array.isArray(arr.data)}, warm array=${Array.isArray(arr2.data)}`);

 // Same-tenant/current-scope checks after reassignment and literal search.
 await resetCache(); let all=await request(base,"/api/power/all-status",t1);
 check("all-status scoped to authorized state",all.status===200&&all.data.every(x=>x.feeder._id===String(f1)));
 await request(base,"/api/power/status?feeder="+String(f1),t1);
 await User.collection.updateOne({_id:u1},{$set:{state:"QA State Two",feeder:"QA Feeder Two"}});
 let reassigned=await request(base,"/api/power/status?feeder="+String(f1),t1);
 check("reassignment denies previously cached status",reassigned.status===403);
 await User.collection.updateOne({_id:u1},{$set:{state:"QA State One",feeder:"QA Feeder One"}});
 await resetCache(false);
 let literal=await request(base,"/api/power/history?search="+encodeURIComponent(".*"),t1);
 check("history search escapes pattern characters",literal.status===200&&literal.data.events.length===0);
 let anonymousReports=await request(base,"/api/reports",t1);
 check("consumer admin report listing blocked",anonymousReports.status===403);

 // Native registration, signed HTTP session, socket and replay.
 const mtoken = mobile.data.accessToken, token1=mobile.data.refreshToken;
 let prof=await request(base,"/api/auth/profile",mtoken);
 check("mobile bearer accesses existing profile",prof.status===200&&prof.data.company._id===String(c));
 const restricted=await request(base,"/api/auth/test-protection",mtoken);
 check("mobile token cannot call non-allowlisted legacy endpoints",restricted.status===403&&restricted.data.code==="MOBILE_SCOPE_DENIED");
 const legacyProtected=await request(base,"/api/auth/test-protection",t1);
 check("web authenticated legacy endpoint remains compatible",legacyProtected.status===200);
 let updated=await request(base,"/api/auth/profile",mtoken,"PUT",{fullName:"QA User Updated"});
 check("mobile profile cannot mint legacy long token",updated.status===200&&!updated.data.token);
 const firstFcm=fcm(), secondFcm=fcm();
 let push=await request(base,"/api/auth/mobile/push-device",mtoken,"PUT",{token:firstFcm,platform:"android",consent:true});
 check("native push consented registration",push.status===200);
 let noConsent=await request(base,"/api/auth/mobile/push-device",mtoken,"PUT",{token:secondFcm,platform:"android",consent:false});
 check("native token rejected without consent",noConsent.status===400);
 let rotatePush=await request(base,"/api/auth/mobile/push-device",mtoken,"PUT",{token:secondFcm,platform:"android",consent:true});
 check("native token rotation leaves one installation",rotatePush.status===200&&await DevicePushRegistration.countDocuments({deviceId:dev1})===1);
 let storedPush=await DevicePushRegistration.findOne({deviceId:dev1}).select("+token");
 check("native rotation replaced old token",storedPush.token===secondFcm);
 let legacyBypass=await request(base,"/api/auth/profile",mtoken,"PUT",{fcmToken:firstFcm,deviceType:"mobile"});
 check("mobile cannot use legacy token registration",legacyBypass.status===400);
 const socket=await openSocket(base,mtoken);
 const rooms=io.sockets.sockets.get(socket.id)?.rooms;
 check("consumer socket has no broad operator room",rooms?.has("consumer_company_"+String(c))&&!rooms?.has("company_"+String(c)));
 let hints=0, broad=0;
 socket.on("powerStatusInvalidated",()=>hints++);socket.on("privateFixtureEvent",()=>broad++);
 io.to("consumer_company_"+String(c)).emit("powerStatusInvalidated",{changed:true});
 io.to("company_"+String(c)).emit("privateFixtureEvent",{synthetic:true});
 await delay(80); check("consumer receives only authorized invalidation hint",hints===1&&broad===0);
 let wrongDevice=await request(base,"/api/auth/mobile/refresh",null,"POST",{refreshToken:token1,deviceId:dev2});
 check("refresh device binding",wrongDevice.status===401);
 const refreshed=await request(base,"/api/auth/mobile/refresh",null,"POST",{refreshToken:token1,deviceId:dev1});
 check("refresh rotates opaque token",refreshed.status===200&&refreshed.data.refreshToken!==token1);
 let replay=await request(base,"/api/auth/mobile/refresh",null,"POST",{refreshToken:token1,deviceId:dev1});
 let revoked=await request(base,"/api/auth/profile",refreshed.data.accessToken);
 check("refresh replay revokes session and access",replay.status===401&&revoked.status===401);
 await delay(220); check("revoked mobile socket disconnected",!socket.connected);
 check("revoked session push binding removed",await DevicePushRegistration.countDocuments({deviceId:dev1})===0);

 // Account switch on same random installation revokes previous session and binding.
 const m2=await request(base,"/api/auth/mobile/login",null,"POST",{email:fixtures[0].email,password:pass,deviceId:dev1});
 await request(base,"/api/auth/mobile/push-device",m2.data.accessToken,"PUT",{token:secondFcm,platform:"android",consent:true});
 const switched=await request(base,"/api/auth/mobile/login",null,"POST",{email:fixtures[1].email,password:pass,deviceId:dev1});
 let old=await request(base,"/api/auth/profile",m2.data.accessToken);
 check("account switch revokes previous device session",switched.status===200&&old.status===401&&await DevicePushRegistration.countDocuments({deviceId:dev1})===0);
 await request(base,"/api/auth/mobile/push-device",switched.data.accessToken,"PUT",{token:secondFcm,platform:"android",consent:true});
 const other=await request(base,"/api/auth/mobile/login",null,"POST",{email:fixtures[0].email,password:pass,deviceId:dev2});
 let collision=await request(base,"/api/auth/mobile/push-device",other.data.accessToken,"PUT",{token:secondFcm,platform:"android",consent:true});
 check("FCM token cannot bind to a second installation",collision.status===409);

 // Synthetic report with no real sends; same request retry does not duplicate.
 const reportBody={fullName:"QA Reporter",phone:"00000000000",area:"QA Ward One",feeder:String(f1),issueType:"Other",description:"Synthetic only"};
 const key=device();
 const report1=await request(base,"/api/reports",other.data.accessToken,"POST",reportBody,{"Idempotency-Key":key});
 const report2=await request(base,"/api/reports",other.data.accessToken,"POST",reportBody,{"Idempotency-Key":key});
 check("report idempotency replays same record",report1.status===201&&report2.status===200&&report1.data.report?._id===report2.data.report?._id&&await Report.countDocuments({user:u1})===1);
 const allowedAdmin=await request(base,"/api/reports",ta);
 check("assigned web administrator can see mobile report",allowedAdmin.status===200&&allowedAdmin.data.some(r=>r._id===report1.data.report?._id));
 await User.collection.updateOne({_id:ua},{$set:{assignedFeeders:[f2]}});
 const deniedAdmin=await request(base,"/api/reports",ta);
 check("reassigned web administrator cannot see old feeder report",deniedAdmin.status===200&&deniedAdmin.data.length===0);
 await User.collection.updateOne({_id:ua},{$set:{assignedFeeders:[f1]}});
 const mismatch=await request(base,"/api/reports",other.data.accessToken,"POST",{...reportBody,description:"Different synthetic text"},{"Idempotency-Key":key});
 check("idempotency mismatch conflict",mismatch.status===409);
 const foreignReport=await request(base,"/api/reports",other.data.accessToken,"POST",{...reportBody,feeder:String(f2)},{"Idempotency-Key":device()});
 check("out-of-scope report denied",foreignReport.status===403);
 let reportList=await request(base,"/api/reports/my?page=1&limit=1",other.data.accessToken);
 check("native report list bounded, scoped",reportList.status===200&&reportList.data.reports?.length===1&&reportList.data.pagination.limit===1);
 let notif=await request(base,"/api/notifications?page=1&limit=1",other.data.accessToken);
 check("native notifications bounded",notif.status===200&&Array.isArray(notif.data.notifications)&&notif.data.pagination.limit===1);
 let logout=await request(base,"/api/auth/mobile/logout",other.data.accessToken,"POST",{});
 let loggedOut=await request(base,"/api/auth/profile",other.data.accessToken);
 check("logout invalidates access",logout.status===200&&loggedOut.status===401);

 // Password-reset tests seed a synthetic challenge directly. No real email.
 const otp="829341"; await User.collection.updateOne({_id:u1},{$set:{otpCode:await bcrypt.hash(otp,4),otpExpire:new Date(Date.now()+600000),otpAttempts:0,otpRequestedAt:new Date()}});
 const beforeReset=await request(base,"/api/auth/mobile/login",null,"POST",{email:fixtures[0].email,password:pass,deviceId:device()});
 const newPass="SyntheticReset!"+randomBytes(6).toString("hex");
 const verified=await request(base,"/api/auth/verify-otp",null,"POST",{email:fixtures[0].email,otp});
 check("synthetic OTP verified",verified.status===200);
 const resetResults=await Promise.all([1,2].map(()=>request(base,"/api/auth/reset-password",null,"POST",{email:fixtures[0].email,otp,password:newPass})));
 check("concurrent OTP reset single use",resetResults.filter(x=>x.status===200).length===1&&resetResults.filter(x=>x.status===400).length===1);
 const oldLegacy=await request(base,"/api/auth/profile",t1);const oldMobile=await request(base,"/api/auth/profile",beforeReset.data.accessToken);
 check("password reset revokes legacy and mobile tokens",oldLegacy.status===401&&oldMobile.status===401);
 const newLogin=await request(base,"/api/auth/mobile/login",null,"POST",{email:fixtures[0].email,password:newPass,deviceId:device()});
 check("new password works",newLogin.status===200);
 const legacyNew=await request(base,"/api/auth/login",null,"POST",{email:fixtures[0].email,password:newPass});
 check("legacy web token after password reset uses new version",legacyNew.status===200&&jwt.decode(legacyNew.data.token).ver===1);
 const wrongChange=await request(base,"/api/auth/profile",legacyNew.data.token,"PUT",{password:"AnotherSyntheticPass!"});
 check("legacy profile credential change requires current password",wrongChange.status===403);


 // Deletion intake: exact consumer proof, durable duplicate-safe receipt,
 // and platform-owner review. No user data is deleted by the intake.
 const owner=oid();
 await User.collection.insertOne({_id:owner, email:'qa-owner@example.invalid', fullName:'QA Owner',password:hash, role:'platform-owner',isActive:true,authVersion:0});
 const ownerToken=generateToken(owner);
 const deletionPath='/api/auth/account-deletion/request';
 const deletionBody={email:fixtures[1].email,password:pass,confirm:true};
 const badDeletion=await request(base,deletionPath,null,'POST',{...deletionBody,password:'incorrect'});
 check('deletion requires consumer password proof',badDeletion.status===400);
 const noConfirm=await request(base,deletionPath,null,'POST',{...deletionBody,confirm:false});
 check('deletion requires explicit consent',noConfirm.status===400);
 const operatorDeletion=await request(base,deletionPath,null,'POST',{email:fixtures[2].email,password:pass,confirm:true});
 check('operator cannot enter consumer deletion queue',operatorDeletion.status===400);
 const receipts=await Promise.all([1,2].map(()=>request(base,deletionPath,null,'POST',deletionBody)));
 const reference=receipts[0].data.reference;
 check('concurrent requests return one stable receipt',receipts.every(x=>x.status===202&&x.data.reference===reference)&&await AccountDeletionRequest.countDocuments({userId:u2})===1);
 const deletionRow=await AccountDeletionRequest.findOne({userId:u2}).lean();
 check('request persists no contact data or credential',deletionRow.status==='pending'&&!('password' in deletionRow)&&!('email' in deletionRow)&&!('phone' in deletionRow));
 check('deletion receipt does not disclose identity',!('userId' in receipts[0].data)&&!('companyId' in receipts[0].data));
 const ownerQueue='/api/platform-security/account-deletion';
 const consumerQueue=await request(base,ownerQueue,t2);
 const operatorQueue=await request(base,ownerQueue,ta);
 check('queue denied to consumer and tenant operator',consumerQueue.status===403&&operatorQueue.status===403);
 const queued=await request(base,ownerQueue,ownerToken);
 check('platform owner can see the verified queue',queued.status===200&&queued.data.requests.some(r=>r.reference===reference));
 const review=await request(base,ownerQueue+'/'+deletionRow._id+'/review',ownerToken,'POST',{});
 check('owner can begin review without deleting identity',review.status===200&&review.data.status==='in_review'&&!!await User.findById(u2));
 const status=await request(base,deletionPath,null,'POST',deletionBody);
 check('consumer can recheck review status',status.status===202&&status.data.reference===reference&&status.data.status==='in_review');
 check('repeat review conflict is safe',(await request(base,ownerQueue+'/'+deletionRow._id+'/review',ownerToken,'POST',{})).status===409);
 const lookup=await request(base,'/api/auth/account-deletion/status',null,'POST',{reference});
 check('opaque receipt permits status after app removal',lookup.status===200&&lookup.data.status==='in_review'&&!('userId' in lookup.data));
 const premature=await request(base,ownerQueue+'/'+deletionRow._id+'/complete',ownerToken,'POST',{confirmExternalReview:true});
 check('completion blocked when linked account exists',premature.status===409);
 check('foreign consumer data untouched',!!await User.findById(u3));

 // Provider adapter uses supported API; batch/invalid response handled with fake transport.
 const batches=[]; const fakeMessaging={sendEachForMulticast:async input=>{batches.push(input.tokens.length);return {successCount:input.tokens.length-1,failureCount:1,responses:input.tokens.map((token,i)=>i?{success:true}:{success:false,error:{code:"messaging/registration-token-not-registered"}})}}};
 const results=await deliverMulticast(fakeMessaging,Array.from({length:501},(_,i)=>"fixture-token-"+i),{title:"QA",body:"QA"});
 check("Firebase batches and invalid-token handling",batches.join(",")==="500,1"&&results.successCount===499&&results.invalidTokens.length===2);
 console.log("HARDENING_RESULT "+JSON.stringify({passed:tests.filter(x=>x.pass).length,failed:tests.filter(x=>!x.pass).length,tests}));
 assert.equal(tests.filter(x=>!x.pass).length,0,"Mobile hardening gates must all pass");
} finally {
 for (const c of clients) c.disconnect();
 if (io) await new Promise(resolve=>io.close(resolve)); else if(server) await new Promise(resolve=>server.close(resolve));
 await resetCache(false).catch(()=>{});
 await closeRedis();
 // Delete only the newly created, uniquely named local throwaway fixture DB.
 if (createdFixture && mongoose.connection.db?.databaseName===dbName) await mongoose.connection.db.dropDatabase();
 await mongoose.disconnect();
}
