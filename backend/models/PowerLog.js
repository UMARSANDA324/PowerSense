import mongoose from "mongoose";
import { tenantScopedSchema } from "../utils/tenantScope.js";

const powerLogSchema = new mongoose.Schema({
    feeder: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Feeder',
        required: true
    },
    feederName: String,
    status: {
        type: String,
        enum: ["on", "off", "maintenance"],
        required: true
    },
    previousStatus: {
        type: String,
        enum: ["on", "off", "maintenance", null],
        default: null
    },
    eventType: {
        type: String,
        enum: ["power_restored", "power_outage", "scheduled_maintenance", "emergency_maintenance", "manual_override"],
        default: null
    },
    reason: {
        type: String,
        default: null
    },
    expectedRestoreTime: {
        type: Date,
        default: null
    },
    maintenanceStart: {
        type: Date,
        default: null
    },
    maintenanceEnd: {
        type: Date,
        default: null
    },
    timestamp: {
        type: Date,
        default: Date.now,
        index: true
    },
    updatedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User'
    },
    companyId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Company",
        required: true,
        index: true
    }
}, { timestamps: true });

powerLogSchema.plugin(tenantScopedSchema);

// Optimized compound indexes for multi-tenant chronological history queries
powerLogSchema.index({ companyId: 1, timestamp: -1 });
powerLogSchema.index({ companyId: 1, feeder: 1, timestamp: -1 });
powerLogSchema.index({ companyId: 1, status: 1, timestamp: -1 });
powerLogSchema.index({ feeder: 1, timestamp: 1 });

const PowerLog = mongoose.model("PowerLog", powerLogSchema);

export default PowerLog;
