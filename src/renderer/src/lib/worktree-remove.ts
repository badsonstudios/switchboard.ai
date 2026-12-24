// Removing a worktree from the window (#1638), as STEPS that return what
// happened instead of saying it (#1746).
//
// ONE PATH. The project card's Remove worktree…, the single close's "Also
// remove the worktree" (#1728) and the bulk closes' list (#1746) all run
// `removeWorktreeSteps`: a dry run first (main re-checks everything, so no
// session is closed for a removal that would then be refused), then the
// worktree's sessions are closed and waited for (no process may hold the
// folder: on Windows git would half-delete it), then the removal. What the
// caller SAYS about the outcome is the caller's: App's `removeWorktreeNow`
// announces one worktree as it always did; the bulk close says the lot once.
//
// ALREADY CLOSED. A close that offered the removal has just retired its own
// cards; they are still in the store until main reports them gone, so asking
// "who is here" would retire them a second time (a second close message to
// main). They are passed in: waited for, never retired again.
import type { FinishRefusal, RemoveOutcome, RemoveRequest } from '../../../shared/projects';
import type { RailSession } from '../model/types';

export type RemoveStepsOutcome =
  /** `detail`: something about it the user should know, as a folder that had to stay (issue 2184) */
  | { kind: 'removed'; branchKept: string | null; detail?: string }
  | { kind: 'refused'; code: FinishRefusal; detail?: string }
  | { kind: 'failed' }
  /** a session in the worktree did not end in time: nothing was removed */
  | { kind: 'still-open' }
  /** a session turned up in a worktree that was offered as empty (#1666): nothing was closed or removed */
  | { kind: 'session-opened' };

export interface RemoveStepsDeps {
  /** main's removal (or its dry run); null when it did not answer */
  removeWorktree: (req: RemoveRequest) => Promise<RemoveOutcome | null>;
  /** the sessions working in the worktree, now */
  sessionsHere: () => readonly RailSession[];
  /** every session, now: who is still live */
  allSessions: () => readonly RailSession[];
  /** close these cards, without asking (the grid's `retireCards`) */
  retireCards: (cardIds: string[]) => void;
  /** nobody was asked about any other session: one that is there keeps the folder (issue 2147) */
  closesNone?: boolean;
  wait: (ms: number) => Promise<void>;
  /** the sessions are gone and the real removal starts */
  onWorking?: () => void;
}

/** How long the steps wait for the worktree's sessions to end: 80 × 125 ms. */
const WAIT_TRIES = 80;
const WAIT_MS = 125;

export async function removeWorktreeSteps(
  deps: RemoveStepsDeps,
  projectId: string,
  folder: string,
  opts: { force: boolean; keepBranch: boolean; finish?: boolean; expectHead?: string },
  alreadyClosed: readonly string[] = []
): Promise<RemoveStepsOutcome> {
  const ask = (dryRun: boolean): Promise<RemoveOutcome | null> =>
    deps
      .removeWorktree({
        projectId,
        path: folder,
        ...opts,
        ...(dryRun ? { dryRun: true } : deps.closesNone ? { unusedBut: [...alreadyClosed] } : {}),
      })
      .catch(() => null);
  const ready = await ask(true);
  if (ready?.kind === 'refused') return refused(ready);
  if (ready?.kind !== 'ready') return { kind: 'failed' };
  const closed = new Set(alreadyClosed);
  // only THIS worktree's sessions are waited for: a bulk close's other cards,
  // in other folders, hold nothing here and must not hold this removal up
  // a card that has just opened has no session yet, so "is it live" would miss it
  const other = (): boolean => deps.closesNone === true && deps.sessionsHere().some((s) => !closed.has(s.id));
  if (other()) return { kind: 'session-opened' };
  const here = deps.sessionsHere();
  const ids = new Set(here.map((s) => s.id));
  const toRetire = here.filter((s) => !closed.has(s.id)).map((s) => s.id);
  if (toRetire.length > 0) deps.retireCards(toRetire);
  const live = (): boolean => deps.allSessions().some((s) => ids.has(s.id) && !!s.liveId);
  for (let i = 0; i < WAIT_TRIES && live(); i++) await deps.wait(WAIT_MS);
  if (live()) return { kind: 'still-open' };
  if (other()) return { kind: 'session-opened' };
  deps.onWorking?.();
  const r = await ask(false);
  if (r?.kind === 'removed')
    return { kind: 'removed', branchKept: r.branchKept ?? null, ...(r.detail ? { detail: r.detail } : {}) };
  if (r?.kind === 'refused') return refused(r);
  return { kind: 'failed' };
}

function refused(r: { code: FinishRefusal; detail?: string }): RemoveStepsOutcome {
  return { kind: 'refused', code: r.code, ...(r.detail ? { detail: r.detail } : {}) };
}

/** One worktree the bulk close removed, or tried to. */
export interface BulkRemoveResult {
  /** the folder's own name, as the dialog showed it */
  name: string;
  outcome: RemoveStepsOutcome;
}

/**
 * The bulk close's ticked worktrees, ONE AFTER ANOTHER (main runs one action
 * per worktree, and a person reads the outcome as one list): each through
 * `run`, and one that fails, or throws, never stops the next.
 */
export async function removeEach(
  list: readonly { projectId: string; folder: string }[],
  run: (item: { projectId: string; folder: string }) => Promise<RemoveStepsOutcome>
): Promise<BulkRemoveResult[]> {
  const results: BulkRemoveResult[] = [];
  for (const item of list) {
    const name = item.folder.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || item.folder;
    const outcome = await run(item).catch((): RemoveStepsOutcome => ({ kind: 'failed' }));
    results.push({ name, outcome });
  }
  return results;
}

type Translate = (key: string, opts?: Record<string, unknown>) => string;

/**
 * What the bulk close says when its removals are done (#1746): ONE sentence
 * for what went (`said`, announced), and ONE message for anything that did
 * not (`problems`, shown), each worktree named, in plain English. One that went
 * and left something to know about is in both. Either is null when there is
 * nothing to say.
 */
export function bulkRemoveWords(
  results: readonly BulkRemoveResult[],
  t: Translate,
  refusalWords: (code: FinishRefusal, detail?: string) => string,
  /** the heading over what did not go; the bulk close's says its sessions were closed */
  notRemovedKey = 'worktrees.bulkClose.notRemoved'
): { said: string | null; problems: string | null } {
  const removed = results.filter((r) => r.outcome.kind === 'removed');
  const kept = removed
    .map((r) => (r.outcome.kind === 'removed' ? r.outcome.branchKept : null))
    .filter((b): b is string => !!b);
  const said =
    removed.length === 0
      ? null
      : [
          t('worktrees.bulkClose.removed', {
            count: removed.length,
            list: removed.map((r) => r.name).join(', '),
          }),
          ...(kept.length > 0 ? [t('worktrees.bulkClose.branchesKept', { count: kept.length, list: kept.join(', ') })] : []),
        ].join(' ');
  const lines = results
    .filter((r) => r.outcome.kind !== 'removed')
    .map((r) => {
      const o = r.outcome;
      const why =
        o.kind === 'refused'
          ? refusalWords(o.code, o.detail)
          : o.kind === 'still-open'
            ? t('worktrees.bulkClose.whyStillOpen')
            : o.kind === 'session-opened'
              ? t('worktrees.cleanup.whySessionOpened')
            : t('worktrees.bulkClose.whyFailed');
      return t('worktrees.bulkClose.notRemovedLine', { name: r.name, why });
    });
  const notes = removed.flatMap((r) =>
    r.outcome.kind === 'removed' && r.outcome.detail
      ? [t('worktrees.bulkClose.removedBut', { name: r.name, detail: r.outcome.detail })]
      : []
  );
  const problems = [...(lines.length > 0 ? [t(notRemovedKey, { count: lines.length }), ...lines] : []), ...notes].join('\n');
  return { said, problems: problems === '' ? null : problems };
}
