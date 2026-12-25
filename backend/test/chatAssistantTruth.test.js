import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import axios from "axios";
import mongoose from "mongoose";
import aiRoutes from "../routes/aiRoutes.js";
import Feeder from "../models/Location/Feeder.js";
import PowerStatus from "../models/PowerStatus.js";
import Outage from "../models/Outage.js";
import Report from "../models/Report.js";
import Prediction from "../models/Prediction.js";
import PowerLog from "../models/PowerLog.js";
import { detectIntent, detectLanguage } from "../services/intentEngine.js";
import { clearMemory } from "../services/conversationMemory.js";
import { formatRecordedDate } from "../services/assistantFacts.js";
import { quickQuestions } from "../../frontend/src/utils/chatQuestions.js";

// All database observations are synthetic. Disable Mongoose buffering as a
// guard against accidental real queries; no connection/string is used.
mongoose.set("bufferCommands", false);
const id = "000000000000000000000001";
const companyId = "000000000000000000000002";
const user = { _id: "synthetic-user", companyId, feeder: "Fixture", role: "user" };
let server, base, fixture, providerCalls = 0, calls = [];
const originalPost = axios.post;
const originals = [];
const query = (value) => ({
  select() { return this; }, sort() { return this; }, limit() { return this; },
  lean() { return value instanceof Error ? Promise.reject(value) : Promise.resolve(value); }
});
const fake = (model, method, name) => {
  originals.push([model, method, model[method]]);
  model[method] = filter => {
    calls.push({ name, filter });
    return query(fixture[name]);
  };
};
const request = async (question, context = {}, auth = false) => {
  const response = await fetch(base + "/api/ai/assistant", {
    method: "POST", headers: { "Content-Type": "application/json", ...(auth ? { "x-fixture-user": "1" } : {}) },
    body: JSON.stringify({ question, context })
  });
  return { status: response.status, data: await response.json() };
};
const ask = async (question, context = { feeder: "Fixture" }, auth = false) => {
  const result = await request(question, context, auth);
  assert.equal(result.status, 200);
  assert.equal(result.data.success, true);
  assert.equal(result.data.result.source, "recorded-data");
  return result.data.result;
};
const ago = minutes => new Date(Date.now() - minutes * 60000);
const future = minutes => new Date(Date.now() + minutes * 60000);

before(async () => {
  fake(Feeder, "find", "feeders");
  fake(PowerStatus, "findOne", "status");
  fake(Outage, "find", "outages");
  fake(Report, "find", "reports");
  fake(Prediction, "findOne", "prediction");
  fake(PowerLog, "find", "logs");
  axios.post = async () => { providerCalls++; throw new Error("Synthetic provider timeout"); };
  const app = express();
  app.use(express.json());
  // Inject only the fake authenticated identity for memory/tenant coverage.
  app.use((req, res, next) => { if (req.get("x-fixture-user")) req.user = user; next(); });
  app.use("/api/ai", aiRoutes);
  server = await new Promise(resolve => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  assert.equal(providerCalls, 0, "chat must never let a generator rewrite operational or safety facts");
  assert.equal(mongoose.connection.readyState, 0, "test must not connect to any MongoDB");
  await new Promise(resolve => server.close(resolve));
  axios.post = originalPost;
  for (const [model, method, original] of originals) model[method] = original;
});
beforeEach(() => {
  calls = [];
  fixture = {
    feeders: [{ _id: id, companyId, name: "Fixture" }],
    status: null, outages: [], reports: [], prediction: null, logs: []
  };
  clearMemory(`${companyId}:${user._id}`);
});

test("undefined, array, blank and excessive questions rejected", async () => {
  for (const question of [undefined, [], " ", "a".repeat(1001)]) {
    assert.equal((await request(question)).status, 400);
  }
  assert.equal(calls.length, 0);
});
test("known feeder with no status never treated as on or maintenance (English and Hausa)", async () => {
  const en = await ask("When will power return?");
  const ha = await ask("Yaushe wuta za ta dawo?");
  assert.match(en.text, /No verified power status/);
  assert.match(en.text, /No restoration time/);
  assert.match(ha.text, /Ba a tabbatar da halin wutar/);
  assert.match(ha.text, /Ba a tabbatar da lokacin dawo da wuta/);
  assert.equal(ha.language, "ha");
  assert.doesNotMatch(en.text, /already restored|active maintenance/i);
});
test("outage-start and ambiguous legacy fields are never restoration estimates", async () => {
  fixture.status = { status: "off", isActive: false, lastUpdated: ago(30), expectedOutageTime: future(60), estimatedNextOutage: future(60) };
  const result = await ask("When will power return?");
  assert.match(result.text, /No restoration time/);
  assert.doesNotMatch(result.text, /Recorded restoration estimate:/);
});
test("dedicated future restoration ETA sourced from status, localized WAT, not a guarantee", async () => {
  const eta = future(120);
  fixture.status = { status: "off", isActive: false, lastUpdated: ago(30), expectedRestoreTime: eta, estimatedNextOutage: future(20) };
  for (const [question, label] of [["When will power return?", /not a guarantee/], ["Yaushe wuta za ta dawo?", /ba tabbaci ba/]]) {
    const result = await ask(question);
    assert(result.text.includes(formatRecordedDate(eta)));
    assert.match(result.text, label);
  }
});
test("active outage estimate is distinct from its report start and record update", async () => {
  const eta = future(90), updated = ago(4);
  fixture.outages = [{ estimatedRestoreTime: eta, createdAt: ago(45), updatedAt: updated, outageType: "Fault" }];
  const result = await ask("When will power return?");
  assert.match(result.text, /active outage is recorded/);
  assert(result.text.includes(formatRecordedDate(eta)));
  assert(result.text.includes(formatRecordedDate(updated)));
  assert.doesNotMatch(result.text, /under active maintenance/);
});
test("conflicting estimates and expired ETA are not promises", async () => {
  fixture.status = { status: "off", isActive: false, lastUpdated: ago(30), expectedRestoreTime: future(20) };
  fixture.outages = [{ estimatedRestoreTime: future(90), updatedAt: ago(4) }];
  let result = await ask("When will power return?");
  assert.match(result.text, /estimates conflict/);
  fixture.status.expectedRestoreTime = ago(10);
  fixture.outages = [];
  result = await ask("When will power return?");
  assert.match(result.text, /has passed/);
  assert.match(result.text, /No updated restoration time/);
});
test("on record is described as last record and not a blanket restoration", async () => {
  fixture.status = { status: "on", isActive: true, lastUpdated: ago(1440) };
  const result = await ask("When will power return?");
  assert.match(result.text, /Last recorded status.*on/);
  assert.match(result.text, /does not establish that there are no outages now/);
  assert.doesNotMatch(result.text, /already restored|currently safe/i);
});
test("on plus active outage and inconsistent status flags are explicitly conflicting", async () => {
  fixture.status = { status: "on", isActive: true, lastUpdated: ago(2) };
  fixture.outages = [{ estimatedRestoreTime: future(90), updatedAt: ago(4) }];
  assert.match((await ask("When will power return?")).text, /conflict/);
  fixture.outages = [];
  fixture.status.isActive = false;
  assert.match((await ask("When will power return?")).text, /conflict/);
});
test("missing status timestamp and retrieval errors remain unknown", async () => {
  fixture.status = { status: "on", isActive: true };
  assert.match((await ask("When will power return?")).text, /No verified power status/);
  fixture.status = new Error("synthetic db error");
  fixture.outages = new Error("synthetic db error");
  fixture.reports = new Error("synthetic db error");
  assert.match((await ask("Why is there no light?")).text, /No verified power status/);
  assert.match((await ask("Report count")).text, /unavailable/);
});
test("actual voltage and appliance safety quick questions never synthesize measured volts or declare equipment safe", async () => {
  fixture.status = { status: "on", isActive: true, lastUpdated: ago(2) };
  for (const question of quickQuestions.filter(q => ["APPLIANCE_SAFETY", "VOLTAGE_STATUS", "LOW_VOLTAGE"].includes(detectIntent(q.text)))) {
    const result = await ask(question.text, { feeder: "Fixture", locale: question.locale });
    assert.equal(result.language, question.locale);
    assert.doesNotMatch(result.text, /\d+\s*V\b|currently safe|all appliances are safe|✅ Safe|✅ Lafiya/i);
    assert.match(result.text, question.locale === "ha" ? /ba ta da ma'aunin voltage/ : /no live voltage measurement/);
  }
  assert.equal(detectIntent("What is the current voltage?"), "VOLTAGE_STATUS");
  assert.equal(detectIntent("Can I use my AC?"), "APPLIANCE_SAFETY");
  assert.equal(detectIntent("Should I disconnect my appliances?"), "APPLIANCE_SAFETY");
});
test("voltage intent provides cautious advice without a resolved feeder", async () => {
  fixture.feeders = [];
  const result = await ask("Should I disconnect my appliances?", {});
  assert.match(result.text, /no live voltage measurement/);
  assert.match(result.text, /qualified electrician/);
});
test("health, prediction, statistics and maintenance never manufacture missing data", async () => {
  for (const question of ["How is my feeder health?", "Lafiyar layin nan fa?", "Prediction risk", "Outage statistics", "Why is maintenance happening?"]) {
    const result = await ask(question);
    assert.doesNotMatch(result.text, /92%|20%|0%|Green|stability is good|maintenance is currently active/i);
  }
  assert.equal((await ask("Lafiyar layin nan fa?")).language, "ha");
  assert.match((await ask("Why is maintenance happening?")).text, /Active maintenance is not confirmed/);
  assert.match((await ask("Transformer problem")).text, /cannot confirm.*notified/);
});
test("documented prediction and historical entries are labelled and never turned into uptime", async () => {
  fixture.prediction = { riskLevel: "high", confidence: 0, generatedAt: ago(3) };
  fixture.logs = [{ status: "off" }, { status: "on" }];
  const result = await ask("How is my feeder health?");
  assert.match(result.text, /2; 1 marked off/);
  assert.match(result.text, /not an uptime percentage/);
  assert.match(result.text, /high risk; model confidence: 0%/);
  assert.match(result.text, /does not confirm an outage or electrical safety/);
});
test("bilingual short intent uses selected locale, explicit query detection and authenticated follow-up memory", async () => {
  assert.equal(detectLanguage("Lafiyar layin nan fa?"), "ha");
  assert.equal(detectLanguage("When will power return?", "ha"), "ha");
  assert.equal(detectIntent("Lafiyar layin nan fa?"), "FEEDER_HEALTH");
  await ask("Lafiyar layin nan fa?", {}, true);
  const followup = await ask("yanzu fa?", {}, true);
  assert.equal(followup.language, "ha");
  assert.match(followup.text, /bayanan tarihi/);
  assert.equal((await ask("How is my feeder health?", {}, true)).language, "en");
});
test("guests never inherit another visitor's feeder; ambiguous names rejected", async () => {
  await ask("What is the current voltage?", { feeder: "Fixture", sessionId: "same" });
  assert.match((await ask("When will power return?", { sessionId: "same" })).text, /feeder has not been verified/);
  fixture.feeders.push({ name: "Fixture", companyId: "000000000000000000000003", _id: "000000000000000000000004" });
  calls = [];
  assert.match((await ask("When will power return?")).text, /feeder has not been verified/);
  assert.equal(calls.length, 1);
});
test("queried records are constrained to selected real company/feeder, never broad area or raw regex", async () => {
  await ask("When will power return?", { feeder: "Fixture", area: "Unrelated area" }, true);
  for (const call of calls.filter(c => c.name !== "feeders")) {
    assert.equal(call.filter.companyId, companyId);
    assert.equal(call.filter.area, undefined);
    if (call.name === "status" || call.name === "logs") assert.equal(call.filter.feeder, id);
    else assert.equal(call.filter.feeder.$regex.source, "^Fixture$");
  }
  calls = [];
  assert.match((await ask("When will power return?", { feeder: ".*" })).text, /feeder has not been verified/);
  assert.equal(calls.length, 1);
});
