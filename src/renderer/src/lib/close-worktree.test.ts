// Is this the last session in a project worktree (issue 1728), and what stands
// in the way of removing it from the close question.
import { describe, it, expect } from 'vitest';
import { closeKeepsBranch, closeWorktreeOffer, removeBlock } from './close-worktree';
import type { RailProject, RailSession } from '../model/types';
import type { RemoveCheck, WorktreeInfo } from '../../../shared/projects';

const wts: WorktreeInfo[] = [
  { path: '/r', primary: true, branch: 'main', head: 'a', detached: false },
  { path: '/wt/feat', primary: false, branch: 'feat', head: 'b', detached: false },
  { path: '/r/.claude/worktrees/cli', primary: false, branch: 'worktree-cli', head: 'c', detached: false },
  { path: '/wt/gone', primary: false, branch: 'gone', head: 'd', detached: false, prunable: true },
  { path: '/wt/detached', primary: false, branch: null, head: 'e', detached: true },
];
const project = (worktrees: WorktreeInfo[] | null = wts): RailProject => ({
  id: 'p1',
  name: 'r',
  color: 'blue',
  commonDir: '/r/.git',
  primaryPath: '/r',
  hiddenWorktrees: [],
  worktrees,
});
const s = (id: string, folder: string, extra: Partial<RailSession> = {}): RailSession => ({
  id,
  title: id,
  folder,
  repoKey: '/r/.git',
  ...extra,
});

describe('closeWorktreeOffer', () => {
  it('offers the worktree when this is the only session in it', () => {
    const all = [s('a', '/wt/feat/src'), s('b', '/r')];
    expect(closeWorktreeOffer('a', all, [project()])).toEqual({ projectId: 'p1', folder: '/wt/feat', branch: 'feat' });
  });

  it('says the branch is null for a detached worktree', () => {
    expect(closeWorktreeOffer('a', [s('a', '/wt/detached')], [project()])?.branch).toBeNull();
  });

  it('no offer while another session works in the same worktree, whatever its state', () => {
    const all = [s('a', '/wt/feat'), s('b', '/wt/feat/docs', { status: 'suspended' })];
    expect(closeWorktreeOffer('a', all, [project()])).toBeNull();
  });

  it('no offer when another session was moved INTO the worktree by the CLI', () => {
    const all = [s('a', '/wt/feat'), s('b', '/r', { workFolder: '/wt/feat' })];
    expect(closeWorktreeOffer('a', all, [project()])).toBeNull();
  });

  it('no offer for the primary checkout', () => {
    expect(closeWorktreeOffer('b', [s('b', '/r/src')], [project()])).toBeNull();
  });

  it('no offer for a plain folder, a session outside any project, or an unknown card', () => {
    expect(closeWorktreeOffer('x', [s('x', '/elsewhere', { repoKey: undefined })], [project()])).toBeNull();
    expect(closeWorktreeOffer('y', [s('y', '/other', { repoKey: '/other/.git' })], [project()])).toBeNull();
    expect(closeWorktreeOffer('nope', [s('a', '/wt/feat')], [project()])).toBeNull();
  });

  it('no offer when the CLI moved this agent into a worktree of its own (EnterWorktree)', () => {
    const moved = s('a', '/r', { workFolder: '/r/.claude/worktrees/cli' });
    expect(closeWorktreeOffer('a', [moved], [project()])).toBeNull();
    // ...even when the card itself started in a worktree of ours
    const fromOurs = s('a', '/wt/feat', { workFolder: '/r/.claude/worktrees/cli' });
    expect(closeWorktreeOffer('a', [fromOurs], [project()])).toBeNull();
  });

  it('a card whose agent came back to where it started is offered as usual', () => {
    const back = s('a', '/wt/feat', { workFolder: '/wt/feat' });
    expect(closeWorktreeOffer('a', [back], [project()])?.folder).toBe('/wt/feat');
  });

  it('no offer when git could not be read, or the worktree is already gone', () => {
    expect(closeWorktreeOffer('a', [s('a', '/wt/feat')], [project(null)])).toBeNull();
    expect(closeWorktreeOffer('a', [s('a', '/wt/gone')], [project()])).toBeNull();
  });

  it('trusts git’s toplevel (autoKey) over the folder string, as the card places it', () => {
    const short = s('a', 'C:/RUNNER~1/feat', { autoKey: '/wt/feat' });
    expect(closeWorktreeOffer('a', [short], [project()])?.folder).toBe('/wt/feat');
  });
});

describe('closeKeepsBranch', () => {
  it('deletes the branch only when git says everything on it is on the base', () => {
    expect(closeKeepsBranch({ unmerged: 0 })).toBe(false);
    expect(closeKeepsBranch({ unmerged: 2 })).toBe(true);
    expect(closeKeepsBranch({ unmerged: null })).toBe(true);
  });
});

describe('removeBlock', () => {
  const check = (over: Partial<RemoveCheck> = {}): RemoveCheck => ({
    path: '/wt/feat',
    branch: 'feat',
    dirty: [],
    unmerged: 1,
    mergedPr: null,
    links: [],
    base: 'main',
    ...over,
  });
  const ready = { kind: 'ready' as const };

  it('is still checking until both answers are in', () => {
    expect(removeBlock(undefined, ready)).toEqual({ kind: 'checking' });
    expect(removeBlock(check(), undefined)).toEqual({ kind: 'checking' });
  });

  it('nothing in the way: clean, and the dry run is ready (unpushed commits do not block: the branch is kept)', () => {
    expect(removeBlock(check({ unmerged: 3 }), ready)).toBeNull();
  });

  it('uncommitted changes block, with the files', () => {
    expect(removeBlock(check({ dirty: ['a.ts', 'b.ts'] }), ready)).toEqual({ kind: 'dirty', files: ['a.ts', 'b.ts'] });
  });

  it('a status git could not read blocks', () => {
    expect(removeBlock(check({ dirty: null }), ready)).toEqual({ kind: 'dirty-unknown' });
  });

  it('a failed check or a failed dry run blocks', () => {
    expect(removeBlock(null, ready)).toEqual({ kind: 'failed' });
    expect(removeBlock(check(), null)).toEqual({ kind: 'failed' });
    expect(removeBlock(check(), { kind: 'removed', branchDeleted: false })).toEqual({ kind: 'failed' });
  });

  it('a refused dry run blocks with its reason', () => {
    expect(removeBlock(check(), { kind: 'refused', code: 'other-checkout' })).toEqual({
      kind: 'refused',
      code: 'other-checkout',
    });
    expect(removeBlock(check(), { kind: 'refused', code: 'dirty', files: ['x'] })).toEqual({ kind: 'dirty', files: ['x'] });
  });
});
