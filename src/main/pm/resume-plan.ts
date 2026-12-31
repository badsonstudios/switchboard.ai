// What a job looks like when its PM session comes back (issue 2148). PURE: the
// record and the facts go in, what to do comes out, and nothing is started,
// sent or saved here.
//
// THE RULE EVERYTHING FOLLOWS FROM: switchboard puts back what was running, and
// spends a turn only on one that was cut off or on news.
//
//  * A turn that was cut off is carried on: it was asked for already.
//  * A session that was quiet is opened and sent nothing. Opening costs a
//    process; a message costs a turn (issue 1864).
//  * The PM session is told only what it has not been told, or when its own turn
//    was cut off. With neither, its session is opened so that reports reach it.
//  * Nothing under way means nothing is started at all.
import type { ItemSession, ItemStart, Job, JobItem } from '../../shared/pm';
import type { WorkerOutcome } from '../../shared/started-sessions';

/** What the app knows of one worker session's card now. */
export interface SessionFacts {
  /** the card is there, and still this PM session's */
  open: boolean;
  /** it has a process */
  running: boolean;
  /** `working` in the record is about now, not about a turn that was cut off */
  seen: boolean;
  /** the folder it works in is there */
  folderThere: boolean;
  reported?: WorkerOutcome;
  /** ...and the PM session was never given that report */
  owed?: boolean;
  toldEnded?: boolean;
  toldIdle?: boolean;
  /** it went quiet while the PM session was away, and the word of that is still owed */
  idleOwed?: boolean;
  /** the plan's usage limit refused its turn, and it is sent on after the reset */
  limited?: boolean;
  /** the user restarted it or switched its AI, and it has not been at work since */
  restarted?: boolean;
  /** the user ended it, or restarted it, since the app opened: it is not put back */
  endedSince?: boolean;
  /** nothing but the user may set it going (`HeldWorkers`, issue 2344) */
  held?: boolean;
  /** ...and the PM session has been told so */
  toldHeld?: boolean;
}

/**
 * How a worker session of an open item was found.
 *
 *  * `running`: at work now.
 *  * `go-on`: its turn was cut off. Opened again and told to go on.
 *  * `limited`: the plan's usage limit refused its turn. It goes on after the reset.
 *  * `idle`: quiet, and has not reported. Opened again, and sent nothing.
 *  * `users`: the user was the last to write to it. Opened again so that it keeps
 *    its place and its folder, and sent nothing: what it does next is theirs.
 *  * `reported`.
 *  * `died`: its process had ended by itself, without a report.
 *  * `ended`: not running, and not one to open again: the user ended it.
 *  * `restarted`: not running at the moment, because the user restarted it or
 *    switched its AI. It may still go on by itself (issue 2223).
 *  * `closed`: its card is gone, and it never reported.
 *  * `user-closed`: the same, and it is known that the user did it (issue 2223).
 *  * `gone`: its folder is gone.
 *  * `not-back`: it was to be opened again, and could not be.
 *  * `fresh`: it was opened, and its conversation could not be: it knows nothing.
 *  * `held`: its AI is gone, or cannot be limited while its PM session is not in
 *    full-auto (issue 2344). Not opened again, and sent nothing.
 */
export type Found =
  | 'running'
  | 'go-on'
  | 'limited'
  | 'idle'
  | 'users'
  | 'reported'
  | 'died'
  | 'ended'
  | 'restarted'
  | 'closed'
  | 'user-closed'
  | 'gone'
  | 'not-back'
  | 'fresh'
  | 'held';

export interface SessionPlan {
  session: ItemSession;
  found: Found;
  reported?: WorkerOutcome;
  /** the PM session has not been told this */
  news: boolean;
  /** it has no process, and gets one */
  wake: boolean;
}

export interface ItemPlan {
  itemId: string;
  sessions: SessionPlan[];
  /** a start for it was under way, and nothing came of it */
  starting?: ItemStart;
}

export interface ResumePlan {
  /** open items with something in them; one that is only waiting its turn is not listed */
  items: ItemPlan[];
  /** open the PM session's own session, and the ones with `wake` */
  start: boolean;
  /** there is something the PM session has to be told */
  tell: boolean;
}

export interface ResumeInput {
  job: Job;
  /** the PM session was in the middle of a turn, and has not been at work since */
  pmCut: boolean;
  facts(cardId: string): SessionFacts;
  /** closed worker sessions the PM session was never told about, and whether any report is owed to it */
  kept: ReadonlySet<string>;
  owed: boolean;
  /** the first time since the app opened. Later, a session that is not running was ended by somebody */
  restore: boolean;
  /** the PM session's own session is open, or is to be: the quiet ones are opened beside it */
  open?: boolean;
  /** this start was under way when the app closed. One that is under way now is no news */
  startCut(s: ItemStart): boolean;
}

function find(s: ItemSession, f: SessionFacts, input: ResumeInput): Omit<SessionPlan, 'session'> {
  const is = (found: Found, news = false, wake = false): Omit<SessionPlan, 'session'> => ({ found, news, wake });
  if (!f.open) return s.tried && !s.closed ? is('reported') : is(s.closed ? 'user-closed' : 'closed', input.kept.has(s.cardId));
  if (f.reported) return { ...is('reported', f.owed === true), reported: f.reported };
  if (s.failed === 'died' && !f.running) return is('died', !f.toldEnded);
  if (!f.folderThere) return is('gone', !f.toldEnded);
  const users = s.youAt !== undefined;
  // one that is at work finishes its turn, and what comes after that is told by itself
  if (f.held && !f.running && !f.toldEnded && !f.endedSince) return is('held', !f.toldHeld);
  if (f.running) {
    if (users) return is('users');
    if (f.limited) return is('limited');
    // quiet for a while and owed a word, whatever the mark says: a refused turn, or a command left running
    if (f.idleOwed && (f.seen || !s.working)) return is('idle', true);
    // a quiet one is spoken of when it has been quiet for a while, as always
    return s.working ? is(f.seen ? 'running' : 'go-on') : is('idle');
  }
  if (!input.restore || f.endedSince) return is(f.restarted ? 'restarted' : 'ended', !f.toldEnded);
  // the PM session was told that it ended, and a quit says nothing: the user ended it
  if (f.toldEnded) return is('ended');
  if (users) return is('users', false, true);
  return s.working ? is('go-on', false, true) : is('idle', !f.toldIdle, true);
}

/** The sessions that have the item now: the last one to work on it, and the last to review it. */
function current(item: JobItem): ItemSession[] {
  return (['work', 'review'] as const).flatMap((p) => item.sessions.filter((s) => s.purpose === p).slice(-1));
}

export function planResume(input: ResumeInput): ResumePlan {
  const none: ResumePlan = { items: [], start: false, tell: false };
  if (input.job.state !== 'running') return none;
  const items = input.job.items
    .filter((i) => !i.ending)
    .map(
      (i): ItemPlan => ({
        itemId: i.id,
        sessions: current(i).map((session) => ({ session, ...find(session, input.facts(session.cardId), input) })),
        ...(i.starting && input.startCut(i.starting) ? { starting: i.starting } : {}),
      })
    )
    .filter((i) => i.sessions.length > 0 || i.starting);
  const all = items.flatMap((i) => i.sessions);
  const tell = input.pmCut || input.owed || items.some((i) => i.starting) || all.some((s) => s.news);
  return { items, start: input.open === true || tell || all.some((s) => s.found === 'go-on'), tell };
}
