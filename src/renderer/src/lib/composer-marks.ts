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

/** A longer text is known only until the app closes: it is saved a second time here. */
export const MAX_SAVED_CHARS = 20_000;

/** As saved: a list is a number, the same one for the same list, below 0 for a chosen one, 0 for none. */
interface SavedMarks {
  text: string;
  lists: number[];
  adds: { at: [number, number]; marker: string; moved: [number, number][]; gone?: number }[];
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
    text,
    lists: marks.lists.map(idOf),
    adds: marks.adds.map((a) => ({
      at: span(a.at),
      marker: a.marker,
      moved: a.moved.map(span),
      ...(a.gone && { gone: idOf(a.gone.list) }),
    })),
  };
}

/** `null` for anything that is not what `packMarks` wrote: the text alone says it then. */
export function unpackMarks(saved: unknown): KnownMarks | null {
  const s = saved as SavedMarks | null;
  if (typeof s !== 'object' || s === null || typeof s.text !== 'string') return null;
  if (!Array.isArray(s.lists) || !Array.isArray(s.adds)) return null;
  if (s.lists.length !== s.text.split('\n').length || !s.lists.every((n) => Number.isInteger(n))) return null;
  const known = new Map<number, List>();
  const listOf = (n: number): List | null => {
    if (n === 0) return null;
    if (!known.has(n)) known.set(n, { chosen: n < 0 });
    return known.get(n)!;
  };
  const spanOf = (v: unknown): Span | null => {
    if (!Array.isArray(v) || v.length !== 2 || !v.every((n) => Number.isInteger(n))) return null;
    const [from, to] = v as [number, number];
    return from >= 0 && from <= to && to <= s.text.length ? { from, to } : null;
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
  return { text: s.text, marks: { adds, lists: s.lists.map(listOf) } };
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
  const saved = says && text.length <= MAX_SAVED_CHARS ? packMarks(known) : undefined;
  if (saved || uiGet<unknown>(marksKey(cardId), null) !== null) uiSetSoon(marksKey(cardId), saved);
}

export function loadMarks(cardId: string | undefined): KnownMarks | null {
  if (!cardId) return null;
  return kept.get(cardId) ?? unpackMarks(uiGet<unknown>(marksKey(cardId), null));
}

/** The draft is gone. Its saved key goes with the draft's own. */
export function forgetMarks(cardId: string): void {
  kept.delete(cardId);
}

/** Forget those of cards that no longer exist. */
export function pruneMarks(known: ReadonlySet<string>): void {
  for (const id of [...kept.keys()]) if (!known.has(id)) kept.delete(id);
}
