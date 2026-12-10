/**
 * Shift Live Activity — the wire contract between the API (which starts and
 * updates activities over APNs) and the mobile app (which registers tokens
 * and renders the `ShiftActivity` layout).
 *
 * Delivery model:
 * - iOS 18+: push-to-start with `input-push-channel`; every activity for a
 *   shift (nanny + parents) subscribes to ONE broadcast channel per shift, so
 *   one broadcast updates/ends all of them without per-activity tokens.
 * - iOS 17.2–17.x: push-to-start with `input-push-token: 1`; the app uploads
 *   each activity's update token when it next runs, and the server sends
 *   per-token updates to whatever tokens it has.
 * - Below 17.2: no server-started activity (the on-device `OnTheClock`
 *   activity still covers the nanny's clock-in).
 *
 * Props carry FINISHED, localized, zone-formatted strings — the layout runs in
 * a bare JavaScriptCore context with no i18n and no Intl data (same rule as
 * `OnTheClock`). ISO instants are included only for progress bars / timers.
 *
 * @module packages/shared-types/src/schemas/liveActivity.schema
 */

import { z } from 'zod';

/** The expo-widgets layout name; also APNs `content-state.name`. */
export const SHIFT_ACTIVITY_LAYOUT = 'ShiftActivity' as const;

/** APNs environment of the build that produced a token. */
export const ApnsEnvSchema = z.enum(['sandbox', 'production']);
export type ApnsEnv = z.infer<typeof ApnsEnvSchema>;

/**
 * POST /api/v1/live-activities/start-token — the device's push-to-start
 * token (one per device; replaces any previous one for that device).
 */
export const RegisterLiveActivityStartTokenSchema = z.object({
  deviceId: z.string().min(1).max(200),
  token: z.string().min(1).max(512),
  apnsEnv: ApnsEnvSchema,
  /** e.g. "18.2" — decides channel (>=18) vs per-token (17.2–17.x) delivery. */
  iosVersion: z.string().min(1).max(20),
});
export type RegisterLiveActivityStartToken = z.infer<
  typeof RegisterLiveActivityStartTokenSchema
>;

/**
 * POST /api/v1/live-activities/update-token — an update token for one running
 * ShiftActivity on this device (iOS 17.x fallback path; harmless on 18+).
 */
export const RegisterLiveActivityUpdateTokenSchema = z.object({
  deviceId: z.string().min(1).max(200),
  shiftId: z.string().min(1),
  token: z.string().min(1).max(512),
  apnsEnv: ApnsEnvSchema,
});
export type RegisterLiveActivityUpdateToken = z.infer<
  typeof RegisterLiveActivityUpdateTokenSchema
>;

/**
 * - `upcoming`: confirmed shift starts within 30 min, not yet clocked in.
 * - `awaitingClockIn`: scheduled start has passed, nobody clocked in. NEUTRAL
 *   copy, no warning colour (docs/design/02-VOICE.md — no grading).
 * - `onTheClock`: the nanny is clocked in on this shift.
 * - `ended`: clocked out (final receipt-style state sent with `event: end`).
 */
export const ShiftActivityPhaseSchema = z.enum([
  'upcoming',
  'awaitingClockIn',
  'onTheClock',
  'ended',
]);
export type ShiftActivityPhase = z.infer<typeof ShiftActivityPhaseSchema>;

export const ShiftActivityPropsSchema = z.object({
  /** Lets the app find "the activity for this shift" via getInstances(). */
  shiftId: z.string(),
  viewer: z.enum(['nanny', 'parent']),
  phase: ShiftActivityPhaseSchema,
  /** Nanny: household name. Parent: e.g. "Andrea's shift". */
  title: z.string(),
  /** Scheduled window, already formatted, e.g. "8:00 AM – 5:00 PM". */
  windowLabel: z.string(),
  /** Phase line, e.g. "Starts at 8:00 AM" / "Not clocked in yet" / "Clocked in at 8:04 AM" / "Clocked out at 5:02 PM · 9h". */
  statusLabel: z.string(),
  /** Short form for the Dynamic Island compact trailing slot, e.g. "8:00" / "5:00". */
  compactLabel: z.string(),
  scheduledStartIso: z.string(),
  scheduledEndIso: z.string(),
  clockedInAtIso: z.string().nullable(),
  /** Deep link for tapping the activity body (steadilynanny://...). */
  bodyUrl: z.string(),
});
export type ShiftActivityProps = z.infer<typeof ShiftActivityPropsSchema>;
