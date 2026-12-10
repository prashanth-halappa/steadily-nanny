/**
 * Shift Live Activities (docs/13-LIVE-ACTIVITIES.md): APNs tokens and the
 * per-shift delivery state the server needs to start, update and end them.
 *
 * `shift_id` columns deliberately carry NO foreign key: a shift can be hard
 * deleted (pattern reconcile) while its activity is on someone's lock screen,
 * and the state row is what lets the sweep still end it.
 *
 * @module db/schema/liveActivity
 */
import { index, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { user } from './auth';
import { NOW } from './columns';

/** A device's push-to-start token (one per user+device). */
export const liveActivityStartTokens = sqliteTable(
  'live_activity_start_tokens',
  {
    user_id: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    device_id: text().notNull(),
    token: text().notNull(),
    apns_env: text().notNull(),
    ios_version: text().notNull(),
    created_at: text().default(NOW).notNull(),
    updated_at: text().default(NOW).notNull(),
  },
  t => [
    primaryKey({
      name: 'live_activity_start_tokens_pkey',
      columns: [t.user_id, t.device_id],
    }),
    index('live_activity_start_tokens_token_idx').on(t.token),
  ]
);

/** An update token for one running activity (iOS 17.2–17.x path). */
export const liveActivityUpdateTokens = sqliteTable(
  'live_activity_update_tokens',
  {
    shift_id: text().notNull(),
    device_id: text().notNull(),
    user_id: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    token: text().notNull(),
    apns_env: text().notNull(),
    created_at: text().default(NOW).notNull(),
    updated_at: text().default(NOW).notNull(),
  },
  t => [
    primaryKey({
      name: 'live_activity_update_tokens_pkey',
      columns: [t.shift_id, t.device_id],
    }),
  ]
);

/**
 * Delivery state per (shift, APNs env, audience). `audience` is
 * `<viewer>:<locale>` — everyone in one audience sees identical props, so one
 * broadcast channel serves them all. `last_props` is the JSON last sent, so an
 * activity can still be ended after its shift row is gone.
 */
export const liveActivityShiftStates = sqliteTable(
  'live_activity_shift_states',
  {
    shift_id: text().notNull(),
    apns_env: text().notNull(),
    audience: text().notNull(),
    channel_id: text(),
    last_phase: text().notNull(),
    last_props: text().notNull(),
    last_sent_at: text().notNull(),
    ended_at: text(),
    created_at: text().default(NOW).notNull(),
  },
  t => [
    primaryKey({
      name: 'live_activity_shift_states_pkey',
      columns: [t.shift_id, t.apns_env, t.audience],
    }),
    index('live_activity_shift_states_ended_idx').on(t.ended_at),
  ]
);

/** Start ledger: one push-to-start per (shift, user, device), ever. */
export const liveActivityStarts = sqliteTable(
  'live_activity_starts',
  {
    shift_id: text().notNull(),
    user_id: text().notNull(),
    device_id: text().notNull(),
    audience: text().notNull(),
    apns_env: text().notNull(),
    started_at: text().default(NOW).notNull(),
  },
  t => [
    primaryKey({
      name: 'live_activity_starts_pkey',
      columns: [t.shift_id, t.user_id, t.device_id],
    }),
  ]
);
