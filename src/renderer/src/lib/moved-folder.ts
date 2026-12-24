// What a card asks before it moves to its new folder (issue 2190), and in what
// order. Pure: the card draws it (`components/MovedFolder.tsx`), main decides
// and does it (`main/sessions/moved-folder.ts`).
import type { MovedFolderLook, MovedNote, MovedOther } from '../../../shared/moved-folder';

export type MoveQuestion = 'other-project' | 'others' | 'conversation';

/** Nothing to ask is the ordinary case: the card just starts in its new folder. */
export function questionsOf(look: MovedFolderLook): MoveQuestion[] {
  return [
    ...(look.otherProject ? (['other-project'] as const) : []),
    ...(look.others.length > 0 ? (['others'] as const) : []),
    ...(look.conversation === 'may-start-new' || look.conversation === 'starts-new' ? (['conversation'] as const) : []),
  ];
}

const NAMES_SHOWN = 6;

/** `a, b, c` and how many more there are. */
export function namesOf(titles: readonly string[]): { names: string; more: number } {
  return { names: titles.slice(0, NAMES_SHOWN).join(', '), more: Math.max(0, titles.length - NAMES_SHOWN) };
}

/** The others whose own conversation may not come along. */
export function unsureOf(others: readonly MovedOther[]): string[] {
  return others.filter((o) => o.conversation === 'may-start-new' || o.conversation === 'starts-new').map((o) => o.title);
}

/** The words for one note, for `t`. */
export function noteWords(n: MovedNote): { key: string; vars: Record<string, string> } {
  switch (n.kind) {
    case 'links-mended':
      return { key: 'movedFolder.linksMended', vars: {} };
    case 'links-broken':
      return n.folder
        ? { key: 'movedFolder.linksBroken', vars: { command: n.command, folder: n.folder } }
        : { key: 'movedFolder.linksBrokenElsewhere', vars: { command: n.command } };
    case 'project-taken':
      return { key: 'movedFolder.projectTaken', vars: { name: n.name, other: n.other } };
    case 'project-stays':
      return { key: 'movedFolder.projectStays', vars: { name: n.name } };
  }
}

// ── telling the Sessions list ──────────────────────────────────────────────
//
// A project's record follows its folder in main. The list reads projects when
// the window is focused and when a turn ends, and a move is neither.

const listeners = new Set<() => void>();

export function onFoldersMoved(cb: () => void): () => void {
  listeners.add(cb);
  return () => void listeners.delete(cb);
}

export function foldersMoved(): void {
  for (const cb of [...listeners]) cb();
}
