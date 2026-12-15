// Each live session's prompt-cache fact (#1613), as main last reported it.
//
// It rides the usage report (`sessions:usage`), which carries the transcript
// snapshot whole. This store is the card chip's own, so the card needs no new
// state: it installs ONE listener the first time a chip asks (so with the
// setting Off nothing here runs at all), and pulls every live session's report
// once then (`sessions:usageAll`), so a card that mounts mid-session, or after
// a reload, has its fact without waiting for the next reply.
import React from 'react';
import { answered } from '../../../shared/ipc/refusal';
import { promptCacheFactOf, type PromptCacheFact } from '../../../shared/prompt-cache';

const facts = new Map<string, PromptCacheFact | undefined>();
const listeners = new Map<string, Set<() => void>>();
let installed = false;

function same(a: PromptCacheFact | undefined, b: PromptCacheFact | undefined): boolean {
  return a === b || (!!a && !!b && a.at === b.at && a.ttl === b.ttl);
}

function put(sessionId: string, next: PromptCacheFact | undefined): void {
  const had = facts.has(sessionId);
  const prev = facts.get(sessionId);
  facts.set(sessionId, next);
  if (had && same(prev, next)) return;
  for (const fn of [...(listeners.get(sessionId) ?? [])]) {
    try {
      fn();
    } catch {
      /* fail-open */
    }
  }
}

/**
 * One usage report, pushed or pulled. A report without a fact (no cache touched
 * yet, a compaction, another AI) clears it; so does an exited session's.
 */
export function absorbUsageReport(raw: unknown): void {
  if (!raw || typeof raw !== 'object') return;
  const r = raw as { sessionId?: unknown; promptCache?: unknown; ended?: unknown };
  if (typeof r.sessionId !== 'string') return;
  put(r.sessionId, r.ended === true ? undefined : promptCacheFactOf(r.promptCache));
}

function install(): void {
  if (installed) return;
  installed = true;
  const sessions = typeof window === 'undefined' ? undefined : window.switchboard?.sessions;
  sessions?.onUsage?.((snap) => absorbUsageReport(snap));
  void sessions
    ?.usageAll?.()
    .then((reply) => {
      const list = answered(reply);
      if (!Array.isArray(list)) return;
      for (const snap of list) {
        const id = (snap as { sessionId?: unknown } | null)?.sessionId;
        // a push that beat the answer is newer
        if (typeof id === 'string' && !facts.has(id)) absorbUsageReport(snap);
      }
    })
    .catch(() => {});
}

export function subscribePromptCacheFact(sessionId: string, fn: () => void): () => void {
  install();
  let set = listeners.get(sessionId);
  if (!set) listeners.set(sessionId, (set = new Set()));
  set.add(fn);
  return () => {
    set.delete(fn);
    if (set.size === 0) listeners.delete(sessionId);
  };
}

export function getPromptCacheFact(sessionId: string): PromptCacheFact | undefined {
  return facts.get(sessionId);
}

/** This session's fact, live. */
export function usePromptCacheFact(sessionId: string): PromptCacheFact | undefined {
  const subscribe = React.useCallback((fn: () => void) => subscribePromptCacheFact(sessionId, fn), [sessionId]);
  return React.useSyncExternalStore(subscribe, () => facts.get(sessionId));
}

/** Tests only: forget everything, including that the listener is installed. */
export function resetPromptCacheFactsForTests(): void {
  facts.clear();
  listeners.clear();
  installed = false;
}
