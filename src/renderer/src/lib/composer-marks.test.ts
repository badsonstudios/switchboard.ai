// What the box knows of a draft's lists, kept with the draft (issue 2141).
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { composerKeyEdit, marksAfter, marksOf, renumberAfterDelete, type ListMarks } from './composer-lists';
import {
  forgetMarks,
  loadMarks,
  marksKey,
  MAX_SAVED_CHARS,
  packMarks,
  pruneMarks,
  saveMarks,
  unpackMarks,
} from './composer-marks';
import { clearDraft, pruneDrafts, staleDraftKeys } from './composer-draft';
import { loadUiState, uiAll } from './ui-state';

const SHIFT_ENTER = { key: 'Enter', shift: true, mod: false, alt: false };

/** the user's `1. 2. 4.` with a 3 put in by Shift+Enter */
function withAdded(text = '1. a\n2. b\n4. d'): { text: string; marks: ListMarks } {
  const edit = composerKeyEdit(text, 9, 9, SHIFT_ENTER, marksOf(text))!;
  return { text: edit.text, marks: edit.marks! };
}

/** delete the line that was added; what is left in the box */
function dropThird(text: string, marks: ListMarks): string {
  const left = text.replace('\n3. ', '');
  return renumberAfterDelete(text, left, 9, marks)?.text ?? left;
}

/** as after a restart: only what the workspace file holds */
const restarted = (cardId: string): ReturnType<typeof loadMarks> => {
  forgetMarks(cardId);
  return loadMarks(cardId);
};

beforeEach(async () => {
  vi.stubGlobal('window', { switchboard: { workspace: { getUi: () => Promise.resolve({}), setUi: () => {} } } });
  await loadUiState();
  for (const id of ['card-m', 'gone', 'alive']) clearDraft(id);
});

describe('what is known of a draft’s lists', () => {
  it('comes back for the same card, in this window and after a restart', () => {
    const known = withAdded();
    expect(known.text).toBe('1. a\n2. b\n3. \n4. d');
    // the text alone cannot say that the 4 is his
    expect(dropThird(known.text, marksOf(known.text))).toBe('1. a\n2. b\n3. d');
    saveMarks('card-m', known);
    for (const back of [loadMarks('card-m')!, restarted('card-m')!]) {
      expect(back.text).toBe(known.text);
      expect(dropThird(back.text, back.marks)).toBe('1. a\n2. b\n4. d');
    }
    expect(loadMarks('alive')).toBeNull();
    expect(loadMarks(undefined)).toBeNull();
  });

  it('keeps which numbers are one list, what the app added and what it moved', () => {
    const text = '1. a\n2. b\n\n1. x\n3. y';
    const edit = composerKeyEdit(text, 4, 4, SHIFT_ENTER, marksOf(text))!;
    const saved: unknown = JSON.parse(JSON.stringify(packMarks({ text: edit.text, marks: edit.marks! })));
    const back = unpackMarks(saved)!;
    const { lists, adds } = back.marks;
    expect(adds).toEqual(edit.marks!.adds);
    expect(lists.map((l) => l?.chosen ?? null)).toEqual([false, false, false, null, true, true]);
    expect(lists[0]).toBe(lists[2]);
    expect(lists[4]).toBe(lists[5]);
    // and an item that is gone, but not yet given back
    const gone = { ...edit.marks!, adds: [{ at: { from: 4, to: 4 }, marker: '2.', moved: [], gone: { list: null } }] };
    expect(unpackMarks(packMarks({ text: edit.text, marks: gone }))!.marks.adds).toEqual(gone.adds);
  });

  it('is not saved when the text says it all, and goes when the list does', () => {
    const plain = '1. a\n2. b';
    saveMarks('card-m', { text: plain, marks: marksOf(plain) });
    expect(marksKey('card-m') in uiAll()).toBe(false);
    saveMarks('card-m', withAdded());
    expect(marksKey('card-m') in uiAll()).toBe(true);
    saveMarks('card-m', { text: '', marks: marksOf('') });
    expect(marksKey('card-m') in uiAll()).toBe(false);
    expect(loadMarks('card-m')).toBeNull();
  });

  it('of a very long draft is kept until the app closes, and not saved', () => {
    const known = withAdded(`1. a\n2. b\n4. ${'d'.repeat(MAX_SAVED_CHARS)}`);
    saveMarks('card-m', known);
    expect(loadMarks('card-m')).toBe(known);
    expect(restarted('card-m')).toBeNull();
  });

  it('goes with the draft: when it is sent, and when its card is gone', () => {
    saveMarks('card-m', withAdded());
    clearDraft('card-m');
    expect(loadMarks('card-m')).toBeNull();
    saveMarks('gone', withAdded());
    saveMarks('alive', withAdded());
    expect(staleDraftKeys(uiAll(), new Set(['alive']))).toEqual([marksKey('gone')]);
    pruneDrafts(new Set(['alive']));
    expect(loadMarks('gone')).toBeNull();
    expect(loadMarks('alive')).not.toBeNull();
    pruneMarks(new Set(['alive']));
    expect(restarted('alive')).not.toBeNull();
  });

  it('is followed to the text the draft has now', () => {
    const { text, marks } = withAdded();
    const now = `${text}\n\nAbout plan.md`;
    const followed = marksAfter(marks, text, now, 'insert', -1);
    expect(dropThird(now, followed)).toBe('1. a\n2. b\n4. d\n\nAbout plan.md');
  });

  it.each([
    ['nothing', null],
    ['a word', 'x'],
    ['no text', { lists: [], adds: [] }],
    ['too few lines', { text: 'a\nb', lists: [0], adds: [] }],
    ['a list that is no number', { text: 'a', lists: ['x'], adds: [] }],
    ['a place outside the text', { text: '1. a', lists: [1], adds: [{ at: [0, 9], marker: '1.', moved: [] }] }],
    ['a place the wrong way round', { text: '1. a', lists: [1], adds: [{ at: [2, 0], marker: '1.', moved: [] }] }],
    ['a moved number that is none', { text: '1. a', lists: [1], adds: [{ at: [0, 2], marker: '1.', moved: ['x'] }] }],
    ['an item that is null', { text: '1. a', lists: [1], adds: [null] }],
  ])('a workspace file that holds %s is as good as none', (_name, saved) => {
    expect(unpackMarks(saved)).toBeNull();
  });
});
