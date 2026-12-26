// Hand to the PM… (issue 2259, DESIGN 5.40 part F): a plain session's
// conversation, put in short into the message box of its project's PM.
//
// NOTHING IS SENT AND NOTHING IS STARTED. The user reads it there, changes it,
// and sends it as any other message, which is what makes it a job.
import * as React from 'react';
import i18next from 'i18next';
import { JOB_TEXT_MAX, type HandOver } from '../../../shared/pm';
import { answered } from '../../../shared/ipc/refusal';
import type { RailGroupMenuItem } from '../components/RailGroupMenu';
import { sessionStore } from '../store/session-store';
import { MAX_DRAFT_CHARS, draftSize, hasDraft, loadDraft } from './composer-draft';
import { changeDraft, subscribeClosedDrafts } from './draft-port';
import { DEFAULT_PANEL_ID } from '../extensibility/contributions';
import { announce } from './live-region';
import { nativeAlert } from './native-dialog';
import { openSessionLink } from './session-link';
import { startedByFor } from './started-sessions';

type Translate = (key: string, vars?: Record<string, unknown>) => string;

/**
 * A PM session: a project's own, or one an older version made that is not its
 * project's (issue 2260 is what makes a plain session of that one).
 */
export function isPmCard(cardId: string | null | undefined): boolean {
  if (!cardId) return false;
  return sessionStore.getPmCards().has(cardId) || sessionStore.isProjectPm(cardId);
}

/**
 * The PM a session can be handed to. None for one in no project, for a PM, for
 * a session another one started and for a dispatched one: what those two did
 * goes back to the session that asked for it.
 */
export function pmToHandTo(cardId: string | undefined): string | undefined {
  if (!cardId || isPmCard(cardId) || startedByFor(cardId) || sessionStore.getLineage().has(cardId)) return undefined;
  // its worktrees are in the project's workspace too
  const project = sessionStore.workspaceOf(cardId);
  return sessionStore.getState().projects.find((p) => p.id === project)?.pm;
}

const rowOf = (cardId: string) => sessionStore.getState().sessions.find((s) => s.id === cardId);

/** For the one menu builder: nothing for a session with no PM to hand it to. */
export function handToPmMenuItems(cardId: string, t: Translate, view?: Window): RailGroupMenuItem[] {
  if (!pmToHandTo(cardId)) return [];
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

/** `view`: the window the menu was in, where a refusal is said. */
export async function handToPm(cardId: string, view?: Window): Promise<void> {
  const t: Translate = (key, vars) => String(i18next.t(key, vars));
  const no = (key: string, vars?: Record<string, unknown>): void => nativeAlert(t(`pm.hand.refused.${key}`, vars), view);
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
  // read again: main took a moment, and the project can have gone meanwhile
  const pm = pmToHandTo(cardId);
  if (!pm) return no('noPm');
  if (!putInBox(pm, made.text)) return no('full');
  if (sessionStore.getPresentation(pm).view !== DEFAULT_PANEL_ID) sessionStore.setPresentation(pm, { view: DEFAULT_PANEL_ID });
  keepClosed?.(pm);
  openSessionLink(pm, 'hand-to-pm');
  announce(t('pm.hand.done'));
}

/** Behind what is typed there. False when both do not fit, and then nothing changed. */
function putInBox(pm: string, text: string): boolean {
  if (loadDraft(pm).includes(text)) return true; // asked twice
  // the box of a PM that has not started sends less than the others do
  const max = rowOf(pm)?.status === 'not-started' ? JOB_TEXT_MAX : MAX_DRAFT_CHARS;
  // over the limit a box keeps nothing at all, so what the user typed would go too
  if (draftSize(pm) + text.length + 2 > max) return false;
  changeDraft(pm, (typed) => (typed.trim() === '' ? text : `${typed.trimEnd()}\n\n${text}`));
  return true;
}

/** Is there an unsent message in the box of this PM? For its card while it is closed, which shows no box. */
export function useUnsentToPm(cardId: string | undefined): boolean {
  return React.useSyncExternalStore(subscribeClosedDrafts, () => !!cardId && sessionStore.isProjectPm(cardId) && hasDraft(cardId));
}
