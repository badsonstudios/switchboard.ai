# `system:init.apiKeySource` — what it can say (issue 1920)

**Read, not run.** 2026-12-14. PATH CLI **2.1.337** (`claude --version`),
`~/AppData/Roaming/npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe`.
No `claude` turn was spent: Dan's rule for this run is no real turns, and the
binary settled every question below.

## The answer

| Value | What it means (the CLI's own `.describe()` text, paraphrased) | Emitted today? |
|---|---|---|
| `none` | No API key in use: a claude.ai login (the subscription), a bearer token, or a third-party cloud provider | yes |
| `ANTHROPIC_API_KEY` | The `ANTHROPIC_API_KEY` environment variable. Also reported for a key passed through `CLAUDE_CODE_API_KEY_FILE_DESCRIPTOR` (the resolver returns the same label for both) | yes |
| `apiKeyHelper` | The configured `apiKeyHelper` command in Claude Code settings | yes |
| `/login managed key` | An API key created and stored by `/login` with an Anthropic **Console** account | yes |
| `user`, `project`, `org`, `temporary`, `oauth` | "legacy members that current CLIs never emit; they remain only so the type stays backward compatible" | no |

**Can it be absent?** Not on this CLI. The init schema declares it
non-optional (`apiKeySource:gt()`, no `.optional()`), and the emitter fills it
from a resolver that returns `"none"` when anything throws. An older CLI, a
hand-written frame, or another provider can still leave it out, so the host
must treat absent as "unknown", not as "subscription" and not as "key".

## The greps

```bash
B=~/AppData/Roaming/npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe

# 1. count (a zero is a finding): 31 in the binary
grep -a -o -F 'apiKeySource' $B | wc -l

# 2. the init schema — the field is NOT optional
grep -a -o -E 'type:x\("system"\),subtype:x\("init"\).{0,30}' $B
#   type:x("system"),subtype:x("init"),agents:P(n()).optional(),apiK
grep -a -o -E 'apiKeySource:gt\(\).{0,10}' $B | sort | uniq -c
#   1 apiKeySource:gt(),startup_t

# 3. the enum and its description (B = z.enum in that module)
grep -a -o -E 'gt=f\(\(\)=>B\(\["ANTHROPIC_API_KEY".{1400}' $B | head -1
#   gt=f(()=>B(["ANTHROPIC_API_KEY","apiKeyHelper","/login managed key","none",
#     "user","project","org","temporary","oauth"]).describe("Where the credential
#     used for API requests came from: 'ANTHROPIC_API_KEY' (environment variable),
#     'apiKeyHelper' (the configured helper command), '/login managed key' (an API
#     key created and stored by /login with an Anthropic Console account), or
#     'none' (no API key in use - e.g. claude.ai OAuth login, a bearer token, or a
#     third-party cloud provider). 'user' | 'project' | 'org' | 'temporary' |
#     'oauth' are legacy members that current CLIs never emit; ...")

# 4. what fills it on init: never throws, "none" on failure
grep -a -o -E 'function MDt\(\).{120}' $B
#   function MDt(){return Gm().source}function Gm(e={}){try{return J1(e)}
#     catch{return{key:null,source:"none"}}}

# 5. the resolver: the only four values it returns
grep -a -o -E 'function J1\(.{1500}' $B | head -1
```

## How it resolves (`J1`), and what that means for the badge

- Non-interactive / SDK mode (what Switchboard's stream sessions are): an
  `ANTHROPIC_API_KEY` in the environment is used **without** the interactive
  "use this key?" approval (`HIo()` is "non-interactive and not the VS Code
  client"). So a stray variable in Switchboard's environment really does put
  the session on per-token billing, which is issue 1920's premise.
- When the source is `ANTHROPIC_API_KEY` or `apiKeyHelper`, the OAuth login is
  switched off for the session (`ka()` returns false when either is present,
  barring one guard, `efe()`, that was not chased), so the subscription is
  genuinely not in use.
- A third-party provider (Bedrock, Vertex, ...) reports `none`.

### The one caveat, recorded rather than acted on

The CLI's own `/status` screen can label a reported key `"· not in use"`
(`RPe(tokenSource, apiKeySource)`), in a few corners: a gateway base URL, an
active hybrid helper, or a claude.ai OAuth login that is still active. The
`system:init` message does not carry that verdict, only the source. Switchboard
shows what init says (P7: display what the CLI reports, decide nothing), so in
those corners the badge would say "Billing an API key" while the CLI's `/status`
says the key is unused. The tooltip tells the user to check `/status` for the
CLI's own word. Not worth more than that until someone hits it.

## What the host does with each value (issue 1920's rule)

- `none` → nothing.
- absent, not a string, or empty → nothing, and nothing already known changes
  (an init without the field is "the CLI said nothing", not "back on the
  subscription").
- `ANTHROPIC_API_KEY`, `apiKeyHelper`, `/login managed key` → the badge, with a
  tooltip naming that source and how to undo it.
- anything else (the legacy five, or a value a future CLI adds) → the badge
  with the generic "an API key" wording plus the CLI's own word. Fail safe and
  quiet: the CLI's own schema says every value but `none` is a key in use, so
  hiding an unknown one would be the wrong direction; one small badge is the
  quiet version of telling the user.

## The reference extension

`anthropic.claude-code-2.1.332`: `extension.js` and `webview/index.js` each
contain **0** occurrences of `apiKeySource` (`grep -o -F | wc -l`, a fixed
string, so not the wide-window trap of §1.1). The VS Code client does not read
the field; the CLI binary is the only source.
