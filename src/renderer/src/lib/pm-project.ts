// Which project a new PM session is for (issue 2193).
//
// The form used to look only at the active session, and else took the first
// project there was. So a user who had just clicked a project in the Sessions
// list got a PM session in another one, already filled in and easy to miss.
import { pathKey } from '../../../shared/projects';
import type { RailProject, RailSession } from '../model/types';

export type SessionPlace = Pick<RailSession, 'id' | 'folder' | 'repoKey'>;

export function projectOfSession(
  projects: readonly RailProject[],
  s: SessionPlace | undefined
): RailProject | undefined {
  return s?.repoKey ? projects.find((p) => pathKey(p.commonDir) === s.repoKey) : undefined;
}

/**
 * What a click in the Sessions list says about the project the user means: its
 * id; `null` for a click on something in no project, which takes back an
 * earlier one; `undefined` for a click that is about neither.
 *
 * Read off the DOM, so everything in a project's card counts without being
 * wired one by one. A session row counts for the session's OWN project: a
 * worker session stands under its PM session, whichever project it works in.
 */
export function projectClicked(
  target: Element,
  projects: readonly RailProject[],
  sessions: readonly SessionPlace[]
): string | null | undefined {
  const row = target.closest('.rail-row')?.querySelector('[data-rail-open]')?.getAttribute('data-rail-open');
  if (row) return projectOfSession(projects, sessions.find((s) => s.id === row))?.id ?? null;
  const card = target.closest('[data-project-card]')?.getAttribute('data-project-card');
  if (card) return card;
  return target.closest('[data-group-kind], [data-project-group]') ? null : undefined;
}

export interface WhereNow {
  projects: readonly RailProject[];
  sessions: readonly SessionPlace[];
  activeCard: string | null | undefined;
  /** the project last clicked in the Sessions list */
  clicked?: string | null;
}

/**
 * The folder the top + PM starts at. With several projects and nothing that
 * points at one of them there is none, on purpose: a wrong one that is already
 * filled in reads as right.
 */
export function newPmFolder(w: WhereNow): string | undefined {
  const here = w.sessions.find((s) => s.id === w.activeCard);
  const meant = w.projects.find((p) => p.id === w.clicked) ?? projectOfSession(w.projects, here);
  if (meant) return meant.primaryPath;
  if (w.projects.length > 0) return w.projects.length === 1 ? w.projects[0].primaryPath : undefined;
  return here?.folder;
}
