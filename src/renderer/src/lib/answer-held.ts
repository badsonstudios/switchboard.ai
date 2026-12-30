// Answering ONE held request from a surface that is not its card: the grouped
// prompt (P2-E9-11), "Needs you" in the Sessions list, and the strip in a PM session
// (issue 2195). One function, so they cannot disagree about what a `false`, a
// refusal or a rejection means.
import { sessionStore } from '../store/session-store';

/**
 * `sent`: main had it, and the answer is on its way to the session.
 * `gone`: main was not holding it any more, so the answer went nowhere.
 * `unsure`: main could not be asked. The request may well still be open.
 */
export type HeldAnswer = 'sent' | 'gone' | 'unsure';

/** The calls this needs of the bridge. Partial: a missing method is `unsure`. */
export interface AnswerBridge {
  decidePermission?: (
    requestId: string,
    decision: 'allow' | 'deny',
    reason?: string,
    updatedInput?: unknown
  ) => Promise<boolean>;
  allowHeldFile?: (requestId: string) => Promise<boolean>;
}

export const answerHeld = (
  api: AnswerBridge | undefined,
  requestId: string,
  decision: 'allow' | 'deny',
  /** the user's words on a deny (#973) */
  reason?: string,
  /** the answered `AskUserQuestion` input (#563) */
  updatedInput?: unknown
): Promise<HeldAnswer> => heard(requestId, () => api?.decidePermission?.(requestId, decision, reason, updatedInput));

/** Allow it, and every later change its session makes to the same file (issue 2195). */
export const allowHeldFile = (api: AnswerBridge | undefined, requestId: string): Promise<HeldAnswer> =>
  heard(requestId, () => api?.allowHeldFile?.(requestId));

/** What main's answer to an answer means. */
async function heard(requestId: string, send: () => Promise<boolean> | undefined): Promise<HeldAnswer> {
  let owned: unknown;
  try {
    owned = await send();
  } catch {
    // both channels resolve false rather than throwing, so this is the channel
    // itself failing, and we know nothing about whether the request is still
    // held. Leaving it in the ledger keeps it on screen;
    // dropping it would take a live question off every surface on a guess.
    return 'unsure';
  }
  // FALSE means main never had it: released, timed out, or resolved by
  // something else, and no `permissionResolved` is coming for it. Self-heal, or
  // the ledger would show a phantom for the rest of the run.
  //
  // `=== false`, not `!owned`, and NOT `took()` (#440): a REFUSAL is the third
  // answer, and it belongs with the rejection above. It says we were not allowed
  // to ask, and nothing about whether main still holds the request.
  if (owned === false) {
    sessionStore.removePendingPermission(requestId);
    return 'gone';
  }
  return owned === true ? 'sent' : 'unsure';
}
// What is NOT here is an optimistic drop from the ledger. Main holds the
// request, and its `permissionResolved` reaches the shell and every card in one
// push, so letting that do the clearing keeps every surface in step. The cost is
// that a button stays live until the answer lands, which is safe: a second
// verdict for a request main has released is the `gone` branch.
