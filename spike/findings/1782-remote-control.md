# 1782: Remote Control on a stream-json session we host

**Measured 2026-12-10, PATH CLI 2.1.337, no model turn.** Probe:
`spike/probes/1782/probe-remote-control.mjs` (modes `basic`, `keep`);
captures in `spike/probes/1782/captures/`. Read alongside the PATH binary's
`remote_control` handler and the VS Code extension 2.1.332's
`toggleRemoteControl` (both greppable, `docs/reference-implementations.md`).

Every URL, id and secret in the captures is reduced to its shape by the probe
before it is written (`<bridge-1>`, `https://claude.ai/code/<id>`). No work
secret was ever sent or received.

## The answer

| Question | Measured |
|---|---|
| Is `/remote-control` in the CLI's command list? | **No.** `initialize.commands` has 91 entries; the only one matching "remote" is `__remote-workflow` (server-launched sessions only). So the `/` menu cannot offer it from the CLI's list; ours is our own entry. |
| What does `initialize` say? | `remote_control_available: true`, `remote_control_auto_enable: false`, `remote_control_auto_connect_default: false`, `remote_control_auto_on_by_default: false` (plus `ide_rc_auto_enable_gate`). |
| Does it need a turn first? | **No.** Sent on a cold session (only `initialize` before it), it worked. |
| How long? | 601 ms the first time, 419 ms after an off/on, 410 ms reattaching. It waits on claude.ai, so it is a network round trip, not a 0-2 ms control verb. |
| What comes back? | `{session_url, connect_url, environment_id, bridge_epoch, bridge_session_id, keeps_session_on_exit}` (below). |
| Frames around it | `system:bridge_state {state:"ready"}` just BEFORE the answer, then `system:bridge_state {state:"connected", bridge_epoch}` ~200 ms after. |
| Enable while already on | Same `bridge_session_id`, same epoch, answered in 2 ms, no frames. Idempotent. |
| Disable | `success` with NO `response` key, ~430 ms. **No `bridge_state` frame at all.** The host must clear its own badge from the answer. |
| Disable while already off | `success`, 1 ms. |
| Off, then on again | A **new** `bridge_session_id` (a new remote session), `bridge_epoch` 2, same `environment_id`. |
| End the session (stdin closed), `keep_session_on_exit` unset | Exit 0, 1.5 s after stdin closed, **no frames**. |
| `keep_session_on_exit: true` | The answer says `keeps_session_on_exit: true`; ending the process looked identical from our side. |
| Reattach from a NEW process (`reattach_session_id` = the kept bridge id, `keep_session_on_exit: false`) | Worked: the **same** `bridge_session_id`, `bridge_epoch` 1, `keeps_session_on_exit: false`. Then off, then exit. This was also the clean-up of the kept session. |
| `remote_control_work_secret` asked of us? | **Never**, in either mode. See below. |

### The answer, as measured (shape)

```json
{"type":"control_response","response":{"subtype":"success","request_id":"sb-probe-2",
 "response":{"session_url":"https://claude.ai/code/<id>",
             "connect_url":"https://claude.ai/code?environment=<redacted>",
             "environment_id":"<env-1>","bridge_epoch":1,
             "bridge_session_id":"<bridge-1>","keeps_session_on_exit":false}}}
```

`session_url` is the address of this remote session on claude.ai; it is what
the extension shows and what "Copy link" copies. It is not a credential: it
opens only for the signed-in account. The capture keeps its shape only.

## Read off the code (not measured)

- **The handler** (binary): `enabled` is read by truthiness (`if(ye.enabled)`),
  so a non-boolean `enabled` would switch it ON. The app must send a strict
  boolean (the `mcp_toggle` lesson, `reference-implementations.md`).
- **`keep_session_on_exit`** becomes the bridge's `neverArchive`; on teardown
  the record is released with `keepRecord: neverArchive === true`. So with it
  unset, ending the local session ARCHIVES the remote one, and with it `true`
  the remote one stays listed on claude.ai. **Not verified on claude.ai** (the
  probe cannot see it).
- **The work secret.** The CLI asks the host for one
  (`control_request {subtype:"remote_control_work_secret", session_id}`) only
  through `onWorkSecretRefresh`, which exists only when the host passed a
  `work_secret` at enable. The extension answers with its own refresh callback
  or throws "refreshWorkSecret callback is not provided." (an error response).
  The CLI's side catches a failed answer and carries on with `null`. A host
  that never sends a work secret should never be asked; if it is, an error
  response is the extension's own answer.
- **Refusals** the handler can give: "Remote Control cannot be enabled from
  inside a remote session"; "Remote control isn't available in … yet …";
  "Remote Control initialization failed" (with the bridge's refusal reason when
  it has one, e.g. a policy refusal); "The conversation was cleared while
  Remote Control was being enabled; send the request again". These are written
  for a human; pass them through.
- **`bridge_state` later on.** `{state, detail?, bridge_epoch, failure_kind?,
  failure_cause?, recovered?}`. The extension clears its "on" state on
  `failed` or `policy_disabled` for the current epoch, and otherwise ignores
  the frame. Other states seen: `ready`, `connected` (`recovered: true` after
  a reconnect).
- **A `failed` frame does not always mean off** (2.1.337's `onStateChange`,
  found in review). On `failed`, if a bridge is attached the CLI marks it
  disconnected but KEEPS it, and may arm a rejoin; a later `connected` then
  carries `recovered: true` and logs "reconnected". The frame's
  `failure_kind` defaults to `terminal` when the bridge gave no kind; other
  kinds seen passed in the code include `auth`. So the extension's rule
  (clear on any `failed`) can hide the badge while the session is still
  reachable.
- **Approvals while it is on.** At enable the CLI forwards every pending
  `can_use_tool` over the bridge, and a phone answer resolves it through
  `injectControlResponse`, which sends the HOST a `control_cancel_request` for
  that id. The app already reads that as `permission-withdrawn` (1258), so an
  approval answered on the phone leaves switchboard's card.
- **Messages typed on the phone** enter through `onInboundMessage`, are queued
  with `bridgeOrigin: true`, and (with `--replay-user-messages`) come back to
  the host as a replayed `user` frame (`isReplay: true`, a uuid we never sent),
  which carries an `origin` only when one was set. **Not measured**: nobody
  can type on the phone from a probe. Whether the frame says "remote" in a
  readable way is unknown, so the app does not label it.

## Clean-up, proven

- `claude agents --json` before the probe: 3 entries (pids 30420, 39084,
  18040, all Dan's own interactive sessions). After both modes: the same 3,
  nothing added. No `claude.exe` of the probe's left in `tasklist`.
- Each process's scratch folder (`.claude/work_files/probe-1782-*`) was
  removed; no transcript was written (no turn ran).
- Remote side: every remote session the probe created was either switched off
  (`enabled:false`) or ended with `keep_session_on_exit` unset, and the one
  kept on purpose was reattached and then switched off and ended with
  `keep_session_on_exit:false`. Whether claude.ai's list shows any of them as
  archived could not be checked from here.

## What the app does with this (1782)

- Sends `remote_control {enabled, name}` with a strict boolean, never a
  `work_secret`, never `keep_session_on_exit: true`: ending the session in
  switchboard ends the remote one.
- Gives the verb 30 s (it waits on claude.ai), like `mcp_authenticate`.
- Shows "on" from the answer, "off" from the off answer, and drops to off on a
  `bridge_state` `policy_disabled`, or a `failed` whose `failure_kind` is
  `terminal` or absent, with the CLI's `detail` as the reason. A `failed` of
  any other kind is "reconnecting": the badge stays, drawn faint.
- Any `connected` / `ready` puts the badge back on, whatever the answers said
  (a turn-on that timed out on our side, a drop it recovered from, a turn-on
  overtaken by a turn-off), except a frame about the link the person's own
  turn-off ended. Showing the badge when it may not be needed is the safe way
  to be wrong.
- Refuses any `remote_control_work_secret` with an error response and a log
  line, never leaving it unanswered.
- Off after a restart: no `reattach_session_id` is ever sent.
