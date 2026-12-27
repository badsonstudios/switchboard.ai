import { describe, it, expect } from 'vitest';
import { pathKey } from '../../../shared/projects';
import { railOrder } from './list-order';

const ids = (list: ReadonlyArray<{ id: string }>): string[] => list.map((s) => s.id);

describe('railOrder: the plain sessions are one list (issue 2257)', () => {
  it('two in one folder are two plain sessions, and no box is made of them', () => {
    const r = railOrder([
      { id: 'a', autoKey: 'c:/repo' },
      { id: 'x', autoKey: 'c:/other' },
      { id: 'b', autoKey: 'c:/repo' },
    ]);
    expect(ids(r.plain)).toEqual(['a', 'x', 'b']);
    expect(ids(r.flat)).toEqual(['a', 'x', 'b']);
  });

  it('the group a session was once in changes nothing', () => {
    const old = [{ id: 'a' }, { id: 'b', groupId: 'g1' }, { id: 'c' }];
    expect(ids(railOrder(old).flat)).toEqual(['a', 'b', 'c']);
  });
});

describe('railOrder — §5.8 sorts a pinned session first (E9-09)', () => {
  it('a pinned session leads the list, and Ctrl+1..9 with it', () => {
    const r = railOrder([{ id: 'a' }, { id: 'b' }, { id: 'c' }], new Set(['c']));
    expect(ids(r.plain)).toEqual(['c', 'a', 'b']);
    expect(ids(r.flat)).toEqual(['c', 'a', 'b']);
  });

  it('no pins means the order nobody asked to change', () => {
    const sessions = [{ id: 'a' }, { id: 'b' }];
    expect(ids(railOrder(sessions).flat)).toEqual(['a', 'b']);
    expect(ids(railOrder(sessions, new Set(['zz'])).flat)).toEqual(['a', 'b']);
  });
});

describe('railOrder — #559 the order the user arranged by hand', () => {
  it('arranges the plain sessions, and Ctrl+1..9 counts against it', () => {
    const r = railOrder([{ id: 'a' }, { id: 'b' }, { id: 'c' }], undefined, ['c', 'b', 'a']);
    expect(ids(r.flat)).toEqual(['c', 'b', 'a']);
    // what the drop handlers read, and what is stored: one list
    expect(r.plainIds).toEqual(['c', 'b', 'a']);
  });

  it('§5.8 STILL WINS: the pin sort runs after the arrangement', () => {
    // the decision #559 delegated, at the one seam where it is observable —
    // arranged c, a, b, then pinning b promotes it out of the middle
    const r = railOrder([{ id: 'a' }, { id: 'b' }, { id: 'c' }], new Set(['b']), ['c', 'a', 'b']);
    expect(ids(r.flat)).toEqual(['b', 'c', 'a']);
  });

  it('one opened since stands last', () => {
    expect(ids(railOrder([{ id: 'new' }, { id: 'a' }, { id: 'b' }], undefined, ['b', 'a']).flat)).toEqual(['b', 'a', 'new']);
  });
});

describe('railOrder — #951 dispatch nesting (§5.15 "↳ Review of X")', () => {
  const lineage = (entries: Record<string, string>): Map<string, string> =>
    new Map(Object.entries(entries));

  it('⭐ NESTS A DISPATCHED SESSION UNDER ITS AUTHOR, and `flat` is what Ctrl+1..9 counts', () => {
    // The done-when asks for this assertion by name — on `railOrder`, not by
    // inspecting the rendered rail — because a nesting pass BESIDE the derivation
    // is how the rail and the keyboard end up disagreeing about what is third.
    const r = railOrder(
      [{ id: 'author' }, { id: 'other' }, { id: 'reviewer' }],
      undefined,
      undefined,
      lineage({ reviewer: 'author' })
    );
    expect(r.flat.map((s) => s.id)).toEqual(['author', 'reviewer', 'other']);
    expect(r.plainIds).toEqual(['author', 'reviewer', 'other']);
    expect(r.depthOf.get('reviewer')).toBe(1);
    expect(r.depthOf.has('author')).toBe(false);
  });

  it('⚠️ THE AUTHOR BEING CLOSED LEAVES AN ORDINARY TOP-LEVEL ROW (the done-when)', () => {
    const r = railOrder(
      [{ id: 'reviewer' }, { id: 'other' }],
      undefined,
      undefined,
      lineage({ reviewer: 'author-that-is-gone' })
    );
    expect(r.flat.map((s) => s.id)).toEqual(['reviewer', 'other']);
    expect(r.depthOf.size).toBe(0);
  });

  it('⚠️ §5.8 STILL WINS: nesting never pulls a child across the pinned boundary', () => {
    // The pin is a POSITION guarantee, so a pinned reviewer stays in the sticky
    // block even though its author is below it — and reports no depth, because
    // an indented row with its parent underneath is an arrow pointing the wrong way.
    const r = railOrder(
      [{ id: 'author' }, { id: 'reviewer' }, { id: 'other' }],
      new Set(['reviewer']),
      undefined,
      lineage({ reviewer: 'author' })
    );
    expect(r.flat.map((s) => s.id)).toEqual(['reviewer', 'author', 'other']);
    expect(r.depthOf.size).toBe(0);
  });

  it('...and a pinned AUTHOR keeps its pinned child nested inside the pinned block', () => {
    const r = railOrder(
      [{ id: 'other' }, { id: 'author' }, { id: 'reviewer' }],
      new Set(['author', 'reviewer']),
      undefined,
      lineage({ reviewer: 'author' })
    );
    expect(r.flat.map((s) => s.id)).toEqual(['author', 'reviewer', 'other']);
    expect(r.depthOf.get('reviewer')).toBe(1);
  });

  it('layers after the manual order: the user arranges the authors, children ride along', () => {
    const r = railOrder(
      [{ id: 'a' }, { id: 'b' }, { id: 'kidOfA' }],
      undefined,
      ['b', 'a'],
      lineage({ kidOfA: 'a' })
    );
    expect(r.flat.map((s) => s.id)).toEqual(['b', 'a', 'kidOfA']);
  });

  it('nests a chain, and every row can be put in an order', () => {
    const r = railOrder(
      [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      undefined,
      undefined,
      lineage({ b: 'a', c: 'b' })
    );
    expect(r.flat.map((s) => s.id)).toEqual(['a', 'b', 'c']);
    expect([r.depthOf.get('b'), r.depthOf.get('c')]).toEqual([1, 2]);
    expect(r.plainIds).toEqual(['a', 'b', 'c']);
  });

  it('a workspace that has never dispatched is byte-for-byte what it was', () => {
    const sessions = [{ id: 'a' }, { id: 'b' }];
    const before = railOrder(sessions);
    const after = railOrder(sessions, undefined, undefined, new Map());
    expect(after.flat.map((s) => s.id)).toEqual(before.flat.map((s) => s.id));
    expect(after.depthOf.size).toBe(0);
  });
});

describe('railOrder: a PM session and the sessions it started (issue 2144)', () => {
  const P = { id: 'p', commonDir: '/p/.git' };
  const at = (id: string, folder: string) => ({ id, folder, autoKey: folder, repoKey: pathKey('/p/.git') });
  const by = (o: Record<string, string>) => new Map(Object.entries(o));
  const order = (
    sessions: ReturnType<typeof at>[],
    starters: Record<string, string>,
    pms: string[] = ['pm'],
    pins: string[] = []
  ) => railOrder(sessions, new Set(pins), undefined, undefined, [P], by(starters), new Set(pms));
  const flat = (r: ReturnType<typeof order>): string[] => r.flat.map((s) => s.id);

  it('it stands first, its worker sessions right under it, wherever they work', () => {
    const r = order([at('mine', '/p'), at('w1', '/w1'), at('pm', '/p'), at('w2', '/w2')], { w1: 'pm', w2: 'pm' });
    expect(flat(r)).toEqual(['pm', 'w1', 'w2', 'mine']);
    expect(r.plain.map((s) => s.id)).toEqual(['pm', 'w1', 'w2', 'mine']);
  });

  it('a worker session has no place of its own in the order, so there is nothing to drag', () => {
    const r = order([at('mine', '/p'), at('pm', '/p'), at('w1', '/w1')], { w1: 'pm' });
    expect(r.plainIds).toEqual(['pm', 'mine']);
    expect(r.underPm.get('w1')).toEqual({ pm: 'pm' });
  });

  it('nobody is lost: every session is in the list once', () => {
    const all = [at('mine', '/p'), at('w1', '/w1'), at('pm', '/p'), at('w2', '/w1'), at('pm2', '/w2'), at('w3', '/w2')];
    const r = order(all, { w1: 'pm', w2: 'pm', w3: 'pm2', pm2: 'pm' }, ['pm', 'pm2']);
    expect([...flat(r)].sort()).toEqual(all.map((s) => s.id).sort());
    // a PM session is never under another one
    expect(r.underPm.has('pm2')).toBe(false);
    expect(r.underPm.get('w3')?.pm).toBe('pm2');
  });

  it('a pin still wins, and a pinned PM session takes its worker sessions with it', () => {
    const list = [at('mine', '/p'), at('pin', '/p'), at('pm', '/p'), at('w1', '/w1')];
    expect(flat(order(list, { w1: 'pm' }, ['pm'], ['pin']))).toEqual(['pin', 'pm', 'w1', 'mine']);
    expect(flat(order(list, { w1: 'pm' }, ['pm'], ['pm']))).toEqual(['pm', 'w1', 'mine', 'pin']);
  });

  it('when the PM session is closed, or is none, its worker sessions are plain ones', () => {
    const list = [at('mine', '/p'), at('w1', '/w1')];
    for (const r of [order(list, { w1: 'pm' }), order([...list, at('pm', '/p')], { w1: 'pm' }, [])]) {
      expect(r.underPm.size).toBe(0);
      expect(r.plain.map((s) => s.id)).toContain('w1');
    }
  });

  it('outside a project too', () => {
    const r = railOrder([{ id: 'a' }, { id: 'w' }, { id: 'pm' }], undefined, undefined, undefined, [], by({ w: 'pm' }), new Set(['pm']));
    expect(r.flat.map((s) => s.id)).toEqual(['pm', 'w', 'a']);
  });
});
