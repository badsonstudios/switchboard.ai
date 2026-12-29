# Issue 2155: Codex adapter 2.18.0 against 2.2.2, and who approves

**Probes:** `spike/probes/2155/` (each file's header says how to run it)
**Date:** 2026-12-28 · Windows 11 Pro 10.0.26300, Node 22.20.0
**Before this:** `spike/findings/e40-codex-acp.md` (issue 1285), measured on 2.2.2.

**Verdict: upgrade, with the user named as the reviewer.** From Codex 0.180 a
`workspace-write` session that names no reviewer is reviewed by a hidden model,
and the new adapter opens every session that way. An explicit reviewer is
respected everywhere we looked.

## Versions

| Thing | Before | After | Where it was read |
|---|---|---|---|
| ACP adapter | 2.2.2 | **2.18.0** (npm `latest`; `preview` is 2.18.1-preview.6) | `initialize` → `agentInfo.version` |
| Codex it runs | 0.160.1 | **0.180.0** (newest stable on npm) | app-server `userAgent`; `cli_version` in the conversation file |
| What the adapter asks for | `@openai/codex ^0.160.1` | `@openai/codex ^0.180.0` | its `package.json` |
| Codex on PATH | 0.180.0 | not touched | `codex --version` |

Because of the caret, pinning the adapter alone does not pin Codex.
`npx -y -p <adapter>@2.18.0 -p @openai/codex@0.180.0 codex-acp` does: it installed
one copy of Codex, 0.180.0, and the adapter ran it.

**Spend:** 9 prompts on `gpt-6-luna` at `low`: 4 from the probes, one of which
started one subagent, and 5 from `check:codex`. The adapter's own short title
turn comes on top. Everything marked "no turn" below cost none.

**Captures are not committed.** The new adapter's frames carry the account's
email address and organization, and the user's own skills.

## 1. Who reviews when nobody is named (no turn, `probe-b`)

`codex app-server`, `thread/start`, the reviewer in the answer:

| Asked for | 0.160.1 | 0.180.0 |
|---|---|---|
| nothing (opens read-only) | `user` | `user` |
| `workspace-write` | `user` | **`auto_review`** |
| `workspace-write` + `approvalsReviewer: "user"` | `user` | `user` |
| `workspace-write` + config `approvals_reviewer: "user"` | `user` | `user` |
| `read-only` | `user` | `user` |

So <https://github.com/openai/codex/pull/68884> applies to this account (ChatGPT
Team).

## 2. What the adapter tells Codex (its `APP_SERVER_LOGS` log)

| Step | 2.2.2 | 2.18.0 |
|---|---|---|
| `session/new` → `thread/start` | names no reviewer | **`approvalsReviewer: "auto_review"`** |
| setting the mode | kept in the adapter; cannot fail | `thread/settings/update` with the mode's reviewer; **can fail** |
| `turn/start`, mode was set | the mode's reviewer | the mode's reviewer (`user` for all but `agent`) |
| `turn/start`, mode never set | reviewer of `agent` | **no reviewer sent** |
| `turn/start` after `session/load`, mode only restored | n/a: load reset the mode | **no reviewer sent** (read in the source: `AgentMode.selected` is null) |
| `CODEX_CONFIG={"approvals_reviewer":"user"}` | not tried | `thread/start` names none, and Codex answers **`user`** |
| `INITIAL_AGENT_MODE=workspace-write` | not tried | the adapter says `workspace-write`, but the thread **still opens `auto_review`** until the first turn |

## 3. Does the question reach us? (real turns)

The same prompt each time: write one file outside the sandbox. We reject every
question, so a file means something else approved it.

| Session | Asked us | File |
|---|---|---|
| 2.2.2, `workspace-write` set | yes | no |
| 2.18.0, `workspace-write` set | yes | no |
| **2.18.0, no mode set (control)** | **no**: a `Guardian Review` approved it, "Risk: low" | **written** |
| 2.18.0, a subagent, user as reviewer | yes, on the parent session's id | no |
| the app's own engine, **ask**, new session | yes | no |
| the app's own engine, **plan**, reopened conversation | yes | no |
| the app's own engine, **auto-edit**, reopened conversation | yes | no |

The last three are `CHECK_CODEX_MODES=1 npm run check:codex`. That run ended in
FAIL for one line that is not about approvals: its resume question asked for the
"previous message", and the new approval turn had come in between. The question
now asks for the first message. The check was not run again after that, to stay
within the turns agreed for this issue.

**What an approval turn does not prove.** Each of two things names the user:
`CODEX_CONFIG` when the thread opens, and the mode we set right after. Either is
enough for the turn, so the turn stays green when one of them is lost. Without a
turn both can be read, from the adapter's log: Codex's answer to `thread/start`,
and its `thread/settings/updated` after our mode. `check:codex` now does that
first (`CHECK_CODEX_NO_TURNS=1` stops there). Measured on 2.18.0, no turn:

| Build | `thread/start` answers | after our mode | The check |
|---|---|---|---|
| as it is | `user` | `user` | PASS |
| `CODEX_CONFIG` removed | **`auto_review`** | `user` | FAIL |
| mode not set on open | `user` | **nothing** | FAIL |

**What we cannot name the user for.** Codex takes `approvals_reviewer` from
`[apps.<id>]` and from a tool of an app over the session's (0.180.0,
`app_tool_policy.rs:81`, `connectors.rs:477`; the four places are in the schema
that `codex app-server generate-json-schema` writes). To beat it, `CODEX_CONFIG`
would have to name the user's own apps. We do not; manual 23 says it.

## 4. What we built on it

1. `CODEX_CONFIG` names the user, over Codex's default and the
   `approvals_reviewer` in the user's own `config.toml`, but not over one set for
   an app.
2. The engine sets the card's mode on **every** open, also when the agent
   already names it, so each turn carries the reviewer.
3. An ACP session whose mode was not taken does not open. Full-auto is the
   exception: any other mode asks more than it does. A mode picked while the
   session opens is the one it opens in, and no prompt goes while a mode is on
   its way.
4. `check:codex` reads both reviewers before any turn, and has a turn that must
   raise a question.
5. `initialize` has 20 minutes of its own, because the adapter answers it only
   after `npx` has downloaded 173 MB. Opening keeps its 60 seconds.

## 5. The rest of the contract

- **Mode ids:** unchanged: `read-only`, `workspace-write`, `agent` (default),
  `agent-full-access`. `CODEX_MODE_MAP` stays. An organization's managed
  requirements can now remove modes from the list (source).
- **Permission request:** same options and kinds, first id still `0`. The
  **title is now the whole command**, where it was "Run command"; the engine
  puts the name back, but only when the title is the command.
- **What a question says, and where** (read in 2.18.0's source; only the plain
  command was seen live). The adapter leaves it to the client to merge a question
  with the earlier report of the same tool call.

  | Question | Title | Elsewhere |
  |---|---|---|
  | a command | the command | `rawInput` |
  | network access | `https network access to <host>` | `rawInput` has the command; `content` the host |
  | a command with more permissions | the command | `content` (network, patterns), `locations` and `rawInput.additionalPermissions` (paths) |
  | more permissions on their own | "Additional sandbox permissions" | the same, in `rawInput.permissions` |
  | a change to files | "Edit files" | `locations`; the diffs only in the earlier report |
  | an MCP tool | **none** | server, tool and arguments only in the earlier report |
  | an MCP tool with no earlier report | "MCP tool call approval" | `content`, `rawInput` |
  | an MCP server's own question, or a URL | says which | `content`, `rawInput` |
  | a plan (its plan mode, which we do not use) | "Implement this plan?" | `rawInput.plan` |

  Codex's own `reason` for a question is sent only to JetBrains' client and to
  ACP version 2, so it does not reach us.
- **Rejecting** still ends the turn `cancelled` with `usage: null`. Rejecting a
  **subagent's** question does not end the parent's turn: it went on waiting
  for more than two minutes, until our probe's own time limit (issue 2394).
- **Model and effort:** same option ids. New models (default `gpt-6.3-astra`), a
  new effort `persistent` on some. `fast-mode` moved to category `speed`, with
  the values `off` / `fast`.
- **Load** now brings back model, effort and mode, for a conversation made by
  2.2.2 too. It used to reset all three. We still send ours.
- **Setting an option** now also sends `config_option_update`, before the reply.
- **Usage:** same shape on the `session/prompt` result.
- **Plan limits:** new `quota/status_update` notification with the 5-hour and
  weekly windows (`usedPercent`, `window: "PT5H" | "P7D"`, `resetsAt`). We still
  read them from `codex app-server`; this could replace that reader.
- **Command output:** still not sent to a client that declares no terminal, only
  the exit code.
- **Exit:** neither version left within 6 s of stdin EOF in the probes, so both
  needed the tree kill. (Issue 1285 saw 2.2.2 exit within 4 s.)

## 6. For issue 2343 (Codex as a worker session and a PM)

- **Run `npm run check:codex` first.** Since its last run with real turns the
  resume question was reworded and the reviewer check added. Only the part
  without turns has been run since.

- **System instructions: yes, from 2.18.0.** `session/new` takes
  `systemPrompt: {mode: "append", content: [{type: "text", text}]}` and the
  capability is `sessionCapabilities.systemPrompt`. Measured without a turn: the
  text arrives as `developerInstructions` on `thread/start`. `replace` is
  refused. It is put after the user's own `developer_instructions` (source).
  2.2.2 ignored the field. Whether the model follows it was not measured.
- **What each mode allows:** `read-only` asks before any write or network use.
  `workspace-write` writes in the session's folder and the temp folder without
  asking, and asks for a path outside or the network. `agent-full-access` never
  asks. Every one of them answers to the user once the mode is set.
- **Not measured:** whether an MCP tool call (the Session Bus) raises a question
  in `workspace-write` with the user as reviewer. A PM's whole job is such
  calls, so measure that first. In `agent` mode issue 1285 saw the hidden
  reviewer approve one.
- **Subagents** are on by default, and their questions come to the parent's
  session.
- `sessionCapabilities` also offers `fork`, and `_meta.ephemeral` for sessions
  that stay out of Codex's history. Neither was tried.
