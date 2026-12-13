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

  it('forgets a closed card', () => {
    const c = new WorktreeClaims(() => 1);
    c.add('card', { path: '../a' });
    expect(c.forget('card')).toBe(true);
    expect(c.forget('card')).toBe(false);
    expect(c.all()).toEqual({});
  });
});
