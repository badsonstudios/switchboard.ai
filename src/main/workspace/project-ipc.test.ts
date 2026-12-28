// The projects IPC seam (E42 step 1, #1637): what it validates, what it writes,
// and that it refuses with a value and a log line, never a throw (#326's shape).
//
// A real `WorkspaceStore` on a temp file, so the one-card-per-repo rule and the
// persisted shape are the store's own; git is a stand-in, because what is under
// test is what the handler does with git's answers.
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { registerProjectIpc, type ProjectGit, type ProjectIpcExtras } from './project-ipc';
import { WorkspaceStore } from './store';
import { GROUP_PALETTE } from '../../shared/group-palette';
import { IpcBroker } from '../ipc/broker';
import { Logger } from '../log/logger';
import type { ProjectInspection, ProjectRecord, WorktreeInfo } from '../../shared/projects';
import { cleanupTempDirs, tempDir } from '../../test-temp-dirs';

type Handler = (e: unknown, ...args: unknown[]) => unknown;

let dir: string;
let repo: string;
let store: WorkspaceStore;
const stores: WorkspaceStore[] = [];

beforeEach(() => {
  dir = tempDir('sb-proj-');
  // a real directory, because the handlers check that the folder exists
  repo = tempDir('sb-repo-');
  store = new WorkspaceStore(path.join(dir, 'workspace.json'));
  stores.push(store);
  store.load();
});

afterEach(() => {
  for (const s of stores.splice(0)) {
    try {
      s.save();
    } catch {
      /* a failed flush is a leaked dir, not a red test */
    }
  }
  cleanupTempDirs();
});

function harness(git: Partial<ProjectGit> = {}) {
  const handlers = new Map<string, Handler>();
  const warnings: string[] = [];
  const broker = {
    handle: (channel: string, fn: Handler) => handlers.set(channel, fn),
  } as unknown as IpcBroker;
  const log: Logger = {
    debug: () => {},
    info: () => {},
    warn: (msg: string) => warnings.push(msg),
    error: () => {},
    child: () => log,
  };
  const worktrees: WorktreeInfo[] = [
    { path: repo, primary: true, branch: 'main', head: 'a', detached: false },
    { path: path.join(repo, '..', 'wt-1'), primary: false, branch: 'feat/x', head: 'b', detached: false },
  ];
  const fakeGit: ProjectGit = {
    commonDir: async () => path.join(repo, '.git'),
    worktreeList: async () => worktrees,
    ...git,
  };
  registerProjectIpc(store, fakeGit, broker, log);
  const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!({}, ...args);
  return { call, warnings, worktrees };
}

describe('projects:inspect', () => {
  it('describes a repo folder: common dir, primary checkout, worktrees, a name', async () => {
    const h = harness();
    const info = (await h.call('projects:inspect', repo)) as ProjectInspection;
    expect(info.commonDir).toBe(path.join(repo, '.git'));
    expect(info.primaryPath).toBe(repo);
    expect(info.suggestedName).toBe(path.basename(repo));
    expect(info.worktrees).toHaveLength(2);
    expect(info.existingProjectId).toBeUndefined();
  });

  it('answers null for a folder that is not in a repo', async () => {
    const h = harness({ commonDir: async () => null });
    expect(await h.call('projects:inspect', repo)).toBeNull();
  });

  it('refuses a relative path or a missing folder, with a warning', async () => {
    const h = harness();
    expect(await h.call('projects:inspect', 'relative/path')).toBeNull();
    expect(await h.call('projects:inspect', path.join(repo, 'nope'))).toBeNull();
    expect(h.warnings).toHaveLength(2);
  });

  it('refuses a UNC path before running git or touching the network (#1637 review)', async () => {
    let gitRan = false;
    const h = harness({
      commonDir: async () => {
        gitRan = true;
        return null;
      },
    });
    const unc = String.raw`\\host\share\repo`;
    expect(await h.call('projects:inspect', unc)).toBeNull();
    expect(await h.call('projects:inspect', '//host/share/repo')).toBeNull();
    expect(await h.call('projects:open', { folder: unc })).toBeNull();
    expect(gitRan).toBe(false);
    expect(h.warnings.every((w) => w.includes('local absolute path'))).toBe(true);
  });
});

describe('projects:open', () => {
  it('stores one record for the repo, named after its folder', async () => {
    const h = harness();
    const p = (await h.call('projects:open', { folder: repo })) as ProjectRecord;
    expect(p).toMatchObject({ name: path.basename(repo), primaryPath: repo, hiddenWorktrees: [] });
    expect(store.listProjects()).toEqual([p]);
  });

  it('opening the same repo again answers the project it already is', async () => {
    const h = harness();
    const first = (await h.call('projects:open', { folder: repo, name: 'Mine' })) as ProjectRecord;
    const again = (await h.call('projects:open', { folder: repo, name: 'Other' })) as ProjectRecord;
    expect(again.id).toBe(first.id);
    expect(store.listProjects()).toHaveLength(1);
    const info = (await h.call('projects:inspect', repo)) as ProjectInspection;
    expect(info.existingProjectId).toBe(first.id);
  });

  it('refuses a folder outside a repo, or a blank name, writing nothing', async () => {
    const h = harness();
    expect(await h.call('projects:open', { folder: repo, name: '   ' })).toBeNull();
    const notRepo = harness({ commonDir: async () => null });
    expect(await notRepo.call('projects:open', { folder: repo })).toBeNull();
    expect(store.listProjects()).toEqual([]);
  });
});

describe('projects:update and projects:remove', () => {
  // issue 2236: the setting was removed; files written before that still hold the key
  it('a stored project that still has pmCopyInRepo still loads', async () => {
    const h = harness();
    const p = (await h.call('projects:open', { folder: repo })) as ProjectRecord;
    store.upsertProject({ ...p, pmCopyInRepo: true } as ProjectRecord);
    store.save();
    const again = new WorkspaceStore(path.join(dir, 'workspace.json'));
    stores.push(again);
    again.load();
    expect(again.listProjects()).toHaveLength(1);
    expect(again.listProjects()[0]).toMatchObject({ id: p.id, name: p.name, commonDir: p.commonDir });
  });

  it('renames, recolours and hides worktrees; refuses a colour off the palette', async () => {
    const h = harness();
    const p = (await h.call('projects:open', { folder: repo })) as ProjectRecord;
    expect(await h.call('projects:update', p.id, { name: ' Renamed ' })).toMatchObject({ name: 'Renamed' });
    expect(await h.call('projects:update', p.id, { color: '#123456' })).toBeNull();
    const hidden = (await h.call('projects:update', p.id, {
      hiddenWorktrees: ['C:\\Projects\\WT-1\\', 'c:/projects/wt-1'],
    })) as ProjectRecord;
    // stored in pathKey form, once
    expect(hidden.hiddenWorktrees).toEqual(['c:/projects/wt-1']);
    expect(store.listProjects()[0].name).toBe('Renamed');
  });

  it('does not take an order for the worktrees any more, and leaves the stored one alone (issue 2257)', async () => {
    const h = harness();
    const p = (await h.call('projects:open', { folder: repo })) as ProjectRecord;
    store.upsertProject({ ...p, worktreeOrder: ['c:/projects/wt-2', 'c:/projects/wt-1'] });
    const updated = (await h.call('projects:update', p.id, {
      name: 'Renamed',
      worktreeOrder: ['c:/projects/wt-1'],
    })) as ProjectRecord;
    expect(updated.name).toBe('Renamed');
    expect(updated.worktreeOrder).toEqual(['c:/projects/wt-2', 'c:/projects/wt-1']);
  });

  it('removes the record and answers whether there was one', async () => {
    const h = harness();
    const p = (await h.call('projects:open', { folder: repo })) as ProjectRecord;
    expect(h.call('projects:remove', p.id)).toBe(true);
    expect(h.call('projects:remove', p.id)).toBe(false);
    expect(store.listProjects()).toEqual([]);
  });
});

// #1714. The order of the store's list IS the order the cards are drawn in, as
// for groups (#1144), so a move is a splice that must survive a restart.
describe('projects:move and the stored order (#1714)', () => {
  const rec = (id: string): ProjectRecord => ({
    id,
    name: id.toUpperCase(),
    color: GROUP_PALETTE[0],
    commonDir: path.join(repo, id, '.git'),
    primaryPath: path.join(repo, id),
    hiddenWorktrees: [],
  });
  const ids = (s: WorkspaceStore = store): string[] => s.listProjects().map((p) => p.id);
  const reload = (): WorkspaceStore => {
    store.save();
    const again = new WorkspaceStore(path.join(dir, 'workspace.json'));
    stores.push(again);
    again.load();
    return again;
  };

  it('moves a card before another or last, and the order survives a relaunch', () => {
    const h = harness();
    for (const id of ['a', 'b', 'c']) store.upsertProject(rec(id));
    // the issue's example: the lower card goes on top
    expect(h.call('projects:move', 'c', 'a')).toEqual(['c', 'a', 'b']);
    // null = last
    expect(h.call('projects:move', 'c', null)).toEqual(['a', 'b', 'c']);
    expect(h.call('projects:move', 'b', 'a')).toEqual(['b', 'a', 'c']);
    expect(ids(reload())).toEqual(['b', 'a', 'c']);
  });

  it('a move to where it already is answers the order and changes nothing', () => {
    const h = harness();
    for (const id of ['a', 'b']) store.upsertProject(rec(id));
    expect(h.call('projects:move', 'a', 'b')).toEqual(['a', 'b']);
    expect(h.call('projects:move', 'b', null)).toEqual(['a', 'b']);
  });

  it('a new project goes at the bottom; removing one leaves the others in their order', () => {
    const h = harness();
    for (const id of ['a', 'b', 'c']) store.upsertProject(rec(id));
    h.call('projects:move', 'c', 'a');
    store.upsertProject(rec('d'));
    expect(ids()).toEqual(['c', 'a', 'b', 'd']);
    expect(h.call('projects:remove', 'a')).toBe(true);
    expect(ids()).toEqual(['c', 'b', 'd']);
    // editing a project (rename, settings) keeps its place
    store.upsertProject({ ...rec('c'), name: 'Renamed' });
    expect(ids(reload())).toEqual(['c', 'b', 'd']);
  });

  it('a stale id (a project removed while a menu was open) is ignored, not shouted about', () => {
    const h = harness();
    for (const id of ['a', 'b']) store.upsertProject(rec(id));
    expect(h.call('projects:move', 'gone', 'a')).toBeNull();
    expect(h.call('projects:move', 'a', 'gone')).toBeNull();
    expect(h.call('projects:move', 'a', 'a')).toBeNull();
    expect(ids()).toEqual(['a', 'b']);
    expect(h.warnings).toEqual([]);
  });

  it('refuses a malformed request with a warning, writing nothing', () => {
    const h = harness();
    for (const id of ['a', 'b']) store.upsertProject(rec(id));
    expect(h.call('projects:move', 42, 'a')).toBeNull();
    expect(h.call('projects:move', 'b', 42)).toBeNull();
    expect(h.call('projects:move', 'b', undefined)).toBeNull();
    expect(ids()).toEqual(['a', 'b']);
    expect(h.warnings).toHaveLength(3);
  });
});

describe('projects:worktrees', () => {
  it('reads the worktrees fresh, and answers null worktrees when git cannot', async () => {
    const h = harness();
    const p = (await h.call('projects:open', { folder: repo })) as ProjectRecord;
    expect(await h.call('projects:worktrees', p.id)).toEqual({ projectId: p.id, worktrees: h.worktrees });

    const broken = harness({ worktreeList: async () => null });
    expect(await broken.call('projects:worktrees', p.id)).toEqual({ projectId: p.id, worktrees: null });
  });
});

describe('the store keeps projects across a relaunch, and drops what it cannot use', () => {
  it('round-trips, and loads a duplicate repo as one card', async () => {
    const h = harness();
    const p = (await h.call('projects:open', { folder: repo })) as ProjectRecord;
    store.save();
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'workspace.json'), 'utf8')) as {
      projects: unknown[];
    };
    raw.projects.push({ ...p, id: 'dupe' }, { id: 'broken' });
    fs.writeFileSync(path.join(dir, 'workspace.json'), JSON.stringify(raw));

    const again = new WorkspaceStore(path.join(dir, 'workspace.json'));
    stores.push(again);
    again.load();
    expect(again.listProjects().map((x) => x.id)).toEqual([p.id]);
  });

  it('gives an off-palette colour a palette one, and keeps one record per id (#1637 review)', async () => {
    const h = harness();
    const p = (await h.call('projects:open', { folder: repo })) as ProjectRecord;
    store.save();
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'workspace.json'), 'utf8')) as {
      projects: ProjectRecord[];
    };
    raw.projects[0].color = 'red; background: url(x)';
    raw.projects.push({ ...p, commonDir: path.join(repo, 'other', '.git') });
    fs.writeFileSync(path.join(dir, 'workspace.json'), JSON.stringify(raw));

    const again = new WorkspaceStore(path.join(dir, 'workspace.json'));
    stores.push(again);
    again.load();
    const list = again.listProjects();
    expect(list.map((x) => x.id)).toEqual([p.id]);
    expect((GROUP_PALETTE as readonly string[]).includes(list[0].color)).toBe(true);
  });
});

// Issue 2254: a project has its PM from the moment it is there. Which session
// that is, is `pm/project-pm.test.ts`; this is when it is asked for.
describe("a project's PM", () => {
  const withPms = () => {
    const h = harness();
    const said: unknown[][] = [];
    const handlers = new Map<string, Handler>();
    const log: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, child: () => log };
    const git: ProjectGit = { commonDir: async () => path.join(repo, '.git'), worktreeList: async () => h.worktrees };
    const pms: ProjectIpcExtras['pms'] = {
      ensure: async (id) => {
        said.push(['ensure', id]);
        store.upsertProject({ ...store.listProjects().find((p) => p.id === id)!, pm: 'card-pm' });
        return 'card-pm';
      },
      renamed: (before, after) => void said.push(['renamed', before.name, after.name]),
      removed: (p) => void said.push(['removed', p.id, p.pm]),
      arrange: (projectId, ids) => (said.push(['arrange', projectId, ids]), true),
    };
    const broker = { handle: (c: string, fn: Handler) => handlers.set(c, fn) } as unknown as IpcBroker;
    registerProjectIpc(store, git, broker, log, { pms } as ProjectIpcExtras);
    return { said, call: (c: string, ...a: unknown[]) => handlers.get(c)!({}, ...a) };
  };

  it('is there in the answer to opening one, and is not made again when the same repo is opened twice', async () => {
    const h = withPms();
    const p = (await h.call('projects:open', { folder: repo })) as ProjectRecord;
    expect(p.pm).toBe('card-pm');
    expect(h.said).toEqual([['ensure', p.id]]);
    await h.call('projects:open', { folder: repo });
    expect(store.listProjects()).toHaveLength(1);
  });

  it('hears of a new name and of the project going, with what the record held', async () => {
    const h = withPms();
    const p = (await h.call('projects:open', { folder: repo })) as ProjectRecord;
    h.said.length = 0;
    await h.call('projects:update', p.id, { name: 'Shop' });
    expect(h.said).toEqual([['renamed', p.name, 'Shop']]);
    // the window cannot say which session it is
    await h.call('projects:update', p.id, { pm: 'another' });
    expect(store.listProjects()[0].pm).toBe('card-pm');
    h.said.length = 0;
    await h.call('projects:remove', p.id);
    expect(h.said).toEqual([['removed', p.id, 'card-pm']]);
  });

  it('takes a new order of the PMs, and nothing that is not one (issue 2354)', () => {
    const h = withPms();
    expect(h.call('projects:orderPms', 'p', ['b', 'a'])).toBe(true);
    for (const bad of [['p'], ['p', 'a'], ['p', ['a', 7]], [3, ['a']]]) expect(h.call('projects:orderPms', ...bad)).toBe(false);
    expect(h.said).toEqual([['arrange', 'p', ['b', 'a']]]);
  });
});
