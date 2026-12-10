/**
 * @module lib/__tests__/shiftLiveActivityTokens.test
 *
 * The app's half of the server-driven shift Live Activity: which token goes
 * up under which shift, when the clock-in yields to the server's activity,
 * and that nothing is sent twice.
 */
import { beforeAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { QueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/src/api/queryKeys';

const SHIFT_ID = 'shift-1';
const NOW = Date.parse('2026-08-06T07:45:00.000Z');

function instanceFixture(id: string, token: string | null) {
  return {
    getId: () => id,
    getPushToken: mock(() => Promise.resolve(token)),
    addPushTokenListener: mock(
      (_listener: (event: { pushToken: string }) => void) => ({
        remove: mock(),
      })
    ),
    end: mock((_policy?: unknown) => Promise.resolve()),
  };
}

let instances: ReturnType<typeof instanceFixture>[] = [];
const registerStartToken = mock((_body: unknown) => Promise.resolve());
const registerUpdateToken = mock((_body: unknown) => Promise.resolve());
const apnsEnvMock = mock(() => Promise.resolve<string | null>('development'));

mock.module('@/src/widgets/ShiftActivity', () => ({
  ShiftActivityFactory: { getInstances: () => instances },
}));
mock.module('@/src/api/endpoints/liveActivities', () => ({
  liveActivitiesApi: { registerStartToken, registerUpdateToken },
}));
mock.module('expo-application', () => ({
  getIosPushNotificationServiceEnvironmentAsync: apnsEnvMock,
}));
const track = mock((_event: string, _props?: Record<string, unknown>) => {});
mock.module('@/src/lib/analytics', () => ({ analytics: { track } }));
mock.module('@/src/lib/userDevice', () => ({
  getInstallId: () => Promise.resolve('device-1'),
}));

let lib: typeof import('../shiftLiveActivityTokens');

beforeAll(async () => {
  lib = await import('../shiftLiveActivityTokens');
});

beforeEach(() => {
  lib.resetShiftLiveActivityTokensForTests();
  instances = [];
  registerStartToken.mockClear();
  registerUpdateToken.mockClear();
  track.mockClear();
  apnsEnvMock.mockImplementation(() => Promise.resolve('development'));
});

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('claimShiftActivityForClockIn', () => {
  it('is false with no server activity on the device', async () => {
    expect(await lib.claimShiftActivityForClockIn(SHIFT_ID)).toBe(false);
  });

  it("claims the single live activity and uploads its token under the clock-in's shift", async () => {
    instances = [instanceFixture('a1', 'tok-1')];
    expect(await lib.claimShiftActivityForClockIn(SHIFT_ID)).toBe(true);
    await flush();
    expect(registerUpdateToken).toHaveBeenCalledWith({
      deviceId: 'device-1',
      shiftId: SHIFT_ID,
      token: 'tok-1',
      apnsEnv: 'sandbox',
    });
  });

  it('still yields with several live activities, but uploads nothing it cannot attribute', async () => {
    instances = [
      instanceFixture('a1', 'tok-1'),
      instanceFixture('a2', 'tok-2'),
    ];
    expect(await lib.claimShiftActivityForClockIn(SHIFT_ID)).toBe(true);
    await flush();
    expect(registerUpdateToken).not.toHaveBeenCalled();
  });
});

describe('syncUpdateTokens', () => {
  it('uploads once for one instance and one live shift, and drops identical re-sends', async () => {
    instances = [instanceFixture('a1', 'tok-1')];
    await lib.syncUpdateTokens([SHIFT_ID]);
    await lib.syncUpdateTokens([SHIFT_ID]);
    expect(registerUpdateToken).toHaveBeenCalledTimes(1);
  });

  it('skips when the shift is ambiguous', async () => {
    instances = [instanceFixture('a1', 'tok-1')];
    await lib.syncUpdateTokens(['s1', 's2']);
    expect(registerUpdateToken).not.toHaveBeenCalled();
  });

  it('re-uploads under the same shift when the token rotates', async () => {
    const only = instanceFixture('a1', 'tok-1');
    instances = [only];
    await lib.syncUpdateTokens([SHIFT_ID]);
    const listener = only.addPushTokenListener.mock.calls[0]?.[0];
    listener?.({ pushToken: 'tok-2' });
    await flush();
    expect(registerUpdateToken).toHaveBeenLastCalledWith(
      expect.objectContaining({ shiftId: SHIFT_ID, token: 'tok-2' })
    );
  });

  it('retries after a failed upload', async () => {
    instances = [instanceFixture('a1', 'tok-1')];
    registerUpdateToken.mockImplementationOnce(() =>
      Promise.reject(new Error('offline'))
    );
    await lib.syncUpdateTokens([SHIFT_ID]);
    await lib.syncUpdateTokens([SHIFT_ID]);
    expect(registerUpdateToken).toHaveBeenCalledTimes(2);
  });
});

describe('uploadStartToken', () => {
  it('maps the production APNs environment and sends the iOS version', async () => {
    apnsEnvMock.mockImplementation(() => Promise.resolve('production'));
    await lib.uploadStartToken('start-1');
    expect(registerStartToken).toHaveBeenCalledWith(
      expect.objectContaining({
        deviceId: 'device-1',
        token: 'start-1',
        apnsEnv: 'production',
        iosVersion: expect.any(String),
      })
    );
  });

  // TestFlight / App Store builds carry no embedded.mobileprovision, so
  // expo-application reports null there — and those builds ARE production.
  it('treats an unreported APNs environment as production (store/TestFlight)', async () => {
    apnsEnvMock.mockImplementation(() => Promise.resolve(null));
    await lib.uploadStartToken('start-1');
    expect(registerStartToken).toHaveBeenCalledWith(
      expect.objectContaining({ token: 'start-1', apnsEnv: 'production' })
    );
  });

  it('treats a failed APNs environment lookup as production', async () => {
    apnsEnvMock.mockImplementation(() =>
      Promise.reject(new Error('no profile'))
    );
    await lib.uploadStartToken('start-1');
    expect(registerStartToken).toHaveBeenCalledWith(
      expect.objectContaining({ apnsEnv: 'production' })
    );
  });
});

describe('live_activity_token breadcrumbs', () => {
  it('records receipt and a failed upload with its error, never the token', async () => {
    registerStartToken.mockImplementationOnce(() =>
      Promise.reject(new Error('Request failed with status code 400'))
    );
    await lib.uploadStartToken('secret-token');
    const stages = track.mock.calls.map(([, props]) => props?.stage);
    expect(stages).toEqual(['start_token_received', 'upload_failed']);
    expect(track.mock.calls[1]?.[1]).toMatchObject({
      kind: 'start',
      error: 'Request failed with status code 400',
    });
    expect(JSON.stringify(track.mock.calls)).not.toContain('secret-token');
  });

  it('records a successful upload', async () => {
    await lib.uploadStartToken('start-2');
    expect(track.mock.calls.map(([, props]) => props?.stage)).toEqual([
      'start_token_received',
      'upload_ok',
    ]);
  });
});

describe('findLiveShiftIds', () => {
  it('keeps confirmed shifts from 30 min before start to the end', () => {
    const client = new QueryClient();
    client.setQueryData(queryKeys.me.shifts('from', 'to'), [
      {
        id: 'soon',
        status: 'confirmed',
        starts_at: '2026-08-06T08:10:00.000Z',
        ends_at: '2026-08-06T16:00:00.000Z',
      },
      {
        id: 'later',
        status: 'confirmed',
        starts_at: '2026-08-06T09:00:00.000Z',
        ends_at: '2026-08-06T16:00:00.000Z',
      },
      {
        id: 'pending',
        status: 'pending',
        starts_at: '2026-08-06T07:00:00.000Z',
        ends_at: '2026-08-06T16:00:00.000Z',
      },
    ]);
    expect(lib.findLiveShiftIds(client, NOW)).toEqual(['soon']);
  });
});

describe('endShiftActivitiesOnSignOut', () => {
  it('ends every local shift activity at once', async () => {
    const a = instanceFixture('a1', null);
    const b = instanceFixture('a2', null);
    instances = [a, b];
    await lib.endShiftActivitiesOnSignOut();
    expect(a.end).toHaveBeenCalledWith('immediate');
    expect(b.end).toHaveBeenCalledWith('immediate');
  });
});
