// The first message to a PM that has not started (issue 2254). Its card starts
// nothing until there is one, so the box it is typed in is not the session's own
// composer: that one belongs to a session that runs. What is typed is the same
// draft all the same, so it is there after a restart, and it is in the composer
// if the PM starts by another way meanwhile.
//
// THE WORDS ARE NEVER LOST. They leave the draft when main takes them, or the
// composer that comes up would offer them a second time; they are held here
// until the PM has started, and go back when it did not, or would not take them.
import { answered } from '../../../shared/ipc/refusal';
import type { PmChange, PmRefusal } from '../../../shared/pm';
import { clearDraft } from './composer-draft';
import { changeDraft } from './draft-port';

export type FirstSent = { ok: true; startId: string } | { ok: false; refusal: { reason: PmRefusal; message?: string } | null };

/** card -> the words main took and the PM has not started with yet */
const onTheWay = new Map<string, string>();

/** Main has taken a first message for this PM, and it has not come up yet. */
export function firstStartUnderWay(cardId: string): boolean {
  return onTheWay.has(cardId);
}

/** Hand the words to main; the card starts with the `startId` it answers. */
export async function sendFirstMessage(cardId: string, text: string): Promise<FirstSent> {
  try {
    const a = answered(await window.switchboard?.pm?.firstMessage?.(cardId, text));
    if (!a) return { ok: false, refusal: null };
    if (!a.ok) return { ok: false, refusal: a };
    onTheWay.set(cardId, text);
    clearDraft(cardId);
    return { ok: true, startId: a.startId };
  } catch {
    return { ok: false, refusal: null };
  }
}

/** card -> the box for its first message that is on screen now, and how that begins the start */
const boxes = new Map<string, (startId: string) => void>();

/** The box of this card is on screen. Returns the "it is gone" call. */
export function registerFirstBox(cardId: string, begin: (startId: string) => void): () => void {
  boxes.set(cardId, begin);
  return () => {
    if (boxes.get(cardId) === begin) boxes.delete(cardId);
  };
}

/**
 * Main has taken the words, so the PM starts, whatever became of the box they
 * were typed in: the one that is there now does it, or `gone` when there is none.
 */
export function beginFirst(cardId: string, startId: string, gone: (startId: string) => void): void {
  (boxes.get(cardId) ?? gone)(startId);
}

/** The PM's start is over. When it did not come up, what was written is in its box again. */
export function firstStartOver(cardId: string, started: boolean): void {
  const words = onTheWay.get(cardId);
  onTheWay.delete(cardId);
  if (words !== undefined && !started) putBack(cardId, words);
}

/** `pm:changed` can say that a PM came up and would not take its first message. True when this one did. */
export function takeBackFirst(change: PmChange): boolean {
  const words = change?.notSent;
  if (typeof change?.cardId !== 'string' || typeof words !== 'string' || words.trim() === '') return false;
  onTheWay.delete(change.cardId);
  putBack(change.cardId, words);
  return true;
}

/** Before anything typed since, and once. */
function putBack(cardId: string, words: string): void {
  changeDraft(cardId, (typed) => (typed.trim() === '' || typed.trim() === words.trim() ? words : `${words}\n\n${typed}`));
}
