/**
 * @module domains/timesheet/components/NannyWeekView
 * A nanny's own week: per-day hours plus a plainly-stated total (and
 * overtime delta against what was scheduled, when known). Hours only — no
 * payments here.
 *
 * Daylight UX P0-2 — this is where the correction path lives, because it's
 * the screen a carer is on when she notices a wrong figure. It reuses
 * `ClockOutSheet` in edit mode rather than growing a second sheet: the live
 * summary that shows the recorded total before it's written must have one
 * implementation.
 *
 * Daylight P0-5 — the biggest trust gap this pass found: the person whose
 * pay it is could not see whether her week was open, submitted, queried or
 * approved (`WeekTotal` used to be called here with `showStatusPill={false}`).
 * She now gets the same StatusPill the parent's card used to show, worded
 * from her own side of the conversation (`WeekTotal`'s `timesheetPillLabel`
 * role fork), plus — once approved — an appreciation line naming the
 * household and the date, and the gross, that WeekTotal itself omits rather
 * than fabricates when the total isn't known (docs/11-MONEY.md).
 *

 * TIER0-CX-SPEC.md §6.1/§7 (Phase 4, additive): the footer also carries her
 * "Add an expense" quick-add + own status list, and — before that, per §7's
 * fixed statement order (item 3, after day rows) — the Reimbursements card
 * when the week has approved claims. Reimbursements are NOT wages
 * (docs/11-MONEY.md §6): they render in their own card, visually and
 * semantically separate from the money line above.
 *
 * There is no submit act by design (timesheet.schema.ts). Once her last
 * scheduled shift of the current week has ended and she has hours, a
 * `ReceiptCard` sits directly under `WeekTotal` as her closing beat. It
 * does not fire on an approved week — the appreciation block owns that.
 *
 * 3-T1 / M12 (`docs/design/attention-and-notifications.md` §3.1): she can
 * open a conversation too. `WeekQueryThread` sits under that receipt (or
 * under `WeekTotal` when there is none), and "This doesn't look right"
 * under the money card opens the same composer on a `submitted` or
 * `approved` week. It changes NO status, blocks nothing, and edits no
 * money — it writes one message on an append-only log. The copy is
 * deliberately unloaded: not "Dispute", not "Raise an issue".
 *
 * `queried` is NOT a read-only state here, and must never become one — only
 * `approved` is. Correcting the day IS how a query resolves (D16): she fixes
 * Thursday, the roll-up returns the week to `submitted`, the parent
 * approves. A thread that lets her argue but not correct the record is P1
 * with extra steps.
 */
import { FlashList } from '@shopify/flash-list';
import type { Payment } from '@steadily-nanny/shared-types/schemas/payment.schema';
import type { Shift } from '@steadily-nanny/shared-types/schemas/shift.schema';
import type { Href } from 'expo-router';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { SCREEN_CONTENT_STYLE } from '@/lib/design-tokens';
import { usePullToRefresh } from '@/lib/layout/usePullToRefresh';
import { useTabBarScrollPadding } from '@/lib/layout/useTabBarScrollPadding';
import { ErrorState } from '@/src/components/custom/ErrorState';
import { Button } from '@/src/components/ui/button';
import { ReceiptCard } from '@/src/components/ui/receipt-card';
import { Text } from '@/src/components/ui/text';
import { Caption, Small } from '@/src/components/ui/typography';
import { ExpenseAddSheet } from '@/src/domains/expenses/components/ExpenseAddSheet';
import { ExpensesListCard } from '@/src/domains/expenses/components/ExpensesListCard';
import { ReimbursementsCard } from '@/src/domains/expenses/components/ReimbursementsCard';
import type {
  CreateExpenseRequest,
  Expense,
} from '@/src/domains/expenses/types';
import { PayRateRow } from '@/src/domains/pay/components/PayRateRow';
import { resolveMemberDisplayName } from '@/src/domains/schedule/utils/memberDisplayName';
import {
  ClockOutSheet,
  type ClockOutSheetSubmitInput,
} from '@/src/domains/today/components/ClockOutSheet';
import {
  type MissedHoursDraft,
  MissedHoursSheet,
} from '@/src/domains/today/components/MissedHoursSheet';
import { useAddTimesheetThreadMessage } from '@/src/hooks/mutations/useAddTimesheetThreadMessage';
import { useCreateExpense } from '@/src/hooks/mutations/useCreateExpense';
import { useUpdateExpense } from '@/src/hooks/mutations/useUpdateExpense';
import { useUpdateTimeEntry } from '@/src/hooks/mutations/useUpdateTimeEntry';
import { useVoidTimeEntry } from '@/src/hooks/mutations/useVoidTimeEntry';
import { useWithdrawExpense } from '@/src/hooks/mutations/useWithdrawExpense';
import { useActiveHousehold } from '@/src/hooks/queries/useActiveHousehold';
import { useCurrentPayArrangement } from '@/src/hooks/queries/useCurrentPayArrangement';
import { useHouseholdMembers } from '@/src/hooks/queries/useHouseholdMembers';
import { usePayments } from '@/src/hooks/queries/usePayments';
import { useReimbursementSettlements } from '@/src/hooks/queries/useReimbursementSettlements';
import { useShiftsRange } from '@/src/hooks/queries/useShiftsRange';
import { useTimesheetThread } from '@/src/hooks/queries/useTimesheetThread';
import { useWeekExpenses } from '@/src/hooks/queries/useWeekExpenses';
import { useWeekPayDueDate } from '@/src/hooks/queries/useWeekPayDueDate';
import { useWeekTimeEntries } from '@/src/hooks/queries/useWeekTimeEntries';
import { useWeekTimesheet } from '@/src/hooks/queries/useWeekTimesheet';
import { shortZoneLabel } from '@/src/lib/displayTime';
import { getLocalizedErrorMessage } from '@/src/lib/errorLocalization';
import { addLocalDays, localDateInZone } from '@/src/lib/localDate';
import { formatMoney } from '@/src/lib/money';
import { useIsOnline } from '@/src/lib/network';
import { showSuccessToast } from '@/src/lib/toast';
import { utcIsoToWallClockHHMM, wallClockToUtcIso } from '@/src/lib/wallClock';
import { useAuthStore } from '@/src/store/auth';
import type { TimeEntry } from '../types';
import { defaultAddHoursDraft } from '../utils/addHoursDraft';
import { collapseEmptyDays } from '../utils/collapseEmptyDays';
import {
  formatClockTime,
  formatDuration,
  formatOvertimeDelta,
} from '../utils/duration';
import {
  formatEarningsDuration,
  formatEarningsLongDate,
  formatEarningsSpanDate,
} from '../utils/earningsFormat';
import { lateEntriesAddedBy } from '../utils/entryEdited';
import { scheduledMinutesFor, sumEntryMinutes } from '../utils/entryMinutes';
import { lastHoursAddedAt } from '../utils/lastHoursAdded';
import { derivePaidState, deriveReopenedPaidState } from '../utils/paidState';
import { useReopenedNotice } from '../utils/reopenedNotice';
import { describeTimeEntryWriteError } from '../utils/timeEntryWriteError';
import {
  findUncoveredShiftById,
  shiftsOnEmptyDays,
} from '../utils/unloggedShifts';
import { DEFAULT_WEEK_STARTS_ON } from '../utils/week';
import { weekClosedReceipt } from '../utils/weekClosed';
import { weekProgress } from '../utils/weekProgress';
import { EarningsBreakdownSheet } from './EarningsBreakdownSheet';
import { EmptyDaysRow } from './EmptyDaysRow';
import { HoursHeroBand } from './HoursHeroBand';
import { HoursWeekSkeleton } from './HoursWeekSkeleton';
import { PaymentDetailSheet } from './PaymentDetailSheet';
import { PaymentsEntryRow } from './PaymentsEntryRow';
import { QueryNoteSheet } from './QueryNoteSheet';
import { TimeEntryDayRow } from './TimeEntryDayRow';
import { VoidEntryDialog } from './VoidEntryDialog';
import { WeekExportAction } from './WeekExportAction';
import { WeekMoneyCard } from './WeekMoneyCard';
import { WeekQueryThread } from './WeekQueryThread';
import { WeekShapeRow } from './WeekShapeRow';
import { WeekTotal } from './WeekTotal';

/** Set by `HoursScreen` each time a missed-hours push is consumed. A nonce,
 * like `openBreakdownSignal`, so a repeat push for the same shift re-fires. */
export interface OpenAddHoursSignal {
  shiftId: string;
  weekStart: string;
  nonce: number;
}

interface NannyWeekViewProps {
  householdId: string;
  weekStartISO: string;
  weekDates: string[];
  weekRangeLabel: string;
  nowMs: number;
  /** Household IANA zone — forwarded to `TimeEntryDayRow` for zone-aware
   * clock times (GOLDEN-FIXES #21 bug class). */
  timeZone: string;
  /** D15 week nav, owned by `HoursScreen` — forwarded straight to `WeekTotal`. */
  onPreviousWeek: () => void;
  onNextWeek: () => void;
  isNextWeekDisabled: boolean;
  isPreviousWeekDisabled: boolean;
  /** Her membership in this household is `removed` — she keeps the hours and
   * pay she accrued here, but every write is gone: no correction sheet, no
   * expense add/edit/withdraw. Owned by `HoursScreen`, which reads
   * `useIsOnboarded().isPastMember`. */
  readOnly?: boolean;
  /** Same fact as `readOnly` for a carer today, named for what the hero
   * band says about it ("your record stays here") rather than for what it
   * hides. */
  isPastMember?: boolean;
  /** Bumped by `HoursScreen` each time it consumes a `breakdown=1` deep
   * link (a payment's "For the week" row). A nonce, not a boolean: a SECOND
   * payment opened later must re-open the breakdown, and a flag already
   * sitting at `true` would swallow that. */
  openBreakdownSignal?: number;
  /** Bumped by `HoursScreen` when it consumes a missed-hours push: open the
   * add sheet prefilled from that shift, once per nonce, if it is still
   * unlogged and the week can take it. */
  openAddHoursSignal?: OpenAddHoursSignal | null;
}

export function NannyWeekView({
  householdId,
  weekStartISO,
  weekDates,
  weekRangeLabel,
  nowMs,
  timeZone,
  onPreviousWeek,
  onNextWeek,
  isNextWeekDisabled,
  isPreviousWeekDisabled,
  readOnly = false,
  isPastMember = false,
  openBreakdownSignal = 0,
  openAddHoursSignal = null,
}: NannyWeekViewProps) {
  const { t } = useTranslation('hours');
  const { t: tCommon } = useTranslation('common');
  const { t: tExpenses } = useTranslation('expenses');
  const { t: tErrors } = useTranslation('errors');
  const { t: tSchedule } = useTranslation('schedule');
  const { t: tToday } = useTranslation('today');
  const router = useRouter();
  // Same tab-bar dead-zone fix as Settings (BUG1) — the Hours tab's
  // FlashList needs the same real clearance a fixed magic number can't give.
  const tabBarScrollPadding = useTabBarScrollPadding();
  const { refreshing, onRefresh } = usePullToRefresh();
  const currentUserId = useAuthStore(s => s.user?.id ?? null);
  // Daylight P0-5: the household name for the approved appreciation line
  // ("Approved by the Smiths on..."). Reads the same SINGLE CHOKE POINT
  // `HoursScreen` already resolved `householdId` from — a cache hit, not a
  // second request — rather than threading a new prop through a file this
  // task doesn't own.
  const activeHousehold = useActiveHousehold();
  // Declared up here with the hooks, not beside its first use below: the
  // due-date hook needs it, and this component early-returns on loading and
  // on error long before that point.
  const weekStartsOn =
    activeHousehold.household?.week_starts_on ?? DEFAULT_WEEK_STARTS_ON;
  const entriesQuery = useWeekTimeEntries(householdId, weekStartISO);
  const timesheetQuery = useWeekTimesheet(householdId, weekStartISO);
  // WP-F: the SAME due date the paying family reads, off the same
  // arrangement — presentation only, three-valued. See the hook's doc.
  const dueDate = useWeekPayDueDate({
    householdId,
    carerId: currentUserId,
    weekStartISO,
    weekEndISO: weekDates[weekDates.length - 1] ?? weekStartISO,
    weekStartsOn,
  });
  // Inclusive weekDates[0]..weekDates[6] as a [from, to) instant range —
  // `useShiftsRange` 400s on a plain YYYY-MM-DD.
  const weekFromDate = weekDates[0] ?? weekStartISO;
  const weekLastDate = weekDates[6] ?? weekFromDate;
  const shiftsQuery = useShiftsRange(
    householdId,
    wallClockToUtcIso(weekFromDate, '00:00', timeZone),
    wallClockToUtcIso(addLocalDays(weekLastDate, 1), '00:00', timeZone)
  );
  const expensesQuery = useWeekExpenses(householdId, weekStartISO);
  const settlementsQuery = useReimbursementSettlements(
    householdId,
    weekStartISO
  );
  // Her own arrangement — only read here for the add sheet's mileage-rate
  // hint (TIER0-CX-SPEC.md §6.1); the money line above already covers the
  // rest of what an arrangement is for.
  const arrangementQuery = useCurrentPayArrangement(householdId, currentUserId);
  // Only so a payment's "Recorded by" reads as a person. Resolved through
  // `resolveMemberDisplayName`, same as `ParentWeekView` AND `PaymentsScreen`
  // — all three feed `PaymentDetailSheet`'s `recordedByName`, which degrades
  // an unresolvable id to "Someone", never a hand-rolled "No longer in this
  // household" claim that could be false about a present, active parent on
  // the one field that exists purely for trust. `PaymentsScreen` used to
  // disagree with this (its own lookup, its own fallback string) — fixed to
  // route through the same resolver so the same fact reads the same way
  // everywhere it's shown.
  const membersQuery = useHouseholdMembers(householdId);
  const updateEntry = useUpdateTimeEntry();
  const voidEntry = useVoidTimeEntry();
  const createExpense = useCreateExpense(householdId);
  const updateExpense = useUpdateExpense();
  const withdrawExpense = useWithdrawExpense();
  const [editing, setEditing] = useState<TimeEntry | null>(null);
  // The server's refusal of the LAST correction, rendered inside the sheet.
  // It used to be discarded here and toasted from the hook, where a
  // presented BottomSheetBase hid it — see `describeTimeEntryWriteError`.
  const [saveRefusal, setSaveRefusal] = useState<{
    message: string;
    overlappingEntryId: string | null;
  } | null>(null);
  const isOnline = useIsOnline();
  const [isVoidConfirmOpen, setIsVoidConfirmOpen] = useState(false);
  // The week the breakdown is open FOR, not a bare boolean. Paging to
  // another week then closes it for free — no reset effect to get wrong, and
  // no sheet re-appearing on a week the user paged to.
  const [breakdownWeek, setBreakdownWeek] = useState<string | null>(null);
  const isBreakdownVisible = breakdownWeek === weekStartISO;

  // Landing from a payment's "For the week" row: open the breakdown this
  // view already owns, so the route is one hop rather than two. Deliberately
  // NOT keyed on `weekStartISO` — re-running on a week change would re-open
  // the sheet on whatever week the user paged to next.
  //
  // Nothing here forces a sheet to exist. `EarningsBreakdownSheet` only
  // mounts under `earningsOk`, so a `no_arrangement` or hours-only week
  // lands on the week and opens nothing — an empty breakdown would be worse
  // than none. Earnings that resolve a moment AFTER landing do open it,
  // which is exactly the first-paint case.
  // biome-ignore lint/correctness/useExhaustiveDependencies: weekStartISO is READ at signal time, never tracked — listing it re-runs this on every page and re-opens the sheet on the week the user moved to.
  useEffect(() => {
    if (!openBreakdownSignal) return;
    setBreakdownWeek(weekStartISO);
  }, [openBreakdownSignal]);
  // The ID, not the payment — a refetch re-resolves the open sheet against
  // fresh data. Same discipline as `PaymentsScreen`.
  const [selectedPaymentId, setSelectedPaymentId] = useState<string | null>(
    null
  );
  const [isAddExpenseVisible, setIsAddExpenseVisible] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  // §3.1. Null means closed; the object carries the sentence her message is
  // prefixed with — empty from the week, and the payment's date and amount
  // from a payment row, so the record says WHICH payment she meant.
  // `initialNote`/`title` only for the paid-week ask route: her draft lands
  // in the composer visible and editable, under its own title.
  const [flagSheet, setFlagSheet] = useState<{
    prefix: string;
    initialNote?: string;
    title?: string;
  } | null>(null);
  // The add-hours sheet's prefill (mount-only sheet: rendered while set).
  // `shiftId` only when opened from a specific shift.
  const [addHours, setAddHours] = useState<{
    date: string;
    start: string;
    end: string;
    shiftId?: string;
    // Hidden (not unmounted) while the ask composer it handed off to is up.
    handedOff?: true;
  } | null>(null);
  // The handed-off add sheet leaves the tree once the composer has gone.
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the composer closing only.
  useEffect(() => {
    if (flagSheet === null) {
      setAddHours(prev => (prev?.handedOff ? null : prev));
    }
  }, [flagSheet === null]);
  const openAddHoursFor = (shift: Shift) =>
    setAddHours({
      date: shift.local_date,
      start: utcIsoToWallClockHHMM(shift.starts_at, timeZone),
      end: utcIsoToWallClockHHMM(shift.ends_at, timeZone),
      shiftId: shift.id,
    });
  // She opened a thread on an approved week: §3's read-only rule relaxes
  // exactly this far and the composer comes back for the conversation that
  // resulted. Session-scoped on purpose — it is a fact about this visit, not
  // about the week.
  const [composerReopened, setComposerReopened] = useState(false);
  // F-B1-3: BOTH household week reads are household-wide, not self-scoped —
  // in a two-carer household the entries list carries the other carer's
  // hours and the timesheet list carries her pay. Everything below is
  // narrowed to `currentUserId` before a single figure is computed from it.
  const weekTimesheets = timesheetQuery.isError
    ? []
    : (timesheetQuery.data ?? []);
  // Guarded, not just `find`: with no user id, `carer_id === currentUserId`
  // would match a DEPARTED carer's row (`carer_id` NULL, 033) and show her
  // pay here. Fails closed, same as the entries filter below.
  const timesheet = currentUserId
    ? (weekTimesheets.find(t => t.carer_id === currentUserId) ?? null)
    : null;
  // False alarm (docs/CROSS-CUTTING-DEFECT-PATTERNS.md §B): every
  // `timesheetStatus` prop below used to pre-coerce `timesheet?.status ??
  // null`, and `WeekTotal`'s `hasStatus` reads `null` as "genuinely not
  // submitted" — printing a false pill/status over a week whose real
  // status this component simply failed (or hasn't yet managed) to read.
  // `undefined` is what keeps that distinction alive downstream.
  const timesheetStatusForDisplay =
    timesheetQuery.isPending || timesheetQuery.isError
      ? undefined
      : (timesheet?.status ?? null);
  const reopened = useReopenedNotice(timesheet?.id, timesheet?.status);
  // Read-only for her. Fetch once approved OR reopened — the ledger survives
  // a reopen even when the earnings snapshot clears.
  const showSettlementHistory =
    timesheet?.status === 'approved' || timesheet?.reopen_reason != null;
  const paymentsQuery = usePayments(
    showSettlementHistory && timesheet ? timesheet.id : null
  );
  // §3 — fetched for every week, not only queried ones: the thread outlives
  // the query, and it renders NOTHING when empty.
  const threadQuery = useTimesheetThread(timesheet?.id ?? null);

  // The missed-hours push (E). Once per nonce, and only once every read the
  // decision rests on has settled — a sheet opened off a half-loaded week
  // could prefill a shift she has since logged. Anything short of "still
  // unlogged, still addable" lands her on the week and says nothing.
  const handledAddHoursNonce = useRef<number | null>(null);
  const paymentsSettled =
    timesheet?.status !== 'approved' || !paymentsQuery.isPending;
  const addHoursSignalReady =
    entriesQuery.isSuccess &&
    !shiftsQuery.isPending &&
    !timesheetQuery.isPending &&
    paymentsSettled;
  // biome-ignore lint/correctness/useExhaustiveDependencies: keyed on the nonce and on the reads settling; everything else is READ at that moment, never tracked.
  useEffect(() => {
    const signal = openAddHoursSignal;
    if (!signal || handledAddHoursNonce.current === signal.nonce) return;
    // She paged away before it could be handled (HoursScreen sets the week
    // and the signal together): drop it rather than ambush a later visit.
    if (signal.weekStart !== weekStartISO) {
      handledAddHoursNonce.current = signal.nonce;
      return;
    }
    if (!addHoursSignalReady) return;
    handledAddHoursNonce.current = signal.nonce;
    const knownPaid =
      timesheet?.status === 'approved' && (paymentsQuery.data?.length ?? 0) > 0;
    if (readOnly || knownPaid || !shiftsQuery.isSuccess || !currentUserId) {
      return;
    }
    const shift = findUncoveredShiftById(
      shiftsQuery.data,
      entriesQuery.data ?? [],
      currentUserId,
      signal.shiftId
    );
    if (!shift) return;
    // Never a sheet over a sheet (GOLDEN-FIXES #40's family).
    setEditing(null);
    setFlagSheet(null);
    setSelectedPaymentId(null);
    setBreakdownWeek(null);
    setIsAddExpenseVisible(false);
    openAddHoursFor(shift);
  }, [openAddHoursSignal?.nonce, addHoursSignalReady]);
  const addThreadMessage = useAddTimesheetThreadMessage();

  // Confirmation is the message appearing in the thread with her name and a
  // timestamp — no toast, no "your dispute has been filed" (§3.1).
  const handleSendThreadMessage = (message: string) => {
    if (!timesheet) return;
    addThreadMessage.mutate({ timesheetId: timesheet.id, message });
  };

  /**
   * §3.1's send. Closes only on success, so a refusal leaves what she typed
   * in place, and reopens the inline composer so the conversation she just
   * started has somewhere to continue — including on an approved week.
   */
  const handleSubmitFlag = (note: string) => {
    if (!timesheet || !flagSheet) return;
    addThreadMessage
      .mutateAsync({
        timesheetId: timesheet.id,
        message: `${flagSheet.prefix}${note}`,
      })
      .then(() => {
        setFlagSheet(null);
        setComposerReopened(true);
      })
      .catch(() => undefined);
  };

  const handleOpenAddExpense = () => {
    setEditingExpense(null);
    setIsAddExpenseVisible(true);
  };
  const handleEditExpense = (expense: Expense) => {
    setEditingExpense(expense);
    setIsAddExpenseVisible(true);
  };
  const handleDismissExpenseSheet = () => {
    setIsAddExpenseVisible(false);
    setEditingExpense(null);
  };
  const handleSubmitExpense = (input: CreateExpenseRequest) => {
    const mutation = editingExpense
      ? updateExpense.mutateAsync({ expenseId: editingExpense.id, input })
      : createExpense.mutateAsync(input);
    mutation
      .then(() => {
        handleDismissExpenseSheet();
        showSuccessToast(
          editingExpense
            ? tExpenses('addSheet.savedToast')
            : tExpenses('addSheet.sentToast')
        );
      })
      .catch(() => undefined);
  };
  const handleWithdrawExpense = (expenseId: string) => {
    withdrawExpense
      .mutateAsync(expenseId)
      .then(() => showSuccessToast(tExpenses('list.withdrawnToast')))
      .catch(() => undefined);
  };

  const openEditor = (entry: TimeEntry) => {
    setSaveRefusal(null);
    setIsVoidConfirmOpen(false);
    setEditing(entry);
  };
  const closeEditor = () => {
    setSaveRefusal(null);
    setIsVoidConfirmOpen(false);
    setEditing(null);
  };

  /**
   * Withdraw an entry that should never have existed. The refusal lands in
   * the SAME inline slot a failed correction uses — a toast fired over an
   * open BottomSheetBase is not visible on iOS (GOLDEN-FIXES #40). The sheet
   * stays open on failure so she can see why.
   */
  const handleVoid = () => {
    if (!editing) return;
    setSaveRefusal(null);
    setIsVoidConfirmOpen(false);
    voidEntry
      .mutateAsync({ entryId: editing.id })
      .then(() => {
        closeEditor();
        showSuccessToast(t('entryRemovedToast'));
      })
      .catch((error: unknown) => {
        setSaveRefusal(
          describeTimeEntryWriteError(error, tErrors, timeZone, isOnline)
        );
      });
  };

  const handleSaveCorrection = ({
    breakMinutes,
    note,
    clockInAt,
    clockOutAt,
  }: ClockOutSheetSubmitInput) => {
    if (!editing) return;
    setSaveRefusal(null);
    updateEntry
      .mutateAsync({
        entryId: editing.id,
        break_minutes: breakMinutes,
        note,
        ...(clockInAt ? { clock_in_at: clockInAt } : {}),
        ...(clockOutAt ? { clock_out_at: clockOutAt } : {}),
      })
      // Only close on success — the sheet keeps the typed correction so a
      // refusal (an approved week, a bad time) is one retype away, same
      // reasoning as ClockInCard's clock-out.
      .then(() => {
        closeEditor();
        showSuccessToast(t('entryCorrectedToast'));
      })
      .catch((error: unknown) => {
        setSaveRefusal(
          describeTimeEntryWriteError(error, tErrors, timeZone, isOnline)
        );
      });
  };

  // The hero band's title and week label paint now; only the figure and the
  // day rows wait (screens-hours.md §7 — never a full-screen spinner).
  if (entriesQuery.isLoading) {
    return (
      <View
        style={{
          ...SCREEN_CONTENT_STYLE,
          paddingBottom: tabBarScrollPadding,
        }}
      >
        <HoursWeekSkeleton
          weekRangeLabel={weekRangeLabel}
          onPreviousWeek={onPreviousWeek}
          onNextWeek={onNextWeek}
          isPreviousDisabled={isPreviousWeekDisabled}
          isNextDisabled={isNextWeekDisabled}
        />
      </View>
    );
  }

  // Same split as `ParentWeekView`: hours failing blanks the screen; a
  // timesheet-only failure keeps the day rows and degrades only the money
  // line (TIER0-CX-SPEC.md §4.5 "Earnings error (hours OK)").
  if (entriesQuery.isError) {
    return (
      <ErrorState
        variant="network"
        onRetry={() => void entriesQuery.refetch()}
      />
    );
  }

  const allEntries = entriesQuery.data ?? [];
  // Fails CLOSED with no user id: showing the household's summed hours under
  // "Your week" is worse than showing nothing.
  const entries = currentUserId
    ? allEntries.filter(e => e.carer_id === currentUserId)
    : [];
  /**
   * "Open that entry" on an overlap refusal. The whole week is already
   * loaded here, so switching the sheet to the conflicting entry is a state
   * swap — no navigation, no refetch. Absent from the loaded week (it can
   * belong to an adjacent week, or to another household) the action simply
   * isn't offered; the message still names the day and range.
   */
  const overlappingEntry = saveRefusal?.overlappingEntryId
    ? (entries.find(e => e.id === saveRefusal.overlappingEntryId) ?? null)
    : null;
  const totalMinutes = sumEntryMinutes(entries, nowMs);
  const showWeekClosedReceipt = weekClosedReceipt({
    shifts: shiftsQuery.data ?? [],
    carerId: currentUserId,
    nowMs,
    totalMinutes,
    status: timesheet?.status ?? null,
    weekDates,
    timeZone,
  });
  const weekHoursLabel = formatDuration(totalMinutes);
  const scheduledMinutes = scheduledMinutesFor(entries);
  const overtimeLabel = formatOvertimeDelta(totalMinutes, scheduledMinutes);
  const zoneLabel = shortZoneLabel(timeZone);
  const todayISO = localDateInZone(timeZone, new Date(nowMs));
  const dayMinutes = [0, 0, 0, 0, 0, 0, 0];
  for (let i = 0; i < weekDates.length; i++) {
    const date = weekDates[i];
    if (!date) continue;
    dayMinutes[(weekStartsOn + i) % 7] = sumEntryMinutes(
      entries.filter(entry => entry.local_date === date),
      nowMs
    );
  }
  const todayOffset = weekDates.indexOf(todayISO);
  const todayIndex =
    todayOffset === -1 ? null : (weekStartsOn + todayOffset) % 7;
  // Hoisted out of the t() args on purpose: a tCommon() call nested inside
  // another t() call's arguments gets attributed to the OUTER namespace by
  // the i18n key-resolution guard (GOLDEN-FIXES #7c's sibling failure mode).
  const familyName = activeHousehold.household?.name ?? tCommon('theFamily');
  // Direction C: the lead sentence is gone (owner-approved); the status
  // card states the figure, the days worked and where the week is.
  const daysWorked = dayMinutes.filter(minutes => minutes > 0).length;
  const lastAddedIso = lastHoursAddedAt(entries);
  const lastAddedLabel = lastAddedIso
    ? `${formatEarningsSpanDate(
        localDateInZone(timeZone, new Date(lastAddedIso))
      )}, ${formatClockTime(lastAddedIso, timeZone)}`
    : null;

  // A: her ended, scheduled shifts on days she logged nothing. A CLAIM
  // ("not logged yet"), so only off a settled shifts read and a known user;
  // otherwise the list is exactly what it was without them.
  const unloggedByDate = new Map<string, Shift[]>();
  if (!readOnly && shiftsQuery.isSuccess && currentUserId) {
    for (const shift of shiftsOnEmptyDays(
      shiftsQuery.data,
      entries,
      currentUserId,
      nowMs
    )) {
      if (!weekDates.includes(shift.local_date)) continue;
      unloggedByDate.set(shift.local_date, [
        ...(unloggedByDate.get(shift.local_date) ?? []),
        shift,
      ]);
    }
  }
  // Direction C: a day with hours, today, or a day with an add-hours prompt
  // is its own row; every other run collapses to "Fri–Sun · No hours".
  const dayRows = collapseEmptyDays({
    weekDates,
    isShown: date =>
      date === todayISO ||
      unloggedByDate.has(date) ||
      entries.some(entry => entry.local_date === date),
  });
  // The standing action's draft; null (hidden) on a wholly future week.
  const addHoursDraft = readOnly
    ? null
    : defaultAddHoursDraft(
        weekDates,
        todayISO,
        utcIsoToWallClockHHMM(new Date(nowMs).toISOString(), timeZone)
      );

  const earnings = timesheet?.earnings;
  const earningsOk = earnings && earnings.status === 'ok' ? earnings : null;
  const isApproved = timesheet?.status === 'approved';
  const approvedDateLabel =
    isApproved && timesheet?.approved_at
      ? formatEarningsLongDate(
          localDateInZone(timeZone, new Date(timesheet.approved_at))
        )
      : null;
  const parentViewedDateLabel = timesheet?.parent_viewed_at
    ? formatEarningsLongDate(
        localDateInZone(timeZone, new Date(timesheet.parent_viewed_at))
      )
    : null;

  // D79 — THE WEEK CHANGED AFTER IT WAS APPROVED, from her side. Same two
  // shapes as `ParentWeekView` (paid → 102's kept approval; unpaid → 111's
  // `previous_approval`), same one `WeekTotal` block, her own wording.
  //
  // SHE DOES SEE THE FIGURE on the paid shape. The "no figures" rule (A8)
  // governs the LOCK SCREEN, not her own pay record on her own device —
  // `docs/design/attention-and-notifications.md` §1.4 applies exactly this
  // reasoning to `timesheet_queried`'s note. What she must never get is a
  // fabricated one, which is why every unknowable branch below drops the
  // amount rather than zeroing it.
  const previousApproval = timesheet?.previous_approval ?? null;
  const flaggedAt = timesheet?.hours_changed_after_payment_at ?? null;
  const isShapePaid = isApproved && !!flaggedAt;
  // Gated on `!reopen_reason` for the same reason the parent's is: a manual
  // reopen already renders its own caption, and it was never silent.
  const isShapeDemoted =
    !isApproved && !!previousApproval && !timesheet?.reopen_reason;
  const changedSince = isShapePaid
    ? flaggedAt
    : (previousApproval?.approved_at ?? null);
  // A4: ONE label, two consumers — the week-changed headline below and the
  // status timeline's approved step. Two sources for "was this ever
  // approved" is how the card came to say both at once.
  const previousApprovalDateLabel =
    isShapeDemoted && previousApproval
      ? formatEarningsLongDate(
          localDateInZone(timeZone, new Date(previousApproval.approved_at))
        )
      : null;
  // Which day changed — free, and money-less: her own entries, filtered to
  // those written after the week was settled. Falls back to the settlement
  // stamp when nothing matches (a void is an update, not an insert).
  // V19: who added the late hours — decided against `approved_at` on the
  // paid shape, because the roll-up stamps the payment flag AFTER the insert
  // (comparing to the flag finds nothing). Only this fork uses it; the date
  // and hours below keep their own window. A nanny is never the "you" here.
  const forkSince = isShapePaid ? (timesheet?.approved_at ?? null) : null;
  const lateAddedBy = forkSince
    ? lateEntriesAddedBy(
        entries.filter(e => Date.parse(e.created_at) > Date.parse(forkSince)),
        currentUserId
      )
    : null;
  const adder = lateAddedBy && 'name' in lateAddedBy ? lateAddedBy.name : null;
  const changedDateLabel = changedSince
    ? formatEarningsLongDate(
        // `Date.parse`, not a string comparison: `created_at` arrives from
        // PostgREST as "+00:00" while `previous_approval.approved_at` is
        // whatever `jsonb_build_object` produced and the flag column is
        // whatever wrote it. Same instant, three spellings — comparing the
        // strings would sort them by suffix.
        entries
          .filter(e => Date.parse(e.created_at) > Date.parse(changedSince))
          .map(e => e.local_date)
          .sort()
          .at(-1) ?? localDateInZone(timeZone, new Date(changedSince))
      )
    : null;
  // BOTH OPERANDS COME FROM THE SAME ENGINE FIELD, and the plausible wrong
  // pair sits right next to the right one: `timesheet.total_minutes` is
  // `sumWorkedMinutes` over EVERY entry INCLUDING `cancellation_paid`, while
  // a `WeekEarnings.worked_minutes` is the engine's worked basis. Subtracting
  // one from the other compiles and is wrong on any week with a paid
  // cancellation — it would tell her she logged hours she did not. Do NOT
  // "simplify" either side of this to `total_minutes`.
  const revised = timesheet?.revised_earnings ?? null;
  const revisedOk = revised && revised.status === 'ok' ? revised : null;
  const paidDelta =
    isShapePaid &&
    revisedOk &&
    earningsOk &&
    revisedOk.currency === earningsOk.currency
      ? {
          minor: revisedOk.gross_minor - earningsOk.gross_minor,
          minutes: revisedOk.worked_minutes - earningsOk.worked_minutes,
          currency: earningsOk.currency,
        }
      : null;
  const paidDeltaHours =
    paidDelta && paidDelta.minutes > 0
      ? formatEarningsDuration(paidDelta.minutes)
      : null;
  const changedDate = changedDateLabel ?? '';
  const paidHeadline =
    paidDeltaHours && changedDateLabel
      ? adder
        ? t('paidWeek.changedHeadlineNannyAddedBy', {
            adder,
            hours: paidDeltaHours,
            date: changedDateLabel,
          })
        : t('paidWeek.changedHeadlineNanny', {
            hours: paidDeltaHours,
            date: changedDateLabel,
          })
      : adder
        ? t('paidWeek.changedHeadlineNannyUnpricedAddedBy', {
            adder,
            date: changedDate,
          })
        : t('paidWeek.changedHeadlineNannyUnpriced', { date: changedDate });
  const weekChanged = isShapePaid
    ? {
        headline: paidHeadline,
        // A3: her approved total and its payments stand, so this figure is
        // the tail they do not cover — named, not left bare in the slot
        // that holds a whole-week total everywhere else on the screen.
        amountCaption:
          paidDelta && paidDelta.minor > 0
            ? t('paidWeek.changedAmountCaption')
            : null,
        amountLabel:
          paidDelta && paidDelta.minor > 0
            ? t('paidWeek.changedAmountLabel', {
                amount: formatMoney(paidDelta.minor, paidDelta.currency),
              })
            : null,
        detail: t('paidWeek.changedDetailNanny', {
          household: activeHousehold.household?.name ?? '',
        }),
      }
    : // A second `?? ''` inside this `t(` breaks the locale-key extractor's
      // quote pairing (locale-key-resolution.test.ts) — narrow instead.
      isShapeDemoted && previousApprovalDateLabel
      ? {
          headline: t('changedAfterApproval.headlineNanny', {
            household: activeHousehold.household?.name ?? '',
            approvedDate: previousApprovalDateLabel,
          }),
          // No figure on the unpaid shape: the week is being worked out
          // again, so there is no settled total to state a tail against.
          amountCaption: null,
          amountLabel: null,
          detail: t('changedAfterApproval.detailNanny'),
        }
      : null;
  // §3.1's flag link, prefilled on the paid shape only — that is the week
  // where money is actually stuck. "About", not "I haven't been paid for":
  // she states a fact and continues in her own words.
  const flagPrefix =
    isShapePaid && paidDeltaHours && changedDateLabel
      ? adder
        ? t('thread.flagExtraHoursPrefixAddedBy', {
            hours: paidDeltaHours,
            adder,
            date: changedDateLabel,
          })
        : t('thread.flagExtraHoursPrefix', {
            hours: paidDeltaHours,
            date: changedDateLabel,
          })
      : '';

  // D: what adding will do to this week, said BEFORE submit. Only off a
  // known status and KNOWN payments (R6: paid = any payment row) — a paid
  // week gets no note; its refusal routes her to the thread instead.
  const addHoursWeekNote =
    isApproved && !paymentsQuery.isPending && !paymentsQuery.isError
      ? (paymentsQuery.data?.length ?? 0) === 0
        ? tToday('missedHours.weekNoteApprovedNanny', { family: familyName })
        : null
      : null;
  // HIDE the add sheet through `visible`, then open the composer. Never
  // unmount it here: tearing down a presented iOS Modal in the tick another
  // presents strands the second as an empty, touch-blocking window
  // (GOLDEN-FIXES #1's family). Hiding lets RN finish the dismissal first —
  // the same hand-off the payment sheet's flag makes. The effect by
  // `addHours` unmounts it once the composer has gone.
  const handleAskFamily = (draft: MissedHoursDraft) => {
    const tz = timeZone;
    const range = `${formatClockTime(wallClockToUtcIso(draft.date, draft.start, tz), tz)} – ${formatClockTime(wallClockToUtcIso(draft.date, draft.end, tz), tz)}`;
    const prefill = t('thread.askToAddPrefill', {
      date: formatEarningsLongDate(draft.date),
      range,
    });
    setAddHours(prev => (prev ? { ...prev, handedOff: true } : prev));
    setFlagSheet({
      prefix: '',
      initialNote: draft.note ? `${prefill} ${draft.note}` : prefill,
      title: t('thread.askToAddTitle'),
    });
  };

  // TIER0-CX-SPEC.md §6.3/§7: the Reimbursements card is approved-only and
  // shares the week's currency — `earningsOk.currency` when a timesheet
  // exists, else her own arrangement's currency, else the house default.
  const weekExpenses = expensesQuery.data ?? [];
  const approvedExpenses = weekExpenses.filter(e => e.status === 'approved');
  // D-B1: a failed or still-in-flight settlement read must never render
  // "not reimbursed yet" over money that may already be back with her
  // (docs/CROSS-CUTTING-DEFECT-PATTERNS.md §B's compound finding) — worse
  // for her than the parent's side, since she has no button whose absence
  // would reveal the contradiction.
  const settlementsUnknown =
    settlementsQuery.isError || settlementsQuery.isPending;
  const reimbursementSettlement =
    !settlementsUnknown && currentUserId != null
      ? (settlementsQuery.data?.find(s => s.carer_id === currentUserId) ?? null)
      : null;
  const reimbursementSettledOn = reimbursementSettlement?.settled_at ?? null;
  const reimbursementSettledAmountMinor =
    reimbursementSettlement?.amount_minor ?? null;
  const expensesCurrency =
    earningsOk?.currency ??
    arrangementQuery.data?.currency ??
    activeHousehold.household?.currency ??
    'USD';
  // `earningsOk` is null for a week with no server total — `derivePaidState`
  // returns null for that rather than measuring against a fabricated zero
  // (docs/11-MONEY.md §4), and the card then renders nothing.
  // D-B1: same discipline as `settlementsUnknown` above — a failed or
  // still-in-flight ledger read must never render "Unpaid" over a week that
  // may already be settled.
  const paymentsUnknown =
    showSettlementHistory && (paymentsQuery.isError || paymentsQuery.isPending);
  const payments: Payment[] = paymentsUnknown ? [] : (paymentsQuery.data ?? []);
  const paidState = paymentsUnknown
    ? null
    : earningsOk
      ? derivePaidState(payments, earningsOk.gross_minor)
      : timesheet?.reopen_reason != null
        ? deriveReopenedPaidState(payments)
        : null;
  const settlementCurrency =
    earningsOk?.currency ??
    payments[0]?.currency ??
    arrangementQuery.data?.currency ??
    activeHousehold.household?.currency ??
    'USD';
  const mileageRateMinor =
    arrangementQuery.data?.mileage_rate_per_mile_minor ?? null;
  const selectedPayment =
    payments.find(payment => payment.id === selectedPaymentId) ?? null;
  const membersByUserId = new Map(
    (membersQuery.data ?? []).map(member => [member.user_id, member])
  );
  const memberLabels = {
    you: tSchedule('detail.you'),
    someone: tSchedule('detail.someone'),
    roleFallback: (role: 'owner' | 'parent' | 'nanny' | 'helper') =>
      tSchedule(`detail.roleFallback.${role}`),
  };

  return (
    <>
      <FlashList
        testID="hours-week-list"
        data={dayRows}
        refreshing={refreshing}
        onRefresh={onRefresh}
        keyExtractor={row => (row.kind === 'day' ? row.date : row.from)}
        renderItem={({ item }) =>
          item.kind === 'empty' ? (
            <EmptyDaysRow from={item.from} to={item.to} />
          ) : (
            <TimeEntryDayRow
              testID={`hours-day-${item.date}`}
              date={item.date}
              entries={entries.filter(entry => entry.local_date === item.date)}
              nowMs={nowMs}
              timeZone={timeZone}
              onEditEntry={readOnly ? undefined : openEditor}
              timesheetStatus={timesheetStatusForDisplay}
              viewerUserId={currentUserId}
              unloggedShifts={unloggedByDate.get(item.date)}
              onAddHours={readOnly ? undefined : openAddHoursFor}
            />
          )
        }
        ListHeaderComponent={
          <>
            <HoursHeroBand
              weekRangeLabel={weekRangeLabel}
              onPreviousWeek={onPreviousWeek}
              onNextWeek={onNextWeek}
              isNextDisabled={isNextWeekDisabled}
              isPreviousDisabled={isPreviousWeekDisabled}
              familyName={familyName}
              isPastMember={isPastMember}
              rateRow={
                <PayRateRow
                  householdId={householdId}
                  carerId={currentUserId}
                  viewerRole="nanny"
                  canEdit={!readOnly}
                  familyName={familyName}
                />
              }
            />
            {zoneLabel ? (
              <Caption
                testID="hours-timezone-note"
                className="mb-3 text-muted-strong"
              >
                {t('lead.timeZoneNote', { zone: zoneLabel })}
              </Caption>
            ) : null}
            <WeekTotal
              testID="hours-week-total"
              timesheetStatus={timesheetStatusForDisplay}
              earnings={earnings}
              earningsRole="nanny"
              approvedDateLabel={approvedDateLabel}
              parentViewedDateLabel={parentViewedDateLabel}
              previousApprovalDateLabel={previousApprovalDateLabel}
              householdName={activeHousehold.household?.name ?? null}
              earningsReopened={reopened}
              earningsReopenReason={timesheet?.reopen_reason ?? null}
              weekChanged={weekChanged}
              hero={{
                totalLabel: weekHoursLabel,
                overtimeLabel,
                daysWorked,
              }}
              progress={
                timesheetStatusForDisplay === undefined
                  ? null
                  : weekProgress({
                      timesheet,
                      paidState: showSettlementHistory ? paidState : null,
                    })
              }
              lastAddedLabel={lastAddedLabel}
              onGrossPress={() => setBreakdownWeek(weekStartISO)}
            />
            <WeekShapeRow
              dayMinutes={dayMinutes}
              scheduledMinutes={scheduledMinutes}
              weekStartsOn={weekStartsOn}
              todayIndex={todayIndex}
            />
            {showWeekClosedReceipt ? (
              <ReceiptCard
                testID="hours-week-closed-receipt"
                receiptKey={`weekClosed:${householdId}:${weekStartISO}`}
                title={t('receipts.weekClosed.title', {
                  hours: weekHoursLabel,
                })}
                body={t('receipts.weekClosed.body', {
                  household: familyName,
                })}
              />
            ) : null}
            {/* §7 fixed order item 4 — gross, breakdown link and paid
                state, one card DIRECTLY UNDER THE STATUS CARD (A1/A2). It
                used to sit in `ListFooterComponent`, and FlashList always
                paints header → data → footer — so the figure she opens the
                app to see sat below every one-minute punch of the week.
                Above the thread, not below it: on a queried week the
                composer is tall, and thread-first would re-bury the figure
                on exactly the week where the figure is disputed. */}
            <WeekMoneyCard
              earnings={earnings ?? null}
              timesheetStatus={timesheetStatusForDisplay}
              viewerRole="nanny"
              carerId={timesheet?.carer_id ?? null}
              carerDisplayName={timesheet?.carer_display_name ?? ''}
              totalMinutes={totalMinutes}
              earningsError={timesheetQuery.isError}
              onRetryEarnings={() => void timesheetQuery.refetch()}
              onPressBreakdown={() => setBreakdownWeek(weekStartISO)}
              nothingUnusual={timesheet?.nothing_unusual ?? null}
              // "Paid £X on <date>", and what is still owed. No
              // `onMarkPaidPress` — recording a payment is the paying
              // family's action, and its absence is the whole read-only
              // contract (see PaidStateSection's module doc).
              paidState={showSettlementHistory ? paidState : null}
              payments={payments}
              settlementCurrency={settlementCurrency}
              paidStateUnknown={paymentsUnknown}
              onRetryPayments={() => void paymentsQuery.refetch()}
              dueDate={dueDate}
              todayISO={todayISO}
              onPaymentPress={payment => setSelectedPaymentId(payment.id)}
            />
            {/* §3.1 (M12): the one place a nanny can say a figure is wrong
                without waiting to be asked. On a `submitted` or `approved`
                week only — a `queried` week already has the composer open,
                and an `open` week is still hers to correct directly. It
                TRAVELS WITH THE MONEY CARD (A1): "this figure is wrong"
                belongs under the figure it disputes, not stranded between
                the money card and reimbursements with no card and no
                owner. */}
            {!readOnly && (timesheet?.status === 'submitted' || isApproved) ? (
              <View className="mb-4 gap-1 self-start">
                <Button
                  testID="hours-flag-link"
                  variant="ghost"
                  onPress={() => setFlagSheet({ prefix: flagPrefix })}
                  size="default"
                  className="self-start"
                >
                  <Text className="text-foreground">
                    {t('thread.flagLink')}
                  </Text>
                </Button>
                {/* C — "who hears this when I tap it", below the button. */}
                <Caption
                  testID="hours-flag-link-recipient"
                  className="text-muted-foreground"
                >
                  {t('recipient.flag', {
                    household: activeHousehold.household?.name ?? '',
                  })}
                </Caption>
              </View>
            ) : null}
            <WeekQueryThread
              messages={threadQuery.data?.messages ?? []}
              currentUserId={currentUserId}
              timeZone={timeZone}
              timesheetStatus={timesheetStatusForDisplay}
              viewerRole="nanny"
              // C — a nanny's reply goes to the household.
              recipientName={activeHousehold.household?.name ?? ''}
              composerReopened={composerReopened}
              onSend={handleSendThreadMessage}
              isSending={addThreadMessage.isPending}
              sendError={
                addThreadMessage.error
                  ? getLocalizedErrorMessage(addThreadMessage.error, tErrors)
                  : null
              }
            />
          </>
        }
        ListFooterComponent={
          <>
            {/* A: the standing recovery action — L4, a ghost link directly
                under the day rows, AddMissedHoursCard's CTA anatomy. */}
            {addHoursDraft ? (
              <Button
                testID="hours-add-hours"
                variant="ghost"
                className="self-start px-0"
                onPress={() => setAddHours(addHoursDraft)}
              >
                <Small className="text-primary">
                  {tToday('missedHours.cta')}
                </Small>
              </Button>
            ) : null}
            {/* §7 fixed order item 3 — after day rows, approved-only,
                never rendered when the week has no approved claims. */}
            <ReimbursementsCard
              approvedExpenses={approvedExpenses}
              totalMinor={earningsOk ? earningsOk.reimbursements_minor : null}
              currency={expensesCurrency}
              settledOn={reimbursementSettledOn}
              settledAmountMinor={reimbursementSettledAmountMinor}
              settlementUnknown={settlementsUnknown}
              onRetrySettlements={() => void settlementsQuery.refetch()}
            />
            {/* Daylight P1: "Add an expense" is now ExpensesListCard's own
                footer action (it used to float here on a bare mt-4,
                belonging to neither card) — same readOnly gate as
                onEdit/onWithdraw below. */}
            <ExpensesListCard
              expenses={weekExpenses}
              onEdit={readOnly ? undefined : handleEditExpense}
              onWithdraw={readOnly ? undefined : handleWithdrawExpense}
              onAddExpense={readOnly ? undefined : handleOpenAddExpense}
            />
            {/* Cross-week record, not gated on this week's approval — same
                read-only entitlement as the money card above it. */}
            <PaymentsEntryRow
              subtitle={t('payments.subtitleNanny')}
              onPress={() => router.push('/(private)/payments' as Href)}
            />
            {showSettlementHistory && timesheet && isApproved ? (
              <WeekExportAction
                timesheetId={timesheet.id}
                weekStartISO={weekStartISO}
                weekRangeLabel={weekRangeLabel}
                carerName={timesheet.carer_display_name}
                earnings={earningsOk}
                paidState={paidState}
              />
            ) : null}
          </>
        }
        contentContainerStyle={{
          ...SCREEN_CONTENT_STYLE,
          paddingBottom: tabBarScrollPadding,
        }}
        ListEmptyComponent={null}
        accessibilityLabel={t('yourWeek')}
      />
      {/* Rendered outside the list so dismissing it never depends on which
          row is still mounted. `visible` alone drives it; a null `editing`
          simply means there is nothing to show. */}
      {/* HIDE the sheet while the confirm is up. `VoidEntryDialog` renders
          through the root PortalHost — the JS tree — while BottomSheetBase is
          an RN <Modal>, a native window ABOVE that tree, so a dialog shown
          over an open sheet is invisible (GOLDEN-FIXES #40's family: it is
          not only toasts). `editing` stays set, so cancelling brings the
          sheet straight back. */}
      <ClockOutSheet
        visible={editing !== null && !isVoidConfirmOpen}
        onDismiss={closeEditor}
        onSubmit={handleSaveCorrection}
        isSubmitting={updateEntry.isPending || voidEntry.isPending}
        mode="edit"
        clockInAt={editing?.clock_in_at ?? null}
        timeZone={timeZone}
        nowMs={nowMs}
        defaultClockOutAt={editing?.clock_out_at ?? undefined}
        initialBreakMinutes={editing?.break_minutes ?? 0}
        initialNote={editing?.note ?? ''}
        submitError={saveRefusal?.message ?? null}
        submitErrorAction={
          overlappingEntry
            ? {
                label: t('openConflictingEntry'),
                onPress: () => openEditor(overlappingEntry),
              }
            : null
        }
        // Only an unapproved week is hers to withdraw from; an approved one
        // is a signed agreement and the server refuses it anyway, so the
        // affordance is withheld rather than shown-and-refused.
        onVoidPress={isApproved ? null : () => setIsVoidConfirmOpen(true)}
        voidLabel={t('voidEntry')}
      />

      {/* Outside the list with the other sheets. `weekStart` is null on
          purpose — the week is the context this was opened from, and
          `paidToName` is null because it is always her. */}
      <PaymentDetailSheet
        visible={selectedPayment !== null}
        onDismiss={() => setSelectedPaymentId(null)}
        payment={selectedPayment}
        weekStart={null}
        paidToName={null}
        recordedByName={resolveMemberDisplayName(
          selectedPayment?.recorded_by ?? null,
          currentUserId,
          membersByUserId,
          memberLabels
        )}
        // §3.1's second placement. The payment sheet CLOSES first: the flag
        // composer is another BottomSheetBase, and a sheet opened over a
        // sheet is invisible on iOS (GOLDEN-FIXES #40's family). The prefix
        // stamps the payment's date and amount into her message so the
        // record says which payment she meant.
        onFlagPress={
          readOnly
            ? undefined
            : payment => {
                setSelectedPaymentId(null);
                setFlagSheet({
                  prefix: t('thread.flagPaymentPrefix', {
                    amount: formatMoney(payment.amount_minor, payment.currency),
                    date: formatEarningsLongDate(payment.paid_at),
                  }),
                });
              }
        }
      />

      {/* The same one-note composer the parent's Query uses — same shape,
          same act, one keyboard behaviour to keep right. */}
      <QueryNoteSheet
        sheetId="hours-flag"
        testID="hours-flag-sheet"
        visible={flagSheet !== null}
        onDismiss={() => setFlagSheet(null)}
        onSubmit={handleSubmitFlag}
        isSubmitting={addThreadMessage.isPending}
        title={flagSheet?.title ?? t('thread.flagTitle')}
        initialNote={flagSheet?.initialNote}
        hint={t('thread.flagHint')}
        placeholder={t('thread.flagPlaceholder')}
        submitLabel={t('thread.flagSubmit')}
        submitError={
          addThreadMessage.error
            ? getLocalizedErrorMessage(addThreadMessage.error, tErrors)
            : null
        }
      />

      {addHours ? (
        <MissedHoursSheet
          householdId={householdId}
          timeZone={timeZone}
          onDismiss={() => setAddHours(null)}
          initialDate={addHours.date}
          initialStart={addHours.start}
          initialEnd={addHours.end}
          shiftId={addHours.shiftId}
          visible={!addHours.handedOff}
          minimumDate={weekDates[0]}
          maximumDate={weekDates[weekDates.length - 1]}
          onAskFamily={handleAskFamily}
          familyName={familyName}
          weekNote={addHoursWeekNote}
        />
      ) : null}

      <VoidEntryDialog
        open={isVoidConfirmOpen}
        onOpenChange={setIsVoidConfirmOpen}
        onConfirm={handleVoid}
        isSubmitting={voidEntry.isPending}
      />

      {earningsOk ? (
        <EarningsBreakdownSheet
          visible={isBreakdownVisible}
          onDismiss={() => setBreakdownWeek(null)}
          earnings={earningsOk}
          weekRangeLabel={weekRangeLabel}
          approvedDateLabel={approvedDateLabel}
          earningsRole="nanny"
        />
      ) : null}

      <ExpenseAddSheet
        visible={isAddExpenseVisible}
        onDismiss={handleDismissExpenseSheet}
        onSubmit={handleSubmitExpense}
        isSubmitting={createExpense.isPending || updateExpense.isPending}
        todayISO={todayISO}
        householdTimezone={timeZone}
        currency={expensesCurrency}
        mileageRateMinor={mileageRateMinor}
        initialExpense={editingExpense}
      />
    </>
  );
}
