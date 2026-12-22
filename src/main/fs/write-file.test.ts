// `fs:write` (E43 step 5, §5.37): what may be written, what is refused, and
// that a file is only ever the old one or the new one.
import { spawn, spawnSync } from 'child_process';
import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { tempDir } from '../../test-temp-dirs';
import type { FileReadOk, FileTextEncoding, FileWriteRequest } from '../../shared/ipc/fs';
import type { Logger } from '../log/logger';
import { describeEdit, hashOf, sessionRootOf } from './edit-state';
import { encodeText } from './encode-text';
import { readCappedText } from './read-file';
import { ReadScope } from './read-scope';
import { savesLanded, savesRunning, writeDocument, WriteFileDeps } from './write-file';

const log = { debug() {}, info() {}, warn() {}, error() {}, child: () => log } as unknown as Logger;

let base: string;
let root: string;
let outside: string;
let scope: ReadScope;

beforeEach(() => {
  // As the OS spells it, resolved or not: CI's temp folder is a Windows short
  // name (`RUNNER~1`), and a session folder can be one too.
  base = tempDir('sb-write-');
  root = path.join(base, 'project');
  outside = path.join(base, 'outside');
  fs.mkdirSync(root);
  fs.mkdirSync(outside);
  scope = new ReadScope({ sessionFolders: () => [root], log });
});

const deps = (over: Partial<WriteFileDeps> = {}): WriteFileDeps => ({
  scope,
  log,
  allowed: () => true,
  retryMs: [1, 1],
  ...over,
});

const put = (name: string, bytes: Buffer | string, dir = root): string => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, bytes);
  return file;
};

const req = (file: string, text: string, over: Partial<FileWriteRequest> = {}): FileWriteRequest => ({
  root,
  path: file,
  text,
  encoding: 'utf-8',
  bom: false,
  base: fs.existsSync(file) && fs.statSync(file).isFile() ? hashOf(fs.readFileSync(file)) : 'none',
  ...over,
});

/** Read it as `fs:read` does: the path resolved by the scope, and never as it was typed. */
const load = async (file: string): Promise<FileReadOk> => {
  const at = new ReadScope({ sessionFolders: () => [root, outside], log }).resolve(file);
  if (!at.ok) throw new Error(`out of scope: ${at.reason}`);
  const r = await readCappedText(at.path, 1_000_000, undefined, (read) =>
    describeEdit(at.path, read, scope.sessionRoots())
  );
  if (!r.ok) throw new Error(`read failed: ${r.reason}`);
  return r;
};

/** no half-written copy may be left beside the file */
const leftovers = (dir = root): string[] => fs.readdirSync(dir).filter((n) => n.endsWith('.tmp'));

const canLink = ((): boolean => {
  const dir = tempDir('sb-write-link-');
  try {
    fs.writeFileSync(path.join(dir, 'a'), '');
    fs.symlinkSync(path.join(dir, 'a'), path.join(dir, 'b'), 'file');
    return true;
  } catch {
    return false; // Windows without developer mode
  }
})();

describe('the round trip: open, edit, save, open', () => {
  const E_ACUTE = 0xe9;
  const cases: Array<[string, Buffer, FileTextEncoding, boolean]> = [
    ['Windows line endings', Buffer.from('one\r\ntwo\r\nthree\r\n'), 'utf-8', false],
    ['no newline at the end', Buffer.from('one\ntwo'), 'utf-8', false],
    ['mixed line endings', Buffer.from('one\r\ntwo\nthree\rfour'), 'utf-8', false],
    ['a UTF-8 mark', Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('one\ntwo\n')]), 'utf-8', true],
    ['Windows-1252', Buffer.from([0x63, 0x61, 0x66, E_ACUTE, 0x20, 0x93, 0x78, 0x94, 0x0d, 0x0a]), 'windows-1252', false],
    ['UTF-16 LE', Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('one\r\ntwo', 'utf16le')]), 'utf-16le', true],
    ['UTF-16 BE', Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from('one\ntwo', 'utf16le').swap16()]), 'utf-16be', true],
  ];

  it.each(cases)('%s: only the edit changes', async (_name, bytes, encoding, bom) => {
    const file = put('a.txt', bytes);
    const read = await load(file);
    expect(read.encoding).toBe(encoding);
    expect(read.edit).toMatchObject({ root: scope.sessionRoots()[0], bom });
    const result = await writeDocument(
      { root, path: file, text: `X${read.text}`, encoding, bom, base: read.edit!.version.hash },
      deps()
    );
    expect(result).toMatchObject({ ok: true });
    const added = encodeText('X', encoding, false);
    if (!added.ok) throw new Error('unreachable');
    const mark = bom ? (encoding === 'utf-8' ? 3 : 2) : 0;
    expect(fs.readFileSync(file)).toEqual(Buffer.concat([bytes.subarray(0, mark), added.bytes, bytes.subarray(mark)]));
    expect(leftovers()).toEqual([]);
    // what the save says it left is what the next read finds
    if (!result.ok) throw new Error('unreachable');
    expect((await load(file)).edit!.version).toEqual(result.version);
  });
});

describe('where it may write', () => {
  it('is off unless the switch is on, whatever is asked', async () => {
    const file = put('a.txt', 'one');
    expect(await writeDocument(req(file, 'two'), deps({ allowed: () => false }))).toEqual({ ok: false, reason: 'off' });
    expect(fs.readFileSync(file, 'utf8')).toBe('one');
  });

  it('refuses a ".." spelling that leaves the folder', async () => {
    const file = put('secret.txt', 'one', outside);
    const asked = `${root}${path.sep}..${path.sep}outside${path.sep}secret.txt`;
    expect(await writeDocument(req(file, 'two', { path: asked }), deps())).toEqual({ ok: false, reason: 'out-of-scope' });
    expect(fs.readFileSync(file, 'utf8')).toBe('one');
  });

  it('refuses a file reached through a linked folder that leads out', async () => {
    const file = put('secret.txt', 'one', outside);
    fs.symlinkSync(outside, path.join(root, 'way-out'), 'junction');
    const asked = path.join(root, 'way-out', 'secret.txt');
    expect(await writeDocument(req(file, 'two', { path: asked }), deps())).toEqual({ ok: false, reason: 'out-of-scope' });
    expect(fs.readFileSync(file, 'utf8')).toBe('one');
  });

  it.skipIf(!canLink)('refuses a linked file that leads out', async () => {
    const file = put('secret.txt', 'one', outside);
    fs.symlinkSync(file, path.join(root, 'link.txt'), 'file');
    expect(await writeDocument(req(file, 'two', { path: path.join(root, 'link.txt') }), deps())).toEqual({
      ok: false,
      reason: 'out-of-scope',
    });
    expect(fs.readFileSync(file, 'utf8')).toBe('one');
  });

  it.skipIf(!canLink)('writes the file a link INSIDE the folder names, and keeps the link', async () => {
    const file = put('real.txt', 'one');
    const link = path.join(root, 'link.txt');
    fs.symlinkSync(file, link, 'file');
    expect(await writeDocument(req(file, 'two', { path: link }), deps())).toMatchObject({ ok: true });
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).toBe('two');
  });

  it('refuses a folder that is not an open session’s, even one the read scope allows', async () => {
    // a picked file is readable; declaring it, or its folder, grants nothing
    const file = put('picked.txt', 'one', outside);
    scope.addPicked(file);
    expect(scope.resolve(file).ok).toBe(true);
    for (const asRoot of [file, outside]) {
      expect(await writeDocument(req(file, 'two', { root: asRoot }), deps())).toEqual({ ok: false, reason: 'out-of-scope' });
    }
    expect(fs.readFileSync(file, 'utf8')).toBe('one');
  });

  it('refuses a file in another open session’s folder than the one named', async () => {
    const both = new ReadScope({ sessionFolders: () => [root, outside], log });
    const file = put('other.txt', 'one', outside);
    expect(await writeDocument(req(file, 'two'), deps({ scope: both }))).toEqual({ ok: false, reason: 'out-of-scope' });
  });

  it('refuses the folder itself, a folder inside it, and a missing file', async () => {
    fs.mkdirSync(path.join(root, 'sub'));
    expect(await writeDocument(req(root, 'x', { base: '' }), deps())).toEqual({ ok: false, reason: 'out-of-scope' });
    expect(await writeDocument(req(path.join(root, 'sub'), 'x', { base: '' }), deps())).toEqual({ ok: false, reason: 'not-a-file' });
    expect(await writeDocument(req(path.join(root, 'new.txt'), 'x'), deps())).toEqual({ ok: false, reason: 'not-found' });
    expect(fs.existsSync(path.join(root, 'new.txt'))).toBe(false);
  });

  it('refuses a request that is not one', async () => {
    const file = put('a.txt', 'one');
    for (const bad of [undefined, null, 7, {}, req(file, 'x', { text: 5 as never }), req(file, 'x', { encoding: 'nope' as never }),
      req(file, 'x', { bom: 'yes' as never }), req(file, 'x', { base: undefined as never })]) {
      expect(await writeDocument(bad, deps())).toEqual({ ok: false, reason: 'invalid-path' });
    }
    expect(fs.readFileSync(file, 'utf8')).toBe('one');
  });
});

describe('nothing is lost silently', () => {
  it('refuses when the file on disk is not the one that was loaded', async () => {
    const file = put('a.txt', 'one');
    const stale = req(file, 'mine');
    fs.writeFileSync(file, 'the AI wrote this');
    expect(await writeDocument(stale, deps())).toEqual({ ok: false, reason: 'changed' });
    expect(fs.readFileSync(file, 'utf8')).toBe('the AI wrote this');
  });

  it('saves over a file that was only touched: the bytes are what counts', async () => {
    const file = put('a.txt', 'one');
    const r = req(file, 'two');
    fs.utimesSync(file, new Date(), new Date(Date.now() + 60_000));
    expect(await writeDocument(r, deps())).toMatchObject({ ok: true });
  });

  it('refuses when the file changes between the check and the rename', async () => {
    const file = put('a.txt', 'one');
    let tries = 0;
    const rename = async (): Promise<void> => {
      tries += 1;
      fs.writeFileSync(file, 'the AI wrote this');
      throw Object.assign(new Error('held'), { code: 'EPERM' });
    };
    expect(await writeDocument(req(file, 'mine'), deps({ rename }))).toEqual({ ok: false, reason: 'changed' });
    expect(tries).toBe(1);
    expect(fs.readFileSync(file, 'utf8')).toBe('the AI wrote this');
    expect(leftovers()).toEqual([]);
  });

  it('refuses when its folder now leads outside, even though it is still the same file', async () => {
    const sub = path.join(root, 'sub');
    fs.mkdirSync(sub);
    const file = put('a.txt', 'one', sub);
    const moved = path.join(outside, 'sub');
    let tries = 0;
    const rename = async (): Promise<void> => {
      tries += 1;
      // the same file, the same time and size, now reached through a link
      fs.renameSync(sub, moved);
      fs.symlinkSync(moved, sub, 'junction');
      throw Object.assign(new Error('held'), { code: 'EPERM' });
    };
    expect(await writeDocument(req(file, 'mine'), deps({ rename }))).toEqual({ ok: false, reason: 'out-of-scope' });
    expect(tries).toBe(1);
    expect(fs.readFileSync(path.join(moved, 'a.txt'), 'utf8')).toBe('one');
    expect(leftovers(moved)).toEqual([]);
  });

  it('says which character an encoding does not have, and on which line', async () => {
    const smile = String.fromCodePoint(0x1f600);
    const file = put('a.txt', Buffer.from([0x63, 0xe9]));
    expect(await writeDocument(req(file, `c\nd\r\n${smile}`, { encoding: 'windows-1252' }), deps())).toEqual({
      ok: false,
      reason: 'unencodable',
      char: smile,
      line: 3,
    });
    expect(fs.readFileSync(file)).toEqual(Buffer.from([0x63, 0xe9]));
  });

  it('refuses older-encoding text whose bytes would be read as something else next time', async () => {
    // in Windows-1252 these two characters are C3 A9, which is e-acute in UTF-8
    const text = String.fromCharCode(0xc3, 0xa9);
    const file = put('a.txt', Buffer.from([0xe9]));
    expect(await writeDocument(req(file, text, { encoding: 'windows-1252' }), deps())).toEqual({ ok: false, reason: 'unencodable' });
  });

  it('refuses text over the size limit rather than cutting it', async () => {
    const file = put('a.txt', 'one');
    expect(await writeDocument(req(file, 'x'.repeat(11)), deps({ cap: 10 }))).toEqual({ ok: false, reason: 'too-large' });
    // three bytes each: under the limit in characters, over it in bytes
    const euro = String.fromCharCode(0x20ac);
    expect(await writeDocument(req(file, euro.repeat(4)), deps({ cap: 10 }))).toEqual({ ok: false, reason: 'too-large' });
    expect(fs.readFileSync(file, 'utf8')).toBe('one');
  });

  it('two saves at once: the second sees the first, and is refused', async () => {
    const file = put('a.txt', 'one');
    const [a, b] = await Promise.all([writeDocument(req(file, 'two'), deps()), writeDocument(req(file, 'three'), deps())]);
    expect(a).toMatchObject({ ok: true });
    expect(b).toEqual({ ok: false, reason: 'changed' });
    expect(fs.readFileSync(file, 'utf8')).toBe('two');
  });
});

describe('the copy a save writes to', () => {
  /** a save whose copy is replaced by something else the moment it is made */
  const swapped = (put_: (tmp: string) => void) => {
    const tmps: string[] = [];
    const copy = async (from: string, to: string): Promise<void> => {
      await fs.promises.copyFile(from, to);
      tmps.push(to);
      fs.rmSync(to);
      put_(to);
    };
    return { tmps, copy };
  };

  it.each([
    ['a hard link', (secret: string, tmp: string) => fs.linkSync(secret, tmp)],
    ['a link', (secret: string, tmp: string) => fs.symlinkSync(secret, tmp, 'file')],
  ])('replaced by %s to a file outside: that file is not touched, and the save is refused', async (how, plant) => {
    if (how === 'a link' && !canLink) return;
    const file = put('a.txt', 'one');
    const secret = put('secret.txt', 'secret', outside);
    const before = fs.statSync(secret).mode;
    const { copy, tmps } = swapped((tmp) => plant(secret, tmp));
    const r = await writeDocument(req(file, 'mine'), deps({ copy }));
    expect(tmps).toHaveLength(1);
    expect(r).toEqual({ ok: false, reason: 'failed' });
    expect(fs.readFileSync(secret, 'utf8')).toBe('secret');
    expect(fs.statSync(secret).mode).toBe(before);
    expect(fs.readFileSync(file, 'utf8')).toBe('one');
    expect(leftovers()).toEqual([]);
  });

  it('replaced after it was written: that is not put over the file', async () => {
    const file = put('a.txt', 'one');
    let tries = 0;
    const rename = async (tmp: string): Promise<void> => {
      tries += 1;
      fs.rmSync(tmp);
      fs.writeFileSync(tmp, 'planted');
      throw Object.assign(new Error('held'), { code: 'EPERM' });
    };
    expect(await writeDocument(req(file, 'mine'), deps({ rename }))).toEqual({ ok: false, reason: 'failed' });
    expect(tries).toBe(1);
    expect(fs.readFileSync(file, 'utf8')).toBe('one');
  });

  it('is named after the file, and an old one left behind goes with the next save of that file only', async () => {
    const file = put('.env', 'one');
    const old = put('.env.switchboard-0123456789ab.tmp', 'left behind');
    const fresh = put('.env.switchboard-0123456789ac.tmp', 'another window');
    const others = put('b.txt.switchboard-0123456789ab.tmp', 'left behind');
    const users = put('.env.switchboard-notes.tmp', 'a file of their own');
    const longAgo = new Date(Date.now() - 48 * 60 * 60_000);
    for (const f of [old, others, users]) fs.utimesSync(f, longAgo, longAgo);
    let name = '';
    const rename = async (from: string, to: string): Promise<void> => {
      name = path.basename(from);
      await fs.promises.rename(from, to);
    };
    expect(await writeDocument(req(file, 'two'), deps({ rename }))).toMatchObject({ ok: true });
    expect(name).toMatch(/^\.env\.switchboard-[0-9a-f]{12}\.tmp$/);
    expect(fs.existsSync(old)).toBe(false);
    for (const f of [fresh, others, users]) expect(fs.existsSync(f)).toBe(true);
  });

  it('two old files whose copies start alike, saved together: neither takes the other one away', async () => {
    const files = ['a', 'b'].map((end) => put(`${'n'.repeat(100)}${end}.txt`, 'one'));
    const longAgo = new Date(Date.now() - 48 * 60 * 60_000);
    // on Windows a copy keeps the date of what it is a copy of
    const copy = async (from: string, to: string): Promise<void> => {
      await fs.promises.copyFile(from, to);
      await fs.promises.utimes(to, longAgo, longAgo);
    };
    let first: Promise<unknown> | null = null;
    const rename = async (from: string, to: string): Promise<void> => {
      if (!first) {
        // the first waits here, its copy as old as can be, while the second is saved whole
        fs.utimesSync(from, longAgo, longAgo);
        first = writeDocument(req(files[1], 'two'), deps({ copy, rename }));
        expect(await first).toMatchObject({ ok: true });
      }
      await fs.promises.rename(from, to);
    };
    expect(await writeDocument(req(files[0], 'two'), deps({ copy, rename }))).toMatchObject({ ok: true });
  });

  it('a very long file name still has room for the rest', async () => {
    const file = put(`${'n'.repeat(150)}.txt`, 'one');
    expect(await writeDocument(req(file, 'two'), deps())).toMatchObject({ ok: true });
  });
});

describe('what changes while a save is on its way', () => {
  it.each([
    ['its session is closed, though the user also opened the file by hand', () => (closed = true)],
    ['editing is switched off', () => (on = false)],
  ])('%s: refused', async (_what, happen) => {
    closed = false;
    on = true;
    const file = put('a.txt', 'one');
    scope = new ReadScope({ sessionFolders: () => (closed ? [] : [root]), log });
    scope.addPicked(file);
    const rename = (): Promise<void> => {
      happen();
      return Promise.reject(Object.assign(new Error('held'), { code: 'EPERM' }));
    };
    const r = await writeDocument(req(file, 'mine'), deps({ rename, allowed: () => on }));
    expect(r).toEqual({ ok: false, reason: 'out-of-scope' });
    expect(fs.readFileSync(file, 'utf8')).toBe('one');
    expect(leftovers()).toEqual([]);
  });
  let closed = false;
  let on = true;
});

// a folder can be told to keep `proj` and `PROJ` apart, with a tool Windows has
it.skipIf(process.platform !== 'win32')('a sibling folder that differs only in letter case is another folder', async (t) => {
  const both = path.join(base, 'cased');
  fs.mkdirSync(both);
  const set = spawnSync('fsutil.exe', ['file', 'setCaseSensitiveInfo', both, 'enable']);
  if (set.status !== 0) return t.skip();
  const [mine, theirs] = ['proj', 'PROJ'].map((n) => path.join(both, n));
  fs.mkdirSync(mine);
  fs.mkdirSync(theirs);
  scope = new ReadScope({ sessionFolders: () => [mine], log });
  const file = put('a.txt', 'one', theirs);
  const r = await writeDocument(req(file, 'mine', { root: mine }), deps());
  expect(r).toEqual({ ok: false, reason: 'out-of-scope' });
  expect(fs.readFileSync(file, 'utf8')).toBe('one');
  // and the read says so from the start
  const at = scope.resolve(file);
  expect(at.ok && sessionRootOf(at.path, scope.sessionRoots())).toBeFalsy();
});

describe('a file that cannot be replaced', () => {
  it('a rename another program blocks for a moment is tried again', async () => {
    const file = put('a.txt', 'one');
    let tries = 0;
    const rename = async (from: string, to: string): Promise<void> => {
      tries += 1;
      if (tries < 3) throw Object.assign(new Error('held'), { code: 'EBUSY' });
      await fs.promises.rename(from, to);
    };
    expect(await writeDocument(req(file, 'two'), deps({ rename }))).toMatchObject({ ok: true });
    expect(tries).toBe(3);
    expect(fs.readFileSync(file, 'utf8')).toBe('two');
  });

  it('a save counts as running until the file is really replaced', async () => {
    const file = put('a.txt', 'one');
    let letGo: () => void = () => undefined;
    const held = new Promise<void>((r) => (letGo = r));
    const rename = async (from: string, to: string): Promise<void> => {
      await held;
      await fs.promises.rename(from, to);
    };
    expect(savesRunning()).toBe(false);
    const save = writeDocument(req(file, 'two'), deps({ rename }));
    let landed = false;
    const wait = savesLanded().then(() => (landed = true));
    await new Promise((r) => setTimeout(r, 50));
    expect(savesRunning()).toBe(true);
    expect(landed).toBe(false);
    letGo();
    await wait;
    expect(fs.readFileSync(file, 'utf8')).toBe('two');
    expect(await save).toMatchObject({ ok: true });
    expect(savesRunning()).toBe(false);
  });

  it('one that stays blocked is `busy`, with the file as it was and no copy left', async () => {
    const file = put('a.txt', 'one');
    const rename = (): Promise<void> => Promise.reject(Object.assign(new Error('held'), { code: 'EPERM' }));
    expect(await writeDocument(req(file, 'two'), deps({ rename }))).toEqual({ ok: false, reason: 'busy' });
    expect(fs.readFileSync(file, 'utf8')).toBe('one');
    expect(leftovers()).toEqual([]);
  });

  it('any other failure is `failed`, the same way', async () => {
    const file = put('a.txt', 'one');
    const rename = (): Promise<void> => Promise.reject(Object.assign(new Error('full'), { code: 'ENOSPC' }));
    expect(await writeDocument(req(file, 'two'), deps({ rename }))).toEqual({ ok: false, reason: 'failed' });
    expect(fs.readFileSync(file, 'utf8')).toBe('one');
    expect(leftovers()).toEqual([]);
  });

  it('a file marked read-only is refused and stays read-only', async () => {
    const file = put('a.txt', 'one');
    fs.chmodSync(file, 0o444);
    try {
      expect(await writeDocument(req(file, 'two'), deps())).toEqual({ ok: false, reason: 'read-only' });
      expect(fs.readFileSync(file, 'utf8')).toBe('one');
      expect((await load(file)).editRefusal).toBe('read-only');
    } finally {
      fs.chmodSync(file, 0o644);
    }
  });

  it.skipIf(process.platform === 'win32')('keeps the file’s mode', async () => {
    const file = put('run.sh', 'one');
    fs.chmodSync(file, 0o755);
    expect(await writeDocument(req(file, 'two'), deps())).toMatchObject({ ok: true });
    expect(fs.statSync(file).mode & 0o777).toBe(0o755);
  });

  // The real thing, on the platform it happens on: another process holds the
  // file open and does not share it for deleting, as an editor or a scanner does.
  it.skipIf(process.platform !== 'win32')('a file another program holds is refused whole', async () => {
    const file = put('held.txt', 'one');
    const script =
      `$f=[IO.File]::Open('${file}','Open','Read','ReadWrite');` +
      `[Console]::Out.WriteLine('held');[Console]::In.ReadLine()|Out-Null;$f.Close()`;
    const holder = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
    const gone = new Promise((r) => holder.once('exit', r));
    try {
      await new Promise<void>((resolve, reject) => {
        holder.stdout.once('data', () => resolve());
        holder.once('exit', () => reject(new Error('the holder ended early')));
      });
      expect(await writeDocument(req(file, 'two'), deps())).toEqual({ ok: false, reason: 'busy' });
      expect(fs.readFileSync(file, 'utf8')).toBe('one');
      expect(leftovers()).toEqual([]);
    } finally {
      holder.stdin.end('\n');
      await gone;
    }
    expect(await writeDocument(req(file, 'two'), deps())).toMatchObject({ ok: true });
  }, 30_000);
});

describe('what the read says about editing', () => {
  it('a file outside every session folder is only for reading', async () => {
    expect((await load(put('a.txt', 'one', outside))).editRefusal).toBe('outside');
  });

  it('a file that was cut off is only for reading', async () => {
    const file = put('a.txt', 'one two three');
    const r = await readCappedText(file, 5, undefined, (read) => describeEdit(file, read, [root]));
    expect(r).toMatchObject({ ok: true, truncated: true, editRefusal: 'too-large' });
  });

  it('a file whose bytes would not come back is only for reading', async () => {
    // a second mark after the first: the decoder drops it
    const twice = Buffer.from([0xef, 0xbb, 0xbf, 0xef, 0xbb, 0xbf, 0x61]);
    expect((await load(put('a.txt', twice))).editRefusal).toBe('lossy');
  });

  it('names the deepest session folder', async () => {
    const inner = path.join(root, 'inner');
    fs.mkdirSync(inner);
    const file = put('a.txt', 'one', inner);
    const r = await readCappedText(file, 100, undefined, (read) => describeEdit(file, read, [root, inner]));
    expect(r).toMatchObject({ edit: { root: inner } });
  });
});
