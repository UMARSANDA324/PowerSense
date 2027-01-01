import Company from "../models/Company.js";
import { enforceMobileSurface } from "./mobileSurface.js";
import { authenticateAccessToken } from "../services/mobileSessions.js";

function extractBearer(req) {
    const match = typeof req.headers.authorization === "string" && /^Bearer (\S+)$/i.exec(req.headers.authorization);
    return match ? match[1] : null;
}
export const protect = async (req, res, next) => {
    const token = extractBearer(req);
    if (!token) return res.status(401).json({ message: "Not authorized, no token" });
    try {
        const auth = await authenticateAccessToken(token);
        if (!auth) return res.status(401).json({ message: "Not authorized, token failed" });
        req.auth = auth;
        req.user = auth.user;
        const blockedRoles = ["admin", "super-admin", "company-super-admin", "regional-admin"];
        if (blockedRoles.includes(req.user.role) && req.user.companyId) {
            const company = await Company.findById(req.user.companyId).select("status name suspension");
            if (company && ["suspended", "archived"].includes(company.status)) {
                return res.status(403).json({
                    message: company.status === "archived" ? "Company archived" : "Company suspended",
                    code: company.status === "archived" ? "COMPANY_ARCHIVED" : "COMPANY_SUSPENDED"
                });
            }
        }
        return enforceMobileSurface(req, res, next);
    } catch (error) {
        console.error("Token verification failed:", error.name);
        return res.status(401).json({ message: "Not authorized, token failed" });
    }
};

export const softProtect = async (req, res, next) => {
    const token = extractBearer(req);
    if (token) {
        try {
            const auth = await authenticateAccessToken(token);
            if (auth) { req.auth = auth; req.user = auth.user; }
        } catch (error) {
            console.warn("Optional token verification failed:", error.name);
        }
    }
    next();
};
