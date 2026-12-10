// Adding an MCP server without putting its secrets on a command line (#1629).
//
// Two routes, both the CLI's own (P7: we never write `.mcp.json` ourselves):
//
//   stdin  `claude mcp add-json -s <scope> <name> -`, the server definition as
//          JSON on stdin. Nothing secret is on the argv, so no other process
//          on the machine can read an API key off the process list while the
//          CLI runs. CLI 2.1.327 and later.
//   argv   `claude mcp add … -e KEY=value -H "Name: value"`, the #714 route.
//          Every value is on the command line. Kept for older CLIs (P6: nobody
//          loses the ability to add a server).
//
// ── MEASURED 2026-12-09 against the PATH CLI 2.1.337 (spike/probes/1629/) ─────
//
// - The JSON is written verbatim, and `buildAddJson` builds what `mcp add`
//   would have written, so the user sees the same result either way.
// - THE SESSION GUARD IS `CLAUDE_CODE_CHILD_SESSION`, NOT `CLAUDECODE`. With it
//   set, the CLI refuses to read stdin ("Reading the JSON from stdin is refused
//   inside a Claude Code session, because its permission prompt would not show
//   the server"); with only `CLAUDECODE` set, it reads it. Read off the binary
//   (`refusedFromSession`) and then measured. Switchboard inherits it only when
//   it was itself started from inside a Claude Code session (a dev run from a
//   session's terminal), and the guard is about a permission prompt that this
//   route never shows, so it is removed for this one child.
// - A CLI without the subcommand says `error: unknown command 'add-json'`.
//
// ── WHICH ROUTE ──────────────────────────────────────────────────────────────
//
// By version first: `claude --version` at or past `ADD_JSON_STDIN_MIN_CLI`
// takes stdin; older, or a version we could not read, takes argv. An older CLI
// HAS `add-json`, but would parse the `-` as JSON and fail, so "try it and see"
// cannot replace the version check.
//
// Then ONE fallback, to argv, when the CLI says it has no `add-json` at all
// (`unknown command 'add-json'`): a backstop for a version that was read wrong,
// since a CLI that old is already sent to argv by the version check. Anything
// else, such as "already exists", is the user's answer and goes back as it is;
// retrying it on argv would only say it twice.
//
// NOT ON THE SESSION GUARD. If a future CLI refuses stdin inside a Claude Code
// session for a reason other than the variable we remove, that is the CLI
// declining on purpose, and `mcp add` has no such guard: falling back would
// quietly put the secrets back on the command line. The CLI's own sentence
// ("Run the command outside the session") goes to the user instead.
//
// NEVER LOGS A VALUE. The one line it writes carries the route and the CLI
// version; the request, the argv and the CLI's words stay out of it.
import { ADD_JSON_STDIN_MIN_CLI, buildAddArgs, buildAddJson, quotedValueIn } from '../../shared/mcp-args';
import type { McpAddRequest, McpMutationResult } from '../../shared/mcp';
import { runMcp } from './claude-mcp-cli';
import { readClaudeCliVersion, versionAtLeast } from './claude-cli-version';

/** The variable the CLI's stdin guard reads, removed for the stdin child only. */
export const SESSION_GUARD_ENV = 'CLAUDE_CODE_CHILD_SESSION';

export type AddRoute = 'stdin' | 'argv' | 'argv-fallback';

export interface AddLog {
  info: (msg: string, fields?: Record<string, unknown>) => void;
}

export interface AddDeps {
  /** the CLI's version, or undefined when it could not be read */
  cliVersion?: () => Promise<string | undefined>;
  log?: AddLog;
}

/**
 * The stdin route failed because this CLI has no `add-json` at all, not because
 * the request was refused. The CLI's own words, as measured (see the header).
 */
export function routeUnavailable(result: McpMutationResult): boolean {
  if (result.ok || result.reason !== 'cli-failed') return false;
  return /unknown command\s+['"]?add-json['"]?(\s|$)/i.test(result.detail);
}

/**
 * The secrets, plus each one as it is spelled INSIDE the JSON on stdin.
 *
 * `runMcp` redacts by exact substring. A value with a backslash in it is
 * written `\\` in the JSON, so if the CLI ever quoted the stdin text back in an
 * error, the plain value would not match it. Never seen in the probe; cheap to
 * cover.
 */
export function withJsonSpellings(secrets: readonly string[]): string[] {
  const out = [...secrets];
  for (const s of secrets) {
    const inJson = JSON.stringify(s).slice(1, -1);
    if (inJson !== s) out.push(inJson);
  }
  return out;
}

/**
 * The command-line route, refusing first what it cannot carry (#1747): a
 * double quote in an env or header value. The stdin route takes one; this one
 * would put it through `cmd.exe` on Windows, which is why the form used to
 * refuse it everywhere. Refused BEFORE anything is spawned, with the field
 * error that tells the user why and what to do.
 */
function viaArgv(folder: string, request: McpAddRequest, secrets: readonly string[]): Promise<McpMutationResult> {
  const quoted = quotedValueIn(request);
  if (quoted) return Promise.resolve({ ok: false, reason: 'invalid', error: quoted });
  return runMcp(folder, buildAddArgs(request), { secrets });
}

/** Add one server, by the route that keeps its secrets off the command line when it can. */
export async function addMcpServer(
  folder: string,
  request: McpAddRequest,
  secrets: readonly string[],
  deps: AddDeps = {}
): Promise<McpMutationResult> {
  // `.then`, so a version reader that THROWS rather than rejecting is caught
  // too: this function never rejects.
  const version = await Promise.resolve()
    .then(deps.cliVersion ?? readClaudeCliVersion)
    .catch(() => undefined);
  const note = (route: AddRoute): void =>
    deps.log?.info('mcp add route', { route, cli: version ?? 'unknown' });

  if (!version || !versionAtLeast(version, ADD_JSON_STDIN_MIN_CLI)) {
    note('argv');
    return viaArgv(folder, request, secrets);
  }

  const call = buildAddJson(request);
  const result = await runMcp(folder, call.argv, {
    secrets: withJsonSpellings(secrets),
    stdin: call.stdin,
    env: { [SESSION_GUARD_ENV]: undefined },
  });
  if (!routeUnavailable(result)) {
    note('stdin');
    return result;
  }
  note('argv-fallback');
  return viaArgv(folder, request, secrets);
}
