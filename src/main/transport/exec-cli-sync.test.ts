// Issue 2033 — the local check scripts start the CLI through `execCliSync`,
// i.e. on `execSpec`'s line, the one every session has used since issue 1984.
//
// The Windows block is the measurement that matters: a stand-in `claude.cmd`
// in the npm shim's shape (`%~dp0` to find its program, `%*` to pass the
// arguments on) in awkward folders, given the adapter check's own argv, whose
// `-p` prompt has spaces. The old hand-built `cmd.exe /c <cmd> …` line ran
// `C:\…\First` from `First Last` with that argv (issue 1984's stream test has
// the same case for sessions). Skipped, not passed, off Windows: there a `.cmd`
// is not wrapped in anything. No `claude` is run.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import { cleanupTempDirs, tempDir } from '../../test-temp-dirs';
import { execCliSync } from './exec-cli-sync';

const onWindows = process.platform === 'win32' ? describe : describe.skip;

let root: string;
let echoJs: string;

beforeAll(() => {
  root = tempDir('sb-2033-');
  echoJs = path.join(root, 'echo.cjs');
  fs.writeFileSync(
    echoJs,
    'process.stdout.write(JSON.stringify({ argv: process.argv.slice(2), dp0: process.env.SB_DP0 }));'
  );
});
afterAll(() => cleanupTempDirs());

/** the argv `check:adapter` sends on its resume turn, abridged */
const adapterArgs = (): string[] => [
  '--settings',
  path.join(root, 'First Last', 'state', 'settings.json'),
  '--resume',
  '00000000-0000-4000-8000-000000000000',
  '-p',
  'What word did I ask you to remember? Reply with just the word.',
  '--output-format',
  'json',
];

describe('execCliSync', () => {
  it('runs a program and returns what it printed, every argument intact', () => {
    const args = ['-p', 'Reply with exactly: OK', '--x=a&b'];
    const out = execCliSync(process.execPath, [echoJs, ...args], { cwd: root, timeout: 30_000 });
    expect((JSON.parse(out) as { argv: string[] }).argv).toEqual(args);
  }, 30_000);

  it('throws on a non-zero exit, with the tail of stderr, as execFileSync did', () => {
    const failing = path.join(root, 'fail.cjs');
    fs.writeFileSync(failing, "process.stderr.write('not logged in'); process.exit(3);");
    expect(() => execCliSync(process.execPath, [failing], { timeout: 30_000 })).toThrow(/exited with 3: not logged in/);
  }, 30_000);
});

onWindows('execCliSync starts a .cmd in an awkward folder (issue 2033)', () => {
  for (const folder of ['First Last', 'Program Files (x86)', 'amp & co', 'no-space']) {
    it(`from "${folder}", with the adapter check's spaced prompt`, () => {
      const dir = path.join(root, folder);
      fs.mkdirSync(dir, { recursive: true });
      fs.copyFileSync(echoJs, path.join(dir, 'echo.cjs'));
      const cmd = path.join(dir, 'claude.cmd');
      fs.writeFileSync(cmd, `@echo off\r\nset "SB_DP0=%~dp0"\r\n"${process.execPath}" "%~dp0echo.cjs" %*\r\n`);
      const args = adapterArgs();
      const got = JSON.parse(execCliSync(cmd, args, { cwd: root, timeout: 30_000 })) as { argv: string[]; dp0: string };
      expect(got.argv).toEqual(args);
      // the shim knows its own folder, which is how npm's shims find node.exe
      expect(got.dp0).toBe(dir + path.sep);
    }, 30_000);
  }

  it('refuses a double quote instead of sending a line cmd.exe would misread', () => {
    const cmd = path.join(root, 'quote', 'claude.cmd');
    fs.mkdirSync(path.dirname(cmd), { recursive: true });
    fs.writeFileSync(cmd, '@echo off\r\n');
    expect(() => execCliSync(cmd, ['-p', 'say "hi"'])).toThrow(/double quote/);
  });
});
