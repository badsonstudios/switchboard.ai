# Issue 2430: our tool server under a private name, on the real adapter

2026-12-30, Windows 11, `@agentclientprotocol/codex-acp@2.18.0` with `@openai/codex@0.180.0`.
Probe: `spike/probes/2430/probe-private-name.mjs`. **No turn was run**: only `initialize` and
`session/new`, with settings of the probe's own.

| Case | The session | Our server | The repository's own `switchboard` |
|---|---|---|---|
| No config in the repository | opens | started | none |
| The repository's `.codex/config.toml` has a server called `switchboard` | opens | started | started, beside ours |
| An inherited `CODEX_CONFIG` with a server of the user's | opens | started | none; the user's own one started too |

- The config is the app's own (`codexConfig`), with one approval entry per tool under the private name.
  Codex takes it: a server name with an underscore and hex digits, and an entry for a server that is
  attached in the same `session/new`.
- `initialize` announces `sessionCapabilities.systemPrompt`, and `session/new` takes ours.

**Not seen, because it needs a turn:** that a tool approved this way really runs without a question. That
it did under the plain name was measured for issue 2343 (`2343-other-ais.md`).
