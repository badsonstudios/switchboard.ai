// The branch a PM works on, as the PM hears of it (issue 2355).
//
// A PM in a worktree starts its worker sessions from the branch it is on. That
// branch can be switched, renamed or deleted under it, and what it was told at its
// start is then wrong. So the branch it was last told of is kept with its record,
// and compared with the one it is on: the PM hears of a change beside the next
// message it gets, whoever that is from, and before that no new worktree is
// made for it (`StartedSessions.place`).
//
// Nothing here asks a git process: `checkout` reads the folder's own files.
import type { ItemFrom, Checkout, PmPlace } from '../../shared/pm-branch';
import { ownBranchOf, pmPlaceOf } from '../../shared/pm-branch';
import type { PmRecord } from '../../shared/pm';
import type { WorkerPurpose } from '../../shared/pm-tools';
import type { ProjectRecord } from '../../shared/projects';
import type { QueryResult } from '../sessions/queries';

export interface PmBranchDeps {
  folder(cardId: string): string | undefined;
  project(cardId: string): Pick<ProjectRecord, 'primaryPath'> | undefined;
  /** the git checkout a folder is in, now; undefined = none that can be read. Absent: every PM is in the main folder */
  checkout?(folder: string): Checkout | undefined;
  record(cardId: string): PmRecord;
  setRecord(record: PmRecord): void;
}

export class PmBranches {
  constructor(private readonly deps: PmBranchDeps) {}

  place(cardId: string): PmPlace {
    if (!this.deps.checkout) return { at: 'main', branch: undefined };
    const folder = this.deps.folder(cardId);
    return pmPlaceOf(folder ? this.deps.checkout(folder) : undefined, this.deps.project(cardId));
  }

  /** It is on another branch than the one it was told of. A folder that cannot be read says nothing. */
  private moved(cardId: string, place: PmPlace): boolean {
    return place.at !== 'unknown' && ownBranchOf(place) !== this.deps.record(cardId).branch;
  }

  /** It has just been told where it works. */
  told(cardId: string, place = this.place(cardId)): void {
    if (!this.moved(cardId, place)) return;
    const now = ownBranchOf(place);
    const r = { ...this.deps.record(cardId) };
    delete r.branch;
    this.deps.setRecord({ ...r, ...(now ? { branch: now } : {}) });
  }

  /** Its conversation is gone, and what it was told with it. */
  forget(cardId: string): void {
    const { branch, ...r } = this.deps.record(cardId);
    if (branch !== undefined) this.deps.setRecord(r);
  }

  /** What it has to hear beside its next message; undefined when nothing has changed. It counts as told. */
  news(cardId: string): string | undefined {
    const place = this.place(cardId);
    if (!this.moved(cardId, place)) return undefined;
    const was = this.deps.record(cardId).branch;
    this.told(cardId, place);
    return `[switchboard: ${was ? `${changedWords(was, place)} ` : ''}${placeWords(place) ?? MAIN_NOW}]`;
  }

  /** Where it works, for its instructions and its board; undefined in the main folder, where nothing is special. */
  words(cardId: string): string | undefined {
    return placeWords(this.place(cardId));
  }

  /**
   * The branch a new worktree starts from when the PM named none: its own, or none
   * for one in the main folder. Refused while it does not know which that is.
   */
  startsFrom(cardId: string): QueryResult<{ own?: string }> {
    const place = this.place(cardId);
    if (place.at === 'unknown') {
      return {
        ok: false,
        reason:
          'switchboard could not read which branch your folder is on, so it does not know what a new branch should start from. ' +
          'Say it in "base", or tell the user',
      };
    }
    const was = this.deps.record(cardId).branch;
    if (was !== undefined && this.moved(cardId, place)) {
      return {
        ok: false,
        reason:
          `nothing was started. ${changedWords(was, place)} Call read_job, which says what goes for your work now. If that is what ` +
          'the user meant, start this again; if you are not sure, ask them first',
      };
    }
    if (place.at === 'loose') {
      return {
        ok: false,
        reason:
          'your worktree is on no branch, so there is none that a worker session could start from. Tell the user, or say in ' +
          '"base" what this one should start from: a branch, a tag or a commit, not HEAD',
      };
    }
    const own = ownBranchOf(place);
    return { ok: true, value: own ? { own } : {} };
  }
}

function changedWords(was: string, now: PmPlace): string {
  const where =
    now.at === 'own' ? `on "${now.branch}" now` : now.at === 'loose' ? 'on no branch now' : "the project's main folder now";
  return `Your folder was on the branch "${was}", and it is ${where}: that branch was switched or renamed, or you were moved.`;
}

const MAIN_NOW =
  "You work in the project's main folder: the worktree of a new worker session starts from the project's own base, and pull requests " +
  'go there. Items that are under way keep the branch they began with.';

/** What a PM is told about the branch it works on. */
function placeWords(place: PmPlace): string | undefined {
  if (place.at === 'loose') {
    return (
      'Your folder is a worktree that is on NO branch (a single commit is checked out). No new worktree is made for a worker ' +
      'session until it is on one, unless you say in "base" what to start from. Tell the user.'
    );
  }
  if (place.at !== 'own') return undefined;
  const b = place.branch;
  return (
    `You work on a branch of your own: "${b}", in a worktree of this project. Your items belong on that branch, not on the project's ` +
    'main one. When you start a worker session with a new "branch" and leave "base" out, it starts from ' +
    `"${b}" as origin has it, or from your own copy when origin has none; commits you have not pushed are not in it. Pull ` +
    `requests of your items go against "${b}", also where your playbook says "main branch", and merging one lands it there. Origin ` +
    `needs "${b}" before a pull request can go against it, so push it once if it is not there. In a repository without a remote there ` +
    `are no pull requests: merge an item into "${b}" with merge_item, which does it in your own worktree. The project's rules and what the user ` +
    'says go first: when they name another branch, pass it as "base" and say in "prompt" where the pull request goes. Items that are ' +
    'under way keep the branch they began with.'
  );
}

/** A name that is the same thing on a command line. */
const TYPEABLE = /^[\w./-]+$/;

/** What a worker session is told about the branch its PM works on; undefined when that is the project's own. */
export function itemBranchLine(
  from: ItemFrom | undefined,
  as: { purpose: WorkerPurpose; prs: boolean; command?: boolean; gone?: boolean }
): string | undefined {
  if (!from?.own) return undefined;
  const { own } = from;
  if (as.gone) {
    return (
      `Branches: this item belonged on the branch "${own}" and not on the project's main branch, and "${own}" is NOT there any more: it was ` +
      'renamed or deleted. Unless your task says which branch it goes into now, open no pull request, merge nothing, and say in ' +
      'your report that this has to be decided.'
    );
  }
  const why = `Branches: the PM works on the branch "${own}", and this item belongs there, not on the project's main branch.`;
  if (as.purpose === 'review') return `${why} Compare the work with "${own}", and expect its pull request to go against that.`;
  const starts = as.command
    ? ` Start its branch from "${own}", as origin has it when it is there.`
    : from.base
      ? ` Its branch starts from ${from.base}.`
      : '';
  return (
    `${why}${starts}${as.prs ? ` Its pull request goes against "${own}"${TYPEABLE.test(own) ? ` (gh pr create --base ${own})` : ''}.` : ''} ` +
    `${as.command ? "Where the command's own workflow" : "Where your task or the project's own instructions"} ` +
    `${as.command ? 'names' : 'name'} another branch, ${as.command ? 'that goes' : 'they go'} first.`
  );
}
