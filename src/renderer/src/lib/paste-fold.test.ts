// Issue 1661: a long paste folds into a chip, and the CLI still receives the
// prompt word for word. The pure model: the threshold, "never", several
// pastes, edits around a token, the exact submitted string, and finding a
// paste again in a sent prompt's full text.
import { describe, it, expect, beforeEach } from 'vitest';
import {
  MAX_PASTE_MARKS,
  PASTE_MARKS_KEY,
  expandPastes,
  findPastes,
  getPasteMarks,
  livePastes,
  markOf,
  nextPasteId,
  normalisePaste,
  pasteLines,
  promptParts,
  recordPastes,
  refold,
  shouldFold,
  snapEdit,
  tokenSpans,
  tokenToDelete,
  type FoldedPaste,
} from './paste-fold';
import {
  DEFAULT_PASTE_FOLD_LINES,
  PASTE_FOLD_KEY,
  getPasteFoldLines,
  pasteFoldLinesOf,
  setPasteFoldLines,
} from './paste-fold-pref';
import { uiDelete, uiGet, uiSet } from './ui-state';

const NL = String.fromCharCode(10);
const CR = String.fromCharCode(13);

/** `n` numbered lines of a fake log */
function log(n: number, tag = 'line'): string {
  return Array.from({ length: n }, (_v, i) => `${tag} ${i + 1}: something happened`).join(NL);
}

function paste(id: number, text: string): FoldedPaste {
  return { id, token: `[Pasted text #${id} · ${pasteLines(text)} lines]`, text };
}

/**
 * What the composer sends: the box with every token expanded, then the same
 * normalising and trimming an unfolded box gets (`FeedView`'s submit).
 */
function sent(draft: string, pastes: FoldedPaste[]): string {
  return expandPastes(draft, pastes).replace(/\r\n/g, NL).trimEnd();
}

/** What an unfolded box sends: the paste as a textarea would have stored it. */
function unfolded(before: string, raw: string, after: string): string {
  return (before + normalisePaste(raw) + after).replace(/\r\n/g, NL).trimEnd();
}

describe('the threshold', () => {
  it('folds at the line count and over it, not under it', () => {
    expect(shouldFold(log(19), 20)).toBe(false);
    expect(shouldFold(log(20), 20)).toBe(true);
    expect(shouldFold(log(240), 20)).toBe(true);
  });

  it('folds one very long line by its characters (100 per line of threshold)', () => {
    expect(shouldFold('x'.repeat(1999), 20)).toBe(false);
    expect(shouldFold('x'.repeat(2000), 20)).toBe(true);
  });

  it('"never" (0) folds nothing at all', () => {
    expect(shouldFold(log(5000), 0)).toBe(false);
    expect(shouldFold('x'.repeat(1_000_000), 0)).toBe(false);
  });

  it('counts lines as the chip says them: a trailing newline is not a line', () => {
    expect(pasteLines('')).toBe(0);
    expect(pasteLines('one')).toBe(1);
    expect(pasteLines(`one${NL}two${NL}`)).toBe(2);
    expect(pasteLines(`${log(240)}${NL}${NL}`)).toBe(240);
  });

  it('normalises line breaks the way a textarea does', () => {
    expect(normalisePaste(`a${CR}${NL}b${CR}c${NL}d`)).toBe(`a${NL}b${NL}c${NL}d`);
  });
});

describe('the setting', () => {
  beforeEach(() => uiDelete([PASTE_FOLD_KEY]));

  it('defaults to twenty lines, and takes only its own choices', () => {
    expect(getPasteFoldLines()).toBe(DEFAULT_PASTE_FOLD_LINES);
    expect(DEFAULT_PASTE_FOLD_LINES).toBe(20);
    setPasteFoldLines(0);
    expect(getPasteFoldLines()).toBe(0);
    setPasteFoldLines(100);
    expect(getPasteFoldLines()).toBe(100);
    expect(pasteFoldLinesOf(37)).toBe(DEFAULT_PASTE_FOLD_LINES);
    expect(pasteFoldLinesOf('20')).toBe(DEFAULT_PASTE_FOLD_LINES);
    uiSet(PASTE_FOLD_KEY, 'nonsense');
    expect(getPasteFoldLines()).toBe(DEFAULT_PASTE_FOLD_LINES);
  });
});

describe('the submitted prompt is the unfolded prompt, byte for byte', () => {
  it('one paste between typed words', () => {
    const raw = log(240).split(NL).join(`${CR}${NL}`); // a Windows clipboard
    const p = paste(1, normalisePaste(raw));
    const draft = `Why does this fail?${NL}${p.token}${NL}Thanks`;
    expect(sent(draft, [p])).toBe(unfolded(`Why does this fail?${NL}`, raw, `${NL}Thanks`));
  });

  it('several pastes, each in its place', () => {
    const a = paste(1, log(30, 'a'));
    const b = paste(2, log(50, 'b'));
    const draft = `compare ${a.token} with ${b.token} please`;
    expect(sent(draft, [a, b])).toBe(`compare ${a.text} with ${b.text} please`);
    // and in the other order in the box
    const swapped = `${b.token}${NL}vs${NL}${a.token}`;
    expect(sent(swapped, [a, b])).toBe(`${b.text}${NL}vs${NL}${a.text}`);
  });

  it('a paste that is the whole prompt, ending in newlines, is trimmed exactly like an unfolded one', () => {
    const raw = `${log(25)}${NL}${NL}`;
    const p = paste(1, normalisePaste(raw));
    expect(sent(p.token, [p])).toBe(unfolded('', raw, ''));
  });

  it('a paste whose text holds another token does not expand twice', () => {
    const b = paste(2, log(30, 'b'));
    const a = paste(1, `quoted: ${b.token}${NL}${log(30, 'a')}`);
    const draft = `${a.token} and ${b.token}`;
    expect(sent(draft, [a, b])).toBe(`${a.text} and ${b.text}`);
  });

  it('a broken token goes as the words it is, and its paste does not go', () => {
    const p = paste(1, log(30));
    const broken = p.token.slice(0, -1);
    expect(sent(`x ${broken} y`, [p])).toBe(`x ${broken} y`);
  });

  it('a draft with no pastes is untouched', () => {
    expect(expandPastes('just words', [])).toBe('just words');
  });
});

describe('tokens in the box', () => {
  const a = paste(1, log(30, 'a'));
  const b = paste(2, log(40, 'b'));

  it('finds every token left to right, and lists the live pastes in box order', () => {
    const draft = `${b.token} x ${a.token}`;
    const spans = tokenSpans(draft, [a, b]);
    expect(spans.map((sp) => sp.paste.id)).toEqual([2, 1]);
    expect(draft.slice(spans[0].start, spans[0].end)).toBe(b.token);
    expect(livePastes(draft, [a, b]).map((p) => p.id)).toEqual([2, 1]);
    expect(livePastes('no tokens', [a, b])).toEqual([]);
  });

  it('numbers a new paste one past the highest in use', () => {
    expect(nextPasteId([])).toBe(1);
    expect(nextPasteId([a, b])).toBe(3);
  });

  it('Backspace at a token end, Delete at its start, or either inside it takes the whole token', () => {
    const draft = `hi ${a.token} there`;
    const spans = tokenSpans(draft, [a]);
    const s = spans[0];
    expect(tokenToDelete(spans, s.end, true)).toBe(s);
    expect(tokenToDelete(spans, s.start, false)).toBe(s);
    expect(tokenToDelete(spans, s.start + 3, true)).toBe(s);
    expect(tokenToDelete(spans, s.start, true)).toBeNull(); // Backspace before it deletes the space
    expect(tokenToDelete(spans, s.end, false)).toBeNull(); // Delete after it deletes the space
  });
});

describe('edits around a token (snapEdit)', () => {
  const p = paste(1, log(30));
  const before = `Look: ${p.token} ok`;
  const start = before.indexOf(p.token);
  const end = start + p.token.length;

  it('leaves ordinary typing alone, before and after a token', () => {
    expect(snapEdit(before, `Look!: ${p.token} ok`, 5, [p])).toBeNull();
    expect(snapEdit(before, `Look: ${p.token} okay`, before.length + 2, [p])).toBeNull();
    expect(snapEdit(before, `Look: ${p.token}`, start + p.token.length, [p])).toBeNull();
  });

  it('a deletion that cut into a token takes the whole token', () => {
    // one character off its end (a word-delete, a cut)
    const next = before.slice(0, end - 1) + before.slice(end);
    expect(snapEdit(before, next, end - 1, [p])).toEqual({ value: `Look:  ok`, caret: start });
  });

  it('a selection over part of a token, typed over, replaces the whole token', () => {
    const next = before.slice(0, start + 4) + 'Z' + before.slice(end + 3);
    expect(snapEdit(before, next, start + 5, [p])).toEqual({ value: `Look: Z`, caret: start + 1 });
  });

  it('words typed inside a token land after it', () => {
    const next = before.slice(0, start + 5) + 'abc' + before.slice(start + 5);
    expect(snapEdit(before, next, start + 8, [p])).toEqual({
      value: `Look: ${p.token}abc ok`,
      caret: end + 3,
    });
  });

  it('a whole token deleted cleanly needs nothing', () => {
    expect(snapEdit(before, `Look:  ok`, start, [p])).toBeNull();
  });

  // Anchored on the caret (review of issue 1661): text that starts with the
  // token's own characters must not read as a cut into the token.
  it('a "[" typed just before a token stays before it', () => {
    const next = `${before.slice(0, start)}[${before.slice(start)}`;
    expect(snapEdit(before, next, start + 1, [p])).toBeNull();
  });

  it('a short paste starting with the token’s words, just before it, stays before it', () => {
    const inserted = '[Pasted text #9';
    const next = before.slice(0, start) + inserted + before.slice(start);
    expect(snapEdit(before, next, start + inserted.length, [p])).toBeNull();
  });

  it('a "]" typed just after a token stays after it', () => {
    const next = `${before.slice(0, end)}]${before.slice(end)}`;
    expect(snapEdit(before, next, end + 1, [p])).toBeNull();
  });

  it('a word-delete back from a token’s end still takes the whole token', () => {
    const next = before.slice(0, end - 'lines]'.length) + before.slice(end);
    expect(snapEdit(before, next, end - 'lines]'.length, [p])).toEqual({ value: `Look:  ok`, caret: start });
  });
});

describe('the sent turn: finding a paste again in the full text', () => {
  beforeEach(() => uiDelete([PASTE_MARKS_KEY]));

  it('finds a recorded paste among typed words, where it is', () => {
    const text = log(240);
    const prompt = `Why?${NL}${text}${NL}Thanks`;
    const ranges = findPastes(prompt, [markOf(text)]);
    expect(ranges).toEqual([{ start: 5, end: 5 + text.length, lines: 240 }]);
    expect(promptParts(prompt, ranges)).toEqual([
      { kind: 'text', text: `Why?${NL}`, at: 0 },
      { kind: 'paste', text, lines: 240, at: 5 },
      { kind: 'text', text: `${NL}Thanks`, at: 5 + text.length },
    ]);
  });

  it('finds a paste in a log whose every line starts alike', () => {
    const lines = Array.from({ length: 3000 }, (_v, i) => `2026-12-14 08:55:01 INFO step ${i}`);
    const text = lines.join(NL);
    const ranges = findPastes(`${text}${NL}why?`, [markOf(text)]);
    expect(ranges).toEqual([{ start: 0, end: text.length, lines: 3000 }]);
    // a different log with the same line starts is not mistaken for it
    expect(findPastes(lines.slice(1).join(NL), [markOf(text)])).toEqual([]);
  });

  it('keeps only a short start of the paste in plain text', () => {
    const m = markOf(`SECRET_TOKEN=abcdefghijklmnopqrstuvwxyz${NL}${log(30)}`);
    expect(m.head.length).toBeLessThanOrEqual(16);
    expect(JSON.stringify(m)).not.toContain('qrstuvwxyz');
  });

  it('finds a paste that lost its trailing newline to the send', () => {
    const text = `${log(30)}${NL}`;
    const prompt = unfolded('see ', text, '');
    const ranges = findPastes(prompt, [markOf(text)]);
    expect(ranges).toHaveLength(1);
    expect(prompt.slice(ranges[0].start, ranges[0].end)).toBe(log(30));
  });

  it('finds several pastes, and the same paste twice', () => {
    const a = log(30, 'a');
    const b = log(40, 'b');
    const prompt = `${a}${NL}and${NL}${b}${NL}again${NL}${a}`;
    const ranges = findPastes(prompt, [markOf(a), markOf(b)]);
    expect(ranges.map((r) => r.lines)).toEqual([30, 40, 30]);
  });

  it('does not find a prompt that only starts the same way', () => {
    const text = log(40);
    const prompt = log(39) + `${NL}line 40: something else entirely`;
    expect(findPastes(prompt, [markOf(text)])).toEqual([]);
  });

  it('records fingerprints in the workspace blob, newest last, capped, without the text', () => {
    const text = log(30);
    recordPastes([text]);
    const marks = getPasteMarks();
    expect(marks).toHaveLength(1);
    expect(marks[0].len).toBe(text.length);
    expect(JSON.stringify(uiGet(PASTE_MARKS_KEY, null)).length).toBeLessThan(200);
    // recording the same paste again does not add a second
    recordPastes([text]);
    expect(getPasteMarks()).toHaveLength(1);
    for (let i = 0; i < MAX_PASTE_MARKS + 5; i += 1) recordPastes([`${log(3)} ${i}`]);
    expect(getPasteMarks()).toHaveLength(MAX_PASTE_MARKS);
  });

  it('shrugs off a hand-edited blob', () => {
    uiSet(PASTE_MARKS_KEY, [{ head: 1 }, 'nope', null]);
    expect(getPasteMarks()).toEqual([]);
    uiSet(PASTE_MARKS_KEY, 'nope');
    expect(getPasteMarks()).toEqual([]);
  });

  it('refolds a recalled prompt into tokens that send it back unchanged', () => {
    const a = log(30, 'a');
    const b = log(40, 'b');
    const prompt = `first ${a} then ${b} end`;
    const r = refold(prompt, [markOf(a), markOf(b)], 3, (n, lines) => `[P #${n} · ${lines}]`);
    expect(r.draft).toBe('first [P #3 · 30] then [P #4 · 40] end');
    expect(r.pastes.map((p) => p.id)).toEqual([3, 4]);
    expect(sent(r.draft, r.pastes)).toBe(prompt);
    expect(refold('plain', [markOf(a)], 1, () => 'x')).toEqual({ draft: 'plain', pastes: [] });
  });
});
