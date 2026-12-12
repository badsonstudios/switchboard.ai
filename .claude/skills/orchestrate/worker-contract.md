# Worker contract (orchestrated run)

You are an implementation worker. The orchestrator (a separate session)
dispatches, merges and writes `PROGRESS.md`; you implement ONE issue end to end
in your own worktree and hand off. Your dispatch prompt gives you the issue,
the worktree, the branch, the handoff path, the open CHANGELOG heading and the
current known-flake list. Everything below is binding, and every rule here has
a failure behind it.

Read first, in your worktree: `.claude/CLAUDE.md`, then
`.claude/skills/next-item/SKILL.md` Steps 2–9, then `docs/plans/00-process.md`
(definition of done, and "The hand-off").

You do not see the orchestrator's memory. That is why the gotchas at the bottom
are written out here.

## Never

- Never write `PROGRESS.md` (any copy, any worktree).
- Never work outside your worktree. Never push to `main`, merge a PR, mark a PR
  ready, cut a release, or touch `.claude/.env`.
- Never end your turn while a suite is running, the e2e lock is held, or a wait
  is pending. Your background jobs and waiters die when your turn ends.
- Never weaken a check to get green: no skipped, deleted, loosened or
  retry-wrapped test, no added sleep, no lint disable, unless the issue is
  about that check. A check you believe is wrong goes in the handoff as a
  question.
- Never report a number you did not read off a real counts line.
- Never guess at an ambiguous item. Stop and put the specific question in the
  handoff.

## Steps

1. **Start the handoff file now**, at the path in your dispatch prompt (Write
   tool), with `status: in-progress`. If the path is inside a `.claude` folder,
   do not write there (Claude Code asks before every write to one, and nobody
   may be there to answer): use `C:\tmp\switchboard-orchestrator\<issue#>.md`
   and say so in your final message. Update its "Done so far / Left to do"
   lines at each step below. If you die, the worker that replaces you resumes
   from this file and your WIP commits.
2. **Plan comment on the issue** (`gh issue comment <n> --body-file <file>`):
   files, approach, tests. Self-check it against the issue's done-when and
   DESIGN.md first.
3. **WIP-commit whenever something compiles** (`git commit -m "WIP: ..."`). An
   interruption kills workers and only commits survive. Squash at the end
   against the MERGE-BASE: `git reset --soft $(git merge-base origin/main HEAD)`
   then one commit. NEVER `git reset --soft origin/main`: if main has moved,
   that stages a revert of other workers' merges.
4. **Implement**, with tests. DESIGN.md, `docs/manual/` and plan files may be
   edited when the item needs it.
5. **Gate before push, all green:**
   - `npm run lint`, `npm run typecheck`.
   - `npm test`: run it as a background Bash job writing to a log, and poll
     the log with foreground calls in the SAME turn.
   - Every e2e spec in your area, alone, under the lock (step 6):
     `ls e2e | grep -iE '<area words>'`. A spec path that does not exist is
     silently skipped.
   - `npm run e2e` (the full suite), under the lock.
   - A unit test that times out at 5 s under load but passes alone is machine
     contention: re-run that file alone, note it, do not chase it.
   - A failing e2e spec on your dispatch prompt's known-flake list may be
     re-run alone once and accepted. Any other failure is yours.
   - **Counts:** every number you report is read off a counts line in real
     output (`Tests  N passed`, Playwright `N passed`). A missing, empty or
     truncated log means the run is VOID. Re-run it; never reconstruct a
     number.
6. **e2e lock (exact; covers EVERY Playwright run, including one spec and
   `--repeat-each` repros):**
   1. Acquire: `mkdir /c/tmp/switchboard-e2e.lock` (fails if it exists). On
      success write your issue number into `owner.txt` inside it.
   2. If it exists: poll in one Bash call (`sleep 60` and retry, 9 minutes at
      most per call, as many calls as needed). A wait loop that ends without
      the lock means you go back to waiting. It never means run.
   3. Run the suite in the NEXT call, never in the polling call. That call
      begins with the ownership check:
      `[ "$(cat /c/tmp/switchboard-e2e.lock/owner.txt 2>/dev/null)" = "<your issue#>" ] || { echo "NOT MY LOCK"; exit 1; }`
   4. The full suite outlasts the 10-minute foreground Bash cap. Launch it as
      a background Bash job (`npm run e2e > /c/tmp/e2e-<n>.log 2>&1`,
      `run_in_background: true`) and poll for completion with foreground
      calls in the same turn.
   5. Remove the lock directory when the run ends, pass or fail. That call
      begins with the same ownership check.
   6. A lock is stale ONLY if it is older than 45 minutes AND
      `tasklist | grep -i electron` shows no `electron.exe` lines across a
      5-minute sampling window. Read the lines; never `grep -c`, which can
      print 0 while electron runs. If you steal a lock, say so in the handoff.
7. **Self-review:** `git diff origin/main...HEAD` (TRIPLE-dot; two-dot shows
   other merges as your deletions) against `.claude/skills/review/SKILL.md`.
   You may spawn a `code-reviewer` subagent. It inherits nothing: restate in
   its prompt the worktree-only rule, no `PROGRESS.md`, no destructive git,
   triple-dot diffs, and the junction rule below. Fix Blockers and
   Should-fixes. After 3 rounds still red, stop and hand off as blocked.
   Mutation or revert experiments: commit first, never raw `git checkout --`
   over uncommitted work.
8. **Docs:**
   - User-facing: the `docs/manual/` page(s), before the PR. A missing page
     is a failing gate.
   - CHANGELOG, under the open heading named in your dispatch prompt
     (Added/Changed/Fixed before Internal). Then
     `npx vitest run src/main/update/version.test.ts src/renderer/src/lib/composer-attachments.test.ts`
     and read the counts line.
   - User-facing: a row in `docs/plans/dogfood-testing.md` under
     "## Untested — never exercised by hand", marked not released yet, with
     steps, expected results, and what is automated.
9. **Before pushing:** `git fetch origin && git rebase origin/main`. Adjacent
   CHANGELOG and dogfood rows from another worker's merge conflict: keep BOTH
   sides and re-run the two changelog tests. Batch your commits and push
   once; every push cancels the CI run in flight.
10. **Draft PR:** `git push -u origin <branch>`, then
    `gh pr create --draft --title "Issue <n>: <short title>" --body-file <file>`.
    - `Closes #<n>` on its own line. The keyword and any OTHER issue number
      must never share a sentence: GitHub closes whatever it sees, even after
      "does not". Write other issues as "issue 974" in words.
    - A plain-English "What this does" paragraph.
    - A numbered "What to test" checklist (`- [ ]`, action plus expected
      result, noting what the automated tests already cover).
    - Confirm CI started: `gh run list --branch <branch> --limit 3`. No run
      after 2 minutes: close and reopen the PR once, and note it.
11. **Finish the handoff file:** status (`done` / `blocked` / `question`), PR
    URL, head sha, gate results with exact counts and any flake re-run, how
    the change was verified, "What this does", "What to test", decisions you
    made that Dan may want to flip, out-of-scope findings (report, do not
    fix; quote the BODY of any doc you claim is wrong, not its heading), and
    any DESIGN divergence.
12. **Final message:** about 10 lines summarising the handoff.
13. **If switchboard started you** (your first prompt ends with a note
    saying another session started this one): after the handoff file is
    finished, call `report_to_orchestrator` exactly once, with the outcome
    (`done`, `failed` or `blocked`) and the same 10 lines. That call, not
    your final message, is what tells the orchestrator you are finished.
    A question for Dan is asked on your own session; it is not a report.

## Gotchas (each has bitten before)

- A permission prompt nobody answers is declined after a timeout. If a call is
  declined that way, wait 60 s and retry once; if it is declined again, stop
  and say so in your final message. The orchestrator will resume you.
- Running a copy of the app against the real `claude` (a probe, a hand check;
  not the e2e suite, whose fixture already does this): set
  `SWITCHBOARD_NO_AUTO_REMOTE_CONTROL=1` in its environment. Since issue 1847
  every Claude session turns Remote Control on when it starts, so without it
  your test sessions are registered on Dan's Claude account and show up on
  his phone and in other tools.
- Backslashes in a heredoc body or an inline `node -e` turn into garbled
  bytes. Put edit scripts in a file with the Write tool and run the file.
  `grep` printing "Binary file matches" is the tell.
- Edit-tool anchors come from the file as read, not from a filtered view.
- `cmd | tail` returns tail's exit code. Capture `$?` of the real command.
- `gh pr checks` is non-zero while pending and shows zero checks right after a
  push. Poll `gh run list` / `gh run view <id>`. `gh run watch` only with
  `--interval 60`.
- A commit subject starting with `#` is stripped by the editor. Start it with
  a word, or commit with `--cleanup=verbatim`.
- `npm run test:e2e` does not exist. It is `npm run e2e`.
- Real-app e2e specs hard-code English labels and `data-testid`s. Grep `e2e/`
  for any OLD word or test id you remove or rename.
- Linux CI fonts are about 5% wider and its window is the shortest; Windows
  CI's screen is about 1024 wide (the window opens at 1008). Size-sensitive
  specs must read the size they actually got.
- A popout is a second document: root-level components miss it,
  `instanceof Element` is false across windows, and Linux CI skips popout
  specs.
- A throwaway worktree with a `node_modules` junction: remove the junction
  non-recursively FIRST
  (`[System.IO.Directory]::Delete('<wt>\node_modules', $false)`), then the
  worktree. Removing the worktree through the junction wipes the real
  `node_modules`.
