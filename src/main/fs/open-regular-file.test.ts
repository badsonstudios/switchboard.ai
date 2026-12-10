// The one "is this safe to open" check (#1744, shared since #1757).
//
// The diff, the document viewer and document pictures all go through it, and
// each has its own tests of what it SAYS; this file pins what the helper
// itself answers, including the two things only a mock can reach on Windows
// (a socket's ENXIO, and a path that turns into a pipe between the stat and
// the open).
import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { tempDir } from '../../test-temp-dirs';
import { openRegularFile, refusalOf } from './open-regular-file';

const DIR = tempDir('sb-open-regular-');

/** `fs.promises.open` failing with `code` for `name`, and real for every other path. */
function openFailsWith(code: string, name: string): void {
  const real = fs.promises.open.bind(fs.promises);
  vi.spyOn(fs.promises, 'open').mockImplementation(((file: fs.PathLike, ...rest: never[]) => {
    if (String(file).endsWith(name)) {
      return Promise.reject(Object.assign(new Error(`${code}: open '${String(file)}'`), { code }));
    }
    return real(file, ...rest);
  }) as typeof fs.promises.open);
}

describe('openRegularFile', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('opens a regular file, and hands back the HANDLE’s stat', async () => {
    const p = path.join(DIR, 'plain.txt');
    fs.writeFileSync(p, 'hello');
    const opened = await openRegularFile(p);
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    try {
      expect(opened.stat.isFile()).toBe(true);
      expect(opened.stat.size).toBe(5);
    } finally {
      await opened.handle.close();
    }
  });

  it('a path with nothing there is missing', async () => {
    expect(await openRegularFile(path.join(DIR, 'nope.txt'))).toEqual({ ok: false, refusal: 'missing' });
  });

  it('a path under a FILE (ENOTDIR) is missing too', async () => {
    const p = path.join(DIR, 'a-file');
    fs.writeFileSync(p, 'x');
    expect(await openRegularFile(path.join(p, 'child.txt'))).toEqual({ ok: false, refusal: 'missing' });
  });

  it('a folder is a directory, refused from the stat without an open', async () => {
    const d = path.join(DIR, 'a-folder');
    fs.mkdirSync(d, { recursive: true });
    const opened = vi.spyOn(fs.promises, 'open');
    expect(await openRegularFile(d)).toEqual({ ok: false, refusal: 'directory' });
    expect(opened).not.toHaveBeenCalled();
  });

  it.each([
    ['EBUSY', 'unreadable'],
    ['EPERM', 'unreadable'],
    ['EACCES', 'unreadable'],
    ['EIO', 'unreadable'],
    ['ENXIO', 'not-a-file'],
    ['EISDIR', 'directory'],
    ['ENOENT', 'missing'],
  ] as const)('an open refused with %s is %s', async (code, refusal) => {
    const p = path.join(DIR, `refused-${code}.txt`);
    fs.writeFileSync(p, 'x');
    openFailsWith(code, `refused-${code}.txt`);
    expect(await openRegularFile(p)).toEqual({ ok: false, refusal });
  });

  it('a path that becomes something else between the stat and the open is refused, and the handle closed', async () => {
    const p = path.join(DIR, 'swapped.txt');
    fs.writeFileSync(p, 'x');
    const real = fs.promises.open.bind(fs.promises);
    let closed = false;
    vi.spyOn(fs.promises, 'open').mockImplementation((async (file: fs.PathLike, ...rest: never[]) => {
      const handle = await real(file, ...rest);
      const close = handle.close.bind(handle);
      vi.spyOn(handle, 'stat').mockResolvedValue({
        isFile: () => false,
        isDirectory: () => false,
      } as unknown as fs.Stats);
      vi.spyOn(handle, 'close').mockImplementation(async () => {
        closed = true;
        await close();
      });
      return handle;
    }) as typeof fs.promises.open);
    expect(await openRegularFile(p)).toEqual({ ok: false, refusal: 'not-a-file' });
    expect(closed).toBe(true);
  });

  it('a code it does not know is unreadable, never missing', () => {
    expect(refusalOf(Object.assign(new Error('?'), { code: 'EWHATEVER' }))).toBe('unreadable');
    expect(refusalOf(new Error('no code at all'))).toBe('unreadable');
  });

  // The real thing on Linux and macOS: a plain open of a FIFO waits for a
  // writer, which here would hang this test until its timeout. Refused from the
  // path's stat, with no open at all.
  it.runIf(process.platform !== 'win32')(
    'a named pipe is not a file, answered at once without an open (POSIX)',
    async () => {
      const fifo = path.join(tempDir('sb-open-regular-fifo-'), 'feed');
      execFileSync('mkfifo', [fifo]);
      const opened = vi.spyOn(fs.promises, 'open');
      expect(await openRegularFile(fifo)).toEqual({ ok: false, refusal: 'not-a-file' });
      expect(opened).not.toHaveBeenCalled();
    },
    10_000
  );
});
