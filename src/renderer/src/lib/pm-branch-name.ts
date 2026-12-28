// The branch a PM works on, for the name on its row (issue 2354).
//
// The session's own folder answers for now: the worktree it is in, as git last
// listed it. Step 4 (issue 2355) gives a PM a branch of its own and answers it
// here; nothing else in the list asks.
import React from 'react';
import { projectOfPm } from '../../../shared/project-pms';
import { sessionStore } from '../store/session-store';
import { worktreeOfSession } from './list-order';

const subscribe = (cb: () => void): (() => void) => sessionStore.subscribe(cb);

/** undefined when it is on no branch, or git could not say */
export function pmBranchName(cardId: string): string | undefined {
  const { sessions, projects } = sessionStore.getState();
  const session = sessions.find((s) => s.id === cardId);
  const worktrees = projects.find((p) => p.id === projectOfPm(projects, cardId)?.id)?.worktrees;
  if (!session || !worktrees) return undefined;
  const at = worktreeOfSession(session, worktrees);
  return worktrees.find((w) => w.path === at)?.branch ?? undefined;
}

export function usePmBranchName(cardId: string): string | undefined {
  return React.useSyncExternalStore(subscribe, () => pmBranchName(cardId));
}
