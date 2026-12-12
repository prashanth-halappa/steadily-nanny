/**
 * Forgotten clock-in recovery: every new mobile key resolves in BOTH locales
 * to a real string, and es keeps every `{{var}}` en uses. Seeded once, up
 * front, so the parallel UI work never edits the same JSON.
 *
 * `t()` echoes keys in component tests, so this is the only place a missing or
 * misspelled key for this feature fails.
 */
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const localesRoot = join(import.meta.dir, '../locales');

const KEYS = [
  // hours: provenance markers + day summary
  'hours:addedLaterMarker',
  'hours:addedByYouMarker',
  'hours:addedByMarker',
  'hours:daySummaryAdded_one',
  'hours:daySummaryAdded_other',
  // hours: approve dialog + unlogged rows
  'hours:approveDialog.unloggedShifts_one',
  'hours:approveDialog.unloggedShifts_other',
  'hours:addHoursFor',
  'hours:unloggedShiftA11y',
  // hours: paid-week ask + flag prefix
  'hours:thread.askToAddTitle',
  'hours:thread.askToAddPrefill',
  'hours:thread.flagExtraHoursPrefixAddedBy',
  // hours: added-by forks (week approved, then changed)
  'hours:changedAfterApproval.detailAddedByYou',
  'hours:changedAfterApproval.detailAddedBy',
  'hours:changedAfterApproval.detailUnpricedAddedByYou',
  'hours:changedAfterApproval.detailUnpricedAddedBy',
  // hours: added-by forks (week paid, then changed)
  'hours:paidWeek.changedHeadlineAddedByYou',
  'hours:paidWeek.changedHeadlineAddedBy',
  'hours:paidWeek.changedDetailUnpricedAddedByYou',
  'hours:paidWeek.changedDetailUnpricedAddedBy',
  'hours:paidWeek.changedHeadlineNannyAddedBy',
  'hours:paidWeek.changedHeadlineNannyUnpricedAddedBy',
  // today: sheet notes and hints
  'today:missedHours.weekNoteApprovedNanny',
  'today:missedHours.weekNoteApprovedParent',
  'today:missedHours.weekNotePaidParent',
  'today:missedHours.askFamily',
  'today:missedHours.sheetHintParent',
  'today:missedHours.endsNextDay',
  // errors
  'errors:entryNotEditablePaid',
  'errors:termsNotAgreedForCarer',
  'errors:entryOverlapsForCarer',
] as const;

const NOT_ADDED = [
  'errors:entryNotEditablePaidParent',
  'today:missedHours.addedToastReopened',
  'push:week_reopened_by_added_hours',
];

function resolve(locale: string, fullKey: string): unknown {
  const [ns, path] = fullKey.split(':') as [string, string];
  let node: unknown = JSON.parse(
    readFileSync(join(localesRoot, locale, `${ns}.json`), 'utf8')
  );
  for (const part of path.split('.')) {
    if (node === null || typeof node !== 'object') return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return node;
}

const vars = (s: string) =>
  [...new Set([...s.matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map(m => m[1]))].sort();

describe('missed-hours i18n keys', () => {
  for (const key of KEYS) {
    it(`${key} resolves in en and es`, () => {
      const en = resolve('en', key);
      const es = resolve('es', key);
      expect(typeof en).toBe('string');
      expect(typeof es).toBe('string');
      expect((en as string).length).toBeGreaterThan(0);
      expect((es as string).length).toBeGreaterThan(0);
      expect(en).not.toBe(key);
      expect(es).not.toBe(key);
      expect(vars(es as string)).toEqual(vars(en as string));
      expect(en as string).not.toContain('!');
      expect(es as string).not.toContain('!');
    });
  }

  it('does not add the withdrawn keys', () => {
    for (const key of NOT_ADDED) {
      if (key.startsWith('push:')) continue;
      expect(resolve('en', key)).toBeUndefined();
      expect(resolve('es', key)).toBeUndefined();
    }
  });
});
