// `railOrder` and the worktree sections' order (issue 1869): the user's order
// over git's, sections the app places taking no slot, and the keyboard's count
// (flat) following what is drawn.
import { describe, it, expect } from 'vitest';
import { isPlacedSection, railOrder, type ProjectForOrder } from './groups';
import { NO_PINS } from './pinning';
import { NO_ORDER } from './rail-order';
import { NO_LINEAGE } from './dispatch-lineage';
import { pathKey } from '../../../shared/projects';

const REPO = 'C:/Projects/Switchboard.ai';
const COMMON = `${REPO}/.git`;
const ORCH = 'C:/Projects/wt/orchestrate';
const TICKETS = 'C:/Projects/wt/tickets';
const W1 = 'C:/Projects/wt/worker-1';

const project = (over: Partial<ProjectForOrder> = {}): ProjectForOrder => ({
  id: 'p1',
  commonDir: COMMON,
  hiddenWorktrees: [],
  worktrees: [
    { path: REPO, primary: true, branch: 'main', head: 'a', detached: false },
    { path: ORCH, primary: false, branch: 'orchestrate', head: 'b', detached: false },
    { path: TICKETS, primary: false, branch: 'tickets', head: 'c', detached: false },
    { path: W1, primary: false, branch: 'worker-1', head: 'd', detached: false },
  ],
  ...over,
});

const inRepo = (id: string, folder: string) => ({
  id,
  folder,
  repoKey: pathKey(COMMON),
  autoKey: folder.toLowerCase(),
});

const order = (
  sessions: Parameters<typeof railOrder>[0],
  p: ProjectForOrder,
  starters: ReadonlyMap<string, string> = new Map()
) => railOrder(sessions, [], NO_PINS, NO_ORDER, NO_LINEAGE, [p], starters);

const drawn = (r: ReturnType<typeof order>): string[] => r.projects[0].worktrees.map((w) => w.path);

describe('railOrder: the worktree sections’ order', () => {
  const sessions = [inRepo('main', REPO), inRepo('orch', ORCH), inRepo('tix', TICKETS), inRepo('w1', W1)];

  it('with no saved order, git’s order exactly as before', () => {
    expect(drawn(order(sessions, project()))).toEqual([REPO, ORCH, TICKETS, W1]);
  });

  it('draws the saved order, and Ctrl+1..9 (flat) counts in it', () => {
    const r = order(sessions, project({ worktreeOrder: [pathKey(TICKETS), pathKey(ORCH)] }));
    // the main folder and the worker one are not in the order: last, in git's order
    expect(drawn(r)).toEqual([TICKETS, ORCH, REPO, W1]);
    expect(r.flat.map((s) => s.id)).toEqual(['tix', 'orch', 'main', 'w1']);
  });

  it('a worktree holding only an open starter’s workers is placed, and takes no slot', () => {
    const starters = new Map([['w1', 'orch']]);
    const r = order(sessions, project({ worktreeOrder: [pathKey(W1), pathKey(TICKETS), pathKey(ORCH), pathKey(REPO)] }), starters);
    const w1 = r.projects[0].worktrees.find((w) => w.path === W1);
    expect(w1?.placed).toBe(true);
    // its slot in the saved order is ignored; it sits under its starter's
    // section (issue 1868), and Ctrl+1..9 counts it there
    expect(w1?.under).toBe(ORCH);
    expect(drawn(r)).toEqual([TICKETS, ORCH, W1, REPO]);
    expect(r.flat.map((s) => s.id)).toEqual(['tix', 'orch', 'w1', 'main']);
  });

  it('a worker worktree whose starter is gone is the user’s again', () => {
    const starters = new Map([['w1', 'gone-card']]);
    const r = order(sessions, project({ worktreeOrder: [pathKey(TICKETS), pathKey(ORCH), pathKey(REPO)] }), starters);
    expect(r.projects[0].worktrees.find((w) => w.path === W1)?.placed).toBeUndefined();
    expect(drawn(r)).toEqual([TICKETS, ORCH, REPO, W1]);
  });

  it('the "could not tell which worktree" section stays last', () => {
    const r = order(
      [...sessions, { id: 'lost', folder: 'C:/somewhere/else', repoKey: pathKey(COMMON) }],
      project({ worktreeOrder: [pathKey(TICKETS)] })
    );
    expect(drawn(r)).toEqual([TICKETS, REPO, ORCH, W1, '']);
  });
});

describe('railOrder: workers’ sections under their starter’s (issue 1868)', () => {
  const W2 = 'C:/Projects/wt/worker-2';
  const W3 = 'C:/Projects/wt/worker-3';
  // git's order puts the orchestrator's worktree LAST, as in the run Dan watched
  const BOSS = 'C:/Projects/wt/zz-top-level';
  const big = (over: Partial<ProjectForOrder> = {}): ProjectForOrder =>
    project({
      worktrees: [
        { path: REPO, primary: true, branch: 'main', head: 'a', detached: false },
        { path: W1, primary: false, branch: 'worker-1', head: 'd', detached: false },
        { path: W2, primary: false, branch: 'worker-2', head: 'e', detached: false },
        { path: W3, primary: false, branch: 'worker-3', head: 'f', detached: false },
        { path: TICKETS, primary: false, branch: 'tickets', head: 'c', detached: false },
        { path: BOSS, primary: false, branch: 'top-level', head: 'g', detached: false },
      ],
      ...over,
    });
  const sessions = [
    inRepo('main', REPO),
    inRepo('w1', W1),
    inRepo('w2', W2),
    inRepo('w3', W3),
    inRepo('tix', TICKETS),
    inRepo('boss', BOSS),
  ];
  const three = new Map([
    ['w1', 'boss'],
    ['w2', 'boss'],
    ['w3', 'boss'],
  ]);
  const under = (r: ReturnType<typeof order>): Array<string | undefined> => r.projects[0].worktrees.map((w) => w.under);

  it('no started sessions: exactly git’s order, nothing under anything', () => {
    const r = order(sessions, big());
    expect(drawn(r)).toEqual([REPO, W1, W2, W3, TICKETS, BOSS]);
    expect(under(r).every((u) => u === undefined)).toBe(true);
  });

  it('an orchestrator’s three workers sit directly under its section, never reordered', () => {
    const r = order(sessions, big(), three);
    expect(drawn(r)).toEqual([REPO, TICKETS, BOSS, W1, W2, W3]);
    expect(under(r)).toEqual([undefined, undefined, undefined, BOSS, BOSS, BOSS]);
    expect(r.flat.map((s) => s.id)).toEqual(['main', 'tix', 'boss', 'w1', 'w2', 'w3']);
  });

  it('wherever the user put the orchestrator, its workers follow', () => {
    const r = order(sessions, big({ worktreeOrder: [pathKey(BOSS), pathKey(REPO), pathKey(TICKETS)] }), three);
    expect(drawn(r)).toEqual([BOSS, W1, W2, W3, REPO, TICKETS]);
  });

  it('closing the orchestrator makes its workers’ sections ordinary: they join the end of the order', () => {
    const r = order(
      sessions.filter((s) => s.id !== 'boss'),
      big({ worktreeOrder: [pathKey(BOSS), pathKey(REPO), pathKey(TICKETS)] }),
      three
    );
    // the orchestrator's worktree, empty now, keeps its saved slot
    expect(drawn(r)).toEqual([BOSS, REPO, TICKETS, W1, W2, W3]);
    expect(under(r).every((u) => u === undefined)).toBe(true);
    expect(r.projects[0].worktrees.some((w) => w.placed)).toBe(false);
  });

  it('a worker’s own workers are flattened under the top starter: one level', () => {
    const starters = new Map([
      ['w1', 'boss'],
      ['w2', 'w1'],
      ['w3', 'w2'],
    ]);
    const r = order(sessions, big(), starters);
    expect(drawn(r)).toEqual([REPO, TICKETS, BOSS, W1, W2, W3]);
    expect(under(r)).toEqual([undefined, undefined, undefined, BOSS, BOSS, BOSS]);
  });

  it('a starter in another project: the worker’s section stays where issue 1869 put it', () => {
    // 'elsewhere' is open, in no section of this project
    const r = order([...sessions, { id: 'elsewhere', folder: 'D:/other', autoKey: 'd:/other' }], big(), new Map([['w2', 'elsewhere']]));
    expect(drawn(r)).toEqual([REPO, W1, W2, W3, TICKETS, BOSS]);
    expect(r.projects[0].worktrees.find((w) => w.path === W2)).toMatchObject({ placed: true });
    expect(r.projects[0].worktrees.find((w) => w.path === W2)?.under).toBeUndefined();
  });

  it('a worker of a worker whose starter is in another project hangs under that worker', () => {
    const r = order(
      [...sessions, { id: 'elsewhere', folder: 'D:/other', autoKey: 'd:/other' }],
      big(),
      new Map([
        ['w2', 'elsewhere'],
        ['w3', 'w2'],
      ])
    );
    expect(drawn(r)).toEqual([REPO, W1, W2, W3, TICKETS, BOSS]);
    expect(r.projects[0].worktrees.find((w) => w.path === W3)?.under).toBe(W2);
  });

  it('one section holding two starters’ workers stays where issue 1869 put it', () => {
    const r = order(
      [...sessions, inRepo('w1b', W1)],
      big(),
      new Map([
        ['w1', 'boss'],
        ['w1b', 'tix'],
      ])
    );
    expect(drawn(r)).toEqual([REPO, W1, W2, W3, TICKETS, BOSS]);
    expect(r.projects[0].worktrees.find((w) => w.path === W1)?.under).toBeUndefined();
  });

  it('a section the user started a session of his own in is not under anything', () => {
    const r = order([...sessions, inRepo('mine', W1)], big(), three);
    expect(drawn(r)).toEqual([REPO, W1, TICKETS, BOSS, W2, W3]);
  });

  it('a starter and its worker in the same worktree: one ordinary section', () => {
    const r = order([...sessions, inRepo('w4', BOSS)], big(), new Map([['w4', 'boss']]));
    expect(drawn(r)).toEqual([REPO, W1, W2, W3, TICKETS, BOSS]);
  });

  it('a loop in who started whom does not hang', () => {
    const r = order(
      sessions,
      big(),
      new Map([
        ['w1', 'w2'],
        ['w2', 'w1'],
      ])
    );
    expect(drawn(r)).toHaveLength(6);
  });
});

describe('isPlacedSection', () => {
  const open = new Set(['orch', 'w1', 'w2', 'mine']);
  it('needs sessions, every one started by an open session', () => {
    const starters = new Map([
      ['w1', 'orch'],
      ['w2', 'orch'],
    ]);
    expect(isPlacedSection([{ id: 'w1' }, { id: 'w2' }], starters, open)).toBe(true);
    expect(isPlacedSection([], starters, open)).toBe(false);
    // the user started a session of his own in it
    expect(isPlacedSection([{ id: 'w1' }, { id: 'mine' }], starters, open)).toBe(false);
    // the starter has gone
    expect(isPlacedSection([{ id: 'w1' }], new Map([['w1', 'closed']]), open)).toBe(false);
  });
});
