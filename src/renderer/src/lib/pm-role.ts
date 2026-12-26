// The PM's own item in the session menu, and main's refusals in the window's
// words (issue 2143, part B).
//
// TWO ITEMS. The board, which is the project's and is there whether or not the PM
// runs (issue 2255): opened here, a PM that is closed stays closed. And Resume,
// while the work is paused (issue 2172). A job is given in the chat and the role
// is the project's (issue 2254), so there is nothing else to ask for here.
import i18next from 'i18next';
import { openJobs, type PmRefusal } from '../../../shared/pm';
import { CLAUDE_PROVIDER_ID } from '../../../shared/claude-extra-args';
import { answered } from '../../../shared/ipc/refusal';
import type { RailGroupMenuItem } from '../components/RailGroupMenu';
import { announce } from './live-region';
import { nativeAlert } from './native-dialog';
import { sessionStore } from '../store/session-store';
import { hasPanel } from './ladder';
import { pmRecordFor } from './pm-records';
import { openSessionLink, sessionExited } from './session-link';

type Translate = (key: string, vars?: Record<string, unknown>) => string;

/** The board's Resume (`pm:control`); main opens the PM when it is closed. `view`: the window the menu was in. */
async function resume(cardId: string, view?: Window): Promise<void> {
  const t: Translate = (key, vars) => String(i18next.t(key, vars));
  try {
    const a = answered(await window.switchboard?.pm?.control?.(cardId, 'resume'));
    if (a?.ok) announce(t('pm.resumed'));
    else if (!a) nativeAlert(t('pm.resumeNoAnswer'), view);
    else nativeAlert(a.reason === 'not-running' ? t('pmBoard.control.notRunning') : pmRefusalWords(t, a), view);
  } catch {
    nativeAlert(t('pm.resumeNoAnswer'), view);
  }
}

/** Bring up this PM's card on its board, and start nothing for it. */
function showBoard(cardId: string): void {
  const card = sessionStore.getState().sessions.find((s) => s.id === cardId);
  const { ladder } = sessionStore.getPresentation(cardId);
  // not running: its card would start it as soon as it is seen, on screen here or in
  // another workspace. One that ended in front of the user says so already, and one
  // that never started is not started for being looked at.
  const asleep =
    card !== undefined && sessionExited(card) && card.status !== 'not-started' && !(card.status === 'ended' && hasPanel(ladder));
  sessionStore.setPresentation(cardId, { view: 'pm-board', ...(asleep ? { suspended: true } : {}) });
  openSessionLink(cardId, 'pm-board');
}

/** For the one menu builder. Nothing for a session that is not a PM, and nothing on another AI, where main could only refuse. */
export function pmMenuItems(s: { id: string; providerId?: string }, t: Translate, view?: Window): RailGroupMenuItem[] {
  if (s.providerId !== CLAUDE_PROVIDER_ID) return [];
  const record = pmRecordFor(s.id);
  if (!record) return [];
  const board = { id: 'board', label: t('pm.menu.board'), can: true, title: t('pm.menu.boardHint'), run: () => showBoard(s.id) };
  if (!openJobs(record).some((j) => j.state === 'paused')) return [board];
  return [
    board,
    {
      id: 'pm-resume',
      label: t('pm.menu.resume'),
      can: true,
      title: t('pm.menu.resumeHint'),
      run: () => void resume(s.id, view),
    },
  ];
}

/**
 * Main's refusal, in the window's words. A `Record` over every code, so a new
 * one does not compile until it has a sentence. `bad-request` stands for
 * several things (too long, control characters), and main's own sentence says
 * which.
 */
const REFUSED: Record<PmRefusal, string> = {
  'bad-request': 'pm.refused.badRequest',
  'not-a-pm': 'pm.refused.notAPm',
  'no-job': 'pm.refused.noJob',
  'not-running': 'pm.refused.notRunning',
  'no-text': 'pm.refused.noText',
  'already-started': 'pm.refused.alreadyStarted',
  starting: 'pm.refused.starting',
  'folder-gone': 'pm.refused.folderGone',
  'not-opened': 'pm.refused.notOpened',
  'paused-again': 'pm.refused.pausedAgain',
  'job-finished': 'pm.refused.jobFinished',
};
export const PM_REFUSALS = Object.keys(REFUSED) as PmRefusal[];

/** `null`: no answer came back at all. */
export function pmRefusalWords(t: Translate, refusal: { reason: PmRefusal; message?: string } | null): string {
  if (!refusal) return t('pm.refused.noAnswer');
  if (refusal.reason === 'bad-request' && refusal.message) return refusal.message;
  return t(REFUSED[refusal.reason] ?? 'pm.refused.noAnswer');
}
