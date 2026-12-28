// What follows an ending (issue 2147): the one retry, the finish and wrap-up
// commands, what is closed and what never is, the final report, and the jobs
// before this one. The store, the window and the sessions are plain objects;
// `closeForItem`'s own refusals are tested with `StartedSessions`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ItemClose } from './item-close';
import type { HookResult, PmHooks } from './job-hooks';
import { pmInTurn } from './job-ends';
import { PmSessions, QUIT_SOON_MS } from './pm-sessions';
import { PAST_JOBS_MAX, pmDefaults, pmRecordsOf, ranInOwnTree, roundOf, stageTrail, type AfterEnding, type Job, type JobItem, type PmRecord } from '../../shared/pm';
import { NO_RULES, type ProjectRules } from '../../shared/pm-rules';
import type { SessionStatus } from '../../shared/sessions';
import type { Logger } from '../log/logger';

const log = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
const T0 = Date.parse('2026-12-22T10:00:00.000Z');

interface Card {
  providerId: string;
  name: string;
  folder: string;
  startedBy?: { cardId: string };
}

function world(hooks?: PmHooks) {
  const w = {
    cards: new Map<string, Card>([['pm', { providerId: 'claude-code', name: 'Runner', folder: '/repo' }]]),
    records: new Map<string, PmRecord>(),
    settings: pmDefaults(),
    rules: null as ProjectRules | null,
    folders: new Set(['/repo', '/wt/a', '/wt/b']),
    /** folders that are no git checkout any more */
    plain: new Set<string>(),
    /** when a worktree was made, if not before everything here */
    madeAt: new Map<string, number>(),
    /** worker card -> what it is doing; absent = it reported done */
    states: new Map<string, string>(),
    /** worker card -> how a close of it goes; absent = it closes, and its worktree goes with it */
    answers: new Map<string, ItemClose>(),
    /** jobs whose readable copy was written, one entry a time */
    copies: [] as string[],
    closes: [] as { cardId: string; remove?: string }[],
    told: [] as { cardId: string; text: string }[],
    /** false: the PM session is not running */
    pmRuns: true,
    /** the user made it a plain session */
    plainNow: false,
    /** the cards that are in a turn (`turn`) */
    busy: new Set<string>(),
    /** what is said waits here until it is let through, as it does for a session that is not ready */
    queued: undefined as (() => void)[] | undefined,
    pm: undefined as unknown as PmSessions,
  };
  const make = (): PmSessions =>
    new PmSessions({
      store: {
        card: (id) => w.cards.get(id),
        pmCards: () => (w.plainNow ? [] : ['pm']),
        record: (id) => structuredClone(w.records.get(id)),
        setRecord: (r) => void w.records.set(r.cardId, structuredClone(r)),
        settings: () => w.settings,
      },
      cardIdFor: (live) => live.replace(/^s-/, ''),
      runningFor: (id) => (id !== 'pm' || w.pmRuns ? `s-${id}` : null),
      tell: (cardId, text, onSent, onLost) => {
        if (cardId === 'pm' && !w.pmRuns) return false;
        if (w.queued) {
          w.queued.push(() => {
            const words = typeof text === 'string' ? text : text();
            if (words === undefined) return onLost?.();
            w.told.push({ cardId, text: words });
            onSent?.();
          });
          return true;
        }
        w.told.push({ cardId, text: typeof text === 'string' ? text : (text() ?? '') });
        onSent?.();
        return true;
      },
      closeWorker: (_pm, cardId, remove) => {
        w.closes.push({ cardId, ...(remove ? { remove } : {}) });
        const r = w.answers.get(cardId) ?? { closed: true };
        if (r.closed) {
          w.cards.delete(cardId);
          if (remove && !r.worktree) w.folders.delete(remove);
        }
        return Promise.resolve(r);
      },
      limits: () => [],
      ...(hooks ? { hooks } : {}),
      text: () => '',
      hasCi: () => Promise.resolve(true),
      projectOf: () => Promise.resolve({ id: 'p', name: 'Repo' }),
      projects: () => [],
      rules: () => w.rules && { rules: w.rules },
      isFolder: (f) => w.folders.has(f),
      treeMadeAt: (f) => (w.folders.has(f) && !w.plain.has(f) ? (w.madeAt.get(f) ?? T0 - 1) : undefined),
      stateOf: (id) => (w.cards.has(id) ? (w.states.get(id) ?? 'done') : 'closed'),
      inTurn: (id) => w.busy.has(id),
      copy: (j) => void w.copies.push(j.id),
      push: () => {},
      log,
      now: () => Date.now(),
      closeRetryMs: 5_000,
    });
  w.pm = make();
  return { ...w, w, relaunch: () => ((w.pm.stop(), (w.pm = make())), w.pm.recover()) };
}
type World = ReturnType<typeof world>['w'];

async function running(over: { hooks?: PmHooks; items?: string[]; done?: AfterEnding; failed?: AfterEnding; rules?: Partial<ProjectRules> } = {}) {
  const h = world(over.hooks);
  if (over.rules) h.w.rules = { ...NO_RULES, startCommand: '/start-ticket {item}', ...over.rules };
  if (over.done) h.w.settings.whenDone = over.done;
  if (over.failed) h.w.settings.whenFailed = over.failed;
  const r = await h.w.pm.startJob('s-pm', { words: 'Do it' });
  if (!r.ok) throw new Error(r.reason);
  h.w.pm.addItems('s-pm', { items: (over.items ?? ['a', 'b']).map((id) => ({ id, title: `Item ${id}` })) });
  return { w: h.w, relaunch: h.relaunch };
}

function admit(w: World, item: string, args: Record<string, unknown> = {}) {
  return w.pm.admit('pm', { item, ...args }, 0, () => false);
}
/** `built`: switchboard made the worktree for it, which is what a start with a branch does. */
function worker(w: World, id: string, item: string, folder = '/wt/a', purpose: 'work' | 'review' = 'work', built = true): void {
  w.cards.set(id, { providerId: 'claude-code', name: id, folder, startedBy: { cardId: 'pm' } });
  const a = admit(w, item, { purpose, folder });
  if (!a.ok) throw new Error(a.reason);
  w.pm.workerBegan('pm', a.value, id, id, undefined, built);
}
const end = (w: World, item: string, ending: string, reason = 'because') => w.pm.endItem('s-pm', { item, ending, reason });
const job = (w: World): Job => w.records.get('pm')!.job!;
const item = (w: World, id: string): JobItem => job(w).items.find((i) => i.id === id)!;
const why = (r: { ok: boolean }): string => (r as { reason?: string }).reason ?? '';
const read = (w: World): string => {
  const r = w.pm.readJob('s-pm', {});
  return r.ok ? r.value.text : '';
};
/** The PM's status moves, as the app sees it move. */
const turn = (w: World, ...to: ('working' | 'needs-input' | 'done' | 'idle')[]): void =>
  to.forEach((s) => {
    if (s === 'done' || s === 'idle') w.busy.delete('pm');
    else w.busy.add('pm');
    w.pm.statusChanged('s-pm', s);
  });
/** The PM writes the report it was asked for, and its next turn begins. */
const nextTurn = (w: World): void => (['working', 'done', 'working'] as const).forEach((s) => w.pm.statusChanged('s-pm', s));
/** Everything that was promised has happened; no timer has moved. */
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => void vi.useFakeTimers({ now: T0 }));
afterEach(() => void vi.useRealTimers());

describe('the user closes the worker session of an open item (issue 2223)', () => {
  /** `sessions:closeCard`, as far as this module sees it. */
  const close = (w: World, id: string): void => {
    w.pm.ended(`s-${id}`, true);
    w.pm.cardClosing(id, true);
    w.cards.delete(id);
  };
  const YOURS = { kind: 'cancelled', reason: 'you closed its session' };

  it('ends it as Cancelled and not as a failed try; the worktree stays, whatever the setting says', async () => {
    for (const failed of ['keep', 'close-keep', 'close-remove'] as const) {
      const { w } = await running({ failed });
      worker(w, 'w1', 'a');
      w.states.set('w1', 'working');
      close(w, 'w1');
      await vi.advanceTimersByTimeAsync(60_000);
      expect(item(w, 'a')).toMatchObject({ ending: YOURS, stage: 'Working' });
      expect(item(w, 'a').sessions[0].failed).toBeUndefined();
      expect(w.folders.has('/wt/a')).toBe(true);
      expect(w.closes).toEqual([]);
      expect(item(w, 'a').after?.left ?? []).toEqual([]);
      expect(job(w).state).toBe('running');
    }
  });

  it('a reviewer that is left in the same worktree is closed by the setting, and the worktree still stays', async () => {
    const { w } = await running({ failed: 'close-remove' });
    worker(w, 'w1', 'a');
    w.pm.heard('w1', { report: 'done' });
    worker(w, 'r1', 'a', '/wt/a', 'review');
    // sent more to do, so it is at work again
    w.states.set('w1', 'working');
    close(w, 'w1');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(item(w, 'a').ending).toMatchObject(YOURS);
    expect(w.closes).toEqual([{ cardId: 'r1' }]);
    expect(w.folders.has('/wt/a')).toBe(true);
  });

  it('the PM session reads who did it, and the user their own words', async () => {
    const { w } = await running();
    worker(w, 'w1', 'a');
    w.states.set('w1', 'idle');
    close(w, 'w1');
    expect(read(w)).toContain('ended cancelled (the user closed its worker session); worker session "w1" (closed by the user)');
    expect(why(end(w, 'a', 'cancelled'))).toContain('has already ended (cancelled)');
    expect(why(admit(w, 'a'))).toContain('has already ended (cancelled)');
  });

  it('the last item of the job: it is finished, and the report is asked for; no finish command runs', async () => {
    const finishItem = vi.fn(() => undefined);
    const { w } = await running({ items: ['a'], hooks: { finishItem } });
    worker(w, 'w1', 'a');
    w.states.set('w1', 'working');
    close(w, 'w1');
    await settle();
    expect(job(w).state).toBe('finished');
    expect(finishItem).not.toHaveBeenCalled();
    expect(w.told).toHaveLength(1);
    expect(w.told[0].text).toContain('final report');
  });

  it('a paused job: the same', async () => {
    const { w } = await running();
    worker(w, 'w1', 'a');
    w.states.set('w1', 'working');
    w.pm.control('pm', 'pause');
    close(w, 'w1');
    expect(item(w, 'a').ending).toMatchObject(YOURS);
    expect(job(w).state).toBe('paused');
  });

  it('leaves the item alone when it was not the one at work on it', async () => {
    const { w } = await running();
    // it had reported: the PM session is checking its work
    worker(w, 'w1', 'a');
    w.pm.heard('w1', { report: 'done' });
    close(w, 'w1');
    expect(item(w, 'a').ending).toBeUndefined();
    expect(item(w, 'a').sessions[0].closed).toBeUndefined();
    // a second one has taken over since
    worker(w, 'w2', 'b', '/wt/b');
    w.states.set('w2', 'ended');
    w.pm.ended('s-w2');
    worker(w, 'w3', 'b', '/wt/b');
    w.states.set('w3', 'working');
    close(w, 'w2');
    expect(item(w, 'b').ending).toBeUndefined();
  });

  it('a reviewer: the item goes on', async () => {
    const { w } = await running();
    worker(w, 'w1', 'a');
    w.pm.heard('w1', { report: 'done' });
    worker(w, 'r1', 'a', '/wt/a', 'review');
    w.states.set('r1', 'working');
    close(w, 'r1');
    expect(item(w, 'a').ending).toBeUndefined();
    expect(read(w)).toContain('reviewer "r1" (closed by the user)');
  });

  it('a close the PM session asked for itself ends nothing', async () => {
    const { w } = await running();
    worker(w, 'w1', 'a');
    w.states.set('w1', 'ended');
    w.pm.ended('s-w1');
    w.pm.cardClosing('w1', false);
    expect(item(w, 'a').ending).toBeUndefined();
  });
});

describe('one retry, then Failed', () => {
  it('failed is refused before a second worker session has tried, and says what to do instead', async () => {
    const { w } = await running();
    expect(why(end(w, 'a', 'failed'))).toContain('has had no worker session');
    worker(w, 'w1', 'a');
    w.states.set('w1', 'working');
    expect(why(end(w, 'a', 'failed'))).toContain('has not reported');
    w.states.set('w1', 'idle');
    expect(why(end(w, 'a', 'failed'))).toContain('Send it a message');
    w.states.set('w1', 'failed');
    w.pm.heard('w1', { report: 'failed' });
    const no = why(end(w, 'a', 'failed'));
    expect(no).toContain('gets one retry');
    expect(no).toContain('/wt/a');
    expect(item(w, 'a').ending).toBeUndefined();
    // the other two endings need no retry
    expect(end(w, 'a', 'cancelled').ok).toBe(true);
  });

  it('the retry goes into the same folder, there is only one, and then Failed keeps its reason', async () => {
    const { w } = await running();
    worker(w, 'w1', 'a');
    w.pm.heard('w1', { report: 'failed' });
    expect(why(admit(w, 'a', { branch: 'x' }))).toContain('/wt/a');
    expect(why(admit(w, 'a', { folder: '/wt/b' }))).toContain('that same folder');
    // a reviewer is not a retry
    expect(admit(w, 'a', { purpose: 'review', folder: '/wt/b' }).ok).toBe(true);
    worker(w, 'w2', 'a');
    w.pm.heard('w2', { report: 'failed' });
    expect(why(admit(w, 'a', { folder: '/wt/a' }))).toContain('has had its one retry');
    expect(end(w, 'a', 'failed', 'the tests never pass')).toMatchObject({ ok: true });
    expect(item(w, 'a').ending).toMatchObject({ kind: 'failed', reason: 'the tests never pass' });
  });

  it('a folder that is gone, or is the PM session’s own, does not hold the retry', async () => {
    const { w } = await running();
    worker(w, 'w1', 'a');
    w.pm.heard('w1', { report: 'failed' });
    w.folders.delete('/wt/a');
    expect(admit(w, 'a', { branch: 'x' }).ok).toBe(true);
    worker(w, 'w3', 'b', '/repo');
    w.pm.heard('w3', { report: 'failed' });
    expect(admit(w, 'b', { branch: 'x' }).ok).toBe(true);
  });

  it('nor does one that a half-done removal left behind: no session can be started there', async () => {
    const { w } = await running();
    worker(w, 'w1', 'a');
    w.pm.heard('w1', { report: 'failed' });
    expect(why(end(w, 'a', 'failed'))).toContain('in the same folder (/wt/a)');
    w.plain.add('/wt/a');
    expect(admit(w, 'a', { branch: 'x' }).ok).toBe(true);
    expect(why(end(w, 'a', 'failed'))).toContain('gets one retry');
    expect(why(end(w, 'a', 'failed'))).not.toContain('/wt/a');
  });

  it('Windows signing out ends the processes first: that is no try, and a crash much later is', async () => {
    const { w } = await running();
    const failed = (): string | undefined => item(w, 'a').sessions[0].failed;
    worker(w, 'w1', 'a');
    w.states.set('w1', 'ended');
    w.pm.quitSoon();
    w.pm.ended('s-w1');
    expect(failed()).toBeUndefined();
    expect(w.pm.diedByItself('w1')).toBe(false);
    // another app said no, and the user went on working
    vi.advanceTimersByTime(QUIT_SOON_MS);
    w.pm.ended('s-w1');
    expect(failed()).toBe('died');
  });

  it('a process that ended without a report is a try; one the user closed or started again, or a quit, is not', async () => {
    const { w } = await running();
    const failed = (id: string) => job(w).items.flatMap((i) => i.sessions).find((s) => s.cardId === id)?.failed;
    worker(w, 'w1', 'a');
    w.states.set('w1', 'ended');
    w.pm.ended('s-w1');
    expect(failed('w1')).toBe('died');
    // an exit may still say "done" after itself: that is no restart
    w.pm.statusChanged('s-w1', 'done');
    expect(failed('w1')).toBe('died');
    w.states.set('w1', 'idle');
    w.pm.statusChanged('s-w1', 'idle');
    expect(failed('w1')).toBeUndefined();
    // closed, suspended with its window, restarted, or on another AI: the app ended it
    w.states.set('w1', 'ended');
    w.pm.ended('s-w1', true);
    w.pm.cardClosing('w1');
    expect(failed('w1')).toBeUndefined();
    expect(w.pm.diedByItself('w1')).toBe(false);
    // it died, and the user closed what was left of it: it did die
    w.pm.ended('s-w1');
    w.pm.ended('s-w1', true);
    w.pm.cardClosing('w1');
    expect(failed('w1')).toBe('died');
    worker(w, 'w2', 'b', '/wt/b');
    w.states.set('w2', 'ended');
    w.pm.stop();
    w.pm.ended('s-w2');
    expect(failed('w2')).toBeUndefined();
  });

  it('a report that takes the failure back does, and one made because the job was stopped is no failure', async () => {
    const { w } = await running();
    worker(w, 'w1', 'a');
    w.pm.heard('w1', { report: 'failed' });
    w.pm.heard('w1', { report: 'done' });
    expect(item(w, 'a').sessions[0].failed).toBeUndefined();
    w.pm.control('pm', 'stop');
    w.pm.heard('w1', { report: 'failed' });
    expect(item(w, 'a').sessions[0].failed).toBeUndefined();
  });
});

describe('what counts as a try', () => {
  it('a session the user closed does not; one that reported does, whatever it said', async () => {
    const { w } = await running();
    worker(w, 'w1', 'a');
    w.states.set('w1', 'ended');
    w.pm.ended('s-w1', true);
    w.pm.cardClosing('w1');
    w.cards.delete('w1');
    worker(w, 'w2', 'a');
    w.pm.heard('w2', { report: 'failed' });
    expect(why(end(w, 'a', 'failed'))).toContain('only one worker session has had a full try');
    worker(w, 'w3', 'a');
    w.pm.heard('w3', { report: 'done' });
    expect(end(w, 'a', 'failed').ok).toBe(true);
  });

  it('a second one that is open and silent is asked first', async () => {
    const { w } = await running();
    worker(w, 'w1', 'a');
    w.pm.heard('w1', { report: 'failed' });
    worker(w, 'w2', 'a');
    w.states.set('w2', 'idle');
    expect(why(end(w, 'a', 'failed'))).toContain('is open and has not reported');
  });
});

describe('with a start command (issue 2145)', () => {
  const inMain = { ownBranch: true };

  it('one that makes its own worktree: sessions share the main folder, and ending one item touches neither it nor the others', async () => {
    const { w } = await running({ rules: inMain, failed: 'close-remove' });
    // the PM session itself is in a worktree, so the main folder is not its own
    w.cards.get('pm')!.folder = '/wt/pm';
    worker(w, 'w1', 'a', '/repo');
    worker(w, 'w2', 'b', '/repo');
    // the reviewer works in the worktree the command made
    worker(w, 'r1', 'a', '/wt/a', 'review', false);
    expect(end(w, 'a', 'done')).toMatchObject({ value: { after: 'close-remove' } });
    await settle();
    expect(w.closes).toEqual([{ cardId: 'w1' }, { cardId: 'r1' }]);
    // where the reviewer was is known, so that one is named
    expect(item(w, 'a').after).toEqual({
      step: 'over',
      rule: 'close-remove',
      left: [{ cardId: 'r1', name: 'r1', what: 'worktree', why: 'not-made', folder: '/wt/a' }],
    });
    expect(end(w, 'b', 'cancelled').ok).toBe(true);
    await settle();
    expect(w.closes.some((c) => c.remove !== undefined)).toBe(false);
    expect([...w.folders]).toEqual(['/repo', '/wt/a', '/wt/b']);
  });

  describe('the job got that command, or lost it, while items were under way (issue 2194)', () => {
    /** The project's rules were changed, and the user says that this job is to follow them: what the PM is answered. */
    const change = async (w: World, rules: Partial<ProjectRules>): Promise<string> => {
      w.rules = { ...NO_RULES, ...rules };
      const r = await w.pm.updateJob('s-pm', { follow_settings: true });
      if (!r.ok) throw new Error(r.reason);
      return r.value.text;
    };
    const OWN = { startCommand: '/start-ticket {item}', ownBranch: true };
    /** Item a was begun in the worktree switchboard made for it, and then the command was changed. */
    const begun = async (): Promise<World> => {
      const { w } = await running();
      w.cards.get('pm')!.folder = '/wt/pm';
      worker(w, 'w1', 'a');
      return w;
    };

    it('the worktree switchboard made for an item goes with it, as the setting says', async () => {
      const w = await begun();
      await change(w, OWN);
      expect(read(w)).toContain('The worktree of "a" was made by switchboard');
      expect(end(w, 'a', 'done')).toMatchObject({ value: { after: 'close-remove' } });
      await settle();
      expect(w.closes).toEqual([{ cardId: 'w1', remove: '/wt/a' }]);
      expect(item(w, 'a').after).toEqual({ step: 'over', rule: 'close-remove', left: [] });
    });

    it('...by the same checks as always, and it is named when it stays', async () => {
      const w = await begun();
      await change(w, OWN);
      w.answers.set('w1', { closed: true, worktree: 'dirty' });
      end(w, 'a', 'done');
      await settle();
      expect(item(w, 'a').after?.left).toEqual([{ cardId: 'w1', name: 'w1', what: 'worktree', why: 'dirty', folder: '/wt/a' }]);
    });

    it('...but not from under a retry that may be at work in it: only once that one is closed', async () => {
      const w = await begun();
      w.pm.heard('w1', { report: 'failed' });
      await change(w, OWN);
      worker(w, 'w2', 'a', '/repo');
      w.answers.set('w2', { closed: false, why: 'background' });
      end(w, 'a', 'done');
      await settle();
      expect(w.closes).toEqual([{ cardId: 'w2' }]);
      expect(item(w, 'a').after?.step).toBe('close');
      w.answers.delete('w2');
      await vi.advanceTimersByTimeAsync(5_000);
      expect(w.closes.slice(1)).toEqual([{ cardId: 'w2' }, { cardId: 'w1', remove: '/wt/a' }]);
      expect(item(w, 'a').after).toEqual({ step: 'over', rule: 'close-remove', left: [] });
    });

    it('...and when the user keeps that retry, the worktree stays and says so', async () => {
      const w = await begun();
      w.pm.heard('w1', { report: 'failed' });
      await change(w, OWN);
      worker(w, 'w2', 'a', '/repo');
      w.answers.set('w2', { closed: false, why: 'pinned' });
      end(w, 'a', 'done');
      await settle();
      expect(w.closes).toEqual([{ cardId: 'w2' }, { cardId: 'w1' }]);
      expect(item(w, 'a').after).toEqual({
        step: 'over',
        rule: 'close-remove',
        left: [
          { cardId: 'w2', name: 'w2', what: 'session', why: 'pinned' },
          { cardId: 'w1', name: 'w1', what: 'worktree', why: 'in-use', folder: '/wt/a' },
        ],
      });
    });

    it('the other way round: the first try’s worktree is the command’s, the PM session is told, and it stays', async () => {
      const { w } = await running({ rules: inMain });
      w.cards.get('pm')!.folder = '/wt/pm';
      worker(w, 'w1', 'a', '/repo');
      w.pm.heard('w1', { report: 'failed' });
      const said = await change(w, {});
      for (const text of [said, read(w)]) {
        expect(text).toContain('Worker sessions of "a" ran with a start command that made its own worktree');
        expect(text).toContain('pass it as "folder", and no "branch"');
      }
      expect(why(end(w, 'a', 'failed'))).toContain('in the worktree the start command made for the first one');
      // the retry, there: that worktree is not switchboard's either
      worker(w, 'w2', 'a', '/wt/b', 'work', false);
      end(w, 'a', 'done');
      await settle();
      expect(w.closes).toEqual([{ cardId: 'w1' }, { cardId: 'w2' }]);
      expect(item(w, 'a').after?.left).toEqual([{ cardId: 'w2', name: 'w2', what: 'worktree', why: 'not-made', folder: '/wt/b' }]);
      expect(ranInOwnTree(job(w), item(w, 'a'))).toBe(true);
      expect(ranInOwnTree(job(w), item(w, 'b'))).toBe(false);
      // it is over for this item, so there is nothing to tell the PM session any more
      expect(read(w)).not.toContain('Worker sessions of "a" ran with');
    });

    it('switched there and back: the retry is sent to the folder that start_session takes, not to the command’s', async () => {
      const w = await begun();
      w.pm.heard('w1', { report: 'failed' });
      await change(w, OWN);
      // this one is closed before it reported, so the retry is still to come
      worker(w, 'w2', 'a', '/repo');
      w.states.set('w2', 'ended');
      w.pm.ended('s-w2', true);
      const said = await change(w, {});
      for (const text of [said, read(w)]) {
        expect(text).toContain('Worker sessions of "a" ran with a start command that made its own worktree');
        expect(text).toContain('A retry of "a" is the exception: as long as /wt/a is there, start_session takes it in that folder only');
      }
      expect(why(admit(w, 'a', { folder: '/wt/b' }))).toContain('worked in /wt/a');
      expect(admit(w, 'a', { folder: '/wt/a' }).ok).toBe(true);
    });

    it('...but not to the PM session’s own folder, which start_session does not hold a retry to', async () => {
      const { w } = await running();
      const own = job(w).folder;
      expect(w.cards.get('pm')!.folder).toBe(own);
      worker(w, 'w1', 'a', own, 'work', false);
      w.pm.heard('w1', { report: 'failed' });
      await change(w, OWN);
      worker(w, 'w2', 'a', '/repo');
      w.states.set('w2', 'ended');
      w.pm.ended('s-w2', true);
      await change(w, {});
      expect(read(w)).toContain('Worker sessions of "a" ran with');
      expect(read(w)).not.toContain('is the exception');
      expect(admit(w, 'a', { folder: '/wt/b' }).ok).toBe(true);
    });

    it('...and one whose first try was in no such folder is not', async () => {
      const { w } = await running({ rules: inMain });
      w.cards.get('pm')!.folder = '/wt/pm';
      worker(w, 'w1', 'a', '/repo');
      w.pm.heard('w1', { report: 'failed' });
      await change(w, {});
      expect(read(w)).toContain('Worker sessions of "a" ran with');
      expect(read(w)).not.toContain('is the exception');
    });

    it('taken away while a worker session was being started with it: that one still made its own worktree', async () => {
      const { w } = await running({ rules: inMain });
      w.cards.get('pm')!.folder = '/wt/pm';
      const a = admit(w, 'a');
      if (!a.ok) throw new Error(a.reason);
      await change(w, {});
      w.cards.set('w1', { providerId: 'claude-code', name: 'w1', folder: '/repo', startedBy: { cardId: 'pm' } });
      w.pm.workerBegan('pm', a.value, 'w1', 'w1');
      expect(ranInOwnTree(job(w), item(w, 'a'))).toBe(true);
      expect(read(w)).toContain('Worker sessions of "a" ran with');
    });
  });

  it('a finish command that is at work on one item, or stuck there, does not hold the session of another', async () => {
    let over: (r: HookResult) => void = () => {};
    const { w } = await running({
      rules: inMain,
      hooks: { finishItem: ({ item: i }) => (i.id === 'a' ? new Promise<HookResult>((r) => (over = r)) : undefined) },
    });
    worker(w, 'w1', 'a', '/repo');
    worker(w, 'w2', 'b', '/repo');
    end(w, 'a', 'done');
    expect(w.pm.finishing('w1')).toBe(true);
    expect(w.pm.finishing('w2')).toBe(false);
    over({ ok: false, needsYou: 'the merge failed' });
    await settle();
    expect(item(w, 'a').after?.step).toBe('stuck');
    expect(w.pm.finishing('w2')).toBe(false);
    end(w, 'b', 'done');
    await settle();
    expect(w.closes).toEqual([{ cardId: 'w2' }]);
  });

  it('a retry starts in the main folder too, and is told where to look; there is still only one', async () => {
    const { w } = await running({ rules: inMain });
    w.cards.get('pm')!.folder = '/wt/pm';
    worker(w, 'w1', 'a', '/repo');
    w.pm.heard('w1', { report: 'failed' });
    expect(why(end(w, 'a', 'failed'))).toContain('leave "folder" and "branch" out');
    expect(why(end(w, 'a', 'failed'))).not.toContain('/repo');
    expect(admit(w, 'a')).toMatchObject({ ok: true, value: { inMain: true, command: '/start-ticket a' } });
    worker(w, 'w2', 'a', '/repo');
    w.pm.heard('w2', { report: 'failed' });
    expect(why(admit(w, 'a'))).toContain('has had its one retry');
    expect(end(w, 'a', 'failed').ok).toBe(true);
  });

  it('one that works in switchboard’s worktree keeps every rule: the same folder for the retry, and the folder goes at the end', async () => {
    const { w } = await running({ rules: {} });
    worker(w, 'w1', 'a');
    w.pm.heard('w1', { report: 'failed' });
    expect(why(admit(w, 'a', { branch: 'x' }))).toContain('/wt/a');
    worker(w, 'w2', 'a');
    end(w, 'a', 'done');
    await settle();
    expect(w.closes).toEqual([{ cardId: 'w1' }, { cardId: 'w2', remove: '/wt/a' }]);
  });

  /** The session opened, and Claude has no such command: nothing was sent to it. */
  function noCommand(w: World, id: string, itemId: string, folder: string): void {
    w.cards.set(id, { providerId: 'claude-code', name: id, folder, startedBy: { cardId: 'pm' } });
    const a = admit(w, itemId, { folder });
    if (!a.ok) throw new Error(a.reason);
    w.pm.workerBegan('pm', a.value, id, id, 'start-ticket');
    // what `startedStateOf` makes of a session that was given nothing to do
    w.states.set(id, 'blocked');
  }

  it('a command that is not there uses up no try, and the retry still goes where the first one worked', async () => {
    const { w } = await running({ rules: {} });
    noCommand(w, 'n1', 'a', '/wt/a');
    expect(item(w, 'a').needsYou?.reason).toContain('/start-ticket');
    // its process ends, and the PM session closes it: that is no try either
    w.pm.ended('s-n1');
    expect(why(end(w, 'a', 'failed'))).toContain('no worker session has had a full try');
    worker(w, 'w1', 'a');
    expect(item(w, 'a').needsYou).toBeUndefined();
    w.pm.heard('w1', { report: 'failed' });
    noCommand(w, 'n2', 'a', '/wt/a');
    expect(why(end(w, 'a', 'failed'))).toContain('only one worker session has had a full try');
    expect(why(admit(w, 'a', { folder: '/wt/b' }))).toContain('worked in /wt/a');
    worker(w, 'w2', 'a');
    w.pm.heard('w2', { report: 'failed' });
    expect(end(w, 'a', 'failed').ok).toBe(true);
  });

  it('one that opened after Stop with no command is not told to wrap up: a message would set it to work', async () => {
    const { w } = await running({ rules: {} });
    const a = admit(w, 'a', { folder: '/wt/a' });
    w.pm.control('pm', 'stop');
    w.told.length = 0;
    w.cards.set('n1', { providerId: 'claude-code', name: 'n1', folder: '/wt/a', startedBy: { cardId: 'pm' } });
    if (a.ok) w.pm.workerBegan('pm', a.value, 'n1', 'n1', 'start-ticket');
    expect(w.told).toEqual([]);
    expect(item(w, 'a').needsYou?.reason).toContain('/start-ticket');
  });

  it('the user typing into a session with nothing to do: the item is being worked on, and the session is theirs', async () => {
    const { w } = await running({ rules: {} });
    noCommand(w, 'n1', 'a', '/wt/a');
    w.pm.heard('n1', 'user');
    expect(item(w, 'a').needsYou).toBeUndefined();
    end(w, 'a', 'done');
    await settle();
    expect(w.closes).toEqual([]);
    expect(item(w, 'a').after?.left).toMatchObject([{ why: 'yours' }]);
  });
});

describe('rounds (issue 2146)', () => {
  const trail = (w: World, id: string): string[] => stageTrail(item(w, id)).map((s) => `${s.stage} ${s.round}`);
  /** Said by a session that is at work, as only such a one can (issue 2172). */
  const stage = (w: World, live: string, to: string): void => {
    const card = live.replace(/^s-/, '');
    w.states.set(card, 'working');
    expect(w.pm.setItemStage(live, { stage: to }).ok).toBe(true);
    w.states.delete(card);
  };

  it('a retry makes no round by starting; going back to work does, and Failed keeps the trail', async () => {
    const { w } = await running();
    worker(w, 'w1', 'a');
    stage(w, 's-w1', 'QA');
    w.pm.heard('w1', { report: 'failed' });
    worker(w, 'w2', 'a');
    expect(trail(w, 'a')).toEqual(['Queued 1', 'Working 1', 'QA 1']);
    stage(w, 's-w2', 'Working');
    stage(w, 's-w2', 'QA');
    expect(trail(w, 'a').slice(3)).toEqual(['Working 2', 'QA 2']);
    w.pm.heard('w2', { report: 'failed' });
    end(w, 'a', 'failed');
    expect(item(w, 'a').stage).toBe('QA');
    expect(roundOf(item(w, 'a'))).toBe(2);
  });

  it('a finished job that is opened again keeps every trail, and its new item starts at round 1', async () => {
    const { w } = await running({ items: ['a'] });
    worker(w, 'w1', 'a');
    for (const s of ['QA', 'Working', 'QA']) stage(w, 's-w1', s);
    end(w, 'a', 'done');
    const before = trail(w, 'a');
    expect(before).toEqual(['Queued 1', 'Working 1', 'QA 1', 'Working 2', 'QA 2', 'Done 1']);
    w.pm.addItems('s-pm', { items: [{ id: 'c', title: 'The footer too' }] });
    expect(job(w).state).toBe('running');
    expect(trail(w, 'a')).toEqual(before);
    worker(w, 'w3', 'c', '/wt/b');
    expect(trail(w, 'c')).toEqual(['Queued 1', 'Working 1']);
    end(w, 'c', 'done');
    expect(job(w).state).toBe('finished');
    expect(trail(w, 'a')).toEqual(before);
  });
});

describe('what is closed when an item ends', () => {
  it('Done: every session of the item, and the worktree with the last one', async () => {
    const { w } = await running();
    worker(w, 'w1', 'a');
    worker(w, 'r1', 'a', '/wt/a', 'review');
    expect(end(w, 'a', 'done')).toMatchObject({ value: { after: 'close-remove', open: 1, finished: false } });
    await settle();
    expect(w.closes).toEqual([{ cardId: 'w1' }, { cardId: 'r1', remove: '/wt/a' }]);
    expect(item(w, 'a').after).toEqual({ step: 'over', rule: 'close-remove', left: [] });
  });

  it('each setting does what it says, a job’s own choice wins, and Cancelled goes by the Fails one', async () => {
    const kept = await running({ done: 'close-keep' });
    worker(kept.w, 'w1', 'a');
    end(kept.w, 'a', 'done');
    await settle();
    expect(kept.w.closes).toEqual([{ cardId: 'w1' }]);

    const keep = await running({ done: 'keep' });
    worker(keep.w, 'w1', 'a');
    end(keep.w, 'a', 'done');
    // the default for Fails is to keep both
    worker(keep.w, 'w2', 'b', '/wt/b');
    end(keep.w, 'b', 'cancelled');
    await settle();
    expect(keep.w.closes).toEqual([]);
    expect(item(keep.w, 'b').after).toBeUndefined();

    const own = await running({ done: 'keep' });
    const r = own.w.records.get('pm')!;
    own.w.records.set('pm', { ...r, job: { ...r.job!, overrides: { whenFailed: 'close-remove' } } });
    worker(own.w, 'w1', 'a');
    end(own.w, 'a', 'cancelled');
    await settle();
    expect(own.w.closes).toEqual([{ cardId: 'w1', remove: '/wt/a' }]);
  });

  it('a session that stays keeps the worktree, and is said on the item', async () => {
    const { w } = await running();
    worker(w, 'w1', 'a');
    worker(w, 'r1', 'a', '/wt/a', 'review');
    w.answers.set('w1', { closed: false, why: 'pinned' });
    end(w, 'a', 'done');
    await settle();
    // the reviewer goes, and nothing asks for the folder the pinned one is in
    expect(w.closes).toEqual([{ cardId: 'w1' }, { cardId: 'r1' }]);
    expect(item(w, 'a').after).toEqual({ step: 'over', rule: 'close-remove', left: [{ cardId: 'w1', name: 'w1', what: 'session', why: 'pinned' }] });
    expect(read(w)).toContain('STILL OPEN: "w1", because the user pinned it');
    // it is the user's: nothing asks again
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(w.closes).toHaveLength(2);
  });

  it('a session the user was the last to message is never asked for', async () => {
    const { w } = await running();
    worker(w, 'w1', 'a');
    w.pm.heard('w1', 'user');
    end(w, 'a', 'done');
    await settle();
    expect(w.closes).toEqual([]);
    expect(item(w, 'a').after?.left).toMatchObject([{ why: 'yours' }]);
    expect(w.folders.has('/wt/a')).toBe(true);
  });

  it('a worktree switchboard did not make for the job is the user’s: never asked for, and said', async () => {
    const { w } = await running();
    // the PM session was pointed at one that was there already
    worker(w, 'w1', 'a', '/wt/a', 'work', false);
    end(w, 'a', 'done');
    await settle();
    expect(w.closes).toEqual([{ cardId: 'w1' }]);
    expect(w.folders.has('/wt/a')).toBe(true);
    expect(item(w, 'a').after).toEqual({
      step: 'over',
      rule: 'close-remove',
      left: [{ cardId: 'w1', name: 'w1', what: 'worktree', why: 'not-made', folder: '/wt/a' }],
    });
    expect(read(w)).toContain('WORKTREE KEPT (/wt/a): switchboard did not make it for this job');
    // the same when its session had gone before
    worker(w, 'w2', 'b', '/wt/b', 'work', false);
    w.cards.delete('w2');
    end(w, 'b', 'done');
    await settle();
    expect(item(w, 'b').after?.left).toMatchObject([{ what: 'worktree', why: 'not-made' }]);
    // the next job has the same folder in it: what was made for an earlier one is no longer its own either
    const again = await running();
    worker(again.w, 'w1', 'a');
    again.w.cards.delete('w1');
    end(again.w, 'a', 'cancelled');
    end(again.w, 'b', 'cancelled');
    expect((await again.w.pm.startJob('s-pm', { words: 'Next' })).ok).toBe(true);
    again.w.pm.addItems('s-pm', { items: [{ id: 'z', title: 'z' }] });
    worker(again.w, 'w9', 'z', '/wt/a', 'work', false);
    end(again.w, 'z', 'done');
    await settle();
    expect(again.w.closes).toEqual([{ cardId: 'w9' }]);
  });

  it('a retry and a reviewer sent into the worktree switchboard made do not make it the user’s', async () => {
    const { w, relaunch } = await running();
    worker(w, 'w1', 'a');
    w.pm.heard('w1', { report: 'failed' });
    worker(w, 'w2', 'a', '/wt/a', 'work', false);
    worker(w, 'r1', 'a', '/wt/a', 'review', false);
    relaunch();
    end(w, 'a', 'done');
    await settle();
    expect(w.closes).toEqual([{ cardId: 'w1' }, { cardId: 'w2' }, { cardId: 'r1', remove: '/wt/a' }]);
  });

  it('what the user wrote while it was working is not answered by a report of that same turn', async () => {
    const { w } = await running();
    worker(w, 'w1', 'a');
    w.pm.heard('w1', 'user', true);
    w.pm.heard('w1', { report: 'done' });
    expect(w.pm.userIsIn('w1')).toBe(true);
    end(w, 'a', 'done');
    await settle();
    expect(w.closes).toEqual([]);
    expect(item(w, 'a').after?.left).toMatchObject([{ why: 'yours' }]);
    // written between two turns, or read in the turn after: the report is the answer
    for (const next of [
      () => w.pm.heard('w2', 'user', false),
      () => {
        w.pm.heard('w2', 'user', true);
        w.pm.statusChanged('s-w2', 'done');
      },
    ]) {
      if (!w.cards.has('w2')) worker(w, 'w2', 'b', '/wt/b');
      next();
      expect(w.pm.userIsIn('w2')).toBe(true);
      w.pm.heard('w2', { report: 'done' });
      expect(w.pm.userIsIn('w2')).toBe(false);
    }
  });

  it('one that asked the user something stays until a person has answered, whatever its status says', async () => {
    const { w, relaunch } = await running();
    worker(w, 'w1', 'a');
    w.pm.heard('w1', { report: 'done' });
    // it asks BEFORE its item ends, and the app quits: the approval is refused with
    // nobody answering, a turn goes on for a moment, and the process ends
    w.pm.statusChanged('s-w1', 'needs-permission');
    w.pm.statusChanged('s-w1', 'working');
    w.pm.statusChanged('s-w1', 'done');
    w.pm.ended('s-w1', true);
    relaunch();
    end(w, 'a', 'done');
    const left = () => item(w, 'a').after?.left[0]?.why;
    await settle();
    expect(left()).toBe('waiting');
    // it is started again, and is idle with nothing on its screen
    w.pm.statusChanged('s-w1', 'idle');
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(left()).toBe('waiting');
    expect(w.closes).toEqual([]);
    // it asks again, and the user answers: it goes on, and is closed when it stops
    w.pm.statusChanged('s-w1', 'needs-permission');
    w.answers.set('w1', { closed: false, why: 'working' });
    w.pm.statusChanged('s-w1', 'working');
    w.pm.questionAnswered('s-w1');
    await settle();
    expect(left()).toBe('working');
    w.answers.delete('w1');
    w.pm.statusChanged('s-w1', 'done');
    await settle();
    expect(item(w, 'a').after).toEqual({ step: 'over', rule: 'close-remove', left: [] });
    expect(w.cards.has('w1')).toBe(false);
  });

  it('two questions at once: the answer to one leaves the other the user’s, also when the app then quits', async () => {
    const { w, relaunch } = await running();
    worker(w, 'w1', 'a');
    w.pm.heard('w1', { report: 'done' });
    w.pm.statusChanged('s-w1', 'needs-permission');
    // the status stays where it is: the other one still waits
    w.pm.questionAnswered('s-w1');
    w.pm.statusChanged('s-w1', 'working');
    w.pm.ended('s-w1', true);
    relaunch();
    end(w, 'a', 'done');
    await settle();
    expect(item(w, 'a').after?.left).toMatchObject([{ why: 'waiting' }]);
    expect(w.closes).toEqual([]);
  });

  it('a question nobody answered is over once the session has reported; one that is on the screen is not', async () => {
    const { w } = await running();
    worker(w, 'w1', 'a');
    w.pm.statusChanged('s-w1', 'needs-permission');
    // a message leaves the question where it is
    w.pm.heard('w1', { session: 's-pm' });
    expect(w.pm.isAsking('w1')).toBe(true);
    // its time runs out, it works on without, and reports
    w.pm.statusChanged('s-w1', 'working');
    expect(w.pm.isAsking('w1')).toBe(true);
    w.pm.heard('w1', { report: 'done' });
    expect(w.pm.isAsking('w1')).toBe(false);
    end(w, 'a', 'done');
    await settle();
    expect(w.closes).toEqual([{ cardId: 'w1', remove: '/wt/a' }]);
  });

  it('a worktree made in the same place later is another one, and not switchboard’s', async () => {
    const { w } = await running();
    worker(w, 'w1', 'a');
    vi.advanceTimersByTime(60_000);
    w.madeAt.set('/wt/a', Date.now());
    worker(w, 'w2', 'a', '/wt/a', 'work', false);
    end(w, 'a', 'done');
    await settle();
    expect(w.closes).toEqual([{ cardId: 'w1' }, { cardId: 'w2' }]);
    expect(item(w, 'a').after?.left).toMatchObject([{ what: 'worktree', why: 'not-made' }]);
  });

  it('the user stepping into the second one while the first is closed is seen', async () => {
    const { w } = await running();
    worker(w, 'w1', 'a');
    worker(w, 'r1', 'a', '/wt/a', 'review');
    w.pm.endItem('s-pm', { item: 'a', ending: 'done' });
    // the first close is under way; its answer has not arrived
    w.pm.heard('r1', 'user');
    await settle();
    expect(w.closes).toEqual([{ cardId: 'w1' }]);
    expect(item(w, 'a').after?.left).toMatchObject([{ cardId: 'r1', why: 'yours' }]);
  });

  it('one that is not done yet is closed when it is, with its worktree', async () => {
    const { w } = await running();
    worker(w, 'w1', 'a');
    w.answers.set('w1', { closed: false, why: 'unreported' });
    end(w, 'a', 'done');
    await settle();
    expect(item(w, 'a').after).toMatchObject({ step: 'close', left: [{ why: 'unreported' }] });
    w.answers.delete('w1');
    w.pm.statusChanged('s-w1', 'working');
    await settle();
    expect(w.closes).toHaveLength(1);
    w.pm.statusChanged('s-w1', 'done');
    await settle();
    expect(w.closes).toEqual([{ cardId: 'w1', remove: '/wt/a' }, { cardId: 'w1', remove: '/wt/a' }]);
    expect(item(w, 'a').after).toEqual({ step: 'over', rule: 'close-remove', left: [] });
  });

  it('one the window could not close is tried again by itself', async () => {
    const { w } = await running();
    worker(w, 'w1', 'a');
    w.answers.set('w1', { closed: false, why: 'unsure' });
    end(w, 'a', 'done');
    await settle();
    w.answers.delete('w1');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(w.closes).toHaveLength(2);
    expect(item(w, 'a').after?.step).toBe('over');
  });

  it('a worktree that had to stay is said, with where it is', async () => {
    const { w } = await running();
    worker(w, 'w1', 'a');
    w.answers.set('w1', { closed: true, worktree: 'dirty' });
    end(w, 'a', 'done');
    await settle();
    expect(item(w, 'a').after).toEqual({
      step: 'over',
      rule: 'close-remove',
      left: [{ cardId: 'w1', name: 'w1', what: 'worktree', why: 'dirty', folder: '/wt/a' }],
    });
    expect(read(w)).toContain('WORKTREE KEPT (/wt/a): it has uncommitted changes');
  });

  it('a locked worktree is said to be locked, and one whose link is not back says that (issue 2166)', async () => {
    for (const [worktree, said] of [
      ['locked', 'it is locked in git'],
      ['links-out', 'a linked folder in it could not be put back'],
      ['folder-left', 'git has dropped it, but the folder could not be deleted'],
    ] as const) {
      const { w } = await running();
      worker(w, 'w1', 'a');
      w.answers.set('w1', { closed: true, worktree });
      end(w, 'a', 'done');
      await settle();
      expect(item(w, 'a').after?.left).toMatchObject([{ what: 'worktree', why: worktree }]);
      expect(read(w)).toContain(`WORKTREE KEPT (/wt/a): `);
      expect(read(w)).toContain(said);
    }
  });

  it('a worktree another item needs is not asked for: open, or ended with a setting that keeps it', async () => {
    const { w } = await running({ failed: 'close-keep' });
    worker(w, 'w1', 'a');
    worker(w, 'w2', 'b');
    end(w, 'a', 'done');
    await settle();
    expect(w.closes).toEqual([{ cardId: 'w1' }]);
    expect(item(w, 'a').after?.left).toMatchObject([{ what: 'worktree', why: 'in-use' }]);

    const other = await running({ failed: 'close-keep' });
    worker(other.w, 'w2', 'b');
    end(other.w, 'b', 'cancelled');
    await settle();
    worker(other.w, 'w1', 'a');
    end(other.w, 'a', 'done');
    await settle();
    expect(other.w.closes).toEqual([{ cardId: 'w2' }, { cardId: 'w1' }]);
    expect(other.w.folders.has('/wt/a')).toBe(true);
  });

  it('the PM session’s own folder, and one nobody knows, are never asked for', async () => {
    const { w } = await running();
    worker(w, 'w1', 'a', '/repo');
    worker(w, 'w2', 'b', '');
    end(w, 'a', 'done');
    end(w, 'b', 'done');
    await settle();
    expect(w.closes).toEqual([{ cardId: 'w1' }, { cardId: 'w2' }]);
    expect(item(w, 'a').after?.left).toEqual([]);
  });

  it('a session closed before its item ended leaves its worktree, and that is said', async () => {
    const { w } = await running();
    worker(w, 'w1', 'a');
    w.cards.delete('w1');
    end(w, 'a', 'done');
    await settle();
    expect(w.closes).toEqual([]);
    expect(item(w, 'a').after?.left).toMatchObject([{ what: 'worktree', why: 'no-session' }]);
  });

  it('closing that a quit cut short is taken up again, after a while', async () => {
    const { w, relaunch } = await running();
    worker(w, 'w1', 'a');
    w.answers.set('w1', { closed: false, why: 'working' });
    end(w, 'a', 'done');
    await settle();
    w.answers.delete('w1');
    relaunch();
    await vi.advanceTimersByTimeAsync(29_000);
    expect(w.closes).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(w.closes).toHaveLength(2);
  });
});

describe('the finish command', () => {
  function held() {
    let done: (r: HookResult) => void = () => {};
    let broke: (e: Error) => void = () => {};
    const seen: { item: string; worker?: string; stillOpen: number }[] = [];
    const hooks: PmHooks = {
      finishItem: (ctx) => {
        seen.push({ item: ctx.item.id, ...(ctx.worker ? { worker: ctx.worker.cardId } : {}), stillOpen: 0 });
        return new Promise((resolve, reject) => {
          done = resolve;
          broke = reject;
        });
      },
    };
    return { hooks, seen, done: (r: HookResult) => done(r), broke: (e: Error) => broke(e) };
  }

  it('runs after Done and before anything is closed; the report waits for it', async () => {
    const h = held();
    const { w } = await running({ hooks: h.hooks, items: ['a'] });
    worker(w, 'w1', 'a');
    expect(end(w, 'a', 'done')).toMatchObject({ value: { finished: true, report: 'later' } });
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(h.seen).toMatchObject([{ item: 'a', worker: 'w1' }]);
    expect(w.closes).toEqual([]);
    expect(read(w)).toContain('the finish command is running');
    expect(w.told).toEqual([]);
    h.done({ ok: true });
    await settle();
    expect(w.closes).toEqual([{ cardId: 'w1', remove: '/wt/a' }]);
    expect(w.told).toHaveLength(1);
    expect(w.told[0].text).toContain('rite its final report');
    expect(job(w).report).toBe('asked');
  });

  it('one that fails, or throws, makes the item need the user and closes nothing until that is cleared', async () => {
    for (const how of ['no', 'throw'] as const) {
      const h = held();
      const { w } = await running({ hooks: h.hooks, items: ['a'] });
      worker(w, 'w1', 'a');
      end(w, 'a', 'done');
      if (how === 'no') h.done({ ok: false, needsYou: 'the deploy asked for a password' });
      else h.broke(new Error('spawn failed'));
      await vi.advanceTimersByTimeAsync(20 * 60_000);
      expect(w.closes).toEqual([]);
      expect(item(w, 'a').needsYou?.reason).toContain(how === 'no' ? 'asked for a password' : 'spawn failed');
      expect(w.told.map((m) => m.text).join()).toContain('finish command did not go through');
      expect(w.told.map((m) => m.text).join()).not.toContain('rite its final report');
      w.pm.heard('pm', 'user');
      expect(w.pm.updateItem('s-pm', { item: 'a', needs_you: '' }).ok).toBe(true);
      await settle();
      expect(h.seen).toHaveLength(1);
      expect(w.closes).toEqual([{ cardId: 'w1', remove: '/wt/a' }]);
      expect(w.told.at(-1)?.text).toContain('rite its final report');
    }
  });

  // nobody is asked before `update_item` runs, and this one closes sessions (issue 2172)
  it('one that is stuck is cleared only after the user has written to the PM session since', async () => {
    const h = held();
    const { w, relaunch } = await running({ hooks: h.hooks });
    worker(w, 'w1', 'a');
    // before it got stuck says nothing about it
    w.pm.heard('pm', 'user');
    end(w, 'a', 'done');
    h.done({ ok: false, needsYou: 'the user stopped it' });
    await settle();
    const before = structuredClone(job(w));
    const refused = (): void => {
      for (const more of [{}, { pr: 'https://x.test/pull/1', title: 'Other' }]) {
        const no = why(w.pm.updateItem('s-pm', { item: 'a', needs_you: '', ...more }));
        expect(no).toContain('the user has not written to you since');
        expect(no).toContain('ask them to type it here as a message');
        // no item is changed by half
        expect(job(w)).toEqual(before);
      }
    };
    refused();
    // none of these is the user writing to the PM session
    w.pm.heard('pm', { session: 's-w1' });
    w.pm.heard('pm', { report: 'done' });
    w.pm.heard('w1', 'user');
    w.pm.heard('w1', { report: 'done' });
    w.pm.heard('pm', 'user', false, true);
    w.pm.questionAnswered('s-pm');
    before.items = structuredClone(job(w)).items;
    refused();
    // the rest of the item can be changed as ever, and so can another item's mark
    expect(w.pm.updateItem('s-pm', { item: 'a', pr: 'https://x.test/pull/2' }).ok).toBe(true);
    expect(w.pm.updateItem('s-pm', { item: 'b', needs_you: 'look' }).ok).toBe(true);
    expect(w.pm.updateItem('s-pm', { item: 'b', needs_you: '' }).ok).toBe(true);
    before.items = structuredClone(job(w)).items;
    relaunch();
    refused();
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(w.closes).toEqual([]);

    w.pm.heard('pm', 'user');
    relaunch();
    expect(w.pm.updateItem('s-pm', { item: 'a', needs_you: '' }).ok).toBe(true);
    await settle();
    // the user wrote to that session last, so it is theirs; the item itself goes on
    expect(item(w, 'a').after?.step).not.toBe('stuck');
  });

  it('...an answer to a question of the PM session counts as writing to it', async () => {
    const h = held();
    const { w } = await running({ hooks: h.hooks });
    worker(w, 'w1', 'a');
    end(w, 'a', 'done');
    h.done({ ok: false, needsYou: 'x' });
    await settle();
    w.pm.userWrote('pm');
    expect(w.pm.updateItem('s-pm', { item: 'a', needs_you: '' }).ok).toBe(true);
    await settle();
    expect(w.closes).toEqual([{ cardId: 'w1', remove: '/wt/a' }]);
  });

  it('is not for Failed or Cancelled, and one that has nothing to run holds nothing up', async () => {
    const finishItem = vi.fn(() => undefined);
    const { w } = await running({ hooks: { finishItem } });
    worker(w, 'w1', 'a');
    end(w, 'a', 'cancelled');
    expect(finishItem).not.toHaveBeenCalled();
    worker(w, 'w2', 'b', '/wt/b');
    expect(end(w, 'b', 'done')).toMatchObject({ value: { report: 'now' } });
    await settle();
    expect(w.closes).toEqual([{ cardId: 'w2', remove: '/wt/b' }]);
  });

  it('beside a new job, one with an item that is stuck stays on the board until that is put right', async () => {
    for (const late of [false, true]) {
      const h = held();
      const { w } = await running({ hooks: h.hooks, items: ['a'] });
      worker(w, 'w1', 'a');
      end(w, 'a', 'done');
      const over = async (): Promise<void> => {
        h.done({ ok: false, needsYou: 'sign in' });
        await settle();
      };
      if (!late) await over();
      expect(w.pm.finishing('w1')).toBe(true);
      expect((await w.pm.startJob('s-pm', { words: 'Next' })).ok).toBe(true);
      if (late) await over();
      expect(w.records.get('pm')!.past).toEqual([]);
      expect(item(w, 'a')).toMatchObject({ after: { step: 'stuck' }, needsYou: { reason: 'sign in' } });
      // the user says it is put right: its sessions close, its report is said, and it leaves the board
      w.pm.userWrote('pm');
      expect(w.pm.updateItem('s-pm', { item: 'a', needs_you: '' }).ok).toBe(true);
      await settle();
      expect(w.closes.map((x) => x.cardId)).toEqual(['w1']);
      expect(w.told.at(-1)?.text).toContain('rite its final report');
      nextTurn(w);
      expect(w.records.get('pm')).toMatchObject({ job: { text: 'Next' }, past: [{ text: 'Do it' }] });
    }
  });

  it('a quit while it runs: the item needs the user, and nothing is closed', async () => {
    const h = held();
    const { w, relaunch } = await running({ hooks: h.hooks, items: ['a'] });
    worker(w, 'w1', 'a');
    end(w, 'a', 'done');
    relaunch();
    h.done({ ok: true });
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(item(w, 'a')).toMatchObject({ after: { step: 'stuck' }, needsYou: { reason: expect.stringContaining('while the finish command was running') as string } });
    expect(w.closes).toEqual([]);
  });
});

describe('the end of a job', () => {
  it('the wrap-up command runs once, before the report, and what went wrong is passed on', async () => {
    let done: (r: HookResult) => void = () => {};
    const wrapUpJob = vi.fn(() => new Promise<HookResult>((r) => (done = r)));
    const { w } = await running({ hooks: { wrapUpJob } });
    end(w, 'a', 'cancelled');
    expect(wrapUpJob).not.toHaveBeenCalled();
    expect(end(w, 'b', 'cancelled')).toMatchObject({ value: { report: 'later' } });
    w.pm.statusChanged('s-pm', 'done');
    await settle();
    expect(w.told).toEqual([]);
    done({ ok: false, needsYou: 'the release notes were not written' });
    await settle();
    expect(wrapUpJob).toHaveBeenCalledTimes(1);
    expect(w.told).toHaveLength(1);
    expect(w.told[0].text).toContain('the release notes were not written');
  });

  it('what a wrap-up command leaves to say is kept until the PM session can hear it', async () => {
    for (const [r, said] of [
      [{ ok: false, needsYou: 'it was closed' }, 'wrap-up command did not go through'],
      [{ ok: true, note: 'The wrap-up command has just run' }, 'The wrap-up command has just run.'],
    ] as [HookResult, string][]) {
      let done: (r: HookResult) => void = () => {};
      const { w, relaunch } = await running({ items: ['a'], hooks: { wrapUpJob: () => new Promise((ok) => (done = ok)) } });
      end(w, 'a', 'cancelled');
      w.pmRuns = false;
      done(r);
      await settle();
      expect(w.told).toEqual([]);
      expect(job(w).report).toBe('owed');
      relaunch();
      w.pmRuns = true;
      w.pm.statusChanged('s-pm', 'idle');
      expect(w.told).toHaveLength(1);
      expect(w.told[0].text).toContain(said);
      expect(job(w)).not.toHaveProperty('reportNote');
    }
  });

  it('a wrap-up command cut off by a quit is not run again, and the report is told so', async () => {
    const wrapUpJob = vi.fn(() => new Promise<HookResult>(() => {}));
    const { w, relaunch } = await running({ items: ['a'], hooks: { wrapUpJob } });
    end(w, 'a', 'cancelled');
    expect(job(w).report).toBe('wrap-up');
    w.pmRuns = false;
    relaunch();
    expect(job(w)).toMatchObject({ report: 'owed', reportNote: expect.stringContaining('wrap-up command') as string });
    // closed once more before anybody could hear it
    relaunch();
    w.pmRuns = true;
    w.pm.statusChanged('s-pm', 'idle');
    await settle();
    expect(wrapUpJob).toHaveBeenCalledTimes(1);
    expect(w.told).toHaveLength(1);
    expect(w.told[0].text).toContain('final report');
    expect(w.told[0].text).toContain("closed before the project's wrap-up command was over, and does not run it again");
    expect(job(w)).not.toHaveProperty('reportNote');
  });

  it('whoever runs the commands hears what the sessions do, and the one answer they give', async () => {
    const moved = vi.fn();
    const stop = vi.fn();
    const commandResult = vi.fn(() => ({ ok: true as const, value: { done: true } }));
    const { w } = await running({ hooks: { moved, stop, commandResult } });
    w.pm.statusChanged('s-pm', 'done');
    w.pm.ended('s-pm');
    w.pm.statusChanged('s-pm', 'crashed');
    expect(moved.mock.calls).toEqual([['s-pm'], ['s-pm', true], ['s-pm', true]]);
    expect(w.pm.commandResult('s-w', { outcome: 'done' })).toEqual({ ok: true, value: { done: true } });
    expect(commandResult).toHaveBeenCalledWith('s-w', { outcome: 'done' });
    w.pm.stop();
    expect(stop).toHaveBeenCalledTimes(1);
    expect((await running()).w.pm.commandResult('s-w', {})).toMatchObject({ ok: false });
  });

  it('the report is the caller’s own next words, marked for the notice until the turn after it', async () => {
    const { w } = await running({ items: ['a'] });
    expect(w.pm.reportWritten('pm')).toBe(false);
    expect(end(w, 'a', 'cancelled')).toMatchObject({ value: { finished: true, report: 'now' } });
    expect(job(w)).toMatchObject({ state: 'finished', report: 'asked' });
    expect(w.pm.reportWritten('pm')).toBe(true);
    // still on the board while the report is being written
    expect(w.records.get('pm')!.past).toEqual([]);
    w.pm.statusChanged('s-pm', 'done');
    expect(w.records.get('pm')).toMatchObject({ past: [{ text: 'Do it', report: 'written' }] });
    expect(w.records.get('pm')!.job).toBeUndefined();
    expect(w.pm.reportWritten('pm')).toBe(true);
    w.pm.statusChanged('s-pm', 'working');
    expect(w.pm.reportWritten('pm')).toBe(false);
    expect(w.told).toEqual([]);
  });

  it('a report cut off by a quit is asked for again, once the PM session is ready', async () => {
    const { w, relaunch } = await running({ items: ['a'] });
    end(w, 'a', 'cancelled');
    w.pmRuns = false;
    relaunch();
    expect(job(w).report).toBe('owed');
    expect(read(w)).toContain('final report is still to be written');
    w.pmRuns = true;
    w.pm.statusChanged('s-pm', 'idle');
    expect(w.told).toHaveLength(1);
    expect(job(w).report).toBe('asked');
    w.pm.statusChanged('s-pm', 'idle');
    expect(w.told).toHaveLength(1);
  });

  it('a report cut off by a crash is asked for again when the PM session is back', async () => {
    const { w } = await running({ items: ['a'] });
    worker(w, 'w1', 'a');
    end(w, 'a', 'done');
    w.pm.ended('s-pm');
    expect(job(w).report).toBe('owed');
    w.told.length = 0;
    w.pm.statusChanged('s-pm', 'idle');
    expect(w.told.filter((t) => t.text.includes('final report'))).toHaveLength(1);
    expect(job(w).report).toBe('asked');
  });

  /** Two jobs, and the second one's report waits for a command of the project, while the PM is in a turn about the first. */
  const twoJobs = async (which: 'finishItem' | 'wrapUpJob') => {
    let over: (r: HookResult) => void = () => {};
    const { w, relaunch } = await running({ items: ['a'], hooks: { [which]: () => new Promise<HookResult>((r) => (over = r)) } });
    expect((await w.pm.startJob('s-pm', { words: 'The second' })).ok).toBe(true);
    expect(w.pm.addItems('s-pm', { job: 2, items: [{ id: 'x', title: 'X' }] }).ok).toBe(true);
    turn(w, 'working');
    worker(w, 'w9', 'x', '/wt/b');
    expect(end(w, 'x', 'done')).toMatchObject({ value: { report: 'later' } });
    const second = (): Job | undefined => [...(w.records.get('pm')!.also ?? []), ...w.records.get('pm')!.past].find((j) => j.text === 'The second');
    return { w, relaunch, second, over: async () => (over({ ok: true }), await settle()) };
  };
  const asks = (w: World): string[] => w.told.map((t) => t.text).filter((t) => t.includes('rite its final report'));

  for (const which of ['finishItem', 'wrapUpJob'] as const) {
    it(`two jobs, and the ${which} command of one ends in a turn about the other: that turn is not its report`, async () => {
      const { w, second, over } = await twoJobs(which);
      await over();
      // held, and kept with the job: nothing is said into the turn that is running
      expect(asks(w)).toEqual([]);
      expect(second()?.report).toBe('owed');
      expect(w.pm.reportWritten('pm')).toBe(false);
      // a question to the user does not end the turn
      turn(w, 'needs-input', 'working');
      expect(asks(w)).toEqual([]);
      turn(w, 'done');
      expect(asks(w)).toHaveLength(1);
      expect(asks(w)[0]).toContain('job 2');
      expect(second()?.report).toBe('asked');
      // the report's own turn
      turn(w, 'working');
      expect(second()?.report).toBe('asked');
      turn(w, 'done');
      expect(second()?.report).toBe('written');
      expect(w.pm.reportWritten('pm')).toBe(true);
      expect(w.records.get('pm')!.past).toHaveLength(1);
      turn(w, 'working');
      expect(w.pm.reportWritten('pm')).toBe(false);
      expect(w.records.get('pm')).toMatchObject({ job: { text: 'Do it', state: 'running' }, past: [{ text: 'The second' }] });
      expect(asks(w)).toHaveLength(1);
    });
  }

  it('two jobs with a wrap-up command: it runs once for the one that ended, before its report, and the other job stays', async () => {
    const ran: string[] = [];
    const wrapUpJob: PmHooks['wrapUpJob'] = ({ job: j }) => (ran.push(j.text), Promise.resolve({ ok: true, note: 'It ran' }));
    const { w } = await running({ items: ['a', 'b'], hooks: { wrapUpJob } });
    await w.pm.startJob('s-pm', { words: 'The second' });
    w.pm.addItems('s-pm', { job: 2, items: [{ id: 'x', title: 'X' }, { id: 'y', title: 'Y' }] });
    end(w, 'a', 'cancelled');
    end(w, 'x', 'cancelled');
    // an item of each has ended, and neither job has
    expect(ran).toEqual([]);
    end(w, 'y', 'cancelled');
    expect(ran).toEqual(['The second']);
    expect(asks(w)).toEqual([]);
    await settle();
    expect(asks(w)).toHaveLength(1);
    expect(asks(w)[0]).toContain('job 2');
    expect(asks(w)[0]).toContain('It ran');
    // its ended items are on the board until the report is there; then they go together
    expect(w.records.get('pm')).toMatchObject({ also: [{ text: 'The second', items: [{ id: 'x' }, { id: 'y' }] }], past: [] });
    turn(w, 'working', 'done');
    expect(w.records.get('pm')).toMatchObject({
      job: { text: 'Do it', items: [{ id: 'a', ending: { kind: 'cancelled' } }, { id: 'b' }] },
      past: [{ text: 'The second', items: [{ id: 'x' }, { id: 'y' }] }],
    });
    expect(w.records.get('pm')!.also).toBeUndefined();
    // the other one: its own run, its own report
    turn(w, 'working');
    end(w, 'b', 'cancelled');
    await settle();
    turn(w, 'done', 'working', 'done', 'working', 'done');
    expect(ran).toEqual(['The second', 'Do it']);
    expect(asks(w)).toHaveLength(2);
    expect(w.records.get('pm')!.past.map((j) => j.text)).toEqual(['The second', 'Do it']);
  });

  it('a PM the user made a plain session is not told to write the report it owes; it is asked once it is a PM again (issue 2352)', async () => {
    const { w } = await running({ items: ['a'] });
    worker(w, 'w1', 'a');
    w.states.set('w1', 'working');
    // its process went before it could write it
    w.pmRuns = false;
    w.pm.cardClosing('w1', true);
    expect(job(w).report).toBe('owed');
    w.plainNow = true;
    w.pm.roleMoved('pm', false);
    w.pmRuns = true;
    turn(w, 'idle', 'working', 'done');
    expect(asks(w)).toEqual([]);
    expect(job(w).report).toBe('owed');
    w.plainNow = false;
    w.pm.roleMoved('pm', true);
    expect(asks(w)).toHaveLength(1);
    turn(w, 'working', 'done');
    expect(w.records.get('pm')!.past).toMatchObject([{ report: 'written' }]);
  });

  it('...nor by a request that was waiting when it was made one', async () => {
    const { w } = await running({ items: ['a'] });
    worker(w, 'w1', 'a');
    w.states.set('w1', 'working');
    w.queued = [];
    w.pm.cardClosing('w1', true);
    expect(w.queued).toHaveLength(1);
    w.plainNow = true;
    w.queued.splice(0).forEach((send) => send());
    expect(asks(w)).toEqual([]);
    expect(job(w).report).toBe('owed');
  });

  it('a PM that is still starting is not asked: its first "ready" would pass for the end of the report', async () => {
    expect((['starting', 'working', 'needs-permission', 'needs-input'] as const).map(pmInTurn)).toEqual([true, true, true, true]);
    expect(([undefined, 'idle', 'done', 'crashed'] as const).map(pmInTurn)).toEqual([false, false, false, false]);
    const { w } = await running({ items: ['a'] });
    // the app has just opened, and the user closes the last worker session meanwhile
    let status: SessionStatus = 'starting';
    w.busy.has = () => pmInTurn(status);
    worker(w, 'w1', 'a');
    w.states.set('w1', 'working');
    w.queued = [];
    w.pm.cardClosing('w1', true);
    expect(w.queued).toEqual([]);
    expect(job(w).report).toBe('owed');
    // `card-starts.ts`: what waits goes in first, then the PM side hears of the status
    const to = (next: SessionStatus): void => {
      status = next;
      if (next === 'idle') w.queued!.splice(0).forEach((send) => send());
      w.pm.statusChanged('s-pm', next);
    };
    to('idle');
    expect(job(w).report).toBe('owed');
    w.queued.splice(0).forEach((send) => send());
    expect(asks(w)).toHaveLength(1);
    expect(job(w).report).toBe('asked');
    to('working');
    to('done');
    expect(w.records.get('pm')!.past).toMatchObject([{ report: 'written' }]);
  });

  it('a request that waited until the PM was in another turn is taken back, and made after that turn', async () => {
    const { w, second, over } = await twoJobs('finishItem');
    turn(w, 'done');
    w.queued = [];
    await over();
    expect(w.queued).toHaveLength(1);
    // the user's own words went in first
    turn(w, 'working');
    w.queued.splice(0).forEach((send) => send());
    expect(asks(w)).toEqual([]);
    expect(second()?.report).toBe('owed');
    turn(w, 'done');
    expect(w.queued).toHaveLength(1);
    w.queued.splice(0).forEach((send) => send());
    expect(asks(w)).toHaveLength(1);
    expect(second()?.report).toBe('asked');
  });

  it('a job that was finished and reported in an earlier version leaves the board when the app opens; one with its report to come stays', async () => {
    const { w, relaunch } = await running({ items: ['a'] });
    end(w, 'a', 'cancelled');
    const said = { ...job(w) };
    delete said.report;
    const before = { ...said, id: 'older', text: 'Older', no: undefined };
    w.records.set('pm', { cardId: 'pm', job: said, past: [before] });
    relaunch();
    expect(w.records.get('pm')!.job).toBeUndefined();
    // the ones that were there are left exactly as they were
    expect(w.records.get('pm')!.past).toEqual([before, said]);
    w.records.set('pm', { cardId: 'pm', job: { ...said, report: 'owed' }, past: [] });
    relaunch();
    expect(w.records.get('pm')).toMatchObject({ job: { report: 'owed' }, past: [] });
  });

  it('opening the app loses no past job, however many there are, and writes no file of one', async () => {
    const { w, relaunch } = await running({ items: ['a'] });
    end(w, 'a', 'cancelled');
    // closed after the report, before the PM's next turn: the usual way for it to stand in the file
    const said: Job = { ...job(w), report: 'written' };
    const old = (n: number): Job[] => Array.from({ length: n }, (_, i) => ({ ...said, report: undefined, id: `old-${i}`, no: undefined }));
    for (const n of [20, PAST_JOBS_MAX]) {
      w.records.set('pm', { cardId: 'pm', job: said, past: old(n) });
      w.copies.length = 0;
      relaunch();
      const now = w.records.get('pm')!;
      expect(now.job).toBeUndefined();
      expect(now.past.map((j) => j.id)).toEqual([...old(n).map((j) => j.id), said.id]);
      expect(now.past.at(-1)!.report).toBeUndefined();
      // and the next launch reads all of them back
      expect(pmRecordsOf([JSON.parse(JSON.stringify(now))], () => true)[0].past).toHaveLength(n + 1);
      relaunch();
      expect(w.records.get('pm')!.past).toHaveLength(n + 1);
      expect(w.copies).toEqual([]);
    }
  });

  it('the readable copy is written again when what it says has changed, not for a step of the report', async () => {
    const { w } = await running({ items: ['a', 'b'] });
    end(w, 'a', 'cancelled');
    end(w, 'b', 'cancelled');
    const finished = job(w).id;
    expect(w.copies.filter((id) => id === finished).length).toBeGreaterThan(0);
    w.copies.length = 0;
    turn(w, 'idle', 'working', 'done', 'working', 'done');
    expect(w.records.get('pm')!.past.at(-1)).toMatchObject({ id: finished });
    expect(w.records.get('pm')!.past.at(-1)!.report).toBeUndefined();
    expect(w.copies).toEqual([]);
  });

  it('a quit while it is held, and one during the report itself: it is asked for again', async () => {
    const { w, relaunch, second, over } = await twoJobs('finishItem');
    const back = (): void => {
      w.busy.clear();
      w.told.length = 0;
      relaunch();
      expect(second()?.report).toBe('owed');
      expect(asks(w)).toEqual([]);
      turn(w, 'idle');
      expect(asks(w)).toHaveLength(1);
      expect(second()?.report).toBe('asked');
    };
    await over();
    w.pmRuns = false;
    relaunch();
    w.pmRuns = true;
    back();
    turn(w, 'working');
    // the app goes down in the middle of it
    w.pmRuns = false;
    relaunch();
    w.pmRuns = true;
    back();
    turn(w, 'working', 'done', 'working');
    expect(w.records.get('pm')!.past.map((j) => j.text)).toEqual(['The second']);
  });

  it('two reports that are due at once are two turns, one after the other', async () => {
    const { w, second, over } = await twoJobs('wrapUpJob');
    // a prompt that goes in makes the PM work, before `tell` has returned
    const told = w.told.push.bind(w.told);
    w.told.push = (...t) => (told(...t), turn(w, 'working'), w.told.length);
    end(w, 'a', 'cancelled');
    await over(); // the command of the job that ended last; the other's is still to come
    turn(w, 'done');
    expect(asks(w).length).toBe(1);
    expect([job(w)?.report, second()?.report].filter((r) => r === 'asked')).toHaveLength(1);
  });

  it('what is said to the PM after a finished job: more work is a new job', async () => {
    const { w } = await running({ items: ['a'] });
    const last = end(w, 'a', 'cancelled');
    const ask = last.ok ? (last.value.ask ?? '') : '';
    expect(ask).toContain('More work from the user is a new job (start_job)');
    expect(ask).not.toContain('add_items');
  });

  it('a wrap-up command of a job that was opened again says nothing about the next finish', async () => {
    const runs: ((r: HookResult) => void)[] = [];
    const wanted: (() => boolean)[] = [];
    const wrapUpJob: PmHooks['wrapUpJob'] = (ctx) => (wanted.push(ctx.wanted), new Promise((r) => runs.push(r)));
    const { w } = await running({ items: ['a'], hooks: { wrapUpJob } });
    end(w, 'a', 'cancelled');
    expect(wanted[0]()).toBe(true);
    w.pm.addItems('s-pm', { items: [{ id: 'b', title: 'B' }] });
    expect(wanted[0]()).toBe(false);
    end(w, 'b', 'cancelled');
    expect(runs).toHaveLength(2);
    expect(wanted.map((f) => f())).toEqual([false, true]);
    w.told.length = 0;
    runs[0]({ ok: true });
    await settle();
    expect(w.told).toEqual([]);
    runs[1]({ ok: true });
    await settle();
    expect(w.told).toHaveLength(1);
  });

  it('more items open a finished job again, and it finishes again with a report of its own', async () => {
    const { w } = await running({ items: ['a'] });
    end(w, 'a', 'cancelled');
    expect(w.pm.addItems('s-pm', { items: [{ id: 'x', title: 'Also this' }] }).ok).toBe(true);
    expect(job(w)).toMatchObject({ state: 'running' });
    expect(job(w).report).toBeUndefined();
    expect(end(w, 'x', 'done')).toMatchObject({ value: { finished: true, report: 'now' } });
  });

  it('a job that has left the board still has its closing go on', async () => {
    const { w } = await running({ items: ['a'] });
    worker(w, 'w1', 'a');
    w.answers.set('w1', { closed: false, why: 'unreported' });
    end(w, 'a', 'done');
    await settle();
    nextTurn(w);
    expect((await w.pm.startJob('s-pm', { words: 'Next' })).ok).toBe(true);
    expect(w.records.get('pm')).toMatchObject({ job: { text: 'Next' }, past: [{ text: 'Do it', state: 'finished' }] });
    w.answers.delete('w1');
    w.pm.statusChanged('s-w1', 'done');
    await settle();
    expect(w.records.get('pm')?.past[0].items[0].after?.step).toBe('over');
    expect(w.folders.has('/wt/a')).toBe(false);
  });
});
