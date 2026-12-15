# 1660 — "couldn't save part of a session" and "earlier messages weren't loaded": what a stream-json client receives

**Date:** 2026-12-15. **Read, not run:** no `claude` turn and no probe was sent
(no subscription tokens in this run). Every fact below was read off:

- the PATH CLI, `claude --version` = **2.1.337 (Claude Code)**,
  `~/AppData/Roaming/npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe`
  (381,035,680 bytes), by `grep -a -o` with fixed windows
  (`docs/reference-implementations.md` §2.1);
- the newest unpacked VS Code extension, **`anthropic.claude-code-2.1.332`**,
  `webview/index.js` and `extension.js` (§1.1);
- the 2.1.332 release notes (`gh release view v2.1.332 --repo anthropics/claude-code`):
  - "Added a warning in VS Code and Desktop's Code tab when part of a session
    couldn't be saved, saying how to save it with `/compact`"
  - "Added a notice in VS Code and Desktop's Code tab when a resumed session's
    earlier messages weren't loaded, as the terminal already shows"

## The carrier, for both: `system` / `informational`

The CLI's outbound zod schema for the frame (2.1.337, quoted):

```
lo=f(()=>u({type:x("system"),subtype:x("informational"),content:n(),
  level:B(["info","notice","suggestion","warning"]).describe("Render level. 'info' shows
    only in transcript mode; 'notice' renders in inactive gray; 'suggestion' and
    'warning' are more prominent."),
  tool_use_id:n().optional()...,
  prevent_continuation:M().optional()...,
  tag:n().optional().describe("Opaque feature tag on a line a host may treat specially;
    absent on ordinary lines. Hosts ignore values they do not know."),
  ...
```

The converter from the CLI's internal system line to that frame
(`i4`, used beside both notices' emit sites):

```
function i4(e){...return{type:"system",subtype:"informational",content:Zl(e.content),
  level:e.level,...e.tag&&{tag:e.tag},...e.toolUseID&&{tool_use_id:e.toolUseID},...,
  uuid:e.uuid,session_id:j()}}
```

The 2.1.332 extension draws **every** `informational` frame whose `level` is not
`info` as a meta line (`HA(e)`: `e.level==="info"` → nothing; else the trimmed
`content`). It has no dedicated renderer for either notice:
`conversation_not_saved` 0 hits, `weren't loaded` 0 hits, `Run /compact` 0 hits
in both files. So "added in VS Code" means "the CLI started sending these
lines", not "the extension learned a new message type".

Switchboard today drops every `informational` frame
(`providers/claude-events.ts`: `// post_turn_summary / local_command: informational` → `[]`).

## Notice A — part of the session couldn't be saved

**Builder** (class `kv`, 2.1.337):

```
var iz={disk_full:{because:"the disk was full",first:"Free up space, then",isEndedByASavedRow:!1},
  quota:{because:"the disk quota was used up",...},
  not_writable:{because:"its file wasn\u2019t writable",first:"Fix that, then",...},
  in_use:{because:"another program had its file open",first:"Once it\u2019s closed there,",...},
  other:{because:"writing to its file failed",first:"Once that\u2019s over,",...}};
class kv{#e=!1;#t;next(e){if(e.type!=="result"){if(this.#e||=e.type==="system"&&e.subtype==="init",
  e.subtype==="compact_boundary"&&this.#t!=="manual")this.#t=e.compact_metadata?.trigger??"auto";return}
  ...try{if(!o||!_A()||Pm()||Ie(process.env.DISABLE_COMPACT)||!S("tengu_woolly_sundial",!0))return;
  let h=GCa(s);if(h===void 0)return;...
  let V={...i4(wu(`Part of ${A} couldn\u2019t be saved because ${g}. ${D}. If the session closes
    first, even on its own, /compact can\u2019t save it, and resuming can leave out earlier
    messages.`,"warning")),tag:"conversation_not_saved"};return c("print_refused_rows_notice"),V}...
```

**Emit site** (the headless loop, `runHeadlessStreaming`):

```
Jh=D.sdkUrl?void 0:new kv;
...if(D.outputFormat==="stream-json"&&D.verbose)try{...let nl=Jh?.next(no);if(nl!==void 0)
  await Se.write(nl);...await Se.write(no)...
```

So the frame would be, written to stdout immediately BEFORE the turn's `result`:

```jsonc
{"type":"system","subtype":"informational","level":"warning","tag":"conversation_not_saved",
 "content":"Part of this session couldn’t be saved because <cause>. Run /compact. If the session closes first, …",
 "uuid":"…","session_id":"…"}
```

Not written to the transcript: it is about a write to the transcript failing,
and it goes out through `Se.write` (stdout) only.

**⚠️ BUT THE CLI DOES NOT SEND IT TO A HOST LIKE SWITCHBOARD.** The first
condition after "a turn ran" is `_A()`:

```
function _A(){return fr()||Oi()}
function fr(){let e=t();return e.entrypoint==="claude-vscode"&&!e.childSession&&!e.claudecode}
function Oi(){return rL()&&!Ng()}
function rL(){let e=rs();return e!==void 0&&wIe.has(e)&&!t().childSession}
wIe=new Set(["claude-desktop","claude-desktop-3p"])
function rs(){return t().entrypoint}
```

The notice is sent only when the CLI's entrypoint is `claude-vscode`,
`claude-desktop` or `claude-desktop-3p` — exactly the release note's "VS Code
and Desktop's Code tab". Switchboard sets no `CLAUDE_CODE_ENTRYPOINT`
(`grep -rn ENTRYPOINT src/main` → nothing outside the transcript schema), so a
Switchboard session is none of those, and **this frame never reaches it**.

(A second `_A` exists in another module, returning `"off"`/`"forced_on"`
strings; under `!_A()` a non-empty string would block the notice for every
host, which contradicts the release note. The boolean one above sits in the
same release's host-detection cluster and is the one read here.)

**Verdict: NOT BUILT.** The shape is clear, and it is clear that we are not
sent it. A renderer for it would be code no real session can reach, with no
way to produce the frame on demand. The only way to receive it is to tell the
CLI it runs inside VS Code or Claude Desktop, which is impersonation and
changes other behaviour keyed on the same entrypoint; that is Dan's call, not
this ticket's. If a later CLI widens `_A()`, the recognition is one `tag`
comparison: `subtype === "informational" && tag === "conversation_not_saved"`,
and the `cli-notice` block below takes it as a second kind.

What a probe would need to capture to settle it: one stream-json session with
Switchboard's exact flag list whose transcript write fails (a read-only
transcript file, `not_writable`), and whether the `conversation_not_saved`
frame arrives before `result`. Prediction from the code: it does not.

## Notice B — a resumed session's earlier messages weren't loaded

**Builder** (2.1.337):

```
function kba(e="Earlier messages in this session"){return`${e} weren't loaded. Claude won't
  see them, so repeat anything it still needs.`}
function vba(e){return kqr(e)?[{...It(kba(),"warning"),persist:!1}]:[]}      // the terminal's
```

**The headless (stream-json) path** — class `jn`, built by the query engine
from the load's cut and asked once per incoming user message:

```
V=e.loadCutOffAt===void 0?void 0:new jn(e.loadCutOffAt)
...if(yield*J1l(Ce),V)yield*await V.tell(h,$e,Ge);
class jn{loadedAs=j();cutOffAt;heldAtCuts;constructor(e){this.cutOffAt=e}
 async tell(e,o,s){try{let{cutOffAt:g}=this,_=e.cuts();
  if(o.some((F)=>ea(F)&&F.cutOffAt===g))return this.heldAtCuts=_,[];
  ...if(!(this.heldAtCuts!==null&&j()===this.loadedAs&&!zT()&&s?.localStdinOrigin===!0&&
    !!s.ownWordUuids?.length&&Sjt({...s,ownWord:!0})&&s.uuid!==void 0&&S(pl,!0)))return[];
  let w=Date.parse(g)/1000,v=zx(w,!0,!0,!0),
  O=kba(v?`Messages in this session from before ${v}`:void 0),
  I={...It(O,"warning"),cutOffAt:g},A=await KM(e,[I],{keep:...});
  return this.heldAtCuts=_,c("headless_cut_off_notice"),A.filter(ea).map(i4)}...
function ea(e){return e.type==="system"&&e.subtype==="informational"}
```

`cutOffAt` comes from the load: a transcript row whose parent is missing from
what was loaded (`kfn`, `Sfn=Symbol("cutOff")`), i.e. the chain back to the
start of the conversation is broken.

There is NO host gate here (no `_A()`); the gates are about the message:
`localStdinOrigin` is set for an ordinary stdin user message
(`u1s`: not remote IO, no `origin`, not `is_meta`, no `inbound_origin`, no
`client_platform`), and `s.uuid` must be present — Switchboard sends a `uuid`
on every user envelope (#490, `claude-protocol.ts`).

So a stream-json client receives, after the first message the user sends to a
resumed session whose earlier rows could not be loaded:

```jsonc
{"type":"system","subtype":"informational","level":"warning",
 "content":"Messages in this session from before <when> weren't loaded. Claude won't see them, so repeat anything it still needs.",
 "uuid":"…","session_id":"…"}
```

or, when the cut has no usable time, the same with
`"Earlier messages in this session weren't loaded. …"`. **No `tag`.**

Residual unknowns, none of which can make us show a WRONG row:
- `Sjt(...)` and the feature flag `tengu_quirky_pine` (`S(pl,!0)`, default on)
  were not traced; if either says no, the frame is not sent and nothing shows.
- `zx(w,!0,!0,!0)`'s exact date wording was not traced; the recogniser accepts
  any short single-line `<when>`.
- `KM(...)` appends the line to the conversation's rows; whether that reaches
  the JSONL (and so a History reload) was not established. Switchboard reads
  this notice from the STREAM only; a transcript line of this kind is not read.

**Verdict: BUILT, stream only.** The frame shape is the schema above; the
recognition is the CLI's own sentence template (`kba`), anchored at both ends,
because the frame carries no tag. If the CLI rewords it, the row stops
appearing — fail-open, never a wrong row.

## How Switchboard reads it (issue 1660)

- `providers/claude-cli-notices.ts` recognises an `informational` frame as a
  known notice and returns `{kind, text}`; anything else returns nothing and the
  frame stays dropped (the 2.1.332 extension draws every non-`info` line;
  Switchboard deliberately does not — see the handoff).
- One `cli-notice` feed block with a `kind`, so issue 1707's "gave up
  compacting" notice (and Notice A, if the CLI ever sends it to us) is a second
  kind beside this one.
