// The order of a project's worktree sections (issue 1869), as rules.
import { describe, expect, it } from 'vitest';
import {
  dropSection,
  moveSection,
  orderSections,
  shownSectionSpot,
  stepSection,
  WORKTREE_ORDER_MAX,
  worktreeOrderOf,
} from './worktree-order';

interface S {
  path: string;
  placed?: boolean;
}
const s = (path: string, placed = false): S => ({ path, ...(placed ? { placed } : {}) });
const isPlaced = (x: S): boolean => !!x.placed;
const paths = (list: readonly S[]): string[] => list.map((x) => x.path);

// git's order: the main folder, then by name
const MAIN = 'C:/repo';
const ORCH = 'C:/wt/orchestrate';
const TICKETS = 'C:/wt/tickets';
const W1 = 'C:/wt/worker-1';
const git = (): S[] => [s(MAIN), s(TICKETS), s(ORCH)];

describe('orderSections', () => {
  it('a project never reordered is drawn in git’s order, untouched', () => {
    const list = [s(MAIN), s(W1, true), s(TICKETS), s(ORCH)];
    expect(paths(orderSections(list, undefined, isPlaced))).toEqual([MAIN, W1, TICKETS, ORCH]);
    expect(paths(orderSections(list, [], isPlaced))).toEqual([MAIN, W1, TICKETS, ORCH]);
  });

  it('draws the saved order, matching paths however they are spelled', () => {
    const saved = ['c:/wt/orchestrate', 'C:\\wt\\tickets\\', 'c:/repo'];
    expect(paths(orderSections(git(), saved, isPlaced))).toEqual([ORCH, TICKETS, MAIN]);
  });

  it('a worktree the order does not name goes at the end, in git’s order', () => {
    const list = [s(MAIN), s('C:/wt/aaa-new'), s(TICKETS), s(ORCH), s('C:/wt/zzz-new')];
    expect(paths(orderSections(list, ['c:/wt/orchestrate', 'c:/repo'], isPlaced))).toEqual([
      ORCH,
      MAIN,
      'C:/wt/aaa-new',
      TICKETS,
      'C:/wt/zzz-new',
    ]);
  });

  it('a path the order names that is gone is skipped', () => {
    expect(paths(orderSections(git(), ['c:/wt/removed', 'c:/wt/orchestrate'], isPlaced))).toEqual([
      ORCH,
      MAIN,
      TICKETS,
    ]);
  });

  it('a placed section takes no slot and stays after the section it follows in git’s order', () => {
    const list = [s(MAIN), s(ORCH), s(W1, true), s(TICKETS)];
    // the user put tickets first; the worker worktree keeps following orchestrate
    expect(paths(orderSections(list, ['c:/wt/tickets', 'c:/repo', 'c:/wt/orchestrate'], isPlaced))).toEqual([
      TICKETS,
      MAIN,
      ORCH,
      W1,
    ]);
  });

  it('a placed section with nothing movable before it in git’s order stays first', () => {
    const list = [s(W1, true), s(MAIN), s(TICKETS)];
    expect(paths(orderSections(list, ['c:/wt/tickets', 'c:/repo'], isPlaced))).toEqual([W1, TICKETS, MAIN]);
  });

  it('a placed section named in the order (it was the user’s once) still takes no slot', () => {
    const list = [s(MAIN), s(ORCH, true), s(TICKETS)];
    expect(paths(orderSections(list, ['c:/wt/orchestrate', 'c:/wt/tickets', 'c:/repo'], isPlaced))).toEqual([
      TICKETS,
      MAIN,
      ORCH,
    ]);
  });
});

describe('orderSections: workers under their starter (issue 1868)', () => {
  // a section and the folder of the section it sits under
  interface H extends S {
    head?: string;
  }
  const h = (path: string, head?: string): H => ({ path, ...(head ? { placed: true, head } : {}) });
  const headOf = (x: H): string | undefined => x.head;
  const W2 = 'C:/wt/worker-2';
  const W3 = 'C:/wt/worker-3';
  // git's order puts the orchestrator's worktree LAST, below its own workers
  const ZORCH = 'C:/wt/zz-orchestrate';
  const list = (): H[] => [h(MAIN), h(W1, ZORCH), h(W2, ZORCH), h(W3, ZORCH), h(TICKETS), h(ZORCH)];

  it('never reordered: the workers’ sections sit directly under the starter’s, in git’s order', () => {
    expect(paths(orderSections(list(), undefined, isPlaced, headOf))).toEqual([MAIN, TICKETS, ZORCH, W1, W2, W3]);
  });

  it('the starter stays where the user put it, and its workers follow it there', () => {
    expect(paths(orderSections(list(), ['c:/wt/zz-orchestrate', 'c:/repo', 'c:/wt/tickets'], isPlaced, headOf))).toEqual([
      ZORCH,
      W1,
      W2,
      W3,
      MAIN,
      TICKETS,
    ]);
    expect(paths(orderSections(list(), ['c:/repo', 'c:/wt/zz-orchestrate', 'c:/wt/tickets'], isPlaced, headOf))).toEqual([
      MAIN,
      ZORCH,
      W1,
      W2,
      W3,
      TICKETS,
    ]);
  });

  it('moving the starter (a saved order of movable sections only) carries its workers', () => {
    const drawn = orderSections(list(), undefined, isPlaced, headOf);
    const up = stepSection(drawn, isPlaced, ZORCH, 'up')!;
    const saved = moveSection(drawn, isPlaced, ZORCH, up)!;
    expect(saved).toEqual(['c:/repo', 'c:/wt/zz-orchestrate', 'c:/wt/tickets']);
    expect(paths(orderSections(list(), saved, isPlaced, headOf))).toEqual([MAIN, ZORCH, W1, W2, W3, TICKETS]);
  });

  it('the drop line is never drawn between a starter and its workers', () => {
    const drawn = orderSections(list(), ['c:/wt/zz-orchestrate', 'c:/repo', 'c:/wt/tickets'], isPlaced, headOf);
    // "after" the starter is after its last worker, where the drop lands
    expect(shownSectionSpot(drawn, isPlaced, { path: ZORCH, edge: 'after' })).toEqual({ path: W3, edge: 'after' });
    const to = dropSection(drawn, isPlaced, TICKETS, { path: ZORCH, edge: 'after' })!;
    expect(paths(orderSections(list(), moveSection(drawn, isPlaced, TICKETS, to)!, isPlaced, headOf))).toEqual([
      ZORCH,
      W1,
      W2,
      W3,
      TICKETS,
      MAIN,
    ]);
    // a worker's section is no target, and moves by no hand
    expect(dropSection(drawn, isPlaced, MAIN, { path: W2, edge: 'before' })).toBeNull();
    expect(stepSection(drawn, isPlaced, W1, 'down')).toBeNull();
  });

  it('workers come straight under the starter, before a placed section that only follows it in git’s order', () => {
    const odd = 'C:/wt/zz-orchestrate-odd';
    const l = [h(MAIN), h(W1, ZORCH), h(ZORCH), { path: odd, placed: true } as H];
    expect(paths(orderSections(l, undefined, isPlaced, headOf))).toEqual([MAIN, ZORCH, W1, odd]);
  });

  it('a placed section with no head, or a head that is not there, stays as issue 1869 placed it; a head may be under one itself (issue 2183)', () => {
    // no head, and a head that is not there: after the movable section before them in git's order
    const l = [h(MAIN), { path: W1, placed: true } as H, h(W2, 'C:/wt/gone'), h(TICKETS)];
    expect(paths(orderSections(l, ['c:/wt/tickets', 'c:/repo'], isPlaced, headOf))).toEqual([TICKETS, MAIN, W1, W2]);
    // W3's head W2 sits under tickets itself: W3 is under W2
    const chain = [h(MAIN), h(W3, W2), h(TICKETS), h(W1, TICKETS), h(W2, TICKETS)];
    expect(paths(orderSections(chain, ['c:/wt/tickets', 'c:/repo'], isPlaced, headOf))).toEqual([
      TICKETS,
      W1,
      W2,
      W3,
      MAIN,
    ]);
    // a section named as its own head, and two that name each other
    expect(paths(orderSections([h(MAIN), h(W1, W1)], undefined, isPlaced, headOf))).toEqual([MAIN, W1]);
    expect(paths(orderSections([h(MAIN), h(W1, W2), h(W2, W1), h(W3, W1)], undefined, isPlaced, headOf))).toEqual([MAIN, W1, W3, W2]);
  });

  it('a placed section after a worker’s section in git’s order is still drawn (review of issue 1868)', () => {
    const odd = 'C:/wt/odd';
    // the orchestrator in the main folder; a mixed-starters section after its worker
    expect(paths(orderSections([h(MAIN), h(W1, MAIN), { path: odd, placed: true }], undefined, isPlaced, headOf))).toEqual(
      [MAIN, W1, odd]
    );
    // the head is placed itself (its starter is in another project) and comes after its worker
    expect(paths(orderSections([h(MAIN), h(W3, odd), { path: odd, placed: true }], undefined, isPlaced, headOf))).toEqual(
      [MAIN, odd, W3]
    );
  });

  it('every section is drawn exactly once, whatever the mix', () => {
    // a small seeded generator, so a failure repeats
    let seed = 1868;
    const rand = (n: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const names = ['C:/a', 'C:/b', 'C:/c', 'C:/d', 'C:/e', 'C:/f', 'C:/g'];
    for (let run = 0; run < 500; run++) {
      const list: H[] = names.map((p) => {
        const kind = rand(3);
        if (kind === 0) return { path: p };
        if (kind === 1) return { path: p, placed: true };
        return { path: p, placed: true, head: names[rand(names.length)] };
      });
      const saved = rand(2) === 0 ? undefined : names.filter(() => rand(2) === 0).map((p) => p.toLowerCase());
      const out = paths(orderSections(list, saved, isPlaced, headOf));
      expect([...out].sort(), JSON.stringify({ list, saved })).toEqual([...names].sort());
    }
  });

  it('a head only counts for a placed section', () => {
    const l: H[] = [h(MAIN), { path: W1, head: ZORCH }, h(ZORCH)];
    expect(paths(orderSections(l, undefined, isPlaced, headOf))).toEqual([MAIN, W1, ZORCH]);
  });
});

describe('moveSection', () => {
  it('answers the whole order to save, the moved section in its new place', () => {
    expect(moveSection(git(), isPlaced, ORCH, { before: TICKETS })).toEqual([
      'c:/repo',
      'c:/wt/orchestrate',
      'c:/wt/tickets',
    ]);
    expect(moveSection(git(), isPlaced, MAIN, { before: null })).toEqual([
      'c:/wt/tickets',
      'c:/wt/orchestrate',
      'c:/repo',
    ]);
  });

  it('leaves placed sections out of the saved order', () => {
    const drawn = [s(MAIN), s(TICKETS), s(W1, true), s(ORCH)];
    expect(moveSection(drawn, isPlaced, ORCH, { before: MAIN })).toEqual([
      'c:/wt/orchestrate',
      'c:/repo',
      'c:/wt/tickets',
    ]);
  });

  it('keeps the saved place of a worktree not drawn now (hidden, folder missing), and drops a placed one', () => {
    const hidden = 'c:/wt/hidden';
    const saved = ['c:/wt/orchestrate', hidden, 'c:/wt/tickets', 'c:/repo', 'c:/wt/worker-1'];
    const drawn = [s(ORCH), s(TICKETS), s(MAIN), s(W1, true)];
    expect(moveSection(drawn, isPlaced, MAIN, { before: ORCH }, saved)).toEqual([
      'c:/repo',
      'c:/wt/orchestrate',
      hidden,
      'c:/wt/tickets',
    ]);
    // a hidden one last in the order stays last
    expect(moveSection([s(MAIN), s(ORCH)], isPlaced, ORCH, { before: MAIN }, ['c:/repo', 'c:/wt/orchestrate', hidden])).toEqual([
      'c:/wt/orchestrate',
      'c:/repo',
      hidden,
    ]);
  });

  it('refuses a move that changes nothing, names a placed section, or one that is not there', () => {
    expect(moveSection(git(), isPlaced, TICKETS, { before: ORCH })).toBeNull();
    expect(moveSection(git(), isPlaced, ORCH, { before: null })).toBeNull();
    expect(moveSection(git(), isPlaced, ORCH, { before: ORCH })).toBeNull();
    expect(moveSection([...git(), s(W1, true)], isPlaced, W1, { before: MAIN })).toBeNull();
    expect(moveSection([...git(), s(W1, true)], isPlaced, MAIN, { before: W1 })).toBeNull();
    expect(moveSection(git(), isPlaced, 'C:/elsewhere', { before: MAIN })).toBeNull();
  });
});

describe('stepSection (Move worktree up / down)', () => {
  it('steps one place, and not past either end', () => {
    expect(stepSection(git(), isPlaced, ORCH, 'up')).toEqual({ before: 'c:/wt/tickets' });
    expect(stepSection(git(), isPlaced, MAIN, 'down')).toEqual({ before: 'c:/wt/orchestrate' });
    expect(stepSection(git(), isPlaced, TICKETS, 'down')).toEqual({ before: null });
    expect(stepSection(git(), isPlaced, MAIN, 'up')).toBeNull();
    expect(stepSection(git(), isPlaced, ORCH, 'down')).toBeNull();
  });

  it('steps over a placed section, and a placed one has no step', () => {
    const drawn = [s(MAIN), s(TICKETS), s(W1, true), s(ORCH)];
    expect(stepSection(drawn, isPlaced, ORCH, 'up')).toEqual({ before: 'c:/wt/tickets' });
    expect(stepSection(drawn, isPlaced, W1, 'up')).toBeNull();
    const next = moveSection(drawn, isPlaced, ORCH, stepSection(drawn, isPlaced, ORCH, 'up')!);
    expect(next).toEqual(['c:/repo', 'c:/wt/orchestrate', 'c:/wt/tickets']);
  });
});

describe('dropSection', () => {
  it('upper half lands before, lower half after', () => {
    expect(dropSection(git(), isPlaced, ORCH, { path: TICKETS, edge: 'before' })).toEqual({ before: 'c:/wt/tickets' });
    expect(dropSection(git(), isPlaced, MAIN, { path: ORCH, edge: 'after' })).toEqual({ before: null });
    expect(dropSection(git(), isPlaced, ORCH, { path: MAIN, edge: 'after' })).toEqual({ before: 'c:/wt/tickets' });
  });

  it('is null where the drop would change nothing', () => {
    expect(dropSection(git(), isPlaced, TICKETS, { path: TICKETS, edge: 'before' })).toBeNull();
    expect(dropSection(git(), isPlaced, TICKETS, { path: MAIN, edge: 'after' })).toBeNull();
    expect(dropSection(git(), isPlaced, TICKETS, { path: ORCH, edge: 'before' })).toBeNull();
  });

  it('is null on a placed section, for a placed one, and for a section from elsewhere', () => {
    const drawn = [...git(), s(W1, true)];
    expect(dropSection(drawn, isPlaced, MAIN, { path: W1, edge: 'after' })).toBeNull();
    expect(dropSection(drawn, isPlaced, W1, { path: MAIN, edge: 'before' })).toBeNull();
    expect(dropSection(drawn, isPlaced, 'D:/other-project/wt', { path: MAIN, edge: 'before' })).toBeNull();
  });
});

describe('shownSectionSpot (where the drop line is drawn)', () => {
  it('"after" a section with placed sections following it is drawn after the last of them, where it lands', () => {
    const drawn = [s(MAIN), s(TICKETS), s(W1, true), s(ORCH)];
    expect(shownSectionSpot(drawn, isPlaced, { path: TICKETS, edge: 'after' })).toEqual({ path: W1, edge: 'after' });
    expect(shownSectionSpot(drawn, isPlaced, { path: TICKETS, edge: 'before' })).toEqual({ path: TICKETS, edge: 'before' });
    expect(shownSectionSpot(drawn, isPlaced, { path: MAIN, edge: 'after' })).toEqual({ path: MAIN, edge: 'after' });
    // and the landing agrees: dropped after tickets, main lands after the worker section
    const to = dropSection(drawn, isPlaced, MAIN, { path: TICKETS, edge: 'after' })!;
    const saved = moveSection(drawn, isPlaced, MAIN, to)!;
    expect(paths(orderSections([s(MAIN), s(TICKETS), s(W1, true), s(ORCH)], saved, isPlaced))).toEqual([
      TICKETS,
      W1,
      MAIN,
      ORCH,
    ]);
  });
});

describe('worktreeOrderOf (repair off disk and off the channel)', () => {
  it('keeps path strings in pathKey form, once each', () => {
    expect(worktreeOrderOf(['C:\\Repo\\', 'c:/repo', 'D:/wt', 7, '', null])).toEqual(['c:/repo', 'd:/wt']);
  });

  it('nothing usable reads as never reordered', () => {
    expect(worktreeOrderOf(undefined)).toBeUndefined();
    expect(worktreeOrderOf('C:/repo')).toBeUndefined();
    expect(worktreeOrderOf([])).toBeUndefined();
    expect(worktreeOrderOf([1, {}])).toBeUndefined();
  });

  it('is capped', () => {
    const many = Array.from({ length: WORKTREE_ORDER_MAX + 10 }, (_, i) => `C:/wt/${i}`);
    expect(worktreeOrderOf(many)).toHaveLength(WORKTREE_ORDER_MAX);
  });
});
