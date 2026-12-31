# switchboard.ai — User Manual

Plain-English documentation for people **using** switchboard.ai, not building
it. If you want to know *why* something works the way it does, that's
`docs/DESIGN.md`; this folder only answers *how do I do the thing*.

**These pages are the source for the shipped HTML manual.** They're written in
Markdown and compiled later (see `docs/plans/03-later-phases.md` → "User
manual build"). Write for the reader, not the repo: no issue numbers, no work
item IDs, no file paths into `src/`.

## How these pages get written

Every work item that changes something a user can see or do writes its manual
page **before the PR opens** — while the feature is fresh. That's Step 8 of
`/next-item` and part of the definition of done in `docs/plans/00-process.md`.
Drafts are fine. Placeholders are fine. Silence is not: a shipped feature with
no page is an unfinished work item.

**The app carries a copy.** Every numbered page here is installed with
switchboard.ai and opens from **Help ▸ User manual**, starting at
`contents.md` — the reader's contents page (this index and `_template.md` are
not shipped — they are about writing the manual). **A new page needs a row in
`contents.md` as well as in the table below, and the Contents link at its top
and bottom that `_template.md` carries**; a test fails without either.

**Pictures live in `img/` and are generated, not hand-made.**
`e2e/manual-shots.spec.ts` launches the real app with made-up but believable
data, draws the arrows and labels, and writes the PNGs. Regenerate them with
`npm run manual:shots` after the interface changes; never edit one by hand,
because the next run overwrites it. That one command also takes the pictures
the project's front page uses (`docs/img/readme/`). It rewrites every
picture, so commit only the ones whose content changed. To show a version
other than the one in `package.json`, such as the release being prepared,
set `SWITCHBOARD_MANUAL_SHOTS_VERSION=x.y.z` before running it. A picture no
page shows fails a test.

That is why links between pages are plain relative links to a neighbouring
file (`02-sessions.md`, never `../something`): they have to work from inside
the installed folder, where
nothing but these pages exists. A test fails on a link that points
anywhere else.

## Contents

| Page | Covers | Status |
|---|---|---|
| [00 — Day one](00-day-one.md) | **Start here if you have never seen the app.** Install, open a project, start a session, answer approvals, review and commit — one page, with links to the rest | draft |
| [01 — Getting started](01-getting-started.md) | Installing, first launch, opening your first session | draft |
| [02 — Sessions](02-sessions.md) | Creating, naming, resuming, opening a conversation you had before, what each status word means and dismissing 'waiting', the three looks of the list, suspending, closing sessions, and how sessions read each other's work and send each other messages | draft |
| [03 — The session view](03-session-view.md) | Reading the conversation, folded steps, pictures and mock-ups in replies, Prompt History, sticky notes and waiting notes, the prompt box, detail levels, cost and the context meter | draft |
| [04 — Approvals & autonomy](04-approvals-and-autonomy.md) | Allowing/denying tool use, answering Claude's questions, the four autonomy modes | draft |
| [05 — Slash commands](05-slash-commands.md) | `/clear`, `/compact`, autocomplete, the Clear and Compact buttons, the ⋯ menu | draft |
| [06 — Keyboard & commands](06-keyboard.md) | Shortcuts, the command list, the palette | draft |
| [07 — Organizing your workspace](07-workspace.md) | The Sessions list (down the left or across the top), folding it, pop-out windows, layout, arranging cards with one click, the tab's right-click menu, bringing the window to the front | draft |
| [08 — Changes & git](08-changes-and-git.md) | The Changes tab: the four groups, name-first rows, per-file line counts, the branch and push/pull line, filtering, giving a diff its own panel or window, syntax colouring | draft |
| [09 — Notifications](09-notifications.md) | Sounds, who needs you, notices and banners, the announcement voice, when you get told what | draft |
| [10 — Settings](10-settings.md) | The Settings window (`Ctrl+,`) and what is on each of its eight tabs, the chips that stayed on the title bar, and why | current |
| [11 — Troubleshooting](11-troubleshooting.md) | The Help menu; when a session won't start, hangs, or vanishes; sending a problem report; asking for a feature | draft |
| [12 — Direct mode](12-direct-mode.md) | How sessions talk to Claude: fixes the `.claude` double-prompt, costs you the terminal | draft |
| [13 — Updates](13-updates.md) | When it checks for a new version, what the release box offers, what Skip means, beta releases | draft |
| [14 — Is it me or is it them?](14-provider-status.md) | The status dot, provider incidents, and the "several sessions just hit errors" strip | draft |
| [15 — Reading files in the app](15-document-viewer.md) | Opening a file, rendered Markdown, source view, find, reading this manual in the app, what won't be shown | draft |
| [16 — Finding something](16-find.md) | `Ctrl+F` over a session: the find bar, the results list, what it searches that you can't see | draft |
| [17 — MCP servers](17-mcp-servers.md) | `/mcp`: what tools a session is wired to, which scope each comes from, adding and removing them, and why one is waiting on you | current |
| [18 — Choosing a model](18-model.md) | Switching a session between Opus, Sonnet and Haiku mid-conversation — the one-click menu on the model name and the fuller `/model` picker, why the tick is sometimes missing, and the effort button that sets how hard the model thinks | draft |
| [19 — When it feels slow](19-performance.md) | The performance summary (`Ctrl+Shift+P`), the detailed capture switch in Settings, what it records and what it never touches, and how to send the file | current |
| [20 — Handing work to a fresh session](20-dispatch.md) | Dispatch: ⋯ → Dispatch… and the palette's per-role entries, why a reviewer deliberately does not get your conversation, the task line worth reading before you send it, getting the findings back, where a dispatched session sits in the list and when it closes itself | draft |
| [21 — The Explorer](21-files.md) | The activity bar down the left, and browsing the focused session's folder: git badges on files and folders, opening files and arranging them beside your sessions, going to a file by name and searching for text in all of them, what the keyboard does, why the list doesn't update by itself, and the entries it deliberately leaves out | draft |
| [22 — History](22-history.md) | The History tab: the commit graph and what its lines mean, what a row tells you, opening a commit to see its files and their diffs, branch and tag chips, detached HEAD, commits to pull and push, searching | draft |
| [23 — Using Codex](23-using-codex.md) | Running OpenAI's Codex in the same Session view: what you need, approvals and Stop, model and effort, what each mode means for Codex (and the one it never uses), resume, what is different from Claude, the 5-hour and weekly limits, and what is not in yet | draft |
| [24 — Settings → AIs](24-ais.md) | The AIs tab: which AI new sessions start on, what was found on this computer and whether it is signed in, Log in (the AI's own sign-in), installing the ones not found, Add an AI from the list or as Something else, Test, and what "unknown" means | draft |
| [25 — Switching a session to another AI](25-switching-ais.md) | The AI chip before the model chip: moving a card from Claude Code to Codex and back, why switching back resumes the conversation it had there, the question it asks while a turn is running, and what does and does not carry over | draft |
| [26 — Projects](26-projects.md) | Opening a git repo as a project, its PMs: adding one, giving it a job, the board, an item's branch, pull request and worktree, its worker sessions, Needs you, Pause and Stop, finished jobs; project settings, taking a project out of the list | draft |
| [27 — Work on a session from your phone](27-remote-control.md) | Remote Control: which sessions are reachable, the phone badge, copying a link, turning it off | draft |
| [29 — The review map](29-review-map.md) | An early version of the map of what a session changed | draft |
| [30 — Keeping the computer awake](30-keep-awake.md) | The cup in the status bar, and the setting that turns it off | draft |
| [32 — PM session settings](32-pm-session-settings.md) | Every setting on the PM sessions tab, stage templates and the default one, the playbook and the worker brief | current |
| [33 — Project rules](33-project-rules.md) | What a project chooses for itself, a start command with a worked example, finish and wrap-up commands, the line for your own skills, the rules file | current |
| [34 — The Sessions list](34-sessions-list.md) | What is in the column on the left, from top to bottom: what needs you, your projects with their PMs, running work and your own sessions, and your plain sessions. What a project's heading and a PM's row say and what a click on them does, sessions under other sessions, helpers, moving a project, the keys | draft |
| [35 — Worktrees](35-worktrees.md) | Where a project's worktrees are and who works in each, making one, what a new one gets, finishing one, two sessions that want the same port, hiding one | draft |
| [36 — What the update changed](36-what-changed.md) | Coming from 0.9.1: what looks or works differently. Coming from 0.8.167 or from 0.9.0: what became of your PMs, their jobs and everything else, what to do when you were in the middle of something, how to go back | current |

Backfilled 2026-07-24 from the shipped app (Phase 1 + Phase 2 epics E7, E8,
E10, E12) — written against the actual UI strings and behavior, not from
memory. Nothing here has been checked against a running build yet, which is
what keeps it at `draft`.

Status is `stub` (skeleton only), `draft` (written, unreviewed), or `current`
(accurate as of the last release).

## House style

- **Second person, present tense.** "Click ⊕ and pick a folder." Not "the user
  may then elect to…".
- **Lead with the task, not the mechanism.** The reader wants to close a
  session, not to learn about card records.
- **Say what they'll see.** Name the actual button text, tab name, or icon.
- **No jargon without a gloss.** "PTY", "hook", and "transcript" are our words,
  not theirs. If a term must appear, define it once in plain English.
- **Short sections with headings** — people scan manuals, they don't read them.
- Mark anything unfinished with `TODO:` so the compiler can flag it later.
- Screenshots are generated, never drawn or edited by hand: `npm run
  manual:shots` drives the real app and rewrites every picture in `img/`.
  Run it after the interface changes. To add one, add a `shot(...)` to
  `e2e/manual-shots.spec.ts` and reference the file from the page.
