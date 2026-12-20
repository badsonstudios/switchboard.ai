# Issue 1664: a session reopened on an older conversation after a restart

The report (Dan, 2026-11-25, laptop): he started a new ticket in a session,
closed switchboard, and on reopening the session was back on the older ticket
with the new work missing. Three passes looked for the cause. This note puts
all three in one place. The issue thread has the long versions.

**There is no laptop evidence in any pass.** No version, no log bundle, no
conversation ids from that machine. Everything below was measured on the
desktop.

## The three passes in one table

| Pass | Date | How | Reproduced | Shipped |
|---|---|---|---|---|
| 1 | 2026-11-29 | fake CLI, e2e matrix | **Yes:** the newest conversation filed under a folder the card did not know (a worktree move it missed). The resume walk silently fell back to the conversation before the `/clear`. | PR 1679 (0.8.145): look the conversation up by id under the whole transcript root before falling back; quit-save logging |
| 2 | 2026-12-13 | fake CLI on every quit path, a month of this desktop's logs | No quit path reproduced. Only a hard end within about a second of the new conversation's first message did. | PR 1910 (0.8.154): the `card conversation changed` log line only |
| 3 | 2026-12-20 | **real CLI on Haiku**, the issue's whole step 2; fake CLI for the crash window | No real-CLI row reproduced. The crash window reproduced with the fake 3 of 3 and is closed. | this pass: a change of a card's conversation is written at once |

## Pass 3: the real CLI (claude 2.1.352, Haiku)

Opt-in spec `e2e/reopen-newest-real.spec.ts` (`SWITCHBOARD_REAL_E2E=1`), model
pinned with `ANTHROPIC_MODEL=haiku`. Every assistant line in the second run's
transcripts names `claude-haiku-5-5`. (The first run's model list was read with
a looser pattern that matched any `"model"` key, and also listed
`claude-opus-5-5`; the spec now reads assistant lines only. The environment was
the same for both runs.)

For each row: the card's conversation before the quit, the head and lineage in
`workspace.json` after the quit, and which conversation the relaunch really
resumed, read off the disk: the transcript that the first prompt after the
relaunch (`AFTER_RELAUNCH`) was appended to. Build: `origin/main` at
`84912c26`, before this pass's fix.

| Row | Before quit (head) | `workspace.json` after quit | Resumed (transcript that got the next turn) | Screen after relaunch | Result |
|---|---|---|---|---|---|
| 1. Old ticket, ⋯ ▸ Clear conversation, new ticket (two turns), quit straight after the last reply | `8fd3b8ee` (lineage `01860e58`) | head `8fd3b8ee`, lineage [`01860e58`] | `8fd3b8ee` | new ticket shown, old not shown | does not reproduce |
| 2. Old ticket, then a project skill typed as `/start-ticket T-2`, one more turn, quit | `a4746545` (no lineage: the skill continued the same conversation) | head `a4746545` | `a4746545` | newest turn shown | does not reproduce |
| 3. Old ticket, Clear, new ticket, then quit while a `sleep 45` tool call was running | `ac22863b` (lineage `77685d60`) | head `ac22863b`, lineage [`77685d60`] | `ac22863b` | new ticket shown, old not shown | does not reproduce |
| 4. Old ticket, Clear, new ticket, the agent calls `EnterWorktree` (real move), one more turn, quit | `de812f42`, work folder `…\.claude\worktrees\t1` | head `de812f42`, lineage [`67e39f5e`], work folder the worktree | `de812f42`, filed under the worktree's slug (`…--claude-worktrees-t1`) | new ticket shown, old not shown | does not reproduce |
| 5. Old ticket, Clear, new ticket, the app's process tree **killed** the moment the reply is on screen (no quit) | `3f43ee34` (lineage `50338233`) | head `3f43ee34` | `3f43ee34` | new ticket shown, old not shown | does not reproduce with the real CLI |

What the real CLI confirmed that the fake could only assume:

- A `/clear` sent from the app rotates the conversation id, and the card binds
  the new one before the next reply. The old one goes into the lineage.
- A project skill typed in the prompt box runs inside the same conversation. It
  has no older conversation to fall back to, so a skill-started ticket cannot
  produce this bug unless the skill itself clears or moves into a worktree.
- `EnterWorktree` really moves the transcript into the worktree's slug, the
  card records the move (issue 1616), and the relaunch finds and resumes it.
- Plain `--resume` appends to the same transcript (the relaunch's turn landed
  in the newest file), as measured in August.

Row 5 did not reproduce with the real CLI because a real reply takes longer
than the save delay: by the time the reply is on screen, the delayed save has
already run. The fake replies at once, which is why it exposes the window.

Not run: a real update restart and a real Windows shutdown. A test cannot
drive either. Pass 2's log evidence for both stands (7 update restarts and one
real shutdown on 0.8.145+, every card resumed on its bound conversation), and
row 5 is the harder case of both: no quit save at all.

## Pass 3: the crash window, reproduced and closed

The card save was debounced: 500 ms, re-armed by every card write. Pass 2
measured the new binding reaching the disk 0.64 to 0.89 s after the new
conversation's first message. A quit flushes it (three quit saves since
0.8.145), but an app that ends without quitting does not.

Fake CLI, `e2e/reopen-newest.spec.ts`, "the app is killed straight after the
new ticket's first reply":

| Build | Runs | Head on disk after the kill | Result |
|---|---|---|---|
| before the fix (`84912c26`) | 3 | the pre-clear id, every time | 3 failed (reproduces: the relaunch would resume the older ticket) |
| after the fix | 3 (with the other three rows, 12 runs) | the new id | 12 passed |

**The fix:** when a card's conversation changes, `sessions/ipc.ts` writes the
workspace at once (`persist.saveNow`, wired to the store's durable `save()`),
and the `card conversation changed` line now says whether that write landed
(`"saved":true|false`). One write per change of conversation; a resume that
re-announces its own id writes nothing. A write that fails or throws stops
neither the binding nor the line; the debounced save still follows.

## Where that leaves the laptop sighting

Two causes fit, and both are now fixed:

1. **The newest conversation filed under a folder the card did not know** (a
   worktree move the app missed). Fits the report exactly. Fixed in 0.8.145.
2. **The app ended without quitting** within about a second of the new
   conversation's first message. Fits less well: the new ticket would have had
   only that first turn. Fixed by this pass.

## What the laptop evidence would have added

- **The app version on 2026-11-25.** Older than 0.8.145 points at cause 1;
  0.8.145 or newer rules cause 1 out for a worktree move the card saw.
- **The log bundle covering that restart.** `session started for card` for
  that card: `"resumedVia":"lineage"` is cause 1. `"stored"` with the older id
  is cause 2 or something not yet seen. On 0.8.145+, a `workspace saved at
  quit` line before that start shows it was a real quit (cause 2 ruled out);
  on older versions, an `app quit` line before the next `app ready` does the
  same.
- **Under `~/.claude/projects/` on the laptop**, which folder holds the newer
  conversation's `.jsonl`: a worktree slug confirms cause 1.
- **What his `/start-ticket` skill does.** It is not on this machine. If it
  clears or enters a worktree it maps onto the rows above; if it does neither,
  it continues the conversation (row 2) and cannot cause this.

With `card conversation changed` (0.8.154) and its `saved` field (this pass),
the next sighting explains itself from the log alone.
