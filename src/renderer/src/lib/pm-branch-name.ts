// The branch a PM works on, for the name on its row (issue 2354).
//
// `branchOfPm` answers it (issue 2355), out of git's last list of the project's
// worktrees; nothing else in the list asks.
import React from 'react';
import { branchOfPm } from '../../../shared/pm-branch';
import { projectOfPm } from '../../../shared/project-pms';
import { sessionStore } from '../store/session-store';

const subscribe = (cb: () => void): (() => void) => sessionStore.subscribe(cb);

/** undefined when it is on no branch, or git could not say */
export function pmBranchName(cardId: string): string | undefined {
  const { sessions, projects } = sessionStore.getState();
  const session = sessions.find((s) => s.id === cardId);
  const project = projects.find((p) => p.id === projectOfPm(projects, cardId)?.id);
  return session?.folder && project ? branchOfPm(session.folder, project) : undefined;
}

export function usePmBranchName(cardId: string): string | undefined {
  return React.useSyncExternalStore(subscribe, () => pmBranchName(cardId));
}
