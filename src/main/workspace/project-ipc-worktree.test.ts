// The step 2 projects IPC (#1506): project settings (a shared folder must be
// ignored by git; copy and share entries must stay inside the checkout; the
// worktree folder must be outside the repo), the app-wide folder, the
// busy-folder read and Open in editor. Refusals answer a value and log; none
// throws. Real store on a temp file; git is a stand-in.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { gitLane } from '../git/git-gate';
import { registerProjectIpc, type ProjectIpcExtras } from './project-ipc';
import { WorkspaceStore } from './store';
import { WorktreeJobs } from './worktree-jobs';
import { IpcBroker } from '../ipc/broker';
import type { Logger } from '../log/logger';
import type {
  CheckoutInfo,
  ProjectDefaults,
  ProjectRecord,
  ProjectSettingProblem,
  WorktreeInfo,
} from '../../shared/projects';
import { cleanupTempDirs, tempDir } from '../../test-temp-dirs';

type Handler = (e: unknown, ...args: unknown[]) => unknown;

let dir: string;
let repo: string;
let store: WorkspaceStore;

beforeEach(() => {
  dir = tempDir('sb-projw-');
  repo = tempDir('sb-projw-repo-');
  store = new WorkspaceStore(path.join(dir, 'workspace.json'));
  store.load();
});

afterEach(() => {
  try {
    store.save();
  } catch {
    /* a failed flush is a leaked dir, not a red test */
  }
  cleanupTempDirs();
});

function harness(
  over: Partial<ProjectIpcExtras['git']> = {},
  editor?: ProjectIpcExtras['openInEditor'],
  finisher?: ProjectIpcExtras['finisher']
) {
  const handlers = new Map<string, Handler>();
  const warnings: string[] = [];
  const broker = { handle: (c: string, fn: Handler) => handlers.set(c, fn) } as unknown as IpcBroker;
  const log: Logger = {
    debug: () => {},
    info: () => {},
    warn: (m: string) => warnings.push(m),
    error: () => {},
    child: () => log,
  };
  const worktrees: WorktreeInfo[] = [
    { path: repo, primary: true, branch: 'main', head: 'a', detached: false },
    { path: path.join(repo, '..', 'wt-1'), primary: false, branch: 'feat/x', head: 'b', detached: false },
  ];
  const git = {
    commonDir: async () => path.join(repo, '.git'),
    worktreeList: async () => worktrees,
  };
  const extrasGit: ProjectIpcExtras['git'] = {
    root: async () => repo,
    branches: async () => ({ local: ['main'], remote: [], defaultBase: 'main' }),
    isIgnored: async (_f, rel) => rel === 'node_modules' || rel === 'build',
    status: async () => ({ branch: 'main', files: [1, 2, 3] }),
    ...over,
  };
  const jobs = new WorktreeJobs({
    git: {} as never,
    store,
    root: () => path.join(dir, 'wts'),
    log,
    emit: () => {},
  });
  registerProjectIpc(store, git, broker, log, {
    jobs,
    defaultRoot: path.join(dir, 'default-wts'),
    git: extrasGit,
    ...(editor ? { openInEditor: editor } : {}),
    ...(finisher ? { finisher } : {}),
  });
  const call = (c: string, ...args: unknown[]) => handlers.get(c)!({}, ...args);
  return { call, warnings, worktrees, jobs };
}

it('what a click opens asks git as something the user is looking at (issue 2376)', async () => {
  store.upsertProject({ id: 'p', name: 'P', color: '#5e9fe6', commonDir: path.join(repo, '.git'), primaryPath: repo, hiddenWorktrees: [] });
  const lanes: string[] = [];
  const note = <T>(v: T) => async (): Promise<T> => (lanes.push(gitLane()), v);
  const h = harness(
    { root: note(repo), branches: note({ local: [], remote: [], defaultBase: null }), status: note({ branch: 'main', files: [] }) },
    undefined,
    { prContext: note(null), removeCheck: note(null), cleanupList: note(null), stats: note(null) } as never
  );
  for (const [channel, ...args] of [
    ['projects:branches', 'p'],
    ['projects:checkout', repo],
    ['projects:prContext', 'p', repo],
    ['projects:removeCheck', 'p', repo],
    ['projects:cleanupList', 'p'],
  ]) {
    lanes.length = 0;
    await h.call(channel, ...args);
    expect([channel, new Set(lanes)]).toEqual([channel, new Set(['shown'])]);
  }
  lanes.length = 0;
  await h.call('projects:worktreeStats', 'p');
  expect(lanes).toEqual(['read']);
});

it('dismisses a build, or only some of its notes, and refuses notes that are not strings (issue 2175)', async () => {
  const h = harness();
  const asked: unknown[][] = [];
  h.jobs.dismiss = (...args) => (asked.push(args), true);
  expect(await h.call('projects:dismissJob', 'j')).toBe(true);
  expect(await h.call('projects:dismissJob', 'j', ['a'])).toBe(true);
  expect(asked).toEqual([['j'], ['j', ['a']]]);
  for (const bad of ['a', [1], null]) expect(await h.call('projects:dismissJob', 'j', bad)).toBe(false);
  expect(asked).toHaveLength(2);
  expect(h.warnings).toHaveLength(3);
});

it('reading a project’s worktrees drops the notes of one that is gone (issue 2175)', async () => {
  store.upsertProject({ id: 'p', name: 'P', color: '#5e9fe6', commonDir: path.join(repo, '.git'), primaryPath: repo, hiddenWorktrees: [] });
  const h = harness();
  const told: string[] = [];
  h.jobs.dropGone = (id) => void told.push(id);
  await h.call('projects:worktrees', 'p');
  expect(told).toEqual(['p']);
});

it('a removal nobody was asked about stops for any card in the folder but the ones just closed (issue 2147)', async () => {
  const removed: unknown[] = [];
  const h = harness({}, undefined, { remove: async (r: unknown) => (removed.push(r), { kind: 'removed' }) } as never);
  const wt = path.join(repo, 'wt');
  const card = (id: string, folder: string): void =>
    void store.upsertSession({ id, identity: { title: id, folder, providerId: 'claude-code' }, layoutSlot: 0, suspendedAt: '2026-12-22T00:00:00.000Z' });
  const ask = (more: object): unknown => h.call('projects:removeWorktree', { projectId: 'p', path: wt, force: false, keepBranch: true, ...more });
  card('closed', wt);
  card('beside', `${wt}-2`);
  expect(await ask({ unusedBut: ['closed'] })).toEqual({ kind: 'removed' });
  card('new', path.join(wt, 'packages'));
  expect(await ask({ unusedBut: ['closed'] })).toEqual({ kind: 'refused', code: 'busy' });
  expect(removed).toHaveLength(1);
  // one that opened elsewhere and whose agent has gone into the worktree since
  store.removeSession('new');
  store.upsertSession({ ...store.listSessions().find((s) => s.id === 'beside')!, workFolder: wt });
  expect(await ask({ unusedBut: ['closed'] })).toEqual({ kind: 'refused', code: 'busy' });
  // the dialogs asked the user about every session there
  expect(await ask({})).toEqual({ kind: 'removed' });
});

it('knows a card in the folder by any name the disk has for it, and never takes the folder beside it for it (issue 2147)', async () => {
  const h = harness({}, undefined, { remove: async () => ({ kind: 'removed' }) } as never);
  const wt = path.join(repo, 'wt');
  // a second name for a folder, as a Windows short name is; every disk can make these
  const alias = (to: string): string => {
    fs.mkdirSync(path.join(to, 'packages'), { recursive: true });
    const at = path.join(dir, `to-${path.basename(to)}`);
    fs.symlinkSync(to, at, 'junction');
    return at;
  };
  const same = alias(wt);
  const beside = alias(`${wt}-2`);
  const ask = async (cardFolder: string, folder = wt): Promise<unknown> => {
    store.upsertSession({ id: 'c', identity: { title: 'c', folder: cardFolder, providerId: 'claude-code' }, layoutSlot: 0, suspendedAt: '2026-12-22T00:00:00.000Z' });
    return h.call('projects:removeWorktree', { projectId: 'p', path: folder, force: false, keepBranch: true, unusedBut: [] });
  };
  const busy = { kind: 'refused', code: 'busy' };
  expect(await ask(same)).toEqual(busy);
  expect(await ask(path.join(same, 'packages'))).toEqual(busy);
  expect(await ask(wt, same)).toEqual(busy);
  for (const other of [beside, path.join(beside, 'packages'), `${wt}-2`, repo]) expect(await ask(other)).toEqual({ kind: 'removed' });
});

async function openProject(h: ReturnType<typeof harness>): Promise<ProjectRecord> {
  return (await h.call('projects:open', { folder: repo })) as ProjectRecord;
}

describe('projects:configure', () => {
  it('keeps ignored shared folders and inside-the-repo copy entries, and says why it dropped the rest', async () => {
    const h = harness();
    const p = await openProject(h);
    const r = (await h.call('projects:configure', p.id, {
      copyFiles: ['.claude/.env', '../outside', '', 'C:/abs'],
      sharedDirs: ['node_modules', 'src'],
      setupCommand: '  npm ci  ',
      baseRef: 'origin/main',
    })) as { project: ProjectRecord; problems: ProjectSettingProblem[] };
    expect(r.project.copyFiles).toEqual(['.claude/.env']);
    expect(r.project.sharedDirs).toEqual(['node_modules']);
    expect(r.project.setupCommand).toBe('npm ci');
    expect(r.project.baseRef).toBe('origin/main');
    expect(r.problems).toHaveLength(3);
    expect(r.problems).toContainEqual({ code: 'share-not-ignored', field: 'share', entry: 'src' });
    expect(r.problems).toContainEqual({ code: 'entry-outside', field: 'copy', entry: '../outside' });
    // and it is what the store now holds
    expect(store.listProjects()[0].sharedDirs).toEqual(['node_modules']);
  });

  it('refuses a worktree folder inside the repo, or a relative one; null clears it', async () => {
    const h = harness();
    const p = await openProject(h);
    let r = (await h.call('projects:configure', p.id, { worktreeRoot: path.join(repo, 'wts') })) as {
      project: ProjectRecord;
      problems: ProjectSettingProblem[];
    };
    expect(r.project.worktreeRoot).toBeUndefined();
    expect(r.problems[0].code).toBe('folder-inside-repo');
    r = (await h.call('projects:configure', p.id, { worktreeRoot: 'relative' })) as typeof r;
    expect(r.problems[0].code).toBe('folder-not-local');
    const outside = path.join(dir, 'elsewhere');
    r = (await h.call('projects:configure', p.id, { worktreeRoot: outside })) as typeof r;
    expect(r.project.worktreeRoot).toBe(outside);
    r = (await h.call('projects:configure', p.id, { worktreeRoot: null, setupCommand: null })) as typeof r;
    expect(r.project.worktreeRoot).toBeUndefined();
  });

  it('refuses a base that could be a flag, and an unknown project', async () => {
    const h = harness();
    const p = await openProject(h);
    const r = (await h.call('projects:configure', p.id, { baseRef: '--all' })) as { problems: ProjectSettingProblem[] };
    expect(r.problems).toEqual([{ code: 'base-invalid', field: 'base', entry: '--all' }]);
    expect(await h.call('projects:configure', 'nope', {})).toBeNull();
    expect(h.warnings.some((w) => w.includes('projects:configure refused'))).toBe(true);
  });

  it('keeps what a build recorded while the git checks ran (review)', async () => {
    const h = harness({
      isIgnored: async () => {
        // a worktree build finishing mid-save records itself
        store.upsertProject({ ...store.listProjects()[0], made: ['c:/wt/new'] });
        return true;
      },
    });
    const p = await openProject(h);
    const r = (await h.call('projects:configure', p.id, { sharedDirs: ['node_modules'] })) as { project: ProjectRecord };
    expect(r.project.made).toEqual(['c:/wt/new']);
    expect(store.listProjects()[0]).toMatchObject({ made: ['c:/wt/new'], sharedDirs: ['node_modules'] });
  });

  it('does not bring back a project removed while the git checks ran (review)', async () => {
    let id = '';
    const h = harness({
      isIgnored: async () => {
        store.removeProject(id);
        return true;
      },
    });
    id = (await openProject(h)).id;
    expect(await h.call('projects:configure', id, { sharedDirs: ['node_modules'] })).toBeNull();
    expect(store.listProjects()).toEqual([]);
  });

  it('survives a reload with the settings repaired, not the project dropped', async () => {
    const h = harness();
    const p = await openProject(h);
    store.upsertProject({
      ...p,
      copyFiles: ['ok.txt', '../evil'],
      made: ['x'],
      // issue 1869: a hand-edited order is repaired, not the reason a project is lost
      worktreeOrder: ['C:/Projects/WT-1', 7, 'c:/projects/wt-1', 'D:/wt-2'] as unknown as string[],
    });
    store.save();
    const again = new WorkspaceStore(path.join(dir, 'workspace.json'));
    again.load();
    expect(again.listProjects()[0]).toMatchObject({
      id: p.id,
      copyFiles: ['ok.txt'],
      made: ['x'],
      worktreeOrder: ['c:/projects/wt-1', 'd:/wt-2'],
    });
  });
});

describe('projects:defaults', () => {
  it('answers the default folder, and stores a chosen one until cleared', async () => {
    const h = harness();
    expect(((await h.call('projects:defaults')) as ProjectDefaults).defaultRoot).toBe(path.join(dir, 'default-wts'));
    const chosen = path.join(dir, 'mine');
    expect(((await h.call('projects:setDefaults', { worktreeRoot: chosen })) as ProjectDefaults).worktreeRoot).toBe(
      chosen
    );
    expect(await h.call('projects:setDefaults', { worktreeRoot: '//host/share' })).toBeNull();
    expect(((await h.call('projects:setDefaults', { worktreeRoot: null })) as ProjectDefaults).worktreeRoot).toBeUndefined();
  });
});

describe('projects:checkout', () => {
  it('names the checkout, its branch and how many files are changed', async () => {
    const h = harness();
    const info = (await h.call('projects:checkout', repo)) as CheckoutInfo;
    expect(info).toMatchObject({ toplevel: path.normalize(repo), branch: 'main', dirty: 3 });
  });

  it('answers null outside a repo, and refuses a UNC path', async () => {
    const h = harness({ root: async () => null });
    expect(await h.call('projects:checkout', repo)).toBeNull();
    expect(await h.call('projects:checkout', '//host/share')).toBeNull();
    expect(h.warnings).toHaveLength(1);
  });
});

describe('projects:openInEditor', () => {
  it('opens only a folder git lists as one of the project’s worktrees', async () => {
    const opened: string[] = [];
    const h = harness({}, (f) => {
      opened.push(f);
      return 'opened';
    });
    const p = await openProject(h);
    expect(await h.call('projects:openInEditor', p.id, repo)).toBe('opened');
    expect(await h.call('projects:openInEditor', p.id, path.join(dir, 'not-a-worktree'))).toBe('no-folder');
    expect(opened).toEqual([repo]);
  });
});
