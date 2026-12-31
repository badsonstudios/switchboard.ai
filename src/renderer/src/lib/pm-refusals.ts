// Main's refusals of what is asked about a PM, in the window's words (issue 2143).
import type { PmAnswer, PmRefusal } from '../../../shared/pm';
import { pmAiNoKey } from './pm-ai-choices';

type Translate = (key: string, vars?: Record<string, unknown>) => string;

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
  'at-work': 'pm.refused.atWork',
  'not-yours': 'pm.refused.notYours',
  'job-open': 'pm.refused.jobOpen',
  'commands-run': 'pm.refused.commandsRun',
  'not-started': 'pm.refused.notStarted',
};
export const PM_REFUSALS = Object.keys(REFUSED) as PmRefusal[];

/** `null`: no answer came back at all. */
export function pmRefusalWords(t: Translate, refusal: Pick<Extract<PmAnswer, { ok: false }>, 'reason' | 'ai'> & { message?: string } | null): string {
  if (!refusal) return t('pm.refused.noAnswer');
  if (refusal.reason === 'bad-request' && refusal.message) return refusal.message;
  if (refusal.ai) return t(pmAiNoKey(refusal.ai.no), { ai: refusal.ai.name });
  return t(REFUSED[refusal.reason] ?? 'pm.refused.noAnswer');
}
