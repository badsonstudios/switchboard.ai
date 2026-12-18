// Claude's preflight (P1-E6-03, §5.25): is the claude CLI present, what
// version, does a login plausibly exist? The `preflight` capability's Claude
// implementation; the host runner is `main/preflight.ts` (#1288).
//
// Reports facts; guided-fix text lives in the renderer. Re-checked on demand
// (and implicitly per spawn — the adapter throws when the CLI is missing).
import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { resolveCliPath, resetCliPathCache } from './claude-cli-path';
import type { ProviderPreflight } from '../extensibility/contributions';
import { execSpec } from '../transport/win-cmd';

export async function claudePreflight(): Promise<ProviderPreflight> {
  resetCliPathCache(); // installing the CLI mid-run must be detectable
  const cliPath = resolveCliPath();
  let version: string | null = null;
  if (cliPath) {
    version = await new Promise((resolve) => {
      // `execSpec`, not `cmd.exe /c <path>` with libuv's quoting (issue 1984).
      // MEASURED 2026-12-17 with a stand-in `claude.cmd`: that old line read
      // the version from `First Last` and `Program Files (x86)`, but from
      // `amp & co` and `x@y z` cmd.exe ran `C:\…\amp` / `C:\…\x@y`, the
      // version came back empty and the app said Claude Code was missing.
      // `execSpec` caret-escapes the command token instead (13 awkward folder
      // names measured in #1301), the same line the sessions now use.
      try {
        const spec = execSpec(cliPath, ['--version']);
        execFile(
          spec.file,
          spec.argv,
          { encoding: 'utf8', timeout: 30000, windowsHide: true, windowsVerbatimArguments: spec.windowsVerbatimArguments },
          (err, stdout) => resolve(err ? null : (stdout ?? '').trim() || null)
        );
      } catch {
        // a path cmd.exe cannot be given safely (a quote, a control character):
        // Windows forbids both in a file name, so this is a backstop
        resolve(null);
      }
    });
  }
  const configPresent = fs.existsSync(path.join(os.homedir(), '.claude.json'));
  return { cliPath, version, configPresent, ok: !!cliPath && !!version };
}
