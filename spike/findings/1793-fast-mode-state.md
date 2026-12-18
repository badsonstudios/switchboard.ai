# `fast_mode_state` — how Claude Code reports fast mode (issue 1793)

**Read, not run.** 2026-12-14. PATH CLI **2.1.337** (`claude --version`),
`~/AppData/Roaming/npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe`,
and the VS Code extension `anthropic.claude-code-2.1.332`. No `claude` turn
was spent: Dan's rule for this run is no real turns.

Note the version: the issue cites 2.1.345 (the "fast mode draws from usage
credits" notice). The PATH CLI here is older than that; the field below is
already present on it, and nothing in the notice's release changes the stream
contract as far as the issue's release notes say.

## The answer

The CLI reports the **live** fast-mode state of a session in one field,
`fast_mode_state`, on two stream-json frames:

| Frame | Field | When |
|---|---|---|
| `{type:"system", subtype:"init"}` | `fast_mode_state` | every turn's init |
| `{type:"result", ...}` (success and the error subtypes) | `fast_mode_state` | every turn end |

Plus `fast_mode_disabled_reason` beside it on both (why fast mode cannot serve
right now), which Switchboard does not use.

The enum (`aSs` in this build), with the CLI's own `.describe()`:

```
B(["off","cooldown","on"]).describe("Fast mode state: off, in cooldown after
  rate limit, or actively enabled.")
```

Both frames declare it **optional** (`fast_mode_state:aSs().optional()`).
Current CLIs fill it on init and on every normal result path; one result path
(an empty pointer result) sends `fast_mode_state: void 0`, i.e. leaves it out.
So absent means "the CLI said nothing", never "off".

### It is the live verdict, not the setting

Every emitter computes it with `bPe(model, appState.fastMode)`:

```js
function bPe(e,o){let s=fl()&&jV()&&wDt(o,e)&&xk(e);
  if(s&&u5t())return"cooldown";if(s)return"on";return"off"}
```

`on` needs ALL of: a first-party provider (`fl()`), fast mode available to
this session (`jV()` — no disabled reason), the session's fast-mode flag on
for this model (`wDt`), and a model that supports it (`xk`). `cooldown` is the
same plus a rate-limit pause in effect. So `fastMode: true` in `settings.json`
that the CLI cannot honour (wrong provider, org disabled, unsupported model,
SDK opt-in missing) still reports `off`. That is exactly the "draws from usage
credits" question, so it is the right thing to show.

### A mid-session `/fast` is reported

The `result` emitters read the session's CURRENT app state (`o().fastMode`,
`V.fastMode`, `zt.fastMode`), so a toggle mid-session shows on the next
`result`. There is no dedicated "fast mode changed" stream message
(`fast_mode_changed` in the binary is a prompt-cache-break reason, not a
frame), and no control request reports it either.

### What the CLI's own consumers do with it

- **The CLI's remote-session reader** (`useRemoteSession`) reads it from
  `system:init` OR `result`, rejects anything not `on`/`cooldown`/`off`
  ("Ignoring fast_mode_state that is not on/cooldown/off"), and sets
  `fastMode = (state !== "off")` — **cooldown counts as on**.
- **The VS Code extension's webview** (`webview/index.js`: 7 ×
  `fast_mode_state`; `extension.js`: 0) keeps `fastModeState`, set from
  `system:init` (`?? "off"`) and from each `result` that carries it (absent
  leaves it alone), and draws its fast-mode marker for anything `!== "off"`,
  styled differently for `cooldown`, with the title "Fast mode enabled" /
  "Fast mode cooling down".

## The greps

```bash
B=~/AppData/Roaming/npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe
grep -a -o -F 'fast_mode_state' $B | wc -l                       # 23
grep -a -o -E 'aSs=f\(\(\)=>.{0,200}' $B | head -1               # the enum
grep -a -o -E 'function bPe\(.{0,200}' $B | head -1              # the verdict
grep -a -o -E '.{200}fast_mode_state.{200}' $B | sort -u         # every emitter
grep -a -o -E 'Ignoring fast_mode_state.{0,400}' $B | head -1    # remote reader
E=$(ls -d ~/.vscode/extensions/anthropic.claude-code-* | sort -V | tail -1)
grep -o -F 'fast_mode_state' $E/webview/index.js | wc -l         # 7
grep -o -E 'function t9e\(.{0,200}' $E/webview/index.js          # its titles
```

## A caveat worth knowing: the Agent SDK opt-in

In non-interactive mode — which is what Switchboard's stream sessions are —
the CLI's availability check (`ZW`) returns `sdk_opt_in_required` ("Fast mode
is not available in the Agent SDK") unless the session opted in: a
`fastMode: true` in the **flag** settings (`--settings`), or the session
opt-in path. With that reason, `bPe` says `off`. So a user whose own
`settings.json` has `fastMode: true` may well see **no badge** in Switchboard,
because the CLI is not running fast there. That is correct (no credits are
being drawn fast), and it is the CLI's answer, not ours.

## Live capture (issue 1962, 2026-12-18)

**CLI:** **2.1.352**, default model `claude-opus-5-5`, no fast-mode setting
anywhere (the user's `settings.json` has no `fastMode`), the app's stream-json
argument set. The same single stopped turn as
`spike/findings/1706-interrupt-hook.md`'s live capture
(`spike/probes/1962/probe1962.mjs`):

```
system:init  fast_mode_state="off"  fast_mode_disabled_reason="sdk_opt_in_required"
result       fast_mode_state="off"  fast_mode_disabled_reason="sdk_opt_in_required"
             (subtype error_during_execution; the field is there on an error result too)
```

So the shape is as read: a string on both frames, `fast_mode_disabled_reason`
beside it. And the caveat above is real, more so than the note guessed: an
ordinary switchboard session is not opted in, so Claude Code reports `off`
with `sdk_opt_in_required` **even with no fast-mode setting at all**. Today the
footer's "Fast mode" label will not show in a switchboard session unless the
session is opted in, and switchboard never opts one in.

**Not done, on purpose:** opting a session in (`fastMode: true` in the flag
settings) or typing `/fast`. Either could turn fast mode on, which draws from
usage credits, and `/fast` may write the user's settings file. So the `on` and
`cooldown` values are still read, not seen, and whether `/fast` works in an
SDK-mode session is still open. On 2.1.352 the binary's strings sit in a pool
apart from the code, so the opt-in logic (`ZW`, `bPe` on 2.1.337) cannot be
re-read by grep on this build; the strings are unchanged ("Fast mode is not
available in the Agent SDK", "Fast mode unavailable: sdk_opt_in_required").

## What a real capture would still have to confirm (as of 2026-12-14)

Point 1 is answered above (`off`, `sdk_opt_in_required`, and that with no
setting at all). Point 3 is answered for 2.1.352: the field is sent the same
way. Point 2 is still open.

Nothing here is load-bearing on a guess — the host shows only what the field
says — but three things were read, not seen:

1. What a Switchboard stream session reports with `fastMode: true` in the
   user's settings: `on`, or `off` with `fast_mode_disabled_reason:
   "sdk_opt_in_required"`.
2. Whether typing `/fast` into a Switchboard stream session toggles it at all
   in SDK mode, and that the next `result` carries the new state.
3. That the 2.1.345+ CLI (the credits notice) still sends the field the same
   way.

## What the host does (issue 1793's rule)

- `on`, `cooldown` → the footer's "Fast mode" badge; `cooldown` adds a
  "paused for the moment" sentence to the tooltip.
- `off` → nothing.
- absent, not a string, empty → no event; whatever was known stands.
- any other word → passed on, and the renderer shows nothing for it (the CLI's
  own reader ignores such a value too).
