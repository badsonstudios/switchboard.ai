// Folding many things at once in the Sessions list (issue 1725): the pure half.
import { describe, it, expect } from 'vitest';
import { AWAITING_PRS_KEY, canFold, foldKeys, foldState, foldedIn, helpersKey, PLAIN_KEY, pmFoldKey, projectFoldKey, treeFoldKey } from './rail-collapse';

describe('the fold keys', () => {
  it('names each thing that folds apart', () => {
    expect(projectFoldKey('p1')).toBe('project:p1');
    const all = [projectFoldKey('x'), pmFoldKey('x'), treeFoldKey('x'), helpersKey('x'), AWAITING_PRS_KEY, PLAIN_KEY];
    expect(new Set(all).size).toBe(all.length);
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

  it('leaves the keys an older version wrote where they are (issues 2256 and 2257)', () => {
    const old = ['worktree:p1:c:/wt/fix', 'worktree-open:p1:c:/wt/w|w1', 'pm:x', 'worktrees-open:p1', 'g1', 'auto:c:/x', 'ungrouped'];
    expect([...foldKeys(new Set(old), ['a'], true)!]).toEqual([...old, 'a']);
  });
});

// What starts out folded has a key that reads the other way round (issues 1893 and 2256).
describe.each([
  ['a session’s helpers', helpersKey('w')],
])('%s: the key that means "opened"', (_what, k) => {
  it('is folded while it is NOT in the set, and open once it is', () => {
    expect(foldedIn(k, new Set())).toBe(true);
    expect(foldedIn(k, new Set([k]))).toBe(false);
    expect(foldedIn('g1', new Set())).toBe(false);
    expect(foldedIn('g1', new Set(['g1']))).toBe(true);
  });

  it('counts the right way round in foldState and canFold', () => {
    expect(foldState([k, 'a'], new Set())).toBe('mixed');
    expect(foldState([k, 'a'], new Set(['a']))).toBe('folded');
    expect(foldState([k, 'a'], new Set([k]))).toBe('open');
    expect(canFold([k], new Set(), true)).toBe(false);
    expect(canFold([k], new Set(), false)).toBe(true);
  });

  it('foldKeys opens it by adding the key and folds it by removing it', () => {
    expect([...foldKeys(new Set(['a']), [k, 'a'], false)!]).toEqual([k]);
    expect([...foldKeys(new Set([k]), [k, 'a'], true)!]).toEqual(['a']);
    expect(foldKeys(new Set(), [k], true)).toBeNull();
  });
});
