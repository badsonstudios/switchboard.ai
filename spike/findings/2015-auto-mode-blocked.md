# 2015 — "auto mode blocked a step and Claude stopped": what a stream-json host receives

**Date:** 2026-12-18. **Read, not run:** no `claude` turn and no probe was
sent. Sources:

- the PATH CLI **2.1.352** (`claude --version`), strings only: it ships
  compiled bytecode, see `2006-autocompact-thrashing.md` for the method;
- the CLI bundled in the VS Code extension **2.1.332**, which still has its
  source (code read there, strings then confirmed in 2.1.352);
- the release notes, `gh release view v2.1.347 … v2.1.352 --repo anthropics/claude-code`.

## 1. Each refusal: `system` / `permission_denied`

Schema (2.1.332, `ZW`), quoted:

```
{type:"system", subtype:"permission_denied", tool_name, tool_use_id,
 agent_id?  "Subagent ID when the denied tool call originated inside a subagent.",
 decision_reason_type?  "Discriminator from PermissionDecisionReason (e.g. 'classifier', 'asyncAgent', 'mode', 'rule').",
 decision_reason_code?  (closed set; the auto_mode_* codes "come with decision_reason_type 'classifier'"),
 decision_reason?  "Human-readable reason from the deciding component, when available.",
 message  "The rejection message returned to the model in the tool_result.",
 uuid, session_id}
```

Its description:

> Emitted when a tool call is auto-denied without an interactive permission
> prompt (e.g. auto-mode classifier, dontAsk mode, headless-agent auto-deny, or
> a deny rule). With a permission prompt surface (stdio/SDK canUseTool), the
> 'ask' path surfaces via a can_use_tool control_request and this event covers
> the 'deny' short-circuit. … Best-effort advisory: in rare races a denial can
> book without a frame or a frame can lack a booking twin —
> result.permission_denials is the authoritative record.

Emit site (2.1.332): the turn's `canUseTool` wrapper, on every `deny` that is
not a person's answer:

```
if(nt.behavior==="deny"&&vwa(nt)&&!LRe(nt))mt({type:"system",subtype:"permission_denied",
  tool_name:ue.name,tool_use_id:Ct,agent_id:Y.agentId,decision_reason_type:nt.decisionReason?.type,
  decision_reason_code:URe(nt.decisionReason),decision_reason:vEt(nt.decisionReason),message:nt.message});
```

2.1.352's `decision_reason_type` text confirms the frame still exists: "The
type also lists auto_mode_ values, which are sent on system/permission_denied
only, never on this request."

`decision_reason_type === "classifier"` is auto mode's check. A deny rule is
`"rule"`; those are not this issue.

## 2. The turn's record: `result.permission_denials`

```
permission_denials: O(gk())     gk = {tool_name, tool_use_id, tool_input}
```

Required on every `result` (empty when nothing was denied). No reason and no
type. 2.1.352 adds a related internal field: "Why is_error is true although
result has the final assistant text: some actions did not run because auto
mode could not check them. permission_denials lists them with
auto_mode_unchecked." That case arises only where nobody can be asked, which
is not a Switchboard session (it answers `can_use_tool`).

Also on `result` (2.1.332): `stopped_by_permission_check: true` — "A
permission check ended this turn by itself … Today only auto mode does so,
after a run of responses for which it got no usable safety verdict." Not read
by this build; the denials already say it.

## 3. The 2.1.347 allow prompt: handed to the host as a `can_use_tool`

Release note 2.1.347: "Added a prompt to allow an action that auto mode
blocked, shown when Claude stops without it." 2.1.348 and 2.1.349 refined it
(pipes, `&&`, subagent blocks). 2.1.347's Remote Control line ("Claude Desktop
and VS Code sessions showing as idle while an auto mode prompt waits") says the
prompt reaches SDK hosts.

2.1.352's `can_use_tool` request schema has a field described, just before
"Requests permission to use a tool with the given input.":

> Set when Claude doesn't wait for the answer, as for a call that auto mode
> blocked in a turn that has ended. A host can leave its message box in place.

So the choice is **delegated to a stream-json host as an ordinary
`can_use_tool`**, after the turn's `result`. Switchboard already answers
`can_use_tool` with its approval bar (Allow / Allow all (this session) / Deny),
and its status machine already moves a card to `needs-permission` when one
arrives after a turn (issue 1359's background-helper path).

**Not readable from the bytecode, and so not built on:**

- the field's NAME (the string pool keeps descriptions apart from keys);
- whether the prompt is gated to some entrypoints (as issue 1660's save
  warning is gated to VS Code and Claude Desktop). Switchboard's sessions run
  with entrypoint `sdk-cli`;
- what an Allow then does (runs the call at once, or on the next turn). The
  strings "This covers one run." / "It covers the rest of this session, in this
  folder" and "The call that auto mode blocked was not run: …" suggest the CLI
  runs it itself.

Settling those takes one real turn (below). No Allow once / Always allow
buttons were built: if the CLI hands the choice over, the approval bar is
already the delegated channel; if it does not, the notice says where the
decision lives.

## 4. ⚠️ Can a Switchboard session be in auto mode at all?

Switchboard never launches Claude Code in auto mode: it always passes
`--permission-mode` (`default` / `plan` / `acceptEdits` / `bypassPermissions`,
`claude-modes.ts`), refuses `--permission-mode` among a person's own launch
options (`shared/claude-extra-args.ts`), and never sends `set_permission_mode`.
So auto mode can only come from a change made OUTSIDE Switchboard while the
session runs. Remote Control (on for every Claude session since issue 1847) is
the likely route: from claude.ai or the phone the mode can be changed. Not
verified. On this machine, 3 transcripts with entrypoint `sdk-cli` show
`permissionMode: "auto"` (a mid-session switch, 2.1.337), but nothing shows
whether Switchboard ran them.

If no route exists, the notice is unreachable and harmless (it never draws).

## Built

- `providers/claude-auto-mode-blocks.ts` remembers each `permission_denied`
  with type `classifier` and, at the turn's `result`, lists those the result's
  `permission_denials` confirms: tool, what it would act on (`command`,
  `file_path`, `notebook_path`, `path`, `url`), and the CLI's reason. Emitted as
  a `cli-notice` of kind `auto-mode-blocked` after the turn's end.
- The turn still ends `done`, unchanged, so everything that keys on "turn
  ended" (dispatch results, the waiting-note clearer, the AI label, the
  repeated-failure detector) fires as before. The notice that follows maps to a
  `blocked-steps` status event, which moves a `done` card to `needs-input`, so
  the attention readout and the pill route the user to it.
- The `Stop` hook is synchronous on stream sessions and usually lands BEFORE
  the `result`, and late hooks (async `PostToolUse`, the idle `Notification`)
  can land after. So the session manager holds that `needs-input` (a
  `blockedWait` pin) until a prompt, main-thread output or a held request
  arrives. Both orders are tested at the manager level.
- Accepted cost: a double cue, the finished sound and then the needs-you one.
  A post-turn `can_use_tool` already does `done -> needs-permission` the same
  way.
- An interrupted turn whose steps were refused before the interrupt still shows
  the line and still waits; left as is (the user is at the keyboard anyway).
- Fail-open: no frames, malformed frames, an older CLI, or a refusal the result
  does not confirm means nothing is drawn and the turn ends `done`.

## What a real turn would settle

One auto-mode session (started from a terminal with `--permission-mode auto`
and Switchboard's other flags, or switched by Remote Control) asked to run
something the classifier refuses, e.g. a recursive delete outside the folder:

1. the `permission_denied` frame and the `result.permission_denials` entry,
   byte for byte;
2. whether a `can_use_tool` follows the `result`, its new field's name, and
   what an Allow answered to it does.
