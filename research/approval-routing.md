# Can a worker session's approvals and questions be answered from its PM or the Operator?

Research ticket: issue 2239. Research date: 2026-12-25.

How to read the marks in this note:

- **[V]** Verified. I read the primary text myself (the raw Markdown of the official doc page, the changelog, source code, or the pull request).
- **[E]** Excerpt. A helper agent fetched the primary page, but the quote came back through a summarising tool. Re-read the page before building on the exact words.
- **UNVERIFIED** Not confirmed from a primary source. Secondary coverage, or my own reading of code that a live test must confirm.

Versions read: the official docs and changelog as served on 2026-12-25 (latest release listed: 2.1.358). CLI source code was read from the 2.1.332 binary that ships inside the VS Code extension. The installed CLI is 2.1.358, which is bytecode, so only its strings were checked. No live session was started for this note.

---

## Short answer

| Where the human answers | Can a worker's request be answered there? |
|---|---|
| **PM, inside our own window** | **Yes. Already built** (PR 2199). Our app draws it, no AI in the path. |
| **Operator, inside our own window** | **Yes, by the same method.** Nothing in the CLI limits it. It is our screen. |
| **Phone, in the worker's own session** | **Yes. Works today** if that worker has Remote Control on. Cost: one entry per worker in the phone's list. |
| **Phone, in the PM's or Operator's session** | **Not directly. Possible only with caveats.** Claude Code has no feature that shows session B's permission prompt inside session A when A and B are separate sessions. Anthropic's own manager product says so in plain words. |

What "possible only with caveats" means for the phone:

1. **Claude Code has no supported way to move a prompt between separate sessions.** Every first-party route (Remote Control, channels, hooks, the permission prompt tool) carries only the prompts of the session it is attached to.
2. **The one first-party exception needs the worker to live inside the manager's process.** Subagents and in-process agent-team teammates show their prompts in the lead session, and since 2.1.336 that works from the phone. Our workers are separate sessions, so this does not apply without changing the session model.
3. **There is one route built only from documented parts that keeps the human as the approver.** Our MCP server offers a "consent tool" marked `anthropic/requiresUserInteraction`. The manager AI can raise it but can never approve it. Claude Code then shows a real permission prompt in the manager's session, and Remote Control forwards that prompt to the phone. The human's tap there is the answer. Our server checks the request and passes the answer to the worker. This needs a live probe before anyone builds it. Details in section 2, route A.
4. **A second route would keep the AI out entirely, but it is not confirmed.** MCP elicitation from our own server in the Operator's session. The CLI has code to forward an elicitation over Remote Control, but it sits behind a server-side feature flag and the docs do not promise that the phone app shows it. Section 2, route B.
5. **The plain version, "the manager AI passes on the human's typed yes through a tool", works technically and is the one thing every source warns against.** Anthropic's own phone-approval feature is built so that the typed yes never reaches the model. Section 4.

One correction to the question that started this ticket: **Dispatch is retired.** The official desktop doc says "Dispatch is retired. To send work from your phone, see Claude Code on mobile." [V] Only Remote Control, cloud sessions and Projects remain.

---

## 1. What Claude Code itself offers

Summary table first, details below.

| Mechanism | Whose prompts it carries | Can the human answer on the phone? | Crosses to another session? |
|---|---|---|---|
| Remote Control | The connected session's own, plus its subagents and in-process teammates | Yes: permission prompts and `AskUserQuestion` questions | No |
| Agent teams | Teammates' prompts appear in the lead session | Yes for in-process teammates, from 2.1.336 | Only inside one team (one process tree) |
| Subagents | Shown in the main session, naming the subagent | Yes, as part of that session | Only inside one session |
| Background sessions / agent view | Each session keeps its own. Agent view lists who needs input | Only by connecting that session | No. A permission prompt must be answered by attaching to that session |
| Claude Projects (Anthropic's manager) | Each thread keeps its own | Yes, inside the thread | **No, stated outright** |
| Channels permission relay | Only the session the channel is attached to | Yes, in a chat app (not the Claude app) | No |
| Hooks (`PermissionRequest`, `PreToolUse`, `Elicitation`) | The session they run in | No screen of their own. They can decide by code | Only if your own code carries it |
| `--permission-prompt-tool`, SDK `canUseTool` | The session they are attached to | That is how our app already receives every request | Only inside our app |
| MCP elicitation | A question from an MCP server, in the session that has the server | Terminal: yes. Phone: UNVERIFIED | The server chooses what to ask, so in principle yes |
| MCP tool marked `requiresUserInteraction` | A forced permission prompt in the session that calls the tool | Yes, it is an ordinary permission prompt | The server chooses what the tool does, so in principle yes |
| Cross-session messages (`SendMessage`) | Text between sessions | Not a prompt | Yes, but "It can't approve anything" |
| Mobile push | Tells you a session needs you | Notification only, no buttons | No |
| Dispatch | Retired | - | - |

### 1.1 Remote Control

What the phone and claude.ai/code show for a connected session:

- The conversation, live, in both directions. [V] "A connected device shows the conversation in your terminal as it happens."
- **Permission prompts and multiple-choice questions.** [V] The limits section says: "Claude Code keeps forwarded permission prompts and `AskUserQuestion` questions open until you answer them." Other forwarded dialogs "close after five minutes by default" (setting `dialogExpiry`, needs 2.1.224).
- Subagents and workflows running in the background of that session, with a stop button. [V]
- An in-process agent-team teammate's permission prompt. [V] Changelog 2.1.336: "Added answering an in-process agent teammate's permission prompt from Remote Control".
- Some prompts never leave the terminal. [V] Changelog 2.1.323 and 2.1.326 both speak of "a prompt that can only be answered in the terminal". Channel docs add: "Project trust and MCP server consent dialogs don't relay".
- MCP elicitation dialogs: **the docs do not say.** See 1.6.

Limits that matter here [V]:

- "One remote session per interactive process". Server mode (`claude remote-control`) runs up to 32.
- Needs a claude.ai login. "API keys are not supported." Long-lived tokens from `claude setup-token` cannot start it.
- The local process must keep running.
- Sessions hosted by "the VS Code extension or another app built on the Agent SDK" cannot be forked from the browser. That is the only stated limit for hosts like ours.
- Session names can carry a prefix (`--remote-control-session-name-prefix`), which is the only documented way to shape the phone's list.

User reports on GitHub show that prompt forwarding to the phone has had many bugs (prompts or questions not appearing). Examples: anthropics/claude-code issues 28427, 33625, 35637, 40643. Most are closed. Treat every "it shows on the phone" claim as something to test on the current version.

Confidence: high for permission prompts and questions. Low for anything else.

### 1.2 Agent teams

- [V] "Teammate permission prompts appear in the lead session, so approve them there yourself."
- [V] "Teammate permission requests bubble up to the lead, which can create friction. Pre-approve common operations in your permission settings before spawning teammates".
- [V] The lead AI does not answer them: "A message that a teammate or one of your other Claude Code sessions sends with `SendMessage` can't answer a permission prompt on your behalf."
- [V] In auto mode the classifier "treats an approval claim relayed from another agent as untrusted input rather than confirmation from you."
- [V] Plans are different. A teammate's plan is approved by Claude Code or by the lead AI: "You aren't asked to approve it; the lead approves it or sends it back for revision." So Anthropic lets an AI approve a plan, but not a tool permission.
- [V] From the phone: yes for in-process teammates since 2.1.336 (see 1.1).
- [V] Limits: experimental and off by default, one team per session, no nested teams, no per-teammate permission mode at spawn. A team is one lead plus its teammates, not a tree of ordinary sessions.

Confidence: high.

### 1.3 Subagents and background sessions

- [V] Foreground subagents: "Permission prompts are passed through to you as they come up."
- [V] Background subagents: "Claude Code surfaces the prompt in your main session and names the subagent that is asking."
- [V] "A message from an agent doesn't count as your approval for a pending permission prompt."
- [V] Background sessions (`claude --bg`, agent view): the peek panel can answer a question, but "A permission prompt or another dialog ... replying doesn't answer it. To answer the dialog, attach". So even Anthropic's own multi-session screen sends you into the session for a permission prompt.
- [V] Setting `permissions.denyInsteadOfPrompting` (2.1.319) denies instead of waiting, in "terminal sessions, subagents and teammates".

Confidence: high.

### 1.4 Claude Projects (Anthropic's own PM)

This is the closest first-party product to our PM. It answers the ticket's question for itself:

- [V] "When a thread needs your approval, the prompt is inside that thread and the thread waits until you answer it. If you tell Claude in the project conversation to proceed, the thread keeps waiting."
- [V] Threads on your own computer run through Remote Control in auto mode. If auto mode is off, "any permission prompt it raises waits for your answer in the thread".
- [V] The Overview pane has a "Waiting on you" group. That is a list of who needs you, not a place to answer.

Confidence: high.

### 1.5 Channels and the channel permission relay

How it works [V]:

1. A channel is an MCP server that declares `claude/channel`. With `claude/channel/permission` it also receives the session's permission prompts.
2. Claude Code sends `notifications/claude/channel/permission_request` with `request_id`, `tool_name`, `description`, `input_preview`.
3. The server posts that to a chat app. The human replies `yes <id>` or `no <id>`.
4. The server's own code matches the reply and sends `notifications/claude/channel/permission`. "A `yes <id>` or `no <id>` body goes to Claude Code as a verdict notification and never reaches Claude".

Restrictions [V]:

- Research preview. "The `--channels` flag syntax and protocol contract may change".
- "They require Anthropic authentication through claude.ai or a Console API key". Team and Enterprise must enable them.
- `--channels` "only accepts plugins from an Anthropic-maintained allowlist". A custom channel needs `--dangerously-load-development-channels`, and "If you pass it in non-interactive mode with `-p` or through the Agent SDK, Claude Code ignores the flag and the channel doesn't register."
- It relays only "tool-use approvals like `Bash`, `Write`, and `Edit`". Not questions, not trust dialogs.
- **Session scope:** "Claude Code v2.1.234 and later sends permission requests only to servers it registered as channels for the session". It is the session's own prompts, nothing else.
- Allow or deny once only: "Neither verdict affects future calls."
- "Only declare the capability if your channel authenticates the sender, because anyone who can reply through your channel can approve or deny tool use in your session."

What this means for us: the relay does not help as a mechanism. Our app already receives every session's requests, and our sessions are SDK-hosted, where the development flag is ignored. Its value is as **Anthropic's own reference design for a remote approval**: code sends the prompt, code parses the reply, the model sees neither. Section 4 leans on it.

Confidence: high.

### 1.6 MCP elicitation

- [V] Supported since **2.1.76**: "Added MCP elicitation support - MCP servers can now request structured input mid-task via an interactive dialog (form fields or browser URL)".
- [V] Two modes. Form mode: "a dialog with form fields defined by the server". URL mode: "asks whether to open a link in your browser".
- [V] Claude Code declares both modes on stdio, sse, http and ws servers from the user's config from 2.1.287.
- [V] The docs describe the dialog "in the terminal".
- [V] Cloud sessions: "If the request appears as a card at claude.ai/code or in the Desktop app's Code tab, answer on the card ... If you see no card in either place, you can't answer the request there." The phone app is not named.
- [V] In SDK-hosted sessions the request goes to the host (the SDK's `onElicitation`), or is cancelled if nothing answers. An `Elicitation` hook can answer by code.
- [V] `-p` runs with `--permission-prompts none`: "Any MCP elicitation request that no `Elicitation` hook answers is cancelled."

**Is an elicitation dialog shown and answerable on the phone over Remote Control?**

- The docs do not say yes or no. The Remote Control page never mentions elicitation.
- **Code says the CLI can forward it** (2.1.332 source, my reading, UNVERIFIED until probed). The function that opens a dialog first checks whether a Remote Control bridge is connected. For an elicitation it sends the request to the remote client and, if the answer comes from there, logs `bridge_elicitation_answer`. The check that turns this on includes a server-side feature flag (`bot_protected_tengu_iterative_river`), and it excludes requests the server marked as able to wait and unsafe URLs.
- The string `bridge_elicitation_answer` is still present in the installed 2.1.358 binary [V], so the path was not removed.
- Changelog 2.1.332 [V]: "Fixed Remote Control showing a session in the desktop app, VS Code or the Agent SDK as running while it waited there on a dialog or an MCP server's question". This shows a hosted session's MCP question is at least reported to remote clients as "waiting".
- What is still unknown: whether the flag is on for a normal account, whether the phone app draws the form, and whether this works when our app is the host.

Confidence: high that the terminal and SDK host get it. **Low for the phone. Needs a live probe.**

### 1.7 MCP tools marked `requiresUserInteraction`

A documented feature that fits this problem closely:

- [V] A server marks a tool with `_meta["anthropic/requiresUserInteraction"]: true`.
- [V] "Claude Code shows that tool's permission prompt on every call Claude makes, even in `acceptEdits`, `auto`, and `bypassPermissions` permission modes, and doesn't offer a "don't ask again" option for it. Allow rules that match the tool don't skip the prompt either."
- [V] "Use this for tools whose permission prompt is itself the point, such as a consent or access-grant step where auto-approval would mean no human ever agreed."
- [V] "The prompt has to reach a person." A `--permission-prompt-tool` cannot approve it. "The Agent SDK's `canUseTool` callback does receive these calls and can approve them, because your SDK application is expected to show them to a user."
- [V] On Remote Control: "Claude Code withholds the one-tap action and shows the tool's full permission prompt instead, so approval still comes from a person answering the prompt rather than a tap."
- [V] Present by 2.1.246 (a fix in that release mentions it). The exact release that added it was not found.

Confidence: high for the documented behaviour. What the phone actually draws for such a prompt needs a live probe.

### 1.8 Hooks, the permission prompt tool, and `canUseTool`

- [V] `PermissionRequest` hook: "Runs when Claude Code is about to ask you for permission to use a tool." It "can allow or deny permission requests". With an SDK host "the hooks run alongside your host, and whichever decides first applies."
- [V] `Notification` hook: fires for `permission_prompt`, `elicitation_dialog`, `agent_needs_input` and others. It tells code that a prompt is waiting. It answers nothing.
- [V] `Elicitation` hook: can accept, decline or cancel an MCP question by code.
- [V] `UserPromptSubmit` hook: runs before every prompt and can block it, so the model never sees it. Changelog entries show prompts sent over Remote Control pass through these hooks.
- [V] `--permission-prompt-tool`: "Specify an MCP tool to handle permission prompts in non-interactive mode."
- [V] `canUseTool`: the SDK callback that receives every approval request and every `AskUserQuestion`. This is the route our app already uses.

None of these has a screen. They are ways for code to receive or decide a request. Our app already holds every request, so they add reach only where our own code carries the request somewhere.

Confidence: high.

### 1.9 Cross-session messaging

- [V] "It can't approve anything: a message from another session never counts as your consent, so it can't answer a pending permission prompt on your behalf."
- [V] "Claude is instructed never to ask another session for an action that was denied or blocked in its own session ... and to route that work back to you instead."

Confidence: high.

### 1.10 Push notifications

- [V] "When Remote Control is active, Claude can send push notifications to your phone."
- [V] Two switches in `/config`: "Push when Claude decides" and "Push when actions required for permission prompts and questions".
- [V] "Beyond the two on/off toggles below, there is no per-event configuration."
- [V] The model can also send one with the `PushNotification` tool (added 2.1.110). It works in SDK-hosted sessions with Remote Control on (fix in 2.1.152).
- A push has no approve or deny buttons. A feature request for that (anthropics/claude-code issue 62458) is closed. I did not check why.
- A push is tied to the session that sent it. Only sessions with Remote Control on can send one.

Confidence: high.

### 1.11 Dispatch

- [V] Desktop doc: "Dispatch is retired. To send work from your phone, see Claude Code on mobile."
- [E] Help article 13947068: "Dispatch has been retired." It points to Projects and to Cowork in the cloud, and warns that they "don't match Dispatch feature for feature". It gives no retirement date and says nothing on how approvals looked.

Confidence: high that it is gone.

### 1.12 Mods (not in the ticket, found on the way)

Mods are plugins that can draw in Claude Code's interface and ask the user questions by code (`$.ui.ask`).

- [V] Docs, "Where mods run": under Remote Control a mod's hooks run "in the session on your machine" and what it draws appears "In the terminal on your machine". Under `claude -p` and the Agent SDK, hooks run and nothing is drawn.
- UNVERIFIED: the public type declarations (`mods/types/claude-code.d.ts` on GitHub) now name a `mobile` surface, a `session.attach` event ("a phone joined") and a "Mods sheet" in the mobile app. So drawing on the phone may be arriving. The docs do not confirm it, and it would still not apply to an SDK-hosted session.

A watch item only.

---

## 2. Can something shown in session A carry a request that belongs to session B?

**Honest summary:** Claude Code has no supported feature that does this for separate sessions. What exists are two building blocks that let *our own MCP server* put a human-answered step into session A. One is documented end to end except for what the phone draws. The other is unconfirmed on the phone. Everything else is either "turn Remote Control on for the worker" or "let the AI relay the answer".

Our app holds every worker request already. So the question is only: what can we make appear in the Operator's or PM's session on the phone, and how does the human's answer get back to our app without an AI deciding it?

| Route | What the human does on the phone | Is an AI in the answer path? | What it needs | What blocks it | Verdict |
|---|---|---|---|---|---|
| **A. Consent tool** (`requiresUserInteraction`) | Taps Allow on a real permission prompt in the Operator's session | The AI raises the prompt. It cannot answer it | A tool on our MCP server, marked as above. Our server checks the input against the waiting request, then answers the worker | The AI must choose to call the tool. The phone must show the tool input in full (not confirmed) | **Most promising. Probe first** |
| **B. MCP elicitation** from our server | Fills a small form (Allow / Deny) in the Operator's session | None, if our server may ask on its own | Our server sends `elicitation/create` with the exact request text | Forwarding to the phone is behind a feature flag. Phone drawing is undocumented. Unknown under an SDK host | Best design if it works. **Unconfirmed** |
| **C. Typed `yes <id>`** caught by a `UserPromptSubmit` hook | Types `yes abcde` in the Operator's chat | Not for the answer. The request is announced by the AI or by a message we inject | A hook in the Operator's session that matches the reply, tells our app, and blocks the prompt | The display is weak: the AI describes the request unless we inject the text. Typing, not tapping | Workable fallback. Copies Anthropic's channel design |
| **D. Workers inside the manager's process** (subagents or in-process teammates) | Taps Allow in the lead session | None | Workers stop being ordinary sessions | Experimental, no nesting, one team per session, shared permission mode. Breaks the three-role model | Supported by Anthropic, wrong shape for us |
| **E. Remote Control on every worker** | Opens the worker's session | None | Nothing new | A dozen entries in the phone's list | Works today |
| **E2. Remote Control only while a worker waits** | Opens the one session that needs him | None | Our app switches a worker's Remote Control on when it has a request and off after | Whether a prompt that opened before the connection reaches the phone, and whether the push fires (a 2.1.353 fix suggests prompts do arrive late; not tested) | Cheap. **Probe** |
| **F. AI relays the typed answer** through an ordinary tool | Types "allow it" | **Yes. The AI decides what the human meant** | One tool | The settled design rule, and every source in section 4 | Do not build |
| **G. Our own phone surface** (a page we serve, a chat bot, a notification service) | Uses something other than the Claude app | None | Our own remote screen | Not the Claude app. Cuts against local-first unless self-hosted | Always possible. Out of scope of "talk only to the Operator" |
| **H. Channels relay** | - | - | - | Session-scoped, and the development flag is ignored under an SDK host | Not applicable |
| **I. Mods drawing on the phone** | - | - | - | Docs say it draws in the terminal only, and not at all under an SDK host | Watch |

### Route A in detail: the consent tool

1. A worker raises a permission request. Our app holds it, as today.
2. Our app tells the Operator's session that a request is waiting (a message into the session, as PM sessions already receive status).
3. The Operator's AI calls our tool, for example `approve_worker_request`, with the request id, the worker's name, the tool name and the **exact** command or input text.
4. The tool is marked `anthropic/requiresUserInteraction`. Claude Code must show its permission prompt, in every permission mode, with no "don't ask again". No rule, no mode and no other agent can approve it.
5. The Operator's session has Remote Control on. The prompt goes to the phone like any permission prompt. "Push when actions required" sends the push.
6. The human reads the prompt and taps Allow or Deny.
7. Only if he taps Allow does the tool run. Our server then checks that the id is open and that the text in the call matches the waiting request exactly. If it matches, our app answers the worker's request with "allow once". If not, it refuses and leaves the worker waiting.

Why this keeps the design rule: the AI never answers. It can only cause a prompt to appear. The human's tap on a Claude Code permission prompt is the consent, the same act he performs today in the worker's own session.

What is weaker than answering in the worker's session:

- **The prompt shows what the AI put in the tool call.** The server-side match makes a false text fail, but only after the tap. So a wrong description cannot cause a wrong approval, provided the phone shows the whole input. A long command cut short on the phone would weaken this. There is a user request to let iOS expand prompts to see the full command (anthropics/claude-code issue 37235), so truncation is a real risk.
- **The AI decides when to raise it.** A confused or hijacked Operator can delay or fail to raise a request. It cannot approve one. Our own window stays the backstop.
- **The worker's request text enters the Operator's context.** That is a prompt-injection path into the Operator. With route A the worst result is a prompt the human did not expect, which he can deny.
- **It costs one Operator turn per approval.**
- **Deny:** a Deny tap means the tool never runs, so our server sees nothing. Either treat "no answer" as still waiting, or give the AI a separate deny tool that needs no consent. Denying is safe to delegate. Orca does exactly this (section 3).
- **Scope:** allow once only. Never "always allow". This matches the channel relay.

Open points only a live probe can settle:

- Does the forced prompt of a `requiresUserInteraction` tool appear on the phone when our app is the host, and what does it show of the input?
- When the phone answers, what does our host see?
- Can the prompt's wording be set by our server instead of by the AI? The binary contains an undocumented `anthropic/permissionDisplay` field (title, display name, description). UNVERIFIED and not a contract.

### Route B in detail: elicitation

Our MCP server is connected to the Operator's session. It sends `elicitation/create` with the worker's exact request as the message and a one-field form (allow or deny). The answer returns to our server directly. The AI sees neither the question nor the answer.

This is the cleanest design, and the MCP spec was written for it: the client must show which server is asking and must offer decline and cancel. Three unknowns block it:

1. Whether Claude Code forwards an elicitation to the phone for a normal account (feature flag, section 1.6).
2. Whether the phone app draws the form.
3. Whether our server may send an elicitation while no tool call is running, and how it behaves when our app is the host and also receives the same request.

If the probe passes, B beats A. If it fails, A stands.

### Questions (not permissions)

A worker's `AskUserQuestion` reaches our app the same way. On the phone the same routes apply. Questions carry less risk than permissions, so a looser path is defensible: the Operator's AI may ask the human the same question in its own session and hand the answer to our app through a tool. Using route A or B for questions too would keep one pattern.

Confidence for this section: high that no built-in cross-session route exists. Medium that route A works as described. Low for route B until probed.

---

## 3. Other products with a manager agent

Most of this section comes from a helper agent's web research. Marks are per row. The Claude rows and the Orca pull request were read directly.

| Product | Where a worker's approval is answered | From the manager's conversation? | From a phone? | Does an AI ever approve? |
|---|---|---|---|---|
| **Claude agent teams** [V] | In the lead session | **Yes**, as a normal prompt in the lead session | Yes, in-process teammates, 2.1.336+ | Not tool permissions. The lead does approve plans |
| **Claude Projects** [V] | Inside the thread | **No.** "If you tell Claude in the project conversation to proceed, the thread keeps waiting." | Yes, by opening the thread | No (threads run in auto mode, which is a classifier) |
| **OpenAI Codex** [E] | Sub-agent prompts pop up over the main thread, labelled with their source: "approval requests can surface from inactive agent threads even while you are looking at the main thread." | In the main view, not in the chat itself | Yes, through the ChatGPT app paired with the computer. Whether sub-agent prompts show there: UNVERIFIED | **Yes.** Auto-review: "A separate AI reviewer checks what a proposed action would do". It fails closed: "If the review times out, the action doesn't run." |
| **Cursor / Grok Build** [E] | Staff forum reply: "The Agents Window surfaces a blocked sub-agent in the parent". The IDE chat panel shows no approval cue | In the parent view | Yes, Remote Control: a paired device can "allow a tool call once or reject it" but cannot "add an always-allow rule" | None found |
| **Amp** (Puck) [E] | Avoids the problem: "By default, Amp does not ask for approval before running tools." | - | Apps notify when a thread is ready. No approvals to answer | Puck is not documented as approving. "Spaces" was not found in this pass (the earlier note dated it 2026-11-06; not re-checked) |
| **Devin** [E] | A child that needs input wakes the coordinator. Whether the coordinator answers or forwards is not documented. Bots collect "Approvals, decisions, and pull requests to review ... in one list" | Unclear | Slack and iMessage. An iOS app is reported by press only: UNVERIFIED | The coordinator starts children without asking by default |
| **Factory Missions** [E] | Avoids the problem: "Missions orchestration requires High autonomy or `--skip-permissions-unsafe`" | - | Slack: "Questions from Droid appear in the channel." | None found |
| **Google Antigravity** [E] | Sub-agents inherit the parent's grants. A new request "automatically bubbles up to the main UI or subagent panel." | In the main view | Yes: "Antigravity Mobile surfaces pending decisions through your dashboard, lock-screen alerts, and interactive approval cards." | An "Auto" preset auto-evaluates commands. Mechanism not stated |
| **Conductor** [E] | In the workspace that asked. With approvals off, agents "start in full-access mode" | No manager agent | An iOS app exists. Answering approvals from it is not stated: UNVERIFIED | No |
| **Orca** [V for the PR, E for the rest] | **In the coordinator chat**, as cards our kind of app draws: "Open worker prompts are pinned just above the composer, oldest first" | **Yes** (PR 41259, merged 2026-11-12). The first attempt was reverted after it "went wrong" in real use | Yes, per its App Store notes: "Answer workers' permission prompts in the coordinator chat." A "Needs you" list collects them | By default "Only a person can allow it"; the coordinator can only deny. An opt-in setting lets the coordinator allow |
| **Gas Town** [E] | Skips permissions outright (`--dangerously-skip-permissions`). Questions go up an escalation chain | - | No app. Escalations can notify by email, SMS or Slack | The Mayor "can resolve OR forward" escalations |
| **GitHub Copilot CLI** [E] | In the session | No manager | Yes: "respond to permission requests" from "any browser or from GitHub Mobile" | No |
| **Happy** (third-party phone client for Claude Code) [E] | On the phone, through its own app | No manager | Yes. It uses the SDK's `canUseTool` callback, sends a push, and returns the phone's answer | No |

What the field shows:

- **Only two products let the human answer a worker's approval in the manager's own place: Orca and Claude agent teams.** Both do it by having the app (not the AI) put the worker's real prompt there. Orca's version is the same thing our PR 2199 built, in Orca's own window and its own phone app.
- **No product routes a worker's approval through the manager AI's words by default.** Where an AI approves (Codex Auto-review, Orca's opt-in), it is a named, separate, opt-in feature.
- **Phone answering is now common**, and almost always works by relaying the real prompt to a paired device owned by the same vendor. No one was found doing it through someone else's phone app, which is our situation.
- **Many products avoid the question** with full-autonomy flags, sandboxes or inherited permissions.
- Orca's pull requests 40756, 41245 and 41259 are worth reading before more design. They record the feature being built, reverted and re-landed, including a note that the mechanism was a "Claude PermissionRequest hook hold and its 130 s timeout" [E].

Confidence: high for the Claude and Orca rows. Medium for the rest; re-read any quote before relying on it.

---

## 4. Risks of letting a manager agent pass on the human's answer

The design in question: the human types "allow it" to the Operator; the Operator's AI calls a tool such as "allow request X in session Y"; our app delivers that to the worker. An AI stands between the human's consent and the decision.

### The risks

1. **Forged approval.** Text the manager reads (a worker's report, the wording of the request itself, a file) can talk it into calling the approve tool with no human message at all. Nothing structural stops it.
   - Claude Code's own rule for this path [V]: "a message from another session never counts as your consent".
   - OWASP agentic item ASI03 [E]: "A compromised low-privilege agent can relay valid-looking instructions to a high-privilege agent".
   - Design-patterns paper (Beurer-Kellner et al., 2025) [E]: once an agent "has ingested untrusted input, it must be constrained" so that it is "impossible for that input to trigger any consequential actions".
2. **Misdescribed request.** The human approves the manager's summary, and the worker runs the real command.
   - Checkmarx, "Lies-in-the-Loop" [E]: "a human can only respond to what the agent prompts them with".
   - OWASP ASI09 names "Consent laundering" and asks for a "plain-language risk summary (not model-generated rationales)" [E].
3. **Wrong binding.** With three requests waiting, "allow it" makes the AI pick one. Anthropic's channel relay refuses this case on purpose [V]: "text like `approve it` or `yes` without an ID falls through as a normal message to Claude."
4. **Approval fatigue in one place.** Anthropic reports that users accept most prompts anyway [E]: "users accept 93% of them" (March 2026), later "users approve 97% of permission prompts" (August 2026). A single stream of paraphrased requests invites rubber-stamping.
5. **Unauthenticated consent.** If anything other than the human can put text into the manager's conversation, that text can be read as a yes. Channel docs [V]: "anyone who can reply through your channel can approve or deny tool use in your session".
6. **A manager that holds all three powers.** Meta's "Agents Rule of Two" [E]: an agent with untrusted input, sensitive access and the power to change state "should not be permitted to operate autonomously". A manager that reads worker text and can approve holds all three, and the approval it controls is the very check meant to guard it.

### What vendors say

- **Anthropic's shipped design keeps the model out of the verdict.** Channel relay [V]: the prompt is sent by Claude Code, not by Claude; the reply is parsed by server code; a reply without the issued ID is just chat; an ID that repeats is dropped "so that a reply meant for one prompt can't approve the other".
- **Anthropic bars agent messages from approving** [V]: the agent teams, subagent and cross-session pages each say so (quotes in section 1).
- **Anthropic built a tool flag for "a human must agree"** [V]: `requiresUserInteraction`, for "a consent or access-grant step where auto-approval would mean no human ever agreed".
- **OWASP LLM06** [E]: "Implement authorization in downstream systems rather than relying on an LLM to decide if an action is allowed or not."
- **MCP specification** [E]: elicitation clients should "Provide UI that makes it clear which server is requesting information" and offer decline and cancel. Tools: "there SHOULD always be a human in the loop with the ability to deny tool invocations."
- **OpenAI** allows an AI reviewer but warns [E]: "The reviewer can misinterpret your intent or miss a risk, especially when a task involves untrusted content."
- **No source was found that says in so many words "an AI must never carry a human approval".** The vendor designs simply avoid it. A user request on Claude Code's tracker asks for exactly the missing piece (issue 101792: review "the exact action in a trusted prompt on my phone, rather than a message composed by the agent"). It is closed; I did not check the reason.

### Mitigations, strongest first

1. **Take the AI out of the verdict path.** Code or a real prompt receives the answer. Closes risk 1 and risk 3. Routes A, B and C all do this.
2. **Show the exact request, not a summary, from trusted code.** Closes most of risk 2. Route B does it fully. Route A does it by a server-side match, as long as the phone shows the whole input.
3. **Bind every answer to one request.** A random, single-use id, checked by our app. Channel relay uses five letters without `l`.
4. **Authenticate who answers.** On the Claude app this is the account's own login. For any chat bridge it is a sender allowlist.
5. **Limit what can be relayed.** Allow once only. Never "always allow". Never trust dialogs. Consider keeping the most dangerous kinds in our own window.
6. **Silence is not consent.** No approval on timeout. Orca's first attempt mis-recorded answers; its fix was to show expiry differently from an answer.
7. **First answer wins, everywhere.** The same request stays answerable in our window and on the phone, and the loser closes. Both Claude Code and Orca work this way.
8. **Let the AI deny but not allow.** Orca's default.
9. **Keep worker text away from the manager where possible.** Lowers the odds of risk 1. Hard to do fully, because the manager needs some description to be useful.
10. **Log every relayed answer** with the request, the place it was answered and the time. Detection only.

Confidence: high on the direction. Quotes marked [E] should be re-read at the source before being cited elsewhere.

---

## 5. What needs a live probe

None of these was run. Each needs a throwaway session with Remote Control on and a phone in hand.

1. **Route A.** A tool on our MCP server marked `anthropic/requiresUserInteraction`, called in a session our app hosts. Does its prompt appear on the phone? How much of the input does the phone show for a long command? What does our host see when the phone answers?
2. **Route B.** `elicitation/create` from our MCP server in a hosted session with Remote Control on. Does a form appear on the phone and on claude.ai/code? Does the answer reach the server? Does it work with no tool call running?
3. **Route E2.** Turn Remote Control on for a session that already has a prompt open. Does the prompt reach the phone, and does the push fire?
4. **Route C.** Does a `UserPromptSubmit` hook fire for a message typed on the phone into a hosted session, and does blocking it keep it from the model?
5. **Phone list.** How the phone sorts and names a dozen sessions, and whether a name prefix groups them.

---

## 6. Corrections to the earlier note (`research/session-model.md`)

- **"Approvals stay with the worker" now has two exceptions.** Orca lets the human answer a worker's permission prompt from the coordinator chat (PR 41259, 2026-11-12) [V], and Claude's in-process teammates can be answered from the lead session over Remote Control (2.1.336) [V].
- **The Orca row is out of date.** It called Orca's orchestration "not a persistent manager role". Orca now has a coordinator chat that receives its workers' prompts.
- **Dispatch is retired** [V]. Any plan that places Dispatch beside Remote Control should drop it.
- **Amp "Spaces"** could not be found again in this pass. Treat that row as UNVERIFIED until re-checked.

---

## 7. Sources

Claude Code official docs (read as raw Markdown, 2026-12-25)

- https://code.claude.com/docs/en/remote-control.md
- https://code.claude.com/docs/en/mobile.md
- https://code.claude.com/docs/en/agent-teams.md
- https://code.claude.com/docs/en/sub-agents.md
- https://code.claude.com/docs/en/agent-view.md
- https://code.claude.com/docs/en/claude-projects.md
- https://code.claude.com/docs/en/cross-session-messaging.md
- https://code.claude.com/docs/en/channels.md
- https://code.claude.com/docs/en/channels-reference.md
- https://code.claude.com/docs/en/mcp.md (elicitation; "Require approval for a specific tool")
- https://code.claude.com/docs/en/hooks.md
- https://code.claude.com/docs/en/headless.md
- https://code.claude.com/docs/en/cli-reference.md
- https://code.claude.com/docs/en/tools-reference.md
- https://code.claude.com/docs/en/agent-sdk/user-input.md
- https://code.claude.com/docs/en/desktop.md ("Sessions from Dispatch")
- https://code.claude.com/docs/en/plugins/mods/overview.md
- https://code.claude.com/docs/en/plugins/mods/reference.md
- https://code.claude.com/docs/en/plugins/mods/events.md
- https://code.claude.com/docs/en/changelog.md (2.1.76, 2.1.80, 2.1.81, 2.1.110, 2.1.152, 2.1.246, 2.1.287, 2.1.319, 2.1.332, 2.1.336, 2.1.353)
- https://code.claude.com/docs/en/permission-modes.md
- https://code.claude.com/docs/en/security.md
- https://support.claude.com/en/articles/13947068 (Dispatch retired)
- https://github.com/anthropics/claude-code/blob/main/mods/types/claude-code.d.ts

Local sources

- CLI source, 2.1.332: `resources/native-binary/claude.exe` inside the VS Code extension `anthropic.claude-code-2.1.332-win32-x64` (the dialog-forwarding function, `bridge_elicitation_answer`, `request_user_dialog`).
- Installed CLI 2.1.358, strings only: `bridge_elicitation_answer`, `request_user_dialog`, `claude/channel/permission`, `anthropic/requiresUserInteraction`, `anthropic/permissionDisplay` all present.
- `docs/reference-implementations.md` (how to read both).

Claude Code issue tracker (user reports, not contracts)

- https://github.com/anthropics/claude-code/issues/101792 (trusted approval prompt on the phone; closed)
- https://github.com/anthropics/claude-code/issues/62458 (approve or deny on the push; closed)
- https://github.com/anthropics/claude-code/issues/35637 , /33625 , /28427 , /40643 , /37235 (phone prompt bugs and requests)

Anthropic posts

- https://www.anthropic.com/engineering/claude-code-auto-mode
- https://claude.com/blog/auto-mode-default-in-claude-code
- https://www.anthropic.com/research/trustworthy-agents

Other products

- Orca: https://github.com/stablyai/orca/pull/41259 , https://github.com/stablyai/orca/pull/41245 , https://github.com/stablyai/orca/issues/78199 , https://orca.dev/docs/mobile , https://orca.dev/docs/cli/orchestration
- Codex: https://learn.chatgpt.com/docs/agent-configuration/subagents.md , https://learn.chatgpt.com/docs/sandboxing/auto-review.md , https://learn.chatgpt.com/docs/mobile
- Cursor / Grok Build: https://docs.grok.com/build/features/remote-control , https://docs.grok.com/build/agents-window/subagents.md , https://forum.cursor.com/t/cannot-see-sub-agent-approval-request-from-main-agent-window/171848
- Amp: https://ampcode.com/docs/tools , https://ampcode.com/docs/puck , https://ampcode.com/manual
- Devin: https://docs.devin.ai/work-with-devin/advanced-capabilities.md , https://docs.devin.ai/work-with-devin/bots.md , https://docs.devin.ai/integrations/slack.md
- Factory: https://docs.factory.com/missions/overview.md , https://docs.factory.com/cli/user-guides/auto-run.md , https://docs.factory.com/integrations/slack
- Antigravity: https://www.antigravity.google/docs/subagents , https://antigravity.google/docs/permissions.md , https://antigravity.google/docs/mobile/workflows.md
- Conductor: https://www.conductor.build/llms-full.txt
- Gas Town: https://github.com/gastownhall/gastown/blob/main/docs/design/escalation.md , https://raw.githubusercontent.com/gastownhall/gastown/main/internal/config/agents.go
- GitHub Copilot CLI: https://docs.github.com/en/copilot/how-tos/copilot-cli/steer-remotely
- Happy: https://raw.githubusercontent.com/slopus/happy/main/packages/happy-cli/src/claude/utils/permissionHandler.ts

Security

- https://genai.owasp.org/llmrisk/llm062025-excessive-agency/
- https://genai.owasp.org/llmrisk/llm01-prompt-injection/
- https://genai.owasp.org/agentic-applications-2026/asi01-agent-goal-hijack/
- https://genai.owasp.org/agentic-applications-2026/asi03-identity-and-privilege-abuse/
- https://genai.owasp.org/agentic-applications-2026/asi07-insecure-inter-agent-communication/
- https://genai.owasp.org/agentic-applications-2026/asi09-human-agent-trust-exploitation/
- https://modelcontextprotocol.io/specification/2025-06-18/client/elicitation
- https://modelcontextprotocol.io/specification/2025-11-25/client/elicitation
- https://modelcontextprotocol.io/specification/2025-06-18/server/tools
- https://modelcontextprotocol.io/specification/2025-06-18/basic/security_best_practices
- https://checkmarx.com/zero-post/bypassing-ai-agent-defenses-with-lies-in-the-loop/
- https://checkmarx.com/zero-post/turning-ai-safeguards-into-weapons-with-hitl-dialog-forging/
- https://ai.meta.com/blog/practical-ai-agent-security/
- https://simonwillison.net/2025/Jun/16/the-lethal-trifecta/
- https://simonwillison.net/2025/Jun/13/prompt-injection-design-patterns/
- https://simonwillison.net/2023/Apr/25/dual-llm-pattern/
- https://arxiv.org/abs/2506.08837
- https://arxiv.org/abs/2503.18813
- https://embracethered.com/blog/posts/2025/cross-agent-privilege-escalation-agents-that-free-each-other
- https://blog.trailofbits.com/2025/10/22/prompt-injection-to-rce-in-ai-agents/
