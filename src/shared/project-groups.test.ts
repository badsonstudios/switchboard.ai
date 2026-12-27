import { describe, it, expect } from 'vitest';
import { sanitizeProjectGroups } from './project-groups';

describe('sanitizeProjectGroups (fail-open loading)', () => {
  const ids = ['a', 'b', 'c'];
  it('drops projects that no longer exist, and a group left empty', () => {
    const got = sanitizeProjectGroups(
      [
        { id: 'g1', name: 'One', color: '#1', projectIds: ['a', 'gone'] },
        { id: 'g2', name: 'Two', color: '#2', projectIds: ['gone'] },
      ],
      ids
    );
    expect(got).toEqual([{ id: 'g1', name: 'One', color: '#1', projectIds: ['a'] }]);
  });

  it('a project in two groups stays in the first only', () => {
    const got = sanitizeProjectGroups(
      [
        { id: 'g1', name: 'One', color: '#1', projectIds: ['a', 'b'] },
        { id: 'g2', name: 'Two', color: '#2', projectIds: ['b', 'c'] },
      ],
      ids
    );
    expect(got.map((g) => g.projectIds)).toEqual([['a', 'b'], ['c']]);
  });

  it('skips what is not a group, a second group with the same id, and a group with no name', () => {
    const got = sanitizeProjectGroups(
      [
        null,
        'x',
        { id: 'g1', name: 'One', color: '#1', projectIds: ['a'] },
        { id: 'g1', name: 'Again', color: '#1', projectIds: ['b'] },
        { id: 'g3', name: '   ', color: '#1', projectIds: ['c'] },
        { id: 'g4', name: 'No list', color: '#1' },
      ],
      ids
    );
    expect(got.map((g) => g.id)).toEqual(['g1']);
    expect(sanitizeProjectGroups('nonsense', ids)).toEqual([]);
  });

  it('replaces a colour the app does not draw', () => {
    const got = sanitizeProjectGroups([{ id: 'g', name: 'G', color: 'javascript:1', projectIds: ['a'] }], ids, (c) => c === '#ok', '#ok');
    expect(got[0].color).toBe('#ok');
  });

  it('keeps a name to one line', () => {
    const named = (name: unknown): string | undefined =>
      sanitizeProjectGroups([{ id: 'g', name, color: '#1', projectIds: ['a'] }], ids)[0]?.name;
    expect(named('  Protection\n PLUS  5 ')).toBe('Protection PLUS 5');
    expect(named(7)).toBeUndefined();
    expect(named('x'.repeat(200))).toHaveLength(80);
  });
});
