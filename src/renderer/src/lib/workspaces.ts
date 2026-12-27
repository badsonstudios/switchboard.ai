// Which WORKSPACE a session belongs to (issue 2252, DESIGN §5.40 part I).
//
// Each project has a workspace of its own, and everything outside a project
// shares the Home workspace. A workspace is named by its project's id, or HOME.
//
// Pure, and one function, because the grid, the Sessions list's marker, the
// number keys and the attention rules all ask the same question and must never
// disagree about a session.
import { isInside, pathKey, worktreeFor, type WorktreeInfo } from '../../../shared/projects';
import type { LineageMap } from './dispatch-lineage';
import { workFolderOf } from './list-order';

/** The workspace of everything that is in no project. */
export const HOME = 'home';

/** A project's id, or HOME. */
export type WorkspaceId = string;

export interface WorkspaceProject {
  id: string;
  commonDir: string;
  primaryPath: string;
  worktrees: readonly WorktreeInfo[] | null;
}

export interface WorkspaceSession {
  id: string;
  folder?: string;
  workFolder?: string;
  /** git common dir, `pathKey` form; absent when it is no repo or git did not answer */
  repoKey?: string;
}

/** The project a folder is in, going by the paths alone: before git has answered. */
export function workspaceOfFolder(
  folder: string | undefined,
  projects: readonly WorkspaceProject[]
): WorkspaceId {
  if (!folder) return HOME;
  // a worktree can stand inside another project's folder: the closest one has it
  let best: { id: string; depth: number } | null = null;
  for (const p of projects) {
    const root =
      (p.worktrees && worktreeFor(folder, p.worktrees)) ??
      (isInside(folder, p.primaryPath) ? p.primaryPath : undefined);
    const depth = root === undefined ? 0 : pathKey(root).length;
    if (depth > (best?.depth ?? 0)) best = { id: p.id, depth };
  }
  return best?.id ?? HOME;
}

function ownWorkspace(s: WorkspaceSession, projects: readonly WorkspaceProject[]): WorkspaceId {
  // the same rule as the project's card in the Sessions list (`lib/list-order`)
  if (s.repoKey) return projects.find((p) => pathKey(p.commonDir) === s.repoKey)?.id ?? HOME;
  return workspaceOfFolder(workFolderOf(s), projects);
}

/**
 * Every session's workspace, by card id.
 *
 * A DISPATCHED session goes with the session that sent it, however long the
 * chain. The sender being closed ends that (its lineage record goes with it),
 * and the session is then placed by its own folder.
 */
export function workspacesOf(
  sessions: readonly WorkspaceSession[],
  projects: readonly WorkspaceProject[],
  lineage: LineageMap
): ReadonlyMap<string, WorkspaceId> {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const out = new Map<string, WorkspaceId>();
  for (const s of sessions) {
    let from = s;
    const seen = new Set([s.id]);
    for (;;) {
      const sender = byId.get(lineage.get(from.id) ?? '');
      if (!sender || seen.has(sender.id)) break; // no sender, or a loop in a hand-edited file
      seen.add(sender.id);
      from = sender;
    }
    out.set(s.id, ownWorkspace(from, projects));
  }
  return out;
}

/** The same answers as before, so a re-derive that changed nothing re-renders nobody. */
export function sameWorkspaces(
  a: ReadonlyMap<string, WorkspaceId>,
  b: ReadonlyMap<string, WorkspaceId>
): boolean {
  if (a.size !== b.size) return false;
  for (const [id, ws] of a) if (b.get(id) !== ws) return false;
  return true;
}
