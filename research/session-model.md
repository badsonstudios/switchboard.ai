# How multi-agent coding apps organise sessions, and the move to a "manager agent"

Research date: 2026-12-24. Products change monthly; every claim carries its source and, where known, its date.
"UNVERIFIED" means I could not confirm it from a primary source in this pass (secondary coverage only, or my own prior knowledge).

---

## 1. Comparison table

Columns: (1) nouns / hierarchy the user sees · (2) manager agent above workers, and how the human talks to it · (3) how "needs you" is surfaced · (4) worktrees / branches: hidden or shown.

| Product | (1) Nouns / hierarchy | (2) Manager agent? | (3) Attention | (4) Worktrees / branches |
|---|---|---|---|---|
| **Claude Code: Projects** (claude.ai/code + desktop Code tab; public beta, launched 2026-09-17) | **Project** = *one ongoing conversation* + the **threads** it starts. Also Context tab (files), Scheduled tasks, project memory, project instructions. Classic projects (no threads) still exist. | **Yes, this is the product.** "Claude acts as the Project coordinator ... decides what becomes a thread, and keeps track of every thread it started. It sees what threads report back, not every step they take." Human pastes work into the one conversation; coordinator routes to a new or existing thread, or answers in place. Human can open any thread and steer it directly. Coordinators in different projects can message each other (permission card first). No level above projects. | **Overview pane** groups threads: Ready for review / Waiting on you / Working / Landing / Idle / Resolved. Dot on the side-panel button when a thread waits. Desktop OS notification when the coordinator posts, a thread errors, or needs input. **Approvals live in the thread**: telling the coordinator "proceed" does not unblock it. | Mostly hidden: each cloud thread gets its own branch and opens a PR, then auto-fixes CI and review comments; worktree is an option only for threads run on your machine via Remote Control. Resolved automatically after merge or 1 week idle. |
| **Claude Code: agent view** (`claude agents`, research preview, May 2026) | Flat list of **background sessions** across all projects; toggle grouping by **state** (default) or by **directory**. Pinned, rename, reorder. | No manager; the human dispatches (`claude --bg`, `/bg`). Sessions report "only to you". | Rows grouped Pinned / Ready for review (open PR needing review or failing checks) / **Needs input** (yellow, top) / Working / Completed. Peek panel answers a question without attaching. Terminal tab title "2 awaiting input"; footer "<- 2 agents"; notification + `Notification` hook `agent_needs_input`. | Automatic and mostly invisible: a session "moves into an isolated git worktree under .claude/worktrees/" **only when it first edits files**; deleted with the session; refuses if unpushed commits. PR status label on the row. |
| **Claude Code: agent teams** (experimental, off by default) | **Lead** + **teammates** + shared **task list** + **mailbox**, scoped to one session. | Yes, the lead ("tell the lead what you want in natural language"). Human can also select any teammate and message it. Limits: one team per session, **no nested teams**, lead is fixed, teammates don't inherit the lead's history. | Agent panel below the prompt; idle rows hide after 30 s; >3 idle collapse into "N idle agents". Teammate permission prompts bubble up to the lead. | No worktree isolation for teammates: "partition the work so each teammate owns a different set of files". |
| **Claude Code desktop / web (plain sessions)** | **Sessions** in a sidebar with Group and sort; split view; archived. | None (Projects is the manager layer). | OS notification when a session finishes and you are not viewing it; prompts inline. | Worktree is **off by default**, opt-in per session; PR + CI status in the Changes card; "Merge when ready", auto-archive after PR merge. |
| **Conductor** (conductor.build, Mac; Conductor Cloud added 2026) | **Repository -> Workspace -> Chats**. Workspace = "isolated copy of your project ... for one task or pull request". Workspaces named after **cities**; sidebar shows PR title, else branch. | **None documented**; human creates each workspace. Docs: use one workspace per independent task, multiple chats in one workspace when agents share a branch. | Checks tab (git status, CI, deployments, comments, todos). Specific "needs input" status not documented (UNVERIFIED). | **Shown as the unit of work**: each workspace = branch + worktree; created from branch, PR, GitHub or Linear issue; flow ends "merge when ready, and archive the workspace". |
| **OpenAI Codex app** (macOS Feb 2026, Windows later) + Codex cloud | **Projects** (one per codebase) -> **threads**; sidebar sections Pinned / Projects / Recents; Automations; Goals. Cloud tasks in ChatGPT web (UNVERIFIED detail). | **Subagents**: Codex "starts subagents, sends follow-up instructions, waits for results, and closes threads", returns one answer; `max_threads` 6, `max_depth` 1; app shows each subagent thread. Delegation can be disabled / explicit-only / proactive. **No standing manager** over a project. **Goals** keep a thread pursuing an outcome; thread automations "wake up" a thread. | Notifications workflow exists; exact needs-you surfacing not confirmed (UNVERIFIED). | Shown as a mode: thread runs **Local** or **Worktree** ("Handoff" moves it between); worktrees in `$CODEX_HOME/worktrees`, several threads can share one; automations get background worktrees. |
| **Cursor 3 Agents Window -> now "Grok Build"** (Cursor 3.0 2026-04-02; SpaceX/xAI bought Cursor, rebranded to Grok Build ~2026-12-01; cursor.com help now redirects to docs.grok.com) | Agents in one sidebar, **grouped by repository** (git remote URL), pinned chats; environments: local, worktree, cloud, remote SSH. | Main agent spawns **subagents**; `/multitask`, "Build in Parallel"; `Await` tool. Research work (blog "self-driving codebases") used **recursive planners -> workers** (judge later dropped; flat peer coordination "churned"). Not a user-facing manager. | Not documented in what I read (UNVERIFIED). Forum users ask for multi-select batch actions. | Worktree is an environment choice; auto-cleanup (6 h interval, max 25 worktrees, 3.5+). Forum complaint: worktrees and clones of the same repo collapse under one repo section. |
| **Google Antigravity** (preview Nov 2025; **2.0 at I/O 2026-05-19**) | 1.0: **Agent Manager** surface with **Inbox**, **Workspaces**, **Playground**. 2.0 App: **Projects** (one or more folders, own permissions) -> **conversations**; standalone conversations; sidebar groups by project, status or recency. **Artifacts** (task lists, plans, walkthroughs, screenshots, recordings) are the review surface. | Main agent spawns **subagents** (built-in, clones, or ad-hoc), parallel with workspace isolation or as background tasks; "Dynamic Workflows" (Python-scripted subagents); "Orchestrator" = planner+executor model pairing (paid plans). No standing project manager. | 1.0 Inbox collected approvals, plans ready for review, completed work (secondary sources). 2.0 inbox status UNVERIFIED. Comments directly on artifacts while the agent keeps working. | 2.0: "native Git worktree support"; "New Worktree" provisions in background; subagent worktrees created and cleaned up automatically; sidebar can **show worktree names**. |
| **GitHub Copilot coding agent / Agent HQ / mission control** (Oct 2025 onward) | **Tasks** assigned to agents across **repos** -> **sessions** (live logs) -> **pull requests**. Custom agents (`.github/agents/`). Repo **Agents tab** (2026-01-26). Third-party agents (Claude, Codex...) under one roof. | **No orchestrator agent.** GitHub's own guidance casts the human as conductor; mission control "centralizes assignment, oversight, and review". Same task can go to several agents to compare. | Mission control list of sessions; steer mid-run (pause, refine, restart). No specific needs-you badge described in the Dec 2025 guide. Copilot CLI has a Tasks panel for background agents (Aug 2026). | Hidden behind the PR: the agent works on its own branch in Actions and opens a PR; you review the PR. |
| **Devin** (Cognition) | **Sessions** (cloud VMs), playbooks, knowledge, tags; parent/child sessions (`child_session_ids`). | **Yes: "Devin can now manage Devins"** (2026-03-19). Coordinator session scopes work, spawns managed Devins (each own VM), messages them, monitors ACU, sleeps/terminates them, compiles results; reads full child trajectories. Human talks to the coordinator; can message any child via its session link. Child auto-approve is a setting. | Coordinator is woken when a child finishes or needs input; how the *human* is alerted is not described. | Hidden: each child is its own VM; output is PRs. |
| **Factory Missions** (2026-02-26) | **Mission -> milestones -> features**; roles: **orchestrator, workers, validators**, research agents. **Mission Control** view: feature list, progress log, validation output. | **Yes.** Planning is a conversation with Droid, human approves plan, then is "project manager in Mission Control"; can talk to the orchestrator and open any agent. Explicitly: "Serial execution with targeted parallelization has worked better than broad parallelism." Median mission ~2 h; longest 16 days. | Human "unblocks stuck workers"; no specific mechanism described. | Hidden: workers coordinate "through git"; local or cloud containers. |
| **Sculptor** (Imbue, research preview 2025) | **Agents**, each in its own **Docker container** with own branch. **Pairing Mode** syncs one agent's container into your local IDE. | None. | UNVERIFIED. | Container replaces worktree; branch per agent; pairing makes one "current". 2026 status unclear (Imbue also ships "mngr" runner, UNVERIFIED). |
| **Crystal -> Nimbalyst** (Stravu; Crystal deprecated ~Feb 2026) | **Workspace -> sessions**, grouped into **workstreams**; **kanban cards** (backlog, planning, implementing, validating, complete); files-edited sidebar per card. | None: "Start Claude Code and Codex sessions for each task". | Live transcripts; iOS app to answer agent questions. No explicit needs-you state found. | **Opt-in** worktree per session "with one click". |
| **Vibe Kanban** (Bloop; **sunsetting**, per README) | **Kanban issues -> workspaces** (branch + terminal + dev server); earlier versions had **attempts** per task. Columns To do / In progress / In review / Done. | None. | "In review" column = agent finished, awaiting you. | Worktree per workspace, auto-cleaned; mostly hidden behind the card. |
| **Claude Squad** (smtg-ai, TUI) | Flat list of **instances** (tmux session + worktree each). | None. | Status per instance in the list (UNVERIFIED detail). | Worktree + branch per instance, auto created/cleaned; push/commit from the TUI. |
| **Orca** (stablyai, MIT) | **Repos -> worktrees ("workspaces")** containing tabs/split panes (agents, terminals, browsers, diffs). Bots triggered from Slack/Linear/GitHub/schedules. | Partly: "one agent can take a large task, split it up, and start worker agents in their own workspaces" via the **Orca CLI**. Not a persistent manager role. | "Needs you" section; mobile push when an agent needs you. | Worktree is the visible unit. (The project already has a dated Orca review: `docs/competitive-review-orca-2026-11-02.md`.) |
| **Warp** (2.0, 2025-06-24) | **Agents** (= "an intelligent task"), threads, tasks; **Agent Management Panel** (local + cloud runs; filters by source/status/creator). | None for local; cloud child runs shown as own rows. | In-app + system notifications when an agent completes or needs help (permission, diff approval); toasts when tasks blocked. **Third-party CLI agents (Claude Code, Codex) do not appear in the panel**, only vertical-tab status. | Not a focus. |
| **Amp** (ampcode) | **Threads** (fork, handoff, reference; **Thread Map**, Dec 2025), **projects**, **workspaces** (team), **orbs** (remote machines), **Spaces** (2026-11-06), **Puck** (2026-07-20). | **Two manager layers.** **Puck** = personal assistant above everything: "starts agents, monitors them, sends them messages, creates projects", splits a request across parallel agents; reachable on web, TUI, mobile, voice, car mode, Slack, and via MCP from Claude/ChatGPT. **Space** = "a conversation with a single agent whose job is to spawn and coordinate agents for you. You no longer have to create and organize threads yourself"; teammates share a space and tag @amp. | Spaces: each delegated task shows status and whether it needs human input (secondary source). Puck conversations have unread marks; inactive after 72 h. | Hidden: work runs in orbs/runners; threads, not branches, are the visible unit. |
| **Jules** (Google) | **Tasks** per repo in cloud VMs; Suggested tasks; scheduled tasks; Jules Tools CLI. | No manager; a **critic** reviews each patch before you see it; "Planning Critic" for auto-approved plans (Jan 2026). | Task list status; plan approval step (UNVERIFIED detail for 2026 UI). | Hidden: branch + PR. Concurrency 3 (free) to 60 (Ultra) per secondary sources. |
| **Gas Town** (Steve Yegge, OSS, 2026-01-01) | Town -> **rigs** (projects) -> **convoys** of **beads** (tasks); roles **Mayor, Polecats, Witness, Refinery, Deacon, Dogs, Crew**. | **Yes, the archetype of a "CEO agent"**: the Mayor is the one agent you talk to; it sits above all rigs and dispatches across projects; it doesn't write code. | Witness/Deacon nudge stuck workers; human mostly talks to the Mayor. | Polecats work in isolated worktrees; Refinery owns the merge queue. Successor "Gas City" (UNVERIFIED). |

---

## 2. Patterns that recur

1. **Three tiers have become standard: container -> unit of work -> output.** Nearly everyone has a top container (project / repository / workspace / space), a unit of work (thread / workspace / task / session / card), and an output (PR / artifact / diff). Products that add a fourth or fifth tier usually make it a *view* (grouping, filter, pin), not a noun the user has to manage.
2. **The worktree is disappearing as a user-facing noun.** Newer products create it lazily and delete it with the work: Claude agent view isolates "before editing files"; Antigravity 2.0 provisions in the background and cleans up subagent worktrees; Cursor auto-prunes. Cloud-first products (Projects, Copilot, Devin, Jules, Amp) show only **branch + PR**. The exceptions that keep the worktree as the main noun (Conductor, Orca, Claude Squad) are the "power tool for the human driving each agent" style.
3. **The PR is the hand-off object.** "Ready for review", "Landing", "Merge when ready", auto-fix CI, auto-archive on merge appear in Claude Projects, agent view, Claude desktop, Conductor, Copilot. The lifecycle a user cares about is *working -> needs me -> ready for review -> landing -> done*, not *repo/worktree/session*.
4. **State-grouped lists beat hierarchy-grouped lists for attention.** Claude agent view defaults to grouping by state with "Needs input" at the top and offers directory grouping as a toggle; Claude Projects' Overview groups threads by state; Antigravity 2.0 lets you group by project, status or recency. The hierarchy is still there, but it is a secondary pivot.
5. **Approvals stay with the worker.** Claude Projects is explicit: a thread's permission prompt lives in the thread and the coordinator cannot answer it. Claude agent teams route teammate prompts up to the lead's screen but still need the human. Auto mode / auto-approve is what makes the manager pattern bearable.
6. **Persistent manager, disposable workers, state outside the agents.** Claude Projects (project memory + instructions every thread starts with), Factory (fresh worker per feature, validators per milestone), Devin (coordinator reads child trajectories), Gas Town (persistent Mayor identity, ephemeral polecats, beads on disk). Context is carried by *written* project memory, not by the manager's transcript.
7. **One level of delegation is the norm; depth is capped.** Codex `max_depth` 1; Claude agent teams "no nested teams"; Claude Projects coordinator -> threads only, with *sideways* messages between projects instead of a level above. Factory lists "how deep recursive management should go" as an open question.
8. **Parallelism is being walked back toward "targeted".** Factory ("serial execution with targeted parallelization"), Cognition ("writes stay single-threaded"), Claude agent teams docs ("start with 3-5 teammates"; avoid same-file edits), GitHub guidance (parallel only for independent work).

---

## 3. The hands-off / manager-agent pattern: who does it and how

| Who | Manager scope | How the human interacts | What the human still does directly |
|---|---|---|---|
| **Claude Code Projects** (Sept 2026) | **Per project** (one stream of work; can span repos) | One long conversation; paste bugs/tasks; tune by talking ("run at most two threads", "propose threads and wait"); preferences saved to project memory; "Suggested threads" when it proposes instead of starting | Open a thread to steer it; answer its approval prompts; review/merge PRs; Overview pane |
| **Amp Spaces** (Nov 2026) | Per space (title + project), shared with teammates | Chat with one agent that creates and organises threads; teammates comment, tag @amp | Dive into any thread |
| **Amp Puck** (Jul 2026) | **Above all projects** for one person: the closest shipped thing to a "CTO agent" | Separate conversations; voice/car/Slack/MCP; creates projects, starts/steers agents, archives threads, runs saved prompts like `ship` | Threads themselves; anything needing skill scripts/plugins |
| **Devin managed Devins** (Mar 2026) | Per large task (coordinator session) | Give the coordinator the big task | Message any child; review PRs |
| **Factory Missions** (Feb 2026) | Per mission (goal -> milestones) | Plan as a conversation, approve, then watch Mission Control; talk to orchestrator or any agent | Unblock stuck workers, re-prioritise |
| **Claude agent teams** (experimental) | Per session | Tell the lead in natural language | Select and message any teammate; approve prompts |
| **Gas Town Mayor** (Jan 2026, OSS) | **Above all rigs** (cross-project) | Talk to the Mayor | Taste, priorities, design |
| **Orca CLI orchestration** | Per task | One agent splits and launches workers in their own worktrees | Everything else |
| Codex / Antigravity / Cursor subagents | Inside one conversation | The main agent delegates; you see subagent threads | You remain the manager *across* conversations |
| Conductor, Copilot mission control, Warp, Nimbalyst, Vibe Kanban, Claude Squad, Jules | **None**: human is the manager | Dashboard + notifications | Everything |

Observations:

- **The per-project manager is now a shipped, first-party pattern** (Claude Projects, Amp Spaces), not just a hobbyist one. Both make the manager the *front door* of a project, with workers visible underneath.
- **A cross-project "CTO" is rarer.** Shipped examples: Amp's Puck (personal assistant over all projects and threads) and Gas Town's Mayor. Claude Projects deliberately does *not* add a level above; it lets project coordinators **message each other** with a permission card the first time. That is a peer model, not a hierarchy.
- **Every manager design keeps an escape hatch to the worker.** No product forces all interaction through the manager: Claude Projects, Devin, Factory, agent teams and Amp all let the human open and message a worker directly, and Claude Projects warns that a follow-up in the project conversation reaches a thread "only when Claude matches the follow-up to that thread".
- **The manager is told how hands-off to be, in words.** Claude Projects: "Start these now without asking me to confirm", "Only post when something finishes or is blocked"; these are memory, "not enforced settings, so a thread limit you give this way isn't a hard cap".
- **Managers lean on cloud execution.** Claude Projects' threads are cloud sessions by default (local only via Remote Control, which drops repo hooks/permission rules in cloud and does not load project memory locally); Devin, Factory, Amp orbs, Jules are cloud. A local-first desktop host is less common in the manager tier.

---

## 4. Pitfalls reported by users and vendors

**Too many concepts.**
- Gas Town: "The number of overlapping and ad hoc concepts in this design is overwhelming" (HN commenter quoted by Maggie Appleton); onboarding is "baptism by fire". Appleton's lessons: one point of contact, small number of deliberate primitives, persistent identities with disposable sessions.
- Cursor forum: worktrees and clones of the same repo collapse under one repo section; users switch layouts to find them; ask for multi-select batch actions.

**Losing track / attention is the bottleneck.**
- HN "Embracing the parallel coding agent lifestyle" (2025-10-09): "round-robin on iterating each agent forward" leads to burnout; "just one boulder, not 10 juggling balls"; "wish there were a way to search across all open tabs"; "merge hell".
- Other HN threads: review is "hands down the biggest bottleneck"; practical limit cited at about two concurrent workstreams before context-switching cost dominates.
- Anthropic "building effective human-agent teams" (2026-06-24): treat human attention as scarce; agents should **batch questions**, restate context, limit how many items each person sees, cap daily agent output.

**Context loss up and down the hierarchy.**
- Cognition (2025-06-12, and 2026-04-22 follow-up): children don't inherit the manager's state; managers are "overly prescriptive"; agents assume shared state that doesn't exist; children don't report back by default. Parallel writers make conflicting implicit decisions; keep writes single-threaded.
- Claude Projects design accepts the loss: the coordinator "sees what threads report back, not every step", works from "recent messages, recent threads, and project memory rather than its full history". The fix is written memory.
- Claude agent teams: teammates don't get the lead's conversation history; task status "can lag"; the lead sometimes does the work itself instead of waiting, or declares the team finished early.

**Control and trust.**
- HN: dislike of "a coding agent calls another agent automatically", "hard to control". Claude agent teams can form "even when you didn't ask for one".
- Approval prompts become a choke point: Claude agent teams' "Too many permission prompts" troubleshooting entry; Claude Projects threads keep waiting even if you tell the coordinator to proceed.

**Cost.**
- Usage multiplies linearly with agents (Claude docs, Conductor reviews); Claude Projects warns it "uses your plan faster"; Gas Town reportedly thousands of dollars a month; a cited study of multi-agent teams costing up to 5.1x with little quality gain (secondary, UNVERIFIED).

**Parallelism doesn't pay as much as hoped.**
- Factory: broad parallelism causes "conflicts, duplicated work, and drift"; serial with targeted parallelism works better.
- Cursor research: flat peer coordination produced "long stretches of churn"; an integrator role created more bottlenecks than it solved.
- GitHub: individual runs don't get faster; gain is unblocking more work; partition files to avoid conflicts.

---

## 5. Implications for a desktop host of many CLI sessions (for the design decision)

- The market is converging on **Project (manager conversation) -> threads/workers -> PR**, with worktrees as plumbing and **state-grouped attention** as the primary view. That supports collapsing project groups / worktrees / session groups into views rather than nouns.
- A **per-project manager** is well precedented (Claude Projects, Amp Spaces, Factory, Devin). Copying Claude Projects' details is cheap and proven: one conversation per project, threads it starts listed under it, Overview grouped by state, approvals stay in the thread, preferences go to project memory.
- A **top-level "CTO"** has only two real precedents (Amp Puck, Gas Town Mayor), and Anthropic chose sideways project-to-project messages instead. If added, keep it thin: a router and status reporter over project managers, not a second planning layer, because every source reports context loss per level and caps depth at one.
- Keep a direct path from the human to any worker; no shipped product removes it.

---

## 6. Sources

Claude Code / Anthropic
- https://code.claude.com/docs/en/agents (Run agents in parallel: subagents, agent view, agent teams, workflows, projects)
- https://code.claude.com/docs/en/claude-projects.md (Projects: coordinator, threads, Overview pane)
- https://code.claude.com/docs/en/agent-view.md
- https://code.claude.com/docs/en/agent-teams.md
- https://code.claude.com/docs/en/desktop.md
- https://claude.com/resources/articles/agent-view-in-claude-code
- https://claude.com/blog/projects-redesigned
- https://claude.com/blog/building-effective-human-agent-teams (2026-06-24)
- https://venturebeat.com/2026/09/17/anthropic-launches-claude-code-projects-an-always-on-conversation-that-remembers-and-delegates-your-long-running-dev-work/
- https://unite.ai/anthropic-redesigns-claude-code-projects-to-coordinate-agent-threads
- https://www.developersdigest.tech/blog/claude-code-projects-coordinator-threads-pro-max-2026

Conductor
- https://www.conductor.build/docs
- https://www.conductor.build/llms-full.txt
- https://www.conductor.build/docs/core/parallel-agents
- https://thenewstack.io/a-hands-on-review-of-conductor-an-ai-parallel-runner-app/

OpenAI Codex
- https://openai.com/index/introducing-the-codex-app/
- https://developers.openai.com/codex/app/worktrees
- https://developers.openai.com/codex/subagents
- https://developers.openai.com/codex/multi-agent
- https://learn.chatgpt.com/docs/features
- https://developers.openai.com/cookbook/examples/codex/using_goals_in_codex
- https://learn.chatgpt.com/docs/changelog
- https://thenewstack.io/openais-codex-desktop-app-is-all-about-managing-agents/

Cursor / Grok Build
- https://cursor.com/changelog/3-0
- https://cursor.com/docs/configuration/worktrees
- https://forum.cursor.com/t/worktrees-in-agents-window/158956
- https://forum.cursor.com/t/please-add-multi-select-in-the-agents-window-for-batch-actions/167355
- https://docs.grok.com/build/agents-window/help/ai-features/multi-agent
- https://cursor.com/blog/self-driving-codebases
- https://cursor.com/blog/scaling-agents
- https://thenewstack.io/spacex-cursor-grok-build/
- https://the-decoder.com/spacexsi-absorbs-cursor-into-grok-build-retiring-the-brand-it-bought-for-60-billion-in-august/

Google Antigravity / Jules
- https://developers.googleblog.com/en/build-with-google-antigravity-our-new-agentic-development-platform/
- https://codelabs.developers.google.com/getting-started-google-antigravity
- https://antigravity.google/blog/google-io-2026-feature-deep-dive
- https://antigravity.google/docs/changelog?tab=app
- https://arjankc.com.np/blog/google-antigravity-agent-manager-explained (secondary)
- https://discuss.ai.google.dev/t/unable-to-see-latest-conversations-in-agent-manager/123159
- https://jules.google/docs/changelog
- https://developers.googleblog.com/en/meet-jules-sharpest-critic-and-most-valuable-ally/
- https://releasebot.io/updates/google/jules

GitHub
- https://github.blog/news-insights/product-news/welcome-home-agents/
- https://blog.github.com/ai-and-ml/github-copilot/how-to-orchestrate-agents-using-mission-control/ (2025-12-01)
- https://github.blog/changelog/2025-10-28-a-mission-control-to-assign-steer-and-track-copilot-coding-agent-tasks/
- https://github.blog/changelog/2026-01-26-introducing-the-agents-tab-in-your-repository
- https://github.blog/changelog/2026-08-28-github-copilot-weekly-releases-august-24

Devin / Cognition
- https://cognition.com/blog/devin-can-now-manage-devins (2026-03-19)
- https://docs.devin.ai/work-with-devin/advanced-capabilities
- https://cognition.com/blog/dont-build-multi-agents (2025-06-12)
- https://cognition.com/blog/multi-agents-working (2026-04-22)

Factory
- https://factory.com/news/missions (2026-02-26)
- https://docs.factory.ai/missions/overview

Sculptor, Crystal/Nimbalyst, Vibe Kanban, Claude Squad, Orca, Warp
- https://imbue.com/sculptor/
- https://docs.imbue.com/features/containers
- https://nimbalyst.com/crystal
- https://nimbalyst.com/features/agent-orchestration/
- https://nimbalyst.com/kanban-for-claude-code/
- https://github.com/stravu/crystal
- https://github.com/BloopAI/vibe-kanban
- https://raw.githubusercontent.com/smtg-ai/claude-squad/main/README.md
- https://deepwiki.com/smtg-ai/claude-squad/3.3-session-architecture
- https://raw.githubusercontent.com/stablyai/orca/main/README.md
- https://www.warp.dev/blog/reimagining-coding-agentic-development-environment (2025-06-24)
- https://docs.warp.dev/agents/capabilities/agent-notifications/
- https://docs.warp.dev/guides/agent-workflows/running-multiple-agents-at-once-with-warp/

Amp
- https://ampcode.com/chronicle
- https://ampcode.com/docs/puck
- https://ampcode.com/news/meet-puck
- https://www.havoptic.com/r/amp-spaces/index.md (release-note mirror, 2026-11-06)
- https://ampcode.com/news/from-agent-to-agent
- https://tessl.io/blog/amp-launches-thread-map-to-help-navigate-ai-coding-agent-work/

Essays, threads, criticism
- https://maggieappleton.com/gastown
- https://heise.de/-11178824 (Gas Town)
- https://every.to/context-window/inside-the-100-agent-software-factory
- https://addyosmani.com/blog/future-agentic-coding/ (Conductors to Orchestrators)
- https://news.ycombinator.com/item?id=45489884 (Embracing the parallel coding agent lifestyle)
- https://news.ycombinator.com/item?id=47619981
- https://news.ycombinator.com/item?id=47218318
- https://news.ycombinator.com/item?id=45110075
- https://mvrckhckr.com/articles/multitasking-with-ai-agents-doesnt-only-interrupt-your-thinking-it-also-caps-how-deep-you-can-go
- https://toolnavs.com/article/3212 (Spaces commentary, 5.1x cost claim; secondary)
