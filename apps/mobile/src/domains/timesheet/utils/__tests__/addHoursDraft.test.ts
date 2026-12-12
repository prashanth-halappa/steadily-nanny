import { describe, expect, it } from 'bun:test';
import { defaultAddHoursDraft } from '../addHoursDraft';

const WEEK = [
  '2026-08-03',
  '2026-08-04',
  '2026-08-05',
  '2026-08-06',
  '2026-08-07',
  '2026-08-08',
  '2026-08-09',
];

describe('defaultAddHoursDraft', () => {
  it('null for a wholly future week', () => {
    expect(defaultAddHoursDraft(WEEK, '2026-07-30', '10:00')).toBeNull();
  });
  it('today 09-17 after 17:00', () => {
    expect(defaultAddHoursDraft(WEEK, '2026-08-05', '17:30')).toEqual({
      date: '2026-08-05',
      start: '09:00',
      end: '17:00',
    });
  });
  it('latest past day in week before 17:00', () => {
    expect(defaultAddHoursDraft(WEEK, '2026-08-05', '10:00')).toEqual({
      date: '2026-08-04',
      start: '09:00',
      end: '17:00',
    });
  });
  it('past week -> its last day', () => {
    expect(defaultAddHoursDraft(WEEK, '2026-08-12', '10:00')).toEqual({
      date: '2026-08-09',
      start: '09:00',
      end: '17:00',
    });
  });
  it('first day before 17:00 -> today ending at floor15(now)', () => {
    expect(defaultAddHoursDraft(WEEK, '2026-08-03', '13:40')).toEqual({
      date: '2026-08-03',
      start: '09:00',
      end: '13:30',
    });
  });
  it('first day, now before 09:15 -> 15 min window ending at floor15(now)', () => {
    expect(defaultAddHoursDraft(WEEK, '2026-08-03', '09:10')).toEqual({
      date: '2026-08-03',
      start: '08:45',
      end: '09:00',
    });
  });
  it('never returns an end later than now on today', () => {
    for (const now of ['00:05', '08:59', '09:15', '12:07', '16:59']) {
      const d = defaultAddHoursDraft(WEEK, '2026-08-03', now);
      expect(d && d.end <= now).toBe(true);
    }
  });
});
