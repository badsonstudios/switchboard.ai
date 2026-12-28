// The PM's own item in the session menu, and main's refusals in the window's
// words (issue 2143, part B).
//
// The board, which is the project's and is there whether or not the PM runs
// (issue 2255): opened here, a PM that is closed stays closed. And the board's
// own buttons for the work, those that it has now (issues 2172 and 2256): Pause
// and Stop, or Resume while it is paused. A job is given in the chat.
//
// And the role itself (issue 2352): Make this a PM, Make this a plain session, and
// Remove this PM for one nobody has written to. Main decides each; what is offered
// here is only what it could do.
import i18next from 'i18next';
import { allJobs, commandsRun, openJobs, type JobControl, type PmAnswer, type PmRefusal } from '../../../shared/pm';
import { jobControls } from '../../../shared/pm-board';
import { CLAUDE_PROVIDER_ID } from '../../../shared/claude-extra-args';
import { answered } from '../../../shared/ipc/refusal';
import type { RailGroupMenuItem } from '../components/RailGroupMenu';
import { announce } from './live-region';
import { isPmCard, keepPmClosed } from './hand-to-pm';
import { nativeAlert } from './native-dialog';
import { sessionStore } from '../store/session-store';
import { pmRecordFor } from './pm-records';
import { openSessionLink } from './session-link';
import { startedByFor } from './started-sessions';

type Translate = (key: string, vars?: Record<string, unknown>) => string;

const DONE: Record<JobControl, string> = { pause: 'pm.paused', resume: 'pm.resumed', stop: 'pm.stopped' };

/** One of the board's buttons (`pm:control`); for a Resume main opens the PM when it is closed. `view`: the window the menu was in. */
async function control(cardId: string, what: JobControl, view?: Window): Promise<void> {
  const t: Translate = (key, vars) => String(i18next.t(key, vars));
  const none = what === 'resume' ? 'pm.resumeNoAnswer' : 'pmBoard.control.noAnswer';
  try {
    const a = answered(await window.switchboard?.pm?.control?.(cardId, what));
    if (a?.ok) announce(what === 'stop' && a.asked !== undefined ? t('pmBoard.control.asked', { n: a.asked }) : t(DONE[what]));
    else if (!a) nativeAlert(t(none), view);
    else nativeAlert(a.reason === 'not-running' ? t('pmBoard.control.notRunning') : pmRefusalWords(t, a), view);
  } catch {
    nativeAlert(t(none), view);
  }
}

/** Bring up this PM's card on its board, and start nothing for it. */
export function showBoard(cardId: string): void {
  sessionStore.setPresentation(cardId, { view: 'pm-board' });
  // its card would start it as soon as it is seen, and again at the next launch
  keepPmClosed(cardId);
  openSessionLink(cardId, 'pm-board');
}

/** For the one menu builder. Nothing for a session that is not a PM, and nothing on another AI, where main could only refuse. */
export function pmMenuItems(s: { id: string; providerId?: string }, t: Translate, view?: Window): RailGroupMenuItem[] {
  if (s.providerId !== CLAUDE_PROVIDER_ID) return [];
  const record = pmRecordFor(s.id);
  if (!record) return [];
  const board = { id: 'board', label: t('pm.menu.board'), can: true, title: t('pm.menu.boardHint'), run: () => showBoard(s.id) };
  return [
    board,
    ...jobControls(record).map((what) => ({
      id: `pm-${what}`,
      label: t(`pm.menu.${what}`),
      can: true,
      title: t(`pm.menu.${what}Hint`),
      run: () => void control(s.id, what, view),
    })),
  ];
}

type RoleAsk = 'make' | 'unmake' | 'remove';
const ROLE_DONE: Record<RoleAsk, string> = { make: 'pm.role.made', unmake: 'pm.role.unmade', remove: 'pm.role.removed' };

async function askRole(what: RoleAsk, cardId: string, view?: Window): Promise<void> {
  const t: Translate = (key, vars) => String(i18next.t(key, vars));
  const name = sessionStore.getState().sessions.find((s) => s.id === cardId)?.title ?? '';
  let a: PmAnswer | null | undefined;
  try {
    a = answered(await window.switchboard?.pm?.[what]?.(cardId));
  } catch (err) {
    console.error(`[pm] ${what} was not answered`, err);
  }
  if (a?.ok) announce(t(ROLE_DONE[what], { name }));
  else nativeAlert(a ? pmRefusalWords(t, a) : t('pm.role.noAnswer'), view);
}

/** Could this session be made a PM: the user's own, on Claude, and in a project? */
function canBePm(s: { id: string; providerId?: string; status?: string }): boolean {
  if (s.providerId !== CLAUDE_PROVIDER_ID || s.status === 'not-started' || isPmCard(s.id)) return false;
  // what those two did goes back to the session that asked for it
  if (startedByFor(s.id) || sessionStore.getLineage().has(s.id)) return false;
  const project = sessionStore.workspaceOf(s.id);
  return sessionStore.getState().projects.some((p) => p.id === project);
}

/** For the one menu builder: what the user can make of this session, and of this PM. */
export function pmRoleMenuItems(s: { id: string; providerId?: string; status?: string }, t: Translate, view?: Window): RailGroupMenuItem[] {
  const item = (what: RoleAsk, can = true, hint = `pm.menu.${what}Hint`): RailGroupMenuItem[] => [
    { id: `pm-${what}`, label: t(`pm.menu.${what}`), can, title: t(hint), run: () => void askRole(what, s.id, view) },
  ];
  const record = pmRecordFor(s.id);
  if (!record) return canBePm(s) ? item('make') : [];
  // one with a job behind it has worked, whatever became of its conversation
  if (s.status === 'not-started' && allJobs(record).length === 0) return item('remove');
  const busy = openJobs(record).length > 0 ? 'pm.menu.unmakeJobOpen' : commandsRun(record) ? 'pm.menu.unmakeCommandsRun' : undefined;
  return item('unmake', !busy, busy);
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
  'read-only': 'pm.refused.readOnly',
  'no-session': 'pm.refused.noSession',
  'no-project': 'pm.refused.noProject',
  'no-worktree': 'pm.refused.noWorktree',
  'already-a-pm': 'pm.refused.alreadyAPm',
  'other-ai': 'pm.refused.otherAi',
  'not-yours': 'pm.refused.notYours',
  'job-open': 'pm.refused.jobOpen',
  'commands-run': 'pm.refused.commandsRun',
  'not-started': 'pm.refused.notStarted',
};
export const PM_REFUSALS = Object.keys(REFUSED) as PmRefusal[];

/** `null`: no answer came back at all. */
export function pmRefusalWords(t: Translate, refusal: { reason: PmRefusal; message?: string } | null): string {
  if (!refusal) return t('pm.refused.noAnswer');
  if (refusal.reason === 'bad-request' && refusal.message) return refusal.message;
  return t(REFUSED[refusal.reason] ?? 'pm.refused.noAnswer');
}
