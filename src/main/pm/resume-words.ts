// What sessions are told after a relaunch (issue 2148). A worker session whose
// turn was cut off is told to go on; the PM session gets ONE message with
// everything switchboard could find out.
import type { Job } from '../../shared/pm';
import type { FolderLook } from './folder-look';
import { STILL_WAITING } from './prompts';
import type { SessionPlan } from './resume-plan';

/** To a worker session whose turn was cut off. */
export const GO_ON_AFTER_RESTART =
  '[switchboard: the app was closed while you were working, and is open again. This is the same session, with the same task and ' +
  'the same folder. Nothing you did is lost, but whatever was running when it closed has stopped: a command, a subagent, ' +
  'something in the background, or a question to the user that nobody has answered. First look at where things stand (git ' +
  'status, the last commits, the files you were changing). Keep what is good. Before you repeat something that cannot be taken ' +
  'back, such as a merge, a push or a comment, check whether it already went through. If you were waiting for an answer, ask ' +
  'again. Then finish the task and report the way you were told to.]';

/** To a session whose last turn the plan's usage limit refused or cut short, once that has reset. */
export const GO_ON_AFTER_LIMIT =
  "[switchboard: the plan's usage limit ended your last turn, and it has reset since. Go on where you were, with the same task and " +
  'the same folder. First look at where things stand (git status, the last commits, the files you were changing), and keep what ' +
  'is good. Before you repeat something that cannot be taken back, such as a merge, a push or a comment, check whether it ' +
  'already went through. Then finish the task and report the way you were told to.]';

export interface ItemNow {
  id: string;
  title: string;
  stage: string;
  sessions: SessionNow[];
  /** a start that was cut off */
  starting?: { name: string; folder?: string; branch?: string; folderThere: boolean };
}

export interface SessionNow extends Pick<SessionPlan, 'found' | 'reported'> {
  name: string;
  review: boolean;
  folder?: string;
  /** undefined = there was no folder of its own to look at */
  look?: FolderLook;
  /** why it is held (`heldWords`) */
  held?: string;
}

export interface PickUp {
  /** what happened, as one or two sentences */
  head: string;
  /** the open jobs, as one (`boardJob`) */
  job: Job;
  items: readonly ItemNow[];
  /** reports it was never given, each in its own frame */
  reports: readonly string[];
  moreReports: number;
  /** items that are Done and whose finish command did not get through, or was cut off: they wait for the user */
  stuck: readonly { id: string; title: string; reason: string }[];
  /** what the user changed on the job since it last heard (`editWords`) */
  edited?: string;
  /** other sessions it started, on no item that is open: not running, and never reported */
  strays: readonly string[];
  /** worker sessions the user closed before they had reported (issue 2223); `item`: the one that was cancelled with it */
  closed?: readonly { name: string; item?: string }[];
  /** its own conversation is gone too: the board in words, for one that knows nothing of it */
  briefing?: string;
}

const OUTCOME = { done: 'DONE', failed: 'FAILED', blocked: 'BLOCKED' } as const;

function sessionWords(s: SessionNow): string {
  const who = `${s.review ? 'reviewer' : 'worker session'} "${s.name}"`;
  switch (s.found) {
    case 'running':
      return `${who} is working`;
    case 'go-on':
      return `${who} was cut off in the middle of a turn, and switchboard has told it to go on. Send it nothing, and wait for its report`;
    case 'limited':
      return `${who} was refused its turn by the plan's usage limit, and goes on after the reset. Send it nothing`;
    case 'idle':
      return `${who} is open and quiet, and has not reported. Read its output, then send it what it needs`;
    case 'users':
      return `${who} is the user's now: they messaged it last. Leave it alone until it reports`;
    case 'reported':
      return s.reported ? `${who} has reported ${OUTCOME[s.reported]}` : `${who} has reported, and is closed`;
    case 'died':
      return `${who} ended by itself without a report. REPLACE IT`;
    case 'ended':
      return `${who} is not running and never reported: the user ended it, or it could not go on. Replace it if the item still needs one`;
    case 'closed':
      return `${who} was closed without a report. Replace it if the item still needs one`;
    case 'restarted':
      return `${who} was restarted by the user, or switched to another AI, and is not running yet. It may still carry on and report. Start nothing in its place`;
    case 'user-closed':
      return `the user closed ${who} before it had reported. Do not start another one in its place unless the user asks`;
    case 'gone':
      return `${who} cannot go on, because its folder is gone. The item is marked as stuck. Start nothing for it, and go on with the others`;
    case 'not-back':
      return `${who} could not be opened again. REPLACE IT`;
    case 'fresh':
      return `${who} is open, but its conversation could not be opened again, so it knows nothing of its task. Send it the whole task again, and tell it to look at what is already in its folder and keep what is good`;
    case 'held':
      return `${who} ${s.held ?? 'cannot go on where it is'}. It was not started again, and gets no message. Tell the user, who can move it to another AI with its AI chip. Start nothing in its place unless they ask`;
  }
}

function lookWords(folder: string | undefined, look: FolderLook | undefined): string[] {
  if (!folder || !look) return [];
  const bits = [`folder ${folder}`];
  if (look.uncommitted === undefined) return [`${bits[0]} (git could not read it)`];
  if (look.branch) bits.push(`branch ${look.branch}`);
  bits.push(look.uncommitted === 0 ? 'nothing uncommitted' : `${look.uncommitted} file${look.uncommitted === 1 ? '' : 's'} not committed`);
  if (look.ahead !== undefined && look.base) bits.push(`${look.ahead} commit${look.ahead === 1 ? '' : 's'} not on ${look.base}`);
  if (look.pr === null) bits.push('no pull request');
  else if (look.pr) bits.push(`pull request ${look.pr.url} (${look.pr.state.toLowerCase()}${look.pr.draft && look.pr.state === 'OPEN' ? ', draft' : ''})`);
  else if (look.branch) bits.push('whether it has a pull request is not known');
  return [bits.join(', ')];
}

function itemWords(i: ItemNow): string {
  const bits: string[] = [`at ${i.stage}`];
  const seen = new Set<string>();
  for (const s of i.sessions) {
    bits.push(sessionWords(s));
    if (s.folder && seen.has(s.folder)) continue;
    if (s.folder) seen.add(s.folder);
    bits.push(...lookWords(s.folder, s.look));
  }
  if (i.starting) {
    const where = i.starting.folder && i.starting.folderThere ? ` Its folder is there (${i.starting.folder}): start it there` : ' Start it again';
    bits.push(
      `the start of "${i.starting.name}" was cut off${i.starting.branch ? `, while its worktree for ${i.starting.branch} was being made` : ''}, ` +
        `so nobody works on it.${where}, if the item still needs it`
    );
  }
  return `- [${i.id}] ${i.title}: ${bits.join('; ')}.`;
}

const WHAT_TO_DO =
  '1. Bring the record in line with these facts. Move an item to another stage only when a report or something above shows that ' +
  'it is there; when nothing does, leave the stage as it is.\n' +
  '2. Replace a worker session only where it says so above. Start the new one in the SAME folder (pass it as "folder", and no ' +
  '"branch"), and tell it that an earlier session was cut off there: it looks at what is there, checks it, keeps what is good ' +
  'and finishes the rest. When the start command makes its own worktree, leave both out and say in "prompt" where the first ' +
  'one worked.\n' +
  '3. Before you merge, comment or do anything else that cannot be taken back, check whether it already went through before the ' +
  'app closed.\n' +
  '4. Then go on with the work: start what is waiting, up to the number at once. read_job has the whole board, and with ' +
  '"playbook": true the playbook too.';

export function pickUpText(p: PickUp): string {
  const parts: string[] = [];
  if (p.briefing) parts.push(p.briefing);
  const noItems = p.job.items.length === 0;
  const lost = p.briefing
    ? ' The conversation you ran this in could not be opened again, so everything on the board is above. ' +
      (noItems
        ? 'Anything else the user told you in it is gone. Say so, and if the board above names no work, ask them for it again.'
        : 'Do not start over: go on from there.')
    : '';
  const reports =
    p.reports.length === 0
      ? ''
      : ` ${p.reports.length === 1 ? 'A report you were never given is' : `${p.reports.length} reports you were never given are`} at the end.` +
        (p.moreReports > 0 ? ` ${p.moreReports} more will follow.` : '');
  const items =
    p.items.length === 0
      ? 'No item had anybody working on it.' +
        // a turn cut off before the user had said what to do (issue 2193)
        (noItems ? ` There are no items on the board yet.${p.briefing ? '' : ` ${STILL_WAITING}`}` : '')
      : `The items that were under way:\n${p.items.map(itemWords).join('\n')}`;
  const strays =
    p.strays.length === 0
      ? ''
      : `\n\nOther sessions you started that are not running and never reported: ${p.strays.map((n) => `"${n}"`).join(', ')}. No report is coming from them.`;
  const closed = !p.closed?.length
    ? ''
    : '\n\nWorker sessions the user closed before they had reported: ' +
      `${p.closed.map((c) => `"${c.name}"${c.item === undefined ? '' : ` (item [${c.item}], which has ended as cancelled)`}`).join(', ')}. ` +
      'Do not start that work again unless the user asks, and leave its branch and its worktree as they are.';
  const stuck =
    p.stuck.length === 0
      ? ''
      : '\n\nItems that are done and wait for the user, because the finish command is not known to have got through:\n' +
        p.stuck.map((i) => `- [${i.id}] ${i.title}: ${i.reason}`).join('\n') +
        '\nTell the user. Do not run that command, and start nothing for them. Once the user says one is put right, clear needs_you on ' +
        'it with update_item.';
  const edited = p.edited === undefined ? '' : `\n\nAlso: ${p.edited}`;
  parts.push(`[switchboard: ${p.head}${lost}${reports}\n\n${items}${stuck}${strays}${closed}${edited}\n\n` +
    // the one thing that was lost with the conversation is the user's to say again
    `What to do now, ${p.briefing && noItems ? 'asking the user nothing else' : 'without asking the user'}:\n${WHAT_TO_DO}]`, ...p.reports);
  return parts.join('\n\n');
}

/** Reports for a PM session whose job is paused: it takes them in, and starts nothing. */
export function pausedReportsText(reports: readonly string[]): string {
  return [
    `[switchboard: ${reports.length === 1 ? 'a worker session' : `${reports.length} worker sessions`} reported while you were not running. ` +
      'The work is still held up, so take this in, bring the board in line with it, and start nothing.]',
    ...reports,
  ].join('\n\n');
}
