// #1752: the words for background work — the status word's tooltip and the
// background note's lines. Built from the CLI's descriptions; no AI call.
import { describe, expect, it } from 'vitest';
import { backgroundElapsed, backgroundNoteLines, backgroundTooltip } from './background-view';

// keys and values, so the rules are what is asserted, not the English
const t = (key: string, vars?: Record<string, string | number>): string =>
  vars ? `${key}(${Object.entries(vars).map(([k, v]) => `${k}=${v}`).join(',')})` : key;
const task = (id: string, startedAt = 0) => ({ id, kind: 'local_bash', description: `what ${id}`, startedAt });

describe('backgroundElapsed', () => {
  it('is coarse: under a minute, minutes, then hours and minutes', () => {
    expect(backgroundElapsed(t, 0, 59_000)).toBe('backgroundNote.underAMinute');
    expect(backgroundElapsed(t, 0, 12 * 60_000 + 5_000)).toBe('backgroundNote.minutes(count=12)');
    expect(backgroundElapsed(t, 0, 65 * 60_000)).toBe('backgroundNote.hours(hours=1,minutes=5)');
    // a clock that runs backwards is not a negative duration
    expect(backgroundElapsed(t, 10_000, 0)).toBe('backgroundNote.underAMinute');
  });
});

describe('backgroundTooltip', () => {
  it('says what it is waiting on, one line per task, then +N more', () => {
    expect(backgroundTooltip(t, [])).toBeUndefined();
    expect(backgroundTooltip(t, [task('a')])).toBe('backgroundNote.waitingOn(what=what a)');
    expect(backgroundTooltip(t, ['a', 'b', 'c', 'd', 'e'].map((id) => task(id)))).toBe(
      [
        'backgroundNote.waitingOn(what=what a)',
        'backgroundNote.waitingOn(what=what b)',
        'backgroundNote.waitingOn(what=what c)',
        'backgroundNote.more(count=2)',
      ].join('\n')
    );
  });
});

describe('backgroundNoteLines', () => {
  it('names each task and how long it has run, at most three, and counts the rest', () => {
    const now = 20 * 60_000;
    const { lines, more } = backgroundNoteLines(t, [task('a', 0), task('b', now - 30_000), task('c'), task('d')], now);
    expect(lines).toEqual([
      { id: 'a', what: 'what a', elapsed: 'backgroundNote.minutes(count=20)' },
      { id: 'b', what: 'what b', elapsed: 'backgroundNote.underAMinute' },
      { id: 'c', what: 'what c', elapsed: 'backgroundNote.minutes(count=20)' },
    ]);
    expect(more).toBe(1);
    expect(backgroundNoteLines(t, [], now)).toEqual({ lines: [], more: 0 });
  });
});
