# Communication remediation (review branch, not deployed)
- Private internal staff messaging and separate customer-to-own-company support conversations.
- Staff mobile sessions are communication-only: no power/admin APIs; consumer login boundary remains intact. Support queue restricted to company super-admins.
- Text, voice notes, photos and video in web/native; media is authorized per conversation; bounded 6 MiB temporary staging design stores durable bytes in MongoDB. Production rollout needs object storage capacity/scanning/retention, resource/load review and physical-device testing.
- Socket events contain only invalidation hints and are scoped to participants/authorized provider support. No sensitive content on socket events, no query-string credentials.
- Synthetic disposable MongoDB/HTTP/socket acceptance: 65 checks; seven policy/media unit tests; frontend build passed. No production records, devices, email, API provider or deployment touched.
- Need physical Android and iOS media record/playback, low network and cross-client sessions; provider production storage, data lifecycle and capacity verification. Existing historical voice may be absent due old ephemeral storage; cannot reconstruct missing files.
