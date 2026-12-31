import { describe, expect, it } from 'vitest';
import { REFUSED_REASON_MAX, REFUSED_TEXT_MAX } from '../../../shared/started-sessions';
import { bothNos } from './acp-nos';

describe('two questions that both got a no (issue 2344)', () => {
  const no = (what: string, over: object = {}) => ({ by: 'user' as const, what, ...over });

  it('one stays as it is, and none is nothing', () => {
    const one = no('"git push"', { reason: 'not today' });
    expect(bothNos([one])).toBe(one);
    expect(bothNos([])).toBeUndefined();
  });

  it('both are named, and the user said it when one of them was theirs', () => {
    expect(bothNos([{ by: 'nobody', what: '"git push"' }, no('"npm test"', { reason: 'later' })])).toEqual({
      by: 'user',
      what: '"git push" and "npm test"',
      reason: 'later',
    });
    expect(bothNos([no('"a"', { by: 'nobody' }), no('"b"', { by: 'nobody' })])).toEqual({ by: 'nobody', what: '"a" and "b"' });
    // the same thing asked twice is one thing
    expect(bothNos([no('"a"'), no('"a"')])?.what).toBe('"a"');
  });

  it('long ones each keep their beginning, and it still fits where it is kept', () => {
    const r = bothNos([
      no(`"first ${'x'.repeat(400)}"`, { reason: `why ${'y'.repeat(490)}` }),
      no(`"second ${'x'.repeat(400)}"`, { reason: 'because' }),
    ])!;
    expect(r.what.length).toBeLessThanOrEqual(REFUSED_TEXT_MAX);
    expect(r.what).toMatch(/^"first x+…" and "second x+…"$/);
    expect(r.reason!.length).toBeLessThanOrEqual(REFUSED_REASON_MAX);
    expect(r.reason).toContain('because');
  });

  it('of many, three are named and the rest is counted', () => {
    expect(bothNos(['a', 'b', 'c', 'd', 'e'].map((w) => no(w)))?.what).toBe('a and b and c and 2 more');
  });
});
