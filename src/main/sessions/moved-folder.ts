// Moving a card whose folder was renamed or moved to its new folder (issue 2190).
//
// The user picks the new folder and `look` says what has to be asked first;
// `move` checks all of it again and does it. What moves is only what the app
// itself wrote down: the cards, the project record, pinned conversations and
// the folders in PM job records. Nothing on the disk moves. The one thing
// written outside the app is git's own links between a main folder and its
// worktrees, by `git worktree repair`.
//
// The conversation stays filed under the OLD folder, which the card records
// (`filedUnder`, issue 1643); the CLI finds it from any folder by its id.
import fs from 'fs';
import path from 'path';
import { errorText } from '../../shared/error-text';
import {
  otherProjectOf,
  repoMarkOf,
  type MovedConversation,
  type MovedFolderLookResult,
  type MovedFolderMoveResult,
  type MovedFolderRefusal,
  type MovedNote,
  type OtherProject,
  type RepoMark,
} from '../../shared/moved-folder';
import { isInside, pathKey, type ProjectRecord, type WorktreeInfo } from '../../shared/projects';
import type { ProviderCapabilities } from '../extensibility/contributions';
import { isAbsoluteLocal } from '../git/worktree-git';
import type { IpcBroker } from '../ipc/broker';
import type { Logger } from '../log/logger';
import type { RepoGitQueue } from '../workspace/repo-git-queue';
import type { PersistedSession } from '../workspace/store';
import { longSpelling } from '../workspace/worktree-jobs';
import { folderState, isDirectory, isDirectorySync, mapInto, mapKey, oldRootOf } from './folder-moves';
import { resumeCandidates } from './lineage';
import { findConversation, quotePosix, quotePowerShell, resumeShellFor } from './resume-command';
import { isPlausibleFolder, sanitizeWorkPlace } from './work-folder';

const GIT_BUDGET_MS = 5_000;
const MAX_OTHERS = 1_000;

export interface MovedFolderDeps {
  cards: { list(): PersistedSession[]; upsert(card: PersistedSession): void; saveNow?(): void };
  /** a process is running for this card */
  running(cardId: string): boolean;
  capabilitiesOf(providerId: string): ProviderCapabilities | undefined;
  providerName(providerId: string): string | undefined;
  git: {
    root(folder: string, budgetMs?: number): Promise<string | null>;
    commonDir(folder: string, budgetMs?: number): Promise<string | null>;
    worktreeList(folder: string, budgetMs?: number): Promise<WorktreeInfo[] | null>;
    worktreeRepair(folder: string, moved?: readonly string[]): Promise<{ ok: boolean; reason?: string }>;
    repoMark(folder: string, budgetMs?: number): Promise<RepoMark | undefined>;
  };
  queue: RepoGitQueue;
  projects: { list(): ProjectRecord[]; upsert(p: ProjectRecord): boolean };
  movePins(where: (folder: string) => string | undefined): void;
  /** `moved`: the cards, and the folder each was in. The folders in job records that belong to them follow. */
  movePmJobs(moved: ReadonlyMap<string, string>, where: (folder: string) => string | undefined): void;
  /** the cards and projects in the window are out of date */
  changed(): void;
  log: Logger;
}

interface Found {
  card: PersistedSession | undefined;
  cardId: string;
  from: string;
  to: string;
  others: { card: PersistedSession; to: string }[];
  stay: PersistedSession[];
}

/** One repository, or one worktree, that is at a new place. */
interface Root {
  old: string;
  now: string;
}

const refuse = (reason: MovedFolderRefusal): { ok: false; reason: MovedFolderRefusal } => ({ ok: false, reason });
const samePlace = (a: string, b: string): boolean => pathKey(longSpelling(a)) === pathKey(longSpelling(b));

/** The card as it is once its folder is `to`. Everything not named here stays. */
export function cardInNewFolder(
  card: PersistedSession,
  to: string,
  at: { from: string; filed?: string; isDirectory: (p: string) => boolean }
): PersistedSession {
  const old = card.identity.folder;
  // a worktree inside the old folder has moved too, and the CLI does not find
  // its way back into it: it opens the conversation where it is started
  const work = card.workFolder;
  const keeps = work !== undefined && !isInside(work, at.from) && at.isDirectory(work);
  const filed = at.filed && !(keeps && pathKey(at.filed) === pathKey(work)) ? at.filed : undefined;
  return sanitizeWorkPlace({
    ...card,
    identity: { ...card.identity, folder: to },
    workFolder: keeps ? work : undefined,
    filedUnder: filed ?? card.filedUnder ?? (keeps ? undefined : work) ?? old,
  });
}

/** The project record of a repository that is at a new place. `links`: git knows its worktrees there. */
export function projectInNewFolder(
  p: ProjectRecord,
  root: Root,
  at: { primaryPath: string; commonDir: string; links: boolean }
): ProjectRecord {
  const key = (k: string): string => {
    // a worktree git still has at its old place keeps its old name, or the
    // next reading of git's list would drop what is known of it
    if (!at.links && pathKey(k) !== pathKey(root.old)) return k;
    return mapKey(k, root.old, root.now);
  };
  return {
    ...p,
    primaryPath: at.primaryPath,
    commonDir: at.commonDir,
    hiddenWorktrees: p.hiddenWorktrees.map(key),
    ...(p.made ? { made: p.made.map(key) } : {}),
    ...(p.worktreeOrder ? { worktreeOrder: p.worktreeOrder.map(key) } : {}),
    ...(p.purposes ? { purposes: Object.fromEntries(Object.entries(p.purposes).map(([k, v]) => [key(k), v])) } : {}),
    ...(p.worktreeRoot ? { worktreeRoot: mapInto(p.worktreeRoot, root.old, root.now) ?? p.worktreeRoot } : {}),
  };
}

/** Where the `.git` file of a linked worktree points; `undefined` when there is no such file. */
async function gitFileOf(folder: string): Promise<string | undefined> {
  try {
    const text = await fs.promises.readFile(path.join(folder, '.git'), 'utf8');
    return /^gitdir:\s*(.+?)\s*$/m.exec(text)?.[1];
  } catch {
    return undefined;
  }
}

/** For a line the user copies. Double quotes work in every shell, for a path with nothing in it that a shell reads. */
const quoted = (p: string): string => {
  if (/^[\p{L}\p{N} _.:/\\()+~-]+$/u.test(p)) return `"${p}"`;
  return resumeShellFor(process.platform) === 'powershell' ? quotePowerShell(p) : quotePosix(p);
};

export class MovedFolders {
  /** folders whose repository was read in this run of the app */
  private readonly marks = new Map<string, Promise<RepoMark | undefined>>();

  constructor(private readonly deps: MovedFolderDeps) {}

  /** A card's session began in `folder`: remember which repository that is. Never throws, never waited for. */
  noteStarted(cardId: string, folder: string): void {
    void (async () => {
      const key = pathKey(folder);
      let mark = this.marks.get(key);
      if (!mark) this.marks.set(key, (mark = this.deps.git.repoMark(folder, GIT_BUDGET_MS)));
      const now = await mark;
      const card = this.deps.cards.list().find((c) => c.id === cardId);
      if (!now || !card || pathKey(card.identity.folder) !== key) return;
      // what could not be read this time is still what it was
      const next = { ...repoMarkOf(card.repoMark), ...now };
      if (JSON.stringify(next) !== JSON.stringify(card.repoMark)) this.deps.cards.upsert({ ...card, repoMark: next });
    })().catch((err: unknown) =>
      this.deps.log.warn('could not read which repository a session works in', { cardId, error: errorText(err) })
    );
  }

  async look(raw: unknown): Promise<MovedFolderLookResult> {
    return this.guarded('sessions:movedFolderLook', async () => {
      const at = await this.find(raw);
      if ('reason' in at) return at;
      const otherProject = await this.otherProject(at);
      const ai = at.card?.identity.providerId ?? '';
      return {
        ok: true,
        from: at.from,
        to: at.to,
        others: at.others.map(({ card }) => ({
          cardId: card.id,
          title: card.identity.title,
          conversation: this.conversation(card).state,
        })),
        stay: at.stay.map((c) => c.identity.title),
        ...(otherProject ? { otherProject } : {}),
        conversation: this.conversation(at.card).state,
        aiName: this.deps.providerName(ai) ?? ai,
      };
    });
  }

  async move(raw: unknown): Promise<MovedFolderMoveResult> {
    return this.guarded('sessions:movedFolderMove', async () => {
      const wanted = (raw as { others?: unknown } | null)?.others;
      if (!Array.isArray(wanted) || wanted.length > MAX_OTHERS) return refuse('bad-request');
      const at = await this.find(raw);
      if ('reason' in at) return at;
      const notes: MovedNote[] = [];
      try {
        await this.moveRepositories(at, (await this.otherProject(at)) !== undefined, notes);
      } catch (err) {
        // the cards still go: a session in the right folder is what was asked for
        this.deps.log.error('moving a project record to its new folder threw', { error: errorText(err) });
      }

      // from here on nothing waits, so nothing can change in between
      const go = [
        ...(at.card ? [{ id: at.cardId, to: at.to }] : []),
        ...at.others.filter((o) => wanted.includes(o.card.id)).map((o) => ({ id: o.card.id, to: o.to })),
      ];
      const moved: { cardId: string; folder: string }[] = at.card ? [] : [{ cardId: at.cardId, folder: at.to }];
      const was = new Map<string, string>();
      for (const { id, to } of go) {
        const card = this.deps.cards.list().find((c) => c.id === id);
        if (!card || !isInside(card.identity.folder, at.from) || this.deps.running(id)) continue;
        this.deps.cards.upsert(
          cardInNewFolder(card, to, {
            from: at.from,
            filed: this.conversation(card).folder,
            isDirectory: isDirectorySync,
          })
        );
        moved.push({ cardId: id, folder: to });
        was.set(id, card.identity.folder);
      }
      if (!moved.some((m) => m.cardId === at.cardId)) return refuse('running');
      const where = (p: string): string | undefined => {
        const to = mapInto(p, at.from, at.to);
        return to !== undefined && isDirectorySync(to) ? to : undefined;
      };
      this.deps.movePins(where);
      this.deps.movePmJobs(was, where);
      this.deps.cards.saveNow?.();
      this.deps.changed();
      this.deps.log.info('cards moved to their new folder', {
        cardId: at.cardId,
        from: at.from,
        to: at.to,
        cards: moved.length,
        notes: notes.map((n) => n.kind).join(',') || undefined,
      });
      return { ok: true, moved, notes };
    });
  }

  // ── what is asked about ────────────────────────────────────────────────────

  /** Everything both calls check: untrusted input (§5.29), and the disk as it is now. */
  private async find(raw: unknown): Promise<Found | { ok: false; reason: MovedFolderRefusal }> {
    const { cardId, folder, to } = (raw ?? {}) as Record<string, unknown>;
    if (typeof cardId !== 'string' || cardId === '' || cardId.length > 200) return refuse('bad-request');
    if (!isPlausibleFolder(to) || !isPlausibleFolder(folder)) return refuse('bad-request');
    const all = this.deps.cards.list();
    const card = all.find((c) => c.id === cardId);
    const from = card?.identity.folder ?? folder;
    if (folderState(from) === 'there') return refuse('not-missing');
    if (this.deps.running(cardId)) return refuse('running');
    if (!(await isDirectory(to))) return refuse('no-folder');
    try {
      await (await fs.promises.opendir(to)).close();
    } catch {
      return refuse('cannot-open');
    }
    const others: Found['others'] = [];
    const stay: PersistedSession[] = [];
    for (const c of all) {
      if (c.id === cardId || !isInside(c.identity.folder, from) || this.deps.running(c.id)) continue;
      const place = mapInto(c.identity.folder, from, to);
      if (place !== undefined && (await isDirectory(place))) others.push({ card: c, to: place });
      else stay.push(c);
    }
    return { card, cardId, from, to, others, stay };
  }

  private async otherProject(at: Found): Promise<OtherProject | undefined> {
    const was = repoMarkOf(at.card?.repoMark);
    if (!was) return undefined;
    return otherProjectOf(was, await this.deps.git.repoMark(at.to, GIT_BUDGET_MS).catch(() => undefined));
  }

  /** Can its AI open its conversation from another folder, and where is it filed? */
  private conversation(card: PersistedSession | undefined): { state: MovedConversation; folder?: string } {
    if (!card || resumeCandidates(card).length === 0) return { state: 'none' };
    try {
      const caps = this.deps.capabilitiesOf(card.identity.providerId);
      if (!caps?.resume) return { state: 'starts-new' };
      const { resume, transcripts } = caps;
      const found = findConversation(card, {
        canResume: (q) => resume.canResume(q),
        ...(resume.locate ? { locate: (q) => resume.locate!(q) } : {}),
        projectsRoot: transcripts?.projectsRoot(),
      });
      if (!found) return { state: 'none' };
      return { state: resume.fromAnyFolder ? 'goes-on' : 'may-start-new', folder: found.folder };
    } catch (err) {
      this.deps.log.warn('could not ask an AI about a conversation', { cardId: card.id, error: errorText(err) });
      return { state: 'may-start-new' };
    }
  }

  // ── the repository: git's links, and the project record ────────────────────

  private async moveRepositories(at: Found, otherProject: boolean, notes: MovedNote[]): Promise<void> {
    // git is never run on a network share here, as for every project
    if (!isAbsoluteLocal(at.to)) return;
    const { git } = this.deps;
    const roots: Root[] = [];
    const add = (r: Root): void => {
      if (folderState(r.old) !== 'there' && !roots.some((x) => pathKey(x.old) === pathKey(r.old))) roots.push(r);
    };
    const top = await git.root(at.to, GIT_BUDGET_MS);
    if (top) {
      // git spells the path its own way; `to` is the user's
      const now = samePlace(top, at.to) ? at.to : path.normalize(top);
      const old = oldRootOf(at.from, at.to, now);
      if (old !== undefined) add({ old, now });
    } else if (await gitFileOf(at.to)) add({ old: at.from, now: at.to });
    // projects below a folder that is no repository itself
    for (const p of this.deps.projects.list()) {
      const now = mapInto(p.primaryPath, at.from, at.to);
      if (now !== undefined && (await isDirectory(now))) add({ old: p.primaryPath, now });
    }
    for (const root of roots) await this.moveRepository(root, otherProject, notes);
  }

  private async moveRepository(root: Root, otherProject: boolean, notes: MovedNote[]): Promise<void> {
    const { git, projects, log } = this.deps;
    const listed = await git.worktreeList(root.now, GIT_BUDGET_MS);
    const commonDir = await git.commonDir(root.now, GIT_BUDGET_MS);
    if (!listed || !commonDir) {
      // a worktree whose main folder is not where it says: only from there can it be mended
      if (await gitFileOf(root.now)) notes.push({ kind: 'links-broken', command: `git worktree repair ${quoted(root.now)}` });
      return;
    }
    // the first one git names is the main folder, at the place it has now
    const isMain = listed[0] !== undefined && samePlace(listed[0].path, root.now);
    const before = projects.list();

    // ── git's links ──
    const moved: string[] = [];
    let broken = false;
    if (isMain) {
      for (const w of listed.slice(1)) {
        const now = mapInto(w.path, root.old, root.now);
        if (now !== undefined && (await isDirectory(now))) moved.push(now);
        const points = now === undefined ? await gitFileOf(w.path) : undefined;
        if (points !== undefined && isInside(points, root.old)) broken = true;
      }
      broken ||= moved.length > 0;
    } else broken = !listed.some((w) => samePlace(w.path, root.now));
    let links = true;
    if (broken) {
      const done = await this.deps.queue
        .run(commonDir, () => git.worktreeRepair(root.now, moved))
        .catch((err: unknown) => ({ ok: false, reason: errorText(err) }));
      links = done.ok;
      if (!done.ok) log.warn('git could not mend the links of a moved repository', { folder: root.now, reason: done.reason });
      notes.push(
        done.ok
          ? { kind: 'links-mended' }
          : {
              kind: 'links-broken',
              command: ['git worktree repair', ...moved.map(quoted)].join(' '),
              folder: root.now,
            }
      );
    }

    // ── the project's record ──
    if (!isMain) {
      const p = before.find((x) => pathKey(x.commonDir) === pathKey(commonDir));
      // not mended: git still has it at its old place, under its old name
      if (p && links) projects.upsert(projectInNewFolder(p, root, { primaryPath: p.primaryPath, commonDir: p.commonDir, links }));
      return;
    }
    const p = before.find((x) => samePlace(x.primaryPath, root.old));
    if (!p) return;
    const taken = before.find((x) => x.id !== p.id && pathKey(x.commonDir) === pathKey(commonDir));
    if (taken) return void notes.push({ kind: 'project-taken', name: p.name, other: taken.name });
    if (otherProject) return void notes.push({ kind: 'project-stays', name: p.name });
    projects.upsert(projectInNewFolder(p, root, { primaryPath: root.now, commonDir, links }));
  }

  private async guarded<T extends { ok: true }>(
    channel: string,
    run: () => Promise<T | { ok: false; reason: MovedFolderRefusal }>
  ): Promise<T | { ok: false; reason: MovedFolderRefusal }> {
    try {
      const r = await run();
      if (!r.ok) this.deps.log.warn(`${channel} refused: ${(r as { reason: string }).reason}`);
      return r;
    } catch (err) {
      this.deps.log.error(`${channel} threw`, { error: errorText(err) });
      return refuse('failed');
    }
  }
}

export function registerMovedFolderIpc(broker: IpcBroker, folders: MovedFolders): void {
  broker.handle('sessions:movedFolderLook', (_e, req: unknown) => folders.look(req));
  broker.handle('sessions:movedFolderMove', (_e, req: unknown) => folders.move(req));
}
