// Ending a process tree for certain (issue 2184), with real processes. The ones
// under the shell are not Node's: Node ends its own children when it goes, and
// then a kill that misses them would pass.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { execFileSync, spawn, type ChildProcess } from 'child_process';
import { endTree, treeOf } from './kill-tree';
import { tempDir } from '../../test-temp-dirs';

const WIN = process.platform === 'win32';
const kill = process.kill.bind(process);
const alive = (pid: number): boolean => {
  try {
    kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

let left: number[] = [];
const PATH = process.env.PATH;
afterEach(() => {
  vi.restoreAllMocks();
  process.env.PATH = PATH;
  for (const p of left) if (alive(p)) kill(p, 'SIGKILL');
  left = [];
});

/** A shell with a program under it that would go on for minutes. */
async function shellWithChild(): Promise<{ child: ChildProcess; under: number }> {
  const child = WIN
    ? spawn('cmd.exe', ['/d', '/c', 'ping -n 300 127.0.0.1'], { stdio: 'ignore', windowsHide: true })
    : spawn('sh', ['-c', 'sleep 300; true'], { stdio: 'ignore' });
  left.push(child.pid!);
  for (let i = 0; i < 100; i++) {
    const said = WIN
      ? execFileSync('powershell.exe', [
          '-NoProfile',
          '-Command',
          `(Get-CimInstance Win32_Process -Filter "ParentProcessId=${child.pid} AND Name='PING.EXE'").ProcessId`,
        ])
      : execFileSync('sh', ['-c', `ps -A -o pid=,ppid=,comm= | awk '$2 == ${child.pid} && $3 ~ /sleep/ { print $1 }'`]);
    const under = Number(said.toString().trim());
    if (under) {
      left.push(under);
      return { child, under };
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('the program under the shell did not start');
}

describe('endTree', { timeout: 60_000 }, () => {
  it('ends the process and the one under it', async () => {
    const { child, under } = await shellWithChild();
    expect(alive(under)).toBe(true);
    expect(await endTree(child)).toBe(true);
    expect(alive(child.pid!)).toBe(false);
    expect(alive(under)).toBe(false);
  });

  it('comes back only once the one under it is gone, however long that takes', async () => {
    const { child, under } = await shellWithChild();
    // it is asked about, and is there for a while yet
    let asked = 0;
    vi.spyOn(process, 'kill').mockImplementation((pid, signal) => {
      if (pid === under && signal === 0 && ++asked <= 5) return true;
      return kill(pid, signal);
    });
    expect(await endTree(child)).toBe(true);
    expect(asked).toBeGreaterThan(5);
  });

  it('is not sure when the system tool that ends the tree could not run', async () => {
    const { child } = await shellWithChild();
    process.env.PATH = tempDir('sb-no-path-');
    expect(await endTree(child)).toBe(false);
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
