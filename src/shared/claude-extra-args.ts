// Your own command-line options for Claude sessions (issue 1651).
//
// Settings ▸ AIs ▸ Claude holds a few extra `claude` options, one per line,
// and a new session can carry its own. Switchboard appends them after its own
// when it starts a Claude session (`main/providers/claude.ts`). This module is
// the ONE checker, used by the settings form for its messages and by main,
// which checks again at every door: the save, `sessions:create`, and the argv
// builder itself, so a hand-edited workspace file or a crafted IPC call meets
// the same rules as the form.
//
// ── ONE LINE IS ONE OPTION ──────────────────────────────────────────────────
//
//   --flag               sent as `--flag`
//   --flag=value         sent as `--flag=value`
//   --flag some value    sent as ONE element, `--flag=some value`
//   -x                   a short option on its own, with no value
//
// The value is always joined to its option with `=`, never sent as a separate
// element. The CLI (commander) takes `--name=value` for every option that has
// a value, and REFUSES it for one that has none (measured, 2.1.337:
// `--verbose=purge` -> "error: unknown option '--verbose=purge'", exit 1). So a
// word can never end up on the command line on its own, where the CLI would
// read it as a subcommand (`claude purge`, `claude update`) or as a prompt.
// For the same reason a line that does not start with `-` is refused, and so
// are `--` (everything after it would be read as words) and combined short
// options such as `-dc` (where a letter can turn into a value).
//
// ── WHAT IS REFUSED, AND WHY (the deny-list) ────────────────────────────────
//
// A CLI CONTRACT, NOT GUESSED. Built from what Switchboard itself passes
// (`claude.ts` `buildSpawn`, the stream route; the terminal route was deleted in
// #952), checked against the Agent SDK's argument builder in the VS Code
// extension (2.1.332), which appends its own `extraArgs` LAST with no list at
// all, and against `claude --help` and the options declared inside the PATH
// binary (2.1.337), hidden ones included.
//
// Why a list is needed at all: the CLI keeps the LAST value of an option that
// takes one. An extra `--permission-mode` after ours would replace the mode the
// session's chip shows; an extra `--settings` would replace the file that
// carries the hooks Switchboard reads a session's state from. So every option
// Switchboard passes itself is refused, and so is anything that moves the
// session out of this window, decides its conversation, or changes how its
// permissions work behind the mode chip. In doubt, refused (Dan, 2026-12-14:
// "options Switchboard depends on are refused with a reason").
//
// Compared case-insensitively, by the part before `=`, and `--no-<name>` counts
// as `<name>`: the CLI is case-sensitive and would refuse the odd spellings
// itself, but refusing here is the safe side.
import { CMD_META, CONTROL_CHAR } from './command-line-chars';

/** Why a line was refused. The renderer words each one (`claudeExtraArgs.reason.*`). */
export type ExtraArgReason =
  // the line's shape
  | 'not-an-option'
  | 'bare-dashes'
  | 'short-with-value'
  | 'combined-short'
  | 'bad-name'
  | 'characters'
  | 'too-long'
  | 'too-many'
  // the deny-list
  | 'transport'
  | 'conversation'
  | 'elsewhere'
  | 'exits'
  | 'permissions'
  | 'wiring'
  | 'setting';

/** The reasons a deny-list entry can carry. */
export type DeniedReason = Extract<
  ExtraArgReason,
  'transport' | 'conversation' | 'elsewhere' | 'exits' | 'permissions' | 'wiring' | 'setting'
>;

/** The AI these options are for: the Claude Code adapter's id (`main/providers/claude.ts`). */
export const CLAUDE_PROVIDER_ID = 'claude-code';

/** Same limits as a custom ACP AI's arguments. */
export const MAX_EXTRA_ARGS = 32;
export const MAX_EXTRA_ARG_LENGTH = 1000;

/**
 * The options Switchboard will not pass on, by name, with the reason.
 *
 * Grouped by reason; each group says what it is about. Keep a name in the form
 * the CLI declares (long names with `--`, short ones with `-`).
 */
const DENIED_GROUPS: ReadonlyArray<readonly [DeniedReason, readonly string[]]> = [
  // Switchboard talks to the session through these. Every one is in the argv
  // `claude.ts` builds, or changes the shape of what comes back on it.
  [
    'transport',
    [
      '--output-format',
      '--input-format',
      '--verbose',
      '--permission-prompt-tool',
      '--permission-prompts',
      '--replay-user-messages',
      '--include-partial-messages',
      '--include-hook-events',
      '--forward-subagent-text',
      '--json-schema',
      '--result-format',
      '--sdk-url',
      '--transport',
      '--messaging-socket-path',
      '--await-initialize',
      '--initialize-fields',
    ],
  ],
  // Which conversation a session starts or resumes is Switchboard's: the card
  // keeps its conversation, and a resume is `--resume` with the card's id.
  // A worktree made at launch moves the session to a folder the card does not
  // know, where its conversation is filed under another name.
  [
    'conversation',
    [
      '--resume',
      '-r',
      '--continue',
      '-c',
      '--session-id',
      '--fork-session',
      '--resume-session-at',
      '--resume-drops-turn',
      '--rewind-files',
      '--from-pr',
      '--teleport',
      '--no-session-persistence',
      '--session-began-as-copy',
      '--parent-session-id',
      '--worktree',
      '-w',
      '--tmux',
    ],
  ],
  // These run the session somewhere other than this window.
  [
    'elsewhere',
    [
      '--bg',
      '--background',
      '--cloud',
      '--remote',
      '--environment',
      '--desktop',
      '--attach-serve',
    ],
  ],
  // These make the CLI print something and stop, instead of starting a session.
  ['exits', ['--print', '-p', '--help', '-h', '--version', '-v']],
  // The session's mode (ask, plan, auto-edit, full auto) decides these, and the
  // chip shows it. One of these would make the chip say one thing while the
  // session does another. (`--allowedTools` is passed by Switchboard too, for
  // its own note tools.)
  [
    'permissions',
    [
      '--permission-mode',
      '--dangerously-skip-permissions',
      '--allow-dangerously-skip-permissions',
      '--allowedtools',
      '--allowed-tools',
      '--inherit-permission-mode',
    ],
  ],
  // How Switchboard connects to the session: the settings file carries the
  // hooks it reads a session's state from, the MCP config carries the session
  // bus. A second one replaces or clashes with ours; the others switch hooks or
  // MCP servers off (and `--bare` also stops the CLI reading the subscription
  // sign-in).
  [
    'wiring',
    ['--settings', '--mcp-config', '--bare', '--safe-mode', '--managed-settings', '--managed-settings-in-initialize'],
  ],
  // Switchboard has a setting for these, which turns them on through the
  // session's control channel.
  ['setting', ['--remote-control', '--rc', '--prompt-suggestions']],
  // NOT HERE ON PURPOSE: `--fast-mode` (issue 1984). Switchboard never sets
  // fast mode: it passes no `--fast-mode`, writes no `fastMode` into the
  // session's settings file, and its only `apply_flag_settings` is
  // `{effortLevel}` (`main/providers/claude-effort.ts`). It only READS the
  // CLI's verdict, `fast_mode_state` on `system:init` and `result`, for the
  // footer badge (issue 1793). In the PATH CLI (2.1.337) `--fast-mode <on|off>`
  // is a hidden option that sets the session's `fastMode` flag setting; the
  // badge then shows whether fast mode really serves the session, whoever
  // asked for it. Nothing of Switchboard's to replace, so it stays allowed.
];

/** name (lower case) -> why it is refused */
export const DENIED_OPTIONS: ReadonlyMap<string, DeniedReason> = new Map(
  DENIED_GROUPS.flatMap(([reason, names]) => names.map((n) => [n.toLowerCase(), reason] as const))
);

/** One refused line, and why. */
export interface ExtraArgProblem {
  line: string;
  reason: ExtraArgReason;
}

/** What `settings:setClaudeExtraArgs` answers: saved, or the refused lines and why. */
export type ClaudeExtraArgsSave = { ok: true; lines: string[] } | { ok: false; problems: ExtraArgProblem[] };

export interface ExtraArgsCheck {
  /** the lines, trimmed, blanks dropped: what is saved and shown */
  lines: string[];
  /** the argv elements of the lines that passed, in order */
  argv: string[];
  /** the lines that passed (a subset of `lines`, in order) */
  usable: string[];
  /** the lines that did not, and why */
  problems: ExtraArgProblem[];
}

const LONG_NAME = /^--[A-Za-z0-9][A-Za-z0-9-]*$/;
const SHORT = /^-[A-Za-z0-9]$/;

/** Text from a box, one option per line: trimmed, blank lines dropped. */
export function extraArgLinesOf(text: string): string[] {
  return text
    .split(/\r\n|\r|\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '');
}

/**
 * Whatever was stored or sent, as lines: a list of strings, else nothing.
 * A non-string entry is dropped rather than failing the list; the check below
 * still runs on what is left.
 */
export function storedExtraArgLines(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((v): v is string => typeof v === 'string')
    .map((l) => l.trim())
    .filter((l) => l !== '');
}

/** The option's name as the deny-list keys it, or null for a line that is not an option. */
function deniedNameOf(name: string): DeniedReason | undefined {
  const lower = name.toLowerCase();
  const direct = DENIED_OPTIONS.get(lower);
  if (direct) return direct;
  // `--no-verbose` and the like: the negation of a refused option is refused
  if (lower.startsWith('--no-')) return DENIED_OPTIONS.get(`--${lower.slice(5)}`);
  return undefined;
}

/** One line -> its argv element, or the reason it is refused. */
export function checkExtraArgLine(line: string): { arg: string } | { reason: ExtraArgReason } {
  if (line.length > MAX_EXTRA_ARG_LENGTH) return { reason: 'too-long' };
  if (CONTROL_CHAR.test(line) || CMD_META.test(line)) return { reason: 'characters' };
  if (!line.startsWith('-')) return { reason: 'not-an-option' };
  if (line === '-' || line === '--') return { reason: 'bare-dashes' };
  if (!line.startsWith('--')) {
    // a short option: `-x` on its own and nothing else
    const head = line.split(/\s+/)[0];
    if (!SHORT.test(head)) {
      return /^-[A-Za-z0-9]+$/.test(head) ? { reason: 'combined-short' } : { reason: 'bad-name' };
    }
    const denied = deniedNameOf(head);
    if (denied) return { reason: denied };
    if (head !== line) return { reason: 'short-with-value' };
    return { arg: line };
  }
  // a long option: the name runs to the first `=` or whitespace
  const m = /^(--[^=\s]*)(?:(=)([\s\S]*)|\s+([\s\S]*))?$/.exec(line);
  const name = m?.[1] ?? '';
  if (!LONG_NAME.test(name)) return { reason: 'bad-name' };
  const denied = deniedNameOf(name);
  if (denied) return { reason: denied };
  const value = m?.[2] === '=' ? m[3] : m?.[4];
  return { arg: value === undefined ? name : `${name}=${value}` };
}

/** Check a set of lines (already split; `extraArgLinesOf` or `storedExtraArgLines`). */
export function checkExtraArgs(lines: readonly string[]): ExtraArgsCheck {
  const clean = lines.map((l) => l.trim()).filter((l) => l !== '');
  const out: ExtraArgsCheck = { lines: clean, argv: [], usable: [], problems: [] };
  clean.forEach((line, i) => {
    if (i >= MAX_EXTRA_ARGS) {
      out.problems.push({ line, reason: 'too-many' });
      return;
    }
    const r = checkExtraArgLine(line);
    if ('arg' in r) {
      out.argv.push(r.arg);
      out.usable.push(line);
    } else {
      out.problems.push({ line, reason: r.reason });
    }
  });
  return out;
}

/**
 * Which of `lines` the CLI named in its error, from its stderr (issue 1651's
 * fail-open half: the start error names the option).
 *
 * The CLI (commander) says `error: unknown option '--x'` or
 * `error: option '--x <value>' argument 'y' is invalid.` and exits 1, before
 * it does anything else. So: the last line that starts with `error:`, and the
 * first of our lines whose option name appears in it as a whole word. Null
 * when the CLI named none of them (an unrelated failure).
 */
export function refusedExtraArg(lines: readonly string[], stderr: string): string | null {
  const errors = stderr
    .split(/\r\n|\r|\n/)
    .map((l) => l.trim())
    .filter((l) => /^error:/i.test(l));
  const said = errors[errors.length - 1];
  if (!said) return null;
  for (const line of lines) {
    const name = /^-{1,2}[A-Za-z0-9][A-Za-z0-9-]*/.exec(line)?.[0];
    if (!name) continue;
    // the name, not followed by more of a name: `--model` must not match `--model-x`
    const at = said.indexOf(name);
    if (at < 0) continue;
    const next = said.charAt(at + name.length);
    if (next === '' || !/[A-Za-z0-9-]/.test(next)) return line;
  }
  return null;
}
