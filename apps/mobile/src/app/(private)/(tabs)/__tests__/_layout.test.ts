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

  // docs/design/00-FOUNDATIONS.md §8.5 — no badge dot on any tab. The count
  // lives in the Inbox screen's own lead line, where it can be read.
  it('never puts a badge on a tab', () => {
    expect(layoutSource).not.toContain('tabBarBadge');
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
    expect(es.inbox).toBe('Bandeja de entrada');
    expect(es.hours).toBe('Horas y pago');
  });
});
