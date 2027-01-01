import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import { tenantScopedSchema } from "../utils/tenantScope.js";

const userSchema = new mongoose.Schema(
    {
        fullName: {
            type: String,
            required: true,
        },

        email: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true,
        },

        password: {
            type: String,
            required: true,
        },

        phone: {
            type: String,
        },

        role: {
            type: String,
            enum: [
                // New enterprise roles
                "platform-owner",
                "company-super-admin",
                "regional-admin",
                // Legacy roles for backward compatibility
                "super-admin",
                "admin",
                "user"
            ],
            default: "user",
        },

        companyId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Company",
            index: true
        },

        country: String,
        state: String,
        lga: String,
        ward: String,
        feeder: String,

        // Referral System Fields
        referralCode: {
            type: String,
            unique: true,
            sparse: true,
            uppercase: true,
            trim: true,
            index: true
        },
        referredBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null
        },
        referralCodeUsed: {
            type: String,
            default: null
        },
        referralCapturedAt: {
            type: Date,
            default: null
        },

        isActive: {
            type: Boolean,
            default: true,
        },

        notificationPreference: {
            type: String,
            enum: ["email", "push", "in-app", "off"],
            default: "push"
        },

        businessModeEnabled: {
            type: Boolean,
            default: false,
        },
        businessType: {
            type: String,
            enum: ["retail", "manufacturing", "hospitality", "office", "agriculture", "services", "other"],
            default: "other",
        },
        businessRiskScore: {
            type: Number,
            default: 0,
        },

        deviceTokens: [
            {
                token: String,
                deviceType: {
                    type: String,
                    enum: ["web", "mobile", "other"],
                    default: "web"
                },
                lastUpdated: {
                    type: Date,
                    default: Date.now
                }
            }
        ],

        assignedFeeders: [
            {
                type: mongoose.Schema.Types.ObjectId,
                ref: "Feeder"
            }
        ],

        authVersion: { type: Number, default: 0 },
        otpAttempts: { type: Number, default: 0 },
        otpRequestedAt: Date,
        resetPasswordToken: String,
        resetPasswordExpire: Date,
        otpCode: String,
        otpExpire: Date,
        lastLogin: Date,
    },
    { timestamps: true }
);

userSchema.plugin(tenantScopedSchema);

userSchema.index({ assignedFeeders: 1 });
userSchema.index({ companyId: 1, role: 1 });
userSchema.index({ companyId: 1, assignedFeeders: 1 });

// Match user entered password to hashed password in database
userSchema.methods.matchPassword = async function (enteredPassword) {
    return await bcrypt.compare(enteredPassword, this.password);
};

// Encrypt password using bcrypt before saving
userSchema.pre("save", async function () {
    if (!this.isModified("password")) {
        return;
    }

    if (!this.isNew) this.authVersion = Number(this.authVersion || 0) + 1;
    const salt = await bcrypt.genSalt(10);
    this.password = await bcrypt.hash(this.password, salt);
});

export default mongoose.model("User", userSchema, "users");