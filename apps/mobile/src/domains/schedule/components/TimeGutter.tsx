/**
 * @module domains/schedule/components/TimeGutter
 *
 * Direction C's Agenda left column: start over end, beside the card it
 * belongs to. Times come pre-formatted (`formatShiftTime`, locale-aware).
 */
import { View } from 'react-native';
import { Small } from '@/src/components/ui/typography';

export const TIME_GUTTER_WIDTH = 64;

export function TimeGutter({
  start,
  end,
  struck = false,
  testID,
}: {
  start: string;
  end: string;
  /** Cancelled/declined: the times stay readable, crossed out. */
  struck?: boolean;
  testID?: string;
}) {
  const style = struck
    ? ({ textDecorationLine: 'line-through', textAlign: 'right' } as const)
    : ({ textAlign: 'right' } as const);
  return (
    <View
      testID={testID}
      style={{ width: TIME_GUTTER_WIDTH, paddingTop: 12, flexShrink: 0 }}
    >
      <Small
        tabular
        numberOfLines={1}
        className="text-muted-foreground"
        style={style}
      >
        {start}
      </Small>
      <Small
        tabular
        numberOfLines={1}
        className="text-muted-foreground"
        style={style}
      >
        {end}
      </Small>
    </View>
  );
}
