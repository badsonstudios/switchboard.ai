// Which replies are folded, kept across a relaunch (issue 1609).
//
// KEYED BY CARD, for the reason `feedVerbosity.<cardId>` and the composer
// draft are (`composer-draft.ts` says it at length): the live session id churns,
// a resume mints a new one, and a fold filed under it would be lost by the very
// relaunch it is meant to survive. Within the card each fold is keyed by its
// prompt's message id (`reply-folds.ts`), so a different conversation in the
// same card simply matches none of them.
//
// Only DURABLE keys are written. A `seq:` key names a block by a number the
// next replay reassigns, so after a relaunch it would fold somebody else's
// reply; it lives in memory for this run only.
//
// BOUNDED: the newest `REPLY_FOLDS_KEPT` keys per card, so a card that lives
// for months cannot grow the workspace file without limit. And PRUNED with the
// other card-keyed records at boot (`SessionGrid.tsx`), so a closed card's
// folds go with it.
import { uiAll, uiDelete, uiGet, uiSet } from './ui-state';

const PREFIX = 'feedReplyFolds.';

/** how many folded replies one card remembers across a relaunch */
export const REPLY_FOLDS_KEPT = 200;

/** may this key be written down? See the header. */
export function isDurableReplyKey(key: string): boolean {
  return !key.startsWith('seq:');
}

/** The folds a card had, as written. Nothing for a card with no durable id. */
export function loadReplyFolds(cardId: string | undefined): string[] {
  if (!cardId) return [];
  const v = uiGet<unknown>(PREFIX + cardId, []);
  return Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string' && isDurableReplyKey(k)) : [];
}

/** Write a card's folds: the durable ones, newest last, at most the cap. */
export function saveReplyFolds(cardId: string | undefined, keys: Iterable<string>): void {
  if (!cardId) return;
  const kept = [...keys].filter(isDurableReplyKey).slice(-REPLY_FOLDS_KEPT);
  if (kept.length > 0) uiSet(PREFIX + cardId, kept);
  else if (uiAll()[PREFIX + cardId] !== undefined) uiDelete([PREFIX + cardId]);
}

/** The keys of cards that no longer exist. Nothing for an empty `known`, the
 *  guard the draft prunes have: an empty set is a failed read, not "no cards". */
export function staleReplyFoldKeys(blob: Readonly<Record<string, unknown>>, known: ReadonlySet<string>): string[] {
  if (known.size === 0) return [];
  return Object.keys(blob).filter((k) => k.startsWith(PREFIX) && !known.has(k.slice(PREFIX.length)));
}

/** Retire the folds of cards that no longer exist. */
export function pruneReplyFolds(known: ReadonlySet<string>): void {
  uiDelete(staleReplyFoldKeys(uiAll(), known));
}
