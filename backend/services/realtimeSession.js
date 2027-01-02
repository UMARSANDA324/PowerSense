import Company from "../models/Company.js";
import { authenticateAccessToken } from "./mobileSessions.js";
import { resolvePowerReadScope } from "./powerReadScope.js";
const id = value => String(value?._id || value || "");
const identity = user => JSON.stringify([id(user._id), user.role, id(user.companyId), user.state, user.feeder,
  (user.assignedFeeders || []).map(id).sort(), Number(user.authVersion || 0)]);
async function authorizedSocket(token) {
  const auth = await authenticateAccessToken(token);
  if (!auth || !auth.user.isActive) return null;
  if (auth.user.companyId && auth.user.role !== "platform-owner") {
    const company = await Company.findById(auth.user.companyId).select("status").lean();
    if (!company || ["suspended","archived"].includes(company.status)) return null;
  }
  return auth;
}

/** Do not give consumers company/operator rooms that carry operational or personal data. */
export function installRealtimeSession(io, { recheckMs = 30000 } = {}) {
  io.use(async (socket, next) => {
    try {
      const auth = await authorizedSocket(socket.handshake.auth?.token);
      if (!auth) return next(new Error("Authentication required"));
      socket.data.auth = auth;
      socket.user = auth.user;
      next();
    } catch {
      next(new Error("Socket authentication failed"));
    }
  });
  io.on("connection", async socket => {
    const auth = socket.data.auth;
    const user = auth.user;
    const snapshot = identity(user);
    socket.join("comm_user_"+id(user._id));
    if(["super-admin","company-super-admin"].includes(user.role)&&user.companyId)socket.join("support_company_"+id(user.companyId));
    if(user.role!=="user"){
      socket.join("comm_role_"+user.role);
      if(user.companyId)socket.join("comm_company_"+id(user.companyId));
    }
    if(auth.mobileScope!=="communication")socket.join("user_" + id(user._id));
    if (auth.mobile) socket.join("mobile_session_" + auth.sessionId);
    if(auth.mobileScope==="communication") { /* dedicated communication rooms only */ } else if (user.role === "user") {
      if (user.companyId) socket.join("consumer_company_" + id(user.companyId));
    } else {
      socket.join("role_" + user.role);
      if (user.companyId) {
        if (["super-admin","company-super-admin"].includes(user.role)) socket.join("company_" + id(user.companyId));
        if (["admin","regional-admin"].includes(user.role)) {
          socket.join("operator_company_" + id(user.companyId));
          try {
            const scope = await resolvePowerReadScope(user);
            if (socket.connected) for (const feederId of scope.ids) socket.join("feeder_" + feederId);
          } catch { socket.disconnect(true); }
        }
      }
    }
    if (!socket.connected) return;
    socket.on("join", () => {}); // Client-requested rooms never authorize access.
    const expire = setTimeout(() => socket.disconnect(true), Math.max(0, Math.min(auth.expiresAt - Date.now(), 2147483647)));
    expire.unref?.();
    let checking = false;
    const timer = setInterval(async () => {
      if (checking) return;
      checking = true;
      try {
        const refreshed = await authorizedSocket(socket.handshake.auth?.token);
        if (!refreshed || identity(refreshed.user) !== snapshot) socket.disconnect(true);
      } catch { socket.disconnect(true); }
      finally { checking = false; }
    }, recheckMs);
    timer.unref?.();
    socket.on("disconnect", () => { clearTimeout(expire); clearInterval(timer); });
  });
}
