// #1776: the workers each session started, and the worktree each works in.
import { describe, expect, it } from 'vitest';
import { StreamWorkers } from './stream-workers';
import type { EngineEvent } from './engine-events';
import { WORKERS_PER_SESSION_MAX, type PlaceCandidate } from '../../shared/session-workers';

const WT: PlaceCandidate[] = [
  { path: 'C:\\repo', branch: 'main', primary: true },
  { path: 'C:\\wt\\alpha', branch: 'feature/alpha' },
  { path: 'C:\\wt\\beta', branch: 'feature/beta' },
];

const start = (id: string, prompt: string, background = true): EngineEvent => ({
  type: 'worker',
  op: 'start',
  id,
  toolUseId: `toolu_${id}`,
  description: `Worker ${id}`,
  prompt,
  background,
});
const end = (id: string, state: 'done' | 'failed' | 'stopped', summary?: string): EngineEvent => ({
  type: 'worker',
  op: 'end',
  id,
  state,
  ...(summary ? { summary } : {}),
});
const listed = (...ids: string[]): EngineEvent => ({
  type: 'background-work',
  running: ids.length,
  tasks: ids.map((id) => ({ id, kind: 'local_agent', description: id, startedAt: 1 })),
});
/** let the placement read (a resolved promise) land */
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

function make(worktrees: readonly PlaceCandidate[] = WT) {
  let now = 1000;
  const store = new StreamWorkers(async () => worktrees, undefined, () => now);
  const pushes: string[][] = [];
  store.onChange((_id, workers) => pushes.push(workers.map((w) => `${w.id}:${w.state}:${w.worktree ?? '-'}`)));
  return { store, pushes, tick: (ms: number) => (now += ms) };
}

describe('StreamWorkers (#1776)', () => {
  it('lists a worker the moment it starts and places it a beat later, from its prompt', async () => {
    const { store, pushes } = make();
    store.ingest('s1', start('a', 'Work ONLY in the folder C:\\wt\\alpha'));
    expect(store.workersFor('s1')).toEqual([{ id: 'a', description: 'Worker a', state: 'working', startedAt: 1000 }]);
    await settle();
    expect(store.workersFor('s1')[0].worktree).toBe('C:\\wt\\alpha');
    expect(pushes).toEqual([['a:working:-'], ['a:working:C:\\wt\\alpha']]);
  });

  it('never hands the prompt to the window', async () => {
    const { store } = make();
    store.ingest('s1', start('a', 'SECRET in C:\\wt\\alpha'));
    await settle();
    expect(JSON.stringify(store.all())).not.toContain('SECRET');
  });

  it('keeps the latest progress line, and a placed worker that ended, with its summary', async () => {
    const { store, tick } = make();
    store.ingest('s1', start('a', 'in C:\\wt\\alpha'));
    await settle();
    store.ingest('s1', { type: 'worker', op: 'progress', id: 'a', activity: 'running npm test' });
    expect(store.workersFor('s1')[0].activity).toBe('running npm test');
    tick(5000);
    store.ingest('s1', end('a', 'done'));
    store.ingest('s1', end('a', 'done', 'opened PR 12'));
    expect(store.workersFor('s1')).toEqual([
      {
        id: 'a',
        description: 'Worker a',
        state: 'done',
        startedAt: 1000,
        endedAt: 6000,
        activity: 'opened PR 12',
        worktree: 'C:\\wt\\alpha',
      },
    ]);
  });

  it('says a repeat only once', async () => {
    const { store, pushes } = make();
    store.ingest('s1', start('a', 'in C:\\wt\\alpha'));
    await settle();
    const before = pushes.length;
    store.ingest('s1', { type: 'worker', op: 'progress', id: 'a', activity: 'x' });
    store.ingest('s1', { type: 'worker', op: 'progress', id: 'a', activity: 'x' });
    store.ingest('s1', end('a', 'failed'));
    store.ingest('s1', end('a', 'failed'));
    expect(pushes.length - before).toBe(2);
  });

  it('drops a worker that ended with no worktree: it has no row to stay in', async () => {
    const { store } = make();
    store.ingest('s1', start('r', 'Research how Orca nests worktrees'));
    await settle();
    expect(store.workersFor('s1').map((w) => w.id)).toEqual(['r']);
    store.ingest('s1', end('r', 'done'));
    expect(store.workersFor('s1')).toEqual([]);
    expect(store.all()).toEqual([]);
  });

  it('a worker that ends WHILE it is being placed is kept if it lands in a worktree, dropped if not', async () => {
    const { store } = make();
    store.ingest('s1', start('a', 'in C:\\wt\\alpha'));
    store.ingest('s1', start('r', 'no folder named'));
    store.ingest('s1', end('a', 'done'));
    store.ingest('s1', end('r', 'done'));
    await settle();
    expect(store.workersFor('s1').map((w) => `${w.id}:${w.state}:${w.worktree}`)).toEqual(['a:done:C:\\wt\\alpha']);
  });

  it("places an unplaced worker from its own tool calls, named by the call that started it", async () => {
    const { store } = make();
    store.ingest('s1', start('a', 'your ticket is 1655'));
    await settle();
    expect(store.workersFor('s1')[0].worktree).toBeUndefined();
    store.ingest('s1', { type: 'worker', op: 'touch', toolUseId: 'toolu_other', text: 'cd C:/wt/beta' });
    await settle();
    expect(store.workersFor('s1')[0].worktree).toBeUndefined();
    store.ingest('s1', { type: 'worker', op: 'touch', toolUseId: 'toolu_a', text: '{"command":"cd C:/wt/beta && ls"}' });
    await settle();
    expect(store.workersFor('s1')[0].worktree).toBe('C:\\wt\\beta');
  });

  it('stops trying to place a worker after a few of its tool calls', async () => {
    let reads = 0;
    const store = new StreamWorkers(async () => {
      reads += 1;
      return WT;
    });
    store.ingest('s1', start('a', 'nothing here'));
    await settle();
    for (let i = 0; i < 20; i += 1) {
      store.ingest('s1', { type: 'worker', op: 'touch', toolUseId: 'toolu_a', text: 'ls' });
      await settle();
    }
    expect(reads).toBe(6);
  });

  it('a new worker in a worktree replaces the finished one that was shown there', async () => {
    const { store } = make();
    store.ingest('s1', start('a', 'in C:\\wt\\alpha'));
    await settle();
    store.ingest('s1', end('a', 'failed'));
    store.ingest('s1', start('b', 'second try, in C:\\wt\\alpha'));
    await settle();
    expect(store.workersFor('s1').map((w) => `${w.id}:${w.state}`)).toEqual(['b:working']);
  });

  it('a background worker that drops off the list with no end frame reads unknown, never stopped', async () => {
    const { store } = make();
    // the order the CLI really sends: the list naming it arrives BEFORE its start
    store.ingest('s1', listed('a'));
    store.ingest('s1', start('a', 'in C:\\wt\\alpha'));
    await settle();
    expect(store.workersFor('s1')[0].state).toBe('working');
    store.ingest('s1', listed());
    expect(store.workersFor('s1')[0].state).toBe('unknown');
    // it says something, so it is alive after all
    store.ingest('s1', { type: 'worker', op: 'progress', id: 'a', activity: 'still here' });
    expect(store.workersFor('s1')[0].state).toBe('working');
  });

  it('a worker the list never named is not called unknown by an empty list', async () => {
    const { store } = make();
    store.ingest('s1', start('f', 'in C:\\wt\\alpha', false));
    await settle();
    store.ingest('s1', listed());
    expect(store.workersFor('s1')[0].state).toBe('working');
  });

  it('a foreground worker still working when its turn ends reads unknown; a background one does not', async () => {
    const { store } = make();
    store.ingest('s1', start('f', 'in C:\\wt\\alpha', false));
    store.ingest('s1', listed('b'));
    store.ingest('s1', start('b', 'in C:\\wt\\beta', true));
    await settle();
    store.ingest('s1', { type: "turn-end", failed: false, label: "result:success" });
    expect(store.workersFor('s1').map((w) => `${w.id}:${w.state}`)).toEqual(['f:unknown', 'b:working']);
    // and it is working again the moment it says something
    store.ingest('s1', { type: 'worker', op: 'progress', id: 'f', activity: 'still here' });
    expect(store.workersFor('s1')[0].state).toBe('working');
  });

  it('a worker placed by a bare NAME moves when one of its tool calls names another worktree by path', async () => {
    const pool: PlaceCandidate[] = [...WT, { path: 'C:\\wt\\orch-2', branch: 'feature/two' }];
    const { store } = make(pool);
    store.ingest('s1', start('a', 'see how orch-2 did it, then do your ticket'));
    await settle();
    expect(store.workersFor('s1')[0].worktree).toBe('C:\\wt\\orch-2');
    store.ingest('s1', { type: 'worker', op: 'touch', toolUseId: 'toolu_a', text: 'cd C:/wt/alpha && git status' });
    await settle();
    expect(store.workersFor('s1')[0].worktree).toBe('C:\\wt\\alpha');
    // a path is final: a later call elsewhere does not move it again
    store.ingest('s1', { type: 'worker', op: 'touch', toolUseId: 'toolu_a', text: 'cat C:/wt/beta/readme.md' });
    await settle();
    expect(store.workersFor('s1')[0].worktree).toBe('C:\\wt\\alpha');
  });

  it('a tool call that arrives while the worktrees are being read is not lost, and the retry asks for a fresh list', async () => {
    const asked: boolean[] = [];
    let release: (v: readonly PlaceCandidate[]) => void = () => {};
    const store = new StreamWorkers((_id, fresh) => {
      asked.push(fresh);
      // the first read is slow and predates the worktree; the retry sees it
      if (asked.length === 1) return new Promise((r) => (release = r));
      return Promise.resolve(WT);
    });
    store.ingest('s1', start('a', 'your ticket is 1655'));
    store.ingest('s1', { type: 'worker', op: 'touch', toolUseId: 'toolu_a', text: 'cd C:/wt/beta && ls' });
    release([WT[0]]);
    await settle();
    await settle();
    expect(store.workersFor('s1')[0].worktree).toBe('C:\\wt\\beta');
    expect(asked).toEqual([false, true]);
  });

  it('looks once more, then stops asking git, in a repo that has no other worktree', async () => {
    let reads = 0;
    const store = new StreamWorkers(async () => {
      reads += 1;
      return [WT[0]];
    });
    store.ingest('s1', start('a', 'explore the code'));
    await settle();
    for (let i = 0; i < 5; i += 1) {
      store.ingest('s1', { type: 'worker', op: 'touch', toolUseId: 'toolu_a', text: 'ls' });
      await settle();
    }
    expect(reads).toBe(2);
  });

  it('an end frame beats the list: a finished worker stays finished', async () => {
    const { store } = make();
    store.ingest('s1', start('a', 'in C:\\wt\\alpha'));
    await settle();
    store.ingest('s1', listed('a'));
    store.ingest('s1', end('a', 'done'));
    store.ingest('s1', listed());
    expect(store.workersFor('s1')[0].state).toBe('done');
  });

  it('ignores frames about a task it never saw start', () => {
    const { store, pushes } = make();
    store.ingest('s1', { type: 'worker', op: 'progress', id: 'bash1', activity: 'x' });
    store.ingest('s1', end('bash1', 'done'));
    expect(pushes).toEqual([]);
  });

  it('forgets a session whose process is gone, and a frame still draining does not bring it back', async () => {
    const { store, pushes } = make();
    store.ingest('s1', start('a', 'in C:\\wt\\alpha'));
    await settle();
    store.forgetSession('s1');
    expect(store.workersFor('s1')).toEqual([]);
    expect(pushes.at(-1)).toEqual([]);
    store.ingest('s1', start('b', 'in C:\\wt\\beta'));
    expect(store.workersFor('s1')).toEqual([]);
  });

  it('places nothing, and breaks nothing, when the worktrees cannot be read', async () => {
    const store = new StreamWorkers(async () => {
      throw new Error('git is missing');
    });
    store.ingest('s1', start('a', 'in C:\\wt\\alpha'));
    await settle();
    expect(store.workersFor('s1').map((w) => `${w.id}:${w.worktree}`)).toEqual(['a:undefined']);
  });

  it('keeps a bounded number, the finished ones going first', async () => {
    const { store } = make();
    store.ingest('s1', start('first', 'in C:\\wt\\beta'));
    await settle();
    store.ingest('s1', end('first', 'done'));
    for (let i = 0; i < WORKERS_PER_SESSION_MAX; i += 1) store.ingest('s1', start(`w${i}`, 'nowhere'));
    const ids = store.workersFor('s1').map((w) => w.id);
    expect(ids).toHaveLength(WORKERS_PER_SESSION_MAX);
    expect(ids).not.toContain('first');
  });

  it('a listener that throws costs nothing', () => {
    const { store } = make();
    store.onChange(() => {
      throw new Error('boom');
    });
    expect(() => store.ingest('s1', start('a', 'x'))).not.toThrow();
  });
});
