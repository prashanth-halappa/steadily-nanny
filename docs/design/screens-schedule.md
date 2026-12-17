# Schedule — screen spec (Daylight v2)

Reads with [`01-LAWS.md`](./01-LAWS.md) and [`00-FOUNDATIONS.md`](./00-FOUNDATIONS.md).

Owners: `apps/mobile/src/app/(private)/(tabs)/schedule.tsx` (role fork),
`src/domains/schedule/components/ScheduleShiftsScreen.tsx`,
`AgendaView.tsx`, `CrossFamilyRhythmView.tsx`, `SchedulePatternBanner`.

---

## 0. Direction C (as built — supersedes §2 and the row specs below where they differ)

Design source: `project/Hybrid-Schedule.dc.html` (row C). Same Daylight tokens;
the changes are layout and wording. Nothing was removed — every earlier element
is still reachable (see the table at the end of this section).

```
┌ PINNED (testID schedule-controls-bar) — every state, empty/error included
│  H1 "Schedule" (nanny: "This week" on the current week)   [Today] [⋯] [+] [gear]
│  family name (Body semibold, primary)                     schedule-family-name
│  ( ‹ )   "14 – 20 Dec"                       ( › )        schedule-week-prev/label/next
│          "36h confirmed · 3h asked · 4h not booked"       schedule-week-total
│  Mon Tue Wed [Thu] Fri Sat Sun  + one status dot each      schedule-day-strip
├ SCROLLS (list header, schedule-agenda-now)
│  lead: nanny "N shifts"; parent with 2+ carers the per-carer breakdown;
│        past member "Read-only · …"                          schedule-lead / -header-read-only
│  "Everyone's hours added together." (parent, 2+ carers)    schedule-week-total-note
│  "Your usual week" (nanny)                                  schedule-shifts-usual-week-link
│  one usual-week row per carer (compact; attention ground unless accepted)
│  cover-inputs retry                                         schedule-cover-retry
├ AGENDA (one week)
│  DayHeader "Thursday · 17 Dec"  Today chip · day total
│  8:00 │ card "Andrea · 9h"  [Confirmed]       ← time gutter left of every row
│  5:00 │
│  live: apricot bar + "Andrea · with Nia now" / "Clocked in at 8:02"
│  asked cover ask: [Asked] + "Reply by …" + ⋯ → Change / Withdraw the ask
│  gap: dashed amber card "Not booked" / "Care needed for Nia · 4h" / cause /
│       slices / [Ask Andrea] [I'm covering this] (+ recipient caption)
│  "Mon 14 Dec – Wed 16 Dec · 27h" → "Andrea · 3 days / 9h a day" (tap expands)
│  "Sat 19 Dec – Sun 20 Dec   No care planned"
│  footer "Show the next week"
└
```

**Paging (D-S2).** Every view pages one week with the arrows over the same
−104 … +12 range. "Today" returns to the current week and scrolls the Agenda to
today's header. A `focusUncovered` deep link lands on the gap's own week (date
resolved as a calendar date, never through a zone) and highlights the row; the
landing applies once, so the arrows still work afterwards.

**⋯ sheet (D-S1, D-S6).** `ScheduleMoreSheet`: the Agenda / Week / Rhythm switch
(same `calendar-view-*` ids and persisted preference; Rhythm still nanny-only
with 2+ households) and, for a parent with gaps on screen, the explainer plus
"Change our care hours" (`schedule-uncovered-explainer`,
`schedule-uncovered-hours-explainer`).

**Summary (D-S7).** From `weekCoverSummary`; segments at zero are left out.
Not booked is shown only to a cover viewer whose care hours loaded (never to a
nanny, never after a failed read). Hidden while loading, on error and for a past
member — no "0h confirmed" fact without an answer. Same gate for the strip dots
(green = confirmed, amber = asked or not booked).

**Folds (D-S4).** Two or more consecutive days that each hold exactly one plain
confirmed/completed shift with the same carer, times, status, kind and children
fold into one row; a day with an away band, gap, ask, parent cover, live clock,
short notice or time-off clash never folds, and today never folds. Tapping opens
the per-day rows (each still opens shift detail). Runs of empty days fold into
one line: "No care planned" for a parent whose care hours loaded, else "No shifts".

**Status words.** Confirmed / Asked / Not booked (`shifts.statusPending`,
`cover.rowPillPending` = "Asked"; `cover.rowPill` = "Not booked"). The same keys
feed Week view's legend, shift detail and the Today card, so the words agree.

**Sub-screens** (shift detail, extra shift, respond, build, usual week, adjust
sheet) already use the Daylight tokens C is drawn in; they keep their structure
(D-X2) and pick up the new status words.

| Earlier element | Where it is now |
|---|---|
| CalendarViewSwitcher in the bar | ⋯ sheet, same ids |
| Continuous Agenda (pages above/below) | arrows, same range; "Show the next week" footer kept |
| NOW block / "Today" jump | list header `schedule-agenda-now`; "Today" button |
| Week total Figure "Xh scheduled this week" | the summary line, same `schedule-week-total` id |
| Parent one-carer lead ("X is with the children N days") | replaced by the summary (D-S7) |
| Gap explainer above the first gap | ⋯ sheet |
| Change / Withdraw the ask on the row | row ⋯ (and shift detail) |
| LiveDot | apricot bar, same `schedule-shift-live-<id>` id |
| Long ask label "Ask X to start at 9:00" | "Ask X"; the time is in the gutter |
| Gap row icon chip / "Not booked yet" pill | dashed outline + "Not booked" title |
| Empty day headers | folded "No care planned" / "No shifts" lines |

---

## 1. Point of view — this screen is the one that is closest to right

Schedule is the app's best-structured surface and the least in need of
reinvention. The `AgendaView` day-group + row model is correct, the decision to
stop letting `SchedulePendingScreen` take over the whole tab
(`schedule.tsx:5–11`) was the right call, and the uncovered row already does the
hardest thing in the product: it names a gap, names its cause, and offers two
different people two different ways to close it.

What it lacks is the same thing Today lacks — **one loudness setting.** A
confirmed shift, a pending shift, a cancelled shift and an uncovered window are
four rows of the same height, in the same 16px radius, differing by a pill and a
3px bar. And it lacks a screen anchor: there is no single figure that says how
much care this week actually adds up to, which is the number a parent opens this
tab to reconcile.

---

## 2. Layout

```
┌ ScreenWash kind="brand"                                    absoluteFill
│
│  ┌ HERO BAND ──────────────────────── no card, on the wash
│  │  H1 "Schedule"                              32/40/600
│  │  Small subtitle                             mutedStrong
│  │  Small lead line                            mutedStrong  ← role-forked
│  │  Small "Week of 10 Aug" mutedStrong         14/21 tabular
│  │  Figure "38h 30m this week"  28/34/700 tabular foreground   ← new anchor
│  └───────────────────────────────────────────────────────
│
│  WeekStrip                        (existing week-strip.tsx)
│  SchedulePatternBanner            (parent/helper only, when a pattern is live)
│  CalendarViewSwitcher             (agenda | rhythm — nanny only for rhythm)
│
│  FlashList: day groups
│     ┌ DayHeader (shared) "Monday · 10 Aug"     DayGroup 17/24/600
│     │                   "Today" chip when isToday
│     │                   "8h 00m"               Figure  tabular   right
│     ├ NowLine                    highlight     (today only, static)
│     ├ L1  uncovered row      surfaceAttention
│     ├ L2  live shift row     surfaceLive          (today only)
│     ├ L3  shift row          card + elevation.row
│     └ L4  resolved row       muted, no elevation
│
│  FAB / footer action: "Add a one-off shift"
└
```

**The week-total anchor is new and it is the highest-value addition on this
screen.** `AgendaView` already computes `totalMinutes` per day header
(`AgendaView.tsx:546–551`), excluding cancelled and declined. Summing those into
a week figure is arithmetic the screen has already done. Put it in the hero band
at `figure` 28/34/700 tabular. A parent reconciling the week against the Hours
tab currently has to add seven day totals by eye.

---

## 3. Row rungs

`AgendaView.tsx` already has the right predicates: `RESOLVED_STATUSES`
(cancelled, declined) and `NEEDS_ACTION_STATUSES` (pending, draft). v2 maps them
onto rungs instead of onto a 3px bar.

| Rung | Row | Ground | Elevation | Time text | Right side |
|---|---|---|---|---|---|
| **L1** | uncovered window | `surfaceAttention` `#F4EADC` | `cardProminent` | `Figure` tabular `foreground` | `pending` pill + inline actions |
| **L2** | shift in progress | `surfaceLive` `#FDF5EF` | `liveCard` | `Figure` tabular | `LiveDot` |
| **L3** | confirmed / pending shift | `card` | `row` | `Figure` tabular `foreground` | `StatusPill` on every status but completed (confirmed shows its green pill since 2026-11-25; a running shift shows the LiveDot instead) |
| **L4** | cancelled / declined / parent cover | `muted` `#F0E9ED` | none | `Body` `mutedForeground`, strikethrough on resolved | `cancelled` / `declined` pill |

Changes to make:

- **Retire the 3px accent bar** (`AgendaView.tsx:353–368`). It is
  `warningStrong` — a hue the system has now formally decontented for anything
  but non-text marks — and it duplicates what the `pending` pill already says.
  A pending row is distinguished by its pill; that is enough at L3. Removing it
  also removes the `ROW_RADIUS = 16` magic constant at `:55`.
- **Keep the highlight border** on a focused uncovered row (`:234–236`, 2px
  `warningStrong`). It is a transient deep-link focus ring, not a status mark,
  and a ring is the one border Daylight allows for focus.
- Row time text is currently `Body tabular` — keep tabular, promote to `Figure`
  (16/24 tabular in `foreground`) so the time column reads as a column. This is
  a rename at the call site, not a size change; the point is that the *rest* of
  the row stops competing with it.
- Parent-cover rows stay at L4 on `bg-muted` with the "Ali is covering" line —
  correct as built. They carry no `StatusPill` (`:393`) which is also correct: a
  parent covering their own child is not a shift with a status.

### 3.1 The uncovered row at L1

`AgendaView.tsx:228–294`. Structurally right; the fixes are hierarchy and
Rule M:

```
View  rounded-row  p-4  bg-surfaceAttention  + elevation.cardProminent
  Row:  IconChip tone="brand" icon=AlertCircle
        H4 childName                              foreground   13.28:1
        StatusPill variant="pending"  "Needs cover"
  Small "9:00–11:22 AM · a shift was cancelled"   mutedStrong   6.03:1
  gap-2
  Button size="default" variant="default"  "Ask Priya to cover from 9:00"
  Button size="default" variant="secondary" "I've got it"
  Pressable text-primary  "These hours look wrong"
```

- `Body weight="medium"` → `H4` for the child's name.
- `text-muted-foreground` → `text-muted-strong` on the detail line (Rule M —
  `mutedForeground` on `#F4EADC` is 4.84:1, which passes, but the whole tinted
  family moves together and consistency here is worth more than the 0.3).
- Padding `p-3` → `p-4`. An L1 row carrying two buttons and a link at `p-3` is
  cramped against a 20px-radius neighbour.
- Add `elevation.cardProminent`. It is the only row on the screen that lifts.

### 3.2 Day-group header

`DayHeader` (`src/components/ui/day-header.tsx`) is the shared primitive —
`AgendaView` must not inline this markup. `DayGroup` (17/24/600) label on the
left, day total on the right as `Figure`. Two changes: the total gets `tabular`
(it is a column of figures down the page and currently is not), and the header
gets **8px more top padding** — `pt-4 pb-1` is 4:1 asymmetric, which glues each
header to the group above rather than the group below it. Use `pt-6 pb-2`.

Today's header additionally gets a `chipPlum` "Today" pill at
`metadataLabel` — the week strip says where you are, but the list scrolls
independently of it. TestIDs stay on the primitive:
`schedule-day-today-${localDate}` and `schedule-day-total-${localDate}`.

### 3.3 Now-line

The agenda is otherwise nine identical rows. `NowLine`
(`src/components/ui/now-line.tsx`) is a static apricot line inserted into
today's section — after the last shift that has already started, before the
next one; at the top of the section when nothing has started yet. It is
computed once per render from `Date.now()`, the same precedent as `LiveDot`
on a live shift row: **not a ticking clock**, no `setInterval`. One now-line
at most, and none on a week that does not contain today. `AgendaItem` carries
a `now` variant; FlashList `getItemType` / `keyExtractor` treat it like any
other row. TestID: `schedule-now-line`.

The screen hero band also carries a role-forked lead line under the subtitle
(`schedule:lead.nanny` / `schedule:lead.parent`, testID `schedule-lead`).

### 3.4 What a shift row carries

The row is still the same three visual modes (parent-cover / resolved / live)
at the same padding and rungs. What it was missing is **who is with whom**.
A parent opening their week used to see `09:00 – 17:00` and a status pill —
nothing that named the children or the carer.

`ShiftRow` now carries, left to right, without a new query:

- **Time range** — unchanged (`Figure` tabular, struck through when resolved).
- **Child chips** — one `ChildChip` per resolved `shift.shift_children`
  entry, coloured with that child's swatch. `AgendaView` already fetches
  `useChildren` for uncovered rows; it looks up `childrenById` and passes
  `{ id, name, colour }[]`. A shift with no children (or children the map
  cannot resolve) renders no chip row, so the height stays as it was.
- **Carer** — first name, as before, only once the household has 2+
  nanny/helper members. The same gate now also shows a small `PersonAvatar`
  beside the name, coloured from `membersByUserId`. A single-carer household
  still needs neither.
- **Status / live** — `StatusPill` or `LiveDot`, unchanged.

TestIDs: `schedule-shift-children-${id}`, `schedule-shift-avatar-${id}`,
plus the load-bearing set the extraction preserved
(`schedule-shift-${id}`, `-status-`, `-short-notice-`, `-live-`, `-carer-`,
`schedule-parent-cover-undo-${id}`).

---

## 4. Personas

**Nanny.** Lands directly on the calendar (`schedule.tsx:60–62`). Sees her own
shifts across every household she works for, and gets the `rhythm` view
(`CrossFamilyRhythmView`) which parents can never reach. That view's household
colour coding uses `categoryAccent1/2/3` with a neutral fallback past three
(`CrossFamilyRhythmView.tsx:53–56`) — this is register 4 used exactly as v2
intends, and it should stay. Two deltas:

- The rhythm legend dots become `IconChip`-sized (12px dot inside a
  `chipCat*` 24px rounded-cell) so household identity is a chip a reader can
  match, not a 8px dot.
- The AM/PM/Eve column headers are `Caption` today; make them `metadataLabel`
  13/600 so the grid has a spine.

Cross-family clashes are advisory and persisted nightly: a shift that
overlaps one of her shifts at another family is never blocked and never a
409, but the nightly `scheduleHorizonJob` now writes a `cross_family_clash`
day-thread event on both shifts and surfaces one inbox row per flagged
shift — so the heads-up outlives the moment it was first raised, instead of
living only on the HTTP response that happened to be on screen when it fired.

**Parent / helper.** Same calendar, plus `SchedulePatternBanner` above it and
the uncovered-row actions (`showUncoveredActions`). The banner is the screen's
L1 whenever the usual week still needs a human: `surfaceAttention`,
`cardProminent`, `H3` title, filled full-width primary. Only `accepted` drops
to L4 — a bare `MetadataLabel` line with a ghost control beside it. A banner
that announces a settled state every day is the thing that trains people to
stop reading banners. **Which statuses count as settled is §4.1, and it is not
a detail** — the code originally got it wrong in the one direction that
matters.

### 4.1 Banner rung, per pattern status

The predicate is `pattern?.status !== 'accepted'`, and it is written that way
on purpose. It used to be `pattern?.status ? SETTLED.has(...) : false`, which
sent a **null** pattern — no usual week has ever existed, the emptiest state in
the product — to the settled arm: a 13px grey line with a small text link,
while "Add a one-off shift" sat beside the `H1`. The quietest thing on the
screen was the one thing nobody had done yet.

| Pattern status | Rung | Message | Action → route |
|---|---|---|---|
| `accepted` | **L4** — `MetadataLabel` on bare ground, ghost `Button` | `patternBannerAccepted` | Change → `/(private)/schedule/usual-week` |
| `pending` | **L1** | `patternBannerPending` | → `/(private)/schedule/usual-week` |
| `draft` | **L1** | `patternBannerDraft` | → `/(private)/schedule/build?patternId=` (the one place that anchor is right — there is a specific half-built week to resume) |
| `declined` | **L1** | `patternBannerDeclined` | → `/(private)/schedule/usual-week` |
| `withdrawn` | **L1** | `patternBannerWithdrawn` | Build → `/(private)/schedule/build` |
| `ended` | **L1** | `patternBannerEnded` | Build → `/(private)/schedule/build` |
| none, nanny on record | **L1** | `patternBannerNone` (names her) | Build → `/(private)/schedule/build` |
| none, **no** nanny | **L1** | `patternBannerNoneNoCarer` | Invite → `/(private)/settings/invite` |

`withdrawn` and `ended` are **not** settled. A withdrawn week is a week the
parent pulled and never replaced; an ended one expired. Both leave a household
with no live schedule, which is the same practical state as none — so they get
the same rung. `canEdit` (`isParentEditorRole`) gates the control, not the
rung: a helper still reads the L1 card, they just get no button.

The `accepted` row's control is a ghost `Button`, not a `Pressable` wrapping
coloured `Body` text — it has to read as a control, and `Button size="sm"`
already carries the 44pt target. Its route is `/schedule/usual-week`, **not**
`/schedule/build?patternId=`: "Change" silently picked one of two different
edits, and a parent skipping a single school holiday landed in a full rebuild
of the pattern. Only the detail screen can reach `AdjustSchedulePatternSheet`.

**Which pattern the banner speaks for** is `resolveActivePattern`
(`domains/schedule/utils/patternPrecedence.ts`), not array order.
`GET /schedule-patterns` returns every row in no guaranteed order, and
`schedule.tsx` used to take the first non-`ended` one — so a stale `withdrawn`
could outrank a week genuinely sitting with the nanny, and the banner said
"You withdrew your usual week" while she was looking at it. Precedence is
`pending > accepted > draft > declined > withdrawn > ended`, ties broken by
newest `created_at`, unknown statuses sorting last. `ended` is no longer
excluded — "your usual week has ended" is a truer banner than "no usual week
yet".

---

## 5. States

| State | Treatment |
|---|---|
| **Loading** | Hero band and week strip paint immediately. List: three day-group skeletons, each a `DayGroup`-height bar plus two row-height bars — shaped like what arrives. |
| **Empty (no role yet)** | Existing `EmptyState` + `illustrations.emptySchedule` (`schedule.tsx:47–58`), now on a `chipPlum` circle, `H3` title. |
| **Empty (week with no shifts)** | Not a full-screen empty state. Day headers still render for the week (`weekDates` already drives this); each empty day shows a single `Small mutedForeground` "Nothing scheduled" row on bare ground. The week's shape is information. |
| **Away band** | `bg-muted` row, `Body weight="medium" mutedForeground` "Away" + the message. Correct as built (`AgendaView.tsx:658–673`). Add a `Plane` icon in an `IconChip tone="people"` so it is not a grey rectangle among grey rectangles. |
| **Error** | `ErrorState variant="network"` with retry, replacing the list only — the hero band and week strip stay, because they are still true. |
| **Past member** | NOT the "week with no shifts" state — "Nothing scheduled" is the copy for an active carer's quiet week and reads as a lie to someone no longer employed. The list is replaced by `PastMemberState` (the shared whole-screen refusal, `components/custom/PastMemberState.tsx`), and `ScreenHeader` carries `readOnly`. |

---

## 6. Copy tone

- The uncovered cause always attributes to the event: "a shift was cancelled",
  "Priya declined", "nobody is booked". Never "Priya failed to".
- "Ask Priya to cover from 9:00" — name the person, name the time. The existing
  `cover.askToCover` interpolation already does this; keep it.
- "I've got it" is the parent taking the shift themselves. It is warm, first
  person, and exactly right. Keep it.
- Statuses are sentence case single words: Confirmed, Pending, Declined,
  Cancelled, Short notice.

**Voice:** [`02-VOICE.md`](./02-VOICE.md) governs all copy in this screen, including the milestone-tier tables.

---

## 7. Illustration

One asset: `schedule-empty` (existing `empty-schedule.png`, restyled to the v2
palette), 240×240pt at `variant="default"`, 160×160pt inline. No hero
illustration on this tab — the week strip and the week figure are the visual
anchor, and a decorative image above a dense list is the thing that pushes the
first real row below the fold.

---

## 8. Multi-nanny usual week

Owner decision (docs/AS-BUILT-SCHEDULE.md §6 S7, "PER-CARER EVERYWHERE"),
closing the spec gap the as-built map named: *"nothing says how a usual week
works with two nannies"*.

**The rule is one usual week per (household, carer).** Two nannies working
for the same household are two independent agreements, never one shared
week. Nothing about carer B's usual week — whether it exists, its status, its
days, its total — is inferred from, blended with, or defaulted from carer A's.
A household with two nannies has two `schedule_patterns` rows in play at
once, each resolved by its own precedence (`resolveActivePattern`,
`patternPrecedence.ts`), never by one row picked across the whole household.

**Every banner or card that speaks about a usual week names the carer it is
about.** A message that says "is with {{name}}" or "hasn't set a usual week"
without saying whose is a household-wide claim about a per-carer fact — the
exact defect class `SchedulePendingScreen.tsx:107`'s old
`.find(p => p.status !== 'ended')` produced (S8): the banner could name one
carer's pattern while the screen it pushed to rendered a different one's.

**Totals are per carer, never summed across carers.** "N days this week"
answers a different question for a two-nanny household than for a one-nanny
one — it is not "how much coverage exists" but "how much of THIS agreement is
being worked". `ScheduleShiftsScreen`'s parent-lead line used to name the
first carer while counting every carer's shifts (`carersQuery.data?.[0]`
paired with a household-wide day count) — a wrong factual claim the moment a
second nanny worked days of her own. With one carer the existing single-line
lead stands; with two or more, each carer gets her own count, rendered as a
short per-carer list ("Priya 3 days · Maya 2 days"), never folded into one
number or one name.

**The pending/usual-week detail screen lists per carer.** `/(private)/
schedule/usual-week` (`SchedulePendingScreen`) resolves ONE pattern PER
carer present in the household's `schedule_patterns` rows
(`resolvePerCarerPatterns`) and renders one named section per carer, each
with its own status, preview and actions (withdraw, adjust, build a new
week) — never one row standing in for whichever carer's pattern happened to
sort first. A carer with no pattern at all gets no section here (that gap is
Today's `WeeklyHoursNotSetCard`'s job, not this screen's); a carer whose only
pattern has ended still gets a section (S9), not silence.

**Today's "set a usual week" nudge combines carers with the identical next
act, and only those.** `WeeklyHoursNotSetCard` groups every carer with no
non-ended pattern (no pattern at all, or her only one withdrew or ended —
the same door: open the builder, which lets a parent pick which carer) into
ONE combined card naming all of them ("Set Priya's usual week" /
"Set Priya and Maya's usual weeks"). A carer with a half-built draft or a
declined week keeps her OWN card — each names a specific pattern to resume
or explain, and joining two different next acts into one card would either
resume the wrong draft or hide which of two declines needs a look.

**What is deliberately still household-wide.** The Schedule tab's own
`SchedulePatternBanner` (the L1 card above the calendar) still resolves and
names ONE active pattern for the household, via the same
`resolveActivePattern` five other call sites use — it was not part of this
pass's scope and is not itself a bug the audit named (the top-of-screen
banner is a single-glance surface by design; per-carer detail lives one tap
away, on the usual-week screen above). If a future pass makes it per-carer
too, apply the same rule: name the carer, never sum, never let one carer's
state stand in for another's.
