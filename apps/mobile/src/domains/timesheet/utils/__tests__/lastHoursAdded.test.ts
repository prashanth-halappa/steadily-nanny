import { describe, expect, it } from 'bun:test';
import { lastHoursAddedAt } from '../lastHoursAdded';

const e = (created_at: string, status = 'submitted') => ({
  created_at,
  status,
});

describe('lastHoursAddedAt', () => {
  it('is the newest non-voided entry stamp, by instant not string', () => {
    expect(
      lastHoursAddedAt([
        e('2026-12-11T18:04:00.000Z'),
        e('2026-12-11T19:00:00+00:00', 'voided'),
        e('2026-12-10T09:00:00+00:00'),
      ])
    ).toBe('2026-12-11T18:04:00.000Z');
  });

  it('is null with nothing logged', () => {
    expect(lastHoursAddedAt([])).toBeNull();
    expect(lastHoursAddedAt([e('2026-12-11T18:04:00Z', 'voided')])).toBeNull();
  });
});
