// Closing the last session in a worktree offers to remove the worktree too
// (#1728). Pure, so the rule is tested without a DOM.
//
// WHO GETS THE OFFER. A card whose folder is in a project, inside one of its
// worktrees that is NOT the primary checkout, when no other card in the list
// works in that worktree. Everything else (the primary checkout, a plain
// folder, a worktree another session still uses) gets today's plain confirm,
// unchanged.
//
// A WORKTREE THE CLI TOOK THE AGENT INTO (`EnterWorktree`, #1616) is left
// alone: the card's `workFolder` says the agent is working somewhere other
// than where the card started, and that worktree is the CLI's own business
// (host-don't-reimplement). Such a card gets the plain confirm too.
//
// THE BULK CLOSES (#1746) ask the same question of a SET of cards
// (`closeWorktreeOffers`): Close all sessions and Close other tabs in this
// group list every worktree they would leave empty.
//
// The removal itself is NOT here: it is App's `removeWorktreeNow`, the same
// path the project card's Remove worktree… runs (dry run first, sessions
// closed and waited for, the same announcement). This module only decides
// whether to ask, and what stands in the way.
import {
  pathKey,
  worktreeFor,
  type FinishRefusal,
  type RemoveCheck,
  type RemoveOutcome,
  type WorktreeInfo,
} from '../../../shared/projects';
import type { RailProject, RailSession } from '../model/types';
import { uiGet, uiSet } from './ui-state';
import { sessionsInWorktree } from './worktree-finish';

/** The worktree a close would offer to remove. */
export interface CloseWorktreeOffer {
  projectId: string;
  /** the worktree's folder, as git lists it */
  folder: string;
  /** its branch, or null when detached */
  branch: string | null;
}

/** Is `s` working in the worktree `key` (pathKey form) by an `EnterWorktree` move? */
function movedInto(s: RailSession, worktrees: readonly WorktreeInfo[], key: string): boolean {
  if (!s.workFolder) return false;
  const home = worktreeFor(s.workFolder, worktrees);
  return home !== null && pathKey(home) === key;
}

/**
 * The worktree closing `cardId` would leave empty, or null when the close is a
 * plain one. See the header for the rule.
 */
export function closeWorktreeOffer(
  cardId: string,
  sessions: readonly RailSession[],
  projects: readonly RailProject[]
): CloseWorktreeOffer | null {
  return closeWorktreeOffers([cardId], sessions, projects)[0] ?? null;
}

/**
 * THE BULK CLOSES (#1746): every worktree that closing ALL of `cardIds` at once
 * would leave with no session, once each, in the order the cards were given.
 * The single close's rule, applied to a set: a worktree counts when one of the
 * closing cards works in it (by its own folder, not by a CLI move) and no card
 * OUTSIDE the set does, by folder or by a CLI move. So the tab "Close others"
 * keeps, a pinned session "Close all" spares, or a session in another window
 * the action does not touch, each keeps its worktree off the list.
 */
export function closeWorktreeOffers(
  cardIds: readonly string[],
  sessions: readonly RailSession[],
  projects: readonly RailProject[]
): CloseWorktreeOffer[] {
  const closing = new Set(cardIds);
  const seen = new Set<string>();
  const out: CloseWorktreeOffer[] = [];
  for (const cardId of cardIds) {
    const me = sessions.find((s) => s.id === cardId);
    if (!me?.folder || !me.repoKey) continue;
    // the CLI moved the agent somewhere else: its worktree, not ours to offer
    if (me.workFolder && pathKey(me.workFolder) !== pathKey(me.folder)) continue;
    const project = projects.find((p) => pathKey(p.commonDir) === me.repoKey);
    const worktrees = project?.worktrees;
    if (!project || !worktrees) continue;
    const home = worktrees.find((w) => !w.bare && sessionsInWorktree([me], worktrees, w.path).length > 0);
    if (!home || home.primary || home.prunable) continue;
    const key = pathKey(home.path);
    if (seen.has(key)) continue;
    seen.add(key);
    const survivor = sessions.some(
      (s) =>
        !closing.has(s.id) &&
        (sessionsInWorktree([s], worktrees, home.path).length > 0 || movedInto(s, worktrees, key))
    );
    if (survivor) continue;
    out.push({ projectId: project.id, folder: home.path, branch: home.branch });
  }
  return out;
}

/** What stands in the way of removing the worktree from the close dialog, or null. */
export type RemoveBlock =
  | { kind: 'checking' }
  | { kind: 'failed' }
  | { kind: 'dirty'; files: string[] }
  | { kind: 'dirty-unknown' }
  | { kind: 'refused'; code: FinishRefusal; detail?: string };

/**
 * Read off the same two answers the Remove worktree path reads: the check (what
 * is in the folder) and a dry run with `force: false`. Uncommitted changes, a
 * status git could not read, a failed check or a refused dry run all block:
 * this dialog never removes anything that would be lost. `undefined` = still
 * asking.
 */
export function removeBlock(
  check: RemoveCheck | null | undefined,
  dry: RemoveOutcome | null | undefined
): RemoveBlock | null {
  if (check === undefined || dry === undefined) return { kind: 'checking' };
  if (check === null) return { kind: 'failed' };
  if (check.dirty === null) return { kind: 'dirty-unknown' };
  if (check.dirty.length > 0) return { kind: 'dirty', files: check.dirty };
  if (dry === null) return { kind: 'failed' };
  if (dry.kind === 'refused') {
    if (dry.code === 'dirty') return { kind: 'dirty', files: dry.files ?? [] };
    return { kind: 'refused', code: dry.code, ...(dry.detail ? { detail: dry.detail } : {}) };
  }
  return dry.kind === 'ready' ? null : { kind: 'failed' };
}

/**
 * Does removing from the close question keep the branch? Yes, unless git says
 * every commit on it is already on the base. Stricter than the Remove worktree
 * dialog's default, which also deletes a branch whose pull request was merged:
 * that dialog has a box to keep it, this one only says what happens, so a
 * commit made after the merge is never deleted from here without a choice.
 */
export function closeKeepsBranch(check: Pick<RemoveCheck, 'unmerged'>): boolean {
  return check.unmerged !== 0;
}

/** The ui-blob key of the checkbox's last choice: off until the user ticks it once. */
export const CLOSE_REMOVES_WORKTREE_KEY = 'closeRemovesWorktree';

export function getCloseRemovesWorktree(): boolean {
  return uiGet<unknown>(CLOSE_REMOVES_WORKTREE_KEY, false) === true;
}

export function setCloseRemovesWorktree(on: boolean): void {
  uiSet(CLOSE_REMOVES_WORKTREE_KEY, on);
}
