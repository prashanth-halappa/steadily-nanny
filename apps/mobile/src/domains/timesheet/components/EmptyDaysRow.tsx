/**
 * @module domains/timesheet/components/EmptyDaysRow
 * One muted line standing in for a run of days with no hours:
 * `Fri–Sun    No hours    —`.
 */
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Body, MetadataLabel } from '@/src/components/ui/typography';
import { formatDisplayDate } from '../utils/week';
import { weekdayDow } from './TimeEntryDayRow';

interface EmptyDaysRowProps {
  /** ISO `yyyy-mm-dd`. */
  from: string;
  to: string;
  testID?: string;
}

export function EmptyDaysRow({ from, to, testID }: EmptyDaysRowProps) {
  const { t } = useTranslation('hours');
  const weekday = (d: string) => t(`schedule:weekday.${weekdayDow(d)}`);
  const label =
    from === to
      ? `${weekday(from)} ${formatDisplayDate(from)}`
      : t('dayRow.emptyRange', { from: weekday(from), to: weekday(to) });
  return (
    <View
      testID={testID ?? `hours-empty-days-${from}`}
      accessible
      accessibilityLabel={`${label}, ${t('dayRow.noHours')}`}
      className="flex-row items-center gap-3 px-4"
      style={{ minHeight: 44 }}
    >
      <MetadataLabel
        testID="hours-empty-days-label"
        className="text-muted-foreground"
        style={{ minWidth: 52 }}
      >
        {label}
      </MetadataLabel>
      <Body className="min-w-0 flex-1 text-muted-foreground">
        {t('dayRow.noHours')}
      </Body>
      <Body tabular className="text-muted-foreground">
        —
      </Body>
    </View>
  );
}
