// Pause, Stop and Resume with several PMs in a project (issue 2353): one PM's
// touch no other, and Pause all, Stop all and Resume all in the project's menu
// (`PmSessions.controlProject`) leave alone what the user had paused by itself.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PmSessions } from './pm-sessions';
import type { ResumeSessions } from './job-resume';
import type { PlanLimitReport } from '../../shared/plan-limit';
import { openJobs, pmDefaults, pmRecordsOf, type JobControl, type JobPause, type PmRecord } from '../../shared/pm';
import type { Logger } from '../log/logger';

const log = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
const T0 = Date.parse('2026-12-27T10:00:00.000Z');
const HOUR = 60 * 60_000;
const RESET = T0 + 48 * HOUR;
const PMS = ['a', 'b', 'c'];
const full: PlanLimitReport = { state: 'allowed', window: 'seven_day', used: 0.93, resetsAt: RESET };

/** A project with three PMs; `busy` have a job with one item. `z` is a PM of another project, and at work. */
async function world(busy: readonly string[] = ['a', 'b']) {
  const w = {
    records: new Map<string, PmRecord>(),
    settings: pmDefaults(),
    limits: [] as PlanLimitReport[],
    workers: new Map<string, string>(),
    told: [] as { cardId: string; text: string }[],
    closed: new Set<string>(),
    otherAi: new Set<string>(),
    pm: undefined as unknown as PmSessions,
  };
  const make = (resume?: Partial<ResumeSessions>): PmSessions =>
    new PmSessions({
      store: {
        card: (id) =>
          [...PMS, 'z'].includes(id)
            ? { providerId: w.otherAi.has(id) ? 'codex-acp' : 'claude-code', name: `PM ${id}`, folder: `/repo-${id}` }
            : w.workers.has(id)
              ? { providerId: 'claude-code', name: id, folder: `/wt/${id}`, startedBy: { cardId: w.workers.get(id)! } }
              : undefined,
        pmCards: () => [...PMS, 'z'],
        record: (id) => structuredClone(w.records.get(id)),
        setRecord: (r) => void w.records.set(r.cardId, structuredClone(r)),
        settings: () => w.settings,
      },
      cardIdFor: (live) => live.replace(/^s-/, ''),
      runningFor: (id) => (w.closed.has(id) ? null : `s-${id}`),
      tell: (cardId, say, onSent) => {
        w.told.push({ cardId, text: typeof say === 'string' ? say : (say() ?? '') });
        onSent?.();
        return true;
      },
      closeWorker: () => Promise.resolve({ closed: true }),
      limits: () => w.limits,
      text: () => '',
      hasCi: () => Promise.resolve(true),
      projectOf: () => Promise.resolve(null),
      projects: () => [
        { id: 'p', name: 'Shop', primaryPath: '/repo', pms: PMS },
        { id: 'q', name: 'Other', primaryPath: '/other', pms: ['z'] },
      ],
      rules: () => null,
      isFolder: (f) => f !== '/repo-gone',
      treeMadeAt: () => 0,
      stateOf: (id) => (w.workers.has(id) ? 'working' : 'done'),
      inTurn: () => false,
      copy: () => {},
      push: () => {},
      ...(resume ? { resume: resume as ResumeSessions } : {}),
      log,
      now: () => Date.now(),
    });
  w.pm = make();
  for (const id of [...busy, 'z']) {
    const r = await w.pm.startJob(`s-${id}`, { words: `Work of ${id}` });
    if (!r.ok) throw new Error(r.reason);
    w.pm.addItems(`s-${id}`, { items: [{ id: `${id}1`, title: `${id}1` }] });
  }
  const relaunch = (): void => {
    w.pm.stop();
    const saved = JSON.parse(JSON.stringify([...w.records.values()])) as unknown;
    w.records = new Map(pmRecordsOf(saved, () => true).map((x) => [x.cardId, x]));
    w.pm = make();
    w.pm.recover();
  };
  return { w, relaunch, make };
}
type World = Awaited<ReturnType<typeof world>>['w'];

const pauseOf = (w: World, id: string): JobPause | undefined => openJobs(w.records.get(id))[0]?.paused;
const states = (w: World): string => [...PMS, 'z'].map((id) => `${id}:${openJobs(w.records.get(id))[0]?.state ?? '-'}`).join(' ');
const all = async (w: World, what: JobControl) => {
  const r = await w.pm.controlProject('p', what);
  if (!r.ok) throw new Error(r.reason);
  return r;
};
const canStart = (w: World, id: string): boolean => w.pm.admit(id, { item: `${id}1` }, 0, () => false).ok;
function worker(w: World, id: string, of: string): void {
  const a = w.pm.admit(of, { item: `${of}1` }, 0, () => false);
  if (!a.ok) throw new Error(a.reason);
  w.workers.set(id, of);
  w.pm.workerBegan(of, a.value, id, id);
}

beforeEach(() => void vi.useFakeTimers({ now: T0 }));
afterEach(() => void vi.useRealTimers());

describe('one PM of several', () => {
  it('pausing one leaves the others at work, also after a restart', async () => {
    const { w, relaunch } = await world();
    expect(w.pm.control('a', 'pause')).toEqual({ ok: true });
    expect(states(w)).toBe('a:paused b:running c:- z:running');
    expect([canStart(w, 'a'), canStart(w, 'b')]).toEqual([false, true]);
    relaunch();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(states(w)).toBe('a:paused b:running c:- z:running');
    expect([canStart(w, 'a'), canStart(w, 'b')]).toEqual([false, true]);
    expect(w.pm.control('a', 'resume')).toMatchObject({ ok: true });
    expect(states(w)).toBe('a:running b:running c:- z:running');
  });

  it('stopping one asks its own worker sessions alone', async () => {
    const { w } = await world();
    worker(w, 'wa', 'a');
    worker(w, 'wb', 'b');
    expect(w.pm.control('a', 'stop')).toEqual({ ok: true, asked: 1 });
    expect(w.told.map((m) => m.cardId)).toEqual(['wa', 'a']);
    expect(states(w)).toBe('a:paused b:running c:- z:running');
  });

  it('the report on a job says which PM it is from, when there are several', async () => {
    const { w } = await world(['a']);
    const ask = (id: string): string => {
      const r = w.pm.endItem(`s-${id}`, { item: `${id}1`, ending: 'cancelled', reason: 'x' });
      return JSON.stringify(r);
    };
    expect(ask('a')).toContain('it is from you, ');
    expect(ask('a')).not.toContain('PM b');
    // the only PM of its project has nobody to be told apart from
    expect(ask('z')).toContain('Write its final report');
    expect(ask('z')).not.toContain('it is from you');
  });

  it('the number at once is its own', async () => {
    const { w } = await world();
    expect(w.pm.setAtOnce('a', 1)).toEqual({ ok: true });
    const start = (id: string) => w.pm.admit(id, { item: `${id}1` }, 1, () => false).ok;
    expect([start('a'), start('b')]).toEqual([false, true]);
  });
});

describe('Pause all, Stop all and Resume all', () => {
  it('pause every PM of the project that has work, and no other project', async () => {
    const { w } = await world();
    expect(await all(w, 'pause')).toEqual({ ok: true, done: ['a', 'b'], left: [], refused: [], asked: 0 });
    expect(states(w)).toBe('a:paused b:paused c:- z:running');
    expect(pauseOf(w, 'a')).toMatchObject({ why: 'user', all: true });
    // again: nothing is left to pause
    expect((await all(w, 'pause')).done).toEqual([]);
    expect((await all(w, 'resume')).done).toEqual(['a', 'b']);
    expect(states(w)).toBe('a:running b:running c:- z:running');
  });

  it('Resume all leaves what the user had paused by itself, and names it; also after a restart', async () => {
    const { w, relaunch } = await world();
    w.pm.control('a', 'pause');
    expect((await all(w, 'pause')).done).toEqual(['b']);
    relaunch();
    expect(await all(w, 'resume')).toMatchObject({ done: ['b'], left: ['a'], refused: [] });
    expect(states(w)).toBe('a:paused b:running c:- z:running');
    // its own Resume is what ends it
    expect(w.pm.control('a', 'resume')).toMatchObject({ ok: true });
    expect(states(w)).toBe('a:running b:running c:- z:running');
  });

  it('Stop all asks the worker sessions of one paused by itself too, and Resume all still leaves that one', async () => {
    const { w } = await world();
    worker(w, 'wa', 'a');
    worker(w, 'wb', 'b');
    w.pm.control('a', 'pause');
    expect(await all(w, 'stop')).toMatchObject({ done: ['a', 'b'], asked: 2 });
    expect([pauseOf(w, 'a'), pauseOf(w, 'b')]).toMatchObject([{ why: 'stop' }, { why: 'stop', all: true }]);
    expect(pauseOf(w, 'a')?.all).toBeUndefined();
    expect(await all(w, 'resume')).toMatchObject({ done: ['b'], left: ['a'] });
  });

  it('Stop all names the worker sessions it could not ask (issue 2344)', async () => {
    const { w, make } = await world();
    worker(w, 'wa', 'a');
    worker(w, 'wb', 'b');
    w.pm = make({ held: (id) => (id === 'wa' ? 'is held' : undefined) });
    expect(await all(w, 'stop')).toMatchObject({ done: ['a', 'b'], asked: 1, held: ['wa'] });
  });

  it('one stopped by itself after Pause all is the user’s own from then on', async () => {
    const { w } = await world();
    await all(w, 'pause');
    w.pm.control('a', 'stop');
    expect(await all(w, 'resume')).toMatchObject({ done: ['b'], left: ['a'] });
  });

  it('a job that comes in while all are paused is held with the others, and goes on with them', async () => {
    const { w } = await world();
    await all(w, 'pause');
    await w.pm.startJob('s-a', { words: 'One more' });
    expect(openJobs(w.records.get('a')).map((j) => j.state)).toEqual(['paused', 'paused']);
    await all(w, 'resume');
    expect(openJobs(w.records.get('a')).map((j) => j.state)).toEqual(['running', 'running']);
  });

  it('the weekly limit holds every PM, and Resume all goes past it for each; one paused by itself stays', async () => {
    const { w } = await world(['a', 'b', 'c']);
    w.pm.control('c', 'pause');
    w.limits = [full];
    w.pm.weekChanged();
    expect(['a', 'b', 'c', 'z'].map((id) => pauseOf(w, id)?.why)).toEqual(['week', 'week', 'user', 'week']);
    expect(await all(w, 'resume')).toMatchObject({ done: ['a', 'b'], left: ['c'] });
    w.pm.weekChanged();
    expect(states(w)).toBe('a:running b:running c:paused z:paused');
  });

  it('Pause all over the pause for the week: the reset does not start it again', async () => {
    const { w } = await world();
    w.limits = [full];
    w.pm.weekChanged();
    await all(w, 'pause');
    w.limits = [];
    await vi.advanceTimersByTimeAsync(72 * HOUR);
    expect(states(w)).toBe('a:paused b:paused c:- z:running');
  });

  it('a PM that is closed is refused by name and stays paused, and the others go on', async () => {
    const { w } = await world();
    await all(w, 'pause');
    w.closed.add('a');
    expect(await all(w, 'resume')).toMatchObject({ done: ['b'], refused: [{ cardId: 'a', reason: 'not-running' }] });
    expect(states(w)).toBe('a:paused b:running c:- z:running');
    // still the pause of all: the next Resume all takes it along
    w.closed.delete('a');
    expect((await all(w, 'resume')).done).toEqual(['a']);
  });

  it('one on another AI is a PM like any other (issue 2345); a project that is gone and a word nobody knows are refused', async () => {
    const { w } = await world();
    w.otherAi.add('a');
    expect((await all(w, 'pause')).done).toEqual(['a', 'b']);
    expect(await w.pm.controlProject('nope', 'pause')).toMatchObject({ ok: false, reason: 'no-project' });
    expect(await w.pm.controlProject('p', 'explode')).toMatchObject({ ok: false, reason: 'bad-request' });
    expect(await w.pm.controlProject(undefined, 'pause')).toMatchObject({ ok: false, reason: 'bad-request' });
  });
});
