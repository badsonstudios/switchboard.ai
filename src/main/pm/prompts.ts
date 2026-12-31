// The words a PM and its worker sessions are given (issue 2143; a standing PM
// since issue 2254).
//
// HOW THEY ARRIVE. A PM: in the CLI's appended system prompt (`pmStanding`),
// which it records with a conversation at its FIRST start. That survives a
// clear, and a conversation that exists already ignores it (measured on 2.1.356
// and 2.1.358: `spike/findings/2145-slash-command-args.md`,
// `spike/findings/2254-standing-pm.md`), so an old one hears it beside the
// user's next message instead (`pmCatchUp`). A worker session: as its first
// prompt. One with a START COMMAND is the exception: its first message is the
// command alone (`commandInstructions`).
//
// A long conversation is compacted, or cleared; `read_job` hands the board and
// the playbook back for that day.
//
// THE TASK COMES FIRST in a worker session's prompt: the first lines of a prompt are
// what a person sees in the folded message, and what switchboard quotes as the
// session's goal.
import {
  YOU_CLOSED_IT,
  effectivePolicy,
  lineOf,
  markOf,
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
import { CLAUDE_AI_ID } from '../../shared/ais';
import { NO_RULES, type ProjectRules } from '../../shared/pm-rules';
import { SET_STAGE_TOOL, SET_STAGE_TOOL_FULL, type WorkerPurpose } from '../../shared/pm-tools';
import { OLD_REPORT_TOOL, REPORT_TOOL, commandPreamble, isWorkerOutcome, workerPreamble } from '../../shared/started-sessions';
import type { ItemFrom } from '../../shared/pm-branch';
import { pausedWords, retryOf } from './job-record';
import { itemBranchLine } from './pm-branch';
import { byPullRequest } from './item-merge';

/** The AIs of worker sessions, for the words a PM reads (issue 2344). Without one, by their ids and as the record has them. */
export interface AiWords {
  /** the AI a session is on, by id */
  of(session: Pick<ItemSession, 'cardId' | 'ai'>): string;
  /** what an AI is called */
  name: (ai: string) => string;
}
const BY_ID: AiWords = { of: (s) => s.ai ?? CLAUDE_AI_ID, name: (ai) => ai };

export const choice = (c: ModelChoice, ais: Pick<AiWords, 'name'> = BY_ID): string => {
  const what =
    c.model || c.effort
      ? [c.model ? `model ${c.model}` : 'the default model', c.effort ? `effort ${c.effort}` : 'the default effort'].join(', ')
      : undefined;
  return c.ai ? `${ais.name(c.ai)}, ${what ?? 'its default model and effort'}` : (what ?? "the user's default model and effort");
};

/** The two choices for worker sessions. An AI is named only where one of them is not on Claude. */
function choiceLines(p: JobPolicy, ais: AiWords): string[] {
  const onlyClaude = !p.light.ai && !p.worker.ai;
  // the AI is among what the user is asked about a start, so the PM names it; the rest is filled in
  const ai = (c: ModelChoice): string => `"ai" set to "${ais.name(c.ai ?? CLAUDE_AI_ID)}"`;
  const use = p.worker.ai
    ? `Pass ${ai(p.worker)} at every start that is to use it. Switchboard fills in the rest when you leave "model" and "effort" out.`
    : 'Switchboard fills it in when you leave "model" and "effort" out.';
  return [
    `Worker default: ${choice(p.worker, ais)}. ${use}`,
    `Light option, for routine items: ${choice(p.light, ais)}. ${onlyClaude ? 'Pass it yourself.' : `Pass it yourself, with ${ai(p.light)}.`}`,
  ];
}

function mergeLine(p: JobPolicy): string {
  switch (p.mergePolicy) {
    case 'start-command':
      return (
        "Merge policy: the start command decides. Its own workflow makes the item's pull request and merges it, or leaves " +
        'that to the user. The PM records both and never opens, merges or closes one itself.'
      );
    case 'merge-on-green':
      return 'Merge policy: open a pull request, and the PM merges it once its CI checks are green.';
    case 'open-pr':
      return p.mergeFellBack
        ? 'Merge policy: open a pull request and wait for the user to merge it. (The setting is to merge on green ' +
            'CI, but this repository has no CI switchboard could find, so nothing is merged without the user.)'
        : 'Merge policy: open a pull request and wait for the user to merge it. The PM merges nothing.';
    case 'leave-branch':
      return 'Merge policy: leave the finished work on its branch. No pull request, and nothing is merged.';
  }
}

function reviewLine(p: JobPolicy, forPm = false): string {
  if (p.qaByStartCommand) {
    return (
      "Review: the start command's own workflow checks the work. The PM starts no reviewer, unless the user asked " +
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
            'session to. If it does not get through, the item is stuck and nothing is closed: tell the user what it ' +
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

/** The settings that apply to this job, one line each, as the PM session reads them. `noRemote`: its repository has none, so items are merged on this computer. */
export function settingsBlock(settings: PmSettings, job: Job, atOnce = job.atOnce, ais: AiWords = BY_ID, noRemote = false): string {
  const p = effectivePolicy(settings, job);
  return [
    `Stages (template "${job.template.name}"): ${job.template.stages.join(' > ')}`,
    `Worker sessions at once, for all jobs together: ${atOnce}. Switchboard refuses a start over that.`,
    ...startLines(job),
    ...endLines(job),
    ...choiceLines(p, ais),
    mergeLine(p),
    // said here and not only at a PM's first start: a conversation from before the tool reads this too (issue 2413)
    ...(noRemote || !byPullRequest(p)
      ? [
          'Merging an item on this computer, as in a repository without a remote: only with merge_item, never with "git merge". Git writes over ' +
            'files it ignores without a word; merge_item looks first.',
        ]
      : []),
    reviewLine(p, true),
    p.workerMode === 'same'
      ? 'Permission mode of worker sessions: the same as yours.'
      : `Permission mode of worker sessions: ${p.workerMode}, or yours if that is stricter.`,
    p.slowDown.on
      ? `Weekly limit: from ${p.slowDown.percent}% used, switchboard pauses the work by itself and refuses every start until the limit resets or the user resumes it. Each AI has a limit of its own. What pauses the work is that of the AI you run on, and those of your open worker sessions; for any other AI only the starts on that one are refused.`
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

/** The user's move, as the board calls it (issue 2341). */
function moveWords(item: JobItem): string[] {
  const mark = markOf(item);
  return mark ? [`${mark.tone === 'stuck' ? 'STUCK UNTIL THE USER ACTS' : 'WAITING FOR THE USER'}: ${mark.reason}`] : [];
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

/** A job with no items yet. One from before issue 2254 can be "wait for me", with or without work under it. */
export const STILL_WAITING =
  'If the job names any work, start on it, also when it still says to wait for the first instruction. If it names no work, what ' +
  'the user has told you since is the job; if they have told you nothing yet, go on waiting.';

/** The record in words. `stateOf` is what a session is doing, in a word. */
export function describeJob(job: Job, stateOf: (cardId: string) => string, ais: AiWords = BY_ID): string {
  // with every session on Claude there is nothing to say; in a mixed job each says which it is on
  const mixed = job.items.some((i) => i.sessions.some((s) => ais.of(s) !== CLAUDE_AI_ID));
  const doing = (s: ItemSession): string =>
    `${s.closed ? 'closed by the user' : stateOf(s.cardId)}${mixed ? `, on ${ais.name(ais.of(s))}` : ''}`;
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
      ...(i.from?.own && !i.ending ? [`belongs on the branch "${i.from.own}"`] : []),
      ...moveWords(i),
      ...(i.after?.step === 'finish' ? ['the finish command is running, and nothing is closed before it is over'] : []),
      ...(i.after?.step === 'stuck' ? ['nothing is closed until you clear needs_you'] : []),
      // a session that was closed since is not open any more, whoever closed it
      ...(i.after?.left ?? []).filter((l) => l.what === 'worktree' || stateOf(l.cardId) !== 'closed').map(leftWords),
      ...(i.link ? [i.link] : []),
    ];
    return `- [${i.id}] ${i.title}: ${bits.join('; ')}`;
  };
  const open = job.items.filter((i) => !i.ending).length;
  const held = pausedWords(job, ais?.name);
  return (
    `${job.no === undefined ? 'The job' : `Job ${job.no}`}, ${job.state}, started ${job.startedAt}:\n${job.text}\n\n` +
    (job.instruction ? `One-off instruction, for this job only: ${job.instruction}\n\n` : '') +
    (held ? `NOTE: ${held}.\n\n` : '') +
    (job.report === 'owed' ? 'Its final report is still to be written.\n\n' : '') +
    (job.items.length === 0
      ? job.state === 'finished'
        ? 'The user stopped it before it had any items.'
        : `It has no items yet. ${STILL_WAITING}`
      : `${job.items.length} items, ${open} still open:\n${job.items.map(line).join('\n')}`)
  );
}

/**
 * What a PM is told in its system prompt, from its first start on
 * (issue 2254). Not in a message: nobody hands it a job, the user just types to
 * it, and this survives a clear, which a message does not. The CLI records it with
 * a conversation at that conversation's first start, so one from before this
 * hears it another way (`pmCatchUp`).
 *
 * THE PLAYBOOK IS THE USER'S TO EDIT and this is not, so what the board depends
 * on is said here too: a message with new work opens a job, and a conversation
 * that knows nothing reads the board first.
 */
export function pmStanding(project: string, playbook: string, branch?: string, on?: PmOn): string {
  return shortNames(
    `# You are a PM of the project "${project}"\n\n` +
    'This is a switchboard session with a standing role: a PM of this project, with a board of its own. The user types to you directly, and ' +
    'nobody hands you a form.\n\n' +
    `${PM_ROLE}\n` +
    (branch ? `\n## The branch you work on\n\n${branch}\nThis is how it was when this conversation began; read_job says how it is now.\n` : '') +
    (on ? `\n${pmOnLines(on)}\n` : '') +
    `\n${playbook.trim()}`,
    on
  );
}

/** The AI a PM runs on, when that is not Claude (issue 2345). */
export interface PmOn {
  ai: WorkerAi;
  /** the computer runs Windows */
  windows: boolean;
}

/** The long names of our tools are Claude's own. */
const shortNames = (text: string, on: unknown): string =>
  on ? text.replace('Their full names begin with mcp__switchboard__.', 'You may see them under a longer name.').replaceAll('mcp__switchboard__', '') : text;

/** What holds for a PM on another AI than Claude: what was measured, as in `otherAiLines`. */
function pmOnLines({ ai, windows }: PmOn): string {
  return [
    `## While you run on ${ai.name}`,
    '',
    ...rulesFileLines(ai).map((l) => `- ${l}`),
    ...(windows ? [`- ${WINDOWS_FIRST}`] : []),
    ai.mayAsk
      ? `- Switchboard does not know what ${ai.name} asks the user before it does it. Any switchboard tool can be a question, also ` +
        'one that only keeps the board. Ask in the normal way, by trying it.'
      : '- The switchboard tools that keep the board need no approval. The others are a question to the user, start_session, ' +
        'merge_item, end_item and get_session_diff among them, and so are commands that change something or need the network, ' +
        'unless this session is in full-auto. Ask in the normal way, by trying it.',
    '- A no can end your turn. When it does, switchboard writes to you what was refused: go on with the rest of your work without ' +
      'it, and say in your answer to the user what is left undone. Do not try to get the same thing done another way.',
  ].join('\n');
}

/**
 * The same, as context beside the user's next message, for a conversation that
 * began before `pmStanding` was in its system prompt: the CLI goes on with the
 * one it recorded, whatever a later start passes.
 */
export function pmCatchUp(project: string, again = false): string {
  return (
    `[switchboard: this session is a PM of the project "${project}", with a board of its own. ` +
    (again
      ? 'It was one before, then the user made it a plain session, and now it is a PM once more. '
      : 'That is new since this conversation began. ') +
    'There is no job form: the user types to you, and you have the work done by worker sessions.\n' +
    `${PM_ROLE}\n` +
    '- Your instructions, the playbook, have changed too. Before you act on new work, read them once with read_job and ' +
    'playbook set to true.]'
  );
}

/**
 * Beside the next message of a PM the user moved back to an AI it was on before
 * (issue 2345): its conversation goes on where it left off then, and knows nothing
 * of what happened since. `meanwhile`: the AI it was on in between.
 */
export function pmBack(meanwhile: string): string {
  return (
    `[switchboard: the user has moved this PM back to you. In between it ran on ${meanwhile}, in a conversation you cannot see. The board ` +
    'went on: jobs, items and worker sessions may have come, changed or ended since you last looked. What you remember of them is ' +
    'old. Call read_job with playbook set to true before you do or answer anything else, and carry on from what it says.]'
  );
}

/** The other way round: the user made a PM a plain session, and its conversation still says that it is one. */
export const PLAIN_NOW =
  '[switchboard: the user has made this a plain session. It is not a PM any more, whatever you were told before: the board is ' +
  'put away, and start_session and the tools for the board are refused. When the user asks for something, do it here yourself.]';

const PM_ROLE =
  '- A message that brings work that is not on the board yet starts a job: call the switchboard tool start_job with the ' +
  "user's own words, add its items with add_items, and start on them. Do that also while other jobs are running; several " +
  'can be open at once.\n' +
  '- A message that only steers work that is on the board already, or asks something, starts no job.\n' +
  '- The board remembers for you. When this conversation does not show you what is on it, because it is new or was cleared, ' +
  'shortened or resumed, call read_job before you do or answer anything else, and carry on from there.\n' +
  '- The switchboard tools for this are start_job, update_job, add_items, update_item, merge_item, end_item, read_job and start_session. ' +
  'Their full names begin with mcp__switchboard__.\n' +
  '- Worker sessions run on Claude Code, unless the user wants another AI for them. They do when they asked for it, for an item, a ' +
  'review or the whole job, and when the settings of the job name one as the worker default or the light option: that is their ' +
  'choice too. Then pass that AI as "ai" to start_session. Never pick one yourself, and when the one they want cannot be used, ' +
  'tell them instead of using another.\n' +
  '- The project can have other PMs, each with a board of its own. Leave their work to them and send them no messages; when ' +
  'start_session says that one of them is at work on an item, go by what it says.';

/** What a job is called in a sentence: its number, and how it begins. One from before there were numbers is "the job". */
export function jobName(job: Pick<Job, 'no' | 'text'>): string {
  if (job.no === undefined) return 'the job';
  const first = lineOf(job.text, 200);
  return `job ${job.no} ("${first.length > 60 ? `${first.slice(0, 57).trimEnd()}...` : first}")`;
}

export interface BoardWords {
  jobs: readonly Job[];
  settings: PmSettings;
  atOnce: number;
  stateOf: (cardId: string) => string;
  ais?: AiWords;
  noRemote?: boolean;
  playbook?: string;
}

/** The whole board in words, for `read_job`: every job on it, and the settings of each, once where they are the same. */
export function describeBoard(b: BoardWords): string {
  const open = b.jobs.filter((j) => j.state !== 'finished').length;
  const blocks = new Map<string, Job[]>();
  for (const j of b.jobs) {
    const block = settingsBlock(b.settings, j, b.atOnce, b.ais, b.noRemote);
    blocks.set(block, [...(blocks.get(block) ?? []), j]);
  }
  const whose = (jobs: readonly Job[]): string =>
    b.jobs.length === 1 ? 'this job' : jobs.length === b.jobs.length ? 'every job' : jobs.map((j) => `job ${j.no}`).join(', ');
  return [
    ...(b.jobs.length > 1 ? [`${open} of the ${b.jobs.length} jobs on the board are open. They share one plan and one number of worker sessions.`] : []),
    ...b.jobs.map((j) => describeJob(j, b.stateOf, b.ais)),
    ...[...blocks].map(([block, jobs]) => `Settings for ${whose(jobs)}:\n${block}`),
    ...(b.playbook ? [b.playbook] : []),
  ].join('\n\n');
}

/** A board with nothing on it, for a PM that reads it back. */
export const EMPTY_BOARD =
  'The board is empty: no job is open. New work from the user starts one, with start_job. If the user has asked for nothing, do nothing.';

/** The job that left the board last, beside `EMPTY_BOARD`: the user may ask about it, and the conversation may have been cleared. */
export function lastFinished(job: Job, stateOf: (cardId: string) => string, ais?: AiWords): string {
  return `The last job that finished, in case the user asks about it. It is over: more work is a new job.\n${describeJob(job, stateOf, ais)}`;
}

/** What `start_job` answers. `beside`: the jobs that were open already. */
export function jobOnBoard(job: Job, beside: readonly Job[], settings: PmSettings, atOnce: number, ais?: AiWords, noRemote = false): string {
  const held = pausedWords(job, ais?.name);
  return (
    `This is job ${job.no} on the board now.${job.instruction ? ` Its one-off instruction: ${job.instruction}` : ''}\n` +
    (beside.length > 0
      ? `Open beside it: ${beside.map(jobName).join(', ')}. Fit the new items in with what is running and waiting there.\n`
      : '') +
    `Add its items now with add_items (job ${job.no}). ` +
    (held ? `Start none of them yet: ${held}.` : 'Then start on them.') +
    `\n\nThe settings for this job:\n${settingsBlock(settings, job, atOnce, ais, noRemote)}`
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
        'Do not move the item after that. If you find nothing, the PM moves it on; if you do, the session ' +
        'that fixes it moves it back.'
    : `${where} Call ${tool} with one of these names each time the work moves to another stage. Call it also when ` +
        'the item goes back to an earlier one, as when a review or a failed check sends you back to fix something: ' +
        'the board counts the rounds from that. ' +
        (reviewer
          ? 'A separate worker session reviews this item once you have reported: leave the stage for that review, and ' +
            'every stage after it, to that session and the PM, also if you have opened the pull request already. '
          : '') +
        `Leave "${stages[stages.length - 1]}" to the PM, which ends the item once its work has landed.`;
}

/** An AI that is not Claude, as far as a worker session's words go (issue 2430). */
export interface WorkerAi {
  name: string;
  /** the instruction files it reads by itself in a project's folder; absent = not known */
  reads?: readonly string[];
  /** the app cannot limit what it does, so it may ask before it uses a switchboard tool too */
  mayAsk?: true;
}

/** The file with a project's rules for Claude: what a worker on another AI has to be sent to. */
const PROJECT_RULES_FILE = 'CLAUDE.md';

/**
 * What is not the same for a worker session on another AI (issue 2430; measured in
 * `spike/findings/2343-other-ais.md`). It says which AI it speaks of, because the
 * card keeps these words and the user can move it to another one.
 */
function rulesFileLines(ai: WorkerAi): string[] {
  if (ai.reads?.includes(PROJECT_RULES_FILE)) return [];
  return [
    `This project may keep its rules in ${PROJECT_RULES_FILE}, which ${ai.name} does not read by itself. Before anything else, ` +
      `look for ${PROJECT_RULES_FILE} and .claude/${PROJECT_RULES_FILE} in the project's folder, and read what is there and ` +
      'the files it names as rules. They hold for you too. What they say about tools or commands that only Claude has does not.',
  ];
}

const WINDOWS_FIRST =
  'On Windows the first command of a session can hang for some minutes without any output, while its safety is set up. ' +
  'That is normal: wait for it, and do not start it again or go around it.';

function otherAiLines(ai: WorkerAi, windows: boolean): string[] {
  return [
    `The switchboard tools you have for this are ${REPORT_TOOL}, ${SET_STAGE_TOOL}, set_session_note and set_waiting_note. ` +
      `${ai.name} may show them under a longer name; ${ai.mayAsk ? 'the user may be asked before one is used' : 'they need no approval'}.`,
    ...rulesFileLines(ai),
    ...(windows ? [WINDOWS_FIRST] : []),
    'Unless this session is in full-auto, a commit, a push and everything that needs the network is a question to the user; ' +
      'in plan and ask mode so is a change to a file. Ask in the normal way, by trying it.',
    'A no can end your turn. When it does, switchboard writes to you what was refused: go on without it then, or report. ' +
      'Do not try to get the same thing done another way.',
  ];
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
  /** where its work starts from and goes back to (issue 2355) */
  from?: ItemFrom;
  /** ...and git has no such branch any more */
  gone?: true;
  /** there is no remote, so no pull request either */
  noRemote?: true;
  purpose: WorkerPurpose;
  /** the AI it runs on, when that is not Claude (issue 2430) */
  ai?: WorkerAi;
  /** these words go in with the conversation and not in its first message, so there is no task above them */
  apart?: true;
  /** the computer runs Windows; only another AI is told what that means for it */
  windows?: boolean;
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
      stagesLine(w.job, w.item, w.purpose, p.qa.mode === 'reviewer' && !p.qaByStartCommand),
      ...branchLines(w, p),
      mergeLine(p),
      reviewLine(p)
    );
  }
  const item = facts.length > 0 ? `\n\n## Your item\n\n${facts.map((f) => `- ${f}`).join('\n')}` : '';
  // a brief the user made their own may have the tool's earlier name (issue 2258)
  const brief = withProjectText(w.brief, (w.rules ?? NO_RULES).workerBrief, 'worker brief').replaceAll(OLD_REPORT_TOOL, REPORT_TOOL);
  const preamble = workerPreamble(w.pmName, ...(w.ai || w.apart ? ['to do the task in its first message'] : []));
  if (!w.ai) return `${brief}${item}\n\n${preamble}`;
  const own = `\n\n## While you run on ${w.ai.name}\n\n${otherAiLines(w.ai, w.windows === true).map((l) => `- ${l}`).join('\n')}`;
  // the long names are Claude's
  return `${brief}${item}${own}\n\n${preamble}`
    .replaceAll(` (its full name is ${SET_STAGE_TOOL_FULL})`, '')
    .replaceAll('mcp__switchboard__', '');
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
    `${COMMAND_WORDS}${w.command}\`. Do what it says. Its own workflow decides how the item is done, ` +
      'and what happens to its branch, its pull request and the merge. Other worker sessions are working on other items ' +
      'beside you: leave their folders and branches alone.',
  ];
  if (w.item && w.job) {
    const p = effectivePolicy(w.settings, w.job);
    const reviewer = p.qa.mode === 'reviewer' && !p.qaByStartCommand;
    const facts = [itemLine(w.item), stagesLine(w.job, w.item, w.purpose, reviewer), ...branchLines(w, p, true)];
    parts.push(`## Your item\n\n${facts.map((f) => `- ${f}`).join('\n')}`);
  }
  const project = (w.rules ?? NO_RULES).workerBrief.trim();
  if (project !== '') parts.push(`## What this project tells every worker session\n\n${project}`);
  if (w.task.trim() !== '') parts.push(`## A note from the session that started you\n\n${w.task.trim()}`);
  parts.push(commandPreamble(w.pmName));
  return parts.join('\n\n');
}

/** How the words of a session with a start command begin: that is how they are known on a card. */
const COMMAND_WORDS = '# This session works on one item of a larger job\n\nYour first message is a command, `';
/** ...and what is under this is for the AI the user moved it to, and goes when they move it on. */
const MOVED_TO = '\n\n## The user moved this session to ';

/**
 * The words of a session with a start command, once the user has moved it to this
 * AI, or back to Claude (`ai` absent) (issue 2344). They stay the command's: its
 * workflow decides how the item is done, and the worker brief would contradict it.
 * Undefined when `had` is not a command's.
 */
export function movedCommandWords(had: string | undefined, ai?: WorkerAi, windows = false): string | undefined {
  if (!had?.startsWith(COMMAND_WORDS)) return undefined;
  const cut = had.lastIndexOf(MOVED_TO);
  const own = cut < 0 ? had : had.slice(0, cut);
  if (!ai) return own;
  const lines = [
    'That command, and every other one that begins with a slash, only works on Claude Code. What it began is in the conversation ' +
      'you were given. Go on with the item from there, in the way the command had begun, and run no command.',
    ...otherAiLines(ai, windows),
  ];
  return `${own}${MOVED_TO}${ai.name}\n\n${lines.map((l) => `- ${l}`).join('\n')}`;
}

function branchLines(w: Pick<WorkerPromptInput, 'from' | 'purpose' | 'gone' | 'noRemote'>, p: JobPolicy, command = false): string[] {
  // how a start command finishes an item is its own; it is still told where the item belongs
  const line = itemBranchLine(w.from, {
    purpose: w.purpose,
    prs: p.mergePolicy !== 'leave-branch' && !w.noRemote,
    command,
    gone: w.gone === true,
  });
  return line ? [line] : [];
}

function itemLine(item: JobItem): string {
  return `Item: ${item.id}, "${item.title}"${item.link ? ` (${item.link})` : ''}`;
}

/** The first prompt of a worker session: the task, then everything else. */
export function workerPrompt(w: WorkerPromptInput): string {
  return `${w.task}\n\n${workerInstructions(w)}`;
}
