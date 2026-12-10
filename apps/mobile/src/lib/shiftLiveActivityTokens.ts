/**
 * @module lib/shiftLiveActivityTokens
 *
 * The app's half of the server-driven shift Live Activity
 * (`src/widgets/ShiftActivity.tsx`). The API starts, updates and ends it over
 * APNs; this module only:
 *
 * 1. constructs both Live Activity factories eagerly at iOS app start — a
 *    push naming a layout whose source was never stored in the App Group
 *    renders an error, and only construction stores it;
 * 2. uploads the device's push-to-start token (iOS 17.2+; the native side
 *    emits it only while a JS listener is attached);
 * 3. uploads each running ShiftActivity's update token (the iOS 17.x
 *    per-token path; harmless on 18+, where the server broadcasts on a
 *    channel), and re-uploads on rotation;
 * 4. tells `useClockIn` whether the server already owns this shift's lock
 *    screen, so the on-device `OnTheClock` activity is not started twice;
 * 5. ends local ShiftActivity instances on sign-out.
 *
 * Everything is fire-and-forget and swallows its own failures via
 * `reportWidgetFailure`, like `lib/liveActivity` — decoration never breaks a
 * clock-in or a launch.
 *
 * ── The shiftId problem ───────────────────────────────────────────────
 * `expo-widgets` exposes no way to READ an activity's props from JS
 * (`LiveActivity` has getId/update/end/getPushToken only), so the app cannot
 * learn which shift a remote-started instance belongs to. It infers it:
 * at clock-in the shift is known; otherwise exactly ONE live instance and
 * exactly ONE cached confirmed shift inside its activity window map to each
 * other. Anything ambiguous is skipped.
 * ponytail: ambiguity (two simultaneous shifts on one device) leaves 17.x
 * devices without update tokens; expose the content-state from expo-widgets
 * (or key tokens by activity id server-side) if that ever matters.
 */

import type {
  ApnsEnv,
  ShiftActivityProps,
} from '@steadily-nanny/shared-types/schemas/liveActivity.schema';
import type { Shift } from '@steadily-nanny/shared-types/schemas/shift.schema';
import {
  type QueryClient,
  useIsFetching,
  useQueryClient,
} from '@tanstack/react-query';
import * as Application from 'expo-application';
import type { LiveActivity } from 'expo-widgets';
import { useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import { liveActivitiesApi } from '@/src/api/endpoints/liveActivities';
import { queryKeys } from '@/src/api/queryKeys';
import { analytics } from '@/src/lib/analytics';
import {
  addPushToStartTokenListenerSafe,
  reportWidgetFailure,
} from '@/src/lib/expoWidgets';
import { getInstallId } from '@/src/lib/userDevice';
import { useAuthStore } from '@/src/store/auth';

type ShiftInstance = LiveActivity<ShiftActivityProps>;

/** Server starts the activity this long before the scheduled start. */
const LEAD_MS = 30 * 60 * 1000;

/** Successful uploads this session, so identical re-sends are dropped. */
const sent = new Set<string>();
/** Rotation listeners, one per activity id. */
const rotationSubs = new Map<string, { remove: () => void }>();
let startTokenSub: { remove: () => void } | null = null;

/**
 * Breadcrumbs for a flow the server can't see: whether iOS ever hands over a
 * push-to-start token, and whether it reached the API. PostHog
 * `live_activity_token` — a handful of events per launch, never the token.
 */
function trace(stage: string, extra?: Record<string, unknown>): void {
  analytics.track('live_activity_token', {
    stage,
    ios_version: String(Platform.Version),
    ...extra,
  });
}

/** Test-only. */
export function resetShiftLiveActivityTokensForTests(): void {
  sent.clear();
  for (const sub of rotationSubs.values()) sub.remove();
  rotationSubs.clear();
  startTokenSub?.remove();
  startTokenSub = null;
}

/** Lazy and iOS-only, like `lib/liveActivity`'s `getFactory`. */
async function getShiftFactory() {
  if (Platform.OS !== 'ios') return null;
  try {
    const { ShiftActivityFactory } = await import(
      '@/src/widgets/ShiftActivity'
    );
    return ShiftActivityFactory ?? null;
  } catch (error) {
    reportWidgetFailure('shiftLa:factory', error);
    return null;
  }
}

async function getShiftInstances(): Promise<ShiftInstance[]> {
  try {
    return (await getShiftFactory())?.getInstances() ?? [];
  } catch (error) {
    reportWidgetFailure('shiftLa:instances', error);
    return [];
  }
}

/**
 * Construct BOTH factories so both layouts are in the App Group: importing
 * a widget module is what constructs its factory.
 */
export async function registerShiftActivityLayouts(): Promise<void> {
  if (Platform.OS !== 'ios') return;
  try {
    await Promise.all([
      import('@/src/widgets/ShiftActivity'),
      import('@/src/widgets/OnTheClock'),
    ]);
  } catch (error) {
    reportWidgetFailure('shiftLa:layouts', error);
  }
}

/**
 * expo-application reads `aps-environment` out of embedded.mobileprovision,
 * which App Store and TestFlight builds do NOT ship — so it reports null on
 * exactly the builds real users run. Only a dev/ad-hoc profile can say
 * 'development'; anything else is production. (A simulator token sent as
 * production is rejected by APNs and the server drops it.)
 */
async function getApnsEnv(): Promise<ApnsEnv> {
  try {
    const env =
      await Application.getIosPushNotificationServiceEnvironmentAsync();
    return env === 'development' ? 'sandbox' : 'production';
  } catch {
    return 'production';
  }
}

async function sendOnce(
  kind: 'start' | 'update',
  key: string,
  send: () => Promise<void>
) {
  if (sent.has(key)) return;
  sent.add(key);
  try {
    await send();
  } catch (error) {
    sent.delete(key); // retry on the next trigger
    trace('upload_failed', {
      kind,
      error: error instanceof Error ? error.message : String(error),
    });
    reportWidgetFailure('shiftLa:upload', error);
    return;
  }
  trace('upload_ok', { kind });
}

export async function uploadStartToken(token: string): Promise<void> {
  const apnsEnv = await getApnsEnv();
  trace('start_token_received', { apns_env: apnsEnv });
  await sendOnce('start', `start:${token}`, async () =>
    liveActivitiesApi.registerStartToken({
      deviceId: await getInstallId(),
      token,
      apnsEnv,
      iosVersion: String(Platform.Version),
    })
  );
}

async function uploadUpdateToken(token: string, shiftId: string) {
  const apnsEnv = await getApnsEnv();
  await sendOnce('update', `update:${shiftId}:${token}`, async () =>
    liveActivitiesApi.registerUpdateToken({
      deviceId: await getInstallId(),
      shiftId,
      token,
      apnsEnv,
    })
  );
}

/** Upload this instance's token now, and again whenever it rotates. */
async function trackInstance(instance: ShiftInstance, shiftId: string) {
  try {
    const id = instance.getId();
    if (!rotationSubs.has(id)) {
      rotationSubs.set(
        id,
        instance.addPushTokenListener(event => {
          void uploadUpdateToken(event.pushToken, shiftId);
        })
      );
    }
    const token = await instance.getPushToken();
    if (token) await uploadUpdateToken(token, shiftId);
  } catch (error) {
    reportWidgetFailure('shiftLa:token', error);
  }
}

/**
 * `useClockIn`'s question: does the server already show this shift on the
 * lock screen? If so the server moves it to `onTheClock` and the on-device
 * `OnTheClock` activity must NOT start. The single live instance is assumed
 * to be this shift's (see the module header) and its token is uploaded under
 * `shiftId`, so the 17.x per-token path can deliver that very update.
 */
export async function claimShiftActivityForClockIn(
  shiftId: string
): Promise<boolean> {
  const instances = await getShiftInstances();
  if (instances.length === 0) return false;
  if (instances.length === 1) {
    const [only] = instances;
    if (only) void trackInstance(only, shiftId);
  }
  return true;
}

/** Confirmed shifts in the cache whose activity window contains `nowMs`. */
export function findLiveShiftIds(
  queryClient: QueryClient,
  nowMs = Date.now()
): string[] {
  const ids = new Set<string>();
  for (const queryKey of [queryKeys.shift.all, queryKeys.me.all]) {
    for (const [, data] of queryClient.getQueriesData({ queryKey })) {
      if (!Array.isArray(data)) continue;
      for (const row of data as Partial<Shift>[]) {
        if (row?.status !== 'confirmed' || !row.id) continue;
        const start = new Date(row.starts_at ?? '').getTime();
        const end = new Date(row.ends_at ?? '').getTime();
        if (nowMs >= start - LEAD_MS && nowMs <= end) ids.add(row.id);
      }
    }
  }
  return [...ids];
}

/** Foreground pass: upload the running instance's token when unambiguous. */
export async function syncUpdateTokens(liveShiftIds: string[]): Promise<void> {
  const instances = await getShiftInstances();
  const [only] = instances;
  const [shiftId] = liveShiftIds;
  if (instances.length !== 1 || liveShiftIds.length !== 1 || !only || !shiftId)
    return;
  await trackInstance(only, shiftId);
}

/**
 * (Re)attach the push-to-start listener. Re-attaching makes the native side
 * re-emit the current token — which is how a device that turned Live
 * Activities on in Settings gets registered; the dedupe drops repeats.
 */
export function attachStartTokenListener(): void {
  if (Platform.OS !== 'ios') return;
  startTokenSub?.remove();
  startTokenSub = addPushToStartTokenListenerSafe(event => {
    void uploadStartToken(event.activityPushToStartToken);
  });
  trace('listener_attached', { attached: startTokenSub !== null });
}

/** Signed out: nothing on this lock screen belongs to anyone any more. */
export async function endShiftActivitiesOnSignOut(): Promise<void> {
  const instances = await getShiftInstances();
  resetShiftLiveActivityTokensForTests();
  await Promise.all(
    instances.map(instance =>
      instance.end('immediate').catch(error => {
        reportWidgetFailure('shiftLa:end', error);
      })
    )
  );
}

/** Headless; mounted once in `AppBootstrap`. */
export function useShiftLiveActivityTokens(): void {
  const userId = useAuthStore(state => state.user?.id ?? null);
  const queryClient = useQueryClient();
  const fetching = useIsFetching();
  const previousUserId = useRef<string | null>(null);

  useEffect(() => {
    if (Platform.OS === 'ios') void registerShiftActivityLayouts();
  }, []);

  useEffect(() => {
    const wasSignedIn = previousUserId.current !== null;
    previousUserId.current = userId;
    if (Platform.OS !== 'ios') return;
    if (!userId) {
      // A transition, not "no user yet": a cold start before the session
      // restores must not end the activities of the user about to appear.
      if (wasSignedIn) void endShiftActivitiesOnSignOut();
      return;
    }
    attachStartTokenListener();
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') return;
      attachStartTokenListener();
      void syncUpdateTokens(findLiveShiftIds(queryClient));
    });
    return () => {
      sub.remove();
      startTokenSub?.remove();
      startTokenSub = null;
    };
  }, [userId, queryClient]);

  // Also once the launch's queries settle: at mount the shift cache is
  // usually still empty, and waiting for the next foreground would miss the
  // launch that matters (the one right after a push-to-start).
  useEffect(() => {
    if (Platform.OS !== 'ios' || !userId || fetching > 0) return;
    void syncUpdateTokens(findLiveShiftIds(queryClient));
  }, [fetching, userId, queryClient]);
}
