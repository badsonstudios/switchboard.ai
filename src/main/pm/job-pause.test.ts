// Pause, Resume and Stop, and the pause for the week (issue 2147), through
// `PmSessions` as the board and the tools reach them.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResumeSessions } from './job-resume';
import { PmSessions } from './pm-sessions';
import type { PlanLimitReport } from '../../shared/plan-limit';
import { pmDefaults, pmRecordsOf, type Job, type PmRecord } from '../../shared/pm';
import type { Logger } from '../log/logger';

const log = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
const T0 = Date.parse('2026-12-22T10:00:00.000Z');
const HOUR = 60 * 60_000;
const RESET = T0 + 48 * HOUR;

const week = (over: Partial<PlanLimitReport> = {}): PlanLimitReport => ({ state: 'allowed', window: 'seven_day', used: 0.93, resetsAt: RESET, ...over });

async function world(items = ['a', 'b'], withHeld = false) {
  const w = {
    records: new Map<string, PmRecord>(),
    settings: pmDefaults(),
    limits: [] as PlanLimitReport[],
    cards: new Map<string, string>(),
    states: new Map<string, string>(),
    told: [] as { cardId: string; text: string }[],
    /** worker sessions that cannot be told yet, and what waits for them */
    later: new Map<string, { text: string; onSent?: () => void; wanted?: () => boolean }[]>(),
    /** worker sessions only the user may write to; `tell` answers true for them all the same */
    held: new Set<string>(),
    pmRuns: true,
    roles: ['pm'],
    pm: undefined as unknown as PmSessions,
  };
  const make = (): PmSessions =>
    new PmSessions({
      store: {
        card: (id) =>
          id === 'pm'
            ? { providerId: 'claude-code', name: 'Runner', folder: '/repo' }
            : w.cards.has(id)
              ? { providerId: 'claude-code', name: id, folder: w.cards.get(id)!, startedBy: { cardId: 'pm' } }
              : undefined,
        pmCards: () => w.roles,
        record: (id) => structuredClone(w.records.get(id)),
        setRecord: (r) => void w.records.set(r.cardId, structuredClone(r)),
        settings: () => w.settings,
      },
      cardIdFor: (live) => live.replace(/^s-/, ''),
      runningFor: (id) => (w.pmRuns ? `s-${id}` : null),
      tell: (cardId, say, onSent, _onLost, wanted) => {
        const text = typeof say === 'string' ? say : (say() ?? '');
        const wait = w.later.get(cardId);
        if (wait) wait.push({ text, onSent, wanted });
        else {
          w.told.push({ cardId, text });
          onSent?.();
        }
        return true;
      },
      closeWorker: () => Promise.resolve({ closed: true }),
      limits: () => w.limits,
      text: () => '',
      hasCi: () => Promise.resolve(true),
      projectOf: () => Promise.resolve(null),
      projects: () => [],
      rules: () => null,
      isFolder: () => true,
      treeMadeAt: () => 0,
      stateOf: (id) => w.states.get(id) ?? 'done',
      inTurn: () => false,
      copy: () => {},
      push: () => {},
      ...(withHeld ? { resume: { held: (id: string) => (w.held.has(id) ? 'is held' : undefined) } as Partial<ResumeSessions> as ResumeSessions } : {}),
      log,
      now: () => Date.now(),
    });
  w.pm = make();
  const r = await w.pm.startJob('s-pm', { words: 'Do it' });
  if (!r.ok) throw new Error(r.reason);
  if (items.length > 0) w.pm.addItems('s-pm', { items: items.map((id) => ({ id, title: id })) });
  /** Quit and open again: what is on disk is read back, and nothing in memory is. */
  const relaunch = (): void => {
    w.pm.stop();
    const saved = JSON.parse(JSON.stringify([...w.records.values()])) as unknown;
    w.records = new Map(pmRecordsOf(saved, () => true).map((x) => [x.cardId, x]));
    w.limits = [];
    w.pm = make();
    w.pm.recover();
  };
  return { w, relaunch };
}
type World = Awaited<ReturnType<typeof world>>['w'];

const job = (w: World): Job => w.records.get('pm')!.job!;
const start = (w: World, item = 'a', args: Record<string, unknown> = {}) => w.pm.admit('pm', { item, ...args }, 0, () => false);
const why = (r: { ok: boolean }): string => (r as { reason?: string }).reason ?? '';
function worker(w: World, id: string, item: string, state: string): void {
  w.cards.set(id, `/wt/${id}`);
  w.states.set(id, state);
  const a = start(w, item);
  if (!a.ok) throw new Error(a.reason);
  w.pm.workerBegan('pm', a.value, id, id);
}

beforeEach(() => void vi.useFakeTimers({ now: T0 }));
afterEach(() => void vi.useRealTimers());

describe('Pause and Resume', () => {
  it('a paused job starts nothing, a review neither, and says so; nobody is told', async () => {
    const { w } = await world();
    expect(w.pm.control('pm', 'pause')).toEqual({ ok: true });
    expect(job(w)).toMatchObject({ state: 'paused', paused: { why: 'user' } });
    expect(why(start(w))).toContain('the user has PAUSED your work on this project');
    expect(why(start(w, 'a', { purpose: 'review' }))).toContain('PAUSED');
    expect(w.told).toEqual([]);
    // the record can still be kept
    expect(w.pm.addItems('s-pm', { items: [{ title: 'More' }] }).ok).toBe(true);
    expect(w.pm.updateItem('s-pm', { item: 'a', stage: 'QA' }).ok).toBe(true);
    expect(job(w).state).toBe('paused');
    expect(w.pm.control('pm', 'resume')).toEqual({ ok: true });
    expect(job(w).state).toBe('running');
    expect(job(w).paused).toBeUndefined();
    expect(w.told).toMatchObject([{ cardId: 'pm' }]);
    expect(w.told[0].text).toContain('resumed your work on this project');
    expect(start(w).ok).toBe(true);
  });

  it('survives a relaunch, reason and all, and starts nothing by itself', async () => {
    const { w, relaunch } = await world();
    w.pm.control('pm', 'pause');
    const before = structuredClone(job(w));
    relaunch();
    w.pm.statusChanged('s-pm', 'idle');
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(job(w)).toEqual(before);
    expect(why(start(w))).toContain('PAUSED');
  });

  it('a PM session that is not running cannot carry on, so the job stays paused', async () => {
    const { w } = await world();
    w.pm.control('pm', 'pause');
    w.pmRuns = false;
    expect(w.pm.control('pm', 'resume')).toMatchObject({ ok: false, reason: 'not-running' });
    expect(job(w).state).toBe('paused');
  });

  it('refuses what makes no sense, in a code the window has words for', async () => {
    const { w } = await world(['a']);
    expect(w.pm.control('pm', 'explode')).toMatchObject({ reason: 'bad-request' });
    expect(w.pm.control(3, 'pause')).toMatchObject({ reason: 'bad-request' });
    expect(w.pm.control('nobody', 'pause')).toMatchObject({ reason: 'not-a-pm' });
    w.pm.control('pm', 'pause');
    w.pm.endItem('s-pm', { item: 'a', ending: 'cancelled', reason: 'x' });
    // the last item ended while it was paused: finished, and not paused any more
    expect(job(w)).toMatchObject({ state: 'finished' });
    expect(job(w).paused).toBeUndefined();
    expect(w.pm.control('pm', 'pause')).toMatchObject({ reason: 'job-finished' });
  });
});

// A sleeping worker session is asked about before anything but the user wakes it.
describe('holdOn: may a worker session be set going (issue 2377)', () => {
  it('not while the work is paused or stopped, and again once it is resumed', async () => {
    const { w } = await world();
    worker(w, 'w1', 'a', 'done');
    expect(w.pm.holdOn('w1')).toBeUndefined();
    w.pm.control('pm', 'pause');
    expect(w.pm.holdOn('w1')).toBe('paused');
    w.pm.control('pm', 'stop');
    expect(w.pm.holdOn('w1')).toBe('paused');
    void w.pm.control('pm', 'resume');
    expect(w.pm.holdOn('w1')).toBeUndefined();
  });

  it('not when this week is used up as far as the user allows, which is looked at when it is asked', async () => {
    const { w } = await world();
    worker(w, 'w1', 'a', 'done');
    w.limits = [week({ used: 0.99 })];
    expect(w.pm.holdOn('w1')).toBeUndefined(); // the record alone
    expect(w.pm.holdOn('w1', true)).toBe('paused');
    expect(why(start(w, 'b'))).not.toBe('');
  });

  it('not when its item has ended, nor when there is no such PM any more; never asked of the user\'s own', async () => {
    const { w } = await world();
    worker(w, 'w1', 'a', 'done');
    worker(w, 'w2', 'b', 'done');
    w.pm.endItem('s-pm', { item: 'a', ending: 'cancelled', reason: 'x' });
    expect([w.pm.holdOn('w1'), w.pm.holdOn('w2')]).toEqual(['over', undefined]);
    w.roles = [];
    expect([w.pm.holdOn('w1'), w.pm.holdOn('w2')]).toEqual(['gone', 'gone']);
    expect([w.pm.holdOn('pm'), w.pm.holdOn('nobody')]).toEqual([undefined, undefined]);
  });
});

describe('Stop', () => {
  it('pauses, asks what is running and unreported to wrap up, and tells the PM session once', async () => {
    const { w } = await world(['a', 'b', 'c', 'd']);
    worker(w, 'w1', 'a', 'working');
    worker(w, 'w2', 'b', 'done');
    worker(w, 'w3', 'c', 'waiting');
    worker(w, 'w4', 'd', 'working');
    w.pm.endItem('s-pm', { item: 'd', ending: 'cancelled', reason: 'x' });
    expect(w.pm.control('pm', 'stop')).toEqual({ ok: true, asked: 2 });
    expect(job(w)).toMatchObject({ state: 'paused', paused: { why: 'stop' } });
    expect(w.told.map((m) => m.cardId)).toEqual(['w1', 'w3', 'pm']);
    expect(w.told[0].text).toContain('report_to_pm');
    expect(w.told[2].text).toContain('2 worker sessions still running');
    expect(why(start(w))).toContain('STOPPED');
    // a second press, or Pause on top, changes nothing
    expect(w.pm.control('pm', 'stop')).toEqual({ ok: true, asked: 0 });
    w.pm.control('pm', 'pause');
    expect(job(w).paused?.why).toBe('stop');
    expect(w.told).toHaveLength(3);
  });

  it('its report about stopping is no try, also when the job was resumed first, and the PM session hears to send it on', async () => {
    const { w, relaunch } = await world(['a']);
    worker(w, 'w1', 'a', 'working');
    w.pm.control('pm', 'stop');
    relaunch();
    w.told.length = 0;
    void w.pm.control('pm', 'resume');
    expect(w.told).toHaveLength(1);
    expect(w.told[0].text).toContain('"w1" had been asked to save the work, stop and report');
    w.pm.heard('w1', { report: 'failed' });
    const s = () => job(w).items[0].sessions[0];
    expect(s()).not.toHaveProperty('failed');
    expect(s()).not.toHaveProperty('tried');
    expect(s()).not.toHaveProperty('wrapUp');
    // sent on: from here its report is about the item again
    w.pm.heard('w1', { session: 's-pm' });
    w.pm.heard('w1', { report: 'failed' });
    expect(s()).toMatchObject({ failed: 'reported', tried: true });
  });

  it('sent on before it had reported, its next report counts', async () => {
    const { w } = await world(['a']);
    worker(w, 'w1', 'a', 'working');
    w.pm.control('pm', 'stop');
    void w.pm.control('pm', 'resume');
    w.pm.heard('w1', { session: 's-pm' });
    w.pm.heard('w1', { report: 'failed' });
    expect(job(w).items[0].sessions[0]).toMatchObject({ failed: 'reported', tried: true });
  });

  it('one that could not be told yet is not told to stop once the job goes on; a second Stop asks once', async () => {
    const { w } = await world(['a']);
    worker(w, 'w1', 'a', 'waiting');
    w.later.set('w1', []);
    w.pm.control('pm', 'stop');
    const [first] = w.later.get('w1')!;
    expect(first.wanted?.()).toBe(true);
    w.told.length = 0;
    void w.pm.control('pm', 'resume');
    expect(first.wanted?.()).toBe(false);
    // it never heard of the stop, so there is nothing to send it on from
    expect(w.told[0].text).not.toContain('had been asked');
    expect(job(w).items[0].sessions[0]).not.toHaveProperty('wrapUp');
    vi.advanceTimersByTime(1_000);
    w.pm.control('pm', 'stop');
    expect(w.later.get('w1')!.map((m) => m.wanted?.())).toEqual([false, true]);
  });

  it('a worker session that was on its way is asked too', async () => {
    const { w } = await world();
    const a = start(w);
    w.pm.control('pm', 'stop');
    w.told.length = 0;
    w.cards.set('late', '/wt/late');
    if (a.ok) w.pm.workerBegan('pm', a.value, 'late', 'late');
    expect(w.told).toMatchObject([{ cardId: 'late' }]);
    expect(job(w).items[0].sessions).toHaveLength(1);
  });

  // Issue 2344: on an AI nothing limits, with a PM that is not in full-auto any more
  it('one that only the user may write to is not asked, not counted, and named to both', async () => {
    const { w } = await world(['a', 'b'], true);
    worker(w, 'w1', 'a', 'working');
    worker(w, 'w2', 'b', 'working');
    w.held.add('w1');
    expect(w.pm.control('pm', 'stop')).toEqual({ ok: true, asked: 1, held: ['w1'] });
    expect(w.told.map((m) => m.cardId)).toEqual(['w2', 'pm']);
    expect(w.told[1].text).toContain('Nothing new is started. 1 worker session still running was asked');
    expect(w.told[1].text).toContain('"w1" was NOT asked');
    expect(w.told[1].text).toContain('Do not wait for a report from it');
    expect(job(w).items[0].sessions[0]).not.toHaveProperty('wrapUp');
  });

  it('...and with nobody else at work, the PM is told to wait for no report at all', async () => {
    const { w } = await world(['a'], true);
    worker(w, 'w1', 'a', 'working');
    w.held.add('w1');
    expect(w.pm.control('pm', 'stop')).toEqual({ ok: true, asked: 0, held: ['w1'] });
    expect(w.told.map((m) => m.cardId)).toEqual(['pm']);
    expect(w.told[0].text).toContain('Nothing new is started. "w1" was NOT asked');
    expect(w.told[0].text).not.toMatch(/No worker session is running|wait for that/);
  });

  it('ends a job that has no items, and a PM session still splitting it cannot bring it back', async () => {
    const { w } = await world([]);
    expect(w.pm.control('pm', 'stop')).toEqual({ ok: true, asked: 0 });
    // there is nothing to report on, so it has left the board already
    expect(w.records.get('pm')).toMatchObject({ past: [{ state: 'finished', items: [] }] });
    expect(why(w.pm.addItems('s-pm', { items: [{ title: 'x' }] }))).toContain('it is over');
    expect(w.records.get('pm')?.job).toBeUndefined();
    expect((await w.pm.startJob('s-pm', { words: 'Next' })).ok).toBe(true);
    expect(w.records.get('pm')?.past).toHaveLength(1);
  });
});

describe('the pause for the week', () => {
  it('comes from the usage the sessions report, stops every start, and says how much and until when', async () => {
    const { w } = await world();
    w.limits = [week({ used: 0.4 })];
    w.pm.weekChanged();
    expect(job(w).state).toBe('running');
    w.limits = [week({ used: 0.4 }), week()];
    // not even a change has to be heard: the start itself looks
    const no = why(start(w));
    expect(no).toContain('93% is used');
    expect(job(w).paused).toEqual({ why: 'week', at: new Date(T0).toISOString(), percent: 93, resetsAt: new Date(RESET).toISOString() });
    expect(w.told).toEqual([]);
  });

  it('not knowing never pauses: no reading, another window, no number, or one from a week that is over', async () => {
    const { w } = await world();
    for (const limits of [
      [],
      [week({ window: 'five_hour', used: 0.99 })],
      [week({ window: 'seven_day_opus', used: 0.99 })],
      [week({ used: undefined })],
      [week({ resetsAt: undefined })],
      [week({ resetsAt: T0 - 1 })],
    ] as PlanLimitReport[][]) {
      w.limits = limits;
      w.pm.weekChanged();
      expect(job(w).state).toBe('running');
    }
    // the limit itself is a reading, even without a number
    w.limits = [week({ state: 'reached', used: undefined })];
    w.pm.weekChanged();
    expect(job(w).paused?.percent).toBe(100);
  });

  it('switched off, or under the threshold: no pause', async () => {
    const { w } = await world();
    w.limits = [week()];
    w.settings.slowDown = { on: false, percent: 90 };
    w.pm.weekChanged();
    expect(job(w).state).toBe('running');
    w.settings.slowDown = { on: true, percent: 95 };
    w.pm.weekChanged();
    expect(job(w).state).toBe('running');
    w.settings.slowDown = { on: true, percent: 93 };
    w.pm.weekChanged();
    expect(job(w).state).toBe('paused');
  });

  it('ends when the week resets, by itself, across a relaunch; the PM session is told', async () => {
    const { w, relaunch } = await world();
    w.limits = [week()];
    w.pm.weekChanged();
    relaunch();
    // nothing has been reported since: that is not a reason to go on
    w.pm.statusChanged('s-pm', 'idle');
    await vi.advanceTimersByTimeAsync(47 * HOUR);
    expect(job(w).state).toBe('paused');
    await vi.advanceTimersByTimeAsync(HOUR + 2_000);
    expect(job(w).state).toBe('running');
    expect(w.told).toMatchObject([{ cardId: 'pm', text: expect.stringContaining('no longer holds the work up') as string }]);
  });

  it('a PM session that is not running at the reset goes on when it is back', async () => {
    const { w } = await world();
    w.limits = [week()];
    w.pm.weekChanged();
    w.pmRuns = false;
    await vi.advanceTimersByTimeAsync(49 * HOUR);
    expect(job(w).state).toBe('paused');
    w.pmRuns = true;
    w.pm.statusChanged('s-pm', 'idle');
    expect(job(w).state).toBe('running');
  });

  it('Resume goes past it until that week resets, and the next week counts again', async () => {
    const { w } = await world();
    w.limits = [week()];
    w.pm.weekChanged();
    expect(w.pm.control('pm', 'resume')).toEqual({ ok: true });
    // another session names the same reset a few minutes later, and more is used
    w.limits = [week({ used: 0.97, resetsAt: RESET + 5 * 60_000 })];
    w.pm.weekChanged();
    expect(start(w).ok).toBe(true);
    vi.setSystemTime(RESET + HOUR);
    w.limits = [week({ used: 0.95, resetsAt: RESET + 7 * 24 * HOUR })];
    w.pm.weekChanged();
    expect(job(w).paused?.why).toBe('week');
  });

  it('a higher threshold lets it go on; a pause of the user’s own does not end with the week', async () => {
    const { w } = await world();
    w.limits = [week()];
    w.pm.weekChanged();
    w.settings.slowDown = { on: true, percent: 98 };
    w.pm.weekChanged();
    expect(job(w).state).toBe('running');
    w.pm.control('pm', 'pause');
    await vi.advanceTimersByTimeAsync(60 * HOUR);
    expect(job(w).paused?.why).toBe('user');
  });
});
