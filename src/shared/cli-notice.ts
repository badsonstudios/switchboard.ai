// A notice Claude Code itself sends about the conversation (issue 1660).
//
// The CLI tells its own clients some things about the session that are not a
// reply, a tool call or a status: that a resumed conversation came back without
// its earlier messages, for one. Over stream-json each is an ordinary
// `system` / `informational` frame; main recognises the few it knows
// (`main/providers/claude-cli-notices.ts`) and the Feed draws each as ONE calm,
// persistent line in the conversation. Never a toast: it is part of what the
// conversation is.
//
// ONE BLOCK, MANY KINDS. Each notice is a `kind` on the same `cli-notice`
// block, so a second notice (issue 2006's "compaction is thrashing", issue
// 2015's "auto mode blocked these steps") is a new kind and a new arm in the
// renderer, not a new block type threaded through every reader. A kind the
// renderer does not know draws nothing (fail-open).
//
// Shared because both sides read it: main builds it, the renderer draws it.

/**
 * Which notice this is.
 *
 * `history-not-loaded`: a resumed session's earlier messages could not be
 * loaded, so the AI is working without them. Read off the PATH CLI 2.1.337
 * (`spike/findings/1660-save-and-resume-notices.md`).
 *
 * `autocompact-thrashing` (issue 2006): the CLI stopped the turn because the
 * context refilled to the limit right after each automatic compaction. Unlike
 * the others it is not a line of its own: the CLI sends it as the turn's
 * API-error message, so it rides on that message's `assistant` block
 * (`FeedBlock.cliNotice`) and the renderer draws the block as this line.
 * `spike/findings/2006-autocompact-thrashing.md`.
 *
 * `auto-mode-blocked` (issue 2015): the turn ended with steps Claude Code's
 * auto mode refused, listed in `steps`. Placed at the turn's end, from the
 * stream only. `spike/findings/2015-auto-mode-blocked.md`.
 */
export type CliNoticeKind = 'history-not-loaded' | 'autocompact-thrashing' | 'auto-mode-blocked';

/**
 * One step auto mode refused (issue 2015), as the CLI reported it. Every field
 * is untrusted text from another process, bounded by main, drawn as text.
 */
export interface BlockedStep {
  /** the tool's name, as the CLI gave it (`Bash`, `Edit`, `mcp__x__y`) */
  tool: string;
  /** what it would have acted on: the command, the file or the address; absent when the input names none */
  target?: string;
  /** the CLI's own reason, when it gave one */
  reason?: string;
}

export interface CliNotice {
  kind: CliNoticeKind;
  /**
   * The CLI's own sentence, verbatim and bounded. Untrusted text from another
   * process: drawn as text, never as markup. Empty for `auto-mode-blocked`,
   * whose words are its `steps`.
   */
  text: string;
  /** `auto-mode-blocked` only: what was refused, in the order the CLI listed it */
  steps?: BlockedStep[];
}

/** The longest notice text kept. The CLI's own sentences are well under it. */
export const CLI_NOTICE_TEXT_MAX = 400;

/** How many blocked steps one notice lists; the rest are counted, not drawn. */
export const BLOCKED_STEPS_MAX = 8;
/** The longest command, path or address kept for a blocked step. */
export const BLOCKED_TARGET_MAX = 200;
/** The longest reason kept for a blocked step. */
export const BLOCKED_REASON_MAX = 300;
/** The longest tool name kept for a blocked step. */
export const BLOCKED_TOOL_MAX = 80;

/** Every kind this build knows, for a renderer that must refuse the rest. */
export const CLI_NOTICE_KINDS: readonly CliNoticeKind[] = [
  'history-not-loaded',
  'autocompact-thrashing',
  'auto-mode-blocked',
];

export function isCliNoticeKind(k: unknown): k is CliNoticeKind {
  return typeof k === 'string' && (CLI_NOTICE_KINDS as readonly string[]).includes(k);
}
