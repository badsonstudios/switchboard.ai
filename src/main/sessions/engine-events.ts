// THE NEUTRAL SESSION EVENT MODEL (E40 item 03, #1286; design record
// `docs/plans/e40-multi-ai-design.md` §3).
//
// "What happened" in a session, in words that belong to no AI. Each engine
// translates its own wire format into these — Claude's stream-json translator
// is `providers/claude-events.ts`, declared through the adapter's `events`
// capability — and everything downstream of the pump (the Feed, the status
// machine via `stream-status.ts`, service health) reads ONLY these. None of
// those modules may read a provider's frames; `engine-seam.test.ts` pins it.
//
// WHAT IS NOT HERE, ON PURPOSE: the CONTROLS (approve/deny, interrupt, model,
// mode, slash commands). Those are "what you can do to it" — provider methods
// declared through the adapter's `controls` capability (E40 item 04, #1287;
// `sessions/engine-controls.ts`). What IS here is what the engine ANNOUNCES
// about them: a request waiting on a decision (`permission-request`, which
// carries the ask, and `permission-withdrawn`), the commands it offers
// (`commands`), the model it is on (`model`) and the mode it is in (`mode`).
// The permission router and the command, model and mode stores read these
// through `onEngineEvent`, like the Feed; answering goes back through
// `SessionControls`.
//
// SHAPED SO AN ACP TRANSLATOR CAN TARGET IT (§4). ACP's `session/update`
// variants land as: `agent_message_chunk` / `agent_thought_chunk` -> `chunk`
// (opened and closed by the translator, which owns the index); `tool_call` ->
// `tool-call-start` plus a `message` carrying the tool block; `tool_call_update`
// with output -> a `message` carrying a tool result; `plan` -> a `message`
// carrying a todos block; a `session/prompt` response -> `turn-end`;
// `session/request_permission` -> `permission-request`;
// `available_commands_update` -> `commands`; `current_mode_update` (or a
// `session/set_mode` reply) -> `mode`; the model in `session/new`'s
// `models.currentModelId` or a `set_config_option` reply -> `model`.
//
// MAIN-ONLY. Nothing here crosses IPC: `message.derive` is a function, and the
// Feed's blocks, not these, are what the renderer receives.
import type { BlockIntent, DerivationCaps, DerivationContext } from '../feed/blocks';
import type { CliCommand, CommandOrigins } from '../../shared/slash-commands';
import type { AutonomyMode } from '../../shared/sessions';
import type { BackgroundTask } from '../../shared/background-tasks';
import type { PlanLimitWindow } from '../../shared/usage-report';
import type { CliNotice } from '../../shared/cli-notice';
import type { PlanLimitReport } from '../../shared/plan-limit';

/**
 * The engine is producing output for the running turn — the status machine's
 * cue that a turn is under way even if we did not see it start (a resumed
 * conversation continuing, a message the engine had queued).
 *
 * `label` names what the engine actually sent, for the transition log ONLY
 * (`stream:<label>`), so a person reading why a status moved can still tell
 * which frame moved it. Nothing may branch on it.
 */
export interface ActivityEvent {
  type: 'activity';
  label: string;
  /**
   * The output is a SUBAGENT's, not the main conversation's (#1340) — for
   * Claude, a frame carrying a `parent_tool_use_id`. Status treats it like any
   * output; only the turn tracking ignores it (no turn end is owed for it).
   * Absent means the main conversation's.
   */
  sidechain?: true;
}

/** The engine named the native conversation this turn runs in (the resume id). */
export interface ConversationEvent {
  type: 'conversation';
  id: string;
}

/**
 * The engine says it threw the conversation away (a clear). `discarded` is the
 * conversation it names as the one being dropped, when it names one.
 */
export interface ConversationResetEvent {
  type: 'conversation-reset';
  discarded?: string;
}

/** A new reply begins: whatever the last one left open is over. */
export interface MessageStartEvent {
  type: 'message-start';
}

/** Tokens have stopped for every block of the current reply. */
export interface MessageEndEvent {
  type: 'message-end';
}

/** What kind of prose a streamed block holds. */
export type ChunkKind = 'text' | 'thinking';

/**
 * A streamed block opens at `index` within the current reply. `index` is the
 * engine's address for the block; later chunks and the closing `message` use
 * the same one.
 */
export interface ChunkOpenEvent {
  type: 'chunk-open';
  index: number;
  kind: ChunkKind;
}

/** A tool call opens at `index`, its name known, its input not yet. */
export interface ToolCallStartEvent {
  type: 'tool-call-start';
  index: number;
  name: string;
  /** the id a later tool result will quote, when the engine says it this early */
  toolCallId?: string;
}

/** A message or thought chunk. Never empty. */
export interface ChunkEvent {
  type: 'chunk';
  index: number;
  kind: ChunkKind;
  text: string;
}

/** The block at `index` stops taking tokens. */
export interface ChunkCloseEvent {
  type: 'chunk-close';
  index: number;
}

/**
 * The authoritative content of one message: text, thinking, tool calls, tool
 * results, a todo list / plan, a user prompt.
 *
 * Expressed in the Feed's OWN neutral vocabulary — `BlockIntent`, i.e. the
 * same block kinds the renderer draws — and supplied as a function rather than
 * as data because two of the inputs are the host's, not the engine's: the
 * display caps, and the #830 forgery guard that decides whether a context
 * marker in a prompt is one this app minted. The engine supplies HOW its
 * content becomes blocks; the Feed supplies the context. `derive` must not
 * throw and must not have side effects; it may be called once.
 *
 * `unstreamed` (assistant only): no tokens built this message, so it must not
 * claim a block that streamed chunks opened (#978). A local command's output
 * is the measured case.
 */
export interface MessageEvent {
  type: 'message';
  role: 'assistant' | 'user';
  unstreamed: boolean;
  derive(caps: DerivationCaps, ctx: DerivationContext): BlockIntent[];
  /**
   * The engine's own SUMMARY of the conversation it just compacted, when this
   * message is that summary (#1374) — verbatim, never synthesised. Not content:
   * `derive` gives it no block (#1026). The Feed keeps it beside the
   * compaction divider that came just before it, for the user to open on
   * request. Absent on every other message, and from an engine that sends none.
   */
  compactionSummary?: string;
  /**
   * The engine's id for a message it marked as a REPLAY (#680), and nothing
   * else's. For Claude, a `user` frame with `isReplay: true` and its `uuid`.
   * When the message is one the host sent (the `--replay-user-messages` echo
   * of a prompt), that uuid is the one `userMessage()` minted for the send.
   * When the CLI wrote it itself (a local command's output, say), it is the
   * CLI's own fresh id, which matches nothing we sent. The Feed draws one
   * block per id, so a second echo of the same send (the CLI acknowledging a
   * turn it dropped as a duplicate) adds nothing.
   *
   * Absent on everything else (an engine's own replies, a tool result), and
   * absent means no de-duplication at all: fail-open.
   */
  echoId?: string;
}

/**
 * The turn is over. `failed` is the error signal: a failed turn is finished,
 * not running (the status machine treats both as done), and this is the only
 * place the difference is carried. `label` is as on `ActivityEvent`.
 */
export interface TurnEndEvent {
  type: 'turn-end';
  failed: boolean;
  label: string;
  /**
   * The turn ended BECAUSE the app passed on a no to one of its questions (issue
   * 2430), which some AIs do where others go on without it. Never for a Stop, and
   * only the engine can tell the two apart. `what`: what was refused, ready for a
   * sentence. `next`: the engine has another prompt waiting and goes on by itself.
   */
  refused?: Refusal & { what: string; next?: true };
}

/** A no the app passed on. */
export interface Refusal {
  /** the user said it, or nobody was there to and the question ran out of time */
  by: 'user' | 'nobody';
  /** what the user wrote with it */
  reason?: string;
}

/**
 * The turn that took these prompts has ended (issue 2145). `ids` are the ids
 * the prompts were SENT under, so whoever sent one with an id of its own knows
 * that turn from the next one: a prompt sent to a busy session waits, and the
 * turn that ends first is not its turn. Sent beside the `turn-end`, never in
 * place of it. An engine without such ids never sends one.
 *
 * `failed`: the turn ended with an error, or the prompt was cancelled or
 * dropped before it had a turn. A turn that failed without naming anybody sends
 * only its `turn-end`.
 *
 * NOT failed says the turn ended by itself and no more: not that the AI did
 * what it was asked.
 */
export interface PromptOverEvent {
  type: 'prompt-over';
  ids: string[];
  failed: boolean;
}

/**
 * The engine is waiting on a decision from a person, and what it is asking.
 *
 * The status machine reads only that it happened (`permission-held`); the
 * permission router reads the ask and answers it through the provider's
 * `approvals` control, naming `requestId` (#1287). Field by field this is what
 * the router used to read off Claude's `can_use_tool` itself, with the same
 * defaults, so a standing grant that covers a request is decided on exactly
 * the same values it always was.
 */
export interface PermissionRequestEvent {
  type: 'permission-request';
  /**
   * The ENGINE'S OWN id for this request — what the answer must name. `''`
   * when the engine sent none: the request cannot be answered, and the router
   * drops it (the status still says it is waiting, as it always did). A
   * string even where the wire's id is a number: ACP's first request id is
   * `0`, measured (`spike/findings/e40-codex-acp.md` Q3).
   */
  requestId: string;
  /** the tool asking, `'unknown'` when the engine did not say */
  tool: string;
  /** the tool's input as the engine sent it (`{}` when absent) */
  input: Record<string, unknown>;
  /** why the engine is asking, in its own words */
  reason?: string;
  /** the engine's own classification of `reason` */
  reasonType?: string;
  /** a human name for the tool, when the engine has one */
  displayName?: string;
  /**
   * What an ACP agent says the call IS (`read`, `execute`, `delete`, …), `other`
   * when it does not say. Its title is free text, this is not. Claude sends none.
   */
  agentKind?: string;
  /** the call it is about, as its `tool-run` names it, when the engine says (E43 step 6c) */
  toolCallId?: string;
  /** the engine's suggested standing rules, passed through unread */
  suggestions?: Array<Record<string, unknown>>;
}

/**
 * The engine took a request back before anyone answered it (the CLI cancelled
 * the tool call). Nothing to answer any more; the router lets it go.
 */
export interface PermissionWithdrawnEvent {
  type: 'permission-withdrawn';
  requestId: string;
}

/**
 * How many BACKGROUND tasks the engine has running right now (#1359): helpers
 * that outlive the turn that started them — a backgrounded subagent, a
 * background command. A REPLACEMENT, sent whenever the set changes, so
 * `running: 0` means "none is left". The status machine reads it: with no main
 * turn running, it is the only thing that says a helper's work is over.
 */
export interface BackgroundWorkEvent {
  type: 'background-work';
  running: number;
  /**
   * WHICH tasks (#1752): what the window calls "background" and what the
   * background note says. `running` counts every task the engine listed;
   * `tasks` leaves out the ones the engine says are not activity (Claude's
   * `ambient`), so it can be shorter. Empty when `running` is 0.
   */
  tasks: BackgroundTask[];
}

/**
 * Something about one of the session's WORKERS (#1776): a subagent it started.
 * Claude's `system:task_started` / `task_progress` / `task_updated` /
 * `task_notification`, plus a worker's own tool calls. `StreamWorkers` keeps
 * the list; nothing else reads these.
 *
 * - `start`: a worker exists. `prompt` is what it was told, read ONLY to tell
 *   which worktree it works in, and never sent to the window.
 * - `progress`: the latest thing it did, in the engine's words.
 * - `end`: it finished, failed, or was stopped. `summary` is its closing line.
 * - `touch`: one of its own tool calls, as text, named by the tool call that
 *   STARTED the worker (all a child frame carries). A second chance to place
 *   a worker whose prompt did not say where it works.
 */
export type WorkerEvent = { type: 'worker' } & (
  | {
      op: 'start';
      id: string;
      /** the tool call that started it: what its child frames name it by */
      toolUseId?: string;
      description: string;
      prompt: string;
      /** it outlives the turn that started it, so the background list names it */
      background: boolean;
    }
  | { op: 'progress'; id: string; activity: string }
  | { op: 'end'; id: string; state: 'done' | 'failed' | 'stopped'; summary?: string }
  | { op: 'touch'; toolUseId: string; text: string }
);

/**
 * The engine's guess at the user's NEXT prompt (#1635; Claude's
 * `prompt_suggestion`, sent after a turn's end when the host asked for them).
 * The latest one replaces any before it; the host decides when it stops
 * applying (`sessions/stream-suggestions.ts`). An engine that sends none
 * simply never emits this.
 */
/**
 * A notice the engine sent about the conversation itself (issue 1660): one the
 * host recognised, such as "a resumed session's earlier messages weren't
 * loaded". The Feed draws it as one calm line; it moves no status. The kinds
 * and the reading are `shared/cli-notice.ts` and, for Claude,
 * `providers/claude-cli-notices.ts`.
 */
export interface CliNoticeEvent {
  type: 'cli-notice';
  notice: CliNotice;
}

/**
 * The engine did not open and will not: not signed in, no answer in time, its
 * process gone first (issue 2347). `why` is what the card says, no more. The
 * Feed keeps it for a reader that asks what this session did.
 */
export interface OpenFailedEvent {
  type: 'open-failed';
  why: string;
}

export interface PromptSuggestionEvent {
  type: 'prompt-suggestion';
  /** trimmed, non-empty, clipped by the translator */
  text: string;
}

/**
 * What the engine says about the session's Remote Control link (#1782).
 *
 * `link`: the link's state in the engine's own word (Claude's
 * `system:bridge_state`: `ready`, `connected`, `failed`, `policy_disabled`,
 * …), with its `detail` and which link it is about (`epoch`). On `failed`,
 * `failureKind` says whether the engine gave up (`terminal`) or is trying
 * again; on `connected`, `recovered` says it came back after one.
 * `refused-ask`: the engine asked the host for something about Remote Control
 * that the host cannot give (Claude's `remote_control_work_secret`); the
 * provider has already refused it, and this is for the log.
 */
export type RemoteControlEvent =
  | {
      type: 'remote-control';
      kind: 'link';
      state: string;
      detail?: string;
      epoch?: number;
      failureKind?: string;
      recovered?: boolean;
    }
  | { type: 'remote-control'; kind: 'refused-ask'; what: string };

/**
 * The commands this engine offers right now, in full — a REPLACEMENT, not a
 * delta. `dropped` counts entries the translator could not read (logged by the
 * store, at debug).
 */
export interface CommandsEvent {
  type: 'commands';
  commands: CliCommand[];
  dropped: number;
  /**
   * Whose commands these can be (issue 1662): the session's MCP servers and
   * plugins, when the frame said. Absent means "this frame does not say", and
   * the store keeps what it had: Claude's `commands_changed` carries no such
   * list, only its `init` does.
   */
  origins?: CommandOrigins;
}

/** The model the engine says this session is running. Never empty. */
export interface ModelEvent {
  type: 'model';
  id: string;
}

/**
 * Where the credential this session bills came from, as the engine said it
 * (issue 1920). `source` is the engine's own word, never empty; `none` means
 * no API key (for Claude: the subscription login). Only an engine that reports
 * it sends one, and an announcement with no usable value sends nothing.
 * Values and their meaning: `spike/findings/1920-api-key-source.md`.
 */
export interface ApiKeyEvent {
  type: 'api-key';
  source: string;
}

/**
 * Whether fast mode is serving this session's requests, as the engine said it
 * (issue 1793). `state` is the engine's own word, never empty; for Claude
 * `on`, `cooldown` (on, paused after a rate limit) or `off`. Only an engine
 * that reports it sends one, and an announcement with no usable value sends
 * nothing. Values and where they ride: `spike/findings/1793-fast-mode-state.md`.
 */
export interface FastModeEvent {
  type: 'fast-mode';
  state: string;
}

/**
 * The mode the engine says this session is in, already in the host's own
 * vocabulary. An engine mode with no host name is not sent: a stale chip
 * beats a wrong one (P6).
 */
export interface ModeEvent {
  type: 'mode';
  mode: AutonomyMode;
}

/**
 * The engine asks the host to KEEP these settings with the conversation
 * (#1317), and to hand them back in `SpawnOptions.resumeSettings` when it is
 * reopened. Sent after a set the agent confirmed, with everything the engine
 * now holds for that conversation (not just the field that changed).
 *
 * Why the host keeps them: an ACP `session/load` resets model and effort to
 * the agent's defaults (measured on Codex, `spike/findings/e40-codex-acp.md`
 * Q5), and the engine's own memory of them dies with the process. The values
 * are the engine's own ids, opaque to the host.
 */
export interface SettingsEvent {
  type: 'settings';
  /** the native conversation they belong to (the resume id) */
  conversation: string;
  model?: string;
  effort?: string;
  /** a mark for the standing instructions the conversation was given (`acp-brief.ts`) */
  brief?: string;
}

/**
 * The engine compacted the conversation's context. Token counts as the engine
 * reported them, when it did. The Feed draws it as a divider (#1259,
 * `StreamFeed.onCompaction`); `trigger` is `manual` (the user asked) or `auto`
 * (the engine did it on its own), and anything else is drawn without a who.
 */
export interface CompactionEvent {
  type: 'compaction';
  trigger?: string;
  preTokens?: number;
  postTokens?: number;
}

/**
 * What ONE TURN cost, as the engine reported it (#1288). A DELTA: the host adds
 * turns up (`usage/event-usage.ts`). `limits` is not a delta; the latest report
 * replaces the last.
 *
 * ONE USAGE PATH PER PROVIDER. This is the path for an engine that writes no
 * transcript the host can read (Codex over ACP reports per-turn tokens in its
 * `session/prompt` result, `spike/findings/e40-codex-acp.md` Q6). A provider
 * that declares `transcripts` gets its usage from the transcript ledger, which
 * carries detail no per-turn report does (cache writes, thinking, subagent
 * files), and its usage events are ignored — so Claude's translator emits none.
 */
export interface UsageEvent {
  type: 'usage';
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  /** the part of `outputTokens` spent thinking — inside it, never added */
  thinkingTokens?: number;
  /** the model the turn ran on, as the engine names it — the price lookup's key */
  model?: string;
  /** plan-limit windows, when the engine reports them */
  limits?: PlanLimitWindow[];
}

/**
 * The agent's working folder MOVED, or the engine restated where it is (#1616).
 *
 * For Claude: the agent's own `EnterWorktree` / `ExitWorktree` tool calls,
 * read off their structured results (`spike/findings/1616-enter-worktree.md`),
 * and the `cwd` every turn's `system:init` carries. The host only WATCHES this
 * (P7): it re-points its own views at `cwd` and never moves the agent itself.
 *
 * - `entered`: the agent went into a worktree at `cwd`.
 * - `left`: the agent left one; `cwd` is where it is now.
 * - `reported`: the engine said where it is without moving (a turn starting).
 *   Not a move, and drawn as nothing: the host uses it only to correct a
 *   folder it already believed had moved.
 *
 * `cwd` is the engine's word, unvalidated: the consumer checks it is an
 * absolute folder that exists before it believes it (P6).
 */
export interface WorkdirEvent {
  type: 'workdir';
  move: 'entered' | 'left' | 'reported';
  cwd: string;
  /** the worktree's branch, when the engine named one on entering */
  branch?: string;
}

/**
 * The session MADE a worktree (issue 1884), read off its own tool calls: a
 * shell command that ran `git worktree add <path>` and did not fail (`path`, as
 * written). A subagent's calls count: it runs inside the session. (A worktree
 * `start_session` builds is claimed by main's own start path instead, issue
 * 1901: `StartedSessions.onBuildClaim`.)
 *
 * Unvalidated and unresolved: the window matches it against git's own list
 * (`shared/worktree-maker`) and says nothing when it names no worktree. Kept
 * per card by `sessions/worktree-claims`; nothing else reads it.
 */
export interface WorktreeMadeEvent {
  type: 'worktree-made';
  path: string;
}

/**
 * What the engine says about the plan's usage limit (issue 1607), in the
 * host's words: whether requests are served, and when the limiting window
 * resets. For Claude, its `rate_limit_event` (`spike/findings/1607-rate-limit-event.md`).
 * A report with no usable state is not sent. Kept per session by
 * `sessions/stream-plan-limit.ts`; never a Feed line, never the lifecycle.
 */
export interface PlanLimitEvent extends PlanLimitReport {
  type: 'plan-limit';
}

/**
 * The session's AI set itself a wakeup (issue 2200), due `at` this time (epoch
 * ms); null when it fired or was called off. A turn that ends with one pending is not
 * the end of the work, and nothing else on the stream says that one is
 * pending. Kept per session by `sessions/stream-wakeups`, read by the window's
 * reveal only: the session goes on reading "waiting for you".
 */
export interface WakeupEvent {
  type: 'wakeup';
  at: number | null;
}

/**
 * The session's AI set itself a schedule, or took one away (issue 2377). It lives in
 * the session's process and ends with it. `until`: over by then, epoch ms; absent =
 * not known. Kept per session by `sessions/stream-schedules`.
 */
export type ScheduleEvent = { type: 'schedule'; id: string } & (
  | { op: 'set'; until?: number; durable?: true }
  | { op: 'gone' }
);

/**
 * What the engine turned out to be able to do, said once as it starts (issue 2345).
 * Nobody knows it of an AI that has never run here, and an AI that cannot open a
 * conversation again cannot be a PM. Kept per AI by `AiCatalogService.learned`.
 */
export interface EngineInfoEvent {
  type: 'engine-info';
  /** it can go on with a conversation after its process has ended */
  reopens: boolean;
}

/**
 * A tool call was made, or was answered (E43 step 6c, issue 2108). Every call and
 * every answer, whichever way it ended: `StreamFileEdits` needs the ones that
 * write nothing too, to know whose turn it is. Nothing else reads it.
 */
export type ToolRunEvent = { type: 'tool-run'; callId: string } & (
  | {
      op: 'called';
      /** the call that started the subagent this one belongs to */
      worker?: string;
      /** the file it writes, as the tool was given it; absent when it writes none */
      writes?: string;
    }
  | { op: 'returned' }
);

export type EngineEvent =
  | PlanLimitEvent
  | EngineInfoEvent
  | ToolRunEvent
  | WakeupEvent
  | ScheduleEvent
  | WorktreeMadeEvent
  | ActivityEvent
  | ConversationEvent
  | ConversationResetEvent
  | MessageStartEvent
  | MessageEndEvent
  | ChunkOpenEvent
  | ToolCallStartEvent
  | ChunkEvent
  | ChunkCloseEvent
  | MessageEvent
  | TurnEndEvent
  | PromptOverEvent
  | PermissionRequestEvent
  | PermissionWithdrawnEvent
  | BackgroundWorkEvent
  | RemoteControlEvent
  | CommandsEvent
  | ModelEvent
  | ApiKeyEvent
  | FastModeEvent
  | ModeEvent
  | SettingsEvent
  | CompactionEvent
  | UsageEvent
  | WorkdirEvent
  | WorkerEvent
  | PromptSuggestionEvent
  | CliNoticeEvent
  | OpenFailedEvent;

/**
 * One session's translator: one wire frame in, the neutral events it means out
 * (often none). Built per session by `EventCapability.createTranslator`, so an
 * engine whose wire is stateful (JSON-RPC ids, an ACP chunk index) can keep
 * that state without the host knowing it exists.
 *
 * MUST NOT THROW for a frame it does not understand — it returns `[]` and says
 * so through `onUnknown`. The pump still catches a throw, per frame, so a
 * broken translator costs that frame and never the session (P6).
 */
export type EngineTranslator = (frame: Record<string, unknown>) => EngineEvent[];

export interface TranslatorHooks {
  /**
   * A frame type the translator does not recognise. Called at most ONCE per
   * type per translator, so a chatty unknown frame is one log line, not one
   * per frame.
   */
  onUnknown?(frameType: string): void;
  /**
   * A frame the translator DID understand but could not use — a command list
   * that is not a list, a model that is blank, a mode with no host name — so
   * it sent nothing and the stores keep what they had (#1287). For the log,
   * at debug: the stores logged these themselves when they read the frames,
   * because the symptom otherwise has none (a popup or a chip that quietly
   * stopped tracking the engine). A property, not a method, for #663's reason:
   * the translator hands the slot on as a value.
   */
  onSkipped?: (what: string, fields: Record<string, string>) => void;
}
