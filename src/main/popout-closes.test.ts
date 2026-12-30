import { describe, expect, it } from 'vitest';
import { PopoutCloses } from './popout-closes';

/** A window that can be asked to close, or taken away. */
function popout(closes: PopoutCloses): { ask(): void; close(): void; destroy(): void } {
  const on: Record<'close' | 'closed', (() => void)[]> = { close: [], closed: [] };
  closes.watch({ on: (e, run) => on[e].push(run) });
  const gone = (): void => on.closed.forEach((r) => r());
  const ask = (): void => on.close.forEach((r) => r());
  return { ask, close: () => (ask(), gone()), destroy: gone };
}

describe('who closed a popped-out window (issue 2316)', () => {
  const make = (): { closes: PopoutCloses; later: (() => void)[]; set: (going: boolean) => void } => {
    let going = false;
    const later: (() => void)[] = [];
    return { closes: new PopoutCloses(() => going, (run) => void later.push(run)), later, set: (g) => void (going = g) };
  };

  it('the user, also when the window was only taken away', () => {
    const { closes } = make();
    for (const how of ['close', 'destroy'] as const) {
      popout(closes)[how]();
      expect(closes.byExit(), how).toBe(false);
    }
  });

  it('an exit, whichever window is asked first, and also when the exit is refused', () => {
    const { closes, later } = make();
    const [before, after] = [popout(closes), popout(closes)];
    closes.exitAsked();
    before.close();
    expect(closes.byExit()).toBe(true);
    closes.exitRefused();
    after.close();
    expect(closes.byExit()).toBe(true);
    // the exit is over, and what it closed is still what it closed, however late that is asked
    later.forEach((run) => run());
    expect(closes.byExit()).toBe(true);
    // the next one is the user's again
    popout(closes).close();
    expect(closes.byExit()).toBe(false);
  });

  it('an exit, also when the window is only gone after the exit was refused and is over (issue 2423)', () => {
    const { closes, later } = make();
    const win = popout(closes);
    closes.exitAsked();
    win.ask();
    closes.exitRefused();
    later.forEach((run) => run());
    win.destroy();
    expect(closes.byExit()).toBe(true);
  });

  it('the main window going, which is no exit that was asked for', () => {
    const { closes, set } = make();
    set(true);
    popout(closes).close();
    expect(closes.byExit()).toBe(true);
  });

  it('an exit that was refused says nothing about a window opened after it, also before that one closes', () => {
    const { closes, later } = make();
    const win = popout(closes);
    closes.exitAsked();
    win.close();
    closes.exitRefused();
    later.forEach((run) => run());
    // (a page that closes its own window can be asked about before main hears of it)
    popout(closes);
    expect(closes.byExit()).toBe(false);
  });

  it('a new main window begins with no exit', () => {
    const { closes } = make();
    closes.exitAsked();
    closes.started();
    popout(closes).close();
    expect(closes.byExit()).toBe(false);
  });
});
