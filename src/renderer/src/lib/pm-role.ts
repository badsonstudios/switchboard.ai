// Which sessions are PM sessions, as far as the + PM button and the session
// menu need to know (issue 2143, part B): is the role on, and is a job running
// or paused.
// Not the job record: the board (issue 2144) keeps that.
//
// `started-sessions.ts`'s shape, for its reason: a module-level map, so the
// menu of a popped-out tab (a second document in the same renderer) reads the
// same answer, and what running an item MEANS is registered by whoever can do
// it (`PmJobHost`). Nothing registered, nothing offered.
import { jobRunning, type PmChange, type PmRecord, type PmRefusal } from '../../../shared/pm';
import { CLAUDE_PROVIDER_ID } from '../../../shared/claude-extra-args';
import type { RailGroupMenuItem } from '../components/RailGroupMenu';
import { startedByFor } from './started-sessions';

/** `idle`: a PM session with no job, or a finished one */
export type PmRole = 'none' | 'idle' | 'running' | 'paused';

let roles = new Map<string, Exclude<PmRole, 'none'>>();
/** cards a push has spoken for: newer than the first pull, whenever that answers */
let pushed = new Set<string>();

const roleOf = (r: PmRecord): Exclude<PmRole, 'none'> =>
  !jobRunning(r) ? 'idle' : r.job?.state === 'paused' ? 'paused' : 'running';

/** `pm:changed`. */
export function applyPmChange(change: PmChange): void {
  if (typeof change?.cardId !== 'string') return;
  pushed.add(change.cardId);
  if (change.record) roles.set(change.cardId, roleOf(change.record));
  else roles.delete(change.cardId);
}

/** The window's first pull. A push that already landed is newer and is kept. */
export function initPmRoles(all: readonly PmRecord[]): void {
  for (const r of all) {
    if (typeof r?.cardId === 'string' && !pushed.has(r.cardId)) roles.set(r.cardId, roleOf(r));
  }
}

export function pmRoleOf(cardId: string): PmRole {
  return roles.get(cardId) ?? 'none';
}

/** What the menu's items do. `view`: the popped-out window the menu was in. */
export interface PmActions {
  /**
   * open the job form for this session; for a new PM session when there is
   * none, in that project and no other when one is named
   */
  openForm: (cardId?: string, view?: Window, projectId?: string) => void;
  turnOff: (cardId: string, view?: Window) => void;
  /** the form of the job that runs, to change it (issue 2194) */
  editJob: (cardId: string, view?: Window) => void;
  /** the board's Resume (`pm:control`); main opens the session when it is closed */
  resume: (cardId: string, view?: Window) => void;
}
let actions: PmActions | null = null;

export function setPmActions(next: PmActions | null): void {
  actions = next;
}

/** The + PM button at the top; with a project, the one on that project. */
export function openNewPmForm(projectId?: string): void {
  actions?.openForm(undefined, undefined, projectId);
}

/** "Edit the job…" on the board. */
export function openPmEdit(cardId: string, view?: Window): void {
  actions?.editJob(cardId, view);
}

type Translate = (key: string, vars?: Record<string, unknown>) => string;

/**
 * A session's own PM items, for the one menu builder.
 *
 *  * An ordinary session: "Make this a PM session…". ABSENT where main could
 *    only refuse for good (another AI, or a session another one started) and
 *    dimmed where it cannot yet (a session that never started).
 *  * A PM session with no job running: start one, or turn the role off.
 *  * A PM session at work: edit its job. Off is there, dimmed, and says why.
 *  * Its job is paused: Resume too, whether the session is running or closed,
 *    because the board is only there while it runs (issue 2172).
 */
export function pmMenuItems(
  s: { id: string; status?: string; providerId?: string },
  t: Translate,
  view?: Window
): RailGroupMenuItem[] {
  const act = actions;
  if (!act) return [];
  const role = pmRoleOf(s.id);
  const claude = s.providerId === CLAUDE_PROVIDER_ID;
  const started = s.status !== 'not-started';
  const form = (id: string, label: string): RailGroupMenuItem => ({
    id,
    label: t(label),
    can: started,
    title: t(started ? `${label}Hint` : 'pmJob.menu.notStarted'),
    run: () => act.openForm(s.id, view),
  });
  if (role === 'none') {
    return claude && !startedByFor(s.id) ? [form('pm-make', 'pmJob.menu.make')] : [];
  }
  const running = role !== 'idle';
  return [
    // on another AI main could only refuse
    ...(role === 'paused' && claude
      ? [
          {
            id: 'pm-resume',
            label: t('pmJob.menu.resume'),
            can: true,
            title: t('pmJob.menu.resumeHint'),
            run: () => act.resume(s.id, view),
          },
        ]
      : []),
    ...(running && claude
      ? [
          {
            id: 'pm-edit',
            label: t('pmJob.menu.edit'),
            can: true,
            title: t('pmJob.menu.editHint'),
            run: () => act.editJob(s.id, view),
          },
        ]
      : []),
    ...(running || !claude ? [] : [form('pm-job', 'pmJob.menu.startJob')]),
    {
      id: 'pm-off',
      label: t('pmJob.menu.off'),
      can: !running,
      title: t(running ? 'pmJob.menu.offRunning' : 'pmJob.menu.offHint'),
      run: () => act.turnOff(s.id, view),
    },
  ];
}

/**
 * Main's refusal, in the window's words. A `Record` over every code, so a new
 * one does not compile until it has a sentence. `bad-request` stands for
 * several things (too long, control characters, an unreadable choice), and
 * main's own sentence says which.
 */
const REFUSED: Record<PmRefusal, string> = {
  'bad-request': 'pmJob.refused.badRequest',
  'unknown-session': 'pmJob.refused.unknownSession',
  'not-claude': 'pmJob.refused.notClaude',
  'started-session': 'pmJob.refused.startedSession',
  'not-a-pm': 'pmJob.refused.notAPm',
  'no-job': 'pmJob.refused.noJob',
  'job-running': 'pmJob.refused.jobRunning',
  'not-running': 'pmJob.refused.notRunning',
  'no-tools': 'pmJob.refused.noTools',
  'no-text': 'pmJob.refused.noText',
  'unknown-template': 'pmJob.refused.unknownTemplate',
  'bad-command': 'pmJob.refused.badCommand',
  'rules-locked': 'pmJob.refused.rulesLocked',
  'not-a-folder': 'pmJob.refused.notAFolder',
  'not-sent': 'pmJob.refused.notSent',
  'folder-gone': 'pmJob.refused.folderGone',
  'not-opened': 'pmJob.refused.notOpened',
  'paused-again': 'pmJob.refused.pausedAgain',
  'job-finished': 'pmJob.refused.jobFinished',
};
export const PM_REFUSALS = Object.keys(REFUSED) as PmRefusal[];

/** `null`: no answer came back at all. */
export function pmRefusalWords(
  t: Translate,
  refusal: { reason: PmRefusal; message?: string } | null
): string {
  if (!refusal) return t('pmJob.refused.noAnswer');
  if (refusal.reason === 'bad-request' && refusal.message) return refusal.message;
  return t(REFUSED[refusal.reason] ?? 'pmJob.refused.noAnswer');
}

export function resetPmRolesForTest(): void {
  roles = new Map();
  pushed = new Set();
  actions = null;
}
