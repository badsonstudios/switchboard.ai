// Every project has one PM (issue 2254), from the moment it is in the list.
//
// WHICH SESSION IT IS is written on the project (`ProjectRecord.pm`). A project
// that says nothing yet gets one here: at launch, and when it is added.
//
//  1. The session the project names, while that is still a PM.
//  2. Else one of the PM sessions that were made in the project before there was
//     a standing PM: the one with a job open, else the one whose last job is the
//     newest, else the one made last. After the upgrade (issue 2260) there is
//     such a one only where that could not read the PM's folder, or found it in
//     no repository: its project gets it when the folder is opened as one.
//  3. Else a new one: a card, and nothing more. No process, no conversation, and
//     none of the user's plan, until somebody writes to it (`PmSessions.isIdle`).
//
// Nothing is taken from, or changed on, a session that is found.
import crypto from 'crypto';
import { CLAUDE_PROVIDER_ID } from '../../shared/claude-extra-args';
import { errorText } from '../../shared/error-text';
import { allJobs, openJobs, type PmRecord } from '../../shared/pm';
import { pathKey, type ProjectRecord } from '../../shared/projects';
import type { Logger } from '../log/logger';
import type { PersistedSession } from '../workspace/store';
import { projectFor } from './phone-name';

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
  /** the repository a folder belongs to; null = none, or git could not say */
  commonDir(folder: string): Promise<string | null>;
  /** nobody has written to this PM yet */
  isIdle(cardId: string): boolean;
  /** the list of sessions is another one now */
  changed(): void;
  /** a PM was made, or one is gone: the window marks its row by it */
  role(cardId: string, on: boolean): void;
  log: Logger;
}

const titleOf = (project: Pick<ProjectRecord, 'name'>): string => `PM: ${project.name}`;

/** The card of a PM nobody has written to: no process, and no conversation. */
export function pmCardFor(project: Pick<ProjectRecord, 'name' | 'primaryPath'>, id: string): PersistedSession {
  return {
    id,
    identity: { title: titleOf(project), folder: project.primaryPath, providerId: CLAUDE_PROVIDER_ID },
    layoutSlot: 0,
    suspendedAt: '',
    pm: true,
  };
}

export class ProjectPms {
  private readonly underWay = new Map<string, Promise<string | undefined>>();

  constructor(private readonly deps: ProjectPmsDeps) {}

  /** Is this card the PM of a project that is in the list? */
  isProjectPm(cardId: string): boolean {
    return this.deps.store.listProjects().some((p) => p.pm === cardId);
  }

  /** At launch: a project from before this one's step, or one whose PM went missing. */
  async ensureAll(): Promise<void> {
    await Promise.all(this.deps.store.listProjects().map((p) => this.ensure(p.id)));
  }

  /** The project's PM, made if it has none. Never rejects: a project without one is still a project. */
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
    if (!project || store.isReadOnly()) return project?.pm;
    const pms = store.listSessions().filter((s) => s.pm === true);
    if (project.pm !== undefined && pms.some((s) => s.id === project.pm)) return project.pm;

    const mine: PersistedSession[] = [];
    for (const card of pms) {
      if (card.identity.providerId !== CLAUDE_PROVIDER_ID) continue;
      const jobs = allJobs(store.pmRecord(card.id) ?? { cardId: card.id, past: [] });
      const known = projectFor(store.listProjects(), card.identity.folder, jobs.at(-1)?.project);
      // a worktree that was made outside the app is known to git alone
      const its = known ? known.id === projectId : (await this.repoOf(card.identity.folder)) === pathKey(project.commonDir);
      if (its) mine.push(card);
    }
    // git took a moment: what is there now is what counts
    const now = store.listProjects().find((p) => p.id === projectId);
    if (!now) return undefined;
    const here = new Set(store.listSessions().map((s) => s.id));
    const chosen = this.choose(mine.filter((c) => here.has(c.id)))?.id ?? this.make(now);
    const made = !here.has(chosen);
    store.upsertProject({ ...now, pm: chosen });
    log.info('pm: a project has its PM', { projectId, cardId: chosen, made, others: Math.max(0, mine.length - 1) });
    if (made) this.deps.role(chosen, true);
    this.deps.changed();
    return chosen;
  }

  private choose(cards: readonly PersistedSession[]): PersistedSession | undefined {
    const record = (c: PersistedSession): PmRecord => this.deps.store.pmRecord(c.id) ?? { cardId: c.id, past: [] };
    const busy = cards.filter((c) => openJobs(record(c)).length > 0);
    const last = (c: PersistedSession): string => allJobs(record(c)).reduce((at, j) => (j.startedAt > at ? j.startedAt : at), '');
    // on a tie the one further down the list, which was made later
    return (busy.length > 0 ? busy : cards).reduce<PersistedSession | undefined>(
      (best, c) => (best && last(best) > last(c) ? best : c),
      undefined
    );
  }

  private make(project: ProjectRecord): string {
    const id = crypto.randomUUID();
    this.deps.store.upsertSession(pmCardFor(project, id));
    return id;
  }

  private async repoOf(folder: string): Promise<string | undefined> {
    const dir = await this.deps.commonDir(folder).catch(() => null);
    return dir ? pathKey(dir) : undefined;
  }

  /** The project has another name: so has a PM that is called after it. One the user named keeps that name. */
  renamed(before: ProjectRecord, after: ProjectRecord): void {
    if (before.name === after.name || after.pm === undefined) return;
    const card = this.deps.store.listSessions().find((s) => s.id === after.pm);
    if (!card || card.identity.title !== titleOf(before)) return;
    this.deps.store.upsertSession({ ...card, identity: { ...card.identity, title: titleOf(after) } });
    this.deps.changed();
  }

  /** The project leaves the list. A PM nobody has written to goes with it; one that has worked stays, as a session. */
  removed(project: ProjectRecord): void {
    if (project.pm === undefined || !this.deps.isIdle(project.pm)) return;
    // one with past jobs has worked, whatever became of its conversation
    if ((this.deps.store.pmRecord(project.pm)?.past.length ?? 0) > 0) return;
    this.deps.store.removeSession(project.pm);
    this.deps.role(project.pm, false);
    this.deps.changed();
  }
}
