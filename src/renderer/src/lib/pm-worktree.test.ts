// + PM on a branch without a worktree (issue 2355): what is made for the branch
// the user names.
import { describe, expect, it } from 'vitest';
import { branchPlan, branchesToOffer, worktreeForPm } from './pm-worktree';

const BRANCHES = { local: ['main', 'docs', 'old'], remote: ['origin/main', 'origin/docs', 'origin/release/2', 'fork/release/2', 'fork/trial'] };
const TREES = [{ branch: 'main' }, { branch: 'docs' }, { branch: null }];
const plan = (typed: string, base = 'origin/main') => branchPlan(typed, base, BRANCHES, TREES);

describe('branchPlan', () => {
  it('a branch that is here is checked out as it is', () => {
    expect(plan('old')).toEqual({ kind: 'local', branch: 'old' });
  });
  it('one only a remote has is taken from there: origin first, else the one that has it', () => {
    expect(plan('release/2')).toEqual({ kind: 'remote', branch: 'release/2', base: 'origin/release/2' });
    expect(plan('trial')).toEqual({ kind: 'remote', branch: 'trial', base: 'fork/trial' });
  });
  it('a remote’s own name for it is that branch, and not a new one called so', () => {
    expect(plan(' fork/release/2 ')).toEqual({ kind: 'remote', branch: 'release/2', base: 'fork/release/2' });
    expect(plan('origin/docs')).toEqual({ kind: 'taken', branch: 'docs' });
  });
  it('any other is new, from the base', () => {
    expect(plan('next', ' origin/release/2 ')).toEqual({ kind: 'fresh', branch: 'next', base: 'origin/release/2' });
    expect(plan('next', '')).toEqual({ kind: 'fresh', branch: 'next', base: '' });
  });
  it('one that is checked out somewhere, or is no name, makes nothing', () => {
    expect(plan('main')).toEqual({ kind: 'taken', branch: 'main' });
    expect(plan('  ')).toEqual({ kind: 'empty' });
    expect(plan('a b')).toEqual({ kind: 'chars' });
    for (const typed of ['main', '', 'a b']) expect(worktreeForPm(plan(typed), 'PM')).toBeUndefined();
  });
});

it('offers every branch that could be checked out, each once', () => {
  expect(branchesToOffer(BRANCHES, TREES)).toEqual(['old', 'release/2', 'trial']);
});

it('asks for the worktree with the PM’s name on it, and a base only for a new branch', () => {
  const both = { title: 'Docs', runSetup: true, for: 'pm' };
  expect(worktreeForPm(plan('old'), 'Docs')).toEqual({ branch: 'old', newBranch: false, ...both });
  expect(worktreeForPm(plan('release/2'), 'Docs')).toEqual({ branch: 'release/2', newBranch: true, base: 'origin/release/2', ...both });
  expect(worktreeForPm(plan('next', ''), 'Docs')).toEqual({ branch: 'next', newBranch: true, ...both });
});
