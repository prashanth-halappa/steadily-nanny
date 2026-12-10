/**
 * liveActivityRepository against a real Miniflare D1: token upserts (one start
 * token per device across users), the access lookup behind update-token, the
 * shift context (parents only, voided entries out), the once-only start claim,
 * state upsert, and the sweep's candidate query.
 */
import { afterAll, beforeAll, describe, expect, it, mock } from 'bun:test';
import { eq } from 'drizzle-orm';
import {
  householdMembers,
  liveActivityShiftStates,
  liveActivityStarts,
  liveActivityStartTokens,
  liveActivityUpdateTokens,
  timeEntries,
  userProfiles,
} from '../../../../../src/db/schema';
import { createTestDb, type TestDb } from '../../../../helpers/testDb';
import {
  clearShifts,
  insertShift,
  seedHousehold,
  seedUser,
} from '../../shift/repositories/seed';

type Repo =
  typeof import('../../../../../src/domains/liveActivity/repositories/liveActivityRepository').liveActivityRepository;
let t: TestDb;
let repo: Repo;

beforeAll(async () => {
  t = await createTestDb();
  mock.module('../../../../../src/db/client', () => ({ db: t.db }));
  repo = (
    await import(
      '../../../../../src/domains/liveActivity/repositories/liveActivityRepository'
    )
  ).liveActivityRepository;
  await seedHousehold(t, 'h1');
  for (const id of ['owner-1', 'parent-2', 'carer-1', 'removed-1', 'other-1']) {
    await seedUser(t, id);
  }
  await t.db.insert(householdMembers).values([
    { household_id: 'h1', user_id: 'owner-1', role: 'owner' },
    { household_id: 'h1', user_id: 'parent-2', role: 'parent' },
    { household_id: 'h1', user_id: 'carer-1', role: 'nanny' },
    {
      household_id: 'h1',
      user_id: 'removed-1',
      role: 'parent',
      status: 'removed',
    },
  ]);
  await t.db
    .update(userProfiles)
    .set({ name: 'Andrea Lopez', preferred_locale: 'es' })
    .where(eq(userProfiles.user_id, 'carer-1'));
});
afterAll(() => t.dispose());

describe('start tokens', () => {
  it('upserts per (user, device) and moves a device off any other user', async () => {
    await repo.upsertStartToken('owner-1', {
      deviceId: 'dev-1',
      token: 'tok-a',
      apnsEnv: 'sandbox',
      iosVersion: '17.4',
    });
    await repo.upsertStartToken('owner-1', {
      deviceId: 'dev-1',
      token: 'tok-b',
      apnsEnv: 'production',
      iosVersion: '18.1',
    });
    let rows = await t.db.select().from(liveActivityStartTokens);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      user_id: 'owner-1',
      token: 'tok-b',
      apns_env: 'production',
      ios_version: '18.1',
    });

    // Same physical device now signed in as someone else.
    await repo.upsertUpdateToken('owner-1', {
      shiftId: 'any-shift',
      deviceId: 'dev-1',
      token: 'upd-old',
      apnsEnv: 'production',
    });
    await repo.upsertStartToken('parent-2', {
      deviceId: 'dev-1',
      token: 'tok-c',
      apnsEnv: 'production',
      iosVersion: '18.1',
    });
    rows = await t.db.select().from(liveActivityStartTokens);
    expect(rows.map(r => r.user_id)).toEqual(['parent-2']);
    expect(await t.db.select().from(liveActivityUpdateTokens)).toEqual([]);

    expect(
      (await repo.listStartTokens(['parent-2', 'owner-1'])).map(r => r.token)
    ).toEqual(['tok-c']);
    await repo.deleteStartToken('tok-c');
    expect(await repo.listStartTokens(['parent-2'])).toEqual([]);
  });
});

describe('update tokens + access', () => {
  it('upserts per (shift, device) and deletes by (shift, device)', async () => {
    await clearShifts(t);
    const s = await insertShift(t);
    const base = {
      shiftId: s.id,
      deviceId: 'dev-9',
      apnsEnv: 'sandbox',
    } as const;
    await repo.upsertUpdateToken('carer-1', { ...base, token: 'u1' });
    await repo.upsertUpdateToken('carer-1', { ...base, token: 'u2' });
    expect((await repo.listUpdateTokens(s.id)).map(r => r.token)).toEqual([
      'u2',
    ]);
    await repo.deleteUpdateToken(s.id, 'dev-9');
    expect(await t.db.select().from(liveActivityUpdateTokens)).toEqual([]);
  });

  it('findShiftAccess returns carer and ACTIVE role only', async () => {
    await clearShifts(t);
    const s = await insertShift(t);
    expect(await repo.findShiftAccess(s.id, 'owner-1')).toEqual({
      carer_id: 'carer-1',
      role: 'owner',
    });
    expect(await repo.findShiftAccess(s.id, 'removed-1')).toEqual({
      carer_id: 'carer-1',
      role: null,
    });
    expect(await repo.findShiftAccess(s.id, 'other-1')).toEqual({
      carer_id: 'carer-1',
      role: null,
    });
    expect(await repo.findShiftAccess('nope', 'owner-1')).toBeNull();
  });
});

describe('loadShiftContext', () => {
  it('returns shift, household, carer, active parents and non-voided worked entries', async () => {
    await clearShifts(t);
    const s = await insertShift(t);
    await t.db.insert(timeEntries).values([
      {
        household_id: 'h1',
        carer_id: 'carer-1',
        shift_id: s.id,
        clock_in_at: '2026-08-03T09:02:00.000Z',
        status: 'running',
        local_date: '2026-08-03',
        timezone: 'Europe/London',
        carer_display_name: 'Andrea',
      },
    ]);
    const ctx = await repo.loadShiftContext(s.id);
    expect(ctx?.shift).toMatchObject({
      id: s.id,
      carer_id: 'carer-1',
      status: 'confirmed',
    });
    expect(ctx?.household).toEqual({ name: 'h1', timezone: 'Europe/London' });
    expect(ctx?.carer).toEqual({ name: 'Andrea Lopez', locale: 'es' });
    expect(ctx?.parents.map(p => p.user_id).sort()).toEqual([
      'owner-1',
      'parent-2',
    ]);
    expect(ctx?.entries).toEqual([
      {
        clock_in_at: '2026-08-03T09:02:00.000Z',
        clock_out_at: null,
        break_minutes: 0,
        status: 'running',
      },
    ]);
    expect(await repo.loadShiftContext('missing')).toBeNull();
  });
});

describe('start ledger', () => {
  it('claims once per (shift, user, device) and can be released', async () => {
    const row = {
      shift_id: 's-1',
      user_id: 'owner-1',
      device_id: 'dev-1',
      audience: 'parent:en',
      apns_env: 'sandbox',
    } as const;
    expect(await repo.claimStart(row)).toBe(true);
    expect(await repo.claimStart(row)).toBe(false);
    expect(await repo.listStarts('s-1')).toHaveLength(1);
    await repo.releaseStart('s-1', 'owner-1', 'dev-1');
    expect(await t.db.select().from(liveActivityStarts)).toEqual([]);
  });
});

describe('states + candidates', () => {
  it('saveState upserts on (shift, env, audience)', async () => {
    const base = {
      shift_id: 's-2',
      apns_env: 'production',
      audience: 'nanny:en',
      channel_id: 'c1',
      last_phase: 'upcoming',
      last_props: '{}',
      last_sent_at: '2026-08-03T08:30:00.000Z',
    };
    await repo.saveState(base);
    await repo.saveState({ ...base, last_phase: 'onTheClock' });
    const rows = await repo.listStates('s-2');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ last_phase: 'onTheClock', ended_at: null });
  });

  it('lists confirmed in-window shifts plus shifts with open states', async () => {
    await clearShifts(t);
    await t.db.delete(liveActivityShiftStates);
    const now = new Date('2026-08-03T08:40:00.000Z');
    const soon = await insertShift(t); // 09:00 start, 20 min away
    await insertShift(t, {
      starts_at: '2026-08-03T18:00:00.000Z',
      ends_at: '2026-08-03T20:00:00.000Z',
    }); // later today
    await insertShift(t, {
      starts_at: '2026-08-03T08:00:00.000Z',
      ends_at: '2026-08-03T08:30:00.000Z',
      carer_id: null,
      kind: 'extra',
      status: 'confirmed',
    }); // no carer
    const pending = await insertShift(t, {
      starts_at: '2026-08-03T08:50:00.000Z',
      ends_at: '2026-08-03T08:55:00.000Z',
      kind: 'extra',
      status: 'pending',
    });
    await repo.saveState({
      shift_id: 'gone-shift',
      apns_env: 'sandbox',
      audience: 'nanny:en',
      channel_id: null,
      last_phase: 'upcoming',
      last_props: '{}',
      last_sent_at: now.toISOString(),
    });
    await repo.saveState({
      shift_id: pending.id,
      apns_env: 'sandbox',
      audience: 'nanny:en',
      channel_id: null,
      last_phase: 'upcoming',
      last_props: '{}',
      last_sent_at: now.toISOString(),
      ended_at: now.toISOString(),
    });
    const ids = await repo.listCandidateShiftIds(now);
    expect(ids.sort()).toEqual([soon.id, 'gone-shift'].sort());
  });
});
