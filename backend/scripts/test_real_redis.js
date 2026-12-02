import fs from "fs";
import path from "path";
import dotenv from "dotenv";
import Redis from "ioredis";

// Load backend/.env as single source of truth
const backendEnvPath = path.resolve("backend/.env");

let rawUrl = process.env.REDIS_URL;

if (!rawUrl && fs.existsSync(backendEnvPath)) {
  const parsed = dotenv.parse(fs.readFileSync(backendEnvPath));
  rawUrl = parsed.REDIS_URL;
}

if (!rawUrl) {
  console.log("No REDIS_URL found in backend/.env");
  process.exit(1);
}

// Clean up cli command if user pasted `redis-cli -u redis://...`
let cleanUrl = rawUrl.trim();
if ((cleanUrl.startsWith('"') && cleanUrl.endsWith('"')) || (cleanUrl.startsWith("'") && cleanUrl.endsWith("'"))) {
  cleanUrl = cleanUrl.slice(1, -1).trim();
}

const match = cleanUrl.match(/(rediss?:\/\/[^\s'"]+)/);
if (match) {
  cleanUrl = match[1];
}

console.log("[Test] Protocol detected:", cleanUrl.startsWith("rediss://") ? "rediss (TLS)" : "redis (standard)");
const parsedUrl = new URL(cleanUrl);
console.log("[Test] Host:", parsedUrl.hostname);
console.log("[Test] Port:", parsedUrl.port);
console.log("[Test] Username:", parsedUrl.username || "default");
console.log("[Test] Password present:", Boolean(parsedUrl.password));

const client = new Redis(cleanUrl, {
  connectTimeout: 7000,
  lazyConnect: true,
  tls: cleanUrl.startsWith("rediss://") ? { rejectUnauthorized: false } : undefined
});

try {
  await client.connect();
  console.log("[Test] ✅ Connection: ESTABLISHED");
  
  const pong = await client.ping();
  console.log("[Test] ✅ PING command response:", pong);
  
  const testKey = "nikola:test:connectivity_" + Date.now();
  await client.set(testKey, JSON.stringify({ ok: true, timestamp: Date.now() }), "EX", 15);
  console.log("[Test] ✅ SET command succeeded");
  
  const getVal = await client.get(testKey);
  const parsedVal = JSON.parse(getVal);
  console.log("[Test] ✅ GET command succeeded, verified payload ok:", parsedVal.ok === true);
  
  const delCount = await client.del(testKey);
  console.log("[Test] ✅ DEL command succeeded, deleted count:", delCount);
  
  await client.quit();
  console.log("[Test] ✅ Connection closed gracefully. ALL TESTS PASSED!");
} catch (err) {
  console.error("[Test] ❌ Connection error:", err.message);
  process.exit(1);
}
