// Does this card hold words of the user's that its session has not got yet? Such a
// card is not closed for a session that asks for it, nor put to sleep.
import { sessionStore } from '../store/session-store';
import { loadStashedAttachments } from './composer-attachment-draft';
import { hasDraft } from './composer-draft';
import { heldMessages, isSendInFlight } from './sibling-inbox';

export function unsentOnCard(cardId: string): boolean {
  return (
    hasDraft(cardId) ||
    loadStashedAttachments(cardId).length > 0 ||
    heldMessages(cardId).length > 0 ||
    isSendInFlight(cardId) ||
    // written on the page of a sleeping session, which has not read it yet (issue 2377)
    sessionStore.getState().sessions.some((s) => s.id === cardId && s.unread?.yours === true)
  );
}
