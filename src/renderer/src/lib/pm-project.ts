// Which project a new PM session is for (issue 2193), and a new worktree made
// with Ctrl+Shift+N (issue 2237): one rule, so the two cannot disagree.
//
// The form used to look only at the active session, and else took the first
// project there was. So a user who had just clicked a project in the Sessions
// list got a PM session in another one, already filled in and easy to miss.
import React from 'react';
import { pathKey } from '../../../shared/projects';
import type { RailProject, RailSession } from '../model/types';

export type SessionPlace = Pick<RailSession, 'id' | 'folder' | 'repoKey'>;

/**
 * What was clicked in the Sessions list, or the session worked in since when it
 * is not the one in front; `null` is neither, or something in no one project.
 */
export type Clicked = { project: string } | { session: string } | null;

function projectOfSession(
  projects: readonly RailProject[],
  s: SessionPlace | undefined
): RailProject | undefined {
  return s?.repoKey ? projects.find((p) => pathKey(p.commonDir) === s.repoKey) : undefined;
}

/** Whether a job for this folder is a job for this project. */
export function inProject(p: RailProject, folder: string | undefined): boolean {
  if (!folder) return false;
  return [p.primaryPath, ...(p.worktrees ?? []).map((w) => w.path)].some((x) => pathKey(x) === pathKey(folder));
}

/** Anything in the list that a press on does something of its own. */
const CONTROL = 'button, a, input, select, textarea, [role="menuitem"]';
/** The ones that ARE the header, the worktree box, the row or the group, for the keyboard. */
const SELECTS =
  '[data-rail-open], [data-project-toggle], [data-worktree-toggle], [data-rail-group-toggle], [data-project-group-toggle]';

/**
 * What a click in the Sessions list points at; `undefined` for one that points
 * at nothing, such as a row's close button or a project's own + PM.
 *
 * Read off the DOM, so that no part of a project's card has to be wired by
 * itself. A row is its session and not the card it is drawn in: a worker
 * session stands under its PM session, whichever project it works in.
 */
export function placeClicked(target: Element): Clicked | undefined {
  const control = target.closest(CONTROL);
  if (control && !control.matches(SELECTS)) return undefined;
  const session = target.closest('.rail-row')?.querySelector('[data-rail-open]')?.getAttribute('data-rail-open');
  if (session) return { session };
  const project = target
    .closest('[data-project-header], [data-project-worktree]')
    ?.closest('[data-project-card]')
    ?.getAttribute('data-project-card');
  if (project) return { project };
  return target.closest('[data-group-kind], [data-project-group]') ? null : undefined;
}

/**
 * The last click in the list, for as long as it is the last thing the user went
 * to. Going to another session by any other way (its tab, a key, a
 * notification, the board) is later than the click, and takes it back. A click
 * on a row moves the session in front too, and then both say the same. Going on
 * in the session that is in front already is `lib/session-use.ts`'s.
 */
export function useLastClicked(activeCard: string | null | undefined): {
  note: (what: Clicked) => void;
  read: () => Clicked;
} {
  const last = React.useRef<Clicked>(null);
  React.useLayoutEffect(() => {
    // nothing in front (a file, the board) is not a session gone to
    if (activeCard) last.current = null;
  }, [activeCard]);
  return React.useMemo(
    () => ({
      note: (what) => {
        last.current = what;
      },
      read: () => last.current,
    }),
    []
  );
}

export interface WhereNow {
  projects: readonly RailProject[];
  sessions: readonly SessionPlace[];
  activeCard: string | null | undefined;
  clicked?: Clicked;
}

/**
 * What the user means: what was clicked or worked in last, else the session in
 * front. A session in no project is its own folder. Only when nothing is meant
 * at all does a single project count, and of several none is taken, on
 * purpose: a wrong one that is already filled in reads as right.
 */
function placeMeant({ projects, sessions, activeCard, clicked }: WhereNow): { project?: RailProject; folder?: string } {
  const byId = (id: string | null | undefined): SessionPlace | undefined => sessions.find((s) => s.id === id);
  const project = clicked && 'project' in clicked ? projects.find((p) => p.id === clicked.project) : undefined;
  const session = (clicked && 'session' in clicked ? byId(clicked.session) : undefined) ?? byId(activeCard);
  const meant = project ?? projectOfSession(projects, session);
  if (!meant && session?.folder) return { folder: session.folder };
  return { project: meant ?? (projects.length === 1 ? projects[0] : undefined) };
}

/** The folder the top + PM starts at; `undefined` and its form asks. */
export function newPmFolder(w: WhereNow): string | undefined {
  const { project, folder } = placeMeant(w);
  return project?.primaryPath ?? folder;
}

/**
 * The project Ctrl+Shift+N makes a worktree in; `undefined` and its dialog asks.
 * A session's own folder is no answer here, because a worktree is made in a
 * project: then it asks too, unless there is only one project to pick.
 */
export function newWorktreeProject(w: WhereNow): RailProject | undefined {
  return placeMeant(w).project ?? (w.projects.length === 1 ? w.projects[0] : undefined);
}

/** The folder of the session in front, when it is in no project: always on offer in the form. */
export function looseFolder(w: Pick<WhereNow, 'projects' | 'sessions' | 'activeCard'>): string | undefined {
  const here = w.sessions.find((s) => s.id === w.activeCard);
  return projectOfSession(w.projects, here) ? undefined : here?.folder;
}
