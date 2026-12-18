# Issue 693: an attachment-only turn in the transcript

Measured 2026-12-18. Shapes and flags only; no conversation content recorded.

## The question

Since PR 692 an attachment-only prompt (a picture, nothing typed) gets its own
Feed block. Does the CLI write that turn to the JSONL as an ordinary `user` line,
or mark it `isMeta`? If `isMeta`, the transcript derives one block fewer than the
stream, and session find's file ordinals run one behind the Feed's `seq`.

## Answer: an ordinary `user` line. The in-code assumption holds.

### CLI 2.1.352, one real turn

`spike/probes/2027/probe-prompt-and-attachment-turns.mjs`, turn 2: an 8x8 PNG,
no text item, sent over stream-json with switchboard's flags and `--model haiku`.

```
transcript:  user  kinds=[image]  isMeta=absent  uuid=<the uuid we sent>
             attachment x3
             user  kinds=[text]   isMeta=true    (the CLI's own note)
             attachment
             ...
             assistant kinds=[thinking] / assistant kinds=[text]
stream:      system:init, system:status
             user  kinds=[image]  isReplay=true  uuid=<the uuid we sent>
             (no other user frame in the turn)
```

### CLI 2.1.337, two earlier turns on Dan's machine

`spike/probes/693/attachment-only-context.cjs` over the one transcript (of 600
scanned) holding attachment-only prompts: both are `entrypoint=sdk-cli`,
`promptSource="sdk"`, `origin=human` (a switchboard Direct session), `kinds=[image]`,
`isMeta` absent, each followed by an `isMeta: true` text line.

## What it means

- The file derives the attachment-only block, the same as the stream does.
- The CLI's `isMeta: true` companion line is dropped by `deriveIntents` and never
  reaches the stream, so both sides skip it alike. Ordinals stay in step.
- `claude-transcript.ts` now says MEASURED instead of UNMEASURED, and
  `search.test.ts` pins the measured shape, companion line included.
