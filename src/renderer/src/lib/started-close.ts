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
// CARDS THIS WINDOW HAS JUST CLOSED (issue 2147). A card stays in the list until
// main reports it gone, which takes a moment. An item's worker session and the
// one that checked it are closed one straight after the other, in one worktree:
// without `leaving`, the first would still look like somebody working there, and
// the worktree would never go. They are waited for, as the closed card is.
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
  /** something is waiting in its message box, typed or put there, and not sent: closing would lose it */
  draft: (cardId: string) => boolean;
  /** is it open where the user can look at it, a window of its own too, focused or not? (issue 2377) */
  shown: (cardId: string) => boolean;
  /** cards closed here that the list still has; `forgetGone` takes them out */
  leaving: Set<string>;
  /** is a file under this folder, by any of these names for it, open in the app with changes that are not saved? */
  unsaved: (names: readonly string[]) => boolean;
  /** close the card without asking (the grid's `retireCards`); FALSE when there is no grid to do it */
  retire: (cardId: string) => boolean;
  /** what the close question reads about a worktree; null when no removal path exists */
  load: ((projectId: string, folder: string) => Promise<{ check: RemoveCheck | null; dry: RemoveOutcome | null }>) | null;
  /** the removal steps, never forced, the branch kept, closing NO session; `closed` is waited for, `names` is for `unsaved` */
  remove: (projectId: string, folder: string, closed: readonly string[], names: readonly string[]) => Promise<RemoveStepsOutcome>;
  /** an answer for main; called once, or twice when a removal is under way */
  answer: (r: CloseCardResult) => void;
}

/**
 * The list moved: a card that is no longer in it has gone. Called on every
 * change, because the same card can be opened again, and is then not leaving.
 */
export function forgetGone(leaving: Set<string>, sessions: readonly { id: string }[]): void {
  if (leaving.size === 0) return;
  const open = new Set(sessions.map((s) => s.id));
  for (const id of leaving) if (!open.has(id)) leaving.delete(id);
}

function kept(requestId: string, why: WorktreeKept, detail?: string): CloseCardResult {
  return { requestId, closed: true, worktree: { removed: false, why, ...(detail ? { detail } : {}) } };
}

/** Main refused: with a reason of its own when there is one, else as `refused` with main's code. */
function keptRefused(requestId: string, code: FinishRefusal, detail?: string): CloseCardResult {
  if (code === 'locked' || code === 'links-out' || code === 'folder-left') return kept(requestId, code, detail);
  return kept(requestId, code === 'dirty' ? 'dirty' : 'refused', detail ? `${code}: ${detail}` : code);
}

/** Never throws: an answer always goes back, so the asking session is not left waiting. */
export async function closeStartedCard(deps: StartedCloseDeps, req: CloseCardRequest): Promise<void> {
  const { requestId, cardId } = req;
  let closed = false;
  try {
    const sessions = deps.sessions();
    if (!sessions.some((s) => s.id === cardId)) return deps.answer({ requestId, closed: false, notClosed: 'gone' });
    // before anything that closes: a finish command is about to be sent there (issue 2145)
    if (req.look) {
      return deps.answer({
        requestId,
        closed: false,
        ...(deps.draft(cardId) ? { notClosed: 'draft' as const } : {}),
        ...(deps.shown(cardId) ? { shown: true } : {}),
      });
    }
    if (deps.pinned(cardId)) return deps.answer({ requestId, closed: false, notClosed: 'pinned' });
    if (deps.busy(cardId)) return deps.answer({ requestId, closed: false, notClosed: 'busy' });
    if (deps.draft(cardId)) return deps.answer({ requestId, closed: false, notClosed: 'draft' });

    // read BEFORE the close, as the close question does: afterwards the card
    // is no longer in the list to say which worktree it worked in
    const me = sessions.find((s) => s.id === cardId);
    const staying = (): RailSession[] => deps.sessions().filter((s) => s.id !== cardId && !deps.leaving.has(s.id));
    const offer = req.removeWorktree && me ? closeWorktreeOffer(cardId, [...staying(), me], deps.projects()) : null;

    if (!deps.retire(cardId)) return deps.answer({ requestId, closed: false, notClosed: 'gone' });
    closed = true;
    deps.leaving.add(cardId);
    if (!req.removeWorktree) return deps.answer({ requestId, closed: true });
    if (!offer || !deps.load) return deps.answer(kept(requestId, 'not-offered'));
    // main asked who else needs THIS folder; the card works in another one.
    // Never compared with the card's own folder: its agent may have gone from
    // there into another worktree, and that one is what `offer` names then
    if (req.folders && !req.folders.some((f) => pathKey(f) === pathKey(offer.folder))) return deps.answer(kept(requestId, 'not-offered'));
    // a file is open under the name it was opened by, which need not be git's.
    // Here one name too many only keeps a folder
    const names = [...new Set([offer.folder, ...(req.folders ?? []), ...[me?.folder, me?.workFolder].filter((f) => f !== undefined)])];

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
      if (block.kind === 'refused') return deps.answer(keptRefused(requestId, block.code, block.detail));
      return deps.answer(kept(requestId, 'failed'));
    }
    // a removal keeps the branch, and here there is none: what was committed
    // would be reachable from nothing (the dialogs show this to a person)
    if (facts.check?.branch === null && facts.check.loose !== 0) return deps.answer(kept(requestId, 'no-branch'));
    // a session started in that worktree while the facts were read keeps it
    // (asked of who is open NOW, plus the closed card itself, which the rule
    // needs in the list to say which worktree is meant)
    const still = me ? closeWorktreeOffer(cardId, [...staying(), me], deps.projects()) : null;
    if (!still || pathKey(still.folder) !== pathKey(offer.folder)) return deps.answer(kept(requestId, 'not-offered'));
    // git cannot see it: what the user has typed into a file here and not saved
    if (deps.unsaved(names)) return deps.answer(kept(requestId, 'unsaved'));

    const going = [...new Set([cardId, ...deps.leaving])];
    const r = await deps.remove(offer.projectId, offer.folder, going, names).catch((): RemoveStepsOutcome => ({ kind: 'failed' }));
    if (r.kind === 'removed') return deps.answer({ requestId, closed: true, worktree: { removed: true, folder: offer.folder } });
    // it can take a while until the real removal: typed into and not saved since
    if (r.kind === 'failed' && deps.unsaved(names)) return deps.answer(kept(requestId, 'unsaved'));
    // main saw a session there that this window had not heard of yet
    if (r.kind === 'refused' && r.code === 'busy') return deps.answer(kept(requestId, 'not-offered'));
    if (r.kind === 'refused') return deps.answer(keptRefused(requestId, r.code, r.detail));
    if (r.kind === 'session-opened') return deps.answer(kept(requestId, 'not-offered'));
    return deps.answer(kept(requestId, r.kind === 'still-open' ? 'still-open' : 'failed'));
  } catch {
    try {
      deps.answer(closed ? kept(requestId, 'failed') : { requestId, closed: false, notClosed: 'gone' });
    } catch {
      // main's own deadline answers the asking session
    }
  }
}
