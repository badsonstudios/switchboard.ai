// A minimized session stays minimized (issue 2200): when each event is decided,
// what a plan holds, and the one line the log gets. `ladder.test.ts` has the
// walk over the feed; the order in which the real app hears of things is
// `e2e/stay-minimized.spec.ts`.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FocusPolicy } from './focus-policy';
import type { RevealEvent, RevealPlan } from './ladder';
import { REVEAL_SETTLE_MS, RevealWatch } from './reveal-watch';

let id = 0;
const ev = (sessionId: string, kind: RevealEvent['kind'], over: Partial<RevealEvent> = {}): RevealEvent => ({
  id: ++id,
  sessionId,
  kind,
  ...over,
});

/** A workspace where card `x` runs live session `live-x`, and everything is put away. */
function world() {
  const w = {
    onScreen: new Set<string>(),
    background: new Set<string>(),
    started: new Set<string>(),
    unopened: new Set<string>(),
    minimized: new Set<string>(['a', 'b', 'worker', 'pm']),
    pm: undefined as { cardId: string; shows: boolean } | undefined,
    typing: false,
    policy: 'smart' as FocusPolicy,
    policies: {} as Record<string, FocusPolicy>,
    plans: [] as RevealPlan[],
    lines: [] as string[],
  };
  const watch = new RevealWatch({
    cardIdFor: (live) => live.replace(/^live-/, ''),
    onScreen: (c) => w.onScreen.has(c),
    inBackground: (c) => w.background.has(c),
    startedByAnother: (c) => w.started.has(c),
    pmOf: (c) => (c === 'worker' ? w.pm : undefined),
    typing: () => w.typing,
    policyFor: (c, asker) => w.policies[asker ?? c] ?? w.policies[c] ?? w.policy,
    unopened: (c) => w.unopened.has(c),
    minimized: (c) => w.minimized.has(c),
    carryOut: (p) => w.plans.push(p),
    log: (l) => w.lines.push(l),
  });
  watch.update([]); // the first list is only noted
  const placed = (): string[] => w.plans.flatMap((p) => p.cardIds);
  const focused = (): string[] => w.plans.flatMap((p) => p.focusIds);
  return { w, watch, placed, focused };
}
const settle = (): void => void vi.advanceTimersByTime(REVEAL_SETTLE_MS);

beforeEach(() => vi.useFakeTimers({ now: new Date('2026-12-24T12:00:00Z') }));
afterEach(() => vi.useRealTimers());

describe('a finished turn', () => {
  it('with nothing in the background comes back by the setting, a moment later, once', () => {
    const { w, watch, placed, focused } = world();
    const done = ev('live-a', 'done');
    watch.update([done]);
    vi.advanceTimersByTime(REVEAL_SETTLE_MS - 1);
    expect(w.plans).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(placed()).toEqual(['a']);
    expect(focused()).toEqual([]);
    // the same list again, and time going by, do nothing more
    watch.update([done]);
    vi.advanceTimersByTime(60_000);
    expect(w.plans).toHaveLength(1);
    expect(w.lines).toEqual(['[reveal] session-a (live-a) done policy=smart/reveal background=no: brought back']);
  });

  it('with something in the background never comes back, not when that ends either', () => {
    const { w, watch, placed } = world();
    w.background.add('a');
    const done = ev('live-a', 'done');
    watch.update([done]);
    settle();
    w.background.clear();
    watch.update([done]);
    settle();
    expect(w.plans).toEqual([]);
    expect(w.lines).toEqual([
      '[reveal] session-a (live-a) done policy=smart background=yes: left minimized, something still runs in the background',
    ]);
    // the turn that follows the job files a new row, and that one is news
    watch.update([ev('live-a', 'done')]);
    settle();
    expect(placed()).toEqual(['a']);
  });

  it('the race: done first, the background list a moment after it', () => {
    const { w, watch } = world();
    watch.update([ev('live-a', 'done')]);
    vi.advanceTimersByTime(REVEAL_SETTLE_MS / 2);
    w.background.add('a');
    vi.advanceTimersByTime(60_000);
    expect(w.plans).toEqual([]);
    expect(w.lines).toHaveLength(1);
    expect(w.lines[0]).toContain('background=yes: left minimized');
  });

  it('that is gone before it was decided brings nothing back: the session went on, or somebody looked', () => {
    const { w, watch } = world();
    watch.update([ev('live-a', 'done')]);
    vi.advanceTimersByTime(100);
    watch.update([]);
    vi.advanceTimersByTime(60_000);
    expect(w.plans).toEqual([]);
    expect(w.lines).toEqual([
      '[reveal] session-a (live-a) done policy=smart background=no: left minimized, the session went on',
    ]);
  });

  it('a second one waits its own time', () => {
    const { watch, placed } = world();
    const first = ev('live-a', 'done');
    const second = ev('live-b', 'done');
    watch.update([first]);
    vi.advanceTimersByTime(300);
    watch.update([first, second]);
    vi.advanceTimersByTime(REVEAL_SETTLE_MS - 300);
    expect(placed()).toEqual(['a']);
    vi.advanceTimersByTime(300);
    expect(placed()).toEqual(['a', 'b']);
  });

  it('with a wakeup still to come does not come back; one whose time has passed counts for nothing', () => {
    const { w, watch, placed } = world();
    watch.update([ev('live-a', 'done', { wakeAt: Date.now() + 60_000 })]);
    settle();
    expect(w.plans).toEqual([]);
    expect(w.lines[0]).toContain('background=yes');
    watch.update([ev('live-a', 'done', { wakeAt: Date.now() - 1 })]);
    settle();
    expect(placed()).toEqual(['a']);
  });

  it.each(['smart', 'focus'] as const)('of a session another one started moves nothing under %s, on screen or not', (policy) => {
    const { w, watch } = world();
    w.policy = policy;
    w.started.add('worker');
    watch.update([ev('live-worker', 'done')]);
    settle();
    expect(w.lines).toEqual([
      `[reveal] session-worker (live-worker) done policy=${policy} background=no: left minimized, another session started it and hears of it`,
    ]);
    w.minimized.delete('worker');
    w.onScreen.add('worker');
    watch.update([ev('live-worker', 'done')]);
    settle();
    expect(w.plans).toEqual([]);
    expect(w.lines).toHaveLength(1); // it is not put away: nothing was decided against
  });

  it.each([
    ['urgent', 'mark'],
    ['none', 'ignore'],
  ] as const)('stays by the setting %s, and the line names it', (policy, answer) => {
    const { w, watch } = world();
    w.policy = policy;
    watch.update([ev('live-a', 'done')]);
    settle();
    expect(w.plans).toEqual([]);
    expect(w.lines).toEqual([
      `[reveal] session-a (live-a) done policy=${policy}/${answer} background=no: left minimized, the setting leaves it`,
    ]);
  });
});

describe('a question or an approval', () => {
  it('of an ordinary session brings it back at once, whatever it has in the background', () => {
    const { w, watch, placed } = world();
    w.background.add('a');
    watch.update([ev('live-a', 'needs-permission')]);
    expect(placed()).toEqual(['a']);
    expect(w.lines).toEqual([
      '[reveal] session-a (live-a) needs-permission policy=smart/reveal background=yes: brought back',
    ]);
  });

  it('of a worker brings the PM session that shows it, and not the worker', () => {
    const { w, watch, placed, focused } = world();
    w.started.add('worker');
    w.unopened.add('worker'); // most are never opened: it is not the worker's view that comes
    w.pm = { cardId: 'pm', shows: true };
    watch.update([ev('live-worker', 'needs-permission')]);
    expect(placed()).toEqual(['pm']);
    expect(focused()).toEqual([]);
    expect(w.plans[0].askers.get('pm')).toBe('worker');
    expect(w.lines).toEqual([
      '[reveal] session-worker (live-worker) needs-permission policy=smart/reveal background=no: left minimized, the PM session session-pm shows it and was brought back',
    ]);
  });

  it('waits a moment for the request to reach the PM session, then goes there', () => {
    const { w, watch, placed } = world();
    w.pm = { cardId: 'pm', shows: false };
    watch.update([ev('live-worker', 'needs-permission')]);
    expect(w.plans).toEqual([]);
    w.pm = { cardId: 'pm', shows: true };
    settle();
    expect(placed()).toEqual(['pm']);
  });

  it('that the PM session cannot show brings the worker itself, as before', () => {
    const { w, watch, placed } = world();
    w.started.add('worker');
    w.pm = { cardId: 'pm', shows: false };
    watch.update([ev('live-worker', 'needs-input')]);
    settle();
    expect(placed()).toEqual(['worker']);
    // and with no PM session at all there is nothing to wait for
    w.pm = undefined;
    watch.update([ev('live-worker', 'needs-input')]);
    expect(placed()).toEqual(['worker', 'worker']);
  });

  it('moves nothing when the PM session is on screen, and says so', () => {
    const { w, watch, placed, focused } = world();
    w.pm = { cardId: 'pm', shows: true };
    w.onScreen.add('pm');
    w.typing = true;
    watch.update([ev('live-worker', 'needs-permission')]);
    expect(placed()).toEqual([]);
    expect(focused()).toEqual([]);
    expect(w.lines[0]).toContain('left minimized, the PM session session-pm shows it and is on screen');
  });

  it.each(['smart', 'focus'] as const)('never takes the keyboard from a text field under %s', (policy) => {
    const { w, watch, placed, focused } = world();
    w.policy = policy;
    w.pm = { cardId: 'pm', shows: true };
    w.typing = true;
    watch.update([ev('live-worker', 'needs-permission')]); // the PM session is put away
    expect(placed()).toEqual(['pm']);
    w.onScreen.add('pm');
    watch.update([ev('live-worker', 'needs-permission')]); // it is on screen
    w.onScreen.add('worker');
    watch.update([ev('live-worker', 'needs-permission')]); // the worker is
    expect(placed()).toEqual(['pm']);
    expect(focused()).toEqual([]);
    // with the keyboard nowhere, the setting decides
    w.typing = false;
    w.onScreen.delete('worker');
    watch.update([ev('live-worker', 'needs-permission')]);
    expect(focused()).toEqual(['pm']);
  });

  it('of a worker that is on screen brings nothing else forward: it can be seen there', () => {
    const { w, watch, placed } = world();
    w.pm = { cardId: 'pm', shows: true };
    w.minimized.delete('worker');
    w.onScreen.add('worker');
    w.typing = true;
    watch.update([ev('live-worker', 'needs-permission')]);
    expect(placed()).toEqual([]);
    expect(w.lines).toEqual([]);
  });

  it.each(['urgent', 'none'] as const)('goes by the setting: %s on the worker brings nothing forward', (policy) => {
    const { w, watch } = world();
    w.pm = { cardId: 'pm', shows: true };
    w.policies.worker = policy;
    watch.update([ev('live-worker', 'needs-permission')]);
    expect(w.plans).toEqual([]);
    expect(w.lines[0]).toContain(`policy=${policy}/`);
    expect(w.lines[0]).toContain('left minimized');
  });
});

describe('the watch', () => {
  it('only notes the first list: a launch brings back nothing that was waiting', () => {
    const { w } = world();
    const watch = new RevealWatch({
      cardIdFor: (s) => s,
      onScreen: () => false,
      inBackground: () => false,
      startedByAnother: () => false,
      pmOf: () => undefined,
      typing: () => false,
      policyFor: () => 'smart',
      unopened: () => false,
      minimized: () => true,
      carryOut: (p) => w.plans.push(p),
      log: (l) => w.lines.push(l),
    });
    const waiting = [ev('a', 'needs-permission'), ev('b', 'done')];
    watch.update(waiting);
    settle();
    watch.update(waiting);
    settle();
    expect(w.plans).toEqual([]);
    expect(w.lines).toEqual([]);
  });

  it('decides nothing after the window went', () => {
    const { w, watch } = world();
    watch.update([ev('live-a', 'done')]);
    watch.dispose();
    vi.advanceTimersByTime(60_000);
    expect(w.plans).toEqual([]);
  });

  it('a session nobody has opened is left, and the line says why', () => {
    const { w, watch } = world();
    w.unopened.add('a');
    watch.update([ev('live-a', 'needs-input')]);
    expect(w.plans).toEqual([]);
    expect(w.lines[0]).toContain('left minimized, it was never opened');
  });
});
