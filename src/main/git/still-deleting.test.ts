// Has anything gone from a folder since the last look (issue 2184)?
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { watchDeletion } from './still-deleting';
import { tempDir } from '../../test-temp-dirs';

function tree(): string {
  const dir = tempDir('sb-still-');
  for (const d of ['a/deep', 'b', 'z']) {
    fs.mkdirSync(path.join(dir, d), { recursive: true });
    for (let i = 0; i < 150; i++) fs.writeFileSync(path.join(dir, d, `${100 + i}`), '');
  }
  return dir;
}

describe('watchDeletion', () => {
  it('sees a deletion that goes through the folder in its own order, however far it is', async () => {
    const dir = tree();
    const moved = watchDeletion(dir);
    expect(await moved()).toBe(false);
    expect(await moved()).toBe(false);
    // as git does it: each folder in the order it is listed, contents first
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
    // every so often a look: something has gone each time
    for (let i = 0; i < steps.length; i++) {
      steps[i]();
      if (i % 45 === 0 || i === steps.length - 1) {
        expect(await moved(), `after step ${i}`).toBe(true);
        // (a folder that is gone altogether goes on being gone)
        if (i < steps.length - 1) expect(await moved()).toBe(false);
      }
    }
  });

  it('does not take new files for movement, and looks at a link without going through it', async () => {
    const dir = tempDir('sb-still-');
    const other = tree();
    fs.symlinkSync(other, path.join(dir, 'link'), 'junction');
    const moved = watchDeletion(dir);
    await moved();
    fs.writeFileSync(path.join(dir, 'new'), '');
    fs.unlinkSync(path.join(other, 'b', '100'));
    expect(await moved()).toBe(false);
    fs.unlinkSync(path.join(dir, 'link'));
    expect(await moved()).toBe(true);
  });
});
