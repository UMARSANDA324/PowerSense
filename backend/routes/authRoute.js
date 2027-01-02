
import express from "express";
import { registerUser, loginUser, forgotPassword, verifyOTP, resetPassword, getUserProfile, updateUserProfile } from "../controllers/authController.js";
import rateLimit from "express-rate-limit";
import crypto from "node:crypto";
import { registerMobile, loginMobile, refreshMobile, logoutMobile, registerMobilePush, unregisterMobilePush } from "../controllers/mobileAuthController.js";
import { requestDeletion, deletionStatus } from "../controllers/accountDeletionController.js";
import { protect } from "../middleware/authMiddleware.js";

const router = express.Router();

// Existing global IP limit remains. These account/device buckets do not
// incorrectly rate-limit all users behind the same hosting proxy.
const accountKey = req => {
  const value = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase().slice(0, 254) :
    typeof req.body?.deviceId === "string" ? req.body.deviceId.slice(0,128) : "invalid";
  return crypto.createHash("sha256").update(value).digest("hex");
};
const loginLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, keyGenerator: accountKey, standardHeaders: true, legacyHeaders: false, message: { success: false, message: "Too many authentication attempts" } });
const otpLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, keyGenerator: accountKey, standardHeaders: true, legacyHeaders: false, message: { success: false, message: "Too many requests" } });
router.post("/account-deletion/request", loginLimit, requestDeletion);
const deletionStatusLimit = rateLimit({windowMs:15*60*1000,limit:40,standardHeaders:true,legacyHeaders:false});
router.post("/account-deletion/status", deletionStatusLimit, deletionStatus);
router.post("/register", loginLimit, registerUser);
router.post("/login", loginLimit, loginUser);
router.post("/mobile/login", loginLimit, loginMobile);
router.post("/mobile/staff-login", loginLimit, loginMobile);
router.post("/mobile/register", loginLimit, registerMobile);
router.post("/mobile/refresh", loginLimit, refreshMobile);
router.post("/mobile/logout", protect, logoutMobile);
router.put("/mobile/push-device", protect, registerMobilePush);
router.delete("/mobile/push-device", protect, unregisterMobilePush);
router.post("/forgot-password", otpLimit, forgotPassword);
router.post("/verify-otp", otpLimit, verifyOTP);
router.post("/reset-password", otpLimit, resetPassword);

// Protected routes
router.get("/profile", protect, getUserProfile);
router.put("/profile", protect, updateUserProfile);
router.get("/test-protection", protect, (req, res) => {
    res.json({ message: "Congratulations! You can access this protected route." });
});

export default router;