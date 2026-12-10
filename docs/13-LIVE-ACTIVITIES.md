# 13 — Shift Live Activities (server side)

iOS Live Activities for **confirmed** shifts, on the nanny's phone and every
active owner/parent's phone, from 30 minutes before the scheduled start until
shortly after clock-out. The API starts, updates and ends them over APNs. The
app side (token upload, the `ShiftActivity` layout, the on-device
`OnTheClock` fallback) is in [`06-MOBILE-ARCHITECTURE.md`](./06-MOBILE-ARCHITECTURE.md)
→ "Live Activities (iOS)".

Contract: `packages/shared-types/src/schemas/liveActivity.schema.ts`
(`ShiftActivityProps`, phases, token bodies, `SHIFT_ACTIVITY_LAYOUT`).
Code: `apps/api/src/domains/liveActivity/`, `apps/api/src/jobs/liveActivityJob.ts`.

## 1. Delivery

| Device | Start | Updates / end |
|---|---|---|
| iOS 18+ | push-to-start with `input-push-channel` | one **broadcast** per channel |
| iOS 17.2–17.x | push-to-start with `input-push-token: 1` | per-token push, once the app uploads that activity's update token |
| below 17.2 | none (the on-device `OnTheClock` still covers the nanny's clock-in) | — |

Expo push cannot do any of this, so `utils/apnsClient.ts` talks to APNs
directly with `fetch` (deployed Workers reach APNs over HTTP/2; local workerd
cannot, so unit tests stub `fetch`). Token auth: an ES256 JWT signed with
WebCrypto from the `.p8` key, cached per isolate for 50 minutes.

**One channel per (shift, APNs env, audience)**, where audience is
`<viewer>:<locale>` (`nanny:en`, `parent:es`…). Everyone on a channel sees the
same props, and the nanny and the parents see different titles, so one channel
per shift would not do. The payload is the `expo-widgets` format: `aps` with
`timestamp`, `event`, `content-state: { name: 'ShiftActivity', props: JSON }`,
plus on start `attributes-type`, `attributes.url`, an `alert` (push-to-start
requires one) and the channel/token input; on end `dismissal-date`.

Update tokens are best-effort: the app uploads one only when it can tell which
shift the activity belongs to (it cannot read an activity's props). A 17.x
activity without an uploaded token still gets its start, and iOS ends it at the
8-hour limit; never assume a token exists.

## 2. Phases (`computeTarget`, pure)

| State of the shift | Result |
|---|---|
| no shift / no carer / status not `confirmed`/`completed` | **end now** with the last props shown |
| a `running` worked entry | `onTheClock` (starts even if she clocked in early) |
| worked entries all clocked out | **end** with `ended` props, dismissed 15 min after the last clock-out |
| nothing worked, now < start | `upcoming` (startable from start − 30 min) |
| nothing worked, start ≤ now < end + 30 min | `awaitingClockIn` — neutral "Not clocked in yet" (`02-VOICE.md`: no grading) |
| nothing worked, now ≥ end + 30 min | **end now** |

Props are built server-side, finished and localized (en/es catalogs under
`push.liveActivity.*` in `domains/notification/i18n/`), times formatted in the
household zone. Nanny title = household name; parent title = "<carer first
name>'s shift". Body link `steadilynanny://home`.

## 3. `syncShift(shiftId)` — the one entry point

Idempotent; reads the shift as it is now and makes every activity match:

1. Inside the window and not yet started for a (shift, user, device): claim the
   start ledger row, create the audience's channel if this is an 18+ device
   (state row saved BEFORE the push so a channel is never orphaned), push the
   start. Dead token (410, 400 BadDeviceToken/Unregistered) → delete it; any
   other failure → release the claim so the next sweep retries.
2. Every open audience whose props JSON changed (phase, edited times, names) →
   broadcast + per-token update.
3. Target is end → end every open audience, delete its channel, stamp
   `ended_at`. An ended audience never restarts for that shift.

Write paths call `syncShiftInBackground(shiftId)`: never throws, never awaits,
uses `waitUntil` from `cloudflare:workers` when present, and does no DB work at
all when APNs is unconfigured. Hooked at: clock-in, clock-out (both paths),
`ShiftCommandService.accept` and `.update`, change-request accept (cancel and
time change), and the horizon job's confirmed→pending demotion. Every other
path (cover-ask expiry, member removal, pattern reconcile cancels/deletes,
shift completion) is caught by the sweep within 5 minutes.

## 4. The sweep — `live-activity`, `1-56/5 * * * *`

Minutes 1, 6, …, 56: no other `CRON_JOBS` entry shares a minute
(`tests/unit/scheduled.test.ts` checks). Candidates = confirmed,
carer-assigned shifts whose `[start − 30 min, end + 30 min]` contains now,
plus every shift with an un-ended state row (cancelled, overrunning, or
deleted shifts). Registered in `jobHealthJob` (288 runs/day, 1 h gap budget).
Manual run: `POST /api/jobs/live-activity`.

## 5. Tables (migration `0004_live_activities.sql`)

| Table | Key | Notes |
|---|---|---|
| `live_activity_start_tokens` | (user_id, device_id) | Registering a device deletes every OTHER user's start and update tokens for that device_id — the app cannot call the API after sign-out, so the next account takes the device over. |
| `live_activity_update_tokens` | (shift_id, device_id) | iOS 17.x per-activity tokens. |
| `live_activity_starts` | (shift_id, user_id, device_id) | The start ledger: nobody gets a second start. Carries the audience, which maps an update token to its audience. |
| `live_activity_shift_states` | (shift_id, apns_env, audience) | channel_id, last_phase, last_props (JSON last sent), last_sent_at, ended_at. |

`shift_id` columns have **no foreign key** on purpose: a hard-deleted shift's
activity must still be ended from the stored props.

## 6. Endpoints

- `POST /api/v1/live-activities/start-token` — `RegisterLiveActivityStartTokenSchema`.
- `POST /api/v1/live-activities/update-token` — `RegisterLiveActivityUpdateTokenSchema`;
  the caller must be the shift's carer (active member) or an active
  owner/parent of its household, else the same `404 NOT_FOUND`
  (`ShiftNotFoundError`) as a missing shift.

## 7. Env and kill switch

`APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_PRIVATE_KEY` (the `.p8` PEM text; a
literal `\n` is unescaped), `APNS_BUNDLE_ID` (default
`com.jetto.steadily.nanny`). All optional: if any of the first three is unset,
the feature is a no-op that logs once per isolate. Set with
`wrangler secret put`. Kill switches: `docs/ROLLBACK-RUNBOOK.md` §2
(`live-activity` row) — unsetting a secret stops everything; removing the cron
entry stops the time-based starts and flips.

The APNs environment is per token (`apnsEnv` from the app build). Sandbox and
production tokens and channels never mix.
