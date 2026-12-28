// What a PM session and its worker sessions are called in the Claude app's list
// (issue 2251, DESIGN 5.40 part G). That list is one line per session, with
// nothing around it that says which project or item a session belongs to, so the
// name has to: "PM: ClaudeMon", "ClaudeMon · 14 · footer fix".
//
// Pure: made from the records as they stand when it is asked for, so a renamed
// item or project is in the next name sent.
import path from 'path';
import { clipCodeUnits } from '../../shared/clip-text';
import type { JobItem } from '../../shared/pm';
import type { WorkerPurpose } from '../../shared/pm-tools';
import { pmTitle } from '../../shared/project-pms';
import { isInside, pathKey, type ProjectRecord } from '../../shared/projects';
import { REMOTE_CONTROL_NAME_MAX } from '../../shared/remote-control';

const BETWEEN = ' · ';
/** A longer project name is cut in a worker session's name: the item is what tells it from its neighbours. */
const PROJECT_MAX = 30;

export type NamedProject = Pick<ProjectRecord, 'id' | 'name' | 'primaryPath' | 'made' | 'template' | 'pm' | 'pms'>;

function clip(text: string, max: number): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length <= max ? line : `${clipCodeUnits(line, max - 1).trimEnd()}…`;
}

/** `among`: this PM's own name, for a project that has several. One still called after the project needs no more. */
export function pmPhoneName(project: string, among?: string): string {
  const own = among !== undefined && among !== pmTitle(project) ? among : undefined;
  if (own === undefined) return clip(pmTitle(project), REMOTE_CONTROL_NAME_MAX);
  // "PM: ClaudeMon 2" says the project already
  if (own.startsWith(pmTitle(project))) return clip(own, REMOTE_CONTROL_NAME_MAX);
  return clip([clip(pmTitle(project), PROJECT_MAX), own].join(BETWEEN), REMOTE_CONTROL_NAME_MAX);
}

/** A reviewer is on the same item as the session it reviews, so its name says which of the two it is. */
export function workerPhoneName(project: string, item: Pick<JobItem, 'id' | 'title'>, purpose: WorkerPurpose): string {
  const id = item.id.replace(/^#/, '') || item.id;
  const which = purpose === 'review' ? `${id} review` : id;
  return clip([clip(project, PROJECT_MAX), which, item.title].join(BETWEEN), REMOTE_CONTROL_NAME_MAX);
}

/**
 * The project's name as it is now. `known` is what a job wrote down when it
 * began: its id finds the project, its name is for one that has been removed.
 * With no job, or one from before the project was opened, the folder finds it.
 * No project at all: the folder's own name.
 */
export function projectNameFor(
  projects: readonly NamedProject[],
  folder: string,
  known?: { id: string; name: string }
): string {
  return projectFor(projects, folder, known)?.name ?? known?.name ?? (path.basename(folder) || folder);
}

/** ...and the project itself. */
export function projectFor<P extends NamedProject>(projects: readonly P[], folder: string, known?: { id: string }): P | undefined {
  return (known && projects.find((p) => p.id === known.id)) ?? projectHolding(projects, folder);
}

/**
 * By the folders the app knows without asking git, so not by a worktree that was
 * made outside it; a job that began there wrote its project down. The deepest one
 * wins: a repository may sit inside another.
 */
export function projectHolding<P extends NamedProject>(projects: readonly P[], folder: string): P | undefined {
  let best: { project: P; depth: number } | undefined;
  for (const project of projects) {
    for (const root of [project.primaryPath, ...(project.made ?? [])]) {
      const depth = pathKey(root).length;
      if (depth > 0 && isInside(folder, root) && depth > (best?.depth ?? 0)) best = { project, depth };
    }
  }
  return best?.project;
}
