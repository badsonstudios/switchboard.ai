// Whether projects wear their colours in the Sessions list: Settings ▸
// Appearance. It was made for groups (#1599) and has covered projects since they
// came; the groups are gone (issue 2257) and it is the projects' now.
//
// Dan, 2026-11-09: "Not any color, but the color for groups. I like mine on, but
// somebody may not."
//
// OFF draws every project in the theme's neutral grey (`--group-frame`) where
// its own colour went. Nothing else changes: status colours, the waiting and
// approval cues, focus, selection and the drop lines.
//
// The colour picked for each project is NOT touched: this is how the window
// draws, so it lives here in a renderer store (the ui blob) and never writes a
// project. Turning it back on shows every colour as it was.
import * as React from 'react';
import { uiGet, uiSet } from './ui-state';

/** the ui-blob key: the one of the group setting, so that a choice made there still holds */
export const PROJECT_COLOURS_KEY = 'groupColours';

/** what a project is drawn in while colours are off */
export const NEUTRAL_PROJECT_COLOUR = 'var(--group-frame)';

/** Stored values other than `false` read as ON: the default, and a blob from
 *  another build must not quietly take colour away. */
export function projectColoursOf(raw: unknown): boolean {
  return raw !== false;
}

/** The colour a project is drawn in: its own while colours are on, the neutral ink while they are off. */
export function drawnProjectColour(color: string, coloursOn: boolean): string {
  return coloursOn ? color : NEUTRAL_PROJECT_COLOUR;
}

let current = true;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Read the stored choice, once the ui blob has loaded (App calls this). */
export function initProjectColours(): void {
  current = projectColoursOf(uiGet<unknown>(PROJECT_COLOURS_KEY, undefined));
  emit();
}

/** Settings ▸ Appearance: the list changes at once, no restart. */
export function setProjectColours(on: boolean): void {
  current = on;
  uiSet(PROJECT_COLOURS_KEY, on);
  emit();
}

/** React binding. */
export function useProjectColours(): boolean {
  return React.useSyncExternalStore(
    subscribe,
    () => current,
    () => true
  );
}

/** Tests only. */
export function resetProjectColoursForTests(on = true): void {
  current = on;
  emit();
}
