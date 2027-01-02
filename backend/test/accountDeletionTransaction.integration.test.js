import assert from "node:assert/strict";
import crypto from "node:crypto";
import mongoose from "mongoose";
import User from "../models/UserModel.js";
import Request from "../models/AccountDeletionRequest.js";
import Report from "../models/Report.js";
import Notification from "../models/Notification.js";
import MobileSession from "../models/MobileSession.js";
import DevicePushRegistration from "../models/DevicePushRegistration.js";
import CompanyMessage from "../models/CompanyMessage.js";
import AnalyticsEvent from "../models/AnalyticsEvent.js";
import {coreDeletionPlan,eraseCoreConsumerRecords} from "../services/accountDeletionFulfillment.js";
const base=process.env.NIKOLA_DELETION_MONGO_URI;
if(!/^mongodb:\/\/127\.0\.0\.1:\d+\/nikola_deletion_qa\?directConnection=true$/.test(base||"")) throw Error("Explicit disposable replica set URL required");
const name="nikola_deletion_qa_"+crypto.randomBytes(5).toString("hex");
const oid=()=>new mongoose.Types.ObjectId();
let safe=false;
try {
 await mongoose.connect(base.replace("nikola_deletion_qa",name),{autoIndex:false,autoCreate:false});
 assert.equal(mongoose.connection.db.databaseName,name);
 assert.equal((await mongoose.connection.db.listCollections().toArray()).length,0);safe=true;
 for(const model of [User,Request,Report,Notification,MobileSession,DevicePushRegistration,AnalyticsEvent,CompanyMessage])await model.createCollection();
 const target=oid(),other=oid(),owner=oid(),tenant=oid(),otherTenant=oid(),reference=crypto.randomUUID();
 await User.collection.insertMany([{_id:target,role:"user",isActive:true,companyId:tenant},{_id:other,role:"user",isActive:true,companyId:otherTenant,referredBy:target},{_id:owner,role:"platform-owner",isActive:true}]);
 await Request.collection.insertOne({reference,userId:target,companyId:tenant,status:"in_review",reviewedBy:owner,verifiedAt:new Date()});
 for(const [model,field] of [[Report,"user"],[Notification,"user"],[MobileSession,"userId"],[DevicePushRegistration,"userId"],[AnalyticsEvent,"user"]])await model.collection.insertMany([{[field]:target,companyId:tenant},{[field]:other,companyId:otherTenant}]);
 await CompanyMessage.collection.insertMany([{recipientType:"support",supportCustomer:target,companyId:tenant,sender:owner},{recipientType:"support",supportCustomer:other,companyId:otherTenant,sender:owner}]);
 const plan=await coreDeletionPlan(reference,target);
 await assert.rejects(eraseCoreConsumerRecords(reference,target,plan.counts),/Freeze/);
 await User.collection.updateOne({_id:target},{$set:{isActive:false},$inc:{authVersion:1}});
 await assert.rejects(eraseCoreConsumerRecords(reference,target,{...plan.counts,Report:99}),/Counts changed/);
 assert.ok(await User.exists({_id:target}));
 await assert.rejects(coreDeletionPlan(reference,other),/matching user/);
 await eraseCoreConsumerRecords(reference,target,plan.counts);
 assert.equal(await User.exists({_id:target}),null);
 for(const [model,field] of [[Report,"user"],[Notification,"user"],[MobileSession,"userId"],[DevicePushRegistration,"userId"],[AnalyticsEvent,"user"]]){
   assert.equal(await model.countDocuments({[field]:target}),0);
   assert.equal(await model.countDocuments({[field]:other}),1);
 }
 assert.equal(await CompanyMessage.countDocuments({supportCustomer:target}),0);assert.equal(await CompanyMessage.countDocuments({supportCustomer:other}),1);
 assert.ok(await User.exists({_id:other}));assert.equal(await User.exists({referredBy:target}),null);
 assert.equal((await Request.findOne({reference})).status,"in_review");
 console.log("Deletion transaction: freeze gate, changed-count rollback, exact target match, scoped erasure, foreign records preserved and pending review PASS");
} finally {if(safe&&mongoose.connection.db?.databaseName===name)await mongoose.connection.db.dropDatabase();await mongoose.disconnect();}
