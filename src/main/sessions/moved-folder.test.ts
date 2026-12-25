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
import { folderState, mapInto, nearestFolder, oldRootOf, volumeOf, whenDriveAnswers } from './folder-moves';
import { MovedFolders, projectInNewFolder, type MovedFolderDeps } from './moved-folder';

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
    movePmJobs: (moved, where) => pm(moved, where) ?? (() => () => {}),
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
const move = async (
  id: string,
  to: string,
  others: string[] = [],
  over: Partial<MovedFolderDeps> = {},
  more: { projects?: string[] } = {}
): Promise<MovedFolderDone> => {
  const r = await folders(over).move({ cardId: id, folder: saved(id)?.identity.folder ?? '', to, others, ...more });
  if (!r.ok) throw new Error(r.reason);
  return r;
};

describe('where things are', () => {
  it('tells a folder that is gone from one that is there, and from a drive that is', async () => {
    expect(await folderState(dir('a'))).toBe('there');
    expect(await folderState(at('nope', 'deeper'))).toBe('gone');
    fs.writeFileSync(at('file'), '');
    expect(await folderState(at('file'))).toBe('there');
    const only =
      (there: string[], code = 'ENOENT') =>
      (p: string): Promise<unknown> =>
        there.includes(p) ? Promise.resolve({}) : Promise.reject(Object.assign(new Error(code), { code }));
    expect(await folderState('Q:\\work\\app', only([]))).toBe('drive-gone');
    expect(await folderState('Q:\\work\\app', only(['Q:\\']))).toBe('gone');
    expect(await folderState('Q:\\', only([]))).toBe('drive-gone');
    expect(await folderState('\\\\nas\\share\\app', only([], 'UNKNOWN'))).toBe('drive-gone');
    expect(await folderState('/Volumes/Stick/app', only([]))).toBe('drive-gone');
    expect(await folderState('/Volumes/Stick/app', only(['/Volumes/Stick']))).toBe('gone');
    expect(await folderState('/home/me/app', only([]))).toBe('gone');
    // it may not be read, so it has not moved
    expect(await folderState('Q:\\work\\app', only(['Q:\\'], 'EACCES'))).toBe('there');
    expect(volumeOf('/home/me')).toBeUndefined();
  });

  it('a share that does not answer is given a moment, asked once, and does not hold anything up', async () => {
    let asked = 0;
    const dead = (): Promise<unknown> => {
      asked += 1;
      return new Promise(() => {});
    };
    const t0 = Date.now();
    const both = [folderState('\\\\nas\\s\\a', dead, 60), folderState('\\\\nas\\s\\b', dead, 60)];
    expect(await Promise.all(both)).toEqual(['no-answer', 'no-answer']);
    expect(await folderState('\\\\nas\\s\\c', dead, 60)).toBe('no-answer');
    expect(asked).toBe(1);
    expect(Date.now() - t0).toBeLessThan(2_000);
    // the drive answers and the folder does not
    const slow = (p: string): Promise<unknown> => (p === 'Q:\\' ? Promise.resolve({}) : new Promise(() => {}));
    expect(await folderState('Q:\\work', slow, 30)).toBe('no-answer');
  });

  it('has one question open per drive, also when its root is known and its folders are not', async () => {
    // a sleeping disk: Windows still has its root in memory
    let open = 0;
    const sleeping = (p: string): Promise<unknown> => {
      if (p === 'S:\\') return Promise.resolve({});
      open += 1;
      return new Promise(() => {});
    };
    const states = await Promise.all(['a', 'b', 'c', 'd', 'e'].map((n) => folderState(`S:\\${n}`, sleeping, 40)));
    expect(states).toEqual(Array(5).fill('no-answer'));
    expect(open).toBe(1);
  });

  it('goes on looking at a drive that did not answer, once for all its folders, and not for ever', async () => {
    let calls = 0;
    let wake = (): void => {};
    const waking = (): Promise<unknown> => {
      calls += 1;
      return calls === 1 ? new Promise((resolve) => (wake = () => resolve({}))) : Promise.resolve({});
    };
    expect(await folderState('W:\\a', waking, 20)).toBe('no-answer');
    const both = [whenDriveAnswers('W:\\a', waking, 5_000, 10), whenDriveAnswers('W:\\b', waking, 5_000, 10)];
    expect(both[0]).toBe(both[1]);
    wake();
    expect(await Promise.all(both)).toEqual(['answers', 'answers']);
    // an error is no answer to rely on: it is asked again
    let n = 0;
    const late = (): Promise<unknown> =>
      ++n < 4 ? Promise.reject(Object.assign(new Error('x'), { code: 'UNKNOWN' })) : Promise.resolve({});
    expect(await whenDriveAnswers('\\\\nas\\late\\a', late, 5_000, 5)).toBe('answers');
    expect(await whenDriveAnswers('X:\\a', () => new Promise(() => {}), 40, 10)).toBe('no-answer');
    const gone = (): Promise<unknown> => Promise.reject(Object.assign(new Error('x'), { code: 'ENOENT' }));
    expect(await whenDriveAnswers('Y:\\a', gone, 40, 10)).toBe('drive-gone');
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
    // nothing shows that it is the same folder, so the card waits
    expect(r).toEqual({ ok: true, moved: [{ cardId: 'c', folder: at('new') }], notes: [], sure: false });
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
    // a remote can be renamed, and a branch can have a history of its own
    expect(otherProjectOf({ origin: 'x/a', first: [a] }, { origin: 'x/b', first: [a] })).toBeUndefined();
    expect(otherProjectOf({ origin: 'x/a', first: [a] }, { origin: 'x/a', first: [b] })).toBeUndefined();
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
    // it worked in a repository, and this is none
    expect((await look('c', dir('plain'))).otherProject).toEqual({ by: 'none' });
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
    await move('c', at('new', 'pkg'), [], {}, { projects: ['P'] });
    expect(projectOf('P').primaryPath).toBe(at('new'));

    repo(at('work', 'app'));
    project('Q', at('work', 'app'));
    card('d', at('work'));
    fs.renameSync(at('work'), at('jobs'));
    // nothing shows that it is Q's repository, so the user is asked
    expect((await look('d', at('jobs'))).projects).toEqual([
      { id: 'Q', name: 'Q', from: at('work', 'app'), to: at('jobs', 'app') },
    ]);
    const r = await move('d', at('jobs'), [], {}, { projects: ['Q'] });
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
        repoAt: (f, ms) => real.repoAt(f, ms),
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

  it('it is written whole or not at all: a part that throws takes the rest back', async () => {
    repo(at('old'));
    project('P', at('old'));
    store.setConversationPinned(at('old'), CONV, true, 1);
    card('c', at('old'));
    card('d', at('old'));
    fs.renameSync(at('old'), at('new'));
    const f = folders({
      movePmJobs: () => {
        throw new Error('no');
      },
    });
    const r = await f.move({ cardId: 'c', folder: at('old'), to: at('new'), others: ['d'], projects: ['P'] });
    expect(r).toEqual({ ok: false, reason: 'failed' });
    expect([saved('c'), saved('d')].map((c) => c.identity.folder)).toEqual([at('old'), at('old')]);
    expect(projectOf('P').primaryPath).toBe(at('old'));
    expect(store.pinnedConversations(at('old'))).toHaveLength(1);
    expect(store.pinnedConversations(at('new'))).toEqual([]);
    expect(changed).not.toHaveBeenCalled();
  });
});

// ── the review of the first version ─────────────────────────────────────────

/** What git and the project say of a worktree must be the same names. */
const agree = async (id: string): Promise<void> => {
  const p = projectOf(id);
  const listed = (await new GitService().worktreeList(p.primaryPath))!.map((w) => pathKey(w.path));
  for (const k of [...(p.made ?? []), ...Object.keys(p.purposes ?? {}), ...(p.worktreeOrder ?? [])]) expect(listed).toContain(k);
};
const works = (folder: string): string => git(folder, 'rev-parse', '--abbrev-ref', 'HEAD');

describe('the same repository', { timeout: 60_000 }, () => {
  const started = async (f: MovedFolders, id: string, folder: string): Promise<void> => {
    const before = JSON.stringify(saved(id).repoMark);
    f.noteStarted(id, folder);
    await vi.waitFor(() => expect(JSON.stringify(saved(id).repoMark)).not.toBe(before), { timeout: 10_000 });
  };

  it('is still that when its remote was renamed too: the project follows, and the card says it and waits', async () => {
    const f = folders();
    const old = repo(at('old'), 'https://x.test/acme/app');
    project('P', old);
    card('c', old);
    await started(f, 'c', old);
    fs.renameSync(old, at('new'));
    git(at('new'), 'remote', 'set-url', 'origin', 'https://x.test/acme/web-app');
    const l = await look('c', at('new'));
    expect([l.otherProject, l.projects]).toEqual([undefined, []]);
    expect(await move('c', at('new'))).toMatchObject({
      notes: [{ kind: 'other-remote', was: 'x.test/acme/app', now: 'x.test/acme/web-app' }],
      sure: false,
    });
    expect(projectOf('P').primaryPath).toBe(at('new'));
  });

  it('needs no such word when git\'s own links show that it is the one', async () => {
    const f = folders();
    const old = repo(at('old'), 'https://x.test/acme/app');
    git(old, 'worktree', 'add', '-q', '-b', 'in', path.join(old, 'in'));
    project('P', old);
    card('c', old);
    await started(f, 'c', old);
    fs.renameSync(old, at('new'));
    git(at('new'), 'remote', 'set-url', 'origin', 'https://x.test/acme/web-app');
    expect(await move('c', at('new'))).toMatchObject({ notes: [{ kind: 'links-mended' }], sure: true });
  });

  it('two projects from one starter kit share a first commit and are not taken for one', async () => {
    const f = folders();
    const kit = repo(at('kit'));
    for (const n of ['shopA', 'shopB']) {
      git(base, 'clone', '-q', kit, at(n));
      git(at(n), 'remote', 'set-url', 'origin', `https://x.test/me/${n}`);
    }
    project('A', at('shopA'), { color: '#445566' });
    card('c', at('shopA'));
    await started(f, 'c', at('shopA'));
    fs.renameSync(at('shopA'), at('shopA-new'));
    const ask = { cardId: 'c', folder: at('shopA'), others: [] };
    expect(await f.move({ ...ask, to: at('shopB') })).toMatchObject({
      notes: [{ kind: 'other-remote', was: 'x.test/me/shopA', now: 'x.test/me/shopB' }],
      sure: false,
    });
    expect(await f.move({ ...ask, to: at('shopA-new'), again: true })).toMatchObject({ notes: [], sure: true });
    expect(projectOf('A')).toMatchObject({ primaryPath: at('shopA-new'), color: '#445566' });
  });

  it('a card says it too when there is no project', async () => {
    const old = repo(at('old'), 'https://x.test/a');
    card('c', old);
    await started(folders(), 'c', old);
    git(base, 'clone', '-q', old, at('fork'));
    git(at('fork'), 'remote', 'set-url', 'origin', 'https://x.test/fork');
    fs.renameSync(old, at('new'));
    expect(await move('c', at('fork'))).toMatchObject({ notes: [{ kind: 'other-remote', was: 'x.test/a', now: 'x.test/fork' }], sure: false });
  });

  it('is still that on a branch with a history of its own', async () => {
    const f = folders();
    const old = repo(at('old'));
    card('c', old);
    await started(f, 'c', old);
    fs.renameSync(old, at('new'));
    git(at('new'), 'checkout', '-q', '--orphan', 'pages');
    git(at('new'), 'commit', '-q', '-m', 'pages');
    expect((await look('c', at('new'))).otherProject).toBeUndefined();
  });

  it('is read again at each start, so a remote renamed while the app runs is known', async () => {
    const f = folders();
    const old = repo(at('old'), 'https://x.test/a');
    card('c', old);
    await started(f, 'c', old);
    git(old, 'remote', 'set-url', 'origin', 'https://x.test/b');
    await started(f, 'c', old);
    expect(saved('c').repoMark?.origin).toBe('x.test/b');
  });
});

describe('a main folder and its worktrees that moved together', { timeout: 60_000 }, () => {
  let tree: string;
  beforeEach(() => {
    const main = repo(at('P', 'repo'));
    tree = at('P', 'wt');
    git(main, 'worktree', 'add', '-q', '-b', 'wt', tree);
    project('X', main, { made: [pathKey(tree)], purposes: { [pathKey(tree)]: 'a fix' }, worktreeOrder: [pathKey(tree)], worktreeRoot: at('P') });
    card('m', main);
    card('w', tree);
  });
  const allRight = async (main: string, wt: string): Promise<void> => {
    expect(works(wt)).toBe('wt');
    expect(git(main, 'worktree', 'list', '--porcelain')).not.toContain('prunable');
    expect(projectOf('X')).toMatchObject({
      primaryPath: main,
      commonDir: path.join(main, '.git'),
      made: [pathKey(wt)],
      purposes: { [pathKey(wt)]: 'a fix' },
      worktreeRoot: path.dirname(main),
    });
    await agree('X');
  };

  it('are mended from the main folder\'s card, and what is known of them comes along', async () => {
    fs.renameSync(at('P'), at('Q'));
    // the worktree is found by git's own link in it, so nobody has to be asked
    const r = await move('m', at('Q', 'repo'), [], {}, { projects: ['X'] });
    expect(r.notes).toEqual([{ kind: 'links-mended' }]);
    await allRight(at('Q', 'repo'), at('Q', 'wt'));
    // and then the worktree's own card has nothing left to do
    expect((await move('w', at('Q', 'wt'))).notes).toEqual([]);
  });

  it('are mended from a worktree\'s card as well, and the project follows', async () => {
    fs.renameSync(at('P'), at('Q'));
    const l = await look('w', at('Q', 'wt'));
    expect([l.otherProject, l.projects]).toEqual([undefined, []]);
    expect(await move('w', at('Q', 'wt'))).toMatchObject({ notes: [{ kind: 'links-mended' }], sure: true });
    await allRight(at('Q', 'repo'), at('Q', 'wt'));
  });

  it('a worktree somewhere else is mended from the main folder the project knows', async () => {
    // both moved before the app was opened, to places that have nothing in common
    fs.renameSync(at('P', 'repo'), dir('Q') + path.sep + 'repo');
    dir('far', 'away');
    fs.renameSync(tree, at('far', 'away', 'tree'));
    await move('m', at('Q', 'repo'), [], {}, { projects: ['X'] });
    const r = await move('w', at('far', 'away', 'tree'));
    expect(r).toMatchObject({ notes: [{ kind: 'links-mended' }], sure: true });
    expect(works(at('far', 'away', 'tree'))).toBe('wt');
    expect(projectOf('X').made).toEqual([pathKey(at('far', 'away', 'tree'))]);
    await agree('X');
  });
});

describe('a pick that is a mistake', { timeout: 60_000 }, () => {
  it('a project nobody can vouch for is asked about, and stays unless the user says so', async () => {
    fs.mkdirSync(at('old'));
    repo(at('stranger'));
    project('P', at('old'));
    card('c', at('old'));
    fs.rmdirSync(at('old'));
    expect((await look('c', at('stranger'))).projects).toEqual([{ id: 'P', name: 'P', from: at('old'), to: at('stranger') }]);
    const r = await move('c', at('stranger'));
    expect(r).toMatchObject({ notes: [{ kind: 'project-stays', name: 'P' }], sure: false });
    expect(projectOf('P').primaryPath).toBe(at('old'));
  });

  it('a session of a living project is asked about a stranger, though its card has no mark', async () => {
    const main = repo(at('main'));
    git(main, 'worktree', 'add', '-q', '-b', 'a', at('a'));
    project('P', main, { made: [pathKey(at('a'))] });
    card('w', at('a'));
    fs.rmSync(at('a'), { recursive: true });
    repo(at('stranger'));
    expect((await look('w', at('stranger'))).otherProject).toEqual({ by: 'history' });
    expect((await look('w', dir('plain'))).otherProject).toEqual({ by: 'none' });
  });

  it('the parent folder of a project is asked about, and the project stays', async () => {
    const old = repo(at('work', 'old'));
    project('P', old);
    card('c', old);
    fs.renameSync(old, at('work', 'new'));
    expect((await look('c', at('work'))).otherProject).toEqual({ by: 'none' });
    expect((await move('c', at('work'))).notes).toEqual([{ kind: 'project-stays', name: 'P' }]);
    expect(projectOf('P').primaryPath).toBe(old);
  });

  it('can be made good until the card has started: everything that went goes to the right place', async () => {
    const old = repo(at('old'));
    const outside = at('trees', 'out');
    git(old, 'worktree', 'add', '-q', '-b', 'out', outside);
    project('P', old, { made: [pathKey(outside)] });
    file(old);
    card('c', old, { nativeSessionId: CONV });
    card('d', old);
    store.setConversationPinned(old, CONV, true, 1);
    const pmBack = vi.fn(() => () => {});
    pm.mockReturnValue(pmBack);
    fs.cpSync(old, at('copy'), { recursive: true });
    fs.renameSync(old, at('right'));
    const f = folders();
    const ask = { cardId: 'c', folder: old, others: ['d'], projects: ['P'] };
    expect(await f.move({ ...ask, to: at('copy') })).toMatchObject({ ok: true });
    expect(projectOf('P').primaryPath).toBe(at('copy'));
    store.upsertSession({ ...saved('c'), identity: { ...saved('c').identity, title: 'renamed since' } });

    // asked again, it is about the old folder and not about the wrong one
    expect(await f.look({ ...ask, to: at('right'), again: true })).toMatchObject({ from: old, others: [{ cardId: 'd' }] });
    expect(projectOf('P').primaryPath).toBe(at('copy'));
    expect(await f.move({ ...ask, to: at('right'), again: true })).toMatchObject({ ok: true, notes: [{ kind: 'links-mended' }] });
    expect(pmBack).toHaveBeenCalledTimes(1);
    expect(saved('c')).toMatchObject({ identity: { folder: at('right'), title: 'renamed since' }, filedUnder: old });
    expect(saved('d').identity.folder).toBe(at('right'));
    expect(projectOf('P')).toMatchObject({ primaryPath: at('right'), commonDir: at('right', '.git') });
    expect(store.pinnedConversations(at('right'))).toHaveLength(1);
    expect(store.pinnedConversations(at('copy'))).toEqual([]);
    expect(works(outside)).toBe('out');
    expect(git(outside, 'rev-parse', '--path-format=absolute', '--git-common-dir')).toContain('/right/');
    expect(git(at('right'), 'worktree', 'list', '--porcelain')).not.toContain('prunable');

    // and once more, to where it all began
    fs.renameSync(at('right'), old);
    expect(await f.move({ ...ask, to: old, again: true })).toEqual({
      ok: true,
      moved: ['c', 'd'].map((cardId) => ({ cardId, folder: old })),
      notes: [{ kind: 'links-mended' }],
      sure: true,
    });
    expect(saved('c')).not.toHaveProperty('filedUnder');
    expect(projectOf('P').primaryPath).toBe(old);
    expect(works(outside)).toBe('out');
  });

  /** Every worktree works, belongs to `main`, and git has it where it is. */
  const linked = (main: string, ...trees: string[]): void => {
    for (const t of trees) {
      expect(pathKey(git(t, 'rev-parse', '--path-format=absolute', '--git-common-dir'))).toBe(pathKey(path.join(main, '.git')));
    }
    const listed = git(main, 'worktree', 'list', '--porcelain');
    expect(listed).not.toContain('prunable');
    expect(listed.split('\n').filter((l) => l.startsWith('worktree ')).map((l) => pathKey(l.slice(9).trim())).sort()).toEqual(
      [main, ...trees].map(pathKey).sort()
    );
  };
  const withTrees = (): { old: string; out: string } => {
    const old = repo(at('old'));
    const out = at('trees', 'out');
    git(old, 'worktree', 'add', '-q', '-b', 'out', out);
    git(old, 'worktree', 'add', '-q', '-b', 'in', path.join(old, 'in'));
    project('P', old, { made: [pathKey(out), pathKey(path.join(old, 'in'))], purposes: { [pathKey(path.join(old, 'in'))]: 'a fix' } });
    card('c', old);
    return { old, out };
  };

  it('back to the original after a backup copy: its worktrees belong to the original again', async () => {
    const { old, out } = withTrees();
    fs.cpSync(old, at('backup'), { recursive: true });
    fs.renameSync(old, at('unplugged'));
    const f = folders();
    const ask = { cardId: 'c', folder: old, others: [], projects: ['P'] };
    await f.move({ ...ask, to: at('backup') });
    linked(at('backup'), out, at('backup', 'in'));
    fs.renameSync(at('unplugged'), old);
    // it was there all along, so nothing is asked
    expect(await f.look({ ...ask, to: old, again: true })).toMatchObject({ others: [], stay: [], projects: [], conversation: 'goes-on' });
    expect(await f.move({ ...ask, to: old, again: true })).toMatchObject({ notes: [{ kind: 'links-mended' }], sure: true });
    linked(old, out, path.join(old, 'in'));
    expect(projectOf('P')).toMatchObject({ primaryPath: old, made: [pathKey(out), pathKey(path.join(old, 'in'))] });
    await agree('P');
    // and the other way once more: it has not started
    expect(await f.move({ ...ask, to: at('backup'), again: true })).toMatchObject({ ok: true });
    expect(saved('c').identity.folder).toBe(at('backup'));
  });

  it('back to the old name after the folder was renamed back: inside and outside worktrees work', async () => {
    const { old, out } = withTrees();
    fs.renameSync(old, at('new'));
    const f = folders();
    const ask = { cardId: 'c', folder: old, others: [], projects: ['P'] };
    await f.move({ ...ask, to: at('new') });
    linked(at('new'), out, at('new', 'in'));
    fs.renameSync(at('new'), old);
    expect(await f.move({ ...ask, to: old, again: true })).toMatchObject({ notes: [{ kind: 'links-mended' }], sure: true });
    linked(old, out, path.join(old, 'in'));
    await agree('P');
  });

  it('a worktree\'s card, renamed there and back', async () => {
    const { old, out } = withTrees();
    card('w', out);
    fs.renameSync(out, at('trees', 'moved'));
    const f = folders();
    const ask = { cardId: 'w', folder: out, others: [] };
    await f.move({ ...ask, to: at('trees', 'moved') });
    linked(old, at('trees', 'moved'), path.join(old, 'in'));
    fs.renameSync(at('trees', 'moved'), out);
    expect(await f.move({ ...ask, to: out, again: true })).toMatchObject({ notes: [{ kind: 'links-mended' }], sure: true });
    linked(old, out, path.join(old, 'in'));
    await agree('P');
  });

  it('a folder renamed a second time while the card waited keeps its worktrees and what is known of them', async () => {
    const { old, out } = withTrees();
    fs.renameSync(old, at('new'));
    const f = folders();
    const ask = { cardId: 'c', folder: old, others: [], projects: ['P'] };
    await f.move({ ...ask, to: at('new') });
    fs.renameSync(at('new'), at('newer'));
    expect(await f.move({ ...ask, to: at('newer'), again: true })).toMatchObject({ notes: [{ kind: 'links-mended' }], sure: true });
    linked(at('newer'), out, at('newer', 'in'));
    expect(projectOf('P').purposes).toEqual({ [pathKey(at('newer', 'in'))]: 'a fix' });
    await agree('P');
  });

  it('a second pick that fails while it is written leaves everything at the first', async () => {
    const old = at('old');
    for (const n of ['one', 'two']) repo(at(n));
    project('P', old);
    card('c', old);
    store.setConversationPinned(old, CONV, true, 1);
    let job = old;
    let fail = false;
    pm.mockImplementation((_moved, where) => {
      if (fail) throw new Error('no');
      const was = job;
      const now = (job = where(job) ?? job);
      return () => {
        job = was;
        return () => void (job = now);
      };
    });
    const f = folders();
    const ask = { cardId: 'c', folder: old, others: [], projects: ['P'] };
    const all = (): string[] => [
      saved('c').identity.folder,
      projectOf('P').primaryPath,
      job,
      [old, at('one'), at('two')].find((x) => store.pinnedConversations(x).length > 0)!,
    ];
    await f.move({ ...ask, to: at('one') });
    expect(all()).toEqual(Array(4).fill(at('one')));
    fail = true;
    expect(await f.move({ ...ask, to: at('two'), again: true })).toEqual({ ok: false, reason: 'failed' });
    expect(all()).toEqual(Array(4).fill(at('one')));
    fail = false;
    expect(await f.move({ ...ask, to: at('two'), again: true })).toMatchObject({ ok: true });
    expect(all()).toEqual(Array(4).fill(at('two')));
  });

  it('a card that was moved along with another one is told so, and not that its old folder is back', async () => {
    card('c', at('old'));
    card('d', at('old'));
    dir('one');
    const f = folders();
    await f.move({ cardId: 'c', folder: at('old'), to: at('one'), others: ['d'] });
    // its panel still has the old folder
    for (const to of [at('one'), dir('two')]) {
      expect(await f.look({ cardId: 'd', folder: at('old'), to })).toEqual({ ok: false, reason: 'moved-along', folder: at('one') });
    }
    dir('old');
    expect(await f.look({ cardId: 'd', folder: at('old'), to: at('two') })).toEqual({ ok: false, reason: 'not-missing' });
  });

  it('has no way back once the card has started; another card that started there stays there', async () => {
    card('c', at('old'));
    card('d', at('old'));
    dir('one');
    dir('two');
    const f = folders();
    const ask = { cardId: 'c', folder: at('old'), others: ['d'] };
    await f.move({ ...ask, to: at('one') });
    f.noteStarted('d', at('one'));
    expect(await f.move({ ...ask, to: at('two'), again: true })).toMatchObject({ moved: [{ cardId: 'c', folder: at('two') }] });
    expect(saved('d').identity.folder).toBe(at('one'));
    f.noteStarted('c', at('two'));
    // refused all the same, and it says where the card is by now
    expect(await f.move({ ...ask, to: at('one'), again: true })).toEqual({ ok: false, reason: 'moved-along', folder: at('two') });
  });
});

describe('what a project knows of its worktrees', () => {
  it('never has one name twice: what is known of the place already stays', () => {
    const [a, b, c] = ['/w/a', '/w/b', '/w/c'].map(pathKey);
    const p: ProjectRecord = {
      id: 'P',
      name: 'P',
      color: '#112233',
      commonDir: '/m/.git',
      primaryPath: '/m',
      hiddenWorktrees: [a, b],
      made: [a, b, c],
      worktreeOrder: [b, a],
      purposes: { [a]: 'gone', [b]: 'here', [c]: 'other' },
    };
    const onto = projectInNewFolder(p, [{ old: '/w/a', now: '/w/b' }]);
    expect(onto).toMatchObject({ hiddenWorktrees: [b], made: [b, c], worktreeOrder: [b], purposes: { [b]: 'here', [c]: 'other' } });
    expect(onto.purposes).not.toHaveProperty([a]);
    // a free place takes what is known along
    const free = pathKey('/w/d');
    expect(projectInNewFolder(p, [{ old: '/w/a', now: '/w/d' }])).toMatchObject({
      hiddenWorktrees: [free, b],
      made: [free, b, c],
      purposes: { [free]: 'gone', [b]: 'here' },
    });
  });
});

describe('a new folder git cannot read', { timeout: 60_000 }, () => {
  afterEach(() => void vi.unstubAllEnvs());

  it('is said with git\'s reason and git\'s own advice, and choosing again puts it right', async () => {
    const old = repo(at('old'));
    project('P', old);
    card('c', old);
    fs.renameSync(old, at('new'));
    const f = folders();
    const ask = { cardId: 'c', folder: old, to: at('new'), others: [], projects: ['P'] };
    // none of this machine's own git settings: GitHub's runners trust every folder
    fs.writeFileSync(at('no-settings'), '');
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
    vi.stubEnv('GIT_CONFIG_GLOBAL', at('no-settings'));
    vi.stubEnv('GIT_TEST_ASSUME_DIFFERENT_OWNER', '1');
    const r = await f.move(ask);
    vi.unstubAllEnvs();
    expect(r).toMatchObject({ ok: true, sure: false });
    const { notes } = r as MovedFolderDone;
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ kind: 'git-unread', name: 'P', folder: at('new') });
    const note = notes[0] as { reason: string; command: string };
    expect(note.reason).toContain('dubious ownership');
    expect(note.command).toMatch(/^git config --global --add safe\.directory .*new$/);
    expect(projectOf('P').primaryPath).toBe(old);
    expect(await f.move({ ...ask, again: true })).toMatchObject({ notes: [] });
    expect(projectOf('P').primaryPath).toBe(at('new'));
  });

  it('is said when git takes too long, also for a card without a project', async () => {
    card('c', at('old'), { repoMark: { origin: 'x/a' } });
    const real = new GitService();
    const slow: MovedFolderDeps['git'] = {
      worktreeList: (f, ms) => real.worktreeList(f, ms),
      worktreeRepair: (f, m) => real.worktreeRepair(f, m),
      repoMark: (f, ms) => real.repoMark(f, ms),
      repoAt: () => Promise.resolve({ kind: 'unread', reason: 'git did not answer within 5 seconds' }),
    };
    expect((await move('c', repo(at('new')), [], { git: slow })).notes).toEqual([
      { kind: 'git-unread', folder: at('new'), reason: 'git did not answer within 5 seconds' },
    ]);
  });
});

describe('worktrees that are not the one that is gone', { timeout: 60_000 }, () => {
  it('another worktree of the repository keeps its own records', async () => {
    const main = repo(at('main'));
    const [a, b] = [at('trees', 'a'), at('trees', 'b')];
    for (const t of [a, b]) git(main, 'worktree', 'add', '-q', '-b', path.basename(t), t);
    const known = {
      made: [pathKey(a), pathKey(b)],
      purposes: { [pathKey(a)]: 'for a', [pathKey(b)]: 'for b' },
      worktreeOrder: [pathKey(b), pathKey(a)],
      hiddenWorktrees: [pathKey(a)],
    };
    project('P', main, known);
    card('w', a);
    git(main, 'worktree', 'remove', '--force', a);
    const r = await move('w', b);
    expect(r).toMatchObject({ notes: [], sure: false });
    expect(projectOf('P')).toMatchObject(known);
    expect(saved('w').identity.folder).toBe(b);
  });

  it('a copy of a worktree is said to be one, and git keeps the original', async () => {
    const main = repo(at('main'));
    const [a, b] = [at('trees', 'a'), at('trees', 'b')];
    for (const t of [a, b]) git(main, 'worktree', 'add', '-q', '-b', path.basename(t), t);
    card('w', a);
    git(main, 'worktree', 'remove', '--force', a);
    fs.cpSync(b, at('trees', 'b-copy'), { recursive: true });
    const r = await move('w', at('trees', 'b-copy'));
    expect(r.notes).toMatchObject([{ kind: 'copy', folder: at('trees', 'b-copy') }]);
    expect(pathKey((r.notes[0] as { original: string }).original)).toBe(pathKey(b));
    expect(git(main, 'worktree', 'list')).toContain('trees/b ');
    expect(git(main, 'worktree', 'list')).not.toContain('b-copy');
  });

  it('a copy of a main folder does not take the original\'s worktrees', async () => {
    const main = repo(at('main'));
    const tree = at('trees', 'a');
    git(main, 'worktree', 'add', '-q', '-b', 'a', tree);
    fs.cpSync(main, at('main-copy'), { recursive: true });
    card('c', at('gone'));
    const r = await move('c', at('main-copy'));
    expect(r.notes).toMatchObject([{ kind: 'copy' }]);
    expect(pathKey((r.notes[0] as { original: string }).original)).toBe(pathKey(main));
    expect(pathKey(git(tree, 'rev-parse', '--path-format=absolute', '--git-common-dir'))).toBe(pathKey(path.join(main, '.git')));
  });

  it('a submodule has no worktree links: nothing is said to be repaired, and git says what is wrong', async () => {
    repo(at('lib-src'));
    const old = repo(at('super'));
    git(old, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', at('lib-src'), 'lib');
    git(old, 'commit', '-q', '-m', 'lib');
    project('P', old);
    card('s', path.join(old, 'lib'));
    fs.renameSync(old, at('super2'));
    // it moved inside its parent, and still works
    const r = await move('s', at('super2', 'lib'), [], {}, { projects: ['P'] });
    expect(r.notes).toEqual([]);
    expect(projectOf('P').primaryPath).toBe(at('super2'));
    // on its own it does not, and a worktree command would not help
    card('t', at('super2', 'lib'));
    fs.renameSync(at('super2', 'lib'), at('super2', 'lib2'));
    expect((await move('t', at('super2', 'lib2'))).notes).toMatchObject([{ kind: 'git-unread', folder: at('super2', 'lib2') }]);
  });
});

describe('a move that is overtaken', { timeout: 60_000 }, () => {
  it('changes no record when the card starts running while git is at work', async () => {
    const old = repo(at('old'));
    git(old, 'worktree', 'add', '-q', '-b', 'out', at('out'));
    project('P', old);
    card('c', old);
    card('d', old);
    fs.renameSync(old, at('new'));
    const real = new GitService();
    const f = folders({
      git: {
        repoAt: (x, ms) => real.repoAt(x, ms),
        worktreeList: (x, ms) => real.worktreeList(x, ms),
        repoMark: (x, ms) => real.repoMark(x, ms),
        worktreeRepair: (x, m) => {
          running.add('c');
          return real.worktreeRepair(x, m);
        },
      },
    });
    const r = await f.move({ cardId: 'c', folder: old, to: at('new'), others: ['d'], projects: ['P'] });
    expect(r).toEqual({ ok: false, reason: 'running' });
    expect(saved('d').identity.folder).toBe(old);
    expect(projectOf('P').primaryPath).toBe(old);
    expect(pm).not.toHaveBeenCalled();
  });

  it('keeps what the user changed while git was at work, and does not bring back a closed card', async () => {
    const old = repo(at('old'));
    project('P', old);
    for (const id of ['c', 'd', 'e']) card(id, old);
    fs.renameSync(old, at('new'));
    const real = new GitService();
    const f = folders({
      git: {
        repoAt: (x, ms) => real.repoAt(x, ms),
        worktreeList: (x, ms) => real.worktreeList(x, ms),
        repoMark: (x, ms) => {
          store.upsertSession({ ...saved('c'), identity: { ...saved('c').identity, title: 'renamed' } });
          store.removeSession('d');
          store.upsertProject({ ...projectOf('P'), color: '#445566' });
          return real.repoMark(x, ms);
        },
        worktreeRepair: (x, m) => real.worktreeRepair(x, m),
      },
    });
    const r = await f.move({ cardId: 'c', folder: old, to: at('new'), others: ['d', 'e'], projects: ['P'] });
    expect(r).toMatchObject({ ok: true, moved: [{ cardId: 'c' }, { cardId: 'e' }] });
    expect(saved('c').identity).toMatchObject({ title: 'renamed', folder: at('new') });
    expect(saved('d')).toBeUndefined();
    expect(projectOf('P')).toMatchObject({ color: '#445566', primaryPath: at('new') });
  });
});

describe('what is said', { timeout: 60_000 }, () => {
  it('names the sessions that stay when there is no question that does', async () => {
    card('c', at('old'));
    card('left', at('old', 'dropped'));
    expect((await move('c', dir('new'))).notes).toEqual([{ kind: 'sessions-stay', titles: ['left'] }]);
  });

  it('says "repaired" once for two repositories below one folder', async () => {
    for (const n of ['one', 'two']) {
      const r = repo(at('work', n));
      git(r, 'worktree', 'add', '-q', '-b', 'x', at('trees', n));
      project(n, r);
    }
    card('c', at('work'));
    fs.renameSync(at('work'), at('jobs'));
    const r = await move('c', at('jobs'), [], {}, { projects: ['one', 'two'] });
    expect(r.notes).toEqual([{ kind: 'links-mended' }]);
    for (const n of ['one', 'two']) expect(works(at('trees', n))).toBe('x');
  });
});
