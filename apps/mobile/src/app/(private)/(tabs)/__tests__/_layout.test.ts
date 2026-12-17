/**
 * @module app/(private)/(tabs)/__tests__/_layout.test
 *
 * Source-inspection test (Pattern A, docs/09-TESTING.md §5) — the tab
 * layout pulls in expo-router's native tab navigator, so we assert
 * architectural markers instead of rendering. Covers: all four tabs are
 * wired, the Schedule tab is visible for every role (no href gate), and
 * tab titles are localized via common:tabs.*.
 */
import { beforeAll, describe, expect, it } from 'bun:test';
import { join } from 'node:path';

const layoutPath = join(__dirname, '../_layout.tsx');
let layoutSource: string;

beforeAll(async () => {
  layoutSource = await Bun.file(layoutPath).text();
});

describe('TabsLayout', () => {
  it('wires all four tab screens', () => {
    expect(layoutSource).toContain('name="home"');
    expect(layoutSource).toContain('name="schedule"');
    expect(layoutSource).toContain('name="hours"');
    expect(layoutSource).toContain('name="inbox"');
  });

  // WP-C: Settings is a pushed screen reached from `header-settings`, not a
  // tab. A leftover `Tabs.Screen name="settings"` would render a fifth tab
  // pointing at a route that no longer lives in this group.
  it('has no settings tab — Settings is pushed from the header icon', () => {
    expect(layoutSource).not.toContain('name="settings"');
    expect(layoutSource).not.toContain('tab-settings');
  });

  // docs/design/00-FOUNDATIONS.md §8.5 (Direction C) — ONE badge, on the
  // Inbox tab only, and it is the "On you" count: the same number as the
  // Inbox's On you segment and Today's card. Hidden while loading, on error
  // and at 0 — a count is a fact and is never stated on no evidence.
  it('badges only the Inbox tab, with the On-you count, hidden on loading/error/0', () => {
    expect(layoutSource).toContain('useInboxOnYouCount');
    expect(layoutSource.match(/tabBarBadge:/g)?.length).toBe(1);
    const inboxScreen = layoutSource.slice(
      layoutSource.indexOf('name="inbox"')
    );
    expect(inboxScreen).toContain('tabBarBadge:');
    // `undefined` hides the badge: never 0, never a stale number.
    expect(layoutSource).toMatch(
      /tabBarBadge:\s*onYouCount\s*\?\s*onYouCount\s*:\s*undefined/
    );
  });

  it('does not hide the Schedule tab via href: null (role fork lives in schedule.tsx)', () => {
    // Tab bar buttons strip Expo Router's `href` prop for Pressable typing —
    // that is not a tab-visibility gate. The bug this guards is options-level
    // `href: null` hiding Schedule for some roles.
    expect(layoutSource).not.toMatch(/href:\s*null/);
    expect(layoutSource).not.toContain('canViewParentSchedule');
  });

  it('never redirects a draft household out of the tabs (D-36 §0) — DraftHomeScreen is Today’s body instead', () => {
    expect(layoutSource).not.toContain('Redirect');
  });

  it('localizes tab titles via common:tabs.* keys', () => {
    expect(layoutSource).toContain("useTranslation('common')");
    expect(layoutSource).toContain("t('tabs.today')");
    expect(layoutSource).toContain("t('tabs.schedule')");
    expect(layoutSource).toContain("t('tabs.hours')");
    expect(layoutSource).toContain("t('tabs.inbox')");
  });

  it('names the tabs Inbox and Hours & pay (Direction C), in en and es', async () => {
    const tabs = async (lang: 'en' | 'es') =>
      (
        (await Bun.file(
          join(__dirname, `../../../../i18n/locales/${lang}/common.json`)
        ).json()) as { tabs: Record<string, string> }
      ).tabs;
    const en = await tabs('en');
    const es = await tabs('es');
    expect(en.inbox).toBe('Inbox');
    expect(en.hours).toBe('Hours & pay');
    // "Bandeja de entrada" truncates at 11px in a four-tab bar; the screen
    // title keeps the full phrase.
    expect(es.inbox).toBe('Bandeja');
    expect(es.hours).toBe('Horas y pago');
  });
});
