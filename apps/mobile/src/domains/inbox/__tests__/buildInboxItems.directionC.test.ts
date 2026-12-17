/**
 * @module domains/inbox/__tests__/buildInboxItems.directionC.test
 *
 * Direction C's Inbox: three buckets (On you / Waiting on someone / Done),
 * the client-only kinds that fill them (`cover_ask_sent`,
 * `submitted_week_waiting`, `emergency_contact_missing`) and the client-only
 * v1 Done list (`buildDoneItems`: approved weeks and agreed terms, last 14
 * days). Every gate a privacy promise rests on is pinned here.
 */
import { describe, expect, it } from 'bun:test';
import { SETUP_ROLES } from '@/src/domains/setup/types';
import {
  bucketOf,
  buildDoneItems,
  buildInboxItems,
  counterpartOf,
  type InboxEmergencyContactInput,
  type InboxItem,
  type InboxShiftInput,
  type InboxTimesheetInput,
} from '../utils/buildInboxItems';

const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const NOW = '2026-08-25T12:00:00.000Z';
const TODAY = '2026-08-25';

const base = {
  currentUserId: ME,
  todayISO: TODAY,
  nowISO: NOW,
  changeRequests: [],
  patterns: [],
  timesheets: [],
};

const pendingShift = (
  over: Partial<InboxShiftInput> = {}
): InboxShiftInput => ({
  id: 'shift-ask',
  household_id: 'hh-1',
  carer_id: OTHER,
  status: 'pending',
  local_date: '2026-08-28',
  starts_at: '2026-08-28T17:00:00.000Z',
  ends_at: '2026-08-28T20:00:00.000Z',
  created_at: '2026-08-25T09:00:00.000Z',
  cover_ask_expires_at: '2026-08-26T09:00:00.000Z',
  ...over,
});

const sheet = (
  over: Partial<InboxTimesheetInput> = {}
): InboxTimesheetInput => ({
  id: 'ts-1',
  household_id: 'hh-1',
  carer_id: ME,
  week_start: '2026-08-17',
  status: 'submitted',
  query_note: null,
  total_minutes: 1935,
  updated_at: '2026-08-22T09:00:00.000Z',
  ...over,
});

describe('bucketOf', () => {
  const k = (kind: string) => ({ kind }) as unknown as InboxItem;
  it('puts everything that waits on the reader in on_you', () => {
    for (const kind of [
      'change_request',
      'pending_pattern',
      'queried_week',
      'submitted_week',
      'pending_shift',
      'cross_family_clash',
      'terms_proposal',
      'terms_proposal_declined',
      'terms_ack',
      'reimbursement_owed',
      'carer_time_off',
      'emergency_contact_missing',
    ]) {
      expect(bucketOf(k(kind))).toBe('on_you');
    }
  });

  it('puts what waits on somebody else in on_them (D16)', () => {
    for (const kind of [
      'terms_proposal_sent',
      'cover_ask_sent',
      'submitted_week_waiting',
      'stale_submitted_week',
    ]) {
      expect(bucketOf(k(kind))).toBe('on_them');
    }
  });

  it('puts the Done kinds in done', () => {
    expect(bucketOf(k('approved_week'))).toBe('done');
    expect(bucketOf(k('terms_agreed'))).toBe('done');
  });
});

describe('cover_ask_sent (parent)', () => {
  const members = [
    { user_id: OTHER, profile_name: 'Andrea', display_name_override: null },
  ] as unknown as never;

  it("shows a parent her household's outstanding ask, naming the carer", () => {
    const items = buildInboxItems({
      ...base,
      role: SETUP_ROLES.PARENT,
      householdShifts: [pendingShift()],
      householdMembers: members,
    });
    expect(items).toEqual([
      {
        kind: 'cover_ask_sent',
        id: 'shift-ask',
        householdId: 'hh-1',
        carerId: OTHER,
        carerDisplayName: 'Andrea',
        localDate: '2026-08-28',
        startsAt: '2026-08-28T17:00:00.000Z',
        endsAt: '2026-08-28T20:00:00.000Z',
        createdAt: '2026-08-25T09:00:00.000Z',
        coverAskExpiresAt: '2026-08-26T09:00:00.000Z',
      },
    ]);
    expect(bucketOf(items[0] as InboxItem)).toBe('on_them');
    expect(counterpartOf(items[0] as InboxItem)).toBe('Andrea');
  });

  it('never shows it to a nanny or a helper', () => {
    for (const role of [SETUP_ROLES.NANNY, SETUP_ROLES.HELPER]) {
      const items = buildInboxItems({
        ...base,
        role,
        householdShifts: [pendingShift({ carer_id: ME })],
      });
      expect(items.filter(i => i.kind === 'cover_ask_sent')).toEqual([]);
    }
  });

  it('skips a shift with no carer, a non-pending shift and one already started', () => {
    const items = buildInboxItems({
      ...base,
      role: SETUP_ROLES.PARENT,
      householdShifts: [
        pendingShift({ id: 'a', carer_id: null }),
        pendingShift({ id: 'b', status: 'confirmed' }),
        pendingShift({ id: 'c', starts_at: '2026-08-25T11:00:00.000Z' }),
      ],
    });
    expect(items).toEqual([]);
  });

  it('leaves the name null when the roster cannot name the carer', () => {
    const [item] = buildInboxItems({
      ...base,
      role: SETUP_ROLES.PARENT,
      householdShifts: [pendingShift()],
    });
    expect(item?.kind === 'cover_ask_sent' && item.carerDisplayName).toBe(null);
  });
});

describe('submitted_week_waiting (nanny)', () => {
  it('shows a nanny her own submitted week that is not yet stale', () => {
    const items = buildInboxItems({
      ...base,
      role: SETUP_ROLES.NANNY,
      timesheets: [sheet()],
    });
    expect(items).toEqual([
      {
        kind: 'submitted_week_waiting',
        id: 'ts-1',
        householdId: 'hh-1',
        weekStart: '2026-08-17',
        totalMinutes: 1935,
      },
    ]);
  });

  it('carries the earnings summary when the list has one', () => {
    const [item] = buildInboxItems({
      ...base,
      role: SETUP_ROLES.NANNY,
      timesheets: [
        sheet({ earnings_summary: { gross_minor: 58050, currency: 'GBP' } }),
      ],
    });
    expect(item).toMatchObject({
      earnings: { grossMinor: 58050, currency: 'GBP' },
    });
  });

  it('is exactly one of waiting or stale — never both', () => {
    const items = buildInboxItems({
      ...base,
      role: SETUP_ROLES.NANNY,
      timesheets: [sheet({ updated_at: '2026-08-01T09:00:00.000Z' })],
    });
    expect(items.map(i => i.kind)).toEqual(['stale_submitted_week']);
  });

  it("never shows another carer's week, and never to a parent", () => {
    expect(
      buildInboxItems({
        ...base,
        role: SETUP_ROLES.NANNY,
        timesheets: [sheet({ carer_id: OTHER })],
      })
    ).toEqual([]);
    const parentItems = buildInboxItems({
      ...base,
      role: SETUP_ROLES.PARENT,
      timesheets: [sheet({ carer_id: OTHER })],
    });
    expect(parentItems.map(i => i.kind)).toEqual(['submitted_week']);
  });
});

describe('week earnings on parent rows', () => {
  it('submitted_week carries earnings only when the list has them', () => {
    const [withAmount] = buildInboxItems({
      ...base,
      role: SETUP_ROLES.PARENT,
      timesheets: [
        sheet({ earnings_summary: { gross_minor: 1200, currency: 'GBP' } }),
      ],
    });
    expect(withAmount).toMatchObject({
      earnings: { grossMinor: 1200, currency: 'GBP' },
    });
    const [without] = buildInboxItems({
      ...base,
      role: SETUP_ROLES.PARENT,
      timesheets: [sheet({ earnings_summary: null })],
    });
    expect(without && 'earnings' in without).toBe(false);
  });
});

describe('emergency_contact_missing (parent)', () => {
  const row = (
    over: Partial<InboxEmergencyContactInput> = {}
  ): InboxEmergencyContactInput => ({
    household_id: 'hh-1',
    household_name: 'The Ruiz family',
    state: 'live',
    emergency_contact_name: null,
    viewer_role: 'parent',
    viewer_status: 'active',
    carer_display_name: 'Andrea',
    dismissed: false,
    ...over,
  });

  it('asks a parent of a live household with a carer and no contact', () => {
    const items = buildInboxItems({
      ...base,
      role: SETUP_ROLES.PARENT,
      emergencyContacts: [row()],
    });
    expect(items).toEqual([
      {
        kind: 'emergency_contact_missing',
        id: 'hh-1',
        householdId: 'hh-1',
        householdName: 'The Ruiz family',
        carerDisplayName: 'Andrea',
      },
    ]);
  });

  it('owner counts as a parent', () => {
    expect(
      buildInboxItems({
        ...base,
        role: SETUP_ROLES.PARENT,
        emergencyContacts: [row({ viewer_role: 'owner' })],
      })
    ).toHaveLength(1);
  });

  it('every gate holds', () => {
    for (const over of [
      { emergency_contact_name: 'Gran' },
      { state: 'draft' },
      { carer_display_name: null },
      { viewer_role: 'nanny' },
      { viewer_role: 'helper' },
      { viewer_status: 'removed' },
      { dismissed: true },
    ] as Partial<InboxEmergencyContactInput>[]) {
      expect(
        buildInboxItems({
          ...base,
          role: SETUP_ROLES.PARENT,
          emergencyContacts: [row(over)],
        })
      ).toEqual([]);
    }
  });

  it('is suppressed for a past member', () => {
    expect(
      buildInboxItems({
        ...base,
        role: SETUP_ROLES.PARENT,
        isPastMember: true,
        emergencyContacts: [row()],
      })
    ).toEqual([]);
  });
});

describe('buildDoneItems', () => {
  const approved = (over: Partial<InboxTimesheetInput> = {}) =>
    sheet({
      status: 'approved',
      approved_at: '2026-08-20T09:00:00.000Z',
      carer_display_name: 'Andrea',
      ...over,
    });

  const accepted = {
    id: 'tp-1',
    household_id: 'hh-1',
    carer_id: OTHER,
    direction: 'carer' as const,
    status: 'accepted',
    carer_display_name: 'Andrea',
    created_at: '2026-08-18T09:00:00.000Z',
    responded_at: '2026-08-19T09:00:00.000Z',
    weekly_equivalent_minor: null,
    terms: { rate_minor: 1900, currency: 'GBP' },
  };

  it('lists a parent every approved week of the last 14 days, newest first', () => {
    const done = buildDoneItems({
      role: SETUP_ROLES.PARENT,
      currentUserId: ME,
      nowISO: NOW,
      timesheets: [
        approved({ id: 'old', approved_at: '2026-08-01T09:00:00.000Z' }),
        approved({ id: 'a', carer_id: OTHER }),
        approved({
          id: 'b',
          approved_at: '2026-08-23T09:00:00.000Z',
          earnings_summary: { gross_minor: 61200, currency: 'GBP' },
        }),
        sheet({ id: 'not-approved' }),
      ],
    });
    expect(done.map(d => d.id)).toEqual(['b', 'a']);
    expect(done[0]).toMatchObject({
      kind: 'approved_week',
      earnings: { grossMinor: 61200, currency: 'GBP' },
    });
  });

  it("never shows a nanny or helper another carer's approved week (D-21)", () => {
    for (const role of [SETUP_ROLES.NANNY, SETUP_ROLES.HELPER]) {
      const done = buildDoneItems({
        role,
        currentUserId: ME,
        nowISO: NOW,
        timesheets: [
          approved({ id: 'mine' }),
          approved({ id: 'theirs', carer_id: OTHER }),
        ],
      });
      expect(done.map(d => d.id)).toEqual(['mine']);
    }
  });

  it('lists agreed terms of the last 14 days to the parent', () => {
    const done = buildDoneItems({
      role: SETUP_ROLES.PARENT,
      currentUserId: ME,
      nowISO: NOW,
      timesheets: [],
      termsProposals: [
        accepted,
        { ...accepted, id: 'tp-old', responded_at: '2026-07-01T09:00:00.000Z' },
        { ...accepted, id: 'tp-live', status: 'proposed' },
      ],
    });
    expect(done).toEqual([
      {
        kind: 'terms_agreed',
        id: 'tp-1',
        householdId: 'hh-1',
        carerId: OTHER,
        carerDisplayName: 'Andrea',
        personName: 'Andrea',
        agreedAt: '2026-08-19T09:00:00.000Z',
        direction: 'carer',
      },
    ]);
  });

  it('shows a nanny only her own agreed terms; a helper none', () => {
    const proposals = [
      { ...accepted, id: 'mine', carer_id: ME },
      { ...accepted, id: 'theirs' },
    ];
    expect(
      buildDoneItems({
        role: SETUP_ROLES.NANNY,
        currentUserId: ME,
        nowISO: NOW,
        timesheets: [],
        termsProposals: proposals,
      }).map(d => d.id)
    ).toEqual(['mine']);
    expect(
      buildDoneItems({
        role: SETUP_ROLES.HELPER,
        currentUserId: ME,
        nowISO: NOW,
        timesheets: [],
        termsProposals: proposals,
      })
    ).toEqual([]);
  });
});
