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
    // its slot in the saved order is ignored; it follows tickets, as in git's order
    expect(drawn(r)).toEqual([TICKETS, W1, ORCH, REPO]);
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
