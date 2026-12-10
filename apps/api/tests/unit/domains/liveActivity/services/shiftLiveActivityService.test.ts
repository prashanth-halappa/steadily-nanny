/**
 * shiftLiveActivityService — the pure pieces (phase, props, payload, delivery
 * mode) directly, and `syncShift` against an in-memory repository with the
 * APNs client module stubbed (no network).
 */
import { beforeAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import type { ShiftActivityProps } from '@steadily-nanny/shared-types/schemas/liveActivity.schema';
import type {
  ShiftContext,
  ShiftStateRow,
  StartRow,
  StartTokenRow,
  UpdateTokenRow,
} from '../../../../../src/domains/liveActivity/repositories/liveActivityRepository';
import type { ApnsResult } from '../../../../../src/domains/liveActivity/utils/apnsClient';

type Svc =
  typeof import('../../../../../src/domains/liveActivity/services/shiftLiveActivityService');
let svc: Svc;

const ok: ApnsResult = { ok: true, status: 200, tokenDead: false };
const apnsMock = {
  sendToDevice: mock(async (..._a: unknown[]): Promise<ApnsResult> => ok),
  broadcast: mock(async (..._a: unknown[]): Promise<ApnsResult> => ok),
  createChannel: mock(
    async (..._a: unknown[]): Promise<string | null> => 'chan-1'
  ),
  deleteChannel: mock(async (..._a: unknown[]) => true),
  loadApnsConfig: () => null,
  providerToken: async () => 'jwt',
};

beforeAll(async () => {
  mock.module(
    '../../../../../src/domains/liveActivity/utils/apnsClient',
    () => apnsMock
  );
  svc = await import(
    '../../../../../src/domains/liveActivity/services/shiftLiveActivityService'
  );
});

const CFG = { keyId: 'k', teamId: 't', privateKey: 'p', bundleId: 'b' };
// 08:00–17:00 New York (UTC-4 in August).
const START = '2026-08-03T12:00:00.000Z';
const END = '2026-08-03T21:00:00.000Z';
const at = (iso: string) => new Date(iso);

function ctx(
  over: Partial<ShiftContext> = {},
  shift: Partial<ShiftContext['shift']> = {}
): ShiftContext {
  return {
    shift: {
      id: 'shift-1',
      household_id: 'h1',
      carer_id: 'carer-1',
      kind: 'recurring',
      status: 'confirmed',
      starts_at: START,
      ends_at: END,
      ...shift,
    },
    household: { name: 'The Parkers', timezone: 'America/New_York' },
    carer: { name: 'Andrea Lopez', locale: 'en' },
    parents: [{ user_id: 'parent-1', locale: 'en' }],
    entries: [],
    ...over,
  };
}

describe('computeTarget', () => {
  it('ends now for no shift, no carer, or a non-live status', () => {
    const now = at('2026-08-03T11:45:00.000Z');
    expect(svc.computeTarget(null, now)).toEqual({
      kind: 'end',
      phase: null,
      dismissAt: now,
    });
    expect(svc.computeTarget(ctx({}, { carer_id: null }), now).kind).toBe(
      'end'
    );
    for (const status of ['cancelled', 'declined', 'pending', 'draft']) {
      expect(svc.computeTarget(ctx({}, { status }), now).kind).toBe('end');
    }
  });

  it('upcoming (not startable) before the lead, upcoming then awaitingClockIn in window', () => {
    expect(svc.computeTarget(ctx(), at('2026-08-03T11:00:00.000Z'))).toEqual({
      kind: 'live',
      phase: 'upcoming',
      startable: false,
    });
    expect(svc.computeTarget(ctx(), at('2026-08-03T11:30:00.000Z'))).toEqual({
      kind: 'live',
      phase: 'upcoming',
      startable: true,
    });
    expect(svc.computeTarget(ctx(), at('2026-08-03T12:01:00.000Z'))).toEqual({
      kind: 'live',
      phase: 'awaitingClockIn',
      startable: true,
    });
  });

  it('ends a never-clocked-in shift 30 min after scheduled end', () => {
    expect(svc.computeTarget(ctx(), at('2026-08-03T21:29:00.000Z')).kind).toBe(
      'live'
    );
    expect(svc.computeTarget(ctx(), at('2026-08-03T21:30:00.000Z')).kind).toBe(
      'end'
    );
  });

  it('onTheClock while running (even early), ended with +15 min dismissal once out', () => {
    const running = ctx({
      entries: [
        {
          clock_in_at: '2026-08-03T11:00:00.000Z',
          clock_out_at: null,
          break_minutes: 0,
          status: 'running',
        },
      ],
    });
    expect(svc.computeTarget(running, at('2026-08-03T11:01:00.000Z'))).toEqual({
      kind: 'live',
      phase: 'onTheClock',
      startable: true,
    });
    const out = ctx({
      entries: [
        {
          clock_in_at: START,
          clock_out_at: '2026-08-03T21:02:00.000Z',
          break_minutes: 0,
          status: 'submitted',
        },
      ],
    });
    expect(svc.computeTarget(out, at('2026-08-03T21:03:00.000Z'))).toEqual({
      kind: 'end',
      phase: 'ended',
      dismissAt: at('2026-08-03T21:17:00.000Z'),
    });
  });
});

describe('buildProps', () => {
  it('nanny: household title, formatted window, phase copy', () => {
    const p = svc.buildProps(ctx(), 'nanny', 'en', 'upcoming');
    expect(p).toEqual({
      shiftId: 'shift-1',
      viewer: 'nanny',
      phase: 'upcoming',
      title: 'The Parkers',
      windowLabel: '8:00 AM – 5:00 PM',
      statusLabel: 'Starts at 8:00 AM',
      compactLabel: '8:00',
      scheduledStartIso: START,
      scheduledEndIso: END,
      clockedInAtIso: null,
      bodyUrl: 'steadilynanny://home',
    });
    expect(
      svc.buildProps(ctx(), 'nanny', 'en', 'awaitingClockIn').statusLabel
    ).toBe('Not clocked in yet');
  });

  it('parent: "<first name>\'s shift", falls back without a name', () => {
    expect(svc.buildProps(ctx(), 'parent', 'en', 'upcoming').title).toBe(
      "Andrea's shift"
    );
    expect(
      svc.buildProps(ctx({ carer: null }), 'parent', 'en', 'upcoming').title
    ).toBe("Today's shift");
  });

  it('onTheClock and ended labels; Spanish copy', () => {
    const c = ctx({
      entries: [
        {
          clock_in_at: '2026-08-03T12:04:00.000Z',
          clock_out_at: '2026-08-03T21:02:00.000Z',
          break_minutes: 30,
          status: 'submitted',
        },
      ],
    });
    const on = svc.buildProps(c, 'nanny', 'en', 'onTheClock');
    expect(on.statusLabel).toBe('Clocked in at 8:04 AM');
    expect(on.compactLabel).toBe('5:00');
    expect(on.clockedInAtIso).toBe('2026-08-03T12:04:00.000Z');
    const ended = svc.buildProps(c, 'nanny', 'en', 'ended');
    expect(ended.statusLabel).toBe('Clocked out at 5:02 PM · 8h 28m');
    expect(ended.compactLabel).toBe('5:02');
    const es = svc.buildProps(c, 'parent', 'es', 'ended');
    expect(es.title).toBe('Turno de Andrea');
    expect(es.statusLabel).toBe('Salida a las 17:02 · 8h 28m');
    expect(
      svc.buildProps(ctx(), 'nanny', 'es', 'awaitingClockIn').statusLabel
    ).toBe('Sin fichar todavía');
  });

  it('no exclamation marks anywhere in the copy', () => {
    for (const locale of ['en', 'es']) {
      for (const phase of [
        'upcoming',
        'awaitingClockIn',
        'onTheClock',
        'ended',
      ] as const) {
        const p = svc.buildProps(ctx(), 'parent', locale, phase);
        expect(`${p.title}${p.statusLabel}`).not.toContain('!');
      }
    }
  });
});

describe('deliveryMode + apsPayload', () => {
  it('channel on 18+, token on 17.2–17.x, nothing below', () => {
    expect(svc.deliveryMode('18.0')).toBe('channel');
    expect(svc.deliveryMode('26.1')).toBe('channel');
    expect(svc.deliveryMode('17.2')).toBe('token');
    expect(svc.deliveryMode('17.6.1')).toBe('token');
    expect(svc.deliveryMode('17.1')).toBeNull();
    expect(svc.deliveryMode('16.7')).toBeNull();
  });

  it('start payload matches the expo-widgets format', () => {
    const props = svc.buildProps(ctx(), 'nanny', 'en', 'upcoming');
    const now = at('2026-08-03T11:30:00.000Z');
    expect(svc.apsPayload('start', props, now, { channelId: 'c9' })).toEqual({
      aps: {
        timestamp: Math.floor(now.getTime() / 1000),
        event: 'start',
        'content-state': {
          name: 'ShiftActivity',
          props: JSON.stringify(props),
        },
        'attributes-type': 'LiveActivityAttributes',
        attributes: { url: 'steadilynanny://home' },
        alert: { title: 'The Parkers', body: 'Starts at 8:00 AM' },
        'input-push-channel': 'c9',
      },
    });
    const legacy = svc.apsPayload('start', props, now).aps;
    expect(legacy['input-push-token']).toBe(1);
    expect(legacy['input-push-channel']).toBeUndefined();
  });

  it('end payload carries dismissal-date; update carries no start-only keys', () => {
    const props = svc.buildProps(ctx(), 'nanny', 'en', 'upcoming');
    const now = at('2026-08-03T11:30:00.000Z');
    const end = svc.apsPayload('end', props, now, {
      dismissAt: at('2026-08-03T11:45:00.000Z'),
    }).aps;
    expect(end['dismissal-date']).toBe(
      Math.floor(Date.parse('2026-08-03T11:45:00.000Z') / 1000)
    );
    const upd = svc.apsPayload('update', props, now).aps;
    expect(Object.keys(upd).sort()).toEqual([
      'content-state',
      'event',
      'timestamp',
    ]);
  });
});

// ── syncShift against an in-memory repository ───────────────────────────────

function fakeRepo(initial: ShiftContext | null) {
  const db = {
    ctx: initial,
    tokens: [] as StartTokenRow[],
    updateTokens: [] as UpdateTokenRow[],
    starts: [] as StartRow[],
    states: [] as ShiftStateRow[],
  };
  const repo = {
    loadShiftContext: mock(async () => db.ctx),
    listStates: mock(async () => db.states.map(s => ({ ...s }))),
    listStartTokens: mock(async (ids: string[]) =>
      db.tokens.filter(t => ids.includes(t.user_id))
    ),
    listStarts: mock(async () => [...db.starts]),
    listUpdateTokens: mock(async () => [...db.updateTokens]),
    claimStart: mock(async (row: Omit<StartRow, 'started_at'>) => {
      if (
        db.starts.some(
          s => s.user_id === row.user_id && s.device_id === row.device_id
        )
      )
        return false;
      db.starts.push({ ...row, started_at: 'x' });
      return true;
    }),
    releaseStart: mock(async (_s: string, u: string, d: string) => {
      db.starts = db.starts.filter(
        s => !(s.user_id === u && s.device_id === d)
      );
    }),
    deleteStartToken: mock(async (token: string) => {
      db.tokens = db.tokens.filter(t => t.token !== token);
    }),
    deleteUpdateToken: mock(async (_s: string, d: string) => {
      db.updateTokens = db.updateTokens.filter(t => t.device_id !== d);
    }),
    saveState: mock(async (row: ShiftStateRow) => {
      db.states = db.states.filter(
        s => !(s.apns_env === row.apns_env && s.audience === row.audience)
      );
      db.states.push({ ...row, ended_at: row.ended_at ?? null });
    }),
  };
  return {
    db,
    repo: repo as unknown as NonNullable<
      import('../../../../../src/domains/liveActivity/services/shiftLiveActivityService').SyncOptions['repo']
    >,
  };
}

function token(
  user_id: string,
  device_id: string,
  ios: string,
  env = 'sandbox'
): StartTokenRow {
  return {
    user_id,
    device_id,
    token: `tok-${device_id}`,
    apns_env: env,
    ios_version: ios,
    created_at: 'x',
    updated_at: 'x',
  };
}

function lastPayload(
  m: typeof apnsMock.sendToDevice | typeof apnsMock.broadcast
) {
  const c = m.mock.calls.at(-1);
  return (c?.[3] as { aps: Record<string, unknown> }).aps;
}

function propsOf(aps: Record<string, unknown>): ShiftActivityProps {
  return JSON.parse((aps['content-state'] as { props: string }).props);
}

beforeEach(() => {
  for (const m of [
    apnsMock.sendToDevice,
    apnsMock.broadcast,
    apnsMock.createChannel,
    apnsMock.deleteChannel,
  ]) {
    m.mockClear();
  }
  apnsMock.sendToDevice.mockImplementation(async () => ok);
  apnsMock.createChannel.mockImplementation(async () => 'chan-1');
});

describe('syncShift', () => {
  const inWindow = at('2026-08-03T11:40:00.000Z');

  it('does nothing at all without APNs config', async () => {
    const { repo } = fakeRepo(ctx());
    await svc.syncShift('shift-1', { config: null, repo, now: inWindow });
    expect(repo.loadShiftContext).not.toHaveBeenCalled();
  });

  it('outside the window with nothing started reads no tokens', async () => {
    const { repo } = fakeRepo(ctx());
    await svc.syncShift('shift-1', {
      config: CFG,
      repo,
      now: at('2026-08-03T10:00:00.000Z'),
    });
    expect(repo.listStartTokens).not.toHaveBeenCalled();
    expect(apnsMock.sendToDevice).not.toHaveBeenCalled();
  });

  it('starts once per device: channel on 18+, input-push-token on 17.x, none below 17.2', async () => {
    const { db, repo } = fakeRepo(ctx());
    db.tokens = [
      token('carer-1', 'n-phone', '18.2'),
      token('parent-1', 'p-phone', '17.4'),
      token('parent-1', 'p-old', '16.7'),
      token('stranger', 's-phone', '18.2'),
    ];
    await svc.syncShift('shift-1', { config: CFG, repo, now: inWindow });

    expect(apnsMock.createChannel).toHaveBeenCalledTimes(1);
    expect(apnsMock.sendToDevice).toHaveBeenCalledTimes(2);
    const [nanny, parent] = apnsMock.sendToDevice.mock.calls;
    expect(nanny?.[2]).toBe('tok-n-phone');
    const nannyAps = (nanny?.[3] as { aps: Record<string, unknown> }).aps;
    expect(nannyAps['input-push-channel']).toBe('chan-1');
    expect(propsOf(nannyAps)).toMatchObject({
      viewer: 'nanny',
      phase: 'upcoming',
    });
    const parentAps = (parent?.[3] as { aps: Record<string, unknown> }).aps;
    expect(parentAps['input-push-token']).toBe(1);
    expect(propsOf(parentAps)).toMatchObject({
      viewer: 'parent',
      title: "Andrea's shift",
    });

    expect(db.starts.map(s => `${s.user_id}:${s.audience}`).sort()).toEqual([
      'carer-1:nanny:en',
      'parent-1:parent:en',
    ]);
    expect(db.states.map(s => [s.audience, s.channel_id])).toEqual([
      ['nanny:en', 'chan-1'],
      ['parent:en', null],
    ]);

    // Re-running changes nothing.
    await svc.syncShift('shift-1', { config: CFG, repo, now: inWindow });
    expect(apnsMock.sendToDevice).toHaveBeenCalledTimes(2);
    expect(apnsMock.broadcast).not.toHaveBeenCalled();
  });

  it('a phase change broadcasts to the channel and per-token updates the 17.x activity', async () => {
    const { db, repo } = fakeRepo(ctx());
    db.tokens = [
      token('carer-1', 'n-phone', '18.2'),
      token('parent-1', 'p-phone', '17.4'),
    ];
    await svc.syncShift('shift-1', { config: CFG, repo, now: inWindow });
    db.updateTokens = [
      {
        shift_id: 'shift-1',
        device_id: 'p-phone',
        user_id: 'parent-1',
        token: 'upd-p',
        apns_env: 'sandbox',
        created_at: 'x',
        updated_at: 'x',
      },
    ];
    apnsMock.sendToDevice.mockClear();

    await svc.syncShift('shift-1', {
      config: CFG,
      repo,
      now: at('2026-08-03T12:05:00.000Z'),
    });
    expect(apnsMock.broadcast).toHaveBeenCalledTimes(1);
    const b = lastPayload(apnsMock.broadcast);
    expect(b.event).toBe('update');
    expect(propsOf(b)).toMatchObject({
      viewer: 'nanny',
      phase: 'awaitingClockIn',
    });
    expect(apnsMock.sendToDevice).toHaveBeenCalledTimes(1);
    expect(apnsMock.sendToDevice.mock.calls[0]?.[2]).toBe('upd-p');
    expect(propsOf(lastPayload(apnsMock.sendToDevice))).toMatchObject({
      viewer: 'parent',
      statusLabel: 'Not clocked in yet',
    });
    expect(db.states.every(s => s.last_phase === 'awaitingClockIn')).toBe(true);
  });

  it('a time edit inside the same phase still updates (props changed)', async () => {
    const { db, repo } = fakeRepo(ctx());
    db.tokens = [token('carer-1', 'n-phone', '18.2')];
    await svc.syncShift('shift-1', { config: CFG, repo, now: inWindow });
    db.ctx = ctx({}, { starts_at: '2026-08-03T12:15:00.000Z' });
    await svc.syncShift('shift-1', { config: CFG, repo, now: inWindow });
    expect(propsOf(lastPayload(apnsMock.broadcast)).statusLabel).toBe(
      'Starts at 8:15 AM'
    );
  });

  it('cancellation ends immediately with the last props and deletes the channel; then idles', async () => {
    const { db, repo } = fakeRepo(ctx());
    db.tokens = [token('carer-1', 'n-phone', '18.2')];
    await svc.syncShift('shift-1', { config: CFG, repo, now: inWindow });
    db.ctx = ctx({}, { status: 'cancelled' });
    await svc.syncShift('shift-1', { config: CFG, repo, now: inWindow });

    const end = lastPayload(apnsMock.broadcast);
    expect(end.event).toBe('end');
    expect(end['dismissal-date']).toBe(Math.floor(inWindow.getTime() / 1000));
    expect(propsOf(end).phase).toBe('upcoming');
    expect(apnsMock.deleteChannel).toHaveBeenCalledWith(
      CFG,
      'sandbox',
      'chan-1'
    );
    expect(db.states[0]?.ended_at).toBe(inWindow.toISOString());

    apnsMock.broadcast.mockClear();
    await svc.syncShift('shift-1', { config: CFG, repo, now: inWindow });
    expect(apnsMock.broadcast).not.toHaveBeenCalled();
    expect(apnsMock.sendToDevice).toHaveBeenCalledTimes(1); // the original start only
  });

  it('clock-out ends with the ended receipt and a 15-minute dismissal', async () => {
    const { db, repo } = fakeRepo(ctx());
    db.tokens = [token('carer-1', 'n-phone', '18.2')];
    await svc.syncShift('shift-1', { config: CFG, repo, now: inWindow });
    db.ctx = ctx({
      entries: [
        {
          clock_in_at: START,
          clock_out_at: '2026-08-03T21:00:00.000Z',
          break_minutes: 0,
          status: 'submitted',
        },
      ],
    });
    await svc.syncShift('shift-1', {
      config: CFG,
      repo,
      now: at('2026-08-03T21:00:05.000Z'),
    });
    const end = lastPayload(apnsMock.broadcast);
    expect(end.event).toBe('end');
    expect(end['dismissal-date']).toBe(
      Math.floor(Date.parse('2026-08-03T21:15:00.000Z') / 1000)
    );
    expect(propsOf(end)).toMatchObject({
      phase: 'ended',
      statusLabel: 'Clocked out at 5:00 PM · 9h',
    });
  });

  it('a deleted shift still ends its open activities from stored props', async () => {
    const { db, repo } = fakeRepo(ctx());
    db.tokens = [token('carer-1', 'n-phone', '18.2')];
    await svc.syncShift('shift-1', { config: CFG, repo, now: inWindow });
    db.ctx = null;
    await svc.syncShift('shift-1', { config: CFG, repo, now: inWindow });
    expect(lastPayload(apnsMock.broadcast).event).toBe('end');
  });

  it('a dead start token is deleted; a transient failure releases the claim for a retry', async () => {
    const { db, repo } = fakeRepo(ctx());
    db.tokens = [
      token('carer-1', 'n-phone', '17.4'),
      token('parent-1', 'p-phone', '17.4'),
    ];
    apnsMock.sendToDevice.mockImplementation(async (...a: unknown[]) =>
      a[2] === 'tok-n-phone'
        ? { ok: false, status: 410, reason: 'Unregistered', tokenDead: true }
        : {
            ok: false,
            status: 500,
            reason: 'InternalServerError',
            tokenDead: false,
          }
    );
    await svc.syncShift('shift-1', { config: CFG, repo, now: inWindow });
    expect(db.tokens.map(t => t.device_id)).toEqual(['p-phone']);
    expect(db.starts.map(s => s.device_id)).toEqual(['n-phone']);
  });

  it('a failed channel create skips that start without claiming it', async () => {
    const { db, repo } = fakeRepo(ctx());
    db.tokens = [token('carer-1', 'n-phone', '18.2')];
    apnsMock.createChannel.mockImplementation(async () => null);
    await svc.syncShift('shift-1', { config: CFG, repo, now: inWindow });
    expect(apnsMock.sendToDevice).not.toHaveBeenCalled();
    expect(db.starts).toEqual([]);
  });
});

describe('syncShiftInBackground', () => {
  it('is a silent no-op without APNs config or shift id', () => {
    expect(svc.syncShiftInBackground(null)).toBeUndefined();
    expect(svc.syncShiftInBackground('shift-1')).toBeUndefined();
  });
});
