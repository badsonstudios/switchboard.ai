// The PM's own item in the session menu, and main's refusals in the window's
// words (issue 2143, part B).
//
// The board, which is the PM's own and is there whether or not it runs (issues
// 2255 and 2353): opened here, a PM that is closed stays closed. And the board's
// own buttons for the work, those that it has now (issues 2172 and 2256): Pause
// and Stop, or Resume while it is paused. A job is given in the chat.
//
// And the role itself (issue 2352): Make this a PM, Make this a plain session, and
// Remove this PM for one nobody has written to. Main decides each; what is offered
// here is only what it could do.
import i18next from 'i18next';
import { allJobs, commandsRun, openJobs, type JobControl, type PmAnswer, type PmRefusal, type ProjectControlled } from '../../../shared/pm';
import { jobControls } from '../../../shared/pm-board';
import { CLAUDE_PROVIDER_ID } from '../../../shared/claude-extra-args';
import { answered } from '../../../shared/ipc/refusal';
import type { RailGroupMenuItem } from '../components/RailGroupMenu';
import { announce } from './live-region';
import { isPmCard, keepPmClosed } from './hand-to-pm';
import { nativeAlert } from './native-dialog';
import { sessionStore } from '../store/session-store';
import { pmRecordFor, projectControlsNow } from './pm-records';
import { pmsBeside } from '../../../shared/project-pms';
import { openSessionLink } from './session-link';
import { startedByFor } from './started-sessions';

type Translate = (key: string, vars?: Record<string, unknown>) => string;

const DONE: Record<JobControl, string> = { pause: 'pm.paused', resume: 'pm.resumed', stop: 'pm.stopped' };

/** This PM's name, when its project has others: then what is said of one has to say which (issue 2353). */
function oneOfSeveral(cardId: string): string | undefined {
  const { projects, sessions } = sessionStore.getState();
  return pmsBeside(projects, cardId).length > 0 ? sessions.find((s) => s.id === cardId)?.title : undefined;
}

/** One of the board's buttons (`pm:control`); for a Resume main opens the PM when it is closed. `view`: the window the menu was in. */
async function control(cardId: string, what: JobControl, view?: Window): Promise<void> {
  const t: Translate = (key, vars) => String(i18next.t(key, vars));
  const none = what === 'resume' ? 'pm.resumeNoAnswer' : 'pmBoard.control.noAnswer';
  const name = oneOfSeveral(cardId);
  const of = (words: string): string => (name === undefined ? words : t('pm.of', { name, words }));
  try {
    const a = answered(await window.switchboard?.pm?.control?.(cardId, what));
    if (a?.ok) announce(of(what === 'stop' && a.asked !== undefined ? t('pmBoard.control.asked', { n: a.asked }) : t(DONE[what])));
    else if (!a) nativeAlert(of(t(none)), view);
    else nativeAlert(of(a.reason === 'not-running' ? t('pmBoard.control.notRunning') : pmRefusalWords(t, a)), view);
  } catch {
    nativeAlert(of(t(none)), view);
  }
}

/** How long Resume all is silent before it says that closed PMs are being opened. */
const OPENING_MS = 1_000;
const ALL_DONE: Record<JobControl, string> = { pause: 'pm.all.paused', resume: 'pm.all.resumed', stop: 'pm.all.stopped' };

/** One of the three for every PM of a project (`pm:controlProject`), and what came of it, PM by PM where that differs. */
export async function controlProject(projectId: string, what: JobControl, view?: Window): Promise<void> {
  const t: Translate = (key, vars) => String(i18next.t(key, vars));
  const name = (cardId: string): string => sessionStore.getState().sessions.find((s) => s.id === cardId)?.title ?? t('pm.all.unnamed');
  // the answer is there when the last closed PM is open; the others go on at once
  const slow = what === 'resume' ? setTimeout(() => announce(t('pm.all.opening')), OPENING_MS) : undefined;
  let a: PmAnswer<ProjectControlled> | null | undefined;
  try {
    a = answered(await window.switchboard?.pm?.controlProject?.(projectId, what));
  } catch (err) {
    console.error(`[pm] ${what} for a project was not answered`, err);
  } finally {
    clearTimeout(slow);
  }
  if (!a) return nativeAlert(t('pm.all.noAnswer'), view);
  if (!a.ok) return nativeAlert(pmRefusalWords(t, a), view);
  const words = projectControlWords(t, what, a, name);
  announce(words);
  // one the user counted on and that stays paused is said on screen too
  const shown = [
    ...(a.left.length > 0 ? [words] : []),
    ...a.refused.map((r) => t('pm.of', { name: name(r.cardId), words: pmRefusalWords(t, r) })),
  ];
  if (shown.length > 0) nativeAlert(shown.join('\n\n'), view);
}

/** "2 PMs go on. PM: Shop 2 stays paused, because you paused it by itself." */
function projectControlWords(t: Translate, what: JobControl, a: ProjectControlled, name: (cardId: string) => string): string {
  return [
    t(ALL_DONE[what], { n: a.done.length }),
    ...(what === 'stop' ? [t('pmBoard.control.asked', { n: a.asked })] : []),
    ...a.left.map((cardId) => t('pm.all.left', { name: name(cardId) })),
  ].join(' ');
}

/**
 * Pause all, Resume all and Stop all, for the project's menu (issue 2353): only
 * with more than one PM, and only what would change something. Resume all is
 * there, dimmed and with the reason, when the user paused each one by itself.
 */
export function projectWorkItems(projectId: string, t: Translate, view?: Window): RailGroupMenuItem[] {
  const { can, alone } = projectControlsNow(projectId);
  const item = (what: JobControl, may: boolean): RailGroupMenuItem => ({
    id: `all-${what}`,
    label: t(`pm.all.menu.${what}`),
    can: may,
    title: what === 'resume' && alone > 0 ? t(may ? 'pm.all.menu.resumeLeavesHint' : 'pm.all.menu.resumeNoneHint', { n: alone }) : t(`pm.all.menu.${what}Hint`),
    run: () => void controlProject(projectId, what, view),
  });
  return (['pause', 'resume', 'stop'] as const).flatMap((what) =>
    can.includes(what) ? [item(what, true)] : what === 'resume' && alone > 0 ? [item(what, false)] : []
  );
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
  const name = oneOfSeveral(s.id);
  const board = { id: 'board', label: name === undefined ? t('pm.menu.board') : t('pm.menu.boardOf', { name }), can: true, title: t('pm.menu.boardHint'), run: () => showBoard(s.id) };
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
