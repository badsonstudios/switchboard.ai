# Issue 1629: `claude mcp add-json <name> -` reads the server from stdin

**Probe:** `spike/probes/1629/probe-add-json-stdin.mjs`
**CLI:** 2.1.337 (PATH, `C:\Users\…\npm\claude.cmd`), Windows 11 native
**Date:** 2026-12-09
**Cost:** no model turn. `claude mcp add-json/remove/get` only read and write
config. Every add was **project** scope in a throwaway folder under `C:\tmp`,
with fake secrets; the folder was deleted and `claude mcp get sb-probe-1629`
plus a grep of `~/.claude.json` confirmed nothing was left behind.

---

## The one-line answer

It works, through the same `cmd.exe /d /s /c` route the app uses for `claude
mcp add`. The JSON is written to the config **verbatim**, so Switchboard
builds the same shape `mcp add` would have written. The "not available inside
a Claude Code session" guard is keyed on **`CLAUDE_CODE_CHILD_SESSION`**, not
on `CLAUDECODE`.

## What was measured

| Case | Result |
|---|---|
| stdio `{type, command, args, env}` on stdin | exit 0, `Added stdio MCP server … to project config`; written as given |
| stdio without `type` | exit 0; written without `type` (so we always send it) |
| http `{type, url, headers}` | exit 0, `Added http MCP server …` |
| sse `{type, url, headers}` | exit 0, `Added sse MCP server …` |
| `-s project` before the name | works |
| `-s project` after the trailing `-` (`add-json NAME - -s project`) | works too |
| same name twice | exit 1, `MCP server sb-probe-1629 already exists in .mcp.json` (same words as `mcp add`) |
| empty stdin | exit 1, `There is no JSON on stdin. Pipe it in, or pass it as the argument.` |
| invalid JSON | exit 1, `Invalid configuration: not a JSON object. Check its quotes, commas and braces.` |
| stdio without `command` | exit 1, `Invalid configuration: command: expected string, received undefined` |
| unknown subcommand (`add-jsonx`) | exit 1, `error: unknown command 'add-jsonx'` then `(Did you mean add-json?)` |
| a non-JSON argument instead of `-` | exit 1, same "Invalid configuration: not a JSON object" (what a CLI that predates stdin support would do with the `-`) |

### What `mcp add` writes, for parity (same session, same folder)

- stdio, no env: `{type:"stdio", command, args:[…], env:{}}`
- stdio, no args: `args: []`
- http, no headers: `{type:"http", url}` (no `headers` key)

`buildAddJson` builds exactly these, so a server looks the same in `.mcp.json`
whichever route added it.

### The session guard

Read off the binary first (§2.1 of `docs/reference-implementations.md`): the
`add-json` action calls `refusedFromSession()` before reading stdin, and that
function is `return env.CLAUDE_CODE_CHILD_SESSION ? <refusal> : undefined`.
Then measured, from inside a Claude Code session where both variables were set:

| Environment of the child | Result |
|---|---|
| inherited (`CLAUDECODE=1`, `CLAUDE_CODE_CHILD_SESSION=1`) | exit 1: *Reading the JSON from stdin is refused inside a Claude Code session, because its permission prompt would not show the server. Run the command outside the session.* |
| `CLAUDECODE` removed, `CLAUDE_CODE_CHILD_SESSION` kept | same refusal |
| `CLAUDE_CODE_CHILD_SESSION` removed, `CLAUDECODE` kept | exit 0, server added |

Switchboard only inherits that variable when it was itself started from inside
a Claude Code session (a dev run from a session's terminal). The guard protects
a permission prompt the add route never shows, so the app removes the variable
for this one child and nothing else.

## What the app does with it

`src/main/providers/claude-mcp-add.ts`:

- CLI `>= 2.1.327` (the release that added stdin, per its release notes): `mcp
  add-json -s <scope> <name> -` with the JSON on stdin and
  `CLAUDE_CODE_CHILD_SESSION` removed. Older or unreadable version: the #714
  `mcp add … -e … -H …` route.
- One fallback to the argv route when the stdin route fails with `unknown
  command 'add-json'` (a backstop for a misread version). Every other failure
  (already exists, invalid configuration, timeout) is returned as it is. That
  includes the session-guard refusal: with the variable removed, a refusal
  would be a future CLI declining on purpose, and `mcp add` has no guard, so
  falling back would quietly put the secrets back on the command line.
- The log line says which route ran and the CLI version, never a value.

## Not measured

- A CLI older than 2.1.327: none is installed here. The version gate keeps one
  off the stdin route; the fallback covers a CLI with no `add-json` at all.
