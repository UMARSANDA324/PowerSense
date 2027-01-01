# Nikola Mobile API Foundation

The mobile consumer uses the existing HTTPS API and database; no new production backend. Development/test clients use an isolated staging or fixture API. An absolute API origin is required; the web and Socket.io origins must not be conflated. No provider credentials are embedded in a mobile build.

## Compatibility and API contracts

- The existing web login/register remain available. Mobile uses additive endpoints:
  - POST /api/auth/mobile/register: fullName, email, password (8 characters, at most 72 UTF-8 bytes), optional phone/referralCode, random deviceId and selected countryId/stateId/lgaId/wardId/feederId. The server derives company and consumer role from the verified hierarchy.
  - POST /api/auth/mobile/login: email, password, deviceId. Consumer-only. Response success, user, accessToken, refreshToken, tokenType (Bearer), expiresIn (900 seconds).
  - POST /api/auth/mobile/refresh: refreshToken and deviceId; returns new accessToken and rotated opaque refreshToken. Use single-flight refresh. Reuse of a consumed token may terminate that session; retain the replacement atomically.
  - POST /api/auth/mobile/logout: authenticated mobile access; revoke installation session, remove associated push registration. Always clear local token and query cache on logout even if offline.
  - PUT /api/auth/mobile/push-device: authenticated access plus {token, platform:"android"|"ios", consent:true}. FCM token only, not an Expo push token. DELETE same endpoint removes binding.
- Installation IDs are random, high-entropy, 32–128 alphanumeric/underscore/hyphen identifiers; not hardware IDs. Store access + refresh tokens in platform secure storage, not AsyncStorage or public configuration. No passwords/tokens in logs.
- Mobile credentials are restricted to reviewed consumer routes; unknown/admin routes are denied at the server. Access tokens expire in 15 minutes; refresh sessions expire after 30 days absolute. Old web 30-day tokens are still supported for compatibility and are version-checked. Password reset/change revokes older versions. Web password and email edits require current password. Reset uses a generic response, cooldown, bounded requests/attempts, and atomically consumes its OTP.
- GET /api/power/status now explicitly returns status=unknown, availability=unavailable, isActive=null and lastUpdated=null for an unavailable observation. Valid records include availability=recorded and the recorded observation timestamp. Schedules are estimates, not guarantees. Client must show unknown when disconnected without a valid observation.
- History returns paginated events and summary; legacy format=array remains stable. Both list and detail follow resolved tenant/feeder scope. Mobile must not call operational/admin control routes.
- Mobile GET /api/notifications and /api/reports/my use page and limit (max 100) and return a list plus pagination object; legacy web response arrays remain available. Mobile POST /api/reports requires a client-generated random Idempotency-Key header, reused for retries of the same payload. A mismatched payload returns 409. Report classification is local; free-text reports are not sent to an external model.
- Socket consumer event powerStatusInvalidated is only an invalidation hint: refetch REST; it is not an authoritative status. Authenticated notification delivery is scoped to user/session. On disconnect, foreground, scope or account change, discard stale subscriptions and query data and fetch current authorized facts. Native push uses neutral inbox hints and must be tested on a real device separately.
- Old browser FCM token registration remains supported for web. Mobile tokens are stored with explicit session ownership and an expiry; account switch/replay/logout remove stale authorization.

## Isolated test workflow

Run the CI workflow **Mobile API foundation**, or use two disposable, loopback-only services. Run from a clean checkout without backend/.env. Set:

```text
NIKOLA_TEST_MONGO_URI=mongodb://127.0.0.1:27017/nikola_mobile_qa
NIKOLA_TEST_REDIS_URL=redis://127.0.0.1:6379/15
```

Then in backend run `npm run test:mobile` and `npm run test:mobile-regression`; in frontend run `npm run test:countdown`, `npm run test:query`, `npm run test:seo`, `npm run test:verified-status`, and `npm run build`. The integration test generates synthetic IDs and an isolated local database name, uses real MongoDB/Redis, creates temporary sessions and uses a fake Firebase transport. It does not boot production/background jobs, send mail, access any external model, or make calls to live infrastructure.

## Release gates

- Review PR and CI; staging must be isolated from real users and live payment/operational controls. Do not promote a passed local test as live acceptance.
- Ensure the new MobileSession and DevicePushRegistration indexes can be created on the intended staging database. Native install ownership requires the unique installation index, and the report idempotency partial unique index is installed lazily on a keyed report request, never with a destructive migration. Check readiness and index creation privileges before enabling mobile traffic.
- Run authenticated staging acceptance of web + mobile consumer contracts, verify provider email reset, Android FCM delivery on a synthetic QA device, device sign-out/switch, poor network/reconnect, mobile lifecycle and API regression. iOS APNs/Firebase credentials and delivery are separate.
- Legacy web sessions still support a 30-day token for migration compatibility; full web refresh-token migration and multi-instance distributed authentication throttling are follow-up gates before broad enterprise launch. New mobile uses the shorter session contract. Do not label the existing production website or provider integrations as revalidated by isolated tests.
- No deployment in this phase. Roll out backend/web together after owner review, and only then connect mobile to staging. 
