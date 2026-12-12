/**
 * @module TimeRangePicker
 *
 * A start/end 24-hour time picker. The wire format in and out is a nominal
 * "HH:MM" local wall-clock string — NEVER a Date object — because these are
 * shift/pattern times without a fixed date or timezone attached; converting
 * them to Date would reintroduce exactly the timezone drift the shared
 * schema was designed to avoid. Date objects exist only transiently, at the
 * `@react-native-community/datetimepicker` boundary.
 *
 * Invalid ranges (end at or before start) always commit via `onChange`; an
 * inline error is derived from the current `start`/`end` props. Consumers
 * gate Save/submit on validity. The picker never silently swaps values.
 *
 * NOTE ON TEST STRATEGY: `@react-native-community/datetimepicker` ships raw
 * Flow-typed `.js` source (no pre-built dist) that `bun:test`'s parser
 * cannot handle — it fails on `import type {...} from './types'` inside a
 * plain `.js` file — and `mock.module()` cannot prevent that parse attempt
 * (verified: it fails identically whether mocked by bare specifier or by
 * resolved absolute path). So this file cannot be render-tested. Per
 * docs/09-TESTING.md §5 Pattern A, `time-range-picker.test.tsx` falls back
 * to source-inspection for the wiring below, while the pure "HH:MM" logic
 * lives in the dependency-free `time-range-picker.utils.ts` and IS
 * genuinely unit-tested (`time-range-picker.utils.test.ts`).
 */

import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { DateTimeField } from '@/src/components/ui/date-time-field';
import { FieldError } from '@/src/components/ui/field-error';
import { Label } from '@/src/components/ui/typography';
import {
  formatTime,
  isEndAfterStart,
  parseTime,
} from './time-range-picker.utils';

const DEFAULT_TEST_ID = 'time-range-picker';

interface TimeRangePickerProps {
  /** Nominal local wall-clock time, "HH:MM" (24-hour). */
  start: string;
  /** Nominal local wall-clock time, "HH:MM" (24-hour). */
  end: string;
  onChange: (start: string, end: string) => void;
  /**
   * Accept an end earlier than the start (read by the caller as the next
   * day). Equal times are still an error. Default off.
   */
  allowEndBeforeStart?: boolean;
  testID?: string;
}

export function TimeRangePicker({
  start,
  end,
  onChange,
  allowEndBeforeStart = false,
  testID,
}: TimeRangePickerProps) {
  const { t } = useTranslation('common');
  const baseTestID = testID ?? DEFAULT_TEST_ID;
  const rangeError = allowEndBeforeStart
    ? start === end
    : !isEndAfterStart(start, end);

  // The event param's real type lives in the native module's own (untranspilable
  // under bun:test) source — see the module doc comment. We only need `date`.
  const handleStartChange = (_event: unknown, date?: Date) => {
    if (!date) return;
    onChange(formatTime(date), end);
  };

  const handleEndChange = (_event: unknown, date?: Date) => {
    if (!date) return;
    onChange(start, formatTime(date));
  };

  return (
    <View testID={baseTestID}>
      <View className="flex-row items-center gap-3">
        <View className="flex-1">
          <Label className="mb-1">{t('timeRange.start')}</Label>
          <DateTimeField
            testID={`${baseTestID}-start`}
            value={parseTime(start)}
            mode="time"
            is24Hour
            onChange={handleStartChange}
          />
        </View>
        <View className="flex-1">
          <Label className="mb-1">{t('timeRange.end')}</Label>
          <DateTimeField
            testID={`${baseTestID}-end`}
            value={parseTime(end)}
            mode="time"
            is24Hour
            onChange={handleEndChange}
          />
        </View>
      </View>
      {rangeError ? (
        <FieldError testID={`${baseTestID}-error`}>
          {t('timeRange.endAfterStart')}
        </FieldError>
      ) : null}
    </View>
  );
}

export type { TimeRangePickerProps };
