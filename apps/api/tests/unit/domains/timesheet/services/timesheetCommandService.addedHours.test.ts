/**
 * "Add hours" — the two entry points onto one create path:
 *  - `createRetroactiveEntry` (the nanny, for herself): provenance 'carer';
 *    an APPROVED week is accepted unless it has been paid (`week_paid`).
 *  - `createEntryForCarer` (a parent, for the nanny): provenance 'parent';
 *    never refused for approval/payment state; the nanny is pushed.
 *
 * Every dependency is injected positionally (all twelve), so no default
 * touches a real D1.
 */
import { describe, expect, it, mock } from 'bun:test';
import { PUSH_NOTIFICATION_TYPES } from '@steadily-nanny/shared-types/schemas/notification.schema';
import { ShiftNotFoundError } from '../../../../../src/domains/shift';
import {
  InvalidClockTimesError,
  NotACarerError,
  NotATimesheetParentError,
  TimeEntryNotEditableError,
  TimeEntryOverlapError,
} from '../../../../../src/domains/timesheet/errors/timesheetErrors';
import { TimesheetCommandService } from '../../../../../src/domains/timesheet/services/timesheetCommandService';

const H = 'h1';
const CARER = 'carer-1';
const PARENT = 'parent-1';

// Mon 2026-08-03 week, Europe/London (BST). 08:00–11:30 local, 30m break.
const input = {
  clock_in_at: '2026-08-04T07:00:00.000Z',
  clock_out_at: '2026-08-04T10:30:00.000Z',
};

const timesheet = {
  id: 'ts1',
  household_id: H,
  carer_id: CARER,
  carer_display_name: 'Nia Rowe',
  week_start: '2026-08-03',
  total_minutes: 480,
  status: 'submitted',
  approved_by: null,
  approved_at: null,
  query_note: null,
  reopen_reason: null,
  created_at: 't',
  updated_at: 't',
};

const ROLES: Record<string, string> = {
  [CARER]: 'nanny',
  [PARENT]: 'parent',
  'owner-1': 'owner',
  'other-parent': 'parent',
};

const PROFILES: Record<
  string,
  { name: string | null; preferred_locale?: string }
> = {
  [CARER]: { name: 'Nia Rowe' },
  [PARENT]: { name: 'Pat Parent' },
  'owner-1': { name: 'Olu Owner' },
};

function build(
  opts: {
    timesheet?: Record<string, unknown> | null;
    rolledStatus?: string;
    payments?: unknown[];
    overlap?: Record<string, unknown>[];
    shift?: Record<string, unknown> | null;
    roles?: Record<string, string>;
    profiles?: typeof PROFILES;
    push?: Record<string, unknown>;
  } = {}
) {
  const timeEntryRepo = {
    listOverlapCandidatesForCarer: mock(async () => opts.overlap ?? []),
    createSubmitted: mock(async (data: Record<string, unknown>) => ({
      id: 'te-new',
      local_date: '2026-08-04',
      created_at: 't',
      updated_at: 't',
      ...data,
    })),
    listForCarerWeek: mock(async () => [
      { ...input, break_minutes: 0, kind: 'worked' },
    ]),
  };
  const timesheetRepo = {
    findByWeek: mock(async () =>
      opts.timesheet === undefined ? timesheet : opts.timesheet
    ),
    create: mock(async (data: Record<string, unknown>) => ({
      ...timesheet,
      id: 'ts-created',
      ...data,
    })),
    rollUpHours: mock(async (id: string, total: number) => ({
      ...timesheet,
      id,
      total_minutes: total,
      status: opts.rolledStatus ?? 'submitted',
    })),
  };
  const roles = opts.roles ?? ROLES;
  const memberRepo = {
    findActiveMembership: mock(async (_h: string, userId: string) =>
      roles[userId]
        ? {
            id: `m-${userId}`,
            household_id: H,
            user_id: userId,
            role: roles[userId],
          }
        : null
    ),
  };
  const householdRepo = {
    findById: mock(async () => ({
      id: H,
      timezone: 'Europe/London',
      week_starts_on: 1,
    })),
  };
  const shiftRepo = {
    findById: mock(async () =>
      opts.shift === undefined
        ? {
            id: 's1',
            household_id: H,
            carer_id: CARER,
            starts_at: '2026-08-04T07:00:00.000Z',
            ends_at: '2026-08-04T11:00:00.000Z',
          }
        : opts.shift
    ),
    findByHouseholdAndRange: mock(async () => []),
  };
  const profiles = opts.profiles ?? PROFILES;
  const userService = {
    getProfileById: mock(async (id: string) =>
      profiles[id] ? { user_id: id, ...profiles[id] } : null
    ),
  };
  const push = {
    notifyUser: mock((..._args: unknown[]) => undefined),
    notifyHouseholdParents: mock((..._args: unknown[]) => undefined),
    ...opts.push,
  };
  const termsGate = { assertAgreed: mock(async () => undefined) };
  const payments = { listForTimesheet: mock(async () => opts.payments ?? []) };
  const svc = new TimesheetCommandService(
    timeEntryRepo as any,
    timesheetRepo as any,
    memberRepo as any,
    householdRepo as any,
    shiftRepo as any,
    {} as any,
    userService as any,
    push as any,
    {} as any,
    { insertMany: mock(async () => []) } as any,
    termsGate as any,
    payments as any
  );
  return {
    svc,
    timeEntryRepo,
    timesheetRepo,
    push,
    termsGate,
    payments,
    shiftRepo,
  };
}

const nannyAdd = (svc: TimesheetCommandService, extra = {}) =>
  svc.createRetroactiveEntry(CARER, { household_id: H, ...input, ...extra });

const parentAdd = (
  svc: TimesheetCommandService,
  extra: Record<string, unknown> = {},
  by = PARENT
) =>
  svc.createEntryForCarer(by, H, {
    carer_id: CARER,
    ...input,
    break_minutes: 30,
    ...extra,
  });

// ─── nanny side ──────────────────────────────────────────────────────────────

describe('createRetroactiveEntry — provenance and the approved-week split', () => {
  it("stamps added_by_role 'carer', her own id and her snapshot name", async () => {
    const { svc, timeEntryRepo } = build();
    await nannyAdd(svc);
    expect(timeEntryRepo.createSubmitted).toHaveBeenCalledWith(
      expect.objectContaining({
        carer_id: CARER,
        carer_display_name: 'Nia Rowe',
        added_by_role: 'carer',
        added_by_user_id: CARER,
        added_by_display_name: 'Nia Rowe',
      })
    );
  });

  it('an APPROVED week with NO payments is written and rolled up', async () => {
    const { svc, timeEntryRepo, timesheetRepo } = build({
      timesheet: { ...timesheet, status: 'approved' },
    });
    await nannyAdd(svc);
    expect(timeEntryRepo.createSubmitted).toHaveBeenCalledTimes(1);
    expect(timesheetRepo.rollUpHours).toHaveBeenCalledTimes(1);
  });

  it('an APPROVED week WITH payments → week_paid, nothing written', async () => {
    const { svc, timeEntryRepo, payments } = build({
      timesheet: { ...timesheet, status: 'approved' },
      payments: [{ id: 'p1' }],
    });
    const err = await nannyAdd(svc).catch(e => e);
    expect(err).toBeInstanceOf(TimeEntryNotEditableError);
    expect(err.metadata).toMatchObject({ editableReason: 'week_paid' });
    expect(payments.listForTimesheet).toHaveBeenCalledWith('ts1');
    expect(timeEntryRepo.createSubmitted).not.toHaveBeenCalled();
  });

  it('week_paid is decided before the overlap check', async () => {
    const { svc, timeEntryRepo } = build({
      timesheet: { ...timesheet, status: 'approved' },
      payments: [{ id: 'p1' }],
    });
    await nannyAdd(svc).catch(() => undefined);
    expect(timeEntryRepo.listOverlapCandidatesForCarer).not.toHaveBeenCalled();
  });

  for (const status of ['submitted', 'queried', 'open']) {
    it(`a ${status} week never reads payments`, async () => {
      const { svc, payments } = build({ timesheet: { ...timesheet, status } });
      await nannyAdd(svc);
      expect(payments.listForTimesheet).not.toHaveBeenCalled();
    });
  }

  it("an approved→submitted demotion tells parents 'Week needs approval again'", async () => {
    const { svc, push } = build({
      timesheet: { ...timesheet, status: 'approved' },
    });
    await nannyAdd(svc);
    expect(push.notifyHouseholdParents).toHaveBeenCalledTimes(1);
    const call = push.notifyHouseholdParents.mock.calls[0] as unknown[];
    expect(call).toHaveLength(2); // no exclude option on the nanny path
    expect(call[1]).toMatchObject({
      title: 'Week needs approval again',
      body: 'Nia Rowe logged more hours on a week you approved.',
    });
  });

  it("a plain submission keeps 'Hours submitted'", async () => {
    const { svc, push } = build({
      timesheet: { ...timesheet, status: 'open' },
    });
    await nannyAdd(svc);
    expect(push.notifyHouseholdParents.mock.calls[0]?.[1]).toMatchObject({
      title: 'Hours submitted',
      body: 'Nia Rowe logged hours for this week.',
    });
  });
});

// ─── parent side ─────────────────────────────────────────────────────────────

describe('createEntryForCarer — who may add', () => {
  it('an OWNER and a PARENT may add', async () => {
    for (const by of [PARENT, 'owner-1']) {
      const { svc, timeEntryRepo } = build();
      await parentAdd(svc, {}, by);
      expect(timeEntryRepo.createSubmitted).toHaveBeenCalledTimes(1);
    }
  });

  it('a NANNY caller or a non-member → NotATimesheetParentError', async () => {
    for (const by of [CARER, 'stranger']) {
      const { svc, timeEntryRepo } = build();
      await expect(parentAdd(svc, {}, by)).rejects.toBeInstanceOf(
        NotATimesheetParentError
      );
      expect(timeEntryRepo.createSubmitted).not.toHaveBeenCalled();
    }
  });

  it('carer_id that is not an active NANNY here → NotACarerError', async () => {
    for (const carerId of ['other-parent', 'removed-nanny']) {
      const { svc } = build();
      await expect(
        parentAdd(svc, { carer_id: carerId })
      ).rejects.toBeInstanceOf(NotACarerError);
    }
  });
});

describe('createEntryForCarer — the nanny-path guards, against carer_id', () => {
  it('asks the terms gate about the carer on the local date of the clock-in', async () => {
    const { svc, termsGate } = build();
    await parentAdd(svc);
    expect(termsGate.assertAgreed).toHaveBeenCalledWith(H, CARER, '2026-08-04');
  });

  it("checks overlap against the carer's entries", async () => {
    const { svc, timeEntryRepo } = build();
    await parentAdd(svc);
    expect(timeEntryRepo.listOverlapCandidatesForCarer).toHaveBeenCalledWith(
      CARER,
      input.clock_in_at,
      input.clock_out_at
    );
  });

  it('a shift belonging to a different carer → ShiftNotFoundError', async () => {
    const { svc } = build({
      shift: { id: 's1', household_id: H, carer_id: 'someone-else' },
    });
    await expect(parentAdd(svc, { shift_id: 's1' })).rejects.toBeInstanceOf(
      ShiftNotFoundError
    );
  });

  it('refuses a week-crossing, future or >16h span', async () => {
    const bad = [
      // Sun 23:00 → Mon 01:00 London
      {
        clock_in_at: '2026-08-02T22:00:00.000Z',
        clock_out_at: '2026-08-03T00:00:00.000Z',
      },
      {
        clock_in_at: new Date(Date.now() + 3_600_000).toISOString(),
        clock_out_at: new Date(Date.now() + 7_200_000).toISOString(),
      },
      {
        clock_in_at: '2026-08-04T00:00:00.000Z',
        clock_out_at: '2026-08-04T17:00:00.000Z',
      },
    ];
    for (const span of bad) {
      const { svc } = build();
      await expect(parentAdd(svc, span)).rejects.toBeInstanceOf(
        InvalidClockTimesError
      );
    }
  });

  it("same-household overlap keeps the overlapping entry's times", async () => {
    const { svc } = build({
      overlap: [
        {
          id: 'te-mine',
          household_id: H,
          kind: 'worked',
          clock_in_at: '2026-08-04T08:00:00.000Z',
          clock_out_at: '2026-08-04T09:00:00.000Z',
        },
      ],
    });
    const err = await parentAdd(svc).catch(e => e);
    expect(err).toBeInstanceOf(TimeEntryOverlapError);
    expect(err.metadata).toMatchObject({ overlappingEntryId: 'te-mine' });
  });

  it('overlap with her entry in ANOTHER household → 409 without overlapping metadata', async () => {
    const { svc } = build({
      overlap: [
        {
          id: 'te-elsewhere',
          household_id: 'h-other',
          kind: 'worked',
          clock_in_at: '2026-08-04T08:00:00.000Z',
          clock_out_at: '2026-08-04T09:00:00.000Z',
        },
      ],
    });
    const err = await parentAdd(svc).catch(e => e);
    expect(err).toBeInstanceOf(TimeEntryOverlapError);
    const meta = (err.metadata ?? {}) as Record<string, unknown>;
    expect(Object.keys(meta).filter(k => k.startsWith('overlapping'))).toEqual(
      []
    );
  });
});

describe('createEntryForCarer — what it writes', () => {
  it("stamps 'parent' provenance; carer_display_name stays the CARER's", async () => {
    const { svc, timeEntryRepo } = build();
    const created = await parentAdd(svc);
    expect(timeEntryRepo.createSubmitted).toHaveBeenCalledWith(
      expect.objectContaining({
        household_id: H,
        carer_id: CARER,
        carer_display_name: 'Nia Rowe',
        added_by_role: 'parent',
        added_by_user_id: PARENT,
        added_by_display_name: 'Pat Parent',
        kind: 'worked',
        status: 'submitted',
        break_minutes: 30,
      })
    );
    expect(created.id).toBe('te-new');
  });

  it("falls back to 'A parent' when the parent has no name", async () => {
    const { svc, timeEntryRepo } = build({
      profiles: { ...PROFILES, [PARENT]: { name: null } },
    });
    await parentAdd(svc);
    expect(timeEntryRepo.createSubmitted).toHaveBeenCalledWith(
      expect.objectContaining({ added_by_display_name: 'A parent' })
    );
  });

  it('a PAID approved week is written; payments are never consulted', async () => {
    const { svc, timeEntryRepo, payments } = build({
      timesheet: { ...timesheet, status: 'approved' },
      payments: [{ id: 'p1' }],
      rolledStatus: 'approved',
    });
    await parentAdd(svc);
    expect(timeEntryRepo.createSubmitted).toHaveBeenCalledTimes(1);
    expect(payments.listForTimesheet).not.toHaveBeenCalled();
  });
});

describe('createEntryForCarer — pushes', () => {
  it('pushes hours_added_by_parent to the carer, localized, with the deep-link data', async () => {
    const { svc, push } = build();
    await parentAdd(svc);
    expect(push.notifyUser).toHaveBeenCalledTimes(1);
    const [to, payload] = push.notifyUser.mock.calls[0] as unknown as [
      string,
      { title: string; body: string; data: Record<string, unknown> },
    ];
    expect(to).toBe(CARER);
    expect(payload.title).toBe('Hours added');
    // 3h 30m span minus the 30m break.
    expect(payload.body).toBe('Pat Parent added 3h on Aug 4.');
    expect(payload.data).toEqual({
      type: PUSH_NOTIFICATION_TYPES.HOURS_ADDED_BY_PARENT,
      householdId: H,
      weekStart: '2026-08-03',
      timesheetId: 'ts1',
      timeEntryId: 'te-new',
    });
  });

  it("uses the carer's preferred locale", async () => {
    const { svc, push } = build({
      profiles: {
        ...PROFILES,
        [CARER]: { name: 'Nia Rowe', preferred_locale: 'es' },
      },
    });
    await parentAdd(svc, { break_minutes: 0 });
    const payload = push.notifyUser.mock.calls[0]?.[1] as unknown as {
      title: string;
      body: string;
    };
    expect(payload.title).toBe('Horas añadidas');
    expect(payload.body).toBe('Pat Parent añadió 3h 30m el 4 ago.');
  });

  it('the deep link names the CREATED timesheet on a first add', async () => {
    const { svc, push } = build({ timesheet: null });
    await parentAdd(svc);
    const payload = push.notifyUser.mock.calls[0]?.[1] as unknown as {
      data: Record<string, unknown>;
    };
    expect(payload.data.timesheetId).toBe('ts-created');
  });

  it('timesheet_submitted goes to the OTHER parents, naming the adder', async () => {
    const { svc, push } = build({
      timesheet: { ...timesheet, status: 'open' },
    });
    await parentAdd(svc);
    expect(push.notifyHouseholdParents).toHaveBeenCalledWith(
      H,
      expect.objectContaining({
        title: 'Hours submitted',
        body: 'Pat Parent added hours for Nia Rowe.',
      }),
      { excludeUserId: PARENT }
    );
  });

  it('a demotion it caused says the parent added them on an approved week', async () => {
    const { svc, push } = build({
      timesheet: { ...timesheet, status: 'approved' },
    });
    await parentAdd(svc);
    expect(push.notifyHouseholdParents).toHaveBeenCalledWith(
      H,
      expect.objectContaining({
        title: 'Week needs approval again',
        body: 'Pat Parent added hours for Nia Rowe on a week you approved.',
      }),
      { excludeUserId: PARENT }
    );
  });

  it('a throwing push seam does not fail the add', async () => {
    const boom = mock(() => {
      throw new Error('expo down');
    });
    const { svc, timeEntryRepo } = build({
      timesheet: null,
      push: { notifyUser: boom, notifyHouseholdParents: boom },
    });
    const created = await parentAdd(svc);
    expect(created.id).toBe('te-new');
    expect(timeEntryRepo.createSubmitted).toHaveBeenCalledTimes(1);
  });
});
