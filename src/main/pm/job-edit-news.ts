// Telling a PM session that the user has changed its job (issue 2194).
//
// ONE MESSAGE, WHENEVER IT CAN HEAR IT. The job keeps what the PM session still
// goes by (`editedFrom`), on disk, until a message has really gone in. The
// message is the difference between that and the job as it is by then. So three
// changes made while it was closed are one message, a change that was taken back
// is none, and a relaunch in between loses nothing and says nothing twice.
//
// Another message that is about to go in takes this one with it: the one that
// picks a job up after a relaunch, or after Resume.
import {
  effectivePolicy,
  type Job,
  type JobPolicy,
  type JobSettings,
  type EditTold,
  type PmSettings,
} from '../../shared/pm';
import type { SessionStatus } from '../../shared/sessions';
import type { Logger } from '../log/logger';
import { settingsTold } from './job-edit';
import type { JobBook } from './job-ends';
import { pausedWords, saysNoCommand } from './job-record';
import { AFTER_WORDS, STILL_WAITING, choice, settingsBlock } from './prompts';

// ── the words ───────────────────────────────────────────────────────────────

const UNREADABLE = 'one that cannot be read any more';
const command = (c: string | undefined, none: string): string => (c === undefined ? none : c === '' ? UNREADABLE : c);

function merge(p: JobPolicy): string {
  switch (p.mergePolicy) {
    case 'start-command':
      return 'the start command decides';
    case 'merge-on-green':
      return 'merge once CI is green';
    case 'open-pr':
      return `open a pull request and wait for the user${p.mergeFellBack ? ' (no CI was found)' : ''}`;
    case 'leave-branch':
      return 'leave the work on its branch';
  }
}

function review(p: JobPolicy): string {
  if (p.qaByStartCommand) return "the start command's own workflow";
  const rounds = `at most ${p.qa.maxRounds} round${p.qa.maxRounds === 1 ? '' : 's'} of fixes`;
  return `${p.qa.mode === 'reviewer' ? 'a separate worker session' : 'the worker session itself'}, ${rounds}`;
}

/** Every setting as it works out for the job, by the name it is given. */
function facts(settings: PmSettings, s: JobSettings, noCi: Pick<Job, 'noCi'>): [string, string][] {
  const p = effectivePolicy(settings, { ...s, ...noCi });
  return [
    ['Start command', command(s.start?.command, 'none, so worker sessions follow the worker brief')],
    ['Branch and worktree of an item', s.start?.ownBranch ? 'made by the start command' : 'made by switchboard, from the "branch" you give'],
    ['Finish command', command(s.finish, 'none')],
    ['Wrap-up command', command(s.wrapUp, 'none')],
    ['Worker sessions at once', String(s.atOnce)],
    ['Merge', merge(p)],
    ['Who checks an item', review(p)],
    ['Worker default', choice(p.worker)],
    ['Light option', choice(p.light)],
    ['Permission mode of worker sessions', p.workerMode === 'same' ? 'the same as yours' : `${p.workerMode}, or yours if that is stricter`],
    ['When an item is Done', AFTER_WORDS[p.whenDone]],
    ['When an item is Failed or Cancelled', AFTER_WORDS[p.whenFailed]],
  ];
}

/** "Start command: was /a, now /b". Settings that moved meanwhile are on both sides, so they are no change of the user's. */
export function changedLines(settings: PmSettings, was: JobSettings, job: Job): string[] {
  const noCi = job.noCi ? { noCi: true as const } : {};
  const now = facts(settings, job, noCi);
  return facts(settings, was, noCi).flatMap(([name, before], i) => (before === now[i][1] ? [] : [`${name}: was ${before}. NOW: ${now[i][1]}.`]));
}

/** What the PM session is told, without the brackets around it; undefined when nothing it goes by is different. */
export function editWords(settings: PmSettings, was: JobSettings, job: Job): string | undefined {
  const changed = changedLines(settings, was, job);
  if (changed.length === 0) return undefined;
  const again = job.start?.command === was.start?.command ? [] : job.items.filter((i) => !i.ending && saysNoCommand(i));
  const held = pausedWords(job);
  return (
    `the user has changed the settings of this job. What changed:\n${changed.map((l) => `- ${l}`).join('\n')}\n\n` +
    'What you were told about these before no longer counts. A worker session that is running, or that was being started when this ' +
    'changed, keeps what it was started with: leave it alone, and do not send it this. The next one you start gets the change, also ' +
    'when it is the retry of an item that began under the old settings. What becomes of an item once it ends goes by the new ' +
    'settings from now on, for the items that are under way too.\n\n' +
    (again.length === 0
      ? ''
      : `Nobody works on ${again.map((i) => `"${i.id}"`).join(', ')}, because Claude did not have the start command. That has ` +
        'changed now, so start a worker session for each again.\n\n') +
    `All settings of the job as they are now:\n${settingsBlock(settings, job)}\n\n` +
    (held
      ? `Take this in, and start nothing yet: ${held}.`
      : job.items.length === 0
        ? `Take this in. ${STILL_WAITING}`
        : 'Take this in and go on with the job. There is nothing to answer.')
  );
}

// ── when it goes in ─────────────────────────────────────────────────────────

export interface JobEditNewsDeps {
  book: JobBook;
  /** change the job without telling the window: it shows nothing of this */
  note(pmCard: string, jobId: string, f: (job: Job) => Job | undefined): void;
  settings(): PmSettings;
  tell(cardId: string, text: string, onSent?: () => void, onLost?: () => void, wanted?: () => boolean): boolean;
  /** a message of another kind is about to go in, and takes this with it (`owed`) */
  waits(pmCard: string): boolean;
  log: Logger;
}

const READY: ReadonlySet<SessionStatus> = new Set<SessionStatus>(['idle', 'done', 'working']);

export class JobEditNews {
  /** the message that is on its way to each PM session; an older one that is still queued is dropped */
  private readonly telling = new Map<string, object>();
  private stopped = false;

  constructor(private readonly deps: JobEditNewsDeps) {}

  /** The user has just changed the job, and that is saved. */
  edited(pmCard: string): EditTold {
    // what is still queued says less than this does
    this.telling.delete(pmCard);
    return this.due(pmCard);
  }

  /** A PM session moved: tell it what it could not be told before. */
  moved(pmCard: string, to: SessionStatus): void {
    if (READY.has(to)) this.due(pmCard);
  }

  due(pmCard: string): EditTold {
    const job = this.deps.book.record(pmCard).job;
    if (this.stopped || !job?.editedFrom || job.state === 'finished') return 'nothing';
    if (this.telling.has(pmCard)) return 'later';
    const words = editWords(this.deps.settings(), job.editedFrom, job);
    if (words === undefined) {
      this.deps.note(pmCard, job.id, settingsTold);
      return 'nothing';
    }
    if (this.deps.waits(pmCard)) return 'later';
    const mine = {};
    this.telling.set(pmCard, mine);
    let sent = false;
    const over = (): void => {
      if (this.telling.get(pmCard) === mine) this.telling.delete(pmCard);
    };
    const told = this.deps.tell(
      pmCard,
      `[switchboard: ${words}]`,
      () => {
        sent = true;
        over();
        this.deps.note(pmCard, job.id, settingsTold);
        this.deps.log.info('pm: a PM session was told that its job was changed', { cardId: pmCard, jobId: job.id });
      },
      over,
      () => {
        const now = this.deps.book.record(pmCard).job;
        const wanted = this.telling.get(pmCard) === mine && now?.id === job.id && now.state !== 'finished';
        if (!wanted) over();
        return wanted;
      }
    );
    if (!told) over();
    return sent ? 'now' : 'later';
  }

  /** For a message that is going in anyway. `said`: it has gone in. */
  owed(pmCard: string): { words?: string; said(): void } | undefined {
    const job = this.deps.book.record(pmCard).job;
    if (!job?.editedFrom) return undefined;
    const mine = {};
    // one of our own that is still queued would say it a second time
    this.telling.set(pmCard, mine);
    const words = editWords(this.deps.settings(), job.editedFrom, job);
    return {
      ...(words === undefined ? {} : { words }),
      said: () => {
        // changed again since: that is still to be said
        if (this.telling.get(pmCard) !== mine) return;
        this.telling.delete(pmCard);
        this.deps.note(pmCard, job.id, settingsTold);
      },
    };
  }

  /** That message did not go in after all, or is over. */
  release(pmCard: string): void {
    this.telling.delete(pmCard);
  }

  forget(pmCard: string): void {
    this.telling.delete(pmCard);
  }

  stop(): void {
    this.stopped = true;
  }
}
