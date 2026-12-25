// The words a PM session and its worker sessions are given (issue 2143).
//
// HOW THEY ARRIVE: as a submitted prompt, for a new session and for one that is
// already running alike. The alternative was the CLI's appended system prompt,
// and that is recorded with a conversation at its FIRST start: measured on
// 2.1.356 (`spike/findings/2145-slash-command-args.md`), a conversation that
// already exists ignores the flag when it is resumed. So "Make this a PM
// session" could never use it, and one route that works for both beats two
// that must be kept saying the same. A worker session with a START COMMAND is
// the exception: it is always new, and its first message is the command alone
// (`commandInstructions`).
//
// What a prompt costs is that a long conversation is compacted and the prompt
// with it; `read_job` hands the same text back for that day.
//
// THE USER'S WORDS COME FIRST in each of them: the first lines of a prompt are
// what a person sees in the folded message, and what switchboard quotes as the
// session's goal.
import {
  YOU_CLOSED_IT,
  effectivePolicy,
  ranInOwnTree,
  workerOf,
  type AfterEnding,
  type ItemLeft,
  type ItemSession,
  type Job,
  type JobItem,
  type JobPolicy,
  type ModelChoice,
  type PmSettings,
  type SessionLeft,
  type WorktreeLeft,
} from '../../shared/pm';
import { NO_RULES, type ProjectRules } from '../../shared/pm-rules';
import { SET_STAGE_TOOL, SET_STAGE_TOOL_FULL, type WorkerPurpose } from '../../shared/pm-tools';
import { commandPreamble, isWorkerOutcome, workerPreamble } from '../../shared/started-sessions';
import { pausedWords, retryOf } from './job-record';

export const choice = (c: ModelChoice): string =>
  c.model || c.effort
    ? [c.model ? `model ${c.model}` : 'the default model', c.effort ? `effort ${c.effort}` : 'the default effort'].join(', ')
    : "the user's default model and effort";

function mergeLine(p: JobPolicy): string {
  switch (p.mergePolicy) {
    case 'start-command':
      return (
        "Merge policy: the start command decides. Its own workflow makes the item's pull request and merges it, or leaves " +
        'that to the user. The PM session records both and never opens, merges or closes one itself.'
      );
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

function reviewLine(p: JobPolicy, forPm = false): string {
  if (p.qaByStartCommand) {
    return (
      "Review: the start command's own workflow checks the work. The PM session starts no reviewer, unless the user asked " +
      'for one in the job.'
    );
  }
  const rounds = `at most ${p.qa.maxRounds} fix-and-review round${p.qa.maxRounds === 1 ? '' : 's'}`;
  return p.qa.mode === 'reviewer'
    ? `Review: a separate, fresh worker session reviews each item (it counts toward the number at once); ${rounds}.` +
        (forPm
          ? ' When a review finds nothing, no worker session is left to say so: move the item to its next stage yourself, with update_item.'
          : '')
    : `Review: the worker session reviews its own work; ${rounds}.`;
}

/** What a start command changes for the PM session. Where the playbook says otherwise, this is what counts. */
function startLines(job: Job): string[] {
  if (!job.start) return ownTreeLines(job);
  const built = job.start.ownBranch ? named(job, (i) => i.sessions.some((s) => s.built)) : '';
  return [
    `Start command: ${job.start.command}. It replaces the worker brief. The first message of a worker session that does ` +
      "an item is this command and nothing else, with the item's id for {item}: switchboard sends it. What you write in " +
      '"prompt" goes along as a note, so keep it to what the ticket does not say; one line is enough.',
    job.start.ownBranch
      ? 'The start command makes its own branch and worktree. Leave out "folder" and "branch" when you start a worker ' +
        "session for an item: each one opens in the project's main folder, and moves to its own worktree from there. So " +
        'several may be in that folder at once; that is the one exception to "never put two worker sessions in one folder". ' +
        'If a report says it stayed in the main folder and only changed the branch there, run one at a time from then on. ' +
        'A retry starts the same way, whatever the playbook says about its folder: leave "folder" and "branch" out, and ' +
        'say in "prompt" which branch and worktree the first one made, so that it builds on them. Switchboard did not make ' +
        'these worktrees, so it removes none of them when an item ends. Neither do you: leave them for the user.'
      : 'The start command runs in the worktree switchboard makes for it, so give "branch" as usual.',
    ...(built
      ? [
          `The worktree of ${built} was made by switchboard, before the job had this command. What becomes of that one is what the ` +
            'settings for the end of an item say.',
        ]
      : []),
    ...ownTreeLines(job),
  ];
}

/** The open items this is so of, by their ids; '' when there are none. */
const named = (job: Job, which: (i: JobItem) => boolean): string =>
  job.items
    .filter((i) => !i.ending && which(i))
    .map((i) => `"${i.id}"`)
    .join(', ');

/**
 * Items that began with a command that made its own worktree, in a job that has
 * no such command any more (issue 2194): a new session with a branch of its own
 * would start from nothing, beside the work that is there. One whose first try
 * failed in a folder that is known gets its retry there and nowhere else, as long
 * as that is a worktree (`retryInPlace`), so for that one the folder is named.
 */
function ownTreeLines(job: Job): string[] {
  const ids = job.start?.ownBranch ? '' : named(job, (i) => ranInOwnTree(job, i));
  if (ids === '') return [];
  const back = job.items.flatMap((i) => {
    const retry = !i.ending && ranInOwnTree(job, i) ? retryOf(i) : undefined;
    // the PM session's own folder holds no retry
    return retry?.ok && retry.back && retry.back !== job.folder ? [{ id: i.id, folder: retry.back }] : [];
  });
  return [
    `Worker sessions of ${ids} ran with a start command that made its own worktree. What they did is in there, and switchboard ` +
      'does not know where that is: look in their report or their output, or at "git worktree list". Whoever you start next for ' +
      'one of these items, a retry or a reviewer, starts in that worktree: pass it as "folder", and no "branch". If there is ' +
      'none, start as usual. ' +
      back
        .map(
          (b) =>
            `A retry of "${b.id}" is the exception: as long as ${b.folder} is there, start_session takes it in that folder only, ` +
            'because its first worker session worked there. Pass that folder, and say in "prompt" which worktree the command made. '
        )
        .join('') +
      'Switchboard did not make the worktrees of that command, so it removes none of them when an item ends. Neither do you: ' +
      'leave them for the user.',
  ];
}

/** The project's commands at the end of an item and of the job (issue 2145). Switchboard runs them, not the PM session. */
function endLines(job: Job): string[] {
  return [
    ...(job.finish === undefined
      ? []
      : [
          `Finish command: ${job.finish || 'it cannot be read any more'}. Switchboard runs it by itself in an item's worker ` +
            'session once you have ended the item as done, before it closes anything. Do not run it, and do not ask a worker ' +
            'session to. If it does not get through, the item needs the user and nothing is closed: tell the user what it ' +
            'says, and clear needs_you once they have told you here that it is put right; before that it is refused. Switchboard then ' +
            'closes the sessions and does not run it again. ' +
            'An item that no worker session worked on has none run.',
        ]),
    ...(job.wrapUp === undefined
      ? []
      : [
          `Wrap-up command: ${job.wrapUp || 'it cannot be read any more'}. Switchboard sends it to THIS session once every item has ` +
            'ended. Do what it says when it comes, and do not run it before that. Switchboard asks you for the final report after it.',
        ]),
  ];
}

export const AFTER_WORDS: Record<AfterEnding, string> = {
  'close-remove': 'switchboard closes its worker sessions and removes its worktree, when switchboard made it for this job. The branch stays',
  'close-keep': 'switchboard closes its worker sessions and leaves the worktree',
  keep: 'its worker sessions and its worktree stay as they are',
};

/** The settings that apply to this job, one line each, as the PM session reads them. */
export function settingsBlock(settings: PmSettings, job: Job): string {
  const p = effectivePolicy(settings, job);
  return [
    `Stages (template "${job.template.name}"): ${job.template.stages.join(' > ')}`,
    `Worker sessions at once: ${job.atOnce}. Switchboard refuses a start over that.`,
    ...startLines(job),
    ...endLines(job),
    `Worker default: ${choice(p.worker)}. Switchboard fills it in when you leave "model" and "effort" out.`,
    `Light option, for routine items: ${choice(p.light)}. Pass it yourself.`,
    mergeLine(p),
    reviewLine(p, true),
    p.workerMode === 'same'
      ? 'Permission mode of worker sessions: the same as yours.'
      : `Permission mode of worker sessions: ${p.workerMode}, or yours if that is stricter.`,
    p.slowDown.on
      ? `Weekly limit: from ${p.slowDown.percent}% used, switchboard pauses the job by itself and refuses every start until the limit resets or the user resumes it.`
      : 'Weekly limit: no slow-down.',
    `When an item is Done: ${AFTER_WORDS[p.whenDone]}. When it is Failed or Cancelled: ${AFTER_WORDS[p.whenFailed]}. ` +
      'Switchboard does this by itself; do not close the sessions of an item before it has ended.',
  ]
    .map((l) => `- ${l}`)
    .join('\n');
}

/** A project's own text under the app's, or nothing. */
export function withProjectText(text: string, project: string, what: 'playbook' | 'worker brief'): string {
  return project.trim() === ''
    ? text.trim()
    : `${text.trim()}\n\n## What this project adds to the ${what}\n\nWhere it differs from the text above, this is what counts.\n\n${project.trim()}`;
}

// ── the record in words (`read_job`) ────────────────────────────────────────

/** Why a session of an ended item is still open. */
const SESSION_LEFT: Record<SessionLeft, string> = {
  working: 'it is working; it is closed once it has stopped',
  unreported: 'it is running and has not reported; it is closed once it has',
  waiting: 'it has a question or an approval waiting for the user',
  background: 'something it started is still running in the background',
  unsure: 'switchboard could not close it yet and tries again',
  pinned: 'the user pinned it, so it is theirs to close',
  yours: 'the user is in it, so it is theirs to close',
  draft: 'something is waiting in its message box and was not sent, so it is theirs to close',
};
/** Why a worktree the setting says to remove was kept. */
const WORKTREE_LEFT: Record<WorktreeLeft, string> = {
  dirty: 'it has uncommitted changes',
  unsaved: 'the user has a file of it open with changes that are not saved',
  'not-made': 'switchboard did not make it for this job, so it may be the user\'s own',
  'in-use': 'another session or another item may still need it',
  'not-offered': 'another session works in it, or its repository is not open as a project in switchboard',
  'no-branch': 'it is on no branch and has commits that are nowhere else',
  'no-session': 'its session was closed before the item ended',
  unreadable: 'git could not say what is in it',
  locked: 'it is locked in git, which somebody did on purpose',
  'links-out': 'it could not be removed, and a linked folder in it could not be put back: that link is now in a folder beside the worktree',
  'folder-left': 'git has dropped it, but the folder could not be deleted: what is left of it, and any links taken out of it into a folder beside it, are still on disk',
  refused: 'the removal was refused',
  'still-open': 'a program still held the folder',
  failed: 'the removal did not go through',
};

function leftWords(l: ItemLeft): string {
  return l.what === 'session'
    ? `STILL OPEN: "${l.name}", because ${SESSION_LEFT[l.why]}`
    : `WORKTREE KEPT${l.folder ? ` (${l.folder})` : ''}: ${WORKTREE_LEFT[l.why]}. Leave it for the user`;
}

/** The user was the last to message this worker session: what that means for the PM session. */
function userIn(s: ItemSession, state: string): string[] {
  // nobody is in a session that is gone, and the PM session must not wait for it
  if (state === 'closed' || state === 'ended') return [];
  return [
    // one that has reported may never report again, so "until it reports" would be for ever
    isWorkerOutcome(state)
      ? `the user messaged "${s.name}" last, and its report may not take that in, so it may be working on it: look before you send it anything`
      : `THE USER IS IN "${s.name}" and messaged it last: leave that session alone until it reports`,
  ];
}

/**
 * A job can be "wait for me": the text + PM starts with (issue 2193), alone or
 * with work added under it. Every text that says how to begin says which is
 * which in these words, the playbook too. It is said here as well because a
 * playbook the user has edited is theirs and does not get the new ones.
 */
const NAMES_WORK = 'If the job names any work, start on it, also when it still says to wait for the first instruction.';
const WAIT_FIRST =
  `${NAMES_WORK} If it names no work and says that the user will tell you, there is nothing to do yet: add no items, start no ` +
  'worker session, say in one line that you are ready and end your turn. What the user writes next is the job, and you start on that at once.';
/** The same, for a job that has begun and has no items. */
export const STILL_WAITING =
  `${NAMES_WORK} If it names no work, what the user has told you since is the job; if they have told you nothing yet, go on waiting.`;
/** A job with items, given again: whatever it says about waiting, that was before them. */
const WAIT_OVER = 'It is under way. If it says to wait for a first instruction, that is out of date: the items were made since.';

/** The record in words. `stateOf` is what a session is doing, in a word. */
export function describeJob(job: Job, stateOf: (cardId: string) => string): string {
  const doing = (s: ItemSession): string => (s.closed ? 'closed by the user' : stateOf(s.cardId));
  const line = (i: JobItem): string => {
    const w = workerOf(i);
    // written for the user, who is not the one that reads it here
    const why = i.ending?.reason === YOU_CLOSED_IT ? 'the user closed its worker session' : i.ending?.reason;
    const review = i.sessions.filter((s) => s.purpose === 'review').at(-1);
    const tries = i.sessions.filter((s) => s.failed).length;
    // the newest one there is something to say about: an older one may be closed
    const yours = i.ending ? [] : i.sessions.filter((s) => s.youAt).map((s) => userIn(s, stateOf(s.cardId))).filter((l) => l.length > 0);
    const bits = [
      i.ending ? `ended ${i.ending.kind}${why ? ` (${why})` : ''}` : `at ${i.stage}`,
      w ? `worker session "${w.name}" (${doing(w)})` : 'no worker session yet',
      ...(tries > 0 && !i.ending ? [`${tries} worker session${tries === 1 ? '' : 's'} could not finish it`] : []),
      ...(review ? [`reviewer "${review.name}" (${doing(review)})`] : []),
      ...(yours.at(-1) ?? []),
      ...(i.pr ? [`PR ${i.pr}`] : []),
      ...(i.needsYou ? [`NEEDS THE USER: ${i.needsYou.reason}`] : []),
      ...(i.after?.step === 'finish' ? ['the finish command is running, and nothing is closed before it is over'] : []),
      ...(i.after?.step === 'stuck' ? ['nothing is closed until you clear needs_you'] : []),
      // a session that was closed since is not open any more, whoever closed it
      ...(i.after?.left ?? []).filter((l) => l.what === 'worktree' || stateOf(l.cardId) !== 'closed').map(leftWords),
      ...(i.link ? [i.link] : []),
    ];
    return `- [${i.id}] ${i.title}: ${bits.join('; ')}`;
  };
  const open = job.items.filter((i) => !i.ending).length;
  const held = pausedWords(job);
  return (
    `The job, ${job.state}, started ${job.startedAt}:\n${job.text}\n\n` +
    (held ? `NOTE: ${held}.\n\n` : '') +
    (job.report === 'owed' ? 'Its final report is still to be written.\n\n' : '') +
    (job.items.length === 0
      ? job.state === 'finished'
        ? 'The user stopped it before it had any items.'
        : `It has no items yet. ${STILL_WAITING}`
      : `${job.items.length} items, ${open} still open:\n${job.items.map(line).join('\n')}`)
  );
}

/** The first prompt of a job, for the PM session. `playbook` has the project's own text in it already. */
export function pmBriefing(job: Job, settings: PmSettings, playbook: string): string {
  return (
    `${job.text}\n\n` +
    '[switchboard: the text above is a job, and this session is now a PM session: it runs the job by handing its ' +
    'items to worker sessions and keeping the job record. Follow the playbook below. Start now; nobody will ' +
    `approve a plan first. ${job.items.length === 0 ? WAIT_FIRST : WAIT_OVER} The switchboard tools for it are ` +
    'add_items, update_item, end_item, read_job and start_session.]\n\n' +
    `${playbook.trim()}\n\n## The settings for this job\n\n${settingsBlock(settings, job)}`
  );
}

/** The stages, and who says when the item moves to which. */
function stagesLine(job: Job, item: JobItem, purpose: WorkerPurpose, reviewer: boolean): string {
  const stages = job.template.stages;
  const tool = `the switchboard tool ${SET_STAGE_TOOL} (its full name is ${SET_STAGE_TOOL_FULL})`;
  const where = `Stages of this job: ${stages.join(' > ')}. The item is at "${item.stage}" now.`;
  // two sessions moving one item would write rounds that never happened
  return purpose === 'review'
    ? `${where} If one of them is the stage for checking the work, call ${tool} with that name as you start. ` +
        'Do not move the item after that. If you find nothing, the PM session moves it on; if you do, the session ' +
        'that fixes it moves it back.'
    : `${where} Call ${tool} with one of these names each time the work moves to another stage. Call it also when ` +
        'the item goes back to an earlier one, as when a review or a failed check sends you back to fix something: ' +
        'the board counts the rounds from that. ' +
        (reviewer
          ? 'A separate worker session reviews this item once you have reported: leave the stage for that review, and ' +
            'every stage after it, to that session and the PM session, also if you have opened the pull request already. '
          : '') +
        `Leave "${stages[stages.length - 1]}" to the PM session, which ends the item once its work has landed.`;
}

export interface WorkerPromptInput {
  pmName: string;
  /** what the PM session wrote */
  task: string;
  brief: string;
  /** the project's own rules, when it has any */
  rules?: ProjectRules;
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
 * A start command has words of its own: `commandInstructions`.
 */
export function workerInstructions(w: Omit<WorkerPromptInput, 'task'>): string {
  const facts: string[] = [];
  if (w.item && w.job) {
    const p = effectivePolicy(w.settings, w.job);
    facts.push(
      itemLine(w.item),
      w.purpose === 'review'
        ? 'You were started to REVIEW this item: read, check and report. Change nothing.'
        : 'You were started to do this item.',
      stagesLine(w.job, w.item, w.purpose, p.qa.mode === 'reviewer'),
      mergeLine(p),
      reviewLine(p)
    );
  }
  const item = facts.length > 0 ? `\n\n## Your item\n\n${facts.map((f) => `- ${f}`).join('\n')}` : '';
  return `${withProjectText(w.brief, (w.rules ?? NO_RULES).workerBrief, 'worker brief')}${item}\n\n${workerPreamble(w.pmName)}`;
}

/**
 * What a worker session with a START COMMAND is told (issue 2145). It cannot be
 * in the first message: the CLI hands everything after a command to the
 * command as its arguments. So this is added to the session's system prompt,
 * from a file, on every launch of it (`SpawnOptions.appendSystemPrompt`).
 *
 * The worker brief is NOT in it. The command's own workflow says how the item is
 * done, and two sets of instructions for that would contradict each other. What
 * the project adds to the brief is: whoever wrote it knows the command.
 */
export function commandInstructions(w: WorkerPromptInput & { command: string }): string {
  const parts = [
    '# This session works on one item of a larger job\n\n' +
      `Your first message is a command, \`${w.command}\`. Do what it says. Its own workflow decides how the item is done, ` +
      'and what happens to its branch, its pull request and the merge. Other worker sessions are working on other items ' +
      'beside you: leave their folders and branches alone.',
  ];
  if (w.item && w.job) {
    const p = effectivePolicy(w.settings, w.job);
    const reviewer = p.qa.mode === 'reviewer' && !p.qaByStartCommand;
    parts.push(`## Your item\n\n- ${itemLine(w.item)}\n- ${stagesLine(w.job, w.item, w.purpose, reviewer)}`);
  }
  const project = (w.rules ?? NO_RULES).workerBrief.trim();
  if (project !== '') parts.push(`## What this project tells every worker session\n\n${project}`);
  if (w.task.trim() !== '') parts.push(`## A note from the session that started you\n\n${w.task.trim()}`);
  parts.push(commandPreamble(w.pmName));
  return parts.join('\n\n');
}

function itemLine(item: JobItem): string {
  return `Item: ${item.id}, "${item.title}"${item.link ? ` (${item.link})` : ''}`;
}

/** The first prompt of a worker session: the task, then everything else. */
export function workerPrompt(w: WorkerPromptInput): string {
  return `${w.task}\n\n${workerInstructions(w)}`;
}
