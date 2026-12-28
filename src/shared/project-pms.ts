// Which PMs a project has, and whose PM a session is (issue 2352). A project has
// any number of them, none included.
//
// THE ONE PLACE THAT ANSWERS IT, for main and for the window. Nothing else reads
// `ProjectRecord.pms` or `ProjectRecord.pm`: ask here. The list is written by
// `ProjectPms` (main/pm/project-pm.ts) alone.
//
// "Is this session a PM at all" is another question: that is the mark on the
// session (`PersistedSession.pm`; in the window `sessionStore.getPmCards()`). A
// session can have the mark and be in no project's list: a PM whose project was
// taken out of the Sessions list keeps the mark and its board.
import type { ProjectRecord } from './projects';

/** What these need of a project. */
export type WithPms = Pick<ProjectRecord, 'pm' | 'pms'>;

/**
 * The cards of the project's PMs, in the order the list shows them. A project
 * from version 0.9.0 has one, in a field of its own, until main has read it.
 */
export function pmsOf(project: WithPms): readonly string[] {
  return project.pms ?? (project.pm === undefined ? [] : [project.pm]);
}

/** The project this card is a PM of; undefined for any other session, and for a PM of no project in the list. */
export function projectOfPm<P extends WithPms>(projects: readonly P[], cardId: string | undefined): P | undefined {
  return cardId === undefined ? undefined : projects.find((p) => pmsOf(p).includes(cardId));
}

/** The other PMs of the project this card is a PM of. */
export function pmsBeside(projects: readonly WithPms[], cardId: string): readonly string[] {
  const project = projectOfPm(projects, cardId);
  return project ? pmsOf(project).filter((id) => id !== cardId) : [];
}

/** A project has had its PMs looked for, and the user has closed or changed them all. */
export const hasNoPm = (project: WithPms): boolean => project.pms !== undefined && project.pms.length === 0;

/** The list as it is in the saved file: card ids, each once. An empty one says something, so it stays. */
export function pmsFrom(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return [...new Set(raw.filter((x): x is string => typeof x === 'string' && x !== ''))];
}

/** What a project's own first PM is called. */
export const pmTitle = (projectName: string): string => `PM: ${projectName}`;

/** The name + PM starts with: the first one nobody has yet. */
export function freePmTitle(projectName: string, taken: Iterable<string>): string {
  const names = new Set([...taken].map((t) => t.trim().toLowerCase()));
  const first = pmTitle(projectName);
  if (!names.has(first.toLowerCase())) return first;
  for (let n = 2; ; n++) if (!names.has(`${first} ${n}`.toLowerCase())) return `${first} ${n}`;
}

/** What a PM is called once its project has another name; undefined for one the user named. `PM: shop 2` is ours too. */
export function pmTitleAfter(title: string, before: string, after: string): string | undefined {
  const ours = pmTitle(before);
  if (!title.startsWith(ours)) return undefined;
  const number = title.slice(ours.length);
  return /^( [1-9]\d*)?$/.test(number) ? `${pmTitle(after)}${number}` : undefined;
}

/** The longest name + PM takes. */
export const PM_NAME_MAX = 60;

/** What + PM asks for. No `folder`: the project's main folder. Issue 2345 adds the AI here. */
export interface NewPm {
  name: string;
  /** one of the project's worktrees */
  folder?: string;
}
