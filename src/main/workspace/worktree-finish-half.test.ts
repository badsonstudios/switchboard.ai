// Removing a worktree that has links committed in it (issue 2181), and one whose
// removal stopped half way (issue 2184): a REAL git and real links, in folders
// this file makes itself. The one rule under all of it: nothing behind a link is
// ever deleted.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { GitService } from '../git/git-service';
import { WorktreeFinisher } from './worktree-finish';
import { isLink } from './worktree-links';
import { WorktreeJobs } from './worktree-jobs';
import { pathKey, type ProjectRecord, type RemoveOutcome, type WorktreeInfo } from '../../shared/projects';
import type { Logger } from '../log/logger';
import { tempDir } from '../../test-temp-dirs';
import { volumePath } from '../../test-reparse';

const WIN = process.platform === 'win32';
const gitSvc = new GitService();
const log: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, child: () => log };
const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

let template: string;
let base: string;
let repo: string;
/** a folder outside the repository that links point at */
let data: string;
let records: ProjectRecord[];
/** may this user make symlinks? On Windows only some may; a junction needs no right */
let symlinks = true;

beforeAll(() => {
  template = tempDir('sb-wthalf-tpl-');
  try {
    fs.symlinkSync('nowhere', path.join(template, 'try'), 'file');
    fs.unlinkSync(path.join(template, 'try'));
  } catch {
    symlinks = false;
  }
  const at = path.join(template, 'myrepo');
  fs.mkdirSync(at);
  git(at, 'init', '-q', '-b', 'main');
  for (const [k, v] of [['user.name', 't'], ['user.email', 't@t'], ['core.autocrlf', 'false'], ['core.symlinks', String(symlinks)]]) {
    git(at, 'config', k, v);
  }
  fs.writeFileSync(path.join(at, '.gitignore'), 'node_modules\n');
  fs.writeFileSync(path.join(at, 'a.txt'), 'one\n');
  fs.mkdirSync(path.join(at, 'real'));
  fs.writeFileSync(path.join(at, 'real', 'in.txt'), 'in\n');
  // the same content as `my real data`: a junction in its place looks unchanged to git
  fs.mkdirSync(path.join(at, 'data'));
  fs.writeFileSync(path.join(at, 'data', 'precious.txt'), 'keep me\n');
  git(at, 'add', '.');
  // committed AS links, whatever this machine can make of them
  for (const [name, target] of [['to-folder', 'real'], ['to-file', 'a.txt'], ['deep/up', '../real'], ['outside', '../../my real data']]) {
    const oid = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: at, input: target, encoding: 'utf8' }).trim();
    git(at, 'update-index', '--add', '--cacheinfo', `120000,${oid},${name}`);
  }
  git(at, 'commit', '-q', '-m', 'init');
  git(at, 'checkout', '-q', '--', '.');
}, 180_000);

beforeEach(() => {
  // not copied with its links: a checkout makes them afresh
  base = tempDir('sb-wthalf-');
  repo = path.join(base, 'myrepo');
  git(base, 'clone', '-q', '--no-local', path.join(template, 'myrepo'), repo, '-c', `core.symlinks=${String(symlinks)}`, '-c', 'core.autocrlf=false');
  git(repo, 'remote', 'remove', 'origin');
  data = path.join(base, 'my real data');
  fs.mkdirSync(data);
  fs.writeFileSync(path.join(data, 'precious.txt'), 'keep me\n');
  records = [
    { id: 'p1', name: 'myrepo', color: '#5e9fe6', commonDir: path.join(repo, '.git'), primaryPath: repo, hiddenWorktrees: [] },
  ];
}, 60_000);

const targetsAreWhole = (): void => {
  expect(fs.readFileSync(path.join(data, 'precious.txt'), 'utf8')).toBe('keep me\n');
  expect(fs.readFileSync(path.join(repo, 'real', 'in.txt'), 'utf8')).toBe('in\n');
};
/** Whatever a test did, and however it ended. */
afterEach(() => {
  vi.restoreAllMocks();
  targetsAreWhole();
});

function finisher(over: Partial<GitService> = {}): WorktreeFinisher {
  return new WorktreeFinisher({
    git: Object.assign(Object.create(gitSvc) as GitService, over),
    gh: async () => ({ ok: true, out: '[]', err: '' }),
    log,
    store: {
      listProjects: () => records.map((p) => ({ ...p })),
      upsertProject: (p) => {
        records = records.map((x) => (x.id === p.id ? { ...p } : x));
        return true;
      },
    },
  });
}

function addWorktree(branch: string, under = path.join(base, 'wts')): string {
  const p = path.join(under, branch);
  git(repo, 'worktree', 'add', '-q', '-b', branch, p);
  return path.normalize(git(p, 'rev-parse', '--show-toplevel'));
}
const remove = (f: WorktreeFinisher, wt: string, more: object = {}): Promise<RemoveOutcome> =>
  f.remove({ projectId: 'p1', path: wt, force: false, keepBranch: true, ...more });
const listed = (wt: string): boolean => git(repo, 'worktree', 'list').includes(wt.replace(/\\/g, '/'));
const besideIt = (wt: string): string[] => fs.readdirSync(path.dirname(wt)).filter((n) => n !== path.basename(wt));
const idOf = (p: string): bigint => fs.lstatSync(p, { bigint: true }).ino;

describe('a worktree with links committed in it (issue 2181)', { timeout: 120_000 }, () => {
  const LINKS = ['to-folder', 'to-file', 'deep/up', 'outside'];

  it('goes when it is clean, and what the links point at stays', async (ctx) => {
    if (!symlinks) return ctx.skip('this user may not make symlinks');
    const wt = addWorktree('clean');
    for (const l of LINKS) expect(await isLink(path.join(wt, l))).toBe(true);
    expect(fs.readFileSync(path.join(wt, 'outside', 'precious.txt'), 'utf8')).toBe('keep me\n');
    const f = finisher();
    expect((await f.removeCheck('p1', wt))?.dirty).toEqual([]);
    expect(await remove(f, wt)).toMatchObject({ kind: 'removed' });
    expect(fs.existsSync(wt)).toBe(false);
    expect(listed(wt)).toBe(false);
    expect(besideIt(wt)).toEqual([]);
  });

  it('goes when git makes files of the links (core.symlinks off)', async () => {
    git(repo, 'config', '--replace-all', 'core.symlinks', 'false');
    const wt = addWorktree('as-files');
    expect(await isLink(path.join(wt, 'to-folder'))).toBe(false);
    expect(await remove(finisher(), wt)).toMatchObject({ kind: 'removed' });
    expect(fs.existsSync(wt)).toBe(false);
  });

  it('is refused with uncommitted changes, a changed committed link included', async (ctx) => {
    if (!symlinks) return ctx.skip('this user may not make symlinks');
    const wt = addWorktree('dirty');
    fs.writeFileSync(path.join(wt, 'a.txt'), 'two\n');
    expect(await remove(finisher(), wt)).toMatchObject({ kind: 'refused', code: 'dirty', files: ['a.txt'] });
    git(wt, 'checkout', '--', 'a.txt');
    fs.unlinkSync(path.join(wt, 'to-folder'));
    fs.symlinkSync('deep', path.join(wt, 'to-folder'), 'dir');
    expect(await remove(finisher(), wt)).toMatchObject({ kind: 'refused', code: 'dirty', files: ['to-folder'] });
    expect(fs.readlinkSync(path.join(wt, 'to-folder'))).toBe('deep');
  });

  /** What happens to the worktree between our own check and the removal. */
  async function changedMeanwhile(wt: string, when: 'before the links are out' | 'right before git', change: () => void): Promise<RemoveOutcome> {
    const f = finisher(
      when === 'right before git'
        ? {
            worktreeRemove: async (...args: Parameters<GitService['worktreeRemove']>) => {
              change();
              return gitSvc.worktreeRemove(...args);
            },
          }
        : {
            countNotOn: async (...args: Parameters<GitService['countNotOn']>) => {
              change();
              return gitSvc.countNotOn(...args);
            },
          }
    );
    const r = await remove(f, wt);
    expect(r).toMatchObject({ kind: 'refused', code: 'git-failed' });
    expect((r as { detail?: string }).detail).toMatch(/modified or untracked/);
    expect(besideIt(wt)).toEqual([]);
    // the worktree's own index is as it was: nothing in it is marked
    expect(git(wt, 'ls-files', '-v').split('\n').filter((l) => !l.startsWith('H '))).toEqual([]);
    return r;
  }

  it('is refused when a file turns up or changes right before git deletes, and every link is back', async (ctx) => {
    if (!symlinks) return ctx.skip('this user may not make symlinks');
    const wt = addWorktree('late');
    const ids = LINKS.map((l) => idOf(path.join(wt, l)));
    await changedMeanwhile(wt, 'right before git', () => fs.writeFileSync(path.join(wt, 'late.txt'), 'x\n'));
    fs.unlinkSync(path.join(wt, 'late.txt'));
    await changedMeanwhile(wt, 'right before git', () => fs.writeFileSync(path.join(wt, 'a.txt'), 'two\n'));
    expect(LINKS.map((l) => idOf(path.join(wt, l)))).toEqual(ids);
    expect(fs.readFileSync(path.join(wt, 'a.txt'), 'utf8')).toBe('two\n');
  });

  it('is refused when a committed link was changed after the check: the change is not lost', async (ctx) => {
    if (!symlinks) return ctx.skip('this user may not make symlinks');
    const wt = addWorktree('relinked');
    await changedMeanwhile(wt, 'before the links are out', () => {
      fs.unlinkSync(path.join(wt, 'to-folder'));
      fs.symlinkSync('deep', path.join(wt, 'to-folder'), 'dir');
    });
    expect(fs.readlinkSync(path.join(wt, 'to-folder'))).toBe('deep');
  });

  // Git trusts size and time only for a file older than the index. The copy of
  // the index it is given must not look newer than the real one
  it('sees an edit of the same size and the same moment as the index', async (ctx) => {
    if (!symlinks) return ctx.skip('this user may not make symlinks');
    const wt = addWorktree('same-moment');
    const file = path.join(wt, 'a.txt');
    // a while ago, so that a copy with the time of now is clearly newer
    const at = new Date((Math.floor(Date.now() / 1000) - 10) * 1000);
    fs.utimesSync(file, at, at);
    git(wt, 'update-index', '--refresh');
    fs.utimesSync(path.join(git(wt, 'rev-parse', '--absolute-git-dir'), 'index'), at, at);
    await changedMeanwhile(wt, 'right before git', () => {
      fs.writeFileSync(file, 'two\n');
      fs.utimesSync(file, at, at);
    });
  });

  // Git for Windows takes a junction for a plain folder: what is behind it is committed as files
  describe.skipIf(!WIN)('a junction where the repository has a folder', () => {
    it.each(['plain', 'volume'])('goes when git calls it unchanged, and its target stays (%s)', async (kind) => {
      const wt = addWorktree('junction');
      const link = path.join(wt, 'data');
      fs.rmSync(link, { recursive: true });
      fs.symlinkSync(kind === 'volume' ? volumePath(data) : data, link, 'junction');
      expect(git(wt, 'status', '--porcelain')).toBe('');
      expect(await remove(finisher(), wt)).toMatchObject({ kind: 'removed' });
      expect(fs.existsSync(wt)).toBe(false);
      expect(besideIt(wt)).toEqual([]);
    });

    it('is refused when what is behind it differs from the commit', async () => {
      const wt = addWorktree('junction-dirty');
      const link = path.join(wt, 'data');
      fs.rmSync(link, { recursive: true });
      fs.symlinkSync(path.join(repo, 'real'), link, 'junction');
      expect(await remove(finisher(), wt)).toMatchObject({ kind: 'refused', code: 'dirty' });
      expect(await isLink(link)).toBe(true);
      fs.unlinkSync(link);
    });
  });
});

describe('a worktree whose removal stopped half way (issue 2184)', { timeout: 120_000 }, () => {
  /** As git leaves it: `.git` and a part of the files are gone, the record is not. */
  function halve(wt: string): void {
    fs.unlinkSync(path.join(wt, '.git'));
    fs.unlinkSync(path.join(wt, '.gitignore'));
    fs.rmSync(path.join(wt, 'real'), { recursive: true });
  }
  /** Links of every kind this user can make, to the data outside. */
  function handLinks(wt: string): string[] {
    const made = ['mine', 'node_modules/deep/mine'];
    for (const l of made) {
      fs.mkdirSync(path.dirname(path.join(wt, l)), { recursive: true });
      fs.symlinkSync(data, path.join(wt, l), 'junction');
    }
    if (WIN) {
      fs.symlinkSync(volumePath(data), path.join(wt, 'by-volume'), 'junction');
      made.push('by-volume');
    }
    return made;
  }

  it('stays on the card, marked; one whose folder is gone does not', async () => {
    const half = addWorktree('half');
    const away = addWorktree('away');
    halve(half);
    fs.renameSync(away, `${away}-unplugged`);
    const f = finisher();
    const list = await f.markHalfRemoved('p1', (await gitSvc.worktreeList(repo)) as WorktreeInfo[]);
    const shown = f.noticeGone('p1', list, records[0]);
    expect(shown.filter((w) => !w.primary).map((w) => [pathKey(w.path), w.halfRemoved])).toEqual([[pathKey(half), true]]);
  });

  it('shows what is left once, then deletes it, links aside, and drops that record alone', async () => {
    const wt = addWorktree('half');
    const away = addWorktree('away');
    fs.renameSync(away, `${away}-unplugged`);
    halve(wt);
    handLinks(wt);
    fs.writeFileSync(path.join(wt, 'notes.txt'), 'mine\n');
    fs.writeFileSync(path.join(wt, 'a.txt'), 'changed\n');
    const f = finisher();
    // no way round the question: not forced, not in a dry run
    for (const more of [{}, { force: true }, { dryRun: true }]) {
      const r = await remove(f, wt, more);
      expect(r).toMatchObject({ kind: 'refused', code: 'half-removed' });
      expect((r as { files?: string[] }).files).toContain('notes.txt');
    }
    const check = await f.removeCheck('p1', wt);
    expect(check).toMatchObject({ branch: 'half', dirty: [], unmerged: 0 });
    expect(check?.rest?.names).toEqual(expect.arrayContaining(['a.txt', 'data', 'mine', 'notes.txt']));
    expect(check?.rest?.count).toBe(fs.readdirSync(wt).length);
    // which of it git does not have, or has differently: still known
    expect(check?.rest?.own).toEqual(expect.arrayContaining(['a.txt', 'notes.txt']));
    expect(check?.rest?.own?.join()).not.toContain('real');
    expect(check?.rest?.own).not.toContain('data/');

    expect(await remove(f, wt, { finish: true, dryRun: true })).toEqual({ kind: 'ready' });
    expect(await remove(f, wt, { finish: true, keepBranch: false })).toEqual({ kind: 'removed', branchDeleted: true });
    expect(fs.existsSync(wt)).toBe(false);
    expect(listed(wt)).toBe(false);
    expect(besideIt(wt)).toEqual(['away-unplugged']);
    // a prune would have dropped this one as well
    expect(listed(away)).toBe(true);
  });

  // git, asked in it, answers for the repository around it: an update would merge there
  it('is only removed: every other action is refused, and the main folder stays as it is', async () => {
    const wt = addWorktree('half-inside-idle', path.join(repo, 'inner'));
    halve(wt);
    const before = [git(repo, 'rev-parse', 'HEAD'), git(repo, 'status', '--porcelain')];
    const f = finisher();
    const no = { kind: 'refused', code: 'half-removed' };
    expect(await f.update('p1', wt)).toMatchObject(no);
    expect(await f.openPr({ projectId: 'p1', path: wt, title: 't', body: '', draft: true })).toMatchObject(no);
    expect(await f.mergeLocal('p1', wt)).toMatchObject(no);
    expect(await f.abortUpdate('p1', wt)).toBe(false);
    expect([git(repo, 'rev-parse', 'HEAD'), git(repo, 'status', '--porcelain')]).toEqual(before);
    expect(await remove(f, wt, { finish: true })).toMatchObject({ kind: 'removed' });
  });

  it('is told apart from the repository it lies in', async () => {
    const wt = addWorktree('inside', path.join(repo, 'wts'));
    halve(wt);
    fs.writeFileSync(path.join(repo, 'a.txt'), 'the main folder has changes\n');
    const f = finisher();
    const check = await f.removeCheck('p1', wt);
    expect(check?.dirty).toEqual([]);
    expect(check?.rest?.own).toEqual([]);
    expect(await remove(f, wt, { finish: true })).toMatchObject({ kind: 'removed' });
    expect(fs.readFileSync(path.join(repo, 'a.txt'), 'utf8')).toBe('the main folder has changes\n');
  });

  it('leaves another checkout alone, and a .git that leads nowhere', async () => {
    const wt = addWorktree('swapped');
    fs.rmSync(path.join(wt, '.git'));
    fs.writeFileSync(path.join(wt, 'precious.txt'), 'not ours\n');
    for (const make of [() => git(wt, 'init', '-q'), () => fs.writeFileSync(path.join(wt, '.git'), 'gitdir: /no/such/place\n')]) {
      make();
      expect(await remove(finisher(), wt, { force: true, finish: true })).toMatchObject({ kind: 'refused', code: 'other-checkout' });
      expect(fs.readFileSync(path.join(wt, 'precious.txt'), 'utf8')).toBe('not ours\n');
      fs.rmSync(path.join(wt, '.git'), { recursive: true });
    }
  });

  it('leaves a folder alone that git has no record of, and one that is a link', async () => {
    const wt = addWorktree('pruned');
    halve(wt);
    git(repo, 'worktree', 'prune');
    expect(await remove(finisher(), wt, { force: true, finish: true })).toEqual({ kind: 'refused', code: 'no-record' });
    expect(fs.existsSync(path.join(wt, 'a.txt'))).toBe(true);

    const other = addWorktree('is-a-link');
    fs.rmSync(other, { recursive: true });
    fs.symlinkSync(data, other, 'junction');
    expect(await remove(finisher(), other, { force: true, finish: true })).toEqual({ kind: 'refused', code: 'no-record' });
    expect(await isLink(other)).toBe(true);
    fs.unlinkSync(other);
  });

  it('a file that cannot be deleted stops it there: the links go back, and it can be finished later', async () => {
    const wt = addWorktree('held');
    halve(wt);
    const links = handLinks(wt);
    const ids = links.map((l) => idOf(path.join(wt, l)));
    const unlink = fs.promises.unlink.bind(fs.promises);
    vi.spyOn(fs.promises, 'unlink').mockImplementation((p) =>
      String(p) === path.join(wt, 'a.txt') ? Promise.reject(Object.assign(new Error('EBUSY: held'), { code: 'EBUSY' })) : unlink(p)
    );
    const f = finisher();
    const r = await remove(f, wt, { finish: true });
    expect(r).toMatchObject({ kind: 'refused', code: 'stopped-half', detail: 'a.txt could not be deleted: EBUSY: held' });
    expect(links.map((l) => idOf(path.join(wt, l)))).toEqual(ids);
    expect(besideIt(wt)).toEqual([]);
    vi.restoreAllMocks();
    expect(await remove(f, wt, { finish: true })).toMatchObject({ kind: 'removed' });
    expect(fs.existsSync(wt)).toBe(false);
  });

  it('names the folder of links that had to stay', async () => {
    const wt = addWorktree('leftover');
    fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), 'mine\n');
    fs.symlinkSync(data, path.join(wt, 'mine'), 'junction');
    const f = finisher({
      worktreeRemove: async (...args: Parameters<GitService['worktreeRemove']>) => {
        fs.writeFileSync(path.join(path.dirname(wt), besideIt(wt)[0], 'in the way'), '');
        return gitSvc.worktreeRemove(...args);
      },
    });
    const r = await remove(f, wt);
    const [left] = besideIt(wt);
    expect(left).toContain('.links-');
    expect(r).toMatchObject({ kind: 'removed', detail: expect.stringContaining(path.join(path.dirname(wt), left)) as string });
  });

  // ── git itself, stopped or not ──

  /**
   * A git whose `worktree remove` is ours, and runs under a launcher, as Git for
   * Windows' does. It deletes `.git` and then `steps` files, one every `everyMs`.
   * Then it finishes, or (`stuck`) does nothing until `wakeMs` and goes on deleting.
   */
  function slowGit(opts: { steps: number; everyMs: number; stuck?: boolean }): { svc: GitService; pid: () => number } {
    const real = path.join(base, 'slow-git.js');
    const launcher = path.join(base, 'launcher.js');
    const pidFile = path.join(base, 'slow-git.pid');
    fs.writeFileSync(
      real,
      `const fs = require('fs'), path = require('path'), cp = require('child_process');
const args = process.argv.slice(2);
const at = args.indexOf('worktree');
if (at < 0 || args[at + 1] !== 'remove') process.exit(cp.spawnSync('git', args, { stdio: 'inherit' }).status ?? 1);
const dir = args[args.length - 1];
if (!fs.existsSync(path.join(dir, '.git'))) process.exit(cp.spawnSync('git', args, { stdio: 'inherit' }).status ?? 1);
fs.writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));
fs.unlinkSync(path.join(dir, '.git'));
let n = 0;
const t = setInterval(() => {
  if (n < ${opts.steps}) return fs.unlinkSync(path.join(dir, 'many', String(100 + n++)));
  if (${opts.stuck === true}) return;
  clearInterval(t);
  fs.rmSync(dir, { recursive: true });
  process.exit(cp.spawnSync('git', ['worktree', 'prune'], { stdio: 'inherit' }).status);
}, ${opts.everyMs});
`
    );
    fs.writeFileSync(
      launcher,
      `const c = require('child_process').spawn(process.execPath, [${JSON.stringify(real)}, ...process.argv.slice(2)], { stdio: 'inherit' });
c.on('exit', (code) => process.exit(code ?? 1));
`
    );
    return {
      svc: new GitService({ file: process.execPath, prefixArgs: [launcher] }),
      pid: () => Number(fs.readFileSync(pidFile, 'utf8')),
    };
  }
  /** A finisher that uses `svc` to remove, and lets nothing move for `stillMs`. */
  const removingWith = (svc: GitService, stillMs: number): WorktreeFinisher =>
    finisher({
      worktreeRemove: (r, target, force, _still, takenOut) => svc.worktreeRemove(r, target, force, stillMs, takenOut),
    });
  function withManyFiles(wt: string): void {
    fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), 'many\nmine\nnode_modules\nby-volume\n');
    fs.mkdirSync(path.join(wt, 'many'));
    for (let i = 0; i < 40; i++) fs.writeFileSync(path.join(wt, 'many', String(100 + i)), '');
  }

  // ⏱ the limits are seconds, not a fraction of one, because a loaded desktop can
  // take that long to start the two processes
  it('has all the time it needs while files are still going', async () => {
    const wt = addWorktree('slow');
    withManyFiles(wt);
    const t0 = Date.now();
    const r = await remove(removingWith(slowGit({ steps: 16, everyMs: 500 }).svc, 5_000), wt);
    expect(Date.now() - t0).toBeGreaterThan(8_000);
    expect(r).toMatchObject({ kind: 'removed' });
    expect(fs.existsSync(wt)).toBe(false);
  });

  it('is stopped when nothing goes any more: all of git has ended before a link is back, and Remove finishes it', async () => {
    const wt = addWorktree('stuck');
    withManyFiles(wt);
    const links = handLinks(wt);
    const ids = links.map((l) => idOf(path.join(wt, l)));
    const slow = slowGit({ steps: 3, everyMs: 20, stuck: true });
    // the first thing that goes back finds no git running
    let ranOn: boolean | null = null;
    const rename = fs.promises.rename.bind(fs.promises);
    vi.spyOn(fs.promises, 'rename').mockImplementation(async (from, to) => {
      if (String(from).includes('.links-') && ranOn === null) {
        try {
          process.kill(slow.pid(), 0);
          ranOn = true;
        } catch {
          ranOn = false;
        }
      }
      return rename(from, to);
    });
    const f = removingWith(slow.svc, 5_000);
    const r = await remove(f, wt);
    expect(r).toMatchObject({ kind: 'refused', code: 'stopped-half' });
    expect((r as { detail?: string }).detail).toBe('git had deleted nothing more for 5 seconds');
    expect(ranOn).toBe(false);
    expect(links.map((l) => idOf(path.join(wt, l)))).toEqual(ids);
    expect(besideIt(wt)).toEqual([]);
    expect(fs.readdirSync(path.join(wt, 'many'))).toHaveLength(37);

    expect(await remove(f, wt, { finish: true })).toMatchObject({ kind: 'removed' });
    expect(fs.existsSync(wt)).toBe(false);
    expect(listed(wt)).toBe(false);
  });

  it('puts no link back while git may still be deleting, and says where they are', async () => {
    const wt = addWorktree('unsure');
    withManyFiles(wt);
    handLinks(wt);
    const f = finisher({
      worktreeRemove: async () => ({ ok: false, applied: 0, reason: 'git had deleted nothing more for 180 seconds', stopped: 'running' }),
    });
    const r = await remove(f, wt);
    expect(r).toMatchObject({ kind: 'refused', code: 'links-out' });
    const [aside] = besideIt(wt);
    expect((r as { detail?: string }).detail).toContain(aside);
    expect((r as { detail?: string }).detail).toContain('may not have stopped yet');
    expect(fs.existsSync(path.join(wt, 'mine'))).toBe(false);
    for (const n of fs.readdirSync(path.join(path.dirname(wt), aside))) {
      const at = path.join(path.dirname(wt), aside, n);
      expect(await isLink(at)).toBe(true);
      // the clean-up of the temp folder must not walk into it either
      try {
        fs.unlinkSync(at);
      } catch {
        fs.rmdirSync(at);
      }
    }
  });

  it('a worktree that still has its .git when git is stopped is said to be there', async () => {
    const wt = addWorktree('early');
    const f = finisher({
      worktreeRemove: async () => ({ ok: false, applied: 0, reason: 'git had deleted nothing more for 180 seconds', stopped: 'ended' }),
    });
    expect(await remove(f, wt)).toMatchObject({ kind: 'refused', code: 'stopped' });
    expect(fs.existsSync(path.join(wt, 'a.txt'))).toBe(true);
  });

  it('a discard that stops half way says what is left, and discarding again finishes it', async () => {
    records = [{ ...records[0], setupCommand: 'anything' }];
    const store = {
      listProjects: () => records.map((p) => ({ ...p })),
      upsertProject: (p: ProjectRecord) => {
        records = [{ ...p }];
        return true;
      },
    };
    let first = true;
    const stops = Object.assign(Object.create(gitSvc) as GitService, {
      worktreeRemoveForce: async (r: string, dir: string) => {
        if (!first) return gitSvc.worktreeRemoveForce(r, dir);
        first = false;
        halve(dir);
        return { ok: false, applied: 0, reason: 'git had deleted nothing more for 180 seconds', stopped: 'ended' as const };
      },
    });
    let settled!: () => void;
    const built = new Promise<void>((r) => (settled = r));
    const jobs = new WorktreeJobs({
      git: stops,
      store,
      root: () => path.join(base, 'app-wts'),
      log,
      runSetup: async () => ({ ok: false, detail: 'boom' }),
      emit: (j) => {
        if (j.phase === 'setup-failed' || j.phase === 'failed') settled();
      },
    });
    const j = await jobs.start({ projectId: 'p1', branch: 'feat/new', newBranch: true, base: 'main', runSetup: true });
    await built;
    const wt = jobs.list()[0].path;
    fs.symlinkSync(data, path.join(wt, 'mine'), 'junction');
    expect(await jobs.discard(j!.id)).toBe(false);
    expect(jobs.list()[0]).toMatchObject({ phase: 'setup-failed', halfRemoved: true });
    expect(jobs.list()[0].detail).toMatch(/^Still in it: a\.txt.* \(?git had deleted nothing more for 180 seconds/);
    // there is nothing to start a session in
    expect(jobs.claim(j!.id)).toBeNull();
    expect(await isLink(path.join(wt, 'mine'))).toBe(true);
    expect(await jobs.discard(j!.id)).toBe(true);
    expect(fs.existsSync(wt)).toBe(false);
    expect(listed(wt)).toBe(false);
    expect(git(repo, 'branch', '--list', 'feat/new')).toBe('');
  });
});
