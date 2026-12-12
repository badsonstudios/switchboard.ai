// A starter closing a session it started (#1844): the window's half of
// `close_session`. Main has already decided the close is ALLOWED (the caller
// started it; it has reported or ended; nothing waits on the user); the window
// owns cards, so the window closes it, and it owns the one thing main cannot
// know: whether the user pinned it. Pinned means kept.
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
  /** close the card without asking (the grid's `retireCards`) */
  retire: (cardId: string) => void;
  /** what the close question reads about a worktree; null when no removal path exists */
  load: ((projectId: string, folder: string) => Promise<{ check: RemoveCheck | null; dry: RemoveOutcome | null }>) | null;
  /** App's removal steps, never forced, the branch kept; `closed` is waited for, not closed again */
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

    // read BEFORE the close, as the close question does: afterwards the card
    // is no longer in the list to say which worktree it worked in
    const offer = req.removeWorktree ? closeWorktreeOffer(cardId, sessions, deps.projects()) : null;
    const facts = offer && deps.load ? await deps.load(offer.projectId, offer.folder).catch(() => null) : null;

    deps.retire(cardId);
    closed = true;
    if (!req.removeWorktree) return deps.answer({ requestId, closed: true });
    if (!offer) return deps.answer(kept(requestId, 'not-offered'));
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
    const me = sessions.find((s) => s.id === cardId);
    const now = deps.sessions().filter((s) => s.id !== cardId);
    const still = me ? closeWorktreeOffer(cardId, [...now, me], deps.projects()) : null;
    if (!still || pathKey(still.folder) !== pathKey(offer.folder)) return deps.answer(kept(requestId, 'not-offered'));

    // the removal waits for the process to let go and then deletes a folder:
    // main is told the card is closed now, and how the removal ended after
    deps.answer({ requestId, closed: true, worktree: { pending: true, folder: offer.folder } });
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
