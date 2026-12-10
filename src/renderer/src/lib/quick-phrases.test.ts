// The quick-phrases list (#1712): what is kept, how it is cleaned, where it is
// stored, and the list edits Settings makes.
import { describe, it, expect, beforeEach, vi } from 'vitest';

const stored = new Map<string, unknown>();
vi.mock('./ui-state', () => ({
  uiGet: (key: string, fallback: unknown) => (stored.has(key) ? stored.get(key) : fallback),
  uiSet: (key: string, value: unknown) => stored.set(key, value),
}));

import {
  DEFAULT_QUICK_PHRASES,
  MAX_PHRASES,
  MAX_PHRASE_CHARS,
  QUICK_PHRASES_KEY,
  addPhrase,
  carryRowIds,
  cleanPhrase,
  getQuickPhrases,
  initQuickPhrases,
  movePhrase,
  quickPhrasesOf,
  removePhrase,
  replacePhrase,
  restoreDefaultQuickPhrases,
  setQuickPhrases,
} from './quick-phrases';

beforeEach(() => {
  stored.clear();
  initQuickPhrases();
});

describe('the defaults', () => {
  it('are the six the issue suggested, in its order', () => {
    expect(DEFAULT_QUICK_PHRASES).toEqual([
      'continue',
      'yes, go ahead',
      "keep going until it's done",
      'run the tests and fix anything that fails',
      'explain what you just did in plain English',
      'commit this',
    ]);
  });

  it('are what a first launch has, with nothing stored', () => {
    expect(getQuickPhrases()).toEqual(DEFAULT_QUICK_PHRASES);
  });
});

describe('quickPhrasesOf: a stored value as a list', () => {
  it('anything that is not a list is the defaults', () => {
    for (const raw of [undefined, null, 'continue', 3, { 0: 'x' }]) {
      expect(quickPhrasesOf(raw)).toEqual(DEFAULT_QUICK_PHRASES);
    }
  });

  it('an EMPTY list stays empty: deleting every phrase is a choice, not a reset', () => {
    expect(quickPhrasesOf([])).toEqual([]);
  });

  it('keeps the order, trims, and drops blanks, repeats and non-strings', () => {
    expect(quickPhrasesOf(['  b ', 'a', '', '   ', 7, null, 'b', 'a\r\nline two'])).toEqual([
      'b',
      'a',
      'a\nline two',
    ]);
  });

  it('caps the length of a phrase and the number of phrases', () => {
    expect(quickPhrasesOf(['x'.repeat(MAX_PHRASE_CHARS + 50)])[0]).toHaveLength(MAX_PHRASE_CHARS);
    const many = Array.from({ length: MAX_PHRASES + 10 }, (_, i) => `p${i}`);
    expect(quickPhrasesOf(many)).toHaveLength(MAX_PHRASES);
  });

  it('cleanPhrase keeps inner line breaks', () => {
    expect(cleanPhrase('  one\r\ntwo  ')).toBe('one\ntwo');
  });
});

describe('the list edits', () => {
  const list = ['a', 'b', 'c'];
  it('moves one place up or down, and not past an end', () => {
    expect(movePhrase(list, 1, -1)).toEqual(['b', 'a', 'c']);
    expect(movePhrase(list, 1, 1)).toEqual(['a', 'c', 'b']);
    expect(movePhrase(list, 0, -1)).toEqual(list);
    expect(movePhrase(list, 2, 1)).toEqual(list);
  });

  it('removes', () => {
    expect(removePhrase(list, 1)).toEqual(['a', 'c']);
  });

  it('replaces, and an edit to nothing removes the row', () => {
    expect(replacePhrase(list, 1, '  B  ')).toEqual(['a', 'B', 'c']);
    expect(replacePhrase(list, 1, '   ')).toEqual(['a', 'c']);
  });

  it('adds at the end, but not a blank or a repeat', () => {
    expect(addPhrase(list, ' d ')).toEqual(['a', 'b', 'c', 'd']);
    expect(addPhrase(list, ' ')).toEqual(list);
    expect(addPhrase(list, 'b')).toEqual(list);
  });

  it('never changes the list it was given', () => {
    const before = [...list];
    movePhrase(list, 0, 1);
    removePhrase(list, 0);
    replacePhrase(list, 0, 'z');
    addPhrase(list, 'z');
    expect(list).toEqual(before);
  });
});

describe('the store', () => {
  it('stores in the ui blob under its key, so it survives a restart', () => {
    setQuickPhrases(['ship it', 'continue']);
    expect(stored.get(QUICK_PHRASES_KEY)).toEqual(['ship it', 'continue']);
    // a "restart": the module reads it back from the blob
    initQuickPhrases();
    expect(getQuickPhrases()).toEqual(['ship it', 'continue']);
  });

  it('cleans what it is given before storing it', () => {
    setQuickPhrases([' a ', 'a', '']);
    expect(stored.get(QUICK_PHRASES_KEY)).toEqual(['a']);
  });

  it('Restore defaults puts the six back', () => {
    setQuickPhrases([]);
    restoreDefaultQuickPhrases();
    expect(getQuickPhrases()).toEqual(DEFAULT_QUICK_PHRASES);
    expect(stored.get(QUICK_PHRASES_KEY)).toEqual(DEFAULT_QUICK_PHRASES);
  });
});

describe('carryRowIds: Settings keeps a key per row', () => {
  const prev = ['a', 'b', 'c'];
  const ids = [10, 11, 12];
  it('a phrase that is still there keeps its key wherever it went', () => {
    expect(carryRowIds(prev, ids, ['c', 'a', 'b'], 13)).toEqual({ ids: [12, 10, 11], next: 13 });
    expect(carryRowIds(prev, ids, ['a', 'c'], 13)).toEqual({ ids: [10, 12], next: 13 });
  });
  it('an edit keeps the key of the row it was', () => {
    expect(carryRowIds(prev, ids, ['a', 'B', 'c'], 13)).toEqual({ ids: [10, 11, 12], next: 13 });
  });
  it('a new phrase gets a new key', () => {
    expect(carryRowIds(prev, ids, ['a', 'b', 'c', 'd'], 13)).toEqual({ ids: [10, 11, 12, 13], next: 14 });
  });
  it('an emptied row that was deleted takes its key with it', () => {
    // the row after it must NOT inherit the deleted row's key: it is the same phrase as before
    expect(carryRowIds(prev, ids, ['b', 'c'], 13)).toEqual({ ids: [11, 12], next: 13 });
  });
  it('the first list gets fresh keys', () => {
    expect(carryRowIds([], [], ['x', 'y'], 0)).toEqual({ ids: [0, 1], next: 2 });
  });
});
