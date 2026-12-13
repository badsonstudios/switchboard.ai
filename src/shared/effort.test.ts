// The ui-blob key a card's effort level is kept under, read by main at spawn
// (issue 1875). The window writes it (`EffortChip`, `rememberEffortSet`).
import { describe, it, expect } from 'vitest';
import { effortKey, savedEffortIn } from './effort';

describe('savedEffortIn (issue 1875)', () => {
  it('reads the level a card keeps, under the key the window writes', () => {
    expect(effortKey('card-1')).toBe('effort.card-1');
    expect(savedEffortIn({ 'effort.card-1': 'xhigh', 'effort.card-2': 'low' }, 'card-1')).toBe('xhigh');
  });

  it('an existing user’s hand-picked level, saved before main read it, is read as it is', () => {
    // the same blob the window has persisted since issue 1115; nothing to migrate
    const blob = { theme: 'dark', 'viewTab.card-9': 'feed', 'effort.card-9': 'max' };
    expect(savedEffortIn(blob, 'card-9')).toBe('max');
  });

  it('no level, or anything malformed, is no level', () => {
    for (const ui of [undefined, null, 'x', 7, [], ['effort.card-1'], {}, { 'effort.card-1': '' }, { 'effort.card-1': '  ' }, { 'effort.card-1': 3 }, { 'effort.card-1': ['high'] }]) {
      expect(savedEffortIn(ui, 'card-1')).toBeUndefined();
    }
    expect(savedEffortIn({ 'effort.': 'high' }, '')).toBeUndefined();
  });
});
