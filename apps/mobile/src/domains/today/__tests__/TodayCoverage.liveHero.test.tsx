/**
 * @module domains/today/__tests__/TodayCoverage.liveHero
 *
 * Direction C's parent status hero: "Andrea is with Nia" / "since 8:02 ·
 * until 17:00", on the apricot `live` card only (apricot = a running clock).
 * No elapsed timer for the parent. `buildPlanLines` carries the live shift's
 * child ids so the hero can name the children.
 */
import { beforeAll, describe, expect, it, mock } from 'bun:test';
import { render } from '@testing-library/react-native';

let PlanLineView: typeof import('../components/TodayCoverage').PlanLineView;
let buildPlanLines: typeof import('../hooks/useTodayCoverage').buildPlanLines;

beforeAll(async () => {
  mock.module('react-i18next', () => ({
    useTranslation: (ns: string) => ({
      t: (key: string, options?: Record<string, unknown>) =>
        options ? `${ns}:${key}::${JSON.stringify(options)}` : `${ns}:${key}`,
      i18n: { language: 'en', changeLanguage: mock(() => Promise.resolve()) },
    }),
    Trans: ({ children }: { children: unknown }) => children,
    initReactI18next: { type: '3rdParty', init: mock() },
  }));
  PlanLineView = (await import('../components/TodayCoverage')).PlanLineView;
  buildPlanLines = (await import('../hooks/useTodayCoverage')).buildPlanLines;
});

const LIVE = {
  key: 'shift-carer-1',
  name: 'Andrea',
  kind: 'live' as const,
  confirmation: null,
  detail: '',
  shiftId: 'shift-1',
  startsAt: '2026-12-17T08:02:00.000Z',
  endsAt: '2026-12-17T17:00:00.000Z',
  childIds: ['child-1'],
};

describe('parent live hero', () => {
  it('names the carer and the children, with since and until', () => {
    const tree = render(
      <PlanLineView
        line={LIVE}
        timeZone="UTC"
        childNameFor={id => (id === 'child-1' ? 'Nia' : '')}
      />
    );
    const json = JSON.stringify(tree.toJSON());
    expect(json).toContain('today:coverage.plan.isWith');
    expect(json).toContain('Andrea');
    expect(json).toContain('Nia');
    expect(json).toContain('today:coverage.plan.sinceUntil');
    // Keeps its testIDs (dot + line).
    expect(tree.getByTestId('today-coverage-plan-shift-1')).toBeTruthy();
    expect(tree.getByTestId('today-coverage-plan-shift-1-dot')).toBeTruthy();
    // No running timer on the parent side.
    expect(tree.queryByTestId('today-live-timer')).toBeNull();
  });

  it('says only who is here when no child name resolves', () => {
    const tree = render(
      <PlanLineView line={LIVE} timeZone="UTC" childNameFor={() => ''} />
    );
    const json = JSON.stringify(tree.toJSON());
    expect(json).toContain('today:coverage.plan.isHere');
    expect(json).not.toContain('isWith');
  });

  it('drops the until half when the shift has no end', () => {
    const tree = render(
      <PlanLineView
        line={{ ...LIVE, endsAt: undefined }}
        timeZone="UTC"
        childNameFor={() => 'Nia'}
      />
    );
    expect(JSON.stringify(tree.toJSON())).toContain(
      'today:coverage.plan.sinceOnly'
    );
  });
});

describe('buildPlanLines', () => {
  it('carries the picked shift’s child ids', () => {
    const now = Date.parse('2026-12-17T10:00:00.000Z');
    const lines = buildPlanLines(
      [{ key: 'shift-carer-1', name: 'Andrea', kind: 'live', detail: '' }],
      [
        {
          id: 'shift-1',
          carer_id: 'carer-1',
          kind: 'regular',
          status: 'confirmed',
          local_date: '2026-12-17',
          starts_at: '2026-12-17T08:00:00.000Z',
          ends_at: '2026-12-17T17:00:00.000Z',
          shift_children: [{ child_id: 'child-1' }, { child_id: 'child-2' }],
        },
      ] as never,
      '2026-12-17',
      now
    );
    expect(lines[0]?.childIds).toEqual(['child-1', 'child-2']);
  });
});
