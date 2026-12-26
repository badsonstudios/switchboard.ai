// The open pull requests that wait on the user (issue 2250, DESIGN 5.40 part E):
// the lines of the Awaiting PRs block under Needs you.
//
// THE RULE (the owner, 2026-12-25): every open pull request that belongs to an
// item of a job, or to a plain session. A line goes when it is merged or closed.
//
// NOTHING IS ASKED OF GITHUB FOR THIS. It reads the answer the app already has
// for the label on a worktree (`projects:worktreePrs`), and is as fresh as that:
// asked at start, on coming back to the window and after a finish action. What
// that answer does not call open has no line, also when a PM session wrote its
// address down: nobody could say when to take such a line away.
//
// Another source of lines adds its own `AwaitingPr`s to these.
//
// Pure but for the hook at the end.
import * as React from 'react';
import type { PmRecord } from '../../../shared/pm';
import { isPullRequestUrl, pathKey, worktreeFor, type ProjectPullRequests, type PullRequestInfo } from '../../../shared/projects';
import type { RailProject, RailSession } from '../model/types';
import { sessionStore } from '../store/session-store';
import { worktreeOfSession } from './groups';
import { useAllPmRecords } from './pm-records';
import { workspaceOfFolder, type WorkspaceId } from './workspaces';

export interface AwaitingPr {
  url: string;
  number: number;
  draft: boolean;
  /** the item's title, or the name of the session it belongs to */
  name: string;
  project: { name: string; color: string };
}

export type KnownPrs = ReadonlyMap<string, ProjectPullRequests>;

/** One pull request, however its address is written: `.../pull/7/files` is `.../pull/7`. */
function prKey(url: string): string | undefined {
  return /^https:\/\/[^/]+\/[^/]+\/[^/]+\/pull\/\d+(?=[/?#]|$)/i.exec(url)?.[0].toLowerCase();
}

/**
 * One line for each, by project in the list's order, and the oldest first in a
 * project. Whoever it belongs to: an item and its worker session, two sessions
 * in one worktree and two copies of one repository all come to one line.
 */
export function awaitingPrs(
  known: KnownPrs,
  projects: readonly RailProject[],
  sessions: readonly RailSession[],
  records: ReadonlyMap<string, PmRecord>,
  workspaces: ReadonlyMap<string, WorkspaceId>
): AwaitingPr[] {
  const found = new Map<string, { line: AwaitingPr; place: number }>();
  const byId = (id: string | undefined): RailProject | undefined => projects.find((p) => p.id === id);
  const add = (pr: PullRequestInfo | null | undefined, name: string, project: RailProject): void => {
    if (pr?.state !== 'OPEN' || !isPullRequestUrl(pr.url)) return;
    const key = prKey(pr.url) ?? pr.url;
    if (found.has(key)) return;
    const { number, url, draft } = pr;
    const line = { url, number, draft, name, project: { name: project.name, color: project.color } };
    found.set(key, { line, place: projects.indexOf(project) });
  };

  type Found = { pr: PullRequestInfo | null | undefined; project: RailProject };
  /** the pull request the label on this worktree speaks for */
  const ofWorktree = (project: RailProject | undefined, path: string | null | undefined): Found | undefined => {
    const branch = path ? project?.worktrees?.find((w) => pathKey(w.path) === pathKey(path))?.branch : undefined;
    const branches = project && known.get(project.id)?.branches;
    if (!project || !branch || !branches || !Object.prototype.hasOwnProperty.call(branches, branch)) return undefined;
    return { pr: branches[branch], project };
  };
  const ofSession = (s: RailSession): Found | undefined => {
    // the same project and worktree as its row stands under
    const project = projects.find((p) => s.repoKey !== undefined && pathKey(p.commonDir) === s.repoKey);
    return ofWorktree(project, project && worktreeOfSession(s, project.worktrees));
  };
  /**
   * Where a closed worker session worked. Not when that is the main folder now,
   * which goes from branch to branch: a worktree that was inside it and is gone
   * would come to it too.
   */
  const ofFolder = (folder: string): Found | undefined => {
    const project = byId(workspaceOfFolder(folder, projects));
    const path = project?.worktrees && worktreeFor(folder, project.worktrees);
    return project?.worktrees?.some((w) => w.primary && w.path === path) ? undefined : ofWorktree(project, path);
  };
  const ofAddress = (address: string): Found | undefined => {
    const key = prKey(address);
    if (key === undefined) return undefined;
    for (const project of projects) {
      const said = known.get(project.id);
      const pr = [...(said?.open ?? []), ...Object.values(said?.branches ?? {})].find((x) => x && prKey(x.url) === key);
      if (pr) return { pr, project };
    }
    return undefined;
  };

  // THE SUREST FIRST, because the first one names the line: a worktree is used
  // again, by another item or session, and what an old item left there is not its
  const items = [...records.values()].flatMap((r) =>
    // newest job first
    [...(r.job ? [r.job] : []), ...[...r.past].reverse()].flatMap((job) => {
      // the project whose board the item is on
      const board = byId(workspaces.get(r.cardId)) ?? byId(job.project?.id);
      return job.items.map((item) => ({ item, board }));
    })
  );
  // 1. the address the PM session wrote down
  for (const { item, board } of items) {
    const f = item.pr ? ofAddress(item.pr) : undefined;
    if (f) add(f.pr, item.title, board ?? f.project);
  }
  // 2. who is there now: an item's worker session, or a plain session
  for (const s of sessions) {
    // a PM session does no item itself: where it stands says nothing
    const f = records.has(s.id) ? undefined : ofSession(s);
    if (!f) continue;
    const its = items.find(({ item }) => item.sessions.some((x) => x.cardId === s.id));
    add(f.pr, its?.item.title ?? s.title, its?.board ?? f.project);
  }
  // 3. where the closed worker session of an item without an address was
  for (const { item, board } of items) {
    if (item.pr) continue;
    for (const { cardId, folder } of item.sessions) {
      const f = folder && !sessions.some((s) => s.id === cardId) ? ofFolder(folder) : undefined;
      if (f) add(f.pr, item.title, board ?? f.project);
    }
  }
  return [...found.values()]
    .sort((a, b) => a.place - b.place || a.line.number - b.line.number)
    .map((f) => f.line);
}

const subscribe = (l: () => void): (() => void) => sessionStore.subscribe(l);
const NONE: AwaitingPr[] = [];

/** The same, kept current. */
export function useAwaitingPrs(known: KnownPrs | undefined): AwaitingPr[] {
  // each by itself: the rest of the state changes all the time
  const sessions = React.useSyncExternalStore(subscribe, () => sessionStore.getState().sessions);
  const projects = React.useSyncExternalStore(subscribe, () => sessionStore.getState().projects);
  const workspaces = React.useSyncExternalStore(subscribe, () => sessionStore.getWorkspaces());
  const records = useAllPmRecords();
  return React.useMemo(
    () => (known && known.size > 0 ? awaitingPrs(known, projects, sessions, records, workspaces) : NONE),
    [known, projects, sessions, records, workspaces]
  );
}
