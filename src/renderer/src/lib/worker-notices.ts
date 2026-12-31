// What a card says about a session that a PM started, after its user has moved it
// to another AI or picked another mode for it (issue 2344):
//
//   * the AI it is on now cannot be held to the PM's mode;
//   * the mode chip went back, because it can, and the PM's mode is stricter.
//
// Each answers something the user has just done in this window, so it is kept
// here and not in main: after a restart it is no news any more. One per card, the
// newest: a second pick of a mode replaces what was said of the first. In a module
// and not in the card, so that it is still there when the card is popped out.
import React from 'react';
import type { AutonomyMode } from '../../../shared/sessions';

export type WorkerNotice = { kind: 'limit-gone'; ai: string } | { kind: 'mode-kept'; mode: AutonomyMode };

const said = new Map<string, WorkerNotice>();
const listeners = new Set<() => void>();
const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** null = nothing (any more). */
export function sayOfWorker(cardId: string, notice: WorkerNotice | null): void {
  if (notice) said.set(cardId, notice);
  else if (!said.delete(cardId)) return;
  for (const l of [...listeners]) l();
}

/** What came of a mode that was picked: `kept` is the one the card stayed on, null when it was taken. */
export function sayOfWorkerMode(cardId: string, kept: AutonomyMode | null): void {
  if (kept) sayOfWorker(cardId, { kind: 'mode-kept', mode: kept });
  // a mode that was taken says nothing of an AI without a limit
  else if (said.get(cardId)?.kind === 'mode-kept') sayOfWorker(cardId, null);
}

/** The app has put a mode on the card itself: "stays at" another one is no longer so. */
export function workerModeNow(cardId: string, mode: AutonomyMode): void {
  const notice = said.get(cardId);
  if (notice?.kind === 'mode-kept' && notice.mode !== mode) sayOfWorker(cardId, null);
}

export function useWorkerNotice(cardId: string): WorkerNotice | undefined {
  const read = (): WorkerNotice | undefined => said.get(cardId);
  return React.useSyncExternalStore(subscribe, read, read);
}
