// Which AIs a PM can run on (issue 2345): by what an AI can do, never by its name.
import { describe, expect, it } from 'vitest';
import { noPmWords, pmAiLacks, whyNoPm, type PmAiFacts, type PmAiNo } from './pm-ai';

const ai = (over: Partial<PmAiFacts> = {}): PmAiFacts => ({
  registered: true,
  detection: { installed: true, login: 'logged-in' },
  ...over,
});

describe('why an AI cannot be a PM', () => {
  it.each([
    ['nothing speaks against it', ai(), undefined],
    ['not in the list at all', undefined, 'not-set-up'],
    ['not set up here', ai({ registered: false }), 'not-set-up'],
    ['not installed', ai({ detection: { installed: false, login: 'unknown' } }), 'not-installed'],
    ['signed out', ai({ detection: { installed: true, login: 'logged-out' } }), 'signed-out'],
    ['cannot open a conversation again', ai({ noReopen: true }), 'no-reopen'],
    // signing in would not help, so it is not what is said
    ['that, and signed out', ai({ noReopen: true, detection: { installed: true, login: 'logged-out' } }), 'no-reopen'],
  ] as const)('%s', (_what, item, want) => {
    expect(whyNoPm(item)).toBe(want);
  });

  it('not knowing is no refusal: never looked at, or added by hand', () => {
    expect(whyNoPm({ registered: true })).toBeUndefined();
    expect(whyNoPm(ai({ detection: { installed: 'unknown', login: 'unknown' } }))).toBeUndefined();
  });

  it('having no modes the app knows is said, and is no reason against it', () => {
    expect(whyNoPm(ai({ pmLimits: undefined }))).toBeUndefined();
    expect(pmAiLacks(ai())).toEqual(['no-limits', 'no-remote-control', 'no-week']);
    expect(pmAiLacks(ai({ pmLimits: true, weekLimit: true }))).toEqual(['no-remote-control']);
    expect(pmAiLacks(ai({ pmLimits: true, weekLimit: true, remoteControl: true }))).toEqual([]);
    expect(pmAiLacks(undefined)).toEqual([]);
  });

  it('every reason names the AI', () => {
    const all: Record<PmAiNo, true> = { 'not-set-up': true, 'not-installed': true, 'signed-out': true, 'no-reopen': true };
    for (const no of Object.keys(all) as PmAiNo[]) expect(noPmWords(no, 'My Own')).toContain('My Own');
    expect(noPmWords('signed-out', 'Codex')).toBe('Sign in to Codex first.');
  });
});
