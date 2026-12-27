// What the window knows about the projects' worktrees beyond git's own list, and
// what can be done with one (issue 2257).
//
// App reads and owns all of it: git's numbers, GitHub's answer (the one Awaiting
// PRs hangs on too: nothing here asks again), which worktrees are being removed,
// and the steps of finishing one. It is handed over here because a worktree is
// drawn in two places that are far from App: the details of an item, on a board
// inside a dockview panel or a popped-out window, and the Manage worktrees window.
import * as React from 'react';
import type { ProjectPullRequests, ProjectStats } from '../../../shared/projects';

export interface WorktreeFacts {
  /** by project id; a project whose numbers could not be read is not in it */
  stats: ReadonlyMap<string, ProjectStats>;
  prs: ReadonlyMap<string, ProjectPullRequests>;
  /** being removed right now, by `pathKey` (issue 2184) */
  removing: ReadonlySet<string>;
}

/** Each is absent when the app cannot do it: no editor found, or an older main. */
export interface WorktreeActions {
  newSession?: (folder: string) => void;
  openInEditor?: (projectId: string, folder: string) => void;
  setHidden?: (projectId: string, hiddenWorktrees: string[]) => void;
  update?: (projectId: string, folder: string) => void;
  openPr?: (projectId: string, folder: string) => void;
  mergeLocal?: (projectId: string, folder: string) => void;
  remove?: (projectId: string, folder: string) => void;
  goToSession?: (cardId: string) => void;
}

const NOTHING: WorktreeFacts = { stats: new Map(), prs: new Map(), removing: new Set() };
let facts = NOTHING;
let actions: WorktreeActions = {};
const listeners = new Set<() => void>();

export function setWorktreeFacts(next: WorktreeFacts): void {
  if (next.stats === facts.stats && next.prs === facts.prs && next.removing === facts.removing) return;
  facts = next;
  for (const l of [...listeners]) l();
}

export function useWorktreeFacts(): WorktreeFacts {
  return React.useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => facts
  );
}

/** Read when a menu opens or a button is pressed, so there is nothing to subscribe to. */
export const worktreeActions = (): WorktreeActions => actions;
export function setWorktreeActions(next: WorktreeActions): void {
  actions = next;
}
