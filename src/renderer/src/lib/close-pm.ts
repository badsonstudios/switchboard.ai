// Closing and removing a PM (issue 2380). A PM that is closed stays in the
// Sessions list, so "close" can mean two things and the user is asked which:
// close it for now, or remove it. One question at a time, answered in the window
// it was asked in; `components/ClosePmDialog` draws it.
//
// MAIN REMOVES IT, in one step (`ProjectPms.remove`). What the question says is
// read from the window's own copies, and main refuses what they do not show.
import i18next from 'i18next';
import { allJobs, commandsRun, openJobs, type Job, type JobItem, type PmAnswer, type PmRecord } from '../../../shared/pm';
import { pmsOf } from '../../../shared/project-pms';
import { answered } from '../../../shared/ipc/refusal';
import { sessionStore } from '../store/session-store';
import { loadStashedAttachments, stashAttachments } from './composer-attachment-draft';
import { clearDraft, draftSize, hasDraft, loadDraft } from './composer-draft';
import { keepKeyboardAt } from './list-keyboard';
import { announce } from './live-region';
import { nativeAlert } from './native-dialog';
import { pmRecordFor } from './pm-records';
import { pmRefusalWords } from './pm-refusals';
import { heldMessages } from './sibling-inbox';
import { startedByFor } from './started-sessions';
import { uiAll, uiDelete } from './ui-state';

/** `close`: closing was asked for, so both are offered. `remove`: only that. */
export type ClosePmMode = 'close' | 'remove';

export interface ClosePmQuestion {
  id: number;
  doc: Document;
  cardId: string;
  mode: ClosePmMode;
}

let held: (ClosePmQuestion & { answer: (what: ClosePmMode | undefined) => void }) | null = null;
let last = 0;
const listeners = new Set<() => void>();
const emit = (): void => listeners.forEach((l) => l());

/** Undefined: the user wants neither, or was asked something newer. */
function ask(cardId: string, mode: ClosePmMode, view: Window = window): Promise<ClosePmMode | undefined> {
  held?.answer(undefined);
  return new Promise((answer) => {
    held = { id: ++last, doc: view.document, cardId, mode, answer };
    emit();
  });
}

export function answerClosePm(id: number, what: ClosePmMode | undefined): void {
  if (held?.id !== id) return;
  const { answer } = held;
  held = null;
  emit();
  answer(what);
}

export const getClosePmQuestion = (): ClosePmQuestion | null => held;

export function subscribeClosePm(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Why this PM cannot be removed now. */
export type RemoveBlock = 'job-open' | 'job-paused' | 'commands-run';

export function removeBlockOf(record: PmRecord | undefined): RemoveBlock | undefined {
  const open = openJobs(record);
  if (open.length > 0) return open.every((j) => j.state === 'paused') ? 'job-paused' : 'job-open';
  return commandsRun(record) ? 'commands-run' : undefined;
}

/** What goes, or stays behind, with this PM. */
export interface RemoveFacts {
  /** its session runs, and ends with it */
  running: boolean;
  /** jobs behind it */
  jobs: number;
  /** what those jobs are called whose report was never written */
  unreported: readonly string[];
  /** the items that are stuck, by title: nobody goes on with them */
  stuck: readonly string[];
  /** worker sessions of its work that are still open */
  workers: number;
  /** what is in its message box and was not sent */
  unsent?: { text: string; long: boolean };
  /** files attached to that message */
  files: readonly string[];
  /** messages from other sessions that wait in its box */
  waiting: number;
}

/** as much of an unsent message as shows which one it is */
const QUOTE_MAX = 160;

const stuckIn = (j: Job): JobItem[] => j.items.filter((i) => i.after?.step === 'stuck');
const NAME_MAX = 60;
/** What a job or an item is called in the question: its first line. */
function short(text: string): string {
  const name = [...text.trim().split('\n')[0].trim()];
  return name.length > NAME_MAX ? `${name.slice(0, NAME_MAX).join('')}…` : name.join('');
}

export function removeFactsOf(cardId: string, record: PmRecord | undefined): RemoveFacts {
  const { sessions } = sessionStore.getState();
  const jobs = allJobs(record);
  const text = loadDraft(cardId).trim().replace(/\s+/g, ' ');
  // over the limit nothing of it is kept, and it is lost all the same
  const long = draftSize(cardId) === Infinity || text.length > QUOTE_MAX;
  return {
    running: !!sessions.find((s) => s.id === cardId)?.liveId,
    jobs: jobs.length,
    // one with a stuck item is not even asked for its report before that is settled
    unreported: jobs
      .filter((j) => (j.report === undefined ? stuckIn(j).length > 0 : j.report !== 'written'))
      .map((j) => short(j.text)),
    stuck: jobs.flatMap(stuckIn).map((i) => short(i.title)),
    workers: sessions.filter((s) => startedByFor(s.id)?.cardId === cardId).length,
    ...(hasDraft(cardId) ? { unsent: { text: [...text].slice(0, QUOTE_MAX).join(''), long } } : {}),
    files: loadStashedAttachments(cardId).map((a) => a.name),
    waiting: heldMessages(cardId).length,
  };
}

/** Takes the card of a PM that is gone out of the window. The grid's, which has the cards. */
type Retire = (cardId: string) => void;
let retire: Retire | null = null;

export function setPmRetirer(fn: Retire): () => void {
  retire = fn;
  return () => {
    if (retire === fn) retire = null;
  };
}

/** Closing a PM: which of the two is asked for. `close` is the way this card closes. */
export async function closeOrRemovePm(cardId: string, view: Window | undefined, close: () => void): Promise<void> {
  const back = askedFromList(cardId, view);
  const what = await ask(cardId, 'close', view);
  if (what === 'close') {
    back();
    close();
  }
  if (what === 'remove') await removeNow(cardId, view, back);
}

/** Remove this PM, from its menu or its closed card. One that holds nothing at all goes without a question. */
export async function removePm(cardId: string, view?: Window): Promise<void> {
  const row = sessionStore.getState().sessions.find((s) => s.id === cardId);
  const facts = removeFactsOf(cardId, pmRecordFor(cardId));
  const holds = facts.jobs > 0 || !!facts.unsent || facts.files.length > 0 || facts.waiting > 0;
  const back = askedFromList(cardId, view);
  const never = row?.status === 'not-started' && !row.conversation;
  if ((!never || holds) && (await ask(cardId, 'remove', view)) !== 'remove') return;
  await removeNow(cardId, view, back);
}

/** Asked with the keyboard in the Sessions list: it is on this row, or in its place, when the question is over. */
function askedFromList(cardId: string, view: Window = window): () => void {
  const inList = !!view.document.activeElement?.closest('nav');
  return () => {
    if (inList) keepKeyboardAt(cardId);
  };
}

async function removeNow(cardId: string, view: Window | undefined, back: () => void): Promise<void> {
  const t = (key: string, vars?: Record<string, unknown>): string => String(i18next.t(key, vars));
  const name = sessionStore.getState().sessions.find((s) => s.id === cardId)?.title ?? '';
  let a: PmAnswer | null | undefined;
  try {
    a = answered(await window.switchboard?.pm?.remove?.(cardId));
  } catch (err) {
    console.error('[pm] a removal was not answered', err);
  }
  if (!a?.ok) return nativeAlert(a ? pmRefusalWords(t, a) : t('pm.role.noAnswer'), view);
  back();
  // at once, and not when the lists are read again: until then it would still
  // count as a PM, whose card is put away and kept
  const { projects } = sessionStore.getState();
  sessionStore.setProjects(projects.map((p) => (pmsOf(p).includes(cardId) ? { ...p, pms: pmsOf(p).filter((id) => id !== cardId) } : p)));
  sessionStore.dropSession(cardId);
  retire?.(cardId);
  clearDraft(cardId);
  stashAttachments(cardId, []);
  // ...and whatever else is kept by its card: the effort it had, how its board was drawn
  uiDelete(Object.keys(uiAll()).filter((key) => key.endsWith(`.${cardId}`)));
  announce(t('pm.role.removed', { name }));
}
