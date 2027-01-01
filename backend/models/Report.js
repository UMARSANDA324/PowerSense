import mongoose from "mongoose";
import { tenantScopedSchema } from "../utils/tenantScope.js";

const reportSchema = new mongoose.Schema({
    user: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User",
        required: false // can be anonymous for now
    },
    idempotencyKey: { type: String, select: false },
    requestHash: { type: String, select: false },
    fullName: {
        type: String,
        required: true
    },
    phone: {
        type: String,
        required: true
    },
    area: {
        type: String,
        required: true
    },
    feeder: {
        type: String,
        required: true
    },
    issueType: {
        type: String,
        required: true,
        enum: ["Power Outage", "Low Voltage", "Transformer Fault", "Cable Issue", "Other"]
    },
    description: {
        type: String,
        required: true
    },
    status: {
        type: String,
        enum: ["Pending", "Assigned", "In Progress", "Resolved"],
        default: "Pending"
    },
    severity: {
        type: String,
        enum: ["low", "medium", "high", "critical"],
        default: "medium"
    },
    aiClassification: {
        type: String,
        default: ""
    },
    aiSummary: {
        type: String,
        default: ""
    },
    companyId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "Company",
        required: true,
        index: true
    }
}, { timestamps: true });

reportSchema.plugin(tenantScopedSchema);

reportSchema.index({ user: 1, companyId: 1, idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: "string" } }, name: "report_idempotency_v1" });
reportSchema.index({ state: 1 });
reportSchema.index({ lga: 1 });
reportSchema.index({ ward: 1 });
reportSchema.index({ feeder: 1 });
reportSchema.index({ status: 1, feeder: 1 });
reportSchema.index({ companyId: 1, status: 1 });
reportSchema.index({ companyId: 1, feeder: 1, status: 1 });
reportSchema.index({ createdAt: -1 });
reportSchema.index({ feeder: 1, createdAt: -1 });

export default mongoose.model("Report", reportSchema);
