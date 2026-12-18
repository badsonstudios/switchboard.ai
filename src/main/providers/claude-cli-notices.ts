// The notices Claude Code sends about the conversation itself, recognised
// (issue 1660). Pure: no I/O, no state.
//
// THE CARRIER. Each arrives as Claude's ordinary `system` / `informational`
// frame. Its outbound schema, read off the PATH CLI 2.1.337:
//
//   {type:"system", subtype:"informational", content:string,
//    level:"info"|"notice"|"suggestion"|"warning",
//    tag?: string   // "Opaque feature tag on a line a host may treat
//                   //  specially; absent on ordinary lines. Hosts ignore
//                   //  values they do not know."
//    ...}
//
// The CLI sends many such lines (managed-settings notices, hook messages,
// plugin warnings). Switchboard draws ONLY the ones recognised here; everything
// else stays dropped, as it always was. The 2.1.332 VS Code extension draws
// every non-`info` line instead; following it would be a different feature.
//
// ── "earlier messages weren't loaded" ──────────────────────────────────────
//
// Sent by the stream-json query loop after the first message the user sends to
// a resumed session whose earlier rows could not be loaded (class `jn`,
// `headless_cut_off_notice`). Level `warning`, NO `tag`, and the text from ONE
// template (`kba`):
//
//   `${e} weren't loaded. Claude won't see them, so repeat anything it still needs.`
//   e = "Messages in this session from before <when>"   (the cut's time)
//     | "Earlier messages in this session"              (no usable time)
//
// With no tag, the template IS the recognition: anchored at both ends, so a
// line that merely mentions it does not match. If a later CLI rewords it, this
// stops matching and nothing is drawn: fail-open, never a wrong row.
//
// ── NOT HERE: "part of this session couldn't be saved" ─────────────────────
//
// Real (`tag:"conversation_not_saved"`), but the CLI sends it only when its
// entrypoint is VS Code or Claude Desktop, which a Switchboard session is not.
// `spike/findings/1660-save-and-resume-notices.md` has the code and the reason
// it is not built.
import { CLI_NOTICE_TEXT_MAX, type CliNotice } from '../../shared/cli-notice';

/** `when` is the CLI's own short date; a line, never a paragraph. */
const HISTORY_NOT_LOADED =
  /^(?:Earlier messages in this session|Messages in this session from before [^\r\n]{1,80}) weren['\u2019]t loaded\. Claude won['\u2019]t see them, so repeat anything it still needs\.$/;

/**
 * The notice an `informational` frame carries, or `null` for a line that is
 * not one Switchboard knows. Never throws: the frame is another process's.
 *
 * (Issue 2006's "Autocompact is thrashing" is not here: it is an API-error
 * MESSAGE, not an informational line, so it is read where messages are
 * derived, `claude-transcript.ts` `apiErrorNoticeOf`.)
 */
export function cliNoticeOf(m: Record<string, unknown>): CliNotice | null {
  if (m.type !== 'system' || m.subtype !== 'informational') return null;
  if (typeof m.content !== 'string') return null;
  const text = m.content.trim();
  if (text === '' || text.length > CLI_NOTICE_TEXT_MAX) return null;
  if (m.level === 'warning' && HISTORY_NOT_LOADED.test(text)) {
    return { kind: 'history-not-loaded', text };
  }
  return null;
}
