// Hand to the PM… (issue 2259, DESIGN 5.40 part F): a plain session's
// conversation, put in short into the message box of a PM of its project. With
// several PMs it asks which (issue 2352).
//
// NOTHING IS SENT AND NOTHING IS STARTED. The user reads it there, changes it,
// and sends it as any other message, which is what makes it a job.
import * as React from 'react';
import i18next from 'i18next';
import { JOB_TEXT_MAX, type HandOver } from '../../../shared/pm';
import { answered } from '../../../shared/ipc/refusal';
import type { RailGroupMenuItem } from '../components/RailGroupMenu';
import { pmsOf } from '../../../shared/project-pms';
import { sessionStore } from '../store/session-store';
import { HANDED_PREFIX, MAX_DRAFT_CHARS, draftSize, hasDraft, loadDraft } from './composer-draft';
import { changeDraft, subscribeClosedDrafts } from './draft-port';
import { DEFAULT_PANEL_ID } from '../extensibility/contributions';
import { announce } from './live-region';
import { nativeAlert } from './native-dialog';
import { hashText } from './paste-fold';
import { askWhichPm } from './pm-picker';
import { openSessionLink } from './session-link';
import { startedByFor } from './started-sessions';
import { uiGet, uiSet } from './ui-state';

type Translate = (key: string, vars?: Record<string, unknown>) => string;

/**
 * A PM session: a project's own, or one from 0.8.167 that the upgrade could
 * find no project for (issue 2260).
 */
export function isPmCard(cardId: string | null | undefined): boolean {
  if (!cardId) return false;
  return sessionStore.getPmCards().has(cardId) || sessionStore.isProjectPm(cardId);
}

/**
 * The PMs a session can be handed to. None for one in no project, for a PM, for
 * a session another one started and for a dispatched one: what those two did
 * goes back to the session that asked for it.
 */
export function pmsToHandTo(cardId: string | undefined): readonly string[] {
  if (!cardId || isPmCard(cardId) || startedByFor(cardId) || sessionStore.getLineage().has(cardId)) return [];
  // its worktrees are in the project's workspace too
  const id = sessionStore.workspaceOf(cardId);
  const { projects, sessions } = sessionStore.getState();
  const project = projects.find((p) => p.id === id);
  return project ? pmsOf(project).filter((pm) => sessions.some((s) => s.id === pm)) : [];
}

const rowOf = (cardId: string) => sessionStore.getState().sessions.find((s) => s.id === cardId);

/** For the one menu builder: nothing for a session with no PM to hand it to. */
export function handToPmMenuItems(cardId: string, t: Translate, view?: Window): RailGroupMenuItem[] {
  if (pmsToHandTo(cardId).length === 0) return [];
  const can = !!rowOf(cardId)?.liveId;
  return [
    {
      id: 'pm-hand',
      label: t('pm.hand.menu'),
      can,
      title: t(can ? 'pm.hand.menuHint' : 'pm.hand.notRunning'),
      run: () => void handToPm(cardId, view),
    },
  ];
}

/** Keeps a PM that is not running from starting when its card is shown. The grid's, which knows what each card says. */
type KeepClosed = (cardId: string) => void;
let keepClosed: KeepClosed | null = null;

export function setPmKeeper(fn: KeepClosed): () => void {
  keepClosed = fn;
  return () => {
    if (keepClosed === fn) keepClosed = null;
  };
}

/** PMs that no user closed and that are shown closed, since something showed them that was not to start them */
const onlyShown = new Set<string>();

/** Before a PM's card is shown by something that is not to start it: a hand-over, and "Show the board" (issue 2255). */
export function keepPmClosed(cardId: string): void {
  const was = sessionStore.getPresentation(cardId).suspended;
  keepClosed?.(cardId);
  if (!was && sessionStore.getPresentation(cardId).suspended) onlyShown.add(cardId);
}

/** This PM runs now. When it is closed after this, that is not because it was only shown (issue 2316). */
export function pmHasStarted(cardId: string): void {
  onlyShown.delete(cardId);
}

/**
 * A click on the project's row, its tab in the strip, a number key (issue 2256):
 * that opens the PM, and starts none that is closed.
 *
 *  - THE USER CLOSED IT: that is saved with its card (`keptClosed`), which says
 *    so and has the button that opens it again, now and after a restart;
 *  - its session ended or crashed while the app ran: the same, until a restart;
 *  - it is not running and nobody closed it. That is a PM that ran when the app
 *    quit, wherever its card was: hidden, collapsed, behind a tab, in another
 *    workspace. It comes back, as any session does that is opened.
 */
export function openPmOnly(cardId: string): void {
  const shown = onlyShown.delete(cardId);
  const { keptClosed, suspended } = sessionStore.getPresentation(cardId);
  if (keptClosed) return;
  const status = rowOf(cardId)?.status;
  if (status === 'ended' || status === 'crashed') return keepClosed?.(cardId);
  if (shown && suspended) sessionStore.setPresentation(cardId, { suspended: false });
}

/** `view`: the window the menu was in, where a refusal is said. */
export async function handToPm(cardId: string, view?: Window): Promise<void> {
  const t: Translate = (key, vars) => String(i18next.t(key, vars));
  const no = (key: string, vars?: Record<string, unknown>): void => nativeAlert(t(`pm.hand.refused.${key}`, vars), view);
  const pms = pmsToHandTo(cardId);
  if (pms.length === 0) return no('noPm');
  const pm = pms.length === 1 ? pms[0] : await askWhichPm(pms, view);
  if (pm === undefined) return;
  // read now: the question can have stood there for a while
  const liveId = rowOf(cardId)?.liveId;
  if (!liveId) return no('gone');
  let made: HandOver | null | undefined;
  try {
    made = answered(await window.switchboard?.pm?.handOver?.(liveId));
  } catch (err) {
    console.error('[pm] no briefing of a session', err);
  }
  if (!made) return no('noAnswer');
  if (!made.ok) return made.reason === 'other-ai' ? no('otherAi', { ai: made.ai }) : no(made.reason);
  // read again: main took a moment, and the project or that PM can have gone meanwhile
  if (!pmsToHandTo(cardId).includes(pm)) return no('noPm');
  if (!putInBox(pm, cardId, made.text)) return no('full');
  if (sessionStore.getPresentation(pm).view !== DEFAULT_PANEL_ID) sessionStore.setPresentation(pm, { view: DEFAULT_PANEL_ID });
  keepPmClosed(pm);
  openSessionLink(pm, 'hand-to-pm');
  announce(t('pm.hand.done'));
}

/** The briefing this session gave last: enough to find it again word for word, without keeping it a second time. */
interface Handed {
  head: string;
  length: number;
  hash: string;
}
const HEAD_CHARS = 80;
const handedKey = (from: string): string => `${HANDED_PREFIX}${from}`;

/** Where in `draft` the last briefing of this session stands as it was put there. Undefined once the user changed it. */
function lastBriefing(draft: string, from: string): { at: number; length: number } | undefined {
  const was = uiGet<Partial<Handed> | undefined>(handedKey(from), undefined);
  if (typeof was?.head !== 'string' || was.head === '' || typeof was.length !== 'number') return undefined;
  for (let at = draft.indexOf(was.head); at >= 0; at = draft.indexOf(was.head, at + 1)) {
    const text = draft.slice(at, at + was.length);
    if (text.length === was.length && hashText(text) === was.hash) return { at, length: was.length };
  }
  return undefined;
}

/**
 * Behind what is typed there, or in the place of this session's earlier
 * briefing: twice the same work in one message would be asked for twice. One the
 * user changed is their own text, and stays. False when it does not all fit, and
 * then nothing changed.
 */
function putInBox(pm: string, from: string, text: string): boolean {
  // the box of a PM that has not started sends less than the others do
  const max = rowOf(pm)?.status === 'not-started' ? JOB_TEXT_MAX : MAX_DRAFT_CHARS;
  const goes = lastBriefing(loadDraft(pm), from)?.length ?? 0;
  // over the limit a box keeps nothing at all, so what the user typed would go too
  if (draftSize(pm) - goes + text.length + 2 > max) return false;
  changeDraft(pm, (typed) => {
    const old = lastBriefing(typed, from);
    if (old) return typed.slice(0, old.at) + text + typed.slice(old.at + old.length);
    return typed.trim() === '' ? text : `${typed.trimEnd()}\n\n${text}`;
  });
  uiSet(handedKey(from), { head: text.slice(0, HEAD_CHARS), length: text.length, hash: hashText(text) } satisfies Handed);
  return true;
}

/** The draft, and which card is a PM: after a relaunch the cards are there before the projects are. */
function subscribeUnsent(listener: () => void): () => void {
  const offs = [subscribeClosedDrafts(listener), sessionStore.subscribe(listener)];
  return () => offs.forEach((off) => off());
}

/** Is there an unsent message in the box of this PM? For its card while it is closed, which shows no box. */
export function useUnsentToPm(cardId: string | undefined): boolean {
  return React.useSyncExternalStore(subscribeUnsent, () => !!cardId && sessionStore.isProjectPm(cardId) && hasDraft(cardId));
}
