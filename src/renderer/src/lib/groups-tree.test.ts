// `railOrder` draws a tree (issue 2183): a session under the one that started
// it, a review under the worker session it reviews. Who is under whom is
// `session-tree.test.ts`'s; this is where each row then stands.
import { describe, it, expect } from 'vitest';
import { railOrder, type AutoGroupable } from './groups';
import { planReorder, stepReorder } from './rail-order';
import { pathKey } from '../../../shared/projects';

const wt = (path: string, primary = false) => ({ path, primary, branch: path.slice(1), head: 'a', detached: false });
const P = {
  id: 'p',
  commonDir: '/p/.git',
  hiddenWorktrees: [] as string[],
  worktrees: [wt('/p', true), wt('/w1'), wt('/w2'), wt('/w3')],
};
const at = (id: string, folder: string): AutoGroupable => ({ id, folder, autoKey: folder, repoKey: pathKey('/p/.git') });
const by = (o: Record<string, string>): Map<string, string> => new Map(Object.entries(o));

interface Given {
  starters?: Record<string, string>;
  reviews?: Record<string, string>;
  pms?: string[];
  pins?: string[];
  groups?: string[];
  manual?: Record<string, string[]>;
  lineage?: Record<string, string>;
  projects?: Array<Parameters<typeof railOrder>[5] extends readonly (infer X)[] | undefined ? X : never>;
}
const order = (sessions: AutoGroupable[], g: Given = {}) =>
  railOrder(
    sessions,
    (g.groups ?? []).map((id) => ({ id })),
    new Set(g.pins ?? []),
    new Map(Object.entries(g.manual ?? {})),
    by(g.lineage ?? {}),
    g.projects ?? [P],
    by(g.starters ?? {}),
    new Set(g.pms ?? []),
    by(g.reviews ?? {})
  );
type Order = ReturnType<typeof order>;
/** the rows as they are painted, each with its depth in front: "0 pm", "1 w1" */
const drawn = (r: Order): string[] => r.flat.map((s) => `${r.depthOf.get(s.id) ?? 0} ${s.id}`);
const boxes = (r: Order): Array<[string, string[]]> =>
  r.projects[0].worktrees.map((w) => [w.path, w.members.map((m) => m.id)]);

describe('under a PM session', () => {
  // the run the owner saw: six workers and their reviews, all started by the PM session
  const workers = ['1', '2', '3', '4', '5', '6'];
  const trees = { ...P, worktrees: [wt('/p', true), ...workers.map((n) => wt(`/t${n}`))] };
  const run = [
    at('pm', '/p'),
    ...workers.map((n) => at(`w${n}`, `/t${n}`)),
    ...['2', '1', '5', '4', '3'].map((n) => at(`r${n}`, `/t${n}`)),
  ];
  const all = Object.fromEntries(run.filter((s) => s.id !== 'pm').map((s) => [s.id, 'pm']));
  const reviews = { r1: 'w1', r2: 'w2', r3: 'w3', r4: 'w4', r5: 'w5' };

  it('each review is one step in under its worker session, and the PM session has six direct rows', () => {
    const r = order(run, { starters: all, reviews, pms: ['pm'], projects: [trees] });
    expect(drawn(r)).toEqual(['0 pm', '1 w1', '2 r1', '1 w2', '2 r2', '1 w3', '2 r3', '1 w4', '2 r4', '1 w5', '2 r5', '1 w6']);
    expect(r.childrenOf.get('pm')!.map((s) => s.id)).toEqual(['w1', 'w2', 'w3', 'w4', 'w5', 'w6']);
    expect(r.childrenOf.get('w1')!.map((s) => s.id)).toEqual(['r1']);
    // one box: every worktree of theirs is reached from a row
    expect(boxes(r).map(([p]) => p)).toEqual(['/p']);
    expect(r.underPm.get('r1')).toMatchObject({ pm: 'pm', section: { path: '/t1' } });
  });

  it('what a worker session started is under it, in any worktree and at any depth', () => {
    const list = [at('pm', '/p'), at('w1', '/w1'), at('deep', '/w3'), at('own', '/w1'), at('kid', '/w2')];
    const r = order(list, { starters: { w1: 'pm', own: 'w1', kid: 'w1', deep: 'kid' }, pms: ['pm'] });
    expect(drawn(r)).toEqual(['0 pm', '1 w1', '2 own', '2 kid', '3 deep']);
    expect(boxes(r)).toEqual([['/p', ['pm', 'w1', 'own', 'kid', 'deep']]]);
    expect(r.underPm.get('deep')).toMatchObject({ pm: 'pm', section: { path: '/w3' } });
    expect(r.bucketOf.has('deep')).toBe(false);
  });

  it('a worker session that is closed leaves its review with the PM session, last', () => {
    const list = run.filter((s) => s.id !== 'w1');
    const r = order(list, { starters: all, reviews, pms: ['pm'], projects: [trees] });
    expect(r.childrenOf.get('pm')!.map((s) => s.id)).toEqual(['w2', 'w3', 'w4', 'w5', 'w6', 'r1']);
    expect(r.flat).toHaveLength(list.length);
  });

  it('a pinned one is first among its own siblings and stays in the tree', () => {
    const r = order(run, { starters: all, reviews, pms: ['pm'], projects: [trees], pins: ['w3', 'r3'] });
    expect(drawn(r).slice(0, 4)).toEqual(['0 pm', '1 w3', '2 r3', '1 w1']);
  });
});

describe('under a plain session', () => {
  it('in the same worktree it is a row under its starter; in another, its box is under the starter’s', () => {
    const list = [at('boss', '/p'), at('mine', '/p'), at('w', '/w1'), at('here', '/p'), at('rev', '/w1')];
    const r = order(list, { starters: { w: 'boss', here: 'boss', rev: 'w' } });
    expect(boxes(r)).toEqual([
      ['/p', ['boss', 'here', 'mine']],
      ['/w1', ['w', 'rev']],
      ['/w2', []],
      ['/w3', []],
    ]);
    expect(r.parentOf.get('here')).toBe('boss');
    expect(r.parentOf.get('rev')).toBe('w');
    // `w` is not a row under `boss`: its box is
    expect(r.parentOf.has('w')).toBe(false);
    expect(r.projects[0].worktrees[1]).toMatchObject({ under: '/p', underDepth: 1 });
  });

  it('boxes go as deep as the sessions in them, and move up when the one between is closed', () => {
    const list = [at('boss', '/p'), at('a', '/w1'), at('b', '/w3'), at('c', '/w2')];
    const starters = { a: 'boss', b: 'a', c: 'b' };
    const r = order(list, { starters });
    expect(r.projects[0].worktrees.map((w) => [w.path, w.under, w.underDepth])).toEqual([
      ['/p', undefined, undefined],
      ['/w1', '/p', 1],
      ['/w3', '/w1', 2],
      ['/w2', '/w3', 3],
    ]);
    const without = order(list.filter((s) => s.id !== 'a'), { starters });
    expect(without.projects[0].worktrees.map((w) => [w.path, w.under])).toEqual([
      ['/p', undefined],
      ['/w3', '/p'],
      ['/w2', '/w3'],
      // empty now, and the user's again
      ['/w1', undefined],
    ]);
  });

  it('a session with no project and no group of its own goes with its starter, whatever its folder', () => {
    const list: AutoGroupable[] = [
      { id: 'boss', folder: '/a' },
      { id: 'other', folder: '/c' },
      { id: 'w', folder: '/b' },
      { id: 'w2', folder: '/b' },
      { id: 'deep', folder: '/d' },
    ];
    const starters = { w: 'boss', w2: 'boss', deep: 'w' };
    const r = order(list, { starters });
    expect(drawn(r)).toEqual(['0 boss', '1 w', '2 deep', '1 w2', '0 other']);
    // ...also into the group the starter is in, or its worktree's box
    expect(drawn(order([{ ...list[0], groupId: 'g' }, ...list.slice(1)], { starters, groups: ['g'] }))).toEqual([
      '0 boss',
      '1 w',
      '2 deep',
      '1 w2',
      '0 other',
    ]);
    const inBox = order([at('boss', '/p'), ...list.slice(1)], { starters });
    expect(boxes(inBox)[0]).toEqual(['/p', ['boss', 'w', 'deep', 'w2']]);
  });

  it('two in one folder are still an automatic group, and a third from elsewhere goes with its starter there', () => {
    const list: AutoGroupable[] = [
      { id: 'boss', folder: '/a' },
      { id: 'w', folder: '/a' },
      { id: 'far', folder: '/b' },
    ];
    const r = order(list, { starters: { w: 'boss', far: 'w' } });
    expect(r.autoGroups.map((g) => [g.key, g.members.map((m) => m.id)])).toEqual([['/a', ['boss', 'w', 'far']]]);
    expect(r.loose).toEqual([]);
    expect(r.depthOf.get('far')).toBe(2);
  });

  it('the group the user put it in wins over its starter', () => {
    const r = order([{ id: 'boss' }, { id: 'w', groupId: 'g' }], { starters: { w: 'boss' }, groups: ['g'] });
    expect(r.groups[0].members.map((m) => m.id)).toEqual(['w']);
    expect(r.depthOf.size).toBe(0);
  });

  it('a pinned starter brings its sessions along; a pinned one of them stands at the top instead', () => {
    const list = [{ id: 'x' }, { id: 'boss' }, { id: 'w' }, { id: 'v' }];
    const starters = { w: 'boss', v: 'boss' };
    expect(drawn(order(list, { starters, pins: ['boss'] }))).toEqual(['0 boss', '1 w', '1 v', '0 x']);
    expect(drawn(order(list, { starters, pins: ['w'] }))).toEqual(['0 w', '0 x', '0 boss', '1 v']);
    expect(drawn(order(list, { starters, pins: ['boss', 'w'] }))).toEqual(['0 boss', '1 w', '1 v', '0 x']);
  });

  it('it lives beside a session that was dispatched (#951)', () => {
    const r = order([{ id: 'a' }, { id: 'sent' }, { id: 'w' }, { id: 'b' }], { starters: { w: 'a' }, lineage: { sent: 'a' } });
    expect(drawn(r)).toEqual(['0 a', '1 sent', '1 w', '0 b']);
    expect([...r.nesting.carried]).toEqual(['w']);
  });
});

describe('nobody is lost', () => {
  it('a circle and a starter nobody knows: each at the top level of its place', () => {
    const list = [at('a', '/p'), at('b', '/p'), at('lost', '/w1'), { id: 'x' }, { id: 'y' }];
    const r = order(list, { starters: { a: 'b', b: 'a', lost: 'gone', x: 'y', y: 'x' }, pms: ['nobody'] });
    expect(drawn(r).sort()).toEqual(['0 a', '0 b', '0 lost', '0 x', '0 y']);
  });

  it('any web of links whatever: every session once, under a row that is above it', () => {
    let seed = 7;
    const rand = (n: number): number => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let round = 0; round < 300; round++) {
      const ids = Array.from({ length: 1 + rand(12) }, (_, i) => `s${i}`);
      const any = (): string => (rand(8) === 0 ? 'closed' : ids[rand(ids.length)]);
      const some = (p: number): Record<string, string> =>
        Object.fromEntries([...ids, 'closed'].filter(() => rand(10) < p).map((id) => [id, any()]));
      const list = ids.map((id): AutoGroupable => {
        const folder = ['/p', '/w1', '/w2', '/elsewhere', '/other'][rand(5)];
        const place = rand(3);
        return place === 0 ? at(id, folder) : { id, folder, ...(place === 1 ? { groupId: 'g' } : {}) };
      });
      const r = order(list, {
        starters: some(6),
        reviews: some(2),
        lineage: some(2),
        pms: ids.filter(() => rand(6) === 0),
        pins: ids.filter(() => rand(5) === 0),
        groups: ['g'],
      });
      const flat = r.flat.map((s) => s.id);
      expect([...flat].sort()).toEqual([...ids].sort());
      for (const [id, up] of r.parentOf) {
        expect(flat.indexOf(up)).toBeLessThan(flat.indexOf(id));
        expect(r.depthOf.get(id)).toBe((r.depthOf.get(up) ?? 0) + 1);
      }
      expect([...r.childrenOf.values()].flat()).toHaveLength(r.parentOf.size);
    }
  });

  it('fifty sessions, ten deep, are ordered in a blink', () => {
    const list = Array.from({ length: 50 }, (_, i) => at(`s${i}`, ['/p', '/w1', '/w2', '/w3'][i % 4]));
    const starters = Object.fromEntries(list.slice(1).map((s, i) => [s.id, i % 10 === 9 ? 's0' : `s${i}`]));
    const t0 = performance.now();
    for (let i = 0; i < 100; i++) order(list, { starters, pms: ['s0'] });
    // the list is ordered on every status change; 5 ms each is far over what it takes
    expect((performance.now() - t0) / 100).toBeLessThan(5);
  });
});

describe('moving a row in the tree', () => {
  const list = [{ id: 'boss' }, { id: 'w' }, { id: 'rev' }, { id: 'v' }, { id: 'x' }];
  const r = order(list, { starters: { w: 'boss', rev: 'w', v: 'boss' } });
  const ids = r.buckets.get('ungrouped')!;
  const step = (id: string, d: -1 | 1): string[] | null =>
    stepReorder(ids, id, d, new Set(), r.nesting.links, new Set(), r.nesting.carried);

  it('one step moves it past its sibling, with all that is under both', () => {
    expect(ids).toEqual(['boss', 'w', 'rev', 'v', 'x']);
    expect(step('v', -1)).toEqual(['boss', 'v', 'w', 'rev', 'x']);
    expect(step('w', 1)).toEqual(['boss', 'v', 'w', 'rev', 'x']);
    expect(step('x', -1)).toEqual(['x', 'boss', 'w', 'rev', 'v']);
  });

  it('it cannot leave its starter, by the keyboard or by a drag', () => {
    expect(step('w', -1)).toBeNull();
    expect(step('v', 1)).toBeNull();
    expect(step('rev', -1)).toBeNull();
    for (let to = 0; to < ids.length; to++) {
      expect(planReorder(ids, 'rev', to, new Set(), r.nesting.links, new Set(), r.nesting.carried)).toBeNull();
    }
  });

  it('the third of three moves up one place, not to the front', () => {
    const three = order([{ id: 'boss' }, { id: 'a' }, { id: 'b' }, { id: 'c' }], { starters: { a: 'boss', b: 'boss', c: 'boss' } });
    const now = three.buckets.get('ungrouped')!;
    expect(stepReorder(now, 'c', -1, new Set(), three.nesting.links, new Set(), three.nesting.carried)).toEqual([
      'boss',
      'a',
      'c',
      'b',
    ]);
  });

  it('the order the user made is kept, inside the tree', () => {
    const again = order(list, { starters: { w: 'boss', rev: 'w', v: 'boss' }, manual: { ungrouped: ['x', 'boss', 'v', 'w', 'rev'] } });
    expect(drawn(again)).toEqual(['0 x', '0 boss', '1 v', '1 w', '2 rev']);
  });
});
