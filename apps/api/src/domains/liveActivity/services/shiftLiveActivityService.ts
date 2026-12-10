/**
 * Shift Live Activities, server side (docs/13-LIVE-ACTIVITIES.md).
 *
 * ONE entry point, `syncShift(shiftId)`: read the shift as it is now, decide
 * the phase, and make every recipient's activity match — start it, update it
 * when its props changed, or end it. Idempotent, so the 5-minute sweep and
 * every write hook can call it as often as they like.
 *
 * Delivery: iOS 18+ devices start subscribed to a broadcast channel, one per
 * (shift, APNs env, audience) — an audience is `<viewer>:<locale>`, because
 * everyone on a channel sees the same props. iOS 17.2–17.x devices start with
 * `input-push-token` and get per-token updates once the app uploads one.
 *
 * Write paths call `syncShiftInBackground`, which never throws and never
 * touches the database when APNs is not configured.
 *
 * @module domains/liveActivity/services/shiftLiveActivityService
 */

import * as cfWorkers from 'cloudflare:workers';
import {
  DEFAULT_LOCALE,
  isValidLocale,
} from '@steadily-nanny/shared-types/locale';
import {
  type ApnsEnv,
  SHIFT_ACTIVITY_LAYOUT,
  type ShiftActivityPhase,
  type ShiftActivityProps,
} from '@steadily-nanny/shared-types/schemas/liveActivity.schema';
import { env } from '../../../config/env';
import { logger } from '../../../middlewares/logger';
import { createNotificationI18n } from '../../notification/i18n';
import {
  liveActivityRepository,
  type ShiftContext,
  type ShiftStateRow,
} from '../repositories/liveActivityRepository';
import * as apns from '../utils/apnsClient';

const MIN = 60_000;
/** Activities start this long before the scheduled start. */
export const START_LEAD_MS = 30 * MIN;
/** A never-clocked-in shift's activity ends this long after scheduled end. */
const NO_SHOW_GRACE_MS = 30 * MIN;
/** A clocked-out activity stays on the lock screen this long. */
const ENDED_DISMISS_MS = 15 * MIN;
const BODY_URL = 'steadilynanny://home';
const LIVE_STATUSES = new Set(['confirmed', 'completed']);

export type SyncTarget =
  | { kind: 'live'; phase: ShiftActivityPhase; startable: boolean }
  | { kind: 'end'; phase: ShiftActivityPhase | null; dismissAt: Date };

/**
 * Pure: what the activity for this shift should be at `now`. `end` with
 * `phase: null` means "end with whatever was last shown" (cancelled,
 * unconfirmed, deleted, never clocked in).
 */
export function computeTarget(ctx: ShiftContext | null, now: Date): SyncTarget {
  const endNow = { kind: 'end', phase: null, dismissAt: now } as const;
  if (!ctx?.shift.carer_id || !LIVE_STATUSES.has(ctx.shift.status)) {
    return endNow;
  }
  const t = now.getTime();
  const starts = Date.parse(ctx.shift.starts_at);
  const ends = Date.parse(ctx.shift.ends_at);

  if (ctx.entries.some(e => e.status === 'running' && !e.clock_out_at)) {
    return { kind: 'live', phase: 'onTheClock', startable: true };
  }
  const outs = ctx.entries
    .map(e => (e.clock_out_at ? Date.parse(e.clock_out_at) : Number.NaN))
    .filter(n => !Number.isNaN(n));
  if (outs.length > 0) {
    return {
      kind: 'end',
      phase: 'ended',
      dismissAt: new Date(Math.max(...outs) + ENDED_DISMISS_MS),
    };
  }
  // Nothing worked. A shift that is no longer live keeps its activity
  // (status 'completed' happens overnight); time passing ends it.
  if (t >= ends + NO_SHOW_GRACE_MS || ctx.shift.status !== 'confirmed') {
    return endNow;
  }
  return {
    kind: 'live',
    phase: t < starts ? 'upcoming' : 'awaitingClockIn',
    startable: t >= starts - START_LEAD_MS,
  };
}

// ── Props ────────────────────────────────────────────────────────────────────

function timeParts(iso: string, timeZone: string, locale: string) {
  const parts = new Intl.DateTimeFormat(locale === 'es' ? 'es' : 'en-US', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
  }).formatToParts(new Date(iso));
  const get = (type: string) => parts.find(p => p.type === type)?.value ?? '';
  return {
    // Newer ICU puts U+202F before AM/PM; plain spaces render everywhere.
    full: parts
      .map(p => p.value)
      .join('')
      .replace(/[  ]/g, ' '),
    short: `${get('hour')}:${get('minute')}`,
  };
}

function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

export interface Recipient {
  userId: string;
  viewer: 'nanny' | 'parent';
  locale: string;
  audience: string;
}

export function recipientsOf(ctx: ShiftContext): Recipient[] {
  const make = (
    userId: string,
    viewer: Recipient['viewer'],
    raw: string | null
  ): Recipient => {
    const locale = raw && isValidLocale(raw) ? raw : DEFAULT_LOCALE;
    return { userId, viewer, locale, audience: `${viewer}:${locale}` };
  };
  const out = ctx.parents.map(p => make(p.user_id, 'parent', p.locale));
  if (ctx.shift.carer_id) {
    out.unshift(make(ctx.shift.carer_id, 'nanny', ctx.carer?.locale ?? null));
  }
  return out;
}

/** Pure: the finished, localized props one audience sees in `phase`. */
export function buildProps(
  ctx: ShiftContext,
  viewer: Recipient['viewer'],
  locale: string,
  phase: ShiftActivityPhase
): ShiftActivityProps {
  const { t } = createNotificationI18n(locale);
  const tz = ctx.household.timezone;
  const start = timeParts(ctx.shift.starts_at, tz, locale);
  const end = timeParts(ctx.shift.ends_at, tz, locale);
  const ins = ctx.entries
    .map(e => e.clock_in_at)
    .filter((v): v is string => !!v)
    .sort();
  const clockedInAtIso = ins[0] ? new Date(ins[0]).toISOString() : null;

  let statusLabel: string;
  let compactLabel: string;
  if (phase === 'upcoming') {
    statusLabel = t('liveActivity.startsAt', { time: start.full });
    compactLabel = start.short;
  } else if (phase === 'awaitingClockIn') {
    statusLabel = t('liveActivity.notClockedIn');
    compactLabel = start.short;
  } else if (phase === 'onTheClock') {
    statusLabel = t('liveActivity.clockedInAt', {
      time: clockedInAtIso ? timeParts(clockedInAtIso, tz, locale).full : '',
    });
    compactLabel = end.short;
  } else {
    const closed = ctx.entries.filter(e => e.clock_in_at && e.clock_out_at);
    const lastOut = closed
      .map(e => e.clock_out_at as string)
      .sort()
      .at(-1);
    const minutes = closed.reduce(
      (sum, e) =>
        sum +
        Math.max(
          0,
          Math.round(
            (Date.parse(e.clock_out_at as string) -
              Date.parse(e.clock_in_at as string)) /
              MIN
          ) - e.break_minutes
        ),
      0
    );
    const out = timeParts(lastOut ?? ctx.shift.ends_at, tz, locale);
    statusLabel = t('liveActivity.clockedOutAt', {
      time: out.full,
      duration: formatDuration(minutes),
    });
    compactLabel = out.short;
  }

  const firstName = ctx.carer?.name?.trim().split(/\s+/)[0];
  const title =
    viewer === 'nanny'
      ? ctx.household.name?.trim() || t('liveActivity.nannyTitleFallback')
      : firstName
        ? t('liveActivity.parentTitle', { name: firstName })
        : t('liveActivity.parentTitleFallback');

  return {
    shiftId: ctx.shift.id,
    viewer,
    phase,
    title,
    windowLabel: `${start.full} – ${end.full}`,
    statusLabel,
    compactLabel,
    scheduledStartIso: new Date(ctx.shift.starts_at).toISOString(),
    scheduledEndIso: new Date(ctx.shift.ends_at).toISOString(),
    clockedInAtIso,
    bodyUrl: BODY_URL,
  };
}

// ── APNs payloads ────────────────────────────────────────────────────────────

/** The expo-widgets `aps` dictionary. */
export function apsPayload(
  event: 'start' | 'update' | 'end',
  props: ShiftActivityProps,
  now: Date,
  extra: { channelId?: string | null; dismissAt?: Date } = {}
): { aps: Record<string, unknown> } {
  const aps: Record<string, unknown> = {
    timestamp: Math.floor(now.getTime() / 1000),
    event,
    'content-state': {
      name: SHIFT_ACTIVITY_LAYOUT,
      props: JSON.stringify(props),
    },
  };
  if (event === 'start') {
    aps['attributes-type'] = 'LiveActivityAttributes';
    aps.attributes = { url: props.bodyUrl };
    // Push-to-start is only honoured with an alert.
    aps.alert = { title: props.title, body: props.statusLabel };
    if (extra.channelId) aps['input-push-channel'] = extra.channelId;
    else aps['input-push-token'] = 1;
  }
  if (event === 'end' && extra.dismissAt) {
    aps['dismissal-date'] = Math.floor(extra.dismissAt.getTime() / 1000);
  }
  return { aps };
}

/** 'channel' on iOS 18+, 'token' on 17.2–17.x, null below (no push-to-start). */
export function deliveryMode(iosVersion: string): 'channel' | 'token' | null {
  const [major = 0, minor = 0] = iosVersion.split('.').map(Number);
  if (major >= 18) return 'channel';
  if (major === 17 && minor >= 2) return 'token';
  return null;
}

// ── Sync ─────────────────────────────────────────────────────────────────────

let warnedUnconfigured = false;

/** APNs config from env; logs once (per isolate) when the feature is off. */
export function currentApnsConfig(): apns.ApnsConfig | null {
  const cfg = apns.loadApnsConfig(env);
  if (!cfg && !warnedUnconfigured) {
    warnedUnconfigured = true;
    logger.info('Live Activities off: APNS_KEY_ID/TEAM_ID/PRIVATE_KEY not set');
  }
  return cfg;
}

export interface SyncOptions {
  now?: Date;
  config?: apns.ApnsConfig | null;
  repo?: typeof liveActivityRepository;
}

/**
 * Bring every activity for this shift in line with the shift. Individual
 * APNs failures are logged and skipped; a DB failure throws (the sweep counts
 * it, `syncShiftInBackground` swallows it).
 */
export async function syncShift(
  shiftId: string,
  opts: SyncOptions = {}
): Promise<void> {
  const cfg = opts.config === undefined ? currentApnsConfig() : opts.config;
  if (!cfg) return;
  const repo = opts.repo ?? liveActivityRepository;
  const now = opts.now ?? new Date();

  const [ctx, states] = await Promise.all([
    repo.loadShiftContext(shiftId),
    repo.listStates(shiftId),
  ]);
  const target = computeTarget(ctx, now);
  const hasOpen = states.some(s => !s.ended_at);
  if (target.kind === 'end' && !hasOpen) return;
  if (target.kind === 'live' && !target.startable && !hasOpen) return;

  const recipients = ctx ? recipientsOf(ctx) : [];
  const byUser = new Map(recipients.map(r => [r.userId, r]));
  const stateByKey = new Map(
    states.map(s => [`${s.apns_env}|${s.audience}`, s])
  );
  const propsFor = (audience: string, phase: ShiftActivityPhase) => {
    const r = recipients.find(x => x.audience === audience);
    return ctx && r ? buildProps(ctx, r.viewer, r.locale, phase) : null;
  };
  const save = async (s: ShiftStateRow) => {
    stateByKey.set(`${s.apns_env}|${s.audience}`, s);
    await repo.saveState(s);
  };

  // Per-token (iOS 17) targets, loaded once on first use.
  let perToken: Promise<
    { token: string; device_id: string; env: string; audience: string }[]
  > | null = null;
  const tokensFor = (s: ShiftStateRow) => {
    perToken ??= Promise.all([
      repo.listUpdateTokens(shiftId),
      repo.listStarts(shiftId),
    ]).then(([tokens, starts]) =>
      tokens.flatMap(tok => {
        const start = starts.find(
          st => st.device_id === tok.device_id && st.user_id === tok.user_id
        );
        return start
          ? [
              {
                token: tok.token,
                device_id: tok.device_id,
                env: tok.apns_env,
                audience: start.audience,
              },
            ]
          : [];
      })
    );
    return perToken.then(list =>
      list.filter(x => x.env === s.apns_env && x.audience === s.audience)
    );
  };

  const deliver = async (s: ShiftStateRow, payload: unknown): Promise<void> => {
    const env = s.apns_env as ApnsEnv;
    if (s.channel_id) {
      const res = await apns.broadcast(cfg, env, s.channel_id, payload, {
        nowSec: Math.floor(now.getTime() / 1000),
      });
      if (!res.ok) {
        logger.warn('Live Activity broadcast failed', {
          shiftId,
          status: res.status,
          reason: res.reason,
        });
      }
    }
    for (const tok of await tokensFor(s)) {
      const res = await apns.sendToDevice(cfg, env, tok.token, payload);
      if (res.tokenDead) await repo.deleteUpdateToken(shiftId, tok.device_id);
      else if (!res.ok) {
        logger.warn('Live Activity update failed', {
          shiftId,
          status: res.status,
          reason: res.reason,
        });
      }
    }
  };

  if (target.kind === 'end') {
    for (const s of states.filter(x => !x.ended_at)) {
      const props =
        (target.phase && propsFor(s.audience, target.phase)) ||
        (JSON.parse(s.last_props) as ShiftActivityProps);
      await deliver(
        s,
        apsPayload('end', props, now, { dismissAt: target.dismissAt })
      );
      if (s.channel_id) {
        await apns.deleteChannel(cfg, s.apns_env as ApnsEnv, s.channel_id);
      }
      await save({
        ...s,
        last_phase: props.phase,
        last_props: JSON.stringify(props),
        last_sent_at: now.toISOString(),
        ended_at: now.toISOString(),
      });
    }
    return;
  }

  const phase = target.phase;
  const fresh = new Set<string>();

  if (target.startable && ctx) {
    const [tokens, starts] = await Promise.all([
      repo.listStartTokens(recipients.map(r => r.userId)),
      repo.listStarts(shiftId),
    ]);
    const started = new Set(starts.map(s => `${s.user_id}|${s.device_id}`));
    for (const tok of tokens) {
      const r = byUser.get(tok.user_id);
      const mode = deliveryMode(tok.ios_version);
      if (!r || !mode || started.has(`${tok.user_id}|${tok.device_id}`)) {
        continue;
      }
      const env = tok.apns_env as ApnsEnv;
      const key = `${env}|${r.audience}`;
      let state = stateByKey.get(key);
      if (state?.ended_at) continue;
      const props = buildProps(ctx, r.viewer, r.locale, phase);
      if (!state) {
        state = {
          shift_id: shiftId,
          apns_env: env,
          audience: r.audience,
          channel_id: null,
          last_phase: phase,
          last_props: JSON.stringify(props),
          last_sent_at: now.toISOString(),
          ended_at: null,
          created_at: now.toISOString(),
        };
        fresh.add(key);
      }
      if (mode === 'channel' && !state.channel_id) {
        const channelId = await apns.createChannel(cfg, env);
        if (!channelId) {
          logger.warn('Live Activity channel create failed', { shiftId, env });
          continue;
        }
        state = { ...state, channel_id: channelId };
      }
      // Persist before the push: a channel must never be orphaned.
      await save(state);
      const claimed = await repo.claimStart({
        shift_id: shiftId,
        user_id: tok.user_id,
        device_id: tok.device_id,
        audience: r.audience,
        apns_env: env,
      });
      if (!claimed) continue;
      const res = await apns.sendToDevice(
        cfg,
        env,
        tok.token,
        apsPayload('start', props, now, {
          channelId: mode === 'channel' ? state.channel_id : null,
        })
      );
      if (!res.ok) {
        if (res.tokenDead) await repo.deleteStartToken(tok.token);
        else await repo.releaseStart(shiftId, tok.user_id, tok.device_id);
        logger.warn('Live Activity start failed', {
          shiftId,
          status: res.status,
          reason: res.reason,
        });
      }
    }
  }

  // Update every open audience whose props changed (phase, times, names).
  for (const [key, s] of stateByKey) {
    if (s.ended_at || fresh.has(key)) continue;
    const props = propsFor(s.audience, phase);
    if (!props) continue;
    const json = JSON.stringify(props);
    if (json === s.last_props) continue;
    await deliver(s, apsPayload('update', props, now));
    await save({
      ...s,
      last_phase: phase,
      last_props: json,
      last_sent_at: now.toISOString(),
    });
  }
}

/** Keep the isolate alive for `p` after the response, where the runtime allows. */
function keepAlive(p: Promise<unknown>): void {
  const waitUntil = (cfWorkers as { waitUntil?: (p: Promise<unknown>) => void })
    .waitUntil;
  try {
    if (typeof waitUntil === 'function') waitUntil(p);
  } catch {
    // Outside a request/cron context: the promise still runs, just unguarded.
  }
}

/**
 * Fire-and-forget hook for write paths. Never throws, never awaits, and is a
 * no-op (no DB read) when APNs is not configured or there is no shift.
 */
export function syncShiftInBackground(
  shiftId: string | null | undefined
): void {
  try {
    if (!shiftId || !currentApnsConfig()) return;
    keepAlive(
      syncShift(shiftId).catch(error => {
        logger.error('Live Activity sync failed', {
          shiftId,
          error: error instanceof Error ? error.message : String(error),
        });
      })
    );
  } catch {
    // never let this reach the caller
  }
}
