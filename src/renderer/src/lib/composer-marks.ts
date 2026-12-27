// What the prompt box knows of the lists in a draft, kept with the draft (issue 2141).
//
// Which numbers are the user's own cannot be read off the text: `1. 2. 3. 4.` is a
// list in order, or the user's `1. 2. 4.` with a 3 the app added. Forget which, and
// deleting that 3 turns the user's 4 into a 3. The box dies on every tab switch
// (`composer-draft.ts` says why), so what it knows is kept where the draft is, and
// by the same rules: one key for each card, gone when the draft is.
//
// WITH THE TEXT IT IS ABOUT. The draft can change while no box is there (a note put
// behind it from the document panel), and the box follows what it knows to the text
// it finds.
//
// Of a long draft the text is not saved a second time, only its length and a hash
// (issue 2187). What is known is then of use only to the draft with that text in it.
import { MAX_DRAFT_CHARS } from '../../../shared/composer-draft-keys';
import { hashText } from './paste-fold';
import { uiGet, uiSetSoon } from './ui-state';
import type { AddedItem, List, ListMarks, Span } from './composer-lists';

export const MARKS_PREFIX = 'composerMarks.';

/** The key for one card. */
export function marksKey(cardId: string): string {
  return `${MARKS_PREFIX}${cardId}`;
}

export interface KnownMarks {
  text: string;
  marks: ListMarks;
}

/** Of a longer text only the length and a hash are saved here: the draft has the text. */
export const MAX_SAVED_CHARS = 20_000;

/** `composer-draft.ts` saves no draft longer than this, so there is nothing to know of one. */
export { MAX_DRAFT_CHARS };

/** As saved: a list is a number, the same one for the same list, below 0 for a chosen one, 0 for none. */
interface SavedMarks {
  /** or `length` and `hash` */
  text?: string;
  length?: number;
  hash?: string;
  lists: number[];
  adds: { at: [number, number]; marker: string; moved: [number, number][]; gone?: number }[];
}

/** The hashes asked for last, the newest first: one key in the box asks for the same two texts more than once. */
let hashed: { text: string; hash: string }[] = [];
function hashOf(text: string): string {
  const found = hashed.find((h) => h.text === text) ?? { text, hash: hashText(text) };
  hashed = [found, ...hashed.filter((h) => h !== found)].slice(0, 2);
  return found.hash;
}

/** What stands for `text` in a map that must not keep many long ones: itself while it is short. */
export function textKey(text: string): string {
  return text.length > MAX_SAVED_CHARS ? `${text.length}:${hashOf(text)}` : text;
}

export function packMarks({ text, marks }: KnownMarks): SavedMarks {
  const ids = new Map<List, number>();
  const idOf = (list: List | null): number => {
    if (!list) return 0;
    if (!ids.has(list)) ids.set(list, ids.size + 1);
    return list.chosen ? -ids.get(list)! : ids.get(list)!;
  };
  const span = ({ from, to }: Span): [number, number] => [from, to];
  return {
    ...(text.length > MAX_SAVED_CHARS ? { length: text.length, hash: hashOf(text) } : { text }),
    lists: marks.lists.map(idOf),
    adds: marks.adds.map((a) => ({
      at: span(a.at),
      marker: a.marker,
      moved: a.moved.map(span),
      ...(a.gone && { gone: idOf(a.gone.list) }),
    })),
  };
}

/**
 * The text these are about. One saved as a hash is `draft`, or what `draft` begins
 * with (something was put behind it since), and `null` when it is neither.
 */
function textOf({ text, length, hash }: SavedMarks, draft: string): string | null {
  if (typeof text === 'string') return text;
  if (typeof length !== 'number' || length <= 0 || length > draft.length) return null;
  const same = draft.slice(0, length);
  return hashOf(same) === hash ? same : null;
}

/**
 * What `packMarks` wrote, for the draft that is there now. `null` when it is about
 * another draft, or is anything else: the text alone says it then.
 */
export function unpackMarks(saved: unknown, draft: string): KnownMarks | null {
  const s = saved as SavedMarks | null;
  if (typeof s !== 'object' || s === null) return null;
  const text = textOf(s, draft);
  if (text === null || !Array.isArray(s.lists) || !Array.isArray(s.adds)) return null;
  if (s.lists.length !== text.split('\n').length || !s.lists.every((n) => Number.isInteger(n))) return null;
  const known = new Map<number, List>();
  const listOf = (n: number): List | null => {
    if (n === 0) return null;
    if (!known.has(n)) known.set(n, { chosen: n < 0 });
    return known.get(n)!;
  };
  const spanOf = (v: unknown): Span | null => {
    if (!Array.isArray(v) || v.length !== 2 || !v.every((n) => Number.isInteger(n))) return null;
    const [from, to] = v as [number, number];
    return from >= 0 && from <= to && to <= text.length ? { from, to } : null;
  };
  const adds: AddedItem[] = [];
  for (const a of s.adds) {
    const at = spanOf(a?.at);
    if (!at || typeof a.marker !== 'string' || !Array.isArray(a.moved)) return null;
    const moved = a.moved.map(spanOf);
    if (moved.includes(null)) return null;
    const gone = Number.isInteger(a.gone) ? { gone: { list: listOf(a.gone!) } } : {};
    adds.push({ at, marker: a.marker, moved: moved as Span[], ...gone });
  }
  return { text, marks: { adds, lists: s.lists.map(listOf) } };
}

/** For as long as the window lives, whatever its size: a tab switch, a popout. */
const kept = new Map<string, KnownMarks>();

/** Remember what is known of this card's draft. What the text says by itself is not saved. */
export function saveMarks(cardId: string | undefined, known: KnownMarks): void {
  if (!cardId) return;
  const { text, marks } = known;
  const says = marks.adds.length > 0 || marks.lists.some((l) => l?.chosen);
  if (says) kept.set(cardId, known);
  else kept.delete(cardId);
  const saved = says && text.length <= MAX_DRAFT_CHARS ? packMarks(known) : undefined;
  if (saved || uiGet<unknown>(marksKey(cardId), null) !== null) uiSetSoon(marksKey(cardId), saved);
}

/** What is known of this card's lists, `draft` being what it has typed now. */
export function loadMarks(cardId: string | undefined, draft: string): KnownMarks | null {
  if (!cardId) return null;
  return kept.get(cardId) ?? unpackMarks(uiGet<unknown>(marksKey(cardId), null), draft);
}

/** The draft is gone. Its saved key goes with the draft's own. */
export function forgetMarks(cardId: string): void {
  kept.delete(cardId);
}

/** Forget those of cards that no longer exist. */
export function pruneMarks(known: ReadonlySet<string>): void {
  for (const id of [...kept.keys()]) if (!known.has(id)) kept.delete(id);
}
