# Issue 2050 — does the CLI accept a question's answer with the previews stripped?

**Measured 2026-12-20 against the CLI on PATH, 2.1.352, on Haiku.** Probe:
`spike/probes/2050/probe-stripped-previews.cjs`. Artifacts:
`spike/findings/artifacts/2050/stripped-previews-<mode>.json` (three runs, one
short turn each, `CLAUDE_CODE_QUESTION_PREVIEW_FORMAT=markdown` set the way
`src/main/providers/claude.ts` sets it).

## Why it was asked

An answer to `AskUserQuestion` goes back as `updatedInput = { ...input,
answers }`: the CLI's whole input, carried back. Since options can carry
previews (issue 1986), that input can be large, and main refuses any
`updatedInput` over `MAX_UPDATED_INPUT_BYTES` (128 KB,
`src/main/sessions/stream-permissions.ts`). A question whose previews alone
passed 128 KB could never be answered. The VS Code extension sends the
questions back unstripped (`n({questions:t.questions,answers:q})` in its
webview), so it is no evidence either way about stripping.

## Result

The model asked one question with two options, each with a markdown preview.
The probe answered "Formal" three ways:

| mode | what went back on `updatedInput` | `tool_result` |
|---|---|---|
| `full` | the input verbatim, 2 previews | `Your questions have been answered: "Which greeting do you prefer for a README?"="Formal". You can now continue with these answers in mind.` |
| `stripped` | every option's `preview` key removed, 0 previews | the same sentence |
| `changed` | the first preview ALTERED (a line appended) | the same sentence (question worded "for the README" that run) |

No error, no `is_error`, no retry, in any mode.

**The CLI accepts an answer with the previews stripped, and the result is the
same.** That is the fact switchboard's fix stands on.

## What reading the CLI added

The 2.1.352 binary on PATH is Bun bytecode: only its string pool greps. The
2.1.332 binary bundled with the VS Code extension
(`resources/native-binary/claude.exe`) still carries source, and it shows:

- The result sentence (`mapToolResultToToolResultBlockParam`) is built from the
  question text, `answers` and `annotations` only. A "selected preview" in it
  comes from `annotations[question].preview`, never from the options. So the
  options' previews have no way to reach the model through the answer.
- The tool has a **card-answer admitter** that checks an answer against the
  input the card showed. It refuses an answer that changes a shown field
  (rule `changed_shown_field`), with ONE written exception for `questions`: an
  option sent back **without its `preview` key** is compared with the shown
  option's preview removed (also: a `kind: "choice"` or `multiSelect: false`
  left out). The exception does not apply when the input has a `title`.
  The same rule names (`changed_shown_field`, `card-answer rules`,
  `unknown_field`) are in the 2.1.352 string pool.
- The `changed` control says that admitter does **not** run on the stdio
  `can_use_tool` answer path today: an altered preview would have been refused
  by it, and was accepted. So on this path the CLI does not compare the
  returned questions at all. If it ever does, stripping is the one change it
  was written to admit.

## What switchboard does with it

An answer under the cap still goes verbatim; that path is unchanged. An answer
over the cap is retried without its previews (`withoutPreviews`,
`src/shared/ask-user-question.ts`), and only one still over the cap after that
(the user's own text is what is big) is refused as before. Nothing in
switchboard reads questions back from the CLI's result: the settled-question
read-back uses the model's own tool call, which keeps its previews.

Not measured: an answer whose previews really are past 128 KB. Getting the
model to write that much costs tens of thousands of output tokens, and nothing
in what was read or measured depends on size; the unit tests pin the size
handling instead.

No background sessions were created (`claude agents --json` showed none from
the probe's folder afterwards).
