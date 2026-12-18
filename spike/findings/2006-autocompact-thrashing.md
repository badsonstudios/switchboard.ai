# 2006 — "Autocompact is thrashing": what a stream-json client receives

**Date:** 2026-12-18. **Read, not run:** no `claude` turn and no probe was
sent. Every fact below was read off:

- the PATH CLI, `claude --version` = **2.1.352 (Claude Code)**,
  `~/AppData/Roaming/npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe`
  (321,807,008 bytes);
- the CLI bundled in the VS Code extension 2.1.332
  (`~/.vscode/extensions/anthropic.claude-code-2.1.332-win32-x64/resources/native-binary/claude.exe`).

## ⚠️ The PATH binary can no longer be read as code

From some version between 2.1.337 and 2.1.352 the CLI ships **compiled Bun
bytecode**, not its JavaScript source. `grep -a` still finds every STRING (the
`.describe()` texts, log lines, enum values), but no code:
`function pe(){return!` (quoted from 2.1.337 by issue 1707) occurs 0 times in
2.1.352, and `"Could not compact"` occurs once, in the string pool, with no
code beside it. Strings holding a non-ASCII character (an em dash, a `·`) are
stored **UTF-16LE**, so a plain `grep` misses them; search both encodings
(`.claude/work_files/binsearch.cjs` in the worktree that wrote this note did
that with Node's `Buffer.indexOf`).

The 2.1.332 binary in the VS Code extension still carries its source
(both a bytecode pool and the plain text). So the method here is: **read the
code in 2.1.332, confirm in 2.1.352 that the strings it relies on are
unchanged.** `docs/reference-implementations.md` §2.1 should say this; it is
reported as an out-of-scope finding, not edited here.

## The frame

The query loop's rapid-refill breaker (2.1.332, minified names as found):

```
l("tengu_auto_compact_rapid_refill_breaker",{consecutiveRapidRefills:…,turnsSincePreviousCompact:…,…});
let W={..._i({content:w.content,error:"invalid_request",apiError:"autocompact_thrashing",now:L.now,uuid:L.uuid}),…};
return yield W,…,{reason:"rapid_refill_breaker"}
```

`_i` builds an API-error assistant message:

```
function _i({content:e,apiError:n,…,error:y,…}){let Q=K0e(e),
  _e=YZo({content:[{type:"text",text:Q===""?Rm:Q}],isApiErrorMessage:!0,apiError:n,…,error:y,…});…}
```

and `YZo` gives it `model: us`, the CLI's `<synthetic>` marker. The stream
mapper copies the internal fields to the wire:

```
…error:y.error,…,...y.isApiErrorMessage===!0&&{is_api_error_message:!0},
...y.apiError!==void 0&&{api_error:y.apiError},…
```

So on stdout:

```
{type:"assistant",
 message:{model:"<synthetic>", role:"assistant", content:[{type:"text", text:"Autocompact is thrashing: …"}], …},
 error:"invalid_request", is_api_error_message:true, api_error:"autocompact_thrashing", …}
```

and in the transcript the same message, spelled `isApiErrorMessage` /
`apiError` (the internal shape).

The text, verbatim from 2.1.352's strings:

> Autocompact is thrashing: the context refilled to the limit within 3 turns of
> the previous compact, 3 times in a row. A file being read or a tool output is
> likely too large for the context window. Try reading in smaller chunks, or use
> /clear to start fresh.

## The contract the CLI states

The assistant schema's `api_error` description (2.1.332 code; the same text is
in 2.1.352's UTF-16 pool, now with more kinds such as `pdf_invalid`):

> Typed kind of the API error when is_api_error_message is true, for consumers
> that key on the cause instead of the message text (the text stays the
> fallback and may change). Absent when the error has no typed kind; new values
> are added over time, so treat an unknown value as absent. … autocompact_thrashing:
> the context refilled to the limit right after each automatic compaction,
> repeatedly, so the turn stopped; something in context is too large for the window.

So the recognition is the KIND, and the text is only what is shown.

## No interactive-only gate

Unlike issue 1707's "Could not compact" (`pe()`, never built for a
non-interactive session), the breaker yields the message unconditionally in
the query loop. It reaches a stream-json host.

## What Switchboard did with it before issue 2006

It drew it. The issue says "the session shows nothing", which is not quite
right: `deriveIntents` turned the message's text item into an ordinary
`assistant` block, so the sentence appeared as if Claude had written it, with
nothing to say it was Claude Code stopping the turn.

## Built

`providers/claude-cli-notices.ts` `apiErrorNoticeOf` recognises
`api_error`/`apiError === "autocompact_thrashing"` on an assistant message with
text. `deriveIntents` keeps it ONE `assistant` block (so a find, the transcript
alignment and a reviewer's reply are unchanged) wearing
`cliNotice: {kind:"autocompact-thrashing", text}`, and the renderer draws that
block as the Claude Code notice line of issue 1660. Live stream and reopened
transcript agree because both go through `deriveIntents`. Anything off
(no kind, another kind, no text, text past 400 characters) is the ordinary
reply, as before.

Not built, by the orchestrator's decision for this run (Dan can flip it): no
card mark and no context-meter cue.

## What a probe would add

A real turn driven into three rapid refills would confirm the stream frame
byte for byte. It costs subscription turns and a context-filling setup, so it
was not run. Prediction from the code: one `assistant` frame as above, then a
`result`.
