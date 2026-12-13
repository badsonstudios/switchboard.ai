// The window's copy of which worktrees each card's session made (issue 1884).
// Pulled once at start (`sessions:worktreeClaimsAll`), then kept current by
// `sessions:worktreeClaims`. The project card matches them to its worktrees
// (`shared/worktree-maker`) and names the maker on an empty box.
//
// `session-workers.ts`'s shape (a module-level map and
// `useSyncExternalStore`): nothing here is a status or routes attention, and
// a popped-out card is a second document in the same renderer.
import * as React from 'react';
import type { WorktreeClaim } from '../../../shared/worktree-maker';

let byCard: ReadonlyMap<string, readonly WorktreeClaim[]> = new Map();
const listeners = new Set<() => void>();
const emit = (): void => {
  for (const l of listeners) l();
};
const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

const isClaim = (c: unknown): c is WorktreeClaim => {
  if (!c || typeof c !== 'object') return false;
  const o = c as Record<string, unknown>;
  return (
    typeof o.at === 'number' &&
    (typeof o.path === 'string' || typeof o.branch === 'string') &&
    (o.cwd === undefined || typeof o.cwd === 'string')
  );
};

/** A card's claims changed (`sessions:worktreeClaims`). Empty = it has none. */
export function setWorktreeClaims(cardId: string, claims: readonly unknown[]): void {
  const kept = claims.filter(isClaim);
  if (!byCard.has(cardId) && kept.length === 0) return;
  const next = new Map(byCard);
  if (kept.length > 0) next.set(cardId, kept);
  else next.delete(cardId);
  byCard = next;
  emit();
}

/** The window's first pull: every card at once. A push that already landed is newer and is kept. */
export function initWorktreeClaims(all: Readonly<Record<string, readonly unknown[]>>): void {
  const next = new Map(byCard);
  for (const [cardId, claims] of Object.entries(all)) {
    if (next.has(cardId) || !Array.isArray(claims)) continue;
    const kept = claims.filter(isClaim);
    if (kept.length > 0) next.set(cardId, kept);
  }
  if (next.size === byCard.size) return;
  byCard = next;
  emit();
}

/** Every card's claims, kept current. The same map until one changes. */
export function useWorktreeClaims(): ReadonlyMap<string, readonly WorktreeClaim[]> {
  return React.useSyncExternalStore(
    subscribe,
    () => byCard,
    () => byCard
  );
}

/** Tests only: back to nothing. */
export function resetWorktreeClaimsForTest(): void {
  byCard = new Map();
  emit();
}
