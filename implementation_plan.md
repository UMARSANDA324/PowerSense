# PowerSense Enterprise Scheduling Architecture Implementation Plan

## Objective

Design and implement a robust enterprise-grade scheduling engine for the Home Power Countdown card. The system must:
- reflect actual feeder state continuously
- support active maintenance, active outages, and planned outage schedules
- deliver a live UI countdown that updates every second
- automatically refresh data when schedules expire
- never remain stuck on "No scheduled outage." when valid schedule information exists
- support enterprise analytics and prediction integration without breaking core status flow

## Existing landscape

### Backend
- `backend/routes/powerRoutes.js` exposes `/api/power/status`, `/api/power/all-status`, and `/api/power/history`
- `backend/models/PowerStatus.js` stores feeder-level status, `estimatedNextOutage`, `maintenanceReason`, and `updatedBy`
- `backend/models/Outage.js` holds outage records, including `estimatedRestoreTime` and `active` flags
- `backend/services/predictionService.js` generates feeder-level predictions and risk analysis based on reports
- `backend/services/aiService.js` already computes some AI context but is not directly wired to Home countdown

### Frontend
- `frontend/src/pages/Home.jsx` fetches `getPowerStatus()` and renders `PowerCountdown`
- `frontend/src/components/PowerCountdown.jsx` currently uses a simple timer and only three incoming props
- `frontend/src/components/HomeAnalytics.jsx` fetches `ai/analytics` and displays health/risk metrics
- `frontend/src/services/powerService.js` calls the backend using the Axios API client

## Audit findings

1. **Backend API does not normalize schedule fields.**
   - `/api/power/status` returns legacy `PowerStatus` document fields.
   - key fields requested by UI (`nextScheduledOutage`, `maintenanceStartTime`, `outageStartTime`) are missing.

2. **Frontend countdown component is underpowered.**
   - it interprets status and schedule fields incorrectly.
   - it does not distinguish active maintenance vs planned outages vs restoration countdown.
   - it does not support rich UX or enterprise-grade debug logging.

3. **Real-time updates are partial.**
   - `Home.jsx` listens to socket events, but only updates a subset of fields (`status`, `isActive`, `estimatedNextOutage`, `lastUpdated`).

4. **Analytics integration is separate.**
   - `HomeAnalytics.jsx` is useful, but it does not currently influence countdown or schedule decision logic.

## Enterprise scheduling architecture

### Core design principles

- **Single source of truth** for schedule state: backend should own computed schedule state and expose normalized, semantic fields.
- **Clear decision branch** in frontend: active maintenance > active outage > planned outage > no schedule.
- **Live countdown** with second updates and automatic refresh after expiry.
- **Temporal normalization**: all dates must be parsed safely, handle invalid dates, date strings, ISO timestamps, and local times.
- **Observability**: log raw API payloads, parsed dates, computed decision branch, and countdown state.
- **Backwards compatibility**: user-facing API should preserve older fields while adding normalized names.

### Domain model recommendation

Add backend support for a richer scheduling model in addition to `PowerStatus`:
- `PowerSchedule` or extended `PowerStatus` fields:
  - `feederStatus`
  - `maintenanceActive`
  - `maintenanceReason`
  - `maintenanceStartTime`
  - `estimatedRestoreTime`
  - `scheduleUpdated`
  - `updatedBy`
  - `nextScheduledOutage`
  - `nextMaintenance`
  - `outageStartTime`
  - `activeOutages` (array)

### API contract

`GET /api/power/status`
- Response should include both legacy and normalized fields
- Example fields:
  - `feederStatus`: `on|off|maintenance`
  - `maintenanceActive`: boolean
  - `maintenanceReason`: string | null
  - `maintenanceStartTime`: ISO timestamp | null
  - `estimatedRestoreTime`: ISO timestamp | null
  - `scheduleUpdated`: ISO timestamp | null
  - `updatedBy`: `{ fullName: string } | null`
  - `nextScheduledOutage`: ISO timestamp | null
  - `nextMaintenance`: ISO timestamp | null
  - `outageStartTime`: ISO timestamp | null

### Frontend contract

`Home.jsx` should:
- normalize backend payload into stable values
- derive `status`, `feederStatus`, and schedule fields reliably
- pass the full payload into `PowerCountdown`
- refresh status on expiration and on socket updates

`PowerCountdown.jsx` should:
- support operating modes:
  - `maintenance` active maintenance countdown
  - `restoration` outage restoration countdown
  - `planned` next planned outage countdown
  - `none` no schedule
- update every second
-print `[COUNTDOWN DEBUG]` logs including:
  - raw API response
  - mapped fields
  - parsed dates
  - current time
  - remaining seconds
  - detected status
  - countdown mode
- automatically call `onExpire()` when countdown reaches zero
- support improved UX labels and relative time strings

### Socket event integration

`Home.jsx` should consume live events and merge full payloads, not just partial fields. The socket event should ideally deliver normalized schedule metadata via `powerStatusUpdated`.

### Analytics & prediction integration

While `HomeAnalytics.jsx` remains separate, the plan should incorporate the following for enterprise value:
- use `ai/analytics` for feeder health and risk context
- surface recommendation signals in the countdown card when a schedule is planned or outage risk is high
- optionally add a backend analytic summary field into `/api/power/status` if the feed is cached locally

## Implementation tasks

### Phase 1: Backend normalization

1. Add helper function in `backend/routes/powerRoutes.js` to normalize `PowerStatus` payloads.
2. Ensure `/api/power/status` returns normalized schedule fields.
3. Ensure `/api/power/all-status` returns the same normalized fields.
4. Add debug logging around API response normalization.
5. Tie `updatedBy` to `fullName` in returned payload.
6. Support legacy fallback if `PowerStatus` is missing.

### Phase 2: Frontend data normalization

1. In `frontend/src/pages/Home.jsx`, add a normalization helper for incoming API payloads.
2. Populate stable state fields including `feederStatus`, `maintenanceActive`, `maintenanceReason`, `maintenanceStartTime`, `estimatedRestoreTime`, `scheduleUpdated`, `updatedBy`, `nextScheduledOutage`, `nextMaintenance`, and `outageStartTime`.
3. Update socket listener to merge normalized schedule fields.
4. Pass normalized payload into `PowerCountdown`.

### Phase 3: Countdown redesign

1. Replace current `PowerCountdown` logic with a mode-based engine.
2. Add safe date parsing and timezone-aware formatting.
3. Add second-by-second countdown and expiry refresh.
4. Add UX cards for:
   - Current Status
   - Countdown
   - Reason
   - Updated By
   - Schedule Time
   - Relative Time
5. Ensure `No scheduled outage` appears only when backend confirms no schedule exists.
6. Add extensive debug logs.

### Phase 4: Verification

1. Validate:
   - Power ON with future outage
   - Power OFF with restoration time
   - Active maintenance
   - Maintenance completed
   - Outage completed
   - No schedule
   - Browser refresh
   - Mobile layout
   - Timezone correctness
2. Use API logging and browser console log output for the countdown decision flow.
3. Confirm no stale fallback displays when valid schedule data exists.

## Deployment and rollout

1. Deploy backend normalization first.
2. Deploy frontend countdown update after backend contract is stable.
3. Monitor the Home page for countdown refresh errors.
4. Validate socket update behavior after deployment.

## Notes for future expansion

- Add a dedicated scheduling model (`PowerSchedule`) if schedule complexity grows.
- Integrate `Outage` document data into the normalized status response for active outage history.
- Add admin UI for planned outage and maintenance schedule editing with timestamp validation.
- Expand analytics to provide predictive schedule recommendations and confidence scoring.

---

Created by PowerSense implementation planning automation.
