import { describe, expect, it } from 'vitest';
import { lookAtFolder, type FolderLookDeps } from './folder-look';

const pr = { number: 4, url: 'u', state: 'OPEN' as const, draft: false };
const look = (base: string | null | undefined, asked: string[] = []) =>
  lookAtFolder('C:/wt', {
    status: () => Promise.resolve({ isRepo: true, branch: 'feature/a', files: [1] }),
    base: () => Promise.resolve(base),
    countNotOn: (_f, _rev, b) => (asked.push(b), Promise.resolve(3)),
    prs: () => Promise.resolve({ prs: [pr] }),
  } satisfies FolderLookDeps);

describe('what an item\u2019s folder holds after a relaunch', () => {
  it('counts against the branch it goes into', async () => {
    expect(await look('origin/release')).toEqual({ branch: 'feature/a', uncommitted: 1, ahead: 3, base: 'origin/release', pr });
  });

  // issue 2355: the branch of its PM was renamed or deleted
  it('counts against nothing when that branch is gone, and still says which pull request there is', async () => {
    const asked: string[] = [];
    expect(await look(undefined, asked)).toEqual({ branch: 'feature/a', uncommitted: 1, pr });
    expect(asked).toEqual([]);
  });

  it('asks no more of the base branch itself, nor where there is no base', async () => {
    for (const base of [null, 'feature/a', 'origin/feature/a']) expect(await look(base)).toEqual({ branch: 'feature/a', uncommitted: 1 });
  });
});
