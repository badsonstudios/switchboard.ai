import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  asFigures,
  asShown,
  asUserStep,
  FolderLine,
  gitBudget,
  gitDeadline,
  GitGate,
  gitLane,
  type GitLane,
  type Leave,
} from './git-gate';

/** A gate, and what went through it: `go('read')` answers a git that runs until it is ended. */
function gate(atOnce = 6, figures = 4) {
  const g = new GitGate(atOnce, figures);
  const alive = { read: 0, figures: 0, step: 0, shown: 0 };
  const go = (as: GitLane): { started: () => boolean; end: Leave } => {
    let leave: Leave | null = null;
    g.enter(as, (l) => {
      alive[as]++;
      leave = l;
    });
    return {
      started: () => leave !== null,
      end: () => {
        alive[as]--;
        leave?.();
      },
    };
  };
  return { go, alive, reads: () => alive.shown + alive.read + alive.figures };
}

describe('GitGate (issue 2376)', () => {
  it('runs no more reads at once than there are places, and each one that ends lets the next in', () => {
    const { go, reads } = gate(6, 4);
    const all = Array.from({ length: 20 }, () => go('read'));
    expect(reads()).toBe(6);
    for (let i = 0; i < 14; i++) {
      all[i].end();
      expect(reads()).toBe(6);
    }
    expect(all.every((r) => r.started())).toBe(true);
  });

  it('starts a read in the same tick when there is a place', () => {
    expect(gate().go('read').started()).toBe(true);
  });

  it('a step the user asked for never waits, and takes no place', () => {
    const { go, alive } = gate(1, 1);
    go('read');
    const waiting = go('read');
    expect(go('step').started()).toBe(true);
    expect(go('step').started()).toBe(true);
    expect(alive.step).toBe(2);
    expect(waiting.started()).toBe(false);
  });

  it('the figures leave places free for the other reads, which go first', () => {
    const { go, alive } = gate(6, 4);
    const figures = Array.from({ length: 10 }, () => go('figures'));
    expect(alive.figures).toBe(4);
    expect(go('read').started()).toBe(true);
    expect(go('read').started()).toBe(true);
    const late = go('read');
    expect(late.started()).toBe(false);
    figures[0].end();
    // six figures stood in line before it
    expect(late.started()).toBe(true);
    expect(alive.figures).toBe(3);
  });

  it('what the user is looking at is the first in line, and takes a place like the others', () => {
    const { go, reads } = gate(2, 1);
    const running = [go('read'), go('read')];
    const read = go('read');
    const figures = go('figures');
    const shown = go('shown');
    expect(shown.started()).toBe(false);
    running[0].end();
    expect([shown.started(), read.started(), figures.started()]).toEqual([true, false, false]);
    expect(reads()).toBe(2);
    shown.end();
    expect([read.started(), figures.started()]).toEqual([true, false]);
  });

  it('one that is taken out of the line is not started, and the others keep their turn', () => {
    const g = new GitGate(1, 1);
    const started: string[] = [];
    let leave: Leave | undefined;
    const enter = (name: string): (() => void) =>
      g.enter('read', (l) => {
        started.push(name);
        leave = l;
      });
    const first = enter('a');
    const second = enter('b');
    enter('c');
    second();
    // it runs already: nothing to take out
    first();
    leave!();
    expect(started).toEqual(['a', 'c']);
  });

  it('a place given back twice is given back once', () => {
    const { go, reads } = gate(1, 1);
    const first = go('read');
    go('read');
    go('read');
    first.end();
    expect(reads()).toBe(1);
    first.end();
    // `alive` counts the second call too; the gate must not have let the third in
    expect(reads()).toBe(0);
  });
});

describe('FolderLine (issue 2376)', () => {
  it('lets two in per folder, and the next one only when one of them is gone', () => {
    const line = new FolderLine(2);
    const gone: Leave[] = [];
    const enter = (folder: string): void => line.enter(folder, (g) => void gone.push(g));
    for (let i = 0; i < 4; i++) enter('a');
    expect(gone).toHaveLength(2);
    enter('b');
    expect(gone).toHaveLength(3);
    gone[0]();
    gone[0]();
    expect(gone).toHaveLength(4);
    gone[1]();
    expect(gone).toHaveLength(5);
  });
});

describe('the lane of a git', () => {
  it('a read for the screen inside a step stays part of the step', async () => {
    expect(await asShown(async () => gitLane())).toBe('shown');
    expect(await asUserStep(() => asShown(async () => gitLane()))).toBe('step');
  });

  it('goes along with everything that is awaited, and does not leak out', async () => {
    expect(gitLane()).toBe('read');
    const seen: string[] = [];
    await Promise.all([
      asUserStep(async () => {
        await Promise.resolve();
        seen.push(gitLane());
      }),
      asFigures(async () => {
        await new Promise((r) => setTimeout(r, 1));
        seen.push(gitLane());
      }),
    ]);
    expect(seen.sort()).toEqual(['figures', 'step']);
    expect(gitLane()).toBe('read');
  });
});

describe('gitBudget', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('runs down, and never to 0, which would mean no limit', () => {
    const left = gitBudget(1_000);
    vi.advanceTimersByTime(400);
    expect(left()).toBe(600);
    expect(left.over()).toBe(false);
    vi.advanceTimersByTime(600);
    expect(left.over()).toBe(true);
    expect(left()).toBe(1);
  });

  it('stands still while a git waits for a place', () => {
    const left = gitBudget(1_000);
    const goOn = left.pause();
    vi.advanceTimersByTime(60_000);
    expect(left()).toBe(1_000);
    goOn();
    goOn();
    vi.advanceTimersByTime(300);
    expect(left()).toBe(700);
  });

  it('a deadline runs on while a git waits for a place', () => {
    const left = gitDeadline(1_000);
    const goOn = left.pause();
    vi.advanceTimersByTime(700);
    goOn();
    expect(left()).toBe(300);
    vi.advanceTimersByTime(300);
    expect(left.over()).toBe(true);
    expect(left()).toBe(1);
  });

  it('counts the time two of them wait together once', () => {
    const left = gitBudget(1_000);
    const a = left.pause();
    vi.advanceTimersByTime(100);
    const b = left.pause();
    vi.advanceTimersByTime(100);
    a();
    vi.advanceTimersByTime(100);
    expect(left()).toBe(1_000);
    b();
    vi.advanceTimersByTime(100);
    expect(left()).toBe(900);
  });
});
