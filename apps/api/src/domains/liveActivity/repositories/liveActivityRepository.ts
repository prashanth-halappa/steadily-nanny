/**
 * Live Activity persistence: tokens, the start ledger, per-audience delivery
 * state, and the read-only shift context the sync needs.
 *
 * Reads shifts/households/members/time entries directly rather than through
 * the shift domain, because the shift and timesheet services call INTO this
 * domain (a barrel import back would be a cycle).
 *
 * @module domains/liveActivity/repositories/liveActivityRepository
 */
import { PARENT_ROLES } from '@steadily-nanny/shared-types/schemas/household.schema';
import type { ApnsEnv } from '@steadily-nanny/shared-types/schemas/liveActivity.schema';
import { and, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { chunk } from '../../../db/chunk';
import { db } from '../../../db/client';
import {
  householdMembers,
  households,
  liveActivityShiftStates,
  liveActivityStarts,
  liveActivityStartTokens,
  liveActivityUpdateTokens,
  shifts,
  timeEntries,
  userProfiles,
} from '../../../db/schema';

export type StartTokenRow = typeof liveActivityStartTokens.$inferSelect;
export type UpdateTokenRow = typeof liveActivityUpdateTokens.$inferSelect;
export type ShiftStateRow = typeof liveActivityShiftStates.$inferSelect;
export type StartRow = typeof liveActivityStarts.$inferSelect;

export interface ShiftContext {
  shift: {
    id: string;
    household_id: string;
    carer_id: string | null;
    kind: string;
    status: string;
    starts_at: string;
    ends_at: string;
  };
  household: { name: string | null; timezone: string };
  carer: { name: string | null; locale: string | null } | null;
  /** Active owners/parents, carer excluded. */
  parents: { user_id: string; locale: string | null }[];
  /** Worked, non-voided entries on this shift. */
  entries: {
    clock_in_at: string | null;
    clock_out_at: string | null;
    break_minutes: number;
    status: string;
  }[];
}

const nowIso = () => new Date().toISOString();

export const liveActivityRepository = {
  /**
   * One start token per device across ALL users: the app cannot make an
   * authenticated call after sign-out, so the next account to register a
   * device takes it over — any other user's start AND update tokens for that
   * device_id go, and the old account's activities stop reaching it.
   */
  async upsertStartToken(
    userId: string,
    input: {
      deviceId: string;
      token: string;
      apnsEnv: ApnsEnv;
      iosVersion: string;
    }
  ): Promise<void> {
    const row = {
      user_id: userId,
      device_id: input.deviceId,
      token: input.token,
      apns_env: input.apnsEnv,
      ios_version: input.iosVersion,
      updated_at: nowIso(),
    };
    await db.batch([
      db
        .delete(liveActivityStartTokens)
        .where(
          and(
            eq(liveActivityStartTokens.device_id, input.deviceId),
            ne(liveActivityStartTokens.user_id, userId)
          )
        ),
      db
        .delete(liveActivityUpdateTokens)
        .where(
          and(
            eq(liveActivityUpdateTokens.device_id, input.deviceId),
            ne(liveActivityUpdateTokens.user_id, userId)
          )
        ),
      db
        .insert(liveActivityStartTokens)
        .values(row)
        .onConflictDoUpdate({
          target: [
            liveActivityStartTokens.user_id,
            liveActivityStartTokens.device_id,
          ],
          set: row,
        }),
    ]);
  },

  async upsertUpdateToken(
    userId: string,
    input: {
      shiftId: string;
      deviceId: string;
      token: string;
      apnsEnv: ApnsEnv;
    }
  ): Promise<void> {
    const row = {
      shift_id: input.shiftId,
      device_id: input.deviceId,
      user_id: userId,
      token: input.token,
      apns_env: input.apnsEnv,
      updated_at: nowIso(),
    };
    await db
      .insert(liveActivityUpdateTokens)
      .values(row)
      .onConflictDoUpdate({
        target: [
          liveActivityUpdateTokens.shift_id,
          liveActivityUpdateTokens.device_id,
        ],
        set: row,
      });
  },

  /** The shift's carer and the caller's ACTIVE role in its household (null role = not a member). */
  async findShiftAccess(
    shiftId: string,
    userId: string
  ): Promise<{ carer_id: string | null; role: string | null } | null> {
    const [row] = await db
      .select({ carer_id: shifts.carer_id, role: householdMembers.role })
      .from(shifts)
      .leftJoin(
        householdMembers,
        and(
          eq(householdMembers.household_id, shifts.household_id),
          eq(householdMembers.user_id, userId),
          eq(householdMembers.status, 'active')
        )
      )
      .where(eq(shifts.id, shiftId))
      .limit(1);
    return row ?? null;
  },

  async loadShiftContext(shiftId: string): Promise<ShiftContext | null> {
    const [row] = await db
      .select({
        shift: {
          id: shifts.id,
          household_id: shifts.household_id,
          carer_id: shifts.carer_id,
          kind: shifts.kind,
          status: shifts.status,
          starts_at: shifts.starts_at,
          ends_at: shifts.ends_at,
        },
        household: { name: households.name, timezone: households.timezone },
      })
      .from(shifts)
      .innerJoin(households, eq(households.id, shifts.household_id))
      .where(eq(shifts.id, shiftId))
      .limit(1);
    if (!row) return null;

    const [members, entries, carerRows] = await Promise.all([
      db
        .select({
          user_id: householdMembers.user_id,
          role: householdMembers.role,
          locale: userProfiles.preferred_locale,
        })
        .from(householdMembers)
        .leftJoin(
          userProfiles,
          eq(userProfiles.user_id, householdMembers.user_id)
        )
        .where(
          and(
            eq(householdMembers.household_id, row.shift.household_id),
            eq(householdMembers.status, 'active')
          )
        ),
      db
        .select({
          clock_in_at: timeEntries.clock_in_at,
          clock_out_at: timeEntries.clock_out_at,
          break_minutes: timeEntries.break_minutes,
          status: timeEntries.status,
        })
        .from(timeEntries)
        .where(
          and(
            eq(timeEntries.shift_id, shiftId),
            eq(timeEntries.kind, 'worked'),
            ne(timeEntries.status, 'voided')
          )
        ),
      row.shift.carer_id
        ? db
            .select({
              name: userProfiles.name,
              locale: userProfiles.preferred_locale,
            })
            .from(userProfiles)
            .where(eq(userProfiles.user_id, row.shift.carer_id))
            .limit(1)
        : Promise.resolve([]),
    ]);

    return {
      ...row,
      carer: carerRows[0] ?? null,
      parents: members
        .filter(
          m => PARENT_ROLES.has(m.role) && m.user_id !== row.shift.carer_id
        )
        .map(m => ({ user_id: m.user_id, locale: m.locale })),
      entries,
    };
  },

  async listStartTokens(userIds: string[]): Promise<StartTokenRow[]> {
    const out: StartTokenRow[] = [];
    for (const ids of chunk(userIds, 90)) {
      out.push(
        ...(await db
          .select()
          .from(liveActivityStartTokens)
          .where(inArray(liveActivityStartTokens.user_id, ids)))
      );
    }
    return out;
  },

  async deleteStartToken(token: string): Promise<void> {
    await db
      .delete(liveActivityStartTokens)
      .where(eq(liveActivityStartTokens.token, token));
  },

  listStarts(shiftId: string): Promise<StartRow[]> {
    return db
      .select()
      .from(liveActivityStarts)
      .where(eq(liveActivityStarts.shift_id, shiftId));
  },

  /** Claim the one start for (shift, user, device). False = someone already did. */
  async claimStart(row: {
    shift_id: string;
    user_id: string;
    device_id: string;
    audience: string;
    apns_env: ApnsEnv;
  }): Promise<boolean> {
    const inserted = await db
      .insert(liveActivityStarts)
      .values(row)
      .onConflictDoNothing()
      .returning({ shift_id: liveActivityStarts.shift_id });
    return inserted.length > 0;
  },

  /** Undo a claim whose push failed for a retryable reason, so the next sweep tries again. */
  async releaseStart(
    shiftId: string,
    userId: string,
    deviceId: string
  ): Promise<void> {
    await db
      .delete(liveActivityStarts)
      .where(
        and(
          eq(liveActivityStarts.shift_id, shiftId),
          eq(liveActivityStarts.user_id, userId),
          eq(liveActivityStarts.device_id, deviceId)
        )
      );
  },

  listUpdateTokens(shiftId: string): Promise<UpdateTokenRow[]> {
    return db
      .select()
      .from(liveActivityUpdateTokens)
      .where(eq(liveActivityUpdateTokens.shift_id, shiftId));
  },

  async deleteUpdateToken(shiftId: string, deviceId: string): Promise<void> {
    await db
      .delete(liveActivityUpdateTokens)
      .where(
        and(
          eq(liveActivityUpdateTokens.shift_id, shiftId),
          eq(liveActivityUpdateTokens.device_id, deviceId)
        )
      );
  },

  listStates(shiftId: string): Promise<ShiftStateRow[]> {
    return db
      .select()
      .from(liveActivityShiftStates)
      .where(eq(liveActivityShiftStates.shift_id, shiftId));
  },

  /** Insert or overwrite one (shift, env, audience) state. */
  async saveState(
    row: Omit<ShiftStateRow, 'created_at' | 'ended_at'> & {
      ended_at?: string | null;
    }
  ): Promise<void> {
    const values = { ...row, ended_at: row.ended_at ?? null };
    await db
      .insert(liveActivityShiftStates)
      .values(values)
      .onConflictDoUpdate({
        target: [
          liveActivityShiftStates.shift_id,
          liveActivityShiftStates.apns_env,
          liveActivityShiftStates.audience,
        ],
        set: values,
      });
  },

  /**
   * Shifts the sweep must look at: confirmed, carer-assigned shifts whose
   * window (start − 30 min … end + 30 min) contains `now`, plus every shift
   * with an activity not yet ended (cancelled, overrunning, deleted…).
   */
  async listCandidateShiftIds(now: Date): Promise<string[]> {
    const lead = new Date(now.getTime() + 30 * 60_000).toISOString();
    const tail = new Date(now.getTime() - 30 * 60_000).toISOString();
    const [inWindow, open] = await Promise.all([
      db
        .select({ id: shifts.id })
        .from(shifts)
        .where(
          and(
            eq(shifts.status, 'confirmed'),
            sql`${shifts.carer_id} IS NOT NULL`,
            sql`${shifts.starts_at} <= ${lead}`,
            sql`${shifts.ends_at} >= ${tail}`
          )
        ),
      db
        .selectDistinct({ id: liveActivityShiftStates.shift_id })
        .from(liveActivityShiftStates)
        .where(isNull(liveActivityShiftStates.ended_at)),
    ]);
    return [...new Set([...inWindow, ...open].map(r => r.id))];
  },
};

export type LiveActivityRepository = typeof liveActivityRepository;
