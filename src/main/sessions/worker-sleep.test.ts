import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StartedBy } from '../../shared/started-sessions';
import type { SessionStatus } from '../../shared/sessions';
import { SLEEP_AFTER_MS, SLEEP_MAIL_MAX, asleepOf, cardSleepOf, type CardSleep } from '../../shared/worker-sleep';
import type { Logger } from '../log/logger';
import { SLEEP_LOOK_MS, WorkerSleep, withSleeping, type WindowSays, type WorkerSleepDeps } from './worker-sleep';

const warned: unknown[] = [];
const log = { debug: () => undefined, info: () => undefined, error: () => undefined, warn: (...a: unknown[]) => void warned.push(a) } as unknown as Logger;

const PM = 'card-pm';
const W = 'card-w';
const OTHER = { id: 'live-pm', name: 'The PM', starter: true as const };

/** One PM and its worker session, with a process that can be ended and opened. */
function world(over: Partial<WorkerSleepDeps> = {}) {
  const links = new Map<string, StartedBy>([
    [W, { sessionId: 'live-pm', cardId: PM, title: 'The PM', at: 'T', reported: 'done' } as unknown as StartedBy],
  ]);
  const disk = new Map<string, CardSleep>();
  const live = new Map<string, { liveId: string; status: SessionStatus }>([
    [PM, { liveId: 'live-pm', status: 'idle' }],
    [W, { liveId: 'live-w1', status: 'done' }],
  ]);
  const cardOfLive = new Map([
    ['live-pm', PM],
    ['live-w1', W],
  ]);
  const is = { on: true, pm: [PM], atWork: false, held: false, kept: false, underWay: false, canResume: true, folder: true, limit: null as number | null, names: true };
  const did = {
    ended: [] as string[],
    opened: 0,
    submitted: [] as { liveId: string; text: string; id: string }[],
    told: [] as string[],
    heard: [] as string[],
    sent: 0,
    allowAll: [] as string[],
  };
  const grants = new Set<string>();
  let says: () => Promise<WindowSays> = () => Promise.resolve('clear');
  let opens: () => Promise<boolean> = () => Promise.resolve(true);
  let n = 1;
  const sleep: WorkerSleep = new WorkerSleep({
    on: () => is.on,
    started: () => [...links].map(([cardId, startedBy]) => ({ cardId, startedBy })),
    sleepOf: (c) => (disk.has(c) ? (JSON.parse(JSON.stringify(disk.get(c))) as CardSleep) : undefined),
    setSleep: (c, s) => {
      if (!links.has(c)) return false;
      if (s) disk.set(c, JSON.parse(JSON.stringify(s)) as CardSleep);
      else disk.delete(c);
      return true;
    },
    cardOf: (l) => cardOfLive.get(l) ?? null,
    live: (c) => live.get(c) ?? null,
    isPm: (c) => is.pm.includes(c),
    atWork: () => is.atWork,
    isHeld: () => is.held,
    kept: () => is.kept,
    underWay: () => is.underWay,
    canResume: () => is.canResume,
    window: () => says(),
    end: (c) => {
      const id = live.get(c)!.liveId;
      did.ended.push(id);
      live.delete(c);
      sleep.ended(id, 'asleep');
    },
    open: async (c) => {
      did.opened++;
      if (!(await opens())) return { ok: false, reason: 'failed' } as never;
      const id = `live-w${++n}`;
      live.set(c, { liveId: id, status: 'idle' });
      cardOfLive.set(id, c);
      sleep.opened(c, id);
      return { ok: true, liveId: id } as never;
    },
    folderThere: () => is.folder,
    limitedUntil: () => is.limit,
    submit: (liveId, text, id) => {
      did.submitted.push({ liveId, text, id });
      return true;
    },
    names: () => is.names,
    allowsAll: (l) => grants.has(l),
    allowAll: (l) => {
      did.allowAll.push(l);
    },
    moreWork: () => ({ note: 'Report again.', sent: () => void did.sent++ }),
    heard: (_c, from) => did.heard.push(from),
    tell: (_c, text) => did.told.push(text),
    nameOf: () => 'The worker session',
    changed: () => undefined,
    log,
    ...over,
  });
  return {
    sleep, links, disk, live, is, did, grants,
    window: (f: () => Promise<WindowSays>) => void (says = f),
    opening: (f: () => Promise<boolean>) => void (opens = f),
    /** a process that ends by itself */
    crash: (c: string) => {
      const id = live.get(c)!.liveId;
      live.delete(c);
      sleep.ended(id);
    },
    /** a quarter of an hour and a look */
    quiet: async () => {
      sleep.look();
      await vi.advanceTimersByTimeAsync(SLEEP_AFTER_MS);
      sleep.look();
      await vi.advanceTimersByTimeAsync(0);
    },
  };
}
type World = ReturnType<typeof world>;

beforeEach(() => void vi.useFakeTimers({ now: new Date('2026-01-01T00:00:00Z') }));
afterEach(() => void vi.useRealTimers());

describe('falling asleep', () => {
  it('ends the process of a finished worker session after a quiet quarter of an hour, not before', async () => {
    const w = world();
    w.sleep.start();
    await vi.advanceTimersByTimeAsync(SLEEP_AFTER_MS - 1);
    expect(w.did.ended).toEqual([]);
    await vi.advanceTimersByTimeAsync(2 * SLEEP_LOOK_MS);
    expect(w.did.ended).toEqual(['live-w1']);
    expect(w.sleep.isAsleep(W)).toBe(true);
    w.sleep.stop();
  });

  const awake: [string, (w: World) => void][] = [
    ['the setting is off', (w) => void (w.is.on = false)],
    ['it has not reported', (w) => void delete w.links.get(W)!.reported],
    ['it was opened without a task', (w) => void (w.links.get(W)!.noTask = true)],
    ['it is a PM', (w) => void w.is.pm.push(W)],
    ['the user wrote to it last', (w) => void (w.links.get(W)!.yours = true)],
    ['its turn runs', (w) => void (w.live.get(W)!.status = 'working')],
    ['it asks something', (w) => void (w.live.get(W)!.status = 'needs-input')],
    ['it waits for an approval', (w) => void (w.live.get(W)!.status = 'needs-permission')],
    ['a request is held for it', (w) => void (w.is.held = true)],
    ['something runs in the background', (w) => void (w.is.atWork = true)],
    ['it is kept by its item or the user', (w) => void (w.is.kept = true)],
    ['a message is on its way', (w) => void (w.is.underWay = true)],
    ['its conversation cannot be opened again', (w) => void (w.is.canResume = false)],
    ['it is on screen', (w) => w.window(() => Promise.resolve('shown'))],
    ['its box holds something unsent', (w) => w.window(() => Promise.resolve('draft'))],
    ['the window does not answer', (w) => w.window(() => Promise.resolve(null))],
  ];
  it.each(awake)('does not when %s', async (_why, make) => {
    const w = world();
    make(w);
    await w.quiet();
    expect(w.did.ended).toEqual([]);
    expect(w.sleep.isAsleep(W)).toBe(false);
  });

  it('is never one that the user started: it has no starter', async () => {
    const w = world();
    w.links.clear();
    await w.quiet();
    expect(w.did.ended).toEqual([]);
  });

  // the 15 minutes were over, and it changed while the window was being asked
  it.each(awake.slice(0, 13))('asks again at the moment itself: %s', async (_why, make) => {
    const w = world();
    let say: (s: WindowSays) => void = () => undefined;
    w.window(() => new Promise((r) => (say = r)));
    await w.quiet();
    make(w);
    say('clear');
    await vi.advanceTimersByTimeAsync(0);
    expect(w.did.ended).toEqual([]);
  });

  it('does not end one that was active, or that has another session, since it was asked about', async () => {
    for (const change of [
      (w: World) => w.sleep.activity(W),
      (w: World) => void w.live.set(W, { liveId: 'live-w9', status: 'done' }),
    ]) {
      const w = world();
      let say: (s: WindowSays) => void = () => undefined;
      w.window(() => new Promise((r) => (say = r)));
      await w.quiet();
      change(w);
      say('clear');
      await vi.advanceTimersByTimeAsync(0);
      expect(w.did.ended).toEqual([]);
    }
  });

  it('begins the quarter of an hour again after it was active or on screen', async () => {
    const w = world();
    w.window(() => Promise.resolve('shown'));
    await w.quiet();
    w.window(() => Promise.resolve('clear'));
    w.sleep.look();
    await vi.advanceTimersByTimeAsync(SLEEP_AFTER_MS - 1);
    w.sleep.look();
    await vi.advanceTimersByTimeAsync(0);
    expect(w.did.ended).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    w.sleep.look();
    await vi.advanceTimersByTimeAsync(0);
    expect(w.did.ended).toEqual(['live-w1']);
  });

  it('does nothing more once the app is quitting', async () => {
    const w = world();
    w.sleep.stop();
    await w.quiet();
    expect(w.did.ended).toEqual([]);
  });
});

describe('waking', () => {
  const asleep = async (over: Partial<WorkerSleepDeps> = {}): Promise<World> => {
    const w = world(over);
    await w.quiet();
    expect(w.sleep.isAsleep(W)).toBe(true);
    return w;
  };
  const mail = (w: World): string[] => (w.disk.get(W)?.mail ?? []).map((m) => m.text);

  it('is not started by being shown, only by a wake or by what the user does to it', async () => {
    const w = await asleep();
    expect(w.sleep.mayStart(W)).toBe(false);
    expect(w.sleep.mayStart(PM)).toBe(true);
    w.sleep.allow(W);
    expect(w.sleep.mayStart(W)).toBe(true);
    const v = await asleep();
    const woken = v.sleep.wake(W);
    expect(v.sleep.mayStart(W)).toBe(true);
    await woken;
    expect(v.sleep.isAsleep(W)).toBe(false);
  });

  it('puts the message in once, keeps it until it is taken, and only then opens the report again', async () => {
    const w = await asleep();
    const got = await w.sleep.send(W, OTHER, 'One more thing', 1000);
    expect(got).toEqual({ got: 'in' });
    expect(w.did.submitted).toHaveLength(1);
    const [m] = w.did.submitted;
    expect(m.liveId).toBe('live-w2');
    expect(m.text).toContain('One more thing');
    expect(m.text).toContain('Report again.');
    expect(mail(w)).toEqual(['One more thing']);
    expect(w.did.sent).toBe(0);
    w.sleep.taken('live-w2', m.id);
    w.sleep.taken('live-w2', m.id);
    expect(w.disk.has(W)).toBe(false);
    expect(w.did.sent).toBe(1);
    expect(w.did.heard).toEqual(['starter']);
  });

  it('two at once, and the user at the same moment: one start, each message once, in order', async () => {
    const w = await asleep();
    await Promise.all([
      w.sleep.send(W, OTHER, 'first', 1000),
      w.sleep.send(W, OTHER, 'second', 1000),
      w.sleep.wakeByUser(W, 'and mine'),
    ]);
    await w.sleep.wake(W);
    expect(w.did.opened).toBe(1);
    expect(w.did.submitted.map((m) => ['first', 'second', 'and mine'].find((x) => m.text.includes(x)))).toEqual(['first', 'second', 'and mine']);
    expect(new Set(w.did.submitted.map((m) => m.id)).size).toBe(3);
  });

  it('the app closed in between: the next run sends it again under the same id', async () => {
    const w = await asleep();
    await w.sleep.send(W, OTHER, 'One more thing', 1000);
    const [was] = w.did.submitted;
    w.sleep.stop();
    const next = world();
    next.disk.set(W, w.disk.get(W)!);
    next.live.delete(W);
    next.sleep.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(next.did.submitted.map((m) => m.id)).toEqual([was.id]);
    next.sleep.stop();
  });

  it('a sleeping one without a message stays asleep over a restart', async () => {
    const w = await asleep();
    const next = world();
    next.disk.set(W, w.disk.get(W)!);
    next.live.delete(W);
    next.sleep.start();
    await vi.advanceTimersByTimeAsync(5 * SLEEP_LOOK_MS);
    expect(next.did.opened).toBe(0);
    expect(next.sleep.isAsleep(W)).toBe(true);
    next.sleep.stop();
  });

  it('says why it could not be woken, and keeps the message', async () => {
    const w = await asleep();
    w.is.folder = false;
    expect(await w.sleep.send(W, OTHER, 'x', 1000)).toEqual({ got: 'failed', failed: { why: 'folder' } });
    expect(w.did.opened).toBe(0);
    // the sender was still there to be told: not twice
    expect(w.did.told).toEqual([]);
    expect(asleepOf(w.disk.get(W))).toEqual({ waiting: 1, failed: { why: 'folder' } });
    w.is.folder = true;
    w.opening(() => Promise.resolve(false));
    expect(await w.sleep.wakeByUser(W, undefined)).toEqual({ ok: false });
    expect(w.disk.get(W)?.failed).toEqual({ why: 'start' });
    w.opening(() => Promise.resolve(true));
    expect(await w.sleep.wakeByUser(W, undefined)).toEqual({ ok: true });
    expect(w.did.submitted).toHaveLength(1);
  });

  it('tells the PM when the answer to its message was given before the start failed', async () => {
    const w = await asleep();
    let done: (ok: boolean) => void = () => undefined;
    w.opening(() => new Promise((r) => (done = r)));
    const sent = w.sleep.send(W, OTHER, 'x', 1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await sent).toEqual({ got: 'waking' });
    done(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(w.did.told).toHaveLength(1);
    expect(w.did.told[0]).toContain('could not be woken');
    expect(mail(w)).toEqual(['x']);
  });

  it('one that dies before it took the message sleeps again and says so; one the app ended does not', async () => {
    const w = await asleep();
    await w.sleep.send(W, OTHER, 'x', 1000);
    w.crash(W);
    expect(w.sleep.isAsleep(W)).toBe(true);
    expect(w.disk.get(W)).toMatchObject({ failed: { why: 'start' }, mail: [{ text: 'x' }] });
    expect(w.did.told).toHaveLength(1);
    const v = await asleep();
    await v.sleep.send(W, OTHER, 'x', 1000);
    v.live.delete(W);
    v.sleep.ended('live-w2', 'restarted');
    expect(v.sleep.isAsleep(W)).toBe(false);
    expect(mail(v)).toEqual(['x']);
    // ...and it goes in with the next start, under its own id
    v.live.set(W, { liveId: 'live-w2', status: 'idle' });
    v.sleep.opened(W, 'live-w2');
    expect(v.did.submitted.map((m) => m.id)).toEqual([v.did.submitted[0].id, v.did.submitted[0].id]);
  });

  it('the end of the process it had before, heard after it woke, changes nothing', async () => {
    const w = await asleep();
    await w.sleep.send(W, OTHER, 'x', 1000);
    w.sleep.ended('live-w1');
    expect(w.sleep.isAsleep(W)).toBe(false);
    expect(w.did.told).toEqual([]);
  });

  it('waits for the usage limit, tries again after it, and lets the user go first', async () => {
    const w = await asleep();
    w.is.limit = Date.now() + 60_000;
    const until = w.is.limit;
    expect(await w.sleep.send(W, OTHER, 'x', 1000)).toEqual({ got: 'failed', failed: { why: 'limit', until } });
    w.sleep.look();
    await vi.advanceTimersByTimeAsync(0);
    expect(w.did.opened).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    w.is.limit = null;
    w.sleep.look();
    await vi.advanceTimersByTimeAsync(0);
    expect(w.did.submitted).toHaveLength(1);
    const v = await asleep();
    v.is.limit = Date.now() + 60_000;
    expect(await v.sleep.wakeByUser(W, 'go')).toEqual({ ok: true, kept: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(v.did.submitted.map((m) => m.text)).toEqual(['go']);
    expect(v.did.heard).toEqual(['user']);
  });

  it('takes no more messages than it can keep', async () => {
    const w = await asleep();
    w.opening(() => Promise.resolve(false));
    for (let i = 0; i < SLEEP_MAIL_MAX; i++) await w.sleep.send(W, OTHER, `m${i}`, 1000);
    expect(await w.sleep.send(W, OTHER, 'one too many', 1000)).toEqual({ got: 'refused', why: 'full' });
    expect(await w.sleep.wakeByUser(W, 'me too')).toEqual({ ok: false });
    expect(mail(w)).toHaveLength(SLEEP_MAIL_MAX);
  });

  it('an AI that does not name the prompts it takes has taken what was written to it', async () => {
    const w = await asleep();
    w.is.names = false;
    await w.sleep.send(W, OTHER, 'x', 1000);
    expect(w.disk.has(W)).toBe(false);
    expect(w.did.sent).toBe(1);
  });

  it('has "allow all" again only while its starter has it', async () => {
    for (const pmHasIt of [true, false]) {
      const w = world();
      w.grants.add('live-w1');
      if (pmHasIt) w.grants.add('live-pm');
      await w.quiet();
      await w.sleep.wake(W);
      expect(w.did.allowAll).toEqual(pmHasIt ? ['live-w2'] : []);
    }
  });

  it('is found by the id its PM knew it by, asleep and awake', async () => {
    const w = await asleep();
    expect(w.sleep.refOf('live-w1')).toBe(W);
    expect(w.sleep.refOf(W)).toBe(W);
    await w.sleep.wake(W);
    expect(w.sleep.refOf('live-w1')).toBe('live-w2');
    expect(w.sleep.refOf(` @${W} `)).toBe('live-w2');
    expect(w.sleep.refOf('Some name')).toBe('Some name');
    expect(w.sleep.refOf(undefined)).toBeUndefined();
  });

  it('switched off, one that sleeps goes on sleeping and still wakes', async () => {
    const w = await asleep();
    w.is.on = false;
    w.sleep.look();
    expect(w.sleep.isAsleep(W)).toBe(true);
    expect(await w.sleep.send(W, OTHER, 'x', 1000)).toEqual({ got: 'in' });
  });
});

describe('what is kept and listed', () => {
  it('reads a ragged sleep back as awake, and never another session\'s message as the user\'s', () => {
    for (const raw of [undefined, null, 'x', [], {}, { at: 5 }, { mail: 'x' }, { mail: [{ id: '', text: 'x' }] }]) {
      expect(cardSleepOf(raw)).toBeUndefined();
    }
    expect(cardSleepOf({ at: 'T', failed: { why: 'nonsense' }, mail: [{ id: 'a', text: 'x', from: { id: 3 } }, { id: 'b', text: 'y' }] })).toEqual({
      at: 'T',
      mail: [{ id: 'b', text: 'y' }],
    });
    expect(asleepOf({ mail: [{ id: 'b', text: 'y' }] })).toBeUndefined();
  });

  it('lists a sleeping one once, under its card, and not the process it had', () => {
    const row = { name: 'a', folder: '/a', providerId: 'claude', status: 'done' as const, exited: false };
    const identity = { title: 'Worker', folder: '/w', providerId: 'claude' } as never;
    const out = withSleeping(
      [{ id: 'live-w1', ...row }, { id: 'live-pm', ...row }] as never,
      [{ cardId: W, liveId: 'live-w1', identity, asleep: true }, { cardId: PM, liveId: 'live-pm', identity, asleep: false }]
    );
    expect(out.map((s) => [s.id, s.asleep ?? false])).toEqual([['live-pm', false], [W, true]]);
  });
});
