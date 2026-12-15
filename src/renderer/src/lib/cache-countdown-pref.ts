// Settings ▸ Sessions ▸ "Prompt cache countdown" (#1613): Off, in a tooltip, or
// always visible on the session card. OFF BY DEFAULT (owner, 2026-12-14:
// "build it, off by default").
//
// The `lib/paste-fold-pref` shape: a key in the workspace `ui` blob, a
// subscriber set, and `useSyncExternalStore` in components. Workspace-wide.
import React from 'react';
import { uiGet, uiSet } from './ui-state';

/** The ui-blob key. Named, because a key is a contract on disk. */
export const CACHE_COUNTDOWN_KEY = 'cacheCountdown';

export type CacheCountdownMode = 'off' | 'tooltip' | 'always';

export const CACHE_COUNTDOWN_MODES: readonly CacheCountdownMode[] = ['off', 'tooltip', 'always'];

/** Anything that is not one of the modes is Off: a blob outlives the code. */
export function cacheCountdownModeOf(raw: unknown): CacheCountdownMode {
  return CACHE_COUNTDOWN_MODES.includes(raw as CacheCountdownMode) ? (raw as CacheCountdownMode) : 'off';
}

export function getCacheCountdownMode(): CacheCountdownMode {
  return cacheCountdownModeOf(uiGet<unknown>(CACHE_COUNTDOWN_KEY, undefined));
}

const listeners = new Set<() => void>();

/** Set and persist. A no-op write announces nothing. */
export function setCacheCountdownMode(next: CacheCountdownMode): void {
  const value = cacheCountdownModeOf(next);
  if (getCacheCountdownMode() === value) return;
  uiSet(CACHE_COUNTDOWN_KEY, value);
  for (const fn of [...listeners]) {
    try {
      fn();
    } catch {
      /* fail-open: a bad subscriber costs its own update, not everyone's */
    }
  }
}

export function subscribeCacheCountdownMode(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** The mode, live: a change in Settings reaches every card at once. */
export function useCacheCountdownMode(): CacheCountdownMode {
  return React.useSyncExternalStore(subscribeCacheCountdownMode, getCacheCountdownMode);
}
