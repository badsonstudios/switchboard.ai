import { describe, expect, it } from 'vitest';
import { modeNow } from './mode-now';

const at = (over: Partial<Parameters<typeof modeNow>[0]> = {}) =>
  modeNow({ said: null, startedAt: 'full-auto', noModes: false, onCard: 'ask', ...over });

describe('the mode a session is in', () => {
  it('is what it said last, and else the one it was started at: a pick counts from its next start', () => {
    expect(at({ said: 'plan' })).toBe('plan');
    expect(at()).toBe('full-auto');
  });

  it('is the one on the card for an AI without modes, both ways (issue 2345)', () => {
    expect(at({ noModes: true })).toBe('ask');
    expect(at({ noModes: true, startedAt: 'ask', onCard: 'full-auto' })).toBe('full-auto');
    expect(at({ noModes: true, onCard: undefined })).toBe('full-auto');
  });

  it('is none for a session that is not running', () => {
    expect(at({ startedAt: null, noModes: true })).toBeNull();
  });
});
