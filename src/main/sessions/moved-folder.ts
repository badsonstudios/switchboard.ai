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
//
// A pick can be a mistake, so nothing here takes a new place for granted. A
// worktree is at a new place when GIT'S OWN LINK in it says so, a project when
// its repository is shown to be the same one, or the user said it is. And until
// the card has started, the user can choose again: what moved is kept
// (`Kept`), and goes back before the next pick is carried out.
import fs from 'fs';
import path from 'path';
import { errorText } from '../../shared/error-text';
import {
  otherProjectOf,
  otherRemote,
  repoMarkOf,
  sameRepo,
  type MovedConversation,
  type MovedFolderLookResult,
  type MovedFolderMoveResult,
  type MovedFolderRefusal,
  type MovedFolderRefused,
  type MovedNote,
  type OtherProject,
  type RepoMark,
} from '../../shared/moved-folder';
import { isInside, pathKey, type ProjectRecord, type WorktreeInfo } from '../../shared/projects';
import type { ProviderCapabilities } from '../extensibility/contributions';
import type { RepoAt } from '../git/git-service';
import { isAbsoluteLocal } from '../git/worktree-git';
import type { IpcBroker } from '../ipc/broker';
import type { Logger } from '../log/logger';
import type { RepoGitQueue } from '../workspace/repo-git-queue';
import type { PersistedSession } from '../workspace/store';
import { longSpelling } from '../workspace/worktree-jobs';
import { folderState, isDirectory, isDirectorySync, mapInto, oldRootOf, placesAfter, whenDriveAnswers } from './folder-moves';
import { resumeCandidates } from './lineage';
import { findConversation, quotePosix, quotePowerShell, resumeShellFor } from './resume-command';
import { isPlausibleFolder, sanitizeWorkPlace } from './work-folder';

const GIT_BUDGET_MS = 5_000;
const MAX_OTHERS = 1_000;

/** Takes a change back. What it answers makes that change again, at once or not at all. */
type Undo = () => () => void;

export interface MovedFolderDeps {
  cards: { list(): PersistedSession[]; upsert(card: PersistedSession): void; saveNow?(): void };
  /** a process is running for this card */
  running(cardId: string): boolean;
  capabilitiesOf(providerId: string): ProviderCapabilities | undefined;
  providerName(providerId: string): string | undefined;
  git: {
    repoAt(folder: string, budgetMs?: number): Promise<RepoAt>;
    worktreeList(folder: string, budgetMs?: number): Promise<WorktreeInfo[] | null>;
    worktreeRepair(folder: string, moved?: readonly string[]): Promise<{ ok: boolean; reason?: string }>;
    repoMark(folder: string, budgetMs?: number): Promise<RepoMark | undefined>;
  };
  queue: RepoGitQueue;
  projects: { list(): ProjectRecord[]; upsert(p: ProjectRecord): boolean };
  /** answers the way back */
  movePins(where: (folder: string) => string | undefined): Undo;
  /**
   * `moved`: the cards, and the folder each was in. The folders in job records
   * that belong to them follow. Answers the way back.
   */
  movePmJobs(moved: ReadonlyMap<string, string>, where: (folder: string) => string | undefined): Undo;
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
  /** as they are, or as they were before the move that this pick replaces */
  cards: PersistedSession[];
  projects: ProjectRecord[];
  kept?: Kept;
}

/** Something that was in one place and is in another. */
interface Moved {
  old: string;
  now: string;
}

type CardPlace = Pick<PersistedSession, 'workFolder' | 'filedUnder' | 'repoMark'> & { folder: string };
type ProjectPlace = Pick<
  ProjectRecord,
  'primaryPath' | 'commonDir' | 'hiddenWorktrees' | 'made' | 'worktreeOrder' | 'purposes' | 'worktreeRoot'
>;

/** What a move changed, until the card it was made for has started. */
interface Kept {
  from: string;
  /** where it went: git's links name that place now */
  to: string;
  cards: Map<string, CardPlace>;
  projects: Map<string, ProjectPlace>;
  /** pins and PM jobs */
  back: Undo[];
  /** cards that have started in their new folder since: they stay there */
  started: Set<string>;
  /** repositories whose links were mended for it: a link to one of them may be taken away again */
  mended: string[];
}

/** One repository's worktrees: the ones at a new place, and the links to mend. */
interface Links {
  commonDir: string;
  trees: (Moved & { id: string })[];
  mend: string[];
  copies: { folder: string; original: string }[];
}

type Unread = Extract<RepoAt, { kind: 'unread' }>;
type OtherRemote = { was: string; now: string };

interface ProjectPlan {
  project: ProjectRecord;
  now?: string;
  commonDir?: string;
  worktreeRoot?: string;
  verdict: 'same' | 'unsure' | 'other' | 'nowhere' | 'taken' | 'unread';
  takenBy?: string;
  unread?: Unread;
  /** `same` by its history alone: the remote is another one */
  doubt?: OtherRemote;
}

interface Survey {
  otherProject?: OtherProject;
  plans: ProjectPlan[];
  links: Links[];
  /** the picked worktree, when the repository it belongs to was not found */
  lost?: string;
  /** git could not read the picked folder */
  unread?: Unread & { folder: string };
  /** the same repository by its history, with another remote: nothing certain */
  doubts: OtherRemote[];
  sure: boolean;
}

const refuse = (reason: MovedFolderRefusal, folder?: string): MovedFolderRefused => ({
  ok: false,
  reason,
  ...(folder !== undefined ? { folder } : {}),
});
const unreadNote = ({ folder, reason, command }: Unread & { folder: string }): MovedNote => ({
  kind: 'git-unread',
  folder,
  ...(reason ? { reason } : {}),
  ...(command ? { command } : {}),
});
/** For places that are there: what is gone, or on a drive that is, has no other spelling to ask the disk for. */
const there = async (p: string): Promise<boolean> => (await folderState(p)) === 'there';
const samePlace = async (a: string, b: string): Promise<boolean> => {
  if (pathKey(a) === pathKey(b)) return true;
  return (await there(a)) && (await there(b)) && pathKey(longSpelling(a)) === pathKey(longSpelling(b));
};

const placeOf = (c: PersistedSession): CardPlace => ({
  folder: c.identity.folder,
  workFolder: c.workFolder,
  filedUnder: c.filedUnder,
  repoMark: c.repoMark,
});
function cardAt(card: PersistedSession, at: CardPlace): PersistedSession {
  const { folder, workFolder, filedUnder, repoMark } = at;
  const rest = { ...card };
  delete rest.workFolder;
  delete rest.filedUnder;
  delete rest.repoMark;
  return {
    ...rest,
    identity: { ...card.identity, folder },
    ...(workFolder !== undefined ? { workFolder } : {}),
    ...(filedUnder !== undefined ? { filedUnder } : {}),
    ...(repoMark !== undefined ? { repoMark } : {}),
  };
}
const projectPlaceOf = ({
  primaryPath,
  commonDir,
  hiddenWorktrees,
  made,
  worktreeOrder,
  purposes,
  worktreeRoot,
}: ProjectRecord): ProjectPlace => ({ primaryPath, commonDir, hiddenWorktrees, made, worktreeOrder, purposes, worktreeRoot });

/**
 * The card as it is once its folder is `to`. Everything not named here stays.
 * `keepsWork`: the worktree its agent was in is there, and not in the old folder.
 */
export function cardInNewFolder(
  card: PersistedSession,
  to: string,
  at: { filed?: string; keepsWork: boolean }
): PersistedSession {
  const old = card.identity.folder;
  // a worktree inside the old folder has moved too, and the CLI does not find
  // its way back into it: it opens the conversation where it is started
  const work = card.workFolder;
  const keeps = work !== undefined && at.keepsWork;
  const filed = at.filed && !(keeps && pathKey(at.filed) === pathKey(work)) ? at.filed : undefined;
  return sanitizeWorkPlace({
    ...card,
    identity: { ...card.identity, folder: to },
    workFolder: keeps ? work : undefined,
    filedUnder: filed ?? card.filedUnder ?? (keeps ? undefined : work) ?? old,
  });
}

/**
 * A project's record after a move. `trees`: worktrees git has at a new place.
 * What is known of a worktree goes with it, and never onto one that is known
 * already. Every other name stays: it is what git still calls it.
 */
export function projectInNewFolder(
  p: ProjectRecord,
  trees: readonly Moved[],
  main?: Moved & { commonDir: string; worktreeRoot?: string }
): ProjectRecord {
  const moved = new Map([...trees, ...(main ? [main] : [])].map((t) => [pathKey(t.old), pathKey(t.now)]));
  const keys = (list: readonly string[]): string[] => {
    const known = new Set(list.map(pathKey));
    return list.flatMap((k) => {
      const now = moved.get(pathKey(k));
      return now === undefined ? [k] : known.has(now) ? [] : [now];
    });
  };
  const purposes = p.purposes && Object.entries(p.purposes);
  const named = new Set(purposes?.map(([k]) => pathKey(k)));
  return {
    ...p,
    hiddenWorktrees: keys(p.hiddenWorktrees),
    ...(p.made ? { made: keys(p.made) } : {}),
    ...(p.worktreeOrder ? { worktreeOrder: keys(p.worktreeOrder) } : {}),
    ...(purposes
      ? {
          purposes: Object.fromEntries(
            purposes.flatMap(([k, v]) => {
              const now = moved.get(pathKey(k));
              return now === undefined ? [[k, v]] : named.has(now) ? [] : [[now, v]];
            })
          ),
        }
      : {}),
    ...(main
      ? {
          primaryPath: main.now,
          commonDir: main.commonDir,
          ...(main.worktreeRoot !== undefined ? { worktreeRoot: main.worktreeRoot } : {}),
        }
      : {}),
  };
}

// ── git's own links, read from its files ─────────────────────────────────────
//
// A linked worktree has a `.git` FILE that names `<common dir>/worktrees/<id>`,
// and that directory has a `gitdir` file that names the worktree back. The two
// together say which worktree a folder is, also when neither works any more.

interface Link {
  id: string;
  /** `<common dir>/worktrees/<id>`, there or not */
  admin: string;
}

/** The link in a linked worktree; `undefined` for a main folder, a submodule and anything else. */
async function linkIn(folder: string): Promise<Link | undefined> {
  try {
    const text = await fs.promises.readFile(path.join(folder, '.git'), 'utf8');
    const points = /^gitdir:\s*(.+?)\s*$/m.exec(text)?.[1];
    if (points === undefined) return undefined;
    const admin = path.resolve(folder, points);
    return path.basename(path.dirname(admin)) === 'worktrees' ? { id: path.basename(admin), admin } : undefined;
  } catch {
    return undefined;
  }
}

/** Where a repository has its worktree `id`. */
async function registered(commonDir: string, id: string): Promise<string | undefined> {
  const admin = path.join(commonDir, 'worktrees', id);
  try {
    const text = (await fs.promises.readFile(path.join(admin, 'gitdir'), 'utf8')).trim();
    return text ? path.dirname(path.resolve(admin, text)) : undefined;
  } catch {
    return undefined;
  }
}

async function worktreesOf(commonDir: string): Promise<{ id: string; at: string }[]> {
  let ids: string[] = [];
  try {
    ids = await fs.promises.readdir(path.join(commonDir, 'worktrees'));
  } catch {
    // none
  }
  const out: { id: string; at: string }[] = [];
  for (const id of ids) {
    const at = await registered(commonDir, id);
    if (at !== undefined) out.push({ id, at });
  }
  return out;
}

const commonOf = (admin: string): string => path.dirname(path.dirname(admin));
/** The folder to run git in, and to name to the user, for a repository. */
const mainOf = (commonDir: string): string => (path.basename(commonDir) === '.git' ? path.dirname(commonDir) : commonDir);

/** The folder at or above `folder` that has a `.git`. */
async function topOf(folder: string): Promise<string | undefined> {
  for (let at = path.resolve(folder); ; at = path.dirname(at)) {
    if (await there(path.join(at, '.git'))) return at;
    if (path.dirname(at) === at) return undefined;
  }
}

/** For a line the user copies. Double quotes work in every shell, for a path with nothing in it that a shell reads. */
const quoted = (p: string): string => {
  if (/^[\p{L}\p{N} _.:/\\()+~-]+$/u.test(p)) return `"${p}"`;
  return resumeShellFor(process.platform) === 'powershell' ? quotePowerShell(p) : quotePosix(p);
};

export class MovedFolders {
  /** folders whose repository is being read just now */
  private readonly marks = new Map<string, Promise<RepoMark | undefined>>();
  /** by the card the move was made for */
  private readonly kept = new Map<string, Kept>();

  constructor(private readonly deps: MovedFolderDeps) {}

  /**
   * A card's session began in `folder`: remember which repository that is, read
   * now, because a remote can be renamed while the app runs. Never throws,
   * never waited for.
   */
  noteStarted(cardId: string, folder: string): void {
    // it is at work there now, so there is no way back from here
    this.kept.delete(cardId);
    for (const k of this.kept.values()) k.started.add(cardId);
    void (async () => {
      const key = pathKey(folder);
      let mark = this.marks.get(key);
      if (!mark) {
        mark = this.deps.git.repoMark(folder, GIT_BUDGET_MS).finally(() => this.marks.delete(key));
        this.marks.set(key, mark);
      }
      const now = await mark;
      const card = this.deps.cards.list().find((c) => c.id === cardId);
      if (!now || !card || pathKey(card.identity.folder) !== key) return;
      const was = repoMarkOf(card.repoMark);
      // what could not be read this time is still what it was, in the same repository
      const next = was && !otherProjectOf(was, now) ? { ...was, ...now } : now;
      if (JSON.stringify(next) !== JSON.stringify(card.repoMark)) this.deps.cards.upsert({ ...card, repoMark: next });
    })().catch((err: unknown) =>
      this.deps.log.warn('could not read which repository a session works in', { cardId, error: errorText(err) })
    );
  }

  async look(raw: unknown): Promise<MovedFolderLookResult> {
    return this.guarded('sessions:movedFolderLook', async () => {
      const at = await this.find(raw);
      if ('reason' in at) return at;
      const ai = at.card?.identity.providerId ?? '';
      const aiName = this.deps.providerName(ai) ?? ai;
      // back to where all of it was: there is nothing to ask
      if (at.kept && (await samePlace(at.to, at.from))) {
        return { ok: true, from: at.from, to: at.to, others: [], stay: [], projects: [], conversation: 'goes-on', aiName };
      }
      const { otherProject, plans } = await this.survey(at);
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
        projects: plans.flatMap(({ verdict, project: p, now }) =>
          verdict === 'unsure' && now !== undefined ? [{ id: p.id, name: p.name, from: p.primaryPath, to: now }] : []
        ),
        conversation: this.conversation(at.card).state,
        aiName,
      };
    });
  }

  async move(raw: unknown): Promise<MovedFolderMoveResult> {
    return this.guarded('sessions:movedFolderMove', async () => {
      const { others: wanted, projects: agreed = [] } = (raw ?? {}) as { others?: unknown; projects?: unknown };
      if (!Array.isArray(wanted) || wanted.length > MAX_OTHERS) return refuse('bad-request');
      if (!Array.isArray(agreed) || agreed.length > MAX_OTHERS) return refuse('bad-request');
      const at = await this.find(raw);
      if ('reason' in at) return at;
      const found = await this.survey(at);
      const notes: MovedNote[] = [];
      const trees = await this.mend(found, notes);
      const mended = [
        ...(at.kept?.mended ?? []),
        ...trees.filter((l) => l.mend.length > 0).map((l) => l.commonDir),
      ];
      if (at.kept && (await samePlace(at.to, at.from))) return this.goBack(at, at.kept, found, notes, mended);
      const others = at.others.filter((o) => wanted.includes(o.card.id));
      const go = [...(at.card ? [{ card: at.card, to: at.to }] : []), ...others];
      const keepsWork = new Set<string>();
      for (const { card: c } of go) {
        if (c.workFolder && !isInside(c.workFolder, at.from) && (await isDirectory(c.workFolder))) keepsWork.add(c.id);
      }
      const projects = this.projectsAfter(at, found, trees, agreed, notes);
      if (at.others.length === 0 && at.stay.length > 0) {
        notes.push({ kind: 'sessions-stay', titles: at.stay.map((c) => c.identity.title) });
      }

      // From here on nothing waits, so nothing can change in between: all of it
      // is written, or none.
      if (this.deps.running(at.cardId)) return refuse('running');
      const open = new Set(this.deps.cards.list().map((c) => c.id));
      if (at.card && !open.has(at.cardId)) return refuse('bad-request');
      const cards = go.flatMap(({ card: { id }, to }) => {
        const card = at.cards.find((c) => c.id === id);
        if (!card || !open.has(id) || this.deps.running(id)) return [];
        const next = cardInNewFolder(card, to, { filed: this.conversation(card).folder, keepsWork: keepsWork.has(id) });
        // another repository: what is remembered of the old one is not true of it
        return [found.otherProject && id === at.cardId ? { ...next, repoMark: undefined } : next];
      });
      const was = new Map(cards.map((c) => [c.id, at.cards.find((x) => x.id === c.id)!.identity.folder]));
      const treeAt = trees.flatMap((l) => l.trees);
      const where = (p: string): string | undefined => {
        const t = treeAt.find((x) => isInside(p, x.old));
        const to = mapInto(p, at.from, at.to) ?? (t ? mapInto(p, t.old, t.now) : undefined);
        return to !== undefined && isDirectorySync(to) ? to : undefined;
      };
      this.write(at, cards, projects, [() => this.deps.movePins(where), () => this.deps.movePmJobs(was, where)], mended);
      const moved = [
        ...(at.card ? [] : [{ cardId: at.cardId, folder: at.to }]),
        ...cards.map((c) => ({ cardId: c.id, folder: c.identity.folder })),
      ];
      this.deps.log.info('cards moved to their new folder', {
        cardId: at.cardId,
        from: at.from,
        to: at.to,
        cards: moved.length,
        again: at.kept !== undefined || undefined,
        notes: notes.map((n) => n.kind).join(',') || undefined,
      });
      return { ok: true, moved, notes, sure: found.sure };
    });
  }

  // ── writing it down ────────────────────────────────────────────────────────

  /**
   * All of a move, or none of it: when a part of it throws, the parts before it
   * are taken back. Only places are written, onto the records as they are now:
   * git took its time, and a card can have a new name since.
   */
  private write(
    at: Found,
    cards: PersistedSession[],
    projects: ProjectRecord[],
    rest: readonly (() => Undo)[],
    mended: string[]
  ): void {
    const { deps } = this;
    const kept: Kept = {
      from: at.from,
      to: at.to,
      cards: new Map(cards.map((c) => [c.id, placeOf(at.cards.find((x) => x.id === c.id)!)])),
      projects: new Map(projects.map((p) => [p.id, projectPlaceOf(at.projects.find((x) => x.id === p.id)!)])),
      back: [],
      started: new Set(),
      mended: [...new Set(mended)],
    };
    const cardsNow = deps.cards.list();
    const projectsNow = deps.projects.list();
    // what puts back what is no record of a card or a project
    const undo: (() => void)[] = [];
    try {
      if (at.kept) this.restore(at.kept, undo);
      for (const c of deps.cards.list()) {
        const next = cards.find((x) => x.id === c.id);
        if (next) deps.cards.upsert(cardAt(c, placeOf(next)));
      }
      for (const p of deps.projects.list()) {
        const next = projects.find((x) => x.id === p.id);
        if (next) deps.projects.upsert({ ...p, ...projectPlaceOf(next) });
      }
      for (const part of rest) {
        const back = part();
        kept.back.push(back);
        undo.push(back);
      }
    } catch (err) {
      const touched = (id: string): boolean => kept.cards.has(id) || (at.kept?.cards.has(id) ?? false);
      for (const c of cardsNow) if (touched(c.id)) deps.cards.upsert(c);
      for (const p of projectsNow) if (kept.projects.has(p.id) || at.kept?.projects.has(p.id)) deps.projects.upsert(p);
      for (const back of undo.reverse()) back();
      throw err;
    }
    this.kept.set(at.cardId, kept);
    deps.cards.saveNow?.();
    deps.changed();
  }

  /**
   * Everything an earlier pick moved is where it was, except a card that has
   * started there since. `again` gets what makes that pick's changes once more.
   */
  private restore(kept: Kept, again: (() => void)[]): void {
    const { cards, projects } = this.deps;
    for (const c of cards.list()) {
      const place = kept.cards.get(c.id);
      if (place && !kept.started.has(c.id) && !this.deps.running(c.id)) cards.upsert(cardAt(c, place));
    }
    for (const p of projects.list()) {
      const place = kept.projects.get(p.id);
      if (place) projects.upsert({ ...p, ...place });
    }
    for (const undo of kept.back) again.push(undo());
  }

  /**
   * The user picked the folder all of it came from. The records go back as they
   * were. Git's links were mended for the pick before, so they are followed as
   * for any other place.
   */
  private goBack(at: Found, kept: Kept, found: Survey, notes: MovedNote[], mended: string[]): MovedFolderMoveResult {
    if (this.deps.running(at.cardId)) return refuse('running');
    if (found.unread) notes.push(unreadNote(found.unread));
    this.write(at, [], [], [], mended);
    const ids = [...kept.cards.keys()].filter((id) => !kept.started.has(id));
    this.deps.log.info('cards moved back to their old folder', {
      cardId: at.cardId,
      from: kept.to,
      to: at.from,
      notes: notes.map((n) => n.kind).join(',') || undefined,
    });
    return {
      ok: true,
      moved: [...new Set([at.cardId, ...ids])].map((cardId) => ({
        cardId,
        folder: kept.cards.get(cardId)?.folder ?? at.from,
      })),
      notes,
      sure: true,
    };
  }

  // ── what is asked about ────────────────────────────────────────────────────

  /** Everything both calls check: untrusted input (§5.29), and the disk as it is now. */
  private async find(raw: unknown): Promise<Found | MovedFolderRefused> {
    const { cardId, folder, to, again } = (raw ?? {}) as Record<string, unknown>;
    if (typeof cardId !== 'string' || cardId === '' || cardId.length > 200) return refuse('bad-request');
    if (!isPlausibleFolder(to) || !isPlausibleFolder(folder)) return refuse('bad-request');
    const kept = again === true ? this.kept.get(cardId) : undefined;
    const movable = (id: string): boolean => !kept?.started.has(id) && !this.deps.running(id);
    const cards = this.deps.cards.list().map((c) => {
      const place = kept?.cards.get(c.id);
      return place && movable(c.id) ? cardAt(c, place) : c;
    });
    const projects = this.deps.projects.list().map((p) => ({ ...p, ...kept?.projects.get(p.id) }));
    const card = cards.find((c) => c.id === cardId);
    const from = kept?.from ?? card?.identity.folder ?? folder;
    if (this.deps.running(cardId)) return refuse('running');
    if (!kept && (await there(from))) {
      // its record went along with another card, and its panel was not told yet
      const along = pathKey(folder) !== pathKey(from) && !(await there(folder));
      return along ? refuse('moved-along', from) : refuse('not-missing');
    }
    if (!(await isDirectory(to))) return refuse('no-folder');
    try {
      await (await fs.promises.opendir(to)).close();
    } catch {
      return refuse('cannot-open');
    }
    const others: Found['others'] = [];
    const stay: PersistedSession[] = [];
    for (const c of cards) {
      if (c.id === cardId || !isInside(c.identity.folder, from) || this.deps.running(c.id)) continue;
      const place = mapInto(c.identity.folder, from, to);
      if (place !== undefined && (await isDirectory(place))) others.push({ card: c, to: place });
      else stay.push(c);
    }
    return { card, cardId, from, to, others, stay, cards, projects, ...(kept ? { kept } : {}) };
  }

  /** What is at the new place, and what it is to the old one. Changes nothing. */
  private async survey(at: Found): Promise<Survey> {
    const { git } = this.deps;
    const { to, projects } = at;
    // the disk's own spelling, as git writes it; only a drive that answers can say it
    const state = await folderState(at.from);
    const from = state === 'gone' || state === 'there' ? longSpelling(at.from) : at.from;
    // git is never run on a network share here, as for every project
    const local = isAbsoluteLocal(to);
    const top = local ? await topOf(to) : undefined;
    const link = top !== undefined ? await linkIn(top) : undefined;
    let repo: RepoAt = local
      ? await git.repoAt(to, GIT_BUDGET_MS)
      : { kind: 'unread', reason: '' };
    // git's links were mended for the pick before this one, so they name that place
    const ways: Moved[] = [{ old: from, now: to }, ...(at.kept ? [{ old: at.kept.to, now: to }] : [])];

    // ── a worktree: which repository's? ──
    let commonDir = repo.kind === 'repo' ? repo.commonDir : undefined;
    let lost: string | undefined;
    let proven = false;
    if (top !== undefined && link && !(await there(link.admin))) {
      const tops = [top, ...ways.map((w) => oldRootOf(w.old, to, top))];
      const places = [
        ...projects.map((p) => p.commonDir),
        ...ways.flatMap((w) => placesAfter(commonOf(link.admin), w.old, w.now)),
      ];
      commonDir = undefined;
      for (const c of places) {
        const had = isAbsoluteLocal(c) && (await isDirectory(c)) ? await registered(c, link.id) : undefined;
        if (had !== undefined && tops.some((p) => p !== undefined && pathKey(p) === pathKey(had))) {
          commonDir = c;
          break;
        }
      }
      if (commonDir === undefined) lost = top;
      else {
        repo = { kind: 'repo', commonDir };
        proven = true;
      }
    }

    const nowMark = commonDir !== undefined ? await git.repoMark(proven ? mainOf(commonDir) : to, GIT_BUDGET_MS) : undefined;

    // ── the projects whose main folder is gone with it ──
    const plans: ProjectPlan[] = [];
    let wasProject = false;
    for (const p of projects) {
      const oldCommon = link ? commonOf(link.admin) : undefined;
      let now: string | undefined;
      if (isInside(p.primaryPath, from)) now = mapInto(p.primaryPath, from, to);
      else if (isInside(from, p.primaryPath)) {
        const rest = path.relative(p.primaryPath, from).split(path.sep);
        const tail = path.resolve(to).split(path.sep).slice(-rest.length);
        if (pathKey(rest.join('/')) === pathKey(tail.join('/'))) now = path.resolve(to, ...rest.map(() => '..'));
      } else if (proven && oldCommon !== undefined && pathKey(p.commonDir) === pathKey(oldCommon)) now = mainOf(commonDir!);
      else continue;
      if (await there(p.primaryPath)) continue;
      if (isInside(from, p.primaryPath)) wasProject = true;
      plans.push(await this.planOf(p, now, { at, from, commonDir, nowMark, proven }));
    }

    // ── a worktree of a project that is still where it was ──
    let owner: ProjectRecord | undefined;
    if (plans.length === 0) {
      for (const p of projects) {
        if (!isAbsoluteLocal(p.commonDir) || !(await isDirectory(p.commonDir))) continue;
        const keys = [...(p.made ?? []), ...Object.keys(p.purposes ?? {}), ...(p.worktreeOrder ?? [])];
        const trees = [...keys, ...(await worktreesOf(p.commonDir)).map((w) => w.at)];
        if (trees.some((t) => pathKey(t) !== pathKey(p.primaryPath) && isInside(from, t))) owner = p;
        if (owner) break;
      }
    }
    const stillOwn = owner !== undefined && commonDir !== undefined && (await samePlace(owner.commonDir, commonDir));
    let was = repoMarkOf(at.card?.repoMark);
    if (!was && owner && !stillOwn) was = await git.repoMark(owner.primaryPath, GIT_BUDGET_MS).catch(() => undefined);

    const known = was !== undefined || wasProject || owner !== undefined;
    const otherProject: OtherProject | undefined =
      repo.kind === 'none' && known ? { by: 'none' } : stillOwn || proven ? undefined : otherProjectOf(was, nowMark);

    // ── the links ──
    const links: Links[] = [];
    if (!otherProject) {
      const dirs = [commonDir, ...plans.map((p) => (p.verdict === 'same' || p.verdict === 'unsure' ? p.commonDir : undefined))];
      for (const c of dirs) {
        if (c === undefined || links.some((l) => pathKey(l.commonDir) === pathKey(c))) continue;
        const picked = top !== undefined && link && c === commonDir ? { id: link.id, top } : undefined;
        links.push(await this.linksOf(c, ways, picked, at.kept));
      }
    }
    const hasMoved = links.some((l) => l.trees.some((t) => isInside(from, t.old)));
    // git's own links show it: a worktree that was in the old folder, or around it, is one of this repository
    const shown = (c: string): boolean =>
      links.some(
        (l) => pathKey(l.commonDir) === pathKey(c) && l.trees.some((t) => isInside(from, t.old) || isInside(t.old, from))
      );
    const doubts = plans.flatMap((p) => (p.doubt && !shown(p.commonDir!) ? [p.doubt] : []));
    const mine = commonDir;
    if (mine !== undefined && !otherProject && !stillOwn && !proven && doubts.length === 0 && sameRepo(was, nowMark)) {
      const settled = plans.some((p) => p.verdict === 'same' && !p.doubt && pathKey(p.commonDir!) === pathKey(mine));
      const other = settled || shown(mine) ? undefined : otherRemote(was, nowMark);
      if (other) doubts.push(other);
    }
    // another worktree of the same repository is the same project, and yet not its folder
    const elsewhere = link !== undefined && !hasMoved;
    return {
      ...(otherProject ? { otherProject } : {}),
      plans,
      links,
      ...(lost !== undefined ? { lost } : {}),
      ...(repo.kind === 'unread' && lost === undefined && local ? { unread: { ...repo, folder: to } } : {}),
      doubts,
      sure:
        !otherProject &&
        !elsewhere &&
        doubts.length === 0 &&
        (hasMoved ||
          sameRepo(was, nowMark) ||
          plans.some((p) => p.verdict === 'same' && p.now !== undefined && isInside(to, p.now))),
    };
  }

  /** A project whose main folder is gone: is its repository at `now`? */
  private async planOf(
    project: ProjectRecord,
    now: string | undefined,
    ctx: { at: Found; from: string; commonDir?: string; nowMark?: RepoMark; proven: boolean }
  ): Promise<ProjectPlan> {
    const { git } = this.deps;
    if (now === undefined || !(await isDirectory(now))) return { project, verdict: 'nowhere' };
    if (!isAbsoluteLocal(now)) return { project, now, verdict: 'unread', unread: { kind: 'unread', reason: '' } };
    const repo = await git.repoAt(now, GIT_BUDGET_MS);
    if (repo.kind === 'unread') return { project, now, verdict: 'unread', unread: repo };
    const listed = repo.kind === 'repo' ? await git.worktreeList(now, GIT_BUDGET_MS) : null;
    // the first one git names is the main folder, at the place it has now
    if (repo.kind === 'none' || !listed?.[0] || !(await samePlace(listed[0].path, now))) return { project, verdict: 'nowhere' };
    const { commonDir } = repo;
    const taken = ctx.at.projects.find((x) => x.id !== project.id && pathKey(x.commonDir) === pathKey(commonDir));
    if (taken) return { project, verdict: 'taken', takenBy: taken.name };

    // the same repository: one of its worktrees is one this project knows, or a
    // session that worked in it knows its origin or its first commit
    const keys = new Set(
      [...(project.made ?? []), ...Object.keys(project.purposes ?? {}), ...(project.worktreeOrder ?? []), ...project.hiddenWorktrees]
        .map(pathKey)
        .filter((k) => k !== pathKey(project.primaryPath))
    );
    const mine = ctx.commonDir !== undefined && pathKey(ctx.commonDir) === pathKey(commonDir);
    const mark = mine && ctx.nowMark ? ctx.nowMark : await git.repoMark(now, GIT_BUDGET_MS);
    const said = ctx.at.cards.flatMap((c) => {
      const m = isInside(c.identity.folder, project.primaryPath) ? repoMarkOf(c.repoMark) : undefined;
      // one in a part of it may have been in a repository of its own in there
      const whole = pathKey(c.identity.folder) === pathKey(project.primaryPath) || (mine && c.id === ctx.at.cardId);
      return m ? [{ same: sameRepo(m, mark), remote: otherRemote(m, mark), other: whole && otherProjectOf(m, mark) !== undefined }] : [];
    });
    const certain =
      (ctx.proven && mine) ||
      said.some((x) => x.same && !x.remote) ||
      (await worktreesOf(commonDir)).some((w) => keys.has(pathKey(w.at)));
    const likely = said.find((x) => x.same);
    let worktreeRoot: string | undefined;
    if (project.worktreeRoot && !(await there(project.worktreeRoot))) {
      for (const p of placesAfter(project.worktreeRoot, project.primaryPath, now)) {
        if (worktreeRoot === undefined && (await isDirectory(p))) worktreeRoot = p;
      }
    }
    return {
      project,
      now,
      commonDir,
      ...(worktreeRoot !== undefined ? { worktreeRoot } : {}),
      verdict: certain || likely ? 'same' : said.some((x) => x.other) ? 'other' : 'unsure',
      ...(!certain && likely?.remote ? { doubt: likely.remote } : {}),
    };
  }

  /**
   * Which worktrees of a repository are at a new place, and which links are
   * dead. `picked`: the worktree the user pointed at. A link that leads to a
   * repository that is THERE is left alone: then this is a copy. `kept`: the
   * pick before this one, whose links may be taken away again.
   */
  private async linksOf(
    commonDir: string,
    ways: readonly Moved[],
    picked: { id: string; top: string } | undefined,
    kept: Kept | undefined
  ): Promise<Links> {
    const out: Links = { commonDir, trees: [], mend: [], copies: [] };
    const all = await worktreesOf(commonDir);
    const listed = new Set(all.map((w) => pathKey(w.at)));
    for (const { id, at } of all) {
      const admin = path.join(commonDir, 'worktrees', id);
      const ours = async (link: Link): Promise<'yes' | 'dead' | 'elsewhere'> => {
        if (!(await there(link.admin))) return 'dead';
        if (await samePlace(link.admin, admin)) return 'yes';
        return kept?.mended.some((c) => pathKey(c) === pathKey(commonOf(link.admin))) ? 'dead' : 'elsewhere';
      };
      if (await there(at)) {
        const link = await linkIn(at);
        const state = link ? await ours(link) : 'yes';
        if (state === 'dead') out.mend.push(at);
        else if (state === 'elsewhere') {
          out.copies.push({ folder: mainOf(commonDir), original: mainOf(commonOf(link!.admin)) });
        } else if (picked?.id === id && !(await samePlace(picked.top, at))) {
          out.copies.push({ folder: picked.top, original: at });
        }
        continue;
      }
      const places = ways.flatMap((w) => placesAfter(at, w.old, w.now));
      for (const place of [...(picked?.id === id ? [picked.top] : []), ...places]) {
        const link = listed.has(pathKey(place)) ? undefined : await linkIn(place);
        if (link?.id !== id) continue;
        if ((await ours(link)) === 'elsewhere') {
          out.copies.push({ folder: mainOf(commonDir), original: mainOf(commonOf(link.admin)) });
        } else {
          out.mend.push(place);
          // the records know it by the name it had before the first pick
          const names = [at, ...(kept ? placesAfter(at, kept.to, kept.from) : [])];
          out.trees.push(...names.map((old) => ({ id, old, now: place })));
        }
        break;
      }
    }
    return out;
  }

  // ── doing it ───────────────────────────────────────────────────────────────

  /** Has git mend what is dead, and answers only what git then has at its new place. */
  private async mend(found: Survey, notes: MovedNote[]): Promise<Links[]> {
    const { git, queue, log } = this.deps;
    const out: Links[] = [];
    const say = (n: MovedNote): void => {
      if (!notes.some((x) => JSON.stringify(x) === JSON.stringify(n))) notes.push(n);
    };
    for (const l of found.links) {
      for (const c of l.copies) say({ kind: 'copy', ...c });
      if (l.mend.length === 0) {
        out.push(l);
        continue;
      }
      const main = mainOf(l.commonDir);
      const done = await queue
        .run(l.commonDir, () => git.worktreeRepair(main, l.mend))
        .catch((err: unknown) => ({ ok: false, reason: errorText(err) }));
      const trees: Links['trees'] = [];
      for (const t of l.trees) {
        const at = await registered(l.commonDir, t.id);
        if (at !== undefined && (await samePlace(at, t.now))) trees.push(t);
      }
      out.push({ ...l, trees });
      if (done.ok && trees.length === l.trees.length) say({ kind: 'links-mended' });
      else {
        log.warn('git could not mend the links of a moved repository', { folder: main, reason: done.reason });
        say({ kind: 'links-broken', command: ['git worktree repair', ...l.mend.map(quoted)].join(' '), folder: main });
      }
    }
    for (const d of found.doubts) say({ kind: 'other-remote', ...d });
    if (found.lost !== undefined) say({ kind: 'links-broken', command: `git worktree repair ${quoted(found.lost)}` });
    return out;
  }

  /** The records that change, and a word about every project that does not go. */
  private projectsAfter(
    at: Found,
    found: Survey,
    links: readonly Links[],
    agreed: readonly unknown[],
    notes: MovedNote[]
  ): ProjectRecord[] {
    const out: ProjectRecord[] = [];
    let named = false;
    for (const { project: p, now, commonDir, verdict, takenBy, unread, worktreeRoot } of found.plans) {
      if (verdict === 'taken') notes.push({ kind: 'project-taken', name: p.name, other: takenBy! });
      else if (verdict === 'unread') {
        named = true;
        const { reason, command } = unread!;
        notes.push({
          kind: 'git-unread',
          folder: now!,
          name: p.name,
          ...(reason ? { reason } : {}),
          ...(command ? { command } : {}),
        });
      } else if (verdict === 'same' || (verdict === 'unsure' && agreed.includes(p.id) && !found.otherProject)) {
        const trees = links.find((l) => pathKey(l.commonDir) === pathKey(commonDir!))?.trees ?? [];
        out.push(projectInNewFolder(p, trees, { old: p.primaryPath, now: now!, commonDir: commonDir!, worktreeRoot }));
      } else notes.push({ kind: 'project-stays', name: p.name });
    }
    if (found.unread && !named) notes.push(unreadNote(found.unread));
    // a worktree that moved, of a project that did not
    for (const l of links) {
      if (l.trees.length === 0) continue;
      const p = at.projects.find((x) => pathKey(x.commonDir) === pathKey(l.commonDir));
      if (p && !out.some((x) => x.id === p.id)) out.push(projectInNewFolder(p, l.trees));
    }
    return out;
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

  private async guarded<T extends { ok: true }>(
    channel: string,
    run: () => Promise<T | MovedFolderRefused>
  ): Promise<T | MovedFolderRefused> {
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
  broker.handle('sessions:driveAnswers', (_e, folder: unknown) =>
    isPlausibleFolder(folder) ? whenDriveAnswers(folder) : ('no-answer' as const)
  );
}
