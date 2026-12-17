/**
 * @module domains/timesheet/components/WeekShapeRow
 *
 * Direction C: the week's shape as a slim row under the status card — the
 * per-day `WeekBars` and the worked-vs-scheduled `SplitTrack` (moved out of
 * `HoursHeroBand`, unchanged). Rendered only once the hours have loaded (the
 * caller owns that gate); a week with no hours and no schedule draws nothing.
 */
import { View } from 'react-native';
import { useThemeColors } from '@/lib/design-tokens/useThemeColors';
import { SplitTrack } from '@/src/components/ui/split-track';
import { WeekBars } from '@/src/components/ui/week-bars';

interface WeekShapeRowProps {
  /** Minutes worked per Postgres dow (0=Sunday). */
  dayMinutes: number[];
  /** Rostered minutes for the week, or `null` when there is no schedule. */
  scheduledMinutes: number | null;
  weekStartsOn?: number;
  todayIndex?: number | null;
}

export function WeekShapeRow({
  dayMinutes,
  scheduledMinutes,
  weekStartsOn,
  todayIndex = null,
}: WeekShapeRowProps) {
  const colors = useThemeColors();
  const workedMinutes = dayMinutes.reduce(
    (sum, minutes) => sum + Math.max(0, minutes),
    0
  );
  const rosteredMinutes =
    typeof scheduledMinutes === 'number' && scheduledMinutes > 0
      ? scheduledMinutes
      : null;
  if (workedMinutes === 0 && rosteredMinutes === null) return null;
  return (
    <View testID="hours-week-shape" className="mb-4 gap-2 px-1">
      <WeekBars
        testID="hours-week-bars"
        dayMinutes={dayMinutes}
        weekStartsOn={weekStartsOn}
        todayIndex={todayIndex}
      />
      {rosteredMinutes !== null ? (
        <SplitTrack
          testID="hours-split-track"
          segments={[
            { value: workedMinutes, colour: colors.primary },
            { value: rosteredMinutes, colour: colors.muted },
          ]}
        />
      ) : null}
    </View>
  );
}
