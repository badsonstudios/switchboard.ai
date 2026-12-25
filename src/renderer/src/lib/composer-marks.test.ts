// What the box knows of a draft's lists, kept with the draft (issue 2141).
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { composerKeyEdit, marksAfter, marksOf, renumberAfterDelete, type ListMarks } from './composer-lists';
import {
  forgetMarks,
  loadMarks,
  marksKey,
  MAX_DRAFT_CHARS,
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

/** as after a restart: only what the workspace file holds, and the draft that came back */
const restarted = (cardId: string, draft = ''): ReturnType<typeof loadMarks> => {
  forgetMarks(cardId);
  return loadMarks(cardId, draft);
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
    for (const back of [loadMarks('card-m', '')!, restarted('card-m')!]) {
      expect(back.text).toBe(known.text);
      expect(dropThird(back.text, back.marks)).toBe('1. a\n2. b\n4. d');
    }
    expect(loadMarks('alive', '')).toBeNull();
    expect(loadMarks(undefined, '')).toBeNull();
  });

  it('keeps which numbers are one list, what the app added and what it moved', () => {
    const text = '1. a\n2. b\n\n1. x\n3. y';
    const edit = composerKeyEdit(text, 4, 4, SHIFT_ENTER, marksOf(text))!;
    const saved: unknown = JSON.parse(JSON.stringify(packMarks({ text: edit.text, marks: edit.marks! })));
    const back = unpackMarks(saved, '')!;
    const { lists, adds } = back.marks;
    expect(adds).toEqual(edit.marks!.adds);
    expect(lists.map((l) => l?.chosen ?? null)).toEqual([false, false, false, null, true, true]);
    expect(lists[0]).toBe(lists[2]);
    expect(lists[4]).toBe(lists[5]);
    // and an item that is gone, but not yet given back
    const gone = { ...edit.marks!, adds: [{ at: { from: 4, to: 4 }, marker: '2.', moved: [], gone: { list: null } }] };
    expect(unpackMarks(packMarks({ text: edit.text, marks: gone }), '')!.marks.adds).toEqual(gone.adds);
  });

  it('is not saved when the text says it all, and goes when the list does', () => {
    const plain = '1. a\n2. b';
    saveMarks('card-m', { text: plain, marks: marksOf(plain) });
    expect(marksKey('card-m') in uiAll()).toBe(false);
    saveMarks('card-m', withAdded());
    expect(marksKey('card-m') in uiAll()).toBe(true);
    saveMarks('card-m', { text: '', marks: marksOf('') });
    expect(marksKey('card-m') in uiAll()).toBe(false);
    expect(loadMarks('card-m', '')).toBeNull();
  });

  describe('of a very long draft (issue 2187)', () => {
    const LONG = 'd'.repeat(MAX_SAVED_CHARS);
    const long = (): { text: string; marks: ListMarks } => withAdded(`1. a\n2. b\n4. ${LONG}`);

    it('comes back after a restart too, and is saved without the text', () => {
      const known = long();
      saveMarks('card-m', known);
      expect(JSON.stringify(uiAll()[marksKey('card-m')]).length).toBeLessThan(200);
      expect(loadMarks('card-m', known.text)).toBe(known);
      const back = restarted('card-m', known.text)!;
      expect(back.text).toBe(known.text);
      expect(dropThird(back.text, back.marks)).toBe(`1. a\n2. b\n4. ${LONG}`);
    });

    it('is followed to a draft that had a note put behind it', () => {
      const known = long();
      saveMarks('card-m', known);
      const now = `${known.text}\n\nAbout plan.md`;
      const back = restarted('card-m', now)!;
      expect(back.text).toBe(known.text);
      expect(dropThird(now, marksAfter(back.marks, back.text, now, 'insert', -1))).toBe(
        `1. a\n2. b\n4. ${LONG}\n\nAbout plan.md`
      );
    });

    it('is dropped when the draft that comes back is another one', () => {
      const { text, marks } = long();
      saveMarks('card-m', { text, marks });
      for (const other of ['', '1. a', text.slice(0, -1), `x${text.slice(1)}`, `${text.slice(0, -1)}x`, `x${text}`]) {
        expect(restarted('card-m', other)).toBeNull();
      }
    });

    it('is not saved when the draft is too long to be saved itself', () => {
      const known = withAdded(`1. a\n2. b\n4. ${'d'.repeat(MAX_DRAFT_CHARS)}`);
      saveMarks('card-m', known);
      expect(marksKey('card-m') in uiAll()).toBe(false);
      expect(loadMarks('card-m', known.text)).toBe(known);
    });

    it('is as good as none when the workspace file holds something else', () => {
      const { text, marks } = long();
      const saved = JSON.parse(JSON.stringify(packMarks({ text, marks }))) as Record<string, unknown>;
      expect(unpackMarks(saved, text)).not.toBeNull();
      for (const wrong of [{ length: '9' }, { length: -1 }, { hash: 7 }, { hash: undefined }, { lists: [0] }]) {
        expect(unpackMarks({ ...saved, ...wrong }, text)).toBeNull();
      }
    });
  });

  it('goes with the draft: when it is sent, and when its card is gone', () => {
    saveMarks('card-m', withAdded());
    clearDraft('card-m');
    expect(loadMarks('card-m', '')).toBeNull();
    saveMarks('gone', withAdded());
    saveMarks('alive', withAdded());
    expect(staleDraftKeys(uiAll(), new Set(['alive']))).toEqual([marksKey('gone')]);
    pruneDrafts(new Set(['alive']));
    expect(loadMarks('gone', '')).toBeNull();
    expect(loadMarks('alive', '')).not.toBeNull();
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
    expect(unpackMarks(saved, '')).toBeNull();
  });
});
