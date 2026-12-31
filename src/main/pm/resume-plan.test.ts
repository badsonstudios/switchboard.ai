// What becomes of a job after a relaunch, as a table (issue 2148).
import { describe, expect, it } from 'vitest';
import type { ItemSession, Job, JobItem } from '../../shared/pm';
import { planResume, type Found, type ResumeInput, type SessionFacts } from './resume-plan';

const AT = '2026-12-20T10:00:00.000Z';
const session = (over: Partial<ItemSession> = {}): ItemSession => ({ cardId: 'w', name: 'Worker', at: AT, purpose: 'work', folder: '/wt', ...over });
const item = (over: Partial<JobItem> = {}): JobItem => ({ id: '1', title: 'One', stage: 'Building', history: [], sessions: [session()], ...over });
const job = (items: JobItem[], over: Partial<Job> = {}): Job => ({
  id: 'j',
  text: 'x',
  folder: '/repo',
  template: { id: 'code', name: 'Code', stages: ['Waiting', 'Building', 'Landed'] },
  atOnce: 5,
  overrides: {},
  state: 'running',
  startedAt: AT,
  items,
  ...over,
});
const facts = (over: Partial<SessionFacts> = {}): SessionFacts => ({ open: true, running: false, seen: false, folderThere: true, ...over });
const plan = (j: Job, f: Partial<SessionFacts> | Record<string, Partial<SessionFacts>> = {}, over: Partial<ResumeInput> = {}) =>
  planResume({
    job: j,
    pmCut: false,
    facts: (id) => facts(id in f ? (f as Record<string, Partial<SessionFacts>>)[id] : f),
    kept: new Set(),
    owed: false,
    restore: true,
    startCut: () => true,
    ...over,
  });

/** [what it is, the session's record, the facts, how it is found, opened again, the PM session's session is opened, it is told] */
const CASES: [string, Partial<ItemSession>, Partial<SessionFacts>, Found, boolean, boolean, boolean][] = [
  ['cut off in the middle of a turn', { working: true }, {}, 'go-on', true, true, false],
  ['cut off while it waited for an answer', { working: true, asking: true }, {}, 'go-on', true, true, false],
  ['cut off, and quiet before that turn', { working: true }, { toldIdle: true }, 'go-on', true, true, false],
  ['quiet, and the PM session knows', {}, { toldIdle: true }, 'idle', true, false, false],
  ['quiet, and the PM session does not know', {}, {}, 'idle', true, true, true],
  ['the user wrote last', { youAt: AT }, {}, 'users', true, false, false],
  ['the user wrote last, and it was cut off', { youAt: AT, working: true }, {}, 'users', true, false, false],
  ['the user wrote last, then ended it', { youAt: AT }, { toldEnded: true }, 'ended', false, false, false],
  ['reported, and the PM session has it', { tried: true }, { reported: 'done' }, 'reported', false, false, false],
  ['reported while the PM session was away', { tried: true }, { reported: 'done', owed: true }, 'reported', false, true, true],
  ['reported, with a turn after that', { tried: true, working: true }, { reported: 'failed' }, 'reported', false, false, false],
  ['died, and the PM session was told', { failed: 'died', working: true }, { toldEnded: true }, 'died', false, false, false],
  ['died, and the PM session was not told', { failed: 'died' }, {}, 'died', false, true, true],
  ['ended by the user, and told', {}, { toldEnded: true }, 'ended', false, false, false],
  ['closed, and told', {}, { open: false }, 'closed', false, false, false],
  ['closed after its report', { tried: true }, { open: false }, 'reported', false, false, false],
  ['its AI cannot be used now', { working: true }, { held: true }, 'held', false, true, true],
  ['its AI cannot be used now, and that was said', { working: true }, { held: true, toldHeld: true }, 'held', false, false, false],
  ['its AI cannot be used now, and the user wrote last', { youAt: AT }, { held: true, toldHeld: true }, 'held', false, false, false],
  ['its AI cannot be used now, and it had reported', { tried: true }, { held: true, reported: 'done' }, 'reported', false, false, false],
  ['its folder is gone', { working: true }, { folderThere: false }, 'gone', false, true, true],
  ['its folder is gone, and that was said', { working: true }, { folderThere: false, toldEnded: true }, 'gone', false, false, false],
];

describe('one worker session', () => {
  it.each(CASES)('%s', (_name, record, f, found, wake, start, tell) => {
    const p = plan(job([item({ sessions: [session(record)] })]), f);
    expect(p.items[0].sessions[0]).toMatchObject({ found, wake });
    expect({ start: p.start, tell: p.tell }).toEqual({ start, tell });
  });

  it('closed, and the PM session was never told', () => {
    const p = plan(job([item()]), { open: false }, { kept: new Set(['w']) });
    expect(p.items[0].sessions[0]).toMatchObject({ found: 'closed', news: true });
    expect(p.tell).toBe(true);
  });
});

describe('what the user did to it (issue 2223)', () => {
  it('closed by the user is that, also when it had reported before and was sent more to do', () => {
    const p = plan(job([item({ sessions: [session({ closed: true, tried: true })] })]), { open: false }, { kept: new Set(['w']) });
    expect(p.items[0].sessions[0]).toMatchObject({ found: 'user-closed', news: true });
  });

  it('restarted and not running yet is not one that ended', () => {
    const j = job([item({ sessions: [session({})] })]);
    expect(plan(j, { restarted: true }, { restore: false }).items[0].sessions[0]).toMatchObject({ found: 'restarted', wake: false });
  });
});

describe('the whole job', () => {
  const cut = item({ sessions: [session({ working: true })] });
  it.each([
    ['paused', job([cut], { state: 'paused', paused: { why: 'user', at: AT } })],
    ['finished', job([item({ ending: { kind: 'done', at: AT } })], { state: 'finished' })],
    ['with nothing under way', job([item({ sessions: [] })])],
    ['with items that have ended', job([{ ...cut, ending: { kind: 'done', at: AT } }, item({ id: '2', sessions: [] })])],
  ])('%s: nothing is opened, and nobody is told', (_name, j) => {
    expect(plan(j)).toEqual({ items: [], start: false, tell: false });
  });

  it('the PM session was cut off: it is told, also with no item under way', () => {
    expect(plan(job([]), {}, { pmCut: true })).toEqual({ items: [], start: true, tell: true });
  });

  it('it is owed a report of a session that is on no item', () => {
    expect(plan(job([item({ sessions: [] })]), {}, { owed: true })).toMatchObject({ start: true, tell: true });
  });

  it('a start that was cut off is news; one that is under way now is not', () => {
    const j = job([item({ sessions: [], starting: { at: AT, name: 'New', purpose: 'work', branch: 'feature/1' } })]);
    expect(plan(j)).toMatchObject({ start: true, tell: true, items: [{ itemId: '1', starting: { branch: 'feature/1' } }] });
    expect(plan(j, {}, { startCut: () => false })).toEqual({ items: [], start: false, tell: false });
  });

  it('looks at the last session to work on an item and the last to review it, not at the ones before', () => {
    const j = job([
      item({
        sessions: [
          session({ cardId: 'first', failed: 'died' }),
          session({ cardId: 'second', tried: true }),
          session({ cardId: 'check', purpose: 'review', working: true }),
        ],
      }),
    ]);
    const p = plan(j, { first: {}, second: { reported: 'done' }, check: {} });
    expect(p.items[0].sessions.map((s) => [s.session.cardId, s.found])).toEqual([
      ['second', 'reported'],
      ['check', 'go-on'],
    ]);
    expect(p.tell).toBe(false);
  });
});

describe('later, with the app open', () => {
  it('a session that is not running was ended by somebody, and is not opened again', () => {
    const p = plan(job([item({ sessions: [session({ working: true })] })]), {}, { restore: false });
    expect(p.items[0].sessions[0]).toMatchObject({ found: 'ended', wake: false, news: true });
  });

  it('one at work is left alone; one whose turn the limit refused goes on', () => {
    const j = job([item({ sessions: [session({ working: true })] })]);
    expect(plan(j, { running: true, seen: true }, { restore: false }).items[0].sessions[0]).toMatchObject({ found: 'running', news: false });
    expect(plan(j, { running: true }, { restore: false }).items[0].sessions[0]).toMatchObject({ found: 'go-on', wake: false });
  });

  it('one that went quiet while the PM session was away is news; one that waits for the limit is not', () => {
    const quiet = job([item()]);
    expect(plan(quiet, { running: true, idleOwed: true }, { restore: false })).toMatchObject({ tell: true });
    const refused = job([item({ sessions: [session({ working: true })] })]);
    const p = plan(refused, { running: true, limited: true }, { restore: false });
    expect(p.items[0].sessions[0]).toMatchObject({ found: 'limited', wake: false });
    expect(p.start).toBe(false);
  });

  it('the user opened the PM session: the quiet ones are opened beside it, and nobody is told', () => {
    expect(plan(job([item()]), { toldIdle: true }, { open: true })).toMatchObject({ start: true, tell: false });
  });
});
