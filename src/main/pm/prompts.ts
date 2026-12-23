// The words a PM session and its worker sessions are given (issue 2143).
//
// HOW THEY ARRIVE: as a submitted prompt, for a new session and for one that is
// already running alike. The alternative was the CLI's appended system prompt,
// and that is recorded with a conversation at its FIRST start: measured on
// 2.1.356 (`spike/findings/2145-slash-command-args.md`), a conversation that
// already exists ignores the flag when it is resumed. So "Make this a PM
// session" could never use it, and one route that works for both beats two
// that must be kept saying the same.
//
// What a prompt costs is that a long conversation is compacted and the prompt
// with it; `read_job` hands the same text back for that day.
//
// THE USER'S WORDS COME FIRST in each of them: the first lines of a prompt are
// what a person sees in the folded message, and what switchboard quotes as the
// session's goal.
import { effectivePolicy, type Job, type JobItem, type JobPolicy, type ModelChoice, type PmSettings } from '../../shared/pm';
import type { WorkerPurpose } from '../../shared/pm-tools';
import { workerPreamble } from '../../shared/started-sessions';

const choice = (c: ModelChoice): string =>
  c.model || c.effort
    ? [c.model ? `model ${c.model}` : 'the default model', c.effort ? `effort ${c.effort}` : 'the default effort'].join(', ')
    : "the user's default model and effort";

function mergeLine(p: JobPolicy): string {
  switch (p.mergePolicy) {
    case 'merge-on-green':
      return 'Merge policy: open a pull request, and the PM session merges it once its CI checks are green.';
    case 'open-pr':
      return p.mergeFellBack
        ? 'Merge policy: open a pull request and wait for the user to merge it. (The setting is to merge on green ' +
            'CI, but this repository has no CI switchboard could find, so nothing is merged without the user.)'
        : 'Merge policy: open a pull request and wait for the user to merge it. The PM session merges nothing.';
    case 'leave-branch':
      return 'Merge policy: leave the finished work on its branch. No pull request, and nothing is merged.';
  }
}

function reviewLine(p: JobPolicy): string {
  const rounds = `at most ${p.qa.maxRounds} fix-and-review round${p.qa.maxRounds === 1 ? '' : 's'}`;
  return p.qa.mode === 'reviewer'
    ? `Review: a separate, fresh worker session reviews each item (it counts toward the number at once); ${rounds}.`
    : `Review: the worker session reviews its own work; ${rounds}.`;
}

/** The settings that apply to this job, one line each, as the PM session reads them. */
export function settingsBlock(settings: PmSettings, job: Job): string {
  const p = effectivePolicy(settings, job);
  return [
    `Stages (template "${job.template.name}"): ${job.template.stages.join(' > ')}`,
    `Worker sessions at once: ${job.atOnce}. Switchboard refuses a start over that.`,
    `Worker default: ${choice(p.worker)}. Switchboard fills it in when you leave "model" and "effort" out.`,
    `Light option, for routine items: ${choice(p.light)}. Pass it yourself.`,
    mergeLine(p),
    reviewLine(p),
    p.workerMode === 'same'
      ? 'Permission mode of worker sessions: the same as yours.'
      : `Permission mode of worker sessions: ${p.workerMode}, or yours if that is stricter.`,
    p.slowDown.on
      ? `Weekly limit: from ${p.slowDown.percent}% used, start nothing new and tell the user.`
      : 'Weekly limit: no slow-down.',
  ]
    .map((l) => `- ${l}`)
    .join('\n');
}

/** The first prompt of a job, for the PM session. */
export function pmBriefing(job: Job, settings: PmSettings, playbook: string): string {
  return (
    `${job.text}\n\n` +
    '[switchboard: the text above is a job, and this session is now a PM session: it runs the job by handing its ' +
    'items to worker sessions and keeping the job record. Follow the playbook below. Start now; nobody will ' +
    'approve a plan first. The switchboard tools for it are add_items, update_item, end_item, read_job and ' +
    'start_session.]\n\n' +
    `${playbook.trim()}\n\n## The settings for this job\n\n${settingsBlock(settings, job)}`
  );
}

export interface WorkerPromptInput {
  pmName: string;
  /** what the PM session wrote */
  task: string;
  brief: string;
  settings: PmSettings;
  job?: Job;
  item?: JobItem;
  purpose: WorkerPurpose;
}

/**
 * What a worker session is told beside its task: the worker brief, the item
 * and the job's stages, and last the report-back contract every started
 * session gets (`workerPreamble`), so what must not be forgotten is read last.
 *
 * APART FROM THE TASK ON PURPOSE. A start command (issue 2145) must be alone in
 * the first message, because the CLI hands everything after it to the command
 * as arguments, so these words will need a way in of their own there.
 */
export function workerInstructions(w: Omit<WorkerPromptInput, 'task'>): string {
  const facts: string[] = [];
  if (w.item && w.job) {
    const p = effectivePolicy(w.settings, w.job);
    facts.push(
      `Item: ${w.item.id}, "${w.item.title}"${w.item.link ? ` (${w.item.link})` : ''}`,
      w.purpose === 'review'
        ? 'You were started to REVIEW this item: read, check and report. Change nothing.'
        : 'You were started to do this item.',
      `Stages of this job: ${w.job.template.stages.join(' > ')}. The item is at "${w.item.stage}" now. Call the ` +
        'switchboard tool set_item_stage with one of these names on every change, including going back.',
      mergeLine(p),
      reviewLine(p)
    );
  }
  const item = facts.length > 0 ? `\n\n## Your item\n\n${facts.map((f) => `- ${f}`).join('\n')}` : '';
  return `${w.brief.trim()}${item}\n\n${workerPreamble(w.pmName)}`;
}

/** The first prompt of a worker session: the task, then everything else. */
export function workerPrompt(w: WorkerPromptInput): string {
  return `${w.task}\n\n${workerInstructions(w)}`;
}
