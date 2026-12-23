// `start_session` for a PM session (issue 2143): the switch it overrides, the
// cap, the item, and what Settings fills in. The real `PmSessions` decides, so
// what is held here is the two modules together.
import { describe, expect, it, vi } from 'vitest';
import type { StartOffer } from '../../shared/models';
import { StartedSessions, type StartedSessionsDeps } from './started-sessions';
import type { AutonomyMode, SessionSummary } from '../../shared/sessions';
import type { StartCardRequest, StartedBy } from '../../shared/started-sessions';
import { pmDefaults, type PmRecord } from '../../shared/pm';
import { NO_RULES, type ProjectRules } from '../../shared/pm-rules';
import type { WorktreeJob } from '../../shared/projects';
import { PmSessions } from '../pm/pm-sessions';
import type { Logger } from '../log/logger';

const log = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;

const OFFERS: StartOffer[] = [
  { value: 'opus', efforts: ['low', 'medium', 'high'] },
  { value: 'sonnet', efforts: ['low', 'medium', 'high'] },
  { value: 'haiku', efforts: [] },
];

function world(over: Partial<StartedSessionsDeps> = {}) {
  const w = {
    on: true,
    mode: 'full-auto' as AutonomyMode | null,
    offers: OFFERS as StartOffer[] | null,
    settings: pmDefaults(),
    /** live id -> card id */
    cards: new Map<string, string>([['s-pm', 'pm'], ['s-plain', 'plain']]),
    exited: new Set<string>(),
    links: new Map<string, StartedBy>(),
    roles: new Set<string>(['pm']),
    records: new Map<string, PmRecord>(),
    pushed: [] as StartCardRequest[],
    submitted: [] as { liveId: string; text: string }[],
    starts: undefined as unknown as StartedSessions,
    pm: undefined as unknown as PmSessions,
    rules: null as ProjectRules | null,
  };
  const running = (cardId: string): string | null =>
    [...w.cards].find(([live, c]) => c === cardId && !w.exited.has(live))?.[0] ?? null;
  w.pm = new PmSessions({
    store: {
      card: (id) =>
        [...w.cards.values()].includes(id)
          ? { providerId: 'claude-code', name: id, folder: '/repo', ...(w.links.get(id) ? { startedBy: w.links.get(id)! } : {}) }
          : undefined,
      pmCards: () => [...w.roles],
      setPm: (id, on) => void (on ? w.roles.add(id) : w.roles.delete(id)),
      record: (id) => structuredClone(w.records.get(id)),
      setRecord: (r) => void w.records.set(r.cardId, structuredClone(r)),
      settings: () => w.settings,
    },
    cardIdFor: (id) => w.cards.get(id) ?? null,
    runningFor: running,
    hasTools: () => true,
    submit: () => true,
    text: () => 'THE BRIEF',
    hasCi: () => Promise.resolve(true),
    projectOf: () => Promise.resolve({ id: 'p', name: 'Repo', copyInRepo: false }),
    rules: () => w.rules && { rules: w.rules },
    isFolder: () => true,
    stateOf: () => 'working',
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
      startingOn: () => w.on,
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
  const w = world(over);
  const r = await w.pm.startJob('pm', { text: 'Tickets', templateId: 'code', atOnce });
  if (!r.ok) throw new Error(r.message);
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

describe('the switch', () => {
  it('off: an ordinary session is refused, a PM session starts and owns its worker sessions', async () => {
    const w = await withJob();
    w.on = false;
    expect(reason(await w.starts.start('s-plain', { folder: '/wt', prompt: 'x' }))).toContain('turned off');
    expect((await start(w, { item: '1' })).ok).toBe(true);
    open(w, 'w1');
    expect(w.starts.owns('s-pm', 'c-w1')).toBe(true);
    // the role taken away, the switch decides again
    w.roles.delete('pm');
    expect(w.starts.owns('s-pm', 'c-w1')).toBe(false);
    expect((await start(w, {})).ok).toBe(false);
  });

  it('an ordinary session has no cap and no items', async () => {
    const w = await withJob();
    for (let i = 0; i < 8; i++) {
      const r = await w.starts.start('s-plain', { folder: '/wt', prompt: 'x' });
      expect(r.ok).toBe(true);
      expect(r.ok && r.value).not.toHaveProperty('atOnce');
    }
    expect(held(w)?.ai).toBeUndefined();
    expect(held(w)?.prompt).not.toContain('THE BRIEF');
    for (const args of [{ item: '1' }, { purpose: 'review' }]) {
      expect(reason(await w.starts.start('s-plain', { folder: '/wt', prompt: 'x', ...args }))).toContain('are for a PM session');
    }
    // `null` and '' are how some callers spell "left out"
    expect((await w.starts.start('s-plain', { folder: '/wt', prompt: 'x', item: null, purpose: '' })).ok).toBe(true);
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
    expect(heard.mock.calls).toEqual([['c-w1', 'report']]);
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
    expect(more?.note).toContain('call report_to_orchestrator exactly once more');
    // nothing moves until the message has really gone in
    expect(w.links.get('c-w1')?.reported).toBe('done');
    more?.sent();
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
    await w.starts.start('s-plain', { folder: '/wt', prompt: 'x' });
    open(w, 'w1');
    w.starts.report('s-w1', 'done', 'did it');
    expect(w.starts.moreWork('s-plain', 'c-w1')).toBeNull();
    expect(w.starts.moreWork('s-pm', 'c-w1')).toBeNull();
    expect(w.starts.moreWork('nobody', 'c-w1')).toBeNull();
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

it('a PM feature that breaks leaves an ordinary start behind', async () => {
  const bad = (): never => {
    throw new Error('x');
  };
  const w = world({ pm: { isPm: bad, admit: bad, workerPromptFor: bad, workerBegan: bad, heard: bad } });
  const r = await w.starts.start('s-pm', { folder: '/wt', prompt: 'Do it' });
  expect(r.ok).toBe(true);
  expect(held(w)?.prompt).toContain('report_to_orchestrator');
});

describe('a start command (issue 2145)', () => {
  async function commanded(rules: Partial<ProjectRules> = {}, over: Partial<StartedSessionsDeps> = {}): Promise<World> {
    const w = world(over);
    w.rules = { ...NO_RULES, startCommand: '/start-ticket {item}', ...rules };
    const r = await w.pm.startJob('pm', { text: 'Tickets', templateId: 'simple' });
    if (!r.ok) throw new Error(r.message);
    w.pm.addItems('s-pm', { items: ['1', '2', '3'].map((id) => ({ id, title: `Item ${id}` })) });
    return w;
  }
  const item = (w: World, n: number) => w.records.get('pm')!.job!.items[n];

  it('the card is handed the command alone, its name, and the words that go beside it', async () => {
    const w = await commanded();
    expect((await start(w, { item: '1' })).ok).toBe(true);
    expect(held(w)).toMatchObject({ prompt: '/start-ticket 1', command: 'start-ticket' });
    expect(held(w)?.standing).toContain('Do it');
    expect(held(w)?.standing).toContain('report_to_orchestrator');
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
});
