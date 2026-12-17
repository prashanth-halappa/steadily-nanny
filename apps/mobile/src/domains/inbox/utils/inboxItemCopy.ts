/**
 * @module domains/inbox/utils/inboxItemCopy
 *
 * The one place that turns an `InboxItem` into words and a destination.
 * Extracted from `InboxScreen.tsx` so `NeedsAttentionCard` (Today's T1
 * summary) and `InboxScreen` (the full list) share the exact same sentence
 * per item — Today and the inbox must never word the same fact differently.
 *
 * `pending_shift` (§2.2/§2.3a) is the one kind this module dates/times
 * rather than just naming a week — `titleForItem`/`subtitleForItem` take
 * `timeZone` for it, following `formatDisplayDate`'s day/month convention
 * every other kind here already uses (never a weekday name — that flavour
 * stays on the parent-facing `TodayCoverage` cause line, which already has
 * `tSchedule`'s `weekday.*` keys in scope; duplicating them into this
 * namespace for one kind was not worth it).
 */
import type { Href } from 'expo-router';
import type { InboxItem } from '@/src/domains/inbox/utils/buildInboxItems';
import { formatDisplayDateWithYear } from '@/src/domains/pay/utils/payArrangementForm';
import { isCoverAskUrgent } from '@/src/domains/schedule/utils/coverAskDeadline';
import {
  formatClockTime,
  formatDuration,
} from '@/src/domains/timesheet/utils/duration';
import { formatDisplayDate } from '@/src/domains/timesheet/utils/week';
import { localDateInZone } from '@/src/lib/localDate';
import { formatMoney, formatRate } from '@/src/lib/money';
import { shiftDetailHref } from '@/src/lib/notificationRouteMap';

export type InboxItemT = (key: string, opts?: Record<string, string>) => string;

export function hrefForItem(item: InboxItem): Href {
  switch (item.kind) {
    // Same destination the push notification produces (SHIFT_CHANGE_REQUESTED
    // carries `changeRequestId` too) — one contract, both surfaces.
    case 'change_request':
      return (shiftDetailHref({
        shiftId: item.shiftId,
        changeRequestId: item.id,
      }) ?? '/(private)/(tabs)/schedule') as Href;
    case 'pending_pattern':
      return `/(private)/schedule/respond/${item.patternId}` as Href;
    // The Hours TAB can only show one household at a time (HYBRID contract,
    // §A) — every href landing on it must carry `householdId` so the tab can
    // switch to the right one.
    case 'queried_week':
      return `/(private)/(tabs)/hours?weekStart=${item.weekStart}&householdId=${item.householdId}` as Href;
    case 'submitted_week':
      return `/(private)/(tabs)/hours?weekStart=${item.weekStart}&householdId=${item.householdId}` as Href;
    case 'stale_submitted_week':
      return `/(private)/(tabs)/hours?weekStart=${item.weekStart}&householdId=${item.householdId}` as Href;
    case 'pending_shift':
      return (shiftDetailHref({
        shiftId: item.id,
        householdId: item.householdId,
      }) ?? '/(private)/(tabs)/schedule') as Href;
    // S4b — the shift's own detail screen carries the day-thread event this
    // item is a summary of.
    case 'cross_family_clash':
      return (shiftDetailHref({
        shiftId: item.shiftId,
        householdId: item.householdId,
      }) ?? '/(private)/(tabs)/schedule') as Href;
    // §7.2 — the review screen IS the proposal, in view mode.
    case 'terms_proposal':
    // A7 — the same screen, in view mode: it is where a sent proposal lives
    // too, and there is no second surface for "the thing I sent".
    case 'terms_proposal_sent':
    // D66 — and the same screen again for a refused round: it is where the
    // terms she sent still live, and there is no second surface for them.
    case 'terms_proposal_declined':
      return `/(private)/pay/proposal/${item.id}` as Href;
    case 'terms_ack':
      return '/(private)/settings/my-pay' as Href;
    case 'reimbursement_owed':
      return `/(private)/(tabs)/hours?weekStart=${item.weekStart}&householdId=${item.householdId}` as Href;
    // D77 — byte-identical to what `TIME_OFF_REQUESTED` resolves to in
    // `notificationRouteMap`: the push and the inbox row are the same fact,
    // so they must land on the same screen.
    case 'carer_time_off':
      return '/(private)/settings/household-time-off' as Href;
    // Direction C — the parent's own ask opens the same shift detail the
    // carer's `pending_shift` row does.
    case 'cover_ask_sent':
      return (shiftDetailHref({
        shiftId: item.id,
        householdId: item.householdId,
      }) ?? '/(private)/(tabs)/schedule') as Href;
    case 'submitted_week_waiting':
    case 'approved_week':
      return `/(private)/(tabs)/hours?weekStart=${item.weekStart}&householdId=${item.householdId}` as Href;
    case 'terms_agreed':
      return `/(private)/pay/proposal/${item.id}` as Href;
    // The Inbox opens `EmergencyContactSheet` in place for this row (it has
    // no screen of its own); a caller that can only navigate lands on Today,
    // where the same prompt card lives.
    case 'emergency_contact_missing':
      return '/(private)/(tabs)/home' as Href;
  }
}

/** A week's gross, through the one money formatter (docs/11-MONEY.md). */
function amountOf(item: {
  earnings?: { grossMinor: number; currency: string };
}): string | null {
  return item.earnings
    ? formatMoney(item.earnings.grossMinor, item.earnings.currency)
    : null;
}

/**
 * "26 Aug – 28 Aug", collapsed to "26 Aug" when both ends land on the same
 * day in the household's zone — a one-day absence is a date, not a range of
 * one. Same day/month convention every other kind in this module uses.
 */
function absenceDates(
  startsAt: string,
  endsAt: string,
  timeZone: string
): string {
  const start = localDateInZone(timeZone, new Date(startsAt));
  const end = localDateInZone(timeZone, new Date(endsAt));
  return start === end
    ? formatDisplayDate(start)
    : `${formatDisplayDate(start)} – ${formatDisplayDate(end)}`;
}

/** The day a proposal was sent, in the reader's zone — §10's law is that the
 * state word never appears without its date. */
function proposedOn(proposedAt: string, timeZone: string): string {
  return formatDisplayDate(localDateInZone(timeZone, new Date(proposedAt)));
}

export function titleForItem(
  item: InboxItem,
  t: InboxItemT,
  timeZone = 'UTC'
): string {
  switch (item.kind) {
    // WP-H: named by who asked, when there is a name to give — "split" and
    // "handover" keep the generic kind-worded title, same as an unresolved
    // requester (a removed/deleted account — `buildInboxItems` resolves that
    // to `null`).
    case 'change_request': {
      const name = item.requesterName;
      if (name) {
        if (item.requestKind === 'counter_offer') {
          return t('items.changeRequest.titleCounterOffer', { name });
        }
        if (item.requestKind === 'time_change') {
          return t('items.changeRequest.titleTimeChange', { name });
        }
        if (item.requestKind === 'cancel') {
          return t('items.changeRequest.titleCancel', { name });
        }
      }
      return t('items.changeRequest.title', {
        kind: t(`items.changeRequest.kind.${item.requestKind}`, {
          defaultValue: item.requestKind,
        }),
      });
    }
    case 'pending_pattern':
      return t('items.pendingPattern.title');
    case 'queried_week':
      return t('items.queriedWeek.title', {
        week: formatDisplayDate(item.weekStart),
      });
    case 'submitted_week':
      return t('items.submittedWeek.title', {
        week: formatDisplayDateWithYear(item.weekStart),
      });
    // "Week of 4 Aug — submitted 21 days ago, not approved". It says how
    // long and stops: a fact about a date, not a verdict about a family.
    case 'stale_submitted_week':
      return t('items.staleSubmittedWeek.title', {
        week: formatDisplayDate(item.weekStart),
        days: String(item.daysAgo),
      });
    // "Can you cover 26 Aug, 8:00 AM – 1:00 PM?" — the whole ask in one
    // sentence, no verdict about whether she has answered (§2.3a).
    case 'pending_shift':
      return t('items.pendingShift.title', {
        date: formatDisplayDate(item.localDate),
        start: formatClockTime(item.startsAt, timeZone),
        end: formatClockTime(item.endsAt, timeZone),
      });
    // "Terms proposed by Marisol · 24 Aug" — §10's state word with a date,
    // and no figure at all (the same discipline the push copy keeps, §13).
    // A counter names the other side instead: the carer's own name on a row
    // she has to ANSWER would read like her own proposal came back to her.
    case 'terms_proposal':
      return item.direction === 'carer'
        ? t('items.termsProposal.title', {
            carer: item.carerDisplayName,
            date: proposedOn(item.proposedAt, timeZone),
          })
        : t('items.termsProposal.titleCountered', {
            date: proposedOn(item.proposedAt, timeZone),
          });
    // A7 — names the carer it was SENT TO. "Terms you sent Marisol" is the
    // author's own sentence; "Terms proposed by Marisol" (the row above) is
    // the answerer's, and swapping them names the wrong author, which is the
    // exact bug this kind exists to fix.
    case 'terms_proposal_sent':
      return t('items.termsProposalSent.title', {
        carer: item.carerDisplayName,
        date: proposedOn(item.proposedAt, timeZone),
      });
    // D66 — names the actor who gave the answer, never the reader who got
    // it. A carer's own name on a row about the FAMILY's refusal would name
    // the wrong side, which is the trap `titleCountered` avoids above.
    case 'terms_proposal_declined':
      return item.direction === 'parent'
        ? t('items.termsProposalDeclined.title', {
            carer: item.carerDisplayName,
            date: proposedOn(item.declinedAt, timeZone),
          })
        : t('items.termsProposalDeclined.titleFamily', {
            date: proposedOn(item.declinedAt, timeZone),
          });
    case 'terms_ack':
      return item.direction === 'carer'
        ? t('items.termsAck.titleCarer')
        : item.isFirstTerms
          ? t('items.termsAck.titleFirst')
          : t('items.termsAck.titleChanged', {
              date: formatDisplayDateWithYear(item.validFrom),
            });
    case 'reimbursement_owed':
      return t('items.reimbursementOwed.title', {
        amount: formatMoney(item.amountMinor, item.currency),
      });
    // S4b — the same sentence `ShiftDetailScreen`'s nanny-side thread line
    // uses for this event (docs/design/screens-schedule.md): advisory, never
    // a verdict about who is at fault.
    case 'cross_family_clash':
      return t('items.crossFamilyClash.title');
    // D77 — forks on `personal`/`sick`, exactly as both existing time-off
    // pushes already word it. Names her when the roster can; falls back to a
    // label rather than rendering a sentence with a hole in it.
    case 'carer_time_off': {
      const name =
        item.carerDisplayName ?? t('items.carerTimeOff.carerFallback');
      const dates = absenceDates(item.startsAt, item.endsAt, timeZone);
      return item.timeOffKind === 'sick'
        ? t('items.carerTimeOff.titleSick', { name, dates })
        : t('items.carerTimeOff.title', { name, dates });
    }
    case 'cover_ask_sent':
      return t('items.coverAskSent.title', {
        name: item.carerDisplayName ?? t('items.coverAskSent.carerFallback'),
        date: formatDisplayDate(item.localDate),
        start: formatClockTime(item.startsAt, timeZone),
        end: formatClockTime(item.endsAt, timeZone),
      });
    case 'submitted_week_waiting':
      return t('items.submittedWeekWaiting.title', {
        week: formatDisplayDate(item.weekStart),
      });
    // Never "emergency" in a label (02-VOICE.md, EmergencyContactPromptCard).
    case 'emergency_contact_missing':
      return t('items.emergencyContactMissing.title', {
        name: item.carerDisplayName || t('items.coverAskSent.carerFallback'),
      });
    case 'approved_week':
      return t('items.approvedWeek.title', {
        week: formatDisplayDate(item.weekStart),
      });
    case 'terms_agreed':
      // No viewer-side wording: the Done list reads the same to either side.
      return t('items.termsAgreed.title');
  }
}

export function subtitleForItem(
  item: InboxItem,
  t: InboxItemT,
  timeZone: string,
  nowMs: number = Date.now()
): string {
  switch (item.kind) {
    // "Asked 24 Aug" — the date it was opened, same day/month convention
    // every other kind here uses.
    case 'change_request':
      return t('items.changeRequest.subtitleAsked', {
        askedDate: proposedOn(item.requestedAt, timeZone),
      });
    case 'pending_pattern':
      return t('items.pendingPattern.subtitle', {
        start: formatDisplayDate(item.dtstart),
      });
    case 'queried_week':
      return item.queryNote?.trim()
        ? t('items.queriedWeek.subtitleWithNote', { note: item.queryNote })
        : t('items.queriedWeek.subtitle', {
            household: item.householdName ?? t('common:theFamily'),
          });
    // Direction C — the £ joins the hours only when the list carried a
    // figure; a missing one is no amount at all, never a zero.
    case 'submitted_week': {
      const hours = formatDuration(item.totalMinutes);
      const amount = amountOf(item);
      if (item.carerDisplayName) {
        return amount
          ? t('items.submittedWeek.subtitleWithAmount', {
              carer: item.carerDisplayName,
              hours,
              amount,
            })
          : t('items.submittedWeek.subtitle', {
              carer: item.carerDisplayName,
              hours,
            });
      }
      return amount
        ? t('items.submittedWeek.subtitleFallbackWithAmount', { hours, amount })
        : t('items.submittedWeek.subtitleFallback', { hours });
    }
    case 'stale_submitted_week': {
      const hours = formatDuration(item.totalMinutes);
      const amount = amountOf(item);
      return amount
        ? t('items.staleSubmittedWeek.subtitleWithAmount', { hours, amount })
        : t('items.staleSubmittedWeek.subtitle', { hours });
    }
    case 'submitted_week_waiting': {
      if (item.totalMinutes == null) {
        return t('items.submittedWeekWaiting.subtitleNoHours');
      }
      const hours = formatDuration(item.totalMinutes);
      const amount = amountOf(item);
      return amount
        ? t('items.submittedWeekWaiting.subtitleWithAmount', { hours, amount })
        : t('items.submittedWeekWaiting.subtitle', { hours });
    }
    case 'approved_week': {
      const hours = formatDuration(item.totalMinutes);
      const date = proposedOn(item.approvedAt, timeZone);
      const amount = amountOf(item);
      return amount
        ? t('items.approvedWeek.subtitleWithAmount', { hours, amount, date })
        : t('items.approvedWeek.subtitle', { hours, date });
    }
    case 'terms_agreed':
      return t('items.termsAgreed.subtitle', {
        carer: item.carerDisplayName,
        date: proposedOn(item.agreedAt, timeZone),
      });
    case 'emergency_contact_missing':
      return t('items.emergencyContactMissing.subtitle', {
        household: item.householdName ?? t('common:theFamily'),
      });
    // Same deadline wording as the carer's `pending_shift` row — one
    // deadline, both sides (D-47).
    case 'cover_ask_sent': {
      const askedDate = proposedOn(item.createdAt, timeZone);
      if (!item.coverAskExpiresAt) {
        return t('items.coverAskSent.subtitleNoDeadline', { askedDate });
      }
      const deadlineDate = formatDisplayDate(
        localDateInZone(timeZone, new Date(item.coverAskExpiresAt))
      );
      const deadlineTime = formatClockTime(item.coverAskExpiresAt, timeZone);
      return Date.parse(item.coverAskExpiresAt) < nowMs
        ? t('items.coverAskSent.subtitleExpired', {
            askedDate,
            deadlineDate,
            deadlineTime,
          })
        : t('items.coverAskSent.subtitle', {
            askedDate,
            deadlineDate,
            deadlineTime,
          });
    }
    // "Asked 24 Aug · Answer by 27 Aug, 6:00 PM" — never invents a deadline
    // for a legacy/pre-088 row with no `cover_ask_expires_at` stamped.
    // Past the stamp, swap to subtitleExpired so a nanny does not read a
    // deadline already gone as work she still owes.
    case 'pending_shift': {
      const askedDate = formatDisplayDate(
        localDateInZone(timeZone, new Date(item.createdAt))
      );
      if (!item.coverAskExpiresAt) {
        return t('items.pendingShift.subtitleNoDeadline', { askedDate });
      }
      const deadlineDate = formatDisplayDate(
        localDateInZone(timeZone, new Date(item.coverAskExpiresAt))
      );
      const deadlineTime = formatClockTime(item.coverAskExpiresAt, timeZone);
      return Date.parse(item.coverAskExpiresAt) < nowMs
        ? t('items.pendingShift.subtitleExpired', {
            askedDate,
            deadlineDate,
            deadlineTime,
          })
        : t('items.pendingShift.subtitle', {
            askedDate,
            deadlineDate,
            deadlineTime,
          });
    }
    // The figures live here, never in the title. The weekly equivalent is the
    // server's (`weekly_equivalent_minor`) — a client-side rate x hours prints
    // $1,400 where the truth is $1,540 once overtime applies (§17, D23) — and
    // with no currency on the proposal's terms there is no honest way to
    // render either amount, so the row names none.
    case 'terms_proposal': {
      // direction === 'parent': the nanny must answer — name what agreeing
      // unblocks. direction === 'carer': the parent answers; clock-in framing
      // would be wrong on their row.
      const nannyMustAnswer = item.direction === 'parent';
      if (!item.currency) {
        return t(
          nannyMustAnswer
            ? 'items.termsProposal.subtitleNoFiguresClockIn'
            : 'items.termsProposal.subtitleNoFigures'
        );
      }
      const rate = formatRate(item.rateMinor, item.currency);
      if (item.weeklyEquivalentMinor === null) {
        return t(
          nannyMustAnswer
            ? 'items.termsProposal.subtitleRateOnlyClockIn'
            : 'items.termsProposal.subtitleRateOnly',
          { rate }
        );
      }
      return t(
        nannyMustAnswer
          ? 'items.termsProposal.subtitleClockIn'
          : 'items.termsProposal.subtitle',
        {
          rate,
          weekly: formatMoney(item.weeklyEquivalentMinor, item.currency),
        }
      );
    }
    // §1's law: the state word never appears without its date, and "opened"
    // never appears without "not answered" attached — `viewed_at` is stamped
    // automatically on open, so it is evidence of attention and nothing more.
    case 'terms_proposal_sent':
      return item.viewedAt
        ? t('items.termsProposalSent.subtitleOpened', {
            date: proposedOn(item.proposedAt, timeZone),
          })
        : t('items.termsProposalSent.subtitleNotOpened', {
            date: proposedOn(item.proposedAt, timeZone),
          });
    // Dates the ask the answer was about, and points at the only way
    // forward. It states what happened; it never grades either side for the
    // answer they gave.
    case 'terms_proposal_declined':
      return t('items.termsProposalDeclined.subtitle', {
        sentDate: proposedOn(item.proposedAt, timeZone),
      });
    case 'terms_ack':
      if (item.direction === 'carer') {
        return t('items.termsAck.subtitleCarer');
      }
      if (item.direction === 'parent') {
        return t('items.termsAck.subtitleParent');
      }
      return t('items.termsAck.subtitle');
    case 'reimbursement_owed':
      return t('items.reimbursementOwed.subtitle', {
        week: formatDisplayDate(item.weekStart),
      });
    // S4b — the item carries only `startsAt` (the sweep never fetches the
    // full shift a second time for an FYI row), so the subtitle names the
    // date and start time and stops.
    case 'cross_family_clash':
      return t('items.crossFamilyClash.subtitle', {
        date: formatDisplayDate(
          localDateInZone(timeZone, new Date(item.startsAt))
        ),
        time: formatClockTime(item.startsAt, timeZone),
      });
    // D77 — states the hazard rather than instructing the reader: booking
    // time off cancels, demotes and flags NOTHING, and uncovered-care
    // detection still counts those shifts as covered because the carer is
    // still assigned to them.
    case 'carer_time_off':
      return t('items.carerTimeOff.subtitle');
  }
}

/** The verb on the T1 card's single primary button — one per item kind. */
export function ctaForItem(item: InboxItem, t: InboxItemT): string {
  switch (item.kind) {
    case 'change_request':
      return t('items.changeRequest.cta');
    case 'pending_pattern':
      return t('items.pendingPattern.cta');
    case 'queried_week':
      return t('items.queriedWeek.cta');
    case 'submitted_week':
      return t('items.submittedWeek.cta');
    case 'stale_submitted_week':
      return t('items.staleSubmittedWeek.cta');
    case 'pending_shift':
      return t('items.pendingShift.cta');
    case 'terms_proposal':
      return t('items.termsProposal.cta');
    case 'terms_proposal_sent':
      return t('items.termsProposalSent.cta');
    case 'terms_proposal_declined':
      return t('items.termsProposalDeclined.cta');
    case 'terms_ack':
      return t('items.termsAck.cta');
    case 'reimbursement_owed':
      return t('items.reimbursementOwed.cta');
    case 'cross_family_clash':
      return t('items.crossFamilyClash.cta');
    case 'carer_time_off':
      return t('items.carerTimeOff.cta');
    case 'cover_ask_sent':
      return t('items.coverAskSent.cta');
    case 'submitted_week_waiting':
      return t('items.submittedWeekWaiting.cta');
    case 'emergency_contact_missing':
      return t('items.emergencyContactMissing.cta');
    case 'approved_week':
      return t('items.approvedWeek.cta');
    case 'terms_agreed':
      return t('items.termsAgreed.cta');
  }
}

/**
 * Direction C's trailing pill on every Inbox row — a short verb, firing the
 * SAME press as the row. Money is "Review", never a one-tap "Approve"
 * (Main.dc: review beats one-tap approve for a week's pay).
 */
export function actionLabelForItem(item: InboxItem, t: InboxItemT): string {
  switch (item.kind) {
    case 'change_request':
    case 'submitted_week':
    case 'terms_proposal':
      return t('actions.review');
    case 'pending_pattern':
      return t('actions.respond');
    case 'queried_week':
      return t('actions.reply');
    case 'emergency_contact_missing':
      return t('actions.add');
    case 'terms_proposal_sent':
    case 'terms_proposal_declined':
    case 'approved_week':
    case 'terms_agreed':
      return t('actions.view');
    default:
      return t('actions.open');
  }
}

/**
 * Rule B's one coloured-text exception (§2.3a/M21): a string ONLY for
 * `pending_shift`, and only inside the urgent window shared with
 * `ShiftDetailScreen`'s M21 deadline sentence (`coverAskDeadline.ts` —
 * "same rule, same threshold, both surfaces"). Every other kind, and a
 * `pending_shift` outside the window or already past it, stays `null` — an
 * expired ask is "Expired", never a red deadline that lied about still
 * being open.
 *
 * `terms_proposal` in particular has no deadline BY DESIGN (§7.5): a
 * proposal never expires and there is no round limit, because two people
 * negotiating a contract is not a workflow to time out. There is no date to
 * colour, so this stays null for it forever, not until some later slice.
 */
export function deadlineForItem(
  item: InboxItem,
  t: InboxItemT,
  timeZone: string,
  nowMs: number = Date.now()
): string | null {
  if (item.kind !== 'pending_shift') return null;
  if (!isCoverAskUrgent(item.coverAskExpiresAt, nowMs)) return null;
  const expiresAt = item.coverAskExpiresAt as string;
  return t('items.pendingShift.deadline', {
    deadlineDate: formatDisplayDate(
      localDateInZone(timeZone, new Date(expiresAt))
    ),
    deadlineTime: formatClockTime(expiresAt, timeZone),
  });
}
