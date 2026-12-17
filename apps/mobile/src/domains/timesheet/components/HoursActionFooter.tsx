/**
 * @module domains/timesheet/components/HoursActionFooter
 *
 * Direction C's sticky parent footer on Hours & pay: [Ask <carer>]
 * [Approve £X] side by side, swapped by week state in `ParentWeekView`.
 * Presentational — the caller owns every handler, dialog and gate (Approve
 * still opens `ApproveWeekDialog`).
 *
 * IN-FLOW, not absolute: it is the last child of the screen's column, under
 * the list, and the tab bar is in-flow beneath it (bottom-tabs lays the scene
 * out ABOVE the bar). So it can never sit over a row — Maestro's
 * a11y-tree visibility cannot tap "through" it onto content underneath.
 *
 * Labels take the button variant's colour (GOLDEN-FIXES #33), never a
 * hand-written text class.
 */
import { View } from 'react-native';
import { useElevation } from '@/lib/design-tokens/elevation';
import { Button } from '@/src/components/ui/button';
import { Text } from '@/src/components/ui/text';
import { Caption, Small } from '@/src/components/ui/typography';

export interface HoursFooterAction {
  testID: string;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  /** "Who hears this" — `${testID}-recipient`. */
  recipient?: string | null;
}

interface HoursActionFooterProps {
  /** Why the primary is unavailable, or who the week waits on. */
  note?: string | null;
  secondary?: HoursFooterAction | null;
  primary?: HoursFooterAction | null;
}

export function HoursActionFooter({
  note = null,
  secondary = null,
  primary = null,
}: HoursActionFooterProps) {
  const elevation = useElevation();
  if (!secondary && !primary) return null;
  const recipients = [secondary, primary].filter(
    (action): action is HoursFooterAction => !!action?.recipient
  );
  return (
    <View
      testID="hours-action-footer"
      className="gap-2 bg-background px-5 pb-3 pt-3"
      style={elevation.row}
    >
      {note ? (
        <Small testID="hours-approve-waiting" className="text-muted-strong">
          {note}
        </Small>
      ) : null}
      <View className="flex-row gap-2.5">
        {secondary ? (
          <Button
            testID={secondary.testID}
            variant="secondary"
            size="lg"
            disabled={secondary.disabled}
            onPress={secondary.onPress}
          >
            <Text numberOfLines={1}>{secondary.label}</Text>
          </Button>
        ) : null}
        {primary ? (
          <View className="flex-1">
            <Button
              testID={primary.testID}
              size="lg"
              disabled={primary.disabled}
              onPress={primary.onPress}
            >
              <Text numberOfLines={1}>{primary.label}</Text>
            </Button>
          </View>
        ) : null}
      </View>
      {recipients.map(action => (
        <Caption
          key={action.testID}
          testID={`${action.testID}-recipient`}
          className="text-muted-strong"
        >
          {action.recipient}
        </Caption>
      ))}
    </View>
  );
}
