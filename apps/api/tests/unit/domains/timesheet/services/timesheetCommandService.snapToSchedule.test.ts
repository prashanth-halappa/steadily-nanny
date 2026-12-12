/**
 * @module tests/unit/domains/timesheet/services/timesheetCommandService.snapToSchedule
 *
 * A live punch within 5 minutes of the shift's scheduled start or end, early
 * or late, counts as the scheduled time. Applied at clock-out to both ends;
 * the observed columns keep the real taps. The snap must never be the reason
 * a clock-out fails.
 */
import { beforeAll, describe, expect, it, mock } from 'bun:test';

type Any = any;

const MIN = 60_000;
/** Whole minutes, so ISO strings compare cleanly. */
const NOW = Math.floor(Date.now() / MIN) * MIN;
const iso = (ms: number) => new Date(ms).toISOString();

/** An 8-hour shift that ends right about now. */
const SHIFT_END = NOW;
const SHIFT_START = NOW - 8 * 60 * MIN;
const shift = {
  id: 's1',
  starts_at: iso(SHIFT_START),
  ends_at: iso(SHIFT_END),
};

let TimesheetCommandService: typeof import('../../../../../src/domains/timesheet/services/timesheetCommandService').TimesheetCommandService;
let snapToSchedule: typeof import('../../../../../src/domains/timesheet/services/timesheetCommandService').snapToSchedule;

beforeAll(async () => {
  mock.module(
    '../../../../../src/domains/pay/services/termsGateService',
    () => ({
      termsGateService: { assertAgreed: async () => undefined },
      TermsGateService: class {},
    })
  );
  const mod = await import(
    '../../../../../src/domains/timesheet/services/timesheetCommandService'
  );
  TimesheetCommandService = mod.TimesheetCommandService;
  snapToSchedule = mod.snapToSchedule;
});

describe('snapToSchedule', () => {
  const both = { snapIn: true, snapOut: true };

  it('snaps early-in and late-out to the schedule', () => {
    expect(
      snapToSchedule(
        iso(SHIFT_START - 2 * MIN),
        iso(SHIFT_END + 1 * MIN),
        shift,
        both
      )
    ).toEqual({ clockInAt: shift.starts_at, clockOutAt: shift.ends_at });
  });

  it('snaps late-in and early-out to the schedule (both directions)', () => {
    expect(
      snapToSchedule(
        iso(SHIFT_START + 4 * MIN),
        iso(SHIFT_END - 4 * MIN),
        shift,
        both
      )
    ).toEqual({ clockInAt: shift.starts_at, clockOutAt: shift.ends_at });
  });

  it('snaps at exactly 5 minutes and not at 6', () => {
    const rawIn = iso(SHIFT_START - 5 * MIN);
    const rawOut = iso(SHIFT_END + 6 * MIN);
    expect(snapToSchedule(rawIn, rawOut, shift, both)).toEqual({
      clockInAt: shift.starts_at,
      clockOutAt: rawOut,
    });
  });

  it('leaves an end alone when the nanny declared it', () => {
    const rawIn = iso(SHIFT_START - 2 * MIN);
    const rawOut = iso(SHIFT_END + 1 * MIN);
    expect(
      snapToSchedule(rawIn, rawOut, shift, { snapIn: false, snapOut: true })
    ).toEqual({ clockInAt: rawIn, clockOutAt: shift.ends_at });
  });

  it('does nothing without a shift', () => {
    const rawIn = iso(SHIFT_START - 2 * MIN);
    const rawOut = iso(SHIFT_END + 1 * MIN);
    expect(snapToSchedule(rawIn, rawOut, null, both)).toEqual({
      clockInAt: rawIn,
      clockOutAt: rawOut,
    });
  });

  it('keeps the raw pair when snapping would invert the session', () => {
    // In and out both just before the start: only the in is near an edge.
    const rawIn = iso(SHIFT_START - 4 * MIN);
    const rawOut = iso(SHIFT_START - 2 * MIN);
    expect(snapToSchedule(rawIn, rawOut, shift, both)).toEqual({
      clockInAt: rawIn,
      clockOutAt: rawOut,
    });
  });
});

const runningEntry = {
  id: 't1',
  household_id: 'h1',
  carer_id: 'carer-1',
  carer_display_name: 'Nia Rowe',
  shift_id: 's1',
  clock_in_at: iso(SHIFT_START - 2 * MIN),
  clock_out_at: null,
  observed_clock_in_at: iso(SHIFT_START - 2 * MIN),
  observed_clock_out_at: null,
  break_minutes: 0,
  scheduled_minutes: null,
  kind: 'worked',
  note: null,
  status: 'running',
  local_date: iso(SHIFT_START).slice(0, 10),
  timezone: 'UTC',
  created_at: 't',
  updated_at: 't',
};

function makeService(opts: { entry?: Any; overlaps?: Any[] } = {}) {
  const entry = opts.entry ?? runningEntry;
  const timeEntryRepo: Any = {
    update: mock(async (_id: string, patch: Record<string, unknown>) => ({
      ...entry,
      ...patch,
    })),
    createSubmitted: mock(async (data: Record<string, unknown>) => data),
    listForCarerWeek: mock(async () => []),
    listOverlapCandidatesForCarer: mock(async () => opts.overlaps ?? []),
    findCancellationPaidForSpan: mock(async () => null),
  };
  const timesheetRepo: Any = {
    findByWeek: mock(async () => null),
    create: mock(async (d: Record<string, unknown>) => ({
      id: 'ts1',
      status: 'submitted',
      ...d,
    })),
    update: mock(async (_id: string, p: Record<string, unknown>) => ({
      id: 'ts1',
      status: 'submitted',
      ...p,
    })),
  };
  const memberRepo: Any = {
    findActiveMembership: mock(async () => ({
      id: 'm1',
      household_id: 'h1',
      user_id: 'carer-1',
      role: 'nanny',
    })),
    findMembershipAnyStatus: mock(async () => ({ id: 'm1' })),
  };
  const householdRepo: Any = {
    findById: mock(async () => ({
      id: 'h1',
      timezone: 'UTC',
      // The week boundary sits 3+ days from now, so the session never splits.
      week_starts_on: (new Date(NOW).getUTCDay() + 4) % 7,
    })),
  };
  const shiftRepo: Any = {
    findById: mock(async () => shift),
    findByHouseholdAndRange: mock(async () => []),
  };
  const queries: Any = {
    getOwnedTimeEntry: mock(async () => ({ ...entry })),
    getOwnedTimesheet: mock(async () => null),
  };
  const svc = new TimesheetCommandService(
    timeEntryRepo,
    timesheetRepo,
    memberRepo,
    householdRepo,
    shiftRepo,
    queries,
    { getProfileById: mock(async () => ({ user_id: 'carer-1' })) } as Any,
    {
      notifyUser: mock(() => undefined),
      notifyHouseholdParents: mock(() => undefined),
    } as Any,
    { computeWeek: mock(async () => null) } as Any,
    { insertMany: mock(async () => []) } as Any
  );
  return { svc, timeEntryRepo };
}

describe('clockOut — snap to schedule', () => {
  it('writes the scheduled times and keeps the real tap in the observed column', async () => {
    const { svc, timeEntryRepo } = makeService();

    await svc.clockOut('carer-1', 't1', {});

    const patch = timeEntryRepo.update.mock.calls[0][1];
    expect(patch.clock_in_at).toBe(shift.starts_at);
    expect(patch.clock_out_at).toBe(shift.ends_at);
    // The tap itself, within a few seconds of now, not the snapped value.
    expect(
      Math.abs(Date.parse(patch.observed_clock_out_at) - Date.now())
    ).toBeLessThan(5_000);
    expect('observed_clock_in_at' in patch).toBe(false);
  });

  it('does not snap a finish she declared', async () => {
    const { svc, timeEntryRepo } = makeService();
    const declared = iso(SHIFT_END - 3 * MIN);

    await svc.clockOut('carer-1', 't1', { clock_out_at: declared });

    const patch = timeEntryRepo.update.mock.calls[0][1];
    expect(patch.clock_out_at).toBe(declared);
    expect(patch.clock_in_at).toBe(shift.starts_at);
  });

  it('does not snap a start she already corrected while on the clock', async () => {
    const corrected = iso(SHIFT_START + 3 * MIN);
    const { svc, timeEntryRepo } = makeService({
      entry: { ...runningEntry, clock_in_at: corrected },
    });

    await svc.clockOut('carer-1', 't1', {});

    const patch = timeEntryRepo.update.mock.calls[0][1];
    expect('clock_in_at' in patch).toBe(false);
  });

  it('falls back to the real times when the snapped span would overlap another entry', async () => {
    // Another completed entry ends one minute before her real clock-in, so
    // only the SNAPPED start (2 minutes later... earlier here) collides.
    const lateIn = iso(SHIFT_START + 3 * MIN);
    const { svc, timeEntryRepo } = makeService({
      entry: {
        ...runningEntry,
        clock_in_at: lateIn,
        observed_clock_in_at: lateIn,
      },
      overlaps: [
        {
          id: 'other',
          household_id: 'h1',
          carer_id: 'carer-1',
          status: 'submitted',
          kind: 'worked',
          clock_in_at: iso(SHIFT_START - 60 * MIN),
          clock_out_at: iso(SHIFT_START + 2 * MIN),
          timezone: 'UTC',
        },
      ],
    });

    await svc.clockOut('carer-1', 't1', {});

    const patch = timeEntryRepo.update.mock.calls[0][1];
    expect('clock_in_at' in patch).toBe(false);
    expect(Math.abs(Date.parse(patch.clock_out_at) - Date.now())).toBeLessThan(
      5_000
    );
  });
});
