# Inbox — Direction C (Hybrid)

Route `(private)/(tabs)/inbox.tsx` → `src/domains/inbox/components/InboxScreen.tsx`.
Design source: artifact `94034fec…`, `project/Hybrid-Inbox.dc.html` (parent only;
no nanny/helper frame exists — they get the same layout). Bucket rules, gates
and the one-count law live in `attention-and-notifications.md` §2.2a; the tab
badge in `00-FOUNDATIONS.md` §8.5.

## Layout, top to bottom

1. **Header** (`inbox-header`): title "Inbox"; context line = the household
   name for a single-household viewer, "Pending work waiting on you." for a
   multi-household viewer with items; `readOnly` for a past member; trailing
   `header-settings` gear (kept, the mock omits it).
2. **State gate, above the segments** — loading (`LoadingIndicator`), error
   (`inbox-error`, retry), and the past-member refusal (`inbox-past-member`,
   when nothing is listed) replace the whole body. A segment never hides them.
3. **Segments** (`inbox-segments`, tabs `inbox-segment-on-you` (default) /
   `inbox-segment-on-them` / `inbox-segment-done`): "On you · N",
   "On {name} · N" (or "On the family" / "On others"), "Done". Counts only
   appear on the loaded state and only when > 0.
4. **Section** — On you: `inbox-lead` ("N things waiting on you."). Waiting:
   `inbox-section-on-them` ("Waiting on {name}"). Done: `inbox-section-done`
   ("Recently done"). Sentence case, never the mock's uppercase (§4.1).
5. **Rows** in one `Card` per family (`inbox-list` wraps them). With more than
   one household (D3), each family's rows sit under a `inbox-family-{id}`
   heading (first-appearance order, so the most urgent family leads) and keep
   the "Kind · Household" overline; a `change_request` (no household id) gets
   no heading.
6. **Empty per segment** — On you: the existing caught-up `EmptyState`
   (`inbox-empty`); Waiting: `inbox-empty-on-them`; Done: `inbox-empty-done`.

## Row (`InboxRow`)

Leading `PersonAvatar` when the item names someone, else an `IconChip` per
kind (`inbox-item-icon-{id}`: hours / brand £ / people / schedule). Overline
(`inbox-item-kind-{kind}`), title, subtitle. Trailing pill
`inbox-item-action-{kind}-{id}` with a short verb (Review / Respond / Reply /
Open / View / Add): filled on the first On-you row, tonal elsewhere. The pill
fires **the same press as the row** (`inbox-item-{kind}-{id}`, which stays the
whole-row target for a11y and Maestro). Money is "Review" — never a one-tap
approve.

**£ on week rows** (`submitted_week`, `stale_submitted_week`,
`submitted_week_waiting`, `approved_week`): the week's `earnings_summary`
from the household timesheet list, formatted by `formatMoney`
(`docs/11-MONEY.md`). Null/absent → hours only; the list loading or erroring
gates the whole screen, so no amount is ever shown on no evidence.

**The missing-number row** (`emergency_contact_missing`, parent): "Who should
{name} call if they can't reach you?" + "Add" → `EmergencyContactSheet` opens
in place. It disappears once a contact is saved or Today's card is dismissed.

## Deviations from the mock

- Uppercase section headings → sentence case (FOUNDATIONS §4.1).
- "Add an emergency number" → the voice rule's wording (no "emergency").
- "Approve 7–13 Dec" titles → existing "Week of … submitted — review and
  approve" copy kept; the pill says "Review".
- "Recently done" lists approved weeks and agreed terms only (no
  "Andrea confirmed …" — that needs an activity API, D17 v2).
