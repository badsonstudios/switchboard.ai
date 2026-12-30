// Claude's stream-json frames -> the host's neutral session events (E40 item
// 03, #1286). Declared through the adapter's `events` capability by BOTH the
// real Claude adapter and the fake stream adapter, so every e2e replays
// Claude's real frames through this file.
//
// This is the only place on the EVENT path that may read a Claude frame. The
// Feed, the status machine, the pump's native-id bookkeeping and service
// health used to read them directly; each of their Claude-specific readings
// moved here unchanged, and what they receive now is `sessions/engine-events.ts`.
// Since E40 item 04 (#1287) it also says what the CONTROL frames announce: a
// `can_use_tool` becomes a `permission-request` carrying the ask (and a
// `control_cancel_request` a `permission-withdrawn`), `system:init` /
// `commands_changed` the command list, `system:init.model` the model, and
// `system:status.permissionMode` the mode. Each reading moved here from the
// store that used to make it (`stream-permissions`, `stream-commands`,
// `stream-model`, `stream-mode`), unchanged. ANSWERING is not this file's:
// replies (`control_response`) are correlated by Claude's controls
// (`claude-controls.ts`), which the pump hands every frame.
//
// PURE AND STATELESS for Claude: every piece of state the old readers kept
// (the Feed's assembly map, the `/clear` latch) belongs to the consumer and
// stayed there. The translator only says what each frame MEANS. The one
// exception is `worktreeMoves` (#1616), which remembers which tool-call ids
// were the agent's worktree tools, because a tool result does not say.
//
// ---------------------------------------------------------------------------
// STATUS, MEASURED (moved from `sessions/stream-status.ts`), from S-11's own
// run (spike/findings/artifacts/s11/longrun-events.ndjson), not reasoned by
// analogy with the PTY:
//
//   spawn                       ms=14
//   heartbeat (we SENT a prompt) ms=2026
//   init                         ms=2048     <- 22ms AFTER our send
//
// and on every subsequent turn the same order. **The CLI emits NOTHING at
// spawn.** `system:init` always FOLLOWS a user message, once per TURN — so it
// becomes a `conversation` event (the resume identity) and NEVER an activity:
// reading it as "the session started" would reset the session on every turn.
// Readiness comes from the spawn succeeding, which is the pump's, not ours.
// ---------------------------------------------------------------------------
import { compactionSummaryText, deriveIntents, nonEmptyString } from './claude-transcript';
import { asDisplayString } from '../../shared/display-string';
import { clipCodeUnits } from '../../shared/clip-text';
import { PLAN_LIMIT_WINDOW_MAX, type PlanLimitState } from '../../shared/plan-limit';
import { workerFrames } from './claude-workers';
import { toolRuns } from './claude-tool-runs';
import { schedules } from './claude-schedules';
import { wakeups } from './claude-wakeups';
import { worktreeMakes } from './claude-worktree-made';
import type { CliCommand, CommandOrigins } from '../../shared/slash-commands';
import { BACKGROUND_DESCRIPTION_MAX, type BackgroundTask } from '../../shared/background-tasks';
import { autonomyFromPermissionMode } from './claude-modes';
import { readPromptSuggestion } from './claude-prompt-suggestions';
import { cliNoticeOf } from './claude-cli-notices';
import { autoModeBlocks } from './claude-auto-mode-blocks';
import { WORK_SECRET_REQUEST, workSecretRequestId } from './claude-remote-control';
import type { EventCapability } from '../extensibility/contributions';
import type {
  ChunkKind,
  CommandsEvent,
  EngineEvent,
  EngineTranslator,
  PlanLimitEvent,
  TranslatorHooks,
} from '../sessions/engine-events';

/**
 * Frame types that are understood and say nothing on the event path. Listed
 * rather than defaulted so a NEW frame type is a decision someone makes, not
 * a silent no-op — an unlisted type is reported once through `onUnknown`.
 *
 * - `control_request` other than `can_use_tool` (`hook_callback`,
 *   `mcp_message`) is plumbing; `control_response` is a REPLY, correlated by
 *   Claude's controls (`claude-controls.ts`), not an event.
 * - `transcript_mirror`, `active_goal`, `keep_alive`:
 *   measured (S-10, S-11), not lifecycle. S-11 saw 0 keep_alives in 8 hours,
 *   so nothing may be built on its cadence.
 * - `command_lifecycle` (#1328, first seen 2026-10-17): a per-message progress
 *   frame, `{ command_uuid, state }` with state one of queued / started /
 *   completed / cancelled / discarded / refused, read out of the PATH CLI's own
 *   zod schema. It only arrives for messages sent WITH a uuid, and the VS Code
 *   extension reads it for one thing: a terminal state counts towards "idle".
 *   Our status machine already gets that from `result` and the hooks, so it is
 *   understood, and only the three states that say a message will never have a
 *   turn say anything here (issue 2145, `prompt-over`).
 */
const UNDERSTOOD_SILENT = new Set([
  'control_response',
  'transcript_mirror',
  'active_goal',
  'keep_alive',
]);

/**
 * `stream:<label>` in the transition log — exactly the cause string the pump
 * wrote before the seam, so a person reading a log across the change sees
 * the same words (`stream:assistant`, `stream:result:success`).
 */
function labelOf(type: string, m: Record<string, unknown>): string {
  return typeof m.subtype === 'string' && m.subtype ? `${type}:${m.subtype}` : type;
}

/**
 * Does this `result` mean "the turn ended badly"? (Moved from
 * `health/corroboration.ts`.)
 *
 * The CLI's `result` message carries `is_error` and an `error_*` subtype; a
 * failed turn is otherwise indistinguishable from a finished one (the session
 * status machine deliberately treats both as `done` — a failed turn IS over).
 * So this is the only place the difference is read, and it reads exactly the
 * two fields the protocol documents rather than sniffing text.
 *
 * Returns `true` for an errored result, `false` for a clean one, and `null`
 * for every other message — "not a verdict" has to be distinguishable from
 * "a good verdict" or every `stream_event` would count as a recovery.
 */
export function turnOutcome(msg: unknown): boolean | null {
  if (!msg || typeof msg !== 'object') return null;
  const m = msg as { type?: unknown; subtype?: unknown; is_error?: unknown };
  if (m.type !== 'result') return null;
  if (m.is_error === true) return true;
  if (typeof m.subtype === 'string' && m.subtype.startsWith('error')) return true;
  return false;
}

/**
 * Could this `assistant` message have been built by `stream_event` deltas?
 * (Moved from `feed/stream-feed.ts`; becomes `MessageEvent.unstreamed`.)
 *
 * `true` means it could not, and therefore that it must not claim a block the
 * deltas opened.
 *
 * ── THE BUG (#978) ────────────────────────────────────────────────────────
 *
 * A local slash command (`/usage`, `/cost`, `/context`) arrives as a bare
 * `system:init -> assistant -> result`: no `message_start`, no deltas, no
 * `message_stop`. So it never reaches the Feed's end-of-message, which is the
 * only thing that CLEARS its assembly map — the turn's end deliberately does
 * not (#154: an interrupted turn's `assistant` can arrive after its own
 * `result`).
 *
 * If anything is still sitting in that map, the Feed's claim fallback hands it
 * over: the fallback takes ANY open block of a superseding kind, because the
 * real CLI reports content index 0 on every `assistant` message of a
 * multi-block turn. The local command's text then REPLACES that block's text,
 * in place — text the user has already read, silently overwritten.
 *
 * ── THE TWO MARKERS, AND WHY BOTH ─────────────────────────────────────────
 *
 * `local_command_run` / `local_command_source` are the CLI stating that the
 * turn was a local command. They are the precise signal and the one to prefer —
 * MEASURED on 2.1.280, `spike/findings/978-local-slash-commands-on-stream.md`.
 * They are also NEW: S-11 captured the same turn on 2.1.220 and neither field
 * was there.
 *
 * `model: "<synthetic>"` is the older, broader one, and it generalises the rule
 * rather than merely widening CLI coverage: `<synthetic>` is the CLI saying no
 * model produced this message. Nothing a model did not produce can be the
 * completion of a token stream, because there were no tokens.
 *
 * ⚠️ THE BREADTH WAS CHECKED AGAINST THE BINARY, not reasoned about (the
 * standing rule, `docs/reference-implementations.md`). In CLI 2.1.280
 * `<synthetic>` appears in exactly three assistant builders — a
 * `PushNotification` tool_use, a `"(no content)"` / `"No response requested."`
 * text message, and one generic — and **all three construct their `content`
 * inline**. None re-sends text that deltas produced, so this guard cannot
 * strand a streamed block or duplicate a reply. `local_command_source` is
 * emitted by one builder only, which the CLI's own schema calls *"the
 * local-command twin"*; it cannot ride on a model turn.
 *
 * The residual risk is the generic builder, whose `content` comes from its
 * callers. If one ever re-sent streamed content, the Feed would APPEND a block
 * rather than replace one — an extra block, never lost text.
 *
 * DELIBERATELY NOT a check for "were there any deltas this turn?". That is the
 * same fact one inference further away, and it would need turn-scoped state;
 * the Feed's assembly map outliving the tokens is load-bearing, and reading it
 * as "a stream happened" is how the two facts get collapsed again.
 */
export function wasNeverStreamed(msg: Record<string, unknown>): boolean {
  if (msg.local_command_run != null || msg.local_command_source != null) return true;
  const message = msg.message;
  if (typeof message !== 'object' || message === null) return false;
  return (message as Record<string, unknown>).model === '<synthetic>';
}

/**
 * One `stream_event` frame's content events (the activity is emitted by the
 * caller, for every frame, sidechain or not).
 *
 * ⚠️ A SIDECHAIN FRAME CARRIES NO CONTENT HERE, and #977 is why that is not a
 * gap. A subagent's words reach the Feed from its own transcript file, which
 * the watcher tails and derives (`deriveFeed: 'sidechains'`); dropping them
 * here is what stops the same text arriving twice. Measured on the PATH CLI
 * 2.1.280, **zero** `stream_event` frames carried a `parent_tool_use_id`, with
 * or without `--forward-subagent-text`
 * (`spike/findings/e18-977-stream-sidechains.md`).
 *
 * The assembly rule these events serve — deltas open and grow a block, the
 * `assistant` message replaces it at the same address — is the Feed's, and is
 * documented there. What is Claude's, and lives here:
 *
 * - the event's `index` is the address; absent reads as 0;
 * - `content_block_start` carries the block's type and, for a tool call, its
 *   `name` WHOLE and its `id`. A missing type reads as text (the CLI's to send;
 *   we do not get to require it). The tool's `id` is INFERRED from the
 *   Anthropic streaming shape, not measured — S-11 recorded a thinking/text
 *   turn only — and fails open: no id, no early address;
 * - `input_json_delta` and `signature_delta` carry nothing renderable. A tool
 *   row built from half-written JSON is worse than one that appears a beat
 *   later, so tool INPUT comes from the `assistant` message only.
 */
function streamEventContent(m: Record<string, unknown>): EngineEvent[] {
  const ev = m.event as Record<string, unknown> | undefined;
  if (!ev || typeof ev.type !== 'string') return [];
  if (m.parent_tool_use_id != null) return [];
  const index = typeof ev.index === 'number' ? ev.index : 0;
  switch (ev.type) {
    case 'message_start':
      return [{ type: 'message-start' }];
    case 'content_block_start': {
      const cb = ev.content_block as Record<string, unknown> | undefined;
      const type = typeof cb?.type === 'string' ? cb.type : 'text';
      if (type === 'text' || type === 'thinking') {
        return [{ type: 'chunk-open', index, kind: type }];
      }
      if (type === 'tool_use' && typeof cb?.name === 'string') {
        return [
          {
            type: 'tool-call-start',
            index,
            name: cb.name,
            ...(typeof cb.id === 'string' ? { toolCallId: cb.id } : {}),
          },
        ];
      }
      // a content type we cannot render at all: no block is invented for it
      return [];
    }
    case 'content_block_delta': {
      const delta = ev.delta as { type?: string; text?: string; thinking?: string } | undefined;
      const piece =
        delta?.type === 'text_delta'
          ? delta.text
          : delta?.type === 'thinking_delta'
            ? delta.thinking
            : undefined;
      if (typeof piece !== 'string' || piece === '') return [];
      const kind: ChunkKind = delta?.type === 'thinking_delta' ? 'thinking' : 'text';
      return [{ type: 'chunk', index, kind, text: piece }];
    }
    case 'content_block_stop':
      return [{ type: 'chunk-close', index }];
    case 'message_stop':
      return [{ type: 'message-end' }];
    default:
      // message_delta, ping: nothing for the Feed
      return [];
  }
}

/**
 * An `assistant` or `user` message as a neutral `message` event, or nothing
 * for a sidechain one (see `streamEventContent` — #977; without
 * `--forward-subagent-text`, which we deliberately do not pass, the only
 * sidechain message that arrives is the subagent's SEEDING prompt anyway).
 *
 * The stream carries no timestamp of its own, and the Feed shows one (and
 * times thinking blocks by it). Ours is stamped HERE, the moment the frame is
 * read — honest to the millisecond for a message we have just received.
 */
function messageEvent(role: 'assistant' | 'user', m: Record<string, unknown>): EngineEvent[] {
  if (m.parent_tool_use_id != null) return [];
  const entry = { ...m, timestamp: new Date().toISOString() };
  // A compaction's summary (#1374): measured on the stream as the `user` frame
  // straight after `system:compact_boundary`, flagged only `isSynthetic`
  // (`spike/findings/1026-not-for-the-live-view.md` §3). Carried beside the
  // message, not derived: whether it belongs to a divider is the Feed's call.
  const summary = role === 'user' ? compactionSummaryText(m) : null;
  const echoId = role === 'user' ? echoIdOf(m) : undefined;
  return [
    {
      type: 'message',
      role,
      unstreamed: role === 'assistant' && wasNeverStreamed(m),
      derive: (caps, ctx) => deriveIntents(entry, caps, ctx),
      ...(summary === null ? {} : { compactionSummary: summary }),
      ...(echoId === undefined ? {} : { echoId }),
    },
  ];
}

/**
 * The id of a `user` frame the CLI marked as a REPLAY, or `undefined` (#680).
 *
 * `--replay-user-messages` (`claude.ts`) is how the Feed gets every Direct-mode
 * prompt: the CLI hands each inbound message back as a `user` frame marked
 * `isReplay: true`, carrying the `uuid` we sent it with. Read off the PATH
 * binary (2.1.312, `grep -a -o`), the flag is a hard-coded literal at every
 * site that builds one, and every one of those sites is about a message THIS
 * PROCESS received: the turn's own echo, the acknowledgment for a message it
 * dropped as a duplicate ("Sending acknowledgment for duplicate user message"),
 * the members of a merged queue, a prompt absorbed mid-turn as a
 * `queued_command`, a local command's output. None replays a `--resume`d
 * transcript to stdout. That is half of why a resumed card's history and its
 * live echoes cannot overlap; `StreamFeed.hydrate` has the other half.
 *
 * NOT EVERY REPLAY IS A MESSAGE WE SENT. The CLI marks some frames it wrote
 * itself the same way: a local command's `<local-command-stdout>` (its own
 * message, its own uuid; the command's INPUT echo is the one carrying ours),
 * remote-bash input (`uuid` freshly minted). Their ids are the CLI's, fresh,
 * and match nothing we sent, so carrying them costs nothing and saves this
 * function from guessing which replays are "ours".
 *
 * What CAN happen is more than one echo of ONE delivery: the duplicate
 * acknowledgment is the identical envelope, sent for a turn that did not run.
 * An echo proves "heard", never "ran" (#666). So the key is the delivery's
 * uuid, and only on a frame the CLI marked as a replay, which is the reference
 * webview's own duplicate-suppression rule (`isReplay` AND a `uuid` it already
 * holds). `userMessage()` mints a fresh `randomUUID()` per send, never derived
 * from the text, so the same words sent twice are two deliveries and both draw.
 *
 * `=== true`, for `isMeta`'s reason: another process's output. A tool result
 * is the CLI's own message and is never marked; the compaction summary is
 * `isReplay: false` (`spike/findings/1026-not-for-the-live-view.md`).
 */
function echoIdOf(m: Record<string, unknown>): string | undefined {
  return m.isReplay === true ? nonEmptyString(m.uuid) : undefined;
}

/**
 * The `activity` for an output frame, marked `sidechain` when a subagent sent
 * it (#1340). In the #1268 capture a BACKGROUND subagent's `assistant` frame
 * arrived after its parent turn's `result`: it is the session working, but it
 * is not a turn, and no `result` will come for it.
 */
function activityOf(type: string, m: Record<string, unknown>): EngineEvent {
  return m.parent_tool_use_id != null
    ? { type: 'activity', label: labelOf(type, m), sidechain: true }
    : { type: 'activity', label: labelOf(type, m) };
}

function finite(n: unknown): number | undefined {
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
}

/**
 * The entries of a `background_tasks_changed` the window can show (#1752).
 *
 * Kept: an entry with a string `task_id`. Its `description` is the CLI's own
 * words (trimmed, cut at `BACKGROUND_DESCRIPTION_MAX`); an entry without one is
 * named by its type rather than dropped, because it IS running. Left out: an
 * entry the CLI marks `ambient`, which its schema describes as "not activity
 * ... hosts should exclude them from activity indicators". `startedAt` is the
 * CLI's `start_time` when it is a real epoch-ms number, else 0 for "unknown"
 * (the store stamps it with the moment it first saw the task).
 */
export function backgroundTasksOf(raw: unknown[]): BackgroundTask[] {
  const out: BackgroundTask[] = [];
  for (const e of raw) {
    if (!e || typeof e !== 'object') continue;
    const t = e as Record<string, unknown>;
    if (typeof t.task_id !== 'string' || t.task_id === '') continue;
    if (t.ambient === true) continue;
    const kindOf = typeof t.task_type === 'string' && t.task_type ? t.task_type : 'unknown';
    const said = typeof t.description === 'string' ? t.description.replace(/\s+/g, ' ').trim() : '';
    const description = clipCodeUnits(said || kindOf, BACKGROUND_DESCRIPTION_MAX);
    const startedAt =
      typeof t.start_time === 'number' && Number.isFinite(t.start_time) && t.start_time > 0 ? t.start_time : 0;
    out.push({ id: t.task_id, kind: kindOf, description, startedAt });
  }
  return out;
}

/** What a field the translator could not use WAS, for the skip log. */
function kind(v: unknown): string {
  return v === undefined ? 'absent' : typeof v;
}

/** `{a: undefined}` -> `{}`, so an event never carries a key it has no value for. */
function defined<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

/**
 * What one Claude frame means, or `null` for a frame type this translator does
 * not know (the caller reports it once).
 */
export function translateClaudeFrame(
  m: Record<string, unknown>,
  skipped?: TranslatorHooks['onSkipped']
): EngineEvent[] | null {
  const type = typeof m.type === 'string' ? m.type : '';
  switch (type) {
    case 'system': {
      // `init` arrives once per TURN with the conversation's `session_id` —
      // the resume identity (E18-05, #404). `&& id` rejects the empty string,
      // as every consumer always did: learning '' would make the first REAL id
      // look like a change.
      //
      // It also carries the CLI's slash-command list (P2-E18-09) and the model
      // the session is running (#721) — the only frame that says either, once
      // per TURN, and nothing can ask for them. Each is its own event so a
      // store reads only its own; an absent or unusable field sends nothing
      // and the store keeps what it had.
      if (m.subtype === 'init') {
        const out: EngineEvent[] = [];
        const id = typeof m.session_id === 'string' ? m.session_id : '';
        if (id) out.push({ type: 'conversation', id });
        const commands = commandsEvent(m.slash_commands);
        // Whose commands these can be (issue 1662): `init` is the only frame
        // that names the session's MCP servers and plugins, and neither command
        // list says which command is whose.
        const origins = commands ? originsOf(m) : undefined;
        if (commands) out.push(origins ? { ...commands, origins } : commands);
        else skipped?.('stream command list ignored: not an array', { subtype: 'init', got: kind(m.slash_commands) });
        if (typeof m.model === 'string' && m.model.trim()) out.push({ type: 'model', id: m.model });
        else skipped?.('stream init model ignored', { got: kind(m.model) });
        // Which credential this session bills (issue 1920): `none` on the
        // subscription login, else where the API key came from. Read off the
        // PATH CLI 2.1.337's init schema, a REQUIRED enum there
        // (`spike/findings/1920-api-key-source.md`). Passed on as the CLI's
        // own word, unknown values included; what it means is the renderer's
        // decision. Absent or unusable says nothing, so a store keeps what it
        // had: an older CLI's silence is not "back on the subscription".
        if (typeof m.apiKeySource === 'string' && m.apiKeySource.trim()) {
          out.push({ type: 'api-key', source: m.apiKeySource.trim() });
        } else if (m.apiKeySource !== undefined) {
          // absent is an older CLI and not worth a line per turn; present but
          // unusable is a contract change, and is said
          skipped?.('stream init apiKeySource ignored', { got: kind(m.apiKeySource) });
        }
        // Whether fast mode serves this session (issue 1793), the first of the
        // two places the CLI says it; `result` below is the other.
        out.push(...fastModeEvent('init', m, skipped));
        // Where the CLI is working this turn (#1616): measured, a session
        // resumed from its starting folder reports the WORKTREE it was last in
        // here, because the CLI restores that itself. Only a restatement — the
        // consumer uses it to correct a folder it already believed had moved.
        if (typeof m.cwd === 'string' && m.cwd.trim()) out.push({ type: 'workdir', move: 'reported', cwd: m.cwd });
        return out;
      }
      // A plugin or skill change mid-session re-advertises the WHOLE list
      // under `commands` (not `slash_commands` — a different key on a
      // different subtype).
      if (m.subtype === 'commands_changed') {
        const commands = commandsEvent(m.commands);
        if (!commands) {
          skipped?.('stream command list ignored: not an array', { subtype: 'commands_changed', got: kind(m.commands) });
        }
        return commands ? [commands] : [];
      }
      // The mode the CLI says it is in (#1072): it leaves plan mode by itself
      // when a plan is approved, and announces it here. `status` carries other
      // things too and may carry no mode at all, so an absent field says
      // nothing; a mode we have no name for (`auto`, `dontAsk`) is not sent —
      // a stale chip beats a wrong one (P6).
      if (m.subtype === 'status') {
        if (m.permissionMode === undefined) return [];
        const mode = autonomyFromPermissionMode(m.permissionMode);
        if (!mode) {
          skipped?.('stream status mode ignored', {
            got: typeof m.permissionMode === 'string' ? m.permissionMode.slice(0, 40) : typeof m.permissionMode,
          });
        }
        return mode ? [{ type: 'mode', mode }] : [];
      }
      // The CLI's running BACKGROUND tasks, the whole list, re-sent whenever it
      // changes (#1359). Read from the binary: a state-diff listener compares
      // the running-task list before and after every state change and sends
      // this on any difference — not only on a kill. Shape MEASURED in #1268's
      // capture (`spike/probes/1268/captures/subagent.json`):
      //   {type:"system", subtype:"background_tasks_changed",
      //    tasks:[{task_id, task_type:"local_agent", description}]}
      // and `tasks: []` once the backgrounded subagent was gone. A `tasks` that
      // is not a list says nothing.
      //
      // THE ENTRIES ARE KEPT since #1752, not just counted: the window says
      // "background" and shows what is running. #1752's probe
      // (`spike/findings/1752-background-tasks.md`, CLI 2.1.337) measured a
      // backgrounded `Bash` and a `Monitor` (both `task_type:"local_bash"`)
      // with the tool call's own `description` and a `start_time` in epoch ms.
      // A pending `ScheduleWakeup` is never listed.
      if (m.subtype === 'background_tasks_changed') {
        if (!Array.isArray(m.tasks)) {
          skipped?.('stream background task list ignored: not an array', { got: kind(m.tasks) });
          return [];
        }
        return [{ type: 'background-work', running: m.tasks.length, tasks: backgroundTasksOf(m.tasks) }];
      }
      // `/compact`'s marker (#748 probe 3; shape in
      // `spike/findings/1026-not-for-the-live-view.md`):
      //   compact_metadata: {trigger: "manual", pre_tokens, post_tokens}
      if (m.subtype === 'compact_boundary') {
        const meta = (m.compact_metadata ?? {}) as Record<string, unknown>;
        return [
          {
            type: 'compaction',
            ...defined({
              trigger: typeof meta.trigger === 'string' ? meta.trigger : undefined,
              preTokens: finite(meta.pre_tokens),
              postTokens: finite(meta.post_tokens),
            }),
          },
        ];
      }
      // Remote Control's link (#1782), measured on 2.1.337
      // (`spike/findings/1782-remote-control.md`): `ready` then `connected`
      // around turning it on; `failed` / `policy_disabled` when it drops. The
      // state is passed through in the CLI's word; what it means for the badge
      // is the store's call.
      if (m.subtype === 'bridge_state') {
        if (typeof m.state !== 'string' || !m.state) {
          skipped?.('stream bridge state ignored', { got: kind(m.state) });
          return [];
        }
        return [
          {
            type: 'remote-control',
            kind: 'link',
            state: m.state,
            ...defined({
              detail: typeof m.detail === 'string' && m.detail.trim() ? m.detail : undefined,
              epoch: finite(m.bridge_epoch),
              // read off 2.1.337's code: `failed` carries `failure_kind`
              // (`terminal` when the CLI gave up, another word while it keeps
              // the link and rejoins), and the `connected` after a rejoin
              // carries `recovered: true`
              failureKind: typeof m.failure_kind === 'string' && m.failure_kind ? m.failure_kind : undefined,
              recovered: m.recovered === true ? true : undefined,
            }),
          },
        ];
      }
      // A notice the CLI sends about the conversation itself (issue 1660),
      // on its ordinary `informational` line. Only the ones
      // `claude-cli-notices.ts` recognises become a Feed line; every other
      // informational line is dropped as before.
      if (m.subtype === 'informational') {
        const notice = cliNoticeOf(m);
        return notice ? [{ type: 'cli-notice', notice }] : [];
      }
      // post_turn_summary / local_command: informational
      return [];
    }

    case 'conversation_reset':
      // The CLI saying, in as many words, that it threw the conversation away
      // (#748). `session_id` names the conversation being DISCARDED;
      // `new_conversation_id` is deliberately not carried — one measured
      // exchange had it match neither side (see `StreamFeed.onConversationReset`).
      return [
        {
          type: 'conversation-reset',
          ...(typeof m.session_id === 'string' ? { discarded: m.session_id } : {}),
        },
      ];

    case 'stream_event':
      // Output is arriving: an activity for EVERY frame (sidechain included —
      // a subagent working is the session working), then whatever it means
      // for the Feed. A sidechain one says so (#1340): it does not open a turn.
      return [activityOf(type, m), ...streamEventContent(m)];

    case 'assistant':
      return [activityOf(type, m), ...messageEvent('assistant', m)];

    case 'user':
      // Our own replay (`--replay-user-messages`) and tool results. Content,
      // not lifecycle: no activity. An echo names its delivery (#680,
      // `echoIdOf`), so one delivery draws one prompt.
      return messageEvent('user', m);

    case 'result':
      // The turn is over. This is stream mode's `Stop` hook.
      //
      // NO `usage` EVENT, deliberately (#1288). `result.usage` is per turn and
      // has no cache-write split, no thinking share and no subagent files;
      // Claude's usage is its transcript ledger, which has all three. One
      // usage path per provider — see `UsageEvent`.
      //
      // Fast mode's state as the turn ended (issue 1793): the only frame that
      // follows a mid-session `/fast`, so it comes BEFORE the turn-end, and
      // the footer is right by the time the turn reads as over.
      return [
        ...fastModeEvent('result', m, skipped),
        { type: 'turn-end', failed: turnOutcome(m) === true, label: labelOf(type, m) },
        ...promptsOver(m),
      ];

    case 'command_lifecycle':
      // A message that never gets its turn has no `result` to be named in.
      // `completed` is not used: for a message that was folded into a running
      // turn it comes BEFORE that turn's result.
      return PROMPT_DROPPED.has(asDisplayString(m.state)) && typeof m.command_uuid === 'string'
        ? [{ type: 'prompt-over', ids: [m.command_uuid], failed: true }]
        : [];

    case 'control_request': {
      // `can_use_tool` is the CLI handing us a decision. Other control
      // requests (`hook_callback`, `mcp_message`) are plumbing and must not
      // move the status. ANSWERING it is Claude's `approvals` control
      // (`claude-controls.ts`), which echoes `requestId` back.
      const req = m.request as Record<string, unknown> | undefined;
      // #1782: the work-secret ask is refused by Claude's controls the moment
      // it arrives (`claude-controls.ts`); this says so, for the log.
      // One with no id cannot be answered, so it is not claimed as refused.
      if (req?.subtype === WORK_SECRET_REQUEST) {
        return workSecretRequestId(m) ? [{ type: 'remote-control', kind: 'refused-ask', what: 'work-secret' }] : [];
      }
      return req?.subtype === 'can_use_tool' ? [permissionRequest(m, req)] : [];
    }

    case 'control_cancel_request':
      // The CLI took a `can_use_tool` back before anyone answered it.
      return [{ type: 'permission-withdrawn', requestId: asDisplayString(m.request_id) }];

    case 'rate_limit_event':
      // The plan's usage limit (issue 1607): whether requests are served and
      // when the limiting window resets. Not lifecycle; a turn the limit
      // stopped still ends on its own `result`.
      return planLimitEvent(m, skipped);

    case 'prompt_suggestion': {
      // The CLI's guess at the next prompt (#1635), ~1.2 s after `result` —
      // `claude-prompt-suggestions.ts`. Not activity: it moves no status.
      const text = readPromptSuggestion(m);
      if (!text) skipped?.('prompt suggestion ignored: no text', { got: kind(m.suggestion) });
      return text ? [{ type: 'prompt-suggestion', text }] : [];
    }

    default:
      return UNDERSTOOD_SILENT.has(type) ? [] : null;
  }
}

const PROMPT_DROPPED: ReadonlySet<string> = new Set(['cancelled', 'discarded', 'refused']);

/**
 * Whose turn a `result` ends (issue 2145). Read off the CLI's own source
 * (2.1.332): `user_message_uuids` lists the client uuids the turn consumed, on
 * an error result too; the single `user_message_uuid` is the older form.
 */
function promptsOver(m: Record<string, unknown>): EngineEvent[] {
  const listed: unknown[] = Array.isArray(m.user_message_uuids) ? m.user_message_uuids : [m.user_message_uuid];
  const ids = listed.filter((x): x is string => typeof x === 'string' && x !== '');
  return ids.length > 0 ? [{ type: 'prompt-over', ids, failed: turnOutcome(m) === true }] : [];
}

/**
 * The plan's usage limit (issue 1607), off `rate_limit_event`. Read off the
 * PATH CLI 2.1.337's schema (`spike/findings/1607-rate-limit-event.md`):
 * `rate_limit_info.status` is REQUIRED, one of `allowed` / `allowed_warning` /
 * `rejected`, and is the one that says whether requests are refused (a single
 * window marked rejected is not). `resetsAt` is optional, an integer in Unix
 * SECONDS; `rateLimitType` is optional and names the limiting window.
 *
 * FAIL-OPEN: no info, or a status this build does not know, sends nothing,
 * so the card behaves as it always did. A reset time that is not a plausible
 * count of seconds is left off (and said), and the report still goes.
 */
function planLimitEvent(m: Record<string, unknown>, skipped?: TranslatorHooks['onSkipped']): EngineEvent[] {
  const info = m.rate_limit_info;
  if (!info || typeof info !== 'object' || Array.isArray(info)) {
    skipped?.('rate_limit_event ignored: no rate_limit_info', { got: kind(info) });
    return [];
  }
  const i = info as Record<string, unknown>;
  const state = PLAN_LIMIT_STATES[typeof i.status === 'string' ? i.status : ''];
  if (!state) {
    skipped?.('rate_limit_event ignored: status not understood', { got: kind(i.status) });
    return [];
  }
  const ev: PlanLimitEvent = { type: 'plan-limit', state };
  const r = i.resetsAt;
  // seconds: anything past ~year 5000 in seconds is a different unit, not a date
  if (typeof r === 'number' && Number.isFinite(r) && r > 0 && r < 1e11) ev.resetsAt = Math.round(r) * 1000;
  else if (r !== undefined && r !== null) skipped?.('rate_limit_event resetsAt ignored', { got: kind(r) });
  if (typeof i.rateLimitType === 'string' && i.rateLimitType.trim()) {
    ev.window = clipCodeUnits(i.rateLimitType.trim(), PLAN_LIMIT_WINDOW_MAX);
  }
  // optional, a fraction of the limiting window (the schema's `utilization`)
  const used = i.utilization;
  if (typeof used === 'number' && Number.isFinite(used) && used >= 0 && used <= 10) ev.used = used;
  else if (used !== undefined && used !== null) skipped?.('rate_limit_event utilization ignored', { got: kind(used) });
  return [ev];
}

/** The CLI's words for the top-level status, in the host's. Anything else is not understood. */
const PLAN_LIMIT_STATES: Record<string, PlanLimitState | undefined> = {
  allowed: 'allowed',
  allowed_warning: 'warning',
  rejected: 'reached',
};

/**
 * Whether fast mode is serving this session (issue 1793), off `system:init`
 * or `result`. Read off the PATH CLI 2.1.337's schemas
 * (`spike/findings/1793-fast-mode-state.md`): `fast_mode_state`, an OPTIONAL
 * enum `off` | `cooldown` | `on` on both frames, computed from the session's
 * live state each time (so a mid-session `/fast` shows on the next `result`).
 * Passed on as the CLI's own word; what it means is the renderer's decision.
 * Absent says nothing (an older CLI, or a result path that leaves it out), so
 * a store keeps what it had; present but unusable is a contract change and
 * is said.
 */
function fastModeEvent(
  frame: 'init' | 'result',
  m: Record<string, unknown>,
  skipped?: TranslatorHooks['onSkipped']
): EngineEvent[] {
  const v = m.fast_mode_state;
  if (typeof v === 'string' && v.trim()) return [{ type: 'fast-mode', state: v.trim() }];
  if (v !== undefined) skipped?.('stream fast_mode_state ignored', { frame, got: kind(v) });
  return [];
}

/**
 * The ask out of a `can_use_tool` — field for field what `StreamPermissions`
 * read off the frame before #1287, with the same defaults. The id is at the
 * TOP level on this direction (the reply nests its id; see
 * `readControlResponse`), and an id-less request still becomes an event with
 * `requestId: ''`: the status says the CLI is waiting, as it always did, and
 * the router declines to hold what it cannot answer.
 */
function permissionRequest(m: Record<string, unknown>, req: Record<string, unknown>): EngineEvent {
  return {
    type: 'permission-request',
    requestId: asDisplayString(m.request_id),
    tool: asDisplayString(req.tool_name, 'unknown'),
    input: (req.input as Record<string, unknown>) ?? {},
    ...defined({
      reason: typeof req.decision_reason === 'string' ? req.decision_reason : undefined,
      reasonType: typeof req.decision_reason_type === 'string' ? req.decision_reason_type : undefined,
      displayName: typeof req.display_name === 'string' ? req.display_name : undefined,
      toolCallId: typeof req.tool_use_id === 'string' && req.tool_use_id ? req.tool_use_id : undefined,
      suggestions: Array.isArray(req.permission_suggestions)
        ? (req.permission_suggestions as Array<Record<string, unknown>>)
        : undefined,
    }),
  };
}

/**
 * A command list off `system:init.slash_commands` or `commands_changed.commands`,
 * or `null` when the field is not a list (the store keeps what it had).
 *
 * TWO SPELLINGS, BOTH MEASURED (moved from `stream-commands.ts`): bare names
 * in `system:init`, `{name, description, argumentHint}` in `commands_changed`.
 * An unreadable entry is dropped and counted rather than failing the list.
 */
function commandsEvent(list: unknown): CommandsEvent | null {
  if (!Array.isArray(list)) return null;
  const commands = list.map(parseCommand).filter((c): c is CliCommand => c !== null);
  return { type: 'commands', commands, dropped: list.length - commands.length };
}

/**
 * The session's MCP server and plugin names off `system:init` (issue 1662),
 * or `undefined` when it carries no server list at all (an older CLI: the
 * store keeps what it had).
 *
 * READ OFF THE PATH CLI 2.1.337's init schema: `mcp_servers` is a required
 * array of `{name, status, source?}` and `plugins` an array of
 * `{name, path, source?, version?}`. Every server counts whatever its status:
 * one still connecting at `init` serves its skills later, through
 * `commands_changed`, and the next turn's `init` says so again anyway.
 */
function originsOf(m: Record<string, unknown>): CommandOrigins | undefined {
  if (!Array.isArray(m.mcp_servers)) return undefined;
  const names = (list: unknown): string[] =>
    Array.isArray(list)
      ? list
          .map((e) => (e && typeof e === 'object' ? (e as Record<string, unknown>).name : undefined))
          .filter((n): n is string => typeof n === 'string' && n.trim() !== '')
      : [];
  return { mcpServers: names(m.mcp_servers), plugins: names(m.plugins) };
}

function parseCommand(entry: unknown): CliCommand | null {
  if (typeof entry === 'string') return entry.trim() ? { name: entry } : null;
  if (entry && typeof entry === 'object') {
    const o = entry as Record<string, unknown>;
    if (typeof o.name !== 'string' || !o.name.trim()) return null;
    return {
      name: o.name,
      description: typeof o.description === 'string' ? o.description : undefined,
    };
  }
  return null;
}

/** The agent's own worktree tools (#1616), by the names the CLI gives them. */
const WORKTREE_TOOLS = new Set(['EnterWorktree', 'ExitWorktree']);
/** How many worktree calls may wait for their results at once. A turn makes one. */
const MAX_PENDING_WORKTREE_CALLS = 16;

/**
 * The agent moving between worktrees (#1616), read off its OWN tool calls.
 *
 * The one piece of state this translator keeps, and why it needs any: a tool
 * RESULT names its call only by `tool_use_id`, never by tool, and the shape of
 * `EnterWorktree`'s result (`worktreePath`, `worktreeBranch`) is also part of
 * the Agent tool's. So the call's id is remembered when the `assistant` frame
 * names the tool, and only a result for one of those ids is read.
 *
 * Shapes read off the PATH binary's schemas and MEASURED against CLI 2.1.322
 * (`spike/findings/1616-enter-worktree.md`): the `user` frame carrying the
 * result has the structured output at top level as `tool_use_result` —
 *   EnterWorktree: {worktreePath, worktreeBranch?, message}
 *   ExitWorktree:  {action, originalCwd, worktreePath, restoredCwd?, ...}
 * A failed call (`is_error`), or a result in any other shape, moves nothing
 * (P6): the panes stay where they were and the skip is logged.
 */
export function worktreeMoves(skipped?: TranslatorHooks['onSkipped']): EngineTranslator {
  const pending = new Map<string, string>();
  return (m) => {
    // a subagent's own worktree is the subagent's, not the session's
    if (m.parent_tool_use_id != null) return [];
    const message = (m.message ?? {}) as Record<string, unknown>;
    const content = Array.isArray(message.content) ? (message.content as unknown[]) : [];
    if (m.type === 'assistant') {
      for (const c of content) {
        const b = (c ?? {}) as Record<string, unknown>;
        if (b.type !== 'tool_use' || typeof b.id !== 'string' || typeof b.name !== 'string') continue;
        if (!WORKTREE_TOOLS.has(b.name)) continue;
        pending.set(b.id, b.name);
        // bounded: a call whose result never came must not be held for ever
        if (pending.size > MAX_PENDING_WORKTREE_CALLS) pending.delete(pending.keys().next().value as string);
      }
      return [];
    }
    if (m.type !== 'user' || pending.size === 0) return [];
    const out: EngineEvent[] = [];
    for (const c of content) {
      const b = (c ?? {}) as Record<string, unknown>;
      if (b.type !== 'tool_result' || typeof b.tool_use_id !== 'string') continue;
      const tool = pending.get(b.tool_use_id);
      if (!tool) continue;
      pending.delete(b.tool_use_id);
      if (b.is_error === true) {
        skipped?.('worktree tool failed; the session stays where it was', { tool });
        continue;
      }
      const ev = worktreeMoveOf(tool, m.tool_use_result);
      if (ev) out.push(ev);
      else skipped?.('worktree tool result unreadable; the session stays where it was', { tool });
    }
    return out;
  };
}

function worktreeMoveOf(tool: string, result: unknown): EngineEvent | null {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return null;
  const r = result as Record<string, unknown>;
  const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);
  if (tool === 'EnterWorktree') {
    const cwd = str(r.worktreePath);
    if (!cwd) return null;
    const branch = str(r.worktreeBranch);
    return { type: 'workdir', move: 'entered', cwd, ...(branch ? { branch } : {}) };
  }
  // ExitWorktree: `restoredCwd` is where the session really ended up (the
  // CLI's fallback when the original folder is gone), else `originalCwd`
  const cwd = str(r.restoredCwd) ?? str(r.originalCwd);
  return cwd ? { type: 'workdir', move: 'left', cwd } : null;
}

/** The `events` capability both Claude adapters declare. */
export const claudeEvents: EventCapability = {
  createTranslator(hooks: TranslatorHooks): EngineTranslator {
    const reported = new Set<string>();
    const moves = worktreeMoves(hooks.onSkipped);
    const workers = workerFrames(hooks.onSkipped);
    const makes = worktreeMakes(hooks.onSkipped);
    const blocks = autoModeBlocks(hooks.onSkipped);
    return (frame) => {
      const events = translateClaudeFrame(frame, hooks.onSkipped);
      if (events !== null) {
        // `blocks` last: the auto-mode notice (issue 2015) FOLLOWS the turn's
        // end, so the turn ends as it always did and then the notice moves the
        // card to "needs you" (`stream-status.ts`), and the Feed draws it last.
        const more = [...moves(frame), ...workers(frame), ...makes(frame), ...toolRuns(frame), ...wakeups(frame), ...schedules(frame), ...blocks(frame)];
        return more.length > 0 ? [...events, ...more] : events;
      }
      const type = typeof frame.type === 'string' ? frame.type : '(no type)';
      if (!reported.has(type)) {
        reported.add(type);
        hooks.onUnknown?.(type);
      }
      return [];
    };
  },
};
