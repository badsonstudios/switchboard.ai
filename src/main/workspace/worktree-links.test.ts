// Unlink before delete (#916, #1506): deleting a worktree folder that holds a
// linked `node_modules` must remove the LINK and leave the real folder it
// points at untouched. This is the guarantee, tested on the real file system
// (a junction on Windows, a directory symlink elsewhere).
import { describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  deleteRest,
  findLinks,
  isLink,
  linkDir,
  missingWithLinks,
  notRemovedWords,
  removeEmptyFolder,
  removeWorktreeFolder,
  StillDeleting,
} from './worktree-links';
import { tempDir } from '../../test-temp-dirs';
import { setReparseTags, TAG, volumePath, wslLinks } from '../../test-reparse';

/** Take the links a test left out again, as links. */
const dropLinks = (dir: string, rels: string[]): void => rels.forEach((r) => fs.unlinkSync(path.join(dir, r)));

/** a "primary checkout" with a real node_modules, and an empty worktree folder */
function setup(): { primary: string; real: string; worktree: string } {
  const primary = tempDir('sb-links-primary-');
  const real = path.join(primary, 'node_modules');
  fs.mkdirSync(path.join(real, 'left-pad'), { recursive: true });
  fs.writeFileSync(path.join(real, 'left-pad', 'index.js'), 'module.exports = 1;\n');
  const worktree = tempDir('sb-links-wt-');
  fs.writeFileSync(path.join(worktree, 'README.md'), '# wt\n');
  return { primary, real, worktree };
}

describe('linkDir', () => {
  it('makes a link the worktree reads through', async () => {
    const { real, worktree } = setup();
    const link = path.join(worktree, 'node_modules');
    await linkDir(real, link);
    expect(await isLink(link)).toBe(true);
    expect(fs.readFileSync(path.join(link, 'left-pad', 'index.js'), 'utf8')).toContain('module.exports');
    dropLinks(worktree, ['node_modules']);
  });
});

describe('removeEmptyFolder (issue 2147)', () => {
  it('never takes a folder with something in it', async () => {
    const { worktree } = setup();
    expect(await removeEmptyFolder(worktree, 1)).toBe(false);
    expect(fs.readFileSync(path.join(worktree, 'README.md'), 'utf8')).toBe('# wt\n');
  });

  it('waits for whoever still has it open, and gives up in the end', async () => {
    const dir = tempDir('sb-links-empty-');
    const held = Object.assign(new Error('held'), { code: 'EBUSY' });
    const rmdir = vi.spyOn(fs.promises, 'rmdir').mockRejectedValue(held);
    expect(await removeEmptyFolder(dir, 0)).toBe(false);
    rmdir.mockRestore();
    const twice = vi.spyOn(fs.promises, 'rmdir').mockRejectedValueOnce(held).mockRejectedValueOnce(held);
    expect(await removeEmptyFolder(dir, 0)).toBe(true);
    twice.mockRestore();
    expect(fs.existsSync(dir)).toBe(false);
    expect(await removeEmptyFolder(dir, 0)).toBe(true);
  });
});

describe('removeWorktreeFolder', () => {
  it('unlinks a shared folder BEFORE deleting, so the real folder survives', async () => {
    const { real, worktree } = setup();
    await linkDir(real, path.join(worktree, 'node_modules'));
    const order: string[] = [];
    const why = await removeWorktreeFolder(worktree, async (dir) => {
      // the deleter must never see a link: it would walk into the real folder
      order.push((await findLinks(dir)).length === 0 ? 'delete-after-unlink' : 'delete-with-link');
      await fs.promises.rm(dir, { recursive: true, force: true });
    });
    expect(why).toEqual({ removed: true });
    expect(order).toEqual(['delete-after-unlink']);
    expect(fs.existsSync(worktree)).toBe(false);
    // the point of the whole thing
    expect(fs.readFileSync(path.join(real, 'left-pad', 'index.js'), 'utf8')).toContain('module.exports');
  });

  it('also unlinks a link the settings no longer name (the safety net)', async () => {
    const { real, worktree } = setup();
    await linkDir(real, path.join(worktree, 'packages', 'app', 'node_modules'));
    expect(await findLinks(worktree)).toEqual(['packages/app/node_modules']);
    const why = await removeWorktreeFolder(worktree, async (dir) => {
      await fs.promises.rm(dir, { recursive: true, force: true });
    });
    expect(why).toEqual({ removed: true });
    expect(fs.existsSync(path.join(real, 'left-pad', 'index.js'))).toBe(true);
  });

  it('leaves a real folder at a shared path alone (it is the worktree’s own)', async () => {
    const { worktree } = setup();
    fs.mkdirSync(path.join(worktree, 'node_modules', 'x'), { recursive: true });
    const seen: boolean[] = [];
    await removeWorktreeFolder(worktree, async (dir) => {
      seen.push(fs.existsSync(path.join(dir, 'node_modules', 'x')));
    });
    expect(seen).toEqual([true]);
  });

  it('deletes nothing when a link cannot be taken out', async () => {
    const { real, worktree } = setup();
    await linkDir(real, path.join(worktree, 'node_modules'));
    const rename = vi.spyOn(fs.promises, 'rename').mockRejectedValue(Object.assign(new Error('held'), { code: 'EPERM' }));
    let deleted = false;
    try {
      const r = await removeWorktreeFolder(worktree, async () => {
        deleted = true;
      });
      expect(r).toEqual({ removed: false, why: 'link-left', reason: 'a linked folder could not be unlinked (node_modules): held' });
      expect(deleted).toBe(false);
    } finally {
      rename.mockRestore();
    }
    expect(await isLink(path.join(worktree, 'node_modules'))).toBe(true);
    expect(fs.existsSync(path.join(real, 'left-pad', 'index.js'))).toBe(true);
    expect(beside(worktree)).toEqual([]);
    dropLinks(worktree, ['node_modules']);
  });

  // ── issue 2166: a folder that stays keeps its links ──

  /** What is left in the worktree's own set-aside folders. */
  const beside = (worktree: string): string[] =>
    fs.readdirSync(path.dirname(worktree)).filter((n) => n.startsWith(`${path.basename(worktree)}.links-`));

  it('a link that cannot be taken out half way: the ones already out go back', async () => {
    const { real, worktree } = setup();
    for (const rel of ['a', 'b', 'c']) await linkDir(real, path.join(worktree, rel));
    const ids = ['a', 'b', 'c'].map((r) => fs.lstatSync(path.join(worktree, r), { bigint: true }).ino);
    const move = fs.promises.rename.bind(fs.promises);
    const rename = vi.spyOn(fs.promises, 'rename').mockImplementation(async (from, to) => {
      if (String(from) === path.join(worktree, 'b')) throw Object.assign(new Error('held'), { code: 'EBUSY' });
      return move(from, to);
    });
    let deleted = false;
    try {
      const r = await removeWorktreeFolder(worktree, async () => {
        deleted = true;
      });
      expect(r).toEqual({ removed: false, why: 'link-left', reason: 'a linked folder could not be unlinked (b): held' });
    } finally {
      rename.mockRestore();
    }
    expect(deleted).toBe(false);
    expect(['a', 'b', 'c'].map((r) => fs.lstatSync(path.join(worktree, r), { bigint: true }).ino)).toEqual(ids);
    expect(beside(worktree)).toEqual([]);
    dropLinks(worktree, ['a', 'b', 'c']);
  });

  it('waits out a scanner that holds a link for a moment', async () => {
    const { real, worktree } = setup();
    await linkDir(real, path.join(worktree, 'node_modules'));
    const rename = vi.spyOn(fs.promises, 'rename').mockRejectedValueOnce(Object.assign(new Error('held'), { code: 'EBUSY' }));
    const r = await removeWorktreeFolder(worktree, async (dir) => {
      await fs.promises.rm(dir, { recursive: true, force: true });
    });
    rename.mockRestore();
    expect(r).toEqual({ removed: true });
  });

  it('puts a link back also when the deleter had already taken the folder it was in', async () => {
    const { real, worktree } = setup();
    await linkDir(real, path.join(worktree, 'packages', 'app', 'node_modules'));
    const r = await removeWorktreeFolder(worktree, async (dir) => {
      fs.rmSync(path.join(dir, 'packages'), { recursive: true });
      throw new Error('Permission denied');
    });
    expect(r).toEqual({ removed: false, why: 'delete-failed', reason: 'Permission denied' });
    expect(fs.existsSync(path.join(worktree, 'packages', 'app', 'node_modules', 'left-pad', 'index.js'))).toBe(true);
    expect(beside(worktree)).toEqual([]);
    dropLinks(worktree, ['packages/app/node_modules']);
  });

  it('does not make the folder again to put links in, when the deleter failed but it is gone', async () => {
    const { real, worktree } = setup();
    await linkDir(real, path.join(worktree, 'node_modules'));
    const r = await removeWorktreeFolder(worktree, async (dir) => {
      fs.rmSync(dir, { recursive: true });
      throw new Error('could not delete its record');
    });
    expect(r).toEqual({ removed: false, why: 'delete-failed', reason: 'could not delete its record' });
    expect(fs.existsSync(worktree)).toBe(false);
    expect(beside(worktree)).toEqual([]);
    expect(fs.existsSync(path.join(real, 'left-pad', 'index.js'))).toBe(true);
  });

  it('leaves a link alone that is behind another link', async () => {
    const { primary, real, worktree } = setup();
    // the main folder's own link, and a worktree whose `packages` IS the main folder's
    await linkDir(real, path.join(primary, 'packages', 'mods'));
    await linkDir(path.join(primary, 'packages'), path.join(worktree, 'packages'));
    const r = await removeWorktreeFolder(worktree, async (dir) => {
      await fs.promises.rm(dir, { recursive: true, force: true });
    });
    expect(r).toEqual({ removed: true });
    expect(await isLink(path.join(primary, 'packages', 'mods'))).toBe(true);
    expect(fs.existsSync(path.join(real, 'left-pad', 'index.js'))).toBe(true);
    dropLinks(primary, ['packages/mods']);
  });

  it('says why when no folder can be made beside the worktree, and touches nothing', async () => {
    const { real, worktree } = setup();
    await linkDir(real, path.join(worktree, 'node_modules'));
    const made = vi.spyOn(fs.promises, 'mkdtemp').mockRejectedValue(new Error('EACCES: permission denied'));
    let deleted = false;
    const r = await removeWorktreeFolder(worktree, async () => {
      deleted = true;
    });
    made.mockRestore();
    expect(r).toEqual({
      removed: false,
      why: 'link-left',
      reason: 'a linked folder could not be unlinked (node_modules): EACCES: permission denied',
    });
    expect(deleted).toBe(false);
    expect(await isLink(path.join(worktree, 'node_modules'))).toBe(true);
    dropLinks(worktree, ['node_modules']);
  });

  it('takes a link whose name is as long as a name can be, in a worktree whose name is too', async () => {
    const { real } = setup();
    const worktree = path.join(tempDir('sb-links-long-'), 'w'.repeat(250));
    fs.mkdirSync(worktree);
    const long = 'l'.repeat(255);
    await linkDir(real, path.join(worktree, long));
    const r = await removeWorktreeFolder(worktree, async (dir) => {
      await fs.promises.rm(dir, { recursive: true, force: true });
    });
    expect(r).toEqual({ removed: true });
    expect(fs.readdirSync(path.dirname(worktree))).toEqual([]);
    expect(fs.existsSync(path.join(real, 'left-pad', 'index.js'))).toBe(true);
  });

  it('deletes nothing while a folder in it cannot be read: a link could be in there', async () => {
    const { worktree } = setup();
    const shut = path.join(worktree, 'a', 'shut');
    fs.mkdirSync(shut, { recursive: true });
    const read = fs.promises.readdir.bind(fs.promises) as (...x: unknown[]) => Promise<never>;
    const spy = vi.spyOn(fs.promises, 'readdir').mockImplementation(((p: string, o: unknown) =>
      p === shut ? Promise.reject(Object.assign(new Error('EACCES: no'), { code: 'EACCES' })) : read(p, o)) as never);
    let deleted = false;
    const r = await removeWorktreeFolder(worktree, async () => {
      deleted = true;
    });
    spy.mockRestore();
    expect(deleted).toBe(false);
    expect(r).toEqual({ removed: false, why: 'link-left', reason: 'could not look for links in a/shut: EACCES: no' });
  });

  it('waits out a scanner that holds a folder for a moment while it looks', async () => {
    const { real, worktree } = setup();
    await linkDir(real, path.join(worktree, 'a', 'mods'));
    const held = Object.assign(new Error('held'), { code: 'EPERM' });
    const list = vi.spyOn(fs.promises, 'readdir').mockRejectedValueOnce(held).mockRejectedValueOnce(held);
    const r = await removeWorktreeFolder(worktree, async (dir) => {
      await fs.promises.rm(dir, { recursive: true, force: true });
    });
    list.mockRestore();
    expect(r).toEqual({ removed: true });
    expect(fs.existsSync(path.join(real, 'left-pad', 'index.js'))).toBe(true);
  });

  it('takes out a link inside the .git of a repository that sits in the worktree', async () => {
    const { real, worktree } = setup();
    await linkDir(real, path.join(worktree, 'nested', '.git', 'mods'));
    let seen: boolean | undefined;
    const r = await removeWorktreeFolder(worktree, async (dir) => {
      seen = fs.existsSync(path.join(dir, 'nested', '.git', 'mods'));
      await fs.promises.rm(dir, { recursive: true, force: true });
    });
    expect(seen).toBe(false);
    expect(r).toEqual({ removed: true });
    expect(fs.existsSync(path.join(real, 'left-pad', 'index.js'))).toBe(true);
  });

  it('says so when the folder is gone but the set-aside links could not be deleted', async () => {
    const { real, worktree } = setup();
    await linkDir(real, path.join(worktree, 'node_modules'));
    const held = Object.assign(new Error('held'), { code: 'ENOTSUP' });
    let unlink: { mockRestore: () => void } | undefined;
    let rmdir: { mockRestore: () => void } | undefined;
    const r = await removeWorktreeFolder(worktree, async (dir) => {
      fs.rmSync(dir, { recursive: true });
      unlink = vi.spyOn(fs.promises, 'unlink').mockRejectedValue(held);
      rmdir = vi.spyOn(fs.promises, 'rmdir').mockRejectedValue(held);
      throw new Error('could not delete its record');
    });
    unlink?.mockRestore();
    rmdir?.mockRestore();
    const [left] = beside(worktree);
    const leftover = path.join(path.dirname(worktree), left);
    expect(r).toEqual({ removed: false, why: 'delete-failed', reason: 'could not delete its record', leftover });
    expect(r.removed ? '' : notRemovedWords(r)).toContain(leftover);
    dropLinks(leftover, ['1']);
    fs.rmdirSync(leftover);
  });

  it('says which links are not back and where they are, before the reason', () => {
    const no = { removed: false, why: 'delete-failed', reason: 'git said no' } as const;
    expect(notRemovedWords(no)).toBe('git said no');
    const links = ['a', 'b', 'c', 'd', 'e'].map((rel, i) => ({ rel, as: String(i + 1) }));
    expect(notRemovedWords({ ...no, out: { links, folder: '/wts/x.links-1' } })).toBe(
      'Not back in place: a (now 1), b (now 2), c (now 3) and 2 more. They are in /wts/x.links-1. (git said no)'
    );
  });
});

describe('deleteRest (issue 2184)', () => {
  const any = (): Promise<boolean> => Promise.resolve(true);

  // the same names in the target, as in a copy of the folder
  it.each(process.platform === 'win32' ? ['plain', 'volume'] : ['plain'])(
    'deletes no more once the folder it is in became a link (%s)',
    async (kind) => {
      const { worktree } = setup();
      const deep = path.join(worktree, 'a', 'b');
      const target = tempDir('sb-links-same-');
      for (const at of [deep, path.join(target, 'b')]) {
        fs.mkdirSync(at, { recursive: true });
        for (let i = 0; i < 40; i++) fs.writeFileSync(path.join(at, `${100 + i}.txt`), 'x');
      }
      // the folder ABOVE the one that is being emptied
      const a = path.join(worktree, 'a');
      const unlink = fs.promises.unlink.bind(fs.promises);
      let n = 0;
      const spy = vi.spyOn(fs.promises, 'unlink').mockImplementation(async (p) => {
        await unlink(p);
        if (String(p).startsWith(deep) && ++n === 3) {
          fs.renameSync(a, `${worktree}-moved`);
          fs.symlinkSync(kind === 'volume' ? volumePath(target) : target, a, 'junction');
        }
      });
      try {
        await expect(deleteRest(worktree, any)).rejects.toThrow('a/b leads somewhere else by now');
      } finally {
        spy.mockRestore();
      }
      expect(fs.readdirSync(path.join(target, 'b'))).toHaveLength(40);
      expect(fs.readdirSync(path.join(`${worktree}-moved`, 'b'))).toHaveLength(37);
      if (kind === 'volume') fs.rmdirSync(a);
      else dropLinks(worktree, ['a']);
      fs.rmSync(`${worktree}-moved`, { recursive: true });
    }
  );

  it('deletes a folder and all in it, and nothing else', async () => {
    const { worktree } = setup();
    fs.mkdirSync(path.join(worktree, 'a', 'b', 'c'), { recursive: true });
    for (let i = 0; i < 40; i++) fs.writeFileSync(path.join(worktree, 'a', 'b', `${i}.txt`), 'x');
    fs.writeFileSync(path.join(worktree, 'a', 'read-only.txt'), 'x');
    fs.chmodSync(path.join(worktree, 'a', 'read-only.txt'), 0o444);
    await deleteRest(worktree, any);
    expect(fs.existsSync(worktree)).toBe(false);
  });

  it('stops at a link, and at a worktree folder that is one, with the target whole', async () => {
    const { real, worktree } = setup();
    await linkDir(real, path.join(worktree, 'a', 'mods'));
    await expect(deleteRest(worktree, any)).rejects.toThrow('a/mods is a link now');
    expect(await isLink(path.join(worktree, 'a', 'mods'))).toBe(true);
    await expect(deleteRest(path.join(worktree, 'a', 'mods'), any)).rejects.toThrow('not a folder of its own');
    expect(fs.existsSync(path.join(real, 'left-pad', 'index.js'))).toBe(true);
    dropLinks(worktree, ['a/mods']);
  });

  // the listing is as old as everything deleted since: the disk is asked again
  it.each(process.platform === 'win32' ? ['plain', 'volume'] : ['plain'])(
    'does not go into a folder that became a link after it was listed (%s)',
    async (kind) => {
      const { real, worktree } = setup();
      const b = path.join(worktree, 'b');
      fs.mkdirSync(b);
      const unlink = fs.promises.unlink.bind(fs.promises);
      const spy = vi.spyOn(fs.promises, 'unlink').mockImplementation(async (p) => {
        if (String(p).endsWith('README.md')) {
          fs.rmdirSync(b);
          fs.symlinkSync(kind === 'volume' ? volumePath(real) : real, b, 'junction');
        }
        return unlink(p);
      });
      try {
        await expect(deleteRest(worktree, any)).rejects.toThrow('b is not a folder any more');
      } finally {
        spy.mockRestore();
      }
      expect(fs.existsSync(path.join(real, 'left-pad', 'index.js'))).toBe(true);
      if (process.platform === 'win32') fs.rmdirSync(b);
      else fs.unlinkSync(b);
    }
  );

  it('has nothing running any more when it gives up', async () => {
    const { worktree } = setup();
    for (let i = 10; i < 26; i++) fs.writeFileSync(path.join(worktree, `${i}.txt`), 'x');
    let running = 0;
    const spy = vi.spyOn(fs.promises, 'unlink').mockImplementation(async (p) => {
      if (String(p).endsWith('10.txt')) throw Object.assign(new Error('no'), { code: 'ENOTSUP' });
      running++;
      await new Promise((r) => setTimeout(r, 50));
      running--;
    });
    await expect(deleteRest(worktree, any)).rejects.toThrow('10.txt could not be deleted: no');
    expect(running).toBe(0);
    spy.mockRestore();
  });
});

describe('missingWithLinks (issue 2181)', () => {
  // `printf real | git hash-object --stdin`
  const REAL = 'ac558a3e1bf44424bf2af97380ee201860ba8a58';

  it('names a committed link only when the one taken out points where the commit says', async (ctx) => {
    const { worktree } = setup();
    try {
      fs.symlinkSync('real', path.join(worktree, '1'), 'dir');
      fs.symlinkSync('else', path.join(worktree, '2'), 'dir');
    } catch {
      return ctx.skip('this user may not make symlinks');
    }
    const taken = ['1', '2'].map((n) => ({ rel: `deep/l${n}`, at: path.join(worktree, n) }));
    const missing = [
      { path: 'deep/l1', mode: '120000', oid: REAL },
      { path: 'deep/l2', mode: '120000', oid: REAL },
      // the user's own deletion, and a file they put a link in the place of
      { path: 'gone.txt', mode: '100644', oid: REAL },
      { path: 'deep/l1', mode: '100644', oid: REAL },
    ];
    expect(await missingWithLinks(missing, taken)).toEqual(['deep/l1']);
    dropLinks(worktree, ['1', '2']);
  });

  it('names what is behind a junction on Windows alone, by whole folder names', async () => {
    const taken = [{ rel: 'data', at: '/nowhere' }];
    const missing = ['data/a/b.txt', 'database/c.txt', 'x/data/d.txt'].map((p) => ({ path: p, mode: '100644', oid: REAL }));
    expect(await missingWithLinks(missing, taken)).toEqual(process.platform === 'win32' ? ['data/a/b.txt'] : []);
  });
});

it('tells the deleter which links are out, and puts none back while it may still be deleting (issue 2184)', async () => {
  const { real, worktree } = setup();
  await linkDir(real, path.join(worktree, 'node_modules'));
  let told: readonly { rel: string; at: string }[] = [];
  const r = await removeWorktreeFolder(worktree, (_dir, out) => {
    told = out;
    return Promise.reject(new StillDeleting('no idea'));
  });
  expect(told.map((l) => l.rel)).toEqual(['node_modules']);
  expect(await isLink(told[0].at)).toBe(true);
  expect(r).toEqual({
    removed: false,
    why: 'delete-failed',
    reason: 'no idea',
    out: { links: [{ rel: 'node_modules', as: '1' }], folder: path.dirname(told[0].at) },
  });
  expect(fs.existsSync(path.join(worktree, 'node_modules'))).toBe(false);
  fs.unlinkSync(told[0].at);
  fs.rmdirSync(path.dirname(told[0].at));
});

// ── what Windows marks as a link and `lstat` does not know (issue 2166) ──
// THE RULE: nothing recursive goes through something that leads elsewhere, and
// no ordinary worktree is refused for ever.
describe.skipIf(process.platform !== 'win32')('reparse points', () => {
  /** What the deleter found, as git would walk it; it deletes the folder for real. */
  async function removal(worktree: string): Promise<{ r: unknown; seen: string[] }> {
    let seen: string[] = [];
    const r = await removeWorktreeFolder(worktree, async (dir) => {
      seen = fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).map((p) => p.replace(/\\/g, '/')).sort();
      await fs.promises.rm(dir, { recursive: true, force: true });
    });
    return { r, seen };
  }
  const beside = (worktree: string): string[] =>
    fs.readdirSync(path.dirname(worktree)).filter((n) => n.startsWith(`${path.basename(worktree)}.links-`));
  const whole = (real: string): void => expect(fs.existsSync(path.join(real, 'left-pad', 'index.js'))).toBe(true);

  it('links lstat cannot open (WSL’s, a socket, an unknown tag) go, and do not stop the removal', async () => {
    const { worktree } = setup();
    const bin = path.join(worktree, 'node_modules', '.bin');
    fs.mkdirSync(bin, { recursive: true });
    const files = { tsc: TAG.wslLink, sock: TAG.socket, other: TAG.unknown };
    for (const name of Object.keys(files)) fs.writeFileSync(path.join(bin, name), '');
    fs.mkdirSync(path.join(bin, 'empty'));
    setReparseTags([
      ...Object.entries(files).map(([name, tag]) => [path.join(bin, name), tag] as const),
      [path.join(bin, 'empty'), TAG.unknown],
    ]);
    for (const name of Object.keys(files)) await expect(fs.promises.lstat(path.join(bin, name))).rejects.toThrow();
    expect(await isLink(path.join(bin, 'tsc'))).toBe(true);
    const { r, seen } = await removal(worktree);
    expect(r).toEqual({ removed: true });
    expect(seen).toEqual(['README.md', 'node_modules', 'node_modules/.bin']);
    expect(beside(worktree)).toEqual([]);
  }, 60_000);

  it('real links made in WSL go, their targets stay, and a refusal puts them back', async (ctx) => {
    const { real, worktree } = setup();
    fs.symlinkSync(real, path.join(worktree, 'plain'), 'junction');
    const target = path.relative(worktree, real).replace(/\\/g, '/');
    const why = wslLinks(worktree, { folder: target, file: `${target}/left-pad/index.js`, nowhere: 'no/such/thing', away: '/home' });
    if (why) return ctx.skip(why);
    const names = (): string[] => fs.readdirSync(worktree, { withFileTypes: true }).filter((e) => e.isSymbolicLink()).map((e) => e.name);
    expect(names()).toEqual(['away', 'file', 'folder', 'nowhere', 'plain']);
    const no = await removeWorktreeFolder(worktree, () => Promise.reject(new Error('git said no')));
    expect(no).toEqual({ removed: false, why: 'delete-failed', reason: 'git said no' });
    expect(names()).toEqual(['away', 'file', 'folder', 'nowhere', 'plain']);
    const { r, seen } = await removal(worktree);
    expect(r).toEqual({ removed: true });
    expect(seen).toEqual(['README.md']);
    whole(real);
    expect(beside(worktree)).toEqual([]);
  }, 60_000);

  it('a real folder with a tag on it stays a folder: walked into, and never set aside', async () => {
    const { real, worktree } = setup();
    const cloud = path.join(worktree, 'Cloud Folder');
    fs.mkdirSync(path.join(cloud, 'in'), { recursive: true });
    fs.writeFileSync(path.join(cloud, 'mine.txt'), 'mine\n');
    setReparseTags([[cloud, TAG.folder]]);
    fs.symlinkSync(volumePath(real), path.join(cloud, 'in', 'by-volume'), 'junction');
    // reached through a link of its own: still the same folder
    const through = path.join(tempDir('sb-links-through-'), 'wt');
    fs.symlinkSync(worktree, through, 'junction');
    expect(await isLink(path.join(through, 'Cloud Folder'))).toBe(false);
    expect(await isLink(cloud)).toBe(false);
    expect(await findLinks(through)).toEqual(['Cloud Folder/in/by-volume']);
    fs.unlinkSync(through);
    const { r, seen } = await removal(worktree);
    expect(r).toEqual({ removed: true });
    expect(seen).toEqual(['Cloud Folder', 'Cloud Folder/in', 'Cloud Folder/mine.txt', 'README.md']);
    whole(real);
    expect(beside(worktree)).toEqual([]);
  }, 60_000);

  it('a volume-path junction goes too when what it points at is missing', async () => {
    const { real, worktree } = setup();
    const gone = path.join(path.dirname(real), 'gone');
    fs.mkdirSync(gone);
    fs.symlinkSync(volumePath(gone), path.join(worktree, 'dangling'), 'junction');
    fs.rmdirSync(gone);
    expect(await isLink(path.join(worktree, 'dangling'))).toBe(true);
    const { r, seen } = await removal(worktree);
    expect(r).toEqual({ removed: true });
    expect(seen).toEqual(['README.md']);
    expect(beside(worktree)).toEqual([]);
  });

  // a real one needs an administrator: a drive with no letter, mounted only here,
  // answers this very folder as its real path. Only the drive's number differs
  it('a drive mounted only in this folder is not taken for the folder', async () => {
    const { worktree } = setup();
    const mount = path.join(worktree, 'mount');
    fs.mkdirSync(mount);
    setReparseTags([[mount, TAG.folder]]);
    expect(await isLink(mount)).toBe(false);
    const lstat = fs.promises.lstat.bind(fs.promises);
    const spy = vi.spyOn(fs.promises, 'lstat').mockImplementation((async (p: string) =>
      Object.assign(await lstat(p), p === mount ? { dev: 12345 } : {})) as never);
    expect(await isLink(mount)).toBe(true);
    spy.mockRestore();
    fs.rmdirSync(mount);
  }, 60_000);
});
