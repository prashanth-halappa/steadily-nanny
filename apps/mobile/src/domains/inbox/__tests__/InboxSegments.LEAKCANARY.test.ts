/**
 * @module domains/inbox/__tests__/InboxSegments.LEAKCANARY.test
 *
 * Direction C added two Inbox segments that read data the old list never
 * itemised — "Waiting on …" (cover asks, her own submitted weeks) and "Done"
 * (approved weeks, agreed terms). D-21: two carers in one household never see
 * each other's weeks or negotiation. This seeds a second carer and a
 * household she has no part in with the LEAKCANARY canary string everywhere
 * a name can travel, builds every bucket for a nanny and a helper, renders
 * every row's words through the real en copy, and asserts the canary never
 * reaches any of it. Maestro 36 taps the same segments end to end.
 */
import { describe, expect, it } from 'bun:test';
import { join } from 'node:path';
import { SETUP_ROLES } from '@/src/domains/setup/types';
import {
  bucketOf,
  buildDoneItems,
  buildInboxItems,
  counterpartOf,
  type InboxItem,
} from '../utils/buildInboxItems';
import {
  actionLabelForItem,
  subtitleForItem,
  titleForItem,
} from '../utils/inboxItemCopy';

const LEAKCANARY = 'LEAKCANARY';
const ME = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const NOW = '2026-08-25T12:00:00.000Z';
const RECENT = '2026-08-22T09:00:00.000Z';

const otherCarerSheets = ['submitted', 'approved', 'queried'].map(
  (status, i) => ({
    id: `ts-other-${i}`,
    household_id: 'hh-a',
    carer_id: OTHER,
    carer_display_name: `${LEAKCANARY}-Ada`,
    week_start: '2026-08-17',
    status,
    query_note: `${LEAKCANARY} note`,
    total_minutes: 600,
    updated_at: RECENT,
    approved_at: RECENT,
    earnings_summary: { gross_minor: 9999, currency: 'GBP' },
  })
);

const otherCarerProposals = (
  ['proposed', 'accepted', 'declined'] as const
).flatMap((status, i) =>
  (['carer', 'parent'] as const).map(direction => ({
    id: `tp-other-${i}-${direction}`,
    household_id: 'hh-a',
    carer_id: OTHER,
    direction,
    status,
    carer_display_name: `${LEAKCANARY}-Ada`,
    created_at: RECENT,
    responded_at: RECENT,
    weekly_equivalent_minor: null,
    terms: { rate_minor: 1900, currency: 'GBP' },
  }))
);

const otherCarerShift = {
  id: 'shift-other',
  household_id: 'hh-a',
  carer_id: OTHER,
  status: 'pending',
  local_date: '2026-08-28',
  starts_at: '2026-08-28T17:00:00.000Z',
  ends_at: '2026-08-28T20:00:00.000Z',
  created_at: RECENT,
  cover_ask_expires_at: null,
};

const leakyHousehold = {
  household_id: 'hh-b',
  household_name: `${LEAKCANARY} the Cole household`,
  state: 'live',
  emergency_contact_name: null,
  // She is the CARER there, not a parent — never her prompt to answer.
  viewer_role: 'nanny',
  viewer_status: 'active',
  carer_display_name: `${LEAKCANARY}-Ada`,
  dismissed: false,
};

async function enT() {
  const locale = (await Bun.file(
    join(__dirname, '../../../i18n/locales/en/inbox.json')
  ).json()) as Record<string, unknown>;
  const lookup = (key: string): string => {
    const path = key.replace(/^common:/, '').split('.');
    let node: unknown = locale;
    for (const part of path) {
      node = (node as Record<string, unknown> | undefined)?.[part];
    }
    return typeof node === 'string' ? node : key;
  };
  return (key: string, opts?: Record<string, string>) =>
    lookup(key).replace(/\{\{(\w+)\}\}/g, (_m, name: string) =>
      String(opts?.[name] ?? '')
    );
}

async function rendered(items: InboxItem[]): Promise<string> {
  const t = await enT();
  return items
    .map(item =>
      [
        titleForItem(item, t, 'UTC'),
        subtitleForItem(item, t, 'UTC', Date.parse(NOW)),
        actionLabelForItem(item, t),
        counterpartOf(item) ?? '',
      ].join(' | ')
    )
    .join('\n');
}

describe('Inbox segments — LEAKCANARY (D-21)', () => {
  for (const role of [SETUP_ROLES.NANNY, SETUP_ROLES.HELPER] as const) {
    it(`a ${role} sees nothing of another carer or another family's prompt in On you, Waiting or Done`, async () => {
      const items = buildInboxItems({
        role,
        currentUserId: ME,
        todayISO: '2026-08-25',
        nowISO: NOW,
        changeRequests: [],
        patterns: [],
        timesheets: otherCarerSheets,
        termsProposals: otherCarerProposals,
        shifts: [],
        householdShifts: [otherCarerShift],
        emergencyContacts: [leakyHousehold],
      });
      const done = buildDoneItems({
        role,
        currentUserId: ME,
        nowISO: NOW,
        timesheets: otherCarerSheets,
        termsProposals: otherCarerProposals,
      });

      for (const bucket of ['on_you', 'on_them'] as const) {
        const rows = items.filter(item => bucketOf(item) === bucket);
        expect(JSON.stringify(rows)).not.toContain(LEAKCANARY);
        expect(await rendered(rows)).not.toContain(LEAKCANARY);
      }
      expect(JSON.stringify(done)).not.toContain(LEAKCANARY);
      expect(await rendered(done)).not.toContain(LEAKCANARY);
    });
  }

  it('the copy renders real words for every new kind (the canary check is not vacuous)', async () => {
    const items = buildInboxItems({
      role: SETUP_ROLES.NANNY,
      currentUserId: OTHER,
      todayISO: '2026-08-25',
      nowISO: NOW,
      changeRequests: [],
      patterns: [],
      timesheets: otherCarerSheets,
    });
    // As the OTHER carer, her own week IS hers — and the canary shows up,
    // proving the assertion above would catch a leak.
    expect(items.map(i => i.kind)).toContain('submitted_week_waiting');
    expect(await rendered(items)).toContain(LEAKCANARY);
  });
});
