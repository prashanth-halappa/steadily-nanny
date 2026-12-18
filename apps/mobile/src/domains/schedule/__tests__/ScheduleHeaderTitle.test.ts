/**
 * Direction C's Schedule header packs Today, ⋯, + and the gear beside the
 * title. On a parent's Agenda the title wrapped to "Schedul / e": it must stay
 * on one line and shrink to fit instead.
 */
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const src = readFileSync(
  join(__dirname, '../components/ScheduleShiftsScreen.tsx'),
  'utf8'
);

describe('Schedule header title', () => {
  it('is one line that shrinks to fit', () => {
    expect(src).toMatch(
      /<H1[^>]*numberOfLines=\{1\}[^>]*adjustsFontSizeToFit[^>]*>\s*\{heading\}\s*<\/H1>/s
    );
  });
});
