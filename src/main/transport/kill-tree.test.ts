// Ending a process tree for certain (issue 2184), with real processes.
import { describe, it, expect } from 'vitest';
import { spawn } from 'child_process';
import { endTree, treeOf } from './kill-tree';

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('endTree', { timeout: 60_000 }, () => {
  it('comes back once the process AND the one under it are gone', async () => {
    const child = spawn(
      process.execPath,
      [
        '-e',
        `const c = require('child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
console.log(c.pid); setInterval(() => {}, 1000);`,
      ],
      { stdio: ['ignore', 'pipe', 'ignore'] }
    );
    const under = Number(await new Promise<string>((r) => child.stdout.once('data', (d: Buffer) => r(d.toString()))));
    expect(alive(under)).toBe(true);
    expect(await endTree(child)).toBe(true);
    expect(alive(child.pid!)).toBe(false);
    expect(alive(under)).toBe(false);
  });

  it('is content with one that has ended by itself', async () => {
    const child = spawn(process.execPath, ['-e', '0'], { stdio: 'ignore' });
    await new Promise((r) => child.once('exit', r));
    expect(await endTree(child)).toBe(true);
  });
});

it('treeOf finds everything under a process, and nothing beside it', () => {
  const ps = ['    1     0', '   10     1', '   11    10', '   12    11', '   20     1', 'junk', ''].join('\n');
  expect(treeOf(10, ps)).toEqual([10, 11, 12]);
  expect(treeOf(99, ps)).toEqual([99]);
});
