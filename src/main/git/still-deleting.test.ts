// Has anything gone from a folder since the last look (issue 2184)?
import { describe, it, expect, afterEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';
import { watchDeletion } from './still-deleting';
import { tempDir } from '../../test-temp-dirs';

afterEach(() => vi.restoreAllMocks());

const LONG = 20_000;

function tree(): string {
  const dir = tempDir('sb-still-');
  for (const d of ['a/deep', 'b', 'z']) {
    fs.mkdirSync(path.join(dir, d), { recursive: true });
    for (let i = 0; i < 150; i++) fs.writeFileSync(path.join(dir, d, `${100 + i}`), '');
  }
  return dir;
}
/** Every deletion of a tree, as git does it: each folder in the order it is listed, contents first. */
function deletions(dir: string): Array<() => void> {
  const steps: Array<() => void> = [];
  const plan = (at: string): void => {
    const d = fs.opendirSync(at);
    for (let e = d.readSync(); e; e = d.readSync()) {
      const p = path.join(at, e.name);
      if (e.isDirectory()) plan(p);
      else steps.push(() => fs.unlinkSync(p));
    }
    d.closeSync();
    steps.push(() => fs.rmdirSync(at));
  };
  plan(dir);
  return steps;
}

describe('watchDeletion', () => {
  // with 1, each look gets to know one folder more: here five looks for the whole tree
  it.each([5_000, 1])('sees a deletion all the way through, and its end once (%i new folders a look)', async (newFolders) => {
    const dir = tree();
    const w = watchDeletion(dir, newFolders);
    for (let i = 0; i < 5; i++) expect(await w.moved(LONG)).toBe(false);
    const steps = deletions(dir);
    for (let i = 0; i < steps.length; i++) {
      steps[i]();
      if (i % 45 === 0 || i === steps.length - 1) {
        expect(await w.moved(LONG), `after step ${i}`).toBe(true);
        // the folder is gone at the end: that is not something that goes on
        expect(await w.moved(LONG)).toBe(false);
      }
    }
  });

  it('does not count what another program makes and deletes, whatever its name', async () => {
    const dir = tree();
    const w = watchDeletion(dir);
    await w.moved(LONG);
    for (let i = 0; i < 5; i++) {
      fs.writeFileSync(path.join(dir, 'b', `tmp-${i}`), '');
      expect(await w.moved(LONG)).toBe(false);
      fs.unlinkSync(path.join(dir, 'b', `tmp-${i}`));
      expect(await w.moved(LONG)).toBe(false);
    }
    // the same name again and again: once at most
    const again = path.join(dir, 'b', '100');
    const said: boolean[] = [];
    for (let i = 0; i < 3; i++) {
      fs.unlinkSync(again);
      said.push(await w.moved(LONG));
      fs.writeFileSync(again, '');
      said.push(await w.moved(LONG));
    }
    expect(said).toEqual([true, false, false, false, false, false]);
  });

  it('looks at a link without going through it', async () => {
    const dir = tempDir('sb-still-');
    const other = tree();
    fs.symlinkSync(other, path.join(dir, 'link'), 'junction');
    const w = watchDeletion(dir);
    await w.moved(LONG);
    fs.unlinkSync(path.join(other, 'b', '100'));
    expect(await w.moved(LONG)).toBe(false);
    fs.unlinkSync(path.join(dir, 'link'));
    expect(await w.moved(LONG)).toBe(true);
  });

  it('says no when a look takes too long, and what that look finds is in the next answer', async () => {
    const dir = tree();
    const w = watchDeletion(dir);
    await w.moved(LONG);
    fs.unlinkSync(path.join(dir, 'z', '100'));
    const readdir = fs.promises.readdir.bind(fs.promises) as (...a: unknown[]) => Promise<never>;
    let go!: () => void;
    const held = new Promise<void>((r) => (go = r));
    vi.spyOn(fs.promises, 'readdir').mockImplementation(async (...a: unknown[]) => {
      if (String(a[0]).endsWith('z')) await held;
      return readdir(...a);
    });
    expect(await w.moved(50)).toBe(false);
    go();
    expect(await w.moved(LONG)).toBe(true);
    expect(await w.moved(LONG)).toBe(false);
  });
});
