// Folding many things at once in the Sessions list (issue 1725): the pure half.
import { describe, it, expect } from 'vitest';
import {
  canFold,
  foldKeys,
  foldState,
  foldedIn,
  projectFoldKey,
  pruneWorktreeFolds,
  sectionFoldKey,
  workerBoxOpenKey,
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

// Issue 1893: a worker's box starts folded, so its key reads the other way round.
describe('a worker’s box: the key that means "opened"', () => {
  const worker = { path: 'C:/wt/orch-1', under: 'C:/r', members: [{ id: 'w2' }, { id: 'w1' }] };

  it('names the folder and the box’s sessions, in either order', () => {
    expect(workerBoxOpenKey('p1', 'C:\\WT\\Orch-1', ['w2', 'w1'])).toBe('worktree-open:p1:c:/wt/orch-1|w1,w2');
    expect(sectionFoldKey('p1', worker)).toBe(workerBoxOpenKey('p1', 'C:/wt/orch-1', ['w1', 'w2']));
  });

  it('is only for a box drawn under its starter with sessions in it; the rest keep the folder key', () => {
    expect(sectionFoldKey('p1', { ...worker, under: undefined })).toBe(worktreeFoldKey('p1', 'C:/wt/orch-1'));
    expect(sectionFoldKey('p1', { ...worker, members: [] })).toBe(worktreeFoldKey('p1', 'C:/wt/orch-1'));
    expect(sectionFoldKey('p1', { path: '', members: [{ id: 'x' }] })).toBe(worktreeFoldKey('p1', ''));
  });

  it('is folded while it is NOT in the set, and open once it is', () => {
    const k = sectionFoldKey('p1', worker);
    expect(foldedIn(k, new Set())).toBe(true);
    expect(foldedIn(k, new Set([k]))).toBe(false);
    expect(foldedIn('g1', new Set())).toBe(false);
    expect(foldedIn('g1', new Set(['g1']))).toBe(true);
  });

  it('counts the right way round in foldState and canFold', () => {
    const k = sectionFoldKey('p1', worker);
    expect(foldState([k, 'a'], new Set())).toBe('mixed');
    expect(foldState([k, 'a'], new Set(['a']))).toBe('folded');
    expect(foldState([k, 'a'], new Set([k]))).toBe('open');
    expect(canFold([k], new Set(), true)).toBe(false);
    expect(canFold([k], new Set(), false)).toBe(true);
  });

  it('foldKeys opens it by adding the key and folds it by removing it', () => {
    const k = sectionFoldKey('p1', worker);
    expect([...foldKeys(new Set(['a']), [k, 'a'], false)!]).toEqual([k]);
    expect([...foldKeys(new Set([k]), [k, 'a'], true)!]).toEqual(['a']);
    expect(foldKeys(new Set(), [k], true)).toBeNull();
  });

  it('is pruned with its folder, and kept while the folder is listed or git cannot be read', () => {
    const live = { id: 'p1', worktrees: [{ path: 'C:/r' }, { path: 'C:/wt/orch-1' }] };
    const kept = workerBoxOpenKey('p1', 'C:/wt/orch-1', ['w1']);
    const gone = workerBoxOpenKey('p1', 'C:/wt/orch-9', ['w9']);
    expect([...pruneWorktreeFolds(new Set([kept, gone, 'g1']), [live])!].sort()).toEqual([kept, 'g1'].sort());
    expect(pruneWorktreeFolds(new Set([gone]), [{ id: 'p1', worktrees: null }])).toBeNull();
    expect(pruneWorktreeFolds(new Set([gone]), [{ id: 'p2', worktrees: [] }])).toBeNull();
  });
});
