// "Copy resume command" (#1694), read back by REAL shells.
//
// The worst thing this feature could do is hand the user a line that runs
// something other than what it says once pasted. So the quoting is not only
// pinned as text (`resume-command.test.ts`): every hostile folder name below is
// created on disk, the line is built for it exactly as the menu builds it, and
// each shell on this machine runs it. Each name carries a payload that would
// create a file called `pwned` if it ever escaped its quotes.
//
// The AI is replaced by `echo ran1694` — the same plain-word shape as
// `claude --resume <uuid>` — and the harness appends one statement that prints
// where the shell ended up. Asserted: the shell landed in EXACTLY that folder,
// the program ran once, and no `pwned` exists anywhere.
//
// Windows: Windows PowerShell 5.1 and PowerShell 7 (`pwsh`), when present —
// and cmd.exe, where the line is the WRONG shell: every line we offer must run
// nothing there, and the names we withhold are shown to be the ones that would.
// Elsewhere: sh, bash, dash, zsh and fish, whichever are present.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFile, spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { buildResumeCommand, quotePowerShell, type ResumeShell } from './resume-command';

const WIN = process.platform === 'win32';
const RAN = 'ran1694';

/**
 * How many times the program RAN: output lines that are exactly its word. Not
 * a substring count — fish quotes the failing source line in its error, which
 * contains the word without having run anything.
 */
const runs = (out: string): number => out.split(/\r?\n|CWD=/).filter((l) => l.trim() === RAN).length;

/** names that would create `pwned` if they broke out, per OS (Windows forbids `"*?<>|:` and `\`) */
const NAMES: string[] = WIN
  ? [
      'with space',
      "it's",
      "a'; New-Item pwned; '",
      '$(New-Item pwned)',
      '$HOME $PWD',
      'a`; New-Item pwned',
      'a; New-Item pwned',
      'curly ‘x’; New-Item pwned; ’',
      'low ‚x‛; New-Item pwned',
      'x[1]',
      'x (1) )',
      '!SB1694!',
      '{a} @b =c ,d',
      'naïve 日本語 🙂',
    ]
  : [
      'with space',
      "it's",
      "a'; touch pwned; '",
      '$(touch pwned)',
      '`touch pwned`',
      '${HOME}',
      'a && touch pwned',
      'a; touch pwned',
      'a | touch pwned',
      'a\\',
      "fish\\'; touch pwned; '",
      'say "a"; touch pwned; "',
      '!touch pwned',
      '(touch pwned)',
      '~',
      '-rf',
      '{a,b}',
      '#comment',
      'x[1]',
      '*',
      'naïve 日本語 🙂',
    ];

/**
 * Windows names the line is WITHHELD for (`CMD_UNSAFE`): safe in PowerShell,
 * but pasted into cmd.exe they run what follows. `SB1694` is set for cmd below
 * to a value holding an `&`, as a variable a user might have.
 */
const CMD_WITHHELD: [string, string][] = [
  ['a & mkdir pwned-amp & rem', 'pwned-amp'],
  ["a' & mkdir pwned-quoted & rem '", 'pwned-quoted'],
  ['a^ & mkdir pwned-caret & rem', 'pwned-caret'],
  ['%SB1694%', 'pwned-env'],
];
const CMD_ENV = { ...process.env, SB1694: 'v & mkdir pwned-env & rem' };

let sandbox = '';

beforeAll(() => {
  // `.native`: CI's TEMP is an 8.3 short path (`C:\Users\RUNNER~1\…`), which
  // only the native call expands, and the shells report the long one
  sandbox = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-1694-')));
  for (const n of NAMES) fs.mkdirSync(path.join(sandbox, n));
  // a DECOY for `x[1]`: PowerShell's `-Path` reads `[1]` as a wildcard and
  // would land here; `-LiteralPath` must not
  fs.mkdirSync(path.join(sandbox, 'x1'));
});

afterAll(() => {
  if (sandbox) fs.rmSync(sandbox, { recursive: true, force: true });
});

function onPath(exe: string): boolean {
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  const exts = WIN ? ['.exe', '.cmd', ''] : [''];
  return dirs.some((d) => exts.some((x) => fs.existsSync(path.join(d, exe + x))));
}

/** how long a shell gets to answer before `execFile` kills it */
const SPAWN_MS = 30_000;

// ⏱ Git Bash gets 180 s to answer, and its test 30 s more (issue 1998). Across
// ten Windows unit jobs on CI it answered in 0.30 to 1.39 s. The run that
// failed (run 49559870856, attempt 1) had stalled: from about 14:16:40 to
// 14:18:31, every file doing real disk work ran about 50 to 130 times slower
// than usual (secrets/store 13.8 s against 0.12 to 0.23 s; store-backup 77.8 s
// against 0.58 to 1.48 s), and bash was killed at the old 30 s inside that
// window. 130 × 1.39 s is about 180 s. A failure that still reads "did not
// answer within 180 s" is a hang, not a slow runner.
const GIT_BASH_SPAWN_MS = 180_000;

type Ran = { out: string; code: number; timedOut: boolean };

/**
 * A shell killed at `timeoutMs` has printed nothing. Its output would then
 * fail an assertion with a misleading `''`, and a test that expects the
 * program to run 0 times would PASS on it. So a timeout is reported as such,
 * and `answered()` checks it before any test reads the output.
 */
function run(file: string, args: string[], timeoutMs = SPAWN_MS): Promise<Ran> {
  return new Promise((resolve) => {
    execFile(file, args, { cwd: sandbox, timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
      const code = err ? ((err as { code?: number }).code ?? 1) : 0;
      const timedOut = Boolean(err && (err as { killed?: boolean }).killed);
      resolve({ out: `${stdout}${stderr}`, code: typeof code === 'number' ? code : 1, timedOut });
    });
  });
}

/** fail with "timed out" rather than an assertion on output a killed shell never wrote */
function answered(shell: string, r: Ran, timeoutMs = SPAWN_MS): void {
  expect(r.timedOut, `${shell} did not answer within ${timeoutMs / 1000} s and was killed`).toBe(false);
}

/** run `line` the way a paste into this shell runs it, then print where it ended up */
function inShell(shell: string, kind: ResumeShell, line: string): Promise<Ran> {
  if (kind === 'powershell') {
    // UTF-8 out so a non-ASCII folder prints as itself; then the line, then
    // the harness's report. -EncodedCommand: no command-line re-parsing.
    const script =
      "[Console]::OutputEncoding = [Text.Encoding]::UTF8\n" +
      `${line}\n` +
      "[Console]::Out.Write('CWD=' + (Get-Location).ProviderPath + '|')";
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    return run(shell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded]);
  }
  return run(shell, ['-c', `${line}\nprintf 'CWD=%s|' "$PWD"`]);
}

/** every file named `pwned` under the sandbox */
function pwned(): string[] {
  const found: string[] = [];
  const walk = (d: string): void => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.name.toLowerCase().startsWith('pwned')) found.push(path.join(d, e.name));
      if (e.isDirectory()) walk(path.join(d, e.name));
    }
  };
  walk(sandbox);
  return found;
}

async function inBatches<T>(items: T[], size: number, fn: (t: T) => Promise<void>): Promise<void> {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(fn));
}

const SHELLS: [string, ResumeShell][] = WIN
  ? [
      ['powershell', 'powershell'],
      ['pwsh', 'powershell'],
    ]
  : ['sh', 'bash', 'dash', 'zsh', 'fish'].map((s): [string, ResumeShell] => [s, 'posix']);

describe('the resume command, pasted into real shells (#1694)', () => {
  for (const [shell, kind] of SHELLS) {
    it.skipIf(!onPath(shell))(`${shell}: lands in exactly the folder, runs the program once, runs nothing else`, async () => {
      const bad: string[] = [];
      await inBatches(NAMES, 4, async (name) => {
        const folder = path.join(sandbox, name);
        const built = buildResumeCommand(kind, folder, ['echo', RAN]);
        if (!('command' in built)) {
          bad.push(`${name}: no command (${built.missing})`);
          return;
        }
        const { out, timedOut } = await inShell(shell, kind, built.command);
        if (timedOut) {
          bad.push(`${name}: ${shell} did not answer within ${SPAWN_MS / 1000} s and was killed`);
          return;
        }
        const ran = runs(out);
        if (!out.includes(`CWD=${folder}|`) || ran !== 1) bad.push(`${name}: ran=${ran} out=${JSON.stringify(out)}`);
      });
      expect(bad).toEqual([]);
      expect(pwned()).toEqual([]);
    }, 120_000);

    it.skipIf(!onPath(shell))(`${shell}: a folder that is gone stops the line before the program`, async () => {
      const gone = path.join(sandbox, 'no such folder');
      const built = buildResumeCommand(kind, gone, ['echo', RAN]);
      expect('command' in built).toBe(true);
      const r = await inShell(shell, kind, (built as { command: string }).command);
      answered(shell, r); // a killed shell ran the program 0 times too
      expect(runs(r.out)).toBe(0);
    }, 60_000);
  }

  it.skipIf(!WIN || !onPath('powershell'))('powershell: a path with a trailing backslash', async () => {
    const folder = path.join(sandbox, 'with space');
    const built = buildResumeCommand('powershell', `${folder}\\`, ['echo', RAN]);
    const r = await inShell('powershell', 'powershell', (built as { command: string }).command);
    answered('powershell', r);
    expect(runs(r.out)).toBe(1);
    expect(r.out).toContain(`CWD=${folder}`);
  }, 60_000);

  // ...and into cmd.exe, as a paste: one line on its stdin, with delayed
  // expansion off (the default) and on.
  function inCmd(line: string, cwd: string, delayed: boolean): Promise<string> {
    return new Promise((resolve) => {
      const p = spawn('cmd.exe', ['/d', '/q', ...(delayed ? ['/v:on'] : [])], { cwd, env: CMD_ENV, windowsHide: true });
      let out = '';
      p.stdout.on('data', (d: Buffer) => (out += d.toString('latin1')));
      p.stderr.on('data', (d: Buffer) => (out += d.toString('latin1')));
      p.on('close', () => resolve(out));
      p.stdin.end(`${line}\r\nexit\r\n`, 'utf8');
    });
  }

  it.skipIf(!WIN)('cmd.exe: every line we DO offer is one unknown command and runs nothing', async () => {
    const bad: string[] = [];
    for (const name of NAMES) {
      const built = buildResumeCommand('powershell', path.join(sandbox, name), ['echo', RAN]);
      if (!('command' in built)) {
        bad.push(`${name}: no command (${built.missing})`);
        continue;
      }
      for (const delayed of [false, true]) {
        const out = await inCmd(built.command, sandbox, delayed);
        if (runs(out) !== 0 || !out.includes("'Set-Location' is not recognized")) {
          bad.push(`${name} ${delayed ? '/v:on' : ''}: ${JSON.stringify(out.slice(0, 300))}`);
        }
      }
    }
    expect(bad).toEqual([]);
    expect(pwned()).toEqual([]);
  }, 120_000);

  it.skipIf(!WIN)('cmd.exe: the names we withhold are the ones that would have run something', async () => {
    const own = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-1694-cmd-')));
    try {
      for (const [name, marker] of CMD_WITHHELD) {
        const folder = path.join(own, name);
        fs.mkdirSync(folder);
        // withheld...
        expect(buildResumeCommand('powershell', folder, ['echo', RAN]), name).toEqual({ missing: 'cmd' });
        // ...because the line it would have been runs the payload in cmd
        const would = `Set-Location -LiteralPath ${quotePowerShell(folder)}; if ($?) { echo ${RAN} }`;
        await inCmd(would, own, false);
        expect(fs.existsSync(path.join(own, marker)), name).toBe(true);
      }
    } finally {
      fs.rmSync(own, { recursive: true, force: true });
    }
  }, 120_000);

  // The Windows line pasted into the WRONG shell. Git Bash is where it is most
  // likely to land; `Set-Location` is not a command there, and a plain `;`
  // would then start the AI in whatever folder the terminal was in. The
  // `if ($?) {` makes the whole line a syntax error, so bash runs none of it.
  const gitBash = path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe');
  it.skipIf(!WIN || !fs.existsSync(gitBash))('the PowerShell line pasted into Git Bash runs nothing', async () => {
    const built = buildResumeCommand('powershell', path.join(sandbox, 'with space'), ['echo', RAN]);
    const r = await run(gitBash, ['-c', (built as { command: string }).command], GIT_BASH_SPAWN_MS);
    answered('Git Bash', r, GIT_BASH_SPAWN_MS);
    expect(runs(r.out)).toBe(0);
    expect(r.out).toMatch(/syntax error/);
    expect(r.code).not.toBe(0);
  }, GIT_BASH_SPAWN_MS + 30_000);
});
