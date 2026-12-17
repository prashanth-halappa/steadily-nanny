import { beforeAll, describe, expect, it } from 'bun:test';
import { render } from '@testing-library/react-native';

let EmptyDaysRow: typeof import('../components/EmptyDaysRow').EmptyDaysRow;
beforeAll(async () => {
  EmptyDaysRow = (await import('../components/EmptyDaysRow')).EmptyDaysRow;
});

describe('EmptyDaysRow', () => {
  it('renders a range label, no-hours text and a dash', () => {
    const { getByTestId, getByText } = render(
      <EmptyDaysRow from="2026-08-07" to="2026-08-09" />
    );
    expect(getByTestId('hours-empty-days-2026-08-07')).toBeTruthy();
    expect(getByTestId('hours-empty-days-label')).toBeTruthy();
    expect(getByText('dayRow.noHours')).toBeTruthy();
    expect(getByText('—')).toBeTruthy();
  });

  it('a single day uses the day label, not the range key', () => {
    const { getByTestId } = render(
      <EmptyDaysRow from="2026-08-07" to="2026-08-07" testID="x" />
    );
    expect(getByTestId('x')).toBeTruthy();
    expect(
      String(getByTestId('hours-empty-days-label').props.children)
    ).toContain('schedule:weekday.5');
  });
});
