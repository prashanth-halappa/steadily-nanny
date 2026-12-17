/**
 * @module domains/timesheet/__tests__/HoursHeroBand.test
 *
 * The Hours & pay header (Direction C): the H1, "family · carer", the
 * rate row slot and the week arrows. The figure moved into the status card
 * (`WeekTotal`), the week shape into `WeekShapeRow`, and the lead sentence
 * was removed (owner-approved).
 *
 * i18n is the global key-echo mock (bun.setup.ts), so assertions are on
 * stable keys (`title`, `pastMemberNote`), never on copy.
 */
import { beforeAll, describe, expect, it, mock } from 'bun:test';
import { fireEvent, render, within } from '@testing-library/react-native';
import { Text } from 'react-native';
import type { HoursHeroBandProps } from '../components/HoursHeroBand';

let HoursHeroBand: typeof import('../components/HoursHeroBand').HoursHeroBand;

beforeAll(async () => {
  HoursHeroBand = (await import('../components/HoursHeroBand')).HoursHeroBand;
});

const WEEK_LABEL = '3 – 9 Aug';

function renderBand(overrides: Partial<HoursHeroBandProps> = {}) {
  const props: HoursHeroBandProps = {
    weekRangeLabel: WEEK_LABEL,
    onPreviousWeek: () => {},
    onNextWeek: () => {},
    ...overrides,
  };
  return render(<HoursHeroBand {...props} />);
}

describe('HoursHeroBand — title and week nav', () => {
  it('renders the H1 title and the week label inside the band', () => {
    const { getByTestId } = renderBand();

    const band = getByTestId('hours-hero-band');
    const title = within(band).getByTestId('hours-title');
    expect(title.props['aria-level']).toBe('1');
    expect(title.props.children).toBe('title');
    expect(within(band).getByTestId('hours-week-label').props.children).toBe(
      WEEK_LABEL
    );
  });

  it('fires onPreviousWeek / onNextWeek when the chevrons are pressed', () => {
    const onPreviousWeek = mock(() => {});
    const onNextWeek = mock(() => {});
    const { getByTestId } = renderBand({ onPreviousWeek, onNextWeek });

    fireEvent.press(getByTestId('hours-week-prev'));
    fireEvent.press(getByTestId('hours-week-next'));

    expect(onPreviousWeek).toHaveBeenCalledTimes(1);
    expect(onNextWeek).toHaveBeenCalledTimes(1);
  });

  // Asserted at the prop level, not by pressing: `AnimatedPressable` is a bare
  // host string under the global mock (bun.setup.ts), so `fireEvent.press`
  // fires its `onPress` regardless of `disabled` — a press here would prove
  // nothing either way. On device both the touch and the a11y state are gated
  // by these two props.
  it('respects the disabled flags — dimmed AND marked disabled to a11y', () => {
    const { getByTestId } = renderBand({
      isPreviousDisabled: true,
      isNextDisabled: true,
    });

    const prev = getByTestId('hours-week-prev');
    const next = getByTestId('hours-week-next');
    expect(prev.props.disabled).toBe(true);
    expect(prev.props.accessibilityState?.disabled).toBe(true);
    expect(next.props.disabled).toBe(true);
    expect(next.props.accessibilityState?.disabled).toBe(true);
  });

  it('leaves both chevrons enabled by default', () => {
    const { getByTestId } = renderBand();

    expect(getByTestId('hours-week-prev').props.disabled).toBe(false);
    expect(getByTestId('hours-week-next').props.disabled).toBe(false);
  });
});

// Direction C: the figure lives in the status card now (`WeekTotal`'s
// `hero`, see WeekTotal.statusCard.test.tsx), and the lead sentence is gone
// (owner-approved removal). The band is the header: title, family · carer,
// the rate row slot, and the week arrows.
describe('HoursHeroBand — Direction C header', () => {
  it('no longer renders the figure, the lead line or the week shape', () => {
    const { queryByTestId } = renderBand();
    for (const id of [
      'hours-total',
      'hours-total-skeleton',
      'hours-lead',
      'hours-week-bars',
      'hours-split-track',
      'hours-overtime',
    ]) {
      expect(queryByTestId(id)).toBeNull();
    }
  });

  it('renders the family and the carer as the subtitle', () => {
    const { getByTestId } = renderBand({
      familyName: 'The Ruiz family',
      carerName: 'Andrea',
    });
    expect(getByTestId('hours-family-name').props.children).toBe(
      'The Ruiz family'
    );
    expect(getByTestId('hours-carer-name').props.children).toBe('Andrea');
  });

  it('renders the rate row slot between the subtitle and the week arrows', () => {
    const { getByTestId } = renderBand({
      rateRow: <Text testID="slot-rate">rate</Text>,
    });
    expect(getByTestId('slot-rate')).toBeTruthy();
  });
});

describe('HoursHeroBand — optional lines', () => {
  it("renders the carer's name for the parent view", () => {
    const { getByTestId } = renderBand({ carerName: 'Amara' });

    expect(getByTestId('hours-carer-name').props.children).toBe('Amara');
  });

  it('omits the carer name when none is passed (the nanny sees her own week)', () => {
    expect(renderBand().queryByTestId('hours-carer-name')).toBeNull();
    expect(
      renderBand({ carerName: null }).queryByTestId('hours-carer-name')
    ).toBeNull();
  });

  // A removed member keeps read access; the screen SAYS so rather than just
  // showing her no buttons (screens-hours.md §6).
  it('renders the past-member note when isPastMember', () => {
    const { getByTestId } = renderBand({ isPastMember: true });

    expect(getByTestId('hours-past-member-note').props.children).toBe(
      'pastMemberNote'
    );
  });

  it('omits the past-member note for an active member', () => {
    expect(renderBand().queryByTestId('hours-past-member-note')).toBeNull();
  });
});
