import { describe, expect, it } from 'vitest';
import { FOLDER_GONE, markOf, type Job, type JobItem } from './pm';
import { boardColumns, boardRows, countedJobs, countsOf, isItemOpen, jobControls, jobCounts, calledOf, jobStands, pmStands, pmState, projectControls, projectStands, stageTone, stageWord, userMoveOf, workOfSession, type CallingSession, type SessionCall, type WaitingOf } from './pm-board';

const AT = '2026-12-22T10:00:00.000Z';
const CODE = ['Queued', 'Working', 'QA', 'PR', 'Done'];
const nobody: WaitingOf = () => undefined;

function item(id: string, stage: string, over: Partial<JobItem> = {}): JobItem {
  return { id, title: `Item ${id}`, stage, history: [{ stage, at: AT }], sessions: [], ...over };
}
function job(items: JobItem[], stages = CODE): Job {
  return {
    id: 'j',
    text: 'Do it',
    folder: '/r',
    template: { id: 't', name: 'T', stages },
    atOnce: 5,
    overrides: {},
    state: 'running',
    startedAt: AT,
    items,
  };
}
const work = (cardId: string, purpose: 'work' | 'review' = 'work') => ({ cardId, name: cardId, at: AT, purpose });
const said = (c: ReturnType<typeof jobCounts>): string =>
  [...c.parts.map((p) => `${p.count} ${p.stage ? stageWord(p.stage) : p.tone}`), `${c.done} done of ${c.total}`].join(' · ');

const NONE = { needs: 0, crashed: 0, stuck: 0, looping: 0, waiting: 0 };
const calls = (ids: string[], call: SessionCall = 'needs'): CallingSession[] => ids.map((id) => ({ id, call }));

describe('the counts', () => {
  const eight = [
    item('1', 'Working'),
    item('2', 'Working'),
    item('3', 'Working'),
    item('4', 'QA'),
    item('5', 'PR'),
    item('6', 'PR', { needsYou: { reason: 'merge it', at: AT } }),
    item('7', 'Done', { ending: { kind: 'done', at: AT } }),
    item('8', 'Done', { ending: { kind: 'done', at: AT } }),
  ];

  it('reads as the design says it', () => {
    expect(said(jobCounts(job(eight), nobody))).toBe('3 working · 1 QA · 1 PR · 1 waiting · 2 done of 8');
  });

  it('counts every item exactly once, whatever state it is in', () => {
    const items = [
      ...eight,
      item('9', 'Queued'),
      item('10', 'QA', { ending: { kind: 'failed', reason: 'x', at: AT } }),
      // ended wins over a flag that was somehow left on it
      item('11', 'Queued', { ending: { kind: 'cancelled', reason: 'x', at: AT }, needsYou: { reason: 'old', at: AT } }),
      // at the last stage and not ended yet
      item('12', 'Done'),
    ];
    const c = jobCounts(job(items), nobody);
    const sum = (l: { count: number }[]): number => l.reduce((n, p) => n + p.count, 0);
    expect(sum(c.parts) + c.done).toBe(12);
    expect(sum(c.bar)).toBe(12);
    expect(said(c)).toBe('3 working · 1 QA · 1 PR · 1 waiting · 1 failed · 1 cancelled · 1 queued · 3 done of 12');
    expect(c.bar.map((p) => p.tone)).toEqual(['done', 'pr', 'review', 'working', 'waiting', 'failed', 'cancelled', 'queued']);
  });

  it('a worker session waiting on the user counts, though the record says nothing', () => {
    const items = [item('1', 'Working', { sessions: [work('w1')] }), item('2', 'Working', { sessions: [work('w2')] })];
    const c = jobCounts(job(items), (card) => (card === 'w2' ? 'approval' : undefined));
    expect(said(c)).toBe('1 working · 1 needs · 0 done of 2');
  });

  it('no items is nothing of nothing, not an error', () => {
    expect(jobCounts(job([]), nobody)).toEqual({ parts: [], done: 0, total: 0, bar: [] });
  });
});

describe("whose move an item is, and what that is called (issue 2341)", () => {
  const sessions = [work('w'), work('r', 'review')];
  const asks = (card: string, why: 'question' | 'approval' = 'approval'): WaitingOf => (c) => (c === card ? why : undefined);
  const marked = (reason: string): Partial<JobItem> => ({ needsYou: { reason, at: AT } });
  const ended = (step?: 'finish' | 'stuck', over: Partial<JobItem> = {}) =>
    item('1', 'Done', { sessions, ending: { kind: 'done', at: AT }, ...(step ? { after: { step, rule: 'close-keep', left: [] } } : {}), ...over });

  it('a session that holds an approval or asks a question: needs you, a reviewer\u2019s too', () => {
    expect(userMoveOf(item('1', 'QA', { sessions }), asks('w'))).toEqual({ tone: 'needs', why: 'approval', cardId: 'w' });
    expect(userMoveOf(item('1', 'QA', { sessions }), asks('r', 'question'))).toEqual({ tone: 'needs', why: 'question', cardId: 'r' });
    // before what the PM wrote: only this one is open now
    expect(userMoveOf(item('1', 'QA', { sessions, ...marked('pick') }), asks('w'))).toMatchObject({ tone: 'needs' });
  });

  it.each(['Run the three steps on your phone', 'Merge the pull request', 'Sign in to the store', 'On hold at your request. Tell me when to start it.'])(
    'the PM marked it, "%s": waiting for you, with those words',
    (reason) => {
      expect(userMoveOf(item('1', 'Queued', marked(reason)), nobody)).toEqual({ tone: 'waiting', reason });
    }
  );

  it('something broke: stuck, with the reason', () => {
    expect(userMoveOf(ended('stuck', marked('The finish command stopped: sign in')), nobody)).toEqual({ tone: 'stuck', reason: 'The finish command stopped: sign in' });
    const gone = `${FOLDER_GONE}C:/shop-t-1. Nothing was started for it.`;
    expect(userMoveOf(item('1', 'Working', marked(gone)), nobody)).toEqual({ tone: 'stuck', reason: gone });
    const none = 'Claude has no command /start-task in this project, so nothing was sent to the worker session. Add it.';
    expect(userMoveOf(item('1', 'Queued', marked(none)), nobody)).toMatchObject({ tone: 'stuck' });
  });

  it('a job saved by 0.9.1 says it in the new words, and nothing in it is changed', () => {
    const saved = ended('stuck', marked('The finish command needs you: the checks are red'));
    const before = JSON.stringify(saved);
    expect(markOf(saved)).toEqual({ tone: 'stuck', reason: 'The finish command stopped: the checks are red' });
    expect(JSON.stringify(saved)).toBe(before);
  });

  it('an ended item is nobody\u2019s move; one whose finish command is not over only by its own session', () => {
    expect(userMoveOf(ended(undefined, marked('old')), asks('w'))).toBeUndefined();
    expect(userMoveOf(ended('finish'), nobody)).toBeUndefined();
    expect(userMoveOf(ended('finish'), asks('w'))).toMatchObject({ tone: 'needs', cardId: 'w' });
    expect(userMoveOf(ended('finish'), asks('r'))).toBeUndefined();
    expect(userMoveOf(ended('stuck', marked('sign in')), asks('r'))).toMatchObject({ tone: 'stuck' });
  });

  it('they sort by how much they press: needs you, stuck, waiting for you', () => {
    const items = [item('open', 'Working'), item('waits', 'PR', marked('merge')), ended('stuck', { ...marked('x'), id: 'stuck' }), item('asks', 'QA', { sessions: [work('w9')] })];
    expect(boardRows([job(items)], asks('w9')).map((r) => r.item.id)).toEqual(['asks', 'stuck', 'waits', 'open']);
  });

  it('what is the user\u2019s move sorts first, ended items sort last, and the rest keep their order', () => {
    const items = [
      item('1', 'Done', { ending: { kind: 'done', at: AT } }),
      item('2', 'Working'),
      item('3', 'Queued'),
      item('4', 'PR', { needsYou: { reason: 'merge', at: AT } }),
    ];
    expect(boardRows([job(items)], nobody).map((r) => r.item.id)).toEqual(['4', '2', '3', '1']);
  });
});

describe('stages', () => {
  it("the job's own stages are the columns, the empty ones too, and every row is in one", () => {
    const items = [item('1', 'Ingest'), item('2', 'Plan', { ending: { kind: 'failed', reason: 'x', at: AT } })];
    const cols = boardColumns([job(items, ['Ingest', 'Plan', 'Execute', 'Out'])], nobody);
    expect(cols.map((c) => [c.stage, c.tone, c.rows.map((r) => r.item.id)])).toEqual([
      ['Ingest', 'working', ['1']],
      ['Plan', 'review', ['2']],
      ['Execute', 'pr', []],
      ['Out', 'done', []],
    ]);
  });

  it('the shipped names have their own colour wherever they stand', () => {
    expect(CODE.map((_, i) => stageTone(CODE, i))).toEqual(['queued', 'working', 'review', 'pr', 'done']);
    expect(stageTone(['Queued', 'Review', 'Done'], 1)).toBe('review');
  });

  it('a stage in a sentence is lower case, unless its capitals mean something', () => {
    expect(['Working', 'QA', 'PR', 'In review', 'iOS build'].map(stageWord)).toEqual(['working', 'QA', 'PR', 'in review', 'iOS build']);
  });
});

it('a reviewer is on the item only while its session is the newest', () => {
  const [r] = boardRows([job([item('1', 'QA', { sessions: [work('w'), work('r', 'review')] })])], nobody);
  expect([r.worker?.cardId, r.reviewer?.cardId]).toEqual(['w', 'r']);
  const [again] = boardRows([job([item('1', 'QA', { sessions: [work('r', 'review'), work('w')] })])], nobody);
  expect(again.reviewer).toBeUndefined();
});

it('what a PM session has to show', () => {
  expect(pmState(undefined)).toBe('no-job');
  expect(pmState({ cardId: 'c', past: [], job: job([]) })).toBe('running');
  expect(pmState({ cardId: 'c', past: [], job: { ...job([]), state: 'finished' } })).toBe('finished');
  // reported, so off the board (issue 2255): the one that finished last speaks for the PM
  const past = [{ ...job([]), id: 'older' }, { ...job([]), id: 'last' }].map((j) => ({ ...j, state: 'finished' as const }));
  expect(pmState({ cardId: 'c', past })).toBe('finished');
  expect(countedJobs({ cardId: 'c', past }).map((j) => j.id)).toEqual(['last']);
  expect(pmState({ cardId: 'c', past, job: job([]) })).toBe('running');
  expect(countedJobs({ cardId: 'c', past, job: job([]) }).map((j) => j.id)).toEqual(['j']);
});

describe('one board for every job (issue 2255)', () => {
  const ended = (kind: 'done' | 'failed'): Partial<JobItem> => ({ ending: kind === 'done' ? { kind, at: AT } : { kind, reason: 'x', at: AT } });
  const other = (items: JobItem[], stages = CODE): Job => ({ ...job(items, stages), id: 'k' });
  const names = (jobs: Job[]): string[] => boardColumns(jobs, nobody).map((c) => c.stage);

  it('the rows of all jobs together: needs you, open, ended; within each the older job first', () => {
    const one = job([item('1', 'Done', ended('done')), item('2', 'Working')]);
    const two = other([item('3', 'Working'), item('4', 'PR', { needsYou: { reason: 'x', at: AT } }), item('5', 'QA', ended('failed'))]);
    expect(boardRows([one, two], nobody).map((r) => `${r.job.id}${r.item.id}`)).toEqual(['k4', 'j2', 'k3', 'j1', 'k5']);
  });

  it('jobs with the same stages share the columns', () => {
    const cols = boardColumns([job([item('1', 'QA')]), other([item('2', 'QA'), item('3', 'Done')])], nobody);
    expect(cols.map((c) => [c.stage, c.rows.map((r) => r.item.id)])).toEqual([
      ['Queued', []],
      ['Working', []],
      ['QA', ['1', '2']],
      ['PR', []],
      ['Done', ['3']],
    ]);
  });

  it('jobs with different ones: a stage of one name once, each list in its own order, the last ones last', () => {
    expect(names([job([]), other([], ['Queued', 'Working', 'Review', 'Done'])])).toEqual(['Queued', 'Working', 'Review', 'QA', 'PR', 'Done']);
    expect(names([job([]), other([], ['Plan', 'working', 'Published'])])).toEqual(['Queued', 'Plan', 'Working', 'QA', 'PR', 'Done', 'Published']);
    // where one ends is on the way in the other
    expect(names([job([], ['Queued', 'PR']), other([], ['Queued', 'PR', 'Merged'])])).toEqual(['Queued', 'PR', 'Merged']);
    // two lists that disagree about the order: the first one's stands, and no stage is there twice
    expect(names([job([], ['A', 'B', 'Done']), other([], ['B', 'A', 'Done'])])).toEqual(['A', 'B', 'Done']);
  });

  it('every item is in a column, once, whatever list it goes by', () => {
    const jobs = [job(CODE.map((s, i) => item(`a${i}`, s))), other(['Plan', 'working', 'Published'].map((s, i) => item(`b${i}`, s)), ['Plan', 'working', 'Published'])];
    const at = boardColumns(jobs, nobody).flatMap((c) => c.rows.map((r) => `${c.stage} ${r.item.id}`));
    expect(at).toEqual(['Queued a0', 'Plan b0', 'Working a1', 'Working b1', 'QA a2', 'PR a3', 'Done a4', 'Published b2']);
  });

  it('the strip counts what is left, and what is the user\u2019s move by what that is, a stuck ending too', () => {
    const items = [
      item('1', 'Working', { sessions: [work('w')] }),
      item('2', 'Queued'),
      item('3', 'Done', ended('done')),
      item('4', 'Done', { ...ended('done'), needsYou: { reason: 'sign in', at: AT }, after: { step: 'stuck', rule: 'keep', left: [] } }),
    ];
    expect(jobStands(job(items), (c) => (c === 'w' ? 'question' : undefined))).toEqual({ left: 2, needs: 1, stuck: 1, waiting: 0 });
  });

  it('a session whose job has left the board is still on its item, and on the newest it had', () => {
    const past = ['1', '2'].map((id) => ({ ...job([item(id, 'Done', { ...ended('done'), sessions: [work('w')] })]), id: `p${id}` }));
    const record = { cardId: 'pm', past, job: job([item('3', 'Working', { sessions: [work('x')] })]) };
    expect(workOfSession(record, 'w')?.job.id).toBe('p2');
    expect(workOfSession(record, 'x')?.job.id).toBe('j');
    expect(workOfSession(record, 'w', true)).toBeUndefined();
  });
});

describe('several jobs (issue 2254)', () => {
  it('are counted together: a stage of the same name once, and what has not started last', () => {
    const c = countsOf(
      [
        job([item('1', 'Working'), item('2', 'Queued'), item('3', 'Done', { ending: { kind: 'done', at: AT } })]),
        job([item('4', 'working'), item('5', 'Draft'), item('6', 'Draft', { needsYou: { reason: 'x', at: AT } })], ['Queued', 'working', 'Draft', 'Done']),
      ],
      nobody
    );
    expect(said(c)).toBe('2 working · 1 draft · 1 waiting · 1 queued · 1 done of 6');
    expect(c.bar.reduce((n, p) => n + p.count, 0)).toBe(6);
    expect([c.bar[0].tone, c.bar.at(-1)!.tone]).toEqual(['done', 'queued']);
  });

  it('a session’s item is found in any of them, and an open one before one that has ended', () => {
    const over = item('1', 'Done', { ending: { kind: 'done', at: AT }, sessions: [work('w'), work('x')] });
    const record = { cardId: 'pm', past: [], job: job([over]), also: [{ ...job([item('2', 'Working', { sessions: [work('w')] })]), id: 'k' }] };
    const at = (card: string): (string | undefined)[] => [workOfSession(record, card)?.job.id, workOfSession(record, card)?.item.id];
    expect(at('w')).toEqual(['k', '2']);
    expect(at('x')).toEqual(['j', '1']);
    expect(at('nobody')).toEqual([undefined, undefined]);
    expect(workOfSession(undefined, 'w')).toBeUndefined();
  });
});

describe("a PM's own counts (issue 2256)", () => {
  const asks: WaitingOf = (id) => (id === 'w1' ? 'question' : undefined);
  /** of one PM */
  const standsOf = (r: Parameters<typeof countedJobs>[0], waiting: WaitingOf, ids: string[], busy: boolean, call: SessionCall = 'needs') =>
    pmStands({ record: r, calls: calls(ids, call), busy }, waiting);
  const record = (...jobs: Job[]) => ({ cardId: 'pm', past: [], job: jobs[0], also: jobs.slice(1) });
  const items = [
    item('1', 'Working', { sessions: [work('w1'), work('r1', 'review')] }),
    item('2', 'QA', { sessions: [work('w2')] }),
    item('3', 'Working', { sessions: [work('w3')], needsYou: { reason: 'Which one?', at: AT } }),
    item('4', 'Queued'),
    item('5', 'Done', { ending: { kind: 'done', at: AT } }),
  ];

  it('counts what the board counts, in every one of its jobs', () => {
    const jobs = [job(items), { ...job([item('6', 'Draft')], ['Queued', 'Draft', 'Done']), id: 'k' }];
    const s = standsOf(record(...jobs), asks, ['w1'], false);
    expect(s).toEqual({ ...NONE, needs: 1, waiting: 1, working: 2, paused: false });
    const parts = countsOf(jobs, asks).parts;
    for (const tone of ['needs', 'waiting', 'stuck'] as const) {
      expect(parts.filter((p) => p.tone === tone).reduce((n, p) => n + p.count, 0), tone).toBe(s[tone]);
    }
  });

  it('counts every session that needs the user once, as the list and Needs you do, and an item the PM says it of', () => {
    // w1 and its reviewer both wait: two lines of Needs you, and two in the list's own total
    expect(standsOf(record(job(items)), asks, ['w1', 'r1', 'pm', 'mine'], false)).toMatchObject({ needs: 4, waiting: 1 });
    expect(standsOf(undefined, asks, ['mine'], false)).toEqual({ ...NONE, needs: 1, working: 0, paused: false });
    // the PM says it waits, and a review its session sent out came back: that is one thing
    expect(standsOf(record(job([items[2]])), nobody, ['w3'], false, 'waiting').waiting).toBe(1);
  });

  it('an item whose session calls the user without asking anything, a crash for one, is not said to be worked on', () => {
    // main's own word for it is no wait, so `waiting` knows nothing of it
    expect(standsOf(record(job(items.slice(0, 2))), nobody, ['w2'], false, 'crashed')).toEqual({ ...NONE, crashed: 1, working: 1, paused: false });
    // one of an item that has ended: there is no item to count, and the session is counted
    const over = item('7', 'Done', { sessions: [work('w7')], ending: { kind: 'done', at: AT } });
    expect(standsOf(record(job([over])), nobody, ['w7'], false, 'crashed')).toEqual({ ...NONE, crashed: 1, working: 0, paused: false });
  });

  it('with nothing to count it is one word', () => {
    const word = (r: ReturnType<typeof record> | undefined, busy = false) => standsOf(r, nobody, [], busy).word;
    expect(word(undefined)).toBe('idle');
    expect(word(undefined, true)).toBe('working');
    expect(word(record(job([items[4]])))).toBe('idle');
    expect(word(record(job([items[3], items[4]])))).toBe('calm');
    expect(word(record(job([items[3]])), true)).toBe('working');
  });

  it('says when the work is paused', () => {
    const paused = { ...job([items[3]]), state: 'paused' as const };
    expect(standsOf(record(paused), nobody, [], false)).toEqual({ ...NONE, working: 0, paused: true });
    // one of two that still runs: not paused
    expect(standsOf(record(paused, { ...job([]), id: 'k' }), nobody, [], false).paused).toBe(false);
  });

  it('the buttons are those of the work as it is now', () => {
    const of = (over: Partial<Job>) => jobControls(record({ ...job(items), ...over }));
    expect(jobControls(undefined)).toEqual([]);
    expect(of({ state: 'finished' })).toEqual([]);
    expect(of({})).toEqual(['pause', 'stop']);
    expect(of({ state: 'paused' })).toEqual(['resume', 'stop']);
    expect(of({ state: 'paused', paused: { why: 'stop', at: AT } })).toEqual(['resume']);
  });

  it('an ended item is over, unless its finish command is not', () => {
    const over = (after?: JobItem['after']): boolean => isItemOpen(item('1', 'Done', { ending: { kind: 'done', at: AT }, ...(after ? { after } : {}) }));
    expect(isItemOpen(item('1', 'Done'))).toBe(true);
    expect(over()).toBe(false);
    expect(over({ step: 'finish' } as JobItem['after'])).toBe(true);
    expect(over({ step: 'stuck' } as JobItem['after'])).toBe(true);
  });
});

describe('several PMs in a project (issue 2353)', () => {
  const rec = (cardId: string, items: JobItem[], over: Partial<Job> = {}) => ({ cardId, past: [], job: { ...job(items), id: cardId, ...over } });
  const paused = (all?: true): Partial<Job> => ({ state: 'paused', paused: { why: 'user', at: AT, ...(all ? { all } : {}) } });
  const a = { record: rec('a', [item('1', 'Working', { sessions: [work('w1')] }), item('2', 'QA', { sessions: [work('w2')] })]), calls: calls(['w1']), busy: false };
  // the same item id on another board is another item
  const b = { record: rec('b', [item('1', 'Working'), item('3', 'PR', { needsYou: { reason: 'Merge it?', at: AT } })]), calls: calls(['b']), busy: true };
  const none = { record: undefined, calls: calls([]), busy: false };

  it('the project is its PMs added up, and the user’s own sessions', () => {
    const sum = projectStands([a, b, none], nobody, calls(['mine']));
    const each = [a, b, none].map((pm) => pmStands(pm, nobody));
    expect(each.map((s) => [s.needs, s.waiting, s.working])).toEqual([[1, 0, 1], [1, 1, 1], [0, 0, 0]]);
    expect(sum).toEqual({ ...NONE, needs: 3, waiting: 1, working: 2, paused: false, pausedPms: 0 });
    expect(projectStands([a], nobody)).toEqual({ ...pmStands(a, nobody), pausedPms: 0 });
  });

  it('a session that stands under another PM than its item is counted once', () => {
    // the item of a, and its session in the list under b, or as the user's own
    const mine = { ...a, calls: [] };
    expect(projectStands([mine, { ...none, calls: calls(['w1']) }], nobody)).toMatchObject({ needs: 1, working: 1 });
    expect(projectStands([mine], nobody, calls(['w1']))).toMatchObject({ needs: 1, working: 1 });
    const says = { ...mine, record: rec('a', [item('1', 'Working', { sessions: [work('w1')], needsYou: { reason: 'Look', at: AT } })]) };
    expect(projectStands([says, { ...none, calls: calls(['w1'], 'waiting') }], nobody).waiting).toBe(1);
  });

  it('names what each count counts, as many as it says, in the order of the boards (issue 2298)', () => {
    const pms = [{ ...a, cardId: 'a' }, { ...b, cardId: 'b' }, { ...none, cardId: 'c' }];
    const own = calls(['mine'], 'crashed');
    const called = calledOf(pms, nobody, own);
    expect(called.map((c) => [c.call, c.pm, c.row?.item.id, c.cardId])).toEqual([
      ['needs', 'a', '1', 'w1'],
      ['waiting', 'b', '3', undefined],
      ['needs', 'b', undefined, 'b'],
      ['crashed', undefined, undefined, 'mine'],
    ]);
    const sum = projectStands(pms, nobody, own);
    for (const call of ['needs', 'crashed', 'stuck', 'looping', 'waiting'] as const) {
      expect(called.filter((c) => c.call === call).length, call).toBe(sum[call]);
    }
  });

  it('is paused when nothing goes on in it, and else says how many PMs are', () => {
    const [held, idle] = [{ ...none, record: rec('h', [item('9', 'Queued')], paused()) }, none];
    expect(projectStands([held, idle], nobody)).toEqual({ ...NONE, working: 0, paused: true, pausedPms: 0 });
    expect(projectStands([held, held, a], nobody)).toMatchObject({ paused: false, pausedPms: 2 });
  });

  it('with nothing to count it is one word, whichever PM it is of', () => {
    const queued = { ...none, record: rec('q', [item('1', 'Queued')]) };
    expect(projectStands([], nobody)).toEqual({ ...NONE, working: 0, paused: false, pausedPms: 0, word: 'idle' });
    expect(projectStands([none, queued], nobody).word).toBe('calm');
    expect(projectStands([{ ...none, busy: true }, queued], nobody).word).toBe('working');
  });

  it('the menu offers all PMs what would change something, and one PM nothing', () => {
    const run = rec('a', [item('1', 'Working')]);
    const byAll = rec('b', [item('1', 'Working')], paused(true));
    const alone = rec('c', [item('1', 'Working')], paused());
    const week = rec('d', [item('1', 'Working')], { state: 'paused', paused: { why: 'week', at: AT } });
    expect(projectControls([run])).toEqual({ can: [], alone: 0 });
    expect(projectControls([undefined, undefined])).toEqual({ can: [], alone: 0 });
    expect(projectControls([run, undefined])).toEqual({ can: ['pause', 'stop'], alone: 0 });
    expect(projectControls([run, byAll])).toEqual({ can: ['pause', 'resume', 'stop'], alone: 0 });
    expect(projectControls([alone, week])).toEqual({ can: ['resume', 'stop'], alone: 1 });
    expect(projectControls([alone, alone])).toEqual({ can: ['stop'], alone: 2 });
    const over = { ...paused(true), paused: { why: 'stop' as const, at: AT, all: true as const } };
    expect(projectControls([rec('a', [], over), rec('b', [], over)])).toEqual({ can: ['resume'], alone: 0 });
  });
});
