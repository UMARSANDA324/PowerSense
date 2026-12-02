import Redis from "ioredis";
import fs from "fs";
import path from "path";
import dotenv from "dotenv";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Ensure backend/.env is loaded as the single source of truth for Redis configuration
const backendEnvPath = path.resolve(__dirname, "../.env");
if (fs.existsSync(backendEnvPath)) {
  dotenv.config({ path: backendEnvPath, quiet: true });
}

/**
 * Singleton Redis connection manager for Nikola.
 * Provides resilient, failure-tolerant Redis connection with automatic fallback.
 */

let redisClient = null;
let isConnected = false;
let isExplicitlyDisabled = false;
let consecutiveErrors = 0;
let lastErrorLogTime = 0;
let hasEverConnected = false;

/**
 * Extract and sanitize Redis URI from raw string.
 * Strips quotes, whitespace, and command prefixes like `redis-cli -u `.
 * @param {string} raw
 * @returns {string|null}
 */
export const extractRedisUrl = (raw) => {
  if (!raw || typeof raw !== "string") return null;
  let clean = raw.trim();

  // Strip enclosing quotes if present
  if ((clean.startsWith('"') && clean.endsWith('"')) || (clean.startsWith("'") && clean.endsWith("'"))) {
    clean = clean.slice(1, -1).trim();
  }

  // If user pasted `redis-cli -u redis://...` command from Redis Cloud console
  const match = clean.match(/(rediss?:\/\/[^\s'"]+)/i);
  if (match) {
    clean = match[1];
  }

  return clean.startsWith("redis://") || clean.startsWith("rediss://") ? clean : null;
};

/**
 * Sanitize Redis URL for safe logging (removes password/auth)
 * @param {string} url 
 * @returns {string}
 */
export const sanitizeRedisUrl = (url) => {
  if (!url) return "<not configured>";
  try {
    const clean = extractRedisUrl(url) || url;
    return clean.replace(/:\/\/([^:@]+):([^@]+)@/, "://$1:***@");
  } catch {
    return "<redacted>";
  }
};

/**
 * Resolve REDIS_URL from process.env or fallback to backend/.env
 * @returns {string|null}
 */
export const resolveRedisUrl = () => {
  let url = extractRedisUrl(process.env.REDIS_URL);
  if (url) return url;

  // Fallback check directly in backend/.env (single source of truth)
  const envPath = path.resolve(__dirname, "../.env");
  if (fs.existsSync(envPath)) {
    try {
      const parsed = dotenv.parse(fs.readFileSync(envPath, "utf8"));
      const candidate = extractRedisUrl(parsed.REDIS_URL);
      if (candidate) {
        process.env.REDIS_URL = candidate;
        return candidate;
      }
    } catch {
      // Silently continue
    }
  }

  return null;
};

/**
 * Build Redis connection options
 * @param {string} url 
 * @returns {object}
 */
const getRedisOptions = (url) => {
  const isTls = url.startsWith("rediss://");
  
  return {
    lazyConnect: true,
    connectTimeout: 7000,
    commandTimeout: 4000,
    maxRetriesPerRequest: 2,
    enableReadyCheck: true,
    autoResubscribe: true,
    autoResendUnfulfilledCommands: false,
    family: 4,
    retryStrategy(times) {
      if (times > 10) {
        // Stop aggressive retry after 10 attempts; retry slowly every 30s
        return 30000;
      }
      return Math.min(times * 500, 5000);
    },
    reconnectOnError(err) {
      const targetErrors = ["READONLY", "ETIMEDOUT", "ECONNRESET"];
      if (targetErrors.some((code) => err.message.includes(code))) {
        return true;
      }
      return false;
    },
    ...(isTls
      ? {
          tls: {
            rejectUnauthorized: false
          }
        }
      : {})
  };
};

/**
 * Initialize and get the Redis client.
 * Returns null if REDIS_URL is not provided or if initialization fails.
 * Does not throw; failure is gracefully handled.
 * @returns {Promise<Redis|null>}
 */
export const initRedis = async () => {
  if (redisClient) {
    return redisClient;
  }

  console.log("[Redis] Initializing Redis client...");

  const rawUrl = process.env.REDIS_URL || (() => {
    const envPath = path.resolve(__dirname, "../.env");
    if (fs.existsSync(envPath)) {
      try {
        const parsed = dotenv.parse(fs.readFileSync(envPath, "utf8"));
        return parsed.REDIS_URL;
      } catch {
        return null;
      }
    }
    return null;
  })();

  const redisUrl = resolveRedisUrl();

  if (!redisUrl) {
    isExplicitlyDisabled = true;
    if (rawUrl && typeof rawUrl === "string" && rawUrl.trim() !== "") {
      console.warn("[Redis] ERROR: REDIS_URL configuration is invalid. Expected format: redis://[user:password@]host[:port] or rediss://[user:password@]host[:port]");
      console.warn("[Redis] Connection status: NOT READY.");
    } else {
      console.log("[Redis] REDIS_URL is not configured. Redis caching is disabled; operating in database-only mode.");
      console.log("[Redis] Connection status: NOT CONFIGURED.");
    }
    return null;
  }

  console.log("[Redis] Configuration detected.");

  try {
    const isCloud = redisUrl.includes("redis.io") || redisUrl.includes("redislabs") || redisUrl.startsWith("rediss://");
    const sanitized = sanitizeRedisUrl(redisUrl);
    console.log(`[Redis] Connecting to ${isCloud ? "Redis Cloud" : "Redis"} at ${sanitized}...`);

    const options = getRedisOptions(redisUrl);
    redisClient = new Redis(redisUrl, options);

    redisClient.on("connect", () => {
      consecutiveErrors = 0;
      console.log("[Redis] Connection established successfully.");
    });

    redisClient.on("ready", () => {
      if (hasEverConnected) {
        console.log("[Redis] Connection restored successfully.");
        console.log("[Redis] Connection status: READY.");
        isConnected = true;
      }
    });

    redisClient.on("error", (err) => {
      isConnected = false;
      consecutiveErrors++;
      const now = Date.now();
      // Throttle error logging to avoid flooding the console
      if (now - lastErrorLogTime > 10000) {
        console.warn(`[Redis] ERROR: Connection failed: ${err.message}`);
        console.warn("[Redis] Connection status: NOT READY.");
        console.warn("[Redis] Retry scheduled (operating in DB fallback mode)...");
        lastErrorLogTime = now;
      }
    });

    redisClient.on("close", () => {
      isConnected = false;
    });

    redisClient.on("reconnecting", () => {
      isConnected = false;
      const now = Date.now();
      if (now - lastErrorLogTime > 15000) {
        console.log("[Redis] Attempting to reconnect...");
        lastErrorLogTime = now;
      }
    });

    redisClient.on("end", () => {
      isConnected = false;
      console.log("[Redis] Connection closed.");
      console.log("[Redis] Connection status: NOT READY.");
    });

    // Attempt initial connection with controlled timeout
    await Promise.race([
      redisClient.connect(),
      new Promise((_, reject) => setTimeout(() => reject(new Error("Connection timeout")), 6000))
    ]);

    // Send real PING command to verify full duplex readiness
    const pong = await redisClient.ping();
    if (pong === "PONG") {
      isConnected = true;
      hasEverConnected = true;
      console.log("[Redis] Connection status: READY.");
      console.log(`[Redis] PING successful: ${pong}.`);
      console.log("[Redis] Caching service initialized successfully.");
    } else {
      console.warn(`[Redis] Unexpected PING response: ${pong}`);
      console.log("[Redis] Connection status: NOT READY.");
    }

    return redisClient;
  } catch (error) {
    isConnected = false;
    console.warn(`[Redis] ERROR: Connection failed: ${error.message}`);
    console.warn("[Redis] Connection status: NOT READY.");
    console.warn("[Redis] Continuing startup in DB fallback mode.");
    return null;
  }
};

/**
 * Get the current Redis client singleton
 * @returns {Redis|null}
 */
export const getRedisClient = () => {
  return redisClient;
};

/**
 * Check if Redis is currently connected and ready
 * @returns {boolean}
 */
export const isRedisConnected = () => {
  return isConnected && redisClient !== null && redisClient.status === "ready";
};

/**
 * Check if Redis is configured via REDIS_URL
 * @returns {boolean}
 */
export const isRedisConfigured = () => {
  return !isExplicitlyDisabled && Boolean(resolveRedisUrl());
};

/**
 * Safely disconnect and close Redis client on application shutdown
 */
export const closeRedis = async () => {
  if (redisClient) {
    try {
      console.log("[Redis] Gracefully closing connection...");
      await redisClient.quit();
      console.log("[Redis] Connection closed.");
      console.log("[Redis] Connection status: NOT READY.");
    } catch (err) {
      console.warn(`[Redis] Force disconnecting due to quit error: ${err.message}`);
      redisClient.disconnect();
    } finally {
      redisClient = null;
      isConnected = false;
    }
  }
};

export default {
  initRedis,
  getRedisClient,
  isRedisConnected,
  isRedisConfigured,
  closeRedis,
  sanitizeRedisUrl,
  extractRedisUrl,
  resolveRedisUrl
};
