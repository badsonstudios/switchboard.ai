// `fs:listFiles`, against a real disk and a real git (issue 2093).
//
// The two refusals here are the point of the file: both ways out of the folder
// were measured on real git before the code existed, and a fake git would agree
// with whatever the code believes.
import { describe, it, expect, vi } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { tempDir } from '../../test-temp-dirs';
import { GitService } from '../git/git-service';
import { LS_TRACKED_ARGS, LS_UNTRACKED_ARGS, parseLsFiles } from '../git/git-ls-files';
import type { Logger } from '../log/logger';
import type { FileListOk, FileListResult } from '../../shared/ipc/fs';
import { createFileLister, type ListFilesDeps, type ListFilesGit } from './list-files';
import { ReadScope } from './read-scope';

const quiet = (): Logger => {
  const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), child: (): unknown => log };
  return log as unknown as Logger;
};

const real = (p: string): string => fs.realpathSync.native(p);

function write(base: string, ...names: string[]): void {
  for (const name of names) {
    const at = path.join(base, name);
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.writeFileSync(at, `${name}\n`);
  }
}

function git(folder: string, ...args: string[]): void {
  execFileSync('git', ['-c', 'core.autocrlf=false', ...args], { cwd: folder, stdio: 'pipe' });
}

function repo(folder: string): string {
  fs.mkdirSync(folder, { recursive: true });
  git(folder, 'init', '-q');
  return folder;
}

function lister(root: string, over: Partial<ListFilesDeps> = {}) {
  const log = quiet();
  return createFileLister({
    scope: new ReadScope({ sessionFolders: () => [root], log }),
    log,
    git: new GitService(),
    ...over,
  });
}

function ok(r: FileListResult): FileListOk {
  if (!r.ok) throw new Error(`refused: ${r.reason}`);
  return r;
}
const names = (r: FileListResult): string[] => [...ok(r).files].sort();

/** A folder link that needs no privilege on Windows. */
const linkFolder = (target: string, at: string): void => fs.symlinkSync(target, at, 'junction');

describe('parseLsFiles', () => {
  const z = (...entries: string[]): string => entries.map((e) => e + String.fromCharCode(0)).join('');
  const index = (tag: string, mode: string, name: string): string =>
    `${tag} ${mode} ${'a'.repeat(40)} 0${String.fromCharCode(9)}${name}`;

  it('sorts git’s answer into files, names to look up, and repositories', () => {
    const out = z(
      '? new file.cs',
      '? nested/',
      index('H', '100644', 'src/a.cs'),
      index('H', '100755', 'run.sh'),
      index('H', '100644', 'gone.cs'),
      index('R', '100644', 'gone.cs'),
      index('H', '160000', 'sub'),
      index('H', '120000', 'link'),
      index('S', '100644', 'hidden.cs'),
      // a conflict has up to three entries for one file
      index('M', '100644', 'both.cs'),
      index('M', '100644', 'both.cs')
    );
    expect(parseLsFiles(out)).toEqual({
      tracked: ['src/a.cs', 'run.sh', 'both.cs'],
      unproven: ['new file.cs', 'hidden.cs'],
      repos: ['nested', 'sub'],
    });
  });

  it('drops an entry that was cut in half', () => {
    expect(parseLsFiles(`${z('? whole.cs')}? hal`).unproven).toEqual(['whole.cs']);
    expect(parseLsFiles('')).toEqual({ tracked: [], unproven: [], repos: [] });
  });

  it('asks for no comparison of contents, which is what could run a filter', () => {
    expect([...LS_TRACKED_ARGS, ...LS_UNTRACKED_ARGS]).not.toContain('--modified');
  });
});

// Several real git processes a test, so a budget of their own, like the other
// real-git files: under a second alone, past 5 s once on a loaded machine.
const REAL_GIT = { timeout: 30_000 };

describe('a folder git knows', REAL_GIT, () => {
  it('lists tracked and new files, and neither ignored, deleted nor node_modules ones', async () => {
    const root = repo(path.join(tempDir('sb-lf-'), 'p'));
    write(root, 'src/PayoutHandler.cs', 'src/gone.cs', 'build/tracked.txt');
    git(root, 'add', '-A');
    fs.rmSync(path.join(root, 'src/gone.cs'));
    write(root, 'src/brand new.cs', 'secret/ignored.txt', 'out.log', 'node_modules/x/index.js');
    fs.writeFileSync(path.join(root, '.gitignore'), 'secret/\n*.log\n');

    const r = ok(await lister(root)(root));
    expect(names(r)).toEqual(['.gitignore', 'build/tracked.txt', 'src/PayoutHandler.cs', 'src/brand new.cs']);
    expect(r.root).toBe(real(root));
    expect(r.cut).toBeNull();
  });

  it('lists only the session’s part of a repository', async () => {
    const top = repo(path.join(tempDir('sb-lf-'), 'p'));
    write(top, 'other/no.cs', 'mine/yes.cs', 'mine/deep/too.cs');
    git(top, 'add', '-A');
    const root = path.join(top, 'mine');
    expect(names(await lister(root)(root))).toEqual(['deep/too.cs', 'yes.cs']);
  });

  it('lists a repository inside it by that repository’s own rules', async () => {
    const root = repo(path.join(tempDir('sb-lf-'), 'p'));
    write(root, 'a.cs');
    const inner = repo(path.join(root, 'inner'));
    write(inner, 'b.cs', 'junk/c.cs');
    fs.writeFileSync(path.join(inner, '.gitignore'), 'junk/\n');
    expect(names(await lister(root)(root))).toEqual(['a.cs', 'inner/.gitignore', 'inner/b.cs']);
  });

  it('does not name a file on the far side of a link', async () => {
    const base = tempDir('sb-lf-');
    write(base, 'outside/id_rsa');
    const root = repo(path.join(base, 'p'));
    write(root, 'a.cs');
    linkFolder(path.join(base, 'outside'), path.join(root, 'way-out'));
    expect(names(await lister(root)(root))).toEqual(['a.cs']);
  });

  it('does not follow a repository whose config says its files are elsewhere', async () => {
    const base = tempDir('sb-lf-');
    write(base, 'outside/id_rsa');
    const root = repo(path.join(base, 'p'));
    write(root, 'a.cs');
    git(root, 'config', 'core.worktree', path.join(base, 'outside'));
    // and so it is walked: the folder's own files, and nothing of the other's
    expect(names(await lister(root)(root))).toEqual(['a.cs']);
  });

  it('says it was cut short, by count', async () => {
    const root = repo(path.join(tempDir('sb-lf-'), 'p'));
    write(root, 'a.cs', 'b.cs', 'c.cs');
    const r = ok(await lister(root, { cap: 2 })(root));
    expect(r.files).toHaveLength(2);
    expect(r).toMatchObject({ cut: 'count', cap: 2 });
  });

  it('loses no tracked file to a flood of new ones', async () => {
    const root = repo(path.join(tempDir('sb-lf-'), 'p'));
    write(root, 'src/z-tracked.cs');
    git(root, 'add', '-A');
    write(root, ...Array.from({ length: 60 }, (_, i) => `a-new-file-with-a-long-name-${i}.cs`));
    const run = await new GitService().lsFiles(root, 10_000, 500);
    expect(run?.cut).toBe('count');
    const { tracked, unproven } = parseLsFiles(run!.out);
    expect(tracked).toEqual(['src/z-tracked.cs']);
    // and none of the new names is half of one
    expect(unproven.every((n) => fs.existsSync(path.join(root, n)))).toBe(true);
  });

  it('keeps what git had printed when git ran out of time', async () => {
    const root = path.join(tempDir('sb-lf-'), 'p');
    write(root, 'a.cs');
    const slow: ListFilesGit = {
      root: () => Promise.resolve(root),
      lsFiles: () =>
        Promise.resolve({
          out: `H 100644 ${'a'.repeat(40)} 0${String.fromCharCode(9)}a.cs${String.fromCharCode(0)}`,
          cut: 'time',
        }),
    };
    expect(ok(await lister(root, { git: slow })(root))).toMatchObject({ files: ['a.cs'], cut: 'time' });
  });
});

describe('a folder git does not know', REAL_GIT, () => {
  it('is walked, without node_modules, caches or the far side of a link', async () => {
    const base = tempDir('sb-lf-');
    write(base, 'outside/id_rsa');
    const root = path.join(base, 'p');
    write(root, 'a.txt', 'bin/tool.txt', 'node_modules/x/i.js', '.venv/lib.py', 'deep/er/b.txt');
    linkFolder(path.join(base, 'outside'), path.join(root, 'way-out'));
    expect(names(await lister(root)(root))).toEqual(['a.txt', 'bin/tool.txt', 'deep/er/b.txt']);
  });

  it('leaves out what each repository in it ignores', async () => {
    const root = path.join(tempDir('sb-lf-'), 'projects');
    const one = repo(path.join(root, 'group', 'one'));
    write(one, 'a.cs', 'dist/a.js');
    fs.writeFileSync(path.join(one, '.gitignore'), 'dist/\n');
    write(root, 'loose/dist/kept.js');
    expect(names(await lister(root)(root))).toEqual([
      'group/one/.gitignore',
      'group/one/a.cs',
      'loose/dist/kept.js',
    ]);
  });

  it('stops at the cap and at the clock, and says which', async () => {
    const root = path.join(tempDir('sb-lf-'), 'p');
    write(root, 'a.txt', 'b.txt', 'c/d.txt', 'c/e.txt');
    const capped = ok(await lister(root, { git: undefined, cap: 3 })(root));
    expect(capped.files).toHaveLength(3);
    expect(capped.cut).toBe('count');
    expect(ok(await lister(root, { git: undefined, budgetMs: 0 })(root)).cut).toBe('time');
  });
});

describe('the scope', () => {
  it('refuses a folder no session has open, however it is spelled', async () => {
    const base = tempDir('sb-lf-');
    write(base, 'p/a.txt', 'outside/id_rsa');
    const root = path.join(base, 'p');
    linkFolder(path.join(base, 'outside'), path.join(root, 'way-out'));
    const list = lister(root);
    const refused = { ok: false, reason: 'out-of-scope' };
    expect(await list(path.join(base, 'outside'))).toEqual(refused);
    expect(await list(path.join(root, '..', 'outside'))).toEqual(refused);
    expect(await list(path.join(root, 'way-out'))).toEqual(refused);
  });

  it('refuses what is not a folder', async () => {
    const root = path.join(tempDir('sb-lf-'), 'p');
    write(root, 'a.txt');
    const list = lister(root);
    expect(await list(path.join(root, 'a.txt'))).toEqual({ ok: false, reason: 'not-a-directory' });
    for (const junk of [undefined, null, 42, '', {}, 'x'.repeat(5000)]) {
      expect(await list(junk)).toEqual({ ok: false, reason: 'invalid-path' });
    }
  });

  it('gives two asks at once one answer, and the next ask a fresh one', async () => {
    const root = path.join(tempDir('sb-lf-'), 'p');
    write(root, 'a.txt');
    const top = vi.fn(() => Promise.resolve(null));
    const list = lister(root, { git: { root: top, lsFiles: () => Promise.resolve(null) } });
    const [one, two] = await Promise.all([list(root), list(root)]);
    expect(two).toBe(one);
    expect(top).toHaveBeenCalledTimes(1);
    write(root, 'b.txt');
    expect(names(await list(root))).toEqual(['a.txt', 'b.txt']);
  });
});
