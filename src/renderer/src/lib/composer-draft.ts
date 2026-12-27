// The unsent prompt, kept (#485, P2-E10-12).
//
// Typed-but-unsent composer text was bare React state, which meant it lived
// exactly as long as the component did — and the component dies more often than
// anyone expects: switching a card to another tab unmounts the Session panel
// (nothing is `keepMounted` since #873 took the Terminal panel), the
// stranded-popout rescue rebuilds the card from its record, and quitting
// obviously ends it. Two
// sentences of a half-written prompt is a real thing to lose, and the user has
// no way to get it back.
//
// WHERE IT GOES: the workspace `ui` blob, over `workspace.getUi`/`setUi`. NOT
// localStorage — the packaged renderer is served from a random loopback port, so
// its origin changes every launch and anything stored against it is gone by the
// next one (P2-E15-06's measured rule; `ui-state.ts` says it again at the top).
//
// SAVE ON CHANGE, NOT ON QUIT, and that is the whole design. A save-on-quit
// draft survives exactly one of the three ways it gets lost. `uiSetSoon` writes
// the in-memory blob synchronously and only debounces the IPC, so a remount that
// happens a tick later reads back what the user typed with nothing to wait for.
//
// KEYED BY CARD, NOT BY SESSION. The live session id churns — a resume mints a
// new one — so a draft filed under it would be orphaned by the very restart it
// is supposed to survive. `cardId` is the durable key (the same reason
// `feedVerbosity.<cardId>` uses it), which is also what makes "a suspended card
// gets its draft back when it resumes" true for free.
//
// ...and therefore it is PRUNED with everything else that is card-keyed, at the
// boot sweep in `SessionGrid.tsx` beside `prunePresentation`, `prunePins` and
// the rest. This one earns its place there more than its neighbours do: a
// verbosity is a short enum written when someone deliberately changes a
// setting, while a draft is written by TYPING — everyone, on every card — and
// its payload is whatever they pasted.
import { draftKeyOf } from '../../../shared/composer-draft-keys';
import { uiAll, uiDelete, uiGet, uiSetSoon } from './ui-state';
import type { FoldedPaste } from './paste-fold';
import { forgetMarks, marksKey, MARKS_PREFIX, MAX_DRAFT_CHARS, pruneMarks } from './composer-marks';

const PREFIX = draftKeyOf('');
/**
 * The folded pastes behind a draft's tokens (issue 1661), one key per card
 * beside the draft itself. A sibling key rather than a new draft format, so a
 * draft an older build wrote still loads, and so is everything pruned with it.
 */
const PASTES_PREFIX = 'composerPastes.';

/** What `lib/hand-to-pm` put in a PM's box, by the card it came from: pruned with that card. */
export const HANDED_PREFIX = 'handedToPm.';

/** The pastes key for one card. */
export function pastesKey(cardId: string): string {
  return `${PASTES_PREFIX}${cardId}`;
}

/** One key per card. Namespaced, like every other per-card ui key. */
export const draftKey = draftKeyOf;

/**
 * A ceiling on what one card may park in the workspace file.
 *
 * The whole blob is structure-cloned to main on every push and re-serialized on
 * every save, so an unbounded value here is an unbounded cost paid by every
 * OTHER preference too. 100k characters is around thirty pages — far past any
 * prompt anyone types and far short of a workspace file that hurts. Past it the
 * draft simply is not persisted: it stays in the box for as long as the view
 * lives, which is exactly where it was before this feature existed.
 */
export { MAX_DRAFT_CHARS };

/**
 * The draft keys in `blob` whose card is gone — the pure half, so the sweep is
 * testable without a grid. Same shape as `prunePresentation`'s.
 *
 * An EMPTY known-set returns nothing rather than everything: "the card list
 * failed to load" and "you have no cards" are the same value here, and only one
 * of them means it is safe to delete someone's unsent prompts.
 */
export function staleDraftKeys(
  blob: Readonly<Record<string, unknown>>,
  known: ReadonlySet<string>
): string[] {
  if (known.size === 0) return [];
  return Object.keys(blob).filter(
    (k) =>
      (k.startsWith(PREFIX) && !known.has(k.slice(PREFIX.length))) ||
      (k.startsWith(PASTES_PREFIX) && !known.has(k.slice(PASTES_PREFIX.length))) ||
      (k.startsWith(MARKS_PREFIX) && !known.has(k.slice(MARKS_PREFIX.length))) ||
      (k.startsWith(HANDED_PREFIX) && !known.has(k.slice(HANDED_PREFIX.length)))
  );
}

/** Retire the drafts of cards that no longer exist. */
export function pruneDrafts(known: ReadonlySet<string>): void {
  uiDelete(staleDraftKeys(uiAll(), known));
  if (known.size === 0) return;
  for (const id of [...held.keys()]) if (!known.has(id)) held.delete(id);
  pruneMarks(known);
}

/**
 * A draft WITH folded pastes that is too big for the workspace file, held in
 * memory for the life of the window (issue 1661).
 *
 * A folded paste is exactly the kind of text that passes the ceiling below (a
 * whole file, a long log), and a draft that is not persisted is lost the next
 * time the box remounts: a tab switch, a popout. This map is what the box
 * reads back in those cases. A popout is a second document in the SAME
 * renderer, so it sees this map too. Only a restart loses an over-ceiling
 * draft, which is what the ceiling has always meant.
 *
 * Only drafts with pastes are held, so the draft behaviour pinned before this
 * existed is unchanged.
 */
const held = new Map<string, { text: string; pastes: FoldedPaste[] }>();

/** Cards whose box holds more than is ever saved, so nothing else here knows of it. */
const tooLong = new Set<string>();

/** Is there anything typed there and not sent? Asked before a card is closed with nobody looking (issue 2147). */
export function hasDraft(cardId: string): boolean {
  return tooLong.has(cardId) || loadDraft(cardId).trim() !== '' || loadDraftPastes(cardId).length > 0;
}

/** How long it is, with the text behind its folded pastes. `Infinity`: longer than is kept, so nobody here knows. */
export function draftSize(cardId: string): number {
  if (tooLong.has(cardId)) return Infinity;
  return loadDraftPastes(cardId).reduce((n, p) => n + p.text.length + p.token.length, loadDraft(cardId).length);
}

function isPaste(v: unknown): v is FoldedPaste {
  const p = v as FoldedPaste;
  return (
    !!p &&
    typeof p === 'object' &&
    typeof p.id === 'number' &&
    typeof p.token === 'string' &&
    p.token !== '' &&
    typeof p.text === 'string'
  );
}

/**
 * What this card had typed, or ''.
 *
 * Tolerant of anything that is not a string — a hand-edited workspace file, or
 * a key an older build wrote — because a composer that throws on mount is a
 * card you cannot use, and the value it is protecting is a draft.
 */
export function loadDraft(cardId: string | undefined): string {
  if (!cardId) return '';
  const mem = held.get(cardId);
  if (mem) return mem.text;
  const v = uiGet<unknown>(draftKey(cardId), '');
  return typeof v === 'string' ? v : '';
}

/**
 * Remember this card's draft. Called on every keystroke; the debounce and the
 * synchronous cache write both live in `uiSetSoon`.
 *
 * An EMPTY draft deletes the key rather than storing '', so a workspace with
 * forty cards nobody has typed into carries forty fewer entries — the "an empty
 * draft doesn't bloat the store" clause, enforced here rather than by a sweep.
 * WHITESPACE counts as empty, matching what the composer's own `sendable`
 * already thinks: three spaces is not a draft anyone wants back.
 *
 * A card with no id (a view rendered without one) simply does not persist:
 * there is no durable name to file it under, and inventing one would put a
 * draft on the wrong card after a restart.
 */
export function saveDraft(
  cardId: string | undefined,
  text: string,
  pastes: readonly FoldedPaste[] = []
): void {
  if (!cardId) return;
  // THE PASTES COUNT TOWARD THE CEILING, and the two keys are kept or dropped
  // TOGETHER: a saved draft whose pastes were not saved would come back with
  // tokens that stand for nothing, and send the token's words.
  const size = text.length + pastes.reduce((n, p) => n + p.text.length + p.token.length, 0);
  const keep = text.trim().length > 0 && size <= MAX_DRAFT_CHARS;
  if (!keep && text.trim().length > 0) tooLong.add(cardId);
  else tooLong.delete(cardId);
  uiSetSoon(draftKey(cardId), keep ? text : undefined);
  uiSetSoon(pastesKey(cardId), keep && pastes.length > 0 ? pastes.map((p) => ({ ...p })) : undefined);
  if (!keep && pastes.length > 0 && text.trim().length > 0) {
    held.set(cardId, { text, pastes: [...pastes] });
  } else {
    held.delete(cardId);
  }
}

/**
 * The folded pastes behind this card's draft, or none. Anything malformed is
 * dropped: its token then stays in the box as the words it is.
 */
export function loadDraftPastes(cardId: string | undefined): FoldedPaste[] {
  if (!cardId) return [];
  const mem = held.get(cardId);
  if (mem) return [...mem.pastes];
  const v = uiGet<unknown>(pastesKey(cardId), []);
  return Array.isArray(v) ? v.filter(isPaste) : [];
}

/**
 * The prompt went. Forget it — IMMEDIATELY, not on the debounce.
 *
 * The one asymmetry in this module, and it is deliberate: a draft that is late
 * to be saved costs a few hundred milliseconds of typing in a crash, while a
 * draft that is late to be CLEARED can be restored on top of an empty composer
 * after a send, which reads as the app un-sending your prompt.
 */
export function clearDraft(cardId: string | undefined): void {
  if (!cardId) return;
  held.delete(cardId);
  tooLong.delete(cardId);
  forgetMarks(cardId);
  uiDelete([draftKey(cardId), pastesKey(cardId), marksKey(cardId)]);
}
