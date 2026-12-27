// #559 — the order the user gives the plain sessions.
//
// The rules live here rather than in the rail, so the one question the issue
// delegated — what happens when an arrangement meets a pin — is answered by a
// test and not by whichever handler ran last. `planReorder` is the whole of
// that answer: it re-applies §5.8's pin sort to its own result, so a drag that
// aims across the pinned/unpinned boundary settles against it, and one that
// would change nothing at all comes back as `null`.
import { describe, it, expect } from 'vitest';
import {
  applyManualOrder,
  plainOrderFrom,
  planDrop,
  planReorder,
  sortFirst,
  stepReorder,
  subtreeSpan,
} from './rail-order';
import { NO_PINS, PinSet } from './pinning';

const rows = (...ids: string[]): Array<{ id: string }> => ids.map((id) => ({ id }));
const ids = (list: Array<{ id: string }>): string[] => list.map((r) => r.id);
const pins = (...list: string[]): PinSet => new Set(list);
describe('applyManualOrder', () => {
  it('puts the arranged sessions in the arranged order', () => {
    expect(ids(applyManualOrder(rows('a', 'b', 'c'), ['c', 'a', 'b']))).toEqual(['c', 'a', 'b']);
  });

  it('puts a session opened SINCE the arrangement at the bottom', () => {
    // "the list I arranged, plus the new one underneath" — what every list a
    // human has dragged does, and the only answer that does not move rows the
    // user did not touch
    expect(ids(applyManualOrder(rows('a', 'b', 'new'), ['b', 'a']))).toEqual(['b', 'a', 'new']);
  });

  it('keeps several new sessions in the order they arrived', () => {
    expect(ids(applyManualOrder(rows('n1', 'a', 'n2', 'b'), ['b', 'a']))).toEqual([
      'b',
      'a',
      'n1',
      'n2',
    ]);
  });

  it('skips an id whose session is gone rather than leaving a hole', () => {
    expect(ids(applyManualOrder(rows('a', 'b'), ['b', 'closed', 'a']))).toEqual(['b', 'a']);
  });

  it('hands the SAME array back when there is nothing to do', () => {
    const same = rows('a', 'b');
    expect(applyManualOrder(same, undefined)).toBe(same);
    expect(applyManualOrder(same, [])).toBe(same);
    // an order naming none of these cannot reorder it
    expect(applyManualOrder(same, ['x', 'y'])).toBe(same);
    const one = rows('a');
    expect(applyManualOrder(one, ['a'])).toBe(one);
  });
});

describe('planReorder', () => {
  it('moves a row to the index asked for', () => {
    expect(planReorder(['a', 'b', 'c'], 'c', 0)).toEqual(['c', 'a', 'b']);
    expect(planReorder(['a', 'b', 'c'], 'a', 2)).toEqual(['b', 'c', 'a']);
    expect(planReorder(['a', 'b', 'c'], 'a', 1)).toEqual(['b', 'a', 'c']);
  });

  it('answers null when nothing would change', () => {
    expect(planReorder(['a', 'b', 'c'], 'a', 0)).toBeNull();
    expect(planReorder(['a'], 'a', 0)).toBeNull();
    expect(planReorder(['a', 'b'], 'nobody', 0)).toBeNull();
  });

  it('clamps an index off either end instead of dropping the row', () => {
    expect(planReorder(['a', 'b', 'c'], 'a', 99)).toEqual(['b', 'c', 'a']);
    expect(planReorder(['a', 'b', 'c'], 'c', -5)).toEqual(['c', 'a', 'b']);
  });

  // ── THE DECISION #559 DELEGATED ────────────────────────────────────────
  // §5.8's "a pinned session sorts first in the rail" WINS over an
  // arrangement. Pinned sessions are a leading block; you reorder freely
  // inside each block, and a drag aimed across the boundary stops at it.
  describe('when it meets a pin (§5.8 wins)', () => {
    it('lands an unpinned session at the top of ITS block, not above the pin', () => {
      // Dragged to the very top, `b` gets as far as a pin allows and stops —
      // the gesture still does the most it legally can rather than being
      // thrown away, which is what makes "drag it to the top" mean something
      // in a list that has a pinned session in it.
      expect(planReorder(['p', 'a', 'b'], 'b', 0, pins('p'))).toEqual(['p', 'b', 'a']);
    });

    it('answers null when the pin leaves the row exactly where it was', () => {
      // `a` is ALREADY the top of the unpinned block, so dropping it above the
      // pin is the one gesture with nothing left to do — no write, no
      // announcement, and no insertion line offering it in the first place.
      expect(planReorder(['p', 'a', 'b'], 'a', 0, pins('p'))).toBeNull();
    });

    it('reorders freely WITHIN the unpinned block', () => {
      expect(planReorder(['p', 'a', 'b'], 'b', 1, pins('p'))).toEqual(['p', 'b', 'a']);
    });

    it('reorders freely WITHIN the pinned block', () => {
      expect(planReorder(['p1', 'p2', 'a'], 'p2', 0, pins('p1', 'p2'))).toEqual([
        'p2',
        'p1',
        'a',
      ]);
    });

    it('will not sink a pinned session below an unpinned one', () => {
      expect(planReorder(['p', 'a', 'b'], 'p', 2, pins('p'))).toBeNull();
    });

    it('is unconstrained when every session in the list is pinned', () => {
      expect(planReorder(['p1', 'p2'], 'p2', 0, pins('p1', 'p2'))).toEqual(['p2', 'p1']);
    });
  });
});

describe('stepReorder', () => {
  it('steps one place, either way', () => {
    expect(stepReorder(['a', 'b', 'c'], 'b', -1)).toEqual(['b', 'a', 'c']);
    expect(stepReorder(['a', 'b', 'c'], 'b', 1)).toEqual(['a', 'c', 'b']);
  });

  it('answers null at the ends of the list', () => {
    expect(stepReorder(['a', 'b'], 'a', -1)).toBeNull();
    expect(stepReorder(['a', 'b'], 'b', 1)).toBeNull();
  });

  it('answers null at the pinned boundary', () => {
    // (these asked `canStep`, which was exactly `stepReorder(...) !== null` and
    // lost its last caller in #1168; the rule they pin is the store's step)
    expect(stepReorder(['p', 'a', 'b'], 'a', -1, pins('p'))).toBeNull();
    expect(stepReorder(['p', 'a', 'b'], 'b', -1, pins('p'))).not.toBeNull();
    expect(stepReorder(['p', 'a'], 'p', 1, pins('p'))).toBeNull();
  });
});

describe('plainOrderFrom: the stored order, made usable (fail-open, §4)', () => {
  it('is the ids as they were written', () => {
    expect(plainOrderFrom(['c', 'a', 'b'])).toEqual(['c', 'a', 'b']);
  });

  it('survives a value no version ever wrote', () => {
    for (const raw of [null, undefined, 'nonsense', 7, { g1: ['a', 'b'] }]) expect(plainOrderFrom(raw)).toEqual([]);
    expect(plainOrderFrom(['a', 42, '', null, 'b'])).toEqual(['a', 'b']);
    // a duplicate would give one card two ranks; the first wins
    expect(plainOrderFrom(['a', 'b', 'a'])).toEqual(['a', 'b']);
  });
});

describe('planReorder — #951 nesting is re-applied, like the pin sort', () => {
  const lineage = new Map([['kid', 'author']]);

  it('⚠️ A DRAG THAT WOULD TEAR A CHILD OFF ITS AUTHOR ANSWERS null', () => {
    // Same answer, same reason, as a drag that pinning would undo: `null` means
    // no write, no announcement, and (in the rail) no insertion line offering a
    // drop that would visibly snap back.
    const painted = ['author', 'kid', 'other'];
    expect(planReorder(painted, 'kid', 2, NO_PINS, lineage)).toBeNull();
    expect(planReorder(painted, 'kid', 0, NO_PINS, lineage)).toBeNull();
  });

  it('⭐ DRAGGING THE AUTHOR MOVES ITS SUBTREE — what the gesture means', () => {
    // Dropped BELOW `other`, which in the painted list is index 2.
    expect(planReorder(['author', 'kid', 'other'], 'author', 2, NO_PINS, lineage)).toEqual([
      'other',
      'author',
      'kid',
    ]);
  });

  it('⚠️ AND "MOVE DOWN" STEPS OVER THE SUBTREE, so it is not silently disabled', () => {
    // The row below an author IS its child, so a naive one-step aims at the
    // position the author already occupies — which would grey Move down out on
    // every session that has dispatched one, for no reason a user could see.
    expect(stepReorder(['author', 'kid', 'other'], 'author', 1, NO_PINS, lineage)).toEqual([
      'other',
      'author',
      'kid',
    ]);
  });

  it('...and siblings still reorder among themselves under the same author', () => {
    const two = new Map([
      ['kid1', 'author'],
      ['kid2', 'author'],
    ]);
    expect(stepReorder(['author', 'kid1', 'kid2', 'x'], 'kid1', 1, NO_PINS, two)).toEqual([
      'author',
      'kid2',
      'kid1',
      'x',
    ]);
  });

  it('a lone child cannot step out of its author', () => {
    expect(stepReorder(['author', 'kid', 'other'], 'kid', 1, NO_PINS, lineage)).toBeNull();
    expect(stepReorder(['author', 'kid', 'other'], 'kid', -1, NO_PINS, lineage)).toBeNull();
  });

  it('subtreeSpan is 1 for an ordinary row, so nothing changes without a lineage', () => {
    expect(subtreeSpan(['a', 'b'], 'a', new Map())).toBe(1);
    expect(subtreeSpan(['author', 'kid', 'other'], 'other', lineage)).toBe(1);
    expect(subtreeSpan(['author', 'kid', 'other'], 'author', lineage)).toBe(2);
    expect(subtreeSpan(['a'], 'missing', lineage)).toBe(1);
  });

  it('leaves an unrelated row free to move around a nested pair', () => {
    expect(planReorder(['author', 'kid', 'other'], 'other', 0, NO_PINS, lineage)).toEqual([
      'other',
      'author',
      'kid',
    ]);
  });

  it('is exactly as it was with no lineage — the default changes nothing', () => {
    expect(planReorder(['a', 'b', 'c'], 'c', 0)).toEqual(['c', 'a', 'b']);
    expect(planReorder(['a', 'b', 'c'], 'c', 0, NO_PINS, new Map())).toEqual(['c', 'a', 'b']);
  });
});

describe('a PM session stands first (issue 2144)', () => {
  const pms = new Set(['pm']);
  it('a drag cannot put another session above it, and one below it lands where it was dropped', () => {
    expect(planReorder(['pm', 'a', 'b'], 'b', 0, NO_PINS, undefined, pms)).toEqual(['pm', 'b', 'a']);
    expect(planReorder(['pm', 'a', 'b'], 'a', 0, NO_PINS, undefined, pms)).toBeNull();
    expect(planReorder(['pm', 'a'], 'pm', 1, NO_PINS, undefined, pms)).toBeNull();
  });
  it('a pinned session stays above it', () => {
    expect(ids(sortFirst(rows('a', 'pm', 'pin'), new Set(['pin']), pms))).toEqual(['pin', 'pm', 'a']);
  });
  it('the same array comes back when there is no PM session to lift', () => {
    const list = rows('a', 'b');
    expect(sortFirst(list, NO_PINS, pms)).toBe(sortFirst(list, NO_PINS, new Set()));
  });
});

describe('planDrop: where a row lands, and the line that says so (issue 2188)', () => {
  const lineage = new Map([['kid', 'boss']]);
  const carried = new Set(['kid']);
  it('past a tree at the end of the list: under all of the tree, with nothing below it', () => {
    expect(planDrop(['x', 'boss', 'kid'], 'x', { rowId: 'boss', edge: 'after' }, NO_PINS, lineage, undefined, carried)).toEqual({
      ids: ['boss', 'kid', 'x'],
      line: { rowId: 'boss', edge: 'after' },
    });
  });
  it('on itself, on a row that is not there, or where it stands already: nothing', () => {
    const drop = (rowId: string, edge: 'before' | 'after'): unknown => planDrop(['x', 'boss', 'kid'], 'x', { rowId, edge }, NO_PINS, lineage, undefined, carried);
    expect(drop('x', 'after')).toBeNull();
    expect(drop('gone', 'after')).toBeNull();
    expect(drop('boss', 'before')).toBeNull();
  });
});
