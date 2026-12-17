import { describe, expect, it } from 'bun:test';
import { greetingKey } from '../greeting';

describe('greetingKey', () => {
  it('reads the hour in the household zone, not the device zone', () => {
    // 07:30 UTC is 07:30 in London (GMT) but 18:30 in Sydney (AEDT).
    const at = Date.parse('2026-12-17T07:30:00.000Z');
    expect(greetingKey('Europe/London', at)).toBe('greeting.morning');
    expect(greetingKey('Australia/Sydney', at)).toBe('greeting.evening');
  });

  it('splits the day at 12:00 and 18:00', () => {
    expect(greetingKey('UTC', Date.parse('2026-12-17T11:59:00Z'))).toBe(
      'greeting.morning'
    );
    expect(greetingKey('UTC', Date.parse('2026-12-17T12:00:00Z'))).toBe(
      'greeting.afternoon'
    );
    expect(greetingKey('UTC', Date.parse('2026-12-17T18:00:00Z'))).toBe(
      'greeting.evening'
    );
    expect(greetingKey('UTC', Date.parse('2026-12-17T03:00:00Z'))).toBe(
      'greeting.evening'
    );
  });
});
