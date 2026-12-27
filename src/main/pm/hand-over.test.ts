// The message a plain session's conversation makes for the PM (issue 2259).
import fs from 'fs';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanupTempDirs, tempDir } from '../../test-temp-dirs';
import { wrapInjectedContext } from '../../shared/injected-context';
import { JOB_TEXT_MAX } from '../../shared/pm';
import { formatSiblingPrompt } from '../../shared/sibling-message';
import { buildContextOffer } from '../sessions/context-drop';
import { buildContextPackage, estimateTokens, type ContextPackage, type SectionId } from '../sessions/context-package';
import { HISTORY_MAX_LINES } from '../feed/history';
import { PACKAGE_TAIL_BYTES, SessionQueries, type SessionSummary } from '../sessions/queries';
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

describe('only the user’s own words are what they asked for', () => {
  const INTERRUPT = '[Request interrupted by user]';
  const LAST = 'What I asked for last';
  const OTHERS = 'What other sessions sent there (background, not from me)';
  const context = (size: number): string =>
    wrapInjectedContext({ body: 'their report line\n'.repeat(size), name: 'Harbour', sessionId: 'live-9', ref: '0a1b2c3d' });
  const theirs: ContextPackage = {
    ...talk(['Paint the boat', 'Paint it green'], { reply: 'Two coats.\n\n\nDone.' }),
    session: { ...session, id: 'live-9', name: 'Harbour' },
  };

  it('a message of another session is background with its sender’s name, not the job', () => {
    const report = (n: number) => formatSiblingPrompt({ id: 'live-9', name: 'Harbour' }, `Review ${n} is in`, 'report', `aa${n}`);
    const text = handOverText(talk(['Fix the login page', 'Now build a report screen', report(1), report(2), report(3)]));
    expect(part(text, LAST).trim()).toBe('- Now build a report screen');
    expect(part(text, 'How it began').trim()).toBe('Fix the login page');
    expect(part(text, OTHERS).trim().split('\n')).toEqual([1, 2, 3].map((n) => `- From "Harbour" (session): Review ${n} is in`));
    // sent on by the user with words of their own behind it: those are theirs
    const mixed = handOverText(talk(['Fix the login page', `${formatSiblingPrompt({ id: 'live-9', name: 'Harbour' }, 'Use blue', 'user', 'bb1')}\n\nDo what it says`]));
    expect(part(mixed, LAST).trim()).toBe('- Do what it says');
    expect(part(mixed, OTHERS)).toContain('Use blue');
  });

  it('attached work of another session does not take the place of the user’s sentence, however long it is', () => {
    for (const size of [100, 2_000]) {
      const text = handOverText(talk(['Fix the login page', `${context(size)}\n\nBuild a report screen like that one`]));
      expect(part(text, LAST).trim(), String(size)).toBe('- Build a report screen like that one');
    }
    const first = handOverText(talk([`${context(2_000)}\n\nBuild a report screen like that one`]));
    expect(part(first, 'Goal').trim()).toBe('Build a report screen like that one');
  });

  it('nor does a context that was dropped on the session, whole or a part of it', () => {
    for (const option of buildContextOffer(theirs).options) {
      const text = handOverText(talk(['Fix the login page', `${option.text}\n\nPaint ours like that`]));
      expect(part(text, LAST).trim(), option.id).toBe('- Paint ours like that');
      // nothing typed behind it: none of it is the user's
      expect(handOver(deps(talk([option.text])), 'live-1'), option.id).toEqual({ ok: false, reason: 'notTyped' });
    }
  });

  it('Stop takes no place in it', () => {
    const text = handOverText(talk(['Fix the login page', 'Now build a report screen', INTERRUPT, INTERRUPT, '[Request interrupted by user for tool use]']));
    expect(part(text, LAST).trim()).toBe('- Now build a report screen');
    const first = handOverText(talk([INTERRUPT, 'Fix the login page', 'Now build a report screen']));
    expect(part(first, 'How it began').trim()).toBe('Fix the login page');
  });

  it('a command is asked for with its words, and one without any asks for nothing', () => {
    const command = (name: string, args = ''): string => `<command-name>${name}</command-name><command-args>${args}</command-args>`;
    const text = handOverText(talk(['Fix the login page', command('/plan', 'a report screen'), command('/clear')]));
    expect(part(text, LAST).trim()).toBe('- /plan a report screen');
  });

  it('with nothing typed there is no briefing', () => {
    const sent = formatSiblingPrompt({ id: 'live-9', name: 'Harbour' }, 'Build a report screen', 'report', 'cc1');
    for (const asked of [[sent], [sent, INTERRUPT], [context(3)]])
      expect(handOver(deps(talk(asked, { reply: 'On it.' })), 'live-1')).toEqual({ ok: false, reason: 'notTyped' });
  });

  it('out of room, the messages go before any of the user’s own words, and that is said', () => {
    const sent = Array.from({ length: 8 }, (_, i) => formatSiblingPrompt({ id: 'live-9', name: 'Harbour' }, `News ${i}`, 'report', `dd${i}`));
    const roomy = handOverText(talk(['Begin', 'Go on', ...sent]));
    expect(part(roomy, OTHERS)).not.toContain('News 1');
    expect(part(roomy, OTHERS)).toContain('News 2');
    expect(covers(roomy)).toContain('Left out here: 2 messages of other sessions');
    const full = handOverText(talk([...many(30, ' why'.repeat(140)), ...sent]));
    expect(full).not.toContain(`## ${OTHERS}`);
    expect(covers(full)).toContain('8 messages of other sessions, the recent activity');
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

// Real files through the real reader: it reads the end of a long one, and its first 128 KB.
describe('one prompt, then hours of work', () => {
  const line = (type: 'user' | 'assistant', content: unknown): string => JSON.stringify({ type, message: { role: type, content } });
  const typed = (text: string): string => line('user', text);
  const work = (size: number): string => line('assistant', [{ type: 'text', text: 'w'.repeat(size) }]);
  /** past the bytes that are read, and past the lines of a file that is small */
  const long: [string, string[]][] = [
    ['bytes', Array.from({ length: Math.ceil(PACKAGE_TAIL_BYTES / 4_000) + 20 }, () => work(4_000))],
    ['lines', Array.from({ length: HISTORY_MAX_LINES + 50 }, () => work(5))],
  ];
  const handed = (lines: string[]) => {
    const file = path.join(tempDir('sb-handover-'), 'talk.jsonl');
    fs.writeFileSync(file, lines.join('\n') + '\n');
    const git = { diff: () => Promise.reject(new Error('not asked for')) } as never;
    const queries = new SessionQueries({ list: () => [session], transcriptFor: () => file, git });
    return { got: handOver({ ...deps(pkg({})), queries }, 'live-1'), size: fs.statSync(file).size };
  };
  const textOf = (lines: string[]): string => {
    const { got } = handed(lines);
    if (!got.ok) throw new Error(`refused: ${got.reason}`);
    return got.text;
  };
  afterEach(() => cleanupTempDirs());

  it.each(long)('is handed over with that prompt as the job (%s)', (_what, after) => {
    const text = textOf([typed('Build a report screen'), ...after]);
    expect(part(text, 'What I asked for last').trim()).toBe('- Build a report screen');
    expect(text.split('Build a report screen')).toHaveLength(2);
    expect(text).not.toContain('How it began');
    expect(covers(text)).toContain('Left out here: anything I asked for between the beginning');
  });

  it('the second file is small: it is its lines that are too many', () => {
    expect(handed([typed('Build a report screen'), ...long[1][1]]).size).toBeLessThan(PACKAGE_TAIL_BYTES / 2);
  });

  it.each(long)('of several prompts at the beginning the newest is the job, not the first (%s)', (_what, after) => {
    const text = textOf([typed('Fix the login page'), work(50), typed('Only at night'), typed('Good. Now build a report screen'), ...after]);
    expect(part(text, 'What I asked for last').trim()).toBe('- Only at night\n- Good. Now build a report screen');
    expect(part(text, 'How it began').trim()).toBe('Fix the login page');
    expect(covers(text)).toContain('anything I asked for between the beginning');
  });

  it.each(long)('something typed near the end is the job, and the beginning is how it began (%s)', (_what, after) => {
    const text = textOf([typed('Fix the login page'), typed('Only at night'), ...after, typed('Now build a report screen')]);
    expect(part(text, 'What I asked for last').trim()).toBe('- Now build a report screen');
    expect(part(text, 'How it began').trim()).toBe('Fix the login page');
    expect(covers(text)).not.toContain('between the beginning');
  });

  it.each(long)('with nothing typed at either end, a picture included, it does not say that nothing was (%s)', (_what, after) => {
    const picture = line('user', [{ type: 'image' }]);
    for (const start of [[], [picture]]) expect(handed([...start, ...after]).got).toEqual({ ok: false, reason: 'notFound' });
    expect(handed([picture, work(5)]).got).toEqual({ ok: false, reason: 'notTyped' });
  });
});

describe('when there is no briefing', () => {
  it('one is made from a conversation that has something in it', () => {
    expect(handOver(deps(talk(['x'])), 'live-1')).toMatchObject({ ok: true });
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
