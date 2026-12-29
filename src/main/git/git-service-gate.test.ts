// Every git this service starts goes through the app's gate (issue 2376). The
// gate's own rules are in `git-gate.test.ts`; here: what holds a place, and what
// gives it back.
import fs from 'fs';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { takeGitStarts } from '../diagnostics/live-children';
import { tempDir } from '../../test-temp-dirs';
import { asFigures, STATUS_PER_FOLDER, FIGURES_AT_ONCE, gitGate, READS_AT_ONCE, type Leave } from './git-gate';
import { GitService, KILLED_WAIT_MS, UNLIMITED_HOLD_MS, UNLIMITED_KILL_MS } from './git-service';

// a git no kill can end, as one that hangs on a dead drive
vi.mock('../transport/kill-tree', () => ({ killTree: () => undefined, endTree: () => Promise.resolve(false) }));

/**
 * A stand-in for git: `remote`, and what the file `hang` names, hangs until the test
 * says so. Everything else answers at once, `config` with a filter driver of the
 * repository's own when the file `driver` is there.
 */
const FAKE_GIT = `
  const fs = require('fs');
  const [dir, ...args] = process.argv.slice(2);
  const has = (f) => fs.existsSync(dir + '/' + f);
  const nul = String.fromCharCode(0), nl = String.fromCharCode(10);
  const hangs = has('hang') ? fs.readFileSync(dir + '/hang', 'utf8') : 'remote';
  fs.appendFileSync(dir + '/asked', args.join(' ') + nl);
  const answer = () => {
    if (args.includes('--is-inside-work-tree')) process.stdout.write('true' + nl);
    else if (args.includes('rev-parse')) process.stdout.write('deadbeef' + nl);
    if (args.includes('--show-scope') && has('driver')) process.stdout.write('local' + nul + 'filter.x.clean' + nl + 'cat' + nul);
    if (args.includes('switchboard.guardprobe')) process.stdout.write('yes' + nl);
  };
  if (args.includes(hangs) && !has('healthy')) {
    fs.writeFileSync(dir + '/hung-' + process.pid, '');
    setInterval(() => { if (has('end')) { answer(); process.exitCode = 0; process.stdout.write('', () => process.exit()); } }, 20);
  } else answer();
`;

let dir: string;
let svc: GitService;
let hung: Promise<unknown>[];
/** the places the test took itself: they go back whatever becomes of it */
let held: Leave[];
const realTimeout = setTimeout;

beforeEach(() => {
  dir = tempDir('sb-gate-');
  const script = path.join(dir, 'git.js');
  fs.writeFileSync(script, FAKE_GIT);
  svc = new GitService({ file: process.execPath, prefixArgs: [script, dir] });
  hung = [];
  held = [];
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
});

afterEach(async () => {
  vi.useRealTimers();
  held.forEach((leave) => leave());
  fs.writeFileSync(path.join(dir, 'end'), '');
  await Promise.all(hung);
  await until(() => alive() === 0);
});

const alive = (): number => {
  let n = 0;
  for (const f of fs.readdirSync(dir)) {
    const pid = /^hung-(\d+)$/.exec(f)?.[1];
    if (!pid) continue;
    try {
      process.kill(Number(pid), 0);
      n++;
    } catch {
      /* gone */
    }
  }
  return n;
};
async function until(ok: () => boolean): Promise<void> {
  // (an end to it, or one red test hangs the whole file: this clock is not a fake one)
  const end = performance.now() + 20_000;
  while (!ok()) {
    if (performance.now() > end) throw new Error(`still not so: ${ok.toString()}`);
    await new Promise((r) => realTimeout(r, 10));
  }
}
const asked = (what: string): number =>
  fs.existsSync(path.join(dir, 'asked'))
    ? fs.readFileSync(path.join(dir, 'asked'), 'utf8').split('\n').filter((l) => l.includes(what)).length
    : 0;
const put = (file: string, text = ''): void => fs.writeFileSync(path.join(dir, file), text);
/** Take every place, without a process. */
function takeAll(): Leave[] {
  const places = held;
  for (let i = 0; i < READS_AT_ONCE; i++) gitGate.enter('read', (leave) => void places.push(leave));
  expect(places).toHaveLength(READS_AT_ONCE);
  return [...places];
}
/** Has it been answered by now, or `withinMs`? */
async function answered(p: Promise<unknown>, withinMs = 300): Promise<boolean> {
  let yes = false;
  void p.then(() => (yes = true));
  for (const end = performance.now() + withinMs; !yes && performance.now() < end; ) await new Promise((r) => realTimeout(r, 10));
  return yes;
}

describe('GitService and the gate (issue 2376)', { timeout: 60_000 }, () => {
  it('two services together never have more reads alive than the limit', async () => {
    const other = new GitService({ file: process.execPath, prefixArgs: [path.join(dir, 'git.js'), dir] });
    takeGitStarts();
    const got = await Promise.all(Array.from({ length: 24 }, (_, i) => (i % 2 ? svc : other).root(dir, 60_000)));
    expect(got.every((r) => r === 'deadbeef')).toBe(true);
    const { started, mostAlive } = takeGitStarts();
    expect(started).toBe(24);
    expect(mostAlive).toBe(READS_AT_ONCE);
  });

  it('...and the figures fewer', async () => {
    takeGitStarts();
    await asFigures(() => Promise.all(Array.from({ length: 12 }, () => svc.root(dir, 60_000))));
    expect(takeGitStarts().mostAlive).toBe(FIGURES_AT_ONCE);
  });

  it('a step the user asked for goes past reads that hold every place, with the reads it needs', async () => {
    const places = takeAll();
    const read = svc.root(dir);
    // `fetch` reads the repository's config and its submodules first
    expect(await svc.fetch(dir)).toEqual({ ok: true, applied: 1 });
    expect(await answered(read)).toBe(false);
    places.forEach((leave) => leave());
    expect(await read).toBe('deadbeef');
  });

  it('time in line does not count against the limit of a read', async () => {
    const places = takeAll();
    const one = svc.root(dir, 5_000);
    // `branches` shares one limit between several
    const several = svc.branches(dir, 5_000);
    put('hang', 'for-each-ref');
    vi.advanceTimersByTime(60_000);
    places.forEach((leave) => leave());
    expect(await one).toBe('deadbeef');
    // ...and what is left of it when git starts is all of it: it runs on for 4 of its 5 seconds
    await until(() => alive() === 1);
    vi.advanceTimersByTime(4_000);
    put('end');
    expect(await several).not.toBeNull();
  });

  it('...and time that its git runs does, over all the git it needs', async () => {
    put('hang', '--show-scope');
    const read = svc.unmergedFiles(dir, 5_000);
    hung = [read];
    await until(() => alive() === 1);
    vi.advanceTimersByTime(4_000);
    put('end');
    await until(() => alive() === 0);
    put('hang', '--diff-filter=U');
    fs.rmSync(path.join(dir, 'end'));
    await until(() => alive() === 1);
    // one of its five seconds was left
    vi.advanceTimersByTime(1_000);
    vi.advanceTimersByTime(KILLED_WAIT_MS);
    expect(await answered(read)).toBe(true);
    expect(await read).toBeNull();
  });

  it('a diff for the bus counts its time in line, and says that git was never started', async () => {
    const places = takeAll();
    const diff = svc.diff(dir, 5_000).catch((e: Error) => e.message);
    vi.advanceTimersByTime(5_000);
    expect(await diff).toMatch(/^switchboard was busy with other reads and could not start git within 5s/);
    places.forEach((leave) => leave());
    expect(await svc.root(dir)).toBe('deadbeef');
    expect(asked('--is-inside-work-tree')).toBe(0);
  });

  it('...and one whose git hangs still says that git did not finish', async () => {
    put('hang', '--is-inside-work-tree');
    const diff = svc.diff(dir, 5_000).catch((e: Error) => e.message);
    await until(() => alive() === 1);
    vi.advanceTimersByTime(5_000);
    vi.advanceTimersByTime(KILLED_WAIT_MS);
    expect(await diff).toMatch(/^git did not finish reading the changes within 5s/);
  });

  it('whether git honours our settings is asked in no line, whoever asks first', async () => {
    put('driver');
    // (the last thing read before it)
    put('hang', '--stage');
    const first = asFigures(() => svc.unmergedFiles(dir, 5_000));
    hung = [first];
    await until(() => alive() === 1);
    // every place is taken from the moment the figures have read the repository's settings
    const places = held;
    for (let i = 0; i < READS_AT_ONCE; i++) gitGate.enter('read', (leave) => void places.push(leave));
    put('end');
    await until(() => places.length === READS_AT_ONCE);
    for (let i = 0; i < 200 && asked('switchboard.guardprobe') === 0; i++) await new Promise((r) => realTimeout(r, 10));
    expect(asked('switchboard.guardprobe')).toBe(1);
    places.forEach((leave) => leave());
    await first;
  });

  it.each([
    ['a diff', () => svc.fileVersions(dir, 'a.txt'), 'HEAD:'],
    ['a diff of a commit', () => svc.fileVersionsAt(dir, 'a.txt', 'aaaa', 'bbbb'), 'aaaa:'],
    ['the hunks', () => svc.hunks(dir, 'a.txt'), '--show-scope'],
    ['a commit’s files', () => svc.commitFiles(dir, { id: 'a'.repeat(40), parentIds: [] }), '--name-status'],
    ['the history', () => svc.log(dir), '--is-inside-work-tree'],
    ['the Changes tab', () => svc.status(dir, undefined, true), '--is-inside-work-tree'],
    ['a submodule’s changes', () => svc.submoduleChanges(dir, 'sub'), 'ls-files'],
    ['the generated files', () => svc.generatedPaths(dir, ['a.txt']), 'check-attr'],
  ])('%s goes before the reads nobody looks at, and still takes a place', async (_what, read, first) => {
    const places = takeAll();
    const order: string[] = [];
    let background: Leave | undefined;
    gitGate.enter('read', (leave) => {
      order.push('background');
      background = leave;
    });
    const got = read();
    // (the submodule and the diff look at the disk first)
    await answered(got);
    expect(asked(first)).toBe(0);
    places.pop()!();
    await until(() => asked(first) === 1 || background !== undefined);
    expect(asked(first)).toBe(1);
    places.forEach((leave) => leave());
    await got;
    await until(() => background !== undefined);
    background!();
  });

  it('a git that hangs gives its place back at its limit, also when it cannot be killed', async () => {
    hung = Array.from({ length: READS_AT_ONCE }, () => svc.remoteNames(dir, 5_000));
    await until(() => alive() === READS_AT_ONCE);
    const next = svc.root(dir);
    expect(await answered(next)).toBe(false);
    vi.advanceTimersByTime(5_000);
    vi.advanceTimersByTime(KILLED_WAIT_MS);
    expect(await Promise.all(hung)).toEqual(Array(READS_AT_ONCE).fill(null));
    expect(alive()).toBe(READS_AT_ONCE);
    expect(await next).toBe('deadbeef');
  });

  it('a read with no limit gives its place back after a while, and still gets its answer', async () => {
    const others = takeAll();
    hung = Array.from({ length: STATUS_PER_FOLDER }, () => svc.remoteNames(dir, 0));
    others.splice(0, STATUS_PER_FOLDER).forEach((leave) => leave());
    await until(() => alive() === STATUS_PER_FOLDER);
    const next = svc.root(dir, 5_000);
    expect(await answered(next)).toBe(false);
    vi.advanceTimersByTime(UNLIMITED_HOLD_MS);
    expect(await next).toBe('deadbeef');
    others.forEach((leave) => leave());
    put('end');
    expect(await Promise.all(hung)).toEqual(Array(STATUS_PER_FOLDER).fill([]));
  });

  it('a folder where git hangs has two such reads alive, however many are asked for and however long it takes', async () => {
    const healthy = tempDir('sb-gate-ok-');
    put('hang', '--is-inside-work-tree');
    // (a session's card, the mentions and the figures all ask for a folder's status)
    hung = Array.from({ length: 24 }, () => svc.status(dir));
    await until(() => alive() === STATUS_PER_FOLDER);
    // a healthy folder reads on, at once
    const ok = new GitService({ file: process.execPath, prefixArgs: [path.join(dir, 'git.js'), healthy] });
    expect(await ok.root(healthy)).toBe('deadbeef');
    for (let i = 0; i < 4; i++) {
      vi.advanceTimersByTime(UNLIMITED_HOLD_MS);
      await new Promise((r) => realTimeout(r, 150));
      expect(alive()).toBe(STATUS_PER_FOLDER);
    }
    // well again: every one of them gets its answer
    put('healthy');
    put('end');
    const all = (await Promise.all(hung)) as { isRepo: boolean }[];
    expect(all.every((s) => s.isRepo)).toBe(true);
  });

  it.each([
    ['a clicked diff', () => svc.fileVersionsAt(dir, 'a.txt', 'aaaa', 'bbbb')],
    ['the clicked diff of a file', () => svc.fileVersions(dir, 'a.txt')],
    ['`root`, for the Sessions list', () => svc.root(dir)],
  ])('%s does not wait for three slow statuses of the same folder', async (_what, read) => {
    put('hang', '--porcelain=v2');
    hung = Array.from({ length: 3 }, () => svc.status(dir));
    await until(() => alive() === STATUS_PER_FOLDER);
    // the clock of the statuses stands still: whatever comes now came while they run
    expect(await answered(read(), 5_000)).toBe(true);
    expect(alive()).toBe(STATUS_PER_FOLDER);
  });

  it('...and the two are given up on in the end, which only frees the folder when they are gone', async () => {
    put('hang', '--is-inside-work-tree');
    const two = Array.from({ length: STATUS_PER_FOLDER }, () => svc.status(dir));
    await until(() => alive() === STATUS_PER_FOLDER);
    vi.advanceTimersByTime(UNLIMITED_KILL_MS);
    vi.advanceTimersByTime(KILLED_WAIT_MS);
    expect((await Promise.all(two)).every((s) => s.unreadable !== undefined)).toBe(true);
    // the kill did nothing here: the processes still hang
    const next = svc.status(dir);
    hung = [next];
    expect(await answered(next)).toBe(false);
    expect(alive()).toBe(STATUS_PER_FOLDER);
    put('healthy');
    put('end');
    expect((await next).isRepo).toBe(true);
  });

  it('a git that cannot be started gives its place back', async () => {
    const none = new GitService({ file: path.join(dir, 'no-such-git'), prefixArgs: [] });
    await Promise.all(Array.from({ length: READS_AT_ONCE * 2 }, () => none.root(dir)));
    expect(await svc.root(dir)).toBe('deadbeef');
  });
});
