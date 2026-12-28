// The upgrade as the app runs it (issue 2260), on real files: the backup before
// anything, every place it can be stopped, a second start, a disk that refuses.
// `git-dirs` is held to what git itself says.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { draftKeyOf } from '../../shared/composer-draft-keys';
import { currentJobs } from '../../shared/pm';
import { pathKey } from '../../shared/projects';
import { GitService } from '../git/git-service';
import { WorkspaceStore, type WorkspaceState } from '../workspace/store';
import { BACKUP_PREFIX, HOW_TO_GO_BACK } from './backup';
import { at, card, file, finished, item, job, project, record, startedBy, worker } from './fixture';
import { repoAt } from './git-dirs';
import { REPORTS_FOLDER, runUpgrade, type UpgradeDeps } from './run';

let dir: string;
beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-upgrade-run-')));
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const ws = (): string => path.join(dir, 'workspace.json');
const read = (): WorkspaceState => JSON.parse(fs.readFileSync(ws(), 'utf8')) as WorkspaceState;
const backups = (): string[] => fs.readdirSync(dir).filter((n) => n.startsWith(BACKUP_PREFIX));
const logged: { level: string; msg: string; fields?: unknown }[] = [];
const log = Object.fromEntries(
  ['debug', 'info', 'warn', 'error'].map((level) => [level, (msg: string, fields?: unknown) => void logged.push({ level, msg, fields })])
) as unknown as UpgradeDeps['log'];
beforeEach(() => void (logged.length = 0));

/** Every kind of thing the table has a row for. */
const everything = (): Record<string, unknown> =>
  file({
    projects: [project('shop'), project('blog'), project('api')],
    projectGroups: [{ id: 'pg', name: 'Storefront', color: '#4a90d9', projectIds: ['shop', 'api'] }],
    groups: [{ id: 'g', name: 'Docs', color: '#4a90d9' }],
    sessions: [
      card('first', '/work/shop', { pm: true }),
      card('second', '/work/shop', { pm: true, keptNews: [{ cardId: 'k', name: 'Closed', reported: 'done', untold: 'News.' }] }),
      card('w1', '/work/shop', { startedBy: startedBy('first', { toldIdle: true }) }),
      card('w2', '/work/shop', { startedBy: startedBy('second', { reported: 'done', untold: 'All in.' }) }),
      card('boss', '/notes', { groupId: 'g' }),
      card('child', '/notes', { startedBy: startedBy('boss', { reported: 'done', untold: 'Child report.' }) }),
      card('still', '/notes', { startedBy: startedBy('boss') }),
      { odd: true },
    ],
    pmRecords: [
      record('first', { job: job('one', { items: [item('1', { sessions: [worker('w1')] })] }), past: [finished('p', 1)] }),
      record('second', { job: job('two', { startedAt: at(9), items: [item('1', { sessions: [worker('w2')] })] }) }),
    ],
    ui: { [draftKeyOf('boss')]: 'typed', pinned: ['boss'], railOrder: { g: ['boss'] } },
  });

const START: Date = new Date(at(55));
let made = 0;
async function start(more: Partial<UpgradeDeps> = {}): Promise<{ store: WorkspaceStore; summary: Awaited<ReturnType<typeof runUpgrade>> }> {
  const store = new WorkspaceStore(ws(), log);
  store.load({ hold: true });
  const summary = await runUpgrade({
    store,
    dataDir: dir,
    log,
    now: () => START,
    newId: () => `new-${++made}`,
    wait: () => Promise.resolve(),
    ...more,
  });
  return { store, summary };
}

const write = (raw: Record<string, unknown>): string => {
  const body = JSON.stringify(raw, null, 1);
  fs.writeFileSync(ws(), body);
  fs.mkdirSync(path.join(dir, 'pm-sessions', 'jobs'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'pm-sessions', 'playbook.md'), 'my playbook');
  fs.writeFileSync(path.join(dir, 'pm-sessions', 'jobs', 'job-1.md'), 'a job');
  fs.writeFileSync(`${ws()}.bak`, 'the save before');
  return body;
};

describe('the backup', () => {
  it('is whole, named for what it is, and there before anything changes', async () => {
    const body = write(everything());
    const seen: string[] = [];
    const { summary } = await start({
      beforeWrite: (what) => {
        seen.push(what);
        if (what === 'backup' || what === 'done') return;
        expect(backups()).toHaveLength(1);
        expect(fs.readFileSync(ws(), 'utf8')).toBe(body);
      },
    });
    expect(seen).toEqual(['backup', 'products', 'workspace', 'done']);
    const [name] = backups();
    expect(name).toMatch(/^backup-before-0\.9\.1-\d{4}-\d\d-\d\d-\d{6}$/);
    const backup = path.join(dir, name);
    expect(summary?.backup).toBe(backup);
    expect(fs.readFileSync(path.join(backup, 'workspace.json'), 'utf8')).toBe(body);
    expect(fs.readFileSync(path.join(backup, 'workspace.json.bak'), 'utf8')).toBe('the save before');
    expect(fs.readFileSync(path.join(backup, 'pm-sessions', 'playbook.md'), 'utf8')).toBe('my playbook');
    expect(fs.readFileSync(path.join(backup, 'pm-sessions', 'jobs', 'job-1.md'), 'utf8')).toBe('a job');
    expect(fs.readFileSync(path.join(backup, HOW_TO_GO_BACK), 'utf8')).toContain(dir);
    expect(read().version).toBe(6);
  });

  it('is never written over: going back and upgrading again makes another', async () => {
    const body = write(everything());
    await start();
    const [first] = backups();
    // back in 0.8.167, which saved something
    const changed = JSON.stringify({ ...(JSON.parse(body) as object), aiLabels: false });
    fs.writeFileSync(ws(), changed);
    await start();
    expect(backups()).toHaveLength(2);
    expect(fs.readFileSync(path.join(dir, first, 'workspace.json'), 'utf8')).toBe(body);
    const second = backups().find((n) => n !== first)!;
    expect(fs.readFileSync(path.join(dir, second, 'workspace.json'), 'utf8')).toBe(changed);
  });

  it.each(['backup', 'workspace'] as const)('a disk that refuses the %s: nothing is migrated, the app opens, and it says why', async (what) => {
    const body = write(everything());
    const real = fs.writeFileSync;
    vi.spyOn(fs, 'writeFileSync').mockImplementation((to, data, options) => {
      const own = path.dirname(String(to)) === dir && String(to).startsWith(ws());
      if (what === 'backup' ? String(to).includes(BACKUP_PREFIX) : own) throw Object.assign(new Error('ENOSPC: no space left'), { code: 'ENOSPC' });
      real(to, data, options);
    });
    const { store, summary } = await start();
    expect(summary).toBeUndefined();
    expect(store.whyReadOnly()).toEqual({ why: 'not-upgraded', step: what === 'backup' ? 'backup' : 'change', error: expect.any(String) as string, folder: dir });
    if (what === 'backup') expect((store.whyReadOnly() as { error: string }).error).toContain('ENOSPC');
    // what there was is on screen, as it was
    expect(store.listSessions().map((s) => s.id)).toEqual(['first', 'second', 'w1', 'w2', 'boss', 'child', 'still']);
    expect(store.pmCards()).toEqual(['first', 'second']);
    expect(store.orderFrom()).toMatchObject({ groups: ['g'], groupOf: { boss: 'g' } });
    // and nothing is written, not at the quit either
    store.setUi({ theme: 'x' });
    expect(store.save()).toBe(false);
    vi.restoreAllMocks();
    expect(store.save()).toBe(false);
    expect(fs.readFileSync(ws(), 'utf8')).toBe(body);
    // one that was begun does not say that it is whole
    if (what === 'backup') expect(backups().flatMap((b) => fs.readdirSync(path.join(dir, b)))).not.toContain(HOW_TO_GO_BACK);
    expect(logged.some((l) => l.level === 'error' && l.msg.includes('was not upgraded'))).toBe(true);
    // the next start has a disk again
    expect((await start()).summary?.counts.pms).toBe(2);
    expect(backups()).toHaveLength(1);
  });

  it('one that was not finished is no backup: the next start fills the same folder, and never one that is somebody\'s', async () => {
    const body = write(everything());
    const real = fs.writeFileSync;
    vi.spyOn(fs, 'writeFileSync').mockImplementation((to, data, options) => {
      if (String(to).endsWith(HOW_TO_GO_BACK)) throw new Error('no');
      real(to, data, options);
    });
    expect((await start()).store.whyReadOnly()).toMatchObject({ step: 'backup' });
    expect((await start()).store.whyReadOnly()).toMatchObject({ step: 'backup' });
    vi.restoreAllMocks();
    const [begun] = backups();
    expect(backups()).toEqual([begun]);
    // an old backup, whose page its owner has taken out
    const theirs = path.join(dir, `${BACKUP_PREFIX}2026-01-01-000000`);
    fs.mkdirSync(theirs);
    fs.writeFileSync(path.join(theirs, 'workspace.json'), '{"version":4,"mine":true}');
    expect((await start()).summary?.backup).toBe(path.join(dir, begun));
    expect(fs.readFileSync(path.join(dir, begun, 'workspace.json'), 'utf8')).toBe(body);
    expect(fs.readdirSync(theirs)).toEqual(['workspace.json']);
    expect(backups()).toHaveLength(2);
  });
});

/**
 * A virus scanner, as Windows shows it: it opens every file that is written, and
 * as long as it has it, the file cannot be written, renamed or removed, nor can a
 * folder it is in be. `closed`: nobody can read it either. The clock is the one
 * the upgrade waits by.
 */
function scanner(holds: number, closed = false): { wait: (ms: number) => Promise<void>; waited: () => number; gone: () => void } {
  let now = 0;
  const until = new Map<string, number>();
  const under = (p: unknown): boolean =>
    [...until].some(([f, t]) => t > now && (f === path.resolve(String(p)) || f.startsWith(path.resolve(String(p)) + path.sep)));
  const refuse = (code: string, p: unknown): never => {
    throw Object.assign(new Error(`${code}: ${String(p)} is open in another program`), { code });
  };
  const real = { write: fs.writeFileSync, read: fs.readFileSync, rename: fs.renameSync, rm: fs.rmSync, link: fs.linkSync };
  vi.spyOn(fs, 'writeFileSync').mockImplementation((to, data, options) => {
    if (under(to)) refuse('EBUSY', to);
    real.write(to, data, options);
    until.set(path.resolve(String(to)), now + holds);
  });
  if (closed) {
    vi.spyOn(fs, 'readFileSync').mockImplementation(((p: string, o: never) => (under(p) ? refuse('EBUSY', p) : real.read(p, o))) as never);
  }
  vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => (under(from) || under(to) ? refuse('EPERM', from) : real.rename(from, to)));
  vi.spyOn(fs, 'rmSync').mockImplementation((p, o) => (under(p) ? refuse('EPERM', p) : real.rm(p, o)));
  vi.spyOn(fs, 'linkSync').mockImplementation((from, to) => (under(from) ? refuse('EPERM', from) : real.link(from, to)));
  return {
    wait: (ms) => {
      now += ms;
      return Promise.resolve();
    },
    waited: () => now,
    gone: () => vi.restoreAllMocks(),
  };
}

describe('a virus scanner that opens every new file', () => {
  const isDone = (): void => {
    expect(read().version).toBe(6);
    expect(backups()).toHaveLength(1);
    expect(fs.readdirSync(path.join(dir, 'operator'))).toEqual(['products.md']);
  };

  it.each([
    ['20 ms', 20, false],
    ['20 ms, and nobody can read it', 20, true],
    ['5 s', 5_000, false],
    ['5 s, and nobody can read it', 5_000, true],
  ])('and holds each for %s: the upgrade waits, and is done once', async (_, holds, closed) => {
    const body = write(everything());
    const s = scanner(holds, closed);
    const { summary } = await start({ wait: s.wait });
    s.gone();
    expect(summary?.counts.pms).toBe(2);
    isDone();
    expect(fs.readFileSync(path.join(dir, backups()[0], 'workspace.json'), 'utf8')).toBe(body);
    // what is held is waited for together, not one file after the other
    expect(s.waited()).toBeLessThan(4 * holds + 400);
  });

  it('and never lets go: the backup is made, the file is as it was, and the next start does it with that same backup', async () => {
    const body = write(everything());
    const s = scanner(Infinity);
    const { store } = await start({ wait: s.wait });
    expect(store.whyReadOnly()).toMatchObject({ step: 'change' });
    expect(s.waited()).toBeLessThan(15_000);
    s.gone();
    expect(fs.readFileSync(ws(), 'utf8')).toBe(body);
    expect((await start()).summary?.counts.pms).toBe(2);
    isDone();
  });

  it('and never lets go nor lets anybody read: nothing changes, start after start, and there is never a second folder', async () => {
    const body = write(everything());
    const s = scanner(Infinity, true);
    for (let n = 0; n < 3; n++) {
      expect((await start({ wait: s.wait })).store.whyReadOnly()).toMatchObject({ step: 'backup' });
      expect(backups()).toHaveLength(1);
    }
    s.gone();
    expect(fs.existsSync(path.join(dir, backups()[0], HOW_TO_GO_BACK))).toBe(false);
    expect(fs.readFileSync(ws(), 'utf8')).toBe(body);
    expect((await start()).summary?.counts.pms).toBe(2);
    isDone();
  });

  it('for real: every file the upgrade writes is still open when it goes on', async () => {
    write(everything());
    const open: number[] = [];
    const real = fs.writeFileSync;
    vi.spyOn(fs, 'writeFileSync').mockImplementation((to, data, options) => {
      real(to, data, options);
      open.push(fs.openSync(String(to), 'r'));
    });
    const waits: number[] = [];
    try {
      const { summary } = await start({ wait: (ms) => Promise.resolve(void waits.push(ms)) });
      expect(summary?.counts.pms).toBe(2);
      expect(waits).toEqual([]);
      isDone();
    } finally {
      vi.restoreAllMocks();
      for (const fd of open) fs.closeSync(fd);
    }
  });

  it('a file that is there and somebody has open is waited for: `products.md` is not made twice', async () => {
    const raw = everything();
    write(raw);
    await start();
    write(raw); // stopped before the last write
    const s = scanner(5_000, true);
    fs.writeFileSync(path.join(dir, 'operator', 'products.md'), fs.readFileSync(path.join(dir, 'operator', 'products.md')));
    expect((await start({ wait: s.wait })).summary?.products).toBe(path.join(dir, 'operator', 'products.md'));
    s.gone();
    isDone();
  });
});

class Killed extends Error {}
/** Kill it at the nth call that changes the disk, whatever that call is: nothing after it happens. */
function killAt(n: number): { calls: () => number } {
  let calls = 0;
  for (const name of ['writeFileSync', 'renameSync', 'mkdirSync', 'linkSync', 'rmSync', 'copyFileSync'] as const) {
    const real = fs[name] as (...args: unknown[]) => unknown;
    vi.spyOn(fs, name).mockImplementation(((...args: unknown[]) => {
      calls++;
      if (calls === n && name === 'writeFileSync') real(args[0], String(args[1]).slice(0, 10)); // half a file
      if (calls >= n) throw new Killed();
      return real(...args);
    }) as never);
  }
  return { calls: () => calls };
}

describe('stopped at any moment', () => {
  /** everything but the ids of what was made and the backup's name, which may be others */
  const settled = (s: WorkspaceState): unknown => {
    const text = JSON.stringify(s);
    const ids = new Map<string, string>();
    return JSON.parse(text.replace(/new-\d+/g, (id) => ids.get(id) ?? (ids.set(id, `made-${ids.size}`), ids.get(id)!)));
  };

  // every write there is, dealt out over twelve tests: all of them in one is too long for a slow disk
  const PARTS = 12;
  it.each(Array.from({ length: PARTS }, (_, i) => i + 1))('at each write (part %i of 12): the next start ends the same, with nothing lost or twice', async (part) => {
    // so long a report that it needs a file of its own: that write is one of them too
    const raw = everything();
    (raw.ui as Record<string, unknown>)[draftKeyOf('boss')] = 'typed '.repeat(16_650);
    write(raw);
    const count = killAt(Infinity);
    await start();
    const writes = count.calls();
    vi.restoreAllMocks();
    const whole = settled(read());
    const products = fs.readFileSync(path.join(dir, 'operator', 'products.md'), 'utf8');
    expect(writes).toBeGreaterThan(15);

    for (let n = part; n <= writes; n += PARTS) {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir);
      const body = write(raw);
      killAt(n);
      await start();
      vi.restoreAllMocks();
      // what is on the disk is the old file or the new one
      const held = fs.readFileSync(ws(), 'utf8');
      const done = held !== body;
      if (done) expect(settled(read()), `killed at ${n}`).toEqual(whole);

      const { store } = await start();
      expect(store.whyReadOnly(), `killed at ${n}`).toBeUndefined();
      expect(settled(read()), `killed at ${n}`).toEqual(whole);
      expect(backups(), `killed at ${n}`).toHaveLength(1);
      expect(fs.readFileSync(path.join(dir, backups()[0], 'workspace.json'), 'utf8')).toBe(body);
      expect(fs.readdirSync(path.join(dir, 'operator'))).toEqual(['products.md']);
      expect(fs.readFileSync(path.join(dir, 'operator', 'products.md'), 'utf8')).toBe(products);
      expect(fs.readdirSync(path.join(dir, REPORTS_FOLDER)).filter((f) => f.endsWith('.md'))).toHaveLength(1);
    }
  });

  it('a second start changes nothing, and so does one after the file was saved again', async () => {
    write(everything());
    const { store } = await start();
    const once = read();
    expect((await start()).summary).toBeUndefined();
    expect(read()).toEqual(once);
    store.setUi({ ...(store.getUi() as object), theme: 'nordic' });
    store.save();
    await start();
    expect(read()).toMatchObject({ version: 6, sessions: once.sessions, pmRecords: once.pmRecords, upgrade: once.upgrade });
    expect(backups()).toHaveLength(1);
  });

  it('nothing is saved before it is over, not by the load either', async () => {
    // two cards on one conversation: the load unties them, and wants to save that
    const raw = file({ sessions: [card('a', '/w', { nativeSessionId: 'same' }), card('b', '/w', { nativeSessionId: 'same' })] });
    const body = write(raw);
    const store = new WorkspaceStore(ws(), log);
    store.load({ hold: true });
    store.setUi({ early: true });
    expect(store.save()).toBe(false);
    expect(fs.readFileSync(ws(), 'utf8')).toBe(body);
    await runUpgrade({ store, dataDir: dir, log });
    expect(read()).toMatchObject({ version: 6, ui: { early: true } });
  });

  it('what the load wanted to save in a file that needs no upgrade is saved', async () => {
    write({ ...file({ sessions: [card('a', '/w', { nativeSessionId: 'same' }), card('b', '/w', { nativeSessionId: 'same' })] }), version: 6 });
    const store = new WorkspaceStore(ws(), log);
    store.load({ hold: true });
    await runUpgrade({ store, dataDir: dir, log });
    await vi.waitFor(() => expect(read().sessions.filter((s) => s.nativeSessionId === 'same')).toHaveLength(1), { timeout: 3000 });
    expect(backups()).toEqual([]);
  });
});

// issue 2356: the file is of 0.9.0, and beside it is the copy that version made
describe('from 0.9.0, with the copy it made', () => {
  const invented = (version: string): Buffer => fs.readFileSync(path.join(__dirname, 'fixtures', `from-${version}.json`));
  const NAME = 'backup-before-0.9.0-2026-11-01-085000';
  const copy = (): string => path.join(dir, NAME, 'workspace.json');
  /** `named`: the folder the file says the copy is in */
  function leftBy090(named = path.join(dir, NAME)): string {
    fs.mkdirSync(path.join(dir, NAME));
    fs.writeFileSync(copy(), invented('0.8.167'));
    fs.writeFileSync(path.join(dir, NAME, HOW_TO_GO_BACK), 'the page of 0.9.0');
    const now = JSON.parse(invented('0.9.0').toString('utf8')) as WorkspaceState;
    now.upgrade!.backup = named;
    return write(now as never);
  }
  const pms = (): unknown => read().projects.map((p) => p.pms?.map((id) => (id.length > 30 ? 'made' : id)));
  const GIVEN_BACK = [['labels', 'build', 'design'], ['made', 'blog-pm'], ['api-pm']];

  it('makes a backup of its own first, that goes back to 0.9.0, and touches the old copy nowhere', async () => {
    const body = leftBy090();
    const { summary } = await start();
    expect(pms()).toEqual(GIVEN_BACK);
    expect(read().version).toBe(6);
    expect(backups()).toHaveLength(1);
    expect(summary).toMatchObject({ from: '0.9.0', backup: path.join(dir, backups()[0]), counts: { pmsBack: 3, jobsBack: 2, jobsLeft: 1 } });
    expect(fs.readFileSync(path.join(dir, backups()[0], 'workspace.json'), 'utf8')).toBe(body);
    expect(fs.readFileSync(path.join(dir, backups()[0], HOW_TO_GO_BACK), 'utf8')).toContain('Install the version you had before (0.9.0).');
    expect(fs.readdirSync(path.join(dir, NAME)).sort()).toEqual([HOW_TO_GO_BACK, 'workspace.json'].sort());
    expect(fs.readFileSync(copy()).equals(invented('0.8.167'))).toBe(true);
  });

  it('a second start changes nothing', async () => {
    leftBy090();
    await start();
    const once = fs.readFileSync(ws(), 'utf8');
    expect((await start()).summary).toBeUndefined();
    expect(fs.readFileSync(ws(), 'utf8')).toBe(once);
    expect(backups()).toHaveLength(1);
  });

  it('stopped at each write: the next start ends the same', async () => {
    leftBy090();
    const count = killAt(Infinity);
    await start();
    const writes = count.calls();
    vi.restoreAllMocks();
    const whole = read();
    expect(writes).toBeGreaterThan(8);
    for (let n = 1; n <= writes; n++) {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir);
      const body = leftBy090();
      killAt(n);
      await start();
      vi.restoreAllMocks();
      const held = fs.readFileSync(ws(), 'utf8');
      if (held !== body) expect(JSON.parse(held), `killed at ${n}`).toEqual(whole);
      expect((await start()).store.whyReadOnly(), `killed at ${n}`).toBeUndefined();
      expect(read(), `killed at ${n}`).toEqual(whole);
      expect(backups(), `killed at ${n}`).toHaveLength(1);
      expect(fs.readFileSync(path.join(dir, backups()[0], 'workspace.json'), 'utf8')).toBe(body);
    }
  });

  it.each([['20 ms', 20], ['5 s', 5_000]])('a scanner that holds each new file for %s is waited for', async (_, holds) => {
    leftBy090();
    const s = scanner(holds, true);
    await start({ wait: s.wait });
    s.gone();
    expect(pms()).toEqual(GIVEN_BACK);
  });

  /** the old copy, open in another program for so long */
  function heldCopy(ms: number): { wait: (ms: number) => Promise<void> } {
    let now = 0;
    const real = fs.readFileSync;
    vi.spyOn(fs, 'readFileSync').mockImplementation(((p: string, o: never) => {
      if (now < ms && path.resolve(String(p)) === copy()) throw Object.assign(new Error('EBUSY: open in another program'), { code: 'EBUSY' });
      return real(p, o);
    }) as never);
    return { wait: (n) => Promise.resolve(void (now += n)) };
  }

  it('the copy is open in another program: it is waited for', async () => {
    leftBy090();
    await start(heldCopy(5_000));
    expect(pms()).toEqual(GIVEN_BACK);
  });

  it('...and stays open: that is not "no copy". Nothing changes, and the next start gives everything back', async () => {
    const body = leftBy090();
    const { store } = await start(heldCopy(Infinity));
    expect(store.whyReadOnly()).toMatchObject({ why: 'not-upgraded', step: 'change' });
    expect(fs.readFileSync(ws(), 'utf8')).toBe(body);
    vi.restoreAllMocks();
    await start();
    expect(pms()).toEqual(GIVEN_BACK);
    expect(backups()).toHaveLength(1);
  });

  it.each([
    ['of this system', () => path.join(os.tmpdir(), 'not-here-any-more', NAME)],
    ['of another one', () => `Z:\\old\\switchboard\\${NAME}`],
  ])('the data folder was moved, and the file names a folder %s: the copy is found beside the file', async (_, named) => {
    leftBy090(named());
    await start();
    expect(pms()).toEqual(GIVEN_BACK);
  });

  it.each([
    ['is gone', () => fs.rmSync(path.join(dir, NAME), { recursive: true })],
    ['is zeros', () => fs.writeFileSync(copy(), Buffer.alloc(500))],
    ['is cut in half', () => fs.writeFileSync(copy(), invented('0.8.167').subarray(0, 900))],
  ])('the copy %s: the app upgrades, moves nothing, and says it', async (_, spoil) => {
    leftBy090();
    spoil();
    const { store, summary } = await start();
    expect(store.whyReadOnly()).toBeUndefined();
    expect(read().version).toBe(6);
    expect(read().projects[0].pms).toEqual(['labels']);
    expect(summary?.counts).toEqual({ pmsNoCopy: 3 });
  });

  it.each([
    ['holds nothing', () => ({})],
    ['has a version and nothing else', () => ({ version: 4 })],
    ['has sessions nobody can read', (old: Record<string, unknown>) => ({ ...old, sessions: 'x' })],
    ['has jobs nobody can read', (old: Record<string, unknown>) => ({ ...old, pmRecords: [{ odd: 1 }] })],
    [
      'has one job less than 0.9.0 moved',
      (old: Record<string, unknown>) => ({ ...old, pmRecords: (old.pmRecords as { cardId: string }[]).map((r) => (r.cardId === 'build' ? { ...r, job: undefined } : r)) }),
    ],
    ['has fewer PMs than 0.9.0 stepped back', (old: Record<string, unknown>) => ({ ...old, sessions: (old.sessions as { id: string }[]).filter((s) => s.id !== 'build') })],
  ])('the copy can be read and %s: it is not believed, and the one beside it is asked', async (_, spoil) => {
    const hollow = JSON.stringify(spoil(JSON.parse(invented('0.8.167').toString('utf8')) as Record<string, unknown>));
    leftBy090();
    fs.writeFileSync(copy(), hollow);
    const { summary } = await start();
    expect(read().projects[0].pms).toEqual(['labels']);
    expect(currentJobs(read().pmRecords.find((r) => r.cardId === 'labels')).map((j) => j.id)).toEqual(['j-build', 'j-design']);
    expect(summary?.counts).toEqual({ pmsNoCopy: 3 });

    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir);
    leftBy090();
    fs.writeFileSync(copy(), hollow);
    fs.writeFileSync(`${copy()}.bak`, invented('0.8.167'));
    await start();
    expect(pms()).toEqual(GIVEN_BACK);
  });

  it('...and then another copy of that same start, but not one of another day', async () => {
    leftBy090();
    fs.writeFileSync(copy(), '{}');
    const beside = (name: string): void => {
      fs.mkdirSync(path.join(dir, name));
      fs.writeFileSync(path.join(dir, name, 'workspace.json'), invented('0.8.167'));
    };
    beside('backup-before-0.9.0-2026-10-01-080000');
    const { summary } = await start();
    expect(summary?.counts).toEqual({ pmsNoCopy: 3 });

    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir);
    leftBy090();
    fs.writeFileSync(copy(), '{}');
    beside('backup-before-0.9.0-2026-11-01-085001');
    await start();
    expect(pms()).toEqual(GIVEN_BACK);
  });

  it('there are two copies, because somebody went back and updated again: the one the file names counts', async () => {
    leftBy090();
    const other = path.join(dir, 'backup-before-0.9.0-2026-10-01-080000');
    fs.mkdirSync(other);
    fs.writeFileSync(path.join(other, 'workspace.json'), JSON.stringify(file({ sessions: [card('mine', '/work/shop', { pm: true })] })));
    await start();
    expect(pms()).toEqual(GIVEN_BACK);
    expect(read().sessions.find((s) => s.id === 'mine')?.pm).toBeUndefined();
  });
});

describe('what comes out, on the disk', () => {
  it('no session, job, report or word is lost or twice', async () => {
    write(everything());
    const { summary } = await start();
    const s = read();
    expect(s.sessions.map((x) => x.id).slice(0, 7)).toEqual(['first', 'second', 'w1', 'w2', 'boss', 'child', 'still']);
    expect(s.sessions).toHaveLength(9); // and a PM for each of the two projects that had none
    expect(s.pmRecords.flatMap((r) => currentJobs(r).map((j) => j.id))).toEqual(['one', 'two']);
    const text = JSON.stringify(s);
    for (const words of ['All in.', 'Child report.', 'News.', 'typed']) expect(text.split(words)).toHaveLength(2);
    expect(summary?.counts).toEqual({
      pms: 2, pmsNew: 2, jobsOpen: 2, jobsPast: 1,
      unlinked: 2, unreported: 1, reports: 1, groups: 1, products: 1, pinned: 1, unread: 1,
    });
    expect(fs.readFileSync(path.join(dir, 'operator', 'products.md'), 'utf8')).toBe(
      '# Products\n\nWhich projects make up one product: the name of the product, and its projects under it. You can change this file.\n\n' +
        '## Storefront\n\n- Shop (/work/shop)\n- Api (/work/api)\n'
    );
  });

  it('a `products.md` that is there is somebody\'s, and stays', async () => {
    write(everything());
    fs.mkdirSync(path.join(dir, 'operator'));
    fs.writeFileSync(path.join(dir, 'operator', 'products.md'), 'mine');
    const { summary } = await start();
    expect(fs.readFileSync(path.join(dir, 'operator', 'products.md'), 'utf8')).toBe('mine');
    expect(summary?.products).toBe(path.join(dir, 'operator', 'products-2.md'));
    expect(fs.readFileSync(summary!.products!, 'utf8')).toContain('## Storefront');
  });

  it('a new user has no backup, no summary and no upgrade', async () => {
    const { store, summary } = await start();
    expect(summary).toBeUndefined();
    expect(store.upgradeSummary()).toBeUndefined();
    expect(store.save()).toBe(true);
    expect(read().version).toBe(6);
    expect(backups()).toEqual([]);
  });

  it('a file from a newer version is not touched', async () => {
    const body = write({ ...everything(), version: 7 });
    const { store } = await start();
    expect(store.whyReadOnly()).toEqual({ why: 'newer' });
    expect(fs.readFileSync(ws(), 'utf8')).toBe(body);
    expect(backups()).toEqual([]);
  });

  it('the summary is there until it is read, and can be read again', async () => {
    write(everything());
    const { store, summary } = await start();
    expect(store.upgradeSummary()).toEqual(summary);
    store.upgradeRead();
    store.save();
    expect((await start()).store.upgradeSummary()).toEqual({ ...summary, read: true });
  });

  it('what the first order was made from goes once that order is there, and only then', async () => {
    write(everything());
    const { store } = await start();
    expect((await start()).store.orderFrom()).toMatchObject({ groupOf: { boss: 'g' }, pms: ['first', 'second'], starters: { child: 'boss' } });
    store.setUi({ ...(store.getUi() as object), plainOrder: ['boss'] });
    store.save();
    const after = (await start()).store;
    expect(after.orderFrom()).toBeUndefined();
    expect(after.getUi()).toMatchObject({ plainOrder: ['boss'] });
    expect(after.getUi()).not.toHaveProperty('railOrder');
  });
});

describe('the repository of a folder, without git', () => {
  const git = (cwd: string, ...args: string[]): void =>
    void execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'protocol.file.allow=always', ...args], { cwd, stdio: 'pipe' });

  const at_ = (folder: string): string => path.join(dir, folder);
  const real = (folder: string): string => pathKey(fs.realpathSync.native(at_(folder)));
  const emptyRepo = (name: string): string => {
    fs.mkdirSync(at_(`${name}/deep/er`), { recursive: true });
    git(at_(name), 'init', '-q', '--template=');
    return at_(name);
  };
  const repoWithOne = (): string => {
    git(emptyRepo('main'), 'commit', '-q', '--allow-empty', '-m', 'one');
    return at_('main');
  };
  /** what it says of a folder, checked against git's word for the repository; answers the folder one works in */
  async function workedIn(folder: string): Promise<string> {
    const mine = await repoAt(at_(folder));
    if (mine.kind !== 'repo') throw new Error(`${folder}: ${mine.kind}`);
    expect(pathKey(mine.commonDir), folder).toBe(pathKey((await new GitService().commonDir(at_(folder)))!));
    return pathKey(mine.primaryPath);
  }

  it('is what git says it is: the main folder, one inside it, and a worktree', async () => {
    const main = repoWithOne();
    git(main, 'worktree', 'add', '-q', at_('linked'));
    const [first] = (await new GitService().worktreeList(at_('linked')))!;
    for (const folder of ['main', 'main/deep/er', 'linked']) expect(await workedIn(folder), folder).toBe(pathKey(first.path));
  });

  it('...and a folder reached through a link: the same repository, not a second one', async () => {
    fs.symlinkSync(emptyRepo('main'), at_('link'), 'junction');
    for (const folder of ['link', 'link/deep/er']) expect(await workedIn(folder), folder).toBe(real('main'));
  });

  // neither has a main folder that git could name: it is the one the session is in
  it('...and a worktree of a bare one', async () => {
    repoWithOne();
    git(dir, 'clone', '-q', '--bare', at_('main'), 'bare.git');
    git(at_('bare.git'), 'worktree', 'add', '-q', at_('of-bare'), '-b', 'x');
    expect(await workedIn('of-bare')).toBe(real('of-bare'));
  });

  it('...and a submodule', async () => {
    git(emptyRepo('top'), 'submodule', 'add', '-q', repoWithOne(), 'sub');
    expect(await workedIn('top/sub')).toBe(real('top/sub'));
  });

  it('a folder in none, one that is gone, and one that is too slow', async () => {
    expect(await repoAt(dir)).toEqual({ kind: 'none' });
    expect(await repoAt(path.join(dir, 'gone'))).toEqual({ kind: 'unknown' });
    vi.spyOn(fs.promises, 'stat').mockReturnValue(new Promise(() => undefined));
    expect(await repoAt(dir, 20)).toEqual({ kind: 'unknown' });
    vi.restoreAllMocks();
    // it names a repository that is not there: a drive that is not plugged in
    fs.writeFileSync(path.join(dir, '.git'), 'gitdir: /not/there/.git/worktrees/x');
    expect(await repoAt(dir)).toEqual({ kind: 'unknown' });
  });
});
