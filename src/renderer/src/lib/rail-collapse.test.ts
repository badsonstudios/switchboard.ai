// Folding many things at once in the Sessions list (issue 1725): the pure half.
import { describe, it, expect } from 'vitest';
import {
  canFold,
  foldKeys,
  foldState,
  projectFoldKey,
  pruneWorktreeFolds,
  worktreeFoldKey,
} from './rail-collapse';

describe('the fold keys', () => {
  it('names a card and a worktree section apart, by folder in the form paths compare in', () => {
    expect(projectFoldKey('p1')).toBe('project:p1');
    expect(worktreeFoldKey('p1', 'C:\\Projects\\App\\')).toBe('worktree:p1:c:/projects/app');
    expect(worktreeFoldKey('p1', '')).toBe('worktree:p1:');
  });
});

describe('foldState', () => {
  it('is open, folded, mixed, or none when there is nothing to fold', () => {
    expect(foldState([], new Set(['a']))).toBe('none');
    expect(foldState(['a', 'b'], new Set())).toBe('open');
    expect(foldState(['a', 'b'], new Set(['a', 'b', 'x']))).toBe('folded');
    expect(foldState(['a', 'b'], new Set(['b']))).toBe('mixed');
  });
});

describe('foldKeys', () => {
  it('folds every key and leaves every other key alone', () => {
    const next = foldKeys(new Set(['g1']), ['a', 'b'], true)!;
    expect([...next].sort()).toEqual(['a', 'b', 'g1']);
  });

  it('opens every key and leaves every other key alone', () => {
    const next = foldKeys(new Set(['a', 'b', 'g1']), ['a', 'b'], false)!;
    expect([...next]).toEqual(['g1']);
  });

  it('answers null when it would change nothing, so nothing is written', () => {
    expect(foldKeys(new Set(['a']), ['a'], true)).toBeNull();
    expect(foldKeys(new Set(), ['a'], false)).toBeNull();
    expect(foldKeys(new Set(), [], true)).toBeNull();
    expect(canFold(['a'], new Set(['a']), true)).toBe(false);
    expect(canFold(['a', 'b'], new Set(['a']), true)).toBe(true);
  });

  it('does not touch the set it was given', () => {
    const before = new Set(['a']);
    foldKeys(before, ['b'], true);
    expect([...before]).toEqual(['a']);
  });
});

describe('pruneWorktreeFolds', () => {
  const live = { id: 'p1', worktrees: [{ path: 'C:/r' }, { path: 'C:/wt/fix' }] };

  it('drops the fold of a worktree git no longer lists, and keeps the rest', () => {
    const folds = new Set([
      worktreeFoldKey('p1', 'C:/r'),
      worktreeFoldKey('p1', 'C:/wt/gone'),
      'project:p1',
      'g1',
    ]);
    const next = pruneWorktreeFolds(folds, [live])!;
    expect([...next].sort()).toEqual(['g1', 'project:p1', worktreeFoldKey('p1', 'C:/r')].sort());
  });

  it('keeps every fold of a project git could not read just now (fail-open)', () => {
    const folds = new Set([worktreeFoldKey('p1', 'C:/wt/gone')]);
    expect(pruneWorktreeFolds(folds, [{ id: 'p1', worktrees: null }])).toBeNull();
  });

  it('keeps the folds of a project it was not told about', () => {
    const folds = new Set([worktreeFoldKey('p2', 'C:/x')]);
    expect(pruneWorktreeFolds(folds, [live])).toBeNull();
  });

  it('keeps the "could not tell which worktree" section, which has no folder to list', () => {
    expect(pruneWorktreeFolds(new Set([worktreeFoldKey('p1', '')]), [live])).toBeNull();
  });

  it('matches folders the way paths compare, whatever slashes and case git printed', () => {
    const folds = new Set(['worktree:p1:c:/wt/fix']);
    expect(pruneWorktreeFolds(folds, [{ id: 'p1', worktrees: [{ path: 'C:\\WT\\Fix' }] }])).toBeNull();
  });
});
