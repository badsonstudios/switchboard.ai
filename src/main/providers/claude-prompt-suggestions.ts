// Claude Code's suggested next prompt (#1635): the two control requests, the
// frame, and the user's own off switch.
//
// ── THE CONTRACT, MEASURED (PATH CLI 2.1.337, 2026-12-10) ─────────────────────
//
// `spike/findings/1635-prompt-suggestions.md`; probes in `spike/probes/1635/`.
//
//  * `initialize {promptSuggestions: true}` turns it on. Written the instant
//    the process spawns it is answered (3/3), and it has to arrive BEFORE the
//    first prompt: a second `initialize` after the session has started takes
//    the option only behind a gate. The `--prompt-suggestions` flag would also
//    work on 2.1.337, but an older CLI refuses to start on a flag it does not
//    know, while it ignores an `initialize` field (P6).
//  * The frame is `{type:"prompt_suggestion", suggestion, uuid, session_id,
//    written_at?}`, at most one per turn, ~1.2 s AFTER the turn's `result`.
//    Turn 1 never draws one; an interrupted or a permission-denied turn does.
//  * ⚠️ EACH SUGGESTION IS AN EXTRA MODEL REQUEST on the session's own model
//    (measured: ~500 input tokens, a cache read of the whole conversation, a
//    few output tokens). The CLI skips it near the plan's limit and on
//    extra-usage billing. The Settings switch says so.
//  * ⚠️ `set_prompt_suggestions_paused {paused}` is ACKNOWLEDGED BUT NOT
//    HONOURED on 2.1.337 (a server-side gate; measured by usage). It is sent
//    anyway, for the build that honours it; the host also stops SHOWING them.
//  * `promptSuggestionEnabled: false` in settings: the CLI honours it itself.
//    `userTurnedSuggestionsOff` reads the user's file too, so a session for a
//    user who said no is not even asked.
//
// Kept apart from `claude-protocol.ts` on purpose: the whole feature is these
// few functions, and they can be read without the rest of the wire.
import fs from 'fs';
import { clipCodeUnits } from '../../shared/clip-text';
import { controlRequest, StreamControlRequest } from './claude-protocol';
import { userSettingsPath } from './claude-mcp-config';

/** The longest suggestion kept. The CLI's are a line; this bounds a bad one. */
export const PROMPT_SUGGESTION_MAX = 2000;

/** `initialize` asking for suggestions — the only field it carries. */
export function promptSuggestionsInitRequest(requestId: string): StreamControlRequest {
  return controlRequest(requestId, { subtype: 'initialize', promptSuggestions: true });
}

/**
 * `set_prompt_suggestions_paused`. STRICT boolean: the CLI refuses anything
 * else (measured: `"yes"` -> "expected boolean, received string"), and a
 * refusal before the wire beats one after it.
 */
export function promptSuggestionsPausedRequest(
  requestId: string,
  paused: unknown
): StreamControlRequest | null {
  if (typeof paused !== 'boolean') return null;
  return controlRequest(requestId, { subtype: 'set_prompt_suggestions_paused', paused });
}

/**
 * The suggestion a `prompt_suggestion` frame carries, or `null` for any other
 * frame and for one with nothing usable in it (blank, or not a string).
 * Trimmed, and clipped at `PROMPT_SUGGESTION_MAX`.
 */
export function readPromptSuggestion(frame: Record<string, unknown>): string | null {
  if (frame.type !== 'prompt_suggestion') return null;
  if (typeof frame.suggestion !== 'string') return null;
  const text = frame.suggestion.trim();
  return text ? clipCodeUnits(text, PROMPT_SUGGESTION_MAX) : null;
}

/**
 * Has the user switched Claude Code's own suggestions off in
 * `~/.claude/settings.json` (`promptSuggestionEnabled: false`)?
 *
 * Only a literal `false` counts, as in the CLI ("When absent or true, prompt
 * suggestions are enabled"). A missing or unreadable file is "not off": the
 * CLI reads the same file and every other settings layer itself, and honours
 * the key on its own (measured), so this is the cheap early answer, not the
 * only one. `file` is injectable for tests.
 */
export function userTurnedSuggestionsOff(file: string = userSettingsPath()): boolean {
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    return (
      typeof raw === 'object' &&
      raw !== null &&
      (raw as Record<string, unknown>).promptSuggestionEnabled === false
    );
  } catch {
    return false;
  }
}
