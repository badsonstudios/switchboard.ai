// How a project group's heading looks in the sessions list (#1801):
// Settings ▸ Appearance ▸ Project group style.
//
// Dan picked three out of the mockup (`docs/img/1801-project-groups/
// project-groups-b-variants.html`, 2026-12-11) and asked for all three behind
// a setting, "Label on a bar" by default. All three are full-width dividers:
// none boxes the group and none indents the project cards, because a project
// card is already a box and so is each worktree inside it.
//
// THE NAMES ARE THE MOCKUP'S: B1 is `rule`, B2 is `bar`, B3 is `bracket`.
//
// ONLY THE SESSIONS LIST follows this; the strip keeps its pill. The drawing
// is in `components/ProjectGroupHeader.tsx`. Built like `lib/group-style.ts`:
// purely how the window draws, so a renderer store over the ui blob.
import * as React from 'react';
import { uiGet, uiSet } from './ui-state';

/** In the mockup's order: B1, B2, B3. */
export const PROJECT_GROUP_STYLES = ['rule', 'bar', 'bracket'] as const;

export type ProjectGroupStyle = (typeof PROJECT_GROUP_STYLES)[number];

/** B2, Dan's pick */
export const DEFAULT_PROJECT_GROUP_STYLE: ProjectGroupStyle = 'bar';

/** the ui-blob key */
export const PROJECT_GROUP_STYLE_KEY = 'projectGroupStyle';

/** The mockup's line thickness. A starting point Dan chose, not a setting. */
export const PROJECT_GROUP_LINE = 3;

/** A stored value, or the default for anything that is not one of the three. */
export function projectGroupStyleOf(raw: unknown): ProjectGroupStyle {
  return PROJECT_GROUP_STYLES.includes(raw as ProjectGroupStyle)
    ? (raw as ProjectGroupStyle)
    : DEFAULT_PROJECT_GROUP_STYLE;
}

let current: ProjectGroupStyle = DEFAULT_PROJECT_GROUP_STYLE;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Read the stored style, once the ui blob has loaded (App calls this). */
export function initProjectGroupStyle(): void {
  current = projectGroupStyleOf(uiGet<unknown>(PROJECT_GROUP_STYLE_KEY, undefined));
  emit();
}

/** Settings ▸ Appearance: the list changes at once, no restart. */
export function setProjectGroupStyle(next: ProjectGroupStyle): void {
  current = projectGroupStyleOf(next);
  uiSet(PROJECT_GROUP_STYLE_KEY, current);
  emit();
}

/** React binding. */
export function useProjectGroupStyle(): ProjectGroupStyle {
  return React.useSyncExternalStore(
    subscribe,
    () => current,
    () => DEFAULT_PROJECT_GROUP_STYLE
  );
}

/** Tests only. */
export function resetProjectGroupStyleForTests(style: ProjectGroupStyle = DEFAULT_PROJECT_GROUP_STYLE): void {
  current = style;
  emit();
}
