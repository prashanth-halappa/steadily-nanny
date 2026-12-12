import { describe, expect, it } from 'bun:test';
import type { Shift } from '@steadily-nanny/shared-types/schemas/shift.schema';
import type { TimeEntry } from '@steadily-nanny/shared-types/schemas/timesheet.schema';
import {
  findUncoveredShiftById,
  shiftsOnEmptyDays,
  unloggedShifts,
} from '../unloggedShifts';

const NOW = Date.parse('2026-08-05T20:00:00.000Z');

function shift(id: string, day: string, from: string, to: string, o = {}) {
  return {
    id,
    carer_id: 'c1',
    status: 'confirmed',
    local_date: day,
    starts_at: `${day}T${from}:00.000Z`,
    ends_at: `${day}T${to}:00.000Z`,
    ...o,
  } as Shift;
}
function entry(day: string, from: string, to: string | null, o = {}) {
  return {
    id: `e-${day}-${from}`,
    carer_id: 'c1',
    status: 'submitted',
    local_date: day,
    clock_in_at: `${day}T${from}:00.000Z`,
    clock_out_at: to ? `${day}T${to}:00.000Z` : null,
    ...o,
  } as TimeEntry;
}

const MON = shift('mon', '2026-08-03', '08:00', '16:00');

describe('unloggedShifts', () => {
  it('returns an ended scheduled shift of hers with no entry', () => {
    expect(unloggedShifts([MON], [], 'c1', NOW)).toEqual([MON]);
  });
  it('excludes a shift that has not ended at nowMs', () => {
    const live = shift('live', '2026-08-05', '18:00', '22:00');
    expect(unloggedShifts([live], [], 'c1', NOW)).toEqual([]);
  });
  it('excludes non-scheduled statuses (cancelled, declined)', () => {
    const s = [
      shift('a', '2026-08-03', '08:00', '16:00', { status: 'cancelled' }),
      shift('b', '2026-08-04', '08:00', '16:00', { status: 'declined' }),
    ];
    expect(unloggedShifts(s, [], 'c1', NOW)).toEqual([]);
  });
  it("excludes another carer's shift", () => {
    const s = shift('x', '2026-08-03', '08:00', '16:00', { carer_id: 'c2' });
    expect(unloggedShifts([s], [], 'c1', NOW)).toEqual([]);
  });
  it('treats a voided entry as not covering', () => {
    const e = entry('2026-08-03', '08:00', '16:00', { status: 'voided' });
    expect(unloggedShifts([MON], [e], 'c1', NOW)).toEqual([MON]);
  });
  it("ignores another carer's entry", () => {
    const e = entry('2026-08-03', '08:00', '16:00', { carer_id: 'c2' });
    expect(unloggedShifts([MON], [e], 'c1', NOW)).toEqual([MON]);
  });
  it('treats a running entry as covering up to nowMs', () => {
    const s = shift('s', '2026-08-05', '08:00', '12:00');
    const running = entry('2026-08-05', '09:00', null);
    expect(unloggedShifts([s], [running], 'c1', NOW)).toEqual([]);
  });
  it('a null clock_in never covers', () => {
    const e = entry('2026-08-03', '08:00', '16:00', { clock_in_at: null });
    expect(unloggedShifts([MON], [e], 'c1', NOW)).toEqual([MON]);
  });
  it('per-shift: a later entry does not cover an earlier shift the same day', () => {
    const am = shift('am', '2026-08-03', '08:00', '12:00');
    const pm = shift('pm', '2026-08-03', '14:00', '18:00');
    const e = entry('2026-08-03', '14:00', '18:00');
    expect(unloggedShifts([am, pm], [e], 'c1', NOW)).toEqual([am]);
  });
  it('sorts by starts_at', () => {
    const b = shift('b', '2026-08-04', '08:00', '16:00');
    expect(unloggedShifts([b, MON], [], 'c1', NOW).map(s => s.id)).toEqual([
      'mon',
      'b',
    ]);
  });
  it('statuses default excludes pending; a wider set includes it', () => {
    const p = shift('p', '2026-08-03', '08:00', '16:00', { status: 'pending' });
    expect(unloggedShifts([p], [], 'c1', NOW)).toEqual([]);
    expect(
      unloggedShifts([p], [], 'c1', NOW, ['pending', 'confirmed', 'completed'])
    ).toEqual([p]);
  });
});

describe('shiftsOnEmptyDays', () => {
  it('drops a shift whose day has any live entry, even non-overlapping', () => {
    const am = shift('am', '2026-08-03', '08:00', '12:00');
    const e = entry('2026-08-03', '14:00', '18:00');
    expect(shiftsOnEmptyDays([am], [e], 'c1', NOW)).toEqual([]);
  });
  it('keeps a shift whose day has only a voided entry', () => {
    const e = entry('2026-08-03', '08:00', '16:00', { status: 'voided' });
    expect(shiftsOnEmptyDays([MON], [e], 'c1', NOW)).toEqual([MON]);
  });
  it('keeps shifts on other days', () => {
    const e = entry('2026-08-04', '08:00', '16:00');
    expect(shiftsOnEmptyDays([MON], [e], 'c1', NOW)).toEqual([MON]);
  });
  it('honours the statuses argument', () => {
    const p = shift('p', '2026-08-03', '08:00', '16:00', { status: 'pending' });
    expect(shiftsOnEmptyDays([p], [], 'c1', NOW)).toEqual([]);
    expect(shiftsOnEmptyDays([p], [], 'c1', NOW, ['pending'])).toEqual([p]);
  });
});

describe('findUncoveredShiftById', () => {
  const future = shift('f', '2026-08-05', '18:00', '22:00');
  it('finds a not-yet-ended uncovered shift (no ended test)', () => {
    expect(findUncoveredShiftById([future], [], 'c1', 'f')).toEqual(future);
  });
  it('returns null when covered', () => {
    const e = entry('2026-08-05', '18:00', '22:00');
    expect(findUncoveredShiftById([future], [e], 'c1', 'f')).toBeNull();
  });
  it('returns null when not hers or unknown id', () => {
    expect(findUncoveredShiftById([future], [], 'c2', 'f')).toBeNull();
    expect(findUncoveredShiftById([future], [], 'c1', 'zzz')).toBeNull();
  });
  it('respects statuses', () => {
    const p = shift('p', '2026-08-03', '08:00', '16:00', { status: 'pending' });
    expect(findUncoveredShiftById([p], [], 'c1', 'p')).toBeNull();
    expect(findUncoveredShiftById([p], [], 'c1', 'p', ['pending'])).toEqual(p);
  });
});
