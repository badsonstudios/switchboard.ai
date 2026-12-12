# Issue 1809: setting the model and effort the instant a session is spawned

**CLI:** 2.1.337 on PATH, Windows 11, 2026-12-11. **Probe:**
`spike/probes/1809/probe1809.mjs`. No prompt was sent, so it cost no turn;
`claude agents --json` was identical before and after.

## The question

`start_session` with a model and effort sets both on a session spawned
milliseconds earlier, then hands it its task. The effort contract
(`1115-effort.md`) was measured on a session that had already answered
something. Do the same requests take when they are the first bytes the CLI
ever reads?

## What was measured

```
   13ms -> set_model sonnet
   14ms -> apply_flag_settings high
   14ms -> get_settings
  525ms <- apply_flag_settings high: success
  528ms <- get_settings: success applied={"model":"claude-opus-5-5","effort":"high"}
  530ms <- set_model sonnet: success
  530ms -> set_model no-such-model-1809
  530ms -> get_settings (after the unknown model)
  547ms <- get_settings (after the unknown model): success applied={"model":"claude-sonnet-5-5","effort":"high"}
  692ms <- set_model no-such-model-1809: error "Model 'no-such-model-1809' not found"
```

## What it means

- **Requests written at spawn take.** They wait in stdin and are answered
  about half a second later, when the CLI is up. Nothing has to be read first.
- **`set_model` is answered out of order.** Three requests written together
  came back effort, settings, model, and the `get_settings` between them still
  showed the OLD model. So a read-back is only meaningful after the
  `set_model` answer has arrived: wait for each answer before the next
  request. The app does (model, then effort, then the task).
- **An unknown model is REFUSED** (`error`, "Model '…' not found"), and the
  model in force does not change. This differs from an unknown effort LEVEL,
  which answers `success` and changes nothing (`1115-effort.md`). So for the
  model the CLI's own answer is evidence; for the effort only the read-back
  is.
- **The answers arrive in well under a second**, against a 10 second limit on
  each request. A request that does time out was still written, and is still
  ahead of the task in stdin, so it most likely applies: a timeout is "could
  not confirm", not "did not take".
