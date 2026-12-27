// `railOrder` and the order of a project's worktrees (issue 1869): the user's
// order over git's. No session is drawn in one since issue 2256, so no worktree
// is ever placed by the app, and the order is only the user's.
import { describe, it, expect } from 'vitest';
import { railOrder, type ProjectForOrder } from './groups';
import { pathKey } from '../../../shared/projects';

const REPO = 'C:/Projects/Switchboard.ai';
const COMMON = `${REPO}/.git`;
const ORCH = 'C:/Projects/wt/orchestrate';
const TICKETS = 'C:/Projects/wt/tickets';
const W1 = 'C:/Projects/wt/worker-1';
const WORKTREES: ProjectForOrder['worktrees'] = [
  { path: REPO, primary: true, branch: 'main', head: 'a', detached: false },
  { path: ORCH, primary: false, branch: 'orchestrate', head: 'b', detached: false },
  { path: TICKETS, primary: false, branch: 'tickets', head: 'c', detached: false },
  { path: W1, primary: false, branch: 'worker-1', head: 'd', detached: false },
];

const sessions = [REPO, ORCH, TICKETS, W1].map((folder, i) => ({ id: `s${i}`, folder, repoKey: pathKey(COMMON) }));
const drawn = (over: Partial<ProjectForOrder>, starters: Record<string, string> = {}): string[] =>
  railOrder(
    sessions,
    [],
    undefined,
    undefined,
    undefined,
    [{ id: 'p1', commonDir: COMMON, hiddenWorktrees: [], worktrees: WORKTREES, ...over }],
    new Map(Object.entries(starters))
  ).projects[0].worktrees.map((w) => w.path);

describe('railOrder: the order of the worktrees', () => {
  it('with no saved order, git’s own', () => {
    expect(drawn({})).toEqual([REPO, ORCH, TICKETS, W1]);
  });

  it('the saved order first, and the ones not in it last, in git’s order', () => {
    expect(drawn({ worktreeOrder: [pathKey(TICKETS), pathKey(ORCH)] })).toEqual([TICKETS, ORCH, REPO, W1]);
  });

  it('who started whom moves none of them, nor does it take a saved slot away', () => {
    const worktreeOrder = [pathKey(W1), pathKey(TICKETS), pathKey(ORCH), pathKey(REPO)];
    expect(drawn({ worktreeOrder }, { s3: 's1', s2: 's1' })).toEqual([W1, TICKETS, ORCH, REPO]);
  });

  it('leaves out a hidden one, and the entry of a bare repo, which is no checkout', () => {
    expect(drawn({ hiddenWorktrees: [pathKey(ORCH), pathKey(W1)] })).toEqual([REPO, TICKETS]);
    const bare = { path: 'C:/Projects/bare.git', primary: true, bare: true, branch: null, head: null, detached: false };
    expect(drawn({ worktrees: [bare, WORKTREES[3]] })).toEqual([W1]);
  });

  it('git could not be read: none, and the project keeps its row', () => {
    expect(drawn({ worktrees: null })).toEqual([]);
  });
});
