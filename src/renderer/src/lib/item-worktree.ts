// Where an item of a job is worked on, and its pull request (issue 2257): the
// branch and the PR state in its row of the board, and the worktree in its
// details.
//
// Nothing is asked of git or GitHub for it. The worktrees are the project's list,
// the pull requests are the answer the app already has (`projects:worktreePrs`).
//
// Pure but for the hooks at the end.
import * as React from 'react';
import type { JobItem } from '../../../shared/pm';
import { projectOfPm } from '../../../shared/project-pms';
import { isPullRequestUrl, pathKey, worktreeFor, type ProjectPullRequests, type PullRequestInfo, type WorktreeInfo } from '../../../shared/projects';
import type { RailProject, RailSession } from '../model/types';
import { sessionStore } from '../store/session-store';
import { prKey } from './awaiting-prs';
import { worktreeOfSession } from './list-order';

export type ItemPlace =
  /** nobody has started on it */
  | { at: 'none' }
  /**
   * `sure`: what stands there now is this item's. Its worker session is open
   * there, or it left a worktree nobody else has gone on in. A worktree is used
   * again and the main folder goes from branch to branch, so without it the
   * branch is somebody else's.
   */
  | { at: 'worktree'; path: string; sure: boolean }
  /** git does not list it any more */
  | { at: 'gone'; folder: string }
  /** git could not be read */
  | { at: 'unreadable' }
  /** its start command made a worktree of its own, and only the session knew where */
  | { at: 'unknown' };

export function itemPlace(
  item: Pick<JobItem, 'sessions'>,
  project: Pick<RailProject, 'worktrees'> | undefined,
  sessions: readonly RailSession[]
): ItemPlace {
  const work = item.sessions.filter((s) => s.purpose === 'work');
  if (work.length === 0) return { at: 'none' };
  const worktrees = project?.worktrees;
  if (!worktrees) return { at: 'unreadable' };
  const its = new Set(item.sessions.map((s) => s.cardId));
  let gone: string | undefined;
  for (const { cardId, folder } of [...work].reverse()) {
    const card = sessions.find((s) => s.id === cardId);
    const open = card && worktreeOfSession(card, worktrees);
    if (open) return { at: 'worktree', path: open, sure: true };
    if (!folder) continue;
    const path = worktreeFor(folder, worktrees);
    const info = path === undefined ? undefined : worktrees.find((w) => w.path === path);
    // a worktree that was inside the main folder and is gone comes to the main folder
    if (!info || (info.primary && pathKey(folder) !== pathKey(info.path))) {
      gone ??= folder;
      continue;
    }
    const taken = sessions.some((s) => !its.has(s.id) && pathKey(worktreeOfSession(s, worktrees) ?? '') === pathKey(info.path));
    return { at: 'worktree', path: info.path, sure: !info.primary && !taken };
  }
  return gone === undefined ? { at: 'unknown' } : { at: 'gone', folder: gone };
}

export interface ItemPr {
  /** its page; absent when there is no pull request */
  url?: string;
  /** what GitHub says of it; null: there is none; undefined: it could not say */
  pr: PullRequestInfo | null | undefined;
}

/** `info`: the worktree the item is SURE to be in. */
export function itemPr(item: Pick<JobItem, 'pr'>, info: WorktreeInfo | undefined, known: ProjectPullRequests | undefined): ItemPr {
  const branches = known?.branches ?? {};
  // the address its session wrote down is the surest
  if (item.pr) {
    const key = prKey(item.pr);
    const pr = key === undefined ? undefined : [...(known?.open ?? []), ...(known?.settled ?? []), ...Object.values(branches)].find((x) => x && prKey(x.url) === key);
    return { url: item.pr, pr };
  }
  const branch = info?.branch;
  if (!branch || !Object.prototype.hasOwnProperty.call(branches, branch)) return { pr: undefined };
  const pr = branches[branch];
  // the main folder's own branch has none, and nobody expects one
  if (!pr) return { pr: info.primary ? undefined : null };
  // `gh` output is untrusted: only a GitHub pull-request page is ever a link
  return { ...(isPullRequestUrl(pr.url) ? { url: pr.url } : {}), pr };
}

/**
 * The branch an item's work started from, and the one its pull request goes into
 * (issue 2355). GitHub's own word goes first: a PM can be told to open it against
 * another branch, and only the pull request says so.
 */
export function itemBranches(item: Pick<JobItem, 'from'>, pr: ItemPr['pr']): { base?: string; into?: string; landed?: true } {
  const base = item.from?.base;
  const into = pr?.into ?? item.from?.into;
  return { ...(base ? { base } : {}), ...(into ? { into } : {}), ...(into && pr?.state === 'MERGED' ? { landed: true as const } : {}) };
}

export type PrState = 'none' | 'draft' | 'open' | 'merged' | 'closed';
export const prStateOf = (pr: PullRequestInfo | null): PrState =>
  !pr ? 'none' : pr.state === 'OPEN' ? (pr.draft ? 'draft' : 'open') : pr.state === 'MERGED' ? 'merged' : 'closed';

const subscribe = (l: () => void): (() => void) => sessionStore.subscribe(l);

/** The project whose board this PM's card has, kept current. */
export function useBoardProject(pmCardId: string, recorded: string | undefined): RailProject | undefined {
  return React.useSyncExternalStore(subscribe, () => {
    const { projects } = sessionStore.getState();
    const id = sessionStore.workspaceOf(pmCardId) ?? recorded;
    return projectOfPm(projects, pmCardId) ?? projects.find((p) => p.id === id);
  });
}

/** `itemPlace`, kept current. Redraws only when the answer changes, not with every session. */
export function useItemPlace(item: Pick<JobItem, 'sessions'>, project: RailProject | undefined): ItemPlace {
  const said = React.useSyncExternalStore(subscribe, () =>
    JSON.stringify(itemPlace(item, project, sessionStore.getState().sessions))
  );
  return React.useMemo(() => JSON.parse(said) as ItemPlace, [said]);
}
