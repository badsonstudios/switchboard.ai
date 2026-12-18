# Issue 2027: a match in a sent prompt, in session find

Measured 2026-12-18 on `claude` 2.1.352 (PATH), Windows 11. Shapes, ids and flags
only; no conversation text is recorded here.

## The question

On the e2e fake CLI, a find result inside a prompt the user sent read "can't be
scrolled to", plain prompts included. Is that the fake, or the real CLI too?

## How it was measured

1. **Free evidence first.** `spike/probes/2027/transcript-shapes.cjs` read the
   600 most recent of Dan's 3,344 transcripts under `~/.claude/projects/`
   (CLI 2.1.322 to 2.1.352) and counted line shapes. No text was printed.
2. **One real session, two turns**, `--model haiku`, switchboard's own stream
   flag list (`src/main/providers/claude.ts`) plus `--permission-mode default`:
   `spike/probes/2027/probe-prompt-and-attachment-turns.mjs`. Turn 1 is a plain
   text prompt; turn 2 is an image-only prompt (issue 693, see
   `693-an-attachment-only-turn-in-the-transcript.md`). Both turns sent a
   `uuid`, as the app's `userMessage` does. Raw frames and transcript were kept
   in the git-ignored `.claude/work_files/2027-probe-haiku/` only.
   `claude agents --json` before and after: the probe's session was not left
   behind (the one new entry belonged to another worker's scratch folder).

## What it showed

### 1. A sent prompt HAS an id, on both sides

| where | value |
|---|---|
| the `uuid` we sent | `20270000-…-0001` / `…-0002` |
| the `--replay-user-messages` echo's `uuid` | the same string, both turns |
| the transcript `user` line's `uuid` | the same string, both turns |

This is what issue 680 and issue 1609 already relied on (a prompt block's
`turnId`), now measured on 2.1.352. Find never used it: `FeedBlock.srcId` is
`tool:` / `msg:` only, so a prompt could be placed only through the session-wide
offset.

### 2. The offset was refused on the REAL CLI too: empty thinking

Turn 2 (the model thought; turn 1 on haiku did not):

```
stream:      message_start
             content_block_start:thinking
             content_block_delta:thinking_delta  x2   (both "")
             content_block_delta:signature_delta
             assistant  kinds=[thinking] msgId=true thinkingLen=0
             content_block_stop
             content_block_start:text ... assistant kinds=[text] msgId=true ...
transcript:  assistant  kinds=[thinking] msgId=true thinkingLen=0
             assistant  kinds=[text]     msgId=true
```

The Feed opens a thinking block on `content_block_start` and nothing ever fills
it. The transcript reader derives NO block from an empty thinking line
(`assistantIntents`: `c.thinking?.trim()`). So the Feed held one block per
thinking turn that the file did not, and every id-anchored offset came out
different per turn, or below 1: refused. Only blocks with their own id (replies,
tool calls) stayed jumpable.

It is most turns, not an edge: in the 600-transcript sample, **5,777 of 6,087**
thinking lines were empty (310 had text).

### 3. The fake differed in one way that matters, and one that does not

- It wrote the prompt's transcript line **without** `uuid`. Fixed: it now writes
  the inbound uuid, as the real CLI does.
- It streams the same empty thinking but does not write the empty thinking line
  to its transcript. That line derives no block on the real CLI either, so it
  changes nothing find counts. Left as it is.

## What changed (issue 2027)

- `search.ts` → `blockIdentity`: a prompt joins as `user:<turnId>` on both
  sides (the file's line `uuid`, the Feed's `turnId`), per hit only, and only
  when the block holds the hit's text. Ambiguity is refused exactly as for
  `msg:` ids.
- `search.ts` → `isUnderivedThinking`: alignment counts the view the way the
  file counts, leaving out an empty thinking block. Thinking only: an empty
  `assistant` block can be in the file too (a local command with no output).
- The fake writes the uuid on its prompt line.

## Not measured

- Prompts typed while a turn runs (queued, possibly merged): whether the line
  keeps a sent uuid. Each is echoed with its own uuid; if the CLI wrote them as
  ONE line keeping the first uuid, a hit in the second would carry the first's
  id. Guarded, found in review: a `user:` join must find the hit's own
  surrounding text in the block it lands on (`PendingHit.around`), and `user:`
  ids never anchor the session-wide offset. A merged line is therefore refused
  (snippet only), never misplaced. `search.test.ts` pins it.
- Non-empty thinking was not provoked; both sides derive a block for it already.
