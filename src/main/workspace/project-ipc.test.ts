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
import type { ProjectGroupRecord } from '../../shared/project-groups';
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

  it('keeps the worktree sections’ order in pathKey form, refuses one that is not paths, and clears it with [] (issue 1869)', async () => {
    const h = harness();
    const p = (await h.call('projects:open', { folder: repo })) as ProjectRecord;
    const ordered = (await h.call('projects:update', p.id, {
      worktreeOrder: ['C:\\Projects\\WT-2\\', 'c:/projects/wt-2', 'C:/Projects/wt-1'],
    })) as ProjectRecord;
    expect(ordered.worktreeOrder).toEqual(['c:/projects/wt-2', 'c:/projects/wt-1']);
    expect(await h.call('projects:update', p.id, { worktreeOrder: ['relative/path'] })).toBeNull();
    expect(await h.call('projects:update', p.id, { worktreeOrder: 'C:/x' })).toBeNull();
    expect(store.listProjects()[0].worktreeOrder).toEqual(['c:/projects/wt-2', 'c:/projects/wt-1']);
    const cleared = (await h.call('projects:update', p.id, { worktreeOrder: [] })) as ProjectRecord;
    expect(cleared.worktreeOrder).toBeUndefined();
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

// #1801. Several projects under one heading. The order is still the order of
// the project list; a group's projects sit together in it.
describe('project groups (#1801)', () => {
  const rec = (id: string): ProjectRecord => ({
    id,
    name: id.toUpperCase(),
    color: GROUP_PALETTE[0],
    commonDir: path.join(repo, id, '.git'),
    primaryPath: path.join(repo, id),
    hiddenWorktrees: [],
  });
  const ids = (s: WorkspaceStore = store): string[] => s.listProjects().map((p) => p.id);
  const members = (s: WorkspaceStore = store): string[][] => s.listProjectGroups().map((g) => g.projectIds);
  const reload = (): WorkspaceStore => {
    store.save();
    const again = new WorkspaceStore(path.join(dir, 'workspace.json'));
    stores.push(again);
    again.load();
    return again;
  };
  const seeded = (): ReturnType<typeof harness> => {
    const h = harness();
    for (const id of ['sb', 'native', 'managed', 'common']) store.upsertProject(rec(id));
    return h;
  };
  const make = (h: ReturnType<typeof harness>, name: string, projectId: string): ProjectGroupRecord =>
    h.call('projectGroups:create', name, projectId) as ProjectGroupRecord;

  it('with no groups nothing about the projects changes', () => {
    seeded();
    expect(store.listProjectGroups()).toEqual([]);
    expect(ids()).toEqual(['sb', 'native', 'managed', 'common']);
    expect(ids(reload())).toEqual(['sb', 'native', 'managed', 'common']);
  });

  it('makes a group from a project, adds two more, and all of it survives a relaunch', () => {
    const h = seeded();
    const g = make(h, '  Protection PLUS 5 ', 'native');
    expect(g).toMatchObject({ name: 'Protection PLUS 5', projectIds: ['native'] });
    expect((GROUP_PALETTE as readonly string[]).includes(g.color)).toBe(true);
    expect(h.call('projects:setGroup', 'common', g.id)).toBe(true);
    expect(h.call('projects:setGroup', 'managed', g.id)).toBe(true);
    expect(members()).toEqual([['native', 'common', 'managed']]);
    // the members sit together in the stored order, where the group is
    expect(ids()).toEqual(['sb', 'native', 'common', 'managed']);
    const again = reload();
    expect(members(again)).toEqual([['native', 'common', 'managed']]);
    expect(ids(again)).toEqual(['sb', 'native', 'common', 'managed']);
    expect(again.listProjectGroups()[0].name).toBe('Protection PLUS 5');
  });

  it('taking out the last project removes the group; deleting a group keeps its projects', () => {
    const h = seeded();
    const g = make(h, 'One', 'native');
    expect(h.call('projects:setGroup', 'native', null)).toBe(true);
    expect(store.listProjectGroups()).toEqual([]);
    expect(ids()).toEqual(['sb', 'native', 'managed', 'common']);
    expect(h.call('projects:setGroup', 'native', g.id)).toBe(false);

    const g2 = make(h, 'Two', 'managed');
    h.call('projects:setGroup', 'common', g2.id);
    expect(h.call('projectGroups:remove', g2.id)).toBe(true);
    expect(store.listProjectGroups()).toEqual([]);
    expect(ids()).toEqual(['sb', 'native', 'managed', 'common']);
    expect(h.call('projectGroups:remove', g2.id)).toBe(false);
  });

  it('a project is in one group at most', () => {
    const h = seeded();
    const one = make(h, 'One', 'native');
    const two = make(h, 'Two', 'managed');
    expect(h.call('projects:setGroup', 'native', two.id)).toBe(true);
    // "One" lost its only project and is gone
    expect(store.listProjectGroups().map((g) => g.id)).toEqual([two.id]);
    expect(members()).toEqual([['managed', 'native']]);
    expect(one.id).not.toBe(two.id);
  });

  it('groups and loose projects reorder together, and the order survives a relaunch', () => {
    const h = seeded();
    const g = make(h, 'G', 'native');
    h.call('projects:setGroup', 'managed', g.id);
    // the group to the top, over the loose project
    expect(
      h.call('projects:arrange', { kind: 'projectGroup', id: g.id }, { groupId: null, before: { kind: 'project', id: 'sb' } })
    ).toBe(true);
    expect(ids()).toEqual(['native', 'managed', 'sb', 'common']);
    // a loose project to the very top
    expect(
      h.call('projects:arrange', { kind: 'project', id: 'common' }, { groupId: null, before: { kind: 'projectGroup', id: g.id } })
    ).toBe(true);
    expect(ids()).toEqual(['common', 'native', 'managed', 'sb']);
    // inside the group
    expect(
      h.call('projects:arrange', { kind: 'project', id: 'managed' }, { groupId: g.id, before: { kind: 'project', id: 'native' } })
    ).toBe(true);
    expect(members()).toEqual([['managed', 'native']]);
    const again = reload();
    expect(ids(again)).toEqual(['common', 'managed', 'native', 'sb']);
    expect(members(again)).toEqual([['managed', 'native']]);
  });

  it('the old one-project move keeps a group together', () => {
    const h = seeded();
    const g = make(h, 'G', 'native');
    h.call('projects:setGroup', 'managed', g.id);
    // "sb" between the two members is not a place: the members stay together
    h.call('projects:move', 'sb', 'managed');
    const order = ids();
    expect(Math.abs(order.indexOf('native') - order.indexOf('managed'))).toBe(1);
    expect(order.slice().sort()).toEqual(['common', 'managed', 'native', 'sb']);
  });

  it('removing a project takes it out of its group, and an emptied group goes', () => {
    const h = seeded();
    const g = make(h, 'G', 'native');
    h.call('projects:setGroup', 'managed', g.id);
    expect(h.call('projects:remove', 'native')).toBe(true);
    expect(members()).toEqual([['managed']]);
    expect(h.call('projects:remove', 'managed')).toBe(true);
    expect(store.listProjectGroups()).toEqual([]);
  });

  it('renames and recolours a group; refuses an empty name and a colour off the palette', () => {
    const h = seeded();
    const g = make(h, 'G', 'native');
    expect(h.call('projectGroups:update', g.id, { name: 'Renamed' })).toMatchObject({ name: 'Renamed' });
    expect(h.call('projectGroups:update', g.id, { color: GROUP_PALETTE[2] })).toMatchObject({ color: GROUP_PALETTE[2] });
    expect(h.call('projectGroups:update', g.id, { name: '   ' })).toBeNull();
    expect(h.call('projectGroups:update', g.id, { color: 'red; background: url(x)' })).toBeNull();
    expect(h.call('projectGroups:update', 'nope', { name: 'x' })).toBeNull();
    expect(store.listProjectGroups()[0]).toMatchObject({ name: 'Renamed', color: GROUP_PALETTE[2] });
  });

  it('refuses malformed requests, writing nothing', () => {
    const h = seeded();
    expect(h.call('projectGroups:create', '', 'native')).toBeNull();
    expect(h.call('projectGroups:create', 'G', 42)).toBeNull();
    expect(h.call('projectGroups:create', 'G', 'gone')).toBeNull();
    expect(h.call('projects:setGroup', 'native', 42)).toBe(false);
    expect(h.call('projects:setGroup', 'native', 'gone')).toBe(false);
    expect(h.call('projects:arrange', { kind: 'session', id: 'x' }, { groupId: null, before: null })).toBe(false);
    expect(h.call('projects:arrange', { kind: 'project', id: 'native' }, 'nonsense')).toBe(false);
    expect(store.listProjectGroups()).toEqual([]);
    expect(ids()).toEqual(['sb', 'native', 'managed', 'common']);
  });

  it('loads a damaged file fail-open: gone projects dropped, empty groups dropped, one group per project', () => {
    const h = seeded();
    const g = make(h, 'G', 'native');
    store.save();
    const raw = JSON.parse(fs.readFileSync(path.join(dir, 'workspace.json'), 'utf8')) as {
      projectGroups: unknown[];
    };
    raw.projectGroups = [
      { ...(raw.projectGroups[0] as object), projectIds: ['native', 'gone', 'common'] },
      { id: 'second', name: 'Second', color: GROUP_PALETTE[1], projectIds: ['common', 'sb'] },
      { id: 'empty', name: 'Empty', color: GROUP_PALETTE[1], projectIds: ['gone'] },
      { id: 'bad-colour', name: 'Bad', color: 'red; x', projectIds: ['managed'] },
      'not a group',
    ];
    fs.writeFileSync(path.join(dir, 'workspace.json'), JSON.stringify(raw));
    const again = new WorkspaceStore(path.join(dir, 'workspace.json'));
    stores.push(again);
    again.load();
    const groups = again.listProjectGroups();
    expect(groups.map((x) => [x.id, x.projectIds])).toEqual([
      [g.id, ['native', 'common']],
      ['second', ['sb']],
      ['bad-colour', ['managed']],
    ]);
    expect((GROUP_PALETTE as readonly string[]).includes(groups[2].color)).toBe(true);
    // every project is still there, each group's members together
    expect(ids(again).slice().sort()).toEqual(['common', 'managed', 'native', 'sb']);
    expect(ids(again)).toEqual(['sb', 'native', 'common', 'managed']);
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
});
