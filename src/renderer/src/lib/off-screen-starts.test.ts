// The sessions of the projects that are not on screen, after a relaunch (issue 2252).
import { describe, expect, it } from 'vitest';
import { createOffScreenStarts } from './off-screen-starts';
import { createStartQueue, type StartQueue } from './start-queue';

function setup(batch = 1) {
  const timers: (() => void)[] = [];
  const queue: StartQueue = createStartQueue({ batch, setTimer: (fn) => timers.push(fn), clearTimer: () => undefined });
  const ran: string[] = [];
  const view = (...ids: string[]) =>
    new Map(ids.map((id) => [id, () => { ran.push(id); return Promise.resolve(); }] as const));
  const starts = createOffScreenStarts(queue);
  /** every slot comes free, as often as it takes */
  const drain = async (): Promise<void> => {
    for (let i = 0; i < 20; i++) {
      await Promise.resolve();
      for (const t of timers.splice(0)) t();
    }
  };
  return { queue, ran, view, starts, drain };
}

describe('starting sessions with no card on screen', () => {
  it('takes a place in the line of the cards on screen, and starts each once', async () => {
    const { queue, ran, view, starts, drain } = setup();
    queue.hold(['shown']);
    queue.request('shown', () => Promise.resolve(ran.push('shown')));
    starts.restored(['a', 'b', 'behind']);
    const all = new Set(['a', 'b', 'behind']);
    starts.update(view('a', 'b'), all);
    expect(ran).toEqual(['shown']);
    starts.update(view('a', 'b'), all);
    await drain();
    expect(ran).toEqual(['shown', 'a', 'b']);
    // one that ended since is not started again
    starts.update(view('a', 'b'), all);
    await drain();
    expect(ran).toEqual(['shown', 'a', 'b']);
  });

  it('starts the tab behind once it is the one in view', async () => {
    const { ran, view, starts, drain } = setup();
    starts.restored(['a', 'behind']);
    starts.update(view('a'), new Set(['a', 'behind']));
    starts.update(view('behind'), new Set(['behind']));
    await drain();
    expect(ran).toEqual(['a', 'behind']);
  });

  it('gives up the place of a card that comes on screen, which then asks for itself', async () => {
    const { queue, ran, view, starts, drain } = setup();
    starts.restored(['a', 'b']);
    starts.update(view('a', 'b'), new Set(['a', 'b']));
    expect(queue.isWaiting('b')).toBe(true);
    starts.update(new Map(), new Set());
    expect([queue.isWaiting('b'), queue.isHeld('b')]).toEqual([false, true]);
    queue.request('b', () => Promise.resolve(ran.push('b by its card')));
    await drain();
    expect(ran).toEqual(['a', 'b by its card']);
  });

  it('takes over a card that left the screen before its turn', async () => {
    const { queue, ran, view, starts, drain } = setup();
    queue.hold(['x', 'a']);
    queue.request('x', () => Promise.resolve(ran.push('x')));
    const leave = queue.request('a', () => Promise.resolve(ran.push('a by its card')));
    starts.update(view('a'), new Set(['a'])); // still in line for itself
    leave();
    starts.update(view('a'), new Set(['a']));
    await drain();
    expect(ran).toEqual(['x', 'a']);
  });

  it('asks after main has, for a session of a running job, and not in its place', async () => {
    const { queue, ran, view, starts, drain } = setup();
    starts.restored(['x', 'pm']);
    queue.request('x', () => Promise.resolve(ran.push('x')));
    queue.request('pm', () => Promise.resolve(ran.push('pm for main')));
    starts.update(view('pm'), new Set(['pm']));
    await drain();
    starts.update(view('pm'), new Set(['pm']));
    await drain();
    expect(ran).toEqual(['x', 'pm for main', 'pm']);
  });

  it('starts nothing that still waits once the grid is gone', async () => {
    const { ran, view, starts, drain } = setup();
    starts.restored(['a', 'b']);
    starts.update(view('a', 'b'), new Set(['a', 'b']));
    starts.stop();
    await drain();
    expect(ran).toEqual(['a']);
  });
});
