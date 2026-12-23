# Reference implementations on this machine

Undocumented contracts are the biggest recurring risk in this project — DESIGN
§5.2 records hook payloads mutating across patch releases with no changelog, and
S-09 burned four runs on false negatives before producing evidence. When a
contract is unclear, **there is a working implementation of it sitting on disk.**

This file says where, and how to read it without wasting a session.

There are **four** sources, and they answer different questions. §1 the Claude
Code VS Code extension — a known-correct *client*, so it shows what a caller
**sends**. §2.1 the `claude` binary on PATH — the other end of the same contract,
so it shows what the CLI **does with what it received**. §2.2 `--help` — what the
CLI **accepts**. §4 **VS Code's built-in Git extension** — not a Claude contract
at all, but the same kind of asset for the *other* CLI we shell out to: a
known-correct consumer of `git`'s porcelain and plumbing, plus the best worked
example of source-control information architecture in existence.

Reading any of those four costs nothing. **Running a probe is a different
thing**: a flag-validation probe (`--permission-mode <v> --version`, §2.3) is
free, but the probes in §3 send real turns to the real CLI and spend Dan's
subscription quota. Exhaust the readable sources before you spend one.

---

## 1. The Claude Code VS Code extension

```
~/.vscode/extensions/anthropic.claude-code-<version>-win32-x64/
```

Several versions are usually installed side by side — **take the highest**, and
check it against `claude --version`, because the extension ships its own CLI and
can be ahead of or behind the one on PATH:

```bash
ls -d ~/.vscode/extensions/anthropic.claude-code-* | sort -V | tail -1
```

### What is in there

| Path | Size | What it is |
|---|---|---|
| `extension.js` | ~2.6 MB, **907 lines** | The extension host. Minified — **line 235 is a verbatim embed of `@anthropic-ai/claude-agent-sdk`**, including the CLI arg builder and the whole stream-json transport |
| `webview/index.js` | ~4.8 MB, 2057 lines | The React app that renders the message stream. No xterm, no ANSI handling |
| `webview/index.css` | ~379 KB | Their styling, if a visual question ever comes up |
| `claude-code-settings.schema.json` | ~133 KB | **The complete JSON Schema for `settings.json`** — see §1.3, this is the most immediately useful file in the bundle |
| `package.json` | ~15 KB | Every setting and command the extension contributes, in readable JSON. **Start here** — it is the only unminified overview |
| `resources/native-binary/claude.exe` | ~287 MB | Their bundled CLI. We do not use it, but its existence is why a probe must be run against **our PATH CLI**, never assumed from their behavior |

### 1.1 How to read the minified files

Both big files are a handful of enormous lines, so line-oriented tools are
useless and `Read` will blow up your context. Use `grep -o` with fixed context
widths — this is the technique that produced S-10:

```bash
cd ~/.vscode/extensions/anthropic.claude-code-2.1.220-win32-x64

# Is a concept present at all, and where? Cheap first move.
grep -c -F 'can_use_tool' extension.js

# Pull a readable window around a hit (tune the widths; 400-900 works well).
grep -o -E '.{400}stdio.{800}' extension.js | head -3

# Enumerate string literals of a known shape — good for protocol discovery.
grep -o -E '"(can_use_tool|hook_callback|mcp_message|interrupt)"' extension.js \
  | sort | uniq -c
```

Two habits worth keeping:

- **Count before you extract.** A zero count is itself a finding (`node-pty`
  appears **0** times — that is how we know there is no PTY anywhere).
- **Grep both files.** The extension host and the webview split the work; a
  concept present in one and absent in the other tells you which side owns it.

**A grep window that is too wide returns NOTHING, silently** *(found 2026-08-13
during P2-E10-09's contract research).* On `webview/index.js` — one 4.8 MB line
— a `grep -o -E '.{400}needle.{900}'` matched **zero** while `grep -o -F
'needle'` counted the literal as present. A zero from a wide window is a tool
limit, not a finding, and reading it as one is how a real contract gets
declared absent. Two rules follow:

- **Confirm any zero with a plain `grep -c -F`** before you write it down.
- **When you need a window wider than ~800 chars, use node instead of grep** —
  it is still a pure read and it has no window limit:

  ```bash
  node -e "const s=require('fs').readFileSync('webview/index.js','utf8');
           const i=s.indexOf('media_type');
           console.log(s.slice(i-600,i+900))"
  ```

### 1.2 What the bundle is good for

It is a **known-correct consumer of every CLI contract we depend on**. Reach for
it when:

- A CLI flag is hidden from `--help` and you need to know whether it is real and
  what it pairs with. (`--permission-prompt-tool` is undocumented; the arg
  builder shows exactly when the SDK sets it and to what.)
- You need the **shape of a payload** before writing a parser — control requests,
  `system:init`, `stream_event`, `transcript_mirror`.
- You want to know whether a capability exists at all before designing around
  it. `grep -c` answers that in seconds.
- You are choosing between two designs and want to know what Anthropic chose.
  They kept a terminal escape hatch (`claudeCode.useTerminal`, default `false`)
  — that is evidence, not proof, but it is better than a guess.

#### 1.2.1 The outbound control protocol — the one that keeps being missed

**Read this before concluding that the CLI "cannot" do something.** Twice now
(#632, #714) a design decision was made on the strength of a `--help` probe,
and twice the capability existed on the control channel instead. The subcommand
surface and the protocol surface are DIFFERENT SURFACES; `--help` describes one
of them.

The SDK's outbound requests all take the same shape —
`await this.request({subtype:"…", …})` — and are answered with
`{type:"control_response", response:{request_id, …}}`, correlated by
`request_id`. One grep lists them all:

```bash
grep -o -E 'subtype:"[a-z_]+"' extension.js | sort -u
```

⚠️ **`set_thinking_level` was in this list for 2.1.245 and is GONE on 2.1.288**
(#1115, `spike/findings/1115-effort.md`). A verb listed here was present on the
version named, which is not a promise about the version installed: probe it.

Observed in `anthropic.claude-code-2.1.226` and confirmed present in the PATH
CLI 2.1.245: `set_model`, `set_permission_mode`, `set_thinking_level`,
`set_max_thinking_tokens`, `set_cwd`, `mcp_toggle`, `mcp_reconnect`,
`mcp_status`, `mcp_set_servers`, `mcp_authenticate`, `get_context_usage`,
`get_settings`, `get_usage`, `rewind_files`, `reload_plugins`, `reload_skills`,
`interrupt`, `stop_task`, `background_tasks`, `initialize`, and more.

Two things worth knowing beyond the list:

- **`initialize`'s RESPONSE carries data, not just an ack.** `supportedModels()`
  is `(await this.initialization).models`; `supportedAgents()` is `.agents`. A
  model picker needs no discovery mechanism of its own.
- **Locating a subtype is not verifying it.** These are symbols in a binary.
  The list above was never exercised — §1.2.2 is what happened when it was.

#### 1.2.2 The control protocol, MEASURED (#721, 2026-08-28, PATH CLI 2.1.245)

**This section outranks §1.2.1.** That one is a map drawn from grepping a
binary; this one is what the CLI actually did when driven. The harnesses are
committed at **`spike/probes/721/`** (with a README mapping each probe to the
question it answers), spawned with the exact stream flag list from
`providers/claude.ts`.

##### The envelope, and the trap in it

```jsonc
// out
{"type":"control_request","request_id":"sb-1","request":{"subtype":"set_model","model":"haiku"}}
// back — success
{"type":"control_response","response":{"subtype":"success","request_id":"sb-1","response":{…}}}
// back — refusal
{"type":"control_response","response":{"subtype":"error","request_id":"sb-4","error":"<sentence>"}}
```

⚠️ **`request_id` IS NESTED AT `msg.response.request_id`, AND IS ABSENT AT THE
TOP LEVEL** — measured, `topLevelRequestId=undefined` on every reply. The
INBOUND `can_use_tool` requests we already parse carry theirs at the TOP level
(`stream-permissions.ts` reads `msg.request_id`), so **the two directions
differ**. A correlator written by copying the inbound reader matches nothing,
for ever, and looks exactly like a CLI that never answers.

Also: **`response` is absent entirely on a payload-free success.** `set_model`
answers `{subtype:"success", request_id}` with no `response` key — not `{}`.

##### Verb by verb

| verb | measured result |
|---|---|
| `initialize` | Works, repeatable, ~28 KB. Keys: `commands` (60, **with `description` and `argumentHint`**), `agents`, `models`, `output_style`, `available_output_styles`, `account`, `pid`, `current_permission_mode`, `fast_mode_state`, `session_state`, `analytics_disabled`, `remote_control_*`. |
| `list_models` | **In no grep list on either ticket.** Returns `{models:[…]}` alone — the right call for a picker. 5 entries on 2.1.245 (13 on 2.1.288), each `{value, resolvedModel, displayName, description, supportsEffort, supportedEffortLevels, …}`. |
| `set_model` | Genuinely switches the model mid-session, no restart — verified BY EFFECT (below), not by its ack. |
| `get_settings` | **(2.1.288, #1115)** `{effective, sources, applied}`. **`applied` is `{model, effort, …}`: what the session is actually running**, readable on a cold session. `effort` is `null` on a model with no effort levels. This is the on-demand answer to "which model is this session on" that the row above says does not exist. `spike/findings/1115-effort.md`. |
| `apply_flag_settings` | **(2.1.288, #1115)** `{settings:{effortLevel}}` sets how hard the model thinks, session-scoped. All of `low` / `medium` / `high` / `xhigh` / `max` take. ⚠️ **A level it does not know answers `success` and changes nothing**: read it back with `get_settings`. |
| `set_thinking_level` | ⚠️ **GONE on 2.1.288** (`Unsupported control request subtype`), though listed above as present on 2.1.245. Effort is `apply_flag_settings` now. |
| `get_context_usage` | Works. `{categories[], …}` with a `percentage` — #715 is served directly. **Shape measured for #715 (2.1.288 and 2.1.226):** seventeen top-level keys; the scalars `percentage` (whole, the CLI's own `totalTokens / maxTokens`), `totalTokens`, `maxTokens`, `autoCompactThreshold`, `isAutoCompactEnabled`. Answers cold (not zero), mid-turn, and on a resumed session before any prompt; `maxTokens` follows `set_model` at once. ⚠️ `memoryFiles` carries absolute paths. `spike/findings/715-context-usage.md`. |
| `mcp_status` | Works. `{mcpServers:[{name, status, serverInfo, config, scope, tools[]}]}` — structured, and strictly richer than parsing `claude mcp list`. This is #723's real fix. |
| `set_permission_mode`, `get_usage` | All work. (`get_settings` has its own row above.) |
| `supported_models`, `get_models`, `status` | **Do not exist** — `Unsupported control request subtype: …` |

##### Four findings that change how you write a consumer

1. **Control requests work on a cold session — you do NOT need `initialize`
   first.** Measured separately (`spike/probes/721/probe721c.mjs`) because the first version of
   this finding said the opposite and was wrong: `list_models` sent as the very
   first thing to a freshly spawned session, with no `initialize` and no turn,
   answered with all 5 models in ~680 ms (process startup, not the verb).

   The claim it replaces — "send `initialize` first or it hangs" — came from a
   probe that **hung on its own logic**: it only sent its verb from inside a
   `system:init` handler, and `system:init` is emitted **once per TURN**, so on
   a session that had run no turn it never sent anything at all. The CLI was
   never refusing. **A silent CLI is worth suspecting your own probe over**, and
   this one cost a wrong line in this document before it was caught in review.

   The turn-scoped `system:init` is still true and still matters — see finding
   3 — it just is not a precondition for the control channel.
2. **`set_model` WITH NO `model` FIELD RETURNS `success` AND DOES NOTHING.** A
   non-string is properly refused (`set_model: model must be a string`) and an
   unknown id is refused with a sentence — but the ABSENT case is a silent
   no-op dressed as a working feature. **Validate before sending; the CLI will
   not catch a dropped field for you.**
3. **Nothing tells you the CURRENT model.** `list_models` marks none of its
   entries, and `initialize` has no current-model key (both dumped and
   checked). The only source is `system:init.model`, which arrives **once per
   turn** — so before a session's first turn its model is genuinely unknown,
   and a picker must say so rather than defaulting to `default`.
   **Corrected by #1174 (2026-10-09):** `get_settings.applied.model` answers
   it on demand, on a cold session, on 2.1.226 and 2.1.288; `get_settings`
   was not among the verbs dumped here. It is the same string
   `system:init.model` then carries. `spike/findings/1174-applied-model.md`.
4. **The channel is NOT blocked by a turn in flight.** Round trips measured at
   **0–2 ms while the model was mid-reply**. A consumer needs no busy state and
   must not serialise behind a turn.

##### How `set_model` was verified

By effect, not by acknowledgement: `set_model(haiku)` → the next turn's
`system:init.model`, the assistant message's `message.model` and
`result.modelUsage` **all three** reported `claude-haiku-4-5-20251001`; then
`set_model(sonnet)` → all three reported `claude-sonnet-5`, mid-session, no
restart.

##### Fail-open is real

An unknown subtype comes back as an ordinary error response
(`Unsupported control request subtype: no_such_verb_xyz`) and **the session
lives**. That is the P6 answer for a future CLI that renames a verb — measured,
not hoped. Refusals are written for a human, so pass the CLI's own sentence
through rather than rewording it.

The implementation of all this is `main/providers/claude-control-channel.ts`
(one per session since #1287, built by `claude-controls.ts`); the builders and
readers are in `main/providers/claude-protocol.ts` (it was
`shared/stream-protocol.ts` until the controls moved behind the adapter).

##### The three MCP verbs, MEASURED (#729, 2026-08-29, PATH CLI 2.1.245)

**`mcp_toggle` AND `mcp_reconnect` BOTH EXIST.** #632 and #714 each concluded
there is no verb for enabling and disabling a server, and shipped a hand-off to
the CLI's picker on that basis. That was **a claim about `claude mcp --help`
stated as a fact about the whole CLI**, and it is wrong.

Probed without mutating anything, by naming a server that does not exist — the
CLI distinguishes an unknown VERB from an unknown ARGUMENT, so existence is
provable without a side effect (`spike/probes/721/probe-mcp-verbs.mjs`):

```
mcp_toggle    {serverName:"__does_not_exist__", enabled:false}
  -> error "Server not found: __does_not_exist__"
mcp_reconnect {serverName:"__does_not_exist__"}
  -> error "Server not found: __does_not_exist__"
__definitely_not_a_verb__                                        <- the control
  -> error "Unsupported control request subtype: __definitely_not_a_verb__"
```

The control line is what makes this conclusive rather than suggestive: a verb
the CLI does not have answers with a *different sentence entirely*. Also
measured: `mcp_toggle` with **no `serverName`** answers `Server not found:
undefined` — refused, not the `set_model` silent no-op.

##### Both verbs, MEASURED against a real server (#729 PR 2, 2026-08-29)

Probed with a **throwaway server the harness adds and removes itself**
(`spike/probes/721/probe-mcp-toggle.mjs`) — so no real server was touched and
`~/.claude.json` was verified clean afterwards. That trick is what made the
remaining questions answerable at all: the CLI's server lookup runs first, so a
fake name can never reach the interesting behaviour.

**1. ⚠️ `mcp_toggle` WITH NO `enabled` FIELD DISABLES THE SERVER AND ANSWERS
SUCCESS.** This is the `set_model` trap made worse — that one was a silent
*no-op*; this one performs a destructive action:

```
-> {"subtype":"mcp_toggle","serverName":"sbprobe"}     // no `enabled`
<- {"subtype":"success"}                                // payload is null
-> {"subtype":"mcp_status"}
<- sbprobe: "disabled"                                  // it turned it OFF
```

An absent field reads as falsy. So a dropped or mistyped `enabled` anywhere
upstream turns off a user's MCP server and reports that it worked. Validate for
a **strict boolean** — not truthiness, since coercion is the very behaviour that
makes this dangerous. `mcpToggleRequest` refuses anything else.

**2. THE TOGGLE PERSISTS.** It writes `projects[<folder>].disabledMcpServers` in
`~/.claude.json` — a key **distinct from `disabledMcpjsonServers`**, which is the
`.mcp.json` approval mechanism. Toggle off adds the name; toggle on removes it,
leaving `[]`. So it is **not session-scoped**: it survives a restart and applies
to every future session in that folder, and a surface must not say "for this
session".

**3. `mcp_status` REPORTS `status:"disabled"`** for a toggled-off server — a
fourth status word beyond the three §1.2.2 had. A reader that folds it into
`unknown` makes a server the user just switched off read as "status unknown",
and the toggle look broken.

**4. `mcp_reconnect` PULLS IN A SERVER THE SESSION NEVER LOADED.** The finding
that makes it more than a retry button, given `mcp_status` is frozen at spawn:

```
mcp_status                        -> DeepWiki, sbprobe          // sbprobe2 added mid-session, absent
mcp_reconnect {name:"sbprobe2"}   -> success
mcp_status                        -> DeepWiki, sbprobe, sbprobe2(connected)
```

So "you added a server, pull it in" and "reconnect the one that dropped" are the
same verb, and #714's `restart-required` is avoidable wherever a live stream
session exists.

##### The FULL subtype set, existence-tested (#633 audit, 2026-08-30)

Every verb in the SDK's grepped list, asked of the PATH CLI 2.1.245 with a
negative control to keep the discriminator honest
(`spike/probes/721/probe-command-verbs.mjs`). **All but one exist:**

`apply_flag_settings` · `background_tasks` · `cancel_async_message` ·
`channel_enable` · `generate_session_title` · `get_context_usage` ·
`get_settings` · `get_usage` · `mcp_authenticate` · `mcp_clear_auth` ·
`mcp_oauth_callback_url` · `mcp_set_servers` · `mcp_status` · `mcp_toggle` ·
`mcp_reconnect` · `message_rated` · `read_file` · `reload_plugins` ·
`reload_skills` · `remote_control` · `rewind_files` · `seed_read_state` ·
`set_cwd` · `set_max_thinking_tokens` · `set_mcp_permission_mode_override` ·
`set_model` · `set_permission_mode` · `side_question` · `stop_task` ·
`submit_feedback` · `ultrareview_launch` · `list_models` · `initialize`

**`status` is the only one that does NOT exist** on this build, matching what
§1.2.2 already recorded.

⚠️ **A PROCESS WARNING, PAID FOR.** The #729 probes GUESSED verb names
(`list_agents`, `get_hooks`, `resume_session`, …) — none of which exist — while
the real list had been sitting in **#633's own comment** since 2026-08-16. That
is how `mcp_authenticate` went unnoticed through two PRs and a release cycle
(now #734). **Read the recorded list before inventing names.**

⚠️ **AND A HAZARD REPEATED.** Existence was tested by sending each verb with NO
arguments. Most refuse with a validation complaint, which is the safe answer —
but `remote_control`, `seed_read_state` and `set_max_thinking_tokens` all
answered **success with a `null` payload**, which is the `set_model` shape and
means they may have ACTED. Nothing persisted (`~/.claude.json` diffed clean
against a snapshot; the 39 changes were all CLI-managed caches, and each probe
spawns a throwaway session), but that was checked afterwards rather than
designed for. **If you existence-test a `set_*`/action verb, expect it to fire.**

##### The picker commands #633 was written about are mostly GONE

`initialize.commands` on 2.1.245 lists 69 entries. Of the seven #633 asks to
triage, **five are not commands at all**: `/permissions`, `/hooks`, `/resume`,
`/rewind`, `/output-style`, `/status`. `/agents` exists and its own description
begins **"(removed)"**. What survives is `/config` ("Set a setting by key" —
takes an argument, so it passes through), `/context` (#715) and `/usage`.

`initialize` also carries `current_permission_mode`, `output_style`,
`available_output_styles` and the full `agents` array — so several of those
surfaces are READABLE even where no dedicated verb exists.

##### MCP connector sign-in (#734, 2026-08-30)

```
mcp_authenticate {}                       -> "Server not found: undefined"        (refused, not a silent act)
mcp_authenticate {serverName:<stdio>}     -> 'Server type "stdio" does not support OAuth authentication'
mcp_clear_auth   {serverName:<stdio>}     -> 'Cannot clear auth for server type "stdio"'
mcp_oauth_callback_url {serverName:<srv>} -> "No active OAuth flow for server: <name>"
```

So **auth is remote-only** — the control belongs on http/sse rows, not every
row. Unlike `mcp_toggle`, the missing-argument case is properly refused; do not
generalise that, validate anyway.

**THE OAUTH SUCCESS PATH, READ OFF THE CODE (#1420, 2026-10-22).** This section
used to say it was unknown. It was still unmeasured live (no connector here),
but both reference sources state it, and the real answer is the bug #1420 was:
**the CLI does not open a browser in stream-json. It hands the host a URL.**

```
PATH CLI 2.1.288, mcp_authenticate handler:
  tt(D,{authUrl:qt,requiresUserAction:!0,callbackExpected:!0,redirectScheme:rt,
        state:rr,...rt==="localhost"&&{callbackPort:bt}})
  else tt(D,{requiresUserAction:!1,callbackExpected:!1})          // nothing to do
  claudeai-proxy: tt(D,{authUrl:Pe,requiresUserAction:!0,callbackExpected:!1})
                  // Pe = zye(...): the CLI builds the claude.ai start-auth URL itself
VS Code extension 2.1.289, authenticateMcpServer:
  let W=await Q.query.mcpAuthenticate(J);if(W.error)throw Error(W.error);
  if(W.authUrl)try{await this.openURL(W.authUrl)}catch(G){...}
```

The CLI runs the OAuth callback listener itself and answers as soon as the URL
exists (it races the URL against the flow), not when the user finishes.
`mcp_oauth_callback_url` is for a host that cannot receive the callback: "No
OAuth flow in progress … call mcp_authenticate first", then "retry with the full
redirect URL". A desktop host does not need it. Our handling:
`src/main/mcp/sign-in.ts`.

⚠️ **STILL UNMEASURED:** whether `mcp_toggle` works on a **claude.ai connector**
or a plugin-supplied server. This machine has neither. The pane offers the
control on those rows anyway and renders the CLI's own refusal if it says no —
fail-open. Do not narrow that to "config-backed rows only" without measuring it
first; the toggle works by NAME, not through a file, so there is no reason to
assume it cannot.

##### ⚠️ `mcp_status` SETTLES — the §1.2.2 capture above is the WARM answer

Measured by polling one session (`spike/probes/721/probe-mcp-settle.mjs`):

```
[  896ms] {name:"DeepWiki", status:"pending",   scope:"local"}    // no serverInfo, no tools
[ 2014ms] (unchanged)
[ 5012ms] {name:"DeepWiki", status:"connected", scope:"local",
           serverInfo:{name:"DeepWiki",version:"2.14.3"},
           tools:[{name:"ask_question"},{name:"read_wiki_contents"},{name:"read_wiki_structure"}]}
[10015ms] (unchanged)
```

So a consumer that asks **once, on open, gets a strictly poorer answer** than one
that waits — every server greyed and toolless on a session that is perfectly
healthy. `pending` is a state the surface must be able to DRAW, not a transient
to code around, and `serverInfo`/`tools` are **absent rather than empty** for the
whole window. `main/mcp/status.ts` is written to that; the pane re-polls at 2 s
while any row is `pending`, bounded at eight asks.

`system:init.mcp_servers` carries an inventory too, but it arrives **once per
turn** (the same constraint as `system:init.model`), so it is useless to a pane
opened on a session that has not run one.

##### ⚠️ AND `mcp_status` IS FROZEN AT SPAWN — it does NOT re-resolve

Measured (`spike/probes/721/probe-mcp-add-live.mjs`): with a session running,
`claude mcp add sbprobe -s local` wrote the config (the CLI confirmed
`File modified: …\.claude.json`) and **the new server never appeared** in that
session's `mcp_status`, across polls at 6 s, 10 s and 16 s. Removing it again
likewise changed nothing. The CLI resolves its MCP set **once, at spawn** —
which is why `mcp_reconnect` and the whole Reconnect affordance exist.

**This is a UI constraint, not a footnote.** A pane sourced only from
`mcp_status` answers Add with a list that does not change, and answers Remove by
leaving the row on screen — where, its config entry now gone, it silently turns
read-only. Both read as bugs. So the config files stay in the picture for a live
session too: `main/mcp/merge.ts`'s `notLoaded` is the set difference, drawn under
its own heading.

The consumers are `main/mcp/status.ts` (parse), `main/mcp/merge.ts` (the join to
the config files, which is what decides whether a row can be removed) and the
`mcp:status` channel in `main/mcp/ipc.ts`.

##### Attaching OUR OWN server: `--mcp-config`, MEASURED (#760, 2026-09-07, PATH CLI 2.1.261)

The Session Bus (E11) attaches a stdio MCP server we wrote. Probes:
`spike/probes/760/`; full note: `spike/findings/e11-00-bus-feasibility.md`.

- **`--mcp-config <path>` MERGES** with everything the user already has, and
  **`--strict-mcp-config` EVICTS it all** — both measured, not read off `--help`.
  Three runs: baseline `DeepWiki`; with `--mcp-config` `DeepWiki` + ours; with
  `--strict-mcp-config` **ours only**. So `--strict-mcp-config` is the flag the
  bus must never pass.
- **Our server lands at `scope: "dynamic"`** — as `McpManagerDialog.tsx:45`
  already says. It therefore appears in the §5.17 manager, where `merge.ts`
  offers no Remove for it (no config file backs it).
- **`mcp_status` is free proof of a working server.** A row reading
  `status: "connected"` with OUR `serverInfo` string and OUR tool names proves
  the CLI spawned the process, sent `initialize`, and called `tools/list` —
  with no model and no token spend. (Still needs a logged-in CLI, so it is a
  local `check:*`, never CI — #182.)
- **argv and the config `env` block both arrive verbatim**, which is what makes
  §5.4's identity-at-spawn premise real. The CLI proposes protocol version
  **`2025-11-25`** and identifies as `{"name":"claude-code","version":"2.1.261"}`.
- **Tool names are `mcp__<server>__<tool>`**, and **schemas are DEFERRED** —
  the agent reaches them via `ToolSearch`. Names are visible; only the schema is
  fetched on demand. An agent asked a question the server can answer **does find
  it unaided** (measured with a prompt naming no tool, no server and no
  convention).
- ⚠️ **A server that starts and never speaks MCP costs the session ~32 seconds.**
  Control channel stays responsive and `mcp_status` reports `pending`, but the
  first token moves from 3.0 s to 35.2 s — consistent with a ~30 s connect
  timeout. A crashed or missing binary is cheap by comparison (`failed` in
  2–3.5 s). **Any server we ship must answer `initialize` before doing anything
  that can block.**
- ⚠️ **Writing a control request to stdin at `t=0` is silently lost.** Every 721
  probe waits ~500 ms before its first write and none says why; that delay is
  load-bearing. It cost #760 a confident false negative.

### 1.3 The settings schema is the standout

`claude-code-settings.schema.json` is the full, authoritative schema for
`settings.json` — ~150 top-level keys, each with a description. We generate a
settings file per session (`writeSessionSettings` in
`src/main/providers/claude.ts`, the S-02 mechanism) and the CLI **silently
ignores a malformed one**, which is precisely why that function validates before
spawn.

Use the schema to check a key exists and is spelled right, rather than
discovering at runtime that our hooks quietly vanished:

```bash
node -e "const s=require('$SCHEMA');console.log(Object.keys(s.properties).join('\n'))"
node -e "const s=require('$SCHEMA');console.log(JSON.stringify(s.properties.hooks,null,2))"
```

It is also worth diffing across CLI upgrades — a key appearing or disappearing
is an early warning for the drift class DESIGN §5.2 describes.

### 1.4 Rules for using it

- **Read it to learn contracts. Do not copy code from it.** The extension is
  proprietary (`© Anthropic PBC. All rights reserved`). Payload shapes, flag
  names and protocol behavior are facts about an interface we are entitled to
  interoperate with; their implementation is not ours to lift.
- **Their behavior is not our guarantee.** They bundle their own CLI. Anything
  load-bearing gets **verified against the CLI on PATH** before we build on it —
  that is the entire reason `spike/s10/` exists as runnable probes rather than
  as a prose summary of the bundle.
- **Record what you find in a findings note**, not just in a commit message. The
  bundle changes with every extension update; a note dated against a version
  stays useful, a memory of what you once saw does not.

---

## 2. The CLI itself

The CLI is two references, not one. **The binary can be read** (§2.1) — up to
a point: from 2.1.352 only its *strings* (log lines, schema field names,
`.describe()` text); the code is bytecode. For code paths, read an older
version's source (§2.1.2). **`--help`** (§2.2) tells you what it accepts, and a probe (§2.3 for
the free kind, §3 for the kind that spends tokens) settles what it does.

### 2.1 The binary's strings are greppable — its code, from 2.1.352, is not

```
~/AppData/Roaming/npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe
```

~320 MB, Bun-compiled to a single executable.

**What you can read depends on the version (measured 2026-12-20, PATH CLI
2.1.352; older figures below were read on 2.1.233–2.1.337):**

| Version | What is inside | What you can read |
|---|---|---|
| **up to 2.1.337** (and the VS Code extension's 2.1.332 `resources/native-binary/claude.exe`) | The whole JavaScript bundle as plain text | Everything: zod schemas, the stdin message loop, call sites. `grep -a -o -E '.{80}isReplay:.{80}'` returns real code (`isReplay:x(!0),wakeup_source:…`) |
| **2.1.352 and later** (PATH CLI 2.1.352 is the first one checked; the cutover is somewhere in 2.1.338–2.1.352 and was not bisected) | Bun **bytecode** plus its string pool | **Strings only.** Log lines, event names, field names and `.describe()` text are there; the functions that use them are not. The same `isReplay` grep returns the pool, where the name sits among its neighbours (`…isOpenedAtignoredMarkMspushStandIn{}endParentWaitisReplayedreadMarkAddresses…`): no `:`, no call, no schema |

So on 2.1.352+ the binary still answers "does this string / field / event
exist, and what does its message say?", and cannot answer "what does the CLI DO
with it?". For that, read an older version's source (§2.1.2), and say in
whatever you record that the behaviour was read on that version, not on PATH.

Two things that change how you search a bytecode binary:

- **Neighbours are other strings, not code.** The pool is stored in blocks, so
  the window around a hit is a run of unrelated names and messages, e.g.
  `…cli_user_message_dedup_skipped_follow_upleft_then_runs…Skipping duplicate
  user message: left_to_parked_turn…`. Adjacent strings are not evidence of
  adjacent code. Do not infer a call path from them.
- **Strings with non-ASCII characters are UTF-16LE.** A plain `grep` for
  `…` or `—` or any string that contains one finds nothing, or finds only the
  copies that happen to be ASCII. Search for the UTF-16LE bytes (§2.1.1).
  A pool that mixes both encodings also decodes as garbage on one side of
  every UTF-16 hit; read the side that makes sense.

**Reach for the binary's source when the question is "what does the CLI DO with
X?".** The extension (§1) cannot answer that class of question at all — it is a
client, so it shows what gets *sent*. #490 is the worked example: both sources
agree that the user envelope carries a `uuid`, but only the binary's source says
that the CLI's entire de-duplication pass is **guarded on the field being
present**, so omitting it means every frame executes, always. That is the
difference between "they send it, so we probably should" and a reason. (That
read was done on 2.1.233; on 2.1.352+ use §2.1.2.)

| Question | Source |
|---|---|
| What fields does a client put on the wire? | §1, the extension |
| Which flags pair with which, and when? | §1, the SDK's arg builder |
| Does this string / field name / event exist in the CLI on PATH? | §2.1, the string pool (any version) |
| Is this field required, optional, or a literal? | §2.1.2, the zod schemas — **source only, so an older version** |
| What does the CLI do when it's present / absent? | §2.1.2, the message loop — **same** |
| Does the CLI accept this flag value at all? | §2.2, `--help` + a probe |

#### The recipe (ASCII strings: every version; code windows: 2.1.337 and older)

Verified on 2.1.352 for the count and the string pool. The `.{700}` windows
below are real code only on a version that still has source.

Same shape as §1.1, with `-a` added — **without `-a`, grep sees a binary and
prints `Binary file … matches` instead of your window**, which reads exactly
like a hit with no content.

```bash
cd ~/AppData/Roaming/npm/node_modules/@anthropic-ai/claude-code/bin

# 1. COUNT FIRST. Cheap, and a zero is itself a finding — after §1.1's rule.
grep -a -o -F 'cli_user_message_dedup_skipped' claude.exe | wc -l

# 2. Then pull a readable window. 250-700 either side is proven; go wider and
#    grep can return NOTHING silently (§1.1's trap applies here too).
grep -a -o -E '.{700}cli_user_message_dedup_skipped.{700}' claude.exe

# 3. A name you read in step 2 is a handle on everything that uses it — this
#    is how you get from a function to its call sites.
grep -a -o -E '.{250}RCg\(.{150}' claude.exe
```

**A short alias is only unambiguous inside its own module.** The bundle keeps
per-module scopes, so `Mr` is `z.enum` in the schema module and a highlight.js
language definition somewhere else entirely (`grep -a -o -E 'var Mr=.{80}'
claude.exe` returns the latter). Long names like `RCg` are effectively unique
and safe to chase; two- and three-character ones are not. Before you follow an
alias, confirm its definition appears in the same window as the use.

Three habits that make this fast:

- **Enter through a log string, not through a name.** Minified identifiers
  (`RCg`, `yt`, `Vr`) are unguessable, but the messages beside them are
  English and survive minification verbatim: `Skipping duplicate user message`,
  `Sending acknowledgment for duplicate user message`. Grep the sentence, read
  the code around it, *then* pick up the identifiers.
- **Schemas cluster.** Find one (`isReplay:kt(!0)`) and the whole family of
  message shapes is inside the same window, because they are defined together.
  Inside that module `kt` is `z.literal`, `F()` is `z.string()` and `Mr` is
  `z.enum` — re-derive the aliases once per session from a schema you already
  understand, and re-derive them again if you move to a different window.
- **A `.describe()` string is documentation Anthropic wrote and never
  published.** Several fields carry a paragraph explaining intent, and some say
  outright that a client must not set them (`"@internal … Injected
  server-side"`).

#### Rules

- **NEVER `Read` or `cat` this file.** It is 320 MB. §1.1's context warning
  about a 2.6 MB bundle applies here roughly a hundred-fold; `grep -a -o` with
  a fixed window is the only safe access. The node-slurp fallback in §1.1 is
  also **not** available at this size — it would read the whole file into a
  string.
- **This binary is the one that counts.** (When this was written the extension
  bundled CLI **2.1.226** and the PATH CLI was **2.1.233**; on 2026-12-20 the
  newest extension on this machine bundles **2.1.332** and PATH is **2.1.352**,
  so for the first time the one with the *source* is the older one.) Where they differ,
  PATH wins, because PATH is what the app spawns and what Dan runs. Check with
  `claude --version` and write the version into whatever you record — a finding
  without one rots silently.
- **Read contracts, don't copy code** — §1.4's rule, unchanged. The same
  copyright applies, and minified source is not ours to lift.
- **It costs nothing.** No model call, no tokens, no session state. There is
  never a reason to guess a message shape when this is on disk.

#### 2.1.1 UTF-16LE strings (2.1.352+)

`grep -a -F` cannot take a pattern with NUL bytes, and Git Bash's `grep -P`
refuses outright (`supports only unibyte and UTF-8 locales`, even with
`LC_ALL=C`). Use a small streaming node script, kept in the git-ignored
`.claude/work_files/` and run with the binary as an argument (it reads 32 MB at
a time, so the 320 MB file is never held in memory; about half a second):

```js
// binsearch.cjs <file> <needle> [--utf16] [--ctx=200] [--max=5] [--count]
const fs = require('fs');
const [file, needle, ...flags] = process.argv.slice(2);
const utf16 = flags.includes('--utf16');
const opt = (k, d) => Number((flags.find((f) => f.startsWith(`--${k}=`)) || `--${k}=${d}`).split('=')[1]);
const ctx = opt('ctx', 200), max = opt('max', 5), countOnly = flags.includes('--count');
const pat = Buffer.from(needle, utf16 ? 'utf16le' : 'utf8');
const CHUNK = 32 * 1024 * 1024, keep = pat.length + ctx * 2 + 16;
const fd = fs.openSync(file, 'r'), size = fs.fstatSync(fd).size;
let pos = 0, hits = 0, shown = 0;
for (; pos < size; pos += CHUNK) {
  const len = Math.min(CHUNK + keep, size - pos), buf = Buffer.alloc(len);
  fs.readSync(fd, buf, 0, len, pos);
  for (let i = buf.indexOf(pat); i >= 0 && i < CHUNK; i = buf.indexOf(pat, i + 1)) {
    hits++;
    if (countOnly || shown >= max) continue;
    shown++;
    const w = ctx * (utf16 ? 2 : 1), a = Math.max(0, i - w), b = Math.min(len, i + pat.length + w);
    const text = buf.subarray(a, b).toString(utf16 ? 'utf16le' : 'latin1').replace(/[^\x20-\x7e\u00a0-\uffff]/g, '.');
    console.log(`@${pos + i}: ${text}`);
  }
}
console.log(`hits: ${hits}`);
```

```bash
B=~/AppData/Roaming/npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe
node .claude/work_files/binsearch.cjs "$B" 'Thinking…' --count            # hits: 0  (ASCII search)
node .claude/work_files/binsearch.cjs "$B" 'Thinking…' --utf16 --count    # hits: 1  (UTF-16LE)
```

Measured on 2.1.352: the string `Thinking…` is **absent as ASCII/UTF-8 and present
once as UTF-16LE**. Plain-ASCII strings (`Skipping duplicate user message`) are
the opposite: one hit as ASCII, none as UTF-16. **Run the count both ways
before you conclude a string is gone**, exactly as §1.1 says a zero is itself a
finding only after you have asked correctly. Reading a UTF-16 hit: the
characters after the match decode cleanly; the ones before it usually do not
(they were stored as one-byte strings and come out as CJK noise). Re-run the
same needle without `--utf16` to read the left-hand side.

#### 2.1.2 Code paths: read an older version's source

When the question is "what does the CLI do?" and PATH is 2.1.352 or later, read
a version that still has source. Two places, both verified on 2026-12-20:

1. **The VS Code extension's own binary**, if it is older than the cutover:
   `~/.vscode/extensions/anthropic.claude-code-2.1.332-win32-x64/resources/native-binary/claude.exe`
   — `grep -a -c -F isReplay` finds 23 hits there and `grep -a -o -E
   '.{80}isReplay:.{80}'` returns real schema code. Zero cost, already on disk.
2. **The npm tarball of an older version.** Since the CLI went native, the
   `@anthropic-ai/claude-code` package is a thin wrapper; the binary is in a
   per-platform package named in its `optionalDependencies`. List versions with
   `npm view @anthropic-ai/claude-code versions --json`, then:

   ```bash
   D=.claude/work_files/cc-2.1.337 && mkdir -p "$D" && cd "$D"   # its own empty dir; git-ignored
   npm pack @anthropic-ai/claude-code-win32-x64@2.1.337          # ~170 MB download; ~380 MB unpacked
   tar -xzf anthropic-ai-claude-code-win32-x64-2.1.337.tgz       # -> package/claude.exe
   grep -a -o -E '.{60}isReplay:.{60}' package/claude.exe | head -1
   ```

   2.1.337 returns `isReplay:x(!0),wakeup_source:B(["loop_wakeup","schedule_wakeup"])…`
   — source. Pick the platform package for your machine (`-linux-x64`,
   `-darwin-arm64`, …). Delete the directory when you are done; **never remove
   it through a `node_modules` junction** (see the worktree gotchas).

Two cautions. **The minified aliases differ per version** (`P(!0)` on 2.1.332,
`x(!0)` on 2.1.337 are both `z.literal(true)`), so re-derive them from a schema
you understand, as in the habits above. And **a behaviour read on 2.1.337 is
the behaviour of 2.1.337**: if it decides something, confirm it against PATH
with a probe (§3) or a string that only the newer binary has, and write both
versions into the note.

### 2.2 `--help`

`claude --help` is the other reference, with one caveat proven in S-10:
**it can be stale.** It states that `--input-format` / `--output-format` "only
works with `--print`". They do not — the SDK omits `--print` entirely and the
CLI is fine with it. Treat `--help` as a strong hint and the bundle's arg
builder as the tiebreaker, then verify with a probe.

Flags that are real but hidden from `--help` exist (`--permission-prompt-tool`
is one). Absence from help is not absence from the CLI.

### 2.3 Contract note — `--permission-mode` (verified 2026-08-19, CLI 2.1.233)

The mode we pass per autonomy profile lives in `AUTONOMY_PERMISSION_MODE`
(`src/main/providers/claude.ts`), with the full reasoning. The facts behind it,
so the next person does not re-derive them:

- **The built-in default moved.** From **v2.1.228** (macOS/Linux/WSL) and
  **v2.1.233** on native Windows, a Pro/Max/Team session that passes no
  `--permission-mode` starts in **`auto`** — a classifier reviews each action
  instead of a person. Before those versions it started in Manual. This is why
  `ask` no longer inherits (#587): **no profile may leave the mode unset.**
- **Manual mode's config value is `default`; `manual` is an alias** added in
  v2.1.200. `--help` on 2.1.233 advertises only `manual`, but `default` is what
  the SDK, hooks and `permissions.defaultMode` use, and it is what `manual`
  normalizes to (the extension bundle's SDK carries a literal
  `manual -> default` mapping next to its enum). Prefer `default`.
- **`--help`'s "Allowed choices" list is a display list, not the validator.**
  2.1.233 lists `acceptEdits, auto, bypassPermissions, manual, dontAsk, plan`
  and omits `default` — yet `default` is accepted. Do not read a missing value
  as an unsupported one.
- **`--permission-mode` outranks every settings file**, so pinning the flag
  makes writing `permissions.defaultMode` redundant. (Also: an `"auto"` value in
  project or local settings is ignored outright.)
- **Probing a flag value costs nothing.** `claude --permission-mode <v>
  --version` validates the option and exits — no model call, no tokens. A bogus
  value errors, so acceptance is a real signal rather than a silent pass:

  ```bash
  for m in zzzbogus default manual auto dontAsk; do
    printf '%s => ' "$m"; claude --permission-mode "$m" --version 2>&1 | head -1
  done
  ```

Re-verify on a CLI major bump; this is exactly the drift class DESIGN §5.2
describes.

---

## 3. Existing probes

`spike/s09/` and `spike/s10/` are runnable and committed. Before writing a new
probe, read `spike/findings/s-09-permission-prompt-tool.md` §"Four false
negatives" — a `.cmd` shim, inherited `CLAUDE_CODE_*` env, a bracket-pasted
single-line prompt, and the trust dialog each produced a result indistinguishable
from "the flag does nothing".

**The transferable lesson: a silent result is indistinguishable from a broken
harness.** Assert that your input actually arrived *before* you read any verdict
out of a probe.

Text around a slash command, `$ARGUMENTS`/`$0`/`$1`, unknown commands, queued
messages and what `--append-system-prompt-file` does on a resume:
`spike/findings/2145-slash-command-args.md` (2.1.356).

`spike/probes/721/` (control protocol, MCP verbs) and `spike/probes/760/`
(attaching our own MCP server) are the other two sets. #760 collected the same
lesson twice more, in new shapes:

- **A verdict computed by substring can pass on the wrong evidence.** Three in
  one function: a bare `log.includes('"1"')` that matched timestamps; an
  `includes(SESSION_ID)` meant to prove *argv* that also matched the *env* line,
  so one question passed on another's evidence; and a log file never bound to
  the current run, so a stale one would report success while the run launched
  nothing. Bind every verdict to its own key AND to a per-run token.
- **A settle condition can be vacuously true.** `[].every(...)` is `true`, so
  "wait until no server is `pending`" settles instantly on an empty list — and
  the comparison built on it reported "nothing was lost" when there had been
  nothing to lose. Require the thing you are measuring to be *present* before
  you decide it is *settled*.
- ⚠️ **A `bypassPermissions` probe is not contained by its cwd.** #760's
  discovery probe ran in a temp directory and still enumerated the machine's
  other live Claude sessions, read `~/.claude/sessions/` and transcripts, and
  messaged six sessions across four projects. A cwd contains file writes at
  best. If a probe needs no tools, give it none — `--permission-mode default`
  and a prompt with no reason to act.

---

## 4. VS Code's built-in Git extension — the other CLI we shell out to

```
C:\Users\user\AppData\Local\Programs\Microsoft VS Code\<hash>\resources\app\extensions\git\
```

Added 2026-10-02 by the E24 Git v2 design pass (`docs/plans/e24-git-v2-design.md`
§2.1). **This is a different bundle from §1's** — it ships with VS Code itself,
not with the Claude Code extension — and it answers a different question: not
"what does a client send the agent CLI", but **"what exactly does a working git
GUI run, and how does it arrange what comes back"**.

Two files, and they split the work cleanly:

| File | Size | How to read it |
|---|---|---|
| `package.json` | ~93 KB | **Plain JSON, readable end to end.** 183 commands, 46 per-file menu entries, 19 per-group, 9 per-commit. This is the information architecture, and it is the more valuable half. |
| `dist/main.js` | ~757 KB | Minified. §1.1's rules apply — `grep -o` with fixed context widths, never `Read`. This is where the actual command lines live. |

**What `package.json` is good for:** every resource group (`merge` / `index` /
`workingTree` / `untracked`), every menu contribution point
(`scmResourceGroup`, `diffEditor/gutter/hunk`, `scm/history/title`,
`timeline/item/context`, `scm/artifact/context`), and every `when` clause. A
`when` clause is a *specification of state* — `scmCurrentHistoryItemRefHasRemote`
tells you the extension distinguishes a tracked branch from an untracked one at
the UI layer, which is a design fact we would otherwise have to rediscover.

**What `dist/main.js` is good for:** exact argv. The one the design pass took
verbatim, because getting it wrong fails silently:

```
git log --format=%H%n%aN%n%aE%n%at%n%ct%n%P%n%D%n%B -z \
        --shortstat --diff-merges=first-parent
```

`-z` is load-bearing: a commit body contains newlines, so records cannot be split
on one. `--shortstat` trails *after* the NUL. `--decorate=full --topo-order
--stdin` (refnames on stdin) is how it draws more than one branch in one graph.

**The rules are §1.4's, with one addition.** Read contracts, do not copy code
(this bundle is MIT, but the discipline is about understanding, not licence) —
and **verify against the `git` on PATH**, because VS Code supports a wide range
of git versions and guards behaviour by version check. Two of its edge cases are
worth knowing before you write a single git call, because each one's failure mode
is a blank screen with no error:

- **Root commits** have no parent, so they diff against the empty tree
  (`4b825dc642cb6eb9a060e54bf8d69288fbee4904`). Get it wrong and the repo's first
  commit shows an empty diff and says nothing about why.
- **Commit messages go in on stdin** (`commit --file=-`), never `-m`. A
  multi-line body with quotes in it is a Windows quoting bug waiting to happen.
