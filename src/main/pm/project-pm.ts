// The PMs of a project (issue 2352; one for each project in issue 2254): which
// sessions they are, and the four ways that changes.
//
// THE ROLE is a mark on the session (`PersistedSession.pm`), and a project lists
// the ones that are its own (`ProjectRecord.pms`, read with `shared/project-pms`).
// This module writes both, together, and is the only one that does.
//
//  * A NEW PROJECT GETS ONE: a card, and nothing more. No process, no
//    conversation and none of the user's plan, until somebody writes to it
//    (`PmSessions.isIdle`).
//  * A PROJECT FROM BEFORE has no list yet. It gets one here, at launch: every
//    session in it that has the role, whichever AI it is on (issue 2345), the one
//    version 0.9.0 named first. When there is none, a new one is made as above.
//  * FROM THEN ON the list is the user's. One that is empty stays empty: they
//    closed or changed them all, and nothing makes a PM behind their back.
//  * `add` (+ PM), `make` (Make this a PM), `unmake` (Make this a plain session)
//    and `remove` are the user's own asks. Neither of the last two while a job
//    is open.
//
// THE BOARD STAYS WITH THE SESSION: a job record is keyed by the card, and
// nothing here touches it. So making a session a PM again brings its board back.
import crypto from 'crypto';
import { CLAUDE_PROVIDER_ID } from '../../shared/claude-extra-args';
import { errorText } from '../../shared/error-text';
import { allJobs, commandsRun, openJobs, type Job, type PmAnswer, type PmRecord, type PmRefusal } from '../../shared/pm';
import { PM_NAME_MAX, freePmTitle, pmTitle, pmTitleAfter, pmsBeside, pmsOf, projectOfPm } from '../../shared/project-pms';
import { pathKey, type ProjectRecord } from '../../shared/projects';
import { cleanSenderName } from '../../shared/sibling-message';
import type { Logger } from '../log/logger';
import type { PersistedSession } from '../workspace/store';
import { projectFor } from './phone-name';
import type { PmAis } from './pm-ais';

export interface ProjectPmsDeps {
  store: {
    listProjects(): ProjectRecord[];
    upsertProject(p: ProjectRecord): boolean;
    listSessions(): PersistedSession[];
    upsertSession(s: PersistedSession): void;
    removeSession(cardId: string): void;
    pmRecord(cardId: string): PmRecord | undefined;
    /** a file from a newer version: nothing is made in it */
    isReadOnly(): boolean;
  };
  /** which AI a new PM is made on, and whether a session's AI can be a PM (issue 2345); absent = Claude, and every one */
  ais?: Pick<PmAis, 'forNew' | 'refusal'>;
  /** the repository a folder belongs to; null = none, or git could not say */
  commonDir(folder: string): Promise<string | null>;
  /** the folders of a project's worktrees, its main one included; null = git could not say */
  worktrees(project: ProjectRecord): Promise<readonly string[] | null>;
  /** nobody has written to this PM yet */
  isIdle(cardId: string): boolean;
  /** its first message is on its way in */
  isStarting(cardId: string): boolean;
  /** this session was dispatched by another one: what it finds goes back there */
  dispatched(cardId: string): boolean;
  /** the list of sessions is another one now */
  changed(): void;
  /** a session became a PM, or is none any more; its record and the project say so already */
  role(cardId: string, on: boolean): void;
  /** its session is in a turn, or waits for an answer (issue 2345) */
  atWork?(cardId: string): boolean;
  /**
   * End its session and start it again in the same conversation (issue 2345): what a mode
   * lets through, and a PM's instructions, are given to another AI than Claude at the start.
   */
  restart?(cardId: string): void;
  /** write the readable copies of these jobs again: they outlive the PM and its board */
  copyJobs(jobs: readonly Job[], pmName: string): void;
  /** end the session if it runs, and forget the card with all that is kept for it. In one go: nothing in it waits */
  closeForGood(cardId: string): void;
  log: Logger;
}

/** The card of a PM nobody has written to: no process, and no conversation. */
export function pmCardFor(
  project: Pick<ProjectRecord, 'name' | 'primaryPath'>,
  id: string,
  as: { title?: string; folder?: string; ai?: string } = {}
): PersistedSession {
  return {
    id,
    identity: { title: as.title ?? pmTitle(project.name), folder: as.folder ?? project.primaryPath, providerId: as.ai ?? CLAUDE_PROVIDER_ID },
    layoutSlot: 0,
    suspendedAt: '',
    pm: true,
  };
}

const no = (reason: PmRefusal, message: string): { ok: false; reason: PmRefusal; message: string } => ({ ok: false, reason, message });
const UNREADABLE = no('bad-request', 'That request could not be read.');
const NEWER = no('read-only', 'The saved file is from a newer version of Switchboard, so nothing can be changed in it.');
const NO_PM = no('not-a-pm', 'That session is not a PM.');
const GONE = no('no-session', 'That session is not there any more.');

export class ProjectPms {
  private readonly underWay = new Map<string, Promise<string | undefined>>();

  constructor(private readonly deps: ProjectPmsDeps) {}

  // ── which ones ────────────────────────────────────────────────────────────

  /** The project this card is a PM of. */
  projectOf(cardId: string): ProjectRecord | undefined {
    return projectOfPm(this.deps.store.listProjects(), cardId);
  }

  /** Is this card a PM of a project that is in the list? */
  isProjectPm(cardId: string): boolean {
    return this.projectOf(cardId) !== undefined;
  }

  /** The other PMs of its project. */
  beside(cardId: string): readonly string[] {
    return pmsBeside(this.deps.store.listProjects(), cardId);
  }

  /** The project's PMs, by name, as they stand in the list. */
  namesIn(projectId: string): string[] {
    const project = this.deps.store.listProjects().find((p) => p.id === projectId);
    const titles = new Map(this.deps.store.listSessions().map((s) => [s.id, s.identity.title]));
    return project ? pmsOf(project).flatMap((id) => titles.get(id) ?? []) : [];
  }

  // ── a project that has no list yet ────────────────────────────────────────

  /** At launch: a project from before there was a list, or one whose PM went missing. */
  async ensureAll(): Promise<void> {
    await Promise.all(this.deps.store.listProjects().map((p) => this.ensure(p.id)));
  }

  /** The project's first PM, made if it never had one. Never rejects: a project without one is still a project. */
  ensure(projectId: string): Promise<string | undefined> {
    const running = this.underWay.get(projectId);
    if (running) return running;
    const run = this.find(projectId)
      .catch((err: unknown) => {
        this.deps.log.error('pm: a project could not be given its PM', { projectId, error: errorText(err) });
        return undefined;
      })
      .finally(() => this.underWay.delete(projectId));
    this.underWay.set(projectId, run);
    return run;
  }

  // Runs to its end in one go when no folder has to be looked up in git, so that
  // the first list of sessions a window asks for has the PM in it.
  private async find(projectId: string): Promise<string | undefined> {
    const { store, log } = this.deps;
    const project = store.listProjects().find((p) => p.id === projectId);
    if (!project || store.isReadOnly()) return project && pmsOf(project)[0];
    if (project.pms !== undefined) return this.kept(project);

    const mine: PersistedSession[] = [];
    for (const card of store.listSessions().filter((s) => s.pm === true)) {
      const listed = this.projectOf(card.id);
      if (listed && listed.id !== projectId) continue;
      // the one version 0.9.0 named is its PM, wherever its folder is by now: a
      // worktree that is gone cannot be traced to any project
      if (card.id === project.pm) {
        mine.push(card);
        continue;
      }
      const jobs = allJobs(this.recordOf(card.id));
      const known = projectFor(store.listProjects(), card.identity.folder, jobs.at(-1)?.project);
      // a worktree that was made outside the app is known to git alone
      const its = known ? known.id === projectId : (await this.repoOf(card.identity.folder)) === pathKey(project.commonDir);
      if (its) mine.push(card);
    }
    // git took a moment: what is there now is what counts
    const now = store.listProjects().find((p) => p.id === projectId);
    if (!now) return undefined;
    if (now.pms !== undefined) return now.pms[0];
    const here = new Map(store.listSessions().map((s) => [s.id, s]));
    const pms = mine.map((c) => here.get(c.id)).filter((c): c is PersistedSession => c?.pm === true);
    const first = pms.find((c) => c.id === now.pm)?.id ?? this.choose(pms)?.id;
    const made = first === undefined ? this.create(now) : undefined;
    const list = [first ?? made!, ...pms.map((c) => c.id).filter((id) => id !== first)];
    store.upsertProject({ ...now, pms: list });
    log.info('pm: a project has its PMs', { projectId, cardIds: list, made: made !== undefined });
    if (made !== undefined) this.deps.role(made, true);
    this.deps.changed();
    return list[0];
  }

  /** The list as it stands, without a card that is gone or lost the role in some other way. None is made in its place. */
  private kept(project: ProjectRecord): string | undefined {
    const marked = new Set(this.deps.store.listSessions().filter((s) => s.pm === true).map((s) => s.id));
    const there = pmsOf(project).filter((id) => marked.has(id));
    if (there.length !== pmsOf(project).length) {
      this.deps.log.warn('pm: a PM of a project is gone', { projectId: project.id, left: there.length });
      this.deps.store.upsertProject({ ...project, pms: there });
      this.deps.changed();
    }
    return there[0];
  }

  private recordOf(cardId: string): PmRecord {
    return this.deps.store.pmRecord(cardId) ?? { cardId, past: [] };
  }

  /** The one that stands first: with a job open, else with the newest last job, else the one made last. */
  private choose(cards: readonly PersistedSession[]): PersistedSession | undefined {
    const busy = cards.filter((c) => openJobs(this.recordOf(c.id)).length > 0);
    const last = (c: PersistedSession): string =>
      allJobs(this.recordOf(c.id)).reduce((at, j) => (j.startedAt > at ? j.startedAt : at), '');
    // on a tie the one further down the list, which was made later
    return (busy.length > 0 ? busy : cards).reduce<PersistedSession | undefined>(
      (best, c) => (best && last(best) > last(c) ? best : c),
      undefined
    );
  }

  private create(project: ProjectRecord, as?: { title: string; folder: string }): string {
    const id = crypto.randomUUID();
    this.deps.store.upsertSession(pmCardFor(project, id, { ...as, ai: this.deps.ais?.forNew() ?? CLAUDE_PROVIDER_ID }));
    return id;
  }

  private async repoOf(folder: string): Promise<string | undefined> {
    const dir = await this.deps.commonDir(folder).catch(() => null);
    return dir ? pathKey(dir) : undefined;
  }

  // ── what the user asks for ────────────────────────────────────────────────

  /** + PM: another one, not started. In the project's main folder, or in one of its worktrees. */
  async add(projectId: unknown, ask: unknown): Promise<PmAnswer<{ cardId: string }>> {
    const { store, log } = this.deps;
    const { name, folder } = (ask && typeof ask === 'object' ? ask : {}) as { name?: unknown; folder?: unknown };
    if (typeof projectId !== 'string' || typeof name !== 'string' || (folder !== undefined && typeof folder !== 'string')) return UNREADABLE;
    if (store.isReadOnly()) return NEWER;
    // an empty one is left to us; the cleaner would call it "(unnamed)"
    const title = name.trim() === '' ? '' : cleanSenderName(name.trim());
    if (title.length > PM_NAME_MAX) return no('bad-request', `The name is too long: the limit is ${PM_NAME_MAX} characters.`);
    // one that is only now getting its first PM must not take this one for it
    await this.ensure(projectId);
    const project = store.listProjects().find((p) => p.id === projectId);
    if (!project) return no('no-project', 'That project is not in the list any more.');
    let at = project.primaryPath;
    if (folder !== undefined && pathKey(folder) !== pathKey(project.primaryPath)) {
      const trees = await this.deps.worktrees(project).catch(() => null);
      const hit = trees?.find((t) => pathKey(t) === pathKey(folder));
      if (hit === undefined) return no('no-worktree', 'That folder is not a worktree of this project any more.');
      at = hit;
    }
    // git took a moment
    const now = store.listProjects().find((p) => p.id === projectId);
    if (!now) return no('no-project', 'That project is not in the list any more.');
    const cardId = this.create(now, { title: title || freePmTitle(now.name, store.listSessions().map((s) => s.identity.title)), folder: at });
    this.list(now, [...pmsOf(now), cardId]);
    log.info('pm: the user added a PM', { projectId, cardId, worktree: at !== now.primaryPath });
    this.deps.role(cardId, true);
    this.deps.changed();
    return { ok: true, cardId };
  }

  /** Make this a PM: one of the user's own sessions in a project, with its conversation, and with the board it once had. */
  async make(cardId: unknown): Promise<PmAnswer> {
    const { store, log } = this.deps;
    if (typeof cardId !== 'string') return UNREADABLE;
    const asked = this.makeable(cardId);
    if (!asked.ok) return asked;
    const { folder } = asked.card.identity;
    const known = projectFor(store.listProjects(), folder);
    const repo = known ? undefined : await this.repoOf(folder);
    const projectId = (known ?? store.listProjects().find((p) => pathKey(p.commonDir) === repo))?.id;
    if (projectId !== undefined) await this.ensure(projectId);
    // read again: git took a moment, and the session can be closed or on another AI by now
    const project = store.listProjects().find((p) => p.id === projectId);
    if (!project) return no('no-project', 'That session is in no project, so there is nothing it could be the PM of. Open its repository as a project first.');
    const cannot = await this.deps.ais?.refusal(asked.card.identity.providerId);
    const still = this.makeable(cardId);
    if (!still.ok) return still;
    // moved to another AI while this one was looked at: that one was not asked about
    if (cannot && still.card.identity.providerId === asked.card.identity.providerId) return cannot;
    store.upsertSession({ ...still.card, pm: true });
    this.list(project, [...pmsOf(project), cardId]);
    log.info('pm: the user made a session a PM', { projectId, cardId, jobs: allJobs(this.recordOf(cardId)).length });
    this.deps.role(cardId, true);
    if (still.card.identity.providerId !== CLAUDE_PROVIDER_ID) this.deps.restart?.(cardId);
    this.deps.changed();
    return { ok: true };
  }

  private makeable(cardId: string): { ok: true; card: PersistedSession } | ReturnType<typeof no> {
    if (this.deps.store.isReadOnly()) return NEWER;
    const card = this.deps.store.listSessions().find((s) => s.id === cardId);
    if (!card) return GONE;
    if (card.pm === true) return no('already-a-pm', 'That session is a PM already.');
    if (card.startedBy || this.deps.dispatched(cardId)) {
      return no('not-yours', 'That session was started by another one, which waits for what it finds, so it cannot be a PM.');
    }
    if (card.identity.providerId !== CLAUDE_PROVIDER_ID && this.deps.atWork?.(cardId)) {
      return no('at-work', 'That session is in the middle of something. It has to be started again to become a PM, so wait until it is done.');
    }
    return { ok: true, card };
  }

  /** Make this a plain session: it keeps its conversation and its board. Not while it has a job open. */
  unmake(cardId: unknown): PmAnswer {
    const { store, log } = this.deps;
    if (typeof cardId !== 'string') return UNREADABLE;
    if (store.isReadOnly()) return NEWER;
    const card = store.listSessions().find((s) => s.id === cardId);
    if (card?.pm !== true) return card ? NO_PM : GONE;
    const busy = this.busy(cardId);
    if (busy) return busy;
    // it is no session yet, so there is nothing to keep of it
    if (this.neverUsed(cardId)) return no('not-started', 'Nobody has written to this PM yet. Remove it instead.');
    const plain = { ...card };
    delete plain.pm;
    store.upsertSession(plain);
    this.drop(cardId);
    log.info('pm: the user made a PM a plain session', { cardId });
    this.deps.role(cardId, false);
    this.deps.changed();
    return { ok: true };
  }

  /** What the PM still has to do, or to answer for. A paused job is an open one. */
  private busy(cardId: string): ReturnType<typeof no> | undefined {
    const record = this.recordOf(cardId);
    if (openJobs(record).length > 0) {
      return no('job-open', 'This PM has a job open, so it stays a PM until that job has finished. If you no longer want the work, ask the PM to cancel what is left.');
    }
    // the project's own commands are run in its name, and what they say comes back to it
    if (commandsRun(record)) return no('commands-run', 'This PM is running the last commands of a job. Try again when they are done.');
    if (this.deps.isStarting(cardId)) return no('starting', 'This PM is being started with a message.');
    return undefined;
  }

  /**
   * Remove this PM (issue 2380): its row, its card and its board go. Its
   * conversation is the CLI's and stays in the history, and so do its files,
   * branches and worktrees. The card goes before the list does: a crash between
   * the two leaves a name in the list, which `kept` takes out at the next launch,
   * and never a PM of no project.
   */
  remove(cardId: unknown): PmAnswer {
    if (typeof cardId !== 'string') return UNREADABLE;
    if (this.deps.store.isReadOnly()) return NEWER;
    const card = this.deps.store.listSessions().find((s) => s.id === cardId);
    if (card?.pm !== true) return card ? NO_PM : GONE;
    const busy = this.busy(cardId);
    if (busy) return busy;
    const jobs = allJobs(this.recordOf(cardId));
    if (jobs.length > 0) this.deps.copyJobs(jobs, card.identity.title);
    this.deps.closeForGood(cardId);
    this.drop(cardId);
    this.forget(cardId);
    this.deps.log.info('pm: the user removed a PM', { cardId, jobs: jobs.length });
    this.deps.changed();
    return { ok: true };
  }

  /**
   * The user put the project's PMs in another order in the Sessions list (issue
   * 2354). Only their places move: an id that is not there is left out, and a PM
   * the window did not name keeps its place. False when nothing was written.
   */
  arrange(projectId: string, ids: readonly string[]): boolean {
    const project = this.deps.store.listProjects().find((p) => p.id === projectId);
    if (!project || this.deps.store.isReadOnly()) return false;
    const now = pmsOf(project);
    const next = [...new Set(ids)].filter((id) => now.includes(id));
    const moved = new Set(next);
    const pms = now.map((id) => (moved.has(id) ? next.shift()! : id));
    if (pms.every((id, i) => id === now[i])) return false;
    this.list(project, pms);
    return true;
  }

  /** Nobody has written to it. One with a job on its board or behind it has worked, whatever became of its conversation. */
  private neverUsed(cardId: string): boolean {
    return this.deps.isIdle(cardId) && allJobs(this.recordOf(cardId)).length === 0;
  }

  private forget(cardId: string): void {
    this.deps.store.removeSession(cardId);
    this.deps.role(cardId, false);
  }

  private list(project: ProjectRecord, pms: readonly string[]): void {
    this.deps.store.upsertProject({ ...project, pms: [...new Set(pms)] });
  }

  private drop(cardId: string): void {
    const project = this.projectOf(cardId);
    if (project) this.list(project, pmsOf(project).filter((id) => id !== cardId));
  }

  // ── what happens to the project ───────────────────────────────────────────

  /** The project has another name: so has a PM that is called after it. One the user named keeps that name. */
  renamed(before: ProjectRecord, after: ProjectRecord): void {
    if (before.name === after.name) return;
    const mine = new Set(pmsOf(after));
    const called = this.deps.store.listSessions().flatMap((s) => {
      const title = mine.has(s.id) ? pmTitleAfter(s.identity.title, before.name, after.name) : undefined;
      return title === undefined ? [] : [{ ...s, identity: { ...s.identity, title } }];
    });
    for (const card of called) this.deps.store.upsertSession(card);
    if (called.length > 0) this.deps.changed();
  }

  /**
   * The project leaves the list. The PMs nobody has written to go with it; those
   * that have worked stay, as PMs of no project, and are its PMs again when it
   * is opened again.
   */
  removed(project: ProjectRecord): void {
    const going = pmsOf(project).filter((id) => this.neverUsed(id));
    for (const cardId of going) this.forget(cardId);
    if (going.length > 0) this.deps.changed();
  }
}
