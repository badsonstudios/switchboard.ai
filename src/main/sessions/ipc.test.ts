// The zero-capability path, proved through the REAL wiring (P2-E15-01).
//
// `start-plan.test.ts` pins the decisions; this pins that `registerSessionIpc`
// obeys them. Both are needed: a pure function nobody calls correctly is still
// a Claude-shaped session start.
import { describe, it, expect, vi, beforeEach, afterEach, onTestFinished } from 'vitest';
import { formatSiblingPrompt } from '../../shared/sibling-message';
import { ClaudeFedCommands, ClaudeFedModel, ClaudeFedPermissions } from './fixtures/claude-fed-stores';
import fs from 'fs';
import path from 'path';
import { pathKey } from '../../shared/projects';
import { cleanupTempDirs, tempDir } from '../../test-temp-dirs';
import { registerSessionIpc, SessionIpcDeps } from './ipc';
import { MAX_PROMPT_CHARS } from '../../shared/prompt-attachments';
import { MAX_GONE_CHECKS, MAX_HISTORY_ROWS } from '../../shared/session-history';
import { ProviderCapabilities, type OneShotUsage } from '../extensibility/contributions';
import { PersistedSession } from '../workspace/store';
import { SessionIdentity } from './session-manager';
import type { FeedDerivation } from '../transcripts/watcher';
import type { EngineEvent } from './engine-events';
import { StreamSuggestions } from './stream-suggestions';
import { StreamApiKey } from './stream-api-key';
import { StreamFastMode } from './stream-fast-mode';
import { StreamPlanLimit } from './stream-plan-limit';
import { ContinueAtReset } from './continue-at-reset';
import { ClaudeFedFeed } from '../feed/fixtures/claude-fed-feed';
import { readClaudeTranscriptEntry } from '../providers/claude-transcript';
import { Logger } from '../log/logger';
import { MisplacedSkills, SlashCommand, SlashHint } from '../../shared/slash-commands';
import { readAiTitle } from '../providers/claude';
import type { TransportKind } from '../../shared/transport';
import { DEFAULT_TASK_LABEL_SIZE, type TaskLabelSize } from '../../shared/task-label-size';
import type { ExpiredDispatch, PendingDispatch } from './dispatch-ipc';
import { isSessionNotStarted, type SessionExitWire, type TurnStopped } from '../../shared/sessions';
import type { SleepHold } from '../../shared/worker-sleep';
import { BUILT_IN_TEMPLATES, type RoleTemplate } from '../../shared/dispatch';
import { REPEAT_HEAVY, REVISED, titlesOf } from '../transcripts/fixtures/ai-title';
import {
  conversationExists,
  listConversations,
  locateConversation,
  slugForCwd,
} from '../transcripts/paths';

type Handler = (e: unknown, ...args: unknown[]) => unknown;

/**
 * vitest's asymmetric matchers are declared `any`. Same matcher, typed
 * `unknown`, so that `any` does not spread into the object literal around it —
 * identical object, identical matching, only the static type differs.
 */
/** The one dispatch id the harness's stand-in registry knows about (#948). */
const DISPATCH_ID = 'dispatch-1';

const anyString = (): unknown => expect.any(String);
const stringContaining = (str: string): unknown => expect.stringContaining(str);

/** Capture what `registerSessionIpc` registers, so a channel can be called. */
function fakeBroker(): {
  broker: SessionIpcDeps['broker'];
  call: (c: string, ...a: unknown[]) => unknown;
  /** everything PUSHED to the renderer, so a routing decision is assertable */
  pushed: Array<{ channel: string; payload: unknown }>;
} {
  const handlers = new Map<string, Handler>();
  const pushed: Array<{ channel: string; payload: unknown }> = [];
  const put = (channel: string, fn: Handler): void => {
    // `handle` and `on` share one map here; a channel registered on both would
    // otherwise be silently overwritten and the test would assert the wrong one
    if (handlers.has(channel)) throw new Error(`${channel} registered twice`);
    handlers.set(channel, fn);
  };
  const broker = {
    handle: put,
    on: put,
    send: (_win: unknown, channel: string, payload: unknown) => pushed.push({ channel, payload }),
  } as unknown as SessionIpcDeps['broker'];
  return {
    broker,
    pushed,
    call: (channel, ...args) => {
      const fn = handlers.get(channel);
      if (!fn) throw new Error(`nothing registered on ${channel}`);
      return fn({}, ...args);
    },
  };
}

/** Everything else the module subscribes to at registration time. Explicit
 *  where a return value matters; a no-op elsewhere. */
function harness(
  capabilities: ProviderCapabilities | undefined,
  folder: string,
  opts: {
    prior?: PersistedSession;
    /** what `@` offers beside the running ones (issue 2377); absent = the dep is not wired */
    summaries?: SessionIpcDeps['summaries'];
    /** other cards already in the workspace, beside the one under test (#484) */
    otherCards?: PersistedSession[];
    registered?: string[];
    autoTrust?: boolean;
    /** auto task labels (P2-E7-06) — defaults ON, which is the shipped default */
    autoLabels?: boolean;
    /**
     * AI-written task labels — defaults **ON** as of #883, matching the shipped
     * default after the owner reversed #758's opt-in. A test that cares about
     * the off state now says so explicitly, which is clearer than it used to be:
     * the interesting assertion is no longer "the default costs nothing" but
     * "turning it off costs nothing".
     */
    aiLabels?: boolean;
    /** make `submitPrompt` refuse, the way a PTY session or a dead handle does */
    submitAccepts?: boolean;
    /** what the injected one-shot answers; absent = a plain successful label */
    oneShotResult?: { ok: true; text: string; usage?: OneShotUsage } | { ok: false; failure: string };
    /**
     * Wire `onSideCallUsage` (#1880). Absent = not wired; `'throw'` plays a
     * counter that breaks. Either way every count is in `sideCallUsage`.
     */
    sideCallUsage?: 'record' | 'throw';
    /**
     * Which providers offer a labeler (#1288). Absent = every one does, which
     * is how this harness behaved before labels were per provider. A function
     * that throws plays a broken capability lookup.
     */
    labelerFor?: (providerId: string) => boolean;
    /** the catalog name lookup (#1419); absent = the dep is not wired */
    aiNameFor?: (providerId: string) => string | undefined;
    /** the provider the LIVE record reports (#1419); absent = `generic` */
    liveProviderId?: string;
    /** the labeler THROWS instead of resolving — contributor code breaking its promise */
    oneShotThrows?: boolean;
    /** transcript size the watcher reports, for the staleness gates (#758) */
    transcriptLines?: number;
    /** what else the watcher's snapshot of a session carries, by live id (#1897) */
    snapshotExtra?: Record<string, Record<string, unknown>>;
    /** the watcher refuses a root it cannot poll safely */
    watchAccepts?: boolean;
    /** live session ids the manager should claim to know (P2-E18-08b) */
    liveIds?: string[];
    /** what the manager reports every live session's status as (#1090) */
    status?: string;
    /** what the `.claude/` scan + curated builtins return (P2-E18-09) */
    known?: SlashCommand[];
    /** skills the provider will not load (#1328); absent = the dep is not wired */
    slashHints?: MisplacedSkills[];
    /** the hint dep itself, to see what it was asked (issue 1662); wins over `slashHints` */
    slashHintsDep?: (folder: string, providerId: string, o: { liveList: boolean }) => Promise<SlashHint[]>;
    /** the CLI's own list, off the stream (P2-E18-09) — the real class, so the
     *  test exercises the real wiring rather than a stand-in for it */
    streamCommands?: ClaudeFedCommands;
    /** the stream transport's approval router (P2-E18-07) — the real class too.
     *  Absent from this harness until #202, which meant `tearDownLive`'s call to
     *  it was a no-op in every test in this file. */
    streamPermissions?: ClaudeFedPermissions;
    /** the started-sessions policy (issue 1824); absent = the dep is not wired */
    startedSessions?: unknown;
    /** which cards are a project's PM (issue 2254); absent = the dep is not wired */
    isProjectPm?: (cardId: string) => boolean;
    /** what a session answers when asked for its commands (issue 2145) */
    commands?: unknown;
    /** the Feed built from typed messages (P2-E18-10) — the real class, again */
    streamFeed?: ClaudeFedFeed;
    /**
     * Which model each live session runs (#721), and since #746 the source the
     * session FOOTER is pushed from. The real class — it was absent from this
     * harness entirely until #746, which meant `sessions:currentModel`, the
     * optimistic `noteSet` and the teardown's `forgetSession` were all
     * no-opping their way through every test in this file.
     */
    streamModel?: ClaudeFedModel;
    /** make the control channel REFUSE a `set_model`, so the no-news-on-refusal
     *  half of #746's push is assertable rather than assumed */
    setModelVerdict?: unknown;
    effortVerdict?: unknown;
    /** what `setEffort` answers (issue 1875); absent = it took */
    setEffortVerdict?: unknown;
    /** the level the card keeps (issue 1875); absent = the dep is not wired */
    savedEffort?: (cardId: string) => string | undefined;
    /** what `contextUsage` answers (#1739); absent = the four numbers alone */
    contextUsageVerdict?: unknown;
    /** the read-scope grant for reported instruction files (#1739) */
    grantInstructionFiles?: (paths: string[]) => void;
    /** the transport the manager reports for a live session (P2-E18-10) */
    transport?: TransportKind;
    // `preferredTransport` went with `SWITCHBOARD_TRANSPORT` (#952).
    /** exit codes per session id — a session listed here is DEAD but still has
     *  a record, which is exactly what a crash leaves behind (#187) */
    exitCodes?: Record<string, number>;
    /** the ids successive `manager.create` calls mint, in order. Defaults to
     *  'live-1' for ever, which is what every pre-#187 test assumes. */
    spawnIds?: string[];
    /** make this session's teardown BLOW UP, to prove the spawn path fails open
     *  rather than turning a teardown bug into an unstartable card (#187) */
    throwOnUnwatch?: string;
    /** make the BUS teardown step blow up, to prove the rest still runs
     *  (P2-E11-03, the #219 argument applied to the new step) */
    throwOnBusUnregister?: string;
    /** the same, from the FIRST step of the teardown — `deps.feed.forget`. The
     *  one that used to skip every release after it, the approval denial
     *  included (#219). */
    throwOnForgetEvent?: string;
    /** and from the step immediately before the approval denial (#219) */
    throwOnUnregister?: string;
    /** hook-transport permission requests the listener is holding, by session
     *  (#271). The fake models the ONE behaviour under test — `pendingRequests`
     *  is what `sessions:pendingPermissions` replays, and `unregisterSession`
     *  is what empties it — so the hook half of that channel is assertable
     *  instead of being a constant `[]`. */
    /** which transcript each live id is bound to, for `transcripts:search`
     *  (P2-E17-01). Absent means the watcher has nothing bound for it. */
    transcriptFiles?: Record<string, string | null>;
    /** make `SessionManager.create` BLOW UP, the way it really does for a
     *  provider adapter it does not have, a transport it cannot resolve, or a
     *  `spawn` that fails. `sessions:create` must answer `null` rather than
     *  rejecting the renderer's promise (#347). */
    throwOnSpawn?: boolean;
    /** what the start left out of its folder's own settings */
    folderSettings?: unknown;
    folderSettingsThrow?: boolean;
    /** what the AIs read in a folder before a start (`SessionManager.lookBefore`) */
    lookBefore?: (folder: string, ai?: string) => Promise<ReadonlyMap<string, unknown>> | undefined;
    /** the composer's `@Name` resolver (P2-E11-08); absent = a wiring without one */
    resolveMentions?: SessionIpcDeps['resolveMentions'];
    /** the composer's Cancel while it waits on a handoff (#1126) */
    cancelHandoff?: SessionIpcDeps['cancelHandoff'];
    contextOffer?: SessionIpcDeps['contextOffer'];
    /** §5.5 Level 3 (P2-E11-12). Defaults OFF, like the shipped flag — a
     *  harness that defaulted it on would let every "fork is refused when the
     *  experiment is off" test pass without exercising the refusal. */
    experimentalFork?: boolean;
    /**
     * A prepared dispatch the spawn path should find (P2-E13-03).
     *
     * A STAND-IN REGISTRY rather than the real `registerDispatchIpc`, and it
     * records what was peeked and what was spent — because the two properties this
     * item turns on are "it is read before the spawn, several times" and "it is
     * spent exactly once". A registry that only answered could not express either.
     */
    dispatch?: PendingDispatch;
    /**
     * #1378: the registry's answer to `expired(DISPATCH_ID)` — the briefing was
     * held and let expire. A function so a test can make it expire mid-run.
     */
    expired?: ExpiredDispatch | (() => ExpiredDispatch | undefined);
    /** #1294: what each AI is called, and the briefing hook #1295 fills */
    providerName?: SessionIpcDeps['providerName'];
    aiSwitchBriefing?: SessionIpcDeps['aiSwitchBriefing'];
    /** #1295: "see what it was told", and a closed card's briefings */
    briefingText?: SessionIpcDeps['briefingText'];
    forgetBriefings?: SessionIpcDeps['forgetBriefings'];
    /** #1637: a card's project key (the folder's git common dir) */
    repoCommonDir?: SessionIpcDeps['repoCommonDir'];
    reopenFolderFor?: SessionIpcDeps['reopenFolderFor'];
    /** issue 1657: the pinned-conversations store; absent = the dep is not wired */
    conversationPins?: SessionIpcDeps['conversationPins'];
    /** issue 1635: the suggested-next-prompt store and its switch */
    streamSuggestions?: StreamSuggestions;
    promptSuggestions?: SessionIpcDeps['promptSuggestions'];
    /** issue 1920: which credential each session says it bills */
    streamApiKey?: StreamApiKey;
    /** issue 1793: whether fast mode serves each session */
    streamFastMode?: StreamFastMode;
    /** issue 1607: the plan limit each session reported, and the user's scheduled continue */
    streamPlanLimit?: StreamPlanLimit;
    continueAtReset?: ContinueAtReset;
    onUserPrompt?: SessionIpcDeps['onUserPrompt'];
    /** issue 1847: "Remote Control for every session", the workspace's switch */
    remoteControlAuto?: SessionIpcDeps['remoteControlAuto'];
    /** issue 2251: the name of a PM session or a worker session on the phone */
    phoneName?: SessionIpcDeps['phoneName'];
    streamRemoteControl?: unknown;
    /** the session's AI has the Remote Control control */
    remoteControls?: boolean;
    /** issue 1651: Settings ▸ AIs ▸ Claude ▸ Extra command-line options */
    claudeExtraArgs?: SessionIpcDeps['claudeExtraArgs'];
    /** the AI a new card starts on; absent = `generic` (issue 1651 needs Claude's) */
    defaultProviderId?: string;
  } = {}
) {
  const created: Array<{
    identity: SessionIdentity;
    settingsFor?: unknown;
    /** the undo half of `settingsFor` (#470) — recorded so the wiring that
     *  carries it from the plan into the manager has something behind it */
    releaseSettingsFor?: unknown;
    resumeSessionId?: string;
    /** what the card kept for that conversation (#1317) */
    resumeSettings?: { model?: string; effort?: string };
    /** §5.5 Level 3 — recorded so the wiring that carries a fork from the plan
     *  into the manager has something behind it, and so a fork that silently
     *  degraded into an ordinary resume is visible rather than inferred. */
    forkSession?: boolean;
    forkSessionId?: string;
    transport?: string;
    /** the mode the session is started at (#1804) */
    autonomy?: string;
    /** the person's own Claude options it was started with (issue 1651) */
    extraArgs?: string[];
    /** what the app tells a worker session with a start command (issue 2145) */
    appendSystemPrompt?: string;
    /** a PM started it, on another AI than Claude (issue 2430) */
    started?: boolean;
  }> = [];
  const upserted: PersistedSession[] = [];
  /** #1664: every immediate save, as the cards stood when it was asked for */
  const savedNow: PersistedSession[][] = [];
  /** what the next immediate save answers; a test may make it fail or throw */
  let saveNowResult: () => boolean = () => true;
  /** what the module asked the app to SAY about a card's history (#539) */
  const historyRepairs: unknown[] = [];
  /** what it said each start left out of its folder's own settings */
  const folderSettings: unknown[] = [];
  /** every transcript-snapshot listener the module registered (P2-E7-06) */
  const snapshots: Array<(snap: Record<string, unknown>) => void> = [];
  /** the persisted store as it stands NOW, as opposed to every write ever made */
  const cards: PersistedSession[] = [
    ...(opts.prior ? [{ ...opts.prior }] : []),
    // OTHER cards in the same workspace (#484). The repair sweep reads every
    // card's conversation ids so it cannot hand one card a conversation another
    // is already in, and a store that only ever holds the card under test
    // cannot express that.
    ...(opts.otherCards ?? []).map((c) => ({ ...c })),
  ];
  let autoLabels = opts.autoLabels ?? true;
  // ON by default as of #883, like the shipped setting — see the option's note.
  let aiLabels = opts.aiLabels ?? true;
  let taskLabelSize: TaskLabelSize = DEFAULT_TASK_LABEL_SIZE;
  // OFF by default — the state nearly every user is in, and the one the
  // refusal path depends on.
  const experimentalFork = opts.experimentalFork ?? false;
  const watched: Array<{
    sessionId: string;
    projectsRoot?: string;
    deriveFeed?: FeedDerivation | boolean;
    readTitle?: (line: Record<string, unknown>) => string | undefined;
    alsoFolders?: readonly string[];
  }> = [];
  /** the watches told to follow a moved agent (#1616) */
  const followed: Array<{ id: string; folder: string }> = [];
  const buildHookSettings = vi.fn(() => ({ hooks: {} }));
  /** the other half of the `HookSettingsHost` slice (#470): what a start that
   *  never produced a session hands back. */
  const releaseHookSettings = vi.fn();
  const warn = vi.fn();
  /** a start that should have worked and did not is an `error`, not a `warn` (#347) */
  const logError = vi.fn();
  const logInfo = vi.fn();
  /** every live rename the IPC layer asked the manager for (#347) */
  const renamed: Array<{ id: string; title: string }> = [];
  const askedFor: string[] = [];
  /** live ids the HOOK listener was told to allow-all (#319) */
  const allowedAll: string[] = [];
  /** the watcher's reset listeners, so a test can fire one (P2-E18-10) */
  const resets: Array<(sessionId: string, cause?: string) => void> = [];
  /** the IPC layer's `manager.onNativeSessionId` subscriber, so a test can
   *  teach a live session its conversation id the way the manager does (#404) */
  const nativeIdListeners: Array<(liveId: string, nativeId: string, cause?: 'clear') => void> = [];
  /** every native id the transcript watcher was told, with its cause */
  const nativeIdsSet: Array<{ sessionId: string; nativeId: string; cause?: string }> = [];
  const watchAccepts = opts.watchAccepts ?? true;
  const { broker, call, pushed } = fakeBroker();

  const record = {
    id: 'live-1',
    identity: { title: 't', folder, providerId: opts.liveProviderId ?? 'generic' },
    status: opts.status ?? 'starting',
    createdAt: '',
    exitCode: null,
    // What the fake manager REPORTS a live session is on. It defaulted to `'pty'`
    // while the ask defaulted to `'stream'` (#381) — a pairing a stream-capable
    // adapter could not produce in production, which was fine for channels that
    // read the record rather than the request, and a trap for anyone reading a
    // transport claim about the real app out of a test that left it alone.
    //
    // There is one transport since #952, so the default is now simply true. The
    // routing that used to be driven by flipping this — `isStream(liveId)` in
    // `sessions/ipc.ts` — is still live, because it is ALSO false for a liveId the
    // manager does not know: a suspended card, or an id from a session that has
    // gone. That is the case those tests now drive, and it is the one that can
    // still happen.
    transport: opts.transport ?? 'stream',
  };

  // The session ids the manager knows about. Seeded from `liveIds`, then MOVED
  // by the real handlers: `create` adds the id it mints and `remove` drops it,
  // so a test can play a whole spawn -> crash -> respawn sequence rather than
  // describing its end state (#187).
  const knownIds = new Set(opts.liveIds ?? []);
  /** the IPC layer's `manager.onSessionExit` subscriber, so a test can kill a
   *  session the way the transport does — the self-exit path (#271) */
  const exitListeners: Array<(e: SessionExitWire) => void> = [];
  /** ids whose process has already died — a corpse's transport does not fire
   *  `onExit` a second time when the manager later removes it */
  const alreadyExited = new Set<string>();
  const fireExit = (sessionId: string, code = 0, extra: Partial<SessionExitWire> = {}): void => {
    alreadyExited.add(sessionId);
    for (const l of exitListeners) l({ sessionId, code, crashed: code !== 0, ...extra });
  };
  /** the hook listener's held requests, keyed the way the real one holds them */
  /**
   * The answer-surface probe the IPC layer hands the HOOK listener (#699).
   *
   * Captured rather than no-op'd for the same reason `setAllowAll` is recorded:
   * the claim under test is that both channels are handed the SAME question over
   * the same map, and a fake that swallowed it could only prove the stream half
   * — the half that was already there since #333.
   */
  let hookAnswerSurface: ((sessionId: string) => boolean) | undefined;
  /** every verdict the HOOK router was handed, whatever surface sent it (E14-04) */
  const hookDecisions: Array<{ requestId: string; decision: string; reason?: string }> = [];
  const spawnIds = [...(opts.spawnIds ?? [])];
  const exitCodeOf = (id: string): number | null => opts.exitCodes?.[id] ?? null;
  const asRecord = (id: string): Record<string, unknown> => ({
    ...record,
    id,
    exitCode: exitCodeOf(id),
  });
  /** every live session the IPC layer tore down, in order */
  const removed: string[] = [];
  const unwatched: string[] = [];
  /** every live session whose transcript watch was told its process died (#200) */
  const exitedNoted: string[] = [];
  const unregistered: string[] = [];
  const forgottenEvents: string[] = [];
  /** every card id the workspace store was told to drop (`sessions:closeCard`) */
  const removedCards: string[] = [];
  /**
   * ONE ordered log across the calls whose RELATIVE order is the behaviour —
   * `watch` and `unwatch` above all. Separate arrays can each be right while
   * the sequence they describe is wrong: the reap moving below
   * `transcripts.watch` would leave two watchers briefly co-existing and every
   * per-call assertion would still pass (#187 review).
   */
  const trace: string[] = [];
  /**
   * Status-change listeners (#758). The stub used to DISCARD these, which was
   * harmless while nothing in this module acted on a transition — the AI-label
   * cadence does, so the one signal that can make the app spend the owner's
   * subscription would otherwise be the one signal no test could send.
   */
  const statusListeners: Array<(c: { sessionId: string; to: string }) => void> = [];
  /** the IPC layer's `manager.onTurnStopped` subscribers (issue 1706) */
  const stopListeners: Array<(s: TurnStopped) => void> = [];
  /** every contained one-shot the label path asked for, in order (#758) */
  const oneShotCalls: Array<{ prompt: string; cwd: string; usage?: boolean }> = [];
  /** what the label path handed over to be counted (#1880), with its AI */
  const sideCallUsage: Array<{ usage: OneShotUsage; providerId: string }> = [];
  /** which provider each label run asked for a labeler (#1288) */
  const labelersAskedFor: string[] = [];
  /** the IPC layer's `manager.onEngineEvent` subscribers (#1288's event usage) */
  const engineListeners: Array<(sessionId: string, ev: EngineEvent) => void> = [];
  /** every prompt handed to the manager, in order (#883) */
  const submitted: Array<{ id: string; text: string }> = [];
  /** the prompt holds the module put on sessions (issue 1875) */
  const holds: Array<{ id: string; until: Promise<unknown>; capMs: number }> = [];
  /** every `dispatches.peek` / `dispatches.consume` the spawn path made (#948) */
  const peeked: unknown[] = [];
  const spent: unknown[] = [];
  /** the Session Bus wiring (P2-E11-03), in call order */
  const busAttached: string[] = [];
  const busReleased: string[] = [];
  const busUnregistered: string[] = [];
  /** sessions the control channel was told to give up on (#721) */
  const controlForgot = vi.fn();
  /** every control verb the handlers delegated, in order (#721) */
  const controlCalls: unknown[][] = [];

  const deps = {
    manager: {
      onNativeSessionId: (l: (liveId: string, nativeId: string, cause?: 'clear') => void) => {
        nativeIdListeners.push(l);
      },
      onStatusChange: (l: (c: { sessionId: string; to: string }) => void) => {
        statusListeners.push(l);
      },
      onTurnStopped: (l: (s: TurnStopped) => void) => {
        stopListeners.push(l);
      },
      /**
       * A prompt going out (#883's instant label reads the text here).
       *
       * ANOTHER PRE-EXISTING HOLE IN THIS STUB: nothing in this file drove
       * `sessions:submitPrompt` before, so a missing method cost nothing. It
       * answers a BOOLEAN like the real one, and `submitAccepts` can make it
       * refuse — the real one does exactly that for a PTY session, whose prompt
       * never travels this path.
       */
      submitPrompt: (id: string, text: string) => {
        submitted.push({ id, text });
        return opts.submitAccepts ?? true;
      },
      onSessionExit: (l: (e: SessionExitWire) => void) => {
        exitListeners.push(l);
      },
      onEngineEvent: (l: (sessionId: string, ev: EngineEvent) => void) => {
        engineListeners.push(l);
        return () => {};
      },
      // The outbound control channel (#721). The REAL manager builds this in
      // its constructor and it is never absent, so the stub carries one too —
      // omitting it made `control.forgetSession` throw in teardown, which
      // `tearDownStep` then caught and logged, turning "clean teardown says
      // nothing" into a warning about our own missing mock.
      // Deliberately NOT written into `trace`: that array is asserted as an
      // exact ordered list by several tests, and a new entry in it would fail
      // them for a reason that has nothing to do with what they test. The
      // wiring gets its own pin instead — "gives up in-flight control requests".
      // (`control.forgetSession` until #1287, when the channel moved behind
      // the provider and the manager grew `forgetControls`.)
      forgetControls: controlForgot,
      // issue 1875: recorded apart from `controlCalls`, whose exact lists other tests pin
      holdPrompts: (id: string, until: Promise<unknown>, capMs: number) => void holds.push({ id, until, capMs }),
      // #1635: the switch pauses live sessions' suggestions; recorded like the verbs
      pausePromptSuggestions: (paused: boolean) => controlCalls.push(['pausePromptSuggestions', paused]),
      // Which controls a session's AI declared (#1287): Claude's full set.
      controlsOf: (id: string) =>
        id ? { ai: 'Claude Code', has: ['approvals', 'interrupt', 'models', 'effort', 'contextUsage', 'modes', 'slashCommands', 'mcp', ...(opts.remoteControls ? ['remoteControl'] : [])] } : null,
      // The two control-channel verbs (#721). The manager's own behaviour is
      // covered in `control-seam.test.ts` against a real one; these record the
      // call so the HANDLERS' argument checks can be pinned.
      listModels: (id: string) => {
        controlCalls.push(['listModels', id]);
        return Promise.resolve({ ok: true, response: { models: [{ value: 'haiku' }] } });
      },
      setModel: (id: string, model: unknown) => {
        controlCalls.push(['setModel', id, model]);
        return Promise.resolve(opts.setModelVerdict ?? { ok: true, response: {} });
      },
      // The live mode switch (#1289). The real one answers `unsupported` for
      // an AI without one (Claude) and does nothing.
      setMode: (id: string, mode: unknown) => {
        controlCalls.push(['setMode', id, mode]);
        return Promise.resolve({ ok: false, reason: 'unsupported', message: 'Not available with Claude Code.' });
      },
      effort: (id: string) => {
        controlCalls.push(['effort', id]);
        return Promise.resolve(
          opts.effortVerdict ?? { ok: true, response: { effort: 'medium', levels: ['low', 'medium'] } }
        );
      },
      contextUsage: (id: string) => {
        controlCalls.push(['contextUsage', id]);
        return Promise.resolve(
          opts.contextUsageVerdict ?? {
            ok: true,
            response: { percentage: 42, totalTokens: 84000, maxTokens: 200000, autoCompactAt: 167000 },
          }
        );
      },
      listCommands: (id: string) => {
        controlCalls.push(['listCommands', id]);
        return Promise.resolve(opts.commands ?? { ok: true, response: { commands: ['clear', 'start-ticket'] } });
      },
      setEffort: (id: string, level: unknown) => {
        controlCalls.push(['setEffort', id, level]);
        return Promise.resolve(opts.setEffortVerdict ?? { ok: true, response: { effort: level } });
      },
      // Driven by the same set `get` answers from, so a test cannot be told two
      // different things about which sessions exist (#170 needs `list` — it is
      // what the `sessions:cards` join reads). Note what this is NOT: a spawn
      // log. These ids read live from the moment the harness is built, before
      // any `sessions:create`, which is what lets a test assert the SUSPENDED
      // reading first — the join is keyed off `cardOfLive`, not off this.
      list: () => [...knownIds].map(asRecord),
      remove: (id: string) => {
        removed.push(id);
        // Modelled after the real `SessionManager.remove` (#271): it drops the
        // record and then tears the transport down, and the exit listeners fire
        // either way because they live in the onExit closure and never consult
        // the map. Without this the fake silently made every teardown a
        // single-release path, which is the one shape a "no double-release"
        // claim must not be tested against.
        //
        // Only for a session that is still RUNNING, which is the same condition
        // reality applies: a crashed session's onExit fired when it crashed, and
        // killing an already-dead process fires nothing. Reaping a corpse
        // (#187) must not synthesise a second exit it would never get.
        //
        // DELIBERATELY NOT FAITHFUL ON TIMING, and the harsher of the two. Both
        // transports' `remove()` end at `kill()` — a signal — so in production
        // the exit lands on a LATER turn of the loop, after `tearDownLive` has
        // returned and `unbindLive` has run. Here it lands in the middle of the
        // teardown, which is a stricter test of idempotency and a WRONG model of
        // push ordering: do not read `sessions:exited`-vs-`cardsChanged` order
        // out of this fake.
        const wasLive = knownIds.delete(id);
        if (wasLive && !alreadyExited.has(id) && exitCodeOf(id) === null) fireExit(id, 0);
      },
      get: (id: string) => (knownIds.has(id) ? asRecord(id) : undefined),
      // Modelled on the real `SessionManager.rename` (#347): it drops a rename
      // for an id it does not know and a blank title, and it never throws for
      // either. What the IPC layer then answers comes from `get`, so a dumb
      // recorder here is enough to read the channel's contract off.
      rename: (id: string, title: string) => renamed.push({ id, title }),
      lookBefore: (at: string, ai?: string) => opts.lookBefore?.(at, ai),
      create: (
        identity: SessionIdentity,
        o: {
          settingsFor?: unknown;
          releaseSettingsFor?: unknown;
          resumeSessionId?: string;
          resumeSettings?: { model?: string; effort?: string };
          forkSession?: boolean;
          forkSessionId?: string;
          transport?: string;
          autonomy?: string;
          extraArgs?: readonly string[];
          appendSystemPrompt?: string;
          started?: boolean;
          looked?: ReadonlyMap<string, unknown>;
        }
      ) => {
        if (opts.throwOnSpawn) throw new Error('spawn exploded');
        created.push({
          identity,
          settingsFor: o?.settingsFor,
          releaseSettingsFor: o?.releaseSettingsFor,
          resumeSessionId: o?.resumeSessionId,
          ...(o?.resumeSettings ? { resumeSettings: o.resumeSettings } : {}),
          // §5.5 Level 3. Recorded rather than dropped so a fork that quietly
          // degraded into an ordinary resume — the damaging failure #801 names
          // — is assertable here instead of only visible against the real CLI.
          forkSession: o?.forkSession,
          forkSessionId: o?.forkSessionId,
          transport: o?.transport,
          ...(o?.autonomy ? { autonomy: o.autonomy } : {}),
          ...(o?.extraArgs ? { extraArgs: [...o.extraArgs] } : {}),
          ...(o?.appendSystemPrompt ? { appendSystemPrompt: o.appendSystemPrompt } : {}),
          ...(o?.started !== undefined ? { started: o.started } : {}),
          ...(o?.looked ? { looked: o.looked } : {}),
        });
        const id = spawnIds.shift() ?? record.id;
        knownIds.add(id);
        return { ...asRecord(id), identity, ...(opts.folderSettings ? { folderSettings: opts.folderSettings } : {}) };
      },
    },
    // THE FAKE HOOK LISTENER IS A SETTINGS HOST AND NOTHING ELSE (#952).
    //
    // It used to carry the whole permission half — `onPermissionRequest`,
    // `onPermissionResolved`, `setAnswerSurfaceProbe`, `pendingRequests`,
    // `decide` and `setAllowAll` — because `sessions/ipc.ts` wired BOTH channels
    // identically and several suites here asserted that one click, one decision
    // or one teardown reached both. There is one channel; the stream router's
    // fake (`streamPerms()`) is where those assertions live now.
    //
    // `unregisterSession` stays because the teardown still calls it: the token
    // file and the session's registration are the listener's, and #271's claim is
    // that the exit path calls it at all.
    hooks: {
      unregisterSession: (id: string) => {
        if (id === opts.throwOnUnregister) throw new Error('unregister exploded');
        unregistered.push(id);
      },
      buildHookSettings,
      releaseHookSettings,
    },
    transcripts: {
      onUpdate: (l: (snap: Record<string, unknown>) => void) => {
        snapshots.push(l);
      },
      onBlock: () => {},
      setNativeSessionId: (sessionId: string, nativeId: string, cause?: string) => {
        nativeIdsSet.push({ sessionId, nativeId, cause });
      },
      onReset: (l: (sessionId: string, cause?: string) => void) => {
        resets.push(l);
      },
      watch: (
        sessionId: string,
        s: {
          projectsRoot?: string;
          deriveFeed?: FeedDerivation | boolean;
          readTitle?: (line: Record<string, unknown>) => string | undefined;
          alsoFolders?: readonly string[];
        }
      ) => {
        watched.push({
          sessionId,
          projectsRoot: s.projectsRoot,
          deriveFeed: s.deriveFeed,
          readTitle: s.readTitle,
          ...(s.alsoFolders?.length ? { alsoFolders: s.alsoFolders } : {}),
        });
        trace.push(`watch:${sessionId}`);
        return watchAccepts;
      },
      blocks: (id: string) => [{ seq: 1, kind: 'assistant', text: `transcript block for ${id}` }],
      // #758's staleness gates read the line count off the snapshot. Big enough
      // by default to clear the "too thin" floor, so a test that cares about a
      // DIFFERENT gate does not have to set it.
      snapshot: (id: string) => ({
        sessionId: id,
        lines: opts.transcriptLines ?? 500,
        ...opts.snapshotExtra?.[id],
      }),
      /**
       * P2-E15-10's "a conversation started" signal.
       *
       * A PRE-EXISTING HOLE IN THIS STUB, exposed rather than created by #758.
       * The status listener has always called this on a `working` transition,
       * but the manager stub DISCARDED its listeners, so the line was
       * unreachable from here and a missing method cost nothing. Now that
       * `fireStatus` exists, omitting it makes any test that fires `working`
       * die with "not a function" — which is a fact about the fixture, not
       * about the code under test.
       */
      noteConversationStarted: (id: string) => {
        trace.push(`conversation-started:${id}`);
      },
      // #1616: the agent moved, and the watch was told to follow it
      follow: (id: string, folder: string) => {
        followed.push({ id, folder });
      },
      // Which file a session is bound to — how `transcripts:search` turns a
      // session id into something to scan (P2-E17-01). `null` is the ordinary
      // answer for a session nobody has prompted yet.
      transcriptFile: (id: string) => opts.transcriptFiles?.[id] ?? null,
      unwatch: (id: string) => {
        if (id === opts.throwOnUnwatch) throw new Error('teardown exploded');
        unwatched.push(id);
        trace.push(`unwatch:${id}`);
      },
      // #200: the watch is TOLD the process died; it is not torn down. In the
      // trace beside `watch`/`unwatch` because the claim under test is a
      // sequence — the exit notice must not be mistaken for, or reordered
      // with, the reap's teardown of the same session.
      noteSessionExited: (id: string) => {
        exitedNoted.push(id);
        trace.push(`noteExited:${id}`);
      },
    },
    feed: {
      onEvent: () => {},
      ingest: () => {},
      list: () => [],
      forget: (id: string) => {
        if (id === opts.throwOnForgetEvent) throw new Error('forgetting the event exploded');
        forgottenEvents.push(id);
      },
    },
    log: { info: logInfo, warn, error: logError, debug: vi.fn() },
    getWindow: () => null,
    broker,
    autoTrust: () => opts.autoTrust ?? false,
    // Auto task labels (P2-E7-06). ON by default here, because off is the
    // degraded path and a harness that defaults to it would let every label
    // assertion pass for the wrong reason. `setAutoLabels` writes through, so
    // the switch test drives the real handler rather than a stub of it.
    autoLabels: () => autoLabels,
    setAutoLabels: (on: boolean) => {
      autoLabels = on;
    },
    // AI task labels (#758). OFF by default, and `setAiLabels` writes through so
    // the switch test drives the real handler rather than a stub of it.
    aiLabels: () => aiLabels,
    setAiLabels: (on: boolean) => {
      aiLabels = on;
    },
    // How much label is shown (#877) — also a write-through, for the reason the
    // two above are: a stub that always answered the default would let a broken
    // setter pass.
    taskLabelSize: () => taskLabelSize,
    setTaskLabelSize: (size: TaskLabelSize) => {
      taskLabelSize = size;
    },
    // The contained one-shot, INJECTED. Records what it was asked and answers
    // whatever the test wants — so "did this spend anything?" is a length check
    // on an array rather than an inference from a label that may not have
    // changed for three other reasons.
    //
    // Per provider since #1288: `labelersAskedFor` records which AI was asked,
    // and `opts.labelerFor` decides which ones have a labeler at all.
    aiNameFor: opts.aiNameFor,
    labelerFor: (providerId: string) => {
      labelersAskedFor.push(providerId);
      if (opts.labelerFor && !opts.labelerFor(providerId)) return undefined;
      return (req: { prompt: string; cwd: string; usage?: boolean }) => {
        if (opts.oneShotThrows) throw new Error('labeler exploded');
        oneShotCalls.push({ prompt: req.prompt, cwd: req.cwd, ...(req.usage !== undefined ? { usage: req.usage } : {}) });
        const answer = opts.oneShotResult ?? { ok: true as const, text: 'Wire up the parser\n' };
        return Promise.resolve(answer);
      };
    },
    ...(opts.sideCallUsage
      ? {
          onSideCallUsage: (usage: OneShotUsage, providerId: string) => {
            sideCallUsage.push({ usage, providerId });
            if (opts.sideCallUsage === 'throw') throw new Error('counter exploded');
          },
        }
      : {}),
    // §5.5 Level 3 (P2-E11-12). OFF in the harness by default, matching the
    // shipped default — a fixture that defaulted it ON would let every fork
    // refusal test pass for the wrong reason, and would quietly stop covering
    // the state nearly every user is actually in. Tests that need it on flip
    // `experimentalFork` themselves.
    experimentalFork: () => experimentalFork,
    // The two-method registry (P2-E13-03) — `peek` as often as asked, `consume`
    // once. Both are recorded: the test's claims are about WHEN each happens.
    dispatches: {
      peek: (id: unknown) => {
        peeked.push(id);
        return id === DISPATCH_ID && !spent.length ? opts.dispatch : undefined;
      },
      consume: (id: unknown) => void spent.push(id),
      expired: (id: unknown) => {
        if (id !== DISPATCH_ID) return undefined;
        return typeof opts.expired === 'function' ? opts.expired() : opts.expired;
      },
    },
    persist: {
      // A store that REMEMBERS. The label loop reads the card back after every
      // write — "has this title already been stored?" is the de-dupe — so a
      // list frozen at `opts.prior` would answer "no" for ever and make a
      // repeat-heavy transcript look free when it was not.
      list: () => cards,
      upsert: (s: PersistedSession) => {
        upserted.push(s);
        const i = cards.findIndex((c) => c.id === s.id);
        if (i < 0) cards.push(s);
        else cards[i] = s;
      },
      // #1664: a change of conversation is written at once; the snapshot is
      // what the disk would hold at that moment
      saveNow: () => {
        savedNow.push(cards.map((c) => ({ ...c })));
        return saveNowResult();
      },
      // recorded since #219: `sessions:closeCard` runs this AFTER the teardown,
      // so a teardown that threw used to skip it and the "closed" card came
      // back on the next boot
      remove: (cardId: string) => {
        removedCards.push(cardId);
        const i = cards.findIndex((c) => c.id === cardId);
        if (i >= 0) cards.splice(i, 1);
      },
    },
    capabilitiesOf: (id: string) => {
      askedFor.push(id); // which provider was asked about is the wiring itself
      return capabilities;
    },
    isRegisteredProvider: (id: string) =>
      (opts.registered ?? ['generic', ...(opts.defaultProviderId ? [opts.defaultProviderId] : [])]).includes(id),
    defaultProviderId: () => opts.defaultProviderId ?? 'generic',
    repoRoot: async () => null,
    slashCommands: async () => opts.known ?? [],
    slashHints: opts.slashHintsDep ?? (opts.slashHints ? async () => opts.slashHints ?? [] : undefined),
    streamCommands: opts.streamCommands,
    streamPermissions: opts.streamPermissions,
    startedSessions: opts.startedSessions as never,
    ...(opts.isProjectPm ? { isProjectPm: opts.isProjectPm } : {}),
    savedEffort: opts.savedEffort,
    grantInstructionFiles: opts.grantInstructionFiles,
    streamFeed: opts.streamFeed,
    streamModel: opts.streamModel,
    /**
     * The Session Bus host (P2-E11-03).
     *
     * Present by DEFAULT rather than only when a test asks for it, and that is
     * deliberate: this harness has now been bitten three times by a dep that
     * was absent, which quietly turned its teardown step into a no-op in every
     * test in this file (`streamPermissions` until #202, `streamModel` until
     * #746, and the `control` stub above). A bus that is always here means the
     * `bus.unregisterSession` step is really executed by every teardown these
     * tests drive, not just the ones that name it.
     */
    bus: {
      attachSession: (id: string) => {
        busAttached.push(id);
        return { command: 'electron', args: ['bus.js', '--session', id], env: {} };
      },
      releaseSession: (id: string) => busReleased.push(id),
      unregisterSession: (id: string) => {
        if (id === opts.throwOnBusUnregister) throw new Error('bus unregister exploded');
        busUnregistered.push(id);
      },
    },
    /** #539 — the repairs the app announces on screen rather than only logging */
    onHistoryRepair: (r: unknown) => historyRepairs.push(r),
    onFolderSettings: (cardId: string, ai: string, ask: unknown) => {
      folderSettings.push({ cardId, ai, ask });
      if (opts.folderSettingsThrow) throw new Error('no window');
    },
    resolveMentions: opts.resolveMentions,
    cancelHandoff: opts.cancelHandoff,
    contextOffer: opts.contextOffer,
    providerName: opts.providerName,
    aiSwitchBriefing: opts.aiSwitchBriefing,
    briefingText: opts.briefingText,
    forgetBriefings: opts.forgetBriefings,
    repoCommonDir: opts.repoCommonDir,
    reopenFolderFor: opts.reopenFolderFor,
    conversationPins: opts.conversationPins,
    streamSuggestions: opts.streamSuggestions,
    promptSuggestions: opts.promptSuggestions,
    streamApiKey: opts.streamApiKey,
    streamFastMode: opts.streamFastMode,
    streamPlanLimit: opts.streamPlanLimit,
    continueAtReset: opts.continueAtReset,
    onUserPrompt: opts.onUserPrompt,
    remoteControlAuto: opts.remoteControlAuto,
    phoneName: opts.phoneName,
    streamRemoteControl: opts.streamRemoteControl as never,
    claudeExtraArgs: opts.claudeExtraArgs,
    summaries: opts.summaries,
  } as unknown as SessionIpcDeps;

  const ipc = registerSessionIpc(deps);
  return {
    /** what the bootstrap gets back — the toast's route to a card's label */
    labelFor: ipc.labelFor,
    closeForGood: ipc.closeForGood,
    /** ending and opening a finished worker session (issue 2377) */
    putToSleep: ipc.putToSleep,
    /** a mode main puts on a card itself (issue 2345) */
    setCardMode: ipc.setCardMode,
    canResume: ipc.canResume,
    /** …and the two halves an ACTIONABLE toast needs (P2-E14-04) */
    pendingPermissionFor: ipc.pendingPermissionFor,
    decidePermission: ipc.decidePermission,
    /** ask the hook listener's probe what the IPC layer would tell it (#699) */
    hookAnswerSurface: (sessionId: string): boolean | undefined =>
      hookAnswerSurface?.(sessionId),
    hookDecisions,
    /** the Session Bus wiring, in call order (P2-E11-03) */
    busAttached,
    busReleased,
    busUnregistered,
    /** sessions the control channel was told to give up on (#721) */
    controlForgot,
    /** every control verb the handlers delegated, in order (#721) */
    controlCalls,
    call,
    created,
    upserted,
    savedNow,
    setSaveNowResult: (f: () => boolean) => {
      saveNowResult = f;
    },
    /** the dispatch registry's traffic (#948) */
    peeked,
    spent,
    /** every prompt the module submitted into a session — #948's first turn */
    submitted,
    holds,
    historyRepairs,
    folderSettings,
    nativeIdsSet,
    fireNativeId: (liveId: string, nativeId: string, cause?: 'clear') => {
      for (const l of nativeIdListeners) l(liveId, nativeId, cause);
    },
    /** Play the session manager: a live session reached a status (#758). */
    fireStatus: (sessionId: string, to: string) => {
      for (const l of statusListeners) l({ sessionId, to });
    },
    /** Play the session manager: a live session's turn was stopped (issue 1706). */
    fireStopped: (s: TurnStopped) => {
      for (const l of stopListeners) l(s);
    },
    /** what the injected one-shot was asked to run, in order (#758) */
    oneShotCalls,
    sideCallUsage,
    labelersAskedFor,
    /** Play the session manager: an engine event from a live session (#1288). */
    fireEngineEvent: (sessionId: string, ev: EngineEvent) => {
      for (const l of engineListeners) l(sessionId, ev);
    },
    watched,
    followed,
    cards,
    /**
     * Play the transcript watcher: push a snapshot for a live session.
     *
     * `lines` defaults to 1 because a snapshot that has ingested nothing is
     * ignored by design (it says nothing about usage) — passing 0 tests that
     * rule, not the label.
     */
    fireSnapshot: (snap: {
      sessionId: string;
      title?: string;
      lines?: number;
      usage?: {
        input: number;
        output: number;
        cacheRead: number;
        cacheCreate: number;
        thinking?: number;
      };
      model?: string;
    }) => {
      const full = {
        lines: 1,
        usage: { input: 0, output: 0, cacheRead: 0, cacheCreate: 0 },
        ...snap,
      };
      for (const l of snapshots) l(full);
    },
    buildHookSettings,
    releaseHookSettings,
    warn,
    logError,
    logInfo,
    renamed,
    askedFor,
    allowedAll,
    pushed,
    resets,
    trace,
    removed,
    unwatched,
    exitedNoted,
    unregistered,
    forgottenEvents,
    removedCards,
    /** kill a live session the way its transport does — no teardown, no card
     *  close, nothing but the process going away (#271) */
    fireExit,
  };
}

/**
 * The REAL approval router, wired to a fake transport so a test can read what
 * the CLI was told (#202). Both halves of a teardown are visible through it: the
 * parked request must be ANSWERED — dropping it silently leaves the CLI blocked
 * for ever — and the renderer must be told the bar can go.
 */
function streamPerms(): {
  perms: ClaudeFedPermissions;
  /** every `control_response` the router pushed back down the stream */
  sent: Array<{ sessionId: string; msg: Record<string, unknown> }>;
} {
  const sent: Array<{ sessionId: string; msg: Record<string, unknown> }> = [];
  const perms = new ClaudeFedPermissions(
    (sessionId, msg) => {
      sent.push({ sessionId, msg: msg as Record<string, unknown> });
      return true;
    },
    // #310's third collaborator. These tests are about the RELEASE half, which
    // deliberately applies nothing (see `forgetSession`), so a no-op here is
    // the honest stand-in — `stream-permissions.test.ts` owns the assertions.
    () => {},
    { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } as unknown as Logger
  );
  return { perms, sent };
}

/** A `can_use_tool` control request, trimmed to the fields the router reads. */
function canUseTool(requestId: string): Record<string, unknown> {
  return {
    type: 'control_request',
    request_id: requestId,
    request: {
      subtype: 'can_use_tool',
      tool_name: 'Write',
      input: { file_path: 'src/app.ts', content: 'x' },
    },
  };
}

/**
 * What the router sends the CLI when a session is torn down under it.
 *
 * The message is parameterized since #271: a session the USER closed and a
 * session that died on its own say different and true things, and that string
 * is what the CLI prints.
 */
function autoDenial(requestId: string, why = 'session closed'): Record<string, unknown> {
  return {
    type: 'control_response',
    response: {
      subtype: 'success',
      request_id: requestId,
      response: { behavior: 'deny', message: why },
    },
  };
}

/** the request ids the renderer was told to stop showing (#202) */
function resolved(h: { pushed: Array<{ channel: string; payload: unknown }> }): string[] {
  return h.pushed
    .filter((p) => p.channel === 'sessions:permissionResolved')
    .map((p) => (p.payload as { requestId: string }).requestId);
}

/** the approval bars the renderer was told to raise (#202) */
function asked(h: { pushed: Array<{ channel: string; payload: unknown }> }): unknown[] {
  return h.pushed.filter((p) => p.channel === 'sessions:permissionRequest').map((p) => p.payload);
}

/** A persisted card, the way the workspace store hands it back. */
function priorCard(over: Partial<PersistedSession> & { folder: string }): PersistedSession {
  return {
    id: 'card-1',
    identity: { title: 't', folder: over.folder, providerId: 'generic' },
    layoutSlot: 0,
    suspendedAt: '',
    ...over,
  };
}

/**
 * A fresh REAL directory per test — session creation reads it to detect the
 * project type — plus the cleanup that goes with it. Every describe in this file
 * carried its own copy of both, and two shipped without the `afterEach` and
 * leaked a directory per test (#213); one definition makes that impossible.
 *
 * The block keeps its own `dir` variable, because the directory does not exist
 * until `beforeEach` has run: this hands it back through `set` rather than
 * returning it.
 */
function tempDirEach(prefix: string, set: (dir: string) => void): void {
  beforeEach(() => set(tempDir(prefix)));
  afterEach(() => cleanupTempDirs());
}

/**
 * The two helpers a card-centric block works through: the persisted card, and
 * the `sessions:create` the renderer sends when that card's panel mounts.
 *
 * Copied verbatim into the #187, #202 and #219 blocks — and under another name
 * into #170's — because each closed over its OWN block's `dir` (#236). That
 * directory is the only thing that varied, so it is what is parameterized: a
 * GETTER, read when the helper is CALLED rather than when it is built, which is
 * what lets one definition outlive the `beforeEach` that forced the copies.
 */
function cardHelpers(
  dir: () => string,
  cardId = 'card-1'
): {
  card: () => PersistedSession;
  start: (h: { call: (c: string, ...a: unknown[]) => unknown }, id?: string) => unknown;
} {
  return {
    card: () => priorCard({ folder: dir(), id: cardId }),
    start: (h, id = cardId) => h.call('sessions:create', { cardId: id, folder: dir(), title: 't' }),
  };
}

describe('session history (P2-E20-01, §5.33)', () => {
  let folder: string;
  let projects: string;
  tempDirEach('sb-hist-ipc-', (d) => (folder = d));
  beforeEach(() => {
    projects = tempDir('sb-hist-root-');
  });

  /** A transcript on disk, in the directory the provider's layout puts it. */
  function seedConversation(nativeId: string, cwd: string, title = 'A titled conversation'): void {
    const dir = path.join(projects, slugForCwd(cwd).toLowerCase());
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, `${nativeId}.jsonl`),
      [
        JSON.stringify({ type: 'queue-operation' }),
        JSON.stringify({
          type: 'user',
          isSidechain: false,
          cwd,
          message: { role: 'user', content: 'the opening ask' },
          uuid: 'u1',
        }),
        JSON.stringify({ type: 'ai-title', aiTitle: title, sessionId: nativeId }),
      ].join('\n') + '\n'
    );
  }

  /** The Claude-shaped adapter, pointed at this test's root. */
  const caps = (): ProviderCapabilities => ({
    transcripts: { projectsRoot: () => projects },
    titles: { titleFrom: readAiTitle },
    resume: {
      canResume: ({ projectsRoot, folder: f, nativeSessionId }) =>
        conversationExists(projectsRoot, f, nativeSessionId),
    },
  });

  describe('transcripts:history', () => {
    it("lists a folder's conversations, described", async () => {
      seedConversation('conv-a', folder);
      const h = harness(caps(), folder);
      const a = (await h.call('transcripts:history', { scope: 'folder', folder })) as {
        status: string;
        rows: { nativeId: string; description: string; descriptionFrom: string }[];
      };
      expect(a.status).toBe('ok');
      expect(a.rows).toEqual([
        expect.objectContaining({
          nativeId: 'conv-a',
          description: 'A titled conversation',
          descriptionFrom: 'title',
        }),
      ]);
    });

    it('marks a conversation another card already holds', async () => {
      // The picker greys it out; this is what tells it to. The refusal in
      // `sessions:create` is the actual guard — see below.
      seedConversation('taken', folder);
      const h = harness(caps(), folder, {
        otherCards: [priorCard({ folder, id: 'card-2', nativeSessionId: 'taken' })],
      });
      const a = (await h.call('transcripts:history', { scope: 'folder', folder })) as {
        rows: { claimed: boolean }[];
      };
      expect(a.rows[0].claimed).toBe(true);
    });

    it('refuses the folder scope without a folder rather than listing the machine', async () => {
      const h = harness(caps(), folder);
      expect(await h.call('transcripts:history', { scope: 'folder' })).toBeNull();
    });

    it('a provider that keeps no transcripts has nothing to list, and that is not a refusal', async () => {
      // A status the picker can explain, rather than a `null` that looks broken.
      const h = harness({}, folder);
      const a = (await h.call('transcripts:history', { scope: 'folder', folder })) as {
        status: string;
      };
      expect(a.status).toBe('unknown');
    });
  });

  // Issue 1657: pinned conversations, through the real channel
  describe('pinned conversations', () => {
    /** The store's contract, in memory: one folder, ids in pin order. */
    function memoryPins(initial: Array<{ folder: string; nativeId: string; pinnedAt: number }> = []) {
      const pins = [...initial];
      const store = {
        pins,
        dropped: [] as string[],
        list: (f?: string) =>
          pins.filter((p) => f === undefined || p.folder === f).map(({ nativeId, pinnedAt }) => ({ nativeId, pinnedAt })),
        set: (f: string, nativeId: string, pinned: boolean) => {
          const at = pins.findIndex((p) => p.nativeId === nativeId);
          if (pinned && at < 0) pins.push({ folder: f, nativeId, pinnedAt: 1 });
          if (!pinned && at >= 0) pins.splice(at, 1);
          return true;
        },
        drop: (ids: readonly string[]) => {
          store.dropped.push(...ids);
          for (const id of ids) {
            const at = pins.findIndex((p) => p.nativeId === id);
            if (at >= 0) pins.splice(at, 1);
          }
          return ids.length;
        },
      };
      return store;
    }

    type Rows = { status: string; rows: { nativeId: string; pinned?: true; pinnedAt?: number }[] };

    it('marks the rows this folder pinned', async () => {
      seedConversation('conv-a', folder);
      seedConversation('conv-b', folder);
      const pins = memoryPins([{ folder, nativeId: 'conv-b', pinnedAt: 7 }]);
      const h = harness(caps(), folder, { conversationPins: pins });
      const a = (await h.call('transcripts:history', { scope: 'folder', folder })) as Rows;
      const b = a.rows.find((r) => r.nativeId === 'conv-b');
      expect(b).toEqual(expect.objectContaining({ pinned: true, pinnedAt: 7 }));
      expect(a.rows.find((r) => r.nativeId === 'conv-a')?.pinned).toBeUndefined();
    });

    it('drops a pin whose transcript is gone, AFTER answering, and keeps the ones on disk', async () => {
      seedConversation('conv-a', folder);
      const pins = memoryPins([
        { folder, nativeId: 'conv-a', pinnedAt: 1 },
        { folder, nativeId: 'deleted-since', pinnedAt: 2 },
      ]);
      const h = harness(caps(), folder, { conversationPins: pins });
      const a = (await h.call('transcripts:history', { scope: 'folder', folder })) as Rows;
      expect(a.rows.map((r) => r.nativeId)).toEqual(['conv-a']);
      await vi.waitFor(() => expect(pins.dropped).toEqual(['deleted-since']));
      expect(pins.list().map((p) => p.nativeId)).toEqual(['conv-a']);
    });

    it('a pinned conversation filed under ANOTHER folder is listed here, once, and not dropped (issue 1748)', async () => {
      // the CLI re-files a conversation when its agent enters a worktree
      const wt = path.join(folder, '.claude', 'worktrees', 'probe');
      fs.mkdirSync(wt, { recursive: true });
      const dir = path.join(projects, slugForCwd(wt).toLowerCase());
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(
        path.join(dir, 'moved.jsonl'),
        [
          { type: 'user', isSidechain: false, cwd: folder, message: { role: 'user', content: 'start here' }, uuid: 'u1' },
          { type: 'ai-title', aiTitle: 'Went into a worktree', sessionId: 'moved' },
          { type: 'relocated', relocatedCwd: wt },
          { type: 'user', isSidechain: false, cwd: wt, message: { role: 'user', content: 'in the worktree' }, uuid: 'u2' },
        ]
          .map((l) => JSON.stringify(l))
          .join('\n') + '\n'
      );
      seedConversation('conv-a', folder);
      const pins = memoryPins([{ folder, nativeId: 'moved', pinnedAt: 1 }]);
      const h = harness(caps(), folder, { conversationPins: pins });
      type Moved = {
        status: string;
        rows: {
          nativeId: string;
          folder: string;
          pinned?: true;
          pinnedExtra?: true;
          filedElsewhere?: true;
          folderGone?: true;
        }[];
      };
      const a = (await h.call('transcripts:history', { scope: 'folder', folder })) as Moved;
      expect(a.rows.map((r) => r.nativeId)).toEqual(['conv-a', 'moved']);
      expect(a.rows[1]).toMatchObject({ folder: wt, pinned: true, pinnedExtra: true, filedElsewhere: true });
      // the worktree is there, so it is not a removed folder
      expect(a.rows[1].folderGone).toBeUndefined();
      expect(a.rows[0].pinnedExtra).toBeUndefined();
      // ...and All projects lists it ONCE, under where it lives, as before
      const all = (await h.call('transcripts:history', { scope: 'all' })) as Moved;
      expect(all.rows.filter((r) => r.nativeId === 'moved')).toEqual([
        expect.objectContaining({ folder: wt, pinned: true }),
      ]);
      expect(all.rows.find((r) => r.nativeId === 'moved')?.filedElsewhere).toBeUndefined();
      // give the after-answer check every chance to (wrongly) drop it
      await new Promise((r) => setTimeout(r, 50));
      expect(pins.dropped).toEqual([]);
      // the next opening checks the file it was found in, not every project directory
      const readdir = vi.spyOn(fs.promises, 'readdir');
      try {
        const again = (await h.call('transcripts:history', { scope: 'folder', folder })) as Moved;
        expect(again.rows.map((r) => r.nativeId)).toEqual(['conv-a', 'moved']);
        expect(readdir.mock.calls.filter(([p]) => String(p) === projects)).toEqual([]);
      } finally {
        readdir.mockRestore();
      }
    });

    // Issue 1787: the worktree's OWN list, for a conversation pinned under the main folder
    describe('a pin made under another folder (issue 1787)', () => {
      type Marked = { status: string; rows: { nativeId: string; folder: string; pinned?: true; pinnedAt?: number }[] };
      const worktree = () => {
        const wt = path.join(folder, '.claude', 'worktrees', 'probe');
        fs.mkdirSync(wt, { recursive: true });
        return wt;
      };
      const pinnedIds = (a: Marked) => a.rows.filter((r) => r.pinned).map((r) => r.nativeId);

      it('shows as pinned in every list it appears in', async () => {
        seedConversation('conv-a', folder);
        const wt = worktree();
        seedConversation('moved', wt);
        seedConversation('wt-own', wt);
        const pins = memoryPins([{ folder, nativeId: 'moved', pinnedAt: 7 }]);
        const h = harness(caps(), folder, { conversationPins: pins });
        // the worktree's own list: pinned, with the time it was pinned
        const inWt = (await h.call('transcripts:history', { scope: 'folder', folder: wt })) as Marked;
        expect(inWt.rows.find((r) => r.nativeId === 'moved')).toEqual(
          expect.objectContaining({ folder: wt, pinned: true, pinnedAt: 7 })
        );
        expect(inWt.rows.find((r) => r.nativeId === 'wt-own')?.pinned).toBeUndefined();
        // ...the main folder's list (issue 1748's "now in" row)...
        const inMain = (await h.call('transcripts:history', { scope: 'folder', folder })) as Marked;
        expect(pinnedIds(inMain)).toEqual(['moved']);
        // ...and All projects
        const all = (await h.call('transcripts:history', { scope: 'all' })) as Marked;
        expect(pinnedIds(all)).toEqual(['moved']);
      });

      it('is listed in the worktree list even when too old for the newest-first part', async () => {
        const wt = worktree();
        seedConversation('moved', wt);
        const old = Date.now() / 1000 - 3600;
        fs.utimesSync(path.join(projects, slugForCwd(wt).toLowerCase(), 'moved.jsonl'), old, old);
        seedConversation('wt-new', wt);
        const pins = memoryPins([{ folder, nativeId: 'moved', pinnedAt: 7 }]);
        const h = harness(caps(), folder, { conversationPins: pins });
        const a = (await h.call('transcripts:history', { scope: 'folder', folder: wt, limit: 1 })) as Marked;
        expect(a.rows.map((r) => r.nativeId)).toEqual(['wt-new', 'moved']);
        expect(a.rows[1]).toEqual(expect.objectContaining({ pinned: true, pinnedExtra: true }));
      });

      it('pinning it from the worktree list sticks, and unpinning it there unpins it everywhere', async () => {
        seedConversation('conv-a', folder);
        const wt = worktree();
        seedConversation('moved', wt);
        const pins = memoryPins([{ folder, nativeId: 'moved', pinnedAt: 7 }]);
        const h = harness(caps(), folder, { conversationPins: pins });
        // pinning one already pinned elsewhere is "as asked", and the next opening agrees
        expect(h.call('transcripts:pin', { folder: wt, nativeId: 'moved', pinned: true })).toBe(true);
        const reopened = (await h.call('transcripts:history', { scope: 'folder', folder: wt })) as Marked;
        expect(pinnedIds(reopened)).toEqual(['moved']);
        // unpin from the worktree list: gone from every list on the next opening
        expect(h.call('transcripts:pin', { folder: wt, nativeId: 'moved', pinned: false })).toBe(true);
        const inWt = (await h.call('transcripts:history', { scope: 'folder', folder: wt })) as Marked;
        expect(pinnedIds(inWt)).toEqual([]);
        const inMain = (await h.call('transcripts:history', { scope: 'folder', folder })) as Marked;
        expect(inMain.rows.map((r) => r.nativeId)).toEqual(['conv-a']);
        const all = (await h.call('transcripts:history', { scope: 'all' })) as Marked;
        expect(pinnedIds(all)).toEqual([]);
      });

      it("another folder's pin is not looked for across every project directory", async () => {
        // the worktree list marks other folders' pins; only its OWN unlisted
        // pins send the lookup round the projects root (and may drop them)
        seedConversation('conv-a', folder);
        const wt = worktree();
        seedConversation('wt-own', wt);
        const pins = memoryPins([{ folder, nativeId: 'nowhere', pinnedAt: 1 }]);
        const h = harness(caps(), folder, { conversationPins: pins });
        const a = (await h.call('transcripts:history', { scope: 'folder', folder: wt })) as Marked;
        expect(a.rows.map((r) => r.nativeId)).toEqual(['wt-own']);
        await new Promise((r) => setTimeout(r, 50));
        expect(pins.dropped).toEqual([]);
      });
    });

    it('a pin with no transcript anywhere is not listed, and goes quietly (issue 1748)', async () => {
      // the file is nowhere: nothing to list, and the pin goes quietly
      seedConversation('conv-a', folder);
      const pins = memoryPins([{ folder, nativeId: 'nowhere', pinnedAt: 1 }]);
      const h = harness(caps(), folder, { conversationPins: pins });
      const a = (await h.call('transcripts:history', { scope: 'folder', folder })) as Rows;
      expect(a.rows.map((r) => r.nativeId)).toEqual(['conv-a']);
      await vi.waitFor(() => expect(pins.dropped).toEqual(['nowhere']));
    });

    it('a pin the list left out on purpose (#1487 sibling) does not come back through the lookup (issue 1748)', async () => {
      // `my_app` and `my-app` share one transcript directory; a row that SAYS it
      // ran in the sibling is not this folder's, pinned or not
      const mine = path.join(folder, 'my_app');
      const sibling = path.join(folder, 'my-app');
      seedConversation('conv-a', mine);
      seedConversation('sib-one', sibling);
      const pins = memoryPins([{ folder: mine, nativeId: 'sib-one', pinnedAt: 1 }]);
      const h = harness(caps(), folder, { conversationPins: pins });
      const a = (await h.call('transcripts:history', { scope: 'folder', folder: mine })) as Rows;
      expect(a.rows.map((r) => r.nativeId)).toEqual(['conv-a']);
      await new Promise((r) => setTimeout(r, 50));
      expect(pins.dropped).toEqual([]);
    });

    it('a lookup that runs past the budget costs the moved rows, never the list (issue 1748)', async () => {
      seedConversation('conv-a', folder);
      const pins = memoryPins([{ folder, nativeId: 'somewhere', pinnedAt: 1 }]);
      const h = harness(caps(), folder, { conversationPins: pins });
      // the sweep's directory listing never answers
      const readdir = vi.spyOn(fs.promises, 'readdir').mockReturnValue(new Promise(() => {}) as never);
      try {
        const started = Date.now();
        const a = (await h.call('transcripts:history', { scope: 'folder', folder })) as Rows;
        expect(a.status).toBe('ok');
        expect(a.rows.map((r) => r.nativeId)).toEqual(['conv-a']);
        // one budget (1.5 s), not open-ended
        expect(Date.now() - started).toBeLessThan(4_000);
        expect(pins.dropped).toEqual([]);
      } finally {
        readdir.mockRestore();
      }
    }, 10_000);

    it('a store that throws costs the Pinned marks, never the list (P6)', async () => {
      seedConversation('conv-a', folder);
      const h = harness(caps(), folder, {
        conversationPins: {
          list: () => {
            throw new Error('store broke');
          },
          set: () => false,
          drop: () => 0,
        },
      });
      const a = (await h.call('transcripts:history', { scope: 'folder', folder })) as Rows;
      expect(a.status).toBe('ok');
      expect(a.rows.map((r) => r.nativeId)).toEqual(['conv-a']);
    });

    it('transcripts:pin pins and unpins, and answers whether it is now as asked', () => {
      const pins = memoryPins();
      const h = harness(caps(), folder, { conversationPins: pins });
      expect(h.call('transcripts:pin', { folder, nativeId: 'conv-a', pinned: true })).toBe(true);
      expect(pins.list(folder).map((p) => p.nativeId)).toEqual(['conv-a']);
      // pinning it again is still "as asked"
      expect(h.call('transcripts:pin', { folder, nativeId: 'conv-a', pinned: true })).toBe(true);
      // unpin needs no folder: it comes out of every one
      expect(h.call('transcripts:pin', { nativeId: 'conv-a', pinned: false })).toBe(true);
      expect(pins.list()).toEqual([]);
    });

    it('transcripts:pin refuses at the boundary: a non-id, a non-boolean, a pin with no folder', () => {
      const pins = memoryPins();
      const h = harness(caps(), folder, { conversationPins: pins });
      expect(h.call('transcripts:pin', { folder, nativeId: '--help', pinned: true })).toBeNull();
      expect(h.call('transcripts:pin', { folder, nativeId: 'conv-a', pinned: 'yes' })).toBeNull();
      expect(h.call('transcripts:pin', { nativeId: 'conv-a', pinned: true })).toBeNull();
      expect(h.call('transcripts:pin', { folder: 'x'.repeat(5000), nativeId: 'conv-a', pinned: true })).toBeNull();
      expect(h.call('transcripts:pin', null)).toBeNull();
      expect(pins.list()).toEqual([]);
    });

    it('transcripts:pin with no store wired is a refusal, and a store that throws is a plain no', () => {
      expect(harness(caps(), folder).call('transcripts:pin', { folder, nativeId: 'conv-a', pinned: true })).toBeNull();
      const h = harness(caps(), folder, {
        conversationPins: {
          list: () => [],
          set: () => {
            throw new Error('disk full');
          },
          drop: () => 0,
        },
      });
      expect(h.call('transcripts:pin', { folder, nativeId: 'conv-a', pinned: true })).toBe(false);
    });
  });

  // Issue 2148: sessions that are opened again with nobody looking
  it('sessions:create says when a held start has been answered, whatever came of it (issue 2254)', async () => {
    const answered: string[] = [];
    const startedSessions = {
      peek: () => undefined,
      claim: () => undefined,
      began: () => undefined,
      statusChanged: () => undefined,
      ended: () => undefined,
      startAnswered: (id: string) => void answered.push(id),
    };
    const h = harness(caps(), folder, { startedSessions });
    const ask = (startId: unknown, over: object = {}): unknown => h.call('sessions:create', { cardId: 'card-1', folder, title: 't', startId, ...over });
    await ask('a');
    expect(answered).toEqual(['a']);
    // refused
    await ask('b', { cardId: 'card-2', onlyResume: true });
    expect(answered).toEqual(['a', 'b']);
    // no folder at all, or one that is not there: whatever it answers or throws
    for (const [id, over] of [['c', { cardId: 'card-3', folder: undefined }], ['d', { cardId: 'card-4', folder: path.join(folder, 'gone') }]] as const) {
      try {
        await ask(id, over);
      } catch {
        // said to the window; what counts here is the line below
      }
    }
    expect(answered).toEqual(['a', 'b', 'c', 'd']);
    await ask(undefined, { cardId: 'card-5' });
    await ask(7, { cardId: 'card-6' });
    expect(answered).toHaveLength(4);
  });

  describe('sessions:create for a card main wants back', () => {
    const opened: unknown[][] = [];
    const startedSessions = {
      peek: () => undefined,
      claim: () => undefined,
      began: () => undefined,
      statusChanged: () => undefined,
      ended: () => undefined,
      opened: (...a: unknown[]) => void opened.push(a),
    };

    it('only in its own conversation: refused, and nothing is spawned, when there is none', () => {
      opened.length = 0;
      const h = harness(caps(), folder, { startedSessions });
      expect(h.call('sessions:create', { cardId: 'card-1', folder, title: 't', onlyResume: true })).toBeNull();
      expect(h.created).toHaveLength(0);
      expect(opened).toEqual([]);
      // the same card, opened by a person, starts afresh as it always has
      const rec = h.call('sessions:create', { cardId: 'card-1', folder, title: 't' }) as { id: string };
      expect(opened).toEqual([['card-1', rec.id, false]]);
    });

    it('its conversation is there: opened in it, and that is said', () => {
      opened.length = 0;
      seedConversation('mine-1', folder);
      const h = harness(caps(), folder, { startedSessions });
      const rec = h.call('sessions:create', {
        cardId: 'card-1',
        folder,
        title: 't',
        resumeConversationId: 'mine-1',
        onlyResume: true,
      }) as { id: string };
      expect(h.created[0].resumeSessionId).toBe('mine-1');
      expect(opened).toEqual([['card-1', rec.id, true]]);
      // a second ask finds it running: no second process
      h.call('sessions:create', { cardId: 'card-1', folder, title: 't', onlyResume: true });
      expect(h.created).toHaveLength(1);
      expect(opened).toHaveLength(1);
    });

    it('a worker session with a start command (issue 2145): its instructions go in again, and the command does not', async () => {
      seedConversation('mine-1', folder);
      const h = harness(caps(), folder, {
        startedSessions,
        prior: {
          id: 'card-1',
          identity: { folder, title: 't', providerId: 'claude-code', nativeSessionId: 'mine-1' },
          standing: 'Report back.',
        } as unknown as PersistedSession,
      });
      h.call('sessions:create', { cardId: 'card-1', folder, title: 't', resumeConversationId: 'mine-1', onlyResume: true });
      expect(h.created[0]).toMatchObject({ appendSystemPrompt: 'Report back.', resumeSessionId: 'mine-1' });
      expect(h.upserted[0]?.standing).toBe('Report back.');
      await Promise.resolve();
      expect(h.submitted).toEqual([]);
    });
  });

  describe('sessions:create with a picked conversation', () => {
    it('resumes the conversation the user chose', () => {
      seedConversation('picked-1', folder);
      const h = harness(caps(), folder);
      h.call('sessions:create', {
        cardId: 'card-1',
        folder,
        title: 't',
        resumeConversationId: 'picked-1',
      });
      expect(h.created[0].resumeSessionId).toBe('picked-1');
    });

    it('refuses an id that is not shaped like a conversation, and spawns nothing', () => {
      // §5.29 at the boundary: the id is interpolated into a path downstream.
      const h = harness(caps(), folder);
      expect(
        h.call('sessions:create', {
          cardId: 'card-1',
          folder,
          title: 't',
          resumeConversationId: '../../etc/passwd',
        })
      ).toBeNull();
      expect(h.created).toHaveLength(0);
    });

    it('refuses a conversation that is NOT on disk instead of starting a fresh one', () => {
      // The one deliberate non-fail-open: an empty new session in the right
      // folder is indistinguishable from the app having wiped the conversation.
      const h = harness(caps(), folder);
      expect(
        h.call('sessions:create', {
          cardId: 'card-1',
          folder,
          title: 't',
          resumeConversationId: 'never-existed',
        })
      ).toBeNull();
      expect(h.created).toHaveLength(0);
    });

    it('refuses a conversation another card already holds', () => {
      // Plain `--resume` APPENDS rather than forking (measured 2026-08-15), so
      // two cards here means two cards writing one transcript. #539 fenced the
      // repair sweep against this state; the picker is a second door into it.
      seedConversation('taken', folder);
      const h = harness(caps(), folder, {
        otherCards: [priorCard({ folder, id: 'card-2', nativeSessionId: 'taken' })],
      });
      expect(
        h.call('sessions:create', {
          cardId: 'card-1',
          folder,
          title: 't',
          resumeConversationId: 'taken',
        })
      ).toBeNull();
      expect(h.created).toHaveLength(0);
    });

    it('leaves an ordinary create exactly as it was', () => {
      // The whole feature is additive: a card that names no conversation takes
      // the pre-E20 path, byte for byte.
      const h = harness(caps(), folder);
      h.call('sessions:create', { cardId: 'card-1', folder, title: 't' });
      expect(h.created).toHaveLength(1);
      expect(h.created[0].resumeSessionId).toBeUndefined();
    });
  });

  // #1090 — §5.33 as amended 2026-10-04: a pick made from a CARD'S history
  // opens the conversation in that card. The owner found himself in a second
  // session he had not asked for; this is the channel that stops that.
  describe('sessions:switchConversation — a pick opens IN the card', () => {
    const own = (over: Partial<PersistedSession> = {}): PersistedSession =>
      priorCard({ folder, nativeSessionId: 'mine', nativeSessionLineage: ['older'], ...over });
    const move = (h: ReturnType<typeof harness>, conversationId: unknown, cardId: unknown = 'card-1') =>
      h.call('sessions:switchConversation', { cardId, conversationId });

    it('moves the card, ends its session, and the next start resumes the pick', () => {
      seedConversation('mine', folder);
      seedConversation('other', folder);
      const h = harness(caps(), folder, { prior: own(), status: 'idle' });
      h.call('sessions:create', { cardId: 'card-1', folder, title: 't' });
      expect(h.created[0].resumeSessionId).toBe('mine');

      expect(move(h, 'other')).toEqual({ ok: true, changed: true });
      // the session that was running is gone…
      expect(h.removed).toHaveLength(1);
      // …the card now points at the pick, and at NOTHING else: the conversation
      // it left is free to be picked again rather than claimed as an ancestor
      const card = h.cards.find((c) => c.id === 'card-1');
      expect(card?.nativeSessionId).toBe('other');
      expect(card?.nativeSessionLineage).toBeUndefined();

      // the renderer re-arms the card; that start is an ordinary resume
      h.call('sessions:create', { cardId: 'card-1', folder, title: 't' });
      expect(h.created[1].resumeSessionId).toBe('other');
    });

    it('a LATE word from the session it ended cannot move the card back', () => {
      // The property the whole design rests on. The old session is killed, and
      // a kill is not instant: its id announcement or a snapshot can still be
      // in flight. If either could write the card, the pick would be demoted to
      // an ancestor and the next start would reopen the conversation it left.
      seedConversation('mine', folder);
      seedConversation('other', folder);
      const h = harness(caps(), folder, { prior: own(), status: 'idle' });
      const rec = h.call('sessions:create', { cardId: 'card-1', folder, title: 't' }) as { id: string };
      expect(move(h, 'other')).toEqual({ ok: true, changed: true });

      h.fireNativeId(rec.id, 'mine');
      h.fireSnapshot({ sessionId: rec.id, title: 'A label about the old conversation' });

      const card = h.cards.find((c) => c.id === 'card-1');
      expect(card?.nativeSessionId).toBe('other');
      expect(card?.nativeSessionLineage).toBeUndefined();
      expect(card?.taskLabel ?? '').toBe('');
    });

    it('lets go of the numbers and of a ceded copy of the pick, and keeps a label the user typed', () => {
      seedConversation('other', folder);
      const h = harness(caps(), folder, {
        prior: own({
          cededNativeIds: ['other', 'given-away'],
          taskLabel: 'mine, typed',
          labelSource: 'user',
          usage: { input: 9, output: 9, cacheRead: 0, cacheCreate: 0 },
        }),
      });
      expect(move(h, 'other')).toEqual({ ok: true, changed: true });
      const card = h.cards.find((c) => c.id === 'card-1');
      expect(card?.cededNativeIds).toEqual(['given-away']);
      expect(card?.usage).toBeUndefined();
      expect(card?.taskLabel).toBe('mine, typed');
    });

    it('the conversation it left can be picked again — the way back works', async () => {
      seedConversation('mine', folder);
      seedConversation('other', folder);
      const h = harness(caps(), folder, { prior: own() });
      move(h, 'other');
      const a = (await h.call('transcripts:history', { scope: 'folder', folder })) as {
        rows: { nativeId: string; claimed: boolean }[];
      };
      expect(a.rows.find((r) => r.nativeId === 'mine')?.claimed).toBe(false);
      expect(a.rows.find((r) => r.nativeId === 'other')?.claimed).toBe(true);
      expect(move(h, 'mine')).toEqual({ ok: true, changed: true });
    });

    it("…and the ASKING card's history says which row is the way back, first (#1550)", async () => {
      seedConversation('mine', folder);
      seedConversation('other', folder);
      const h = harness(caps(), folder, { prior: own() });
      move(h, 'other');
      expect(h.cards.find((c) => c.id === 'card-1')?.leftNativeId).toBe('mine');
      type Rows = { rows: { nativeId: string; here?: string }[] };
      const asked = (await h.call('transcripts:history', { scope: 'folder', folder, cardId: 'card-1' })) as Rows;
      expect(asked.rows[0]).toEqual(expect.objectContaining({ nativeId: 'mine', here: 'left' }));
      expect(asked.rows.find((r) => r.nativeId === 'other')?.here).toBe('current');
      // no card named, or one that does not exist: no marks
      for (const cardId of [undefined, 'no-such-card', 42]) {
        const plain = (await h.call('transcripts:history', { scope: 'folder', folder, cardId })) as Rows;
        expect(plain.rows.every((r) => r.here === undefined)).toBe(true);
      }
      // ping-pong: going back makes the other one the way back
      move(h, 'mine');
      expect(h.cards.find((c) => c.id === 'card-1')?.leftNativeId).toBe('other');
      const back = (await h.call('transcripts:history', { scope: 'folder', folder, cardId: 'card-1' })) as Rows;
      expect(back.rows[0]).toEqual(expect.objectContaining({ nativeId: 'other', here: 'left' }));
      expect(back.rows.find((r) => r.nativeId === 'mine')?.here).toBe('current');
    });

    it('a card on ANOTHER AI than the list is read from gets no marks (#1550)', async () => {
      // The list is the default provider's; a card on another AI has none of its
      // own conversations in it, so a mark could only point at the wrong one.
      seedConversation('mine', folder);
      const h = harness(caps(), folder, {
        prior: own({ leftNativeId: 'mine', identity: { ...own().identity, providerId: 'codex' } }),
      });
      const a = (await h.call('transcripts:history', { scope: 'folder', folder, cardId: 'card-1' })) as {
        rows: { here?: string }[];
      };
      expect(a.rows.length).toBeGreaterThan(0);
      expect(a.rows.every((r) => r.here === undefined)).toBe(true);
    });

    it('a hand-edited `leftNativeId` that is not a conversation id marks nothing (#1550)', async () => {
      seedConversation('mine', folder);
      const h = harness(caps(), folder, { prior: own({ leftNativeId: '../../etc/passwd' }) });
      const a = (await h.call('transcripts:history', { scope: 'folder', folder, cardId: 'card-1' })) as {
        rows: { nativeId: string; here?: string }[];
      };
      expect(a.rows.map((r) => [r.nativeId, r.here])).toEqual([['mine', 'current']]);
    });

    it('picking the conversation the card is already in changes nothing', () => {
      seedConversation('mine', folder);
      const h = harness(caps(), folder, { prior: own(), status: 'idle' });
      h.call('sessions:create', { cardId: 'card-1', folder, title: 't' });
      expect(move(h, 'mine')).toEqual({ ok: true, changed: false });
      expect(h.removed).toHaveLength(0);
    });

    // EVERY REFUSAL LEAVES THE CARD AND ITS SESSION EXACTLY AS THEY WERE.
    const untouched = (h: ReturnType<typeof harness>): void => {
      expect(h.removed).toHaveLength(0);
      expect(h.cards.find((c) => c.id === 'card-1')?.nativeSessionId).toBe('mine');
    };

    for (const [status, busy] of [
      ['working', 'working'],
      ['needs-permission', 'waiting'],
      ['needs-input', 'waiting'],
    ]) {
      it(`refuses while the session is ${status}, says what it is in the middle of, and interrupts nothing`, () => {
        seedConversation('other', folder);
        const h = harness(caps(), folder, { prior: own(), status });
        h.call('sessions:create', { cardId: 'card-1', folder, title: 't' });
        expect(move(h, 'other')).toEqual({ ok: false, reason: 'busy', busy });
        untouched(h);
      });

      // #1127: the user was asked, and said to stop it.
      it(`with the user's yes, stops a session that is ${status} and opens the pick`, () => {
        seedConversation('other', folder);
        const h = harness(caps(), folder, { prior: own(), status });
        h.call('sessions:create', { cardId: 'card-1', folder, title: 't' });
        expect(
          h.call('sessions:switchConversation', { cardId: 'card-1', conversationId: 'other', stopFirst: true })
        ).toEqual({ ok: true, changed: true });
        expect(h.removed).toHaveLength(1);
        expect(h.cards.find((c) => c.id === 'card-1')?.nativeSessionId).toBe('other');
      });
    }

    it('takes the yes only as `true` — a truthy something else does not stop a working session', () => {
      seedConversation('other', folder);
      const h = harness(caps(), folder, { prior: own(), status: 'working' });
      h.call('sessions:create', { cardId: 'card-1', folder, title: 't' });
      for (const notYes of ['true', 1, {}, 'yes']) {
        expect(
          h.call('sessions:switchConversation', { cardId: 'card-1', conversationId: 'other', stopFirst: notYes })
        ).toEqual({ ok: false, reason: 'busy', busy: 'working' });
      }
      untouched(h);
    });

    it('⚠️ the yes lifts ONLY the busy refusal: a pick that cannot be opened still costs the session nothing', () => {
      // The user agreed to give up the work in flight FOR that conversation. If
      // another card took it in the meantime, or it is not there, stopping the
      // session anyway would throw the work away and open nothing.
      seedConversation('taken', folder);
      const h = harness(caps(), folder, {
        prior: own(),
        status: 'working',
        otherCards: [priorCard({ folder, id: 'card-2', nativeSessionId: 'taken' })],
      });
      h.call('sessions:create', { cardId: 'card-1', folder, title: 't' });
      const stop = (conversationId: string) =>
        h.call('sessions:switchConversation', { cardId: 'card-1', conversationId, stopFirst: true });
      expect(stop('taken')).toEqual({ ok: false, reason: 'held' });
      expect(stop('never-existed')).toEqual({ ok: false, reason: 'unavailable' });
      expect(stop('../../etc/passwd')).toEqual({ ok: false, reason: 'bad-request' });
      untouched(h);
    });

    it('the yes does not stop a working session to "open" the conversation it is already in', () => {
      seedConversation('mine', folder);
      const h = harness(caps(), folder, { prior: own(), status: 'working' });
      h.call('sessions:create', { cardId: 'card-1', folder, title: 't' });
      expect(
        h.call('sessions:switchConversation', { cardId: 'card-1', conversationId: 'mine', stopFirst: true })
      ).toEqual({ ok: true, changed: false });
      untouched(h);
    });

    it('refuses a conversation another card holds', () => {
      seedConversation('taken', folder);
      const h = harness(caps(), folder, {
        prior: own(),
        otherCards: [priorCard({ folder, id: 'card-2', nativeSessionId: 'taken' })],
      });
      expect(move(h, 'taken')).toEqual({ ok: false, reason: 'held' });
      untouched(h);
    });

    it('refuses a conversation that is not on disk in THIS card\'s folder', () => {
      // …which is also what a pick from another project is: a card is bound to
      // its folder, so the renderer opens those in a card of their own.
      seedConversation('elsewhere', path.join(folder, 'another-project'));
      const h = harness(caps(), folder, { prior: own() });
      expect(move(h, 'never-existed')).toEqual({ ok: false, reason: 'unavailable' });
      expect(move(h, 'elsewhere')).toEqual({ ok: false, reason: 'unavailable' });
      untouched(h);
    });

    it('refuses an id that is not shaped like one, a card it does not know, and junk', () => {
      const h = harness(caps(), folder, { prior: own() });
      expect(move(h, '../../etc/passwd')).toEqual({ ok: false, reason: 'bad-request' });
      expect(move(h, 42)).toEqual({ ok: false, reason: 'bad-request' });
      expect(move(h, 'other', 'no-such-card')).toEqual({ ok: false, reason: 'no-card' });
      expect(h.call('sessions:switchConversation', undefined)).toEqual({ ok: false, reason: 'bad-request' });
      untouched(h);
    });

    it('a provider that cannot resume cannot honour it, and one that throws is a refusal', () => {
      const none = harness({}, folder, { prior: own() });
      expect(move(none, 'other')).toEqual({ ok: false, reason: 'unavailable' });
      const throwing = harness(
        { resume: { canResume: () => { throw new Error('boom'); } } },
        folder,
        { prior: own() }
      );
      expect(move(throwing, 'other')).toEqual({ ok: false, reason: 'unavailable' });
    });

    it('create still will not move a card that has a conversation — only this channel does', () => {
      // The fence in `start-plan.ts` stands: a `resumeConversationId` on an
      // existing card is ignored, so no start can move a card as a side effect.
      seedConversation('mine', folder);
      seedConversation('other', folder);
      const h = harness(caps(), folder, { prior: own() });
      h.call('sessions:create', { cardId: 'card-1', folder, title: 't', resumeConversationId: 'other' });
      expect(h.created[0].resumeSessionId).toBe('mine');
    });
  });
});

describe('registerSessionIpc — the name a new session gets (#1282)', () => {
  let folder: string;
  tempDirEach('sb-ipc-title-', (d) => (folder = d));
  const saved = (title: string, id: string): PersistedSession =>
    ({ ...priorCard({ folder, id }), identity: { title, folder, providerId: 'generic' } });
  const savedEnv = process.env.SWITCHBOARD_NO_NAME_PROMPT;
  afterEach(() => {
    if (savedEnv === undefined) delete process.env.SWITCHBOARD_NO_NAME_PROMPT;
    else process.env.SWITCHBOARD_NO_NAME_PROMPT = savedEnv;
  });

  it('suggests the name as asked when nobody has it', () => {
    delete process.env.SWITCHBOARD_NO_NAME_PROMPT;
    const h = harness(undefined, folder, { otherCards: [saved('other', 'card-9')] });
    expect(h.call('sessions:suggestTitle', 'app')).toEqual({ title: 'app', ask: true });
  });

  it('a taken name — in any case — is suggested with the first free -N', () => {
    const h = harness(undefined, folder, {
      otherCards: [saved('APP', 'card-8'), saved('app-2', 'card-9')],
    });
    expect(h.call('sessions:suggestTitle', 'app')).toMatchObject({ title: 'app-3' });
    // trimmed on the way in: the dialog's own trim is not the only guard
    expect(h.call('sessions:suggestTitle', '  app  ')).toMatchObject({ title: 'app-3' });
  });

  it('the suggestion is EXACTLY what sessions:create then gives, and accepting it changes nothing', () => {
    const h = harness(undefined, folder, { otherCards: [saved('app', 'card-9')] });
    const { title } = h.call('sessions:suggestTitle', 'app') as { title: string };
    expect(title).toBe('app-2');
    const rec = h.call('sessions:create', { cardId: 'card-1', folder, title }) as {
      identity: { title: string };
    };
    expect(rec.identity.title).toBe('app-2');
  });

  it('sessions:create still de-dups a typed name that clashes', () => {
    const h = harness(undefined, folder, { otherCards: [saved('mine', 'card-9')] });
    const rec = h.call('sessions:create', { cardId: 'card-1', folder, title: 'Mine' }) as {
      identity: { title: string };
    };
    expect(rec.identity.title).toBe('Mine-2');
  });

  it('refuses a blank or non-string name rather than suggesting one', () => {
    const h = harness(undefined, folder);
    expect(h.call('sessions:suggestTitle', '   ')).toBeNull();
    expect(h.call('sessions:suggestTitle', 42)).toBeNull();
    expect(h.call('sessions:suggestTitle')).toBeNull();
  });

  it('says not to ask only under the test-harness escape hatch', () => {
    process.env.SWITCHBOARD_NO_NAME_PROMPT = '1';
    const h = harness(undefined, folder);
    expect(h.call('sessions:suggestTitle', 'app')).toEqual({ title: 'app', ask: false });
  });
});

describe('registerSessionIpc — provider capabilities (P2-E15-01)', () => {
  let folder: string;
  tempDirEach('sb-ipc-', (d) => (folder = d));

  it('a provider declaring ZERO capabilities spawns a PTY-only session', () => {
    const h = harness(undefined, folder);

    const rec = h.call('sessions:create', { cardId: 'card-1', folder, title: 'x' }) as {
      id: string;
    };

    // it still starts — degrading is not failing
    expect(rec.id).toBe('live-1');
    // no settings file: the manager is given nothing to build
    expect(h.created[0].settingsFor).toBeUndefined();
    // no hook token registered either — buildHookSettings is what registers it
    expect(h.buildHookSettings).not.toHaveBeenCalled();
    // and nothing to give back if the start throws (#470): the pair travels
    // together, so a provider without hooks offers neither half
    expect(h.created[0].releaseSettingsFor).toBeUndefined();
    // no transcript watch at all
    expect(h.watched).toHaveLength(0);
    // and no resume attempted
    expect(h.created[0].resumeSessionId).toBeUndefined();
  });

  it('a provider declaring transcripts is watched under ITS root, not ours', () => {
    const h = harness({ transcripts: { projectsRoot: () => '/somewhere/else' } }, folder);

    h.call('sessions:create', { cardId: 'card-1', folder, title: 'x' });

    // `deriveFeed: 'sidechains'` for every session since #977. P2-E18-10 moved
    // the Feed to typed messages for stream sessions; there is no other kind, so
    // the MAIN transcript is watched for usage, the native id and drift and never
    // for blocks, which would interleave with the ones already arriving. The
    // SUBAGENT files are the exception, because the stream does not carry them.
    //
    // `readTitle` rides along undefined: this adapter declares no `titles`
    // capability, so the watcher inspects no line for one (P2-E7-06).
    expect(h.watched).toEqual([
      {
        sessionId: 'live-1',
        projectsRoot: '/somewhere/else',
        deriveFeed: 'sidechains',
        readTitle: undefined,
      },
    ]);
    expect(h.buildHookSettings).not.toHaveBeenCalled(); // still no hooks
  });

  it('a provider declaring hooks gets the host wiring, shaped by the adapter', () => {
    const settingsFor = vi.fn((id: string, host: { buildHookSettings(i: string): unknown }) => ({
      wrapped: host.buildHookSettings(id),
    }));
    const h = harness({ hooks: { settingsFor } }, folder);

    h.call('sessions:create', { cardId: 'card-1', folder, title: 'x' });

    const build = h.created[0].settingsFor as (id: string) => unknown;
    expect(build).toBeTypeOf('function');
    // lazy: the session id does not exist until the manager mints it
    expect(h.buildHookSettings).not.toHaveBeenCalled();
    expect(build('live-1')).toEqual({ wrapped: { hooks: {} } });
    expect(settingsFor).toHaveBeenCalledOnce();
    expect(h.watched).toHaveLength(0); // still no transcripts

    // ...and the undo reaches the manager with it (#470), going straight to
    // the HOST — the adapter only ever shaped what the host had registered
    const release = h.created[0].releaseSettingsFor as (id: string) => void;
    expect(release).toBeTypeOf('function');
    release('live-1');
    expect(h.releaseHookSettings).toHaveBeenCalledExactlyOnceWith('live-1');
  });

  // ── THE TRUST PRE-WRITE IS GONE, AND THIS IS WHAT REPLACED ITS TESTS (#952) ──
  //
  // Two describes stood here, ten tests between them. The first covered the
  // provider's side (auto-trust on/off, a missing `trust` capability, a failure
  // reported rather than swallowed) and every case ran on the TERMINAL transport,
  // because since #397 that was the only one that pre-wrote trust at all. The
  // second was #397's own follow-up: the pre-write gated on the SPAWN transport,
  // with the env override and a card's own choice driving the gate.
  //
  // `ensureTrusted` wrote `hasTrustDialogAccepted: true` into the user's real
  // `~/.claude.json`, permanently, to pre-empt a question Claude Code only ever
  // asks in its TUI. There is no TUI, so there is no question, so there is
  // nothing to pre-empt — measured three times (#384 twice, and the #397 probe on
  // 2026-08-13 against claude 2.1.226: an untrusted folder in stream-json mode
  // runs, loads project settings, fires project hooks, and the CLI writes nothing
  // about the folder itself).
  //
  // WHAT IS WORTH PINNING NOW IS THE NEGATIVE, and it is worth pinning precisely
  // because it looks like a security regression and is not one: switchboard must
  // never write an acceptance into the user's config on their behalf. The old
  // suite proved that for Direct sessions; this proves it for all of them,
  // because all of them are Direct.
  describe('switchboard never pre-accepts a folder on the user\'s behalf (#397, #952)', () => {
    it('a spawn calls no trust capability, whatever auto-trust used to say', () => {
      const ensureTrusted = vi.fn(() => true);
      const h = harness({ trust: { ensureTrusted } }, folder, {});

      h.call('sessions:create', { cardId: 'card-1', folder, title: 'x' });

      expect(ensureTrusted).not.toHaveBeenCalled();
      expect(h.created[0].transport).toBe('stream');
    });

    it('a provider with NO trust capability still starts cleanly', () => {
      // the assumption that used to be unconditional, and still holds: a provider
      // that has never heard of `~/.claude.json` must not have it written for it
      const h = harness(undefined, folder, {});
      expect(() =>
        h.call('sessions:create', { cardId: 'card-1', folder, title: 'x' })
      ).not.toThrow();
      expect(h.created).toHaveLength(1);
    });
  });

  it('a refused transcripts root is reported against the CARD', () => {
    // a warning keyed by a live session id, in the transcripts log, is not
    // something anyone can connect to "the Session tab is empty"
    const h = harness({ transcripts: { projectsRoot: () => 'relative/path' } }, folder, {
      watchAccepts: false,
    });

    h.call('sessions:create', { cardId: 'card-1', folder, title: 'x' });

    expect(h.warn).toHaveBeenCalledWith('provider declares transcripts but the root was refused', {
      cardId: 'card-1',
      root: 'relative/path',
    });
  });

  it('a capability that throws LATER is still reported', () => {
    // buildSettings runs inside the session manager, after the create handler
    // has returned its plan — the failure has to reach a log from there
    const h = harness(
      {
        hooks: {
          settingsFor: () => {
            throw new Error('adapter is broken');
          },
        },
      },
      folder
    );

    h.call('sessions:create', { cardId: 'card-1', folder, title: 'x' });
    const build = h.created[0].settingsFor as (id: string) => unknown;
    expect(build('live-1')).toEqual({}); // degraded, not crashed

    expect(h.warn).toHaveBeenCalledWith(
      'session start degraded',
      expect.objectContaining({ cardId: 'card-1' })
    );
  });

  describe('a card that already exists', () => {
    it('keeps its own provider, and resumes when that provider says it can', () => {
      const h = harness(
        { resume: { canResume: () => true } },
        folder,
        {
          prior: priorCard({
            folder,
            identity: { title: 't', folder, providerId: 'codex' },
            nativeSessionId: 'native-7',
          }),
          registered: ['generic', 'codex'],
        }
      );

      h.call('sessions:create', { cardId: 'card-1', folder, title: 'x' });

      expect(h.created).toHaveLength(1);
      expect(h.created[0].identity.providerId).toBe('codex');
      // and the capabilities consulted were ITS provider's, not the default's
      expect(h.askedFor).toEqual(['codex']);
      expect(h.created[0].resumeSessionId).toBe('native-7');
      expect(h.upserted[0].nativeSessionId).toBe('native-7');
    });

    // #1317: an ACP agent forgets model and effort on `session/load`, so the
    // card keeps them and hands them back on a resume of THAT conversation.
    const onCodex = (over: Partial<PersistedSession> = {}) =>
      priorCard({ folder, identity: { title: 't', folder, providerId: 'codex' }, nativeSessionId: 'native-7', ...over });

    it('hands back the settings kept for the conversation it resumes (#1317)', () => {
      const h = harness({ resume: { canResume: () => true } }, folder, {
        prior: onCodex({ conversationSettings: { conversation: 'native-7', model: 'gpt-6-luna', effort: 'low' } }),
        registered: ['generic', 'codex'],
      });
      h.call('sessions:create', { cardId: 'card-1', folder, title: 'x' });
      expect(h.created[0].resumeSessionId).toBe('native-7');
      expect(h.created[0].resumeSettings).toEqual({ model: 'gpt-6-luna', effort: 'low' });
    });

    it("never hands one conversation's settings to another (#1317)", () => {
      const h = harness({ resume: { canResume: () => true } }, folder, {
        prior: onCodex({ conversationSettings: { conversation: 'native-OLD', model: 'gpt-6-luna' } }),
        registered: ['generic', 'codex'],
      });
      h.call('sessions:create', { cardId: 'card-1', folder, title: 'x' });
      expect(h.created[0].resumeSessionId).toBe('native-7');
      expect(h.created[0].resumeSettings).toBeUndefined();
    });

    it('keeps what the engine asks it to keep, tagged with the conversation (#1317)', () => {
      const h = harness({ resume: { canResume: () => true } }, folder, {
        prior: onCodex(),
        registered: ['generic', 'codex'],
      });
      h.call('sessions:create', { cardId: 'card-1', folder, title: 'x' });
      h.fireEngineEvent('live-1', { type: 'settings', conversation: 'native-7', model: 'gpt-6-luna', effort: 'low' });
      expect(h.upserted.at(-1)?.conversationSettings).toEqual({ conversation: 'native-7', model: 'gpt-6-luna', effort: 'low' });
      // a late event for a conversation the card is no longer on keeps nothing
      const n = h.upserted.length;
      h.fireEngineEvent('live-1', { type: 'settings', conversation: 'native-OTHER', model: 'm' });
      expect(h.upserted).toHaveLength(n);
      // a session no card holds keeps nothing
      h.fireEngineEvent('live-unknown', { type: 'settings', conversation: 'x', model: 'm' });
      expect(h.upserted).toHaveLength(n);
    });

    it('declining a resume starts fresh but KEEPS the id (#484)', () => {
      // This test used to assert the opposite — "declining a resume CLEARS the
      // stale id rather than persisting it again" — and that assertion was the
      // data loss. It read a declined resume as proof the conversation was
      // gone, when the two ways a decline actually happens are (a) the id is a
      // fork the CLI has not written a file for yet and (b) the lookup failed
      // for a moment. Both left the card with `undefined` and no way back to a
      // transcript still sitting on disk.
      //
      // The worry behind it was real: keeping the id makes every future start
      // retry a conversation that may not be there. That retry costs one
      // `statSync`, and it is what lets a fork that materializes later be found.
      const h = harness({ resume: { canResume: () => false } }, folder, {
        prior: priorCard({ folder, nativeSessionId: 'stale-id' }),
      });

      h.call('sessions:create', { cardId: 'card-1', folder, title: 'x' });

      expect(h.created[0].resumeSessionId).toBeUndefined(); // no --resume, as before
      expect(h.upserted[0].nativeSessionId).toBe('stale-id'); // but the link survives
    });

    it('whose provider is GONE falls back to the default instead of bricking', () => {
      // spawning resolves the adapter and throws when it is missing, so a card
      // persisted under a since-removed adapter could never start again
      const h = harness(undefined, folder, {
        prior: priorCard({
          folder,
          identity: { title: 't', folder, providerId: 'codex' },
          nativeSessionId: 'native-7',
        }),
        registered: ['generic'],
      });

      h.call('sessions:create', { cardId: 'card-1', folder, title: 'x' });

      expect(h.created[0].identity.providerId).toBe('generic');
      // the DEFAULT provider's capabilities decide, not the dead one's
      expect(h.askedFor).toEqual(['generic']);
      expect(h.warn).toHaveBeenCalledWith(
        'session start degraded',
        expect.objectContaining({ cardId: 'card-1' })
      );
    });

    it('with an empty provider id falls back too', () => {
      const h = harness(undefined, folder, {
        prior: priorCard({ folder, identity: { title: 't', folder, providerId: '' } }),
      });

      h.call('sessions:create', { cardId: 'card-1', folder, title: 'x' });

      expect(h.created[0].identity.providerId).toBe('generic');
    });
  });
});

// ---------------------------------------------------------------------------
// P2-E18-08b — the per-card transport setting — DELETED WITH THE CHANNEL (#952)
//
// Ten tests on `sessions:setTransport`: storing a choice, switching back,
// accepting while a session is live and reporting the change as PENDING, a
// crashed session not being something to be pending on, the `cardsChanged`
// announcement, silence on a refusal, and the two validation refusals.
//
// The interesting half was always the ACCEPTANCE, not a refusal: a running CLI
// cannot change how we talk to it, so the first version refused while a session
// was live — and Dan hit two problems within minutes, because it contradicted
// the control directly above it in the same menu and said "stop this session
// first" when a live session has no stop control at all. The rule that replaced
// it is alive and still applies to autonomy: **accept, apply on the next spawn,
// and SAY the change is pending** — never refuse a setting because a process is
// already running.
//
// #873 removed the menu item, #952 removed the other value it could hold, and
// `sessions/ipc.ts` keeps the two design notes worth keeping where the handler
// used to be.

// P2 #153 follow-up — starting a session must not FORGET the card.
//
// The create-time upsert rebuilt the record field by field, so every
// PersistedSession field added later had to be remembered there. `transport`
// was not, and it was therefore wiped on EVERY session start — including the
// one at app launch, which is why Direct mode could not survive a relaunch.
//
// These tests are about the CLASS, not the one field: they assert that starting
// a session preserves what the card already knew.
describe('starting a session preserves the card (#153 follow-up)', () => {
  const CARD = 'card-1';
  let dir: string;
  tempDirEach('sb-keep-', (d) => (dir = d));
  const { start } = cardHelpers(() => dir, CARD);

  function priorWith(over: Partial<PersistedSession>): PersistedSession {
    return {
      id: CARD,
      identity: { title: 't', folder: dir, providerId: 'generic' },
      layoutSlot: 3,
      suspendedAt: '2026-01-01T00:00:00.000Z',
      ...over,
    };
  }

  // ⚠️ THIS PINS A SHAPE NOW, NOT A VALUE, AND IT IS WEAKER FOR IT (#952).
  //
  // It used `'pty'` deliberately: Direct being the default meant a card storing
  // `'stream'` would spawn on `'stream'` even if the field were dropped on the
  // way, so the second assertion — the one about the spawn — would have passed on
  // the very bug this test exists for. `'pty'` was the value no default could
  // supply, and `TransportKind` no longer has one.
  //
  // What is still worth asserting is that the field is RE-SAVED across a start
  // rather than quietly dropped from the record. The spawn half is covered by the
  // unimplemented-kind test further up, which cannot pass on a dropped field.
  it('keeps the transport across a session start — the relaunch case', async () => {
    const h = harness(undefined, dir, { prior: priorWith({ transport: 'stream' }) });

    await start(h);

    expect(h.upserted.at(-1)?.transport).toBe('stream');
  });

  it('keeps usage, model, task label and group membership too', async () => {
    const h = harness(undefined, dir, {
      prior: priorWith({
        // `thinking` included (#789): optional on the persisted type, so an
        // explicit four-field copy would drop it and no type check would object
        usage: { input: 1, output: 2, cacheRead: 3, cacheCreate: 4, thinking: 1 },
        model: 'claude-x',
        taskLabel: 'refactor the thing',
        groupId: 'group-9',
      }),
    });

    await start(h);

    const saved = h.upserted.at(-1)!;
    expect(saved.usage).toEqual({ input: 1, output: 2, cacheRead: 3, cacheCreate: 4, thinking: 1 });
    expect(saved.model).toBe('claude-x');
    expect(saved.taskLabel).toBe('refactor the thing');
    expect(saved.groupId).toBe('group-9');
    expect(saved.layoutSlot).toBe(3);
  });

  // This used to be the ONE field a start deliberately replaced — "a stale
  // conversation id we just declined to resume must not be carried forward" —
  // and #484 showed that clearing it was the loss, not the hygiene. A provider
  // with no `resume` capability at all plans no resume, which is exactly the
  // shape that used to wipe a working card the day an adapter stopped declaring
  // one. Nothing about this start is evidence the conversation is gone.
  it('keeps the native session id even when nothing planned a resume (#484)', async () => {
    const h = harness(undefined, dir, {
      prior: priorWith({ nativeSessionId: 'old-conversation' }),
    });

    await start(h);

    expect(h.upserted.at(-1)?.nativeSessionId).toBe('old-conversation');
  });

  it('a brand-new card with no prior still saves cleanly', async () => {
    const h = harness(undefined, dir, {});

    await start(h, 'fresh');

    const saved = h.upserted.at(-1)!;
    expect(saved.id).toBe('fresh');
    expect(saved.transport).toBeUndefined();
    expect(saved.layoutSlot).toBe(0);
  });
});

// P2-E11-07 — where the composer's `@` popup list comes from.
//
// Through the REAL handler, because the item's rule is a wiring rule: the
// composer must be handed `summariesFrom` — the same derivation the bus's
// `list_sessions` answers from — and not the raw live records `sessions:list`
// returns. A handler that returned `manager.list()` would compile (the broker is
// loosely typed) and render nothing but `undefined` names in the popup.
describe('registerSessionIpc — @ session summaries (P2-E11-07)', () => {
  let dir: string;
  tempDirEach('sb-summaries-', (d) => (dir = d));

  it('answers with SUMMARIES, not raw records — name from the card title, exited from the exit code', async () => {
    const h = harness(undefined, dir, {
      liveIds: ['live-1', 'live-2'],
      exitCodes: { 'live-2': 0 },
    });

    const rows = (await h.call('sessions:summaries')) as Array<Record<string, unknown>>;

    expect(rows.map((r) => [r.id, r.name, r.exited])).toEqual([
      ['live-1', 't', false],
      ['live-2', 't', true],
    ]);
    for (const r of rows) {
      // A raw record carries these; a summary never does.
      expect(Object.prototype.hasOwnProperty.call(r, 'identity')).toBe(false);
      expect(Object.prototype.hasOwnProperty.call(r, 'exitCode')).toBe(false);
      // The harness record has no colour, so the optional field stays ABSENT.
      expect(Object.prototype.hasOwnProperty.call(r, 'accentColor')).toBe(false);
    }
  });

  it('is a READ channel — pinned, because nothing else would notice it becoming a write', () => {
    // The popup only reads, and a renderer holding `sessions.read` alone must be
    // able to use it. The broker's own tests check a channel is DECLARED, not
    // which capability it names — so this is pinned against the declaration,
    // the way `permission-toast.test.ts` pins `sessions:revealCard`.
    const caps = fs.readFileSync(path.join(__dirname, '../../shared/ipc/capabilities.ts'), 'utf8');
    expect(caps).toContain("'sessions:summaries': 'sessions.read'");
  });

  it('resolveMentions (P2-E11-08) hands the resolver the draft and the OWN session id, and answers with its result', () => {
    const seen: unknown[][] = [];
    const h = harness(undefined, dir, {
      resolveMentions: (text, own) => {
        seen.push([text, own]);
        return { ok: false, refusals: ['"X" is ambiguous'] };
      },
    });
    expect(h.call('sessions:resolveMentions', 'live-b', 'ask @X')).toEqual({ ok: false, refusals: ['"X" is ambiguous'] });
    expect(seen).toEqual([['ask @X', 'live-b']]);
  });

  it('resolveMentions with no resolver wired answers the draft EXACTLY as typed', () => {
    const h = harness(undefined, dir);
    expect(h.call('sessions:resolveMentions', 'live-b', 'ask @X')).toEqual({ ok: true, prompt: 'ask @X' });
  });

  it('resolveMentions refuses a malformed call WITHOUT asking the resolver at all', () => {
    // Mutation survivor: with a resolver that throws, deleting the argument
    // check still answered `null` — by way of the catch, one layer too late.
    // What the boundary owes is that untrusted renderer input never reaches the
    // query core (§5.29), so the resolver's call log is the assertion.
    const calls: unknown[][] = [];
    const h = harness(undefined, dir, {
      resolveMentions: (text, own) => {
        calls.push([text, own]);
        return { ok: true, prompt: text };
      },
    });
    expect(h.call('sessions:resolveMentions', 42, 'ask @X')).toBeNull();
    expect(h.call('sessions:resolveMentions', 'live-b', undefined)).toBeNull();
    expect(h.call('sessions:resolveMentions', 'live-b', { text: 'ask @X' })).toBeNull();
    expect(h.call('sessions:resolveMentions')).toBeNull();
    expect(calls).toEqual([]);
  });

  it('resolveMentions turns a resolver THROW into null — never a rejected promise', () => {
    const h = harness(undefined, dir, {
      resolveMentions: () => {
        throw new Error('the query core blew up');
      },
    });
    expect(h.call('sessions:resolveMentions', 'live-b', 'ask @X')).toBeNull();
  });

  it('resolveMentions is gated on TRANSCRIPTS — it returns what another session said, not just its name', () => {
    const caps = fs.readFileSync(path.join(__dirname, '../../shared/ipc/capabilities.ts'), 'utf8');
    expect(caps).toContain("'sessions:resolveMentions': 'transcripts.read'");
  });

  // ── a session writing its own handoff (#1126) ────────────────────────────
  it('ONLY the handoff channel asks for a self-written handoff — the plain one never does', () => {
    // The whole reason there are two channels: the first READS, the second
    // starts a turn in other sessions. A flag leaking across would let a
    // surface that may only read transcripts spend another session's usage.
    const seen: Array<[string, unknown]> = [];
    const h = harness(undefined, dir, {
      resolveMentions: (text, _own, opts) => {
        seen.push([text, opts]);
        return { ok: true, prompt: text };
      },
    });
    h.call('sessions:resolveMentions', 'live-b', 'ask @X');
    h.call('sessions:resolveMentionsWithHandoff', 'live-b', 'ask @X');
    expect(seen).toEqual([
      ['ask @X', undefined],
      ['ask @X', { selfWritten: true }],
    ]);
  });

  it('the plain channel cannot be TALKED into it by an extra argument', () => {
    const seen: unknown[] = [];
    const h = harness(undefined, dir, {
      resolveMentions: (text, _own, opts) => {
        seen.push(opts);
        return { ok: true, prompt: text };
      },
    });
    h.call('sessions:resolveMentions', 'live-b', 'ask @X', { selfWritten: true });
    expect(seen).toEqual([undefined]);
  });

  it('the handoff channel refuses a malformed call without asking anybody, and turns a throw into null', () => {
    const calls: unknown[] = [];
    const h = harness(undefined, dir, {
      resolveMentions: (text) => {
        calls.push(text);
        return { ok: true, prompt: text };
      },
    });
    expect(h.call('sessions:resolveMentionsWithHandoff', 42, 'ask @X')).toBeNull();
    expect(h.call('sessions:resolveMentionsWithHandoff', 'live-b', undefined)).toBeNull();
    expect(calls).toEqual([]);

    const throwing = harness(undefined, dir, {
      resolveMentions: () => {
        throw new Error('the query core blew up');
      },
    });
    expect(throwing.call('sessions:resolveMentionsWithHandoff', 'live-b', 'ask @X')).toBeNull();
  });

  it('the handoff channel carries how each handoff came out back to the composer', () => {
    const answer = { ok: true as const, prompt: 'P', handoffs: [{ name: 'X', outcome: 'busy' as const }] };
    const h = harness(undefined, dir, { resolveMentions: () => answer });
    expect(h.call('sessions:resolveMentionsWithHandoff', 'live-b', 'ask @X')).toEqual(answer);
  });

  it('cancelHandoff says whether there was anything to stop waiting for, and never throws', () => {
    const asked: string[] = [];
    const h = harness(undefined, dir, {
      cancelHandoff: (own) => {
        asked.push(own);
        return own === 'live-b' ? 2 : 0;
      },
    });
    expect(h.call('sessions:cancelHandoff', 'live-b')).toBe(true);
    expect(h.call('sessions:cancelHandoff', 'live-z')).toBe(false);
    expect(asked).toEqual(['live-b', 'live-z']);
    // malformed: refused at the boundary, the canceller never asked
    expect(h.call('sessions:cancelHandoff', 42)).toBeNull();
    expect(asked).toHaveLength(2);

    expect(harness(undefined, dir, {}).call('sessions:cancelHandoff', 'live-b')).toBe(false);
    const throwing = harness(undefined, dir, {
      cancelHandoff: () => {
        throw new Error('gone');
      },
    });
    expect(throwing.call('sessions:cancelHandoff', 'live-b')).toBe(false);
  });

  it('both handoff channels are WRITES — they start work in other sessions', () => {
    const caps = fs.readFileSync(path.join(__dirname, '../../shared/ipc/capabilities.ts'), 'utf8');
    expect(caps).toContain("'sessions:resolveMentionsWithHandoff': 'sessions.write'");
    expect(caps).toContain("'sessions:cancelHandoff': 'sessions.write'");
  });

  // ── the context chip's drop dialog (P2-E11-10, §5.5) ──────────────────────
  it('contextOffer hands the builder the session reference and answers with its offer', () => {
    const seen: string[] = [];
    const offer = {
      from: { id: 'sess-a', name: 'A' },
      coverage: 'whole' as const,
      options: [{ id: 'package' as const, tokens: 10, empty: false, text: 'x' }],
    };
    const h = harness(undefined, dir, {
      contextOffer: (ref) => {
        seen.push(ref);
        return offer;
      },
    });
    expect(h.call('sessions:contextOffer', 'sess-a')).toEqual(offer);
    expect(seen).toEqual(['sess-a']);
  });

  it('contextOffer with no builder wired answers null — the drop is refused, not injected blind', () => {
    const h = harness(undefined, dir);
    expect(h.call('sessions:contextOffer', 'sess-a')).toBeNull();
  });

  it('contextOffer refuses a malformed call WITHOUT asking the builder at all', () => {
    // §5.29 at the boundary: untrusted renderer input must not reach the query
    // core. The builder's call log is the assertion, because a check deleted in
    // favour of the catch below would still answer null — one layer too late.
    const calls: unknown[] = [];
    const h = harness(undefined, dir, {
      contextOffer: (ref) => {
        calls.push(ref);
        return null;
      },
    });
    expect(h.call('sessions:contextOffer', 42)).toBeNull();
    expect(h.call('sessions:contextOffer', '')).toBeNull();
    expect(h.call('sessions:contextOffer', '   ')).toBeNull();
    expect(h.call('sessions:contextOffer', { ref: 'sess-a' })).toBeNull();
    expect(h.call('sessions:contextOffer')).toBeNull();
    expect(calls).toEqual([]);
  });

  it('contextOffer turns a builder THROW into null — never a rejected promise', () => {
    // P6: a package build that blew up must not reject the renderer's promise.
    // The drop is refused with a notice and the session keeps working.
    const h = harness(undefined, dir, {
      contextOffer: () => {
        throw new Error('the package builder exploded');
      },
    });
    expect(h.call('sessions:contextOffer', 'sess-a')).toBeNull();
  });

  it('contextOffer is gated on TRANSCRIPTS — the offer carries what another session did', () => {
    const caps = fs.readFileSync(path.join(__dirname, '../../shared/ipc/capabilities.ts'), 'utf8');
    expect(caps).toContain("'sessions:contextOffer': 'transcripts.read'");
  });

  it('the preload’s `contextOffer()` invokes THIS channel — no test loads the preload', () => {
    const preload = fs.readFileSync(path.join(__dirname, '../../preload/index.ts'), 'utf8');
    expect(preload).toContain("ipcRenderer.invoke('sessions:contextOffer', ref)");
  });

  it('the preload’s `resolveMentions()` invokes THIS channel with (liveId, text) — no test loads the preload', () => {
    const preload = fs.readFileSync(path.join(__dirname, '../../preload/index.ts'), 'utf8');
    expect(preload).toMatch(
      /resolveMentions:\s*\(liveId: string, text: string\):\s*Promise<MentionPrompt \| null>\s*=>\s*ipcRenderer\.invoke\('sessions:resolveMentions', liveId, text\)/
    );
  });

  it('the preload’s `summaries()` invokes THIS channel — pinned, because no test loads the preload', () => {
    // Mutation round 2 (#797): pointing `summaries()` at `sessions:list` survived
    // every test — the composer tests stub the preload, the broker's own check
    // only asks that the channel string appears SOMEWHERE, and it still does (in
    // `ipc.ts` and the capability map). The renderer would then paint raw
    // records with no `name`. Pinned against the preload's own line.
    const preload = fs.readFileSync(path.join(__dirname, '../../preload/index.ts'), 'utf8');
    expect(preload).toMatch(/summaries:\s*\(\):\s*Promise<SessionSummary\[\]>\s*=>\s*ipcRenderer\.invoke\('sessions:summaries'\)/);
  });
});

// P2-E18-09 — where the composer's command list comes from.
//
// Through the REAL handler and the REAL ClaudeFedCommands, because the whole item
// is a wiring decision: which of two lists reaches the popup, and when.
describe('registerSessionIpc — skills the AI will not load (#1328)', () => {
  let dir: string;
  tempDirEach('sb-hints-', (d) => (dir = d));
  const loose: MisplacedSkills[] = [
    { scope: 'project', shownDir: '.claude/skills', files: ['alpaca-trading.md', 'issue-tracker.md'] },
  ];

  it('answers what the provider found, and logs it ONCE per session at info', async () => {
    const h = harness(undefined, dir, { liveIds: ['live-1'], slashHints: loose });
    expect(await h.call('sessions:slashHints', 'live-1')).toEqual(loose);
    expect(await h.call('sessions:slashHints', 'live-1')).toEqual(loose);
    const lines = h.logInfo.mock.calls.filter(([msg]) => String(msg).startsWith('skills not loaded'));
    expect(lines).toHaveLength(1);
    expect(lines[0][1]).toMatchObject({ sessionId: 'live-1', dir: '.claude/skills', count: 2 });
  });

  it('an unknown session, a bad id, or no wired dep answers nothing', async () => {
    const wired = harness(undefined, dir, { liveIds: ['live-1'], slashHints: loose });
    expect(await wired.call('sessions:slashHints', 'nope')).toEqual([]);
    expect(await wired.call('sessions:slashHints', 42)).toEqual([]);
    const bare = harness(undefined, dir, { liveIds: ['live-1'] });
    expect(await bare.call('sessions:slashHints', 'live-1')).toEqual([]);
  });

  it('nothing found: no log line', async () => {
    const h = harness(undefined, dir, { liveIds: ['live-1'], slashHints: [] });
    expect(await h.call('sessions:slashHints', 'live-1')).toEqual([]);
    expect(h.logInfo.mock.calls.some(([msg]) => String(msg).startsWith('skills not loaded'))).toBe(false);
  });

  // issue 1662: the "MCP server skills come later" line belongs only on the list we built
  it('tells the provider whether the AI has sent its own list yet, by the same test the list uses', async () => {
    const asked: boolean[] = [];
    const later: SlashHint = { kind: 'mcp-skills-later' };
    const streamCommands = new ClaudeFedCommands();
    const h = harness(undefined, dir, {
      liveIds: ['live-1'],
      streamCommands,
      slashHintsDep: async (_f, _p, o) => {
        asked.push(o.liveList);
        return o.liveList ? [] : [later];
      },
    });
    // nothing yet: the list on screen is ours
    expect(await h.call('sessions:slashHints', 'live-1')).toEqual([later]);
    // an EMPTY advertised list still falls back to ours, so the line stays
    streamCommands.offer('live-1', { type: 'system', subtype: 'init', slash_commands: [] });
    expect(await h.call('sessions:slashHints', 'live-1')).toEqual([later]);
    streamCommands.offer('live-1', { type: 'system', subtype: 'init', slash_commands: ['clear'] });
    expect(await h.call('sessions:slashHints', 'live-1')).toEqual([]);
    expect(asked).toEqual([false, false, true]);
    // and it is not a misplaced-file line, so it is never logged as one
    expect(h.logInfo.mock.calls.some(([msg]) => String(msg).startsWith('skills not loaded'))).toBe(false);
  });
});

describe('registerSessionIpc — slash commands (P2-E18-09)', () => {
  let dir: string;
  tempDirEach('sb-slash-', (d) => (dir = d));
  const curated: SlashCommand[] = [
    { name: 'clear', source: 'builtin', description: 'Clear conversation history' },
    { name: 'curated-only', source: 'builtin', description: 'Only in the curated list' },
    { name: 'startup', source: 'project-skill', description: 'Load project context' },
  ];
  const init = (names: string[]): Record<string, unknown> => ({
    type: 'system',
    subtype: 'init',
    slash_commands: names,
  });

  it('falls back to the curated list before the CLI has said anything', async () => {
    // The NORMAL state of a fresh stream session, not an edge case: the CLI
    // emits nothing at spawn (S-11), so `init` only lands after a first prompt.
    const h = harness(undefined, dir, {
      liveIds: ['live-1'],
      known: curated,
      streamCommands: new ClaudeFedCommands(),
    });

    const list = (await h.call('sessions:slashCommands', 'live-1')) as SlashCommand[];

    expect(list.map((c) => c.name)).toEqual(['clear', 'curated-only', 'startup']);
  });

  it('uses the CLI list once it arrives, keeping our descriptions and badges', async () => {
    const streamCommands = new ClaudeFedCommands();
    const h = harness(undefined, dir, { liveIds: ['live-1'], known: curated, streamCommands });

    streamCommands.offer('live-1', init(['clear', 'startup', 'cli-only']));
    const list = (await h.call('sessions:slashCommands', 'live-1')) as SlashCommand[];

    // `curated-only` is GONE — the CLI does not advertise it
    expect(list.map((c) => c.name)).toEqual(['clear', 'cli-only', 'startup']);
    // and what we know about the survivors survives with them
    expect(list.find((c) => c.name === 'startup')).toEqual({
      name: 'startup',
      source: 'project-skill',
      description: 'Load project context',
    });
    // a name we cannot classify still shows up — that is the point of asking
    expect(list.find((c) => c.name === 'cli-only')!.source).toBe('builtin');
  });

  // issue 1662: the servers `init` names reach the list, and survive a `commands_changed`
  it("labels an MCP server's skills with the server init named", async () => {
    const streamCommands = new ClaudeFedCommands();
    const h = harness(undefined, dir, { liveIds: ['live-1'], known: curated, streamCommands });

    streamCommands.offer('live-1', {
      ...init(['clear', 'DeepWiki:ask', 'code-review:review']),
      mcp_servers: [{ name: 'DeepWiki', status: 'connected' }],
      plugins: [{ name: 'code-review', path: '/p' }],
    });
    let list = (await h.call('sessions:slashCommands', 'live-1')) as SlashCommand[];
    expect(list.find((c) => c.name === 'DeepWiki:ask')).toEqual({
      name: 'DeepWiki:ask',
      source: 'mcp',
      server: 'DeepWiki',
      description: undefined,
    });
    expect(list.find((c) => c.name === 'code-review:review')!.source).toBe('builtin');

    streamCommands.offer('live-1', {
      type: 'system',
      subtype: 'commands_changed',
      commands: [{ name: 'DeepWiki:read', description: 'Read a wiki page' }],
    });
    list = (await h.call('sessions:slashCommands', 'live-1')) as SlashCommand[];
    expect(list).toEqual([{ name: 'DeepWiki:read', source: 'mcp', server: 'DeepWiki', description: 'Read a wiki page' }]);
  });

  it('a session with no stream list is unaffected by another session that has one', async () => {
    const streamCommands = new ClaudeFedCommands();
    const h = harness(undefined, dir, {
      liveIds: ['live-1', 'live-2'],
      known: curated,
      streamCommands,
    });

    streamCommands.offer('live-2', init(['cli-only']));

    const pty = (await h.call('sessions:slashCommands', 'live-1')) as SlashCommand[];
    const stream = (await h.call('sessions:slashCommands', 'live-2')) as SlashCommand[];
    expect(pty.map((c) => c.name)).toContain('curated-only');
    expect(stream.map((c) => c.name)).toEqual(['cli-only']);
  });

  // Same answer for both, and deliberately so: the store keeps "nothing has
  // arrived" and "an empty list arrived" apart because they are different
  // facts, but the done-when is "falls back … rather than showing nothing", and
  // an empty popup is empty whichever fact produced it.
  it('an EMPTY advertised list falls back too, not just a missing one', async () => {
    const streamCommands = new ClaudeFedCommands();
    const h = harness(undefined, dir, { liveIds: ['live-1'], known: curated, streamCommands });

    streamCommands.offer('live-1', init([]));
    const list = (await h.call('sessions:slashCommands', 'live-1')) as SlashCommand[];

    expect(list.map((c) => c.name)).toEqual(['clear', 'curated-only', 'startup']);
  });

  // Nothing pinned this wiring: deleting the `forgetSession` call left every
  // suite green. A live id is never reused, so the cost of the leak is small —
  // but "small and untested" is how a leak becomes permanent.
  it('drops a session list when its live session is dropped', async () => {
    const streamCommands = new ClaudeFedCommands();
    const h = harness(undefined, dir, { liveIds: ['live-1'], known: curated, streamCommands });
    await h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 't' });
    streamCommands.offer('live-1', init(['cli-only']));
    expect(streamCommands.commandsFor('live-1')).not.toBeNull();

    // the restart path, which is what actually churns live ids
    await h.call('sessions:dropLive', 'card-1');

    expect(streamCommands.commandsFor('live-1')).toBeNull();
  });

  // The same leak, one channel over (#721). Without this step a surface
  // awaiting `list_models` from the session the user just closed waits the full
  // 10-second timeout before finding out, and paints "the session did not
  // answer" long after the card went. Pinned here for the reason the comment
  // above gives: deleting the call left every suite green.
  it('gives up in-flight control requests when the live session is dropped', async () => {
    const h = harness(undefined, dir, { liveIds: ['live-1'], known: curated });
    await h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 't' });
    expect(h.controlForgot).not.toHaveBeenCalled();

    await h.call('sessions:dropLive', 'card-1');

    expect(h.controlForgot).toHaveBeenCalledWith('live-1');
  });

  // Issue 1920: the footer's "Billing an API key" badge is pushed on a change
  // and pulled by a card that mounts later (a reloaded window, a popout).
  describe('which credential a session bills (issue 1920)', () => {
    const said = (source: string): EngineEvent => ({ type: 'api-key', source });

    it('pushes a change keyed by live id, and the pull agrees', async () => {
      const streamApiKey = new StreamApiKey();
      const h = harness(undefined, dir, { liveIds: ['live-1'], streamApiKey });
      expect(await h.call('sessions:currentApiKeySource', 'live-1')).toBeNull();
      streamApiKey.ingest('live-1', said('ANTHROPIC_API_KEY'));
      streamApiKey.ingest('live-1', said('ANTHROPIC_API_KEY'));
      expect(h.pushed.filter((p) => p.channel === 'sessions:apiKeySource')).toEqual([
        { channel: 'sessions:apiKeySource', payload: { sessionId: 'live-1', source: 'ANTHROPIC_API_KEY' } },
      ]);
      expect(await h.call('sessions:currentApiKeySource', 'live-1')).toBe('ANTHROPIC_API_KEY');
      // a bad argument is answered, not thrown
      expect(await h.call('sessions:currentApiKeySource', 7)).toBeNull();
    });

    it('forgets it when the live session is dropped', async () => {
      const streamApiKey = new StreamApiKey();
      const h = harness(undefined, dir, { liveIds: ['live-1'], known: curated, streamApiKey });
      await h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 't' });
      streamApiKey.ingest('live-1', said('apiKeyHelper'));
      await h.call('sessions:dropLive', 'card-1');
      expect(streamApiKey.sourceFor('live-1')).toBeNull();
    });
  });

  // Issue 1793: the footer's "Fast mode" badge, pushed on a change and pulled
  // by a card that mounts later, the same way as the one above.
  describe('whether fast mode serves a session (issue 1793)', () => {
    const said = (state: string): EngineEvent => ({ type: 'fast-mode', state });

    it('pushes a change keyed by live id, and the pull agrees', async () => {
      const streamFastMode = new StreamFastMode();
      const h = harness(undefined, dir, { liveIds: ['live-1'], streamFastMode });
      expect(await h.call('sessions:currentFastMode', 'live-1')).toBeNull();
      streamFastMode.ingest('live-1', said('on'));
      streamFastMode.ingest('live-1', said('on'));
      streamFastMode.ingest('live-1', said('off'));
      expect(h.pushed.filter((p) => p.channel === 'sessions:fastMode')).toEqual([
        { channel: 'sessions:fastMode', payload: { sessionId: 'live-1', state: 'on' } },
        { channel: 'sessions:fastMode', payload: { sessionId: 'live-1', state: 'off' } },
      ]);
      expect(await h.call('sessions:currentFastMode', 'live-1')).toBe('off');
      // a bad argument is answered, not thrown
      expect(await h.call('sessions:currentFastMode', 7)).toBeNull();
    });

    it('forgets it when the live session is dropped', async () => {
      const streamFastMode = new StreamFastMode();
      const h = harness(undefined, dir, { liveIds: ['live-1'], known: curated, streamFastMode });
      await h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 't' });
      streamFastMode.ingest('live-1', said('on'));
      await h.call('sessions:dropLive', 'card-1');
      expect(streamFastMode.stateFor('live-1')).toBeNull();
    });
  });

  // Issue 1607: the plan's usage limit (pushed on a change, pulled by a card
  // that mounts later) and the user's own "Continue when it resets".
  describe('the plan limit and continue when it resets (issue 1607)', () => {
    const FUTURE = Date.now() + 3_600_000;
    const reached: EngineEvent = { type: 'plan-limit', state: 'reached', resetsAt: FUTURE };
    const rigged = (live = true) => {
      const streamPlanLimit = new StreamPlanLimit();
      const submit = vi.fn(() => true);
      const continueAtReset = new ContinueAtReset({
        limits: streamPlanLimit,
        isLive: () => live,
        submit,
        record: () => undefined,
      });
      return { streamPlanLimit, continueAtReset, submit };
    };

    it('pushes a plan-limit change keyed by live id, and the pull agrees', async () => {
      const { streamPlanLimit, continueAtReset } = rigged();
      const h = harness(undefined, dir, { liveIds: ['live-1'], streamPlanLimit, continueAtReset });
      expect(await h.call('sessions:currentPlanLimit', 'live-1')).toBeNull();
      streamPlanLimit.ingest('live-1', reached);
      streamPlanLimit.ingest('live-1', reached);
      expect(h.pushed.filter((p) => p.channel === 'sessions:planLimit')).toEqual([
        { channel: 'sessions:planLimit', payload: { sessionId: 'live-1', report: { state: 'reached', resetsAt: FUTURE } } },
      ]);
      expect(await h.call('sessions:currentPlanLimit', 'live-1')).toEqual({ state: 'reached', resetsAt: FUTURE });
      expect(await h.call('sessions:currentPlanLimit', 7)).toBeNull();
      continueAtReset.dispose();
    });

    it('schedules, pushes, pulls and cancels the user’s continue; a bad request is answered, not thrown', async () => {
      const { streamPlanLimit, continueAtReset, submit } = rigged();
      const h = harness(undefined, dir, { liveIds: ['live-1'], streamPlanLimit, continueAtReset });
      expect(await h.call('sessions:scheduleContinueAtReset', 'live-1', 'go on')).toEqual({ ok: false, reason: 'no-limit' });
      expect(await h.call('sessions:scheduleContinueAtReset', 'live-1', 42)).toEqual({ ok: false, reason: 'bad-request' });
      streamPlanLimit.ingest('live-1', reached);
      const r = (await h.call('sessions:scheduleContinueAtReset', 'live-1', 'go on')) as { ok: boolean };
      expect(r.ok).toBe(true);
      expect(await h.call('sessions:currentContinueAtReset', 'live-1')).toMatchObject({ text: 'go on', resetsAt: FUTURE });
      expect(h.pushed.filter((p) => p.channel === 'sessions:continueAtReset')).toHaveLength(1);
      expect(await h.call('sessions:cancelContinueAtReset', 'live-1')).toBe(true);
      expect(await h.call('sessions:cancelContinueAtReset', 7)).toBe(false);
      expect(await h.call('sessions:currentContinueAtReset', 'live-1')).toBeNull();
      expect(h.pushed.filter((p) => p.channel === 'sessions:continueAtReset').at(-1)).toEqual({
        channel: 'sessions:continueAtReset',
        payload: { sessionId: 'live-1', pending: null, ended: 'cancelled' },
      });
      expect(submit).not.toHaveBeenCalled();
    });

    it('closing the session forgets its report and ends its continue — never sent later', async () => {
      const { streamPlanLimit, continueAtReset, submit } = rigged();
      const h = harness(undefined, dir, { liveIds: ['live-1'], known: curated, streamPlanLimit, continueAtReset });
      await h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 't' });
      streamPlanLimit.ingest('live-1', reached);
      continueAtReset.schedule('live-1', 'go on');
      await h.call('sessions:dropLive', 'card-1');
      expect(streamPlanLimit.reportFor('live-1')).toBeNull();
      expect(continueAtReset.pendingFor('live-1')).toBeNull();
      expect(submit).not.toHaveBeenCalled();
    });
  });

  // The control channel's two handlers (#721). They are the first `sessions:*`
  // channels to answer an OBJECT rather than a boolean, because the surface has
  // four outcomes to draw and collapsing them loses the reason — which is what
  // left #714's reconnect saying "restart the session" for want of one.
  describe('the suggested next prompt (issue 1635)', () => {
    const suggest = (text: string): EngineEvent => ({ type: 'prompt-suggestion', text });

    it('pushes it keyed by live id, and the pull agrees', async () => {
      const streamSuggestions = new StreamSuggestions();
      const h = harness(undefined, dir, { liveIds: ['live-1'], streamSuggestions });
      streamSuggestions.ingest('live-1', suggest('run the tests'));
      expect(h.pushed.filter((p) => p.channel === 'sessions:promptSuggestion')).toEqual([
        { channel: 'sessions:promptSuggestion', payload: { sessionId: 'live-1', text: 'run the tests' } },
      ]);
      expect(await h.call('sessions:currentPromptSuggestion', 'live-1')).toBe('run the tests');
      expect(await h.call('sessions:currentPromptSuggestion', 'live-2')).toBeNull();
      expect(await h.call('sessions:currentPromptSuggestion', 7)).toBeNull();
    });

    it("the window's dismiss clears it everywhere, and the push says it went", async () => {
      const streamSuggestions = new StreamSuggestions();
      const h = harness(undefined, dir, { liveIds: ['live-1'], streamSuggestions });
      streamSuggestions.ingest('live-1', suggest('yes'));
      expect(await h.call('sessions:dismissPromptSuggestion', 'live-1')).toBe(true);
      expect(await h.call('sessions:dismissPromptSuggestion', 'live-1')).toBe(false);
      expect(await h.call('sessions:dismissPromptSuggestion', null)).toBe(false);
      expect(h.pushed.filter((p) => p.channel === 'sessions:promptSuggestion').at(-1)).toEqual({
        channel: 'sessions:promptSuggestion',
        payload: { sessionId: 'live-1', text: null },
      });
      expect(await h.call('sessions:currentPromptSuggestion', 'live-1')).toBeNull();
    });

    it('issue 1847: the Remote Control switch reads and writes main’s value, and only a boolean moves it', async () => {
      let on = true;
      const h = harness(undefined, dir, {
        remoteControlAuto: { on: () => on, setOn: (v: boolean) => void (on = v) },
      });
      expect(await h.call('settings:getRemoteControlAuto')).toBe(true);
      // a truthy non-boolean must never read as "on": this decides whether
      // sessions are reachable from outside
      expect(await h.call('settings:setRemoteControlAuto', 'yes')).toBe(true);
      expect(await h.call('settings:setRemoteControlAuto', false)).toBe(false);
      expect(on).toBe(false);
      expect(await h.call('settings:setRemoteControlAuto', 1)).toBe(false);
      expect(await h.call('settings:setRemoteControlAuto', true)).toBe(true);
    });

    it('issue 1847: with no workspace switch wired, it is off and stays off', async () => {
      const h = harness(undefined, dir, {});
      expect(await h.call('settings:getRemoteControlAuto')).toBe(false);
      expect(await h.call('settings:setRemoteControlAuto', true)).toBe(false);
    });

    it('issue 2251: the name sent is the one typed, else the PM side’s, else the card’s own', async () => {
      const set = vi.fn(() => Promise.resolve({ state: null }));
      const names = new Map<string, string>();
      const h = harness(undefined, dir, {
        phoneName: (cardId) => names.get(cardId),
        streamRemoteControl: { set, onChange: () => () => {}, forgetSession: () => {}, viewFor: () => ({ state: null }), all: () => new Map() },
      });
      const rec = h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'My session' }) as { id: string };
      const sent = async (name: unknown, on = true): Promise<unknown> => {
        await h.call('sessions:setRemoteControl', rec.id, on, name);
        return (set.mock.calls.at(-1) as unknown[]).slice(0, 3);
      };
      expect(await sent('')).toEqual([rec.id, true, 'My session']);
      names.set('card-1', 'ClaudeMon · 14 · footer fix');
      expect(await sent('')).toEqual([rec.id, true, 'ClaudeMon · 14 · footer fix']);
      // renamed meanwhile: the next one sent has it
      names.set('card-1', 'ClaudeMon · 14 · header fix');
      expect(await sent(undefined)).toEqual([rec.id, true, 'ClaudeMon · 14 · header fix']);
      expect(await sent('Phone work')).toEqual([rec.id, true, 'Phone work']);
    });

    it('issue 2251: by the setting, a session that is only now being tied to its item goes by the name its start came with', () => {
      vi.stubEnv('SWITCHBOARD_NO_AUTO_REMOTE_CONTROL', '');
      onTestFinished(() => void vi.unstubAllEnvs());
      const set = vi.fn(() => Promise.resolve({ state: null }));
      const nothing = (): undefined => undefined;
      const h = harness(undefined, dir, {
        remoteControls: true,
        spawnIds: ['live-w', 'live-p'],
        remoteControlAuto: { on: () => true, setOn: () => {} },
        streamRemoteControl: { set, onChange: () => () => {}, forgetSession: () => {}, viewFor: () => ({ state: null }), all: () => new Map() },
        startedSessions: {
          peek: (id: unknown) => (id === 'st' ? { startId: 'st', prompt: 'Do it', phoneName: 'ClaudeMon · 14 · footer fix' } : undefined),
          claim: nothing,
          began: nothing,
          statusChanged: nothing,
          ended: nothing,
        },
      });
      const worker = h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'T-14', startId: 'st' }) as { id: string };
      const plain = h.call('sessions:create', { cardId: 'card-2', folder: dir, title: 't' }) as { id: string };
      expect((set.mock.calls as unknown[][]).map((c) => c.slice(0, 3))).toEqual([
        [worker.id, true, 'ClaudeMon · 14 · footer fix'],
        [plain.id, true, 't'],
      ]);
    });

    it('issue 1651: the extra Claude options are saved only when every line passes main’s own check', async () => {
      let stored: string[] = [];
      const h = harness(undefined, dir, {
        claudeExtraArgs: { get: () => stored, set: (l: string[]) => void (stored = l) },
      });
      expect(await h.call('settings:getClaudeExtraArgs')).toEqual([]);
      expect(await h.call('settings:setClaudeExtraArgs', ['  --model opus ', '', '--brief'])).toEqual({
        ok: true,
        lines: ['--model opus', '--brief'],
      });
      expect(stored).toEqual(['--model opus', '--brief']);
      // one refused line refuses the save, says which and why, and changes nothing
      expect(await h.call('settings:setClaudeExtraArgs', ['--chrome', '--resume abc'])).toEqual({
        ok: false,
        problems: [{ line: '--resume abc', reason: 'conversation' }],
      });
      expect(stored).toEqual(['--model opus', '--brief']);
      // anything but a list of text is refused outright
      expect(await h.call('settings:setClaudeExtraArgs', '--brief')).toEqual({ ok: false, problems: [] });
      expect(await h.call('settings:setClaudeExtraArgs', ['--brief', 3])).toEqual({ ok: false, problems: [] });
      expect(stored).toEqual(['--model opus', '--brief']);
    });

    it('the switch: off hides every session at once and pauses the live ones; only a boolean moves it', async () => {
      let on = true;
      const streamSuggestions = new StreamSuggestions(undefined, () => on);
      const h = harness(undefined, dir, {
        liveIds: ['live-1'],
        streamSuggestions,
        promptSuggestions: { on: () => on, setOn: (v: boolean) => void (on = v) },
      });
      streamSuggestions.ingest('live-1', suggest('yes'));
      expect(await h.call('settings:getPromptSuggestions')).toBe(true);
      expect(await h.call('settings:setPromptSuggestions', 'no')).toBe(true);
      expect(h.controlCalls).toEqual([]);

      expect(await h.call('settings:setPromptSuggestions', false)).toBe(false);
      expect(await h.call('sessions:currentPromptSuggestion', 'live-1')).toBeNull();
      expect(h.controlCalls).toEqual([['pausePromptSuggestions', true]]);
      // …and while off, a new one is not kept
      streamSuggestions.ingest('live-1', suggest('again'));
      expect(await h.call('sessions:currentPromptSuggestion', 'live-1')).toBeNull();

      expect(await h.call('settings:setPromptSuggestions', true)).toBe(true);
      expect(h.controlCalls.at(-1)).toEqual(['pausePromptSuggestions', false]);
    });

    it('a wiring without the store or the switch answers nothing, and never throws', async () => {
      const h = harness(undefined, dir, { liveIds: ['live-1'] });
      expect(await h.call('sessions:currentPromptSuggestion', 'live-1')).toBeNull();
      expect(await h.call('sessions:dismissPromptSuggestion', 'live-1')).toBe(false);
      expect(await h.call('settings:getPromptSuggestions')).toBe(false);
      expect(await h.call('settings:setPromptSuggestions', true)).toBe(false);
    });
  });

  describe('the control-channel handlers (#721)', () => {
    it('delegates to the manager and hands the verdict straight back', async () => {
      const h = harness(undefined, dir, { liveIds: ['live-1'], known: curated });

      expect(await h.call('sessions:listModels', 'live-1')).toEqual({
        ok: true,
        response: { models: [{ value: 'haiku' }] },
      });
      expect(await h.call('sessions:setModel', 'live-1', 'haiku')).toEqual({
        ok: true,
        response: {},
      });
      expect(h.controlCalls).toEqual([
        ['listModels', 'live-1'],
        ['setModel', 'live-1', 'haiku'],
      ]);
    });

    it('pushes the new model the moment a switch succeeds (#746)', async () => {
      // The footer used to read the model off the usage snapshot, i.e. the
      // transcript's `message.model` — a cost field that cannot move until the
      // session next REPLIES. So switching left the footer on the old name for
      // a whole turn, and a control whose effect is invisible reads as a
      // control that did nothing. This is the push that fixes it.
      const streamModel = new ClaudeFedModel();
      const h = harness(undefined, dir, { liveIds: ['live-1'], known: curated, streamModel });

      expect(await h.call('sessions:setModel', 'live-1', 'haiku')).toMatchObject({ ok: true });
      expect(h.pushed.filter((p) => p.channel === 'sessions:model')).toEqual([
        { channel: 'sessions:model', payload: { sessionId: 'live-1', model: 'haiku' } },
      ]);
      // …and the pull the same surface uses on mount agrees with it
      expect(await h.call('sessions:currentModel', 'live-1')).toBe('haiku');
    });

    it('a fresh card learns its model from the effort read, with no second question (#1174)', async () => {
      // `get_settings` answers which model a session is on before it has taken
      // a turn. The card's one read when it appears carries it, and the model
      // store is seeded from that — pushed, so the chip says it unasked.
      const streamModel = new ClaudeFedModel();
      const h = harness(undefined, dir, {
        liveIds: ['live-1'],
        known: curated,
        streamModel,
        effortVerdict: {
          ok: true,
          response: { effort: 'medium', levels: ['low', 'medium'], model: 'claude-opus-5-5' },
        },
      });

      expect(await h.call('sessions:currentModel', 'live-1')).toBeNull();
      expect(await h.call('sessions:effort', 'live-1')).toMatchObject({ ok: true });
      expect(h.pushed.filter((p) => p.channel === 'sessions:model')).toEqual([
        { channel: 'sessions:model', payload: { sessionId: 'live-1', model: 'claude-opus-5-5' } },
      ]);
      expect(await h.call('sessions:currentModel', 'live-1')).toBe('claude-opus-5-5');
      expect(h.controlCalls).toEqual([['effort', 'live-1']]);

      // ...and it never talks over a model that was SET: the read may have been
      // in flight across the switch
      await h.call('sessions:setModel', 'live-1', 'haiku');
      await h.call('sessions:effort', 'live-1');
      expect(await h.call('sessions:currentModel', 'live-1')).toBe('haiku');
    });

    it('an effort read with no model in it (an older CLI) leaves the model unknown (#1174)', async () => {
      const streamModel = new ClaudeFedModel();
      const h = harness(undefined, dir, {
        liveIds: ['live-1'],
        known: curated,
        streamModel,
        effortVerdict: { ok: true, response: { effort: null, levels: [], model: null } },
      });
      await h.call('sessions:effort', 'live-1');
      expect(await h.call('sessions:currentModel', 'live-1')).toBeNull();
      expect(h.pushed.filter((p) => p.channel === 'sessions:model')).toEqual([]);
    });

    it('pushes what the CLI says each turn, but says nothing when it has not moved', async () => {
      // `system:init` arrives once per TURN, carrying the same model on almost
      // all of them. Announcing every one would be an IPC message and a
      // renderer repaint per turn per session reporting that nothing happened.
      const streamModel = new ClaudeFedModel();
      const h = harness(undefined, dir, { liveIds: ['live-1'], known: curated, streamModel });
      const models = (): unknown[] =>
        h.pushed.filter((p) => p.channel === 'sessions:model').map((p) => p.payload);

      const init = (model: string): Record<string, unknown> => ({
        type: 'system',
        subtype: 'init',
        model,
      });
      streamModel.offer('live-1', init('claude-opus-5'));
      streamModel.offer('live-1', init('claude-opus-5'));
      streamModel.offer('live-1', init('claude-sonnet-5'));

      expect(models()).toEqual([
        { sessionId: 'live-1', model: 'claude-opus-5' },
        { sessionId: 'live-1', model: 'claude-sonnet-5' },
      ]);
    });

    it('pushes NOTHING when the CLI refuses the switch', async () => {
      // The session is untouched, so there is no news. A push here would move
      // the footer to a model the session is not running — the same class of
      // lie this item exists to remove, from the other direction.
      const streamModel = new ClaudeFedModel();
      const h = harness(undefined, dir, {
        liveIds: ['live-1'],
        known: curated,
        streamModel,
        setModelVerdict: { ok: false, reason: 'refused', message: 'nope' },
      });

      expect(await h.call('sessions:setModel', 'live-1', 'haiku')).toMatchObject({ ok: false });
      expect(h.pushed.filter((p) => p.channel === 'sessions:model')).toEqual([]);
      expect(await h.call('sessions:currentModel', 'live-1')).toBeNull();
    });

    it('the two effort channels reach the manager, and refuse a bad session id with a verdict (#1115)', async () => {
      const h = harness(undefined, dir, { liveIds: ['live-1'], known: curated });

      expect(await h.call('sessions:effort', 'live-1')).toEqual({
        ok: true,
        response: { effort: 'medium', levels: ['low', 'medium'] },
      });
      expect(await h.call('sessions:setEffort', 'live-1', 'high')).toEqual({
        ok: true,
        response: { effort: 'high' },
      });
      expect(h.controlCalls).toEqual([
        ['effort', 'live-1'],
        ['setEffort', 'live-1', 'high'],
      ]);

      h.controlCalls.length = 0;
      for (const bad of [42, null, undefined, { id: 'live-1' }]) {
        expect(await h.call('sessions:effort', bad)).toEqual({
          ok: false,
          reason: 'invalid',
          message: 'no session',
        });
        expect(await h.call('sessions:setEffort', bad, 'high')).toMatchObject({
          ok: false,
          reason: 'invalid',
        });
      }
      expect(h.controlCalls).toEqual([]); // nothing reached the manager
    });

    it('the instruction files the CLI reported are granted to the viewer, and only those (#1739)', async () => {
      const granted: string[][] = [];
      const files = [
        { path: '/home/u/.claude/CLAUDE.md', type: 'User', tokens: 9 },
        { path: '/work/app/CLAUDE.md', type: 'Project', tokens: 3 },
      ];
      const verdict = { ok: true, response: { percentage: 5, totalTokens: 1, maxTokens: 2, autoCompactAt: null, instructionFiles: files } };
      const h = harness(undefined, dir, {
        liveIds: ['live-1'],
        known: curated,
        contextUsageVerdict: verdict,
        grantInstructionFiles: (p) => granted.push(p),
      });
      // the verdict crosses unchanged, list and all
      expect(await h.call('sessions:contextUsage', 'live-1')).toEqual(verdict);
      expect(granted).toEqual([['/home/u/.claude/CLAUDE.md', '/work/app/CLAUDE.md']]);
    });

    it('no list, a refusal, or a grant that THROWS: nothing granted, the verdict still answers (#1739)', async () => {
      let calls = 0;
      const plain = harness(undefined, dir, { liveIds: ['live-1'], known: curated, grantInstructionFiles: () => calls++ });
      expect(await plain.call('sessions:contextUsage', 'live-1')).toMatchObject({ ok: true });
      const refused = { ok: false, reason: 'refused', message: 'no' };
      const no = harness(undefined, dir, {
        liveIds: ['live-1'],
        known: curated,
        contextUsageVerdict: refused,
        grantInstructionFiles: () => calls++,
      });
      expect(await no.call('sessions:contextUsage', 'live-1')).toEqual(refused);
      expect(calls).toBe(0);
      const verdict = { ok: true, response: { percentage: 5, instructionFiles: [{ path: '/a', type: 'User', tokens: 1 }] } };
      const throws = harness(undefined, dir, {
        liveIds: ['live-1'],
        known: curated,
        contextUsageVerdict: verdict,
        grantInstructionFiles: () => {
          throw new Error('scope broke');
        },
      });
      expect(await throws.call('sessions:contextUsage', 'live-1')).toEqual(verdict);
    });

    it('the context-usage channel reaches the manager, and refuses a bad session id (#715)', async () => {
      const h = harness(undefined, dir, { liveIds: ['live-1'], known: curated });
      expect(await h.call('sessions:contextUsage', 'live-1')).toEqual({
        ok: true,
        response: { percentage: 42, totalTokens: 84000, maxTokens: 200000, autoCompactAt: 167000 },
      });
      expect(h.controlCalls).toEqual([['contextUsage', 'live-1']]);
      h.controlCalls.length = 0;
      for (const bad of [42, null, undefined, { id: 'live-1' }]) {
        expect(await h.call('sessions:contextUsage', bad)).toEqual({
          ok: false,
          reason: 'invalid',
          message: 'no session',
        });
      }
      expect(h.controlCalls).toEqual([]);
    });

    it('refuses a non-string session id with a VERDICT, never a boolean or a throw', async () => {
      // The renderer is typed, not trusted. The shape matters as much as the
      // refusal: a `false` here would be read as `verdict.ok === undefined` by
      // a caller expecting the object, which fails closed but says nothing.
      const h = harness(undefined, dir, { liveIds: ['live-1'], known: curated });

      for (const bad of [42, null, undefined, { id: 'live-1' }]) {
        expect(await h.call('sessions:listModels', bad)).toEqual({
          ok: false,
          reason: 'invalid',
          message: 'no session',
        });
        expect(await h.call('sessions:setModel', bad, 'haiku')).toMatchObject({
          ok: false,
          reason: 'invalid',
        });
      }
      expect(h.controlCalls).toEqual([]); // nothing reached the manager
    });

    it('passes a bad model straight through — the manager owns that refusal', async () => {
      // Deliberately NOT re-validated here. One validator, in
      // `setModelRequest`, where the measurement that forced it lives; a second
      // copy at the IPC edge is how two rules drift apart.
      const h = harness(undefined, dir, { liveIds: ['live-1'], known: curated });
      await h.call('sessions:setModel', 'live-1', '');
      expect(h.controlCalls).toEqual([['setModel', 'live-1', '']]);
    });
  });

  it('an unknown live id returns nothing rather than a stray list', async () => {
    const h = harness(undefined, dir, { liveIds: ['live-1'], known: curated });

    expect(await h.call('sessions:slashCommands', 'nobody')).toEqual([]);
    expect(await h.call('sessions:slashCommands', 42)).toEqual([]);
  });

  it('works with no ClaudeFedCommands wired at all — the PTY-only wiring', async () => {
    const h = harness(undefined, dir, { liveIds: ['live-1'], known: curated });

    const list = (await h.call('sessions:slashCommands', 'live-1')) as SlashCommand[];

    expect(list.map((c) => c.name)).toEqual(['clear', 'curated-only', 'startup']);
  });
});

// P2-E18-10 (#140). Two sources feed one Feed: a PTY session's blocks come
// from its JSONL transcript, a stream session's from its typed messages. The
// renderer must not be able to tell them apart — and, more importantly, exactly
// ONE source may be live for a given session or every block renders twice.
// §5.5 Level 3 — fork adoption (P2-E11-12, #801). The CLI contract behind this
// was measured, not assumed: `spike/probes/801/` drove claude 2.1.272 and
// `spike/findings/e11-801-fork-adoption.md` records what came back. These pin
// OUR side — the flag, the refusals, and the one that matters most, which
// conversation ends up written onto the card.
describe('fork adoption (P2-E11-12, §5.5 Level 3)', () => {
  let source: string;
  let target: string;
  let projects: string;
  tempDirEach('sb-fork-src-', (d) => (source = d));
  beforeEach(() => {
    projects = tempDir('sb-fork-root-');
    target = tempDir('sb-fork-tgt-');
  });

  function seed(nativeId: string, cwd: string): void {
    const dir = path.join(projects, slugForCwd(cwd).toLowerCase());
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${nativeId}.jsonl`), '{"type":"queue-operation"}\n');
  }

  /** A Claude-shaped adapter that CAN fork, pointed at this test's root. */
  const forkCaps = (): ProviderCapabilities => ({
    transcripts: { projectsRoot: () => projects },
    resume: {
      canResume: ({ projectsRoot, folder: f, nativeSessionId }) =>
        conversationExists(projectsRoot, f, nativeSessionId),
    },
    fork: {
      canFork: ({ projectsRoot, sourceFolder, sourceSessionId }) =>
        conversationExists(projectsRoot, sourceFolder, sourceSessionId),
    },
  });

  /** The same adapter with the capability withheld — every other fake provider. */
  const noForkCaps = (): ProviderCapabilities => {
    const c = forkCaps();
    delete c.fork;
    return c;
  };

  const forkCall = (h: { call: (c: string, ...a: unknown[]) => unknown }, o = {}) =>
    h.call('sessions:create', {
      cardId: 'card-1',
      folder: target,
      title: 't',
      forkFrom: { sourceSessionId: 'conv-a', sourceFolder: source },
      ...o,
    });

  it('FORKS: the CLI is pointed at the source, and told to fork rather than continue', () => {
    seed('conv-a', source);
    const h = harness(forkCaps(), target, { experimentalFork: true });
    forkCall(h);
    // `--resume` gets the SOURCE — that is the conversation being forked FROM.
    expect(h.created[0].resumeSessionId).toBe('conv-a');
    expect(h.created[0].forkSession).toBe(true);
    // ...and the new id is pinned in advance, because the card has to be bound
    // to something the moment it starts. A real UUID: the CLI refuses anything
    // else, and the adapter refuses to spawn an unpinned fork at all.
    expect(h.created[0].forkSessionId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    );
  });

  // ── THE MOST DANGEROUS LINE IN THE FEATURE ────────────────────────────────
  it("records the FORK's conversation on the card, never the one it forked from", () => {
    seed('conv-a', source);
    const h = harness(forkCaps(), target, { experimentalFork: true });
    forkCall(h);

    const card = h.cards.find((c) => c.id === 'card-1')!;
    const forkId = h.created[0].forkSessionId;
    expect(card.nativeSessionId).toBe(forkId);
    // The source id must not be the head, an ancestor, or anywhere in the
    // chain. `recordNativeId` makes its argument the head, and every "who holds
    // this conversation" question in the app reads that chain — so writing
    // `conv-a` here would make this card CLAIM a conversation the source card is
    // actively in, and the two would contend for one transcript (#484, #539).
    expect(card.nativeSessionId).not.toBe('conv-a');
    expect(card.nativeSessionLineage ?? []).not.toContain('conv-a');
  });

  it('works CROSS-FOLDER — the source lives somewhere else entirely', () => {
    // The case the feature exists for, and the one a same-folder-only
    // implementation would pass every other test while failing.
    seed('conv-a', source);
    expect(path.resolve(source)).not.toBe(path.resolve(target));
    const h = harness(forkCaps(), target, { experimentalFork: true });
    forkCall(h);
    expect(h.created[0].forkSession).toBe(true);
    expect(h.created[0].identity.folder).toBe(target);
  });

  // ── THE REFUSALS ──────────────────────────────────────────────────────────

  it('REFUSES when the experiment is off, and spawns nothing', () => {
    // The surface is absent when the flag is off, which is a kindness. THIS is
    // what makes it true — and it is reachable in normal use, because a fork
    // request is a dockview panel param serialized into the saved layout and
    // re-sent on every relaunch. A layout saved while the flag was on must not
    // keep forking after it is switched off.
    seed('conv-a', source);
    const h = harness(forkCaps(), target, { experimentalFork: false });
    expect(forkCall(h)).toBeNull();
    expect(h.created).toEqual([]);
  });

  it('REFUSES a provider that does not declare the capability, and spawns nothing', () => {
    // Same-provider only (§5.5): transcript formats are not interchangeable, and
    // both fakes withhold `fork` precisely so this path is unreachable for them.
    seed('conv-a', source);
    const h = harness(noForkCaps(), target, { experimentalFork: true });
    expect(forkCall(h)).toBeNull();
    expect(h.created).toEqual([]);
  });

  it('REFUSES a source conversation that is not on disk — it does not start an empty session', () => {
    // No `seed` call. Falling through to a fresh session would be the one
    // outcome indistinguishable, to the user, from the history being lost.
    const h = harness(forkCaps(), target, { experimentalFork: true });
    expect(forkCall(h)).toBeNull();
    expect(h.created).toEqual([]);
  });

  it.each([
    ['a leading dash, which would reach the CLI as a flag (#838)', '--help'],
    ['a path traversal', '../../etc/passwd'],
    ['empty', ''],
    ['not a string', 42],
  ])('REFUSES a source id that is %s', (_label, sourceSessionId) => {
    seed('conv-a', source);
    const h = harness(forkCaps(), target, { experimentalFork: true });
    expect(forkCall(h, { forkFrom: { sourceSessionId, sourceFolder: source } })).toBeNull();
    expect(h.created).toEqual([]);
  });

  it('REFUSES a source folder that is not a directory', () => {
    // The source folder decides WHICH transcript directory is searched, so a bad
    // one would otherwise be a silent "no such conversation" rather than an error.
    seed('conv-a', source);
    const h = harness(forkCaps(), target, { experimentalFork: true });
    expect(
      forkCall(h, { forkFrom: { sourceSessionId: 'conv-a', sourceFolder: path.join(source, 'nope') } })
    ).toBeNull();
    expect(h.created).toEqual([]);
  });

  it('a card that already HAS a conversation is never a fork target', () => {
    // The same fence the history pick sits behind: a fork always opens a NEW
    // card, so a card with a chain of its own is not one — which is what stops a
    // future caller turning a fork into a way to move an existing card into
    // somebody else's conversation.
    seed('conv-a', source);
    seed('mine-1', target);
    const h = harness(forkCaps(), target, {
      experimentalFork: true,
      prior: priorCard({ folder: target, id: 'card-1', nativeSessionId: 'mine-1' }),
    });
    forkCall(h);
    // it resumed its OWN conversation and forked nothing
    expect(h.created[0].forkSession).toBeUndefined();
    expect(h.created[0].resumeSessionId).toBe('mine-1');
  });

  it('an ordinary start still passes no fork options at all', () => {
    // The byte-identity claim, at this layer: a session that is not a fork must
    // reach the manager exactly as it did before this item existed.
    const h = harness(forkCaps(), target, { experimentalFork: true });
    h.call('sessions:create', { cardId: 'card-2', folder: target, title: 't' });
    expect(h.created[0].forkSession).toBeUndefined();
    expect(h.created[0].forkSessionId).toBeUndefined();
  });
});

describe('the Feed has two sources and one channel (P2-E18-10)', () => {
  let dir: string;
  tempDirEach('sb-ipc-feed-', (d) => (dir = d));

  const caps = { transcripts: { projectsRoot: () => '/root' } };

  it("a STREAM session tells the watcher to derive its SIDECHAINS and nothing else", () => {
    const h = harness(caps, dir, { transport: 'stream', streamFeed: new ClaudeFedFeed() });

    h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x' });

    // still watched — usage, the native id for --resume, and drift all still
    // want the transcript, and the CLI writes one in stream mode (S-10)
    //
    // ⚠️ `'sidechains'`, AND THIS ASSERTION USED TO SAY `false` (#977). The two
    // were the same value and that was the bug: what this call MEANT was "do not
    // double the main conversation", and what it DID was switch derivation off
    // for the subagent files too — which the stream does not carry at all
    // (`--forward-subagent-text` is off; measured, only the seeding prompt
    // arrives without it). #788's captioned runs were invisible for a month with
    // the renderer intact.
    expect(h.watched).toEqual([
      { sessionId: 'live-1', projectsRoot: '/root', deriveFeed: 'sidechains' },
    ]);
  });

  it('the backlog for a stream session comes from the stream, not the transcript', () => {
    const streamFeed = new ClaudeFedFeed();
    const h = harness(caps, dir, { transport: 'stream', liveIds: ['live-1'], streamFeed });
    streamFeed.offer('live-1', {
      type: 'assistant',
      message: { role: 'assistant', content: [{ type: 'text', text: 'from the stream' }] },
      parent_tool_use_id: null,
    });

    const blocks = h.call('transcripts:blocks', 'live-1') as Array<{ text: string }>;

    expect(blocks.map((b) => b.text)).toEqual(['from the stream']);
  });

  // The fallback branch of `isStream(liveId) && deps.streamFeed`, driven by the
  // half that is still reachable (#952): a wiring with NO stream feed. It used
  // to be driven by the transport, which no longer has a second value.
  it('a session with no stream feed reads its backlog from the transcript', () => {
    const h = harness(caps, dir, { liveIds: ['live-1'] });

    const blocks = h.call('transcripts:blocks', 'live-1') as Array<{ text: string }>;

    expect(blocks.map((b) => b.text)).toEqual(['transcript block for live-1']);
  });

  it('a stream session\'s blocks are forgotten when its live session is dropped', () => {
    const streamFeed = new ClaudeFedFeed();
    const h = harness(caps, dir, { transport: 'stream', liveIds: ['live-1'], streamFeed });
    h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x' });
    streamFeed.offer('live-1', {
      type: 'assistant',
      message: { role: 'assistant', content: [{ type: 'text', text: 'old turn' }] },
      parent_tool_use_id: null,
    });
    expect(streamFeed.blocks('live-1')).toHaveLength(1);

    h.call('sessions:dropLive', 'card-1');

    expect(streamFeed.blocks('live-1')).toEqual([]);
  });

  it('the PTY-only wiring works with no StreamFeed at all', () => {
    const h = harness(caps, dir, { liveIds: ['live-1'] });

    expect(() => h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x' })).not.toThrow();
    expect(h.call('transcripts:blocks', 'live-1')).toHaveLength(1);
  });
});

// #395 — a RESUMED Direct session gets its history back.
//
// The two facts above collide here: a stream session's main transcript is not
// derived, and `--resume` re-sends nothing over the stream. So a resumed Direct
// card had NO source of history at all and opened blank — which is what every
// pre-existing card did on the first launch after #381. `sessions:create` now
// replays the conversation's own transcript into the stream Feed, once, before
// the first message can arrive.
describe('a resumed Direct session replays its history (#395)', () => {
  let dir: string;
  tempDirEach('sb-ipc-replay-', (d) => (dir = d));
  let root: string;
  tempDirEach('sb-ipc-replay-root-', (d) => (root = d));

  const NATIVE = '00000000-conv-4000-8000-000000000000';
  const capsWith = (rootDir: () => string): ProviderCapabilities =>
    ({
      transcripts: { projectsRoot: () => rootDir(), readEntry: readClaudeTranscriptEntry },
      resume: { canResume: () => true },
    });

  /** the conversation, where the CLI would have written it */
  function seedTranscript(id = NATIVE): void {
    const d = path.join(root, slugForCwd(dir));
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(
      path.join(d, `${id}.jsonl`),
      [
        { type: 'user', sessionId: id, cwd: dir, message: { role: 'user', content: [{ type: 'text', text: 'before the relaunch' }] } },
        { type: 'assistant', sessionId: id, cwd: dir, message: { role: 'assistant', content: [{ type: 'text', text: 'the reply you already read' }] } },
      ]
        .map((l) => JSON.stringify(l) + '\n')
        .join('')
    );
  }

  it('the prior conversation is in the Feed before the CLI says anything', () => {
    seedTranscript();
    const streamFeed = new ClaudeFedFeed();
    const h = harness(capsWith(() => root), dir, {
      transport: 'stream',
      liveIds: ['live-1'],
      streamFeed,
      prior: priorCard({ folder: dir, nativeSessionId: NATIVE }),
    });

    h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x' });

    expect(streamFeed.blocks('live-1').map((b) => b.text)).toEqual([
      'before the relaunch',
      'the reply you already read',
    ]);
    // and it is what the mounting panel pulls, on the one channel there is
    expect((h.call('transcripts:blocks', 'live-1') as Array<{ text: string }>).map((b) => b.text)).toEqual([
      'before the relaunch',
      'the reply you already read',
    ]);
  });

  // issue 2347: an AI that keeps its conversations to itself sends this one
  // again on its own time, so until it has, what the Feed holds is a part.
  it('an AI with no conversation file: the Feed knows that the earlier part is still on its way; with one, it is all there', () => {
    seedTranscript();
    const own = new ClaudeFedFeed();
    const start = (caps: ProviderCapabilities, streamFeed: ClaudeFedFeed, nativeSessionId?: string): void => {
      const prior = priorCard({ folder: dir, ...(nativeSessionId ? { nativeSessionId } : {}) });
      const h = harness(caps, dir, { transport: 'stream', liveIds: ['live-1'], streamFeed, prior });
      h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x' });
    };
    start({ resume: { canResume: () => true } }, own, NATIVE);
    expect(own.read('live-1')).toEqual({ blocks: [], earlier: 'opening' });

    const claude = new ClaudeFedFeed();
    start(capsWith(() => root), claude, NATIVE);
    expect(claude.read('live-1').earlier).toBeUndefined();

    // nothing to reopen: nothing to wait for
    const fresh = new ClaudeFedFeed();
    start({ resume: { canResume: () => true } }, fresh);
    expect(fresh.read('live-1')).toEqual({ blocks: [] });
  });

  // #1303: the Feed reads no transcript format itself. A provider that locates
  // transcripts but declares no READER is not replayed as though it were Claude.
  it('a provider with no history reader replays nothing — the card still starts', () => {
    seedTranscript();
    const streamFeed = new ClaudeFedFeed();
    const h = harness(
      { transcripts: { projectsRoot: () => root }, resume: { canResume: () => true } },
      dir,
      {
        transport: 'stream',
        liveIds: ['live-1'],
        streamFeed,
        prior: priorCard({ folder: dir, nativeSessionId: NATIVE }),
      }
    );

    const res = h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x' }) as { id?: string };

    expect(res.id).toBe('live-1');
    expect(streamFeed.blocks('live-1')).toEqual([]);
  });

  // "A TERMINAL session is left alone — the watcher replays it, as it always
  // did" went with the transport (#952). It pinned that the stream-feed seeding
  // below did NOT fire for a session whose blocks came from the transcript
  // watcher. The seeding is still guarded by `isStream(liveId) && deps.streamFeed`
  // and the guard's reachable half — a wiring with no stream feed — is covered
  // where that routing is tested, above.

  it('a session that is NOT resuming starts empty, whatever is on disk', () => {
    seedTranscript();
    const streamFeed = new ClaudeFedFeed();
    const h = harness(
      { transcripts: { projectsRoot: () => root }, resume: { canResume: () => false } },
      dir,
      { transport: 'stream', liveIds: ['live-1'], streamFeed, prior: priorCard({ folder: dir, nativeSessionId: NATIVE }) }
    );

    h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x' });

    expect(streamFeed.blocks('live-1')).toEqual([]);
  });

  it('an unresolvable root starts the card FRESH, not resumed-and-blank (#432)', () => {
    // A Claude-SHAPED adapter: one that answers `canResume` out of the root it
    // is handed, which is what every shipped provider does. Its root comes back
    // empty here, so the host will watch nothing and replay nothing — and the
    // adapter therefore refuses to vouch for the conversation rather than
    // resuming into a Session view nothing can fill. The transcript is on disk
    // the whole time; only the declaration is missing.
    seedTranscript();
    const streamFeed = new ClaudeFedFeed();
    const h = harness(
      {
        transcripts: { projectsRoot: () => '' },
        resume: {
          canResume: ({ projectsRoot, folder, nativeSessionId }) =>
            conversationExists(projectsRoot, folder, nativeSessionId),
        },
      } satisfies ProviderCapabilities,
      dir,
      { transport: 'stream', liveIds: ['live-1'], streamFeed, prior: priorCard({ folder: dir, nativeSessionId: NATIVE }) }
    );

    const record = h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x' });

    expect(record).not.toBeNull();
    expect(h.created[0].resumeSessionId).toBeUndefined(); // no --resume
    expect(h.watched).toHaveLength(0); // and nothing watched
    expect(streamFeed.blocks('live-1')).toEqual([]);
  });

  it('a resumed card whose transcript is gone still starts — empty, not broken', () => {
    // nothing seeded: `canResume` said yes and the file is not there
    const streamFeed = new ClaudeFedFeed();
    const h = harness(capsWith(() => root), dir, {
      transport: 'stream',
      liveIds: ['live-1'],
      streamFeed,
      prior: priorCard({ folder: dir, nativeSessionId: NATIVE }),
    });

    const record = h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x' });

    expect(record).not.toBeNull();
    expect(streamFeed.blocks('live-1')).toEqual([]);
  });

  it('does not read a root the watcher just refused', () => {
    seedTranscript();
    const streamFeed = new ClaudeFedFeed();
    const h = harness(capsWith(() => root), dir, {
      transport: 'stream',
      liveIds: ['live-1'],
      streamFeed,
      // the watcher refuses a root it cannot poll safely (§5.29). A refusal has
      // to mean the same thing on both paths, or "unusable root" quietly stops
      // being a decision anyone can rely on.
      watchAccepts: false,
      prior: priorCard({ folder: dir, nativeSessionId: NATIVE }),
    });

    h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x' });

    expect(streamFeed.blocks('live-1')).toEqual([]);
  });

  it('replays nothing when there is no StreamFeed wired at all', () => {
    seedTranscript();
    const h = harness(capsWith(() => root), dir, {
      transport: 'stream',
      liveIds: ['live-1'],
      prior: priorCard({ folder: dir, nativeSessionId: NATIVE }),
    });

    expect(() => h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x' })).not.toThrow();
  });
});

// #484 — THE RESUME LINK IS NEVER DESTROYED.
//
// The two shapes of loss the owner hit, end to end, against real files:
//
//   A. A card's id is recorded the moment the CLI announces one, and the CLI
//      writes no transcript for a conversation until a REAL TURN happens
//      (S-07). A session that announced an id and then got no prompt therefore
//      left the card pointing at a file that would never exist — over the top
//      of the id that DID have the history. Two of the owner's cards were found
//      in exactly that state.
//   B. One `readdirSync` that fails for a second and the card was reset the same
//      way, permanently, over a conversation sitting on disk the whole time.
//
// (`B` below stands for "the id whose transcript was never written". Measured
// 2026-08-15: plain `--resume` does not fork — it appends to the resumed file —
// so the new id really comes from a fresh spawn, a `/clear`, or a resume this
// app declined. Which is `B` again, and why the two halves compound.)
//
// The adapter here is Claude-SHAPED — it answers out of the real transcript
// layout — because both defects live in the join between the layout and the
// persisted card, and a stubbed `canResume` cannot express either of them.
describe('the resume link degrades but is never destroyed (#484)', () => {
  let dir: string;
  tempDirEach('sb-ipc-lineage-', (d) => (dir = d));
  let root: string;
  tempDirEach('sb-ipc-lineage-root-', (d) => (root = d));

  const A = '00000000-aaaa-4000-8000-000000000000'; // the real conversation
  const B = '00000000-bbbb-4000-8000-000000000000'; // announced, never got a turn

  const claudeShaped = (): ProviderCapabilities => ({
    transcripts: { projectsRoot: () => root, readEntry: readClaudeTranscriptEntry },
    resume: {
      canResume: ({ projectsRoot, folder, nativeSessionId }) =>
        conversationExists(projectsRoot, folder, nativeSessionId),
      findOrphaned: ({ projectsRoot, folder, claimed, ownIds }) => {
        for (const id of ownIds) {
          if (locateConversation(projectsRoot, folder, id).status !== 'absent') return null;
        }
        const listing = listConversations(projectsRoot, folder);
        if (listing.status !== 'ok') return null;
        const taken = new Set([...claimed, ...ownIds]);
        return listing.conversations.find((c) => !taken.has(c.nativeId))?.nativeId ?? null;
      },
    },
  });

  /** the conversation, where the CLI would really have written it */
  function seedTranscript(id: string, text = 'the history that must not be lost'): void {
    const d = path.join(root, slugForCwd(dir));
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(
      path.join(d, `${id}.jsonl`),
      JSON.stringify({
        type: 'user',
        sessionId: id,
        cwd: dir,
        message: { role: 'user', content: [{ type: 'text', text }] },
      }) + '\n'
    );
  }

  const start = (prior?: PersistedSession, streamFeed?: ClaudeFedFeed) => {
    const h = harness(claudeShaped(), dir, {
      transport: 'stream',
      liveIds: ['live-1'],
      streamFeed,
      prior,
    });
    h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x' });
    return h;
  };

  it('a new id announced, quit without a turn, relaunch — back in the SAME conversation', () => {
    seedTranscript(A);

    // launch 1: the card resumes A, then the CLI announces a new conversation
    // (a /clear, or the app having declined the resume and started fresh)
    const first = start(priorCard({ folder: dir, id: 'card-1', nativeSessionId: A }));
    expect(first.created[0].resumeSessionId).toBe(A);
    first.fireNativeId('live-1', B);

    // what the workspace file now holds. B is the head — that part was always
    // right — but A is KEPT beneath it, which is the whole fix.
    const afterNewId = first.cards.find((c) => c.id === 'card-1')!;
    expect(afterNewId.nativeSessionId).toBe(B);
    expect(afterNewId.nativeSessionLineage).toEqual([A]);

    // the user quits here without prompting, so `B.jsonl` is never written.
    // Launch 2:
    const streamFeed = new ClaudeFedFeed();
    const second = start(afterNewId, streamFeed);

    // back in A — not a fresh session over the top of it
    expect(second.created[0].resumeSessionId).toBe(A);
    expect(streamFeed.blocks('live-1').map((b) => b.text)).toEqual([
      'the history that must not be lost',
    ]);
    // ...and the card says so, with B kept in case it ever gets a turn and lands
    const afterRecovery = second.cards.find((c) => c.id === 'card-1')!;
    expect(afterRecovery.nativeSessionId).toBe(A);
    expect(afterRecovery.nativeSessionLineage).toEqual([B]);
  });

  it('a /clear keeps the cleared conversation too, and can fall back to it', () => {
    // A deliberate, user-visible call. `/clear` mints a new conversation, and
    // NOT keeping the cleared one would be this bug wearing a different hat: if
    // the post-clear session then gets no turn, its transcript is never written
    // and the card resets over the top of history nobody asked to lose. The
    // cost is narrow and recoverable — a `/clear` followed by a quit with no
    // prompt at all comes back in the pre-clear conversation, one keystroke
    // from being cleared again.
    seedTranscript(A);
    const first = start(priorCard({ folder: dir, id: 'card-1', nativeSessionId: A }));
    first.fireNativeId('live-1', B, 'clear');

    const cleared = first.cards.find((c) => c.id === 'card-1')!;
    expect(cleared.nativeSessionId).toBe(B);
    expect(cleared.nativeSessionLineage).toEqual([A]);

    // quit with no prompt, so `B.jsonl` was never written
    const second = start(cleared);
    expect(second.created[0].resumeSessionId).toBe(A);
  });

  // #1664: a crash leaves no `saved at quit` line, so the log has to say on its
  // own, keyed by the CARD, which conversation the card moved to and when.
  it('a change of the card conversation is logged once, against the card', () => {
    seedTranscript(A);
    const h = start(priorCard({ folder: dir, id: 'card-1', nativeSessionId: A }));
    const changed = () => h.logInfo.mock.calls.filter(([msg]) => msg === 'card conversation changed');

    // the resumed conversation announcing itself is not a change
    h.fireNativeId('live-1', A);
    expect(changed()).toHaveLength(0);

    h.fireNativeId('live-1', B, 'clear');
    expect(changed()).toEqual([
      [
        'card conversation changed',
        { cardId: 'card-1', sessionId: 'live-1', from: A, to: B, cause: 'clear', saved: true },
      ],
    ]);
  });

  // #1664, the third pass: the card save is debounced (500 ms, re-armed by
  // every card write), so an app that ENDED without quitting in the first
  // second of a new conversation reopened the card on the one before it. A
  // change of conversation is now written at once, with the new id in it.
  it('a change of the card conversation is written at once, holding the new id', () => {
    seedTranscript(A);
    const h = start(priorCard({ folder: dir, id: 'card-1', nativeSessionId: A }));
    // the resumed conversation announcing itself is not a change: no write
    h.fireNativeId('live-1', A);
    expect(h.savedNow).toHaveLength(0);

    h.fireNativeId('live-1', B, 'clear');
    expect(h.savedNow).toHaveLength(1);
    const card = h.savedNow[0].find((c) => c.id === 'card-1')!;
    expect(card.nativeSessionId).toBe(B);
    expect(card.nativeSessionLineage).toEqual([A]);

    // the same id again (the next turn's `system:init`) writes nothing more
    h.fireNativeId('live-1', B);
    expect(h.savedNow).toHaveLength(1);
  });

  it('a write that did not land is said on the line, and a write that throws stops nothing', () => {
    seedTranscript(A);
    const h = start(priorCard({ folder: dir, id: 'card-1', nativeSessionId: A }));
    const changed = () => h.logInfo.mock.calls.filter(([msg]) => msg === 'card conversation changed');

    h.setSaveNowResult(() => false);
    h.fireNativeId('live-1', B, 'clear');
    expect(changed().at(-1)?.[1]).toMatchObject({ to: B, saved: false });

    h.setSaveNowResult(() => {
      throw new Error('EPERM: operation not permitted');
    });
    const C = '00000000-cccc-4000-8000-000000000000';
    h.fireNativeId('live-1', C, 'clear');
    // the binding still moved (the debounced save will carry it), and the line still says so
    expect(h.cards.find((c) => c.id === 'card-1')!.nativeSessionId).toBe(C);
    expect(changed().at(-1)?.[1]).toMatchObject({ from: B, to: C, saved: false });
  });

  it('before the fix this exact sequence wiped the id — it now survives', () => {
    // the minimal statement of mechanism A, with no transcript anywhere: the
    // card had B, B is not on disk, and B must still be on the card afterwards
    const h = start(priorCard({ folder: dir, id: 'card-1', nativeSessionId: B }));

    expect(h.created[0].resumeSessionId).toBeUndefined(); // still starts fresh
    expect(h.cards.find((c) => c.id === 'card-1')!.nativeSessionId).toBe(B);
  });

  it('a transient FS failure declines THIS spawn and leaves the card alone (mechanism B)', () => {
    seedTranscript(A);
    // one antivirus scan, one indexer oplock, one network drive reconnecting
    const readdir = vi.spyOn(fs, 'readdirSync').mockImplementation(() => {
      throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
    });
    try {
      const h = start(priorCard({ folder: dir, id: 'card-1', nativeSessionId: A }));

      expect(h.created[0].resumeSessionId).toBeUndefined(); // declined, correctly
      // but NOT forgotten — this is the assertion that used to fail
      expect(h.cards.find((c) => c.id === 'card-1')!.nativeSessionId).toBe(A);
    } finally {
      readdir.mockRestore();
    }

    // and the next launch, with the directory readable again, resumes it
    const h = start(priorCard({ folder: dir, id: 'card-1', nativeSessionId: A }));
    expect(h.created[0].resumeSessionId).toBe(A);
  });

  it('a card that could not be looked up is never handed a replacement conversation', () => {
    // the dangerous compound of mechanism B: if a failed look could reach the
    // repair sweep, a file lock would move a healthy card into a DIFFERENT
    // conversation. The listing answers `unknown` rather than "empty", so it
    // cannot.
    seedTranscript(A);
    seedTranscript('00000000-cccc-4000-8000-000000000000', 'somebody else');
    const readdir = vi.spyOn(fs, 'readdirSync').mockImplementation(() => {
      throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
    });
    try {
      const h = start(priorCard({ folder: dir, id: 'card-1', nativeSessionId: A }));
      expect(h.created[0].resumeSessionId).toBeUndefined();
    } finally {
      readdir.mockRestore();
    }
  });

  // The owner's two live cards are in this shape RIGHT NOW: a forked id, no
  // ancestors (the chain did not exist when they were orphaned), and the real
  // history on disk under an id nothing refers to any more.
  describe('the repair sweep reattaches a card orphaned before the lineage existed', () => {
    it('adopts the conversation lying unclaimed in its own folder', () => {
      seedTranscript(A, 'sixty-seven kilobytes of real work');
      const h = start(priorCard({ folder: dir, id: 'card-1', nativeSessionId: B }));

      expect(h.created[0].resumeSessionId).toBe(A);
      const card = h.cards.find((c) => c.id === 'card-1')!;
      expect(card.nativeSessionId).toBe(A);
      // the dead id is kept, so the repair is inspectable and reversible
      expect(card.nativeSessionLineage).toEqual([B]);
    });

    it('says so on screen, not only in the log (#539)', () => {
      // the one resume outcome the code itself calls "the user might disagree
      // with" — a card that silently came back in a DIFFERENT conversation is
      // indistinguishable from the bug the sweep repairs
      seedTranscript(A, 'sixty-seven kilobytes of real work');
      const h = start(priorCard({ folder: dir, id: 'card-1', nativeSessionId: B }));
      expect(h.historyRepairs).toEqual([
        { kind: 'adopted', cardId: 'card-1', cardTitle: anyString(), nativeSessionId: A },
      ]);
    });

    it('says NOTHING for an ordinary resume', () => {
      seedTranscript(A);
      const h = start(priorCard({ folder: dir, id: 'card-1', nativeSessionId: A }));
      expect(h.created[0].resumeSessionId).toBe(A);
      expect(h.historyRepairs).toEqual([]);
    });

    it('and the history really comes back into the Feed', () => {
      seedTranscript(A, 'sixty-seven kilobytes of real work');
      const streamFeed = new ClaudeFedFeed();
      start(priorCard({ folder: dir, id: 'card-1', nativeSessionId: B }), streamFeed);
      expect(streamFeed.blocks('live-1').map((b) => b.text)).toEqual([
        'sixty-seven kilobytes of real work',
      ]);
    });

    it('takes the NEWEST unclaimed conversation, which is the one it walked away from', () => {
      const older = '00000000-0000-4000-8000-000000000000';
      seedTranscript(older, 'last month');
      seedTranscript(A, 'this morning');
      const d = path.join(root, slugForCwd(dir));
      fs.utimesSync(path.join(d, `${older}.jsonl`), new Date(1_000_000), new Date(1_000_000));
      fs.utimesSync(path.join(d, `${A}.jsonl`), new Date(2_000_000), new Date(2_000_000));

      const h = start(priorCard({ folder: dir, id: 'card-1', nativeSessionId: B }));
      expect(h.created[0].resumeSessionId).toBe(A);
    });

    it('never steals a conversation another card is already in', () => {
      seedTranscript(A);
      const mine = priorCard({ folder: dir, id: 'card-1', nativeSessionId: B });
      const theirs = priorCard({ folder: dir, id: 'card-2', nativeSessionId: A });
      const h = harness(claudeShaped(), dir, {
        transport: 'stream',
        liveIds: ['live-1'],
        prior: mine,
        otherCards: [theirs],
      });

      h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x' });

      expect(h.created[0].resumeSessionId).toBeUndefined();
      expect(h.cards.find((c) => c.id === 'card-1')!.nativeSessionId).toBe(B);
    });

    // #539 — the pair the untangle leaves behind, driven through the REAL start
    // path. The comments claim the ceding card cannot be handed the keeper's
    // conversation and is not offered a stranger's either; this is what proves
    // it rather than arguing it.
    it('a card that CEDED its conversation is offered nothing at all', () => {
      seedTranscript(A, 'the conversation the keeper kept');
      const keeper = priorCard({ folder: dir, id: 'card-2', nativeSessionId: A });
      // what `untangleDuplicateConversations` leaves on the loser: no chain, the
      // id parked on the ceded list
      const loser = { ...priorCard({ folder: dir, id: 'card-1' }), cededNativeIds: [A] };
      const h = harness(claudeShaped(), dir, {
        transport: 'stream',
        liveIds: ['live-1'],
        prior: loser,
        otherCards: [keeper],
      });

      h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x' });

      expect(h.created[0].resumeSessionId).toBeUndefined();
      // and it still holds the pointer, so the hand-edit back is possible
      expect(h.cards.find((c) => c.id === 'card-1')!.cededNativeIds).toEqual([A]);
      expect(h.historyRepairs).toEqual([]);
    });

    it('nor is a ceded conversation offered to a THIRD card once the keeper is gone', () => {
      // the keeper has been closed, so the id is in nobody's chain — only on the
      // ceded list of the card that is owed it. `claimedNativeIds` has to see
      // that, or an unrelated orphan in the same folder adopts it.
      seedTranscript(A, 'card-1 is owed this');
      const owed = { ...priorCard({ folder: dir, id: 'card-1' }), cededNativeIds: [A] };
      const stranger = priorCard({ folder: dir, id: 'card-3', nativeSessionId: B });
      const h = harness(claudeShaped(), dir, {
        transport: 'stream',
        liveIds: ['live-1'],
        prior: stranger,
        otherCards: [owed],
      });

      h.call('sessions:create', { cardId: 'card-3', folder: dir, title: 'x' });

      expect(h.created[0].resumeSessionId).toBeUndefined();
    });

    it('a BRAND NEW card in a folder full of history adopts nothing', () => {
      // the guard that makes the guess safe: no prior conversation, no offer
      seedTranscript(A);
      const h = start(undefined);
      expect(h.created[0].resumeSessionId).toBeUndefined();
      expect(h.cards.find((c) => c.id === 'card-1')!.nativeSessionId).toBeUndefined();
    });
  });
});

// The watcher keeps watching a stream session (usage, the native id, drift), so
// it still corrects mis-binds and still notices a /clear. Its RESET must not be
// routed there: the renderer would drop a Feed the transcript never built, and
// nothing would replay it. Found in review; nothing else pins it.
describe('a transcript reset never blanks a stream session (P2-E18-10)', () => {
  let dir: string;
  tempDirEach('sb-ipc-reset-', (d) => (dir = d));

  const caps = { transcripts: { projectsRoot: () => '/root' } };
  const feedResets = (h: { pushed: Array<{ channel: string }> }): number =>
    h.pushed.filter((p) => p.channel === 'sessions:feedReset').length;

  // ⚠️ INVERTED BY #952, AND THE INVERSION IS THE CLAIM.
  //
  // This asserted that a PTY session still GOT its reset from the transcript
  // watcher, because its Feed was built from the transcript. No Feed is built
  // that way any more, so the watcher's reset must NOT reach the renderer —
  // pushing one would blank a Feed the transcript never built, with nothing to
  // replay it from. `streamFeed.onReset` is the only source of a feed reset.
  it('the transcript watcher never pushes a feed reset', () => {
    const h = harness(caps, dir, { liveIds: ['live-1'] });

    for (const l of h.resets) l('live-1', 'clear');

    expect(feedResets(h)).toBe(0);
  });

  it('a STREAM session does not', () => {
    const h = harness(caps, dir, { transport: 'stream', liveIds: ['live-1'], streamFeed: new ClaudeFedFeed() });

    for (const l of h.resets) l('live-1', 'clear');

    expect(feedResets(h)).toBe(0);
  });

  it('…but its OWN reset still reaches the renderer', () => {
    const streamFeed = new ClaudeFedFeed();
    const h = harness(caps, dir, { transport: 'stream', liveIds: ['live-1'], streamFeed });

    // the CLI minting a new conversation: a second init with a different id
    streamFeed.offer('live-1', { type: 'system', subtype: 'init', session_id: 'conv-1' });
    streamFeed.offer('live-1', { type: 'system', subtype: 'init', session_id: 'conv-2' });

    expect(feedResets(h)).toBe(1);
  });
});

// #170 — resuming a suspended session never refreshed its status.
//
// `sessions:cards` is a JOIN: the persisted card, plus the live session under
// it if there is one. The renderer re-reads that join when something PUSHES.
// A live session's own movements do push (`sessions:status`, `sessions:exited`)
// — the card gaining or losing its live session did not, so after Resume the
// rail and the urgency strip went on reading the pre-resume `suspended`.
//
// These pin the binding as an event, at the source. Note what is NOT asserted:
// nothing here reads a rail or a lamp, because the fix is not in either — both
// render from this one list.
describe('a card gaining or losing its live session announces itself (#170)', () => {
  const CARD = 'card-1';
  let dir: string;
  tempDirEach('sb-resume-', (d) => (dir = d));
  // `card()` is the suspended case here — a card persisted but not running,
  // which is exactly what a suspend leaves behind.
  const { card, start } = cardHelpers(() => dir, CARD);

  const cardsPushes = (h: { pushed: Array<{ channel: string }> }): number =>
    h.pushed.filter((p) => p.channel === 'sessions:cardsChanged').length;
  const statusOf = async (h: { call: (c: string, ...a: unknown[]) => unknown }): Promise<string> => {
    const cards = (await h.call('sessions:cards')) as Array<{ cardId: string; status: string }>;
    return cards.find((c) => c.cardId === CARD)!.status;
  };

  it('closing a card with no session running says so too, once the card is gone (issue 2183)', () => {
    const h = harness(undefined, dir, { prior: card() });
    expect(cardsPushes(h)).toBe(0);
    h.call('sessions:closeCard', CARD);
    expect(h.removedCards).toEqual([CARD]);
    expect(cardsPushes(h)).toBe(1);
  });

  it('the suspend -> resume round trip ends with a LIVE status, unprompted', async () => {
    const h = harness(undefined, dir, { prior: card(), liveIds: ['live-1'] });

    // restored-but-not-yet-resumed: the join has no live half
    expect(await statusOf(h)).toBe('suspended');

    // resume-on-focus spawns (or --resumes) the session for the card
    await start(h);

    // ...and SAID so, which is the whole bug: no status has changed yet, and on
    // a PTY session the first one may be minutes away (it takes a submitted
    // prompt), so this push is the only thing that can move the rail.
    expect(cardsPushes(h)).toBe(1);
    expect(await statusOf(h)).toBe('starting');
  });

  it('losing the live session announces itself too — suspend, then resume again', async () => {
    const h = harness(undefined, dir, { prior: card(), liveIds: ['live-1'] });
    await start(h);

    // the popout window closed: keep the card, drop the session (E8-04)
    await h.call('sessions:dropLive', CARD);
    expect(cardsPushes(h)).toBe(2);
    expect(await statusOf(h)).toBe('suspended');

    // and back again — the round trip is repeatable, not a one-shot
    await start(h);
    expect(cardsPushes(h)).toBe(3);
    expect(await statusOf(h)).toBe('starting');
  });

  it('adopting an already-live session says NOTHING — the binding did not move', async () => {
    // revealing a hidden card re-mounts its panel over a session that is still
    // running (P2-E15-08). That is not a change, and a push here would be a
    // refresh for every reveal, for ever.
    const h = harness(undefined, dir, { prior: card(), liveIds: ['live-1'] });
    await start(h);
    const before = cardsPushes(h);

    await start(h);

    expect(h.created).toHaveLength(1); // adopted, not spawned twice
    expect(cardsPushes(h)).toBe(before);
  });
});

// ---------------------------------------------------------------------------
// #187 — one `cardOfLive` binding per card, on the crash-respawn path too.
//
// A crashed session keeps its record (the card shows an overlay from it) and
// used to keep its BINDING as well, because the binding is what `dropLive`
// follows to tear its hooks/transcript/feed down — unbinding without that
// teardown would have leaked all of it. So a card that respawned over a corpse
// briefly held two bindings, and the newer one won only because `sessions:cards`
// iterates the Map and the last write survives: true by spec, but unstated and
// unpinned, and the dead session's transcript watch went on polling beside the
// new one's until something dropped the card.
//
// Reaping the corpse — the full teardown, then the unbind — retires the rule
// rather than documenting it. These pin the reap, and the invariant it buys.
describe('a card respawning over a crashed session reaps it (#187)', () => {
  const CARD = 'card-1';
  let dir: string;
  tempDirEach('sb-reap-', (d) => (dir = d));
  const { card, start } = cardHelpers(() => dir, CARD);

  /**
   * Spawn, crash, reveal. The reveal is the second `sessions:create`: the
   * panel's exited state is component-local, so remounting it re-arms the lazy
   * spawn without going through `restartSelf`'s `dropLive` — which is precisely
   * how a card reaches a second spawn with the first still bound.
   */
  const crashThenReveal = (): ReturnType<typeof harness> => {
    const exitCodes: Record<string, number> = {};
    const h = harness(undefined, dir, {
      prior: card(),
      spawnIds: ['live-1', 'live-2'],
      exitCodes,
    });
    start(h);
    exitCodes['live-1'] = 1; // the CLI dies
    start(h);
    return h;
  };

  it('tears the dead session down in full rather than leaving it bound', () => {
    const h = crashThenReveal();

    expect(h.created).toHaveLength(2); // a corpse is replaced, never adopted
    // every registration taken out in the dead session's name goes with it —
    // the transcript watch above all, which polls on until it is unwatched
    expect(h.removed).toEqual(['live-1']);
    expect(h.unwatched).toEqual(['live-1']);
    expect(h.unregistered).toEqual(['live-1']);
    expect(h.forgottenEvents).toEqual(['live-1']);
  });

  // THE ORDER IS THE FIX. Reaping after the new session is watched would leave
  // two watchers on one card, briefly polling the same root and both writing
  // usage against it — and every per-call assertion above would still pass,
  // because they cannot see a sequence. Moving the reap below
  // `transcripts.watch` is the mutation this is here to catch.
  it('unwatches the dead session BEFORE watching the new one', () => {
    const exitCodes: Record<string, number> = {};
    const h = harness({ transcripts: { projectsRoot: () => '/root' } }, dir, {
      prior: card(),
      spawnIds: ['live-1', 'live-2'],
      exitCodes,
    });

    start(h);
    exitCodes['live-1'] = 1;
    start(h);

    expect(h.trace).toEqual(['watch:live-1', 'unwatch:live-1', 'watch:live-2']);
  });

  it('announces both halves of the swap — the loss and the gain', () => {
    const h = crashThenReveal();

    // three, not two: the first spawn's bind, then the reap's unbind, then the
    // new bind. Both of the second pair are true statements, and neither can be
    // read half-applied — the renderer's pull is async and `sessions:create` has
    // no await in it, so the list it eventually reads is the settled one.
    expect(h.pushed.filter((p) => p.channel === 'sessions:cardsChanged')).toHaveLength(3);
  });

  it('leaves the card holding exactly ONE binding — the new session', async () => {
    const h = crashThenReveal();

    const cards = (await h.call('sessions:cards')) as Array<{
      cardId: string;
      liveId?: string;
      status: string;
    }>;
    const row = cards.find((c) => c.cardId === CARD)!;
    expect(row.liveId).toBe('live-2');
    expect(row.status).toBe('starting');

    // and the count is the invariant itself. `dropLive` tears down every
    // session bound to the card, so what it finds IS the binding count — one,
    // because the corpse was already reaped when the new session was bound.
    // Asserted as a delta rather than on the whole list: the corpse gets torn
    // down either way in the end, and only the TIMING says which of the two
    // designs is running.
    const beforeDrop = h.removed.length;
    await h.call('sessions:dropLive', CARD);
    expect(h.removed.slice(beforeDrop)).toEqual(['live-2']);
  });

  it("takes the dead session's Feed blocks and CLI command list with it", () => {
    // the reap is the SAME teardown `dropLive` runs, not a subset of it — so a
    // stream session's blocks and its advertised slash commands go too, and the
    // new session starts from nothing rather than inheriting a dead CLI's answers
    const streamFeed = new ClaudeFedFeed();
    const streamCommands = new ClaudeFedCommands();
    const exitCodes: Record<string, number> = {};
    const h = harness({ transcripts: { projectsRoot: () => '/root' } }, dir, {
      prior: card(),
      transport: 'stream',
      spawnIds: ['live-1', 'live-2'],
      exitCodes,
      streamFeed,
      streamCommands,
    });
    start(h);
    streamFeed.offer('live-1', {
      type: 'assistant',
      message: { role: 'assistant', content: [{ type: 'text', text: 'before the crash' }] },
      parent_tool_use_id: null,
    });
    streamCommands.offer('live-1', {
      type: 'system',
      subtype: 'init',
      slash_commands: ['cli-only'],
    });
    expect(streamFeed.blocks('live-1')).toHaveLength(1);
    expect(streamCommands.commandsFor('live-1')).not.toBeNull();

    exitCodes['live-1'] = 1;
    start(h);

    expect(streamFeed.blocks('live-1')).toEqual([]);
    expect(streamCommands.commandsFor('live-1')).toBeNull();
  });

  // P6. The teardown chain runs on the SPAWN path now, so a bug anywhere in it
  // would come out of `sessions:create`; the renderer reads a rejection as
  // "spawn failed" and paints the dead-session overlay. Clearing the last
  // session away badly must never become "this card can never start again".
  it('starts the new session even if reaping the old one throws', async () => {
    const exitCodes: Record<string, number> = {};
    const h = harness({ transcripts: { projectsRoot: () => '/root' } }, dir, {
      prior: card(),
      spawnIds: ['live-1', 'live-2'],
      exitCodes,
      throwOnUnwatch: 'live-1',
    });
    start(h);
    exitCodes['live-1'] = 1;

    const rec = start(h) as { id: string };

    // a fresh session, NOT the corpse. The reap is where a teardown bug meets
    // the spawn path, and a rejected `sessions:create` is the dead-session
    // overlay — "this card can never start again".
    expect(rec.id).toBe('live-2');
    // WHERE the fail-open lives moved in #219: `tearDownLive` isolates each
    // step and no longer throws, so the reap's own catch does not fire and the
    // warning names the step that failed instead of the reap that contained it.
    // The outer catch stays as the backstop — see the comment at the reap.
    expect(h.warn).toHaveBeenCalledWith(
      'a session teardown step failed; releasing the rest anyway',
      expect.objectContaining({ sessionId: 'live-1', step: 'transcripts.unwatch' })
    );

    // ...and the rail agrees. Before #219 this was the one state in which a card
    // could still hold two bindings (the throw skipped `unbindLive`), and it was
    // the proof that the reverse lookup picks by liveness rather than by Map
    // insertion order. The isolated teardown unbinds regardless, so the state is
    // now unreachable and this is a backstop for the invariant, not a live path.
    const cards = (await h.call('sessions:cards')) as Array<{ cardId: string; liveId?: string }>;
    expect(cards.find((c) => c.cardId === CARD)?.liveId).toBe('live-2');
  });

  it('never reaps a session that is still RUNNING — that one is adopted', () => {
    // the guard on the reap: hiding and revealing a healthy card must not kill
    // the CLI underneath it (P2-E15-08), and the reap runs on the same line the
    // adopt check does
    const h = harness(undefined, dir, {
      prior: card(),
      spawnIds: ['live-1', 'live-2'],
    });

    start(h);
    start(h);

    expect(h.created).toHaveLength(1);
    expect(h.removed).toEqual([]);
    expect(h.unwatched).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// #202 — the third stream service `tearDownLive` retires.
//
// `streamFeed` and `streamCommands` were modelled in this harness; the approval
// router was not wired in at all, so `tearDownLive`'s
// `streamPermissions?.forgetSession(...)` ran against `undefined` in every test
// in this file and deleting the line left the whole suite green. Found by the
// #187 worker and its reviewer.
//
// It is the costliest of the three to leak, and the only one that is not merely
// stale state: a `can_use_tool` request is a question the CLI is BLOCKED on, and
// the renderer is showing an approval bar for it. Forgetting a session DENIES
// what is outstanding rather than dropping it — a refused tool call the user can
// ask for again, instead of a wedged session and a bar for a process that no
// longer exists.
//
// So each test asserts the whole of a teardown, not just the forget: the router
// has nothing pending, the CLI got its answer, and the renderer was told to take
// the bar down.
describe('a retired session takes its parked approvals with it (#202)', () => {
  const CARD = 'card-1';
  let dir: string;
  tempDirEach('sb-perm-ipc-', (d) => (dir = d));
  const { card, start } = cardHelpers(() => dir, CARD);

  it('the restart path — dropLive answers the parked request and clears the bar', () => {
    const { perms, sent } = streamPerms();
    const h = harness(undefined, dir, { prior: card(), streamPermissions: perms });
    start(h);

    perms.offer('live-1', canUseTool('req-1'));
    // the router really is wired into this registration, tagged with the card
    // the bar belongs to — without this the rest could pass against a router
    // the IPC layer has never heard of
    expect(asked(h)).toEqual([
      expect.objectContaining({ requestId: 'stream:live-1:req-1', cardId: CARD, tool: 'Write' }),
    ]);

    h.call('sessions:dropLive', CARD);

    expect(perms.pendingRequests()).toEqual([]);
    expect(sent).toEqual([{ sessionId: 'live-1', msg: autoDenial('req-1') }]);
    expect(resolved(h)).toEqual(['stream:live-1:req-1']);
  });

  // Same helper underneath (`dropLiveForCard`), so this is about the CHANNEL:
  // closing a card is the one teardown the user cannot undo, and a version of
  // `sessions:closeCard` that forgot the record without retiring the session
  // would pass every test above.
  it('the close path — closing the card does the same', () => {
    const { perms, sent } = streamPerms();
    const h = harness(undefined, dir, { prior: card(), streamPermissions: perms });
    start(h);
    perms.offer('live-1', canUseTool('req-1'));

    h.call('sessions:closeCard', CARD);

    expect(perms.pendingRequests()).toEqual([]);
    expect(sent).toEqual([{ sessionId: 'live-1', msg: autoDenial('req-1') }]);
    expect(resolved(h)).toEqual(['stream:live-1:req-1']);
  });

  // The reap (#187) runs the SAME teardown, so this follows — but it is the path
  // where the leak actually showed: a card whose CLI died mid-approval kept its
  // bar, and the fresh session underneath had no idea what it was for.
  it('the crash-respawn reap does too — the new session starts with no stale bar', () => {
    const { perms, sent } = streamPerms();
    const exitCodes: Record<string, number> = {};
    const h = harness(undefined, dir, {
      prior: card(),
      spawnIds: ['live-1', 'live-2'],
      exitCodes,
      streamPermissions: perms,
    });
    start(h);
    perms.offer('live-1', canUseTool('req-1'));
    expect(perms.pendingRequests()).toHaveLength(1);

    exitCodes['live-1'] = 1; // the CLI dies mid-approval
    start(h); // revealing the card re-arms the lazy spawn

    expect(perms.pendingRequests()).toEqual([]);
    expect(sent).toEqual([{ sessionId: 'live-1', msg: autoDenial('req-1') }]);
    expect(resolved(h)).toEqual(['stream:live-1:req-1']);
  });

  // The forget is per SESSION, and one router serves every card on the machine.
  it("leaves every other session's question alone", () => {
    const { perms, sent } = streamPerms();
    const h = harness(undefined, dir, {
      prior: card(),
      spawnIds: ['live-1', 'live-2'],
      streamPermissions: perms,
    });
    start(h);
    start(h, 'card-2');
    perms.offer('live-1', canUseTool('req-1'));
    perms.offer('live-2', canUseTool('req-2'));

    h.call('sessions:dropLive', CARD);

    expect(perms.pendingRequests().map((r) => r.requestId)).toEqual(['stream:live-2:req-2']);
    expect(sent).toEqual([{ sessionId: 'live-1', msg: autoDenial('req-1') }]);
    expect(resolved(h)).toEqual(['stream:live-1:req-1']);
  });

  // A push can be missed (the window was reloading, the panel had not mounted),
  // so the renderer re-reads the outstanding list when it comes back. That
  // replay is the second way a leaked request reaches the UI, and it would hand
  // a fresh renderer a bar for a session that ended some time ago.
  it('and the replay a remounting renderer reads no longer offers it', () => {
    const { perms } = streamPerms();
    const h = harness(undefined, dir, { prior: card(), streamPermissions: perms });
    start(h);
    perms.offer('live-1', canUseTool('req-1'));
    expect(h.call('sessions:pendingPermissions')).toEqual([
      expect.objectContaining({ requestId: 'stream:live-1:req-1', cardId: CARD }),
    ]);

    h.call('sessions:dropLive', CARD);

    expect(h.call('sessions:pendingPermissions')).toEqual([]);
  });

  it('the PTY-only wiring works with no ClaudeFedPermissions at all', () => {
    const h = harness(undefined, dir, { prior: card() });
    start(h);

    expect(() => h.call('sessions:dropLive', CARD)).not.toThrow();
    expect(h.call('sessions:pendingPermissions')).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// #333 — the router is TOLD which sessions have a card, before it holds.
//
// The push two lines below the probe stamps `cardId: cardOfLive.get(...)`, and
// every mounted card drops what is not its own. So a live session with no
// binding produced a `sessions:permissionRequest` that matched nothing, a badge
// reading `needs-permission` with no bar anywhere, and a CLI blocked until the
// 300s deadline declined it for a user who was never offered it. The wiring
// under test is one line — delete it and every test here goes red, because the
// router falls back to holding.
describe('a stream request for an unbound session is declined, not parked (#333)', () => {
  const CARD = 'card-1';
  let dir: string;
  tempDirEach('sb-unrouted-', (d) => (dir = d));
  const { card, start } = cardHelpers(() => dir, CARD);

  it('holds a BOUND session normally — the probe must not deny everything', () => {
    const { perms, sent } = streamPerms();
    const h = harness(undefined, dir, { prior: card(), streamPermissions: perms });
    start(h); // binds live-1 to card-1

    perms.offer('live-1', canUseTool('req-1'));

    expect(perms.pendingRequests()).toHaveLength(1);
    expect(asked(h)).toEqual([
      expect.objectContaining({ requestId: 'stream:live-1:req-1', cardId: CARD }),
    ]);
    expect(sent).toEqual([]); // nothing answered on the user's behalf

    h.call('sessions:dropLive', CARD); // clear the hold and its timer
  });

  it('declines an UNBOUND session at once, with nothing pushed and nothing parked', () => {
    const { perms, sent } = streamPerms();
    const h = harness(undefined, dir, { prior: card(), streamPermissions: perms });
    start(h); // only live-1 is bound; `ghost` never was

    perms.offer('ghost', canUseTool('req-9'));

    expect(perms.pendingRequests()).toEqual([]);
    // The push that would have gone out with `cardId: undefined` — the one no
    // card can match. It must not be sent at all.
    expect(asked(h)).toEqual([]);
    expect(sent).toHaveLength(1);
    const answer = sent[0].msg as {
      response?: { response?: { behavior?: string; message?: string } };
    };
    expect(answer.response?.response?.behavior).toBe('deny');
    expect(String(answer.response?.response?.message)).toMatch(/lost track of which of its cards/i);
  });

  // The binding is what the probe reads, so a torn-down session must stop being
  // routable the moment it is unbound — otherwise the gate is reading a map
  // that outlives the thing it describes.
  it('a session that was bound and is torn down is unroutable afterwards', () => {
    const { perms, sent } = streamPerms();
    const h = harness(undefined, dir, { prior: card(), streamPermissions: perms });
    start(h);
    h.call('sessions:closeCard', CARD); // tearDownLive → unbindLive

    perms.offer('live-1', canUseTool('req-2'));

    expect(perms.pendingRequests()).toEqual([]);
    expect(asked(h)).toEqual([]);
    expect(sent).toHaveLength(1);
    // …and denied by THIS gate, not by the no-window one. Without the message
    // check the assertions above pass for any deny from any branch.
    const answer = sent[0].msg as { response?: { response?: { message?: string } } };
    expect(String(answer.response?.response?.message)).toMatch(/lost track of which of its cards/i);
  });
});

// ---------------------------------------------------------------------------
// #699 — the HOOK listener's answer-surface probe — DELETED WITH THE HOLD (#952)
//
// `hooks.onPermissionRequest` stamped `cardId: cardOfLive.get(...)` exactly as
// the stream push does, so an unbound session's held `PreToolUse` matched no card
// either — it just failed open to the CLI's own TUI after 300s instead of
// wedging, which is why #333 left it alone at first. These pinned the WIRING:
// that both channels were handed the SAME probe, off the SAME map, so they could
// not disagree about whether a session was reachable.
//
// There is one channel now. `setAnswerSurfaceProbe` survives on
// `ClaudeFedPermissions` and is still wired from `cardOfLive`; its tests live in
// `stream-permissions.test.ts`. The requirement that two channels agree is the
// only thing lost, and only because there is no second channel to disagree with.

// ---------------------------------------------------------------------------
// #219 — a teardown step that throws must not take the rest of the teardown
// with it.
//
// `tearDownLive` was a straight line of independent releases, so the first one
// to throw skipped every one after it. The reap's fail-open catch (#187) then
// swallowed the throw and the respawn carried on, which is right — but the
// releases that never ran were gone silently. The costliest sits in the middle
// of the list: `streamPermissions.forgetSession` DENIES the `can_use_tool` the
// CLI is blocked on and pushes `sessions:permissionResolved` so the bar comes
// down. Skipping it leaves a card showing an approval bar for a session that no
// longer exists, over a CLI parked on a question nothing will answer — the
// exact leak #202 proved the teardown fixes, reintroduced by an unrelated
// failure two lines earlier.
//
// The fix is per-step try/catch, not reordering: reordering makes no step safe,
// it only re-picks which ones get skipped. These tests are the difference — each
// blows a step up and asserts that everything AFTER it still happened.
describe('a teardown step that throws releases the rest anyway (#219)', () => {
  const CARD = 'card-1';
  let dir: string;
  tempDirEach('sb-teardown-', (d) => (dir = d));
  const { card, start } = cardHelpers(() => dir, CARD);

  // The FIRST step of the teardown, on the path that has a fail-open catch over
  // it. Before #219 this one throw skipped all eight releases behind it.
  it('a throw in the first step still denies the parked approval on the reap path', () => {
    const { perms, sent } = streamPerms();
    const exitCodes: Record<string, number> = {};
    const h = harness(undefined, dir, {
      prior: card(),
      spawnIds: ['live-1', 'live-2'],
      exitCodes,
      streamPermissions: perms,
      throwOnForgetEvent: 'live-1',
    });
    start(h);
    perms.offer('live-1', canUseTool('req-1'));
    expect(asked(h)).toHaveLength(1); // the bar really went up

    exitCodes['live-1'] = 1; // the CLI dies mid-approval
    const rec = start(h) as { id: string }; // revealing the card re-arms the spawn

    // the two halves of the claim: the CLI got its answer, and the bar came down
    expect(perms.pendingRequests()).toEqual([]);
    expect(sent).toEqual([{ sessionId: 'live-1', msg: autoDenial('req-1') }]);
    expect(resolved(h)).toEqual(['stream:live-1:req-1']);
    // and every later step ran too — the record dropped, the binding released
    expect(h.removed).toEqual(['live-1']);
    expect(h.unwatched).toEqual(['live-1']);
    expect(h.unregistered).toEqual(['live-1']);
    // …with the spawn path still failing open (#187): the card starts
    expect(rec.id).toBe('live-2');
  });

  // The step immediately BEFORE the denial, on a path that never had a catch at
  // all — `sessions:dropLive` is the renderer's Restart, and a throw out of it
  // reads as "restart failed" for a session that was in fact torn down.
  it('a throw one step before the denial does not reach the renderer or the router', () => {
    const { perms, sent } = streamPerms();
    const h = harness(undefined, dir, {
      prior: card(),
      streamPermissions: perms,
      throwOnUnregister: 'live-1',
    });
    start(h);
    perms.offer('live-1', canUseTool('req-1'));

    expect(() => h.call('sessions:dropLive', CARD)).not.toThrow();

    expect(perms.pendingRequests()).toEqual([]);
    expect(sent).toEqual([{ sessionId: 'live-1', msg: autoDenial('req-1') }]);
    expect(resolved(h)).toEqual(['stream:live-1:req-1']);
    // the replay a remounting renderer reads is clean too — the second route a
    // leaked request has to the UI (#202)
    expect(h.call('sessions:pendingPermissions')).toEqual([]);
  });

  // `sessions:closeCard` does something AFTER the teardown: it forgets the
  // persisted card. A throw out of `tearDownLive` skipped that, so the card the
  // user closed came back on the next boot — a second casualty of the same hole,
  // and the reason the fail-open belongs in the shared function rather than in
  // the one caller that happened to have a catch.
  it('closing a card still forgets it when a teardown step throws', () => {
    const { perms, sent } = streamPerms();
    const h = harness({ transcripts: { projectsRoot: () => '/root' } }, dir, {
      prior: card(),
      streamPermissions: perms,
      throwOnUnwatch: 'live-1',
    });
    start(h);
    perms.offer('live-1', canUseTool('req-1'));

    h.call('sessions:closeCard', CARD);

    expect(h.removedCards).toEqual([CARD]); // it does not come back on next boot
    expect(sent).toEqual([{ sessionId: 'live-1', msg: autoDenial('req-1') }]);
    expect(resolved(h)).toEqual(['stream:live-1:req-1']);
  });

  // Issue 1865: news a started card's starter is owed moves off the card AFTER
  // the teardown (which announces its exit while the card is still bound) and
  // BEFORE the record goes. A throw there must not keep the card either.
  it('closing a card lets the started-sessions keeper move its news between the teardown and the forget', () => {
    const order: string[] = [];
    const h: ReturnType<typeof harness> = harness({ transcripts: { projectsRoot: () => '/root' } }, dir, {
      prior: card(),
      startedSessions: {
        peek: () => undefined,
        claim: () => undefined,
        began: () => undefined,
        statusChanged: () => undefined,
        ended: (id: string) => order.push(`ended ${id}`),
        cardClosing: (id: string) => {
          order.push(`closing ${id}, removed ${h.removedCards.length}`);
          throw new Error('boom');
        },
      },
    });
    start(h);

    h.call('sessions:closeCard', CARD);

    // (the exit is announced by the teardown and again by the process exit; it is idempotent)
    expect(order[0]).toBe('ended live-1');
    expect(order.at(-1)).toBe(`closing ${CARD}, removed 0`);
    expect(h.removedCards).toEqual([CARD]);
  });

  // Issue 2223: the starter is told which of these it was, and only the card's
  // own close cancels an item
  it('says why it ended a session: closed, restarted, or something it cannot name', () => {
    const ended: unknown[][] = [];
    const open = (): ReturnType<typeof harness> => {
      const h = harness({ transcripts: { projectsRoot: () => '/root' } }, dir, {
        prior: card(),
        startedSessions: {
          peek: () => undefined,
          claim: () => undefined,
          began: () => undefined,
          statusChanged: () => undefined,
          ended: (...a: unknown[]) => void ended.push(a),
        },
      });
      start(h);
      return h;
    };
    const first = (act: (h: ReturnType<typeof harness>) => void): unknown[] => {
      ended.length = 0;
      act(open());
      return ended[0];
    };
    expect(first((h) => h.call('sessions:closeCard', CARD))).toEqual(['live-1', 'closed']);
    expect(first((h) => h.call('sessions:dropLive', CARD, true))).toEqual(['live-1', 'restarted']);
    expect(first((h) => h.call('sessions:dropLive', CARD))).toEqual(['live-1', 'torn-down']);
    // it crosses from the window, and only the one value means anything
    expect(first((h) => h.call('sessions:dropLive', CARD, 'closed'))).toEqual(['live-1', 'torn-down']);
  });

  // No step depends on any other, so failing several is not a harder case than
  // failing one — it is the proof that the isolation is per STEP and not a
  // single catch that resumes at a fixed point.
  it('three failing steps still leave a fully retired session', () => {
    const { perms, sent } = streamPerms();
    const streamFeed = new ClaudeFedFeed();
    const streamCommands = new ClaudeFedCommands();
    const h = harness({ transcripts: { projectsRoot: () => '/root' } }, dir, {
      prior: card(),
      transport: 'stream',
      streamPermissions: perms,
      streamFeed,
      streamCommands,
      throwOnForgetEvent: 'live-1',
      throwOnUnregister: 'live-1',
      throwOnUnwatch: 'live-1',
    });
    start(h);
    perms.offer('live-1', canUseTool('req-1'));
    streamFeed.offer('live-1', {
      type: 'assistant',
      message: { role: 'assistant', content: [{ type: 'text', text: 'mid-approval' }] },
      parent_tool_use_id: null,
    });
    streamCommands.offer('live-1', {
      type: 'system',
      subtype: 'init',
      slash_commands: ['cli-only'],
    });

    h.call('sessions:dropLive', CARD);

    // every release downstream of the three failures
    expect(perms.pendingRequests()).toEqual([]);
    expect(sent).toEqual([{ sessionId: 'live-1', msg: autoDenial('req-1') }]);
    expect(resolved(h)).toEqual(['stream:live-1:req-1']);
    expect(streamFeed.blocks('live-1')).toEqual([]);
    expect(streamCommands.commandsFor('live-1')).toBeNull();
    expect(h.removed).toEqual(['live-1']);
    // the binding too, which is what makes a half-reaped corpse unreachable
    // rather than merely tolerated by the adopt pass (#187)
    expect(h.pushed.filter((p) => p.channel === 'sessions:cardsChanged')).toHaveLength(2);
  });

  // A swallowed failure that says nothing is a worse bug than the one it hides,
  // so the step NAME is part of the contract: it is what tells you which release
  // was lost. The old reap-level catch could only say "the teardown threw".
  it('names the step that failed, once per failure', () => {
    const h = harness({ transcripts: { projectsRoot: () => '/root' } }, dir, {
      prior: card(),
      throwOnForgetEvent: 'live-1',
      throwOnUnwatch: 'live-1',
    });
    start(h);

    h.call('sessions:dropLive', CARD);

    const steps = h.warn.mock.calls
      .filter((c) => c[0] === 'a session teardown step failed; releasing the rest anyway')
      .map((c) => (c[1] as { sessionId: string; step: string }).step);
    expect(steps).toEqual(['feed.forget', 'transcripts.unwatch']);
    // the rest of the payload is the diagnostic too: whose session, and what
    // actually went wrong
    expect(h.warn).toHaveBeenCalledWith(
      'a session teardown step failed; releasing the rest anyway',
      expect.objectContaining({
        sessionId: 'live-1',
        step: 'feed.forget',
        error: stringContaining('forgetting the event exploded'),
      })
    );
  });

  // ...and the isolation must be silent when nothing is wrong: a try/catch round
  // every step is exactly the shape that starts logging on the happy path.
  it('says nothing at all on a clean teardown', () => {
    const { perms } = streamPerms();
    const h = harness({ transcripts: { projectsRoot: () => '/root' } }, dir, {
      prior: card(),
      streamPermissions: perms,
    });
    start(h);
    perms.offer('live-1', canUseTool('req-1'));

    h.call('sessions:dropLive', CARD);

    expect(h.warn).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// #271 — a session that dies ON ITS OWN was the one path that released nothing.
//
// `manager.onSessionExit` did exactly one thing: push `sessions:exited`. Every
// release lives in `tearDownLive`, and a plain self-exit reaches it only if
// something ELSE happens afterwards — the user closes the card, hits Restart, or
// reveals it so the reap runs. Until then main went on holding the CLI's parked
// `PreToolUse` HTTP response and its 300s timer, went on holding an unanswered
// `can_use_tool`, and went on ADVERTISING both through
// `sessions:pendingPermissions` to any card that mounted meanwhile.
//
// Nobody was left to answer either question: the process is gone, so the parked
// response has no reader and the control_response has nowhere to go. That is
// precisely why they must be released rather than kept — a hold that cannot be
// resolved is a leak with a UI attached, and `unregisterSession`'s own comment
// ("a session closed mid-hold must not leave the CLI hanging") is the guarantee
// this path skipped.
//
// The harness change these tests rest on is in `manager.remove`: the real one
// tears the transport down and `onExit` follows from the process actually
// dying — both transports end at `kill()`, a signal, NOT a synchronous
// callback (#288 corrected the same overstatement in session-manager.ts) —
// so the restart paths run BOTH releases, eventually and in either order.
// That is what makes idempotency a requirement here and not a nicety.
describe('a session that exits on its own releases what it was holding (#271)', () => {
  const CARD = 'card-1';
  let dir: string;
  tempDirEach('sb-selfexit-', (d) => (dir = d));
  const { card, start } = cardHelpers(() => dir, CARD);

  /** the exits the renderer was told about — the push that was already there */
  const exits = (h: { pushed: Array<{ channel: string; payload: unknown }> }): unknown[] =>
    h.pushed.filter((p) => p.channel === 'sessions:exited').map((p) => p.payload);

  it('answers the parked stream request and takes the bar down', () => {
    const { perms, sent } = streamPerms();
    const h = harness(undefined, dir, { prior: card(), streamPermissions: perms });
    start(h);
    perms.offer('live-1', canUseTool('req-1'));
    expect(asked(h)).toHaveLength(1); // the bar really went up

    h.fireExit('live-1', 1); // the CLI dies mid-approval. Nothing else happens.

    expect(perms.pendingRequests()).toEqual([]);
    // "exited", not "closed": the two are different events and the log is where
    // the difference is read. This harness's `SendToSession` has no dead-child
    // gate, so what the assertion pins is the reason the router RECORDED — the
    // real transport refuses the write, which is exactly why the hold must go.
    expect(sent).toEqual([{ sessionId: 'live-1', msg: autoDenial('req-1', 'session exited') }]);
    expect(resolved(h)).toEqual(['stream:live-1:req-1']);
    // …and the push that was already there still happens, behind the release
    expect(exits(h)).toEqual([{ sessionId: 'live-1', code: 1, crashed: true }]);
  });

  it('drops the hook registration, which releases the parked HTTP response', () => {
    const h = harness(undefined, dir, { prior: card() });
    start(h);

    h.fireExit('live-1', 0);

    // `unregisterSession` is where the parked response, its 300s timer and the
    // session's token all go — see `hook-listener.test.ts`, which pins that it
    // releases in-flight holds fail-open. Here the claim is that the exit path
    // CALLS it, which is the half that was missing.
    expect(h.unregistered).toEqual(['live-1']);
  });

  // THE REMOUNT RACE, and the reason the fix belongs in main. A card's approval
  // effect runs whether or not the card is visible, while its spawn effect
  // early-returns when it is not — so a renderer that remounts into a background
  // tab replays `sessions:pendingPermissions` with no live id bound and nothing
  // that could later prune what it takes. The renderer cannot close that hole
  // without a set of retired ids that grows for ever. Main simply stops saying
  // the request exists.
  it('stops advertising it to a renderer that remounts afterwards', () => {
    const { perms } = streamPerms();
    const h = harness(undefined, dir, { prior: card(), streamPermissions: perms });
    start(h);
    perms.offer('live-1', canUseTool('req-1'));
    // The replay carried BOTH transports until #952 and had to stop carrying
    // both; there is one now, and the claim is unchanged.
    expect(h.call('sessions:pendingPermissions')).toEqual([
      expect.objectContaining({ requestId: 'stream:live-1:req-1', cardId: CARD }),
    ]);

    h.fireExit('live-1', 1);

    expect(h.call('sessions:pendingPermissions')).toEqual([]);
  });

  // One router and one hook listener serve every card on the machine, so the
  // sweep being per-session is not a detail — the opposite bug would answer a
  // question the user is still looking at, on a card that is perfectly alive.
  it("leaves a living session's question alone", () => {
    const { perms, sent } = streamPerms();
    const h = harness(undefined, dir, {
      prior: card(),
      spawnIds: ['live-1', 'live-2'],
      streamPermissions: perms,
    });
    start(h);
    start(h, 'card-2');
    perms.offer('live-1', canUseTool('req-1'));
    perms.offer('live-2', canUseTool('req-2'));

    h.fireExit('live-1', 1);

    expect(perms.pendingRequests().map((r) => r.requestId)).toEqual(['stream:live-2:req-2']);
    expect(sent).toEqual([{ sessionId: 'live-1', msg: autoDenial('req-1', 'session exited') }]);
    expect(resolved(h)).toEqual(['stream:live-1:req-1']);
    expect(
      (h.call('sessions:pendingPermissions') as Array<{ requestId: string }>).map(
        (r) => r.requestId
      )
    ).toEqual(['stream:live-2:req-2']);
  });

  // The release is NOT a teardown, deliberately. An exited session keeps its
  // record and its card binding (#187): the reap in `sessions:create` decides
  // what happens to the corpse, and unbinding here would take the card's live
  // half away underneath it. A version of this fix that called `tearDownLive`
  // would pass every test above and break that.
  it('does not retire the session — the corpse stays bound for the reap', () => {
    const h = harness({ transcripts: { projectsRoot: () => '/root' } }, dir, { prior: card() });
    start(h);
    const bindings = h.pushed.filter((p) => p.channel === 'sessions:cardsChanged').length;

    h.fireExit('live-1', 1);

    expect(h.removed).toEqual([]);
    expect(h.unwatched).toEqual([]);
    expect(h.forgottenEvents).toEqual([]);
    expect(h.pushed.filter((p) => p.channel === 'sessions:cardsChanged')).toHaveLength(bindings);
  });

  // #200. The watch is the ONE thing here that hears about the death directly,
  // and the distinction is the whole item: TOLD, not torn down. A dead CLI
  // writes no more transcript lines, so polling for them is pure waste — but
  // `transcripts.unwatch` drops the entry that holds the Feed backlog and the
  // binding state, which is precisely what the crashed card shows when the user
  // comes back to it. Freezing lives in the watcher (`noteSessionExited`);
  // what this pins is that main routes the exit to it at all, and does not
  // "fix" the leak by reaching for `unwatch`.
  it('tells the transcript watch the process is gone, and does NOT unwatch it', () => {
    const h = harness({ transcripts: { projectsRoot: () => '/root' } }, dir, { prior: card() });
    start(h);

    h.fireExit('live-1', 1);

    expect(h.exitedNoted).toEqual(['live-1']);
    expect(h.unwatched).toEqual([]);
    // the crashed card's Feed still has something to replay when its pane mounts
    expect(h.call('transcripts:blocks', 'live-1')).toEqual([
      { seq: 1, kind: 'assistant', text: 'transcript block for live-1' },
    ]);
  });

  // The two paths meet on every Restart: `tearDownLive` unwatches, and the kill
  // it asks for lands as an exit afterwards (this fake's `remove` fires it
  // early, which is the harsher order). Neither may undo or duplicate the
  // other's work — `noteSessionExited` is a no-op for an id that is already
  // unwatched, and the reap unwatching a frozen session must still be exactly
  // one teardown.
  it('the reap and the exit notice cannot trip over each other', () => {
    const h = harness({ transcripts: { projectsRoot: () => '/root' } }, dir, {
      prior: card(),
      spawnIds: ['live-1', 'live-2'],
      exitCodes: { 'live-1': 1 },
    });
    start(h); // spawns live-1, which is then crashed by `exitCodes`
    h.fireExit('live-1', 1);
    start(h); // Restart: the reap retires the corpse, then live-2 is watched

    expect(h.trace).toEqual([
      'watch:live-1',
      'noteExited:live-1',
      'unwatch:live-1',
      'watch:live-2',
    ]);
    expect(h.unwatched).toEqual(['live-1']);
    expect(h.exitedNoted).toEqual(['live-1']);
  });

  // IDEMPOTENCY, in the order the restart paths actually produce it: Restart
  // runs `tearDownLive`, whose `manager.remove` fires this very listener before
  // it returns. So the release runs twice on every Restart and every card close
  // of a RUNNING session, and a second denial down the stream — or a second
  // `sessions:permissionResolved` for a request id already resolved — would be a
  // regression shipped by the fix itself.
  it('releases exactly once when Restart tears the session down under it', () => {
    const { perms, sent } = streamPerms();
    const h = harness(undefined, dir, { prior: card(), streamPermissions: perms });
    start(h);
    perms.offer('live-1', canUseTool('req-1'));

    h.call('sessions:dropLive', CARD);

    expect(sent).toHaveLength(1);
    expect(resolved(h)).toEqual(['stream:live-1:req-1']);
    // the teardown's own call and the exit listener's — both really did run
    expect(h.unregistered).toEqual(['live-1', 'live-1']);
  });

  // …and in the other order: the session died first, then the card was revealed
  // and the reap tore the corpse down. The second pass has nothing left to find.
  it('releases exactly once when the reap follows the exit', () => {
    const { perms, sent } = streamPerms();
    const exitCodes: Record<string, number> = {};
    const h = harness(undefined, dir, {
      prior: card(),
      spawnIds: ['live-1', 'live-2'],
      exitCodes,
      streamPermissions: perms,
    });
    start(h);
    perms.offer('live-1', canUseTool('req-1'));

    exitCodes['live-1'] = 1;
    h.fireExit('live-1', 1); // the CLI dies mid-approval — released here
    start(h); // revealing the card re-arms the spawn, which reaps live-1

    expect(sent).toEqual([{ sessionId: 'live-1', msg: autoDenial('req-1', 'session exited') }]);
    expect(resolved(h)).toEqual(['stream:live-1:req-1']);
  });

  // Fail-open (P6) on the new path too. The two releases are independent, and a
  // throw out of the first one is the exact shape #219 closed for the teardown:
  // it would skip the denial the CLI is blocked on, and skip the exit push with
  // it. (`SessionManager` wraps each exit listener in its own try/catch, so a
  // throw would not reach the other subscribers — the blast radius is this
  // handler, which is quite enough: the renderer would never hear the session
  // ended.) The warn naming the step is the other half: a swallowed failure that
  // says nothing is worse than the one it hides.
  it('a throwing unregister still denies the stream request and still reports the exit', () => {
    const { perms, sent } = streamPerms();
    const h = harness(undefined, dir, {
      prior: card(),
      streamPermissions: perms,
      throwOnUnregister: 'live-1',
    });
    start(h);
    perms.offer('live-1', canUseTool('req-1'));

    expect(() => h.fireExit('live-1', 1)).not.toThrow();

    expect(perms.pendingRequests()).toEqual([]);
    expect(sent).toEqual([{ sessionId: 'live-1', msg: autoDenial('req-1', 'session exited') }]);
    expect(exits(h)).toEqual([{ sessionId: 'live-1', code: 1, crashed: true }]);
    // and it says which release was lost, rather than swallowing it
    expect(h.warn).toHaveBeenCalledWith(
      'a session teardown step failed; releasing the rest anyway',
      expect.objectContaining({ sessionId: 'live-1', step: 'hooks.unregisterSession' })
    );
  });

  // The PTY-only wiring has no router to call, so the hook release is the whole
  // of it — asserted here rather than only the absence of a throw, which every
  // `tearDownStep` guarantees for free and would make this vacuous.
  // Named for the PTY-only wiring until #952; what it actually pins is a wiring
  // with NO `ClaudeFedPermissions` at all — a read-only registration, which is still
  // a real shape — and that the exit path still tears the hook registration down
  // through it rather than depending on a router being there.
  it('a wiring with no ClaudeFedPermissions still releases the hook registration', () => {
    const h = harness(undefined, dir, { prior: card() });
    start(h);

    expect(() => h.fireExit('live-1', 1)).not.toThrow();

    expect(h.unregistered).toEqual(['live-1']);
    expect(h.call('sessions:pendingPermissions')).toEqual([]);
    // …and the optional-chained router is a no-op, not a logged failure
    expect(h.warn).not.toHaveBeenCalled();
  });
});

// P2-E14-04. The OS toast's Allow/Deny answers from the MAIN process, with no
// window in the loop — so the two things it needs (what is being asked, and how
// to answer it) come back on `SessionIpcHandle` rather than over IPC. What is
// pinned here is that they are the SAME routers `sessions:decidePermission`
// reaches: a toast with its own route to the CLI would be a second opinion
// about what "allow" means, and the two would drift the first time either
// changed.
describe('a toast can name and answer a held permission (P2-E14-04)', () => {
  const CARD = 'card-1';
  let dir: string;
  tempDirEach('sb-toastperm-', (d) => (dir = d));
  const { card, start } = cardHelpers(() => dir, CARD);

  // Driven on the stream router since #952 — these four tests were written
  // against the hook one because it was the easier fake to seed, never because
  // the claim was about hooks. The claim is about `pendingPermissionFor` and
  // `decidePermission`, which are the app's ONE naming path and ONE decision
  // path, whoever calls them.
  it('names the OLDEST request the live session is holding — what the bar answers', () => {
    const { perms } = streamPerms();
    const h = harness(undefined, dir, { prior: card(), streamPermissions: perms });
    start(h);
    perms.offer('live-1', canUseTool('req-1'));
    perms.offer('live-1', canUseTool('req-2'));
    // FIFO, because the approval bar's buttons act on `cardQueue[0]`. A toast
    // that answered the newest while the bar answered the oldest would make the
    // two surfaces disagree about which question is on screen.
    expect(h.pendingPermissionFor('live-1')?.requestId).toBe('stream:live-1:req-1');
  });

  it('answers null for a session holding nothing, and for one that never existed', () => {
    const h = harness(undefined, dir, { prior: card() });
    start(h);
    expect(h.pendingPermissionFor('live-1')).toBeNull();
    expect(h.pendingPermissionFor('no-such-session')).toBeNull();
  });

  // "Sees BOTH transports" merged into the test above when the other transport
  // went (#952).

  it('decidePermission answers the router, and the request really is gone', () => {
    const { perms, sent } = streamPerms();
    const h = harness(undefined, dir, { prior: card(), streamPermissions: perms });
    start(h);
    perms.offer('live-1', canUseTool('req-1'));

    expect(h.decidePermission('stream:live-1:req-1', 'deny')).toBe(true);

    expect(sent).toHaveLength(1);
    // the bar, the replay and the toast agree that nothing is held any more
    expect(h.pendingPermissionFor('live-1')).toBeNull();
    expect(h.call('sessions:pendingPermissions')).toEqual([]);
  });

  it('decidePermission reaches the STREAM router too', () => {
    const { perms, sent } = streamPerms();
    const h = harness(undefined, dir, { prior: card(), streamPermissions: perms });
    start(h);
    perms.offer('live-1', canUseTool('req-1'));

    expect(h.decidePermission('stream:live-1:req-1', 'allow')).toBe(true);

    expect(sent).toHaveLength(1);
    expect(h.pendingPermissionFor('live-1')).toBeNull();
  });

  // The dead-session half of the issue's done-when, at the seam the toast
  // actually calls: nothing holds it, so nothing is decided and the caller is
  // told so rather than being left to assume it worked.
  it('answers FALSE for a request nobody holds, and for a nonsense verdict', () => {
    const { perms, sent } = streamPerms();
    const h = harness(undefined, dir, { prior: card(), streamPermissions: perms });
    start(h);
    perms.offer('live-1', canUseTool('req-1'));

    expect(h.decidePermission('gone', 'allow')).toBe(false);
    expect(h.decidePermission('stream:live-1:req-1', 'maybe')).toBe(false);
    expect(h.decidePermission('', 'allow')).toBe(false);

    expect(sent).toEqual([]); // nothing reached the CLI
    expect(h.pendingPermissionFor('live-1')?.requestId).toBe('stream:live-1:req-1'); // still held
  });

  it('the channel and the handle are the same function — one path, two callers', () => {
    const { perms, sent } = streamPerms();
    const h = harness(undefined, dir, { prior: card(), streamPermissions: perms });
    start(h);
    perms.offer('live-1', canUseTool('req-1'));
    perms.offer('live-1', canUseTool('req-2'));

    h.call('sessions:decidePermission', 'stream:live-1:req-1', 'allow', 'from the bar');
    h.decidePermission('stream:live-1:req-2', 'allow', 'from the toast');

    // Same shape, same clamping, same router — the only difference is who
    // called. Both answers reached the CLI, and nothing is left held.
    expect(sent).toHaveLength(2);
    expect(h.pendingPermissionFor('live-1')).toBeNull();
  });
});

// #294. The rail now refuses an empty rename at the field — but the field is
// one caller, and it is the renderer. This is the half of the rule that
// survives a restart: `manager.rename` already declines a blank, and only for
// the LIVE record, which is not the one the next boot reads. Without a guard
// here `''` stayed a legal persisted title and every reader downstream had to
// keep its own "empty counts as absent" fallback honest forever.
describe('a card cannot be renamed to nothing (#294)', () => {
  let folder: string;
  tempDirEach('sb-rename-', (d) => (folder = d));

  /** rename a persisted, non-live card and report what the store was handed */
  const rename = (title: string): PersistedSession[] => {
    const h = harness(undefined, folder, { prior: priorCard({ folder, id: 'card-1' }) });
    h.call('sessions:renameCard', 'card-1', title);
    return h.upserted;
  };

  it('refuses an empty title, leaving the persisted name alone', () => {
    expect(rename('')).toEqual([]);
  });

  it('refuses a whitespace-only title for the same reason', () => {
    expect(rename('   \t ')).toEqual([]);
  });

  it('trims the title it does accept — so "blank" is one rule and not two', () => {
    expect(rename('  renamed  ').map((s) => s.identity.title)).toEqual(['renamed']);
  });

  it('still caps a long title at 120 characters', () => {
    expect(rename('W'.repeat(200)).map((s) => s.identity.title)).toEqual(['W'.repeat(120)]);
  });
});

// Issue 1901: a start_session build's maker claim comes from main's start path,
// and a build that made nothing takes it back from main AND from the window.
describe("a start_session build's maker claim (issue 1901)", () => {
  let folder: string;
  tempDirEach('sb-buildclaim-', (d) => (folder = d));

  it('is pushed to the window when made, and pushed away again when the build made nothing', () => {
    let tell: ((c: { cardId: string; branch: string; made: boolean }) => void) | undefined;
    const h = harness(undefined, folder, {
      startedSessions: {
        peek: () => undefined,
        claim: () => undefined,
        began: () => undefined,
        statusChanged: () => undefined,
        ended: () => undefined,
        onBuildClaim: (cb: typeof tell) => {
          tell = cb;
          return () => undefined;
        },
      },
    });
    expect(tell).toBeDefined();
    const claimsPushed = () => h.pushed.filter((p) => p.channel === 'sessions:worktreeClaims').map((p) => p.payload);

    tell!({ cardId: 'card-orch', branch: 'feature/x', made: true });
    const made = claimsPushed() as { cardId: string; claims: { at: number; branch?: string }[] }[];
    expect(made.map((c) => [c.cardId, c.claims.map((x) => [typeof x.at, x.branch])])).toEqual([
      ['card-orch', [['number', 'feature/x']]],
    ]);
    // a window that loads late pulls the same
    expect(Object.keys(h.call('sessions:worktreeClaimsAll') as object)).toEqual(['card-orch']);

    tell!({ cardId: 'card-orch', branch: 'feature/x', made: false });
    // the card's whole list, now empty: the window's copy drops it too
    expect(claimsPushed().at(-1)).toEqual({ cardId: 'card-orch', claims: [] });
    expect(h.call('sessions:worktreeClaimsAll')).toEqual({});

    // nothing left to take back: nothing pushed
    const before = claimsPushed().length;
    tell!({ cardId: 'card-orch', branch: 'feature/x', made: false });
    expect(claimsPushed()).toHaveLength(before);
  });
});

// #319 — "Allow all (this session)" has to reach BOTH permission channels.
//
// It told `HookListener` and nothing else. That is the whole of the promise for
// a PTY session and none of it for a Direct one: `HookListener.maybeHold`
// returns 'pass' for a stream session BEFORE it consults its allow-all set, so
// the grant sat in a set that could never match. Stream allow-all therefore
// lived only in the renderer — every gated call still had to reach a live
// window, still raised `permission-held` on the way (beep, taskbar flash,
// Events row), and a session whose window was closed could not run a gated tool
// at all.
//
// These use the REAL `ClaudeFedPermissions`, so what is asserted is the wiring end
// to end: one IPC call in, a `control_response` on the transport out, and
// nothing pushed at the renderer in between.
describe('allow-all is granted on both channels (#319)', () => {
  const CARD = 'card-1';
  let dir: string;
  tempDirEach('sb-allowall-', (d) => (dir = d));
  const { card, start } = cardHelpers(() => dir, CARD);

  /** the allow the router sends the CLI when the session answers for itself */
  function autoAllow(requestId: string): Record<string, unknown> {
    return {
      type: 'control_response',
      response: {
        subtype: 'success',
        request_id: requestId,
        response: { behavior: 'allow', updatedInput: { file_path: 'src/app.ts', content: 'x' } },
      },
    };
  }

  // ONE CHANNEL SINCE #952. This asserted that one click reached the hook
  // listener AND the stream router, because telling the hooks alone was the whole
  // of the promise for a PTY session and none of it for a Direct one.
  it('one click reaches the router', () => {
    const { perms } = streamPerms();
    const h = harness(undefined, dir, { prior: card(), streamPermissions: perms });
    start(h);

    h.call('sessions:allowAllSession', 'live-1');

    expect(perms.isAllowAll('live-1')).toBe(true);
  });

  // The behaviour the grant is FOR, through the real router: the CLI is
  // answered here, and the renderer is never told there was a question.
  it('a gated call is then answered at the server, with no bar raised', () => {
    const { perms, sent } = streamPerms();
    const h = harness(undefined, dir, { prior: card(), streamPermissions: perms });
    start(h);
    h.call('sessions:allowAllSession', 'live-1');

    perms.offer('live-1', canUseTool('req-1'));

    expect(sent).toEqual([{ sessionId: 'live-1', msg: autoAllow('req-1') }]);
    expect(asked(h)).toEqual([]); // no sessions:permissionRequest
    expect(perms.pendingRequests()).toEqual([]); // and nothing left holding
  });

  it('without the grant the same call still raises a bar', () => {
    const { perms, sent } = streamPerms();
    const h = harness(undefined, dir, { prior: card(), streamPermissions: perms });
    start(h);

    perms.offer('live-1', canUseTool('req-1'));

    expect(sent).toEqual([]);
    expect(asked(h)).toHaveLength(1);
  });

  // Keyed by LIVE id, so the session that replaces this one asks again — the
  // renderer's semantics (`sessionStore.allowAllByLive`) and the hook
  // listener's, now shared by the third holder of the same fact.
  it('closing the card ends the grant', () => {
    const { perms } = streamPerms();
    const h = harness(undefined, dir, { prior: card(), streamPermissions: perms });
    start(h);
    h.call('sessions:allowAllSession', 'live-1');

    h.call('sessions:closeCard', CARD);

    expect(perms.isAllowAll('live-1')).toBe(false);
  });

  it('a non-string id grants nothing anywhere', () => {
    const { perms } = streamPerms();
    const h = harness(undefined, dir, { prior: card(), streamPermissions: perms });
    start(h);

    h.call('sessions:allowAllSession', 42); // a number where a card id belongs

    expect(h.allowedAll).toEqual([]);
    expect(perms.isAllowAll('live-1')).toBe(false);
  });

  // The PTY-only wiring has to survive it: `streamPermissions` is optional in
  // these deps and was undefined in every test in this file until #202.
  // "Works with no stream router at all" proved the click still reached the HOOK
  // half in a wiring without a stream router (#319). There is no hook half, so
  // what is left to assert is that a wiring without a router does not THROW —
  // `streamPermissions` is optional in `SessionIpcDeps` and the handler must stay
  // fail-open rather than rejecting a click into the renderer.
  it('does not throw in a wiring with no router at all', () => {
    const h = harness(undefined, dir, { prior: card() });
    start(h);

    expect(() => h.call('sessions:allowAllSession', 'live-1')).not.toThrow();
  });
});

// HOW THIS SEAM SAYS NO (issue 347) — the sessions-family twin of what issue 326
// did for `groups:*`.
//
// `sessions:create` and `sessions:rename` were the two channels in this file
// that refused by THROWING, and a throw out of a handler rejects the renderer's
// promise. Every bridge call in the renderer is a bare `void x().then(...)`;
// `SessionGrid`'s spawn effect happens to catch, so the visible behaviour of a
// card that cannot start is unchanged — but `sessions:rename` has no caller at
// all yet, and would have handed the first one written both a TypeError (a
// non-string title reaching `title.trim()`) and a throw (an unknown id reaching
// `mustGet`).
//
// They answer now: `null` means "nothing happened", and the reason is a line in
// the app log — which is where it never used to be, because the broker does not
// catch handler throws and Electron printed them to stderr instead. The refusal
// assertions below are therefore "answered null AND started nothing AND said
// so", which is strictly more than "threw".
describe('a refused sessions call answers null and says why — it never throws (issue 347)', () => {
  let dir: string;
  tempDirEach('sb-ipc-refuse-', (d) => (dir = d));

  /** the refusal warnings, in order, as they land in the app log */
  const refusals = (h: { warn: { mock: { calls: unknown[][] } } }): string[] =>
    h.warn.mock.calls.map((c) => String(c[0])).filter((m) => m.includes('refused'));

  describe('sessions:create', () => {
    it('refuses a call with no cardId or folder, and starts nothing', () => {
      const h = harness(undefined, dir);

      expect(h.call('sessions:create', { title: 'x' })).toBeNull();

      expect(h.created).toEqual([]); // no session asked for
      expect(h.upserted).toEqual([]); // no card written
      expect(h.watched).toEqual([]); // no transcript watched
      expect(refusals(h)).toEqual(['sessions:create refused: cardId and folder are required']);
    });

    it.each([
      ['nothing at all', undefined],
      ['a non-string cardId', { cardId: 7, folder: 'anything', title: 'x' }],
      ['a non-string folder', { cardId: 'card-1', folder: 7, title: 'x' }],
      ['no folder', { cardId: 'card-1', title: 'x' }],
    ])('does not throw on %s', (_what, arg) => {
      const h = harness(undefined, dir);
      expect(() => h.call('sessions:create', arg)).not.toThrow();
      expect(h.call('sessions:create', arg)).toBeNull();
      expect(h.created).toEqual([]);
    });

    // #691, from #333's audit: '' passes `typeof`, binds in `cardOfLive`, and
    // stamps every later hold with a card id no card can match — the
    // silent-park #698 closed, reachable again through one empty string.
    //
    // A REAL folder, deliberately — its own test rather than an `it.each` row,
    // because a row with a made-up folder passes through the folder-not-a-
    // directory refusal whether or not the cardId check exists, and a pin that
    // survives the mutation it was written for is not a pin (the first draft
    // did exactly that; the mutation run caught it).
    it('refuses an EMPTY cardId even with a real folder — nothing binds, nothing spawns', () => {
      const h = harness(undefined, dir);

      expect(h.call('sessions:create', { cardId: '', folder: dir, title: 'x' })).toBeNull();

      expect(h.created).toEqual([]); // no session asked for
      expect(h.upserted).toEqual([]); // no card written
      // and the renderer was never told a card gained a live session
      expect(h.pushed.filter((p) => p.channel === 'sessions:cardsChanged')).toEqual([]);
      // its OWN reason — "required" would be the wrong hint for a field that
      // was present and empty
      expect(refusals(h)).toEqual(['sessions:create refused: cardId must be non-empty']);
    });

    // #691: the autonomy the renderer sends is UNTRUSTED (§5.29). `setAutonomy`
    // has validated with the shared guard since #618; create now does too — but
    // it rejects the VALUE, not the spawn. The field is optional, and a
    // malformed byte must not turn into a card that cannot start; it reads as
    // "the chip never spoke", plus a log line saying what was dropped.
    it('drops an unknown autonomy, says so in the log, and still starts the session', () => {
      const h = harness(undefined, dir);

      const rec = h.call('sessions:create', {
        cardId: 'card-1',
        folder: dir,
        title: 'x',
        autonomy: 'yolo',
      });

      expect(rec).not.toBeNull(); // the spawn happened — no refusal for an optional field
      expect(h.created).toHaveLength(1);
      // ...and the garbage landed NOWHERE a later reader trusts: the persisted
      // card carries no autonomy, exactly as if none had been sent. Every
      // reader of `PersistedSession.autonomy` assumes the union; this is the
      // line that keeps that assumption true. The length check first, so the
      // `?.` cannot answer `undefined` for the wrong reason (an upsert that
      // never happened) and pass vacuously.
      expect(h.upserted).toHaveLength(1);
      expect(h.upserted[0]?.autonomy).toBeUndefined();
      expect(h.warn).toHaveBeenCalledWith('sessions:create sent an unknown autonomy; ignoring it', {
        cardId: 'card-1',
        autonomy: 'yolo',
      });
    });

    // #1289: the mode chip switches a LIVE session too, when its AI has a live
    // switch. The stored choice still lands for the next start either way.
    it('setAutonomy stores the mode AND asks the live session to switch', () => {
      const h = harness(undefined, dir);
      const rec = h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x' }) as { id: string };
      h.call('sessions:setAutonomy', 'card-1', 'plan');
      expect(h.upserted.at(-1)?.autonomy).toBe('plan');
      expect(h.controlCalls).toContainEqual(['setMode', rec.id, 'plan']);
    });

    // issue 2430: a session a PM started on another AI goes through one rule for its
    // mode, at every start and at every change. Claude's keep the way they had.
    describe('the mode of a session a PM started', () => {
      const startedBy = { cardId: 'pm', name: 'PM', at: 'x' };
      const starts = (cap: (pm: string, want?: string) => string, held?: object) => ({
        peek: (id: unknown) => (id === 'st' ? held : undefined),
        claim: () => undefined,
        began: () => undefined,
        statusChanged: () => undefined,
        ended: () => undefined,
        workerMode: cap,
      });
      const card = (providerId: string, over: Partial<PersistedSession> = {}) =>
        priorCard({ folder: dir, identity: { title: 't', folder: dir, providerId }, autonomy: 'full-auto', ...over });
      const again = { cardId: 'card-1', folder: '', title: 't' };

      it('on another AI: what the PM has now, at a later start and when the user picks one', () => {
        const cap = vi.fn(() => 'ask');
        const h = harness(undefined, dir, { prior: card('generic', { startedBy }), startedSessions: starts(cap) });
        h.call('sessions:create', { ...again, folder: dir });
        expect(h.created[0]).toMatchObject({ autonomy: 'ask', started: true });
        expect(cap).toHaveBeenCalledWith('pm', 'full-auto');
        expect(h.upserted.at(-1)?.autonomy).toBe('ask');
        expect(h.call('sessions:setAutonomy', 'card-1', 'auto-edit')).toBe('ask');
        expect(h.upserted.at(-1)?.autonomy).toBe('ask');
        expect(h.controlCalls.at(-1)).toEqual(['setMode', expect.any(String), 'ask']);
        // the window hears of both (issue 2345)
        const said = { channel: 'sessions:cardMode', payload: { cardId: 'card-1', mode: 'ask' } };
        expect(h.pushed.filter((p) => p.channel === 'sessions:cardMode')).toEqual([said, said]);
      });

      // Issue 2345: a card that is open keeps the mode it was started with on its screen
      it('one main puts there itself: the window hears it, after it is stored, as it does of one the user picks', () => {
        const cap = vi.fn((_pm: string, want?: string) => want ?? 'ask');
        const h = harness(undefined, dir, { prior: card('generic', { startedBy }), startedSessions: starts(cap) });
        const said = () => h.pushed.filter((p) => p.channel === 'sessions:cardMode').map((p) => p.payload);
        h.call('sessions:create', { ...again, folder: dir });
        expect(said()).toEqual([]); // nothing changed
        h.setCardMode('card-1', 'plan');
        expect(h.upserted.at(-1)?.autonomy).toBe('plan');
        expect(said()).toEqual([{ cardId: 'card-1', mode: 'plan' }]);
        h.call('sessions:setAutonomy', 'card-1', 'ask');
        expect(said().at(-1)).toEqual({ cardId: 'card-1', mode: 'ask' });
        h.setCardMode('nobody', 'plan');
        expect(said()).toHaveLength(2);
      });

      it('the first start of one, too', () => {
        const held = { startId: 'st', prompt: 'Do it', worker: true, mode: 'auto-edit' };
        const h = harness(undefined, dir, { startedSessions: starts(() => 'plan', held) });
        h.call('sessions:create', { ...again, folder: dir, startId: 'st' });
        // the held start was capped as it was read
        expect(h.created[0]).toMatchObject({ autonomy: 'auto-edit', started: true });
      });

      it.each([
        ['a worker on Claude', 'claude-code', { startedBy }],
        ["the user's own session on another AI", 'generic', {}],
      ])('%s keeps its own', (_what, providerId, over) => {
        const cap = vi.fn(() => 'plan');
        const h = harness(undefined, dir, {
          prior: card(providerId, over),
          startedSessions: starts(cap),
          registered: ['generic', 'claude-code'],
        });
        h.call('sessions:create', { ...again, folder: dir });
        expect(h.created[0].autonomy).toBe('full-auto');
        expect(h.created[0]).not.toHaveProperty('started');
        expect(h.call('sessions:setAutonomy', 'card-1', 'auto-edit')).toBe('auto-edit');
        expect(cap).not.toHaveBeenCalled();
      });
    });

    it('setAutonomy on a card with no live session only stores it, and an unknown mode reaches nothing', () => {
      const h = harness(undefined, dir);
      h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x' });
      h.call('sessions:setAutonomy', 'card-2', 'plan');
      h.call('sessions:setAutonomy', 'card-1', 'yolo');
      expect(h.controlCalls.filter((c) => c[0] === 'setMode')).toEqual([]);
    });

    it('a KNOWN autonomy still lands on the card — the guard filters, it does not eat', () => {
      const h = harness(undefined, dir);

      h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x', autonomy: 'plan' });

      expect(h.upserted[0]?.autonomy).toBe('plan');
      expect(h.warn).not.toHaveBeenCalledWith(
        'sessions:create sent an unknown autonomy; ignoring it',
        expect.anything()
      );
    });

    // #1804: Settings ▸ Sessions ▸ New sessions start in. The renderer sends
    // the setting's mode for a brand-new card; main starts the session at it,
    // which the provider turns into `--permission-mode` (`claude.test.ts`).
    it.each(['plan', 'auto-edit'] as const)('a brand-new card sent %s is started at it (#1804)', (mode) => {
      const h = harness(undefined, dir);
      h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x', autonomy: mode });
      expect(h.created[0]?.autonomy).toBe(mode);
      expect(h.upserted[0]?.autonomy).toBe(mode);
    });

    // ...and a RESTORED card keeps its own mode whatever the setting says now:
    // the card's record wins over what the renderer sends (`prior ?? template
    // ?? sent`), so a restart never moves a session onto the setting's mode.
    it('a restored card starts at its own mode, not the one the renderer sends (#1804)', () => {
      const h = harness(undefined, dir, { prior: priorCard({ folder: dir, autonomy: 'ask' }) });
      h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x', autonomy: 'auto-edit' });
      expect(h.created[0]?.autonomy).toBe('ask');
      expect(h.upserted.at(-1)?.autonomy).toBe('ask');
    });

    // Issue 1651: the person's own Claude options. The card's own (kept for
    // resume) beat what a new card was made with, which beats the setting;
    // every source is checked here, and a refused line is dropped with a log
    // line rather than refusing the start. The argv itself is `claude.test.ts`.
    describe('extra Claude command-line options (issue 1651)', () => {
      const setting = (lines: string[]) => ({ get: () => lines, set: () => undefined });
      const claude = { defaultProviderId: 'claude-code' };

      it('a card with none of its own starts with the setting, and keeps following it', () => {
        const h = harness(undefined, dir, { ...claude, claudeExtraArgs: setting(['--model opus', '--brief']) });
        h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x' });
        expect(h.created[0]?.extraArgs).toEqual(['--model opus', '--brief']);
        // nothing stored on the card: the next start reads the setting again
        expect(h.upserted.at(-1)?.claudeExtraArgs).toBeUndefined();
      });

      it("a new card's own options beat the setting and are kept on the card", () => {
        const h = harness(undefined, dir, { ...claude, claudeExtraArgs: setting(['--brief']) });
        h.call('sessions:create', {
          cardId: 'card-1',
          folder: dir,
          title: 'x',
          claudeExtraArgs: ['--effort high'],
        });
        expect(h.created[0]?.extraArgs).toEqual(['--effort high']);
        expect(h.upserted.at(-1)?.claudeExtraArgs).toEqual(['--effort high']);
      });

      it('an empty list of its own means none, whatever the setting says', () => {
        const h = harness(undefined, dir, { ...claude, claudeExtraArgs: setting(['--brief']) });
        h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x', claudeExtraArgs: [] });
        expect(h.created[0]?.extraArgs).toBeUndefined();
        expect(h.upserted.at(-1)?.claudeExtraArgs).toEqual([]);
      });

      it("a restored card starts with its own kept options, not the setting's or what the window sends", () => {
        const h = harness(undefined, dir, {
          ...claude,
          prior: {
            ...priorCard({ folder: dir }),
            identity: { title: 'x', folder: dir, providerId: 'claude-code' },
            claudeExtraArgs: ['--chrome'],
          },
          claudeExtraArgs: setting(['--brief']),
        });
        h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x', claudeExtraArgs: ['--effort low'] });
        expect(h.created[0]?.extraArgs).toEqual(['--chrome']);
        expect(h.upserted.at(-1)?.claudeExtraArgs).toEqual(['--chrome']);
      });

      it('checks every source again: a refused line is dropped and logged, and the session still starts', () => {
        const h = harness(undefined, dir, {
          ...claude,
          // as a hand-edited workspace file could hold it
          claudeExtraArgs: setting(['--permission-mode bypassPermissions', 'purge', '--brief']),
        });
        const rec = h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x' });
        expect(rec).toBeTruthy();
        expect(h.created[0]?.extraArgs).toEqual(['--brief']);
        expect(h.warn).toHaveBeenCalledWith(
          'some extra Claude options were refused; the session starts without them',
          expect.objectContaining({ refused: ['permissions: --permission-mode bypassPermissions', 'not-an-option: purge'] })
        );
        // ...and a refused line sent by the window is not kept on the card either
        const h2 = harness(undefined, dir, claude);
        h2.call('sessions:create', {
          cardId: 'card-1',
          folder: dir,
          title: 'x',
          claudeExtraArgs: ['--settings=x.json', '--chrome', 7],
        });
        expect(h2.created[0]?.extraArgs).toEqual(['--chrome']);
        expect(h2.upserted.at(-1)?.claudeExtraArgs).toEqual(['--chrome']);
      });

      it("an option Claude Code refused is taken out of the card's OWN options, so Restart works", () => {
        const h = harness(undefined, dir, claude);
        h.call('sessions:create', {
          cardId: 'card-1',
          folder: dir,
          title: 'x',
          claudeExtraArgs: ['--brief', '--zz-nope'],
        });
        h.fireExit('live-1', 1, { extraArgs: ['--brief', '--zz-nope'], refusedExtraArg: '--zz-nope' });
        expect(h.upserted.at(-1)?.claudeExtraArgs).toEqual(['--brief']);
        expect(h.pushed.filter((p) => p.channel === 'sessions:exited').at(-1)?.payload).toEqual({
          sessionId: 'live-1',
          code: 1,
          crashed: true,
          extraArgs: ['--brief', '--zz-nope'],
          refusedExtraArg: '--zz-nope',
          refusedExtraArgDropped: true,
        });
      });

      it('one from the setting is left alone: the card says where to take it out', () => {
        let stored = ['--zz-nope'];
        const h = harness(undefined, dir, {
          ...claude,
          claudeExtraArgs: { get: () => stored, set: (l: string[]) => void (stored = l) },
        });
        h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x' });
        const writes = h.upserted.length;
        h.fireExit('live-1', 1, { extraArgs: ['--zz-nope'], refusedExtraArg: '--zz-nope' });
        expect(stored).toEqual(['--zz-nope']);
        expect(h.upserted.length).toBe(writes);
        expect(h.pushed.filter((p) => p.channel === 'sessions:exited').at(-1)?.payload).not.toHaveProperty(
          'refusedExtraArgDropped'
        );
      });

      it('only a Claude session gets them', () => {
        const h = harness(undefined, dir, { claudeExtraArgs: setting(['--brief']) });
        h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x' });
        expect(h.created[0]?.extraArgs).toBeUndefined();
      });
    });

    // Issue 1824: a session started by a session starts in the mode main
    // decided for it (its starter's, or a stricter one the starter asked for),
    // whatever the window sent, and takes the starter's allow-all when main
    // said so. The grant is pushed to the window so it shows on the card.
    it('a started session takes the mode and the allow-all main decided, over what the window sent (issue 1824)', () => {
      const { perms } = streamPerms();
      const asked: unknown[][] = [];
      const began: unknown[][] = [];
      const h = harness(undefined, dir, {
        streamPermissions: perms,
        startedSessions: {
          peek: (...a: unknown[]) => {
            asked.push(a);
            return a[0] === 'start-1'
              ? { startId: 'start-1', prompt: 'Do the ticket', mode: 'auto-edit', allowAll: true }
              : undefined;
          },
          claim: () => undefined,
          began: (...a: unknown[]) => void began.push(a),
          statusChanged: () => undefined,
          ended: () => undefined,
        },
      });
      const rec = h.call('sessions:create', {
        cardId: 'card-1',
        folder: dir,
        title: 'worker',
        startId: 'start-1',
        autonomy: 'ask',
      }) as { id: string };

      expect(h.upserted[0]?.autonomy).toBe('auto-edit');
      expect(h.created[0]?.autonomy).toBe('auto-edit');
      // main checked the start against this folder and this card, not the id alone
      expect(asked[0]).toEqual(['start-1', dir, 'card-1']);
      expect(perms.isAllowAll(rec.id)).toBe(true);
      expect(h.pushed.some((p) => p.channel === 'sessions:standingGrantsChanged')).toBe(true);
      expect(began).toHaveLength(1);
    });

    // Issue 2143: a PM session and its worker sessions run on Claude, whatever
    // the user's default AI is. A name that is not set up never costs the start.
    it('a held start that names its AI runs on it, and on the default when that AI is not set up (issue 2143)', () => {
      const on = (ai: string | undefined, registered: boolean): string | undefined => {
        const h = harness(undefined, dir, {
          registered: ['generic', ...(registered ? ['named-ai'] : [])],
          startedSessions: {
            peek: () => ({ startId: 'start-1', prompt: 'x', ...(ai ? { ai } : {}) }),
            claim: () => undefined,
            began: () => undefined,
            statusChanged: () => undefined,
            ended: () => undefined,
          },
        });
        h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'w', startId: 'start-1' });
        return h.upserted[0]?.identity.providerId;
      };
      const usual = on(undefined, true);
      expect(usual).toBeTruthy();
      expect(on('named-ai', true)).toBe('named-ai');
      expect(on('named-ai', false)).toBe(usual);
    });

    // Issue 1860: the effort a started session was put on goes to the window
    // with its card, for the card to keep like a hand-picked level.
    it('a started session put on an effort tells the window its card and the level that took (issue 1860)', async () => {
      const began: unknown[][] = [];
      const h = harness(undefined, dir, {
        startedSessions: {
          peek: (...a: unknown[]) =>
            a[0] === 'start-1' ? { startId: 'start-1', prompt: 'Do the ticket', settings: { effort: 'xhigh' } } : undefined,
          claim: () => undefined,
          began: (...a: unknown[]) => void began.push(a),
          statusChanged: () => undefined,
          ended: () => undefined,
        },
      });
      const rec = h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'worker', startId: 'start-1' }) as {
        id: string;
      };
      await vi.waitFor(() => expect(began).toHaveLength(1));
      expect(h.controlCalls).toContainEqual(['setEffort', rec.id, 'xhigh']);
      const sets = h.pushed.filter((p) => p.channel === 'sessions:effortSet');
      expect(sets.map((p) => p.payload)).toEqual([{ sessionId: rec.id, cardId: 'card-1', level: 'xhigh' }]);
      // and its prompts waited for it, the task included (issue 1875)
      expect(h.holds.map((x) => x.id)).toEqual([rec.id]);
    });

    // Issue 2145: a worker session whose first message is a start command.
    describe('a start command (issue 2145)', () => {
      const begin = async (commands?: unknown, settings?: unknown) => {
        const began: unknown[][] = [];
        const h = harness(undefined, dir, {
          commands,
          startedSessions: {
            peek: () => ({
              startId: 'start-1',
              prompt: '/start-ticket 12',
              command: 'start-ticket',
              standing: 'Report back.',
              ...(settings ? { settings } : {}),
            }),
            claim: () => undefined,
            began: (...a: unknown[]) => void began.push(a),
            statusChanged: () => undefined,
            ended: () => undefined,
          },
        });
        const rec = h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'w', startId: 'start-1' }) as {
          id: string;
        };
        await vi.waitFor(() => expect(began).toHaveLength(1));
        return { h, rec, began: began[0] };
      };

      it('is sent alone once the session says it has it, after its settings, and the rest is kept on the card', async () => {
        const { h, rec, began } = await begin(undefined, { effort: 'high' });
        const calls = h.controlCalls.map((c) => c[0]).filter((c) => c === 'setEffort' || c === 'listCommands');
        expect(calls).toEqual(['setEffort', 'listCommands']);
        expect(h.submitted).toEqual([{ id: rec.id, text: '/start-ticket 12' }]);
        expect(began.slice(3)).toEqual([true, [], undefined]);
        expect(h.created[0].appendSystemPrompt).toBe('Report back.');
        expect(h.upserted[0]?.standing).toBe('Report back.');
        // anything typed meanwhile waits behind it
        expect(h.holds.map((x) => x.id)).toEqual([rec.id]);
      });

      it('that is not there is not sent: the CLI would hand the text to the model as a question', async () => {
        const { h, began } = await begin({ ok: true, response: { commands: ['clear'] } });
        expect(h.submitted).toEqual([]);
        expect(began.slice(3)).toEqual([false, [], 'start-ticket']);
      });

      it('typed into while it was being looked for, the session counts as at work once the link is there', async () => {
        const order: unknown[][] = [];
        const h = harness(undefined, dir, {
          commands: { ok: true, response: { commands: ['clear'] } },
          status: 'working',
          startedSessions: {
            peek: () => ({ startId: 'start-1', prompt: '/start-ticket 12', command: 'start-ticket', standing: 'Report back.' }),
            claim: () => undefined,
            began: () => void order.push(['began']),
            statusChanged: (...a: unknown[]) => void order.push(['status', ...a]),
            ended: () => undefined,
          },
        });
        const rec = h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'w', startId: 'start-1' }) as { id: string };
        await vi.waitFor(() => expect(order.some((o) => o[0] === 'began')).toBe(true));
        expect(order.slice(order.findIndex((o) => o[0] === 'began'))).toEqual([['began'], ['status', rec.id, 'working']]);
      });

      it('is sent when the session will not say, and the starter hears it was not checked', async () => {
        const { h, began } = await begin({ ok: false, reason: 'timeout', message: 'x' });
        expect(h.submitted).toHaveLength(1);
        expect(began.slice(3)).toEqual([true, [expect.stringContaining('could not check')], undefined]);
      });

      it('its instructions go in again whenever the card is started again', () => {
        const h = harness(undefined, dir, {
          prior: {
            id: 'card-1',
            identity: { folder: dir, title: 'w', providerId: 'generic', nativeSessionId: 'mine' },
            standing: 'Report back.',
          } as unknown as PersistedSession,
        });
        h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'w' });
        expect(h.created[0].appendSystemPrompt).toBe('Report back.');
        expect(h.upserted[0]?.standing).toBe('Report back.');
      });

      it('no other session is given any', () => {
        const h = harness(undefined, dir);
        h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'w' });
        expect(h.created[0]).not.toHaveProperty('appendSystemPrompt');
        expect(h.upserted[0]).not.toHaveProperty('standing');
        expect(h.controlCalls.some((c) => c[0] === 'listCommands')).toBe(false);
      });
    });

    // Issue 1875: main, not the chip, puts a card's kept level back when the
    // card's session is spawned, so a worker restored in the background and
    // prompted before its tab is ever opened runs on it.
    describe('a card’s kept effort is put back by main at spawn (issue 1875)', () => {
      it('the kept level is set before anything else, its prompts are held for it, and the window hears the level that took', async () => {
        const asked: string[] = [];
        const h = harness(undefined, dir, {
          savedEffort: (cardId) => (asked.push(cardId), 'xhigh'),
        });
        const rec = h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'worker' }) as { id: string };
        expect(asked).toEqual(['card-1']);
        // written synchronously, inside the spawn handler: nothing can be ahead of it
        expect(h.controlCalls[0]).toEqual(['setEffort', rec.id, 'xhigh']);
        expect(h.holds).toHaveLength(1);
        expect(h.holds[0]).toMatchObject({ id: rec.id, capMs: 20_000 });
        // the hold lifts when the set has answered
        await expect(h.holds[0].until).resolves.toEqual([]);
        await vi.waitFor(() =>
          expect(h.pushed.filter((p) => p.channel === 'sessions:effortSet').map((p) => p.payload)).toEqual([
            { sessionId: rec.id, cardId: 'card-1', level: 'xhigh' },
          ])
        );
      });

      it('a card that keeps no level is started exactly as before: no set, no hold', () => {
        const h = harness(undefined, dir, { savedEffort: () => undefined });
        h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'worker' });
        expect(h.controlCalls.some((c) => c[0] === 'setEffort')).toBe(false);
        expect(h.holds).toEqual([]);
        expect(h.pushed.some((p) => p.channel === 'sessions:effortSet')).toBe(false);
      });

      it('a level the session refuses still lifts the hold, keeps nothing new and only tells the chip to read again', async () => {
        const h = harness(undefined, dir, {
          savedEffort: () => 'max',
          setEffortVerdict: { ok: false, reason: 'refused', message: 'the session did not take "max"' },
        });
        const rec = h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'worker' }) as { id: string };
        const problems = (await h.holds[0].until) as string[];
        expect(problems).toHaveLength(1);
        expect(problems[0]).toContain('did NOT take the effort max');
        const sets = h.pushed.filter((p) => p.channel === 'sessions:effortSet').map((p) => p.payload);
        expect(sets).toEqual([{ sessionId: rec.id }]);
        // `info`: a model without the level refuses it on every start
        expect(h.logInfo).toHaveBeenCalledWith(
          'the effort level this card keeps was not put back',
          expect.objectContaining({ cardId: 'card-1', level: 'max' })
        );
      });

      it('a store that throws costs the card its level, never its start', () => {
        const h = harness(undefined, dir, {
          savedEffort: () => {
            throw new Error('blob unreadable');
          },
        });
        const rec = h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'worker' }) as { id: string } | null;
        expect(rec?.id).toBeTruthy();
        expect(h.controlCalls.some((c) => c[0] === 'setEffort')).toBe(false);
        expect(h.holds).toEqual([]);
      });

      it('a started session runs on what its starter asked for; the card’s kept level is not consulted', async () => {
        const asked: string[] = [];
        const began: unknown[][] = [];
        const h = harness(undefined, dir, {
          savedEffort: (cardId) => (asked.push(cardId), 'low'),
          startedSessions: {
            peek: (...a: unknown[]) =>
              a[0] === 'start-1' ? { startId: 'start-1', prompt: 'Do the ticket', settings: { effort: 'high' } } : undefined,
            claim: () => undefined,
            began: (...a: unknown[]) => void began.push(a),
            statusChanged: () => undefined,
            ended: () => undefined,
          },
        });
        const rec = h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'worker', startId: 'start-1' }) as {
          id: string;
        };
        await vi.waitFor(() => expect(began).toHaveLength(1));
        expect(asked).toEqual([]);
        expect(h.controlCalls.filter((c) => c[0] === 'setEffort')).toEqual([['setEffort', rec.id, 'high']]);
        // the task went in after the settings, as before
        expect(h.submitted).toEqual([{ id: rec.id, text: 'Do the ticket' }]);
      });
    });

    it('a start main does not know keeps what the window sent and gets no allow-all (issue 1824)', () => {
      const { perms } = streamPerms();
      const h = harness(undefined, dir, {
        streamPermissions: perms,
        startedSessions: {
          peek: () => undefined,
          claim: () => undefined,
          began: () => undefined,
          statusChanged: () => undefined,
          ended: () => undefined,
        },
      });
      const rec = h.call('sessions:create', {
        cardId: 'card-1',
        folder: dir,
        title: 'x',
        startId: 'made-up',
        autonomy: 'plan',
      }) as { id: string };
      expect(h.upserted[0]?.autonomy).toBe('plan');
      expect(perms.isAllowAll(rec.id)).toBe(false);
    });

    // The check now runs BEFORE the spawn, so it must not be able to cost a
    // card its start (fail-open): it starts as an ordinary session.
    it('a started-session check that throws still starts the session, as an ordinary one (issue 1824)', () => {
      const { perms } = streamPerms();
      const h = harness(undefined, dir, {
        streamPermissions: perms,
        startedSessions: {
          peek: () => {
            throw new Error('store exploded');
          },
          claim: () => undefined,
          began: () => undefined,
          statusChanged: () => undefined,
          ended: () => undefined,
        },
      });
      const rec = h.call('sessions:create', {
        cardId: 'card-1',
        folder: dir,
        title: 'x',
        startId: 'start-1',
        autonomy: 'plan',
      }) as { id: string };
      expect(h.created).toHaveLength(1);
      expect(h.upserted[0]?.autonomy).toBe('plan');
      expect(perms.isAllowAll(rec.id)).toBe(false);
    });

    it('a started session with a mode but no allow-all gets the mode alone (issue 1824)', () => {
      const { perms } = streamPerms();
      const h = harness(undefined, dir, {
        streamPermissions: perms,
        startedSessions: {
          peek: () => ({ startId: 'start-1', prompt: 'p', mode: 'plan' }),
          claim: () => undefined,
          began: () => undefined,
          statusChanged: () => undefined,
          ended: () => undefined,
        },
      });
      const rec = h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x', startId: 'start-1' }) as {
        id: string;
      };
      expect(h.upserted[0]?.autonomy).toBe('plan');
      expect(perms.isAllowAll(rec.id)).toBe(false);
    });

    // THE REACHABLE ONE. Nothing has to go wrong for a user to arrive here: a
    // card is persisted with its folder, and that folder can be renamed,
    // deleted, or sitting on a drive that is not plugged in by the time the card
    // is looked at again. It used to reach `throw new Error('folder is not a
    // directory')`.
    it('refuses a folder that is not there — the card whose folder moved', () => {
      const h = harness(undefined, dir);
      const gone = path.join(dir, 'this-folder-was-deleted');

      // named since issue 2190: the card offers to choose its new folder
      expect(h.call('sessions:create', { cardId: 'card-1', folder: gone, title: 'x' })).toEqual({
        notStarted: { reason: 'folder-missing', folder: gone },
      });

      expect(h.created).toEqual([]);
      expect(h.upserted).toEqual([]);
      // the folder is IN the log line's fields, which is the point of logging it
      // here rather than leaving it to Electron's stderr
      expect(h.warn).toHaveBeenCalledWith('sessions:create refused: folder is not a directory', {
        cardId: 'card-1',
        folder: gone,
      });
    });

    it('says when the whole drive is missing, which may only be disconnected (issue 2190)', async () => {
      const h = harness(undefined, dir);
      // no volume can be called this: a share's root on Windows, a mount elsewhere
      const gone = process.platform === 'win32' ? '\\\\?\\nowhere-2190\\app' : '/mnt/nowhere-2190/app';
      const answer = await h.call('sessions:create', { cardId: 'card-1', folder: gone, title: 'x' });
      expect(answer).toEqual({ notStarted: { reason: 'folder-missing', folder: gone, driveMissing: true } });
      expect(isSessionNotStarted(answer)).toBe(true);
    });

    it('does not hold the app up for a share that does not answer, and says so (issue 2190)', async () => {
      const h = harness(undefined, dir);
      const share = '\\\\dead-2190\\share\\app';
      const stat = vi.spyOn(fs.promises, 'stat').mockImplementation(() => new Promise(() => {}));
      const sync = vi.spyOn(fs, 'statSync');
      try {
        const answer = h.call('sessions:create', { cardId: 'card-1', folder: share, title: 'x' });
        expect(answer).toBeInstanceOf(Promise);
        expect(await answer).toEqual({ notStarted: { reason: 'folder-missing', folder: share, noAnswer: true } });
        expect(sync.mock.calls.filter(([p]) => String(p).includes('dead-2190'))).toEqual([]);
      } finally {
        stat.mockRestore();
        sync.mockRestore();
      }
    });

    // the folder is asked about first, which can take seconds; a close must not
    // lose against the start behind it (issues 2316 and 2380)
    it.each(['closed', 'removed', 'left alone'] as const)('a card that is %s while its folder is looked at', async (what) => {
      const h = harness(undefined, dir, {
        prior: priorCard({ folder: dir, pm: true }),
        isProjectPm: (cardId) => what === 'closed' && cardId === 'card-1',
      });
      let answered = (): void => {};
      const real = fs.promises.stat.bind(fs.promises);
      const stat = vi.spyOn(fs.promises, 'stat').mockImplementation((async (p: string) => {
        if (!String(p).includes('slow-2380')) return real(p);
        await new Promise<void>((go) => (answered = go));
        throw Object.assign(new Error('no'), { code: 'ENOENT' });
      }) as never);
      try {
        // the record has it in `dir`, the saved layout on a share that is gone
        const start = h.call('sessions:create', { cardId: 'card-1', folder: '\\\\slow-2380\\share\\app', title: 'x' });
        expect(start).toBeInstanceOf(Promise);
        if (what === 'closed') h.call('sessions:closeCard', 'card-1');
        if (what === 'removed') h.closeForGood('card-1');
        const over = setInterval(() => answered(), 1);
        const got = await (start as Promise<unknown>).finally(() => clearInterval(over));
        if (what === 'left alone') {
          expect(got).toMatchObject({ identity: { folder: dir } });
          expect(h.created).toHaveLength(1);
        } else {
          expect(got).toBeNull();
          expect(h.created).toEqual([]);
          expect(h.upserted).toEqual([]);
        }
        expect(h.removedCards).toEqual(what === 'removed' ? ['card-1'] : []);
      } finally {
        stat.mockRestore();
      }
    });

    it('starts where the card was moved to when the saved layout still names the old folder (issue 2190)', () => {
      const h = harness(undefined, dir, { prior: priorCard({ folder: dir }) });
      const gone = path.join(dir, 'its-old-place');
      expect(h.call('sessions:create', { cardId: 'card-1', folder: gone, title: 'x' })).toMatchObject({
        identity: { folder: dir },
      });
      // ...and only then: a folder that is there is where it starts
      const other = path.join(dir, 'other');
      fs.mkdirSync(other);
      const h2 = harness(undefined, dir, { prior: priorCard({ folder: dir }) });
      expect(h2.call('sessions:create', { cardId: 'card-1', folder: other, title: 'x' })).toMatchObject({
        identity: { folder: other },
      });
    });

    it('refuses a FILE that is not a directory, for the same reason', () => {
      const h = harness(undefined, dir);
      const file = path.join(dir, 'a-file.txt');
      fs.writeFileSync(file, 'not a folder');

      expect(h.call('sessions:create', { cardId: 'card-1', folder: file, title: 'x' })).toBeNull();
      expect(h.created).toEqual([]);
    });

    // The other half: the input was fine and the SPAWN failed. The manager throws
    // for a provider adapter it does not have, a transport it cannot resolve and
    // a spawn that fails — correct for its main-process callers, and something
    // this handler has to turn into an answer.
    it('answers null when the spawn itself fails, and binds or persists nothing', () => {
      const h = harness(undefined, dir, { throwOnSpawn: true });

      expect(h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x' })).toBeNull();

      expect(h.upserted).toEqual([]); // no card record for a session that never started
      expect(h.watched).toEqual([]); // nothing watched
      // and the renderer was NOT told a card gained a live session
      expect(h.pushed.filter((p) => p.channel === 'sessions:cardsChanged')).toEqual([]);
    });

    it('logs a failed spawn as an ERROR with the reason — a warning is for input we declined', () => {
      const h = harness(undefined, dir, { throwOnSpawn: true });

      h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x' });

      expect(h.logError).toHaveBeenCalledTimes(1);
      const [msg, fields] = h.logError.mock.calls[0] as [string, Record<string, unknown>];
      expect(msg).toContain('sessions:create');
      expect(fields.cardId).toBe('card-1');
      expect(fields.folder).toBe(dir);
      expect(String(fields.error)).toContain('spawn exploded');
      expect(refusals(h)).toEqual([]); // not a refusal — a failure
    });

    it('a failed spawn does not throw, so a later look at the card can still start it', () => {
      // fail-open (P6): one bad start does not poison the card
      const h = harness(undefined, dir, { throwOnSpawn: true });
      expect(() =>
        h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x' })
      ).not.toThrow();
    });

    it('still starts a session it accepts, and warns about nothing', () => {
      const h = harness(undefined, dir);

      const rec = h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 'x' }) as {
        id: string;
      };

      expect(rec.id).toBe('live-1');
      expect(h.created).toHaveLength(1);
      expect(refusals(h)).toEqual([]);
    });
  });

  describe('sessions:rename', () => {
    it('refuses a non-string session id and renames nothing', () => {
      const h = harness(undefined, dir, { liveIds: ['live-1'] });

      expect(h.call('sessions:rename', 42, 'new name')).toBeNull();

      expect(h.renamed).toEqual([]);
      expect(refusals(h)).toEqual(['sessions:rename refused: session id must be a string']);
    });

    it('refuses a non-string title — the TypeError that used to come out of trim()', () => {
      const h = harness(undefined, dir, { liveIds: ['live-1'] });

      expect(h.call('sessions:rename', 'live-1', 42)).toBeNull();

      expect(h.renamed).toEqual([]);
      expect(refusals(h)).toEqual(['sessions:rename refused: title must be a string']);
    });

    // The `session-manager.ts` throw issue 326's worker reported: `mustGet`. The
    // id can be stale for honest reasons — a session that exited while a rename
    // was in flight — so it is answered, not thrown.
    it('answers null for a session it does not know, without throwing', () => {
      const h = harness(undefined, dir);

      expect(() => h.call('sessions:rename', 'ghost', 'new name')).not.toThrow();
      expect(h.call('sessions:rename', 'ghost', 'new name')).toBeNull();
      expect(h.upserted).toEqual([]);
    });

    it('still renames a session it knows, and answers the record', () => {
      const h = harness(undefined, dir, { liveIds: ['live-1'] });

      const rec = h.call('sessions:rename', 'live-1', 'a better name') as { id: string };

      expect(rec.id).toBe('live-1');
      expect(h.renamed).toEqual([{ id: 'live-1', title: 'a better name' }]);
      expect(refusals(h)).toEqual([]);
    });

    it('a blank title is not a refusal to shout about — the manager drops it', () => {
      // `sessions:renameCard` applies the same rule (#294): a blank rename is an
      // edit that went nowhere, not bad input
      const h = harness(undefined, dir, { liveIds: ['live-1'] });

      h.call('sessions:rename', 'live-1', '   ');

      expect(refusals(h)).toEqual([]);
    });
  });
});

// #404 — the seam a session's resume identity rides through. The manager
// learns `nativeSessionId` from two writers (a hook's SessionStart, and since
// #404 the stream's own `system:init`); HERE is where the learned id becomes
// durable: persisted onto the card for the next boot's `--resume`, and handed
// to the transcript watcher so a /clear rebinds with its cause. Untested until
// #404 — the fake manager swallowed the subscription, so nothing pinned that
// the listener was wired at all.
describe('a learned native id reaches the card and the watcher (#404)', () => {
  const CARD = 'card-1';
  let dir: string;
  tempDirEach('sb-nativeid-', (d) => (dir = d));
  const { card, start } = cardHelpers(() => dir, CARD);

  it('persists the id onto the card, so --resume survives a relaunch', () => {
    const h = harness(undefined, dir, { prior: card() });
    start(h);

    h.fireNativeId('live-1', 'native-9');

    expect(h.upserted.at(-1)?.nativeSessionId).toBe('native-9');
  });

  it("tells the transcript watcher, cause included — the /clear rebind's whole input", () => {
    const h = harness(undefined, dir, { prior: card() });
    start(h);

    h.fireNativeId('live-1', 'native-9');
    h.fireNativeId('live-1', 'native-10', 'clear');

    expect(h.nativeIdsSet).toEqual([
      { sessionId: 'live-1', nativeId: 'native-9', cause: undefined },
      { sessionId: 'live-1', nativeId: 'native-10', cause: 'clear' },
    ]);
  });

  it('an id with no card behind it still reaches the watcher, and throws nothing', () => {
    const h = harness(undefined, dir);

    expect(() => h.fireNativeId('live-ghost', 'native-9')).not.toThrow();

    expect(h.nativeIdsSet).toEqual([
      { sessionId: 'live-ghost', nativeId: 'native-9', cause: undefined },
    ]);
    expect(h.upserted).toEqual([]); // no card to write
  });
});

// Session find (P2-E17-01, §5.31). The engine has its own test file; what is
// pinned here is the WIRING — the scope arrives as session ids, and main is what
// turns an id into a file. A renderer that could name the path would be able to
// read a transcript no card is showing.
describe('transcripts:search resolves a scope of sessions to files', () => {
  let dir: string;
  tempDirEach('sb-ipc-find-', (d) => (dir = d));

  const caps = { transcripts: { projectsRoot: () => '/root' } };
  const line = (text: string): string =>
    JSON.stringify({
      type: 'assistant',
      message: { role: 'assistant', content: [{ type: 'text', text }] },
    });

  const write = (name: string, texts: string[]): string => {
    const file = path.join(dir, name);
    fs.writeFileSync(file, texts.map(line).join('\n') + '\n');
    return file;
  };

  it('scans the transcript the watcher says the session is bound to', async () => {
    const file = write('a.jsonl', ['nothing here', 'the FOUNDLING is here']);
    const h = harness(caps, dir, { liveIds: ['live-1'], transcriptFiles: { 'live-1': file } });

    const r = (await h.call('transcripts:search', {
      sessionIds: ['live-1'],
      query: { term: 'FOUNDLING' },
    })) as { total: number; hits: Array<{ sessionId: string; blockIndex: number }> };

    expect(r.total).toBe(1);
    expect(r.hits[0]).toMatchObject({ sessionId: 'live-1', blockIndex: 2 });
  });

  it('answers a session with no bound transcript with an empty, unsearched group', async () => {
    const h = harness(caps, dir, { liveIds: ['live-1'] });

    const r = (await h.call('transcripts:search', {
      sessionIds: ['live-1'],
      query: { term: 'anything' },
    })) as { total: number; groups: Array<{ searched: boolean }> };

    expect(r.total).toBe(0);
    expect(r.groups[0].searched).toBe(false);
  });

  it('takes a LIST — the scope §10 extends rather than replaces', async () => {
    const a = write('a.jsonl', ['SHARED once']);
    const b = write('b.jsonl', ['SHARED twice', 'and SHARED again']);
    const h = harness(caps, dir, {
      liveIds: ['live-1', 'live-2'],
      transcriptFiles: { 'live-1': a, 'live-2': b },
    });

    const r = (await h.call('transcripts:search', {
      sessionIds: ['live-1', 'live-2'],
      query: { term: 'SHARED' },
    })) as { total: number; groups: Array<{ sessionId: string; hits: number }> };

    expect(r.total).toBe(3);
    expect(r.groups.map((g) => [g.sessionId, g.hits])).toEqual([
      ['live-1', 1],
      ['live-2', 2],
    ]);
  });

  it('survives a caller that sends nonsense, the way every channel here does', async () => {
    const h = harness(caps, dir, { liveIds: ['live-1'] });

    for (const bad of [undefined, null, 'a string', 42, { sessionIds: 'not-a-list' }, {}]) {
      const r = (await h.call('transcripts:search', bad)) as { hits: unknown[]; groups: unknown[] };
      expect(r.hits).toEqual([]);
      expect(r.groups).toEqual([]);
    }
  });

  it('reports a bad regex rather than rejecting the renderer’s promise', async () => {
    const file = write('a.jsonl', ['anything at all']);
    const h = harness(caps, dir, { liveIds: ['live-1'], transcriptFiles: { 'live-1': file } });

    const r = (await h.call('transcripts:search', {
      sessionIds: ['live-1'],
      query: { term: '[', regex: true },
    })) as { error?: { code: string } };

    expect(r.error?.code).toBe('bad-pattern');
  });
});

// A stream session's transcript is still on disk and still complete — only its
// FEED comes from somewhere else (P2-E18-10). So find searches it, and — since
// #458 — offers a jump into it as well, because the two are lined up on the
// API's own message ids rather than on a timestamp only the file has.
//
// This is the WIRING test: the routing that hands the engine a stream session's
// blocks instead of the watcher's. `transcripts/search.test.ts` is where the
// alignment itself is proved, against the real captured transcript.
describe('transcripts:search over a stream session (P2-E17-01, #458)', () => {
  let dir: string;
  tempDirEach('sb-ipc-find-stream-', (d) => (dir = d));

  const answer = (id: string): Record<string, unknown> => ({
    role: 'assistant',
    id,
    content: [{ type: 'text', text: 'a STREAMED answer' }],
  });

  type Answer = {
    total: number;
    hits: Array<{ seq?: number; earlierThanLoaded: boolean }>;
    groups: Array<{ searched: boolean; aligned: boolean }>;
  };

  /** The file the CLI wrote, and the Feed the stream built from the same turn. */
  function directSession(message: Record<string, unknown>, name: string): ReturnType<typeof harness> {
    const file = path.join(dir, name);
    fs.writeFileSync(
      file,
      // The FILE stamps a time. The STREAM cannot, which is the whole gap.
      JSON.stringify({ type: 'assistant', timestamp: '2026-08-11T00:00:00.000Z', message }) + '\n'
    );
    const streamFeed = new ClaudeFedFeed();
    const h = harness({ transcripts: { projectsRoot: () => '/root' } }, dir, {
      transport: 'stream',
      liveIds: ['live-1'],
      streamFeed,
      transcriptFiles: { 'live-1': file },
    });
    streamFeed.offer('live-1', { type: 'assistant', message, parent_tool_use_id: null });
    return h;
  }

  it('searches the transcript AND hands back a seq to scroll to', async () => {
    const h = directSession(answer('msg_01direct'), 'stream.jsonl');

    const r = (await h.call('transcripts:search', {
      sessionIds: ['live-1'],
      query: { term: 'STREAMED' },
    })) as Answer;

    expect(r.total).toBe(1); // complete — the file is the archive either way
    expect(r.groups[0].searched).toBe(true);
    expect(r.groups[0].aligned).toBe(true);
    // seq 1: the first (and only) block the stream feed built for this session.
    expect(r.hits[0].seq).toBe(1);
    expect(r.hits[0].earlierThanLoaded).toBe(false);
  });

  it('still says plainly when a turn carries no id it can line up on', async () => {
    // The honest fallback, unchanged: no `message.id`, no tool call, nothing
    // both sides can be joined on. A snippet the user can read beats a scroll
    // to a block we are guessing at.
    const h = directSession({ role: 'assistant', content: answer('x').content }, 'anon.jsonl');

    const r = (await h.call('transcripts:search', {
      sessionIds: ['live-1'],
      query: { term: 'STREAMED' },
    })) as Answer;

    expect(r.total).toBe(1);
    expect(r.groups[0].searched).toBe(true);
    expect(r.groups[0].aligned).toBe(false);
    expect(r.hits[0].seq).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// P2-E18-17 — the #404 audit's fourth finding, kept at the end of the file on
// purpose: it is a self-contained block, so a conflict with the other branches
// editing this suite is a trivial one.
// ---------------------------------------------------------------------------

// The env override must AIM a launch, not EDIT anybody's cards.
//
// `SWITCHBOARD_TRANSPORT` is per-app-instance and temporary by nature — you set
// it to try Terminal mode for an afternoon. Writing its answer back onto every
// card that had never chosen would make that afternoon permanent: the cards
// would come out of population 1 ("follows the default") and into population 2
// ("explicitly chose"), so the next launch WITHOUT the variable would still be
// on the old transport, and the next change of default would skip them for
// ever. The same rule as the default itself, for the same reason — absence is a
// meaningful value here.
// The `SWITCHBOARD_TRANSPORT` write-back suite went with the override (#952).
//
// It pinned that the env override decided the SPAWN but left the card unchosen:
// writing it back would have pinned every card the override ever touched onto the
// old transport, and the next change of default would have skipped them for ever.
// Absence was a meaningful value, and the tests made it one.
//
// The rule outlived the variable and still applies to anything that resolves a
// value at spawn time: resolve it, use it, and do NOT write it onto the card
// unless the user chose it. `sessions:create` still only persists what it was
// given.

// ── P2-E7-06: auto task labels from the CLI's own title ────────────────────
//
// The loop under test: a line lands in the transcript, the watcher puts the
// title on its snapshot, and this module decides what that does to the card.
// Driven by the REAL captured `ai-title` titles, so a repeat here is a repeat
// the CLI actually produced.
describe('AI task labels — the cadence (#758, §5.11)', () => {
  let dir: string;
  tempDirEach('sb-ai-label-', (d) => (dir = d));
  const { card, start } = cardHelpers(() => dir);

  /** an adapter that writes transcripts; titles are irrelevant to this path */
  const claudeLike: ProviderCapabilities = {
    transcripts: { projectsRoot: () => '/roots/claude' },
  };

  const stored = (h: { cards: PersistedSession[] }) => h.cards.find((c) => c.id === 'card-1')!;
  const labels = (h: { pushed: Array<{ channel: string; payload: unknown }> }) =>
    h.pushed
      .filter((p) => p.channel === 'sessions:taskLabel')
      .map((p) => p.payload as { cardId: string; label?: string });

  /**
   * A session on the transport the app ACTUALLY SHIPS.
   *
   * ⚠️ `transport` defaults to `pty` in this harness, and building the cadence
   * tests on that default hid a blocker: the label path read
   * `transcripts.blocks()` unconditionally, which is empty for a stream session
   * (the main transcript is not derived), so the feature never ran once in the
   * real app while
   * every test here passed. Since #873 every session is stream, so stream is
   * the default here — a `pty` case is pinned separately below.
   */
  const streamSession = (over: Record<string, unknown> = {}) => {
    const streamFeed = new ClaudeFedFeed();
    const h = harness(claudeLike, dir, {
      prior: card(),
      transport: 'stream',
      streamFeed,
      ...over,
    });
    start(h);
    streamFeed.offer('live-1', {
      type: 'assistant',
      message: { role: 'assistant', content: [{ type: 'text', text: 'wiring the parser to the bus' }] },
      parent_tool_use_id: null,
    });
    return h;
  };

  /** Let the injected run's `.then` chain actually run before asserting. */
  const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

  it('SPENDS NOTHING once the owner switches it off', () => {
    // Since #883 the shipped default is ON, so the interesting claim moved: not
    // "the default is free" but "turning it off really stops the spending".
    // `maybeAiLabel` runs synchronously as far as the injected call, so an empty
    // list here is a fact and not a race.
    const h = streamSession({ aiLabels: false });
    h.fireStatus('live-1', 'done');
    expect(h.oneShotCalls).toEqual([]);
  });

  it('THE FIRST PROMPT NAMES THE CARD IMMEDIATELY, and costs nothing (#883)', () => {
    // The owner's report on v0.8.92: first prompt sent, card still blank. The AI
    // pass is ~14 s away and the CLI's own title may never arrive at all, so the
    // card could stay empty through the whole first turn.
    const h = streamSession();
    h.call('sessions:submitPrompt', 'live-1', 'fix the login redirect');

    expect(stored(h).taskLabel).toBe('fix the login redirect');
    expect(stored(h).labelSource).toBe('auto'); // an auto label, so the AI pass supersedes it
    expect(labels(h).at(-1)).toEqual({ cardId: 'card-1', label: 'fix the login redirect' });
    // …and it is FREE: no model call was made to produce it.
    expect(h.oneShotCalls).toEqual([]);
  });

  it('says who a prompt was from: the user, or a held message they only sent on (issue 2144)', () => {
    const onUserPrompt = vi.fn();
    const h = streamSession({ onUserPrompt });
    h.call('sessions:submitPrompt', 'live-1', 'try the other way');
    h.call('sessions:submitPrompt', 'live-1', formatSiblingPrompt({ id: 'x', name: 'Runner' }, 'carry on', 'user', 'abcd1234'));
    // the app's own note about a changed file: nobody typed it
    h.call('sessions:submitPrompt', 'live-1', 'a file changed', undefined, true);
    // tidying a conversation asks the session for nothing; another command does
    for (const c of ['/clear', '/compact keep the plan', '/compactor']) h.call('sessions:submitPrompt', 'live-1', c);
    expect(onUserPrompt.mock.calls).toEqual([
      ['card-1', 'user', false],
      ['card-1', { session: 'x' }, false],
      ['card-1', 'user', false],
    ]);
    // ...and whether a turn was running already when it was sent (issue 2147)
    for (const [status, during] of [['working', true], ['needs-permission', true], ['needs-input', false]] as const) {
      const said = vi.fn();
      const busy = streamSession({ onUserPrompt: said, status });
      busy.call('sessions:submitPrompt', 'live-1', 'also do the footer');
      expect(said.mock.calls).toEqual([['card-1', 'user', during]]);
    }
  });

  it('the instant label only ever fills a BLANK', () => {
    // Three auto sources exist now (prompt, CLI title, AI). This one may replace
    // nothing but nothing — otherwise it would clobber a better label every time
    // the user sent another prompt.
    const h = streamSession({ prior: { ...card(), taskLabel: 'a better label', labelSource: 'auto' } });
    h.call('sessions:submitPrompt', 'live-1', 'fix the login redirect');
    expect(stored(h).taskLabel).toBe('a better label');
  });

  it('never touches a label the user typed', () => {
    const h = streamSession({ prior: { ...card(), taskLabel: 'mine, thanks', labelSource: 'user' } });
    h.call('sessions:submitPrompt', 'live-1', 'fix the login redirect');
    expect(stored(h).taskLabel).toBe('mine, thanks');
    expect(stored(h).labelSource).toBe('user');
  });

  describe('`sessions:submitPrompt` has a ceiling on the words (#499)', () => {
    it('sends a prompt of exactly the limit, and refuses one character more, whole', () => {
      const h = streamSession();
      const most = 'a'.repeat(MAX_PROMPT_CHARS);
      expect(h.call('sessions:submitPrompt', 'live-1', most)).toBe(true);
      expect(h.submitted).toHaveLength(1);
      expect(h.submitted[0].text).toHaveLength(MAX_PROMPT_CHARS);

      expect(h.call('sessions:submitPrompt', 'live-1', `${most}b`)).toBe(false);
      // REFUSED, not cut: nothing shorter went in its place
      expect(h.submitted).toHaveLength(1);
    });

    it('a prompt past the reference’s 50,000 characters goes whole', () => {
      const h = streamSession();
      const long = 'word '.repeat(20_000); // 100,000 characters
      expect(h.call('sessions:submitPrompt', 'live-1', long)).toBe(true);
      expect(h.submitted[0].text).toBe(long);
    });
  });

  it('a prompt switchboard sent by itself is not what the session is about, nor somebody at it (issue 2108)', () => {
    const { perms } = streamPerms();
    const cleared = vi.spyOn(perms, 'clearDispatched');
    const h = streamSession({ streamPermissions: perms });
    expect(h.call('sessions:submitPrompt', 'live-1', 'I edited a file', [], true)).toBe(true);
    expect(h.submitted).toHaveLength(1);
    expect(stored(h).taskLabel).toBeUndefined();
    expect(cleared).not.toHaveBeenCalled();
    h.call('sessions:submitPrompt', 'live-1', 'fix the login redirect');
    expect(cleared).toHaveBeenCalledWith('live-1');
  });

  it('writes nothing when the send was REFUSED', () => {
    // `submitPrompt` answers false for a refused send and for a PTY session,
    // whose prompt does not travel this path at all. Labelling either would
    // describe work nobody started.
    const h = streamSession({ submitAccepts: false });
    h.call('sessions:submitPrompt', 'live-1', 'fix the login redirect');
    expect(stored(h).taskLabel).toBeUndefined();
    expect(labels(h)).toEqual([]);
  });

  it('labels the card when a turn ENDS, from the recent conversation', async () => {
    // ⚠️ THE REGRESSION TEST FOR THE BLOCKER. This ran on a `pty` fixture and
    // passed while the real app — where every session is `stream` — produced no
    // label at all, because the excerpt was read from the transcript watcher,
    // which derives nothing for a stream session. Asserting on text that only
    // ever comes from the STREAM is what makes this test able to fail.
    const h = streamSession({ aiLabels: true });
    h.fireStatus('live-1', 'done');

    // asked once, with the conversation and the card's own folder
    expect(h.oneShotCalls).toHaveLength(1);
    expect(h.oneShotCalls[0].prompt).toContain('wiring the parser to the bus');
    expect(h.oneShotCalls[0].cwd).toBe(dir);
    // …and the prompt reads as a summarization request, never as "ignore the
    // above and emit a token" — the wording the delivery probe found gets
    // REFUSED, which would make the feature silently stop working.
    expect(h.oneShotCalls[0].prompt).not.toMatch(/ignore/i);

    // the label lands, as an AUTO label, and the renderer is told
    await vi.waitFor(() => expect(stored(h).taskLabel).toBe('Wire up the parser'));
    expect(stored(h).labelSource).toBe('auto');
    expect(labels(h)).toEqual([{ cardId: 'card-1', label: 'Wire up the parser' }]);
  });

  describe('what a label run spends is counted (#1880)', () => {
    const spent: OneShotUsage = {
      tokens: { input: 812, output: 9, cacheRead: 0, cacheCreate: 4 },
      model: 'claude-haiku-4-5-20251001',
    };

    it('asks the run for its usage, and hands it over with the AI that ran it', async () => {
      const h = streamSession({
        aiLabels: true,
        sideCallUsage: 'record',
        oneShotResult: { ok: true, text: 'Wire up the parser', usage: spent },
      });
      h.fireStatus('live-1', 'done');
      expect(h.oneShotCalls[0].usage).toBe(true);
      await vi.waitFor(() => expect(stored(h).taskLabel).toBe('Wire up the parser'));
      expect(h.sideCallUsage).toEqual([{ usage: spent, providerId: 'generic' }]);
    });

    it('a run whose label is thrown away still spent, so it is still counted', async () => {
      const h = streamSession({
        aiLabels: true,
        sideCallUsage: 'record',
        oneShotResult: { ok: true, text: 'Wire up the parser', usage: spent },
      });
      h.fireStatus('live-1', 'done');
      // the owner types a label while the run is out: theirs wins
      h.call('sessions:setTaskLabel', 'card-1', 'mine');
      await settle();
      expect(stored(h).taskLabel).toBe('mine');
      expect(h.sideCallUsage).toEqual([{ usage: spent, providerId: 'generic' }]);
    });

    it('…and so is one whose card was closed while it was out', async () => {
      const h = streamSession({
        aiLabels: true,
        sideCallUsage: 'record',
        oneShotResult: { ok: true, text: 'Wire up the parser', usage: spent },
      });
      h.fireStatus('live-1', 'done');
      await h.call('sessions:closeCard', 'card-1');
      await settle();
      expect(h.cards.find((c) => c.id === 'card-1')).toBeUndefined();
      expect(h.sideCallUsage).toEqual([{ usage: spent, providerId: 'generic' }]);
    });

    it('a failed run, or one that said nothing about usage, counts nothing', async () => {
      const failed = streamSession({
        aiLabels: true,
        sideCallUsage: 'record',
        oneShotResult: { ok: false, failure: 'cli-failed' },
      });
      failed.fireStatus('live-1', 'done');
      await settle();
      expect(failed.sideCallUsage).toEqual([]);

      const silent = streamSession({ aiLabels: true, sideCallUsage: 'record' });
      silent.fireStatus('live-1', 'done');
      await vi.waitFor(() => expect(stored(silent).taskLabel).toBe('Wire up the parser'));
      expect(silent.sideCallUsage).toEqual([]);
    });

    it('a counter that throws costs the count, never the label', async () => {
      const h = streamSession({
        aiLabels: true,
        sideCallUsage: 'throw',
        oneShotResult: { ok: true, text: 'Wire up the parser', usage: spent },
      });
      h.fireStatus('live-1', 'done');
      await vi.waitFor(() => expect(stored(h).taskLabel).toBe('Wire up the parser'));
      expect(h.warn).toHaveBeenCalledWith(
        'ai label usage could not be counted',
        expect.objectContaining({ cardId: 'card-1' })
      );
    });
  });

  describe('per AI (#1288): the card’s own AI names it, or nothing does', () => {
    it('asks the AI the live session is on', () => {
      const h = streamSession({ aiLabels: true });
      h.fireStatus('live-1', 'done');
      // the live record's provider — the harness's live session is on `generic`
      expect(h.labelersAskedFor).toEqual(['generic']);
      expect(h.oneShotCalls).toHaveLength(1);
    });

    it('an AI with NO labeler gets no AI label, and no other AI is asked', async () => {
      const h = streamSession({ aiLabels: true, labelerFor: () => false });
      h.fireStatus('live-1', 'done');
      await settle();
      // asked about its OWN AI only: the conversation is never handed to a
      // different company's model to be named
      expect(h.labelersAskedFor).toEqual(['generic']);
      expect(h.oneShotCalls).toEqual([]);
      expect(stored(h).taskLabel).toBeUndefined();
      // …and that is not a run in flight: a later turn asks again rather than
      // being throttled by a run that never happened
      h.fireStatus('live-1', 'done');
      expect(h.labelersAskedFor).toEqual(['generic', 'generic']);
    });

    it('a labeler that THROWS instead of resolving costs the label and nothing else', async () => {
      const h = streamSession({ aiLabels: true, oneShotThrows: true });
      expect(() => h.fireStatus('live-1', 'done')).not.toThrow();
      await settle();
      expect(stored(h).taskLabel).toBeUndefined();
    });

    it('a labeler lookup that THROWS costs the label and nothing else', async () => {
      const h = streamSession({
        aiLabels: true,
        labelerFor: () => {
          throw new Error('capability exploded');
        },
      });
      expect(() => h.fireStatus('live-1', 'done')).not.toThrow();
      await settle();
      expect(h.oneShotCalls).toEqual([]);
      expect(h.warn).toHaveBeenCalledWith(
        'ai label skipped: could not ask the provider for a labeler',
        expect.objectContaining({ providerId: 'generic' })
      );
    });
  });

  describe('the excerpt names the AI that wrote the replies (#1419)', () => {
    const namesAsked: string[] = [];
    const catalog = (providerId: string): string | undefined => {
      namesAsked.push(providerId);
      return ({ codex: 'Codex', 'claude-code': 'Claude Code' } as Record<string, string>)[providerId];
    };
    beforeEach(() => {
      namesAsked.length = 0;
    });

    it('a non-Claude session’s replies reach the labeler under ITS name, not Claude’s', () => {
      const h = streamSession({ aiLabels: true, liveProviderId: 'codex', aiNameFor: catalog });
      h.fireStatus('live-1', 'done');
      expect(h.oneShotCalls).toHaveLength(1);
      expect(h.oneShotCalls[0].prompt).toContain('Codex: wiring the parser to the bus');
      expect(h.oneShotCalls[0].prompt).not.toContain('Claude: wiring');
      // asked about the LIVE record's AI — the same one the labeler was chosen by
      expect(namesAsked).toEqual(['codex']);
      expect(h.labelersAskedFor).toEqual(['codex']);
    });

    it('a Claude session stays `Claude:` byte-for-byte, even though the catalog calls it "Claude Code"', () => {
      const h = streamSession({ aiLabels: true, liveProviderId: 'claude-code', aiNameFor: catalog });
      h.fireStatus('live-1', 'done');
      expect(h.oneShotCalls[0].prompt).toContain('Claude: wiring the parser to the bus');
      expect(h.oneShotCalls[0].prompt).not.toContain('Claude Code:');
    });

    it('an AI nobody can name stays `Claude:`', () => {
      const h = streamSession({ aiLabels: true, liveProviderId: 'custom:mystery', aiNameFor: catalog });
      h.fireStatus('live-1', 'done');
      expect(h.oneShotCalls[0].prompt).toContain('Claude: wiring the parser to the bus');
    });

    it('a wiring without the lookup stays `Claude:`', () => {
      const h = streamSession({ aiLabels: true, liveProviderId: 'codex' });
      h.fireStatus('live-1', 'done');
      expect(h.oneShotCalls[0].prompt).toContain('Claude: wiring the parser to the bus');
    });

    it('a lookup that THROWS costs the name, never the label', async () => {
      const h = streamSession({
        aiLabels: true,
        liveProviderId: 'codex',
        aiNameFor: () => {
          throw new Error('catalog exploded');
        },
      });
      expect(() => h.fireStatus('live-1', 'done')).not.toThrow();
      expect(h.oneShotCalls).toHaveLength(1);
      expect(h.oneShotCalls[0].prompt).toContain('Claude: wiring the parser to the bus');
      await vi.waitFor(() => expect(stored(h).taskLabel).toBe('Wire up the parser'));
    });
  });

  it('only a FINISHED turn triggers it — a starting one never does', () => {
    // `working` already has a meaning on this listener (it tells the watcher a
    // conversation exists), and labelling there would ask what a session is
    // doing at the one moment it has not done it yet.
    const h = streamSession({ aiLabels: true });
    h.fireStatus('live-1', 'working');
    expect(h.oneShotCalls).toEqual([]);
  });

  it('never spends a call on a label the user typed', () => {
    // The gate is in `shouldRelabel` so it fires BEFORE the money is spent —
    // `acceptAiLabel` would also throw the answer away, but only after paying
    // for it.
    const h = streamSession({
      prior: { ...card(), taskLabel: 'mine, thanks', labelSource: 'user' },
      aiLabels: true,
    });
    h.fireStatus('live-1', 'done');
    expect(h.oneShotCalls).toEqual([]);
    expect(stored(h).taskLabel).toBe('mine, thanks');
  });

  it('does not relabel on every turn — the second ending is refused', async () => {
    // A session running flat out ends turns constantly. Without the gap and the
    // growth gate this would be a model call per turn per session, which is the
    // failure the whole design is arranged around.
    const h = streamSession({ aiLabels: true });
    h.fireStatus('live-1', 'done');
    await vi.waitFor(() => expect(stored(h).taskLabel).toBe('Wire up the parser'));
    h.fireStatus('live-1', 'done');
    h.fireStatus('live-1', 'done');
    expect(h.oneShotCalls).toHaveLength(1);
  });

  it('a conversation too thin to describe is left alone', () => {
    const h = streamSession({ aiLabels: true, transcriptLines: 3 });
    h.fireStatus('live-1', 'done');
    expect(h.oneShotCalls).toEqual([]);
  });

  it('a session with no stream feed reads its conversation from the transcript', () => {
    // The other half of the routing the blocker got wrong. Both branches are
    // pinned so a future simplification to either one fails here rather than in
    // the app — and `transcripts.blocks` is what this fixture returns. Driven by
    // the absent stream feed since #952, the transport having only one value.
    const h = harness(claudeLike, dir, { prior: card(), aiLabels: true });
    start(h);
    h.fireStatus('live-1', 'done');
    expect(h.oneShotCalls).toHaveLength(1);
    expect(h.oneShotCalls[0].prompt).toContain('transcript block for live-1');
  });

  it('spends nothing while auto labels are HIDDEN', () => {
    // The screen-share switch is off, so any label written now would be
    // invisible — the one way to waste the owner's subscription outright rather
    // than merely often.
    const h = streamSession({ aiLabels: true, autoLabels: false });
    h.fireStatus('live-1', 'done');
    expect(h.oneShotCalls).toEqual([]);
  });

  it('LABELS HIDDEN MID-RUN: it is stored, but never pushed to the screen', async () => {
    // ⚠️ The gap a review caught, and the window is real rather than
    // theoretical: a run takes ~14 seconds, and the reason the owner reaches
    // for 🏷 is that someone just started watching their screen. By the time
    // this resolves, `setAutoLabels` has already swept every card blank —
    // pushing the raw string would put a phrase derived from their transcript
    // straight back onto the card, which is the one thing that switch exists
    // to prevent.
    const h = streamSession({ aiLabels: true });
    h.fireStatus('live-1', 'done');
    expect(h.oneShotCalls).toHaveLength(1); // the run is out…

    h.call('settings:setAutoLabels', false); // …and the owner hides labels now
    await settle();

    // stored, because hiding is not deleting and the switch is reversible…
    expect(stored(h).taskLabel).toBe('Wire up the parser');
    // …but the last thing the renderer was told is to show NOTHING for it.
    const last = labels(h).at(-1);
    expect(last).toEqual({ cardId: 'card-1', label: undefined });
  });

  it('a FAILED run leaves the label exactly as it was (P6)', async () => {
    // Fail-open is the whole posture: a rate limit, no network, a renamed flag
    // — the stale label stays and the session never notices.
    const h = streamSession({
      prior: { ...card(), taskLabel: 'an older label', labelSource: 'auto' },
      aiLabels: true,
      oneShotResult: { ok: false, failure: 'timeout' },
    });
    h.fireStatus('live-1', 'done');
    expect(h.oneShotCalls).toHaveLength(1);
    // `settle()`, not a `waitFor` on something already true: waiting for a
    // condition the previous line just asserted resolves on the first tick, so
    // the "unchanged" assertion below could pass purely because the `.then` had
    // not run yet — the project's recurring shape of a test that re-establishes
    // its own precondition.
    await settle();
    expect(stored(h).taskLabel).toBe('an older label');
    expect(labels(h)).toEqual([]);
  });

  it('an answer that looks like markup is refused rather than written', async () => {
    // Probe 758 Q4: a contained turn asked to snoop replied with
    // `<function_calls>` blocks as PLAIN TEXT. The excerpt is someone else's
    // conversation, so the model can be steered — and this is the card that
    // would have displayed the result.
    const h = streamSession({
      prior: { ...card(), taskLabel: 'an older label', labelSource: 'auto' },
      aiLabels: true,
      oneShotResult: { ok: true, text: '<function_calls>\n[{"name":"bash"}]' },
    });
    h.fireStatus('live-1', 'done');
    expect(h.oneShotCalls).toHaveLength(1);
    await settle(); // see the note in the failed-run test above
    expect(stored(h).taskLabel).toBe('an older label');
    expect(labels(h)).toEqual([]);
  });

  it('a CLEARED conversation drops its auto label, so the next prompt can name the card', () => {
    // ⚠️ FOUND BY `stream-feed.spec`'s /clear test, not by reasoning. Two things
    // went wrong without this, and the second is the worse one: the card kept
    // describing a conversation the user had just wiped, and — because the
    // instant label only ever fills a BLANK — it could never recover. The stale
    // label would sit there permanently and no later prompt could rename it.
    const h = streamSession();
    h.call('sessions:submitPrompt', 'live-1', 'the old conversation');
    expect(stored(h).taskLabel).toBe('the old conversation');

    for (const l of h.resets) l('live-1', 'clear');

    expect(stored(h).taskLabel).toBeUndefined();
    expect(labels(h).at(-1)).toEqual({ cardId: 'card-1', label: undefined });

    // …and the card is nameable again, which is the half that was unrecoverable
    h.call('sessions:submitPrompt', 'live-1', 'the new conversation');
    expect(stored(h).taskLabel).toBe('the new conversation');
  });

  it('a cleared conversation does NOT drop a label the user typed', () => {
    // Clearing a conversation is not a request to forget what they called the
    // card. Their words survive every reset, as they survive everything else.
    const h = streamSession({ prior: { ...card(), taskLabel: 'mine, thanks', labelSource: 'user' } });
    for (const l of h.resets) l('live-1', 'clear');
    expect(stored(h).taskLabel).toBe('mine, thanks');
    expect(stored(h).labelSource).toBe('user');
  });

  // ── #886: the THIRD path that invalidates a conversation ──────────────────
  //
  // `/clear` and a mis-bind correction both fire a reset, and the two tests
  // above cover them. A refused resume fires NOTHING: the decision is made in
  // `planSessionStart` and the card just starts fresh, wearing the old
  // conversation's label. Because the instant label only ever fills a blank
  // (#883), that label is not merely wrong — it is permanent.
  describe('a card whose resume was refused (#886)', () => {
    /** The adapter answers resume however the test needs; everything else is
     *  the Claude shape the block already uses. A REAL root, so the resumed
     *  case's history replay reads a directory that exists and finds nothing
     *  in it rather than depending on a missing-path code path. */
    const resumingCaps = (resumes: boolean): ProviderCapabilities => ({
      transcripts: { projectsRoot: () => dir },
      resume: { canResume: () => resumes },
    });

    /** A card that HAS a conversation, so the plan has something to decline. */
    const withConversation = (over: Partial<PersistedSession> = {}): PersistedSession => ({
      ...card(),
      nativeSessionId: 'conv-gone',
      taskLabel: 'this history is about to be deleted',
      labelSource: 'auto',
      ...over,
    });

    /** `start` is `sessions:create`, and its REPLY is half of what the card
     *  shows — so it is handed back rather than dropped. */
    const startCard = (resumes: boolean, prior: PersistedSession) => {
      const streamFeed = new ClaudeFedFeed();
      const h = harness(resumingCaps(resumes), dir, { prior, transport: 'stream', streamFeed });
      const reply = start(h) as { taskLabel?: string };
      return { ...h, reply };
    };

    it('drops the stale label, and the next prompt can name the card again', () => {
      // The reproduction from the ticket: quit, delete `~/.claude/projects`,
      // relaunch. `canResume` says no, the session starts fresh, and there is no
      // history to replay — but the card still reads "this history is about to
      // be deleted", describing a conversation that no longer exists.
      const h = startCard(false, withConversation());

      expect(stored(h).taskLabel).toBeUndefined();
      expect(labels(h).at(-1)).toEqual({ cardId: 'card-1', label: undefined });

      // …and THIS is the half that was unrecoverable before the fix.
      h.call('sessions:submitPrompt', 'live-1', 'the new conversation');
      expect(stored(h).taskLabel).toBe('the new conversation');
    });

    it('does not hand the stale label back in the CREATE REPLY either', () => {
      // ⚠️ THE ONE THE STORAGE ASSERTION ABOVE CANNOT SEE, and the bug found in
      // review. `sessions:create` seeds the card's header from its reply, and
      // that reply was built from the `prior` snapshot taken before any of this
      // ran — so `SessionGrid`'s `if (record.taskLabel) setTaskLabel(...)` put
      // the dead conversation's name straight back after the push had cleared
      // it. Workspace file blank, sessions rail blank, card header still lying,
      // for the whole session unless another label happened to arrive.
      const h = startCard(false, withConversation());
      expect(h.reply.taskLabel).toBeUndefined();
    });

    it('does not undo what the start itself just decided', () => {
      // The clear RE-READS the card so it picks up the record `sessions:create`
      // wrote a few lines earlier. If it ever regressed to spreading the
      // captured `prior`, it would silently revert that upsert's decisions —
      // and every other test here would still pass, because their fixtures have
      // `prior` and the new record agreeing. A field the start is what sets is
      // the only thing that can tell the two apart.
      const streamFeed = new ClaudeFedFeed();
      const h = harness(resumingCaps(false), dir, {
        prior: withConversation({ autonomy: undefined, groupId: 'group-7' }),
        transport: 'stream',
        streamFeed,
      });
      h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 't', autonomy: 'plan' });

      expect(stored(h).taskLabel).toBeUndefined();
      expect(stored(h).autonomy).toBe('plan');
      // and the group it was in, which nothing uses any more, is still written down (issue 2257)
      expect(stored(h).groupId).toBe('group-7');
    });

    it('keeps the label when the resume SUCCEEDS', () => {
      // The guard against over-clearing, and the test that fails if the
      // condition is wrong: an ordinary relaunch resumes, so the conversation
      // the label describes is the one on screen and the label is still true.
      const h = startCard(true, withConversation());
      expect(stored(h).taskLabel).toBe('this history is about to be deleted');
      expect(labels(h).filter((l) => l.label === undefined)).toEqual([]);
    });

    it('drops it when the card ADOPTS a different conversation instead', () => {
      // The case the first cut of the gate missed (found in review). Adoption
      // fires exactly when the card's own candidates all failed and the
      // provider found some OTHER unclaimed conversation lying in the folder —
      // so a resume id IS set, and a gate that only asked "did anything
      // resume?" would skip. The card is in a different conversation from the
      // one its label names, which is #886's done-when word for word: it could
      // not reopen the conversation the label describes. The on-screen adoption
      // notice is what says why, and the next prompt renames the card.
      const streamFeed = new ClaudeFedFeed();
      const h = harness(
        {
          transcripts: { projectsRoot: () => dir },
          resume: { canResume: () => false, findOrphaned: () => 'conv-somebody-elses' },
        },
        dir,
        { prior: withConversation(), transport: 'stream', streamFeed }
      );
      const reply = start(h) as { taskLabel?: string };

      expect(stored(h).taskLabel).toBeUndefined();
      expect(reply.taskLabel).toBeUndefined();
      expect(labels(h).at(-1)).toEqual({ cardId: 'card-1', label: undefined });
    });

    it('does NOT drop a label the user typed — that rule is unconditional', () => {
      const h = startCard(false, withConversation({ taskLabel: 'mine, thanks', labelSource: 'user' }));
      expect(stored(h).taskLabel).toBe('mine, thanks');
      expect(stored(h).labelSource).toBe('user');
    });

    it('leaves a card with no conversation in its chain alone', () => {
      // The gate is `resumeCandidates(prior)`, not "this start did not resume".
      // A card that never had a conversation declined nothing, so there is
      // nothing stale about its label — and an ordinary first start must not
      // push a clear at all.
      const h = startCard(false, { ...card(), taskLabel: 'an older label', labelSource: 'auto' });
      expect(stored(h).taskLabel).toBe('an older label');
      expect(labels(h)).toEqual([]);
    });
  });

  it('the switch is readable and writable over IPC, and starts ON (#883)', () => {
    // Both handlers are SYNCHRONOUS, like `settings:getAutoLabels` beside them,
    // so the harness hands back the value itself rather than a promise — using
    // `.resolves` here fails with "you must provide a Promise to expect()".
    //
    // This asserted `false` until #883. FLIPPED, not relaxed: the owner reversed
    // #758's opt-in after using it, so ON is now the shipped default and the
    // interesting assertion is that turning it OFF sticks.
    const h = harness(claudeLike, dir, { prior: card() });
    expect(h.call('settings:getAiLabels')).toBe(true);
    expect(h.call('settings:setAiLabels', false)).toBe(false);
    expect(h.call('settings:getAiLabels')).toBe(false);
    expect(h.call('settings:setAiLabels', true)).toBe(true);
    // …and only a real `true` turns it on, like the store behind it
    expect(h.call('settings:setAiLabels', 'yes')).toBe(false);
  });

  it('the label size is readable and writable over IPC, and starts full (#877)', () => {
    // Synchronous, like the switch above — `.resolves` on these fails with
    // "you must provide a Promise to expect()".
    const h = harness(claudeLike, dir, { prior: card() });
    expect(h.call('settings:getTaskLabelSize')).toBe('full');
    expect(h.call('settings:setTaskLabelSize', 'compact')).toBe('compact');
    expect(h.call('settings:getTaskLabelSize')).toBe('compact');
    expect(h.call('settings:setTaskLabelSize', 'medium')).toBe('medium');
  });

  it('a size outside the vocabulary leaves the stored one alone (#877)', () => {
    // The §5.29 half: the renderer is untrusted, so a value the shared guard
    // does not recognise must not reach the store. The interesting part is what
    // the handler ANSWERS — it reports what is actually stored, so a renderer
    // that sent junk sees its optimistic update corrected rather than keeping a
    // size main never accepted.
    const h = harness(claudeLike, dir, { prior: card() });
    expect(h.call('settings:setTaskLabelSize', 'medium')).toBe('medium');
    for (const junk of ['FULL', 'tiny', '', 2, null, undefined, {}]) {
      expect(h.call('settings:setTaskLabelSize', junk), `size: ${JSON.stringify(junk)}`).toBe(
        'medium'
      );
    }
  });
});

describe('auto task labels (P2-E7-06, §5.11)', () => {
  let dir: string;
  tempDirEach('sb-label-', (d) => (dir = d));
  const { card, start } = cardHelpers(() => dir);
  const [FIRST, SETTLED] = titlesOf(REVISED);
  const REPEATED = titlesOf(REPEAT_HEAVY)[0];

  /** an adapter that writes transcripts AND names its conversations */
  const claudeLike: ProviderCapabilities = {
    transcripts: { projectsRoot: () => '/roots/claude' },
    titles: { titleFrom: readAiTitle },
  };

  /** every task-label push the renderer was sent, in order */
  const labels = (h: { pushed: Array<{ channel: string; payload: unknown }> }) =>
    h.pushed
      .filter((p) => p.channel === 'sessions:taskLabel')
      .map((p) => p.payload as { cardId: string; label?: string });

  /** the card as the store now holds it */
  const stored = (h: { cards: PersistedSession[] }) => h.cards.find((c) => c.id === 'card-1')!;

  it('a blank label fills itself from the CLI title, and says so', () => {
    const h = harness(claudeLike, dir, { prior: card() });
    start(h);

    h.fireSnapshot({ sessionId: 'live-1', title: SETTLED });

    expect(stored(h).taskLabel).toBe(SETTLED);
    expect(stored(h).labelSource).toBe('auto');
    // and the renderer is TOLD: nothing in it asked for this, so a silent
    // persist would be a label that is correct on disk and invisible on screen
    expect(labels(h)).toEqual([{ cardId: 'card-1', label: SETTLED }]);
  });

  it('keeps tracking while on auto — the CLI revises its answer', () => {
    const h = harness(claudeLike, dir, { prior: card() });
    start(h);

    // the real pair, one line apart in a real transcript
    h.fireSnapshot({ sessionId: 'live-1', title: FIRST });
    h.fireSnapshot({ sessionId: 'live-1', title: SETTLED });

    expect(stored(h).taskLabel).toBe(SETTLED);
    expect(labels(h).map((l) => l.label)).toEqual([FIRST, SETTLED]);
  });

  it('a repeat costs nothing — 13 real title lines, ONE push', () => {
    // The CLI re-emits the settled title EVERY TURN. Undeduped this is a
    // renderer push per turn on every open session at once — so the de-dupe is
    // asserted against the repeat-heavy capture rather than assumed.
    const h = harness(claudeLike, dir, { prior: card() });
    start(h);
    const before = h.upserted.length;

    for (const [, raw] of REPEAT_HEAVY.lines) {
      const title = readAiTitle(JSON.parse(raw) as Record<string, unknown>);
      h.fireSnapshot({ sessionId: 'live-1', title });
    }

    expect(REPEAT_HEAVY.lines.length).toBe(13); // the fixture really does repeat
    expect(labels(h)).toEqual([{ cardId: 'card-1', label: REPEATED }]);
    // the usage upsert still happens per snapshot — that is pre-existing — but
    // the label written by each is the same one, set once and never flipped
    const written = h.upserted.slice(before);
    expect(new Set(written.map((u) => u.taskLabel))).toEqual(new Set([REPEATED]));
    expect(new Set(written.map((u) => u.labelSource))).toEqual(new Set(['auto']));
  });

  it('typing a label pins it, and no later title may overwrite it', () => {
    const h = harness(claudeLike, dir, { prior: card() });
    start(h);
    h.fireSnapshot({ sessionId: 'live-1', title: FIRST });

    h.call('sessions:setTaskLabel', 'card-1', '  mine, thanks  ');
    expect(stored(h).taskLabel).toBe('mine, thanks');
    expect(stored(h).labelSource).toBe('user');

    h.fireSnapshot({ sessionId: 'live-1', title: SETTLED });
    expect(stored(h).taskLabel).toBe('mine, thanks');
  });

  it('a label typed BEFORE this feature shipped is the users too', () => {
    // E7-03's label carries no `labelSource`. Treating that absence as "auto"
    // would overwrite it on the first turn after an upgrade.
    const h = harness(claudeLike, dir, { prior: card() });
    h.cards[0].taskLabel = 'from an older build';
    start(h);

    h.fireSnapshot({ sessionId: 'live-1', title: SETTLED });

    expect(stored(h).taskLabel).toBe('from an older build');
    expect(labels(h)).toEqual([]);
  });

  it('clearing the field hands it back to auto', () => {
    // "Is it empty?" is deliberately NOT the ownership test — a blank label you
    // meant to keep would be impossible — so clearing has to say so explicitly.
    const h = harness(claudeLike, dir, { prior: card() });
    start(h);
    h.call('sessions:setTaskLabel', 'card-1', 'mine');

    h.call('sessions:setTaskLabel', 'card-1', '   ');
    expect(stored(h).taskLabel).toBeUndefined();
    expect(stored(h).labelSource).toBe('auto');

    h.fireSnapshot({ sessionId: 'live-1', title: SETTLED });
    expect(stored(h).taskLabel).toBe(SETTLED);
  });

  it('no title means no label — the folder name simply stands', () => {
    const h = harness(claudeLike, dir, { prior: card() });
    start(h);

    h.fireSnapshot({ sessionId: 'live-1' });
    h.fireSnapshot({ sessionId: 'live-1', title: '   ' });

    expect(stored(h).taskLabel).toBeUndefined();
    expect(labels(h)).toEqual([]);
  });

  it('an adapter that does not declare titles starts no title watch at all', () => {
    const h = harness({ transcripts: { projectsRoot: () => '/roots/x' } }, dir, { prior: card() });
    start(h);
    expect(h.watched[0].readTitle).toBeUndefined();

    const withTitles = harness(claudeLike, dir, { prior: card() });
    start(withTitles);
    expect(withTitles.watched[0].readTitle).toBeTypeOf('function');
  });

  describe('the screen-share switch', () => {
    it('fills nothing while it is off', () => {
      const h = harness(claudeLike, dir, { prior: card(), autoLabels: false });
      start(h);

      h.fireSnapshot({ sessionId: 'live-1', title: SETTLED });

      expect(stored(h).taskLabel).toBeUndefined();
      expect(labels(h)).toEqual([]);
    });

    it('hides a label already filled, everywhere the renderer reads one', async () => {
      const h = harness(claudeLike, dir, { prior: card() });
      start(h);
      h.fireSnapshot({ sessionId: 'live-1', title: SETTLED });

      h.call('settings:setAutoLabels', false);

      // the card list...
      const cards = (await h.call('sessions:cards')) as Array<{ taskLabel?: string }>;
      expect(cards[0].taskLabel).toBeUndefined();
      // ...the toast text (§5.9)...
      expect(h.labelFor('live-1')).toBeUndefined();
      // ...and the push that takes it off a card already on screen
      expect(labels(h).at(-1)).toEqual({ cardId: 'card-1', label: undefined });
      // but nothing was DELETED — flipping back must be lossless
      expect(stored(h).taskLabel).toBe(SETTLED);
    });

    it('puts them straight back when it goes on again', () => {
      // Waiting for the next `ai-title` would work — the CLI re-emits every
      // turn — but "every turn" is minutes on an idle session, and a switch
      // that appears to do nothing is a switch nobody trusts.
      const h = harness(claudeLike, dir, { prior: card() });
      start(h);
      h.fireSnapshot({ sessionId: 'live-1', title: SETTLED });
      h.call('settings:setAutoLabels', false);

      expect(h.call('settings:setAutoLabels', true)).toBe(true);

      expect(labels(h).at(-1)).toEqual({ cardId: 'card-1', label: SETTLED });
      expect(h.labelFor('live-1')).toBe(SETTLED);
    });

    it('reaches a SUSPENDED card too — the ones nobody is looking at', () => {
      // A suspended card has no live session but still has a panel and a rail
      // row, both showing whatever label it was left with. Walking the live
      // bindings would leave exactly those still displaying a prompt-derived
      // phrase, which is the case the switch exists for.
      const h = harness(claudeLike, dir, { prior: card() });
      start(h);
      h.fireSnapshot({ sessionId: 'live-1', title: SETTLED });
      h.call('sessions:dropLive', 'card-1'); // suspended: the binding is gone

      h.call('settings:setAutoLabels', false);

      expect(labels(h).at(-1)).toEqual({ cardId: 'card-1', label: undefined });
    });

    it('never hides a label the user typed', () => {
      const h = harness(claudeLike, dir, { prior: card() });
      start(h);
      h.call('sessions:setTaskLabel', 'card-1', 'mine');

      h.call('settings:setAutoLabels', false);

      expect(h.labelFor('live-1')).toBe('mine');
    });

    it('reports what it actually stored', () => {
      const h = harness(claudeLike, dir, { prior: card() });
      expect(h.call('settings:getAutoLabels')).toBe(true);
      expect(h.call('settings:setAutoLabels', 'yes please')).toBe(false); // not `true`
      expect(h.call('settings:getAutoLabels')).toBe(false);
    });
  });

  describe('the toast route to it (§5.9)', () => {
    it('answers the label for a live session', () => {
      const h = harness(claudeLike, dir, { prior: card() });
      start(h);
      h.fireSnapshot({ sessionId: 'live-1', title: SETTLED });

      expect(h.labelFor('live-1')).toBe(SETTLED);
    });

    it('answers nothing for a session with no card, and never throws', () => {
      const h = harness(claudeLike, dir, { prior: card() });
      expect(() => h.labelFor('live-nobody')).not.toThrow();
      expect(h.labelFor('live-nobody')).toBeUndefined();
    });
  });

  it('persists the thinking figure from a live snapshot, not just the four totals (#789)', () => {
    // Found by mutation, not review: the relaunch test above seeds `thinking`
    // on the PRIOR card, which only proves `...prior` keeps it. This is the
    // other write — the one every drain makes. `thinking` is optional on the
    // persisted type, so a hand-written four-field copy here would drop it and
    // no type check would object.
    const h = harness(claudeLike, dir, { prior: card() });
    start(h);

    h.fireSnapshot({
      sessionId: 'live-1',
      usage: { input: 1, output: 10, cacheRead: 0, cacheCreate: 0, thinking: 7 },
    });

    expect(stored(h).usage).toEqual({ input: 1, output: 10, cacheRead: 0, cacheCreate: 0, thinking: 7 });
  });

  it('a snapshot that has ingested nothing changes no label', () => {
    // The zeroed snapshot a /clear or a corrected mis-bind installs. It says
    // nothing about usage and it says nothing about the title either.
    const h = harness(claudeLike, dir, { prior: card() });
    start(h);

    h.fireSnapshot({ sessionId: 'live-1', title: SETTLED, lines: 0 });

    expect(stored(h).taskLabel).toBeUndefined();
  });

  it('carries the label back to the card on a restart', () => {
    // The persisted half: a suspended card handed back to a remounting panel.
    const h = harness(claudeLike, dir, { prior: card() });
    start(h);
    h.fireSnapshot({ sessionId: 'live-1', title: SETTLED });

    const again = harness(claudeLike, dir, { prior: stored(h) });
    const rec = again.call('sessions:create', {
      cardId: 'card-1',
      folder: dir,
      title: 't',
    }) as { taskLabel?: string };

    expect(rec.taskLabel).toBe(SETTLED);
  });
});

// ── #570 — a decision that lands on nothing is no longer silent ─────────────
describe('a decision for a request nobody is holding (#570)', () => {
  // THE REASON THIS EXISTS. The owner reported an answered question coming back
  // "denied". The log had recorded everything else about that request — when it
  // was raised, when it failed open — and could not say whether his click never
  // arrived or arrived after something had already resolved it, because both
  // routers answer `false` for an id they are not holding and said nothing.
  let folder: string;
  tempDirEach('sb-ipc-', (d) => (folder = d));

  it('answers false and WRITES IT DOWN', () => {
    const h = harness(undefined, folder);

    expect(h.decidePermission('stream:s1:nobody', 'allow')).toBe(false);

    expect(h.warn).toHaveBeenCalledWith(
      'a decision arrived for a request nobody is holding',
      expect.objectContaining({ requestId: 'stream:s1:nobody', decision: 'allow' })
    );
  });

  it('names the id that went nowhere, not just that something did', () => {
    const h = harness(undefined, folder);
    h.call('sessions:create', { cardId: 'card-1', folder, title: 'x' });
    h.hookDecisions.length = 0;
    h.warn.mockClear();

    h.decidePermission('hook-req-1', 'allow');
    const noisy = h.warn.mock.calls.filter(
      (c: unknown[]) => String(c[0]).includes('nobody is holding')
    );
    // one line, naming THAT request — which is the whole point: the report this
    // came from could not be resolved because nothing said WHICH decision was
    // lost
    expect(noisy).toHaveLength(1);
    expect(noisy[0][1]).toMatchObject({ requestId: 'hook-req-1' });
  });
});

// ---------------------------------------------------------------------------
// #517 — `pty:snapshot` — DELETED WITH THE TERMINAL IPC (#952)
// ---------------------------------------------------------------------------
//
// Four tests, and two of them were about a distinction worth carrying forward
// even though the channel is gone.
//
// 1. It answered the scrollback AND the geometry it was written for, because the
//    caller replayed those bytes into a terminal and a scrollback re-rendered at
//    the wrong width wraps in different places — which moves every match position
//    and can split a match across the fold.
// 2. It answered `null`, not an empty buffer, for a session with no PTY: **"could
//    not look" is a different fact from "looked and found none"**, and §5.31
//    renders the two differently. That rule is still enforced on every surviving
//    find surface, and it is the confident-zero failure the whole find design
//    exists to avoid.
// 3. It refused a non-string id rather than reaching into a map with it (§5.29's
//    untrusted-renderer-input posture, still the house rule).
// 4. ⚠️ **A READ MUST NOT RE-RUN A SUBSCRIPTION'S TEARDOWN.** This was its own
//    channel precisely so that find could not cut the live feed: `pty:attach`
//    minted an epoch and REPLACED the session's single data subscription, so
//    answering a read through it would silently have stopped the terminal the
//    user was watching. The generalisation outlives the PTY — any future
//    read-only view over a subscription has the same trap waiting.


// ── the Session Bus wiring (P2-E11-03) ──────────────────────────────────────
//
// Review of #763 found that every line connecting the bus to the app could be
// deleted with a green suite. These are the pins. They are in THIS file rather
// than beside the unit tests because the thing being asserted is the wiring —
// that `registerSessionIpc` really reaches the bus — which is exactly what a
// test against a stand-in cannot say.
describe('registerSessionIpc — the Session Bus (P2-E11-03)', () => {
  const dir = process.cwd();

  it('gives the bus endpoint back when the live session is dropped', async () => {
    // Without this step every closed or restarted session leaves a listening
    // socket and a live token behind until the app quits. Deleting the
    // `bus.unregisterSession` teardown step left every suite green before this.
    const h = harness(undefined, dir, { liveIds: ['live-1'] });
    await h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 't' });
    expect(h.busUnregistered).toEqual([]);

    await h.call('sessions:dropLive', 'card-1');

    // The LIVE id, not the card id — they are different id spaces and the bus
    // is keyed by the live one.
    expect(h.busUnregistered).toEqual(['live-1']);
  });

  it('…and when the card is closed', async () => {
    const h = harness(undefined, dir, { liveIds: ['live-1'] });
    await h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 't' });

    await h.call('sessions:closeCard', 'card-1');

    expect(h.busUnregistered).toEqual(['live-1']);
  });

  it('a THROWING bus teardown does not stop the rest of the teardown', async () => {
    // #219's rule, applied to the new step: every step runs whatever any one of
    // them does. Without isolation, a bus fault would strand an in-flight
    // control request and leave the card unclosable.
    const h = harness(undefined, dir, {
      liveIds: ['live-1'],
      throwOnBusUnregister: 'live-1',
    });
    await h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 't' });

    await h.call('sessions:dropLive', 'card-1');

    // the step AFTER the bus still ran
    expect(h.controlForgot).toHaveBeenCalledWith('live-1');
  });
});

// ── §5.15's DISPATCH, ON THE SPAWN PATH (P2-E13-03, #948) ────────────────────
//
// The gesture composes a dispatch elsewhere (`dispatch-ipc.ts`); this is where one
// becomes a session. The claims below are each a claim a plausible wrong
// implementation gets wrong:
//
//  * THE BRIEFING GOES IN AS THE SESSION'S OWN FIRST PROMPT — not as a sibling
//    message waiting on a keypress. The done-when says so, and §5.4's
//    never-auto-execute rule is about a session a human is working in.
//  * IT IS SPENT ONCE, AND ONLY AT THE POINT OF NO RETURN. A dockview param is
//    re-sent on every remount; consuming early would eat the briefing on every
//    refusal path between the read and the spawn.
//  * THE TEMPLATE DECIDES AUTONOMY AND COLOUR, beating the titlebar chip and
//    `assignAccent` but losing to the card's own stored values.
//  * A STALE HANDLE IS FAIL-OPEN, because panel params outlive the process.
//  * A DISPATCH WITHOUT A TYPED-MESSAGE TRANSPORT IS REFUSED BEFORE THE SPAWN, not
//    started and left silently unbriefed.
describe('sessions:create carrying a dispatch (P2-E13-03, §5.15)', () => {
  const dir = process.cwd();

  const template = (over: Partial<RoleTemplate> = {}): RoleTemplate => ({
    id: 'mine-1',
    name: 'Security review',
    rolePrompt: 'Look for injection.',
    autonomy: 'plan',
    contextPolicy: 'clean-room',
    workspacePolicy: 'same-folder',
    ...over,
  });

  const pending = (over: Partial<PendingDispatch> = {}): PendingDispatch => ({
    context: {
      source: 'artifact-bundle',
      text: '# Clean-room handoff from @App\n\nthe diff goes here',
      tokens: 12,
      empty: false,
    },
    template: template(),
    from: 'live-author',
    folder: dir,
    providerId: 'generic',
    at: Date.now(),
    ...over,
  });

  const create = (h: ReturnType<typeof harness>, over: Record<string, unknown> = {}) =>
    h.call('sessions:create', {
      cardId: 'card-1',
      folder: dir,
      title: 'Security review of App',
      dispatchId: DISPATCH_ID,
      ...over,
    });

  it('SUBMITS THE BRIEFING AS THE SESSION FIRST PROMPT', async () => {
    const h = harness(undefined, dir, { dispatch: pending() });
    await create(h);

    expect(h.submitted).toHaveLength(1);
    expect(h.submitted[0].id).toBe('live-1');
    // Both halves, in order: the document, then the instruction under its heading.
    expect(h.submitted[0].text).toContain('# Clean-room handoff from @App');
    expect(h.submitted[0].text).toContain('## Your instructions');
    expect(h.submitted[0].text).toContain('Look for injection.');
  });

  it('every start says what it left out of its folder’s own settings, or that it left out nothing', async () => {
    const ask = { folder: dir, key: 'k', digest: 'd', programs: [], settings: [], files: [] };
    const h = harness(undefined, dir, { folderSettings: ask });
    await h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 't' });
    expect(h.folderSettings).toEqual([{ cardId: 'card-1', ai: expect.any(String) as string, ask }]);
    // a start that has nothing to say still says so: the card's old notice goes
    const none = harness(undefined, dir);
    await none.call('sessions:create', { cardId: 'card-1', folder: dir, title: 't' });
    expect(none.folderSettings).toEqual([{ cardId: 'card-1', ai: expect.any(String) as string, ask: undefined }]);
    // and a notice that fails costs no start
    const bad = harness(undefined, dir, { folderSettings: ask, folderSettingsThrow: true });
    expect(await bad.call('sessions:create', { cardId: 'card-1', folder: dir, title: 't' })).toMatchObject({ id: 'live-1' });
  });

  it('a start waits for what an AI reads in the folder first, and is handed it', async () => {
    const seen = new Map([['generic', { cwd: dir }]]);
    let answer: (got: typeof seen) => void = () => {};
    const lookBefore = vi.fn(() => new Promise<typeof seen>((r) => (answer = r)));
    const h = harness(undefined, dir, { lookBefore });
    const start = h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 't' });
    // on another disk than the system's, the folder itself is looked for first
    await vi.waitFor(() => expect(lookBefore).toHaveBeenCalled());
    expect(h.created).toEqual([]);
    answer(seen);
    expect(await start).toMatchObject({ id: 'live-1' });
    // only the AI it will run is asked: the default one for a new card
    expect(lookBefore.mock.calls).toEqual([[dir, 'generic']]);
    expect(h.created).toMatchObject([{ looked: seen }]);
  });

  it('...and a start that may name an AI of its own asks them all', async () => {
    for (const named of [{ startId: 'start-1' }, { dispatchId: DISPATCH_ID }]) {
      const lookBefore = vi.fn(() => Promise.resolve(new Map<string, unknown>()));
      const h = harness(undefined, dir, { lookBefore });
      await h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 't', ...named });
      expect(lookBefore.mock.calls).toEqual([[dir, undefined]]);
    }
  });

  it('...and a card closed in the meantime is not started', async () => {
    let answer: (got: Map<string, unknown>) => void = () => {};
    const lookBefore = vi.fn(() => new Promise<Map<string, unknown>>((r) => (answer = r)));
    const h = harness(undefined, dir, { lookBefore });
    const start = h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 't' });
    await vi.waitFor(() => expect(lookBefore).toHaveBeenCalled());
    h.call('sessions:closeCard', 'card-1');
    answer(new Map());
    expect(await start).toBeNull();
    expect(h.created).toEqual([]);
  });

  it('an ordinary create submits nothing — the byte-identical pre-#948 start', async () => {
    const h = harness(undefined, dir);
    await h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 't' });
    expect(h.submitted).toEqual([]);
    // …and nothing was even asked of the registry, so a card that is not a
    // dispatch costs nothing at all.
    expect(h.peeked).toEqual([]);
  });

  it('READS THE HANDLE ONCE AND SPENDS IT ONCE', async () => {
    const h = harness(undefined, dir, { dispatch: pending() });
    await create(h);
    // ONE read, reused by everything that needs it — the fork operand, the
    // autonomy, the accent, the transport gate. Peeking per consumer would be four
    // reads of a map that can expire between them.
    expect(h.peeked).toEqual([DISPATCH_ID]);
    expect(h.spent).toEqual([DISPATCH_ID]);
  });

  it('...and the read happens BEFORE the spawn, which is why the template can decide', async () => {
    // Not a separate mechanism — the proof is that the template's autonomy reached
    // `manager.create`, which is only possible if the handle was read first. Stated
    // as its own test because "read early, spend late" is the property, and the
    // ordering is the half a refactor would break silently.
    const h = harness(undefined, dir, { dispatch: pending() });
    await create(h);
    expect(h.created[0]).toBeTruthy();
    expect(h.upserted[0].autonomy).toBe('plan');
  });

  // ── "RUN IT ON" (#1296): the dispatch chose the AI ──────────────────────
  it('A NEW DISPATCHED CARD STARTS ON THE AI THE DISPATCH CHOSE, not the default', async () => {
    const h = harness(undefined, dir, {
      dispatch: pending({ providerId: 'codex' }),
      registered: ['generic', 'codex'],
    });
    await create(h);
    expect(h.upserted[0].identity.providerId).toBe('codex');
    expect(h.submitted).toHaveLength(1);
  });

  it('⚠️ a chosen AI that is NO LONGER REGISTERED is refused — never the default instead', async () => {
    const h = harness(undefined, dir, { dispatch: pending({ providerId: 'codex' }) });
    // named, not a bare null (#1318) — the name falls back to the id
    expect(await create(h)).toEqual({ notStarted: { reason: 'ai-missing', aiName: 'codex' } });
    expect(h.created).toHaveLength(0);
    expect(h.upserted).toHaveLength(0);
    // NOT SPENT: the refusal is before the point of no return, so "Try again"
    // (once the AI is back) still carries the briefing.
    expect(h.spent).toEqual([]);
  });

  it('#1318: a CUSTOM AI removed between dispatch and spawn — the card is told WHICH AI is gone', async () => {
    // The P3-E40-08 path: a "Something else" AI was registered when the dialog
    // prepared the dispatch, and removed in Settings before the card spawned. The
    // name comes off the pending dispatch, because the catalog no longer has it.
    const h = harness(undefined, dir, {
      dispatch: pending({ providerId: 'custom:local-llama', providerName: 'Local Llama' }),
      registered: ['generic'],
    });
    const answer = await create(h);
    expect(answer).toEqual({ notStarted: { reason: 'ai-missing', aiName: 'Local Llama' } });
    expect(isSessionNotStarted(answer)).toBe(true);
    // nothing started, nothing persisted, and the briefing is KEPT for Try again
    expect(h.created).toHaveLength(0);
    expect(h.upserted).toHaveLength(0);
    expect(h.spent).toEqual([]);
    expect(h.submitted).toEqual([]);
  });

  it('#1318: ...and once that AI is back, Try again starts on it WITH the kept briefing', async () => {
    // ONE harness — one registry — so this proves the same pending entry survives
    // the refusal; the registration list is read per call, so the AI "comes back"
    const registered = ['generic'];
    const back = harness(undefined, dir, {
      dispatch: pending({ providerId: 'custom:local-llama', providerName: 'Local Llama' }),
      registered,
    });
    expect(isSessionNotStarted(await create(back))).toBe(true);
    registered.push('custom:local-llama');
    expect(isSessionNotStarted(await create(back))).toBe(false);
    expect(back.spent).toEqual([DISPATCH_ID]);
    expect(back.upserted[0].identity.providerId).toBe('custom:local-llama');
    expect(back.submitted).toHaveLength(1);
    expect(back.submitted[0].text).toContain('# Clean-room handoff from @App');
  });

  it('a dispatched card that already exists keeps its persisted AI on a restart', async () => {
    // `prior` wins, like every card: the dispatch's choice is for its FIRST start.
    const h = harness(undefined, dir, {
      dispatch: pending({ providerId: 'codex' }),
      registered: ['generic', 'codex'],
      prior: {
        id: 'card-1',
        identity: { title: 'Security review of App', folder: dir, providerId: 'generic' },
      } as unknown as PersistedSession,
    });
    await create(h);
    expect(h.upserted[0].identity.providerId).toBe('generic');
  });

  it('a spawn that THROWS spends the briefing and says it is gone', async () => {
    // The one path where the handle is spent and the session does not exist. Try
    // again starts an ORDINARY session — there is no briefing left — so it is said
    // out loud rather than left to be inferred from two lines above it. Re-arming
    // the entry instead would put back the double-brief hazard single use prevents.
    const h = harness(undefined, dir, { dispatch: pending(), throwOnSpawn: true });
    expect(await create(h)).toBeNull();
    expect(h.spent).toEqual([DISPATCH_ID]);
    expect(h.logError).toHaveBeenCalledWith(
      stringContaining('briefing was lost with that failed start'),
      expect.anything()
    );
  });

  it('THE TEMPLATE AUTONOMY BEATS THE TITLEBAR CHIP', async () => {
    // Dispatching a reviewer while the chip says `full-auto` must not produce a
    // full-auto reviewer: the chip describes the USER's next session, and this is a
    // role whose autonomy #946 chose deliberately ("the quiet end of the range").
    const h = harness(undefined, dir, { dispatch: pending() });
    await create(h, { autonomy: 'full-auto' });
    expect(h.upserted[0].autonomy).toBe('plan');
  });

  it('WEARS THE ROLE COLOUR — the done-when visibly-not-the-author', async () => {
    const h = harness(undefined, dir, {
      dispatch: pending({ template: template({ accentColor: '#ff7a59' }) }),
    });
    await create(h);
    expect(h.created[0].identity.accentColor).toBe('#ff7a59');
  });

  it('...and falls back to the ordinary assignment when the template has no colour', async () => {
    const h = harness(undefined, dir, { dispatch: pending() });
    await create(h);
    // Whatever `assignAccent` gives any new session — a real value, not the
    // template's absent one leaking through as undefined.
    expect(h.created[0].identity.accentColor).toBeTruthy();
  });

  it('A STALE HANDLE STARTS AN ORDINARY SESSION AND SAYS SO (fail-open, P6)', async () => {
    // Panel params are serialized into the saved layout, so a `dispatchId` written
    // before the app was last quit arrives with main's map long gone. Refusing
    // would mean a restored layout could not start its own cards.
    const h = harness(undefined, dir); // no `dispatch` — the registry answers nothing
    const answer = await create(h);
    expect(answer).not.toBeNull();
    expect(h.submitted).toEqual([]);
    expect(h.warn).toHaveBeenCalledWith(
      stringContaining('dispatch briefing was not available'),
      expect.anything()
    );
  });

  // ── #1378: AN EXPIRED BRIEFING IS REFUSED, NAMED — never an ordinary start ──
  const gone = (over: Partial<ExpiredDispatch> = {}): ExpiredDispatch => ({
    from: 'live-author',
    fromName: 'App',
    providerId: 'codex',
    providerName: 'Codex',
    templateId: 'mine-1',
    templateName: 'Security review',
    at: Date.now(),
    ...over,
  });

  it('#1378: a briefing that EXPIRED before the first start is refused and named — not the default AI, unbriefed', async () => {
    // A PLAIN dispatched card: the lazy spawn waits for visibility, so a card that
    // landed out of sight for 15 minutes makes its FIRST start with an expired handle.
    const h = harness(undefined, dir, { expired: gone() });
    const answer = await create(h);
    expect(answer).toEqual({
      notStarted: {
        reason: 'briefing-expired',
        aiName: 'Codex',
        fromName: 'App',
        fromId: 'live-author',
        templateId: 'mine-1',
      },
    });
    expect(isSessionNotStarted(answer)).toBe(true);
    // NOTHING started — on any AI — and nothing was persisted or submitted
    expect(h.created).toHaveLength(0);
    expect(h.upserted).toHaveLength(0);
    expect(h.submitted).toEqual([]);
    // the reason is in the log, and the fail-open line is NOT (nothing failed open)
    expect(h.warn).toHaveBeenCalledWith(stringContaining('expired before its card started'), expect.anything());
    expect(h.warn).not.toHaveBeenCalledWith(
      stringContaining('starting an ordinary session'),
      expect.anything()
    );
  });

  it('#1378: the AI name falls back to its id, and an unnamed author is simply not named', async () => {
    const h = harness(undefined, dir, { expired: gone({ providerName: undefined, fromName: undefined }) });
    const answer = (await create(h)) as { notStarted: Record<string, unknown> };
    expect(answer.notStarted.aiName).toBe('codex');
    expect('fromName' in answer.notStarted).toBe(false);
  });

  it('#1378: a plain card whose first start failed for ANOTHER reason, retried after the TTL, is refused too', async () => {
    let expiredNow = false;
    const h = harness(undefined, dir, {
      get dispatch() {
        return expiredNow ? undefined : pending();
      },
      expired: () => (expiredNow ? gone() : undefined),
    });
    // first start: the folder is gone (a drive unplugged) — refused, briefing NOT spent
    expect(await create(h, { folder: `${dir}-not-there` })).toMatchObject({ notStarted: { reason: 'folder-missing' } });
    expect(h.spent).toEqual([]);
    // ...fifteen minutes later the drive is back and the user presses Try again
    expiredNow = true;
    const answer = await create(h);
    expect(isSessionNotStarted(answer)).toBe(true);
    expect((answer as { notStarted: { reason: string } }).notStarted.reason).toBe('briefing-expired');
    expect(h.created).toHaveLength(0);
  });

  it('#1378: the #1318 removed-AI card, Try again after the TTL — still refused, still naming its AI', async () => {
    let expiredNow = false;
    const h = harness(undefined, dir, {
      get dispatch() {
        return expiredNow ? undefined : pending({ providerId: 'custom:local-llama', providerName: 'Local Llama' });
      },
      expired: () =>
        expiredNow ? gone({ providerId: 'custom:local-llama', providerName: 'Local Llama' }) : undefined,
      registered: ['generic'],
    });
    expect(await create(h)).toEqual({ notStarted: { reason: 'ai-missing', aiName: 'Local Llama' } });
    // the briefing expires while the user is re-adding the AI
    expiredNow = true;
    const answer = (await create(h)) as { notStarted: Record<string, unknown> };
    expect(answer.notStarted).toMatchObject({ reason: 'briefing-expired', aiName: 'Local Llama' });
    // and NOT an ordinary session on the default AI, which is what it used to be
    expect(h.created).toHaveLength(0);
    expect(h.upserted).toHaveLength(0);
  });

  it('#1378: a card that already STARTED keeps starting — its briefing was spent on the first start', async () => {
    // A tombstone and a record together should not happen (starting spends), but
    // if they ever did, the card that ran must not be locked out of its own restart.
    const h = harness(undefined, dir, { prior: priorCard({ folder: dir }), expired: gone() });
    const answer = await create(h);
    expect(isSessionNotStarted(answer)).toBe(false);
    expect(answer).not.toBeNull();
  });

  // ── #1400: A DISPATCH MAIN NEVER HELD, ON A CARD THAT NEVER STARTED ────────
  // Dispatch, the card never tries to start, quit within 15 minutes, relaunch:
  // this process never held the id (no briefing, no tombstone). The card sends
  // what it was dispatched as, and is refused by the same name.
  const facts = { aiName: 'Codex', fromName: 'App', fromId: 'live-author', templateId: 'mine-1' };

  it('#1400: after a relaunch, a never-started card with its dispatch facts is refused by name — not the default AI', async () => {
    const h = harness(undefined, dir); // the registry holds nothing: a fresh process
    const answer = await create(h, { dispatchedAs: facts });
    expect(answer).toEqual({ notStarted: { reason: 'briefing-expired', ...facts } });
    expect(isSessionNotStarted(answer)).toBe(true);
    expect(h.created).toHaveLength(0);
    expect(h.upserted).toHaveLength(0);
    expect(h.submitted).toEqual([]);
    expect(h.warn).toHaveBeenCalledWith(stringContaining('lost its briefing to a relaunch'), expect.anything());
    expect(h.warn).not.toHaveBeenCalledWith(stringContaining('starting an ordinary session'), expect.anything());
  });

  it('#1400: the facts are untrusted — junk fields are dropped, and all-junk falls back to the old fail-open', async () => {
    const h = harness(undefined, dir);
    const partly = (await create(h, {
      dispatchedAs: { aiName: 'Codex', fromName: 42, templateId: 'x'.repeat(5000), extra: 'no' },
    })) as { notStarted: Record<string, unknown> };
    expect(partly.notStarted).toEqual({ reason: 'briefing-expired', aiName: 'Codex' });

    const h2 = harness(undefined, dir);
    const junk = await create(h2, { dispatchedAs: { aiName: 7 } });
    expect(isSessionNotStarted(junk)).toBe(false);
    expect(junk).not.toBeNull();
    expect(h2.warn).toHaveBeenCalledWith(stringContaining('dispatch briefing was not available'), expect.anything());
  });

  it('#1400: a card that already STARTED keeps starting after a relaunch, facts or not', async () => {
    const h = harness(undefined, dir, { prior: priorCard({ folder: dir }) });
    const answer = await create(h, { dispatchedAs: facts });
    expect(isSessionNotStarted(answer)).toBe(false);
    expect(answer).not.toBeNull();
  });

  it('#1400: a dispatch main DOES hold starts briefed, as before — the facts change nothing', async () => {
    const h = harness(undefined, dir, { dispatch: pending() });
    const answer = await create(h, { dispatchedAs: facts });
    expect(isSessionNotStarted(answer)).toBe(false);
    expect(h.created).toHaveLength(1);
    expect(h.spent).toEqual([DISPATCH_ID]);
  });

  it('#1400: a tombstone still wins over the card facts (main knows better)', async () => {
    const h = harness(undefined, dir, { expired: gone({ providerName: 'Local Llama' }) });
    const answer = (await create(h, { dispatchedAs: facts })) as { notStarted: Record<string, unknown> };
    expect(answer.notStarted.aiName).toBe('Local Llama');
  });

  it('refuses a dispatchId that is not a string (§5.29)', async () => {
    const h = harness(undefined, dir, { dispatch: pending() });
    // THE REFUSAL ITSELF, not merely "nothing was created" — which would also be
    // true if the handler had broken for an unrelated reason (review). This harness
    // sees `refuse`'s answer as `null`, the same shape every other refusal on this
    // channel produces, plus the reason in the log.
    expect(await create(h, { dispatchId: 42 })).toBeNull();
    expect(h.created).toEqual([]);
    expect(h.warn).toHaveBeenCalledWith(
      stringContaining('dispatchId must be a string'),
      expect.anything()
    );
  });

  it('logs a restarted dispatched card at DEBUG, not as a fault', async () => {
    // The param is in the saved layout, so a dispatched card re-sends it on every
    // reveal and every launch for the life of the workspace. A `warn` per remount
    // would make a genuinely lost briefing indistinguishable from routine noise —
    // so a card that HAS a record is a restart, and only a first start with an
    // unrecognised handle is worth the warning.
    const h = harness(undefined, dir, { prior: priorCard({ folder: dir }) });
    await create(h);
    expect(h.warn).not.toHaveBeenCalledWith(
      stringContaining('dispatch briefing was not available'),
      expect.anything()
    );
  });

  it('a briefing that THROWS does not cost the card its start', async () => {
    // The last thing on the spawn path, and the session is already live and bound by
    // the time it runs — so a throw escaping here would have the renderer paint
    // "never started" over a session that is running (#347's inversion). Provoked
    // with a template whose `rolePrompt` is not a string, which is what a
    // hand-mangled `workspace.json` can hold.
    const h = harness(undefined, dir, {
      dispatch: pending({
        template: { ...template(), rolePrompt: undefined as unknown as string },
      }),
    });
    expect(await create(h)).not.toBeNull();
    expect(h.created).toHaveLength(1);
    expect(h.logError).toHaveBeenCalledWith(
      stringContaining('briefing a dispatched session threw'),
      expect.anything()
    );
  });

  it('REFUSES BEFORE THE SPAWN when there is no typed-message transport', async () => {
    // `submitPrompt` needs a stream handle. Starting the session and finding out
    // afterwards leaves a live card with a role, a colour and no instruction —
    // which looks exactly like a dispatch that worked.
    // Driven by an adapter asking for an UNIMPLEMENTED transport since #952 — the
    // spawn is refused at the seam, which is the same "this card never started"
    // outcome the dispatch guard has to survive. It used to be driven by putting
    // the spawn on a PTY, which genuinely had no typed-message handle.
    const h = harness(undefined, dir, {
      dispatch: pending(),
      prior: {
        id: 'card-1',
        identity: { title: 'Security review of App', folder: dir, providerId: 'claude-code' },
        transport: 'pty' as unknown as TransportKind,
      } as PersistedSession,
    });
    await create(h);
    expect(h.created).toEqual([]);
    // And the handle is NOT spent, so the user can fix the transport and retry.
    expect(h.spent).toEqual([]);
  });

  it('SAYS SO LOUDLY if a session takes its start but not its briefing', async () => {
    // Not reachable through the gate above — what is left is an adapter that
    // answered with a PTY recipe despite being asked for a stream. `error`, because
    // the card is live, wearing a role, with no instruction in it.
    const h = harness(undefined, dir, { dispatch: pending(), submitAccepts: false });
    await create(h);
    expect(h.logError).toHaveBeenCalledWith(
      stringContaining('would not take its briefing'),
      expect.anything()
    );
  });

  it('marks the live session as unattended, so ExitPlanMode is refused at once', async () => {
    const { perms, sent } = streamPerms();
    const h = harness(undefined, dir, { dispatch: pending(), streamPermissions: perms });
    await create(h);
    perms.offer('live-1', {
      type: 'control_request',
      request_id: 'req-plan',
      request: { subtype: 'can_use_tool', tool_name: 'ExitPlanMode', input: {} },
    });
    // Answered at the server rather than held for the 300 s deadline — #948's
    // measured deny-writes story (`spike/findings/e13-948-plan-unattended.md`).
    expect(sent).toHaveLength(1);
    expect(sent[0].msg).toMatchObject({ response: { response: { behavior: 'deny' } } });
  });

  it('...and does NOT mark it when the briefing never landed', async () => {
    // If the prompt did not go in, the user is going to have to come and look at
    // this card, and the ordinary hold is what tells them to.
    const { perms, sent } = streamPerms();
    const h = harness(undefined, dir, {
      dispatch: pending(),
      streamPermissions: perms,
      submitAccepts: false,
    });
    await create(h);
    perms.offer('live-1', {
      type: 'control_request',
      request_id: 'req-plan',
      request: { subtype: 'can_use_tool', tool_name: 'ExitPlanMode', input: {} },
    });
    expect(sent).toEqual([]); // held
  });

  it('every built-in can be dispatched — a role prompt always reaches the session', async () => {
    // Generated from the list rather than written out three times, so a fourth
    // built-in is covered the day it ships.
    for (const t of BUILT_IN_TEMPLATES) {
      const h = harness(undefined, dir, { dispatch: pending({ template: t }) });
      await create(h);
      expect(h.submitted[0].text, t.name).toContain(t.rolePrompt.split('\n')[0]);
    }
  });
});

describe('usage, per AI (#1288)', () => {
  let dir: string;
  tempDirEach('sb-usage-', (d) => (dir = d));
  const { card, start } = cardHelpers(() => dir);

  const usagePushes = (h: { pushed: Array<{ channel: string; payload: unknown }> }) =>
    h.pushed
      .filter((p) => p.channel === 'sessions:usage')
      .map((p) => p.payload as { sessionId: string; estimateUsd?: number; usage: { input: number; output: number }; limits?: unknown[]; model?: string });

  const SPENT = { input: 1e6, output: 1e6, cacheRead: 0, cacheCreate: 0 };

  it('the transcript snapshot carries the PROVIDER’s price', () => {
    const h = harness(
      {
        transcripts: { projectsRoot: () => '/roots/claude' },
        usage: { estimateCostUsd: (u, model) => (model === 'known' ? u.output / 1e6 : undefined) },
      },
      dir,
      { prior: card() }
    );
    start(h);
    h.fireSnapshot({ sessionId: 'live-1', usage: SPENT, model: 'known' });
    expect(usagePushes(h).at(-1)?.estimateUsd).toBe(1);
  });

  it('an unknown model gets NO price — the field is absent, not 0 and not Sonnet', () => {
    const h = harness(
      {
        transcripts: { projectsRoot: () => '/roots/claude' },
        usage: { estimateCostUsd: () => undefined },
      },
      dir,
      { prior: card() }
    );
    start(h);
    h.fireSnapshot({ sessionId: 'live-1', usage: SPENT, model: 'some-new-model' });
    const last = usagePushes(h).at(-1)!;
    expect(last.usage.output).toBe(1e6); // the tokens still go
    expect('estimateUsd' in last).toBe(false);
  });

  it('a provider that declares no price list: tokens, and no price', () => {
    const h = harness({ transcripts: { projectsRoot: () => '/roots/x' } }, dir, { prior: card() });
    start(h);
    h.fireSnapshot({ sessionId: 'live-1', usage: SPENT, model: 'anything' });
    expect('estimateUsd' in usagePushes(h).at(-1)!).toBe(false);
  });

  it('a price list that THROWS or answers nonsense is no price, and the snapshot still goes', () => {
    for (const estimateCostUsd of [
      () => {
        throw new Error('price list exploded');
      },
      () => NaN,
      () => -3,
    ]) {
      const h = harness(
        { transcripts: { projectsRoot: () => '/roots/x' }, usage: { estimateCostUsd } },
        dir,
        { prior: card() }
      );
      start(h);
      h.fireSnapshot({ sessionId: 'live-1', usage: SPENT, model: 'm' });
      const pushes = usagePushes(h);
      expect(pushes).toHaveLength(1);
      expect('estimateUsd' in pushes[0]).toBe(false);
    }
  });

  describe('an AI that reports usage per turn (the `usage` engine event)', () => {
    it('adds the turns up, prices them, and keeps the latest plan-limit windows', () => {
      const h = harness(
        { usage: { estimateCostUsd: (u) => u.input / 1e6 } }, // no `transcripts`
        dir,
        { prior: card() }
      );
      start(h);
      h.fireEngineEvent('live-1', { type: 'usage', inputTokens: 1e6, outputTokens: 10, model: 'm1' });
      h.fireEngineEvent('live-1', {
        type: 'usage',
        inputTokens: 1e6,
        outputTokens: 5,
        limits: [{ id: 'primary', usedPercent: 3, windowMinutes: 300, resetsAt: '2026-10-16T15:19:00Z' }],
      });
      const last = usagePushes(h).at(-1)!;
      expect(last.usage.input).toBe(2e6);
      expect(last.usage.output).toBe(15);
      expect(last.model).toBe('m1'); // the last model NAMED, not erased by a turn that named none
      expect(last.estimateUsd).toBe(2);
      expect(last.limits).toEqual([
        { id: 'primary', usedPercent: 3, windowMinutes: 300, resetsAt: '2026-10-16T15:19:00Z' },
      ]);
    });

    it('tokens WITHOUT a price when the AI has no price list (Codex’s case)', () => {
      const h = harness({}, dir, { prior: card() });
      start(h);
      h.fireEngineEvent('live-1', { type: 'usage', inputTokens: 11962, cacheReadTokens: 7296, outputTokens: 11 });
      const last = usagePushes(h).at(-1)!;
      expect(last.usage).toMatchObject({ input: 11962, cacheRead: 7296, output: 11 });
      expect('estimateUsd' in last).toBe(false);
    });

    it('ONE PATH PER PROVIDER: a provider with transcripts has its usage events ignored', () => {
      const h = harness({ transcripts: { projectsRoot: () => '/roots/x' } }, dir, { prior: card() });
      start(h);
      h.fireEngineEvent('live-1', { type: 'usage', inputTokens: 5, outputTokens: 5 });
      expect(usagePushes(h)).toEqual([]);
    });

    it('ignores every other event, and a frame draining after the exit cannot restart the count', () => {
      const h = harness({}, dir, { prior: card() });
      start(h);
      h.fireEngineEvent('live-1', { type: 'turn-end', failed: false, label: 'x' });
      expect(usagePushes(h)).toEqual([]);
      h.fireEngineEvent('live-1', { type: 'usage', inputTokens: 7 });
      h.fireExit('live-1');
      h.fireEngineEvent('live-1', { type: 'usage', inputTokens: 1 });
      // the last push is still the real total, not a fresh count of 1
      expect(usagePushes(h)).toHaveLength(1);
      expect(usagePushes(h).at(-1)!.usage.input).toBe(7);
    });

    it('a provider that reports NOTHING sends nothing: no snapshot, no invented zeroes', () => {
      const h = harness({}, dir, { prior: card() });
      start(h);
      // no transcript, no usage event: the provider declares and reports nothing
      h.fireStatus('live-1', 'done');
      expect(usagePushes(h)).toEqual([]);
    });
  });

  // #1897: both paths only PUSH, and only when something new is counted, so a
  // window that reloads asks once for what each live session has spent.
  describe('sessions:usageAll — the pull a reloaded window makes', () => {
    const CLI_COST = { totalCostUSD: 0.5, modelUsage: {} };

    it('a transcript session: its snapshot, priced, with the CLI’s own figure beside it', () => {
      const h = harness(
        {
          transcripts: { projectsRoot: () => '/roots/claude' },
          usage: { estimateCostUsd: (u, model) => (model === 'known' ? u.output / 1e6 : undefined) },
        },
        dir,
        {
          prior: card(),
          snapshotExtra: { 'live-1': { usage: SPENT, model: 'known', cliCost: CLI_COST, title: 'not usage' } },
        }
      );
      start(h);
      expect(h.call('sessions:usageAll')).toEqual([
        { sessionId: 'live-1', usage: SPENT, model: 'known', cliCost: CLI_COST, estimateUsd: 1 },
      ]);
    });

    it('carries the prompt-cache fact, so a reloaded card’s countdown is back at once (#1613)', () => {
      const promptCache = { at: '2026-12-15T10:00:00.000Z', ttl: '1h' };
      const h = harness({ transcripts: { projectsRoot: () => '/roots/claude' } }, dir, {
        prior: card(),
        snapshotExtra: { 'live-1': { usage: SPENT, promptCache } },
      });
      start(h);
      expect(h.call('sessions:usageAll')).toEqual([{ sessionId: 'live-1', usage: SPENT, promptCache }]);
    });

    it('an AI that reports per turn: the same report its last push carried, plan limits included', () => {
      const h = harness({ usage: { estimateCostUsd: (u) => u.input / 1e6 } }, dir, { prior: card() });
      start(h);
      h.fireEngineEvent('live-1', {
        type: 'usage',
        inputTokens: 1e6,
        outputTokens: 5,
        model: 'm1',
        limits: [{ id: 'primary', usedPercent: 3, windowMinutes: 300 }],
      });
      const pulled = h.call('sessions:usageAll') as unknown[];
      expect(pulled).toEqual([usagePushes(h).at(-1)]);
      expect(pulled[0]).toMatchObject({ estimateUsd: 1, limits: [{ id: 'primary', usedPercent: 3 }] });
    });

    it('a session that exited is left out, as the window drops it from the total', () => {
      const h = harness({}, dir, { prior: card() });
      start(h);
      h.fireEngineEvent('live-1', { type: 'usage', inputTokens: 7 });
      expect(h.call('sessions:usageAll')).toHaveLength(1);
      h.fireExit('live-1');
      expect(h.call('sessions:usageAll')).toEqual([]);
    });

    it('a transcript session that EXITED is left out too, though its watch may still be up', () => {
      // A session that exits by itself keeps its watch until it is torn down,
      // and the manager still lists it: only the exit mark keeps it out.
      const h = harness({ transcripts: { projectsRoot: () => '/roots/claude' } }, dir, {
        prior: card(),
        snapshotExtra: { 'live-1': { usage: SPENT } },
      });
      start(h);
      expect(h.call('sessions:usageAll')).toHaveLength(1);
      h.fireExit('live-1');
      expect(h.call('sessions:usageAll')).toEqual([]);
    });

    it('a transcript push AFTER the exit is marked `ended`, still goes, and is still stored (#1916)', () => {
      // The CLI writes its cost line as it exits, so the drain that reads it
      // lands after the exit. The window dropped the session from its total on
      // the exit and the pull above leaves it out; the mark is what keeps the
      // push from putting it back, so the total agrees across a reload.
      const h = harness({ transcripts: { projectsRoot: () => '/roots/claude' } }, dir, { prior: card() });
      start(h);
      h.fireSnapshot({ sessionId: 'live-1', usage: SPENT });
      expect('ended' in usagePushes(h).at(-1)!).toBe(false); // a live session's push is unmarked
      h.fireExit('live-1');
      const LAST = { ...SPENT, output: 2e6 };
      h.fireSnapshot({ sessionId: 'live-1', usage: LAST });
      expect(usagePushes(h).at(-1)).toMatchObject({ sessionId: 'live-1', usage: LAST, ended: true });
      // the pull agrees: nothing for it
      expect(h.call('sessions:usageAll')).toEqual([]);
      // ...and the card keeps the final figure, as it did before
      expect(h.cards.find((c) => c.id === 'card-1')?.usage).toEqual(LAST);
    });

    it('nothing to report sends nothing: no invented zeroes', () => {
      // no usage event, and a snapshot that carries no usage
      const h = harness({}, dir, { prior: card() });
      start(h);
      expect(h.call('sessions:usageAll')).toEqual([]);
    });

    it('a watched session that has counted nothing yet (all zeroes) is not reported', () => {
      const ZERO = { input: 0, output: 0, cacheRead: 0, cacheCreate: 0, thinking: 0 };
      const h = harness({ transcripts: { projectsRoot: () => '/roots/claude' } }, dir, {
        prior: card(),
        snapshotExtra: { 'live-1': { usage: ZERO } },
      });
      start(h);
      expect(h.call('sessions:usageAll')).toEqual([]);
    });
  });
});

// E40 item 11 (#1294): a card switched from one AI to another, and back. The
// pure re-pointing is `ai-switch.test.ts`; this pins that the CHANNEL and the
// ordinary start obey it — park on the way out, resume on the way back, ask
// before stopping a turn, brief only a fresh first start.
describe('sessions:switchAi — one card, one conversation per AI (#1294)', () => {
  let folder: string;
  tempDirEach('sb-switch-ai-', (d) => (folder = d));

  /** both AIs resume any id they are handed (an ACP agent's rule) */
  const caps = (): ProviderCapabilities => ({ resume: { canResume: () => true } });
  const names: Record<string, string> = { generic: 'Claude Code', other: 'Codex' };
  const make = (over: Parameters<typeof harness>[2] = {}) =>
    harness(caps(), folder, {
      prior: priorCard({ folder, nativeSessionId: 'claude-1' }),
      registered: ['generic', 'other'],
      providerName: (id) => names[id],
      status: 'idle',
      spawnIds: ['live-1', 'live-2', 'live-3', 'live-4', 'live-5'],
      ...over,
    });
  const start = (h: ReturnType<typeof harness>) =>
    h.call('sessions:create', { cardId: 'card-1', folder, title: 't' }) as { id: string };
  const switchTo = (h: ReturnType<typeof harness>, providerId: unknown, extra: Record<string, unknown> = {}) =>
    h.call('sessions:switchAi', { cardId: 'card-1', providerId, ...extra });
  const card = (h: ReturnType<typeof harness>) => h.cards.find((c) => c.id === 'card-1');

  // Issue 2223: a worker session that is switched carries on, and is not one the user closed
  it('says that the session ended because its AI was switched', () => {
    const ended: unknown[][] = [];
    const h = make({
      startedSessions: {
        peek: () => undefined,
        claim: () => undefined,
        began: () => undefined,
        statusChanged: () => undefined,
        ended: (...a: unknown[]) => void ended.push(a),
      },
    });
    start(h);
    expect(switchTo(h, 'other')).toEqual({ ok: true, changed: true });
    expect(ended[0]).toEqual(['live-1', 'switched-ai']);
  });

  // Issue 2345: a PM is moved as any card is, but only to an AI that can be a PM
  describe('a PM', () => {
    const pmStarts = (over: Record<string, unknown> = {}) => ({
      peek: () => undefined,
      claim: () => undefined,
      began: () => undefined,
      statusChanged: () => undefined,
      ended: () => undefined,
      isPmCard: () => true,
      noPmOn: () => Promise.resolve(undefined),
      ...over,
    });

    it('goes there with its conversation parked, and the PM side is told before anything can start it', async () => {
      const moved: unknown[][] = [];
      const h = make({ startedSessions: pmStarts({ pmMoved: (...a: unknown[]) => void moved.push([...a, card(h)?.identity.providerId]) }) });
      start(h);
      expect(await switchTo(h, 'other')).toEqual({ ok: true, changed: true });
      expect(moved).toEqual([['card-1', 'generic', false, 'other']]);
      expect(card(h)?.conversations?.generic).toBeDefined();
      expect(await switchTo(h, 'generic')).toEqual({ ok: true, changed: true });
      expect(moved[1]).toEqual(['card-1', 'other', true, 'generic']);
    });

    it('is not moved to one that cannot be, and nothing of it ends', async () => {
      const h = make({ startedSessions: pmStarts({ noPmOn: () => Promise.resolve('signed-out') }) });
      start(h);
      expect(await switchTo(h, 'other', { stopFirst: true })).toEqual({ ok: false, reason: 'not-for-pm', no: 'signed-out' });
      expect(card(h)?.identity.providerId).toBe('generic');
      expect(card(h)?.aiSwitches).toBeUndefined();
      // where it is already nobody asks
      expect(await switchTo(h, 'generic')).toMatchObject({ ok: true });
    });

    it('that nobody has written to is just on another AI: no mark, nothing to go back to', async () => {
      const moved = vi.fn();
      const h = make({ prior: priorCard({ folder }), startedSessions: pmStarts({ isIdlePm: () => true, pmMoved: moved }) });
      expect(await switchTo(h, 'other')).toEqual({ ok: true, changed: true });
      expect(card(h)?.identity.providerId).toBe('other');
      expect(card(h)?.aiSwitches).toBeUndefined();
      expect(card(h)?.conversations).toBeUndefined();
      expect(moved).not.toHaveBeenCalled();
      // showing it still starts nothing
      expect(start(h)).toEqual({ notStarted: { reason: 'pm-idle' } });
    });

    it('whose AI is not set up any more is started on no other one, and says which it was', () => {
      const h = make({
        prior: priorCard({ folder, identity: { title: 't', folder, providerId: 'gone' }, nativeSessionId: 'theirs' }),
        startedSessions: pmStarts(),
      });
      const answer = start(h);
      expect(answer).toEqual({ notStarted: { reason: 'ai-missing', aiName: 'gone', pm: true } });
      expect(isSessionNotStarted(answer)).toBe(true);
      expect(h.created).toEqual([]);
      expect(card(h)?.nativeSessionId).toBe('theirs');
    });
  });

  // Issue 2344: a PM's session on an AI nobody has checked is held to nothing
  it("says that the PM's limit is gone, and only where a PM started the card and the AI cannot be limited", () => {
    const startedSessions = {
      peek: () => undefined,
      claim: () => undefined,
      began: () => undefined,
      statusChanged: () => undefined,
      ended: () => undefined,
      limited: (ai: string) => ai !== 'other',
    };
    const startedBy = { cardId: 'pm', name: 'PM', at: 'x' };
    const prior = priorCard({ folder, nativeSessionId: 'claude-1', startedBy });
    const h = make({ prior, startedSessions });
    expect(switchTo(h, 'other')).toEqual({ ok: true, changed: true, limitGone: true });
    expect(switchTo(h, 'generic')).toEqual({ ok: true, changed: true });
    expect(switchTo(make({ startedSessions }), 'other')).toEqual({ ok: true, changed: true });
  });

  // Issue 2344: a session a PM started stays where it is until the user moves it
  describe('one a PM started that cannot go on on its AI', () => {
    const startedBy = { cardId: 'pm', name: 'PM', at: 'x', ai: { id: 'gone', name: 'My Own' } };
    const of = (held: () => { why: 'limit' | 'missing'; ai: string; pmGone?: true } | undefined, providerId = 'generic') =>
      make({
        registered: ['generic', 'other', 'claude-code'],
        prior: priorCard({
          folder,
          identity: { title: 't', folder, providerId },
          nativeSessionId: 'theirs',
          startedBy,
          autonomy: 'full-auto',
        }),
        startedSessions: {
          peek: () => undefined,
          claim: () => undefined,
          began: () => undefined,
          statusChanged: () => undefined,
          ended: () => undefined,
          held,
          workerMode: () => 'ask' as const,
        },
      });

    it('its AI is gone: not started on the default one, and the card says which it was', () => {
      const h = of(() => ({ why: 'missing', ai: 'My Own' }), 'gone');
      expect(start(h)).toEqual({ notStarted: { reason: 'ai-missing', aiName: 'My Own', started: true } });
      expect(h.created).toEqual([]);
      expect(card(h)?.nativeSessionId).toBe('theirs');
    });

    it('its PM is not in full-auto: not started, until it is, or the user moves it', () => {
      let held: { why: 'limit'; ai: string } | undefined = { why: 'limit', ai: 'Codex' };
      const h = of(() => held);
      expect(start(h)).toEqual({ notStarted: { reason: 'pm-stricter', aiName: 'Codex' } });
      expect(h.created).toEqual([]);
      // moving it there is the user's own doing, and starts it once
      switchTo(h, 'other');
      start(h);
      expect(h.created).toHaveLength(1);
      h.call('sessions:dropLive', 'card-1');
      expect(start(h)).toEqual({ notStarted: { reason: 'pm-stricter', aiName: 'Codex' } });
      held = undefined;
      start(h);
      expect(h.created).toHaveLength(2);
    });

    it('its PM is gone: the refusal and the card in the list say so', async () => {
      const h = of(() => ({ why: 'limit', ai: 'My Own', pmGone: true }));
      const answer = start(h);
      expect(answer).toEqual({ notStarted: { reason: 'pm-stricter', aiName: 'My Own', pmGone: true } });
      expect(isSessionNotStarted(answer)).toBe(true);
      expect(await h.call('sessions:cards')).toMatchObject([{ heldPmGone: true }]);
    });

    it('moved, it is told what the PM side makes of what it was told so far', () => {
      const h = make({
        prior: priorCard({ folder, identity: { title: 't', folder, providerId: 'other' }, startedBy, standing: 'the words it had' }),
        startedSessions: {
          peek: () => undefined,
          claim: () => undefined,
          began: () => undefined,
          statusChanged: () => undefined,
          ended: () => undefined,
          movedWords: (_card: string, ai: string, had?: string) => `on ${ai}: ${had}`,
        },
      });
      switchTo(h, 'generic');
      start(h);
      expect(card(h)?.standing).toBe('on generic: the words it had');
    });

    it('moved on to Claude, it gets no more than its PM has', () => {
      const h = of(() => undefined, 'other');
      switchTo(h, 'claude-code');
      start(h);
      expect(h.created[0].autonomy).toBe('ask');
      expect(card(h)?.autonomy).toBe('ask');
    });
  });

  it('Claude → Codex → Claude: the way back resumes the ORIGINAL Claude conversation', () => {
    const h = make();
    start(h);
    expect(h.created[0].resumeSessionId).toBe('claude-1');

    expect(switchTo(h, 'other')).toEqual({ ok: true, changed: true });
    // the Claude session is gone, and its conversation is PARKED, not dropped
    expect(h.removed).toEqual(['live-1']);
    expect(card(h)?.identity.providerId).toBe('other');
    expect(card(h)?.nativeSessionId).toBeUndefined();
    expect(card(h)?.conversations?.generic?.nativeSessionId).toBe('claude-1');
    expect(card(h)?.aiSwitches?.map((m) => [m.from.name, m.to.name, m.briefed])).toEqual([
      ['Claude Code', 'Codex', false],
    ]);

    // the re-armed start is FRESH on Codex: it has never been on Codex
    const codex = start(h);
    expect(h.created[1].identity.providerId).toBe('other');
    expect(h.created[1].resumeSessionId).toBeUndefined();
    h.fireNativeId(codex.id, 'codex-1');
    expect(card(h)?.nativeSessionId).toBe('codex-1');

    expect(switchTo(h, 'generic')).toEqual({ ok: true, changed: true });
    expect(card(h)?.nativeSessionId).toBe('claude-1');
    expect(card(h)?.conversations?.other?.nativeSessionId).toBe('codex-1');
    expect(card(h)?.conversations?.generic).toBeUndefined();

    // …and THIS start resumes it, through the ordinary path
    start(h);
    expect(h.created[2].identity.providerId).toBe('generic');
    expect(h.created[2].resumeSessionId).toBe('claude-1');

    // and Codex, a second time, resumes Codex's own
    expect(switchTo(h, 'other')).toEqual({ ok: true, changed: true });
    start(h);
    expect(h.created[3].resumeSessionId).toBe('codex-1');
  });

  it('a switch to the AI the card is already on changes nothing', () => {
    const h = make();
    start(h);
    expect(switchTo(h, 'generic')).toEqual({ ok: true, changed: false });
    expect(h.removed).toEqual([]);
    expect(card(h)?.aiSwitches).toBeUndefined();
  });

  it.each([
    ['a missing provider id', undefined, 'bad-request'],
    ['a provider id that is not one', '../codex', 'bad-request'],
    ['an AI this run did not register', 'gemini', 'unavailable'],
  ])('refuses %s and leaves the card and its session alone', (_what, providerId, reason) => {
    const h = make();
    start(h);
    expect(switchTo(h, providerId)).toEqual({ ok: false, reason });
    expect(h.removed).toEqual([]);
    expect(card(h)?.identity.providerId).toBe('generic');
    expect(card(h)?.nativeSessionId).toBe('claude-1');
  });

  it('refuses a card it does not have', () => {
    const h = make();
    expect(h.call('sessions:switchAi', { cardId: 'nope', providerId: 'other' })).toEqual({
      ok: false,
      reason: 'no-card',
    });
  });

  for (const [status, busy] of [
    ['working', 'working'],
    ['needs-permission', 'waiting'],
    ['needs-input', 'waiting'],
  ]) {
    it(`asks first while the session is ${status} — and only a literal yes stops it`, () => {
      const h = make({ status });
      start(h);
      expect(switchTo(h, 'other')).toEqual({ ok: false, reason: 'busy', busy });
      expect(switchTo(h, 'other', { stopFirst: 'yes' })).toEqual({ ok: false, reason: 'busy', busy });
      expect(h.removed).toEqual([]);
      expect(card(h)?.identity.providerId).toBe('generic');
      expect(switchTo(h, 'other', { stopFirst: true })).toEqual({ ok: true, changed: true });
      expect(h.removed).toEqual(['live-1']);
    });
  }

  it('the briefing hook is asked ONLY for the fresh first start after a switch', () => {
    const asked: string[] = [];
    const h = make({
      aiSwitchBriefing: (req) => {
        asked.push(`${req.mark.from.providerId}->${req.mark.to.providerId}:${req.fromConversation?.nativeSessionId}`);
        return { text: 'BRIEFING', turnsSummarised: 3 };
      },
    });
    start(h);
    expect(asked).toEqual([]); // an ordinary start is never briefed
    switchTo(h, 'other');
    const codex = start(h);
    expect(asked).toEqual(['generic->other:claude-1']);
    expect(h.submitted).toEqual([{ id: codex.id, text: 'BRIEFING' }]);
    const mark = card(h)?.aiSwitches?.[0];
    expect(mark?.arrivedAt).toEqual(expect.any(String));
    expect(mark).toMatchObject({ briefed: true, turnsSummarised: 3 });

    // a relaunch on Codex is not a first start: not asked again
    h.fireNativeId(codex.id, 'codex-1');
    h.call('sessions:dropLive', 'card-1');
    start(h);
    expect(asked).toHaveLength(1);

    // switching BACK is a resume: never briefed
    switchTo(h, 'generic');
    start(h);
    expect(asked).toHaveLength(1);
    expect(h.submitted).toHaveLength(1);
  });

  it('a card switched to an AI that is not here now does NOT start on the default — and keeps every conversation', () => {
    // The AI switched to vanished (uninstalled, PATH changed) before the next
    // start. The plan's fall-back to the default would start Claude on a card
    // the user moved to Codex, and write a new Claude head over the parked one.
    const h = make();
    start(h);
    switchTo(h, 'other');
    const start2 = start(h);
    h.fireNativeId(start2.id, 'codex-1');
    const gone = harness(caps(), folder, {
      prior: card(h),
      registered: ['generic'],
      providerName: (id) => names[id],
      status: 'idle',
    });
    expect(gone.call('sessions:create', { cardId: 'card-1', folder, title: 't' })).toBeNull();
    expect(gone.created).toHaveLength(0);
    const kept = gone.cards.find((c) => c.id === 'card-1');
    expect(kept?.identity.providerId).toBe('other');
    expect(kept?.nativeSessionId).toBe('codex-1');
    expect(kept?.conversations?.generic?.nativeSessionId).toBe('claude-1');
    // …and the overlay's way back is offered, and says it resumes
    const wire = (gone.call('sessions:cards') as Promise<Array<{ cardId: string; switchBack?: unknown; providerId?: string }>>);
    return wire.then((cards) => {
      const c = cards.find((x) => x.cardId === 'card-1');
      expect(c?.providerId).toBe('other');
      expect(c?.switchBack).toEqual({ providerId: 'generic', name: 'Claude Code', resumes: true });
      // and the way back itself works: Claude is registered, its conversation un-parks
      expect(gone.call('sessions:switchAi', { cardId: 'card-1', providerId: 'generic' })).toEqual({ ok: true, changed: true });
      gone.call('sessions:create', { cardId: 'card-1', folder, title: 't' });
      expect(gone.created[0].resumeSessionId).toBe('claude-1');
    });
  });

  it('a card that never switched still falls back to the default when its AI is gone, as before', () => {
    const h = harness(caps(), folder, {
      prior: priorCard({ folder, identity: { title: 't', folder, providerId: 'vanished' } }),
      registered: ['generic'],
    });
    h.call('sessions:create', { cardId: 'card-1', folder, title: 't' });
    expect(h.created[0].identity.providerId).toBe('generic');
  });

  it('a parked conversation is HELD — another card cannot be moved into it', () => {
    const h = make({
      otherCards: [
        priorCard({
          folder,
          id: 'card-2',
          identity: { title: 'x', folder, providerId: 'other' },
          conversations: { generic: { nativeSessionId: 'parked-1', parkedAt: '' } },
        }),
      ],
    });
    expect(h.call('sessions:switchConversation', { cardId: 'card-1', conversationId: 'parked-1' })).toEqual({
      ok: false,
      reason: 'held',
    });
  });

  describe('the divider (#1294, the data #1295 builds on)', () => {
    const dividers = (feed: ClaudeFedFeed, id: string) =>
      feed
        .blocks(id)
        .filter((b) => b.kind === 'ai-switch')
        .map((b) => [b.aiSwitch?.from.name, b.aiSwitch?.to.name]);

    it('a fresh conversation after a switch OPENS with it', () => {
      const feed = new ClaudeFedFeed();
      const h = make({ streamFeed: feed });
      start(h);
      switchTo(h, 'other');
      const codex = start(h);
      expect(dividers(feed, codex.id)).toEqual([['Claude Code', 'Codex']]);
      expect(feed.blocks(codex.id)[0].kind).toBe('ai-switch');
    });

    it('a resume whose history the AI replays itself waits for that replay', () => {
      const feed = new ClaudeFedFeed();
      const h = make({ streamFeed: feed });
      start(h);
      switchTo(h, 'other');
      const codex = start(h);
      h.fireNativeId(codex.id, 'codex-1');
      switchTo(h, 'generic');
      const back = start(h);
      // the ARRIVAL into Claude, placed once the AI has named its conversation
      expect(feed.blocks(back.id)).toEqual([]);
      feed.ingest(back.id, { type: 'conversation', id: 'claude-1' });
      expect(dividers(feed, back.id)).toEqual([['Codex', 'Claude Code']]);
    });

    // #1303: a provider that LOCATES transcripts (so the watch is armed) but
    // declares no reader gets no replay — and its divider takes the same
    // fallback, rather than being lost with the replay that never ran.
    it('a resume with transcripts but NO reader still gets its divider, after the conversation', () => {
      const root = tempDir('sb-switch-ai-root-');
      const feed = new ClaudeFedFeed();
      const h = harness({ resume: { canResume: () => true }, transcripts: { projectsRoot: () => root } }, folder, {
        prior: priorCard({ folder, nativeSessionId: 'claude-1' }),
        registered: ['generic', 'other'],
        providerName: (id) => names[id],
        status: 'idle',
        spawnIds: ['live-1', 'live-2', 'live-3', 'live-4', 'live-5'],
        streamFeed: feed,
      });
      start(h);
      switchTo(h, 'other');
      const codex = start(h);
      h.fireNativeId(codex.id, 'codex-1');
      switchTo(h, 'generic');
      const back = start(h);
      expect(feed.blocks(back.id)).toEqual([]);
      feed.ingest(back.id, { type: 'conversation', id: 'claude-1' });
      expect(dividers(feed, back.id)).toEqual([['Codex', 'Claude Code']]);
    });

    // ── #1295: the briefing, the live divider, what each arrival WAS ─────────
    const markOf = (feed: ClaudeFedFeed, id: string) => feed.blocks(id).find((b) => b.kind === 'ai-switch')?.aiSwitch;

    it('the Feed of the session being left is handed to the briefing — and the divider updates LIVE', () => {
      const feed = new ClaudeFedFeed();
      let req: Parameters<NonNullable<SessionIpcDeps['aiSwitchBriefing']>>[0] | undefined;
      const h = make({
        streamFeed: feed,
        aiSwitchBriefing: (r) => {
          req = r;
          return { text: 'BRIEFING', turnsSummarised: 2, briefingRef: 'card-1/m' };
        },
      });
      const claude = start(h);
      feed.placeMarker(claude.id, { kind: 'user', text: 'fix the login redirect' }, 'now');
      switchTo(h, 'other');
      const codex = start(h);
      // what the Claude session's Feed held, taken BEFORE it was torn down
      expect(req?.fromFeed?.blocks.map((b) => b.text)).toEqual(['fix the login redirect']);
      expect(req?.keepMarkIds).toEqual([req?.mark.id]);
      // the divider placed at the top now says what was sent — no relaunch
      expect(markOf(feed, codex.id)).toMatchObject({
        briefed: true,
        turnsSummarised: 2,
        briefingRef: 'card-1/m',
      });
      expect(markOf(feed, codex.id)?.arrivedAt).toEqual(expect.any(String));
      expect(markOf(feed, codex.id)?.resumed).toBeUndefined();
      expect(markOf(feed, codex.id)?.startedFresh).toBeUndefined();
    });

    it('a briefing that THROWS: the AI still starts, nothing is sent, and the mark and divider say so', () => {
      const feed = new ClaudeFedFeed();
      const h = make({
        streamFeed: feed,
        aiSwitchBriefing: () => {
          throw new Error('transcript locked');
        },
      });
      start(h);
      switchTo(h, 'other');
      const codex = start(h);
      expect(h.created).toHaveLength(2);
      expect(h.submitted).toEqual([]);
      expect(card(h)?.aiSwitches?.[0]).toMatchObject({ briefed: false, briefingFailed: true });
      expect(markOf(feed, codex.id)).toMatchObject({ briefed: false, briefingFailed: true });
    });

    it('a briefing the session will not TAKE is recorded as failed, never as sent', () => {
      const feed = new ClaudeFedFeed();
      const h = make({
        streamFeed: feed,
        submitAccepts: false,
        aiSwitchBriefing: () => ({ text: 'BRIEFING', turnsSummarised: 2, briefingRef: 'card-1/m' }),
      });
      start(h);
      switchTo(h, 'other');
      const codex = start(h);
      expect(card(h)?.aiSwitches?.[0]).toMatchObject({ briefed: false, briefingFailed: true });
      expect(card(h)?.aiSwitches?.[0].briefingRef).toBeUndefined();
      expect(markOf(feed, codex.id)?.briefed).toBe(false);
    });

    it('nothing to hand over: fresh, neither briefed nor failed', () => {
      const feed = new ClaudeFedFeed();
      const h = make({ streamFeed: feed, aiSwitchBriefing: () => undefined });
      start(h);
      switchTo(h, 'other');
      const codex = start(h);
      const m = markOf(feed, codex.id);
      expect(m).toMatchObject({ briefed: false });
      expect(m?.arrivedAt).toEqual(expect.any(String));
      expect(m?.briefingFailed).toBeUndefined();
      expect(m?.resumed).toBeUndefined();
      expect(m?.startedFresh).toBe(true);
    });

    it('a switch BACK is recorded as a resume, and briefs nothing', () => {
      const feed = new ClaudeFedFeed();
      let asked = 0;
      const h = make({
        streamFeed: feed,
        aiSwitchBriefing: () => {
          asked++;
          return { text: 'BRIEFING', turnsSummarised: 1 };
        },
      });
      start(h);
      switchTo(h, 'other');
      const codex = start(h);
      h.fireNativeId(codex.id, 'codex-1');
      switchTo(h, 'generic');
      const back = start(h);
      feed.ingest(back.id, { type: 'conversation', id: 'claude-1' });
      expect(asked).toBe(1);
      expect(card(h)?.aiSwitches?.[1]).toMatchObject({ resumed: true, briefed: false });
      expect(markOf(feed, back.id)).toMatchObject({ resumed: true });
    });

    it('the Feed kept for one switch is never handed to a later one, and a closed card forgets its briefings', () => {
      const feed = new ClaudeFedFeed();
      const blocksSeen: number[] = [];
      const forgot: string[] = [];
      const h = make({
        streamFeed: feed,
        aiSwitchBriefing: (r) => {
          blocksSeen.push(r.fromFeed?.blocks.length ?? 0);
          return undefined;
        },
        forgetBriefings: (id) => forgot.push(id),
      });
      const claude = start(h);
      feed.placeMarker(claude.id, { kind: 'user', text: 'one' }, 'now');
      switchTo(h, 'other');
      start(h);
      expect(blocksSeen).toEqual([1]);
      h.call('sessions:closeCard', 'card-1');
      expect(forgot).toEqual(['card-1']);
    });

    it('sessions:briefingText answers from the wiring, and never rejects', () => {
      const h = make({
        briefingText: (ref) => (ref === 'card-1/m' ? { ok: true, text: 'EXACT' } : { ok: false, reason: 'gone' }),
      });
      expect(h.call('sessions:briefingText', 'card-1/m')).toEqual({ ok: true, text: 'EXACT' });
      expect(h.call('sessions:briefingText', 'x/y')).toEqual({ ok: false, reason: 'gone' });
      const throws = make({
        briefingText: () => {
          throw new Error('disk gone');
        },
      });
      expect(throws.call('sessions:briefingText', 'card-1/m')).toEqual({ ok: false, reason: 'gone' });
      expect(make().call('sessions:briefingText', 'card-1/m')).toEqual({ ok: false, reason: 'gone' });
    });

    it('a card that never switched draws none', () => {
      const feed = new ClaudeFedFeed();
      const h = make({ streamFeed: feed });
      const rec = start(h);
      expect(feed.blocks(rec.id)).toEqual([]);
    });
  });
});

// #1362 — a card whose CLI has exited must not read as the leftover `done`.
//
// The state machine calls both a finished turn and a clean exit `done`, and
// since #1351 every surface reads `done` as "waiting for you". `sessions:cards`
// is the one list the tab, the row and the pill render from, so the fact is
// projected here — 'ended' joins 'suspended' as a name for something about the
// PROCESS, never a state anything transitions to.
describe("an exited session's card says 'ended', not the leftover 'done' (#1362)", () => {
  const CARD = 'card-1';
  let dir: string;
  tempDirEach('sb-ended-', (d) => (dir = d));
  const { card, start } = cardHelpers(() => dir, CARD);
  const statusOf = async (h: { call: (c: string, ...a: unknown[]) => unknown }): Promise<string> => {
    const cards = (await h.call('sessions:cards')) as Array<{ cardId: string; status: string }>;
    return cards.find((c) => c.cardId === CARD)!.status;
  };

  it('a finished turn with its process still running is `done` — "waiting", exactly as before', async () => {
    const h = harness(undefined, dir, { prior: card(), liveIds: ['live-1'], status: 'done' });
    await start(h);
    expect(await statusOf(h)).toBe('done');
  });

  it('the same card once its process has exited cleanly is `ended`', async () => {
    const exitCodes: Record<string, number> = {};
    const h = harness(undefined, dir, { prior: card(), liveIds: ['live-1'], status: 'done', exitCodes });
    await start(h);
    exitCodes['live-1'] = 0;
    expect(await statusOf(h)).toBe('ended');
  });

  it('a nonzero exit after a finished turn is `ended` too — the state machine kept it `done`', async () => {
    const exitCodes: Record<string, number> = {};
    const h = harness(undefined, dir, { prior: card(), liveIds: ['live-1'], status: 'done', exitCodes });
    await start(h);
    exitCodes['live-1'] = 1;
    expect(await statusOf(h)).toBe('ended');
  });

  it('a crash keeps its own word', async () => {
    const exitCodes: Record<string, number> = {};
    const h = harness(undefined, dir, { prior: card(), liveIds: ['live-1'], status: 'crashed', exitCodes });
    await start(h);
    exitCodes['live-1'] = 3;
    expect(await statusOf(h)).toBe('crashed');
  });

  it('a card restored from the workspace with no live process is `suspended` — never "waiting"', async () => {
    const h = harness(undefined, dir, { prior: card(), liveIds: ['live-1'], status: 'done' });
    expect(await statusOf(h)).toBe('suspended');
  });
});

// A card's project key is the folder's git common dir (#1637). A FOUND key is
// kept; "no key" must be asked again, or one failed git spawn (or a `git init`
// after the card started) keeps the session out of its project until restart.
describe('a card’s project key is not stuck on a failed lookup (#1637 review)', () => {
  const CARD = 'card-1';
  let dir: string;
  tempDirEach('sb-repokey-', (d) => (dir = d));
  const { card } = cardHelpers(() => dir, CARD);

  it('retries a miss after the miss window, and keeps a hit without asking again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      let answer: string | null = null;
      let asked = 0;
      const h = harness(undefined, dir, {
        prior: card(),
        repoCommonDir: async () => {
          asked++;
          return answer;
        },
      });
      const keyOf = async (): Promise<string | undefined> => {
        const cards = (await h.call('sessions:cards')) as Array<{ cardId: string; repoKey?: string }>;
        return cards.find((c) => c.cardId === CARD)!.repoKey;
      };

      expect(await keyOf()).toBeUndefined();
      expect(await keyOf()).toBeUndefined();
      expect(asked).toBe(1); // a miss is remembered for a while, not re-spawned per read

      answer = path.join(dir, '.git');
      vi.setSystemTime(Date.now() + 31_000);
      expect(await keyOf()).toBe(pathKey(answer));
      const after = asked;
      expect(await keyOf()).toBe(pathKey(answer));
      expect(asked).toBe(after); // a hit is kept
    } finally {
      vi.useRealTimers();
    }
  });
});

// #1616: the agent's own `EnterWorktree` / `ExitWorktree` moves the card.
describe('the session follows its agent into a worktree (#1616)', () => {
  let folder: string;
  let wt: string;
  tempDirEach('sb-1616-ipc-', (d) => (folder = d));
  beforeEach(() => {
    wt = path.join(folder, '.claude', 'worktrees', 'probe');
    fs.mkdirSync(wt, { recursive: true });
  });

  const resumes = { resume: { canResume: () => true } };
  const moved = (h: ReturnType<typeof harness>, move: 'entered' | 'left' | 'reported', cwd: string) =>
    h.fireEngineEvent('live-1', { type: 'workdir', move, cwd });

  it('stores where it went, follows the transcript there, draws one line, and tells the rail', async () => {
    const feed = new ClaudeFedFeed();
    const h = harness(resumes, folder, { prior: priorCard({ folder, nativeSessionId: 'n-1' }), streamFeed: feed });
    h.call('sessions:create', { cardId: 'card-1', folder, title: 'x' });
    const pushes = () => h.pushed.filter((p) => p.channel === 'sessions:cardsChanged').length;
    const before = pushes();
    moved(h, 'entered', wt);
    expect(h.upserted.at(-1)?.workFolder).toBe(wt);
    expect(h.followed).toEqual([{ id: 'live-1', folder: wt }]);
    expect(feed.blocks('live-1').filter((b) => b.kind === 'moved').map((b) => b.moved)).toEqual([
      { to: 'worktree', folder: wt },
    ]);
    expect(pushes()).toBe(before + 1);
    const cards = (await h.call('sessions:cards')) as Array<{ folder: string; workFolder?: string }>;
    expect(cards[0]).toMatchObject({ folder, workFolder: wt });
  });

  it('coming back home clears it, and draws the way back', () => {
    const feed = new ClaudeFedFeed();
    const h = harness(resumes, folder, {
      prior: priorCard({ folder, nativeSessionId: 'n-1', workFolder: wt }),
      streamFeed: feed,
    });
    h.call('sessions:create', { cardId: 'card-1', folder, title: 'x' });
    moved(h, 'left', folder);
    expect(h.upserted.at(-1)).not.toHaveProperty('workFolder');
    expect(feed.blocks('live-1').find((b) => b.kind === 'moved')?.moved).toEqual({ to: 'folder', folder });
  });

  it('a folder that is not there changes nothing (P6)', () => {
    const h = harness(resumes, folder, { prior: priorCard({ folder, nativeSessionId: 'n-1' }) });
    h.call('sessions:create', { cardId: 'card-1', folder, title: 'x' });
    const n = h.upserted.length;
    moved(h, 'entered', path.join(folder, 'no-such-worktree'));
    expect(h.upserted).toHaveLength(n);
    expect(h.followed).toEqual([]);
  });

  it('a turn restating the start folder of a card that never moved is not a move', () => {
    const h = harness(resumes, folder, { prior: priorCard({ folder, nativeSessionId: 'n-1' }) });
    h.call('sessions:create', { cardId: 'card-1', folder, title: 'x' });
    const n = h.upserted.length;
    moved(h, 'reported', folder);
    moved(h, 'reported', wt);
    expect(h.upserted).toHaveLength(n);
  });

  it('a resume looks for the conversation in the worktree too, and keeps the card there', () => {
    const h = harness({ ...resumes, transcripts: { projectsRoot: () => folder } }, folder, {
      prior: priorCard({ folder, nativeSessionId: 'n-1', workFolder: wt }),
    });
    h.call('sessions:create', { cardId: 'card-1', folder, title: 'x' });
    expect(h.created[0].resumeSessionId).toBe('n-1');
    expect(h.watched[0].alsoFolders).toEqual([wt]);
    expect(h.upserted.at(-1)?.workFolder).toBe(wt);
  });

  it('a FRESH start runs where it starts: the old work folder goes', () => {
    const h = harness({ resume: { canResume: () => false } }, folder, {
      prior: priorCard({ folder, nativeSessionId: 'n-1', workFolder: wt }),
    });
    h.call('sessions:create', { cardId: 'card-1', folder, title: 'x' });
    expect(h.created[0].resumeSessionId).toBeUndefined();
    expect(h.upserted.at(-1)?.workFolder).toBeUndefined();
    // ...but where its conversation was filed is kept, for the next start (#484)
    expect(h.upserted.at(-1)?.filedUnder).toBe(wt);
  });

  it('...and does not watch the old worktree, where it could bind the transcript of another session', () => {
    const h = harness({ resume: { canResume: () => false }, transcripts: { projectsRoot: () => folder } }, folder, {
      prior: priorCard({ folder, nativeSessionId: 'n-1', workFolder: wt }),
    });
    h.call('sessions:create', { cardId: 'card-1', folder, title: 'x' });
    expect(h.watched[0].alsoFolders).toBeUndefined();
  });

  it('a resume whose worktree was removed since comes back home', () => {
    const gone = path.join(folder, 'removed-worktree');
    const h = harness(resumes, folder, { prior: priorCard({ folder, nativeSessionId: 'n-1', workFolder: gone }) });
    h.call('sessions:create', { cardId: 'card-1', folder, title: 'x' });
    expect(h.created[0].resumeSessionId).toBe('n-1');
    expect(h.upserted.at(-1)?.workFolder).toBeUndefined();
  });
});

// #1643: a conversation whose folder is gone, reopened from History elsewhere.
describe('reopening a conversation whose folder is gone (#1643)', () => {
  let main: string;
  let projects: string;
  let gone: string;
  tempDirEach('sb-1643-ipc-', (d) => (main = d));
  beforeEach(() => {
    projects = tempDir('sb-1643-root-');
    gone = path.join(main, 'removed-worktree');
  });

  /** a transcript filed under `cwd`'s directory, whose lines say it ran there */
  function seed(nativeId: string, cwd: string): void {
    const dir = path.join(projects, slugForCwd(cwd).toLowerCase());
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, `${nativeId}.jsonl`),
      [
        JSON.stringify({ type: 'user', isSidechain: false, cwd, message: { role: 'user', content: 'the opening ask' }, uuid: 'u1' }),
        JSON.stringify({ type: 'ai-title', aiTitle: 'Work done in the worktree', sessionId: nativeId }),
      ].join('\n') + '\n'
    );
  }
  const caps = (): ProviderCapabilities => ({
    transcripts: { projectsRoot: () => projects },
    titles: { titleFrom: readAiTitle },
    resume: {
      canResume: ({ projectsRoot, folder: f, nativeSessionId }) => conversationExists(projectsRoot, f, nativeSessionId),
    },
  });
  const ID = '0b1c2d3e-4f50-4617-8a9b-0c1d2e3f4a5b';

  it('History marks the row, and says where to reopen it', async () => {
    seed(ID, gone);
    const h = harness(caps(), main, { reopenFolderFor: (f) => (f === gone ? main : undefined) });
    const a = (await h.call('transcripts:history', { scope: 'all' })) as {
      rows: Array<{ nativeId: string; folderGone?: boolean; reopenIn?: string }>;
    };
    expect(a.rows.find((r) => r.nativeId === ID)).toMatchObject({ folderGone: true, reopenIn: main });
  });

  it('a row whose folder is there is not marked', async () => {
    seed(ID, main);
    const h = harness(caps(), main, { reopenFolderFor: () => main });
    const a = (await h.call('transcripts:history', { scope: 'all' })) as {
      rows: Array<{ nativeId: string; folderGone?: boolean }>;
    };
    expect(a.rows.find((r) => r.nativeId === ID)?.folderGone).toBeUndefined();
  });

  it('the card resumes it in the main folder, and records where it is filed', () => {
    seed(ID, gone);
    const h = harness(caps(), main);
    h.call('sessions:create', { cardId: 'card-1', folder: main, title: 't', resumeConversationId: ID, filedUnder: gone });
    expect(h.created[0].resumeSessionId).toBe(ID);
    expect(h.upserted.at(-1)).toMatchObject({ nativeSessionId: ID, filedUnder: gone });
    expect(h.watched[0].alsoFolders).toEqual([gone]);
  });

  it('...and keeps resuming it after a restart, from the card alone', () => {
    seed(ID, gone);
    const h = harness(caps(), main, { prior: priorCard({ folder: main, nativeSessionId: ID, filedUnder: gone }) });
    h.call('sessions:create', { cardId: 'card-1', folder: main, title: 't' });
    expect(h.created[0].resumeSessionId).toBe(ID);
    expect(h.upserted.at(-1)?.filedUnder).toBe(gone);
  });

  it('without where it is filed, the pick is refused rather than started fresh', () => {
    seed(ID, gone);
    const h = harness(caps(), main);
    expect(h.call('sessions:create', { cardId: 'card-1', folder: main, title: 't', resumeConversationId: ID })).toBeNull();
    expect(h.created).toHaveLength(0);
  });

  it('a filedUnder that is not a folder path is ignored, not trusted', () => {
    seed(ID, gone);
    const h = harness(caps(), main);
    expect(
      h.call('sessions:create', { cardId: 'card-1', folder: main, title: 't', resumeConversationId: ID, filedUnder: 'relative/x' })
    ).toBeNull();
  });

  it('a filedUnder that still exists is not a gone folder, and is ignored', () => {
    const living = path.join(main, 'living');
    fs.mkdirSync(living);
    seed(ID, living);
    const h = harness(caps(), main);
    expect(
      h.call('sessions:create', { cardId: 'card-1', folder: main, title: 't', resumeConversationId: ID, filedUnder: living })
    ).toBeNull();
  });

  it('where the row said it is filed wins over a same-id file in the card folder', () => {
    seed(ID, gone);
    seed(ID, main);
    const h = harness(caps(), main);
    h.call('sessions:create', { cardId: 'card-1', folder: main, title: 't', resumeConversationId: ID, filedUnder: gone });
    expect(h.upserted.at(-1)?.filedUnder).toBe(gone);
  });

  it('no second card can be opened into the same conversation', () => {
    seed(ID, gone);
    const h = harness(caps(), main, {
      otherCards: [priorCard({ folder: main, id: 'card-2', nativeSessionId: ID, filedUnder: gone })],
    });
    expect(
      h.call('sessions:create', { cardId: 'card-1', folder: main, title: 't', resumeConversationId: ID, filedUnder: gone })
    ).toBeNull();
    expect(h.created).toHaveLength(0);
  });

  // Issue 1748: a pinned row's folder is checked however many folders the
  // list spans. A pin found past the row cap is listed LAST, and the check used
  // to take the first `MAX_GONE_CHECKS` folders in row order.
  it('a pinned row past the cap is checked for a removed folder, past MAX_GONE_CHECKS folders (issue 1748)', async () => {
    for (let i = 0; i < MAX_GONE_CHECKS + 5; i += 1) {
      const id = `recent-${i}`;
      const cwd = path.join(main, `f${i}`);
      seed(id, cwd);
      const file = path.join(projects, slugForCwd(cwd).toLowerCase(), `${id}.jsonl`);
      const at = new Date(2_000_000_000_000 - i * 1_000);
      fs.utimesSync(file, at, at);
    }
    seed(ID, gone);
    const old = new Date(1_000_000_000_000);
    fs.utimesSync(path.join(projects, slugForCwd(gone).toLowerCase(), `${ID}.jsonl`), old, old);
    const h = harness(caps(), main, {
      reopenFolderFor: (f) => (f === gone ? main : undefined),
      conversationPins: { list: () => [{ nativeId: ID, pinnedAt: 1 }], set: () => true, drop: () => 0 },
    });
    const a = (await h.call('transcripts:history', { scope: 'all' })) as {
      rows: Array<{ nativeId: string; pinnedExtra?: true; folderGone?: boolean; reopenIn?: string }>;
    };
    expect(new Set(a.rows.filter((r) => !r.pinnedExtra).map((r) => r.nativeId)).size).toBe(MAX_HISTORY_ROWS);
    expect(a.rows.at(-1)).toMatchObject({ nativeId: ID, pinnedExtra: true, folderGone: true, reopenIn: main });
  }, 20_000); // 305 transcripts in 306 folders: heavier than most

  // Issue 1748: pinned in the main folder, then the agent moved into a worktree
  // that was later removed. The main folder's list still shows it, says where
  // it lives, and marks that folder gone.
  it('a pin moved into a removed worktree shows in the folder it was pinned in, marked gone (issue 1748)', async () => {
    const dir = path.join(projects, slugForCwd(gone).toLowerCase());
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, `${ID}.jsonl`),
      [
        { type: 'user', isSidechain: false, cwd: main, message: { role: 'user', content: 'start in main' }, uuid: 'u1' },
        { type: 'ai-title', aiTitle: 'Moved into the worktree', sessionId: ID },
        { type: 'relocated', relocatedCwd: gone },
        { type: 'user', isSidechain: false, cwd: gone, message: { role: 'user', content: 'in the worktree' }, uuid: 'u2' },
      ]
        .map((l) => JSON.stringify(l))
        .join('\n') + '\n'
    );
    const h = harness(caps(), main, {
      reopenFolderFor: (f) => (f === gone ? main : undefined),
      conversationPins: {
        list: (f?: string) => (f === undefined || f === main ? [{ nativeId: ID, pinnedAt: 1 }] : []),
        set: () => true,
        drop: () => 0,
      },
    });
    const a = (await h.call('transcripts:history', { scope: 'folder', folder: main })) as {
      rows: Array<{ nativeId: string; folder: string; filedElsewhere?: true; folderGone?: boolean; reopenIn?: string }>;
    };
    expect(a.rows).toEqual([
      expect.objectContaining({ nativeId: ID, folder: gone, filedElsewhere: true, folderGone: true, reopenIn: main }),
    ]);
  });

  // #1647: the conversation STARTED in the main folder, the agent moved into
  // the worktree (the CLI moved the file under the worktree's slug), and the
  // worktree was removed with the session still in it.
  it('a conversation the CLI moved into the removed worktree: listed there, marked, and reopened (#1647)', async () => {
    const dir = path.join(projects, slugForCwd(gone).toLowerCase());
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, `${ID}.jsonl`),
      [
        { type: 'user', isSidechain: false, cwd: main, message: { role: 'user', content: 'start in main' }, uuid: 'u1' },
        { type: 'ai-title', aiTitle: 'Moved into the worktree', sessionId: ID },
        { type: 'relocated', relocatedCwd: gone },
        { type: 'user', isSidechain: false, cwd: gone, message: { role: 'user', content: 'in the worktree' }, uuid: 'u2' },
      ]
        .map((l) => JSON.stringify(l))
        .join('\n') + '\n'
    );
    const h = harness(caps(), main, { reopenFolderFor: (f) => (f === gone ? main : undefined) });
    const a = (await h.call('transcripts:history', { scope: 'all' })) as {
      rows: Array<{ nativeId: string; folder: string; folderGone?: boolean; reopenIn?: string }>;
    };
    const row = a.rows.find((r) => r.nativeId === ID);
    expect(row).toMatchObject({ folder: gone, folderGone: true, reopenIn: main });
    // Reopen in the main folder, carrying the row's folder as where it is filed
    h.call('sessions:create', { cardId: 'card-1', folder: main, title: 't', resumeConversationId: ID, filedUnder: row!.folder });
    expect(h.created[0].resumeSessionId).toBe(ID);
    expect(h.upserted.at(-1)).toMatchObject({ nativeSessionId: ID, filedUnder: gone });
    // ...and after a restart, from the card alone
    const again = harness(caps(), main, { prior: priorCard({ folder: main, nativeSessionId: ID, filedUnder: gone }) });
    again.call('sessions:create', { cardId: 'card-1', folder: main, title: 't' });
    expect(again.created[0].resumeSessionId).toBe(ID);
  });
});

// #1507: two live sessions in two folders with one copied `.env`.
describe('port and database clashes reach the Feed (#1507)', () => {
  let dir: string;
  tempDirEach('sb-1507-ipc-', (d) => (dir = d));

  it('one clash line, on the session whose settings were read second, naming the other', async () => {
    const a = path.join(dir, 'repo');
    const b = path.join(dir, 'wt');
    for (const f of [a, b]) {
      fs.mkdirSync(f, { recursive: true });
      fs.writeFileSync(path.join(f, '.env'), 'PORT=3000\n');
    }
    const feed = new ClaudeFedFeed();
    const h = harness(undefined, a, { streamFeed: feed, spawnIds: ['live-1', 'live-2'] });
    h.call('sessions:create', { cardId: 'card-1', folder: a, title: 'first' });
    h.call('sessions:create', { cardId: 'card-2', folder: b, title: 'second' });
    // the dotenv reads are real disk reads, off the create path, in either order
    const lines = (id: string) => feed.blocks(id).filter((x) => x.kind === 'clash');
    await vi.waitFor(() => expect([...lines('live-1'), ...lines('live-2')]).toHaveLength(1), { timeout: 5000 });
    const onSecond = lines('live-2').length === 1;
    const [line] = onSecond ? lines('live-2') : lines('live-1');
    expect(line.clash).toEqual({
      resource: 'port',
      cause: 'config',
      value: '3000',
      setting: 'PORT',
      file: '.env',
      other: onSecond ? 'first' : 'second',
      otherFolder: onSecond ? a : b,
    });
  });
});

// "Copy conversation ID" / "Copy resume command" (#1694): `sessions:cards`
// publishes the conversation a start would resume — asked of the provider's
// own check, like a start — and the catalog's line for reopening it.
describe('sessions:cards carries the conversation the session menu copies (#1694)', () => {
  let folder: string;
  tempDirEach('sb-1694-ipc-', (d) => (folder = d));
  const claudeCard = (over: Partial<PersistedSession> = {}): PersistedSession =>
    priorCard({ folder, identity: { title: 't', folder, providerId: 'claude-code' }, ...over });
  const onDisk = (...ids: string[]): ProviderCapabilities => ({
    resume: { canResume: ({ nativeSessionId }) => ids.includes(nativeSessionId) },
  });
  const conversationOf = async (h: { call: (c: string, ...a: unknown[]) => unknown }): Promise<unknown> =>
    ((await h.call('sessions:cards')) as Array<{ conversation?: unknown }>)[0].conversation;

  it('the conversation on disk, and Claude Code\'s line for it in the card\'s folder', async () => {
    const h = harness(onDisk('conv-1'), folder, { prior: claudeCard({ nativeSessionId: 'conv-1' }) });
    const c = (await conversationOf(h)) as { id: string; resumeCommand?: string; shell?: string };
    expect(c.id).toBe('conv-1');
    expect(c.shell).toBe(process.platform === 'win32' ? 'powershell' : 'posix');
    expect(c.resumeCommand).toContain(folder);
    expect(c.resumeCommand).toContain(' claude --resume conv-1');
  });

  it('none for a card whose id has no transcript yet (no turn happened)', async () => {
    const h = harness(onDisk(), folder, { prior: claudeCard({ nativeSessionId: 'conv-1' }) });
    expect(await conversationOf(h)).toBeUndefined();
  });

  it('an AI the catalog has no resume form for: the id, and no command', async () => {
    const h = harness(onDisk('conv-1'), folder, { prior: priorCard({ folder, nativeSessionId: 'conv-1' }) });
    expect(await conversationOf(h)).toEqual({ id: 'conv-1', noCommand: 'ai' });
  });

  it('a resume check that throws leaves the card without one, and the list still answers', async () => {
    const caps: ProviderCapabilities = {
      resume: {
        canResume: () => {
          throw new Error('locked');
        },
      },
    };
    const h = harness(caps, folder, { prior: claudeCard({ nativeSessionId: 'conv-1' }) });
    const cards = (await h.call('sessions:cards')) as Array<{ cardId: string; conversation?: unknown }>;
    expect(cards.map((c) => c.cardId)).toEqual(['card-1']);
    expect(cards[0].conversation).toBeUndefined();
  });
});

// Issue 2254: every project has one PM, which costs nothing until it is written to.
describe("a project's PM (issue 2254)", () => {
  let folder: string;
  tempDirEach('sb-2254-ipc-', (d) => (folder = d));
  const world = (over: Partial<PersistedSession> = {}) => {
    const w = {
      idle: true,
      owed: 0,
      held: undefined as { standing?: string; prompt?: string } | undefined,
      told: undefined as string | undefined,
    };
    const h = harness({ resume: { canResume: () => false } }, folder, {
      prior: priorCard({ folder, pm: true, ...over }),
      isProjectPm: (cardId) => cardId === 'card-1',
      startedSessions: {
        peek: (startId?: string) => (startId ? w.held : undefined),
        claim: (startId?: string) => (startId ? w.held : undefined),
        began: () => undefined,
        statusChanged: () => undefined,
        ended: () => undefined,
        isIdlePm: () => w.idle,
        waitsFor: () => w.owed,
        pmStanding: () => w.told,
      },
    });
    return Object.assign(w, { h, start: (startId?: string) => h.call('sessions:create', { cardId: 'card-1', folder, title: 't', ...(startId ? { startId } : {}) }) });
  };
  const listed = async (h: { call: (c: string) => unknown }) => (await h.call('sessions:cards')) as { cardId: string; notStarted?: true; status: string }[];

  it('showing the card of one nobody wrote to starts nothing, and the list says it has not started', async () => {
    const w = world();
    expect(w.start()).toEqual({ notStarted: { reason: 'pm-idle' } });
    expect(w.h.created).toHaveLength(0);
    expect(w.h.upserted).toEqual([]);
    expect((await listed(w.h))[0]).toMatchObject({ cardId: 'card-1', notStarted: true });
  });

  it('the list says how much waits for one the user closed (issue 2432)', async () => {
    const w = world();
    expect((await listed(w.h))[0]).not.toHaveProperty('owed');
    w.owed = 2;
    expect((await listed(w.h))[0]).toMatchObject({ cardId: 'card-1', owed: 2 });
  });

  it('its first message starts it, and from then on it is a session like any other', async () => {
    const w = world();
    w.held = {};
    expect(w.start('st-1')).toMatchObject({ id: expect.any(String) as string });
    expect(w.h.created).toHaveLength(1);
    w.idle = false;
    expect((await listed(w.h))[0]).not.toHaveProperty('notStarted');
  });

  it('its playbook goes in at every start, and is not written to the card: a later version has a newer one', () => {
    const w = world();
    w.held = {};
    w.told = 'THE PLAYBOOK';
    w.start('st-1');
    expect(w.h.created[0]).toMatchObject({ appendSystemPrompt: 'THE PLAYBOOK' });
    expect(w.h.upserted.length).toBeGreaterThan(0);
    expect(JSON.stringify(w.h.upserted)).not.toContain('PLAYBOOK');
  });

  it('closing it ends its process and leaves the card and all it holds', async () => {
    const w = world();
    w.held = {};
    const rec = w.start('st-1') as { id: string };
    w.idle = false;
    w.h.call('sessions:closeCard', 'card-1');
    expect(w.h.removed).toContain(rec.id);
    expect(w.h.removedCards).toEqual([]);
    expect((await listed(w.h)).map((c) => c.cardId)).toEqual(['card-1']);
  });

  it('one that is removed ends, and nothing of it stays', () => {
    const w = world();
    w.held = {};
    const rec = w.start('st-1') as { id: string };
    w.h.closeForGood('card-1');
    expect(w.h.removed).toContain(rec.id);
    expect(w.h.removedCards).toEqual(['card-1']);
  });

  it('any other session with the role is closed as every session is', () => {
    const w = world({ id: 'card-2' });
    w.h.call('sessions:closeCard', 'card-2');
    expect(w.h.removedCards).toEqual(['card-2']);
  });
});

// Issue 2377: a finished worker session sleeps, and only what wakes it starts it.
describe('a worker session that sleeps (issue 2377)', () => {
  let folder: string;
  tempDirEach('sb-2377-ipc-', (d) => (folder = d));
  const world = (over: Partial<PersistedSession> = {}) => {
    const w = { stays: false, scheduled: false, let: [] as string[], ended: [] as unknown[], answered: [] as string[], hold: undefined as SleepHold | undefined };
    const h = harness({ resume: { canResume: () => true } }, folder, {
      prior: priorCard({ folder, nativeSessionId: 'conv-1', ...over }),
      startedSessions: {
        peek: () => undefined,
        claim: () => undefined,
        began: () => undefined,
        statusChanged: () => undefined,
        ended: (_id: string, why?: unknown) => void w.ended.push(why),
        staysAsleep: () => w.stays,
        letStart: (cardId: string) => void w.let.push(cardId),
        cardAnswered: (cardId: string) => void w.answered.push(cardId),
        sleepHold: () => w.hold,
        awakeForSchedule: () => w.scheduled,
      },
    });
    return Object.assign(w, { h, start: () => h.call('sessions:create', { cardId: 'card-1', folder, title: 't' }) });
  };
  const row = async (h: { call: (c: string) => unknown }) => ((await h.call('sessions:cards')) as Record<string, unknown>[])[0];

  it('showing its card starts nothing, and the list says that it sleeps and has no session', async () => {
    const w = world({ sleep: { at: 'T', mail: [{ id: 'm', text: 'x' }], failed: { why: 'folder' } } });
    w.stays = true;
    expect(w.start()).toEqual({ notStarted: { reason: 'asleep' } });
    expect(w.h.created).toHaveLength(0);
    // nor is it its folder that the card talks about, when that is gone too
    expect(w.h.call('sessions:create', { cardId: 'card-1', folder: path.join(folder, 'gone'), title: 't' })).toEqual({ notStarted: { reason: 'asleep' } });
    const r = await row(w.h);
    expect(r).toMatchObject({ status: 'suspended', asleep: { waiting: 1, failed: { why: 'folder' } } });
    expect(r).not.toHaveProperty('liveId');
    w.stays = false;
    expect(w.start()).toMatchObject({ id: expect.any(String) as string });
  });

  it('every start of a card is answered to its sleep, the one that failed too: only the next Restart may try again', () => {
    const w = world();
    // it may only resume, and has nothing to resume
    w.h.call('sessions:create', { cardId: 'card-2', folder, title: 't', onlyResume: true });
    expect(w.h.created).toHaveLength(0);
    expect(w.answered).toEqual(['card-2']);
    w.start();
    expect(w.answered).toEqual(['card-2', 'card-1']);
  });

  it('lists what is in the way of waking it, and what its session has not read, asleep or awake', async () => {
    const mail = [{ id: 'm', text: 'x', from: { id: 'l', name: 'PM' } }, { id: 'n', text: 'y' }];
    const w = world({ sleep: { at: 'T', mail } });
    w.hold = 'gone';
    expect(await row(w.h)).toMatchObject({ asleep: { waiting: 2, hold: 'gone' }, unread: { count: 2, yours: true } });
    const awake = world({ sleep: { mail: [mail[0]] } });
    awake.start();
    const r = await row(awake.h);
    expect(r).toMatchObject({ unread: { count: 1 } });
    expect(r).not.toHaveProperty('asleep');
    expect(await row(world().h)).not.toHaveProperty('unread');
  });

  it('says of one that a schedule keeps awake that it does (issue 2432)', async () => {
    const w = world();
    expect(await row(w.h)).not.toHaveProperty('scheduled');
    w.scheduled = true;
    expect(await row(w.h)).toMatchObject({ scheduled: true });
  });

  it('`@` offers it with the running ones', async () => {
    const list = [{ id: 'card-1', name: 'W', asleep: true }] as never;
    const h = harness(undefined, folder, { prior: priorCard({ folder }), summaries: () => list });
    expect(await h.call('sessions:summaries')).toBe(list);
  });

  it('an awake one with a message still to go in is not listed as asleep', async () => {
    expect(await row(world({ sleep: { mail: [{ id: 'm', text: 'x' }] } }).h)).not.toHaveProperty('asleep');
  });

  it('putting it to sleep ends its process the way a card let go does, keeps the card, and is no news of an end', () => {
    const w = world();
    const rec = w.start() as { id: string };
    expect(w.h.canResume('card-1')).toBe(true);
    w.h.putToSleep('card-1');
    expect(w.h.removed).toEqual([rec.id]);
    expect(w.h.removedCards).toEqual([]);
    // said first, with the reason; the exit that follows has none
    expect(w.ended[0]).toBe('asleep');
    expect(world({ nativeSessionId: undefined }).h.canResume('card-1')).toBe(false);
  });

  it('a Restart by the user may start it; letting the session go for another reason may not', () => {
    const w = world();
    w.h.call('sessions:dropLive', 'card-1');
    expect(w.let).toEqual([]);
    w.h.call('sessions:dropLive', 'card-1', true);
    expect(w.let).toEqual(['card-1']);
  });
});

// Issue 1706: a stopped turn draws one quiet line, and the card hears who.
describe('a stopped turn reaches the Feed and the card (issue 1706)', () => {
  let dir: string;
  tempDirEach('sb-1706-ipc-', (d) => (dir = d));

  it('places one stopped line on that session and pushes sessions:stopped', () => {
    const feed = new ClaudeFedFeed();
    const h = harness(undefined, dir, { streamFeed: feed, spawnIds: ['live-1'] });
    h.call('sessions:create', { cardId: 'card-1', folder: dir, title: 't' });
    const told: TurnStopped = { sessionId: 'live-1', by: 'session', at: '2026-12-14T10:00:00.000Z' };
    h.fireStopped(told);
    const lines = feed.blocks('live-1').filter((b) => b.kind === 'stopped');
    expect(lines).toHaveLength(1);
    expect(lines[0].stopped).toEqual({ by: 'session' });
    expect(lines[0].ts).toBe(told.at);
    expect(h.pushed.filter((p) => p.channel === 'sessions:stopped').map((p) => p.payload)).toEqual([told]);
  });
});
