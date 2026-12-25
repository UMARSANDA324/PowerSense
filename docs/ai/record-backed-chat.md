# Nikola customer assistant: record-backed replies

The customer-chat route is `POST /api/ai/assistant`. It now answers from
recorded feeder information with deterministic English/Hausa templates. It
does not call Gemini, even when a key is configured. Other provider-backed
workflows (report classification and executive narrative) are unchanged.

## Behavior and scope

- A resolved feeder with no timestamped status record is **unknown**, not on.
  An on/off/maintenance record is displayed as the last recorded reading with
  a West Africa Time timestamp, not a measurement of supply at the premises.
  Conflicting outage/status records are explicitly unverified.
- Restoration estimates come only from dedicated restoration fields, not
  `estimatedNextOutage` (historically populated by either outage-start or
  restoration). Expired/conflicting values are identified; estimates are not
  guarantees. Maintenance and outage reports are not proof of dispatched staff.
- No voltage telemetry model exists in this repository. The assistant will not
  invent household voltage or certify appliances safe. The number of
  complaints cannot establish electrical safety. It gives general caution and
  redirects urgent faults to the electricity provider/qualified electrician.
- Feeder health and statistics no longer produce synthetic percentages.
  A bounded seven-day sample is labelled as recorded entries, not network
  uptime. Model predictions, if present, are labelled historical forecasts with
  their timestamp and recorded confidence; missing values are unavailable.
- Lookups use the real resolved feeder and its company, not an unverified area
  match. Ambiguous feeder names need clarification. Logged-in short follow-ups
  inherit language/intent; guests do not share location memory.
- The existing `AIChatAssistant.jsx` has corrected bilingual quick questions,
  language control and no fabricated health/rating/uptime greeting. The
  component is **not mounted** anywhere in the current frontend; this patch
  intentionally does not enable it or alter the navigation. The currently
  mounted `/ai-dashboard` analytics page, Home power-status display, and
  operator/utility controls are separate and unchanged.

## Verification (no live provider or database)

From repository root:

```sh
cd backend
npm ci --ignore-scripts
npm run test:chat
GEMINI_API_KEY=synthetic-unusable-provider-test-key npm run test:chat
node test/executiveIntelligenceFallback.test.js
cd ../frontend
npm ci --ignore-scripts
npm run build
npx --no-install eslint src/components/AIChatAssistant.jsx src/utils/chatQuestions.js
```

The chat suite mounts the actual Express route at a disposable loopback port,
substitutes synthetic model queries, disables Mongoose query buffering and
stubs Axios provider calls to throw. The tests assert no database connection
and no provider call with or without a configured key. A key in that command
is deliberately fake, never a real credential. They cover missing,
conflicting and timestamped status, restoration/start-time separation,
expired estimates, all quick questions concerning voltage/appliances,
language/follow-up routing, scoped records and ambiguous or guest cases.
Deployment and a real data-provider integration test remain separate decisions.
