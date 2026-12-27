// What the one automatic upgrade did (issue 2260), for the window: main has it
// in the workspace file; here is whether it is on screen. It is, from the first
// start on, until the user closes it, and again whenever they ask for it.
import React from 'react';
import { answered } from '../../../shared/ipc/refusal';
import type { UpgradeSummary } from '../../../shared/upgrade';
import { pinsNoticeRead } from './pinned-cards';

let summary: UpgradeSummary | null = null;
let open = false;
const listeners = new Set<() => void>();

const emit = (): void => {
  for (const l of [...listeners]) l();
};

const subscribe = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Ask main for it, once (App calls this). No answer = there is none to show. */
export async function loadUpgradeSummary(): Promise<void> {
  const got = answered(await Promise.resolve(window.switchboard?.workspace?.upgradeSummary?.()).catch(() => null));
  summary = got ?? null;
  open = summary !== null && summary.read !== true;
  emit();
}

export const hasUpgradeSummary = (): boolean => summary !== null;

/** Help, "What the Update Changed". */
export function showUpgradeSummary(): void {
  if (summary === null || open) return;
  open = true;
  emit();
}

export function closeUpgradeSummary(): void {
  if (!open || summary === null) return;
  open = false;
  if (!summary.read) {
    summary = { ...summary, read: true };
    window.switchboard?.workspace?.upgradeRead?.();
    // it has said how many pinned sessions there are: not a second strip after this one
    if (summary.counts.pinned) pinsNoticeRead();
  }
  emit();
}

const shown = (): UpgradeSummary | null => (open ? summary : null);

export function useUpgradeSummary(): UpgradeSummary | null {
  return React.useSyncExternalStore(subscribe, shown, shown);
}

/** Tests only. */
export function resetUpgradeSummaryForTests(): void {
  summary = null;
  open = false;
  emit();
}
