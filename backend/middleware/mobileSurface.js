// Consumer mobile credentials must not broaden legacy web API access. Keep the
// allowlist narrow and extend only alongside a reviewed endpoint contract.
const objectId = "[a-fA-F0-9]{24}";
const rules = [
  ["GET", /^\/api\/auth\/profile\/?$/], ["PUT", /^\/api\/auth\/profile\/?$/],
  ["POST", /^\/api\/auth\/mobile\/(logout|refresh)\/?$/], ["PUT", /^\/api\/auth\/mobile\/push-device\/?$/],
  ["DELETE", /^\/api\/auth\/mobile\/push-device\/?$/],
  ["GET", /^\/api\/location\/(countries\/active|states\/active|lgas|wards|feeders)\/?$/],
  ["GET", /^\/api\/companies\/my-provider\/?$/],
  ["GET", /^\/api\/power\/(status|all-status|history)\/?$/],
  ["GET", new RegExp("^/api/power/history/" + objectId + "/?$")],
  ["GET", /^\/api\/notifications\/?$/], ["GET", /^\/api\/notifications\/unread-count\/?$/],
  ["GET", new RegExp("^/api/notifications/" + objectId + "/?$")],
  ["PUT", new RegExp("^/api/notifications/" + objectId + "/read/?$")],
  ["PUT", /^\/api\/notifications\/read-all\/?$/],
  ["POST", /^\/api\/reports\/?$/], ["GET", /^\/api\/reports\/my\/?$/],
  ["POST", /^\/api\/ai\/assistant\/?$/]
];
export const mobileSurfaceAllows = (method, path) => rules.some(([verb,pattern]) => verb === method && pattern.test(path));
const communication=(method,path,staff)=> {
 const base=staff?'company-messages|support-messages':'support-messages';
 const root='^/api/(?:'+base+')';
 return (method==='GET'&&new RegExp(root+'(?:/contacts|/unread-count|/'+objectId+'/(?:thread|media)|/voice/audio/[A-Za-z0-9_-]+[.][a-z0-9]+)?/?$').test(path)) ||
 (method==='POST'&&new RegExp(root+'(?:/voice|/media)?/?$').test(path))||
 (method==='PUT'&&new RegExp(root+'/'+objectId+'/read/?$').test(path));
};
const staffAllows=(method,path)=>communication(method,path,true)||(method==='GET'&&path==='/api/auth/profile')||(method==='POST'&&/^\/api\/auth\/mobile\/(logout|refresh)$/.test(path));
export function enforceMobileSurface(req, res, next) {
  if (req.auth?.mobile && !(req.auth.mobileScope==="communication"?staffAllows(req.method,req.originalUrl.split("?")[0]):mobileSurfaceAllows(req.method, req.originalUrl.split("?")[0])||communication(req.method,req.originalUrl.split("?")[0],false))) {
    return res.status(403).json({ message: "This endpoint is unavailable in the consumer mobile app", code: "MOBILE_SCOPE_DENIED" });
  }
  return next();
}
