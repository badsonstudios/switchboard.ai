// How the Sessions list is drawn (issue 2198): Settings ▸ Appearance ▸
// Sessions list look. Dan's pick off the mockups, 2026-12-24: "it'd be cool to
// have options for that: A or C".
//
//   boxed    every worktree, group and busy session in a box or a tint of its
//            own. The look from before, and the default.
//   tree     "Tree lines": thin grey lines join a row to what it is under, as
//            in a file explorer. No box and no fill inside a project.
//   column   "Status column": the same tree in the names alone, with every AI
//            icon in one straight column, and a flag at the edge of a row that
//            needs you.
//
// ONLY THE SESSIONS LIST DOWN THE SIDE follows this. Its rows are drawn by the
// same components everywhere (`SessionRow`, and the strip's lists use it too),
// so the look reaches them through a context that the list alone provides:
// anywhere else they are boxed, whatever is stored.
//
// Built like `lib/group-style.ts`: how the window draws, so a renderer store
// over the ui blob. The drawing is `theme/list-look.css`.
import * as React from 'react';
import { uiGet, uiSet } from './ui-state';

export const LIST_LOOKS = ['boxed', 'tree', 'column'] as const;

export type ListLook = (typeof LIST_LOOKS)[number];

export const DEFAULT_LIST_LOOK: ListLook = 'boxed';

/** the ui-blob key */
export const LIST_LOOK_KEY = 'sessionsListLook';

/** A stored value, or the default for anything that is not one of the three. */
export function listLookOf(raw: unknown): ListLook {
  return LIST_LOOKS.includes(raw as ListLook) ? (raw as ListLook) : DEFAULT_LIST_LOOK;
}

let current: ListLook = DEFAULT_LIST_LOOK;
const listeners = new Set<() => void>();

function emit(): void {
  for (const l of listeners) l();
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Read the stored look, once the ui blob has loaded (App calls this). */
export function initListLook(): void {
  current = listLookOf(uiGet<unknown>(LIST_LOOK_KEY, undefined));
  emit();
}

/** Settings ▸ Appearance: the list changes at once, no restart. */
export function setListLook(next: ListLook): void {
  current = listLookOf(next);
  uiSet(LIST_LOOK_KEY, current);
  emit();
}

/** The look that is set. The list itself and Settings read this; a row reads `useListLook`. */
export function useStoredListLook(): ListLook {
  return React.useSyncExternalStore(
    subscribe,
    () => current,
    () => DEFAULT_LIST_LOOK
  );
}

/** What a row, a worktree or a worker needs to know to draw itself. */
export interface ListLookHere {
  look: ListLook;
  /** the list is too narrow for a tag beside a name */
  narrow: boolean;
}

const BOXED: ListLookHere = { look: 'boxed', narrow: false };

/** Provided by the Sessions list. Without one, everything is boxed. */
export const ListLookContext = React.createContext<ListLookHere>(BOXED);

/** `plain`: one of the two looks with no boxes. */
export function useListLook(): ListLookHere & { plain: boolean } {
  const here = React.useContext(ListLookContext);
  return { ...here, plain: here.look !== 'boxed' };
}

/** Tests only. */
export function resetListLookForTests(look: ListLook = DEFAULT_LIST_LOOK): void {
  current = look;
  emit();
}
