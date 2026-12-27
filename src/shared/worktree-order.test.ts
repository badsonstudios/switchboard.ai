import { describe, it, expect } from 'vitest';
import { WORKTREE_ORDER_MAX, worktreeOrderOf } from './worktree-order';

describe('worktreeOrderOf (repair off disk and off the channel)', () => {
  it('keeps path strings in pathKey form, once each', () => {
    expect(worktreeOrderOf(['C:\\Repo\\', 'c:/repo', 'D:/wt', 7, '', null])).toEqual(['c:/repo', 'd:/wt']);
  });

  it('nothing usable reads as never reordered', () => {
    expect(worktreeOrderOf(undefined)).toBeUndefined();
    expect(worktreeOrderOf('C:/repo')).toBeUndefined();
    expect(worktreeOrderOf([])).toBeUndefined();
    expect(worktreeOrderOf([1, {}])).toBeUndefined();
  });

  it('is capped', () => {
    const many = Array.from({ length: WORKTREE_ORDER_MAX + 10 }, (_, i) => `C:/wt/${i}`);
    expect(worktreeOrderOf(many)).toHaveLength(WORKTREE_ORDER_MAX);
  });
});
