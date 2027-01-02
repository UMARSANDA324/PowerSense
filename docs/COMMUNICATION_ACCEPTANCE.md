# Communication remediation (review branch, not deployed)
- Private internal staff messaging and separate customer-to-own-company support conversations.
- Staff mobile sessions are communication-only: no power/admin APIs; consumer login boundary remains intact. Support queue restricted to company super-admins.
- Text, voice notes, photos and video in web/native; media is authorized per conversation; bounded 6 MiB temporary staging design stores durable bytes in MongoDB. Production rollout needs object storage capacity/scanning/retention, resource/load review and physical-device testing.
- Socket events contain only invalidation hints and are scoped to participants/authorized provider support. No sensitive content on socket events, no query-string credentials.
- Synthetic disposable MongoDB/HTTP/socket acceptance: 65 checks; seven policy/media unit tests; frontend build passed. No production records, devices, email, API provider or deployment touched.
- Need physical Android and iOS media record/playback, low network and cross-client sessions; provider production storage, data lifecycle and capacity verification. Existing historical voice may be absent due old ephemeral storage; cannot reconstruct missing files.

## Reproducible browser rehearsal (documentation-only branch, runtime unchanged)
Runtime commit d869ea7867230c6a8920e779f2bd928d7dc27378 (PowerSense PR44) remains the exact paired source. Mobile PR4 head c590954c999602af081d45ada6d9870db41aa6b8 pins that exact runtime, and GitHub Mobile foundation CI 53291556618 completed successfully. Native paired Session/HTTP/socket/Mongo rehearsal 72/72, including real staff login/consumer support and exact private media bytes; does not prove physical device media capabilities.

Browser local Chromium: 71/71, including actual owner sidebar, live text plus reply without manual refresh, picture preview/send/retrieve, video preview/send/play, fake mic recording/preview/send/play. This used disposable loopback MongoDB, the actual backend communication routes and frontend static build, with all external browser HTTP requests blocked. Unrelated dashboard data APIs are intentionally omitted; no provider or production data used.

To repeat, install backend/frontend dependencies, start an isolated loopback mongod, and run with Node 24:
```sh
(cd frontend && VITE_API_URL= npm run build)
NIKOLA_TEST_MONGO_URI=mongodb://127.0.0.1:27184/nikola_mobile_qa \
 QA_CHROME=/absolute/path/chrome-headless-shell \
 QA_PLAYWRIGHT_MODULE=/absolute/path/playwright/index.mjs \
 node docs/reproduce-communication-browser.mjs
```
Set paths and port to local fixtures only. Do not provide a production backend .env. The script checks the pinned fixture SHA and creates/drops only a unique synthetic fixture DB; generated media is embedded test-only. Native physical Android/iOS, actual microphone/camera, release signing, representative concurrency, durable scalable object storage/malware scanning and data retention remain production release gates.
