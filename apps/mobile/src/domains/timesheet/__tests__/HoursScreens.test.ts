/**
 * @module domains/timesheet/__tests__/HoursScreens.test
 *
 * Source-inspection tests (Pattern A, docs/09-TESTING.md §5) for the Hours
 * tab's screens — they pull in FlashList / BottomSheetBase's native-heavy
 * internals, so we assert architectural markers instead of full rendering.
 * Covers: required testIDs (Maestro needs these), role derivation via
 * useIsOnboarded (never a local flag), BottomSheetBase instead of a bare
 * RN Modal (GOLDEN-FIXES #1), and money staying explicitly out of scope.
 */
import { beforeAll, describe, expect, it } from 'bun:test';
import { join } from 'node:path';

const componentsDir = join(__dirname, '../components');

async function readSource(fileName: string): Promise<string> {
  return Bun.file(join(componentsDir, fileName)).text();
}

let hoursScreenSource: string;
let hoursHeroBandSource: string;
let nannyWeekViewSource: string;
let parentWeekViewSource: string;
let queryNoteSheetSource: string;
let weekTotalSource: string;

beforeAll(async () => {
  hoursScreenSource = await readSource('HoursScreen.tsx');
  hoursHeroBandSource = await readSource('HoursHeroBand.tsx');
  nannyWeekViewSource = await readSource('NannyWeekView.tsx');
  parentWeekViewSource = await readSource('ParentWeekView.tsx');
  queryNoteSheetSource = await readSource('QueryNoteSheet.tsx');
  weekTotalSource = await readSource('WeekTotal.tsx');
});

describe('HoursScreen', () => {
  // Daylight v2: the H1 moved OUT of a fixed header row on HoursScreen and
  // into `HoursHeroBand`, rendered inside each week view's list header so it
  // scrolls on the brand wash (screens-hours.md §2). HoursScreen still owns
  // the title on its no-household/no-role fallback branch.
  it('renders an H1 title on the main path, not the settings week-starts hint', () => {
    expect(hoursHeroBandSource).toContain('hours-title');
    expect(hoursHeroBandSource).toMatch(/<H1\s+testID="hours-title"/);
    expect(hoursHeroBandSource).toContain("t('title')");
    expect(hoursScreenSource).toContain("t('title')");
    expect(hoursScreenSource).not.toContain('hours-monday-week-note');
    expect(hoursScreenSource).not.toContain('weekStartsHint');
  });

  // The fixed opaque header band is gone on purpose — a `bg-background` row
  // above the list would cut the wash the statement is supposed to sit on.
  it('has no fixed title row left above the list', () => {
    expect(hoursScreenSource).not.toContain('hours-title-row');
    expect(hoursScreenSource).toContain('ScreenWash');
  });

  // The loading branch must keep the title and week label painted — it
  // renders the week skeleton, never a full-screen spinner.
  it('renders HoursWeekSkeleton while loading, not a blanking LoadingIndicator', () => {
    expect(hoursScreenSource).toContain('HoursWeekSkeleton');
    // The doc comment names `LoadingIndicator` to explain what it replaced —
    // check for an actual import, not the substring anywhere.
    expect(hoursScreenSource).not.toMatch(
      /import\s*\{[^}]*\bLoadingIndicator\b[^}]*\}\s*from/
    );
  });

  it('wires the hours-screen testID', () => {
    expect(hoursScreenSource).toContain('hours-screen');
  });

  it('derives role + household from useIsOnboarded, not a local flag', () => {
    expect(hoursScreenSource).toContain('useIsOnboarded');
    expect(hoursScreenSource).not.toMatch(/useSetupProgress|localRole/);
  });

  // Both household axes, not just the zone: `week_starts_on` decides which
  // day the week begins on (3-E1), so a call that passed only the timezone
  // would silently give a Sunday-start household a Monday week.
  it('resolves the week boundary from the HOUSEHOLD timezone AND week start, not a bare `new Date()`', () => {
    expect(hoursScreenSource).toContain('household?.timezone');
    expect(hoursScreenSource).toContain('household?.week_starts_on');
    expect(hoursScreenSource).toMatch(
      /getWeekStartISO\(\s*new Date\(\),\s*timezone,\s*weekStartsOn\s*\)/
    );
  });

  it('reads weekStart from useLocalSearchParams and derives weekOffset (Gap 3)', () => {
    expect(hoursScreenSource).toContain('useLocalSearchParams');
    expect(hoursScreenSource).toContain('weekStartFromRoute');
    expect(hoursScreenSource).toContain('weeksBetween');
    // Typed search params on Hours are weekStart-only — schedule deep-link
    // fields must not be declared here (they belong on schedule routes).
    expect(hoursScreenSource).toMatch(/useLocalSearchParams<\{\s*weekStart\?:/);
  });

  it('consumes weekStart as a one-shot (Wave 2B) — apply, clear param, reset on blur', () => {
    expect(hoursScreenSource).toContain('router.setParams');
    // `breakdown` (a payment's "For the week" row) is cleared in the same
    // call and for the same reason — a param left on the route re-opens the
    // earnings breakdown on every later visit to this tab.
    expect(hoursScreenSource).toMatch(
      /setParams\(\{\s*weekStart:\s*undefined,\s*breakdown:\s*undefined,\s*shiftId:\s*undefined,\s*localDate:\s*undefined,?\s*\}\)/
    );
    expect(hoursScreenSource).toContain('useFocusEffect');
    // Must not wipe the consumed offset when the param disappears — that
    // would snap back to the current week on the same visit.
    expect(hoursScreenSource).not.toMatch(
      /prevRouteWeekStart[\s\S]*setUserWeekOffset\(null\)/
    );
  });

  it('forks nanny vs parent views by isParentEditorRole (covers co-parents)', () => {
    expect(hoursScreenSource).toContain('isParentEditorRole');
    expect(hoursScreenSource).toContain('ParentWeekView');
    expect(hoursScreenSource).toContain('NannyWeekView');
  });

  // REGRESSION (BUG1, same fix as Settings/Today/Schedule): the floating
  // tab bar overlays this screen's content instead of reserving its own
  // layout space, so a fixed paddingBottom is not safe-area-aware and can
  // strand the last row in a tap-through dead zone under the bar.
  it('REGRESSION: sizes the empty-role ScrollView bottom padding off the tab bar height', () => {
    expect(hoursScreenSource).toContain('useTabBarScrollPadding');
    expect(hoursScreenSource).toContain('paddingBottom: tabBarScrollPadding');
  });
});

describe('NannyWeekView', () => {
  it('wires the total testID via WeekTotal', () => {
    expect(nannyWeekViewSource).toContain('hours-week-total');
  });

  it('computes overtime with formatOvertimeDelta rather than hand-rolled math', () => {
    expect(nannyWeekViewSource).toContain('formatOvertimeDelta');
  });

  it('REGRESSION: sizes the FlashList bottom padding off the tab bar height (BUG1)', () => {
    expect(nannyWeekViewSource).toContain('useTabBarScrollPadding');
    expect(nannyWeekViewSource).toContain('paddingBottom: tabBarScrollPadding');
  });

  // §3: one component, mounted by both week views in the status header —
  // the status card says what state the agreement is in, the thread says what
  // was said about it. On the nanny view the week-closed receipt (there is
  // no submit act by design) sits between them when the week has closed.
  it('mounts WeekQueryThread directly under WeekTotal', () => {
    expect(nannyWeekViewSource).toContain('WeekQueryThread');
    expect(nannyWeekViewSource).toContain('hours-week-closed-receipt');
    expect(nannyWeekViewSource).toMatch(
      /<WeekTotal[\s\S]*?\/>\s*\{showWeekClosedReceipt \? \([\s\S]*?<WeekQueryThread/
    );
  });

  // D16, and the whole mechanism by which a query resolves: the parent asks
  // about Thursday, she FIXES Thursday, the roll-up returns the week to
  // `submitted`. Only `approved` is read-only.
  it('never gates day-row editing on a queried week — only an approved one is read-only', () => {
    expect(nannyWeekViewSource).not.toMatch(
      /readOnly[^\n]*===\s*['"]queried['"]/
    );
    expect(nannyWeekViewSource).not.toMatch(
      /onEditEntry=\{[^}]*queried[^}]*\}/
    );
    // The only status the edit path refuses is `approved`, and that decision
    // lives in `isEntryEditable`, one directory over.
    expect(nannyWeekViewSource).toContain(
      'onEditEntry={readOnly ? undefined : openEditor}'
    );
  });

  // §3.1 (M12): the nanny's own entry point. Deliberately unloaded copy, no
  // status change, no new state — a message on an append-only log.
  it('offers "This doesn’t look right" below the money card, through BottomSheetBase', () => {
    expect(nannyWeekViewSource).toContain('hours-flag-link');
    expect(nannyWeekViewSource).toContain('thread.flagLink');
    expect(nannyWeekViewSource).toContain('QueryNoteSheet');
    expect(nannyWeekViewSource).not.toMatch(
      /import\s*\{[^}]*\bModal\b[^}]*\}\s*from\s*'react-native'/
    );
  });

  it('never changes the week’s status from the flag entry point', () => {
    expect(nannyWeekViewSource).not.toContain('queryTimesheet');
    expect(nannyWeekViewSource).toContain('useAddTimesheetThreadMessage');
  });
});

describe('ParentWeekView', () => {
  // Daylight P0-3: the honest "why is Approve disabled" copy now renders
  // inside `WeekTotal` (`actionsNote`, testID `hours-approve-waiting`) —
  // ParentWeekView still DECIDES the copy (the `waitingForHours`/
  // `waitingAfterQuery` keys live in its `actionsNote` computation) and
  // hands it down; WeekTotal stays presentational.
  it('explains why Approve is disabled with honest clock-out submit copy (no fake submit button)', () => {
    expect(parentWeekViewSource).toContain('waitingForHours');
    expect(parentWeekViewSource).toContain('waitingAfterQuery');
    expect(parentWeekViewSource).not.toContain('waitingForSubmit');
    expect(weekTotalSource).toContain('hours-approve-waiting');
  });

  // WP-L: a moment's pause before a query — a quieter reading of the day
  // often explains it (a longer day is a late pickup, a shorter one a
  // school event), so the sheet says that before the note field, not just
  // "tell your carer what looks off".
  it('passes a de-escalation hint into the query sheet', () => {
    expect(parentWeekViewSource).toContain(
      "beforeYouSend={t('queryBeforeYouSend')}"
    );
  });

  // SUPERSEDED by TIER0-CX-SPEC.md §4.3: approving now freezes a gross
  // figure alongside the hours, so the tap opens `ApproveWeekDialog` (an
  // `AlertDialog`, GOLDEN-FIXES #1) instead of calling the mutation
  // directly. The button press only opens the dialog; the mutation call
  // itself still lives in `handleApprove` (asserted below), reached from the
  // dialog's confirm action.
  //
  // Daylight P0-3: the button itself now renders inside `WeekTotal`
  // (`primaryAction`) — the handler that opens the dialog is still owned
  // and passed down by ParentWeekView, as a plain object property rather
  // than a JSX prop.
  it('approve is behind a confirmation dialog (ApproveWeekDialog), not a direct tap', () => {
    expect(parentWeekViewSource).toContain('ApproveWeekDialog');
    expect(parentWeekViewSource).toContain('isApproveDialogOpen');
    expect(parentWeekViewSource).toMatch(
      /onPress:\s*\(\) => setIsApproveDialogOpen\(true\)/
    );
  });

  it('shows ErrorState when the week queries fail — never a silent zero-hour week', () => {
    expect(parentWeekViewSource).toContain('ErrorState');
    expect(parentWeekViewSource).toContain('entriesQuery.isError');
  });

  it('prefers entry-derived carer names and never mislabels a multi-carer week', () => {
    expect(parentWeekViewSource).toContain('resolveWeekCarerHeaderName');
    expect(parentWeekViewSource).toContain('useHouseholdMembers');
    expect(parentWeekViewSource).toContain('resolveMemberDisplayName');
    expect(parentWeekViewSource).toContain('carer_display_name');
  });

  it('REGRESSION: approve/query mutateAsync calls are try/caught, never a bare .then() with no rejection handler', () => {
    // The bug (same class as D7's clock-in double-tap defect):
    // `void mutation.mutateAsync(...).then(onFulfilled)` with no `.catch()`
    // and no surrounding try/catch leaves the promise's rejection path
    // completely unhandled — an "Uncaught (in promise)" in metro.log on any
    // failure, even though the mutation's own `onError` still shows a toast.
    // `void` only suppresses a lint warning, it does NOT attach a rejection
    // handler.
    expect(parentWeekViewSource).not.toMatch(
      /void (approveTimesheet|queryTimesheet)\.mutateAsync/
    );
    expect(parentWeekViewSource).toMatch(
      /try\s*\{\s*await approveTimesheet\.mutateAsync/
    );
    expect(parentWeekViewSource).toMatch(
      /try\s*\{\s*await queryTimesheet\.mutateAsync/
    );
  });

  it('REGRESSION: sizes the FlashList bottom padding off the tab bar height (BUG1)', () => {
    expect(parentWeekViewSource).toContain('useTabBarScrollPadding');
    expect(parentWeekViewSource).toContain(
      'paddingBottom: tabBarScrollPadding'
    );
  });

  it('mounts WeekQueryThread directly under WeekTotal', () => {
    expect(parentWeekViewSource).toContain('WeekQueryThread');
    expect(parentWeekViewSource).toMatch(
      /<WeekTotal[\s\S]*?\/>\s*<WeekQueryThread/
    );
  });

  // P1: the promoted, parent-only `query_note` band is gone from WeekTotal,
  // so nothing may keep feeding it.
  it('no longer hands WeekTotal a queryNote — the thread renders that message to both sides', () => {
    expect(parentWeekViewSource).not.toContain('queryNote={');
  });

  // D-19: an AlertDialog, not a sheet — there is no text input to meet a
  // keyboard, which is the only reason ReopenWeekDialog is a sheet.
  it('puts withdraw-query behind an AlertDialog confirm, beside Approve', () => {
    expect(parentWeekViewSource).toContain('WithdrawQueryDialog');
    expect(parentWeekViewSource).toContain('hours-withdraw-query-button');
    expect(parentWeekViewSource).toContain('tertiaryAction');
    expect(parentWeekViewSource).toContain('useWithdrawTimesheetQuery');
  });

  it('REGRESSION: the withdraw mutateAsync call is try/caught, never a bare .then()', () => {
    expect(parentWeekViewSource).not.toMatch(/void withdrawQuery\.mutateAsync/);
    expect(parentWeekViewSource).toMatch(
      /try\s*\{\s*await withdrawQuery\.mutateAsync/
    );
  });
});

describe('WithdrawQueryDialog', () => {
  it('is an AlertDialog with no text input — the record is not re-litigated here', async () => {
    const source = await readSource('WithdrawQueryDialog.tsx');
    expect(source).toContain('AlertDialog');
    // The doc comment names both in backticks to explain why they are the
    // wrong tools here — check for actual imports, not the substring.
    expect(source).not.toMatch(/import\s*\{[^}]*\bTextarea\b[^}]*\}\s*from/);
    expect(source).not.toMatch(
      /import\s*\{[^}]*\bBottomSheetBase\b[^}]*\}\s*from/
    );
  });
});

describe('QueryNoteSheet', () => {
  it('uses BottomSheetBase, never a bare RN Modal (GOLDEN-FIXES #1)', () => {
    expect(queryNoteSheetSource).toContain('BottomSheetBase');
    // The doc comment itself references `<Modal>` in backticks to explain the
    // rule — check for an actual RN Modal import, not the substring anywhere.
    expect(queryNoteSheetSource).not.toMatch(
      /import\s*\{[^}]*\bModal\b[^}]*\}\s*from\s*'react-native'/
    );
  });

  it('disables submit until a note is entered', () => {
    expect(queryNoteSheetSource).toMatch(/disabled=\{!note\.trim\(\)/);
  });

  // WP-L: an optional quiet block above the note input — rendered only when
  // a caller passes it, so the nanny's flag entry point (no prop passed)
  // stays exactly as it reads today.
  it('renders an optional beforeYouSend block above the note input, only when passed', () => {
    expect(queryNoteSheetSource).toMatch(/beforeYouSend\?:\s*string/);
    expect(queryNoteSheetSource).toContain('${testID}-before-you-send');
    expect(queryNoteSheetSource).toMatch(/beforeYouSend[\s\S]*?<Textarea/);
  });
});

/**
 * A name slot with no fallback renders a sentence with a hole in it. Caught on
 * the simulator during the launch-pass remediation: the parent's Hours screen
 * read "Approve unlocks once  has logged hours this week." — two spaces, no
 * name — whenever `resolveWeekCarerHeaderName` had nobody to name.
 *
 * The lead line in the same file already forks for this (`lead.parent` /
 * `lead.parentNoCarer`). These two status sentences did not. Source-text
 * assertion, matching this file's existing approach.
 */
describe('ParentWeekView status copy never interpolates an empty name', () => {
  it('forks both waiting sentences on carerName', () => {
    expect(parentWeekViewSource).toContain('waitingForHoursNoCarer');
    expect(parentWeekViewSource).toContain('waitingAfterQueryNoCarer');
    // Neither may be reached without a name in hand.
    expect(parentWeekViewSource).toMatch(
      /carerName\s*\?\s*t\('waitingForHours',/
    );
    expect(parentWeekViewSource).toMatch(
      /carerName\s*\?\s*t\('waitingAfterQuery',/
    );
  });
});
