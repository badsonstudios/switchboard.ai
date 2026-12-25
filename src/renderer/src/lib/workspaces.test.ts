// Which workspace a session is in (issue 2252).
import { describe, expect, it } from 'vitest';
import { HOME, sameWorkspaces, workspaceOfFolder, workspacesOf, type WorkspaceProject } from './workspaces';

const alpha: WorkspaceProject = {
  id: 'p-alpha',
  commonDir: '/code/alpha/.git',
  primaryPath: '/code/alpha',
  worktrees: [
    { path: '/code/alpha', branch: 'main' },
    { path: '/trees/alpha-fix', branch: 'fix' },
  ] as unknown as WorkspaceProject['worktrees'],
};
const beta: WorkspaceProject = {
  id: 'p-beta',
  commonDir: '/code/beta/.git',
  primaryPath: '/code/beta',
  worktrees: null,
};
const projects = [alpha, beta];
const none = new Map<string, string>();

describe('the workspace a session is in', () => {
  it('is its project, for the main folder, a folder in it, and a worktree', () => {
    expect(workspaceOfFolder('/code/alpha', projects)).toBe('p-alpha');
    expect(workspaceOfFolder('/code/alpha/src', projects)).toBe('p-alpha');
    expect(workspaceOfFolder('/trees/alpha-fix', projects)).toBe('p-alpha');
    expect(workspaceOfFolder('/code/beta', projects)).toBe('p-beta');
  });

  it('is Home outside every project, and with no folder', () => {
    expect(workspaceOfFolder('/code/other', projects)).toBe(HOME);
    expect(workspaceOfFolder('/code/alphabet', projects)).toBe(HOME);
    expect(workspaceOfFolder(undefined, projects)).toBe(HOME);
  });

  it("goes by git's answer when there is one: a repo inside a project's folder is not the project", () => {
    const at = workspacesOf(
      [
        { id: 'in', folder: '/elsewhere', repoKey: '/code/alpha/.git' },
        { id: 'nested', folder: '/code/alpha/vendor', repoKey: '/code/alpha/vendor/.git' },
      ],
      projects,
      none
    );
    expect(at.get('in')).toBe('p-alpha');
    expect(at.get('nested')).toBe(HOME);
  });

  it('a worktree inside another project is still its own project', () => {
    const inside: WorkspaceProject = {
      ...beta,
      worktrees: [{ path: '/code/alpha/beta-wt', branch: 'x' }] as unknown as WorkspaceProject['worktrees'],
    };
    expect(workspaceOfFolder('/code/alpha/beta-wt', [alpha, inside])).toBe('p-beta');
  });

  it('a dispatched session goes with the one that sent it, however long the chain', () => {
    const sessions = [
      { id: 'boss', folder: '/code/alpha' },
      { id: 'worker', folder: '/code/beta' },
      { id: 'helper', folder: '/nowhere' },
      { id: 'own', folder: '/code/beta' },
    ];
    const at = workspacesOf(sessions, projects, new Map([['worker', 'boss'], ['helper', 'worker'], ['own', 'closed']]));
    expect([...at.values()]).toEqual(['p-alpha', 'p-alpha', 'p-alpha', 'p-beta']);
  });

  it('a loop in a hand-edited file ends', () => {
    const at = workspacesOf(
      [{ id: 'a', folder: '/code/alpha' }, { id: 'b', folder: '/code/beta' }],
      projects,
      new Map([['a', 'b'], ['b', 'a']])
    );
    expect(at.size).toBe(2);
  });

  it('says when nothing changed', () => {
    const a = new Map([['x', 'p']]);
    expect(sameWorkspaces(a, new Map(a))).toBe(true);
    expect(sameWorkspaces(a, new Map([['x', 'q']]))).toBe(false);
    expect(sameWorkspaces(a, new Map())).toBe(false);
  });
});
