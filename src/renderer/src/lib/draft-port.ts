// Changing what is typed in a session's prompt box, from outside it (E43 step 6c,
// issue 2108). On screen, the box makes the change itself; otherwise the kept draft
// is changed, which the box shows when it is next there. Never moves the keyboard.
import { loadDraft, loadDraftPastes, saveDraft } from './composer-draft';

type Change = (draft: string) => string;

const boxes = new Map<string, (change: Change) => void>();
const closedListeners = new Set<() => void>();

/** Told when the draft of a card whose box is NOT on screen was changed from outside it. */
export function subscribeClosedDrafts(listener: () => void): () => void {
  closedListeners.add(listener);
  return () => void closedListeners.delete(listener);
}

/** The prompt box of this card is on screen. Returns the "it is gone" call. */
export function registerDraftBox(cardId: string | undefined, apply: (change: Change) => void): () => void {
  if (!cardId) return () => undefined;
  boxes.set(cardId, apply);
  return () => {
    if (boxes.get(cardId) === apply) boxes.delete(cardId);
  };
}

export function changeDraft(cardId: string, change: Change): void {
  const box = boxes.get(cardId);
  if (box) return box(change);
  saveDraft(cardId, change(loadDraft(cardId)), loadDraftPastes(cardId));
  for (const l of closedListeners) l();
}
