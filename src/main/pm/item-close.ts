// What happens to an ended item's worker sessions and worktree (issue 2147).
//
// THIS IS THE CODE THAT CLOSES SESSIONS AND REMOVES WORKTREES WITH NOBODY
// WATCHING, so it is written to lose nothing:
//
//  * It decides WHICH sessions and in what order; whether one may be closed is
//    `close_session`'s own path (`StartedSessions.closeForItem`), with every
//    refusal that has: working, waiting for the user, not reported, pinned,
//    something typed and not sent. The removal is the window's own, never
//    forced, and the branch always stays.
//  * A session the user was the last to message is theirs. It is not closed.
//  * A worktree is asked for only with the LAST session in it, and not when an
//    earlier one of the item's stayed there, or another item still needs it.
//  * A worktree is removed only when switchboard BUILT it for this job. One the
//    PM session was pointed at may be the user's own, with files git ignores.
//    Who made it counts, not the command the job has now (issue 2194).
//  * A session whose folder is not known, because its start command moved it to
//    one, may be at work in a worktree an EARLIER one of the item had. That
//    worktree is asked for only once such a session is closed.
//  * The record is read again before EVERY close: time passed, and the user may
//    have stepped into the next one meanwhile.
//  * A question waits for a PERSON (`asking`), whatever the status says.
//  * Whatever stays is written on the item with the reason. "Not yet" is asked
//    again when the session moves; "the user's" never is.
//  * What cannot be told is left alone.
import {
  NOT_CLOSED_YET,
  type AfterEnding,
  type ItemAfter,
  type ItemLeft,
  type ItemSession,
  type JobItem,
  type SessionLeft,
  type WorktreeLeft,
} from '../../shared/pm';
import { errorText } from '../../shared/error-text';
import type { Logger } from '../log/logger';

/** One item, by the job it is in: the job may be a past one by now. */
export interface ItemRef {
  pmCard: string;
  jobId: string;
  itemId: string;
}

/** How one close went. `gone`: the card is not there (any more). */
export type ItemClose =
  | { closed: true; worktree?: WorktreeLeft }
  | { closed: false; why: SessionLeft | 'gone' };

export interface ItemCloserDeps {
  /** the item as the record has it NOW, or undefined when it is gone */
  item(ref: ItemRef): JobItem | undefined;
  save(ref: ItemRef, after: ItemAfter): void;
  /** is this worker session's card still open, and still this PM session's? */
  isOpen(ref: ItemRef, cardId: string): boolean;
  /**
   * close one card; `remove`: its worktree at this folder too, when that is
   * safe
   */
  close(ref: ItemRef, cardId: string, remove?: string): Promise<ItemClose>;
  /** one name for one folder */
  key(folder: string): string;
  /** the PM session's own folder: never something to remove, or to say was kept */
  isPmFolder(ref: ItemRef, folder: string): boolean;
  isFolder(folder: string): boolean;
  /** did switchboard build the worktree at this folder, for this job? */
  built(ref: ItemRef, folder: string): boolean;
  /** does another item of this PM session still need the folder? */
  needed(ref: ItemRef, folder: string): boolean;
  log: Logger;
  /** the wait before "not yet" is asked again without anything having moved */
  retryMs?: number;
  slowRetryMs?: number;
}

/** Asked again after this, a few times: a window that is loading, a turn that is just ending. */
const RETRY_MS = 5_000;
const QUICK_RETRIES = 5;
/** ...and then at this pace: background work that ends says nothing here. */
const SLOW_RETRY_MS = 60_000;

const isYet = (why: SessionLeft): boolean => (NOT_CLOSED_YET as readonly string[]).includes(why);

/** Is there a session of this item that can still be closed later? */
export function closeLater(after: ItemAfter): boolean {
  return after.left.some((l) => l.what === 'session' && isYet(l.why));
}

/** What to do for an item that ended under this rule; undefined when there is nothing to do. */
export function afterFor(rule: AfterEnding, finish: boolean): ItemAfter | undefined {
  if (finish) return { step: 'finish', rule, left: [] };
  return rule === 'keep' ? undefined : { step: 'close', rule, left: [] };
}

export class ItemCloser {
  /** items being closed now; `again`: something moved meanwhile */
  private readonly busy = new Map<string, { again: boolean }>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly tries = new Map<string, number>();
  private stopped = false;

  constructor(private readonly deps: ItemCloserDeps) {}

  /** Close what can be closed now. Never throws; one run per item at a time. */
  async run(ref: ItemRef): Promise<void> {
    const id = `${ref.jobId}/${ref.itemId}`;
    if (this.stopped) return;
    const now = this.busy.get(id);
    if (now) {
      now.again = true;
      return;
    }
    const mark = { again: false };
    this.busy.set(id, mark);
    try {
      do {
        mark.again = false;
        await this.pass(ref);
      } while (mark.again && !this.stopped);
    } catch (err) {
      this.deps.log.error('pm: closing what an item leaves threw', { ...ref, error: errorText(err) });
    } finally {
      this.busy.delete(id);
    }
    this.plan(id, ref);
  }

  /** A session of this item moved: what was "not yet" may be possible now. */
  moved(ref: ItemRef): void {
    this.tries.delete(`${ref.jobId}/${ref.itemId}`);
    void this.run(ref);
  }

  /** The app is quitting: every session is about to end, and none of that is an answer. */
  stop(): void {
    this.stopped = true;
    for (const t of this.timers.values()) clearTimeout(t);
    this.timers.clear();
  }

  private plan(id: string, ref: ItemRef): void {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    if (this.stopped || this.deps.item(ref)?.after?.step !== 'close') return void this.tries.delete(id);
    const n = (this.tries.get(id) ?? 0) + 1;
    this.tries.set(id, n);
    const timer = setTimeout(
      () => {
        this.timers.delete(id);
        void this.run(ref);
      },
      n <= QUICK_RETRIES ? (this.deps.retryMs ?? RETRY_MS) : (this.deps.slowRetryMs ?? SLOW_RETRY_MS)
    );
    timer.unref?.();
    this.timers.set(id, timer);
  }

  /** The item, when it is still one whose sessions are to be closed. */
  private closing(ref: ItemRef): (JobItem & { after: ItemAfter }) | undefined {
    const item = this.stopped ? undefined : this.deps.item(ref);
    return item?.ending && item.after?.step === 'close' && item.after.rule !== 'keep'
      ? (item as JobItem & { after: ItemAfter })
      : undefined;
  }

  private async pass(ref: ItemRef): Promise<void> {
    const seen = this.closing(ref);
    if (!seen) return;
    const left: ItemLeft[] = [];
    for (const here of this.byFolder(seen.sessions)) {
      const done = await this.folder(ref, seen, here, left);
      // the record or the app went away while a close was under way: say nothing
      if (!done) return;
    }
    const now = this.closing(ref);
    if (!now) return;
    const after: ItemAfter = { step: 'close', rule: now.after.rule, left };
    if (!closeLater(after)) after.step = 'over';
    if (JSON.stringify(after) !== JSON.stringify(now.after)) this.deps.save(ref, after);
  }

  /** The sessions that share a folder, together; one whose folder is not known stands alone, and comes first. */
  private byFolder(sessions: readonly ItemSession[]): ItemSession[][] {
    const groups = new Map<string, ItemSession[]>();
    for (const s of sessions) {
      const key = s.folder ? this.deps.key(s.folder) : `?${s.cardId}`;
      groups.set(key, [...(groups.get(key) ?? []), s]);
    }
    const known = (g: ItemSession[]): number => (g[0].folder ? 1 : 0);
    return [...groups.values()].sort((a, b) => known(a) - known(b));
  }

  /**
   * A session that began after these, is still open, and may be at work in their
   * folder: nobody knows where it went. 'yet' = it closes later by itself.
   */
  private maybeThere(ref: ItemRef, item: JobItem, here: readonly ItemSession[], left: readonly ItemLeft[]): 'yet' | 'stays' | undefined {
    const after = item.sessions.slice(item.sessions.findIndex((s) => s.cardId === here[0].cardId) + 1);
    const open = after.filter((s) => !s.folder && this.deps.isOpen(ref, s.cardId));
    if (open.length === 0) return undefined;
    const theirs = open.every((s) => left.some((l) => l.what === 'session' && l.cardId === s.cardId && !isYet(l.why)));
    return theirs ? 'stays' : 'yet';
  }

  /** One folder's sessions. False when there is no point in going on. */
  private async folder(ref: ItemRef, item: JobItem & { after: ItemAfter }, all: ItemSession[], left: ItemLeft[]): Promise<boolean> {
    const { after } = item;
    const folder = all[0].folder ?? '';
    const removing = after.rule === 'close-remove';
    // a folder that is not known is never removed: nobody could say who else needs it
    const isTree = folder !== '' && !this.deps.isPmFolder(ref, folder);
    const open = all.filter((s) => this.deps.isOpen(ref, s.cardId));
    if (open.length === 0) {
      const had = after.left.filter((l) => l.what === 'worktree' && all.some((s) => s.cardId === l.cardId));
      if (had.length > 0) left.push(...had);
      // closed before the item ended: no session is left to remove it with, and
      // a folder nobody can be asked about is not deleted behind the user's back
      else if (removing && isTree && this.deps.isFolder(folder)) {
        left.push(treeLeft(all[all.length - 1], this.deps.built(ref, folder) ? 'no-session' : 'not-made', folder));
      }
      return true;
    }
    let stayed = false;
    const stay = (s: ItemSession, why: SessionLeft): void => {
      left.push({ cardId: s.cardId, name: s.name, what: 'session', why });
      stayed = true;
    };
    for (const [i, s] of open.entries()) {
      const now = this.closing(ref)?.sessions.find((x) => x.cardId === s.cardId);
      if (!now) return false;
      const had = after.left.find((l) => l.what === 'session' && l.cardId === s.cardId);
      if (now.youAt) {
        stay(s, 'yours');
        continue;
      }
      if (now.asking) {
        stay(s, 'waiting');
        continue;
      }
      if (had?.what === 'session' && !isYet(had.why)) {
        stay(s, had.why);
        continue;
      }
      const last = i === open.length - 1;
      const wanted = removing && isTree && last && !stayed;
      const there = wanted && this.deps.built(ref, folder) ? this.maybeThere(ref, item, all, left) : undefined;
      // kept open for now: the worktree goes with the last session in it, or not at all
      if (there === 'yet') {
        stay(s, 'unsure');
        continue;
      }
      const keep: WorktreeLeft | undefined = !wanted
        ? undefined
        : !this.deps.built(ref, folder)
          ? 'not-made'
          : there || this.deps.needed(ref, folder)
            ? 'in-use'
            : undefined;
      const r = await this.deps.close(ref, s.cardId, wanted && !keep ? folder : undefined);
      if (this.stopped) return false;
      if (!r.closed) {
        if (r.why !== 'gone') stay(s, r.why);
        // closed by somebody else meanwhile, and the folder is still theirs to deal with
        else if (wanted && this.deps.isFolder(folder)) left.push(treeLeft(s, keep === 'not-made' ? keep : 'no-session', folder));
        continue;
      }
      if (keep) left.push(treeLeft(s, keep, folder));
      else if (wanted && r.worktree) left.push(treeLeft(s, r.worktree, folder));
    }
    return true;
  }
}

function treeLeft(s: ItemSession, why: WorktreeLeft, folder: string): ItemLeft {
  return { cardId: s.cardId, name: s.name, what: 'worktree', why, folder };
}
