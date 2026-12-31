# Phase 3 — The IDE

**Theme:** review, safety, and fleet-level surfaces. Phase 2 made sessions aware
of each other; Phase 3 makes the *work they produce* reviewable, reversible, and
legible across the whole fleet.

**Prerequisite:** Phase 2 cut 2026-09-28 at v0.8.100 (milestone closed, 0 open /
406 closed). Authoritative feature list: **DESIGN.md §8 "Phase 3"**. This file
breaks it into epics and records what the cut's sweep handed the phase.

**Milestone:** `Phase 3 - The IDE` (opened 2026-09-28), plus the standing
`Flakes & CI health` lane which is **deliberately not part of this phase**.

> **⚠️ WHAT THIS FILE IS AND IS NOT.** It is **epic-level scope**: enough to
> sequence the phase and to know which swept issue belongs to which surface. It
> is **not** a filed work-item plan. Per `00-process.md`, work items are written
> and filed **just-in-time** as the preceding epics near exit, and bulk-filing a
> phase is explicitly against process. **The 45 issues listed under the epics
> below are raw material, not work items** — they were swept in at the cut so the
> queue would stop lying about what Phase 2 owed, and most will be absorbed into
> an item rather than worked as filed.
>
> **`PROGRESS.md` is the authority on live state.** Never read the current item
> off this file; it is the one mistake this project keeps making.

---

## What the cut handed this phase

Phase 2 shipped on its exit criteria, not on an empty queue (owner, 2026-09-26).
Of the 63 open issues at the cut, **45 came here**, 14 went to the flake lane and
4 were closed as verified-dead. Three arrivals do not appear on DESIGN §8's
Phase 3 list at all and would otherwise have no parent:

1. **E21 responsiveness, carried forward** — it was never a Phase 2 exit
   criterion and is blocked on the owner's laptop capture, so it moved rather
   than held the cut. **#719 is the most severe open issue in the repo.**
2. **The injected-context trust boundary** (#832, #830) — a forgery hole in the
   signature feature.
3. **Onboarding and the manual** (#966, #965) — and #965 contradicts a Phase 4
   planning note; see its issue comment.

> **⚠️ AND THE DEBT PHASE 2 HANDED OVER, which outranks every epic below.** The
> dogfood tracker reads **20 hand-tested against 116 untested**. Phase 2's nine
> exit criteria were *demonstrated* (largely by e2e), not *used* — criterion 5
> rests on `dispatch.spec.ts`, and all six items of E13/Dispatch shipped in
> v0.8.100 without a single hand-test. **The owner's dogfood sitting comes before
> any epic here, and bugs it files outrank everything in this file.** Exit
> criterion 10 exists so this cannot happen twice.

> **📋 FILED 2026-10-30 — the design-vs-tracker audit, at Dan's request.**
> Eleven epics below had never acquired an issue (the same quiet failure as
> Phase 2's E13). Seventeen were filed as **#1505–#1521**, every one labelled
> **`needs-discussion`**: *"Before starting any of these tickets, they need to
> be gone over with me or the developer."* They are a record of the design, not
> approved work; `/next-item`, `/autopilot` and `/orchestrate` skip the label.
> E24 layer 3: #1505 (OQ 9 spike), #1506, #1507 · E25: #1508, #1509 · E26:
> #1510, #1511 (Dan: *"we don't need"* it; filed so the call is recorded),
> #1512 · E27: #1513–#1516 · E28: #1517 · E29: #1518 · E30: #1519 · E31:
> #1520 · E32: #1521. **Open, not filed:** exit criterion 0 below still says
> "a hunk can be edited in the diff pane", which e24-git-v2-design §6 decided
> against; #1506 carries the question.

**Seventeen epics is a lot, and Phase 2 was reconciled down once already
(2026-07-21) for exactly this reason.** Expect this list to be split or demoted
before it is filed. E24–E26 are the phase; E30–E32 are the likeliest candidates
to slip to Phase 4.

---

## Epics

### E23 — Responsiveness *(carried forward from Phase 2's E21)*
**Blocked on the owner.** Measure where the app is slow on the *laptop* at 3+
sessions, then fix the worst offenders — with real evidence, not the synthetic
throttle this epic exists to stop trusting.
`perf` · **#904** (measure, local-only timings) · **#719** (laptop CPU peg;
26h forensic + 5 watcher bugs inside) · **#716** (composer typing lag) · **#740**
(feed re-lays-out on any panel change — the other half of #716; deliberately
waits for real evidence) · **#743** (`seenNames.clear()` false new-file sweeps) ·
**#744** (Electron cache grew to 236 MB) · **#697** (watcher tuning follow-ups,
needs an SMB dogfood).
**Do not start the capture-dependent items without the capture.**

### E24 — Git v2: the read half finished, then the write half *(§5.7 — the phase's spine)*

> **📐 DESIGNED 2026-10-02 — read `docs/plans/e24-git-v2-design.md` before
> touching this epic.** It is the design record: what is actually on screen
> today (read off the code), the VS Code Git-extension research including the
> one `git log` format string to copy verbatim, the decision not to take a git
> library, the structural `diff-` panel decision, and a **15-item work
> breakdown with a stated order**. `mockups/git-v2.html` is the nine-screen
> visual; every item names its screen. Scope settled by the owner: **layers 1
> and 2 together**. Editable diff is **not** built (design §6 records why —
> hunk + selection staging covers it). Layer 3 below stays gated on the OQ #9
> spike.

**⚠️ CORRECTED 2026-10-02: the line below used to say the READ half shipped
"(status, diff, log)". There is no `git log` in the codebase and never was** —
this epic inherited the claim from DESIGN §5.7's as-built note, which has been
corrected too. The owner found it by using the app, not by an audit. Finishing
the read half is therefore part of this epic, not a prerequisite of it.

What shipped is `status` and `diff` only. This epic finishes the read half
(log, History tab, graph lanes, commit detail, the `diff-` panel family, the
source-control sidebar) and then adds the write half, which must be **one**
commit path, not two.

---

**✅ LAYERS 1 AND 2 ARE DONE — ALL FIFTEEN ITEMS, merged 2026-10-02 in PR #1053
(`7c4eeb5`). #1038–#1052 closed.** ⚠️ **Not released**; the version bump is
manual. `PROGRESS.md` carries the per-item record, and
`docs/plans/dogfood-testing.md` has a row per item with what to hand-test.

**What is on screen now:** `git log` + the History tab + the commit graph ·
commit detail expanding to its files, each opening a diff **at that commit** ·
the `gitdiff-` panel family with pop-out (the prefix is **`gitdiff-`**, not
`diff-` — that one was already taken by #504, and the design record is amended) ·
the Changes tab as a real source-control sidebar with resource groups, per-file
`+/−`, a filter, a branch/ahead-behind header and a totals bar · a folder tree
with single-child folders compressed · every change in one scroll · per-file
history (⏱) · VCS badges on the Files tab from **one** shared status · and the
write half: stage / unstage / discard, partial staging, the commit box, and
fetch / pull / push / branch.

**Three follow-ups are open, each filed with its reason rather than left as a gap
in a closed epic:** **#1054** (`Ctrl+F` inert in a `gitdiff-` panel) · **#1055**
(the §5.24 attribution id is a CARD id while every name says `sessionId` — the
rename, including a layout migration) · **#1056** (line-level staging: built,
measured putting the **wrong content** in the index, dropped; it needs per-line
zero-context hunks).

**Two security holes of the #776 class were found and closed inside this epic,
both by tests written to prove the opposite:** a repo config making `git log`
spawn a program through `gpg.program`, and the filter-driver guard not applying to
the write path, so `git add` ran a program of the repository's choosing. Both have
controls proving the hole was real before proving it is shut.

**And one decision the owner may want to overrule, which is one line:** a commit
deliberately **runs the repository's own hooks** (`guardArgs({ hooks: 'allow' })`).
Everywhere else a read refuses to let a repository execute anything; a commit is a
button the user pressed, and one that silently skipped their `pre-commit` would be
reimplementing `git commit`.

**Layer 3 (below) is untouched and still gated on the OQ #9 spike.**

---
Worktree create/merge-back flows with a review step · one-click squash-merge to
main + update-from-main (*table-stakes across Crystal / Claude Squad / Conductor /
parallel-code*) · cross-session same-repo conflict warnings · port/resource
conflict Feed warnings.
**Run the OQ #9 spike FIRST** — 7–8 real branches, merge-conflict endgame — and
design the worktree flows *from* its findings. The spike was billed as "embedded
in Phase 2" gated on *"once parallel worktree use is real"*, a gate that could
never open inside Phase 2. Mis-sequenced, not late.

### E25 — Files tab & document viewer v2 *(§5.7 + §5.30)*
The **Files** tab + file tree with VCS decorations · full file-type dispatch
(code / image / JSON / JSONL / CSV + a card for binaries) · live re-render
follow-tail for append-shaped files · viewer restore across relaunch.
**#521** (*owner-reported: "no discoverable way to open a file — I expected a
Files tab"*) · **#504** (`openDiff` can land a Changes tab in the document area) ·
**#506** (closing the source card silently stops live re-render — needs a "no
longer following" state) · **#508** (viewer copy button in a popped-out window).
One surface, one epic: planning the tree separately from the viewer builds two
file-navigation surfaces that disagree.

### E26 — Fleet surfaces *(§5.13, §5.16 mode 2, mission control)*
Plan these together — same fleet-wide "here is every session's pending thing"
plumbing, and independently-built versions would disagree within a release.
Cross-session review dashboard (all pending diffs, ranked by readiness) ·
**review queue pane** (§5.16 placement mode 2, deferred out of Phase 2 by the
2026-09-26 scope call) · mission-control dashboard (promoted from backlog —
research v2 made fleet dashboards the category standard) · usage tracking
(per-session chips, plan-usage meter, burn-rate / rate-limit events).
**#715** (per-session context-usage % in the card header — the number §5.13 never
surfaced) · **#722** (activity report: "what did we do" across sessions by date).
**Carry the `estimateCostUsd` fix here** (AR-P2-12): model pricing is baked into
the renderer's UI layer and an unknown model defaults to Sonnet rates — i.e. it
invents a number. With OQ #8 closed (no ClaudeMon engine coming) that logic needs
a home in main/shared, and this is the epic that gives it one.

### E27 — Windows, tray & archive *(§5.6, §5.24, §5.25, §7)*
All one window-management problem — decide them together or none of them.
Watcher windows for subagents · undercard tray + attention bubbling · **floating
approval window** (§5.16 mode 3; §5.16's own as-built note wanted it here or
dropped — kept) · tray mode + session archive v1 · fleet snapshots + layout DSL
v1 with the restore confirm gate (OQ #14/#15).
**#756** (focus-stealing policy: smart / urgent / focus / none, global +
per-session).

### E28 — Checkpoint & rollback v1 *(§5.28)*
Auto-checkpoint per turn · Feed-anchored restore chips · reversible rollback.
**Must land BEFORE E29** — autonomy without seatbelts inverts the risk order.

### E29 — Dispatch v2 *(depends on E28)*
`spawn_session` bus tool (agent-initiated) · rules-engine auto-dispatch (on done
+ tests pass → clean-room review) · bounded fix / re-review loops.
**Gate:** E13/Dispatch v1 has never been hand-tested (see the debt note above).
Do not automate a loop over a v1 nobody has watched run.

### E30 — Cross-session drag *(§5.4 Tier 1 + §5.5 Level 1)*
**Blocked on E24 and E25 by design.** The **file drag** needs E25's Files tab to
drag from; the **diff-hunk drag** shares a selection model with E24's editable
diff and building it alone would grow a second hunk-selection path. §5.5 **Level
1 (excerpt injection)** rests on that tier and comes along — with its open
question intact rather than pre-answered: *with `@`-references and the context
chip both shipped, is dragging raw text between sessions still worth a gesture?*
Answer it here, with the dogfooding behind it.

### E31 — Capability Inspector *(§5.19)*
Per-session skills/agents view · drag-to-copy across sessions with
provenance-aware semantics.

### E32 — Headless task panes
Stream-json fire-and-forget queue.

### E33 — Onboarding & the manual
**#966** (first-run tutorial: skippable coach-mark tour, re-runnable from Help) ·
**#965** (HTML user manual: audit every shipped feature, reconcile
`docs/manual/`, render to HTML, owner screenshot shot-list).
**#965 contradicts `03-later-phases.md`'s Phase 4 note**, which dated the manual
build late so it would "compile content that already exists, not become a writing
project". A filed issue outranks a note, so it is scoped here — but the note's
reasoning holds: auditing 116 untested features audits what nobody has used.
**Sequence it after the dogfood sitting; the owner may prefer it back in Phase 4.**

### E34 — Trust, input & error hardening
**#832** (*bug* — another session's output can steer THIS session's file
attachments via `@word` inside injected context) · **#830** (collapse injected
`@`-mention context inside a sent turn, **with the forgery guard** — the shared
piece, so run it with #832 or as one item) · **#499** (unbounded prompt text over
IPC; the reference extension truncates at 50k — plus bidi characters in
attachment titles) · **#670** (`String(err)` in ~50 catch blocks renders
`[object Object]` to users; unreachable by #255's campaign, needs its own
decision) · **#824** (drift detector: `sessionKind` is a CLI envelope key
declared nowhere).

### E35 — Layout & tab ergonomics
**#619** (middle-click a tab to close it) · **#620** (drag a session tab onto
another group's tab strip to dock as a sibling — no center-target hunting) ·
**#631** (hover a tab or rail entry → the session's last prompt) · **#695** (card
overflow menu clips on 3–4-way splits; needs a rect-anchored `placeMenu`) ·
**#702** (E12-04's grid-drag membership adoption looks dead in general —
`openPanel` fires `onDidGroupChange` before `doAddPanel` registers) · **#731**
(can't drag a stacked session out to a full-height column) · **#582** (cross-group
drop lands by arrival order, and nav's ungroup drop lacks a `from===to` guard).

### E36 — Attention legibility *(owner sittings — gated on Dan)*
`owner-action` · **#528** (session attention states: the coloring scheme and
needs-attention behaviour aren't intuitive) · **#529** (the focused session's
border is not prevalent enough — which-window-am-I-in must be unmissable) ·
**#710** (does a stuck pinned row read as floating, and should a pin escape its
group card?) · **#718** (working sessions are too quiet in the rail; the busy
spinner isn't enough).
**Three of these four are `[user]` design sittings: they are decisions, not
tickets.** Nothing here can be built until the owner sits with the app. #718
carries options inside and is the one that could move first.

### E37 — Feed & composer follow-ups
**#978** (local slash-command output — `/usage`, `/cost`, `/context` — never
reaches the Feed on the stream; **this is the one caveat v0.8.100's in-app
release notes still advertise to users**) · **#981** (the composer's height cap
does not enforce the room it was offered; the conversation pays ~49px and
`MIN_FEED_PX` is not held) · **#680** (Feed ignores `isReplay` on user echoes — a
duplicate-rendering bug the day resume-plus-replay exists) · **#693**
(unmeasured: does the CLI write an attachment-only turn as an ordinary user line
or `isMeta`?) · **#757** (a small identifying icon per tool block) · **#717**
(turn boundary round 2 — the #640 rule + NEW PROMPT caption still isn't easily
spotted; owner's verdict after hand-testing).

### E38 — Accessibility & voice
**#685** (post-#268 contrast stragglers: `--muted` on `--chip` 4.10:1 nordic,
`--faint` timestamps 2.57–2.73:1 app-wide, runtime group-header palettes
unauditable) · **#941** (the palette's four named-rung commands are still silent —
only the ladder STEPS got a voice in #581) · **#942** (a chord whose command is
disabled is completely silent; the dispatcher has a `disabledReasonKey` and never
speaks it) · **#851** (the context chip is drag-only — no keyboard or palette way
to hand a session's context to another).

### E39 — Bus, approvals & notification follow-ups
**#861** (Blackboard has no way to remove a note, so the 100-key cap is a one-way
door — the same shape as #974's finding that a standing grant had no revoke) ·
**#588** (do plan-mode Direct sessions surface an in-app permission bar?
*partly answered by #952 — read the issue comment before re-deriving it*) ·
**#675** (expired-toast Allow needs a `ToastActivatorCLSID` the NSIS shortcut
doesn't write — Action Center activation gap).

### E40 — More than one AI *(§5.3 + §5.5 cross-provider + §5.15; pulled forward from Phase 4)*

> **📐 DESIGNED AND FILED 2026-10-15 — read `docs/plans/e40-multi-ai-design.md`
> before touching this epic.** It is the design record: the owner's decisions,
> what the code actually looked like, the seam, the ACP engine, and the 13-item
> breakdown with its order. `mockups/multi-ai.html` is the six-screen visual.
> Filed as **#1284–#1296** in this milestone.

The owner, 2026-10-14: *"I want to add the ability to use another account from
another AI company and model."* The provider contract was real, but the Session
view spoke Claude's wire format directly, and #952 had removed the PTY that
DESIGN §5.3's "generic adapter" relied on. E40 does three things:

- puts a neutral seam under the Session view (Claude unchanged);
- builds **one** engine for the Agent Client Protocol, which ~40 coding AIs
  speak, Codex first;
- adds the owner-visible half:
  - the AI icon and status ring;
  - the AI switch beside the model chip;
  - handoff with a divider when switching;
  - Settings → AIs with detection on every startup and a "Something else" form;
  - cross-AI dispatch.

**Pulls forward DESIGN §8 Phase 4's Codex/Gemini adapters and generic adapter.**
API-key auth stays in Phase 4. Local models are "later", but come along through
OpenCode/goose over the same engine.

**#1284 is `[user]`: the owner installs Codex and logs in.** It blocks only the
probe (#1285) and what follows it. The seam work (#1286 → #1287 → #1289) runs on
a fake ACP agent and can start immediately.

### E41 — Ideas from the Orca comparison *(filed 2026-11-02; not yet decided)*

> **Filed at the owner's request; every item is `needs-discussion`.** The
> comparison and the reasoning are in `docs/competitive-review-orca-2026-11-02.md`.
> Nothing here is approved work, and none of it is an exit criterion.

**#1540** comment on diff lines and send them to the AI · **#1541** scheduled
runs with a precheck · **#1543** hibernate idle sessions, measured first ·
**#1544** a status note the AI can set · **#1545** GitHub issues and PRs, start a
session from one *(waits on the trust boundary, #832 and #830)* · **#1546**
AI-line markers in the diff gutter. **#1542** (fan-out, compare, merge the winner)
sits in E24 layer 3 and waits on #1505 and #1506. *(2026-11-22: #1505 closed,
#1506 and #1542 moved under E42.)*

### E42 — Projects: open a repo once, run many sessions in their own worktrees *(approved 2026-11-22)*

> **Dan, 2026-11-22:** *"I like all of this, and I like all of what you
> recommend, so let's do this."* Parent **#1636**; mockup `mockups/projects.html`.
> E42 absorbs E24 layer 3's worktree items.

A **project** is one repo (keyed by git's common directory). It holds that
repo's **worktrees**, and each worktree holds one or more **sessions**. Plain
sessions and groups stay as they are.

1. **#1637** projects in the rail, nothing created or deleted.
2. **#1506** create a worktree (re-scoped). First: measure the CLI's
   `--worktree` flag; the plan is our own `git worktree add`, because a project
   allows several sessions per worktree.
3. **#1638** finish: update from main, push and PR (**a PR is the merge**),
   safe removal. First: the `/orchestrate` history review that replaced #1505
   (`spike/findings/1638-parallel-branch-conflicts.md`: update is a merge, and
   conflicts are handed to the session or the user).
4. **#1616** session follows its AI into a worktree, then **#1507** shrunk to
   port and dev-database clashes.

Later and still `needs-discussion`: **#1542** fan-out and compare.

### E43 — Files & editor: an explorer, editor panels beside sessions, editing *(approved 2026-12-21; DESIGN §5.37)*

> **Dan, 2026-12-21:** picked layout C and the activity bar, chose a mixed tree-icon
> style, said *"I think we want to edit"*, and closed with *"Love it. Let's create
> the epic and all the tickets."* Parent **#2084**; mockup `mockups/files-editor.html`.
> E43 takes over E25's remaining viewer work.

1. **#2085** activity bar + Explorer that follows the focused session; the
   card's Files tab goes away.
2. **#2086** files open as editor panels in the session grid (read-only Monaco,
   session-coloured tabs, breadcrumbs, status bar).
3. **#2087** tree icons: chevrons, coloured file symbols, theme-following
   folders (outlined dark, yellow light).
4. **#2088** images, PDF, binary card · **#2089** CSV table, JSON/JSONL tree ·
   **#2090** sandboxed HTML preview. (#1508 closed into these.)
5. **#2091** editing and saving, with **#2092** the clash guard — editing does
   not reach a release without the guard. #2092 is L: split before starting.
6. **#2093** quick-open (Ctrl+P) · **#2094** search across files.
7. **#2095** file operations (takes #1519's file half).
8. **#2096** language picker, remembered per extension.

Rides along: **#1509** (live-follow, restore across relaunch) builds on #2086.
Later and `needs-discussion`: **#1546** AI-line gutter, **#2083** the in-app
browser (the Browser view on #2085's activity bar).

### E44 — PM sessions: hand a session a job, it runs the items in parallel *(approved 2026-12-22)*

> **Dan, 2026-12-22:** designed in a grilling session; *"Yes to all, and make
> sure you keep the mockup and point to it."* Parent **#2142**; mockup
> `mockups/pm-sessions.html`; terms in `GLOSSARY.md`; decision record
> `docs/adr/0001-switchboard-owns-the-job-record.md`.

The `/orchestrate` skill built into Switchboard and made generic: a **PM role**
on a Claude session, a **job** split into **items**, worker sessions in
worktrees (optional), a **Board**, and everything editable in Settings → PM
sessions. A project can plug in its own workflow with start, finish and wrap-up
commands (Dan's work `/start-ticket`).

1. **#2143** foundation: PM role, + PM, job form, job record and tools, settings.
2. **#2144** Board tab (List and Columns) and the PM's row summary (takes over **#1898**).
3. **#2145** project rules: start, finish and wrap-up commands, worktree
   checkbox. First: measure how the CLI treats text after a slash command.
4. **#2146** item stages: reporting, history and rounds, skill-author snippet.
5. **#2147** item endings, close/keep settings, finished and past jobs, Pause/Resume/Stop.
6. **#2148** resume after a relaunch.
7. **#2149** manual chapter.
8. ~~**#2150** after v1: review `/orchestrate` with Dan, then move its rules into
   this repo's project rules (owner action).~~ Taken over by E45 step 19
   (**#2264**), 2026-12-25.

Related, not absorbed: **#1512** (mission control), **#1518** (Dispatch v2),
**#2113** (change a running worker's model).

### E45 — The simpler session model: Operator, a PM per project, the work, plain sessions *(approved 2026-12-25; DESIGN §5.40)*

> **Dan, 2026-12-25:** decided one question at a time on the map "Wayfinder: a
> simpler session model (Operator, PM, work)" (issue 2208, thirteen tickets),
> then *"Go ahead and write the spec"* and, to the split below, *"Yes to all."*
> Parent **#2246**; spec `docs/DESIGN.md` §5.40 (parts A to M); terms in
> `GLOSSARY.md`, which ends with the words being retired.

One **Operator** above every project, one standing **PM** per project, the work
under each PM, and **plain sessions** on the side. The job form, the PM switch,
session groups, project groups and worktree boxes go. Each project gets its own
workspace, and a pinned session stays on screen through every switch.

**Group 1: works in today's app, ships in any release.**

> **All eight merged, 2026-12-25 and 26** (the `/orchestrate` run of those days,
> on green CI; none released yet). What each worker decided where the ticket was
> silent is in `PROGRESS.md`, under "To flip if Dan wants". Follow-ups filed:
> issue 2285 (a maximize that may be dropped), issue 2291 (Awaiting PRs and a
> project with no worktree left).

1. **#2247** words in the app: "helpers", and "the user" where the app says operator. S
2. **#2223** closing a worker session yourself settles it: the PM is told, the item ends Cancelled. S
3. **#2248** Project settings…: one window, a project's own choices, the default template. M
4. **#2249** the Needs you block, answered in place. M
5. **#2250** the Awaiting PRs block (after 4). S
6. **#2251** names that read well in the phone's list. S
7. **#2252** a workspace for each project, with the one-time split of today's. M
8. **#2253** Pin session keeps a card on screen: the pinned area and its setting (after 7). M

**Group 2: the switch. Merges on green CI as usual; NO RELEASE until all seven are in.**

> **All seven merged, 2026-12-26 and 27**, each on green CI after a separate
> review, and released together as **0.9.0** (Dan, 2026-12-27: *"This is a big
> release. I'm going to say, 'Go to 0.9.0.'"*). What each worker decided where the
> ticket was silent is in `PROGRESS.md`, under "To flip if Dan wants". Clean-up of
> the upgrade code, once both of his machines have moved: issue 2321.

9. **#2254** one standing PM per project; a job is a message; the job form, + PM
   and the role switch go (after 3). First: a few real Claude turns. M
10. **#2255** one board per project: Jobs strip, Finished jobs, a report per job (after 9). M
11. **#2256** the Sessions list: a project's row is its PM, running work under it,
    plain sessions at the bottom (after 4, 9, 10). M
12. **#2257** groups, worktree boxes, their tags and ordering leave the list (after 11). M
13. **#2258** only a PM starts worker sessions; the setting and "orchestrator" go (after 9). S
14. **#2259** Hand to the PM…, and no Dispatch on a PM (after 9). S
15. **#2260** the migration: backup, summary, every row of §5.40's table (after 9 to 13; last). M

**Group 3: the Operator. Nothing depends on it; it may come one release after the switch.**

16. **#2261** the Operator: row, folder, brief; reads everything, writes only to PMs;
    the product file (after 9). First: a few real Claude turns. M
17. **#2262** its controls: Pause, Stop and Resume per project; PMs report back to it (after 10, 16). M
18. **#2263** its strip: answer any project's worker session from its view (after 4, 16). S
19. **#2264** `[user]` after it ships: decide with Dan what happens to `/orchestrate`
    (takes over **#2150**). S

**How it is released (Dan, 2026-12-25).** The waiting fixes go out in 0.8.167
before step 9 starts. There is no way to run the old and new models side by
side and the migration runs once, so steps 9 to 15 reach him in one release.
Each step updates its own manual pages; there is no manual step.

Related, not absorbed: **#2240** (the phone probe), **#1511** (review queue
pane; step 4 covers most of it), **#2113** (a PM changes a running worker
session's model). Dropped for it: **#2235** (the + group button). Left out of
the spec, each for a map of its own: the PR review system, and running across
two machines (**#1810**).

---

### E46 — Several PMs in a project *(approved 2026-12-27; issue #2350, in the epic #2333)*

Takes back one decision of E45: "one standing PM per project". The project's row
is only a heading; each PM has its own row, board, Pause and Stop, with its work
indented under it. Overall control is the Operator's job, later.

| Step | Issue | What | After |
|---|---|---|---|
| 1 | #2352 | A project can have more than one PM | |
| 2 | #2353 | A board, Pause and Stop for each PM | 1 |
| 3 | #2354 | The Sessions list (takes in #2330 and #2331) | 1, 2 |
| 4 | #2355 | A PM works on the branch it is on (settles #2328) | 1 |
| 5 | #2356 | The upgrade keeps every PM, and gives 0.9.0 its merged PMs back | all |

**All five merged on 2026-12-27 and 28**, each on green CI after a separate
review, and released together as **0.9.1**. What the workers decided where the
tickets were silent is in `PROGRESS.md`.

**The rest of the epic #2333 but for #2345 went out as 0.9.2** (2026-12-31): "Needs you" only for
approvals and questions, no Events panel, PMs that can be removed, worker sessions that sleep or
run on another AI, and the fixes beside them. #2345 comes after it.

## Order

**Before any epic: the owner's dogfood sitting.** 116 untested features, all of
Dispatch among them. Bugs it files re-order everything below.

**E40 runs ahead of the list below** (owner, 2026-10-15, *"let's get going"*).
Its seam items need nothing from him; its Codex items wait on #1284.

**E42 (Projects) is the current item** (owner, 2026-11-22, *"let's do this"*).
It replaces step 2's OQ #9 spike: #1505 is closed, and the worktree flows are
designed from the `/orchestrate` history instead (#1638).

**E45 (the simpler session model) is approved and filed, and waits for the
owner's go** (owner, 2026-12-25: *"Before we start development, though, I need
to update Switchboard."*). Take its steps in the epic's order. Cut 0.8.167
before step 9, and cut no release between step 9 and step 15.

**E45 groups 1 and 2 are merged and released** (0.8.167 on 2026-12-26, 0.9.0 on
2026-12-27). Next for E45: Dan uses 0.9.0, then group 3, the Operator, from step
16 (#2261), when he gives the word.

**E43 (Files & editor) is approved and queued** (owner, 2026-12-21). Its steps
are ordinary tickets — no `needs-discussion` — so a run may pick them up; take
them in the epic's order.

1. **E23** as soon as the capture lands — it is blocked on evidence, not effort,
   and #719 is the worst open issue in the repo.
2. **E24's OQ #9 spike first**, then E24 proper. It is the phase's spine and
   everything in E30 and half of E25's value waits behind its commit path.
3. **E25** beside E24 (different surfaces, no shared code until E30) — #521 is
   owner-reported and unblocks three viewer bugs.
4. **E34** can run any time and should run early: #832 is a trust bug in a
   shipped feature, and it is small next to the epics around it.
5. **E26** after E24/E25 — it composes their surfaces plus the usage engine.
6. **E28 → E29**, in that order, never the reverse.
7. **E27**, then **E30** (hard-blocked on E24+E25), then **E31/E32**.
8. **E35 / E37 / E38 / E39** interleave anywhere — they are the sweep's long
   tail and are the natural filler between heavy epics.
9. **E36** whenever the owner sits. **E33** last, or back in Phase 4.

---

## Exit criteria (Phase 3 ships when)

0. **The write half of git is real:** a hunk can be edited in the diff pane and
   committed from it, and a worktree branch squash-merged to main with a review
   step — without dropping to a terminal. (E24)
1. **A file can be found, read and edited:** an Explorer shows the focused
   session's tree with VCS decorations, every file type opens in an editor panel
   beside the sessions, a text file can be edited without losing the AI's
   concurrent writes, and open editors survive relaunch. (E25 → E43, amended
   2026-12-21)
2. **Every session's pending approval is answerable from one surface**, arrowed
   through and batch-grouped. (E26)
3. **A subagent gets its own watcher window** and its attention bubbles up to the
   undercard tray without stealing focus. (E27)
4. **A turn can be rolled back, and the rollback undone.** (E28)
5. **Auto-dispatch runs a bounded loop with seatbelts on:** done + tests pass →
   clean-room review → bounded fix/re-review. (E29, after E28)
6. **Usage is visible per-session and fleet-wide, and invents no numbers** — an
   unknown model must not silently price as Sonnet. (E26)
7. **OQ #9 is answered empirically**, from 7–8 real branches rather than from
   argument, and the worktree flows were designed from the answer. (E24)
8. **The app feels responsive on the LAPTOP at 3+ sessions**, demonstrated by
   measurement on the owner's own hardware — not by a synthetic throttle. (E23)
9. **Litmus test passes on everything shipped** (PHILOSOPHY §4) — the standing
   per-item gate.
10. **(NEW, and it is the lesson of Phase 2's cut.) Hand-testing is not a
    backlog.** Every user-facing item shipped in this phase is hand-tested and
    recorded in `docs/plans/dogfood-testing.md` **before the phase cuts**, and no
    exit criterion above is ticked on the strength of an e2e alone. Phase 2 cut
    with 20 tested against 116 untested and with criterion 5 resting entirely on
    `dispatch.spec.ts`; that was a legitimate call made once, with eyes open. It
    is not a precedent.
11. **(Added 2026-10-15 with E40.) A second AI is a peer, not a demo.** The owner
    runs a real Codex session in the same Session view as Claude, switches a
    card between them and back, and gets a Codex review of a Claude session's
    work. A further ACP agent is added through "Something else" with no code
    change. (E40)
