// One-shot, CONTAINED `claude -p` runs (#758) — the seam #722 will share.
//
// ── WHY THIS MODULE IS ALLOWED TO EXIST AT ALL ─────────────────────────────
//
// `sessions/context-package.ts` records that a headless `claude -p` pass was
// considered and REJECTED for the neighbouring feature, citing #760: a `-p`
// probe in a temp cwd with `--permission-mode bypassPermissions` enumerated the
// machine's other live sessions, read the user's transcripts, and sent messages
// to six sessions across four unrelated projects. **A CWD IS NOT A SANDBOX**,
// and that finding names its own heirs — anything running a headless pass over
// a transcript inherits the question.
//
// This module is the answer, and the answer is the one the finding itself gives:
// *the real containment is not giving the turn a permission or a reason to act.*
// It is measured, not argued — `spike/findings/758-label-containment.md`,
// claude 2.1.272:
//
//   | run                                        | tools | MCP servers |
//   |--------------------------------------------|-------|-------------|
//   | control (no flags)                         |  33   | 1           |
//   | `--restricted` alone                       |  34   | 1           |
//   | `--strict-mcp-config` alone                |  33   | 0           |
//   | all three, as `CONTAINED_ARGS` below       |   0   | 0           |
//
// ⚠️ **`--restricted` ALONE WOULD HAVE REPRODUCED #760 ALMOST EXACTLY.** It
// removes the command runners (`Bash`, `PowerShell`, `Monitor`, `Workflow`,
// `CronCreate`, `RemoteTrigger`) and `WebFetch` — and LEAVES `Read`, `Glob`,
// `Grep` (read the user's transcripts) plus `SendMessage` and `ListAgents`
// (enumerate and message other sessions). The flag whose NAME sounds like
// containment is not the one that provides it. Every element of
// `CONTAINED_ARGS` is load-bearing and none substitutes for another.
//
// ── THE PROMPT GOES ON STDIN, AND THAT IS A CONTRACT ──────────────────────
//
// `resolveCliPath` returns **`claude.cmd`** on Windows, and argv bound for a
// `.cmd` goes through `execSpec`, which THROWS on a double quote and on control
// characters (#714). A transcript excerpt is made of both. Measured: `-p` with
// **no prompt argument reads the prompt from stdin**, through the shim as well
// as the exe (3.5–4.6 s, repeatable). So the argv here stays APP-AUTHORED —
// flags only — nothing untrusted ever meets cmd.exe's parser, and `execSpec`
// keeps its guard rather than being routed around. That is the whole
// proposition: #714's rule is never even approached.
//
// The `''` in `CONTAINED_ARGS` is an EMPTY ARGUMENT through that same shim, and
// it is not a leap of faith: `win-cmd.test.ts` builds a real `.cmd` and asserts
// `['a', '', 'b']` round-trips byte-exact. If it did not, the labeler would
// silently receive all 33 tools — the loudest possible silent failure.
import { errorText } from '../../shared/error-text';
import { ChildProcess, spawn } from 'child_process';
import { resolveCliPath } from './claude-cli-path';
import { execSpec } from '../transport/win-cmd';
import { buildEnv } from '../transport/env';
import { killTree } from '../transport/kill-tree';
import { trackChild } from '../diagnostics/live-children';
import type { Logger } from '../log/logger';
import type {
  OneShotFailure,
  OneShotRequest,
  OneShotResult,
  OneShotUsage,
} from '../extensibility/contributions';

/**
 * The containment posture, as one list so no caller can assemble a weaker one.
 *
 * Exported because it is the CONTRACT, and because `claude-mcp.test.ts`'s source
 * guard exempts this file on the strength of it: the exemption is earned by what
 * is in this array, and a test asserts that rather than trusting the comment.
 *
 * `--permission-mode default` and not `bypassPermissions`: measured, the CLI
 * REFUSES the combination anyway (`--restricted` + bypass → exit 1,
 * "bypassPermissions not supported in restricted mode"), so asking for it would
 * turn every label run into an error. `default` is Manual mode's config value —
 * see `AUTONOMY_PERMISSION_MODE` for why that spelling and not `manual`.
 */
export const CONTAINED_ARGS: readonly string[] = [
  // no built-in tools AT ALL — this is the one that empties the list
  '--tools',
  '',
  // drops the code runners and WebFetch, ignores user/project/local settings
  // files, confines file tools to the cwd, and refuses bypassPermissions
  '--restricted',
  // …and none of the user's own MCP servers. No `--mcp-config` is passed, so
  // this leaves the turn with nothing — including no Session Bus.
  '--strict-mcp-config',
  '--permission-mode',
  'default',
  // …and it is NOT A CONVERSATION, so it must not be saved as one (#1088).
  //
  // Without this every one-shot wrote a transcript into the project's own
  // history, beside the user's real conversations. The owner, opening the
  // history picker: "It lists all sorts of crap in there." Measured on this
  // repo's folder: 60 of the 70 newest rows were task-label requests, each
  // reading "Below is the recent transcript of a coding session…". The CLI's
  // own `--resume` picker was showing them too.
  //
  // MEASURED, CLI 2.1.288, with every other flag in this array: with it, no
  // project directory is created at all; without it, one transcript. The
  // flag "only works with --print", which is the only way this is ever run.
  '--no-session-persistence',
];

/** Small model, because a six-word label does not need a large one. */
export const DEFAULT_ONESHOT_MODEL = 'haiku';

/**
 * Measured at ~14 s for a 24 KB excerpt and ~4 s for a small one, so this is
 * roughly 3× the observed worst case. A labeler that hangs must give up rather
 * than hold a slot for ever; `killTree` is what makes the giving-up real.
 */
export const DEFAULT_ONESHOT_TIMEOUT_MS = 45_000;

/**
 * Enough for any label and its preamble, and a bound on a model that will not
 * stop talking. Not a failure for a PLAIN run: the label comes off the FIRST
 * LINE anyway (`sessions/ai-label.ts`), so a capped buffer still contains the
 * answer. A run that asked for `usage` (the idle note, and the labeler since
 * #1880) is one JSON object instead, and a capped one is unreadable: that run
 * fails as `cli-failed`, writing nothing and counting nothing. A one-line
 * answer on haiku is nowhere near the cap.
 */
export const MAX_ONESHOT_OUTPUT = 64 * 1024;

// The request and result shapes are the provider-neutral ones the `labels`
// capability declares (#1288); this module is Claude's implementation of it.
// `cwd`: `--restricted` confines the file tools to it — but the #760 lesson is
// that this is a convenience, not the containment. The containment is that
// there are no tools. `no-cli` means no `claude` on PATH.
export type { OneShotFailure, OneShotRequest, OneShotResult };

export interface OneShotDeps {
  log: Logger;
}

/**
 * Run one contained prompt and hand back what the CLI said.
 *
 * **NEVER REJECTS.** Every outcome is a resolved value, which is the same
 * discipline `providers/claude-mcp-cli.ts` and `providers/claude-mcp-health.ts` use and the reason fail-open (P6)
 * is structural here rather than a promise: the caller is a label refresher, and
 * a label that failed to arrive must cost the session nothing at all.
 */
export function runContainedPrompt(
  req: OneShotRequest,
  deps: OneShotDeps
): Promise<OneShotResult> {
  const started = Date.now();
  const ms = (): number => Date.now() - started;

  const cli = resolveCliPath();
  if (!cli) {
    // Not a warning: a machine without the CLI is a machine where this feature
    // is simply unavailable, and the app says so elsewhere (`preflight.ts`).
    deps.log.debug('one-shot skipped: no claude on PATH');
    return Promise.resolve({ ok: false, failure: 'no-cli', ms: ms() });
  }

  const args = [
    ...CONTAINED_ARGS,
    '--model',
    req.model ?? DEFAULT_ONESHOT_MODEL,
    // #1618: the result as one JSON object, which carries what the run spent.
    // Only when asked (the idle note, and the labeler since #1880); a run that
    // does not ask has the argv it always had.
    ...(req.usage ? ['--output-format', 'json'] : []),
    '-p',
  ];

  return new Promise<OneShotResult>((resolve) => {
    let spec: ReturnType<typeof execSpec>;
    try {
      // App-authored argv only. If a future edit ever puts the excerpt in here,
      // `execSpec` throws and this becomes a refusal instead of a shell
      // injection — which is why the call is guarded rather than trusted.
      spec = execSpec(cli, args);
    } catch (err) {
      deps.log.warn('one-shot argv refused', { error: errorText(err) });
      resolve({ ok: false, failure: 'spawn-failed', ms: ms(), detail: errorText(err) });
      return;
    }

    let child: ChildProcess;
    try {
      child = spawn(spec.file, spec.argv, {
        cwd: req.cwd,
        env: buildEnv(process.env),
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        windowsVerbatimArguments: spec.windowsVerbatimArguments,
      });
    } catch (err) {
      // `spawn` reports some failures as an 'error' event and THROWS others
      // (ENOMEM and friends) — the same asymmetry `killTree` documents.
      deps.log.warn('one-shot spawn threw', { error: errorText(err) });
      resolve({ ok: false, failure: 'spawn-failed', ms: ms(), detail: errorText(err) });
      return;
    }
    trackChild('oneshot', child); // the #719 heartbeat's own-children count

    let out = '';
    let err = '';
    let truncated = false;
    let settled = false;
    let timer: NodeJS.Timeout | null = null;

    const finish = (result: OneShotResult): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };

    child.stdout?.on('data', (d: Buffer | string) => {
      if (out.length >= MAX_ONESHOT_OUTPUT) {
        truncated = true;
        return;
      }
      out += String(d);
      if (out.length > MAX_ONESHOT_OUTPUT) {
        out = out.slice(0, MAX_ONESHOT_OUTPUT);
        truncated = true;
      }
    });
    child.stderr?.on('data', (d: Buffer | string) => {
      if (err.length < 4_096) err += String(d);
    });

    // OUR timer, not `execFile`'s — and `killTree` rather than `kill()`, because
    // through the `.cmd` shim the process we hold is cmd.exe and the 230 MB
    // `claude.exe` is its child. Killing the shim alone would leave a model call
    // running with nobody waiting for it. Proven abandonable: a 1,500 ms
    // deadline ended a live turn at 1,534 ms.
    const timeoutMs = req.timeoutMs ?? DEFAULT_ONESHOT_TIMEOUT_MS;
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) killTree(child);
        deps.log.warn('one-shot timed out', { timeoutMs });
        finish({ ok: false, failure: 'timeout', ms: ms() });
      }, timeoutMs);
    }

    child.on('error', (e) => {
      deps.log.warn('one-shot failed to start', { error: errorText(e) });
      finish({ ok: false, failure: 'spawn-failed', ms: ms(), detail: errorText(e) });
    });

    child.on('close', (code) => {
      if (code === 0 && req.usage) {
        const read = readJsonResult(out);
        if (!read.ok) {
          deps.log.warn('one-shot answer unreadable', { reason: read.reason, truncated });
          finish({ ok: false, failure: 'cli-failed', ms: ms(), detail: read.reason });
          return;
        }
        finish({ ok: true, text: read.text, ms: ms(), truncated, ...(read.usage ? { usage: read.usage } : {}) });
        return;
      }
      if (code === 0) {
        finish({ ok: true, text: out, ms: ms(), truncated });
        return;
      }
      // A bad model name exits 1 in ~1.6 s; a rate limit lands here too. One
      // line at warn, not per-attempt noise — the caller's own debounce is what
      // stops this repeating.
      deps.log.warn('one-shot exited non-zero', { code, stderr: err.slice(-300) });
      finish({ ok: false, failure: 'cli-failed', ms: ms(), detail: err.slice(-300) });
    });

    // THE PROMPT, on stdin, never as an argument. `end()` closes the pipe, which
    // is what tells `-p` the prompt is complete.
    child.stdin?.on('error', () => {
      /* the CLI may close stdin first; `close` carries the verdict */
    });
    child.stdin?.end(req.prompt);
  });
}

/** What `readJsonResult` makes of `--output-format json`'s stdout. */
export type JsonResultRead = { ok: true; text: string; usage?: OneShotUsage } | { ok: false; reason: string };

/** A token count, or 0: a field the CLI left out (or sent null) adds nothing. */
function tokenCount(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0;
}

/**
 * Read the ONE result object `-p --output-format json` prints (#1618).
 *
 * The shape is the CLI's own result message, read from the zod schema embedded
 * in the PATH binary (2.1.337): `result` (the answer), `is_error`, `usage`
 * (`input_tokens`, `output_tokens`, `cache_read_input_tokens`,
 * `cache_creation_input_tokens`, the last two nullable) and `modelUsage`, keyed
 * by the model id that was billed. One model per run here, so the first key
 * names it; with more than one, the price would be a guess, so none is named.
 *
 * Untrusted output, read tolerantly: anything that is not that object is a
 * refusal with a reason, and the caller treats it as a failed run.
 */
export function readJsonResult(stdout: string): JsonResultRead {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout.trim());
  } catch {
    return { ok: false, reason: 'not JSON' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, reason: 'not an object' };
  const r = parsed as Record<string, unknown>;
  if (r.is_error === true) return { ok: false, reason: 'the CLI reported an error' };
  if (typeof r.result !== 'string') return { ok: false, reason: 'no result text' };
  const u = r.usage && typeof r.usage === 'object' ? (r.usage as Record<string, unknown>) : undefined;
  if (!u) return { ok: true, text: r.result };
  const models =
    r.modelUsage && typeof r.modelUsage === 'object' && !Array.isArray(r.modelUsage)
      ? Object.keys(r.modelUsage)
      : [];
  return {
    ok: true,
    text: r.result,
    usage: {
      tokens: {
        input: tokenCount(u.input_tokens),
        output: tokenCount(u.output_tokens),
        cacheRead: tokenCount(u.cache_read_input_tokens),
        cacheCreate: tokenCount(u.cache_creation_input_tokens),
      },
      ...(models.length === 1 ? { model: models[0] } : {}),
    },
  };
}
