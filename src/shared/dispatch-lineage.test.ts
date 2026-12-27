import { describe, expect, it } from 'vitest';
import { LINEAGE_KEY, dispatchedIn } from './dispatch-lineage';

describe('dispatchedIn', () => {
  it('reads what the window saved, and anything malformed is no', () => {
    expect(dispatchedIn({ [LINEAGE_KEY]: { child: 'parent' } }, 'child')).toBe(true);
    expect(dispatchedIn({ [LINEAGE_KEY]: { child: 'parent' } }, 'parent')).toBe(false);
    for (const ui of [undefined, null, 'x', {}, { [LINEAGE_KEY]: null }, { [LINEAGE_KEY]: ['parent'] }, { [LINEAGE_KEY]: { child: 'child' } }, { [LINEAGE_KEY]: { child: 3 } }])
      expect(dispatchedIn(ui, 'child')).toBe(false);
    expect(dispatchedIn({ [LINEAGE_KEY]: {} }, 'toString')).toBe(false);
  });
});
