// A relaunch in the middle of a job (issue 2148), with the real `PmSessions`,
// `StartedSessions` and `CardWaker`. Only the disk, the processes and the
// window are played. What is held above all: no work is lost, and no turn is
// spent that nobody asked for, so EVERY prompt any session gets is in `sent`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jobOf, pmDefaults, type Job, type JobItem, type PmRecord } from '../../shared/pm';
import type { SessionStatus, SessionSummary } from '../../shared/sessions';
import { startedStateOf, type KeptNews, type StartCardRequest, type StartedBy, type TearDownWhy, type WakeCardRequest } from '../../shared/started-sessions';
import type { WorktreeJob } from '../../shared/projects';
import type { Logger } from '../log/logger';
import { CardWaker } from '../sessions/card-waker';
import { StartedSessions } from '../sessions/started-sessions';
import type { HookResult, PmHooks } from './job-hooks';
import { withPmStarts } from './card-starts';
import type { FolderLook } from './folder-look';
import { PmSessions } from './pm-sessions';

const log = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
const T0 = Date.parse('2026-12-22T10:00:00.000Z');

interface Card {
  folder: string;
  startedBy?: StartedBy;
  kept?: KeptNews[];
}
interface Live {
  cardId: string;
  status: SessionStatus;
  background?: boolean;
  limit?: number;
}

class World {
  // ── on disk ──
  cards = new Map<string, Card>([['pm', { folder: '/repo' }]]);
  records = new Map<string, PmRecord>();
  folders = new Set(['/repo', '/wt/a', '/wt/b', '/wt/c']);
  /** cards whose conversation cannot be opened again */
  empty = new Set<string>();
  settings = pmDefaults();
  looks = new Map<string, FolderLook>();
  // ── the app ──
  live = new Map<string, Live>();
  /** every prompt, in order: a turn each */
  sent: { to: string; text: string }[] = [];
  /** cards the window was asked for, not opened yet */
  asked: StartCardRequest[] = [];
  /** every session that was started, new or again */
  started: string[] = [];
  /** the plan's usage limit is reached until then */
  limitUntil = 0;
  /** cards whose process ends as soon as it is opened */
  broken = new Set<string>();
  starts!: StartedSessions;
  pm!: PmSessions;
  waker!: CardWaker;
  both!: ReturnType<typeof withPmStarts>;
  /** runs while a prompt goes in, before whoever sent it knows that it did */
  onSubmit: (() => void) | undefined;
  private n = 0;
  build: 'never' | 'none' = 'none';
  /** the project's commands; without them both moments pass at once, as in a project that has none */
  commands: Pick<PmHooks, 'finishItem' | 'wrapUpJob'> = {};

  constructor() {
    this.launch();
  }

  liveOf = (cardId: string): string | null => [...this.live].find(([, l]) => l.cardId === cardId)?.[0] ?? null;

  launch(): void {
    const old = { live: this.live };
    void old;
    this.live = new Map();
    // a crash or a quit: the old modules hear nothing more
    this.waker = new CardWaker({
      card: (id) => (this.cards.has(id) ? { folder: this.cards.get(id)!.folder, title: id } : undefined),
      runningFor: this.liveOf,
      push: () => false,
      log,
    });
    this.pm = new PmSessions({
      store: {
        card: (id) => {
          const c = this.cards.get(id);
          return c && { providerId: 'claude-code', name: id, folder: c.folder, ...(c.startedBy ? { startedBy: c.startedBy } : {}) };
        },
        pmCards: () => ['pm'],
        setPm: () => {},
        // off disk, through the reader: a mark it drops is a mark that is lost
        record: (id) => {
          const r = this.records.get(id);
          return r && { cardId: id, past: [], ...(r.job ? { job: jobOf(JSON.parse(JSON.stringify(r.job))) } : {}) };
        },
        setRecord: (r) => void this.records.set(r.cardId, structuredClone(r)),
        settings: () => this.settings,
      },
      cardIdFor: (id) => this.live.get(id)?.cardId ?? null,
      runningFor: this.liveOf,
      hasTools: () => true,
      submit: (id, text) => this.submit(id, text),
      tell: (...a) => this.starts.tell(...a),
      closeWorker: () => Promise.resolve({ closed: true }),
      limits: () => [],
      resume: {
        wake: (id, only) => this.waker.wake(id, only),
        link: (id) => this.cards.get(id)?.startedBy,
        closedUntold: (id) => this.starts.closedUntold(id),
        closedForReport: (id) => this.starts.closedForReport(id),
        stoppedUntold: (id) => this.starts.stoppedUntold(id),
        idleOwed: (id) => this.starts.isIdleOwed(id),
        restarted: (id) => this.starts.wasRestarted(id),
        briefed: (id) => this.waker.briefed(id),
        reports: (id) => this.starts.owedReports(id),
        said: (w, p, what) => this.starts.saidOf(w, p, what),
        look: (f) => Promise.resolve(this.looks.get(f) ?? { branch: 'feature/x', uncommitted: 2, ahead: 1, base: 'origin/main', pr: null }),
        quiet: (id) => {
          const l = this.live.get(id);
          return (l?.status === 'done' || l?.status === 'idle') && !l.background;
        },
        limitedUntil: (id) => {
          const l = this.live.get(id)?.limit;
          return l !== undefined && l > Date.now() ? l : null;
        },
      },
      hooks: { finishItem: (ctx) => this.commands.finishItem?.(ctx), wrapUpJob: (ctx) => this.commands.wrapUpJob?.(ctx) },
      text: () => 'THE PLAYBOOK',
      hasCi: () => Promise.resolve(true),
      projectOf: () => Promise.resolve({ id: 'p', name: 'Repo', copyInRepo: false }),
      projects: () => [],
      rules: () => null,
      isFolder: (f) => this.folders.has(f),
      treeMadeAt: (f) => (this.folders.has(f) ? 0 : undefined),
      stateOf: (id) => {
        const link = this.cards.get(id)?.startedBy;
        const live = this.liveOf(id);
        if (link && !live && !link.reported && this.waker.isWaking(id)) return 'working';
        return link ? startedStateOf(link, live ? this.live.get(live)!.status : undefined, live !== null) : 'closed';
      },
      copy: () => {},
      push: () => {},
      log,
    });
    this.starts = new StartedSessions({
      pm: this.pm,
      isWaking: (id) => this.waker.isWaking(id),
      resolve: (ref) => {
        const l = this.live.get(ref);
        if (!l) return { ok: false, reason: 'no such session' };
        const s: SessionSummary = { id: ref, name: l.cardId, folder: '/repo', providerId: 'claude-code', status: l.status, exited: false };
        return { ok: true, value: s };
      },
      cardIdFor: (id) => this.live.get(id)?.cardId ?? null,
      liveIdFor: this.liveOf,
      store: {
        cardStartedBy: (id) => this.cards.get(id)?.startedBy,
        setCardStartedBy: (id, by) => {
          const c = this.cards.get(id);
          if (c) this.cards.set(id, { ...c, startedBy: by });
          return by;
        },
        startedCards: () => [...this.cards].flatMap(([cardId, c]) => (c.startedBy ? [{ cardId, startedBy: c.startedBy, title: cardId }] : [])),
        keptNews: (id) => this.cards.get(id)?.kept ?? [],
        setKeptNews: (id, kept) => {
          const c = this.cards.get(id);
          if (c) c.kept = [...kept];
          return !!c;
        },
        startingOn: () => true,
      },
      worktrees: () => Promise.resolve([...this.folders].map((path) => ({ path }))),
      projectFor: () => Promise.resolve({ id: 'p' }),
      branches: () => Promise.resolve({ local: ['main'], remote: [], defaultBase: 'main' }),
      startJob: (req) =>
        this.build === 'never'
          ? new Promise(() => {})
          : Promise.resolve({ id: `j-${req.branch}`, projectId: 'p', branch: req.branch, path: `/wt/${req.branch}`, title: req.title ?? '', phase: 'creating', warnings: [] } as WorktreeJob),
      pushCard: (req) => {
        this.asked.push(req);
        return true;
      },
      submit: (id, text) => this.submit(id, text),
      modeOf: () => 'full-auto',
      push: () => {},
      log,
      startWaitMs: 5,
    });
    this.both = withPmStarts(this.starts, this.pm, this.waker);
  }

  private submit(id: string, text: string): boolean {
    const l = this.live.get(id);
    if (!l) return false;
    this.sent.push({ to: l.cardId, text });
    this.onSubmit?.();
    this.status(l.cardId, 'working');
    if (this.limitUntil > Date.now()) {
      l.limit = this.limitUntil;
      this.status(l.cardId, 'done');
    } else delete l.limit;
    return true;
  }

  status(cardId: string, to: SessionStatus): void {
    const id = this.liveOf(cardId);
    if (!id) throw new Error(`${cardId} is not running`);
    this.live.get(id)!.status = to;
    this.both.statusChanged(id, to);
  }

  /** `sessions:create`, as far as it goes here. */
  open(cardId: string, onlyResume = false): boolean {
    if (this.liveOf(cardId)) return true;
    const resumed = !this.empty.has(cardId);
    if (!this.folders.has(this.cards.get(cardId)?.folder ?? '')) return false;
    if (onlyResume && !resumed) return false;
    const id = `s${++this.n}-${cardId}`;
    this.live.set(id, { cardId, status: 'idle' });
    this.started.push(cardId);
    this.both.statusChanged(id, 'idle');
    this.both.opened?.(cardId, id, resumed);
    return true;
  }

  /** Its process ends: by itself, or because the user closed or restarted it. */
  exit(cardId: string, byUser: boolean | TearDownWhy = false): void {
    const id = this.liveOf(cardId)!;
    this.both.ended(id, byUser === true ? 'torn-down' : byUser || undefined);
    this.live.delete(id);
  }

  /** `sessions:closeCard`: the user closes it for good. */
  closeCard(cardId: string): void {
    if (this.liveOf(cardId)) this.exit(cardId, 'closed');
    this.both.cardClosing(cardId);
    this.cards.delete(cardId);
  }

  /** The window is there, and opens what it is asked for. */
  async window(): Promise<void> {
    for (const r of this.waker.windowReady()) {
      this.open(r.cardId, r.onlyResume);
      this.waker.done(r.cardId);
      if (this.broken.has(r.cardId) && this.liveOf(r.cardId)) {
        await vi.advanceTimersByTimeAsync(10);
        this.exit(r.cardId);
      }
    }
    await vi.advanceTimersByTimeAsync(10);
  }

  /** Resume, with the window there to open the PM session and then whatever else the job needs. */
  async resume(): Promise<unknown> {
    const said = this.pm.control('pm', 'resume');
    await this.window();
    await this.window();
    return said;
  }

  /** A quit says goodbye to everything first; a crash says nothing. */
  close(how: 'quit' | 'crash' = 'quit'): void {
    if (how === 'crash') return;
    this.pm.stop();
    this.starts.stop();
    this.waker.stop();
    for (const cardId of [...this.live.values()].map((l) => l.cardId)) {
      // a turn that is ended by the quit looks like any other end of one
      if (this.live.get(this.liveOf(cardId)!)!.status === 'working') this.status(cardId, 'done');
      this.exit(cardId);
    }
  }

  async relaunch(how: 'quit' | 'crash' = 'quit', window = true): Promise<void> {
    this.close(how);
    this.sent = [];
    this.started = [];
    this.asked = [];
    this.launch();
    this.pm.recover();
    if (window) await this.window();
  }

  /** A worker session for this item, by the PM session's own call. */
  async worker(name: string, item: string, folder = `/wt/${item}`, purpose = 'work'): Promise<void> {
    const r = this.starts.start(this.liveOf('pm')!, { item, folder, purpose, name, prompt: `Do ${item}` });
    await vi.advanceTimersByTimeAsync(0);
    const asked = this.asked.pop();
    if (!asked) throw new Error(JSON.stringify(await r));
    this.cards.set(name, { folder });
    const id = `s${++this.n}-${name}`;
    this.live.set(id, { cardId: name, status: 'idle' });
    this.live.get(id)!.status = 'working';
    this.starts.began(asked.startId, name, id, true);
    await r;
  }

  report(cardId: string, outcome = 'done', text = 'All of it.'): void {
    const r = this.starts.report(this.liveOf(cardId)!, outcome, text);
    if (!r.ok) throw new Error(r.reason);
  }

  start(args: Record<string, unknown>) {
    return this.starts.start(this.liveOf('pm')!, { prompt: 'Do it', ...args });
  }

  get job(): Job {
    return this.records.get('pm')!.job!;
  }
  item = (id: string): JobItem => this.job.items.find((i) => i.id === id)!;
  to = (cardId: string): string[] => this.sent.filter((s) => s.to === cardId).map((s) => s.text);
}

/** A job with items a, b and c, its PM session quiet. */
async function running(atOnce = 3): Promise<World> {
  const w = new World();
  w.open('pm');
  const r = await w.pm.startJob('pm', { text: 'The job', templateId: 'code', atOnce });
  if (!r.ok) throw new Error(r.message);
  w.pm.addItems(w.liveOf('pm')!, { items: ['a', 'b', 'c'].map((id) => ({ id, title: `Item ${id}` })) });
  return w;
}

beforeEach(() => void vi.useFakeTimers({ now: T0 }));
afterEach(() => void vi.useRealTimers());

describe('a quit in the middle of a job', () => {
  it.each(['quit', 'crash'] as const)('%s: the cut-off sessions go on, and the rest of the record stands', async (how) => {
    const w = await running();
    await w.worker('one', 'a');
    await w.worker('two', 'b');
    expect(w.pm.updateItem(w.liveOf('pm')!, { item: 'b', stage: 'QA' }).ok).toBe(true);
    w.status('pm', 'done');
    const before = structuredClone(w.job.items.map((i) => [i.id, i.stage, i.sessions.length]));
    await w.relaunch(how);
    expect(w.started.sort()).toEqual(['one', 'pm', 'two']);
    expect(w.sent.map((s) => s.to).sort()).toEqual(['one', 'two']);
    expect(w.to('one')[0]).toContain('Keep what is good');
    expect(w.job.items.map((i) => [i.id, i.stage, i.sessions.length])).toEqual(before);
    // ...and its report reaches the PM session, which is there for it
    w.report('one');
    expect(w.to('pm')).toHaveLength(1);
    expect(w.to('pm')[0]).toContain('Outcome: DONE');
  });

  it('the PM session was in a turn too: it gets one message with everything', async () => {
    const w = await running();
    await w.worker('one', 'a');
    await w.worker('two', 'b');
    w.status('two', 'done');
    await w.relaunch();
    expect(w.to('two')).toEqual([]);
    expect(w.to('pm')).toHaveLength(1);
    const said = w.to('pm')[0];
    expect(said).toContain('the app was closed while this job was running');
    expect(said).toMatch(/\[a\] Item a: at \w+; worker session "one" was cut off/);
    expect(said).toContain('worker session "two" is open and quiet');
    expect(said).toContain('folder /wt/a, branch feature/x, 2 files not committed, 1 commit not on origin/main, no pull request');
    // the item nobody has begun is in the record, not in here
    expect(said).not.toContain('Item c');
  });

  it('a second quit straight after the first: the same again, and nothing twice', async () => {
    const w = await running();
    await w.worker('one', 'a');
    // the first relaunch never got as far as a window
    await w.relaunch('quit', false);
    expect(w.sent).toEqual([]);
    await w.relaunch();
    expect(w.started.sort()).toEqual(['one', 'pm']);
    expect(w.sent.map((s) => s.to).sort()).toEqual(['one', 'pm']);
    // both turns are under way when it closes again
    await w.relaunch();
    expect(w.sent.map((s) => s.to).sort()).toEqual(['one', 'pm']);
    expect(w.item('a').sessions).toHaveLength(1);
  });

  it('what was told is not told again', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.status('one', 'done');
    await w.relaunch();
    expect(w.to('pm')).toHaveLength(1);
    w.status('pm', 'done');
    // reopening the app costs nothing from here on (issue 1864), and starts nothing
    await w.relaunch();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(w.sent).toEqual([]);
    expect(w.started).toEqual([]);
  });

  it('a report the PM session never got is handed over, with its session left closed', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.status('pm', 'done');
    w.exit('pm', true);
    w.report('one', 'done', 'Built and tested.');
    await w.relaunch();
    expect(w.started).toEqual(['pm']);
    expect(w.to('pm')).toHaveLength(1);
    expect(w.to('pm')[0]).toContain('Built and tested.');
    expect(w.to('pm')[0]).toContain('worker session "one" has reported DONE');
    expect(w.cards.get('one')!.startedBy!.untold).toBeUndefined();
  });

  it('a turn with something still running in the background is not over', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.live.get(w.liveOf('one')!)!.background = true;
    w.status('one', 'done');
    expect(w.item('a').sessions[0].working).toBe(true);
    w.live.get(w.liveOf('one')!)!.background = false;
    w.pm.backgroundChanged(w.liveOf('one')!);
    expect(w.item('a').sessions[0].working).toBeUndefined();
  });
});

describe('nothing under way', () => {
  it.each([
    ['no item has begun', () => {}],
    [
      'every item has ended',
      (w: World) => {
        for (const item of ['a', 'b', 'c']) w.pm.endItem(w.liveOf('pm')!, { item, ending: 'cancelled', reason: 'x' });
      },
    ],
    ['the job is paused', async (w: World) => (await w.worker('one', 'a'), void w.pm.control('pm', 'pause'))],
  ] as [string, (w: World) => void | Promise<void>][])('%s: no session is opened and no turn is spent', async (_name, prepare) => {
    const w = await running();
    await prepare(w);
    w.status('pm', 'done');
    // the report of a finished job is written in the turn that ended
    w.status('pm', 'working');
    w.status('pm', 'done');
    await w.relaunch();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(w.started).toEqual([]);
    expect(w.sent).toEqual([]);
  });

  it('the user opens the PM session: its quiet worker sessions are opened with it, and nobody is told', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.status('one', 'done');
    await vi.advanceTimersByTimeAsync(11 * 60_000);
    w.status('pm', 'done');
    await w.relaunch();
    expect(w.started).toEqual([]);
    w.open('pm');
    await vi.advanceTimersByTimeAsync(1);
    await w.window();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(w.started).toEqual(['pm', 'one']);
    expect(w.sent).toEqual([]);
  });

  it('a worker session the user opened reports: the PM session is opened to hear it', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.status('one', 'done');
    await vi.advanceTimersByTimeAsync(11 * 60_000);
    w.status('pm', 'done');
    await w.relaunch();
    w.open('one');
    w.report('one');
    await vi.advanceTimersByTimeAsync(1);
    await w.window();
    expect(w.to('pm')).toHaveLength(1);
    expect(w.to('pm')[0]).toContain('Outcome: DONE');
  });
});

describe('a paused job', () => {
  it('stays paused, and Resume picks it up as a relaunch would', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.pm.control('pm', 'pause');
    await w.relaunch();
    expect(w.job.state).toBe('paused');
    // opening the PM session does not resume it either
    w.open('pm');
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(w.started).toEqual(['pm']);
    expect(w.sent).toEqual([]);
    expect(w.pm.control('pm', 'resume')).toEqual({ ok: true });
    await w.window();
    expect(w.job.state).toBe('running');
    expect(w.started).toEqual(['pm', 'one']);
    expect(w.sent.map((s) => s.to)).toEqual(['one', 'pm']);
    expect(w.to('pm')[0]).toContain('the user has resumed this job');
  });

  it('Resume with the PM session still closed opens it', async () => {
    const w = await running();
    w.pm.control('pm', 'pause');
    w.status('pm', 'done');
    await w.relaunch();
    expect(await w.resume()).toEqual({ ok: true });
    expect(w.started).toEqual(['pm']);
    expect(w.to('pm')).toHaveLength(1);
  });

  // Resume is in the PM session's menu too, where it can be closed (issue 2172)
  it('Resume with the PM session closed and the app open all along: opened, told once, whatever is pressed twice', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.pm.control('pm', 'pause');
    w.status('pm', 'done');
    w.exit('pm', true);
    w.sent = [];
    w.started = [];
    const twice = [w.pm.control('pm', 'resume'), w.pm.control('pm', 'resume')];
    // it goes on once the PM session is there, and not before
    expect(w.job.state).toBe('paused');
    await w.window();
    for (const said of twice) expect(await said).toEqual({ ok: true });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(w.pm.control('pm', 'resume')).toEqual({ ok: true });
    expect(w.job.state).toBe('running');
    // the worker session was running all the time, and is neither started nor written to
    expect(w.started).toEqual(['pm']);
    expect(w.sent.map((s) => s.to)).toEqual(['pm']);
    expect(w.to('pm')[0]).toContain('the user has resumed this job.');
    expect(w.to('pm')[0]).toContain('"one" is working');
    expect(w.to('pm')[0]).not.toContain('The app was closed');
  });

  it('...after a Stop: it hears which ones are still stopping, and with what they reported meanwhile', async () => {
    const w = await running();
    await w.worker('one', 'a');
    await w.worker('two', 'b');
    w.pm.control('pm', 'stop');
    w.status('pm', 'done');
    w.exit('pm', true);
    w.report('two', 'blocked', 'Half of it is saved.');
    w.sent = [];
    expect(await w.resume()).toEqual({ ok: true });
    expect(w.sent.map((s) => s.to)).toEqual(['pm']);
    expect(w.to('pm')[0]).toContain('"one" had been asked to save the work, stop and report');
    expect(w.to('pm')[0]).not.toContain('"two" had been asked');
    expect(w.to('pm')[0]).toContain('Half of it is saved.');
  });

  it('...and also when the PM session was opened and closed again in between', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.pm.control('pm', 'stop');
    w.status('pm', 'done');
    w.exit('pm', true);
    w.open('pm');
    await vi.advanceTimersByTimeAsync(60_000);
    w.exit('pm', true);
    w.sent = [];
    expect(await w.resume()).toEqual({ ok: true });
    expect(w.sent.map((s) => s.to)).toEqual(['pm']);
    expect(w.to('pm')[0]).toContain('"one" had been asked to save the work, stop and report');
  });

  // what "The job goes on" must not be said of (issue 2172)
  for (const [when, relaunched] of [
    ['with the app open all along', false],
    ['after a relaunch', true],
  ] as const) {
    it(`the PM session cannot be opened, ${when}: the job stays paused, the user is told why, and Resume works once it can`, async () => {
      const w = await running();
      await w.worker('one', 'a');
      w.pm.control('pm', 'pause');
      const pause = structuredClone(w.job.paused);
      w.status('pm', 'done');
      if (relaunched) await w.relaunch();
      else w.exit('pm', true);
      w.sent = [];
      w.started = [];
      w.folders.delete('/repo');
      expect(await w.resume()).toMatchObject({ ok: false, reason: 'folder-gone' });
      expect(w.job).toMatchObject({ state: 'paused', paused: pause });
      w.folders.add('/repo');
      // the window tries, and nothing starts
      const said = w.pm.control('pm', 'resume');
      expect(w.waker.windowReady().map((r) => r.cardId)).toEqual(['pm']);
      w.waker.done('pm');
      expect(await said).toMatchObject({ ok: false, reason: 'not-opened' });
      expect(w.job).toMatchObject({ state: 'paused', paused: pause });
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(w.started).toEqual([]);
      expect(w.sent).toEqual([]);
      expect(await w.resume()).toEqual({ ok: true });
      expect(w.job.state).toBe('running');
      expect(w.to('pm')).toHaveLength(1);
    });
  }

  it('...and when it was on its way already, paused and resumed meanwhile', async () => {
    const w = await running();
    await w.worker('one', 'a');
    await w.relaunch('quit', false);
    w.pm.control('pm', 'pause');
    const said = w.pm.control('pm', 'resume');
    w.waker.windowReady();
    w.waker.done('one');
    w.waker.done('pm');
    expect(await said).toMatchObject({ ok: false, reason: 'not-opened' });
    expect(w.job).toMatchObject({ state: 'paused', paused: { why: 'user' } });
    await vi.advanceTimersByTimeAsync(10);
    expect(await w.resume()).toEqual({ ok: true });
    expect(w.job.state).toBe('running');
    expect(w.to('pm')).toHaveLength(1);
  });

  it('...but a quit just then does not pause the job again: it goes on when the app is back', async () => {
    const w = await running();
    await w.worker('one', 'a');
    await w.relaunch('quit', false);
    w.pm.control('pm', 'pause');
    void w.pm.control('pm', 'resume');
    await w.relaunch();
    expect(w.job.state).toBe('running');
    expect(w.started.sort()).toEqual(['one', 'pm']);
  });

  it('Stop while Resume is still opening it: the job stays stopped, and nobody is told that it goes on', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.pm.control('pm', 'pause');
    w.status('pm', 'done');
    w.exit('pm', true);
    w.sent = [];
    const said = w.pm.control('pm', 'resume');
    await vi.advanceTimersByTimeAsync(1000);
    w.pm.control('pm', 'stop');
    await w.window();
    expect(await said).toMatchObject({ ok: false, reason: 'paused-again' });
    expect(w.job).toMatchObject({ state: 'paused', paused: { why: 'stop' } });
    expect(w.to('pm').join()).not.toContain('resumed');
  });

  it('closed by the user before its message went in: a report does not open it again, and it hears both when it is opened', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.pm.control('pm', 'pause');
    await w.relaunch();
    const said = w.pm.control('pm', 'resume');
    await w.window();
    expect(await said).toEqual({ ok: true });
    // the worker session is still on its way, and the message waits for it
    expect(w.to('pm')).toEqual([]);
    w.exit('pm', true);
    await w.window();
    w.report('one');
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    await w.window();
    expect(w.started).toEqual(['pm', 'one']);
    w.open('pm');
    await vi.advanceTimersByTimeAsync(10);
    expect(w.to('pm')).toHaveLength(1);
    expect(w.to('pm')[0]).toContain('the user has resumed this job');
    expect(w.to('pm')[0]).toContain('All of it.');
  });

  it('Resume twice after a relaunch is one message', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.pm.control('pm', 'pause');
    await w.relaunch();
    void w.pm.control('pm', 'resume');
    void w.pm.control('pm', 'resume');
    await w.window();
    await w.window();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(w.started.sort()).toEqual(['one', 'pm']);
    expect(w.sent.map((s) => s.to).sort()).toEqual(['one', 'pm']);
  });

  it('paused for the week: goes on by itself once that week is over', async () => {
    const w = await running();
    await w.worker('one', 'a');
    const job = { ...w.job, state: 'paused' as const, paused: { why: 'week' as const, at: w.job.startedAt, percent: 95, resetsAt: new Date(T0 + 60_000).toISOString() } };
    w.records.set('pm', { cardId: 'pm', past: [], job });
    await w.relaunch();
    expect(w.started).toEqual([]);
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    await w.window();
    expect(w.job.state).toBe('running');
    expect(w.started.sort()).toEqual(['one', 'pm']);
    expect(w.to('pm')[0]).toContain('no longer holds this job up');
  });
});

describe('nothing is left standing still without a word', () => {
  it('the week was over before the app opened again', async () => {
    const w = await running();
    await w.worker('one', 'a');
    const job = { ...w.job, state: 'paused' as const, paused: { why: 'week' as const, at: w.job.startedAt, percent: 95, resetsAt: new Date(T0 + 60_000).toISOString() } };
    w.records.set('pm', { cardId: 'pm', past: [], job });
    w.close();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    await w.relaunch('crash');
    expect(w.job.state).toBe('running');
    expect(w.started.sort()).toEqual(['one', 'pm']);
    expect(w.to('pm')).toHaveLength(1);
  });

  it('a worker session went quiet while the PM session was closed, with the app open', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.status('pm', 'done');
    w.exit('pm', true);
    w.status('one', 'done');
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    w.sent = [];
    w.open('pm');
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(w.to('pm')).toHaveLength(1);
    expect(w.to('pm')[0]).toContain('"one" is open and quiet');
  });

  it('...with something it started still running in the background', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.status('pm', 'done');
    w.exit('pm', true);
    w.live.get(w.liveOf('one')!)!.background = true;
    w.status('one', 'done');
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    w.sent = [];
    w.open('pm');
    await vi.advanceTimersByTimeAsync(24 * 60 * 60_000);
    expect(w.to('pm')).toHaveLength(1);
    expect(w.to('pm')[0]).toContain('"one" is open and quiet');
    expect(w.to('one')).toEqual([]);
  });

  it('...refused by the usage limit, and the PM session is opened before the reset', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.status('pm', 'done');
    w.exit('pm', true);
    w.live.get(w.liveOf('one')!)!.limit = Date.now() + 5 * 60 * 60_000;
    w.status('one', 'done');
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    w.sent = [];
    w.open('pm');
    await vi.advanceTimersByTimeAsync(24 * 60 * 60_000);
    expect(w.to('pm')).toHaveLength(1);
    expect(w.to('pm')[0]).toContain('"one" is open and quiet');
  });

  it('paused and resumed while they come back: the one that came back in between is sent on too', async () => {
    const w = await running();
    await w.worker('one', 'a');
    await w.worker('two', 'b');
    await w.relaunch('quit', false);
    const back = (r: WakeCardRequest): void => {
      w.open(r.cardId, r.onlyResume);
      w.waker.done(r.cardId);
    };
    const [first, ...rest] = w.waker.windowReady().sort((a) => (a.cardId === 'one' ? -1 : 1));
    expect(first.cardId).toBe('one');
    w.pm.control('pm', 'pause');
    back(first);
    await vi.advanceTimersByTimeAsync(10);
    expect(w.sent).toEqual([]);
    const said = w.pm.control('pm', 'resume');
    // it is being picked up already, so it goes on with that at once
    expect(w.job.state).toBe('running');
    rest.forEach(back);
    expect(await said).toEqual({ ok: true });
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(w.to('one')).toHaveLength(1);
    expect(w.to('two')).toHaveLength(1);
    expect(w.to('pm').filter((t) => t.includes('was cut off in the middle of a turn'))).toHaveLength(1);
  });

  it('...unless the user has written to it by then: it is theirs', async () => {
    const w = await running();
    await w.worker('one', 'a');
    await w.worker('two', 'b');
    await w.relaunch('quit', false);
    const asked = w.waker.windowReady();
    const back = (cardId: string): void => {
      w.open(cardId, asked.find((r) => r.cardId === cardId)!.onlyResume);
      w.waker.done(cardId);
    };
    w.pm.control('pm', 'pause');
    back('one');
    await vi.advanceTimersByTimeAsync(10);
    w.pm.heard('one', 'user');
    w.status('one', 'working');
    void w.pm.control('pm', 'resume');
    back('pm');
    back('two');
    await vi.advanceTimersByTimeAsync(10);
    expect(w.to('one')).toEqual([]);
    expect(w.to('two')).toHaveLength(1);
    expect(w.to('pm').join()).toContain(`"one" is the user's now`);
  });

  it('paused before the sessions were back: Resume sends them on', async () => {
    const w = await running();
    await w.worker('one', 'a');
    await w.relaunch('quit', false);
    w.pm.control('pm', 'pause');
    await w.window();
    expect(w.sent).toEqual([]);
    void w.pm.control('pm', 'resume');
    await vi.advanceTimersByTimeAsync(10);
    expect(w.sent.map((s) => s.to)).toEqual(['one', 'pm']);
    expect(w.to('pm')[0]).toContain('"one" was cut off');
  });

  it('paused while they waited for the limit: Resume after the reset sends them on', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.close();
    w.limitUntil = Date.now() + 60 * 60_000;
    await w.relaunch('crash');
    w.pm.control('pm', 'pause');
    w.sent = [];
    await vi.advanceTimersByTimeAsync(3 * 60 * 60_000);
    expect(w.to('one')).toEqual([]);
    w.sent = [];
    void w.pm.control('pm', 'resume');
    await vi.advanceTimersByTimeAsync(10);
    expect(w.sent.map((s) => s.to)).toEqual(['one', 'pm']);
  });

  it('the window never opened the PM session: a click on it goes on with the same worker sessions', async () => {
    const w = await running();
    await w.worker('one', 'a');
    await w.relaunch('quit', false);
    w.waker.windowReady();
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(w.started).toEqual([]);
    w.open('pm');
    await vi.advanceTimersByTimeAsync(1);
    await w.window();
    expect(w.started).toEqual(['pm', 'one']);
    expect(w.to('one')).toHaveLength(1);
    expect(w.to('pm')[0]).not.toContain('REPLACE');
  });

  it('one waits for a limit of its own: the PM session still hears that another has died', async () => {
    const w = await running();
    await w.worker('one', 'a');
    await w.worker('two', 'b');
    w.status('pm', 'done');
    await w.relaunch();
    w.live.get(w.liveOf('one')!)!.limit = Date.now() + 5 * 24 * 60 * 60_000;
    w.status('one', 'done');
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    w.exit('two');
    expect(w.to('pm').join()).toContain('two');
    expect(w.to('pm').join()).toContain('ENDED without reporting');
  });

  it('a report that came while the PM session of a paused job was closed is given when it is opened', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.pm.control('pm', 'pause');
    w.exit('pm', true);
    w.report('one', 'blocked', 'Needs a key.');
    w.sent = [];
    w.open('pm');
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(w.to('pm')).toHaveLength(1);
    expect(w.to('pm')[0]).toContain('Needs a key.');
    expect(w.job.state).toBe('paused');
  });

  it('a session on no item that ended while the PM session was closed is named, once', async () => {
    const w = await running();
    w.status('pm', 'done');
    w.cards.set('early', { folder: '/wt/c', startedBy: { cardId: 'pm', name: 'pm', at: new Date(T0).toISOString() } });
    await w.relaunch();
    // not worth opening the PM session for
    expect(w.started).toEqual([]);
    w.open('pm');
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(w.to('pm')).toHaveLength(1);
    expect(w.to('pm')[0]).toContain('never reported: "early"');
  });
});

describe('where the project’s own commands meet a relaunch (issue 2145)', () => {
  const never = () => new Promise<HookResult>(() => {});
  const cancel = (w: World, id: string): void => {
    expect(w.pm.endItem(w.liveOf('pm')!, { item: id, ending: 'cancelled', reason: 'Not needed' }).ok).toBe(true);
  };
  /** Item `id` is Done, and its finish command is at work in its session. */
  async function finishing(w: World, name: string, id: string): Promise<void> {
    await w.worker(name, id);
    w.report(name);
    w.commands = { finishItem: vi.fn(never), wrapUpJob: vi.fn(never) };
    w.pm.endItem(w.liveOf('pm')!, { item: id, ending: 'done' });
    // the command, and then the question how it went: its session works on both
    w.status(name, 'working');
    expect(w.item(id).after?.step).toBe('finish');
  }

  it('the last item: the job is over, so nothing is started and nobody is told; the item needs the user', async () => {
    const w = await running();
    for (const id of ['b', 'c']) cancel(w, id);
    await finishing(w, 'one', 'a');
    w.status('pm', 'done');
    expect(w.job.state).toBe('finished');
    for (const how of ['quit', 'crash'] as const) {
      await w.relaunch(how);
      await vi.advanceTimersByTimeAsync(24 * 60 * 60_000);
      expect(w.started).toEqual([]);
      expect(w.item('a')).toMatchObject({ after: { step: 'stuck' }, needsYou: { reason: expect.stringContaining('finish command') as string } });
    }
    // the user opens the PM session: no report yet, and still no turn
    w.open('pm');
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(w.sent).toEqual([]);
    expect(w.commands.finishItem).toHaveBeenCalledTimes(1);
    // put right: the item is closed, and only now is the job wrapped up
    expect(w.pm.updateItem(w.liveOf('pm')!, { item: 'a', needs_you: '' }).ok).toBe(false);
    w.pm.heard('pm', 'user');
    expect(w.pm.updateItem(w.liveOf('pm')!, { item: 'a', needs_you: '' }).ok).toBe(true);
    await vi.advanceTimersByTimeAsync(10);
    expect(w.commands.finishItem).toHaveBeenCalledTimes(1);
    expect(w.commands.wrapUpJob).toHaveBeenCalledTimes(1);
  });

  it('an item in the middle of a job: its session is not sent on, and the PM session hears why the item waits', async () => {
    const w = await running();
    await w.worker('two', 'b');
    await finishing(w, 'one', 'a');
    await w.relaunch();
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(w.started.sort()).toEqual(['pm', 'two']);
    expect(w.to('one')).toEqual([]);
    const text = w.to('pm')[0];
    expect(text).toContain('[a] Item a: switchboard was closed while the finish command was running');
    expect(text).toContain('Do not run that command');
    expect(text).not.toContain('"one"');
    expect(w.commands.finishItem).toHaveBeenCalledTimes(1);
  });

  it('...and nothing else in progress: the PM session is not started for it', async () => {
    const w = await running();
    await finishing(w, 'one', 'a');
    w.status('pm', 'done');
    expect(w.job.state).toBe('running');
    await w.relaunch();
    await vi.advanceTimersByTimeAsync(24 * 60 * 60_000);
    expect(w.started).toEqual([]);
    expect(w.item('a').needsYou).toBeDefined();
  });

  it('the PM session closed and opened while a session is asked how the command went: nobody writes to that session', async () => {
    const w = await running();
    await finishing(w, 'one', 'a');
    w.status('pm', 'done');
    w.exit('pm', true);
    w.sent = [];
    w.open('pm');
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(w.sent).toEqual([]);
    expect(w.item('a').after?.step).toBe('finish');
  });

  for (const [what, cut] of [
    ['the wrap-up command', 'wrap-up'],
    ['the final report', 'asked'],
  ] as const) {
    for (const how of ['quit', 'crash'] as const) {
      it(`a finished job, with ${what} cut off by a ${how}: nothing starts, and the report is asked for once, when the user opens the PM session`, async () => {
        const w = await running();
        w.commands = { ...(cut === 'wrap-up' ? { wrapUpJob: vi.fn(never) } : {}) };
        w.status('pm', 'working');
        for (const id of ['a', 'b', 'c']) cancel(w, id);
        expect(w.job).toMatchObject({ state: 'finished', report: cut });
        await w.relaunch(how);
        await vi.advanceTimersByTimeAsync(24 * 60 * 60_000);
        expect(w.started).toEqual([]);
        expect(w.job.report).toBe('owed');
        w.open('pm');
        await vi.advanceTimersByTimeAsync(60 * 60_000);
        expect(w.to('pm')).toHaveLength(1);
        expect(w.to('pm')[0]).toContain('Write the final report');
        expect(w.to('pm')[0].includes('wrap-up command was over')).toBe(cut === 'wrap-up');
      });
    }
  }

  it('the limit refuses the wrap-up command: it is not this that sends it again', async () => {
    const w = await running();
    await w.worker('one', 'a');
    await w.relaunch();
    w.commands = { wrapUpJob: vi.fn(never) };
    w.report('one');
    for (const id of ['a', 'b', 'c']) cancel(w, id);
    w.live.get(w.liveOf('pm')!)!.limit = Date.now() + 60 * 60_000;
    w.status('pm', 'done');
    w.sent = [];
    // it does not wait for the reset either: news for this PM session is not held back until then
    expect(w.pm.isPickingUp('pm')).toBe(false);
    await vi.advanceTimersByTimeAsync(24 * 60 * 60_000);
    expect(w.sent).toEqual([]);
  });
});

// with the real reports, and the real way more work opens one again (issue 2172)
describe('who moves an item', () => {
  const move = (w: World, name: string, stage: string): string => {
    const r = w.pm.setItemStage(w.liveOf(name)!, { stage });
    return r.ok ? 'ok' : r.reason;
  };
  const sendBack = (w: World, name: string): void => {
    const more = w.starts.moreWork(w.liveOf('pm')!, name);
    if (!more || 'refused' in more) throw new Error(JSON.stringify(more));
    more.sent();
  };

  it('a worker sent back after a review can, and its reviewer that has reported cannot; the same after a relaunch', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.report('one');
    expect(move(w, 'one', 'PR')).toContain('you have reported');
    await w.worker('check', 'a', '/wt/a', 'review');
    expect(move(w, 'check', 'QA')).toBe('ok');
    w.report('check');
    sendBack(w, 'one');
    expect(move(w, 'check', 'PR')).toContain('you have reported');
    expect(move(w, 'one', 'Working')).toBe('ok');
    expect(w.item('a').stage).toBe('Working');
    await w.relaunch();
    for (const s of ['one', 'check']) w.open(s);
    expect(move(w, 'check', 'QA')).toContain('you have reported');
    expect(move(w, 'one', 'PR')).toBe('ok');
    expect(w.item('a').stage).toBe('PR');
  });

  it('a worker that died and was replaced cannot, also when it is opened again', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.exit('one');
    await w.worker('two', 'a');
    w.open('one');
    expect(move(w, 'one', 'QA')).toContain('another session has taken over');
    expect(move(w, 'two', 'QA')).toBe('ok');
    // a reviewer takes nothing over from the one that works
    await w.worker('check', 'a', '/wt/a', 'review');
    expect(move(w, 'two', 'Working')).toBe('ok');
    expect(move(w, 'one', 'QA')).toContain('another session has taken over');
  });
});

describe('a session that is lost', () => {
  it('died and the PM session was away: it is replaced in the same folder, and that is the one retry', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.status('pm', 'done');
    w.exit('pm', true);
    w.exit('one');
    await w.relaunch();
    expect(w.started).toEqual(['pm']);
    expect(w.to('pm')[0]).toContain('"one" ended by itself without a report. REPLACE IT');
    expect((await w.start({ item: 'a', branch: 'new' })).ok).toBe(false);
    await w.worker('fresh', 'a', '/wt/a');
    expect(w.item('a').sessions.map((s) => s.folder)).toEqual(['/wt/a', '/wt/a']);
  });

  it('it cannot be opened again: replaced, and the retry of the item is not used up', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.status('pm', 'done');
    w.empty.add('one');
    await w.relaunch();
    expect(w.started).toEqual(['pm']);
    expect(w.to('pm')[0]).toContain('"one" could not be opened again. REPLACE IT');
    expect(w.item('a').sessions[0].failed).toBeUndefined();
    await w.worker('fresh', 'a', '/wt/a');
    w.status('pm', 'done');
    // the one before it is history: nothing is said of it again
    await w.relaunch();
    expect(w.sent.map((s) => s.to)).toEqual(['fresh']);
  });

  it('it ends as soon as it is opened: not a failure either, and said in the one message', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.broken.add('one');
    await w.relaunch();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(w.item('a').sessions[0].failed).toBeUndefined();
    expect(w.to('pm').length).toBeLessThanOrEqual(2);
    expect(w.to('pm').join()).toMatch(/could not be opened again|has ENDED without reporting/);
    await w.worker('fresh', 'a', '/wt/a');
  });

  it('later it dies like any other', async () => {
    const w = await running();
    await w.worker('one', 'a');
    await w.relaunch();
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    w.exit('one');
    expect(w.item('a').sessions[0].failed).toBe('died');
  });

  it('its folder is gone: the item says so, once, and the job goes on', async () => {
    const w = await running();
    await w.worker('one', 'a');
    await w.worker('two', 'b');
    w.status('pm', 'done');
    w.folders.delete('/wt/a');
    await w.relaunch();
    expect(w.item('a').needsYou?.reason).toContain('/wt/a');
    expect(w.item('b').needsYou).toBeUndefined();
    expect(w.started.sort()).toEqual(['pm', 'two']);
    expect(w.to('pm')).toHaveLength(1);
    w.status('pm', 'done');
    await w.relaunch();
    expect(w.sent.map((s) => s.to)).toEqual(['two']);
    // it is back: the item no longer needs the user, and the PM session hears of it
    w.folders.add('/wt/a');
    w.status('pm', 'done');
    await w.relaunch();
    expect(w.item('a').needsYou).toBeUndefined();
    expect(w.to('pm')).toHaveLength(1);
  });

  it('the folder of the PM session is gone: nothing is started', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.folders.delete('/repo');
    await w.relaunch();
    expect(w.started).toEqual([]);
    expect(w.item('a').needsYou?.reason).toContain('/repo');
  });

  it('the user is in it: opened, and nobody writes to it or starts another', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.pm.heard('one', 'user');
    await w.relaunch();
    expect(w.started.sort()).toEqual(['one', 'pm']);
    expect(w.to('one')).toEqual([]);
    expect(w.to('pm')[0]).toContain("is the user's now");
    expect((await w.start({ item: 'a', folder: '/wt/a' })).ok).toBe(false);
  });

  it('the user closed it by restarting or ending it: it is not opened again', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.exit('one', true);
    w.status('pm', 'done');
    await w.relaunch();
    expect(w.started).toEqual([]);
    expect(w.sent).toEqual([]);
  });
});

describe('the user closes a worker session of the job (issue 2223)', () => {
  const REASON = 'you closed its session';

  it('its item ends as Cancelled, the PM session is told once, and nothing is started in its place', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.status('pm', 'done');
    w.sent = [];
    w.closeCard('one');
    expect(w.item('a').ending).toMatchObject({ kind: 'cancelled', reason: REASON });
    expect(w.job.state).toBe('running');
    expect(w.sent.map((s) => s.to)).toEqual(['pm']);
    const said = w.to('pm')[0];
    expect(said).toContain('The user closed this worker session. Do not start this work again unless the user asks.');
    expect(said).toContain('Its item "a" has ended as cancelled');
    // the core holds it to that, whatever its playbook says
    const again = await w.start({ item: 'a', folder: '/wt/a' });
    expect(again.ok).toBe(false);
    expect(JSON.stringify(again)).toContain('already ended (cancelled)');
    expect(w.asked).toEqual([]);
  });

  it.each(['restarted', 'switched-ai', 'torn-down'] as const)('%s is not closing: the item stays, and the session may still report', async (how) => {
    const w = await running();
    await w.worker('one', 'a');
    w.status('pm', 'done');
    w.sent = [];
    w.exit('one', how);
    expect(w.item('a').ending).toBeUndefined();
    if (how !== 'torn-down') expect(w.to('pm')[0]).toContain('still carry on with its task and report');
    w.open('one');
    w.status('one', 'working');
    w.report('one');
    expect(w.item('a').ending).toBeUndefined();
    expect(w.cards.get('one')!.startedBy!.reported).toBe('done');
  });

  it('a crash is not closing either: the item stays, and it is told that it ended by itself', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.status('pm', 'done');
    w.sent = [];
    w.exit('one');
    expect(w.item('a').ending).toBeUndefined();
    expect(w.item('a').sessions[0].failed).toBe('died');
    expect(w.to('pm')[0]).toContain('it exited or crashed by itself');
    // the card it leaves is closed before anybody took over: that settles it
    w.closeCard('one');
    expect(w.item('a').ending).toMatchObject({ kind: 'cancelled', reason: REASON });
    expect(w.to('pm')).toHaveLength(2);
  });

  it('one that crashed, and another is on its way already: the item stays with that one', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.exit('one');
    void w.start({ item: 'a', folder: '/wt/a' });
    await vi.advanceTimersByTimeAsync(0);
    expect(w.item('a').starting).toBeDefined();
    w.closeCard('one');
    expect(w.item('a').ending).toBeUndefined();
  });

  it('closed while the PM session was away: the item has ended, and it hears it when it is opened', async () => {
    const w = await running();
    await w.worker('one', 'a');
    await w.worker('two', 'b');
    w.status('pm', 'done');
    w.exit('pm', true);
    w.closeCard('one');
    expect(w.item('a').ending).toMatchObject({ kind: 'cancelled', reason: REASON });
    w.sent = [];
    w.open('pm');
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(w.to('pm')).toHaveLength(1);
    expect(w.to('pm')[0]).toContain('Worker sessions the user closed before they had reported: "one" (item [a], which has ended as cancelled)');
    expect(w.to('pm')[0]).toContain('Do not start that work again unless the user asks');
    expect(w.to('pm')[0]).not.toContain('REPLACE');
    // once
    w.exit('pm', true);
    w.sent = [];
    w.open('pm');
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(w.to('pm').join()).not.toContain('user closed');
  });

  it('the last one, while the PM session was away: one message says why the job is over and asks for the report', async () => {
    const w = await running();
    await w.worker('one', 'a');
    for (const i of ['b', 'c']) expect(w.pm.endItem(w.liveOf('pm')!, { item: i, ending: 'cancelled', reason: 'Not wanted' }).ok).toBe(true);
    w.status('pm', 'done');
    w.exit('pm', true);
    w.closeCard('one');
    expect(w.job.state).toBe('finished');
    w.sent = [];
    w.open('pm');
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(w.to('pm')).toHaveLength(1);
    expect(w.to('pm')[0]).toContain('The user closed this worker session before a report was made: "one"');
    expect(w.to('pm')[0]).toContain('final report');
    expect(w.cards.get('pm')!.kept ?? []).toEqual([]);
  });

  it('the last one, with the PM session there: it hears who closed it, and is then asked for the report', async () => {
    const w = await running();
    await w.worker('one', 'a');
    for (const i of ['b', 'c']) expect(w.pm.endItem(w.liveOf('pm')!, { item: i, ending: 'cancelled', reason: 'Not wanted' }).ok).toBe(true);
    w.status('pm', 'needs-input');
    w.sent = [];
    w.closeCard('one');
    w.status('pm', 'done');
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    // both waited behind the question, and go in as one
    expect(w.to('pm')).toHaveLength(1);
    expect(w.to('pm')[0].match(/user closed this worker session/gi)).toHaveLength(1);
    expect(w.to('pm')[0]).toContain('final report');
  });

  it('restarted and back, then the app is closed: it is opened again like any other that is quiet', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.status('pm', 'done');
    w.exit('one', 'restarted');
    w.open('one');
    w.status('pm', 'done');
    await w.relaunch();
    expect(w.item('a').ending).toBeUndefined();
    expect(w.to('pm')).toHaveLength(1);
    expect(w.to('pm')[0]).toContain('worker session "one" is open and quiet, and has not reported');
    expect(w.started).toContain('one');
  });

  describe.each(['there', 'away'] as const)('one that another has taken over from, with the PM session %s', (where) => {
    it.each(['at once', 'after a relaunch'] as const)('closed %s: nothing is said, for its item goes on with the other', async (when) => {
      const w = await running();
      await w.worker('one', 'a');
      // its pop-out window was closed, so nobody knows it was the user
      w.exit('one', 'torn-down');
      await w.worker('two', 'a');
      w.status('two', 'done');
      w.status('pm', 'done');
      if (when === 'after a relaunch') {
        await w.relaunch();
        w.status('pm', 'done');
      }
      if (where === 'away') w.exit('pm', true);
      w.sent = [];
      w.closeCard('one');
      if (where === 'away') w.open('pm');
      await vi.advanceTimersByTimeAsync(60 * 60_000);
      expect(w.item('a').ending).toBeUndefined();
      expect(w.sent.map((s) => s.text).join()).not.toContain('closed');
    });
  });

  it('restarted, and back while the message that says so waits behind a question: how it ends then is news', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.status('pm', 'done');
    w.exit('pm', true);
    w.exit('one', 'restarted');
    w.open('pm');
    w.status('pm', 'needs-input');
    await vi.advanceTimersByTimeAsync(60_000);
    w.open('one');
    w.status('pm', 'idle');
    expect(w.to('pm').join()).toContain('was restarted by the user');
    w.status('pm', 'done');
    w.sent = [];
    w.exit('one');
    expect(w.to('pm').join()).toContain('it exited or crashed by itself');
  });

  it('one left over from an item that ended another way: tidied away, and no turn is spent on it', async () => {
    const w = await running();
    await w.worker('one', 'a');
    expect(w.pm.endItem(w.liveOf('pm')!, { item: 'a', ending: 'cancelled', reason: 'Not wanted' }).ok).toBe(true);
    w.status('pm', 'done');
    w.exit('pm', true);
    w.closeCard('one');
    expect(w.item('a').ending).toMatchObject({ reason: 'Not wanted' });
    w.sent = [];
    w.open('pm');
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(w.sent).toEqual([]);
  });

  it('closed after a relaunch: the same, by the record alone', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.status('pm', 'done');
    w.status('one', 'done');
    await w.relaunch();
    w.closeCard('one');
    expect(w.item('a').ending).toMatchObject({ kind: 'cancelled', reason: REASON });
  });

  it('restarted while the PM session was away, and not running yet: nothing is to take its place', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.status('pm', 'done');
    w.exit('pm', true);
    w.exit('one', 'restarted');
    w.sent = [];
    w.open('pm');
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(w.to('pm')).toHaveLength(1);
    expect(w.to('pm')[0]).toContain('was restarted by the user, or switched to another AI');
    expect(w.to('pm')[0]).toContain('Start nothing in its place');
  });

  it('a reviewer: its item goes on, and no other reviewer is asked for', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.report('one');
    await w.worker('check', 'a', '/wt/a', 'review');
    w.status('pm', 'done');
    w.exit('pm', true);
    w.closeCard('check');
    expect(w.item('a').ending).toBeUndefined();
    w.sent = [];
    w.open('pm');
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(w.to('pm')[0]).toContain('the user closed reviewer "check" before it had reported. Do not start another one');
  });
});

describe('the PM session itself', () => {
  it('its conversation is gone: it gets the job again, and is told not to start over', async () => {
    const w = await running();
    w.empty.add('pm');
    await w.worker('one', 'a');
    await w.relaunch();
    expect(w.to('pm')).toHaveLength(1);
    expect(w.to('pm')[0].startsWith('The job')).toBe(true);
    expect(w.to('pm')[0]).toContain('THE PLAYBOOK');
    expect(w.to('pm')[0]).toContain('Do not start over');
    // once, whatever is looked at later
    w.status('pm', 'done');
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(w.to('pm')).toHaveLength(1);
  });

  it('the user restarted it in the middle of a turn: that turn is over, and a relaunch does not go on with it', async () => {
    const w = await running();
    w.exit('pm', true);
    w.open('pm');
    await w.relaunch();
    expect(w.started).toEqual([]);
    expect(w.sent).toEqual([]);
  });

  it('it cannot be opened: what it was to hear is kept for when it is', async () => {
    const w = await running();
    await w.worker('one', 'a');
    await w.relaunch('quit', false);
    // the window starts the worker session and never the PM session
    w.waker.windowReady();
    w.open('one', true);
    w.waker.done('one');
    w.waker.done('pm');
    await vi.advanceTimersByTimeAsync(10);
    expect(w.to('pm')).toEqual([]);
    w.open('pm');
    await vi.advanceTimersByTimeAsync(10);
    expect(w.to('pm')).toHaveLength(1);
  });
});

describe('starting while they come back', () => {
  it('the ones on their way hold their places, and their items', async () => {
    const w = await running(2);
    await w.worker('one', 'a');
    await w.worker('two', 'b');
    await w.relaunch('quit', false);
    w.open('pm');
    expect(w.starts.runningFor('pm')).toBe(2);
    const over = await w.start({ item: 'c', folder: '/wt/c' });
    expect(!over.ok && over.reason).toContain('may have 2 at once');
    const twice = await w.start({ item: 'a', folder: '/wt/a' });
    expect(!twice.ok && twice.reason).toContain('still on item "a"');
    await w.window();
    expect(w.starts.runningFor('pm')).toBe(2);
  });

  it('a start that was cut off is said, with its folder, and is not made again by switchboard', async () => {
    const w = await running();
    w.build = 'never';
    void w.start({ item: 'c', branch: 'c' });
    await vi.advanceTimersByTimeAsync(10);
    expect(w.item('c').starting).toMatchObject({ branch: 'c', name: 'c' });
    w.status('pm', 'done');
    await w.relaunch();
    expect(w.asked).toEqual([]);
    expect(w.to('pm')).toHaveLength(1);
    expect(w.to('pm')[0]).toContain('while its worktree for c was being made, so nobody works on it');
    expect(w.item('c').starting).toBeUndefined();
  });

  it('a start that failed leaves nothing behind', async () => {
    const w = await running();
    const r = await w.start({ item: 'c', folder: '/nowhere' });
    expect(r.ok).toBe(false);
    void w.start({ item: 'c', branch: 'c' });
    await vi.advanceTimersByTimeAsync(10);
    w.starts.jobChanged({ id: 'j-c', phase: 'failed', path: '/wt/c', detail: 'no' } as WorktreeJob);
    expect(w.item('c').starting).toBeUndefined();
  });
});

describe('out of plan usage at launch', () => {
  it('one try, one more after the reset, and never a loop', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.close();
    w.limitUntil = Date.now() + 3 * 60 * 60_000;
    await w.relaunch('crash');
    expect(w.sent.map((s) => s.to).sort()).toEqual(['one', 'pm']);
    await vi.advanceTimersByTimeAsync(2 * 60 * 60_000);
    expect(w.sent).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(2 * 60 * 60_000);
    expect(w.sent.map((s) => s.to).sort()).toEqual(['one', 'one', 'pm', 'pm']);
    expect(w.started.sort()).toEqual(['one', 'pm']);
    // refused again: it waits for the user, or for the next launch
    w.limitUntil = Date.now() + 60 * 60_000;
    for (const cardId of ['one', 'pm']) w.live.get(w.liveOf(cardId)!)!.limit = w.limitUntil;
    for (const cardId of ['one', 'pm']) w.status(cardId, 'done');
    await vi.advanceTimersByTimeAsync(24 * 60 * 60_000);
    // the one notice every quiet worker session gets, and no more
    expect(w.sent).toHaveLength(5);
    expect(w.sent[4].text).toContain('finished a turn a while ago');
  });

  /** Every session is refused as it is sent on after the relaunch, each until a time of its own. */
  async function refusedUntil(at: Record<string, number>): Promise<World> {
    const w = await running();
    for (const [name, item] of [['one', 'a'], ['two', 'b']]) if (name in at) await w.worker(name, item);
    if (!('pm' in at)) w.status('pm', 'done');
    await w.relaunch();
    for (const [cardId, ms] of Object.entries(at)) {
      w.live.get(w.liveOf(cardId)!)!.limit = Date.now() + ms;
      w.status(cardId, 'done');
    }
    w.sent = [];
    return w;
  }
  const HOUR = 60 * 60_000;

  it('two worker sessions name resets three minutes apart: both are sent once more', async () => {
    const w = await refusedUntil({ one: HOUR, two: HOUR + 3 * 60_000 });
    await vi.advanceTimersByTimeAsync(HOUR + 30_000);
    expect(w.sent.filter((s) => s.to !== 'pm')).toEqual([]);
    await vi.advanceTimersByTimeAsync(24 * HOUR);
    expect(w.to('one')).toHaveLength(1);
    expect(w.to('two')).toHaveLength(1);
    expect(w.to('one')[0]).toContain('usage limit');
  });

  it('two that reset together: once each, and no more', async () => {
    const w = await refusedUntil({ pm: HOUR, one: HOUR, two: HOUR });
    await vi.advanceTimersByTimeAsync(HOUR + 2 * 60_000);
    expect(w.sent.map((s) => s.to).sort()).toEqual(['one', 'pm', 'two']);
  });

  it('the PM session is back before a worker session: it is told the other still waits', async () => {
    const w = await refusedUntil({ pm: HOUR, one: HOUR + 3 * 60_000 });
    await vi.advanceTimersByTimeAsync(HOUR + 2 * 60_000);
    expect(w.sent.map((s) => s.to)).toEqual(['pm']);
    expect(w.to('pm')[0]).toContain('"one" was refused its turn');
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(w.to('one')).toHaveLength(1);
  });

  it('the PM session gets going before its reset: it still hears of a death that was kept for it', async () => {
    const w = await refusedUntil({ pm: 5 * HOUR, one: 5 * HOUR });
    // past the look that is taken shortly after the start
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    w.exit('one');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(w.sent).toEqual([]);
    w.status('pm', 'working');
    delete w.live.get(w.liveOf('pm')!)!.limit;
    w.status('pm', 'done');
    await vi.advanceTimersByTimeAsync(24 * HOUR);
    expect(w.to('pm')).toHaveLength(1);
    expect(w.to('pm')[0]).toContain('"one" ended by itself without a report');
  });

  it('a worker session waits for days: the PM session does not wait with it', async () => {
    const w = await refusedUntil({ one: 5 * 24 * HOUR, pm: 2 * HOUR });
    await vi.advanceTimersByTimeAsync(3 * HOUR);
    expect(w.sent.map((s) => s.to)).toEqual(['pm']);
    await vi.advanceTimersByTimeAsync(5 * 24 * HOUR);
    expect(w.to('one')).toHaveLength(1);
  });

  it('refused for good: once per launch', async () => {
    const w = await running();
    await w.worker('one', 'a');
    w.close();
    w.limitUntil = Date.now() + 365 * 24 * 60 * 60_000;
    await w.relaunch('crash');
    await vi.advanceTimersByTimeAsync(24 * 60 * 60_000);
    expect(w.sent).toHaveLength(2);
    await w.relaunch();
    expect(w.sent).toHaveLength(2);
    expect(w.item('a').sessions[0].failed).toBeUndefined();
  });
});

describe('the user changes the job (issue 2194)', () => {
  const edit = (w: World, what: object) => w.pm.editJob('pm', w.job.id, what);
  const commanded = async (): Promise<World> => {
    const w = await running();
    // every item is started through the command from here on
    expect(edit(w, { startCommand: '/start {item}' })).toMatchObject({ ok: true });
    w.sent = [];
    return w;
  };
  const NEW = 'NOW: /other {item}.';

  it('a PM session that is ready is told at once, in one message, and the record and read_job say the new command', async () => {
    const w = await commanded();
    expect(edit(w, { startCommand: '/other {item}', atOnce: 2 })).toEqual({ ok: true, told: 'now' });
    expect(w.sent.map((s) => s.to)).toEqual(['pm']);
    expect(w.to('pm')[0]).toContain(`was /start {item}. ${NEW}`);
    expect(w.to('pm')[0]).toContain('was 3. NOW: 2.');
    expect(w.job).toMatchObject({ start: { command: '/other {item}' }, atOnce: 2 });
    expect(w.job).not.toHaveProperty('editedFrom');
    const read = w.pm.readJob(w.liveOf('pm')!, {});
    expect(read.ok && read.value.text).toContain('Start command: /other {item}.');
    expect(read.ok && read.value.text).not.toContain('/start {item}');
  });

  it('a save that changes nothing sends nothing; nor does one that comes to the same', async () => {
    const w = await commanded();
    expect(edit(w, {})).toEqual({ ok: true, told: 'nothing' });
    expect(edit(w, { startCommand: '/start {item}', overrides: {} })).toEqual({ ok: true, told: 'nothing' });
    expect(edit(w, { overrides: { whenDone: w.settings.whenDone } })).toEqual({ ok: true, told: 'nothing' });
    expect(w.job.overrides).toEqual({ whenDone: w.settings.whenDone });
    expect(w.job).not.toHaveProperty('editedFrom');
    expect(w.sent).toEqual([]);
  });

  it('on a question: it hears the last state once, when it goes on', async () => {
    const w = await commanded();
    w.status('pm', 'needs-input');
    expect(edit(w, { startCommand: '/b {item}' })).toEqual({ ok: true, told: 'later' });
    expect(edit(w, { startCommand: '/other {item}' })).toEqual({ ok: true, told: 'later' });
    expect(w.sent).toEqual([]);
    w.status('pm', 'working');
    expect(w.to('pm')).toHaveLength(1);
    expect(w.to('pm')[0]).toContain(`was /start {item}. ${NEW}`);
    expect(w.to('pm')[0]).not.toContain('/b {item}');
    w.status('pm', 'done');
    expect(w.to('pm')).toHaveLength(1);
  });

  it('on a question: a number, a choice or a setting that moved meanwhile is told as it is when it hears it', async () => {
    const w = await commanded();
    edit(w, { startCommand: '' });
    w.sent = [];
    w.status('pm', 'needs-input');
    edit(w, { finishCommand: '/finish {item}' });
    expect(w.pm.setAtOnce('pm', 7)).toEqual({ ok: true });
    w.settings = { ...w.settings, mergePolicy: 'open-pr' };
    w.status('pm', 'working');
    expect(w.to('pm')).toHaveLength(1);
    const [told] = w.to('pm');
    expect(told).toContain('Finish command: was none. NOW: /finish {item}.');
    expect(told).toContain('Worker sessions at once: 7.');
    expect(told).not.toContain('at once: 3');
    expect(told).toContain('open a pull request and wait for the user to merge it');
    expect(told).not.toContain('the PM session merges it');
    expect(w.job).not.toHaveProperty('editedFrom');
  });

  it('changed again in the very moment it goes in: only what was said counts as said', async () => {
    const w = await commanded();
    w.status('pm', 'needs-input');
    edit(w, { startCommand: '/b {item}' });
    w.onSubmit = () => {
      w.onSubmit = undefined;
      edit(w, { startCommand: '/other {item}' });
    };
    w.status('pm', 'working');
    expect(w.to('pm')).toHaveLength(2);
    expect(w.to('pm')[0]).toContain('NOW: /b {item}.');
    expect(w.to('pm')[1]).toContain(`was /b {item}. ${NEW}`);
    expect(w.job).not.toHaveProperty('editedFrom');
  });

  describe('the message that picks the job up waits behind a question', () => {
    /** After a relaunch, with that message queued. `before`: what the user changed that it was to say. */
    const behind = async (before: object, more: (w: World) => void = () => {}): Promise<World> => {
      const w = await commanded();
      edit(w, { startCommand: '' });
      await w.worker('one', 'a');
      w.status('pm', 'needs-input');
      edit(w, before);
      more(w);
      await w.relaunch('quit', false);
      const there = w.window();
      w.status('pm', 'needs-input');
      await there;
      await vi.advanceTimersByTimeAsync(60_000);
      expect(w.to('pm')).toEqual([]);
      return w;
    };

    it('a change that is taken back by then is not in it', async () => {
      const w = await behind({ overrides: { mergePolicy: 'open-pr' } });
      expect(edit(w, { overrides: { mergePolicy: null } })).toEqual({ ok: true, told: 'nothing' });
      w.status('pm', 'working');
      expect(w.to('pm')).toHaveLength(1);
      expect(w.to('pm')[0]).toContain('Pick the job up');
      expect(w.to('pm')[0]).not.toContain('NOW:');
      expect(w.to('pm')[0]).not.toContain('open a pull request and wait');
    });

    it('a second change is in it, and the first is not said beside it', async () => {
      const w = await behind({ overrides: { mergePolicy: 'leave-branch' } });
      expect(edit(w, { overrides: { mergePolicy: 'open-pr' } })).toEqual({ ok: true, told: 'later' });
      w.status('pm', 'working');
      w.status('pm', 'done');
      expect(w.to('pm')).toHaveLength(1);
      expect(w.to('pm')[0].match(/Merge: was/g)).toHaveLength(1);
      expect(w.to('pm')[0]).toContain('NOW: open a pull request and wait for the user.');
      expect(w.to('pm')[0]).not.toContain('work on its branch');
      expect(w.job).not.toHaveProperty('editedFrom');
    });

    it('a first change that comes only then is in it too', async () => {
      const w = await behind({});
      expect(edit(w, { finishCommand: '/a' })).toEqual({ ok: true, told: 'later' });
      w.status('pm', 'working');
      w.status('pm', 'done');
      expect(w.to('pm')).toHaveLength(1);
      expect(w.to('pm')[0]).toContain('Finish command: was none. NOW: /a.');
    });

    it('a job that is given again from the start has the settings of that moment', async () => {
      const w = await behind({}, (x) => void x.empty.add('pm'));
      edit(w, { overrides: { mergePolicy: 'open-pr' } });
      w.pm.setAtOnce('pm', 7);
      w.status('pm', 'working');
      w.status('pm', 'done');
      expect(w.to('pm')).toHaveLength(1);
      expect(w.to('pm')[0]).toContain('Worker sessions at once: 7.');
      expect(w.to('pm')[0]).toContain('open a pull request and wait for the user to merge it');
      expect(w.to('pm')[0]).not.toContain('NOW:');
      expect(w.job).not.toHaveProperty('editedFrom');
    });
  });

  it('a change that is taken back before it was heard says nothing', async () => {
    const w = await commanded();
    w.status('pm', 'needs-input');
    edit(w, { startCommand: '/b {item}' });
    expect(edit(w, { startCommand: '/start {item}' })).toEqual({ ok: true, told: 'nothing' });
    w.status('pm', 'working');
    expect(w.sent).toEqual([]);
    expect(w.job).not.toHaveProperty('editedFrom');
  });

  it('closed: it hears it when it is opened again, once', async () => {
    const w = await commanded();
    w.exit('pm', true);
    expect(edit(w, { startCommand: '/other {item}' })).toEqual({ ok: true, told: 'later' });
    expect(w.sent).toEqual([]);
    w.open('pm');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(w.to('pm')).toHaveLength(1);
    expect(w.to('pm')[0]).toContain(NEW);
    w.exit('pm', true);
    w.open('pm');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(w.to('pm')).toHaveLength(1);
  });

  it.each(['quit', 'crash'] as const)('a %s before it was heard: it is in the one message that picks the job up, and not said again', async (how) => {
    const w = await commanded();
    await w.worker('one', 'a');
    w.status('pm', 'needs-input');
    edit(w, { startCommand: '/other {item}' });
    await w.relaunch(how);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(w.job.start).toEqual({ command: '/other {item}' });
    expect(w.to('pm')).toHaveLength(1);
    expect(w.to('pm')[0]).toContain(NEW);
    // the worker session that was cut off goes on with what it had
    expect(w.to('one')).toHaveLength(1);
    expect(w.to('one')[0]).not.toContain('/other');
    await w.relaunch(how);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(w.to('pm').join('')).not.toContain('NOW:');
  });

  it('a relaunch with nothing under way does not open the PM session for it; it hears it when the user does', async () => {
    const w = await commanded();
    w.status('pm', 'done');
    w.exit('pm', true);
    edit(w, { startCommand: '/other {item}' });
    await w.relaunch();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(w.started).toEqual([]);
    w.open('pm');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(w.to('pm')).toHaveLength(1);
    expect(w.to('pm')[0]).toContain(NEW);
  });

  it('one whose conversation is gone is given the job again, with the settings of now and no talk of old ones', async () => {
    const w = await commanded();
    await w.worker('one', 'a');
    w.status('pm', 'needs-input');
    edit(w, { startCommand: '/other {item}' });
    w.empty.add('pm');
    await w.relaunch();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(w.to('pm')).toHaveLength(1);
    expect(w.to('pm')[0]).toContain('Start command: /other {item}.');
    expect(w.to('pm')[0]).not.toContain('/start {item}');
    expect(w.job).not.toHaveProperty('editedFrom');
  });

  it('paused, and closed: Resume opens it and says both in one message', async () => {
    const w = await commanded();
    w.status('pm', 'done');
    w.pm.control('pm', 'pause');
    await w.relaunch();
    expect(edit(w, { startCommand: '/other {item}' })).toEqual({ ok: true, told: 'later' });
    await w.resume();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(w.to('pm')).toHaveLength(1);
    expect(w.to('pm')[0]).toContain('resumed this job');
    expect(w.to('pm')[0]).toContain(NEW);
  });

  it('...and when that Resume does not go through, the PM session that is open now is told all the same', async () => {
    const w = await commanded();
    await w.worker('one', 'a');
    w.pm.control('pm', 'pause');
    w.status('pm', 'done');
    w.exit('pm', true);
    w.sent = [];
    expect(edit(w, { startCommand: '/other {item}' })).toEqual({ ok: true, told: 'later' });
    const said = w.pm.control('pm', 'resume');
    await vi.advanceTimersByTimeAsync(1000);
    w.pm.control('pm', 'stop');
    await w.window();
    expect(await said).toMatchObject({ ok: false, reason: 'paused-again' });
    await vi.advanceTimersByTimeAsync(10);
    const told = w.to('pm').filter((x) => x.includes(NEW));
    expect(told).toHaveLength(1);
    expect(told[0]).toContain('start nothing yet');
    expect(w.job).not.toHaveProperty('editedFrom');
  });

  it('paused, and open: it is told at once, and to start nothing', async () => {
    const w = await commanded();
    w.pm.control('pm', 'pause');
    expect(edit(w, { startCommand: '/other {item}' })).toEqual({ ok: true, told: 'now' });
    expect(w.to('pm')[0]).toContain('start nothing yet');
    expect(w.job.state).toBe('paused');
  });

  it('the job ends, or another begins, before it was heard: nothing is said of it', async () => {
    const w = await commanded();
    w.status('pm', 'needs-input');
    edit(w, { startCommand: '/other {item}' });
    for (const id of ['a', 'b', 'c']) expect(w.pm.endItem(w.liveOf('pm')!, { item: id, ending: 'cancelled', reason: 'x' }).ok).toBe(true);
    w.status('pm', 'working');
    expect(w.to('pm').join('')).not.toContain('NOW:');
  });

  it('a worker start that was under way keeps the old command, and the next one has the new', async () => {
    const w = await commanded();
    const first = w.start({ item: 'a', folder: '/wt/a' });
    await vi.advanceTimersByTimeAsync(0);
    edit(w, { startCommand: '/other {item}' });
    const asked = w.asked.pop()!;
    expect(w.starts.peek(asked.startId, asked.folder, 'x')).toMatchObject({ prompt: '/start a', command: 'start' });
    await vi.advanceTimersByTimeAsync(10);
    await first;
    void w.start({ item: 'b', folder: '/wt/b' });
    await vi.advanceTimersByTimeAsync(0);
    const next = w.asked.pop()!;
    expect(w.starts.peek(next.startId, next.folder, 'y')).toMatchObject({ prompt: '/other b', command: 'other' });
  });

  it('a retry has the new command, also when the first try had a worktree and the new one makes its own', async () => {
    const w = await commanded();
    await w.worker('one', 'a');
    w.report('one', 'failed');
    // the old way: in the folder of the first one, and nowhere else
    expect(w.pm.admit('pm', { item: 'a', folder: '/repo' }, 0, () => false)).toMatchObject({ ok: false });
    expect(w.pm.admit('pm', { item: 'a', folder: '/wt/a' }, 0, () => false)).toMatchObject({ ok: true, value: { command: '/start a' } });
    edit(w, { startCommand: '/other {item}', ownBranch: true });
    expect(w.pm.admit('pm', { item: 'a' }, 0, () => false)).toMatchObject({ ok: true, value: { command: '/other a', inMain: true } });
  });
});
