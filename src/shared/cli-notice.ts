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
// block, so a second notice (issue 1707's "gave up compacting by itself") is a
// new kind and a new arm in the renderer, not a new block type threaded through
// every reader. A kind the renderer does not know draws nothing (fail-open).
//
// Shared because both sides read it: main builds it, the renderer draws it.

/**
 * Which notice this is.
 *
 * `history-not-loaded`: a resumed session's earlier messages could not be
 * loaded, so the AI is working without them. Read off the PATH CLI 2.1.337
 * (`spike/findings/1660-save-and-resume-notices.md`).
 */
export type CliNoticeKind = 'history-not-loaded';

export interface CliNotice {
  kind: CliNoticeKind;
  /**
   * The CLI's own sentence, verbatim and bounded. Untrusted text from another
   * process: drawn as text, never as markup.
   */
  text: string;
}

/** The longest notice text kept. The CLI's own sentences are well under it. */
export const CLI_NOTICE_TEXT_MAX = 400;

/** Every kind this build knows, for a renderer that must refuse the rest. */
export const CLI_NOTICE_KINDS: readonly CliNoticeKind[] = ['history-not-loaded'];

export function isCliNoticeKind(k: unknown): k is CliNoticeKind {
  return typeof k === 'string' && (CLI_NOTICE_KINDS as readonly string[]).includes(k);
}
