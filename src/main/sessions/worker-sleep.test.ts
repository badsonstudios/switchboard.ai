import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StartedBy } from '../../shared/started-sessions';
import type { SessionStatus } from '../../shared/sessions';
import { SLEEP_AFTER_MS, SLEEP_MAIL_MAX, asleepOf, cardSleepOf, unreadOf, type CardSleep, type SleepHold } from '../../shared/worker-sleep';
import type { Logger } from '../log/logger';
import { statusChangeIsActivity } from './idle-note';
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
  const is = { on: true, pm: [PM], atWork: false, scheduled: false, held: false, kept: false, underWay: false, canResume: true, folder: true, limit: null as number | null, names: true, hold: undefined as SleepHold | undefined };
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
    atWork: () => is.atWork || is.scheduled,
    scheduled: () => is.scheduled,
    isHeld: () => is.held,
    holdOf: () => is.hold,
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
    ['a message has not been taken yet', (w) => void w.disk.set(W, { mail: [{ id: 'm', text: 'x', from: OTHER }] })],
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
  it.each(awake.slice(0, 14))('asks again at the moment itself: %s', async (_why, make) => {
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

  it('a turn counts however short it is: one between two looks begins the quarter of an hour again', async () => {
    const w = world();
    w.sleep.start();
    const turn = (status: SessionStatus): void => {
      const row = w.live.get(W)!;
      const was = row.status;
      row.status = status;
      // the app's rule for what counts as one, where it hears of every status
      if (statusChangeIsActivity(was, status)) w.sleep.activity(W);
    };
    for (let round = 0; round < 6; round++) {
      await vi.advanceTimersByTimeAsync(10_000);
      turn('working');
      await vi.advanceTimersByTimeAsync(20_000);
      turn('done');
      await vi.advanceTimersByTimeAsync(270_000);
    }
    expect(w.did.ended).toEqual([]);
    // from idle to done and back is nobody at work in it
    await vi.advanceTimersByTimeAsync(500_000);
    expect(w.did.ended).toEqual([]);
    turn('idle');
    turn('done');
    await vi.advanceTimersByTimeAsync(260_000);
    expect(w.did.ended).toEqual(['live-w1']);
    w.sleep.stop();
  });

  it('one that holds back what waits for it does sleep, and keeps that', async () => {
    const w = world();
    w.is.hold = 'paused';
    w.disk.set(W, { mail: [{ id: 'm', text: 'x', from: OTHER }] });
    await w.quiet();
    expect(w.did.ended).toEqual(['live-w1']);
    expect(w.disk.get(W)).toMatchObject({ at: expect.any(String) as string, mail: [{ id: 'm' }] });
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

  it('takes no more messages of other sessions than it can keep; what the user writes always goes in (issue 2432)', async () => {
    const w = await asleep();
    w.opening(() => Promise.resolve(false));
    for (let i = 0; i < SLEEP_MAIL_MAX; i++) await w.sleep.send(W, OTHER, `m${i}`, 1000);
    expect(await w.sleep.send(W, OTHER, 'one too many', 1000)).toEqual({ got: 'refused', why: 'full' });
    expect(mail(w)).toHaveLength(SLEEP_MAIL_MAX);
    expect(await w.sleep.wakeByUser(W, 'me too')).toEqual({ ok: true, kept: true });
    expect(await w.sleep.wakeByUser(W, 'and this')).toEqual({ ok: true, kept: true });
    expect(await w.sleep.send(W, OTHER, 'still one too many', 1000)).toEqual({ got: 'refused', why: 'full' });
    // ...and is read back with the rest when the app starts again
    const read = cardSleepOf(JSON.parse(JSON.stringify(w.disk.get(W))));
    expect(read?.mail).toHaveLength(SLEEP_MAIL_MAX + 2);
    expect(read?.mail?.slice(-2).map((m) => m.text)).toEqual(['me too', 'and this']);
    const more = Array.from({ length: SLEEP_MAIL_MAX + 5 }, (_, i) => ({ id: `m${i}`, text: 'x', from: OTHER }));
    expect(cardSleepOf({ at: 'T', mail: more })?.mail).toHaveLength(SLEEP_MAIL_MAX);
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

describe('what is stopped is not set going by a message (review round 1)', () => {
  const HOLDS: SleepHold[] = ['paused', 'closed', 'over', 'gone'];
  const waiting = async (hold: SleepHold | undefined, text = 'go on'): Promise<World> => {
    const w = world();
    await w.quiet();
    w.disk.set(W, { ...w.disk.get(W)!, mail: [{ id: 'm1', text, from: OTHER }] });
    w.is.hold = hold;
    return w;
  };
  const tick = () => vi.advanceTimersByTimeAsync(0);
  const words = (w: World) => w.did.submitted.map((m) => m.id);

  it.each(HOLDS)('%s: not at the start of the app, and not by waiting; the message stays', async (hold) => {
    const w = await waiting(hold);
    w.sleep.start();
    await vi.advanceTimersByTimeAsync(5 * SLEEP_LOOK_MS);
    expect(w.did.opened).toBe(0);
    expect(w.disk.get(W)?.mail).toHaveLength(1);
    // the same with nothing in the way does start it
    w.is.hold = undefined;
    await vi.advanceTimersByTimeAsync(SLEEP_LOOK_MS);
    expect([w.did.opened, words(w)]).toEqual([1, ['m1']]);
    w.sleep.stop();
  });

  it.each(HOLDS)('%s: not when the usage limit is over', async (hold) => {
    const w = await waiting(undefined);
    w.is.limit = Date.now() + 60_000;
    await w.sleep.wake(W);
    expect(w.disk.get(W)?.failed).toMatchObject({ why: 'limit' });
    w.is.hold = hold;
    w.is.limit = null;
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    w.sleep.look();
    await tick();
    expect(w.did.opened).toBe(0);
    w.is.hold = undefined;
    w.sleep.look();
    await tick();
    expect(words(w)).toEqual(['m1']);
  });

  it.each(HOLDS)('%s: a message sent to it is kept, and the sender is told what is in the way', async (hold) => {
    const w = await waiting(undefined);
    w.is.hold = hold;
    expect(await w.sleep.send(W, OTHER, 'more', 1000)).toEqual({ got: 'held', hold });
    expect(w.did.opened).toBe(0);
    expect(w.disk.get(W)?.mail).toHaveLength(2);
    expect(w.did.told).toEqual([]);
  });

  it('resumed, it goes in at once and not at the next look', async () => {
    const w = await waiting('paused');
    w.sleep.start();
    await tick();
    w.is.hold = undefined;
    w.sleep.workChanged();
    await vi.advanceTimersByTimeAsync(1);
    expect(words(w)).toEqual(['m1']);
    w.sleep.stop();
  });

  it('the user may wake it: what waits goes in, but not into work that is paused', async () => {
    for (const hold of HOLDS) {
      const w = await waiting(hold);
      expect(await w.sleep.wakeByUser(W, undefined)).toEqual({ ok: true });
      expect([hold, words(w)]).toEqual([hold, hold === 'paused' ? [] : ['m1']]);
      expect(w.disk.get(W)?.mail).toHaveLength(1);
      w.is.hold = undefined;
      w.sleep.look();
      expect(words(w)).toEqual(['m1']);
    }
  });

  it('one whose AI cannot be used now is not woken by the user either, and keeps what waits (issue 2344)', async () => {
    const w = await waiting('held');
    expect(await w.sleep.wakeByUser(W, 'mine')).toEqual({ ok: false });
    expect(await w.sleep.wakeByUser(W, undefined)).toEqual({ ok: false });
    expect(w.did.opened).toBe(0);
    expect(w.disk.get(W)?.mail?.map((m) => m.id)).toEqual(['m1']);
    w.sleep.look();
    w.is.hold = undefined;
    w.sleep.look();
    await tick();
    expect(words(w)).toEqual(['m1']);
  });

  it('what the user wrote goes in, also into paused work, and does not take the other one with it', async () => {
    const w = await waiting('paused');
    expect(await w.sleep.wakeByUser(W, 'mine')).toEqual({ ok: true, kept: true });
    await tick();
    expect(w.did.submitted.map((m) => m.text)).toEqual(['mine']);
    w.sleep.taken('live-w2', w.did.submitted[0].id);
    expect(w.disk.get(W)?.mail?.map((m) => m.id)).toEqual(['m1']);
  });

  it('the user goes first where a message only tried', async () => {
    const w = await waiting('over');
    const [, mine] = await Promise.all([w.sleep.wake(W), w.sleep.wakeByUser(W, undefined)]);
    expect(mine).toEqual({ ok: true });
    expect(w.did.opened).toBe(1);
  });

  it('a project command wakes it, and what is held back stays where it is', async () => {
    const w = await waiting('over');
    await w.sleep.wake(W, 'command');
    expect([w.did.opened, words(w)]).toEqual([1, []]);
    expect(w.disk.get(W)?.mail).toHaveLength(1);
  });

  it('the user woke it, and it slept again since: a command that wakes it does not let in what is held back (issue 2432)', async () => {
    const w = await waiting('over');
    w.disk.set(W, { at: 'T' });
    await w.sleep.wakeByUser(W, undefined);
    await w.quiet();
    expect(w.sleep.isAsleep(W)).toBe(true);
    w.disk.set(W, { ...w.disk.get(W)!, mail: [{ id: 'm2', text: 'Later', from: OTHER }] });
    await w.sleep.wake(W, 'command');
    expect([w.sleep.isAsleep(W), words(w)]).toEqual([false, []]);
  });

  it.each(HOLDS)('%s: a restart does not start one that was awake, with a message held back (issue 2432)', async (hold) => {
    const w = await waiting(hold);
    // the user had woken it: no process now, and its card does not say that it sleeps
    w.disk.set(W, { mail: w.disk.get(W)!.mail });
    w.sleep.start();
    await vi.advanceTimersByTimeAsync(5 * SLEEP_LOOK_MS);
    expect([w.did.opened, words(w), w.disk.get(W)?.mail?.length]).toEqual([0, [], 1]);
    // the end of what was in the way does
    w.is.hold = undefined;
    await vi.advanceTimersByTimeAsync(SLEEP_LOOK_MS);
    expect([w.did.opened, words(w)]).toEqual([1, ['m1']]);
    w.sleep.stop();
  });

  it('the user was the last to write to it, and the app closed before it had read what waits: that goes in when it is opened, but for a pause (issue 2432)', async () => {
    for (const hold of HOLDS) {
      const w = await waiting(hold);
      // both were let in then, because the user was in it; what let them in is gone with the app, and `yours` is not
      w.disk.set(W, { mail: [...w.disk.get(W)!.mail!, { id: 'm2', text: 'mine' }] });
      w.links.get(W)!.yours = true;
      w.live.set(W, { liveId: 'live-w1', status: 'idle' });
      w.sleep.opened(W, 'live-w1');
      expect([hold, words(w)]).toEqual([hold, hold === 'paused' ? ['m2'] : ['m1', 'm2']]);
    }
  });

  it('the user restarts it: that is the user opening it, so what is held back goes in, but for a pause (issue 2432)', async () => {
    for (const hold of HOLDS) {
      const w = await waiting(hold);
      w.sleep.allow(W);
      w.live.set(W, { liveId: 'live-w1', status: 'idle' });
      w.sleep.opened(W, 'live-w1');
      expect([hold, words(w)]).toEqual([hold, hold === 'paused' ? [] : ['m1']]);
    }
  });

  it('the user has just opened it: what comes then goes in too, but for a pause (issue 2432)', async () => {
    for (const hold of HOLDS) {
      const w = await waiting(hold);
      await w.sleep.wakeByUser(W, undefined);
      const got = await w.sleep.send(W, OTHER, 'one more', 50);
      expect([hold, words(w).length, got.got]).toEqual(hold === 'paused' ? [hold, 0, 'held'] : [hold, 2, 'in']);
    }
  });

  it('the user is in it, and its process ends with a message held back: it did wake, so nobody hears that it could not (issue 2432)', async () => {
    const w = await waiting('paused');
    await w.sleep.wakeByUser(W, 'mine');
    await tick();
    w.sleep.taken('live-w2', w.did.submitted[0].id);
    w.crash(W);
    expect(w.disk.get(W)).toEqual({ mail: [expect.objectContaining({ id: 'm1' })] });
    expect(w.did.told).toEqual([]);
    // resumed, it goes in as it would have
    w.is.hold = undefined;
    w.sleep.look();
    await tick();
    expect(w.did.submitted.map((m) => m.text)).toEqual(['mine', expect.stringContaining('go on') as string]);
    expect(w.did.opened).toBe(2);
    // one that dies with a message of the PM's it was given did not wake for it
    w.crash(W);
    expect(w.disk.get(W)).toMatchObject({ failed: { why: 'start' } });
    expect(w.did.told).toHaveLength(1);
  });

  it('it was given its message, and dies before it has read it, with the work held up since: it did not wake for it, and says so (issue 2432)', async () => {
    const w = await waiting(undefined);
    await w.sleep.wake(W);
    expect(words(w)).toEqual(['m1']);
    w.is.hold = 'closed';
    w.crash(W);
    expect(w.disk.get(W)).toMatchObject({ failed: { why: 'start' }, mail: [{ id: 'm1' }] });
    expect(w.did.told).toHaveLength(1);
  });

  it('the work is stopped while the session opens: it does not go in', async () => {
    const w = await waiting(undefined);
    w.opening(() => {
      w.is.hold = 'paused';
      return Promise.resolve(true);
    });
    await w.sleep.wake(W);
    expect([w.did.opened, words(w)]).toEqual([1, []]);
  });

  it('its page is drawn again when what is in the way changes', async () => {
    const changed = vi.fn();
    const w = world({ changed });
    await w.quiet();
    w.sleep.look();
    changed.mockClear();
    w.sleep.look();
    expect(changed).not.toHaveBeenCalled();
    w.is.hold = 'over';
    w.sleep.look();
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('...in the first minute too: after it fell asleep, after a start of the app, after a wake that failed (issue 2432)', async () => {
    const changed = vi.fn();
    const after = (w: World, hold: SleepHold | undefined): number => {
      changed.mockClear();
      w.is.hold = hold;
      w.sleep.look();
      return changed.mock.calls.length;
    };
    const w = world({ changed });
    w.is.hold = 'closed';
    await w.quiet();
    expect(w.sleep.isAsleep(W)).toBe(true);
    expect(after(w, undefined)).toBe(1);

    const next = world({ changed });
    next.live.delete(W);
    next.disk.set(W, { at: 'T' });
    next.is.hold = 'closed';
    next.sleep.start();
    expect(after(next, undefined)).toBe(1);
    next.sleep.stop();

    const failed = await waiting(undefined);
    const f = world({ changed });
    f.live.delete(W);
    f.disk.set(W, failed.disk.get(W)!);
    f.is.folder = false;
    await f.sleep.wakeByUser(W, undefined);
    f.is.hold = 'over';
    await f.sleep.wakeByUser(W, undefined);
    expect(after(f, undefined)).toBe(1);
  });
});

describe('a wake that goes wrong half way (review round 1)', () => {
  const awake = async (...texts: string[]): Promise<World> => {
    const w = world();
    await w.quiet();
    w.disk.set(W, { ...w.disk.get(W)!, mail: texts.map((text, i) => ({ id: `m${i + 1}`, text, from: OTHER })) });
    return w;
  };
  const ids = (w: World) => w.did.submitted.map((m) => m.id);

  it('one that cannot be written keeps those behind it waiting: the order stays', async () => {
    const was = await awake('one', 'two');
    const wrote: string[] = [];
    let writes = false;
    const w = world({
      submit: (_l, _t, id) => {
        if (id === 'm1' && !writes) return false;
        wrote.push(id);
        return true;
      },
    });
    w.disk.set(W, was.disk.get(W)!);
    w.live.delete(W);
    await w.sleep.wake(W);
    expect(wrote).toEqual([]);
    writes = true;
    w.sleep.look();
    expect(wrote).toEqual(['m1', 'm2']);
  });

  it('a Restart that failed leaves nothing behind: showing its card starts nothing', async () => {
    const w = await awake('one');
    w.sleep.allow(W);
    expect(w.sleep.mayStart(W)).toBe(true);
    w.sleep.startAnswered(W);
    expect(w.sleep.mayStart(W)).toBe(false);
  });

  it('stopped before it had read the message: that stays, the PM is told, and it goes in after the next prompt', async () => {
    const w = await awake('one');
    await w.sleep.wake(W);
    w.sleep.dropped('live-w2', ['m1'], true);
    expect(w.disk.get(W)?.mail).toHaveLength(1);
    expect(w.did.told).toHaveLength(1);
    expect(w.did.told[0]).toContain('the user stopped the session');
    // not by itself
    w.sleep.look();
    expect(ids(w)).toEqual(['m1']);
    w.sleep.promptSent('live-w2');
    expect(ids(w)).toEqual(['m1', 'm1']);
  });

  it('...or when the work is resumed', async () => {
    const w = await awake('one');
    await w.sleep.wake(W);
    w.sleep.dropped('live-w2', ['m1'], true);
    w.is.hold = 'paused';
    w.sleep.look();
    expect(ids(w)).toEqual(['m1']);
    w.is.hold = undefined;
    w.sleep.look();
    expect(ids(w)).toEqual(['m1', 'm1']);
  });

  it("the user's own words go with their Stop, and nobody is told of those", async () => {
    const w = await awake();
    await w.sleep.wakeByUser(W, 'mine');
    await vi.advanceTimersByTimeAsync(0);
    w.sleep.dropped('live-w2', [w.did.submitted[0].id], true);
    expect(w.disk.has(W)).toBe(false);
    expect(w.did.told).toEqual([]);
  });

  it('one that could not be written, with no Stop, is written again', async () => {
    const w = await awake('one');
    await w.sleep.wake(W);
    w.sleep.dropped('live-w2', ['m1'], false);
    expect(w.did.told).toEqual([]);
    w.sleep.look();
    expect(ids(w)).toEqual(['m1', 'm1']);
  });
});

describe('a schedule of its own keeps it awake (issue 2432)', () => {
  it('says so of one that would sleep but for that, and redraws its row when that is over', async () => {
    const changed = vi.fn();
    const w = world({ changed });
    expect(w.sleep.awakeForSchedule(W)).toBe(false);
    w.is.scheduled = true;
    expect(w.sleep.awakeForSchedule(W)).toBe(true);
    await w.quiet();
    expect(w.did.ended).toEqual([]);
    changed.mockClear();
    w.sleep.look();
    expect(changed).not.toHaveBeenCalled();
    w.is.scheduled = false;
    w.sleep.look();
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('says nothing while it works, and says it again after that turn, at once and not at the next look', () => {
    const changed = vi.fn();
    const w = world({ changed });
    w.is.scheduled = true;
    w.sleep.look();
    expect(w.sleep.awakeForSchedule(W)).toBe(true);
    for (const [status, says] of [['working', false], ['done', true]] as const) {
      changed.mockClear();
      w.live.get(W)!.status = status;
      w.sleep.activity(W);
      expect([status, w.sleep.awakeForSchedule(W), changed.mock.calls.length]).toEqual([status, says, 1]);
    }
  });

  it.each([
    ['the user is in it', (w: World) => void (w.links.get(W)!.yours = true)],
    ['it asks something', (w: World) => void (w.is.held = true)],
    ['a finish command is at work in it', (w: World) => void (w.is.kept = true)],
    ['something is on its way to it', (w: World) => void (w.is.underWay = true)],
    ['a message waits for it', (w: World) => void w.disk.set(W, { mail: [{ id: 'm1', text: 'go on', from: OTHER }] })],
    ['its conversation cannot be opened again', (w: World) => void (w.is.canResume = false)],
    ['sleeping is switched off', (w: World) => void (w.is.on = false)],
    ['it has not reported', (w: World) => void delete w.links.get(W)!.reported],
    ['it is a PM', (w: World) => void w.is.pm.push(W)],
    ['it does not run', (w: World) => void w.live.delete(W)],
    ['no session started it', (w: World) => void w.links.clear()],
  ])('not when %s: it would not sleep anyway', (_why, make) => {
    const w = world();
    w.is.scheduled = true;
    make(w);
    expect(w.sleep.awakeForSchedule(W)).toBe(false);
  });
});

describe('what is kept and listed', () => {
  it('counts what a card would take with it, and says when it is the user\'s own', () => {
    expect(unreadOf(undefined)).toBeUndefined();
    expect(unreadOf({ at: 'T' })).toBeUndefined();
    expect(unreadOf({ mail: [{ id: 'a', text: 'x', from: OTHER }] })).toEqual({ count: 1 });
    expect(unreadOf({ at: 'T', mail: [{ id: 'a', text: 'x', from: OTHER }, { id: 'b', text: 'y' }] })).toEqual({ count: 2, yours: true });
  });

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
