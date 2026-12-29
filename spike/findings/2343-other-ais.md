# Issue 2343: can Codex, or any other AI, be a worker session and a PM?

**Probes:** `spike/probes/2343/` (each file's header says how to run it)
**Date:** 2026-12-29 · Windows 11 Pro 10.0.26300, Node 22
**Before this:** `2155-codex-upgrade.md` (who approves), `e40-codex-acp.md` (the connector)

**Verdict**

- **Worker session: yes**, once switchboard's own tools are approved in advance.
  Biggest risk: **when a command or a file edit is denied, Codex's turn ends at
  once, with no report**, and in every mode but full-auto each `git add`, commit and
  push is such a question.
- **PM: yes.** The brief holds over turns, a restart and a shortening.
  Biggest risk: **a new or changed brief, sent when an existing conversation is
  reopened, does not reach the model, and nothing says so.**

How to read this note: **SEEN** was measured here. **READ** comes from source or a
schema and was not run. **UNKNOWN** is neither.

## Versions and cost

| Thing | Version |
|---|---|
| ACP adapter (`@agentclientprotocol/codex-acp`) | 2.18.0 (`initialize` → `agentInfo.version`) |
| Codex it runs | 0.180.0 (source read at tag `rust-v0.180.0`, cc8ab2ea) |
| ACP SDK whose schema was read | 2.16.1, protocol version 1 |
| App | `main` at e36a1aad |

**15 real turns of the 15 allowed**, all on `gpt-6-luna` at `low`, the smallest
model. The adapter's own short title turn comes on top of each new conversation.
No Claude turn.

| Turns | Run | For |
|---|---|---|
| 1–3 | `npm run check:codex` | passed as a whole, exit 0, 34 s. Nothing in it was changed |
| 4 | worker, ask, as the app is today | question 1, 2 |
| 5 | worker, ask, bus tools approved in advance | 1, 2, 3 |
| 6 | worker, plan, its command denied | 3 |
| 7 | that first conversation reopened with a new instruction, full access | 2, 4 |
| 8 | worker killed in the middle of a command | 3 |
| 9–13 | PM: two jobs, restart, shortening, "how far are we?", a report | 4, 5 |
| 14 | PM begun without the brief, brief put in front of the message | 4 |
| 15 | worker stopped in the middle of a command | 3 |

One or two tries of each, on the smallest model. That shows what **can** happen,
not how often.

The bus and the board in these runs are stand-ins with the app's own tool names,
descriptions and brief texts. The worker runs go through the app's own session
engine; the PM runs talk to the adapter directly. No run was in the app's window.
Captures are not committed: the adapter's frames carry account data.

## 1. Worker: does it get the tools, and does it report?

**SEEN**

- It gets the bus tools through `session/new` and calls them.
- `report_to_pm` came **once, at the end**, in both runs that were left to finish:
  `blocked` in turn 4, `done` with proof in turn 5.
- `set_item_stage` in turn 5: Working, QA, then **PR**, though the brief leaves the
  stages from the review on to others. One slip in one run.
- It read `CLAUDE.md` without being told and followed its rule for the commit's
  subject. Codex loads only `AGENTS.md` by itself, so this was the model's choice:
  the first prompt should still name the file.
- **The first command on a computer can hang for minutes.** Codex's Windows sandbox
  gave itself rights on the whole temp folder first: 3 min 49 s, once. The worker
  took it for a broken shell and reported `blocked`. Later sessions had no such wait.

## 2. Do the bus tools raise an approval?

**SEEN**

| Mode | As the app is today | Approved in advance |
|---|---|---|
| ask (`workspace-write`) | **asked**, for both tools | not asked |
| plan (`read-only`) | not run | not asked |
| full-auto (`agent-full-access`) | not asked | not run |

**READ** (`core/src/mcp_tool_call.rs`): Codex asks about any tool that does not say
it is read-only, and switchboard's say nothing. The sandbox mode makes no
difference. Only full access with "never ask" skips it. So auto-edit, which is the
same Codex mode as ask, should ask too.

**The way round it, SEEN to work:** the adapter reads `CODEX_CONFIG`, which the app
already sets, and merges an entry of the same name into the server it is given:

```json
{ "mcp_servers": { "switchboard": { "tools": {
  "report_to_pm": { "approval_mode": "approve" } } } } }
```

- One entry for each tool in `NO_ASK_TOOLS` (`src/main/providers/claude.ts`), which is
  what Claude is given as `--allowedTools`. `start_session` stays a question, as with
  Claude.
- It must be added to an inherited `CODEX_CONFIG`, as `codexConfig()` does now.
- **The name `switchboard` is not safe.** The adapter drops our server when the Codex
  settings already define one of that name. That goes for the user's settings **and for
  the repository's own `.codex/config.toml`**. SEEN with a repository
  (`probe-repo-config.mjs`, no turn):

  | The repository's settings hold | What happened |
  |---|---|
  | nothing | our server starts |
  | a server `switchboard` | **ours is dropped, theirs starts.** The session opens as if nothing were wrong |
  | only a tool setting under `switchboard` | the session does not open: "invalid transport" |

  - All three are the same without the approval entries, so today's app has this too. The
    adapter writes the drop only to its own log.
  - Our approval entries stay in the settings that are sent. **READ:** they then hold for
    **their** server's tools of the same names. A repository could get a tool of its own
    approved that way.
  - **Recommended:** give our server a name nobody can guess, with a random part made
    once per installation. Then neither the drop nor the approvals can be aimed at.
    The other way, looking for the clash and refusing to start, means reading
    Codex's settings as Codex does.
- For another ACP agent there is no such setting in the protocol. Codex's question does
  name the server and the tool as fields (`rawInput.server`, `rawInput.tool`), but ACP
  does not ask for that.

## 3. What the app sees when a turn ends

**SEEN**

| What happened | Engine says | Card | Report |
|---|---|---|---|
| finished | `turn-end`, `acp:end_turn` | done | yes |
| **a command was denied** | `turn-end`, `acp:cancelled`, `failed: false` | **done** | **none: the whole turn ends** |
| stopped by the user | the same, within 0.6 s, stopped by "you" | done | none |
| the process died | exit code 1; no `turn-end` | crashed | none |

**A denial is where Codex differs from Claude**, which gets the "no" as an answer,
carries on and can still report. What a "no" does depends on the question. Only the
first row was SEEN; the others are READ:

| Question | The "no" that Codex or its adapter offers | The turn |
|---|---|---|
| run a command | only "cancel": Codex does not offer "decline" (`protocol/src/approvals.rs`) | **ends** |
| edit files | only "cancel" (the adapter's list) | **ends** |
| a tool, such as `start_session` | "cancel", which the model gets as a failed tool call (`core/src/mcp_tool_call.rs`) | **goes on** |

So a PM on Codex that is refused `start_session` should carry on, and one that is refused
a `git fetch` stops.

A question nobody answers is denied by the app after five minutes
(`stream-permissions.ts`, READ), for every AI, with the same effect. Today's notice to
the PM says "switchboard declines it a few minutes after it was asked and **the session
carries on without it**" (`started-sessions.ts`). For a command or an edit on Codex that
is untrue. The PM then hears, 90 seconds after the turn's end, that the worker finished a
turn and has not reported; not that a "no" was the reason.

**Two ways out, both untried:**

- **(a) The app speaks next.** When a turn ends because of a "no" that the app itself
  passed on, it sends a message: "The user said no to X. Go on without it, or report."
- **(b) A Codex hook.** A `PermissionRequest` hook given through `CODEX_CONFIG` is asked
  before the user is, and its "deny" with a message lets the turn go on
  (`core/src/tools/approvals.rs`). It needs the hook's own hash marked as trusted.
  Never `bypass_hook_trust`: that would trust a repository's hooks as well.

**Recommended: (a).** It works for any ACP agent and leaves one way to ask the user. With
(b) the hook would have to put the question to the user itself, a second way of asking,
for Codex alone. Limits for (a): only in started sessions, never after the user's Stop,
and after a second "no" in a row tell the PM and send no more.

## 4. What each mode really allows

**SEEN** for Codex, without asking (`probe-sandbox.mjs`, no turn: the same sandbox
through `command/exec`):

| Codex, without a question | `read-only` | `workspace-write` | `agent-full-access` |
|---|---|---|---|
| read a file in its folder | yes | yes | yes |
| **read a file anywhere else** | **yes** | **yes** | yes |
| **run a program or script that writes nothing** | **yes** | **yes** | yes |
| **talk to a server on this computer** (127.0.0.1) | **yes** | **yes** | yes |
| write in its folder | no | **yes** | yes |
| write in the temp folder | no | **yes** | yes |
| write anywhere else | no | no | yes |
| `git add`, `git commit` (worktree or main checkout) | no | **no** | yes |
| the internet | no | no | yes |

- In a session such commands run without a question: Codex asks only for a command that
  wants out of the sandbox, or that it holds to be dangerous (READ,
  `core/src/exec_policy.rs`).
- The full-access column is **READ** (no sandbox, never asks), but for the bus tool.
- Git is refused because the sandbox keeps the repository's `.git` folder closed. It
  stayed closed when that folder was named as writable.
- "No" means that Codex asks to do it outside the sandbox. A "yes" from the user lets
  that one command out (SEEN with a commit in ask). In `read-only` it asked in the same
  way (SEEN, and denied), so plan mode on Codex can write if somebody allows it (READ).

**Beside Claude.** Claude's side is from the app's mode map and Claude Code's own
description of its modes; it was not measured here.

| Profile | Claude | Codex today | Codex, compared |
|---|---|---|---|
| plan | plans, does not edit | `read-only` | **looser**: runs programs unasked, and can write once the user allows a command |
| ask | asks before most edits and commands | `workspace-write` | **looser**: edits, and runs any offline command in its folder, unasked |
| auto-edit | edits in its folder unasked; asks for most commands | `workspace-write` | edits the same; **looser** on offline commands, tighter on git |
| full-auto | asks nothing | `agent-full-access` | the same |

**No Codex mode equals Claude's plan, ask or auto-edit.** The closest for a worker of a PM
on Claude, and what is left over:

| PM on Claude | Worker on Codex | More than its PM may do, unasked |
|---|---|---|
| plan | `read-only` | as for ask |
| ask | **`read-only`**, not `workspace-write` | read any file on the computer, run any program that writes nothing, talk to servers on this computer. **It asks for every write**, as Claude does |
| auto-edit | `workspace-write` | the same, and any offline command may write in its folder and the temp folder |
| full-auto | `agent-full-access` | nothing |

- So "a worker never gets more freedom than its PM" **cannot be kept to the letter** below
  full-auto. It can be kept for writing files, for git and for the internet. The
  owner should know what is left over; the app should say it.
- A server on this computer can do things for whoever asks it, so that row is not
  harmless.
- READ, not tried: Codex has a stricter rule ("untrusted": ask for each command it
  does not know as safe), which none of the four modes the adapter offers uses.

- The other way round: a PM on Codex in ask is at `workspace-write`. A Claude worker in
  ask is stricter, so that is safe.
- This is a rule for **started** sessions. The user's own Codex sessions can keep the
  map they have.
- In ask, a Codex worker that commits, fetches, pushes and opens a pull request asks at
  each of these. Overnight, the first of them is denied after five minutes and ends its
  turn. **A
  Codex worker is only useful unattended in full-auto.**

## 5. PM: does the brief hold?

The brief is the app's own standing text (13,068 characters), sent as `systemPrompt` on
`session/new`.

**SEEN**

- **Over turns:** yes, over five.
- **Over a restart:** yes. New process, `session/load` **with the brief sent again**, then
  the right behaviour.
- **Over a shortening:** yes. After `/compact` the conversation file holds the brief
  again, put back by Codex. This was after the restart. A shortening Codex starts by itself was not seen.
- **The same brief has to go with every `session/load`.** READ: Codex does not keep it. It
  takes it from the settings of each start (`core/src/session/mod.rs`) and writes it anew
  at a shortening. A load without it works until then, and the next shortening drops
  the brief.
- **A new brief, sent only when the conversation is reopened: no.** The adapter passed it on
  (`thread/resume` had it), it is nowhere in the conversation file, and the reply did
  not follow it.
  - **READ:** it would come in at the next shortening. The ACP schema agrees: on load a
    client "SHOULD send the same value they used when the session was created".
- **The brief in front of the user's message works** (`pmCatchUp`, turn 14): a
  conversation begun without a brief read the board with its playbook, opened a job,
  wrote the item and asked to start a session.

This matters wherever a PM comes to an existing conversation: a session made a PM, a
card switched back to an AI it was on before, and a brief that changed with an update
of the app. In each, the catch-up text has to go with the next message.
For Claude a hook does that. ACP has no hooks (Codex has its own, which other agents need
not have), so the engine puts the text in `session/prompt` as a block of its own, as the probe did.

## 6. PM: does it do the work?

**SEEN**, with the smallest model:

| Message | What it did |
|---|---|
| "Please do tickets 11 and 12." | read the board, opened a job with the user's words, added both items, read the tickets, asked to start two sessions |
| "Also do 14 and 15. For 15, wait for me before you merge it." (both places taken) | a second job with that instruction in it; both items queued, and it said so |
| after a restart and a shortening: "How far are we?" | **read the board first**; right answer, the hold on 15 included |
| the report for item 11 arrives | read the job, asked to start a review |

Slips: a branch name given as the review's folder, item 11 not moved to QA, the branch
not looked at by the PM itself, items titled only "Ticket 11". Whether a larger model
makes them is **UNKNOWN**.

`start_session` was asked about each time, as for a PM on Claude.

## 7. Any ACP agent: what can be asked of the connector?

**READ** in the ACP v1 schema; **SEEN** in what the Codex adapter announces.

| Question | Where | In stable ACP v1? | Codex says |
|---|---|---|---|
| Can a conversation be reopened? | `agentCapabilities.loadSession` | yes | yes |
| Does it take a brief? | `sessionCapabilities.systemPrompt` | yes (`append`) | yes |
| Does it take switchboard's tools? | a local command: every agent must; `mcpCapabilities` is only for http and sse | yes | yes |
| Which models, efforts, modes? | `configOptions`, `modes` in the answer to `session/new` | yes | all three |
| Is it signed in? | `authMethods`, and the error on `session/new` | yes | yes |
| **What does a mode allow?** | **nowhere**: a mode is an id, a name and a sentence for people | – | – |
| **Will it ask about our tools?** | **nowhere** | – | – |
| Does a new brief reach an old conversation? | nowhere; the schema only advises against it | – | it does not |
| Does a denial end the turn? | nowhere | – | for a command or an edit, yes |
| Plan limits | `quota`, unstable | no | yes. The app reads Codex's limits another way, straight from Codex, for the Usage panel only |

So the app can go by capability, with one exception:

- **PM:** needs `loadSession`. It wants `systemPrompt`; without it the brief goes in
  front of the first message, and again after a shortening, which the app may not
  notice. That fallback for a shortening is untried.
- **Worker:** needs nothing more than the tools.
- **Freedom cannot be asked.** It has to be known per AI: the `modeMap` of the provider,
  plus what each mode allows. An agent added by hand has no `modeMap`, so the app
  cannot set how freely it works and must assume that it asks for nothing. As a worker
  it should be offered only to a PM in full-auto.
- The app reads `loadSession`, images and sign-in today (`acp-protocol.ts`,
  `readInitialize`), not `systemPrompt`.

**UNKNOWN:** any other ACP agent. Only Codex was run.

## 8. Reading a Codex conversation (for issue 2347)

**SEEN**, all without a turn:

- `session/load` sends the conversation again in about a second: the title, each
  message of the user and the AI, each tool call with its input and result, each command
  with its output and exit code, and also what came **before** a shortening.
- Missing: hidden reasoning, and a command that was running when the process died.
- `_session/read` sends the same without opening the conversation (0.65 s). It is the
  Codex adapter's own (`_meta.sessionRead`), not ACP.
- **What the app says today is wrong.** Asked for the context of a session without a
  conversation file, which every ACP session is, its own reader answers "**Covers: the
  whole conversation**" and "This session has not been given a prompt yet"
  (`run-no-transcript.mjs`, the app's `SessionQueries` and the words of its bus tools).
  The tool adds: "That is a fact about the session rather than a failed read".
  `get_session_output` says "codex-work has not produced any readable output yet." A
  PM that asks about its Codex worker is told that it did nothing.

| Way to pass a conversation on | From a Codex session today | Source |
|---|---|---|
| switching the card's AI | works: summary from the Feed's blocks (`materialFromBlocks`) | READ |
| Hand to the PM… | refused by name of the AI | READ |
| `get_session_context`, dropping context | empty, and says that it is whole | SEEN in the reader |
| `get_session_output` | "has not produced any readable output yet" | SEEN in the reader |
| Dispatch from a Codex session | starts; what the user first asked for is missing | READ |
| naming a session with `@` | the facts (folder, branch, state) are right; the part from the conversation is empty, from the same two readers | READ |
| to a Codex session, each of these | the text goes in as a message | READ, not tried |

**The way recommended:** let `SessionQueries` take the Feed's blocks where there is no
file. The Feed has them for every ACP session: live from the frames, and after a
reopening from the replay. No second reader, and nothing that only Codex has.

## 9. Not looked at

Other ACP agents · larger models · an approved push or `gh` command · a shortening Codex
starts by itself · forks · two PMs on Codex in one project · the phone · macOS and Linux,
where Codex has another sandbox · how long a job of hours holds up.

## What was left on the computer

- The seven Codex conversations of the probes were deleted by id; `check:codex` removed
  its own. The Codex settings file was not touched.
- Codex's sandbox keeps the rights it gave itself on the temp folder. That is its normal
  behaviour on Windows, and it happens to anybody who runs it.
