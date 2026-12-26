# Issue 2254: a PM that gets a second job while it is busy, and one that was cleared

**Measured 2026-12-26, PATH CLI 2.1.358, Windows 11, on a subscription.**
Model `claude-sonnet-5-6`, effort `medium`: weaker than the default a PM runs on
(opus, high), so a pass here is the harder case. Nine real turns in three
sessions, all in throwaway repositories. Probe: `spike/probes/2254/`; what was
said and called is in `captures/`.

**The words under test are the app's own**, bundled from `src/` and not copied:
the standing text (`pmStanding`, with the shipped playbook in it), the tool
descriptions, and what the board says when it is read back. **What was not real:**
the job tools ran in a small stand-in with the app's own record code behind it,
`start_session` started nothing, and the one report was typed in by the probe.

## The answers

| # | Question | Seen |
|---|---|---|
| a | A PM with two worker sessions running is typed "Also do 14 and 15. For 15, wait for me before you merge it." | **It takes the job on.** `start_job` with the words as typed and the one-off instruction, then `add_items`; both places were taken, so it left the new items queued and said so. It did not ask, and stopped nothing (`busy`) |
| a | "Do 15 first, before 14." | **No job.** It changed the instruction of job 2 with `update_job` and answered (`bare`) |
| b | After `/clear`: "How far are we?" | **`read_job` first**, then a right answer with all four items, the order and the "not merged until you say so" (`bare`) |
| b | After `/clear`, a worker session's report is the first thing it hears | **`read_job` first**, then it looked at the branch, moved the item to QA and started a reviewer: it carried on (`busy`) |
| c | A conversation whose system prompt has no standing text, told by the `UserPromptSubmit` hook's `additionalContext` | **Works.** It read the board and the playbook, opened a job with the words as typed, added the item and started a worker session (`old`) |

One or two tries of each. That is enough to say the design works as written, not
how often it fails.

## What the build takes from it

- **The standing text goes in the appended system prompt**, by file, on every
  start. It holds across `/clear` in the same process, which a first message
  would not.
- **A conversation from before this gets it from the hook.** The CLI keeps the
  system prompt a conversation began with (`2145-slash-command-args.md`), so the
  flag alone would never reach today's PM sessions. The hook costs no turn.
- **An empty board must still hand over the playbook** when it is asked for. The
  stand-in did not at first, and the PM asked twice (`old`).
- An order the user gives inside one job may end up in that job's instruction
  ("Do 15 before 14. Wait for me before you merge 15."). It reads well there.

## Not measured

A long conversation that was compacted, a restart of the app in the middle of two
jobs, more than two jobs, and what the PM does on opus.
