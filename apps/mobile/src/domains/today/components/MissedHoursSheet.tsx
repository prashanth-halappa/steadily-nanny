/**
 * @module domains/today/components/MissedHoursSheet
 *
 * The sheet half of forgotten-clock-in recovery: a date, a start/end
 * `TimeRangePicker` (never free-text HH:MM — same pattern `ExtraShiftScreen`
 * uses), an optional note, then submit via `useCreateRetroactiveEntry`.
 * GOLDEN: `BottomSheetBase`, never a bare RN `Modal` (GOLDEN-FIXES #1).
 *
 * Split out of `AddMissedHoursCard` so its two triggers — the general
 * weekly CTA down in "This week", and `ClockInCard`'s specific
 * already-ended-shift prompt — open the SAME sheet instead of one each.
 * `initialDate`/`initialStart`/`initialEnd` are each caller's best guess
 * (today + 09:00–17:00 for the general case, the shift's own scheduled
 * window for the specific one) — never submitted as-is. "We record what
 * happened, not what was planned" (`today:clockInHint`) applies here too:
 * every field stays editable, and only what she confirms or types is sent.
 *
 * Optional props widen it for the Hours screen without touching Today's two
 * callers: `shiftId` (sent only while the date is still the prefilled one),
 * `minimumDate`, `onBehalfOf` (a PARENT adding for the nanny — submits
 * through `useCreateEntryForCarer`), `onAskFamily` (the nanny's way forward
 * when the week is already paid), `weekNote` (what adding will do to the
 * week, stated before submit) and `familyName` (for the ask button label).
 *
 * `AddMissedHoursCard` keeps its own gating (`showCta`) and trigger button;
 * this owns only what happens once the sheet is open.
 *
 * Mounted only while open (both callers gate the JSX the same way): RN's
 * `Modal` keeps its children in the tree regardless of its own `visible`
 * prop, so the caller unmounting this component — not just flipping a prop
 * — is what actually removes the sheet's contents from the tree when
 * closed. `visible` therefore defaults to `true`. The one exception is a
 * caller handing off to ANOTHER sheet (`onAskFamily`): it passes
 * `visible={false}` and unmounts later, because unmounting a presented iOS
 * Modal in the tick another presents strands the second one.
 */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { BottomSheetBase } from '@/src/components/custom/BottomSheetBase';
import { Button } from '@/src/components/ui/button';
import { DateTimeField } from '@/src/components/ui/date-time-field';
import { LoadingButton } from '@/src/components/ui/loading-button';
import { Textarea } from '@/src/components/ui/textarea';
import { TimeRangePicker } from '@/src/components/ui/time-range-picker';
import { Body, MetadataLabel, Small } from '@/src/components/ui/typography';
import {
  formatDate,
  parseDate,
} from '@/src/domains/timeOff/components/TimeOffDateRangePicker.utils';
import { describeTimeEntryWriteError } from '@/src/domains/timesheet/utils/timeEntryWriteError';
import {
  getTimeEntryEditErrorKey,
  isWeekPaidError,
} from '@/src/hooks/mutations/timeEntryMutationUtils';
import { useCreateEntryForCarer } from '@/src/hooks/mutations/useCreateEntryForCarer';
import { useCreateRetroactiveEntry } from '@/src/hooks/mutations/useCreateRetroactiveEntry';
import { localDateInZone } from '@/src/lib/localDate';
import { useIsOnline } from '@/src/lib/network';
import { shiftInstantsFromWallClock } from '@/src/lib/wallClock';

/** What she had typed — handed to `onAskFamily` so nothing is retyped. */
export interface MissedHoursDraft {
  date: string;
  start: string;
  end: string;
  note: string;
}

interface MissedHoursSheetProps {
  householdId: string;
  /** Household IANA zone — never the device's (GOLDEN-FIXES #21 bug class). */
  timeZone: string;
  onDismiss: () => void;
  /** Default `true`. `false` only while handing off to another sheet. */
  visible?: boolean;
  /** Household-local `yyyy-mm-dd` — a starting draft, not a submitted fact. */
  initialDate: string;
  /** `HH:MM`, household-local — a starting draft, not a submitted fact. */
  initialStart: string;
  /** `HH:MM`, household-local — a starting draft, not a submitted fact. */
  initialEnd: string;
  /** The shift these hours are for. Sent only while the date is unchanged. */
  shiftId?: string;
  /** Earliest pickable date, household-local `yyyy-mm-dd`. */
  minimumDate?: string;
  /** Latest pickable date, household-local `yyyy-mm-dd`; never later than today. */
  maximumDate?: string;
  /** A parent adding for the nanny instead of the nanny adding her own. */
  onBehalfOf?: { carerId: string; carerName: string };
  /** Offered after a paid-week refusal (never in on-behalf mode). */
  onAskFamily?: (draft: MissedHoursDraft) => void;
  /** Label noun for the ask button; defaults to "the family". */
  familyName?: string;
  /** What adding hours will do to the week, stated above submit. */
  weekNote?: string | null;
}

interface SubmitArgs {
  clock_in_at: string;
  clock_out_at: string;
  note?: string;
  shift_id?: string;
}

type SheetProps = MissedHoursSheetProps;

/**
 * Each mode owns its mutation hook (hooks can't be conditional, and Today's
 * callers render with no on-behalf wiring at all).
 */
export function MissedHoursSheet(props: MissedHoursSheetProps) {
  return props.onBehalfOf ? (
    <OnBehalfSheet {...props} />
  ) : (
    <OwnSheet {...props} />
  );
}

function OwnSheet(props: SheetProps) {
  const mutation = useCreateRetroactiveEntry();
  return (
    <SheetBody
      {...props}
      isPending={mutation.isPending}
      submit={args =>
        mutation.mutateAsync({ household_id: props.householdId, ...args })
      }
    />
  );
}

function OnBehalfSheet(props: SheetProps) {
  const mutation = useCreateEntryForCarer();
  const carerId = props.onBehalfOf?.carerId ?? '';
  return (
    <SheetBody
      {...props}
      isPending={mutation.isPending}
      submit={args =>
        mutation.mutateAsync({
          householdId: props.householdId,
          entry: { carer_id: carerId, ...args },
        })
      }
    />
  );
}

function SheetBody({
  householdId: _householdId,
  timeZone,
  onDismiss,
  visible = true,
  initialDate,
  initialStart,
  initialEnd,
  shiftId,
  minimumDate,
  maximumDate,
  onBehalfOf,
  onAskFamily,
  familyName,
  weekNote,
  isPending,
  submit,
}: SheetProps & {
  isPending: boolean;
  submit: (args: SubmitArgs) => Promise<unknown>;
}) {
  const { t } = useTranslation('today');
  const { t: tErrors } = useTranslation('errors');
  const { t: tCommon } = useTranslation('common');
  const isOnline = useIsOnline();
  const today = localDateInZone(timeZone);
  // Hoisted out of the t() args: the key extractor reads a nested tCommon()
  // call as a `today` key.
  const askFamilyName = familyName ?? tCommon('theFamily');

  const [date, setDate] = useState(initialDate);
  const [start, setStart] = useState(initialStart);
  const [end, setEnd] = useState(initialEnd);
  const [note, setNote] = useState('');
  const [refusal, setRefusal] = useState<{
    message: string;
    paid: boolean;
  } | null>(null);

  // A finish earlier than the start is the next day (the rule
  // `shiftInstantsFromWallClock` applies); only equal times are meaningless.
  // The server's 16h and week-crossing guards still decide the rest.
  const isRangeValid = end !== start;
  const endsNextDay = end < start;

  const handleDateChange = (_event: unknown, next?: Date) => {
    if (!next) return;
    setDate(formatDate(next));
  };

  const handleSubmit = () => {
    if (isPending) return;
    setRefusal(null);
    const { starts_at, ends_at } = shiftInstantsFromWallClock(
      date,
      start,
      end,
      timeZone
    );
    const trimmedNote = note.trim();
    submit({
      clock_in_at: starts_at,
      clock_out_at: ends_at,
      ...(trimmedNote ? { note: trimmedNote } : {}),
      // A shift id must never ride on an entry for another day.
      ...(shiftId && date === initialDate ? { shift_id: shiftId } : {}),
    })
      .then(onDismiss)
      // An overlap names the clashing entry's day and range; everything else
      // gets its specific copy. No "open that entry" action — this sheet
      // has no entry list to open one from, unlike NannyWeekView.
      .catch((error: unknown) => {
        const key = onBehalfOf
          ? getTimeEntryEditErrorKey(error, { onBehalf: true })
          : undefined;
        const parentKey =
          key === 'errors:termsNotAgreedForCarer' ||
          key === 'errors:entryOverlapsForCarer'
            ? key
            : undefined;
        setRefusal({
          message: parentKey
            ? tErrors(parentKey, { name: onBehalfOf?.carerName })
            : describeTimeEntryWriteError(error, tErrors, timeZone, isOnline)
                .message,
          paid: !onBehalfOf && isWeekPaidError(error),
        });
      });
  };

  return (
    <BottomSheetBase
      sheetId="today-missed-hours"
      visible={visible}
      onDismiss={onDismiss}
      testID="today-missed-hours-sheet"
      fitContent
      showCloseButton
    >
      <View className="gap-4 px-6 pb-4">
        <Body className="text-muted-foreground">
          {onBehalfOf
            ? t('missedHours.sheetHintParent', { name: onBehalfOf.carerName })
            : t('missedHours.sheetHint')}
        </Body>
        <MetadataLabel className="text-muted-foreground">
          {t('missedHours.dateLabel')}
        </MetadataLabel>
        <DateTimeField
          testID="today-missed-hours-date"
          mode="date"
          value={parseDate(date)}
          onChange={handleDateChange}
          maximumDate={parseDate(
            maximumDate && maximumDate < today ? maximumDate : today
          )}
          minimumDate={minimumDate ? parseDate(minimumDate) : undefined}
        />
        <TimeRangePicker
          testID="today-missed-hours-times"
          allowEndBeforeStart
          start={start}
          end={end}
          onChange={(nextStart, nextEnd) => {
            setStart(nextStart);
            setEnd(nextEnd);
          }}
        />
        {endsNextDay ? (
          <Small
            testID="today-missed-hours-next-day"
            className="text-muted-foreground"
          >
            {t('missedHours.endsNextDay')}
          </Small>
        ) : null}
        <Textarea
          testID="today-missed-hours-note"
          accessibilityLabel={t('missedHours.noteLabel')}
          value={note}
          onChangeText={setNote}
          placeholder={t('missedHours.notePlaceholder')}
        />
        {refusal ? (
          <Small
            testID="today-missed-hours-error"
            className="text-error-inline-text"
          >
            {refusal.message}
          </Small>
        ) : null}
        {refusal?.paid && onAskFamily ? (
          <Button
            testID="today-missed-hours-ask"
            variant="outline"
            onPress={() => onAskFamily({ date, start, end, note: note.trim() })}
          >
            <Small>
              {t('missedHours.askFamily', {
                family: askFamilyName,
              })}
            </Small>
          </Button>
        ) : null}
        {weekNote ? (
          <Small
            testID="today-missed-hours-week-note"
            className="text-muted-strong"
          >
            {weekNote}
          </Small>
        ) : null}
        <LoadingButton
          testID="today-missed-hours-submit"
          label={t('missedHours.submit')}
          isLoading={isPending}
          disabled={!isRangeValid}
          onPress={handleSubmit}
        />
      </View>
    </BottomSheetBase>
  );
}
