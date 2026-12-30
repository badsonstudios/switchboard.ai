import { describe, expect, it } from 'vitest';
import { keptClosedIn } from './kept-closed';

describe('keptClosedIn (issue 2432)', () => {
  it('reads the mark the window saves with a card, and nothing else', () => {
    const ui = { presentation: { pm: { keptClosed: true }, open: { ladder: 'hidden' }, odd: { keptClosed: 'yes' }, none: null } };
    expect(['pm', 'open', 'odd', 'none', 'missing', 'constructor'].map((id) => keptClosedIn(ui, id))).toEqual([true, false, false, false, false, false]);
    for (const bad of [undefined, null, 'x', [], {}, { presentation: 'x' }, { presentation: [] }]) expect(keptClosedIn(bad, 'pm')).toBe(false);
  });
});
