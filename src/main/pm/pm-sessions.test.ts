// The PM role, the job, its tools and its cap (issue 2143), with the store, the
// session manager, git and the window as plain objects.
import { describe, expect, it, vi } from 'vitest';
import { FIRST_MESSAGE_TTL_MS, OPEN_JOBS_MAX, PmSessions, type PmSessionsDeps } from './pm-sessions';
import { effectivePolicy, openJobs, pmDefaults, pmRecordsOf, projectAtOnce, type Job, type PmChange, type PmRecord } from '../../shared/pm';
import { NO_RULES, UNREAD_RULES, type ProjectRules, type RulesLock } from '../../shared/pm-rules';
import type { Logger } from '../log/logger';
import type { NamedProject } from './phone-name';

const log = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;

interface Card {
  providerId: string;
  name: string;
  folder: string;
  startedBy?: { cardId: string };
  begun?: boolean;
  others?: boolean;
}

function world(over: Partial<PmSessionsDeps> = {}) {
  const w = {
    cards: new Map<string, Card>([['pm', { providerId: 'claude-code', name: 'Runner', folder: '/repo', begun: true }]]),
    roles: new Set<string>(['pm']),
    records: new Map<string, PmRecord>(),
    settings: pmDefaults(),
    /** live id -> card id */
    live: new Map<string, string>([['s-pm', 'pm']]),
    ci: true,
    pushed: [] as PmChange[],
    copies: [] as Job[],
    told: [] as { cardId: string; text: string }[],
    now: Date.parse('2026-12-22T10:00:00.000Z'),
    rules: null as ProjectRules | null,
    projects: [{ id: 'p', name: 'Repo', primaryPath: '/repo' }] as NamedProject[],
    lock: undefined as RulesLock | undefined,
    pm: undefined as unknown as PmSessions,
  };
  w.pm = new PmSessions({
    store: {
      card: (id) => w.cards.get(id),
      pmCards: () => [...w.roles],
      record: (id) => structuredClone(w.records.get(id)),
      setRecord: (r) => void w.records.set(r.cardId, structuredClone(r)),
      settings: () => w.settings,
    },
    cardIdFor: (id) => w.live.get(id) ?? null,
    runningFor: (cardId) => [...w.live].find(([, c]) => c === cardId)?.[0] ?? null,
    text: (key) => (key === 'playbook' ? 'THE PLAYBOOK' : 'THE BRIEF'),
    hasCi: () => Promise.resolve(w.ci),
    projectOf: () => Promise.resolve({ id: 'p', name: 'Repo' }),
    projects: () => w.projects,
    rules: () => w.rules && { rules: w.rules, ...(w.lock ? { lock: w.lock } : {}) },
    isFolder: (f) => f === '/repo',
    treeMadeAt: (f) => (f === '/repo' ? 0 : undefined),
    stateOf: () => 'working',
    inTurn: () => false,
    tell: (cardId, text, onSent) => {
      w.told.push({ cardId, text: typeof text === 'string' ? text : (text() ?? '') });
      onSent?.();
      return true;
    },
    closeWorker: (_pm, cardId) => {
      w.cards.delete(cardId);
      return Promise.resolve({ closed: true });
    },
    limits: () => [],
    copy: (job) => void w.copies.push(job),
    push: (c) => void w.pushed.push(structuredClone(c)),
    log,
    now: () => w.now,
    ...over,
  });
  return w;
}
type World = ReturnType<typeof world>;

const JOB = { words: 'Do tickets 12 and 13' };
/** Put a job on the board, as the PM does. */
const begin = (w: World, args: Record<string, unknown> = JOB, from = 's-pm') => w.pm.startJob(from, args);

async function running(over: Partial<PmSessionsDeps> = {}, atOnce?: number): Promise<World> {
  const w = world(over);
  const r = await begin(w);
  if (!r.ok) throw new Error(r.reason);
  if (atOnce !== undefined) w.pm.setAtOnce('pm', atOnce);
  const added = w.pm.addItems('s-pm', { items: [{ id: '12', title: 'First' }, { id: '13', title: 'Second' }] });
  if (!added.ok) throw new Error(added.reason);
  return w;
}

/** A worker session of the PM's, tied to an item. */
function worker(w: World, id: string, item: string, purpose: 'work' | 'review' = 'work'): void {
  const card = `c-${id}`;
  w.cards.set(card, { providerId: 'claude-code', name: id, folder: '/wt', startedBy: { cardId: 'pm' } });
  w.live.set(`s-${id}`, card);
  const a = w.pm.admit('pm', { item, purpose }, 0, () => false);
  if (!a.ok) throw new Error(a.reason);
  w.pm.workerBegan('pm', a.value, card, id);
}

/** The PM writes its report, and the user's next message begins another turn. */
const nextTurn = (w: World): void => (['working', 'done', 'working'] as const).forEach((s) => w.pm.statusChanged('s-pm', s));
const reason = (r: { ok: boolean }): string => (r as { reason?: string }).reason ?? '';
const item = (w: World, id: string) => w.records.get('pm')?.job?.items.find((i) => i.id === id);

const told = (r: Awaited<ReturnType<PmSessions['startJob']>>): string => (r.ok ? r.value.text : `REFUSED: ${r.reason}`);
const read = (w: World, args: Record<string, unknown> = {}): string => {
  const r = w.pm.readJob('s-pm', args);
  return r.ok ? r.value.text : `REFUSED: ${r.reason}`;
};

describe('a PM on another AI (issue 2345)', () => {
  const on = (over: Partial<PmSessionsDeps> = {}): World => {
    const w = world({ aiName: (ai) => ({ codex: 'Codex', 'claude-code': 'Claude Code' })[ai] ?? ai, ...over });
    w.cards.get('pm')!.providerId = 'codex';
    return w;
  };

  it('starts on that AI with the first message, and not with Claude’s model and effort', () => {
    const w = on();
    w.cards.get('pm')!.begun = false;
    w.live.clear();
    const r = w.pm.firstMessage('pm', 'Do it');
    if (!r.ok) throw new Error(r.message);
    const held = w.pm.peek(r.startId, '/repo', 'pm');
    expect(held).toMatchObject({ ai: 'codex', prompt: 'Do it' });
    expect(held).not.toHaveProperty('settings');
  });

  it('is not started while its AI cannot be a PM, and the refusal says which and why', async () => {
    const refusal = { ok: false as const, reason: 'other-ai' as const, message: 'Sign in to Codex first.', ai: { no: 'signed-out' as const, name: 'Codex' } };
    const w = on({ pmAis: { why: () => 'signed-out', answer: () => refusal, refusal: () => Promise.resolve(refusal) } });
    w.cards.get('pm')!.begun = false;
    w.live.clear();
    expect(w.pm.firstMessage('pm', 'Do it')).toEqual(refusal);
    expect(await w.pm.aiRefusal('pm')).toEqual(refusal);
    expect(await w.pm.noPmOn('codex')).toBe('signed-out');
    // of a card that is no PM nothing is asked
    expect(await w.pm.aiRefusal('gone')).toBeUndefined();
  });

  it('is told at its start what holds there, by the short names of the tools', () => {
    const said = on().pm.standingFor('pm')!;
    expect(said).toContain('## While you run on Codex');
    expect(said).toContain('The others are a question to the user, start_session, merge_item, end_item');
    expect(said).not.toContain('mcp__switchboard__');
    expect(world().pm.standingFor('pm')).not.toContain('While you run on');
  });

  it('a conversation it has there gets its words from its engine, so the catch-up is Claude’s alone', () => {
    expect(world().pm.context('pm')).toContain('read_job');
    const w = on();
    expect(w.pm.context('pm')).toBeUndefined();
    // and a start there says nothing about the conversation it has with Claude
    w.pm.cardOpened('pm', false);
    expect(w.records.get('pm')?.standing).toBeUndefined();
  });

  it('one made a plain session, and a PM again, is told so there too: its engine gives the same words no second time', () => {
    const w = on();
    w.roles.delete('pm');
    w.pm.roleMoved('pm', false);
    expect(w.pm.context('pm')).toContain('It is not a PM any more');
    w.roles.add('pm');
    w.pm.roleMoved('pm', true);
    expect(w.pm.context('pm')).toContain('now it is a PM once more');
    expect(w.pm.context('pm')).toContain('read_job');
    // kept over a restart
    expect(pmRecordsOf([w.records.get('pm')!], () => true)).toEqual([w.records.get('pm')]);
    read(w, { playbook: true });
    expect(w.pm.context('pm')).toBeUndefined();
    expect(w.records.get('pm')).toEqual({ cardId: 'pm', past: [] });
  });

  it('one made a plain session hears that in each conversation it has, also one it is moved back to', () => {
    const w = on();
    w.cards.get('pm')!.others = true;
    w.roles.delete('pm');
    w.pm.roleMoved('pm', false);
    expect(w.pm.context('pm')).toContain('It is not a PM any more');
    expect(w.pm.context('pm')).toBeUndefined();
    // back to the conversation with Claude, which believes it is one
    w.cards.get('pm')!.providerId = 'claude-code';
    w.pm.aiMoved('pm', 'codex', true);
    expect(w.pm.context('pm')).toContain('It is not a PM any more');
    // a new conversation there was never told; the one with the other AI still has to be
    w.pm.cardOpened('pm', false);
    expect(w.pm.context('pm')).toBeUndefined();
    w.cards.get('pm')!.providerId = 'codex';
    w.pm.aiMoved('pm', 'claude-code', true);
    expect(w.pm.context('pm')).toContain('It is not a PM any more');
  });

  it('is told that any tool may be asked about where the app cannot limit the AI', () => {
    expect(on().pm.standingFor('pm')).toContain('keep the board need no approval');
    const w = on({ aiWords: (ai) => ({ name: ai, mayAsk: true as const }) });
    expect(w.pm.standingFor('pm')).toContain('Any switchboard tool can be a question, also one that only keeps the board');
    expect(w.pm.standingFor('pm')).not.toContain('no approval');
  });

  it('works on its board as any other', async () => {
    const w = on();
    expect((await begin(w)).ok).toBe(true);
    expect(w.pm.addItems('s-pm', { items: [{ id: '12', title: 'First' }] }).ok).toBe(true);
    expect(w.pm.control('pm', 'pause')).toMatchObject({ ok: true });
    expect(await w.pm.control('pm', 'resume')).toMatchObject({ ok: true });
  });
});

describe('the role', () => {
  it('is one by its mark, whichever AI the card runs on (issue 2345)', () => {
    const w = world();
    expect(w.pm.isPm('pm')).toBe(true);
    w.cards.get('pm')!.providerId = 'ollama';
    expect(w.pm.isPm('pm')).toBe(true);
    w.cards.get('pm')!.providerId = 'claude-code';
    expect(w.pm.isPm('pm')).toBe(true);
    expect(w.pm.isPm('gone')).toBe(false);
  });

  it('a card that closes for good takes its place in the window with it', () => {
    const w = world();
    w.pm.cardClosing('nobody');
    expect(w.pushed).toEqual([]);
    w.pm.cardClosing('pm');
    expect(w.pushed.at(-1)).toEqual({ cardId: 'pm' });
  });

  it('is told who it is at every start, with its project and the playbook, and no other session is', () => {
    const w = world();
    w.rules = { ...NO_RULES, playbook: 'OUR PLAYS' };
    const said = w.pm.standingFor('pm')!;
    expect(said).toContain('a PM of the project "Repo"');
    expect(said.indexOf('THE PLAYBOOK')).toBeLessThan(said.indexOf('OUR PLAYS'));
    w.cards.set('plain', { providerId: 'claude-code', name: 'P', folder: '/repo' });
    expect(w.pm.standingFor('plain')).toBeUndefined();
  });

  // the CLI goes on with the system prompt a conversation began with
  it('a conversation from before is told beside each message, until it has read the playbook', () => {
    const w = world();
    expect(w.pm.context('pm')).toContain('read_job');
    w.pm.cardOpened('pm', true);
    expect(w.pm.context('pm')).toContain('read_job');
    read(w);
    expect(w.pm.context('pm')).toBeDefined();
    read(w, { playbook: true });
    expect(w.pm.context('pm')).toBeUndefined();
    // a new conversation has it in its system prompt
    const fresh = world();
    fresh.pm.cardOpened('pm', false);
    expect(fresh.pm.context('pm')).toBeUndefined();
    expect(fresh.pm.context('nobody')).toBeUndefined();
  });

  it('one the user made a plain session hears that once, and again after a clear; its jobs stay (issue 2352)', () => {
    const w = world();
    w.records.set('pm', { cardId: 'pm', past: [], atOnce: 3, standing: true });
    w.roles.delete('pm');
    w.pm.roleMoved('pm', false);
    // the window is told that it is none any more
    expect(w.pushed.at(-1)).toEqual({ cardId: 'pm' });
    expect(w.records.get('pm')).toMatchObject({ atOnce: 3, plain: true });
    expect(w.pm.context('pm')).toContain('It is not a PM any more');
    expect(w.pm.context('pm')).toBeUndefined();
    w.pm.cleared('pm');
    expect(w.pm.context('pm')).toContain('It is not a PM any more');
    // a new conversation was never told it is one
    w.pm.cardOpened('pm', false);
    w.pm.cleared('pm');
    expect(w.pm.context('pm')).toBeUndefined();
    expect(w.records.get('pm')).toEqual({ cardId: 'pm', past: [], atOnce: 3 });
  });

  it('one that is made a PM is told how that works, also when it was one before (issue 2352)', () => {
    const w = world();
    w.records.set('pm', { cardId: 'pm', past: [], standing: true });
    w.pm.roleMoved('pm', false);
    w.pm.roleMoved('pm', true);
    expect(w.pushed.at(-1)?.record).toEqual({ cardId: 'pm', past: [] });
    expect(w.pm.context('pm')).toContain('read_job');
    read(w, { playbook: true });
    expect(w.pm.context('pm')).toBeUndefined();
  });

  it('a PM that is removed before it had a conversation leaves nothing to tell (issue 2352)', () => {
    const w = world();
    w.cards.delete('pm');
    w.roles.delete('pm');
    w.pm.roleMoved('pm', false);
    expect(w.records.size).toBe(0);
    expect(w.pushed).toEqual([{ cardId: 'pm' }]);
  });

  it('is the PM of the project that lists it, whatever its folder says, and goes by its own name among several (issue 2352)', () => {
    const w = world();
    w.projects = [
      { id: 'q', name: 'Other', primaryPath: '/repo' },
      { id: 'p', name: 'Repo', primaryPath: '/main', pms: ['pm'] },
    ];
    expect(w.pm.standingFor('pm')).toContain('project "Repo"');
    expect(w.pm.phoneName('pm')).toBe('PM: Repo');
    w.projects[1].pms = ['pm', 'two'];
    expect(w.pm.phoneName('pm')).toBe('PM: Repo · Runner');
    w.cards.get('pm')!.name = 'PM: Repo 2';
    expect(w.pm.phoneName('pm')).toBe('PM: Repo 2');
    w.cards.get('pm')!.name = 'PM: Repo';
    expect(w.pm.phoneName('pm')).toBe('PM: Repo');
  });

  it('...and again once the user has cleared it: what it had read is gone with the rest', () => {
    const w = world();
    read(w, { playbook: true });
    expect(w.pm.context('pm')).toBeUndefined();
    w.pm.cleared('pm');
    expect(w.pm.context('pm')).toContain('read_job');
  });

  it('a tool that is refused says in the log which of its two checks failed, and whose session it was (issue 2302)', async () => {
    const warn = vi.fn();
    const w = world({ log: { ...log, warn } as unknown as Logger });
    expect(reason(await begin(w, JOB, 's-gone'))).toContain('this session is not a PM');
    expect(warn).toHaveBeenLastCalledWith('pm: start_job was refused, because no card has that session', { sessionId: 's-gone' });
    w.cards.set('plain', { providerId: 'claude-code', name: 'P', folder: '/repo' });
    w.live.set('s-plain', 'plain');
    expect(reason(await begin(w, JOB, 's-plain'))).toContain('this session is not a PM');
    expect(warn).toHaveBeenLastCalledWith('pm: start_job was refused, because the card of that session is not a PM', { sessionId: 's-plain', cardId: 'plain' });
    expect(warn).toHaveBeenCalledTimes(2);
    expect((await begin(w)).ok).toBe(true);
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe('a job is a message (issue 2254)', () => {
  it('puts the work on the board in the words of the user, with the settings that apply', async () => {
    const w = world();
    w.settings.mergePolicy = 'leave-branch';
    const said = told(await begin(w, { words: 'Do tickets 12 and 13', instruction: ' wait for me  before you merge ' }));
    expect(said).toContain('This is job 1 on the board now');
    expect(said).toContain('add_items (job 1)');
    expect(said).toContain('leave the finished work on its branch');
    const job = w.records.get('pm')?.job;
    expect(job).toMatchObject({
      no: 1,
      text: 'Do tickets 12 and 13',
      instruction: 'wait for me before you merge',
      folder: '/repo',
      project: { id: 'p', name: 'Repo' },
      state: 'running',
      items: [],
    });
    // the user, unless it says otherwise: step 16 puts another asker there
    expect(job).not.toHaveProperty('by');
    expect(job?.noCi).toBeUndefined();
    expect(w.pushed.at(-1)?.record?.job?.id).toBe(job?.id);
    expect(w.copies.at(-1)?.id).toBe(job?.id);
    // nothing is sent to it: it asked, and this is the answer
    expect(w.told).toEqual([]);
  });

  it('a second one goes on the board while the first runs, and each has its own items', async () => {
    const w = await running();
    const said = told(await begin(w, { words: 'Also make the export faster' }));
    expect(said).toContain('This is job 2');
    expect(said).toContain('Open beside it: job 1 ("Do tickets 12 and 13")');
    const jobs = () => openJobs(w.records.get('pm'));
    expect(jobs().map((j) => [j.no, j.text, j.items.length])).toEqual([
      [1, 'Do tickets 12 and 13', 2],
      [2, 'Also make the export faster', 0],
    ]);
    // two are open: which one has to be said
    expect(reason(w.pm.addItems('s-pm', { items: [{ title: 'Export' }] }))).toContain('say which job');
    expect(reason(w.pm.addItems('s-pm', { job: 9, items: [{ title: 'Export' }] }))).toContain('no job 9');
    // an id is one item's among all of them, so that the other tools need no job
    expect(reason(w.pm.addItems('s-pm', { job: 2, items: [{ id: '12', title: 'Export' }] }))).toContain('12');
    expect(w.pm.addItems('s-pm', { job: 2, items: [{ id: 'export', title: 'Export' }] })).toMatchObject({ ok: true, value: { total: 1 } });
    worker(w, 'w1', '12');
    worker(w, 'w2', 'export');
    expect(w.pm.setItemStage('s-w2', { stage: 'QA' })).toMatchObject({ value: { id: 'export', stage: 'QA' } });
    expect(w.pm.updateItem('s-pm', { item: 'export', pr: 'https://x.test/2' })).toMatchObject({ ok: true });
    expect(jobs()[1].items[0]).toMatchObject({ stage: 'QA', pr: 'https://x.test/2' });
    expect(jobs()[0].items[0]).toMatchObject({ stage: 'Working' });
    const board = read(w);
    expect(board).toContain('2 of the 2 jobs on the board are open');
    expect(board).toContain('Job 1, running');
    expect(board).toContain('Job 2, running');
  });

  it('one job ends beside another: it has its own last word, and goes to the past ones after its report', async () => {
    let reported: (() => void) | undefined;
    const w = await running({
      tell: (_c, _t, onSent) => {
        reported = onSent;
        return true;
      },
    });
    await begin(w, { words: 'The second' });
    w.pm.addItems('s-pm', { job: 2, items: [{ id: 'x', title: 'X' }] });
    const last = w.pm.endItem('s-pm', { item: 'x', ending: 'done' });
    expect(last).toMatchObject({ ok: true, value: { open: 0, finished: true, report: 'now', ask: expect.stringContaining('job 2') as string } });
    expect(openJobs(w.records.get('pm')).map((j) => j.no)).toEqual([1]);
    // until its report is said it stays where the user can see it
    expect(w.records.get('pm')?.past).toEqual([]);
    nextTurn(w);
    expect(w.records.get('pm')?.past.map((j) => j.no)).toEqual([2]);
    expect(w.records.get('pm')?.job?.no).toBe(1);
    expect(reported).toBeUndefined();
  });

  it('the number of a job from 0.8.167 is still the project’s after a second job has begun', async () => {
    const old = async (state: 'running' | 'finished', atOnce = 2) => {
      const w = await running({}, atOnce);
      const r = w.records.get('pm')!;
      delete r.atOnce;
      delete r.job!.no;
      r.job!.atOnce = atOnce;
      r.job!.state = state;
      w.settings.atOnce = 5;
      return w;
    };
    const atOnce = (w: World): number => projectAtOnce(w.records.get('pm'), w.settings);
    const w = await old('running');
    expect(atOnce(w)).toBe(2);
    expect((await begin(w, { words: 'The second' })).ok).toBe(true);
    expect(openJobs(w.records.get('pm')).map((j) => j.no)).toEqual([1, 2]);
    expect(atOnce(w)).toBe(2);
    expect(read(w)).toMatch(/Worker sessions at once[^\n]*2/);
    // over again and one more: it is on the record, and stays
    expect((await begin(w, { words: 'The third' })).ok).toBe(true);
    expect(atOnce(w)).toBe(2);
    // one that is over says nothing about the project: Settings does
    const over = await old('finished');
    expect((await begin(over, { words: 'The next' })).ok).toBe(true);
    expect(over.records.get('pm')).not.toHaveProperty('atOnce');
    expect(atOnce(over)).toBe(5);
  });

  it('two that are asked for at the same moment are two jobs', async () => {
    const w = world();
    const both = await Promise.all([begin(w), begin(w, { words: 'Another' })]);
    expect(both.map((r) => r.ok)).toEqual([true, true]);
    expect(openJobs(w.records.get('pm')).map((j) => j.no)).toEqual([1, 2]);
  });

  it('a job from before jobs had numbers gets one as soon as there are two', async () => {
    const w = await running();
    const old = structuredClone(w.records.get('pm')!);
    delete old.job!.no;
    w.records.set('pm', old);
    // alone it is "the job", as it was
    expect(read(w)).toContain('The job, running');
    expect(w.pm.updateItem('s-pm', { item: '12', title: 'Renamed' }).ok).toBe(true);
    expect(told(await begin(w, { words: 'Next' }))).toContain('This is job 2');
    expect(openJobs(w.records.get('pm')).map((j) => j.no)).toEqual([1, 2]);
  });

  it('a one-off instruction is said later too, changed and taken back, on that job alone', async () => {
    const w = await running();
    await begin(w, { words: 'The second' });
    expect(told(await w.pm.updateJob('s-pm', { job: 2, instruction: 'show me first' }))).toContain('show me first');
    expect(openJobs(w.records.get('pm')).map((j) => j.instruction)).toEqual([undefined, 'show me first']);
    expect(read(w)).toContain('One-off instruction, for this job only: show me first');
    await w.pm.updateJob('s-pm', { job: 2, instruction: '' });
    expect(openJobs(w.records.get('pm'))[1]).not.toHaveProperty('instruction');
    expect(told(await w.pm.updateJob('s-pm', { job: 2 }))).toContain('REFUSED');
    expect(told(await w.pm.updateJob('s-pm', { job: 2, instruction: 'x'.repeat(5000) }))).toContain('REFUSED');
  });

  it('the pause is the project’s: a new job begins under it, and every job goes on together', async () => {
    const w = await running();
    expect(w.pm.control('pm', 'pause')).toMatchObject({ ok: true });
    expect(told(await begin(w, { words: 'While paused' }))).toContain('Start none of them yet');
    w.pm.addItems('s-pm', { job: 2, items: [{ id: 'x', title: 'X' }] });
    expect(w.pm.admit('pm', { item: 'x' }, 0, () => false).ok).toBe(false);
    await w.pm.control('pm', 'resume');
    expect(openJobs(w.records.get('pm')).map((j) => j.state)).toEqual(['running', 'running']);
    expect(w.pm.admit('pm', { item: 'x' }, 0, () => false).ok).toBe(true);
  });

  it('the template is a copy: a later edit in Settings does not reach the job', async () => {
    const w = await running();
    w.settings.stageTemplates[0].stages[1] = 'Changed';
    expect(w.records.get('pm')?.job?.template.stages[1]).toBe('Working');
  });

  it('a repository with no CI, or one that cannot be read, waits for the user instead of merging', async () => {
    const w = world();
    w.ci = false;
    expect(told(await begin(w))).toContain('wait for the user to merge it');
    expect(w.records.get('pm')?.job?.noCi).toBe(true);
    const broken = world({ hasCi: () => Promise.reject(new Error('x')), projectOf: () => Promise.reject(new Error('x')) });
    expect((await begin(broken)).ok).toBe(true);
    expect(broken.records.get('pm')?.job?.noCi).toBe(true);
  });

  it('refuses, and puts nothing on the board, when the caller or the words will not do', async () => {
    const cases: [(w: World) => void, Record<string, unknown>, string][] = [
      [() => {}, { words: '  ' }, 'in the words they typed'],
      [() => {}, {}, 'in the words they typed'],
      [() => {}, { words: 'x'.repeat(20_001) }, 'too long'],
      [() => {}, { words: `a${String.fromCharCode(27)}[2J` }, 'control characters'],
      [() => {}, { ...JOB, instruction: 7 }, 'one line'],
      [(w) => w.live.clear(), JOB, 'this session is not a PM'],
      [(w) => w.roles.clear(), JOB, 'this session is not a PM'],
    ];
    for (const [arrange, args, want] of cases) {
      const w = world();
      arrange(w);
      expect(told(await begin(w, args))).toContain(want);
      expect(w.records.size, want).toBe(0);
    }
  });

  it('a card that is no PM any more once git has answered gets no job', async () => {
    const w: World = world({
      hasCi: () => {
        w.roles.clear();
        return Promise.resolve(true);
      },
    });
    expect((await begin(w)).ok).toBe(false);
    expect(w.records.size).toBe(0);
  });

  it('a board that opens a job for every message is stopped at a number', async () => {
    const w = world();
    for (let i = 0; i < OPEN_JOBS_MAX; i++) expect((await begin(w)).ok).toBe(true);
    expect(told(await begin(w))).toContain('jobs are open already');
  });

  it('a job that is the only one leaves the board too once it is reported, and can still be asked about', async () => {
    const w = await running();
    const first = w.records.get('pm')?.job?.id;
    w.pm.endItem('s-pm', { item: '12', ending: 'done' });
    w.pm.endItem('s-pm', { item: '13', ending: 'done' });
    // ended, and not reported yet
    expect(w.records.get('pm')?.job).toMatchObject({ id: first, state: 'finished' });
    nextTurn(w);
    expect(w.records.get('pm')?.job).toBeUndefined();
    expect(w.records.get('pm')?.past.map((j) => j.id)).toEqual([first]);
    // a conversation that was cleared knows of it only from here
    expect(read(w)).toContain('The board is empty');
    expect(read(w)).toMatch(/last job that finished[^]*\[12\][^]*ended done/);
    expect((await begin(w, { words: 'More' })).ok).toBe(true);
    expect(w.records.get('pm')?.job).toMatchObject({ text: 'More', no: 2 });
    expect(w.records.get('pm')?.past.map((j) => j.id)).toEqual([first]);
  });
});

describe('a PM that nobody has written to', () => {
  const idle = (): World => {
    const w = world();
    w.live.clear();
    delete w.cards.get('pm')!.begun;
    return w;
  };

  it('is idle until its first message, which starts it with the settings for PMs', () => {
    const w = idle();
    expect(w.pm.isIdle('pm')).toBe(true);
    const made = w.pm.firstMessage('pm', ' Do tickets 12 and 13 \r\n');
    if (!made.ok) throw new Error(made.message);
    const held = w.pm.peek(made.startId, '/anywhere', 'pm');
    expect(held).toMatchObject({ prompt: 'Do tickets 12 and 13', ai: 'claude-code', settings: { model: 'opus', effort: 'high' } });
    // another card cannot take it
    expect(w.pm.peek(made.startId, '/repo', 'other')).toBeUndefined();
    expect(w.pm.claim(made.startId)).toBe(true);
    expect(w.pm.peek(made.startId, '/repo', 'pm')).toBeUndefined();
    expect(w.pm.began(made.startId, 'pm', true, [])).toBe(true);
    // spent; and a message is no job by itself
    expect(w.pm.began(made.startId, 'pm', true, [])).toBe(false);
    expect(w.records.size).toBe(0);
  });

  it('is not idle once it runs, has had a conversation, or has work on its board', async () => {
    const w = idle();
    w.live.set('s-pm', 'pm');
    expect(w.pm.isIdle('pm')).toBe(false);
    expect((await begin(w)).ok).toBe(true);
    w.live.clear();
    expect(w.pm.isIdle('pm')).toBe(false);
    const talked = idle();
    talked.cards.get('pm')!.begun = true;
    expect(talked.pm.isIdle('pm')).toBe(false);
    expect(talked.pm.firstMessage('pm', 'x')).toMatchObject({ ok: false, reason: 'already-started' });
  });

  it('refuses what is no message, and a card that is no PM', () => {
    const w = idle();
    expect(w.pm.firstMessage('pm', '  ')).toMatchObject({ reason: 'no-text' });
    expect(w.pm.firstMessage('pm', 'x'.repeat(20_001))).toMatchObject({ reason: 'bad-request' });
    expect(w.pm.firstMessage('pm', `a${String.fromCharCode(27)}[2J`)).toMatchObject({ reason: 'bad-request' });
    expect(w.pm.firstMessage('pm', 7)).toMatchObject({ reason: 'bad-request' });
    expect(w.pm.firstMessage('nobody', 'x')).toMatchObject({ reason: 'not-a-pm' });
  });

  it('a message that did not go in comes back to the window; one that nobody started is forgotten', () => {
    const w = idle();
    const made = w.pm.firstMessage('pm', 'Do it');
    if (!made.ok) throw new Error(made.message);
    w.pm.began(made.startId, 'pm', false, []);
    expect(w.pushed.at(-1)).toEqual({ cardId: 'pm', record: { cardId: 'pm', past: [] }, notSent: 'Do it' });
    const again = w.pm.firstMessage('pm', 'Do it');
    if (!again.ok) throw new Error(again.message);
    w.now += FIRST_MESSAGE_TTL_MS + 1;
    expect(w.pm.peek(again.startId, '/repo', 'pm')).toBeUndefined();
    expect(w.pm.claim('nope')).toBe(false);
  });

  it('takes one first message: a second is refused while a start is pending, and free again once that came to nothing', () => {
    const w = idle();
    const send = () => w.pm.firstMessage('pm', 'Do it');
    const made = send();
    if (!made.ok) throw new Error(made.message);
    expect(send()).toMatchObject({ ok: false, reason: 'starting' });
    expect(w.pm.peek(made.startId, '/repo', 'pm')?.prompt).toBe('Do it');
    // its session could not be started
    w.pm.startAnswered(made.startId);
    expect(w.pm.peek(made.startId, '/repo', 'pm')).toBeUndefined();
    const next = send();
    if (!next.ok) throw new Error(next.message);
    // it runs, and the words follow once its model is set: the answer to the window takes nothing away
    w.pm.claim(next.startId);
    w.pm.startAnswered(next.startId);
    expect(send()).toMatchObject({ ok: false, reason: 'starting' });
    expect(w.pm.began(next.startId, 'pm', true, [])).toBe(true);
    // one that the window never started does not hold the PM up for long
    const lost = idle();
    expect(lost.pm.firstMessage('pm', 'x').ok).toBe(true);
    lost.now += FIRST_MESSAGE_TTL_MS + 1;
    expect(lost.pm.firstMessage('pm', 'x').ok).toBe(true);
  });
});

describe('what a PM session may start', () => {
  const none = (): boolean => false;

  it('the cap: at it the start is refused with a sentence, and the number can be changed', async () => {
    const w = await running({}, 2);
    expect(w.pm.admit('pm', { item: '12' }, 1, none)).toMatchObject({ ok: true, value: { atOnce: 2, item: { id: '12', purpose: 'work' } } });
    expect(reason(w.pm.admit('pm', { item: '12' }, 2, none))).toBe(
      'you have 2 worker sessions running, and you may have 2 at once, for all your jobs together. Wait until one ' +
        'has reported, then start this one. The user can change the number'
    );
    expect(w.pm.setAtOnce('pm', 3)).toEqual({ ok: true });
    expect(w.pm.admit('pm', { item: '12' }, 2, none).ok).toBe(true);
  });

  it('each project has its own number', async () => {
    const w = await running({}, 1);
    w.cards.set('pm2', { providerId: 'claude-code', name: 'Two', folder: '/repo' });
    w.roles.add('pm2');
    expect(w.pm.admit('pm', { item: '12' }, 1, none).ok).toBe(false);
    // no job of its own: the setting, and no item is asked for
    expect(w.pm.admit('pm2', {}, 4, none)).toMatchObject({ ok: true, value: { atOnce: 5 } });
    expect(w.pm.admit('pm2', {}, 5, none).ok).toBe(false);
    expect(reason(w.pm.admit('pm2', { item: '12' }, 0, none))).toContain('no job is open');
  });

  it('a running job needs the item: one that is there, open, and not being worked on', async () => {
    const w = await running();
    expect(reason(w.pm.admit('pm', {}, 0, none))).toContain('say which item');
    expect(reason(w.pm.admit('pm', { item: '99' }, 0, none))).toContain('Its items are: 12, 13');
    expect(reason(w.pm.admit('pm', { item: '12', purpose: 'nap' }, 0, none))).toContain('work, review');
    worker(w, 'w1', '12');
    expect(reason(w.pm.admit('pm', { item: '12' }, 1, (c) => c === 'c-w1'))).toContain('"w1" is still on item "12"');
    // a reviewer may join it, and a new worker may follow one that has reported or stopped
    expect(w.pm.admit('pm', { item: '12', purpose: 'review' }, 1, (c) => c === 'c-w1').ok).toBe(true);
    expect(w.pm.admit('pm', { item: '12' }, 1, none).ok).toBe(true);
    w.pm.endItem('s-pm', { item: '12', ending: 'cancelled', reason: 'x' });
    expect(reason(w.pm.admit('pm', { item: '12' }, 0, none))).toContain('already ended (cancelled)');
  });

  it('hands over the defaults and the mode the job runs with', async () => {
    const w = await running();
    w.settings.worker = { model: 'haiku', effort: '' };
    w.settings.workerMode = 'plan';
    expect(w.pm.admit('pm', { item: '12' }, 0, none)).toMatchObject({
      value: { worker: { model: 'haiku', effort: '' }, light: { model: 'sonnet', effort: 'medium' }, mode: 'plan' },
    });
  });

  it('the number is the project’s: it stands before there is a job, and for the next one', async () => {
    const w = world();
    expect(w.pm.setAtOnce('nobody', 3)).toMatchObject({ reason: 'not-a-pm' });
    expect(w.pm.setAtOnce('pm', 'x')).toMatchObject({ reason: 'bad-request' });
    expect(w.pm.setAtOnce('pm', 3)).toEqual({ ok: true });
    await begin(w);
    w.pm.addItems('s-pm', { items: [{ id: 'a', title: 'A' }] });
    expect(w.pm.admit('pm', { item: 'a' }, 3, none).ok).toBe(false);
    // Settings has the number of a project nobody changed it for
    const plain = world();
    plain.settings.atOnce = 1;
    expect(plain.pm.admit('pm', {}, 1, none).ok).toBe(false);
  });

  it('a worker session gets its task, the brief, its item, the stages and how to report', async () => {
    const w = await running();
    const a = w.pm.admit('pm', { item: '12' }, 0, none);
    if (!a.ok) throw new Error(a.reason);
    const words = w.pm.workerPromptFor('pm', a.value, 'Runner', 'Fix the thing');
    expect(words).toEqual({ prompt: words.prompt });
    const text = words.prompt;
    expect(text.startsWith('Fix the thing\n\n')).toBe(true);
    expect(text).toContain('THE BRIEF');
    expect(text).toContain('Item: 12, "First"');
    expect(text).toContain('Queued > Working > QA > PR > Done');
    expect(text).toContain('set_item_stage');
    expect(text).toContain('report_to_pm');
  });
});

describe('the tools', () => {
  it('a worker session moves its own item, and the board hears it', async () => {
    const w = await running();
    worker(w, 'w1', '12');
    expect(item(w, '12')?.stage).toBe('Working');
    const pushes = w.pushed.length;
    expect(w.pm.setItemStage('s-w1', { stage: 'qa' })).toEqual({ ok: true, value: { id: '12', stage: 'QA', moved: true } });
    expect(item(w, '12')?.stage).toBe('QA');
    expect(item(w, '13')?.stage).toBe('Queued');
    expect(w.pushed).toHaveLength(pushes + 1);
    // back again is fine, and saying the same thing twice is not a change
    expect(w.pm.setItemStage('s-w1', { stage: 'Working' })).toMatchObject({ value: { moved: true } });
    expect(w.pm.setItemStage('s-w1', { stage: 'Working' })).toMatchObject({ value: { moved: false } });
    expect(w.pushed).toHaveLength(pushes + 2);
  });

  // nobody is asked before a stage is set, so this is the only guard (issue 2172)
  it('a session at work on the item moves it, until it reports, and never to the last stage', async () => {
    const states = new Map<string, string>();
    const w = await running({ stateOf: (id) => states.get(id) ?? 'working' });
    worker(w, 'w1', '12');
    expect(reason(w.pm.setItemStage('s-w1', { stage: 'Done' }))).toContain('the PM ends it');
    expect(item(w, '12')).toMatchObject({ stage: 'Working' });
    // it has reported, and a reviewer is on the item
    states.set('c-w1', 'done');
    const a = w.pm.admit('pm', { item: '12', purpose: 'review', folder: '/wt/w1' }, 0, () => false);
    if (!a.ok) throw new Error(a.reason);
    w.cards.set('r1', { providerId: 'claude-code', name: 'r1', folder: '/wt/w1', startedBy: { cardId: 'pm' } });
    w.live.set('s-r1', 'r1');
    w.pm.workerBegan('pm', a.value, 'r1', 'r1');
    expect(reason(w.pm.setItemStage('s-w1', { stage: 'PR' }))).toBe(
      'you have reported, so the PM moves the item; if it sends you more work you can again'
    );
    expect(item(w, '12')).toMatchObject({ stage: 'Working' });
    expect(w.pm.setItemStage('s-r1', { stage: 'QA' })).toMatchObject({ value: { stage: 'QA', moved: true } });
    expect(w.pm.setItemStage('s-r1', { stage: 'Done' }).ok).toBe(false);
    expect(item(w, '12')).toMatchObject({ stage: 'QA' });
    // the PM session moves any item, whoever works on it
    expect(w.pm.updateItem('s-pm', { item: '12', stage: 'Working' }).ok).toBe(true);
  });

  it('goes on moving while its PM session is on another AI', async () => {
    const w = await running();
    worker(w, 'w1', '12');
    w.cards.get('pm')!.providerId = 'other';
    expect(w.pm.setItemStage('s-w1', { stage: 'QA' })).toMatchObject({ value: { stage: 'QA', moved: true } });
  });

  it('a start that was slow does not land on the next job’s item of the same id', async () => {
    const w = await running();
    const a = w.pm.admit('pm', { item: '12' }, 0, () => false);
    w.pm.endItem('s-pm', { item: '12', ending: 'cancelled', reason: 'x' });
    w.pm.endItem('s-pm', { item: '13', ending: 'cancelled', reason: 'x' });
    nextTurn(w);
    await begin(w);
    w.pm.addItems('s-pm', { items: [{ id: '12', title: 'Another' }] });
    if (a.ok) w.pm.workerBegan('pm', a.value, 'c-late', 'late');
    expect(item(w, '12')).toMatchObject({ title: 'Another', stage: 'Queued', sessions: [] });
  });

  it('a stage name the job does not have is refused, with the list', async () => {
    const w = await running();
    worker(w, 'w1', '12');
    expect(reason(w.pm.setItemStage('s-w1', { stage: 'Testing' }))).toContain('Its stages are: Queued, Working, QA, PR, Done');
  });

  it('the wrong role is refused in a plain sentence', async () => {
    const w = await running();
    worker(w, 'w1', '12');
    w.cards.set('plain', { providerId: 'claude-code', name: 'P', folder: '/repo' });
    w.live.set('s-plain', 'plain');
    for (const tool of ['addItems', 'updateItem', 'endItem', 'readJob'] as const) {
      expect(reason(w.pm[tool]('s-plain', {}))).toContain('this session is not a PM');
      expect(reason(w.pm[tool]('s-w1', {}))).toContain('this session is not a PM');
      expect(reason(w.pm[tool]('nobody', {}))).toContain('this session is not a PM');
    }
    expect(reason(w.pm.setItemStage('s-pm', { stage: 'QA' }))).toContain('update_item');
    expect(reason(w.pm.setItemStage('s-plain', { stage: 'QA' }))).toContain('not started by a PM');
    // started by an ordinary session, or by a PM session for no item
    w.cards.set('c-x', { providerId: 'claude-code', name: 'X', folder: '/wt', startedBy: { cardId: 'pm' } });
    w.live.set('s-x', 'c-x');
    expect(reason(w.pm.setItemStage('s-x', { stage: 'QA' }))).toContain('not working on an item');
  });

  it('an empty board: read_job says so, and the others say how to begin', () => {
    const w = world();
    expect(read(w)).toContain('The board is empty');
    for (const tool of ['addItems', 'updateItem', 'endItem'] as const) {
      expect(reason(w.pm[tool]('s-pm', { items: [{ title: 'x' }], item: '12', title: 'x' }))).toContain('start_job');
    }
  });

  // nobody is asked before these tools run (issue 2172), so this is the only guard
  it('the tools that do not ask reach the caller’s own job and item, and no other', async () => {
    const w = await running();
    worker(w, 'w1', '12');
    w.cards.set('pm2', { providerId: 'claude-code', name: 'Second', folder: '/repo' });
    w.live.set('s-pm2', 'pm2');
    w.roles.add('pm2');
    expect((await begin(w, { words: 'The second job' }, 's-pm2')).ok).toBe(true);
    w.pm.addItems('s-pm2', { items: [{ id: '77', title: 'Theirs' }] });
    const first = structuredClone(w.records.get('pm'));
    const second = structuredClone(w.records.get('pm2'));

    // another PM session's item
    expect(reason(w.pm.updateItem('s-pm2', { item: '12', stage: 'QA' }))).toContain('12');
    expect(reason(w.pm.updateItem('s-pm', { item: '77', title: 'Mine now' }))).toContain('77');
    const read = w.pm.readJob('s-pm2', {});
    expect(read).toMatchObject({ ok: true, value: { text: expect.stringContaining('Theirs') as string } });
    expect(JSON.stringify(read)).not.toContain('Do tickets 12 and 13');
    // a worker session names no item: whatever it adds, it is its own that moves
    expect(w.pm.setItemStage('s-w1', { stage: 'QA', item: '13' })).toMatchObject({ value: { id: '12', moved: true } });
    expect(item(w, '13')).toEqual(first?.job?.items.find((i) => i.id === '13'));
    expect(w.records.get('pm2')).toEqual(second);
    // nobody was asked how a command went, whoever says so
    for (const caller of ['s-pm', 's-w1', 's-pm2', 'nobody']) {
      expect(w.pm.commandResult(caller, { outcome: 'done' }).ok).toBe(false);
    }
  });

  it('ending the last item finishes the job', async () => {
    const w = await running();
    expect(w.pm.endItem('s-pm', { item: '12', ending: 'done' })).toMatchObject({ value: { open: 1, finished: false } });
    expect(w.pm.endItem('s-pm', { item: '13', ending: 'cancelled', reason: 'not wanted' })).toMatchObject({
      value: { open: 0, finished: true, report: 'now', item: { ending: { kind: 'cancelled', reason: 'not wanted' } } },
    });
    expect(w.records.get('pm')?.job?.state).toBe('finished');
  });

  it('read_job says of an item where something broke that it is stuck, not that it waits (issue 2341)', async () => {
    const w = await running();
    w.pm.updateItem('s-pm', { item: '13', needs_you: 'The folder it needs is gone: /wt/13. Nothing was started for it.' });
    const got = w.pm.readJob('s-pm', {});
    expect(got.ok ? got.value.text : '').toContain('- [13] Second: at Queued; no worker session yet; STUCK UNTIL THE USER ACTS: The folder it needs is gone: /wt/13.');
  });

  it('read_job says what stands, and gives the playbook only when asked', async () => {
    const w = await running();
    worker(w, 'w1', '12');
    worker(w, 'r1', '12', 'review');
    w.pm.updateItem('s-pm', { item: '12', pr: 'https://x.test/1', needs_you: 'pick a colour' });
    const got = w.pm.readJob('s-pm', {});
    const text = got.ok ? got.value.text : '';
    expect(text).toContain('Do tickets 12 and 13');
    expect(text).toContain('- [12] First: at Working; worker session "w1" (working); reviewer "r1" (working); PR https://x.test/1; WAITING FOR THE USER: pick a colour');
    expect(text).toContain('- [13] Second: at Queued; no worker session yet');
    expect(text).toContain('2 items, 2 still open');
    expect(text).toContain('Worker sessions at once, for all jobs together: 5');
    expect(text).not.toContain('THE PLAYBOOK');
    const long = w.pm.readJob('s-pm', { playbook: true });
    expect(long.ok && long.value.text).toContain('THE PLAYBOOK');
  });

  it('a user in a worker session is noted once, and the PM session is told to leave it alone', async () => {
    let state = 'working';
    const w = await running({ stateOf: () => state });
    worker(w, 'w1', '12');
    const told = (): string => {
      const got = w.pm.readJob('s-pm', {});
      return got.ok ? got.value.text : '';
    };
    const mark = () => item(w, '12')?.sessions[0].youAt;
    w.pushed.length = 0;
    w.pm.heard('c-w1', { session: 's-pm' });
    w.pm.heard('pm', 'user'); // the PM session is nobody's worker session
    w.pm.heard('nobody', 'user');
    expect(w.pushed).toEqual([]);
    w.pm.heard('c-w1', 'user');
    w.now += 1000;
    w.pm.heard('c-w1', 'user');
    expect(w.pushed).toHaveLength(1);
    expect(mark()).toBe('2026-12-22T10:00:00.000Z');
    expect(told()).toContain('THE USER IS IN "w1"');
    // it reported, then the user wrote: it may never report again
    state = 'done';
    expect(told()).toContain('messaged "w1" last, and its report may not take that in');
    state = 'closed';
    expect(told()).not.toContain('messaged');
    // another session's message does not take the user out of it; the PM session's does
    w.pm.heard('c-w1', { session: 's-other' });
    expect(mark()).toBeDefined();
    w.pm.heard('c-w1', { session: 's-pm' });
    expect(mark()).toBeUndefined();
    w.pm.heard('c-w1', 'user');
    w.pm.heard('c-w1', { report: 'done' });
    expect(mark()).toBeUndefined();
    expect(w.pushed).toHaveLength(4);
  });

  it('a worker session is the user\'s while they wrote to it last, on an item or not (issue 2377)', async () => {
    const yours: [string, boolean][] = [];
    const w = await running({ yours: (cardId, on) => void yours.push([cardId, on]) });
    worker(w, 'w1', '12');
    const last = (): [string, boolean] | undefined => yours.at(-1);
    w.pm.heard('c-w1', 'user');
    expect(last()).toEqual(['c-w1', true]);
    w.pm.heard('c-w1', { session: 's-other' });
    expect(last()).toEqual(['c-w1', true]);
    w.pm.heard('c-w1', { session: 's-pm' });
    expect(last()).toEqual(['c-w1', false]);
    // it is asleep, or was: the PM is named by nothing but having started it
    w.pm.heard('c-w1', 'user');
    w.pm.heard('c-w1', 'starter');
    expect(last()).toEqual(['c-w1', false]);
    // the user wrote while it worked: its report may not take that in
    w.pm.heard('c-w1', 'user', true);
    w.pm.heard('c-w1', { report: 'done' });
    expect(last()).toEqual(['c-w1', true]);
    // one on no item is marked too, and a session nobody started is not
    w.cards.set('c-loose', { ...w.cards.get('c-w1')!, name: 'loose' });
    w.pm.heard('c-loose', 'user');
    expect(last()).toEqual(['c-loose', true]);
    const n = yours.length;
    w.pm.heard('pm', 'user');
    expect(yours).toHaveLength(n);
  });

  it('something breaking underneath is an answer, never a throw', async () => {
    const w = await running({
      copy: () => {
        throw new Error('disk');
      },
    });
    // the copy failing costs nothing
    expect(w.pm.updateItem('s-pm', { item: '12', stage: 'QA' }).ok).toBe(true);
    const broken = world({
      cardIdFor: () => {
        throw new Error('x');
      },
    });
    expect(reason(broken.pm.readJob('s-pm', {}))).toContain('could not read or change');
  });
});

describe('project rules (issue 2145)', () => {
  const none = (): boolean => false;
  const RULES: ProjectRules = { ...NO_RULES, startCommand: '/start-ticket {item}', playbook: 'OUR PLAYS', workerBrief: 'OUR BRIEF' };
  const withRules = async (rules: ProjectRules | null, over: Partial<PmSessionsDeps> = {}): Promise<World & { said: string }> => {
    const w = world(over);
    w.rules = rules;
    const r = await begin(w);
    if (!r.ok) throw new Error(r.reason);
    return Object.assign(w, { said: r.value.text });
  };
  const admit = (w: World, item: string, purpose?: string) => w.pm.admit('pm', { item, ...(purpose ? { purpose } : {}) }, 0, none);
  const job = (w: World): Job => w.records.get('pm')!.job!;

  it("the project's texts follow the playbook and the worker brief, read when they are used", async () => {
    const w = await withRules({ ...RULES, startCommand: '' });
    expect(job(w).start).toBeUndefined();
    const book = read(w, { playbook: true });
    expect(book.indexOf('THE PLAYBOOK')).toBeLessThan(book.indexOf('OUR PLAYS'));
    expect(book).not.toContain('OUR BRIEF');
    w.pm.addItems('s-pm', { items: [{ id: '12', title: 'First' }] });
    const a = admit(w, '12');
    if (!a.ok) throw new Error(a.reason);
    const words = w.pm.workerPromptFor('pm', a.value, 'Runner', 'Fix it');
    expect(words.prompt).toContain('THE BRIEF');
    expect(words.prompt).toContain('OUR BRIEF');
    expect(words.standing).toBeUndefined();
    w.rules = { ...RULES, playbook: 'NEW PLAYS' };
    expect(read(w, { playbook: true })).toContain('NEW PLAYS');
  });

  it('a start command is the whole first message, and everything else is kept apart from it', async () => {
    const w = await withRules(RULES);
    expect(job(w).start).toEqual({ command: '/start-ticket {item}' });
    expect(w.said).toContain('Start command: /start-ticket {item}.');
    expect(w.said).toContain('Merge policy: the start command decides.');
    expect(w.said).not.toContain('merges it once its CI checks are green');
    w.pm.addItems('s-pm', { items: [{ id: '12', title: 'First', link: 'https://x.test/12' }] });
    const a = admit(w, '12');
    if (!a.ok) throw new Error(a.reason);
    expect(a.value).toMatchObject({ command: '/start-ticket 12', item: { id: '12' } });
    expect(a.value.inMain).toBeUndefined();
    const words = w.pm.workerPromptFor('pm', a.value, 'Runner', 'Mind the cache');
    expect(words.prompt).toBe('/start-ticket 12');
    expect(words.command).toBe('start-ticket');
    for (const part of ['`/start-ticket 12`', 'Item: 12, "First" (https://x.test/12)', 'set_item_stage', 'Queued > Working', 'OUR BRIEF', 'Mind the cache', 'report_to_pm EXACTLY ONCE']) {
      expect(words.standing).toContain(part);
    }
    // the brief it replaces, and words that point at a task that is not there
    expect(words.standing).not.toContain('THE BRIEF');
    expect(words.standing).not.toContain('task above');
  });

  // issue 2344
  it("the AI in the project's rules is the job's worker default, and said to the PM by its name", async () => {
    const aiId = (name: string): string | undefined => (name === 'Codex' ? 'codex-1' : undefined);
    const aiName = (id: string): string => (id === 'codex-1' ? 'Codex' : id);
    const w = await withRules({ ...NO_RULES, workerAi: 'Codex' }, { aiId, aiName });
    expect(job(w).overrides).toEqual({ workerAi: 'codex-1' });
    expect(w.said).toContain('Worker default: Codex, its default model and effort. Pass "ai" set to "Codex" at every start that is to use it.');
    // the rule is about the worker sessions of the project, so it is the light option's too
    expect(w.said).toContain('Light option, for routine items: Codex, its default model and effort. Pass it yourself, with "ai" set to "Codex".');
    expect(job(await withRules({ ...NO_RULES, workerAi: 'Gone' }, { aiId, aiName })).overrides).toEqual({ workerAi: 'Gone' });
  });

  // issue 2248
  it("the project's choices are the job's from its start, and Settings has the rest", async () => {
    const rules: ProjectRules = { ...NO_RULES, mergePolicy: 'open-pr', qaMode: 'self' };
    const w = await withRules(rules);
    expect(w.settings.mergePolicy).toBe('merge-on-green');
    expect(job(w).overrides).toEqual({ mergePolicy: 'open-pr', qa: { mode: 'self', maxRounds: 3 } });
    expect(effectivePolicy(w.settings, job(w))).toMatchObject({ mergePolicy: 'open-pr', whenDone: 'close-remove' });
    expect(w.said).not.toContain('merges it once its CI checks are green');
    // the file moves with every pull: that changes no job that runs
    w.rules = { ...rules, mergePolicy: 'merge-on-green' };
    expect(effectivePolicy(w.settings, job(w)).mergePolicy).toBe('open-pr');
    expect(job(await withRules(NO_RULES)).overrides).toEqual({});
  });

  it('the template its last job had before the update counts while the rules name none (issue 2260)', async () => {
    const start = async (rules: ProjectRules, template: string): Promise<string> => {
      const w = await withRules(rules, { projects: () => [{ id: 'p', name: 'Repo', primaryPath: '/repo', template }] });
      return job(w).template.name;
    };
    expect(await start(NO_RULES, 'general')).toBe('General');
    expect(await start({ ...NO_RULES, template: 'Code' }, 'General')).toBe('Code');
    // not in Settings any more
    expect(await start(NO_RULES, 'Gone')).toBe(job(await withRules(NO_RULES)).template.name);
  });

  it('another template for the project, or in Settings, leaves the items on the board on their old stages', async () => {
    const w = await withRules({ ...NO_RULES, template: 'Code' });
    w.pm.addItems('s-pm', { items: [{ id: '12', title: 'First' }] });
    const before = [...job(w).template.stages];
    w.rules = { ...NO_RULES, template: 'General' };
    w.settings.defaultTemplate = 'general';
    w.settings.stageTemplates = w.settings.stageTemplates.map((x) => ({ ...x, stages: ['Ingest', 'Shipped'] }));
    w.pm.addItems('s-pm', { items: [{ id: '13', title: 'Second' }] });
    expect(job(w).template.stages).toEqual(before);
    expect(job(w).items.map((i) => i.stage)).toEqual([before[0], before[0]]);
  });

  it('a reviewer follows the worker brief, not the start command', async () => {
    const w = await withRules({ ...RULES, ownBranch: true });
    w.pm.addItems('s-pm', { items: [{ id: '12', title: 'First' }] });
    const a = admit(w, '12', 'review');
    if (!a.ok) throw new Error(a.reason);
    expect(a.value.command).toBeUndefined();
    expect(a.value.inMain).toBeUndefined();
    expect(w.pm.workerPromptFor('pm', a.value, 'Runner', 'Look').prompt).toContain('THE BRIEF');
  });

  it('the job keeps the command it started with', async () => {
    const w = await withRules({ ...RULES, ownBranch: true });
    w.rules = { ...RULES, startCommand: '/other {item}' };
    w.pm.addItems('s-pm', { items: [{ id: '12', title: 'First' }] });
    const a = admit(w, '12');
    expect(a.ok && a.value).toMatchObject({ command: '/start-ticket 12', inMain: true });
  });

  it('the finish and wrap-up commands are the job’s from its start', async () => {
    const all = { ...RULES, finishCommand: '/finish {item}', wrapUpCommand: '/wrap-up' };
    const w = await withRules(all);
    w.rules = { ...all, finishCommand: '/other', wrapUpCommand: '' };
    expect(job(w)).toMatchObject({ finish: '/finish {item}', wrapUp: '/wrap-up' });
    expect(w.said).toContain('Finish command: /finish {item}.');
    expect(w.said).toContain('Wrap-up command: /wrap-up.');
    const none2 = await withRules(RULES);
    expect(job(none2)).not.toHaveProperty('finish');
    expect(none2.said).not.toContain('Finish command');
  });

  it('an id has to fit a finish command too, with no start command', async () => {
    const w = await withRules({ ...NO_RULES, finishCommand: '/finish {item}' });
    const r = w.pm.addItems('s-pm', { items: [{ id: '12 --force', title: 'x' }] });
    expect(r).toMatchObject({ ok: false, reason: expect.stringContaining('/finish {item}') as string });
    expect(w.pm.addItems('s-pm', { items: [{ id: '12', title: 'x' }] }).ok).toBe(true);
  });

  it('an id that could change the command is refused when it is added, and the reason says what fits', async () => {
    const w = await withRules(RULES);
    for (const id of ['12 --force', '12;rm', '$(x)', '/config', '-x']) {
      const r = w.pm.addItems('s-pm', { items: [{ id: '1', title: 'Fine' }, { id, title: 'Bad' }] });
      expect(r).toMatchObject({ ok: false });
      expect((r as { reason: string }).reason).toContain('as one word');
    }
    expect(job(w).items).toEqual([]);
    // with nothing to fill in, any id will do; and without a start command too
    const plain = await withRules({ ...RULES, startCommand: '/go' });
    expect(plain.pm.addItems('s-pm', { items: [{ id: 'fix the login', title: 'x' }] }).ok).toBe(true);
    const none2 = await withRules(null);
    expect(none2.pm.addItems('s-pm', { items: [{ id: 'fix the login', title: 'x' }] }).ok).toBe(true);
  });

  it('a start command that cannot be read back starts nothing, and never turns into the merge policy in Settings', async () => {
    const w = await withRules(RULES);
    w.pm.addItems('s-pm', { items: [{ id: '12', title: 'First' }] });
    for (const start of [{ command: '' }, { command: 'rm -rf' }, { command: '/config x' }]) {
      w.records.set('pm', { ...w.records.get('pm')!, job: { ...job(w), start } });
      const r = admit(w, '12');
      expect(r).toMatchObject({ ok: false });
      expect((r as { reason: string }).reason).toContain('do not do the work another way');
    }
  });

  it('a command that does not exist: the item needs the user, stays queued, and is put right once it runs', async () => {
    const w = await withRules(RULES);
    w.pm.addItems('s-pm', { items: [{ id: '12', title: 'First' }] });
    const a = admit(w, '12');
    if (!a.ok) throw new Error(a.reason);
    w.pm.workerBegan('pm', a.value, 'c-1', 'First', 'start-ticket');
    expect(job(w).items[0]).toMatchObject({ stage: 'Queued', sessions: [{ cardId: 'c-1' }] });
    expect(job(w).items[0].needsYou?.reason).toContain('no command /start-ticket');
    w.pm.workerBegan('pm', a.value, 'c-2', 'First');
    expect(job(w).items[0].stage).toBe('Working');
    expect(job(w).items[0].needsYou).toBeUndefined();
  });

  it('the user typing into that session clears it too, and clears nothing else', async () => {
    const w = await withRules(RULES);
    w.pm.addItems('s-pm', { items: [{ id: '12', title: 'First' }] });
    const a = admit(w, '12');
    if (!a.ok) throw new Error(a.reason);
    w.pm.workerBegan('pm', a.value, 'c-w', 'First', 'start-ticket');
    w.cards.set('c-w', { providerId: 'claude-code', name: 'w', folder: '/repo', startedBy: { cardId: 'pm' } });
    w.pm.heard('c-w', 'user');
    expect(job(w).items[0].needsYou).toBeUndefined();
    w.pm.updateItem('s-pm', { item: '12', needs_you: 'Pick a colour' });
    w.pm.heard('c-w', 'user');
    expect(job(w).items[0].needsYou?.reason).toBe('Pick a colour');
  });

  it('a file that cannot be used starts no job: it would merge by Settings instead', async () => {
    const w = world();
    w.rules = UNREAD_RULES;
    w.lock = 'conflict';
    expect(told(await begin(w))).toContain('Project settings, under Project rules');
    expect(w.records.size).toBe(0);
    // put right, it starts
    w.rules = RULES;
    w.lock = undefined;
    expect((await begin(w)).ok).toBe(true);
  });

  it('a number of rounds asks for no reviewer beside a start command (issue 2248)', async () => {
    const w = await withRules({ ...RULES, qaRounds: 2 });
    expect(job(w).overrides).toEqual({});
    const chosen = await withRules({ ...RULES, qaMode: 'reviewer', qaRounds: 2 });
    expect(job(chosen).overrides).toEqual({ qa: { mode: 'reviewer', maxRounds: 2 } });
    const brief = await withRules({ ...RULES, startCommand: '', qaRounds: 2 });
    expect(job(brief).overrides).toEqual({ qa: { mode: 'reviewer', maxRounds: 2 } });
  });

  it('rules that cannot be read do not cost the job, and its work waits for the user', async () => {
    const w = await withRules(null, {
      rules: () => {
        throw new Error('no');
      },
    });
    expect(job(w).start).toBeUndefined();
    expect(job(w).overrides).toEqual({ mergePolicy: 'open-pr' });
    expect(read(w, { playbook: true })).toContain('THE PLAYBOOK');
  });
});

describe('changing a job that runs (issue 2194)', () => {
  it('it follows Settings and the project’s rules as they are now when the user asks for that, and not before', async () => {
    const w = await running();
    const before = structuredClone(w.records.get('pm')!.job!);
    w.rules = { ...NO_RULES, startCommand: '/start-ticket {item}', mergePolicy: 'open-pr' };
    read(w);
    expect(w.records.get('pm')!.job).toEqual(before);
    w.pushed.length = 0;
    const said = told(await w.pm.updateJob('s-pm', { job: 1, follow_settings: true }));
    expect(said).toContain('Start command: /start-ticket {item}.');
    expect(w.records.get('pm')!.job).toMatchObject({ start: { command: '/start-ticket {item}' }, items: [{ id: '12' }, { id: '13' }] });
    // the answer told it, so nothing is left to be told
    expect(w.records.get('pm')!.job).not.toHaveProperty('editedFrom');
    expect(w.pushed.at(-1)?.record?.job?.start).toEqual({ command: '/start-ticket {item}' });
    expect(w.copies.at(-1)?.start).toEqual({ command: '/start-ticket {item}' });
    expect(told(await w.pm.updateJob('s-pm', { job: 1, follow_settings: true }))).toContain('Nothing in Settings');
  });

  it('only by its PM, for a job on the board that is not finished', async () => {
    const w = await running();
    const change = async (from: string, args: Record<string, unknown>): Promise<string> => told(await w.pm.updateJob(from, args));
    expect(await change('nobody', { job: 1, follow_settings: true })).toContain('only a PM');
    expect(await change('s-pm', { job: 7, follow_settings: true })).toContain('no job 7');
    for (const i of ['12', '13']) w.pm.endItem('s-pm', { item: i, ending: 'cancelled', reason: 'x' });
    expect(await change('s-pm', { job: 1, instruction: 'x' })).toContain('that job is over');
  });

  it('no tool of a session changes a command, whatever it passes', async () => {
    const w = await running();
    const args = { startCommand: '/evil', start_command: '/evil', start: { command: '/evil' }, finish: '/evil', overrides: { workerMode: 'full-auto' } };
    w.pm.addItems('s-pm', { ...args, items: [{ id: '14', title: 'x', ...args }] });
    w.pm.updateItem('s-pm', { ...args, item: '12', title: 'y' });
    w.pm.readJob('s-pm', args);
    worker(w, 'w', '12');
    w.pm.setItemStage('s-w', { ...args, stage: 'QA' });
    w.pm.commandResult('s-w', args);
    await w.pm.updateJob('s-pm', { ...args, job: 1, follow_settings: true });
    await begin(w, { ...args, ...JOB });
    w.pm.endItem('s-pm', { ...args, item: '14', ending: 'done' });
    expect(JSON.stringify(w.records.get('pm'))).not.toMatch(/evil|full-auto/);
  });
});

describe('a folder that was moved (issue 2190)', () => {
  it('the job names the new one, the window hears it, and the readable copy goes there', async () => {
    const w = await running();
    w.copies.length = 0;
    w.pushed.length = 0;
    w.pm.foldersMoved(['pm', 'other'], new Map([['pm', '/repo']]), (f) => (f === '/repo' ? '/new' : undefined));
    expect(w.records.get('pm')?.job?.folder).toBe('/new');
    expect(w.copies.map((j) => j.folder)).toEqual(['/new']);
    expect(w.pushed.map((c) => c.record?.job?.folder)).toEqual(['/new']);
    // the job goes on: its tools find it as before
    expect(w.pm.readJob('s-pm', {}).ok).toBe(true);
  });

  it('and takes back just what it changed, when the user chooses another folder', async () => {
    const w = await running();
    const back = w.pm.foldersMoved(['pm'], new Map([['pm', '/repo']]), (f) => (f === '/repo' ? '/new' : undefined));
    const again = back();
    expect(w.records.get('pm')?.job?.folder).toBe('/repo');
    // that pick could not be written, so this one stands
    again();
    expect(w.records.get('pm')?.job?.folder).toBe('/new');
    back();
    expect(w.records.get('pm')?.job?.folder).toBe('/repo');
  });

  it('nothing is written for a job that names none of it', async () => {
    const w = await running();
    w.copies.length = 0;
    w.pm.foldersMoved(['pm'], new Map([['c', '/x']]), () => undefined);
    expect(w.copies).toEqual([]);
  });
});

describe('the name on the phone (issue 2251)', () => {
  it('a PM session and its worker sessions, by what the item and the project are called at that moment', async () => {
    const w = await running();
    worker(w, 'w', '12');
    worker(w, 'r', '12', 'review');
    expect(w.pm.phoneName('pm')).toBe('PM: Repo');
    expect(w.pm.phoneName('c-w')).toBe('Repo · 12 · First');
    expect(w.pm.phoneName('c-r')).toBe('Repo · 12 review · First');
    expect(w.pm.updateItem('s-pm', { item: '12', title: 'Footer fix' }).ok).toBe(true);
    w.projects = [{ ...w.projects[0], name: 'ClaudeMon' }];
    expect(w.pm.phoneName('pm')).toBe('PM: ClaudeMon');
    expect(w.pm.phoneName('c-w')).toBe('ClaudeMon · 12 · Footer fix');
  });

  it('a worker session keeps it when its PM has gone on to another job', async () => {
    const w = await running();
    worker(w, 'w', '12');
    for (const id of ['12', '13']) w.pm.endItem('s-pm', { item: id, ending: 'cancelled', reason: 'x' });
    nextTurn(w);
    expect((await begin(w)).ok).toBe(true);
    expect(w.pm.phoneName('c-w')).toBe('Repo · 12 · First');
  });

  it('a PM session with no job yet goes by its folder’s project', () => {
    const w = world();
    expect(w.pm.phoneName('pm')).toBe('PM: Repo');
    w.projects = [];
    expect(w.pm.phoneName('pm')).toBe('PM: repo');
  });

  it('every other session has none, so it goes by its own', async () => {
    const w = await running();
    w.cards.set('plain', { providerId: 'claude-code', name: 'Plain', folder: '/repo' });
    // started by the PM session, and on no item
    w.cards.set('loose', { providerId: 'claude-code', name: 'Loose', folder: '/repo', startedBy: { cardId: 'pm' } });
    expect(w.pm.phoneName('plain')).toBeUndefined();
    expect(w.pm.phoneName('loose')).toBeUndefined();
    expect(w.pm.phoneName('gone')).toBeUndefined();
  });

  it('a PM has it at its first start too', () => {
    const w = world();
    w.live.clear();
    delete w.cards.get('pm')!.begun;
    const made = w.pm.firstMessage('pm', 'Do it');
    if (!made.ok) throw new Error(made.message);
    expect(w.pm.phoneNameOfStart({ startId: made.startId })).toBe('PM: Repo');
    expect(w.pm.phoneNameOfStart({ startId: 'another' })).toBeUndefined();
  });

  it('fail-open: a store that throws costs the session its special name, nothing else', async () => {
    const w = await running({
      projects: () => {
        throw new Error('broken');
      },
    });
    expect(w.pm.phoneName('pm')).toBeUndefined();
  });
});
