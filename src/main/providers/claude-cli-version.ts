// The PATH CLI's version, asked of the CLI itself (`claude --version`), and the
// comparison that gates a feature on it.
//
// The MCP add route reads it (#1629): `mcp add-json <name> -` only reads stdin
// from 2.1.327 on. `versionAtLeast` lives here rather than in the hook listener
// that introduced it (#1612) so a provider module does not import the hooks
// server to compare two numbers; `hook-listener.ts` re-exports it.
//
// NOT CACHED: the CLI updates itself while the app runs, and the add route asks
// once per Add press, which is rare and already waits on a process.
//
// Never rejects. No CLI, a failed or slow run, or an unreadable answer is
// `undefined`, and every caller treats `undefined` as "old": the route every
// CLI understands.
import { resolveCliPath } from './claude-cli-path';
import { parseClaudeVersion } from './claude-detect';
import { runCapture } from '../transport/run-capture';

/** Long enough for a cold start behind antivirus, short enough not to hang a button. */
export const VERSION_TIMEOUT_MS = 10_000;

/** `a >= b` for dotted version numbers (`2.1.322`); false if either is not one. */
export function versionAtLeast(a: string, b: string): boolean {
  const pa = /^(\d+)\.(\d+)\.(\d+)/.exec(a);
  const pb = /^(\d+)\.(\d+)\.(\d+)/.exec(b);
  if (!pa || !pb) return false;
  for (let i = 1; i <= 3; i++) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d !== 0) return d > 0;
  }
  return true;
}

export async function readClaudeCliVersion(): Promise<string | undefined> {
  try {
    const cli = resolveCliPath();
    if (!cli) return undefined;
    const r = await runCapture(cli, ['--version'], { signal: AbortSignal.timeout(VERSION_TIMEOUT_MS) });
    return r.code === 0 ? parseClaudeVersion(r.stdout) : undefined;
  } catch {
    return undefined;
  }
}
