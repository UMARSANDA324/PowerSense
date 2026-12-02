import { initRedis, isRedisConnected } from "./config/redis.js";
import { getMetrics as getCacheMetrics } from "./services/cacheService.js";

import dotenv from "dotenv";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Primary: Load backend/.env as the single source of truth for backend services
const backendEnvPath = path.resolve(__dirname, "./.env");
if (fs.existsSync(backendEnvPath)) {
  dotenv.config({ path: backendEnvPath, quiet: true });
}

// Fallback: Load root .env for shared environment variables without overriding backend/.env
const rootEnvPath = path.resolve(__dirname, "../.env");
if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath, quiet: true });
}

// Platform Owner Environment Debug
console.log('\nPlatform Owner Environment Check');
console.log('Loaded .env:');
console.log(backendEnvPath);
console.log('');
console.log(`PLATFORM_OWNER_NAME ..... ${process.env.PLATFORM_OWNER_NAME ? 'FOUND' : 'MISSING'}`);
console.log(`PLATFORM_OWNER_EMAIL .... ${process.env.PLATFORM_OWNER_EMAIL ? 'FOUND' : 'MISSING'}`);
console.log(`PLATFORM_OWNER_PASSWORD . ${process.env.PLATFORM_OWNER_PASSWORD ? 'FOUND' : 'MISSING'}`);
console.log('');

import express from "express";
import cors from "cors";
import helmet from "helmet";
import compression from "compression";
import morgan from "morgan";
import rateLimit from "express-rate-limit";
import { createServer } from "http";
import { Server } from "socket.io";
import connectDB, { disconnectDB } from "./config/db.js";
import { seedDatabase, verifyDatabase } from "./utils/seedDatabase.js";
import { seedDefaultCompany } from "./utils/seedCompany.js";
import { seedDefaultGeography } from "./utils/seedGeography.js";
import authRoutes from "./routes/authRoute.js";
import adminRoutes from "./routes/adminRoutes.js";
import locationRoutes from "./routes/locationRoutes.js";
import powerRoutes from "./routes/powerRoutes.js";
import reportRoutes from "./routes/reportRoutes.js";
import notificationRoutes from "./routes/notificationRoutes.js";
import predictionRoutes from "./routes/predictionRoutes.js";
import aiRoutes from "./routes/aiRoutes.js";
import companyRoutes from "./routes/companyRoutes.js";
import platformAnalyticsRoutes from "./routes/platformAnalyticsRoutes.js";
import platformOperationsRoutes from "./routes/platformOperationsRoutes.js";
import platformSecurityRoutes from "./routes/platformSecurityRoutes.js";
import enterpriseIntelligenceRoutes from "./routes/enterpriseIntelligenceRoutes.js";
import companyMessageRoutes from "./routes/companyMessageRoutes.js";
import featureFlagRoutes from "./routes/featureFlagRoutes.js";
import referralRoutes from "./routes/referralRoutes.js";
import { startPredictionScheduler, startReminderScheduler } from "./utils/cronJobs.js";
import { errorHandler, notFound } from "./middleware/errorMiddleware.js";
import { softTenantMiddleware } from "./middleware/tenantMiddleware.js";
import { runtimeContextMiddleware } from "./services/runtimeContext.js";
import { operationalScopeMiddleware } from "./services/operationalScope.js";
import { runBootstrap } from "./services/bootstrapService.js";
import { softProtect } from "./middleware/authMiddleware.js";
import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import User from "./models/UserModel.js";
import Company from "./models/Company.js";
import { setPlatformSocketServer } from "./services/platformEventDispatcher.js";

// --- Enterprise Infrastructure ---
// The following enterprise engines are available for use throughout the application:
// - Workflow Engine (services/workflowEngine.js) - Lifecycle management
// - Approval Engine (services/approvalEngine.js) - Approval workflows
// - Audit Engine (services/auditEngine.js) - Audit logging
// - Activity Timeline Engine (services/activityTimelineEngine.js) - Activity tracking
// - Enterprise Utilities (utils/enterpriseUtils.js) - Unified access to all engines
// These engines are non-breaking and can be used optionally in controllers and services.

// --- Validate critical environment variables on startup ---
const REQUIRED_ENV = ["JWT_SECRET"];
const missing = REQUIRED_ENV.filter((key) => !process.env[key]);

// Standardize on MONGO_URI, but allow MONGODB_URI as fallback
if (!process.env.MONGO_URI && !process.env.MONGODB_URI) {
  missing.push("MONGO_URI");
}

if (missing.length > 0) {
  console.error(`[Nikola] FATAL: Missing required environment variables: ${missing.join(", ")}`);
  console.error("[Nikola] Please set these in your Render Environment settings.");
  process.exit(1);
}

const app = express();
const httpServer = createServer(app);

// Global request logger
app.use((req, res, next) => {
  console.log(`[Request] ${req.method} ${req.url}`);
  next();
});

// --- Build allowed origins list ---
const getAllowedOrigins = () => {
  const raw = [process.env.FRONTEND_URL, process.env.CORS_ORIGINS]
    .filter(Boolean)
    .join(",");
  const origins = raw
    .split(",")
    .map((url) => url.trim().replace(/\/+$/, ""))
    .filter(Boolean);

  const productionOrigins = [
    "https://nikola.name.ng",
    "https://www.nikola.name.ng",
    "https://nikola.onrender.com"
  ];

  productionOrigins.forEach((origin) => {
    const normalized = origin.replace(/\/+$/, "");
    if (!origins.includes(normalized)) {
      origins.push(normalized);
    }
  });

  return origins;
};

const allowedOrigins = getAllowedOrigins();
console.log(`[Nikola] CORS allowed origins: ${allowedOrigins.join(", ")}`);

const corsOptions = {
  origin: (origin, callback) => {
    if (process.env.NODE_ENV !== "production") {
      return callback(null, true);
    }
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    console.warn(`[Nikola] CORS blocked request from: ${origin}`);
    callback(null, false);
  },
  methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  credentials: true,
};

const io = new Server(httpServer, { cors: corsOptions });
setPlatformSocketServer(io);

io.use(async (socket, next) => {
  try {
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error("Authentication required"));
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const user = await User.findById(decoded.id).select("-password");
    if (!user || !user.isActive) return next(new Error("Socket user unavailable"));
    if (user.role !== "platform-owner" && user.companyId) {
      const company = await Company.findById(user.companyId).select("status");
      if (company && ["suspended", "archived"].includes(company.status)) {
        return next(new Error("Company access unavailable"));
      }
    }
    socket.user = user;
    next();
  } catch (error) {
    next(new Error("Socket authentication failed"));
  }
});

// --- Middleware stack ---
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginResourcePolicy: { policy: "cross-origin" },
  crossOriginEmbedderPolicy: false
}));
app.use(compression());
app.use(morgan(process.env.NODE_ENV === "production" ? "combined" : "dev"));
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));
app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && "body" in err) {
    console.error(`[Nikola] Invalid JSON payload from ${req.ip}:`, err.message);
    return res.status(400).json({ success: false, message: "Invalid JSON format in request body", error: err.message });
  }
  next(err);
});
app.use(cors(corsOptions));

// --- Rate Limiting ---
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1000,
  message: { message: "Too many requests from this IP, please try again after 15 minutes" },
  standardHeaders: true,
  legacyHeaders: false,
});

if (process.env.NODE_ENV === "production") {
  app.use("/api/", limiter);
} else {
  console.log("[Nikola] Development mode: API rate limiting disabled for local debugging.");
}

app.use((req, res, next) => {
  req.io = io;
  next();
});

app.use(softProtect);
app.use(softTenantMiddleware);
app.use(runtimeContextMiddleware);
app.use(operationalScopeMiddleware);

app.get("/health", (req, res) => {
  const cacheMetrics = getCacheMetrics();
  res.status(200).json({
    status: "ok",
    environment: process.env.NODE_ENV,
    database: {
      connected: mongoose.connection.readyState === 1
    },
    redis: {
      connected: isRedisConnected(),
      configured: Boolean(process.env.REDIS_URL),
      metrics: cacheMetrics
    }
  });
});

// --- API Routes ---
app.use("/api/auth", authRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/location", locationRoutes);
app.use("/api/power", powerRoutes);
app.use("/api/reports", reportRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/predictions", predictionRoutes);
app.use("/api/ai", aiRoutes);
app.use("/api/companies", companyRoutes);
app.use("/api/platform-analytics", platformAnalyticsRoutes);
app.use("/api/platform-operations", platformOperationsRoutes);
app.use("/api/platform-security", platformSecurityRoutes);
app.use("/api/enterprise-intelligence", enterpriseIntelligenceRoutes);
app.use("/api/company-messages", companyMessageRoutes);
app.use("/api/feature-flags", featureFlagRoutes);
app.use("/api/referral", referralRoutes);

// --- Production: Serve SPA Frontend Build ---
if (process.env.NODE_ENV === "production") {
  const frontendPath = path.join(__dirname, "../frontend/dist");
  if (fs.existsSync(frontendPath)) {
    console.log(`[Nikola] Serving static frontend from: ${frontendPath}`);
    app.use(express.static(frontendPath));
    app.get("*path", (req, res, next) => {
      if (req.path.startsWith("/api/")) return next();
      const indexPath = path.resolve(frontendPath, "index.html");
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        next();
      }
    });
  } else {
    console.warn("[Nikola] Production mode active but /frontend/dist not found.");
    app.get("/", (req, res) => {
      res.status(200).json({ message: "Nikola API is active. Frontend build missing.", note: "If this is a separate service deployment, this is expected." });
    });
  }
} else {
  app.get("/", (req, res) => {
    res.send("Nikola API is running in development mode.");
  });
}

// --- Error handling ---
app.use(notFound);
app.use(errorHandler);

// --- Socket.io real-time events ---
io.on("connection", (socket) => {
  console.log(`[Socket] Client connected: ${socket.id}`);
  const user = socket.user;
  socket.join(`user_${user._id}`);
  socket.join(`role_${user.role}`);
  if (user.companyId) socket.join(`company_${user.companyId}`);
  if (user.ward) socket.join(`ward_${user.ward}`);
  if (user.lga) socket.join(`lga_${user.lga}`);
  if (user.state) socket.join(`state_${user.state}`);
  if (user.feeder) socket.join(`feeder_${user.feeder}`);
  (user.assignedFeeders || []).forEach((feeder) => socket.join(`feeder_${feeder}`));
  socket.on("join", () => {});
  socket.on("disconnect", () => {
    console.log(`[Socket] Client disconnected: ${socket.id}`);
  });
});

// --- Initialize Application ---

/**
 * Run post-DB-connection setup tasks (seeding, bootstrap, schedulers).
 */
let _postDbSetupDone = false;
const runPostDbSetup = async () => {
  if (_postDbSetupDone) return;
  _postDbSetupDone = true;

  try {
    await verifyDatabase();

    if (process.env.NODE_ENV === "development" || process.env.SEED_DATABASE === "true") {
      await seedDatabase();
    }

    await seedDefaultCompany();
    await seedDefaultGeography();

    try {
      const bootstrapResult = await runBootstrap();
      if (bootstrapResult.success) {
        console.log('[Nikola] Platform bootstrap complete:', bootstrapResult.message);
      } else {
        console.warn('[Nikola] Platform bootstrap warning:', bootstrapResult.message);
      }
    } catch (err) {
      console.error('[Nikola] Platform bootstrap failed (non-critical):', err.message);
    }

    const enablePredictions = process.env.ENABLE_PREDICTIONS === "true" || process.env.NODE_ENV !== "production";
    if (enablePredictions) {
      try {
        startPredictionScheduler(io);
        console.log("[Nikola] Prediction scheduler started.");
      } catch (err) {
        console.error("[Nikola] Failed to start prediction scheduler:", err.message);
      }
    }

    try {
      startReminderScheduler(io);
      console.log("[Nikola] Reminder scheduler started.");
    } catch (err) {
      console.error("[Nikola] Failed to start reminder scheduler:", err.message);
    }
  } catch (err) {
    _postDbSetupDone = false;
    console.error('[Nikola] Post-DB setup failed:', err.message);
  }
};

const initializeApp = async () => {
  // Step 1: Start HTTP server immediately so port 5002 is always open.
  // This prevents ERR_CONNECTION_REFUSED in the browser while DB is connecting/retrying.
  const requestedPort = Number.parseInt(process.env.PORT || "5002", 10);
  const PORT = Number.isInteger(requestedPort) && requestedPort > 0 ? requestedPort : 5002;
  console.log(`[Nikola] Resolved runtime port: ${PORT} (env PORT=${process.env.PORT || "<unset>"})`);

  initRedis().catch((err) => console.warn('[Nikola] Redis init non-blocking warning:', err.message));

  httpServer.listen(PORT, () => {
    console.log(`[Nikola] ✅ Server running on port ${PORT} in ${process.env.NODE_ENV || "development"} mode`);
    console.log(`[Nikola] Process ID: ${process.pid}`);
  }).on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`[Nikola] FATAL: Port ${PORT} is already in use.`);
      process.exit(1);
    } else {
      console.error(`[Nikola] Server error:`, err);
    }
  });

  // Step 2: Connect to MongoDB in background; retry on failure without crashing.
  const tryConnect = async () => {
    try {
      console.log('[Nikola] Initializing application...');
      await connectDB();
      await runPostDbSetup();
    } catch (error) {
      console.error('[Nikola] MongoDB connection failed:', error.message);
      console.warn('[Nikola] Retrying DB connection in 5 seconds...');
      setTimeout(tryConnect, 5000);
    }
  };

  tryConnect();
};

// Start the application
initializeApp();
