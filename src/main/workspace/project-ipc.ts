// Projects IPC (E42 step 1, #1637). CRUD over the store's project records, plus
// the two git READS the project card and the Open project dialog need.
//
// Step 2 (#1506) adds making a worktree (the build itself is
// `worktree-jobs.ts`), the project settings that feed it, the app-wide
// worktree folder, and the read the busy-folder prompt needs. Step 3 (#1638)
// adds finishing one (`worktree-finish.ts`): ahead/behind and line counts,
// update from main, push & open a PR, local merge without a remote, removal,
// and dropping a worktree removed outside the app.
//
// Refuses the way `group-ipc.ts` does (#326): resolve `null` (or `false`) and
// write one log line, never throw. Ids are minted here, never accepted from the
// renderer on create.
//
// Capabilities reuse existing words rather than adding a vocabulary entry:
// the list and the record edits are `groups.*` (organising the rail, the same
// power a group has), and the two calls that run git are `git.read`.
import { randomUUID } from 'crypto';
import fs from 'fs';
import path from 'path';
import { WorkspaceStore } from './store';
import { GROUP_PALETTE } from '../../shared/group-palette';
import {
  moveTargetOf,
  projectGroupNameOf,
  topRefOf,
  type ProjectGroupRecord,
} from '../../shared/project-groups';
import { clipCodeUnits } from '../../shared/clip-text';
import {
  cleanRelative,
  isInsideRelative,
  pathKey,
  PROJECT_LIST_MAX,
  SETUP_COMMAND_MAX,
  type CheckoutInfo,
  type NewWorktreeRequest,
  type ProjectBranches,
  type ProjectDefaults,
  type ProjectInspection,
  type ProjectRecord,
  type ProjectSettingProblem,
  type ProjectWorktrees,
  type RemoveRequest,
  type WorktreeInfo,
} from '../../shared/projects';
import { WORKTREE_ORDER_MAX, worktreeOrderOf } from '../../shared/worktree-order';
import { isRev } from '../git/git-log';
import { isAbsoluteLocal } from '../git/worktree-git';
import { longSpelling, worktreeRootFor, type WorktreeJobs } from './worktree-jobs';
import type { WorktreeFinisher } from './worktree-finish';
import { IpcBroker } from '../ipc/broker';
import { errorText } from '../../shared/error-text';
import { LogFields, Logger } from '../log/logger';

const NAME_MAX = 60;
/** git answers these in milliseconds; a hung one must not hang the dialog */
const GIT_BUDGET_MS = 5_000;

export interface ProjectGit {
  commonDir(folder: string, budgetMs?: number): Promise<string | null>;
  worktreeList(folder: string, budgetMs?: number): Promise<WorktreeInfo[] | null>;
}

/** What step 2 (#1506) adds; optional so a harness can register step 1 alone. */
export interface ProjectIpcExtras {
  jobs: WorktreeJobs;
  /** the app-wide default folder, for the settings page */
  defaultRoot: string;
  git: {
    root(folder: string, budgetMs?: number): Promise<string | null>;
    /** `setting`: the project's own base (#1709), resolved into `projectBase` */
    branches(folder: string, budgetMs?: number, setting?: string): Promise<ProjectBranches | null>;
    isIgnored(folder: string, rel: string, budgetMs?: number): Promise<boolean | null>;
    /** branch and changed-file count, for the busy-folder prompt */
    status(folder: string, budgetMs?: number): Promise<{ branch?: string; files: unknown[]; unreadable?: string }>;
  };
  /** "Open folder in editor" on a worktree, after main checked it is one */
  openInEditor?: (folder: string) => 'opened' | 'no-editor';
  /** every project's one PM (issue 2254) */
  pms?: {
    ensure(projectId: string): Promise<string | undefined>;
    renamed(before: ProjectRecord, after: ProjectRecord): void;
    removed(project: ProjectRecord): void;
  };
  /** step 3 (#1638): finishing a worktree */
  finisher?: WorktreeFinisher;
}

function cleanName(n: unknown): string | null {
  if (typeof n !== 'string') return null;
  const t = clipCodeUnits(n.trim(), NAME_MAX);
  return t.length > 0 ? t : null;
}

function isPaletteColor(c: unknown): c is string {
  return typeof c === 'string' && (GROUP_PALETTE as readonly string[]).includes(c.toLowerCase());
}

/**
 * A folder the renderer may hand us to run git in: absolute and LOCAL (#1637
 * review). Every other git handler is scoped to known session folders; these
 * two take a picked folder, so a UNC path (\\host\share, //host/share) is
 * refused outright: a stat and a git run against a remote host would leak NTLM
 * credentials and wait out the budget.
 */
function isLocalAbsolute(p: unknown): p is string {
  return isAbsoluteLocal(p);
}

const HIDDEN_MAX = 200;

async function isDirectory(p: string): Promise<boolean> {
  try {
    return (await fs.promises.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

/** The folder's name, from a path git printed (forward slashes) or a native one. */
function baseName(p: string): string {
  return p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;
}

export function registerProjectIpc(
  store: WorkspaceStore,
  git: ProjectGit,
  broker: IpcBroker,
  log: Logger,
  extras?: ProjectIpcExtras
): void {
  const refuse = <T extends null | false>(
    channel: string,
    reason: string,
    value: T,
    fields: LogFields = {}
  ): T => {
    log.warn(`${channel} refused: ${reason}`, fields);
    return value;
  };

  /**
   * What a folder is, as a project: its common dir, its primary checkout and
   * its worktrees. null when it is not a git repo (or git is missing), which
   * the dialog turns into "this folder isn't a git repository".
   */
  const inspect = async (folder: string): Promise<ProjectInspection | null> => {
    const commonDir = await git.commonDir(folder, GIT_BUDGET_MS);
    if (!commonDir) return null;
    const worktrees = (await git.worktreeList(folder, GIT_BUDGET_MS)) ?? [];
    // The primary checkout is git's first entry. A bare repo has no checkout
    // of its own: fall back to the folder the user picked.
    const first = worktrees[0];
    const primaryPath = first && !first.bare ? first.path : folder;
    const existing = store
      .listProjects()
      .find((p) => pathKey(p.commonDir) === pathKey(commonDir));
    return {
      commonDir,
      primaryPath,
      suggestedName: baseName(primaryPath),
      worktrees,
      ...(existing ? { existingProjectId: existing.id } : {}),
    };
  };

  broker.handle('projects:list', () => store.listProjects());

  broker.handle('projects:inspect', async (_e, folder: unknown) => {
    if (!isLocalAbsolute(folder))
      return refuse('projects:inspect', 'folder must be a local absolute path', null);
    if (!(await isDirectory(folder)))
      return refuse('projects:inspect', 'folder is not a directory', null);
    return inspect(folder);
  });

  broker.handle('projects:open', async (_e, opts: { folder?: unknown; name?: unknown }) => {
    const folder = opts?.folder;
    if (!isLocalAbsolute(folder))
      return refuse('projects:open', 'folder must be a local absolute path', null);
    if (!(await isDirectory(folder)))
      return refuse('projects:open', 'folder is not a directory', null);
    const found = await inspect(folder);
    if (!found) return refuse('projects:open', 'folder is not in a git repository', null);
    // Opening a repo that is already a project answers that project: the
    // dialog then just reveals it, rather than failing on a double click.
    if (found.existingProjectId) {
      const existing = store.listProjects().find((p) => p.id === found.existingProjectId);
      if (existing) return existing;
    }
    const name = opts?.name === undefined ? found.suggestedName : cleanName(opts.name);
    if (!name) return refuse('projects:open', 'a project needs a non-empty name', null);
    const used = store.listProjects().length + store.listGroups().length;
    const project: ProjectRecord = {
      id: randomUUID(),
      name,
      color: GROUP_PALETTE[used % GROUP_PALETTE.length],
      commonDir: found.commonDir,
      primaryPath: found.primaryPath,
      hiddenWorktrees: [],
    };
    if (!store.upsertProject(project)) {
      // two opens raced: answer the one that won, the same as a re-open above
      const winner = store
        .listProjects()
        .find((p) => pathKey(p.commonDir) === pathKey(found.commonDir));
      return winner ?? refuse('projects:open', 'that repo is already a project', null);
    }
    log.info('project opened', { projectId: project.id, worktrees: found.worktrees.length });
    // it has its PM before the window draws it (issue 2254)
    await extras?.pms?.ensure(project.id);
    return store.listProjects().find((p) => p.id === project.id) ?? project;
  });

  broker.handle(
    'projects:update',
    (
      _e,
      id: unknown,
      patch: {
        name?: unknown;
        color?: unknown;
        hiddenWorktrees?: unknown;
        worktreeOrder?: unknown;
      }
    ) => {
      if (typeof id !== 'string') return refuse('projects:update', 'id must be a string', null);
      const prior = store.listProjects().find((p) => p.id === id);
      if (!prior) {
        // removed elsewhere while a menu was open: nothing to fix
        log.debug('projects:update for an unknown project — ignored', { projectId: id });
        return null;
      }
      const next: ProjectRecord = { ...prior };
      if (patch?.name !== undefined) {
        const name = cleanName(patch.name);
        if (!name)
          return refuse('projects:update', 'project name must be non-empty', null, { projectId: id });
        next.name = name;
      }
      if (patch?.color !== undefined) {
        if (!isPaletteColor(patch.color))
          return refuse('projects:update', 'color must be one of the group palette', null, {
            projectId: id,
          });
        next.color = patch.color.toLowerCase();
      }
      if (patch?.hiddenWorktrees !== undefined) {
        const h = patch.hiddenWorktrees;
        if (
          !Array.isArray(h) ||
          h.length > HIDDEN_MAX ||
          // pathKey form, compared and never run: either platform's absolute
          // spelling is a well-formed key
          !h.every(
            (x) => typeof x === 'string' && (path.win32.isAbsolute(x) || path.posix.isAbsolute(x))
          )
        )
          return refuse('projects:update', 'hiddenWorktrees must be a list of paths', null, {
            projectId: id,
          });
        next.hiddenWorktrees = [...new Set(h.map(pathKey))];
      }
      if (patch?.worktreeOrder !== undefined) {
        // issue 1869: the user's order for the worktree sections. Paths are
        // compared and never run, as `hiddenWorktrees` are; an empty list goes
        // back to git's order.
        const o = patch.worktreeOrder;
        if (
          !Array.isArray(o) ||
          o.length > WORKTREE_ORDER_MAX ||
          !o.every((x) => typeof x === 'string' && (path.win32.isAbsolute(x) || path.posix.isAbsolute(x)))
        )
          return refuse('projects:update', 'worktreeOrder must be a list of paths', null, { projectId: id });
        const order = worktreeOrderOf(o);
        if (order) next.worktreeOrder = order;
        else delete next.worktreeOrder;
      }
      store.upsertProject(next);
      extras?.pms?.renamed(prior, next);
      return next;
    }
  );

  /**
   * Reorder the project cards (#1714): put `id` just before `beforeId`, or
   * last. `groups:move`'s shape: the new order as ids, or null when refused,
   * so a move that did not land redraws the list as it really is.
   */
  broker.handle('projects:move', (_e, id: unknown, beforeId: unknown) => {
    if (typeof id !== 'string') return refuse('projects:move', 'id must be a string', null);
    if (beforeId !== null && typeof beforeId !== 'string')
      return refuse('projects:move', 'beforeId must be a string or null', null, { projectId: id });
    if (!store.moveProject(id, beforeId)) {
      // removed elsewhere while a menu was open: nothing to fix
      log.debug('projects:move named a project that is not there — ignored', { projectId: id });
      return null;
    }
    return store.listProjects().map((p) => p.id);
  });

  // ── project groups (#1801) ───────────────────────────────────────────────
  // Refusals resolve null or false, never reject, like the rest. Every one
  // answers from the store afterwards, so a refused change redraws what is
  // really there.

  broker.handle('projectGroups:list', (): ProjectGroupRecord[] => store.listProjectGroups());

  /** A new group holding one project. The colour is the next of the palette not yet on a group. */
  broker.handle('projectGroups:create', (_e, name: unknown, projectId: unknown): ProjectGroupRecord | null => {
    if (typeof projectId !== 'string') return refuse('projectGroups:create', 'projectId must be a string', null);
    const clean = projectGroupNameOf(name);
    if (!clean) return refuse('projectGroups:create', 'a name is required', null, { projectId });
    const groups = store.listProjectGroups();
    const taken = new Set(groups.map((g) => g.color.toLowerCase()));
    const color =
      GROUP_PALETTE.find((c) => !taken.has(c.toLowerCase())) ?? GROUP_PALETTE[groups.length % GROUP_PALETTE.length];
    const made = store.createProjectGroup(
      { id: randomUUID(), name: clean, color },
      projectId
    );
    if (made) log.info('project group made', { projectGroupId: made.id, projectId });
    else log.debug('projectGroups:create named a project that is not there; ignored', { projectId });
    return made;
  });

  broker.handle(
    'projectGroups:update',
    (_e, id: unknown, patch: { name?: unknown; color?: unknown }): ProjectGroupRecord | null => {
      if (typeof id !== 'string') return refuse('projectGroups:update', 'id must be a string', null);
      const next: { name?: string; color?: string } = {};
      if (patch?.name !== undefined) {
        const clean = projectGroupNameOf(patch.name);
        if (!clean) return refuse('projectGroups:update', 'the name must not be empty', null, { projectGroupId: id });
        next.name = clean;
      }
      if (patch?.color !== undefined) {
        if (!isPaletteColor(patch.color))
          return refuse('projectGroups:update', 'color must be one of the group palette', null, {
            projectGroupId: id,
          });
        next.color = patch.color.toLowerCase();
      }
      return store.updateProjectGroup(id, next);
    }
  );

  /** Delete a group; its projects stay, ungrouped. */
  broker.handle('projectGroups:remove', (_e, id: unknown): boolean => {
    if (typeof id !== 'string') return refuse('projectGroups:remove', 'id must be a string', false);
    const removed = store.removeProjectGroup(id);
    if (removed) log.info('project group removed; its projects are kept', { projectGroupId: id });
    return removed;
  });

  /** Put a project in a group, or take it out with null. */
  broker.handle('projects:setGroup', (_e, projectId: unknown, groupId: unknown): boolean => {
    if (typeof projectId !== 'string') return refuse('projects:setGroup', 'projectId must be a string', false);
    if (groupId !== null && typeof groupId !== 'string')
      return refuse('projects:setGroup', 'groupId must be a string or null', false, { projectId });
    return store.setProjectGroup(projectId, groupId);
  });

  /** Move a project or a group in the Projects block (drag, and Move up / Move down). */
  broker.handle('projects:arrange', (_e, item: unknown, to: unknown): boolean => {
    const ref = topRefOf(item);
    const target = moveTargetOf(to);
    if (!ref || !target) return refuse('projects:arrange', 'item and target must be well-formed', false);
    return store.moveProjectItem(ref, target);
  });

  broker.handle('projects:remove', (_e, id: unknown) => {
    if (typeof id !== 'string') return refuse('projects:remove', 'id must be a string', false);
    const project = store.listProjects().find((p) => p.id === id);
    const removed = store.removeProject(id);
    if (removed) log.info('project removed from the sessions list', { projectId: id });
    if (removed && project) extras?.pms?.removed(project);
    return removed;
  });

  /**
   * A project's worktrees, read fresh. `worktrees: null` when git could not be
   * read (the primary checkout moved, git missing): the card says so and still
   * lists the sessions it can match (P6).
   */
  broker.handle('projects:worktrees', async (_e, id: unknown): Promise<ProjectWorktrees | null> => {
    if (typeof id !== 'string') return refuse('projects:worktrees', 'id must be a string', null);
    const project = store.listProjects().find((p) => p.id === id);
    if (!project) return null;
    // The common dir works as a place to ask from even when the primary
    // checkout's folder has gone: git runs fine with its cwd in the .git dir.
    const from = (await isDirectory(project.primaryPath))
      ? project.primaryPath
      : project.commonDir;
    const before = store.listProjects().find((p) => p.id === id);
    const read = await git.worktreeList(from, GIT_BUDGET_MS);
    const listed = read && extras?.finisher ? await extras.finisher.markHalfRemoved(id, read) : read;
    if (!listed) log.debug('could not read a project’s worktrees', { projectId: id });
    // one removed outside the app drops out, with its app records (#1638)
    const worktrees = listed && extras?.finisher ? extras.finisher.noticeGone(id, listed, before) : listed;
    // ...and so do the notes of one that is gone, however it went (issue 2175)
    extras?.jobs.dropGone(id);
    return { projectId: id, worktrees };
  });

  if (extras) registerWorktreeIpc(store, git, broker, extras, refuse);
}

type Refuse = <T extends null | false>(channel: string, reason: string, value: T, fields?: LogFields) => T;

/** Where a project's git runs from: its primary checkout, else its common dir. */
async function repoFolder(project: ProjectRecord): Promise<string> {
  return (await isDirectory(project.primaryPath)) ? project.primaryPath : project.commonDir;
}

/** The settings patch `projects:configure` accepts; null clears a value. */
interface ConfigurePatch {
  baseRef?: unknown;
  worktreeRoot?: unknown;
  copyFiles?: unknown;
  sharedDirs?: unknown;
  setupCommand?: unknown;
}

/**
 * Step 2 (#1506). Capabilities: making a worktree and storing the command its
 * setup runs are `sessions.spawn` (they start processes); the branch list and
 * the busy-folder read are `git.read`; discarding a failed build is
 * `git.write`; the job list and dismissing one organise the rail (`groups.*`).
 */
/**
 * Does a card other than these work in the folder, or below it? By its own
 * folder, or where its agent went since. As written, or as the filesystem
 * spells both: a card can have Windows' short name for a folder git lists by
 * its long one, and missing that card would remove the folder under it.
 */
function usedBy(store: WorkspaceStore, folder: string, but: readonly unknown[]): boolean {
  const within = (at: string, key: string): boolean => at === key || at.startsWith(`${key}/`);
  const key = pathKey(folder);
  const long = pathKey(longSpelling(folder));
  return store.listSessions().some((s) => {
    if (but.includes(s.id)) return false;
    return [s.identity.folder, s.workFolder].some(
      (f) => f !== undefined && (within(pathKey(f), key) || within(pathKey(longSpelling(f)), long))
    );
  });
}

function registerWorktreeIpc(
  store: WorkspaceStore,
  git: ProjectGit,
  broker: IpcBroker,
  extras: ProjectIpcExtras,
  refuse: Refuse
): void {
  const find = (id: unknown): ProjectRecord | undefined =>
    typeof id === 'string' ? store.listProjects().find((p) => p.id === id) : undefined;

  broker.handle('projects:branches', async (_e, id: unknown): Promise<ProjectBranches | null> => {
    const project = find(id);
    if (!project) return refuse('projects:branches', 'no such project', null);
    return extras.git.branches(await repoFolder(project), GIT_BUDGET_MS, project.baseRef);
  });

  broker.handle('projects:createWorktree', async (_e, req: NewWorktreeRequest) => {
    if (!req || typeof req !== 'object') return refuse('projects:createWorktree', 'no request', null);
    return extras.jobs.start({
      projectId: String(req.projectId),
      branch: req.branch,
      newBranch: req.newBranch === true,
      ...(typeof req.base === 'string' && req.base !== '' ? { base: req.base } : {}),
      ...(typeof req.title === 'string' ? { title: req.title } : {}),
      runSetup: req.runSetup !== false,
    });
  });

  broker.handle('projects:jobs', () => extras.jobs.list());
  broker.handle('projects:claimJob', (_e, id: unknown) =>
    typeof id === 'string' ? extras.jobs.claim(id) : refuse('projects:claimJob', 'id must be a string', null)
  );
  // `notes`: only these of a finished build's warnings (issue 2175), as `warningKey`s
  broker.handle('projects:dismissJob', (_e, id: unknown, notes: unknown) => {
    if (typeof id !== 'string') return refuse('projects:dismissJob', 'id must be a string', false);
    if (notes === undefined) return extras.jobs.dismiss(id);
    if (!Array.isArray(notes) || !notes.every((n) => typeof n === 'string')) {
      return refuse('projects:dismissJob', 'notes must be strings', false);
    }
    return extras.jobs.dismiss(id, notes);
  });
  broker.handle('projects:discardJob', async (_e, id: unknown) =>
    typeof id === 'string' ? extras.jobs.discard(id) : refuse('projects:discardJob', 'id must be a string', false)
  );

  /**
   * Project settings (screen E). Answers the saved project and the entries it
   * would not keep, each with why; a bad entry is left out, never the patch.
   * A shared folder must be ignored by git: a tracked folder linked into a
   * worktree would put one branch's files under another.
   */
  broker.handle('projects:configure', async (_e, id: unknown, patch: ConfigurePatch) => {
    const project = find(id);
    if (!project) return refuse('projects:configure', 'no such project', null);
    if (!patch || typeof patch !== 'object') return refuse('projects:configure', 'no settings', null);
    // Only the fields this patch names are written, onto the record as it is
    // AFTER the git checks below (#1506 review): a build finishing meanwhile
    // records its worktree in `made`, and a copy taken before the awaits would
    // write that back out.
    const next: Partial<ProjectRecord> = {};
    const cleared = new Set<keyof ProjectRecord>();
    const problems: ProjectSettingProblem[] = [];
    if (patch.baseRef !== undefined) {
      if (patch.baseRef === null || patch.baseRef === '') cleared.add('baseRef');
      else if (isRev(patch.baseRef)) next.baseRef = patch.baseRef;
      else
        problems.push({
          code: 'base-invalid',
          field: 'base',
          entry: typeof patch.baseRef === 'string' ? patch.baseRef.slice(0, 80) : '',
        });
    }
    if (patch.worktreeRoot !== undefined) {
      if (patch.worktreeRoot === null || patch.worktreeRoot === '') cleared.add('worktreeRoot');
      else if (!isAbsoluteLocal(patch.worktreeRoot)) problems.push({ code: 'folder-not-local', field: 'folder' });
      // the same rule the build uses, so the two can never disagree
      else if (!worktreeRootFor({ ...project, worktreeRoot: patch.worktreeRoot }, extras.defaultRoot))
        problems.push({ code: 'folder-inside-repo', field: 'folder' });
      else next.worktreeRoot = patch.worktreeRoot;
    }
    const list = (raw: unknown, field: 'copy' | 'share'): string[] | null => {
      if (raw === undefined) return null;
      if (!Array.isArray(raw)) {
        problems.push({ code: 'not-a-list', field });
        return null;
      }
      const out: string[] = [];
      for (const x of raw.slice(0, PROJECT_LIST_MAX)) {
        if (typeof x === 'string' && x.trim() === '') continue;
        if (!isInsideRelative(x)) problems.push({ code: 'entry-outside', field, entry: String(x).slice(0, 80) });
        else out.push(cleanRelative(x));
      }
      return [...new Set(out)];
    };
    const copies = list(patch.copyFiles, 'copy');
    if (copies) next.copyFiles = copies;
    const shared = list(patch.sharedDirs, 'share');
    if (shared) {
      const from = await repoFolder(project);
      const kept: string[] = [];
      for (const rel of shared) {
        const ignored = await extras.git.isIgnored(from, rel, GIT_BUDGET_MS);
        if (ignored === true) kept.push(rel);
        else problems.push({ code: ignored === false ? 'share-not-ignored' : 'share-unknown', field: 'share', entry: rel });
      }
      next.sharedDirs = kept;
    }
    if (patch.setupCommand !== undefined) {
      if (patch.setupCommand === null || (typeof patch.setupCommand === 'string' && patch.setupCommand.trim() === ''))
        cleared.add('setupCommand');
      else if (typeof patch.setupCommand === 'string' && patch.setupCommand.length <= SETUP_COMMAND_MAX)
        next.setupCommand = patch.setupCommand.trim();
      else problems.push({ code: 'setup-too-long', field: 'setup' });
    }
    for (const k of ['copyFiles', 'sharedDirs'] as const)
      if (next[k]?.length === 0) {
        delete next[k];
        cleared.add(k);
      }
    // removed while git was asked: nothing to save (and no record to bring back)
    const fresh = find(id);
    if (!fresh) return refuse('projects:configure', 'the project was removed', null);
    const saved: ProjectRecord = { ...fresh, ...next };
    for (const k of cleared) delete saved[k];
    store.upsertProject(saved);
    return { project: saved, problems };
  });

  broker.handle('projects:defaults', (): ProjectDefaults => ({
    ...store.getProjectDefaults(),
    defaultRoot: extras.defaultRoot,
  }));

  broker.handle('projects:setDefaults', (_e, d: { worktreeRoot?: unknown }): ProjectDefaults | null => {
    const root = d?.worktreeRoot;
    if (root === null || root === '' || root === undefined) store.setProjectDefaults({});
    else if (isAbsoluteLocal(root)) store.setProjectDefaults({ worktreeRoot: root });
    else return refuse('projects:setDefaults', 'the folder must be a local absolute path', null);
    return { ...store.getProjectDefaults(), defaultRoot: extras.defaultRoot };
  });

  /**
   * What the busy-folder prompt needs about a folder someone is about to start
   * a plain session in: its checkout (git's toplevel), repo, branch and how
   * many files are changed. null for a folder that is not in a repo.
   */
  broker.handle('projects:checkout', async (_e, folder: unknown): Promise<CheckoutInfo | null> => {
    if (!isLocalAbsolute(folder)) return refuse('projects:checkout', 'folder must be a local absolute path', null);
    if (!(await isDirectory(folder))) return null;
    const toplevel = await extras.git.root(folder, GIT_BUDGET_MS);
    const commonDir = toplevel ? await git.commonDir(folder, GIT_BUDGET_MS) : null;
    if (!toplevel || !commonDir) return null;
    // status bounds only its config guard; the count is a nicety, so a slow
    // one is given up on rather than holding the new session back
    const st = await Promise.race([
      extras.git.status(toplevel, GIT_BUDGET_MS).catch(() => null),
      new Promise<null>((r) => setTimeout(() => r(null), GIT_BUDGET_MS)),
    ]);
    return {
      toplevel: path.normalize(toplevel),
      commonDir,
      branch: st?.branch ?? null,
      dirty: st && !st.unreadable ? st.files.length : null,
    };
  });

  // ── step 3 (#1638): finishing a worktree ──
  // Capabilities: the stats and the PR context are `git.read`; update, abort,
  // push & PR, local merge and removal are `git.write`. Every one re-checks in
  // `WorktreeFinisher` that the folder is a worktree git lists for the project.
  const fin = extras.finisher;
  if (fin) {
    // a throw is a refusal (null / false) with a log line, never a rejected promise
    const safe =
      <T>(channel: string, fail: T, fn: () => Promise<T>) =>
      async (): Promise<T> => {
        try {
          return await fn();
        } catch (e) {
          return refuse(channel, errorText(e), fail as never);
        }
      };
    broker.handle('projects:worktreeStats', (_e, id: unknown) => safe('projects:worktreeStats', null, () => fin.stats(id))());
    // issue 1667: each worktree's PR for the card's label, read-only `gh`
    broker.handle('projects:worktreePrs', (_e, id: unknown) =>
      safe('projects:worktreePrs', null, () => fin.pullRequests(id))()
    );
    broker.handle('projects:updateWorktree', (_e, id: unknown, folder: unknown) => fin.update(id, folder));
    broker.handle('projects:abortUpdate', (_e, id: unknown, folder: unknown) => fin.abortUpdate(id, folder));
    broker.handle('projects:prContext', (_e, id: unknown, folder: unknown) =>
      safe('projects:prContext', null, () => fin.prContext(id, folder))()
    );
    broker.handle('projects:openPr', (_e, req: unknown) => fin.openPr(req as never));
    broker.handle('projects:mergeLocal', (_e, id: unknown, folder: unknown) => fin.mergeLocal(id, folder));
    broker.handle('projects:removeCheck', (_e, id: unknown, folder: unknown) =>
      safe('projects:removeCheck', null, () => fin.removeCheck(id, folder))()
    );
    broker.handle('projects:removeWorktree', (_e, req: unknown) => {
      const { unusedBut, path: folder } = (req && typeof req === 'object' ? req : {}) as Partial<RemoveRequest>;
      if (Array.isArray(unusedBut) && typeof folder === 'string' && usedBy(store, folder, unusedBut)) {
        refuse('projects:removeWorktree', 'a session is open there', null);
        return { kind: 'refused' as const, code: 'busy' as const };
      }
      return fin.remove(req as never);
    });
    broker.handle('projects:cleanupList', (_e, id: unknown) =>
      safe('projects:cleanupList', null, () => fin.cleanupList(id))()
    );
  }

  /** "Open folder in editor" on a worktree: only a folder git lists for this project. */
  broker.handle('projects:openInEditor', async (_e, id: unknown, folder: unknown) => {
    const project = find(id);
    if (!project || typeof folder !== 'string') return refuse('projects:openInEditor', 'no such project', false);
    const worktrees = (await git.worktreeList(await repoFolder(project), GIT_BUDGET_MS)) ?? [];
    const hit = worktrees.find((w) => !w.bare && pathKey(w.path) === pathKey(folder));
    if (!hit || !(await isDirectory(hit.path))) return 'no-folder';
    return extras.openInEditor ? extras.openInEditor(hit.path) : 'no-editor';
  });
}
