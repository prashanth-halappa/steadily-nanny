/**
 * @module domains/today/utils/greeting
 *
 * Direction C's Today H1 ("Good morning, Sam"). The hour is read in the
 * HOUSEHOLD zone (GOLDEN-FIXES #21), never the device's. Before 05:00 is
 * still evening — nobody is greeted "good morning" at 3am.
 */
import { utcIsoToWallClockHHMM } from '@/src/lib/wallClock';

export type GreetingKey =
  | 'greeting.morning'
  | 'greeting.afternoon'
  | 'greeting.evening';

export function greetingKey(timeZone: string, nowMs: number): GreetingKey {
  const hour = Number(
    utcIsoToWallClockHHMM(new Date(nowMs).toISOString(), timeZone).slice(0, 2)
  );
  if (hour >= 5 && hour < 12) return 'greeting.morning';
  if (hour >= 12 && hour < 18) return 'greeting.afternoon';
  return 'greeting.evening';
}
