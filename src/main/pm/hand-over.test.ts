// The message a plain session's conversation makes for the PM (issue 2259).
import { describe, expect, it } from 'vitest';
import { JOB_TEXT_MAX } from '../../shared/pm';
import { estimateTokens, type ContextPackage, type SectionId } from '../sessions/context-package';
import type { SessionSummary } from '../sessions/queries';
import { HAND_OVER_MAX, handOver, handOverText, type HandOverDeps } from './hand-over';

const session = { id: 'live-1', name: 'Lighthouse', folder: 'C:/work/lighthouse', providerId: 'claude-code' } as SessionSummary;

function pkg(texts: Partial<Record<SectionId, string>>, over: Partial<ContextPackage> = {}): ContextPackage {
  const ids: SectionId[] = ['goal', 'instructions', 'plan', 'files', 'activity', 'state'];
  const sections = ids.map((id) => {
    const text = texts[id] ?? '';
    return { id, title: id === 'goal' ? 'Goal' : `Part ${id}`, text, tokens: estimateTokens(text), truncated: false };
  });
  return { session, coverage: 'whole', sections, tokens: sections.reduce((n, s) => n + s.tokens, 0), ...over };
}

const deps = (made: ContextPackage, over: Partial<HandOverDeps> = {}): HandOverDeps => ({
  queries: {
    resolve: () => ({ ok: true, value: made.session }),
    sessionContext: () => ({ ok: true, value: made }),
  },
  readable: (id) => id === 'claude-code',
  aiName: () => 'Codex',
  ...over,
});

describe('the briefing for the PM', () => {
  it('opens as new work from the user and asks for a job, then the goal, what was decided and the files', () => {
    const text = handOverText(pkg({ goal: 'Make the lamp blink', instructions: 'Only at night', files: 'lamp.ts (edited)' }));
    expect(text.startsWith('This is new work from me.')).toBe(true);
    expect(text.split('\n\n')[1]).toMatch(/^Start a job for it\./);
    expect(text).toContain('Lighthouse');
    const at = ['Make the lamp blink', 'Only at night', 'lamp.ts (edited)'].map((s) => text.indexOf(s));
    expect(at.every((n) => n > 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });

  it('names no session and no file that sending it would act on', () => {
    const text = handOverText(pkg({ goal: 'Ask @Reviewer about @src/lamp.ts' }));
    expect(text).not.toMatch(/(^|\s)@(Reviewer|src)/);
  });

  it('always fits the box of a PM that has not started, with room to type', () => {
    expect(HAND_OVER_MAX).toBeLessThan(JOB_TEXT_MAX);
    const files = Array.from({ length: 400 }, (_, i) => `- src/part-${i}.ts (edited)`).join('\n');
    const long = handOverText(pkg({ goal: 'Make the lamp blink', files, activity: 'chatter '.repeat(2_000) }));
    expect(long.length).toBeLessThanOrEqual(HAND_OVER_MAX);
    expect(long).toContain('Make the lamp blink');
    expect(long).toContain('src/part-0.ts');
    // the last turns word for word are what a PM needs least
    expect(long).not.toContain('chatter');

    const huge = handOverText(pkg({ goal: 'g'.repeat(30_000), files }));
    expect(huge.length).toBeLessThanOrEqual(HAND_OVER_MAX);
    expect(huge).toContain('gggg');
  });
});

describe('when there is no briefing', () => {
  it('one is made from a conversation that has something in it', () => {
    expect(handOver(deps(pkg({ goal: 'x' })), 'live-1')).toMatchObject({ ok: true });
  });

  it('an empty session, an unreadable one, another AI and a session that is gone each say which', () => {
    expect(handOver(deps(pkg({})), 'live-1')).toEqual({ ok: false, reason: 'empty' });
    expect(handOver(deps(pkg({ goal: 'x' }, { coverage: 'unreadable' })), 'live-1')).toEqual({ ok: false, reason: 'unreadable' });
    const other = pkg({ goal: 'x' }, { session: { ...session, providerId: 'codex-acp' } });
    expect(handOver(deps(other), 'live-1')).toEqual({ ok: false, reason: 'other-ai', ai: 'Codex' });
    const queries = { resolve: () => ({ ok: false as const, reason: 'no such session' }), sessionContext: () => ({ ok: false as const, reason: '' }) };
    expect(handOver(deps(pkg({ goal: 'x' }), { queries }), 'live-1')).toEqual({ ok: false, reason: 'gone' });
  });
});
