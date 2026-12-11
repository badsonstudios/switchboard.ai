# 1635: Claude Code's suggested next prompt (`prompt_suggestion`)

**Measured 2026-12-10, PATH CLI 2.1.337, `--model haiku` (resolved to
`claude-haiku-5-5`).** Probes: `spike/probes/1635/probe-prompt-suggestions.mjs`
(modes `on` and `disabled`) and `spike/probes/1635/probe-init-at-spawn.mjs`
(free, no model call); captures in `spike/probes/1635/captures/`. The binary
was read first (`docs/reference-implementations.md` §2.1), the VS Code
extension 2.1.332 second (§1).

**Spent: 9 real turns** (6 in `on`, 3 in `disabled`), plus the 4 suggestion
calls the CLI made itself. Total list price reported by the two sessions'
`result.total_cost_usd`: about $0.023. `claude agents --json` was clean
afterwards.

## The answer

| Question | Answer |
|---|---|
| How is it turned on? | `initialize` control request with `promptSuggestions: true`. Answered `success`. (A `--prompt-suggestions [true\|false]` flag also exists on 2.1.337 and works without `--print`, but an older CLI would refuse to start on an unknown flag; the `initialize` field is ignored by one. We use `initialize`.) |
| The frame | `{"type":"prompt_suggestion","suggestion":"yes","uuid":"…","session_id":"<conversation id>","written_at":"2026-12-11T00:04:49.261Z"}`. Schema in the binary: `suggestion: string, uuid, session_id, written_at?`, described as "Predicted next user prompt, emitted after each turn when promptSuggestions is enabled." |
| Before or after `result`? | **After.** 1177 ms, 1263 ms and 1170 ms after the turn's `result` in the three turns that drew one. The binary starts the generator from the turn's `afterResult`. |
| One per turn? | **At most one.** Not every turn draws one: turns 1 and 2 drew none (see "when it is skipped"). |
| A new prompt while one is being written | The binary's `onCommand` aborts the generation in flight when the next prompt arrives, so a suggestion for the old turn is not sent after a new prompt (read, not measured). |
| An interrupted turn | **Still draws one.** `result` was `error_during_execution`; a suggestion ("yes", left over from the previous question) followed 1263 ms later. |
| A turn that ends in a question | Draws one: asked for a yes-or-no question, the suggestion was `"yes"`. |
| A turn whose tool permission was DENIED | Draws one after its `result` (`"try again"`). While a `can_use_tool` is still pending the turn has not ended, so nothing is generated (the binary also skips with reason `pending_permission`). |
| `promptSuggestionEnabled: false` in settings | **The CLI honours it by itself**: with `--settings {"promptSuggestionEnabled":false}` and the same `initialize`, the yes-or-no turn that drew a suggestion in `on` drew none. The binary's skip reason is `disabled`. |
| `set_prompt_suggestions_paused {paused}` | Answered `success` for a boolean; `paused: "yes"` is refused (`Invalid set_prompt_suggestions_paused: Invalid input: expected boolean, received string`). ⚠️ **But on 2.1.337 it does not stop generation.** The binary gates the pause behind a server-side flag (`tengu_chomp_sable`, default off), and the schema itself says "a CLI build where this is not yet enabled acknowledges and keeps generating". Measured by usage: after the paused turn 3 the session's cumulative `modelUsage` grew by one extra call (+506 input, +~50 K cache read, +3 output) that turn 3's own `usage` does not account for. |
| `prompt_draft_activity` | Answered `success` with no payload, cold and between turns. **The CLI does not expect it.** It is a hint ("the person is typing … carries none of the text"): between turns the CLI may use it to re-open its API connection after a rest. In SDK mode the suggestion generator never looks at it. Nothing changes if it never arrives, so we do not send it. |
| `initialize` written the instant `spawn()` returns | **Answered**, three runs out of three (~680 ms, process start-up). #760's "a control request at t=0 is silently lost" does not apply to it: the pipe holds the bytes. This matters because a second `initialize` after the session has started takes `promptSuggestions` only behind another gate, so it has to arrive before the first prompt; written at spawn, it does. |

## When it is skipped (read off the binary, 2.1.337)

The generator returns nothing, and makes **no** model call, when:

- the conversation has fewer than two assistant messages (`early_conversation`): turn 1 never draws one;
- the last reply was an API error (`last_response_error`);
- the user's setting is off (`disabled`), a permission request or elicitation is pending, or the session is in **plan mode**;
- **the plan's rate-limit status is not "allowed"** (`rate_limit`: close to the limit), or **the turn was billed to extra usage credits** (`usage_credits`);
- the prompt cache is cold (`cache_cold`): measured, turn 2 made no extra call at all; its `usage` matched the cumulative growth exactly.

It makes the call and then drops the answer when the model's reply is empty, calls a tool, or is filtered (`empty`, `tool_call`).

## ⚠️ It costs usage on every eligible turn

The suggestion is a **separate model request**, made by the CLI after each turn:
a one-turn fork of the conversation (`querySource: "prompt_suggestion"`,
`maxTurns: 1`, `skipCacheWrite: true`) on **the session's own model**, reusing
the prompt cache. Measured on haiku with a ~50 K-token context, each one cost
about **+506 uncached input tokens, +~50 K cache-read tokens and 3–4 output
tokens**. Cache reads are the cheap kind, but they scale with the context: on a
long session with a big model, one suggestion reads the whole conversation
from cache once more per turn.

So on a turn made of one model call it is roughly one extra call; on a turn
with twenty tool calls it is one in twenty-one. It is skipped near the plan's
limit and on extra-usage billing (above). The VS Code extension turns it on by
default (`promptSuggestions: <setting> ?? true`), so its sessions already pay
this.

## What the VS Code extension 2.1.332 does with it

- Sends `promptSuggestions` on `initialize` (default true).
- Stores the latest suggestion per session and shows it **as the composer's
  placeholder** when the session is not busy and the box is empty.
- **Tab accepts** it into the box (when there is a suggestion; Shift+Tab is
  something else).
- Clears it when a message is sent (`busy = true, promptSuggestion = null`) and
  on restart.
- Sends `set_prompt_suggestions_paused` when its panel is hidden, and
  `prompt_draft_activity` at the first key and every ~10 s of typing.

## What switchboard does with it (#1635)

- `initialize {promptSuggestions:true}` written at spawn, before any prompt,
  unless the "Suggest my next prompt" setting is off or the user's own
  `~/.claude/settings.json` says `promptSuggestionEnabled: false`.
- The frame becomes a neutral `prompt-suggestion` engine event; a per-session
  store keeps the latest one and clears it on send, when the session goes busy,
  when it exits or restarts, and when the user types, accepts or dismisses it.
- Turning the setting off sends `set_prompt_suggestions_paused {paused:true}`
  to live sessions (honoured once the CLI enables it) **and** stops showing
  them at once. Because the pause is not honoured on 2.1.337, a session that
  was already open keeps paying for suggestions until it restarts.
