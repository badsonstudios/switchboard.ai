// Run a CLI to completion and return what it printed — for the local check
// scripts (`check:adapter`, `check:transcripts`), which drive the real `claude`
// the way a session does and so must START it the way a session does.
//
// ONE LINE, NOT TWO. Those scripts used to build `cmd.exe /c <claude.cmd> …`
// themselves and let libuv quote it. Issue 1984 measured what that line does
// with a `.cmd` in a folder with a space: as soon as any other argument has a
// space too (the adapter check's own `-p` prompt does), `cmd /c` strips the
// first and the last quote on the line and runs `C:\Users\First`. The app's
// sessions and its startup check moved to `execSpec`'s line then; issue 2033
// moved these scripts with them, through here, so a check that passes is
// evidence about the line the app really uses.
//
// `spawnSync`, not `execFileSync`: @types/node leaves `windowsVerbatimArguments`
// off the `execFileSync` options, and without it libuv would quote the line
// `execSpec` built a second time. The throw below keeps `execFileSync`'s
// contract: a failed or non-zero run is an exception, which is what a check
// script wants.
import { spawnSync } from 'child_process';
import { execSpec } from './win-cmd';

export function execCliSync(
  cli: string,
  args: readonly string[],
  opts: { cwd?: string; timeout?: number; env?: NodeJS.ProcessEnv } = {}
): string {
  // throws on an argument cmd.exe could misread (a `"`, a control character),
  // which for a check script is the right outcome: a loud failure
  const spec = execSpec(cli, args);
  const r = spawnSync(spec.file, spec.argv, {
    ...opts,
    encoding: 'utf8',
    windowsHide: true,
    windowsVerbatimArguments: spec.windowsVerbatimArguments,
  });
  // `execFileSync` passed the child's stderr on to ours; keep that, so a
  // warning from `claude` still shows in the check's output
  if (r.stderr) process.stderr.write(r.stderr);
  if (r.error) throw r.error;
  if (r.status !== 0) {
    // `claude -p --output-format json` reports its own failure on stdout
    const said = (r.stderr || r.stdout || '').slice(-2000);
    throw new Error(`${cli} exited with ${r.status ?? r.signal}: ${said}`);
  }
  return r.stdout;
}
