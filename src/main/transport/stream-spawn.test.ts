// P2-E18-03 — the two guarantees that are about HOW we call spawn, and so
// cannot be observed from a real child's behaviour.
//
// Kept in their own file because `vi.mock('child_process')` is module-wide and
// would rob `stream-service.test.ts` of the real pipes that make it worth
// having.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { EventEmitter } from 'events';

interface SpawnCall {
  file: string;
  argv: string[];
  opts: Record<string, unknown>;
  stdout: EventEmitter;
  stderr: EventEmitter;
  writes: string[];
}

const spawnCalls: SpawnCall[] = [];
const stdoutPauses = { count: 0 };

vi.mock('child_process', () => ({
  spawn: (file: string, argv: string[], opts: Record<string, unknown>) => {
    const stdout = Object.assign(new EventEmitter(), {
      setEncoding: () => {},
      pause: () => {
        stdoutPauses.count++;
      },
      resume: () => {},
    });
    const stderr = Object.assign(new EventEmitter(), { setEncoding: () => {} });
    const writes: string[] = [];
    const stdin = Object.assign(new EventEmitter(), {
      write: (s: string) => {
        writes.push(s);
        return true;
      },
    });
    spawnCalls.push({ file, argv, opts, stdout, stderr, writes });
    return Object.assign(new EventEmitter(), { stdout, stderr, stdin, pid: 999, kill: () => {} });
  },
}));

import path from 'path';
import { StreamService, launchSpec } from './stream-service';
import { execSpec } from './win-cmd';

const last = (): SpawnCall => spawnCalls[spawnCalls.length - 1];

beforeEach(() => {
  spawnCalls.length = 0;
  stdoutPauses.count = 0;
});

describe('windowsHide (P2-E18-03)', () => {
  // S-11's first run set this on the interesting spawn and missed it on the
  // boring one, and flashed a console window on the owner's desktop 96 times
  // over an eight-hour run. There is exactly one spawn path here; this test is
  // what keeps it that way.
  it('is set on the spawn', () => {
    new StreamService().spawn({ id: 'a', command: 'anything', args: [], cwd: '.' });
    expect(spawnCalls).toHaveLength(1);
    expect(last().opts.windowsHide).toBe(true);
  });

  it('is set on EVERY spawn, not just the first', () => {
    const svc = new StreamService();
    svc.spawn({ id: 'a', command: 'x', args: [], cwd: '.' });
    svc.spawn({ id: 'b', command: 'y', args: [], cwd: '.' });
    expect(spawnCalls).toHaveLength(2);
    expect(spawnCalls.every((c) => c.opts.windowsHide === true)).toBe(true);
  });

  it('pipes all three stdio streams', () => {
    new StreamService().spawn({ id: 'a', command: 'x', args: [], cwd: '.' });
    expect(last().opts.stdio).toEqual(['pipe', 'pipe', 'pipe']);
  });

  it('scrubs the S-01 landmines out of the child env', () => {
    process.env.ELECTRON_RUN_AS_NODE = '1';
    try {
      new StreamService().spawn({ id: 'a', command: 'x', args: [], cwd: '.' });
      const env = last().opts.env as NodeJS.ProcessEnv;
      expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    } finally {
      delete process.env.ELECTRON_RUN_AS_NODE;
    }
  });
});

describe('the stdout reader is never paused (P2-E18-03)', () => {
  // S-11 measured the CLI BLOCKING on a full stdout pipe and recovering — 359
  // KB piled up behind a 150 s stall and arrived intact. So falling behind is
  // survivable, but CHOOSING to stop reading applies real backpressure to the
  // CLI mid-turn. Bounding belongs in the ring, never in the reader.
  it('never calls pause(), even under a flood that overruns the ring 100x', () => {
    const svc = new StreamService();
    const s = svc.spawn({ id: 'a', command: 'x', args: [], cwd: '.', ringCapacity: 5 });

    for (let i = 0; i < 500; i++) last().stdout.emit('data', JSON.stringify({ i }) + '\n');

    expect(stdoutPauses.count).toBe(0);
    expect(s.messages.snapshot()).toHaveLength(5); // the RING did the bounding
    expect(s.messages.droppedCount).toBe(495);
  });

  it('keeps the NEWEST messages when it drops', () => {
    const svc = new StreamService();
    const s = svc.spawn({ id: 'a', command: 'x', args: [], cwd: '.', ringCapacity: 3 });

    for (let i = 0; i < 10; i++) last().stdout.emit('data', JSON.stringify({ i }) + '\n');

    expect(s.messages.snapshot()).toEqual([{ i: 7 }, { i: 8 }, { i: 9 }]);
  });
});

describe('launchSpec — Windows .cmd wrapping (P2-E18-03, issue 1984)', () => {
  // Both branches run on every CI leg. Reading process.platform inside would
  // make the win32 cases pass vacuously on ubuntu and macOS (#127's lesson).
  //
  // The line itself is `execSpec`'s (issue 1984: libuv's quoting under a bare
  // `cmd /c` split a spaced `.cmd` path as soon as any argument had a space).
  // `win-cmd.test.ts` pins every character of that line; these pin that the
  // stream transport USES it. The real spawn is in `stream-launch-cmd.test.ts`.
  const spaced = path.win32.join('C:', 'Users', 'First Last', 'AppData', 'Roaming', 'npm', 'claude.cmd');

  it('wraps a .cmd in an absolute cmd.exe with /d /v:off /s /c and a line it built itself', () => {
    const spec = launchSpec('claude.cmd', ['--verbose'], 'win32');
    expect(spec.file).toMatch(/^[A-Za-z]:.*System32.cmd\.exe$/i);
    expect(spec.argv.slice(0, 4)).toEqual(['/d', '/v:off', '/s', '/c']);
    expect(spec.argv).toHaveLength(5);
    expect(spec.windowsVerbatimArguments).toBe(true);
  });

  it('is execSpec, byte for byte, for a spaced path and a spaced argument', () => {
    const args = ['--settings', path.win32.join('C:', 'Users', 'First Last', 'settings.json'), '--append-system-prompt=Keep answers short.'];
    expect(launchSpec(spaced, args, 'win32')).toEqual(execSpec(spaced, args, 'win32'));
  });

  it('never leaves a bare quote round the command, which is what cmd /c stripped', () => {
    const line = launchSpec(spaced, ['--x=a b'], 'win32').argv[4];
    // the command token is caret-escaped, not quoted (#1301), so the only
    // quotes before it are /s's outer pair
    expect(line.startsWith('"C:')).toBe(true);
    expect(line).toContain('First^ Last');
  });

  it('wraps a .bat too, case-insensitively', () => {
    expect(launchSpec('Thing.BAT', [], 'win32').file).toMatch(/cmd\.exe$/i);
  });

  it('refuses a double quote in an argument on the cmd.exe path, rather than mangling it', () => {
    expect(() => launchSpec('claude.cmd', ['--x=a"b'], 'win32')).toThrow(/double quote/);
  });

  it('does NOT wrap a .exe on win32, and lets libuv quote as usual', () => {
    expect(launchSpec('claude.exe', ['-v'], 'win32')).toEqual({
      file: 'claude.exe',
      argv: ['-v'],
      windowsVerbatimArguments: false,
    });
  });

  it('does NOT wrap on linux or darwin, even for a .cmd-named file', () => {
    // a POSIX file literally called `claude.cmd` is still just an executable
    for (const p of ['linux', 'darwin'] as NodeJS.Platform[]) {
      expect(launchSpec('claude.cmd', ['-v'], p)).toEqual({ file: 'claude.cmd', argv: ['-v'], windowsVerbatimArguments: false });
      expect(launchSpec('claude', ['-v'], p)).toEqual({ file: 'claude', argv: ['-v'], windowsVerbatimArguments: false });
    }
  });

  it('hands spawn windowsVerbatimArguments, or libuv would quote the built line again', () => {
    // the constructor reads the real platform: a .cmd goes through cmd.exe on
    // Windows (true) and is just a file elsewhere (false)
    new StreamService().spawn({ id: 'a', command: 'x.cmd', args: [], cwd: '.' });
    expect(last().opts.windowsVerbatimArguments).toBe(process.platform === 'win32');
    new StreamService().spawn({ id: 'b', command: 'x.exe', args: [], cwd: '.' });
    expect(last().opts.windowsVerbatimArguments).toBe(false);
  });

  // `shell: true` would launch a .cmd just as well and hand command injection a
  // foothold: cwd, args and the resolved CLI path are all user-influenced, and
  // a shell re-parses them.
  it('never asks for a shell', () => {
    new StreamService().spawn({ id: 'a', command: 'x.cmd', args: [], cwd: '.' });
    expect(last().opts.shell).toBeUndefined();
  });
});

describe('send() framing (P2-E18-03)', () => {
  it('writes exactly one NDJSON frame per message', () => {
    const svc = new StreamService();
    const s = svc.spawn({ id: 'a', command: 'x', args: [], cwd: '.' });

    s.send({ type: 'user', n: 1 });
    s.send({ type: 'user', n: 2 });

    expect(last().writes).toEqual(['{"type":"user","n":1}\n', '{"type":"user","n":2}\n']);
  });
});
