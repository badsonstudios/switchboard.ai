// Lists and bold in the prompt box (issue 1669): the pure rules, no DOM.
//
// `|` marks the caret in the cases below, `[` and `]` a selection.
import { describe, it, expect } from 'vitest';
import {
  composerKeyEdit,
  marksAfter,
  marksAfterUndo,
  marksOf,
  renumberAfterDelete,
  smallestChange,
  toggleEmphasis,
  type ComposerEdit,
  type ComposerKey,
  type ListMarks,
} from './composer-lists';

/** Text with `|` or `[...]` in it → the text and the selection. */
function at(marked: string): ComposerEdit {
  const caret = marked.indexOf('|');
  if (caret >= 0) {
    const text = marked.slice(0, caret) + marked.slice(caret + 1);
    return { text, start: caret, end: caret };
  }
  const s = marked.indexOf('[');
  const e = marked.indexOf(']') - 1;
  return { text: marked.replace('[', '').replace(']', ''), start: s, end: e };
}

/** An edit back to the marked form, so expectations read like the box. */
function show(edit: ComposerEdit | null): string | null {
  if (edit === null) return null;
  const { text, start, end } = edit;
  if (start === end) return text.slice(0, start) + '|' + text.slice(start);
  return text.slice(0, start) + '[' + text.slice(start, end) + ']' + text.slice(end);
}

const key = (k: string, mods: Partial<ComposerKey> = {}): ComposerKey => ({
  key: k,
  shift: false,
  mod: false,
  alt: false,
  ...mods,
});

/** `added`: the lines whose marker the app put there */
function press(marked: string, k: ComposerKey, added: number[] = []): string | null {
  const { text, start, end } = at(marked);
  const lines = text.split('\n');
  const adds = added.map((n) => {
    const from = lines.slice(0, n).join('\n').length + (n > 0 ? 1 : 0) + /^ */.exec(lines[n])![0].length;
    const marker = /^(\d+[.)]?|[-*+])/.exec(text.slice(from))![0];
    return { at: { from, to: from + marker.length }, marker, moved: [] };
  });
  return show(composerKeyEdit(text, start, end, k, { ...marksOf(text), adds }));
}

const ENTER = key('Enter');
const SHIFT_ENTER = key('Enter', { shift: true });
const TAB = key('Tab');
const SHIFT_TAB = key('Tab', { shift: true });

describe('Enter outside a list is not ours (it still sends)', () => {
  it.each([
    ['plain words', 'fix the build|'],
    ['an empty box', '|'],
    ['a line after a list', '- one\nnow the question|'],
    ['a marker with no space', '-word|'],
    ['a decimal, not an item', '1.5 litres|'],
    ['a dash in the middle of a line', 'this - that|'],
  ])('%s', (_name, marked) => {
    expect(press(marked, ENTER)).toBeNull();
  });

  it('Ctrl+Enter is never ours, inside a list or not', () => {
    expect(press('- one|', key('Enter', { mod: true }))).toBeNull();
    expect(press('- one|', key('Enter', { alt: true }))).toBeNull();
    expect(press('1|', key('Enter', { mod: true }))).toBeNull();
    expect(press('- one|', key('Enter', { mod: true, shift: true }))).toBeNull();
    expect(press('- one|', key('Enter', { alt: true, shift: true }))).toBeNull();
  });

  it('a number alone on its line is not a list to Enter (issue 2141)', () => {
    expect(press('1|', ENTER)).toBeNull();
    expect(press('1.|', ENTER)).toBeNull();
    expect(press('1. a\n2.|', ENTER)).toBeNull();
  });

  it('a list inside a fenced code block is code', () => {
    expect(press('```\n- one|', ENTER)).toBeNull();
    expect(press('```\n- one\n```\n- two|', ENTER)).toBe('```\n- one\n```\n- two\n- |');
  });
});

describe('Enter inside a list', () => {
  it('adds the next bullet, with the same bullet character', () => {
    expect(press('- one|', ENTER)).toBe('- one\n- |');
    expect(press('* one|', ENTER)).toBe('* one\n* |');
    expect(press('+ one|', ENTER)).toBe('+ one\n+ |');
  });

  it('adds the next number, keeping the dot or bracket', () => {
    expect(press('1. one|', ENTER)).toBe('1. one\n2. |');
    expect(press('1) one|', ENTER)).toBe('1) one\n2) |');
    expect(press('9. nine|', ENTER)).toBe('9. nine\n10. |');
  });

  it('keeps the item depth', () => {
    expect(press('1. one\n   - sub|', ENTER)).toBe('1. one\n   - sub\n   - |');
  });

  it('splits an item at the caret, the rest going to the new item', () => {
    expect(press('- one| two', ENTER)).toBe('- one\n- |two');
    expect(press('1. |one', ENTER)).toBe('1. \n2. |one');
  });

  it('a caret inside the marker counts as the start of the words', () => {
    expect(press('1|. one', ENTER)).toBe('1. \n2. |one');
  });

  it('renumbers the items below a new one', () => {
    expect(press('1. a|\n2. b\n3. c', ENTER)).toBe('1. a\n2. |\n3. b\n4. c');
  });

  it('a list started at 5 keeps counting from 5', () => {
    expect(press('5. a|', ENTER)).toBe('5. a\n6. |');
  });

  it('the caret lands after the new marker even when numbers widen (review)', () => {
    expect(press('10. a|\n1. b', ENTER)).toBe('10. a\n11. |\n12. b');
    const ten = Array.from({ length: 10 }, () => '1. x').join('\n');
    const out = press(ten + '|', ENTER)!;
    expect(out.endsWith('\n10. x\n11. |')).toBe(true);
    expect(out.startsWith('1. x\n2. x\n')).toBe(true);
  });

  it('replaces a selection first, as typing would', () => {
    expect(press('- one [two]', ENTER)).toBe('- one \n- |');
  });

  it('works on a list after other words', () => {
    expect(press('Please:\n1. read it|', ENTER)).toBe('Please:\n1. read it\n2. |');
  });

  it('an empty item ends the list (the next Enter then sends)', () => {
    expect(press('- one\n- |', ENTER)).toBe('- one\n|');
    expect(press('1. one\n2. |', ENTER)).toBe('1. one\n|');
    expect(press('1. one\n2.    |', ENTER)).toBe('1. one\n|');
    // and that next Enter is not ours
    expect(press('- one\n|', ENTER)).toBeNull();
  });

  it('an empty NESTED item steps out one level first', () => {
    expect(press('1. one\n   - |', ENTER)).toBe('1. one\n- |');
    expect(press('1. one\n   1. sub\n   2. |', ENTER)).toBe('1. one\n   1. sub\n2. |');
  });
});

describe('Shift+Enter (issue 2141)', () => {
  it.each([
    'fix the build|',
    '|',
    '- one\nnow the question|',
    '-word|',
    '-|',
    '1.5 litres|',
    '3 files are broken|',
    '3 |files are broken',
    '1. one\n   more on one|',
  ])('is a plain new line outside a list: %j', (marked) => {
    expect(press(marked, SHIFT_ENTER)).toBeNull();
  });

  it('starts the next line with the next number, the caret after it', () => {
    expect(press('1. yes|', SHIFT_ENTER)).toBe('1. yes\n2. |');
    expect(press('1) yes|', SHIFT_ENTER)).toBe('1) yes\n2) |');
    expect(press('9. nine|', SHIFT_ENTER)).toBe('9. nine\n10. |');
    expect(press('Answers:\n1. yes|', SHIFT_ENTER)).toBe('Answers:\n1. yes\n2. |');
    expect(press('1. a\n   1. x|\n2. b', SHIFT_ENTER)).toBe('1. a\n   1. x\n   2. |\n2. b');
  });

  it('adds another bullet, with the same bullet character', () => {
    expect(press('- one|', SHIFT_ENTER)).toBe('- one\n- |');
    expect(press('* one|', SHIFT_ENTER)).toBe('* one\n* |');
  });

  it('counts on from a number alone on its line, in the style typed', () => {
    expect(press('1|', SHIFT_ENTER)).toBe('1\n2|');
    expect(press('99|', SHIFT_ENTER)).toBe('99\n100|');
    expect(press('1.|', SHIFT_ENTER)).toBe('1.\n2. |');
    expect(press('1)|', SHIFT_ENTER)).toBe('1)\n2) |');
    expect(press('1. |', SHIFT_ENTER)).toBe('1. \n2. |');
    expect(press('Answers:\n1|', SHIFT_ENTER)).toBe('Answers:\n1\n2|');
  });

  it('a longer number with no dot or bracket is a ticket or a year, not a list', () => {
    expect(press('2141|', SHIFT_ENTER)).toBeNull();
    expect(press('2026|', SHIFT_ENTER)).toBeNull();
    expect(press('100|', SHIFT_ENTER)).toBeNull();
    expect(press('100.|', SHIFT_ENTER)).toBe('100.\n101. |');
  });

  it('a number alone is cut like any words when the caret is not behind it', () => {
    expect(press('1|2', SHIFT_ENTER)).toBeNull();
    expect(press('|12', SHIFT_ENTER)).toBeNull();
  });

  it('counts on from the number the caret is on and changes no line above it', () => {
    expect(press('1. yes\n4. no|', SHIFT_ENTER)).toBe('1. yes\n4. no\n5. |');
    expect(press('1.\n4.|', SHIFT_ENTER)).toBe('1.\n4.\n5. |');
    expect(press('1. a\n5.|', SHIFT_ENTER)).toBe('1. a\n5.\n6. |');
    expect(press('01. March|', SHIFT_ENTER)).toBe('01. March\n2. |');
    expect(press('1. a\n   3. x|\n2. b', SHIFT_ENTER)).toBe('1. a\n   3. x\n   4. |\n2. b');
    // Enter tidies the whole list, as it always did
    expect(press('1. yes\n4. no|', ENTER)).toBe('1. yes\n2. no\n3. |');
  });

  it('below it, moves only the numbers the new one runs into', () => {
    expect(press('1. a|\n2. b\n3. c', SHIFT_ENTER)).toBe('1. a\n2. |\n3. b\n4. c');
    expect(press('1. a|\n2. b\n4. d', SHIFT_ENTER)).toBe('1. a\n2. |\n3. b\n4. d');
    expect(press('1. a|\n5. b', SHIFT_ENTER)).toBe('1. a\n2. |\n5. b');
    expect(press('1. a|\n02. March', SHIFT_ENTER)).toBe('1. a\n2. |\n02. March');
    expect(press('1.|\n2.\n3.', SHIFT_ENTER)).toBe('1.\n2. |\n3.\n4.');
    expect(press('1. a|\n2. b\n   2. x\n   more\n3. c', SHIFT_ENTER)).toBe('1. a\n2. |\n3. b\n   2. x\n   more\n4. c');
    expect(press('1. a|\n2. b\n\n3. c', SHIFT_ENTER)).toBe('1. a\n2. |\n3. b\n\n3. c');
    expect(press('1|\n2\n3', SHIFT_ENTER)).toBe('1\n2|\n3\n4');
    expect(press('1|\n2\n500', SHIFT_ENTER)).toBe('1\n2|\n3\n500');
  });

  it('takes the rest of the line along, and replaces a selection first', () => {
    // the space at the cut stays above, so taking the number away gives it back
    expect(press('1. one| two', SHIFT_ENTER)).toBe('1. one \n2. |two');
    expect(press('1. one [two]', SHIFT_ENTER)).toBe('1. one \n2. |');
  });

  it('on an empty item the app added, takes it away and leaves a blank line', () => {
    expect(press('1. one\n2. |', SHIFT_ENTER, [1])).toBe('1. one\n|');
    expect(press('- one\n- |', SHIFT_ENTER, [1])).toBe('- one\n|');
    expect(press('1\n2|', SHIFT_ENTER, [1])).toBe('1\n|');
    expect(press('99\n100|', SHIFT_ENTER, [1])).toBe('99\n|');
    // the user took only the space after it
    expect(press('1. one\n2.|', SHIFT_ENTER, [1])).toBe('1. one\n|');
    // and the next one is a plain new line
    expect(press('1. one\n|', SHIFT_ENTER)).toBeNull();
  });

  it('on any other empty item, counts on: also when nobody knows who typed it', () => {
    expect(press('1. one\n2. |', SHIFT_ENTER)).toBe('1. one\n2. \n3. |');
    expect(press('1. one\n2.|', SHIFT_ENTER)).toBe('1. one\n2.\n3. |');
    expect(press('- one\n- |', SHIFT_ENTER)).toBe('- one\n- \n- |');
    expect(press('1\n2|', SHIFT_ENTER)).toBe('1\n2\n3|');
  });

  it('an empty NESTED item the app added steps out one level first', () => {
    expect(press('1. one\n   1. sub\n   2. |', SHIFT_ENTER, [2])).toBe('1. one\n   1. sub\n2. |');
    expect(press('1. one\n   1. sub\n   2.|', SHIFT_ENTER, [2])).toBe('1. one\n   1. sub\n2. |');
    expect(press('1. one\n   - |', SHIFT_ENTER, [1])).toBe('1. one\n- |');
    // out to the number of the item it was under, and that item keeps it
    expect(press('1. a\n4. b\n   1. x\n   2. |\n5. c', SHIFT_ENTER, [3])).toBe('1. a\n4. b\n   1. x\n5. |\n6. c');
  });

  it('ENTER ends the list on an empty item whoever typed it, as before', () => {
    expect(press('1. one\n2. |', ENTER)).toBe('1. one\n|');
    expect(press('1. |', ENTER)).toBe('|');
  });

  it('is a plain new line inside a fenced code block', () => {
    expect(press('```\n1. one|', SHIFT_ENTER)).toBeNull();
    expect(press('```\n1|', SHIFT_ENTER)).toBeNull();
    expect(press('```\n1\n```\n1|', SHIFT_ENTER)).toBe('```\n1\n```\n1\n2|');
  });
});

/**
 * The box as `FeedView` runs it: each change goes through `marksAfter`, and a
 * delete through the two repairs after it.
 */
class Box {
  text = '';
  caret = 0;
  marks: ListMarks = marksOf('');
  /** the texts before each step of the app's, for Ctrl+Z */
  undo: string[] = [];

  private set(text: string, caret: number, by: 'app' | 'insert' | 'delete', marks?: ListMarks): this {
    this.marks = marks ?? marksAfter(this.marks, this.text, text, by, caret);
    this.undo.push(this.text);
    this.text = text;
    this.caret = caret;
    return this;
  }
  /** a paste is one change, typing is one for each key */
  paste(words: string): this {
    const { text, caret } = this;
    return this.set(text.slice(0, caret) + words + text.slice(caret), caret + words.length, 'insert');
  }
  type(words: string): this {
    for (const ch of words) this.paste(ch);
    return this;
  }
  press(k: ComposerKey): this {
    const edit = composerKeyEdit(this.text, this.caret, this.caret, k, this.marks);
    return edit ? this.set(edit.text, edit.start, 'app', edit.marks) : this.paste('\n');
  }
  /** the text becomes `text` in one change the box did not get from a key */
  replace(text: string, by: 'insert' | 'undo', caret = -1): this {
    this.marks = marksAfter(this.marks, this.text, text, by, caret);
    this.text = text;
    this.caret = text.length;
    return this;
  }
  /** select from `from` to `to` and delete it */
  cut(from: number, to: number): this {
    const { text: before, marks } = this;
    this.set(before.slice(0, from) + before.slice(to), from, 'delete');
    const fix = renumberAfterDelete(before, this.text, this.caret, marks);
    return fix ? this.set(fix.text, fix.start, 'app', fix.marks) : this;
  }
  backspace(times = 1, chars = 1): this {
    for (let n = 0; n < times; n++) this.cut(this.caret - chars, this.caret);
    return this;
  }
  /** delete these words, wherever they are */
  drop(words: string): this {
    const from = this.text.indexOf(words);
    return this.cut(from, from + words.length);
  }
  /** the caret behind the first `words` */
  after(words: string): this {
    this.caret = this.text.indexOf(words) + words.length;
    return this;
  }
  toString(): string {
    return this.text.slice(0, this.caret) + '|' + this.text.slice(this.caret);
  }
}
const box = (): Box => new Box();

describe('Shift+Enter over several keys (issue 2141)', () => {
  it('answers in order, and the number left empty goes', () => {
    const b = box().type('1. first').press(SHIFT_ENTER).type('second').press(SHIFT_ENTER);
    expect(String(b)).toBe('1. first\n2. second\n3. |');
    expect(String(b.press(SHIFT_ENTER))).toBe('1. first\n2. second\n|');
    expect(String(b.press(SHIFT_ENTER))).toBe('1. first\n2. second\n\n|');
  });

  it('a number the user changed stays on its answer', () => {
    const b = box().type('1. yes').press(SHIFT_ENTER).backspace(3).type('4. no').press(SHIFT_ENTER);
    expect(String(b)).toBe('1. yes\n4. no\n5. |');
    // also when he mends a word, or takes the new number away and steps back
    b.after('no').backspace();
    expect(String(b)).toBe('1. yes\n4. n|\n5. ');
    b.after('5. ').backspace(4);
    expect(String(b)).toBe('1. yes\n4. n|');
  });

  it.each(['type', 'paste'] as const)('its own empty number among items the user %sd is still its own', (how) => {
    const b = box()[how]('1. q1');
    // typed with plain breaks, as a list from somewhere else would be
    for (const more of ['\n2. q2', '\n3. q3']) b[how](more);
    b.after('q1').press(SHIFT_ENTER);
    expect(String(b)).toBe('1. q1\n2. |\n3. q2\n4. q3');
    expect(String(b.press(SHIFT_ENTER))).toBe('1. q1\n|\n2. q2\n3. q3');
  });

  it('a whole pasted list, the same', () => {
    const b = box().paste('1. q1\n2. q2\n3. q3').after('q1').press(SHIFT_ENTER).press(SHIFT_ENTER);
    expect(String(b)).toBe('1. q1\n|\n2. q2\n3. q3');
    const dashes = box().paste('- a\n- \n- c').after('a').press(SHIFT_ENTER);
    expect(String(dashes)).toBe('- a\n- |\n- \n- c');
    expect(String(dashes.press(SHIFT_ENTER))).toBe('- a\n|\n- \n- c');
  });

  it('an empty number the user typed counts on, also over one the app had there', () => {
    expect(String(box().type('1.').press(SHIFT_ENTER))).toBe('1.\n2. |');
    const b = box().type('1. a').press(SHIFT_ENTER).backspace(3).type('2. ').press(SHIFT_ENTER);
    expect(String(b)).toBe('1. a\n2. \n3. |');
  });

  it('knows its own number after words there were typed and taken away', () => {
    const b = box().type('1. a').press(SHIFT_ENTER).type('xy').backspace(2).press(SHIFT_ENTER);
    expect(String(b)).toBe('1. a\n|');
  });

  it('knows a number ENTER added too', () => {
    expect(String(box().type('1. a').press(ENTER).press(SHIFT_ENTER))).toBe('1. a\n|');
  });

  it('follows its number when lines come or go above it', () => {
    const b = box().type('Q\n1. a').press(SHIFT_ENTER).after('Q').type('\nR').after('2. ');
    expect(String(b.press(SHIFT_ENTER))).toBe('Q\nR\n1. a\n|');
  });
});

describe('erasing the number the app just added (issue 2141)', () => {
  const middle = (): Box => box().paste('1. q1\n2. q2\n3. q3').after('q1').press(SHIFT_ENTER);

  it('gives the numbers below back, one Backspace at a time or in one go', () => {
    expect(String(middle().backspace(3).type('more'))).toBe('1. q1\nmore|\n2. q2\n3. q3');
    expect(String(middle().backspace(1, 3).type('more'))).toBe('1. q1\nmore|\n2. q2\n3. q3');
    // half erased, nothing has moved yet
    expect(String(middle().backspace(2))).toBe('1. q1\n2|\n3. q2\n4. q3');
    // stepping back to the line above leaves the list as it was
    expect(String(middle().backspace(4))).toBe('1. q1|\n2. q2\n3. q3');
  });

  it('does so with an answer already behind the number', () => {
    const b = middle().type('foo');
    b.after('2. ').backspace(3);
    expect(String(b)).toBe('1. q1\n|foo\n2. q2\n3. q3');
  });

  it('moves back only what adding it moved', () => {
    const b = box().paste('1. a\n2. b\n4. d').after('a').press(SHIFT_ENTER);
    expect(String(b)).toBe('1. a\n2. |\n3. b\n4. d');
    expect(String(b.backspace(3))).toBe('1. a\n|\n2. b\n4. d');
    const far = box().paste('1. a\n5. b').after('a').press(SHIFT_ENTER).backspace(3);
    expect(String(far)).toBe('1. a\n|\n5. b');
  });

  it('in a nested list, and for numbers alone', () => {
    const b = box().paste('1. a\n   1. x\n   2. y\n2. b').after('x').press(SHIFT_ENTER);
    expect(String(b)).toBe('1. a\n   1. x\n   2. |\n   3. y\n2. b');
    expect(String(b.backspace(3))).toBe('1. a\n   1. x\n   |\n   2. y\n2. b');
    const alone = box().paste('1\n2\n3').after('1').press(SHIFT_ENTER);
    expect(String(alone)).toBe('1\n2|\n3\n4');
    expect(String(alone.backspace())).toBe('1\n|\n2\n3');
  });

  it('works for a number ENTER added', () => {
    const b = box().paste('1. q1\n2. q2').after('q1').press(ENTER).backspace(3);
    expect(String(b)).toBe('1. q1\n|\n2. q2');
  });

  it('erasing a number the USER typed changes nothing else', () => {
    const b = box().paste('1. q1\n2. q2\n3. q3').after('2. ').backspace(3);
    expect(String(b)).toBe('1. q1\n|q2\n3. q3');
    // his own over the app's: the numbers went back when the app's went
    const over = middle().backspace(3).type('2. ').backspace(3);
    expect(String(over)).toBe('1. q1\n|\n2. q2\n3. q3');
  });

  it('stepping all the way back never closes up over numbers the user chose', () => {
    for (const list of ['1. yes\n4. no', '1. a\n2. b\n4. d', '1. a\n01. b', '1. yes\n3. no', '1. a\n5. b\n6. c']) {
      const b = box().paste(list);
      b.caret = list.indexOf('\n');
      b.press(SHIFT_ENTER);
      const { text, caret, marks } = b;
      expect(b.backspace(4).text, list).toBe(list);
      // or the whole new line selected and deleted, from either end
      Object.assign(b, { text, caret, marks });
      expect(b.cut(caret - 4, caret).text, list).toBe(list);
      Object.assign(b, { text, caret, marks });
      expect(b.cut(caret - 3, caret + 1).text, list).toBe(list);
    }
  });

  it('a digit erased and typed again changes nothing below', () => {
    for (const enter of [SHIFT_ENTER, ENTER]) {
      const b = box().paste('1. q1\n2. q2\n3. q3').after('q1').press(enter).type('foo').after('\n2').backspace();
      expect(String(b)).toBe('1. q1\n|. foo\n3. q2\n4. q3');
      expect(String(b.type('2'))).toBe('1. q1\n2|. foo\n3. q2\n4. q3');
    }
    // in a nested list too, where the rest looks like a continuation line
    const b = box().paste('1. a\n   1. x\n   2. y').after('x').press(SHIFT_ENTER).type('foo').after('   2');
    expect(String(b.backspace())).toBe('1. a\n   1. x\n   |. foo\n   3. y');
    // and once the dot goes as well, the number is gone
    b.caret++;
    expect(String(b.backspace())).toBe('1. a\n   1. x\n   | foo\n   2. y');
  });

  it('two added, both erased: in either order the numbers end as they were', () => {
    const two = (): Box => middle().type('x').press(SHIFT_ENTER).type('y');
    expect(String(two())).toBe('1. q1\n2. x\n3. y|\n4. q2\n5. q3');
    expect(two().after('\n3. ').backspace(3).after('\n2. ').backspace(3).text).toBe('1. q1\nx\ny\n2. q2\n3. q3');
    const first = two().after('\n2. ').backspace(3);
    // the 3 is the app's too: it goes down with the numbers below it (issue 2234)
    expect(first.text).toBe('1. q1\nx\n2. y\n3. q2\n4. q3');
    expect(first.after('\n2. ').backspace(3).text).toBe('1. q1\nx\ny\n2. q2\n3. q3');
  });

  it.each([
    ['Shift+Enter', SHIFT_ENTER],
    ['Enter', ENTER],
  ])('the items %s added further down go back too, in a list in order (issue 2187)', (_name, k) => {
    const later = (): Box => box().paste('1. a\n2. b\n3. c').after('a').press(k).type('n').after('c').press(k).type('m');
    expect(later().text).toBe('1. a\n2. n\n3. b\n4. c\n5. m');
    expect(later().after('\n2. ').backspace(3).text).toBe('1. a\nn\n2. b\n3. c\n4. m');
    // also one added behind that one, and one put in between them
    const more = later().press(k).type('o').after('c').press(k).type('p');
    expect(more.text).toBe('1. a\n2. n\n3. b\n4. c\n5. p\n6. m\n7. o');
    more.after('\n2. ').backspace(3);
    expect(more.text).toBe('1. a\nn\n2. b\n3. c\n4. p\n5. m\n6. o');
    // and the one in between still knows what it moved
    expect(more.after('\n4. ').backspace(3).text).toBe('1. a\nn\n2. b\n3. c\np\n4. m\n5. o');
  });

  it('and still after an item between them was deleted (issue 2187)', () => {
    const b = box().paste('1. a\n2. b').after('a').press(SHIFT_ENTER).type('n').after('b');
    b.press(SHIFT_ENTER).type('m').press(SHIFT_ENTER).type('o').drop('4. m\n');
    expect(b.text).toBe('1. a\n2. n\n3. b\n4. o');
    expect(b.after('\n2. ').backspace(3).text).toBe('1. a\nn\n2. b\n3. o');
  });

  it('but not a number the user typed or chose further down (issue 2187)', () => {
    const typed = middle().type('n').after('q3').paste('\n').type('5. m').press(SHIFT_ENTER).type('o');
    expect(typed.after('\n2. ').backspace(3).text).toBe('1. q1\nn\n2. q2\n3. q3\n5. m\n6. o');
    // one the app added, and the user wrote over
    const over = middle().type('n').after('q3').press(SHIFT_ENTER).type('m').after('\n5').backspace().type('7');
    expect(over.after('\n2. ').backspace(3).text).toBe('1. q1\nn\n2. q2\n3. q3\n7. m');
    const chosen = box().paste('1. a\n2. b\n4. d').after('a').press(SHIFT_ENTER).type('n').after('d').press(SHIFT_ENTER);
    expect(chosen.type('m').after('\n2. ').backspace(3).text).toBe('1. a\nn\n2. b\n4. d\n5. m');
  });

  it('a number being erased stays as it is until it is gone, and no word loses a letter (issue 2187)', () => {
    const eight = Array.from('abcdefgh', (word, k) => `${k + 1}. ${word}`).join('\n');
    const b = box().paste(eight).after('g').press(SHIFT_ENTER).type('x').press(SHIFT_ENTER).type('y');
    const seven = eight.slice(0, -'\n8. h'.length);
    const { text, caret, marks } = b;
    // half erased, it moves nothing
    expect(String(b.after('\n10. ').backspace())).toBe(`${seven}\n8. x\n9. y\n10.|h`);
    expect(String(b.backspace(3))).toBe(`${seven}\n8. x\n9. y\n|h`);
    expect(b.after('\n8. ').backspace(3).text).toBe(`${seven}\nx\n8. y\nh`);
    expect(b.after('\n8. ').backspace(3).text).toBe(`${seven}\nx\ny\nh`);
    // the 8 first: 9 and 10 go down with it, and the 10 loses a digit (issue 2234)
    Object.assign(b, { text, caret, marks });
    b.after('\n8. ').backspace(3);
    expect(b.text).toBe(`${seven}\nx\n8. y\n9. h`);
    expect(String(b.after('\n9. ').backspace())).toBe(`${seven}\nx\n8. y\n9.|h`);
    expect(String(b.backspace(2))).toBe(`${seven}\nx\n8. y\n|h`);
    expect(b.after('\n8. ').backspace(3).text).toBe(`${seven}\nx\ny\nh`);
  });

  it('one of its own further down does, in a list with chosen numbers too, and the 4 is a 4 again (issue 2234)', () => {
    const b = box().paste('1. a\n2. b\n4. d').after('a').press(SHIFT_ENTER).type('n').after('b').press(SHIFT_ENTER);
    expect(b.type('m').text).toBe('1. a\n2. n\n3. b\n4. m\n5. d');
    expect(b.after('\n2. ').backspace(3).text).toBe('1. a\nn\n2. b\n3. m\n4. d');
    expect(b.after('\n3. ').backspace(3).text).toBe('1. a\nn\n2. b\nm\n4. d');
  });

  it('not a nested one, that counted on from a number alone and not from the one it is under (issue 2187)', () => {
    const b = box().paste('1. a\n2. b\n   0.').after('a').press(SHIFT_ENTER).type('n').after('   0.').press(SHIFT_ENTER);
    expect(b.type('m').text).toBe('1. a\n2. n\n3. b\n   0.\n   1. m');
    expect(b.after('\n2. ').backspace(3).text).toBe('1. a\nn\n2. b\n   0.\n   1. m');
  });

  it('the line of an added item deleted above a gap: the numbers below the gap go back (issue 2187)', () => {
    const two = (): Box => {
      const b = box().paste('1. a\n2. b\n3. c').after('a').press(SHIFT_ENTER).type('n').press(SHIFT_ENTER).type('m');
      return b.after('\n3. ').backspace(3);
    };
    expect(two().text).toBe('1. a\n2. n\nm\n3. b\n4. c');
    expect(two().drop('2. n\n').text).toBe('1. a\nm\n2. b\n3. c');
    expect(two().drop('\n2. n').text).toBe('1. a\nm\n2. b\n3. c');
    expect(two().after('2. n').backspace(5).text).toBe('1. a\nm\n2. b\n3. c');
  });

  it('two added, the line of the first deleted: the numbers go back once for each (issue 2187)', () => {
    const b = box().paste('7. a\n8.\n9. x').after('a').press(SHIFT_ENTER).type('p').after('\n9.').press(SHIFT_ENTER).type('q');
    expect(b.text).toBe('7. a\n8. p\n9.\n10. q\n11. x');
    expect(b.after('p').backspace('\n8. p'.length).text).toBe('7. a\n8.\n9. q\n10. x');
    expect(b.after('q').backspace().text).toBe('7. a\n8.\n9. \n10. x');
    expect(b.backspace('\n9. '.length).text).toBe('7. a\n8.\n9. x');
  });

  it('an item of the user deleted after numbers went back takes nothing off the rest (issue 2187)', () => {
    const b = box().paste('1. a\n2. b\n3. c\n4. d').after('a').press(SHIFT_ENTER).type('x');
    b.after('b').press(SHIFT_ENTER).type('p').press(SHIFT_ENTER).type('q').after('\n4. ').backspace(3).drop('2. x\n');
    expect(b.text).toBe('1. a\n2. b\np\n3. q\n4. c\n5. d');
    expect(b.drop('4. c\n').text).toBe('1. a\n2. b\np\n3. q\n4. d');
    expect(b.drop('3. q\n').text).toBe('1. a\n2. b\np\n3. d');
  });

  it('nor the number above a nested one that is alone on its line (issue 2187)', () => {
    const list = '   7) a\n   7.';
    const b = box().paste(list).press(SHIFT_ENTER).type('p').press(SHIFT_ENTER).type('q');
    expect(b.text).toBe('   7) a\n   7.\n   8. p\n   9. q');
    expect(b.after('p').backspace('\n   8. p'.length).after('q').backspace('\n   9. q'.length).text).toBe(list);
  });

  it('never changes a number the user has typed since', () => {
    const b = box().paste('1. a\n2. b').after('a').press(SHIFT_ENTER).type('x').drop('\n3. b');
    b.after('x').type('\n3. mine').after('\n2. ').backspace(3);
    expect(b.text).toBe('1. a\nx\n3. mine');
    // his own number below stays, the others go back
    const c = middle().after('4').backspace().type('7').after('\n2. ').backspace(3);
    expect(c.text).toBe('1. q1\n\n2. q2\n7. q3');
  });

  it('taking away indentation only is not erasing the number', () => {
    const less = (b: Box): string | undefined => {
      const text = b.text.replace('\n   2. \n', '\n  2. \n');
      return renumberAfterDelete(b.text, text, b.caret - 4, b.marks)?.text;
    };
    const chosen = box().paste('1. a\n   1. x\n   2. y\n   4. z').after('x').press(SHIFT_ENTER);
    expect(chosen.text).toBe('1. a\n   1. x\n   2. \n   3. y\n   4. z');
    expect(less(chosen)).toBeUndefined();
    // a list in order is put in order for its new depth, as before the issue
    const tidy = box().paste('1. a\n   1. x\n   2. y').after('x').press(SHIFT_ENTER);
    expect(less(tidy)).toBe('1. a\n   1. x\n  1. \n   1. y');
  });
});

describe('erasing a number the app added closes the gap below it (issue 2234)', () => {
  /** `1. a` typed, and a number of the app's for each word after it */
  const typed = (words: string, k: ComposerKey = SHIFT_ENTER): Box => {
    const [first, ...rest] = words.split(' ');
    const b = box().type('1. ' + first);
    for (const word of rest) b.press(k).type(word);
    return b;
  };
  /** Backspace over the number `marker`, from behind it */
  const erase = (b: Box, marker: string): Box => b.after('\n' + marker + ' ').backspace(marker.trim().length + 1);

  it.each([
    ['Shift+Enter', SHIFT_ENTER],
    ['Enter', ENTER],
  ])('the numbers %s gave below it go down by one', (_name, k) => {
    expect(String(erase(typed('a b c d', k), '3.'))).toBe('1. a\n2. b\n|c\n3. d');
    expect(String(erase(typed('a b c d e f', k), '3.'))).toBe('1. a\n2. b\n|c\n3. d\n4. e\n5. f');
    expect(String(erase(typed('a b c d', k), '2.'))).toBe('1. a\n|b\n2. c\n3. d');
  });

  it('as soon as the number has gone, and not before', () => {
    const b = typed('a b c d').after('\n3. ').backspace(2);
    expect(String(b)).toBe('1. a\n2. b\n3|c\n4. d');
    expect(String(b.backspace())).toBe('1. a\n2. b\n|c\n3. d');
  });

  it('one after the other, in any order', () => {
    expect(erase(erase(typed('a b c d e'), '2.'), '2.').text).toBe('1. a\nb\nc\n2. d\n3. e');
    expect(erase(erase(typed('a b c d e'), '4.'), '2.').text).toBe('1. a\nb\n2. c\nd\n3. e');
    expect(erase(erase(typed('a b c d e'), '2.'), '3.').text).toBe('1. a\nb\n2. c\nd\n3. e');
  });

  it('erased at the end of the list, nothing else changes', () => {
    expect(erase(typed('a b c'), '3.').text).toBe('1. a\n2. b\nc');
  });

  it('by Shift+Enter on the number while it is empty, too', () => {
    const b = typed('a b x d').after('\n3. x').backspace();
    expect(String(b.press(SHIFT_ENTER))).toBe('1. a\n2. b\n|\n3. d');
  });

  it('over ten, where a number gets shorter', () => {
    const b = typed('a b c d e f g h i j k');
    expect(erase(b, '9.').text.split('\n').slice(7)).toEqual(['8. h', 'i', '9. j', '10. k']);
  });

  it('a number the user typed stays as it is, and so does what was counted on from it', () => {
    const b = typed('a b c d').type('\n5. his').press(SHIFT_ENTER).type('more');
    expect(erase(b, '3.').text).toBe('1. a\n2. b\nc\n3. d\n5. his\n6. more');
    // right below the erased one
    const near = typed('a b c').type('\n4. his').press(SHIFT_ENTER).type('more');
    expect(erase(near, '3.').text).toBe('1. a\n2. b\nc\n4. his\n5. more');
    // one of the app's that he wrote over
    const over = typed('a b c d e').after('\n4').backspace().type('7');
    expect(erase(over, '3.').text).toBe('1. a\n2. b\nc\n7. d\n5. e');
  });

  it('and it stays so whatever he does to the list next', () => {
    const b = erase(typed('a b c d').type('\n5. his'), '3.');
    expect(b.after('his').backspace().text).toBe('1. a\n2. b\nc\n3. d\n5. hi');
    expect(b.after('3. d').backspace().text).toBe('1. a\n2. b\nc\n3. \n5. hi');
  });

  it('one below a number he wrote over is still the one below the next', () => {
    const b = typed('a b c d').after('\n2').backspace().type('7');
    expect(erase(b, '3.').text).toBe('1. a\n7. b\nc\n3. d');
  });

  it('a nested number: only the ones beside it, and none of the list around it', () => {
    const b = box().paste('1. a\n   1. x').press(SHIFT_ENTER).type('y').press(SHIFT_ENTER).type('z').paste('\n2. b');
    expect(erase(b, '   2.').text).toBe('1. a\n   1. x\n   y\n   2. z\n2. b');
  });

  it('nested and indented lines below it keep their own', () => {
    const b = typed('a b c').press(SHIFT_ENTER).press(TAB).type('x').press(SHIFT_ENTER).type('y');
    b.paste('\n   more words').paste('\n4. d');
    expect(b.text).toBe('1. a\n2. b\n3. c\n   1. x\n   2. y\n   more words\n4. d');
    // the 4 is the user's here
    expect(erase(b, '2.').text).toBe('1. a\nb\n2. c\n   1. x\n   2. y\n   more words\n4. d');
    // and here the app's
    const own = box().paste('1. a').press(SHIFT_ENTER).type('b').press(SHIFT_ENTER).type('d').after('b').paste('\n   - x\n   more');
    expect(erase(own, '2.').text).toBe('1. a\nb\n   - x\n   more\n2. d');
  });

  it('in a list with numbers the user chose, the same: his stay, the ones that were given close up', () => {
    const b = typed('yes').type('\n4. no').press(SHIFT_ENTER).type('x').press(SHIFT_ENTER).type('y').type('\n9. his');
    expect(erase(b, '5.').text).toBe('1. yes\n4. no\nx\n5. y\n9. his');
  });

  it('there a number of his that had made room for one that goes down has its own back', () => {
    const b = box().paste('1. a\n2. b\n4. d').after('a').press(SHIFT_ENTER).type('n').press(SHIFT_ENTER).type('m');
    expect(b.text).toBe('1. a\n2. n\n3. m\n4. b\n5. d');
    expect(erase(b, '2.').text).toBe('1. a\nn\n2. m\n3. b\n4. d');
    expect(erase(b, '2.').text).toBe('1. a\nn\nm\n2. b\n4. d');
  });

  it('but there a whole line taken away changes no number, as before', () => {
    const b = typed('yes').type('\n4. no').press(SHIFT_ENTER).type('x').press(SHIFT_ENTER).type('y');
    expect(b.drop('5. x\n').text).toBe('1. yes\n4. no\n6. y');
    // nor with the number he chose below it
    const below = typed('a b c d e').type('\n9. h');
    expect(below.drop('3. c\n').text).toBe('1. a\n2. b\n4. d\n5. e\n9. h');
  });

  it.each([
    ['Shift+Enter', SHIFT_ENTER],
    ['Enter', ENTER],
  ])('an item %s adds above a plain line in the list makes room below it too: no number is there twice', (_name, k) => {
    const b = erase(typed('a b c d e'), '3.').after('a').press(k).type('n');
    expect(b.text).toBe('1. a\n2. n\n3. b\nc\n4. d\n5. e');
    expect(erase(b, '2.').text).toBe('1. a\nn\n2. b\nc\n3. d\n4. e');
    // with more written under it, and right above it
    const more = erase(typed('a b c d'), '3.').after('\nc').type('\nmore').after('b').press(k).type('n');
    expect(more.text).toBe('1. a\n2. b\n3. n\nc\nmore\n4. d');
    // and in a list that was pasted
    const his = box().paste('1. a\n2. b\n3. c').after('a').press(SHIFT_ENTER).type('x');
    expect(erase(his, '2.').after('a').press(k).type('n').text).toBe('1. a\n2. n\nx\n3. b\n4. c');
  });

  it('nor is one with an indented plain line in the middle, or put in order by Tab below a plain one', () => {
    const b = box().paste('1. a\n   1. x\n2. b\n3. c').after('x').press(SHIFT_ENTER).type('n');
    erase(b, '   2.').after('b').press(SHIFT_ENTER).type('m');
    expect(erase(b, '3.').text).toBe('1. a\n   1. x\n   n\n2. b\nm\n3. c');
    expect(b.after('1. a').press(ENTER).type('p').text).toBe('1. a\n2. p\n   1. x\n   n\n3. b\nm\n4. c');
    const tab = erase(typed('a b c d e f'), '3.').after('e').press(TAB);
    expect(tab.text).toBe('1. a\n2. b\nc\n3. d\n   1. e\n4. f');
    expect(erase(tab, '2.').text).toBe('1. a\nb\nc\n2. d\n   1. e\n3. f');
  });

  it('but not below a plain line of his own: what is there is another list', () => {
    for (const k of [SHIFT_ENTER, ENTER]) {
      const b = box().paste('1. a\nThen:\n2. b').after('a').press(k).type('n');
      expect(b.text).toBe('1. a\n2. n\nThen:\n2. b');
    }
  });

  it.each([
    ['Shift+Enter', SHIFT_ENTER],
    ['Enter', ENTER],
  ])('nor in code or in another list that comes under it (%s)', (_name, k) => {
    const fence = '```\n3. code\n4. more\n```';
    const code = typed('a b').press(SHIFT_ENTER).backspace(3).type(fence).after('a').press(k).type('n');
    expect(code.text).toBe('1. a\n2. n\n3. b\n' + fence);
    const old = typed('a b c d').after('b').paste('\n\nOld list:\n3. x\n4. y').after('a').press(k).type('n');
    expect(old.text).toBe('1. a\n2. n\n3. b\n\nOld list:\n3. x\n4. y\n4. c\n5. d');
    const next = typed('a').press(SHIFT_ENTER).press(SHIFT_ENTER).type('Part 2:\n2. x\n3. y').after('a').press(k).type('n');
    expect(next.text).toBe('1. a\n2. n\nPart 2:\n2. x\n3. y');
  });

  it('also once the line right above the plain one was deleted', () => {
    for (const k of [SHIFT_ENTER, ENTER]) {
      const b = erase(typed('a b c d'), '3.').drop('2. b\n').after('a').press(k).type('n');
      expect(b.text).toBe('1. a\n2. n\nc\n3. d');
    }
  });

  it('a list of its own further down stays as it is, and in order', () => {
    const b = typed('a b c').paste('\n\n4. h\n5. m\n6. z');
    expect(erase(b, '2.').text).toBe('1. a\nb\n2. c\n\n4. h\n5. m\n6. z');
    expect(b.drop('5. m\n').text).toBe('1. a\nb\n2. c\n\n4. h\n5. z');
  });

  it('numbers put in order by Tab, Shift+Tab or Enter close up too', () => {
    const there = typed('a b c d').after('c').press(TAB).press(SHIFT_TAB);
    expect(there.text).toBe('1. a\n2. b\n3. c\n4. d');
    expect(erase(there, '2.').text).toBe('1. a\nb\n2. c\n3. d');
    // out of a nested list with Enter on its empty item
    const out = typed('a b', ENTER).press(ENTER).press(TAB).type('x').press(ENTER).press(ENTER).type('c').press(ENTER).type('d');
    expect(out.text).toBe('1. a\n2. b\n   1. x\n3. c\n4. d');
    expect(erase(out, '2.').text).toBe('1. a\nb\n   1. x\n2. c\n3. d');
    // another first number, and Enter puts the rest in order
    const five = typed('a b c d').replace('5. a\n2. b\n3. c\n4. d', 'insert', 1).after('d').press(ENTER).type('e');
    expect(five.text).toBe('5. a\n6. b\n7. c\n8. d\n9. e');
    expect(erase(five, '7.').text).toBe('5. a\n6. b\nc\n7. d\n8. e');
  });

  it('one that Shift+Tab took to another depth is not up for what it left', () => {
    const b = box().paste('1. a\n2. x\n3. y').after('x').press(TAB).after('y').press(TAB).after('x');
    b.press(SHIFT_ENTER).type('n').after('y').press(SHIFT_TAB);
    expect(b.text).toBe('1. a\n   1. x\n   2. n\n2. y');
    expect(erase(b, '   2.').text).toBe('1. a\n   1. x\n   n\n2. y');
  });

  it('once Ctrl+Z has brought the numbers back, the next Backspace leaves them', () => {
    const b = typed('a b c dd').after('\n3. ').backspace(2);
    const { text, marks } = b;
    // as the box remembers it: what is known once the 3 has gone, and nothing below has moved
    b.text = '1. a\n2. b\nc\n4. dd';
    b.marks = marksAfterUndo(marksAfter(marks, text, b.text, 'delete', '1. a\n2. b\n'.length));
    expect(b.after('dd').backspace().text).toBe('1. a\n2. b\nc\n4. d');
    // what was up for another one still is
    expect(erase(b, '2.').text).toBe('1. a\nb\nc\n3. d');
  });

  it('a nested line taken away first is not mistaken for the number that comes to its place', () => {
    const list = '2. a\n7. b\n   7. x\n8. c';
    const b = box().paste(list).after('b').press(SHIFT_ENTER).type('n').after('x').press(SHIFT_ENTER).type('m');
    expect(b.text).toBe('2. a\n7. b\n8. n\n   7. x\n   8. m\n9. c');
    expect(b.drop('   8. m\n').drop('8. n\n').text).toBe(list);
  });

  it('a gap that was there before stays', () => {
    const b = box().paste('1. a\n2. x\n3. y\n4. c\n9. d').after('a').press(SHIFT_ENTER).type('b');
    b.drop('3. x\n').drop('4. y\n').after('a').press(SHIFT_ENTER).type('n');
    expect(b.text).toBe('1. a\n2. n\n3. b\n5. c\n9. d');
    expect(erase(b, '2.').text).toBe('1. a\nn\n2. b\n5. c\n9. d');
  });

  it('numbers wait while one that was counted on from a number he typed is above them: no number is there twice', () => {
    const b = box().paste('1. a\n2. b\n3. c').after('a').press(SHIFT_ENTER).type('n');
    b.after('\n3').backspace().type('3').after('b').press(SHIFT_ENTER).type('m');
    expect(b.text).toBe('1. a\n2. n\n3. b\n4. m\n5. c');
    expect(erase(b, '2.').text).toBe('1. a\nn\n3. b\n4. m\n5. c');
    expect(erase(b, '4.').text).toBe('1. a\nn\n3. b\nm\n3. c');
  });

  it('a number he took a digit off is his: what was counted on from it stays, and none goes below 1', () => {
    const b = typed('a b c d e f g h i j').after('\n1').backspace().after('j').press(SHIFT_ENTER);
    expect(b.text.split('\n').slice(8)).toEqual(['9. i', '0. j', '1. ']);
    expect(erase(b, '0.').text.split('\n').slice(8)).toEqual(['9. i', 'j', '1. ']);
  });

  it('bullets have no number to close up', () => {
    const b = box().type('- a').press(SHIFT_ENTER).type('b').press(SHIFT_ENTER).type('c');
    expect(erase(b, '-').text).toBe('- a\nb\n- c');
  });
});

describe('Shift+Enter and then taking it back gives exactly what was there (issue 2141)', () => {
  // the same lists on every run: skipped, repeated and padded numbers, nested
  // items, bullets, blank lines, numbers alone, plain words
  let seed = 2141;
  const rnd = (n: number): number => {
    seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((seed / 0x80000000) * n);
  };
  const pick = (xs: string[]): string => xs[rnd(xs.length)];
  const list = (): string => {
    let n = rnd(4);
    const lines: string[] = [];
    for (let k = 1 + rnd(6); k > 0; k--) {
      n += pick(['1', '1', '1', '1', '0', '2', '5']).charCodeAt(0) - 48;
      const marker = pick([`${n}. `, `${n}. `, `${n}. `, `${n}. `, `${n}) `, `0${n}. `, `${n}.`, `${n}`, '- ', '']);
      lines.push(pick(['', '', '', '   ']) + marker + pick(['a', 'two words', '', '3. x']));
    }
    return lines.join('\n');
  };
  /** a box with a random list after Shift+Enter at `at`, or null when the key is not ours */
  const added = (text: string, at: number): Box | null => {
    const b = box().paste(text);
    b.caret = at;
    return composerKeyEdit(text, at, at, SHIFT_ENTER, b.marks) ? b.press(SHIFT_ENTER) : null;
  };

  it('by Backspace one at a time, by deleting the new line, and by Ctrl+Z', () => {
    let tried = 0;
    for (let n = 0; n < 4000; n++) {
      const text = list();
      const at = rnd(2) ? rnd(text.length + 1) : (text + '\n').indexOf('\n', rnd(text.length + 1));
      const b = added(text, at);
      if (!b) continue;
      tried++;
      const { text: after, caret, marks, undo } = b;
      const put = caret - (after.lastIndexOf('\n', caret - 1) + 1) + 1;
      const why = JSON.stringify([text, at, after]);
      expect(undo[undo.length - 1], why).toBe(text);
      expect(b.backspace(put).text, why).toBe(text);
      Object.assign(b, { text: after, caret, marks });
      expect(b.cut(caret - put, caret).text, why).toBe(text);
      if (after[caret] !== '\n') continue;
      Object.assign(b, { text: after, caret, marks });
      expect(b.cut(caret - put + 1, caret + 1).text, why).toBe(text);
    }
    expect(tried).toBeGreaterThan(1500);
  });

  it('two of them, taken back in either order', () => {
    let tried = 0;
    for (let n = 0; n < 4000; n++) {
      const text = list();
      const b = added(text, (text + '\n').indexOf('\n', rnd(text.length + 1)));
      if (!b) continue;
      const firstEnd = b.type('P').caret;
      if (rnd(2)) b.caret = (b.text + '\n').indexOf('\n', rnd(b.text.length + 1));
      const edit = composerKeyEdit(b.text, b.caret, b.caret, SHIFT_ENTER, b.marks);
      if (!edit?.text.includes('P') || edit.text.split('\n').length === b.text.split('\n').length) continue;
      b.press(SHIFT_ENTER).type('Q');
      if (!/^ *(\d+[.)]?|-) ?P$/m.test(b.text) || !/^ *(\d+[.)]?|-) ?Q$/m.test(b.text)) continue;
      tried++;
      const why = JSON.stringify([text, firstEnd, b.text]);
      for (const word of rnd(2) ? ['P', 'Q'] : ['Q', 'P']) {
        b.after(word);
        b.backspace(b.caret - b.text.lastIndexOf('\n', b.caret - 1));
      }
      expect(b.text, why).toBe(text);
    }
    expect(tried).toBeGreaterThan(1500);
  });

  /** delete the whole line `word` is on, or erase it key by key from its end */
  const takeAway = (b: Box, word: string, byKey: boolean): void => {
    const end = b.text.indexOf(word) + word.length;
    const from = b.text.lastIndexOf('\n', end - 1) + 1;
    b.caret = end;
    // counted by lines: numbers below lose a digit on the way
    const count = b.text.split('\n').length;
    if (byKey && from > 0) while (b.text.split('\n').length === count) b.backspace();
    else if (end < b.text.length) b.cut(from, end + 1);
    else b.cut(Math.max(from - 1, 0), end);
  };
  const NAME = ' @Bob';
  /** what the app put in between is no part of what is compared */
  const plain = (text: string): string => text.replaceAll(NAME, '');
  const chosenLines = (b: Box): number => b.marks.lists.filter((l) => l?.chosen).length;
  /**
   * Behind one of `words`: a name the app puts in, or a paste that is undone or
   * deleted again. False when the paste put chosen numbers in order: from there
   * on it is a list in order, and no longer what the test is about.
   */
  const passing = (b: Box, words: readonly string[]): boolean => {
    const { text, caret } = b.after(pick([...words]));
    const chosen = chosenLines(b);
    if (!rnd(3)) {
      b.replace(text.slice(0, caret) + NAME + text.slice(caret), 'insert', rnd(2) ? -1 : caret + NAME.length);
      return true;
    }
    const junk = pick(['p\n9. q', '\n9. q\n2. r', '\n1. q', '\n04. z', ' and\nplain', '\n\n7. far', '\n- dot']);
    b.paste(junk);
    if (chosenLines(b) < chosen) return false;
    if (rnd(2)) b.replace(text, 'undo', rnd(2) ? -1 : caret);
    else b.cut(caret, caret + junk.length);
    return true;
  };
  const shuffled = (words: string[]): string[] => {
    const left = [...words];
    return words.map(() => left.splice(rnd(left.length), 1)[0]);
  };

  it('a list in order stays in order, whatever was added and in whatever order it is deleted', () => {
    // told apart from the code under test: the items by depth, numbered by counting
    type Line = { nested: boolean; word: string };
    const written = (lines: Line[]): string => {
      let top = 0;
      let sub = 0;
      return lines
        .map(({ nested, word }) => {
          sub = nested ? sub + 1 : 0;
          return nested ? `   ${sub}. ${word}` : `${++top}.${word && ' ' + word}`;
        })
        .join('\n');
    };
    let deleted = 0;
    let passed = 0;
    for (let n = 0; n < 1500; n++) {
      let words = 0;
      const lines: Line[] = [];
      // one in three is begun under a number alone on its line, filled in later or never
      if (n % 3 === 0) lines.push({ nested: false, word: '' });
      else for (let k = 1 + rnd(6); k > 0; k--) lines.push({ nested: lines.length > 0 && !rnd(3), word: `w${words++}.` });
      const b = box().paste(written(lines));
      const why = [b.text];
      for (let step = 0; step < 10; step++) {
        const at = rnd(lines.length);
        const { nested, word } = lines[at];
        const known = lines.flatMap((l) => l.word || []);
        const op = rnd(9);
        if (op === 8) {
          if (known.length > 0) passing(b, known);
          passed++;
        } else if (word === '') {
          b.after('1.');
          const added = { nested, word: `w${words++}.` };
          if (op < 6) b.press(SHIFT_ENTER).type(added.word);
          else b.type(' ' + added.word);
          lines.splice(op < 6 ? 1 : 0, op < 6 ? 0 : 1, added);
        } else if (op < 4) {
          const added = { nested, word: `w${words++}.` };
          b.after(word);
          while (b.text.startsWith(NAME, b.caret)) b.caret += NAME.length;
          b.press(rnd(2) ? ENTER : SHIFT_ENTER).type(added.word);
          lines.splice(at + 1, 0, added);
        } else if (lines.length > 1 && (nested || !lines[at + 1]?.nested)) {
          takeAway(b, b.text.split('\n').find((l) => l.includes(word))!, rnd(2) === 0);
          lines.splice(at, 1);
          deleted++;
        }
        why.push(b.text);
        // the message only when it is needed: it is most of the time this takes
        const want = written(lines);
        if (plain(b.text) !== want) expect(plain(b.text), JSON.stringify(why)).toBe(want);
      }
    }
    expect(passed).toBeGreaterThan(1000);
    expect(deleted).toBeGreaterThan(2500);
  });

  it('a list in order, and the numbers the app added erased by hand, in any order (issue 2187)', () => {
    // told apart from the code under test: whether a line was added, and the numbers by counting
    type Line = { nested: boolean; word: string; added: boolean; plain?: true };
    const written = (lines: Line[]): string => {
      let top = 0;
      let sub = 0;
      return lines
        .map(({ nested, word, plain }) => {
          if (!nested) sub = 0;
          if (plain) return (nested ? '   ' : '') + word;
          return nested ? `   ${++sub}. ${word}` : `${++top}. ${word}`;
        })
        .join('\n');
    };
    let gaps = 0;
    for (let n = 0; n < 1500; n++) {
      let words = 0;
      const lines: Line[] = [];
      for (let k = 1 + rnd(5); k > 0; k--) {
        lines.push({ nested: lines.length > 0 && !rnd(4), word: `w${words++}.`, added: false });
      }
      const b = box().paste(written(lines));
      const why = [b.text];
      for (let step = 2 + rnd(6); step > 0; step--) {
        const at = rnd(lines.length);
        const { nested, word } = lines[at];
        if (rnd(5) > 0) {
          const added = { nested, word: `w${words++}.`, added: true };
          b.after(word).press(rnd(3) ? SHIFT_ENTER : ENTER).type(added.word);
          lines.splice(at + 1, 0, added);
        } else if (lines.length > 1 && (nested || !lines[at + 1]?.nested)) {
          takeAway(b, b.text.split('\n').find((l) => l.includes(word))!, false);
          lines.splice(at, 1);
        }
        why.push(b.text);
      }
      /** Backspace over the number, from in front of the words */
      const erase = ({ word }: Line): void => {
        b.after(word).caret -= word.length;
        b.backspace(/\d+\. $/.exec(b.text.slice(0, b.caret))![0].length);
        why.push(b.text);
      };
      for (const word of shuffled(lines.filter((l) => l.added).map((l) => l.word))) {
        const line = lines.find((l) => l.word === word)!;
        const at = lines.indexOf(line);
        const below = lines.slice(at + 1);
        const out = below.findIndex((l) => l.nested !== line.nested && !l.nested);
        if (below.slice(0, out < 0 ? undefined : out).some((l) => l.nested === line.nested && !l.plain)) gaps++;
        erase(line);
        line.plain = true;
        // no gap after any of them (issue 2234): it counts as if that number never was
        const want = written(lines);
        if (b.text !== want) expect(b.text, JSON.stringify(why)).toBe(want);
      }
    }
    expect(gaps).toBeGreaterThan(1000);
  });

  it('with lines the user types among them: a number that was given never stays behind, one he typed never changes (issue 2234)', () => {
    type Seen = { word: string; num: number; next: boolean };
    /** each numbered line, and whether its number is the one after that of the line above it at its depth */
    const read = (text: string): Seen[] => {
      const above = new Map<number, number>();
      return text.split('\n').flatMap((l) => {
        const m = /^( *)(\d+)\. (\w+\.)$/.exec(l);
        if (!m) return [];
        const depth = m[1].length;
        for (const d of above.keys()) if (d > depth) above.delete(d);
        const num = Number(m[2]);
        const next = above.get(depth) === num - 1;
        above.set(depth, num);
        return [{ word: m[3], num, next }];
      });
    };
    let closed = 0;
    let stayed = 0;
    for (let n = 0; n < 2000; n++) {
      let words = 0;
      let num = 0;
      const start = Array.from({ length: 1 + rnd(4) }, (_, k) => {
        if (k > 0 && !rnd(5)) return `   1. u${words++}.`;
        num += rnd(4) ? 1 : 3;
        return `${num}. u${words++}.`;
      });
      const typed = new Map(start.map((l) => [/\w+\.$/.exec(l)![0], l]));
      const b = box().paste(start.join('\n'));
      const why = [b.text];
      const erase = (word: string): void => {
        const before = read(b.text);
        b.after(word).caret -= word.length;
        b.backspace(/\d+\. $/.exec(b.text.slice(0, b.caret))![0].length);
        why.push(b.text);
        const now = new Map(read(b.text).map((s) => [s.word, s]));
        for (const was of before) {
          const is = now.get(was.word);
          if (!is) continue;
          const mine = typed.get(was.word);
          const his = Number(/\d+/.exec(mine ?? '0')![0]);
          // never up, never by more than one, and one of his never below what he typed
          const right = is.num <= was.num && is.num >= Math.max(was.num - 1, his);
          const left = is.num === was.num && was.next && !is.next && now.keys().next().value !== was.word;
          if (left && mine) stayed++;
          if (is.num < was.num) closed++;
          if (!right || (left && !mine)) expect.fail(`${was.word} ${JSON.stringify(why)}`);
        }
      };
      const added: string[] = [];
      for (let step = 3 + rnd(7); step > 0; step--) {
        const at = pick(read(b.text).map((s) => s.word));
        const op = rnd(8);
        if (!at) break;
        if (op < 5) {
          const word = `p${words++}.`;
          b.after(at).press(SHIFT_ENTER).type(word);
          added.push(word);
        } else if (op < 6) {
          const line = b.text.split('\n').find((l) => l.endsWith(at))!;
          const word = `t${words++}.`;
          const mine = `${/^ */.exec(line)![0]}${Number(/\d+/.exec(line)![0]) + 1 + (rnd(3) ? 0 : 2)}. ${word}`;
          b.after(at).type('\n' + mine);
          typed.set(word, mine);
        } else if (added.length > 0) erase(added.splice(rnd(added.length), 1)[0]);
        why.push(b.text);
      }
      for (const word of shuffled(added)) erase(word);
      const left = b.text.split('\n').filter((l) => !/^ *p\d+\.$/.test(l));
      for (const l of left) if (typed.get(/\w+\.$/.exec(l)![0]) !== l) expect.fail(`${l} ${JSON.stringify(why)}`);
    }
    expect(closed).toBeGreaterThan(2000);
    expect(stayed).toBeGreaterThan(100);
  });

  it('Enter, Shift+Enter, Tab and erasing in any order: no gap, and no number twice (issue 2234)', () => {
    type Seen = { num: number; above: number | null };
    /** each numbered line, and the number above it at its depth, over a line whose number was erased */
    const read = (text: string): Map<string, Seen> => {
      const above: { depth: number; num: number }[] = [];
      const out = new Map<string, Seen>();
      if (!text.endsWith(other)) expect.fail(JSON.stringify(text));
      for (const l of text.slice(0, -other.length).split('\n')) {
        const [, pad, num, word] = /^( *)(?:(\d+)\. )?(\w+\.)$/.exec(l)!;
        while (above.length > 0 && above[above.length - 1].depth > pad.length) above.pop();
        if (!num) continue;
        const last = above[above.length - 1]?.depth === pad.length ? above.pop()!.num : null;
        above.push({ depth: pad.length, num: Number(num) });
        out.set(word, { num: Number(num), above: last });
      }
      return out;
    };
    const follows = (s: Seen | undefined): boolean => !s || s.above === null || s.num === s.above + 1;
    // right under the list: what the app has no business with
    const other = '\nOld list:\n2. x\n3. y\n4. z\n```\n2. code\n3. code\n```';
    let erased = 0;
    for (let n = 0; n < 2000; n++) {
      let words = 0;
      const b = box().paste(Array.from({ length: 1 + rnd(4) }, (_, k) => `${k + 1}. u${words++}.`).join('\n') + other);
      const why = [b.text];
      const added: string[] = [];
      for (let step = 3 + rnd(9); step > 0; step--) {
        const was = read(b.text);
        const at = pick([...was.keys()]);
        const op = rnd(12);
        if (op < 5) {
          const word = `p${words++}.`;
          b.after(at).press(rnd(2) ? ENTER : SHIFT_ENTER).type(word);
          added.push(word);
        } else if (op < 8 && added.length > 0) {
          const [word] = added.splice(rnd(added.length), 1);
          b.after(word).caret -= word.length;
          b.backspace(/\d+\. $/.exec(b.text.slice(0, b.caret))![0].length);
          erased++;
        } else if (op >= 8) {
          const tab = op < 10 ? TAB : SHIFT_TAB;
          b.after(at);
          if (composerKeyEdit(b.text, b.caret, b.caret, tab, b.marks)) b.press(tab);
        }
        why.push(b.text);
        const now = read(b.text);
        const wrong = [...now].find(([word, s]) => s.num < 1 || (!follows(s) && follows(was.get(word))));
        // Tab numbers a list only up to a plain line in it: not what this is about
        if (wrong && op >= 8) break;
        if (wrong) expect.fail(`${wrong[0]} ${JSON.stringify(why)}`);
      }
    }
    expect(erased).toBeGreaterThan(1500);
  });

  it('added, erased by hand and deleted in any order: once the app\'s have gone no gap is left (issue 2187)', () => {
    // told apart from the code under test: the user's items each have a number of
    // their own, down by one for each of his above it in the same run that he deletes.
    // A plain line ends the run. What the app added leaves nothing behind.
    type Line = { word: string; num: number | null; plain?: true };
    let mixed = 0;
    for (let n = 0; n < 1500; n++) {
      let words = 0;
      const lines: Line[] = Array.from({ length: 1 + rnd(5) }, (_, k) => ({ word: `w${words++}.`, num: k + 1 }));
      const b = box().paste(lines.map((l) => `${l.num}. ${l.word}`).join('\n'));
      const why = [b.text];
      const erase = (line: Line): void => {
        b.after(line.word).caret -= line.word.length;
        b.backspace(/\d+\. $/.exec(b.text.slice(0, b.caret))![0].length);
        line.plain = true;
      };
      const drop = (line: Line): void => {
        const at = lines.indexOf(line);
        const text = b.text.split('\n').find((l) => l.includes(line.word))!;
        if (line.num === null) takeAway(b, text, rnd(2) === 0);
        else b.drop(b.text.includes(text + '\n') ? text + '\n' : '\n' + text);
        for (let k = at + 1; line.num !== null && k < lines.length && !lines[k].plain; k++) {
          if (lines[k].num !== null) lines[k].num!--;
        }
        lines.splice(at, 1);
      };
      let gap = false;
      for (let step = 3 + rnd(8); step > 0; step--) {
        const items = lines.filter((l) => !l.plain);
        const line = items[rnd(items.length)];
        const op = rnd(10);
        if (!line) break;
        if (op < 6) {
          const added = { word: `w${words++}.`, num: null };
          b.after(line.word).press(rnd(3) ? SHIFT_ENTER : ENTER).type(added.word);
          lines.splice(lines.indexOf(line) + 1, 0, added);
        } else if (op < 8 && line.num === null) {
          erase(line);
          gap = true;
        } else if (op >= 8 && lines.length > 1) {
          if (gap) mixed++;
          drop(line);
        }
        why.push(b.text);
      }
      for (const word of shuffled(lines.filter((l) => l.num === null && !l.plain).map((l) => l.word))) {
        const line = lines.find((l) => l.word === word)!;
        if (rnd(2) || lines.length === 1) erase(line);
        else drop(line);
        why.push(b.text);
      }
      const want = lines.map((l) => (l.num === null ? l.word : `${l.num}. ${l.word}`)).join('\n');
      if (b.text !== want) expect(b.text, JSON.stringify(why)).toBe(want);
    }
    expect(mixed).toBeGreaterThan(150);
  });

  it('no number the user chose is changed by a delete, whatever is typed after a new one', () => {
    let tried = 0;
    for (let n = 0; n < 3000; n++) {
      // skipped, repeated, padded and bare numbers, each line known by its word
      const bare = rnd(3) === 0;
      const head = !bare && rnd(4) === 0;
      let v = rnd(4);
      const lines: string[] = [];
      for (let k = rnd(6) + 1; k > 0; k--) {
        v += [1, 1, 1, 0, 2, 5][rnd(6)];
        // or the first alone is bare: `6.` over `8. x`
        const marker = bare ? `${v}` : head && lines.length === 0 ? `${v}.` : pick([`${v}. `, `${v}. `, `${v}) `, `0${v}. `, '- ']);
        const alone = bare || marker === `${v}.`;
        lines.push(alone ? marker : pick(['', '', '', '   ']) + marker + `u${k}.`);
      }
      const text = lines.join('\n');
      if (!bare && !head && marksOf(text).lists.every((l) => !l?.chosen)) continue; // in order: the rule above
      const b = box().paste(text);
      const added: string[] = [];
      for (let k = 1 + rnd(3); k > 0; k--) {
        b.caret = (b.text + '\n').indexOf('\n', rnd(b.text.length + 1));
        if (!composerKeyEdit(b.text, b.caret, b.caret, SHIFT_ENTER, b.marks)) continue;
        const word = `P${added.length}.`;
        b.press(SHIFT_ENTER).type(pick([' ', '', ' and ']) + word);
        added.push(word);
        if (rnd(3) === 0 && !passing(b, added)) added.length = k = 0;
      }
      if (added.length === 0) continue;
      tried++;
      const { text: after, caret, marks } = b;
      const lineOf = (word: string): string => b.text.split('\n').find((l) => l.includes(word))!;
      for (const word of shuffled(added)) takeAway(b, lineOf(word), rnd(2) === 0);
      expect(plain(b.text), JSON.stringify([text, after])).toBe(text);
      if (bare || head) continue;
      // with some of his own lines deleted among them, the rest keep their numbers
      Object.assign(b, { text: after, caret, marks });
      const own = lines.map((l) => /u.*/.exec(l)![0]).filter(() => rnd(3) === 0);
      for (const word of shuffled([...added, ...own])) takeAway(b, lineOf(word), false);
      const left = lines.filter((l) => !own.some((word) => l.endsWith(word))).join('\n');
      expect(plain(b.text), JSON.stringify([text, after, own])).toBe(left);
    }
    expect(tried).toBeGreaterThan(1500);
  });
});

describe('Tab and Shift+Tab', () => {
  it('are not ours outside a list (Tab moves focus or accepts, as before)', () => {
    expect(press('plain|', TAB)).toBeNull();
    expect(press('plain|', SHIFT_TAB)).toBeNull();
    expect(press('- one\nplain|', TAB)).toBeNull();
    expect(press('|', TAB)).toBeNull();
  });

  it('Tab nests an item under the one above, by the width of its marker', () => {
    expect(press('- one\n- two|', TAB)).toBe('- one\n  - two|');
    expect(press('1. one\n2. two|', TAB)).toBe('1. one\n   1. two|');
  });

  it('a nested numbered run starts at 1 and the outer list closes up', () => {
    expect(press('1. a\n2. b|\n3. c', TAB)).toBe('1. a\n   1. b|\n2. c');
  });

  it('Tab on the first item is not ours: nothing to nest under, and no keyboard trap', () => {
    expect(press('- one|', TAB)).toBeNull();
    // a later item does nest; a caret at the line's start stays at its start
    expect(press('1. one\n2. two\n|3. three', TAB)).toBe('1. one\n2. two\n|   1. three');
  });

  it('Shift+Tab steps an item back out', () => {
    expect(press('- one\n  - two|', SHIFT_TAB)).toBe('- one\n- two|');
    expect(press('1. a\n   1. b|\n2. c', SHIFT_TAB)).toBe('1. a\n2. b|\n3. c');
  });

  it('Shift+Tab at the top is not ours (focus goes back, as before)', () => {
    expect(press('- one|', SHIFT_TAB)).toBeNull();
  });

  it('moves every selected item, and the selection with it', () => {
    expect(press('- a\n- [b\n- c]', TAB)).toBe('- a\n  - [b\n  - c]');
    expect(press('- a\n  - [b\n  - c]', SHIFT_TAB)).toBe('- a\n- [b\n- c]');
  });

  it('Ctrl+Tab and Alt+Tab are not ours', () => {
    expect(press('- a\n- b|', key('Tab', { mod: true }))).toBeNull();
    expect(press('- a\n- b|', key('Tab', { alt: true }))).toBeNull();
  });
});

describe('Ctrl/Cmd+B and Ctrl/Cmd+I', () => {
  const BOLD = key('b', { mod: true });
  const ITALIC = key('i', { mod: true });

  it('wrap the selection, which stays on the words', () => {
    expect(press('make [this] loud', BOLD)).toBe('make **[this]** loud');
    expect(press('make [this] soft', ITALIC)).toBe('make *[this]* soft');
  });

  it('work anywhere, not only in a list', () => {
    expect(press('- [item]', BOLD)).toBe('- **[item]**');
  });

  it('unwrap a selection that is already wrapped (the chord toggles)', () => {
    expect(press('make **[this]** loud', BOLD)).toBe('make [this] loud');
    expect(press('make *[this]* soft', ITALIC)).toBe('make [this] soft');
  });

  it('do not mistake bold for italic or the other way round', () => {
    expect(press('**[x]**', ITALIC)).toBe('***[x]***');
    expect(press('*[x]*', BOLD)).toBe('***[x]***');
    expect(press('***[x]***', ITALIC)).toBe('**[x]**');
    expect(press('***[x]***', BOLD)).toBe('*[x]*');
  });

  it('unwrap a selection that took the stars with it', () => {
    expect(press('[**hi**]', BOLD)).toBe('[hi]');
    expect(press('[*hi*]', ITALIC)).toBe('[hi]');
  });

  it('with nothing selected, put in a pair with the caret between', () => {
    expect(press('say |', BOLD)).toBe('say **|**');
    expect(press('say **|**', BOLD)).toBe('say |');
  });

  it('leave edge spaces outside the markers', () => {
    expect(press('a[ word ]b', BOLD)).toBe('a **[word]** b');
  });

  it('upper-case B (Caps Lock) is the same chord', () => {
    expect(press('[x]', key('B', { mod: true }))).toBe('**[x]**');
  });

  it('Ctrl+Shift+I (developer tools) and Ctrl+Alt+B are not ours', () => {
    expect(press('[x]', key('I', { mod: true, shift: true }))).toBeNull();
    expect(press('[x]', key('b', { mod: true, alt: true }))).toBeNull();
    expect(press('[x]', key('k', { mod: true }))).toBeNull();
  });

  it('toggleEmphasis is exported for the same rule elsewhere', () => {
    expect(show(toggleEmphasis('ab', 0, 2, '**'))).toBe('**[ab]**');
  });
});

describe('renumbering after a delete', () => {
  it('closes the gap a removed item leaves', () => {
    const before = '1. a\n2. b\n3. c';
    const after = '1. a\n3. c';
    expect(show(renumberAfterDelete(before, after, 5))).toBe('1. a\n|2. c');
  });

  it('removing the first item renumbers from 1', () => {
    expect(show(renumberAfterDelete('1. a\n2. b\n3. c', '2. b\n3. c', 0))).toBe('|1. b\n2. c');
  });

  it('a list the user started at 5 still starts at 5', () => {
    expect(renumberAfterDelete('5. a\n6. bc', '5. a\n6. b', 9)).toBeNull();
  });

  it('editing the first number itself is kept, and the rest follow it (review)', () => {
    expect(show(renumberAfterDelete('10. a\n11. b', '1. a\n11. b', 1))).toBe('1|. a\n2. b');
  });

  it('a delete that leaves the caret on an EMPTY item still closes the numbers up', () => {
    expect(show(renumberAfterDelete('1. a\n2. b\n3. ', '1. a\n3. ', 8))).toBe('1. a\n2. |');
  });

  it('a list that was not in order has numbers the user chose, and stays (issue 2141)', () => {
    expect(renumberAfterDelete('1. yes\n4. no', '1. yes\n4. n', 11)).toBeNull();
    expect(renumberAfterDelete('1. yes\n4. no\n5. x', '1. yes\n4. no', 12)).toBeNull();
  });

  it('two lists joined by deleting the line between them keep their numbers', () => {
    expect(renumberAfterDelete('1. yes\n\n4. no', '1. yes\n4. no', 6)).toBeNull();
    expect(renumberAfterDelete('1. a\n\n3. b', '1. a\n3. b', 4)).toBeNull();
    expect(renumberAfterDelete('1. a\nwords\n2. b\n3. c', '1. a\n2. b\n3. c', 4)).toBeNull();
  });

  it('taking a digit off a number in the middle: in order it is put back, chosen it stays', () => {
    expect(show(renumberAfterDelete('11. a\n12. b', '11. a\n1. b', 7))).toBe('11. a\n1|2. b');
    expect(renumberAfterDelete('11. a\n14. b', '11. a\n1. b', 7)).toBeNull();
  });

  it('of the items below one the APP added, only its own follow when it is deleted', () => {
    const own = box().type('1. a').press(SHIFT_ENTER).type('b').press(SHIFT_ENTER).type('c').drop('\n2. b');
    expect(own.text).toBe('1. a\n2. c');
    const gap = box().paste('1. a\n3. c').after('a').press(SHIFT_ENTER).type('b').drop('\n2. b');
    expect(gap.text).toBe('1. a\n3. c');
  });

  it.each([
    ['Enter', ENTER],
    ['Shift+Enter', SHIFT_ENTER],
  ])('a list that was in order closes up when an item %s added is deleted', (_name, k) => {
    const b = box().paste('1. a\n2. b\n3. c').after('a').press(k).type('x').press(k).type('y');
    expect(b.text).toBe('1. a\n2. x\n3. y\n4. b\n5. c');
    expect(b.drop('2. x\n').text).toBe('1. a\n2. y\n3. b\n4. c');
    // and the one that is left still knows what it moved
    expect(b.after('2. ').backspace(3).text).toBe('1. a\ny\n2. b\n3. c');
  });

  it.each([
    ['Enter', ENTER],
    ['Shift+Enter', SHIFT_ENTER],
  ])('it closes up when an item of the user goes first, then the one %s added', (_name, k) => {
    const b = box().paste('1. a\n2. b\n3. c').after('a').press(k).type('x');
    expect(b.drop('3. b\n').text).toBe('1. a\n2. x\n3. c');
    expect(b.drop('2. x\n').text).toBe('1. a\n2. c');
  });

  it.each([
    ['Enter', ENTER],
    ['Shift+Enter', SHIFT_ENTER],
  ])('it closes up over items pasted below the one %s added', (_name, k) => {
    const b = box().type('1. a').press(k).type('x').paste('\n3. y\n4. z').drop('2. x\n');
    expect(b.text).toBe('1. a\n2. y\n3. z');
  });

  it('it closes up when an item is erased one Backspace at a time', () => {
    expect(box().paste('1. a\n2. b\n3. c').after('b').backspace(5).text).toBe('1. a\n2. c');
  });

  it('a list begun under a number alone on its line is a list in order (review 3)', () => {
    const b = box().type('1.').press(SHIFT_ENTER).type('b').press(SHIFT_ENTER).type('c').press(SHIFT_ENTER).type('d');
    const { text, caret, marks } = b;
    expect(text).toBe('1.\n2. b\n3. c\n4. d');
    expect(b.drop('3. c\n').text).toBe('1.\n2. b\n3. d');
    Object.assign(b, { text, caret, marks });
    expect(b.drop('2. b\n').text).toBe('1.\n2. c\n3. d');
    // and when the first line is filled in later
    Object.assign(b, { text, caret, marks });
    expect(b.after('1.').type(' a').drop('2. b\n').text).toBe('1. a\n2. c\n3. d');
    // and when the first of the app's is erased one Backspace at a time
    Object.assign(b, { text, caret, marks });
    expect(b.after('2. b').backspace(5).text).toBe('1.\n2. c\n3. d');
    // numbers the user had below the bare one are still his
    const his = box().paste('6.\n8. u').after('6.').press(SHIFT_ENTER).type('x').drop('7. x\n');
    expect(his.text).toBe('6.\n8. u');
  });

  it.each(['undo', 'delete'] as const)('a pasted number out of order that went again (%s) leaves no trace (review 3)', (how) => {
    const b = box().type('1. a').press(ENTER).type('b').press(ENTER).type('c').press(ENTER).type('see ');
    b.paste('p\n9. q');
    if (how === 'undo') b.replace(b.text.slice(0, -'p\n9. q'.length), 'undo');
    else b.drop('p\n9. q');
    expect(b.text).toBe('1. a\n2. b\n3. c\n4. see ');
    expect(b.drop('2. b\n').text).toBe('1. a\n2. c\n3. see ');
  });

  it('numbers Enter has put in order are a list in order (review 3)', () => {
    const b = box().paste('1. a\n2. b\n3. c');
    b.replace('5. a\n2. b\n3. c', 'insert', 1).after('c').press(ENTER).type('x');
    expect(b.text).toBe('5. a\n6. b\n7. c\n8. x');
    expect(b.drop('6. b\n').text).toBe('5. a\n6. c\n7. x');
    for (const at of ['a', 'b', 'c']) {
      const same = box().paste('1. a\n1. b\n1. c').after(at).press(ENTER).type('x');
      const line = /\d\. x\n?/.exec(same.text)![0];
      expect(same.drop(line).text.trimEnd(), at).toBe('1. a\n2. b\n3. c');
    }
  });

  it('a name or a note the app puts in keeps the numbers the user chose (review 3)', () => {
    const b = box().paste('1. a\n2. b\n4. d').after('b').press(SHIFT_ENTER).type('@T');
    b.replace(b.text.replace('@T', '@Trading App '), 'insert');
    b.after('App ').backspace('\n3. @Trading App '.length);
    expect(b.text).toBe('1. a\n2. b\n4. d');
    const note = box().paste('1. a\n2. b\n4. d').after('b').press(SHIFT_ENTER).type('x');
    note.replace(`${note.text}\n\n1. see\n2. this`, 'insert').drop('3. x\n');
    expect(note.text).toBe('1. a\n2. b\n4. d\n\n1. see\n2. this');
  });

  it('what an added number moved is not forgotten when a line is pasted at the top', () => {
    const b = box().paste('1. q1\n2. q2\n3. q3').after('q1').press(SHIFT_ENTER).type('x').press(SHIFT_ENTER).type('y');
    b.after('\n2. ').backspace(3);
    b.caret = 0;
    b.paste('1. top\n\n');
    b.after('\n2. ').backspace(3);
    expect(b.text).toBe('1. top\n\n1. q1\nx\ny\n2. q2\n3. q3');
  });

  it('a number the user typed after skipping one never changes, whichever item goes', () => {
    const b = box().paste('1. a\n2. b\n4. d').after('b').press(SHIFT_ENTER).type('x');
    expect(b.text).toBe('1. a\n2. b\n3. x\n4. d');
    expect(b.drop('2. b\n').text).toBe('1. a\n3. x\n4. d');
    expect(b.drop('3. x\n').text).toBe('1. a\n4. d');
  });

  it('numbers with no dot go back too, with words typed after the new one', () => {
    const b = box().paste('1\n2').after('1').press(SHIFT_ENTER);
    expect(b.text).toBe('1\n2\n3');
    expect(b.type(' foo').backspace(6).text).toBe('1\n2');
    // or after the one that moved up
    const c = box().paste('1\n2').after('1').press(SHIFT_ENTER).after('3').type(' foo').after('1\n2');
    expect(c.backspace(2).text).toBe('1\n2 foo');
    // a digit put against it makes it the user's: nothing goes back
    const d = box().paste('1\n2').after('1').press(SHIFT_ENTER).type('5').backspace(3);
    expect(d.text).toBe('1\n3');
  });

  it('nothing to do outside a list, or with numbers already in order', () => {
    expect(renumberAfterDelete('hello', 'hell', 4)).toBeNull();
    expect(renumberAfterDelete('1. a\n2. bc', '1. a\n2. b', 9)).toBeNull();
  });

  it('a caret inside the words stays with the words', () => {
    expect(show(renumberAfterDelete('1. a\n2. b\n3. cd', '1. a\n3. cd', 9))).toBe('1. a\n2. c|d');
  });
});

describe('smallestChange', () => {
  it('finds the one span that differs', () => {
    expect(smallestChange('1. a\n2. b', '1. a\n2. \n3. b')).toEqual({ at: 8, remove: 0, insert: '\n3. ' });
    expect(smallestChange('same', 'same')).toEqual({ at: 4, remove: 0, insert: '' });
    expect(smallestChange('abc', 'xbc')).toEqual({ at: 0, remove: 1, insert: 'x' });
  });
});
