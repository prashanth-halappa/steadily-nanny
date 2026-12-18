/**
 * The gap row's two actions sit in a card that is only ~200pt wide beside the
 * time gutter; side by side, "I'm covering this" was clipped. They must wrap
 * onto separate lines instead.
 */
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const src = readFileSync(
  join(__dirname, '../components/AgendaView.tsx'),
  'utf8'
);

describe('gap row actions', () => {
  it('wrap rather than clip in a narrow card', () => {
    const block = src.slice(src.indexOf('schedule-uncovered-ask-${key}') - 400);
    expect(block).toMatch(/flex-row flex-wrap gap-2/);
    // a real flex-basis (not just a min width) is what makes Yoga wrap the second action
    expect(block.match(/flexGrow: 1, flexBasis: 128/g)?.length).toBe(2);
  });
});
