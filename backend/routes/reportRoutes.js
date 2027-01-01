import express from "express";
import { createReport, getAllReports, getMyReports, updateReportStatus } from "../controllers/reportController.js";
import { protect, softProtect } from "../middleware/authMiddleware.js";
import { authorize } from "../middleware/rolemiddleware.js";
import Report from "../models/Report.js";

const router = express.Router();

// DEV ONLY: List all reports without auth for local testing only (disabled in production)
if (process.env.NODE_ENV !== "production") {
    router.get("/dev-list/all", async (req, res) => {
        try {
            const allReports = await Report.find().sort({ createdAt: -1 }).limit(20);
            res.json({ count: allReports.length, reports: allReports });
        } catch (error) {
            res.status(500).json({ message: error.message });
        }
    });
}

// Reports are tenant-owned operational records and require an authenticated company context.
router.post("/", protect, createReport);

// Private — logged-in user's own reports
router.get("/my", protect, getMyReports);

// Admin — get all reports
router.get("/", protect, authorize("admin", "super-admin", "regional-admin", "company-super-admin"), getAllReports);

// Admin — update status
router.put("/:id/status", protect, authorize("admin", "super-admin", "regional-admin", "company-super-admin"), updateReportStatus);

export default router;
