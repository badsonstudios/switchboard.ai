// Lists and bold in the prompt box (issue 1669): the pure rules, no DOM.
//
// `|` marks the caret in the cases below, `[` and `]` a selection.
import { describe, it, expect } from 'vitest';
import {
  composerKeyEdit,
  renumberAfterDelete,
  smallestChange,
  toggleEmphasis,
  type ComposerEdit,
  type ComposerKey,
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

function press(marked: string, k: ComposerKey): string | null {
  const { text, start, end } = at(marked);
  return show(composerKeyEdit(text, start, end, k));
}

const ENTER = key('Enter');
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

  it('Shift+Enter and Ctrl+Enter are never ours, inside a list or not', () => {
    expect(press('- one|', key('Enter', { shift: true }))).toBeNull();
    expect(press('- one|', key('Enter', { mod: true }))).toBeNull();
    expect(press('- one|', key('Enter', { alt: true }))).toBeNull();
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
