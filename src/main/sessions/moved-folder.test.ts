// A card whose folder was renamed or moved (issue 2190), on real folders, real
// repositories, the real workspace store and the real git: what is under test
// is what is left true on the disk and in the record afterwards.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { cleanupTempDirs, tempDir } from '../../test-temp-dirs';
import { pathKey, type ProjectRecord } from '../../shared/projects';
import { otherProjectOf, plainOrigin, repoMarkOf, type MovedFolderDone, type MovedFolderLook } from '../../shared/moved-folder';
import type { ProviderCapabilities } from '../extensibility/contributions';
import { GitService } from '../git/git-service';
import type { Logger } from '../log/logger';
import { locateFiledConversation } from '../transcripts/locate';
import { conversationExists, slugForCwd } from '../transcripts/paths';
import { RepoGitQueue } from '../workspace/repo-git-queue';
import { WorkspaceStore, type PersistedSession } from '../workspace/store';
import { folderState, mapInto, nearestFolder, oldRootOf, volumeOf } from './folder-moves';
import { MovedFolders, type MovedFolderDeps } from './moved-folder';

const CONV = '21902190-aaaa-4bbb-8ccc-dddddddddddd';
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();

let base: string;
let projectsRoot: string;
let store: WorkspaceStore;
let running: Set<string>;
let changed: ReturnType<typeof vi.fn<() => void>>;
let pm: ReturnType<typeof vi.fn<MovedFolderDeps['movePmJobs']>>;

beforeEach(() => {
  // as the disk spells it: a short Windows name is not what is under test
  base = fs.realpathSync.native(tempDir('sb-moved-'));
  projectsRoot = path.join(base, 'claude-projects');
  fs.mkdirSync(projectsRoot);
  store = new WorkspaceStore(path.join(tempDir('sb-moved-ws-'), 'workspace.json'));
  store.load();
  running = new Set();
  changed = vi.fn<() => void>();
  pm = vi.fn<MovedFolderDeps['movePmJobs']>();
});
afterEach(() => {
  store.save();
  cleanupTempDirs();
});

const AIS: Record<string, ProviderCapabilities | undefined> = {
  'claude-code': {
    transcripts: { projectsRoot: () => projectsRoot },
    resume: {
      fromAnyFolder: true,
      canResume: (q: { projectsRoot: string; folder: string; nativeSessionId: string }) =>
        conversationExists(q.projectsRoot, q.folder, q.nativeSessionId),
      locate: (q: { projectsRoot: string; nativeSessionId: string }) =>
        locateFiledConversation(q.projectsRoot, q.nativeSessionId)?.folder ?? null,
    },
  } as unknown as ProviderCapabilities,
  unknown: { resume: { canResume: () => true } },
  forgetful: {},
};

function folders(over: Partial<MovedFolderDeps> = {}): MovedFolders {
  const log = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
  return new MovedFolders({
    cards: { list: () => store.listSessions(), upsert: (s) => store.upsertSession(s) },
    running: (id) => running.has(id),
    capabilitiesOf: (id) => AIS[id],
    providerName: (id) => `AI ${id}`,
    git: new GitService(),
    queue: new RepoGitQueue(),
    projects: { list: () => store.listProjects(), upsert: (p) => store.upsertProject(p) },
    movePins: (where) => store.movePinnedFolders(where),
    movePmJobs: pm,
    changed,
    log,
    ...over,
  });
}

const dir = (...at: string[]): string => {
  const p = path.join(base, ...at);
  fs.mkdirSync(p, { recursive: true });
  return p;
};
const at = (...p: string[]): string => path.join(base, ...p);

function card(id: string, folder: string, over: Partial<PersistedSession> = {}): PersistedSession {
  const c: PersistedSession = {
    id,
    identity: { title: id, folder, providerId: 'claude-code', accentColor: 'var(--accent-teal)' },
    layoutSlot: 0,
    suspendedAt: '',
    ...over,
  };
  store.upsertSession(c);
  return c;
}
const saved = (id: string): PersistedSession => store.listSessions().find((c) => c.id === id)!;

/** A conversation filed under `folder`, the way Claude files one. */
function file(folder: string, id = CONV): void {
  const d = path.join(projectsRoot, slugForCwd(folder));
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, `${id}.jsonl`), JSON.stringify({ type: 'user', cwd: folder }) + '\n');
}

function repo(folder: string, origin?: string): string {
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'README.md'), `# ${path.basename(folder)} ${Math.random()}\n`);
  git(folder, 'init', '-q', '-b', 'main');
  git(folder, 'add', '.');
  git(folder, 'commit', '-q', '-m', 'init');
  if (origin) git(folder, 'remote', 'add', 'origin', origin);
  return folder;
}
function project(id: string, primaryPath: string, over: Partial<ProjectRecord> = {}): void {
  store.upsertProject({
    id,
    name: id,
    color: '#112233',
    commonDir: path.join(primaryPath, '.git'),
    primaryPath,
    hiddenWorktrees: [],
    ...over,
  });
}
const projectOf = (id: string): ProjectRecord => store.listProjects().find((p) => p.id === id)!;

const look = async (id: string, to: string): Promise<MovedFolderLook> => {
  const r = await folders().look({ cardId: id, folder: saved(id)?.identity.folder ?? '', to });
  if (!r.ok) throw new Error(r.reason);
  return r;
};
const move = async (id: string, to: string, others: string[] = [], over: Partial<MovedFolderDeps> = {}): Promise<MovedFolderDone> => {
  const r = await folders(over).move({ cardId: id, folder: saved(id)?.identity.folder ?? '', to, others });
  if (!r.ok) throw new Error(r.reason);
  return r;
};

describe('where things are', () => {
  it('tells a folder that is gone from one that is there, and from a drive that is', () => {
    expect(folderState(dir('a'))).toBe('there');
    expect(folderState(at('nope', 'deeper'))).toBe('gone');
    fs.writeFileSync(at('file'), '');
    expect(folderState(at('file'))).toBe('there');
    const only = (there: string[], code = 'ENOENT') => (p: string) => {
      if (there.includes(p)) return {};
      throw Object.assign(new Error(code), { code });
    };
    expect(folderState('Q:\\work\\app', only([]))).toBe('drive-gone');
    expect(folderState('Q:\\work\\app', only(['Q:\\']))).toBe('gone');
    expect(folderState('Q:\\', only([]))).toBe('drive-gone');
    expect(folderState('\\\\nas\\share\\app', only([], 'UNKNOWN'))).toBe('drive-gone');
    expect(folderState('/Volumes/Stick/app', only([]))).toBe('drive-gone');
    expect(folderState('/Volumes/Stick/app', only(['/Volumes/Stick']))).toBe('gone');
    expect(folderState('/home/me/app', only([]))).toBe('gone');
    // it may not be read, so it has not moved
    expect(folderState('Q:\\work\\app', only(['Q:\\'], 'EACCES'))).toBe('there');
    expect(volumeOf('/home/me')).toBeUndefined();
  });

  it('opens the picker in the nearest folder that is still there', async () => {
    const parent = dir('work');
    expect(await nearestFolder(at('work', 'gone', 'sub'))).toBe(parent);
    expect(await nearestFolder(42)).toBeUndefined();
    expect(await nearestFolder('relative')).toBeUndefined();
  });

  it('finds the place of a path under the new folder', () => {
    expect(mapInto(at('old', 'sub', 'x'), at('old'), at('new'))).toBe(at('new', 'sub', 'x'));
    expect(mapInto(at('old'), at('old'), at('new'))).toBe(at('new'));
    expect(mapInto(at('older'), at('old'), at('new'))).toBeUndefined();
    expect(oldRootOf(at('old', 'pkg'), at('new', 'pkg'), at('new'))).toBe(at('old'));
    expect(oldRootOf(at('old'), at('new'), at('new'))).toBe(at('old'));
    expect(oldRootOf(at('old'), at('mono', 'app'), at('mono'))).toBeUndefined();
  });
});

describe('the card', () => {
  it('starts in the new folder with everything else it had, and its conversation is still found', async () => {
    const old = at('old');
    file(old);
    const before = card('c', old, {
      nativeSessionId: CONV,
      groupId: 'g',
      note: { text: 'left off here', at: 1 } as never,
      autonomy: 'plan',
    });
    const r = await move('c', dir('new'));
    expect(r).toEqual({ ok: true, moved: [{ cardId: 'c', folder: at('new') }], notes: [] });
    expect(saved('c')).toEqual({
      ...before,
      identity: { ...before.identity, folder: at('new') },
      filedUnder: old,
    });
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('keeps where the conversation is filed: a worktree in the old folder, or one elsewhere that is there', async () => {
    const old = at('old');
    const inside = path.join(old, '.claude', 'worktrees', 'x');
    file(inside);
    card('in', old, { nativeSessionId: CONV, workFolder: inside });
    const tree = dir('trees', 'y');
    const other = CONV.replace('2190', '2191');
    file(tree, other);
    card('out', old, { nativeSessionId: other, workFolder: tree });
    await move('in', dir('new'), ['out']);
    expect(saved('in')).toMatchObject({ filedUnder: inside, identity: { folder: at('new') } });
    expect(saved('in').workFolder).toBeUndefined();
    expect(saved('out')).toMatchObject({ workFolder: tree, filedUnder: old });
  });

  it('is refused by name for everything that is not a missing folder and a real one', async () => {
    card('c', at('old'));
    const ask = (over: Record<string, unknown>) => folders().look({ cardId: 'c', folder: at('old'), to: dir('new'), ...over });
    expect(await ask({ cardId: '' })).toEqual({ ok: false, reason: 'bad-request' });
    expect(await ask({ to: 7 })).toEqual({ ok: false, reason: 'bad-request' });
    expect(await folders().look(null)).toEqual({ ok: false, reason: 'bad-request' });
    expect(await folders().move({ cardId: 'c', folder: at('old'), to: dir('new') })).toEqual({ ok: false, reason: 'bad-request' });
    expect(await ask({ to: at('nowhere') })).toEqual({ ok: false, reason: 'no-folder' });
    running.add('c');
    expect(await ask({})).toEqual({ ok: false, reason: 'running' });
    running.clear();
    dir('old');
    expect(await ask({})).toEqual({ ok: false, reason: 'not-missing' });
    expect(saved('c').identity.folder).toBe(at('old'));
  });

  it('one main has no record of only needs the window to know', async () => {
    const r = await folders().move({ cardId: 'ghost', folder: at('old'), to: dir('new'), others: [] });
    expect(r).toMatchObject({ ok: true, moved: [{ cardId: 'ghost', folder: at('new') }] });
    expect(store.listSessions()).toEqual([]);
  });

  it('says what becomes of the conversation, by what is known of its AI', async () => {
    const old = at('old');
    dir('new');
    card('none', old);
    card('here', old, { nativeSessionId: CONV });
    expect((await look('none', at('new'))).conversation).toBe('none');
    // an id without a conversation on the disk: nothing to lose
    expect((await look('here', at('new'))).conversation).toBe('none');
    file(old);
    expect((await look('here', at('new'))).conversation).toBe('goes-on');
    const ai = (id: string, providerId: string) =>
      card(id, old, { nativeSessionId: 'x1', identity: { title: id, folder: old, providerId } });
    ai('maybe', 'unknown');
    ai('never', 'forgetful');
    expect(await look('maybe', at('new'))).toMatchObject({ conversation: 'may-start-new', aiName: 'AI unknown' });
    expect((await look('never', at('new'))).conversation).toBe('starts-new');
  });
});

describe('the other cards of that folder', () => {
  beforeEach(() => {
    const old = at('old');
    card('c', old);
    card('same', old, { pinned: true } as never);
    card('sub', path.join(old, 'pkg'));
    card('left', path.join(old, 'dropped'));
    card('live', old);
    card('beside', at('older'));
    running.add('live');
    dir('new', 'pkg');
  });

  it('are the ones in it or below it that have a place there; a running one is not', async () => {
    const r = await look('c', at('new'));
    expect(r.others.map((o) => o.cardId)).toEqual(['same', 'sub']);
    expect(r.stay).toEqual(['left']);
  });

  it('go when they are named, each to its own place, and stay when they are not', async () => {
    const r = await move('c', at('new'), ['sub', 'left', 'live', 'beside', 'nobody']);
    expect(r.moved).toEqual([
      { cardId: 'c', folder: at('new') },
      { cardId: 'sub', folder: at('new', 'pkg') },
    ]);
    expect(['same', 'left', 'live', 'beside'].map((id) => saved(id).identity.folder)).toEqual([
      at('old'),
      at('old', 'dropped'),
      at('old'),
      at('older'),
    ]);
  });
});

// several real git runs each, which a busy machine makes slow
describe('another project', { timeout: 30_000 }, () => {
  it('a remote is one place however it is written, and nothing secret is kept', () => {
    const same = [
      'https://github.com/acme/app.git',
      'https://user:token@github.com/acme/app',
      'git@github.com:acme/app.git',
      'ssh://git@github.com:22/acme/app/',
    ];
    expect(new Set(same.map(plainOrigin))).toEqual(new Set(['github.com/acme/app']));
    expect(plainOrigin('https://x.test/a.git?token=secret')).toBe('x.test/a');
    expect(plainOrigin('C:\\repos\\app.git')).toBe('C:/repos/app');
    expect(plainOrigin('  ')).toBeUndefined();
    expect(repoMarkOf({ origin: 3, first: ['zz'] })).toBeUndefined();
  });

  it('only what is known of both folders counts', () => {
    const [a, b] = ['a'.repeat(40), 'b'.repeat(40)];
    expect(otherProjectOf({ origin: 'x/a' }, { origin: 'X/A' })).toBeUndefined();
    expect(otherProjectOf({ origin: 'x/a' }, { origin: 'x/b' })).toEqual({ by: 'origin', was: 'x/a', now: 'x/b' });
    expect(otherProjectOf({ first: [a] }, { first: [b] })).toEqual({ by: 'history' });
    expect(otherProjectOf({ first: [a, b] }, { first: [b] })).toBeUndefined();
    expect(otherProjectOf({ origin: 'x/a' }, { first: [b] })).toBeUndefined();
    expect(otherProjectOf(undefined, { origin: 'x/b' })).toBeUndefined();
    expect(otherProjectOf({ origin: 'x/a' }, undefined)).toBeUndefined();
  });

  it('is asked about when the picked folder has another first commit, and not for the folder itself', async () => {
    const f = folders();
    const old = repo(at('old'), 'https://me:secret@x.test/acme/app.git');
    card('c', old);
    f.noteStarted('c', old);
    await vi.waitFor(() => expect(saved('c').repoMark).toBeDefined());
    expect(saved('c').repoMark).toEqual({ origin: 'x.test/acme/app', first: [git(old, 'rev-parse', 'HEAD')] });
    fs.renameSync(old, at('new'));
    expect((await look('c', at('new'))).otherProject).toBeUndefined();
    repo(at('stranger'));
    expect((await look('c', at('stranger'))).otherProject).toEqual({ by: 'history' });
    repo(at('fork'), 'https://x.test/other/app');
    expect((await look('c', at('fork'))).otherProject).toMatchObject({ by: 'origin', now: 'x.test/other/app' });
    // no repository at all is not plainly another one
    expect((await look('c', dir('plain'))).otherProject).toBeUndefined();
  });

  it('a card that never said which repository it was in is not asked', async () => {
    card('c', at('old'));
    repo(at('stranger'), 'https://x.test/b');
    expect((await look('c', at('stranger'))).otherProject).toBeUndefined();
  });
});

describe('the project of the folder', { timeout: 30_000 }, () => {
  it('follows its main folder, with its settings and what it knows of its worktrees, and git is mended', async () => {
    const old = repo(at('old'));
    const inside = path.join(old, '.claude', 'worktrees', 'in');
    const outside = at('trees', 'out');
    git(old, 'worktree', 'add', '-q', '-b', 'in', inside);
    git(old, 'worktree', 'add', '-q', '-b', 'out', outside);
    project('P', old, {
      setupCommand: 'npm ci',
      made: [pathKey(inside), pathKey(outside)],
      purposes: { [pathKey(inside)]: 'a fix' },
      worktreeOrder: [pathKey(outside), pathKey(old), pathKey(inside)],
      hiddenWorktrees: [pathKey(inside)],
    });
    card('c', old);
    fs.renameSync(old, at('new'));
    const r = await move('c', at('new'));
    expect(r.notes).toEqual([{ kind: 'links-mended' }]);
    const now = at('new', '.claude', 'worktrees', 'in');
    expect(projectOf('P')).toEqual({
      id: 'P',
      name: 'P',
      color: '#112233',
      setupCommand: 'npm ci',
      primaryPath: at('new'),
      commonDir: at('new', '.git'),
      made: [pathKey(now), pathKey(outside)],
      purposes: { [pathKey(now)]: 'a fix' },
      worktreeOrder: [pathKey(outside), pathKey(at('new')), pathKey(now)],
      hiddenWorktrees: [pathKey(now)],
    });
    // git itself agrees, from both worktrees and about both
    for (const tree of [now, outside]) expect(git(tree, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe(path.basename(tree));
    const listed = (await new GitService().worktreeList(at('new')))!;
    expect(listed.map((w) => pathKey(w.path))).toEqual([at('new'), now, outside].map(pathKey));
    expect(listed.some((w) => w.prunable)).toBe(false);
  });

  it('follows when the card sat in a part of it, and when the repository lies below the moved folder', async () => {
    repo(at('old'));
    fs.mkdirSync(at('old', 'pkg'));
    project('P', at('old'));
    card('c', at('old', 'pkg'));
    fs.renameSync(at('old'), at('new'));
    await move('c', at('new', 'pkg'));
    expect(projectOf('P').primaryPath).toBe(at('new'));

    repo(at('work', 'app'));
    project('Q', at('work', 'app'));
    card('d', at('work'));
    fs.renameSync(at('work'), at('jobs'));
    const r = await move('d', at('jobs'));
    expect(projectOf('Q')).toMatchObject({ primaryPath: at('jobs', 'app'), commonDir: at('jobs', 'app', '.git') });
    expect(r.notes).toEqual([]);
  });

  it('stays when the new folder is another project already, or another repository, and the card says so', async () => {
    repo(at('old'), 'https://x.test/a');
    project('P', at('old'));
    card('c', at('old'), { repoMark: { origin: 'x.test/a' } });
    fs.rmSync(at('old'), { recursive: true });
    repo(at('taken'), 'https://x.test/a');
    project('T', at('taken'));
    expect((await move('c', at('taken'))).notes).toEqual([{ kind: 'project-taken', name: 'P', other: 'T' }]);
    expect(projectOf('P').primaryPath).toBe(at('old'));

    card('d', at('old'), { repoMark: { origin: 'x.test/a' } });
    repo(at('else'), 'https://x.test/b');
    expect((await move('d', at('else'))).notes).toEqual([{ kind: 'project-stays', name: 'P' }]);
    expect(projectOf('P').primaryPath).toBe(at('old'));
    expect(saved('d').identity.folder).toBe(at('else'));
  });

  it('is left alone while its folder is still there', async () => {
    repo(at('old'));
    project('P', at('old'));
    card('c', at('old', 'gone-part'));
    repo(at('elsewhere'));
    fs.mkdirSync(at('elsewhere', 'gone-part'));
    await move('c', at('elsewhere', 'gone-part'));
    expect(projectOf('P').primaryPath).toBe(at('old'));
  });

  it('keeps a worktree that moved, under its new name, and git is mended', async () => {
    const main = repo(at('main'));
    const tree = at('trees', 'a');
    git(main, 'worktree', 'add', '-q', '-b', 'a', tree);
    project('P', main, { made: [pathKey(tree)], purposes: { [pathKey(tree)]: 'a fix' } });
    card('w', tree);
    fs.renameSync(tree, at('trees', 'b'));
    const r = await move('w', at('trees', 'b'));
    expect(r.notes).toEqual([{ kind: 'links-mended' }]);
    expect(projectOf('P')).toMatchObject({
      primaryPath: main,
      made: [pathKey(at('trees', 'b'))],
      purposes: { [pathKey(at('trees', 'b'))]: 'a fix' },
    });
    expect(git(main, 'worktree', 'list').split('\n')).toHaveLength(2);
    expect(git(main, 'worktree', 'list')).not.toContain('prunable');
  });

  it('says what to run when git cannot mend the links, and keeps the names git still has', async () => {
    const old = repo(at('old'));
    const inside = path.join(old, 'trees', 'in');
    git(old, 'worktree', 'add', '-q', '-b', 'in', inside);
    project('P', old, { made: [pathKey(inside)] });
    card('c', old);
    fs.renameSync(old, at('new'));
    const real = new GitService();
    const r = await move('c', at('new'), [], {
      git: {
        root: (f, ms) => real.root(f, ms),
        commonDir: (f, ms) => real.commonDir(f, ms),
        worktreeList: (f, ms) => real.worktreeList(f, ms),
        repoMark: (f, ms) => real.repoMark(f, ms),
        worktreeRepair: () => Promise.resolve({ ok: false, reason: 'no' }),
      },
    });
    const [note] = r.notes;
    expect(note).toMatchObject({ kind: 'links-broken', folder: at('new') });
    expect((note as { command: string }).command).toMatch(/^git worktree repair ".*in"$/);
    expect(projectOf('P')).toMatchObject({ primaryPath: at('new'), made: [pathKey(inside)] });
    expect(saved('c').identity.folder).toBe(at('new'));
  });

  it('says what to run for a worktree whose main folder has moved as well', async () => {
    const main = repo(at('main'));
    git(main, 'worktree', 'add', '-q', '-b', 'a', at('a'));
    card('w', at('a'));
    fs.renameSync(at('a'), at('b'));
    fs.renameSync(main, at('main2'));
    const r = await move('w', at('b'));
    expect(r.notes).toHaveLength(1);
    expect(r.notes[0]).toMatchObject({ kind: 'links-broken' });
    expect((r.notes[0] as { folder?: string }).folder).toBeUndefined();
  });
});

describe('what else names the folder', () => {
  it('pinned conversations follow, and join the ones pinned there', async () => {
    const other = CONV.replace('2190', '2191');
    store.setConversationPinned(at('old'), CONV, true, 1);
    store.setConversationPinned(dir('new'), other, true, 2);
    card('c', at('old'));
    await move('c', at('new'));
    expect(store.pinnedConversations(at('old'))).toEqual([]);
    expect(store.pinnedConversations(at('new')).map((p) => p.nativeId)).toEqual([CONV, other]);
  });

  it('job records are told which cards moved, and only of places that are there', async () => {
    card('c', at('old'));
    card('stays', at('old'));
    dir('new', 'pkg');
    await move('c', at('new'));
    const [moved, where] = pm.mock.calls[0];
    expect([...moved]).toEqual([['c', at('old')]]);
    expect(where(at('old', 'pkg'))).toBe(at('new', 'pkg'));
    expect(where(at('old', 'gone'))).toBeUndefined();
    expect(where(at('other'))).toBeUndefined();
  });

  it('a project record that cannot be moved does not keep the card back', async () => {
    card('c', at('old'));
    const r = await move('c', dir('new'), [], {
      projects: {
        list: () => {
          throw new Error('no');
        },
        upsert: () => false,
      },
    });
    expect(r.moved).toHaveLength(1);
  });
});
