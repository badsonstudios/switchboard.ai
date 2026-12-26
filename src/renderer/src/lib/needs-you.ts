// Everything that is waiting on the user, from every project (issue 2249, DESIGN
// 5.40 part E): the lines of the Needs you block at the top of the Sessions list.
//
// The window's one list of held requests, joined to the session that asks and to
// its project. The session's own card, the PM session's strip and Events read the
// same list, which is what keeps them in step: main says that a request ended,
// however it ended, and it is gone from all of them.
//
// THE USER'S LIST AND NOBODY ELSE'S: nothing here goes to any AI.
//
// Pure but for the hook at the end.
import * as React from 'react';
import type { PermissionRequestDto } from '../../../shared/ipc/permissions';
import type { RailProject, RailSession } from '../model/types';
import { sessionStore } from '../store/session-store';
import type { WorkspaceId } from './workspaces';

export interface NeedsYouLine {
  request: PermissionRequestDto;
  cardId: string;
  /** the session's name, as the list has it now */
  session: string;
  /** absent for a session in a folder that is in no project */
  project?: { name: string; color: string };
}

/**
 * One line for each held request, oldest first (the ledger's own order). A new
 * one comes last, so it moves none of those that are there.
 *
 * A request whose session is in no list has no line: there is nothing to open,
 * and nobody left to answer. It is a session that is closing.
 */
export function needsYouLines(
  ledger: readonly PermissionRequestDto[],
  sessions: readonly RailSession[],
  projects: readonly Pick<RailProject, 'id' | 'name' | 'color'>[],
  workspaces: ReadonlyMap<string, WorkspaceId>
): NeedsYouLine[] {
  return ledger.flatMap((request) => {
    const s =
      sessions.find((x) => x.id === request.cardId) ?? sessions.find((x) => x.liveId === request.sessionId);
    if (!s) return [];
    const p = projects.find((x) => x.id === workspaces.get(s.id));
    return [
      { request, cardId: s.id, session: s.title, ...(p ? { project: { name: p.name, color: p.color } } : {}) },
    ];
  });
}

const subscribe = (l: () => void): (() => void) => sessionStore.subscribe(l);

/** The same, kept current. */
export function useNeedsYou(): NeedsYouLine[] {
  // each by itself: the rest of the state changes all the time
  const pendingPermissions = React.useSyncExternalStore(subscribe, () => sessionStore.getState().pendingPermissions);
  const sessions = React.useSyncExternalStore(subscribe, () => sessionStore.getState().sessions);
  const projects = React.useSyncExternalStore(subscribe, () => sessionStore.getState().projects);
  const workspaces = React.useSyncExternalStore(subscribe, () => sessionStore.getWorkspaces());
  return React.useMemo(
    () => (pendingPermissions.length === 0 ? NONE : needsYouLines(pendingPermissions, sessions, projects, workspaces)),
    [pendingPermissions, sessions, projects, workspaces]
  );
}

const NONE: NeedsYouLine[] = [];
