// Issue 1984 — a `.cmd` in a folder with a space, started for real through the
// stream transport, the way every Claude session on an npm install starts.
//
// THE BUG THIS PINS. `launchSpec` used to hand libuv `cmd.exe /c <cmd> <args…>`.
// libuv quotes each argument that holds a space, and `cmd /c` without `/s`
// keeps the quotes round the command only when the line has EXACTLY TWO of
// them; otherwise it strips the first and the last quote on the line. So with
// the `.cmd` in `C:\Users\First Last\…` and any other spaced argument (the
// session's own `--settings` path under that profile, or an extra option such
// as `--append-system-prompt=Keep answers short.`), cmd.exe ran
// `C:\Users\First` and the session never started. Measured with this file's
// stand-in before the fix: every spaced case failed with "'…\First' is not
// recognized as an internal or external command".
//
// WINDOWS ONLY, AND SKIPPED ELSEWHERE RATHER THAN PASSED. cmd.exe is the thing
// under test; on Linux and macOS a `.cmd` is not wrapped in anything, so there
// is nothing to measure. The shape of the line is pinned on every platform in
// `stream-spawn.test.ts` and character by character in `win-cmd.test.ts`.
//
// The stand-in is the npm shim's shape: it finds its program through `%~dp0`
// and passes `%*` on, so a launch that mangles the path or the arguments shows
// in what arrives. No `claude` is run.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import { cleanupTempDirs, tempDir } from '../../test-temp-dirs';
import { claudePreflight } from '../providers/claude-preflight';
import { resetCliPathCache } from '../providers/claude-cli-path';
import { StreamService, StreamSession } from './stream-service';

const onWindows = process.platform === 'win32' ? describe : describe.skip;

let root: string;
const svc = new StreamService({ killGraceMs: 200 });
const sessions: StreamSession[] = [];

/** A stand-in `claude.cmd` in `<root>/<folder>`, answering with one NDJSON line. */
function shimIn(folder: string): string {
  const dir = path.join(root, folder);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'echo.cjs'),
    'process.stdout.write(JSON.stringify({ argv: process.argv.slice(2), dp0: process.env.SB_DP0 }) + "\\n");'
  );
  const cmd = path.join(dir, 'claude.cmd');
  // `%~dp0` ends with a separator, as in npm's own shims. The shim reports
  // cmd's own `%~dp0`, as `win-cmd.test.ts` does, rather than node's
  // `__dirname`, which node resolves and could spell differently.
  fs.writeFileSync(cmd, `@echo off\r\nset "SB_DP0=%~dp0"\r\n"${process.execPath}" "%~dp0echo.cjs" %*\r\n`);
  return cmd;
}

/** Start `cmd` with `args` and resolve what the stand-in received. */
function launch(cmd: string, args: string[]): Promise<{ argv?: string[]; dp0?: string; exit?: number }> {
  return new Promise((resolve) => {
    const s = svc.spawn({ id: `s${sessions.length}`, command: cmd, args, cwd: root });
    sessions.push(s);
    const timer = setTimeout(() => resolve({}), 20_000);
    s.onMessage((m) => {
      clearTimeout(timer);
      resolve(m);
    });
    // A launch cmd.exe could not parse exits without a message. `exit` can
    // come before the last stdout bytes are read, so the message still wins
    // for a while after it; the 20 s timer above is the only outer bound.
    s.onExit((code) => {
      setTimeout(() => resolve({ exit: code }), 3_000);
    });
  });
}

beforeAll(() => {
  root = tempDir('sb-1984-');
});
afterAll(async () => {
  for (const s of sessions) s.kill();
  await new Promise<void>((res) => {
    const t0 = Date.now();
    const tick = (): void => {
      if (sessions.every((s) => s.exitCode !== null) || Date.now() - t0 > 5_000) return res();
      setTimeout(tick, 20);
    };
    tick();
  });
  cleanupTempDirs();
}, 20_000);

onWindows('a .cmd in a folder with a space, through the stream transport (issue 1984)', () => {
  // The argv a Claude session really carries, abridged: Switchboard's own
  // options, a settings file under a spaced profile folder, and an extra option
  // whose value has spaces.
  const sessionArgs = (): string[] => [
    '--settings',
    path.join(root, 'First Last', 'state', 'settings.json'),
    '--output-format',
    'stream-json',
    '--permission-mode',
    'default',
    '--append-system-prompt=Keep answers short.',
  ];

  for (const folder of ['First Last', 'Program Files (x86)', 'two  spaces', 'no-space']) {
    it(`starts from "${folder}" with every argument intact`, async () => {
      const cmd = shimIn(folder);
      const args = sessionArgs();
      const got = await launch(cmd, args);
      expect(got.argv).toEqual(args);
      // the shim knows its own folder, which is how npm's shims find node.exe
      expect(got.dp0).toBe(path.dirname(cmd) + path.sep);
    }, 30_000);
  }

  it('passes characters cmd.exe acts on through as plain text, not as commands', async () => {
    const cmd = shimIn(path.join('meta', 'with space'));
    const args = ['--x=a&echo INJECTED', '--y=%PATH%', '--z=!PATH!', '--w=a^b|c<d>e', '--v=(x86) 100%'];
    const got = await launch(cmd, args);
    expect(got.argv).toEqual(args);
  }, 30_000);

  it('refuses a double quote at spawn instead of sending a line cmd.exe would misread', () => {
    const cmd = shimIn(path.join('quote', 'with space'));
    expect(() => svc.spawn({ id: 'quote', command: cmd, args: ['--x=a"b'], cwd: root })).toThrow(/double quote/);
  });
});

// The check that decides whether Claude Code is installed at all ran
// `cmd.exe /c <claude.cmd> --version` with libuv's quoting too. Measured
// before the fix: `First Last` and `Program Files (x86)` read fine, but from
// `amp & co` and `x@y z` cmd.exe ran the path up to the `&` / `@`, the version
// came back empty, and the app said Claude Code was missing. The first two
// stay here so the fix is shown not to cost them.
onWindows('the Claude Code check finds a claude.cmd in an awkward folder (issue 1984)', () => {
  for (const folder of ['amp & co', 'x@y z', 'Program Files (x86)', 'First Last']) {
    it(`reads the version from "${folder}"`, async () => {
      const dir = path.join(root, 'preflight', folder);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'claude.cmd'), '@echo 9.9.9 (Claude Code)\r\n');
      const before = process.env.PATH;
      // the stand-in first; System32 after it, so a launch that finds
      // `cmd.exe` on PATH fails for the quoting, not for a missing cmd.exe
      process.env.PATH = [dir, path.join(process.env.SystemRoot || 'C:/Windows', 'System32')].join(path.delimiter);
      resetCliPathCache();
      try {
        const got = await claudePreflight();
        expect(got.cliPath).toBe(path.join(dir, 'claude.cmd'));
        expect(got.version).toBe('9.9.9 (Claude Code)');
      } finally {
        process.env.PATH = before;
        resetCliPathCache();
      }
    }, 40_000);
  }
});
