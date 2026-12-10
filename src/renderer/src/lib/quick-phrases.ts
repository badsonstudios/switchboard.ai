// Quick phrases (#1712): the saved lines the composer's phrases button sends in
// one click. Settings ▸ Sessions ▸ Quick phrases edits the list.
//
// Dan: "A lot of turns are just 'continue': click into the prompt, type it,
// press Enter." The button under the prompt box opens this list, and a pick is
// SENT, as if typed and Enter pressed.
//
// THE LIST IS GLOBAL and lives in the workspace `ui` blob, beside the group
// style and the note colours, so it survives a restart. Per project was left
// for later on the issue.
//
// ONE STORE FOR EVERY WINDOW. A popped-out card is a second document, but it is
// run by this same JavaScript, so the module below is the one list for the main
// window and every popout: an edit in Settings reaches an open popout's menu
// with no message passing.
//
// NOTHING STORED MEANS THE DEFAULTS; AN EMPTY LIST STAYS EMPTY. Someone who
// deleted every phrase gets a menu that only says "Edit phrases…", not the six
// suggestions back on the next launch. "Restore defaults" is the way back.
//
// THE DEFAULTS ARE DATA, NOT INTERFACE COPY, so they do not go through `t()`.
// They are words sent to the AI, and a list that changed with the interface
// language would change what a click sends.
import * as React from 'react';
import { clipCodeUnits } from '../../../shared/clip-text';
import { uiGet, uiSet } from './ui-state';

/** the ui-blob key: an ordered `string[]` */
export const QUICK_PHRASES_KEY = 'quickPhrases';

/** Settings' `data-settings-item` for the list: what "Edit phrases…" scrolls to */
export const QUICK_PHRASES_ITEM = 'quick-phrases';

/** The issue's suggested list, in its order ("Dan to trim"). */
export const DEFAULT_QUICK_PHRASES: readonly string[] = Object.freeze([
  'continue',
  'yes, go ahead',
  "keep going until it's done",
  'run the tests and fix anything that fails',
  'explain what you just did in plain English',
  'commit this',
]);

/**
 * The longest phrase kept. A phrase is a one-click turn, not a document; the
 * cap is only there so a hand-edited workspace file cannot put a novel in the
 * menu. Well under the composer's own prompt limit.
 */
export const MAX_PHRASE_CHARS = 2000;
/** The most phrases kept, for the same reason: the menu is a short list. */
export const MAX_PHRASES = 50;

/**
 * A stored value as a phrase list.
 *
 * Not an array (never written, or written by something else): the defaults.
 * An array: its strings, trimmed, blanks and repeats dropped, each cut to
 * `MAX_PHRASE_CHARS`, at most `MAX_PHRASES` of them. Anything that is not a
 * string is skipped rather than turned into one.
 */
export function quickPhrasesOf(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...DEFAULT_QUICK_PHRASES];
  const out: string[] = [];
  for (const v of raw) {
    if (typeof v !== 'string') continue;
    const p = cleanPhrase(v);
    if (p === '' || out.includes(p)) continue;
    out.push(p);
    if (out.length >= MAX_PHRASES) break;
  }
  return out;
}

/**
 * One phrase as it will be kept: trimmed and cut to length. Inner line breaks
 * stay; a multi-line phrase is a multi-line prompt, the way a typed one is.
 */
export function cleanPhrase(text: string): string {
  const flat = text.replace(/\r\n/g, '\n').trim();
  return clipCodeUnits(flat, MAX_PHRASE_CHARS).trim();
}

/** The phrase at `i` moved one place up (-1) or down (+1); unchanged at an end. */
export function movePhrase(list: readonly string[], i: number, by: -1 | 1): string[] {
  const j = i + by;
  if (i < 0 || i >= list.length || j < 0 || j >= list.length) return [...list];
  const next = [...list];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/** Without the phrase at `i`. */
export function removePhrase(list: readonly string[], i: number): string[] {
  return list.filter((_, k) => k !== i);
}

/**
 * The phrase at `i` replaced by `text`. A blank edit REMOVES it, which is
 * what emptying a row means; an edit that repeats another row is dropped by
 * `quickPhrasesOf` when it is stored.
 */
export function replacePhrase(list: readonly string[], i: number, text: string): string[] {
  const p = cleanPhrase(text);
  if (p === '') return removePhrase(list, i);
  return list.map((v, k) => (k === i ? p : v));
}

/** `text` added at the end (if it is not blank and not already there). */
export function addPhrase(list: readonly string[], text: string): string[] {
  const p = cleanPhrase(text);
  if (p === '' || list.includes(p)) return [...list];
  return [...list, p];
}

/**
 * A key for each row of `next`, carried over from `prev` (Settings' list).
 *
 * A phrase that is still there keeps its key wherever it went, which covers a
 * move, a delete and Restore defaults; phrases are unique, so the words say
 * which row is which. A phrase that is new takes the key of a row that went
 * from the SAME place, which is what an edit looks like; anything else gets a
 * fresh key from `nextId` up.
 */
export function carryRowIds(
  prev: readonly string[],
  prevIds: readonly number[],
  next: readonly string[],
  nextId: number
): { ids: number[]; next: number } {
  const byWords = new Map<string, number>();
  prev.forEach((p, i) => {
    if (prevIds[i] !== undefined) byWords.set(p, prevIds[i]);
  });
  const used = new Set<number>();
  const ids: Array<number | undefined> = next.map((p) => {
    const id = byWords.get(p);
    if (id === undefined || used.has(id)) return undefined;
    used.add(id);
    return id;
  });
  let fresh = nextId;
  const out = ids.map((id, i) => {
    if (id !== undefined) return id;
    const same = prevIds[i];
    if (same !== undefined && !used.has(same) && !next.includes(prev[i])) {
      used.add(same);
      return same;
    }
    return fresh++;
  });
  return { ids: out, next: fresh };
}

// ── the store ───────────────────────────────────────────────────────────────

let current: readonly string[] = DEFAULT_QUICK_PHRASES;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Read the stored list, once the ui blob has loaded (App calls this). */
export function initQuickPhrases(): void {
  current = quickPhrasesOf(uiGet<unknown>(QUICK_PHRASES_KEY, undefined));
  emit();
}

/** Store a new list: every open menu, in every window, shows it at once. */
export function setQuickPhrases(next: readonly string[]): void {
  current = quickPhrasesOf(next);
  uiSet(QUICK_PHRASES_KEY, current);
  emit();
}

/** Settings ▸ Quick phrases ▸ Restore defaults. */
export function restoreDefaultQuickPhrases(): void {
  setQuickPhrases(DEFAULT_QUICK_PHRASES);
}

/** The list now, outside React. */
export function getQuickPhrases(): readonly string[] {
  return current;
}

/** React binding: the list, in the user's order. */
export function useQuickPhrases(): readonly string[] {
  return React.useSyncExternalStore(
    subscribe,
    () => current,
    () => current
  );
}

/** Tests only. */
export function resetQuickPhrasesForTests(list: readonly string[] = DEFAULT_QUICK_PHRASES): void {
  current = list;
  emit();
}
