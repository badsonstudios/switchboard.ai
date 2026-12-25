// What a card asks before it moves to its new folder (issue 2190), and in what
// order. Pure: the card draws it (`components/MovedFolder.tsx`), main decides
// and does it (`main/sessions/moved-folder.ts`).
import type { MovedFolderLook, MovedNote, MovedOther } from '../../../shared/moved-folder';

export type MoveQuestion = 'other-project' | 'projects' | 'others' | 'conversation';

/** Nothing to ask is the ordinary case: the card just starts in its new folder. */
export function questionsOf(look: MovedFolderLook): MoveQuestion[] {
  return [
    // a project never goes to what is plainly another repository, so that question is enough
    ...(look.otherProject ? (['other-project'] as const) : look.projects.length > 0 ? (['projects'] as const) : []),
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

interface Words {
  key: string;
  vars: Record<string, string | number>;
}

/** The words for one note, for `t`, a line each. */
export function noteWords(n: MovedNote): Words[] {
  const of = (key: string, vars: Words['vars'] = {}): Words => ({ key: `movedFolder.${key}`, vars });
  switch (n.kind) {
    case 'links-mended':
      return [of('linksMended')];
    case 'links-broken':
      return [
        n.folder
          ? of('linksBroken', { command: n.command, folder: n.folder })
          : of('linksBrokenElsewhere', { command: n.command }),
      ];
    case 'other-remote':
      return [of('otherRemote', { was: n.was, now: n.now })];
    case 'copy':
      return [of('copy', { folder: n.folder, original: n.original })];
    case 'git-unread':
      // no reason: it is on a network share, where git is never asked
      return [
        n.reason ? of('gitUnread', { folder: n.folder, reason: n.reason }) : of('gitNetwork', { folder: n.folder }),
        ...(n.name ? [of('projectWaits', { name: n.name })] : []),
        ...(n.reason ? [n.command ? of('gitUnreadRun', { command: n.command }) : of('gitUnreadThen')] : []),
      ];
    case 'project-taken':
      return [of('projectTaken', { name: n.name, other: n.other })];
    case 'project-stays':
      return [of('projectStays', { name: n.name })];
    case 'sessions-stay':
      return [of('othersStay', namesOf(n.titles))];
  }
}

const SAYS_WHY = new Set<MovedNote['kind']>(['other-remote', 'git-unread', 'copy', 'links-broken']);

/** The card waits because nothing proves the folder, and no note says that. */
export function needsReason(sure: boolean, notes: readonly MovedNote[]): boolean {
  return !sure && !notes.some((n) => SAYS_WHY.has(n.kind));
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
