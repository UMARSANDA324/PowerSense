import admin from "firebase-admin";

let firebaseApp = null;
let initialized = false;
function getFirebaseApp() {
    if (initialized) return firebaseApp;
    initialized = true;
    try {
        if (!process.env.FIREBASE_PROJECT_ID || !process.env.FIREBASE_PRIVATE_KEY || !process.env.FIREBASE_CLIENT_EMAIL) {
            console.warn("[FCM] Not configured; external delivery disabled");
            return null;
        }
        firebaseApp = admin.initializeApp({ credential: admin.credential.cert({
            projectId: process.env.FIREBASE_PROJECT_ID,
            privateKey: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, "\n").replace(/"/g, ""),
            clientEmail: process.env.FIREBASE_CLIENT_EMAIL
        }) });
        return firebaseApp;
    } catch (error) {
        console.error("[FCM] Initialization failed:", error.name);
        return null;
    }
}

const invalidCodes = new Set(["messaging/registration-token-not-registered", "messaging/invalid-registration-token"]);
/** Injectable transport for synthetic tests. The provider accepts at most 500 tokens. */
export async function deliverMulticast(messaging, tokens, { title, body, data = {} }) {
    const unique = [...new Set((Array.isArray(tokens) ? tokens : []).filter(token =>
      typeof token === "string" && token.length > 0 && token.length <= 4096 && !/\s/.test(token)))];
    const payload = {
        notification: { title: String(title || "").slice(0, 200), body: String(body || "").slice(0, 1000) },
        data: Object.fromEntries(Object.entries(data).filter(([, value]) => ["string", "boolean", "number"].includes(typeof value))
            .map(([key, value]) => [key, String(value)]))
    };
    const result = { successCount: 0, failureCount: 0, invalidTokens: [] };
    for (let start = 0; start < unique.length; start += 500) {
        const batch = unique.slice(start, start + 500);
        try {
            const response = await messaging.sendEachForMulticast({ ...payload, tokens: batch });
            result.successCount += response.successCount;
            result.failureCount += response.failureCount;
            response.responses.forEach((entry, idx) => {
                if (!entry.success && invalidCodes.has(entry.error?.code)) result.invalidTokens.push(batch[idx]);
            });
        } catch (error) {
            result.failureCount += batch.length;
            console.warn("[FCM] Batch rejected:", error.code || error.name);
        }
    }
    return result;
}
export async function sendPushNotification(tokens, payload) {
    const app = getFirebaseApp();
    if (!app || !tokens?.length) return null;
    try {
        const result = await deliverMulticast(admin.messaging(app), tokens, payload);
        console.log("[FCM] Provider acceptance counts:", result.successCount, result.failureCount);
        return result;
    } catch (error) {
        console.error("[FCM] Delivery unavailable:", error.name);
        return null;
    }
}
export default firebaseApp;
