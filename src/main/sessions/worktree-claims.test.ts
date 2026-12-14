import { describe, expect, it } from 'vitest';
import { CLAIMS_PER_CARD_MAX } from '../../shared/worktree-maker';
import { WorktreeClaims } from './worktree-claims';

describe('WorktreeClaims (issue 1884)', () => {
  it('keeps what each card said it made, with when', () => {
    let now = 1_000;
    const c = new WorktreeClaims(() => now);
    expect(c.add('card-1', { path: '../orch-2', cwd: 'C:/Projects/sb' })).toEqual([
      { at: 1_000, path: '../orch-2', cwd: 'C:/Projects/sb' },
    ]);
    now = 2_000;
    c.add('card-1', { branch: 'feature/x' });
    c.add('card-2', { path: 'C:/wt/orch-docs' });
    expect(c.all()).toEqual({
      'card-1': [
        { at: 1_000, path: '../orch-2', cwd: 'C:/Projects/sb' },
        { at: 2_000, branch: 'feature/x' },
      ],
      'card-2': [{ at: 2_000, path: 'C:/wt/orch-docs' }],
    });
  });

  it('the same folder made again keeps only the newest time', () => {
    let now = 1;
    const c = new WorktreeClaims(() => now);
    c.add('card', { path: '../a', cwd: 'C:/r' });
    now = 5;
    expect(c.add('card', { path: '../a', cwd: 'C:/r' })).toEqual([{ at: 5, path: '../a', cwd: 'C:/r' }]);
  });

  it('ignores a claim that names nothing, and keeps a bounded list', () => {
    const c = new WorktreeClaims(() => 1);
    expect(c.add('card', { path: '  ' })).toEqual([]);
    for (let i = 0; i < CLAIMS_PER_CARD_MAX + 5; i += 1) c.add('card', { path: `../wt-${i}` });
    const list = c.forCard('card');
    expect(list).toHaveLength(CLAIMS_PER_CARD_MAX);
    expect(list[0].path).toBe('../wt-5');
  });

  it('drops a branch claim whose build never made the worktree (issue 1901), and only that', () => {
    let now = 1;
    const c = new WorktreeClaims(() => now);
    c.add('card', { path: '../a', cwd: 'C:/r' });
    now = 2;
    c.add('card', { branch: 'feature/x' });
    c.add('card', { branch: 'feature/y' });
    c.add('other', { branch: 'feature/x' });
    expect(c.dropBranch('card', 'feature/x')).toEqual([
      { at: 1, path: '../a', cwd: 'C:/r' },
      { at: 2, branch: 'feature/y' },
    ]);
    // nothing to drop: null, so nothing is pushed
    expect(c.dropBranch('card', 'feature/x')).toBeNull();
    expect(c.dropBranch('nobody', 'feature/x')).toBeNull();
    // another card's claim on the same branch is its own
    expect(c.forCard('other')).toEqual([{ at: 2, branch: 'feature/x' }]);
    // the last claim going empties the card
    expect(c.dropBranch('other', 'feature/x')).toEqual([]);
    expect(Object.keys(c.all())).toEqual(['card']);
  });

  it('forgets a closed card', () => {
    const c = new WorktreeClaims(() => 1);
    c.add('card', { path: '../a' });
    expect(c.forget('card')).toBe(true);
    expect(c.forget('card')).toBe(false);
    expect(c.all()).toEqual({});
  });
});
