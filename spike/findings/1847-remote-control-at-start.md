# 1847: can Remote Control be turned on the moment a session starts?

**Measured 2026-12-12, PATH CLI 2.1.337, no model turn.** Probe:
`spike/probes/1782/probe-remote-control.mjs noinit` (the 1782 probe with one
more mode); capture `spike/probes/1782/captures/noinit.json`, redacted the same
way as the others.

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
