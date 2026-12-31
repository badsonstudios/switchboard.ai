# switchboard.ai — Project Context

> **Read this at the start of EVERY session.** Run the `/startup` skill to load
> this file, the references in `skills/startup/references/`, check the
> environment, and — most importantly — read **`PROGRESS.md`** to see exactly
> where work left off. The root `CLAUDE.md` imports this file so it auto-loads.

---

## Project Overview

**switchboard.ai** is an "IDE for AI sessions": one cross-platform desktop app
(Electron + TypeScript) hosting many concurrent AI coding-agent sessions
(Claude Code first, other CLIs via adapters), each in its own project folder —
replacing the many-VS-Code-windows workflow with a single orchestrator:
attention routing, inter-session communication, per-session git/diff panes,
approvals, and usage tracking.

**Status:** Spike 01, Phase 1 and Phase 2 are complete; Phase 3 (The IDE) is
current. Shipping as v0.9.x. `PROGRESS.md` is the authority on where things
actually stand.

**Never read the current item off this file; read `PROGRESS.md`.**

**Design docs (the source of truth for what to build):**

| Doc | Contents |
|---|---|
| `docs/DESIGN.md` | The design record — **40** feature sections (§5.1–§5.40; §5.40 is the simpler session model, built in 0.9.0 but for its Operator; 0.9.1 gave a project several PMs, 0.9.2 worker sessions on another AI), roadmap, open questions, competitive research. §8's Phase 2 block carries the 2026-09-25 audit: which features shipped, which were never filed, and why the issue queue could not show the difference |
| `docs/PHILOSOPHY.md` | The constitution — principles + the feature litmus test **every feature must pass** |
| `docs/extensibility.md` | Internal contributor guide — contribution points, capability manifests, the bootstrap rule (§5.23 seams; NOT a public plugin API) |
| `docs/reference-implementations.md` | **When a CLI contract is unclear, read this first.** Two sources on this machine: the unpacked Claude Code VS Code extension (a known-correct consumer — the embedded Agent SDK, the stream-json protocol, the full `settings.json` schema) and the PATH `claude` binary itself (§2.1) — **its strings are greppable on any version, but its code only up to 2.1.337 (from 2.1.352 it is Bun bytecode); for code paths read an older version's source, §2.1.2**. Navigation recipes and the rules for using both |
| `docs/plans/00-process.md` | How we work: phases → work items → GitHub issues → PRs |
| `docs/plans/06-phase-3-ide.md` | **Current work** — Phase 3 epics & work items |
| `docs/plans/04-phase-2-switchboard.md` | Phase 2 epics & work items — complete |
| `docs/plans/01-spike-foundations.md` | Spike 01 spec (S-01…S-08) — complete |
| `docs/plans/02-phase-1-mvp.md` | Phase 1 epics & work items — complete |
| `docs/plans/dogfood-testing.md` | What Dan has and hasn't hand-tested (standing rule below) |
| `design_handoff_control_room/` | Visual design (mockup export + theme screenshots) |
| `docs/manual/` | **User manual** (Markdown) — written as features ship; source for the future HTML manual |
| `docs/competitive-review-orca-2026-11-02.md` | Orca compared with switchboard: what each has, what we filed from it (#1540–#1546) and what we deliberately left out. A dated snapshot, and nobody ran Orca |
| `PROGRESS.md` (root) | **Live state** — current/next item, log. Always current |

**Hard constraints (never violate):** subscription-first (local `claude` CLI,
never require an API key) · host-don't-reimplement (the real CLI decides and
does; never fake an interaction it kept for itself — **P7 amended 2026-07-31,
PHILOSOPHY §6: the terminal is a transport, not the constitution**)
· local-first (no accounts/cloud/telemetry) · fail-open (our breakage never
blocks a session) · every feature passes the PHILOSOPHY.md §4 litmus test.

---

## Standing rule: never guess a CLI contract

**If you are stuck on how the `claude` CLI behaves — a flag, a payload shape, a
protocol message, a settings key — read `docs/reference-implementations.md`
BEFORE guessing.** This applies to every item, not just the transport work.

The **Claude Code VS Code extension is unpacked on this machine** and is a
*known-correct consumer* of every contract we depend on:

- the **embedded Agent SDK**, including its full **CLI argument builder** — the
  authoritative list of what the CLI accepts and in what combination;
- the **stream-json protocol** — message types, the `control_request` /
  `control_response` channel, `can_use_tool` payloads;
- the complete **`settings.json` schema**, including keys `--help` never
  mentions.

**How to read it without destroying your context:** the bundle is minified —
`extension.js` is one 2.6 MB line, `webview/index.js` is 4.8 MB. **`Read` will
blow up your context.** Use `grep -o` with fixed context widths; the recipes are
in the doc.

**What the PATH binary can answer depends on its version (2026-12-20):** from
CLI **2.1.352** it is Bun bytecode, so you can read only its *string pool* (log
lines, field names, `.describe()` text; non-ASCII strings are UTF-16LE) and
not the code that uses them. "What does the CLI DO with X?" needs source: the
VS Code extension's 2.1.332 binary, or the published npm tarball of an older
version. Recipes for all three are in `docs/reference-implementations.md` §2.1;
record the version you read.

**The rules:** read *contracts*, don't copy *code* · **verify anything
load-bearing against the CLI on PATH** — the extension ships its own `claude`
binary (~287 MB, `resources/native-binary/`) and can differ from Dan's install,
which is exactly why S-10 probe A had to be run instead of assumed.

---

## The Work Loop (GitHub issues, just-in-time)

Tracker: **GitHub issues** at `badsonstudios/switchboard.ai`, filed per-milestone
just-in-time from the plan files (see `docs/plans/00-process.md`). Milestones
mirror phases. **Ask GitHub which are open rather than naming one from memory**
(`gh api repos/badsonstudios/switchboard.ai/milestones --jq '.[].title'`): a
`gh issue list` against a closed milestone silently returns nothing, and
`gh issue create --milestone` against it refuses. `PROGRESS.md` says where work
actually is.

1. Dan says **"do the next item"** (or `/next-item`, or `/next-item S-03` /
   `/next-item 3`).
2. The skill reads `PROGRESS.md` → picks the issue → plans (and posts the plan
   to the issue) → implements → tests green → `/review` → iterates → rebases →
   `/commit-push-pr` (branch + PR referencing the issue) → **merges on green
   CI** → updates `PROGRESS.md` → **reports**. It does not stop in the middle.

   **One checkpoint, and it is at the end.** There is no plan approval and no
   commit approval: Dan chose **merge on green CI, the summary is a report**.
   The oversight point is the plain-English report *after* the work has
   landed, and his lever is "change that" or "revert that", not "yes you may
   proceed".

   Do not re-add a gate one level down — `/commit-push-pr`, `/commit` and `/pr`
   follow the same rule. **Blockers still stop the run**: a decision
   only Dan can make, a `[user]` item, red CI. Those are blockers, not gates —
   say so plainly and record them in `PROGRESS.md`.
3. `/pm` manages planning: keeps `docs/plans/*` healthy and files the next
   milestone's issues when a phase nears exit. It does NOT bulk-file future
   phases.

**User docs are part of every item (added 2026-07-24):** anything user-facing
writes its `docs/manual/` page **before the PR opens**, while the feature is
fresh. Plain English, for someone who has never read DESIGN.md. Drafts and
`TODO:` placeholders are fine; a missing page is not. Details:
`docs/plans/00-process.md` → User documentation.

**Every item ends with a hand-off (added 2026-07-26):** before the technical
summary and before the PR, say in **plain English what the thing does**, then
give a **numbered list of what Dan should test** — actions plus what he should
see, noting what the automated tests already cover so he never repeats machine
work. `/next-item` Step 9; the same two sections go in the PR body (test list
as checkboxes) and in `/autopilot`'s draft PR. Details:
`docs/plans/00-process.md` → The hand-off.

**PROGRESS.md discipline (critical):** update it the moment an item starts,
the moment it finishes, and when anything notable happens between (blocker,
scope change, half-done state at session end). A fresh session must be able to
read PROGRESS.md and know *exactly* where things stand without asking.

**Dogfood test tracker (standing rule, added 2026-08-15 at Dan's request):**
`docs/plans/dogfood-testing.md` records what Dan has and hasn't hand-tested.
**Update it automatically, without asking**, whenever: a user-facing feature
merges to main (add it as UNTESTED with a how-to-test line); Dan reports a
hand-test result (move to TESTED, or to the found-a-bug log with the ticket
number); or a fix for a logged bug ships (move it to RE-TEST). When Dan asks
"what should I test?", answer from this file — the UNTESTED and RE-TEST
sections, as numbered steps with expected results. Commit tracker updates
with the same rhythm as PROGRESS.md.

---

## Environment & Shell

- **OS:** Windows 11, native. The app is developed and run natively; WSL
  (Ubuntu 24.04) exists and is used for **one** thing: reproducing a Linux CI
  failure locally instead of pushing and waiting ~10 minutes for the runner.
  Recipe, proven 2026-07-28 (#112):
  - Clone into the WSL filesystem (`git clone /mnt/c/Projects/Switchboard.ai
    ~/sb-linux`), **not** `/mnt/c` — `node_modules` there holds win32 binaries
    for electron and node-pty, and `/mnt/c` I/O is slow. Then `npm ci`.
  - **WSLg gives a real display** (`DISPLAY=:0`), so `xvfb` is not needed and
    Playwright runs as-is. Note this means it is NOT a faithful CI repro: CI
    uses `xvfb-run -a` (screen `1280x1024x8`), and some failures are specific
    to that. Rootless Xvfb does **not** work here — WSLg owns
    `/tmp/.X11-unix` and `xkbcomp` is missing.
  - Electron's system libs can be had **without sudo**: `apt-get download
    <pkg>` then `dpkg-deb -x <deb> ~/elibs/root`, and export
    `LD_LIBRARY_PATH=~/elibs/root/usr/lib/x86_64-linux-gnu`. Only
    `libasound2t64` was missing on this machine (`ldd node_modules/electron/
    dist/electron | grep "not found"` tells you).
  - **Check Windows first.** #112 looked Linux-only and reproduced on Windows
    at ~1 in 3 isolated runs; the WSL detour cost more than it returned.
- **Shell preference: bash first** (Git Bash) for scripts/commands; PowerShell
  only when bash genuinely can't do the job.
- Utility scripts ship in both `.sh` and `.ps1`; prefer the `.sh` version.
- **Node 22 LTS + npm**, `gh` CLI (authenticated; account login
  `badsonstudios`). The **`claude` CLI** must be installed and logged in — it is
  both a dev dependency (the spike drives it) and the product's target.

## Secrets & the `.env` file

All tokens and keys live in **`.claude/.env`** (none are required yet).

- **`.claude/.env` is NEVER committed** — git-ignored, and a PreToolUse hook
  (`.claude/hooks/block-env-staging.sh`) blocks `git add` of `.env` files.
- **`.claude/.env.example` IS committed** — placeholders only. New secret → add
  a placeholder line there and tell Dan to fill in the real value.
- The app itself stores user credentials in the OS credential store — never in
  files (DESIGN.md §5.29). No `ANTHROPIC_API_KEY` anywhere: the `claude` CLI
  runs on Dan's subscription.

## Source Control — GitHub

- **Repo:** `https://github.com/badsonstudios/switchboard.ai` (public).
- **Branches:** `main` is always-working; one `feature/s-<nn>-<slug>` (spike) or
  `feature/<issue#>-<slug>` branch per work item; PR references the issue
  (`Closes #<n>`); **Claude squash-merges once CI is green** — the gate is green
  CI, not a human click.
  Reviews are deliberately NOT required on `main`; red CI does not merge.
- **Every commit goes through a PR — including docs-only ones.** `PROGRESS.md` close-outs, the dogfood tracker, plans, skills:
  branch, PR, merge on green CI. **Never push to `main`.** A push that prints
  "Bypassed rule violations for refs/heads/main" went straight to `main` —
  that line is the alarm.
- **CI does less for non-code PRs (2026-11-29, Dan's call).** The four required
  checks always report, but their heavy steps are skipped by what the PR
  touches: only `.claude/` and `PROGRESS.md` → the stray-byte scan alone (~1 min); only
  documentation (`docs/`, `design_handoff_control_room/`, `spike/findings/`,
  root-level `*.md`) → the unit suite once on Linux (~3 min); anything else →
  everything. The rule and its fail-safe are in the `changes` job of
  `.github/workflows/ci.yml`. A docs PR that also touches one code file is a
  code PR.
- **e2e runs as two shards per OS (#1675).** The required `e2e <os>` checks
  are gates that pass only when both `e2e shard N/2 <os>` jobs succeeded; a
  red gate means open the red shard. Never rename the gates or edit the
  ruleset to match a workflow change. Details: `startup/references/testing.md`.
- Details: `skills/startup/references/git-workflow.md`.

## Working / Temporary Files

- Scratch scripts, downloads, throwaway files → `.claude/work_files/` (git-ignored).
- Probe code lives in `spike/probes/<issue#>/` and findings in `spike/findings/`
  (see Project-Specific Notes).

---

## Skills & Agents

Run skills with `/<name>`; agents are delegated to automatically.

| Skill | Purpose |
|-------|---------|
| `/startup` | Load context + read PROGRESS.md + verify environment (every session) |
| `/pm` | Planning manager — keep `docs/plans/*` healthy, file next milestone's issues just-in-time, triage |
| `/next-item` | **Orchestrator** — pick up the next issue → plan → implement → test → review → PR → merge on green CI → report. No approval gates; the one checkpoint is the report at the end |
| `/autopilot` | **Unattended milestone runner** — many consecutive items on ONE `auto/<milestone>` branch + one draft PR, never merging to `main`. Since 2026-09-08 its old distinction ("`/next-item` without the gates") is gone; what is left is batching and the never-merge posture. Reach for `/next-item` unless you specifically want the whole milestone on one reviewable branch |
| `/orchestrate` | **Parallel orchestrator** — analyze the queue, dispatch parallel workers in worktrees (Opus by default; the skill's table sets model and effort per kind of work), sole writer of PROGRESS.md, merge internal PRs on green CI, queue user-facing PRs for Dan. Workers follow `skills/orchestrate/worker-contract.md`. Supersedes /next-item + /autopilot while a run is active |
| `/check-code` | Code-quality analysis of changed files |
| `/review` | Deeper architecture / correctness review (code-reviewer agent) |
| `/commit-push-pr` | Commit, push, open a PR, merge on green CI (does not ask) |
| `/explain` | Explain code or a concept (read-only) |
| `/deep-research` | Multi-source web research with citations |

**Commands** (`.claude/commands/`): `/commit` (stage + commit), `/pr` (push +
open a PR via the `new-pr` script). Neither asks first — invoking them is the
approval.

| Agent | Purpose |
|-------|---------|
| `code-reviewer` | Read-only architecture & code review |
| `debugger` | Root-cause analysis of errors and failures |
| `deep-research-agent` | Comprehensive multi-source research |

## Keeping Skills & Agents Up to Date

The skills and agents are **living tooling** (migrated from BrainHarbor
2026-07-18, adapted to issue-driven flow). Proactively: flag drift during
`/startup`; update skills + `startup/references/*.md` after stack/structure
changes; capture repeated manual tasks as new skills/scripts; fix stale
guidance at the source and tell Dan what changed.

## Utility Scripts

In `.claude/scripts/` (see `scripts/README.md`): `new-pr` (branch/commit/push/
PR), `load-env`, `get-secret`, `statusline.sh`.

## Hooks

Configured in `.claude/settings.json`:

- **block-env-staging (PreToolUse):** blocks `git add` of secrets files;
  `.env.example` allowed. Requires Git Bash.
- **build-test-gate (Stop) — opt-in:** builds/tests before finishing; off by
  default. Runs `npm run build`; override via `BUILD_CMD`/`TEST_CMD` in
  `.claude/.env`.

---

## Project-Specific Notes

- **Build/test:** `npm run build`, `npm test` (vitest), `npm run e2e`
  (Playwright), plus the `check:*` family — local harnesses that drive the real
  CLI or the real compiled binaries. Some are CI jobs, some are deliberately
  local-only (#182); `src/main/check-scripts.test.ts` enforces that every one is
  accounted for either way.
- **Stack** (DESIGN.md §6): Electron + TypeScript + React + xterm.js + node-pty
  + Monaco + Dockview; vitest for unit tests.
- **The spike was findings-driven** and is complete — `spike/` is kept as the
  record, not as live code. New probes still land under `spike/probes/<issue#>/`
  with their findings note in `spike/findings/`, which is how E11's bus work
  measured the CLI contracts instead of guessing them.
- **Dogfooding is a goal:** switchboard.ai will eventually host the Claude Code
  sessions that build switchboard.ai. Design decisions that help that day
  (clean logging, stable hooks usage) are worth small extra effort.
