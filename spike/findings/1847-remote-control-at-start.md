# 1847: can Remote Control be turned on the moment a session starts?

**Measured 2026-12-12, PATH CLI 2.1.337.** Probe:
`spike/probes/1782/probe-remote-control.mjs noinit` and `busy` (the 1782 probe
with two more modes); captures `spike/probes/1782/captures/noinit.json` and
`busy.json`, redacted the same way as the others. `busy` runs one short haiku
turn; `noinit` runs none.

## Why it needed measuring

Issue 1847 turns Remote Control on for every Claude session by a setting. The
1782 findings say `remote_control` works "on a cold session (only `initialize`
before it)". The app sends `initialize` only when "Suggest my next prompt" is
on, and the CLI says nothing between the spawn and the first prompt, so there
is no engine event to wait for. The question was whether the request can be
written straight after the spawn with nothing before it.

## The answer

| Question | Measured |
|---|---|
| `remote_control {enabled:true, name}` written 12 ms after the spawn, with NO `initialize` and no wait | **`success`**, 1.7 s after the spawn (that is the CLI starting up; the verb itself is the same ~0.4-0.6 s round trip). Same answer shape as 1782: `session_url`, `connect_url`, `environment_id`, `bridge_epoch: 1`, `bridge_session_id`, `keeps_session_on_exit: false`. |
| Frames around it | `system:bridge_state {state:"ready"}` just before the answer, `{state:"connected", bridge_epoch:1}` ~200 ms after. Unchanged from 1782. (A `background_tasks_changed` with an empty list also arrived; unrelated.) |
| `remote_control {enabled:false}` afterwards | `success`, no `response` key, 487 ms, no frame. Unchanged. |
| End of session | exit 0. |

So the app turns it on when the live session is bound to its card, without
waiting for anything.

## The two other ways a session starts (`busy` mode, capture `busy.json`)

The first measurement is a new, idle session. The app also starts sessions
with a prompt already on its way (a briefing), and with `--resume` (every card
after a restart). The 1782 findings list a refusal "The conversation was
cleared while Remote Control was being enabled", so both were measured.

| Question | Measured |
|---|---|
| `remote_control {enabled:true}` and a `user` message written in the same tick | **`success`** at 1.1 s; `bridge_state` `ready` then `connected` as usual; the turn ran and ended `success` (one short haiku reply). The enable was answered while the turn was already `requesting`. |
| `--resume <that conversation>`, then `remote_control {enabled:true}` at once | **`success`** at 0.9 s, a new `bridge_session_id` (a new remote session, as after any off/on), `bridge_epoch: 1`. |
| Disable in both | `success`, no payload, ~0.4-0.5 s. |

The capture keeps only the shape of the turn's frames (`system:init`,
`assistant`, `result`): they list this machine's tools and say what the model
said, neither of which is what this measures.

## Not measured

- Whether a remote session that is turned on before any prompt shows the
  conversation correctly on claude.ai once a prompt runs. Nothing in the frames
  suggests otherwise; it is a hand test.
- Many sessions turning it on at once (a restart with a dozen cards). Each is
  its own process and its own request; no limit was looked for.

## Clean-up

The probe's session was switched off and then ended with
`keep_session_on_exit` unset; the process exited 0 and its scratch folder was
removed. `claude agents --json` listed only Dan's own sessions afterwards.
