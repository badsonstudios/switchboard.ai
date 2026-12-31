// ONE ACP SESSION'S ENGINE (E40 item 06, #1289) — the JSON-RPC client, its
// lifecycle, its controls, and the half of the translation that needs to know
// what was asked. `acp-events.ts` is the content half.
//
// IT RIDES THE EXISTING STREAM TRANSPORT. `StreamService` already spawns the
// agent through `launchSpec` (a `.cmd` through an absolute `cmd.exe`, the
// line built by `execSpec` since issue 1984, when libuv's own quoting split a
// spaced `.cmd` path as soon as an argument had a space), frames NDJSON, logs and skips a
// line that is not JSON, and reports a dead child to `SessionManager`, which
// ends the session exactly as it ends a dead Claude CLI. So this is not a
// transport: it is a translator and a set of controls over one, paired by
// switchboard's session id (`acp-provider.ts`).
//
// ── THE LIFECYCLE ──────────────────────────────────────────────────────────
//
//   attach      -> `initialize` (no `fs/*`, no `terminal/*`: design §4 decision 1)
//   initialized -> `session/load` when resuming AND the agent says `loadSession`,
//                  else `session/new`. Both carry `cwd` and the Session Bus in
//                  `mcpServers` (measured: Codex launched it and used its tools).
//   -32000      -> `authenticate` with the provider's named method, ONCE, then
//                  `session/new` again. A provider that names none surfaces the
//                  error. NOT MEASURED (it would open the owner's browser);
//                  written from the spec and fail-open: every failure is a
//                  visible notice and a settled turn, never a throw.
//   load fails  -> `session/new` (a fresh conversation beats no session).
//   opened      -> re-apply model, effort and mode (measured: `session/load`
//                  RESETS them to the agent's defaults), then READY: queued
//                  prompts go, one at a time.
//
// ── FAIL-OPEN (P6) ─────────────────────────────────────────────────────────
//
// A frame that is not JSON-RPC is skipped (reported once). An unknown
// `session/update` variant, an unknown notification and an unknown agent
// request are each reported once per type per session and skipped; the
// request is answered -32601 so the agent is not left waiting. A provider
// error ends the turn `failed` with the agent's words on screen. Nothing here
// throws into the pump, and no promise it hands out ever rejects.
import type { ControlVerdict } from '../../../shared/control';
import { errorText } from '../../../shared/error-text';
import type { AutonomyMode } from '../../../shared/sessions';
import type { PlanLimitWindow } from '../../../shared/usage-report';
import type { PromptAttachment } from '../../../shared/prompt-attachments';
import type { ControlSession, PermissionDecision, SessionControls } from '../../sessions/engine-controls';
import type { EngineEvent, Refusal, TranslatorHooks } from '../../sessions/engine-events';
import { shownText, shownValue } from '../../bus/private-server-name';
import { besideBlock, briefBlock, briefDigest } from './acp-brief';
import { AcpContent } from './acp-events';
import {
  AUTH_REQUIRED,
  CANCELLED_OUTCOME,
  METHOD_NOT_FOUND,
  type AcpMcpServer,
  type AgentInfo,
  type ConfigOption,
  type ModeState,
  type ModelState,
  type PermissionOption,
  type RpcId,
  asObject,
  classify,
  errorResponse,
  initializeParams,
  notification,
  permissionOutcome,
  readConfigOptions,
  readInitialize,
  readModelState,
  readModes,
  readPermissionOptions,
  request,
  response,
  systemPromptParam,
  type Inbound,
} from './acp-protocol';
import { bothNos, type SaidNo } from './acp-nos';
import { mergeCall, readQuestion, serverOf, subjectOf } from './acp-question';

/** How long a control waits for the session to be open before refusing. */
export const READY_WAIT_MS = 60_000;
/** How long a control waits for the agent's reply. */
export const REPLY_WAIT_MS = 30_000;
/**
 * How long the session may take to OPEN (initialize -> session/new or load)
 * before it is failed on screen. Without it an agent that never answers would
 * leave a queued prompt's card on `working` for ever (review of #1289).
 */
export const SETUP_DEADLINE_MS = 60_000;
/** ...and while an `authenticate` is running, which may be a person signing in
 *  in a browser. */
export const AUTH_DEADLINE_MS = 5 * 60_000;
/** conversations whose model / effort a provider remembers, at most */
export const MAX_REMEMBERED = 200;
/** running tool calls remembered for the question that may be asked about one */
const MAX_CALLS = 200;

/** How much a mode lets through without asking, the strictest first. */
const LOOSENESS: Record<AutonomyMode, number> = { plan: 0, ask: 1, 'auto-edit': 2, 'full-auto': 3 };

/** What one start of a session needs, captured at `buildSpawn`. */
export interface AcpStart {
  cwd: string;
  resumeSessionId?: string;
  /**
   * What the host kept for `resumeSessionId` (#1317) — the fallback when this
   * process's own memory has nothing for it, which is every reopen after an
   * app restart.
   */
  resumeSettings?: Remembered;
  autonomy?: AutonomyMode;
  mcpServers: AcpMcpServer[];
  /** the name our own server has in there, exactly: a private one is new at each start (issue 2430) */
  ourServer?: string;
  /** `SpawnOptions.appendSystemPrompt` */
  brief?: string;
  /**
   * A name for a conversation that has none. It is given before the first message, so the
   * agent does not ask a model for one (Codex's adapter does, beside the first turn).
   */
  name?: string;
  /** a PM started it: its modes are `startedModeMap`'s */
  started?: boolean;
  /** the provider never saw this session's start: refuse to open (no folder) */
  lost?: boolean;
}

/** The parts of the provider's configuration a session reads. */
export interface AcpSessionConfig {
  displayName: string;
  /** host autonomy -> this agent's mode id. Absent: no live mode switch. */
  modeMap?: Partial<Record<AutonomyMode, string>>;
  /** the same for a session a PM started (issue 2430). Absent: `modeMap`. */
  startedModeMap?: Partial<Record<AutonomyMode, string>>;
  /** which `authMethods` id to try on "Authentication required". Absent: none. */
  authMethodId?: string;
  /** reported to the agent as `clientInfo.version` */
  clientVersion: string;
  /**
   * The account's plan-limit windows, read beside the agent (Codex: one
   * `codex app-server` call, #1290). Called at ready and after every turn;
   * expected to cache. Absent: no limits are ever reported.
   */
  limits?: () => Promise<PlanLimitWindow[] | undefined>;
  /** Absent: starting the agent counts as opening the session. */
  firstRun?: AcpFirstRun;
}

/**
 * For an agent whose first start is a DOWNLOAD (Codex: `npx` fetches 173 MB,
 * issue 2155). ACP says nothing about it: the agent just does not answer
 * `initialize` yet. So that step gets a time of its own, and the card a line.
 */
export interface AcpFirstRun {
  /** how long `initialize` may take, download included; then it is a hang */
  waitMs: number;
  /** no answer after this long: say `notice` on the card, once */
  noticeAfterMs: number;
  notice: string;
}

/** What a provider remembers of a conversation across its sessions (in memory). */
export interface Remembered {
  model?: string;
  effort?: string;
  /** `briefDigest` of the standing instructions this conversation was given last */
  brief?: string;
}

type Purpose = 'init' | 'auth' | 'new' | 'load' | 'prompt' | 'set-config' | 'set-mode' | 'set-model' | 'set-title';

interface Outstanding {
  purpose: Purpose;
  /** for a `set-*`: the category ('model' | 'thought_level' | 'mode') and the value asked for */
  category?: string;
  value?: string;
  /** sent by `reapply` after an open, not by a control */
  reapply?: boolean;
  settle?: (v: { ok: true; result: Record<string, unknown> } | { ok: false; message: string }) => void;
}

type Phase = 'starting' | 'opening' | 'configuring' | 'ready' | 'failed' | 'gone';

/** A frame this session minted for its own loopback (`ControlSession.loopback`). */
interface Minted {
  events: EngineEvent[];
}

const THOUGHT_LEVEL = 'thought_level';

/**
 * Updates that say the agent is at work again. Not `tool_call`: a call, like a
 * question, may have been on its way already when the no went out.
 */
const GOES_ON = new Set(['agent_message_chunk', 'agent_thought_chunk', 'plan']);

export class AcpSession {
  private control: ControlSession | undefined;
  private hooks: TranslatorHooks | undefined;
  private phase: Phase = 'starting';
  private nextId = 1;
  private readonly outstanding = new Map<RpcId, Outstanding>();
  private agent: AgentInfo | undefined;
  private acpSessionId: string | undefined;
  private config: ConfigOption[] | null = null;
  private modes: ModeState | null = null;
  private models: ModelState | null = null;
  /** the conversation's name, as the agent last said it */
  private title: string | undefined;
  private usage: { used: number; size: number } | undefined;
  private authTried = false;
  /** the prompt in flight, by its request id */
  private turn: RpcId | undefined;
  private readonly queue: Array<{
    text: string;
    attachments: readonly PromptAttachment[];
    /** asked when its turn has come: no, and it is not sent (issue 2344) */
    goes?: () => boolean;
  }> = [];
  /** held `session/request_permission`s, by the id the event carried */
  private readonly permissions = new Map<string, { rawId: RpcId; options: PermissionOption[]; what: string }>();
  /**
   * The last question the app answered with a no in this turn, until the agent
   * goes on or a LATER one gets a yes (issue 2430). A turn that then ends `cancelled` ended because of it:
   * Codex answers a declined command that way (measured, #1285), the same as a Stop.
   *
   * `beside`: the questions that were up as well when the no went out. A yes to one
   * of those says nothing: Codex asks about two commands of one step together, and
   * one no ends the turn whatever the other gets (seen, issue 2344).
   */
  private refused: { nos: readonly SaidNo[]; beside: ReadonlySet<string> } | undefined;
  /** standing instructions to put in front of the next message (`acp-brief.ts`) */
  private owedBrief: { text: string; digest: string } | undefined;
  /** tool calls that have not ended, as reported so far: a question about one
   *  may carry nothing but its id (`acp-question.ts`). Every session's: a
   *  subagent asks on the parent's behalf. */
  private readonly calls = new Map<string, Record<string, unknown>>();
  private readonly content = new AcpContent();
  private readonly reported = new Set<string>();
  /** frames already handled — the translator and `receive` both see each one */
  private readonly handled = new WeakSet<object>();
  private readonly minted = new WeakMap<object, Minted>();
  /**
   * The host mode the card last asked for (its start autonomy, then each live
   * `set`). Read back by `modeEvent` when two host modes share one agent mode
   * (#1290: Codex's ask and auto-edit are both `workspace-write`), so the chip
   * keeps the user's choice instead of jumping to the first match.
   */
  private hostMode: AutonomyMode | undefined;
  /** the mode the session opens in: the card's, or one picked while it opens */
  private openMode: AutonomyMode | undefined;
  /** live mode switches not settled yet. NO PROMPT GOES while there is one. */
  private modeSets = 0;
  /** the last live switch asked for, and why it did not take */
  private lastSwitch: { mode: AutonomyMode; refused?: string } | undefined;
  private readonly readyWaiters = new Set<(ok: boolean) => void>();
  private setupError: string | undefined;
  private setupTimer: ReturnType<typeof setTimeout> | undefined;
  private firstRunTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    readonly id: string,
    private readonly start: AcpStart,
    private readonly cfg: AcpSessionConfig,
    private readonly memory: Map<string, Remembered>
  ) {
    this.hostMode = start.autonomy;
    this.openMode = start.autonomy;
  }

  /** Host mode -> this agent's, for this session: a started one has a stricter table where the AI has one. */
  private get modeMap(): Partial<Record<AutonomyMode, string>> | undefined {
    return (this.start.started ? this.cfg.startedModeMap : undefined) ?? this.cfg.modeMap;
  }

  // ── wiring ──────────────────────────────────────────────────────────────

  /** The controls arrived: the handshake starts. Idempotent. */
  attach(control: ControlSession): void {
    if (this.control) return;
    this.control = control;
    if (this.start.lost) {
      // The provider never saw this session's `buildSpawn`, so it does not
      // know the folder. Opening one anyway would point the agent at the app's
      // own working directory, which is worse than not opening (review of #1289).
      this.loopback(this.fail('could not start: the session lost its folder before it opened'));
      return;
    }
    const first = this.cfg.firstRun;
    this.deadline(first?.waitMs ?? SETUP_DEADLINE_MS);
    if (first) {
      this.firstRunTimer = setTimeout(() => {
        if (this.phase === 'starting') this.loopback(this.content.notice(first.notice));
      }, first.noticeAfterMs);
      this.firstRunTimer.unref?.();
    }
    this.ask('init', 'initialize', initializeParams(this.cfg.clientVersion));
  }

  /** (Re)arm the setup deadline. Cleared when the session is ready or ends. */
  private deadline(ms: number): void {
    if (this.setupTimer) clearTimeout(this.setupTimer);
    this.setupTimer = setTimeout(() => {
      this.setupTimer = undefined;
      if (this.phase === 'starting' && this.cfg.firstRun) {
        this.loopback(this.fail(`did not start within ${Math.round(ms / 60_000)} minutes`));
      } else if (this.phase === 'starting' || this.phase === 'opening') {
        this.loopback(this.fail('did not open a session in time'));
      }
    }, ms);
    this.setupTimer.unref?.();
  }

  private clearTimers(): void {
    if (this.setupTimer) clearTimeout(this.setupTimer);
    if (this.firstRunTimer) clearTimeout(this.firstRunTimer);
    this.setupTimer = undefined;
    this.firstRunTimer = undefined;
  }

  setHooks(hooks: TranslatorHooks): void {
    this.hooks = hooks;
  }

  /**
   * The translator: one frame in, its events out. Runs BEFORE `receive` on
   * every frame (the pump's order), so the state change happens here and
   * `receive` skips a frame already handled — the engine still drives itself
   * when a provider's translator could not be built.
   */
  translate(frame: Record<string, unknown>): EngineEvent[] {
    const mine = this.minted.get(frame);
    if (mine) return mine.events;
    if (this.handled.has(frame)) return [];
    this.handled.add(frame);
    try {
      return this.onFrame(frame);
    } catch (err) {
      this.note('acp frame handling threw: frame skipped', {
        error: errorText(err),
      });
      return [];
    }
  }

  receive(frame: Record<string, unknown>): void {
    if (this.minted.has(frame) || this.handled.has(frame)) return;
    this.handled.add(frame);
    try {
      this.onFrame(frame);
    } catch (err) {
      this.note('acp frame handling threw: frame skipped', {
        error: errorText(err),
      });
    }
  }

  /**
   * The session is going: settle everything now. Idempotent. `exited`: its
   * process ended and its card is still there, so what it never sent is put on
   * the card. A session being closed has no card left to put it on.
   */
  forget(exited = false): void {
    if (this.phase === 'gone') return;
    // `failed` has said it already
    const opened = this.phase !== 'starting' && this.phase !== 'opening';
    this.phase = 'gone';
    const unsent = this.dropQueued();
    if (exited && !opened) unsent.push({ type: 'open-failed', why: `${this.cfg.displayName} stopped before it opened` });
    this.clearTimers();
    this.calls.clear();
    for (const o of this.outstanding.values()) o.settle?.({ ok: false, message: 'the session has stopped' });
    this.outstanding.clear();
    this.permissions.clear();
    for (const w of this.readyWaiters) w(false);
    this.readyWaiters.clear();
    if (exited && unsent.length > 0) this.loopback(unsent);
  }

  // ── the controls ────────────────────────────────────────────────────────

  controls(): SessionControls {
    const controls: SessionControls = {
      approvals: {
        answer: (requestId, decision, no) => this.answer(requestId, decision, no),
      },
      interrupt: { interrupt: () => this.interrupt() },
      models: {
        list: () => this.listModels(),
        set: (model) => this.setModel(model),
      },
      effort: {
        get: () => this.getEffort(),
        set: (level) => this.setEffort(level),
      },
      contextUsage: { get: () => Promise.resolve(this.contextUsage()) },
      // A LIVE switch (`session/set_mode` / a `mode` config option), unlike
      // Claude's. Only declared when the provider says how the host's modes
      // map onto its agent's: guessing that "plan" means some agent's
      // "read-only" is exactly the kind of guess the standing rule forbids.
      modes: this.modeMap ? { set: (mode) => this.setMode(mode) } : {},
      ...(this.modeMap ? {} : { noModes: true as const }),
      slashCommands: {},
      prompt: (text, attachments, _promptId, goes) => this.prompt(text, attachments, goes),
      queuesPrompts: true,
      receive: (frame) => this.receive(frame),
      forget: (exited) => this.forget(exited),
    };
    return controls;
  }

  private prompt(text: string, attachments: readonly PromptAttachment[], goes?: () => boolean): boolean {
    if (this.phase === 'failed' || this.phase === 'gone' || !this.control) return false;
    // Attachments this agent cannot take refuse the whole prompt, as the PTY
    // did: sending the words and quietly dropping the picture is worse.
    if (attachments.some((a) => a.kind === 'pdf' || (a.kind === 'image' && this.agent && !this.agent.image))) {
      this.note('acp prompt refused: an attachment this agent cannot take', {});
      return false;
    }
    // (one that waits already goes first: a turn has just ended, and `drain` comes next)
    if (this.phase !== 'ready' || this.turn !== undefined || this.modeSets > 0 || this.queue.length > 0) {
      this.queue.push({ text, attachments, ...(goes ? { goes } : {}) });
      return true;
    }
    this.sendPrompt(text, attachments);
    return true;
  }

  private sendPrompt(text: string, attachments: readonly PromptAttachment[]): void {
    // ACP does not echo the prompt (Claude does), so the Feed hears it from us
    // HERE, when the agent takes it, so a prompt typed mid-reply is drawn after
    // that reply rather than in the middle of it (review of #1289).
    const events = this.content.userPrompt(text);
    const blocks: Array<Record<string, unknown>> = [];
    let dropped = 0;
    for (const a of attachments) {
      if (a.kind === 'image') {
        // `prompt()` checked this, unless `initialize` had not answered yet
        if (this.agent && !this.agent.image) dropped++;
        else blocks.push({ type: 'image', mimeType: a.mediaType, data: a.data });
      } else if (a.kind === 'text') blocks.push({ type: 'text', text: `${a.title}:\n${a.text}` });
    }
    if (dropped > 0) {
      events.push(...this.content.notice(`${this.cfg.displayName} cannot take pictures; ${dropped} was not sent.`));
    }
    this.loopback(events);
    if (text) blocks.push({ type: 'text', text });
    // an agent's own `/command` is one only at the very beginning: it waits for the next message
    const command = text.trimStart().startsWith('/');
    const brief = command ? undefined : this.owedBrief;
    // what the host has to say comes after the instructions it is about
    const beside = command ? undefined : this.control?.beside?.();
    if (beside) blocks.unshift({ type: 'text', text: besideBlock(beside) });
    if (brief) blocks.unshift({ type: 'text', text: briefBlock(brief.text) });
    this.refused = undefined;
    this.turn = this.ask('prompt', 'session/prompt', {
      sessionId: this.acpSessionId,
      prompt: blocks,
    });
    if (brief && this.turn !== undefined) {
      this.owedBrief = undefined;
      this.loopback(this.keep({ brief: brief.digest }));
    }
  }

  /** Stop. Also while the session is still opening: the prompts that wait for it must not go out later. */
  private interrupt(): boolean {
    if (!this.control) return false;
    // from here the turn ends because of the user
    this.refused = undefined;
    const unsent = this.dropQueued();
    if (this.turn === undefined) {
      // Nothing running, but a queued prompt already moved the card to
      // `working`: it is owed the turn end it will now never get.
      if (unsent.length > 0) this.loopback([...unsent, { type: 'turn-end', failed: false, label: 'acp:cancelled' }]);
      return true;
    }
    this.control.send(notification('session/cancel', { sessionId: this.acpSessionId }));
    // The spec: after a cancel the client MUST answer every pending
    // permission request `cancelled`. And the bar must go.
    this.loopback([...this.settlePermissions(true), ...unsent]);
    return true;
  }

  /**
   * Empty the queue: what was in it is not going to be sent. The one way to do
   * it, because a queued prompt is nowhere on screen (it is drawn when it is
   * sent, and the box was cleared). So each goes on the card, marked as not
   * sent. Empty when nothing waited; otherwise the caller owes the turn's end.
   */
  private dropQueued(): EngineEvent[] {
    return this.queue.splice(0).flatMap((p) => this.content.notSent(p.text, p.attachments));
  }

  /** The same for the ones that may not go in any more, and only those. */
  private dropStale(): EngineEvent[] {
    if (!this.queue.some((p) => p.goes)) return [];
    const all = this.queue.splice(0);
    const stale = new Set(all.filter((p) => p.goes?.() === false));
    this.queue.push(...all.filter((p) => !stale.has(p)));
    return [...stale].flatMap((p) => this.content.notSent(p.text, p.attachments));
  }

  private answer(requestId: string, decision: PermissionDecision, no?: Refusal): boolean {
    const held = this.permissions.get(requestId);
    if (!held || !this.control) return false;
    const outcome = permissionOutcome(held.options, decision.behavior);
    if (!outcome) {
      this.note('acp permission answer dropped: no allow_once option offered', {
        requestId,
      });
      this.loopback(
        this.content.notice(
          `${this.cfg.displayName} offered no way to allow this just once; answer it with Deny, or allow it in ${this.cfg.displayName} itself.`
        )
      );
      return false;
    }
    this.permissions.delete(requestId);
    const sent = this.control.send(response(held.rawId, outcome));
    if (decision.behavior === 'deny') {
      // a no to one that was up beside it is told with it: neither may be left out
      const before = this.refused?.beside.has(requestId) ? this.refused.nos : [];
      if (no && sent) this.refused = { nos: [...before, { ...no, what: held.what }], beside: new Set(this.permissions.keys()) };
    } else if (!this.refused?.beside.has(requestId)) this.refused = undefined;
    return sent;
  }

  private async listModels(): Promise<ControlVerdict> {
    if (!(await this.whenReady())) return this.notOpen();
    const opt = this.option('model');
    const models = opt
      ? opt.choices.map((c) => ({
          value: c.value,
          displayName: c.name ?? c.value,
          ...(c.description ? { description: c.description } : {}),
        }))
      : this.models?.available.map((c) => ({
          value: c.value,
          displayName: c.name ?? c.value,
          ...(c.description ? { description: c.description } : {}),
        }));
    if (!models)
      return {
        ok: false,
        reason: 'refused',
        message: `${this.cfg.displayName} did not say which models it has`,
      };
    return { ok: true, response: { models } };
  }

  private async setModel(model: unknown): Promise<ControlVerdict> {
    const want = typeof model === 'string' ? model.trim() : '';
    if (!want) return { ok: false, reason: 'invalid', message: 'no model named' };
    return this.setSetting('model', want, { model: want });
  }

  private async getEffort(): Promise<ControlVerdict> {
    if (!(await this.whenReady())) return this.notOpen();
    const opt = this.option(THOUGHT_LEVEL);
    const model = this.currentModel();
    if (!opt)
      return {
        ok: true,
        response: { effort: null, levels: [], ...(model ? { model } : {}) },
      };
    return {
      ok: true,
      response: {
        effort: opt.currentValue,
        levels: opt.choices.map((c) => c.value),
        ...(model ? { model } : {}),
      },
    };
  }

  private async setEffort(level: unknown): Promise<ControlVerdict> {
    const want = typeof level === 'string' ? level.trim() : '';
    if (!want) return { ok: false, reason: 'invalid', message: 'no level named' };
    return this.setSetting(THOUGHT_LEVEL, want, { effort: want });
  }

  private async setMode(mode: AutonomyMode): Promise<ControlVerdict> {
    const want = this.modeMap?.[mode];
    if (!want)
      return {
        ok: false,
        reason: 'refused',
        message: `${this.cfg.displayName} has no mode for "${mode}"`,
      };
    // STILL OPENING: this is the mode it opens in (issue 2155). `reapply` sends
    // it, checks it, and does not open the session without it, all before a
    // prompt that waits can go. No time limit here: opening has its own, and
    // giving up on the answer would not take the choice back.
    if (this.phase === 'starting' || this.phase === 'opening') {
      this.openMode = mode;
      this.hostMode = mode;
      if (!(await this.whenReady(null))) return this.notOpen();
      const now = this.currentOf('mode');
      if (now === undefined || now === want) return { ok: true, response: { mode } };
      return {
        ok: false,
        reason: 'refused',
        message: `${this.cfg.displayName} did not take "${want}"; it is on "${now}"`,
      };
    }
    // OPEN: no prompt goes until this is settled (`drain`, `prompt`).
    this.modeSets += 1;
    this.lastSwitch = { mode };
    const verdict = await this.switchMode(mode, want);
    if (!verdict.ok && this.lastSwitch.mode === mode) this.lastSwitch.refused = verdict.message ?? verdict.reason;
    this.modeSets -= 1;
    if (this.modeSets === 0) this.switchesSettled();
    return verdict;
  }

  private async switchMode(mode: AutonomyMode, want: string): Promise<ControlVerdict> {
    // Set before the send: the reply's readback (`modeEvent`) runs as the reply
    // arrives, ahead of this promise settling. Put back if the set fails.
    if (!(await this.whenReady())) return this.notOpen();
    const prior = this.hostMode;
    this.hostMode = mode;
    const verdict = await this.setSetting('mode', want, { mode });
    if (!verdict.ok && this.hostMode === mode) this.hostMode = prior;
    return verdict;
  }

  /**
   * Every mode switch has its answer: the prompts that waited may go. NOT when
   * the switch was refused and the agent is in a looser mode than the one asked
   * for: they would do unasked what the user had just said to ask about.
   */
  private switchesSettled(): void {
    const last = this.lastSwitch;
    if (this.phase === 'ready' && last?.refused !== undefined) {
      const now = this.currentOf('mode');
      if (this.isLooser(now, last.mode)) {
        const unsent = this.dropQueued();
        const why =
          `${this.cfg.displayName} did not switch to the mode you picked (${last.refused}), and the one it is in asks you less.` +
          (unsent.length > 0 ? ' What you had already sent and it had not started was dropped.' : '');
        const events = [...unsent, ...this.content.notice(why, unsent.length > 0 ? 'turn-failed' : 'note')];
        if (now !== undefined) events.push(...this.modeEvent(now));
        // a queued prompt had moved the card to `working`
        if (unsent.length > 0 && this.turn === undefined) events.push({ type: 'turn-end', failed: true, label: 'acp:mode-refused' });
        this.loopback(events);
      }
    }
    this.drain();
  }

  /** Does the agent's mode let more through than `wanted`? One we cannot place does. */
  private isLooser(agentMode: string | undefined, wanted: AutonomyMode): boolean {
    const map = this.modeMap ?? {};
    if (wanted === 'full-auto' || agentMode === map[wanted]) return false;
    const hosts = (Object.keys(map) as AutonomyMode[]).filter((k) => map[k] === agentMode);
    return hosts.length === 0 || Math.max(...hosts.map((k) => LOOSENESS[k])) > LOOSENESS[wanted];
  }

  /** The shared body of every `set`: wait for the session, send, VERIFY. */
  private async setSetting(category: string, value: string, ok: Record<string, unknown>): Promise<ControlVerdict> {
    if (!(await this.whenReady())) return this.notOpen();
    const sent = this.setRequest(category, value, 'set');
    if (!sent) {
      return {
        ok: false,
        reason: 'refused',
        message: `${this.cfg.displayName} cannot change its ${category === THOUGHT_LEVEL ? 'effort' : category}`,
      };
    }
    const reply = await sent;
    if (!reply.ok) return { ok: false, reason: 'refused', message: reply.message };
    // A config option's reply IS the new state (measured: no notification
    // follows). Verified by effect: a value that did not take is refused.
    const now =
      this.option(category)?.currentValue ??
      (category === 'mode'
        ? this.modes?.currentModeId
        : category === 'model'
          ? this.models?.currentModelId
          : undefined);
    if (now !== undefined && now !== value) {
      return {
        ok: false,
        reason: 'refused',
        message: `${this.cfg.displayName} did not take "${value}"; it is still on "${now}"`,
      };
    }
    this.rememberSetting(category, value);
    return { ok: true, response: ok };
  }

  private contextUsage(): ControlVerdict {
    const u = this.usage;
    if (!u || u.size <= 0) {
      return {
        ok: false,
        reason: 'refused',
        message: `${this.cfg.displayName} has not said how full its context is`,
      };
    }
    return {
      ok: true,
      response: {
        percentage: Math.min(100, Math.max(0, Math.round((u.used / u.size) * 100))),
        totalTokens: u.used,
        maxTokens: u.size,
        autoCompactAt: null,
      },
    };
  }

  // ── the frame handler ───────────────────────────────────────────────────

  private onFrame(frame: Record<string, unknown>): EngineEvent[] {
    if (this.phase === 'gone') return [];
    const c = this.shown(classify(frame));
    switch (c.kind) {
      case 'malformed':
        this.report('malformed frame');
        return [];
      case 'notification':
        if (c.method === 'session/update') return this.onUpdate(c.params);
        // `_auth/status_update` (measured, Codex) and every other extension
        // notification: understood to be optional, skipped.
        this.report(`notification:${c.method}`);
        return [];
      case 'request':
        if (c.method === 'session/request_permission') return this.onPermission(c.id, c.params);
        // `fs/*` and `terminal/*` were never offered (design §4 decision 1);
        // anything else is unknown. Answered, so the agent is not left waiting.
        this.report(`request:${c.method}`);
        this.control?.send(errorResponse(c.id, METHOD_NOT_FOUND, `${c.method} is not supported by this client`));
        return [];
      case 'response':
      case 'error': {
        const o = this.outstanding.get(c.id);
        if (!o) {
          this.report('response to nothing we asked');
          return [];
        }
        this.outstanding.delete(c.id);
        if (c.kind === 'response') {
          o.settle?.({ ok: true, result: c.result });
          return this.onResult(c.id, o, c.result);
        }
        o.settle?.({ ok: false, message: c.message });
        return this.onError(c.id, o, c.code, c.message);
      }
    }
  }

  /**
   * What came in, with our server under the name the user knows it by. The calls
   * are kept as they came, for the question that may be asked about one, and so
   * is the question itself: it decides for itself what of it is ours.
   */
  private shown(c: Inbound): Inbound {
    if (c.kind === 'notification' && c.method === 'session/update') this.rememberCall(asObject(c.params.update));
    return c.kind === 'request' && c.method === 'session/request_permission' ? c : shownValue(c);
  }

  /** Keep what is known of a running tool call (see `calls`). */
  private rememberCall(u: Record<string, unknown> | undefined): void {
    if (u?.sessionUpdate !== 'tool_call' && u?.sessionUpdate !== 'tool_call_update') return;
    const id = u.toolCallId;
    if (typeof id !== 'string' || !id) return;
    const known = mergeCall(this.calls.get(id), u);
    this.calls.delete(id);
    if (u.status === 'completed' || u.status === 'failed') return;
    this.calls.set(id, known);
    for (const oldest of this.calls.keys()) {
      if (this.calls.size <= MAX_CALLS) break;
      this.calls.delete(oldest);
    }
  }

  private onUpdate(params: Record<string, unknown>): EngineEvent[] {
    if (this.acpSessionId && typeof params.sessionId === 'string' && params.sessionId !== this.acpSessionId) {
      this.report('update for another session');
      return [];
    }
    const u = asObject(params.update);
    if (!u) {
      this.report('session/update with no update');
      return [];
    }
    const variant = typeof u.sessionUpdate === 'string' ? u.sessionUpdate : '(none)';
    if (variant === 'session_info_update' && typeof u.title === 'string' && u.title.trim()) this.title = u.title;
    // The parts the SESSION reads, before the content translation.
    const extra: EngineEvent[] = [];
    if (variant === 'usage_update' && typeof u.used === 'number' && typeof u.size === 'number') {
      this.usage = { used: u.used, size: u.size };
    } else if (variant === 'current_mode_update' && typeof u.currentModeId === 'string') {
      if (this.modes) this.modes = { ...this.modes, currentModeId: u.currentModeId };
      extra.push(...this.modeEvent(u.currentModeId));
    } else if (variant === 'config_option_update') {
      const opts = readConfigOptions(u.configOptions);
      if (opts) {
        this.config = opts;
        extra.push(...this.settingEvents());
      }
    }
    // the agent went on after the no: whatever ends the turn now, it is not that
    if (GOES_ON.has(variant)) this.refused = undefined;
    const events = this.content.update(u);
    if (events === null) {
      this.report(`session/update:${variant}`);
      return extra;
    }
    // Activity only for a LIVE turn: a `session/load` replay is history.
    const live =
      this.turn !== undefined && events.length > 0
        ? [{ type: 'activity', label: `acp:${variant}` } as EngineEvent]
        : [];
    return [...live, ...extra, ...events];
  }

  private onPermission(rawId: RpcId, params: Record<string, unknown>): EngineEvent[] {
    const requestId = String(rawId);
    let call = asObject(params.toolCall) ?? {};
    let earlier = typeof call.toolCallId === 'string' ? this.calls.get(call.toolCallId) : undefined;
    // A question about one of OUR tools gets our name back. Every other one stays
    // as it came: what the user says yes to must be what will really run, also
    // when a command has that name in it. One about a server that only goes by our
    // name says that it is another one.
    const server = serverOf(mergeCall(earlier, call));
    const ours = server !== undefined && server === this.start.ourServer;
    if (ours) {
      call = shownValue(call);
      earlier = shownValue(earlier);
    }
    const question = readQuestion(call, earlier, ours);
    this.permissions.set(requestId, {
      rawId,
      options: readPermissionOptions(params.options),
      what: shownText(subjectOf(question)),
    });
    return [...this.content.flush(), { type: 'permission-request', requestId, ...question }];
  }

  private onResult(id: RpcId, o: Outstanding, result: Record<string, unknown>): EngineEvent[] {
    switch (o.purpose) {
      case 'init': {
        if (this.cfg.firstRun) {
          // started, so downloaded: opening has its own time from here
          this.clearTimers();
          this.deadline(SETUP_DEADLINE_MS);
        }
        this.agent = readInitialize(result);
        if (this.agent.protocolVersion !== undefined && this.agent.protocolVersion !== 1) {
          this.note('acp agent answered a protocol version this client does not speak; carrying on', {
            version: String(this.agent.protocolVersion),
          });
        }
        return [{ type: 'engine-info', reopens: this.agent.loadSession }, ...this.open()];
      }
      case 'auth':
        this.ask('new', 'session/new', this.openParams());
        return [];
      case 'new':
      case 'load': {
        const sid = o.purpose === 'new' ? result.sessionId : this.start.resumeSessionId;
        if (typeof sid !== 'string' || !sid) return this.fail('the agent opened a session with no id');
        this.acpSessionId = sid;
        this.config = readConfigOptions(result.configOptions) ?? this.config;
        this.modes = readModes(result.modes) ?? this.modes;
        this.models = readModelState(result.models) ?? this.models;
        const events: EngineEvent[] = [
          ...this.content.flush(),
          { type: 'conversation', id: sid },
          ...this.briefed(o.purpose === 'load'),
          ...this.settingEvents(),
        ];
        this.reapply(o.purpose === 'load');
        return events;
      }
      case 'prompt':
        return this.endTurn(id, result);
      case 'set-config': {
        const opts = readConfigOptions(result.configOptions);
        if (opts) this.config = opts;
        return this.settingEvents();
      }
      case 'set-mode':
        if (o.value && this.modes) this.modes = { ...this.modes, currentModeId: o.value };
        return o.value ? this.modeEvent(o.value) : [];
      case 'set-model':
        if (o.value && this.models) this.models = { ...this.models, currentModelId: o.value };
        return o.value ? [{ type: 'model', id: o.value }] : [];
      case 'set-title':
        return [];
    }
  }

  private onError(id: RpcId, o: Outstanding, code: number, message: string): EngineEvent[] {
    switch (o.purpose) {
      case 'init':
        return this.fail(`could not start: ${message}`);
      case 'new':
        if (code === AUTH_REQUIRED && this.cfg.authMethodId && !this.authTried) {
          this.authTried = true;
          this.deadline(AUTH_DEADLINE_MS);
          this.ask('auth', 'authenticate', { methodId: this.cfg.authMethodId });
          return [];
        }
        return this.fail(
          code === AUTH_REQUIRED ? `is not signed in: ${message}` : `could not open a session: ${message}`
        );
      case 'auth':
        return this.fail(`could not sign in: ${message}`);
      case 'load':
        // The conversation is not there (a session that never got a prompt is
        // not persisted, measured) or would not load. A fresh one beats none.
        this.note('acp session/load failed; starting a new conversation', {
          error: message,
        });
        this.ask('new', 'session/new', this.openParams());
        // Said on screen: the card is about to move to a NEW conversation, and a
        // history that silently vanished reads as data loss (review of #1289).
        return this.content.notice(
          `${this.cfg.displayName} could not reopen the previous conversation (${message}); this is a new one.`
        );
      case 'prompt': {
        const events = [...this.content.notice(`${this.cfg.displayName} reported an error: ${message}`, 'turn-failed')];
        events.push(...this.endTurn(id, null));
        return events;
      }
      default:
        // a `set-*`: a control's own promise carries the refusal
        if (o.reapply)
          this.note('acp could not re-apply a setting after opening', {
            error: message,
          });
        return [];
    }
  }

  // ── lifecycle steps ─────────────────────────────────────────────────────

  /** What `session/new` and `session/load` have in common. */
  private openParams(): Record<string, unknown> {
    const brief = this.start.brief;
    return {
      cwd: this.start.cwd,
      mcpServers: this.start.mcpServers,
      ...(brief && this.agent?.systemPrompt ? { systemPrompt: systemPromptParam(brief) } : {}),
    };
  }

  /**
   * The conversation is open: has it got the standing instructions it was started
   * with? A new one has, when the agent took them. One that was opened again has
   * the ones it was given then, which are not always these (`acp-brief.ts`).
   */
  private briefed(loaded: boolean): EngineEvent[] {
    const text = this.start.brief;
    const id = this.acpSessionId;
    if (!text || !id) return [];
    const digest = briefDigest(text);
    const kept = id === this.start.resumeSessionId ? this.start.resumeSettings : undefined;
    const had = loaded ? (this.memory.get(id)?.brief ?? kept?.brief) : undefined;
    if (had === digest) return [];
    if (!loaded && this.agent?.systemPrompt) return this.keep({ brief: digest });
    this.owedBrief = { text, digest };
    return [];
  }

  private open(): EngineEvent[] {
    this.phase = 'opening';
    if (this.start.resumeSessionId && this.agent?.loadSession) {
      this.ask('load', 'session/load', { sessionId: this.start.resumeSessionId, ...this.openParams() });
      return [];
    }
    this.ask('new', 'session/new', this.openParams());
    return this.start.resumeSessionId
      ? this.content.notice(`${this.cfg.displayName} cannot reopen a previous conversation; this is a new one.`)
      : [];
  }

  /**
   * Put model, effort and mode back (measured: `session/load` resets all three
   * to the agent's defaults), then go READY once every reply is in.
   *
   * Mode comes from the card's autonomy, or from the one picked while the
   * session was opening, through the provider's map. Model and
   * effort come from what this provider remembers of the conversation — its
   * in-memory map first, then what the HOST kept for it across a restart
   * (`AcpStart.resumeSettings`, #1317). Neither: the agent's defaults stand.
   *
   * THE MODE IS THE ONE SETTING THAT DECIDES WHO APPROVES (issue 2155), so it
   * is treated differently from the other two:
   *   - it is sent even when the agent already names it. Codex's adapter
   *     (2.18.0, measured) passes a mode's reviewer with each turn only once
   *     the mode was SET; one it merely restored is not passed at all.
   *   - if the agent does not take it, the session does not open. The agent
   *     would otherwise run in a mode of its own, and Codex's own lets a hidden
   *     model approve things. Only full-auto may carry on: every other mode
   *     asks more than it does, not less.
   */
  private reapply(loaded: boolean): void {
    this.phase = 'configuring';
    const pending: Array<Promise<unknown>> = [];
    const id = loaded ? this.acpSessionId : undefined;
    const kept = id && id === this.start.resumeSessionId ? this.start.resumeSettings : undefined;
    const inMemory = id ? this.memory.get(id) : undefined;
    const remembered = inMemory ?? kept;
    // What was KEPT goes into this process's memory field by field, and only
    // once the agent has it (applied, or already current) — so a later set
    // adds to it rather than replacing it (the event carries the whole entry),
    // and a kept id the agent now refuses (a retired model) is not sent back
    // to be kept again (review of #1317).
    const seed = (category: string, value: string): void => {
      if (!id || inMemory || category === 'mode') return;
      const entry = this.memory.get(id) ?? {};
      if (category === 'model') entry.model = value;
      else if (category === THOUGHT_LEVEL) entry.effort = value;
      this.memory.set(id, entry);
    };
    // which instructions it had: the next thing kept for it must not lose that
    if (id && !inMemory && kept?.brief) this.memory.set(id, { brief: kept.brief });
    // one that was opened again keeps the name the agent said it has
    const title = this.start.name && (this.title ?? this.start.name);
    if (title) pending.push(this.askFor('set-title', 'session/set_title', { sessionId: this.acpSessionId, title }, 'title', title, 'reapply'));
    let modeRefused: string | undefined;
    const wantMode = this.startMode();
    const wants: Array<[string, string | undefined]> = [
      ['model', remembered?.model],
      [THOUGHT_LEVEL, remembered?.effort],
      ['mode', wantMode],
    ];
    for (const [category, value] of wants) {
      if (!value) continue;
      if (category !== 'mode' && this.currentOf(category) === value) {
        seed(category, value);
        continue;
      }
      const sent = this.setRequest(category, value, 'reapply');
      if (category === 'mode' && this.openMode !== 'full-auto') {
        pending.push(
          (sent ?? Promise.resolve({ ok: false as const, message: 'it offers no modes' })).then((r) => {
            const now = this.currentOf('mode');
            if (r.ok && now === value) return;
            modeRefused = r.ok ? `it is still on "${now ?? 'unknown'}"` : r.message;
          })
        );
      } else if (sent)
        pending.push(
          sent.then((r) => {
            // verified by effect, as a control's set is: a reply that did not
            // change the value is not "the agent has it"
            if (r.ok && this.currentOf(category) === value) seed(category, value);
          })
        );
    }
    void Promise.all(pending).then(() => {
      if (this.phase !== 'configuring') return;
      if (modeRefused === undefined) {
        this.ready();
        // full-auto was not taken: say which mode it really is
        const now = this.currentOf('mode');
        if (wantMode && now && now !== wantMode) this.loopback(this.modeEvent(now));
        return;
      }
      this.note('acp agent did not take the mode the card asked for; the session is not opened', { error: modeRefused });
      this.loopback(
        this.fail(
          `did not switch to the mode this session asked for (${modeRefused}). The session was not started, because it might have acted without asking you`
        )
      );
    });
  }

  private ready(): void {
    if (this.phase !== 'configuring') return;
    this.phase = 'ready';
    this.clearTimers();
    for (const w of this.readyWaiters) w(true);
    this.readyWaiters.clear();
    // the windows before the first turn, so a fresh card shows where it stands
    this.readLimits();
    this.drain();
  }

  /**
   * Ask the provider's plan-limits reader (`AcpSessionConfig.limits`) and put
   * what it answers through the pump as a TOKEN-FREE `usage` event — the
   * ledger adds nothing and replaces the windows (#1290). Fail-open: a reader
   * that rejects, throws or answers nothing sends nothing; a session that has
   * gone meanwhile sends nothing either.
   */
  private readLimits(): void {
    const reader = this.cfg.limits;
    if (!reader) return;
    let pending: Promise<PlanLimitWindow[] | undefined>;
    try {
      pending = reader();
    } catch {
      return;
    }
    void Promise.resolve(pending)
      .then((limits) => {
        if (!limits || limits.length === 0 || this.phase === 'gone') return;
        this.loopback([{ type: 'usage', limits }]);
      })
      .catch(() => {});
  }

  private drain(): void {
    if (this.phase !== 'ready' || this.turn !== undefined || this.modeSets > 0) return;
    const stale = this.dropStale();
    // a queued prompt had moved the card to `working`, and no turn comes of these
    if (stale.length > 0 && this.queue.length === 0) stale.push({ type: 'turn-end', failed: false, label: 'acp:not-sent' });
    if (stale.length > 0) this.loopback(stale);
    const next = this.queue.shift();
    if (next) this.sendPrompt(next.text, next.attachments);
  }

  private endTurn(id: RpcId, result: Record<string, unknown> | null): EngineEvent[] {
    if (this.turn === id) this.turn = undefined;
    const events: EngineEvent[] = [...this.content.flush(), ...this.settlePermissions(false)];
    const stop = typeof result?.stopReason === 'string' ? result.stopReason : 'error';
    // `cancelled` (a Stop, or a reject — measured: a reject ends the whole
    // turn) is a finished turn, not a failed one.
    const refused = stop === 'cancelled' && this.refused ? bothNos(this.refused.nos) : undefined;
    this.refused = undefined;
    events.push(...this.dropStale());
    events.push({
      type: 'turn-end',
      failed: result === null,
      label: `acp:${stop}`,
      ...(refused ? { refused: { ...refused, ...(this.queue.length > 0 ? { next: true as const } : {}) } } : {}),
    });
    const usage = asObject(result?.usage);
    if (usage) {
      const n = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
      const ev: EngineEvent = { type: 'usage' };
      const input = n(usage.inputTokens);
      const output = n(usage.outputTokens);
      const cached = n(usage.cachedReadTokens);
      const written = n(usage.cachedWriteTokens);
      const thought = n(usage.thoughtTokens);
      if (input !== undefined) ev.inputTokens = input;
      if (output !== undefined) ev.outputTokens = output;
      if (cached !== undefined) ev.cacheReadTokens = cached;
      if (written !== undefined) ev.cacheWriteTokens = written;
      // inside output, never added to it (the ledger caps it at output)
      if (thought !== undefined) ev.thinkingTokens = thought;
      const model = this.currentModel();
      if (model) ev.model = model;
      events.push(ev);
    }
    // Plan limits, when the provider reads them: after every turn (cached by
    // the reader, so a burst costs one read). A cancelled turn too — its
    // tokens are unknown, but the account's windows still moved.
    this.readLimits();
    // the next queued prompt goes after this turn's events are out
    queueMicrotask(() => this.drain());
    return events;
  }

  /**
   * The session cannot be opened: say so on screen, settle anything waiting,
   * and refuse prompts from here on. A queued prompt already moved the card to
   * `working`, so a turn end is owed for it.
   */
  private fail(why: string): EngineEvent[] {
    this.phase = 'failed';
    this.clearTimers();
    this.setupError = why;
    for (const w of this.readyWaiters) w(false);
    this.readyWaiters.clear();
    const unsent = this.dropQueued();
    const owed = unsent.length > 0 || this.turn !== undefined;
    this.turn = undefined;
    const said = `${this.cfg.displayName} ${why}`;
    const events: EngineEvent[] = [...unsent, ...this.content.notice(said), { type: 'open-failed', why: said }];
    if (owed)
      events.push({
        type: 'turn-end',
        failed: true,
        label: 'acp:session-failed',
      });
    return events;
  }

  /** Withdraw every held permission request; on a cancel, answer each `cancelled`. */
  private settlePermissions(answerCancelled: boolean): EngineEvent[] {
    const out: EngineEvent[] = [];
    for (const [requestId, held] of this.permissions) {
      if (answerCancelled) this.control?.send(response(held.rawId, CANCELLED_OUTCOME));
      out.push({ type: 'permission-withdrawn', requestId });
    }
    this.permissions.clear();
    return out;
  }

  // ── settings ────────────────────────────────────────────────────────────

  private option(category: string): ConfigOption | undefined {
    return this.config?.find((o) => o.category === category);
  }

  private currentModel(): string | undefined {
    return this.option('model')?.currentValue ?? this.models?.currentModelId;
  }

  private currentOf(category: string): string | undefined {
    if (category === 'model') return this.currentModel();
    if (category === 'mode') return this.option('mode')?.currentValue ?? this.modes?.currentModeId;
    return this.option(category)?.currentValue;
  }

  /**
   * Send the request that sets one setting, preferring a config option
   * (measured: Codex echoes the whole new state) and falling back to the
   * spec's `set_mode` / the unstable `set_model`. `null` when the agent has no
   * way to set it.
   */
  private setRequest(
    category: string,
    value: string,
    as: 'set' | 'reapply'
  ): Promise<{ ok: true; result: Record<string, unknown> } | { ok: false; message: string }> | null {
    const opt = this.option(category);
    const sessionId = this.acpSessionId;
    if (opt) {
      return this.askFor(
        'set-config',
        'session/set_config_option',
        { sessionId, configId: opt.id, value },
        category,
        value,
        as
      );
    }
    if (category === 'mode' && this.modes) {
      return this.askFor('set-mode', 'session/set_mode', { sessionId, modeId: value }, category, value, as);
    }
    if (category === 'model' && this.models) {
      return this.askFor('set-model', 'session/set_model', { sessionId, modelId: value }, category, value, as);
    }
    return null;
  }

  private rememberSetting(category: string, value: string): void {
    if (category === 'model') this.loopback(this.keep({ model: value }));
    else if (category === THOUGHT_LEVEL) this.loopback(this.keep({ effort: value }));
  }

  /** Keep this with the conversation, here and on the card. The event that asks for the latter. */
  private keep(change: Remembered): EngineEvent[] {
    if (!this.acpSessionId) return [];
    const entry = { ...this.memory.get(this.acpSessionId), ...change };
    // re-inserted so the Map's order is least-recently-set first, then capped
    this.memory.delete(this.acpSessionId);
    this.memory.set(this.acpSessionId, entry);
    for (const oldest of this.memory.keys()) {
      if (this.memory.size <= MAX_REMEMBERED) break;
      this.memory.delete(oldest);
    }
    // ...and the host is asked to keep it with the conversation, which is what
    // survives a restart (#1317). The whole entry, so the host's copy is never
    // half of what this one holds.
    return [
      {
        type: 'settings',
        conversation: this.acpSessionId,
        ...(entry.model ? { model: entry.model } : {}),
        ...(entry.effort ? { effort: entry.effort } : {}),
        ...(entry.brief ? { brief: entry.brief } : {}),
      },
    ];
  }

  /** `model` and `mode` events for the current settings. */
  private settingEvents(): EngineEvent[] {
    const out: EngineEvent[] = [];
    const model = this.currentModel();
    if (model) out.push({ type: 'model', id: model });
    const mode = this.currentOf('mode');
    if (mode) out.push(...this.modeEvent(mode));
    return out;
  }

  /** The agent mode the session is to open in, when the provider maps it. */
  private startMode(): string | undefined {
    return this.openMode ? this.modeMap?.[this.openMode] : undefined;
  }

  /** An agent mode id in the host's words, or nothing (a stale chip beats a wrong one). */
  private modeEvent(agentMode: string): EngineEvent[] {
    const map = this.modeMap;
    if (!map) return [];
    // The mode an agent opens in is not the card's: the card's own is on its
    // way (`reapply`). Reporting it would turn a plan card into an ask one,
    // and leave it so when the switch is refused (issue 2155).
    const start = this.startMode();
    if (start && agentMode !== start && (this.phase === 'opening' || this.phase === 'configuring')) return [];
    // the card's own choice first, when it means this agent mode
    const asked = this.hostMode;
    const host =
      asked && map[asked] === agentMode
        ? asked
        : (Object.keys(map) as AutonomyMode[]).find((k) => map[k] === agentMode);
    return host ? [{ type: 'mode', mode: host }] : [];
  }

  // ── plumbing ────────────────────────────────────────────────────────────

  /** Send one request. `undefined` when it could not be written (the transport
   *  has gone): nothing is left outstanding for a reply that cannot come. */
  private ask(purpose: Purpose, method: string, params: Record<string, unknown>): RpcId | undefined {
    const id = this.nextId++;
    this.outstanding.set(id, { purpose });
    if (this.control?.send(request(id, method, params))) return id;
    this.outstanding.delete(id);
    return undefined;
  }

  private askFor(
    purpose: Purpose,
    method: string,
    params: Record<string, unknown>,
    category: string,
    value: string,
    as: 'set' | 'reapply'
  ): Promise<{ ok: true; result: Record<string, unknown> } | { ok: false; message: string }> {
    return new Promise((resolve) => {
      const id = this.nextId++;
      const timer = setTimeout(() => {
        if (this.outstanding.delete(id))
          resolve({
            ok: false,
            message: `${this.cfg.displayName} did not answer`,
          });
      }, REPLY_WAIT_MS);
      timer.unref?.();
      this.outstanding.set(id, {
        purpose,
        category,
        value,
        reapply: as === 'reapply',
        settle: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
      });
      if (!this.control?.send(request(id, method, params))) {
        clearTimeout(timer);
        this.outstanding.delete(id);
        resolve({ ok: false, message: 'the session has stopped' });
      }
    });
  }

  /** `limitMs` null: as long as opening takes, which has deadlines of its own. */
  private whenReady(limitMs: number | null = READY_WAIT_MS): Promise<boolean> {
    if (this.phase === 'ready') return Promise.resolve(true);
    if (this.phase === 'failed' || this.phase === 'gone') return Promise.resolve(false);
    return new Promise((resolve) => {
      const timer =
        limitMs === null
          ? undefined
          : setTimeout(() => {
              this.readyWaiters.delete(done);
              resolve(false);
            }, limitMs);
      timer?.unref?.();
      const done = (ok: boolean): void => {
        if (timer) clearTimeout(timer);
        resolve(ok);
      };
      this.readyWaiters.add(done);
    });
  }

  private notOpen(): ControlVerdict {
    if (this.phase === 'gone')
      return {
        ok: false,
        reason: 'session-gone',
        message: 'the session has stopped',
      };
    return {
      ok: false,
      reason: this.phase === 'failed' ? 'refused' : 'timed-out',
      message: this.setupError ?? `${this.cfg.displayName} has not opened the session yet`,
    };
  }

  private loopback(events: EngineEvent[]): void {
    if (events.length === 0) return;
    const frame: Record<string, unknown> = {};
    this.minted.set(frame, { events });
    this.control?.loopback?.(frame);
  }

  /** Once per kind per session, at info (`onUnknown`). */
  private report(kind: string): void {
    if (this.reported.has(kind)) return;
    this.reported.add(kind);
    this.hooks?.onUnknown?.(kind);
  }

  private note(what: string, fields: Record<string, string>): void {
    this.hooks?.onSkipped?.(what, fields);
  }
}
