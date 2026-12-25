/** Customer-facing bilingual templates: facts are records, not live measurements. */
import { formatRecordedDate as date } from "./assistantFacts.js";

const location = (ctx, ha) => ctx.feeder || (ha ? "layin da kake nufi" : "the requested feeder");
const count = (n, limited = false) => n == null ? null : limited ? `≥${n}` : String(n);
const statusLine = (ctx, ha) => {
  const name = location(ctx, ha);
  const recorded = date(ctx.statusTime);
  const wording = {
    on: ha ? "a kunne" : "on",
    off: ha ? "a kashe" : "off",
    maintenance: ha ? "ana gyara" : "under maintenance"
  };
  if (ctx.state === "conflict") return ha
    ? `Bayanan halin wutar ${name} sun saɓa wa juna. Ba a tabbatar da halin wutar yanzu ba.`
    : `The recorded status and outage information for ${name} conflict. Current power status is not verified.`;
  if (ctx.state === "reported_outage") return ha
    ? `Akwai rahoton katsewar wuta mai aiki a ${name}${date(ctx.outageUpdated) ? ` (sabuntawa: ${date(ctx.outageUpdated)})` : ""}. Ba ma da ma'aunin wutar kai tsaye.`
    : `An active outage is recorded for ${name}${date(ctx.outageUpdated) ? ` (record updated: ${date(ctx.outageUpdated)})` : ""}. There is no live power measurement.`;
  if (!wording[ctx.state] || !recorded) return ha
    ? `Ba a tabbatar da halin wutar ${name} ba tukuna.`
    : `No verified power status is available for ${name} yet.`;
  return ha ? `Bayanin ƙarshe na ${name}: ${wording[ctx.state]} (${recorded}). Ba a auna wutar gidan ka kai tsaye ba.`
    : `Last recorded status for ${name}: ${wording[ctx.state]} (${recorded}). This is not a live measurement at your premises.`;
};
const etaLine = (ctx, ha) => {
  if (ctx.etaStatus === "recorded") return ha
    ? `Lokacin da aka yi hasashen dawo da wuta: ${date(ctx.eta)}. Hasashe ne kawai, ba tabbaci ba${date(ctx.etaUpdated) ? `; bayanin sabuntawa: ${date(ctx.etaUpdated)}` : ""}.`
    : `Recorded restoration estimate: ${date(ctx.eta)}. This is an estimate, not a guarantee${date(ctx.etaUpdated) ? `; record updated: ${date(ctx.etaUpdated)}` : ""}.`;
  if (ctx.etaStatus === "elapsed") return ha
    ? `Lokacin hasashen baya (${date(ctx.eta)}) ya wuce. Ba a tabbatar da sabuwar lokacin dawo da wuta ba.`
    : `The previously recorded estimate (${date(ctx.eta)}) has passed. No updated restoration time is confirmed.`;
  if (ctx.etaStatus === "conflict") return ha
    ? "Akwai lokutan hasashe masu saɓani; ba a tabbatar da lokaci guda na dawo da wuta ba."
    : "Recorded restoration estimates conflict; no single restoration time is confirmed.";
  return ha ? "Ba a tabbatar da lokacin dawo da wuta ba tukuna." : "No restoration time has been confirmed yet.";
};
const reportLine = (ctx, ha, kind = "all") => {
  const n = kind === "low" ? ctx.lowVoltageReports : kind === "transformer" ? ctx.transformerReports : ctx.reportCount;
  const label = kind === "low" ? (ha ? "ƙarancin voltage" : "low-voltage") : kind === "transformer" ? (ha ? "transformer" : "transformer") : (ha ? "dukkan" : "all");
  if (n == null) return ha ? "Ba a samu ingantaccen bayanin rahotanni ba." : "Report data is unavailable.";
  return ha
    ? `Rahotannin ${label} da aka adana cikin kwanaki 7: ${count(n, ctx.reportLimitReached && kind === "all")}. Rahotanni kaɗai ba su tabbatar da halin wuta ko aminci ba.`
    : `Recorded ${label} reports in the past 7 days: ${count(n, ctx.reportLimitReached && kind === "all")}${ctx.reportLimitReached && kind !== "all" ? " (within the latest 100 reports)" : ""}. Reports alone do not verify power conditions or safety.`;
};
const historyLine = (ctx, ha) => {
  if (!ctx.logCount) return ha ? "Babu isasshen bayanan tarihi don ƙididdige uptime ko lafiyar layi." : "There are insufficient historical records to calculate uptime or feeder health.";
  const sample = ctx.logLimitReached ? (ha ? " (cikin bayanai 100 na ƙarshe)" : " (within the latest 100 records)") : "";
  return ha ? `Bayanan halin wuta da aka adana cikin kwanaki 7: ${ctx.logCount}; ${ctx.offLogCount} na nuna a kashe${sample}. Wannan ba ƙididdigar uptime ko tabbacin lafiyar layi ba ne.`
    : `Recorded status entries in the past 7 days: ${ctx.logCount}; ${ctx.offLogCount} marked off${sample}. This is not an uptime percentage or verified feeder-health score.`;
};
const predictionLine = (ctx, ha) => {
  if (!ctx.prediction) return ha ? "Babu ingantaccen hasashen haɗari da aka adana." : "No recorded risk prediction is available.";
  const { risk, confidence, recordedAt } = ctx.prediction;
  const translated = { low: "ƙasa", medium: "matsakaici", high: "babba", critical: "mai tsanani" };
  const conf = confidence == null ? "" : ha ? `; matakin tabbacin samfurin: ${Math.round(confidence * 100)}%` : `; model confidence: ${Math.round(confidence * 100)}%`;
  return ha
    ? `Hasashen ƙarshe da aka adana (${date(recordedAt)}): haɗari ${translated[risk]}${conf}. Hasashe ba tabbacin katsewar wuta ko aminci ba ne.`
    : `Last recorded prediction (${date(recordedAt)}): ${risk} risk${conf}. This forecast does not confirm an outage or electrical safety.`;
};
const noTelemetry = (ha) => ha
  ? "Nikola ba ta da ma'aunin voltage kai tsaye a gidanka. Ba za mu iya tabbatar da ƙimar voltage ko aminci ga kayan lantarki ba, ko da babu rahoto."
  : "Nikola has no live voltage measurement at your premises. We cannot verify voltage or appliance safety, even when no complaints are recorded.";
const safeAdvice = (ha) => ha
  ? "Idan ka ga walƙiya, hayaƙi ko lalacewar waya, ka nisanci wurin; kada ka taɓa waya ko na'ura mai lalacewa. Tuntuɓi kamfanin wuta ko ƙwararren ma'aikacin lantarki."
  : "If you notice sparks, smoke or damaged wiring, keep away; do not touch cables or damaged equipment. Contact your electricity provider or a qualified electrician.";
const choose = (fn) => ({ en: ctx => fn(ctx, false), ha: ctx => fn(ctx, true) });
const withStatus = (fn) => choose((ctx, ha) => `${statusLine(ctx, ha)}\n\n${fn(ctx, ha)}`);

export const templates = {
  RESTORATION_TIME: withStatus((ctx, ha) => ctx.state === "on"
    ? ha ? "Bayanin ƙarshe ya nuna wuta a kunne; ba a tabbatar da cewa babu wata matsala yanzu ba." : "The last record was on; it does not establish that there are no outages now."
    : etaLine(ctx, ha)),
  OUTAGE_CAUSE: withStatus((ctx, ha) => [
    ctx.state !== "conflict" && ctx.outageType ? (ha ? `Nau'in rahoton katsewa da aka adana: ${ctx.outageType}.` : `Recorded outage report category: ${ctx.outageType}.`) :
      ha ? "Ba a tabbatar da takamaiman dalilin katsewa ba." : "The actual cause of any interruption is not confirmed.",
    etaLine(ctx, ha)
  ].join("\n")),
  MAINTENANCE_DETAILS: withStatus((ctx, ha) => ctx.state !== "maintenance"
    ? ha ? "Ba a tabbatar da cewa ana aikin gyara ba." : "Active maintenance is not confirmed."
    : [
      ctx.maintenanceStart ? (ha ? `Lokacin fara aikin da aka adana: ${date(ctx.maintenanceStart)}.` : `Recorded maintenance start: ${date(ctx.maintenanceStart)}.`) : "",
      ctx.maintenanceReason ? (ha ? `Dalilin da aka adana: ${ctx.maintenanceReason}.` : `Recorded reason: ${ctx.maintenanceReason}.`) : "",
      etaLine(ctx, ha)
    ].filter(Boolean).join("\n")),
  FEEDER_HEALTH: withStatus((ctx, ha) => [historyLine(ctx, ha), predictionLine(ctx, ha)].join("\n\n")),
  PREDICTION: choose(predictionLine),
  REPORT_ANALYSIS: choose((ctx, ha) => reportLine(ctx, ha)),
  STATISTICS: choose((ctx, ha) => [historyLine(ctx, ha),
    ha ? "Wannan ba ƙididdigar dukkan grid ko jerin layukan da suka fi matsala ba ne." : "These records are not a grid-wide uptime estimate or a ranking of affected feeders."].join("\n")),
  LOW_VOLTAGE: choose((ctx, ha) => [noTelemetry(ha), reportLine(ctx, ha, "low"), safeAdvice(ha)].join("\n\n")),
  VOLTAGE_STATUS: choose((ctx, ha) => [noTelemetry(ha), reportLine(ctx, ha, "low")].join("\n\n")),
  APPLIANCE_SAFETY: choose((ctx, ha) => [noTelemetry(ha), safeAdvice(ha)].join("\n\n")),
  TRANSFORMER: choose((ctx, ha) => [reportLine(ctx, ha, "transformer"), ha ? "Ba a tabbatar an sanar da ma'aikatan gyara ba." : "We cannot confirm that an operations team has been notified.", safeAdvice(ha)].join("\n\n")),
  GENERAL_CHAT: withStatus((ctx, ha) => ha
    ? "Zan iya bayanin rahotanni, hasashen dawo da wuta da bayanan tarihi da aka adana."
    : "I can explain recorded outages, restoration estimates, reports and available historical information.")
};

export default { templates };
