// A starter closing a session it started (#1844): the window's half of
// `close_session`. Main has already decided the close is ALLOWED (the caller
// started it; it has reported or ended; nothing waits on the user); the window
// owns cards, so the window closes it, and it owns the one thing main cannot
// know: whether the user pinned it. Pinned means kept.
//
// DECIDED AND DONE IN ONE TICK. Time passed between main's decision and this
// call, so the window looks again (pinned? working, or asking the user, by
// now?) and closes the card with nothing awaited in between: a worker the
// user restarted or pinned a moment ago is not closed on a stale answer.
// Main hears "closed" at once; the worktree's reads and removal come after.
//
// THIS REMOVAL CLOSES NO OTHER SESSION. The dialogs' removal closes whatever
// works in the worktree, because the user was shown them. Nobody was asked
// here, so `remove` is given steps that close nothing: a session that turns
// up in the worktree meanwhile keeps it.
//
// THE WORKTREE goes through the path every other close uses, and nothing new:
// `closeWorktreeOffer` decides whether the close leaves a worktree empty (the
// rule behind the close question), `removeBlock` reads the same two answers
// the dialogs read (a dirty or unreadable worktree stays), and the removal is
// App's `removeSteps`, never forced, the branch always kept.
//
// Pure (everything arrives as a function), so the rule is tested without a DOM.
import { pathKey, type FinishRefusal, type RemoveCheck, type RemoveOutcome } from '../../../shared/projects';
import type { CloseCardRequest, CloseCardResult, WorktreeKept } from '../../../shared/started-sessions';
import type { RailProject, RailSession } from '../model/types';
import { closeWorktreeOffer, removeBlock } from './close-worktree';
import type { RemoveStepsOutcome } from './worktree-remove';

export interface StartedCloseDeps {
  sessions: () => readonly RailSession[];
  projects: () => readonly RailProject[];
  pinned: (cardId: string) => boolean;
  /** by now it is working, or has something waiting on the user (`closeBlockOf`, read again) */
  busy: (cardId: string) => boolean;
  /** close the card without asking (the grid's `retireCards`); FALSE when there is no grid to do it */
  retire: (cardId: string) => boolean;
  /** what the close question reads about a worktree; null when no removal path exists */
  load: ((projectId: string, folder: string) => Promise<{ check: RemoveCheck | null; dry: RemoveOutcome | null }>) | null;
  /** the removal steps, never forced, the branch kept, closing NO session; `closed` is waited for */
  remove: (projectId: string, folder: string, closed: readonly string[]) => Promise<RemoveStepsOutcome>;
  /** an answer for main; called once, or twice when a removal is under way */
  answer: (r: CloseCardResult) => void;
}

function kept(requestId: string, why: WorktreeKept, detail?: string): CloseCardResult {
  return { requestId, closed: true, worktree: { removed: false, why, ...(detail ? { detail } : {}) } };
}

function refusedDetail(code: FinishRefusal, detail?: string): string {
  return detail ? `${code}: ${detail}` : code;
}

/** Never throws: an answer always goes back, so the asking session is not left waiting. */
export async function closeStartedCard(deps: StartedCloseDeps, req: CloseCardRequest): Promise<void> {
  const { requestId, cardId } = req;
  let closed = false;
  try {
    const sessions = deps.sessions();
    if (!sessions.some((s) => s.id === cardId)) return deps.answer({ requestId, closed: false, notClosed: 'gone' });
    if (deps.pinned(cardId)) return deps.answer({ requestId, closed: false, notClosed: 'pinned' });
    if (deps.busy(cardId)) return deps.answer({ requestId, closed: false, notClosed: 'busy' });

    // read BEFORE the close, as the close question does: afterwards the card
    // is no longer in the list to say which worktree it worked in
    const me = sessions.find((s) => s.id === cardId);
    const offer = req.removeWorktree ? closeWorktreeOffer(cardId, sessions, deps.projects()) : null;

    if (!deps.retire(cardId)) return deps.answer({ requestId, closed: false, notClosed: 'gone' });
    closed = true;
    if (!req.removeWorktree) return deps.answer({ requestId, closed: true });
    if (!offer || !deps.load) return deps.answer(kept(requestId, 'not-offered'));

    // the card is closed and main is told so now; reading the worktree and
    // removing it (it waits for the process to let go, then deletes a
    // folder) can take longer than the asking session's tool call waits
    deps.answer({ requestId, closed: true, worktree: { pending: true, folder: offer.folder } });
    const facts = await deps.load(offer.projectId, offer.folder).catch(() => null);
    if (!facts) return deps.answer(kept(requestId, 'failed'));
    const block = removeBlock(facts.check, facts.dry);
    if (block) {
      if (block.kind === 'dirty') return deps.answer(kept(requestId, 'dirty'));
      if (block.kind === 'dirty-unknown') return deps.answer(kept(requestId, 'unreadable'));
      if (block.kind === 'refused') return deps.answer(kept(requestId, 'refused', refusedDetail(block.code, block.detail)));
      return deps.answer(kept(requestId, 'failed'));
    }
    // a session started in that worktree while the facts were read keeps it
    // (asked of who is open NOW, plus the closed card itself, which the rule
    // needs in the list to say which worktree is meant)
    const now = deps.sessions().filter((s) => s.id !== cardId);
    const still = me ? closeWorktreeOffer(cardId, [...now, me], deps.projects()) : null;
    if (!still || pathKey(still.folder) !== pathKey(offer.folder)) return deps.answer(kept(requestId, 'not-offered'));

    const r = await deps.remove(offer.projectId, offer.folder, [cardId]).catch((): RemoveStepsOutcome => ({ kind: 'failed' }));
    if (r.kind === 'removed') return deps.answer({ requestId, closed: true, worktree: { removed: true, folder: offer.folder } });
    if (r.kind === 'refused') return deps.answer(kept(requestId, r.code === 'dirty' ? 'dirty' : 'refused', refusedDetail(r.code, r.detail)));
    return deps.answer(kept(requestId, r.kind === 'still-open' ? 'still-open' : 'failed'));
  } catch {
    try {
      deps.answer(closed ? kept(requestId, 'failed') : { requestId, closed: false, notClosed: 'gone' });
    } catch {
      // main's own deadline answers the asking session
    }
  }
}
