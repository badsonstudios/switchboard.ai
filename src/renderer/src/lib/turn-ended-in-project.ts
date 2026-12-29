/**
 * Whether a status change is a reason to re-read the projects' worktree lists
 * (#1815).
 *
 * A session inside the app can run `git worktree add` or `git worktree remove`
 * while the window keeps focus, so the focus refresh never fires and the
 * project card stays wrong. A worktree change a session made happened during
 * its turn; the moment the turn ends is the cheap moment to look again.
 *
 * It reads the pushed change, not two snapshots of the session list: the list
 * is re-read asynchronously and a short turn can start and end between two
 * reads, so a snapshot may never show `working` at all.
 *
 * Pure: the caller does the re-read.
 */
import type { StatusChange } from '../../../shared/sessions';

/**
 * How long after the last such change the re-read runs. Long enough that a
 * burst (several workers stopping together) is one re-read, short enough that
 * the card moves as the session stops.
 */
export const TURN_END_REFRESH_MS = 400;

export interface InRepo {
  /** the live session id a status change names; absent on a card not running */
  readonly liveId?: string | null;
  /** the repo the session sits in, as a path key; absent outside a repo */
  readonly repoKey?: string | null;
}

/**
 * The repo (its path key) of the session this change takes out of `working` (its
 * turn ended, it stopped to ask, or it went away), when that repo is open as a
 * project; null for every other change. Only that project is read again (issue 2376).
 */
export function projectRepoOfTurnEnd(
  change: Pick<StatusChange, 'sessionId' | 'from' | 'to'>,
  sessions: readonly InRepo[],
  projectRepoKeys: ReadonlySet<string>
): string | null {
  if (change.from !== 'working' || change.to === 'working') return null;
  const s = sessions.find((x) => x.liveId === change.sessionId);
  return s?.repoKey && projectRepoKeys.has(s.repoKey) ? s.repoKey : null;
}
