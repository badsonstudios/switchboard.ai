// The message a plain session's conversation makes for the PM (issue 2259).
import { describe, expect, it } from 'vitest';
import { JOB_TEXT_MAX } from '../../shared/pm';
import { buildContextPackage, estimateTokens, type ContextPackage, type SectionId } from '../sessions/context-package';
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

/** A real package of a talk: what the user typed, in order. */
const talk = (asked: string[], over: { files?: number; reply?: string; cut?: boolean } = {}): ContextPackage =>
  buildContextPackage({
    session,
    cut: over.cut ?? false,
    entries: [
      ...asked.map((content) => ({ type: 'user', message: { role: 'user', content } })),
      ...Array.from({ length: over.files ?? 0 }, (_, i) => ({
        type: 'assistant',
        message: { role: 'assistant', content: [{ type: 'tool_use', id: `t${i}`, name: 'Edit', input: { file_path: `src/${'deep/'.repeat(12)}part-${i}.ts` } }] },
      })),
      ...(over.reply ? [{ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: over.reply }] } }] : []),
    ],
  });
const part = (text: string, title: string): string => text.split(`## ${title}\n`)[1]?.split('\n## ')[0] ?? '';
const covers = (text: string): string => text.split('\n').find((l) => l.startsWith('- **Covers:**')) ?? '';
const many = (n: number, long = ''): string[] => ['Begin', ...Array.from({ length: n }, (_, i) => `Decision ${i + 1}.${long}`)];

describe('the briefing for the PM', () => {
  it('opens as new work from the user and asks for a job; one message is the goal, and the job', () => {
    const text = handOverText(talk(['Make the lamp blink'], { files: 1 }));
    expect(text.startsWith('This is new work from me.')).toBe(true);
    expect(text.split('\n\n')[1]).toMatch(/^Start a job for it\. The job is what stands under "Goal"/);
    expect(text).toContain('Lighthouse');
    expect(part(text, 'Goal')).toContain('Make the lamp blink');
    expect(text).toContain('part-0.ts');
    expect(covers(text)).toBe('- **Covers:** the whole conversation');
  });

  it('the job is what was asked for last, not how the talk began', () => {
    const text = handOverText(talk(['Fix the login page', 'Good, that is done. Now build a report screen']));
    const opening = text.split('\n\n')[1];
    expect(opening).toContain('The job is what I asked for last and what is not done yet: read "What I asked for last"');
    expect(opening).toContain('"How it began" is only the first thing I typed there, and it may be done long ago');
    expect(opening).not.toContain('Goal');
    expect(text).not.toContain('## Goal');
    expect(part(text, 'What I asked for last').trim()).toBe('- Good, that is done. Now build a report screen');
    expect(part(text, 'How it began').trim()).toBe('Fix the login page');
    // and it comes first
    expect(text.indexOf('## What I asked for last')).toBeLessThan(text.indexOf('## How it began'));
  });

  it('has the last three messages there, longer than the others, because the very last can be a yes', () => {
    const report = `Build a report screen. ${'With a row for each lamp. '.repeat(50)}END`;
    const text = handOverText(talk(['Fix the login page', 'Only at night', report, 'With totals', 'Yes, do it']));
    expect(part(text, 'What I asked for last').trim()).toBe(`- ${report}\n- With totals\n- Yes, do it`);
    expect(part(text, 'What I asked for in between').trim()).toBe('- Only at night');
  });

  it('names no session and no file that sending it would act on', () => {
    const text = handOverText(talk(['Ask @Reviewer about @src/lamp.ts', 'and @Tester']));
    expect(text).not.toMatch(/(^|\s)@(Reviewer|src|Tester)/);
  });

  it('has the line ends of a message box, so that it can be found there again', () => {
    expect(handOverText(talk(['one\r\ntwo', 'three\r\nfour']))).not.toContain('\r');
  });
});

describe('a long talk', () => {
  it('has every decision while there is room, more than a Doc Writer gets, and then covers all of it', () => {
    const text = handOverText(talk(many(12)));
    for (let i = 1; i <= 12; i++) expect(text).toContain(`Decision ${i}.`);
    expect(covers(text)).toBe('- **Covers:** the whole conversation');
  });

  it('out of room: the recent activity goes before any decision, and the text says so', () => {
    const text = handOverText(talk(many(16, ' why'.repeat(140)), { reply: 'chatter '.repeat(700) }));
    expect(text.length).toBeLessThanOrEqual(HAND_OVER_MAX);
    for (let i = 1; i <= 16; i++) expect(text).toContain(`Decision ${i}.`);
    expect(text).not.toContain('## Recent activity');
    expect(covers(text)).toBe('- **Covers:** the conversation, but not all of it. Left out here: the recent activity');
  });

  it('then the oldest decisions, counted; the newest stay, and so do the files', () => {
    const text = handOverText(talk(many(60, ' why'.repeat(140)), { files: 5 }));
    expect(text.length).toBeLessThanOrEqual(HAND_OVER_MAX);
    // what there is room for is used
    expect(text.length).toBeGreaterThan(HAND_OVER_MAX - 700);
    const there = Array.from({ length: 60 }, (_, i) => i + 1).filter((i) => text.includes(`Decision ${i}.`));
    expect(there.at(-1)).toBe(60);
    expect(there).toEqual(Array.from({ length: there.length }, (_, i) => 61 - there.length + i));
    expect(covers(text)).toContain(`Left out here: ${60 - there.length} earlier instructions, the recent activity`);
    expect(text).not.toContain('the whole conversation');
    for (let i = 0; i < 5; i++) expect(text).toContain(`part-${i}.ts`);
  });

  it('always fits the box of a PM that has not started, whatever is long', () => {
    expect(HAND_OVER_MAX).toBeLessThan(JOB_TEXT_MAX);
    const cases = [
      talk(['g'.repeat(30_000)]),
      talk(many(40, ' x'.repeat(3_000)), { files: 60, reply: 'r'.repeat(9_000) }),
      talk(many(40, ' @a'.repeat(3_000)), { files: 60, reply: '@b '.repeat(9_000) }),
      talk(many(2_000), { files: 60 }),
    ];
    for (const c of cases) expect(handOverText(c).length).toBeLessThanOrEqual(HAND_OVER_MAX);
    // the newest is there in all of them, and a shortened list of files is owned up to
    const crowded = handOverText(cases[1]);
    expect(crowded).toContain('Decision 40.');
    expect(crowded).toContain('part of the list of files');
  });

  it('a read that did not reach the beginning says that too', () => {
    const text = handOverText(talk(many(60, ' why'.repeat(140)), { cut: true }));
    expect(covers(text)).toMatch(/older history not included here\. Left out here: \d+ earlier instructions/);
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
