import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { pathKey } from '../../../shared/projects';
import { autoGroupDrop, computeAutoGroups, groupChangeLanded, railOrder } from './groups';

describe('computeAutoGroups (E12-05 emergent repo/folder groups)', () => {
  it('two ungrouped sessions sharing a key auto-group; singletons do not', () => {
    const gs = computeAutoGroups([
      { id: 'a', autoKey: 'c:/repo' },
      { id: 'b', autoKey: 'c:/repo' },
      { id: 'c', autoKey: 'c:/other' },
    ]);
    expect(gs).toEqual([{ key: 'c:/repo', memberIds: ['a', 'b'] }]);
  });

  it('explicit persistent membership overrides (S4): grouped sessions never auto-group', () => {
    const gs = computeAutoGroups([
      { id: 'a', autoKey: 'c:/repo', groupId: 'g1' },
      { id: 'b', autoKey: 'c:/repo' },
    ]);
    expect(gs).toEqual([]); // 'b' is a singleton once 'a' is claimed
  });

  it('auto-groups vanish when emptied to one (recompute-on-render semantics)', () => {
    expect(computeAutoGroups([{ id: 'b', autoKey: 'c:/repo' }])).toEqual([]);
  });

  it('falls back to folder when no autoKey', () => {
    const gs = computeAutoGroups([
      { id: 'a', folder: 'c:/x' },
      { id: 'b', folder: 'c:/x' },
    ]);
    expect(gs.map((g) => g.memberIds)).toEqual([['a', 'b']]);
  });
});

describe('railOrder (E9-01: what Ctrl+1..9 counts against)', () => {
  it('paints groups (with members) first, then auto-groups, then loose', () => {
    const r = railOrder(
      [
        { id: 'loose1', autoKey: 'c:/solo' },
        { id: 'g1a', groupId: 'g1' },
        { id: 'auto1', autoKey: 'c:/repo' },
        { id: 'g2a', groupId: 'g2' },
        { id: 'auto2', autoKey: 'c:/repo' },
        { id: 'g1b', groupId: 'g1' },
      ],
      [{ id: 'g1' }, { id: 'g2' }]
    );
    expect(r.flat.map((s) => s.id)).toEqual(['g1a', 'g1b', 'g2a', 'auto1', 'auto2', 'loose1']);
    expect(r.groups.map((g) => g.members.map((m) => m.id))).toEqual([['g1a', 'g1b'], ['g2a']]);
    expect(r.autoGroups[0].members.map((m) => m.id)).toEqual(['auto1', 'auto2']);
    expect(r.loose.map((s) => s.id)).toEqual(['loose1']);
  });

  it('a session whose groupId names a deleted group falls back to loose', () => {
    const r = railOrder([{ id: 'a', groupId: 'gone' }], [{ id: 'g1' }]);
    expect(r.loose.map((s) => s.id)).toEqual(['a']);
    expect(r.flat.map((s) => s.id)).toEqual(['a']);
  });

  it('empty groups keep their header slot but contribute no sessions', () => {
    const r = railOrder([{ id: 'a' }], [{ id: 'g1' }]);
    expect(r.groups).toEqual([{ id: 'g1', members: [] }]);
    expect(r.flat.map((s) => s.id)).toEqual(['a']);
  });
});

describe('railOrder — §5.8 sorts a pinned session first (E9-09)', () => {
  it('a pinned loose session leads the rail, and Ctrl+1..9 with it', () => {
    // the default shape: no persistent or emergent groups, so the loose list IS
    // the rail and "sorts first" is literal
    const r = railOrder([{ id: 'a' }, { id: 'b' }, { id: 'c' }], [], new Set(['c']));
    expect(r.loose.map((s) => s.id)).toEqual(['c', 'a', 'b']);
    expect(r.flat.map((s) => s.id)).toEqual(['c', 'a', 'b']);
  });

  it('a pinned GROUP member leads its own group, and stays in it', () => {
    // VS Code's semantics: pinning moves a tab to the front of ITS editor
    // group, never out of it. Hoisting would empty the count on the header the
    // user deliberately filed the session under.
    const r = railOrder(
      [
        { id: 'a', groupId: 'g1' },
        { id: 'b', groupId: 'g1' },
        { id: 'c' },
      ],
      [{ id: 'g1' }],
      new Set(['b'])
    );
    expect(r.groups).toEqual([{ id: 'g1', members: [{ id: 'b', groupId: 'g1' }, { id: 'a', groupId: 'g1' }] }]);
    expect(r.flat.map((s) => s.id)).toEqual(['b', 'a', 'c']);
  });

  it('promotes WITHIN an auto-group without moving the auto-group itself', () => {
    // the invariant lib/pinning states and this is where it would be easiest to
    // break: pre-sorting railOrder's INPUT would hoist the whole `c:/two`
    // bucket above `c:/one` — moving unpinned a, b and c relative to each
    // other, which nobody asked for. Membership and bucket order come from the
    // sessions as they arrived; the pin reorders inside one bucket only.
    const r = railOrder(
      [
        { id: 'a', autoKey: 'c:/one' },
        { id: 'b', autoKey: 'c:/one' },
        { id: 'c', autoKey: 'c:/two' },
        { id: 'd', autoKey: 'c:/two' },
      ],
      [],
      new Set(['d'])
    );
    expect(r.autoGroups.map((g) => g.key)).toEqual(['c:/one', 'c:/two']);
    expect(r.autoGroups[1].members.map((s) => s.id)).toEqual(['d', 'c']);
    expect(r.flat.map((s) => s.id)).toEqual(['a', 'b', 'd', 'c']);
  });

  it('does not move a session between buckets, only within one', () => {
    // a pinned GROUP member stays in its group even though that leaves it below
    // the loose sessions in `flat` — the group is a thing the user built, and
    // emptying its header count to hoist one row would cost more than it buys
    const r = railOrder(
      [
        { id: 'loose' },
        { id: 'a', groupId: 'g1' },
        { id: 'b', groupId: 'g1' },
      ],
      [{ id: 'g1' }],
      new Set(['b'])
    );
    expect(r.groups[0].members.map((s) => s.id)).toEqual(['b', 'a']);
    expect(r.loose.map((s) => s.id)).toEqual(['loose']);
  });

  it('no pins means the order nobody asked to change', () => {
    const sessions = [{ id: 'a' }, { id: 'b' }];
    expect(railOrder(sessions, []).flat.map((s) => s.id)).toEqual(['a', 'b']);
    expect(railOrder(sessions, [], new Set(['zz'])).flat.map((s) => s.id)).toEqual(['a', 'b']);
  });
});

describe('railOrder — #559 the order the user arranged by hand', () => {
  const order = (entries: Record<string, string[]>): Map<string, string[]> =>
    new Map(Object.entries(entries));

  it('arranges a persistent group, and leaves the other buckets alone', () => {
    const r = railOrder(
      [
        { id: 'a', groupId: 'g1' },
        { id: 'b', groupId: 'g1' },
        { id: 'c', groupId: 'g1' },
        { id: 'loose1' },
        { id: 'loose2' },
      ],
      [{ id: 'g1' }],
      undefined,
      order({ g1: ['c', 'a', 'b'] })
    );
    expect(r.groups[0].members.map((s) => s.id)).toEqual(['c', 'a', 'b']);
    expect(r.loose.map((s) => s.id)).toEqual(['loose1', 'loose2']);
  });

  it('arranges the loose list, which on a workspace with no groups IS the rail', () => {
    const r = railOrder(
      [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      [],
      undefined,
      order({ ungrouped: ['c', 'b', 'a'] })
    );
    // ...and Ctrl+1..9 counts against it, because `flat` is the same list
    expect(r.flat.map((s) => s.id)).toEqual(['c', 'b', 'a']);
  });

  it('arranges an auto-group under the key the rail paints it with', () => {
    const r = railOrder(
      [
        { id: 'a', autoKey: 'c:/one' },
        { id: 'b', autoKey: 'c:/one' },
      ],
      [],
      undefined,
      order({ 'auto:c:/one': ['b', 'a'] })
    );
    expect(r.autoGroups[0].members.map((s) => s.id)).toEqual(['b', 'a']);
  });

  it('never moves a session between buckets — an arrangement is per group', () => {
    // an order naming a card that is not in this bucket is simply not about it
    const r = railOrder(
      [{ id: 'a', groupId: 'g1' }, { id: 'loose' }],
      [{ id: 'g1' }],
      undefined,
      order({ g1: ['loose', 'a'] })
    );
    expect(r.groups[0].members.map((s) => s.id)).toEqual(['a']);
    expect(r.loose.map((s) => s.id)).toEqual(['loose']);
  });

  it('§5.8 STILL WINS: the pin sort runs after the arrangement', () => {
    // the decision #559 delegated, at the one seam where it is observable —
    // arranged c, a, b, then pinning b promotes it out of the middle
    const r = railOrder(
      [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      [],
      new Set(['b']),
      order({ ungrouped: ['c', 'a', 'b'] })
    );
    expect(r.flat.map((s) => s.id)).toEqual(['b', 'c', 'a']);
  });

  it('publishes the bucket each session renders in, and each bucket’s order', () => {
    // what the rail’s drop handlers read. Derived HERE so the list the user
    // drags in and the list that gets persisted are one list.
    const r = railOrder(
      [
        { id: 'a', groupId: 'g1' },
        { id: 'b', groupId: 'g1' },
        { id: 'x', autoKey: 'c:/one' },
        { id: 'y', autoKey: 'c:/one' },
        { id: 'loose' },
      ],
      [{ id: 'g1' }]
    );
    expect(r.bucketOf.get('a')).toBe('g1');
    expect(r.bucketOf.get('x')).toBe('auto:c:/one');
    expect(r.bucketOf.get('loose')).toBe('ungrouped');
    expect(r.buckets.get('g1')).toEqual(['a', 'b']);
    expect(r.buckets.get('auto:c:/one')).toEqual(['x', 'y']);
    expect(r.buckets.get('ungrouped')).toEqual(['loose']);
  });

  it('lists an EMPTY group as an empty bucket rather than not at all', () => {
    const r = railOrder([], [{ id: 'g1' }]);
    expect(r.buckets.get('g1')).toEqual([]);
  });
});

describe('groupChangeLanded — reading a refusal instead of catching one (issue 326)', () => {
  let warned: string[];
  let restore: () => void;
  beforeEach(() => {
    warned = [];
    const original = console.warn;
    console.warn = (...args: unknown[]) => warned.push(args.map(String).join(' '));
    restore = () => {
      console.warn = original;
    };
  });
  afterEach(() => restore());

  it('a group that came back landed, and says nothing about it', () => {
    expect(// the value is opaque to the helper — only "is there one" matters
    groupChangeLanded('rename', { id: 'g1', name: 'infra' })).toBe(true);
    expect(warned).toEqual([]);
  });

  it('null is a refusal — reported, never silent', () => {
    // the whole trade a result shape makes: "refused" looks exactly like "done"
    // unless somebody reads it. This is the somebody.
    expect(groupChangeLanded('rename', null)).toBe(false);
    expect(warned).toHaveLength(1);
    expect(warned[0]).toContain('rename');
    expect(warned[0]).toContain('refused');
  });

  it('treats undefined as a refusal too — a bridge that answered nothing changed nothing', () => {
    expect(groupChangeLanded('create', undefined)).toBe(false);
    expect(warned).toHaveLength(1);
    expect(warned[0]).toContain('create');
  });

  it('names the operation, so three call sites do not produce one indistinguishable line', () => {
    groupChangeLanded('create', null);
    groupChangeLanded('rename', null);
    groupChangeLanded('recolor', null);
    expect(new Set(warned).size).toBe(3);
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
      [],
      undefined,
      undefined,
      lineage({ reviewer: 'author' })
    );
    expect(r.flat.map((s) => s.id)).toEqual(['author', 'reviewer', 'other']);
    expect(r.buckets.get('ungrouped')).toEqual(['author', 'reviewer', 'other']);
    expect(r.depthOf.get('reviewer')).toBe(1);
    expect(r.depthOf.has('author')).toBe(false);
  });

  it('nests inside an auto-group, which is where a same-folder dispatch actually lands', () => {
    // §5.15 v1 is `same-folder` (#949), so the author and its reviewer share an
    // `autoKey` and emerge as one auto-group. This is the common real shape.
    const r = railOrder(
      [
        { id: 'author', autoKey: 'c:/app' },
        { id: 'reviewer', autoKey: 'c:/app' },
      ],
      [],
      undefined,
      undefined,
      lineage({ reviewer: 'author' })
    );
    expect(r.autoGroups[0].members.map((s) => s.id)).toEqual(['author', 'reviewer']);
    expect(r.depthOf.get('reviewer')).toBe(1);
  });

  it('⚠️ AN AUTHOR IN ANOTHER BUCKET IS NOT A PARENT — no nesting, and NO DEPTH', () => {
    // A connector is only ever drawn from `depthOf`, so a child whose author is
    // in a named group renders top-level rather than as an arrow pointing at a
    // row that is somewhere else entirely.
    const r = railOrder(
      [
        { id: 'author', groupId: 'g1' },
        { id: 'reviewer' },
      ],
      [{ id: 'g1' }],
      undefined,
      undefined,
      lineage({ reviewer: 'author' })
    );
    expect(r.loose.map((s) => s.id)).toEqual(['reviewer']);
    expect(r.depthOf.size).toBe(0);
  });

  it('⚠️ THE AUTHOR BEING CLOSED LEAVES AN ORDINARY TOP-LEVEL ROW (the done-when)', () => {
    const r = railOrder(
      [{ id: 'reviewer' }, { id: 'other' }],
      [],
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
      [],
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
      [],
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
      [],
      undefined,
      new Map([['ungrouped', ['b', 'a']]]),
      lineage({ kidOfA: 'a' })
    );
    expect(r.flat.map((s) => s.id)).toEqual(['b', 'a', 'kidOfA']);
  });

  it('nests a chain, and `bucketOf` still names every row', () => {
    const r = railOrder(
      [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      [],
      undefined,
      undefined,
      lineage({ b: 'a', c: 'b' })
    );
    expect(r.flat.map((s) => s.id)).toEqual(['a', 'b', 'c']);
    expect([r.depthOf.get('b'), r.depthOf.get('c')]).toEqual([1, 2]);
    expect([...r.bucketOf.keys()].sort()).toEqual(['a', 'b', 'c']);
  });

  it('a workspace that has never dispatched is byte-for-byte what it was', () => {
    const sessions = [{ id: 'a' }, { id: 'b' }];
    const before = railOrder(sessions, []);
    const after = railOrder(sessions, [], undefined, undefined, new Map());
    expect(after.flat.map((s) => s.id)).toEqual(before.flat.map((s) => s.id));
    expect(after.depthOf.size).toBe(0);
  });
});

describe('autoGroupDrop (#1603): what a drop on an automatic folder group does', () => {
  const ag = { key: 'C:/p/app', memberIds: ['a', 'b'] };
  it('a member, a not-started card or nothing at all: no change', () => {
    expect(autoGroupDrop({ id: 'a', folder: 'C:/p/app' }, ag)).toBe('none');
    expect(autoGroupDrop({ id: 'x', folder: 'C:/p/other', status: 'not-started' }, ag)).toBe('none');
    expect(autoGroupDrop(undefined, ag)).toBe('none');
  });
  it("same folder but in a group you made: just leave that group (it rejoins by the folder rule)", () => {
    expect(autoGroupDrop({ id: 'c', folder: 'C:/p/app', groupId: 'g1' }, ag)).toBe('ungroup');
    expect(autoGroupDrop({ id: 'c', autoKey: 'C:/p/app', folder: 'C:/p/app/sub', groupId: 'g1' }, ag)).toBe('ungroup');
  });
  it('another folder (grouped or not): the automatic group becomes yours', () => {
    expect(autoGroupDrop({ id: 'c', folder: 'C:/p/other' }, ag)).toBe('promote');
    expect(autoGroupDrop({ id: 'c', folder: 'C:/p/other', groupId: 'g1' }, ag)).toBe('promote');
  });
});

describe('railOrder: a PM session and the sessions it started (issue 2144)', () => {
  const wt = (path: string, primary = false) => ({ path, primary, branch: path.slice(1), head: 'a', detached: false });
  const P = {
    id: 'p',
    commonDir: '/p/.git',
    primaryPath: '/p',
    hiddenWorktrees: [] as string[],
    worktrees: [wt('/p', true), wt('/w1'), wt('/w2')],
  };
  const at = (id: string, folder: string) => ({ id, folder, autoKey: folder, repoKey: pathKey('/p/.git') });
  const by = (o: Record<string, string>) => new Map(Object.entries(o));
  const order = (
    sessions: ReturnType<typeof at>[],
    starters: Record<string, string>,
    pms: string[] = ['pm'],
    pins: string[] = []
  ) => railOrder(sessions, [], new Set(pins), undefined, undefined, [P], by(starters), new Set(pms));
  const flat = (r: ReturnType<typeof order>): string[] => r.flat.map((s) => s.id);

  it('it stands first, its worker sessions right under it, wherever they work', () => {
    const r = order([at('mine', '/p'), at('w1', '/w1'), at('pm', '/p'), at('w2', '/w2')], { w1: 'pm', w2: 'pm' });
    expect(flat(r)).toEqual(['pm', 'w1', 'w2', 'mine']);
    expect(r.projects[0].worktrees.map((w) => [w.path, w.members.map((m) => m.id)])).toEqual([['/p', ['pm', 'w1', 'w2', 'mine']]]);
  });

  it('a worker session is in no bucket, so there is nothing to drag it to', () => {
    const r = order([at('mine', '/p'), at('pm', '/p'), at('w1', '/w1')], { w1: 'pm' });
    const key = r.projects[0].worktrees[0].bucket;
    expect(r.buckets.get(key)).toEqual(['pm', 'mine']);
    expect(r.bucketOf.has('w1')).toBe(false);
    expect(r.underPm.get('w1')).toMatchObject({ pm: 'pm', section: { projectId: 'p', path: '/w1' } });
  });

  it('a worktree somebody else works in too keeps its own section', () => {
    const r = order([at('pm', '/p'), at('w1', '/w1'), at('other', '/w1')], { w1: 'pm' });
    expect(r.projects[0].worktrees.map((w) => [w.path, w.members.map((m) => m.id)])).toEqual([
      ['/p', ['pm', 'w1']],
      ['/w1', ['other']],
      ['/w2', []],
    ]);
    expect(r.underPm.get('w1')).toEqual({ pm: 'pm' });
  });

  it('a hidden worktree keeps its menu too, on the row of the session in it', () => {
    const hidden = { ...P, hiddenWorktrees: [pathKey('/w1'), pathKey('/w2')] };
    const r = railOrder([at('pm', '/p'), at('w1', '/w1')], [], undefined, undefined, undefined, [hidden], by({ w1: 'pm' }), new Set(['pm']));
    expect(r.projects[0].worktrees.map((w) => w.path)).toEqual(['/p']);
    expect(r.underPm.get('w1')?.section?.path).toBe('/w1');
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

  it('when the PM session is closed, or is none, its worker sessions go back where they work', () => {
    const list = [at('mine', '/p'), at('w1', '/w1')];
    for (const r of [order(list, { w1: 'pm' }), order([...list, at('pm', '/p')], { w1: 'pm' }, [])]) {
      expect(r.underPm.size).toBe(0);
      expect(r.projects[0].worktrees.find((w) => w.path === '/w1')!.members.map((m) => m.id)).toEqual(['w1']);
    }
  });

  it('outside a project too', () => {
    const r = railOrder([{ id: 'a' }, { id: 'w' }, { id: 'pm' }], [], undefined, undefined, undefined, [], by({ w: 'pm' }), new Set(['pm']));
    expect(r.flat.map((s) => s.id)).toEqual(['pm', 'w', 'a']);
  });
});
