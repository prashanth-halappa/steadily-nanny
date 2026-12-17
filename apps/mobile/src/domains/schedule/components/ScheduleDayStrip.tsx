/**
 * @module domains/schedule/components/ScheduleDayStrip
 *
 * Direction C's seven-day strip under the week nav: weekday, day of month,
 * and one status dot — green when the day's care is confirmed, amber when
 * something is asked or not booked, none when nothing is planned. Display
 * only. `days === null` (loading, error, past member) draws no dots: an
 * unknown day must not read as an empty one.
 */
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Caption, Figure } from '@/src/components/ui/typography';
import { localDateToWeekday } from '@/src/domains/schedule/utils/shiftGrouping';
import type { DayCoverStatus } from '@/src/domains/schedule/utils/weekCoverSummary';
import { useThemeColors } from '~/lib/design-tokens/useThemeColors';

const STATUS_KEY: Record<DayCoverStatus, string> = {
  covered: 'dayStrip.covered',
  attention: 'dayStrip.attention',
  none: 'dayStrip.none',
};

export function ScheduleDayStrip({
  dates,
  statusByDate,
  todayLocalDate,
}: {
  dates: readonly string[];
  statusByDate: ReadonlyMap<string, DayCoverStatus> | null;
  todayLocalDate: string;
}) {
  const { t } = useTranslation('schedule');
  const colors = useThemeColors();
  return (
    <View testID="schedule-day-strip" className="flex-row gap-1">
      {dates.map(date => {
        const isToday = date === todayLocalDate;
        const status = statusByDate?.get(date) ?? null;
        const dotColour =
          status === 'covered'
            ? colors.success
            : status === 'attention'
              ? colors.warningStrong
              : null;
        const weekday = t(`weekdayShort.${localDateToWeekday(date)}`);
        const ink = isToday ? colors.primaryForeground : undefined;
        return (
          <View
            key={date}
            testID={`schedule-day-strip-${date}`}
            accessibilityLabel={
              status ? `${weekday} ${t(STATUS_KEY[status])}` : weekday
            }
            className="flex-1 items-center rounded-cell py-2"
            style={isToday ? { backgroundColor: colors.primary } : undefined}
          >
            <Caption
              className={isToday ? undefined : 'text-muted-foreground'}
              style={ink ? { color: ink } : undefined}
            >
              {weekday}
            </Caption>
            <Figure
              weight="bold"
              tabular
              style={ink ? { color: ink } : undefined}
            >
              {String(Number(date.slice(8, 10)))}
            </Figure>
            <View
              testID={dotColour ? `schedule-day-strip-dot-${date}` : undefined}
              style={{
                marginTop: 4,
                width: 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: dotColour
                  ? isToday
                    ? colors.primaryForeground
                    : dotColour
                  : 'transparent',
              }}
            />
          </View>
        );
      })}
    </View>
  );
}
