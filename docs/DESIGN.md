# switchboard.ai — Design Document

**An IDE for AI sessions.** One window, many agents, all aware of each other.

- Status: Draft v0.2 (2026-07-18) — iterating. v0.2 folds in three verified
  deep-research passes (2026-07-18): feature mining (IDE/WM patterns), hostile
  critique (risk register), and AI-tools follow-up. New: §5.28 checkpoints,
  §5.29 security; amendments marked "research v2".
- Owner: user
- This doc is the working design record. Edit freely; keep decisions and their reasoning.
- **Governance: every feature here must pass the litmus test in [PHILOSOPHY.md](PHILOSOPHY.md).**

---

## 1. Vision

Developers running AI coding agents today end up with four or five VS Code windows open,
one per project, each hosting its own Claude Code session. There is no single surface to
see every session, no way for sessions to share information, and no IDE-grade view of
what each agent is actually changing.

switchboard.ai is a cross-platform desktop app that hosts many concurrent AI agent sessions
in one window. Each session runs in its own project folder with its own terminal, file
tree, and git/diff view. Sessions are first-class objects that can see each other,
reference each other's output, and pass information between themselves — via user
drag-and-drop or agent-initiated calls. Like a telephone switchboard: many live lines,
and a user who can connect any of them.

## 2. Goals

1. **One window, many sessions.** Kill the five-VS-Code-windows problem.
2. **Per-session working folders.** Any folder, any repo, or a git worktree of a shared repo.
3. **Subscription-first, API optional.** By default all Claude usage flows through the
   locally installed `claude` CLI and the user's Claude Max subscription — no API keys
   required, no surprise per-token billing, ever. Per-session opt-in: auth mode
   `subscription | api-key` (env injection into the spawned CLI — the CLIs themselves
   support key auth, so no separate agent implementation). API sessions display real
   dollar cost on their usage chips.
4. **Cross-platform.** Windows, macOS, Linux from one codebase.
5. **IDE-grade context panes.** File tree with VCS status decorations, diff viewer,
   git operations (stage/commit/branch/worktree/merge) per session.
6. **Inter-session communication.** Drag-and-drop between sessions, @-references in
   prompts, and an agent-accessible session bus.
7. **Agent watcher windows.** When a session spawns a subagent, optionally surface it as
   its own live mini-view; auto-close or pin on completion.
8. **Multi-provider capable.** Claude Code is the first-class citizen; other CLI agents
   (Codex CLI, Gemini CLI, Aider, opencode) work through the same adapter interface.

## 3. Non-Goals (v1)

- Not a *code-intelligence* IDE. **Amended 2026-12-21 (owner, E43, §5.37):** files
  can now be edited and saved in the app ("It's more than just a viewer at this
  point"), in Monaco, beside the sessions working on them. Still out: language
  servers (IntelliSense, go-to-definition), a debugger, an extension marketplace.
  Users keep their real editor for heavy work; "Open in your editor" stays one click
  away. *Was:* "Not a text editor / full IDE. Monaco is embedded for viewing and
  diffs."
- No cloud service, no accounts, no telemetry. Local-first desktop app.
- No reimplementation of Claude Code's *interaction* surface. Permission prompts,
  slash commands, plan mode etc. happen in the real CLI in a real terminal. We DO
  build a rich read-only renderer of session output (the Feed, §5.10) — display is
  ours, interaction is the CLI's. That line is the guardrail.
- No mobile.

## 4. Core Concepts

| Concept | Definition |
|---|---|
| **Session** | One running agent process + its working folder + terminal + context panes + metadata (name, color, provider, status). |
| **Workspace** | The saved set of sessions (folders, providers, layout) that reloads on app start. |
| **Session Bus** | In-app message bus + local MCP server exposing sessions to each other. |
| **Watcher** | A read-only live view of a subagent spawned inside a session. |
| **Provider Adapter** | Pluggable integration for a given agent CLI (Claude Code, Codex, Gemini, Aider…). |

## 5. Architecture

```
┌────────────────────────────────────────────────────────────────┐
│ Renderer (UI)                                                  │
│  Session grid/tabs · xterm.js terminals · Monaco file/diff     │
│  Session sidebar w/ status badges · drag-and-drop layer        │
├────────────────────────────────────────────────────────────────┤
│ Main process (orchestrator)                                    │
│  SessionManager      – spawn/kill/restart agent processes      │
│  PtyService          – node-pty (ConPTY on Win, forkpty *nix)  │
│  StreamService       – stream-json over pipes (E18; §6 amend.) │
│  ProviderAdapters    – claude | codex | gemini | aider | …     │
│  TranscriptWatcher   – tails ~/.claude/projects/*.jsonl        │
│  HookListener        – local HTTP endpoint hit by CC hooks     │
│  SessionBus          – pub/sub + local MCP server (per session)│
│  GitService          – status/diff/stage/commit/worktree/merge │
│  WorkspaceStore      – saved layouts, session configs          │
└────────────────────────────────────────────────────────────────┘
```

> **"Orchestrator" in this document means the main process** (note added
> 2026-12-23): here, in §5.27 (the remote companion) and in §7 (the subwindow
> model). It is the part of the app that owns the sessions, never a session
> itself. A session that runs a job by handing its items to worker sessions is a
> **PM session** (§5.38, §5.39, and `GLOSSARY.md`, which is the authority on the
> words a user sees). No text a user reads says "orchestrator" any more: only a PM
> starts worker sessions (issue 2258).

### 5.1 Session lifecycle

1. User adds a session: picks a folder (or "new worktree from repo X"), a provider,
   a display name/color.
2. SessionManager spawns the provider CLI with `cwd` = that folder, in the
   transport its adapter declares — a PTY, or duplex stream-json over pipes
   (§6 amendment 2026-08-01). Environment is augmented (see 5.4) so the agent
   can reach the Session Bus.
3. TranscriptWatcher + HookListener feed structured events (status, tool use, cost,
   files touched) to the sidebar without touching the interactive stream.
4. On exit/crash: status badge updates; user can restart with `--resume <session-id>`
   (Claude) to continue the same conversation.

### 5.2 Claude Code integration (first-class adapter)

All integration is via the locally installed CLI — which authenticates through the
user's `claude login` (Max subscription).

> **⛳ THE TRANSPORT QUESTION IS CLOSED (#952, 2026-09-26).** This section used to
> open with two **alternative transports**, chosen per session. There is one. The
> PTY is a recorded decision below, not an option, and the per-session choice, the
> `SWITCHBOARD_TRANSPORT` override and the `transport` menu are all gone. Epic
> **E18 is complete.**

- **Duplex stream-json** — the only transport, and the default since 2026-08-09
  (epic E18): the CLI over `child_process` pipes with `--output-format stream-json
  --verbose --input-format stream-json`, plus a bidirectional control channel.
  What it buys that the PTY could not: **`can_use_tool` permission requests**
  carrying `decision_reason`, `decision_reason_type` and `permission_suggestions`
  — including the `.claude/` writes the hook path could not answer at all (see the
  hooks caveat below) — token-by-token `stream_event` deltas, and a live
  `system:init.slash_commands` list instead of a hand-curated one. All three are
  MEASURED (S-10). The protocol also carries `interrupt`, `set_permission_mode`,
  `set_model` and `rewind` as control requests; `interrupt` and `set_model` ship,
  while `rewind` remains **present, not verified** (S-10 §3 — it exists as a
  request while its picker does not). E18-12 measures the rest; until it does, do
  not plan against them. The JSONL transcript is still written, so the channel
  below keeps working unchanged.

- ~~**Interactive PTY**~~ — **REMOVED 2026-09-26 (#952, E18-16).** It spawned
  `claude` in the session folder under node-pty and rendered the TUI in xterm.js:
  full fidelity of permission prompts, slash commands, plan mode and ANSI
  rendering. **What went with it, stated plainly rather than quietly dropped:**
  Ctrl-R history, vim mode, and the `/resume`, `/rewind` and `--from-pr` pickers.
  Each was to be rebuilt properly or dropped and said so; all four are dropped and
  said so here and in `docs/manual/12-direct-mode.md`. Also gone: `node-pty` and
  the three `@xterm/*` packages, which means **this app now ships no native module
  at all** — no ABI rebuild, no per-platform binary, no `asarUnpack`.

> **Amendment 2026-08-02 — the PTY is a transitional transport, not a permanent
> one. EXECUTED 2026-09-26.** The owner decided that Terminal mode would be
> removed once Direct mode was tested and working in real use: *"we're going to be
> dropping Terminal Mode anyway once we get Direct Mode completely tested here and
> working."* The per-session choice was therefore a **migration mechanism**, not
> the end state. **The condition was met and reported on 2026-09-25** — *"Yeah,
> I've been using direct mode all along. I'm not missing the terminal at all."* —
> and #952 deleted the stack. Execution and the full list of what was lost:
> `docs/plans/05-transport-migration.md`, E18-16. **This did not relax P7:** each
> terminal-only affordance was rebuilt properly or dropped and said so.
> Screen-scraping stays rejected precedent (§5).
>
> ⚠️ **Worth recording how long the gate sat.** The condition was written
> 2026-08-02, Direct became the default 2026-08-09 (#381), the UI half went
> 2026-09-19 (#873) — and **nobody put the question to the owner until
> 2026-09-25**, seven weeks in which the answer was probably already yes. The gate
> lived in a paragraph in a plan file and not in a ticket, which is the same
> failure the 2026-09-25 feature audit found six times over in §8. **Never park
> work on a condition without also parking a ticket on it.**
>
> **Amendment 2026-08-09 (#381) — Direct is the default; the PTY is opt-in.**
> Dan: *"all sessions default to direct mode. not terminal."* This inverts what
> E18-08b shipped — Direct opt-in, the PTY by default — and is
> the next step of the same migration, not a new decision: the removal condition
> is "Direct mode tested and working in real use", and a mode nobody is put in
> does not get tested in real use. A card that has explicitly chosen keeps its
> choice either way; a card that never chose follows the default, so untouched
> cards move to Direct. The PTY still works, is still one menu click away, and
> is still the fallback until the condition is met. *(Superseded by #952: there
> is no menu and no fallback. Kept because it records WHY Direct became the
> default — a mode nobody is put in does not get tested in real use, and that is
> the argument that produced the evidence the removal rests on.)*
>
> ⚠ **Known consequence, measured 2026-08-02 (#156):** the transcript channel
> below is **strictly poorer than the stream** for local slash commands —
> `/usage` and friends write `system:local_command` and no `assistant` entry.
> The terminal was silently covering that gap. Anything treating the transcript
> as a faithful record of what the user SAW is relying on something that was
> never quite true. Findings: `spike/findings/s-11-local-slash-commands.md`.
- **Structured JSONL transcripts**: Claude Code writes per-session transcripts under
  `~/.claude/projects/<folder-slug>/`. Tail these for: current status, token/cost
  tallies, tool calls, files modified, subagent (sidechain) activity. Read-only; zero
  interference. (Prior art: owner's existing Claude Code monitoring app — reuse parsers.)
- **Hooks**: switchboard.ai writes hook entries into the session's `.claude/settings.local.json`
  (or injects via `--settings`) for `Stop`, `Notification`, `PostToolUse`, `SubagentStop`.
  Hook command = tiny bundled script that POSTs to HookListener's localhost port.
  Gives instant "needs input" / "finished" / "subagent started" signals — no polling.
  **Reliability caveat (research v2): hooks are a lossy, best-effort accelerator,
  not the authority.** Hook delivery regressed across at least four Claude Code
  minor releases with zero changelog notice (worked v2.0.25 → broke v2.0.27–29 →
  fixed v2.0.30 → broke again v2.0.31 → recurred v2.0.37; anthropics/claude-code
  #10399/#10401/#10814/#11610), and payload enums mutate undocumented (SessionStart
  grew a `fork` source value while docs listed four). Transcript tailing is the
  AUTHORITATIVE status channel; hooks only lower latency. Never exhaustively match
  hook enum fields; smoke-test hooks on every CLI version bump.
  **Sharper caveat, measured 2026-08-01: a hook's verdict is worth LESS than the
  permission-prompt channel's.** Claude Code guards `.claude/**` writes above
  both the `permissions.allow` layer and the hook layer, so a hook returning
  `permissionDecision: "allow"` satisfies the ordinary permission layer and then
  fails the `.claude/` safety check applied on top — the user is asked, answers,
  and the answer is discarded. This is not a bug to route around (the rules live
  *in* `.claude/`, so a rule there granting write access to `.claude/` would be
  privilege escalation); it is the ceiling on what the hook path can ever do, and
  it is why the stream-json transport exists. See the §6 amendment.
- **Headless mode** (v2, for fire-and-forget task panes):
  `claude -p --output-format stream-json --input-format stream-json` with
  `--permission-mode` / `--allowedTools` for autonomy control. *(Note 2026-07-31,
  S-10: `--print` is NOT required for stream-json — the `--help` text saying so
  is stale. Without it the same flags give a long-lived conversation, which is
  the duplex transport above; headless is that transport plus `-p`, not a
  separate mechanism.)*

### 5.3 Provider adapter interface

```ts
interface ProviderAdapter {
  id: string                          // 'claude-code' | 'codex' | 'gemini' | 'aider' | 'generic'
  spawn(opts: { cwd, env, args }): PtySession
  capabilities: {
    transcripts?: TranscriptReader    // structured session data, if the CLI exposes it
    hooks?: HookInstaller             // event push, if supported
    resume?: (sessionId) => string[]  // CLI args to resume a session
    mcp?: McpConfigWriter             // how to attach the Session Bus MCP server
  }
}
```

Claude Code implements everything. Generic adapter = PTY only (still useful: any CLI
tool becomes a hostable session). Codex/Gemini/Aider adapters grow capabilities as
those CLIs expose them. **Design rule: no feature may assume Claude-only, but features
may degrade gracefully to "Claude-only for now."**

> **⚠️ SUPERSEDED IN PART, 2026-10-15 (E40, `docs/plans/e40-multi-ai-design.md`).**
> "Generic adapter = PTY only" stopped being possible when #952 removed the PTY.
> **The generic adapter is now an engine for the Agent Client Protocol (ACP)**, the
> JSON-RPC-over-stdio protocol that ~40 coding AIs speak to host applications
> (Codex via an OpenAI-co-authored adapter, Gemini CLI, Copilot, OpenCode, goose,
> and more). Claude keeps its native stream-json engine. Under both engines sits a
> provider-neutral seam: events (what happened) and declared controls (what you
> can do), so the Session view is the same for every AI. The "Claude-only for
> now" rule becomes literal: a provider declares its controls, and an undeclared
> one greys out with a reason.

**As built (P2-E15-01, 2026-07-30)** — the sketch above is the intent; the shipped
contract differs in three ways, each deliberate:

- **`trust` is a fourth capability.** Claude refuses to work in a folder the user
  has not accepted, and writing that acceptance into `~/.claude.json` was
  unconditional in the session-start path — a Claude-shaped side effect applied to
  every provider. It is the same class of assumption as the other three, so it is
  declared like them. A provider that has never heard of that file gets nothing
  written on its behalf.
- **`mcp` SHIPPED IN P2-E11-03** *(#763, 2026-09-08)*. It was deferred until "its
  first registrant and first caller" because a capability with no implementation
  and no consumer is exactly what AR-P2-13 had us delete (`event-source`); E11
  is that moment. As predicted it is a config-writing capability, since §5.4
  made the bus stdio-only: `mcp.configFor(sessionId, host)` returns the servers
  block in the provider's OWN schema, and `buildSpawn` writes it and passes
  `--mcp-config <path>`. The host owns the wiring (which endpoint, which token
  file, which binary), the adapter owns the shape — the same split
  `hooks.settingsFor` has.
  - **It NEVER passes `--strict-mcp-config`.** Measured, three runs (#760): that
    flag means "use only the servers in `--mcp-config`" and EVICTS every server
    the user configured. The default merges, verified end to end by
    `npm run check:mcp-attach` — `DeepWiki` before, `DeepWiki` + `switchboard`
    after. A test asserts the flag's absence across the whole option matrix and
    a second one asserts the string appears in no shipping source file.
  - **The host method is `attachSession`, not `busServerFor`, because it has a
    SIDE EFFECT**: it opens the session's endpoint. It is synchronous and does
    not wait for the listener, because `SessionManager.create` is synchronous
    end to end and must stay so — an `await` before it lets two lazy-spawn calls
    both pass the reap and breaks one-live-session-per-card (P2-E15-08). That is
    safe because the endpoint paths are DERIVED (`busEndpointFor`), not
    discovered, and because the child dials at its first tool call rather than
    at spawn.
  - **It has a release pair** (`releaseSession`), called from `abandonStart`.
    The first version did not, and every failed start leaked a listening socket
    and a live token for the life of the app.
  - **A provider that declares no `mcp` capability spawns byte-identically** to
    the pre-E11 recipe — asserted as a whole-recipe comparison against literals,
    not merely "no new flag".
- **`fork` is a sixth capability** *(added by P2-E11-12, #801, 2026-09-19)*. The CLI
  can start a NEW conversation carrying an existing one's entire history, leaving the
  original untouched — §5.5's Level 3. Shipped behind the experimental flag, off by
  default.
  - **Separate from `resume`, and the separation is the whole point.** Resume
    CONTINUES a conversation: measured twice now (2026-08-15, and again here against
    2.1.272) plain `--resume` re-adopts the id and APPENDS to the same transcript.
    Fork MINTS a second conversation from the same history. A provider could easily
    have the first without the second, and conflating them would let a Level 3
    gesture degrade into a resume that writes into the SOURCE session's transcript —
    the damaging failure, because "fork" failing open onto "resume in place" is
    silent and destroys the thing it was asked to preserve.
  - **The query carries the SOURCE's folder, not the target's**, which is why it is
    not `ResumeQuery`. A resume always asks about the folder the session is starting
    in; a fork's defining case is CROSS-FOLDER, and Claude's layout derives the
    transcript directory from the folder path — so reusing the resume shape would
    have looked right on every same-folder test and answered "no such conversation"
    for the case the feature exists for.
  - **The host pins the new id** (`--session-id`, which the CLI validates as a UUID)
    rather than letting the fork mint one. Measured on the stream transport:
    `system:init.session_id` comes back as exactly that value, so the card binds to
    the FORK's transcript from the first frame. Left unpinned, the card's only
    candidate until the id arrives is the SOURCE id — two cards, one transcript,
    which is #484/#539 again.
  - **Same-provider only**, per §5.5: transcript formats are not interchangeable, so
    this must be unreachable from a cross-provider handoff. **Neither fake declares
    it**, and that absence IS the gate — all three adapters register under one
    provider id, so no id check could tell them apart.
  - **What is measured versus assumed is written down**, per the standing rule:
    `spike/findings/e11-801-fork-adoption.md`, against `claude` 2.1.272, with the
    probes committed under `spike/probes/801/`.
- **`titles` is a fifth capability** *(added by P2-E7-06, 2026-08-11)*. The CLI
  writes a title of the conversation into its own transcript and we display it
  as the task label (§5.11). Separate from `transcripts` because that one says
  WHERE the file is and this one says the file contains a title and how to
  recognise it — a provider can easily have the first without the second, and
  the key that carries it is undocumented, so the one thing that must not happen
  is that spelling leaking into shared code.
- **The HOST resolves the transcript root and supplies it to `resume`** *(#432,
  2026-08-13)*. `resume.canResume` takes a query object carrying the root the
  host resolved from this same provider's `transcripts.projectsRoot()` — the one
  it hands the watcher and reads a resumed conversation back from (#395).
  Deriving a root inside `canResume` made one contract two independent
  declarations: an adapter answering "yes" about a directory the host never
  reads would resume and then show an empty session. `resume` is therefore
  deliberately NOT independent of `transcripts` for a transcript-backed
  provider; one that resumes on some other authority ignores the root and
  answers from its own knowledge.
- **A card's native id is a CHAIN, and `resume` gained an optional
  `findOrphaned`** *(#484, 2026-08-15)*. The host records a conversation id the
  moment the CLI announces one, and the CLI writes no transcript for it until a
  real turn happens — so an id can name a conversation that does not exist yet
  and may never. Overwriting the previous id at that moment, and then clearing
  the new one when it proved unresumable, destroyed the card's only pointer to a
  conversation still on disk (owner-reported; two live cards). A card therefore
  persists `nativeSessionId` plus `nativeSessionLineage`, and `canResume` is
  asked about the head and then each ancestor in turn — **the stored id is never
  erased by a start, only pushed down the chain**. `findOrphaned` is the repair
  for cards orphaned before the chain existed: given the root, the folder, the
  ids other cards hold and this card's OWN ids, name the conversation it lost or
  answer null. It is optional (absent = such a card just starts fresh), and it
  is asked ONLY for a card that once held an id whose whole chain `canResume`
  declined. That precondition is deliberately weak on the host's side —
  `canResume` is a boolean and cannot distinguish "not on disk" from "could not
  look" — so the contract puts the re-verification of `ownIds` on the adapter,
  which is the only party that can tell those apart.
- **The walk never passes a conversation that is only filed elsewhere; `resume`
  gained an optional `locate`** *(#1664, 2026-11-29)*. Walking down the chain
  is right for a head that never got a turn. It is wrong for a head whose
  transcript is filed under a folder the card does not know: Claude moves a
  conversation when its agent enters or leaves a worktree, and its own
  `--resume` finds one by id from any folder. A host that asked only about the
  folders it knew walked past such a head and resumed the conversation before
  it, which after a `/clear` is the older ticket, with nothing on screen to say
  so (reproduced with the fake CLI). So before the walk moves past an id, it
  asks `locate` for the folder that id is filed under, checks the answer with
  `canResume`, and resumes it from there. The start's log line names every id
  the walk passed over, and each quit logs every card's bound conversation and
  whether the save landed. Every change of a card's conversation is logged
  against the card too (2026-12-13): a crash leaves no quit line, and the card's
  save is debounced (about 0.5 s), so that line plus the next start's are what
  tell "never reached the disk" from "not resumed".
- **One conversation has exactly one card, and the host — not the adapter —
  decides which** *(#539, 2026-08-19)*. `findOrphaned`'s `claimed` set stops the
  repair CREATING a two-cards-one-conversation state; it cannot undo the pairs
  that already exist, because neither card is orphaned and the capability is
  never asked about them. So the workspace LOAD unties them, in the host, from
  persisted data alone. "The same conversation" means the same id **in the same
  folder**, because a transcript is `<root>/<slug of the folder>/<id>.jsonl` and
  every lookup on this path is already folder-scoped — one id under two folders
  is two files and no conflict. Given a real collision: a card holding the id as
  its head beats one holding it as an ancestor, and failing that the elder card
  (workspace order is creation order) keeps it. The loser does not lose the pointer — it moves to
  `cededNativeIds`, which is deliberately NOT a resume candidate.
  **And deliberately not a ticket to a repair either.** Widening the sweep's
  precondition to "has this card ever held a conversation" is the tempting move
  and it is wrong: the adoption rests on *my conversation is missing from disk*,
  a ceded card's is present and demonstrably someone else's, and its `ownIds`
  would be empty — so the adapter's own "are they really absent?" re-verification
  goes vacuous at the same moment. It would take the newest unrelated transcript
  in a busy folder. A fully-ceded card therefore starts fresh; the notice and a
  documented hand-edit are the way back. A ceded id is also `claimed` by the card
  that gave it up as well as by the keeper, so no third card can adopt it either.
  Both repairs — adopted and ceded — reach a **dismissible notice persisted in
  the workspace file** rather than only the log: a repair the user cannot see is
  indistinguishable from the bug it repairs, and both are one-time by
  construction, so a notice held only in memory behind a collapsed drawer is lost
  the first time the user quits without opening it.
- **`transcripts` LOCATES transcripts, and reads one LINE of them for the Feed**
  *(the reader moved behind the seam in #1303, 2026-10-31)*. The sketch names a
  `TranscriptReader`. Our tolerant file parser and tailer stay host-side and are
  shared by every provider writing JSONL; the adapter says where its
  conversations live, whether a given one is resumable, and — through the
  optional `transcripts.readEntry` — what one line MEANS: a neutral `ReplayEntry`
  (`at`, `origin`, `compactionSummary`, and `derive(caps, ctx)`, the same shape
  as `message.derive` below). The Feed's history replay (`StreamFeed.hydrate`,
  `absorbSidechain`) reads only that. Claude's reader and its block derivation
  (`deriveIntents`, formerly `feed/blocks.ts`) are `providers/claude-transcript.ts`.
  This was the day the bullet used to name — "the day a provider writes a
  different transcript FORMAT is the day the reader moves behind the seam" —
  because an ACP agent's history comes back as `session/load` replay, not a
  JSONL on disk (`spike/findings/e40-codex-acp.md`, question 5). **No fallback**:
  a provider that declares transcripts without a reader resumes with an empty
  Feed and its subagent lines are not absorbed, rather than having its history
  read as Claude's; after a reader's first throw (reported once) every later
  line reads as one that makes no block. **Still host-side, on purpose:** the readers that are not the
  Feed's replay — the watcher's own Feed, session find, the bus's rendered
  transcript (`transcript-blocks.ts`) — read Claude's JSONL by definition and call
  the derivation directly; `history.ts`'s subagent-file layout and timestamp
  merge is Claude's layout too. `engine-seam.test.ts` lists those importers
  exactly.
- **`events` is a seventh capability** *(E40 item 03, #1286, 2026-10-16)* — the
  first half of the 2026-10-15 seam above. `events.createTranslator()` returns a
  per-session translator from the provider's wire frames to a NEUTRAL session
  event model (`sessions/engine-events.ts`: chunks opening/growing/closing at an
  index, a tool call opening by name, the authoritative message, turn end with a
  `failed` flag, permission request, conversation id and reset, compaction,
  usage, plus one `activity` per output frame for status). The Feed, the status
  machine (via `stream-status.ts`), the pump's native-id bookkeeping and service
  health read ONLY those; Claude's translator is `providers/claude-events.ts`,
  declared by the real adapter and the fake (so every e2e replays real Claude
  frames through it). There is **no fallback**: a provider without the
  capability gets no Feed and no streamed status, rather than having its frames
  read as Claude's. An unknown frame type is logged once per session and
  skipped; a translator that throws costs that frame. A message's content is
  carried in the Feed's own block vocabulary through `message.derive(caps, ctx)`
  — a function, because the display caps and the #830 forgery guard are the
  host's. **Not moved, on purpose:** the control path (approvals, interrupt,
  model, mode, slash commands — the raw `onStreamMessage` subscribers and every
  `shared/stream-protocol` importer) is item 04 (#1287); and the transcript
  replay into the Feed (`hydrate` / `absorbSidechain`) read Claude's transcript
  format until #1303 moved its reader behind the `transcripts` bullet just
  above. `engine-seam.test.ts` pins both exactly.
- **`controls` is an eighth capability** *(E40 item 04, #1287, 2026-10-16)* —
  the second half of the seam. `controls.createControls(session)` returns one
  session's `SessionControls` (`sessions/engine-controls.ts`): `approvals`
  (answer a request with a neutral `allow` + input / `deny` + message),
  `interrupt`, `models` (list, set), `effort` (get, set), `contextUsage`, `modes`
  (with an optional live `set`), `slashCommands` and the live `mcp` verbs, plus
  the plumbing every engine needs (`prompt`, `receive` for reply correlation,
  `forget`). **The members present ARE the declaration**: there is no second
  list. `sessions:controls` sends the composer `{ai, has}` and it greys out any
  control a session's AI lacks — disabled, in place, "Not available with <AI>."
  — in both directions, since a control is just a name a session does or does
  not have (effort and the context meter draw nothing, as they already did with
  nothing to show). A control a provider lacks is answered `unsupported` (a new
  `ControlFailure`), never thrown; a control that throws is a logged refusal;
  controls that cannot be created leave the session readable and undriveable.
  What the engine ANNOUNCES about its controls became events: `permission-request`
  now carries the ask, plus `permission-withdrawn`, `commands`, `model` and
  `mode` — so the permission router and the command, model and mode stores read
  `onEngineEvent` like the Feed, and the manager's raw `onStreamMessage` fan-out
  is GONE (a provider's frames reach only its translator and its own controls).
  Claude's are `providers/claude-controls.ts` with its `ControlChannel` (now one
  per session, `providers/claude-control-channel.ts`), and every Claude wire
  module moved inside the provider: `shared/stream-protocol.ts` is
  `providers/claude-protocol.ts`, and the Claude halves of `shared/effort.ts`
  and `shared/context-usage.ts` are `providers/claude-effort.ts` /
  `claude-context-usage.ts`; the renderer's model shape is the neutral
  `shared/models.ts`. Claude declares every control, so nothing changes on
  screen with only Claude installed. **One documented exception** to "nothing
  outside `providers/` speaks `control_request`": the local-only
  `check:mcp-attach` harness, which asks the real CLI on purpose.
- **The ACP engine is the generic adapter** *(E40 item 06, #1289, 2026-10-16)*
  — it replaces the "generic = PTY only" line above, which #952 killed.
  `createAcpProvider({id, displayName, command, args, …})`
  (`providers/acp/`) turns ANY Agent Client Protocol agent into a
  `ProviderAdapter` declaring `events`, `controls`, `resume` and `mcp`; Codex
  (#1290) and a user's "Something else" entry (#1291) are registrations, not
  engines. It rides the stream transport (`launchSpec`, NDJSON, the dead-child
  path all reused) and is a translator plus controls over it, paired by session
  id through `createTranslator(hooks, {id})`; `ControlSession.loopback` lets it
  put the user's prompt (which ACP does not echo) and a cancel's withdrawn
  requests through the pump. The Session Bus attaches through the same
  `mcp.configFor` split, in ACP's shape (a stdio server in `session/new`'s
  `mcpServers`). v1 offers the agent no `fs/*` and no `terminal/*`. It declares
  no `mcp` control (ACP has no MCP verbs) and a LIVE `modes.set` when the
  provider maps the host's modes onto its agent's — `sessions:setAutonomy` now
  calls it on the live session too. Unknown variants are logged once per type
  and skipped. The mapping table, the fail-open rules and the fake agent are in
  `docs/plans/e40-multi-ai-design.md` §4 "As built, item 06"; the grep test
  keeps ACP's wire inside `providers/` exactly as it keeps Claude's.
- **`detect` is a ninth capability** *(E40 item 08, #1291, 2026-10-16)*:
  `detect(signal)` answers `{installed: true | false | 'unknown', version?,
  login: 'logged-in' | 'logged-out' | 'unknown', account?, plan?, detail?}`,
  and an optional `login(signal, methodId?)` runs the AI's OWN sign-in. It sits
  right after `controls`. The catalog (`main/ai-catalog/`) asks every registered
  provider after the first window is shown, on every startup and on "Look
  again", under a hard 5 s per-AI timeout (a slow or throwing probe answers
  `unknown`). Claude's is `providers/claude-detect.ts`: the CLI's own `--version`
  and `auth status --json`, measured on 2.1.288. `createAcpProvider` gives every
  ACP agent a default: a PATH scan for its command (version and login unknown,
  because asking would mean starting the agent), plus a standalone
  `initialize` + `authenticate` for "Log in" (`providers/acp/acp-probe.ts`). An
  AI with no `detect` falls back to a PATH scan for the catalog's command.
  User-defined "Something else" AIs are the one kind of provider registered at
  runtime (`bootstrap.ts` `registerCustomAi`, ids `custom:<slug>`), and the
  registry gained `unregister` for them. The default AI for new cards is a
  setting; when unset, it is the first registered provider, so registration
  order stays precedence. Design record §4 "As built, item 08".
- **Codex is the first real ACP registration** *(E40 item 07, #1290,
  2026-10-16)*:
  - **What runs:** `providers/codex/` runs the pinned
    `@agentclientprotocol/codex-acp@2.18.0` through `npx`, with the ChatGPT
    sign-in as its auth method. *(2026-12-28, issue 2155: was 2.2.2. Codex
    itself is now pinned beside it, `@openai/codex@0.180.0`, because the adapter
    asks for it with a caret and the bottom bar names one version.)*
  - **Modes:** the mode map never selects Codex's "Auto review" `agent` mode,
    which uses a hidden approver.
  - **Who approves** *(2026-12-28, issue 2155)*: from Codex 0.180 a
    `workspace-write` session that names no reviewer gets that same approver, so
    the user is named explicitly: in `CODEX_CONFIG` from the first frame, and by
    setting the card's mode on every open. An ACP session whose mode was not
    taken does not open (full-auto excepted). A mode picked while it opens is the
    one it opens in, and no prompt goes while a mode change is on its way; if a
    change is refused and the agent stays in a looser mode, the waiting prompts
    are dropped. A prompt that is dropped (that way, by Stop, by a session that
    did not open, or by its process ending) is put on the card marked **Not
    sent**, because it was never drawn; Stop does so while the session is still
    opening too. `check:codex` reads the reviewer Codex answers for each of the
    two, with no turn, and has a turn that must raise a question; it runs before
    either pin moves. Measured: `spike/findings/2155-codex-upgrade.md`.
  - **What a question shows** *(issue 2155)*: everything the agent said
    (`acp-question.ts`). The bar draws a tool's name and its input, and ACP
    spreads a question over five fields and an earlier report, so the rest goes
    in the bar's reason line. "Run command" stands in for a title only when the
    title is the command.
  - **The first start** *(issue 2155)*: `npx` downloads 173 MB before the
    adapter can answer, so `initialize` has a time limit of its own
    (`AcpFirstRun`) and the card says what it waits for.
  - **Version shown** *(issue 2155)*: `DetectionResult.runsVersion` is what
    sessions run, and `version` stays the installed one. The bottom bar shows the
    first and its hover names the second when they differ.
  - **Plan limits:** read beside the engine, not by it. One zero-token
    `codex app-server` `account/rateLimits/read` answers the 5-hour and weekly
    windows, which ACP carries only as `/status` text.
  - **Codex sessions ask about a project's own Codex settings** *(2026-12-30)*.
    `providers/codex/folder-settings.ts` looks at the session's folder at every start
    and says in `CODEX_CONFIG.projects` whether its `.codex` settings count: those
    entries are for that process alone, and nothing is written to the user's.
    - *Who decides:* the user's own entry in their Codex settings stands, and is the one
      fact read there. Else the answer they gave in the app
      (`folder-decisions.ts`, `codex-folders.json`), for one repository, its worktrees,
      and exactly that text. Else they are left out.
    - *The text* is everything in the `.codex` folders from the session's folder up to
      the repository's root, every file those settings take by its path, and the ones
      those name, and what a worktree takes from the main checkout. A script a command
      starts is not part of it.
    - *The question* is a notice on the card (`SpawnRecipe.folderSettings`,
      `sessions/folder-settings-notices.ts`), and holds up nothing. It shows every value
      (`folder-contents.ts`), with signs for characters one would not see, and says
      when a list goes on. Only the window can answer it: no bus tool, no notification.
    - *Skills* in `.codex/skills` go with the rest, each by its path (`skills.config`).
      Those in `.agents/skills` are instructions like `AGENTS.md`, and stay. While some
      are left out the app gives the conversation its folder's name (`AcpStart.name`): the
      adapter has a model write one otherwise, in a thread without those rules. No skill
      adds a tool server to the user's Codex settings from a session of ours.
    - *Left out* is said as `untrusted`, and Codex does not load `AGENTS.md` then, so
      the session's standing words tell it to read the file.
    - *No start waits long:* the files are read before the start, beside the app's other
      work (`ProviderAdapter.lookBefore`), with a limit to their number, their size and
      the time. What cannot be read or understood, is too large or too many to show, is
      left out, and the session opens. The card says which it was. Files that are no text
      count by their hash, and not as something to show.
    - `check:codex-folder` asks the real adapter and Codex in CI, with no login and no
      turn.
  - **Claude sessions ask about a project's own Claude settings** *(2026-12-30)*, by the
    same card, and by Claude Code's own answer about the folder.
    `providers/claude-folder-settings.ts` says how a session starts:
    - *The files first:* `claude-folder-contents.ts` looks where Claude Code takes
      settings from: `.claude/settings.json`, `settings.local.json` and
      `scheduled_tasks.json` of the session's folder, plugins in its `.claude/skills`
      (a folder with a `.claude-plugin`), `.mcp.json` there and in every folder above,
      skills, commands and agents up to the repository's root and in a worktree's main checkout. With nothing in them to
      decide about, the session starts as ever and Claude Code is asked nothing. What is
      plain (a model, a refusal, a skill that only instructs) is a short list; a key that
      is not on it counts.
    - *The card shows what a yes is for*, which is the whole project: also the settings of
      the folders above in the repository, and the name of whatever else is in a `.claude`
      (workflows, a file we do not know, a plugin of another folder). These alone are no
      question.
    - *Then Claude Code:* `workspace-trust --json --trust-only` with the user's settings
      alone. Trusted: as ever, no argument different, and not asked again while the app
      runs. A "no" is shared while it is on its way and for 5 seconds, so that twenty
      sessions coming back at once ask once for each project.
    - *Not trusted:* `--ignore-persisted-trust`. The user's hooks, our own and our tool
      server stay on; the user's local tool servers are off too, which the card says. The
      project's tool servers go by name into `disabledMcpjsonServers` of the settings we
      hand over: a user's own setting may approve servers by name, or all of them, and
      that is no answer about this project's.
    - *"Use them"* is handed over as `workspaceTrust` in `initialize`
      (`SpawnRecipe.acceptFolder`), and Claude Code saves it for the project and its
      worktrees. The app never writes that file. It clears the notice on every card of
      the project. *"Leave them out"* is kept by the app for exactly that text
      (`claude-folders.json`).
    - *No answer about trust* (an older CLI, one that fails, one nobody can read), or a
      `.mcp.json` whose servers cannot be named:
      `--setting-sources user`, and the card says what that leaves out as well. The newer
      option never goes to a CLI that has not answered, because an unknown one ends the
      session. A yes is kept by the app then, for exactly that text, and so it is for the
      home folder, which Claude Code does not remember.
    - *Known:* Claude Code loads a plugin of the project's before it takes the yes, so
      the plugin is there from the next session on.
    - `check:claude-folder` drives the real CLI in CI, one version of it from npm, with a
      service that stands in: no login and no turn.
  - **Registration:** after Claude, so Claude stays the first and default
    provider, and only when `npx` is on PATH (a PATH scan, no child process).
    That is nearly every machine with Node, Codex installed or not; with no
    `npx`, nothing registers.
  - **Details:** design record §4 "As built, item 07".
  - **As built (issue 2430, 2026-12-30): the groundwork for worker sessions on it.** Measured in
    `spike/findings/2343-other-ais.md`. How a PM asks for one is §5.40, "As built (issue 2344)"; the user can move
    one there with the AI chip.
    - *Our server has a private name on Codex*, `switchboard_` and 16 random characters, new at each start of a
      session (`bus/private-server-name.ts`). Codex keeps approvals by server name. The ACP engine puts any such
      name back to "switchboard", by its shape, in everything a person or another session reads; a command or a
      change in a question is the one exception, and is shown exactly as it would run. A conversation begun under
      another name opens as before. A question names the server it comes from: one that goes by our name and is
      not ours says so.
    - *Our own tools are approved in advance* in `CODEX_CONFIG`: one entry per tool of `NO_ASK_TOOLS`, which
      Claude's `--allowedTools` is made of too, added to an inherited config, and only under the private name.
      `start_session` stays a question.
    - *Standing words go in as `systemPrompt`* with every `session/new` and `session/load`, where the agent
      announces that. Codex does not keep them, and words that changed since do not reach the model on a load,
      so those go in front of the next prompt once. An agent without `systemPrompt` gets them in front of the
      first message.
    - *A no ends Codex's turn*, with the same words as a Stop. Only the engine can tell the two apart:
      `turn-end` carries `refused` when a no that the app passed on was the last thing of the turn. Codex asks about
      two commands of one step together, and one no ends the turn whatever the other question gets, so only a yes to a
      question that came later takes the no back (seen, `spike/findings/2344-codex-models.md`). In a session a
      PM started, `sessions/worker-refusals.ts` then tells it to go on without it or to report, in the same
      breath, so the session never looks finished in between. After a second one in a row the PM is told and the session
      hears no more. What is owed is on the card (`StartedBy.refused`) and comes off it before it is sent, so
      a restart can lose a message and never repeats one. Nothing goes to a session that has reported, that the
      user has taken over or stopped, or whose work is paused (then it waits).
    - *Modes:* `ProviderCapabilities.startedModes` says what each mode is in a session a PM started
      (`CODEX_STARTED_MODE_MAP`). On Codex plan and ask are `read-only`, because `workspace-write` runs commands
      and edits without a question. Auto-edit is `workspace-write` (the owner's call, 2026-12-30): it may change files and
      run offline commands in its own folder; a commit, a push and the internet are still a question, since that
      sandbox keeps `.git` and the network closed. An AI without a table takes full-auto only. `sessions/started-modes.ts` caps such a session at its PM's mode, at each start and each
      change, and follows the PM down.
    - *Its brief* (`pm/prompts.ts`) names the tools it has, the project's rules by file where the AI does not
      read them itself, the first command that can hang on Windows, and what a no does. Claude's words did not
      change.

- **Six surface capabilities: `usage`, `statusPage`, `preflight`, `labels`,
  `mcpManager`, `commandFiles`** *(E40 item 05, #1288, 2026-10-16)* — the app's
  chrome around a session stops assuming Claude. Claude's six live together in
  `providers/claude-surfaces.ts`, and the real adapter and the e2e fake declare
  the same object.
  - `usage` prices the provider's own tokens in main. An unknown model gets no
    price; there is no shared fallback table (§5.13).
  - `statusPage` names a Statuspage host. The health dot polls the DEFAULT
    provider's page; one with none is never polled and reads "no status page
    for <AI>" (§5.14).
  - `preflight` checks one provider. Every registered provider is checked, and
    the top-level answer is the default provider's. A provider with no check is
    "not checked", never "broken".
  - `labels` is the contained one-shot that names a card. Only the card's OWN
    AI labels it: no conversation is sent to another vendor's model to be
    named.
  - `mcpManager` is the MCP Manager's file reads and CLI writes. It is a
    sibling of `mcp`, which stays the spawn-time bus wiring. Without it the
    Manager says the AI has no MCP list, and every write is refused.
  - `commandFiles` is the `/`-popup's disk scan. Without it the popup shows the
    builtins only.

  The Claude modules moved into `providers/` (`claude-mcp-config/-cli/-health`,
  `claude-command-files`, `claude-pricing`, `claude-preflight`, and
  `claude-cli-path`, which breaks an import cycle). `providers/per-ai-surfaces.test.ts`
  fails if a surface module hard-codes Claude again. **Usage has one path per
  provider.** A provider with `transcripts` is counted by the transcript ledger.
  A provider without them reports a per-turn `usage` engine event (tokens,
  model, plan-limit windows), which `usage/event-usage.ts` adds up. Claude's
  translator therefore emits no `usage` event: `result.usage` lacks the
  cache-write split, the thinking share and subagent files. The Manager's
  live-session verbs (`mcp_status`, toggle, reconnect, auth) are #1287's
  `controls.mcp`; an AI without them answers `unsupported`, which the Manager
  now says as "this AI has no MCP list that switchboard can ask it for" rather
  than "the session didn't answer".

The host ASKS these — session creation has no branch on which provider it is
talking to. An adapter that declares nothing spawns a PTY and nothing else: no
settings written, no transcript watch, no resume attempted, nothing done to the
folder. Every capability call is fail-open; a contributor that throws degrades that
one capability, never the session.

Concrete provider lineup: Claude Code (first-class) · OpenAI Codex CLI (ChatGPT) ·
Google Gemini CLI · Aider / opencode (API-native OSS) · generic (any CLI).

**Auth modes per session**: `subscription` (CLI login, default) or `api-key`.
API keys are injected as env vars into the spawned process (ANTHROPIC_API_KEY /
OPENAI_API_KEY / GEMINI_API_KEY) and stored in the OS credential store (Windows
Credential Manager / Keychain / libsecret) — never in config files. Subscription
and API sessions run side-by-side (e.g. Max plan for main work, a metered API
session for overflow when the 5-hour window is drained).

### 5.4 Inter-session communication (the signature feature)

Three tiers, from user-driven to agent-driven:

**Tier 1 — Drag-and-drop (user-driven).**
Draggable objects: a terminal text selection, a file from a session's file tree, a diff
hunk, a session's "last response" chip. Drop targets: another session's terminal input
(pastes as text/path), or its prompt composer. Files dropped across sessions are passed
as absolute paths (agents can read across folders) — with an option to copy into the
target folder instead.

> **As built (audited 2026-09-25) — this tier needs RE-SCOPING, not just
> building, and that is why it never became a work item.** Of the four draggable
> objects named above, exactly one shipped, and the other three are in three
> different states:
>
> | Draggable | State |
> |---|---|
> | a session's "last response" chip | **Shipped** as the **context chip** (E11-10, #799) — §5.5 Level 2 rather than a raw excerpt, which is the better gesture and is what the owner actually uses. |
> | a terminal text selection | **Moot.** The terminal was retired from the UI on 2026-09-19 (#873) after the owner's 2026-08-20 decision. There is no terminal to select in. |
> | a file from a session's file tree | **Half-unblocked (2026-09-30, #521 layer 2).** The **Files** tab and its tree now exist (§5.35), so there is finally something to drag *from* — but its rows are not drag sources and nothing carries a path out of them. This is now unbuilt rather than blocked, which is a smaller thing to file. |
> | a diff hunk | **Unbuilt and unfiled.** The Changes tab has the hunks; nothing makes them a drag source. |
>
> The DROP side is in better shape than the drag side: OS files land in a
> composer as attachments (E10-10) and a context chip lands on a feed (E11-10).
> What is missing is a switchboard-internal drag that carries *text*.
>
> **Both surviving items point at the same question**, which is why this is a
> scope decision and not a backlog entry: with `@`-references (Tier 2) and the
> context chip both shipped, is dragging raw text between sessions still worth a
> gesture? §5.5 Level 1 ("excerpt injection") rests entirely on this tier, so
> answering "no" means demoting Level 1 rather than leaving it specified and
> unbuilt. The diff-hunk drag is the one piece with no substitute today — a
> reviewer wanting to say *"fix this hunk"* to another session must copy, switch
> and paste.
>
> **RE-SCOPED 2026-09-26 (owner scope call) — this tier is NOT Phase 2 work, and
> the §8 list line that implied it was has been annotated.** The decision was
> "re-scope the line, don't build against it", and it resolves the four objects
> like this:
>
> - **Last-response chip — DONE**, as the context chip (#799). The gesture §5.5
>   Level 2 wanted is the gesture that shipped.
> - **Terminal text selection — DROPPED, not deferred.** There is no terminal in
>   the UI (#873) and none is coming back. A deferred item implies a later phase
>   will do it; nothing will.
> - **File drag — PHASE 3**, with the **Files** tab it would drag from (§5.7,
>   §5.30 v2). It cannot be built before its source exists, and filing it now
>   would park a ticket on a trigger nobody watches — exactly how E13 lost seven
>   weeks.
> - **Diff-hunk drag — PHASE 3**, with the editable-diff / commit-from-diff work
>   (§5.7). It *could* be built today against the Changes tab, and the owner chose
>   not to: it is the only Tier 1 piece left, it shares a surface and a selection
>   model with the diff-write half, and building it alone would grow a second
>   hunk-selection path for that epic to reconcile.
>
> **What this does to §5.5 Level 1 ("excerpt injection"):** it goes to Phase 3
> too, because it rests entirely on a tier that now has nothing shippable left in
> Phase 2. It is **not** demoted or dropped — the question *"with `@`-references
> and the context chip both shipped, is raw text drag still worth a gesture?"*
> stays open and gets answered when the file tree makes Tier 1 buildable again,
> with a year of dogfooding behind the answer instead of a guess in front of it.

**Tier 2 — @-references in prompts (user-driven, app-resolved).**
A prompt composer bar per session supports `@session` tokens:
`"Take @TradingApp's last output and apply the same fix here"`.
Before sending, switchboard.ai resolves `@TradingApp` from the Session Bus (last N
messages, or a named artifact) and injects it as context ahead of the prompt text.
Autocomplete popup lists live sessions by name/color.

> **A mention hands over a BRIEF, not the raw tail (#1092, 2026-10-04).** The
> first session to receive one reported what the tail was like: the other
> session's closing report was the useful part, the tool output was a file it
> could read for itself, the owner's own prompt had been trimmed off the front,
> and what it most needed — the branch, whether the two sessions shared a
> working tree, whether the other was still running — it had to go and find.
> So `mention-resolve.ts` now builds `renderMentionBrief`: **facts stated by the
> app** (name, id, folder, state, branch and uncommitted count, a warning when
> the sessions share a folder), then the #766 package's goal / instructions /
> plan / files, then the recent conversation with **prompts and replies in full
> and each tool call as one line**, then the three query tools by name. On a
> real 80-block transcript that carried 15 replies and 3 prompts where the tail
> had carried 2 and 0, in fewer characters. No model writes it; the envelope is
> unchanged; a wiring without the package still sends the #764 output. **Two
> rules from review:** the data fence goes round the transcript's text ONLY —
> the facts sit outside it, so a transcript carrying its own `## Facts` cannot
> pass for the app's — and a brief is capped at 18,000 characters with fixed
> shares for the asked-for sections, because a block that does not fit the
> prompt's 40k is left out whole and an uncapped brief would have injected
> nothing on exactly the long sessions it is for. *Not built* at the time: asking the source session to write its own handoff — the
> one option where a model authors the text, and the owner's call.
>
> **Built since (#1126, 2026-10-07), on the owner's yes** (*"I'm fine with the
> session writing its own handoff with Claude"*). A switch under the composer,
> shown only while the draft names another session and off by default, sends
> through a channel of its own (`sessions:resolveMentionsWithHandoff`, a WRITE
> capability — it starts a turn in other sessions, and the read-only mention
> channel must not be able to). Main asks each named session with a fixed
> request (`handoff-request.ts`), waits for its turn to end (90 s), and lifts
> its last turn exactly as Dispatch's round-trip does. The text goes at the top
> of the brief's FENCED body, capped at 6,000 characters, and the head stops
> saying "no model wrote it" and says which part one did. **A session that is
> working, or waiting on the user, is never asked** (the owner's answer when
> asked) — and that, a timeout, a turn that ends on a question, a crash and a
> Cancel all send the ordinary brief and say so; Cancel alone does not send.
> The rest of the brief is read BEFORE the session is asked, so the request
> and its answer are not quoted back under "Recent conversation". §5.4 is not
> engaged: the text submitted is the app's own, and the user's Send is the
> keypress. Nothing on the bus can reach it.
>
> **As built (#797, #798, 2026-09-15).** The popup lists `summariesFrom` — the
> bus's own list. At send, a draft that may mention a session goes to main
> (`sessions:resolveMentions`, gated `transcripts.read`), where the finder
> (`shared/mention-finder.ts`: the LONGEST known name at each word-boundary `@`,
> case-insensitive, `'s` ends a name, code spans skipped) runs over
> `SessionQueries` — the instance the bus tools use — and each resolved session
> is injected ONCE, ahead of the prose, as `renderOutput`'s text (#764's
> wording and fence; default `lastN`). **The mention is rewritten** to
> `"Name" (session)` — spelled **as the user typed it**, and it is that spelling
> that is resolved, not the session list's: two sessions differing only by case
> are the ordinary result of two checkouts, and `resolve` matches exact-first, so
> resolving the list's spelling would hand back a session the user did not name
> while the bus handed an agent the other one (#798 review). Session **ids** are
> candidates too, which is what makes the ambiguity refusal's "Use the session
> id" true in the composer. Injection is deduplicated on the resolved id, and the
> total is bounded (`TOTAL_CONTEXT_CHAR_CAP`): whole blocks only, later ones
> dropped with an in-band note naming them, since each session's 20k cap said
> nothing about four of them at once. The rewrite is measured on CLI 2.1.272
> (`spike/findings/e11-798-cli-at-mention.md`), the CLI expands any `@word` as a
> file mention itself — a same-named file is attached, and even a miss costs the
> model a `Read`. An unresolved `@word`, the composer's own session, and a
> forwarded sibling message's text are sent as typed; slash commands are not
> resolved. An **ambiguous** name refuses the whole send with `resolve`'s reason
> (`code: 'ambiguous'`). A failed lookup fails open: the draft is sent as typed
> and the composer says so. The context is shown in the sent user turn, not
> expanded in the composer; collapsing it there is #830.

**Tier 3 — Session Bus MCP server (agent-driven).**
switchboard.ai runs a local MCP server; each Claude session gets it attached at
spawn via `--mcp-config`.

> **Transport decided 2026-07-26 (architecture review AR-P1-6), owner-confirmed
> the same day: stdio only in v1 — one server process per session, no listener,
> no token.** The earlier
> "per-session identity token" wording assumed an HTTP transport we no longer
> ship. Two reasons. (1) §5.29's whole localhost attack class (DNS rebinding,
> CSRF, missing Origin checks) is *deleted* rather than defended against —
> stdio has no network exposure and its security model is process isolation.
> The HookListener must stay HTTP (hook commands are separate processes); the
> bus has no such constraint, so it shouldn't pay that cost. (2) Decisive: an
> MCP tool call carries **no ambient session identity**, and the bus must know
> which session is calling. With stdio that's free — one process per session,
> identity passed in argv/env at spawn. With HTTP we'd be minting per-session
> tokens again, i.e. adding a transport in order to need the defence the
> transport created. HTTP/WebSocket is deferred to §5.27, where it's genuinely
> unavoidable. A provider declares whether it can take the bus at all via the
> `mcp` capability on the §5.3 adapter contract.
>
> **What this forbids, stated plainly so the trade is never re-argued from
> memory:** the bus is reachable ONLY by processes switchboard itself launches.
> Not a browser tab, not a browser extension, not a hand-run script, not
> another app, not the phone, not another machine. That restriction IS the
> security benefit — there is no door to guard rather than a door guarded
> correctly forever. Owner was asked directly whether anything non-session
> would ever need to reach into running sessions and confirmed nothing came to
> mind (2026-07-26).
>
> **The one thing that reverses this:** a wanted feature where something that
> is *not itself a session* must call the bus. That is the trigger to reopen —
> not general unease about stdio, and not the mobile companion, which is a
> separate §5.27 WebSocket projecting orchestrator state and was never going to
> ride this pipe.

> **AMENDMENT 2026-09-08 (P2-E11-02, #762) — "no listener, no token" was true of
> the AGENT↔BUS hop and is NOT true of the whole design.** The paragraph above
> is left standing because its reasoning about the *agent-facing* transport is
> unchanged and correct. But it overstated the conclusion, and the overstatement
> is worth correcting rather than quietly outgrowing.
>
> A stdio MCP server's stdin and stdout belong to the CLI that spawned it. So
> the bus child **cannot answer `list_sessions` at all** without a second
> channel back to Electron main — the answer lives in the host process, and the
> one pipe it has is already spoken for. AR-P1-6 decided the agent↔bus hop and
> was silent on child↔host; that was a gap in the record, not a decision.
>
> **Decided 2026-09-07 (owner): the child↔host channel is a named pipe / unix
> domain socket.** So there IS a listener and there IS a per-session token —
> just not a network one. What survives intact is the property the stdio
> argument was actually about: no port, no HTTP, no network stack, and nothing
> a browser tab, an extension, another machine or the phone can address. §5.29's
> localhost attack class stays deleted rather than defended. Reusing
> `HookListener`'s loopback HTTP was the cheaper build and was considered and
> rejected for re-admitting that class on a channel that does not need it.
>
> The token follows S-03 unchanged: **a 0600 file referenced by path on the
> child's argv, never the token itself**, because argv is world-readable on
> every platform we ship. The host resolves the caller from the TOKEN and never
> from the `--session` argument the child carries, so identity-at-spawn is a
> property rather than an honour system. Windows named pipes are ACL'd to the
> creating user; on posix the socket is chmod'd 0600 and its name is a digest
> (a path composed from the state dir overflows `sun_path`'s 104 bytes on
> macOS).
>
> **The binary that runs the server is the Electron binary under
> `ELECTRON_RUN_AS_NODE`, not `node` on PATH** — measured 2026-09-08: the server
> is a rollup entry and therefore lives inside `app.asar` when packaged, which
> Electron can read under run-as-node and plain Node cannot read at all.

Tools exposed:

- `list_sessions()` → names, folders, providers, statuses
- `get_session_output(session, lastN?)` → recent transcript tail of a sibling; its Feed's
  blocks where its AI writes no transcript (issue 2347, §5.5)
- `send_to_session(session, message)` → queues a message into a sibling's prompt
  composer (delivery policy below)
- `get_session_diff(session)` → sibling's current uncommitted diff
- `publish(key, value)` / `read(key)` / `remove(key)` → shared scratchpad ("blackboard")
  for pipelines

Now sessions are genuinely aware of each other: the TradingApp agent can *ask* what the
PropaneMon agent changed. This runs on the subscription like everything else — MCP tool
calls are just tool calls inside a normal Claude Code session.

> **AS BUILT (P2-E11-06, #796) — the blackboard, and the four decisions it was filed
> with.** The ticket shipped scope, persistence, caps and the keyless `read` as open
> questions to be *named rather than inherited*; here is what they became.
>
> **The tools are `blackboard_publish` / `blackboard_read`, not the bare
> `publish` / `read` this list writes.** A deliberate deviation. Tool NAMES are what an
> agent matches on before it ever fetches a schema (#760 §6), and a bare `read` sits
> directly beside the CLI's own file-reading `Read` — #800 had just measured what
> overlapping tools cost, which is a worse ANSWER rather than an error, and nothing
> surfaces that. The prefix makes the pair unmistakable and keeps them adjacent in a
> listing.
>
> **Scope: one workspace-wide keyspace**, every entry attributed to the publishing
> session — resolved from the TOKEN, never from the child's `--session` argv, so the
> author of a note is a property rather than a claim. The publisher's NAME is resolved
> at read time rather than stored, so a card renamed between publish and read does not
> send its reader looking for a session listed under something else.
>
> **Persistence: in memory, for the life of the app — NOT the workspace store**, and
> the reasons are ordered by weight. A restart has already destroyed the pipeline
> (restore yields SUSPENDED records; nothing is running), so notes that survived would
> be attributed to sessions that no longer exist. Persisting would put disk I/O inside a
> tool call on the main thread, which is the cost #772 measured and bounded. It would
> also put agent-written content into `workspace.json`, which `SIBLING_INBOX_CHAR_CAP`
> already worries about for the same file. And it is the reversible direction: adding
> persistence later is additive, removing it after agents have written to the workspace
> file is not.
>
> **Caps refuse, never truncate** — key 128, value 20,000, 100 keys, 100,000 characters
> overall. A truncated note still reads as a complete one (`SIBLING_MESSAGE_CHAR_CAP`'s
> own argument), and the publishing agent can shorten its own text better than we can.
> The total is charged against *what the write would leave behind*, so an overwrite that
> SHRINKS a value is not refused by a full board — the one accounting bug that would
> make a full board impossible to empty.
>
> **A keyless `read` LISTS the board**, which the ticket named as the case that matters:
> an agent joining a pipeline late has no other way to discover what is there. The
> listing carries key, publisher, size and age but **not** the values, so discovery
> costs a bounded answer rather than the whole ceiling. Only an ABSENT key takes that
> branch — a key that is present but malformed is refused, because listing for it would
> answer a question the agent did not ask.
>
> **Why this is outside §5.4's human-keypress rule rather than an exception to it:** that
> rule is about `send_to_session` injecting into a sibling's composer. This is the other
> shape — a write nobody receives. **Publishing never causes execution, delivery or
> notification in another session:** there is no composer on the path, no submit, no IPC
> and no renderer consumer, so nothing reaches a session that did not call the read tool
> itself. *(Narrowed after review, which was right that the first version — "a session
> that never reads cannot be affected by one that publishes" — claimed more than is true
> and would have been quoted back later. The caps are workspace-global, so a session
> looping on generated keys can exhaust them and make a sibling's next publish fail, and
> the namespace is shared, so one session may overwrite another's key. Both are bounded
> and neither is execution; attribution on every answer is what keeps them honest.)*
> The receipt says so in as many words
> ("NOBODY HAS BEEN TOLD") and points at `send_to_session` for when a person is what is
> actually wanted, because the neighbouring tool promising delivery is exactly what makes
> that mistake available.

> **AS BUILT 2026-09-30 (#861) — `blackboard_remove`, and the cap stops being a
> one-way door.** #796 shipped `BLACKBOARD_MAX_KEYS` with nothing that could take a key
> off the board, so the count could be approached and never receded from: a pipeline
> generating a key per task reached 100 permanently, and every new key was refused for
> the life of the app. A third tool fixes it.
>
> **⭐ ANY SESSION MAY REMOVE ANY KEY, and that was the question #861 held open** —
> *"who may remove whose note, since the namespace is shared and cross-session overwrite
> is already permitted"*. That clause is the answer, for three reasons:
>
> 1. **It adds no destructive power that does not already exist.** Cross-session
>    overwrite is permitted and deliberate — this section says so above, and the manual
>    states it plainly. An overwrite already destroys a sibling's content; this destroys
>    the same content under a clearer name.
> 2. **"Only the publisher may remove" would not fix the bug it looks like it fixes.**
>    The cap is reached by a pipeline generating keys, and those publishers are exactly
>    the sessions that have since exited — `publisherGone` exists because that is the
>    ordinary case. Publisher-only removal leaves the door shut precisely when it is
>    actually hit.
> 3. ~~It is safer than the overwrite already allowed.~~ **THIS REASON WAS WRONG AND
>    REVIEW CAUGHT IT — recorded rather than deleted, because the correction is the
>    interesting part.** The claim was that a removal leaves the reader with #764's
>    honest miss while an overwrite leaves content under an author. True about *reach*,
>    false about *detectability*, and detectability was the entire mitigation being
>    relied on. An **overwrite leaves its evidence where the victim will see it** — the
>    next `read` returns content with a changed author, and `list` still shows the key.
>    A **removal left nothing anywhere** except the transcript of the session that did
>    it, which no sibling can read. Worse, `blackboard_read`'s miss says the session you
>    are waiting on *"may not have got there yet"* — so after a removal switchboard was
>    telling a reader, in its own voice, to keep waiting for something that would never
>    arrive. The conclusion survived (reason 2 is decisive); the mitigation had to change.
>
> **⭐ SO REMOVAL IS REMEMBERED. `BLACKBOARD_TOMBSTONE_CAP` (100).** A removed key keeps
> a tombstone — who took it off and when, **never its value** — and `read`'s miss
> consults it, so the answer becomes *"a note was there and Beta removed it at T; waiting
> for it will not help"*. The one genuinely misleading path is now the most informative
> one on the class. Bounded, oldest-evicted, for `BLACKBOARD_MAX_KEYS`' own reason: an
> agent looping on generated keys and removing each one would otherwise grow it for ever.
> A republish **clears** the tombstone, which is the only way the register could
> contradict the board.
>
> **The mitigation is therefore legibility in BOTH directions, and still not a permission
> check.** The remover's id is passed in and **recorded, never compared** — there is no
> branch anywhere that tests it against the publisher, and the day one appears reason 2
> stops being true. The receipt names the key, its size, who had published it, whether
> that session has since exited, and both ceilings it freed; the tombstone names the
> remover to everyone else. The removed value is deliberately **not** echoed in either.
>
> **The empty-value delete stays refused, and that is not a contradiction.** #796
> rejected "an empty publish means delete" because an agent whose own computation
> returned empty would destroy a sibling's note with nothing able to tell the two
> intentions apart. Building a deliberate delete does not weaken that argument — it
> answers the other half of it, since #796's own words were that removal *"should arrive
> as a deliberate gesture with its own name"*. Both now hold.
>
> **A missing key is `ok` with `removed: false`**, not a refusal (#764's ordering applied
> to a mutation), but the flag exists so a receipt can never claim a removal that did not
> happen. The key is **required** in the schema, unlike `blackboard_read`'s — a keyless
> read is the discovery call, while a keyless remove could only mean "clear the board",
> which was deliberately not built. `CHANNEL_VERSION` was **not** bumped, for the reason
> that constant carries: a new word in the vocabulary degrades to one readable "unknown
> request", while the gate is for envelope changes.

> **AS BUILT 2026-09-08 (P2-E11-04, #764) — the two READS are shipped.**
> *(`send_to_session` shipped in #765 — see its as-built note under "Delivery
> policy" below. The blackboard shipped in #796; its note follows this one. This
> sentence read "`send_to_session` and the blackboard are not" until both were
> built, which is how a true line becomes a false one by standing still.)* `list_sessions` landed with
> #762/#763. This item added `get_session_output` and `get_session_diff` as thin
> wrappers over the query core (#761), which owns every cap and every refusal so
> that the composer's `@session` path gets the same answers rather than growing
> a second set.
>
> **Three contract details worth having written down, because each one was a
> decision and not a default:**
>
> - **A bad session reference REFUSES; an empty session does not.** "No such
>   session" and "ambiguous — two sessions share that name" come back as
>   readable `isError` content naming the sessions that do exist, because an
>   agent told that retries usefully. A session that merely has no transcript
>   yet, or a folder that is not a repository, answers `ok` and says so in
>   words. The failure this ordering exists to prevent is an empty success, which
>   an agent reads as "my sibling did nothing" and believes.
> - **Every output answer states that long messages are shortened, whether or
>   not anything was truncated.** `DISPLAY_CAPS` bounds a prose block at 20k
>   characters and a tool result at 4k *inside* the derivation, and the
>   `truncated` flag is unset by those cuts — so a 200 KB test failure arrives as
>   its first 4k and would otherwise read as a complete run.
> - **`CHANNEL_VERSION` stayed at 1** while `BUS_OPS` gained two words. Adding a
>   word to the vocabulary is backwards-compatible by construction (`isBusOp`
>   refuses an unknown op with a reason); the version gate is for a change to the
>   request ENVELOPE, where there is no graceful degradation to fall back on.
>
> `BusHost.answer()` became **async** here — `get_session_diff` shells out to
> git — and the ordering that costs is owned by `answerAndReply`: the idle
> deadline is cleared once a whole request is in hand (a slow `git diff` looks
> exactly like an idle socket, and dropping it would report a busy sibling as an
> unreachable switchboard), and a socket destroyed during the await is noticed
> rather than written to.

**Delivery policy (safety):** `send_to_session` never auto-executes in the target by
default. Incoming messages land in the target's composer as a highlighted "from
@Session" block; the user hits Enter. Per-session toggle: "auto-accept from siblings"
for deliberate pipeline setups. This prevents runaway agent-to-agent loops.

> **AS BUILT 2026-09-10 (P2-E11-05, #765).** The rule is kept by *shape*, not by
> discipline: **main decides, the window only holds.** `sessions/delivery.ts`
> (`SiblingDelivery`) is the only code that can submit a sibling's message, and
> it calls `SessionManager.submitPrompt` from one place, behind the card's own
> flag. The main→renderer push (`sessions:siblingMessage`) carries a message to
> SHOW and has no field that means "send" — a test pins its key set — so no
> renderer bug can promote a hold into a send. The composer sends a held message
> only through the user's own Enter, wrapped in a header saying who wrote it and
> that the user passed it on.
>
> **Four decisions beyond the paragraph above:**
>
> - **Liveness is `exited`, not `status`.** `'done'` is the state machine's word
>   for both a finished turn and a clean exit, so `SessionSummary` gained an
>   `exited` flag from the record's `exitCode`; exited sessions stay listable and
>   readable (#187), and `list_sessions` now says "exited". *(This read "but
>   refuse delivery" until #1634, 2026-12-15 — Dan: "a message to a closed
>   session waits on its card; nothing is sent and nothing resumes by itself.")*
>   An exited (or
>   crashed) session's message is now HELD, not refused: `holdForExited` pushes
>   it through the same `hold` path to the card's inbox, which is keyed by card
>   and persisted, so it outlives the resume that changes the live id and an app
>   restart between. It never reaches `autoSubmitVerdict` — the card's
>   auto-accept switch and #1800's started-by rule do not apply to a session that
>   is not running, so after a resume it still waits for the user's Enter. The
>   receipt carries `exited: true` and the sender is told "exited: your message
>   will wait until the user resumes it", never "delivered"; `list_sessions` says
>   the same after "exited". Same cap of 10, same size limits, same push payload
>   (its key set is unchanged). The ended and suspended card panels say how many
>   are waiting and from whom, with a Discard button. **Fail-open:** an exited
>   session with no card is refused as before, and no window is refused as for
>   a live one.
> - **A card with no session can be a target (issue 2002, 2026-12-17).** After
>   an app restart an ended card has no live id, so the live-only resolver could
>   not name it. `SessionQueries` now takes the card list too:
>   `listTargets` (what `list_sessions` answers) adds one row per card with no
>   session running, keyed by the CARD id with `exited: true, suspended: true`,
>   and `resolveTarget` (what `send_to_session` resolves through) matches a live
>   id, then a card id (a running card's id maps to its live session), then the
>   name across both, refusing a name that fits two of either as ambiguous. Such
>   a row takes `holdForExited` with its own id as the card: the same hold, never
>   auto-sent. `listSessions` and `resolve` stay live-only, so the read tools,
>   `@` mentions, the blackboard and start/close are unchanged; `resolve` only
>   swaps "no session named" for "is not running" when the ref fits such a card.
>   The id spaces stay distinguishable: a card row says `suspended`.
> - **Never silently dropped.** No window → explicit refusal. The window
>   acknowledges each delivery (`sessions:siblingMessageAck`, with whether a
>   composer for that card is mounted); no ack within 8 s → a hedged
>   "handed over, not confirmed", never "not delivered". 8 s < the host's 12 s
>   answer deadline < the child's 15 s slow-tool deadline, so the truest message
>   fires first. A card holds at most 10 waiting messages.
> - **Auto-accept is Direct-transport only** and only when the target is idle,
>   done or working (the stream queues a mid-turn message). A Terminal-mode
>   session, or one waiting on the user, holds the message instead and the
>   sender is told why — main typing a multi-line message plus Enter into a TUI
>   could answer a dialog the user is looking at.
> - **A loop breaker even with the toggle on**: at most 5 automatic sends per
>   target in 10 minutes, then messages wait for a person. The default-off
>   toggle stops loops for everyone who leaves it off; a user who turns it on
>   for both sessions of a pair has built exactly the loop it guards against.
>   `delivery.test.ts` runs two agents that each answer every message they get:
>   one hop with defaults, bounded at 2×5+1 sends with both toggles on.
>
> **What review added, all so the header's "the user reviewed it" stays true:**
> control characters (C0/C1, DEL, bidi overrides) are REFUSED — a terminal
> escape would turn the reviewed Enter into keystrokes nobody saw; a message
> younger than 1 s is not sent by an Enter that was already on its way for the
> user's own prompt; a slash command goes alone; and the header's markers carry
> a reference derived from an id the sender is never told, so a message cannot
> forge an end marker plus a fake "reviewed" header. The Session tab badges the
> waiting count, since the composer is unmounted on the other tabs.

### 5.5 Context transfer between sessions

Premise: a session's "context" is not opaque server state — it is the JSONL transcript
replayed to the model each turn. Context is data on disk we can read. What is NOT
possible: splicing A's transcript into B's live conversation (strict alternating
structure, tool-call pairing, unsupported format). So context transfer = getting A's
content into B's conversation as input, at a chosen fidelity:

- **Level 1 — Excerpt injection.** Drag A's last response / text selection / file into
  B's composer. (Same mechanism as Tier 1 drag-and-drop.) **Unbuilt as of
  2026-09-25, and it inherits Tier 1's scope question rather than being a separate
  gap — read §5.4's Tier 1 as-built note before planning this.** The "last
  response" half effectively shipped as Level 2's context chip, which is a better
  gesture; the text-selection half has no terminal to select in any more.
- **Level 2 — Context package handoff (default).** Drag A's *context chip* onto B →
  switchboard.ai generates a structured handoff (goal, decisions, files touched, current
  state, key snippets) and injects it into B with a `Context from "A" (session)`
  header. *(That header read `Context from @A` until 2026-09-29. #832 measured
  that the CLI resolves any `@word` in a prompt against the RECEIVING session's
  folder, so our own header was attaching or listing whatever `A` named in B —
  the same defect the item fixed everywhere else. The non-`@` form is #798's, for
  #798's reason.)*
  Generation options: (a) ask A's own agent to write the handoff, or (b) one-shot
  headless pass (`claude -p`) over A's transcript. Summarized > raw: full transcripts
  can be 100k+ tokens and would consume B's context window and rate limits.
- **Level 3 — Full context adoption (experimental).** `claude --resume <id>
  --fork-session` starts a NEW session carrying A's entire conversation history.
  Cross-folder variant: spawn in the TARGET folder and fork by id — the CLI resolves
  the conversation across project directories and writes the new transcript into the
  target's own directory. Relies on undocumented storage layout — ship behind an
  "experimental" flag. *(Amended 2026-09-19, P2-E11-12 — see the as-built note.)*

> **AMENDED 2026-09-19 (P2-E11-12, #801) — the cross-folder variant does NOT copy a
> transcript, and this paragraph used to say it did.** The original read *"copy A's
> transcript into the target project's transcript dir, then fork-resume there"*. That
> was a design-time guess made before anyone drove the CLI, and it was the single
> riskiest line in the feature: it would have made switchboard the first code in the
> repo to WRITE into `~/.claude/projects`, a directory the CLI owns.
>
> **Measured instead** (claude **2.1.272**, two probes, `spike/probes/801/`, write-up
> in `spike/findings/e11-801-fork-adoption.md`): `--resume <id> --fork-session
> --session-id <uuid>`, spawned with the cwd set to the TARGET folder, carries the
> source conversation's whole history, leaves the source transcript **byte-identical**
> (sha256, size and mtime), and writes the fork into the **target** folder's project
> directory. No copy, no path construction, nothing written into the CLI's tree.
>
> **The control variant is what settled it.** Cross-folder by absolute `.jsonl` path
> works too — the file form of `--resume` is real, undocumented in `--help`, and has
> its own telemetry entrypoint — but cross-folder by **plain id** works just as well,
> because the CLI's resume resolver carries two cross-directory fallbacks
> (`tengu_resume_worktree_fallback`, `tengu_transcript_id_scan_fallback`). Three ways
> to express it; the one that invents nothing is the one that ships.
>
> **Why `--session-id` is pinned rather than letting the fork mint its own.** Measured
> on the stream transport: `system:init.session_id` comes back as exactly the id we
> passed. The host needs that id to bind the new card — left unpinned, the card's only
> candidate until the id arrives is the SOURCE id, which would bind two cards to one
> transcript (the §5.25 / #484 / #539 failure). Pinning it makes that impossible rather
> than unlikely. The CLI validates it as a UUID and refuses anything else.
>
> **Still same-provider only**, unchanged: transcript formats are not interchangeable,
> and the gate is a `fork` provider capability that only the Claude adapter declares.
> Neither fake declares it — all three adapters register under one provider id, so the
> absence IS the gate.
- **Agent-pulled variant.** Session Bus MCP tool `get_session_context(session,
  detail_level)` lets B's agent request a handoff package mid-task on its own.

Drop-dialog UX: dropping a context chip asks "Inject: last response | summary handoff
| full excerpt…" with token-size estimates shown per option.

**As built (P2-E11-09, #766) — the mechanical generator, and the one heading that
changed.** The fallback rung (a) above shipped FIRST rather than last, for the reason
the ladder itself implies: the canonical trigger is the drained rate-limit window, and
that is precisely when (b) and (c) are unavailable, so the rung that has to exist
anyway is the one worth having first. It is also the only variant that is
deterministic, and therefore the only one whose correctness a test suite can speak to
at all — the package is byte-stable across runs, which no LLM-written variant will
ever be.

Four of the five sections above are honestly mechanical. **"Decisions" is not**, and
the shipped package does not use that heading: recovering *"we chose a named pipe
because HTTP would re-admit the localhost class"* from prose is a language model's
job, and a mechanical extractor printing its best guess under a heading that
confident is the honesty rule broken in the one place it matters most. What ships
instead is the nearest thing that IS a fact — **the user's own later prompts**, which
is where a course correction is actually recorded — under its own name. The
agent-written and `claude -p` variants layer onto the same package shape and are
where a real "Decisions" section comes from.

**Neither of those two variants is built, and neither is filed** (audited
2026-09-25). So Level 2 ships at the deterministic rung only, and the "Generation
options (a)/(b)" sentence above describes one option today. This is the intended
order rather than a slip — the fallback rung had to exist first, and it is the only
one a test suite can hold — but it does mean a handoff currently carries *later
prompts* where a reader of this section would expect *decisions*. Filing either
variant is cheap (the package shape and the injection path both exist); what it
needs first is a judgement on whether an LLM-written handoff is worth the tokens
and the non-determinism, which is a question for whoever has been living with the
mechanical one.

Two further properties, both recorded because a later reader will otherwise assume
the easier thing was done: the package reads **two bounded windows, not the whole
file** — the tail for state, and a small head window for the task statement, which
lives at the opposite end of the transcript and would otherwise be silently replaced
by whatever the user happened to say four hundred turns in; and it reports
**coverage** ("the whole conversation" vs "the most recent part of it") in the
document itself, because a handoff is the worst possible place to describe a blind
spot as a fact about the work. Measured: ~3,100 estimated tokens out of a 7.37 MB
conversation, in 11.2 ms.

**As built (P2-E11-10, #799) — the chip, the dialog, and the seam it rides.** The
gesture ships as §5.5 describes it: a **context chip** in every live card's header
(live only — a package resolves a LIVE id, so a chip on a suspended card would be
a handle on nothing), dragged under its own transfer type onto the composer
dropzone #476 already built. A drop **opens the dialog rather than injecting**,
and a self-drop is refused out loud.

The three fidelities are not invented for the dialog — each is something the #766
package already computes: *last response* is its `state` section, *summary
handoff* is the whole rendered document (**the default**, as §5.5 says), and
*full excerpt* is its `activity` section. **Every size shown is a field copied off
`PackageSection.tokens` / `ContextPackage.tokens`, never recomputed** — the
done-when, and the reason is that a second estimator is a second answer that
drifts the day either side's caps move. The test that pins it hands in a package
whose section estimates are deliberately wrong and asserts the dialog repeats
them, because for a real package a recomputation would agree and the test would
pass by accident.

**One IPC call carries the sizes AND the text of all three options**, from one
build of one package. Sizes-now-text-on-OK was rejected: the source is a LIVE
session, so the second read would happen after however long the user spent
reading, and the estimate they chose from would describe a conversation that had
moved on. Coverage survives into **every** option, not just the whole package —
a single section lifted out carries no `Covers:` line of its own, and an excerpt
that dropped it would walk back exactly the guarantee #766 exists to make.

**Injection rides #765's seam rather than opening a second one.** A chosen block
is parked in the target card's inbox (`lib/sibling-inbox.ts`) — keyed by card,
persisted, pruned at the boot sweep, settle-timed, removed only once a send
resolves, and structurally incapable of submitting, since nothing on the path
calls `submitPrompt`. What it does **not** reuse is `formatSiblingPrompt`'s
header, which says another session sent a message and the user relayed it: the
user went and *fetched* this, and main has already rendered its own header onto
it. A `kind` discriminant tells the two apart; **absent reads as `'sibling'`**,
because every message written before the field existed is sitting in a real
workspace blob without it and a required field would delete them all on the next
launch. Control and invisible characters are **stripped in main** rather than
refused — the refusal exists to teach a sending agent to send plain text, and
here there is no such agent.

**As built (#851, 2026-10-23) — the gesture is no longer drag-only.** #799 shipped
the chip as a `<span draggable>`, so the one step that STARTS a hand-off failed
§5.32's fifth rule ("a drag is never the only way to do something") while every
step after it was keyboard-operable. The chip is now a real `<button draggable>`:
click, Enter or Space opens a *Hand this session's context to…* picker listing
every other RUNNING session in rail order, and the palette's unbound `session.handContext`
opens the same picker on the focused card. The drag is unchanged and still the
mouse's shortcut. Three decisions worth finding again:

- **The keyboard route calls the drop's own function.** A pick records `{target
  card, source live id}` (`lib/context-handoff.ts`), and the target's composer
  hands that id to the same `onContextDrop` a drop calls. So the offer, the
  dialog, the self refusal and the one-at-a-time guard cannot drift, and
  `ContextDropDialog` did not change. What the drop cannot reach is absent from
  the picker: the source (refused out loud), and every suspended, never-started,
  ended or crashed card (no composer, or one under the ended overlay).
- **A pick has to make the composer exist.** A drop can only land on what is on
  screen, but a picked target may be a background tab (only a group's active tab
  is rendered), on its Changes view, or hidden. So the grid switches the target
  to its Session view and focuses it. The composer takes the request when it
  mounts, and the request expires after a few seconds so it cannot open a
  dialog on someone later.
- **One palette entry, not one per target.** Dispatch gets one entry per
  template; this list would be every open session, and the palette already has
  a "Go to" row for each. The entry opens the picker instead.

**As built (P2-E11-11, #800) — the agent-pulled variant, and the vocabulary it did
NOT invent.** `get_session_context(session, detail_level)` ships as the bullet above
describes it, and the interesting decision is what it reuses. `detail_level` is
**the same `CONTEXT_FIDELITIES` the drop dialog speaks** — `state` | `package` |
`excerpt`, defaulting to `package` — rather than a second set of words written for
an agent. The tool is one more door onto the gesture #799 built, not a second
feature that happens to resemble it, so two vocabularies would have been two
declarations of one contract: the day either moved, a tool would refuse a level the
dialog still offered. The tool's `enum` is spread from that constant, and the host
validates against it once, in the query core, where the refusal that names the valid
levels already lives.

Thin to the point of selecting rather than building: `sessionContextFor` calls
#766's generator and then #799's `buildContextOffer`, and every number it returns
is a field copied off the option it chose. **No second generator, no second
estimator, no second rendering of a package.** The coverage statement therefore
survives to the tool output *verbatim* — not because the bus layer repeats it, but
because it travels inside the rendered document and nothing at the tool edge touches
the text.

Two orderings are deliberate and are the parts worth finding again. **The level is
validated before the session is resolved** — inverting this file's usual rule, and
on purpose: the level is a free comparison against three words, while resolving
first would read up to 2 MB of transcript synchronously on main to answer a call
that cannot succeed either way. And **an absent level takes the default while a
present-but-wrong one is refused**; collapsing those would mean an agent that asked
for "full" was handed the default and told nothing, and would go on believing
"full" is a level this tool has.

It is **not** a slow tool (the package is a bounded two-window read, 9–11 ms on a
7.37 MB transcript) but it **is** subject to the per-endpoint in-flight bound —
which is what `sessionContext`'s own doc comment had been reserving for this item,
since a burst of packages is the one traffic shape that could stall the host. No LLM
runs on this path: it serves #766's mechanical extraction, so §8's containment
question ("a cwd is not a sandbox") is not reached and is not answered here.

**Cross-provider handoff (continue elsewhere).** The same premise extends across
vendors: because context is local data — transcript + working tree + git state — a
session can be continued on a *different provider's* CLI (Claude ⇄ Codex ⇄ Gemini),
the canonical trigger being "my 5-hour window drained mid-task; pick it up in
ChatGPT/Gemini instead of waiting." What can NEVER cross: server-side session
state, Level-3 fork-resume (transcript formats are not interchangeable — L3 is
same-provider only), and whatever model understanding the handoff doc fails to
capture. What crosses fine: everything Level 2 packages — and the biggest piece
travels for free, because the target session spawns in the same project folder
and inherits the working tree and git history untouched.

- **Provider-neutral handoff doc.** The Level-2 package rendered as plain
  markdown (goal, decisions so far, current state, next step, files touched),
  injected as the target CLI's opening prompt via its adapter (§5.3).
- **The generator problem.** The natural summarizer (A's own agent, or `claude
  -p` over A's transcript) is exactly what's unavailable in the rate-limit
  scenario. Fallback ladder: (a) mechanical extraction from the JSONL — task
  statement, todo/plan state, files touched from tool calls; no LLM required;
  (b) export the transcript to readable markdown and let the *target* model
  brief itself ("read handoff-transcript.md, summarize where things stand,
  continue"); (c) when the handoff is voluntary rather than forced (provider
  still available), ask A to write its own briefing — highest fidelity.
- **Impedance mismatches, stated not hidden.** Instruction files (CLAUDE.md vs
  AGENTS.md) follow each CLI's own convention — the adapter knows the target's;
  MCP servers, permissions, and hooks do not transfer (the target session gets
  its own via its adapter). The handoff doc lists what the target won't have.
- **Trigger UX.** Manual: drop A's context chip onto a new-session target of
  another provider. Suggested: when usage tracking (§5.13) sees the window
  drained, A's session card offers "Continue in <provider> →". Hand-back on
  window reset is the same gesture in reverse — the interim session's context
  chip drops back onto a resumed A.
- **Honesty rule.** The UI presents this as a *briefed continuation*, never a
  resumption — the target knows only what the handoff carries. Lossiness is
  accepted; the alternative in the trigger scenario is hours of stall.

Litmus (PHILOSOPHY §4): user-triggered or event-suggested only (calm check);
degrades to raw transcript export or plain copy-paste (fail-open, escape hatch);
drives each CLI exactly as shipped (host check). See OQ #16 for what needs
empirical validation.

**As built (E40 item 12, #1295, 2026-10-16) — rung (a) of the ladder ships as the
AI-switch briefing.** The trigger is the AI chip (E40 item 11), not a chip drop: the
first time a card switches to an AI, that AI's opening prompt is the Level-2 package
rendered for it (`sessions/ai-briefing.ts`). It is mechanical, deterministic and
model-free, and its headings are the package's own. "Decisions so far" is still
"What the user asked for along the way", for the reason the #766 note above gives.
Two pieces were added: a **Next step** (the open todo, else the user's last ask) and
**What does not carry over**. That section carries the instruction-file line, from
each provider's new `instructionFiles` capability: Claude `CLAUDE.md`, Codex
`AGENTS.md` (measured), anything else "not known". It also says that MCP servers,
permissions, hooks and the other AI's memory stay behind. The honesty rule is stated
twice: to the model ("a briefed continuation, not a resume") and on the divider
("handed a summary of N turns"). The source differs by direction. Leaving Claude
reads its JSONL. Leaving an ACP agent reads the Feed's own blocks, taken at the
switch, because there is no transcript to read. Both are normalised into one
intermediate before rendering. Rungs (b) and (c) are not built. Design record §6
"As built, item 12".

**As built (issue 2347, 2026-12-29): any AI, one reader.** Until here everything that asks
about a session, but for the switch above, read Claude's transcript, and for a Codex session
answered "the whole conversation" over nothing. Now:

- **`SessionQueries` reads the transcript where there is one and the session's Feed where
  there is not** (`feedOf`), through the switch's `materialFromBlocks`. So `Hand to the PM…`,
  Dispatch, the context chip, `@Name`, `get_session_context` and `get_session_output` all have
  it, for every AI, and none of them asks which AI it is. The question is whether there is
  anything to read.
- **The Feed says what is missing in front of it** (`StreamFeed.read`): `opening` while the
  engine still sends the conversation it was started to go on with, `lost` when it opened
  another one instead, `cut` when a replay did not reach the beginning. `opening` is read as
  *unreadable*: a part of a replay looks like the whole.
- **Two more answers to "what does it cover"**, for every AI: `since-start` (the AI could not
  reopen the conversation) and `one-ai` (the card has said something with another AI too; from
  the card's switches, so a card moved before its first message is *whole*). A full Feed
  (1,000 blocks) and a compaction are `recent`. In all but *whole* the first prompt is not
  called the Goal unless it is known to be the first.
- **What the user did not say stays so.** A message marked "Not sent" (issue 2155) is never a
  goal, an instruction or own words; in the activity it is marked. A briefing the app sent at
  a switch is named, not copied. A message cut at the Feed's 20,000 characters is counted
  under "Left out", and attached work whose end was cut off is not taken for the user's words.
- **The limits are the package's own.** Nothing is read from disk, and a tool's output is cut
  to the package's 600 characters. The Feed keeps 30 to-do items; a list that long says so.
- **What the AI did is read off the whole call** (`acp-events.ts`). A call names every file in
  its `locations` and its diffs (Codex puts a whole patch in one call), except the hits of a
  search. What a command printed comes in pieces (`terminal_output_delta`) and is put
  together; its end is kept, and a cut is said in the text itself. A title is one short line.
- **The app's own lines on a card are not the AI's words.** A notice is marked `fromApp`,
  with its kind. A `note` ("cannot reopen a previous conversation") is on the card only. A
  `turn-failed` ("reported an error: …", a usage limit) is in every hand-over, headed
  "Switchboard, not the AI", and is where the session left off until it goes on. When the AI did not open (`open-failed`), the asker gets the words the
  card already shows, and is not told to ask again. A reply read before it is finished says
  that the session is still answering.
- **A sleeping worker session on such an AI cannot be read** (issue 2377): its Feed went with
  its process. It is *unreadable*, and every answer says that it is asleep and can be read
  once it is awake. One with a transcript is read as before.
- **A Terminal session of an AI without a transcript** has no record the app can read, and is
  unreadable. Adopting a conversation (Level 3) stays Claude to Claude.

### 5.6 Agent watcher windows

When a Claude session spawns a subagent (Task tool), its activity is written to
its own transcript file, `<uuid>/subagents/agent-<id>.jsonl`, beside the
parent's — not into the parent's transcript (corrected 2026-09-15, #807; see
§5.13) — and `SubagentStop` hooks fire on completion.

- Sidebar shows a nested entry under the parent session while a subagent runs.
- If "watcher windows" is enabled (global + per-session toggle), a mini panel/floating
  window opens: read-only live rendering of the subagent's transcript (name, current
  tool call, streamed output tail).
- On completion: auto-close after a linger delay, or stay pinned if the user
  interacted with it / toggled pin. Configurable: `auto-close | linger 10s | pin`.
- Watchers are strictly read-only in v1 (subagents are not interactive surfaces).

### 5.7 Git / IDE panes

- **GitService** shells out to the system `git` (portable, avoids native-binding pain;
  simple-git or hand-rolled). Parses status/diff into structured models.
- **File tree** per session with VCS decorations (modified/added/untracked badges).
- **Diff viewer**: Monaco diff editor (same component VS Code uses) — side-by-side and
  inline modes, per-file and all-changes views.
- **Worktree flows** *(amended 2026-11-22 for E42, #1636)*: a **project** (one repo)
  makes worktrees with our own `git worktree add --no-track` (new branch from a base
  ref, or an existing branch; the base is the project's own setting when it names a
  branch that exists, `develop` meaning `origin/develop`, else origin's default; a
  remote base is fetched first, fail-open, #1709; that one branch from its own remote,
  into an explicit `refs/remotes/<remote>/<branch>` so a single-branch clone's base moves
  too, and the PR target is the base without its remote's name, #1723), in one app-managed folder **outside** the repo
  (`~/switchboard-worktrees/<repo>/<branch>` by default, changeable app-wide and per
  project), built in the background with per-project copy / share-by-link (git-ignored
  folders only, junctions on Windows, unlinked before any delete) / setup steps, then a
  session starts in it (#1506). A skipped step is a note, kept until dismissed and drawn
  on the worktree it is about (its box, or its worker's row under a PM session), and once
  on the project's header when two or more worktrees say the same; a build has a card of
  its own only while it runs, when it failed, or when its worktree is not drawn (issue
  2175). Not the CLI's `--worktree` flag: measured in
  `spike/findings/1506-cli-worktree-flag.md` (it always lands inside the repo, offers no
  named base, and exists only once the session has started). A plain session in a
  checkout another live session uses asks "new worktree or share", never creating one
  silently. **A PR is the merge** (pushed and opened through `gh`); local merge only
  for repos with no remote (#1638). **Update from main is a merge, not a rebase**
  (`spike/findings/1638-parallel-branch-conflicts.md`: the branch is usually pushed
  with a PR open, and a rebase would force-push it); conflicts leave the folder
  mid-merge, are listed, and are handed to the worktree's session or the user, never
  resolved silently. **The figures and git's cost** (issue 2376, 2026-12-28): the whole app
  runs at most 6 git reads at once, 4 of them at most for these figures, and one process holds
  one place, so reads cannot lock each other out (`git-gate.ts`). A step the user asked for
  goes past them, with the reads it needs, and a read for what is on screen (a diff, the box
  before a removal) is the first in line. A folder has at most two `git status` alive, which
  have no time limit, so one on a dead drive cannot pile them up; nothing else waits for them.
  Each git of the figures has a limit, and all of them together have none: where one git takes
  seconds the figures come late, and they do come. The figures are read once at a time per project,
  after a turn only for that session's project, and a window that gets the focus does not read
  again what is under 10 s old but a little later (`project-reads.ts`). **Removal** refuses
  uncommitted work unless insisted on, keeps a
  branch not merged (no merged PR) by default, refuses if a different checkout sits at
  the path, closes the worktree's sessions first and unlinks shared folders before any
  delete. **Links committed in the repository** (issue 2181) come out too, and git would
  call them deleted, so it is given a COPY of the worktree's index in which those paths,
  each compared with its blob first, are marked skip-worktree: git still makes its own
  last check, and `--force` is not used. That one command runs with
  `core.sparseCheckout` on, so that git takes the mark off any of those paths that is on
  disk again (git 2.36 or newer; an older one is not asked, and the refusal says so). Files
  hidden with `--assume-unchanged` or `--skip-worktree` are compared with their blobs, because
  `git status` is silent about them. **No fixed time limit** (issue 2184): git is
  stopped only when nothing that was in the folder has gone for 180 s (each entry counts
  once, so neither a folder that is gone nor a program busy in it goes on counting), with
  its whole process tree, and no link goes back until all of it has ended. **Half-removed** (issue 2184) is
  a folder without `.git` that git's own record (the admin folder's `gitdir`) still
  points at: it stays on the card, and Remove shows what is left, takes links
  out, deletes what was shown and has git drop that one record; anything new or changed
  since (every file's size and time, every link's target) stops it before the first
  deletion, and is asked about again. Each file is compared once more right before its own
  deletion: a change seen then stops it there and that file is kept, but what went before it is gone. A folder git has no record of
  is not touched. Conversations always stay in History (the CLI resumes by id from any folder:
  `spike/findings/1638-transcripts-after-removal.md`), so the mockup's "keep in
  History" box became a sentence. **Reopening one from History in another folder**
  (#1643): a row whose folder is gone is marked, and picking it asks where — the
  project's main folder when the gone folder sat in the repo or in the project's
  worktree folder, else a folder the user picks. The card records the folder its
  conversation is **filed under** (`filedUnder`, beside the start and work folders of
  #1616), so the resume check and the transcript watch keep looking there; the CLI
  appends to the original file (`spike/findings/1638-transcripts-after-removal.md`).
  **A row's folder is where the conversation is FILED** (#1647), not only the
  transcript head's `cwd`: when the file sits under another folder's slug (the CLI
  moved it on EnterWorktree), a bounded tail read takes the newest `relocatedCwd` /
  `worktreePath` / `cwd` whose slug is that directory, so a conversation left in a
  removed worktree is marked and reopened like any other. The card shows ahead/behind and lines changed per worktree.
  **Each worktree's pull request** (issue 1667) is one quiet grey label on its row
  (no PR / draft / open / merged / closed, a dot for unpushed commits; a click opens
  the PR through the house external-link path, only for an https GitHub PR URL):
  one read-only `gh pr list` per repo, its own channel (`projects:worktreePrs`) so
  it never holds the stats back, time-boxed to 10 s and reused for 60 s, asked on
  start, focus and after a finish action, never polled. No `gh`, signed out, slow
  or no remote: no label, no error. A merged or closed PR counts only when its head is
  the branch's tip (a reused branch name otherwise), and a branch only a fork has a PR
  for gets no label: never a wrong one.
  **A worktree the AI enters by itself** (Claude's own `EnterWorktree` /
  `ExitWorktree`, #1616) is followed, never driven: the tool result moves the card's
  *work folder* (stored beside, not instead of, the folder it starts in), which the
  Changes / history / diff views, the header and the project section read; one quiet
  Feed line marks each move. Measured (`spike/findings/1616-enter-worktree.md`): the CLI
  moves the transcript into the worktree's project directory and puts a resumed session
  back in the worktree itself, so the resume check looks under the work folder as well
  as the start folder, and the transcript watch follows the moved file.
- **Cross-session diff awareness** (via Session Bus): warn when two sessions have
  uncommitted changes touching the same files in the same repo.
- **Editable diff + commit-from-diff** (table-stakes: Crystal shipped it): edit
  directly in the Monaco diff pane and commit from there.
- **One-click squash-merge to main and update-from-main** per session (table-stakes
  across Crystal / Claude Squad / Conductor / parallel-code).
- **Cross-session review dashboard** (differentiator — verified absent in all
  competitors; Conductor explicitly reviews "one workspace at a time"): a single
  surface listing every session's pending diff, ranked by readiness, for batch
  review-and-merge flows.
- **Worktree isolation caveat**: worktrees separate directories, not resources —
  no protection for shared ports, dev databases, or .env collisions. Surface
  port/resource conflicts between sessions as Feed warnings.
  **As built (#1507, 2026-11-22):** a `clash` line in the Session view's Feed
  of the session that made the clash, once per pair of live sessions per
  resource (`main/sessions/resource-clash.ts`). Signals: a shell result saying
  a port is in use (reported only when another live session claims it), two
  servers started on one port (`PORT=` / `--port` commands, "listening on"
  output), and the same `PORT`/`*_PORT` or the same LOCAL database URL in two
  DIFFERENT folders of ONE repository's dotenv files (read at start and on a
  move, 64 KB cap). A run claim is believed for 30 minutes; commands that only
  look at text (`cat`, `grep`, `echo`, …) claim nothing.
  Warn only: nothing blocked, killed or edited. The same-tree warning stays the
  @Name brief check (#1098); sessions sharing a folder chose to.

> **As built (audited 2026-09-25), and THREE OF THESE BULLETS ARE IN NO PHASE AT
> ALL.** That is the finding worth recording: they are not late, they were never
> scheduled, and §8 does not mention them — so no amount of working the queue
> would ever have reached them.
>
> Shipped: **GitService** shelling out to the system `git` (P1-E5) and the
> **Monaco diff viewer** with side-by-side/inline as a per-workspace choice
> (#532).
>
> **⚠️ CORRECTED 2026-10-02 — THIS NOTE CLAIMED A FEATURE THAT DOES NOT EXIST,
> AND THE AUDIT IS NOT WHAT CAUGHT IT.** The 2026-09-25 line above read "…and the
> **History** tab's read-only log." There is no `git log` anywhere in the
> codebase: `GitService` is `root()` / `status()` / `diff()` / `fileVersions()`,
> and the History tab is `enabled: () => false, render: () => null` in
> `extensibility/panels.tsx`. **The owner found it by opening the app** — *"the
> History tab's not working"* — six days after an audit whose entire purpose was
> to separate shipped from unfiled. `docs/plans/06-phase-3-ide.md`'s E24 then
> inherited the error verbatim. The lesson is the audit's own: a claim written
> from the plan rather than from the code is indistinguishable from a shipped
> feature in any count, and only using the thing tells them apart. The log and
> the History tab are now **E24 Git v2 items 1 and 2**
> (`docs/plans/e24-git-v2-design.md` §4).
>
> **✅ AND THEY SHIPPED, ALONG WITH THE WHOLE OF E24's LAYERS 1 AND 2 — all
> fifteen items, merged 2026-10-02 (PR #1053, `7c4eeb5`; #1038–#1052 closed).**
> ⚠️ **Not released** — the version bump is manual.
>
> This section's as-built is therefore now: `GitService` with **`log`,
> `commitFiles`, `fileVersionsAt`, `hunks`** beside the original four, plus the
> **write half** (`stage`, `unstage`, `discard`, `commit`, `applyPatch`, `fetch`,
> `pull`, `push`, `checkout`, `createBranch`) on a new **`git.write`** capability.
> On screen: the **History tab** with a real commit graph; commit detail opening a
> diff **at that commit**; the **`gitdiff-` panel family** with pop-out; the
> Changes tab as a **source-control sidebar** (resource groups, per-file `+/−`, a
> filter, branch/ahead-behind, a totals bar); a **folder tree** with single-child
> folders compressed; **every change in one scroll**; **per-file history**; the
> **VCS decorations** this bullet is about — from ONE shared status, so the Files
> and Changes tabs cannot disagree; and the write verbs including a **commit box**
> and **fetch / pull / push / branch**.
>
> **The prefix is `gitdiff-`, not `diff-`**: that one was already taken by #504's
> relocated Changes tab, which the design record did not know and which only
> surfaced when the panel family was built. Recorded here because a prefix is a
> contract.
>
> **EDITABLE DIFF IS STILL IN NO PHASE, AND THAT IS NOW A DECISION RATHER THAN AN
> OMISSION** (design record §6, the owner's call): hunk staging covers the need it
> was listed for. What shipped is whole-**hunk** staging; **line-level** selection
> is **#1056**, filed because it was built and then measured putting the *wrong
> content* in the index while `git apply` accepted the patch.
>
> **✅ LINE-LEVEL STAGING SHIPPED (#1056) ON THE MECHANISM THAT ISSUE NAMED:** one
> zero-context hunk per picked line, applied with `apply --cached --unidiff-zero`
> (`shared/git-line-patch.ts`), with the index content read back from real git in
> the tests. On screen it is a ▸ per part in the parts list, tick boxes on the
> changed lines, and one **Stage N lines** button for picks across the whole
> file. Two decisions in it: the k-th added line of a block is placed after the
> k-th removed line (git's pairing, which gives both the issue's example and its
> mirror), and a selection that would add text after a newline-less last line is
> refused, because git accepts it and joins the lines. Because a zero-context
> patch cannot notice that it is stale, the picks are only sent when a fresh read
> of the diff matches the one they were made on. **Unstaging lines is not
> offered**: the parts list only reads unstaged changes, and whole-hunk
> unstaging has no surface either.
>
> **Layer 3 — worktree create/merge-back, squash-merge, cross-session conflict
> warnings — is untouched and still gated on the OQ #9 spike**, as scoped.
>
> Scheduled, Phase 3 (§8): the **file tree** with VCS decorations (as one epic
> with document viewer v2 — they are the same surface), **worktree create /
> merge-back flows**, **cross-session same-repo conflict warnings**, and the
> **cross-session review dashboard**.
>
> **AMENDED 2026-09-30 (#521 layer 2): the file tree's read-only half shipped
> early, in Phase 2, because the owner asked for it while dogfooding** — *"I
> thought we would have another tab called Files that showed the current folder
> and the files in it."* It is the **Files** tab (§5.35): the session's folder,
> expanded one level at a time, click a file to open it in the §5.30 viewer. What
> is still Phase 3 is the half this bullet is actually about — **the VCS
> decorations**. The tree paints no modified/added/untracked badges, and wiring
> `GitFileStatus` into its rows is the remaining work, not a rewrite of the
> tree.
>
> **Unscheduled, and two of the three are flagged in this very section as
> table-stakes that competitors already ship:**
>
> - **Editable diff + commit-from-diff** — "table-stakes: Crystal shipped it".
>   The diff pane is read-only and there is no commit path anywhere in the app.
> - **One-click squash-merge to main + update-from-main** — "table-stakes across
>   Crystal / Claude Squad / Conductor / parallel-code". Neither exists.
> - **Port/resource conflict Feed warnings** — the mitigation the isolation caveat
>   directly above promises. No detector, no event.
>
> The first two are the ones to weigh deliberately: they are the *write* half of
> the git story, and everything shipped so far is the read half. They also sit
> next to the worktree flows in Phase 3 and would be cheaper planned with them
> than bolted on after — the same argument §8 already makes for the file tree.
> The third is small and belongs with the worktree work for the same reason.
>
> **WEIGHED 2026-10-02 (E24 Git v2, `docs/plans/e24-git-v2-design.md` §6).** The
> write half is now scoped and being built — stage/unstage/discard, one commit
> path, hunk + selection staging, branch/sync. **Editable diff stays listed here
> and stays unbuilt, deliberately:** hunk and selection staging cover most of
> what it is for, and an editable working-tree pane means owning the case where a
> live agent writes the same file mid-edit (file-watch reconciliation, a dirty
> indicator, a both-sides-changed policy). Real complexity for a narrow win, and
> a decision that deserves its own evidence rather than being carried along
> inside a fifteen-item epic. Squash-merge and the conflict warnings remain
> layer 3, behind the OQ #9 spike.
>
> **ADDED 2026-12-15 (issue 1615): submodules expand in the Changes tab, and the
> #776 config guard goes with them.** A changed submodule was one gitlink row
> with a blank diff; it now expands, on demand, to the files changed inside it,
> a "pointer moved" note, or a quiet line (not checked out / could not be read).
> Read-only: stage, discard, hunks and history are absent on files inside,
> because each runs in the superproject. The guard rules for this read, which
> any later submodule work must keep:
>
> - **A submodule is untrusted content.** The path the renderer names is a claim:
>   it is read only if the superproject's INDEX records a gitlink there (the
>   same `ls-files --stage` source `submoduleConfig` uses) and its real path,
>   links resolved, stays inside the folder. git must also agree the
>   submodule's top level is that folder, so a broken `.git` or a hostile
>   `core.worktree` cannot make it answer for another tree.
> - **The same guard, rooted at the submodule.** `guardEnv(submodule)` enumerates
>   its own config and its nested submodules' and neutralises repo-authored
>   filter drivers; `guardArgs` (fsmonitor off, empty absolute hooks path,
>   literal pathspecs) rides on every invocation; `--numstat` runs
>   `--no-ext-diff --no-textconv`. No `git submodule` command and no
>   `--recurse-submodules`, so nothing `.gitmodules` names is ever reached. The
>   #776 test block arms each vector (filter, include.path, fsmonitor,
>   post-index-change hook, diff.external, textconv) inside a submodule, with a
>   control.
> - **Bounded and fail-open.** One 5 s budget for the whole read, git killed past
>   it; nothing runs until a row is expanded, so a project without submodules
>   pays nothing and the superproject's list never waits on one.
> - **Nested submodules are shown, not opened** (one level). A file's diff is
>   routed to the submodule's own repository for its committed side, one level
>   only, for the same reason.
> - **The all-changes panel does not include files inside submodules**; the
>   manual says so.
>
> **ADDED 2026-12-17 (issue 2000): three leftovers.** A submodule in a merge
> conflict is a submodule row too (its `u` line carries the same `<sub>`
> field), in the Merge group, tagged "submodule · conflict", and it opens to
> the commit each side records. A group discard leaves submodules out and its
> confirm names them; main refuses a discard naming a gitlink, as it refuses a
> conflict, because with the user's `submodule.recurse=true` a plain `restore`
> checks the submodule out at the recorded commit (measured, git 2.51). The
> per-diff ancestor-folder probe was measured at about 0.4 ms per diff on a
> 1000-file change list in a repository with no submodules, against 114 ms or
> more for the diff itself, and accepted.

### 5.8 Attention-driven layout

Sessions expose a status machine (`working | needs-input | needs-permission | idle |
done | crashed`) fed by hooks + transcript events. The layout engine reacts to it:

> **WHAT THE STATES ARE CALLED ON SCREEN *(amended 2026-10-18, Dan, #1351)*.**
> His words: *"If an AI session stops and it's waiting on me for anything — a
> gate, a question, an approval — I want it to say it's waiting for me. It
> should not say 'calm' or 'done'."* The status machine above is unchanged;
> what a person READS changed, on the tab, the Sessions list row, the strip
> pill and the card header's pill alike (§5.11: one word per state):
> `needs-permission` → **approval** (the list adds the time left, `approval ·
> <5m`), `needs-input` → **question**, `done` → **waiting** (`waiting for you`
> in the list), `idle` → **calm**. A Direct session's question is held as a
> `can_use_tool` request and so carries `needs-permission`; the renderer
> tells it apart by the held request's tool and calls it a **question**.
> **`idle` is "calm", not "waiting"**, because `done` is sticky in the state
> machine — from it only a new prompt or new output moves a session — so
> `idle` in practice means no turn has run yet (start, resume, a `/clear`
> before anything ran). The three waiting states are painted the same way on
> every surface (treatment A): a 15% wash in the state's colour, an edge in it,
> the word after the name, and the ring in it — never colour alone. `done`
> moved from the green ramp position to a new **`waiting` gold** (hue 72°,
> outside the 20–70° band §5.20 reserves for "needs you", so it reads calmer
> than an approval). The wash follows the STATE; the lit treatment (bold
> name, 4px bar) still follows the count, so "N need you" is still exactly N
> lit rows. A group's header (the list's and the strip's) says what is inside
> it by state — `1 approval · 2 waiting` (a crash is its own part, `1
> crashed`, after a question), else `N working`, else `calm` — in place of "N
> need you / N finished"; the footer and strip totals still count the Events
> list. A card whose process closed cleanly says **ended** in its header, not
> the "waiting" its leftover `done` would read as. The tab's ring now spins
> while working, like every other surface's.
>
> **`ended` on every surface *(amended 2026-10-20, #1362)*.** The header was
> the only surface that knew: the tab, the list row and the strip pill read the
> leftover `done` as **waiting**. `ended` is now a CARD status beside
> `suspended` — a fact about the process, never a state the machine transitions
> to — and `sessions:cards` reports it for a card whose live session's process
> has exited and that the state machine did not call `crashed`. So `idle` →
> **calm**, and the process gone → **ended**: neutral ramp, no wash, the word
> quietly on the tab, the row and the pill, never counted as **waiting** in a
> group's roll-up. The feed may still light it (a turn it finished and
> nobody has looked at) — the lit treatment stays the count's, drawn in the
> neutral ramp. An exit after a finished turn is `ended` whatever its code (the
> state machine calls it a wind-down; the panel still reports the code); an
> exit mid-turn with a nonzero code is **crashed**, as before. A card restored
> with no live process reads **suspended**.
>
> **Selection outranks waiting; waiting is a word *(amended 2026-10-21, Dan,
> #1405 — his options A + D from the mockup)*.** This amends the sentence
> above that reads "The three waiting states are painted the same way on every
> surface (treatment A): a 15% wash in the state's colour, an edge in it, the
> word after the name, and the ring in it — never colour alone." On a tab,
> that wash REPLACED the open tab's identity wash, so two waiting tabs in one group were
> the same gold box and nothing showed which one the pane below belonged to:
> Dan typed into the wrong session. His rule: *knowing which tab is selected
> matters more than knowing which tabs are waiting* — a wrong guess about
> selection sends text to the wrong session; a missed waiting marker only
> delays a reply. So a single session's **tab, list row and strip pill no
> longer wash for waiting**: the state is the word (in its ink) and, on a row
> or pill, the edge bar in its hue. The fill belongs to selection alone. The
> open tab keeps the identity wash, which is the card header's colour, and
> gains a 3px bar along its top: `--link` in the focused group (the same blue
> as its frame), `--muted` in the others. Unselected tabs stay plain and
> `--muted`. A tab's state word sits on its own `--panel2` field, invisible on
> the strip, because on the identity wash the state inks measured under AA
> for some accents. A GROUP's summary still washes: it speaks for several
> sessions and is never one of two look-alikes you pick between. **And the
> pane says whose it is:** the card header (live, suspended and ended alike)
> starts with the session's name in bold, before the task label — reversing
> the 2026-09-21 "no name in the header, the tab says it" call (#905) — and the
> message box's placeholder is **Message <name>…**, with the name cut to 40
> characters; its accessible name keeps the full name and the Enter /
> Shift+Enter hint.
>
> **Click "waiting" to dismiss it; one kind of "seen" *(amended 2026-10-22,
> Dan, #1413)*.** Looking at a finished session (`lib/seen`: going to it,
> touching its card, or it finishing in front of you) acknowledges its `done`
> in the feed, so it leaves **N finished**, but the record stays `done`
> and every surface read `done` as **waiting**: the word, the gold ring and the
> group's "N waiting" stayed until the next prompt. Now the **waiting** word is
> a click target on the tab, the card header's pill, the list row and the strip
> pill, and a click **dismisses** it. The dismissal is a RENDERER-SIDE
> acknowledgement, not a status change in main: the store keeps, per card, the
> `at` of the finished turn the user dismissed (`waitDismissed`), and
> `shownStatus` paints a dismissed `done` as `idle` (calm: no word, neutral
> ring), so every surface and every group roll-up reads one derived value, and
> **N finished** drops on the same click. The entry is dropped the moment that
> turn is over (the card's status leaves `done`, or the feed carries a
> different finished turn), so the next finished turn is **waiting** again.
> **One mechanism:** the word, **Mark as seen** and the **N finished** button
> are the same action (`dismissWaiting`: the feed's acknowledgement plus the
> dismissal); the menu offers **Mark as seen** whenever there is a finished
> count or a waiting word to clear. **Looking is not dismissing** (Dan's call
> on the issue's open question): selecting a waiting tab, `Ctrl+Space` or
> typing in its card still clears the finished count, exactly as before, and
> leaves **waiting**, because a session that finished while in front of you
> would otherwise never say "waiting" at all. The `seen` watch therefore still
> calls the acknowledgement alone (`markSeen`), never `dismissWaiting`.
> **Only `done` is dismissable:** an **approval** or a **question** is a
> session that is really blocked, so its word is not a button, and the rule
> above that a dismissed Events entry leaves such a word coloured stands (since
> issue 2341 it leaves the session counted as well). The
> tab's word and the header pill are real buttons ("Dismiss waiting on
> <session>"); on the list row and the strip pill the word sits inside the
> row's own button, so it is marked `data-dismiss-waiting` and the row's click
> handles it (a click there dismisses and does not open the session); the
> keyboard route there is the menu's **Mark as seen**. The live region says the
> group's new roll-up. **Not persisted:** "waiting" itself does not survive a
> restart (a relaunched card is `suspended`, and the feed is in main's
> memory), and a dismissal survives tab switches and popouts because a popout
> is a second document of the same renderer and store.
>
> **The layout rules read the same derived value *(amended 2026-10-23, Dan,
> #1427)*.** The amendment above made a dismissed `done` calm on every
> surface, but the layout modes still read the raw status: queue mode kept a
> dismissed session expanded, focus mode's "never fold a session that needs
> you" exemption spared it. Dan's call: dismissing releases it from those
> rules too. `layoutCards` reads `shownStatus` like every other surface, and
> the reactive layout pass re-runs on a dismissal; `cardWaitsOnHuman`, the
> submit policy's "needs a human" test, reads the same value so the two
> cannot disagree. The next finished turn re-arms it, so the card is held up
> again.

- **Auto-minimize on submit** (per-session toggle): submitting a prompt collapses the
  card to a slim status strip; it restores automatically on `Stop` (done) or
  `Notification` (needs human).
- **Attention queue**: sessions needing a human line up in order; a global hotkey
  (e.g. Ctrl+Space) jumps to the next one — inbox-zero for agents. With 7–8 sessions
  this is the primary workflow, not the grid.
- **Layout modes** (per workspace): `grid` (all visible) · `focus` (one large + live
  thumbnails) · `queue` (only attention-needing sessions expanded).
- Keyboard-first: Ctrl+1..9 jump to session N; every mouse flow has a key path.
- **Idle collapse** (validated: i3 tabbed layouts; Claude Code agent-teams panel):
  idle sessions collapse to compact rows; more than ~3 idle aggregate into a single
  "N idle sessions" row. Working / errored / currently-focused sessions always keep
  their own row.
- **Urgency strip** (i3 urgency-hint pattern): a persistent global strip showing
  every session's urgency state at a glance, visible regardless of layout mode.

  > **REMOVED, with the collapsed strip and the "N idle sessions" fold above
  > *(amended 2026-10-08, Dan, #1164)*.** His words, after the sessions list
  > gained a second placement across the top (#1143): *"The two rows that you
  > remove when you put the sessions at the top, I want them completely removed.
  > We no longer want them, and we no longer need them to exist."* Both rows are
  > gone in every placement. **The Sessions list — the rail on the left, or the
  > strip across the top — is now the one place sessions are listed, and it
  > carries what the two rows said:** who needs you (the lit row or pill, and
  > the one "N need you" total); which sessions are folded away (a dashed edge
  > on the row or pill, collapsed and hidden alike — the list no longer tells
  > those two rungs apart); and the session the last jump landed on (an outline
  > for the beat described under "Delayed urgency reset" below, which the app
  > shell now times itself rather than whichever row happened to be on screen).
  > Wherever this section still says "lamp" or "collapsed strip", read "the
  > session's row or pill in the Sessions list". **Given up on purpose:** with
  > the list put away (`Ctrl+B`) nothing in the main area lists sessions or says
  > how many need you — the status bar's count remains (the Events drawer did
  > too, until issue 2334) —
  > and idle sessions no longer aggregate; each folded-away session keeps its
  > own entry. "Visible regardless of layout mode" is therefore no longer a
  > promise this app makes.
- **The queue is a persistent ordered work list**, not fire-and-forget toasts —
  distinguishing needs-permission / needs-input / completed-unreviewed / errored.
  Research (2026-07) verified no competitor ships a persistent prioritized queue;
  they ship push notifications (Crystal) or a permission-only inbox (octomux).
  Persistence + the completed-unreviewed state is a core differentiator.
- **Batch permission handling** (octomux pattern): similar pending permission
  prompts across sessions can be grouped and answered once.
- **Presentation ladder** (per session): `expanded → collapsed strip → tabbed →
  hidden`. Hidden = removed from the workspace entirely; the session exists only
  in the sidebar, urgency lamps, and event feed. Reveal triggers: needs-attention
  (permission / input / done) or user click anywhere (sidebar, event, lamp).
  Reveal restores the session to exactly where it was (dock slot or its monitor).
- **Presentation policy setting**: `always-visible | auto-collapse | auto-hide` —
  global default + per-group and per-session overrides. **DEFAULT is
  always-visible** *(amended 2026-08-04, Dan, after dogfooding P2-E9-06 / PR
  #198; the original default was auto-collapse)*: nothing minimizes unasked,
  because under auto-collapse you cannot watch your first turn stream in the card
  you submitted from — the same intuitive-first litmus the earlier parenthetical
  applied to auto-hide, one rung higher. **auto-collapse and auto-hide are
  opt-in**, one click of the titlebar chip away for the many-sessions workflow
  they suit.

  > **auto-hide is REMOVED *(amended 2026-10-17, Dan, #1276)*.** The setting is
  > now `always-visible | auto-collapse`. Asked what auto-hide was for, then
  > told, his words were: *"Let's get rid of that feature all together. We do
  > not want it."* Three dogfood reports traced to it (#1210, and #1276 twice,
  > the last on a Codex session). Each time the card he had just typed into
  > left the screen within milliseconds of Enter, and a first prompt was not
  > exempt. He had never chosen it on purpose: the chip cycled through three
  > states, so two stray clicks were enough. A stored `auto-hide` now reads as
  > the default (`always-visible`, not `auto-collapse`, so nothing moves that
  > he did not ask to move). **No submit can send a card to `hidden`.** The
  > hidden RUNG is untouched: hiding a session by hand is the user asking,
  > which is the whole difference. Do not reintroduce a policy that hides
  > the card being typed into.

  > **A prompt typed into a turn that is still running does not fold the card
  > *(amended 2026-10-27, #1472)*.** Dan's report, 0.8.132: *"I hit Enter on a
  > prompt while a session was working, and that session closed."* His group
  > was on auto-collapse. The submit policy already spared a card waiting on a
  > human, and a finished turn counts as waiting, so every prompt he sent after
  > a turn ended was spared and only the mid-turn one was folded. That is
  > backwards: auto-collapse means "I've handed this off", and adding to a turn
  > you are watching is the opposite. So `submitTarget` spares a session whose
  > status was `working` **at the keystroke** (read before the deferred move,
  > so main's report of the turn the prompt itself started cannot count). What
  > still folds: a prompt that starts a turn from a calm card (idle, or a
  > finished turn whose waiting was dismissed, per #1427).

  > **THE WHOLE PRESENTATION POLICY IS REMOVED *(amended 2026-10-28, Dan,
  > #1485)*.** The same report a fourth time, on 0.8.133: he typed a prompt into
  > his SOLO Server session after it sat overnight and *"it closed out"*, then
  > came back for a Bash approval in a different place in the layout. The log
  > line was `[ladder] … expanded → collapsed (submit policy)`; his workspace
  > had `auto-collapse` on that one group, set by the group header's ⬍ button
  > on a date nobody can recover. His words: *"I want to remove whatever
  > feature that is that hides the session. I want to get rid of it entirely
  > … I don't want it coming back."* So there is no setting any more, at any
  > level, and **sending a prompt never moves a card**. Removed: the
  > `always-visible | auto-collapse` setting and its book
  > (`lib/presentation-policy`), the ⬍ title-bar chip, the ⬍ group-header
  > button, the strip's group-menu entry, the card menu's **On submit** row,
  > the palette's eleven entries, the "was collapsed because…" notice (#1210),
  > and the store's prompt-submitted signal, which had no other listener. A
  > saved `presentationPolicy` record is deleted from the ui blob at boot.
  > **Untouched:** the ladder itself, folding a session by hand, the layout
  > modes (an explicit choice of a whole arrangement), and reveal-on-attention.
  > **Do not reintroduce any rule that moves a card down the ladder because a
  > prompt was sent**, under any name or default. The bullet above
  > (*Auto-minimize on submit*) is historical.
- **Pinning is a protection contract** (research v2: VS Code + IntelliJ pinned-tab
  semantics): a pinned session sorts first in the rail, never scrolls out of view
  under overflow, and is exempt from EVERY bulk operation — bulk-close, idle
  aggregation, auto-collapse sweeps, and any future auto-eviction. Pin/unpin is
  one gesture. Pinned ≠ always-expanded: a pinned session may still be a strip —
  pinning protects existence and position, not size.
  *(Extended by §5.40 part I, issue 2253: a pinned session's card also stays on
  screen in every project, and a layout mode no longer folds it. The user still can.)*
- **Focus-stealing policy** (research v2: i3 `focus_on_window_activation`): a
  global setting with per-session override governing whether a session that
  finishes or needs attention may grab focus: `smart` (focus if its card is
  visible, else mark urgent — default) · `urgent` (never steal; lamp only) ·
  `focus` (always) · `none`. Settles up front a question every notification
  system otherwise answers by accident.
  **Two levels, one resolution** *(amended 2026-10-18, #756)*: the policy governs
  the in-app jump (reveal + focus the card) AND, at the OS level, whether the
  WINDOW hosting the session — main, or its popout — is brought to the
  foreground. Resolved once, in the renderer (session override beats global),
  and both levels read that one answer. **Only `focus` raises the OS window**:
  `smart`'s "visible" is dockview's answer about our own window and cannot know
  that window is buried under another app — i3's `smart` focuses only on the
  active workspace, else marks urgent, so `smart`'s OS answer is the urgency
  half (taskbar flash + lamp). **Quiet hours and the master notification switch
  suppress the raise** (decided 2026-10-18): it is aimed at a person in the
  room, like the beep and the flash, which those gates already silence; the
  in-app jump is not a notification and is not suppressed. **Measured on
  Windows 11** (`spike/findings/756-foreground-lock.md`): with another process
  holding the foreground, every `focus()` variant (`focus`, `show+focus`,
  `moveTop+focus`, `app.focus({steal})`, `webContents.focus`, `hide+show`) is
  refused, and a refused `focus()` leaves Electron's `isFocused()` reporting
  true; the always-on-top flicker raises without the keyboard. `restore()` on a
  minimized window and `minimize()`+`restore()` on a buried one take the
  foreground (3/3 each; a maximized window comes back maximized), so that is
  the raise when another app is in front; between our OWN windows the plain
  `show()+focus()` works (3/3) and is used instead; a full-screen window gets no
  call (the flash carries it); macOS and Linux get the plain raise,
  unmeasured. **The OS gets the last word**:
  when it refuses, degrade to the taskbar flash on that window + the lamp, and
  log the refusal at info. The delayed urgency reset (below) applies when focus
  is stolen FOR you. A raise never activates under the no-activate e2e seam
  (#1332) and never targets an unreachable window (#1277).

  > **Minimized means minimized *(amended 2026-12-24, Dan, issue 2200)*.** A worker he
  > had put away kept coming back as a panel while it only ran something in the
  > background. This narrows the reveal triggers above (*needs-attention: permission /
  > input / done*):
  >
  > - **A `done` with work of any kind still running reveals nothing**: whatever is in
  >   the CLI's background list (a command, a Monitor, a subagent), and a
  >   `ScheduleWakeup` that has not fired, which is in no list and is read from the
  >   call's own result (the row's `wakeAt`; not displayed, as #1764 decided).
  >   The rule was there since #1764 and did not work: it asked the window whether the
  >   session was done AND had a list, and the window hears of "done" one round trip
  >   after the event. **The list alone is asked now.** And a `done` waits half a
  >   second before it reveals, because the list can also come after it.
  > - **A session that another session started is not revealed by its own `done`**, on
  >   screen or not. It is its starter's news: its row and the Board carry it.
  > - **A request of a PM session's worker brings the PM session forward**, because it is
  >   answered there (issue 2195). One question decides: **can the user see the request
  >   after this?** The PM session must carry it (its job and the session run, the user
  >   has opened it before, it is on the Session or the Board tab, main holds the
  >   request) AND its card must be on screen, or be put there by bringing it back:
  >   not a tab behind another one, not a window without the keyboard
  >   (`cardWouldShow`). Otherwise the worker is revealed as before, by its own policy.
  >   A worker that is on screen shows its own request, and then nothing else moves.
  > - **The PM session comes by the quieter of the two focus policies**, and never takes
  >   the keyboard out of a text field, under `focus` too: the strip is made not to
  >   take the focus, and neither may what brings it up. A PM session whose own policy
  >   does not let it come is one that would not be seen, so the worker comes. A worker
  >   that comes back itself is an ordinary session: under `focus` it takes the keyboard.
  > - **A card the user puts away in that half second stays away.** That is the later word.
  > - **Queue mode follows the same rules** for a worker's `done` and its requests, and
  >   asks the same `cardWouldShow`.
  >
  > Each reveal, and each decision against one for a card that is put away, is one info
  > line in the log (`[reveal]`): card, session, event, policy and its answer,
  > background or not, and why (`lib/reveal-watch.ts`). It says what happened, read off
  > the workspace after the move, and not what was meant.
- **Delayed urgency reset** (research v2: i3 `force_display_urgency_hint`): after
  jumping to a session that demanded attention, its urgency lamp stays lit for a
  configurable beat (~0.5–2s) — you can still see WHICH session called you after
  you arrive. **The beat runs from the first PAINT of the lit lamp, not from the
  keypress** *(amended 2026-08-10, Dan, after #320)*: measured from the keypress,
  a machine busy enough to take longer than a beat to draw the strip showed no
  lit lamp at all — not late, never — and it failed silently in exactly the busy
  moments the signal matters most. The beat exists so a HUMAN can see the lamp,
  so the pixels are the only honest start. Implementation: the jump records
  "lit, no deadline"; the strip converts it to `paint + beat` from the frame
  after the commit that drew it (`requestAnimationFrame` twice — a commit is not
  a paint). A mark that has not painted yet therefore survives a backgrounded
  window rather than burning down unseen; once the beat has started it runs on
  the wall clock like any other. **At most ONE mark may be waiting on a paint —
  the latest** *(amended 2026-08-11, Dan, after #426)*: two lamps whose beats
  are RUNNING still overlap (jump A, jump B a moment later, both rings up), but
  an unpainted mark is discarded by a newer one. `Ctrl+Space` runs in the main
  renderer while focus raises a POPOUT, so a user working across popouts
  can leave the main window occluded for jump after jump, and a queue of marks
  drained by one paint is a fireworks show of stale "you arrived here" flashes.
  The beat answers "where did I just land?", and after a popout stint only the
  last landing carries that.
- **Focus mode is a composition, with a keyboard-fail-open invariant** (research
  v2: IntelliJ Zen = Full Screen + Distraction-free; VS Code maximize-toggle):
  "focus on one agent" composes existing presentation-ladder states rather than
  being a bespoke mode. Double-click a session header (or one command) toggles
  maximize and restores the prior layout on repeat. Invariant: hiding chrome
  NEVER removes capability — everything hidden stays reachable via hotkeys and
  the command palette.
  *(Amended 2026-09-16, #818: "restores the prior layout" means wherever it is
  still the prior layout. A maximize holds its snapshot until undone, and since
  #813 it stops rearranging anything after the moment it is taken — so it can sit
  for days looking normal and then replay a stale arrangement. Two narrowings,
  both monotone, both of which can only make the undo do LESS: the gesture only
  reads as an undo while the maximized card is still expanded, and the restore
  skips any card whose rung today is not one that maximize could have produced.
  A card the user rearranged since belongs to a NEWER layout, and replaying its
  old rung would discard the more recent arrangement rather than restore the
  prior one.)*
  *(Added 2026-12-28, issue 2285: closing the maximized session is an undo too, by
  the same two rules, also in a project that is not on screen. Until then the
  snapshot went with the session and the folded cards stayed folded.)*

### 5.9 Notifications & rules engine

Detection is free: Claude Code fires the `Notification` hook when it needs permission
or sits idle awaiting input, and `Stop` when it finishes. On top:

- **Rules**: when [event] in [session | any] → do [actions]. Actions: play sound
  (per-session distinct sounds; optional TTS announcement "TradingApp needs
  permission"), flash taskbar/dock icon, restore/focus window, OS toast, phone push
  (ntfy / Pushover), webhook.
  *(Phone push + webhook shipped P2-E14-06. Decisions taken with them, recorded
  so they are not re-litigated: **(a)** the two are conditioned differently on
  purpose — a push goes to a PERSON and fires only while the app is not focused,
  a webhook goes to a PROGRAM and fires at every visibility and on `done` too;
  **(b)** an action payload carries **no destination** (`{type:'push'}`), because
  a destination in a rule is a credential in the workspace file — the handler
  reads it from the credential store when it fires, which caps v1 at one
  destination per channel and hands a future rules editor a slot NAME to
  reference rather than a value to copy; **(c)** neither channel ever uses its
  service's top priority, which on both ntfy and Pushover means "bypass
  do-not-disturb" — a calm-by-design tool does not get to override the user's
  night; **(d)** no retries and no queue, per P6: a missed push is missed, and
  the Sessions list still says what waits. The setup surface is a modal reached
  from the palette and from About, explicitly provisional until E14's settings
  screen exists.)*
  *(Per-session sounds + TTS shipped P2-E14-05a. Decisions taken with them:
  **(a)** the cue **replaces** the unconditional beep in `notifier.ts` rather
  than joining it — one event makes one noise — so the `sound` rule fires at
  every visibility, exactly where the beep did, while `speak` follows the
  toast's WHEN_AWAY (reading out what the user is looking at is slow noise);
  **(b)** the action payload carries **no cue name** (`{type:'sound'}`) for the
  same shape of reason `push` carries no destination: which cue a card rings is
  a property of the CARD (§5.11's identity kit), so the handler resolves it when
  it fires — a rule written yesterday rings whatever the card sounds like today,
  and the empty payload keeps `plannedActions`' dedup honest, which is what
  makes "one event, one sound" true when two rules both ask; **(c)** the bank is
  eight **synthesized** cues (Web Audio, `shared/sounds.ts`), not .wav assets —
  data can be unit-tested, localized and shipped without a licensing question or
  a packaging step, and the cues are chosen to be told APART on a laptop speaker
  rather than to be pretty; **(d)** a cue is **auto-assigned by workspace
  position** and user-overridable, mirroring the accent colour, because a hash
  of the card id collides — with eight cues and four sessions, better than one
  in three — and "distinguishable" cannot be a coin flip. The stated cost is
  that deleting a card can shift the cue of the cards after it; pinning is the
  fix and the manual says so; **(e)** the noise happens in the RENDERER: main
  has no audio device and Chromium has both a synthesizer and a voice, so this
  is one code path on all three platforms instead of three shell-outs
  (`powershell`/`afplay`/`paplay`) with a process spawn on the notification
  path. The cost — no window, no sound — is covered by the beep fallback, which
  makes "an attention event always makes a noise" survive a broken audio
  channel. `SWITCHBOARD_MUTE_AUDIO=1` (non-packaged builds only) makes the sink
  log instead of sound, so the e2e suite proves the whole chain on the machine
  its owner is working at without making a sound. Its twin for OS toasts,
  `SWITCHBOARD_MUTE_TOASTS=1` (#1338, same rule), builds, tracks and logs every
  toast and skips only `Notification.show()` — `main/events/os-toast.ts` is the
  one place main shows one.)*
  *(The **needs-you cue** shipped #1267, the second built-in that fires while
  the app is FOCUSED. Owner decisions, 2026-10-17: it plays only for a session
  the user is **not in**; it is a **distinct** sound; an approval repeats it
  **once, a minute before its deadline**, never a question (no deadline, #570),
  never once answered or withdrawn; it is a **new default rule, ON**, switchable
  off in Settings ▸ Notifications. Implementation decisions: **(a)** a new rule
  CONDITION, `unlessInFront`, because "not the card I am in" is about one card
  and `visibility` is about the app — the renderer reports the card in front
  (`notifications:setFrontCard`); no report yet reads as "not in front" (an
  extra sound), and a report lost after an earlier one leaves the previous card
  in place (that card gets the plain beep instead of the cue) — the wrong
  sound in the worst case, never silence; **(b)** its own
  action type `needs-you-sound` and its own cue (`NEEDS_YOU_SOUND`, outside the
  bank so no card can be pinned to it), because `sound` means "this card's
  cue"; **(c)** one event, one sound still holds: it supersedes the per-session
  cue for the same event, and the notifier's beep now runs AFTER the rules and
  steps aside when a beep-replacing action ran; **(d)** the repeat decides only
  WHEN and re-asks the rule at that moment for that action alone, so a user who
  has since gone to that session, left the app or switched the cue off hears
  nothing; **(e)** **quiet hours do not hold it** (`quietHours: 'ignore'` on the
  built-in, one line to flip): it only fires while the user is at the keyboard
  in the app, so quiet hours' premise — a person asleep — does not hold, and an
  approval timing out unheard is the failure it exists for. The pref
  `needsYouSound` is read `!== false`, so a workspace file from before it gets
  the new default with nothing rewritten.)*
- **Actionable toasts**: permission toasts carry Allow / Deny buttons that send the
  verdict on that session's input route — approve without switching windows.
  *(Shipped P2-E14-04. Three decisions worth recording. **One decision path:**
  the buttons call `SessionIpcHandle.decidePermission` — literally the function
  `sessions:decidePermission` calls — so the toast is a fourth button on the
  path the approval bar, "Needs you" and the batch band already share,
  not a second route to the CLI. **The toast shows ALL it would allow, or has no
  Allow** (rewritten 2026-12-29, issue 2397; it used to name the command and
  offer Allow whatever else the bar said). One rule,
  `main/events/permission-toast-text.ts`: Allow only for a tool on a short list
  (a command, a web page or search, a file read) whose every field that matters
  stands in the text whole, in plain characters, within three short lines, with
  the reason the bar gives; and of an ACP agent only when the `kind` of its call
  fits the title, which is free text. Everything else (a file change, a plan, an MCP tool,
  extra permissions, a field or tool the app does not know, text that is cut)
  has **Open session** in Allow's place, which decides nothing. An agent's words
  stand in quotation marks that a text with an Allow can not contain. Text and
  buttons are made in one call from the held request, when the toast is shown,
  and a press is read against the buttons that one toast had. **Clicking the body is not a verdict** —
  it raises the window onto the asking card, because dismissing a notification
  by reflex must not be able to grant a tool call, and because that click is the
  whole gesture on a desktop that cannot render buttons.*
  *Platform reality, verified against Electron 43's API docs rather than
  assumed: `NotificationConstructorOptions.actions` and the `action` event are
  `darwin` + `win32` (Windows toast actions landed in the 40.x line — the older
  "macOS only" folklore is out of date); Linux has none. Where buttons cannot
  render — Linux always, an unsigned macOS build, a Windows dev run with no
  Start-menu AppUserModelID — the click path carries it, and the manual says so
  per OS rather than promising a button that will not appear. A decision made on
  any other surface withdraws the toast; a toast for a dead session decides
  nothing and logs.)*
- Rule conditions include visibility (research v2: Zed's `when_hidden`): fire a
  channel only when the session/app is backgrounded — no toast for a session
  already on screen. This is the calm default for S3.
- Quiet hours / do-not-disturb; missed-events digest per session.
  *(Quiet hours shipped P2-E14-05b. Three decisions worth recording.
  **Quiet hours are a rule CONDITION, not a gate above the engine.** They used
  to sit beside the master switch in `notifier.ts`, returning early — so
  between 22:00 and 07:00 the rules engine was never consulted at all. That was
  right while every channel was a person's ears and wrong the moment `webhook`
  shipped. **The applicability decision (delegated here from #424):
  classification is per ACTION, by AUDIENCE.** `os-toast`, `sound`, `speak` and
  `push` are `person` and are held; `webhook` is `machine` and is delivered — a
  webhook goes to a program the user pointed at this app so that something would
  be watching while they are not, and a log with a hole in it every night is a
  broken log whose cause nobody diagnoses at 9am. A per-rule `quietHours:
  'obey' | 'ignore'` override covers both exceptions (a webhook that flashes a
  lamp; a crash worth waking up for). An unknown action type counts as `person`
  — the two errors are not symmetric. **The clock enters `RuleTrigger`
  explicitly**, injected from one place (`RulesEngineDeps.now`), because
  `rules.ts` is deliberately clock-free and a condition each consumer timed
  independently is a condition three code paths can disagree about. Windows are
  local WALL-CLOCK, so DST resolves the way a person reading their own clock
  would: the autumn hour that repeats is quiet twice, the spring hour that never
  happens is never inside. **Held events are recorded as data** — a bounded FIFO
  (200, oldest dropped) in the workspace store, carrying what/when/which
  card/which channels/why, with the title and body captured at the time rather
  than re-derived later. That list is P2-E14-05c's input. UI: a palette command
  and an About-panel button, deliberately not a twelfth title-bar chip.)*
  *(The missed-events digest shipped P2-E14-05c. Four decisions worth
  recording. **The digest is the suppression record's reader and nothing else
  — there is no `away` reason.** The issue asked for "quiet hours OR app
  unfocused/closed", and the second half was deliberately not built: events
  that happen while the app is merely unfocused are not suppressed at all
  (`WHEN_AWAY` is precisely when the toast, push and TTS DO fire) and they
  are already counted and lit in the Sessions list, so digesting them would
  re-report what reached the user. `reason` stays a
  named field, so a future channel that genuinely holds events adds a member
  rather than reshaping the row. **It is a banner over the workspace, once quiet hours are over** (issue 2334;
  a notice in the Events drawer until then), following `historyRepairs`' shape exactly, because
  that is the same problem already solved: main owns a persisted list, the
  renderer catches up at mount, later entries arrive by push, dismissal is
  durable. **"Clears on review" is an explicit gesture, not sight:**
  a digest must not go before it was read; so it is a Clear button, and it clears
  BY ID — the ids the digest is accounting for — which is why `clearSuppressed`
  was written id-based and left with no caller. The ids buy that a clear takes
  exactly the rows asked for and cannot take one it was not; they are NOT a
  promise about the render-to-click window, and the notice's heading is derived
  from the same list it sends, so the button and the sentence above it cannot
  disagree about how much is going. **The IPC refuses a missing id list rather than reading it as
  "all"**, even though the store's own signature accepts `undefined` for that:
  across a channel, one dropped parameter would erase a night nobody read, and
  a refusal answers with the surviving list so the renderer can put the digest
  straight back.)*
- **Per-session "notify when done" (owner request 2026-07-22):** a checkbox on
  the session card — done-toasts only for sessions the user opted into (long
  tasks), because a toast for every short turn is noise.
  *(Shipped P2-E14-03. It lives in the card's ⋯ menu, beside the transport
  switch — the established home for a durable per-card setting, and reachable
  from every view, which the composer's options row is not. Implementation
  decision, same item: a ticked box is **its own opt-in**, so it fires with the
  global `osToasts` switch below off — a per-session control that silently did
  nothing because of a global one elsewhere would be a lie. The master
  notification toggle and quiet hours still sit above everything, rules
  included.)*
- **The default signal model (owner decision 2026-07-22):** attention events
  produce a **sound + a lit row in the Sessions list + a taskbar flash** (when
  backgrounded). **OS toast popups are OFF by default** — an opt-in
  Settings/Options switch (`osToasts`; stored in notification prefs today,
  settings UI ships with E14's rules engine).

> **As built (E14, audited 2026-09-25): every ACTION in the list above ships; the
> `when → then` model has no authoring surface.** Sounds, TTS, taskbar flash,
> window focus, OS toast, phone push and webhook are all real and all reachable
> from the engine (`main/events/rules-engine.ts` + `rules-ipc.ts`). What does not
> exist is a place for the user to WRITE a rule: E14-03 shipped the engine as a
> "minimal core" whose only consumer is the per-session **notify when done**
> checkbox, and the built-in visibility conditions.
>
> That is not a broken promise — §8's Phase 2 line says "rules engine", and the
> engine is what shipped. It is recorded here because this section reads like a
> user-facing feature and is currently an internal one, and because E14-06's own
> note already anticipates the editor ("hands a future rules editor a slot NAME to
> reference rather than a value to copy"). **The trigger to build it is a second
> rule someone actually wants**; until then the engine's generality is paying for
> nothing, and a rules editor with one available rule would be furniture.

**Reducing prompts at the source (autonomy profiles):** per-session spawn profile =
`--permission-mode` + allowed tools + extra dirs, presented as a slider:
Plan / Ask / Auto-edit / Full-auto. Plus a frequent-prompt learner: recurring
permission asks surface a one-click "always allow X in this session" that writes the
project's settings allowlist. Research v2 refinements (validated: Copilot's
Interactive/Plan/Autopilot dropdown; Antigravity's /goal and /grill-me): the
profile is adjustable MID-SESSION, not only at spawn — via the CLI's own mode
mechanisms where it supports live switching, else flagged "takes effect on
restart" (never faked, P7) — and the active mode renders on the session identity
badge (§5.11) so a glance answers "will this one interrupt me?"

> **One control, not three *(amended 2026-10-25, Dan, #1434)*.** The mode was
> shown on three surfaces: a title-bar chip setting the mode NEW sessions start
> at, the per-session shield under the prompt box, and the read-only header
> badge. Dan found two setting controls for one idea confusing, and his call was
> to **remove the title-bar chip and keep only the per-session one**. A new
> session starts at `ask`. A dispatched session starts at its role template's
> autonomy (§5.15). The stored workspace default is left readable and unused,
> with no migration. Two surfaces remain: the shield (sets) and the badge
> (shows).
>
> **"Will this one interrupt me?" has to be answered honestly, and it wasn't.**
> Two things make an `ask` session stop asking, and the chip said neither:
>
> - **"Allow all (this session)"**, a standing grant main answers at the
>   server (§5.16's ladder, issue 974's revoke). It now shows on the chip as
>   **ask · allow all** (since when, until restart). Clicking the chip offers
>   **Stop allowing all**. The header badge shows it too, and the tab, rail row
>   and strip pill wear a quiet mark *(both since amended: the marks 2026-10-26,
>   #1462, and the header badge 2026-10-28, #1490 — see below)*. Main publishes when the grant was made
>   (`StandingGrants.allowAllSince`) on the existing standing-grants push.
> - **The user's own Claude Code allow rules**, which the CLI honours in its
>   `default` mode before Switchboard is consulted. This is correct
>   (host-don't-reimplement) and stays: Switchboard never overrides or rewrites
>   those settings. What was wrong was the copy promising "every tool call comes
>   to you first". It now says everything your settings don't already allow,
>   and names the files. An allow-rule count per folder was considered and
>   deferred: it needs a new main-side read of three settings files, and the
>   copy alone makes the claim true.

> **The quiet mark is gone, and the shield picks from a list *(amended
> 2026-10-26, Dan, #1462)*.** Two changes to the block above.
>
> - **No ✓✓ on the tab, rail row or strip pill.** Dan saw two ticks beside some
>   session names, could not tell what they meant, and had them removed. The
>   grant is now stated in two places only: the shield chip (**ask · allow
>   all**) and the header badge. #1434's acceptance ("never reads plain **ask**
>   anywhere") still holds, because neither of those reads plain ask. *(The
>   header badge went too, 2026-10-28, #1490 — see below; the chip is now the
>   one place.)*
> - **The shield opens a ticked list instead of cycling.** A click used to step
>   to the next mode blind, and with allow-all on it grew two inline buttons
>   (**Stop allowing all**, **Change mode (next: …)**), which Dan found
>   confusing. Now a click always opens the same pick-one menu as the model and
>   AI chips: the four modes in order (ask, plan, auto-edit, full-auto), ✓ on
>   the card's setting, each row's hover the mode's description. While
>   allow-all is on the list ends with one ticked row, **Allow all (this
>   session)**, whose click is the revoke. Picking a mode while allow-all is on
>   changes the mode and leaves allow-all on (the ticked row shows it); Dan may
>   flip that. Turning allow-all ON stays on the approval bar. No keyboard
>   shortcut or palette command cycled the mode, so nothing else changed.

> **The header badge is gone; the shield chip is the only place a mode shows
> *(amended 2026-10-28, Dan, #1490)*.** The card header's read-only badge
> (**plan** / **auto-edit** / **full-auto**, and **ask · allow all**) repeated
> what the chip under the prompt box already says and sets. Dan removed it so
> the task label gets the width. **The trade, recorded rather than accidental:**
> the badge was the header's warning for a session that will never ask
> (full-auto or allow-all, in `--status-crashed-ink`). That warning now lives on
> the chip alone, so a folded card or a background tab does not show it in its
> header. #1434's "never reads plain **ask** anywhere" still holds — nothing
> else shows a mode to misread. The `badge` tooltip scope and its two strings
> went with it; the card still reads the CLI's own mode change (#1072) and hands
> it to the chip as `liveAutonomy`.

### 5.10 The Session view — the primary working surface

> **Revised 2026-07-21 (owner decision, after hands-on E12 use):** the rendered
> view — previously "the Feed", read-only — is now the **Session view**: the
> tab users actually work in, shaped like the VS Code extension panel. It
> renders the conversation AND accepts prompts via a composer that writes to
> the real CLI on the session's transport. Host-don't-reimplement holds: the
> composer is an input route to the real CLI, never a reimplementation of it.
> (The right-panel *event* feed of §5.12 is unrelated and keeps its name.)

Each session offers two synchronized views of the same underlying session:

- **Session** (primary, interactive): rendered from structured transcript/
  stream events — assistant text, tool calls, diffs, subagent sidechains — as
  styled blocks, with a **prompt composer** docked at the bottom (Enter
  submits to the CLI over the session's transport; options row for autonomy/
  model context, plus **Compact and Clear** (#903, owner request 2026-09-21 —
  the two session controls that were previously only in the card's ⋯ menu; they
  stay in the menu too, because the options row exists only on the Session tab
  and the note under §5.9's "notify when done" is the standing reason a control
  that must be reachable from every view cannot live here alone); typing
  `/` pops a slash-command autocomplete — CLI built-ins + the §5.19
  registry's skills/commands — owner request 2026-07-22). In-app
  approvals (§5.16) render inline here as a review bar.
  *(2026-10-23, #1374 — **the compaction divider (#1259) offers the CLI's
  summary on request.** The divider marks where the CLI compacted, from its
  `compact_boundary` frame; the summary that follows the boundary is still
  never a Feed block (#1026: the CLI's own live view hides it, and as a block
  it read as a prompt). It is kept in main beside the divider, keyed by
  position (the next summary message after the boundary, with no block in
  between: measured on the stream and over every transcript on this machine),
  and the block carries only a handle. **Show summary** fetches the text by
  that handle over `feed:compactionSummary` and shows it verbatim, collapsed
  by default. On the block it would be 3k–21k characters cloned on every
  re-emit, for a thing rarely opened.)*
- **Terminal** (xterm.js + PTY): the real CLI — always present as the
  **LAST tab** (owner reversal 2026-07-22: one day of dogfooding showed
  hide-by-default was friction, not calm — "I like having a terminal").
  The Session view's terminal-handoff BAR jumps there when the CLI
  is in a raw TUI state (menus, /login, trust prompts).
  *(2026-08-01: a session on the stream-json transport has no PTY, so this tab
  has nothing to show. It must say so in one sentence and offer no dead
  controls — E18-08 — rather than render an empty black pane. Whether the tab
  survives at all is E18-16's call, on evidence; see the §6 amendment.)*
  **REMOVED 2026-09-19 (#873) — E18-16's call was made.** The tab, the ⋯
  transport switch, the `view.terminal` command and its `Ctrl+backtick` binding
  are all gone, and stored `transport: 'pty'` cards were migrated onto the Direct
  default. The CODE is still in the tree (`TerminalPane`, `terminal-attach`,
  `PtyService`, `node-pty`), reachable only with `SWITCHBOARD_TRANSPORT=pty`, so
  the fallback is now a **developer** fallback rather than a user-facing one. The
  deletion is E18-11 and waits on its own condition; see
  `docs/plans/05-transport-migration.md`. *(This bullet kept describing the tab as
  "always present" for six days after it was removed — the tab-strip list below
  was annotated and this one was missed.)*

**Block presentation (v2 — modeled on the Claude Code VS Code extension;
owner screenshot 2026-07-21).** The reference look: a clean timeline with a
dot gutter, one block per event, everything collapsible. Block taxonomy:

- **Assistant prose** — markdown, rendered clean (no chrome), **no timeline
  dot** (revised 2026-08-02, #91 — see "The dot marks an event" below).
- **Thinking** — collapsed to a single "Thought for Ns" line (duration from
  timestamps); click expands.
- **Edit/Write blocks** — header `Edit <file path>` + a "Added N lines /
  Removed M" subtitle, then an inline **syntax-highlighted diff preview**
  (added regions green-shaded, removed red-shaded) — the screenshot's
  side-by-side panel; click-to-expand for long diffs. File path links to the
  Changes tab.
- **Bash blocks** — header `Bash <description>` (the tool call's own
  description field), then labeled **IN** (command, monospace) and **OUT**
  (output) sections, each independently expandable, long output truncated
  with click-to-expand.
- **Read/Search/other tools** — one-line collapsed rows (name + primary
  argument), expand for the full input/result.
- **TodoWrite** — renders as an "Update Todos" checklist block, not raw JSON.
- **Subagent sidechains** — folded behind an agent header, indented.

**Tool blocks are BOXES** *(added 2026-08-02, owner feedback 2026-07-26 — #91;
v2 above specified the dot gutter and the per-type layouts and said nothing
about a container, which is the gap this closes).*

A Bash/Edit/Read/Todos block renders inside a **bordered, rounded container** —
a half-step surface lift (`--panel2` on the feed's `--panel`) with a `--border`
edge, in every theme. The point is scannability: Dan, after living in the view,
asked for them "enclosed in some sort of rectangular box to make them easy to
see", because a dot plus some text does not read as a *thing* in a wall of
conversation.

Rules the container carries:

- **The whole box is the expand target**, not the header line it used to be —
  "that box, of course, is clickable so I can expand and see what the bash
  command is". For a Bash block the box toggle is the COARSE one (it opens IN
  and OUT together); the per-section chevrons stay for the finer moves.
- **Interactive children own their own clicks.** The existing expanders (Bash
  IN/OUT, the Edit diff panes, and anything later: copy buttons, file links)
  live inside the box and must never also flip it. Implemented as a marked
  subtree the container stands down for, so the rule lives in one place rather
  than in every child's handler.
- **A drag that ends in a text selection is a read, not a click** — selecting a
  path out of a block may not fold the block away underneath the pointer.
- **A block with nothing to expand gets the box and no toggle** (Todos: a
  checklist is already shown in full, and a pointer cursor promising an
  expansion would be a lie).

**Every expander has a keyboard path, and the box is not it** *(added
2026-08-03, #174 — the gap the boxes above opened).*

The box being the mouse target does not make it the control. A box CONTAINS
other interactive controls (Bash IN/OUT, and later copy buttons and file links),
so it may not be a `button` — ARIA forbids it, and a `role="button"` there would
be a lie a screen reader passes on to its user. The rule §5.32 already sets
("keyboard-complete") is met like this instead:

- **Each expander is a real `<button aria-expanded>`** — the block's header line
  itself. Screen readers announce it and its state; Enter and Space come free
  from the platform rather than from a handler of ours. The box keeps its
  whole-body click as a MOUSE convenience that duplicates the header button.
- **The conversation is one Tab stop** — a labelled `region` — and the arrow
  keys move between the expanders inside it (`↑`/`↓`, `Home`/`End`, `Esc` to
  step back out). A Tab stop per expander would put the composer, which sits
  below the conversation, hundreds of presses out of reach in a real session.
  This is the message-list shape (Slack, Discord), and it costs the expanders
  nothing: `tabindex` does not touch the accessibility tree, so screen-reader
  button navigation still reaches every one of them.
- **Focus is visible at both stops** — the region and the focused expander each
  draw a real ring, on `:focus-visible` so the mouse never paints one.
- **The region is named after its SESSION**, not after its kind *(added
  2026-08-04, #196)*. A grid shows many cards at once, so a landmark called
  "Conversation" on every one of them is N identical entries in a screen
  reader's landmark list — enumerable and useless, which is the same failure as
  having no name. The name interpolates the card's title ("Conversation —
  acme-web") and tracks a rename, which means it reads the title from the
  session store rather than from the panel host: dockview is told a panel's
  title once, when the card is created.

**A file the session sends the user is shown where it was sent** *(added
2026-12-28, issue 2358).* Claude Code's `SendUserFile` answers with a line of text
and leaves the file on disk, usually outside the session's folder, where the read
scope (§5.30) opens nothing.

- **The CLI's own call is the permission.** When the result of such a call comes
  back without an error, main writes the paths down in a list of its own and puts a
  random handle and the file's name on the block. The page never names a path, so it
  can ask about nothing else. A call that failed, was refused or has no answer yet
  writes nothing down and stays a plain tool row.
- **Drawing reads, a click grants.** A picture is drawn by main at the size it is
  shown, under limits checked before anything is decoded; an SVG is only ever the
  source of an `<img>`. The read scope gains a file only when the user opens it: that
  one file, for reading, for this run of the app. It is not a root: a folder that
  later takes the file's name opens nothing.
- **No other computer is asked anything.** A network path is refused as a string, and
  a link that leads to one is read and not followed.
- **The file as it is now, never a copy.** After a restart the block is derived again
  from the saved conversation, and a file that has gone says so.

**The composer takes attachments, and only on a typed-message transport**
*(added 2026-08-13, P2-E10-09; owner request the same day).* A clipboard bitmap
pasted into the composer attaches as a removable chip and is delivered to the
CLI as an **inline base64 `image` content block** on the session's stdin —
which is what the VS Code extension does, verified against the CLI on PATH in
one turn. No temp file, no `@path` mention, no flag. Two consequences worth
recording because they are not obvious:

- **This is the first composer capability that is transport-DEPENDENT.** The
  §5.10 composer has always been able to stay transport-ignorant (try the typed
  route, fall back to the PTY) precisely because both routes deliver the same
  thing. A bitmap breaks that: a PTY takes keystrokes and there is no keystroke
  for a picture. So an attachment submission is Direct-only, is refused rather
  than downgraded, and the Terminal-mode case is *said out loud* instead of
  half-sent — a half-sent prompt ("what's wrong with this screenshot?" with no
  screenshot) is the §5.10 guardrail's own failure mode, faked interaction
  included.
- **The CSP holds.** `default-src 'self'` refuses a `data:`/`blob:` image, and
  §5.30 leans on exactly that. The chip's preview is therefore painted onto a
  `<canvas>` from bytes we already hold — nothing is fetched and no URL exists —
  rather than by relaxing `img-src`.

The same chip strip is the landing point for dropped files (P2-E10-10), where
non-image types become `document` blocks.

**The dot marks an EVENT, not an answer** *(added 2026-08-02, #91).* The
timeline dot earns its place on things the session or the user *did* — user
prompts, tool calls, thinking. A plain assistant reply is the answer, and Dan
put it plainly: "when you actually answer me and then are waiting for my next
prompt, I shouldn't need the dot". There it is noise, and it costs the prose its
left margin. **The gutter is unconditional and the dot is not**: an undotted
block still reserves the same column, so the left edge of prose stays flush with
the boxed blocks and the conversation never zig-zags.

Feed customization (the "pleasing to the eye" surface):
- Themes: font family/size, color palette, spacing/density. Themes are CSS;
  preset packs ship in-app, user CSS allowed.
- Per-block-type rules: tool calls `hidden | one-line collapsed | full`; diffs
  `inline | click-to-expand`; thinking `show | hide`; subagent output `folded |
  inline`; timestamps on/off.
- Verbosity presets: `quiet` (assistant text + final diffs only) · `normal` ·
  `firehose`. Per session, switchable live.
- Markdown rendering + syntax highlighting; images/screenshots inline.
- Clicking any collapsed block expands the full content; file paths link to the
  file tree / diff pane.

Guardrail (revised 2026-07-21): the Session view's composer and approval bar
are INPUT ROUTES to the real CLI (a write on the session's transport / a
permission verdict — hook verdict on the PTY transport, a `can_use_tool`
response on stream-json) — the view never fakes CLI behavior it can't route.
When the CLI is in a raw TUI state the
rendered view can't answer (menus, /login, trust prompts), the Session view
shows a full-width terminal-handoff bar above the composer that jumps there
(P2 #125 — it was a header chip until then, and nobody saw it); permission
prompts are
answered inline via the §5.16 hook path, not the chip.

**Startup TUI dialogs (2026-07-23, observed live).** The CLI can open an
interactive dialog BEFORE hooks are up — e.g. 2.1.x's resume-from-summary
picker on `--resume` of a big conversation. The Session view cannot see it
(no hooks, no transcript yet), and a composer submit goes straight into the
dialog — the owner's Enter blindly confirmed the picker. Mitigations: a
session that stays `starting` past a normal boot window surfaces the
terminal-handoff bar (shipped, #125); longer-term, consider muting the
composer (or routing it Terminal-first) while the session has not yet
reached its first SessionStart.

**Interrupt (2026-07-23).** A stop button beside the composer send button —
shown while the session is `working`, **and while an approval or a question is
held on the card (#1340, 2026-10-18)** — triggers the CLI's own interrupt:
Esc on the PTY transport, an `interrupt` control request on stream-json
(E18-12). Same input-route rule: we send the signal, the CLI decides what
stopping means. With a request held, that is measured (#1268, 2.1.288): the CLI
takes the request back (`control_cancel_request`) 2–6 ms after the interrupt and
then ends the turn, so the bar closes on the CLI's cancel, never on our click.
A withdrawn request resolves to wherever the session's main turn is: `working`
if one is still running (its `result` follows), `done` if none is — the case of
a background helper's request that arrived after its parent turn ended, where
the CLI sends no further `result`.
*(Amended 2026-10-20, #1359.)* The same helper request **answered** follows
the same rule by what was answered. A **Deny**, and a deadline that runs out
(which sends a deny), resolves exactly like a withdrawal. An **Allow** goes
to `working` whether or not a main turn is running, because the helper is
running the tool it was just allowed. What ends that is the CLI's own list
of running background tasks (`system:background_tasks_changed`, which is
re-sent whenever the list changes): when it is empty and no main turn is
running, a card still at `working` goes to `done`. It does the same for a
helper that kept working after a Deny. While a main turn runs, the list is
ignored and the turn's `result` ends it.

The list being re-sent when a task finishes normally (rather than only when
one is killed) is read from the binary, not measured. If the CLI stays
silent there, the card stays at `working`, as before.

Still unmeasured: a prompt sent while such a request is held is counted as
opening a turn. If an interrupt drops that queued prompt, the card would sit
at `working`.

**Per-session view tabs (the session window's chrome).** Every session surface —
grid card, maximized, popped-out OS window — carries one compact VS Code-style
tab strip along its top. The tabs are *views over the same session*, not
separate features:

- **Session** — the rendered + composer view above (first tab and **the
  default view** for every session; renamed from "Feed" 2026-07-21).
- **Changes** — source control for the session's folder: file tree with VCS
  decorations, Monaco diff, editable-diff + commit (§5.7 mechanics as a tab).
  *(As built, audited 2026-09-25: the Monaco diff ships with a side-by-side/inline
  choice (#532); the **file tree and the editable-diff + commit half do not** —
  see §5.7's as-built note, where the tree is Phase 3 and editing is in no phase
  at all. The tab is a read-only diff over a flat file list today.)*
- **Files** — the session folder's file tree; clicking a file opens it in the
  §5.30 document viewer. *(**Removed 2026-12-21, #2085**: the tree is the
  Explorer column now, §5.37.)* *(**Shipped 2026-09-30, #521 layer 2** — and it is
  listed HERE, ahead of History, because that is where it sits in the real strip:
  History is a permanently disabled placeholder, and a working tab behind a dead
  one reads as the strip trailing off. §5.35 is the section; the §5.7 VCS
  decorations are still Phase 3.)*
- **History** — the checkout's recent commits/branch state (read-only GitService
  log view; §5.7).
- **Inspector** — the §5.19 capability pane (Skills / Agents / MCP / Commands),
  present when opened.
- **Terminal** — the real CLI, always present, **last in the strip**
  (2026-07-22 reversal of the one-day hide-by-default experiment).
  **REMOVED 2026-09-19 — see the amendment below.**

Rules: active tab is per-session and remembered across restarts (§5.25). Any
tab can be **split** beside the Session view instead of stacked behind it (Dockview
panes — e.g. terminal left + diff right, as in the maximized mockup); tabs and
splits are the same views in two presentations. On small grid cards the strip
degrades to an icon row; the two-gesture rule holds — any view of any session
is ≤ 2 gestures away. Litmus: pure chrome — every tab renders data the CLI or
git already owns (host check). *Mockup note:* the Control Room export predates
this spec (it shows only a `Diff | Files | Feed` side-panel mini-strip on the
maximized card); the next mockup pass should show the full strip.

> **AMENDMENT 2026-09-19 (#873) — the Terminal tab is gone, and so is the
> ⋯-menu transport switch.** Owner: *"we don't need the Terminal tab anymore,
> and we don't need the option to switch to Terminal in the menu. Remove the tab
> and the menu item — leave the code behind."*
>
> **What changed.** The strip ships three tabs: **Session**, **Changes**,
> **History**. *(Four since 2026-09-30 — **Files** landed between Changes and
> History, #521 layer 2, §5.35.)* Gone with the tab: the `panel-terminal` contribution,
> `StreamTerminalNotice`, the `view.terminal` command and its Ctrl+backtick
> binding, and the registration of the Terminal find provider. Cards holding a
> stored `transport: 'pty'` are migrated onto the Direct default on next start
> (workspace schema v1 → v2) — otherwise they would spawn a CLI with no surface
> anywhere in the app that could show it.
>
> **What did NOT change.** This is a UI-level removal and **not** §5.2's
> cutover: `TerminalPane`, `terminal-attach`, `PtyService` and `node-pty` all
> remain, still work, and are still reachable with `SWITCHBOARD_TRANSPORT=pty`.
> E18-16's condition — Direct mode tested in real use — is still what governs
> deleting any of it.
>
> **Two clauses above are retired by this, and one of them matters.** "The
> Terminal's shown/hidden state included" describes state that no longer exists.
> More importantly, **"Terminal-only remains a valid presentation (escape
> hatch)"** is no longer true: there is no escape hatch inside the app, and the
> honest fallback is now running `claude` yourself in the project folder. P7 is
> untouched — the CLI still does the deciding, and we still say plainly where a
> decision it kept actually lives. What we no longer do is offer to take you
> there, because there is nowhere in the app left to go.

### 5.11 Session identity kit

With 7–8 sessions open, "which one is this?" must be answerable in half a second.
Every session carries an identity that renders IDENTICALLY everywhere it appears
(card title bar, sidebar, event feed, toasts, watcher windows, notification sounds):

- **Title**: defaults to folder name (full path in tooltip); user-editable.
- **Accent color**: auto-assigned from a distinguishable palette; user-overridable.
  Applied to card border, the sessions-rail **edge bar**, feed entries, toast edge.
  *(Was "sidebar dot" until 2026-09-28, #688 — the rail has drawn an edge bar,
  not a dot, since 2026-07-26. A doc line describing a shape the app stopped
  drawing two months earlier is exactly the drift the cut sweep exists to catch,
  so it was fixed rather than swept into Phase 3.)*
  **An accent is a FIELD colour, never a text ink** *(amended 2026-08-10, Dan's
  call, #269)* — a stripe, a dot, a ring, a badge's background. It is chosen to
  be DISTINGUISHABLE from the other seven, which is a different job from being
  READABLE, and unlike the status ramp (§5.20, #221/#243) it cannot grow a
  per-theme ink family to swap in: a second shade of an identity is a second
  identity. Measured as 9px text, all eight accents were 1.80–3.11:1 on the light
  theme and as low as 3.39:1 on the dark one. Where words have to sit on an
  accent, the accent is the field and the words take the one neutral
  `--accent-ink-on-fill`, which is theme-independent for the same reason the
  accents are and clears 4.5:1 on every one of them. Enforced, not remembered:
  `tokens.drift.test.ts` fails any `color:` in the renderer that names an accent,
  and `e2e/theme.spec.ts` measures the card header's accent edge and the name
  on its accent wash, as painted, in all four themes *(it measured the
  project-type badge until #1433 removed it)*.
- ~~**Icon**: default from project-type detection (`.csproj`→C#, `package.json`→Node,
  `Cargo.toml`→Rust, `pyproject.toml`→Python, …); emoji/icon picker to override.~~
  *(⚠️ **REMOVED 2026-10-23, #1433, the owner's call: "remove this icon
  altogether."** What shipped was a 9px project-type badge after the name on
  the tab and the card header, `TS` for a TypeScript folder and a boxed `·` for
  anything it did not recognise, which was most of them. It told him nothing he
  needed and the dot read as a glitch. Nothing detects a project type any more.
  Workspace files saved before then still carry `identity.langBadge`; it is an
  optional field the loader ignores, with no schema bump and no migration.)*
  Provider badge (Claude/Codex/…) shown alongside — that one is the AI's icon
  in its status ring (#1293), and it stays.
- **Git context line**: branch · dirty-file count · ahead/behind.
- **Task label**: ~~one-line~~ **up to three lines** of "what am I doing", shown
  under the title. *(⚠️ **AMENDED 2026-09-20, #877, on the owner's direct
  instruction: "at least three lines max", then "default to the full width and
  fill the space, but have options to make it smaller in our options
  settings".** "One-line" was never a layout constraint that earned its keep —
  it was an unexamined inheritance from the six-word prompt this section used to
  specify, and it made the model's answer the wrong shape for the space it had.
  The line budget is now a THREE-VALUE VOCABULARY in `shared/task-label-size.ts`
  — `full` (3) / `medium` (2) / `compact` (1), default `full` — shared by both
  surfaces so they cannot disagree about what "full" means, and the prompt was
  widened to match the room. The clamp is presentation only: the stored label is
  never truncated, the edit box always holds the whole of it, and a screen
  reader is read the whole of it. Compact is byte-for-byte the pre-#877
  appearance, so nobody who preferred the density lost it.
  ⚠️ **The rail row was restructured in the same item**, and that is the part
  with teeth: the row used to show EITHER the label or the state on line 2 and
  never both, so a session that needed you lost its task label at the one moment
  you most want to know which piece of work is asking. The state now sits beside
  the NAME as one short word from the same `status.*` vocabulary the card
  header's pill uses; the longer ask stays in the row's accessible name, where
  nothing is lost.)* User-typed,
  and **auto-filled from the CLI's own session title when the user has not set
  one** — see "Auto task labels" below. *(Revised 2026-07-30: this bullet used to
  read "derived from the last user prompt, optionally LLM-compressed to ≤6 words".
  Both halves are now wrong. The CLI already writes a title, so deriving our own
  is redundant, and compressing it with an LLM of ours would spend the user's
  subscription tokens on chrome — the exact P7 move §5.11 has no business making.)*
  *(⚠️ **AMENDED AGAIN 2026-09-20, #883 — BOTH HALVES OF THAT REVISION ARE NOW
  BACK, and the reason is evidence rather than taste.** The LLM half returned as
  #758, which the owner asked for directly. The prompt-derived half returned
  because **the premise of rejecting it turned out to be false**: "the CLI
  already writes a title" does not hold — measured 2026-09-20, the five newest
  transcripts in this repo carry **zero** `ai-title` lines, and the owner hit
  exactly that in v0.8.92 (first prompt sent, card still blank). So a label
  derived from the prompt is now the INSTANT placeholder, free and non-LLM, and
  the AI pass supersedes it when the turn ends. The 2026-07-30 reasoning is kept
  above rather than deleted: it was sound given what was believed then, and the
  thing that changed is the transcripts, not the argument.)*
- **Plan-as-progress chip** (research v2: Cascade's in-conversation Todo lists,
  Antigravity's Artifacts): when the agent maintains a todo/plan in its transcript
  (TodoWrite events), render it as a live progress indicator — "step 3/7: running
  tests" — upgrading the task label from static text to live plan state. Pure
  read-only transcript rendering (textbook P7). Extraction stability across CLI
  versions is OQ #13.
- **Autonomy badge**: the session's current autonomy profile (Plan / Ask /
  Auto-edit / Full-auto, §5.9) on the card and sidebar — "will this one interrupt
  me?" answered at a glance.
- Optional: per-session notification sound doubles as an audio identity.
  *(Shipped P2-E14-05a. Auto-assigned from a bank of eight by workspace
  position, user-overridable from the card's ⋯ menu, and stored on the CARD
  (`PersistedSession.sound`) beside `transport` and `autonomy` — so it survives
  a resume the way the rest of the identity does. Off by default: the global
  🔊 chip is what turns the one beep into eight cues. Decisions in §5.9.)*

**Auto task labels — the CLI already wrote one** *(added 2026-07-30, owner
request; the Claude Code VS Code extension does the same thing to its tab text).*

A session whose label reads "Switchboard.ai" three times over answers nothing.
The fix costs nothing, because **Claude Code writes a title of the conversation
into its own transcript** — verified 2026-07-30 against 27 real transcripts in
`~/.claude/projects/`:

```jsonl
{"type":"ai-title","sessionId":"bd2517c3-…","aiTitle":"Add markdown and file preview feature"}
```

We are already tailing that file (§5.2). Reading a line out of it is textbook
P7: **the CLI computed the description, we display it.** Deriving our own —
summarizing the prompt with a model call — would spend the user's subscription
tokens on window dressing and is explicitly rejected.

Rules, all four decided by the owner on 2026-07-30:

- **It fills the task label, never the title.** Title answers *which project*
  (folder name — how you find a session spatially); the label answers *what it
  is doing*. Collapsing them costs the first answer to buy the second.
- **User-set is sticky, and clearing reverts to auto.** The session record
  carries `labelSource: 'auto' | 'user'`. Typing anything makes the label yours
  and auto never touches it again; clearing the field to empty hands it back to
  auto. "Is it empty?" is NOT the test — if empty meant auto-fill, a deliberately
  blank label would be impossible to keep.
- **While on auto, it keeps tracking, debounced.** The CLI revises its title (an
  observed session went `"…preview windows"` → `"…preview feature"` one line
  later) and then re-emits the settled value **every turn** — 14 identical lines
  in a 171-line transcript. Last-wins with de-duping, so a repeat costs no render
  and no write. Undeduped, this is a persist-per-turn on every session at once.
- **No title means no label** — the folder name simply stands, exactly as today.

Consequences worth designing for, not discovering:

- **Timing is not guaranteed.** Observed first `ai-title` at line 8 of one
  transcript but line 339 and line 510 of others. The label arrives late or
  never, so the card must reserve its space and never reflow when it lands.
- **This is a §5.3 adapter capability, not a Claude special case.** The
  capability object gains `titles`; an adapter that does not declare it gets
  folder names and no dead code path. *(As built the object is
  `{ transcripts, hooks, titles, resume, trust, mcp }` — `mcp` landed in
  P2-E11-03; see §5.3's "as built" note. Its decision belongs in
  `sessions/start-plan.ts` with the rest.)*
  **As built (P2-E7-06):** `titles.titleFrom(line) => string | undefined` — a
  per-LINE reader, not "read the title out of this file". The host is already
  tailing line by line, so handing the adapter the file would make it re-read
  bytes we have decoded, and a per-line reader means the title tracks the
  conversation for free. `ai-title`/`aiTitle` appears exactly once in the tree,
  in `providers/claude.ts`. It is the only capability asked per line, so unlike
  the other four a throw degrades it to absent **for the rest of the session**
  and is reported once — reporting per line would flood the log at transcript
  speed.
- **`ai-title` is undocumented.** No Claude Code contract promises the key
  exists or keeps its name, which makes it a §5.26 version-drift item and the
  natural second customer for the transcript drift detector. Fail-open is
  structural here, not a nicety: the failure mode of a missing key is "the label
  stays empty", which is where the app already lives.
- **The label reaches OS toasts and taskbar text**, where "Add markdown and file
  preview feature needs your input" beats "Switchboard.ai needs your input" —
  the §5.11 problem statement, solved. It also means a prompt-derived phrase
  leaves the app window, so a screen-sharing user needs a way to suppress it:
  notification text falls back to the title when auto labels are turned off
  (§5.9 preference, off-switch per litmus #4).
  **As built (P2-E7-06):** the switch is a WORKSPACE setting (`autoLabels`,
  default on, the `autoTrust` shape) surfaced as a title-bar chip, not a key in
  the notification prefs. §5.9's prefs are about notifications; this governs the
  card first and the toast second, and the person who needs it off needs it off
  mid-screen-share without hunting. Off HIDES rather than deletes: every auto
  label leaves card, rail and toast at once, a label the user TYPED is never
  hidden (those are the user's words, not the CLI's), and flipping back restores
  instantly from a value that was never thrown away.
- **Session sticky note (#1544, designed with Dan 2026-11-05, amended
  2026-11-06).** One short plain-text note per CARD saying where the user left
  off, stored on the card in `workspace.json` (`PersistedSession.note`), so it
  survives restart and resume. It is never sent to the AI and raises no
  attention event. The 📝 button in the card header adds or edits it, × deletes
  it, and there are four placements behind a setting (A, above the prompt, is
  the default). The full design is on the issue. **Two amendments, 2026-11-06
  (Dan):**
  1. **Colour.** The sticky note is **mint paper, not yellow**: yellow means
     "a session needs you" (#1165), and a note you left yourself does not.
  2. **A second, automatic "waiting" note.** It sits behind an on/off setting.
     The AI writes it when it stops waiting on you, it is **yellow** (it is a
     needs-you signal), and it clears when the next prompt is sent.

  **As built, part 1:** the note, its storage, the button and placement A.
  **Part 2:** placements B, C and D.
  - The choice is renderer-only: a ui-blob key, `notePlacement`, read by the
    note store, and chosen under Settings ▸ Appearance.
  - B shows on every tab. A and C show on the Session tab only.
  - D's chip opens a popover, which also holds the editor.
  - The rail row carries a mint marker with the note on hover, and the row's
    spoken name includes the note.

  **Part 3:** the `set_session_note` bus tool.
  - Its only argument is `text`, and the card is the CALLER's, resolved from
    the bus token, so a session can write no note but its own.
  - The text goes through the window's cleaning and cap, written as `'ai'`.
  - The receipt says when the text was cut and when it replaced a note the
    user wrote. The tool's description tells the agent not to overwrite the
    user's note unasked.
  - **"Let Claude write it"** sends the session one ordinary prompt
    (`NOTE_REQUEST_PROMPT`) rather than running a separate request: the
    session already holds the context, and the turn is visible. On a session
    that is not idle or done, the window asks first. A session without a bus
    endpoint is refused with "cannot write notes".
  - **Amended 2026-12-17 (issue 1987, Dan):** a note written as `'ai'`
    (including the idle note) is cleared by the next prompt, on the waiting
    note's two triggers (`onPromptSent`, the `UserPromptSubmit` hook), by
    `aiNoteClearer` in `note-ipc.ts`. A `'user'` note is never cleared, and a
    window edit re-stamps an AI note `'user'`. The tool's description says the
    note lasts until the next prompt.

  **Part 4, the automatic waiting note:**
  - **Storage:** a separate `PersistedSession.waitingNote`, written only by
    the agent's `set_waiting_note` while the workspace switch `waitingNotes`
    is on. The switch is OFF by default. When it is off, the tool refuses and
    tells the agent it need not try.
  - **How the agent is told:** NOT by `--append-system-prompt`. The CLI's
    `--system-prompt-snapshot` (on by default) records a conversation's system
    prompt on its first request and reuses it on every resume, so a flag added
    later would never reach a running conversation, and one removed later
    would never leave it. Instead the `UserPromptSubmit` hook's reply carries
    `hookSpecificOutput.additionalContext` (an optional string in the CLI's
    own zod schema, read from the PATH binary). It is read per prompt, so the
    switch applies from the next prompt, resumed sessions included.
  - **Clearing:** any prompt sent through `SessionManager.submitPrompt`
    clears it (`onPromptSent`), whatever sent it. × also dismisses it.
  - **Colour:** yellow, painted with `--status-needs-input` itself.
    `SessionNoteStrip.tsx` and `SessionRow.tsx` are added to #1165's
    allow-list, because a waiting note IS a session needing you.
  - **Permissions:** the Claude recipe passes `--allowedTools` for the two
    note tools only (as the Agent SDK's argument builder does), so neither
    raises a permission prompt. Every other bus tool still asks.
    **Amended:** a started session's report (issue 1844) and the job tools of
    PM sessions (issue 2172, §5.38) are on that list too.

  **The automatic idle note (#1618, decided by Dan 2026-11-17):** a card in
  the sessions list, running or not, that has been idle past a threshold
  (setting `idleNotes`, ON at 60 minutes, global) and has no note and no
  waiting note gets one written as `by: 'ai'` with `auto: { idleMinutes }`
  ("✦ Claude · auto, after 1 h idle").
  - **Approach B, not "Let Claude write it":** a separate contained one-shot
    (the `labels` capability: `--tools ""`, `--restricted`,
    `--strict-mcp-config`, `--no-session-persistence`) over the last few
    prompts and replies read from the transcript. The conversation is never
    prompted, so writing the note is not activity and costs no re-read of a
    cold context. Output is untrusted: `cleanAiLabel`'s boundary, then the
    200-character cap.
  - **Idle:** not starting, working, or waiting on an approval or question,
    and no activity for N minutes. Activity is a prompt sent, an answer
    given inside a turn, a status change into or out of working / waiting
    (NOT `starting`: cards resume on their own at launch), or a newer turn
    in the transcript: the newest `user`/`assistant` entry's timestamp, which
    dates a card with no process. NOT the file's mtime: the CLI appends
    `cost-state` and other bookkeeping after the last turn, apparently on
    exit, so the mtime moves on every quit.
  - **Once per stretch:** the stretch is spent when the threshold is reached
    (note written, note already there, or the call failed) and stored per
    card (`idleNoteStretch`), so a deleted note does not return, not even
    after a restart, until new activity starts a new stretch.
  - **Cadence:** a 60-second sweep; at most one side call in flight app-wide.
    The landing re-checks everything (still listed, same conversation, still
    no note, no activity meanwhile). Calm: the ordinary `noteChanged` push.
  - **Usage:** the request asks for `--output-format json` and the result's
    `usage` is added to an app-level tally sent on `sessions:usage` under a
    reserved id, so it lands in the status bar's total, priced by the
    provider. AI task labels, the same kind of call, go into the same tally
    since #1880. The tally lives in main, so a window reload does not lose
    it: the new window pulls it once (`sessions:sideCallUsage`), and a push
    that beat the answer wins (the tally only grows).

### 5.12 Events — what needs the user NOW

> **There is no Events panel (owner decision, issue 2334, 2026-12-29).** *"We might as
> well get rid of the events' little window over on the very right that we can
> hide. I never use that thing, so we might as well remove it."* What is left is
> the FEED: main keeps one row per session, and every count, the order
> `Ctrl+Space` walks, the sounds, the pop-ups, the phone push and the webhook read
> it. The panel, its tab, its filters, `Ctrl+E` (nobody's now) and its command are
> gone. What it said is said where it is about, in kinds of notice the app
> already had: see **As built (issue 2334)** below.

The feed's semantics (owner, 2026-07-22):

- **One item per session**: the session's LATEST attention state. A new event
  from a session replaces its previous one.
- **Resolved means gone**: a granted permission / answered input removes the
  item (the status change to `working` clears it). A `done` stays until that
  session produces something newer.
  **Amended 2026-10-13 (#1258): and NOT RESOLVED MEANS NOT GONE.** While main is
  still holding a request for a session, neither the status nor the item leaves
  the waiting state because of anything else the session does. The CLI keeps
  streaming after it asks, and that stream was moving the status to `working` and
  taking the item, and every "N need you" count with it, off the screen: 51 of 305
  held requests in the owner's log. Only the answer, the deadline, the turn ending
  or the session dying ends the wait. Enforced twice, in `transition` and in
  `EventFeed.ingest`, by the owner's decision.
- A full history view (the original "user's log") may come later as a surface of
  its own.

**As built (issue 2334, 2026-12-29).** Where each thing the panel said is now:

| What | Where |
|---|---|
| A dispatched session's findings, **Inject findings**, **Open it** | A notice on the card of the session that sent it (`CardNotices.tsx`) |
| A session going in circles, **Peek**, **Stop** | A notice on that session's card |
| "This card had lost track of its conversation" | A notice on that card; also a banner until the card has been on screen once, and again when the card is closed before **Got it** (`lib/history-repairs.ts`) |
| A dispatch lost before it started | A banner: its card is gone (`ShellNotices.tsx`) |
| What quiet hours held | A banner when they are over, with **Clear** (`lib/missed-digest.ts`) |
| "Restore the pop-out layout?" | A banner |
| Update ready (after its window was closed), update installed | A banner |
| Open incidents at the AI's provider | The status bar: the dot, words beside it and the incident's name in its tooltip. An incident on a page that still says "operational" now has words as well |
| Allow, Deny, a question's choices | **Needs you** (§5.40), the session's bar, its PM |
| Finished sessions | The Sessions list |

- **On the card, not over the workspace, when a card can say it**, because a card goes
  with its session into a window of its own. A card that is not on screen cannot say
  anything: then its lit row, the counts, the taskbar number and `Ctrl+Space` do, for a
  review and a loop. The repair is in no count, which is why it has the banner too.
- **The notices never take the card.** They are in one box: newest first, each with its place
  ("2 of 5"), at most a third of the card's height, less while an approval or a question is open
  there, and never less than a line. If even a line would push the message box off the card
  (measured, `useNoRoom`), they are not drawn until there is room, whatever took it, and a mark in the
  card's header says how many there are; focus on it moves to them when they are back. A repair that had
  to go within five seconds has not been read, and is the banner's again. The box scrolls and is a stop for the Tab key. Without a limit
  five of them left the conversation 12 px in a 700 px window, and six put Allow out of reach.
- **Going to a session from its line in Needs you is a visit** for `Ctrl+Space`, as a click in the
  panel was. No other way of going to one is.
- **"Dismissed" is gone; "seen" and "Got it" are two things.** An entry could be put away
  only in the panel, and then the strip's box went on saying "1 crashed" while no count did.
  Now **Mark as seen** (the menu of a row, a pill and a tab, clicking the word, a button on a crashed
  card) puts `seen` on the row: it stays in the feed and calls nobody, in any count, the same
  everywhere, and a notice stays on its card, so a review that is only seen keeps a worker session awake
  (`EventFeed.resultIsUp`): its findings go with the session. **Got it** on a review's or a loop's notice removes that row.
  Main refuses both for an approval and a question (issue 2341), and **Got it** for a crash
  and a finished turn. A new failure or a new review calls again.
- **The banner of the digest waits for quiet hours to end.** Main has no push for that, so the
  window asks every 30 seconds, only while something is held.

**Types of event.** Inline actions where possible.

| Event | Payload / inline actions |
|---|---|
| Done | task label, duration, diff stat (+42 −7, 3 files) · [View diff] |
| Needs permission | what's being asked · [Allow] [Deny] (sends the verdict on the session's input route) |
| Needs input | preview of Claude's question · click → jump to terminal |
| Error / crash | exit info · [Restart & resume] |
| Stalled | no output for N min · [Peek] [Nudge] |
| Going in circles (#1668, shipped) | same failure N times in 20 min, the error line quoted · [Peek] [Stop] |
| Subagent started/finished | subagent name · click → watcher |
| High usage | burn-rate threshold crossed (tokens/hr) |
| Rate-limit warning | 5-hour window / weekly cap headroom low |
| Git | commit created; cross-session same-file conflict detected |
| Context handoff | A → B transfer occurred · click → see injected package |
| Service status | Anthropic incident started/resolved |

Attention-tier events also enter the attention queue (§5.8) — the feed is the
log, the queue is the to-do list.

> **Going in circles (#1668, shipped 0.8.157).** Owner, 2026-12-14: *"One quiet
> Events item when a session hits the same failure many times; Peek and Stop
> only, it never stops anything by itself."* (A notice on the session's card since
> issue 2334.) A `looping` row, its own family
> beside `dispatch-result` (a status change neither replaces nor clears it),
> one per session.
>
> - **The rule.** A *command* is the tool's name plus its one-line summary (for
>   a shell tool, the command line). A *failure* is a result the CLI marked
>   `is_error`; its signature is the command plus the output's first error-ish
>   line, normalised (lower case; dates, clock times, uuids, long hex ids,
>   paths and every other number replaced by placeholders; whitespace
>   collapsed). Per command, identical failures **in a row** are counted inside
>   a sliding **20-minute** window. A success of that command, or a different
>   failure of it, restarts the count; other tool calls in between (the edits
>   between two runs) do not. At **N** (default **8**; Settings ▸ Notifications
>   offers 5 / 8 / 12 / 20 or off) one row is filed; more identical failures
>   update it in place (count, Peek target). It leaves when the command
>   succeeds or fails differently, at turn end (Stop included), when the
>   session goes, or on **Got it**; an episode put away does not come back.
> - **Quiet.** Not in `notifier.ts`'s `isAttention` (no beep, flash, toast,
>   rule, push, webhook) and not in `RAISE_EVENT_KINDS`. It is queued in the
>   same band as a returned review and counts as "needs you", as that row does.
>   *(Changed 2026-12-28, issue 2341: it is counted as "keeps failing", and a
>   returned review as "waiting for you". The band and the quiet are the same.)*
> - **Host, don't reimplement / fail-open.** It reads the Feed blocks main
>   already builds from the stream (`main/events/repeated-failure.ts`, wired to
>   both Feed sources); no new CLI contract. Stop is the session's ordinary
>   interrupt, on the user's click. A detector that throws forgets that
>   session's count and logs once; the session is never touched.
> - **Bounded.** Per session: at most 16 commands, hashes and timestamps only,
>   and a ring of 64 counted block seqs. The one quoted line (control and
>   direction characters stripped, 160 characters at most) lives only on the
>   row, rendered as text. Results older than the window (a replayed
>   transcript) are ignored.
> - **Still open:** the *Stalled* row above ("no output for N min") has not
>   shipped; when it does, the two belong under one Settings group.

### 5.13 Usage & cost tracking

> **The card header no longer shows the usage strip (retired 2026-10-07, owner
> directive, #1145).** *"The Claude information — the 89k thinking and usage
> and all that — remove that for now. I don't want it on there. We're going to
> put it somewhere else eventually."* This is a change of PLACEMENT, not a
> judgment on the data: the ledger and every figure below are kept and still
> computed, only the header mount is gone. The `UsageStrip` component itself was
> deleted on 2026-12-16 (issue 1961, owner decision), unmounted since this change. Its next home is
> undecided (candidates: the activity report, a usage panel). **Do not restore
> it to the header as a regression.** The same item removed the header's
> "·N changed" text, which the Changes tab's badge had made a duplicate.

**Usage is FIRST-PARTY and native (decided 2026-07-29).** switchboard.ai parses
Claude Code transcripts for its own usage numbers, in TypeScript, in this
repo. **ClaudeMon integration is dropped** — not deferred pending a decision,
decided against for now; it lives in §10 as a possible future addition.

*Why native, so nobody re-opens it cheaply.* ClaudeMon is .NET 10, so a shared
library was never available: you cannot link .NET into an Electron main process
without shipping the runtime, which collapses "shared library" into "sidecar."
A sidecar means a .NET runtime on three OSes, a second toolchain in CI, and a
second code-signing burden — bought for work that is read JSONL, sum integers,
multiply by a table. Sidecars earn that when they wrap something genuinely hard
to reimplement; this is not that. Phase 3 already plans a `utilityProcess`
offload (§5.23), which is the natural home for a usage engine, in TypeScript.

*ClaudeMon's source remains a REFERENCE, and a valuable one.* The expensive
part is not its code — it is what it knows about the transcript format, which
is invisible from the format itself. Any implementation here must honour:
streaming writes several lines per assistant message repeating the same usage
(dedupe on `messageId:requestId`); `usage.iterations` mirrors the top-level
totals per internal iteration and must **never** be summed on top;
`<synthetic>` is the model on locally-injected messages that never hit the API;
cache writes split by TTL (`ephemeral_5m` / `ephemeral_1h`, different rates)
with a fallback when the breakdown is absent; model ids need normalizing for
Bedrock's `anthropic.` prefix, Vertex's `@` suffix and the API's date suffix;
and a purely NUMERIC suffix means a new model **version** at a new price, so an
unknown version must show tokens with **no cost** rather than a confident wrong
number at the old rate. The pricing table is **data, not code** — a JSON file
keyed by model, so a price change is a data edit.

Per-session attribution matches the CLI's own ledger for everything the CLI
records: each session maps 1:1 to a transcript JSONL plus its subagent files,
and every assistant entry records token usage (input/output/cache read+write).
**Subagent sidechains do NOT land in the parent's transcript** — they are
separate files, `<uuid>/subagents/agent-*.jsonl` (corrected 2026-09-15, #807;
this sentence said the opposite and was wrong on every CLI measured) — so they
are folded into the parent's totals explicitly. Counting rule, measured against
`cost-state.modelUsage` over 25 single-run sessions: **one contribution per
`message.id`, and a later copy REPLACES the earlier one** rather than adding to
it. (Not `message.id:requestId`: no response id ever carries two request ids,
and 16 carry none.) Streaming writes a message several times; in subagent files
the copies carry a growing `output_tokens`, so "first copy wins" under-counts
output by up to a third and "every copy" over-counts every field 1.5–7×. With
the rule, input and both cache fields land at 0.98–1.013 of the CLI's figure
(most at exactly 1.0000) and output at 0.97–1.00. The CLI also bills side
queries (e.g. a Haiku row) that it writes to no transcript, which makes our
totals usually LOW — but not a guaranteed floor: one session read 1.3% high.
**A resumed conversation is unmeasured:** we replay the whole file, the CLI
appears to restore its ledger from the last `cost-state` on resume, and the
corpus holds no resumed session with two non-empty ledgers to check that
against.
Dispatched sessions (§5.15) are their own sessions → counted separately.

Surfaces in switchboard.ai:
- **Sessions-rail usage bars**: thin per-row bar showing each session's SHARE of
  usage in the current 5-hour window (relative, exact). Four sessions, one
  glutton → one long bar, three stubs. Hover: tokens in/out, cache hit ratio,
  burn rate (tokens/hr), real dollars for API-key sessions. "Sort by usage"
  reorders the rail.
- **Threshold highlight**: burn rate over a configurable line → amber tint on
  the bar + "high usage" Feed event (rules engine) — the glutton comes to you.
- Per-session usage chip on each card: tokens + est. cost this session/today.
- **Status-bar Max-plan meter**: GLOBAL 5-hour window + weekly headroom. Rail
  bars show the breakdown; together: "62% used — mostly TradingApp."
- Precision honesty: share-of-usage per session is exact; "percent of plan" is
  a global ESTIMATE (plan-limit weighting is unpublished) — never fake per-
  session plan %.
- Mission-control dashboard (Phase 3 core, promoted — see §8) inherits all of
  this per session.
- Mockup v2 note: add usage bars to the sessions rail.

> **As built (audited 2026-09-25) — the ENGINE is done and one of the five
> surfaces is.** The split is worth stating because #715 was filed against this
> section as though the whole thing were missing, and it is not.
>
> Shipped: the transcript ledger (`main/transcripts/usage-ledger.ts`,
> `cost-state.ts`) implementing the counting rule measured above — one
> contribution per `message.id`, later copy replaces earlier, subagent files
> folded in — plus the **per-card usage readout** (`UsageStrip`, E7-01 #787; deleted
> in issue 1961 once it had been unmounted since #1145),
> which showed tokens as the exact primary signal and named which cost source it
> was quoting (our estimate while running, the CLI's own number once ended).
>
> Not built, and all Phase 3 per §8: **sessions-rail usage bars**, the
> **burn-rate threshold highlight + "high usage" Feed event**, the **status-bar
> plan meter**, and **sort-by-usage**. That is the fleet-level half, and it
> shares plumbing with the mission-control and review dashboards — which is why
> §8 and `03-later-phases.md` both say to plan those three together rather than
> shipping the rail bar alone.
>
> ~~⚠️ **One shipped behaviour still contradicts this section.**
> `renderer/src/lib/usage.ts`'s `estimateCostUsd` lives in the renderer's UI
> layer and **defaults an unknown model to Sonnet rates** — it invents a number,
> which the rule above forbids in as many words ("an unknown version must show
> tokens with **no cost**").~~ **Fixed by E40 item 05 (#1288, 2026-10-16;
> AR-P2-12's code consequence).**
>
> - Pricing is now each provider's `usage` capability, in main. Claude's table
>   is `main/providers/claude-pricing.ts`, unchanged rates, calibration test
>   included.
> - The renderer receives `estimateUsd` and only displays it. An absent figure
>   means **no price**: the strip shows a dash, and the status-bar total is
>   counted as short (`≥$X est`, or `no price`) rather than priced at another
>   model's rate.
> - An AI that reports usage per turn instead of in a transcript (Codex) shows
>   its tokens through the same message. It can also carry plan-limit windows
>   (percent used, reset time), which the status-bar tooltip lists.
>
> **Still open for E26, deliberately not done here:**
> - an unknown numeric VERSION of a known family is still priced at the family
>   rate, because refusing it needs a version table, and a missing row there
>   would take the price off sessions that have one today;
> - the table is code, not JSON data;
> - cache writes are not split by TTL;
> - Bedrock and Vertex ids are not normalised.
>
> E26 extends the capability rather than building a second engine.

**Context fill: the meter under the prompt box (#715, 2026-10-09).** A second
number, distinct from spend: how full a session's context window is, 0 to
100%. It is **not** worked out from the transcript. The CLI answers it
directly (`get_context_usage`, measured: `spike/findings/715-context-usage.md`),
so host-don't-reimplement applies: the app shows the CLI's own `percentage`
and knows no model's window size. Rules:

- **Placement:** the right-hand end of the composer's options row, beside
  Compact and Clear (owner, 2026-10-02: "bottom right, under the prompt").
  Stream sessions only; an ended session has no meter.
- **Nothing rather than a guess.** No answer, or an answer with no usable
  figure, draws no meter. Never 0%.
- **Four numbers and the instruction-file list cross IPC, nothing else**
  (`percentage`, `totalTokens`, `maxTokens`, the auto-compact threshold, and
  since #1739 a trimmed copy of the answer's `memoryFiles`). Until #1739 the
  file list stayed in main; the owner's decision (2026-12-14) was "the
  context meter lists the instruction files the session loaded; a click opens
  one". Each row is `{path, type, tokens}` only, at most 50 rows (the rest are
  counted), a path at most 4,096 characters with no control characters. The
  rest of the answer (tools, agents, skills, the grid) still stays in main.
  No list, or an empty one, means no list is shown and the meter is not
  clickable. Clicking the meter opens a popover of the rows, and clicking a
  row opens the file in the §5.30 viewer.
- **The viewer may read exactly the files the CLI listed (#1739).** The user's
  `CLAUDE.md` and auto-memory sit outside every session folder, so §5.30's
  scope would refuse them. Main's `sessions:contextUsage` handler adds each
  listed path to the read scope as a one-FILE grant: resolved, regular files
  only, never the folder, at most 500 for the run. The grant comes from the
  CLI's own answer, and the renderer cannot name a path to it. These are
  files the CLI has already put in the agent's context. **Owner may
  overrule.**
- **Three states, none of them yellow.** The ticket asked for yellow from
  about 60%. §5.32's later rule (#1165) reserves yellow and orange for "a
  session needs you", and a full window is not that. So: plain ink below 60,
  `--status-working-ink` (blue) from 60, `--status-crashed-ink` (red) from
  80. **Owner to confirm or overrule.** The number carries the state; colour
  is emphasis.
- **Form is a user choice** (number, bar, both), one preference for the app.
- **Nothing automatic.** The CLI compacts on its own below 100%; the app
  does not pre-empt it. The hover says where that point is.
- Out of scope, as the ticket says: a rules-engine event at a threshold, and
  wiring §5.6's "window drained" trigger to this number.

**Prompt cache countdown on the card (#1613, 2026-12-15).** Owner, 2026-12-14:
*"build it, off by default. A quiet cache countdown from the transcript's own
timestamps, never guessed from idleness."* A muted readout at the end of the
card's tab-strip readouts: **cache warm · 3m**, then **cache cold**. Setting
**Sessions ▸ Prompt cache countdown**: Off (default) / a clock glyph with the
sentence on hover / always visible. Rules:

- **The rule is the CLI's own, read from the PATH binary (2.1.337, read
  only).** It already judges this for itself: `EAt(usage)` is `"5m"` when
  `cache_creation.ephemeral_5m_input_tokens > 0`, else `"1h"` when
  `ephemeral_1h_input_tokens > 0`; a newest-first walk takes the TTL of the
  newest response that WROTE cache (300000 / 3600000 ms); "expired" is
  `now − lastAssistant.timestamp ≥ ttl`.
- **Start:** the timestamp of the last MAIN-conversation response that
  touched the cache (`cache_read_input_tokens > 0` or any creation tokens),
  from the FIRST transcript copy of that response (closest to the request;
  streaming writes one line per content block, sometimes minutes apart).
  Stricter than the CLI, which runs from any last assistant line.
- **A read-only response** restarts the clock (a read refreshes the entry)
  and keeps the TTL of the newest write. **Both buckets on one response** →
  5 minutes, as the CLI chooses: the 5-minute part expires first, and that is
  when re-writing starts.
- **Nothing shown** when: the setting is Off; the session's process has
  exited; no response has written cache yet in this conversation (only reads:
  the TTL is not in the transcript, and the CLI falls back to config we cannot
  read); a write carries no per-TTL split; a timestamp is missing, does not
  parse, or is earlier than the previous touch; the start is more than a
  minute in the future; after a compaction boundary, until the next response
  (the next turn writes a new prefix whatever the clock says); a non-Claude
  AI (only Claude's transcript is watched).
- **Never moved by** subagent files, sidechain lines or `<synthetic>` lines:
  a subagent's prompt is a different prefix with its own cache.
- **Known limit: an early "cold", never a wrong "warm".** The CLI keeps an
  in-memory journal of main-thread requests (`lastMainThreadCacheRenewedAt`)
  that includes calls it never writes to the transcript, and can renew the
  cache through them.
- **One shared clock** (`lib/prompt-cache-clock.ts`). Minutes are whole and
  rounded down, so each card's next change is a known instant; the clock
  holds ONE timeout for the earliest across all watching cards, wakes only
  the cards whose instant came, and holds none when nothing is warm ("cache
  cold" never changes). No per-card timer, no per-second tick.
- **No colour, no notification.** Muted ink in both states (P3); it shrinks
  before the branch name on a narrow card. The fact rides `sessions:usage`
  (the transcript snapshot's `promptCache`) and the reload pull.

**The plan's usage limit, and "Continue when it resets" (issue 1607, built
2026-12-15).** The first reading of Claude's `rate_limit_event`: the
translator turns it into a neutral `plan-limit` event (`reached` / `warning` /
`allowed`, the reset in ms, the window's own name), and
`sessions/stream-plan-limit.ts` keeps the last one per session. Contract read
off the 2.1.337 binary, no turns run: `spike/findings/1607-rate-limit-event.md`
(`resetsAt` is Unix seconds; only the TOP-LEVEL `status` says requests are
refused; no five-hour window may be assumed).

- **The card:** one line under the title bar, only while the last report is
  `reached` with a reset still ahead: *Usage limit reached · resets 3:40 PM*.
  Anything else, including no report, draws nothing (P6).
- **The action is opt-in per session, and the words are the user's** (Dan,
  2026-12-14: "per session and opt-in only … no setting turns it on for
  all"). The box starts empty; nothing is sent the user did not type. ONE
  timer per session in main (`sessions/continue-at-reset.ts`), checked
  against the wall clock a minute at a time, fired 30 s after the reset
  through `SessionManager.submitPrompt` (the composer's door), and recorded
  in the Feed as a host line (`reset-continue`).
- **The re-check** is what the CLI last said: a later `reached` reset from ANY
  session (the limit is the account's) moves the send instead. `get_usage`
  could answer it directly but its shape is marked experimental; the plan
  meter (E26, issue 1510) owns that reading and the `warning` state.
- **Never around the hold path (issue 1634):** the session exiting, crashing
  or being closed ends the pending continue; it is never held or sent later.
  Any prompt into the session first cancels it. In memory only; an app quit
  drops it. E41 (issue 1541) can absorb it as one kind of scheduled prompt:
  its whole state is the `PendingContinue` record.
- **Not Codex, yet:** Codex's usage capability reports windows but no
  "requests refused" state, so there is no honest "stopped on the limit"
  signal to draw.
- **The CLI's own auto-continue** (`autoContinueAtUsageLimit`) is wired only
  to its interactive terminal UI, read off the binary, so it does not double
  this in a stream-json session; re-check that on a CLI upgrade.

### 5.14 Provider service status

- Poll Anthropic's Statuspage JSON (`status.anthropic.com/api/v2/status.json`,
  `/api/v2/incidents/unresolved.json`) every few minutes.
- Status-bar dot: green/yellow/red + tooltip with active incident summary; incident
  start/resolve emits Feed events.
- **Local corroboration**: if multiple sessions concurrently hit API errors/overload
  responses, raise a "possible provider issue" banner even before the status page
  updates (status pages lag reality). Per-provider once adapters exist.

> **As built, per AI (E40 item 05, #1288, 2026-10-16).**
> - The page is the PROVIDER's: a `statusPage` capability names a Statuspage
>   host. Claude's is the address above, in `providers/claude-surfaces.ts`.
> - The dot follows the DEFAULT provider and asks it on every poll.
> - An AI that publishes no page is never polled. Its dot is `unknown` with the
>   reason `no-status-page`, and the tooltip reads "No public status page for
>   <AI>". Local corroboration still works, since it never needed the page.
> - The dev override (`SWITCHBOARD_STATUS_FEED`) still wins, so the e2e stubs
>   are unchanged.
> - ~~Not done: the state words in `en.json` (`health.state.*`) still say
>   "Anthropic", which is only true while the default AI is Claude.~~
>   **Done, #1316 (2026-10-18).** The state words take `{name}`: whose page it
>   is, carried on the record as `pageName`. The `statusPage` capability may
>   name its owner (Claude's says "Anthropic", since the page covers more than
>   Claude Code); without one it is the provider's display name. A record that
>   names no page says "Status page: …". The setting's words no longer say
>   Anthropic either.

**Status bar** (bottom of main window): service health dot · plan-usage meter ·
active sessions count · attention-queue count.

### 5.15 Dispatch — session-to-session handoff

Motivation (owner-observed, mechanism understood): a code review run in a FRESH
session finds issues that an in-session/workflow review misses. The in-context
reviewer inherits the author's framing and reviews the intent; a clean session must
reconstruct understanding from the artifact alone. The missing context is the
feature — so Dispatch makes context amount a deliberate, per-role choice.

**Role templates.** A dispatch target = saved template: startup/role prompt,
autonomy profile, own identity (icon/color), workspace policy, and a **context
policy**:

| Policy | New session receives | Default for |
|---|---|---|
| Clean-room | Artifact only: diff + task statement + acceptance criteria. No reasoning history. | Code review |
| Briefed | Level-2 handoff package (§5.5): goals, decisions, files touched | Docs, PR authoring |
| Full | Fork-session adoption (§5.5 L3) | Rare; continuation work |

Built-in templates: Code Reviewer, Doc Writer, PR Author; user-defined templates
are first-class.

**Workspace policy.** For review: spawn in a fresh worktree checkout of the
author's branch (reviewer can run tests without touching the author's tree).
Per-template: same-folder | fresh-worktree | fresh-clone.

**Triggers.**
1. Manual: session-card button / command palette "Dispatch → <template>".
2. Agent-initiated: new Session Bus tool `spawn_session(template, briefing)` —
   the author session dispatches its own review when it believes it's done.
3. Automated: rules engine — "on `done` + tests passed → dispatch clean-room
   review". (The owner's existing auto-review workflow, upgraded with fresh eyes.)

**Round-trip.** Dispatched session's result returns as a Feed event on the parent
("Review of @X complete — 3 findings") with one-click "inject findings into author
session" (normal sibling-message delivery, §5.4 policy applies). Optional bounded
loop: fix → re-dispatch → until clean or N rounds → attention queue.

**Lifecycle & lineage.** Dispatched sessions nest under the parent in the sidebar
("↳ Review of X"), are ephemeral by default (auto-archive after result delivery;
linger/pin options like watchers), and lineage is recorded so the Feed can show
the chain: authored → reviewed → fixed → merged. *(Built by #951 — with
**auto-archive downgraded to auto-retire**, because §5.25's archive is Phase 3,
and with "after result delivery" pinned to a precise moment: the `delivered`
outcome, which is what makes ephemerality cost nothing in attribution. The Feed
chain is recorded, not yet rendered. See the as-built block below.)*

**Dispatch vs subagents.** A subagent runs inside the parent session and shares
its fate. A dispatched session is a full peer: own top-level context (the point),
own terminal the user can enter, own permissions, own identity. Skills are how a
session does work; Dispatch is how work moves between sessions. No competitor in
the 2026-07 research expresses this workflow — it composes Session Bus + context
transfer + role templates, all already in the design.

> **As built — E13-01 (#946), the model only.** The role template is real
> (`shared/dispatch.ts`), persisted (`workspace.json` → `dispatchTemplates`), and
> the three built-ins are CODE rather than user data, so they improve on upgrade
> and editing one yields a copy. Both policy unions are closed and complete; the
> **context policy has one place that maps it to a context source**
> (`CONTEXT_SOURCE`), which is what #947 builds against. Nothing dispatches yet.
>
> **Four things this section says that v1 declares and REFUSES with a reason**,
> rather than half-building or silently degrading:
>
> - **`fresh-worktree` and `fresh-clone`** — worktree create/merge-back is Phase 3
>   (#949's scope call). Telling a reviewer it has an isolated checkout while it
>   runs tests in the author's live tree is the surprise §5.7's isolation caveat
>   exists to prevent, so the refusal is explicit.
> - **The `full` context policy** — it needs §5.5 L3 fork adoption (#801), which is
>   experimental and off by default. Falling back to `briefed` would hand a
>   continuation session a summary and let it believe it had the conversation,
>   which is §5.5's own honesty rule from the other end. One table entry is the
>   only line that changes when a later item wires it. **(#947 wired it — see
>   below. The entry is still there; it is now conditional.)**
> - **Triggers 2 and 3** (agent-initiated `spawn_session`, rules-engine
>   auto-dispatch) are Dispatch v2 — #948's scope call.
>
> **Two things this section names that the model deliberately does NOT carry**, so
> the later item that owns them is free to shape them: **ephemerality** (the
> lifecycle paragraph is #951's) and **an icon**. There is no icon vocabulary for a
> session in this app — the one badge slot a card has is §5.11's project-type badge
> — and overwriting it with a role glyph would make one badge mean two things.
> *(2026-10-25: #1433 removed that project-type badge outright, so a card has no
> badge slot at all now. The conclusion stands: colour is what a template
> carries.)*
> Colour is what the rail paints, so colour is what a template carries; the §5.11
> palette moved to `shared/accents.ts` so that a template could name one without a
> second copy of the hex values.
>
> **As built — E13-02 (#947), what each policy actually hands over.** The table
> above is now three implementations, chosen by `CONTEXT_SOURCE` and by nothing
> else (`main/sessions/dispatch-context.ts`). Still no gesture: the bundle is a
> value, and #948 is the caller.
>
> - **Clean-room is a SUBTRACTION, and it is built as one.** `clean-room.ts` is a
>   pure function of an *artifact* — a diff (from `get_session_diff`'s own answer,
>   #764, not a second git call), the task statement, and optional acceptance
>   criteria. It never sees a transcript, a derived block or a context package, and
>   the test suite asserts that against the module's SOURCE TEXT as well as
>   behaviourally, because the obvious implementation — #766's generator with a
>   "leave the reasoning out" flag — puts the withholding one boolean away inside a
>   generator whose whole job is carrying reasoning forward.
> - **Only the OPENING prompt is the task statement.** Later user turns would pass
>   any "no assistant text" filter — they are prose the user typed — and they are
>   exactly the author's framing ("no, do it the other way round"). §5.15's table
>   says *task statement*, so the bundle carries the opening prompt and stops.
> - **Acceptance criteria are caller-supplied, and absent means it SAYS so.**
>   Nothing in a transcript is labelled "acceptance criteria"; extracting the
>   nearest list-shaped prose and printing it under that heading is the same
>   confident-wrong-answer failure §5.5's "Decisions" section refuses.
> - **No diff is three sentences, not a blank** — a clean tree, a folder that is
>   not a repo, and a git that would not answer imply three different next moves,
>   and a reviewer told "here is the diff" and handed nothing reviews an empty
>   change.
> - **Briefed is a CALLER, not a second generator.** It is
>   `sessionContextFor(id, 'package')` — the same call `get_session_context`
>   answers with — and every field is copied. The text a briefed dispatch receives
>   is byte-identical to the text an agent pulling context gets, which is what
>   makes one honesty rule cover both.
> - **⚠️ `full` IS NOW REACHABLE, which reverses one line E13-01 wrote.** #946
>   refused it outright on the grounds that v1 would not build it; #947's spec says
>   *"reachable only with the experimental flag on"*, and it is right — #801
>   shipped. `contextPolicyRefusalKey` takes an optional `DispatchGates`, and
>   **omitted still means refused**, so no caller written before the gate changed
>   meaning. A `full` dispatch is refused three ways, each naming a different fix:
>   the flag is off, the target runs on a different provider (§5.5 — transcript
>   formats are not interchangeable), or the author session has no conversation to
>   adopt yet. The last two need a provider and a record, so they are settled at
>   dispatch time and not in `shared/`: `undefined` from `templateRefusalKey` means
>   "nothing to grey the menu row out for", never "this will work".
> - **⚠️ A COMPACTION SUMMARY IS NOT THE USER SPEAKING, and fixing that changed
>   §5.5's package too.** The CLI writes its own out-of-context recap onto an
>   ordinary non-meta, non-sidechain `type: 'user'` line, so every filter
>   `promptText` applies let it through — model-written prose summarising the
>   author's whole conversation, arriving in the one document built to withhold
>   exactly that. Found in review; the repo's own fixture holds one 14,452
>   characters long. Compaction entries are now dropped at the entry boundary in
>   **both** readers, which means the Level-2 package no longer prints one under
>   **Goal** or among the user's instructions either — it was a misattribution
>   there as well, and leaving it would have been one rule with two answers.
> - **A fork returns an INSTRUCTION, not a document** — `{ sourceSessionId,
>   sourceFolder }`, which is `sessions:create`'s existing `forkFrom` operand. It
>   is the author's native conversation id and the author's folder, neither of
>   which is the dispatched session's; `StartPlan.requestedFork` spends a paragraph
>   on why collapsing them looks right for the same-folder case and silently
>   answers "no such conversation" for the cross-folder one.
>
> ⚠️ **One default was a guess and is marked as one in the code**: the built-in Code
> Reviewer runs at `plan`, chosen for the CLI's own write block (§5.16's plan-mode
> rule says nothing in-app may Allow past it). But exiting plan mode is an approval
> the CLI keeps, so a plan-mode reviewer may park waiting for a human who by
> definition is not watching. **#948 must measure that rather than assume it**; if
> it parks, the default becomes `ask` plus a deny-writes story, and learning it
> before #950 builds the round-trip is much cheaper. **#948 measured it — see
> below.**
>
> **As built — E13-03 (#948), the gesture. Trigger 1 is real.** `Dispatch…` on the
> card's ⋯ menu and one `session.dispatch.<template>` entry per role in the
> palette, both landing in one dialog; a card whose first turn is the briefing;
> and the autonomy question settled by measurement rather than by argument.
>
> **⚠️ THE `plan` DEFAULT SURVIVES, AND THE FEAR WAS REAL ANYWAY.** Probed against
> claude 2.1.280 on the stream transport, written up in
> `spike/findings/e13-948-plan-unattended.md`. Five things, and the fifth is the
> surprise:
>
> - a plan-mode review **finishes unattended** — one run reached `result` in 19 s
>   with **zero** control requests, because a model asked to *report* reports;
> - but the same prompt **reaches for `ExitPlanMode` anyway** when it decides to
>   write its findings down, **and retries after a refusal** — one run asked twice,
>   31.7 s and 36.9 s apart;
> - an **unanswered** one parks the CLI indefinitely (120 s, no `result`) — which
>   in the app means the 300 s `StreamPermissions` deadline, twice, with the
>   attention machinery ringing for a question whose only in-app answer is the one
>   it will get anyway;
> - a **denial costs the findings nothing** — both denied runs produced their full
>   review;
> - and **plan mode's write block holds**, measured twice, including a control at
>   `acceptEdits` that proves the model genuinely tried. **But a plan-mode `Write`
>   does not fail: the CLI redirects it into `~/.claude/plans/`, named after the
>   prompt.** The author's tree is untouched, which is the guarantee `plan` was
>   chosen for — but a dispatched reviewer can leave litter outside anything
>   switchboard tracks, and **#950 should not expect a findings FILE**.
>
> So the fix is the deny-writes story #946 predicted, *underneath* the default
> rather than instead of it: a dispatched session's `ExitPlanMode` is refused **at
> once** (`StreamPermissions.setDispatched`), narrowly — every other held tool on a
> dispatched session is a genuine "this needs a human" and the attention queue is
> the right answer for it. `ask` was never better: it gates `SHELLISH ∪ MUTATING`
> in our own hold policy, so an `ask` reviewer reaching for a write parks on OUR
> hold, having given up the CLI's write block to get there.
>
> **And the mark lifts the moment a person types into the session**
> (`clearDispatched`, called from `sessions:submitPrompt` and from nowhere else).
> Found in review: without it, §5.15's own premise breaks — a dispatched session is
> a full peer the user can *enter and type at*, so a user who opens the reviewer
> they just dispatched and asks it to make the fix would be told "nobody is sitting
> in front of it" while sitting in front of it. A typed prompt is the proof, and it
> is proof precisely because `delivery.ts`'s automatic sibling send does **not** come
> through that channel — an auto-accepted message is a session running with nobody
> there. Two smaller review findings on the same branch: the gain is **duration, not
> silence** (the beep has already fired at the pump one message earlier), and the
> branch must not walk the session back to `working` while a *different* request is
> still held — parallel tool calls make that reachable, and it would hide a genuine
> hold behind a card claiming to be working.
>
> **⚠️ THERE IS A DIALOG, WHICH §5.15's "Dispatch → <template>" DOES NOT ASK FOR**,
> and the reason is a second measurement. #947 found that `taskStatement` answers
> **`"do it."`** for a session started from a slash command — correct, and nearly
> useless, because what precedes it is command plumbing and an `isMeta` line.
> Clean-room is defined by withholding everything else, so that one field has to
> carry the job and it is the field most likely to be empty. A menu row that
> dispatched in one click would hand a reviewer a review of nothing, and #950's
> round-trip would be built on it. So the gesture offers a **task line, prefilled
> and editable**, beside the `acceptanceCriteria` seam #947 already shipped —
> **and a blank line is honoured as a choice**, printing "not known" rather than
> quietly restoring the `"do it."` the user just deleted. The dialog is also the
> only place a refusal that needs a provider or a record (#947's cross-provider
> fork, its no-conversation case) can be read *before* a turn is spent.
>
> **⚠️ BOTH FIELDS ARE OFFERED ONLY FOR `clean-room`, and review is why.** The first
> cut showed them for every role, which was a promise the code did not keep: the
> `context-package` branch reads neither (#766's package derives its own Goal, and a
> second source for one fact is the drift #947 refused), so a user writing a careful
> task for a PR Author got a PR authored from a package that never saw it — and the
> copy asserted the effect too. Hiding them keeps ONE answer per fact and teaches
> something true: clean-room is the policy that needs you to state the task, because
> it has nothing else. It also makes `taskStatement` a genuine THREE-state field —
> absent (read the transcript), empty (the user cleared it), stated — with all three
> reachable from the UI rather than two of them theoretical.
>
> **The briefing never crosses to the renderer, and the template never crosses
> inward.** `dispatch:prepare` builds the document in main and hands back an opaque
> single-use handle that rides `CardParams` to `sessions:create` — the same path
> `forkFrom` already travels. Two reasons the text stays put: a clean-room bundle is
> defined by what it withholds, and panel params are serialized into the saved
> layout, so a briefing in one would write the author's diff into `workspace.json`
> for ever. Inward, only an **id** travels, which is #946's contract stated in the
> type system: `isSaneRoleTemplate` refuses the `builtin:` namespace, so a predicate
> validating a template object would refuse the three templates a fresh install has.
>
> **Single use is the safety property, not tidiness.** A panel param is re-sent on
> every remount and every restart, so without consuming it a reviewer would be
> briefed a second time mid-conversation in the voice of a user who typed nothing.
> A handle that no longer resolves starts an ordinary session and says which card
> lost its briefing — fail-open (P6), because a restored layout must still start.
>
> **⚠️ AMENDED (#1378): except a briefing main HELD AND LET EXPIRE.** The briefing
> lives 15 minutes (`DISPATCH_TTL_MS`). Before this change an expired handle took
> the fail-open path above, so a card that first started late (it sat out of sight,
> or Try again was pressed after the 15 minutes, including on #1318's removed-AI
> card) became an ordinary session on the **default** AI with no briefing. That
> looked like the dispatch while being nothing of the kind, and only the log said
> so. Main now keeps a small, bounded tombstone per expired or cap-evicted handle,
> and a FIRST start carrying one is **refused** with a named answer
> (`notStarted.reason = 'briefing-expired'`: the AI, the role and the sender). The
> card says the briefing expired, offers **Dispatch again** from the sending session
> on the same role, and has no Try again. It writes the fact into its own panel
> params, so after a relaunch (when main no longer remembers) it still does not
> start. ~~The fail-open above is unchanged for the case it was written for: a handle
> main never held, i.e. a dispatched card that had not yet tried to start when the
> app was quit.~~
>
> **⚠️ AMENDED AGAIN (#1400, 2026-10-22): that last gap is closed, and it was
> narrower than it read.** It amends the sentence struck through above: *"The
> fail-open above is unchanged for the case it was written for: a handle main never
> held, i.e. a dispatched card that had not yet tried to start when the app was
> quit."* Measured while closing it (`dispatch.spec.ts`): such a card has no
> session record, and the layout restore drops every session panel with no record
> behind it (`sessions:knownCards`), so after a relaunch it is normally **not
> restored at all** and nothing starts on its behalf. The same holds for #1378's
> refused card, which also never gets a record: its `dispatchExpired` param is what
> keeps it refusing across a remount or Try again within a run, and after a quit
> it is simply not brought back. The panel survives a relaunch only when the
> known-cards read is refused and the restore prunes nothing (#650), and that one
> used to fall open into a plain session on the default AI. It no longer can: the
> renderer writes what the card was dispatched AS into its panel params at
> dispatch time (`CardParams.dispatchedAs`: the AI's name, the role id, the
> sender's id and name, from `dispatch:prepare`'s answer; never the briefing) and
> sends it with `sessions:create`. A FIRST start (no record) whose handle main
> never held and has no tombstone for, carrying those facts, is refused with the
> same `briefing-expired` answer, so the card shows the same message and
> **Dispatch again**. The facts are untrusted renderer input (`dispatchFactsOf`:
> strings only, bounded, unknown keys dropped). What still falls open, by design:
> a card with a record (it ran, and was briefed then), and a card dispatched by a
> build from before this change (no facts in its params). Bringing a never-started
> dispatched card BACK after a relaunch, so it can say its briefing is gone, would
> need main to keep a record for a card that never started; not done.
>
> **⚠️ AMENDED (#1417, 2026-10-24): the drop is now SAID, though the card still
> does not come back.** It amends *"Bringing a never-started dispatched card BACK
> after a relaunch, so it can say its briefing is gone, would need main to keep a
> record for a card that never started; not done."* Dan chose the cheap shape
> over a stub record: the restore reads the saved layout with its own prune
> verdict (`lostDispatches` in `lib/layout.ts`), and every `session-` panel it
> drops whose params carry `dispatchedAs` becomes one banner over the workspace
> (issue 2334; a notice in the Events drawer until then): *"A dispatch to <AI> from "<sender>" was lost before it started."*
> (less when a fact is missing, never invented). It is a banner because the card it is about is gone and the app has no
> in-app toast: its only toasts are OS notifications raised by the rule engine for session events, and
> this is not a session event. Dismiss-only (**Got it**), held in renderer memory,
> never persisted: it says its piece once per relaunch. A refused known-cards
> read prunes nothing and so reports nothing. Not done: a **Dispatch again**
> button on the row (it would need the sender found live and #1378's dialog path
> wired from the banner); a card from a build before #1400 (no facts) is still
> dropped without a word; and a restore that THROWS drops every card with only
> its `[layout] restore failed` log line, dispatched or not.
>
> **What the gesture refuses rather than half-doing:** a dispatch with no
> typed-message transport is refused **before** the spawn, because `submitPrompt`
> needs a stream handle and a live card wearing a role with no instruction in it
> looks exactly like a dispatch that worked.
>
> **Found and fixed in passing, on the line dispatch had to touch:**
> `CardParams.forkFrom` had been written into the panel since #801 and **never
> forwarded to `sessions:create`** — so every "fork this conversation" from the ⋯
> menu since that item landed started an ordinary session, and main's whole fork
> path was unreachable from the UI. Fixed here because #948 needs the identical
> forwarding one field along.
>
> **Still #951's, and deliberately untouched:** lineage nesting ("↳ Review of X")
> and ephemerality. A dispatched card is titled `<role> of <session>` and is an
> ordinary card in every other respect; a title that tried to be the nesting would
> have to be unpicked when the real nesting arrives.

> **As built — E13-04 (#949), the workspace policy. v1 is `same-folder`, and
> that is now said out loud.** The paragraph above wants a fresh worktree for
> review. **It is not built and it is not faked.** A dispatched session runs in
> the author's own folder: `dispatch:prepare` resolves the author session and
> returns *its* folder, the renderer creates the card at exactly that folder, and
> `dispatch.spec.ts` asserts the two are the same place end to end — which is the
> only level at which that can be proved rather than inferred.
>
> **Most of this item was already standing when it was picked up**, which is worth
> recording because the issue queue could not show it: #946 declared the union and
> the refusal keys, #947 wrote the parallel refusal for `full`, and #948 put the
> refusal on the template row and on the disabled Dispatch button. What #949 added
> was the missing half of *declared* and refused, plus the proof.
>
> - **A row names both of its policies now.** It said what the role is handed and
>   never where it runs, which made the refusal unreadable in both directions: a
>   `fresh-worktree` row showed a red sentence refusing a worktree it had never
>   said it wanted, and `same-folder` — the policy that ships, and the one whose
>   consequence a user should know — was invisible.
> - **The dialog names the actual folder**, from `DispatchOptions.folder`. That is
>   **main's `queries.resolve`, the same call `prepare` makes**, not the renderer's
>   copy of the card identity: two descriptions of one folder can disagree, and the
>   one on screen would be the one that spawned nothing. It sits **below** the role
>   list and appears only for a role that **will actually run** — the predicate is
>   the whole refusal, not the workspace half of it. Review caught both: above the
>   list it shifted every row under the pointer as the selection changed, and a
>   workspace-only check printed a folder under a `full` role the fork flag had
>   already refused.
> - **It matters more than it looks.** A reviewer in the author's folder runs its
>   tests against the tree the author is editing. That is precisely §5.7's
>   isolation caveat, and precisely why `fresh-worktree` is refused rather than
>   silently downgraded to this.
>
> **⚠️ THERE IS NO WORKSPACE PICKER, AND THAT IS THE ANSWER TO THE DONE-WHEN, NOT
> AN OMISSION.** The issue offered two: ship the picker with two options disabled
> and labelled (§5.32's "announced as unavailable, not absent"), or ship one value
> and document the gap. Neither is quite available, because **there is no template
> editor to put a picker in** — #948 declined to build one and said so, and the
> only way to author a template today is by hand in `workspace.json`. Building an
> editor to hold a disabled radio button is the half-build this item exists to
> refuse. So the value is **declared where it is chosen** (all three names are
> storable and round-trip through `workspace.json` — pinned by a test named
> "ACCEPTS a policy v1 cannot carry out — storable is not dispatchable") and
> **refused where it is dispatched**, with the reason on the row. When the editor
> arrives it gets the picker, and §5.32 applies to it then.
>
> **What Phase 3 deletes:** the two rows of `WORKSPACE_POLICY_REFUSAL_KEYS`, their
> two sentences in `en.json`, and the `same-folder` condition on the dialog's
> folder line. Everything else — the union, the storage, the DTO field, the row's
> workspace phrase — is already shaped for three answers, and a test now fails the
> moment either union grows without its catalogue sentences, because the dialog
> builds `dispatch.workspace.<policy>` from a union member and i18next renders the
> raw key when it cannot resolve one.

> **As built — E13-05 (#950), the round-trip. This closes Phase 2 exit criterion
> 5.** A dispatched session finishing raises a row on the **author's** card, and
> one click puts its report in the author's composer as an ordinary sibling
> message — so §5.4's rule applies unchanged and the human still presses Enter.
>
> **WHAT "THE RESULT" IS WAS MEASURED, NOT DESIGNED.** The item's plan note said
> it had to be, and the issue said why: *do not design the delimiter first and
> hope the model honours it.* `spike/probes/950/`, written up in
> `spike/findings/e13-950-review-last-turn.md`, drove the real dispatch prompt
> through the PATH CLI four times:
>
> - **the last assistant turn is the findings, 4/4** — including the run whose
>   `ExitPlanMode` was refused at 60.4 s. That is the question this probe existed
>   to ask. #948 reported that a denial "costs the findings nothing", but it
>   measured a TOTAL across every assistant frame; a shape of *review → ask to
>   exit → refused → "understood, I'll stop"* would have produced the same total
>   and made this whole surface deliver an apology to the author. It does not
>   happen: the model answers a refusal by reporting anyway, in the same turn;
> - **it is the LAST turn, not all of them.** Every run opened with 63–94
>   characters of throat-clearing before its first tool call;
> - and the last turn was **byte-identical to the `result` frame's own `result`
>   string** in all four runs — a cross-check that the extraction agrees with the
>   CLI's own answer, and a reason NOT to plumb that frame: `stream-feed.ts` reads
>   no text off it, and a second source for one fact is the drift §5.15's own
>   briefed policy already refused.
>
> So the result is **the last contiguous run of assistant prose blocks from
> `StreamFeed.blocks`** — the same blocks on the reviewer's card, so what is
> injected is what the user can read. A *run* because `assistantIntents` emits one
> block per content item; `thinking` is transparent to the walk and a `tool`,
> `user`, `todos` or `notice` block ends it. No file watcher: #948 already
> established that a plan-mode write is redirected into `~/.claude/plans/`.
>
> *(2026-10-23, #1374 — **a compaction divider is transparent too, like
> `thinking`.** Once the Feed drew a block where the CLI compacts (#1259), an
> automatic compaction in the middle of a reviewer's final reply split the
> collected report at the divider and kept only the half below it. Decided:
> JOIN. Both halves are the model talking to the author; the divider is the
> app's mark, not reply content, and before #1259 nothing stood between them. A
> compaction after a `tool` call still ends the run, at the tool. Flip if a
> real-CLI capture shows the continuation restarting the reply rather than
> continuing it.)*
>
> **⚠️ AND THE PARAGRAPH ABOVE IS WRONG ABOUT ONE THING — "3 findings" CANNOT BE
> PRODUCED HONESTLY.** Four runs of one prompt on one diff enumerated four
> different ways (numbered 0/0/4/0, bullets 7/9/4/10, headings 3/0/3/2), and the
> bullet count is not a finding count in any of them. A regex for a self-reported
> count fired on exactly one run and matched **"the first two problems"** — a
> back-reference inside a maintenance bullet — which would have printed "2" for a
> review that made four. **The row therefore counts nothing.** It names the role
> and the session, and shows the first line the reviewer wrote, which is true by
> construction. *(Issue 1703, 2026-12-14: the built-in Code Reviewer now follows
> the repository-root `REVIEW.md` the way the CLI's `/code-review` does, and opens
> with a line saying whether it did. The row steps over that one leading line,
> since it would otherwise be every row's headline.)*
>
> **⚠️ §5.12's "one item per session" NEEDED A SCOPE, AND THIS ITEM IS WHERE IT
> GOT ONE.** The rule reads *"the session's LATEST ATTENTION STATE"*, and every
> word of it is about state. A dispatch-result is not a state of the session it is
> filed under — it is a report about a session that one dispatched — so
> `EventFeed.ingest` now replaces only STATUS rows. Without that scope the author's
> very next status change deletes the finding, and typing is exactly what a user
> does after being told a review came back. §5.12's own event table has always
> named rows that belong to no status ("Context handoff A → B", "Subagent
> finished", "Git: commit created"); this is the first of them built, and the
> second consequence is that **Dismiss is by event id now** — a session can own two
> rows, and dismissing the finding must not take its held permission with it.
>
> **IT IS IN THE QUEUE AND DELIBERATELY NOT AUDIBLE** — until it is delivered, at
> which point `outcomeNeedsYou` takes it out. `queueable` takes it, ranked
> just above `done` because it is finished work with a BUTTON on it rather than an
> invitation to go and look. `notifier.ts`'s `isAttention` does not: the reviewer's
> own `done` fired the beep a moment earlier on its own card, and a second signal
> for one fact is the duplicate #948's review argued against. That split is §5.12's
> own line — the feed is the log, the queue is the to-do list — with the beep as
> neither.
>
> **The inject is `SiblingDelivery.send`, unwrapped.** Not a path of its own: the
> hold/submit split, #765's auto-accept toggle, the loop breaker and the
> forgery-proof `[Message <ref> …]` header all apply to a finding exactly as they
> apply to anything one session sends another, and a second delivery path would be
> a second answer to §5.4's one non-negotiable rule. The report is capped at
> `SIBLING_MESSAGE_CHAR_CAP` **before** the send, because `delivery.ts` refuses an
> over-cap message rather than cutting it — uncapped, a long review would fail at
> the click with a sentence about shortening text the user did not write.
>
> **⚠️ FOUR REVIEW FINDINGS, AND THE FIRST WOULD HAVE MADE THE FEATURE USELESS ON
> A REAL BRANCH.** `capText` slices to its limit and *then* appends
> `…[truncated]`, so a report capped at `SIBLING_MESSAGE_CHAR_CAP` came out
> **thirteen characters over it** — and `delivery.ts` refuses an over-cap message
> rather than cutting it. Every review long enough to be shortened would have
> shown "(report was shortened to fit)", offered the button, and answered *"shorten
> it and send again"* about text the user had not written: verbatim the outcome the
> cap's own comment said it existed to prevent. The probe's reviews ran 1,663–3,289
> characters on a ten-line diff, which is exactly why it was invisible. The old test
> asserted the marker and the head and never the LENGTH. Three more: a report
> carrying a control character was permanently unsendable for the same reason
> (stripped at extraction now, on `stripUnsafeControls`' own "a context drop has no
> sender" argument); `inject` read-awaited-deleted, so two Events surfaces could
> deliver one report twice (reserved in main now, released on refusal); and the
> refusals were forwarded to the screen as **English written for an agent** — "Its
> earlier output can still be read with get_session_output" — so they are catalogue
> keys now, with delivery's own sentence kept as the tooltip.
>
> **AND THE ROW CARRIES THE OUTCOME, NOT THE COMPONENT.** (The row is the notice on
> the author's card since issue 2334; the reasoning is the same.) The first fix for a
> second finding — a spent button still armed on a card drawn anew, as in a popped-out
> window — was to retire the row outright, which took the confirmation with
> it: the user clicked Inject and watched the row vanish, with nothing anywhere
> saying where the findings had gone, and the composer they went to is very often
> on a card that is not the visible one. The answer is a fourth outcome,
> `delivered`, with `chars: 0` and a `submitted` flag. It is **`ready`'s
> relationship to `done` one family over** — the row stays listed, says whether the
> block is waiting or already ran, offers no button on any surface, and
> `outcomeNeedsYou` takes it out of the queue. A confirmation held in `useState`
> could not have worked anyway: re-raising the row mints a new event id, React
> remounts on the `key`, and the state is gone at the moment it is earned. One red
> e2e to learn.
>
> **Never silence, and the failure paths say which failure.** `reported`, `silent`
> and `ended` are three different facts the author acts on differently; a session
> that died after writing its findings still hands them over (`ended` with a
> report), and one that finished with nothing offers no button, because
> `delivery.ts` refuses an empty message and a button that cannot work must not be
> offered. An inject that is refused **keeps** the report: a card that was
> momentarily full or a window that did not confirm must not cost the user a
> finding on one badly-landed click.
>
> **Held in memory, keyed by live session, and asymmetric on teardown.** The link
> dies with either end; a held REPORT dies only with its author. Closing a finished
> reviewer's card says nothing about the finding, and holding the report in main is
> precisely so it can outlive the session that produced it. What a departed
> reviewer costs is attribution — `SiblingDelivery` resolves the sender from the
> live id and falls back to "(unknown session)" rather than guessing, which is its
> own stated rule. **#951 should read that line before it makes dispatched sessions
> ephemeral**, because auto-archiving the reviewer is what turns a rare case into
> the normal one. **It did — see below; the answer is the trigger, not a new
> attribution mechanism.**

> **As built — E13-06 (#951), lineage nesting and ephemerality. E13 is closed.**
> The lifecycle paragraph above is built, with one word downgraded and said out
> loud: **v1 auto-RETIRES, it does not auto-archive.** Session archive is §5.25 and
> is Phase 3, so the ephemeral path is the existing close path
> (`forgetClosedCard`) and the manual says "closed" rather than implying history is
> kept. The archive upgrade inherits the policy; what it changes is where the
> session goes, not when.
>
> **⚠️ THE ATTRIBUTION WARNING ONE PARAGRAPH UP IS ANSWERED BY ORDERING, AND THAT
> IS THE DESIGN.** The obvious reading of "auto-archive after result delivery" is
> *retire when the reviewer finishes*, which would make `(unknown session)` the
> normal sender of every injected finding — and the alternative, capturing the
> name at dispatch and handing it to `SiblingDelivery`, would have put a
> caller-supplied sender on a channel whose ID-only rule exists because
> "attribution is the one thing here that must not be approximate".
>
> Neither was needed. `DispatchResults.inject` raises the `delivered` row **after**
> `send()` has returned, i.e. after `sender(callerId)` resolved the reviewer's name
> off its live id — so triggering the retire on that row means the reviewer is
> alive at the one moment attribution is taken. Ephemerality and exact attribution
> are **ordered**, not in tension.
>
> Generalised, it is one rule with no special cases: **a dispatched session retires
> when it OWES NOTHING**, and "owes" is exactly `offersInject(dto)` — the predicate
> the row's own Inject button is drawn from, now a shared function precisely so the
> two cannot drift. `delivered` sets `chars: 0`; so does `silent`; so does an
> `ended` run that wrote nothing. The consequence is stated rather than discovered:
> **a report the user never injects never retires its reviewer**, because
> "ephemeral" must not be able to mean "threw away a finding you had not read".
> It also keeps the teardown safe by construction — the retire closes the CHILD, so
> `DispatchResults.forget` matches no held report (those are keyed by author) and
> `EventFeed.forget` drops no row (those are filed under the author).
>
> **The nesting went INTO `railOrder`, which is the constraint the issue named
> first.** Rail order is derived and there is exactly one derivation; `Ctrl+1..9`
> counts against the same call. So the layering is four deep now — bucket order,
> manual order (#559), **pinned first** (§5.8), **nesting** — and the new layer is
> last, applied **per pin block**. §5.8 wins: a child follows its author only where
> doing so does not cross the pinned/unpinned boundary, which is `planReorder`'s
> existing rule for a drag reused rather than re-decided, and which is also what
> keeps `SessionsRail`'s sticky pinned PREFIX contiguous.
>
> **⭐ AND THE DEPTH IS A FACT ABOUT THE PLACEMENT, NEVER A LINEAGE LOOKUP.** A row
> is reported nested only if the pass really put it under its parent's subtree in
> this bucket and on this side of the pin. Every case where it could not — the
> author closed first, an author in another group, a cycle out of a hand-edited
> blob — falls out as depth 0, and the rail draws no `↳` because there is no depth
> to draw it from. Deriving the connector from `lineage.has(id)` instead would have
> satisfied the done-when's sentence in the common case and drawn an arrow pointing
> at a row that is not above it in every other. One pass, one answer.
>
> **Persisted, keyed by CARD id**, in the ui blob beside pins, presentation,
> policies, layout and the manual order — because a live id churns on every resume
> and because "who dispatched whom" is still true of two cards in a relaunched
> workspace, neither of which is running. That is the one thing about this surface
> that is NOT in-memory like the round-trip it follows.
>
> **§5.6's words, reused; §5.6's code, not.** Two deliberate departures. `keep`
> rather than `pin` as the third value, because the per-card pin already means
> "exempt from every bulk operation" and a setting value also called `pin` that
> pins nothing is one word meaning two things — which is also why there is no
> per-session override: the pin is it, and it is one gesture. And **30 seconds, not
> 10**: a watcher is a read-only panel whose content you have been watching stream,
> a reviewer's card is a document the notice has just invited you to go and
> read.
>
> The pin exemption arrives through `lib/pinning`'s `closableCards`, which its own
> header names "any future auto-eviction" as the seam it was waiting for. It is
> **re-asked at fire time**, and review turned that from a nicety into the shape the
> whole surface rests on — **five things spare a card, and three of them were
> missing from the first draft**: findings it owes *as an author*, an unsent draft,
> a crash. Plus the two it had: a pin, and a session working again.
>
> **⚠️ REVIEW FOUND THREE BLOCKERS, AND EACH ONE IS A GENERAL LESSON RATHER THAN A
> TYPO.**
>
> - **"Owes nothing" had only been asked in one direction.** §5.15's chain and
>   `MAX_RAIL_DEPTH`'s own comment both contemplate a reviewer dispatching its own
>   reviewer — so the ephemeral card can BE an author. A dispatches B, B dispatches
>   C, B's report is injected: B owes nothing as a reviewer and became a candidate
>   while C's report sat held under author B. Closing B runs
>   `DispatchResults.forget(B)` and `EventFeed.forget(B)`, which between them delete
>   that report and its row. C's review would have vanished, unread, with no trace.
>   `owesAsAuthor` closes it, at fire time, because the grandchild can finish inside
>   the linger.
> - **A SPARED card was re-armed.** The `delivered` row lives in main's feed for as
>   long as the author's card does, so "is a timer pending" is not idempotent across
>   a sparing: a reviewer the user deliberately typed at was spared, and then armed
>   again on the very next fleet-wide notification, and would have closed thirty
>   seconds after the turn finished — taking the draft with it. The verdict is now
>   recorded against the ROW's event id, which also keeps "spared" from being
>   permanent: re-raising a result mints a new id, so a genuinely new report re-opens
>   the question while the judged one stays judged.
> - **`stepRow` and `canStep` had come apart.** The rail's menu item asked
>   `canStep` (which is `stepReorder`) while the click ran `planReorder` with a
>   hand-computed index — identical until #951 gave a row a subtree to step over.
>   The result was **Move down drawn enabled and doing nothing** on any session that
>   had dispatched one, breaking the invariant the menu asserts about itself. Both
>   go through one function now. Nothing covered the menu path with a lineage, which
>   is exactly why it got through, and that test exists now.
>
> Found while wiring the keyboard, and then found again by review from the other
> side: **a step has to aim at a SIBLING boundary in both directions.** Moving down,
> the row in the way is your own child; moving up, it is somebody else's — and
> landing between a parent and its child is a position the nesting pass immediately
> undoes, i.e. a command greyed out for no reason a user can see. `subtreeSpan` and
> `rootAbove` are the two halves of that.

### 5.16 Approval surfaces — rich edit review

Pain point (owner, VS Code extension): edit approvals are a tiny checkbox on an
opened file tab, or a jump back to the session tab. switchboard.ai replaces the
approval UI entirely rather than decorating it.

> **⛳ Plan-mode rule (owner decision 2026-07-23) — RETIRED 2026-09-26 (#952).**
> It said: *plan sessions are NEVER held in-app*, because a hook
> `permissionDecision:'allow'` bypasses the CLI's whole permission system —
> including plan mode's write-block — so an in-app Allow would let a "read-only
> planning" session write files.
>
> **The hazard was real and it was a fact about HOOK SEMANTICS, not a product
> rule.** It lived in exactly one place, `GATED.plan = []` in
> `hooks/hook-listener.ts`, and it went with the hook hold path. On the control
> channel an in-app verdict is answered *into* the CLI's permission system as a
> `can_use_tool` response rather than around it, so there is nothing to bypass: a
> plan-mode session's requests are held in-app, and that is safe. The CLI's own
> plan enforcement remains authoritative, which is the half that never changed.
>
> **MEASURED 2026-10-03 (#588), and the sentence above needs one qualifier.**
> Ordered to run a command or write a file, a plan-mode session sent no request
> for either — it sent `ExitPlanMode`, the plan-approval prompt — and **an
> in-app Allow on it takes the session out of plan mode** (the CLI announces
> `permissionMode: default`). (A question, `AskUserQuestion`, is asked in plan
> mode like anywhere else; other request kinds were not measured.) That is the CLI's
> own behaviour, not a bypass, and it is why the bar must be shown: with no
> terminal it is the only place a plan can be approved. But "safe" does not mean
> "read-only whatever you click", which is what the manual had come to say.
> `spike/findings/588-plan-mode-permission-bar.md`.
>
> **What survives with teeth is narrower and already built:** a **dispatched**
> session asking to leave plan mode is refused at once, because nobody is
> watching it (`sessions/stream-permissions.ts`, #948's probe). If you came here
> following a comment about plan mode, that is the rule you are looking for.
> Also settled: "Allow all (this session)" is scoped to the LIVE session
> (a respawn/resume prompts again), held requests QUEUE per card, a hold
> auto-surfaces the Session tab, and pending holds replay to a reloading
> renderer so a missed push can never park the CLI.
> Refined 2026-07-23 (owner's phantom-beep find): allow-all is answered in
> the MAIN process — a granted session's gated calls never hold, never
> emit needs-permission, never beep; the grant dies with the live session.
> **Nobody to ask means REACHABILITY, not existence (2026-10-17, #1277).** The
> no-window gate asked only whether a window existed, so an off-screen window
> held every request its full 300 s and then denied it. A window nobody can
> reach (hidden, off every attached display, no display attached), with no
> visible popout, now takes the same deny-at-once branch as no window, with
> its own wording. **Minimized counts as reachable**: its taskbar button and
> §5.9's actionable toast both reach it (`MINIMIZED_IS_REACHABLE`, one
> constant; flagged to the owner). Not-yet-shown and displays-settling count
> as reachable too. The verdict stays **deny** (#319: a `can_use_tool` has no
> "no opinion" answer); `failOpen` was renamed `denyUnanswered` so the name and
> log line say so. Every nobody-answered denial tells the model to **stop and
> wait for the user** rather than "ask again". Only an undeliverable answer,
> where a person was present, still says retry. Any visible popout counts for
> every session (it fails toward holding). **Open:** §5.9's actionable toast
> can answer while the window is off-screen too, but the gate declines before
> any toast is raised; toasts are off by default, and whether they should keep
> an unseen window "reachable" is the owner's call, alongside the minimized one.

**Mechanism.** `PreToolUse` hook on `Edit|Write|MultiEdit` fires BEFORE execution
with the full proposed change (file path, old/new content) and can RETURN the
permission decision (allow / deny / ask). Flow: hook fires → switchboard.ai renders
the change → user decides → hook returns decision → CLI proceeds. The TUI prompt
never appears. Hook-timeout fallback: no response in time → "ask" → normal
terminal prompt (nothing ever blocks on switchboard.ai).
*Verification spike needed early:* exact decision semantics vs the TUI's richer
options ("yes, don't ask again"). ~~Fallback plumbing if hooks can't express it:
detect prompt via Notification hook, render our diff, send keystrokes to PTY —
same UX, uglier mechanism.~~ **That fallback is REJECTED (2026-07-31).** It is
screen-scraping a decision the CLI kept, which the amended P7's third line
forbids outright and PHILOSOPHY §5 records as precedent (S-09 option 3): a
mis-parse answers the wrong question on the user's behalf. Where hooks cannot
express it, the answers are the stream-json transport (below) or saying plainly
that the decision lives in the terminal (§5.10's handoff bar).

> **⛳ The mechanism above is HISTORY (added 2026-08-01 as E18-01; closed by #952,
> 2026-09-26).** Everything described above is the **PTY transport's** approval
> path — a `PreToolUse` hook held open while the user decided — and it was bounded
> by the hook ceiling recorded in §5.2: a hook's `allow` does not satisfy the
> CLI's `.claude/` safety check, so those prompts could not be answered here at
> all.
>
> **The approval path is now the control channel, and only that.** The CLI
> delegates the same decision as a `can_use_tool` control request: richer payload
> (`decision_reason`, `decision_reason_type`, `permission_suggestions`), no
> hold-and-release dance, and the `.claude/` case included. `PreToolUse` is no
> longer registered at all, so a gated tool call no longer costs an HTTP round
> trip through the hook listener on top of the request that was already carrying
> the decision.
>
> The hook listener itself **stays**, as the STATUS channel — `Stop` is the done
> authority (S-06). Retiring it outright is **E18-15**, which needs `hook_callback`
> on the control channel to take over `SessionStart` / `Stop` / `PostToolUse` /
> `Notification` first, and which this item unblocks.
>
> *(This note used to say the plan-mode rule was "one of the things E18-11
> re-examines". That was a mis-citation carried into #952's own issue body:
> E18-11 is plan mode / `ExitPlanMode` / `AskUserQuestion` and is still half
> unmeasured. The deletion is **E18-16**.)*

**The approval card.** Session identity banner (color stripe · icon · name · task
label) + file path + full Monaco diff (side-by-side/inline) + button row:
Approve · Approve all in this file · Always allow for this session (writes
allowlist via §5.9 learner) · Deny · **Deny with feedback** (objection text is
returned as the denial message so the agent knows why).

**Placement modes** (user preference):
1. **Session-flip**: the session card flips to review mode — diff + approval bar
   on top; flips back on decision. Best when already watching that session.
2. **Review queue pane**: pending approvals from ALL sessions line up in one
   surface; arrow through, Enter to approve — a PR-review flow for live agent
   edits. Feeds the attention queue (§5.8); batch-groups similar prompts.
3. **Floating approval window**: pops centered above other apps, decide, gone.

**Grouping.** Multi-file logical changes group into one card: file list +
per-file diffs; approve the batch or cherry-pick. Non-edit permissions (Bash,
reads) get simpler cards — command + cwd + allow/deny — same banner, same keys.

> **As built (E10, audited 2026-09-25) — this section is the one the app is
> furthest behind, and it is the epic the plan called "the crown jewel."**
>
> What ships and works: the `PreToolUse` hold and decision round-trip (E10-03),
> the inline bar on the Session tab (E10-04), **session-flip** as the placement
> mode, batch grouping across sessions with per-member and approve-all buttons
> (E9-11's `BatchApprovalBar`), always-allow-for-this-session, and deny. A real
> permission is answered in-app without touching a TUI — exit criterion 3 is
> genuinely met.
>
> **Never an Allow beside a text nobody can read (2026-12-25, issues 2203 and
> 2216).** Every approval card says when it does not show the whole request
> (`lib/preview-cut`: a field is named unless it is known to be shown), and
> **Read all of it** opens a window with every field uncut. On a session's own
> bar a command or a diff squeezed below a few lines holds its Allow buttons back,
> unless all of it is on screen (`lib/approval-room`, the rule of the PM session's strip), and that window has
> Allow and Deny, so there is always a way to answer. For a diff that is the
> owner's decision of the same day: #1751 had left its Allow working.
>
> **Four things in the paragraphs above do not exist**, and none of them is
> tracked by an issue as of this audit:
>
> - **The diff is not Monaco.** It is two `<pre>` panes tinted with the diff
>   tokens and **truncated at 1500 characters each**. For a one-line edit that is
>   honest and fast; for the multi-file change this card exists to review it is
>   not a review surface at all. Monaco is already in the bundle and already
>   diffing in the Changes tab, so this is wiring, not new capability.
> - ~~**"Deny with feedback" is absent.**~~ **SHIPPED 2026-09-28, P2-E22-02
>   (#973)** — see the as-built note below this list. The audit's stated cause
>   (~~"the decision wire is `'allow' | 'deny'` with no message field"~~) was
>   **corrected 2026-09-26 while sizing #973: the wire already carried the
>   message**, and the feature was missing because no renderer surface ever
>   supplied one — `App.tsx`'s `decideHeld` was typed `(requestId, decision)` and
>   dropped the argument. It landed as a text field and one threaded parameter,
>   as that correction predicted. **Two days running, a gap's stated *cause* was
>   wrong while its existence was right; the lesson is the one the audit was
>   called to teach — size against the code, never against the note describing
>   the code.**
> - ~~**"Approve all in this file" is absent.**~~ **SHIPPED 2026-09-28, P2-E22-03
>   (#974)**, together with the revoke surface for BOTH rungs — see the as-built
>   note below. The audit was right that the middle rung was missing and did not
>   notice the larger thing beside it: the TOP rung could not be taken back.
> - **Review queue pane (mode 2) and floating approval window (mode 3) are
>   absent.** Only session-flip exists, so "placement modes (user preference)"
>   describes a preference with one value. Mode 2 is on §8's Phase 2 list and is
>   a genuine gap; mode 3 is not, and should be treated as Phase 3 or dropped.
>
> **Why this matters more than the item count suggests.** The owner's stated #1
> pain was TUI approvals, and the *interception* half solved it. What is missing
> is everything that makes the answer INFORMED — a real diff to read, a reason to
> send back, a per-file rung, and one place to work through a queue of them. The
> honest summary is: approvals are unblocked, not yet reviewable.
>
> **RESOLVED 2026-09-26 — the four above are now scoped, and three of them are
> filed.** Owner scope call: **E22, Approval surfaces v2** takes the Monaco diff
> (#972), deny with feedback (#973) and approve-all-in-this-file (#974) into
> Phase 2; **#974 also picks up a revoke surface for standing grants**, because
> sizing it found that "Always allow for this session" is a **one-way door** —
> the grant lives in `StreamPermissions.allowAllSessions`, is cleared only by
> `forgetSession`, and nothing in the renderer can take it back. Adding a second
> standing grant beside an unrevocable one would have doubled that rather than
> noticed it. **Mode 2 (review queue pane) and mode 3 (floating window) both go to
> Phase 3**, which means "placement modes (user preference)" stays a preference
> with one value for the rest of Phase 2 — said plainly here rather than implied
> away. Plan: `docs/plans/04-phase-2-switchboard.md` → E22.
>
> **⚠️ AND A FIFTH THING, FOUND WHEN THE OWNER ASKED WHAT THE GAPS ACTUALLY WERE
> (2026-09-25) — THIS ONE IS A DEFECT, NOT A MISSING FEATURE. Filed as #953.**
>
> The bar previews the tool input with exactly two branches: `command` (a `<pre>`)
> and `old_string` + `new_string` (the pane pair). But the default `ask` autonomy
> gates all of `MUTATING = ['Write', 'Edit', 'MultiEdit', 'NotebookEdit',
> 'WebFetch']`, so:
>
> | Held tool | What the user is shown |
> |---|---|
> | `Bash` | the command — fine |
> | `Edit` | old and new text, ~6 lines visible, truncated at 1500 chars each |
> | `WebFetch` | the URL — fine |
> | **`Write`** | **the file path. Nothing else.** |
> | **`MultiEdit`** | **the file path. Nothing else.** |
> | **`NotebookEdit`** | **the path. Nothing else.** |
>
> `Write` is how an agent creates a file and how it replaces one wholesale, so
> **Allow on a `Write` is a blind signature.** `argumentDetail`'s key/value fallback
> exists and the bar never reaches it. Identical on both transports — Direct passes
> the CLI's own `input` straight through.
>
> This reframes the four gaps above. Those make the answer *less good*; this one
> makes it *uninformed*, and an uninformed prompt teaches the user to turn autonomy
> up to escape the friction — the exact opposite of what this section is for. The
> fix needs no Monaco: a branch per tool shape plus a default branch, so the next
> mutating tool the CLI invents degrades to a key/value dump rather than silence.
>
> **✅ FIXED the same day (#953).** One `ToolInputPreview` rendered by BOTH bars
> — the card's own and the grouped band — because a body that differed between
> them would show the user two things and call them one question, which is the
> rule `permission-batches` already writes down for the summary line. A branch
> per shape (`command`, `edits[]`, old/new, `content`, `new_source`) and then a
> **default** branch, which is the load-bearing one.
>
> **Two measurements made the default's case, in both directions, and neither
> was guessed — both came off the CLI on PATH rather than out of a client.**
> `NotebookEdit` keys its path **`notebook_path`**, not `file_path` (the
> binary's own tool→input map), so it had been slipping past `argumentSummary`
> for months: it was the one gated tool that named nothing *and* showed
> nothing. And **`MultiEdit` has disappeared from the published
> `sdk-tools.d.ts` by claude 2.1.280** while still being listed in the binary's
> own `["Write","Edit","MultiEdit","NotebookEdit"]` edit set. Tools arrive,
> tools leave, and tools rename their keys — so a list of names is not
> something a permission surface may depend on being complete.
>
> **AS BUILT, 2026-09-27 (P2-E22-01, #972): the 1500-character clip is GONE and a
> file change is a real Monaco diff.** `Edit`, `Write` and `MultiEdit` — dispatched
> by SHAPE, in `lib/approval-diff.ts` — render in the diff editor the Changes tab
> runs, with the same side-by-side / inline control and the same measured
> narrow-column floor (§`5.24`, #532). A `MultiEdit` renders as separate changes in
> apply order, forced apart by a separator line present identically on both sides so
> Monaco breaks its hunks on the change boundaries rather than merging adjacent ones.
> The bound is now 200k per side and 400k per payload, and when it bites the card
> NAMES what it withheld in changes, lines and characters instead of appending an
> ellipsis. Monaco sits behind `React.lazy` + `Suspense` with the old panes as the
> fallback, so a body that fails to load leaves the question answerable rather than
> blank — which is also why `ToolInputPreview` is still live: it is the non-diff
> renderer AND the fail-open fallback.
>
> Everything with ONE side keeps the panes and keeps the clip: a `Bash` command, a
> read, a `NotebookEdit`'s `new_source`. A diff editor showing "everything added"
> tells the reader less than a tinted pane does at far greater cost.
>
> (This paragraph read: "The 1500-character clip and the short scroll boxes are
> untouched and remain the Monaco item's question. What changed is that a clip now
> SAYS it clipped." That item is #972 and it is done.)
>
> **AS BUILT, 2026-09-28 (P2-E22-02, #973): the button row's fifth entry is real,
> and the interesting half was the WORDING, not the field.**
>
> **Deny with feedback…** sits beside **Deny** on the card bar (and on each held
> request in the Events drawer, until that went with issue 2334). It opens a bounded objection field — focus lands
> in it, Enter sends, Shift+Enter newlines, Esc cancels, 500 characters, the same
> constant `StreamPermissions` clamps to on main's side of the wire, where control
> characters are stripped and an all-whitespace objection falls back to a bare
> denial. It is **not** on the grouped band (§5.8's octomux card), including its
> per-member rows; `BatchApprovalBar`'s header gives the two different reasons.
>
> ⚠️ **THE WIRE ALWAYS CARRIED IT, AND WHAT WAS ACTUALLY BROKEN WAS WORSE THAN A
> MISSING FIELD.** `HookListener.verdict` composed the denial the CLI feeds
> straight to the model, and #94 had already learned what happens when it reads
> like infrastructure: "Denied from switchboard" made Claude announce it was
> "getting blocked by something called switchboard" and route around the refusal
> with a second tool, then a third, until it got what the user had refused. #952
> deleted `verdict` with the rest of the hook permission API — and the stream
> path, now the only path, had never been given that fix. Its default was
> `'Denied in switchboard'`: the bug's own wording, shipped as the only denial
> text in the app for two days. #973 restored `verdict`'s framing verbatim.
>
> **The objection is CARRIED, never SUBSTITUTED**, which is the one design
> decision here worth not re-litigating. Both old implementations swapped the
> reason in for the framing (`reason ?? denied`, `reason || 'Denied in
> switchboard'`), so the more useful a user's feedback was, the weaker the denial
> became — an objection like "use the other file" would have reached the model as
> an actionable note with no do-not-route-around rule attached at all. The framing
> is unconditional; the user's words follow it under an attribution, so an
> objection phrased as an instruction is not read as switchboard's own rule.
>
> (Struck above: the audit's claim that this feature was absent because the wire
> had no message field. It had one. §8's table carried the same wrong cause and is
> corrected there too.)

>
> **AS BUILT, 2026-09-28 (P2-E22-03, #974): the ladder has its middle rung, and
> — for the first time — a door back out of the top one.**
>
> **Approve all in this file** sits between **Allow** and **Allow all (this
> session)**, in §5.16's own order, on any request that names a file. Which key
> that is comes from `shared/tool-paths.ts`, imported by BOTH ends: the renderer
> decides whether to offer the button and for which path, and main decides
> whether a later call falls under the grant. Two key lists would mean a button
> that granted one path while the router matched another — a standing auto-allow
> on a file the user never saw — which is why that list is on the boundary rather
> than being a fourth renderer-side copy.
>
> The grant is scoped exactly like allow-all per the 2026-07-23 refinement: held
> in **main** (`StreamPermissions.filesAllowed`), keyed by LIVE id so a respawn or
> resume asks again, cleared in `forgetSession`, and a granted call is answered at
> the server — no hold, no `needs-permission`, no beep.
>
> ⚠️ **THAT LAST CLAUSE COST A SIGNATURE CHANGE ONE LAYER UP, and it is worth
> knowing why.** `SessionManager`'s hold suppressor was `(sessionId) => boolean`,
> which is enough for allow-all — a property of the SESSION — and not for a
> per-file grant, which is a property of the REQUEST. `streamStatusEvent` maps
> `can_use_tool` to `permission-held` at the pump, one message BEFORE the router
> sees it, so without the message the card would have flashed
> `needs-permission`, filed an event and beeped for a call it was about to
> answer in the same tick. It now takes the message and asks
> `StreamPermissions.willAutoAllow`, which is one question ("will this be
> answered at the server?") replacing `isAllowAll`, a question that was only ever
> the same one because there was only one answer.
>
> **THE FOLD RULE'S REAL JOB IS NOT THE ONE THE ITEM ASKED FOR.** The done-when
> says a relative and an absolute reference to one file must be one grant. Read
> from the PATH CLI (2.1.280): *"The file_path parameter must be an absolute
> path, not a relative path"* — so that is a model mistake the CLI itself
> rejects. What actually happens is **two absolute spellings**: the captured
> `can_use_tool` payload spells a Windows path `C:/p/.claude/...` with forward
> slashes, while anything else on the platform uses backslashes. `path.resolve`
> settles separators and `..`; `HOST_STYLE.caseInsensitive` (the #683 precedent,
> read from the same constant the read-scope check uses) settles case. Relative is
> still handled, against the session's folder — and **fails closed** when the
> folder is unknown, because resolving against the app's own `process.cwd()` would
> key a grant to a directory with nothing to do with the session.
>
> **THE REVOKE SURFACE IS A SECTION IN THE CARD'S ⋯ MENU, not a dialog**, and it
> renders **when it is empty**. A modal would be heavier than the fact it manages,
> and the menu is already where this card's other standing preferences live. The
> empty state is a requirement rather than politeness: the defect is a grant you
> cannot see, and a section that appeared only when it had something in it would
> be indistinguishable from the feature not existing. The ⋯ button also carries a
> dot and says the count in its accessible name, because a session under allow-all
> **cannot ask** — so "it has not needed me" and "I told it not to bother me" look
> identical from the outside, which is the half of the one-way-door defect that
> survives even once a revoke exists.
>
> **Two sets in main, not one union**, and that is the shape the item is sized
> around: "revoke the blanket grant but keep the three files I actually meant" has
> to be expressible, because it is the gesture a user reaches for after a
> mis-click on a bar.
>
> ⚠️ **ONE BUG THIS ITEM WROTE AND ITS OWN TEST CAUGHT**, recorded because it is
> the #563 hole reopening from a new direction: the per-file branch had no
> `!isQuestion` guard, so an `AskUserQuestion` whose input happened to carry a
> `file_path` under an active grant would have been auto-allowed — and the CLI
> reads a bare allow on that tool as *"The user did not answer the questions."*
> The user's question would have been silently skipped from the one path that
> pushes nothing to a renderer. Both branches carry the rule now; the conditions
> are independent and neither can be left to the other.

### 5.17 MCP Manager & slash-command surfaces

Slash commands (`/mcp`, `/model`, `/compact`, …) work natively in the Terminal
tab — it's the real CLI. On top, GUI sugar that never forks CLI behavior:

- **MCP Manager pane**: all configured MCP servers with scope (project `.mcp.json`
  / user settings / Session Bus auto-attached), health status, add/remove.
  Implementation: read the real config files; mutate via the real CLI
  (`claude mcp add/remove`). Since issue 1629 an add uses `claude mcp add-json
  <name> -` with the server's JSON on stdin (CLI 2.1.327+), so env and header
  values never sit on a command line; older CLIs keep `mcp add` (measured in
  `spike/findings/1629-mcp-add-json-stdin.md`).
  Per-session view (what THIS session sees) and global view (all scopes).

  **Four corrections from building it (#632, #714, #723), because §5.17 as
  written was wrong about all four:**

  - **`claude mcp list --json` does not exist.** `mcp list` and `mcp get` take
    no options beyond `-h` and print human text with emoji in it. The listing is
    read from the config files (which this section always said) and the health
    column is parsed leniently out of `mcp list`, degrading to `unknown`.
  - **No `claude mcp` SUBCOMMAND enables or disables a server.** The full
    subcommand set is `add`, `add-from-claude-desktop`, `add-json`, `get`,
    `list`, `login`, `logout`, `remove`, `reset-project-choices`, `serve`
    (probed 2026-08-25, re-probed 2026-08-26). Approval lives in
    `enabledMcpjsonServers` / `disabledMcpjsonServers`, which only a session or
    a settings write moves. So the pane **shows** approval state and **hands the
    change off**: Reconnect opens the CLI's own picker, and *Reset approvals*
    runs the one real subcommand, `reset-project-choices` — project-wide,
    resetting approved and rejected together. Writing those keys ourselves was
    declined on P7: it is config the CLI owns, on a shape it can change under us.

    **THE SCOPE OF THAT CLAIM WAS WRONG, and #714 shipped it too broadly.** It
    said "there is no enable/disable verb" full stop. There is one — just not a
    subcommand. The stream-json **control protocol** carries `mcp_toggle`
    (`{serverName, enabled}`), `mcp_reconnect` and `mcp_status`, all present in
    the PATH CLI 2.1.245 and used by Anthropic's own VS Code extension. What we
    never built is the ability to SEND a control request (we only parse them
    inbound, for permissions). See #721; the correction is on #714 and #633.

    **AND THEY ARE NOW MEASURED, NOT JUST LOCATED (#729, 2026-08-29).** Both
    verbs answer `Server not found: <name>` for a server that does not exist,
    where a verb the CLI genuinely lacks answers `Unsupported control request
    subtype: <name>` — so existence was proved with no mutation at all.

    **SHIPPED in #729 PR 2**, after a second probe against a throwaway server.
    Three measurements shape the implementation, all in
    `docs/reference-implementations.md` §1.2.2:

    - ⚠️ **`mcp_toggle` WITH NO `enabled` FIELD DISABLES THE SERVER and answers
      `success`.** The `set_model` trap, made worse — that one was inert, this
      one acts. `enabled` is validated as a STRICT boolean before the wire;
      coercion is exactly the CLI behaviour that makes it dangerous.
    - **The toggle PERSISTS**, to `projects[<folder>].disabledMcpServers` — a
      different key from the `disabledMcpjsonServers` approval mechanism. It is
      not session-scoped and the UI must not say it is.
    - **`mcp_reconnect` pulls in a server the session NEVER LOADED**, so it
      serves "you added a server" as well as "reconnect the one that dropped".

    So the paragraph above — "no `claude mcp` SUBCOMMAND enables or disables a
    server" — is still literally true and no longer the whole story: there is no
    subcommand, but there is a verb, and the pane now uses it. Approval remains
    separate: `enabledMcpjsonServers` is a different mechanism and `mcp_toggle`
    has NOT been measured against an unapproved server.

    **SIGN-IN: THE HOST OPENS THE BROWSER, NOT THE CLI (#734, corrected in
    #1420).** #734 added Sign in / Sign out on remote rows over `mcp_authenticate`
    / `mcp_clear_auth`, built against the measured refusals only, and assumed
    Claude Code would open a browser itself. It does not, in the stream-json
    transport we host. The success answer is `{ authUrl, requiresUserAction,
    callbackExpected, redirectScheme, state, callbackPort? }` and the HOST is
    expected to open `authUrl` (PATH CLI 2.1.288; the VS Code extension 2.1.289
    does exactly that). The CLI runs the OAuth flow and its callback listener;
    for a claude.ai connector it builds the connector's start-auth address
    itself. So main opens `authUrl` with `shell.openExternal` (http/https only),
    and tells the pane only the outcome: opened, already signed in
    (`requiresUserAction: false`), no address given, or the OS would not open
    it. The address never reaches the renderer and is never logged, and neither
    is the server name (log lines carry timestamps; Dan's rule). `ok: true`
    still does not mean "signed in": the row's own status says that.
    `mcp_oauth_callback_url` is for a host that cannot receive the callback, and
    is not used. Recipes: `docs/reference-implementations.md` §1.2.2.
    **2026-10-24 (#1425): `mcp_authenticate` alone gets 30 s on the control
    channel**, every other verb keeping the global 10 s. Its answer waits on the
    server's authorisation side (discovery and client registration), and an
    answer after the timeout is dropped, so a slow server's sign-in never
    reached a browser. A sign-in that still times out says so plainly (Claude
    Code took too long to hand back a sign-in page; try again) and stops
    watching the row: with the host opening the browser, no answer means no
    browser.
  - **The picker commands do NOT dead-end after all — we had never learned to
    ask (#721).** §5.17 treated `/model`, `/permissions` and friends as
    unreachable in Direct mode because they open a TUI picker and a Direct
    session has no terminal. True of the *typed* command; false of the CLI. The
    stream-json **control protocol** carries `list_models`, `set_model`,
    `mcp_toggle`, `mcp_reconnect`, `mcp_status` and `get_context_usage`, and we
    had only ever parsed control requests INBOUND. `main/transport/
    control-channel.ts` is the outbound half, and `/model` is the first surface
    on it. Measured shapes: `docs/reference-implementations.md` §1.2.2.

    Two constraints that fell out of measuring rather than designing:
    **nothing the CLI returns marks the CURRENT model** — not `list_models`,
    not `initialize` — so the only source is `system:init.model`, once per TURN,
    and a picker on a session that has run no turn must say "not known yet"
    rather than tick a default; and **`set_model` with no `model` field answers
    `success` while changing nothing**, so arguments are validated before the
    wire rather than after.
  - **"Reconnect injects `/mcp` into that session's input route" is true on ONE
    transport.** On **pty** it is exactly right: the CLI's picker opens in a
    terminal the user is looking at, and we type rather than fake. On **stream**
    there is no terminal for the picker to appear in, so typing `/mcp` sends a
    command, opens a picker nobody can see, and leaves the session sitting there
    — the dead end #633 is about. So on stream we **send nothing** and say
    "restart the session to pick up the change". Main decides this from the LIVE
    record's transport, not the renderer: `lib/composer.ts`'s
    `sendSessionCommand` is deliberately transport-blind, which is correct for
    `/compact` (both routes deliver the same thing) and wrong here (one route
    delivers nothing).
  - **"Per-session view (what THIS session sees)" over-promises, and the gap is
    large (#723).** The config files are a STRICT SUBSET of the CLI's runtime
    inventory. Its scope vocabulary in 2.1.245 is `local` · `user` · `project` ·
    `enterprise` · `managed` · `builtin` · `dynamic` · `skills`, plus a separate
    claude.ai connector class (`dynamic` covers `--mcp-config`, plugins, the IDE
    bridge and chrome). We read three files, so we reach three of those — and
    the two blocs that dominate a real machine, **account connectors and
    plugin-contributed servers, live in no file at all**. A machine with both
    showed **3 servers in our pane against 16 in the CLI's own `/mcp` picker**,
    which is what got it reported as a bug.

    And `claude mcp list` is not the way out: its own description is "List
    **configured** MCP servers", the same surface we already read. The runtime
    list has exactly one source — the `mcp_status` control request, which
    answers `{name, status, serverInfo, config, scope, tools[]}` per server
    (measured against a session spawned with our own flag list, 2026-08-28).
    That is #721's channel, and sourcing the pane from it is the real fix; #723
    shipped only the honest disclosure in the meantime.

    **DONE (#729), and the sentence above is now the description of a FALLBACK.**
    A live stream session is asked `mcp_status` and the pane draws that; the
    config files are read alongside it, no longer as the inventory but as the
    **mutability floor** — a row a file declares can be removed and carries its
    env/header key names, and a row no file declares is rendered visibly
    read-only, because `claude mcp remove` has nothing to edit for a connector.
    The config-only list survives for the two cases with no control channel: a
    suspended card and a Terminal-transport session. Both now say WHICH of those
    they are, which is the part #723's blanket footer could not.

    **The runtime scope vocabulary is a READ-side type, deliberately separate
    from the write-side `McpScope`.** Widening the three-value scope to cover
    all eight would type-check `claude mcp remove -s builtin`, which is neither
    a scope that subcommand accepts nor a server we may delete. `shared/mcp.ts`
    keeps `McpRuntimeScope` and `McpScope` apart so the compiler enforces what
    is mutable.

    ⚠️ **AND IT IS FROZEN AT SPAWN.** A server added with `claude mcp add`
    while a session ran never appeared in that session's `mcp_status`, and one
    removed never disappeared (measured 2026-08-29). The CLI resolves its MCP
    set once, at startup — which is what Reconnect has always been for. So the
    config files are still read for a LIVE session: the set difference is drawn
    as its own group ("in your files, not loaded by this session"), because a
    runtime-only pane answers Add with a list that does not change and answers
    Remove by leaving the row on screen. That regression was caught in review of
    #729 PR 1, not in the field.

    ⚠️ **`mcp_status` SETTLES; the 2026-08-28 capture above is the WARM answer.**
    A freshly spawned session reports every server `pending` with `serverInfo`
    and `tools` **absent** for several seconds — measured at 0.9 s pending,
    5.0 s connected (2026-08-29). So `pending` is a state a surface must DRAW,
    a one-shot read on open shows a healthy session as a wall of grey, and the
    pane re-polls while any row is pending. `system:init.mcp_servers` carries an
    inventory too but arrives once per TURN, so it cannot serve a pane opened on
    a session that has run none.

    **"Restart instead" is HONEST, not OPTIMAL, and the difference matters.**
    The stream transport is not actually mute here: `mcp_reconnect` is a control
    request that does this properly, with no terminal and no restart. Read the
    paragraph above as "what we built and why it is defensible", not as "what
    the CLI permits" — and if you are about to repeat the reasoning for another
    surface, check the control protocol first (#721).

  **Mutations go through a hardened launcher.** On Windows the CLI is a `.cmd`
  shim, so its arguments are parsed twice — by `cmd.exe` and again by the CLI —
  and `child_process` quoting is not sufficient for either
  (`main/transport/win-cmd.ts` carries the measurements). A double quote cannot
  be delivered faithfully AND safely through that path, so it is refused rather
  than escaped.
- **Session controls strip**: buttons/palette entries for common slash commands
  (`/model` picker, `/compact`, `/clear`, `/mcp`) that inject the real command
  into the session's input route. GUI is sugar; the CLI stays the source of
  truth (PHILOSOPHY P7). *(Slash commands work as plain user text on the
  stream-json transport too — verified S-10 probe C — so this surface is
  transport-independent.)*

  **THE PICKER TRIAGE #633 ASKED FOR — settled 2026-08-30, and mostly by
  discovering the question was stale.** #633 listed seven picker commands that
  "dead-end in Direct mode" and asked for a disposition per command. Existence-
  tested against `initialize.commands` on PATH CLI 2.1.245 (69 entries;
  `spike/probes/721/probe-command-verbs.mjs`, findings in
  `docs/reference-implementations.md` §1.2.2):

  | Command | Disposition |
  |---|---|
  | `/model` | **GUI.** Picker over `list_models` / `set_model` (#721) |
  | `/mcp` | **GUI.** Routes to the MCP Manager (#632, #714, #723, #729, #734) |
  | `/permissions` `/hooks` `/resume` `/rewind` `/output-style` `/status` | **MOOT — not commands on 2.1.245 at all.** There is no dead end to fix and nothing to hand off |
  | `/agents` | **MOOT.** It exists, and its own description begins `(removed)` |
  | `/config` | **PASSES THROUGH.** "Set a setting by key" — takes an argument, opens no picker |
  | `/context` `/usage` | **SHIPPED** already (#715) — the CLI answers them itself and the Session view renders it |

  So the ticket's premise — a large class of unreachable interactive commands —
  was true of an older CLI and is now true of exactly none. **Five of the seven
  were fixed by the CLI deleting them, not by us**, which is worth stating
  plainly rather than claiming as a win.

  `initialize` also carries `current_permission_mode`, `output_style`,
  `available_output_styles` and the full `agents` array, so several of those
  surfaces are **readable** even where no dedicated control verb exists. That is
  a starting point if any of them ever earns a pane — not a plan to build one.

  ⚠️ **KNOWN DRIFT, DELIBERATELY LEFT.** `main/providers/claude.ts`'s static
  builtin catalogue still lists all six of the deleted commands, so Terminal-mode
  autocomplete offers things the CLI no longer has. #633 scoped catalogue drift
  out explicitly ("mitigated by Direct mode's live list"), and Direct mode — the
  default, and the mode that is staying — replaces that list wholesale with the
  CLI's own. Recorded here so the next person finds the measurement rather than
  re-running it.
- Non-Claude adapters map the same surface to their CLI's equivalents where they
  exist; the pane degrades gracefully to "not supported by this provider."

### 5.18 Plugin & Marketplace Manager

Claude Code's marketplace system is fully file-based and headless-scriptable —
ideal foundation for a GUI that never forks CLI behavior (verified against docs
2026-07-18; see code.claude.com/docs/en/plugin-marketplaces):

- A marketplace = git repo with `.claude-plugin/marketplace.json` (owner's work
  marketplace is exactly this).
- Headless CLI for everything: `claude plugin marketplace add <repo|url>[@ref]` /
  `list --json` / `update` / `remove`; `claude plugin install <p>@<mkt> --scope
  user|project|local` / `enable` / `disable` / `list --json` / `details`.
- State on disk: `~/.claude/plugins/known_marketplaces.json`, cloned marketplaces,
  install cache — readable without running Claude.
- Team distribution: `extraKnownMarketplaces` + `enabledPlugins` in a repo's
  `.claude/settings.json` auto-prompts every trusted teammate.
- Live reload: `/reload-plugins` — no session restart.
- Private-repo auth rides git credential helpers / ssh-agent. Caveat: background
  auto-update disables credential helpers by default (SSH keys or token URL
  rewrite are the workarounds) — surface this in the UI instead of failing quietly.

**The switchboard.ai advantage — cross-session view** (the CLI `/plugin` TUI and
VS Code extension are single-session):
- One pane: all marketplaces + plugins × WHICH SESSIONS each is active in
  (user/project/local scope resolved per session folder).
- Scope-aware install/enable toggles → shell out to real CLI commands; "reload in
  running sessions" injects `/reload-plugins` on each affected session's input
  route.
- Add the company marketplace once; see instantly which projects carry it.
- `strictKnownMarketplaces` (managed policy) surfaced explicitly: "blocked by org
  settings," never a mystery failure.
- Errors tab equivalent: plugin load failures per session, aggregated.

### 5.19 Capability Inspector — skills & agents, per session

"What can this session do?" — a per-session pane with tabs **Skills / Agents /
MCP (§5.17) / Plugins (§5.18)**. Skills and agents are plain files
(`.claude/skills/<name>/`, `.claude/agents/*.md`, user-scope equivalents in
`~/.claude/`), so this is a directory scan + frontmatter parse: chip per
skill/agent with name, description, and a scope/provenance badge.

**Drag a chip to another session — provenance decides the semantics:**
- **Project-scope** → copies the files into the target project's `.claude/`
  (the headline feature). Feed event records the copy; same-name conflict →
  Monaco side-by-side diff with overwrite / keep-both / cancel.
- **User-scope** → already available everywhere; chip says so. Drag = "pin a
  copy into this project" so it travels with the repo (teammates get it via git).
- **Plugin-provided** → copying would orphan it from plugin updates; the drop
  offers "enable <plugin>@<marketplace> here instead" → real
  `claude plugin enable --scope project`.

Spike note: verify whether a running session picks up newly copied skills/agents
on next turn or needs a restart — degrade to a "restart session to load" chip if
needed. Litmus: pure GUI sugar over file ops (P7 ✓), manual escape hatch is the
filesystem itself (✓), fail-open trivially (✓).

### 5.20 Theming — token-based design system

> **Owner rule, 2026-10-08 (#1165): yellow, gold and orange mean "a session
> needs you", and nothing else.** *"None of our colors should use yellow or a
> yellowish color. We just use yellowish for a warning that you're needed for
> something. That's the only time you see a yellow color."*
>
> - **What "yellowish" is:** a hue between 20° and 70° at 25% saturation or
>   more. That is orange (the "needs permission" status), amber ("needs
>   input"), gold, yellow and the olive-yellows. Orange is inside on purpose:
>   wanting permission is a session needing you. `src/shared/reserved-hue.ts`.
> - **Who may use it:** the four status tokens `--status-needs-input`,
>   `--status-needs-permission` and their inks, on a session that is waiting
>   for you, a panel that is the session asking, or a count of such sessions.
> - **What everything else uses:** a failure is red (`--status-crashed-ink`).
>   Something worth noticing that is not a failure (unpushed commits, a
>   pending connection, a degraded provider, a message waiting to be read) is
>   blue (`--status-working-ink`). Your own messages in a conversation are
>   neutral.
> - **Session and group colours:** none is in the band. Amber and orange left
>   the session palette (amber was the same hex as "needs input", and was the
>   colour a first session got) for indigo and magenta; two group colours
>   were replaced. Saved colours are moved when the workspace file is read.
> - **The guard:** `src/renderer/src/theme/reserved-hue.test.ts` fails on a
>   yellowish colour declared under any other token, a yellowish palette
>   entry, or a new file painting with the four tokens.
> - **One exception, confirmed by the owner 2026-12-21 (#2087):** the Explorer's
>   icons (§5.37). The filled folder of the light themes
>   (`--tree-folder-fill`, `--tree-folder-edge`) and the JSON symbol
>   (`--file-json-ink`) are yellow. The guard names those three tokens and
>   still refuses every other one.

Day-one architecture (retrofit is brutal); v1 ships dark + light only.

- Every color resolves through semantic tokens (CSS custom properties): base
  (`surface`, `text`, `accent`, `border`, …) → component tokens
  (`button.primary.bg`, `card.header.border`, `feed.toolchip.text`, …).
  **Components never use raw colors — only tokens** (lint-enforced).
- **A theme = a JSON token map.** Ship: dark, light, high-contrast (accessibility,
  not decoration), a couple of presets. Mockup v1's palette seeds the dark/light maps.
- "Every button customizable" = token granularity + inheritance: override a base
  token and derived tokens follow; override `button.primary.bg` and only it changes.
  Preset users, ten-token tweakers, and full-file authors all served.
- User themes: import/export JSON (shareable like layouts). Theme editor GUI
  (element picker → color picker) is a later convenience; the JSON escape hatch
  satisfies the litmus from day one.
- OS sync (follow system dark/light) default. §5.10 Feed themes fold into this
  one engine (chrome + feed = two surfaces, one system). Session accent colors
  are SEPARATE from themes — identities survive theme switches.
- Boundary (P7): terminal pane CONTENT colors belong to the CLI. We theme the
  frame and may offer xterm.js palette mapping; we never repaint CLI output.

**As built (P2-E15-05, 2026-07-31)** — ships **four** themes, not the three
listed above: dark (nordic), light (daylight), **high-contrast**, and
**soft-contrast** — high-contrast with pure white and pure black pulled back a
step, held to the same measured ratios. The fourth was asked for after the
mechanism was built and cost one JSON file plus one list entry, which is the
section's "a theme = a JSON token map" claim being cashed rather than asserted.
Three deliberate differences from the wording above, each recorded because the
code is the thing that ships:

1. **A theme is a base preset PLUS an overlay**, not always a whole map:
   `{id, base: 'nordic'|'daylight', colorScheme, tokens}`, where `tokens` is
   applied to `documentElement` as custom properties. nordic and daylight stay
   as the `[data-theme]` blocks in `tokens.css` with EMPTY maps — they are what
   an overlay inherits, and they are also the first paint, which a map applied
   by JS can never be. This is what serves the "ten-token tweaker" the section
   promises: a small theme is a small file, not a 42-token fork.
2. **The semantic tokens are defaults, not constants.** `tokens.css` called
   layer 2 (status hues, diff colors, links) "theme-INDEPENDENT"; a theme may
   now override them, because a status hue tuned for a dark panel is not
   readable on pure black and a high-contrast theme that cannot touch them is
   decoration. **Session accents stay theme-independent** — an accent is an
   identity, and §5.11 says it survives a theme switch.
3. **Colors only, so far.** The 42 enumerated tokens (`theme/tokens.ts`, with a
   test that fails when they drift from `tokens.css`) are colors and shadows —
   typography, radii and spacing are not themeable yet. Widening the map later
   is additive and does not invalidate a stored theme.

Not built here and NOT started: user theme import/export, the theme editor GUI,
and following the OS `prefers-contrast` signal (OS sync today is light/dark
only). The JSON escape hatch the section calls the day-one litmus answer exists
as a FILE FORMAT — `high-contrast` proves it — but there is no import path for a
theme the app did not ship, and values from outside the bundle would need
validation `applyTheme` does not do (names are allow-listed; values are not).

### 5.21 Internationalization

Day-one architecture; v1 ships English only.

- **No hardcoded user-facing strings — ever** (lint-enforced from first commit).
- i18next-class library; JSON locale files; ICU message format (correct plurals:
  "2 sessions need you" in languages with non-English plural rules); English
  fallback chain; live language switcher in settings.
- Dates/numbers via `Intl` API, never hand-formatted.
- RTL insurance now, not later: logical CSS properties (`margin-inline-start`,
  not `margin-left`) throughout.
- Pseudo-localization dev mode (inflated accented strings) to catch hardcoded
  text and overflow layouts before any real translation exists.
- Adding a language later = drop in one JSON locale file.
- Boundary: we translate our chrome, not CLI output.

**Shipped record — the MAIN process (#471, 2026-08-21).** The first bullet
("no hardcoded user-facing strings — ever") was true of the renderer and false
of main, which composes the OS toast's title and body, the Allow/Deny buttons on
it, and — because push and the webhook forward the same two fields — the copy
that reaches a phone. A permission decision was rendered in English regardless
of locale. Three mechanisms were considered and one recorded:

- **Rejected — route the text through the renderer**, the way the right-click
  menu labels travel (#526). That works for four static labels published at
  boot; it cannot work for a toast, whose text is composed per event from live
  data and whose entire purpose is to fire when the window is blurred,
  minimized or not yet mounted. It would make a notification depend on a
  renderer that may be gone — fail-closed on the one path that must fail open.
- **Rejected — accept English-only for main surfaces and document it.** §5.9's
  promise is that answering from the notification is the same decision the user
  would have made at the bar; "the same decision" cannot survive the two
  surfaces speaking different languages.
- **Adopted — one catalog, one configuration, two instances.** The catalog and
  the pseudo-locale moved to `src/shared/i18n/`, which both bundles may import,
  and `configureI18nBase` there is the single i18next configuration (#380's rule
  now spans both processes; a caller may only ADD plugins — the renderer adds
  `initReactI18next`, main adds nothing). **Locale needed no new IPC:** the
  preference already lives in the workspace `ui` blob, which is *main's own
  file*, so `main/i18n.ts` reads it through a thunk on every `t()` via
  `getFixedT`. A mid-session switch is therefore instant, there is no second
  copy of the preference to go stale, and nothing has to await — which matters
  because `changeLanguage` is async and a toast fires on an OS callback.

Two boundaries are now enforced by tests rather than by intent: the toast's
buttons resolve `approval.allow` / `approval.deny`, the approval bar's *own*
keys, so the surfaces cannot be worded differently in any language; and the
detail half of "Allow Bash? npm run build" is never translated, which is this
section's last bullet made literal. The repo still ships exactly one real locale
— #471 fixed the mechanism, not the coverage.

**Scope, stated so nobody has to grep for it.** All four NOTIFICATION channels
are translated: the OS toast, push, the webhook, and the spoken announcement
(`announcementFor` moved from `shared/sounds.ts` to `main/events/
notification-text.ts` with the code, since composing a sentence needs a
translator and a `src/shared` test may not import one from `src/main`). Main's
remaining English is chrome rather than notification — the application menu
(`app-menu.ts`) and the quit-with-busy-sessions dialog — both reachable only
with the window in front of you, both out of #471's scope, both still open.

**Added (#1365, 2026-10-22): main's reasons on the AIs tab travel as codes,
not sentences.** The sign-in, Test and detection answers main gives the AIs
tab (`acp-probe.ts`, Codex's missing npx, the ACP default detect, the detection
runner's own "could not tell" answers, the "nothing to run from here" sign-in)
used to be English, interpolated raw into `ais.loginFailed` / `ais.unknownWhy`
/ `ais.add.testFailed`. Main does have a `t` (above), and it was not used here
on purpose: a detection answer is computed once and kept in the snapshot, so a
sentence translated at probe time would stay in the old language after a
switch, and the same string goes to the log, which stays English. So main
sends a code and its values (`shared/ai-reason.ts`: `{ code, params? }`) BESIDE
the English it always sent (`reasonCode`, `detailCode`, `errorCode`), and the
renderer says `ais.reason.*` at render time. Fail-open both ways: a code the
renderer does not know, or one missing a value its sentence needs, reads as
the English. The AI's own words (an agent's error message, its stderr tail)
are passed as values and never translated, which is the "we translate our
chrome, not CLI output" boundary again. Other English that reaches the same
tab only via a caught exception (`errorText(err)`) is unchanged.

Folded in from the same discovery: `app.setAppUserModelId` is called at boot
with the installer's `appId`, so Windows files a toast under the app's identity
rather than Electron's default (`src/shared/app-identity.ts`). That buys
attribution and filing; *re-activating* an expired toast from the Action Center
is documented as needing a ToastActivatorCLSID, which the NSIS shortcut does not
write — recorded as a hand-test rather than claimed.

### 5.22 Logging & diagnostics

Day-one architecture: structured JSON-lines logs, rotating files in the app data
dir, one pipeline fed by main process + all renderer windows.

- **Every entry**: timestamp · level · subsystem · **session ID** (filter the
  whole log to one misbehaving session instantly). Subsystems mirror the
  architecture: `session-lifecycle`, `pty`, `hooks`, `session-bus`, `git`,
  `approvals`, `transcript-watcher`, `ui`.
- **The CLI boundary is logged completely** — spawn cmd/args/env (redacted),
  cwd, exit codes, hook events in + decisions out, Session Bus calls,
  rescue-policy actions, approval outcomes. Troubleshooting is always "what did
  we tell the CLI, what did it tell us."
- **Redaction in the logger, not by discipline**: keys/tokens/credentials can
  never reach a log. Prompt/transcript CONTENT excluded at default level (logs
  record events, not conversations); explicit opt-in debug level for payloads,
  visibly labeled while active.
- **In-app log viewer**: filter by session / subsystem / level / time, follow
  mode, session color+icon on entries. Files on disk remain the escape hatch.
- **Diagnostics bundle**: one click → local zip (recent logs, app + provider CLI
  versions, OS/display topology, sanitized settings). Produced locally, sent
  nowhere unless the user sends it (P8-compatible).
  *As built (issue 2378, 2026-12-28).* The tickets are public, so no file is
  copied into the zip: each is written again with names, folders and addresses
  replaced by stand-ins ("project 1", "folder 3"), one table for the whole zip
  and for the ticket's text. `workspace.json` and the fields of a log line are
  **allow-lists** (`main/diagnostics/report-files.ts`): a field nobody listed
  comes out as "left out", so a new field can make a report less useful, never
  less private. **A field's name does not say who wrote its value** (a custom AI's
  id is made from the name the user typed), so a value in a "code" field stays
  only when every word in it is one of ours (`known-words.ts`, a closed list) or
  when it is an id with no words in it; anything else gets a stand-in. Commits
  get one too, since a commit search leads back to a public repository. Free text (error messages) stays and is searched
  (`stand-ins.ts`) for the names the files hold, for paths and addresses, and for
  what git or ssh says plainly is a name; a search cannot know every name, which
  is why nothing else relies on it, and an ordinary word that is a name stays
  readable in the middle of a message. A word that a message puts in
  quotes, or in a place where git says a name, is replaced there; it is looked for
  in the rest of the zip only when git names it in quotes or it has a shape no
  English word has (`fix/login`), or one word would spoil the log ("remote ref
  does not exist"). An AI on the ACP route picks the names of its own messages, so
  only the words of the ACP standard stay. A file
  that cannot be rewritten is left out and named in the info file. The logs on
  disk keep the real names: they are the user's own.
- Fail-open: full disk / broken pipe degrades logging, never the app. Log level
  + per-subsystem debug toggles in settings.

### 5.23 Extensibility architecture — design now, ship later

Decision (2026-07-18, research-backed): build the seams from day one; expose a
public plugin API only after the core is stable. NOT a market differentiator —
Nimbalyst already ships an extension marketplace in our category — so this is
architectural future-proofing + owner's own add-ons, at zero roadmap urgency
for a public store.

- **Contribution points + capability manifest (day one).** Extension-shaped
  things declare contributions (panels, themes, event rules, provider adapters)
  and required capabilities in a manifest, least-privilege, Tauri/MetaMask-schema
  style. Main process is the sole enforcer.

  *Vocabulary amended 2026-07-28 (P2-E15-04).* The illustrative
  `session:read` / `session:exec` / `git:write` / `network:fetch` above predate
  the implementation. The shipped IPC vocabulary is dot-separated and plural —
  `sessions.read`, `sessions.spawn`, `sessions.write`, `git.read`, `dialog.open`,
  `environment.probe`, … — and lives in `src/shared/ipc/capabilities.ts`, which
  is authoritative. **Note there are currently TWO capability vocabularies:**
  these IPC-channel capabilities, and the free-form `capabilities: string[]` on
  `CapabilityManifest` that contributions declare (`sessions.spawn`,
  `commands.contribute`, `panel.render`, …). They overlap by accident of naming
  rather than by design. Joining them — a plugin manifest's declared set
  gating the IPC broker — is exactly the Phase-4 work this seam exists to make
  mechanical, and it is where that join belongs.

> **Amended 2026-07-26 (architecture review AR-P0-2).** The seam shipped in
> Phase 1 covers the MAIN process only — `provider-adapter` and an unconsumed
> `event-source`. But **eight of the nine first-party extensions in the roster
> below are RENDERER contributions**, so seven of them had nowhere to land and
> the consumer count was stuck at one. Two consequences were structural, not
> cosmetic: the API-stability gate ("2–3 dissimilar consumers before freeze")
> was **unreachable by construction**, and the preload bridge grew into ~60
> hand-maintained methods with no capability scoping at all — so "main process
> is the sole enforcer" was true only because there was nothing to enforce.
>
> The correction (Phase 2, **E15**): `ContributionRegistry` becomes
> process-agnostic with one instance per process (the bootstrap rule — only one
> module imports contributors — holds on both sides); renderer points
> `command-set`, `panel`, `feed-block-renderer`, `status-bar-item`,
> `notification-channel`, and `theme` are added and **dogfooded by first-party
> features that already exist as hardcoded switches**; and every IPC channel
> gets a declared capability with a live main-side enforcement point (a no-op
> for first-party today — the point of it is that Phase 4 wires a plugin
> manifest into an existing check rather than inventing one).
>
> Owner decision the same day: **third-party plugin support is a real goal**,
> initially serving first-party add-ons. So capability brokering ships
> full-size rather than being trimmed to "internal structure only."
- **Dogfood internally (VS Code / Nimbalyst EditorHost pattern).** First-party
  features are built against the same internal contract third parties would
  use. If our own adapter can't be expressed in the contract, the contract is
  wrong.

**The core/extension split (decided 2026-07-18):**

*Kernel — never extensions:* session manager + transport hosting · layout/docking
engine · Session Bus + event stream · approval/permission enforcer (it judges
extensions; cannot be one) · identity kit · attention queue · git service ·
theming/i18n/logging runtimes · the extension host itself.

*First-party extension roster (each proves a different API surface):*
1. **Provider adapters** (Claude Code, Codex, Gemini, Aider) — flagship;
   `provider:register`, deepest surface.
2. **Usage pane** — panel + event subscription + transcript read. (Was framed as
   a ClaudeMon pane until 2026-07-29; the integration was dropped, the pane is
   first-party and the surface it proves is unchanged.)
3. **Notification channels** — phone push / TTS / webhooks (core keeps
   sounds/toasts); proves the action-contribution surface.
4. **Dispatch role templates** — declarative, data-only contributions.
5. **Service status monitor** — status-bar item + feed-event producer; the
   "hello world" example future authors copy.
6. **Manager panes** (MCP §5.17, Plugins §5.18, Capability Inspector §5.19) —
   prove the dangerous-capability path: panels using brokered exec through
   approval cards.
7. **Theme presets** — shipped in the same format as user themes.
8. **Feed block renderers** (§5.10) — per-tool-type rich renderers; our
   equivalent of Nimbalyst's custom editors, the likeliest community-creativity
   surface.
9. Backlog fits: voice input (local Whisper), global transcript search, log
   viewer pane.

Consumers 1–3 alone satisfy the "2–3 dissimilar consumers before freeze" rule
from our own roadmap. **Pragmatic guardrail:** never delay a feature purely to
make it a purer extension — Phase 1 defines contract shapes, Phases 2–3 consume
them in-process, Phase 4 moves them into the real plugin host. Attention-ROI
applies to us too.
- **PTY power is brokered, never sandboxed.** No JS sandbox can safely grant
  process/PTY access (vm2 = repeated critical CVEs; WASM/SES structurally
  forbid it). Deep plugins call permission-gated host APIs
  (`session.exec(...)`); dangerous calls surface through the EXISTING approval
  cards (§5.16) — approvals double as the plugin permission UI.
- **Two trust tiers, honestly labeled.** Tier 1 sandboxed: UI panels (sandboxed
  webviews, postMessage only), themes, event subscriptions — future
  community-store safe. Tier 2 trusted: provider adapters + deep integration —
  security via review + capability disclosure (Raycast/Obsidian model), never
  a fake sandbox claim.
- **Runtime evolution:** internal plugins may run in-process initially; when
  third-party code arrives, plugin logic moves to a dedicated Electron
  `utilityProcess` plugin host with typed RPC (VS Code extension-host shape).
  Activation events are domain-specific (`onSessionStart`,
  `onProviderNeeded:<id>`, `onEvent:<type>`) so installed-but-unused plugins
  cost nothing.
- **API stability discipline (solo-sized VS Code rule):** everything lives in
  an experimental namespace — breaking changes expected — until an API has
  2–3 DISSIMILAR internal consumers; only then freeze + semver. (Cautionary
  tales: premature stable APIs lock awkward shapes; retroactive tightening on
  a live ecosystem = Manifest V3 backlash.)
  **Consumer count is a tracked number, not a vibe** (added 2026-07-26): it sat
  at 1 for all of Phase 1–2 and could not grow, which is what the E15
  correction above exists to fix. Check `extensibility.md`'s roster table —
  which states the real count — before anyone schedules the Phase 4 alpha.
  E15-03 alone takes it to 4 by rewiring code that already exists.
- **Distribution (deferred until real demand):** git-PR registry + automated
  scanning + tiered review (Obsidian's model — ~3 engineers sustained 2,700
  plugins; structurally identical to owner's work git-marketplace pattern).

### 5.24 Child surfaces — the undercard tray

Spatial model for a session's children (subagent watchers §5.6, dispatched
sessions §5.15):

- **Undercard tray**: every session card has a collapsible tray docked beneath
  it — the DEFAULT home for its children. Visual tether: tray carries the
  parent's accent color + a lineage connector ("these belong to that" in half a
  second).
- Multiple children stack as rows in the tray; each row can individually pop out
  (float / another monitor) — the tray is a default home, not a cage. Popped-out
  children keep the lineage tint + a "↳ parent" chip.
- **Attention bubbling**: a child needing attention lights the PARENT's lamp with
  a distinct satellite dot (not the plain urgent glow) — "your reviewer needs
  you" is distinguishable from "your session needs you." Sidebar nesting mirrors
  the tray.
- Collapsed tray ≠ paused children: they keep running headless and surface via
  the normal attention machinery.

### 5.25 Lifecycle — first run, quit, crash, archive

Sessions are child processes: closing the app would kill every agent mid-task.
Designed answer:

- **Quit protection**: quitting with working sessions → confirmation listing
  who's mid-task (the one modal that earns its existence).
- **Tray mode** (optional, likely the daily driver): closing the window
  minimizes to system tray; agents keep working; notifications keep flowing.
- **The Restoration Guarantee** (clean quit and crash are the SAME flow —
  transcripts are the source of truth, written by the CLI itself, so even our
  crash cannot lose them):
  1. *Workspace restores exactly*: session identities, folders, groups, tab
     stacks, dock slots, pop-out windows on their monitors (§7 fingerprint
     matching + rescue policy if hardware changed).
  2. *Conversations restore exactly*: `--resume <session-id>` reconstructs full
     history from the JSONL up to the last persisted event.
  3. *Working trees are untouched*: uncommitted changes are files on disk.
  4. *Honest limit — the in-flight moment*: output not yet persisted when a
     process dies is gone; the resumed session continues from the last completed
     event (a "continue" nudge — manual or automatic — picks the task back up).
     Quit protection + tray mode exist precisely to make this case rare.
- **Resume policy** (resolves Open Question #7): default **resume-on-focus** —
  on startup the full workspace renders instantly, every session card present in
  a "suspended — tap to resume" state; the CLI process relaunches on focus or
  when anything targets the session (event click, bus message, hotkey). Avoids
  a thundering herd of 8 CLI spawns at startup for zero benefit. Options:
  resume-all-immediately | ask-per-session.
- **Restore never silently relaunches agents** (research v2: Zellij places
  resurrected commands behind a "Press ENTER to run" gate precisely to avoid
  re-running destructive commands): anything that would START an agent process
  during restore asks once — one fleet-level confirm, not twelve dialogs (batch
  semantics: OQ #14). Resume-on-focus already implies this; stated here as an
  explicit safety property so no future mode (resume-all, layout apply, snapshot
  restore) forgets it.
- **Focus state is part of the workspace** (research v2: tmux-resurrect persists
  active session/window/pane, even zoom state): save which session had focus and
  which pane was active; restore lands the user exactly where they were, not at
  a default card. Cheap, invisible, serves attention-driven layout directly.
- **Renderer preferences live in the workspace store, never `localStorage`**
  (P2-E15-06). Not a style rule — a correctness one, measured 2026-07-31: the
  packaged renderer is served from a random loopback port, so launch 1 is
  `http://127.0.0.1:58814` and launch 2 is `:57029`. Different origin, different
  storage, and every preference written to it is gone. Theme and language were
  the last two holdouts and cost exactly that; anything a user chooses in the
  renderer goes in the `ui` blob behind `workspace.getUi`/`setUi`.
- **First-run & preflight** (P1): detect installed provider CLIs (found?
  version? logged in?) with guided fixes; then point-at-a-folder → first
  session in under a minute. Preflight re-runs per spawn ("you're logged out"
  surfaces BEFORE a session mysteriously fails).
- **A card whose folder moved** (issue 2190, owner approved 2026-12-24). A folder
  that is not there is a named answer of `sessions:create` (`folder-missing`,
  with `driveMissing` when its whole drive or share is gone), never something the
  window works out from words. Only that answer adds **Choose its new folder…** to
  the not-started card, between Try again and Close. The new place is never
  guessed: the picker opens in the nearest parent that still exists. Two calls:
  *look* changes nothing and says what has to be asked, *move* checks it all again
  and does it. Asked on the card, at most once each: another repository, or none
  where one was; a project nothing can vouch for; the other cards in the old folder
  or below it; an AI not known to carry on a conversation elsewhere (every AI but
  Claude, until measured). **The same repository** means the same origin OR a first
  commit in common, over all branches: a remote can be renamed and a branch can have
  a history of its own. When both remotes are known and differ, a common first commit
  is no proof (a fork, two projects from one starter kit): the project goes along,
  nothing starts, and the card names both remotes, unless git's own worktree links
  settle it. A card records both at each start. Moved: the cards, the
  project's record, pinned conversations and the folders in PM job records, whole or
  not at all. **Nothing is copied or moved on disk:** the transcript stays where it is
  filed (`filedUnder`), because the CLI gives up on an id filed in two places. The
  one write outside the app is `git worktree repair`, and only where git's own link
  proves the new place: never for a copy whose original is there, never onto a
  worktree git already lists. It is said on the card before the session starts; if it
  fails, the card gives the command. A project stays when the new folder is another
  repository, already belongs to another project, or cannot be read by git (said,
  with git's reason). **A wrong pick can be made good until the card starts:** it
  waits whenever there is something to read or nothing proves the folder is the same,
  and *Choose another folder…* takes back every record the first pick moved, and has
  git's links follow, also when the pick is the original folder. That memory is main's
  own and ends with the app or the start. A drive that does not answer is looked at for
  a minute more, one open question per drive and one look for all its cards, and the
  cards start themselves. Contracts:
  `spike/findings/2190-moved-folder.md`.
- **Session archive**: ended sessions keep identity, transcript, diff summary,
  and lineage; browsable + searchable (global search's corpus); one click
  resurrects via `--resume`. Sidebar shows the living; archive remembers all.

### 5.26 Updates, version drift & data portability

- **App self-update**: standard Electron updater; update check only — no
  telemetry ride-alongs (P8).
  **Beta channel (#1380, 2026-10-19):** two channels and no more. A tag
  `v<x.y.z>-beta.<n>` (package.json carrying the same suffix) publishes a
  GitHub **pre-release**, never marked Latest, with its notes taken from the
  upcoming version's `— unreleased` CHANGELOG section. The in-app checker
  skips pre-releases (GitHub flag OR semver suffix) unless the install opted
  in with **Get beta releases** (a workspace-store pref, default off). With it
  on, the newest by semver wins, so `0.8.125` beats `0.8.125-beta.2` and a beta
  install moves onto stable when it ships. Turning it off never downgrades.
  The notes rollup folds every release that shares a core version into the
  newest one. **Promotion** is a version-only commit on top of the beta
  (`scripts/promote-beta.js` refuses anything else), tagged `v<x.y.z>`, which
  runs the ordinary production path. Flipping the flag in place was rejected
  because the installed version string would keep its `-beta` suffix and rank
  below the stable for good.
- **CLI version drift**: transcript schema, hook payloads, and storage layout
  are UNOFFICIAL contracts that move per Claude Code release. Compat layer:
  detect CLI version per session; warn on untested versions; degrade gracefully
  — badges/feed may thin out, session hosting keeps working (fail-open applied to
  parsing). **Verified track record (research v2)**: the schema is explicitly
  unversioned (anthropics/claude-code#53516 is an open feature request);
  claude-code-log needed schema-driven parser fixes in three of its four
  releases Apr–Jul 2026. **Mandated ingestion patterns**: (a) *tolerant reader*
  — unknown types/fields warned once per type and skipped, NEVER fatal
  (Anthropic's own Python SDK hard-fails on unknown types; that is the
  anti-pattern); (b) *round-trip drift detector* — re-serialize each parsed
  line and diff against the original to catch new fields within a day of a CLI
  release (claude-code-transcripts crate pattern). **Named accepted risk**:
  schema drift is a MONTHLY expected-maintenance line item, not a background
  assumption.

  > **As built (P2-E15-10, 2026-07-31) — the drift detector is a declared
  > key-set diff, not a re-serialize-and-compare.** The mechanism above was
  > written from the claude-code-transcripts pattern; implementing it turned up
  > two reasons to change it, both measured rather than argued.
  >
  > *Re-serializing would report noise as drift.* `JSON.stringify` of a parsed
  > line differs from the original on key order and number formatting, neither
  > of which is a schema change. The comparison that carries the actual signal
  > is over KEYS, so that is what `src/main/transcripts/drift.ts` walks —
  > against a declared contract in `schema.ts`, warning once per newly-seen key
  > and once per unknown line `type`.
  >
  > *A naive detector would have been muted within a day.* Measured against the
  > real corpus in `~/.claude/projects` — **250 transcripts, 10,138 lines** —
  > a line carries **75 distinct top-level keys** across **12 line types**, and
  > we consume 7 of the 75. "Warn on anything we don't read" is therefore ~50
  > warnings on the first real session. The declared list splits the corpus
  > into *read* and *seen-and-skipped*, so a warning means "the CLI wrote
  > something the file has not been told about" and nothing else.
  >
  > Two consequences worth writing down. The corpus is a **lower bound on the
  > format**, not the format — it is one machine's history, so block types
  > nobody here has triggered are absent from the measurement without being
  > absent from the schema; those keys are declared from the public API shape
  > and marked as such. And the detector is scoped **per transcripts root**,
  > because the watcher has been provider-generic since §5.3's capability
  > object while this schema is Claude-shaped: a process-wide budget would let
  > one foreign-dialect adapter exhaust it and switch drift detection off for
  > the Claude sessions too.
  >
  > `npm run check:transcripts` now prints the drifted keys against the
  > installed CLI — the only check in the tree that can see real drift, since
  > every unit fixture is a shape we wrote ourselves.

- **Binding transparency** (P2-E15-10, AR-P1-8): the Session view renders only
  if transcript binding succeeds, and binding rides two undocumented contracts
  in series — the storage layout, and hooks liveness. An empty pane therefore
  used to mean any of four things. The watcher now derives a **binding state**
  (`bound` · `awaiting-prompt` · `searching` · `unbound`) and the view says
  which, with the diagnosis naming the contract that went quiet. Two rules keep
  it honest: **`awaiting-prompt` never times out** (a session you opened and
  walked away from is not broken — transcripts appear on the first prompt, per
  S-04/S-05), and **`unbound` always rests on positive evidence** — a turn that
  actually ran, or a transcript under our folder that nobody can claim. With
  hooks dead and nothing on disk we cannot distinguish "not yet asked" from
  "written somewhere we aren't looking", and announcing a failure we cannot
  tell from silence would be a guess in a warning's clothes.
- **Data portability**: versioned app-data schema; workspaces, layouts, themes,
  and settings exportable/importable as plain files — back up or move the whole
  setup.
- **Accessibility** — **moved to §5.32** (#369, 2026-08-08). The keyboard-
  complete / screen-reader / colorblind-safe rules and their as-built
  appendix lived here until then, which made a bare `§5.26` citation
  ambiguous and cost one wrong bug report (#358 → #367). A `§5.26` citation
  now always means updates, version drift or data portability.

### 5.27 Mobile companion — fleet remote control

Sessions are PC processes; Electron has no mobile target — and shouldn't. The
companion extends the existing "windows are views over orchestrator state" model
over the network: **the phone is another view.**

- **Remote API**: orchestrator exposes a WebSocket (TLS) serving session state,
  identity, lamps, usage, the event stream, and approval routing — all data that
  already exists; mobile is a projection, not a new subsystem.
- **Phone UI (deliberately thin — a remote, not a second IDE):**
  - Home = the attention queue: swipe through approval cards (read-only diff,
    Allow / Deny / deny-with-feedback) like an inbox.
  - Sessions rail (status, lamps, usage bars) + event feed with inline actions.
  - Session detail = the rendered Session view (read-only on phone) + prompt composer.
  - NOT on phone: terminal emulation, layout management, git operations,
    settings, drag-and-drop.
- **Form: PWA served by the orchestrator itself** on the LAN — no app store, no
  second codebase (reuses React components + theme tokens + identity system).
  Pairing: QR code on desktop → device token, per-device revocation. iOS
  supports web push for installed PWAs. Native wrapper is a LATER option
  (owner has iOS/Android experience) if PWA push/polish falls short.
- **Reach tiers (P8-preserving):** T0 = ntfy/Pushover one-way push (already in
  Notifications v2, works from anywhere). T1 = full companion on LAN.
  T2 = remote anywhere via the USER'S own tunnel (documented Tailscale recipe) —
  no switchboard.ai cloud relay, no accounts, ever.
- **vs Anthropic's mobile remote**: theirs is per-session hopping; ours is
  fleet-level — every session, every approval, one queue. Same differentiator
  thesis as desktop, extended to the pocket.

### 5.28 Checkpoints & rollback — turn-anchored seatbelts

Promoted from the Ideas Backlog (research v2: Zed ships a "Restore Checkpoint"
button on every user message that triggered edits, persisting even through
mid-edit interruption; Windsurf/Cascade ships per-prompt revert plus user-named
snapshots navigable from the conversation — the pattern is proven in shipping
products).

- **Auto-checkpoint per turn**: GitService snapshots the working tree (shadow
  commit / stash object — never touches the user's branch history) before each
  prompt executes. Zero-config, silent until needed.
- **Turn-anchored UX**: checkpoint chips anchor to prompt turns in the Feed
  (§5.10) — "restore to before this prompt," never "dig through the reflog."
- **Rollback is itself reversible** (hard requirement): both shipping
  implementations document destructive restores (Cascade: "Reverts are currently
  irreversible"; Zed's restore has no redo and open reliability issues). We
  capture the pre-rollback state as its own checkpoint, so a restore can always
  be un-restored.
- Litmus: zero-config ✓ · attention ROI (the seatbelt that makes 8 autonomous
  agents tolerable) ✓ · fail-open (checkpoints are ordinary git objects on disk;
  feature off = plain git) ✓ · escape hatch (git itself) ✓ · calm ✓ · host check
  ✓ — the CLI has no checkpoint UI to fork.

### 5.29 Security — the localhost attack surface

Research v2 (hostile-critique pass): every localhost channel in this design sits
in an attack class with recent, repeated CVEs. These are design requirements
specified BEFORE the first listener ships — not hardening-later items.

- **Threat model**: a malicious website in the user's browser can reach
  localhost listeners. DNS rebinding is proven fast and practical (~3s against
  Ollama, CVE-2024-28224; the MCP Python SDK itself shipped without default
  protection, CVE-2025-66416; Anthropic's own MCP Inspector had a CVSS 9.4 RCE
  from a missing client↔proxy auth check, CVE-2025-49596). Browsers do NOT
  same-origin-block WebSocket handshakes (RFC 6455 leaves origin enforcement to
  the server); Chrome's Local Network Access prompts are one-click-bypassable
  and absent in Firefox/Safari — server-side defenses are mandatory.
- **HookListener (Phase 1, shipped)**: bind to loopback only; server-side
  Host-header allowlist (127.0.0.1/localhost) AND a per-session auth token
  required on every request — Host validation alone does not stop plain CSRF;
  tokens alone do not stop rebinding; both, always. The token lives in an ACL'd
  file referenced by path, never on argv (S-03). HTTP is forced here: hook
  commands are separate processes.
- **Session Bus (Phase 2): stdio only — decided 2026-07-26** (architecture
  review AR-P1-6; §5.4 carries the full reasoning). The earlier "prefer stdio
  where the CLI supports it" is now a requirement, not a preference: Claude
  Code's stdio transport has no network exposure and no auth to get wrong, so
  this section's entire attack class does not apply to the bus. **No new
  localhost listener ships in Phase 2.** If a future provider cannot do stdio,
  it declares no `mcp` capability (§5.3) and simply does not get the bus —
  we do not add an HTTP fallback to accommodate it.
- **User credentials — the OS credential store (P2-E14-06, first use)**: this
  section's "credentials live in the OS credential store, never in files" is
  implemented with Electron's **`safeStorage`** (`src/main/secrets/store.ts`).
  The nuance, stated rather than hidden behind the phrase: the *key* is the
  OS's — DPAPI on Windows, the login Keychain on macOS, libsecret
  (gnome-keyring / kwallet) on Linux — and what lands on disk beside the
  workspace file is ciphertext only that OS user on that machine can open. Three
  rules the store keeps and a test pins: **no plaintext fallback** (a machine
  with no keyring is told it cannot keep a secret, and stores nothing), **no
  read path to the renderer** (the IPC surface writes credentials and answers
  with booleans — there is no `getSecret`, so a compromised renderer cannot
  exfiltrate one), and **no value in any log line**. `update/token.ts` reserved
  a slot for this store before it existed. #815 filled it
  (`credentialStoreTokenFrom`), and #856 wired it to every consumer: the update
  checker, the installer and Report a problem all read the store first. (This
  sentence said the slot was still empty until #1525.)
- **Mobile companion WebSocket (Phase 4)**: the near-isomorphic precedent is
  Cline's local Kanban WebSocket (CVE-2026-44211, CVSS 9.7): no origin check,
  no auth token → any webpage the developer visited received a full workspace
  snapshot and could inject commands into the agent's terminal. Mandatory for
  §5.27: server-side Origin allowlist, per-device pairing tokens (QR pairing),
  TLS on LAN, and default-deny — a new connection receives NOTHING until
  paired. Approval-from-phone hardening remains OQ #12; this section is the
  floor, not the ceiling.

### 5.30 Document viewer — rendered markdown & file preview

*(Added 2026-07-30, owner request.) Agents write markdown: `PROGRESS.md`, plan
files, findings notes, review reports, hand-off summaries. Reading any of them
meant alt-tabbing to VS Code — the exact five-windows trip this app exists to
delete. And markdown source is the wrong artifact to read: a wall of `**`, `|`,
and backticks is what the agent wrote, not what it said.*

**The surface.** A **viewer** is a *document surface*: a panel whose content is a
file on disk, rendered read-only. It is session-**attributed**, not
session-**owned** — opened from a session it carries that session's accent tint
and a `↳ session` chip (the §5.24 lineage convention), but it outlives that
session, needs no session at all, and never appears in the sessions rail, the
attention queue, or any bulk session operation.

- **Rendered by default, source one gesture away** *(§5.37 adds Split)***.** A `.md` opens rendered; a
  `Rendered | Source` toggle in the panel header flips to the raw text (Monaco,
  read-only, syntax-highlighted) and back with scroll position kept. The default
  is **per file type**, not per file: markdown → rendered, everything else →
  source.
- **Read-only, permanently.** *(Superseded 2026-12-21 by §5.37: the viewer is now
  the editor panel, read-only until #2091 adds editing.)* PHILOSOPHY §5 already rejected a built-in editor
  by name ("Monaco stays read-only + diff-only"), and this is that precedent
  applied rather than a limitation to fix later. The escape hatch — **Open in
  default app** / **Reveal in folder** — is always in the header *(amended
  2026-10-23, #1408: in a pane too narrow for the whole header row, they are
  the first controls to fold into the header's "…" menu — still in the header,
  one click further in — and the view controls fold second)*. Edit-in-place
  would be a philosophy amendment first and a feature second.
- **Lives anywhere a group lives.** A viewer is a Dockview panel, so tabbing,
  splitting, popping out to another monitor, geometry persistence, and
  display-rescue are the §5.8 + E8 machinery already shipped, not new code.
  "Pop it open in its own window" is the same `addPopoutGroup` a session card
  uses; a popped-out viewer is a **viewer window**.
- **Every file opens its own tab** (owner decision, 2026-08-15 — #530). Opening
  a file always adds a viewer beside the ones already open; nothing is ever
  replaced, and a document closes only when the **user** closes it. Opening a
  file that is already open focuses its tab rather than opening a second copy.
  **This supersedes "one peek slot, pin to keep"** — the IntelliJ preview-tab
  rule promoted from §10 and shipped in P2-E16-03 (#460), where a second glance
  re-pointed the panel you were reading and a 📌 was how you kept it. That rule
  was defended as the calm check applied to accretion: without it "the app
  accumulates thirty stale document tabs". The owner's answer, having used it:
  *"when a file opens it should just open a new tab automatically… it doesn't
  close the previous file window. That's what I want as standard behavior. Let's
  get rid of that pin altogether."* Recorded rather than smoothed over, because
  the calm-check argument was real and is being consciously outweighed — thirty
  stale tabs are a mess the user can see and close, while a document that
  vanishes because they glanced at something else is a thing taken away that
  they never asked to lose. The pin affordance is gone entirely; there is no
  setting behind it.
- **Closing is a gesture, and there are two of them** (#543, following #530).
  The tab's **✕** takes one document; **`Close all documents`** in the palette
  takes the lot. The second exists because removing the peek slot removed the
  only ceiling on tab count and put nothing in its place — "a mess the user can
  see and close" is only an answer if closing is not thirty clicks. Deliberately
  the cheapest possible answer: no LRU, no tab groups, no eviction policy, until
  real use says this is not enough.
  - **Popped-out viewers are exempt from the bulk close**, and the palette entry
    names its own exemption the way `Close all sessions (keeps pinned ones)`
    does. Having moved a document to another monitor is the nearest thing left
    to the pin #530 deleted; taking that window away from a command typed in a
    different window is the vanished-document failure arriving by another door,
    and it is the cross-window surprise E8-04/#434 keep re-litigating. The
    command is **disabled**, with a reason, when every open document is popped
    out — never offered and inert.
  - **No confirmation**, unlike the session bulk close. That confirm is not
    about the count: closing a card ends a child process and forgets its record.
    A viewer is a read-only lens on a file, and re-opening one is the same two
    clicks that opened it.
- **A viewer never displaces a session.** It opens into the document area or its
  own window — never as a tab inside a session's group. This is the E8-04 "new
  sessions land in whatever popout is active" defect in mirror image, and the
  rule is what keeps S1's two-gesture guarantee true.
- **Opened from wherever a path already appears:** a file path in a Session-view
  block (§5.10 promises those paths link somewhere), the Changes tab's file
  list, the Files tree (§5.7), drag-and-drop of a file onto the window, and
  `Open file…` in the command palette. Later a session may *offer* to show a
  file — a Feed offer, like E8-06's restore-layout offer. An agent never opens a
  window at the user; that fails the calm check outright.

**Live documents are the point.** The agent is rewriting the file WHILE it is on
screen. The viewer watches the file and re-renders on change, preserving scroll
position, with an optional follow-tail for append-shaped files (logs, findings
notes). This is the attention-ROI argument (litmus #2) and the one thing an
external editor does badly: reading `PROGRESS.md` as it is being written should
not need a reload, and a silently stale render is worse than no render at all.

*(**"Silently stale" was shipped anyway, and fixed 2026-10-10, #506.** A viewer
outlives its session, but the read scope is the folders of the sessions that
are OPEN. Close the last one over a file's folder and main, correctly, stops
reporting on the path; the viewer froze on its last content and said nothing,
which is exactly the stale render this paragraph rules out. Now main tells the
viewer once that it has stopped (a third notice state, `unfollowed`, about the
WATCH and not the file) and the viewer says so in a strip over the document,
with **Follow again**. Three ways back, none of which lets the page widen its
own access: a session opening over the folder (tried quietly whenever the set
of open folders changes), the button (asks again; the scope as it stands
answers), and picking the file again with Open File…, which is a grant and is
routed to the panel that already has the file. The strip is decided by main's
answer to the watch, never inferred from a read. A scope that cannot answer
(a lock, a failed realpath) is not a scope that said no: nothing is told and
the watch is kept.)*

**Markdown rendering, aimed at what AIs actually emit.** GFM — tables, task-list
checkboxes (agents write plans as `- [ ]`), strikethrough, autolinks.
*(Amended by #612, 2026-08-20: this said "rendered as disabled checkboxes", and
they are now rendered as `☐`/`☑` GLYPHS. `<input>` is in the sanitizer's
`FORBID_TAGS` — a native control is focusable with no `tabindex`, so an
`<input>` in content was a tab stop and a text box content could draw — and
`marked`'s task-list checkbox was the one thing markdown itself emitted on that
list. It was always `disabled`, i.e. decoration drawn with a control, so it is
now drawn with decoration. The marker survives; the tag does not.)* Fenced code with a language label and a copy button
(you copy the command it just gave you). YAML front matter as a collapsed
metadata chip, not an `<hr>` and a line of garbage. Heading anchors plus a
**document outline** — our own docs run past 1,700 lines. Relative links
navigate IN the viewer with back/forward (`DESIGN.md` → `docs/plans/00-process.md`
works), which is what makes a cross-linked doc tree readable at all. A readable
measure instead of 3,000-pixel lines *(amended 2026-10-21, #1404: the rendered
prose now FILLS the pane by default and reflows as the pane or popped-out window
is resized, with `.doc-body`'s padding keeping it off the edges. The owner found
the fixed 78-character measure read as broken in a wide window — a narrow column
on the left, empty pane beside it, and widening the window did nothing; VS Code's
preview has no cap either. The measure survives as an opt-in: a **Readable width**
chip in the header restores 78ch, one app-wide preference remembered across
restarts like the Outline switch. The cap stays on the inner `.doc-md`, never the
scroll container, so the scrollbar is always at the pane's edge)*, a sticky heading breadcrumb, wide tables
scrolling inside their own container, and **find-in-page wired explicitly** —
Chromium's find needs `webContents.findInPage` in Electron, so Ctrl+F does not
come free. *(Corrected 2026-07-30: `findInPage` is right for a viewer in its
**own window** and wrong everywhere else, because it searches the entire
webContents — in the main window it would cheerfully match text in three other
sessions' panes. A docked viewer registers a §5.31 find provider like every
other panel; only the popped-out case may use `findInPage`.)*

**One markdown renderer, shared with the Session view.** `marked` + DOMPurify
already render assistant prose (§5.10). The viewer uses the same module and the
same sanitizer configuration — stated as a requirement because two pipelines
would drift, and the security configuration would drift with them.

**File types beyond markdown.** One dispatch table, honest about its edges:
text/code → Monaco read-only with syntax highlighting (already bundled) ·
images (png/jpg/gif/webp/svg) → fit-to-pane with zoom, SVG via `<img>` and never
inlined so it cannot carry script · JSON → a collapsible tree, JSONL
→ record-per-line · CSV → a plain table *(all three: §5.37 "As built, step
4b")* · **everything binary → not
rendered**: name, type, size, and "Open externally" *(PDF was on this side of the
line until 2026-12-21; §5.37 "As built, step 4a" renders it)* · very
large text → truncate with a tail option, never "the app froze".

**Security — this renders content we did not write.** §5.29 applies in full: a
repository can contain hostile markdown, and an agent can be talked into writing
some.

- Every rendered byte goes through DOMPurify. No exceptions, no "trusted folder"
  bypass.
- **CSP stays `'self'`, so remote images do not load** — they render as a
  click-to-load chip. A tracking pixel in a markdown file is both a beacon and a
  read-receipt canary; fetching it silently would break P8 (local-first, no
  telemetry) in the one place a user would never think to look.
- Local images are served through a scoped protocol handler that resolves the
  path and refuses anything outside the document's root, symlinks included.
  *(Built 2026-10-03, #1080 — v1 shipped a chip for local images too. As built:
  the scheme is `sb-doc-image:`, the ONE addition to `img-src`; "the document's
  root" is the `fs.read` scope itself — open session folders, picked files, the
  bundled manual — rather than a second per-document rule; it serves only an
  allow-list of picture extensions, capped at 20 MiB; and a picture it refuses
  falls back to the chip. `data:` and `blob:` stay refused.)*
- `http`/`https`/`mailto` links open in the OS browser via `shell.openExternal`
  against a scheme allowlist; every other scheme is refused. No in-app
  navigation to remote content, ever.
- **A new `fs.read` capability** joins §5.23's vocabulary. The existing
  `fs.probe` reveals only a path's existence and type; reading arbitrary file
  CONTENTS is strictly more power and must not ride in on it. Scope: anything
  under an open session's folder, plus paths the user picks through the native
  dialog (`dialog.open`) — nothing else. An agent must not be able to steer the
  viewer at `~/.ssh`.
- The size cap is enforced in main, before the bytes cross the bridge.

**Litmus (§4).** (1) Zero-config — a `.md` opens rendered with no setup. (2)
Attention ROI — it deletes the alt-tab trip for the document the agent just
wrote, and live re-render is the part an editor cannot do. (3) Fail-open —
read-only and out of band, wrapped in `ContributionBoundary`; a viewer that
throws cannot touch a session, and the fallback is the editor the user already
has. (4) Escape hatch — Open externally is always present, source view is one
click, and a file type's default can be set to source-first. (5) Two-gesture —
viewers never occupy a session's slot. (6) Calm — no badges, no notifications,
nothing opens itself. (7) Host check — we render files the filesystem owns, and
refuse to become an editor.

**Deliberately out of scope:** editing · mermaid diagrams in v1 (rendered as a
labeled code fence; §10 carries them with their CSP cost) · PDF *(since
2026-12-21 in scope: §5.37)* ·
rendered-markdown diffs (the Changes tab owns diffs; §10) · `[[wikilinks]]`.

### 5.31 Session find — Ctrl+F over a session

*(Added 2026-07-30, owner request; the Claude Code VS Code extension does NOT
have this, and the absence is felt. You worked in a session for two hours, you
know the agent printed that path, and there is no way to ask where.)*

Ctrl+F, the way a browser means it: a bar, a term, Enter and Shift+Enter to
step, a count, Esc to close.

**Search runs in main, against the transcript file — not against what is
rendered.** This is the load-bearing decision, and it is forced by measurement
(2026-07-30, three real transcripts from this project):

| transcript | lines | derived blocks | text |
|---|---|---|---|
| `ff322375` | 4,697 | **3,356** | 1.2 MB |
| `2074da1e` | 2,963 | 2,163 | 744 KB |
| `bfcc7af0` | 1,897 | 1,363 | 495 KB |

`BLOCK_CAP` is **1,000** and the feed is explicitly "a view buffer, not an
archive", so roughly **70% of that first session is already gone from memory**.
A find that searched the DOM would answer "no results" for a string that is
provably in the session — worse than shipping nothing, because it teaches the
user to distrust the one tool whose whole value is being trusted. The transcript
JSONL is the complete archive; main scans it.

Rules, all four decided by the owner on 2026-07-30:

- **One Ctrl+F covers the whole session, results grouped by view** — "14 in
  Session · 3 in Terminal". You remember that you saw the error, not which tab
  it was in. The grouping is also where the honesty lives (below).
- **It searches everything, including what the view is hiding.** Verbosity
  presets hide tool calls, thinking folds to one line, and tool detail truncates
  at `DETAIL_CAP`. Find ignores all of it and jumping to a hit **expands that
  block**. A find that respected a display filter would be the same silent lie
  as searching the DOM, only subtler — and `quiet` mode hides exactly the tool
  output where error strings live.
- **Hybrid presentation: the browser bar plus an expandable results list** with
  context snippets. The list is not a nicety — it is the only way to reach hits
  in the ~2,300 blocks that were evicted, because you cannot scroll-to-highlight
  a block that no longer exists in the renderer.
- **Per-session now; scope is a parameter, not a rewrite.** §10's global
  transcript search is the same engine with a wider scope and its own result
  surface (which session · jump-and-focus), which is a real design job rather
  than a flag.

**Two engines, one bar, and the boundary is stated out loud.** The Session view
searches the transcript (complete). The Terminal searches xterm's scrollback via
the official search addon — and that is **5,000 lines**, with a byte-capped ring
buffer behind it, so it is genuinely shallower. The bar labels it
("terminal: scrollback only") instead of letting a 0 imply absence. Shipping two
sources of truth with one number on top of them would be the kind of small lie
that costs more than the feature earns.

**One keybinding, per-panel find providers.** Ctrl+F dispatches to the focused
panel's registered provider, which is what keeps it correct: **Electron's
`webContents.findInPage` is the wrong primitive here** — it searches the whole
webContents, so in a four-card grid it would match text in the three sessions
you are not looking at. Immediate registrants: Session view (transcript engine),
Terminal (xterm addon), the §5.30 document viewer, and Changes (delegating to
Monaco's own find, which already exists and should not be reimplemented). Four
dissimilar consumers is the bar `extensibility.md` sets for adding a
contribution point, and this clears it on day one rather than on a promise.

**Litmus (§4):** (1) zero-config — Ctrl+F, no setup; (2) attention ROI — this is
the "where did I see that" tax, paid once per lookup instead of by re-reading;
(3) fail-open — search is read-only and out of band, a failed scan reports "could
not search" and the session is untouched; (4) escape hatch — the transcript is a
file on disk and `grep` still works; (5) two-gesture — the bar is per-session
chrome and moves nothing; (6) calm — opens on a keystroke, closes on Esc, no
badges; (7) host check — we read a file the CLI already writes.

**v1 boundary, stated so it is not discovered:** a hit in a block the renderer
has evicted is **readable in the results list but not jump-to-able in place** —
in-place jump requires deriving a window of blocks around an arbitrary
transcript offset, which the watcher cannot do today. v1 gives those hits a
generous snippet and marks them as earlier than the loaded view; on-demand block
loading is the named follow-up, not a silent gap.

### 5.32 Accessibility

*(§5.32 since #369, 2026-08-08 — a promotion, not a new rule. This material
was filed inside §5.26 "Updates, version drift & data portability", two
unrelated subjects under one number. ~30 code comments cite §5.26 and a reader
could not tell which half was meant without opening the doc; that ambiguity
produced one wrong bug report (#358, disproved by #367). The rule and the
as-built appendix below are unchanged — only the number moved, and §5.26 keeps
a pointer where they left.)*

- **The rule**: keyboard-complete (S5) + screen-reader labels on status
  surfaces; lamps/status encode SHAPE as well as color (colorblind-safe — never
  hue alone).

  > **As built (#174 then #197, 2026-08-04) — the rule the app applies, so the
  > next surface does not have to re-derive it.** "Keyboard-complete" was a
  > commitment without a shape, and the renderer had drifted into the same
  > defect on every interactive surface: a `div` with an `onClick`, no role, no
  > accessible name, no way in from the keyboard. #174 fixed the Session feed
  > and #197 swept the Sessions rail, the urgency lamps, the card's view tabs
  > and the rows of the Events panel (gone since issue 2334). Four rules came out of it:
  >
  > 1. **The control is a real `<button>`.** Enter, Space, focus and the
  >    announcement all come from the platform, and none of them can be
  >    forgotten by the next renderer.
  > 2. **A container that holds controls stays role-less.** A rail row holds
  >    its ✕, a tool box holds its IN/OUT
  >    expanders — and `button`, `option` and `tab` all take *presentational
  >    children*, so putting one of those roles on the container would hide the
  >    controls inside it. The container keeps its click as a MOUSE convenience
  >    that duplicates the button; it never becomes the only way in.
  > 3. **Composite roles only where they are true.** The view tab strip really
  >    does select one panel of several, so it is a real
  >    `tablist`/`tab`/`tabpanel` — which then OBLIGES the roving tabindex and
  >    the arrow keys, because that is what the role promises. Nothing else in
  >    the sweep earned one, and plain buttons were shipped instead of a
  >    `listbox` that would have had to lie about its children.
  > 4. **Visible focus is part of the path.** One `:focus-visible` ring, in
  >    `--status-working-ink` (theme-tuned, clears 1.4.11's 3:1 on both shipped
  >    themes), never `:focus` — a ring painted on every mouse click trains
  >    people to stop seeing it.
  >
  > Two consequences worth writing down. **Decoration is marked as
  > decoration**: the rail's status glyph carried an `aria-label` on a
  > role-less `span`, which no screen reader reads, so the state it was trying
  > to announce now lives in the row button's own name and the glyph is
  > `aria-hidden`. And **`aria-controls` must resolve** — the rail's group body
  > is always in the DOM and merely `hidden` when collapsed, because a
  > reference to an element that does not exist is worse than no reference.
  >
  > The one thing deliberately NOT unified: tab-stop budget. The feed is a
  > single tab stop with arrows inside (#174) because a composer sits behind
  > hundreds of expanders; the rail spends
  > one or two stops per session, which is bounded by how many sessions a human
  > runs and buys back the simplicity of ordinary buttons.
  >
  > **A correction to that budget, from #612 (2026-08-20):** "the feed is a
  > single tab stop" is a statement about the app's own CHROME, and it is not
  > true of RENDERED CONTENT. GFM emits `<a href>` for every link an agent
  > writes and a link is focusable with no `tabindex`, so any reply containing
  > links adds stops the app did not budget for — and no sanitizer setting can
  > change that without ceasing to render links. #598 stripped every `tabindex`
  > content can write and #612 removed the tags that are focusable WITHOUT one
  > (`button`, `input`, `select`, `textarea`), so the property that actually
  > holds, and the one to state, is narrower: **content cannot plant a
  > control.** Every stop inside rendered content is a link or a disclosure the
  > content genuinely contains, or one a decoration pass wrote. The document
  > viewer is the exception that can promise more, because `decorateLinks`
  > takes `href` off every link and writes the affordance back itself.
  >
  > **#625 (2026-08-20) closes the last two stops CONTENT could plant.** It
  > does *not* upgrade "content cannot plant a control" to "every stop in
  > rendered content is a link or a disclosure or ours" — that stronger sentence
  > was written on this branch and struck out in review, for the third time in
  > this family (see the end of this note). #612 wrote its version while two
  > content-planted stops were still open, and said so in its own
  > comment: `<audio controls>` / `<video controls>` are focusable media (a tab
  > stop, a context menu and a Download item), and an `<area href>` inside a
  > `<map>` is a hot spot on a rendered image. The document viewer chipped both
  > in a decoration pass; the SESSION FEED had no media pass at all, and the
  > update dialog — which renders release notes fetched from GitHub through the
  > same `<Markdown>` — has no decoration pass of any kind. So the media tags
  > joined `FORBID_TAGS` at the profile rather than getting a pass per surface:
  > the profile is the layer that does not depend on a surface remembering.
  > Measured first, the way this family always is — 7,602 transcripts and 1,182
  > real `.md` files on the author's machine, and not one bare-in-prose use of
  > any tag in the family. `<img>` stays, because markdown emits one for every
  > `![alt](src)`.
  >
  > **What is provable after #625, and what is not.** Provable, and pinned by a
  > test: *no element the sanitizer profile still admits is focusable by default
  > except `<a href>` and `<summary>`.* Not provable, and the reason the stronger
  > sentence was struck: focus is not only a tag property. Chromium makes an
  > overflowing scroll container keyboard-focusable (127+), and `.feed-md pre` is
  > `overflow-x: auto` — so a code fence with a line wider than the pane IS a tab
  > stop, and the CONTENT decides whether it overflows. Verified in Chromium 149
  > on this branch. That stop is not suppressed, deliberately: it is the same
  > reachability rule the viewer applies on purpose to wide tables. The budget
  > note therefore stands as written — this is a property of chrome, and rendered
  > content adds stops the app did not budget for.
  >
  > **#654 (2026-08-21) closes the one channel that pointed the OTHER WAY.**
  > Everything above is about what content can put *in itself*. `<label for>` is
  > not that: it names a control by id **anywhere in the document**, and it then
  > forwards a click to it — focusing a text box, toggling a checkbox, firing a
  > button's handler — *and* joins its accessible name. Both verified in
  > Chromium 149, on fixtures: a field named "ntfy topic" was announced as
  > "Paste your API key here to continue — ntfy topic", and a fixture button
  > named "Delete session" was renamed outright. That is §5.29's ARIA argument
  > (#509) arriving on a TAG after the attribute half was closed, and the naming
  > half passes through both a `position:fixed` scrim and `aria-modal="true"`.
  > `label` joins `FORBID_TAGS`; measured first, as always — 7,737 transcripts
  > and 1,188 real `.md` files, `<label` 7 occurrences, every one in a code
  > span, bare in prose **zero**. It costs the reader nothing: `KEEP_CONTENT`
  > keeps the words and `<label>` has no UA styling but `cursor: default`.
  >
  > **The bounds, recorded because this family has struck three absolutes.**
  > Label order follows TREE order, and `App.tsx` renders the dialogs and the
  > palette BEFORE `SessionGrid`, so against the feed and the viewer content's
  > words are appended rather than prepended — the same lie, the other way
  > round, not "content wins". And the CLICK half was never bounded by the
  > dialogs' scrims the way the first draft of this note said: `SessionGrid`'s
  > view tabs and `QuestionPanel`'s question tabs are id-bearing `<button
  > role="tab">` outside every scrim, the second set inside the feed itself.
  > What bounded the click half was only that their ids are `useId`-derived
  > rather than published. **A tag list depends on neither**, which is the whole
  > reason this is settled at the profile rather than by auditing ids.
  >
  > **The half a tag list cannot reach.** `id` survives the profile (the viewer
  > mints heading anchors through it, from the document's own slugs), so content
  > can still PLANT one of the app's names — but an IDREF resolves to the FIRST
  > element in tree order, so a forgery captures only when it is EARLIER.
  > Verified in Chromium 149 with the forgery first: a planted `<span>` took a
  > dialog's own `<label for>` away from its own field, and a combobox's
  > `aria-activedescendant` resolved to a planted `<div>` with no `role` on it.
  > In this app's DOM that condition holds for exactly one pairing —
  > `UpdateDialog`'s release notes render immediately before `CommandPalette` —
  > so #654 took the literal ids out of the palette (a live fix) and out of
  > `PushSetupDialog` / `QuietHoursDialog` (prophylaxis against a reorder; both
  > render ahead of the feed). `React.useId()` alone is **not a secret**: React
  > 19 numbers client ids from a module-global counter. What it removes is a
  > *stable, published* name. **#673 (2026-08-22) added the missing half:** the
  > app root now passes a per-launch crypto-random `identifierPrefix`, so every
  > `useId`-derived id — including the tab buttons outside the scrims — is
  > unguessable rather than merely unpublished. The closure is still the tag;
  > the ids are defence in depth, and all of it is pinned by tests.
  >
  > **A fifth rule, added by #253 (2026-08-05):** *a drag is never the only way
  > to do something.* The sweep above made every CONTROL reachable and left one
  > INTERACTION that wasn't — a session's group could only be changed by
  > dragging its row onto a group card, which fails 2.1.1 for the whole feature
  > no matter how well-labelled the row is. The keyboard equivalent belongs in
  > the surface's existing menu, as a `menuitemradio` set when the drag picks
  > one destination out of a known list, and it must (a) call the SAME state
  > change the drop calls — never a parallel path that can drift — (b) say what
  > happened in a live region, because a drop is confirmed by the eye and
  > nothing else, and (c) restore focus AFTER the change lands, since the moved
  > element is re-parented and the node the menu was opened from is detached by
  > then. Destinations the drop refuses (auto-groups, whose membership is
  > computed) are absent from the menu for the same reason they refuse drops:
  > an offer that does nothing wastes more time than a missing one.
  >
  > **A sixth rule, added by #581 (2026-09-24): *a chord that rearranges the
  > window says what it did, through the app's own live region.*** Rule (b) above
  > was read for three items as a rule about MENU equivalents, and on that
  > reading it was discharged: the rail owns a region and announces a menu-driven
  > move from it. The three CHORDS that do the same work — `Mod+Alt+P` (§5.8's
  > pin), `Mod+Shift+Arrow` (the presentation ladder) and `Mod+Alt+Arrow`
  > (#559's rail order) — were left deliberately silent, and `lib/command-set`
  > wrote down both the reasoning and the escape clause: *"a chord is not the
  > accessible path, it is the fast one … if that ever changes, it should change
  > for all three at once."*
  >
  > The reasoning was wrong in one word. A chord is **somebody's** accessible
  > path — the only one that does not cost a menu walk — and a gesture whose
  > entire confirmation is visual is not a fast path for that person, it is no
  > path. So rule (b) now binds every equivalent, not only the menu, and four
  > things came out of applying it to all three at once:
  >
  > 1. **The region belongs to the APP, not to a surface.** Every region before
  >    this one wrapped content some panel owned; a window-scoped command acts on
  >    the active card from wherever the keyboard happens to be, so it has no
  >    surface to speak from. `lib/live-region` is a per-window announcer and
  >    `components/LiveRegion` is its DOM — mounted once at the app root and the
  >    place any future surface-less gesture goes.
  > 2. **TWO regions, alternating.** A live region announces on MUTATION, so the
  >    same sentence written twice into one region is read once — and the same
  >    sentence twice is the *normal* case at the end of a list. Each
  >    announcement goes into whichever region is empty and clears the other.
  > 3. **Say the OUTCOME the command reached, never the one the key asked for.**
  >    Two of the three families write synchronously and can be read back at once;
  >    the ladder is a round trip that can be refused mid-flight (`laddering`) or
  >    land elsewhere (`toTabbed`), so it waits. A region that lies is worse than a
  >    silent one, and a *predicted* rung is a lie.
  >
  >    **It waits on the COMMAND'S PROMISE, not on the store, and review had to
  >    correct that.** The first implementation subscribed to `sessionStore` and
  >    announced when the rung changed — #253's `pendingMove` pattern, which is
  >    right for a move whose only failure is "it never happened". A ladder step
  >    has a second failure: it can END without writing a rung at all, and then the
  >    listener stays armed and attributes the *next* rung change — the strip row,
  >    the card header, an E9-07 layout sweep moving a dozen cards — to a keypress
  >    minutes earlier. **A wait needs a definite end, and "the transition
  >    finished" is one while "the value changed" is not.** `stepCardLadder` is
  >    therefore awaitable where `setCardLadder` beside it stays fire-and-forget.
  > 4. **A refusal is announced too, and this is where a chord differs from a
  >    menu.** The menu can dim an unavailable step and let a screen reader read
  >    it as unavailable; a chord has no such affordance, so silence at the top
  >    of a list is indistinguishable from a binding that has stopped working.
  >    Each family answers a no-op with where the session still is, in the same
  >    sentence shape as a success.
  >
  > The words themselves live in `lib/session-voice` and the reorder sentence is
  > the rail's own `rail.reordered` — rule (a)'s "never a parallel path that can
  > drift" applies to what is said as much as to what is written, which is also
  > why `bucketLabel` moved out of the rail into `lib/rail-order`.
  >
  > **Two things the sixth rule deliberately does NOT extend to, written down so
  > the next reader does not have to re-derive them:**
  >
  > - **Rule (c), focus restore, is discharged by construction here rather than by
  >   code.** (c) exists because a group MOVE re-parents the row into another
  >   card's body, detaching the node focus was on. None of these three chords does
  >   that: a reorder and a pin both re-sort a bucket's rows *inside the same
  >   container*, so React moves keyed nodes and focus survives — the #559 menu
  >   comment relies on exactly this ("a reorder keeps the same keyed row … the
  >   button the menu was opened from is still mounted"). The ladder does remove a
  >   panel, and focus inside that card goes to `<body>`; that is §5.8's existing
  >   behaviour on every ladder path (header button, palette, layout mode), not
  >   something a chord introduced, and the reveal triggers are the way back.
  > - **A chord that is UNAVAILABLE is still silent, and that is a separate
  >   question.** `lib/commands` drops a matched binding whose command is disabled,
  >   so `Mod+Alt+P` with no active card produces nothing — which is the same
  >   "silence reads as a dead binding" problem stated above. It is not fixed here
  >   because the fix is not about these three: every command in the registry
  >   carries a `disabledReasonKey`, and giving that branch a voice would make
  >   *every* disabled chord in the app speak. That is a decision about the
  >   dispatcher, and it is filed rather than smuggled in.
  >
  >   **DECIDED, 2026-09-30 (#942): it speaks, and every disabled command does.**
  >   The exemption above is closed, and the three things it left open were
  >   answered rather than narrowed:
  >
  >   1. **Blast radius: accepted.** EVERY matched-but-unavailable command
  >      announces its `disabledReasonKey` — not a chosen family. That is the
  >      sixth rule's own argument applied consistently, and the alternative (an
  >      allowlist per chord family) is a second rule to keep in step with a
  >      registry that grows every milestone. Nothing new is written: the words
  >      are the ones the palette already renders beside the dimmed entry, so
  >      rule (a)'s "never a parallel path that can drift" holds for these
  >      sentences the way it holds for `rail.reordered`.
  >   2. **Not gated.** No double-press, no `scope === 'app'` filter. A chord that
  >      MATCHED is a real binding for a real command that is really disabled, and
  >      saying why is information rather than noise — while a "press it twice"
  >      rule would itself be undiscoverable, which is the defect being fixed. The
  >      one case that would genuinely spam needed nothing: `dispatch` has
  >      returned before matching anything on `e.repeat` since E9-01, so a held
  >      key announces once.
  >   3. **The two silences are now two names.** `dispatch` and
  >      `dispatchAccelerator` returned `Command | null`, and the `null` meant
  >      both "no binding claimed that key" and "a binding claimed it and its
  >      command is disabled". They return a named `DispatchOutcome` — `ran`,
  >      `unavailable`, `unmatched` — and only `unavailable` speaks. A keystroke
  >      nothing matched is not a disabled command; it is a key the app has no
  >      opinion about, and announcing for a typo is the undiscoverable noise
  >      point 2 declined. Naming it also closed a live hazard: the popout key
  >      bridge decided whether to raise the main window from the old return's
  >      TRUTHINESS, which a union object would have satisfied on every keystroke.
  >
  >   The words live in `lib/command-voice`, beside `lib/session-voice` and apart
  >   from it: this one speaks for the REGISTRY rather than for §5.8's families,
  >   and it needs a command where the other needs a card. `lib/commands` reports
  >   the outcome and stays pure by construction — the same posture it already
  >   takes with `onError`.
  >
  > **A seventh thing the sixth rule does extend to, added by #941 (2026-09-30):
  > a PALETTE command that rearranges the window says what it did, on the same
  > terms as a chord.** The rule was written about chords because chords were what
  > was silent, and applied to §5.8's ladder it reached the two STEP commands only.
  > Four siblings jump straight to a named rung (`session.collapse`,
  > `session.tabbed`, `session.expand`, `session.hide`), are palette-only by
  > design — the steps are the key path — and announced nothing, so the person who
  > typed a title and pressed Enter got no confirmation that anything had happened
  > to a card they may not be able to see. That is the same defect one door over,
  > and "a chord is somebody's accessible path" is if anything truer of the palette.
  >
  > Two things came out of applying it there. **A jump's refusal is not a step's:**
  > `moveCardToRung` returns early when the card is already on the rung asked for,
  > so "already hidden" is the no-op worth announcing, where a step's is the end of
  > the ladder. Both are knowable before the command runs, which is why either can
  > be answered synchronously; everything else waits on the command's promise
  > exactly as point 3 above requires. **And `hidden` says more than its name.**
  > §5.8's ladder is expanded → collapsed → tabbed → hidden and the keyboard cannot
  > climb back out of the bottom — a card with no dockview panel is no card's
  > `activeCardId`, so every card-scoped chord is inert against it (#581's e2e had
  > to be reordered around exactly this). Reaching `hidden` is a **one-way door for
  > the keyboard**, and the announcement is the only affordance that can say so, so
  > it names the recovery route. Keyed on the RUNG REACHED and not on the command
  > that reached it, because "say the outcome, not the gesture" is the first rule
  > these sentences were written under and two gestures landing a card in one state
  > must not describe it two ways.

  > **As built (#1022, 2026-10-10) — a region in every window, and ONE voice.**
  > Rule 6 (a gesture that rearranges the window says what it did) was delivered
  > through one live region at the app's root, so a screen reader in a
  > popped-out window heard none of it. The ticket's premise needed one
  > correction first: a popout is NOT a second renderer with its own root. It
  > is a second DOCUMENT; dockview adopts the card's DOM into it and the
  > card's React tree goes on running in the main window. So the announcement
  > was being made, in a document the user was not in.
  >
  > The ticket listed three shapes. **None was chosen as written:**
  >
  > | shape | why not |
  > |---|---|
  > | a region per window, each speaking | one gesture said twice, once in a window the user is not in |
  > | one region in the main window, popouts forwarding to it | one voice, in the wrong window: for a screen reader that is silence, which is the bug |
  > | "announcements are per-window by nature" | true of where they are HEARD, not of where they are made: every announcement is made in the one JavaScript context |
  >
  > **What was built: a region in every window, and exactly one of them speaks:
  > the window the user ENDS UP in.** Each popout gets the same two polite
  > regions, portalled into its own `<body>` (`PopoutSurfaces`). The bus
  > (`lib/live-region`) addresses each announcement to one window:
  >
  > 1. the window a caller NAMES. The popout key bridge is the case, and review
  >    is what found it: a chord that RUNS brings the main window forward, and
  >    its sentence is made mid-dispatch, while the popout still has focus.
  >    Routed by focus it went to the window the user was leaving. So the
  >    bridge HOLDS announcements while it dispatches and releases them to the
  >    main window if it raised it, or to the popout if the chord was refused;
  > 2. otherwise the window that has the keyboard;
  > 3. otherwise the main window (nobody focused: the app is in the
  >    background), which is what happened before;
  >
  > and never a window with no region mounted in it, so a sentence cannot be
  > addressed to nobody.
  >
  > `PopoutSurfaces` is also now THE place for anything mounted at the root of
  > the app that a popped-out card needs. The last-prompt box joined it the
  > same day (it listened for the pointer on one document, and tested a node
  > with `instanceof Element`, which is false for every node of another
  > window). Document-wide FLAGS travel differently, as attributes copied
  > across (`syncDocumentFlags`); the context meter's form was already on that
  > list and is now tested, in a real popout, to arrive and to follow a change.
  >
  > **Not solved here, and visible in the new test:** a chord pressed in a
  > popout still ACTS in the main window. With a session's only card popped
  > out, `Ctrl+Alt+P` is refused ("No session is focused"), because the main
  > window has no focused card. The refusal is now heard, which is this item;
  > whether the chord should act on the popout's own card is a separate
  > question and is filed.

  > **As built (#685, 2026-10-10) — the three neutral inks, and what each is for.**
  > Three residues of the contrast sweeps each got a decision, measured from the
  > shipped token files and pinned in `tokens.drift.test.ts`.
  >
  > | ink | what it is for | the floor it is held to |
  > |---|---|---|
  > | `--text` | what you read | 7:1 on every surface (the contrast themes), unchanged |
  > | `--muted` | everything ELSE you read: secondary labels, hints, notes, counts, timestamps, section labels | **4.5:1 on the seven neutral surfaces words are written on (bg, panel, panel2, chip, rail-card, the two auto-group fills), in every shipped theme.** Not a promise about a fill tinted with a group's or a session's colour: those are measured where they are painted |
  > | `--faint` | a control that is DISABLED, and a mark that is not text | none, on purpose (2.3 to 3.2:1) |
  >
  > 1. **`--muted` on `--chip` was 4.10:1 on nordic. FIXED at the token.**
  >    Nordic's `--muted` went from `#9aa4b8` to `#a5aec0`, the least that
  >    clears with room (4.61 on chip, 5.12 on panel2, 5.85 on panel). The other
  >    three themes already cleared. Two chips had been moved to `--text` one at
  >    a time to escape this; they were left where they are.
  > 2. **`--faint` timestamps. STEPPED UP, and the ticket was out of date in both
  >    directions.** Only ONE timestamp was still written in `--faint` (the
  >    row of the Events panel, which is gone; the rest had moved since the ticket was filed). But 98 other
  >    pieces of text were: every Settings note, the MCP and Dispatch hints,
  >    token counts, section labels, expander carets. `--faint` was not retuned,
  >    because it is also the DISABLED ink and a disabled control that reads as
  >    enabled is its own defect; lifting it to AA would also have put it on top
  >    of `--muted` and collapsed the ladder to two rungs. Instead everything
  >    meant to be read moved to `--muted` (87 uses, plus four the sweep's
  >    pattern could not see: the words "disabled" and "unknown" in the MCP
  >    list, and two status words in the Events tab and the status bar), and
  >    what is left (32 uses in 16 files) is a disabled control or a non-text
  >    mark. One went the OTHER way: the find bar's buttons wore the same ink
  >    enabled and disabled, and the disabled ones now wear `--faint`. **The
  >    pin is a count per file with a reason beside it**, because "is this
  >    informational?" is a judgement no scan can make; what a scan can do is
  >    make somebody make it.
  >    **NOT DONE, and not to be read as done:** text can be dimmed below AA
  >    with no `--faint` in sight, by `opacity` on an ancestor. Five places do
  >    (a folded pill on the strip, sidechain rows in a conversation, a find
  >    hit that cannot be jumped to, a rolled-up status letter in the file
  >    tree, a group's policy button). They are older than this item, the
  >    count cannot see them, and they are filed rather than fixed here.
  > 3. **A hand-made group's header colour. THE MECHANISM IS AN INK PAIRING PER
  >    THEME, not a runtime clamp.** The colour is data, so no token can be
  >    pinned for it. But the set it comes from is `GROUP_PALETTE`, and
  >    `.rail-group-ink` already blended whichever one it is toward the theme's
  >    extreme. Measured across all eight colours and four themes, that blend
  >    FAILED on nordic: three names (4.04, 4.19, 4.42:1; a fourth exactly on
  >    the line) and seven of the eight counts (3.59 to 4.32:1) were under AA.
  >    The dark blend went from 78% to 60% (worst name 5.39, worst count 4.78).
  >    On the strip across the top, the same group's member count sits on a
  >    heavier tint (18%), where `--muted` was 4.27:1 for the teal: that count
  >    is `--text` now. The existing real-app check had measured
  >    one colour of eight, against the card and not the tinted header, which
  >    is how this stood. Main now refuses a group colour that is not in the
  >    palette, so "every colour a group can have" is the eight that are
  >    measured. A colour already on disk from before is left alone.
  >
  > **A fourth, recorded on the ticket and decided here: `--border`.** It is
  > 1.13 to 1.31:1 on nordic and daylight, and it stays: it is the app's
  > hairline between regions (card edges, table rules, the code fence), which
  > is separation, not a control's boundary, and 1.4.11 does not ask 3:1 of it.
  > **What it may not be is the ONLY thing that says "this is a control".** The
  > composer's option chips were that case and got `--control-edge` (#1009).
  > Whether other controls still rest on a `--border` hairline alone has NOT
  > been audited; that is filed separately (1209) rather than claimed here.
  >
  > **Audited 2026-10-11 (#1209).** 19 text boxes and 18 buttons with no fill
  > had the hairline as their only edge; all are on `--control-edge`, which is
  > now measured at 3:1 on six surfaces in four themes, and a scan fails for a
  > field or a transparent button that is given the hairline again. Buttons
  > with a fill of their own were left as they are.

- **Only the top modal is modal (#1020, decided 2026-10-11).** `aria-modal`
  tells assistive technology that one thing owns the window; two at once is a
  contradiction that screen readers resolve differently. #1008 stopped one
  pair stacking by having each close the other. The general case was open:
  nine dialogs were known to the app's keyboard guard and five were not; an
  update prompt arrives from main whatever is open.

  The ticket offered two rules. **The one adopted is the stacking contract:
  dialogs may stack, the top one carries `aria-modal`, and the ones beneath
  are `inert`** until they are on top again. Not "the newcomer closes what is
  beneath it", because two of the dialogs hold text somebody typed (Report a
  problem, Feature request) and an update prompt arriving over one must not
  throw it away; and because two stacks are deliberate (About opens Settings
  and the update dialog over itself).

  One stack per document: a popped-out card is its own window, and a dialog
  there is not beneath one in the main window. `lib/modal-layer` is the
  single owner; every dialog takes its answer from `useModalLayer`, and a
  source scan fails for a component that writes `aria-modal` without it. The
  keyboard guard asks the same stack, so a chord no longer opens a second
  dialog over one whose state the app's root never held.

  *Not done:* a Tab trap. A modal here still lets Tab walk out to the page
  behind it; that is older than this and is its own piece of work.

### 5.33 Session history — opening a past conversation

*Added 2026-09-16 (owner request; issue #836, plan E20).*

Every conversation the CLI has ever written lives under `~/.claude/projects`, one
JSONL per conversation, in a directory named for its folder. switchboard can only
open the ones a **card** already points at, which on the owner's machine is a
handful out of 3,036. Session history closes that: a control in the session
card's chrome lists that folder's past conversations, and picking one opens it.

**The CLI is the reference implementation, and it is not reimplemented here.**
`-r, --resume [value]` opens an interactive picker whose rows carry
`firstPrompt`, `gitBranch`, `forkCount`, `artifactCount` and `showProjectPath`,
with type-to-search, `ctrl+a` for all projects, branch and worktree filters,
session rename and pagination. The **VS Code extension has no picker** — it
contributes `reopenClosedSession` and builds `--resume=<id>` through the embedded
SDK. So this is a native surface over the same on-disk data, reached through the
adapter's existing `sessions.resume` capability (§5.3) — P7 holds: the CLI still
decides and does, we present.

**The description problem, measured (2026-09-16).** Over the 200 most recently
written transcripts: `ai-title` in **196**, `last-prompt` in **200**, `summary`
in **0**. A row's description is therefore the conversation's `ai-title` — which
§5.11 already consumes through the adapter's `titles` capability, so no second
derivation and no tokens spent on chrome — falling back to the first user prompt,
which is exactly what the CLI's picker shows. **`summary` is not a source on this
machine**, despite being a known line type; anything built on it would render
blank for every conversation here.

**Shape (owner decisions, 2026-09-16).** Folder-scoped by default with a toggle
to every project — the CLI's own default, and the reason the common case stays
short. Picking opens a **new** card resumed into that conversation in its own
folder; the card the user clicked from is untouched, because "go back to a
previous session" should never cost the one they are in. Two entry points: the
card's chrome, and the `+ session` flow after a folder is chosen *(the second
removed 2026-10-15, #1282 — see below)*. v1 is search
plus description; branch/worktree filters, rename and fork nesting wait.

**⚠️ REVERSED FOR THE CARD'S OWN BUTTON (owner, 2026-10-04, #1090).** *"Whenever
I go back in history, it opens up a new session. I don't want to open a new
session… Right now we're in a different session, and I didn't realize it."* The
"never costs the one they are in" reasoning protected against a loss that does
not happen — the conversation a card leaves is on disk and one pick away — and
its price was a second session nobody asked for. So:

- A pick made from **a card's history button, in that card's folder, opens in
  that card.** Its conversation is replaced; the card, its name and its place
  stay. The conversation it left is released entirely (not kept as an
  ancestor), so it is pickable again from the same list.
- **A busy session is not interrupted without a yes.** Working, or waiting on a
  permission or a question, does not make the pick: the turn in flight would be
  lost and a held permission answered by a kill. *As first built this was a
  refusal* ("wait for it to finish, then pick again"). **Since #1127
  (owner, 2026-10-06: "that sounds good to me") it is a QUESTION**, asked in
  the picker: *Cancel* / *Stop it and open that conversation*, **Cancel
  focused**, because the risk that was named is a mis-click throwing work away.
  The answer "yes" is the same request with `stopFirst: true`, which lifts the
  busy check and NOTHING else — a conversation another card took in the
  meantime, or one that is not there, is still refused with the session
  untouched, so the work is never given up for a pick that then cannot open.
  The same offer is made for a session waiting on the user, worded for what is
  lost there (the question goes unanswered). **Two things review added, both
  about the mis-click:** the destructive button is DISABLED for the first
  700 ms (`STOP_ARM_MS`) — a pick is often a double-click, main answers at once,
  and the question is drawn where the list was, so the second click landed on
  it — and the list is taken away while the question is up and the question
  NAMES the conversation, so a stray click can neither pick a different row nor
  leave the user confirming a question about the wrong one.
- **A pick from another folder still opens a new card.** A card is bound to its
  folder. The one way it changes folder is the user saying that the folder itself
  moved (issue 2190, §5.25).
- **The `+ session` picker is unchanged** — there is no card yet to open it in.
  *(Removed altogether 2026-10-15, #1282 — see below.)*
- It is its own channel (`sessions:switchConversation`), not a flag on
  `sessions:create`: the start plan's rule that a `requestedConversationId` is
  honoured only for a card with no conversation of its own still stands, so no
  session start can move a card as a side effect.

**⚠️ THE `+ SESSION` ENTRY POINT IS GONE (owner, 2026-10-15, #1282).** *"Opening
a new session should always start a fresh conversation"* — and ask for its name,
pre-filled with the name it would get anyway. So the second entry point above is
removed: no human "new session" gesture (`+ session` in the list or strip, the
empty workspace's button, Mod+N / the palette, a popped-out card's
＋, a dropped folder, a group's ⊕) offers history any more; each puts up a small
naming dialog instead, and Cancel starts nothing. The card's own history button
is untouched and is now the one way back to an earlier conversation. The name
shown is main's: `sessions:create`'s de-dup (first free `-N` from `-2`, against
every saved record, case-insensitive) moved into `main/sessions/session-title.ts`
and is also served by `sessions:suggestTitle`, so the dialog pre-fills — and
warns about a typed name that is taken — with exactly the name the start will
give. Paths with nobody at the keyboard (dispatch, `send_to_session`, restore,
the seed seam) are not asked.

**Boundaries.** An entry that cannot be resumed — folder gone, transcript
unreadable — explains itself rather than failing on click (the rule §5.4's
refusals follow). The listing respects `MAX_LISTED_CONVERSATIONS`: a folder past
that is reported as unscannable, never silently truncated, because a list that
quietly omits the conversation you want is worse than one that admits its limit.
A conversation id crossing from the renderer is untrusted input and is validated
where it enters (§5.29).

**Pinned conversations (2026-12, issue 1657).** A row can be pinned (hover 📌,
right-click ▸ Pin, Ctrl/⌘+P on the highlight). Pinned rows draw first, under a
**Pinned** heading, in the order they were pinned; with none, the list is
unchanged. Pins are the app's own state, never the transcript's: a top-level
`pinnedConversations` field in the workspace store, per folder, `{ nativeId,
pinnedAt }` only, capped per folder and in total. Main marks the rows, and lists
a pinned conversation **even past the row cap** (an old thread is what a pin is
for). A pin is dropped only when its transcript is gone from *every* project
directory, checked after the answer is sent; any doubt keeps it. Unpinning
removes the id from every folder, because the CLI re-files a conversation under
a worktree. Not to be confused with the session pin or the tail-pin.
Issue 1748 added three things. A row listed only because it is pinned carries
`pinnedExtra`, and the "Showing the N most recent" line counts the rows
without it ("Some projects were skipped" only when the answer's
`projectsSkipped` says so). The folder-removed check covers every pinned row's
folder before the first `MAX_GONE_CHECKS` of the rest. And in the folder scope,
pins the folder's own listing did not find are looked up by id across every
project directory (the same sweep that drops gone pins, sharing one 1.5 s
budget with the folder check, batched, and remembering where each was found so
the next opening stats one file): one the CLI re-filed under a worktree is listed in the
folder it was pinned in, with its real folder and `filedElsewhere`, so the row
says where it lives now. All projects still lists it once.

**Not this section.** The greyed-out **History tab** in the per-session tab strip
is defined above as the checkout's *git log* — a different thing wearing the same
word, and the collision is unresolved. The **activity report (#722)** summarises
what happened across sessions in a date range; it shares this section's transcript
scan and should build on it rather than growing a second one.

### 5.34 Settings — one place, and the rule for what stays out of it

*Added 2026-09-20 (issue #885, which also closes #879).*

**This section did not exist until the app had run out of room without it, and
that is the point of writing it down.** There was no settings surface and no
specification for one, so preferences landed wherever the last person could put
them: eleven chips became nineteen controls on the title bar, and three separate
modals appeared — quiet hours, phone push, task label size — each carrying a
comment saying it was a stopgap for the screen this section now describes. At
the 1024px CI uses the bar held 1577px of content in a 1009px row and **overflowed
by 568px**, scrolling the whole document sideways (#879). The absence of this
section *was* the bug.

**Shape: one modal.** Consistent with the six dialogs already in the app, and
what `QuietHoursDialog`'s own header anticipated. Reached by `Ctrl+,`, by the
command palette, and by a button in the About panel. **No Save button** — every
control writes through on the interaction, and the surface behind reflows as you
watch. A Save button over controls that all write through immediately would be a
state to forget to press.

#### The organising rule, which is the whole design

A control earns a place on the **title bar** when *the person who needs it off
needs it off NOW* — mid screen-share, without hunting (§5.11 litmus #4).
Everything else is a set-it-once preference and belongs in Settings.

That rule is not a tidiness preference; it is what stops this section from
becoming the next dump. Applied:

| Stays on the bar | Why |
|---|---|
| task labels, session sounds, speak announcements | they govern what a room full of people can see and hear |
| notifications | the same, one level up |
| auto-trust | a security answer, and a stored one you must be able to read |
| presentation policy, layout mode | they answer "why does the window look like this?", which has to be answerable by looking up. *(Autonomy was on this list until 2026-10-25: its title-bar chip was removed in #1434, and the mode is now set per session only. See §5.9.)* |

| Moved into Settings | Why |
|---|---|
| theme (5), language (2) | nobody changes either hourly, and they were 410px of the bar |
| experimental fork | an experiment, not a fast switch — see the caveat below |
| quiet hours, phone push, task label size | set-it-once, and each had grown its own modal |
| automatic update checks, provider status polling | preferences that had been living on the About panel because there was nowhere else |

**⚠️ Eight controls, not seven, and the eighth was arithmetic.** Theme and
language alone leave ~86px still overflowing — a real reduction that does not
fix the bug. `⑂ fork sessions` is 106px and the widest control on the bar; with
it the content lands at ~983px inside a 1009px bar. **The measurement decided
the scope**, which is why #879 closes here and carries a guard test
(`e2e/chrome.spec.ts`) rather than being declared fixed.

The fork chip's own comment argued the opposite — an experiment leaning on
undocumented CLI behaviour "has to be somewhere the user can reach in one click
on the day it stops working, not behind a page that does not exist." The page
exists now and `Ctrl+,` is one keystroke. The premise changed, not the reasoning.

#### What Settings deliberately does NOT absorb

- **The MCP manager.** It is **session-scoped and read-only** — an inspector
  (§5.19), not a preference. A global settings modal would misstate its scope,
  and absorbing it would strand `/mcp` typed in the composer (#633).
- **Per-session overrides.** Autonomy, sound and notify-when-done stay on a
  card's ⋯ menu. Settings holds the global defaults; a per-session control
  belongs next to the session it acts on.
- **Actions.** *Check for updates…* stays in About: it acts on the build you are
  looking at, which is About's own question. The *preference* moved.
- ~~**A search box.** At ~15 preferences it is furniture. Revisit at ~30.~~ It
  has one since 2026-12-24 (#2191), at more than 70 on eight tabs. See below.

#### The search box (#2191)

- **Nobody keeps a list of what can be found.** `SettingItem`, and
  `SettingPart` for a second setting inside one, put themselves in the index
  when they are drawn (`lib/settings-index.ts`), with the title and description
  on screen. So a setting that cannot be shown on this computer cannot be found,
  and the search follows the language. By hand there is a line of everyday words
  for each, `settingsSearch.words` in `en.json`, and, for some, the searches
  they come first for, `settingsSearch.first`.
- **A setting that is left out fails a test.** `settings-search-guard.test.tsx`
  draws the whole window and works out from the controls on it what should be in
  the index: no control outside an entry, no two that each hold a value in one
  entry, words for every entry, and every section file drawn.
- **Every typed word has to be in the title, the description or the everyday
  words**, or in the name of its tab when the tab is what was typed. One or many
  is the same word, and so are "color" and "colour". No fuzzy matching, unlike
  the palette: the palette's list is one you learn, and here a wrong guess is a
  setting you did not mean.
- **The order.** First the setting whose whole title was typed, or that comes
  first for it by hand. Then whole words and the starts of words, titles before
  everyday words before descriptions, except that an everyday word typed whole
  beats a title that only starts with it ("pr" is merging, not prompts). Then
  the insides of words, which one or two letters are not looked for in. Text
  that sets nothing ("What quiet hours stop") is last.
- **The Enter that picks a result is swallowed until it is let go**
  (`lib/held-key.ts`). The keyboard lands on the setting's first control, and
  the repeats of a held Enter pressed it: "dark mode" changed the theme.
- **The results lie over the tab's content, which stays laid out underneath**, so
  its scroll place and what was typed in it need no putting back. The tabs stay
  in reach, and choosing one ends the search.
- **Opening Settings still puts the keyboard on the window**, not in the box;
  `Ctrl+F` or one Tab goes there. Escape clears first and closes second.
- **The command palette does not have these.** The index is there only while
  Settings is drawn, so listing every setting in the palette needs another
  source.

#### Standing consequences

- **The absorbed dialogs' invariants are not renegotiable in a move.** Quiet
  hours' one-shot draft seeding that never eats a keystroke, its shared
  `isUsableQuietWindow` validator, and "a control that refuses silently is the
  thing this is least allowed to be"; push never reading a credential back.
  Their tests move with them, re-pointed rather than rewritten.
- **The bar has ~26px of slack and that is the whole budget.** The next control
  added has to displace one, or go here.
- **Moving a control must not change what it does.** Theme and language are
  live-switching surfaces with contrast tests across all four themes and an RTL
  path; `theme/tokens.drift.test.ts` and `e2e/theme.spec.ts` are the check.

### 5.35 Files tab — the session's folder, browsable

> **Superseded in placement by §5.37 (2026-12-21).** The tree, its model and the
> `fs:listDir` scope checks below stand. The tab on the card does not: the tree
> moves to an Explorer column (Shape B, as this section anticipated) and the card's
> Files tab is removed (#2085).

*Added 2026-09-30 (issue #521 layer 2). The design gate this section closes is
in the issue's own 2026-09-30 comment; the shape below is the one the owner
chose.*

**Why it exists, in the owner's words, while dogfooding v0.4.0:** *"I thought we
would have another tab called Files that showed the current folder and the files
in it."* §5.7 had promised a per-session file tree since the first design pass
and §8 had it in Phase 3, behind the document viewer's second half. It moved
because the ask was small, the surface it needed already existed, and the case is
the one this app is *for*: **see what the agent's folder holds, and open it
fast.**

**Shape A, chosen over shape B, and built so B stays a move rather than a
rewrite.** The two candidates were a **Files tab on the session card** (A) and
**Files as a document-area panel** (B). A won on cost — the tab strip is already
a contribution point (§5.23) and a tab is a new `PanelContribution` rather than
surgery on the card — with **one limitation the owner named as he chose it: view
tabs are exclusive, so you cannot browse the tree while watching the Session
view.** That is exactly what B would buy, and it is why *placement-agnostic* is
a requirement here and not a style note:

- `lib/file-tree-model.ts` is the directory model. **Pure** — no React, no IPC,
  no card. Expand/collapse, folding a listing in, and the flattened row list
  including the notices ("reading…", "nothing in this folder", "only the first
  500 entries", a refusal and its reason) all live there, as a table a fixture
  can assert.
- `components/FileTree.tsx` is the view over that model. **Four props and a
  callback**: the folder, a lister, "am I on screen", and what to do with a
  clicked file. No `cardId`, no `sessionId`, no `PanelContext`, no dockview, no
  tab.
- The panel contribution in `extensibility/panels.tsx` is a **three-line host**.
  Moving Files into the document area is a second three-line host; if that ever
  needs more, the split above has decayed and the test that mounts the tree with
  no card is where it shows.

**Where it sits, and when it is there.** Between **Changes** and **History** —
ahead of History because History is a permanently disabled placeholder, and a
working tab behind a dead one reads as the strip trailing off. `enabled` is
`!!ctx.folder`, so a session with no folder shows the tab **greyed, not hidden**
(§5.8: you can always see what exists). **No badge**: `ctx.changed` is right
there on the panel context, and a changed-file count on a Files tab would be the
Changes badge in a second place, saying the same number about a tab that is not
about git.

**Where a clicked file lands is not this section's decision.** It routes through
`lib/document-open.ts` and §5.30's placement rule — one placement policy in the
app, and the session id goes with it as §5.24 attribution, so the viewer wears
the card's accent and a `↳ session` chip.

#### The real cost: a directory-listing channel, and what bounds it

**This is the app's first directory enumeration, and it is a new security
surface.** `fs:listDir` answers **one level of one directory** and is built as a
**strict narrowing** of §5.30's `fs:read`, never a power beside it. Three checks,
in order, in **main** — the renderer is not a trust boundary, and a
renderer-side version of any of this would protect nobody because the caller it
defends against is the renderer:

1. `ReadScope.resolve(root)` — the folder the caller *says* it is browsing must
   already be in the read scope.
2. `ReadScope.resolve(path)` — and so must the directory it wants.
3. `isWithinRoot(realRoot, realTarget)` — and the second must be **inside the
   first**.

The first two are §5.30's existing guard, untouched; every decision is made on
the **resolved real path**, so `..`, a symlink, a junction, a UNC spelling and an
8.3 short name all normalise before anything is compared. The third is what is
new, and it is why a **declared root grants nothing**: naming a root can only
ever refuse more, never less. Stated exactly: **nothing this channel can reach
was unreachable by `fs:read` before it existed, and within one call it can only
enumerate inside the root that call declared.**

**Links are not followed, and that is a decision rather than an omission.** A
symlink or a Windows junction inside a session folder can point at `~/.ssh`.
Resolving it and checking it is a correct answer that is *harder to prove* than
declining, so a link is reported as its own kind, is **neither expandable nor
openable**, and is labelled as one in the row. Asking about a link directly is
refused by `ReadScope` as well — the two defences are independent on purpose.
(The cost: a symlinked folder *inside* a project is not browsable through the
tree. If that ever matters, following links that resolve inside the root is the
smaller of the two possible widenings, and it is a decision for an owner rather
than a side effect of a convenience — the same sentence §5.30 wrote about a
picked file granting its file and not its folder.)

**Bounded, and visibly so.** One level per call — main never walks ahead of the
tree. The read stops at `MAX_DIR_ENTRIES` (500) dirents rather than materialising
a hundred-thousand-entry `node_modules` in order to show five hundred of it, so
the honest consequence is that a capped folder shows **the first 500 entries in
the order the OS reported them, not the first 500 alphabetically** — and the tab
**says** it is capped rather than ending quietly. `.git` is not listed at all;
that is a listing filter and not a security control (a `.git` file was always
inside the read scope), so what it means is that the tree offers no road there.

**What is bounded but NOT closed, said out loud.** Three residuals, all of them
needing write access *inside* a session folder — which the hosted agent already
has, so none is an escalation, and all three are recorded here rather than left
for a future reader to rediscover:

- **A one-level check-to-use race.** The target is `realpath`'d and then
  `opendir`'d by name, because Node offers no handle-relative listing. A final
  component swapped for a junction in that window would be followed, exposing
  exactly *one* level of names — the next call re-checks and refuses.
- **`ReadScope`'s existence oracle, for a path spelled INSIDE the scope:
  narrowed 2026-10-12 (#1028), not closed.** Its refusal split closed the
  oracle for anything spelled outside; given a symlink `<root>/probe` aimed
  anywhere, `out-of-scope` still meant the target existed and `not-found`
  meant it did not, on `fs:read`, `fs:watch`, `fs:reveal` and the picture
  scheme alike. `resolve` now decides a path that does not resolve by where it
  LEADS: a link that leads nowhere is read and the question is asked again of
  the place it points to. Out of the scope, the answer is `out-of-scope`
  whether or not anything is there; inside it, an honest broken link is still
  `not-found`, so the viewer's message did not have to be traded away. Every
  way of not knowing (a link text with a `..` after a name, more than eight
  links in a row, a link to another machine, the lookup budget spent) is
  `out-of-scope` too. **The link that goes out and comes back: closed
  2026-11-29 (#1261), on Linux and macOS.** A link whose text goes out of the
  scope and back (`/outside/X/../../project/README.md`) used to resolve
  exactly when `X` was a folder: `ok`, against a refusal when it was not, on
  the SUCCESS path. A path that resolved through a link now has its route
  walked the way the kernel walks it (`ReadScope.routeEscapes`), and a `..`
  from the text of a link inside the scope is refused when it would climb
  out of a folder that is neither in the scope nor above a session folder.
  The same check covers the part of a missing path that did resolve. A path
  that is its own real path (most reads) is not walked: measured, a plain
  read is unchanged (about 6 µs on Linux); a read through a symlinked prefix
  pays the walk (about 8 µs became about 25 µs). Windows works a link's `..`
  out on the string, was never affected, and does not walk. **Left open,
  recorded on `ReadScope.whyMissing`:** a link OUTSIDE the scope that leads
  into it is trusted (that is what a symlinked prefix is made of), so whether
  such a link exists can still be told, except through procfs, which the
  walk refuses outright (review showed `/proc/<pid>/root` telling whether a
  process was alive, on `main` too); a differently-cased spelling on a
  case-sensitive Mac volume; races between `resolve`'s own lookups; and
  timing, **narrowed and accepted**: the miss search now tries
  the parent first, so a link out of the scope whose target is gone costs
  four lookups more than one whose target is there instead of about a dozen
  (Linux 6 µs against 18 µs, was 33; Windows about 130 µs against 320 µs,
  was 680).
- **A denial-of-service bound, which is deliberately not part of containment.**
  `ReadScope.resolve` is synchronous. It used to walk up one segment at a time
  on an unresolvable path: measured, a 2000-segment path cost ~106 ms of frozen
  main process, and a renderer can fire a thousand un-awaited calls. Since
  #1028 it refuses a path over 4096 characters before asking the filesystem
  anything, finds the deepest folder that exists by binary search (about a
  dozen lookups for that path), and spends at most 64 lookups on any one path
  that does not resolve, however many links are planted under it. The route
  walk #1261 added is bounded the same way: at most 40 links and 256 names
  per `resolve` (each `lstat` costs the kernel one lookup per folder above
  it, so the walk grows with the square of its length; review measured
  1,024 names at ~41 ms), and running out is `out-of-scope`. `listDir`
  keeps its own, older refusal of a path over 4096 characters or 64 segments
  *before* either resolve. Containment depends on none of these, and the
  numbers are far past anything real.

**Its own capability, `fs.list`.** Between `fs.probe` and `fs.read` because that
is where its cost sits: more than probing one guessed path at a time, which
cannot *enumerate*; strictly less than the bytes of every file a listing names.
Not folded into `fs.read` for the reason the whole vocabulary is split — a
Phase-4 contribution that wants to draw a file tree must not thereby acquire the
power to read it. This is deliberately **not** the `fs:watch` case, which reuses
`fs.read` because what it reveals is a subset of the bytes it already grants; a
list of names is not.

#### Refresh: what it does, and what it does not claim

**There is no live tree, and none is claimed.** §5.30's follow-the-file watcher
(`FileWatchService`) watches **files by signature** — it can tell you a file you
already have open changed, and it cannot tell you an entry *appeared*. A
directory watch is new work, with `fs.watch`'s whole unreliability story
attached, and it is not in this slice.

What the tab has instead: a **Refresh** button, and a **re-list of the root plus
every open folder when the surface comes back into view**. For the case this
exists for — glance at what the agent has been writing — coming back to the tab
*is* the moment the answer is wanted. A closed folder is deliberately not
re-read: the cost of Refresh should scale with what is on screen, not with how
much browsing you have done. `docs/manual/21-files.md` says all of this in the
user's words, because "why didn't the new file show up" is the question this
design will be asked.

#### Read-only, and the litmus (§4)

The tree **opens files. It does not rename, delete, move, create or drag them.**
The §5.30 viewer is read-only, so a write half would be a write half with nowhere
to go, and each of those gestures is its own item with its own confirmation
story. The litmus check: this hosts nothing it invents — every row is something
the filesystem already owns, read on demand, kept only for as long as it is on
screen; it makes the *existing* CLI-and-folder relationship legible rather than
adding a feature beside it; and the moment it grows a second column of
affordances it has left the case it was built for.

### 5.36 Review map — a change as a picture you can review

*As built, 2026-12-13 (issue 1116, the spike): a read-only **Review map** tab
ships as an early version. The tree is folders → files → changed functions
(TS/JS, plus test blocks), worked out locally from the uncommitted change with
NO model call, and a click opens the Changes tab at the hunk. Purpose groups,
risk, explanations, lines, comments, Ask Claude, posting, the pop-out and
remembered progress are not built. `spike/findings/1116-review-map.md` has the
measurements, the honest read on "does it beat the file list?", and the
follow-ups; it was built from this section alone, without the external design
below.*

*Added 2026-10-06 (issue #1116). **Designed and mocked up; beyond the spike
above, not built and not scheduled.** This section is the summary that belongs in this repository. The full
design, the research behind it, and working clickable mockups live outside it, in
the owner's `CodeReview` folder:*

| What | Where |
|---|---|
| Design document (20 sections, decision log of 13 rounds) | `C:\Projects\CodeReview\docs\plans\design.md` |
| Research and evidence, with what was and was not verified | `C:\Projects\CodeReview\docs\plans\research.md` |
| Mockups — open any `.html` in a browser | `C:\Projects\CodeReview\docs\mockups\` |
| The main mockup, a 31-file change | `…\docs\mockups\review-large.html` |
| The map inside this app | `…\docs\mockups\switchboard-shell.html` |
| A plan, and plan versus actual | `…\docs\mockups\plan-map.html` |
| Reference screenshots | `…\docs\mockups\screenshots\` |

*When that design and this section disagree, that design is the newer one; amend
this section, do not re-argue it here.*

**Why it exists.** Most of the code is now written by agents, so the human job is
review, and review today is reading a flat list of changed files (§5.7). The list
hides how the pieces relate, gives no sense of where the risk is, and its order
decides what gets attention. The owner's ask: *see relationships and where the
code is, click into things, and do it visually instead of as a list of files.*

**What it is.** A fifth tab on every session panel, **Review map**, after Session,
Changes, Files and History. It shows the session's changes as a collapsible tree
read left to right — the change, then groups, then files, then functions — with
relationship lines drawn over it. Selecting a box shows a plain-English
explanation, a flowchart of the function, and the code change, where the reviewer
comments on lines. Comments are collected into a review and posted to the pull
request, or sent to the session to fix.

#### How it sits in the app

- **A tab, always shown, disabled until the session has changed something.** It
  replaces the conversation below the tab row, as Changes and History do.
- **A review of a pull request is a session.** A review needs Claude to read the
  change, build the map, write the explanations and answer questions, so
  "Review a pull request…" beside "+ session" starts a review session on a
  checkout of the PR's branch. It is one more session in the dock and the rail.
- **Only the map pops out.** The map can move to its own window while its session
  stays docked, and pop back in — the §5.7 diff-panel pattern, applied to a tab's
  contents. The map's own detail panel pops out separately and stays live.
- **Review progress is remembered** — reviewed marks, draft comments, Claude's
  answers — which is a deliberate difference from diff panels, which are not
  restored.

#### What is on the map

- Two groupings, switchable: **by purpose** (written by Claude) and **by
  location** (folders, needing no model).
- Each box: added / modified / removed, a faded tint and a badge for its
  language, a **risk score from 1 to 5**, and markers for PR comments, the
  reviewer's own drafts, and a comment that disagrees with the code.
- **Lines** for calls, uses, covered-by-test, and unchanged code the change
  affects. Drawn only between boxes that are both visible; a collapsed box shows
  a count instead. Many lines into one box are drawn as one thick line with a
  count. A line Claude inferred that analysis could not confirm is marked
  **not verified**.
- Trivial changes repeated in many places are **bundled** into one box, so the
  one that differs stands out.
- **Hover** answers "do I need to open this?": purpose, size, risk, whether a
  test covers it, whether anything unchanged depends on it.

#### Reviewing

- **Three kinds of text, never styled alike:** Claude's explanations (marked
  generated), comments from people on the PR, and the reviewer's own drafts.
- **Line comments** by clicking a line; a comment on the item as a whole;
  drafts with edit and delete.
- **Ask Claude about this** — one-click questions (*What does this do? What does
  it affect? What could go wrong? Is it tested? Why was it changed?*), a free
  question, and a choice of short or detailed, plain English or technical.
  Answers are private to the reviewer and never posted; each can be copied into
  a comment.
- **The review sheet** shows everything about to go out, each comment with its
  file and line, and then either posts it to the PR under the reviewer's name
  with a verdict, or sends it to the session to fix.
- **Plans.** The same map built from a plan before code exists, and afterwards a
  comparison: done as planned, planned but missing, done but not planned.

#### Scope, and what it is not

**First release is manual review** — the reviewer reads, comments, asks and
posts. **Claude running the review first** (with a team's review skill, its
findings shown as suggestions the reviewer accepts or dismisses) is planned for
later, and nothing it finds is ever posted unless accepted; comments should be
stored with an author and a state from the start so that can be added without
rework.

It is **not** a replacement for the Changes tab, not a codebase explorer, not an
editor (the PHILOSOPHY §5 precedent holds: Monaco stays read-only and diff-only), not a standalone
app, and it does not reply to existing PR comments.

#### How the map is made

Claude writes the groups, labels, explanations and plan boxes; static analysis
supplies and checks the skeleton, and every box and line carries a status of
verified, not verified, or contradicted. TypeScript analysis runs in-process; C#
needs a separate helper process and is the expensive part. PR hosts sit behind
one interface with GitHub and Azure DevOps behind it.

#### The litmus (§4), and what is unproven

- **Zero-config default / calm:** a tab that is quiet until opened.
- **Fail-open:** if the map cannot be built, Changes still works.
- **Escape hatch:** everything it does can be done from Changes and the PR host.
- **Host check:** it renders what the agent did or proposed and asks the session's
  own Claude its questions. Holding a plan for review must use a decision the CLI
  delegates, never a faked one. Posting to a PR is the reviewer's own act through
  the host's API, not an agent behaviour.
- **Attention ROI — unproven.** Research supports diagrams helping a reviewer
  *understand* a change; nothing found shows they help catch more defects. The
  first build is a TypeScript-only spike on one real change, to learn whether
  this beats the file list.

Also unverified: that the CLI hands over each edit's details as documented; how
long a plan approval can be held; the details of posting line comments on each PR
host; the licences of the layout and drawing libraries the design names; and
whether any parsing library can be used without native modules.

### 5.37 Files & editor — an explorer, editor panels beside sessions, and editing

*Added 2026-12-21 (owner planning sitting; epic **#2084**, plan 06 → E43).
Mockup: `mockups/files-editor.html`. Amends §3's editor non-goal and supersedes
§5.35's placement.*

**Why.** Dogfooding showed the Files tab too basic: one folder level, Markdown
only, everything else "open externally", no editing, and — §5.35's named
limitation — you cannot read a file while watching the session that is changing
it. The owner wants it to *"work more like VS Code"*, with language-aware colouring
*"kind of like Notepad++"*, and editing: *"It's more than just a viewer at this
point."*

**Layout: C, "editor beside sessions" (chosen over B, split card, and D, a
whole-window code mode).**

- **Activity bar** — a thin strip at the window's far left switching the left
  column between **Sessions** (the rail, unchanged), **Explorer**, **Search**
  and **Browser** (#2083). A view is a contribution (§5.23): id, icon, label,
  component.
- **Explorer follows the focused session.** One tree, re-rooted on focus;
  expanded state remembered per folder; a picker browses another session's folder
  without moving focus. The card's Files tab is removed.
- **Editors are Dockview panels in the session grid**, not a card tab: dockable
  beside, under or over any session card, pop-out-able like documents today. A tab
  wears its **owning session's accent** (§5.24 attribution), so two sessions' files
  in one group stay legible. Grows out of the §5.30 document viewer — one
  placement policy, not two.
- **As built, step 1 (#2085, 2026-12-21).**
  - The point is `activity-view`; the state is one pure module,
    `lib/activity-bar.ts`. The Browser icon is absent until #2083 registers it;
    Search was greyed until step 7b.
  - **The sessions list is a view that can live elsewhere (#1143).** Listed
    across the top, its icon shows and hides that strip and the other views still
    open on the left. `Ctrl+B` is that icon, not "toggle the column": with the
    Explorer up it brings the sessions back.
  - "Focused" means the last focused **session**: opening a file makes the
    document the active panel, and the tree must not empty under the click.
  - The tree is rooted where the session works now (§5.7's worktree rule,
    #1616), like the Changes tab.
  - A pick in the session row ends when focus moves to another session. What is
    open in each folder is remembered until the app quits, not across a restart.
  - `FileTree` lost its own path-and-Refresh bar, which was its host's business,
    and gained a refresh signal and the open folders in and out. Those are the
    only changes §5.35's split needed.
- **As built, step 2 (#2086, 2026-12-21).**
  - The panel is §5.30's viewer, grown: same ids, same placement policy, same
    popout. Which view shows a file is one contribution point, `editor-view`
    (`extensibility/editor-views.tsx`), asked in order: Markdown, the file card,
    then the code editor. A rich format (#2088 to #2090) registers there.
  - **Symbols come from a line reader, not Monaco.** The bundle leaves out
    Monaco's language services (#191), so it has no outline for any language.
    `lib/code-outline.ts` finds declarations by line and indentation in nine
    languages and headings in Markdown; the rest show the path only.
  - The language comes from `lib/editor-language.ts` (extension, then shebang,
    then plain text). An extension that several languages share stays plain
    text rather than coloured wrongly; #2096 adds the override. Grammars are
    lazy chunks, loaded for the file on screen.
  - The file's name, folders and session chip are in the breadcrumb row, and the
    encoding menu (issue 2022) is in the status bar, which names UTF-8 too.
  - The stripe takes the tab's top edge, so on an editor tab "this one is open"
    moves to the bottom edge. A closed session's stripe goes grey: its colour can
    be given to another session.
  - Split stacks its halves in a pane under 640px and does not scroll them
    together.
- **As built, step 7a (#2093, 2026-12-21): quick-open.**
  - Main lists, the renderer matches. `fs:listFiles` asks git (`ls-files`,
    tracked plus untracked, ignore rules applied) and walks the folder when
    there is no repository or git cannot answer. Nested repositories and
    submodules are asked for themselves.
  - **git's untracked list is checked before it is believed:** it follows a
    Windows junction out of the folder, and a repository's own config can point
    it at another one. Links are never listed.
  - Bounded at 50,000 names and 10 seconds; the finder says when it was cut. The
    index and the untracked files are two git runs side by side, so a slow disk
    costs the new files and not the tracked ones.
  - **No watcher here (that is #2092).** Opening the finder shows the last list
    at once and reads again behind it; the Explorer's Refresh reads it too.
  - `Ctrl+P` is the focused session's folder; the Explorer's box is the folder on
    show. A terminal keeps `Ctrl+P`: it is a line-editor key and the CLI binds
    it (`shared/terminal-accelerators.ts`, growth rule 2).
  - In a popout it searches that window's session, and the finder and the file
    open in the main window.
  - **One route opens a file at a line:** `openDocument(path, card, { line,
    column, side, focus })` in `lib/document-open.ts`. Search (#2094) uses it.
  - One panel per file still holds, so "to the side" on an open file moves it.
- **As built, step 7b (#2094, 2026-12-22): search across files.**
  - **ripgrep 15, from `@vscode/ripgrep`:** one npm package per platform, so
    nothing is downloaded at install or run time. The installer puts the program
    and the licences beside the asar (`resources/ripgrep`); 5.4 MB on disk on
    Windows, about 2 MB of installer. Without it the view says so and nothing
    else changes.
  - **The window chooses between sessions, never a path.** `fs:search` takes
    folders and keeps those whose real path IS an open session's folder ("inside
    one" is not enough). The text and the globs are joined to their options in one
    argument; no shell, no config file, no links followed. What was measured is in
    `spike/findings/2094-ripgrep-contract.md`.
  - **Includes are matched by us, excludes by ripgrep.** To ripgrep an include
    outranks the ignore rules: `*.log` would search the logs git ignores.
  - One search per window, and its process ends with a new question, a cancel, the
    view going away, a reload or a crash of the page, quitting, 5,000 lines or 30
    seconds. Every answer carries its search's name, so a late one is dropped.
  - **"No results" means it looked.** A file it could not read to the end, a folder
    that went away, a line over 1 MB and a pattern with a line break in it are each
    said. Files over 5 MB are not searched, which the manual says.
  - **Load is bounded in both processes.** Four threads and the 5 MB limit cap what
    ripgrep holds; main reads the first 64 KB of a line's list of matches, and
    stops reading every few milliseconds to let the rest of the app run.
  - Sorted in the window, not by ripgrep: `--sort` makes it use one thread.
  - A session's folder inside another's is searched as itself, so with every open
    session a file is listed once.
  - **It reads what is saved.** The status line says when open files have unsaved
    text; a hit in one opens at the nearest line that still holds the words.
  - **A rename or a delete in the Explorer (step 8) is followed** through
    `lib/file-changes.ts`: a renamed file's lines go under its new name, a deleted
    one's go. Anybody else's is not known, and the click ends in the viewer's "isn't
    there any more". The copies step 8 and a save make for a moment are not searched.
  - Query, results and the row live in `lib/file-search.ts`, not the component, so
    they outlast a switch to the Explorer. Nothing is kept across a restart.
  - A terminal keeps `Ctrl+Shift+F` (`shared/terminal-accelerators.ts`, growth
    rule 2); the activity bar and the palette reach it from there.
  - A match is bold working ink on the chip fill: yellow is "needs you" (§5.32).
- **As built, step 5 (#2091, 2026-12-21). On since step 6c.**
  - **One switch**, `src/shared/edit-files.ts`, which answers yes. Main asks it
    before it says a file can be edited and before every write; the window is told
    the answer.
  - `fs:write` is §5.35's three checks and a fourth: the declared folder must be
    inside an open **session's** folder. The read scope also holds picked files,
    the manual and files the CLI reported, and none of those was granted for
    writing.
  - **Editable means the bytes come back.** One test covers a file cut off by the
    size cap, stray bytes and odd double marks: decode it, encode it, compare.
    The encoders are the decoders inverted, so they cannot disagree. A character
    an encoding lacks is refused by name; nothing is replaced.
  - A save sends the hash of the copy it was made from, and main compares it with
    the disk just before replacing the file. It is refused if they differ. What
    to do about that is step 6's; `EditBuffer.loaded` holds that copy's time,
    size and hash, and `stale` says the disk has moved on.
  - The temp file starts as a **copy** of the original, so mode and attributes
    come along. A hard link is split, and permissions set by hand on that one
    file on Windows are not kept.
  - Unsaved text lives in `lib/edit-buffer.ts`, one per panel, outside the
    component: it survives popping out, docking and the Rendered view. Monaco
    gives a file one line ending, so a mixed file's are kept beside the model
    (`lib/line-breaks.ts`).
  - **Monaco is changed in one place**, `lib/monaco-popout.ts`: it looks for the
    focused text box only in the main window's page, so typing in a popped-out
    editor went wrong. Its test loads the real class and fails if an upgrade
    renames what is changed.
  - Quitting asks from main (`main/unsaved-files.ts`), which alone can hold a
    window open; installing an update asks the same, and a Windows shutdown is
    held while something is unsaved. **Nothing leaves before the saves have
    landed:** a running save counts as unsaved, and a save that is refused, fails
    or never answers keeps the app open. A tab asks from the window it is in.
- **As built, step 6a (#2106, 2026-12-21): the clash guard's watcher and bar.**
  The reload rules apply to every reader, editable or not.
  - **No second watcher.** The document viewer's (`main/fs/file-watch.ts`: the
    open file's folder, plus a stat every two seconds) already follows open files
    inside the read scope, and lets go when the panel closes.
  - **Half a file is not shown for the file.** A file that becomes empty is
    reported once it has stayed so for a second. Main marks a read of a followed
    file `unfinished` when the file moved around it, and then always sends one
    more `changed`; every reader puts such a read aside unless text was only added
    at the end. That stops once reads have been put aside for ten seconds, and a
    writer that pauses longer than the debounce between two halves is not caught.
  - **The name comes from the hook.** `PostToolUse` for Write, Edit, MultiEdit and
    NotebookEdit names a file; main looks at the file when the hook arrives, and
    that copy, by its time and size, is that session's. A shell command names no
    file, so the bar names nobody.
  - **The clash lives in `lib/edit-buffer.ts` and nowhere else.**
    `getState().clash.theirs` is the disk's copy, `loaded` the one the edit
    started from, `currentText()` the user's: the three texts part (b) compares.
  - **Keep mine** accepts one hash. The save sends it, and main compares it with
    the disk as before, so a later version is refused and asked about again.
    **Take theirs** is one edit, so Undo takes it back and nothing asks "are you
    sure". A quiet reload is an edit too when there is something to undo, or the
    session's next write would take the typing with it. A save refused as `changed` reads the disk and raises the bar, so the
    guard does not depend on the watcher having noticed.
  - **With the keyboard in an editor, Ctrl+S and Ctrl+F are that editor's**, and
    not dockview's active panel's (`lib/standalone-panels.ts`). `smart` focus makes a finished session's
    card active while the cursor stays in the editor, and Ctrl+S did nothing.
- **As built, step 6b (#2107, 2026-12-22): compare and merge.**
  - **The merge is not a third copy.** The right side of the diff is the buffer's
    own text model (`components/ClashCompare.tsx`), so typing, Undo, the dot,
    popping out and the questions on the way out are the ones that were there, and
    leaving half way loses nothing. Only the disk's side is a model of its own.
  - **Every difference needs an answer before a save**, from the button, Ctrl+S or
    "Save all" on quitting. Use theirs is an edit; Keep mine changes no text, so it
    is remembered (`lib/merge-hunks.ts`), and pressing nothing is never taken for
    it. The hunks are Monaco's own line diff run at the moment of the press or the
    save, whitespace included, not the worker's last answer.
  - **The save is for one hash**, as Keep mine is. Refused, or the disk moves on
    first: the compare shows the newest version and says so, and an answer holds
    only for a difference in the same place in the user's text with the same lines on
    both sides. Both texts changed since: every one is asked about again. A save that
    fails leaves the compare up, and its approval ends with it.
  - **Text undone all the way in a merge still counts as unsaved**, until the compare
    is left with no answer given. Otherwise the panel would follow the disk and drop
    the answers and Redo.
  - The text the edit started from is used for one thing: a note beside each
    difference saying who made it. It answers nothing.
  - **A newer version leads to what is open**: the next unanswered difference comes
    into view, unless the keyboard is in the text, which never moves by itself. It is
    put in view a second time once Monaco has made room for the lines, a moment later
    or a second on a slow machine, but not when the reader has scrolled since (#2134).
  - One column under 560 px, wider than the Changes tab's 400: this side is typed
    in. The layout buttons are away there: they would change nothing, and in a panel
    beside a session every row above the text counts. Line endings, encoding and BOM that differ are said in words.
  - **Undoing past a quiet reload is a clash.** The buffer numbers its reloads and
    knows which one each version of the text came after; text from before the last
    one raises the bar in its own words, and is not saved until answered. Undoing
    Take theirs is not one: that version was shown and answered.
- **As built, step 6c (#2108, 2026-12-22): read-only while a session writes, a note
  to the session, and editing switched on.**
  - **The lock comes from the stream, not from a `PreToolUse` hook.** The hook costs
    a process start on every edit (53 to 86 ms measured), fires before the permission
    question, and says nothing when a call is refused or interrupted, so a lock taken
    from it could stay. The stream carries the call (`tool_use`) and its end
    (`tool_result`, an error one on refusal and interrupt) for nothing.
    `StreamFileEdits` pairs them; `FileHolders` counts them per file, so two
    sessions, or two subagents of one, can hold a file and it is free when the last
    lets go.
  - **A question is not a write.** A call waiting for approval holds nothing: a call
    counts once nothing before it in its thread is running and 150 ms have passed
    without a permission question, or once the question is answered yes.
  - **The lock always ends**: with the call, the turn, the session, or by itself after
    30 seconds, which is logged. It guards typing and saving only: main's compare
    with the disk is what keeps the AI's write, lock or no lock.
  - Codex and ACP sessions get no lock (their streams give no start for a write).
    They get the note for the files their streams name, which for ACP is the edited
    ones and not those only read. There is no terminal transport left to cover.
  - **The note is the user's prompt, not ours (P7).** It goes behind what is typed in
    the session's prompt box and waits. Nothing is put in the CLI's files or its
    context. A session is offered when its own conversation has a tool call on that
    file (`main/fs/file-knowers.ts`), as far back as the Feed keeps it.
    What it has been told is kept for each session by itself.
  - **File names are hostile text here.** Control characters, line breaks and
    backticks never reach the note. Sent without asking (off by default), it goes
    only for a name with no white space and nothing hidden, once saves have stopped
    for three seconds, to a session that is idle or done and, asked again then, still
    knows the file. It does not count as somebody being at a dispatched session. An
    instruction spelled with dashes still passes as a name; the manual says so.
  - **A previewed page (step 4c) has no part in any of this.** What comes back from its
    box is pictures, a scroll position, a pointer shape, a link's address and the sites
    it was refused, and none of those saves, writes text or offers a note. Ctrl+S with
    the keyboard in the page is the app's and never reaches the page. A save by the user
    ends "Allow for this file" like any other change: it is new text or a new script, and
    the user allowed the old one.
  - **The save was attacked before it was switched on.** The copy a save prepares
    could be swapped for a link between being made and being written, and a file
    outside the folder was overwritten. It is now made and written through one
    handle that is checked to be a plain file with one name.
  - Known and accepted: a write by the AI in the last instant of a save (a median of
    0.4 ms with one session folder open, 7 ms with sixty) is lost, because no
    operating system offers "replace only if unchanged".
- **As built, step 9 (#2096, 2026-12-22): the language picker.**
  - The order is in one function, `detectLanguage`: the choice for this file, the
    remembered choice for its type, the built-in map, the shebang, plain text. A
    stored language this build does not have falls through to the next.
  - **A type is the last extension** (`x.d.ts` is `.ts`), which is what the
    built-in map goes by, **or the whole name** where there is none (`Makefile`,
    `.gitignore`). Stored in the `ui` blob as `fileLanguages`, `*.xyz` or
    `makefile` to a language, so a dotfile and an extension cannot be confused.
  - A choice for one file is kept by path until the app quits, like the encoding.
    It wins over its type's, so "use for all" leaves such a file alone.
  - **Picking leaves the list open**: the tick box is the second half of the
    question. The box is on exactly when that language is the remembered one, so
    clearing it is the undo.
    A pick is watched in the text behind it, so in a small window, a popped-out
    one above all, the list takes 60% of the height and never covers its button.
  - The list is a table of names; a grammar loads when it is picked. It offers
    all of Monaco's, with the four no extension leads to now in the bundle, and
    JSON, JSON Lines, TOML and Vue by name although they borrow a grammar.
  - It decides colours and the breadcrumb's symbols. Which view opens a file goes
    by the file, and the Changes tab and approvals keep the built-in map.
- **As built, step 8 (#2095, 2026-12-22): file operations.**
  - **One place decides where** (`main/fs/write-place.ts`): §5.35's three checks and
    step 5's fourth, for `fs:write` and for `fs:create`, `fs:rename` and
    `fs:trash`. The last entry of a path is never followed, so a link is renamed or
    deleted as itself. Its `forbidden()` keeps every one of them out of the app's own
    data folder, and away from every folder and link it is reached through. Folders
    are compared by name and by which folder they are on the disk: `\\localhost\C$`
    is another name for a whole drive (first half of #2130; reading still works).
  - **Checked and done with the folder held, on Windows.** A hidden file of ours, open
    and shared with nobody, keeps the folder and all above it where they are, so none
    can be swapped for a link in between. Not where the user may make no file: nothing can
    be held there, and a program that swaps the folder in that instant has the same
    done where its link leads. Linux and macOS have no such thing: there a
    folder swapped in that instant has an entry of the same name renamed or binned
    where the link leads.
  - **Nothing is replaced.** A new file is made under a name of its own and linked to
    the one asked for, which fails if that is taken; a file is renamed the same way,
    and its old name goes only once it is known to be that file's still. What cannot
    be linked (a folder, a link, a disk without hard links) takes the name with
    something empty first and goes over that. Left: a program that puts its own file
    in the place of that empty one, in the instant before the last step. A virus
    scanner may open each new name for a moment and let nobody rename or delete it:
    every step waits for that by itself, and a file that has its new name keeps it.
  - **Delete is `shell.trashItem` and nothing after it.** Electron asks Windows to
    recycle or stop. A folder with a file open in it can leave Windows without an
    answer for ever, so that is tested for first (renaming it to its own name, which
    fails exactly then), and a delete that has not answered in 15 s says so. A name
    that ends in a dot or a space is refused: the shell would bin its neighbour.
  - **A rename is an event, not a guess.** Main moves its watches and what it knows
    of who wrote the file; the window tells one list of followers
    (`lib/file-changes.ts`): the edit buffer, its panel and tab, the tree, the
    finder's list, recent files, a chosen language and encoding. Another program's
    rename still reads as a delete: nothing on disk says it was one.
  - **The tree is edited, not listed again**, except a folder whose listing was still
    on its way.
  - **Leaving the name box gives up**, and the keyboard stays where the user went:
    on a row again, what they type next would act on files. Only Enter takes a name. VS Code commits on a
    click elsewhere; here a rename moves a file a session may be working on.
  - **A dragged file is the attachment it would be from outside**, by the same
    functions; main hands over the bytes after the read check (`fs:readAttachment`).
    What travels on the drag is names. A path goes in quoted and on one line.
  - Deletes show in the bin on Windows' CI. Linux' has no desktop bin, so there the
    test gives Electron its own `trash-put`: it shows that the app asks, no more.
- Rejected: **B** keeps the exclusive-tab problem; **D** demotes the fleet to a
  list, which is against the product, and C reaches D's look by dragging panels.

**Formats.** Monaco for every text file with its built-in grammars (C#, Python,
PowerShell, … ~80); language from extension → shebang → plain text, overridable
from the status bar and remembered per extension (#2096). Rich views with a
Source toggle: PDF, images incl. SVG (#2088); CSV table, JSON / JSONL tree (#2089);
HTML **sandboxed static preview** — no Node, no preload, no network by default,
links open outside (#2090); Markdown (§5.30, gains Split). Binaries get a card.

- **As built, step 4a (#2088): images, PDF, card.** Three registrations at the
  `editor-view` point (`editor-svg`, `editor-image`, `editor-pdf`). Such a view
  may put its own items in the status bar and answer find itself.
  - **PDF is drawn by pdf.js, not by Chromium's viewer.** Chromium's needs
    `plugins: true` on the window that hosts it. That is the main window and
    every popout, and loosening those for files an AI or a cloned repo wrote is
    not a trade we make. A window of its own for each PDF could be loosened
    alone, but it could not dock beside a session.
  - pdf.js (`pdfjs-dist` 6, Apache-2.0) is a lazy chunk, loaded by the first PDF.
    It adds **4.6 MB** to the installed app: the library 0.9, its worker 1.3, and
    2.5 of fonts, character maps and picture decoders it asks for by name
    (`build/pdf-assets.ts`), all from our own origin.
  - **A PDF cannot run or fetch anything.** The bytes are read in main and handed
    over, so pdf.js has no address to load from. Its JavaScript sandbox is not
    shipped, the version has no script evaluation left in it (a unit test greps
    the bundle for it), XFA is off, and the annotation and link layers are not
    drawn. The CSP is unchanged: no `wasm-unsafe-eval`, so the slower JavaScript
    decoders are used. Consequence: links in a PDF are not clickable.
  - One page at a time, not a continuous scroll: one canvas alive however long
    the document is. Pages are painted in the main document, where pdf.js
    registers its fonts, then copied to the visible canvas; that is what makes a
    popout work, and it does not wait on the main window's animation frames,
    which stop when that window is minimised. Closing the panel ends the worker
    and removes the fonts.
  - **Images** go through §5.30's scoped `sb-doc-image:` address, always as an
    `<img>`, so an SVG's script is inert and it cannot load anything. "Fit" never
    enlarges.
  - **Bounds**, each giving the card with its reason: an image over 20 MB or 64
    megapixels, a PDF over 50 MB or slower than 30 s to open, a PDF that is
    damaged or wants a password. The type is the bytes' as well as the name's.
  - **A program is only ever revealed**, on the card and in the header, by issue
    1611's rule (`shared/runnable-file.ts`). A script shown as text keeps the
    header's **Open externally** as it was, which on Windows runs a `.bat`.

- **As built, step 4b (#2089): CSV and TSV as a table, JSON and JSONL as a tree.**
  Three registrations (`editor-table`, `editor-json`, `editor-jsonl`). No new
  dependency. They are drawn from the panel's text, so unsaved edits show.
  - **What is in the file, not what JavaScript makes of it.** Neither view calls
    `JSON.parse` or converts a cell. Each reads the text once into typed arrays
    of positions, and a row is the text between two of them. So
    `9007199254740993`, `1.0`, a repeated key and the order of the keys are as
    written; a formula is text and an address is not a link.
  - **Bounds.** The reader does not recurse, so depth costs nothing. Work runs in
    8 ms slices that yield to the window, and a newer text stops the older read.
    Only rows on screen are mounted, and in the table only columns on screen. The
    tree lists at most 1.5 million rows and the table 10,000 columns, and each
    says so when it stops.
  - **The separator of a `.csv`**: a `sep=` line if there is one; else the first
    of tab, semicolon, pipe and comma that gives the first ten rows the same
    number of cells, more than one; else whichever cuts the first row into most.
    `.tsv` and `.tab` are always tabs. The first row is always the header.
  - **Broken JSON goes to Source** with the error in a strip above the text. It
    never switches back by itself. A tree already on screen when the file is
    rewritten badly stays, marked as the tree from before: an agent's
    half-written file should not take the view away. A broken JSONL line is a
    marked row. An end that the 2 MB cut made is not an error, and nor is one in
    a file that was still being written when it was read (step 6a's `unfinished`).
  - **Comments and trailing commas are read and reported**, not refused, in
    `.json` as in `.jsonc`: `tsconfig.json` and its like are full of them. JSONL
    is strict. `.json5` stays text.
- **As built, step 4c (#2090): HTML, sandboxed.** One registration (`editor-html`:
  `.html`, `.htm`, and `.xhtml` read as XML), Preview first, with Source and Split.
  Measurements are in `spike/probes/2090/`, Electron 43.1.1.
  - **The page is not in the app's window.** Main draws it in a hidden offscreen
    window (`src/main/html-preview/`), and the panel shows a canvas picture of it and
    sends the mouse and keys back. An `<iframe sandbox>` was measured first: it needs
    `frame-src` in the app's own policy, and WebRTC got packets out of it past every
    rule. A `WebContentsView` would lie over the app's menus and approval cards. The
    main window's and the popouts' policy and `webPreferences` are unchanged.
  - **Scripts run** (the decision this step was to record): inline, `eval`, and files
    beside the page. A mock-up without its scripts is often blank, and nothing below
    relies on them being off. The page has an opaque origin (CSP `sandbox` without
    `allow-same-origin`), a process of its own, no bridge, no storage, no workers and
    no frames onto anything but its own text. Its only preload takes things away:
    WebRTC, speech, and writing to the clipboard.
  - **No network, in layers the page cannot undo.** Its policy names no remote
    address, and reports what it refused to us, which is how the notice knows. Under
    that, its session cancels every request that is not one of its own files. Under
    that, the session is offline behind a proxy that is not there, for what is not a
    request (preconnect). Name lookups got past all three, and a name can carry a
    secret out: `<link rel=dns-prefetch>` is stopped by Blink's
    `dnsPrefetchingEnabled=false` (for the whole app since issue 2126, because a
    window's own does not reach a sandboxed frame), and WebRTC, which looks up any
    TURN server it is given, by not being there. A `javascript:` document would have
    it back, so the policy refuses those by Trusted Types.
  - **Local files**: the page and the styles, scripts, pictures, fonts, sound and
    video in its session's folder, by spelled path and by real path. Not hidden files,
    except beside a page that is itself in a hidden folder; never `.git`, `.ssh` and
    their like; not JSON or text. A link on the way ends it before anything follows
    it: asking what is behind one to another computer already tells that computer.
  - **"Allow for this file" is main's to grant.** It ends when the preview goes, when
    the user blocks again, and when any file the page used changes. The page's session
    stays offline: main fetches for it (`web.ts`), GET only, without cookies or a
    referrer, from public addresses only. The connection goes to the address that was
    checked, or a name could answer differently the second time. What such a page could send
    is said beside the button before it is pressed.
  - **A page can do anything, so nothing waits for one.** Each load is a new window;
    the old picture stays until the new one is ready. One that stops answering, holds
    1.5 GB, dies, or floods main (requests, titles, console lines) is closed, and the
    panel says which, with a Reload. The 10 s a page has to appear count from when its
    scripts can run: before that it is not stuck, only slow. One that goes elsewhere or
    says `stop()` while it loads has not failed, though Electron reports it so.
    Pictures wait for the last one to be drawn. Closing a panel never asks the page.
  - **Three Electron traps**, each found by a test or by the break-out review and kept
    as a probe. The debugger's `setDeviceMetricsOverride` takes the whole app down if
    the page's process has just died, so the page's size is corrected with plain window
    sizes (`exact-size.ts`). So does a colour box or a dropdown opening at that moment, so a user
    stylesheet draws dropdowns in the page and there is no colour or date box. And
    `setInterceptFileChooserDialog` silently does nothing without `Page.enable`.
  - **Left out**: paste, input methods, find, sound, WebGL, and a text version for
    screen readers (the panel says that Source has the text).

**Tree icons — "your mix".** Chevron to expand; a **folder icon that follows the
theme** — outlined on dark themes, filled yellow on light — carried as a theme
token so a custom theme can override it; files get a **coloured text symbol** per
type (`C#`, `py`, `{}`, `PDF`…) with no box, deepened on light themes for
contrast. The symbol set is a swappable map (#2087).

- **As built, step 3 (#2087, 2026-12-21).**
  - The folder style is **two colour tokens**, `--tree-folder-fill` and
    `--tree-folder-edge`, over one drawing. A transparent fill is the outlined
    folder; the dark presets set that, and the light one sets yellow. A theme map
    overrides either.
  - The symbols are `lib/file-symbols.ts` (extension or whole name → symbol and
    ink token), drawn by `FileSymbol`, which takes a file name and does not know
    where it is: the tree, editor tabs and quick-open's results. Each ink is a token per theme.
  - A symbol is text, so it is held to **4.5:1** on the panel, the selected
    row, quick-open's lit row, the hover grey and the workspace, in all four
    themes. Most of the mockup's colours missed that on Nordic and were lightened
    (same hue); on Daylight about half went a little darker. The folder's
    edge is held to 3:1, and on Daylight is darker than the mockup's for it.
  - The two yellows are §5.20's one exception to "yellow means a session needs
    you".

**VS Code behaviours in:** quick-open Ctrl+P (#2093), search across files via
ripgrep (#2094), tabs with a dirty dot, breadcrumbs, status bar (position,
indentation, encoding, EOL, language), minimap, find/replace, go-to-line, file
operations (#2095), and what Monaco gives free (multi-cursor, folding). **Out:**
language servers, debugging, extensions, a terminal tab (sessions are terminals).

**Writing files — the new surface.** Editing (#2091) and file operations (#2095)
add the app's first **write** channels (`fs:write`, `fs:create`, `fs:rename`,
`fs:trash`). Each is a **strict narrowing of the read scope** with §5.35's three
checks in main, on resolved real paths; writes are temp-file + rename; delete is
the OS Recycle Bin, never a hard delete. Encoding, BOM and line endings are
preserved unless the user changes them.

**Clash guard (#2092) — the load-bearing rule.** The user and the AI share one
file on disk, so **neither side's write may be lost silently**: a clean editor
reloads on disk change; a dirty one shows a bar naming the session that wrote and
offers compare-and-merge, keep mine, or take theirs; while a session's Edit/Write
on that path is in flight (hook stream, §5.2) the editor is read-only; save
compares disk hash/mtime first. After a save, the session can be told what the
user changed — through the composer/bus, never by writing CLI state (P7). Editing
must not reach a release without this.

**Order.** Explorer (#2085) → editor panel read-only (#2086) → icons (#2087) →
formats (#2088–#2090) → editing with the clash guard (#2091 + #2092) → quick-open
and search (#2093, #2094) → file ops (#2095) → language picker (#2096). Viewer
before editor, so placement and lifecycle settle before anything can write.

### 5.38 PM sessions: the board and the PM session's row

Epic 2142, issue 2144 (2026-12-22). The words are in `GLOSSARY.md`; that
switchboard owns the job record is `docs/adr/0001`; the look is
`mockups/pm-sessions.html`, which the owner picked. This section is only what
those three do not say.

**The board is drawn from the record and never moves an item.** The PM session
does that. The user changes the number at once and whether the job runs
(Pause, Resume, Stop: §5.39), opens the form that changes the job itself
(issue 2194, below), and talks to a worker session by opening it. What a
worker session asks can be answered on the board (below).

- *(Its words changed 2026-12-28, issue 2341: see "As built" in §5.40 part D. "Needs you" is now only an
  open approval or question; the PM's mark says "waiting for you" or "stuck".)*
  **Needs you is a flag, not a stage**, so the columns are the job's stages and
  nothing else. (The mockup has a sixth column for it.) An item that needs the
  user is first in its own column, and first in the list, in the needs-input
  colours. It counts as needing the user when the PM session said so OR when a
  session on it is itself waiting for an answer: the row of that session is
  already lit, and a board that looked calm beside it would be wrong.
- **Every item is counted once**: how it ended, else that it needs the user,
  else its stage. So the summary always adds up to "of N".
- **"Now" is read, never asked for.** It is the newest tool call in the worker
  session's own stream, or the state that session is in. No AI writes it.
- **"You're in this one"** is kept by main: the user, not the PM session, was
  the last to message that worker session. It ends when the PM session writes
  to it or the worker session reports. Another session's message does not end
  it, and `/clear` or `/compact` does not begin it. `read_job` says the same to
  the PM session, because that is the only place it can learn it.
- **The week** is the number the CLI last reported for the plan's own weekly
  window; one model's weekly limit is not it. When it gave none, the board says
  so in words. Nothing is estimated.

**Rounds (issue 2146).** Round N is the Nth time an item arrives at the stage it
is at; the first is not shown. It is counted from the stage history and nothing
else, so the number is always one the trail can be counted to, whoever moved the
item. The alternative, one counter for the item that goes up on every step back,
was not taken: a first code review would then say "round 3". The rule is written
beside `stageTrail` in `src/shared/pm.ts`.

- **The trail** hangs off the stage chip, for the pointer, the keyboard and a
  click. In the columns a card has a chip only when it says what the column does
  not: needs you, waiting for you, stuck, failed, cancelled, or that the item has gone back.
- **Who moves the item**, so that a round is never written that did not happen.
  With a separate reviewer the worker session stops short of the checking stage,
  the reviewer reports only that checking has begun, and the PM session moves
  the item on when nothing was found. Without one the worker session reports
  every stage. Neither sets the last one: an item there counts as done, and only
  the PM session knows that the work has landed. The line for skill authors
  leaves that stage out too. **Part of this is enforced (issue 2172):** a session at
  work on the item can move it, until it reports, and never to the last stage. More
  work from the PM session opens its report again, so a worker session that is sent
  back after a review moves the item back itself. One that was replaced by another
  of its own purpose cannot, also when it is opened again. The rest is asked of an AI.
- **That line uses the full tool name**, `mcp__switchboard__set_item_stage`. A
  session may have a tool by name only until it first uses it, and the full name
  is the only one it sees.

**What asks the user, and what does not (issue 2172, decided by the owner,
2026-12-23).** In Ask mode these job tools run without a question:
`set_item_stage`, `add_items`, `update_item`, `read_job` and `command_result`. They
keep the job record, and a question for every stage made Ask mode unusable
for a job. `start_session`, `end_item`, `send_to_session` and `close_session` keep
asking, as does every other tool; `merge_item` (issue 2413) too, for it stands in for a `git merge` that asked.

- **Main is the only guard now**, so it goes by the caller's own token: a session
  that is not a PM session, or has no job, is refused; a PM session reaches its own
  job only; a worker session names no item, and moves the one it was started for;
  `command_result` counts only from the session that was asked, while it is asked.
- **Every Claude session starts with the whole list**, because the CLI reads it at
  its start and a session can become a PM session later.
- **One of the five can set something going, so that one waits for the user.**
  `update_item` that clears "needs you" on a Done item whose finish command is
  stuck lets the closing go on, and the worktree with it. Main refuses that until
  the user has written to the PM session, or answered a question of it, since the
  item got stuck. The whole call is refused, so no other field is half applied.
  The mark is on the item (`ItemAfter.userWrote`) and survives a relaunch. A
  message the app sends by itself, from another session or at a reset, does not
  count. That the user's words are about this item is not checked.

**Which project a new PM session is for (issue 2193, 2026-12-24).** The form used to
start on the active session's project, else on the first project, and a saved draft
brought its old one along. So a click on a project did nothing, and the wrong project
was filled in already, which reads as right.

- **+ PM on a project's header is that project**, and the form does not ask. This is
  the unambiguous way, so it is one press and not only a menu item.
- **The top + PM** goes by what the user went to last: a click in the Sessions list, or a
  switch to another session by any other way (its tab, a key, a notification, the board),
  or going on in the one in front. The later one counts. Focus the app puts back into a
  session by itself is not the user being there (`lib/session-use.ts`), or a click on a
  project's header would undo itself. A session in no project means its own folder. Only
  when nothing is meant does a single project count; of several none is picked. A click on
  a group leaves it to the session in front, and a press on a button in the list (✕, ⋯,
  + PM) points at nothing. The rule is `lib/pm-project.ts`.
- **Ctrl+Shift+N goes by the same rule (issue 2237, 2026-12-25)**, and so does "New
  worktree…" in the command palette: one function, not a copy. When the rule names no
  project, the new-worktree dialog asks for one, as the PM form does. A worktree is made
  in a project, so for a session in no project it asks too, unless there is only one.
- **A draft keeps the words and the choices, never the project.** A job that was started
  and never began is not a draft: it keeps its project and stays under the card it was
  given to. The top + PM offers it, and so does its own project's, but no other's.
- **A job may be "wait for me".** That is the text the form comes with, so that a PM
  session can be opened before there is a job to give it. It is an ordinary job with no
  items. The playbook, the first message, `read_job` and the message after a relaunch
  all say it the same way: a job that names any work is started, also when the waiting
  sentence is still in it, and only one that names none waits. The first message says it
  too because a playbook the user has edited does not get new words. Once there are items
  the sentence is out of date, and a first message given again says so.

**What a worker session asks is answered in the PM session too (issue 2195,
2026-12-24).** A strip above the PM session's message box, and in the item's row on
the board, shows each open request of the job's sessions, workers and reviewers, with
the same controls the session's own card has. It is one request in two places, not a
copy: the answer goes to main under the request's own id, and main alone says whether
it is still open.

- **It is the user's and nobody else's.** The strip tells the PM session's AI nothing of
  the request or of the answer, and no bus tool can answer one. (That a session has
  waited for two minutes, and for which tool, it was already told.) A PM session that
  could say yes to its own worker sessions would make their approvals worth nothing.
- **Whose requests** comes from the job record, as everything else on the board does.
  A session that is not in the running job is not shown. While the PM session is not
  running there is no strip.
- **A queue: one request at a time, oldest first** (Dan, 2026-12-24). Requests of two
  sessions are never mixed in one panel. The strip names the asker and what it wants, and
  those who wait behind it, each a button that brings it forward; the rest keep their
  order. One that arrives goes to the end and moves nothing, which is why the line with
  the names is there with nobody waiting too.
- **It must not be answered by mistake**, since requests come and go under the user's
  hands. It never takes the focus. A request takes no answer until it has been on
  screen for 400 ms. A control takes no press for 400 ms after it moved, whatever moved
  it: where it is at the press is compared with where it was a moment before
  (`lib/moved-under.ts`), because most moves come from outside the strip. What is typed
  in a text field is never held back. After an answer from the keyboard the focus is on
  the strip's frame, where Enter does nothing; `Shift+Tab` from the message box lands
  there too, not on the button that says no. While the user is in one on the board, the
  rows keep their order. The PM session's own bar holds back for the same moment when it
  comes up beneath a strip.
- **A standing approval is given after main took the answer, or with it**, not before it as
  on the session's own card: a late "Allow all", for a request that was denied elsewhere,
  must grant nothing. "Approve all in this file" is one step in main
  (`sessions:allowHeldFile`), because main grants a file only while a request for it is
  held, and the answer ends that.
- **Allow is never beside something that cannot be read.** The strip has no conversation
  above it to read the whole call in. So where the preview leaves something out, the bar
  names it (`lib/preview-cut.ts`: every field that is not known to be shown, or to change
  nothing). The session's own card names it as well, but in its heading: that card always
  offers its buttons, so nothing may take room from the command there. Where the pane is
  too low for a few lines of the request, the strip offers the session and no buttons.
  Long lines wrap in the strip, and it says that the text goes on until its end is seen,
  because a command can have blank lines before the part that matters.
- **It speaks only to someone who pressed something.** A request that ends elsewhere just
  goes. A press that came too late, for that request or in the moment after it went, is
  answered with words for a few seconds, in the line that is always there: they never take
  room, or the buttons, from the next request.
- **In the columns there is one strip above them**, because a column can be 150 px wide.

**After a relaunch (issue 2148).** The app finds out and puts back; the PM
session decides. With no AI in the loop the app only opens sessions that were
there, in their own conversations, and tells the ones whose turn was cut off to
go on. It never starts a new session, never moves a stage and never touches a
worktree, so nothing it does alone can lose work.

- **What was under way is written down as it happens**: a turn that began
  (`ItemSession.working`, `Job.turn`) and a start on its way
  (`JobItem.starting`). A crash therefore leaves what a quit leaves.
- **Turns.** A cut-off turn is gone on with, because it was asked for. The PM
  session gets one message, and only when its own turn was cut off or there is
  something it has not been told. A quiet session is opened and sent nothing
  (issue 1864). A job with nothing under way, a paused one and a finished one
  open nothing.
- **Go on rather than replace.** The session's own conversation holds more than
  any new session can be told. A new one is for a session that died, or that
  cannot be opened.
- **Sessions on their way hold their place and their item**, from before there
  is a window, so the number at once holds while they come back.
- **Once per launch.** Nothing is tried in a loop. A turn the plan's usage limit
  refused is sent once more, after the reset the CLI named; with no reset named,
  not at all.
- **The project's commands are not run again** (issue 2145). An item whose finish
  command was cut off needs the user; the PM session is not started for that, and
  hears it when it is told something anyway. A wrap-up command or a final report
  that was cut off leaves the report owed (`reportNote` says what was cut off),
  and it is asked for when the user opens the PM session, not at launch.
- The rules are one pure function with a table of cases:
  `src/main/pm/resume-plan.ts`.

**The Board tab is the one tab that is not on every card.** §5.8's rule is that
a tab which is not READY is greyed, never hidden. This is another case: a board
means nothing on a session that is not a PM session, so it is not there
(`applies` on a panel; `enabled` still greys). A PM session without a job has
the tab, and it says that there is no job yet.

**In the Sessions list** a PM session is first in its place, after anything the
user pinned, with the sessions it started under it whichever worktree they work
in. A worktree whose only sessions are drawn there has no box of its own; its ⋯
menu moves to that session's row. This is `railOrder`'s, so `Ctrl+1..9` counts
the same order the list shows. Folding hides the worker sessions; the summary
and the bar stay, and the row carries what a closed group's header carries for
the rows it hides: the approval ring, held messages, the after-jump outline, and
a count of sessions that need the user when no open item says it already.
With the sessions across the top there is the order, and no summary.

**The Sessions list is a tree** (issue 2183). `lib/session-tree.ts` answers, for
every open session, which open one it is drawn under, and `railOrder` lays the
list out from that answer:

- a review in a PM session's job is under the worker session it reviews: the newest
  session started to *work* on the same item before it. This is read from the job
  record (`item`, `purpose`), never from a folder or a title;
- any other session is under the one that started it, to any depth. When that one
  is closed, it is under whatever that one was under;
- a PM session is under nobody. A circle or a lost starter is the top level of its
  place, so no session is ever left out.

Under a PM session everything is a row. Elsewhere a session in another worktree
keeps its box, and the box is drawn under its starter's box (issue 1869), now to
any depth. Rows and boxes take the same step to the right, 12 px a level
(`--tree-step`), for three levels. It was 8 px at first; Dan asked for 12, to see
it at a glance. Where a name would be left with less than about 50 px something
gives: in a list narrower than about 215 px, a project with boxes two or more
levels deep goes back to 8 px, and a third level of rows has its state below the
name already at the usual width. **It is drawing only:** who may message, read or close whom, and what
"Close finished worker sessions" closes, go by who started whom. Today only a
review can be on a second level, because `start_session` refuses a session that was
itself started (issue 1800; since issue 2258 every session that is not a PM); the
list does not depend on that rule. Dispatched
sessions (§5.15's `↳`) keep their own rules for when the indent goes away.

**Where a dragged row lands** (issue 2188). `lib/rail-order.ts`'s `planDrop` answers
both the order a drop writes and the line that shows it. The line is read off that
order: it is on the side of a row at the dragged row's own level, never simply on the
row under the pointer, because the pins and the tree may settle the row elsewhere.
After a row with others under it means after all of those, and the line is drawn at
the end of their block. A place that takes no drop has no line.

**Three looks of the list** (issue 2198; the owner picked two of three mockups, and
kept both as options). `lib/list-look.ts` holds the choice: `boxed`, the default,
`tree` and `column`. A React context that only the Sessions list provides hands it to
the rows, so the strip's lists of the same rows stay boxed.

- **One set of components.** `SessionRow` works out a row's state once and each look
  places the pieces. Boxed keeps its inline styles; the other two have none and are
  drawn by `theme/list-look.css` alone, whose every rule hangs off
  `[data-plain-list]`. It is loaded right after `tokens.css`, because it undoes some
  of that file's rules with the same weight. A test holds both.
- **What replaces a box.** Nesting is steps and lines. Needing you is a solid mark
  with a shape for each reason, a bold name and the ask in words. Being open is one
  neutral band. Working is the ring on the AI's icon and nothing else: the six
  "working" looks and the nine group styles are not used there.
- **No state by colour alone.** In Status column "working" is not written, so it is in
  the row's hover popup and in its name for a screen reader; every other state keeps
  its word on the row. What a started session reported is on its row in every look.
- **A stage is not a state.** Under a PM session the word on a row is the stage of its
  item. In a look where a busy session says nothing, a bare "Working" reads as the
  session's own state, so Status column writes "stage: working".
- **One popup on hover.** The last prompt (issue 631) and what a tooltip said about a
  running session come up together in one box in these two looks. A session that is
  not running has no such box and keeps its tooltip.
- **Nothing that can be clicked lies under a button.** The buttons are drawn over the
  row, so they end where a clickable word begins (CSS anchor positioning), a pull
  request's link keeps clear of them, and a button takes no click while it cannot be
  seen. After "waiting for you" is clicked away they stay hidden until the pointer
  leaves, so a second click cannot land on the one that closes the session.
- **What the row gives up.** The dash that holds a line for a task label (§5.11) is
  not there, so a row grows once, when its first label arrives. A row's buttons lie
  over the end of its name on hover or focus, and take their own room where
  there is no hover.
- **A folded worktree keeps its branch on line 1**, with whose it is on line 2. In
  Boxed it is the other way round (issue 1893).

**Cost.** The row's summary, each worker session's stage and the board each read
one slice of the record, so a job that moves redraws those and not the list. A
stream is listened to only while a "Now" cell for that session is on screen, and
redraws that cell only when its words change.

#### Project rules and the start command (issue 2145, part A)

- **The rules are a Markdown file in the repository**, `.switchboard/pm-rules.md`:
  a few `- Name: value` lines and two headed texts. A person has to be able to
  read it, edit it and merge it. It is read from the project's main folder each
  time it is used. A line that cannot be used is dropped and named; a file with
  merge markers in it, or that is a link, is not used at all, and the app will not
  write to it.
- **A start command is the whole first message.** The CLI gives everything after a
  command to the command. What the session must also know, how to report above
  all, goes in through `--append-system-prompt-file`, at every launch of that
  session, and the words are kept on its card. A CLI that is given a file which is
  not there stops, so when the file cannot be written the flag is left out.
- **The command is looked for before it is sent.** The CLI has no error for a name
  it does not know: the text goes to the model as a question. When the session
  cannot say, the command is sent, and the PM session is told it was not checked.
- **A repository now decides what a session runs**, so: one line, beginning with
  "/", none of Claude's own settings commands, and an item id (written by an AI)
  that is one plain word. The permission mode comes from the job and never from
  the file.
- **The job keeps its command until the user changes it.** A pull in the middle of a
  job must not change what its remaining items run. The user can, with "Edit the
  job…", where the form says that the rules have another command by now.

#### Editing a job that runs (issue 2194)

`src/main/pm/job-edit.ts` says what a change may be, `job-edit-news.ts` tells the
PM session, and `PmJobEdit` is the job form over the record of a job that runs.

- **The window sends what the user changed, never the whole form.** A box nobody
  touched goes on following Settings, and a number changed on the board, or in a
  second form, is not put back. `null` hands a choice back to Settings.
- **It counts from the next worker session.** What a worker session runs is fixed
  when main admits its start, so one that is just starting keeps the old command. A
  retry is a new start and gets the new one. What is done when an item ends is read
  then, so that part counts at once for the items under way too.
- **One message, whenever the PM session can hear it.** The job keeps the settings
  its PM session still goes by (`editedFrom`), on disk, until a message has gone in.
  The message is the difference between those and the job as it is by then: three
  changes while it was away are one message, a change that was taken back is none,
  and a relaunch loses nothing and repeats nothing. A message that picks the job up
  (after a relaunch, or Resume) carries it instead of a second one.
- **A text that states settings is worded when it goes in,** not when it is queued
  (`NoticeText`). A PM session on a question can wait for hours. Meanwhile the user
  may lower the number on the board, or change Settings to "open the PR and wait".
  Told the state from before, it would merge what it should not, and nothing would
  put that right. What counts as told is what was in the text that went in.
- **An unsaved change is not lost without a word.** The host keeps it, not the form:
  opened in another window, the form comes there with it; another form waits in
  front of it; and when its window closes it goes on in the main one.
- **A command that cannot be read is shown** (`unread`: what is stored, as text), and
  "none" is a button beside it. An empty box would look like none, and would not be.
- **Only the user can do it.** The start command is something that gets run. No tool
  of a session reaches `job-edit.ts`; the only way in is `pm:editJob`, from the form.
  The words that refuse a command are those of Start, from one function.
- **The stages and the text are not editable.** Every item has a history in those
  stages, and what the job IS gets settled in the PM session's chat.
- **The permission mode stays capped** by the PM session's own when a worker session
  starts, whatever the form sent.

#### The finish and wrap-up commands (issue 2145, part B)

`src/main/pm/project-commands.ts` runs them, at the two moments of §5.39's hooks.

- **Which turn was the command's.** It is sent under an id of our own and is the
  whole message. The CLI lists the ids a turn took in its `result`
  (`user_message_uuids`, on an error too), and says when a message was cancelled
  before it had a turn (`command_lifecycle`). "The next result" would be wrong: a
  session can have a turn of its own in between. The engine event is
  `prompt-over`.
- **`success` is not success.** It says the turn ended by itself, also when the AI
  wrote "I could not merge this". The next step deletes a worktree, so the session
  is asked, in a second message, and answers with the tool `command_result`: done,
  or needs the user and why. No answer is "not sure", and not sure is Stuck (until issue 2341 it said
  Needs you).
  The last word counts: "done" is void when a second answer cannot be read, or when
  that turn is stopped. The tool is refused at any other time, and is no report. What this rests on is
  the AI's word. Reading its last message ourselves would be a guess on top of
  that; a check the project writes (an exit code, a file) would be proof, and
  nobody has asked for that yet.
- **Where a finish command runs:** the newest session that was started to work on
  the item, with a start command or without. It has the folder and knows what was
  done. Not a reviewer's: that one was told to change nothing. A new session would
  know neither.
- **The tool does not ask for permission** (issue 2172, above): an answer that nobody
  allowed would read as "not sure", and the item would need the user for nothing.
- **The name is checked first,** because the CLI hands an unknown command to the AI as
  an ordinary message. When the check cannot be made, nothing is sent.
- **It never goes into a session the user is using.** Main knows who wrote last;
  only the window knows what is typed and not sent, so it is asked (`look` on the
  close request). No answer counts as "yes". Both are checked again before the
  question.
- **A question while it runs** shows as Needs you and holds up the clock, as long as
  a request is really held: a status of "needs input" can also mean that auto mode
  refused a step, and nothing would end that wait. The
  item goes on by itself once it is answered. Every other way out is the hook's
  "not ok", which stays until the PM session clears it, and nothing is run twice.
- **A wrap-up command is not asked about.** The PM session ran it and writes the
  report next. It is told to say so if not everything was done. What the report has to
  mention is kept with the job (`reportNote`) until it is asked for. A command still
  waiting to be sent when the job is opened again is dropped.
- The limit is 30 minutes for each step: getting quiet, the command, the answer
  (`COMMAND_LIMIT_MS`).

### 5.39 PM sessions: endings, closing, and a job that is held up

Epic 2142, issue 2147 (2026-12-23). This step closes sessions and deletes
worktrees, so its first rule is that **nobody's work is lost**. Whatever cannot
be shown to be safe stays, and is listed.

**What the core holds the PM session to, whatever its playbook says.**

- One retry, then Failed. `end_item` refuses Failed until two worker sessions
  have had their go at the item. That is a report, whatever it said (a reviewer
  can send "done" back until the rounds run out), or a process that ended by
  itself without one. Not counted: one the user closed or restarted, one that
  ended with the app, and a report made because of Stop.
- A paused job starts nothing, and sends no more work to a worker session that
  has reported. Main refuses both. It is asked again just before anything is
  built or opened; a worktree that is already being built still gets its session,
  because a card without its task would be worse.
- A session without a process is not over for that reason: a relaunch ends every
  process. One that never reported stays, unless it was seen to end by itself
  (closing its window, a restart and another AI are the app ending it), and so
  does one that was asking the user something. A question is over when a person
  has answered it (here, on the phone, or by stopping the turn), or the session
  has gone past it (a message or a report since). Never because the status moved:
  a quit, a lost window and a deadline refuse it with nobody answering. Windows
  signing out ends the processes before the app; an exit just after Windows has
  asked is no try either.
- **The user closing a worker session settles its item** (issue 2223). When it had
  not reported, and is the last one to work on an open item, the item ends as
  Cancelled with "you closed its session" beside it, in main, not by the PM
  session. So `start_session` refuses the item, also with a playbook the user has
  edited. It is no failed try. The worktree stays, also when the setting removes
  it: the user closed a session and asked for nothing to be deleted. Closing a
  reviewer, or a session that has reported, leaves the item alone, and so does
  closing one whose replacement is on its way or at work, which the PM session is not
  told about either. A close the PM session asked for is
  not the user's, and neither is one that comes within ten minutes of such a request
  the window did not answer in time: when it is not known, nothing is cancelled.
  "Close finished worker sessions" leaves out a session whose close would cancel an
  item, because tidying up is not deciding that. When the close finishes the job and
  the PM session is away, the message that asks for the final report says why.
- **Whoever started a session is told how it ended** (issue 2223): the user closed
  it, the user restarted it or switched its AI, it ended by itself, or it is not
  known (a pop-out window was closed, or the app was quit). The catch-up after
  being away makes the same difference. What the user closed is kept with the
  news on the starter's card. A restart is not told as an end: when the session is
  back and then ends, or sits idle, that is news again. How a session that is still
  there ended is known
  only until the app is quit, and after that the message says it is not known.
- A report clears "the user wrote to it last", because it is the answer. Not
  when the user wrote while a turn was running and the report came in that same
  turn: it may have been made without reading that.
- A prompt typed on the phone (Remote Control) makes a session the user's, like
  one typed here. The app never sends it, so it is known by its echo: a prompt
  whose id is none of ours (`isOwnPrompt`).
- Closing goes through the same window path as `close_session`, never forced,
  and the record is read again before each close, so an answer that is seconds
  old cannot close a session that has become the user's since.

**Decided here.**

- Cancelled goes by the Fails setting. A dropped item is as likely to hold half
  a change as a failed one, and a third setting would not earn its place.
- An item's reviewer session goes with its worker session. The worktree goes
  with the last session in it, and only when nothing on the item had to stay.
- A worktree stays when it is dirty, when it is locked in git (refused before a
  link in it is touched, issue 2166), when it is on no branch and has commits
  that are nowhere else, when a file of it is open in the app and not saved, when
  another item still needs it, and when it is the PM session's own folder.
- **Only a worktree switchboard built for this job is removed.** The session that
  it was built for carries that mark in the record (`built`), and a worktree made
  in that place later is another one. A PM session can
  also start work in a worktree that was there already; that one may be the
  user's own, with files in it that git does not mention. It stays, and is
  listed. Git-ignored files in one that switchboard built do not count (as with
  every worktree removal in the app); the manual says so.
- **A start command that makes its own worktree** (issue 2145). Its worker
  sessions all begin in the project's main folder, so that folder is no item's:
  the record gives those sessions no folder. Hence nothing is removed there, one
  item's finish command or changes hold up no other item, and a retry begins
  there too, with the PM session saying where the first one's work is. The
  worktrees themselves are never removed by an ending, whatever the setting:
  switchboard did not make them, and cannot tell for certain where they are. The
  board, the form and the manual say so. A project that wants them gone has its
  finish command for it.
- **Who made the worktree counts, not the command the job has now** (issue 2194).
  The command can be changed while items are under way, so each worker session
  says it itself: `built`, or `ownTree` for one whose command made its own. An
  item that began in a worktree switchboard built loses that one by the setting,
  also when its retry ran under a command that makes its own. Such a retry may be
  at work in the first one's worktree, and nobody can see that. So the worktree is
  asked for only once that session is closed, and stays when the user keeps it
  open. The other way round, the board goes on naming the items whose worktree a
  command may have made, and the PM session is told to send a retry there. The
  exception is an item that failed first in a folder that is known: its retry is
  taken in that one only, so the PM session is told that folder.
- A session that was sent nothing, because its start command does not exist, has
  not had a go: it uses up no retry. While the job is held up it is given no work
  either.
- A retry makes no round. The round is counted when the item comes back to a
  stage, and starting a session moves it only off the waiting stage (issue 2146).
- Text, pastes or attachments not sent block a close. That now holds for
  `close_session` too, and so does "the user wrote to it last".
- What a worker session reports because of Stop is no try at its item, also when
  the job was resumed before it reported. The mark is on the session (`wrapUp`)
  from the moment it was really asked. A session that could not be asked yet, and
  the job goes on, is not asked any more. Resume tells the PM session which ones
  are still stopping, so that it sends them on.
- Pause tells no AI anything: a refused start says it. Resume prompts the PM
  session, and opens it when it is closed. The board is only there while that session
  runs, so Resume is in its menu as well, by the same call (issue 2172). A closed
  one is opened FIRST and the job goes on once it is there: when it cannot be
  opened, the job stays paused and the user is told why. A second press shares the
  first one's answer. A card that is on screen with its session ended takes the
  new session over (`onCardWoken`).
- A PM session the user closed is not opened by news. It hears it when somebody
  opens it, or on Resume. (The weekly reset and the retry after a usage limit
  still open one.)
- The week pause ends at the reset, on Resume (which passes it until that
  reset), or when the setting is raised or turned off. A reading that is missing
  neither pauses nor resumes.

**Two hooks, for a project's own commands** (`src/main/pm/job-hooks.ts`; what runs
in them is in §5.38). `finishItem` runs after an item is Done and before anything
is closed; if it fails, needs an answer, or the app closes while it runs, the
item needs the user and nothing is closed until that is cleared. When the next
job begins, an item that is still stuck is left as it is. `wrapUpJob`
runs once when the last item has ended, before the final report is asked for.

### 5.40 The simpler session model: Operator, PM, work

**Built in 0.9.0 (2026-12-27), but for the Operator (part B and what rests on it).** It was decided on the map "Wayfinder: a
simpler session model (Operator, PM, work)" (issue 2208), one question at a
time, thirteen in all. Each part below names the ticket that holds the full
answer, with what was rejected and why. Where it contradicts
§5.38 and §5.39, this section describes the app and those are history.

**Changed on 2026-12-27, after a day with 0.9.0: a project can have any number of PMs**
(issues 2350 and 2352). The owner took back "one standing PM per project" and what
followed from it: one PM holds one conversation, and work that has nothing to do with each
other did not belong in one. Two projects for one repository, the way around it, would have
split the project's settings, workspace and list. Parts A, C, D and F say below what changed;
sentences there that still say "the project's PM" mean each PM of the project. The boards, the
branches and the look of the list follow in issues 2353 to 2355, the saved file of old
versions in issue 2356.

**Why.** The agents now work mostly unattended. What costs the user time is the
steps: making a PM session, filling in a job form, minding groups and worktree
boxes. The nouns were less of a problem than the steps, but concepts may be
removed, not only hidden. The user is one person on two machines, so a removal
is cheap.

**The shape.** One **Operator** sits above every project. Each project has its
standing **PMs**: one when it is added, and as many or few as the user wants after that
(2026-12-27; it was exactly one). Under each PM is the work: **jobs**, their **items**, and the
**worker sessions** on them. Beside all of that are **plain sessions**, which
the user starts by hand and nobody manages. The words are in `GLOSSARY.md`.

**The constitution holds.** The Operator and the PM are sessions of the real
CLI with a role (Claude Code, and for a PM any AI that can be one, issue 2345), not an agent engine of ours (P7). Nothing here needs an API key.
Nothing depends on the Operator, so a broken or unused Operator blocks no work
(fail-open). Approvals and questions are always answered at the real CLI's own
prompt, by a person.

#### A. Who talks to whom, and who starts what

Tickets: "Does the CTO sit above the PMs, or do PMs talk as peers?" (2212) and
"Can a hand-made session still start other sessions?" (2220).

- **One level per step.** The Operator talks to PMs. A PM starts and steers its
  worker sessions. PMs never message each other, those of one project neither
  (2026-12-27); a PM that needs something from another PM says so to the Operator or to the user.
- **Only a PM starts worker sessions.** A plain session cannot start another
  session. Neither can a worker session, and neither can the Operator. Reviews
  are started by the PM.
- **The user still starts sessions himself:** a plain session, and a Dispatch
  from a session's menu.
- **The setting "Let sessions start other sessions" goes**, and so does the word
  "orchestrator". A session that tries to start another is told that only a
  PM does that, and which PMs its project has.
- **Claude's own helpers stay.** Any session can use Claude's in-process helpers
  (Claude calls them subagents); Switchboard only shows them. The app calls them
  **helpers**. "Worker" only ever appears as part of "worker session". A
  session's row carries the count ("3 helpers: 2 working · 1 done") and folds
  open to one slim line per helper.
- **A session started for another sits one step in, under it.** A session the
  user dispatched from a plain session sits under that plain session. A PM's
  reviewer sits under its item's line. A session dispatched from a worker
  session sits under that item's line too.
- **Sessions seeing and messaging each other stay**, and so do the notes they
  leave each other (called **shared notes** in the manual, so that "board" only
  means a PM's board). The Operator and the PMs are built on them, and plain
  sessions lose nothing.

**When the user closes a worker session himself**, the matter is settled:

- its item ends as **Cancelled**, with "you closed its session" beside it;
- the PM is told that the user closed it, and does not start that work again
  unless he asks;
- the branch and the worktree stay, as for any cancelled item;
- restarting a session, or switching its AI, is not closing;
- the Operator hears of it only through that PM's report on a job the Operator
  handed over.

This is the new model's answer to the ticket "Tell an orchestrator when you
closed its worker session yourself, so it doesn't restart work you stopped"
(2223), whose fix for today's app stands on its own.

**As built (step 13, issue 2258).** Only a card with the PM role starts sessions, and
the first thing `start_session` asks is that. What this left open was settled so:

- **The refusal is one text**, `main/sessions/start-refusal.ts`: who may, that this
  session is not one, the name of the project's PM, and what to do instead. In no
  project it names nobody and says how there could be a PM.
- **Role, not place.** A second PM in a project and one outside every project, as
  0.8.167 could have, still start worker sessions until the migration (step 15).
  *(2026-12-27, issue 2352: a second one is nothing special any more.)*
- **A session that started some before** keeps the link to them. A link alone decides
  who hears a report, whose messages go straight in and who may close: none of that
  asks about the role. The migration drops the link (section J).
- **The setting is not read.** `startedSessionsOn` and the older `maxStartedSessions`
  are carried through a save as they were, because 0.8.167 opens the same file.
- **The report tool is `report_to_pm`.** `report_to_orchestrator` stays a second name for
  the same tool: a worker session from before the update was told that name, and so may
  a worker brief the user made their own. A brief is corrected in what is sent, never in
  its file. The window shows the new name for both. `blackboard_*` keep their names; what
  they say to a session is "shared notes".

**As built (several PMs, issue 2352, 2026-12-27).** Two PMs work in one repository and do not
know of each other's boards, so Switchboard looks for them:

- **One piece of work is at work with one PM.** `start_session` refuses an item whose ticket,
  branch or worktree an item of another PM of the project has at work, and names that PM and
  its item (`main/pm/item-clash.ts`). At work is an item that has or had a session, or is being
  given one, and has not ended.
- **What makes two tickets the same** is their address when both items have one, and else their
  id. An id alone can be a coincidence, so that refusal also says how to add the item under another.
- **A branch is known however the session began**: the one switchboard built the worktree for, or the
  one that was in the worktree it was started in. For a session from before this, only its folder is.
- **The project's main folder is nobody's.** Two PMs may both have an item there, as two items of
  one PM could.
- **Nobody is asked by Switchboard.** The PM is told to leave the item, to mark it as needing the
  user, and to tell them.
- **The refusal to a session that is no PM names every PM** of its project, or says that it has none.

#### B. The Operator

Ticket: "Does the CTO sit above the PMs, or do PMs talk as peers?" (2212).

- **It is thin.** It passes jobs on and reports back. Each PM does its own
  planning. Every source the research read reports that context is lost at each
  level up, so the top agent does as little as possible.
- **It reads everything:** every board, every worker session's output and
  changes, and the user's plain sessions.
- **It writes only to PMs.** It never types to a worker session or to a plain
  session.
- **It can do two things to a PM:** type a message to it, exactly as the user
  would, and press that project's **Pause**, **Stop** and **Resume** (so "pause
  everything, I'm near my limit" works).
- **These stay the user's:** adding or removing a project, settings and project
  rules, merging, closing sessions, and answering approvals and questions.
- **It acts only when asked:** when the user types to it, or when a PM reports
  back on a job the Operator handed it. It never starts work because it noticed
  something.
- **No extra okay.** It hands jobs to PMs without asking again, and its reply
  must say which PM got what, in the words it sent. That repeat-back and the
  boards are how the user catches a misread.
- **The answer goes back to whoever asked.** A PM reports to the Operator only
  on jobs the Operator handed it. Work the user typed to a PM himself reports to
  the user alone.
- **No queue, no board, no code.** A busy PM gets the job anyway and fits it in.
  A plan that spans projects lives in the Operator's conversation and its notes.
  It never edits a repository.
- **It lives in a folder of its own that Switchboard makes.** The folder holds
  its notes: the cross-project plans it is in the middle of, what the user has
  told it, and the product list (part H).
- **Its instructions are the Operator brief**, a built-in text the user can
  edit, beside the playbook and the worker brief in Settings.
- **It starts on first use**, so it costs none of the user's plan until then.

**Fail-open.**

- If the user never opens the Operator, everything works: PMs take jobs straight
  from him.
- A closed PM is opened when the Operator sends it a job. If it cannot be opened
  (its folder is gone, say), the Operator is told and tells the user.
- A closed Operator is opened when a PM reports back to it, so a two-project job
  does not stall. Work inside one project never waits on this.

**The example it was tested with.** The user tells the Operator "ClaudeMon
should show the new usage number that Switchboard writes". The Operator types a
job to the Switchboard PM and tells the user it did. When that PM reports back,
the Operator types the second job to the ClaudeMon PM. The two PMs never talk
to each other.

#### C. The PM, the project and its board

Tickets: "Which PM machinery stays on screen?" (2213) and "What are the new
things called?" (2214).

Almost all of the PM machinery stays. It moves from the job to the project, and
the steps around it go.

**Any number of standing PMs in a project** *(2026-12-27; until then: "One standing PM per
project", "No other session can become one")*.

- A project gets a PM when the user adds the project. The user can add more, make a session
  a PM, make a PM a plain session, and have none at all.
- A PM wakes when the user types to it or the Operator sends it something. It
  starts on first use.
- **A job is a message, not a form.** A message that brings new work starts a
  job. A message that only steers ("do 14 first") is just a message.
- A one-off instruction ("wait for me on this one") is said in words, and the
  board shows it on that job.
- **We build no memory system for the PM.** It remembers through its
  conversation and Claude's own memory, and the board is the record of the work.
  When the conversation gets too long the user clears it like any session, and
  the PM reads the board back and carries on.

**One board per PM, and it never ends** *(2026-12-27; it was one per project)*.

- Every job of that PM adds its items to its board, and no other PM's do. Each item carries a small label saying
  which job it came from. List and Columns stay as they are.
- **Jobs** is the strip at the top. It lists the jobs still running: each in the
  words it was given, with who asked (the user or the Operator) and how many
  items are left. Clicking one shows only its items.
- **Finished jobs** replaces Past jobs. An ended item stays on the board until
  its whole job has finished and been reported. Then it moves to Finished jobs
  under the board, grouped by job, newest first. The job files on disk stay as
  they are.
- **The board is always there.** Clicking a PM shows its board whether or
  not the PM is running.
- **A PM reports per job**, when all of that job's items have ended. This is
  what lets the Operator hear back.

**What goes.**

- The job form, including **Choices for this job only**.
- ~~**+ PM**, **Make this a PM session…** and **Turn off the PM role**.~~ Back since
  2026-12-27 in another form: **+ PM…** is in the project's menu, asks a name and a folder and no
  job, and starts nothing; the other two are **Make this a PM** and **Make this a plain session**.
- "One job at a time", and starting a second PM session to run two jobs side by
  side.

**Where the form's choices live now.**

- **Settings** holds the user's defaults, as today.
- **The project** holds what it does differently. This is new: today a choice is
  either app-wide or per job. Example: a work repository that must never merge
  without him.
- **One menu item per project, Project settings…**, with two parts:
  - **Worktrees**: how worktrees are made. It is what the window holds today,
    and is still saved in the app.
  - **Project rules**: how its PM works. That is its stage template, its merge
    and checking choices, its commands and its extra instructions. It is still
    saved in the file in the repository. The file works as soon as it is saved
    and is shared only if it is committed, so at work it can stay uncommitted.

**Stage templates stay, with their editor.**

- The user can make his own templates, as today.
- There is one **default template**, which can be customised. Every new project
  starts on it, with no question asked when the project is added.
- A project can pick a different one in its Project settings.
- Changing a project's template counts for new items. Items already on the board
  finish on the stages they started with.
- Why the editor stays: at work the user's items go through about seven stages
  (ingest the ticket, plan, implement, QA, PR, wait for external code review,
  finalize), and nearly every work project uses the same list.

**What stays as it is.**

- The playbook and the worker brief, in Settings.
- Project rules and the start, finish and wrap-up commands. The wrap-up command
  now runs when one job's items have all ended, just before the PM reports on
  that job.
- **Pause**, **Stop** and **Resume**, now per PM. The menu of a project with several PMs has
  **Pause all**, **Stop all** and **Resume all**.
- "How many at once", per PM, 5 unless changed *(2026-12-27; both were per project, which was the
  same thing with one PM)*. There is no overall limit
  across PMs or projects. The pause at 90% of the weekly plan stays as the brake on
  everything.

**As built (step 9, issue 2254).** A project has one PM, a job is a message, and
several jobs run beside each other. The board's own look (Jobs strip, Finished jobs)
is step 10. What this left open was settled so:

- **Which session it is.** The project's record names its PM's card (`pm`). A project
  without one takes, in this order: a PM session it has from before with a job open,
  the one whose last job is newest, the one made last; else a new card
  **PM: (project)**. The other old PM sessions keep their role and their records
  until the migration (step 15). `main/pm/project-pm.ts` has the rule.
- **Not started** is a card without a process. Showing it, a restart and a restored
  layout start nothing. What the user types into its card does, and is the
  first thing in the conversation. A message from another session waits, as it does for
  any card that is not running, so the Operator (step 16) has to start a PM it sends a
  job to.
- **The PM decides what is new work**, by the playbook, and calls `start_job` with
  the user's own words and, when there is one, the one-off instruction. That costs
  no extra turn. Switchboard, never the PM, notes who asked. A real conversation
  told new work from steering in every turn that was tried
  (`spike/findings/2254-standing-pm.md`).
- **One record per card, now with several jobs**: `job` is the first open one, `also`
  the others, each with a number. An older build opens the file and reads the
  first open job only: what it saves next has lost the others, the project's own number
  at once and a job's one-off instruction. Item ids are unique over the open jobs.
- **How many at once, Pause, Stop and Resume are the project's**: they count and
  hold every job of its PM.
- **A job leaves the open board** when all its items have ended and the PM has reported
  on it. A new job does not wait for that.
- **Editing a job in a form is gone with the form.** The user says what should
  change, and the PM changes the job's words or its one-off instruction, or lets it
  follow the settings as they are now (`update_job`).
- **A rules file that is locked or in conflict** stops new jobs, and the PM says so.
  The form let the user type the commands by hand there.
- **The PM keeps the playbook from its first start**, through restarts and clears. A
  changed playbook reaches a PM that has started when the user tells it to read its
  playbook again (`read_job`). After a clear it reads its board back.
- **Closing the PM's session** ends the process and keeps the card, the conversation
  and the jobs. (Since issue 2380 closing asks: close for now, which is this, or remove.) A project taken off the list takes its PM along only while nobody
  has written to it.

**As built (step 10, issue 2255).** The board above, on step 9's record: no new saved
field. What this left open was settled so:

- **A job leaves for Finished jobs when the turn that writes its report ends**, also when
  it is the only one. Until then its ended items stay. One that a 0.8.167 record still has
  as its last job, reported, moves when the app opens, and no job is dropped and no job file
  written for that. The last 200 finished jobs are kept (`PAST_JOBS_MAX`; it was 20). `read_job` on an empty board names
  the job that finished last, so a PM that was cleared can still answer about it.
- **One list, sorted as one**: what needs the user, what is open, what has ended, of
  whichever job. The label is **Job 3**, with the job's words on hover. A job from before
  jobs had numbers has no label.
- **Columns with different stage lists**: a stage of one name is one column, whatever its
  capitals. One that only a later job has stands after the stage it follows in that job's
  own list, and the stages where a done item stands are last.
- **Clicking a job is a filter, not a setting**: it is not saved, and it ends when its job
  leaves the board. A line says what is shown, has **Show all items**, and counts the
  hidden items that need the user. With one job there is nothing to click.
- **What a job goes by** (template, start command, merge) is said while one job is shown,
  because it can differ from job to job.
- **Without a running PM** its card has two tabs, Session and Board: not started,
  suspended, and could not start. One whose session ended has all its tabs, and what the card
  says about that no longer covers the board. Its menu has **Show the board**, which
  starts no PM, as a hand-over does not (step 14). The board's own button is **Open this PM again**
  (**Start the PM** until issue 2380), because **Resume** beside it lets paused work go on.
- **The Jobs strip** takes at most about a third of the board and then scrolls by itself, so
  that items stay in view under many jobs.
- **The PM's row in the Sessions list** speaks for the jobs on the board, and with none for
  the one that finished last.

**As built (several PMs, issue 2352, 2026-12-27).** What this left open was settled so:

- **The project's record lists its PMs** (`pms`, in the order they were added), and a session that is
  one is marked (`pm: true`) and has its board (`PmRecord`). `shared/project-pms.ts` has what they
  mean, `main/pm/project-pm.ts` the rules. No list at all is a record from before, and an EMPTY list
  is the user's doing: Switchboard makes a PM for a project once, when it is added, and never again.
- **An older record is read, not rewritten.** One that names one PM (`pm`) is a list of one, and every
  session in the project that has the mark is added to it. The one it names counts wherever its folder is by now. The one-time update of old files is issue 2356's.
- **Added** in the main folder or in one of the project's worktrees. Making a worktree for it on the
  way is left out: **＋** does that. Which AI a new PM runs on: "As built (issue 2345)" below.
- **Made a PM**: the session keeps its conversation, which began without the playbook. So Switchboard puts
  it beside the next message, as context the user does not see in their own words. The session has to be in the
  project and on Claude, the only AI the PM's tools reach.
- **Made a plain session**: it keeps its conversation and is told, the same way, that it is no PM any
  more. Its record stays with a mark (`plain`), so its finished jobs are back when it is made a PM again. A
  PM with a job open is refused, because its worker sessions would report to nobody, and so is one while the
  project's finish or wrap-up command runs in its name. A report it still owes is asked for when it is a PM again.
- **Removed** can be any PM without an open job, since issue 2380 (below). Until then only one nobody
  ever wrote to could be.
- **The empty project** shows the first PM of the list, and with none it stays empty.

**As built (issue 2380, with issue 2316, 2026-12-29): removing a PM, and a closed PM stays closed.**
The owner closed a PM, its row stayed, and later they pressed **Resume** on its card for the paused work
of another PM. So:

- **Closing a PM asks what is meant**: Close for now, or Remove this PM. Remove is also in its menu and on
  its closed card. One box (`ClosePmDialog`) says what goes and what stays, and shows an unsent message
  before it is lost. The box asks main nothing to decide: main refuses by itself if things changed.
- **A PM with an open job is not removed**, for the reason it is not made a plain session: its worker
  sessions would report to nobody. A paused job is an open one. Worker sessions that are open while
  no job is stay open, and so do their worktrees.
- **Its finished jobs go with the board.** `jobCopies` writes them once more first; the copy in the
  folder `jobs` and the conversation are where they are found.
- **The card goes first, then the record** (`ProjectPms.remove`). A crash between the two leaves a name in
  the project's list with no card, which `kept()` drops at the next start. So there is a PM, or nothing.
- **The conversation is not deleted.** Opened from the history it is a plain session.
- **"Open this PM again", never "Resume"**, wherever a PM that is not running can be started. Resume is only for
  paused work. A card that is closed and paused says that opening it does not let the work go on.
- **`keptClosed` is now set in all the ways a user closes a PM** (issue 2316): while it is still starting, by
  closing the window of a popped-out one, and after a hand-over that only showed it. A start that is under
  way when the PM is closed is ended when it lands. The windows close too when the app is asked to exit,
  also when that exit is cancelled or waits for a file to be saved, and then nobody closed the PM. Only
  main knows which it was (`PopoutCloses`), so the window asks main, and without an answer sets no mark.
- **A PM the user closed stays closed over a restart too** (issue 2432, 2026-12-30). Until then the pick-up after
  a relaunch opened it when a worker session of its had not reported, and what was held for its worker sessions went
  in. Main now reads `keptClosed` from the saved file before it takes anything up (`shared/kept-closed.ts`), and one
  rule in `JobResume` covers every way in: the restart, the second try after a usage limit, the end of a weekly pause.
  **Its worker sessions are treated as with the app open all along**: one whose turn was cut off is opened and ends
  that turn, quiet ones open beside it and are sent nothing, and with none at work nothing starts. What they report
  and what the restart did is kept, and goes in once, as one message, when the user opens the PM. A weekly pause ends
  then too. The mark is the user's only: one that went with a quit, a crash or an update, in a window of its own too, has none, and
  comes back as before.
- **What waits for it is counted on its row**, in the number the list has for messages from other sessions
  (`JobResume.waitsFor`): its reports, or 1 for anything else it is to be told, also when its work is paused. No
  mark of its own, but words of its own (`owedToPm`): there is nothing to read or send, the PM gets it by itself.
  They are on the row as well as on the number, which the ✕ covers in the Boxed look, and on the closed PM's page.
  The list is told when that number has changed, and only then (`waitsMoved`).
- **A finished job can have a stuck item, and then no report**: the report is held back until the item is
  settled. That does not stop a removal. The question names the item and says that the report was never written.
- **A closed PM is "closed" in its row too** (`shownStatus`), where any other card with no session is "suspended".

**As built (step 2 of issue 2350, issue 2353).** A board, Pause, Stop and Resume for each PM.
A PM's record was already keyed by its card, so nothing saved is converted. What this left
open was settled so:

- **Resume all leaves alone what the user had paused by itself**, and says which PM that is.
  A pause that came from **Pause all** or **Stop all** is marked so (`JobPause.all`, a new
  field beside the others). One without the mark is the user's own for that PM, as is every
  pause saved before this, and it keeps that when **Stop all** follows it: only that PM's own
  Resume ends it. The name of the PM that stays is said in a message box and to a screen reader.
  When there is no other pause, **Resume all** is dimmed and says why.
- **The weekly limit of an AI holds every PM that uses it** (issue 2345) and each goes on by itself at the reset. **Resume all**
  ends that pause too. **Pause all** over it makes it the user's, so the reset starts nothing.
- **All** is every PM of the project that has a job open. Main does it in
  one call (`pm:controlProject`), which asks every PM before it waits for any. One that can't
  go on, because its folder is gone for example, is named, stays paused, and holds up none of
  the others.
- **One place counts.** `pmStands` says how one PM stands, and `projectStands` adds those up
  and puts the user's own sessions in the project that need them on top. The project's row,
  and whatever says it of one PM, read those (`usePmStands`, `useProjectStands`), so they
  can't disagree. The row says **paused** when nothing in the project goes on, and otherwise
  how many PMs are paused.
- **The project's heading and the foot of the list agree on sessions, and differ on one thing.** An
  item its PM marks as needing the user, with no session that does, is on the heading and on that PM's board, and
  not at the foot (as step 11 has it, part D). The foot is one number with the total and the boxes
  of the list across the top, the badge on the app's icon and the rows that are lit. All of
  those count sessions, so the item would have to be in every one of them.
- **Which PM it is** is said wherever it could be another: with several in the project the
  menu says **Show the board of** and the PM's name, what comes of its buttons begins with the
  name, and the PM is told to say in the report on a job whose it is.

#### D. The Sessions list

Ticket: "What does the Sessions list look like with CTO, project PM and work?"
(2210). The prototype is on the throwaway branch `prototype/session-list`.

From top to bottom:

1. **Needs you**: one block for every project. Each line shows the project's
   colour, the project, and what is waiting. See part E.
2. **The Operator**: one row. Clicking it opens the Operator's conversation.
3. **Projects**: one heading per project *(changed 2026-12-27, issue 2350: the row was the
   project's one PM; nothing said so, issue 2331)*. A click folds it. It carries a
   short summary of all its PMs ("1 needs you · 3 working", "calm", "idle"), **+ PM** and its menu.
   *(2026-12-28, issue 2341: "1 needs you · 1 stuck · 2 waiting for you · 3 working".)*
   - **Each PM has a row under it**: a PM badge, its name, its branch, how it stands in words, and
     the AI's icon with its ring. Clicking it opens the PM's conversation and its board.
   - Under each PM, one step in, is its work still running, one
     line each (item number, title, stage). Each line opens its worker session.
   - Finished work is not in the list. It lives on the board.
   - After the PMs stand **the user's own sessions in that project**.
4. **Plain sessions**, at the bottom: only the ones in no project. *(2026-12-29, issue 2374, asked
   for by Dan: a click on the heading folds them to it. Folded it says what calls the user as a
   folded project does, by the same counting; a click on those words goes to the session and opens
   the section. A new session leaves it folded, as it leaves a project. It is part of "Collapse
   everything". With no projects there is no heading, and then a saved fold hides nothing.)*

**What leaves the list:** session groups and project groups, worktree boxes, the
PRIMARY and FOUND tags, worktree ordering and dragging, and the ahead/behind
numbers and PR label. An item shows its branch and PR state on its board row,
and its worktree only in that item's details.

**What stays:** the user can still move a project row up and down, and since issue 2354 the PMs
and their own sessions inside a project. Nothing draws a product in the list (part H).

**The look.** Build on the look that is on main at the time, not on the
prototype's boxes and colours. Version 0.8.166 (2026-12-25) shipped a plainer
look, including three looks for the Sessions list (Boxed, Tree lines, Status
column).

**As built (step 11, issue 2256, 2026-12-26):** the blocks stand in the order above; the
Operator's row comes with step 16.

- **What a project's summary counts.** "Working" is counted with the function the board and
  the Jobs strip count with: every stage but Queued, so it says what the board says also while
  a session sleeps. "Needs you" is every session of the project that needs the user, for
  whatever reason (a wait, a crash, a loop, a returned review), one by one as the total at the
  foot of the list counts them, plus the items the PM says it of with no such session. An item
  with such a session is not "working" as well; the board, which shows the session itself,
  still has it at its stage. The words are the same folded and open, in every look: a folded
  project never hides that something under it needs the user. *(Changed by issue 2341, below: each
  reason is counted by its own word, and the foot of the list counts the PM's items too.)*
- **An item is a line whether or not it has a session.** With a worker session the line is that
  session's row, under the item's title and stage. With none yet, or with a closed one, a click
  shows the board and starts nothing.
- **A session whose item has ended leaves the list with it**, unless it is pinned, anything in it
  still runs (a background job too), or it needs the user for whatever reason. `stayingOf` is
  the one answer to that. The list, its totals, the list across the top, the badge on the
  app's icon, the number keys and the status bar all count the sessions that have a row
  (`RailOrderResult.listed`), and Needs you never has a line for one that has none. A turn
  that is over and was not looked at keeps no session there: that is how every item ends.
- **A click never starts a PM the user closed**: its card says so and has **Open this PM again**, also
  after a relaunch. Closing it saves that with the card (`keptClosed`), and nothing else does. One that
  was running when the app quit was closed by nobody, wherever its card was (hidden, collapsed,
  behind a tab, in another workspace), and comes back in its turn or at the click. One that
  ended or crashed by itself is shown closed as well, until the app is started again.
- **One place for each session.** The PM's work is under its project; everything else is with
  the plain sessions, under the session it was started for. A PM of 0.8.167 that is not its
  project's, and one outside every project, is a plain session with its work under it, until
  step 15.
- **Until step 12** the worktrees were behind one line at the end of a project, and groups and
  project groups were still there.

**As built (issue 2341, with issue 2298, 2026-12-28): "needs you" is only for approvals and questions.**
The owner's table, which is `userMoveOf` and `SessionCall` in `src/shared/pm-board.ts` and `callOf` in
the renderer's `lib/queue.ts`:

| Reason | Said as |
|---|---|
| A session holds an approval, or asks a question | needs you |
| The PM marked the item (`needs_you`): steps, a merge, a sign-in, parked at the user's request | waiting for you, with the PM's reason |
| The finish command did not get through; the item's folder is gone; Claude has no such start command | stuck, with the reason |
| The session crashed, or goes round in circles | its own word: crashed, keeps failing |
| A review it sent out came back | waiting for you |
| It finished its turn | waiting for you, as before |

- **Only the words and the counts changed.** What beeps, flashes, pops up, is queued and comes forward
  is what it was. "N need you" counts approvals and questions only.
- **The number on the app's icon counts every session that calls the user** (`badgeOf`): an approval or a
  question, a crash, a loop, a returned review, as before this issue. A loop and a returned review make no
  sound and no flash, so for a user who is away that number is their only sign. Its words, which a screen
  reader hears, name each kind: "1 needs you, 1 crashed". A PM's mark and "stuck" were never in it and are not.
  The cells at the ends of the strip count the same sessions with the same words (`edgesByCall`). *(The
  owner left this choice to the PM, 2026-12-29.)*
- **An open approval or question is counted until it is answered**, also when its entry in Events was
  dismissed (`callingCards`, `asking`). Before, the board, the Jobs strip and the project's heading said
  "needs you" and the foot, the strip and the icon did not. This changes the rule of issue 621 for these
  two; dismissing a crash, a loop or a returned review still takes it out of the counts. One place does
  not follow: a project's box on the strip reads the state, so it goes on saying a dismissed crash.
- **A project's box on the strip says what its PMs left for the user** (`itemCalls`): "1 stuck · 1 waiting".
  Its "waiting" goes on counting finished turns too; a finished turn of the PM that marked an item, or of a
  session on it, is that item and is counted once.
- **What calls the user and is not "needs you" is counted beside it, by its own word**, at the foot of
  the list, on the first line of the strip, on a project's heading and on a folded PM. All of it is
  `projectStands`; the foot is the same sum over every project. So a PM's mark on an item without a
  session, which only the heading had, is now in every place.
- **An open approval or question goes before the PM's mark on the same item**: it is the one the
  user can answer now.
- **Parked is not a state of its own.** "On hold until you say so" is the PM's mark like any other, and
  says "waiting for you" with the PM's words. A second word would need a second rule for who may
  take it away.
- **Read, not migrated.** The record and the `needs_you` argument are as they were. Which of the two
  words a mark gets is worked out from what is saved (`markOf` in `src/shared/pm.ts`), so jobs of 0.9.0 and
  0.9.1, and an edited playbook, come out right.
- **A count says what it counts** (`calledOf`): on hover, the items and sessions with the reasons; a
  click opens the board of that PM with the first one in view, or the session when no item stands for
  it. It starts nothing. A count stands inside the row's button and cannot be one itself, so for
  the keyboard there is a button beside the row that is drawn only while it has the focus.
- **Not in the Needs you block.** That block answers requests, and there is nothing to answer here.

**As built (step 12, issue 2257, 2026-12-27):** the list has projects, their work and plain
sessions, and nothing else. What this left open was settled so:

- **An item's place is on the board.** Its row says the branch and the pull request's state;
  **Details** opens its worktree. The branch is said only when what stands in that worktree is
  the item's: its session is open there, or it left one nobody else has gone on in. The pull
  request is looked up by the address the PM wrote down, else by that branch, in the answer the
  app already has from `gh` (`projects:worktreePrs`, which now passes on the merged and closed
  ones of the same list too: a finished item has no worktree to find its branch by). "No PR" is
  said only when GitHub said there is none. Nothing more is asked of git or GitHub.
- **The worktrees of a project are in a window**, from **Manage worktrees…** in its ⋯ menu, because one in which
  no item is worked on has no other place. It and an item's details draw the same row with
  the same ⋯ menu: new session, editor, hide, update, pull request, merge, remove. "PRIMARY" and
  "FOUND" are words there, no tags: "The main folder", "Made outside Switchboard".
- **A worktree being made, or one that failed, is still a line under its project**, and the notes of a
  new one are behind one button on the project's row. Those need the user, and are not a worktree's place.
- **The plain sessions have one order.** The first start seeds it from what was on screen: the
  projects in their order, each one's worktrees as the user had put them, then the groups, the
  automatic ones and the rest. While git still owes an answer it is shown and not saved. After that
  it is a list of its own (`plainOrder`). The projects stand in the order the file has them in, also those that were
  in a project group.
- **Nothing about groups is deleted or changed** (until step 15: part J): the groups, the project groups, a session's
  `groupId`, the old order, the folds, the two group styles, the order and the hiding of worktrees.
  They are read, kept and written back as they were, for step 15 and for going back a version. New
  sessions get no `groupId`. Hiding still works on its old field.

**As built (several PMs, issue 2352, 2026-12-27).** This was the plain form; the next one, issue
2354, is how it looks.

- **With one PM nothing changed.** With several, each has a row under the project with its own work
  under that, its own summary and its own fold, drawn as a session with sessions under it was.
- **With none** the row says so and has **+ PM…**.
- **Folded, the project speaks for all**: its summary counts the jobs of every PM once.

**As built (step 3 of issue 2350, issue 2354, 2026-12-27).** This replaces what the steps above
say about a project's row and about where the user's own sessions stand.

- **The heading is nobody's session.** A click folds the project, on its name or beside it; **Show
  project** in its menu brings up its workspace as it was left. It counts with `useProjectStands`,
  as before. Folded, it also says what the rows out of sight would have: a mark for one that needs
  the user, the clock of an approval, a PM that has replied, messages that wait. A new worktree is
  in its menu and on Ctrl+Shift+N; **+ PM** has the place the ＋ had.
- **A PM's row is one line, in the same order in all three looks**: badge, name, branch, state in
  words, icon. The branch gives its place up first, then the name is cut; the hover and a screen
  reader have both in full. Up to 240 px, where a name and a state do not fit beside each other,
  the state stands under the name, as on a worker session's row. In Boxed the ✕ comes up in the
  place of the icon, at every width: its room is the name's. The row shows counts only while the PM's work is folded away, because
  else that work is right under it. The bar of its jobs is on the board, not in the list.
- **The branch is what git last listed for the folder the PM works in**: `branchOfPm` answers it
  (issue 2355, below).
- **A session is under the project whose workspace it is in** (`getWorkspaces`): the same answer
  decides which cards are on screen with it, so the list and the workspace can't disagree. One that
  was started for another stands where that one does.
- **A row moves within its place** (`RailOrderResult.places`): a project's PMs, the user's own
  sessions in one project, the plain sessions. The PMs' order is the order of the project's `pms`.
  The user's own sessions of every place are still in the one saved order (`plainOrder`): a move in one place lets
  its rows change the positions they had between them, and leaves every other row where it was. So
  an order from before this step is kept, and version 0.9.0 can read the file.
- **Ctrl+1 to 9 count in the order drawn**, folded or not: each PM with its work, then the user's
  own sessions, then the plain ones.
- **The tree's line stays where it is beside a row that runs** (issue 2330). The line on to the next
  row is the row's `::after`, which some working looks move and stretch for a layer of their own.
  Its place and size are set back now, as its colour was. A test reads the line pixel by pixel past
  working and asking rows, in every working look.
- **The keyboard stays in the list**: after the project's menu, after a session or a PM is closed
  from its row, and after a PM is added (`lib/list-keyboard`).

**As built (issue 2377, 2026-12-29): a finished worker session sleeps.** One that has reported holds
an AI process and its helpers for as long as its item is open. After 15 quiet minutes
(`SLEEP_AFTER_MS`, a constant) its process ends; card and conversation stay. What was left open was
settled so:

- **One module decides, and it ends and starts nothing itself.** `main/sessions/worker-sleep.ts`. The end is the
  teardown of every card that lets its session go, with the reason `asleep`; the start is `CardWaker`, which
  the pick-up after a relaunch uses.
- **It sleeps only when nothing speaks against it, asked twice.** Not reported, a turn, a background
  task or subagent, a wake-up it set, a schedule of its own, a review it is owed, a question or approval, a
  finish command, a message on its way, the user in it or the last to write to it, no conversation to come back
  to: each keeps it awake. Every start and end of a turn begins the 15 minutes again.
  Then the window is asked whether the card is on screen (its own window counts, focused or not) or
  holds something unsent, and main asks its own part again with nothing awaited before the end. No answer
  is a reason to stay awake.
- **Sleep is on the card** (`sleep` in the workspace file, a new field), so it lasts over a restart, and
  `sessions:create` starts a sleeping card only while it is being woken or after the user's own Restart. The
  card shown says `asleep`, as a PM that has had no message says `pm-idle`.
- **A message is on the card and the disk before anything starts**, and leaves it when the session has
  echoed it. It goes in under one id for good, and Claude Code runs a prompt with a known id once: that is
  what makes "exactly once" hold over a crash in between. Its report is opened again only then.
- **2026-12-30, issue 2432: what keeps it awake has an end, and shows.** A schedule that only the `Stop` list
  names gets the 24 hours a wake-up can take, from the last list that names it: with the app closed at its time the
  CLI drops one without a turn, and nothing else would ever take it off. A list with an entry we cannot read is not known, and takes nothing away.
  The row's hint says when a timer or a schedule is all that keeps one awake.
- **...and only what did not wake is called so.** A session whose process ends while all that waits for it is held
  back had been awake: no `cannot wake`, no word to its PM, and the message goes in when the hold is over. The limit
  of 20 messages counts those of other sessions; the user's own always go in.
- **Its row has a word of its own**, `sleeping`, in the calm colour. To its PM it is the session it was: found by
  the id it had, not ended, its report valid.
- **Only its starter and the user wake it.** A message from any other session waits on the card, as for one that
  is closed.
- **A message never sets stopped work going.** Before a wake that is not the user's, and again before each message
  goes in, `PmSessions.holdOn` is asked what a new start is asked: paused or stopped, item over, PM closed or gone.
  If so the message stays on the card, also over a restart, and goes in when that is over. The user may wake it
  at any time, and that lets in what waits, but for work that is paused. Their own words are never held.
- **A message that waits is not lost without a word.** "Close finished worker sessions" leaves such a session out,
  the question for closing one names the message, and its PM is told that it was not delivered.
- **Its schedules are kept on the card** (`schedules`, a new field; `stream-schedules.ts`): they end with the process, and
  Claude Code sets them again when it resumes the conversation, without a word. Read off `CronCreate`, `CronDelete`
  and the list in the `Stop` hook. The shapes are read from the CLI's source, not measured.
- **When it cannot be woken** (folder, usage limit, no start) the row says `cannot wake`, the PM hears it in the answer
  or in a message, and what was sent stays. After a limit it is tried again.
- **The user's "Allow all" comes back with it** only within one run of the app, and only while its PM still has it.
- **What a wake costs:** no tokens for the start. The first message after the prompt cache has run
  out (5 minutes, or an hour) writes the conversation into it again, at 1.25 or 2 times the price of input in place of
  0.1. A session that stayed open that long pays the same.

**As built (issue 2344, 2026-12-30): a PM starts a worker session on another AI.** On the groundwork of issue
2430 (§5.3, Codex). A PM itself ran on Claude only then *(2026-12-31, issue 2345: it runs on the AI the user picks, see
the next entry)*.

- **Which AI** is decided in one place (`StartedSessions.start`): the one named in `start_session`'s `ai`; else, for a
  new try or more work on an item, the one its last session was on; else the worker default of the job; else Claude.
  Nothing falls back: an AI that cannot be used is a refusal that lists the ones that can. The PM is told, in
  its brief and in the tool, to name one only when the user did.
- **What can be used** is what Settings ▸ AIs lists (`sessions/worker-ais.ts`): set up here, and not known to be missing or
  signed out. An answer older than a minute is asked again, for a start on that AI only. A start on Claude reads none
  of it. An answer of "unknown" is no refusal, because an AI added by hand can never say more.
- **Models and efforts** come from the AI (`ProviderCapabilities.startOffers`; Codex: `model/list` of its own app
  server, no turn, kept for a minute; `spike/findings/2344-codex-models.md`), else from a running session of it.
- **The choice in Settings** is `ModelChoice.ai`, absent for Claude, on `worker` and `light` and never on `pm`. Changing the
  AI drops the model and effort of the old one. A project's rules name it in words (`- Worker AI: Codex`), because ids differ
  between two people's Settings; a name nobody knows here is kept, and refused at the start.
- **The modes** are the table of issue 2430. An AI without one is for a PM in full-auto only, and is greyed where
  a default is chosen: a setting cannot know the mode of the PM that will use it.
- **Commands that begin with a slash are Claude's.** The start is refused, and a finish command is not sent to an item
  whose session is on another AI: the item waits for the user.
- **`ItemSession.ai`** records the AI of each session of an item, and follows the card when the user moves it. The board
  draws it (`PmBoard`), and `read_job` says it once a job has a session on another AI than Claude.
- **The start names the AI.** When it is not Claude and comes from the worker default, the light option or the project's
  rules, a start without `ai` is refused once with the words to pass it, so that the user reads it in the question about
  the start. A retry, a wake and a restart stay on the AI the session has, and are not asked.
- **A project's rule counts for the light option too**, and is copied into the job (`JobOverrides.workerAi`) whether or not it is
  what Settings says at that moment: Settings can change under a running job, the rule may not.
- **Held** (`sessions/held-workers.ts`): a session on an AI without a table, while its PM is not in full-auto. Nothing of the
  PM's or the app's goes in (one door, `submitForApp`, asked again when a queued message's turn comes), and
  `sessions:create` answers `pm-stricter`. The user may write to one that runs, and moving one there starts it that once.
  Whether the PM is in full-auto is read from its live session, else from its card. The PM is told once, kept on the card
  (`StartedBy.toldHeld`), after five seconds, so that stepping through the modes costs no turn. A started session whose AI is
  gone from Settings answers `ai-missing`; the name comes from the card (`StartedBy.ai`), since nobody can be asked for it
  any more. A user's own session still falls back to the default AI there (`start-plan.ts`).
  A held one is not asked by Stop, and is named instead (`JobControlled.held`): `StartedSessions.tell` would queue the
  words and answer true. With its PM's card gone (`pmGone`), the card offers another AI only.
- **A worker session that is moved** keeps the words of its start command, with a part for the new AI; one without a
  command gets the words of one that was started there (`movedWords`) as its standing instructions
  at its first start on the new AI, and keeps them, so that a shortened conversation does not lose them. When the new AI
  cannot be limited, or a mode is not taken, its card says so (`worker-notices.ts`).

**As built (issue 2345, 2026-12-31): a PM runs on the AI the user picks.** Until here a session was a PM only while its card was on
Claude. Now the mark alone makes it one.

- **Who can be one** is asked by what the AI can do, never by its name (`shared/pm-ai.ts`; main refuses and the window greys by the
  same rule): it is set up, installed, not known to be signed out, and can go on with a conversation after its process has ended
  (`loadSession`). An ACP agent says the last one when it first starts here, and it is kept (`AiCatalogService.learned`); not known
  is no refusal. An AI whose modes the app does not know CAN be a PM: that is the user's to decide, and is said where they choose it.
- **The choice** is on the card: a list on the page of a PM nobody has written to, and the AI chip after that. A new PM is on the user's
  default AI, unless that one can never be a PM. There is no second default, and **+ PM…** does not ask. PMs from before stay where they are.
- **Its brief** goes in as `systemPrompt`, the same one with every reopening. An agent that had a conversation before it became a PM, or
  whose brief has changed, gets it in front of its next message (`acp-brief.ts`). What Claude is told through its hook beside a message goes
  the same way for the others (`ControlSession.beside`): that is how a PM that comes back to an AI is told to read its board again.
- **Its modes** are the strict table of issue 2430, as for a session a PM started, and with the network closed. A worker session's most is its
  PM's mode when either is on another AI than Claude. A stricter PM lowers its workers' modes at once where the AI takes that live, and for
  Claude at the next start; the chip shows both until then (`StreamMode.stays`). Main says every mode it stores on a card
  (`sessions:cardMode`), in order, so a card that is open, in its own window too, shows it without being opened again. With both on Claude nothing changed: the mode is
  checked at the start only.
- **An AI added by hand has no modes the app knows** (`SessionControls.noModes`). The mode on its card is then nothing but the app's own rule for what
  the PM may start, so a pick counts at once: the chip, `start_session` and the messages to held workers read one answer (`mode-now.ts`). Nobody
  has approved our tools on it either, and the brief says that any of them can be a question.
- **Made a plain session, and a PM again.** Each conversation the card has hears both. `PmRecord.plain` stays while there is one parked
  with another AI; `PmRecord.again` tells an engine that has given the same brief before, and so gives it no second time, to say it.
- **A no to a command** ends the turn of an agent like Codex. The PM is told once what was refused and goes on; after a second
  one in a row it is sent nothing (`pm-refused.ts`), because its user is right there.
- **Moved in the middle of a job.** The card keeps its mark, board, jobs and worker sessions. The new AI gets the summary of any switch first
  and then one message with where everything stands (`JobResume.aiMoved`). That one is owed until it goes in: over two switches in a row, a
  restart and a start that fails. Paused work waits for Resume. With no job open there is only the summary.
- **A report is owed until the turn it went into is over.** Seen in the real app: a report that came in while the old AI was in a turn died
  with that turn, and the new AI saw only that the item had reported. So a report is owed again when a switch comes before the turn that took it is over. It is the
  prompt's own end that counts (`prompt-over`), because Claude may take a message that came in during one turn with the next. Told twice is all
  right, lost is not. And an engine that keeps a message until its turn is over (`SessionControls.queuesPrompts`; ACP) is not given one during a turn: it waits
  with `StartedSessions`, where it is saved, so a restart does not lose it either.
- **A new AI that does not start** leaves the PM on it, with its board. Its card offers Restart, the way back to the AI it came from, and any other.
  Nothing moves it by itself. One that is gone from Settings answers `ai-missing`, as a worker session's does.
- **The week.** Each AI has one. A PM is paused by those of the AIs in use on its board (`aisInUse` in `shared/pm.ts`, for main and the window):
  the one it runs on, and those of its worker sessions that have not reported, running or not. A start, or more work to one that has
  reported, on any other AI whose week is over the line is refused by itself (`JobPauses.weekOf`), and the rest goes on. The pause names every week it
  is for (`JobPause.ai`, `also`), and it is over when none of them holds. Resume counts for the weeks it names and no other
  (`Job.weekOk` for Claude, `weekOks` for the rest). One without an AI is Claude's, as 0.9.2 wrote it. A week that cannot be read (`readsLimits`)
  pauses nothing, and the board says so.
- **Only Claude has**, and the app says so: Remote Control, the PM's model and effort from Settings, a project's wrap-up command, and
  a second try by itself when a usage limit resets. The context meter works on the others.
- **Make this a PM** on another AI starts that session again in the same conversation, because the modes and the brief count from a
  start. Refused while it is at work.
- **The Operator** (issues 2261 to 2263) must not take a PM for a session on Claude: `isPmCard` and the record are what to ask.

**As built (issue 2355, 2026-12-27; design in issue 2350 part 4, settles issue 2328):** a PM
works on the branch it is on. It goes before step 9 and step 12 where they say that items
start from the project's base. What was left open was settled so:

- **The folder decides, and nothing is set.** A PM in a worktree has the branch checked out
  there for its own; one in the project's main folder has none, whatever is checked out, and
  nothing changes for it. The branch is read from git's own files when it is needed, never kept as a
  setting. `shared/pm-branch.ts` has the rules, for main and for the window; `branchOfPm` there is
  the name to show behind a PM.
- **Its worker sessions' new worktrees start from that branch**, as origin has it, fetched
  first, and else from the local one. It goes before the project's "New worktrees start from".
  A `base` the PM names, because the rules or the user say so, goes before both. Commits
  that are not pushed are not in the worktree: the answer to the start counts them.
- **Where it starts and where it belongs are two things.** Whatever an item started from (a tag, main,
  another branch), it belongs on its PM's branch: `own` is what it is compared with, updated from and sent
  to. That is a NAME, looked up each time it is used (`refOfBranch`: the remote's copy, else the local
  one), because a branch that is only local today is pushed tomorrow. It holds when the PM is made a
  plain session. When git has the name no more, or git cannot say, there is no answer and the step is refused with
  what to do; the project's base never takes its place.
- **The item keeps where it came from** (`JobItem.from`: `base`, `into`, `own`), written at its first
  start and kept through retries and reviews. Its Details say both; the branch GitHub has on the pull
  request goes before the one written down. Where nobody knows, as after a start command that makes its
  own worktree, they say nothing. The numbers, Update, Push & open pull request, the local
  merge and the clean-up go by the item's branch in its worktree.
- **With no remote the local merge happens where the branch is checked out**, for git has a branch in one
  folder only and that is mostly the PM's. It has to be clean, with no merge stopped in it, and the merge must bring no
  file that git ignores there, which git would write over without a word. Else the menu item is dimmed, or the merge
  refused, and says why. It runs with git's `merge.directoryRenames` off: a file moved after a folder that the PM's
  branch renamed lands under a name that was not looked at.
  Since issue 2364 (2026-12-29) the local merge into the main folder has the same check
  (`GitService.mergeOverwrites`), and both hold whatever the repository's settings are:
  `branch.<name>.mergeOptions` and `pull.twohead` can move files to other names as well, so they do not
  count for this merge. What a merge writes is asked of git beforehand (`git merge-tree --write-tree`, git 2.38;
  an older one is compared with the branch itself, which refuses more), and the commit that was checked is the one
  that is merged. Git moves a file added in a folder that the other side renamed, or stops there; here it stays under
  the old name, and the result lists such files. A refusal changes nothing. Files that only a merge which fails would cost
  (`git/merge-keep.ts`) are copied into the repository's `.git` first, and without a copy the merge does not start.
  Since issue 2399 (2026-12-30) Update from main, Pull, switching branches and a new branch from a commit have the
  check too, with the same box. Git's own `--no-overwrite-ignore` was measured and left alone: it does nothing for a
  real merge, and for the others it also refuses a file with the same text, and names none.
  **Pull** is a fetch, the check, and a fast-forward to the commit that was fetched and checked, in place of `git pull`, which
  fetches again; `pull.twohead` and `branch.<name>.mergeOptions` do not count for it. With
  `submodule.recurse` on, the files in a submodule that moves along are looked at as well. All of it is asked in the
  checkout's top folder, for git names what it writes from there and a session can be in a subfolder. A submodule that a
  file takes the place of is deleted by git with all that is in it: ignored, new and changed files in it count too.
  The check adds few starts of git (issue 2376): the settings and the list of files that the config guard reads anyway
  answer it as well (`GitService.ready`), once per step. Per step, git's own children included: Pull 8, with nothing
  new 6, a switch 5, an update 24 (without the check 7, 7, 3 and 20).
  **Update** stays stopped on a conflict, and git's abort then deletes an ignored file that had the same text as
  the incoming one, whoever aborts and whenever. So an update that would stop while there is such a file is refused
  beforehand (`here-same`), and nothing has to be remembered over a restart. Update keeps the user's
  `merge.directoryRenames`, unlike the local merge: the check asks `merge-tree` with the same setting.
  Since issue 2413 (2026-12-30) a PM makes this merge with `merge_item`, which takes an item's id and goes through the
  same code, only ever in the PM's own checkout; its settings and instructions name it in place of `git merge`. It
  works while the PM is paused or stopped, for it starts no session, and refuses where there is a remote and the policy is a pull request,
  and for a cancelled item, unless the PM passes `user_asked`, which the user sees in the question. A worktree that is on another
  branch than the one it was made for is refused too, but for a branch renamed there (git's own log of it says so).
- **A branch that moves under the PM** is told to it beside its next message (`PmRecord.branch` is what
  it was last told). Until then a new worktree is refused. A branch that is gone, and a folder on no
  branch, are refused too, never replaced by the project's base.
- **+ PM makes a worktree** with the builder every worktree has (copies, shares, setup, the line under
  the project). The job says `for: 'pm'`, and the window adds a PM there instead of a session. It does
  not come to the front: the user may be elsewhere by then. It has no purpose on record, for a PM's
  name is no title for a pull request.
- **A worktree any PM works in is not cleaned up** when an item in it ends.

Rejected: a branch as a field of the PM, which could say another one than its folder has; and going
over to the project's base when the branch is gone, which would put work where nobody asked for it.

Rejected in step 12: one flat list by state with no tree, and no list at all (an Operator
home screen with a project rail).

#### E. Answering a worker session, and Awaiting PRs

Tickets: "Where does Dan answer a worker's approval or question?" (2211), "Can a
worker session's approvals and questions be answered from its PM or the
Operator?" (2239) and "Where do Dispatch and Remote Control fit?" (2218). The
prototype is on the throwaway branch `prototype/approvals`.

- **Answered in place in Needs you.** A line opens where it is and shows what is
  asked: an approval with the tool and the command, or a short diff, and
  **Allow** and **Deny**; or a question with its choices.
- **Open session is one click away** on every line. It opens the worker session
  with the request in its usual bar above the prompt box. That is where to go
  for the full diff, "Always allow", "Deny with feedback", or a reply in words.
- **There are four places to answer in Switchboard's window:** the worker
  session itself, the Needs you block, the strip above the PM's message box
  (built, merged 2026-12-25), and a strip of the same kind in the Operator's
  view. The Operator's strip shows the open requests from every project, oldest
  first.
- **All four stay in step.** Answered in one, the request disappears from the
  others.
- **The answer always goes to the worker's own prompt**, which is the real CLI's
  question. No AI ever sees or answers a request; the PM and the Operator can
  only point at one. The strip sits above the message box and is not part of the
  conversation.
- **The five-minute auto-decline stays** as it is today.
- **Awaiting PRs** is a separate block beside Needs you, because a PR has no
  countdown and is not urgent in the same way. It is also where the user's PR
  review system will plug in (see "Left out", below).

**As built (step 4, issue 2249, 2026-12-25):** the Needs you block lists held
approvals and questions, the ones an answer can be sent to, oldest first, one line
open at a time. It stands over the part of the list that scrolls. A plain session in no
project has a line without a project name (decided by Dan, 2026-12-25). In the block,
**Allow** is held while any part of the command or the change is out of sight, and
"Read all of it" is the way through; that is stricter than the session's own bar,
because a narrow list has so little room.

**As built (step 5, issue 2250, 2026-12-25):** Awaiting PRs lists every open pull request
that belongs to an item of a job or to a plain session (confirmed by Dan, 2026-12-25). It
reads the answer the app already gets from `gh` for the label on a worktree, and asks
GitHub nothing of its own, so a line comes and goes when that label does. The price: the
app asks nothing for a project with no worktree on a branch of its own, so an item's pull
request that is still open after the last such worktree went has no line. The two blocks
share one limit of the list's height; Needs you has its room first, and Awaiting PRs keeps
at least its heading and one line, and only that while a request is open. The user can fold
it to its heading, which keeps the count (issue 2323, asked for by Dan 2026-12-27); that is one
more of the list's own folds, and "Collapse everything" leaves it alone. Needs you does not fold.

Rejected: a full-screen queue that walks through one request at a time (it could
come back as a "Go through them all" button on the Needs you heading), requests
embedded in the PM's conversation, and for good, an AI passing on the user's
typed "allow it".

#### F. Dispatch, and handing a conversation to the PM

Ticket: "Where do Dispatch and Remote Control fit?" (2218).

- **Dispatch here means only Switchboard's own menu item.** Anthropic's phone
  Dispatch is retired.
- **It stays as it is on plain sessions and worker sessions.** On a plain
  session it is the only way to get a fresh pair of eyes.
- **It is not offered on the Operator or a PM.** They write no code, so there is
  nothing of theirs to review.
- **A plain session gets one menu item, Hand to the PM…** It puts a briefing
  (the goal, the decisions, the files touched) into the project PM's message
  box, unsent. *(2026-12-27: with several PMs it asks which one.)* The user reads it, edits it if he likes, and sends it. It
  replaces what was lost when "Make this a PM session" was removed, and reuses
  the briefing Dispatch already writes for the Doc Writer role.

**As built (step 14, issue 2259).** What this left open was settled so:

- **The briefing is the Doc Writer's document under a short opening in the user's
  voice** ("This is new work from me… Start a job for it"). Without it a PM reads a
  summary of another session, and no job starts. `main/pm/hand-over.ts`.
- **The job is what the user asked for last.** The document's Goal is the first prompt of
  the session, and a talk turns into real work later on. So the last three instructions
  come first, the first prompt is only "How it began", and the opening says so.
- **Only the user's own words are "what I asked for".** Messages of other sessions are
  background under a heading of their own; attached work, dropped contexts and interrupt
  markers are cut out, and out of the first prompt too. The rules are the ones the hover on
  a session uses (`promptParts` in `feed/last-prompt.ts`). With no words of the user there
  is no briefing, and they are told.
- **Of a long talk the end and the first 128 KB are read.** With nothing typed in the end,
  the newest words of the beginning are the job, and "Covers" says that what was asked for
  in the middle is not in it.
- **It carries every instruction while there is room**, not the Doc Writer's six. It is at
  most 16,000 characters, so the box of a PM that has not started (20,000) takes it. What
  goes first: the last turns word for word, what other sessions sent, the oldest
  instructions down to six, the end of the list of files, then the other older
  instructions. The last three always stay.
- **What was left out is said** in the document's "Covers" line, which used to say "the
  whole conversation" whatever was missing. That line is corrected wherever the whole
  document is used (Doc Writer, a context dropped on a session, `get_session_context`);
  nothing else of it changed there.
- **Who gets the item.** A session in a project's workspace, its worktrees included,
  that is no PM and that no other session started or dispatched: what those two find
  goes back to the session that asked. It is in the card's ⋯ menu and in the one session
  menu (list, strip and tab), not in the palette.
- **It takes the user to the PM's card and never starts the PM.** Showing a card that is
  not running starts its session, so a closed PM is first marked as suspended: it comes up
  closed, with Open this PM again, and says that an unsent message is in its box. For one the user closed
  that is saved with its card (`keptClosed`, set by closing it since step 11), or the next
  launch would start it. Opening it again takes it off, and so does a start that was already under way.
- **What is typed in the PM's box stays in front.** When both do not fit, nothing is
  put in and the user is told, because a draft over the limit is not saved at all.
- **A second hand-over of the same session replaces its first**, as long as that still
  stands in the box word for word; one the user changed is their text, and both stay.
  Only its beginning, length and hash are kept to find it again.
- **An empty session, one in which the user typed nothing, and one that cannot be read** are
  refused in words. *(2026-12-29, issue 2347: a session on another AI was refused here too,
  because only Claude's conversations could be read. It is not any more: see §5.5.)*
- **Dispatch on a PM** is gone from the card's menu, from "Dispatch again" and from the
  palette, which got a way to leave a command out for a session. A PM session from
  before step 9 counts as a PM until the migration (step 15).

#### G. From the phone

Tickets: "Where do Dispatch and Remote Control fit?" (2218) and "Can a worker
session's approvals and questions be answered from its PM or the Operator?"
(2239).

- **The Operator is the way in from the phone**, listed there under the plain
  name "Operator", like any session. Nothing new is built for it.
- **PMs and worker sessions stay reachable too**, under the one existing
  setting. They get names that read well in the phone's list, such as
  "PM: ClaudeMon" and "ClaudeMon · 14 · footer fix".
- **Why worker sessions stay listed:** on the phone a worker's approval can only
  be answered in that worker's own session. Claude Code has nothing that shows
  one session's prompt inside another, separate session. Hidden, the approval
  would be declined after five minutes with the user unable to answer.
- **A closed Operator is not reachable from the phone.** It comes back with
  Switchboard like any open session, and a PM's report opens it.
- **The manual must say it in so many words:** anyone signed in to the user's
  Claude account can drive a session that has Remote Control on, and with the
  Operator reachable that means every project through one session.
- **Two workarounds are parked**, and this spec does not wait for them: making a
  worker reachable only while it has something waiting, and a consent step in
  the Operator's session. They are in the ticket "Probe: answer a worker
  session's approval on the phone without listing every worker there" (2240),
  and each needs a live probe first.

#### H. Products

Ticket: "Can Dan see and change which projects make up one product?" (2243).

- **A product is a set of projects the user thinks of as one thing.** Only the
  Operator knows about products. Switchboard keeps no record of them: no list,
  no setting, no heading and no tag on a project row.
- **One file with a fixed name, `products.md`, in the Operator's folder.** Each
  product's name is a heading, with its projects listed under it.
- **To see or change it without asking,** the user selects the Operator, opens
  the Explorer, clicks the file and edits it. Nothing new is built for this.
  Asking the Operator works too, and is the only way from the phone.
- **The Operator changes the file only when told to**, and says it did. It never
  decides by itself that two projects are one product. A hand edit is read fresh
  the next time a product is named.
- **Switchboard itself never rewrites the file.** Renaming or removing a project
  leaves the line as it was.
- **The user names the product in plain words.** There is no picker. The
  Operator's reply always names the projects it took that to mean.
- **If no product has that name, or two fit, the Operator asks** instead of
  guessing.
- **If the file lists a project that is gone or renamed, the Operator carries on
  with the rest**, says which one it could not find, and offers to fix the line.
- **One project can be in two products.**

The Operator brief has to carry all of this.

#### I. A workspace for each project, and pinning

Ticket: "Does each project remember its own open windows and layout?" (2244).

**Each project has its own workspace.**

- **A session belongs to the project its folder is in.** That is the PM, its
  worker sessions, and every plain session whose folder is the project's or one
  of its worktrees. A dispatched session goes with the session that sent it.
  Files and Changes panels go with the session they were opened from.
- **Everything outside a project shares the Home workspace:** the Operator and
  the plain sessions in folders that are no project.
- **Each workspace remembers** which cards are open, where each sits and how big
  it is, which cards are stacked as tabs and which tab is in front, which
  sessions were folded away, and which card the user was last in.
- **It survives a restart**, and Switchboard reopens on the project the user was
  last looking at.
- **A project that was never arranged shows its PM's card alone**, at full size.
  Showing the card does not start the PM. A session's card joins the workspace
  only when the user opens it or when it needs him. New worker sessions add no
  cards by themselves, as today. A workspace the user emptied shows the PM card
  again.
- **Hidden is not closed.** Sessions in a workspace that is not on screen keep
  running. A session's card can already be put away while the session runs (the
  folded-away rungs of §5.8), so this needs no new way to keep sessions alive.

**What switches the workspace.**

- **Going to a session on purpose always shows its project's workspace:** a
  project row, a work row, a plain session, a line opened from Needs you, the
  "Go to" command and the keyboard jump to the next waiting
  session.
- **Answering in place in Needs you does not switch.**
- **The screen never switches project by itself.** A session in a project that
  is not on screen does not bring its card forward and does not swap the
  workspace, whatever its interrupt setting, including **Always jump to it**. It
  shows in Needs you and on its project's row. "Comes back by itself" still
  works inside the project on screen, and for pinned cards. The interrupt
  settings need rewording for this.
- **A pop-out window stays put through a switch.** Docked back in, the session
  follows its project again.

**Pinning.**

- **One pin.** It is today's **Pin session**, with one 📌. A pinned session's
  card now also stays on screen whichever project is showing. It keeps what it
  does today: it sorts first among its neighbours and survives bulk-close.
- **Any session can be pinned:** the Operator, a PM, a worker session or a plain
  session.
- **A setting chooses where pinned cards sit:**
  - **In their own area** (the default). Pinned cards sit together in one strip
    at a side of the workspace, the **pinned area**. It keeps its place and its
    size while the rest swaps. With nothing pinned there is no strip.
  - **Inside each project's workspace.** Each project remembers its own spot
    for the pinned card, so the card can move when the user switches.
- **Clicking a pinned session never switches project.**
- **Unpinning sends the card back to its own project's workspace.** If that
  project is not on screen, the card leaves the screen.

**The rest.**

- **Grid, Focus and Queue stay one app-wide choice.** The mode acts on the
  workspace on screen and leaves pinned cards alone. Queue then means "this
  project's waiting sessions"; waiting sessions elsewhere are in Needs you.
  Whether Queue stays at all is decided later, after the user has used Needs
  you for a while.
- **Ctrl+1 to Ctrl+9 count only what is on screen:** the pinned sessions first,
  then the showing project's sessions in list order. They never switch project.
- **One quiet marker in the Sessions list shows what is on screen.** The showing
  project's row has it, and so do that project's plain sessions further down
  under Plain sessions. For the Home workspace, the Operator row and the loose
  plain sessions have it.

**As built (step 7, issue 2252; the PM's card as the starting view came with step 9,
issue 2254).** What this left open was settled so:

- **A project with nothing on screen shows its PM's card**, alone, once the screen
  has settled: one that was never arranged, and one the user emptied. Showing it
  starts nothing. When the card the user puts away is the PM's own, the project stays
  empty until it is next shown. The Home workspace has no PM, and in Queue mode an
  empty screen means that nothing waits.
- There is one dock, and what is in it is swapped; pop-out windows are not
  touched. `components/grid-workspaces.ts` has the swap,
  `lib/workspace-arrangement.ts` what a workspace remembers.
- The workspace file got one more field, `workspaces`, and no new version number:
  an older build ignores it and opens on the arrangement that was on screen. The
  copy from before the split is `workspace.before-projects.json`, written once.
- **Next and previous session** stay in the project on screen, as the number keys do.
- Clicking a popped-out session's row brings its window forward and shows its
  project in the main window too. Docked back while another project shows, the
  session goes to its own workspace and the screen does not change.
- A session that comes to belong to another project by itself does not leave the
  screen there and then, only at the next switch.
- **After a restart every project's sessions start**, not only those on screen:
  the ones in view in their own workspace, a few at a time, behind the ones on
  screen (`lib/off-screen-starts.ts`). Only the card stays out of view. One
  behind another tab, or folded away, starts when it is opened, as before;
  every one that is on its way in (it asked for the user, or came over from
  another workspace) starts too.
- With no projects there is one workspace, and no marker.

**As built (step 8, issue 2253).** Pinning. What this left open was settled so:

- The pinned area is a strip down the **right** side: ordinary panes, the last
  column of the dock, one pinned card above another. It is put right after every
  change of the layout (`components/pinned-area.ts`), so nothing else can take a
  place in it, and a pinned card dragged out of it goes back. The user's own drag of
  its edge is what sets its width.
- The setting is **Where pinned cards sit** (`lib/pinned-cards.ts`), with the width
  beside it. Neither needed a new version of the workspace file.
- A pinned card belongs to **no** workspace while the strip is used. With the other
  setting each workspace remembers a spot for it, as for its own cards.
- **Focus and Queue no longer fold a pinned card**, which §5.8 had allowed. The user
  still can, and then it is away in every project.
- **Pinning a folded card brings it on screen**, and so does the one-time change for
  the sessions that were pinned before.
- A file or a Changes panel opened from a pinned session stays in the project where
  it was opened: only cards are pinned.
- A pinned card can be maximized. The other pinned cards stay on screen, as low as a
  pane goes, and any maximized card has the pinned area beside it.
- When the window is too narrow for the project's columns and the area, the area is
  narrower than the user left it until there is room again.
- Next and previous session go by the same order as the number keys, pinned first.

#### J. The migration

Ticket: "What does each existing thing become in the migration?" (2221), with
additions from the tickets on products (2243) and workspaces (2244).

**How it happens.**

- It runs once, by itself, when the new version first opens. It only ever has to
  run on the user's two machines.
- **Changed on 2026-12-27 (issues 2350 and 2356).** 0.9.0 made one PM of all the PM
  sessions of a project and put their jobs on its board. After a day with it the
  owner took that back: a project has any number of PMs, each with its own board. So
  every PM session stays one, and a computer that had started 0.9.0 gets its merged
  PMs back. The table below is the changed one.
- It is one more upgrade step in what already exists: the saved state has a
  version number, an upgrade step for each older version, and a backup copy. An
  older Switchboard already notices a file from a newer version and does not
  read it as its own.
- It saves a clearly named backup first, and shows a one-time summary that
  counts each kind of change and says where the backup is.
- It changes only Switchboard's own records. No session is closed, and no
  folder, branch or worktree is touched.
- There is no switch to run the old and new models side by side. The way back is
  the previous version plus the backup.
- It is deleted from the app afterwards, once both machines have moved.

**As built (step 15, issue 2260; changed by issue 2356).** `src/main/upgrade`, with the words in
`shared/upgrade.ts`. What the table left open was settled so:

- **It runs in main, before anything else reads the state and before the window opens.** The
  store loads with its saves held. Then there are three writes, in this order: the backup folder,
  files that nobody reads yet, and `workspace.json` in one atomic write. The version number of that
  file is what says it was done (6; 0.9.0 wrote 5, and 0.8.167 wrote 4), so a kill at any write ends in the old state or in the new one.
- **The backup** is `backup-before-0.9.1-<time>` in the data folder (0.9.0 made `backup-before-0.9.0-<time>`): `workspace.json`, the two
  older copies beside it, `pm-sessions/`, and a page that says how to go back. That page is written last, once the
  rest has been read back, and its last line says that the copy is complete. Without it the folder is no backup,
  and the next start fills that same folder. A whole one is never written to.
  `sessions/` is not in it: tokens and settings of a run, made again at every start. No backup, or a write that
  fails: nothing is changed, this run saves nothing and says why, and the next start tries again.
- **Files somebody holds open.** On Windows a virus scanner opens every new file, and until it lets go, neither the
  file nor the folder it is in can be renamed. So the upgrade removes nothing, and the one rename it needs
  is that of `workspace.json.tmp`. That is written once, and only its rename is tried again, for up to 12 seconds.
- **No window before the start's own.** Whoever sees nothing in that time starts the app again. A second start (or
  the dock) makes no window until the start has made the first one: one that early is an empty app, and a click on a
  setting there would save its empty view settings over the real ones. A start that fails before its window ends the process, so the next one is a new start.
- **The PMs of a project** stand in the order the list of 0.8.167 had them (`pmsAsDrawn`), and the first is always one on Claude,
  because its card is what the project shows when none of its cards is open. Their records are not
  touched: jobs, numbers, at once, a pause and a turn that was cut off are each PM's own.
- **Which repository a PM is in** is read from `.git` directly, with a time limit, because git itself could
  hold up the start. A PM whose folder cannot be read, or is in no repository, stays a PM of no project, and is counted.
- **A project whose PMs all run on another AI** got one on Claude beside them. *(2026-12-31, issue 2345: not any more. A PM on
  another AI is one like any other.)*
- **What waits in a message box is not sent.** The reports a starter had not
  read and the names of the sessions that had not reported go behind what the user had typed. More than
  a box holds is in a file, and the box says which.
- **A job that was running is picked up as after any restart** (issue 2148): a worker session that was cut
  off goes on, and the PM hears what it had not been told. The upgrade itself starts nobody and sends
  nothing. Sessions in front of their panes start in every project, also in one that is not on screen (issue 2252).
- **The order of the plain sessions** needs what the upgrade takes away (groups, starters, who was a
  PM), and git may answer late. So the upgrade writes that down (`orderFrom`), the window makes the
  order from it, and it goes at the first load after the order is saved.
- **The Operator's folder** is `operator` in the data folder. A `products.md` that is there is
  never written over.
- **The summary** is a block at the top of the window and no dialog, once, and again from **Help ▸ What the
  Update Changed**.
- **A stage template** counts by name when it is not the one in Settings (`ProjectRecord.template`).
  The project's own rules go first.

**From 0.9.0 (issue 2356, `give-back.ts`).** The summary in the file names the copy that 0.9.0 made in its first
start, and that copy says, by id, who was a PM, whose each job was and who had started which worker session. It is only
read, and only asked who and whose: how a job stands is what the file says now.

- **A session that was a PM is one again**, whatever it was used for since; **Make this a plain session** is there for
  who does not want that. One that is closed is not made again, and its jobs stay where they are.
- **Its jobs go back as they stand now**, open or finished. An item `12.2` is `12` again when that is free on its board. Numbers of
  jobs stay as the user knows them. A finished job that the shared list had no room for comes back too, from the file or the copy.
  An open one that is not in the file any more is not made again.
- **A PM on another AI** is one again, and its open jobs stay with the PM on Claude that has them. It could not work on them
  when this was built. Since issue 2345 it can, but the job has gone on over there, so this stayed. The summary counts them, and both boxes say it. Its finished jobs go back.
- **Each PM has its own number at once again**, the one that stayed too, unless somebody has set another one since.
- **A pause stays**, also one that came from another job: nothing the user stopped goes on by itself.
  0.9.0 had one pause for a project, so on each board it counts as given to all PMs, and Resume all ends it.
- **A turn on such a job that the other PM was in** is not gone on with, and the message in the box says so.
- **Worker sessions** of those jobs report to their PM again, also those started since, with what nobody has been given yet.
- **The messages.** 0.9.0's text about what a PM inherited is taken out of its box when every line of it is as that version
  wrote it. Else it may have been read, so the PM gets a text that says what went back to whom. A PM that has open jobs
  back gets one that says how they stand; a job nobody is at work on waits until that is sent, and is counted apart.
- **A project the user has taken off the list since** is not opened again: its PMs are PMs of no project, with their jobs.
- **No copy**: nothing is moved, and the summary says so. One that can be read but has fewer PMs or jobs in it than 0.9.0's summary
  counted is not believed. The `.bak` beside it is asked then, and another copy of that same start. One that another program holds open is not "no copy": it is
  waited for, and else the whole upgrade waits for the next start.
- **Nothing was merged**: the project lists its one PM, there is no new summary, and what 0.9.0 said stays under Help.

**What each old thing becomes.**

| Old thing | Becomes |
|---|---|
| A PM session in a project, the only one or one of several | A PM of that project, with its conversation, its own board with its jobs and finished jobs, and its worker sessions |
| A project with no PM session | It gets a PM that starts only when the user first types to it |
| The Operator | Starts the same way, on first use |
| A PM session outside any project | Its repository is opened as a project, and the session is a PM of it. In no repository it stays a PM, of no project |
| A worker session of a running job | Stays a worker session, under its item |
| A session that a plain session started | A plain session, with its conversation kept. The link to its starter is dropped, and anything it still wanted to report waits in the starter's message box for the user |
| A dispatched session | Unchanged. It stays under the session that sent it |
| Every other session | A plain session, keeping its name, colour and place in the order |
| A session group | Gone. Its sessions land under Plain sessions in the order they are in now |
| A project group | Gone from the list. Its name and its projects are written into `products.md` in the Operator's folder, and the summary counts them |
| Past jobs | The Finished jobs of their PM. The job files on disk are not touched |
| A job that is running | Carries on. It keeps the choices and the stages it started with until it finishes |
| A project's stage template | The one its latest job used. A project that never had a job gets the default, which is the first template in the list today |
| Worktree order, hidden worktrees, the PRIMARY and FOUND tags | No longer shown. What is stored about them is left alone, so that going back works |
| The setting "Let sessions start other sessions" | Ignored |
| Today's one workspace | Split by project. Each project gets today's arrangement with the other projects' cards taken out |
| A session that is pinned today | Stays pinned, which now means it is on screen everywhere. The summary says how many |
| From 0.9.0: a session that was a PM before it | A PM of its project again |
| From 0.9.0: a job that came to another PM's board | On the board of its own PM again, as it stands now. One begun since stays with the PM that has it |
| From 0.9.0: a session that was a PM and is closed, or no copy to ask | Nothing is moved, and the summary says it |
| From 0.9.0: everything else | As it is |

#### K. Words

Ticket: "What are the new things called?" (2214), with additions from the later
tickets. `GLOSSARY.md` has the entries and a list of the retired words with what
replaces each.

- **New or changed:** Operator, PM, job, plain session, helper, Needs you (the
  mark and the block), Awaiting PRs, Jobs, Finished jobs, default template,
  project rules, Operator brief, product, workspace, Home workspace, pinned
  area.
- **Retired:** PM session, PM role, + PM *(back on 2026-12-27: section C)*, Past jobs, Choices for this job only,
  session group, project group, ordinary session, orchestrator, a bare "worker"
  for a helper, and "inbox" for the Needs you block.
- **"Operator" only ever means the agent.** This document's older uses of the
  word for the user were changed with this section. Still to change in the
  build: some code comments, and one message Switchboard sends to a session ("a
  deliberate decision by the human operator"). They become "the user".
- **"History" keeps its one meaning**, the tab that shows a session's commits.
  That is why the board's list is Finished jobs.

#### L. The manual

Ticket: "Which manual pages change for the simpler session model?" (2242). The
manual changes page by page as each part ships, before that part's pull request
opens. There is no single big rewrite. Screenshots are retaken the same way.

- **New pages:** The Operator (with a short section on products); The Sessions
  list (the four blocks); What changed (for the one-time migration).
- **Pages and sections that go:** the page "Sessions that start other sessions";
  "Groups" and "Automatic groups" in "Organizing your workspace"; "Grouping
  projects", "Putting worktrees in order inside a project" and "Watching an
  orchestrator's workers" in "Projects"; "Sessions under other sessions" in
  "Sessions".
- **Projects splits in two:** Projects (opening one, its PM, jobs and the board;
  today's "PM sessions" page moves in here) and Worktrees (making them,
  finishing them, sharing files, ports).

| Page | What it gains |
|---|---|
| Approvals & autonomy | The four places to answer a worker session |
| Notifications & events | Needs you and Awaiting PRs |
| Handing work to a fresh session (Dispatch) | Hand to the PM…, and that Dispatch is not offered on the Operator or a PM |
| Work on a session from your phone | The Operator from the phone, and the names sessions get in the phone's list |
| Settings | The default template; where pinned cards sit; "Let sessions start other sessions" is gone |
| PM session settings | No job form; these are now only the user's defaults |
| Project rules for PM sessions | A project's own merge and checking choices and its template |
| Day one, Getting started | The new list |
| Sessions | Plain sessions, helpers, what Pin session does |
| Organizing your workspace | A workspace per project, the ladder, layout modes, pop-outs, interruptions |
| Keyboard | What Ctrl+1 to Ctrl+9 count |

#### M. Splitting it into work

A suggested split for `/pm`, which decides the real one. The letters are the
parts above. **Filed 2026-12-25 as epic E45 (issue 2246) in nineteen steps;**
the real split, with its sizes and order, is in
`docs/plans/06-phase-3-ide.md` under E45.

1. **One PM per project** (C): the standing PM, the board per project, the Jobs
   strip, Finished jobs, a job from a message; the job form, + PM and the role
   switch go.
2. **Project settings…** (C): the one window with Worktrees and Project rules,
   the per-project choices, the default template.
3. **The Sessions list** (D): the four blocks; groups, worktree boxes and their
   tags and ordering go; helpers and the one-step-in rule (A).
4. **Needs you and Awaiting PRs** (E): the block, answering in place, the four
   places in step.
5. **Only a PM starts worker sessions** (A): the setting goes, the refusal
   message, closing a worker session yourself.
6. **The Operator** (B, H): its folder and brief, reading everything, writing
   only to PMs, Pause, Stop and Resume, report-back, opening a closed PM or
   Operator, its strip (E), `products.md`.
7. **Hand to the PM…**, and Dispatch off the Operator and the PMs (F).
8. **Names on the phone** (G).
9. **A workspace per project, and pinning** (I).
10. **The migration** (J), and the "operator" wording left in code (K).

**One thing to plan around.** There is no switch to run the old and new models
side by side, and the migration runs once. So the change of model has to reach
the user in one release, with the migration in it, even though it merges in
parts. Parts that stand alone in today's app (2, 4, 8 and most of 9) can ship
earlier.

**Not proven.** Nothing here was tried with a real Claude: an Operator that
keeps to "acts only when asked", a PM that takes a second job while busy, and a
PM that reads its board back after its conversation is cleared.

**Will probably go once this is built:** the `/orchestrate` skill. The user: "We
won't even need it anymore. We have the Operator."

**Left out of this spec**, each for a later map of its own:

- **How the user's PR review system plugs in.** It is a separate project and its
  code was not on this machine. This spec keeps only the hook: the Awaiting PRs
  block, and the stage "Wait for external code review" in the user's work stage
  template. That map also looks again at the name Awaiting PRs, and at whether
  Dispatch's Code Reviewer role survives.
- **Running across the user's two machines**, such as one Operator that sees
  both. It waits until the single-machine model is built and used.
- Replacing the `claude` CLI with an agent runtime of our own is ruled out by
  the constitution.

## 6. Tech Stack — Decision

**Chosen: Electron + TypeScript + xterm.js + node-pty + Monaco + React.**
*(Amended 2026-08-01 — a second transport, duplex stream-json over
`child_process` pipes, joins node-pty as a per-session choice. See the
amendment block at the end of this section.)*

Reasoning:
- Cross-platform requirement effectively eliminates WPF/WinUI (Windows-only) and
  MAUI (no Linux desktop).
- The app is terminal-centric. xterm.js + node-pty is the exact, battle-tested stack
  VS Code itself uses for terminals on all three OSes (ConPTY on Windows handled for
  free). No other ecosystem has a terminal emulator of that maturity.
- Monaco gives IDE-grade file viewing and diffing for free, on all platforms.
- Prior art (Crystal) proves this stack for this exact app category.
- TypeScript is still Microsoft-stack-adjacent; owner has web background.

Considered and rejected:
- **Avalonia (C#)**: strongest pull (owner's stack), but no mature terminal-emulator
  control; would mean hosting xterm.js in an immature WebView layer anyway — the
  worst of both worlds. Revisit only if an Avalonia terminal control matures.
- **Tauri (Rust + web)**: lighter footprint, but backend in Rust (new language cost)
  and PTY/process story is more DIY than node-pty. Not worth it for v1.

### Amended 2026-08-01 — the transport is a per-session choice

**Changed.** node-pty is no longer *the* substrate. A session's provider adapter
declares its transport, and there are two: the **PTY** (node-pty + xterm.js, as
above) and **duplex stream-json** (`child_process.spawn` over pipes,
`--output-format stream-json --verbose --input-format stream-json`, with a
bidirectional control channel). `StreamService` lands **beside** `PtyService`,
not instead of it. Epic **E18** (`docs/plans/05-transport-migration.md`) is the
migration; stream mode shipped opt-in, per session, defaulting to PTY — and
**became the default on 2026-08-09 (#381)**, with the PTY reachable per session.
See §5.2's amendments.

**What forced it.** Our entire approval path rides PreToolUse hooks, and hooks
are blind to anything the CLI decides *above* the hook layer. On 2026-08-01 that
stopped being theoretical: editing a file in a project's own `.claude/` folder
prompted the owner **twice** — our approval bar, then the CLI's own terminal
prompt six seconds after he allowed it. The CLI honours a hook's
`permissionDecision:"allow"` for the ordinary permission layer, then applies its
`.claude/` safety check on top, which a hook verdict does not satisfy. **His
answer was discarded.**

There is no flag that fixes this while we host a TUI: `--permission-prompt-tool`
is honoured under `--print` and **silently ignored by an interactive session**
(`spike/findings/s-09-permission-prompt-tool.md`). The *identical* write arrived
over stream-json as a `can_use_tool` control request carrying
`decision_reason_type: "safetyCheck"` and a suggested remedy; we answered allow
and the file was written, with no second prompt
(`spike/findings/s-10-stream-json-transport.md`, probe B). **The same verdict is
worth less from a hook than from the permission-prompt channel** — our approval
path is structurally second-class, and only a transport change fixes that.

Measured against **our own PATH CLI on the subscription**, not the VS Code
extension's bundled copy: duplex stream-json runs without `--print`, streams
token deltas, stays alive between turns, keeps writing the JSONL transcript, and
reports the same five-hour/weekly rate-limit windows. No API key — the
subscription-first constraint is not threatened.

**What it costs.** The CLI's TUI affordances that have no stream equivalent:
Ctrl-R history, vim mode, and the `/resume`, `/rewind` and `--from-pr` pickers.
Each is either rebuilt — a P7 violation, since screen-scraping is rejected
precedent (PHILOSOPHY §5) — or dropped honestly and said out loud. We also swap
one undocumented dependency for another; stream-json is the SDK's own surface,
which is a better bet than hook payloads that have mutated across patch releases
with no changelog (§5.2), but it is not a safe one.
**And a cost of unknown size, stated so it is not mistaken for zero:** six
behaviours were never measured in stream mode (S-10 §3) — plan mode +
`ExitPlanMode`, `AskUserQuestion`, sidechain rendering from `parent_tool_use_id`,
the `/resume` · `/rewind` · `--from-pr` pickers, interrupt semantics, and
long-run stability. Any of the first two turning out to be a decision the CLI
*keeps* changes what this transport can offer, which is why the terminal's fate
is decided after them and not now.

**What it does NOT decide.** Whether the terminal goes away. PHILOSOPHY P7 as
amended (§6, 2026-07-31) removed the constitutional objection to a native
surface; it explicitly left the terminal's fate as an engineering call, still
bound by the fail-open and escape-hatch tests (litmus 3 and 4). That call is
**E18-16**, and it is made on evidence — whether plan mode, `ExitPlanMode` and
`AskUserQuestion` turn out to be decisions the CLI *keeps* — not on preference.
Anthropic's own extension keeps both modes (`claudeCode.useTerminal`), which is
the precedent for our sequencing.

**Performance envelope (research v2).** S6/S7 ("calm with twelve", "background
sessions cost ~nothing") are conditional on mechanism, not free: xterm.js
maintainers measured ~34 MB for ONE terminal with 5000-line scrollback in the
pre-3.13.0 buffer era and named "multiple terminals with large scrollbacks" as
the pathological case (xtermjs/xterm.js#791); the 3.13.0 typed-array rework cut
buffer memory ~80%. Requirements: pin modern xterm.js (5.x), hard default
scrollback cap (VS Code ships 1000 lines), and a stated background-session
rendering strategy (detached/serialized buffers for non-visible sessions).
Phase 1 spike: measure 12 concurrent sessions on the real stack (Electron +
xterm.js + node-pty/ConPTY + Monaco, Windows 11) before trusting the promise.

**Platform scope — validated, closed (research v2).** Electron's first-party
targets are exactly Windows 10+, macOS Ventura+, and Linux (Ubuntu 18.04+/
Fedora 32+/Debian 10+) — no BSD, ChromeOS, mobile, or web. Stack Overflow 2024
developer OS shares: Windows 59.2% personal / 47.6% professional, macOS 31.8%,
Ubuntu 27.7% plus other distros ~25% combined. Win+Mac+Linux covers effectively
the entire developer desktop; no competitor ships beyond it. The only adjacent
idea worth future thought is remote-host sessions over SSH (backlog), which is
a feature, not a platform.

## 7. UI Sketch

**Visual mockup v1** (2026-07-18): local export at
[design_handoff_control_room/Control Room.dc.html](../design_handoff_control_room/Control%20Room.dc.html)
(+ theme screenshots in `design_handoff_control_room/screenshots/`) — static
rendering of the main window (7-session scenario, approval flip, event feed,
urgency lamps, watcher, status bar), annotations keyed to sections of this doc.
Published copy: https://claude.ai/code/artifact/02a6af9e-0d2f-44e8-b6a4-efb1172d437d
*Known drift:* predates the per-session view-tab spec (§5.10) — maximized card
shows a side-panel `Diff | Files | Feed` strip instead of the full tab strip.
Owner feedback pending on: 3-column density · event feed default state · approval
card loudness. The ASCII sketch below predates the mockup; kept for quick reference.

```
┌──────────────────────────────────────────────────────────────────────┐
│ ☰ switchboard.ai          workspace: side-projects            ⚙  ⊕ New  │
├───────────────┬──────────────────────────────────────────────────────┤
│ SESSIONS      │  ┌─ PropaneMon ──────────────┐ ┌─ TradingApp ──────┐ │
│ ● PropaneMon  │  │                           │ │                   │ │
│   working…    │  │   [terminal: claude]      │ │  [terminal]       │ │
│ ◉ TradingApp  │  │                           │ │                   │ │
│   ⚠ input     │  ├──────────┬────────────────┤ │                   │ │
│ ● BrainSite   │  │ files    │ diff: 3 files  │ │                   │ │
│   idle        │  │ src/     │ +42 −7         │ │                   │ │
│  └ 🤖 tester  │  └──────────┴────────────────┘ └───────────────────┘ │
│    (subagent) │  ┌─ 🤖 watcher: tester ─── auto-close ▾ ── 📌 ─── ✕ ┐│
│               │  │ running: Bash(npm test) · 12.4k tokens           ││
├───────────────┤  └──────────────────────────────────────────────────┘│
│ ⊕ drag files/ │  prompt> Take @TradingApp's last output and…    ⏎    │
│   text across │                                                      │
└───────────────┴──────────────────────────────────────────────────────┘
```

Layout: grid of session cards (1–6 visible), each expandable to full window; sidebar
always shows all sessions with live status; watchers float or dock at bottom.

**Orchestrator / subwindow model.** The main window IS the orchestrator: the single
main process owns all sessions and their transports, the Session Bus, and
GitService. Any session
card can pop out into its own OS-level subwindow (Electron multi-window over shared
main-process state). Popped-out windows remain owned by the orchestrator: drag-and-drop
and context transfer work across OS windows, sidebar still tracks them. Two ways back
(revised 2026-07-21, E8-04): the card's **pop-out control is a toggle** — click it in
the popped-out window to dock the card back into the grid with the session still live;
**closing the OS window suspends** the session instead — the live process ends but the
card and its record stay and resume on reopen (resume-on-focus, §5.25). Neither path
kills the session outright; a card is only truly closed via its explicit close action.

**Layout hierarchy** (full model in PHILOSOPHY.md §3): session → tab stack → group →
workspace. Sessions can be tiled, tabbed into stacks, collected into named/colored
groups, and groups dock in the main window or float as OS windows — any mix (e.g.
"Dev" tabbed inside, "IT" floating on monitor 2). Default: a plain grid,
**auto-grouped by repo/folder** when sessions share one (research v2: the
convergent zero-config organizing unit — Zed groups agent threads by project,
the Copilot app groups sessions by repository, Antigravity scopes agents to
Projects). User-made arrangements always beat auto-grouping (S4); the deeper
hierarchy materializes only when the user drags something. Notification rules
scope per group. Implementation: integrate a proven docking library (e.g. Dockview),
not hand-rolled; the library must support tab tear-off and drag between OS windows.

**Persistent groups as containers** (owner request 2026-07-21). Beyond emergent
auto-grouping, a user can **explicitly create a named group that persists even
when empty** — e.g. an "IT" or "Dev" group in the sidebar that stays put with no
sessions in it. A persistent group is a durable, first-class container (its own
record: name, color, notification scope), not just a visual byproduct of having
sessions. Three interactions:
- **Open-into-group:** clicking a group's ⊕ / "new session" opens the new
  session *inside that group* (it inherits the group's scope/identity defaults),
  instead of landing in the ungrouped grid.
- **Move-between:** any session can be dragged from the ungrouped area or one
  group's header into another (e.g. drop a session under "Dev") — from the
  Sessions list; the session's group membership is part of its persisted state.
  *(Amended 2026-10-12, #702. This said "from the rail or the grid". The grid
  half was built as a side effect of where a tab lands and never ran: measured,
  its listener returned at its first line on every path. It was removed rather
  than repaired, because repaired it would erase a session's group whenever its
  tab was dropped beside ungrouped ones. Arranging cards in the grid is
  presentation and does not change a group; if a grid gesture for it is ever
  wanted it should be one that names the group.)*
- **Empty ≠ gone:** removing the last session from a persistent group leaves the
  group; only an explicit "delete group" removes it (its sessions, if any, fall
  back to ungrouped). Auto-groups (repo/folder) remain emergent and disappear
  when empty — the two coexist; a user-made group always wins (S4).
This makes groups the durable organizing unit the sidebar is built around, and
is the foundation the Fleet snapshots below serialize.

**Fleet snapshots & layout DSL** (promoted from backlog; research v2: Tabstronaut
named tab-group archives; Zellij KDL layouts). "Save this fleet as \<name\>":
capture the current session set (folders, providers, autonomy profiles,
identities), layout, and pinned state as a named preset — restorable later
(sessions resurrect via `--resume` where possible, else respawn from config;
any relaunch passes the §5.25 confirm gate). Storage is a versionable text
format (rides the §5.26 export/import contract), doubling as an authored layout
DSL for dispatch-style fleet spawning. Two safety semantics are mandatory, both
proven by Zellij: a layout can be applied INTO a live workspace (materializes as
new sessions/groups, no restart), and applying one RETAINS live sessions that
don't fit the new layout instead of killing them. Snapshot format vs authored
DSL — one mechanism or two — is OQ #15.

**Multi-monitor model.** Popped-out windows are ordinary OS windows placeable on any
display; the orchestrator (single main process) keeps ownership, so drag-and-drop,
context transfer, and the attention queue work across monitors.

- **Geometry persistence**: per-workspace, every window's bounds are saved with a
  *display fingerprint* (resolution + position + label) — OS display IDs are not
  stable across reboots, so windows re-match by fingerprint on startup.
- **Rescue policy (startup)**: saved position on a display that no longer exists →
  the window re-docks into the main window, visibly flagged, with a Feed event
  ("2 session windows rescued from disconnected monitor"). No session is ever
  stranded off-screen.
- **Rescue policy (runtime)**: display-removed events migrate affected windows to
  remaining displays (or re-dock) immediately, with a Feed event.
- **Reconnect offer**: when a known display fingerprint reappears, the Feed offers
  one-click "restore layout?" — never automatic (the new display might be a
  projector).
- **The MAIN window returns by itself** (#864), and is the deliberate exception to
  the line above. Its bounds are remembered per display fingerprint, and when a
  known arrangement reappears it goes back with no offer and no prompt. Monitor
  sleep is usually a real detach, so without this the OS's shuffle onto the
  primary becomes the window's new saved position — permanently, if the app quits
  before the monitor returns. The projector worry does not apply: an arrangement
  we have never seen is left alone, so only a return to somewhere the window has
  already lived moves it. Popouts keep the consent gate; they are a layout, and a
  layout landing on an unexpected display is a mess to undo, while one window
  going back where it was is what every other app on the machine does.
  *Amended 2026-10-17 (#1277), after the owner's log showed every wake placing
  the window twice from two different notes:* a wake is two bursts (the display,
  then its taskbar a beat later), so the restore settles for **2.5 s** and runs
  once; a **work-area-only** (or empty) `display-metrics-changed` never restores,
  because a taskbar change never moves a window between monitors. A note is
  restored to, at boot or at runtime, only if it is visible on an attached
  display, and in addition one whose **title bar** is out of reach is **slid
  back** onto the work area it mostly covers, size kept. The store refuses to
  file a note under an arrangement the rectangle is not visible on, and never
  files the boot rescue's default (1280x800 centred), which nobody chose (it
  was the owner's "went to the main monitor" note). A window left off every
  display after a display event is brought back to the primary. Every
  main-window placement transition and display event is logged in `ui`.
- **Topology-aware layouts**: named layouts can bind to a display-topology
  fingerprint; on startup the matching layout applies automatically ("3-monitor
  desk" vs "laptop only" — the docking-station commute solved).

## 8. Roadmap

**Phase 1 — kill the five windows (MVP)**
- Session manager: add/remove sessions, arbitrary folders, saved workspace
- Drag-a-folder-onto-window creates a session (VS Code multi-root ergonomic)
- Claude Code adapter: PTY terminal panes (xterm.js), per-session cwd
- Sidebar with hook-driven status badges (working / needs input / idle / done)
- Session identity v1: title (folder-name default), accent color, project-type icon
  *(the project-type icon was removed 2026-10-23, #1433; see §5.11)*
- Event feed v1: done / needs-input / needs-permission / crash events, click-to-focus
- Notifications v1: sound + window flash + OS toast on needs-input/done (top pain point)
- Autonomy profiles at spawn (permission-mode / allowed tools slider)
- Basic git pane: status + Monaco diff viewer
- Token-based theming architecture + dark/light themes (§5.20); i18n string
  externalization + lint rules (§5.21) — architecture only, English + 2 themes
- Structured logging pipeline w/ redaction layer (§5.22); in-app viewer can wait,
  files + session-ID correlation cannot
- Extensibility seams (§5.23): contribution-point + capability-manifest schema;
  provider adapters built against the internal contract from the start
- Lifecycle v1 (§5.25): quit protection + crash-recovery resume + first-run CLI
  preflight (P1 depends on it)
- Localhost hardening from the FIRST listener build (§5.29): loopback bind, Host
  allowlist + per-session tokens on HookListener; stdio-preferred Session Bus
- Perf spike (§6): measure 12 concurrent sessions on the real stack; pin modern
  xterm.js + hard scrollback cap before S6/S7 are asserted anywhere
- Windows first, but built on cross-platform stack; mac/linux CI builds from day one

**Phase 2 — the switchboard** ✅ **SHIPPED — CUT 2026-09-28 at v0.8.100**

> **THE CUT, 2026-09-28.** All nine exit criteria met (E22, the last epic,
> completed the same day); the GitHub milestone is **closed at 0 open / 406
> closed**. Epics delivered: **E7–E22** — every one of E7, E8, E9, E10, E11 (13
> items), E12, E13 (6), E14, E15, E16, E17, E18 (15), E19, E20, E22, and **E21
> carried forward to Phase 3** (responsiveness; it was never an exit criterion
> and is blocked on the owner's laptop capture).
>
> **Phase 2 shipped on its exit criteria, not on an empty issue list** — the
> owner's 2026-09-26 call. The 63 open issues at the cut went three ways: **45 to
> Phase 3**, **14 to a new standing "Flakes & CI health" lane** (11 flake
> sightings + #255/#323/#671 tooling hygiene — deliberately NOT a phase, so that
> a phase's open count means product work owed), and **4 closed as verified dead**
> (#607 already fixed · #659 and #518 both moot since the PTY stack and
> `@xterm/addon-search` left the tree · #688 fixed in the cut's own PR). The
> full accounting, including the evidence behind each close, is in
> `docs/plans/04-phase-2-switchboard.md`'s cut block.
>
> **⚠️ WHAT NINE GREEN ROWS DO NOT MEAN.** The criteria were *demonstrated*,
> largely by e2e; the product has not been *used*. The dogfood tracker reads **20
> hand-tested against 116 untested** at the cut, and **criterion 5 rests on
> `dispatch.spec.ts`, not on the owner having watched a dispatched review come
> back** — all of E13 shipped in v0.8.100 unexercised by hand. That is recorded
> here because a table of ✅ is precisely where such a gap goes unnoticed, and
> because it is the same disease as E13's: something real that no count can see.
>
> **AUDIT 2026-09-25 — what this list actually delivered, checked line by line
> against the code rather than against the issue tracker.** Asked for by the
> owner: *"make sure our features are all there."* The tracker said Phase 2 was
> nearly done; the tracker was counting issues, and **six items on this list have
> no issue to count.** They are marked ⛔ below. Nothing here is a regression —
> every one of them was never filed, which is a different and quieter failure: a
> feature does not get forgotten by being broken, it gets forgotten by never
> acquiring a ticket.
>
> **Epics closed:** E7, E8, E9, E10, E11 (all 13 items), E12, E14, E15, E16,
> E17, E18 (all 15), E19, E20. **In flight:** E21, blocked on the owner's
> capture (E21-02). **Never filed:** E13. Milestone stood at 344 closed / 56
> open, and all 56 open were bugs, flakes, polish or design sittings — no epic
> item among them, which is exactly why the gap was invisible from the queue.
>
> The six, and the honest reason each one is still missing:
>
> | ⛔ | Where it is specified | Why it slipped |
> |---|---|---|
> | **Dispatch v1 (all of it)** | §5.15, epic E13, **exit criterion 5** | The plan said "file these when E11-05 and E11-09 are merged". Both merged 2026-09-08/13. No trigger fired, so nothing was filed. |
> | **Review queue pane** | §5.16 placement mode 2 | E10 shipped twelve items and this was not one of them; the attention queue (§5.8) covers *noticing*, not *arrowing through pending diffs*. |
> | ~~**Deny with feedback**~~ | §5.16 button row | ~~The wire carries `'allow' \| 'deny'` and no message. The agent is told no and never told why.~~ **SHIPPED 2026-09-28, P2-E22-02 (#973)** — see §5.16's as-built note. **The cause in this cell was wrong and the correction is the point:** the wire carried a `reason` the whole way down to `{ behavior: 'deny', message }`; no renderer surface ever supplied one. What the item actually found was worse — the stream path's default denial was `'Denied in switchboard'`, the exact wording #94 fixed, because #952 deleted `HookListener.verdict` and the fix had never been copied across. |
> | ~~**Monaco diff in the approval card**~~ | §5.16, and this list's own wording | ~~Ships as two `<pre>` panes truncated at 1500 characters.~~ **SHIPPED 2026-09-27, P2-E22-01 (#972)** — see §5.16's as-built note. One caveat recorded rather than glossed: "Monaco is lazy-loaded" is met only in the sense that matters for fail-open. `DiffPane` is a static import, so monaco-editor is in the entry chunk and evaluated at startup regardless; making it genuinely lazy is a separate and real win that this item did not take. |
> | ~~**"Approve all in this file"**~~ | §5.16 button row | ~~Approve-one and always-allow-this-session both ship; the middle rung does not.~~ **SHIPPED 2026-09-28, P2-E22-03 (#974)** — with the door back out of BOTH rungs, which is why it was M. Sizing it found that "Always allow for this session" had no revoke surface anywhere: the grant lived in `StreamPermissions.allowAllSessions`, was cleared only by `forgetSession`, and a mis-click was a one-way door until the session died. |
> | **Drag text between sessions** | §5.4 Tier 1, §5.5 Level 1 | See §5.4's as-built note: of four draggable objects, one shipped, one is moot (the terminal is gone) and two are blocked on the Phase 3 file tree. This line needs re-scoping, not just building. |
>
> **And one line that was never Phase 2's to keep:** "complete keyboard
> vocabulary … spawn / focus / archive / review / merge". Spawn, focus and close
> ship. **Archive is §5.25 and review/merge are worktree flows — all three are
> Phase 3**, so the vocabulary cannot complete here and this list should not have
> implied it could.
>
> Everything else on this list is built. The audit also found three §5.7 features
> in **no phase at all** (see §5.7's own note) and settled two open questions
> that reality had already answered (§9, OQ 1 and 9).
>
> **FILED THE SAME DAY, once the owner had read the above:** Dispatch v1 as
> **#946–#951** (E13, six items) · **#952**, deleting the PTY stack — its
> seven-week-old gate answered *"I've been using direct mode all along, I'm not
> missing the terminal at all"* · **#953**, filed as a **bug** rather than a
> feature because the audit's sharpest finding was not on the table above: the
> approval bar previews only `command` and `old_string`/`new_string`, so a
> **`Write` or `MultiEdit` shows the file path and nothing else**. Under the
> default `ask` autonomy that is a blind signature on file content, and it is the
> difference between an answer that is *less informed* than §5.16 wants and one
> that is *uninformed*.
>
> Still unfiled and awaiting a decision: the review queue pane, Monaco in the
> approval card, approve-all-in-this-file, deny-with-feedback, and the §5.4 Tier 1
> re-scope.
>
> **DECIDED 2026-09-26 — the audit's table is now empty, and all five went in one
> owner scope call.** Three into Phase 2 as the new epic **E22** (#972 Monaco diff
> in the approval card · #973 deny with feedback · #974 approve-all-in-this-file,
> which also picks up a revoke surface for standing grants after sizing found that
> "always allow for this session" has none). **The review queue pane goes to
> Phase 3**, with the floating approval window §5.16 already recommended deferring
> and with the cross-session review dashboard it shares plumbing with: §5.8's
> attention queue covers *noticing* a pending approval, which is the part that
> bears on exit criterion 3, and the pane is a whole new surface. **§5.4's Tier 1
> drag line is re-scoped in the docs rather than built** — see §5.4's as-built
> note, now updated with where each of the four objects went.
>
> **One correction the sizing pass produced, and it matters more than the item it
> came from:** the row above says deny-with-feedback slipped because *"the wire
> carries `'allow' | 'deny'` and no message."* **It does carry one.** `reason` is
> threaded from `preload` through `StreamPermissions.decide` into
> `{ behavior: 'deny', message }`, and the hook path has `verdict(decision,
> reason?)`. No renderer surface ever passes it. The gap was real; its stated cause
> was not. An audit that reads sections against code still has to read the code on
> **both** sides of a wire before it names a cause — **size against the code, never
> against the note describing it.**

- Session Bus MCP server + `list/get/send/publish` tools
- @-references in prompt composer
- ~~Drag-and-drop: text + files between sessions~~ — **RE-SCOPED OUT of Phase 2,
  2026-09-26.** Of §5.4 Tier 1's four objects: the last-response chip shipped as
  the context chip (#799), the terminal selection is **dropped** (no terminal
  since #873), and the file drag and the diff-hunk drag are **Phase 3**, each with
  the surface it needs. §5.5 Level 1 goes with them. See §5.4's as-built note.
- Context transfer: context chips + summary handoff (Level 2); `get_session_context` bus tool
- Pop-out session subwindows (orchestrator-owned)
- Context transfer Level 3 (fork-session adoption) behind experimental flag
- Attention-driven layout: auto-minimize on submit, attention queue + hotkey, layout
  modes, idle collapse, urgency strip, presentation ladder w/ auto-hide + policy
  setting, pinning contract, focus-stealing policy, delayed urgency reset,
  composed focus mode (§5.8 research-v2 additions)
- Multi-monitor: pop-out to any display, geometry persistence w/ display
  fingerprints, startup + runtime rescue policy, reconnect offer
- Persistent groups as containers + repo auto-grouping (§7); focus-state
  persistence (§5.25)
- Command palette + complete keyboard vocabulary for session lifecycle
  (spawn / focus / archive / review / merge — Claude Squad proves table-stakes)
- Feed view v1: themed rendering, verbosity presets, collapsible tool calls/diffs
- Notifications v2: rules engine, per-session sounds, actionable Allow/Deny toasts,
  phone push, TTS announcements
- Event feed v2: inline actions, filters, severity tiers, full event catalog
- Identity v2: task labels, git context line, autonomy badge, plan-as-progress
  chip (§5.11) — plus **auto task labels** from the CLI's own `ai-title`
  (E7-06, added 2026-07-30)
- Status bar: Anthropic service health polling + local corroboration
- Dispatch v1: role templates (Reviewer/Doc Writer/PR Author), manual dispatch,
  clean-room + briefed context policies, round-trip results, lineage nesting
- Approval surfaces v1: PreToolUse interception spike, approval cards w/ Monaco
  diffs, session-flip mode, review queue pane, deny-with-feedback
  — *(2026-09-26: interception + session-flip shipped in E10; the Monaco diff,
  deny-with-feedback and approve-all-in-this-file are **E22**, #972–#974; the
  **review queue pane moved to Phase 3** with the floating approval window.)*
- Document viewer v1 (§5.30, added 2026-07-30): rendered markdown with a source
  toggle, a tab per file (the peek slot + pin shipped here and were **removed**
  by owner decision on 2026-08-15, #530), viewer-in-its-own-window, the shared
  markdown renderer, and the `fs.read` capability (epic E16)
- Session find (§5.31, added 2026-07-30): Ctrl+F over a session — transcript
  search engine in main, one find bar over per-panel providers, terminal
  scrollback search, grouped results (epic E17)

*(Moved to Phase 3, 2026-07-21 plan reconciliation — Phase 2 was overfull and
these three lean on Phase 3 surfaces: watcher windows + undercard tray; tray
mode + session archive v1; fleet snapshots + layout DSL.)*

**Phase 3 — the IDE** 🚧 **CURRENT — milestone opened 2026-09-28; scope in
`docs/plans/06-phase-3-ide.md` (epics E23–E38)**

> **SPEC'D AND FILED 2026-12-25 AS E45 (epic #2246): the simpler session model (§5.40).** One
> Operator above every project, one standing PM per project, the work under
> each PM, and plain sessions on the side. It removes the job form, the PM
> switch, session groups, project groups and worktree boxes, and adds a
> workspace for each project. §5.40 part M has a suggested split for `/pm` and
> the one thing to plan around: the change of model reaches the user in one
> release, with its migration. The steps are in `docs/plans/06-phase-3-ide.md`
> under E45. Nothing is built.

> **SCOPED 2026-09-28 at the Phase 2 cut.** This list is still the authoritative
> feature source; what the plan file adds is the epic breakdown, the dependency
> order, and **the 45 issues swept in from Phase 2**, which are raw material, not
> planned work items — per `00-process.md`, items are filed just-in-time.
>
> **Three things this phase now owns that this list does not name**, all arriving
> from the sweep rather than from §8:
>
> - **E21 responsiveness, carried forward** (#904, #716, #740, #719, #743, #744,
>   #697 — labelled `perf`). Not an exit criterion in Phase 2 and blocked on the
>   owner's laptop capture, so it moved rather than held the cut. **#719 —
>   switchboard.exe pegging the laptop CPU — is the most severe open issue in the
>   repo** and is evidence-blocked, not effort-blocked.
> - **The trust boundary on injected context** (#832, #830). One session's output
>   can steer *another* session's file attachments, because an `@word` inside
>   injected context resolves against the receiving session. Filed as a bug; it
>   is the signature feature (§5.4/§5.5 context transfer) with a forgery hole in
>   it, and it has no Phase 3 parent on this list.
> - **Onboarding and the manual** (#966 first-run tutorial, #965 the HTML manual
>   audit). #965 **contradicts a Phase 4 planning note** that deliberately dated
>   the manual build late; the note's reasoning still holds (auditing 116
>   untested features is auditing what nobody has used), but a filed issue
>   outranks a note. Sequencing is the owner's call — see #965's own comment.
>
> **Also promoted by the sweep, and worth naming because the owner reported it
> himself:** #521, *"no discoverable way to open a file — I expected a Files
> tab."* That is the gateway to this phase's largest epic; three document-viewer
> bugs (#504, #506, #508) and one of §5.4's two surviving draggables sit behind it.

- Watcher windows for subagents, undercard tray + attention bubbling
  (§5.6, §5.24) — moved from Phase 2 (2026-07-21)
- Tray mode + session archive v1 (§5.25) — moved from Phase 2 (2026-07-21)
- Fleet snapshots + layout DSL v1 (§7): save/restore named fleets, restore
  confirm gate (§5.25, OQ #14) — moved from Phase 2 (2026-07-21)
- Worktree create/merge-back flows with review step
- Cross-session same-repo conflict warnings
- Document viewer v2 (§5.30, added 2026-07-30): ~~the **Files** tab + file tree
  (§5.7)~~ — **the tab and the tree shipped in Phase 2 on 2026-09-30 (#521
  layer 2, §5.35)**, pulled forward by an owner request while dogfooding; what
  remains of this bullet is the **VCS decorations** on its rows, the full
  file-type dispatch (code / image / JSON / CSV / binary card), live re-render
  follow-tail for append-shaped files, and viewer restore across relaunch —
  still planned together because they are the same surface
- Usage tracking (§5.13): per-session usage chips, plan-usage meter,
  burn-rate/rate-limit events — **first-party and native**; the ClaudeMon
  shared-library framing was dropped 2026-07-29 (OQ #8 closed)
- Cross-session review dashboard (all pending diffs, ranked by readiness)
- Dispatch v2: `spawn_session` bus tool (agent-initiated), rules-engine auto-dispatch
  (on done + tests pass → clean-room review), bounded fix/re-review loops
- Capability Inspector (§5.19): per-session skills/agents view, drag-to-copy across
  sessions with provenance-aware semantics
- Headless task panes (stream-json fire-and-forget queue)
- Checkpoint & rollback v1 (§5.28): auto-checkpoint per turn, Feed-anchored
  restore chips, reversible rollback
- Mission-control dashboard (promoted from backlog — research v2: Cursor 2.0 /
  GitHub mission control / Antigravity Manager made fleet dashboards the
  category standard; composes sessions rail + usage bars + attention queue +
  review dashboard)
- *(Added 2026-11-02, undecided: seven candidates from the Orca comparison,
  #1540–#1546, epic E41 in plan 06. Each is `needs-discussion`; none has passed
  a design sitting. See `docs/competitive-review-orca-2026-11-02.md`.)*

**Phase 4 — the ecosystem**
- ~~Codex / Gemini / Aider adapters (PTY + whatever structure they expose)~~
  ~~Generic adapter (host any CLI)~~ **PULLED FORWARD into Phase 3 as E40
  (owner, 2026-10-15), reshaped:** one ACP engine instead of per-vendor PTY
  adapters (there is no PTY since #952), Codex first. Aider has no ACP entry
  and is not in E40. See `docs/plans/e40-multi-ai-design.md`.
- API-key auth mode per session (env injection + OS credential store; real-dollar
  cost display on usage chips)
- ~~MCP Manager pane~~ **PULLED FORWARD into Phase 2 (owner, 2026-08-16:
  "that's a tool we're going to need fairly quickly here"), invoking this
  item's own escape hatch. Shipped read-only as #632; add/remove/approval is
  its follow-up.** Session controls strip (§5.17) stays here, and is #633.

  Two contract corrections found while building it, recorded because §5.17
  describes this surface and one of them contradicts a sibling section:
  **`claude mcp` has no `--json` output** (`list` and `get` take no options at
  all — the `--json` in §5.18 is `claude plugin`'s and does not generalise),
  and **no `claude mcp` subcommand enables or disables a server** — a project
  server's approval lives in the `enabledMcpjsonServers` /
  `disabledMcpjsonServers` settings keys with no SUBCOMMAND path to them.
  §5.17's "read the real config files; mutate via the real CLI" was already the
  right instruction; the first correction is why.

  **Corrected 2026-08-27 (#721):** the second one used to read "it has no
  enable/disable verb", which was a claim about the whole CLI drawn from a probe
  of one surface. The stream-json control protocol has `mcp_toggle`,
  `mcp_reconnect` and `mcp_status`. Both #632 and #714 shipped believing
  otherwise; nothing they built is wrong, but the reasoning behind
  "hand it off instead" is narrower than it was written to be.
- Plugin & Marketplace Manager, cross-session (§5.18) — company-marketplace
  workflow is a primary use case
- Session templates ("spawn reviewer session pointed at this diff")
- Theme editor GUI, user theme import/export, preset gallery; language switcher +
  first non-English locales (§5.20–5.21 architecture already in place from Phase 1)
- Plugin API alpha (§5.23): utilityProcess plugin host, Tier-1 sandboxed panels,
  experimental namespace opened to a small trusted group (Raycast alpha pattern);
  public registry only if/when real third-party demand exists
- Mobile companion (§5.27): remote WebSocket API + QR pairing + LAN PWA
  (attention queue, approvals, sessions rail, feed); Tailscale recipe for remote
- Polish, packaging (installer/dmg/AppImage), maybe public release

## 9. Open Questions

1. ~~Prompt composer vs typing directly in the terminal~~ — **RESOLVED by events,
   not by a decision, and closed in the 2026-09-25 audit.** The question was
   whether the composer duplicates the CLI's own input line and should therefore be
   optional per session. It stopped being a question when the terminal left: the
   owner's 2026-08-20 call (*"we're not using terminals anymore within the app"*)
   and #873's removal of the tab mean **the composer is the only input line there
   is**, on every session. It forwards to the stream-json pipe (§6 amendment
   2026-08-01) and the "optional per session" proposal is moot — there is no second
   place to type. The composer was validated in Phase 2 exactly as this asked, just
   by becoming the only answer rather than by winning a comparison.
2. ~~Hook injection etiquette~~ — **RESOLVED** (Spike 01 / S-02, CLI 2.1.215):
   `claude --settings <abs-file-path>` at spawn. Hooks fire, merge with
   user/project settings is additive (both sources' hooks run for the same
   events), target project's `.claude/` untouched (hash-verified). Caveats:
   invalid settings files are silently ignored (validate before spawn); hook
   commands run under Git Bash on Windows. `spike/findings/s-02-settings-injection.md`.
3. **Transcript format stability.** JSONL transcript schema is not a public contract;
   parser must be defensive (owner's monitor app has experience here). Applies double
   to context-transfer Level 3, which also depends on transcript *storage layout*
   (per-project dir slugs) — verify per Claude Code release. *Update (research
   v2)*: defensive patterns now specified in §5.26 (tolerant reader + round-trip
   drift detector); drift is a named accepted risk with a monthly maintenance
   budget. Still open: whether Anthropic ever versions the schema
   (anthropics/claude-code#53516). *Spike 01 / S-04 verdict (2.1.215):
   mechanism **GO** — discovery ~4s post-spawn (transcript created on first
   prompt, not spawn), tail lag median 268ms, tolerant reader survives garbage
   + six undocumented entry types; drift is real (Task→Agent tool rename
   observed same version), so the §5.26 posture stands. Transcript has no
   terminal done-marker — status authority is hooks (S-06).
   `spike/findings/s-04-transcript-tailing.md`.*
4. **Auto-accept sibling messages** default: off. What granularity of trust
   (per-pair? per-workspace?) once pipelines get real use?
5. ~~Watcher fidelity~~ — **RESOLVED** (Spike 01 / S-05, CLI 2.1.215): full
   live subagent visibility. Subagent transcripts are separate nested files
   (`<session>/subagents/agent-<id>.jsonl` + `meta.json` sidecar with
   agentType/description/toolUseId/spawnDepth); ~160ms tail lag; no
   interleaving problem (separate files); completion via parent tool_result.
   Layout is undocumented internals — same drift posture as OQ #3.
   `spike/findings/s-05-sidechain-visibility.md`.
6. **Name check.** "switchboard.ai" collision scan before any public release
   (fine for a private project regardless).
7. ~~Resume across app restarts~~ — **RESOLVED** (§5.25): resume-on-focus
   default; full workspace renders suspended, sessions relaunch on touch.
   Options: resume-all | ask-per-session.
8. ~~ClaudeMon integration shape~~ — **CLOSED 2026-07-29: not doing it.** The
   question was shared library vs sidecar vs full merge. Owner's call: drop the
   integration for now — switchboard.ai builds its own usage tracking natively
   (§5.13), and ClaudeMon stays a separate standalone product. A partial
   architecture read informed the close: ClaudeMon is .NET 10, so "shared
   library" was never on the table, and its usage engine is ~250 lines of JSON
   parsing plus a pricing table — cheaper to port than to host. Recorded as a
   possible future addition in §10. **Reversal trigger:** wanting ClaudeMon's
   authoritative quota data (it reads OAuth credentials and calls
   `api.anthropic.com/api/oauth/usage` — actual plan headroom, not an estimate)
   rather than duplicating that capability here. Nothing else; and note the
   parsing knowledge is captured in §5.13, so no future decision depends on
   re-reading its source.
9. **Merge-conflict endgame.** When 7-8 session branches land against the same main:
   auto-rebase queue? conflicts as attention-queue items? punt to terminal? TWO
   adversarially-verified research passes (2026-07-18) found no precedent anywhere
   — including merge-queue/merge-train/stacked-diff tooling as applied to a local
   single-dev fleet. Reclassified: requires an EMPIRICAL SPIKE (run 7-8 real agent
   branches against one main; design from what breaks), not more literature search.
   **MOVED TO PHASE 3 in the 2026-09-25 audit.** `03-later-phases.md` had it as
   "an empirical spike embedded in Phase 2", gated on *"once parallel worktree use
   is real"* — and worktree flows are themselves Phase 3, so the gate could never
   open inside Phase 2 and the spike never ran. It is not late; it was
   mis-sequenced. Schedule it WITH the worktree create/merge-back flows, since
   those are what make 7-8 real branches exist to experiment on.
10. ~~PreToolUse decision semantics~~ — **RESOLVED** (Spike 01 / S-03, CLI
    2.1.215): **Approval surfaces use the HOOK PATH.** allow/deny/ask all work
    end-to-end (headless + interactive TUI, observed); deny carries a feedback
    message the model sees verbatim; "don't ask again" is NOT expressible in
    hook output — switchboard implements it in its own layer (strictly more
    flexible than the TUI's session-scoped option, which stays reachable via
    keystroke fallback). Timeout budget: ~600s default (undocumented — set the
    hook `timeout` field explicitly); 90s human hold verified; hook hang →
    the normal TUI prompt engages cleanly at budget expiry; dead listener
    fails open instantly. `spike/findings/s-03-hook-roundtrip.md`.
11. **Tray-mode platform behavior.** Windows tray vs macOS dock/menu-bar vs Linux
    appindicator differ meaningfully; also decide default close-button behavior
    (quit vs minimize-to-tray) per platform convention.
12. **Mobile approval security.** Approving agent actions from a phone raises the
    stakes of device pairing: token lifetime, re-auth for dangerous capabilities
    (e.g. approve-all), and whether approval-from-phone should be scoped
    (allow/deny only, no "always allow") until the device is marked trusted.
    §5.29 sets the transport-security floor (Origin allowlist, pairing tokens,
    TLS, default-deny); this question covers the policy layer above it.
13. **Plan-chip extraction stability.** Can TodoWrite/plan state be reliably
    extracted from the JSONL transcript across CLI versions to power the §5.11
    plan-as-progress chip? Same defensive posture as OQ #3; degrade to the
    static task label when extraction fails. *Spike 01 / S-05 evidence
    (2.1.215): viable — TodoWrite tool_use entries carry the full todo array;
    live status transitions observed (in_progress→completed). Cross-version
    stability remains the open half; degrade path unchanged.*
14. **Fleet-restore confirm semantics.** One fleet-level "relaunch N agents?"
    confirm vs per-session gates (Zellij is per-pane): per-session is safer,
    batch keeps the two-gesture rule at 12 sessions. Where is the line?
15. **Snapshots vs layout DSL.** One mechanism (snapshots serialize to the
    hand-editable DSL format) or two (opaque snapshots + authored layouts)?
    Unifying is elegant but makes the snapshot format a public contract (§7).
16. **Cross-provider handoff fidelity (§5.5).** How well does a briefed
    continuation actually perform vs. the same task uninterrupted — and which
    generator rung (mechanical JSONL extraction vs. target-model self-briefing)
    is good enough in practice? Also verify Codex/Gemini CLIs cleanly accept a
    long opening prompt or file reference at spawn. Needs an empirical test once
    a second adapter exists (Phase 2+); until then the feature is design-only.

## 10. Ideas Backlog (unscheduled, from brainstorm 2026-07-18)

- ~~Auto-checkpoint & rollback~~ — **PROMOTED** to core (§5.28), with turn-anchored
  restore chips and the reversible-rollback requirement.
- **Broadcast prompts**: one prompt → N selected sessions ("update deps everywhere").
- **Prompt queues**: queue multiple prompts per session; execute serially.
- **Pipelines**: on A `done` → generate handoff → inject into B with a prompt
  template. Builds directly on context-transfer plumbing.
- **Scheduled sessions**: cron-spawned sessions (nightly digest agent gets a home).
- **Global transcript search**: full-text/semantic search across all sessions ever.
  *(2026-07-30: no longer a from-scratch item. §5.31's per-session find puts the
  search engine in main scanning transcript files with **scope as a parameter**,
  so this becomes a wider scope plus its own result surface — which session a hit
  belongs to, and jump-and-focus into it. That surface is the real remaining
  work; the searching is not.)*
- ~~Mission-control dashboard~~ — **PROMOTED** to Phase 3 core (research v2:
  Cursor 2.0, GitHub mission control, and Antigravity Manager made fleet
  dashboards the category standard).
- **ClaudeMon integration** (added 2026-07-29, OQ #8 closed against it) — owner's
  standalone .NET 10 usage monitor. **Explicitly not wanted now**; switchboard.ai
  tracks usage natively (§5.13) and ClaudeMon stays its own product. The one thing
  it has that we would not otherwise build: it reads the OAuth credentials and
  calls `api.anthropic.com/api/oauth/usage` for **authoritative plan headroom**
  rather than an estimate — which on a subscription is the number that actually
  matters, since you are rate-limited rather than billed per token. If that is
  ever wanted, the shape to consider is a sidecar or a first-party usage pane
  extension (§5.23), NOT a shared library — .NET cannot be linked into the
  Electron process. Carries a §5.29 credential-handling cost either way, which
  is its own decision and the main reason it is not free.
- **Session health**: stall detection (no output N min), crash auto-restart w/ --resume.
- **Voice input**: dictate prompts via local Whisper (converges with owner's
  dictation-app project idea); TTS voice announcements already in Notifications v2.
- **Session templates / quick-launch palette**: folder + provider + autonomy profile
  + startup prompt as a saved template. (Partially promoted: role templates now core
  to Dispatch, §5.15.)
- **Snippet library**: reusable prompt templates with variables, cross-session.
- **Multi-repo status board**: at-a-glance diffs/tests state across all sessions.
- **Cross-session search scoping** (VS Code multi-root pattern): global transcript
  search grouped by session with `@session/` scoping syntax.
- **Locked panes** (VS Code locked editor groups): a pane refuses new content unless
  explicitly moved there — keeps a pinned session view from being hijacked.
- **Linked-pane groups** (Bloomberg Launchpad): selecting a session switches its
  git/diff/feed panes together as one linked unit.
- ~~Named, shareable layouts~~ — **PROMOTED** to core (§7 fleet snapshots &
  layout DSL).
- **Topology-aware layout auto-switching** (§7): apply the matching named layout
  when a known monitor configuration is detected. (v1 ships fingerprints + rescue;
  auto-switching can follow.)
- **Agent-teams forward-compat**: Claude Code's experimental agent teams (lead
  session + teammates, shared task list, mailbox messaging) parallels the Session
  Bus — track the feature; consider rendering an agent team as a session group.
- **Session-count limit w/ agent-aware eviction** (research v2: IntelliJ tab-limit
  + close-unchanged/close-unused policies): optional cap; eviction = archive
  (resurrectable), NEVER kill; never evicts running or pinned sessions. Open:
  the right eviction ranking (idle-and-reviewed first? least-recently-attended?)
  — IDE policies key on file modification, which has no live-agent analogue.
- ~~Peek slot~~ (IntelliJ preview-tab) — promoted to core for documents (§5.30,
  2026-07-30), shipped in P2-E16-03, and **removed again by owner decision on
  2026-08-15** (#530, §5.30): every file now opens its own tab. This is the
  entry's most useful state, because it is the only one with evidence in it:
  the ergonomic was built, used, and rejected in use — a surface that silently
  replaces what you were reading costs more than the tabs it saves. The
  original idea — a peek slot for glancing at archived/background *sessions*
  without opening N cards — was unscheduled pending exactly this proof, and now
  has its answer. **Do not revive it for sessions on the strength of the IDE
  precedent alone**; a session is heavier than a document, and the lighter case
  already failed.
- **Mermaid diagram rendering in the document viewer** (§5.30, deferred
  2026-07-30): agents emit ```mermaid constantly and v1 renders it as a labeled
  code fence. Cost that kept it out: a ~megabyte dependency plus an
  untrusted-text-to-SVG path needing its own sanitizer review — a real piece of
  security work, not a flag flip. Promote when reading the fence actually annoys
  someone.
- **Rendered-markdown diff** (§5.30, 2026-07-30): view a doc's HEAD-vs-working
  change as rendered prose rather than a source diff. The Changes tab owns diffs
  today; this is a presentation of the same data and should not fork the pipeline.
- **Unified attachment spectrum** (IntelliJ's five tool-window view modes): one
  per-surface mode selector — docked / auto-hide / overlay / float / own-window —
  applied uniformly to session panes, watchers, queue, and feed instead of
  bespoke placement logic per surface.
- **Named marks** (i3): tag a session with a hotkey-jumpable name; complements
  Ctrl+1..9 at high session counts.
- **Color-group pane linking** (thinkorswim clipboard-color groups): link a
  session card, watcher, diff pane, and search view into a color group —
  selecting a session in one linked surface retargets the others. Revisit once
  multiple independent session-targeting surfaces ship.
- **Best-of-N dispatch with compare-and-pick** (research v2: Cursor runs up to 8
  parallel agents on one prompt in worktrees): broadcast one prompt to N worktree
  sessions, compare in the review dashboard, keep the winner. Strictly opt-in —
  fails the calm check as a default, and attention ROI is unproven at
  subscription rate limits (8 attempts drain a 5-hour window). The compare-UX is
  the unresearched hard part (no surviving claims on how users pick a winner).
- **Artifact commenting** (Antigravity): leave feedback on an agent's plan/todo
  artifact; feedback injects WITHOUT halting execution (composes with §5.4
  delivery policy and the §5.11 plan-as-progress chip).
- **Steer-from-review-surface** (GitHub mission-control pattern): type a steering
  message directly from an approval card / review-dashboard row, routed to that
  session's composer / input route. §5.16 deny-with-feedback already covers the
  denial case; this is the affirmative-guidance sibling.
- **Remote-host sessions** (VS Code Remote model): sessions running on a dev
  server/VPS over SSH, controlled from the local app. Big lift; noted as the
  only "other platform" worth future thought — the 3-OS desktop scope itself is
  closed (§6).

## 11. Prior Art / Competitive Positioning (deep-research verified 2026-07-18)

The category is crowded: awesome-agent-orchestrators catalogs **79 parallel-agent
runners** (incl. abandoned hobby projects). Commodity features that earn ZERO
differentiation: multi-session management, per-session worktree isolation, desktop
notifications, per-session diff review. Do them well, but don't lead with them.

- **Crystal (stravu)** — Electron, worktrees, Monaco editable diffs, squash-rebase,
  3-type notifications (input-required / completed-unreviewed / error), session
  templates. **Deprecated Feb 2026 → successor "Nimbalyst"** (same model).
  **Nimbalyst update (plugin research 2026-07-18):** MIT open source, ships a live
  Extension Marketplace (HTML/JS sandboxed-webview extensions, hot-reload dev kit),
  an "EditorHost" contract its own built-in editors dogfood, and a pluggable agent
  harness. Raises the category bar: free + open + extensible. "Has a plugin
  system" is therefore NOT a switchboard.ai differentiator (see §5.23).
- **Claude Squad** — 8.1k★ Go TUI, tmux + worktrees, complete keyboard vocabulary
  (n/N/D/Enter/r/s/c). No native Windows (requires WSL) — interaction model
  transfers, architecture doesn't.
- **Conductor** — Mac-only; "workspace" per task; review is explicitly one
  workspace at a time (claimed cross-workspace Checks aggregation was REFUTED 0-3
  in verification — nobody aggregates review today).
- **octomux** (~17★) — unified permission inbox ("reply once, agents keep going"),
  live monitor grid. Advertised, not battle-tested.
- **parallel-code** (855★) — diff viewer w/ inline review comments, one-click merge.
- **Claude Code agent teams (Anthropic, experimental)** — lead session + teammates
  w/ shared task list and mailbox messaging (CLAUDE_CODE_EXPERIMENTAL_AGENT_TEAMS=1).
  Display layer: in-terminal panel or split panes requiring tmux/iTerm2 — split
  panes explicitly unsupported in VS Code's terminal, Windows Terminal, Ghostty.
  **First-party tooling leaves the cross-platform GUI gap open — especially on
  Windows.** Risk: Anthropic could close this gap at any time.
- **VS Code** — terminal architecture (xterm.js + node-pty + ConPTY) and multi-root
  workspace ergonomics we borrow.

**v2 research addendum (2026-07-18, three verified passes):**

- **The category converged on our premise.** Cursor 2.0 made an agents/plans
  sidebar its primary interface; GitHub shipped "mission control" (Oct 2025) —
  one centralized view to assign/steer/track coding-agent tasks; Google
  Antigravity ships a dedicated Manager surface for spawning/observing many
  async agents; the Copilot app tracks sessions grouped by repo. Agent-fleet
  dashboards are now table-stakes: validation of the vision, and pressure —
  the differentiators list below is what still holds.
- **Zed's documented external-agent ceiling validates P7 and Claude-first.**
  For agents Zed doesn't own, checkpoints, thread restore, and token display
  "depend on the agent integration," and steering is Zed-Agent-only — Zed
  cannot detect turn boundaries for external agents. Our transcript+hooks
  channel is exactly what an editor-first host lacks; that is the moat.
  Corollary design rule: never build a feature that requires turn-boundary
  detection from the generic adapter.
- **Commodity confirmations**: worktree isolation at spawn (Cursor, Antigravity,
  Copilot app), autonomy dials (Copilot Interactive/Plan/Autopilot), aggregated
  multi-file review, completion notifications, and per-session usage-on-drilldown
  are all shipped by the majors — reinforcing "do well, don't lead with." Our
  sessions-rail share-of-window usage bars and cross-session review dashboard
  remain verified-absent elsewhere. Windsurf's own docs warning that concurrent
  Cascades racing on one file corrupts edits independently validates §5.7's
  cross-session conflict warnings.
- **Windsurf/Cascade is being absorbed into Cognition** (docs redirect to
  devin.ai; rebranding toward Devin Desktop) — treat Cascade citations as
  in-flux.
- **Platform scope closed with numbers** (§6): Electron targets exactly the
  three desktop OSes; SO 2024 shares Windows 59.2%/47.6%, macOS 31.8%,
  Ubuntu 27.7%+distros. No competitor ships beyond Win/Mac/Linux.

**Verified-open differentiators** (absent from all verified competitors):
1. Persistent prioritized attention queue (vs fire-and-forget notifications)
2. Cross-session review dashboard (vs one-at-a-time review)
3. Inter-session context transfer / drag-and-drop (no precedent found in any category)
4. Session identity kit (colors/icons/task labels — Bloomberg/browser pattern absent here)
5. First-class Windows support (tmux-based competitors excluded by construction)

Research gaps (updated 2026-07-18): checkpoint/rollback is now ANSWERED — Zed
and Cascade ship it; adopted as §5.28. User sentiment on fleet overwhelm/trust
and the merge-conflict endgame remain EMPTY after two adversarially-verified
passes — zero public claims survived either time. Both reclassified from
"research further" to "requires primary research": user interviews / opt-in
local telemetry for sentiment (does anyone actually run 5+ sessions? where does
trust break?), and an empirical spike for the merge endgame (OQ #9). The
verifiers also killed several plausible-sounding claims in this domain —
treat confident secondhand specifics about parallel-agent usage with suspicion.
