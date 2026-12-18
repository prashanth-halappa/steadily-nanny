#!/usr/bin/env bun
/**
 * App Store screenshot demo data (LOCAL D1 only): the Parker family, nanny
 * Maria, two children, a usual week of shifts, agreed terms ($25/h, OT after
 * 40h), worked hours for the last 3 weeks + this week so far.
 * Approval and payments are NOT seeded: run via the real API
 * (docs/store/ios/finish-weeks.sh) so the money is engine-computed.
 * Usage: bun run scripts/seed-store-screenshots.ts
 */
import { and, eq, inArray } from 'drizzle-orm';
import {
  childCommitments,
  children,
  householdMembers,
  households,
  payArrangementAcks,
  payArrangements,
  schedulePatternDays,
  schedulePatterns,
  shiftChildren,
  shifts,
  termsProposals,
  timeEntries,
  timesheets,
  userProfiles,
} from '../apps/api/src/db/schema';
import { ensureUser, getLocalDb } from './lib/localDb';

const TZ = 'America/Los_Angeles';
const PW = 'SteadilyTest!2026';
const OFFSET_H = 8; // PST all of Nov-Dec 2026 (DST ended Nov 1)
const iso = (d: string, hm: string) => {
  const [h, m] = hm.split(':').map(Number);
  return new Date(
    Date.parse(`${d}T00:00:00Z`) + ((h ?? 0) + OFFSET_H) * 3600e3 + (m ?? 0) * 60e3
  ).toISOString();
};
const addDays = (d: string, n: number) =>
  new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400e3).toISOString().slice(0, 10);

const today = new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
const dow = new Date(`${today}T00:00:00Z`).getUTCDay(); // 0=Sun
const thisMonday = addDays(today, -((dow + 6) % 7));

const SHIFT_START = process.env.SHIFT_START ?? '08:00';
const SHIFT_END = process.env.SHIFT_END ?? '17:30';

const { db, dispose } = await getLocalDb();
try {
  const mk = async (email: string, name: string) => {
    const { id } = await ensureUser(db, { email, password: PW, name });
    await db
      .insert(userProfiles)
      .values({ user_id: id, name, timezone: TZ })
      .onConflictDoUpdate({ target: userProfiles.user_id, set: { name, timezone: TZ } });
    return id;
  };
  const emily = await mk('emily.parker@steadilynanny.test', 'Emily Parker');
  const james = await mk('james.parker@steadilynanny.test', 'James Parker');
  const maria = await mk('maria.santos@steadilynanny.test', 'Maria Santos');

  const [old] = await db.select({ id: households.id }).from(households).where(eq(households.name, 'The Parker family'));
  if (old) await db.delete(households).where(eq(households.id, old.id));

  const [hh] = await db
    .insert(households)
    .values({ name: 'The Parker family', timezone: TZ, currency: 'USD', country: 'US', created_by: emily })
    .returning({ id: households.id });
  if (!hh) throw new Error('hh');
  const H = hh.id;
  const joined = new Date('2026-08-20T00:00:00Z').toISOString();
  await db.insert(householdMembers).values([
    { household_id: H, user_id: emily, role: 'owner', can_edit: true, status: 'active', joined_at: joined },
    { household_id: H, user_id: james, role: 'parent', can_edit: true, status: 'active', joined_at: joined },
    { household_id: H, user_id: maria, role: 'nanny', can_edit: false, status: 'active', joined_at: joined },
  ]);

  const kids = await db
    .insert(children)
    .values([
      { household_id: H, name: 'Oliver', avatar_initial: 'O', birth_date: '2022-03-14' },
      { household_id: H, name: 'Lily', avatar_initial: 'L', birth_date: '2024-07-02' },
    ])
    .returning({ id: children.id });
  for (const k of kids)
    await db.insert(childCommitments).values({
      child_id: k.id, household_id: H, kind: 'other', label: 'Care hours',
      rrule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', start_time: SHIFT_START, end_time: SHIFT_END,
    });

  const [arr] = await db
    .insert(payArrangements)
    .values({
      household_id: H, carer_id: maria, rate_minor: 2500, currency: 'USD',
      overtime_threshold_minutes: 2400, overtime_multiplier: 1.5,
      pay_frequency: 'weekly', pay_day_of_week: 5,
      valid_from: '2026-08-24', carer_display_name: 'Maria Santos', created_by: emily,
    })
    .returning({ id: payArrangements.id });
  if (!arr) throw new Error('arr');
  await db.insert(termsProposals).values({
    household_id: H, carer_id: maria, proposed_by: emily, direction: 'parent', status: 'accepted',
    terms: { rate_minor: 2500, currency: 'USD', valid_from: '2026-08-24', overtime_multiplier: 1.5, overtime_threshold_minutes: 2400 },
    carer_display_name: 'Maria Santos', responded_at: joined, accepted_by: maria,
    accepted_arrangement_id: arr.id, responsibility_confirmed: true,
  });
  await db.insert(payArrangementAcks).values({ arrangement_id: arr.id, carer_id: maria, kind: 'seen' });

  // Usual week (accepted pattern) + shifts from 3 weeks back to 3 weeks ahead.
  const [pat] = await db
    .insert(schedulePatterns)
    .values({
      household_id: H, carer_id: maria, status: 'accepted', rrule: 'FREQ=WEEKLY;INTERVAL=1',
      dtstart: addDays(thisMonday, -21), timezone: TZ, created_by: emily,
      sent_at: joined, responded_at: joined,
    })
    .returning({ id: schedulePatterns.id });
  if (!pat) throw new Error('pat');
  await db.insert(schedulePatternDays).values(
    [1, 2, 3, 4, 5].map(weekday => ({ pattern_id: pat.id, weekday, start_time: SHIFT_START, end_time: SHIFT_END }))
  );
  const addShift = async (date: string, s: string, e: string, kind: string, patId: string | null) => {
    const [row] = await db
      .insert(shifts)
      .values({
        household_id: H, carer_id: maria, starts_at: iso(date, s), ends_at: iso(date, e),
        timezone: TZ, local_date: date, kind, status: 'confirmed',
        source_pattern_id: patId, origin: patId ? 'system_generated' : 'parent_proposed', created_by: emily,
      })
      .returning({ id: shifts.id });
    if (!row) throw new Error('shift');
    await db.insert(shiftChildren).values(kids.map(k => ({ shift_id: row.id, child_id: k.id })));
    return row.id;
  };
  const shiftIds = new Map<string, string>();
  for (let w = -3; w <= 3; w++)
    for (let d = 0; d < 5; d++) {
      const date = addDays(thisMonday, w * 7 + d);
      shiftIds.set(date, await addShift(date, SHIFT_START, SHIFT_END, 'recurring', pat.id));
    }
  await addShift(addDays(thisMonday, 12), '18:00', '22:30', 'extra', null); // Saturday date night next week

  // Worked hours. Last 3 weeks complete (45h-ish -> overtime), this week so far.
  const wiggle = [[-2, 4], [3, -1], [0, 6], [-4, 2], [1, 0]] as const; // minutes off start/end
  const hm = (base: string, delta: number) => {
    const [h, m] = base.split(':').map(Number);
    const t = (h ?? 0) * 60 + (m ?? 0) + delta;
    return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
  };
  const weeks: Array<{ ws: string; days: number; ts: 'open' | 'submitted' }> = [
    { ws: addDays(thisMonday, -21), days: 5, ts: 'submitted' },
    { ws: addDays(thisMonday, -14), days: 5, ts: 'submitted' },
    { ws: addDays(thisMonday, -7), days: 5, ts: 'submitted' },
    { ws: thisMonday, days: Math.max(0, (dow + 6) % 7), ts: 'open' }, // days before today
  ];
  for (const w of weeks) {
    let total = 0;
    for (let d = 0; d < w.days; d++) {
      const date = addDays(w.ws, d);
      const [a, b] = wiggle[d] ?? [0, 0];
      const inT = hm(SHIFT_START, a), outT = hm(SHIFT_END, b);
      const [h1, m1] = inT.split(':').map(Number), [h2, m2] = outT.split(':').map(Number);
      total += (h2 ?? 0) * 60 + (m2 ?? 0) - ((h1 ?? 0) * 60 + (m1 ?? 0)) - 30;
      await db.insert(timeEntries).values({
        household_id: H, carer_id: maria, shift_id: shiftIds.get(date) ?? null,
        clock_in_at: iso(date, inT), clock_out_at: iso(date, outT), break_minutes: 30,
        kind: 'worked', status: 'submitted', local_date: date, timezone: TZ,
        carer_display_name: 'Maria Santos',
      });
    }
    await db.insert(timesheets).values({
      household_id: H, carer_id: maria, week_start: w.ws, total_minutes: total,
      status: w.ts, carer_display_name: 'Maria Santos',
    });
  }
  console.log(`HOUSEHOLD_ID=${H}\nTHIS_MONDAY=${thisMonday}\nTODAY=${today}`);
  console.log(`weeks: ${weeks.map(w => w.ws).join(' ')}`);
} finally {
  await dispose();
}
