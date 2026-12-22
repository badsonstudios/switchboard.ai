// `fs:create`, `fs:rename`, `fs:trash` (E43 step 8, §5.37), against a real disk:
// where they may act, that nothing is overwritten, and that nothing is deleted.
import { spawnSync } from 'child_process';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { tempDir } from '../../test-temp-dirs';
import type { FileWriter } from '../../shared/ipc/fs';
import type { Logger } from '../log/logger';
import { hashOf } from './edit-state';
import { createEntry, renameEntry, trashEntries, type FileOpsDeps } from './file-ops';
import { ReadScope } from './read-scope';
import { writeDocument } from './write-file';

const log = { debug() {}, info() {}, warn() {}, error() {}, child: () => log } as unknown as Logger;
const WINDOWS = process.platform === 'win32';
const real = (p: string): string => fs.realpathSync.native(p);

let base: string;
let root: string;
let outside: string;
let bin: string;
let folders: string[];
let trashed: string[];
let deps: FileOpsDeps;

beforeEach(() => {
  base = real(tempDir('sb-ops-'));
  root = path.join(base, 'project');
  outside = path.join(base, 'outside');
  bin = path.join(base, 'bin');
  for (const dir of [root, outside, bin]) fs.mkdirSync(dir);
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'secret');
  folders = [root];
  trashed = [];
  deps = {
    scope: new ReadScope({ sessionFolders: () => folders, log }),
    log,
    allowed: () => true,
    // a bin that can be looked in: a rename, which is what the real one is
    trashItem: async (p) => {
      trashed.push(p);
      fs.renameSync(p, path.join(bin, `${trashed.length}-${path.basename(p)}`));
    },
    retryMs: [1, 1],
  };
});

const put = (name: string, text = 'x', dir = root): string => {
  const at = path.join(dir, name);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.writeFileSync(at, text);
  return at;
};
const read = (p: string): string => fs.readFileSync(p, 'utf8');
/** a junction on Windows, where it needs no rights, and a symlink elsewhere */
const linkDir = (at: string, to: string): string => (fs.symlinkSync(to, at, 'junction'), at);
const create = (name: string, kind: 'file' | 'dir' = 'file', dir = root) =>
  createEntry({ root, dir, name, kind }, deps);
const rename = (p: string, name: string) => renameEntry({ root, path: p, name }, deps);
const trash = async (...paths: string[]) => {
  const answer = await trashEntries({ root, paths }, deps);
  if (!answer.ok) throw new Error(answer.reason);
  return answer.results;
};
const names = (dir = root): string[] => fs.readdirSync(dir).sort();

/** a path's Windows short name, or null where there is none */
function shortName(p: string): string | null {
  if (!WINDOWS) return null;
  const said = spawnSync('cmd.exe', ['/d', '/s', '/c', `"for %I in ("${p}") do @echo %~sI"`], {
    encoding: 'utf8',
    windowsVerbatimArguments: true,
  }).stdout.trim();
  return said.includes('~') ? said : null;
}
/** the same folder by its name on the network, which is this machine; null where that is not shared */
function sharedName(p: string): string | null {
  if (!WINDOWS) return null;
  const at = `\\\\localhost\\${real(p).replace(':', '$')}`;
  return fs.existsSync(at) ? at : null;
}
const canLinkFiles = ((): boolean => {
  const dir = tempDir('sb-ops-link-');
  try {
    fs.symlinkSync(path.join(dir, 'a'), path.join(dir, 'b'), 'file');
    return true;
  } catch {
    return false; // Windows without developer mode
  }
})();

describe('making', () => {
  it('makes an empty file, says which copy it is, and leaves nothing else behind', async () => {
    const made = create('a.txt');
    expect(made).toMatchObject({ ok: true, path: path.join(root, 'a.txt'), version: { size: 0, hash: hashOf(Buffer.alloc(0)) } });
    expect(names()).toEqual(['a.txt']);
    expect(fs.statSync(path.join(root, 'a.txt')).nlink).toBe(1);
  });

  it('makes a folder, and works in a folder of the session folder', async () => {
    expect(create('sub', 'dir')).toEqual({ ok: true, path: path.join(root, 'sub') });
    expect(create('in.txt', 'file', path.join(root, 'sub'))).toMatchObject({ ok: true });
    expect(names(path.join(root, 'sub'))).toEqual(['in.txt']);
  });

  it.each(['file', 'dir'] as const)('never takes a name that is taken (%s)', async (kind) => {
    put('a.txt', 'mine');
    fs.mkdirSync(path.join(root, 'd'));
    expect(create('a.txt', kind)).toEqual({ ok: false, reason: 'exists' });
    expect(create('d', kind)).toEqual({ ok: false, reason: 'exists' });
    expect(read(path.join(root, 'a.txt'))).toBe('mine');
  });

  it('nor a name the disk would change, or one that is all memory holds', () => {
    expect(create(`a${String.fromCharCode(0xd800)}b`)).toEqual({ ok: false, reason: 'name-control' });
    expect(create('x'.repeat(50_000_000))).toEqual({ ok: false, reason: 'name-too-long' });
    expect(names()).toEqual([]);
  });

  it('never makes anything through a link that leads nowhere', async () => {
    linkDir(path.join(root, 'gone'), path.join(outside, 'not-there'));
    expect(create('gone')).toEqual({ ok: false, reason: 'exists' });
    expect(create('gone', 'dir')).toEqual({ ok: false, reason: 'exists' });
    expect(names(outside)).toEqual(['secret.txt']);
  });

  it('keeps what took the name at the last moment', async () => {
    for (const code of ['', 'EPERM']) {
      const at = path.join(root, `late${code}.txt`);
      deps.link = (from, to) => {
        fs.writeFileSync(at, 'theirs');
        if (code) throw Object.assign(new Error('no hard links here'), { code });
        fs.linkSync(from, to);
      };
      expect(create(path.basename(at))).toEqual({ ok: false, reason: 'exists' });
      expect(read(at)).toBe('theirs');
    }
    expect(names()).toEqual(['late.txt', 'lateEPERM.txt']);
  });

  it('works on a disk without hard links', async () => {
    deps.link = () => {
      throw Object.assign(new Error('no'), { code: 'ENOTSUP' });
    };
    expect(create('a.txt')).toMatchObject({ ok: true });
    expect(names()).toEqual(['a.txt']);
  });

  it('refuses a name with something wrong with it, whoever asks', async () => {
    for (const [name, reason] of [
      ['', 'name-empty'],
      ['..', 'name-dots'],
      ['../outside/x', 'name-slash'],
      [`a${String.fromCharCode(0)}b`, 'name-control'],
    ] as const) {
      expect(create(name)).toEqual({ ok: false, reason });
      expect(await rename(put('a.txt'), name)).toEqual({ ok: false, reason });
    }
    expect(names()).toEqual(['a.txt']);
  });
});

describe('where', () => {
  it('nothing outside the folder that is named, by any spelling', async () => {
    const victim = path.join(outside, 'secret.txt');
    const dots = `${root}${path.sep}..${path.sep}outside`;
    const link = linkDir(path.join(root, 'out'), outside);
    for (const dir of [outside, dots, link]) {
      expect(create('x.txt', 'file', dir), dir).toEqual({ ok: false, reason: 'out-of-scope' });
      expect(create('x', 'dir', dir), dir).toEqual({ ok: false, reason: 'out-of-scope' });
      const file = `${dir}${path.sep}secret.txt`;
      expect(await rename(file, 'y.txt'), dir).toEqual({ ok: false, reason: 'out-of-scope' });
      expect(await trash(file), dir).toEqual([{ ok: false, reason: 'out-of-scope', path: file }]);
    }
    expect(names(outside)).toEqual(['secret.txt']);
    expect(read(victim)).toBe('secret');
    expect(trashed).toEqual([]);
  });

  it('nothing in another open session than the one that is named', async () => {
    folders = [root, outside];
    const file = path.join(outside, 'secret.txt');
    expect(create('x.txt', 'file', outside)).toEqual({ ok: false, reason: 'out-of-scope' });
    expect(await rename(file, 'y.txt')).toEqual({ ok: false, reason: 'out-of-scope' });
    expect(await trash(file)).toEqual([{ ok: false, reason: 'out-of-scope', path: file }]);
  });

  it('naming a folder no session has open grants nothing, a picked file included', async () => {
    const scope = new ReadScope({ sessionFolders: () => [root], log });
    scope.addPicked(path.join(outside, 'secret.txt'));
    const over = { ...deps, scope };
    const file = path.join(outside, 'secret.txt');
    for (const named of [outside, file]) {
      expect(createEntry({ root: named, dir: named, name: 'x', kind: 'file' }, over)).toMatchObject({ ok: false });
      expect(await renameEntry({ root: named, path: file, name: 'x' }, over)).toMatchObject({ ok: false });
      expect(await trashEntries({ root: named, paths: [file] }, over)).toMatchObject({ results: [{ ok: false }] });
    }
    expect(names(outside)).toEqual(['secret.txt']);
  });

  it('never the session folder itself, nor one that has another session in it', async () => {
    const nested = path.join(root, 'packages', 'web');
    fs.mkdirSync(nested, { recursive: true });
    for (const spelled of [root, `${root}${path.sep}`, path.join(root, 'packages', '..')]) {
      expect(await rename(spelled, 'other'), spelled).toEqual({ ok: false, reason: 'root' });
      expect(await trash(spelled), spelled).toEqual([{ ok: false, reason: 'root', path: spelled }]);
    }
    folders = [root, nested];
    for (const dir of [path.join(root, 'packages'), nested]) {
      expect(await rename(dir, 'other')).toEqual({ ok: false, reason: 'session-folder' });
      expect(await trash(dir)).toEqual([{ ok: false, reason: 'session-folder', path: dir }]);
    }
    expect(trashed).toEqual([]);
  });

  it('nor the link a session was opened through', async () => {
    const link = linkDir(path.join(root, 'link'), path.join(root, 'packages'));
    fs.mkdirSync(path.join(root, 'packages'));
    folders = [root, link];
    expect(await rename(link, 'other')).toEqual({ ok: false, reason: 'session-folder' });
    expect(await trash(link)).toEqual([{ ok: false, reason: 'session-folder', path: link }]);
  });

  it('nor a link on the way to one, whatever way it was opened', async () => {
    put('a.txt', 'x', path.join(outside, 'packages'));
    const link = linkDir(path.join(root, 'link'), path.join(outside, 'packages'));
    folders = [root, path.join(linkDir(path.join(base, 'alias'), root), 'link')];
    expect(await rename(link, 'other')).toEqual({ ok: false, reason: 'session-folder' });
    expect(await trash(link)).toEqual([{ ok: false, reason: 'session-folder', path: link }]);
  });

  it('nothing at all when editing is off, or when the request is not one', async () => {
    const file = put('a.txt');
    const off = { ...deps, allowed: () => false };
    expect(createEntry({ root, dir: root, name: 'b', kind: 'file' }, off)).toEqual({ ok: false, reason: 'off' });
    expect(await renameEntry({ root, path: file, name: 'b' }, off)).toEqual({ ok: false, reason: 'off' });
    expect(await trashEntries({ root, paths: [file] }, off)).toEqual({ ok: false, reason: 'off' });
    for (const bad of [undefined, null, 1, 'x', {}, { root }, { root, paths: [1] }, { root, paths: [] }, { root, paths: new Array(1) }]) {
      expect(createEntry(bad, deps)).toMatchObject({ ok: false });
      expect(await renameEntry(bad, deps)).toMatchObject({ ok: false });
      expect(await trashEntries(bad, deps)).toMatchObject({ ok: false });
    }
    // not even an object that cannot be written down
    const odd = { toString: 1 };
    expect(createEntry({ root: odd, dir: root, name: 'b', kind: 'file' }, deps)).toMatchObject({ ok: false });
    expect(createEntry({ root, dir: odd, name: 'b', kind: 'file' }, deps)).toMatchObject({ ok: false });
    expect(await renameEntry({ root: odd, path: file, name: 'b' }, deps)).toMatchObject({ ok: false });
    expect(await renameEntry({ root, path: odd, name: 'b' }, deps)).toMatchObject({ ok: false });
    expect(await trashEntries({ root: odd, paths: [file] }, deps)).toMatchObject({ results: [{ ok: false }] });
    expect(await trashEntries({ root, paths: [odd] }, deps)).toMatchObject({ ok: false });
    expect(await renameEntry({ root, path: 'a.txt', name: 'b' }, deps)).toEqual({ ok: false, reason: 'invalid-path' });
    expect(names()).toEqual(['a.txt']);
  });

  it.runIf(WINDOWS)('never a stream inside a file', async () => {
    const file = put('a.txt');
    expect(create('a.txt:hidden')).toEqual({ ok: false, reason: 'name-character' });
    expect(await rename(`${file}:hidden`, 'b')).toMatchObject({ ok: false });
    expect(await trash(`${file}:hidden`)).toMatchObject([{ ok: false }]);
    expect(names()).toEqual(['a.txt']);
  });
});

describe("the app's own folder (issue 2130)", () => {
  let data: string;
  beforeEach(() => {
    data = path.join(root, 'AppData', 'Roaming', 'switchboard application data');
    put('workspace.json', '{}', data);
    deps.appData = () => data;
  });
  const file = (): string => path.join(data, 'workspace.json');
  const save = (p: string) =>
    writeDocument(
      { root, path: p, text: '{"a":1}', encoding: 'utf-8', bom: false, base: hashOf(fs.readFileSync(p)) },
      { ...deps, retryMs: [1] }
    );
  const untouched = (): void => {
    expect(read(file())).toBe('{}');
    expect(names(data)).toEqual(['workspace.json']);
    expect(trashed).toEqual([]);
  };

  it('nothing in it is saved, made, renamed or thrown away', async () => {
    expect(await save(file())).toEqual({ ok: false, reason: 'app-data' });
    expect(create('x', 'file', data)).toEqual({ ok: false, reason: 'app-data' });
    expect(create('x', 'dir', data)).toEqual({ ok: false, reason: 'app-data' });
    expect(await rename(file(), 'x')).toEqual({ ok: false, reason: 'app-data' });
    expect(await trash(file())).toEqual([{ ok: false, reason: 'app-data', path: file() }]);
    untouched();
  });

  it('nor through a link to it, or by its short name', async () => {
    const ways = [linkDir(path.join(root, 'way in'), data), shortName(data)].filter((p) => p !== null);
    for (const way of ways) {
      const at = path.join(way, 'workspace.json');
      expect(await save(at), way).toEqual({ ok: false, reason: 'app-data' });
      expect(create('x', 'file', way), way).toEqual({ ok: false, reason: 'app-data' });
      expect(await rename(at, 'x'), way).toEqual({ ok: false, reason: 'app-data' });
      expect(await trash(at), way).toEqual([{ ok: false, reason: 'app-data', path: at }]);
    }
    untouched();
  });

  it('nor is a folder it is in renamed or thrown away, by any name', async () => {
    const above = path.join(root, 'AppData', 'Roaming');
    for (const dir of [data, above, path.join(root, 'AppData'), shortName(data)].filter((p) => p !== null)) {
      expect(await rename(dir, 'x'), dir).toEqual({ ok: false, reason: 'app-data' });
      expect(await trash(dir), dir).toEqual([{ ok: false, reason: 'app-data', path: dir }]);
    }
    untouched();
    // beside it is the user's own
    expect(create('mine.txt', 'file', above)).toMatchObject({ ok: true });
    expect(await trash(path.join(above, 'mine.txt'))).toMatchObject([{ ok: true }]);
  });

  it('nor is a link the app reaches it through', async () => {
    const link = linkDir(path.join(root, 'moved data'), path.join(root, 'AppData'));
    deps.appData = () => path.join(link, 'Roaming', 'switchboard application data');
    expect(await rename(link, 'x')).toEqual({ ok: false, reason: 'app-data' });
    expect(await trash(link)).toEqual([{ ok: false, reason: 'app-data', path: link }]);
    const short = shortName(link);
    if (short) expect(await trash(short)).toEqual([{ ok: false, reason: 'app-data', path: short }]);
    expect(await save(file())).toEqual({ ok: false, reason: 'app-data' });
    untouched();
  });

  it.skipIf(!sharedName(tempDir('sb-ops-unc-')))('nor by another name for the whole drive, and no other session either', async () => {
    const over = sharedName(root) as string;
    const web = path.join(root, 'web');
    fs.mkdirSync(web);
    folders = [over, web];
    const there = (p: string): string => path.join(over, path.relative(root, p));
    const asked = { root: over, path: there(file()) };
    expect(createEntry({ root: over, dir: there(data), name: 'x', kind: 'file' }, deps)).toEqual({ ok: false, reason: 'app-data' });
    expect(await renameEntry({ ...asked, name: 'x' }, deps)).toEqual({ ok: false, reason: 'app-data' });
    expect(
      await writeDocument({ ...asked, text: '', encoding: 'utf-8', bom: false, base: hashOf(Buffer.from('{}')) }, deps)
    ).toEqual({ ok: false, reason: 'app-data' });
    const answer = await trashEntries({ root: over, paths: [data, path.dirname(data), web].map(there) }, deps);
    expect(answer.ok && answer.results.map((r) => !r.ok && r.reason)).toEqual(['app-data', 'app-data', 'session-folder']);
    expect(await renameEntry({ root: over, path: there(web), name: 'x' }, deps)).toEqual({ ok: false, reason: 'session-folder' });
    untouched();
  });

  it('an ordinary link to it is only a link, and may go', async () => {
    const link = linkDir(path.join(root, 'way in'), data);
    expect(await trash(link)).toEqual([{ ok: true, path: link, real: link }]);
    expect(read(file())).toBe('{}');
  });
});

describe('renaming', () => {
  it('keeps the file, its date and its read-only mark, and leaves nothing behind', async () => {
    const file = put('a.txt', 'text');
    fs.utimesSync(file, 1000, 2000);
    fs.chmodSync(file, 0o444);
    const was = fs.statSync(file);
    expect(await rename(file, 'b.txt')).toEqual({ ok: true, from: file, path: path.join(root, 'b.txt') });
    const now = fs.statSync(path.join(root, 'b.txt'));
    expect([now.ino, now.mtimeMs, now.mode, now.nlink]).toEqual([was.ino, was.mtimeMs, was.mode, 1]);
    expect(names()).toEqual(['b.txt']);
    fs.chmodSync(path.join(root, 'b.txt'), 0o644);
  });

  it('a folder goes with what is in it', async () => {
    put(path.join('d', 'e', 'a.txt'), 'deep');
    expect(await rename(path.join(root, 'd'), 'f')).toMatchObject({ ok: true });
    expect(read(path.join(root, 'f', 'e', 'a.txt'))).toBe('deep');
  });

  it('never replaces anything: a file, a folder, an empty one, a link that leads nowhere', async () => {
    const file = put('a.txt', 'mine');
    put('taken.txt', 'theirs');
    fs.mkdirSync(path.join(root, 'empty'));
    fs.mkdirSync(path.join(root, 'dir'));
    linkDir(path.join(root, 'gone'), path.join(outside, 'not-there'));
    for (const name of ['taken.txt', 'empty', 'gone']) {
      for (const from of [file, path.join(root, 'dir')]) {
        expect(await rename(from, name), `${from} to ${name}`).toEqual({ ok: false, reason: 'exists' });
      }
    }
    expect(names()).toEqual(['a.txt', 'dir', 'empty', 'gone', 'taken.txt']);
    expect(read(path.join(root, 'taken.txt'))).toBe('theirs');
    expect(names(outside)).toEqual(['secret.txt']);
  });

  it('keeps both when the name is taken at the last moment, with and without hard links', async () => {
    for (const code of ['', 'ENOTSUP']) {
      const file = put(`a${code}.txt`, 'mine');
      const to = path.join(root, `b${code}.txt`);
      deps.link = (from, at) => {
        fs.writeFileSync(to, 'theirs');
        if (code) throw Object.assign(new Error('no'), { code });
        fs.linkSync(from, at);
      };
      expect(await rename(file, path.basename(to))).toEqual({ ok: false, reason: 'exists' });
      expect([read(file), read(to)]).toEqual(['mine', 'theirs']);
    }
  });

  it('works on a disk without hard links', async () => {
    deps.link = () => {
      throw Object.assign(new Error('no'), { code: 'ENOTSUP' });
    };
    expect(await rename(put('a.txt', 'mine'), 'b.txt')).toMatchObject({ ok: true });
    expect(names()).toEqual(['b.txt']);
    expect(read(path.join(root, 'b.txt'))).toBe('mine');
  });

  it('only the letter case, of a file and of a folder', async () => {
    expect(await rename(put('readme.md', 'text'), 'README.md')).toMatchObject({ ok: true });
    put(path.join('src', 'a.ts'));
    expect(await rename(path.join(root, 'src'), 'SRC')).toMatchObject({ ok: true });
    expect(names()).toEqual(['README.md', 'SRC']);
    expect(read(path.join(root, 'README.md'))).toBe('text');
  });

  it('two names of one file are two files here: neither replaces the other', async () => {
    const file = put('a.txt');
    fs.linkSync(file, path.join(root, 'b.txt'));
    expect(await rename(file, 'b.txt')).toEqual({ ok: false, reason: 'exists' });
    expect(names()).toEqual(['a.txt', 'b.txt']);
  });

  it('nor when only the letter case tells the new name from the other one', async () => {
    const file = put('a.txt');
    fs.linkSync(file, path.join(root, 'b.txt'));
    const answer = await rename(file, 'B.txt');
    const twoNames = names().filter((n) => n.toLowerCase() === 'b.txt').length === 2;
    expect(answer.ok).toBe(twoNames); // free on Linux
    expect(fs.statSync(path.join(root, 'b.txt')).nlink).toBe(2);
  });

  it('what another program saves meanwhile is never deleted, under the old name or the new', async () => {
    const swap = (at: string, text: string): void => {
      fs.renameSync(at, path.join(outside, `was-${text}`)); // kept: its number is not given out again
      fs.writeFileSync(at, text);
    };
    for (const [when, reason] of [
      ['old, before', 'not-found'],
      ['old, after', 'not-found'],
      ['new', 'exists'],
    ] as const) {
      const dir = path.join(root, when);
      const file = put('a.txt', 'mine', dir);
      const to = path.join(dir, 'b.txt');
      deps.link = (from, at) => {
        if (when === 'old, before') swap(file, 'theirs 1');
        fs.linkSync(from, at);
        if (when === 'old, after') swap(file, 'theirs 2');
        if (when === 'new') swap(to, 'theirs 3');
      };
      expect(await rename(file, 'b.txt'), when).toEqual({ ok: false, reason });
      expect(names(dir), when).toEqual(when === 'new' ? ['a.txt', 'b.txt'] : ['a.txt']);
      expect(read(when === 'new' ? to : file), when).toMatch('theirs');
      if (when === 'new') expect(read(file)).toBe('mine');
    }
  });

  /** the next calls of `fs[name]` that `which` picks fail, as beside a scanner that has just opened the file */
  const holdOnce = (name: 'renameSync' | 'unlinkSync', which: (a: string, b?: unknown) => boolean, times = 1) => {
    const plain = fs[name] as (...args: unknown[]) => void;
    let left = times;
    return vi.spyOn(fs, name).mockImplementation(((...args: unknown[]) => {
      if (left > 0 && which(String(args[0]), args[1])) {
        left -= 1;
        throw Object.assign(new Error('held'), { code: 'EBUSY' });
      }
      plain(...args);
    }));
  };

  it('a scanner that opens each new name for a moment changes nothing about the outcome', async () => {
    const file = put('a.txt', 'mine');
    const dir = path.join(root, 'd');
    fs.mkdirSync(dir);
    const priv = (p: unknown): boolean => path.basename(String(p)).startsWith('.switchboard');
    const spies = [
      holdOnce('unlinkSync', priv),
      holdOnce('renameSync', (a, b) => a !== b && !priv(a), 2),
    ];
    try {
      expect(await rename(file, 'b.txt')).toMatchObject({ ok: true });
      expect(names().filter((n) => !priv(n))).toEqual(['b.txt', 'd']);
      // the private name goes by itself, once nobody has it open
      await vi.waitFor(() => expect(names()).toEqual(['b.txt', 'd']), { timeout: 10_000 });
      spies.push(holdOnce('renameSync', (a, b) => a !== b, 2));
      expect(await rename(dir, 'e')).toMatchObject({ ok: true });
      expect(names()).toEqual(['b.txt', 'e']);
    } finally {
      for (const spy of spies.reverse()) spy.mockRestore();
    }
    expect(read(path.join(root, 'b.txt'))).toBe('mine');
  });

  it('one that keeps the old name for good: it is not renamed, and has one name', async () => {
    const file = put('a.txt', 'mine');
    const spy = holdOnce('renameSync', (a, b) => a === file && a !== b, 99);
    try {
      expect(await rename(file, 'b.txt')).toEqual({ ok: false, reason: 'busy' });
    } finally {
      spy.mockRestore();
    }
    expect(names()).toEqual(['a.txt']);
    expect(read(file)).toBe('mine');
  });

  it('its second name, and the empty file that kept one for a folder, go as soon as they can', async () => {
    const file = put('a.txt', 'mine');
    const dir = path.join(root, 'd');
    fs.mkdirSync(dir);
    const held = [
      holdOnce('renameSync', (a, b) => a !== b, 7),
      holdOnce('unlinkSync', () => true, 2),
    ];
    try {
      expect(await rename(file, 'b.txt')).toEqual({ ok: false, reason: 'busy' });
      await vi.waitFor(() => expect(names()).toEqual(['a.txt', 'd']), { timeout: 10_000 });
      held.push(holdOnce('renameSync', (a, b) => a !== b, 99), holdOnce('unlinkSync', () => true, 2));
      expect(await rename(dir, 'e')).toEqual({ ok: false, reason: 'busy' });
      await vi.waitFor(() => expect(names()).toEqual(['a.txt', 'd']), { timeout: 10_000 });
    } finally {
      for (const spy of held.reverse()) spy.mockRestore();
    }
    expect(read(file)).toBe('mine');
  });

  it('a new name that is taken away before the old one goes: the old one stays', async () => {
    const file = put('a.txt', 'mine');
    const plain = fs.renameSync;
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (from === file && from !== to) fs.rmSync(path.join(root, 'b.txt'));
      plain(from, to);
    });
    try {
      expect(await rename(file, 'b.txt')).toMatchObject({ ok: false });
    } finally {
      spy.mockRestore();
    }
    expect(names()).toEqual(['a.txt']);
    expect(read(file)).toBe('mine');
  });

  it('a folder somebody puts in the place of the file at the last moment is put back', async () => {
    const file = put('a.txt', 'mine');
    const plain = fs.renameSync;
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (from === file && from !== to && fs.statSync(file).isFile()) {
        plain(file, path.join(outside, 'was'));
        put('theirs.txt', 'theirs', file);
      }
      plain(from, to);
    });
    try {
      await rename(file, 'b.txt');
    } finally {
      spy.mockRestore();
    }
    expect(read(path.join(file, 'theirs.txt'))).toBe('theirs');
    expect(names().filter((n) => n.startsWith('.switchboard'))).toEqual([]);
  });

  it('a folder and a link have the name before they take it', async () => {
    fs.mkdirSync(path.join(root, 'd'));
    linkDir(path.join(root, 'l'), outside);
    const plain = fs.renameSync;
    const there: boolean[] = [];
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (from !== to) there.push(fs.existsSync(to));
      plain(from, to);
    });
    try {
      expect(await rename(path.join(root, 'd'), 'd2')).toMatchObject({ ok: true });
      expect(await rename(path.join(root, 'l'), 'l2')).toMatchObject({ ok: true });
    } finally {
      spy.mockRestore();
    }
    expect(there).toEqual([true, true]);
    expect(names()).toEqual(['d2', 'l2']);
    expect(fs.statSync(path.join(root, 'd2')).isDirectory()).toBe(true);
  });

  it.runIf(WINDOWS)('the folder it is in cannot be swapped for a link after the check', async () => {
    const dir = path.join(root, 'd');
    put('victim.txt', 'mine', dir);
    put('victim.txt', 'theirs', outside);
    const tries: unknown[] = [];
    const swap = (): void => {
      for (const at of [dir, ...names(dir).filter((n) => n.startsWith('.switchboard')).map((n) => path.join(dir, n))]) {
        try {
          fs.renameSync(at, path.join(base, 'aside'));
          tries.push('moved');
        } catch (err) {
          tries.push((err as NodeJS.ErrnoException).code);
        }
      }
    };
    deps.holdersIn = () => (swap(), []);
    expect(await rename(path.join(dir, 'victim.txt'), 'v2.txt')).toMatchObject({ ok: true });
    deps.holdersIn = () => [];
    const toBin = deps.trashItem;
    deps.trashItem = (p) => (swap(), toBin(p));
    expect(await trash(path.join(dir, 'v2.txt'))).toMatchObject([{ ok: true }]);
    expect(tries).toEqual(['EPERM', 'EBUSY', 'EPERM', 'EBUSY']);
    await new Promise((r) => setImmediate(r));
    expect(names(dir)).toEqual([]);
    expect(read(path.join(outside, 'victim.txt'))).toBe('theirs');
  });

  it.runIf(WINDOWS)('has no second name when it may not lose the first', async () => {
    const file = put('a.txt');
    const link = vi.fn();
    deps.link = link;
    const held = fs.openSync(file, fs.constants.O_RDWR | 0x10000000); // shared with nobody
    try {
      expect(await rename(file, 'b.txt')).toEqual({ ok: false, reason: 'busy' });
    } finally {
      fs.closeSync(held);
    }
    expect(link).not.toHaveBeenCalled();
    expect(names()).toEqual(['a.txt']);
  });

  it('a link is renamed as the link', async () => {
    const link = linkDir(path.join(root, 'link'), outside);
    expect(await rename(link, 'other')).toEqual({ ok: true, from: link, path: path.join(root, 'other') });
    expect(fs.lstatSync(path.join(root, 'other')).isSymbolicLink()).toBe(true);
    expect(names(outside)).toEqual(['secret.txt']);
  });

  it('is answered with the names on the disk, however it was asked', async () => {
    put('a file with a long name.txt');
    const short = shortName(path.join(root, 'a file with a long name.txt'));
    if (!short) return;
    const moved: string[][] = [];
    deps.moved = (from, to) => moved.push([from, to]);
    expect(await rename(short, 'b.txt')).toMatchObject({ ok: true, from: path.join(root, 'a file with a long name.txt') });
    expect(moved).toEqual([[path.join(root, 'a file with a long name.txt'), path.join(root, 'b.txt')]]);
  });

  it('not while a session is writing it, or something in it', async () => {
    const writer: FileWriter = { session: 'c1', name: 'web' };
    deps.holdersIn = () => [writer];
    const file = put('a.txt');
    expect(await rename(file, 'b.txt')).toEqual({ ok: false, reason: 'session-writing', by: ['web'] });
    expect(await trash(file)).toEqual([{ ok: false, reason: 'session-writing', by: ['web'], path: file }]);
    expect(names()).toEqual(['a.txt']);
  });

  it('waits for a save of that file, which then lands under the new name', async () => {
    const file = put('a.txt', 'one');
    let let_go = (): void => {};
    const held = new Promise<void>((r) => (let_go = r));
    const saving = writeDocument(
      { root, path: file, text: 'two', encoding: 'utf-8', bom: false, base: hashOf(Buffer.from('one')) },
      { ...deps, rename: async (from, to) => (await held, fs.renameSync(from, to)) }
    );
    const renaming = rename(file, 'b.txt');
    let_go();
    expect(await saving).toMatchObject({ ok: true });
    expect(await renaming).toMatchObject({ ok: true });
    expect(read(path.join(root, 'b.txt'))).toBe('two');
  });

  it('a save of a file in a folder waits for the folder, and leaves no copy in it', async () => {
    const file = put('a.txt', 'one', path.join(root, 'd'));
    let saving: Promise<unknown> | undefined;
    deps.release = () => {
      saving = writeDocument(
        { root, path: file, text: 'two', encoding: 'utf-8', bom: false, base: hashOf(Buffer.from('one')) },
        deps
      );
      return () => undefined;
    };
    expect(await rename(path.join(root, 'd'), 'e')).toMatchObject({ ok: true });
    // and the window saves it again, under the new name
    expect(await saving).toEqual({ ok: false, reason: 'not-found' });
    expect(names(path.join(root, 'e'))).toEqual(['a.txt']);
  });

  it('a folder does not wait for a save somewhere else', async () => {
    const file = put('far.txt', 'one', path.join(root, 'far'));
    fs.mkdirSync(path.join(root, 'd'));
    fs.mkdirSync(path.join(root, 'd2'));
    let let_go = (): void => {};
    const held = new Promise<void>((r) => (let_go = r));
    const saving = writeDocument(
      { root, path: file, text: 'two', encoding: 'utf-8', bom: false, base: hashOf(Buffer.from('one')) },
      { ...deps, rename: async (from, to) => (await held, fs.renameSync(from, to)) }
    );
    expect(await rename(path.join(root, 'd'), 'e')).toMatchObject({ ok: true });
    expect(await trash(path.join(root, 'd2'))).toMatchObject([{ ok: true }]);
    let_go();
    expect(await saving).toMatchObject({ ok: true });
  });

  it('nobody waits for ever when a file becomes a folder between two saves', async () => {
    const file = put('a.txt', 'one');
    const save = (over: Partial<Parameters<typeof writeDocument>[1]> = {}) =>
      writeDocument(
        { root, path: file, text: 'two', encoding: 'utf-8', bom: false, base: hashOf(Buffer.from('one')) },
        { ...deps, ...over }
      );
    const first = save({
      rename: async () => {
        fs.rmSync(file);
        fs.mkdirSync(file);
        throw new Error('gone');
      },
    });
    const renaming = rename(file, 'b.txt');
    const second = save();
    expect(await first).toMatchObject({ ok: false });
    expect(await renaming).toEqual({ ok: false, reason: 'not-found' });
    expect(await second).toMatchObject({ ok: false });
    expect(await rename(file, 'c')).toMatchObject({ ok: true });
  });

  it.runIf(WINDOWS)('works where no file may be made, too', async () => {
    const plain = fs.openSync;
    const spy = vi.spyOn(fs, 'openSync').mockImplementation((p, flags, mode) => {
      if (flags !== 'r') throw Object.assign(new Error('not allowed'), { code: 'EPERM' });
      return plain(p, flags, mode);
    });
    fs.mkdirSync(path.join(root, 'd'));
    try {
      expect(await rename(path.join(root, 'd'), 'e')).toMatchObject({ ok: true });
      expect(create('sub', 'dir')).toMatchObject({ ok: true });
      expect(await trash(path.join(root, 'e'))).toMatchObject([{ ok: true }]);
    } finally {
      spy.mockRestore();
    }
    expect(names()).toEqual(['sub']);
  });

  it('is told apart from another file that has taken its place', async () => {
    const file = put('a.txt', 'one');
    let tries = 0;
    deps.release = () => {
      tries += 1;
      fs.rmSync(file);
      // made while the old one is held, so its number cannot be given out again
      fs.writeFileSync(file, 'another');
      return () => undefined;
    };
    const kept = fs.openSync(file, 'r');
    try {
      expect(await rename(file, 'b.txt')).toEqual({ ok: false, reason: 'not-found' });
    } finally {
      fs.closeSync(kept);
    }
    expect(tries).toBe(1);
    expect(read(file)).toBe('another');
  });

  it.runIf(WINDOWS)('says another program has it, and changes nothing', async () => {
    const file = put(path.join('d', 'a.txt'));
    const open = fs.openSync(file, 'r');
    try {
      expect(await rename(path.join(root, 'd'), 'e')).toEqual({ ok: false, reason: 'busy' });
      expect(await trash(path.join(root, 'd'))).toMatchObject([{ ok: false, reason: 'busy' }]);
    } finally {
      fs.closeSync(open);
    }
    // the shell would have waited for it, with no end and no word
    expect(trashed).toEqual([]);
    expect(names()).toEqual(['d']);
  });
});

describe('throwing away', () => {
  it('hands each to the bin, once, and what is in a folder goes with the folder', async () => {
    const file = put('a.txt');
    const inner = put(path.join('d', 'b.txt'));
    const dir = path.join(root, 'd');
    const answers = await trash(file, inner, dir, file);
    expect(answers).toEqual([file, inner, dir, file].map((p) => ({ ok: true, path: p, real: p })));
    expect([...trashed].sort()).toEqual([file, dir].sort());
    expect(names()).toEqual([]);
  });

  it('a link goes, and what it leads to stays', async () => {
    const links = [linkDir(path.join(root, 'out'), outside), linkDir(path.join(root, 'nowhere'), path.join(base, 'gone'))];
    if (canLinkFiles) {
      links.push(path.join(root, 'file'));
      fs.symlinkSync(path.join(outside, 'secret.txt'), links[2], 'file');
    }
    expect((await trash(...links)).every((a) => a.ok)).toBe(true);
    expect([...trashed].sort()).toEqual([...links].sort());
    expect(read(path.join(outside, 'secret.txt'))).toBe('secret');
  });

  it('is left where it is when it cannot go in the bin: never deleted instead', async () => {
    const removed = [vi.spyOn(fs, 'rmSync'), vi.spyOn(fs, 'unlinkSync'), vi.spyOn(fs, 'rmdirSync')];
    const file = put('a.txt', 'mine');
    const ok = put('b.txt');
    const toBin = deps.trashItem;
    deps.trashItem = (p) => (p === file ? Promise.reject(new Error('Operation was aborted')) : toBin(p));
    try {
      expect(await trash(file, ok)).toEqual([
        { ok: false, reason: 'no-bin', path: file },
        { ok: true, path: ok, real: ok },
      ]);
      for (const spy of removed) expect(spy).not.toHaveBeenCalled();
    } finally {
      for (const spy of removed) spy.mockRestore();
    }
    expect(read(file)).toBe('mine');
  });

  it('says what the disk says, not what the shell says', async () => {
    const file = put('a.txt');
    deps.trashItem = async () => undefined;
    expect(await trash(file)).toEqual([{ ok: false, reason: 'no-bin', path: file }]);
    deps.trashItem = async (p) => {
      fs.renameSync(p, path.join(bin, 'x'));
      throw new Error('and yet');
    };
    expect(await trash(file)).toEqual([{ ok: true, path: file, real: file }]);
  });

  it('a shell that never answers is not waited for, nor asked twice', async () => {
    const file = put('a.txt');
    let asked = 0;
    let answer = (): void => {};
    deps.trashItem = () => ((asked += 1), new Promise((r) => (answer = r)));
    deps.answerMs = 5;
    expect(await trash(file)).toEqual([{ ok: false, reason: 'no-answer', path: file }]);
    expect(await trash(file)).toEqual([{ ok: false, reason: 'no-answer', path: file }]);
    expect(asked).toBe(1);
    answer();
    await new Promise((r) => setImmediate(r));
    await trash(file);
    expect(asked).toBe(2);
    answer();
  });

  it.runIf(WINDOWS)('not by a name that Windows would read as another one', async () => {
    const file = put('a.txt', 'mine');
    const odd = [put('a.txt.'), put('a.txt '), put('k.txt', 'x', path.join(root, 'src.'))];
    fs.mkdirSync(path.join(root, 'src'));
    expect(await trash(...odd)).toEqual(odd.map((p) => ({ ok: false, reason: 'name-ending', path: p })));
    expect(trashed).toEqual([]);
    // given a proper name, it can go
    expect(await rename(odd[0], 'b.txt')).toMatchObject({ ok: true });
    expect(await trash(path.join(root, 'b.txt'))).toMatchObject([{ ok: true }]);
    expect(read(file)).toBe('mine');
  });

  it('answers for each of a great many, in order', async () => {
    const dir = path.join(root, 'many');
    const files = Array.from({ length: 150 }, (_, n) => put(`${n}.txt`, 'x', dir));
    const asked = files.flatMap((f, n) => [f, path.join(dir, `gone-${n}`)]);
    const answers = await trash(...asked);
    expect(answers.map((a) => [a.path, a.ok])).toEqual(asked.map((p, n) => [p, n % 2 === 0]));
    expect(names(dir)).toEqual([]);
  });

  it('refuses a list that is too long', async () => {
    const paths = Array.from({ length: 1001 }, (_, n) => path.join(root, String(n)));
    expect(await trashEntries({ root, paths }, deps)).toEqual({ ok: false, reason: 'too-many' });
  });

  it('takes up our own watches again, whatever came of it', async () => {
    const seen: string[] = [];
    deps.release = (p) => (seen.push(`let go of ${path.basename(p)}`), () => seen.push('again'));
    deps.trashItem = () => Promise.reject(new Error('no'));
    await trash(put('a.txt'));
    await rename(path.join(root, 'a.txt'), 'b.txt');
    expect(seen).toEqual(['let go of a.txt', 'again', 'let go of a.txt', 'again']);
  });
});
