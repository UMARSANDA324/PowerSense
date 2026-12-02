import { execSync } from "child_process";
import path from "path";
import dotenv from "dotenv";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, "../.env") });

const port = process.env.PORT || 5002;

console.log(`[FreePort] Checking if port ${port} is occupied...`);

try {
  const isWindows = process.platform === "win32";
  if (isWindows) {
    const output = execSync(`netstat -ano | findstr :${port}`, { encoding: "utf-8" }).trim();
    const lines = output.split("\n").filter(Boolean);
    const pids = new Set();

    for (const line of lines) {
      const parts = line.trim().split(/\s+/);
      const state = parts[3];
      const pid = parts[parts.length - 1];
      if (state === "LISTENING" && pid && pid !== "0" && pid !== String(process.pid)) {
        pids.add(pid);
      }
    }

    if (pids.size === 0) {
      console.log(`[FreePort] Port ${port} is already free.`);
    } else {
      for (const pid of pids) {
        console.log(`[FreePort] Killing process ${pid} occupying port ${port}...`);
        try {
          execSync(`taskkill /F /PID ${pid}`);
          console.log(`[FreePort] Successfully killed PID ${pid}.`);
        } catch (e) {
          console.warn(`[FreePort] Could not kill PID ${pid}:`, e.message);
        }
      }
    }
  } else {
    try {
      const pids = execSync(`lsof -ti :${port}`, { encoding: "utf-8" }).trim().split("\n").filter(Boolean);
      for (const pid of pids) {
        if (pid !== String(process.pid)) {
          console.log(`[FreePort] Killing PID ${pid}...`);
          execSync(`kill -9 ${pid}`);
        }
      }
    } catch (_) {
      console.log(`[FreePort] Port ${port} is already free.`);
    }
  }
} catch (err) {
  // netstat returns exit code 1 if findstr finds nothing
  console.log(`[FreePort] Port ${port} is free and ready to use.`);
}
