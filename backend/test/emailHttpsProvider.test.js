import {test} from "node:test";
import assert from "node:assert/strict";
import {sendResendEmail} from "../utils/emailHttpsProvider.js";
const msg={from:"Nikola <noreply@example.invalid>",to:"qa@example.invalid",subject:"Synthetic test",html:"<p>Fixture content</p>"};
test("HTTPS email provider exact recipient and confirmed provider id",async()=>{
 const response=await sendResendEmail(msg,{apiKey:"fixture-key",fetchImpl:async (url,opts)=>{
   assert.equal(url,"https://api.resend.com/emails");assert.equal(opts.method,"POST");assert.equal(opts.redirect,"error");
   const b=JSON.parse(opts.body);assert.deepEqual(b.to,[msg.to]);assert.equal(b.from,msg.from);assert.ok(opts.signal);return {ok:true,json:async()=>({id:"fixture-id"})};
 }});assert.equal(response.messageId,"fixture-id");
});
test("staging recipient allowlist rejects instead of redirecting",async()=>{
 await assert.rejects(sendResendEmail(msg,{apiKey:"fixture",allowRecipient:"owner@example.invalid",fetchImpl:async()=>{throw Error("unexpected fetch")}}),/not permitted/);
});
test("missing configuration and provider failure fail closed",async()=>{
 await assert.rejects(sendResendEmail(msg,{fetchImpl:async()=>{throw Error("unexpected fetch")}}),/not configured/);
 await assert.rejects(sendResendEmail(msg,{apiKey:"fixture",fetchImpl:async()=>({ok:false,status:403,json:async()=>{throw Error("must not expose provider response")}})}),/403/);
 await assert.rejects(sendResendEmail(msg,{apiKey:"fixture",fetchImpl:async()=>({ok:true,json:async()=>({})})}),/did not accept/);
});
test("invalid message input never hits provider",async()=>{
 for(const m of [{...msg,to:"not_email"},{...msg,subject:"bad\nsubject"},{...msg,html:""}])await assert.rejects(sendResendEmail(m,{apiKey:"fixture",fetchImpl:async()=>{throw Error("unexpected fetch")}}),/Invalid|body required/);
});
