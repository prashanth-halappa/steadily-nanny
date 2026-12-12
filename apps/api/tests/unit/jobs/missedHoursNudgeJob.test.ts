/**
 * Missed-hours nudge: one push to the nanny per shift that ended with no hours.
 * Every row is real D1 (createTestDb); only the claim ledger, the push service
 * and the clock are injected, same shape as `noShowJob.test.ts`.
 */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import {
  carerTimeOff,
  householdMembers,
  households,
  shiftChangeRequests,
  shifts,
  timeEntries,
  timesheets,
  user,
  userProfiles,
} from '../../../src/db/schema';
import type { PushPayload } from '../../../src/domains/notification/types';
import type {
  ReminderLogClaim,
  ReminderPushService,
} from '../../../src/jobs/reminderJob';
import { createTestDb } from '../../helpers/testDb';

const t = await createTestDb();
mock.module('../../../src/db/client', () => ({ db: t.db }));
const { buildMissedHoursKey, runMissedHoursNudgeJob } = await import(
  '../../../src/jobs/missedHoursNudgeJob'
);
afterAll(() => t.dispose());

const CARER = 'carer-1';
const OTHER_CARER = 'carer-2';
const HH = 'house-1';
const OTHER_HH = 'house-2';
const SHIFT = 'shift-1';
// Thu 2026-08-06, 09:00-13:00 Europe/London (BST) = 08:00Z-12:00Z.
const STARTS = '2026-08-06T08:00:00.000Z';
const ENDS = '2026-08-06T12:00:00.000Z';
const endsMs = Date.parse(ENDS);
const min = (n: number) => n * 60_000;
const at = (offsetMs: number) => new Date(endsMs + offsetMs);

async function reset() {
  for (const table of [
    'shift_change_requests',
    'time_entries',
    'timesheets',
    'carer_time_off',
    'shifts',
    'household_members',
    'households',
    'user_profiles',
    'user',
  ]) {
    await t.d1.prepare(`DELETE FROM ${table}`).run();
  }
}

async function seedBase(
  opts: { weekStartsOn?: number; locale?: string | null; role?: string } = {}
) {
  for (const id of [CARER, OTHER_CARER]) {
    await t.db
      .insert(user)
      .values({ id, name: id, email: `${id}@example.com` });
    await t.db.insert(userProfiles).values({
      user_id: id,
      preferred_locale: id === CARER ? (opts.locale ?? null) : null,
    });
  }
  for (const id of [HH, OTHER_HH]) {
    await t.db.insert(households).values({
      id,
      name: id,
      timezone: 'Europe/London',
      week_starts_on: opts.weekStartsOn ?? 1,
    });
  }
  await t.db.insert(householdMembers).values({
    household_id: HH,
    user_id: CARER,
    role: opts.role ?? 'nanny',
    status: 'active',
  });
}

async function seedShift(
  o: {
    id?: string;
    status?: string;
    startsAt?: string;
    endsAt?: string;
    localDate?: string;
    carer?: string | null;
  } = {}
) {
  await t.db.insert(shifts).values({
    id: o.id ?? SHIFT,
    household_id: HH,
    carer_id: o.carer === undefined ? CARER : o.carer,
    starts_at: o.startsAt ?? STARTS,
    ends_at: o.endsAt ?? ENDS,
    timezone: 'Europe/London',
    local_date: o.localDate ?? '2026-08-06',
    kind: 'recurring',
    status: o.status ?? 'confirmed',
  });
}

async function seedEntry(o: {
  kind?: string;
  status?: string;
  carer?: string;
  household?: string;
  localDate?: string;
  shiftId?: string | null;
}) {
  await t.db.insert(timeEntries).values({
    household_id: o.household ?? HH,
    carer_id: o.carer ?? CARER,
    shift_id: o.shiftId ?? null,
    kind: o.kind ?? 'worked',
    status: o.status ?? 'submitted',
    local_date: o.localDate ?? '2026-08-06',
    timezone: 'Europe/London',
    carer_display_name: 'Sarah',
  });
}

function statefulLog() {
  const claims = new Set<string>();
  const k = (u: string, r: string) => `${u}::${r}`;
  const log: ReminderLogClaim = {
    claim: mock(async (u: string, r: string) => {
      if (claims.has(k(u, r))) return false;
      claims.add(k(u, r));
      return true;
    }),
    release: mock(async (u: string, r: string) => {
      claims.delete(k(u, r));
    }),
    confirm: mock(async () => {}),
    sweepStaleClaims: mock(async () => {}),
  };
  return { log, claims };
}

function pushSvc(
  opts: { deliverable?: () => boolean; sentCount?: number } = {}
) {
  const sent: Array<{ userId: string; payload: PushPayload }> = [];
  const push: ReminderPushService = {
    canDeliver: mock(async () => opts.deliverable?.() ?? true),
    notifyUser: mock(async (userId, payload) => {
      sent.push({ userId, payload });
      return { sent: opts.sentCount ?? 1 };
    }),
    notifyHouseholdParents: mock(async () => {}),
  };
  return { push, sent };
}

async function run(now: Date, deps = { ...statefulLog(), ...pushSvc() }) {
  const result = await runMissedHoursNudgeJob(undefined, deps.log, deps.push, {
    now: () => now,
  });
  return { result, ...deps };
}

beforeEach(async () => {
  await reset();
});

describe('runMissedHoursNudgeJob — the happy path', () => {
  it('sends one push to the carer 45 min after a confirmed shift with no entry', async () => {
    await seedBase();
    await seedShift();
    const { result, sent } = await run(at(min(45)));

    expect(result.nudge.sent).toBe(1);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.userId).toBe(CARER);
    expect(sent[0]?.payload.title).toBe('Shift not logged yet');
    expect(sent[0]?.payload.body).toBe(
      "Thursday's 9:00 AM – 1:00 PM shift isn't logged yet. Add the hours whenever you're ready."
    );
    expect(sent[0]?.payload.data).toEqual({
      type: 'missed_hours_reminder',
      householdId: HH,
      shiftId: SHIFT,
      localDate: '2026-08-06',
      weekStart: '2026-08-03',
    });
  });

  it('computes weekStart for a Sunday-start household', async () => {
    await seedBase({ weekStartsOn: 0 });
    await seedShift();
    const { sent } = await run(at(min(60)));
    expect(sent[0]?.payload.data?.weekStart).toBe('2026-08-02');
  });

  it('also nudges a completed shift (partial entry on another date does not cover)', async () => {
    await seedBase();
    await seedShift({ status: 'completed' });
    await seedEntry({ localDate: '2026-08-05' });
    const { sent } = await run(at(min(60)));
    expect(sent).toHaveLength(1);
  });

  it('sends Spanish copy to an es carer, English for an invalid locale', async () => {
    await seedBase({ locale: 'es' });
    await seedShift();
    const es = await run(at(min(60)));
    expect(es.sent[0]?.payload.title).toBe('Turno sin registrar');

    await reset();
    await seedBase({ locale: 'xx-not-a-locale' });
    await seedShift();
    const en = await run(at(min(60)));
    expect(en.sent[0]?.payload.title).toBe('Shift not logged yet');
  });

  it('still nudges a shift whose cancel request was declined (MASTER R8)', async () => {
    await seedBase();
    await seedShift();
    await t.db.insert(shiftChangeRequests).values({
      shift_id: SHIFT,
      household_id: HH,
      kind: 'cancel',
      status: 'declined',
      responded_at: at(-min(30)).toISOString(),
    } as typeof shiftChangeRequests.$inferInsert);
    const { sent } = await run(at(min(60)));
    expect(sent).toHaveLength(1);
  });
});

describe('runMissedHoursNudgeJob — timing', () => {
  it('does not send at +44 min, sends at +45', async () => {
    await seedBase();
    await seedShift();
    expect((await run(at(min(44)))).sent).toHaveLength(0);
    expect((await run(at(min(45)))).sent).toHaveLength(1);
  });

  it('does not send after ends_at + 36 h', async () => {
    await seedBase();
    // 23:00Z-00:00 local... ends 23:00Z, so +36h is 11:00Z (12:00 local): inside the hours floor.
    const ends = Date.parse('2026-08-06T23:00:00.000Z');
    await seedShift({
      startsAt: '2026-08-06T22:00:00.000Z',
      endsAt: new Date(ends).toISOString(),
    });
    expect((await run(new Date(ends + min(36 * 60 + 1)))).sent).toHaveLength(0);
    expect((await run(new Date(ends + min(36 * 60 - 1)))).sent).toHaveLength(1);
  });

  it('holds outside household-local 08:00-21:00 and sends at the first 08:00 tick', async () => {
    await seedBase();
    // 19:00-23:00 London = 18:00Z-22:00Z.
    await seedShift({
      startsAt: '2026-08-06T18:00:00.000Z',
      endsAt: '2026-08-06T22:00:00.000Z',
    });
    const night = new Date('2026-08-06T22:50:00.000Z'); // 23:50 local
    expect((await run(night)).sent).toHaveLength(0);
    const justBefore = new Date('2026-08-07T06:59:00.000Z'); // 07:59 local
    expect((await run(justBefore)).sent).toHaveLength(0);
    const morning = new Date('2026-08-07T07:00:00.000Z'); // 08:00 local
    expect((await run(morning)).sent).toHaveLength(1);
  });
});

describe('runMissedHoursNudgeJob — fire once', () => {
  it('claims missed_hours:<shiftId> and a second run sends nothing', async () => {
    await seedBase();
    await seedShift();
    const deps = { ...statefulLog(), ...pushSvc() };
    await run(at(min(60)), deps);
    expect(deps.claims.has(`${CARER}::${buildMissedHoursKey(SHIFT)}`)).toBe(
      true
    );
    expect(buildMissedHoursKey(SHIFT)).toBe(`missed_hours:${SHIFT}`);
    await run(at(min(120)), deps);
    expect(deps.sent).toHaveLength(1);
  });

  it('does not claim when canDeliver is false, and retries later', async () => {
    await seedBase();
    await seedShift();
    let ok = false;
    const deps = { ...statefulLog(), ...pushSvc({ deliverable: () => ok }) };
    await run(at(min(60)), deps);
    expect(deps.log.claim).not.toHaveBeenCalled();
    ok = true;
    await run(at(min(120)), deps);
    expect(deps.sent).toHaveLength(1);
  });

  it('releases the claim when nothing was delivered', async () => {
    await seedBase();
    await seedShift();
    const deps = { ...statefulLog(), ...pushSvc({ sentCount: 0 }) };
    await run(at(min(60)), deps);
    expect(deps.log.release).toHaveBeenCalledTimes(1);
    expect(deps.claims.size).toBe(0);
  });
});

describe('runMissedHoursNudgeJob — shifts that are not nudged', () => {
  for (const status of ['cancelled', 'declined', 'draft', 'pending']) {
    it(`skips a ${status} shift`, async () => {
      await seedBase();
      await seedShift({ status });
      expect((await run(at(min(60)))).sent).toHaveLength(0);
    });
  }

  it('skips a shift with no carer', async () => {
    await seedBase();
    await seedShift({ carer: null });
    expect((await run(at(min(60)))).sent).toHaveLength(0);
  });

  for (const kind of ['worked', 'cancellation_paid', 'manual_adjustment']) {
    it(`skips when a ${kind} entry exists on that local date`, async () => {
      await seedBase();
      await seedShift();
      await seedEntry({ kind });
      expect((await run(at(min(60)))).sent).toHaveLength(0);
    });
  }

  it('does NOT skip when the only entry is voided', async () => {
    await seedBase();
    await seedShift();
    await seedEntry({ status: 'voided' });
    expect((await run(at(min(60)))).sent).toHaveLength(1);
  });

  it("does NOT treat another household's or another carer's entry as covering", async () => {
    await seedBase();
    await seedShift();
    await seedEntry({ household: OTHER_HH });
    await seedEntry({ carer: OTHER_CARER });
    expect((await run(at(min(60)))).sent).toHaveLength(1);
  });

  it('skips under confirmed time off, not under requested or cancelled', async () => {
    await seedBase();
    await seedShift();
    for (const status of ['requested', 'cancelled']) {
      await t.db.insert(carerTimeOff).values({
        user_id: CARER,
        starts_at: '2026-08-06T00:00:00.000Z',
        ends_at: '2026-08-07T00:00:00.000Z',
        status,
      });
    }
    expect((await run(at(min(60)))).sent).toHaveLength(1);

    await reset();
    await seedBase();
    await seedShift();
    await t.db.insert(carerTimeOff).values({
      user_id: CARER,
      starts_at: '2026-08-06T00:00:00.000Z',
      ends_at: '2026-08-07T00:00:00.000Z',
      status: 'confirmed',
    });
    expect((await run(at(min(60)))).sent).toHaveLength(0);
  });

  it('skips a past member and a helper, not an active nanny', async () => {
    await seedBase();
    await seedShift();
    await t.d1.prepare("UPDATE household_members SET status = 'removed'").run();
    expect((await run(at(min(60)))).sent).toHaveLength(0);

    await reset();
    await seedBase({ role: 'helper' });
    await seedShift();
    expect((await run(at(min(60)))).sent).toHaveLength(0);
  });

  it("skips when that week's timesheet is approved, nudges when submitted or queried", async () => {
    await seedBase();
    await seedShift();
    const ts = (status: string) => ({
      household_id: HH,
      carer_id: CARER,
      week_start: '2026-08-03',
      status,
      carer_display_name: 'Sarah',
    });
    await t.db.insert(timesheets).values(ts('submitted'));
    expect((await run(at(min(60)))).sent).toHaveLength(1);
    await t.d1.prepare("UPDATE timesheets SET status = 'queried'").run();
    expect((await run(at(min(60)))).sent).toHaveLength(1);

    await reset();
    await seedBase();
    await seedShift();
    await t.db.insert(timesheets).values({
      ...ts('approved'),
      gross_minor: 0,
      currency: 'USD',
      earnings: {},
      earnings_computed_at: '2026-08-06T00:00:00.000Z',
    });
    expect((await run(at(min(60)))).sent).toHaveLength(0);
  });

  it('picks the earliest start by instant, not text, for the time-off bound', async () => {
    await seedBase();
    // A is the earlier instant (08:00Z) but spelled so it sorts after B as text.
    await seedShift({
      id: 'shift-a',
      startsAt: '2026-08-06T10:00:00+02:00',
      endsAt: '2026-08-06T11:00:00+02:00',
    });
    await seedShift({
      id: 'shift-b',
      startsAt: '2026-08-06T09:30:00.000Z',
      endsAt: '2026-08-06T10:30:00.000Z',
    });
    await t.db.insert(carerTimeOff).values({
      user_id: CARER,
      starts_at: '2026-08-06T07:00:00.000Z',
      ends_at: '2026-08-06T08:45:00.000Z',
      status: 'confirmed',
    });
    const { sent } = await run(new Date('2026-08-06T12:00:00.000Z'));
    expect(sent.map(x => x.payload.data?.shiftId)).toEqual(['shift-b']);
  });

  it('compares instants, not text: a +00:00 spelling inside the window is found', async () => {
    await seedBase();
    await seedShift({
      startsAt: '2026-08-06T08:00:00+00:00',
      endsAt: '2026-08-06T12:00:00+00:00',
    });
    expect((await run(at(min(60)))).sent).toHaveLength(1);
  });
});

describe('runMissedHoursNudgeJob — robustness', () => {
  it('counts a failing send as an error and still handles the other shifts', async () => {
    await seedBase();
    await seedShift({ id: 'shift-a' });
    await seedShift({
      id: 'shift-b',
      startsAt: '2026-08-06T13:00:00.000Z',
      endsAt: '2026-08-06T14:00:00.000Z',
    });
    const { log } = statefulLog();
    const { push, sent } = pushSvc();
    let first = true;
    (push.notifyUser as ReturnType<typeof mock>).mockImplementation(
      async (userId: string, payload: PushPayload) => {
        if (first) {
          first = false;
          throw new Error('boom');
        }
        sent.push({ userId, payload });
        return { sent: 1 };
      }
    );
    const result = await runMissedHoursNudgeJob(undefined, log, push, {
      now: () => at(min(200)),
    });
    expect(result.errorCount).toBe(1);
    expect(sent).toHaveLength(1);
  });

  it('does not issue more lookup queries for 120 shifts than for 1', async () => {
    await seedBase();
    const countQueries = async () => {
      const spy = mock(t.db.select.bind(t.db));
      const original = t.db.select;
      (t.db as any).select = spy;
      try {
        await run(at(min(60)));
      } finally {
        (t.db as any).select = original;
      }
      return spy.mock.calls.length;
    };
    await seedShift({
      id: 's-0',
      startsAt: new Date(endsMs - min(5)).toISOString(),
    });
    const one = await countQueries();
    for (let i = 1; i < 120; i++) {
      await seedShift({
        id: `s-${i}`,
        startsAt: new Date(endsMs - i * min(10) - min(5)).toISOString(),
        endsAt: new Date(endsMs - i * min(10)).toISOString(),
      });
    }
    const many = await countQueries();
    // Lookups key on carers/households (1 each), never on shift ids.
    expect(many).toBe(one);
  });
});
