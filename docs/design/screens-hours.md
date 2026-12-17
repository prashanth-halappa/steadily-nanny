# Hours & pay — screen spec (Daylight v2, Direction C)

Reads with [`01-LAWS.md`](./01-LAWS.md) and [`00-FOUNDATIONS.md`](./00-FOUNDATIONS.md).

Owners: `apps/mobile/src/domains/timesheet/components/HoursScreen.tsx`,
`HoursHeroBand.tsx`, `WeekTotal.tsx`, `WeekProgressTracker.tsx`,
`WeekShapeRow.tsx`, `HoursActionFooter.tsx`, `EmptyDaysRow.tsx`,
`WeekMoneyCard.tsx`, `NannyWeekView.tsx`, `ParentWeekView.tsx`,
`TimeEntryDayRow.tsx`, `WeekEarningsLine.tsx`, `PaidStateSection.tsx`, and
`apps/mobile/src/domains/pay/components/PayRateRow.tsx`.

This is the screen where the app is a record between two parties. Everything
here is judged on whether hours and money are unambiguous, legible, and hard to
misread — warmth is secondary and precision is not negotiable.

> **As shipped (Daylight v2).** The full statement rebuild in §1–§5 landed:
> `HoursHeroBand.tsx` owns the H1, week nav, the 40/48/700 tabular figure,
> a role-resolved lead sentence, a per-day bar chart, a worked-vs-scheduled
> track, and the delta caption; `WeekTotal.tsx` slimmed to the status card only (it
> renders nothing when it has nothing to say about the agreement);
> `WeekMoneyCard.tsx` merges `WeekEarningsLine` and the paid state
> (`PaidStateCard` was renamed `PaidStateSection` — it no longer renders a
> card); `TimeEntryDayRow` is the ledger row with the `editedMarker` key.
> Two content deviations from this spec: the money card keeps "Estimated
> gross"/"Approved gross" (docs/11-MONEY.md requires the state label beside an
> amount), and the rate sub-line renders only when the whole week priced at a
> single rate with no overtime multiplier — a week crossing a raise has no one
> true "× rate", so it is omitted and the breakdown sheet says the rest.

> **As shipped (Direction C, Hybrid).** The tab is "Hours & pay"
> (`hours:title`, `common:tabs.hours`). Top to bottom:
>
> 1. **Header** (`HoursHeroBand`): H1 + settings gear; subtitle
>    "<family> · <carer>" (`hours-family-name`, `hours-carer-name`; the nanny
>    sees only the family); the **rate row** (`PayRateRow`, `hours-rate-row`:
>    "Rate £18.00/hr · Agreed" — an *additional* entry point to
>    `/settings/pay/[carerId]` or `/settings/my-pay`; the Settings rows stay);
>    the week arrows. **The lead sentence was removed** (owner-approved); the
>    figure, bars and track left the band.
> 2. **Status card** (`WeekTotal`): status headline, "Last hours added
>    Fri 11 Dec, 18:04" (`hours-last-added`, newest non-voided entry — there is
>    no "Sent", because there is no submit step), the figure (`hours-total`,
>    `hours-days-worked`, `hours-overtime`, `hours-empty-week`), the gross
>    "£580.50 · at £18.00/hr" (`hours-status-gross`, `hours-status-rate`; only
>    from a server-priced week, pressable → breakdown), and the tracker
>    **Logged → Opened → Approved → Marked paid** (`hours-progress`,
>    `hours-progress-step-<key>`, from `utils/weekProgress.ts`; `unknown` is
>    never drawn lit). Everything the card said before — the nanny's
>    `hours-timeline-*` sentences (reopened / logged / opened / approved-then-
>    changed / waiting), appreciation, week-changed (D79, GOLDEN-FIXES #56),
>    viewed notes, lock note / reopen, pay boundary — stays under the tracker.
>    The headline stays `H3` (P0-5), not the mock's 12px pill.
> 3. **Week shape** (`WeekShapeRow`): `WeekBars` + worked-vs-scheduled
>    `SplitTrack`, a slim row under the card.
> 4. Week-closed receipt, money card, flag link, thread — unchanged order.
> 5. **Day rows**: a single-entry day is one line "Mon 7 · 8:02–17:05 · 30m
>    break · 8h 33m"; multi-entry days keep per-entry rows. Runs of empty days
>    collapse into one muted "Fri–Sun · No hours" row (`EmptyDaysRow`,
>    `hours-empty-days-<from>`) — never today, never a day holding an add-hours
>    prompt.
> 6. Footer extras (add hours, reimbursements, expenses, payments, export) —
>    unchanged order and ids.
> 7. **Parent sticky footer** (`HoursActionFooter`, `hours-action-footer`),
>    in-flow under the list (never absolute, so it can't occlude a row):
>    submitted → [Ask <carer>] [Approve £X] (Approve still opens
>    `ApproveWeekDialog`); no rate → [Ask] [Set a rate to approve] →
>    `/settings/pay/setup/[carerId]`; queried → [Withdraw the question]
>    [Approve, disabled]. Approved / no-hours weeks keep their actions in the
>    card (the disabled "Approved" button Maestro asserts). Helpers get no
>    buttons and see the blocking reason. The nanny has no footer.

---

## 1. Point of view — `WeekTotal` is a screen wearing a card

This is my one "solving the wrong problem" call, and it belongs here.

`WeekTotal.tsx`'s own module doc lists **eleven conditional bands stacked inside
a single `CardContent`** (`WeekTotal.tsx:68–86`): week nav, carer name row,
status pill row, parent status headline, query note, total + overtime, empty-week
note, approved-appreciation line, earnings line, reopened-reason caption,
approved-lock caption *or* reopen button, pay-boundary explainer, actions note,
primary action, secondary action. Fifteen possible children, all flat siblings,
all separated by `mt-3` / `mt-4`, all inside one 20px-radius white rectangle.

That is not a card. A card is one idea. This is the entire week statement, and
because everything in it is a flat sibling at roughly the same weight, the two
things that actually matter — **the hours figure** and **what state the agreement
is in** — have no more visual claim than the pay-boundary explainer beneath them.
A carer opening this screen to check "did they approve my week and what am I
owed" reads six lines of similarly-weighted text to find out.

**The screen I would build instead: a statement, not a card stack.**

```
HERO BAND     the figure and the agreement state, on the wash, no card
  ─────────────────────────────────────────────
STATUS CARD   L1 or positive — the one thing to do or the settled fact
  ─────────────────────────────────────────────
WEEK CLOSED   nanny receipt — closing beat; no submit act by design
  ─────────────────────────────────────────────
DAY ROWS      L3 — what happened, per day
  ─────────────────────────────────────────────
MONEY CARD    L3 — gross, breakdown link, paid state
  ─────────────────────────────────────────────
EXTRAS        L4 — expenses, reimbursements, export
```

Five blocks, each with one job, in the order a person actually asks the
questions: *how much*, *is it settled*, *from what*, *worth what*, *anything
else*. `WeekTotal` keeps its role as the **status card only** and sheds nine of
its fifteen children to blocks that already exist or are trivially split out.

This is an **L**-sized change and it is the single biggest credibility win
available in the app. Everything else in this document is S or M and can ship
without it.

---

## 2. Layout

```
┌ ScreenWash kind="brand"                                  absoluteFill
│
│  ┌ HERO BAND ──────────────────────────── no card, on the wash
│  │  H1 "Hours & pay"                               32/40/600
│  │  Body  "<family> · <carer>"
│  │  PayRateRow  "Rate  £18.00/hr  [Agreed]"
│  │  WeekNavHeader   ‹  10–16 Aug  ›   tabular, mutedStrong, 44pt targets
│  └──────────────────────────────────────────────────────
│  ┌ STATUS CARD (WeekTotal) — headline, last hours added,
│  │  SignatureHeroBold "38h 30m" + days worked + overtime | gross "at rate",
│  │  tracker Logged → Opened → Approved → Marked paid
│  ┌ WEEK SHAPE — WeekBars + SplitTrack (omitted with no hours and no roster)
│
│  gap 16
│  ┌ STATUS CARD ─────────── L1 | positive | default  (WeekTotal, slimmed)
│  ┌ WEEK-CLOSED RECEIPT ─── nanny only (`ReceiptCard`, persistent)
│  ┌ DAY ROWS ────────────── L3  TimeEntryDayRow ×n
│  ┌ MONEY CARD ──────────── L3  WeekEarningsLine + PaidStateCard
│  ┌ EXTRAS ──────────────── L4  expenses, reimbursements, export
└
```

**Week-closed receipt.** There is deliberately no carer-facing submit act
(timesheet.schema.ts PRODUCT DECISION). When her last scheduled shift of the
current week has ended and she has hours on the clock, a persistent positive
`ReceiptCard` (`hours-week-closed-receipt`) sits directly under `WeekTotal` as
her closing beat. It does not fire on an approved week — `WeekTotal`'s
appreciation block already owns that settled fact.

*(Superseded by Direction C: the figure now sits inside the status card, and
the lead sentence is gone. The reasoning below about size and tabular figures
still holds.)* **The figure moves out of the card and into the hero band.** It is the answer to
the question the tab exists for; it does not need a container. At
`signature.heroBold` 40/48/**700** (up from 600) tabular on the wash it reads at
11.29:1 and is unambiguously the largest thing on the screen — which, on a
screen about how many hours were worked, it should be.

**The bars and the track are data, not decoration.**
[`03-ART-DIRECTION.md`](./03-ART-DIRECTION.md) still forbids a hero *image* on Hours:
an illustration beside a number someone is paid on costs credibility. A bar
per day of *her own hours*, and a worked-vs-scheduled track, are the same
record as the figure — they turn the total into a week she can see at a
glance. They do not ship while the week is still loading (the figure slot is
a skeleton; charting a fabricated week would be the same lie as painting
`0m`). `WeekBars` / `SplitTrack` live under the figure; the lead sentence
(`hours:lead.nanny` / `hours:lead.parent`) sits above it.

If the L-sized restructure in §1 is not taken, the minimum viable version is:
**move only the figure and the week nav into the hero band, and leave the rest of
`WeekTotal` as-is.** That is an S change and captures most of the hierarchy win.

---

## 3. The status card (L1 / positive / default)

`weekTotalTone()` (`WeekTotal.tsx:198–206`) already derives the right tone and
its logic is correct — keep it exactly:

| Timesheet status | Viewer | Tone | Rung |
|---|---|---|---|
| `approved` | either | `positive` `#E9EFEB` | settled fact |
| `queried` | either | `attention` `#F4EADC` | **L1** |
| `submitted` | parent | `attention` | **L1** |
| `submitted` | nanny | `default` | L3 |
| open / none | either | `default` | L3 |

What changes is what those tones *look like*, per the v2 ladder:

```
Card tone={weekTotalTone(...)}  p-5.5  gap-3
  Row: IconChip tone="brand"|"hours"
       H3  <the sentence>                            foreground
       [StatusPill]  (nanny viewer only — unchanged)
  Body  <the detail / query note>                    mutedStrong
  Button size="lg" variant="default"  <primary>      (parent: Approve)
  Button variant="ghost"              <secondary>    (parent: Query)
```

- The parent's status headline is a `MetadataLabel` today
  (`WeekTotal.tsx:350–354`) — 13px. **The sentence telling a parent they owe an
  approval is the smallest text in the card.** It becomes `H3`.
- The nanny's `StatusPill` stays for queried / not-submitted / approved-adjacent
  states (P0-5 was right to add it) and inherits the new AA-passing fills —
  `confirmed` is now `#DEE7E2` / `#2F5A42` at 6.25:1, up from 4.10:1.
- **Submitted, nanny viewer: the pill is gone.** "With the family" told her the
  week had left her hands, not whether anyone had opened the hours her rent
  depends on — five minutes and five days read the same. A three-step timeline
  (`hours-status-timeline`) replaces that pill: hours logged (done), opened by
  the household (done when `parent_viewed_at` is set, otherwise the not-opened
  wording), waiting for approval (pending). The parent viewer never sees it —
  they *are* the opening. Queried keeps the pill; approved keeps the
  appreciation block.
- `Approve` at `size="lg"`, full width, `variant="default"`. `Query` as
  `ghost` with `text-destructive` — correct as built.
- `Query`'s `QueryNoteSheet` opens with a quiet `beforeYouSend` aside above the
  note field, offering a quieter reading of the day before the note is typed
  (§7 Voice: acknowledgement, not grading).
- Never colour an approved sentence green: `success` on `surfacePositive` v2 is
  4.26:1. Approved sentences are `foreground` on the green ground (13.55:1). The
  ground carries the meaning; the words stay readable.

### 3.0a The week-changed block (D79)

`hours-week-changed` — one block, both shapes of "this week changed after it
was approved", both roles. It sits directly under the status headline, with
the **same anatomy as the appreciation line** below (`Body` → `Figure28`
tabular → `Small` muted), because it answers the same question from the other
side: what is this week worth, and what does the approved total not cover?

Two shapes reach it, and the fork is whether money had already moved:

| Shape | Row state | Compared against |
|---|---|---|
| **paid** | `approved` + `hours_changed_after_payment_at` (102) — the approval and the payments stand | the FROZEN snapshot vs `revised_earnings`, the wire-only live figure the server adds for exactly this week |
| **unpaid** | demoted to `submitted`, carrying `previous_approval` (111) | the receipt vs the week's ordinary LIVE earnings |

The unpaid shape is gated on `reopen_reason` being null. A **manual** reopen
also writes `previous_approval`, but it was never silent — the parent did it
and typed a reason, and `hours-earnings-line-reopened-note` already renders
that. This block is for the demotion nobody performed. The manual reopen's
receipt still earns its keep in `ApproveWeekDialog`'s supersedes line.

`WeekTotal` takes it as ONE pre-formatted object (`headline`, `amountLabel`,
`detail`), so the caller owns every string — the card holds no timezone, no
currency and no role-specific money copy. **`amountLabel: null` omits the
`Figure28` entirely**, and it is null on every branch where the delta is not
derivable: no revised figure (an older API), a non-`ok` earnings state, two
different currencies, or a week that SHRANK. Those branches state the
sentence, and where both totals are known they state both — never a `£0.00`
standing in for "we don't know" (`docs/11-MONEY.md` §4). Same discipline the
appreciation line's gross has.

The **nanny sees the figure** on the paid shape. The "no figures" rule governs
the lock screen, not her own pay record on her own device
(`attention-and-notifications.md` §1.4 applies the same reasoning to
`timesheet_queried`'s note). On the unpaid shape she gets no figure, because
the week is being worked out again and there is no settled total to state a
tail against. Her `hours-flag-link` is prefilled on the paid shape with
"About the {{hours}} I logged on {{date}}, after this week was settled: " —
"About", not an accusation; she states a fact and continues in her own words.

**Who added the hours.** The block must never say the nanny logged hours a
parent added. Both shapes fork on the entries that arrived after the approval
(for the paid shape, after `approved_at`; the roll-up stamps the
changed-after-payment flag after the insert, so it cannot be the cutoff): if
every one was added by the same parent, the headline and detail name that
adder ("You added…" to the parent who did, "{name} added…" to everyone else).
Mixed or nanny-added entries keep the existing "{name} logged" wording. The
nanny's prefilled flag text forks the same way. While this block shows, the
ephemeral "hours changed after approval" caption stays out of its way.

`WeekMoneyCard` and `PaidStateSection` are untouched by any of this. "Paid"
stays true *of the approved total*; this block says what the approved total
does not cover.

### 3.1 The appreciation line

`hours-approved-by-note` (`WeekTotal.tsx:392–411`) — "Approved by the Ahmeds on
14 August. £462.00." This is the best-written string in the app and it should be
promoted, not buried as the sixth band. On an `approved` week it becomes the
status card's `Body`, directly under the `H3`, with the amount in `figure`
tabular on its own line. And the existing rule stands and must never be relaxed:
**the money clause is omitted, never fabricated, when the total is not known**
(`docs/11-MONEY.md`).

---

## 4. Day rows (L3)

`TimeEntryDayRow.tsx`. This is a ledger and it must read like one.

```
rounded-row  bg-card  px-4  py-3  + elevation.row   min-height 56
  Left   MetadataLabel  "Mon 11"          13/18/600  mutedForeground
         Figure         "9:02 AM – 5:31 PM"  16/24 tabular  foreground
         Small          "30m break"        14  mutedForeground   (when > 0)
  Right  Figure         "7h 59m"           16/24 tabular  foreground  right-aligned
```

Non-negotiables for this block:

- **Every figure tabular, right edge aligned.** Seven day totals in a column
  that do not share a decimal position is the definition of a number that
  doesn't read as a number.
- A row that is still running shows `LiveDot` + `surfaceLive` ground. Register 3
  is valid here — someone genuinely is on the clock.
- A corrected entry carries a `metadataLabel` "Edited" marker. Who changed a
  recorded hour, and when, is the thing two parties argue about; the record
  should say so on the row, not only in a sheet.
- An approved week's rows lose their press affordance entirely rather than
  showing one that will be refused. `onEditEntry={readOnly ? undefined : ...}`
  already does this (`NannyWeekView.tsx:360`) — keep it, and add a
  `metadataLabel` lock line once per list, not per row (`approvedLockNote`
  already exists at the card level; do not duplicate it down the list).

### 4.1 "Not logged yet" lines, provenance, and the add-hours actions

**"Not logged yet" line.** On a day with no live (non-voided) entry of hers,
each past scheduled shift renders one pressable line in place of "No hours
logged": `9:00 AM – 5:00 PM · not logged yet`, `Body` tabular
`text-muted-strong`, a `ChevronRight` in the same slot as `TimeEntryRow`'s
(`hours-unlogged-shift-<shiftId>`). The day total stays `0m`. A tap opens the
add-hours sheet prefilled from that shift (date, start, end, `shift_id`).
Qualifying shifts are `confirmed`/`completed`, **ended**, on a day with no live
entry; a day that has any entry never gets the line, even beside a split shift
that no entry overlaps, so the claim is never false on the ledger. **The gate:**
nothing is claimed while the week's shifts are loading or errored (the list
falls back to entry days plus today), and nothing is shown to a past member.
Affordances are absent, not disabled.

**Provenance markers.** An entry not created by a live clock-in carries a
`metadataLabel` in the marker slot, before "Edited": "Added later" (the nanny
added it), "Added by {name}" (a parent did; the nanny and co-parents see the
name), "Added by you" (the viewing parent). They coexist with "Edited" because
they answer different questions: who put the row there, and whether it moved
since, so a corrected late entry reads `Added later  Edited`. Voided rows show
neither. A collapsed day gains "{n} added later", for the same reason
"Edited" is never hidden behind the collapse. Rows from before the feature
carry no label.

**Standing action (L4).** First child of the list footer, a ghost link, not a
peer of the status card. Nanny: "Add hours you worked", opening the sheet on
a default draft (the week's latest finished day, 9:00 AM – 5:00 PM, never a future time). Parent: "Add hours for
{name}" for the selected nanny. Hidden for a past member and when the week is
wholly in the future.

**Parent on-behalf add.** The parent's sheet says the nanny will see the
parent added the hours, and submits through the parent route. A parent Hours
week gets a tab for **every active nanny, every week**, so a week she logged
nothing in is still reachable; the default tab prefers a nanny who has rows
that week.

**Pre-submit week note.** The consequence of an add is stated in the sheet,
above submit, not in a toast (the toast stays "Hours added"). Nanny, approved
unpaid week: it goes back to {family} to approve again. Parent, approved
unpaid: approving again will be needed. Parent, paid: the approved total
doesn't change and the hours can't be edited afterwards. Shown only once the
week's status and payments are known.

**Paid week, nanny.** The server refuses her add (`week_paid`). The sheet keeps
what she typed, says so, and offers "Send to {family}": it closes first, then
opens the week thread composer prefilled and editable with her date and range.

**Approve dialog.** When the selected nanny has a past scheduled shift with no
hours that week, the dialog adds one muted line, "{name} has no hours logged
for the shift on {days}", under the body. It states, never gates: Approve stays
enabled. The line is passed only when the gate above holds, and when it shows
it replaces the "Nothing unusual" reassurance. Added entries also keep a week
from reading "Nothing unusual".

---

### 4.2 Snap to schedule: the "Clocked" line

A live punch within **5 minutes** of the shift's scheduled start or end, early
or late, counts as the scheduled time. The server applies it at clock-out to
both ends (`snapToSchedule`, `SNAP_TO_SCHEDULE_MS` in
`timesheetCommandService.ts`); the real taps stay in `observed_clock_in_at` /
`observed_clock_out_at`. It is two-directional on purpose: a snap that only
trims early-ins and late-outs is one-way rounding, which the US DOL rejected
(FLSA2026-8).

- **Only watched ends snap.** A start she corrected (running card or clock-out
  sheet) and a finish she typed are her declarations and stand. Hours added
  later, edits and unscheduled clock-ins never snap.
- **The snap never fails a clock-out.** If the snapped span would be inverted,
  over the session ceiling, or overlap another entry, the real times are kept.
- **Row.** The range shows the counted times. When the real taps differ at
  minute level, one muted line sits under it: `Clocked 8:58 AM – 5:01 PM`
  (`hours-entry-clocked-<id>`, `hours:clockedMarker`). Both roles see it.
- **Not "Edited".** A gap of up to 5 minutes between observed and counted is a
  snap, not a correction (`wasEntryEdited`, and the server's
  `wasTimeEntryEdited` for the nothing-unusual check). Accepted limit: a hand
  correction of 5 minutes or less also reads as unedited.
- **Accepted limit.** A finish snapped forward sits up to 5 minutes in the
  future, so a new clock-in during those minutes is refused as an overlap.
- Applies in every region, including California, where rounding law is
  unsettled (*Camp v. Home Depot*, pending). No setting, no running balance.

## 5. The money card (L3)

`WeekEarningsLine` + `PaidStateCard`, currently the ninth band of `WeekTotal`
and a separate footer card respectively. Merge into one L3 card:

```
Card tone="default"  p-5.5  gap-3
  Row: IconChip tone="hours" icon=Wallet
       H4  "Estimated" | "Approved"
  Figure  "£462.00"   28/34/700 tabular    ← the amount reads as an amount
  Small   "38h 30m × £12.00"  mutedForeground
  Pressable text-primary  "See the breakdown"     → EarningsBreakdownSheet
  ── (gap-4, no divider) ──
  Small   "Paid £462.00 on 16 Aug"  |  "£462.00 still owed"
```

`docs/11-MONEY.md` governs every figure here. Reimbursements stay in their own
card (they are not wages) — that separation is correct and stays.

The one visual rule this card must obey: **the gross amount and the hours figure
never appear at the same size.** Hours is the hero band at 40; gross is 28. If
they match, a reader glancing at the screen cannot tell which number is money.

---

## 6. Personas

Both roles get the same skeleton; the fork is who acts.

**Nanny** (`NannyWeekView`) — her own week, her own total, her own status
(timeline on a submitted week, pill otherwise), her corrections, her expenses,
her paid state. She never sees an Approve button
and never sees another carer's hours (the `currentUserId` filters at `:282–284`
and `:159–161` fail *closed*, which is the correct instinct for a money screen
and must not be softened). When her last scheduled shift of the current week
has ended and she has hours, the week-closed receipt under `WeekTotal` is her
closing beat — there is no submit button, by design.

**Parent** (`ParentWeekView`) — the carer's name above the figure, Approve and
Query as the card's actions, reopen on an approved week. `readOnly` for helpers
and past members.

**Past member.** `isReadOnly` strips every write. The screen must *say* so
rather than just showing nothing: one `metadataLabel` line under the hero band —
"You're no longer with this household. Your record stays here." Silently
missing buttons reads as a bug on a screen about money.

---

## 7. States

| State | Treatment |
|---|---|
| **Loading** | Hero band paints with the week label immediately (it is derived locally). Figure slot shows a `40×140` skeleton bar, then three day-row skeletons. Never a full-screen spinner — the current `LoadingIndicator` at `HoursScreen.tsx:222–226` blanks the whole tab including the title. |
| **Empty week** | Hero figure shows `0m` in `mutedForeground`, and `hours-empty-week` explains it. Existing behaviour (`WeekTotal.tsx:379–386`) is right; it just moves into the hero band. |
| **Hours error** | `ErrorState variant="network"` + retry replaces the list. |
| **Earnings error, hours OK** | Day rows and the hours figure stay; the money card degrades to a retry line. This split already exists (`NannyWeekView.tsx:268–277`) and is exactly right — **a money read failing must never make the hours look wrong.** |
| **Offline** | Banner above the hero band. Corrections queue; the screen never claims a figure is settled while a write is pending. |
| **Shifts loading / error** | No "not logged yet" lines, no approve-dialog line; the day list is entry days plus today. A claim is never made from an unknown. |
| **Past member** | The screen keeps its full shape and its full data — this is the record she is owed, and the one surface with something true to show her. `readOnly` strips the verbs (handlers become `undefined`, so affordances are ABSENT, not disabled) and `hours-past-member-note` under the hero band says why. `ScreenHeader` also takes `readOnly`. See §6. |

---

## 8. Copy tone

- The weekly approve dialog opens with what she did (`{{name}} worked {{hours}}`), then the figures, then what locks — same data and the same six-way ladder, opposite register.
- Say the number, then say what it is. "38h 30m" then "this week", not "Total
  hours worked this week: 38h 30m".
- Status sentences are written from the reader's side. The nanny's week is "With
  the family", never "Ready for your approval" — `timesheetPillLabel`'s role
  fork (`WeekTotal.tsx:225–239`) already gets this right and is a model for the
  rest of the app.
- Never grade anyone. No "on time", no streaks, no percentage of shifts covered.
  This is a record, not a performance review.
- Amounts always carry their currency symbol and always come from `formatMoney`.

**Voice:** [`02-VOICE.md`](./02-VOICE.md) governs all copy in this screen, including the milestone-tier tables.

---

## 9. Illustration

`empty-hours` only, at `variant="inline"` 160×160pt, for a week with no entries
at all. No hero illustration — on the money screen the figure is the hero, and
an image beside it would be the one place in this app where decoration sits next
to a number someone gets paid on.

That ban is about *images*, not about the week's own numbers. The per-day bars
and the worked-vs-scheduled track in the hero band are the hours themselves,
drawn as a shape. They are the same data as the figure, not a picture next to
it.
