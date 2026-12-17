/**
 * @module domains/timesheet/__tests__/WeekShapeRow.test
 *
 * Direction C keeps the week's shape — per-day bars and worked-vs-scheduled
 * track — as a slim row under the status card (moved out of the hero band).
 */
import { beforeAll, describe, expect, it } from 'bun:test';
import { render } from '@testing-library/react-native';

let WeekShapeRow: typeof import('../components/WeekShapeRow').WeekShapeRow;

beforeAll(async () => {
  WeekShapeRow = (await import('../components/WeekShapeRow')).WeekShapeRow;
});

const mondayHeavy = [0, 480, 0, 240, 0, 0, 0];

describe('WeekShapeRow', () => {
  it('renders the week bars', () => {
    const { getByTestId, queryByTestId } = render(
      <WeekShapeRow dayMinutes={mondayHeavy} scheduledMinutes={null} />
    );
    expect(getByTestId('hours-week-bars')).toBeTruthy();
    expect(queryByTestId('hours-split-track')).toBeNull();
  });

  it('renders the split track when there is a schedule', () => {
    const { getByTestId } = render(
      <WeekShapeRow dayMinutes={mondayHeavy} scheduledMinutes={480} />
    );
    expect(getByTestId('hours-split-track')).toBeTruthy();
  });

  it('renders nothing for a week with no hours and no schedule', () => {
    const { toJSON } = render(
      <WeekShapeRow
        dayMinutes={[0, 0, 0, 0, 0, 0, 0]}
        scheduledMinutes={null}
      />
    );
    expect(toJSON()).toBeNull();
  });
});
