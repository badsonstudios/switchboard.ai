// A removal is stopped only by a look that came back with nothing (issue 2184).
// What the looks see is made up here; `still-deleting.test.ts` has the real ones.
import { describe, it, expect, vi } from 'vitest';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { GitService } from './git-service';
import { tempDir } from '../../test-temp-dirs';

const looks = vi.hoisted((): { n: number; sees: (n: number, withinMs: number) => Promise<boolean> } => ({
  n: 0,
  sees: () => Promise.resolve(false),
}));
vi.mock('./still-deleting', () => ({
  watchDeletion: () => ({ moved: (withinMs: number) => looks.sees(++looks.n, withinMs), stop: () => undefined }),
}));

/** A git whose `worktree remove` takes `ms` and then succeeds. */
function gitThatTakes(ms: number): GitService {
  const file = path.join(tempDir('sb-limit-'), 'git.js');
  fs.writeFileSync(
    file,
    `const a = process.argv.slice(2);
if (a.includes('worktree')) setTimeout(() => {}, ${ms});
else process.exit(require('child_process').spawnSync('git', a, { stdio: 'inherit' }).status ?? 1);`
  );
  return new GitService({ file: process.execPath, prefixArgs: [file] });
}
const remove = (ms: number): ReturnType<GitService['worktreeRemove']> => {
  const repo = tempDir('sb-limit-repo-');
  execFileSync('git', ['init', '-q', repo]);
  return gitThatTakes(ms).worktreeRemove(repo, path.join(repo, 'wt'), true, 3_000);
};

describe('the time a removal may stand still', { timeout: 60_000 }, () => {
  it('is not over while the last look is still looking: what that one sees counts', async () => {
    looks.n = 0;
    // every half second a look; the sixth is the last one before the three seconds are up
    looks.sees = async (n, withinMs) => {
      if (n !== 6) return false;
      // it needs 400 ms, and like the real one it ends with nothing when it is given less
      await new Promise((r) => setTimeout(r, Math.min(400, withinMs)));
      return withinMs >= 400;
    };
    expect(await remove(5_000)).toMatchObject({ ok: true });
    expect(looks.n).toBeGreaterThanOrEqual(6);
  });

  it('is over when that look sees nothing either', async () => {
    looks.n = 0;
    looks.sees = () => Promise.resolve(false);
    expect(await remove(20_000)).toMatchObject({ ok: false, stopped: 'ended' });
  });
});
