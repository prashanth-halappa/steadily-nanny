/**
 * @module domains/inbox/__tests__/inboxItemCopy.directionC.test
 *
 * Words, destinations and the trailing action pill for Direction C's Inbox:
 * the new kinds, the £ on week rows (only when the list carried one) and the
 * short action labels ("Review", never a one-tap "Approve" for money).
 */
import { describe, expect, it } from 'bun:test';
import { join } from 'node:path';
import type { InboxItem } from '../utils/buildInboxItems';
import {
  actionLabelForItem,
  ctaForItem,
  hrefForItem,
  subtitleForItem,
  titleForItem,
} from '../utils/inboxItemCopy';

const ZONE = 'Europe/London';
const calls: { key: string; opts?: Record<string, string> }[] = [];
const t = (key: string, opts?: Record<string, string>) => {
  calls.push({ key, opts });
  return key;
};

const coverAskSent: InboxItem = {
  kind: 'cover_ask_sent',
  id: 'shift-1',
  householdId: 'hh-1',
  carerId: 'c-1',
  carerDisplayName: 'Andrea',
  localDate: '2026-12-18',
  startsAt: '2026-12-18T18:00:00.000Z',
  endsAt: '2026-12-18T21:00:00.000Z',
  createdAt: '2026-12-17T09:00:00.000Z',
  coverAskExpiresAt: '2099-12-18T12:52:00.000Z',
};
const waiting: InboxItem = {
  kind: 'submitted_week_waiting',
  id: 'ts-1',
  householdId: 'hh-1',
  weekStart: '2026-12-07',
  totalMinutes: 1935,
};
const emergency: InboxItem = {
  kind: 'emergency_contact_missing',
  id: 'hh-1',
  householdId: 'hh-1',
  householdName: 'The Ruiz family',
  carerDisplayName: 'Andrea',
};
const approved: InboxItem = {
  kind: 'approved_week',
  id: 'ts-2',
  householdId: 'hh-1',
  weekStart: '2026-11-30',
  approvedAt: '2026-12-08T09:00:00.000Z',
  totalMinutes: 2400,
  carerDisplayName: 'Andrea',
};
const agreed: InboxItem = {
  kind: 'terms_agreed',
  id: 'tp-1',
  householdId: 'hh-1',
  carerId: 'c-1',
  carerDisplayName: 'Andrea',
  agreedAt: '2026-12-10T09:00:00.000Z',
  direction: 'carer',
};
const submitted: InboxItem = {
  kind: 'submitted_week',
  id: 'ts-3',
  householdId: 'hh-1',
  weekStart: '2026-12-07',
  carerDisplayName: 'Andrea',
  totalMinutes: 1935,
};

describe('Direction C kinds — destinations', () => {
  it('cover_ask_sent opens the shift', () => {
    expect(String(hrefForItem(coverAskSent))).toContain('shift-1');
  });
  it('week kinds open the week in Hours, carrying the household', () => {
    for (const item of [waiting, approved]) {
      expect(hrefForItem(item)).toBe(
        `/(private)/(tabs)/hours?weekStart=${
          (item as { weekStart: string }).weekStart
        }&householdId=hh-1`
      );
    }
  });
  it('terms_agreed opens the proposal', () => {
    expect(hrefForItem(agreed)).toBe('/(private)/pay/proposal/tp-1');
  });
});

describe('Direction C kinds — words', () => {
  it('each new kind has its own title, subtitle and cta keys', () => {
    expect(titleForItem(coverAskSent, t, ZONE)).toBe(
      'items.coverAskSent.title'
    );
    expect(subtitleForItem(coverAskSent, t, ZONE)).toBe(
      'items.coverAskSent.subtitle'
    );
    expect(titleForItem(waiting, t, ZONE)).toBe(
      'items.submittedWeekWaiting.title'
    );
    expect(subtitleForItem(waiting, t, ZONE)).toBe(
      'items.submittedWeekWaiting.subtitle'
    );
    expect(subtitleForItem({ ...waiting, totalMinutes: null }, t, ZONE)).toBe(
      'items.submittedWeekWaiting.subtitleNoHours'
    );
    expect(titleForItem(emergency, t, ZONE)).toBe(
      'items.emergencyContactMissing.title'
    );
    expect(titleForItem(approved, t, ZONE)).toBe('items.approvedWeek.title');
    expect(titleForItem(agreed, t, ZONE)).toBe('items.termsAgreed.title');
    expect(titleForItem({ ...agreed, direction: 'parent' }, t, ZONE)).toBe(
      'items.termsAgreed.title'
    );
    for (const item of [coverAskSent, waiting, emergency, approved, agreed]) {
      expect(ctaForItem(item, t)).toMatch(/^items\.\w+\.cta$/);
    }
  });

  it('names no carer on cover_ask_sent the roster cannot name', () => {
    calls.length = 0;
    titleForItem({ ...coverAskSent, carerDisplayName: null }, t, ZONE);
    expect(calls.some(c => c.key === 'items.coverAskSent.carerFallback')).toBe(
      true
    );
  });
});

describe('£ on week rows', () => {
  const earnings = { grossMinor: 58050, currency: 'GBP' };
  it('adds the amount to a week row only when the list carried one', () => {
    expect(subtitleForItem(submitted, t, ZONE)).toBe(
      'items.submittedWeek.subtitle'
    );
    calls.length = 0;
    expect(subtitleForItem({ ...submitted, earnings }, t, ZONE)).toBe(
      'items.submittedWeek.subtitleWithAmount'
    );
    expect(calls.at(-1)?.opts?.amount).toBe('£580.50');
    expect(subtitleForItem({ ...waiting, earnings }, t, ZONE)).toBe(
      'items.submittedWeekWaiting.subtitleWithAmount'
    );
    expect(subtitleForItem({ ...approved, earnings }, t, ZONE)).toBe(
      'items.approvedWeek.subtitleWithAmount'
    );
    expect(subtitleForItem(approved, t, ZONE)).toBe(
      'items.approvedWeek.subtitle'
    );
    expect(
      subtitleForItem(
        {
          kind: 'stale_submitted_week',
          id: 'x',
          householdId: 'hh-1',
          weekStart: '2026-11-02',
          daysAgo: 20,
          totalMinutes: 60,
          earnings,
        },
        t,
        ZONE
      )
    ).toBe('items.staleSubmittedWeek.subtitleWithAmount');
  });
});

describe('action pill', () => {
  it('a money row says Review — never a one-tap Approve', () => {
    expect(actionLabelForItem(submitted, t)).toBe('actions.review');
  });
  it('the missing-number row says Add', () => {
    expect(actionLabelForItem(emergency, t)).toBe('actions.add');
  });
  it('every kind has a short action', () => {
    for (const item of [coverAskSent, waiting, approved, agreed]) {
      expect(actionLabelForItem(item, t)).toMatch(/^actions\.\w+$/);
    }
  });
});

async function locale(language: 'en' | 'es') {
  return Bun.file(
    join(__dirname, `../../../i18n/locales/${language}/inbox.json`)
  ).json();
}

describe('locale', () => {
  it('has every new key in en and es', async () => {
    for (const language of ['en', 'es'] as const) {
      const l = await locale(language);
      for (const k of [
        'coverAskSent',
        'submittedWeekWaiting',
        'emergencyContactMissing',
        'approvedWeek',
        'termsAgreed',
      ]) {
        expect(l.items[k].title).toBeTruthy();
        expect(l.items[k].cta).toBeTruthy();
      }
      for (const a of ['review', 'respond', 'reply', 'open', 'view', 'add']) {
        expect(l.actions[a]).toBeTruthy();
      }
      for (const k of ['onYou', 'onThem', 'onFamily', 'onOthers', 'done']) {
        expect(l.segments[k]).toBeTruthy();
      }
    }
  });

  it('never labels the missing-number row "emergency" (02-VOICE.md)', async () => {
    const en = await locale('en');
    expect(
      JSON.stringify(en.items.emergencyContactMissing).toLowerCase()
    ).not.toContain('emergency');
    const es = await locale('es');
    expect(
      JSON.stringify(es.items.emergencyContactMissing).toLowerCase()
    ).not.toContain('emergencia');
  });

  it('no action label is "Approve"', async () => {
    const en = await locale('en');
    for (const label of Object.values(en.actions) as string[]) {
      expect(label.toLowerCase()).not.toContain('approve');
    }
  });
});
