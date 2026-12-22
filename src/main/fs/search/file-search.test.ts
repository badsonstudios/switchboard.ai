// `fs:search` with the REAL ripgrep on a real disk (issue 2094). The refusals are
// the point of the file: a stand-in would agree with whatever the code believes
// about options, links and ignore rules.
import { execFileSync, spawn } from 'child_process';
import { EventEmitter } from 'events';
import fs from 'fs';
import path from 'path';
import { PassThrough } from 'stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { tempDir } from '../../../test-temp-dirs';
import type { FileSearchEvent, FileSearchRequest } from '../../../shared/ipc/file-search';
import type { Logger } from '../../log/logger';
import { ReadScope } from '../read-scope';
import { FileSearchService, ripgrepArgs, type FileSearchDeps } from './file-search';
import { ripgrepBinary } from './rg-binary';

const binary = (): string => ripgrepBinary({ packaged: false, resourcesPath: '', appPath: process.cwd() });
const real = (p: string): string => fs.realpathSync.native(p);
const B = String.fromCharCode(92);

function files(root: string, contents: Record<string, string | Buffer>): void {
  for (const [name, text] of Object.entries(contents)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
}
const repo = (root: string): void => {
  execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'pipe' });
};
const linkFolder = (target: string, at: string): void => fs.symlinkSync(target, at, 'junction');

let services: FileSearchService[] = [];
afterEach(() => {
  for (const s of services) s.stopAll();
  services = [];
});

function make(open: string[], over: Partial<FileSearchDeps> = {}) {
  const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const events: FileSearchEvent[] = [];
  const waiting = new Map<string, () => void>();
  const scope = new ReadScope({ sessionFolders: () => open, log: log as unknown as Logger });
  const service = new FileSearchService({
    scope,
    log: log as unknown as Logger,
    binary,
    push: (_caller, e) => {
      events.push(e);
      if (e.type === 'done') waiting.get(e.id)?.();
    },
    ...over,
  });
  services.push(service);
  let n = 0;
  const ask = (req: Partial<FileSearchRequest>, caller = 1) => {
    n += 1;
    const full: FileSearchRequest = {
      id: `s${n}`,
      text: 'needle',
      regex: false,
      matchCase: false,
      wholeWord: false,
      include: '',
      exclude: '',
      folders: open,
      ...req,
    };
    const finished = new Promise<void>((resolve) => waiting.set(full.id, resolve));
    const answer = service.search(caller, full);
    return { id: full.id, answer, finished };
  };
  /** one search to its end: `path:line:column`, and how it ended */
  const find = async (req: Partial<FileSearchRequest> = {}) => {
    const s = ask(req);
    expect(s.answer).toEqual({ ok: true });
    await s.finished;
    const mine = events.filter((e) => e.id === s.id);
    const found = mine.flatMap((e) => (e.type === 'found' ? e.files : []));
    const [done] = mine.flatMap((e) => (e.type === 'done' ? [e] : []));
    return {
      found,
      done,
      at: found.flatMap((f) => f.hits.map((h) => `${f.path}:${h.line}:${h.column}`)).sort(),
      paths: [...new Set(found.map((f) => f.path))].sort(),
    };
  };
  return { service, scope, log, events, ask, find };
}

describe('what is found', () => {
  it('lines and columns, in every encoding the viewer reads, and not in binaries', async () => {
    const root = tempDir('search');
    const e = String.fromCharCode(0xe9);
    files(root, {
      'src/ascii.txt': 'one needle two needle\r\nnothing\r\n  needle\r\n',
      'accents.txt': `h${e}llo ${String.fromCodePoint(0x1f600)} needle\n`,
      'bom.txt': Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('needle\n')]),
      'utf16.txt': Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`caf${e} needle\r\n`, 'utf16le')]),
      'latin1.txt': Buffer.from(`caf${e} needle\n`, 'latin1'),
      'binary.bin': Buffer.concat([Buffer.from('needle '), Buffer.from([0, 1, 0]), Buffer.from('needle\n')]),
      'min.js': `${'x'.repeat(200_000)}needle${'y'.repeat(200_000)}`,
    });
    const { find } = make([root]);
    const r = await find();
    expect(r.done).toMatchObject({ cut: null, problem: null, tooLong: 0 });
    expect(r.at).toEqual([
      'accents.txt:1:10',
      'bom.txt:1:1',
      'latin1.txt:1:6',
      'min.js:1:200001',
      'src/ascii.txt:1:5',
      'src/ascii.txt:3:3',
      'utf16.txt:1:6',
    ]);
    expect(r.found.every((f) => f.root === real(root) && f.folder === root)).toBe(true);
    expect(JSON.stringify(r.found).length).toBeLessThan(5_000);
  });

  it('match case, whole word and regular expressions', async () => {
    const root = tempDir('search');
    files(root, { 'a.txt': 'Needle\nneedles\nneedle\nn33dle\na.b\naxb\n' });
    const { find } = make([root]);
    expect((await find()).at).toEqual(['a.txt:1:1', 'a.txt:2:1', 'a.txt:3:1']);
    expect((await find({ matchCase: true })).at).toEqual(['a.txt:2:1', 'a.txt:3:1']);
    expect((await find({ matchCase: true, wholeWord: true })).at).toEqual(['a.txt:3:1']);
    expect((await find({ text: 'a.b' })).at).toEqual(['a.txt:5:1']);
    expect((await find({ text: 'a.b', regex: true })).at).toEqual(['a.txt:5:1', 'a.txt:6:1']);
    expect((await find({ text: `n${B}d+dle$`, regex: true })).at).toEqual(['a.txt:4:1']);
    // looking around needs the second engine
    expect((await find({ text: '(?<=x)b', regex: true })).at).toEqual(['a.txt:6:3']);
  });

  it('a match of no width finds each line once and ends', async () => {
    const root = tempDir('search');
    files(root, { 'a.txt': 'one\ntwo\n' });
    const { find } = make([root]);
    const r = await find({ text: 'q*', regex: true });
    expect(r.at).toEqual(['a.txt:1:1', 'a.txt:2:1']);
  });

  it('nothing found is an answer, not a problem', async () => {
    const root = tempDir('search');
    files(root, { 'a.txt': 'one\n' });
    expect((await make([root]).find()).done).toEqual({
      id: 's1',
      type: 'done',
      cut: null,
      tooLong: 0,
      incomplete: false,
      problem: null,
    });
  });

  it.each(['(', 'a{2,1}', '[z', '(?<=a'])('a pattern that does not compile says why: %s', async (text) => {
    const root = tempDir('search');
    files(root, { 'a.txt': 'one\n' });
    const { done } = await make([root]).find({ text, regex: true });
    expect(done.problem).toMatchObject({ kind: 'pattern' });
    expect((done.problem as { detail: string }).detail).toMatch(/^[a-z ]{8,}/);
  });
});

describe('what was not searched to the end is said', () => {
  it('a file that stops being text far into it', async () => {
    const root = tempDir('search');
    const pad = 'pad pad pad\n'.repeat(30_000);
    files(root, { 'a.txt': Buffer.concat([Buffer.from(`needle\n${pad}`), Buffer.from([0]), Buffer.from('\nneedle\n')]) });
    const { find } = make([root]);
    const r = await find();
    expect(r.at).toEqual(['a.txt:1:1']);
    expect(r.done).toMatchObject({ incomplete: true, problem: null });
    expect((await find({ text: 'nothing like it' })).done.incomplete).toBe(false);
  });

  it('a pattern that runs into its own limit in one file', async () => {
    const root = tempDir('search');
    files(root, { 'a.txt': `needle ${'a'.repeat(60)}!\nxneedle\n`, 'b.txt': 'xneedle\n' });
    const { find, log } = make([root]);
    const r = await find({ text: '(?<=x)needle|(?=a)(a+)+$', regex: true });
    expect(r.at).toContain('b.txt:1:2');
    expect(r.done).toMatchObject({ incomplete: true, problem: null });
    expect(log.warn).toHaveBeenCalled();
  });

  it('a session’s folder that is gone since it was checked, and the others are searched', async () => {
    const base = tempDir('search');
    files(base, { 'one/a.txt': 'needle', 'two/b.txt': 'needle' });
    const { find } = make([path.join(base, 'one'), path.join(base, 'two')], {
      spawn: (command, args, cwd) =>
        spawn(command, args, { cwd: cwd.endsWith('one') ? path.join(cwd, 'gone') : cwd, stdio: ['ignore', 'pipe', 'pipe'] }),
    });
    const r = await find();
    expect(r.paths).toEqual(['b.txt']);
    expect(r.done).toMatchObject({ incomplete: true, problem: null });
  });

  it('a session’s folder that was gone before it was asked for', async () => {
    const base = tempDir('search');
    files(base, { 'two/b.txt': 'needle' });
    const { find } = make([path.join(base, 'one'), path.join(base, 'two')]);
    const r = await find();
    expect(r.paths).toEqual(['b.txt']);
    expect(r.done).toMatchObject({ incomplete: true, problem: null });
  });

  it('a line break in a pattern can match nothing, which is not “no results”', async () => {
    const root = tempDir('search');
    files(root, { 'a.txt': 'one\nneedle\n' });
    const { find } = make([root]);
    expect((await find({ text: 'one\\nneedle', regex: true })).done.problem).toEqual({ kind: 'line-break' });
    expect((await find({ text: 'one\\nneedle' })).done.problem).toBeNull();
  });

  it('a line of nothing but matches is shown', async () => {
    const root = tempDir('search');
    files(root, { 'a.txt': `${'a'.repeat(60_000)}\nb\n` });
    const r = await make([root]).find({ text: 'a' });
    expect(r.done).toMatchObject({ tooLong: 0, incomplete: false });
    expect(r.at).toEqual(['a.txt:1:1']);
    expect(r.found[0].hits[0].ranges.length).toBeGreaterThan(200);
  });
});

describe('which files are searched', () => {
  it('not what git ignores, ALSO when the include box names it', async () => {
    const root = tempDir('search');
    files(root, {
      '.gitignore': 'out/\n*.log\n',
      'src/a.ts': 'needle',
      'src/a.log': 'needle',
      'out/b.ts': 'needle',
      'node_modules/x/c.ts': 'needle',
      '.github/d.yml': 'needle',
      '.git-is-not-this/e.ts': 'needle',
    });
    repo(root);
    files(root, { '.git/needle.txt': 'needle' });
    const { find } = make([root]);
    const all = ['.git-is-not-this/e.ts', '.github/d.yml', 'src/a.ts'];
    expect((await find()).paths).toEqual(all);
    for (const include of ['*', '**', '*.log, *.ts, *.yml', 'src,out,.git*,node_modules']) {
      expect((await find({ include })).paths).toEqual(all);
    }
    expect((await find({ include: '*.log' })).paths).toEqual([]);
  });

  it('include and exclude, together', async () => {
    const root = tempDir('search');
    files(root, { 'src/a.ts': 'needle', 'src/a.test.ts': 'needle', 'src/old/b.ts': 'needle', 'docs/c.md': 'needle' });
    const { find } = make([root]);
    expect((await find({ include: '*.{ts,md}', exclude: '*.TEST.ts, src/old' })).paths).toEqual(['docs/c.md', 'src/a.ts']);
    expect((await find({ include: 'src/*.ts' })).paths).toEqual(['src/a.test.ts', 'src/a.ts']);
    expect((await find({ include: '{a' })).done.problem).toEqual({ kind: 'include' });
    expect((await find({ exclude: '{a' })).done.problem).toEqual({ kind: 'exclude' });
    // one that only ripgrep finds fault with
    expect((await find({ exclude: '[z-a]' })).done.problem).toEqual({ kind: 'exclude' });
  });

  it('not the copies a save and a rename make for a moment', async () => {
    const root = tempDir('search');
    files(root, {
      'a.txt': 'needle',
      'a.txt.switchboard-0123456789ab.tmp': 'needle',
      'sub/.switchboard-ba9876543210.tmp': 'needle',
      'mine.switchboard-notes.tmp': 'needle',
    });
    expect((await make([root]).find()).paths).toEqual(['a.txt', 'mine.switchboard-notes.tmp']);
  });

  it('without a repository, not the folders tools write for themselves', async () => {
    const root = tempDir('search');
    files(root, { 'a.py': 'needle', '.venv/b.py': 'needle', 'node_modules/c.js': 'needle' });
    expect((await make([root]).find()).paths).toEqual(['a.py']);
  });
});

describe('SECURITY: what cannot be reached', () => {
  it('a link out of the folder is not followed, by name or by glob', async () => {
    const base = tempDir('search');
    const root = path.join(base, 'root');
    files(base, { 'root/a.txt': 'needle', 'outside/secret.txt': 'needle secret' });
    linkFolder(path.join(base, 'outside'), path.join(root, 'link'));
    const { find } = make([root]);
    // the search itself works, so what is not in it was kept out
    expect((await find()).paths).toEqual(['a.txt']);
    for (const include of ['link', 'link/**', '../outside/**', '**/secret.txt', path.join(base, 'outside')]) {
      const { paths, done } = await find({ include });
      expect([include, paths, done.problem, done.incomplete]).toEqual([include, [], null, false]);
    }
  });

  it('only a folder that IS an open session’s: not one inside it, around it or beside it', async () => {
    const base = tempDir('search');
    files(base, { 'root/sub/a.txt': 'needle', 'other/b.txt': 'needle' });
    const root = path.join(base, 'root');
    const picked = path.join(base, 'other');
    const { service, scope, ask } = make([root]);
    scope.addPicked(picked);
    for (const folder of [base, path.join(root, 'sub'), picked, `${root}${path.sep}..`, '', 'root', path.join(base, 'none')]) {
      expect(ask({ folders: [folder] }).answer).toEqual({ ok: false, reason: 'no-folder' });
    }
    expect(service.processes()).toEqual([]);
    // one bad folder does not spoil a good one, and a spelling is not an identity
    expect(ask({ folders: [base, `${root}${path.sep}sub${path.sep}..`] }).answer).toEqual({ ok: true });
  });

  it('text that looks like an option is text', async () => {
    const root = tempDir('search');
    files(root, { 'a.txt': 'x --pre=cmd y\n-e\n--files\n' });
    const { find } = make([root]);
    expect((await find({ text: '--pre=cmd' })).at).toEqual(['a.txt:1:3']);
    expect((await find({ text: '-e' })).at).toEqual(['a.txt:2:1']);
    expect((await find({ text: '--files', regex: true, wholeWord: true })).at).toEqual(['a.txt:3:1']);
  });

  it('nothing typed can become an argument of its own', () => {
    const req = { id: 'x', text: '--pre=evil', regex: true, matchCase: true, wholeWord: true, include: '', exclude: '', folders: [] };
    const args = ripgrepArgs(req, ['**/--hostname-bin=evil'], ['/--pre-glob=evil'], 10);
    expect(args.filter((a) => a.includes('evil'))).toEqual([
      '--iglob=!**/--hostname-bin=evil',
      '--glob=!/--pre-glob=evil',
      '--regexp=--pre=evil',
    ]);
    expect(args[0]).toBe('--no-config');
    expect(args.slice(-2)).toEqual(['--', '.']);
    const names = args.slice(0, -2).map((a) => a.split('=')[0]);
    for (const never of ['--pre', '--pre-glob', '--hostname-bin', '--follow', '--search-zip', '--file']) {
      expect(names).not.toContain(never);
    }
  });

  it('the user’s own ripgrep file is not read', async () => {
    const root = tempDir('search');
    files(root, { 'a.txt': 'needle', 'conf/rc': '--files-with-matches\n--glob=!a.txt\n' });
    vi.stubEnv('RIPGREP_CONFIG_PATH', path.join(root, 'conf', 'rc'));
    try {
      expect((await make([root]).find()).paths).toEqual(['a.txt']);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('a request that is not one is refused, and still ends the search before it', () => {
    const root = tempDir('search');
    const { service, ask, events } = make([root]);
    const NUL = String.fromCharCode(0);
    for (const bad of [
      { text: '' },
      { text: `a${NUL}b` },
      { text: 'x'.repeat(10_001) },
      { text: 7 as unknown as string },
      { include: 'x'.repeat(1_001) },
      { exclude: null as unknown as string },
      { folders: 'x' as unknown as string[] },
      { id: '' },
    ]) {
      ask({});
      expect(ask(bad).answer).toEqual({ ok: false, reason: 'bad-request' });
      expect(service.processes()).toEqual([]);
    }
    expect(service.search(1, null)).toEqual({ ok: false, reason: 'bad-request' });
    expect(events).toEqual([]);
  });
});

describe('every open session', () => {
  it('a file is listed once, under the nearest session, also in a worktree git ignores', async () => {
    const outer = path.join(tempDir('search'), 'outer');
    const inner = path.join(outer, 'trees', 'one [x]');
    files(outer, { '.gitignore': 'trees/\n', 'a.txt': 'needle', 'pkg/b.txt': 'needle', 'trees/one [x]/c.txt': 'needle' });
    repo(outer);
    const pkg = path.join(outer, 'pkg');
    const { find } = make([outer, inner, pkg, `${outer}${path.sep}`]);
    const r = await find();
    expect(r.found.map((f) => `${path.basename(f.folder)}:${f.path}`).sort()).toEqual([
      'one [x]:c.txt',
      'outer:a.txt',
      'pkg:b.txt',
    ]);
  });
});

describe('it stops', () => {
  const many = (root: string): void =>
    files(root, Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`f${i}.txt`, 'needle\n'.repeat(200)])));

  it('at the cap, and says so', async () => {
    const root = tempDir('search');
    many(root);
    const { find, service } = make([root], { maxLines: 25 });
    const r = await find();
    expect(r.at).toHaveLength(25);
    expect(r.done.cut).toBe('count');
    expect(service.processes()).toEqual([]);
  });

  it('exactly the cap is not a cut', async () => {
    const root = tempDir('search');
    files(root, { 'a.txt': 'needle\n'.repeat(25) });
    const { done, at } = await make([root], { maxLines: 25 }).find();
    expect(at).toHaveLength(25);
    expect(done.cut).toBeNull();
  });

  /** a search program that says what it is told to and ends when it is killed */
  function puppet() {
    const made: Array<{ out: PassThrough; kill: ReturnType<typeof vi.fn>; args: string[] }> = [];
    const spawned = ((_c: string, args: string[]) => {
      const child = Object.assign(new EventEmitter(), { pid: 1000 + made.length, stdout: new PassThrough(), stderr: new PassThrough() });
      const kill = vi.fn(() => {
        setImmediate(() => child.emit('close', null));
        return true;
      });
      Object.assign(child, { kill });
      made.push({ out: child.stdout, kill, args });
      return child;
    }) as unknown as NonNullable<FileSearchDeps['spawn']>;
    return { made, spawned };
  }
  const say = (file: string): string =>
    [
      { type: 'begin', data: { path: { text: file } } },
      { type: 'match', data: { line_number: 1, lines: { text: 'needle\n' }, submatches: [{ start: 0, end: 6 }] } },
      { type: 'end', data: {} },
    ]
      .map((m) => `${JSON.stringify(m)}\n`)
      .join('');

  it('for a new search, and a late answer to the old one goes nowhere', async () => {
    const root = tempDir('search');
    const { made, spawned } = puppet();
    const { ask, events, service } = make([root], { spawn: spawned });
    const old = ask({});
    await vi.waitFor(() => expect(made).toHaveLength(1));
    made[0].out.write(say('old.txt'));
    await vi.waitFor(() => expect(events).toHaveLength(1));
    made[0].out.write(say('bundled.txt')); // waiting to be sent when the new one comes
    ask({ text: 'other' });
    expect(made[0].kill).toHaveBeenCalled();
    made[0].out.write(say('late.txt'));
    await vi.waitFor(() => expect(made).toHaveLength(2));
    made[1].out.write(say('new.txt'));
    await vi.waitFor(() => expect(events).toHaveLength(2));
    expect(events.map((e) => e.id)).toEqual([old.id, 's2']);
    expect(JSON.stringify(events)).not.toMatch(/late|bundled/);
    // each window has its own
    ask({}, 2);
    await vi.waitFor(() => expect(made).toHaveLength(3));
    expect(made[1].kill).not.toHaveBeenCalled();
    service.stopAll();
    expect(made[1].kill).toHaveBeenCalled();
    expect(made[2].kill).toHaveBeenCalled();
  });

  it('when told to, by name: a cancel that comes late does not end the next search', async () => {
    const root = tempDir('search');
    const { made, spawned } = puppet();
    const { ask, service, events } = make([root], { spawn: spawned });
    const first = ask({});
    const second = ask({});
    service.cancel(1, first.id);
    await vi.waitFor(() => expect(made).toHaveLength(1));
    expect(made[0].kill).not.toHaveBeenCalled();
    service.cancel(1, second.id);
    expect(made[0].kill).toHaveBeenCalled();
    expect(service.processes()).toEqual([]);
    expect(events).toEqual([]);
  });

  it('when time runs out, also when the process will not go', async () => {
    const root = tempDir('search');
    const stuck = (): never =>
      Object.assign(new EventEmitter(), { pid: 4321, stdout: new PassThrough(), stderr: new PassThrough(), kill: () => false }) as never;
    const { ask, events, log } = make([root], { spawn: stuck, budgetMs: 50 });
    await ask({}).finished;
    expect(events).toEqual([expect.objectContaining({ type: 'done', cut: 'time' })]);
    expect(JSON.stringify(log.warn.mock.calls)).toContain('did not stop');
  });

  it('lets the rest of the app have a turn while a lot comes in', async () => {
    const root = tempDir('search');
    const { made, spawned } = puppet();
    const { ask, service } = make([root], { spawn: spawned, maxLines: 1_000_000 });
    const s = ask({});
    await vi.waitFor(() => expect(made).toHaveLength(1));
    // all of it is there at once, and more of it than one turn may take
    const lot = Buffer.from(say('a.txt').repeat(2_000));
    for (let i = 0; i < 50; i += 1) made[0].out.write(lot);
    const paused = vi.spyOn(made[0].out, 'pause');
    await vi.waitFor(() => expect(paused).toHaveBeenCalled());
    // told to stop in the middle, it does not read on
    service.cancel(1, s.id);
    expect(made[0].kill).toHaveBeenCalled();
    await vi.waitFor(() => expect(made[0].out.readableLength).toBe(0));
  });

  it('when time runs out, with what it has', async () => {
    const root = tempDir('search');
    const { made, spawned } = puppet();
    const { ask, events } = make([root], { spawn: spawned, budgetMs: 150 });
    const s = ask({});
    await vi.waitFor(() => expect(made).toHaveLength(1));
    made[0].out.write(say('a.txt'));
    await s.finished;
    expect(events.map((e) => e.type)).toEqual(['found', 'done']);
    expect(events[1]).toMatchObject({ cut: 'time', problem: null });
  });

  it('and the real process is gone', async () => {
    const root = tempDir('search');
    many(root);
    let pid = 0;
    const { ask, service } = make([root], {
      spawn: (command, args, cwd) => {
        // reading its standard input, which never comes, so it cannot end by itself
        const child = spawn(command, [...args.slice(0, -1), '-'], { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
        pid = child.pid ?? 0;
        return child as unknown as ReturnType<NonNullable<FileSearchDeps['spawn']>>;
      },
    });
    ask({});
    await vi.waitFor(() => expect(pid).toBeGreaterThan(0));
    expect(service.processes()).toEqual([pid]);
    const alive = (): boolean => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    expect(alive()).toBe(true);
    service.cancel(1);
    await vi.waitFor(() => expect(alive()).toBe(false));
  });
});

describe('fail-open', () => {
  it('a program that is not there is said, once, and nothing throws', async () => {
    const root = tempDir('search');
    const { find, log } = make([root], { binary: () => path.join(root, 'no-such-program') });
    expect((await find()).done.problem).toEqual({ kind: 'unavailable' });
    expect(log.error).toHaveBeenCalledTimes(1);
  });

  it('a program that starts without its pipes, or loses them, does not take the app with it', async () => {
    const root = tempDir('search');
    const failed = Object.assign(new Error('too many open files'), { code: 'EMFILE' });
    const bare = (): never => {
      const child = Object.assign(new EventEmitter(), { pid: undefined, stdout: undefined, stderr: undefined, kill: () => false });
      setImmediate(() => child.emit('error', failed));
      return child as never;
    };
    expect((await make([root], { spawn: bare }).find()).done.problem).toEqual({ kind: 'unavailable' });
    const broken = (): never => {
      const child = Object.assign(new EventEmitter(), { pid: 1, stdout: new PassThrough(), stderr: new PassThrough(), kill: () => true });
      setImmediate(() => {
        // unheard, either of these is an uncaught exception
        child.stdout.emit('error', new Error('ENOTCONN'));
        child.stderr.emit('error', new Error('ENOTCONN'));
        child.emit('close', 1);
      });
      return child as never;
    };
    expect((await make([root], { spawn: broken }).find()).done.problem).toBeNull();
  });

  it('more than fits on a command line is refused here, and is not called a missing program', async () => {
    const root = tempDir('search');
    const spawned = vi.fn();
    const { find } = make([root], { spawn: spawned });
    // every quote takes two there
    const exclude = `[${'x'.repeat(800)}]{${Array.from({ length: 20 }, (_, i) => String.fromCharCode(97 + i)).join(',')}}`;
    expect((await find({ text: '"'.repeat(10_000), exclude })).done.problem).toEqual({ kind: 'failed' });
    expect(spawned).not.toHaveBeenCalled();
  });

  it('the log never holds what was searched for', async () => {
    const root = tempDir('search');
    files(root, { 'a.txt': 'hunter2' });
    const { find, log } = make([root]);
    await find({ text: 'hunter2' });
    expect(log.info).toHaveBeenCalled();
    expect(JSON.stringify([log.info, log.warn, log.error].map((f) => f.mock.calls))).not.toContain('hunter2');
  });
});
