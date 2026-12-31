// `start_session` for a PM session (issue 2143): who may call it, the cap, the item, and what Settings fills in. The real `PmSessions` decides, so
// what is held here is the two modules together.
import { describe, expect, it, vi } from 'vitest';
import type { StartOffer } from '../../shared/models';
import { StartedSessions, type StartedSessionsDeps } from './started-sessions';
import type { AutonomyMode, SessionStatus, SessionSummary } from '../../shared/sessions';
import type { CloseCardRequest, CloseCardResult, StartCardRequest, StartedBy } from '../../shared/started-sessions';
import { pmDefaults, type PmRecord } from '../../shared/pm';
import { NO_RULES, type ProjectRules } from '../../shared/pm-rules';
import type { WorktreeJob } from '../../shared/projects';
import { withPmStarts } from '../pm/card-starts';
import type { ResumeSessions } from '../pm/job-resume';
import type { NamedProject } from '../pm/phone-name';
import { PmSessions } from '../pm/pm-sessions';
import { commandInstructions } from '../pm/prompts';
import type { PlanLimitReport } from '../../shared/plan-limit';
import type { Logger } from '../log/logger';

const log = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;

const OFFERS: StartOffer[] = [
  { value: 'opus', efforts: ['low', 'medium', 'high'] },
  { value: 'sonnet', efforts: ['low', 'medium', 'high'] },
  { value: 'haiku', efforts: [] },
];

function world(over: Partial<StartedSessionsDeps> = {}) {
  const w = {
    mode: 'full-auto' as AutonomyMode | null,
    offers: OFFERS as StartOffer[] | null,
    settings: pmDefaults(),
    /** live id -> card id */
    cards: new Map<string, string>([['s-pm', 'pm'], ['s-plain', 'plain']]),
    exited: new Set<string>(),
    links: new Map<string, StartedBy>(),
    /** card id -> its AI, when that is not Claude */
    on: new Map<string, string>(),
    codexWeek: [] as PlanLimitReport[],
    roles: new Set<string>(['pm']),
    records: new Map<string, PmRecord>(),
    pushed: [] as StartCardRequest[],
    submitted: [] as { liveId: string; text: string }[],
    starts: undefined as unknown as StartedSessions,
    pm: undefined as unknown as PmSessions,
    rules: null as ProjectRules | null,
    projects: [] as NamedProject[],
  };
  const running = (cardId: string): string | null =>
    [...w.cards].find(([live, c]) => c === cardId && !w.exited.has(live))?.[0] ?? null;
  w.pm = new PmSessions({
    store: {
      card: (id) =>
        [...w.cards.values()].includes(id)
          ? { providerId: w.on.get(id) ?? 'claude-code', name: id, folder: '/repo', ...(w.links.get(id) ? { startedBy: w.links.get(id)! } : {}) }
          : undefined,
      pmCards: () => [...w.roles],
      record: (id) => structuredClone(w.records.get(id)),
      setRecord: (r) => void w.records.set(r.cardId, structuredClone(r)),
      settings: () => w.settings,
    },
    cardIdFor: (id) => w.cards.get(id) ?? null,
    runningFor: running,
    text: () => 'THE BRIEF',
    aiName: (ai) => ({ codex: 'Codex', 'claude-code': 'Claude Code' })[ai] ?? ai,
    hasCi: () => Promise.resolve(true),
    projectOf: () => Promise.resolve({ id: 'p', name: 'Repo' }),
    projects: () => w.projects,
    rules: () => w.rules && { rules: w.rules },
    isFolder: () => true,
    treeMadeAt: () => 0,
    // only what is under way is written down here; nothing is picked up again
    resume: {} as ResumeSessions,
    stateOf: () => 'working',
    inTurn: () => false,
    tell: () => true,
    closeWorker: (pmCard, cardId, remove) => w.starts.closeForItem(pmCard, cardId, remove),
    limits: () => [],
    limitsOf: (ai) => (ai === 'codex' ? w.codexWeek : []),
    copy: () => {},
    push: () => {},
    log,
  });
  w.starts = new StartedSessions({
    pm: w.pm,
    resolve: (ref) => {
      const cardId = w.cards.get(ref);
      if (!cardId) return { ok: false, reason: 'no such session' };
      const s: SessionSummary = { id: ref, name: cardId, folder: '/repo', providerId: 'claude-code', status: 'working', exited: w.exited.has(ref) };
      return { ok: true, value: s };
    },
    cardIdFor: (id) => w.cards.get(id) ?? null,
    liveIdFor: (cardId) => [...w.cards].find(([, c]) => c === cardId)?.[0] ?? null,
    store: {
      cardStartedBy: (id) => w.links.get(id),
      setCardStartedBy: (id, by) => {
        if (by) w.links.set(id, by);
        else w.links.delete(id);
        return by;
      },
      startedCards: () => [...w.links].map(([cardId, startedBy]) => ({ cardId, startedBy })),
      keptNews: () => [],
      setKeptNews: () => true,
    },
    worktrees: () => Promise.resolve([{ path: '/repo' }, { path: '/wt' }]),
    projectFor: () => Promise.resolve({ id: 'p' }),
    branches: () => Promise.resolve({ local: ['main'], remote: [], defaultBase: 'main' }),
    startJob: (req) =>
      Promise.resolve({ id: `j-${req.branch}`, projectId: 'p', branch: req.branch, path: `/wt/${req.branch}`, title: req.title ?? req.branch, phase: 'creating', warnings: [] } as WorktreeJob),
    pushCard: (req) => {
      w.pushed.push(req);
      return true;
    },
    submit: (liveId, text) => {
      w.submitted.push({ liveId, text });
      return true;
    },
    offers: () => Promise.resolve(w.offers),
    modeOf: () => w.mode,
    allowAllOf: () => true,
    push: () => {},
    log,
    startWaitMs: 5,
    ...over,
  });
  return w;
}
type World = ReturnType<typeof world>;

async function withJob(over: Partial<StartedSessionsDeps> = {}, atOnce = 5): Promise<World> {
  return giveJob(world(over), atOnce);
}
async function giveJob(w: World, atOnce = 5): Promise<World> {
  const r = await w.pm.startJob('s-pm', { words: 'Tickets' });
  if (!r.ok) throw new Error(r.reason);
  w.pm.setAtOnce('pm', atOnce);
  w.pm.addItems('s-pm', { items: ['1', '2', '3', '4', '5', '6'].map((id) => ({ id, title: `Item ${id}` })) });
  return w;
}

const start = (w: World, args: object) => w.starts.start('s-pm', { folder: '/wt', prompt: 'Do it', ...args });
const reason = (r: { ok: boolean }): string => (r as { reason?: string }).reason ?? '';
/** What `sessions:create` would be handed for the last card asked for. */
const held = (w: World) => w.starts.peek(w.pushed.at(-1)?.startId, w.pushed.at(-1)?.folder, 'fresh');

/** The window opens the last card, and its session begins. */
function open(w: World, name: string): void {
  w.cards.set(`s-${name}`, `c-${name}`);
  w.starts.began(w.pushed.at(-1)!.startId, `c-${name}`, `s-${name}`, true);
}

describe('two PMs of one project (issue 2352)', () => {
  /** A second PM beside the first, with the tickets of its own. */
  const both = async (): Promise<World> => withTwo(world());
  async function withTwo(w: World): Promise<World> {
    await giveJob(w);
    w.cards.set('s-two', 'two');
    w.roles.add('two');
    w.projects = [{ id: 'p', name: 'Repo', primaryPath: '/repo', pms: ['pm', 'two'] }];
    const r = await w.pm.startJob('s-two', { words: 'More' });
    if (!r.ok) throw new Error(r.reason);
    w.pm.addItems('s-two', { items: ['1', '7', '8'].map((id) => ({ id, title: `Two ${id}` })) });
    return w;
  }
  const from = (w: World, who: string, args: object) => w.starts.start(who, { prompt: 'Do it', ...args });

  it('each has its own work and its own number at once', async () => {
    const w = await both();
    w.pm.setAtOnce('pm', 1);
    expect((await from(w, 's-pm', { item: '2', branch: 'b2' })).ok).toBe(true);
    expect(reason(await from(w, 's-pm', { item: '3', branch: 'b3' }))).toContain('you may have 1 at once');
    expect((await from(w, 's-two', { item: '7', branch: 'b7' })).ok).toBe(true);
    expect((await from(w, 's-two', { item: '8', branch: 'b8' })).ok).toBe(true);
  });

  it('a ticket, a branch or a worktree the other has at work is refused, with that PM’s name, and nothing is built', async () => {
    const w = await both();
    expect((await from(w, 's-pm', { item: '1', branch: 'b1' })).ok).toBe(true);
    expect((await from(w, 's-pm', { item: '2', folder: '/wt' })).ok).toBe(true);
    const cards = w.pushed.length;
    expect(reason(await from(w, 's-two', { item: '1', branch: 'other' }))).toContain('the PM "pm" of this project is at work on that ticket already');
    expect(reason(await from(w, 's-two', { item: '7', branch: 'b1' }))).toContain('has the branch "b1" at work');
    expect(reason(await from(w, 's-two', { item: '7', folder: '/wt' }))).toContain('has that worktree at work');
    expect(w.pushed).toHaveLength(cards);
    // the branch is known after the session runs too, when nothing is being built any more
    open(w, 'a');
    expect((await from(w, 's-two', { item: '7', branch: 'b7' })).ok).toBe(true);
  });

  it('a session that was started by folder has the branch of that worktree at work, while it starts and after', async () => {
    const w = world({ worktrees: () => Promise.resolve([{ path: '/repo', branch: 'main' }, { path: '/wt', branch: 'feat/x' }]) });
    await withTwo(w);
    expect((await from(w, 's-pm', { item: '2', folder: '/wt' })).ok).toBe(true);
    const asked = (): Promise<{ ok: boolean }> => from(w, 's-two', { item: '7', branch: 'feat/x' });
    expect(reason(await asked())).toContain('the PM "pm" of this project has the branch "feat/x" at work, for its item "2"');
    open(w, 'x');
    expect(w.records.get('pm')?.job?.items[1].sessions).toMatchObject([{ branch: 'feat/x' }]);
    expect(reason(await asked())).toContain('the PM "pm" of this project has the branch "feat/x" at work');
  });

  it('two that ask for one worktree in the same breath: one gets it', async () => {
    const w = await both();
    const [a, b] = await Promise.all([from(w, 's-pm', { item: '2', folder: '/wt' }), from(w, 's-two', { item: '7', folder: '/wt' })]);
    expect([a.ok, b.ok]).toEqual([true, false]);
    expect(reason(b)).toContain('has that worktree at work');
  });

  it('two that ask for one ticket in the same breath: one gets it', async () => {
    const w = await both();
    const [a, b] = await Promise.all([from(w, 's-pm', { item: '1', branch: 'x' }), from(w, 's-two', { item: '1', branch: 'y' })]);
    expect([a.ok, b.ok]).toEqual([true, false]);
    expect(reason(b)).toContain('at work on that ticket already');
  });

  it('a start that came to nothing leaves the ticket free', async () => {
    const w = await both();
    expect((await from(w, 's-pm', { item: '1', folder: '/nowhere' })).ok).toBe(false);
    expect((await from(w, 's-two', { item: '1', branch: 'y' })).ok).toBe(true);
  });

  it('the main folder is nobody’s: both may read in it', async () => {
    const w = await both();
    expect((await from(w, 's-pm', { item: '2', folder: '/repo' })).ok).toBe(true);
    expect((await from(w, 's-two', { item: '7', folder: '/repo' })).ok).toBe(true);
  });

  it('PMs of two projects do not hold each other up', async () => {
    const w = await both();
    w.projects = [{ id: 'p', name: 'Repo', primaryPath: '/repo', pms: ['pm'] }, { id: 'q', name: 'Q', primaryPath: '/q', pms: ['two'] }];
    expect((await from(w, 's-pm', { item: '1', branch: 'b1' })).ok).toBe(true);
    expect((await from(w, 's-two', { item: '1', branch: 'b1' })).ok).toBe(true);
  });
});

describe('who may start one (issue 2258)', () => {
  it('a PM, and nobody else: not a plain session, not a worker session, not a PM whose role was taken away', async () => {
    const w = await withJob();
    const refused = "only a PM starts worker sessions";
    expect(reason(await w.starts.start('s-plain', { folder: '/wt', prompt: 'x' }))).toContain(refused);
    // in words, not with what is wrong with its arguments: it could not mend those
    for (const args of [{ item: '1' }, { purpose: 'review' }]) {
      expect(reason(await w.starts.start('s-plain', { folder: '/wt', prompt: 'x', ...args }))).toContain(refused);
    }
    expect(w.pushed).toEqual([]);
    expect((await start(w, { item: '1' })).ok).toBe(true);
    open(w, 'w1');
    expect(w.starts.owns('s-pm', 'c-w1')).toBe(true);
    expect(reason(await w.starts.start('s-w1', { folder: '/wt', prompt: 'x' }))).toContain(refused);
    w.roles.delete('pm');
    expect(reason(await start(w, { item: '2' }))).toContain(refused);
    // what it started stays its own
    expect(w.starts.owns('s-pm', 'c-w1')).toBe(true);
  });

  // The upgrade (issue 2260) leaves a PM it can find no project for as it was, with
  // its jobs, so a role from 0.8.167 is a role. `isPm` goes by the mark alone.
  it('a PM from 0.8.167 that is not its project’s PM goes on, a reviewer session included', async () => {
    const w = await withJob();
    w.cards.set('s-old', 'old');
    w.roles.add('old');
    expect((await w.pm.startJob('s-old', { words: 'Its own tickets' })).ok).toBe(true);
    w.pm.addItems('s-old', { items: [{ id: '7', title: 'Seven' }] });
    expect((await w.starts.start('s-old', { folder: '/wt', prompt: 'Do it', item: '7' })).ok).toBe(true);
    open(w, 'w7');
    w.starts.report('s-w7', 'done', 'ok');
    const review = await w.starts.start('s-old', { folder: '/wt', prompt: 'Review it', item: '7', purpose: 'review' });
    expect(review).toMatchObject({ ok: true, value: { item: '7' } });
    open(w, 'r7');
    expect(w.records.get('old')?.job?.items[0].sessions).toMatchObject([
      { cardId: 'c-w7', purpose: 'work' },
      { cardId: 'c-r7', purpose: 'review' },
    ]);
  });
});

describe('the cap', () => {
  it('ten starts in one breath: as many as the job allows begin, the rest are refused', async () => {
    const w = await withJob({}, 3);
    const all = await Promise.all(['1', '2', '3', '4', '5', '6'].map((item) => start(w, { branch: `b${item}`, folder: undefined, item })));
    expect(all.map((r) => r.ok)).toEqual([true, true, true, false, false, false]);
    expect(reason(all[3])).toContain('may have 3 at once');
    expect(all[2]).toMatchObject({ value: { state: 'building', running: 3, atOnce: 3, item: '3' } });
  });

  it('a place is free again once one has reported, or stopped', async () => {
    const w = await withJob({}, 1);
    await start(w, { item: '1' });
    open(w, 'w1');
    expect((await start(w, { item: '2' })).ok).toBe(false);
    w.starts.report('s-w1', 'done', 'did it');
    expect((await start(w, { item: '2' })).ok).toBe(true);
    open(w, 'w2');
    expect((await start(w, { item: '3' })).ok).toBe(false);
    w.exited.add('s-w2');
    expect((await start(w, { item: '3' })).ok).toBe(true);
  });

  it('a report ends "the user is in this one" (issue 2144)', async () => {
    const heard = vi.fn();
    const w = await withJob({}, 1);
    await start(w, { item: '1' });
    open(w, 'w1');
    vi.spyOn(w.pm, 'heard').mockImplementation(heard);
    w.starts.report('s-w1', 'done', 'did it');
    expect(heard.mock.calls).toEqual([['c-w1', { report: 'done' }]]);
  });

  it('a refused start takes no place', async () => {
    const w = await withJob({}, 1);
    expect((await start(w, { item: '1', folder: '/nowhere' })).ok).toBe(false);
    expect((await start(w, { item: '1' })).ok).toBe(true);
  });
});

describe('the item', () => {
  it('is tied to its worker session when that begins, and leaves the first stage', async () => {
    const w = await withJob();
    expect(await start(w, { item: '#2' })).toMatchObject({ ok: true, value: { item: '2', atOnce: 5 } });
    const p = held(w);
    expect(p?.prompt.startsWith('Do it\n\nTHE BRIEF')).toBe(true);
    expect(p?.prompt).toContain('Item: 2, "Item 2"');
    expect(p?.ai).toBe('claude-code');
    expect(w.records.get('pm')?.job?.items[1].sessions).toEqual([]);
    open(w, 'w2');
    expect(w.records.get('pm')?.job?.items[1]).toMatchObject({ stage: 'Working', sessions: [{ cardId: 'c-w2', purpose: 'work' }] });
    // and that session moves it, by its own token
    expect(w.pm.setItemStage('s-w2', { stage: 'QA' }).ok).toBe(true);
    expect(w.records.get('pm')?.job?.items[1].stage).toBe('QA');
  });

  it('the same item twice, while the first start is still under way, is refused', async () => {
    const w = await withJob();
    const both = await Promise.all([start(w, { item: '1' }), start(w, { item: '1' })]);
    expect(both.map((r) => r.ok)).toEqual([true, false]);
    expect(reason(both[1])).toContain('already being started');
    open(w, 'w1');
    expect(reason(await start(w, { item: '1' }))).toContain('has not reported');
    expect((await start(w, { item: '1', purpose: 'review' })).ok).toBe(true);
  });
});

describe('sent back with more to do', () => {
  it('it counts again, its item is taken again, and it reports again', async () => {
    const w = await withJob({}, 1);
    await start(w, { item: '1' });
    open(w, 'w1');
    expect(w.starts.moreWork('s-pm', 'c-w1')).toBeNull(); // it has not reported yet
    w.starts.report('s-w1', 'done', 'did it');
    expect(w.starts.runningFor('pm')).toBe(0);
    const more = w.starts.moreWork('s-pm', 'c-w1');
    if (!more || 'refused' in more) throw new Error('it was not taken');
    expect(more.note).toContain('call report_to_pm exactly once more');
    // nothing moves until the message has really gone in
    expect(w.links.get('c-w1')?.reported).toBe('done');
    more.sent();
    expect(w.starts.runningFor('pm')).toBe(1);
    expect(reason(await start(w, { item: '1' }))).toContain('has not reported');
    expect(reason(await start(w, { item: '2' }))).toContain('may have 1 at once');
    const heard = w.submitted.length;
    expect(w.starts.report('s-w1', 'done', 'fixed it').ok).toBe(true);
    expect(w.submitted).toHaveLength(heard + 1);
    expect(w.submitted.at(-1)).toMatchObject({ liveId: 's-pm' });
    expect(w.submitted.at(-1)?.text).toContain('fixed it');
    expect(w.starts.report('s-w1', 'done', 'again').ok).toBe(false);
  });

  it('only by the PM session that started it; for anyone else one report is one report', async () => {
    const w = await withJob();
    // started by an ordinary session, when it still could (0.8.167)
    w.cards.set('s-w1', 'c-w1');
    w.links.set('c-w1', { cardId: 'plain', name: 'plain', at: 'then' });
    w.starts.report('s-w1', 'done', 'did it');
    expect(w.starts.moreWork('s-plain', 'c-w1')).toBeNull();
    expect(w.starts.moreWork('s-pm', 'c-w1')).toBeNull();
    expect(w.starts.moreWork('nobody', 'c-w1')).toBeNull();
  });
});

describe('a job that is held up (issue 2147)', () => {
  it('gives a worker session that has reported no more work, and says why', async () => {
    const w = await withJob();
    await start(w, { item: '1' });
    open(w, 'w1');
    w.starts.report('s-w1', 'done', 'did it');
    w.pm.control('pm', 'pause');
    expect(w.starts.moreWork('s-pm', 'c-w1')).toMatchObject({ refused: expect.stringContaining('PAUSED') as string });
    expect(w.links.get('c-w1')?.reported).toBe('done');
  });

  it('a start that was still being checked when the user pressed Pause opens nothing', async () => {
    let answer: (o: { value: string; efforts: string[] }[]) => void = () => {};
    const w = await withJob({ offers: () => new Promise((r) => (answer = r as never)) });
    const r = start(w, { item: '1' });
    await Promise.resolve();
    w.pm.control('pm', 'pause');
    // the model list is asked for more than once
    const again = setInterval(() => answer([]), 1);
    expect(reason(await r)).toContain('PAUSED');
    clearInterval(again);
    expect(w.pushed).toEqual([]);
  });

  it('nor does one that was still reading git, for a folder or for a branch', async () => {
    for (const args of [{ folder: '/wt' }, { folder: undefined, branch: 'feat/x' }]) {
      const built: string[] = [];
      const w: World = await withJob({
        worktrees: () => (w.pm.control('pm', 'pause'), Promise.resolve([{ path: '/repo' }, { path: '/wt' }])),
        branches: () => (w.pm.control('pm', 'pause'), Promise.resolve({ local: ['main'], remote: [], defaultBase: 'main' })),
        startJob: (req) => (built.push(req.branch), Promise.resolve(null)),
      });
      expect(reason(await start(w, { item: '1', ...args }))).toContain('PAUSED');
      expect([...w.pushed, ...built]).toEqual([]);
    }
  });
});

describe('what Settings fills in', () => {
  it('left out: the worker default. A model it names brings the effort Settings has beside it', async () => {
    const w = await withJob();
    await start(w, { item: '1' });
    expect(held(w)?.settings).toEqual({ model: 'opus', effort: 'high' });
    await start(w, { item: '2', model: 'sonnet' });
    expect(held(w)?.settings).toEqual({ model: 'sonnet', effort: 'medium' });
    await start(w, { item: '3', model: 'haiku' });
    expect(held(w)?.settings).toEqual({ model: 'haiku' });
    await start(w, { item: '4', effort: 'low' });
    expect(held(w)?.settings).toEqual({ model: 'opus', effort: 'low' });
  });

  it('a default this install does not offer never stops the job: it goes without, and the PM is told', async () => {
    const w = await withJob();
    w.settings.worker = { model: 'gone', effort: 'high' };
    await start(w, { item: '1' });
    expect(held(w)?.settings).toEqual({ effort: 'high' });
    open(w, 'w1');
    expect(w.submitted.at(-1)?.text).toContain('the worker default model "gone" in Settings could not be used');
    w.settings.worker = { model: 'haiku', effort: 'high' };
    await start(w, { item: '2' });
    expect(held(w)?.settings).toEqual({ model: 'haiku' });
    w.offers = null;
    await start(w, { item: '3' });
    expect(held(w)?.settings).toBeUndefined();
  });

  it('what it asked for itself is still refused when it is not offered', async () => {
    const w = await withJob();
    expect(reason(await start(w, { item: '1', model: 'gone' }))).toContain('not a model this install offers');
    expect(reason(await start(w, { item: '1', effort: 'silly' }))).toContain('not an effort level');
    w.settings.worker = { model: 'gone', effort: 'high' };
    expect(reason(await start(w, { item: '1', model: 'gone' }))).toContain('not a model this install offers');
  });

  it('the mode: the PM’s own, or the setting where that is stricter; never a looser one', async () => {
    const w = await withJob();
    await start(w, { item: '1' });
    expect(held(w)).toMatchObject({ mode: 'full-auto', allowAll: true });
    w.settings.workerMode = 'auto-edit';
    await start(w, { item: '2' });
    expect(held(w)?.mode).toBe('auto-edit');
    expect(held(w)?.allowAll).toBeUndefined();
    w.mode = 'ask';
    await start(w, { item: '3' });
    expect(held(w)?.mode).toBe('ask');
    // one it names itself is its own choice, checked as ever
    expect((await start(w, { item: '4', mode: 'plan' })).ok).toBe(true);
    expect(held(w)?.mode).toBe('plan');
    expect(reason(await start(w, { item: '5', mode: 'full-auto' }))).toContain('cannot have more permission');
  });
});

it('a PM feature that breaks leaves a start behind, once it is known that this is a PM', async () => {
  const bad = (): never => {
    throw new Error('x');
  };
  let isPm: () => boolean = () => true;
  const any = { model: '', effort: '' };
  const w = world({
    pm: {
      isPm: () => isPm(),
      admit: () => ({ ok: true, value: { atOnce: 5, worker: any, light: any, mode: 'same' } }),
      workerPromptFor: bad,
      startUnderWay: bad,
      workerBegan: bad,
      heard: bad,
      userIsIn: bad,
      isAsking: bad,
      onHold: bad,
      moreOnHold: bad,
      startsFrom: bad,
      ownBranch: bad,
      finishing: bad,
      diedByItself: bad,
      catchUp: bad,
      isPickingUp: bad,
      owes: bad,
      waitsMoved: bad,
    },
  });
  const r = await w.starts.start('s-pm', { folder: '/wt', prompt: 'Do it' });
  expect(r.ok).toBe(true);
  expect(held(w)?.prompt).toContain('report_to_pm');
  // who is a PM cannot be read: refused in words, nothing thrown (issue 2258)
  isPm = bad;
  expect(reason(await w.starts.start('s-pm', { folder: '/wt', prompt: 'Do it' }))).toContain("only a PM");
});

describe('a start command (issue 2145)', () => {
  async function commanded(rules: Partial<ProjectRules> = {}, over: Partial<StartedSessionsDeps> = {}): Promise<World> {
    const w = world(over);
    w.rules = { ...NO_RULES, startCommand: '/start-ticket {item}', ...rules };
    const r = await w.pm.startJob('s-pm', { words: 'Tickets' });
    if (!r.ok) throw new Error(r.reason);
    w.pm.addItems('s-pm', { items: ['1', '2', '3'].map((id) => ({ id, title: `Item ${id}` })) });
    return w;
  }
  const item = (w: World, n: number) => w.records.get('pm')!.job!.items[n];

  it('the card is handed the command alone, its name, and the words that go beside it', async () => {
    const w = await commanded();
    expect((await start(w, { item: '1' })).ok).toBe(true);
    expect(held(w)).toMatchObject({ prompt: '/start-ticket 1', command: 'start-ticket' });
    expect(held(w)?.standing).toContain('Do it');
    expect(held(w)?.standing).toContain('report_to_pm');
    // a mode is still never looser than the PM session's
    w.mode = 'ask';
    expect(held(w)?.mode).toBe('ask');
  });

  it('one that makes its own worktree: the main folder, none built, and several may be there', async () => {
    const jobs = vi.fn(() => Promise.resolve(null));
    const w = await commanded({ ownBranch: true }, { startJob: jobs, projectFor: () => Promise.resolve({ id: 'p', primaryPath: '/repo' }) });
    const bare = (args: object) => w.starts.start('s-pm', { prompt: 'Do it', ...args });
    const first = await bare({ item: '1' });
    expect(first).toMatchObject({ ok: true, value: { folder: '/repo', name: '1' } });
    expect(first.ok && first.value).not.toHaveProperty('sharing');
    expect(await bare({ item: '2', name: 'Second' })).toMatchObject({ ok: true, value: { folder: '/repo', name: 'Second' } });
    expect(await bare({ item: '3', folder: '/repo' })).toMatchObject({ ok: true });
    expect(reason(await bare({ item: '3', branch: 'x' }))).toContain('already being started');
    expect(jobs).not.toHaveBeenCalled();
  });

  it('it refuses a branch or another folder, and says what to do', async () => {
    const w = await commanded({ ownBranch: true });
    expect(reason(await w.starts.start('s-pm', { prompt: 'x', item: '1', branch: 'b' }))).toContain('Leave out "branch" and "folder"');
    expect(reason(await w.starts.start('s-pm', { prompt: 'x', item: '1', folder: '/wt' }))).toContain('main folder, /repo');
    // a reviewer works in the item's own worktree as ever
    expect((await w.starts.start('s-pm', { prompt: 'x', item: '1', folder: '/wt', purpose: 'review' })).ok).toBe(true);
    // and without the checkbox one of the two is needed as before
    const plain = await commanded();
    expect(reason(await plain.starts.start('s-pm', { prompt: 'x', item: '1' }))).toContain('exactly one of');
  });

  it('a command that is not there: nobody is at work, the place is free, and the item can start again', async () => {
    const w = await commanded({}, { startWaitMs: 4_000 });
    const asked = start(w, { item: '1' });
    await vi.waitFor(() => expect(w.pushed).toHaveLength(1));
    w.cards.set('s-w1', 'c-w1');
    w.starts.began(w.pushed[0].startId, 'c-w1', 's-w1', false, [], 'start-ticket');
    expect(await asked).toMatchObject({ ok: true, value: { state: 'started', tasked: false, noCommand: 'start-ticket' } });
    expect(w.links.get('c-w1')).toMatchObject({ reported: 'blocked', noTask: true });
    expect(w.starts.runningFor('pm')).toBe(0);
    expect(item(w, 0).needsYou?.reason).toContain('/start-ticket');
    // busy would refuse here
    void start(w, { item: '1' });
    await vi.waitFor(() => expect(w.pushed).toHaveLength(2));
  });

  it('told by message when the start was no longer waiting', async () => {
    const w = await commanded();
    await start(w, { item: '1' });
    w.cards.set('s-w1', 'c-w1');
    w.starts.began(w.pushed[0].startId, 'c-w1', 's-w1', false, [], 'start-ticket');
    expect(w.submitted).toHaveLength(1);
    expect(w.submitted[0].text).toContain('no command "/start-ticket"');
    expect(w.submitted[0].text).not.toContain('Send it the task');
  });

  it('the user typing into that session makes it a worker session that still has its report to make', async () => {
    const w = await commanded();
    await start(w, { item: '1' });
    w.cards.set('s-w1', 'c-w1');
    w.starts.began(w.pushed[0].startId, 'c-w1', 's-w1', false, [], 'start-ticket');
    expect(w.starts.moreWork('s-pm', 'c-w1')).toBeNull();
    w.starts.statusChanged('s-w1', 'working');
    expect(w.links.get('c-w1')).not.toHaveProperty('reported');
    expect(w.links.get('c-w1')).not.toHaveProperty('noTask');
    expect(w.starts.runningFor('pm')).toBe(1);
    expect(w.starts.report('s-w1', 'done', 'All good').ok).toBe(true);
  });

  it('a paused job gives a session with nothing to do no work either', async () => {
    const w = await commanded();
    await start(w, { item: '1' });
    w.cards.set('s-w1', 'c-w1');
    w.starts.began(w.pushed[0].startId, 'c-w1', 's-w1', false, [], 'start-ticket');
    w.pm.control('pm', 'pause');
    const more = w.starts.moreWork('s-pm', 'c-w1');
    expect(more && 'refused' in more ? more.refused : '').toContain('PAUSED');
  });

  it('one that has nothing to do is closed with its item; one in the main folder leaves that folder alone', async () => {
    const asked: CloseCardRequest[] = [];
    const pushClose = (req: CloseCardRequest): boolean => {
      asked.push(req);
      queueMicrotask(() => w.starts.closeDone({ requestId: req.requestId, closed: true }));
      return true;
    };
    const w = await commanded({ ownBranch: true }, {
      pushClose,
      projectFor: () => Promise.resolve({ id: 'p', primaryPath: '/repo' }),
    });
    for (const n of [1, 2]) {
      expect((await w.starts.start('s-pm', { prompt: 'Do it', item: String(n) })).ok).toBe(true);
      w.cards.set(`s-w${n}`, `c-w${n}`);
      w.starts.began(w.pushed[n - 1].startId, `c-w${n}`, `s-w${n}`, n === 2, [], n === 1 ? 'start-ticket' : undefined);
    }
    // both are in /repo, and neither has it as its own
    expect(item(w, 0).sessions[0]).not.toHaveProperty('folder');
    expect(item(w, 1).sessions[0]).not.toHaveProperty('folder');
    // the fake says every session is in a turn; this one's is over
    w.exited.add('s-w1');
    expect(w.pm.endItem('s-pm', { item: '1', ending: 'done' }).ok).toBe(true);
    await vi.waitFor(() => expect(item(w, 0).after?.step).toBe('over'));
    expect(asked).toMatchObject([{ cardId: 'c-w1', removeWorktree: false }]);
  });
});

describe('closing the session of an item that has ended (issue 2147)', () => {
  /** One worker session that has reported, and a window that answers `how` to every close. */
  async function closing(how?: Partial<CloseCardResult> | 'silent', over: Partial<StartedSessionsDeps> = {}) {
    const asked: CloseCardRequest[] = [];
    const status = { now: 'done' as SessionStatus };
    const w = await withJob({
      pushClose: (req) => {
        asked.push(req);
        if (how !== 'silent') queueMicrotask(() => w.starts.closeDone({ requestId: req.requestId, closed: true, ...how }));
        return true;
      },
      ...over,
    });
    const resolve = w.starts as unknown as { deps: StartedSessionsDeps };
    const real = resolve.deps.resolve.bind(resolve.deps);
    resolve.deps.resolve = (ref) => {
      const r = real(ref);
      return r.ok && ref === 's-w1' ? { ok: true, value: { ...r.value, status: status.now } } : r;
    };
    await start(w, { item: '1' });
    open(w, 'w1');
    w.starts.report('s-w1', 'done', 'did it');
    return { w, asked, status, close: (remove?: string) => w.starts.closeForItem('pm', 'c-w1', remove) };
  }

  it('asks the window whether something is unsent there, and closes nothing for it', async () => {
    const asked: CloseCardRequest[] = [];
    const w = await withJob({ pushClose: (req) => (asked.push(req), true) });
    const answer = async (r: Partial<CloseCardResult>): Promise<boolean | null> => {
      const said = w.starts.unsentIn('c-w1');
      w.starts.closeDone({ requestId: asked.at(-1)!.requestId, closed: false, ...r });
      return said;
    };
    expect(await answer({ notClosed: 'draft' })).toBe(true);
    expect(await answer({})).toBe(false);
    expect(await answer({ notClosed: 'gone' })).toBeNull();
    expect(asked[0]).toMatchObject({ cardId: 'c-w1', removeWorktree: false, look: true });
    const look = w.starts.lookAt('c-w1');
    w.starts.closeDone({ requestId: asked.at(-1)!.requestId, closed: false, shown: true });
    expect(await look).toEqual({ unsent: false, shown: true });
    const shut = await withJob({ pushClose: () => false });
    expect(await shut.starts.unsentIn('c-w1')).toBeNull();
    expect(await shut.starts.lookAt('c-w1')).toBeNull();
  });

  it('closes it, and says how its worktree went', async () => {
    const plain = await closing();
    expect(await plain.close()).toEqual({ closed: true });
    expect(plain.asked).toMatchObject([{ cardId: 'c-w1', removeWorktree: false }]);
    const gone = await closing({ worktree: { removed: true, folder: '/wt' } });
    expect(await gone.close('/wt')).toEqual({ closed: true });
    expect(gone.asked[0].removeWorktree).toBe(true);
    for (const [why, said] of [['dirty', 'dirty'], ['no-branch', 'no-branch'], ['not-offered', 'not-offered'], ['refused', 'refused'], ['locked', 'locked'], ['links-out', 'links-out'], ['folder-left', 'folder-left']] as const) {
      const c = await closing({ worktree: { removed: false, why } });
      expect(await c.close('/wt')).toEqual({ closed: true, worktree: said });
    }
  });

  it('never asks the window while it works, waits for the user, has not reported, or the user is in it', async () => {
    const c = await closing();
    for (const [now, why] of [['working', 'working'], ['needs-input', 'waiting'], ['needs-permission', 'waiting']] as const) {
      c.status.now = now;
      expect(await c.close('/wt')).toEqual({ closed: false, why });
    }
    c.status.now = 'idle';
    c.w.links.set('c-w1', { ...c.w.links.get('c-w1')!, reported: undefined });
    expect(await c.close('/wt')).toEqual({ closed: false, why: 'unreported' });
    c.w.links.set('c-w1', { ...c.w.links.get('c-w1')!, reported: 'done' });
    c.w.pm.heard('c-w1', 'user');
    expect(await c.close('/wt')).toEqual({ closed: false, why: 'yours' });
    // ...and the PM session cannot close it by hand either
    expect(reason(await c.w.starts.close('s-pm', 'c-w1', { remove_worktree: true }))).toContain('the user was the last to message');
    expect(c.asked).toEqual([]);
  });

  it('nor one with work in the background, or one another session started', async () => {
    const c = await closing(undefined, { inBackground: () => true });
    expect(await c.close('/wt')).toEqual({ closed: false, why: 'background' });
    expect(await c.w.starts.closeForItem('plain', 'c-w1', '/wt')).toEqual({ closed: false, why: 'gone' });
    expect(await c.w.starts.closeForItem('pm', 'c-nobody')).toEqual({ closed: false, why: 'gone' });
    expect(c.asked).toEqual([]);
  });

  it('what the window will not close is said the way it says it', async () => {
    for (const [notClosed, why] of [['pinned', 'pinned'], ['draft', 'draft'], ['busy', 'working'], ['gone', 'unsure']] as const) {
      const c = await closing({ closed: false, notClosed });
      expect(await c.close('/wt')).toEqual({ closed: false, why });
    }
    const none = await closing(undefined, { pushClose: () => false });
    expect(await none.close('/wt')).toEqual({ closed: false, why: 'unsure' });
  });

  it('one whose process is gone before it reported stays: a relaunch ends every process, and it may be half way', async () => {
    const c = await closing();
    c.w.exited.add('s-w1');
    c.w.links.set('c-w1', { ...c.w.links.get('c-w1')!, reported: undefined });
    expect(await c.close('/wt')).toEqual({ closed: false, why: 'unreported' });
    expect(c.asked).toEqual([]);
    // the user suspended it, or is starting it again: the same
    c.w.pm.ended('s-w1', true);
    expect(await c.close('/wt')).toEqual({ closed: false, why: 'unreported' });
    // it ended by itself: there is nothing to wait for
    const died = await closing();
    died.w.links.set('c-w1', { ...died.w.links.get('c-w1')!, reported: undefined });
    died.w.pm.ended('s-w1');
    died.w.exited.add('s-w1');
    expect(await died.close('/wt')).toMatchObject({ closed: true });
  });

  it('a question no person has answered keeps it open when its status no longer shows it, for the PM session too', async () => {
    const c = await closing();
    c.w.pm.statusChanged('s-w1', 'needs-input');
    c.status.now = 'idle';
    expect(await c.close('/wt')).toEqual({ closed: false, why: 'waiting' });
    expect(reason(await c.w.starts.close('s-pm', 'c-w1', {}))).toContain('waiting for the user');
    expect(c.asked).toEqual([]);
    c.w.pm.statusChanged('s-w1', 'working');
    c.w.pm.questionAnswered('s-w1');
    expect(await c.close('/wt')).toMatchObject({ closed: true });
  });

  it('nothing is closed under a finish command, not by the PM session either', async () => {
    const c = await closing();
    const r = structuredClone(c.w.records.get('pm')!);
    r.job!.items[0].after = { step: 'finish', rule: 'close-remove', left: [] };
    c.w.records.set('pm', r);
    expect(await c.close('/wt')).toEqual({ closed: false, why: 'unsure' });
    expect(reason(await c.w.starts.close('s-pm', 'c-w1', { remove_worktree: true }))).toContain('finish command');
    expect(c.asked).toEqual([]);
  });

  it('the window is told which folder was meant', async () => {
    const c = await closing();
    await c.close('/wt');
    expect(c.asked[0]).toMatchObject({ removeWorktree: true, folders: ['/wt'] });
  });

  it('and by the filesystem’s name for it too, when the start wrote down another', async () => {
    const c = await closing(undefined, { spell: (p: string) => p.replace('/W~1', '/wt') });
    await c.close('/W~1');
    expect(c.asked[0].folders).toEqual(['/W~1', '/wt']);
  });

  it('a worktree another session is being started in is not asked for', async () => {
    const c = await closing();
    await start(c.w, { item: '2' });
    expect(await c.close('/wt')).toEqual({ closed: true, worktree: 'in-use' });
    expect(c.asked[0].removeWorktree).toBe(false);
  });

  it('only a worktree that was built for the start is written down as switchboard’s own', async () => {
    const w = await withJob();
    await start(w, { item: '1' });
    open(w, 'w1');
    await w.starts.start('s-pm', { branch: 'feat-2', prompt: 'Do it', item: '2' });
    const startId = [...(w.starts as unknown as { pending: Map<string, unknown> }).pending.keys()][0];
    w.cards.set('s-w2', 'c-w2');
    w.starts.began(startId, 'c-w2', 's-w2', true);
    const built = w.records.get('pm')!.job!.items.slice(0, 2).map((i) => i.sessions[0].built);
    expect(built).toEqual([undefined, true]);
  });

  it('a message that waited is dropped when it is no longer wanted by the time it can go', async () => {
    const c = await closing();
    c.status.now = 'needs-input';
    let wanted = true;
    const sent: string[] = [];
    const say = (text: string, still?: () => boolean): void =>
      void c.w.starts.tell('c-w1', text, () => sent.push(text), undefined, still);
    say('stop', () => wanted);
    say('news');
    wanted = false;
    c.w.submitted.length = 0;
    c.status.now = 'idle';
    c.w.starts.statusChanged('s-w1', 'idle');
    expect(c.w.submitted.map((m) => m.text)).toEqual(['news']);
    expect(sent).toEqual(['news']);
    // nothing left to say: nothing is sent, and nothing waits
    c.status.now = 'needs-input';
    say('stop', () => wanted);
    c.w.starts.statusChanged('s-w1', 'idle');
    expect(c.w.submitted).toHaveLength(1);
  });

  it('it is closed once: a second ask while the first is under way waits its turn', async () => {
    const c = await closing('silent');
    const first = c.close('/wt');
    expect(await c.close('/wt')).toEqual({ closed: false, why: 'unsure' });
    expect(c.asked).toHaveLength(1);
    c.w.starts.closeDone({ requestId: c.asked[0].requestId, closed: true, worktree: { pending: true, folder: '/wt' } });
    c.w.starts.closeDone({ requestId: c.asked[0].requestId, closed: true, worktree: { removed: true, folder: '/wt' } });
    expect(await first).toEqual({ closed: true });
  });
});

describe('a job that was told to follow the settings of now (issue 2254)', () => {
  const follow = (w: World) => w.pm.updateJob('s-pm', { follow_settings: true });

  it('a mode that is looser than the PM session’s own is held down when a worker session starts', async () => {
    const w = await withJob();
    w.settings.workerMode = 'full-auto';
    expect((await follow(w)).ok).toBe(true);
    w.mode = 'ask';
    await start(w, { item: '1' });
    expect(held(w)?.mode).toBe('ask');
    // ...and a stricter one is taken
    w.mode = 'full-auto';
    w.settings.workerMode = 'ask';
    expect((await follow(w)).ok).toBe(true);
    await start(w, { item: '2' });
    expect(held(w)?.mode).toBe('ask');
  });

  it('the models it names are what the next worker session runs on', async () => {
    const w = await withJob();
    w.settings.worker = { model: 'sonnet', effort: 'medium' };
    expect((await follow(w)).ok).toBe(true);
    await start(w, { item: '1' });
    expect(held(w)?.settings).toMatchObject({ model: 'sonnet' });
  });
});

describe('worker sessions on another AI (issue 2344)', () => {
  const CODEX = { name: 'Codex', reads: ['AGENTS.md'] };
  const ais: StartedSessionsDeps['ais'] = {
    idOf: (said) => ({ codex: 'codex', claude: 'claude-code' })[said.toLowerCase()],
    nameOf: (ai) => (ai === 'codex' ? 'Codex' : 'Claude Code'),
    words: (ai) => (ai === 'codex' ? CODEX : undefined),
    refusal: () => Promise.resolve(undefined),
    unknown: () => Promise.resolve('unknown'),
    offers: () => Promise.resolve([]),
  };
  const mixed = () => withJob({ ais, modeAllowed: () => true });
  /** It opens on the AI it was started on, as `sessions:create` does. */
  const openOn = (w: World, name: string): void => {
    const ai = w.starts.peek(w.pushed.at(-1)!.startId, w.pushed.at(-1)!.folder, `c-${name}`)?.ai;
    if (ai && ai !== 'claude-code') w.on.set(`c-${name}`, ai);
    open(w, name);
  };
  const session = (w: World, id: string) => w.records.get('pm')?.job?.items.find((i) => i.id === id)?.sessions.at(-1);
  const board = (w: World): string => {
    const r = w.pm.readJob('s-pm', {});
    return r.ok ? r.value.text : r.reason;
  };

  it('the item knows which AI each session is on, and read_job says it', async () => {
    const w = await mixed();
    await start(w, { item: '1' });
    openOn(w, 'one');
    expect(session(w, '1')).not.toHaveProperty('ai');
    // with Claude alone nothing is said about an AI
    expect(board(w)).not.toMatch(/Codex|Claude Code/);
    await start(w, { item: '2', ai: 'Codex' });
    openOn(w, 'two');
    expect(session(w, '2')?.ai).toBe('codex');
    expect(board(w)).toMatch(/\[1\] Item 1: .*worker session "[^"]*" \(working, on Claude Code\)/);
    expect(board(w)).toMatch(/\[2\] Item 2: .*worker session "[^"]*" \(working, on Codex\)/);
  });

  it('a new try stays on the AI of the one that failed, also once that one’s card is closed', async () => {
    for (const closed of [false, true]) {
      const w = await mixed();
      await start(w, { item: '1', ai: 'codex' });
      openOn(w, 'one');
      expect(w.starts.report('s-one', 'failed', 'no').ok).toBe(true);
      w.exited.add('s-one');
      if (closed) {
        w.cards.delete('s-one');
        w.on.delete('c-one');
      }
      expect(await start(w, { item: '1' })).toMatchObject({ ok: true, value: { ai: 'Codex' } });
      expect(held(w)?.ai).toBe('codex');
      // its reviewer is no new try: that one goes by the worker default
      expect((await start(w, { item: '2', purpose: 'review' })).ok).toBe(true);
      expect(held(w)?.ai).toBe('claude-code');
    }
  });

  it('an AI whose week is nearly used up gets no new work, and that one start alone is refused (issue 2345)', async () => {
    const w = await mixed();
    await start(w, { item: '1', ai: 'codex' });
    openOn(w, 'one');
    w.starts.report('s-one', 'done', 'did it');
    w.codexWeek = [{ state: 'allowed', window: 'seven_day', used: 0.95, resetsAt: Date.now() + 3_600_000 }];
    w.pm.weekChanged();
    const cards = w.pushed.length;
    const no = "no new work goes to Codex now: 95% of the user's weekly usage limit with Codex is used";
    expect(reason(await start(w, { item: '2', ai: 'codex' }))).toContain(no);
    expect(reason(await start(w, { item: '2', ai: 'codex', folder: undefined, branch: 'feat/x' }))).toContain(no);
    // nor does more work for one that has reported there
    expect(w.starts.moreWork('s-pm', 'c-one')).toMatchObject({ refused: expect.stringContaining(no) as string });
    expect(w.pushed).toHaveLength(cards);
    // the rest goes on, and the place of the refused ones is free
    expect((await start(w, { item: '2' })).ok).toBe(true);
  });

  it('a card the user moves with the AI chip: the item follows, and so does the next try', async () => {
    const w = await mixed();
    await start(w, { item: '1' });
    openOn(w, 'one');
    w.on.set('c-one', 'codex');
    w.pm.cardOpened('c-one', false);
    expect(session(w, '1')?.ai).toBe('codex');
    w.on.delete('c-one');
    w.pm.cardOpened('c-one', true);
    expect(session(w, '1')).not.toHaveProperty('ai');
  });

  it('...and it is told, word for word, what one started there is told', async () => {
    const w = await mixed();
    await start(w, { item: '1' });
    openOn(w, 'one');
    await start(w, { item: '2', ai: 'codex' });
    const there = held(w)!.standing!.replace('Item: 2, "Item 2"', 'Item: 1, "Item 1"');
    openOn(w, 'two');
    const stage = (s: string): string => s.replace(/The item is at "[^"]*" now/, '');
    const moved = w.pm.movedWords('c-one', CODEX)!;
    expect(stage(moved)).toBe(stage(there));
    expect(moved).toContain('Item: 1, "Item 1"');
    expect(moved).toContain('report_to_pm');
    // back on Claude, in a conversation that never had the first message
    const back = w.pm.movedWords('c-one')!;
    expect(back).toContain('Item: 1, "Item 1"');
    expect(back).toContain('to do the task in its first message');
    expect(back).not.toContain('While you run on');
    // nobody else's words are touched
    expect([w.pm.movedWords('plain', CODEX), w.pm.movedWords('pm', CODEX)]).toEqual([undefined, undefined]);
  });

  it("one that was started with a command keeps that command's words, there and back, and the PM's note", async () => {
    const w = await mixed();
    const had = commandInstructions({
      pmName: 'PM',
      brief: '# Brief',
      settings: pmDefaults(),
      purpose: 'work',
      task: 'Mind the blue one.',
      command: '/do-it 1',
    });
    expect(had).toContain('Mind the blue one.');
    const there = w.pm.movedWords('c-one', CODEX, had)!;
    expect(there.startsWith(had)).toBe(true);
    expect(there).toContain('## The user moved this session to Codex');
    expect(there).toContain('Codex may show them under a longer name');
    expect(there).toContain('run no command');
    // moved on to another one: only the last AI is spoken of
    const on = w.pm.movedWords('c-one', { name: 'Other' }, there)!;
    expect(on).toContain('## The user moved this session to Other');
    expect(on).not.toContain('Codex');
    // and back: word for word what it began with
    expect(w.pm.movedWords('c-one', undefined, on)).toBe(had);
  });

  it('a session that sleeps, is closed or is started again by hand keeps its AI: nothing of a start is asked twice', async () => {
    const w = await mixed();
    await start(w, { item: '1', ai: 'codex' });
    openOn(w, 'one');
    w.pm.cardOpened('c-one', true);
    expect(session(w, '1')?.ai).toBe('codex');
  });
});

describe('the name on the phone (issue 2251)', () => {
  it('a new worker session has it before it is tied to its item, and the same one after', async () => {
    const w = await withJob();
    const both = withPmStarts(w.starts, w.pm);
    const peek = () => both.peek(w.pushed.at(-1)?.startId, w.pushed.at(-1)?.folder, 'fresh');
    expect((await start(w, { item: '1' })).ok).toBe(true);
    expect(peek()?.phoneName).toBe('Repo · 1 · Item 1');
    open(w, 'w1');
    expect(w.pm.phoneName('c-w1')).toBe('Repo · 1 · Item 1');
  });

  it('one started without a job has none', async () => {
    const w = world();
    const both = withPmStarts(w.starts, w.pm);
    expect((await start(w, { prompt: 'x' })).ok).toBe(true);
    const held = both.peek(w.pushed.at(-1)?.startId, w.pushed.at(-1)?.folder, 'fresh');
    expect(held?.prompt).toContain('x');
    expect(held?.phoneName).toBeUndefined();
  });
});
