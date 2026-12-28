// Which branch a PM works on, out of git's list of worktrees and off disk (issue 2355).
import { describe, expect, it } from 'vitest';
import { branchOfPm, itemFromOf, ownBranchOf, pmPlaceIn, refOfBranch, remoteRefOf, spelledAs } from './pm-branch';
import type { WorktreeInfo } from './projects';

const wt = (path: string, branch: string | null, primary = false): WorktreeInfo => ({ path, branch, primary, head: 'a', detached: branch === null });
const SHOP = { primaryPath: '/shop', worktrees: [wt('/shop', 'main', true), wt('/wt/docs', 'docs'), wt('/wt/look', null)] };

describe('the branch a PM is on', () => {
  it('in the main folder there is one to show, and none of its own', () => {
    expect(branchOfPm('/shop', SHOP)).toBe('main');
    expect(ownBranchOf(pmPlaceIn('/shop', SHOP))).toBeUndefined();
  });

  it('in a worktree the two are the same, also from a folder inside it', () => {
    for (const folder of ['/wt/docs', '/wt/docs/manual']) {
      expect(branchOfPm(folder, SHOP)).toBe('docs');
      expect(ownBranchOf(pmPlaceIn(folder, SHOP))).toBe('docs');
    }
  });

  it('on no branch, in a folder that is no worktree, and before git has answered there is none', () => {
    expect(pmPlaceIn('/wt/look', SHOP)).toEqual({ at: 'loose' });
    expect(branchOfPm('/wt/look', SHOP)).toBeUndefined();
    expect(pmPlaceIn('/elsewhere', SHOP)).toEqual({ at: 'unknown' });
    expect(branchOfPm('/shop', { primaryPath: '/shop', worktrees: null })).toBeUndefined();
  });

  it('a repository opened by a worktree of a bare one: the folder that was opened is the main one', () => {
    const bare = { primaryPath: '/bare/main', worktrees: [{ ...wt('/bare', null, true), bare: true }, wt('/bare/main', 'main'), wt('/bare/next', 'next')] };
    expect(pmPlaceIn('/bare/main', bare)).toEqual({ at: 'main', branch: 'main' });
    expect(pmPlaceIn('/bare/next', bare)).toEqual({ at: 'own', branch: 'next' });
  });
});

it('what an item came from is read off disk as three names, and anything else is left out', () => {
  expect(itemFromOf({ base: 'origin/docs', into: 'docs', own: 'docs' })).toEqual({ base: 'origin/docs', into: 'docs', own: 'docs' });
  expect(itemFromOf({ base: 7, into: 'a\nb', own: ' docs ', more: 1 })).toEqual({ own: 'docs' });
  for (const none of [undefined, null, 'docs', {}, { base: '' }, { own: 'x'.repeat(301) }]) expect(itemFromOf(none)).toBeUndefined();
});

describe('a branch by its name, when it is used', () => {
  it('is the copy of the remote when there is one, else the local one, else nothing', () => {
    const local = ['main', 'release'];
    expect(refOfBranch('release', { local, remote: ['origin/main'] })).toBe('release');
    expect(refOfBranch('release', { local, remote: ['origin/main', 'origin/release'] })).toBe('origin/release');
    expect(refOfBranch('gone', { local, remote: ['origin/main'] })).toBeUndefined();
    expect(refOfBranch('a/b', { local, remote: ['origin/b', 'origin/a/b'] })).toBe('origin/a/b');
  });

  it('a remote of another name counts, but not beside an origin', () => {
    expect(remoteRefOf('release', ['github/main', 'github/release'])).toBe('github/release');
    expect(remoteRefOf('release', ['fork/release', 'origin/main'])).toBeUndefined();
  });

  it('other letters are the same branch where the disk says so, and only when it is one', () => {
    expect(spelledAs('Release', ['release'], 'win32')).toBe('release');
    expect(spelledAs('Release', ['release'], 'linux')).toBe('Release');
    expect(spelledAs('Release', ['release', 'Release'], 'win32')).toBe('Release');
    expect(spelledAs('RELEASE', ['release', 'Release'], 'win32')).toBe('RELEASE');
  });
});
