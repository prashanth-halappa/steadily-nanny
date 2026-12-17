/**
 * @module domains/inbox/utils/buildInboxItems
 *
 * Pure aggregator for the pending-work inbox. Keeps filtering out of the
 * screen so each item type has a single, testable gate:
 *
 *  - change requests: pending AND opened by someone else (awaiting me)
 *  - pending patterns: status pending AND addressed to me as carer
 *  - queried weeks: status === 'queried' AND carer_id === me (not the parent
 *    who raised the query)
 *  - submitted weeks: status === 'submitted' AND viewer is a parent/owner —
 *    a carer must never see her own submission surface back at her here.
 *  - stale submitted weeks: status === 'submitted', carer_id === me, and
 *    sent more than 14 days ago (D-46 / M13). The carer's copy of the same
 *    week the item above is the parent's; they are different items for
 *    different people, and neither resolves in place.
 *  - pending shifts: status === 'pending' AND carer_id === me AND role is
 *    the nanny — a cover-ask, an extra-shift proposal, and a
 *    demoted-shift-needing-reconfirm are all the SAME fact ("a shift is
 *    waiting on your answer") and share one kind (§2.2). The role check is
 *    explicit, not left to the carer_id match alone (B5) — a helper is never
 *    a real carer_id match by data, but this makes the exclusion true by
 *    construction, not by happenstance, and is pinned by a test.
 *
 *  - terms proposals: status `proposed`, shown to the side that must ANSWER
 *    (a carer-authored one is the parent's item, a parent counter is the
 *    carer's) — never to whoever wrote it. Same explicit role check as
 *    `pending_shift` (B5).
 *  - terms proposal SENT (A7): the mirror of the row above, for the person who
 *    WROTE it. Until this existed a parent who sent terms had no Today signal
 *    at all — his only trace was a settings row titled "Proposed terms from
 *    {carerName}", which names the wrong author — so under A1 the one person
 *    who can unblock a work stoppage could not see it. It is not "pending
 *    work" in the same sense (it waits on somebody else), which is why it
 *    ranks last.
 *  - terms proposal DECLINED (D66): the author's record that her round was
 *    refused, shown only while it is the LATEST round for that carer — the
 *    next round clears it, which is why there is no dismiss state. The
 *    decline push writes nothing to the database, so without this row a
 *    denied token or quiet hours means the person who proposed is told
 *    nothing at all and her own `terms_proposal_sent` row simply vanishes.
 *  - terms ack: nanny-only, active member, live arrangement, ack state
 *    still `none` — surfaces on NeedsAttentionCard, resolves on My pay.
 *  - carer time off (D77): parent/owner-only, an absence that has not been
 *    cancelled and has not finished. The push (`TIME_OFF_REQUESTED`) was the
 *    only signal a family got, and it lands two levels down in Settings, so
 *    a booked absence over booked shifts was easy to miss entirely. It is
 *    informational-and-actionable (go re-plan), never answerable in place —
 *    there is no approve/decline endpoint at all.
 *
 * §2.2's urgency ordering: items are sorted by `sortKey` ascending (a rank
 * per kind, `pending_shift` forking on whether the shift starts within 48h),
 * ties broken by the date the item concerns, soonest first.
 *  - reimbursement_owed: parent/owner-only (§2.2 rank 8), one row per
 *    carer-week from the household unsettled aggregate — never a zero.
 */

import {
  CARER_TIME_OFF_STATUSES,
  type CarerTimeOffKind,
  HOUSEHOLD_MEMBER_STATUSES,
  HOUSEHOLD_ROLES,
  HOUSEHOLD_STATES,
  TERMS_PROPOSAL_STATUSES,
  type TermsProposalDirection,
} from '@steadily-nanny/shared-types';
import type { PayArrangementAck } from '@steadily-nanny/shared-types/schemas/payArrangementAck.schema';
import { resolveAckState } from '@/src/domains/pay/utils/ackState';
import {
  type CarerNameSource,
  resolveCarerName,
} from '@/src/domains/schedule/utils/memberDisplayName';
import {
  isParentEditorRole,
  SETUP_ROLES,
  type SetupRole,
} from '@/src/domains/setup/types';

export type InboxChangeRequestInput = {
  id: string;
  shift_id: string;
  requested_by: string | null;
  kind: string;
  status: string;
  created_at: string;
};

/** The one household-member shape `buildInboxItems` needs to name a
 * change request's author (WP-H) — a subset of `HouseholdMember`, resolved
 * the same way every other carer name on this app is (`resolveCarerName`). */
export type InboxHouseholdMemberInput = { user_id: string } & CarerNameSource;

export type InboxPatternInput = {
  id: string;
  household_id: string;
  carer_id: string | null;
  status: string;
  dtstart: string;
};

export type InboxTimesheetInput = {
  id: string;
  household_id: string;
  carer_id: string | null;
  week_start: string;
  status: string;
  query_note: string | null;
  /** Snapshotted carer name — optional so pre-existing fixtures still type-check. */
  carer_display_name?: string;
  /** The week's banked minutes, for `submitted_week` /
   * `stale_submitted_week` subtitles. */
  total_minutes?: number;
  /**
   * Stand-in for a submission timestamp, which the wire does not carry.
   * A submitted week stops changing once she sends it, so `updated_at` IS
   * the moment she sent it — and when it is not (an edit re-ran the roll-up
   * and re-submitted), the clock legitimately restarts, because the record
   * she is waiting on changed. It can only ever UNDERSTATE the wait, which
   * is the safe direction: this item must never manufacture a grievance.
   *
   * ponytail: a real `submitted_at` on the timesheet row would make this
   * exact; add one if the figure is ever disputed.
   */
  updated_at?: string;
  /** Direction C Done v1 — when the week was approved. */
  approved_at?: string | null;
  /** Phase 0 — the week's gross on the household list. null/absent → no
   * amount is rendered anywhere (docs/11-MONEY.md). */
  earnings_summary?: { gross_minor: number; currency: string } | null;
};

/** A week's gross, carried only when the list had one. */
export type InboxEarnings = { grossMinor: number; currency: string };

/**
 * Direction C (D18) — one of the viewer's households, as the
 * "who to call if they can't reach you" prompt needs it. Same predicate as
 * Today's `EmergencyContactPromptCard`, evaluated per household with the
 * viewer's OWN role in that household (a parent in one family can be a
 * nanny in another).
 */
export type InboxEmergencyContactInput = {
  household_id: string;
  household_name: string | null;
  state: string | undefined;
  emergency_contact_name: string | null | undefined;
  /** The viewer's role in THIS household, from its roster. */
  viewer_role: string | null;
  viewer_status: string | null;
  /** The first active nanny/helper's name, or null when there is none. */
  carer_display_name: string | null;
  /** Today's "Not now" (`todayCardDismissalStore`) — one dismissal, both surfaces. */
  dismissed: boolean;
};

export type InboxShiftInput = {
  id: string;
  household_id: string;
  carer_id: string | null;
  status: string;
  local_date: string;
  starts_at: string;
  ends_at: string;
  created_at: string;
  /** Null on any shift that is not an outstanding ask (migration 088). */
  cover_ask_expires_at?: string | null;
  /**
   * S4b — computed by `meQueryService.listMyShifts` in memory on every read,
   * never a stored flag. Optional so a legacy response missing the field
   * reads as "no clash" rather than throwing.
   */
  clashes_with_other_household?: boolean;
};

/**
 * The `TermsProposal` fields this item needs, structurally — a wire row from
 * `GET .../terms-proposals` assigns straight to it. `terms` is the pay
 * arrangement REQUEST, whose `currency` is optional (the server resolves it
 * from the household), which is why the item carries `currency: string | null`
 * rather than a guess.
 */
export type InboxTermsProposalInput = {
  id: string;
  household_id: string;
  carer_id: string;
  direction: TermsProposalDirection;
  status: string;
  carer_display_name: string;
  created_at: string;
  weekly_equivalent_minor: number | null;
  terms: { rate_minor: number; currency?: string | undefined };
  /** Stamped when the NON-author first opened the review screen — "opened",
   * never "agreed" (§1's vocabulary). Optional so pre-A7 fixtures still
   * type-check; absent reads as never opened. */
  viewed_at?: string | null;
  /** When the row left `proposed` — the day it was declined, for D66's
   * record. Optional so older fixtures still type-check; absent falls back
   * to the day it was sent rather than dating the record by guess. */
  responded_at?: string | null;
};

/** One live arrangement the nanny has not acked yet — built in `useInboxItems`. */
export type InboxTermsAckInput = {
  household_id: string;
  arrangement_id: string;
  valid_from: string;
  is_first_terms: boolean;
  acks: readonly PayArrangementAck[];
  /**
   * Who authored the accepted proposal behind this arrangement, or `null`
   * when there is no accepted proposal (legacy / grandfathered rows).
   * Resolved via `resolveTermsAgreement` in `useInboxItems` — never invented.
   */
  direction: TermsProposalDirection | null;
};

/**
 * One carer-week whose approved reimbursements are still owed back.
 *
 * `carer_id` is NULLABLE: 033 NULLs it when the carer deletes her account and
 * the money is still owed, so the API reports her week too. 058's
 * `household_member_id` is what keeps two departed carers in one week apart —
 * see the row id built in `buildInboxItems`.
 */
export type InboxUnsettledReimbursementInput = {
  household_id: string;
  carer_id: string | null;
  household_member_id?: string | null;
  carer_display_name: string;
  week_start: string;
  amount_minor: number;
  currency: string;
};

/**
 * One carer absence for one household (D77).
 *
 * A `carer_time_off` wire row carries `user_id` and nothing else about
 * identity — no name — so the name is resolved against the household roster
 * `buildInboxItems` already receives. `household_id` is not on the wire
 * either: the row comes from a per-household read, so the hook stamps it on,
 * the same way the unsettled-reimbursement aggregate does.
 */
export type InboxTimeOffInput = {
  id: string;
  household_id: string;
  user_id: string;
  starts_at: string;
  ends_at: string;
  kind: CarerTimeOffKind;
  status: string;
};

export type InboxItem =
  | {
      kind: 'change_request';
      id: string;
      shiftId: string;
      requestKind: string;
      requestedAt: string;
      /** Who opened it — resolved against the household roster; null when
       * the requester is not (or no longer) a member the viewer can see. */
      requesterName: string | null;
      /** Null unless the shift is already in scope (the viewer's own
       * `me/shifts` glance window) — never a second fetch just for this. */
      shiftStartsAt: string | null;
    }
  | {
      kind: 'pending_pattern';
      id: string;
      householdId: string;
      patternId: string;
      dtstart: string;
    }
  | {
      kind: 'queried_week';
      id: string;
      householdId: string;
      weekStart: string;
      queryNote: string | null;
      householdName: string | null;
    }
  | {
      kind: 'submitted_week';
      id: string;
      householdId: string;
      weekStart: string;
      carerDisplayName: string | null;
      totalMinutes: number;
      /** Present when the week names a carer the parent can recognise. */
      personName?: string;
      personColour?: string;
      earnings?: InboxEarnings;
    }
  | {
      kind: 'stale_submitted_week';
      id: string;
      householdId: string;
      weekStart: string;
      daysAgo: number;
      totalMinutes: number;
      earnings?: InboxEarnings;
    }
  | {
      kind: 'pending_shift';
      id: string;
      householdId: string;
      localDate: string;
      startsAt: string;
      endsAt: string;
      createdAt: string;
      coverAskExpiresAt: string | null;
    }
  | {
      // S4b — the nanny's own shift overlaps a shift with another family.
      // Advisory only (never blocking); the shift itself carries the
      // `cross_family_clash` day-thread event this item deep-links to.
      kind: 'cross_family_clash';
      id: string;
      shiftId: string;
      householdId: string;
      startsAt: string;
    }
  | {
      kind: 'terms_proposal';
      id: string;
      householdId: string;
      carerDisplayName: string;
      personName?: string;
      personColour?: string;
      proposedAt: string;
      /** Who WROTE it — which is what decides whose item this is. */
      direction: TermsProposalDirection;
      rateMinor: number;
      /** Server-computed; null when there is no guaranteed-hours figure to
       * stand behind. Never multiplied client-side (§17, D23). */
      weeklyEquivalentMinor: number | null;
      /** Null when the proposal's terms carry none — the copy then names no
       * figure at all rather than an amount with an invented symbol. */
      currency: string | null;
    }
  | {
      kind: 'terms_proposal_sent';
      id: string;
      householdId: string;
      /** Whose terms these are — the shift lookup that decides whether this
       * offer is BLOCKING is filtered by it. */
      carerId: string;
      carerDisplayName: string;
      personName?: string;
      personColour?: string;
      proposedAt: string;
      /** When the other side first opened it, or null. */
      viewedAt: string | null;
      /** Who wrote it. Always the viewer's own side, by construction. */
      direction: TermsProposalDirection;
    }
  | {
      // D66 — the AUTHOR's durable record that her round was refused. The
      // decline push is fire-and-forget and writes nothing, so without this
      // row a denied token, a missing one, or quiet hours means the person
      // who proposed is never told at all.
      kind: 'terms_proposal_declined';
      id: string;
      householdId: string;
      carerId: string;
      carerDisplayName: string;
      personName?: string;
      personColour?: string;
      /** The day it was sent — the subtitle dates the ask, the title the
       * answer. */
      proposedAt: string;
      /** The day it was refused (`responded_at`), or the day it was sent
       * when the row carries no stamp. */
      declinedAt: string;
      /** Who WROTE it — always the viewer's own side, and what decides
       * whether the title names the carer or the family. */
      direction: TermsProposalDirection;
    }
  | {
      kind: 'terms_ack';
      id: string;
      householdId: string;
      validFrom: string;
      isFirstTerms: boolean;
      /** Accepted-proposal direction, or null/absent for legacy arrangements.
       * Optional because consumers and fixtures may omit it; the producer
       * (`InboxTermsAckInput`) always supplies it. */
      direction?: TermsProposalDirection | null;
    }
  | {
      kind: 'reimbursement_owed';
      id: string;
      householdId: string;
      weekStart: string;
      amountMinor: number;
      currency: string;
    }
  | {
      // D77 — a carer's booked absence, parent-side.
      kind: 'carer_time_off';
      id: string;
      householdId: string;
      /** Null when the roster cannot name her (a removed/deleted member) —
       * the copy then uses its own fallback label rather than a blank. */
      carerDisplayName: string | null;
      startsAt: string;
      endsAt: string;
      /** `personal` or `sick` — the copy forks on it, exactly as both
       * existing time-off pushes already do. */
      timeOffKind: CarerTimeOffKind;
    }
  | {
      // Direction C (D16) — parent-side: a cover ask the family sent that the
      // carer has not answered. Waits on her, so it is an on_them row.
      kind: 'cover_ask_sent';
      id: string;
      householdId: string;
      carerId: string;
      /** Null when the roster cannot name her. */
      carerDisplayName: string | null;
      localDate: string;
      startsAt: string;
      endsAt: string;
      createdAt: string;
      coverAskExpiresAt: string | null;
    }
  | {
      // Direction C (D16) — nanny-side: her own submitted week, not yet
      // stale, waiting on the family's approval.
      kind: 'submitted_week_waiting';
      id: string;
      householdId: string;
      weekStart: string;
      totalMinutes: number | null;
      earnings?: InboxEarnings;
    }
  | {
      // Direction C (D18) — parent-side, per household.
      kind: 'emergency_contact_missing';
      id: string;
      householdId: string;
      householdName: string | null;
      carerDisplayName: string;
    }
  | {
      // Done v1 (D17) — an approved week, last 14 days.
      kind: 'approved_week';
      id: string;
      householdId: string;
      weekStart: string;
      approvedAt: string;
      totalMinutes: number;
      carerDisplayName: string | null;
      earnings?: InboxEarnings;
    }
  | {
      // Done v1 (D17) — terms agreed, last 14 days.
      kind: 'terms_agreed';
      id: string;
      householdId: string;
      carerId: string;
      carerDisplayName: string;
      personName?: string;
      agreedAt: string;
      direction: TermsProposalDirection;
    };

export type InboxBucket = 'on_you' | 'on_them' | 'done';

/**
 * Direction C's three segments. Rank still orders rows INSIDE a bucket.
 * `cross_family_clash` stays on_you (it is about her own shift);
 * `stale_submitted_week` moves to on_them — it waits on the family (D16).
 * One count everywhere: the tab badge, Today's card and the Inbox "On you"
 * segment are all `bucketOf(item) === 'on_you'`.
 */
export function bucketOf(item: InboxItem): InboxBucket {
  switch (item.kind) {
    case 'terms_proposal_sent':
    case 'cover_ask_sent':
    case 'submitted_week_waiting':
    case 'stale_submitted_week':
      return 'on_them';
    case 'approved_week':
    case 'terms_agreed':
      return 'done';
    default:
      return 'on_you';
  }
}

/**
 * Who an on_them row waits on, for the "Waiting on {name}" heading: a
 * carer's name, or `null` for "the family" (and for a carer the roster
 * cannot name). Only meaningful for on_them items.
 */
export function counterpartOf(item: InboxItem): string | null {
  switch (item.kind) {
    case 'cover_ask_sent':
      return item.carerDisplayName;
    case 'terms_proposal_sent':
      return item.direction === 'parent' ? item.carerDisplayName : null;
    default:
      return null;
  }
}

/** Who a row is about, when it names someone. Colour only when the source
 * actually has one — PersonAvatar hashes the name otherwise. */
export interface InboxPerson {
  name: string;
  colour?: string;
}

/**
 * Which household a row is about, for Pattern A's per-entity zone/name
 * resolution (`useHouseholdLookup`) — `undefined` for the one kind that
 * still carries none (`change_request`; its shift is fetched by id, not
 * scoped per household on this list), which is exactly the input
 * `timeZoneFor`/`nameFor` already treat as "fall back to the active
 * household".
 */
export function householdIdOf(item: InboxItem): string | undefined {
  return item.kind === 'change_request' ? undefined : item.householdId;
}

export function personOf(item: InboxItem): InboxPerson | undefined {
  switch (item.kind) {
    case 'submitted_week':
    case 'terms_proposal':
    case 'terms_proposal_sent':
    case 'terms_proposal_declined':
    case 'terms_agreed': {
      const name = item.personName ?? item.carerDisplayName;
      if (!name) return undefined;
      return 'personColour' in item && item.personColour
        ? { name, colour: item.personColour }
        : { name };
    }
    case 'cover_ask_sent':
      return item.carerDisplayName
        ? { name: item.carerDisplayName }
        : undefined;
    default:
      return undefined;
  }
}

/**
 * How long a week may sit `submitted` before the carer gets told (D-46).
 * 14, not 3, deliberately: `timesheet_awaiting_approval` starts nudging the
 * PARENT at 3 (`TIMESHEET_SUBMITTED_DAYS`), and telling her a week is late
 * before that loop has had a fair run manufactures a grievance out of a
 * normal Friday.
 */
const STALE_SUBMITTED_DAYS = 14;

/** Whole days between two YYYY-MM-DD calendar dates. */
function daysBetween(fromISO: string, toISO: string): number {
  const utcMs = (iso: string) => {
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
    return Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1);
  };
  return Math.round((utcMs(toISO) - utcMs(fromISO)) / 86_400_000);
}

/** Spread-in earnings: absent (not `undefined`) when the list had none, so
 * nothing downstream can mistake a missing figure for a zero. */
function earningsOf(sheet: InboxTimesheetInput): { earnings?: InboxEarnings } {
  return sheet.earnings_summary
    ? {
        earnings: {
          grossMinor: sheet.earnings_summary.gross_minor,
          currency: sheet.earnings_summary.currency,
        },
      }
    : {};
}

const PARENT_ROLES: readonly string[] = [
  HOUSEHOLD_ROLES.OWNER,
  HOUSEHOLD_ROLES.PARENT,
];

export function buildInboxItems(input: {
  role: SetupRole | null;
  currentUserId: string | null | undefined;
  /** Today in the household's zone — the clock `stale_submitted_week` is
   * measured against. Single-zone fallback; `todayISOFor` below is preferred
   * whenever the caller has a per-household zone to resolve (Pattern A —
   * one household's local midnight is not another's). */
  todayISO: string;
  /** Per-household "today", for a viewer with households in different
   * zones — `stale_submitted_week`'s clock must run on the WEEK'S OWN
   * household, never whichever one happens to be active. Falls back to
   * `todayISO` when omitted. */
  todayISOFor?: (householdId: string) => string;
  /** The current instant, for §2.2's ordering (`pending_shift`'s within-48h
   * fork) — injectable for deterministic tests, defaults to `Date.now()`. */
  nowISO?: string;
  changeRequests: readonly InboxChangeRequestInput[];
  patterns: readonly InboxPatternInput[];
  timesheets: readonly InboxTimesheetInput[];
  shifts?: readonly InboxShiftInput[];
  termsProposals?: readonly InboxTermsProposalInput[];
  termsAcks?: readonly InboxTermsAckInput[];
  unsettledReimbursements?: readonly InboxUnsettledReimbursementInput[];
  /** D77 — every household's carer time off, flattened and household-stamped. */
  timeOff?: readonly InboxTimeOffInput[];
  /** Every household the viewer belongs to — `queried_week`'s householdName. */
  households?: readonly { id: string; name: string | null }[];
  /** Every household's member roster the hook already fetches — flattened,
   * since a change request carries no household id to look one up by. */
  householdMembers?: readonly InboxHouseholdMemberInput[];
  /** When true, the viewer is a removed member — nanny inbox kinds that
   * require an active membership (e.g. `terms_ack`) are suppressed. */
  isPastMember?: boolean;
  /** Direction C — every parent household's shifts over the glance window
   * (`cover_ask_sent`). Parent/owner only. */
  householdShifts?: readonly InboxShiftInput[];
  /** Direction C (D18) — one row per household the viewer belongs to. */
  emergencyContacts?: readonly InboxEmergencyContactInput[];
}): InboxItem[] {
  const me = input.currentUserId ?? null;
  const nowMs = input.nowISO ? Date.parse(input.nowISO) : Date.now();
  const items: InboxItem[] = [];

  const householdsById = new Map((input.households ?? []).map(h => [h.id, h]));
  const membersByUserId = new Map(
    (input.householdMembers ?? []).map(m => [m.user_id, m])
  );
  const shiftsById = new Map((input.shifts ?? []).map(s => [s.id, s]));

  for (const req of input.changeRequests) {
    if (req.status !== 'pending') continue;
    // `requested_by` goes NULL when its author's account is deleted
    // (ON DELETE SET NULL); with no guard `null === me` is never true, so
    // the request would stick in every remaining member's inbox forever
    // with no counterparty left to answer it.
    if (!me || !req.requested_by || req.requested_by === me) continue;
    const requester = membersByUserId.get(req.requested_by);
    items.push({
      kind: 'change_request',
      id: req.id,
      shiftId: req.shift_id,
      requestKind: req.kind,
      requestedAt: req.created_at,
      requesterName: requester ? resolveCarerName(requester, '') || null : null,
      shiftStartsAt: shiftsById.get(req.shift_id)?.starts_at ?? null,
    });
  }

  for (const pattern of input.patterns) {
    if (pattern.status !== 'pending') continue;
    if (!me || pattern.carer_id !== me) continue;
    items.push({
      kind: 'pending_pattern',
      id: pattern.id,
      householdId: pattern.household_id,
      patternId: pattern.id,
      dtstart: pattern.dtstart,
    });
  }

  for (const sheet of input.timesheets) {
    if (sheet.status !== 'queried') continue;
    // Only the carer who must respond — not the parent who raised the query.
    if (!me || sheet.carer_id !== me) continue;
    items.push({
      kind: 'queried_week',
      id: sheet.id,
      householdId: sheet.household_id,
      weekStart: sheet.week_start,
      queryNote: sheet.query_note,
      householdName: householdsById.get(sheet.household_id)?.name ?? null,
    });
  }

  // Submitted weeks are a parent/owner review surface — a carer must never
  // see her own submission bounce back at her as "pending work" here (she
  // already knows; nothing is awaiting HER response).
  if (isParentEditorRole(input.role)) {
    for (const sheet of input.timesheets) {
      if (sheet.status !== 'submitted') continue;
      items.push({
        kind: 'submitted_week',
        id: sheet.id,
        householdId: sheet.household_id,
        weekStart: sheet.week_start,
        carerDisplayName: sheet.carer_display_name ?? null,
        totalMinutes: sheet.total_minutes ?? 0,
        ...(sheet.carer_display_name
          ? { personName: sheet.carer_display_name }
          : {}),
        ...earningsOf(sheet),
      });
    }
  }

  // D-46 / M13 — carer-side, and inbox-only: she already got the roll-up's
  // counterpart, and a push about her employer's inaction is a buzz she
  // cannot act on.
  for (const sheet of input.timesheets) {
    if (sheet.status !== 'submitted') continue;
    if (!me || sheet.carer_id !== me) continue;
    // No submission date or no hours means no STALE item — never one with a
    // blank or zero figure in place of a fact we do not have. Such a week is
    // still hers and still waiting, so it falls through to
    // `submitted_week_waiting` below (Direction C): exactly one of the two.
    const todayISO = input.todayISOFor
      ? input.todayISOFor(sheet.household_id)
      : input.todayISO;
    const daysAgo =
      sheet.updated_at && sheet.total_minutes != null
        ? daysBetween(sheet.updated_at, todayISO)
        : null;
    if (daysAgo != null && daysAgo > STALE_SUBMITTED_DAYS) {
      items.push({
        kind: 'stale_submitted_week',
        id: sheet.id,
        householdId: sheet.household_id,
        weekStart: sheet.week_start,
        daysAgo,
        totalMinutes: sheet.total_minutes ?? 0,
        ...earningsOf(sheet),
      });
      continue;
    }
    items.push({
      kind: 'submitted_week_waiting',
      id: sheet.id,
      householdId: sheet.household_id,
      weekStart: sheet.week_start,
      totalMinutes: sheet.total_minutes ?? null,
      ...earningsOf(sheet),
    });
  }

  // Direction C (D16) — the parent's side of a cover ask: the family asked,
  // the carer has not answered. Parent/owner only (B5: a helper sends no
  // asks); a shift with no carer is "not booked", a different fact owned by
  // need coverage (docs/12-NEED-COVERAGE.md), and one already started is
  // history.
  if (isParentEditorRole(input.role)) {
    for (const shift of input.householdShifts ?? []) {
      if (shift.status !== 'pending' || !shift.carer_id) continue;
      if (Date.parse(shift.starts_at) <= nowMs) continue;
      const member = membersByUserId.get(shift.carer_id);
      items.push({
        kind: 'cover_ask_sent',
        id: shift.id,
        householdId: shift.household_id,
        carerId: shift.carer_id,
        carerDisplayName: member ? resolveCarerName(member, '') || null : null,
        localDate: shift.local_date,
        startsAt: shift.starts_at,
        endsAt: shift.ends_at,
        createdAt: shift.created_at,
        coverAskExpiresAt: shift.cover_ask_expires_at ?? null,
      });
    }
  }

  // Direction C (D18) — Today's EmergencyContactPromptCard predicate, per
  // household, gated on the viewer's OWN role there. Shares the card's
  // dismissal, so "Not now" on Today clears it here too.
  if (!input.isPastMember) {
    for (const row of input.emergencyContacts ?? []) {
      if (!row.viewer_role || !PARENT_ROLES.includes(row.viewer_role)) continue;
      if (row.viewer_status !== HOUSEHOLD_MEMBER_STATUSES.ACTIVE) continue;
      if (row.state !== HOUSEHOLD_STATES.LIVE) continue;
      if (row.emergency_contact_name || row.carer_display_name === null)
        continue;
      if (row.dismissed) continue;
      items.push({
        kind: 'emergency_contact_missing',
        id: row.household_id,
        householdId: row.household_id,
        householdName: row.household_name,
        carerDisplayName: row.carer_display_name,
      });
    }
  }

  // §2.2/§2.3a — B5: the role check is explicit, not left to the carer_id
  // match alone. See the module doc.
  if (input.role === SETUP_ROLES.NANNY) {
    for (const shift of input.shifts ?? []) {
      if (shift.status !== 'pending') continue;
      if (!me || shift.carer_id !== me) continue;
      items.push({
        kind: 'pending_shift',
        id: shift.id,
        householdId: shift.household_id,
        localDate: shift.local_date,
        startsAt: shift.starts_at,
        endsAt: shift.ends_at,
        createdAt: shift.created_at,
        coverAskExpiresAt: shift.cover_ask_expires_at ?? null,
      });
    }
  }

  // S4b — same explicit role + identity gate as pending_shift (B5): the
  // shift is already hers by the time `meQueryService` flags it, but the
  // check stays explicit rather than relying on that by construction.
  if (input.role === SETUP_ROLES.NANNY) {
    for (const shift of input.shifts ?? []) {
      if (!shift.clashes_with_other_household) continue;
      if (!me || shift.carer_id !== me) continue;
      items.push({
        kind: 'cross_family_clash',
        id: shift.id,
        shiftId: shift.id,
        householdId: shift.household_id,
        startsAt: shift.starts_at,
      });
    }
  }

  // §7.1 — a live proposal is always the OTHER side's item: the person who
  // wrote it has nothing to answer, and a row about your own sent contract is
  // not pending work. Direction decides the side; the role check is explicit
  // (B5, same shape as pending_shift) because a helper cannot accept terms at
  // all — the API's write roles are {owner, parent}.
  for (const proposal of input.termsProposals ?? []) {
    if (proposal.status !== TERMS_PROPOSAL_STATUSES.PROPOSED) continue;
    const wantsParent = proposal.direction === 'carer';
    if (wantsParent) {
      if (!isParentEditorRole(input.role)) continue;
    } else {
      // Her counter to answer — and only hers (D-21: two nannies in one
      // household never see each other's negotiation).
      if (input.role !== SETUP_ROLES.NANNY) continue;
      if (!me || proposal.carer_id !== me) continue;
    }
    items.push({
      kind: 'terms_proposal',
      id: proposal.id,
      householdId: proposal.household_id,
      carerDisplayName: proposal.carer_display_name,
      personName: proposal.carer_display_name,
      proposedAt: proposal.created_at,
      direction: proposal.direction,
      rateMinor: proposal.terms.rate_minor,
      weeklyEquivalentMinor: proposal.weekly_equivalent_minor,
      currency: proposal.terms.currency ?? null,
    });
  }

  // A7 — the AUTHOR's own row, the mirror of the loop above. Role is checked
  // explicitly on both sides (B5): a helper authors nothing, and a nanny sees
  // only her own negotiation (D-21).
  for (const proposal of input.termsProposals ?? []) {
    if (proposal.status !== TERMS_PROPOSAL_STATUSES.PROPOSED) continue;
    if (proposal.direction === 'parent') {
      if (!isParentEditorRole(input.role)) continue;
    } else {
      if (input.role !== SETUP_ROLES.NANNY) continue;
      if (!me || proposal.carer_id !== me) continue;
    }
    items.push({
      kind: 'terms_proposal_sent',
      id: proposal.id,
      householdId: proposal.household_id,
      carerId: proposal.carer_id,
      carerDisplayName: proposal.carer_display_name,
      personName: proposal.carer_display_name,
      proposedAt: proposal.created_at,
      viewedAt: proposal.viewed_at ?? null,
      direction: proposal.direction,
    });
  }

  // D66 — the author's record of a refusal, the answer to the loop above.
  // Only the LATEST round for that carer qualifies: sending the next round
  // IS the acknowledgement, which is why this kind needs no dismiss state,
  // no table and no migration. Same author gate as `terms_proposal_sent`
  // (B5: a helper authors nothing; D-21: a nanny sees only her own).
  //
  // ponytail: O(n^2) over one carer's chain — a negotiation is a handful of
  // rows. Index by carer id if a household ever carries hundreds.
  const proposals = input.termsProposals ?? [];
  for (const proposal of proposals) {
    if (proposal.status !== TERMS_PROPOSAL_STATUSES.DECLINED) continue;
    // ISO 8601 UTC timestamps sort lexically the same as chronologically.
    const supersededByANewerRound = proposals.some(
      other =>
        other.id !== proposal.id &&
        other.household_id === proposal.household_id &&
        other.carer_id === proposal.carer_id &&
        other.created_at > proposal.created_at
    );
    if (supersededByANewerRound) continue;
    if (proposal.direction === 'parent') {
      if (!isParentEditorRole(input.role)) continue;
    } else {
      if (input.role !== SETUP_ROLES.NANNY) continue;
      if (!me || proposal.carer_id !== me) continue;
    }
    items.push({
      kind: 'terms_proposal_declined',
      id: proposal.id,
      householdId: proposal.household_id,
      carerId: proposal.carer_id,
      carerDisplayName: proposal.carer_display_name,
      personName: proposal.carer_display_name,
      proposedAt: proposal.created_at,
      declinedAt: proposal.responded_at ?? proposal.created_at,
      direction: proposal.direction,
    });
  }

  // §2.2 rank 9 — nanny-only; resolves on My pay, not on Today.
  if (input.role === SETUP_ROLES.NANNY && !input.isPastMember) {
    for (const row of input.termsAcks ?? []) {
      if (resolveAckState(row.acks).kind !== 'none') continue;
      items.push({
        kind: 'terms_ack',
        id: row.arrangement_id,
        householdId: row.household_id,
        validFrom: row.valid_from,
        isFirstTerms: row.is_first_terms,
        direction: row.direction,
      });
    }
  }

  // §2.2 rank 8 — parent/owner only; one row per carer-week with approved
  // reimbursements still owed. Weeks with nothing owed are absent from the
  // aggregate — never fabricate a zero here.
  if (isParentEditorRole(input.role)) {
    for (const week of input.unsettledReimbursements ?? []) {
      if (week.amount_minor < 1) continue;
      items.push({
        kind: 'reimbursement_owed',
        // `carerKeyOf`'s coalesce inline: two DEPARTED carers both key on a
        // null carer_id, and a duplicate row id collapses them into one item.
        id: `${week.household_id}:${week.carer_id ?? week.household_member_id ?? week.carer_display_name}:${week.week_start}`,
        householdId: week.household_id,
        weekStart: week.week_start,
        amountMinor: week.amount_minor,
        currency: week.currency,
      });
    }
  }

  // D77 — parent/owner only: a nanny booking her own time off has nothing
  // waiting on her, and a household's other nanny is not her business.
  // `requested` never occurs (nothing writes it: the create schema has no
  // `status` field and the column defaults to 'confirmed'), so the only
  // status worth excluding is a cancelled one.
  if (isParentEditorRole(input.role)) {
    for (const row of input.timeOff ?? []) {
      if (row.status === CARER_TIME_OFF_STATUSES.CANCELLED) continue;
      // Still to come, or running right now. An absence that already ended
      // is history, not something left to re-plan around.
      if (Date.parse(row.ends_at) <= nowMs) continue;
      const member = membersByUserId.get(row.user_id);
      items.push({
        kind: 'carer_time_off',
        id: row.id,
        householdId: row.household_id,
        carerDisplayName: member ? resolveCarerName(member, '') || null : null,
        startsAt: row.starts_at,
        endsAt: row.ends_at,
        timeOffKind: row.kind,
      });
    }
  }

  items.sort((a, b) => compareItems(a, b, nowMs));
  return items;
}

/**
 * §2.2's urgency ordering. Rank ascending; a lower number renders first.
 * Rank 8 belongs to `reimbursement_owed` (parent/owner only).
 */
function sortKey(item: InboxItem, nowMs: number): number {
  if (item.kind === 'pending_shift') {
    const hoursUntilStart = (Date.parse(item.startsAt) - nowMs) / 3_600_000;
    return hoursUntilStart <= 48 ? 1 : 5;
  }
  switch (item.kind) {
    case 'change_request':
      return 2;
    // D77 — deliberately fractional rather than renumbering six existing
    // ranks and every test that pins them. An absence over booked shifts
    // needs re-planning before a pay question does, but it does not
    // out-rank a change request, which carries a deadline and auto-expires.
    case 'carer_time_off':
      return 2.5;
    case 'queried_week':
      return 3;
    // A contract waiting on a signature: it blocks every future figure, but
    // nothing about it decays overnight.
    case 'terms_proposal':
      return 4;
    // D66 — shares rank 4 deliberately. Both are the same stalled contract
    // waiting on an act from the READER (sign it, or send the next round),
    // and neither decays overnight, so neither has a claim over the other;
    // the date tie-break settles it. The two can never collide for one
    // carer anyway — a declined LATEST round means no live round exists.
    case 'terms_proposal_declined':
      return 4;
    // Not in §2.2's table (patterns predate this build) — bucketed with
    // "pending_shift, all others": both are a schedule response waiting on
    // her, neither D-22-deadline-bearing.
    case 'pending_pattern':
      return 5;
    case 'submitted_week':
      return 6;
    case 'stale_submitted_week':
    case 'submitted_week_waiting':
      return 7;
    case 'reimbursement_owed':
      return 8;
    case 'terms_ack':
      return 9;
    // Reference material, not an obligation — the card's own doc. Below
    // every answerable row.
    case 'emergency_contact_missing':
      return 9.5;
    case 'cover_ask_sent':
      return 10;
    // Done kinds never share a list with the rest; ranked for exhaustiveness.
    case 'approved_week':
    case 'terms_agreed':
      return 12;
    // Last. Every other row is waiting on the VIEWER; this one is waiting on
    // somebody else, so it must never push an answerable item down the list.
    case 'terms_proposal_sent':
      return 10;
    // S4b — advisory, nothing to answer: both shifts stand either way. It
    // must never outrank a row the viewer can actually resolve.
    case 'cross_family_clash':
      return 11;
  }
}

/** The date each kind's copy is "about", for the ordering's soonest-first tie-break. */
function sortDateFor(item: InboxItem): string | null {
  switch (item.kind) {
    case 'pending_shift':
    case 'cover_ask_sent':
    case 'cross_family_clash':
    // D77 — the day the absence begins: the soonest one first, since that
    // is the one there is least time to re-plan around.
    case 'carer_time_off':
      return item.startsAt;
    case 'pending_pattern':
      return item.dtstart;
    case 'queried_week':
    case 'submitted_week':
    case 'stale_submitted_week':
    case 'submitted_week_waiting':
    case 'reimbursement_owed':
      return item.weekStart;
    case 'emergency_contact_missing':
      return null;
    case 'approved_week':
      return item.approvedAt;
    case 'terms_agreed':
      return item.agreedAt;
    // The day it was sent — the oldest unanswered proposal first, which is
    // the one that has been blocking longest.
    case 'terms_proposal':
    case 'terms_proposal_sent':
      return item.proposedAt;
    // The day it was refused — the freshest refusal last, same
    // oldest-first convention every other kind here uses.
    case 'terms_proposal_declined':
      return item.declinedAt;
    case 'terms_ack':
      return item.validFrom;
    // WP-H: the day it was opened — oldest-unanswered-first, same tie-break
    // every other kind here already uses.
    case 'change_request':
      return item.requestedAt;
  }
}

function compareItems(a: InboxItem, b: InboxItem, nowMs: number): number {
  const rankDiff = sortKey(a, nowMs) - sortKey(b, nowMs);
  if (rankDiff !== 0) return rankDiff;
  const dateA = sortDateFor(a);
  const dateB = sortDateFor(b);
  if (dateA && dateB) return Date.parse(dateA) - Date.parse(dateB);
  return 0;
}

/** Done v1's window (D17) — the same 14 days stale weeks are measured by. */
const DONE_WINDOW_MS = 14 * 86_400_000;

/**
 * Direction C's "Recently done", client-only v1 (D17): approved weeks and
 * agreed terms from the last 14 days, newest first. There is no activity
 * endpoint, so confirmed shifts are not here yet.
 *
 * Privacy (D-21, LEAKCANARY): a parent sees her household's weeks and
 * terms; a nanny or helper only her OWN — never another carer's week or
 * negotiation in the same household. A helper agrees no terms.
 */
export function buildDoneItems(input: {
  role: SetupRole | null;
  currentUserId: string | null | undefined;
  nowISO?: string;
  timesheets: readonly InboxTimesheetInput[];
  termsProposals?: readonly InboxTermsProposalInput[];
}): InboxItem[] {
  const me = input.currentUserId ?? null;
  const nowMs = input.nowISO ? Date.parse(input.nowISO) : Date.now();
  const isParent = isParentEditorRole(input.role);
  const recent = (at: string | null | undefined): at is string =>
    !!at && nowMs - Date.parse(at) <= DONE_WINDOW_MS;
  const done: InboxItem[] = [];

  for (const sheet of input.timesheets) {
    if (sheet.status !== 'approved' || !recent(sheet.approved_at)) continue;
    if (!isParent && (!me || sheet.carer_id !== me)) continue;
    done.push({
      kind: 'approved_week',
      id: sheet.id,
      householdId: sheet.household_id,
      weekStart: sheet.week_start,
      approvedAt: sheet.approved_at,
      totalMinutes: sheet.total_minutes ?? 0,
      carerDisplayName: sheet.carer_display_name ?? null,
      ...earningsOf(sheet),
    });
  }

  for (const proposal of input.termsProposals ?? []) {
    if (proposal.status !== TERMS_PROPOSAL_STATUSES.ACCEPTED) continue;
    if (!recent(proposal.responded_at)) continue;
    if (!isParent) {
      if (input.role !== SETUP_ROLES.NANNY) continue;
      if (!me || proposal.carer_id !== me) continue;
    }
    done.push({
      kind: 'terms_agreed',
      id: proposal.id,
      householdId: proposal.household_id,
      carerId: proposal.carer_id,
      carerDisplayName: proposal.carer_display_name,
      personName: proposal.carer_display_name,
      agreedAt: proposal.responded_at,
      direction: proposal.direction,
    });
  }

  // Newest first — ISO 8601 UTC sorts lexically as chronologically.
  const at = (item: InboxItem) => sortDateFor(item) ?? '';
  return done.sort((a, b) => (at(a) < at(b) ? 1 : at(a) > at(b) ? -1 : 0));
}
