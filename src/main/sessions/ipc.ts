// Session/PTY IPC surface (P1-E3-02): the renderer's only door into the
// session core. Hidden panes are ingest-only (S-07): PTY bytes always land in
// the main-process ring buffer; the renderer gets a live feed ONLY while a
// pane is attached, and a scrollback snapshot replay on attach.
//
// HOW THIS SEAM SAYS NO (#347, following #326's argument for `groups:*` —
// `main/workspace/group-ipc.ts` holds the full version and is worth reading
// once). It refuses by RESOLVING a value the caller can read, never by
// throwing. Most of this file was already there — `submitPrompt` / `interrupt` /
// `decidePermission` answer `false`, the `setAutonomy` family returns quietly,
// and `sessions:create` / `sessions:rename` answer `{ ok, reason }`. (The two
// canonical examples in this sentence used to be `sessions:setTransport`, which
// answered `{ ok, reason }`, and `pty:attach`, which answered `null`. #952 deleted
// both with the PTY transport — the shape outlived its illustrations.) `sessions:create` and `sessions:rename` were the two
// outliers, and the short version of why they changed:
//
//   * Every bridge call in the renderer is a bare `void x().then(...)`. A
//     `.catch()` policy makes today's callers safe and tomorrow's (a palette
//     command that starts a session, a §5.23 contribution, the context-menu
//     rename that `sessions:rename` is waiting for and has no caller for yet)
//     safe only if whoever writes them remembers. A result shape has nothing
//     to remember, because there is nothing to reject.
//   * A refusal is now IN THE APP LOG. It was not before: the broker does not
//     catch handler throws, so Electron printed `Error occurred in handler for
//     'sessions:create'` to the main process's stderr and the reason never
//     reached the log sink at all. A card that will not start because its
//     folder is gone was therefore unexplainable from the logs.
//   * `null` is data, so the caller can react. `SessionGrid`'s spawn effect
//     paints the "Session ended" overlay for a start that did not happen —
//     which is what it already did from its `.catch`, so the screen is
//     unchanged and only the plumbing is honest.
//   * A renderer-wide `unhandledrejection` handler would also have stopped the
//     crash, and would have made the `pageerror` assertions in
//     `e2e/groups.spec.ts` and `e2e/session.spec.ts` vacuous by swallowing
//     exactly what they watch for. Rejected for that reason (#326).
//
// What did NOT change: every validation still refuses, and the reasons are
// unchanged. `SessionManager.create` still THROWS for a provider adapter it
// does not have or a transport it cannot resolve — that is a main-process API
// with main-process callers (`hook-check`), and this handler is the place where
// a throw becomes a renderer's problem, so this is where it is turned into an
// answer. The steps AFTER a successful spawn are left as they are: by then the
// session is live, and answering `null` would strand it.
import { errorText } from '../../shared/error-text';
import { clipCodeUnits } from '../../shared/clip-text';
import { BrowserWindow, dialog } from 'electron';
import fs from 'fs';
import { SessionManager, SessionRecord } from './session-manager';
import type { ControlVerdict } from '../../shared/control';
import type { InstructionFile } from '../../shared/context-usage';
import { StreamPermissions } from './stream-permissions';
import { StreamCommands } from './stream-commands';
import { StreamModel } from './stream-model';
import type { StreamMode } from './stream-mode';
import type { StreamApiKey } from './stream-api-key';
import type { StreamFastMode } from './stream-fast-mode';
import type { StreamPlanLimit } from './stream-plan-limit';
import type { ContinueAtReset } from './continue-at-reset';
import type { PendingContinue, PlanLimitReport } from '../../shared/plan-limit';
import type { StreamBackground } from './stream-background';
import type { StreamWorkers } from './stream-workers';
import {
  SETTINGS_ROUND_TRIP_MS,
  applyStartSettings,
  settingsHoldMs,
  OTHER_AI_OPENS_MS,
  type StartedSessions,
  type StartSettingsControls,
} from './started-sessions';
import { siblingSenderId } from '../../shared/sibling-message';
import type { StartedByChange, TearDownWhy } from '../../shared/started-sessions';
import { asleepOf, unreadOf } from '../../shared/worker-sleep';
import type { StartedCards } from '../pm/card-starts';
import { hasCommand } from '../pm/start-command';
import type { StreamSuggestions } from './stream-suggestions';
import type { StreamRemoteControl } from './stream-remote-control';
import { RemoteControlAuto } from './remote-control-auto';
import { remoteControlName, type RemoteControlChange, type RemoteControlView } from '../../shared/remote-control';
import type { BackgroundTask, BackgroundTasksChange } from '../../shared/background-tasks';
import type { SessionWorker, SessionWorkersChange } from '../../shared/session-workers';
import { StreamFeed } from '../feed/stream-feed';
import { replayResumedHistory } from '../feed/history';
import { lastPromptOf } from '../feed/last-prompt';
import { HookListener } from '../hooks/hook-listener';
import type { BusHost } from '../bus/host-channel';
import { IpcBroker } from '../ipc/broker';
import { Channel } from '../../shared/ipc/capabilities';
import type { PermissionRequest } from '../../shared/ipc/permissions';
import {
  cardStatusOf,
  isAutonomyMode,
  type AutonomyMode,
  type SessionCardWire,
  type SwitchConversationRefusal,
  type SwitchConversationResult,
} from '../../shared/sessions';
import type { ProviderCapabilities } from '../extensibility/contributions';
import type { SessionControlsWire } from '../../shared/engine-controls';
import { TranscriptWatcher } from '../transcripts/watcher';
import { searchTranscripts } from '../transcripts/search';
import { listHistory, pinnedRowsElsewhere, type HistoryDeps } from '../transcripts/history';
import { isConversationId } from '../transcripts/paths';
import { findConversations } from '../transcripts/locate';
import type { CliCost, TranscriptQuery, TranscriptSearchRequest } from '../../shared/transcripts';
import type { PromptCacheFact } from '../../shared/prompt-cache';
import {
  MAX_GONE_CHECKS,
  MAX_PIN_FOLDER_CHARS,
  MAX_PINS_PER_FOLDER,
  type ConversationRow,
  type ConversationHistoryRequest,
  type ConversationPinRequest,
  type PinnedConversation,
} from '../../shared/session-history';
import { isAbsoluteLocal } from '../git/worktree-git';
import { LogFields, Logger } from '../log/logger';
import { assignAccent } from './identity';
import { ACCENTS, RETIRED_ACCENTS } from '../../shared/accents';
import { outOfReserved } from '../../shared/reserved-hue';
import { assistantLabelFor, summariesFrom } from './queries';
import type { ContextOffer } from '../../shared/context-drop';
import type { MentionPrompt } from '../../shared/mention-prompt';
import { EventFeed } from '../events/feed';
import { HistoryRepair } from './history-repair-log';
import type { FolderSettingsAsk } from '../../shared/folder-ai-settings';
import { planSessionStart } from './start-plan';
import { ResourceClashes } from './resource-clash';
import { MAX_SESSION_TITLE, uniqueSessionTitle } from './session-title';
import type { SessionExitWire, SessionNotStarted, SuggestedTitle } from '../../shared/sessions';
import { dispatchFactsOf, isMidTurn } from '../../shared/sessions';
import { pathKey } from '../../shared/projects';
import { heldNativeIds, recordNativeId, resumeCandidates } from './lineage';
import { arrivalMark, markArrived, patchMark, pendingArrival, switchCardAi } from './ai-switch';
import type { FeedRead } from '../feed/blocks';
import {
  isProviderIdShape,
  type AiSwitchMark,
  type BriefingTextResult,
  type SwitchAiRefusal,
  type SwitchAiResult,
} from '../../shared/ai-switch';
import { labelSourceOf, nextAutoLabel, typedLabel, visibleTaskLabel } from './auto-label';
// AI-written task labels (#758). The DECISIONS are pure and live next door; the
// contained CLI run is a provider concern. This file owns only the joining-up:
// which card, which transcript, and when.
import {
  acceptAiLabel,
  buildExcerpt,
  buildLabelPrompt,
  provisionalLabel,
  shouldRelabel,
  type AiLabelState,
} from './ai-label';
// TYPE-ONLY, and deliberately so: the contained run is INJECTED (`labelerFor`
// below) rather than imported and called. This file's tests drive every other
// collaborator through `deps`, with no module mocking anywhere in the suite, and
// a hard import here would have made the one path that spends the owner's
// subscription the one path no test could reach. The shapes are the
// provider-neutral ones the `labels` capability declares (#1288).
import type { OneShotRequest, OneShotResult, OneShotUsage } from '../extensibility/contributions';
import { priceUsage } from '../usage/price';
import { EventUsageLedger, type EventUsage } from '../usage/event-usage';
import { isZeroUsage, type UsageReport } from '../../shared/usage-report';
import { renderBlockAs } from './transcript-blocks';
// #877: the size vocabulary, shared so main's guard and the dialog's options
// cannot drift apart.
import {
  DEFAULT_TASK_LABEL_SIZE,
  isTaskLabelSize,
  type TaskLabelSize,
} from '../../shared/task-label-size';
import { PersistedSession, sanitizeConversationSettings } from '../workspace/store';
import { conversationHandle, FoundConversations } from './resume-command';
import { catalogEntryForProvider } from '../ai-catalog/catalog';
import type { DispatchRegistry, PendingDispatch } from './dispatch-ipc';
import type { DispatchResults } from './dispatch-results';
import { buildDispatchPrompt } from './dispatch-prompt';
import { commandsFromCli, isMisplacedHint, SlashCommand, SlashHint } from '../../shared/slash-commands';
import { DEFAULT_SESSION_TRANSPORT } from '../transport/transport';
import { isPromptTooLong, sanitizePromptAttachments } from '../../shared/prompt-attachments';
import {
  isPlausibleFolder,
  nextWorkPlace,
  otherConversationFolders,
  placeAfterStart,
  sanitizeWorkPlace,
  workFolderOf,
} from './work-folder';
import {
  type FolderState,
  folderState,
  isDirectory,
  isDirectorySync,
  nearestFolder,
  onSystemDisk,
  stateOnSystemDisk,
} from './folder-moves';
import { WorktreeClaims } from './worktree-claims';
import {
  CLAUDE_PROVIDER_ID,
  checkExtraArgs,
  storedExtraArgLines,
  type ClaudeExtraArgsSave,
} from '../../shared/claude-extra-args';
import type { WorktreeClaim, WorktreeClaimsChange } from '../../shared/worktree-maker';

export interface SessionIpcDeps {
  manager: SessionManager;
  /**
   * Let the document viewer read the instruction files a session's CLI just
   * reported loading (#1739): the read scope's `addReported`. Called from
   * `sessions:contextUsage` with the paths out of the CLI's own answer, never
   * with a path the renderer sent. Absent: the list still shows, and a file
   * outside every session folder is refused by the viewer as before.
   */
  grantInstructionFiles?: (paths: string[]) => void;
  /** Stream-transport permission router (P2-E18-07). Absent until a stream
   *  session can exist, which keeps every PTY-only wiring path unchanged. */
  streamPermissions?: StreamPermissions;
  /** The CLI's own slash-command list, off the stream (P2-E18-09). Absent for
   *  a PTY-only wiring, in which case the curated list is all there is. */
  streamCommands?: StreamCommands;
  /** which model each live session is running (#721) — `system:init`'s only
   *  unique cargo, and what the model picker ticks */
  streamModel?: StreamModel;
  /** which mode each live session SAYS it is in (#1072) — the CLI changes it
   *  by itself when a plan is approved, and the chip has to follow */
  streamMode?: StreamMode;
  /** which credential each live session SAYS it bills (issue 1920): the
   *  subscription (`none`) or an API key's source, for the footer badge */
  streamApiKey?: StreamApiKey;
  /** whether fast mode serves each live session, as it SAYS (issue 1793):
   *  `on` / `cooldown` / `off`, for the footer badge */
  streamFastMode?: StreamFastMode;
  /** what each live session last SAID about the plan's usage limit (issue 1607),
   *  for the card's "usage limit reached · resets …" line */
  streamPlanLimit?: StreamPlanLimit;
  /** the user's own "Continue when it resets", one per session (issue 1607) */
  continueAtReset?: ContinueAtReset;
  /** what each live session has running in the background (#1752): the
   *  window's derived "background" word and its background note */
  streamBackground?: StreamBackground;
  /** the workers each session started, and where each works (#1776) */
  streamWorkers?: StreamWorkers;
  /**
   * Sessions started by sessions (#1800): the start a new card may be the
   * target of, and the moments (status, exit) a starter is told about.
   * Optional for `dispatches`' reason: a wiring without it starts every card
   * as an ordinary session.
   */
  startedSessions?: StartedCards &
    // a card closing for good (issue 1865): news its starter is owed moves off it first;
    // a start_session build's maker claim (issue 1901)
    Partial<Pick<StartedSessions, 'cardClosing' | 'onBuildClaim'>>;
  /** is this card the PM of a project that is in the list (issue 2254)? */
  isProjectPm?(cardId: string): boolean;
  /** the AI's suggested next prompt per live session (#1635): the composer's
   *  ghost text */
  streamSuggestions?: StreamSuggestions;
  /** "Suggest my next prompt" (#1635): the workspace's switch */
  promptSuggestions?: { on(): boolean; setOn(on: boolean): void };
  /** which sessions have Remote Control on (#1782): the badge, the menu
   *  entry's state and the reason the last attempt failed */
  streamRemoteControl?: StreamRemoteControl;
  /** "Turn Remote Control on for every Claude session" (#1847): the
   *  workspace's switch. Absent (a harness with no workspace): never on. */
  remoteControlAuto?: { on(): boolean; setOn(on: boolean): void };
  /** what the Claude app lists a PM session or a worker session under (issue
   *  2251); undefined = the card's own name, as for every other session */
  phoneName?: (cardId: string) => string | undefined;
  /**
   * Settings ▸ AIs ▸ Claude ▸ Extra command-line options (issue 1651): the
   * workspace's value. Absent (a harness with no workspace): none.
   */
  claudeExtraArgs?: { get(): string[]; set(lines: string[]): void };
  /**
   * The effort level a card keeps (issue 1875): picked on its chip by hand,
   * or the one a `start_session` asked for and the session confirmed (issue
   * 1860). Put back by main when the card's session is spawned, whatever is on
   * screen. Absent (a harness with no workspace), or no level: nothing is set.
   */
  savedEffort?: (cardId: string) => string | undefined;
  /** The Feed, built from a stream session's typed messages (P2-E18-10).
   *  Absent for a PTY-only wiring, where the transcript is the only source. */
  streamFeed?: StreamFeed;
  hooks: HookListener;
  /**
   * The Session Bus host (P2-E11-03, §5.4). Optional: a wiring without one
   * spawns every session exactly as it did before E11, which is what makes the
   * whole capability additive.
   */
  bus?: BusHost;
  transcripts: TranscriptWatcher;
  feed: EventFeed;
  log: Logger;
  getWindow: () => BrowserWindow | null;
  /**
   * A live popped-out window, by the dockview GROUP id it hosts (#531).
   *
   * Only `sessions:pickFolder` uses it, to parent its dialog to the window the
   * user clicked in. Optional so a wiring that has no popout registry (the
   * unit harness) simply always answers the main window.
   */
  getPopoutWindow?: (groupId: string) => BrowserWindow | null;
  /** the IPC choke point — every channel, both directions (P2-E15-04) */
  broker: IpcBroker;
  /** auto-trust the folder before spawning (default on; user picks folder) */
  // `autoTrust` went with the folder-trust chip and the PTY spawn (#952).
  /** Fill blank task labels from the CLI's own conversation title (P2-E7-06,
   *  §5.11; default on). Off hides every auto label and drops toast text back
   *  to the session title — the screen-share switch. */
  autoLabels: () => boolean;
  setAutoLabels: (on: boolean) => void;
  /**
   * AI-written task labels (#758, §5.11) — OFF by default.
   *
   * A thunk, and read at the moment a turn ENDS rather than cached: unlike
   * `autoLabels`, which costs nothing, this one authorises a contained
   * `claude -p` pass that spends the owner's subscription. A value captured at
   * wiring time could keep spending after the owner switched it off.
   *
   * Optional so a wiring without it — the unit harness, a host that cannot run
   * one-shots — simply never labels, rather than failing to start.
   */
  aiLabels?: () => boolean;
  setAiLabels?: (on: boolean) => void;
  /**
   * How much task label to show (#877) — `full`, `medium` or `compact`.
   *
   * Optional like the pair above: a wiring without it renders the default, which
   * is the size someone who never opened the dialog gets anyway.
   */
  taskLabelSize?: () => TaskLabelSize;
  setTaskLabelSize?: (size: TaskLabelSize) => void;
  /**
   * The contained one-shot that names a card on `providerId`, or `undefined`
   * when that AI offers none (#758; per provider since #1288).
   *
   * Injected for two reasons. The obvious one is testability — see the
   * type-only import above. The other is that containment is a PROVIDER
   * concern: the `labels` capability owns which flags make a turn harmless
   * (Claude's: `providers/claude-oneshot.ts`, measured in
   * `spike/findings/758-label-containment.md`), and this module has no
   * business assembling an argv.
   *
   * THE CARD'S OWN AI, NEVER ANOTHER ONE. A card on an AI with no labeler gets
   * no AI label — its conversation is not sent to a different company's model
   * to be named. The instant label and the AI's own title still apply.
   *
   * Absent, or answering `undefined` = no AI labels, silently. A wiring that
   * cannot run one-shots is not broken; it is a wiring where this feature does
   * not exist.
   */
  labelerFor?: (providerId: string) => ((req: OneShotRequest) => Promise<OneShotResult>) | undefined;
  /**
   * What one label run spent, for the status bar's total (#1880). The labeler
   * is a side call like the automatic idle note (#1618): no transcript, so the
   * ledger never sees it, and it reports its own tokens instead. `providerId`
   * is the AI that ran it, which prices it. Optional: absent = not counted.
   */
  onSideCallUsage?: (usage: OneShotUsage, providerId: string) => void;
  /**
   * The display name of the AI a provider id runs (#1419) — the SAME function
   * `SessionQueries` gets (#1365), so the labeler's excerpt and a sibling's
   * `get_session_output` name a Codex reply identically. Optional, and
   * `undefined` (or throwing) means the replies stay `Claude:`, the text before
   * either change, rather than a raw provider id.
   */
  aiNameFor?: (providerId: string) => string | undefined;
  /**
   * §5.5 Level 3 — fork adoption, experimental and OFF by default (P2-E11-12).
   *
   * Read on every fork request rather than cached: main must not trust the
   * renderer's copy of this, and the surface being absent when off is a UI
   * convenience, not the enforcement. The enforcement is here.
   */
  experimentalFork: () => boolean;
  /**
   * The briefings prepared but not yet spawned (P2-E13-03) — `peek`, then
   * `consume` at the point of no return. `DispatchRegistry` has the argument for
   * why it is two methods.
   *
   * Optional: a wiring with no dispatch surface (the unit harness, the check
   * scripts) has nothing to hand out, and a `sessions:create` carrying a
   * `dispatchId` in such a wiring is treated exactly as a stale one — fail open.
   */
  dispatches?: DispatchRegistry;
  /**
   * The round-trip (P2-E13-05) — who owes whom a result, and the report itself.
   *
   * Three touch points, all in this file because all three are moments only this
   * file sees: the briefing landing (a dispatch begins), a status reaching `done`
   * or `crashed` (it ends), and `tearDownLive` (it ends a different way). The
   * INJECT is not here — it needs `SiblingDelivery`, which is wired in
   * `main/index.ts`, and putting a second delivery path in this file is exactly
   * what §5.4's one-rule discipline is against.
   *
   * Optional for `dispatches`' reason: a wiring with no dispatch surface has no
   * round-trip to make, and every call below is a `?.`.
   */
  dispatchResults?: Pick<DispatchResults, 'dispatched' | 'completed' | 'forget'>;
  /** persisted session cards (resume-on-focus across app restarts, §5.25) */
  persist: {
    list: () => PersistedSession[];
    upsert: (s: PersistedSession) => void;
    remove: (cardId: string) => void;
    /**
     * Write the workspace NOW rather than on the debounce (#1664), and say
     * whether the write landed. Asked once per change of a card's
     * conversation: an app that ends in the first second of a new
     * conversation (a crash, Task Manager, a power cut, the installer's kill)
     * otherwise reopens the card on the conversation before it. Optional: a
     * wiring without it keeps the debounced save, which is what it had.
     */
    saveNow?: () => boolean;
  };
  /** what a provider can do beyond being a process in a terminal (§5.3) —
   *  undefined for an unknown id, and for an adapter that declares nothing */
  capabilitiesOf: (providerId: string) => ProviderCapabilities | undefined;
  /** is this provider available right now? A card persisted under an adapter
   *  that is gone falls back to the default rather than becoming unstartable */
  isRegisteredProvider: (providerId: string) => boolean;
  /** the provider a BRAND-NEW card runs on; existing cards keep their own */
  defaultProviderId: () => string;
  /**
   * A provider's display name, for the AI-switch divider (#1294). Optional: a
   * wiring without it names each AI by its id, which is honest if plain.
   */
  providerName?: (providerId: string) => string | undefined;
  /**
   * THE BRIEFING HOOK (#1295 fills it; E40 item 11 leaves it unwired). Asked on
   * the FIRST start after a switch, and only when that start is FRESH — the
   * start plan drops it for a resume (`StartPlan.openingContext`), so an AI the
   * card has used before is resumed, never briefed (§5.5's honesty rule). The
   * text is submitted as the session's own first prompt, the dispatch path.
   *
   * `fromConversation` is the conversation the card just left — parked under
   * `from.providerId` — which is what a briefing summarises; `fromBlocks` is
   * the Feed of the session the card left, taken just before the switch tore
   * it down (#1295: the only record of an ACP agent's conversation we hold).
   * `keepMarkIds` are the marks the card still has, so briefings for dropped
   * ones can go. Returning `undefined` sends nothing — there was nothing to
   * hand over; a THROW sends nothing and is recorded on the mark as
   * `briefingFailed`, so the divider says the AI started without context.
   *
   * #1295 wires it (`ai-briefing-host.ts`).
   */
  aiSwitchBriefing?: (req: {
    cardId: string;
    folder: string;
    mark: AiSwitchMark;
    fromConversation?: { providerId: string; nativeSessionId: string };
    fromFeed?: FeedRead;
    keepMarkIds?: readonly string[];
  }) => { text: string; turnsSummarised?: number; summaryPartial?: boolean; briefingRef?: string } | undefined;
  /** The exact text behind a mark's `briefingRef` — "see what it was told" (#1295). */
  briefingText?: (ref: unknown) => BriefingTextResult;
  /** A closed card's kept briefings go with it (#1295). */
  forgetBriefings?: (cardId: string) => void;
  /** git toplevel for a folder (null if not a repo) — the row's `autoKey` (E12-05) */
  repoRoot: (folder: string) => Promise<string | null>;
  /**
   * git COMMON dir for a folder (null if not a repo): the project key (E42,
   * #1637). Optional so a host without projects (and the tests' fakes) just
   * sends cards with no `repoKey`, which draws them exactly as before.
   */
  repoCommonDir?: (folder: string) => Promise<string | null>;
  /**
   * Where to offer reopening a conversation whose folder is gone (#1643): the
   * main folder of the project that folder belonged to (a worktree under the
   * repo, or under the project's worktree folder), or undefined. Optional: a
   * host without projects just lets the user pick a folder.
   */
  reopenFolderFor?: (goneFolder: string) => string | undefined;
  /**
   * The pinned conversations History draws first (issue 1657), kept in the
   * workspace store. Optional: a host without it lists nothing as pinned and
   * refuses `transcripts:pin`, which is the list as it was before pins.
   */
  conversationPins?: {
    /** one folder's pins, or every folder's when none is named */
    list: (folder?: string) => PinnedConversation[];
    /** answers whether anything changed */
    set: (folder: string, nativeId: string, pinned: boolean) => boolean;
    /** forget these, whose transcripts are gone */
    drop: (nativeIds: readonly string[]) => number;
  };
  /**
   * The handoff behind a dropped context chip (P2-E11-10, §5.5).
   *
   * OPTIONAL for `resolveMentions`' reason: a wiring without it — the unit
   * harness, or any future host that does not build packages — refuses the drop
   * rather than failing to start. `null` means no offer could be made.
   */
  contextOffer?: (ref: string) => ContextOffer | null;
  /** slash-command discovery for the composer popup (E10-07, §5.17) — async:
   *  the scan must never stall the main process on a slow disk */
  slashCommands: (folder: string, providerId: string) => Promise<SlashCommand[]>;
  /** why some skills are missing from that popup (#1328, issue 1662). Optional:
   *  a host that leaves it out simply never shows the hint. `liveList`: the
   *  popup is showing the AI's own advertised list rather than ours */
  slashHints?: (folder: string, providerId: string, opts: { liveList: boolean }) => Promise<SlashHint[]>;
  // `preferredTransport` went with `SWITCHBOARD_TRANSPORT` (#952). It was the
  // env-level override of which transport a session asked its adapter for,
  // sitting below the card's own setting and above the default — the only way to
  // aim a WHOLE app instance at one transport, which is how the e2e suite used to
  // start a session on the Terminal once Direct became the default (#381).
  /**
   * A repair the user should SEE, not just find in the log (#539).
   *
   * Today's one producer here is an adopted resume — the repair sweep found this
   * card's stored conversation missing and reattached it to another one in the
   * folder. `start-plan.ts` calls that "the one resume outcome the user might
   * disagree with"; until this existed, disagreeing meant reading
   * `session start degraded` in a log file.
   *
   * Optional, and every failure is the caller's to swallow: a notice that cannot
   * be delivered must never cost a session its start (P6).
   */
  onHistoryRepair?: (repair: HistoryRepair) => void;
  /**
   * A session started on this card. `ask`: its folder has settings of its own for
   * this AI, they were left out, and nobody has decided about them. Told of EVERY
   * start, so that a card's old notice goes. Optional, and never costs a start.
   */
  onFolderSettings?: (cardId: string, providerId: string, ask: FolderSettingsAsk | undefined) => void;
  /**
   * The composer's `@Name` at send (P2-E11-08): the prompt a draft actually
   * sends, or the reasons it must not. `mention-resolve.ts` is the composition;
   * `main/index.ts` hands it the bus's own `SessionQueries` and `renderOutput`.
   * Optional: a wiring without one sends every draft exactly as typed.
   */
  resolveMentions?: (
    text: string,
    ownSessionId: string,
    opts?: { selfWritten?: boolean }
  ) => MentionPrompt | Promise<MentionPrompt>;
  /** what the composer's `@` offers, when that is more than the running sessions: the sleeping ones (issue 2377) */
  summaries?: () => ReturnType<typeof summariesFrom>;
  /** stop waiting for the handoffs a session asked for (#1126); how many it was waiting on */
  cancelHandoff?: (ownSessionId: string) => number;
  /**
   * Was the turn that just ended in this session the app's own handoff request
   * (#1126)? Asked ONCE per finished turn. Such a turn is not evidence that the
   * work moved on, so it must not rename the card.
   */
  handoffTurnEnded?: (liveId: string) => boolean;
  /**
   * A prompt a person sent reached this card (issue 2144). `from` names another
   * session when they only pressed Enter on its message: those are its words.
   * `during`: a turn was already running when it was sent.
   */
  onUserPrompt?: (cardId: string, from: 'user' | { session: string }, during: boolean) => void;
  /** A card's session began in this folder (issue 2190). Not waited for. */
  noteRepo?: (cardId: string, folder: string) => void;
}

/**
 * What registering the session IPC hands BACK to the bootstrap — the joins
 * only this closure knows about. Getters rather than subscriptions: a caller
 * asks at the moment it fires, which is the only moment the answer matters.
 */
export interface SessionIpcHandle {
  /** This live session's card label, or undefined when it has none to show (§5.11). */
  labelFor: (liveSessionId: string) => string | undefined;
  /** the durable card a live session belongs to, or null if unbound (P2-E14-03) */
  cardIdFor: (liveSessionId: string) => string | null;
  liveIdFor: (cardId: string) => string | null;
  /** End the card's session and forget the card with all that is kept for it. For a PM the user removes (issue 2380). */
  closeForGood: (cardId: string) => void;
  /** end a finished worker session's process, to be opened again later (issue 2377) */
  putToSleep: (cardId: string) => void;
  /** end the card's process so that it can be started again, as Restart does (issue 2345) */
  endForRestart: (cardId: string) => void;
  /** switch a card's mode, now where its AI can, and keep it (issue 2430) */
  setCardMode: (cardId: string, mode: AutonomyMode) => void;
  /** would a start of this card go on in the conversation it had? */
  canResume: (cardId: string) => boolean;
  /** the user's "allow all", for a session that comes back with the one it had */
  allowAll: (liveSessionId: string) => void;
  /**
   * The oldest permission this live session is still holding (P2-E14-04) — what
   * an OS toast has to name before it offers to allow it, and the request its
   * buttons answer.
   */
  pendingPermissionFor: (liveSessionId: string) => PermissionRequest | null;
  /**
   * Answer a held permission from the MAIN process — the toast's Allow/Deny.
   * The identical call `sessions:decidePermission` makes, so the toast is a
   * fourth button on the app's one decision path rather than a second path.
   * Returns false when nothing holds that request any more.
   */
  decidePermission: (requestId: string, decision: string, reason?: string) => boolean;
}

export function registerSessionIpc(deps: SessionIpcDeps): SessionIpcHandle {
  const { manager, hooks, transcripts, log, broker, streamPermissions, streamCommands, streamModel } =
    deps;
  // a card is the durable unit; the live session under it is ephemeral
  const cardOfLive = new Map<string, string>(); // liveSessionId -> cardId
  /**
   * The Feed of the session a card was switched AWAY from, taken just before
   * the switch tore it down (#1295) — what the briefing summarises when the AI
   * left writes no transcript we can read (an ACP agent). Keyed by card, for
   * the one pending switch; consumed by that switch's first start, replaced by
   * the next switch, and dropped with the card.
   */
  const departedFeeds = new Map<string, FeedRead & { markId: string }>();
  /** the worktrees each card's session made (issue 1884); dropped with the card */
  const worktreeClaims = new WorktreeClaims();

  // when a session's native id is learned, persist it so the card can
  // --resume that conversation after an app restart
  manager.onNativeSessionId((liveId, nativeId, cause) => {
    // tighten transcript binding — corrects same-cwd mis-binds (E10 fix);
    // cause 'clear' = /clear minted a new conversation (E10-07 feedback)
    transcripts.setNativeSessionId(liveId, nativeId, cause);
    const cardId = cardOfLive.get(liveId);
    if (!cardId) return;
    const existing = deps.persist.list().find((s) => s.id === cardId);
    // NOT an overwrite (#484). The id arrives here the moment the CLI announces
    // one — before any turn has happened, and the CLI writes no transcript until
    // one does (S-07). So this line used to replace a card's pointer to a
    // conversation that IS on disk with a pointer to a file that may never be
    // written, and the next launch would then find the new id unresumable and
    // clear it. `recordNativeId` moves the old id down the chain instead, so
    // that launch has somewhere to fall back to.
    //
    // INCLUDING on `cause === 'clear'`, deliberately. A `/clear` mints a new
    // conversation, and not keeping the cleared one would be this exact bug
    // wearing a different hat: if the post-clear session then gets no turn its
    // transcript is never written, and the card would reset over the top of
    // history the user never asked to lose. The cost of keeping it is narrow
    // and recoverable — a `/clear` followed by a quit with NO prompt at all
    // comes back in the pre-clear conversation, one keystroke from being
    // cleared again. The moment a single turn happens the new transcript exists
    // and the chain is never walked past its head.
    if (!existing) return;
    deps.persist.upsert({ ...existing, ...recordNativeId(existing, nativeId) });
    // Said once per CHANGE of the card's conversation (#1664), keyed by the
    // card. Without it the only trace was the transcript watcher's clear and
    // mis-bind lines: keyed by the live session, and written only when the
    // watcher had already bound a file. After a crash there is no `saved at
    // quit` line, so this is what says the card had moved on; the next start's
    // `session started for card` says whether that reached the disk.
    if (existing.nativeSessionId !== nativeId) {
      // WRITTEN NOW, not on the debounce (#1664). The card save waits 500 ms
      // and every card write re-arms the wait, so a busy first turn kept the
      // new binding in memory for up to a second (measured 0.64 to 0.89 s with
      // the fake CLI, 2026-12-13). An app that ended inside that window by any
      // way other than a quit — a crash, Task Manager, a power cut, the
      // installer's kill — reopened the card on the conversation BEFORE this
      // one: the older ticket, with the new work missing. A quit was always
      // safe (the quit saves flush). One durable write per change of
      // conversation; a resume that re-announces its own id costs nothing.
      // Fail-open: a write that throws must not stop the binding or the line.
      let saved: boolean | undefined;
      try {
        saved = deps.persist.saveNow?.();
      } catch {
        saved = false;
      }
      log.info('card conversation changed', {
        cardId,
        sessionId: liveId,
        from: existing.nativeSessionId ?? null,
        to: nativeId,
        ...(cause ? { cause } : {}),
        ...(saved === undefined ? {} : { saved }),
      });
    }
  });

  // An engine asked for settings to be KEPT with its conversation (#1317):
  // an ACP agent's model and effort, which `session/load` resets. Stored on
  // the card, tagged with the conversation, and handed back at the next
  // resume of that conversation (`sessions:create` below).
  manager.onEngineEvent((liveId, ev) => {
    if (ev.type !== 'settings') return;
    const cardId = cardOfLive.get(liveId);
    if (!cardId) return;
    const existing = deps.persist.list().find((s) => s.id === cardId);
    const kept = sanitizeConversationSettings(ev);
    if (!existing || !kept) return;
    // only for the conversation the card is ON: a late reply from a session
    // being torn down (an AI switch) must not land on the new head
    if (kept.conversation !== existing.nativeSessionId) return;
    deps.persist.upsert({ ...existing, conversationSettings: kept });
  });

  // The agent MOVED (#1616): its own `EnterWorktree` / `ExitWorktree`, or the
  // CLI restating where it is at a turn's start. P7: we only watch — the CLI
  // already moved itself, and this re-points the card's views at where it is
  // now: the work folder is stored on the card (the Changes, history and diff
  // views, and the project card's worktree section, follow it), the transcript
  // watch follows the file the CLI moved, and a real move draws one quiet Feed
  // line. Anything unreadable changes nothing (`nextWorkPlace`, P6).
  manager.onEngineEvent((liveId, ev) => {
    if (ev.type !== 'workdir') return;
    const cardId = cardOfLive.get(liveId);
    if (!cardId) return;
    const existing = deps.persist.list().find((s) => s.id === cardId);
    if (!existing) return;
    const change = nextWorkPlace(existing, ev, isDirectorySync);
    if (!change) return;
    const next = { ...existing, workFolder: change.workFolder };
    if (next.workFolder === undefined) delete next.workFolder;
    deps.persist.upsert(next);
    transcripts.follow(liveId, ev.cwd);
    if (change.marker) {
      deps.streamFeed?.placeMarker(
        liveId,
        {
          kind: 'moved',
          moved: { to: change.marker === 'entered' ? 'worktree' : 'folder', folder: ev.cwd },
          ts: new Date().toISOString(),
        },
        'live'
      );
    }
    log.info('the session moved', {
      cardId,
      move: ev.move,
      folder: ev.cwd,
      ...(ev.branch ? { branch: ev.branch } : {}),
    });
    cardsChanged();
  });

  // PORT AND DATABASE CLASHES (#1507, DESIGN §5.7). Worktrees separate folders,
  // not ports or the local database a copied `.env` names. Reads the live
  // Feed's shell calls and the folder's dotenv files; a clash draws one quiet
  // line on the session that made it. Never blocks, kills or edits (P6, P7).
  const cardFor = (liveId: string): PersistedSession | undefined => {
    const cardId = cardOfLive.get(liveId);
    return cardId ? deps.persist.list().find((s) => s.id === cardId) : undefined;
  };
  const liveWorkFolder = (liveId: string): string | undefined => {
    const card = cardFor(liveId);
    return card ? workFolderOf(card) : manager.get(liveId)?.identity.folder;
  };
  const clashes = deps.streamFeed
    ? new ResourceClashes({
        describe: (liveId) => {
          if (!cardOfLive.has(liveId)) return null;
          const folder = liveWorkFolder(liveId);
          if (!folder) return null;
          const title = cardFor(liveId)?.identity.title ?? manager.get(liveId)?.identity.title;
          return { name: title || folder, folder };
        },
        place: (liveId, clash) =>
          deps.streamFeed?.placeMarker(liveId, { kind: 'clash', clash, ts: new Date().toISOString() }, 'live'),
        // settings are compared within one repository (`repoKeyFor` is declared
        // further down; only called once a session is live)
        ...(deps.repoCommonDir ? { repoKey: (folder: string) => repoKeyFor(folder) } : {}),
        log,
      })
    : undefined;
  deps.streamFeed?.onBlock((liveId, block) => {
    if (cardOfLive.has(liveId)) clashes?.noteBlock(liveId, block);
  });
  /**
   * Read the folder's settings once the start has settled, never on the create
   * path itself. LOAD-BEARING: a resumed card's history is replayed into its
   * Feed synchronously inside `sessions:create`, and `hydrate` refuses a Feed
   * that already has a block, so a clash line must not be able to land first.
   */
  const noteClashFolder = (liveId: string, folder?: string): void => {
    if (!clashes) return;
    setImmediate(() => {
      const where = folder ?? liveWorkFolder(liveId);
      if (!where || !cardOfLive.has(liveId)) return;
      void clashes.noteFolder(liveId, where);
    });
  };
  manager.onEngineEvent((liveId, ev) => {
    // every turn restates where it is (`reported`): read again only on a real change
    if (ev.type !== 'workdir' || !cardOfLive.has(liveId)) return;
    const known = clashes?.folderOf(liveId);
    if (known !== undefined && pathKey(known) === pathKey(ev.cwd)) return;
    noteClashFolder(liveId, ev.cwd);
  });

  // outbound goes through the broker too: it checks what the TARGET window
  // holds, which is a no-op for first-party and the enforcement point a
  // Phase-4 plugin needs (P2-E15-04)
  const send = (channel: Channel, payload: unknown): void => {
    deps.broker.send(deps.getWindow(), channel, payload);
  };

  // WHO STOPPED THE TURN (issue 1706): one quiet Feed line where the turn
  // ended, and a push so the card's pill can say it too. Once per stopped
  // turn, from the manager; a turn that finished on its own says nothing.
  manager.onTurnStopped((stopped) => {
    deps.streamFeed?.placeMarker(
      stopped.sessionId,
      { kind: 'stopped', stopped: { by: stopped.by }, ts: stopped.at },
      'live'
    );
    send('sessions:stopped', stopped);
  });

  /**
   * Say no: `null` to the caller, one line in the log (#347).
   *
   * The log line is the whole reason a result shape is not a silent swallow —
   * the seam still says out loud that it refused and why, in the one place that
   * knows why. Tests assert on it. Same helper, same wording and same `warn`
   * level as `groups:*`'s (`main/workspace/group-ipc.ts`), so one log filter
   * finds every refused mutation in the app.
   */
  const refuse = (channel: Channel, reason: string, fields: LogFields = {}): null => {
    log.warn(`${channel} refused: ${reason}`, fields);
    return null;
  };

  // ── the LIVE half of the `sessions:cards` join (#170) ────────────────────
  //
  // `sessions:cards` is a JOIN of two things that move for different reasons:
  // the persisted card list, and the live session (if any) underneath it. A
  // live session's own movements already push — `sessions:status` on a
  // transition, `sessions:exited` on death — and the renderer refreshes the
  // joined list from either. A card GAINING or LOSING its live session pushed
  // nothing at all, and that is the whole of #170: after Resume the card has a
  // brand-new live session, but no status has CHANGED yet, so the rail and the
  // urgency strip went on reading the pre-resume `suspended` until some
  // unrelated event happened to refresh the list. On a PTY session that first
  // status change only arrives when the user submits a prompt — minutes, or
  // never.
  //
  // So the binding is the event. Every mutation of `cardOfLive` goes through
  // these two helpers rather than touching the Map directly, which is what
  // stops a future call site from quietly reopening the same hole.
  //
  // This covers the LIVE half only, deliberately. The PERSISTED half —
  // renaming a card, its task label, closing a suspended one — pushes nothing
  // and does not need to: every one of those is renderer-initiated, and the
  // caller refreshes at its own call site. A resume was neither, which is why
  // it fell through the gap: its caller is the grid's lazy-spawn effect, which
  // has no route to the rail's refresh.
  //
  // Signal-only, like `sessions:status`: the renderer re-reads `sessions:cards`
  // (which is async — it resolves repo roots) rather than being handed a list.
  // The invariant that makes that race-free is not merely that main is
  // single-threaded — it is that there is NO `await` between this push and the
  // last mutation of the handler that sent it, so the pull cannot be served
  // until that handler has returned. `sessions:create` is synchronous
  // throughout today. An await introduced between `bindLive` and the
  // `persist.upsert` below it would reopen the window: the renderer would pull
  // a live binding whose persisted card is not written yet, and a brand-new
  // card would vanish from the list for a frame.
  //
  // Since #187 a single `sessions:create` can push this TWICE — once losing the
  // reaped session, once gaining its replacement — and `events:changed` rides
  // the same handler (the reap forgets the dead session's event). Both are true
  // statements about a state the renderer only gets to read once the handler
  // has returned, so the rule above is what keeps the extra push harmless
  // rather than a torn read.
  const cardsChanged = (): void => send('sessions:cardsChanged', undefined);
  //
  // Since #333 this binding is also LOAD-BEARING FOR PERMISSIONS, which raises
  // the stakes of the `await` warning three paragraphs up from a frame of
  // flicker to a wrong verdict. `StreamPermissions` asks whether a session has a
  // card before it holds a `can_use_tool`, and answers no by DECLINING the
  // request outright — so an `await` introduced between `manager.create` and the
  // `bindLive` call in `sessions:create` would not merely let the renderer read
  // a card without its live half: it would open a window in which every gated
  // tool call that session makes is refused. Keep that stretch synchronous.
  const bindLive = (liveId: string, cardId: string): void => {
    cardOfLive.set(liveId, cardId);
    cardsChanged();
  };
  // Exactly one caller, and it should stay that way: `tearDownLive`. Unbinding
  // a session WITHOUT tearing it down orphans its hook registration, transcript
  // watch and feed subscription with nothing left that can reach them — the
  // leak #170 declined to take and #187 removed the need for.
  const unbindLive = (liveId: string): void => {
    if (cardOfLive.delete(liveId)) cardsChanged();
  };

  /**
   * A card's task label changed — tell the renderer (P2-E7-06).
   *
   * The exception to the paragraph above, and the reason it needed writing
   * down. Every other persisted-half mutation is renderer-initiated, so the
   * caller refreshes at its own call site; an AUTO label is initiated by a line
   * appearing in a file nobody asked about, and there is no call site to
   * refresh. Without this the label would be correct in the workspace file and
   * invisible until something unrelated happened to reload the card list.
   *
   * Carries the VALUE rather than signalling "go and re-read", unlike
   * `cardsChanged`. Two reasons, and both are about the two consumers: the
   * grid's card header holds its label in local state (there is nothing to
   * re-read), and `sessions:cards` resolves a git root per card, so a signal
   * would turn one field moving into a directory walk per session per turn.
   */
  const publishLabel = (cardId: string, label: string | undefined): void =>
    send('sessions:taskLabel', { cardId, label });

  /**
   * The mode a card has now (issue 2345), after every change of a card's stored mode,
   * the user's own pick among them: so the last one sent is the one that is stored, and a
   * card that is open can tell an older one from the one just picked on it.
   */
  const publishCardMode = (cardId: string, mode: AutonomyMode): void => send('sessions:cardMode', { cardId, mode });

  /**
   * The task label to SHOW for a live session, or undefined when it has none
   * (§5.9's toast text reads this — see `index.ts`).
   *
   * Goes through `visibleTaskLabel`, so a card whose auto label is suppressed
   * is suppressed in the toast too. That is the whole point of the switch: the
   * toast is the surface that leaves the app window.
   */
  const labelFor = (liveSessionId: string): string | undefined => {
    const cardId = cardOfLive.get(liveSessionId);
    if (!cardId) return undefined;
    const card = deps.persist.list().find((s) => s.id === cardId);
    return card ? visibleTaskLabel(card, deps.autoLabels()) : undefined;
  };

  /**
   * This session's record, but ONLY while its process is still up (#187).
   *
   * `exitCode === null` is the test — the field is `number | null` and a running
   * session carries null, NOT undefined. A probe caught that the hard way:
   * `!== undefined` matched every live session and adopted none of them.
   *
   * A dead session KEEPS its record, so "the manager knows it" is a different
   * question, and answering that one instead is the mistake this pair exists to
   * stop being rewritten — it was live in `sessions:setTransport` until #187,
   * and rewriting it a third time in `sessions:create`'s adopt pass would have
   * handed a card the corpse it had just failed to reap.
   */
  const runningRecord = (liveId: string): SessionRecord | undefined => {
    const r = manager.get(liveId);
    return r?.exitCode === null ? r : undefined;
  };
  const isRunning = (liveId: string): boolean => runningRecord(liveId) !== undefined;

  /**
   * One teardown step, isolated (#219).
   *
   * The steps below are INDEPENDENT releases — different services, no shared
   * state, no ordering requirement between them. A straight-line body made them
   * dependent anyway: the first one to throw skipped every step after it. That
   * is the opposite of what each step is for, and it is not hypothetical
   * insulation — the step most expensive to skip sits in the middle of the list
   * (`streamPermissions.forgetSession`, which DENIES the approval the CLI is
   * blocked on and takes the renderer's bar down with it). A throw two lines
   * above it in `hooks.unregisterSession` would leave a card showing a
   * permission bar for a session that no longer exists, with a CLI parked on a
   * question nothing will ever answer.
   *
   * So each step gets its own try/catch, and a failure is a logged nuisance
   * rather than an abort. The alternative on the table in #219 — reordering so
   * the user-visible releases run first — was rejected: it does not make any
   * step safe, it only re-picks which steps get skipped, and it would leave the
   * SAME hole one refactor away from moving back.
   *
   * The step NAME goes in the log. The old fail-open catch at the reap site
   * (see `sessions:create`) could only say "the teardown threw"; this says which
   * release was lost, which is the whole diagnostic.
   */
  const tearDownStep = (liveId: string, name: string, run: () => void): void => {
    try {
      run();
    } catch (err) {
      log.warn('a session teardown step failed; releasing the rest anyway', {
        sessionId: liveId,
        step: name,
        error: errorText(err),
      });
    }
  };

  /**
   * Tell the window what this session is standing on (#974).
   *
   * Called after EVERY mutation, including the ones the renderer asked for and
   * including the teardown below. A surface that refreshed only when it was
   * the one doing the asking would go stale the moment anything else moved a
   * grant — the OS toast's Allow-all, an exit, another window — and a stale
   * list of standing approvals is the defect E22-03 exists to fix.
   *
   * Declared HERE rather than beside its channels 700 lines down, because the
   * teardown is a caller and a const used above its declaration reads as a TDZ
   * hazard even when it is not one (review).
   */
  const pushGrants = (liveId: string): void => {
    if (!streamPermissions) return;
    send('sessions:standingGrantsChanged', {
      sessionId: liveId,
      ...streamPermissions.standingGrants(liveId),
    });
  };

  /**
   * Release everything one live session is HOLDING ON BEHALF OF THE USER: its
   * hook registration — and with it every parked `PreToolUse` HTTP response and
   * its 300s timer — plus every outstanding stream `can_use_tool`.
   *
   * Extracted out of `tearDownLive` for #271, because these two steps are the
   * only ones a session that **exits on its own** needs, and they were the only
   * ones it never got. A plain self-exit reaches no teardown at all: nothing
   * closes the card, nothing restarts it, so `tearDownLive` is never called and
   * main went on holding a question for a CLI that had already died — and went
   * on advertising it through `sessions:pendingPermissions` to any card that
   * mounted afterwards. `unregisterSession`'s own comment ("a session closed
   * mid-hold must not leave the CLI hanging (fail-open)") is exactly the
   * guarantee that path skipped.
   *
   * The rest of `tearDownLive` deliberately stays out of here. An exited session
   * KEEPS its record and its binding (#187): the reap in `sessions:create`
   * adopts or retires the corpse, the "Session ended" overlay reads it, and
   * unbinding on exit would take the card's live half away underneath both.
   * This releases what is held; it does not retire the session.
   *
   * **Idempotent, and it has to be.** The restart paths run BOTH: `tearDownLive`
   * calls this, and then `manager.remove` kills the process, whose exit reaches
   * the listener below — so on every Restart and every card close of a RUNNING
   * session this runs twice. The second pass is a no-op whenever it lands, which
   * is the only claim worth making: `remove()` sends a SIGNAL, so in production
   * the exit arrives on a later turn of the loop, not inside the teardown. (The
   * comment on `SessionManager.remove` says "synchronously"; it is describing
   * `apply()`'s ordering, and it is an overstatement about the transports — both
   * `PtyService.remove` and `StreamService.remove` end at `kill()`.) Both
   * releases underneath are sweeps over a per-session map that delete before
   * they notify, so the second pass matches nothing: no second denial down the
   * stream, no second `sessions:permissionResolved`. Pinned by a test, because
   * "no double-release" is a property of those two implementations and not of
   * this function.
   *
   * `why` is the reason recorded in the auto-denial: the router logs it and
   * offers it to the transport as the CLI's deny message. On the SELF-EXIT path
   * nobody is left to read it — a dead session's `send` is a documented no-op —
   * and that is the argument for releasing rather than holding, not a reason to
   * be vague. The two callers say different and true things so the log can tell
   * a session the user closed from one that died.
   */

  const releaseHeldPermissions = (liveId: string, why: string): void => {
    // …which parks a `PreToolUse` HTTP response per held request. Its release
    // deliberately does NOT `apply('permission-resolved')` the way `decide()`
    // does (see `HookListener.release`): a status transition here would walk a
    // `needs-permission` session to `working` a beat before its exit lands.
    tearDownStep(liveId, 'hooks.unregisterSession', () => hooks.unregisterSession(liveId));
    // an unanswered control request leaves the CLI waiting for ever
    tearDownStep(liveId, 'streamPermissions.forgetSession', () =>
      streamPermissions?.forgetSession(liveId, why)
    );
    // …and SAY SO (#974, found in review). `forgetSession` drops this session's
    // standing grants, and nothing else would tell the window: the card would
    // keep its ⋯ dot lit and keep listing approvals that no longer exist, and a
    // click on one would return false in silence. A stale list of standing
    // approvals is the exact defect `pushGrants` exists to prevent.
    //
    // Its own step, so a failure here cannot skip the release above — this is
    // bookkeeping and that is the thing that stops a CLI waiting for ever.
    tearDownStep(liveId, 'pushGrants', () => pushGrants(liveId));
  };

  /**
   * Retire ONE live session completely: every subscription, registration and
   * watch taken out in its name, then the record, then the binding (#187).
   *
   * This is the only way a binding is allowed to end. It used to be the body of
   * `dropLiveForCard` and nothing else, which made "unbind" and "tear down" two
   * separate things a call site could get half-right — and `sessions:create`
   * did exactly that, deliberately leaving a crashed session bound rather than
   * unbinding it without the teardown (see the reap loop there).
   *
   * Every step is a no-op for an id it does not know, so reaping a session
   * whose record is already gone is safe rather than a special case.
   *
   * **It does not throw** (#219). Every step is isolated, and the whole list
   * runs whatever any one of them does — see `tearDownStep`. That is what makes
   * it safe on the three paths that call it, only ONE of which ever had a catch
   * of its own: the reap inside `sessions:create` fails open (#187), but
   * `sessions:closeCard` goes on to `persist.remove` (a throw here used to
   * resurrect the closed card on the next boot) and `sessions:dropLive` answers
   * the renderer's Restart (a throw here used to read as "restart failed" for a
   * session that had in fact been torn down). Fail-open belongs in the function
   * every one of them shares, not in one caller out of three.
   */
  const tearDownLive = (liveId: string, why: TearDownWhy = 'torn-down'): void => {
    // A DISPATCHED SESSION GOING AWAY IS NEWS FOR ITS AUTHOR (P2-E13-05), and it
    // has to be said BEFORE the `feed.forget` below — not because that call
    // touches the author's row (it does not; a dispatch-result is filed under
    // the author), but because this is the last moment the reviewer's Feed
    // blocks are still readable. A reviewer that wrote its findings and was then
    // closed still hands them over; one that was closed mid-review reaches the
    // author as an `ended` event rather than as silence, which is the
    // done-when's third bullet. A no-op once the round-trip has been made.
    tearDownStep(liveId, 'dispatchResults.completed', () =>
      deps.dispatchResults?.completed(liveId, 'ended')
    );
    // ...and a STARTED session going away without its report is news for the
    // session that started it (#1800). Here, while the card binding it reads
    // is still in place.
    tearDownStep(liveId, 'startedSessions.ended', () => deps.startedSessions?.ended(liveId, why));
    // its rows leave the feed with it, and so its card's notices and the counts
    tearDownStep(liveId, 'feed.forget', () => deps.feed.forget(liveId));
    // ...and anything keyed to it that can no longer happen. AFTER the harvest
    // above, which is what turns a live link into a held report; `forget` is
    // deliberately asymmetric and keeps a report whose REVIEWER has gone.
    tearDownStep(liveId, 'dispatchResults.forget', () => deps.dispatchResults?.forget(liveId));
    // A `pty.detach` step sat here until #952. It unsubscribed the PTY live feed
    // that `pty:attach` had set up — deliberately NOT the Events feed one line
    // above, two different things with confusingly similar names — and it went
    // with the terminal IPC.
    // the held-permission release, shared with the self-exit path (#271).
    // They sit adjacent now rather than side-by-side with `transcripts.unwatch`
    // between them; no step here depends on any other (see `tearDownStep`), so
    // the move is free — and `hooks.unregisterSession` is still the step
    // immediately before the stream denial, which is what #219's second test
    // blows up on purpose.
    releaseHeldPermissions(liveId, 'session closed');
    tearDownStep(liveId, 'transcripts.unwatch', () => transcripts.unwatch(liveId));
    // The bus endpoint, its listener and its token file (P2-E11-03). HERE and
    // not in `releaseHeldPermissions`, deliberately: #271's gap was about things
    // that leave somebody BLOCKED — a parked permission, an unanswered control
    // request — and a bus endpoint holds nobody. A self-exited session keeps its
    // endpoint until the reap runs this path or the app quits, and in the
    // meantime the only thing that could reach it is its own dead child.
    tearDownStep(liveId, 'bus.unregisterSession', () => deps.bus?.unregisterSession(liveId));
    // the next session under this card gets its own list from its own CLI
    tearDownStep(liveId, 'streamCommands.forgetSession', () =>
      streamCommands?.forgetSession(liveId)
    );
    // …and its model (#721). ONE PATH ONLY, unlike `control.forgetSession`
    // four lines down, and that asymmetry is deliberate rather than an
    // oversight: #271's gap was about things that leave someone WAITING — a
    // parked permission, an unanswered control request. This holds a string.
    // A self-exited session keeps its record by design (#187) and the reap runs
    // this path anyway, so nothing leaks; the only reachable consequence is a
    // corpse answering `currentModel` with its last model, which nothing
    // renders because `listModels` says `session-gone` first.
    tearDownStep(liveId, 'streamModel.forgetSession', () => streamModel?.forgetSession(liveId));
    // …and the mode it announced (#1072). A restart is a new live id, so this
    // is also what puts the chip back on the configured mode at the next start.
    tearDownStep(liveId, 'streamMode.forgetSession', () => deps.streamMode?.forgetSession(liveId));
    // …and the credential it reported (issue 1920): a restart is a new live id
    tearDownStep(liveId, 'streamApiKey.forgetSession', () => deps.streamApiKey?.forgetSession(liveId));
    // …and its fast-mode state (issue 1793): a restart is a new live id
    tearDownStep(liveId, 'streamFastMode.forgetSession', () => deps.streamFastMode?.forgetSession(liveId));
    // …and the plan limit it reported, and any continue the user scheduled on
    // it (issue 1607): a closed session is never sent one later
    tearDownStep(liveId, 'streamPlanLimit.forgetSession', () => deps.streamPlanLimit?.forgetSession(liveId));
    tearDownStep(liveId, 'continueAtReset.sessionEnded', () => deps.continueAtReset?.sessionEnded(liveId));
    // …and its background tasks (#1752). The exit path below empties them
    // first; this covers a session closed while its process still runs.
    tearDownStep(liveId, 'streamBackground.forgetSession', () => deps.streamBackground?.forgetSession(liveId));
    tearDownStep(liveId, 'streamWorkers.forgetSession', () => deps.streamWorkers?.forgetSession(liveId));
    // …and its Remote Control (#1782): the process takes the remote session
    // with it, and the badge must go with both.
    tearDownStep(liveId, 'streamRemoteControl.forgetSession', () => deps.streamRemoteControl?.forgetSession(liveId));
    // …and its own Feed blocks (P2-E18-10)
    tearDownStep(liveId, 'streamFeed.forgetSession', () => deps.streamFeed?.forgetSession(liveId));
    // …and anything its controls had in flight (#721; the provider's own
    // channel since #1287). Without this a
    // surface awaiting `list_models` from the session the user just closed
    // waits the full 10s timeout before finding out, and paints "the session
    // did not answer" long after the card went. The timeout stays the backstop
    // for a session that merely goes quiet; this is the fast path for one we
    // know is gone.
    tearDownStep(liveId, 'control.forgetSession', () => manager.forgetControls(liveId));
    // marks the kill intentional BEFORE tearing the process down, mirroring
    // kill(): otherwise onExit could see killRequested=false and report a
    // spurious `crashed` for an ordinary suspend/restart (review nit).
    // The transport teardown lives INSIDE remove() as of P2-E18-02 — this used
    // to call `ptys.remove(liveId)` here, which silently tears down nothing for
    // a session hosted on any transport but the PTY.
    tearDownStep(liveId, 'manager.remove', () => manager.remove(liveId));
    // what it held is free again (#1507)
    tearDownStep(liveId, 'clashes.forget', () => clashes?.forget(liveId));
    tearDownStep(liveId, 'unbindLive', () => unbindLive(liveId));
  };

  /**
   * What we remember per card between AI-label runs (#758) — in memory only.
   *
   * Every field is an optimisation for NOT spending tokens, so losing it on a
   * restart costs one extra label per session at worst. Persisting it would put
   * a value in the workspace file that can silently suppress a feature the
   * owner just switched on, which is a far worse failure than one extra run.
   */
  const aiLabelState = new Map<string, AiLabelState>();

  /**
   * The prompt just went — put something true on the card NOW (#883).
   *
   * The owner's report on v0.8.92: first prompt sent, card still blank. The AI
   * pass is ~14 s away by design and the CLI's own title may never arrive (the
   * five newest transcripts here carry none), so the card could sit empty
   * through the whole first turn. This costs nothing: it is the user's own
   * prompt, cleaned.
   *
   * IT ONLY EVER FILLS A BLANK, which is what keeps three auto sources from
   * fighting. Any label already present — the user's, a CLI title, or an earlier
   * AI one — is left exactly alone, so this can never overwrite something
   * better; it can only replace nothing. The AI pass then supersedes it on the
   * ordinary `nextAutoLabel`/`acceptAiLabel` path.
   *
   * Published through `visibleTaskLabel` for the screen-share switch's sake,
   * the same as the AI path: stored either way, shown only when labels are.
   */
  const noteProvisionalLabel = (liveId: string, text: string): void => {
    const cardId = cardOfLive.get(liveId);
    if (!cardId) return;
    const card = deps.persist.list().find((s) => s.id === cardId);
    if (!card) return;
    if (card.taskLabel) return; // fills a blank, never replaces
    if (labelSourceOf(card) === 'user') return; // belt and braces; a user label is never blank-but-owned
    const label = provisionalLabel(text);
    if (!label) return;
    deps.persist.upsert({ ...card, taskLabel: label, labelSource: 'auto' });
    publishLabel(cardId, visibleTaskLabel({ taskLabel: label, labelSource: 'auto' }, deps.autoLabels()));
  };

  /**
   * A turn just ended on `liveId` — should we ask a model what it is doing now?
   *
   * THE TRIGGER IS THE TURN, NOT A CLOCK. An idle session costs exactly
   * nothing, for ever, with no timer running — which no debounce interval can
   * achieve, because a timer that fires on an idle session has already paid for
   * itself in wakeups. Everything else (has it grown, how long since, is one
   * already out) is `shouldRelabel`, where it can be tested.
   *
   * Fail-open is structural (P6): `runContainedPrompt` never rejects, every
   * outcome here ends in "leave the label alone", and nothing on this path can
   * touch the session it is describing.
   */
  /**
   * A conversation was wiped, rebound, or could not be reopened — so an AUTO
   * label describing it is now a lie (#883, found by `stream-feed.spec`'s
   * `/clear` test; #886 for the third path).
   *
   * Two things go wrong without this, and the second is the worse one:
   *
   *   1. The card keeps describing a conversation the user just cleared.
   *   2. **It can never recover**, because the instant label only ever fills a
   *      BLANK. A stale label from the wiped conversation would sit there
   *      permanently, and the next prompt could not name the card.
   *
   * So the auto label goes and the next prompt names it again. The throttle
   * memory goes with it — it recorded line counts for a transcript that no
   * longer exists, and keeping it would suppress the first AI label of the new
   * conversation.
   *
   * A LABEL THE USER TYPED IS THEIRS AND STAYS. Clearing a conversation is not
   * a request to forget what they called the card.
   *
   * KEYED BY THE CARD, not by a live session (#886). Two of the three callers
   * arrive holding a live id and go through the wrapper below; the third fires
   * at `sessions:create`, where the invalidated conversation has no live
   * session at all — it is the one that could not be started.
   */
  const clearAutoLabel = (cardId: string, why: string): void => {
    const card = deps.persist.list().find((s) => s.id === cardId);
    if (!card?.taskLabel) return;
    if (labelSourceOf(card) === 'user') return;
    deps.persist.upsert({ ...card, taskLabel: undefined, labelSource: 'auto' });
    aiLabelState.delete(cardId);
    publishLabel(cardId, undefined);
    // INSIDE the guards, so the line means a label really went. A caller that
    // logged before calling would announce a drop on every user-labelled card
    // it declined to touch — misleading in exactly the log someone reads while
    // chasing the next label bug.
    log.info('auto label dropped', { cardId, why });
  };

  /** ...by the live session whose conversation was invalidated. */
  const clearAutoLabelOnReset = (liveId: string): void => {
    const cardId = cardOfLive.get(liveId);
    if (!cardId) return;
    clearAutoLabel(cardId, 'the conversation was cleared or rebound');
  };

  /**
   * The AI this live session runs on — the LIVE record's provider, which is
   * what the session actually started on, falling back to the card's. One
   * answer for both the labeler and the name on the excerpt's replies (#1419).
   */
  const labelProviderOf = (liveId: string, card: PersistedSession): string =>
    manager.get(liveId)?.identity.providerId || card.identity.providerId;

  /**
   * The labeler for that AI. `undefined` (no AI labels for it) when that AI
   * offers none, or when asking threw: a broken capability costs the label,
   * nothing else.
   */
  const labelerOf = (
    providerId: string
  ): ((req: OneShotRequest) => Promise<OneShotResult>) | undefined => {
    if (!deps.labelerFor) return undefined;
    try {
      return deps.labelerFor(providerId);
    } catch (err) {
      log.warn('ai label skipped: could not ask the provider for a labeler', {
        providerId,
        error: errorText(err),
      });
      return undefined;
    }
  };

  const maybeAiLabel = (liveId: string): void => {
    if (!deps.labelerFor) return; // a wiring without one simply has no AI labels
    const cardId = cardOfLive.get(liveId);
    if (!cardId) return;
    const card = deps.persist.list().find((s) => s.id === cardId);
    if (!card) return;
    // Asked BEFORE any throttle state is touched, so an AI with no labeler
    // never looks to `shouldRelabel` like a run that is out or just happened.
    const providerId = labelProviderOf(liveId, card);
    const runOneShot = labelerOf(providerId);
    if (!runOneShot) return;

    const snap = transcripts.snapshot(liveId);
    const state = aiLabelState.get(cardId) ?? {};
    const verdict = shouldRelabel({
      // BOTH switches. `aiLabels` is consent to spend; `autoLabels` being off
      // means auto labels are hidden (the screen-share switch), and generating
      // a phrase nobody can see is the one way to waste the owner's
      // subscription outright rather than merely often.
      enabled: deps.aiLabels?.() === true && deps.autoLabels(),
      card,
      lines: snap?.lines ?? 0,
      state,
      now: Date.now(),
    });
    if (!verdict.run) return;

    // ⚠️ ROUTED BY TRANSPORT, exactly as `transcripts:blocks` is. The first cut
    // read `transcripts.blocks()` unconditionally and **the feature never ran
    // once in the shipped configuration**: a stream session's blocks are the
    // stream Feed's, so the watcher hands back an empty list (it derives none of
    // the main conversation, and since #977 it does not keep the subagent blocks
    // either — it hands them over) — while `snapshot.lines` still counts, so
    // `shouldRelabel`
    // happily said "run". Every session ships as `stream` since #873, so the
    // labeler decided to spend, found nothing, and returned one line later.
    // Caught in review; the cadence tests missed it because the harness leaves
    // `transport` at its `pty` default.
    const blocks =
      isStream(liveId) && deps.streamFeed ? deps.streamFeed.blocks(liveId) : transcripts.blocks(liveId);
    // The replies under the AI's OWN name (#1419), from the same provider the
    // labeler was chosen by: a Codex session's excerpt saying `Claude:` would
    // tell the labeler the wrong AI did the work. Latent while Claude is the
    // only AI with a `labels` capability, and fixed before the second one
    // arrives rather than after. Claude's — and an AI nobody can
    // name — stay `Claude:` byte-for-byte; a name lookup that throws costs the
    // name, never the label.
    let aiName: string | undefined;
    try {
      aiName = deps.aiNameFor?.(providerId);
    } catch {
      aiName = undefined;
    }
    const speaker = assistantLabelFor(providerId, aiName);
    const excerpt = buildExcerpt(blocks.map((b) => renderBlockAs(b, speaker)));
    if (!excerpt) {
      // The one branch that used to be silent, and the reason that defect could
      // have shipped: "decided to run, then did nothing" must leave a trace.
      log.debug('ai label skipped: nothing readable in the conversation yet', { cardId, liveId });
      return;
    }

    // Sampled BEFORE the run so the last-writer rule has something to compare
    // against ~14 seconds later, which is plenty of time for the owner to type
    // a label of their own.
    const ownerAtStart = labelSourceOf(card);
    // …and WHICH CONVERSATION this label is about (#1090). A card can be moved
    // to another conversation while the run is out, and a phrase describing the
    // one it left must not land on it — the instant label only fills a blank,
    // so a wrong one written here would stay.
    const conversationAtStart = card.nativeSessionId;
    const startedLines = snap?.lines ?? 0;
    aiLabelState.set(cardId, { lastRunAt: Date.now(), lastLines: startedLines, inFlight: true });

    // A provider's labeler promises never to reject; one that THROWS instead
    // (#1288: it is contributor code now, not one known function) is read as a
    // run that failed to start, so the `.finally` below still clears the
    // in-flight latch and the status listener this runs inside is untouched.
    let run: Promise<OneShotResult>;
    try {
      // `usage: true` (#1880): the run hands back what it spent, as the idle
      // note's does (#1618). The label text is the same answer either way.
      run = runOneShot({ prompt: buildLabelPrompt(excerpt), cwd: card.identity.folder, usage: true });
    } catch (err) {
      run = Promise.resolve({ ok: false, failure: 'spawn-failed', ms: 0, detail: errorText(err) });
    }
    void run
      .then((res) => {
        // COUNTED FIRST, before any of the reasons below to drop the label: a
        // run whose label is thrown away (the card moved, the owner typed one,
        // the card was closed) still spent. A counter that throws costs the
        // count, never the label.
        if (res.ok && res.usage && deps.onSideCallUsage) {
          try {
            deps.onSideCallUsage(res.usage, providerId);
          } catch (err) {
            log.warn('ai label usage could not be counted', { cardId, error: errorText(err) });
          }
        }
        // Re-read the card: the whole point of `acceptAiLabel` is that it may
        // have become the user's while we were waiting.
        const fresh = deps.persist.list().find((s) => s.id === cardId);
        if (!fresh) return;
        if (fresh.nativeSessionId !== conversationAtStart) {
          log.debug('ai label dropped: the card moved to another conversation', { cardId });
          return;
        }
        const label = res.ok ? acceptAiLabel(fresh, res.text, ownerAtStart) : null;
        if (label === null) return;
        deps.persist.upsert({ ...fresh, taskLabel: label, labelSource: 'auto' });
        // ⚠️ THE SCREEN-SHARE SWITCH IS RE-READ HERE, and it has to be. A run
        // takes ~14 seconds; the owner can hit 🏷 inside that window precisely
        // BECAUSE someone started watching, and `setAutoLabels` has already
        // swept every card blank by the time this resolves. Publishing the raw
        // string would push a freshly-generated phrase from their transcript
        // straight back onto the card — the exact case §5.11's switch exists
        // for. STORING it is right (it is an ordinary auto label, and the
        // switch hides rather than deletes); SHOWING it is not ours to decide
        // here, so the answer goes through the same rule every other label
        // does.
        publishLabel(cardId, visibleTaskLabel({ taskLabel: label, labelSource: 'auto' }, deps.autoLabels()));
      })
      .catch((err: unknown) => {
        // `runContainedPrompt` is documented never to reject, so this is the
        // belt on top of the braces: a throw from the persist/publish half must
        // not become an unhandled rejection in Electron main.
        log.warn('ai label failed after the run', { cardId, error: errorText(err) });
      })
      .finally(() => {
        const s = aiLabelState.get(cardId);
        if (s) aiLabelState.set(cardId, { ...s, inFlight: false });
      });
  };

  manager.onStatusChange((change) => {
    send('sessions:status', change);
    deps.feed.ingest(change);
    // A finished turn is the one moment the work has demonstrably moved on
    // (#758). `done` is `transition()`'s answer to both stream `result` and the
    // `Stop` hook, so this fires once per real turn on either transport.
    //
    // ...unless the turn was the app's own request for a handoff (#1126): then
    // nothing moved on but a summary being written, and a label generated from
    // it would rename the card "Writing a handoff". Asked on every `done`, so
    // the answer is consumed even when labels are off.
    if (change.to === 'done' && deps.handoffTurnEnded?.(change.sessionId) !== true) {
      maybeAiLabel(change.sessionId);
    }
    // A DISPATCHED session finishing is the round-trip (P2-E13-05). Same signal
    // as the label above and for the same reason — `done` is `transition()`'s
    // answer to both the stream `result` and the `Stop` hook — and `completed`
    // spends the link, so a reviewer the user later types at does not raise a
    // second "your review is ready" on every turn.
    if (change.to === 'done' || change.to === 'crashed') {
      deps.dispatchResults?.completed(change.sessionId, change.to === 'crashed' ? 'ended' : 'done');
    }
    // A started session's turn ending, or its starter becoming ready (#1800).
    // Never throws (its own contract); the `?.` is the unit harness.
    deps.startedSessions?.statusChanged(change.sessionId, change.to);
    // A turn is running, so a transcript exists or is about to (P2-E15-10).
    // This is the ONLY honest "a conversation started" signal available: the
    // watcher sees hook traffic from `SessionStart` at launch too, and a
    // session that has merely been spawned has no transcript by design — so
    // taking evidence from hook traffic alone would put every un-prompted card
    // into a failure state 45 seconds after it opened.
    if (change.to === 'working') transcripts.noteConversationStarted(change.sessionId);
  });
  // one event per session, latest state wins (Dan 2026-07-22) — push the
  // whole list on ANY change (adds, replacements, and pure removals)
  deps.feed.onEvent(() => send('events:changed', deps.feed.list()));
  // A session's death is the last honest moment to answer anything it left the
  // user holding (#271). The release comes FIRST and cannot throw — every step
  // inside it is isolated — so the `sessions:exited` push behind it is
  // unconditional, and neither half can cost the other.
  //
  // The order is not arbitrary. `permissionResolved` is what takes the approval
  // bar down and `sessions:exited` is what raises the "Session ended" overlay,
  // so releasing first means the bar is already gone when the overlay lands.
  // The reverse would paint an approval bar onto an ended card for a frame.
  //
  // 'session exited' rather than `tearDownLive`'s 'session closed': the two are
  // different events and the log is where the difference is read. On THIS path
  // nothing downstream ever sees the string — a dead session's transport
  // refuses the write — which is the point: there is nobody left to answer, so
  // the hold must go.
  //
  // NOT the whole teardown. See `releaseHeldPermissions`: an exited session
  // keeps its record, its binding and its row in the feed, and the reap in
  // `sessions:create` decides what becomes of the corpse.
  //
  // Its transcript WATCH is the one thing that now hears about the death
  // directly (#200). It is not torn down either — the crashed card still reads
  // its Feed backlog and its binding state out of it — but it stops being a
  // watch: `noteSessionExited` drains what is left, finishes any hunt already
  // in progress, and then freezes, so a card left sitting on a crashed session
  // is no longer scanning `~/.claude/projects` ten times a second on behalf of
  // a process that will never write again. A one-way latch, so the reap
  // unwatching this same session later is safe in either order.
  //
  // It goes BEFORE the push, and through `tearDownStep`, for the two halves of
  // the same rule the release above obeys. Before: the drain inside it is what
  // puts the crashed turn's last words in the Feed, and `sessions:exited` is
  // what raises the overlay over them. Isolated: everything ahead of that push
  // has to be unable to cost it — and the inverse is just as bad, since a throw
  // out of `send` would leave this watch polling for the life of the process,
  // which is the entire defect #200 exists to remove.
  manager.onSessionExit((e) => {
    releaseHeldPermissions(e.sessionId, 'session exited');
    // ...and the same release for the control channel (#721). A SELF-exit — a
    // CLI that crashed or was killed from outside — reaches no `tearDownLive`
    // at all, which is exactly the gap #271 found for held permissions and the
    // reason `releaseHeldPermissions` is on this line above. Without it, a
    // surface awaiting `list_models` from a session we WATCHED DIE still waits
    // the full 10-second timeout and then reports "the session did not answer".
    tearDownStep(e.sessionId, 'control.forgetSession', () => manager.forgetControls(e.sessionId));
    tearDownStep(e.sessionId, 'transcripts.noteSessionExited', () =>
      transcripts.noteSessionExited(e.sessionId)
    );
    send('sessions:exited', withRefusedExtraArgDropped(e));
  });
  /**
   * Claude Code refused one of the person's own options at start (issue 1651).
   * When it was one of the CARD's own (chosen in the new-session dialog), take
   * it out of the card, so Restart starts without it: nothing else on screen
   * can edit a card's own options, and a card that fails the same way on every
   * Restart is the opposite of fail-open. One from the SETTING is left alone:
   * the card says where to take it out, and changing the setting behind the
   * person's back would change every later session too. Guarded: a failure
   * here costs only the tidy-up, never the push.
   */
  const withRefusedExtraArgDropped = (e: SessionExitWire): SessionExitWire => {
    if (!e.refusedExtraArg) return e;
    try {
      const cardId = cardOfLive.get(e.sessionId);
      const card = cardId ? deps.persist.list().find((c) => c.id === cardId) : undefined;
      const own = card?.claudeExtraArgs;
      if (!card || !Array.isArray(own) || !own.includes(e.refusedExtraArg)) return e;
      deps.persist.upsert({ ...card, claudeExtraArgs: own.filter((l) => l !== e.refusedExtraArg) });
      log.info('took an option Claude Code refused out of the card', { cardId, option: e.refusedExtraArg });
      return { ...e, refusedExtraArgDropped: true };
    } catch (err) {
      log.warn('could not take the refused option out of the card', { error: errorText(err) });
      return e;
    }
  };
  // Which model a session is running, pushed the moment it moves (#746).
  //
  // The footer used to read this off the usage snapshot's `model`, which is the
  // transcript's last-seen `message.model` — a COST input, and one that cannot
  // change until the next assistant reply lands. So switching model left the
  // footer showing the old one until the session next replied, and a control
  // whose effect is invisible reads as a control that did nothing.
  //
  // `StreamModel` only emits on a real change (see its `set`), so this is not a
  // per-turn firehose despite `system:init` arriving every turn.
  streamModel?.onChange((sessionId, model) => send('sessions:model', { sessionId, model }));
  deps.streamMode?.onChange((sessionId, mode) => send('sessions:mode', { sessionId, mode }));
  deps.streamApiKey?.onChange((sessionId, source) => send('sessions:apiKeySource', { sessionId, source }));
  deps.streamFastMode?.onChange((sessionId, state) => send('sessions:fastMode', { sessionId, state }));
  // The plan's usage limit (issue 1607), on a change only, and the user's
  // scheduled continue whenever it starts, moves or ends.
  deps.streamPlanLimit?.onChange((sessionId, report) => send('sessions:planLimit', { sessionId, report }));
  deps.continueAtReset?.onChange((change) => send('sessions:continueAtReset', change));
  // What a session has running in the background (#1752), keyed by CARD: the
  // window's surfaces all ask by card. A session with no card (it never had
  // one, or it was unbound first) has no surface to tell.
  deps.streamBackground?.onChange((sessionId, tasks) => {
    const cardId = cardOfLive.get(sessionId);
    if (!cardId) return;
    const change: BackgroundTasksChange = { cardId, tasks };
    send('sessions:background', change);
  });
  // The CLI's background tasks run inside its process: when it exits, they
  // are gone, and nothing else would ever say so ("nothing is emitted at
  // startup", in the CLI's own words, so the next process starts empty).
  manager.onSessionExit((e) => deps.streamBackground?.forgetSession(e.sessionId));
  // The workers a session started (#1776), keyed by CARD like the background
  // list. They run inside the session's process too, so they go when it does.
  deps.streamWorkers?.onChange((sessionId, workers) => {
    const cardId = cardOfLive.get(sessionId);
    if (!cardId) return;
    const change: SessionWorkersChange = { cardId, workers };
    send('sessions:workers', change);
  });
  manager.onSessionExit((e) => deps.streamWorkers?.forgetSession(e.sessionId));
  // The worktrees each card's session made (issue 1884): its own successful
  // `git worktree add`, or a `start_session` that built one. Kept by CARD, so
  // a session that stopped is still the one that made it; the project card
  // matches them to its worktrees and names the maker on an empty box.
  const pushClaims = (cardId: string, claims: WorktreeClaim[]): void => {
    const change: WorktreeClaimsChange = { cardId, claims };
    send('sessions:worktreeClaims', change);
  };
  manager.onEngineEvent((liveId, ev) => {
    if (ev.type !== 'worktree-made') return;
    const cardId = cardOfLive.get(liveId);
    if (!cardId) return;
    // what a relative path in the command is read against: where it ran
    const claims = worktreeClaims.add(cardId, { path: ev.path, cwd: liveWorkFolder(liveId) });
    log.info('a session made a worktree', { cardId, by: 'git' });
    pushClaims(cardId, claims);
  });
  // ...and a `start_session` build, from main's own start path (issue 1901):
  // claimed when it is answered "building", taken back if it made nothing
  deps.startedSessions?.onBuildClaim?.((b) => {
    if (b.made) {
      log.info('a session made a worktree', { cardId: b.cardId, by: 'start_session' });
      pushClaims(b.cardId, worktreeClaims.add(b.cardId, { branch: b.branch }));
      return;
    }
    const claims = worktreeClaims.dropBranch(b.cardId, b.branch);
    if (claims) pushClaims(b.cardId, claims);
  });
  manager.onSessionExit((e) => deps.startedSessions?.ended(e.sessionId));
  // The AI's suggested next prompt (#1635), keyed by LIVE id like the mode:
  // the composer that shows it holds the live id, and a restarted session is a
  // new id, so the old guess cannot follow it. `null` = it went.
  deps.streamSuggestions?.onChange((sessionId, text) =>
    send('sessions:promptSuggestion', { sessionId, text })
  );
  // Remote Control (#1782), keyed by CARD like the background list. The exit
  // takes it off: the CLI ends the remote session with its process (we never
  // send `keep_session_on_exit`), and nothing is remembered for the restart.
  deps.streamRemoteControl?.onChange((sessionId, view) => {
    const cardId = cardOfLive.get(sessionId);
    if (!cardId) return;
    const change: RemoteControlChange = { cardId, view };
    send('sessions:remoteControl', change);
  });
  manager.onSessionExit((e) => deps.streamRemoteControl?.forgetSession(e.sessionId));
  // The name a session is sent under when nobody typed one, made anew each time.
  const phoneNameOf = (liveId: string): string => {
    const cardId = cardOfLive.get(liveId);
    return (
      remoteControlName(cardId && deps.phoneName?.(cardId)) ??
      remoteControlName(cardFor(liveId)?.identity.title ?? manager.get(liveId)?.identity.title) ??
      'switchboard'
    );
  };
  // Remote Control by the setting (#1847, `remote-control-auto.ts`): each
  // session, as it starts, through the same store the click uses.
  // `SWITCHBOARD_NO_AUTO_REMOTE_CONTROL` is the e2e fixture's: hundreds of
  // specs start sessions, and a phone badge on every one is not what they test.
  const remoteControlAuto = new RemoteControlAuto({
    wanted: () => !process.env.SWITCHBOARD_NO_AUTO_REMOTE_CONTROL && deps.remoteControlAuto?.on() === true,
    supports: (liveId) => manager.controlsOf(liveId)?.has.includes('remoteControl') === true,
    nameOf: phoneNameOf,
    isOn: (liveId) => deps.streamRemoteControl?.viewFor(liveId).state != null,
    turnOn: async (liveId, name) =>
      deps.streamRemoteControl?.set(liveId, true, name, (on, n) => manager.setRemoteControl(liveId, on, n)),
    log,
  });
  manager.onEngineEvent((sessionId, ev) => remoteControlAuto.ingest(sessionId, ev));
  manager.onSessionExit((e) => remoteControlAuto.forget(e.sessionId));

  // ── Usage, per AI (#1288) ─────────────────────────────────────────────────
  //
  // Which AI a live session is on, asked of the LIVE record: that is the
  // provider it actually started on. `undefined` for a session we no longer
  // know, and for a lookup that threw — both read as "declares nothing".
  const capsOfLive = (liveId: string): ProviderCapabilities | undefined => {
    const providerId = manager.get(liveId)?.identity.providerId;
    if (!providerId) return undefined;
    return safeCapabilities(providerId);
  };
  /** `capabilitiesOf`, fail-open and said out loud. */
  function safeCapabilities(providerId: string): ProviderCapabilities | undefined {
    try {
      return deps.capabilitiesOf(providerId);
    } catch (err) {
      log.warn('usage: could not ask the provider what it declares; showing no price', {
        providerId,
        error: errorText(err),
      });
      return undefined;
    }
  }
  const priceOfLive = (
    liveId: string,
    usage: UsageReport['usage'],
    model: string | undefined
  ): number | undefined =>
    priceUsage(capsOfLive(liveId), usage, model, (msg, meta) =>
      log.warn(msg, { sessionId: liveId, ...meta })
    );
  /**
   * The cards' persisted totals, priced the same way, for the two replies that
   * hand a card its stored usage (`priorUsage`). Priced by the CARD's provider:
   * there is no live session to ask yet.
   */
  const priceOfCard = (card: PersistedSession | undefined): number | undefined => {
    if (!card?.usage) return undefined;
    return priceUsage(safeCapabilities(card.identity.providerId), card.usage, card.model, (msg, meta) =>
      log.warn(msg, { cardId: card.id, ...meta })
    );
  };
  // An AI that reports usage per turn instead of writing a transcript we read
  // (the `usage` engine event). ONE PATH PER PROVIDER: a provider that declares
  // `transcripts` is counted by the transcript ledger above, so its usage
  // events, if any, are not added a second time here.
  const eventUsage = new EventUsageLedger();
  // A session that has EXITED keeps its last total; a frame still draining
  // after the exit must not start a fresh count from zero and push a smaller
  // number over the real one (found in review). Ids are never reused.
  const usageEnded = new Set<string>();
  /** One event-counted session's totals as a `sessions:usage` report, priced. */
  const eventReport = (
    sessionId: string,
    caps: ProviderCapabilities | undefined,
    totals: EventUsage
  ): UsageReport => {
    const estimateUsd = priceUsage(caps, totals.usage, totals.model, (msg, meta) =>
      log.warn(msg, { sessionId, ...meta })
    );
    return {
      sessionId,
      usage: totals.usage,
      ...(totals.model ? { model: totals.model } : {}),
      ...(estimateUsd !== undefined ? { estimateUsd } : {}),
      ...(totals.limits ? { limits: totals.limits } : {}),
    };
  };
  manager.onEngineEvent((sessionId, ev) => {
    if (ev.type !== 'usage' || usageEnded.has(sessionId)) return;
    const caps = capsOfLive(sessionId);
    if (caps?.transcripts) return;
    send('sessions:usage', eventReport(sessionId, caps, eventUsage.absorb(sessionId, ev)));
  });
  manager.onSessionExit((e) => {
    usageEnded.add(e.sessionId);
    eventUsage.forget(e.sessionId);
  });

  transcripts.onUpdate((snap) => {
    // THE PRICE IS THE PROVIDER'S, worked out here and handed over (#1288). The
    // renderer used to price every session off one table and charge an unknown
    // model at Sonnet's rate; `estimateUsd` absent now means "no price".
    const estimateUsd = priceOfLive(snap.sessionId, snap.usage, snap.model);
    // A session that has EXITED is out of the window's total (it pruned the
    // id on the exit, and the load-time pull below leaves it out), but its
    // transcript can still move: the CLI writes its cost line AS it exits, and
    // that drain lands after the exit (#1916). The push still goes, for the
    // card and the binding panel, marked `ended` so the total leaves it out.
    // Not persisted differently: the card keeps the final figure either way.
    const ended = usageEnded.has(snap.sessionId);
    send('sessions:usage', {
      ...snap,
      ...(estimateUsd !== undefined ? { estimateUsd } : {}),
      ...(ended ? { ended: true as const } : {}),
    });
    // A snapshot that has ingested nothing has nothing to SAY about usage, and
    // since P2-E15-10 these fire on binding transitions too — including the
    // zeroed snapshot a /clear or a corrected mis-bind installs before the
    // replay rebuilds the totals. Persisting that would wipe a resumed card's
    // stored figures and blank the usage strip (the totals come back on the
    // next drain, but the stored ones would already be gone).
    if (snap.lines === 0) return;
    // persist usage per card so the number survives a resume/restart
    const cardId = cardOfLive.get(snap.sessionId);
    if (!cardId) return;
    const prior = deps.persist.list().find((s) => s.id === cardId);
    if (!prior) return;
    // keep the last real model if this snapshot hasn't seen a model line yet
    //
    // `cliCost` is taken STRAIGHT FROM THE SNAPSHOT — deliberately NOT
    // `snap.cliCost ?? prior.cliCost`, which is the obvious-looking form and is
    // wrong (#787). The CLI writes a `cost-state` line on `/clear` too, for the
    // conversation being thrown away. Falling back to `prior` would pin that
    // dead conversation's dollar figure to the card while a brand-new one ran
    // underneath it — beside token totals that had correctly reset to zero.
    //
    // Plain assignment is self-maintaining instead, and deliberately tracks the
    // snapshot in BOTH directions: `cliCost` lives on the snapshot, so a later
    // drain of the same conversation still carries it, a `/clear` reset clears
    // it exactly when the conversation it described ended — and a RESUME that
    // spends again clears it too (`watcher.ts` retires the figure on the next
    // usage-bearing line). A `?? prior.cliCost` would defeat all three.
    const next: PersistedSession = {
      ...prior,
      usage: snap.usage,
      model: snap.model ?? prior.model,
      cliCost: snap.cliCost,
    };
    // ...and the CLI's own conversation title fills a blank label (P2-E7-06).
    // ONE upsert, not two: a second `{...prior, taskLabel}` would be built from
    // the same `prior` and would put the usage totals back to what they were
    // before the line that triggered this.
    //
    // `null` on nearly every call — see `nextAutoLabel` for the four ways — and
    // that is what makes "repeat titles cost nothing" true rather than hoped
    // for: the CLI re-emits its settled title every turn, and every one of those
    // lands here.
    const label = nextAutoLabel(prior, snap.title, deps.autoLabels());
    if (label !== null) {
      next.taskLabel = label;
      next.labelSource = 'auto';
    }
    deps.persist.upsert(next);
    if (label !== null) publishLabel(cardId, label);
  });

  // Every live session's usage as it stands (#1897): the pull a window makes
  // when it LOADS. Both paths above only PUSH, and only when something new is
  // counted, so a reloaded window had an empty total until each session spent
  // again (measured: the bar showed nothing for 8 s after a reload, with the
  // session idle). The same report each push would carry, by the same rule —
  // one path per provider: the event ledger for an AI that reports usage per
  // turn, else the transcript snapshot. Plan-limit windows ride on the event
  // reports, so they come back with them. A session that exited is left out,
  // as the window drops it from the total on the exit.
  //
  // `cliCost` beside the report, as the transcript push carries it: the CLI's
  // own figure, which the total prefers to our estimate (#787).
  broker.handle('sessions:usageAll', (): Array<UsageReport & { cliCost?: CliCost; promptCache?: PromptCacheFact }> => {
    const out: Array<UsageReport & { cliCost?: CliCost; promptCache?: PromptCacheFact }> = [];
    for (const rec of manager.list()) {
      const sessionId = rec.id;
      if (usageEnded.has(sessionId)) continue;
      const caps = capsOfLive(sessionId);
      const totals = caps?.transcripts ? undefined : eventUsage.current(sessionId);
      if (totals) {
        out.push(eventReport(sessionId, caps, totals));
        continue;
      }
      const snap = transcripts.snapshot(sessionId);
      // A watched session that has counted nothing yet has nothing to say:
      // its snapshot is all zeroes until the first usage line
      if (!snap?.usage || (isZeroUsage(snap.usage) && !snap.cliCost)) continue;
      const estimateUsd = priceOfLive(sessionId, snap.usage, snap.model);
      out.push({
        sessionId,
        usage: snap.usage,
        ...(snap.model ? { model: snap.model } : {}),
        ...(snap.cliCost ? { cliCost: snap.cliCost } : {}),
        // the card's cache countdown after a reload (#1613), as the push carries it
        ...(snap.promptCache ? { promptCache: snap.promptCache } : {}),
        ...(estimateUsd !== undefined ? { estimateUsd } : {}),
      });
    }
    return out;
  });

  broker.handle('events:list', () => deps.feed.list());
  // "Done." relaxes to "Ready" once the user looks at the session (Dan #4)
  broker.handle('events:ack', (_e, sessionId: string) => {
    if (typeof sessionId === 'string') deps.feed.acknowledge(sessionId);
  });
  // "Mark as seen" on a crash, a loop or a returned review (issue 2334), and
  // "Got it" on the notice a card draws for the last two. BY EVENT ID, both: a
  // session can own more than one row, and the feed refuses an approval or a
  // question, which leaves only when it is answered.
  broker.handle('events:seen', (_e, eventId: unknown) => {
    if (typeof eventId === 'number') deps.feed.markSeen(eventId);
  });
  broker.handle('events:dismiss', (_e, eventId: unknown) => {
    if (typeof eventId === 'number') deps.feed.dismiss(eventId);
  });

  // In-flight permissions: stream requests to the renderer, take decisions back.
  // Card id rides along so the UI can find its panel.
  //
  // ONE CHANNEL SINCE #952. This block was doubled — the hook listener's three
  // subscriptions, then the stream router's identical half from P2-E18-07 — with
  // the standing requirement that the renderer must not have to know which
  // channel carried a request, because the user is answering the same question
  // either way. The hook half is gone with the PTY transport and the shape it was
  // holding up is now simply the shape.
  //
  // …and the router asks US, before it holds anything, whether that stamp is
  // going to exist (#333). The line below is the whole of the routing problem:
  // `cardId` is what every mounted card filters on, so a session with no
  // binding produces a push nothing can match — held, badged
  // `needs-permission`, and shown to nobody until the 300s deadline declined it
  // on the user's behalf. The probe lets the router decline it AT ONCE, with a
  // reason that says which of the fail-open cases this was.
  //
  // Wired here rather than in `main/index.ts` because `cardOfLive` is this
  // function's own state — see `setAnswerSurfaceProbe` for why a late-bound
  // `let` in `index.ts` was the wrong shape. `has`, not `get(...) !== undefined`:
  // the same map, asked the question it is actually being asked.
  streamPermissions?.setAnswerSurfaceProbe((liveSessionId) => cardOfLive.has(liveSessionId));
  streamPermissions?.onPermissionRequest((r) =>
    send('sessions:permissionRequest', { ...r, cardId: cardOfLive.get(r.sessionId) })
  );
  streamPermissions?.onPermissionResolved((requestId) =>
    send('sessions:permissionResolved', { requestId })
  );
  // replay for a (re)mounting renderer — a missed push must not park the CLI
  broker.handle('sessions:pendingPermissions', () =>
    (streamPermissions?.pendingRequests() ?? []).map((r) => ({
      ...r,
      cardId: cardOfLive.get(r.sessionId),
    }))
  );
  /**
   * **The** decision path (P2-E14-04). Named and hoisted out of the channel
   * handler because it now has more than one caller: the renderer's four
   * surfaces come through `sessions:decidePermission` below, and the OS toast's
   * Allow/Deny buttons come through `SessionIpcHandle.decidePermission` — from
   * the main process, with no window in the loop at all. A toast that reached
   * the routers itself would be a second opinion about what "allow" means.
   */
  const decidePermission = (
    requestId: string,
    decision: string,
    reason?: string,
    updatedInput?: unknown
  ): boolean => {
    if (typeof requestId !== 'string' || (decision !== 'allow' && decision !== 'deny')) return false;
    // ⚠️ THE CAP MOVED (#973). This line was `reason.slice(0, 500)` — the only
    // bound on the objection text in the app, applied in a channel handler, with
    // its number written nowhere the router or the renderer could read it. It is
    // `StreamPermissions.sanitizeDenialReason` now, beside `sanitizeUpdatedInput`
    // and keyed off `MAX_DENIAL_REASON_CHARS`, which the renderer's field also
    // reads for its `maxLength`. Vetting untrusted text belongs with the code
    // that builds the payload out of it, not with the code that forwards it.
    //
    // What stays here is the type guard, because this function has a caller with
    // no bridge in front of it (the OS toast, from main) and `decision` is
    // validated on the same line for the same reason.
    // ONE ROUTER SINCE #952. This was `hooks.decide(...) || streamPermissions?.
    // decide(...)`, falling through rather than branching on the id's prefix
    // (`stream:<sessionId>:<native>`) — deliberately, because the prefix is an
    // implementation detail of the stream router and asking the routers who owns a
    // request cannot go stale the way a string test would. With one router the
    // question does not arise.
    //
    // `updatedInput` was already stream-only: it is how an `AskUserQuestion`
    // answer travels (#563), and there was no hook equivalent because the hook
    // path never held that tool.
    const delivered = streamPermissions?.decide(requestId, decision, reason, updatedInput) ?? false;
    // A DECISION THAT LANDED ON NOTHING (#570). The router answers false for a
    // request it is not holding, and until #570 that was SILENT — so an answer
    // the user watched themselves give could vanish leaving no trace anywhere,
    // which is exactly what happened: the owner reported an answered question
    // coming back "denied", and a log that had recorded every other thing about
    // that request could not say whether his click failed to arrive or arrived
    // after something else had already resolved it.
    //
    // It is not necessarily a bug — a toast pressed after the bar was answered
    // lands here too, and that is ordinary. It is always worth a line.
    if (!delivered) {
      log.warn('a decision arrived for a request nobody is holding', { requestId, decision });
    }
    return delivered;
  };
  broker.handle('sessions:decidePermission',
    (_e, requestId: string, decision: string, reason?: string, updatedInput?: unknown) =>
      decidePermission(requestId, decision, reason, updatedInput)
  );
  /**
   * The oldest request this LIVE session is still holding, or null (E14-04).
   *
   * FIFO, because that is what the approval bar answers: its buttons act on
   * `cardQueue[0]`. A toast that answered the newest request while the bar
   * answered the oldest would make the two surfaces disagree about which question
   * is on screen — and the user would have no way to tell. That was a FIFO across
   * BOTH routers until #952; it is one list now, and the ordering requirement is
   * unchanged.
   */
  const pendingPermissionFor = (liveSessionId: string): PermissionRequest | null =>
    (streamPermissions?.pendingRequests() ?? []).find((r) => r.sessionId === liveSessionId) ??
    null;
  // Submit a prompt on the session's own transport (P2-E18-08a). Returns
  // false for a PTY session, whose composer route is a bracketed paste and a
  // delayed CR — a genuinely different operation. The renderer tries this
  // first and falls back, which is how it stays transport-ignorant until
  // P2-E18-08b gives the user the choice.
  //
  // `attachments` (P2-E10-09/10) are validated HERE and not only in the renderer: this
  // is the boundary where a base64 string becomes a line on the CLI's stdin,
  // and the media type, the count and the encoding are all main's to enforce
  // rather than to trust. A payload that fails the check is refused OUTRIGHT
  // (false), never downgraded to a text-only send — "what's wrong with this
  // screenshot?" with the screenshot quietly removed is worse than a prompt
  // that visibly did not go.
  broker.handle('sessions:submitPrompt', (_e, sessionId: string, text: string, attachments?: unknown, unattended?: unknown) => {
    if (typeof sessionId !== 'string' || typeof text !== 'string') return false;
    // A CEILING ON THE WORDS (#499). The composer checks the same number and
    // says why; this is the check that holds when the caller is not the
    // composer. Refused whole, never cut: see `MAX_PROMPT_CHARS`.
    if (isPromptTooLong(text)) {
      log.warn('sessions:submitPrompt refused: the prompt text is too long', {
        sessionId,
        length: text.length,
      });
      return false;
    }
    const clean = sanitizePromptAttachments(attachments);
    if (clean === null) return false;
    // read before it goes: sending it starts a turn
    const during = isMidTurn(manager.get(sessionId)?.status);
    const sent = manager.submitPrompt(sessionId, text, clean);
    // The note about a file the user changed (issue 2108), sent by itself: neither
    // what the session is about, nor a sign that somebody is at it.
    if (unattended === true) return sent;
    // Only once the prompt actually WENT (#883). `submitPrompt` answers false
    // for a refused send and for a PTY session, whose prompt does not travel
    // this way at all — labelling either would describe work nobody started.
    if (sent) noteProvisionalLabel(sessionId, text);
    const card = sent ? cardOfLive.get(sessionId) : undefined;
    // `/clear` and `/compact` tidy a conversation: nobody asked it for anything
    if (card && !/^\/(clear|compact)(\s|$)/.test(text)) {
      const session = siblingSenderId(text);
      deps.onUserPrompt?.(card, session === null ? 'user' : { session }, during);
    }
    // ⚠️ AND A TYPED PROMPT MEANS SOMEBODY IS WATCHING (P2-E13-03). Every other caller
    // of this channel is a HUMAN GESTURE aimed at this card: the composer's Enter, and
    // the ⋯ menu's / composer row's `/clear` and `/compact` through
    // `sendSessionCommand`. (An earlier version of this note said "the composer's
    // Enter and nothing else", which review corrected — the behaviour is the same for
    // all three, but the claim was not a fact.)
    //
    // THE LOAD-BEARING CONTRAST is what does NOT come through here: `delivery.ts`'s
    // automatic sibling send reaches `SessionManager.submitPrompt` directly, and an
    // auto-accepted message is precisely a session running with nobody there. So a
    // session dispatched by a button and then taken over by a person stops being
    // unattended, and its `ExitPlanMode` stops being auto-denied — see
    // `clearDispatched`.
    //
    // Unconditional on `sent`, deliberately — a person typed either way, and the
    // one thing that must not happen is a human sitting in front of a session still
    // being told nobody is.
    deps.streamPermissions?.clearDispatched(sessionId);
    return sent;
  });
  // Interrupt the running turn (#154). Returns false for a PTY session, whose
  // interrupt is an Esc keystroke — the renderer falls back, exactly as it does
  // for submitPrompt, and so never has to know which transport it is on.
  broker.handle('sessions:interrupt', (_e, sessionId: string) => {
    if (typeof sessionId !== 'string') return false;
    return manager.interrupt(sessionId);
  });
  // ── The control channel's two verbs (#721) ─────────────────────────────────
  //
  // Both answer a VERDICT rather than a boolean, and that is the difference
  // from `interrupt` directly above. Interrupt is fire-and-forget, so "did the
  // transport take it" is the whole answer. These wait for the CLI, so the
  // surface has four distinguishable outcomes to render — it worked, the CLI
  // refused it and said why, this session has no control channel (a PTY), or
  // nobody answered — and collapsing those to a boolean is what left #714's
  // reconnect saying "restart the session" for want of a reason to show.
  //
  // Nothing here is trusted from the renderer: `sessionId` is type-checked, and
  // the model id is validated inside `setModelRequest` before it can reach the
  // wire (a missing one is a measured silent no-op at the CLI).
  /** #1809: the session manager, as `applyStartSettings` needs it */
  const startSettingsControls: StartSettingsControls = {
    setModel: (liveId, model) => manager.setModel(liveId, model),
    setEffort: (liveId, level) => manager.setEffort(liveId, level),
    modelSet: (liveId, model) => streamModel?.noteSet(liveId, model),
    // the card's effort chip may already have read the old level; a level that
    // took goes with its card, which keeps it like a hand-picked one (issue 1860)
    effortTried: (liveId, took) => {
      const cardId = took ? cardOfLive.get(liveId) : undefined;
      send('sessions:effortSet', { sessionId: liveId, ...(cardId && took ? { cardId, level: took } : {}) });
    },
  };
  broker.handle('sessions:listModels', (_e, sessionId: string) => {
    if (typeof sessionId !== 'string') {
      return { ok: false, reason: 'invalid', message: 'no session' } satisfies ControlVerdict;
    }
    return manager.listModels(sessionId);
  });
  broker.handle('sessions:setModel', async (_e, sessionId: string, model: unknown) => {
    if (typeof sessionId !== 'string') {
      return { ok: false, reason: 'invalid', message: 'no session' } satisfies ControlVerdict;
    }
    const verdict = await manager.setModel(sessionId, model);
    // OPTIMISTIC, and only on a success the CLI actually gave us. The next
    // `system:init` carries the authoritative value, but that is a whole TURN
    // away — and a picker whose tick only moved when the user next sent a
    // prompt reads as a control that did nothing. `set_model` was verified by
    // effect against the real CLI, so this anticipates a value measured to be
    // coming rather than inventing one.
    if (verdict.ok && typeof model === 'string') streamModel?.noteSet(sessionId, model.trim());
    return verdict;
  });
  // How hard the model thinks (#1115). The same two-channel shape as the
  // model: one read, one write, both answering a verdict so the four ways
  // of not getting an answer stay distinguishable. The level is validated
  // in `setEffortRequest` before the wire AND verified by effect after it
  // (`SessionManager.setEffort`), because the CLI says `success` to a level
  // it does not know.
  broker.handle('sessions:effort', async (_e, sessionId: string) => {
    if (typeof sessionId !== 'string') {
      return { ok: false, reason: 'invalid', message: 'no session' } satisfies ControlVerdict;
    }
    const verdict = await manager.effort(sessionId);
    // THE SAME ANSWER SAYS WHICH MODEL (#1174). A card asks this once when it
    // appears, so a fresh card's model button can say the model straight away
    // instead of "model?" until the first reply. `seed` only fills a gap: an
    // init, or a model we set ourselves, is never overwritten by it.
    if (verdict.ok && typeof verdict.response.model === 'string') {
      streamModel?.seed(sessionId, verdict.response.model);
    }
    return verdict;
  });
  broker.handle('sessions:setEffort', (_e, sessionId: string, level: unknown) => {
    if (typeof sessionId !== 'string') {
      return { ok: false, reason: 'invalid', message: 'no session' } satisfies ControlVerdict;
    }
    return manager.setEffort(sessionId, level);
  });
  // How full the context window is (#715). The same read-only shape as
  // `sessions:effort`. The manager hands back the numbers and, since #1739, the
  // instruction files the CLI reported loading, which the viewer may then open.
  broker.handle('sessions:contextUsage', async (_e, sessionId: string) => {
    if (typeof sessionId !== 'string') {
      return { ok: false, reason: 'invalid', message: 'no session' } satisfies ControlVerdict;
    }
    const verdict = await manager.contextUsage(sessionId);
    // FAIL OPEN: a grant that throws costs the click, never the meter
    try {
      const files: unknown = verdict.ok ? verdict.response.instructionFiles : undefined;
      if (Array.isArray(files) && files.length > 0) {
        const paths = (files as Partial<InstructionFile>[])
          .map((f) => f?.path)
          .filter((p): p is string => typeof p === 'string');
        deps.grantInstructionFiles?.(paths);
      }
    } catch {
      /* the list is still shown; the viewer refuses what it was not granted */
    }
    return verdict;
  });
  /**
   * Which model this session is running, or `null` for "it has not said yet".
   *
   * NULL IS A REAL ANSWER. Until a session has replied, the only thing that
   * can have said its model is the read `sessions:effort` makes when its card
   * appears (#1174). If that got no answer, or the CLI is one that does not
   * say, nothing is known. The renderer must render that as "not known yet",
   * never as a default: see `stream-model.ts`.
   */
  broker.handle('sessions:currentModel', (_e, sessionId: string) => {
    if (typeof sessionId !== 'string') return null;
    return streamModel?.modelFor(sessionId) ?? null;
  });
  /**
   * The mode a session last SAID it is in, or `null` (#1072).
   *
   * Null means the CLI has announced nothing, and the caller shows the mode
   * the session was started at — see `stream-mode.ts`. A pull as well as the
   * `sessions:mode` push, for the reason `currentModel` is: a card that mounts
   * mid-session missed the announcement.
   */
  broker.handle('sessions:currentMode', (_e, sessionId: string) => {
    if (typeof sessionId !== 'string') return null;
    return deps.streamMode?.modeFor(sessionId) ?? null;
  });
  /**
   * Where the credential this session bills came from, as the CLI last said
   * (issue 1920), or `null` when it has said nothing. The pull for a card that
   * mounts after the `sessions:apiKeySource` push went out: a reloaded window,
   * a popout. The CLI's own word; the renderer decides what it shows.
   */
  broker.handle('sessions:currentApiKeySource', (_e, sessionId: unknown): string | null => {
    if (typeof sessionId !== 'string') return null;
    return deps.streamApiKey?.sourceFor(sessionId) ?? null;
  });
  /**
   * Whether fast mode serves this session, as the CLI last said (issue 1793):
   * `on`, `cooldown` or `off` in its own word, or `null` when it has said
   * nothing. The pull for a card that mounts after the `sessions:fastMode`
   * push went out: a reloaded window, a popout.
   */
  broker.handle('sessions:currentFastMode', (_e, sessionId: unknown): string | null => {
    if (typeof sessionId !== 'string') return null;
    return deps.streamFastMode?.stateFor(sessionId) ?? null;
  });
  /**
   * What this session last said about the plan's usage limit (issue 1607), or
   * `null` when it has said nothing. The pull for a card that mounts after the
   * `sessions:planLimit` push went out.
   */
  broker.handle('sessions:currentPlanLimit', (_e, sessionId: unknown): PlanLimitReport | null => {
    if (typeof sessionId !== 'string') return null;
    return deps.streamPlanLimit?.reportFor(sessionId) ?? null;
  });
  /**
   * The user's "Continue when it resets" (issue 1607): schedule THEIR text to
   * be sent to this session when the usage limit resets. Refused (with the
   * reason) unless the session is live and its last report says the limit is
   * reached with a reset still ahead. A HUMAN GESTURE on this card, and the
   * only way one starts: nothing schedules a continue by itself.
   */
  broker.handle(
    'sessions:scheduleContinueAtReset',
    (_e, sessionId: unknown, text: unknown): { ok: true; pending: PendingContinue } | { ok: false; reason: string } => {
      if (typeof sessionId !== 'string' || typeof text !== 'string') return { ok: false, reason: 'bad-request' };
      if (!deps.continueAtReset) return { ok: false, reason: 'unavailable' };
      return deps.continueAtReset.schedule(sessionId, text);
    }
  );
  /** Cancel this session's scheduled continue (issue 1607). True when there was one. */
  broker.handle('sessions:cancelContinueAtReset', (_e, sessionId: unknown): boolean => {
    if (typeof sessionId !== 'string') return false;
    return deps.continueAtReset?.cancel(sessionId) ?? false;
  });
  /** This session's scheduled continue, or `null` (issue 1607): the pull for a card that mounts late. */
  broker.handle('sessions:currentContinueAtReset', (_e, sessionId: unknown): PendingContinue | null => {
    if (typeof sessionId !== 'string') return null;
    return deps.continueAtReset?.pendingFor(sessionId) ?? null;
  });
  /**
   * This live session's suggested next prompt (#1635), or null. The pull for a
   * composer that mounts after the push went out.
   */
  broker.handle('sessions:currentPromptSuggestion', (_e, sessionId: unknown): string | null => {
    if (typeof sessionId !== 'string') return null;
    return deps.streamSuggestions?.suggestionFor(sessionId) ?? null;
  });
  /**
   * The user typed in the box, took the suggestion, or dismissed it (#1635):
   * it no longer applies, for every surface. `true` when there was one.
   */
  broker.handle('sessions:dismissPromptSuggestion', (_e, sessionId: unknown): boolean => {
    if (typeof sessionId !== 'string') return false;
    return deps.streamSuggestions?.dismiss(sessionId) ?? false;
  });
  /** "Suggest my next prompt" (#1635). On unless switched off. */
  broker.handle('settings:getPromptSuggestions', (): boolean => deps.promptSuggestions?.on() ?? false);
  broker.handle('settings:setPromptSuggestions', (_e, on: unknown): boolean => {
    // only a real boolean moves it: it changes what every new session is asked
    if (typeof on !== 'boolean' || !deps.promptSuggestions) return deps.promptSuggestions?.on() ?? false;
    deps.promptSuggestions.setOn(on);
    // Live sessions: hidden at once, and paused at the CLI. ⚠️ CLI 2.1.337
    // acknowledges the pause and keeps generating (measured,
    // `spike/findings/1635-prompt-suggestions.md`), so an open session keeps
    // paying for them until it restarts; the switch's description says so.
    if (!on) deps.streamSuggestions?.clearAll();
    manager.pausePromptSuggestions(!on);
    log.info('prompt suggestions switched', { on });
    return deps.promptSuggestions.on();
  });
  /**
   * Every card with something running in the background (#1752), card id ->
   * its tasks. A pull for a window that loads after the pushes went out; the
   * `sessions:background` push keeps it current from there.
   */
  /**
   * Turn Remote Control on or off for one live session (#1782). The window's
   * way in: the person at the keyboard, one session at a time. The only other
   * caller is the app's own setting (#1847, `remote-control-auto.ts`), which
   * goes through the same store. Nothing on the session bus or the MCP server
   * can call either, because it makes the session drivable from outside this
   * computer.
   *
   * `name` is what the remote session is listed under, and only
   * `/remote-control <name>` gives one; with none it is `phoneNameOf`, the same
   * as by the setting. Answers the view it ended at; the push says the same to
   * every window.
   */
  broker.handle(
    'sessions:setRemoteControl',
    async (_e, liveId: unknown, enabled: unknown, name: unknown): Promise<RemoteControlView | null> => {
      const store = deps.streamRemoteControl;
      if (!store || typeof liveId !== 'string' || typeof enabled !== 'boolean') return null;
      const clean = remoteControlName(name) ?? phoneNameOf(liveId);
      return store.set(liveId, enabled, clean, (on, n) => manager.setRemoteControl(liveId, on, n));
    }
  );
  /** "Turn Remote Control on for every Claude session" (#1847). On unless switched off. */
  broker.handle('settings:getRemoteControlAuto', (): boolean => deps.remoteControlAuto?.on() ?? false);
  broker.handle('settings:setRemoteControlAuto', (_e, on: unknown): boolean => {
    // only a real boolean moves it: it decides whether sessions are reachable from outside
    if (typeof on !== 'boolean' || !deps.remoteControlAuto) return deps.remoteControlAuto?.on() ?? false;
    deps.remoteControlAuto.setOn(on);
    log.info('remote control for every session switched', { on });
    // ON: the sessions already open get it now. OFF: the ones that have it
    // keep it until they are turned off or end; the switch's description says so.
    if (on) remoteControlAuto.switchedOn([...cardOfLive.keys()]);
    return deps.remoteControlAuto.on();
  });
  /**
   * Settings ▸ AIs ▸ Claude ▸ Extra command-line options (issue 1651).
   *
   * CHECKED HERE, not only in the form: anything that reaches this handler is
   * renderer input (§5.29). A set with ANY refused line is not saved at all,
   * and the answer lists each refused line with its reason, so the form can
   * say what to change. Saving half a set would start sessions with options
   * the person never saw together.
   */
  broker.handle('settings:getClaudeExtraArgs', (): string[] => deps.claudeExtraArgs?.get() ?? []);
  broker.handle(
    'settings:setClaudeExtraArgs',
    (_e, raw: unknown): ClaudeExtraArgsSave => {
      if (!Array.isArray(raw) || raw.some((l) => typeof l !== 'string')) {
        return { ok: false, problems: [] };
      }
      const check = checkExtraArgs(raw as string[]);
      if (check.problems.length > 0) return { ok: false, problems: check.problems };
      if (!deps.claudeExtraArgs) return { ok: true, lines: [] };
      deps.claudeExtraArgs.set(check.lines);
      log.info('extra Claude command-line options saved', { count: check.lines.length });
      return { ok: true, lines: deps.claudeExtraArgs.get() };
    }
  );
  /** The window dismissed the last Remote Control error for a session (#1782). */
  broker.handle('sessions:dismissRemoteControlError', (_e, liveId: unknown) => {
    if (typeof liveId === 'string') deps.streamRemoteControl?.dismissError(liveId);
    return true;
  });
  /**
   * Every card with Remote Control on, connecting, or failed (#1782), card id
   * -> its view: the pull for a window that loads after the pushes went out.
   */
  broker.handle('sessions:remoteControlAll', (): Record<string, RemoteControlView> => {
    const out: Record<string, RemoteControlView> = {};
    for (const [liveId, view] of deps.streamRemoteControl?.all() ?? []) {
      const cardId = cardOfLive.get(liveId);
      if (cardId) out[cardId] = view;
    }
    return out;
  });
  /**
   * Every card with workers (#1776), card id -> its workers: the pull for a
   * window that loads after the pushes went out.
   */
  broker.handle('sessions:workersAll', (): Record<string, SessionWorker[]> => {
    const out: Record<string, SessionWorker[]> = {};
    for (const [liveId, workers] of deps.streamWorkers?.all() ?? []) {
      const cardId = cardOfLive.get(liveId);
      if (cardId && workers.length > 0) out[cardId] = workers;
    }
    return out;
  });
  /** Every card's worktree claims (issue 1884): the pull behind `sessions:worktreeClaims`. */
  broker.handle('sessions:worktreeClaimsAll', (): Record<string, WorktreeClaim[]> => worktreeClaims.all());
  /** Every card another session started (#1800): the pull behind `sessions:startedByChanged`. */
  broker.handle('sessions:startedAll', (): StartedByChange[] =>
    deps.persist
      .list()
      .filter((c) => c.startedBy !== undefined)
      .map((c) => ({ cardId: c.id, startedBy: c.startedBy }))
  );
  broker.handle('sessions:backgroundTasks', (): Record<string, BackgroundTask[]> => {
    const out: Record<string, BackgroundTask[]> = {};
    for (const [liveId, tasks] of deps.streamBackground?.all() ?? []) {
      const cardId = cardOfLive.get(liveId);
      if (cardId && tasks.length > 0) out[cardId] = tasks;
    }
    return out;
  });
  /**
   * Which controls this live session's AI has, and its name (E40 item 04,
   * #1287) — what the composer greys the rest out by, with "Not available
   * with <AI>". The provider's own declaration (`SessionControls`), read off
   * the session, so it is right for whichever AI the session runs.
   *
   * A PULL, like `currentMode` beside it: the composer that asks is several
   * layers below where session records live, and the answer cannot change for
   * a live session (a provider's controls are fixed at spawn). `null` for a
   * session main does not hold, which the renderer reads as nothing to grey.
   */
  broker.handle('sessions:controls', (_e, sessionId: string): SessionControlsWire | null => {
    if (typeof sessionId !== 'string') return null;
    return manager.controlsOf(sessionId);
  });
  // "Allow all (this session)": answered at the SERVER — no hold, no
  // needs-permission event, no beep (review P2 #19, Dan round 4).
  //
  // ONE STORE SINCE #952, and this is the case where collapsing the two channels
  // is a real improvement rather than bookkeeping. #319 had to tell BOTH, because
  // telling the hooks alone was the whole of the promise for a PTY session and
  // none of it for a Direct one — a stream session's permissions rode
  // `can_use_tool`, which `HookListener.maybeHold` passed straight through before
  // it ever looked at its allow-all set, so stream allow-all lived only in the
  // renderer and every gated call still had to reach a window and still beeped on
  // the way.
  //
  // ⚠️ IT HAS ONE NOW (#974) — see `sessions:revokeStandingGrant` below. This
  // note said "the grant still has no revoke surface … a mis-click grants
  // blanket approval until the session dies", which was true from #319 until
  // 2026-09-28 and is the reason E22-03 was sized M rather than S.
  broker.handle('sessions:allowAllSession', (_e, liveId: string) => {
    if (typeof liveId !== 'string') return;
    streamPermissions?.setAllowAll(liveId);
    pushGrants(liveId);
  });

  // ── The ladder's middle rung, and the door back out of both (#974, §5.16) ──
  //
  // One channel per verb rather than one `setStandingGrant(kind, …)`, because
  // the two rungs are genuinely different promises — "everything this session
  // ever asks" against "this one file" — and a single channel with a `kind`
  // discriminator is a channel where a renderer bug can widen a grant by
  // getting one string wrong.
  //
  // `pushGrants` (declared up by the teardown, which is also a caller) runs
  // after every mutation here.
  broker.handle('sessions:allowFileForSession', (_e, liveId: string, filePath: unknown) => {
    if (typeof liveId !== 'string') return null;
    const key = streamPermissions?.allowFile(liveId, filePath) ?? null;
    if (key !== null) pushGrants(liveId);
    // The FOLDED key back, not a boolean: the surface lists what is actually
    // being matched on, and a button that reported success while granting
    // nothing (an unresolvable path) is worse than one that reported failure.
    return key;
  });
  // "Approve all in this file" from a surface that is not the session's card
  // (issue 2195): the grant and the answer in one step, by the request's id.
  // The grant needs the request to be held, and answering it ends that; and a
  // click that comes too late must do neither. Answers as `decidePermission`.
  broker.handle('sessions:allowHeldFile', (_e, requestId: string) => {
    if (typeof requestId !== 'string') return false;
    const liveId = streamPermissions?.allowFileOf(requestId) ?? null;
    if (liveId !== null) pushGrants(liveId);
    return decidePermission(requestId, 'allow');
  });
  broker.handle(
    'sessions:revokeStandingGrant',
    (_e, liveId: string, kind: string, filePath?: unknown) => {
      if (typeof liveId !== 'string' || !streamPermissions) return false;
      if (kind !== 'all' && kind !== 'file') {
        // Not silently false: a `kind` this handler does not know is a renderer
        // bug, and the symptom without a line here is a revoke button that does
        // nothing for ever with nothing anywhere saying why.
        log.warn('revokeStandingGrant with an unknown kind', { liveId, kind: String(kind) });
        return false;
      }
      const done =
        kind === 'all'
          ? streamPermissions.revokeAllowAll(liveId)
          : streamPermissions.revokeFile(liveId, filePath);
      if (done) pushGrants(liveId);
      return done;
    }
  );
  broker.handle('sessions:standingGrants', (_e, liveId: string) =>
    typeof liveId === 'string' && streamPermissions
      ? streamPermissions.standingGrants(liveId)
      : { allowAll: false, files: [] }
  );

  // Feed view blocks (P2-E12-06): live stream + backlog for attach.
  //
  // TWO SOURCES, ONE CHANNEL (P2-E18-10). A PTY session's blocks are derived
  // from its JSONL transcript; a stream session's are derived from its typed
  // messages. They are the same blocks, built by the same code
  // (`main/providers/claude-transcript.ts`), and the renderer must not be
  // able to tell which one it is looking at — so they share
  // `sessions:feedBlock` rather than getting a second channel the FeedView
  // would have to subscribe to twice.
  //
  // ⚠️ TWO SOURCES SEND ON THIS CHANNEL AND THERE IS STILL ONE BUFFER PER
  // SESSION, which is the distinction #977 turns on.
  //
  // A stream session is watched with `deriveFeed: 'sidechains'`: the watcher
  // derives none of the MAIN conversation (that is `StreamFeed`'s, and deriving
  // it here as well would render every block twice), and hands the SUBAGENT
  // lines it finds to `StreamFeed.absorbSidechain` rather than buffering them
  // itself. So the blocks arriving on `transcripts.onBlock` below belong to
  // transcript-driven sessions only, and a stream session's blocks — its own and
  // its subagents' — all come from the one buffer, in one seq space.
  //
  // That last part is not tidiness. Both buffers number from seq 1 and the
  // renderer UPSERTS on seq (`lib/feed.ts`), so a second source for one session
  // would not interleave — it would OVERWRITE.
  const isStream = (liveId: string): boolean => manager.get(liveId)?.transport === 'stream';
  transcripts.onBlock((sessionId, block) => send('sessions:feedBlock', { sessionId, block }));
  deps.streamFeed?.onBlock((sessionId, block) => send('sessions:feedBlock', { sessionId, block }));
  // a corrected mis-bind, a /clear, or a conversation that moved (#790,
  // cause 'continued') discarded the derived blocks — the renderer must too;
  // cause 'clear' shows the "conversation cleared" marker and every other
  // value falls through to a plain rebind
  //
  // A reset is routed by source for the same reason a block is, and it is the
  // sharper of the two: the watcher goes on watching a session (usage, the
  // native id, drift), so it still corrects mis-binds and still sees a `/clear`
  // — and an ungated reset would blank a Feed the transcript never built, with
  // nothing to replay it from. The Feed's resets come off `system:init` instead.
  //
  // ⚠️ SINCE #952 THE WATCHER'S RESET NEVER REACHES THE RENDERER, and this is
  // now a one-way gate rather than a fork. It used to be `if (isStream) return`,
  // with PTY sessions falling through to the push; there is no second source of
  // blocks, so the push below belongs entirely to `streamFeed.onReset`.
  //
  // WHAT THE WATCHER'S RESET STILL DOES is the label, and it has to keep doing
  // it: the auto task label belongs to the CARD, not to whichever source built
  // its conversation, and a mis-bind correction invalidates it exactly as a
  // `/clear` does (#883). The watcher is the only thing that sees a mis-bind
  // correction at all, so dropping this subscription would leave a stale label
  // on a card whose conversation had moved underneath it.
  transcripts.onReset((sessionId) => {
    clearAutoLabelOnReset(sessionId);
  });
  deps.streamFeed?.onReset((sessionId, cause) => {
    clearAutoLabelOnReset(sessionId);
    send('sessions:feedReset', { sessionId, cause });
  });
  broker.handle('transcripts:blocks', (_e, liveId: string) => {
    if (typeof liveId !== 'string') return [];
    return isStream(liveId) && deps.streamFeed
      ? deps.streamFeed.blocks(liveId)
      : transcripts.blocks(liveId);
  });
  // The last prompt, for the hover on a session (#631). The SAME source as the
  // channel above, by the same transport rule, and picked out here so a hover
  // costs a few hundred characters across IPC instead of the whole backlog.
  broker.handle('transcripts:lastPrompt', (_e, liveId: string) => {
    if (typeof liveId !== 'string') return null;
    const stream = isStream(liveId) && !!deps.streamFeed;
    const blocks = stream ? deps.streamFeed!.blocks(liveId) : transcripts.blocks(liveId);
    // A Terminal session with NO blocks may simply not have found its
    // transcript yet; "no prompts yet" would be a guess, so it is "cannot say".
    if (!stream && blocks.length === 0) return null;
    return lastPromptOf(blocks);
  });
  // Session find (P2-E17-01, §5.31): scan the transcript FILE, in main.
  //
  // Behind `transcripts.read` and NO new capability — the file is one we
  // already watch and already stream to this window block by block.
  //
  // The scope arrives as a LIST of session ids and is resolved to files HERE,
  // by asking the watcher which transcript each id is bound to. The caller
  // therefore names sessions, never paths: a renderer cannot ask this channel
  // to read a file no card is showing, which is the same rule `fs:read` enforces
  // with a scope check and this one gets for free from the indirection.
  //
  // A STREAM session is searched too, and completely: the watcher still binds
  // its transcript (usage, the native id, drift all want it — only the FEED
  // comes from somewhere else), so the file on disk is the same complete
  // archive. It gets a JUMP too, since #458: `loaded` is routed the way
  // `transcripts:blocks` routes it, and although a stream block's `ts` is the
  // moment the message reached US rather than what the CLI wrote, the engine
  // now lines the two up on the API's own `tool_use` / `message` ids instead
  // (`search.ts` → `alignBySrcId`). Refusing remains the right answer whenever
  // those disagree — a hit that cannot be placed is listed, never guessed at.
  broker.handle('transcripts:search', async (_e, req: unknown) => {
    const r = (req ?? {}) as Partial<TranscriptSearchRequest>;
    // De-duped and capped: the scope is a list the caller builds, and the same
    // id twice is the same 7.7MB file scanned twice on the thread that pumps
    // every terminal. Neither is reachable from today's caller — which is the
    // cheapest moment to make it unreachable from tomorrow's (§5.29: validate at
    // the boundary).
    const ids = Array.isArray(r.sessionIds)
      ? [...new Set(r.sessionIds.filter((s) => typeof s === 'string'))].slice(0, 64)
      : [];
    const q = (r.query ?? {}) as Partial<TranscriptQuery>;
    const request: TranscriptSearchRequest = {
      sessionIds: ids,
      query: {
        term: typeof q.term === 'string' ? q.term : '',
        caseSensitive: q.caseSensitive === true,
        wholeWord: q.wholeWord === true,
        regex: q.regex === true,
      },
      ...(typeof r.limit === 'number' && r.limit > 0 ? { limit: Math.min(r.limit, 5000) } : {}),
    };
    const targets = ids.map((sessionId) => ({
      sessionId,
      file: transcripts.transcriptFile(sessionId),
      loaded:
        isStream(sessionId) && deps.streamFeed
          ? deps.streamFeed.blocks(sessionId)
          : transcripts.blocks(sessionId),
    }));
    return searchTranscripts(targets, request, { ...(request.limit ? { limit: request.limit } : {}) });
  });

  // Binding state on demand (P2-E15-10). Transitions ride `sessions:usage`
  // like everything else on the snapshot; this is the pull a panel needs when
  // it MOUNTS, since a session that failed to bind long ago will never push
  // again and the pane must not claim "no conversation yet".
  broker.handle('transcripts:binding', (_e, liveId: string) => {
    if (typeof liveId !== 'string') return null;
    const snap = transcripts.snapshot(liveId);
    return snap ? { binding: snap.binding, bindingDiag: snap.bindingDiag } : null;
  });

  broker.handle('sessions:isDirectory', (_e, p: string) => {
    try {
      return fs.statSync(p).isDirectory();
    } catch {
      return false;
    }
  });

  broker.handle('sessions:pickFolder', async (_e, popoutGroupId?: unknown, near?: unknown) => {
    // Parent the dialog to the window that ASKED (#531). A renderer-supplied
    // id is untrusted input (§5.29), but it is only ever a LOOKUP KEY into a
    // list main built itself from `did-create-window` — it can name a window
    // we already own or nothing at all, and nothing else.
    const popout =
      typeof popoutGroupId === 'string' && popoutGroupId
        ? deps.getPopoutWindow?.(popoutGroupId) ?? null
        : null;
    // ...and fall back to the main window rather than refusing: a popout that
    // closed between the click and this handler must still get a picker.
    const win = popout ?? deps.getWindow();
    if (!win || win.isDestroyed()) return null;
    // a folder that is gone (issue 2190): open where it was. Only a place to
    // start looking, never a guess at the answer
    const defaultPath = near === undefined ? undefined : await nearestFolder(near);
    if (win.isDestroyed()) return null;
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], ...(defaultPath ? { defaultPath } : {}) });
    return r.canceled || r.filePaths.length === 0 ? null : r.filePaths[0];
  });

  /** Every saved session's name — what "taken" means for a new one (#1282). */
  const takenSessionTitles = (): string[] => deps.persist.list().map((s) => s.identity.title);

  /**
   * The name a new session asking for `wanted` would get, and whether to ask
   * the user at all (#1282).
   *
   * `sessions:create`'s own rule, run in advance: the naming dialog pre-fills
   * with this, and re-asks as the user types so it can say "that name is taken,
   * so it will be called X" BEFORE OK rather than after. Nothing is reserved —
   * this is a read, and `sessions:create` applies the rule again at start, so
   * a name taken by another start in between still comes out unique.
   *
   * `ask: false` only under `SWITCHBOARD_NO_NAME_PROMPT`, a test-harness
   * escape hatch with `SWITCHBOARD_NO_QUIT_CONFIRM`'s argument (#185): the e2e
   * suite starts sessions through `+ session` in dozens of specs, and a dialog
   * in front of every one would turn each into a test of this feature. The
   * fixtures set it on every launch; `session-name.spec.ts` turns it back off.
   * A real install never has it set.
   */
  broker.handle('sessions:suggestTitle', (_e, wanted: unknown): SuggestedTitle | null => {
    if (typeof wanted !== 'string' || !wanted.trim()) {
      return refuse('sessions:suggestTitle', 'a name to check is required');
    }
    return {
      title: uniqueSessionTitle(wanted.trim(), takenSessionTitles()),
      ask: !process.env.SWITCHBOARD_NO_NAME_PROMPT,
    };
  });

  // Spawn (or --resume) the live session for a card. cardId is the durable
  // key; identity (accent/title/badge) and the resumable conversation are
  // reused from the persisted record so they survive restarts.
  const createCard = (
      _e: unknown,
      opts: {
        cardId: string;
        folder: string;
        title: string;
        // `string`, not `AutonomyMode` (#691): §5.29 untrusted renderer input,
        // same reason `setAutonomy` below declares its parameter `string` — a
        // wire type that claims the union is a promise the wire cannot keep,
        // and the runtime check is what makes it true.
        autonomy?: string;
        /**
         * A conversation the user picked out of the history list (P2-E20-01).
         * Declared `string` and checked at runtime like `cardId` above — the
         * annotation is a claim about the wire that only the check makes true.
         */
        resumeConversationId?: string;
        /**
         * Where a PICKED conversation is filed, when it is not this card's
         * folder (#1643): a conversation whose own folder is gone, reopened
         * here. Only read alongside `resumeConversationId`, checked like every
         * other renderer string, and only ever a place to LOOK — the resume
         * check still has to find the conversation there.
         */
        filedUnder?: string;
        /**
         * Open this card as a FORK of another session's conversation (§5.5
         * Level 3, P2-E11-12). `sourceFolder` is carried because the source may
         * live in a different project folder — that is the case this exists for.
         */
        forkFrom?: { sourceSessionId: string; sourceFolder: string };
        /**
         * A prepared dispatch this card is the target of (P2-E13-03, §5.15).
         *
         * An OPAQUE handle to a briefing main built and is holding — never the
         * briefing itself, and never a template. `dispatch-ipc.ts`'s header has
         * the whole argument; the two facts that matter here are that it is
         * SINGLE USE (a panel param is re-sent on every remount, and briefing a
         * reviewer twice mid-conversation is the failure that protects against)
         * and that a stale one is fail-open: the card starts as an ordinary
         * session and the log says which card lost its briefing.
         */
        dispatchId?: string;
        /**
         * The card's own record of its dispatch (#1400): AI, role, sender —
         * descriptive, never a briefing, and untrusted (`dispatchFactsOf`).
         * Read only when `dispatchId` is one main never held and the card has
         * never started; see the refusal below.
         */
        dispatchedAs?: unknown;
        /**
         * A start main is holding for this card (#1800): another session asked
         * for it through `start_session`. Opaque and single use, like
         * `dispatchId`; an id main does not know starts an ordinary session.
         */
        startId?: unknown;
        /**
         * Only in the conversation this card had (issue 2148): refused when that
         * cannot be opened again. For a start nobody is looking at.
         */
        onlyResume?: unknown;
        /**
         * This new card's OWN command-line options for Claude (issue 1651),
         * one per line, from the new-session dialog. Untrusted and checked
         * below; only read for a card that has none of its own yet.
         */
        claudeExtraArgs?: unknown;
      },
      /** the folder was not there when it was asked for; `else`: where the record has the card instead */
      gone?: { state: FolderState; else?: string },
      /** what the AIs read in the folder first (`SessionManager.lookBefore`) */
      looked?: ReadonlyMap<string, unknown>
    ) => {
      // Validate untrusted renderer input (§5.29). REFUSED, not thrown (#347):
      // both of these used to reject the renderer's promise, and the second one
      // is reachable without anybody doing anything wrong — a persisted card
      // whose folder was renamed, deleted, or lives on a drive that is not
      // plugged in reaches here on the first look at that card.
      if (!opts || typeof opts.cardId !== 'string' || typeof opts.folder !== 'string') {
        return refuse('sessions:create', 'cardId and folder are required');
      }
      // NON-EMPTY, not merely a string (#691, from #333's audit): '' passes the
      // typeof check above, binds in `cardOfLive`, and stamps every hold with a
      // card id no card can ever match — the exact silent-park #698's probe
      // exists to refuse, reopened one door over (the probe catches UNBOUND,
      // not bound-to-nothing). Required field, so a refusal is the right
      // answer, unlike the optional `autonomy` below — and its own refusal
      // line, because "required" would be the wrong hint in the log for a
      // field that was present and empty.
      if (opts.cardId === '') {
        return refuse('sessions:create', 'cardId must be non-empty', { folder: opts.folder });
      }
      // Looking at a finished worker session that sleeps does not wake it (issue
      // 2377). Before anything is asked about its folder: its own page says so
      // when that is why it could not be woken.
      if (deps.startedSessions?.staysAsleep?.(opts.cardId)) return { notStarted: { reason: 'asleep' as const } };
      // The card was moved to its new folder and the window's saved layout still
      // names the old one (issue 2190): the record is right. Only for a folder
      // that is gone, so nothing else can send a card elsewhere.
      if (gone?.else !== undefined) opts = { ...opts, folder: gone.else };
      else if (gone || !isDirectorySync(opts.folder)) {
        const no = refuse('sessions:create', 'folder is not a directory', {
          cardId: opts.cardId,
          folder: opts.folder,
        });
        if (!gone) return no;
        return {
          notStarted: {
            reason: 'folder-missing' as const,
            folder: opts.folder,
            ...(gone.state === 'drive-gone' ? { driveMissing: true as const } : {}),
            ...(gone.state === 'no-answer' ? { noAnswer: true as const } : {}),
          },
        };
      }

      // ── the conversation the user PICKED out of history (P2-E20-01, §5.33) ──
      //
      // §5.29: validate the SHAPE where it enters. `isConversationId` is the
      // same guard `locateConversation` applies before interpolating an id into
      // a path, and it is what keeps `..` out of one.
      //
      // REFUSED rather than ignored, here and at every other gate below it. An
      // ignored pick starts a fresh session in the right folder, which is
      // indistinguishable — to the user, at the moment it happens — from
      // switchboard having wiped the conversation they asked for.
      if (opts.resumeConversationId !== undefined && typeof opts.resumeConversationId !== 'string') {
        return refuse('sessions:create', 'resumeConversationId must be a string', {
          cardId: opts.cardId,
        });
      }
      const picked = opts.resumeConversationId;
      if (picked !== undefined && !isConversationId(picked)) {
        return refuse('sessions:create', 'resumeConversationId is not a conversation id', {
          cardId: opts.cardId,
        });
      }
      // ...and where it is filed, when the renderer says (#1643). Dropped, not
      // refused, when it is not a plausible folder: the pick is still checked
      // in the card's own folder, and refused there if it is not found.
      //
      // Only for a folder that is GONE — that is the case it exists for, and
      // anything else would let the window reopen a living folder's
      // conversation somewhere else. Like `resumeConversationId`, this param is
      // frozen into the saved layout and re-sent on every remount; that is
      // harmless, because the plan ignores a pick for a card that already has
      // a conversation of its own (and its own `filedUnder` by then).
      const pickedFiledUnder =
        picked !== undefined && isPlausibleFolder(opts.filedUnder) && !isDirectorySync(opts.filedUnder)
          ? opts.filedUnder
          : undefined;
      if (opts.filedUnder !== undefined && pickedFiledUnder === undefined) {
        log.warn('sessions:create ignored a filedUnder it could not use', { cardId: opts.cardId });
      }

      // ── A PREPARED DISPATCH (P2-E13-03, §5.15 Trigger 1) ─────────────────
      //
      // READ HERE, ABOVE THE FORK BLOCK, because a `full` dispatch IS a fork and
      // that block needs the operand. Everything this decides — the session's
      // autonomy, its accent, whether there is a fork at all — is settled before
      // the spawn, and the briefing itself is submitted after it.
      //
      // LOOKED UP, NOT SPENT. Everything between this line and `manager.create` can
      // still refuse (a fork the provider cannot set up, a transport with no typed
      // channel), and a refusal that had already eaten the briefing would turn the
      // card's own "Try again" button into a silently unbriefed session. The spend
      // happens at the point of no return — see `DispatchRegistry`.
      //
      // §5.29 on the shape first, REFUSED rather than ignored for
      // `resumeConversationId`'s reason: an ignored dispatch starts a plain session
      // in the right folder, which is indistinguishable — at the moment it happens
      // — from switchboard having thrown the briefing away.
      if (opts.dispatchId !== undefined && typeof opts.dispatchId !== 'string') {
        return refuse('sessions:create', 'dispatchId must be a string', { cardId: opts.cardId });
      }
      // But an UNKNOWN id is not a refusal, and that asymmetry is deliberate. Panel
      // params are serialized into the saved layout, so a `dispatchId` written
      // before the app was last quit arrives here with main's in-memory map long
      // gone. Refusing would mean a restored layout could not start its own cards.
      // So: fail open (P6), start an ordinary session, and say in the log which
      // card lost what — the one thing that must not happen is silence.
      let dispatch: PendingDispatch | undefined;
      if (opts.dispatchId !== undefined) {
        dispatch = deps.dispatches?.peek(opts.dispatchId);
        if (!dispatch) {
          // ⚠️ `debug` FOR A CARD THAT ALREADY EXISTS, `warn` for one that does not,
          // and the split is what keeps the line worth reading. This param is
          // serialized into the saved layout, so a dispatched card re-sends it on
          // every reveal, every restart and every launch for the rest of that
          // workspace's life — a `warn` would mean a permanent fault-shaped line per
          // remount, and a genuinely lost briefing would be indistinguishable from
          // that noise. A card with a `prior` record has started before and its
          // briefing was spent then, which is the routine case; a card with none is
          // starting for the first time with a handle nothing recognises, which is
          // the one worth a warning.
          //
          // Read here rather than off `prior`, which is not resolved until below —
          // this block sits above the fork gate because a `full` dispatch decides
          // what that gate is asked for, and reordering the handler to share one
          // lookup would be a real change for a log level.
          const routine = deps.persist.list().some((s) => s.id === opts.cardId);
          const where = { cardId: opts.cardId, folder: opts.folder };
          // ⚠️ AN EXPIRED BRIEFING IS REFUSED, NOT FAILED OPEN (#1378). The
          // fail-open below exists for an id main never held — a layout restored
          // after a relaunch, which §5.15 says must still start. An id whose
          // briefing main HELD and let expire is a different fact: the user
          // dispatched a role to a chosen AI moments ago (a card that stayed
          // hidden, or a Try again after the 15 minutes), and starting it as an
          // ordinary session on the DEFAULT AI with no briefing looks like the
          // dispatch they asked for while being nothing of the kind. Main is the
          // only side that knows the difference (`DispatchRegistry.expired`), so
          // it says so — named, before anything starts — and the card offers to
          // dispatch again. A card with a record already ran, and was briefed then.
          const gone = routine ? undefined : deps.dispatches?.expired(opts.dispatchId);
          if (gone) {
            log.warn('a dispatch briefing expired before its card started; refusing rather than starting an unbriefed session', {
              ...where,
              provider: gone.providerId,
              templateId: gone.templateId,
            });
            const notStarted: SessionNotStarted = {
              notStarted: {
                reason: 'briefing-expired',
                aiName: gone.providerName || gone.providerId,
                ...(gone.fromName ? { fromName: gone.fromName } : {}),
                fromId: gone.from,
                templateId: gone.templateId,
              },
            };
            return notStarted;
          }
          // ⚠️ AND A DISPATCH MAIN NEVER HELD, ON A CARD THAT NEVER STARTED (#1400).
          // The case #1378 could not see: dispatch, the card never tries to start
          // (it sits out of sight), the app is quit within the 15 minutes. After
          // the relaunch this id was never in this process at all — no briefing,
          // no tombstone. Such a card has no record, so the layout restore
          // normally drops its panel before it can ask (`knownCards`, measured
          // 2026-10-21 in `dispatch.spec.ts`); the panel survives only when that
          // read is refused and the restore prunes nothing (#650). That one
          // arrives here, and used to fall open just below into a plain session
          // on the DEFAULT AI. The card wrote what it was dispatched as into its
          // own params at dispatch time, so it is refused by the SAME name: the
          // briefing is gone (briefings do not survive a quit) and the card
          // offers Dispatch again. A card without those facts was dispatched
          // before this change, and keeps the old fail-open.
          const facts =
            routine || !deps.dispatches ? undefined : dispatchFactsOf(opts.dispatchedAs);
          if (facts) {
            log.warn('a dispatched card that never started lost its briefing to a relaunch; refusing rather than starting an unbriefed session', {
              ...where,
              templateId: facts.templateId,
            });
            const notStarted: SessionNotStarted = {
              notStarted: { reason: 'briefing-expired', ...facts },
            };
            return notStarted;
          }
          if (routine) {
            log.debug('a dispatched card restarted; it was briefed on its first start', where);
          } else {
            log.warn('a dispatch briefing was not available; starting an ordinary session', where);
          }
        }
      }

      // ── FORK ADOPTION (§5.5 Level 3, P2-E11-12) ──────────────────────────
      //
      // THE FLAG IS ENFORCED HERE, not in the renderer. The surface is absent
      // when the experiment is off, which is a kindness to the user; this is the
      // part that makes it true. A dockview panel param is serialized into the
      // saved layout and re-sent on every remount, so a fork request can arrive
      // from a layout saved while the flag WAS on — and must be refused now that
      // it is off, rather than honoured because it was once legitimate.
      let forkFrom: { sourceSessionId: string; sourceFolder: string } | undefined;
      if (opts.forkFrom !== undefined) {
        const f = opts.forkFrom as Partial<{ sourceSessionId: string; sourceFolder: string }>;
        if (!f || typeof f !== 'object') {
          return refuse('sessions:create', 'forkFrom must be an object', { cardId: opts.cardId });
        }
        if (!deps.experimentalFork()) {
          return refuse('sessions:create', 'fork adoption is off (experimental)', {
            cardId: opts.cardId,
          });
        }
        // §5.29: validate the SHAPE where it enters. The id is interpolated into
        // a path AND handed to the CLI as `--resume`'s operand, which is exactly
        // what `isConversationId` guards — including the leading dash that would
        // reach argv as a flag (#838).
        if (typeof f.sourceSessionId !== 'string' || !isConversationId(f.sourceSessionId)) {
          return refuse('sessions:create', 'forkFrom.sourceSessionId is not a conversation id', {
            cardId: opts.cardId,
          });
        }
        // The source folder decides WHICH transcript directory is searched, so a
        // bad one is a silent "no such conversation" rather than an error. It is
        // checked as a real directory for the same reason `folder` is above.
        let sourceIsDir = false;
        try {
          sourceIsDir =
            typeof f.sourceFolder === 'string' && fs.statSync(f.sourceFolder).isDirectory();
        } catch {
          sourceIsDir = false;
        }
        if (!sourceIsDir) {
          return refuse('sessions:create', 'forkFrom.sourceFolder is not a directory', {
            cardId: opts.cardId,
          });
        }
        forkFrom = { sourceSessionId: f.sourceSessionId, sourceFolder: f.sourceFolder as string };
      }

      // A `full` DISPATCH IS A FORK, and #947 already returns the operand this
      // path wants: `{ sourceSessionId, sourceFolder }`, which is exactly
      // `forkFrom`'s shape because that is the path it was built to reuse.
      //
      // NOT re-validated through the block above, and that is not laziness. Those
      // checks exist because `opts.forkFrom` crossed the IPC boundary from an
      // untrusted renderer (§5.29); this value never left main. It came out of
      // `buildDispatchContext`, which applied the identical gates and more — the
      // experimental flag, a provider match (§5.5: transcript formats are not
      // interchangeable), a conversation that exists, and `isConversationId` on the
      // id it is about to interpolate. Running them again here would be a second,
      // weaker copy of a decision already taken with better information.
      //
      // The renderer's own `forkFrom` still wins when both are somehow present:
      // that is the ⋯ menu's explicit fork, and a dispatch never sets it.
      if (!forkFrom && dispatch?.context.source === 'fork-adoption') {
        forkFrom = dispatch.context.fork;
      }

      const prior = deps.persist.list().find((s) => s.id === opts.cardId);

      // ── what is already bound to this card? ──────────────────────────────
      //
      // ONE BINDING PER CARD (#187), and ONE LIVE SESSION per card (P2-E15-08).
      // Two passes, because the two answers are independent and doing them in
      // one made the first depend on the order of the Map: reap every dead
      // binding, THEN adopt the survivor if there is one. A single pass that
      // returns on the first running session would walk past a corpse sitting
      // behind it and leave it bound — unreachable while the invariant holds,
      // but this is the loop that ESTABLISHES the invariant, so it does not get
      // to assume it (review, #187).
      //
      // Why a card can have a dead session bound at all: a crashed session keeps
      // its record (the overlay reads it) and used to keep its binding, because
      // the binding is what a later `dropLive` follows to tear its
      // hooks/transcript/feed down — so dropping the binding alone would have
      // leaked all of that, which is the one-word fix #170 was offered and
      // declined. Reaping does the teardown, so there is nothing left to leak —
      // and, with one binding per card, nothing for `sessions:cards`' reverse
      // lookup to have to choose between. Having to choose WAS the old rule:
      // iterate in insertion order, last write wins. Correct, but unstated and
      // unpinned, which is what #187 was filed about.
      //
      // Revealing a card over a crashed session comes through here: the panel's
      // exited state is component-local, so a remount re-arms the lazy spawn
      // without going via `restartSelf`. It now ends in exactly the state the
      // explicit restart path leaves behind — `dropLive` then `create` — rather
      // than a near-miss of it with a dead session's transcript watch still
      // polling alongside the new one's.
      //
      // Pass 1 — reap. Iterates a COPY: `tearDownLive` deletes as it goes, and
      // on the spawn path that is not a place to be relying on the exact
      // tolerances of Map iteration.
      for (const [liveId, cid] of [...cardOfLive]) {
        if (cid !== opts.cardId || isRunning(liveId)) continue;
        // FAIL OPEN (P6). A throw anywhere in the teardown chain would come out
        // of this handler, and the renderer reads a rejected `sessions:create`
        // as "spawn failed" and paints the dead-session overlay — so a bug in
        // tearing the LAST session down would become "this card can never start
        // again". Starting with a half-reaped corpse behind us is strictly
        // better than a card that cannot start. `SessionManager.remove` makes
        // the same argument for its own transport teardown.
        //
        // Since #219 the guarantee lives INSIDE `tearDownLive`, which isolates
        // every step and cannot throw — a stronger promise than this catch ever
        // made, because it also covers the steps this one used to skip. The
        // catch stays as the outer backstop: it is six lines, it is the boundary
        // the P6 argument is actually about, and without it the spawn path's
        // fail-open behaviour would rest entirely on the internal discipline of
        // a function edited somewhere else. It is not expected to fire.
        try {
          tearDownLive(liveId);
        } catch (err) {
          log.warn('reaping a dead session failed; starting the new one anyway', {
            cardId: opts.cardId,
            sessionId: liveId,
            error: errorText(err),
          });
        }
      }
      // Pass 2 — adopt. A card's panel used to mount exactly once per live
      // session, so create() could assume it was being asked to spawn; hiding a
      // card unmounts it and revealing it mounts it again over a session that is
      // still running, and spawning a second claude for one card would leave an
      // orphan PTY nothing can reach.
      //
      // LIVENESS, not mere existence. A dead session KEEPS its record, so
      // adopting on "the manager knows it" would hand the card a corpse and no
      // way back: the panel would show a live-looking adoption over a process
      // that has already gone. It is exactly the "has a record" mistake #187
      // fixed elsewhere, and it deserved to be made once, not three times.
      //
      // Pass 1 used to be able to leave one behind: it fails open, and before
      // #219 a teardown that threw halfway skipped its own `unbindLive`, so the
      // corpse was still bound when this loop ran. `tearDownLive` now unbinds
      // whatever else fails, which makes that state unreachable rather than
      // merely handled — so this guard is now the backstop for the invariant
      // rather than a check some live path still trips.
      for (const [liveId, cid] of cardOfLive) {
        if (cid !== opts.cardId) continue;
        const running = runningRecord(liveId);
        if (!running) continue;
        log.info('session already live for card, adopting', { sessionId: liveId, cardId: opts.cardId });
        // `prior` and not a re-read, unlike the reply at the bottom of this
        // handler (#886): nothing has written this card yet — the reap above
        // only tears live sessions down — so the snapshot cannot be stale here.
        return {
          ...running,
          cardId: opts.cardId,
          priorUsage: prior?.usage,
          priorModel: prior?.model,
          priorCliCost: prior?.cliCost,
          priorEstimateUsd: priceOfCard(prior),
          autonomy: prior?.autonomy ?? running.autonomy,
          taskLabel: prior && visibleTaskLabel(prior, deps.autoLabels()),
        };
      }
      let title = (prior?.identity.title ?? (typeof opts.title === 'string' ? opts.title : opts.folder)).slice(
        0,
        MAX_SESSION_TITLE
      );
      // a second session in the same folder would read IDENTICALLY in the
      // rail/grid (Dan round 4) — suffix new cards with the first free -N.
      // Renames stay free-form; existing cards keep their titles. The rule is
      // `uniqueSessionTitle`, shared with `sessions:suggestTitle` (#1282) so the
      // naming dialog shows the name this line will actually give.
      if (!prior) title = uniqueSessionTitle(title, takenSessionTitles());
      // A SESSION A PM STARTED IS NOT EXCHANGED FOR ANOTHER, AND NOT LET LOOSE (issue
      // 2344). Its AI may be gone from Settings: the plan would start the default one
      // instead, in a new conversation. Or nothing can limit that AI, and its PM is not
      // in full-auto any more. Both are said on the card, which offers another AI. The
      // start right after the user moved it there themselves is their own doing, and goes.
      const held = prior?.startedBy && deps.startedSessions?.held?.(opts.cardId);
      if (held && (held.why === 'missing' || !pendingArrival(prior))) {
        refuse('sessions:create', `a started session is held: ${held.why}`, { cardId: opts.cardId, provider: prior.identity.providerId });
        const notStarted: SessionNotStarted['notStarted'] =
          held.why === 'missing'
            ? { reason: 'ai-missing', aiName: held.ai, started: true }
            : { reason: 'pm-stricter', aiName: held.ai, ...(held.pmGone ? { pmGone: true as const } : {}) };
        return { notStarted };
      }
      // A CARD THAT WAS SWITCHED TO AN AI THAT IS NOT HERE NOW (#1294) is not
      // started on the default instead. The plan's fall-back to the default is
      // right for a card that never chose its AI; for one the USER moved, it
      // would move the card to an AI nobody picked, and write that AI's new
      // conversation over the one parked for it. So it does not start, the card
      // says so, and its overlay offers "Switch back to …" — every parked
      // conversation exactly where it was.
      // (A PM is asked about further down: one nobody has written to shows its own page.)
      const isPmCard = deps.startedSessions?.isPmCard?.(opts.cardId) === true;
      if (prior?.aiSwitches?.length && !isPmCard) {
        let here = false;
        try {
          here = deps.isRegisteredProvider(prior.identity.providerId);
        } catch {
          here = false;
        }
        if (!here) {
          return refuse('sessions:create', 'the AI this card was switched to is not available in this run', {
            cardId: opts.cardId,
            provider: prior.identity.providerId,
          });
        }
      }
      // THE FIRST START AFTER AN AI SWITCH (#1294), if this is one. Only then is
      // the briefing hook asked — and the plan asks it only if this start is
      // fresh, so switching BACK to an AI resumes it and briefs nothing.
      const arrival = pendingArrival(prior);
      let briefing: ReturnType<NonNullable<SessionIpcDeps['aiSwitchBriefing']>>;
      // a briefing was due and could not be built (#1295) — said on the divider
      let briefingFailed = false;
      const parkedFrom = arrival ? prior?.conversations?.[arrival.from.providerId] : undefined;
      // the Feed the switch took of the session it left — only for THIS switch
      const departed = arrival ? departedFeeds.get(opts.cardId) : undefined;
      const openingContext =
        arrival && deps.aiSwitchBriefing
          ? (): string | undefined => {
              try {
                briefing = deps.aiSwitchBriefing!({
                  cardId: opts.cardId,
                  folder: opts.folder,
                  mark: arrival,
                  fromConversation: parkedFrom
                    ? { providerId: arrival.from.providerId, nativeSessionId: parkedFrom.nativeSessionId }
                    : undefined,
                  fromFeed: departed?.markId === arrival.id ? departed : undefined,
                  keepMarkIds: (prior?.aiSwitches ?? []).map((m) => m.id),
                });
              } catch (err) {
                // FAIL-OPEN: the AI starts anyway, without context, and the
                // divider says so (§5.5; P6)
                briefingFailed = true;
                log.warn('could not brief the AI a card switched to; it starts without context', {
                  cardId: opts.cardId,
                  error: errorText(err),
                });
                return undefined;
              }
              return briefing?.text;
            }
          : undefined;
      // ── A DISPATCH CHOSE ITS AI ("Run it on", E40 item 13, #1296) ─────────
      //
      // A brand-new dispatched card starts on the AI the dispatch was prepared
      // for, which may not be the default. Only for a card with no `prior`: a
      // dispatched card that already started keeps the provider it persisted,
      // like every other card (`planSessionStart`'s first rule).
      //
      // ⚠️ RE-CHECKED AND REFUSED, NOT FALLEN BACK. `prepare` checked it, but an
      // AI can stop being registered between the dialog and the spawn, and the
      // plan's own answer to an unregistered provider is "use the default" —
      // which is right for a card persisted under a removed adapter and wrong
      // here: the user asked for a review by a DIFFERENT AI, and running it on
      // the author's own instead would look like exactly what they asked for.
      const dispatchedOn = dispatch && !prior ? dispatch.providerId : undefined;
      //
      // NAMED, NOT A BARE NULL (#1318). The card's generic "did not start" copy
      // blames a missing folder; this answer lets it say which AI is gone and
      // offer Settings → AIs. Still before the point of no return, so the
      // briefing is not spent and Try again (once the AI is back) carries it.
      if (dispatchedOn !== undefined && !deps.isRegisteredProvider(dispatchedOn)) {
        // for its LOG LINE only — the answer is the named one below, not its null
        refuse('sessions:create', 'the AI this dispatch was prepared for is no longer set up', {
          cardId: opts.cardId,
          provider: dispatchedOn,
        });
        const notStarted: SessionNotStarted = {
          notStarted: { reason: 'ai-missing', aiName: dispatch?.providerName || dispatchedOn },
        };
        return notStarted;
      }
      // Asked ONCE, here, and the answer is used again where the mode is chosen
      // and where the task goes in: one answer cannot disagree with itself.
      // Guarded, because this runs before the spawn and nothing about a started
      // session may cost a card its start (fail-open): unreadable is "not a
      // started session".
      let started: ReturnType<NonNullable<typeof deps.startedSessions>['peek']>;
      try {
        started = deps.startedSessions?.peek(opts.startId, opts.folder, opts.cardId);
      } catch (err) {
        log.error('could not check whether a card is a started session; starting it as an ordinary one', {
          cardId: opts.cardId,
          error: errorText(err),
        });
        started = undefined;
      }
      // A PM nobody has written to stays as it is: showing its card costs the user
      // nothing (issue 2254). `PmSessions.isIdle` never throws.
      if (!started && deps.startedSessions?.isIdlePm?.(opts.cardId)) return { notStarted: { reason: 'pm-idle' as const } };
      // ...and a PM is never started on another AI than its own because that one is
      // gone from Settings (issue 2345): the user picks what it goes on with.
      if (isPmCard && prior && !registeredHere(prior.identity.providerId)) {
        refuse('sessions:create', 'the AI of a PM is not available in this run', { cardId: opts.cardId, provider: prior.identity.providerId });
        return { notStarted: { reason: 'ai-missing' as const, aiName: aiNameOf(prior.identity.providerId, prior), pm: true as const } };
      }
      const startedOn = started?.ai;
      // ASK the provider what this session start involves; do not assume Claude
      // (P2-E15-01, §5.3). Everything Claude-shaped that used to be inline —
      // the provider id, hook settings, the transcript root, resume
      // eligibility — is a declared capability now.
      const plan = planSessionStart(
        {
          capabilitiesOf: deps.capabilitiesOf,
          isRegistered: deps.isRegisteredProvider,
          // "the provider a card without one runs on" — for a dispatched card,
          // the one the dispatch chose (checked registered just above).
          // A held start may name its AI too (issue 2143): a PM session and its
          // worker sessions run on Claude whatever the user's default is.
          defaultProviderId:
            dispatchedOn !== undefined
              ? () => dispatchedOn
              : startedOn !== undefined && deps.isRegisteredProvider(startedOn)
                ? () => startedOn
                : deps.defaultProviderId,
          folder: opts.folder,
          // where else this card's conversation may be filed (#1616, #1643):
          // the worktree its agent last worked in, which the CLI moved the
          // transcript into
          conversationFolders: otherConversationFolders(prior, opts.folder),
          // ...and, for a pick, where the History row said it is (#1643)
          ...(pickedFiledUnder ? { requestedFiledUnder: pickedFiledUnder } : {}),
          // Honoured only for a card with no conversation of its own — the plan
          // enforces that, not this call site, so the rule holds for every
          // caller rather than for this one.
          requestedConversationId: picked,
          // §5.5 Level 3. Like the pick above, the plan enforces "only for a
          // card with no conversation of its own" — not this call site — so the
          // rule holds for every caller rather than for this one.
          requestedFork: forkFrom,
          prior: {
            providerId: prior?.identity.providerId,
            nativeSessionId: prior?.nativeSessionId,
            // the ancestors this card forked from, so a resume that never got a
            // turn can fall back to the conversation that is really there (#484)
            nativeSessionLineage: prior?.nativeSessionLineage,
            // NOT `cededNativeIds` (#539), and its absence here is the decision
            // rather than an oversight: a conversation this card gave up to a
            // duplicate is neither a resume candidate nor a licence to go
            // looking for a replacement. The long version is at the adoption
            // branch in `start-plan.ts`.
          },
          // Only read when the chain came up empty and the provider offers to
          // look — every id every card points at, heads and ancestors alike, so
          // the search cannot hand back a conversation someone else is in. The
          // plan splits this card's own ids back out of it.
          //
          // Safe to read as one synchronous snapshot: nothing yields between the
          // plan and the `persist.upsert` below, so two orphaned cards in the
          // same folder cannot both be told about the same conversation.
          //
          // CEDED IDS COUNT AS CLAIMED (#539). A card that gave a conversation
          // up still holds the pointer, and the id is normally in the KEEPER's
          // chain too — but close the keeper and it would become unclaimed to
          // everyone, so an unrelated orphan in the same folder could adopt the
          // conversation the ceding card is waiting to be given back.
          claimedNativeIds: () =>
            deps.persist
              .list()
              .flatMap((s) => heldNativeIds(s)),
          // a degraded capability is never silent — the card still starts. A
          // callback rather than reading plan.warnings: two of the decisions
          // are lazy and fire long after this line.
          onDegraded: (reason) => log.warn('session start degraded', { cardId: opts.cardId, reason }),
          // §5.4's Session Bus (P2-E11-03). Undefined in any wiring that has no
          // `BusHost` — the e2e harness, the check scripts — and a session
          // without one simply has no siblings to talk to.
          mcpHost: deps.bus,
          // the first start after an AI switch only (#1294) — see `arrival`
          openingContext,
        },
        hooks
      );
      // The divider for the conversation this card is going into (#1294): the
      // latest switch INTO the AI it starts on. Read against `plan.providerId`,
      // not the card's stored one: a card whose AI is gone falls back to the
      // default, and a divider claiming an arrival there would be false.
      const divider = arrivalMark(
        prior && { ...prior, identity: { ...prior.identity, providerId: plan.providerId } }
      );
      const dividerBlock = divider ? { kind: 'ai-switch' as const, aiSwitch: divider } : undefined;
      let dividerPlaced = false;
      // ...and whether THIS start is the one that switch was waiting for
      const arrived = arrival && arrival.to.providerId === plan.providerId ? arrival : undefined;
      const arrivedAt = new Date().toISOString();
      // THE PICK DID NOT RESOLVE, so nothing starts (P2-E20-01, §5.33).
      //
      // The transcript is gone, the directory would not list, or the provider
      // cannot resume at all. Every other declined resume on this path falls
      // through to a fresh session, which is right when nobody named one; here
      // somebody did, and §5.33 requires that an entry which cannot be resumed
      // "says so and why, and is never a dead click". The renderer turns this
      // `null` into that sentence.
      if (plan.requestedUnavailable) {
        return refuse('sessions:create', 'the picked conversation could not be resumed', {
          cardId: opts.cardId,
          folder: opts.folder,
          conversation: picked ?? '',
        });
      }
      if (opts.onlyResume === true && !plan.resumeSessionId) {
        return refuse('sessions:create', 'the conversation of this card could not be opened again', {
          cardId: opts.cardId,
          folder: opts.folder,
        });
      }
      // THE FORK COULD NOT BE SET UP, so nothing starts (§5.5 Level 3).
      //
      // Its own refusal rather than sharing the pick's, because the sentences
      // differ and the user's next move differs with them: a conversation that
      // could not be opened versus a session that could not be forked. Same
      // no-fall-open rule — somebody asked for a specific conversation's
      // history, and an empty session in the right folder looks like it was lost.
      if (plan.forkUnavailable) {
        return refuse('sessions:create', 'that session could not be forked', {
          cardId: opts.cardId,
          folder: opts.folder,
          conversation: forkFrom?.sourceSessionId ?? '',
        });
      }
      // ...AND NOT ONE ANOTHER CARD IS ALREADY IN (#539's hazard, new door).
      //
      // Measured 2026-08-15: plain `--resume` APPENDS to the transcript rather
      // than forking it, so two cards resumed into one conversation both write
      // one file. The repair sweep is fenced against creating that state; a
      // user-driven picker is a second way in, and the list marking a row
      // `claimed` is a courtesy — this is the guard. Ceded ids count as held,
      // for #539's own reason: the card that gave one up is waiting to be given
      // it back.
      //
      // Gated on the PLAN'S DECISION, not on the wire value. `resumeConversationId`
      // is a dockview panel param, so it is serialized into the saved layout and
      // re-sent on every remount and every relaunch — it is not the one-shot it
      // reads like. Gating on "the renderer mentioned an id" would therefore keep
      // testing a card against a conversation it already legitimately owns, and
      // the day another card acquires that id (the #539 cede path is the live
      // example) the ORIGINAL card would be refused for ever. `resumedVia ===
      // 'picked'` fires exactly when a pick is about to be used, which is the
      // only moment the question means anything; a card resuming its own chain
      // is already fenced by `claimedNativeIds` on the adoption path.
      if (plan.resumedVia === 'picked' && picked !== undefined) {
        const heldByAnother = deps.persist
          .list()
          .some(
            (s) =>
              s.id !== opts.cardId &&
              heldNativeIds(s).includes(picked)
          );
        if (heldByAnother) {
          return refuse('sessions:create', 'another card already holds that conversation', {
            cardId: opts.cardId,
            conversation: picked,
          });
        }
      }

      const identity = {
        title,
        folder: opts.folder,
        providerId: plan.providerId,
        // stable across resumes: reuse the card's assigned accent
        // A DISPATCHED SESSION WEARS ITS ROLE'S COLOUR (P2-E13-03) — the
        // done-when's "visibly not the author". §5.15 says "icon/colour" and #946
        // explains why a template carries only the colour: a session has no
        // icon vocabulary (the project-type badge #946 named as the one slot was
        // removed outright in #1433), and colour is what the rail paints.
        //
        // AFTER `prior`, BEFORE `assignAccent`, and both halves matter. After
        // `prior` because a card keeps its accent across resumes and a restart must
        // not repaint it; before `assignAccent` because the whole point is that this
        // colour was CHOSEN, and the auto-assigner picks the least-used one instead.
        // A template with no colour falls through to exactly what any new session
        // gets, which is the right answer for a user template nobody coloured.
        // ...and whichever of the three chose it, it is not yellowish (#1165).
        // The palette has none and saved sessions are moved when the file is
        // read, but a role template is a hand-editable record with its own
        // colour, and this is the one place all three sources meet.
        accentColor: outOfReserved(
          prior?.identity.accentColor ??
            dispatch?.template.accentColor ??
            assignAccent(manager.list().map((s) => s.identity.accentColor ?? '')),
          ACCENTS.map((a) => a.value),
          RETIRED_ACCENTS
        ),
      };

      // an existing card keeps its autonomy across resumes; a brand-new card
      // uses whatever the renderer sent, which is Settings ▸ Sessions ▸ New
      // sessions start in for a plain new card and ask for every other (#1804;
      // it was the title-bar chip's choice until #1434). So the setting only
      // affects NEW sessions and never silently changes a running one.
      //
      // VALIDATED like `setAutonomy` (#691, §5.29): the shared guard, so the
      // vocabulary cannot drift. But reject the VALUE, not the spawn — this
      // field is optional, and refusing the whole create over a malformed
      // autonomy would turn a bad byte into a card that cannot start (the
      // anti-fail-open direction #347's refusal comments warn about). Invalid
      // reads as absent: the session starts on the manager's default, exactly
      // as if the chip had never spoken, and the log says what was dropped.
      const wireAutonomy = isAutonomyMode(opts.autonomy) ? opts.autonomy : undefined;
      if (opts.autonomy !== undefined && wireAutonomy === undefined) {
        log.warn('sessions:create sent an unknown autonomy; ignoring it', {
          cardId: opts.cardId,
          autonomy: String(opts.autonomy),
        });
      }
      // A DISPATCH BEATS WHAT THE RENDERER SENT (P2-E13-03; that was the title-bar
      // chip then, it is the new-session setting now), and loses to the card's own
      // stored value for the reason above it: the setting describes what the USER's
      // next session should be, and a dispatched session is not the user's next
      // session — it is a role, and #946 chose that role's autonomy deliberately
      // ("the quiet end of the range", because nobody is watching). Dispatching a
      // Code Reviewer while new sessions start in `auto-edit` must not produce an
      // auto-edit reviewer.
      //
      // `prior` still wins, so a dispatched card that crashes and restarts keeps
      // the autonomy it was running at rather than being re-derived from a template
      // that may since have been edited.
      //
      // A SESSION STARTED BY A SESSION (issue 1824) starts in the mode main
      // decided for it: its starter's, or a stricter one the starter asked for.
      // It beats what the renderer sent for the same reason a dispatch does (the
      // window sends ask for every card that is not the user's own plain new
      // session), and the same `peek` that will hand this card its task further
      // down checks that the start really is this card's.
      //
      // (`started` was read above the plan, which needs the AI it names.)
      let autonomy = prior?.autonomy ?? dispatch?.template.autonomy ?? started?.mode ?? wireAutonomy;
      // ...and one on another AI than Claude is never in more than its PM has now
      // (issue 2430), at a later start either. A held start was capped by `peek`.
      // Nor is one the user has just moved to Claude, at the start that takes it there:
      // its mode may be from an AI only a PM in full-auto can use. After that Claude's own
      // modes are left alone.
      // Nor is a worker on Claude whose PM runs on another AI (issue 2345).
      const other = plan.providerId !== CLAUDE_PROVIDER_ID;
      const pmCard = other || arrived || pmOnOther(prior) ? prior?.startedBy?.cardId : undefined;
      if (pmCard !== undefined && deps.startedSessions?.workerMode) autonomy = deps.startedSessions.workerMode(pmCard, autonomy);
      // a PM on another AI is held to the mode on its card as its worker sessions are
      const startedOnOther = other && (pmCard !== undefined || started?.worker === true || isPmCard);

      // ── THE PERSON'S OWN CLAUDE OPTIONS (issue 1651) ─────────────────────
      //
      // The card's own, kept across resumes like its autonomy; else, for a
      // brand-new card, what the new-session dialog sent; else the setting,
      // read NOW, so a card with none of its own follows the setting at each
      // start. Untrusted at every source (the workspace file is hand-editable),
      // so checked here; a refused line is DROPPED with a log line rather than
      // refusing the start (P6), the same posture as `autonomy` above. The
      // adapter checks again at the argv. Claude only.
      const wireExtra =
        !prior?.claudeExtraArgs && Array.isArray(opts.claudeExtraArgs) ? storedExtraArgLines(opts.claudeExtraArgs) : undefined;
      const ownExtra = prior?.claudeExtraArgs !== undefined ? storedExtraArgLines(prior.claudeExtraArgs) : wireExtra;
      let extraArgs: string[] = [];
      if (plan.providerId === CLAUDE_PROVIDER_ID) {
        let source = ownExtra;
        if (source === undefined) {
          try {
            source = deps.claudeExtraArgs?.get() ?? [];
          } catch (err) {
            log.warn('could not read the extra Claude options; starting without them', { error: errorText(err) });
            source = [];
          }
        }
        const check = checkExtraArgs(source);
        if (check.problems.length > 0) {
          log.warn('some extra Claude options were refused; the session starts without them', {
            cardId: opts.cardId,
            refused: check.problems.map((p) => `${p.reason}: ${p.line}`),
          });
        }
        extraArgs = check.usable;
      }

      // What a worker session with a start command is told (issue 2145): from
      // the start main is holding, or kept on the card from an earlier one. The
      // same words go in at every launch, a resume included.
      //
      // A worker session that the user has moved to another AI gets the words one
      // started there would have had (issue 2344): what was in its first message, or
      // was written for the AI it left, is not in this conversation.
      const had = typeof prior?.standing === 'string' ? prior.standing : undefined;
      const moved = arrived ? deps.startedSessions?.movedWords?.(opts.cardId, plan.providerId, had) : undefined;
      const kept = started?.standing ?? moved ?? had;
      // ...and what a PM is told (issue 2254), made anew at every start: the CLI
      // uses it for a new conversation, and an old one keeps what it began with.
      const standing = deps.startedSessions?.pmStanding?.(opts.cardId) ?? kept;

      // WHICH TRANSPORT THIS SPAWN ASKS FOR, most specific first:
      //
      //  1. the CARD's own stored choice (P2-E18-08b) — an explicit answer
      //     from the user, and it wins over everything, including Terminal;
      //  2. the env escape hatch, which predates the setting and can now
      //     force EITHER transport (#381);
      //  3. Direct, the default for a card that has never chosen (#381).
      //
      // Absence in the record is "never chose", not "chose Terminal": we do
      // not write the default onto the card, so a card follows whatever the
      // default is at the time it starts. That is what makes this one line
      // move every untouched card, which is the point of the issue.
      //
      // The adapter still has the final say — it answers in the recipe, and one
      // that asks for a transport this host does not implement is refused by name
      // at the seam (`UnknownTransportError`) rather than silently downgraded.
      //
      // TWO OF THE THREE TERMS ARE GONE (#952): the app-wide
      // `SWITCHBOARD_TRANSPORT` override no longer exists, and the trust pre-write
      // that was the second reader of this value no longer runs. What is left is a
      // card's stored choice over the default, which is one value — kept as an
      // expression rather than a constant because it is the precedence a second
      // provider adapter reintroduces, and `sessions:cards` reports the same
      // expression so the two cannot disagree (#397).
      const spawnTransport = prior?.transport ?? DEFAULT_SESSION_TRANSPORT;

      // ── A DISPATCH NEEDS A TYPED-MESSAGE TRANSPORT (P2-E13-03) ───────────
      //
      // The briefing arrives as the session's own first prompt, and the only way
      // main can write a prompt into a session is `SessionManager.submitPrompt`,
      // which needs a stream handle — `handle.send`. On a PTY there is none: the
      // prompt is keystrokes, and the only thing that can type them is a renderer
      // with a terminal attached, which is a second delivery path for one message.
      //
      // REFUSED BEFORE THE SPAWN rather than after. Starting the session and
      // finding out afterwards leaves a live card with a role, a colour and no
      // instruction — which looks exactly like a dispatch that worked and is the
      // one outcome worth spending a refusal on. The card shows its honest
      // never-started overlay instead.
      //
      // Unreachable on any default configuration: Direct has been the default since
      // #381, and the only ways here are a card whose stored transport is `pty` or
      // an app started with `SWITCHBOARD_TRANSPORT=pty` — both of which are
      // deliberate developer choices, and #952 is the ticket that deletes the PTY
      // stack outright.
      if (dispatch && spawnTransport !== 'stream') {
        return refuse('sessions:create', 'a dispatch needs the Direct transport', {
          cardId: opts.cardId,
          templateId: dispatch.template.id,
          transport: spawnTransport,
        });
      }

      // ── NO AUTO-TRUST WRITE SINCE #952 ───────────────────────────────────
      //
      // `plan.ensureTrusted` wrote `hasTrustDialogAccepted: true` into the user's
      // real `~/.claude.json` — a permanent edit to a file that outlives the app —
      // to pre-empt the question Claude Code would otherwise ask in its TUI. It ran
      // only for a PTY spawn, and there is no PTY spawn.
      //
      // WHY THAT IS A DELETION AND NOT A GAP, measured three times (#384 twice,
      // and the #397 probe on 2026-08-13 against claude 2.1.226): a stream-json
      // session in a never-trusted folder simply RUNS. No prompt, project settings
      // load, project hooks fire, and the CLI records nothing about the folder. So
      // on this transport the write bought nothing — and #397 exists because it
      // also COST something, accepting the folder for good before the user could
      // ever be asked.
      //
      // The `trust` capability itself (§5.23, `extensibility.md`) and
      // `providers/trust.ts`'s `ensureFolderTrusted` are left in place as a
      // contribution point: §5.3 admits a provider whose CLI does ask. Nothing
      // calls them today, and that is worth a follow-up rather than a silent
      // deletion of a documented seam.
      const canResume = !!plan.resumeSessionId;
      // THE SPAWN ITSELF, and the last thing here that can fail (#347).
      //
      // `SessionManager.create` throws for a provider adapter it does not have,
      // a transport it cannot resolve, and a `spawn` that fails — all three
      // deliberately, and all three are correct for a main-process caller. They
      // are wrong for the renderer, which never sees the message: the broker
      // does not catch, so the reason went to Electron's stderr and the card
      // showed a bare "Session ended". `error` and not `warn`, unlike the
      // validation refusals above: those are input we declined, this is a start
      // that should have worked. `error` is what makes it look for the cause.
      // THE POINT OF NO RETURN, so this is where a dispatch is spent
      // (`DispatchRegistry`). Every refusal is behind us; the only thing left that
      // can fail is `manager.create` itself, and its catch says what a briefing
      // lost there costs.
      if (dispatch) deps.dispatches?.consume(opts.dispatchId);
      const resumeSettings = keptSettingsFor(prior, plan.resumeSessionId, plan.forkSession);
      let record: SessionRecord;
      try {
        record = manager.create(identity, {
          // no hook capability = nothing injected and no token registered
          settingsFor: plan.buildSettings,
          // ...and the same absence means there is nothing to give back if the
          // start throws. The pair travels together (#470).
          releaseSettingsFor: plan.releaseSettings,
          // no `mcp` capability, or no bus wired = no config and no flag
          // (P2-E11-03). Undefined here is the byte-identical pre-E11 spawn.
          mcpConfigFor: plan.buildMcpConfig,
          // ...and its undo, on every path where `create` throws after the
          // attach opened an endpoint. The pair travels together (#763 review;
          // an earlier version had no undo and leaked a listener and a live
          // token per failed start).
          releaseMcpFor: plan.releaseMcpConfig,
          autonomy,
          ...(startedOnOther ? { started: true } : {}),
          ...(looked ? { looked } : {}),
          // issue 1651: checked above, and again by the adapter
          ...(extraArgs.length > 0 ? { extraArgs } : {}),
          ...(standing ? { appendSystemPrompt: standing } : {}),
          resumeSessionId: plan.resumeSessionId,
          // What this card kept for THAT conversation (#1317) — the model and
          // effort an ACP `session/load` would otherwise reset. Never handed to
          // a different conversation, and never to a fork.
          ...(resumeSettings ? { resumeSettings } : {}),
          // §5.5 Level 3. Undefined on every ordinary start, so the spawn recipe
          // is unchanged for any session that is not a fork.
          forkSession: plan.forkSession,
          forkSessionId: plan.forkSessionId,
          // Resolved above the trust step — see `spawnTransport` for the
          // precedence and why it is one value rather than two.
          transport: spawnTransport,
        });
      } catch (err) {
        // The manager adds no record when spawn fails ("no orphan record: it was
        // never added"), and nothing is bound until `bindLive` below, so there
        // is nothing to unwind here.
        log.error('sessions:create could not start the session', {
          cardId: opts.cardId,
          folder: opts.folder,
          provider: identity.providerId,
          error: errorText(err),
        });
        // AND THE BRIEFING WAS ALREADY SPENT, which is worth its own line rather
        // than being inferred from the two above. The card shows "never started"
        // with a Try again button, and pressing it starts an ORDINARY session —
        // there is no briefing left to give it. Re-arming the entry instead would
        // put back exactly the double-brief hazard single use exists to prevent, on
        // a path that only a failed spawn reaches. So: say so loudly, and the user
        // dispatches again, which is one gesture.
        if (dispatch) {
          log.error('the dispatch briefing was lost with that failed start — dispatch again', {
            cardId: opts.cardId,
            templateId: dispatch.template.id,
          });
        }
        return null;
      }
      bindLive(record.id, opts.cardId);
      try {
        deps.onFolderSettings?.(opts.cardId, identity.providerId, record.folderSettings);
      } catch (err) {
        log.warn('could not say what a folder\'s own settings are', { cardId: opts.cardId, error: errorText(err) });
      }
      // ── THE MODEL AND EFFORT IT MUST BE ON BEFORE ITS FIRST TURN ─────────
      //
      // One of two sources, never both. A session another session started
      // runs on what its starter asked for (#1809); its card is always a new
      // one, with no level of its own to keep yet. Any other card is put back
      // on the effort level it keeps (issue 1875): picked on its chip, or the
      // one a start confirmed (issue 1860). Main does it, not the chip,
      // because the chip exists only while the card's Session view is on
      // screen, and a session started with it off screen (the card showing
      // its Diff, say) can be handed a prompt before anyone looks.
      //
      // (An ACP agent also puts back what it kept for the conversation it
      // resumes, #1317; this set lands after that one and wins, exactly as
      // the chip's did when it was the chip that put the level back.)
      //
      // FIRST, right after the bind: the request is written now (an async
      // function runs to its first await), ahead of every prompt below, and
      // `holdPrompts` keeps any prompt — the briefings below, the composer, a
      // sibling's message — from overtaking its answer. The hold lifts when
      // the setting answers, or at the cap, whichever is first; a level the
      // session refuses or never confirms costs it nothing but the level
      // (fail-open), and the chip shows what it is really on.
      const startWants = started?.settings?.model || started?.settings?.effort ? started.settings : undefined;
      let restore: string | undefined;
      if (!started) {
        try {
          restore = deps.savedEffort?.(opts.cardId);
        } catch (err) {
          log.warn('could not read the effort level this card keeps; it starts on the usual one', {
            cardId: opts.cardId,
            error: errorText(err),
          });
        }
      }
      let settling: Promise<string[]> | undefined;
      // A START COMMAND IS LOOKED FOR BEFORE IT IS SENT (issue 2145). The CLI
      // has no error for a name it does not know: the text goes to the model as
      // an ordinary prompt, which then guesses. So the session is asked which
      // commands it has, after its settings and before its first prompt.
      let noCommand: string | undefined;
      const command = started?.command;
      if (startWants || restore || command) {
        const wants = startWants ?? (restore ? { effort: restore } : undefined);
        settling = wants ? applyStartSettings(startSettingsControls, record.id, wants) : Promise.resolve([]);
        if (command) {
          settling = settling.then(async (problems) => {
            const has = await hasCommand(manager, record.id, command);
            if (has === false) noCommand = command;
            if (has !== null) return problems;
            // unreadable is not "missing": the command goes in, and the starter hears it was not checked
            log.warn('could not read which commands a session has; its start command goes in unchecked', { cardId: opts.cardId, command });
            return [...problems, `switchboard could not check that Claude has the command /${command} there`];
          });
        }
        manager.holdPrompts(
          record.id,
          settling,
          (wants ? settingsHoldMs(wants) : 0) + (command ? SETTINGS_ROUND_TRIP_MS : 0) + (startWants && startedOnOther ? OTHER_AI_OPENS_MS : 0)
        );
        if (restore) {
          const level = restore;
          void settling.then((problems) => {
            // `info`, not `warn`: a model without that level refuses it on
            // every start, and the chip already shows what is in force
            if (problems.length > 0) {
              log.info('the effort level this card keeps was not put back', { cardId: opts.cardId, level, problems });
            } else {
              log.info('effort level put back', { cardId: opts.cardId, level });
            }
          });
        }
      }
      // Remote Control by the setting (#1847). After the bind, so the badge's
      // push finds its card; it only writes a request and returns.
      remoteControlAuto.started(record.id, started?.phoneName);
      noteClashFolder(record.id);
      // A provider with no transcripts is never watched at all — the session is
      // a terminal and nothing more, which is what §5.3 promises degrading
      // looks like. Otherwise pass the resumed conversation id, so the watcher
      // may adopt ITS OWN pre-existing transcript (and replay history into the
      // Session view).
      if (plan.transcriptsRoot !== undefined) {
        const watching = transcripts.watch(record.id, {
          cwd: opts.folder,
          // ⚠️ THE FORK'S OWN ID, NEVER THE SOURCE'S (§5.5 Level 3).
          //
          // `plan.resumeSessionId` on a fork is ANOTHER CARD'S conversation — it
          // is there for argv and nothing else. Watching it would point this
          // card at the source's transcript, so two cards would tail one file
          // and this card's Feed would fill with a conversation it is not in.
          // The forked id is what the CLI announces on `system:init` (measured,
          // 2.1.272), so the watch and the session agree from the first frame.
          nativeSessionId: plan.forkSessionId ?? plan.resumeSessionId,
          projectsRoot: plan.transcriptsRoot,
          // ALWAYS FALSE SINCE #952, and NOT removed, because the watcher's
          // default is the other way and this is the line that says which source
          // owns the Feed.
          //
          // A session's Feed comes from its typed messages (P2-E18-10), so the
          // transcript must not derive blocks as well — the two sources would
          // interleave and every block would appear twice. The WATCH itself
          // stays, and that is the part worth not losing: usage totals, the
          // native id for `--resume`, and the drift detector are all still
          // wanted, and the CLI writes the JSONL in stream mode too (S-10).
          //
          // ⚠️ `'sidechains'`, NOT `false`, SINCE #977 — and the two used to be
          // the same value, which is the bug. What this line MEANT was "do not
          // double the main conversation". What it DID was switch derivation off
          // for every file the session owns, including
          // `<native-id>/subagents/agent-*.jsonl` — so #788's captioned subagent
          // runs went invisible on the default transport (#381) and everywhere
          // after the PTY was deleted (#952), with the renderer intact and
          // nothing feeding it.
          //
          // The stream does NOT carry that content: `--forward-subagent-text` is
          // off, and measured, only the subagent's SEEDING prompt arrives
          // without it (`spike/findings/e18-977-stream-sidechains.md`). The
          // files do, in full, with `agentId` and `attributionAgent` — and the
          // watcher was already tailing them, because the drain is ungated.
          deriveFeed: 'sidechains',
          // Undefined for a provider that declares no `titles` capability, and
          // the watcher then inspects no line for one — "starts no title watch
          // at all" (P2-E7-06). Not conditional on the transport: the CLI
          // writes the same JSONL in stream mode (S-10), and unlike the Feed
          // there is no second source of titles to collide with.
          readTitle: plan.readTitle,
          // what this session's subagent lines are read through before they
          // reach the stream Feed (#1303); undefined = they are not
          readEntry: plan.readEntry,
          // where else the conversation may be filed (#1616, #1643) — the
          // same list the resume check looked in. ONLY for a resume: a fresh
          // session has no id yet and binds on folder alone, so an old
          // worktree in this list could hand it another session's transcript.
          ...(plan.resumeSessionId && !plan.forkSession
            ? {
                alsoFolders: otherConversationFolders(
                  plan.resumeFolder ? { ...(prior ?? { identity: { folder: opts.folder } }), filedUnder: plan.resumeFolder } : prior,
                  opts.folder
                ),
              }
            : {}),
        });
        // the watcher refuses a root it cannot poll safely. Say so against the
        // CARD — a warning keyed by a live session id, in the transcripts log,
        // is not something anyone can connect to "the Session tab is empty".
        if (!watching) {
          log.warn('provider declares transcripts but the root was refused', {
            cardId: opts.cardId,
            root: plan.transcriptsRoot,
          });
        }
        // ...which leaves a RESUMED stream session with no source of history at
        // all, and that is #395: `--resume` restores the model's context and
        // re-sends none of it, the line above forbids the transcript from
        // deriving, and the card opens blank as if it had been wiped. Replay the
        // conversation into the Feed once, here, from the same JSONL the
        // watcher would have read.
        //
        // HERE, and not later, is the seam: nothing has yielded to the event
        // loop since the spawn, so `StreamFeed` has been offered no message for
        // this session and cannot be. Everything on disk is numbered below
        // everything the stream will say — no duplicate at the join, and no gap.
        //
        // Gated on `watching` as well: the watcher refuses a root it cannot
        // poll SAFELY (a relative path it would crawl from the process cwd —
        // §5.29's boundary check, sitting there because Phase 4 makes that
        // string third-party). Reading a transcript out of a root the host has
        // just declared unusable would make the refusal mean two different
        // things on two paths.
        //
        // And on the provider having a READER (#1303): the Feed reads no
        // transcript format itself, and a provider that declares transcripts
        // without saying how to read a line gets no replay rather than having
        // its history read as Claude's. Its AI-switch divider is then placed
        // below, as for any resume the transcript did not replay.
        if (
          watching &&
          record.transport === 'stream' &&
          plan.resumeSessionId &&
          plan.readEntry &&
          deps.streamFeed
        ) {
          // A FORK REPLAYS THE SOURCE'S TRANSCRIPT, from the SOURCE'S FOLDER.
          //
          // Both halves are deliberate. The fork's own transcript does not exist
          // yet at this instant — the CLI writes it on the first turn — so
          // replaying "this card's conversation" would find nothing, and a
          // session whose whole selling point is that it CARRIES the history
          // would open with an empty Feed while the model silently knew
          // everything. Reading the source instead shows the user exactly what
          // the model was handed. It is a read of another card's file and
          // nothing more: `replayResumedHistory` opens it `'r'` and closes it,
          // and the source card keeps tailing its own copy undisturbed.
          const from = plan.forkSession && forkFrom ? forkFrom : null;
          const replayed = replayResumedHistory(deps.streamFeed, log, {
            sessionId: record.id,
            projectsRoot: plan.transcriptsRoot,
            // a fork reads its source; a resume reads wherever the check found
            // the conversation filed (#1616, #1643)
            folder: from ? from.sourceFolder : (plan.resumeFolder ?? opts.folder),
            nativeSessionId: from ? from.sourceSessionId : plan.resumeSessionId,
            readEntry: plan.readEntry,
            // where the switch into this AI happened, by time (#1294)
            markers:
              dividerBlock && divider ? [{ at: Date.parse(divider.at), block: dividerBlock }] : undefined,
          });
          // 0 = the replay threw or was refused, and placed nothing
          dividerPlaced = !!dividerBlock && replayed > 0;
        }
      }
      // An engine with no file for us to replay sends the conversation again
      // itself, or cannot (issue 2347): until it has said which, a reader of
      // this Feed must not take what is in it for the whole.
      if (record.transport === 'stream' && plan.resumeSessionId && !plan.transcriptsRoot) {
        deps.streamFeed?.reopening(record.id, plan.resumeSessionId);
      }
      // A divider the transcript replay did not place (#1294): at the top of a
      // FRESH conversation — everything in it came after the switch — or, for a
      // resume whose history the engine replays itself (an ACP `session/load`),
      // below that replay, where a switch back happened.
      if (dividerBlock && !dividerPlaced && record.transport === 'stream' && deps.streamFeed) {
        try {
          deps.streamFeed.placeMarker(record.id, dividerBlock, plan.resumeSessionId ? 'after-conversation' : 'now');
        } catch (err) {
          log.warn('could not place the AI-switch divider', { cardId: opts.cardId, error: errorText(err) });
        }
      }
      // SPREAD `prior` FIRST, then override only what this start actually
      // decides. This used to rebuild the record field by field, and every
      // PersistedSession field added afterwards had to be remembered here — so
      // `transport` was silently dropped on EVERY session start, including the
      // one at app launch, and the Direct-mode setting could not survive a
      // relaunch (#153 follow-up, found by Dan).
      //
      // Same defect shape as `reason` vanishing from the approval queue earlier
      // the same day: field-by-field copying makes a NEW field a decision,
      // which is good, and a FORGOTTEN field silent, which is the cost. Spread
      // then override pays that cost the other way round — a field is kept
      // unless someone means to change it, and forgetting is visible rather
      // than silent.
      // WHICH CONVERSATION IS *THIS CARD'S*, as opposed to which one the CLI was
      // pointed at. They are the same thing on every start except a fork, where
      // `resumeSessionId` is the SOURCE — another card's conversation, present
      // for argv and nothing else. Named rather than inlined into the spread
      // below, because `a ?? b ? c : d` is exactly the kind of expression a
      // later reader re-parses wrongly, and getting it wrong here writes
      // somebody else's conversation onto this card (see the note below).
      const ownConversationId = plan.forkSessionId ?? plan.resumeSessionId;
      // Through the work-place sanitizer (#1616): a card started IN the folder
      // its agent had moved to is simply home again.
      deps.persist.upsert(sanitizeWorkPlace({
        ...prior,
        id: opts.cardId,
        identity,
        layoutSlot: prior?.layoutSlot ?? 0,
        // Where it will work, and where its conversation is filed (#1616,
        // #1643) — `placeAfterStart` has the rules.
        ...placeAfterStart(prior, {
          runFolder: opts.folder,
          resumed: !!plan.resumeSessionId && !plan.forkSession,
          resumeFolder: plan.resumeFolder,
          isDirectory: isDirectorySync,
        }),
        // THE LINK IS NEVER DESTROYED HERE (#484).
        //
        // This line used to be `nativeSessionId: plan.resumeSessionId` —
        // "don't keep a stale id we just declined to resume". It was the wrong
        // conclusion from the right observation: a declined resume means we
        // could not resume that id THIS TIME, and the two reasons it can happen
        // are not the same. One is an id the CLI announced for a session that
        // never got a turn, so its transcript was never written; the other is a
        // `readdir` that failed for a second because something else had the
        // directory open. Writing `undefined`
        // turned either into a permanent severance — the card started fresh and
        // the only pointer to a conversation still sitting on disk was gone.
        //
        // So: resume resolved to an id (the head, an ancestor, or an adopted
        // conversation) → that id becomes the head and everything else drops
        // into the chain beneath it. Nothing resolved → the card keeps exactly
        // what it had, and the fresh session's `onNativeSessionId` will push
        // that down the chain when it announces its own id.
        // ⚠️ A FORK RECORDS ITS OWN NEW ID, NEVER THE ONE IT FORKED FROM.
        //
        // This is the single most dangerous line in the feature. `recordNativeId`
        // makes its argument the card's HEAD, and every "who holds this
        // conversation" question in the app — `claimedNativeIds`, the picker's
        // `claimed` badge, the #539 cede path, the orphan-adoption fence — reads
        // that chain. Writing the SOURCE id here would make this card claim a
        // conversation another card is actively in, and the two would then
        // contend for one transcript exactly as #484 describes. The fork's id is
        // the card's own conversation; the source's is somebody else's, and it
        // does not belong in this card's lineage at any depth.
        ...(ownConversationId
          ? recordNativeId(prior, ownConversationId)
          : {
              nativeSessionId: prior?.nativeSessionId,
              nativeSessionLineage: prior?.nativeSessionLineage,
            }),
        suspendedAt: prior?.suspendedAt ?? '',
        autonomy,
        // the card's OWN options (issue 1651): kept, or the ones this new card
        // was made with; absent keeps following the setting
        ...(ownExtra !== undefined ? { claudeExtraArgs: checkExtraArgs(ownExtra).usable } : {}),
        ...(kept ? { standing: kept } : {}),
        // the switch this start was waiting for has now arrived (#1294) — so a
        // later start, a relaunch included, is not briefed again
        // …and what that arrival WAS (#1295): a switch back resumed the AI's own
        // conversation; a briefing that could not be built is recorded so the
        // divider says the AI started without context
        ...(arrived
          ? {
              aiSwitches: patchMark(
                markArrived(prior?.aiSwitches, arrived.id, arrivedAt),
                arrived.id,
                // EVERY arrival records what it was, so a mark with none of these is
                // one written before #1295 and claims nothing (review finding)
                plan.resumeSessionId
                  ? { resumed: true }
                  : briefingFailed
                    ? { briefingFailed: true }
                    : plan.openingContext
                      ? {} // being briefed: `markArrived` below records it, or the failure
                      : { startedFresh: true }
              ),
            }
          : {}),
      }));
      // a start can hold it to less than was stored (issue 2345)
      if (prior && prior.autonomy !== autonomy && isAutonomyMode(autonomy)) publishCardMode(opts.cardId, autonomy);
      deps.noteRepo?.(opts.cardId, opts.folder);
      // THE CARD HAD A CONVERSATION AND THIS START IS NOT IN IT (#886).
      //
      // The third path that invalidates a conversation, and the one nothing was
      // watching. `/clear` and a mis-bind correction both fire a reset, which
      // `clearAutoLabelOnReset` is wired to; a refused resume fires nothing —
      // the decision was made up in `planSessionStart` and the card simply
      // starts fresh, with the old conversation's label still on it. Since #883
      // the instant label only ever fills a BLANK, so that label is not merely
      // wrong, it is PERMANENT: no later prompt can replace it.
      //
      // Reproduced by deleting `~/.claude/projects` between runs — the user
      // pruning their transcripts, which is the case `stream-resume.spec.ts`
      // exists for.
      //
      // AFTER the upsert above, and that order is load-bearing: the upsert
      // spreads `prior`, so a clear placed before it would be written straight
      // back from the stale copy.
      //
      // `ownConversationId` rather than `resumeSessionId`, because a FORK
      // continues the conversation its label describes and keeps it — the
      // source id is for argv, the fork's own id is the card's conversation.
      //
      // `resumeCandidates(prior)` rather than `prior.nativeSessionId`, because
      // that chain is exactly the set the plan just considered and declined,
      // ancestors included. A brand-new card has an empty one and is never
      // touched here, which is what keeps an ordinary first start silent.
      //
      // ⚠️ AN ADOPTION COUNTS AS "NOT IN IT", and it is the one case the gate
      // would otherwise miss (found in review). `resumedVia === 'adopted'` fires
      // EXACTLY when the card's own candidates all failed and the provider
      // found some other unclaimed conversation lying in the folder — so
      // `ownConversationId` is set and the plain gate would skip, while the card
      // is demonstrably in a DIFFERENT conversation from the one its label
      // describes. #886's done-when is "a card whose resume was refused does not
      // keep a label describing the conversation it could not reopen", and the
      // adopted card could not reopen it either. The label goes; the adoption
      // notice on screen is what tells the user why, and one prompt renames it.
      // `'picked'` needs no clause — the plan only honours a pick for a card
      // with no conversation of its own, so the second half is already false.
      //
      // ⚠️ THIS FIRES ON A TRANSIENT FAILURE TOO, and that is deliberate — read
      // it next to the `THE LINK IS NEVER DESTROYED HERE (#484)` note in the
      // upsert above, which is emphatic that a declined resume must NOT sever
      // the conversation link, because a `readdir` that failed for a second is
      // indistinguishable from a deleted transcript. The LABEL makes the
      // opposite trade on purpose: the card is showing an empty fresh session
      // either way, so the label is wrong right now whichever reason it was, and
      // an auto label costs one prompt to regenerate where an id costs a
      // conversation. Losing it to a one-second `readdir` failure is a fair
      // price for never wearing a permanent lie.
      if ((!ownConversationId || plan.resumedVia === 'adopted') && resumeCandidates(prior).length > 0) {
        clearAutoLabel(
          opts.cardId,
          plan.resumedVia === 'adopted'
            ? 'the card adopted a different conversation'
            : 'the conversation could not be reopened'
        );
      }
      log.info('session started for card', {
        sessionId: record.id,
        cardId: opts.cardId,
        folder: opts.folder,
        resumed: canResume,
        // `stored` is the ordinary resume; `lineage` and `adopted` are
        // recoveries, and which one it was is the difference between "came back
        // in the right conversation" and "came back in a plausible one" (#484)
        resumedVia: plan.resumedVia,
        // #1664: which conversation, and which newer ones it could not find.
        // A `lineage` resume with a non-empty `passedOver` is the card coming
        // back in an OLDER conversation than its newest; these say which.
        ...(plan.resumeSessionId ? { conversation: plan.resumeSessionId } : {}),
        ...(plan.passedOver.length > 0 ? { passedOver: plan.passedOver } : {}),
        ...(plan.locatedElsewhere ? { filedUnder: plan.resumeFolder } : {}),
      });
      // ADOPTION IS SAID ON SCREEN, not only here (#539). It is the one resume
      // outcome the code itself expects the user to want to check, and a card
      // that silently came back in a different conversation is indistinguishable
      // from the bug the sweep repairs. Fail-open like everything else on this
      // path: the session has already started, and a notice must not be able to
      // take it back down.
      if (plan.resumedVia === 'adopted' && plan.resumeSessionId) {
        try {
          deps.onHistoryRepair?.({
            kind: 'adopted',
            cardId: opts.cardId,
            cardTitle: identity.title,
            nativeSessionId: plan.resumeSessionId,
          });
        } catch (err) {
          log.warn('could not announce an adopted conversation', {
            cardId: opts.cardId,
            error: errorText(err),
          });
        }
      }
      // ── THE BRIEFING FOR A FIRST SWITCH TO THIS AI (#1294 hook, #1295) ────
      //
      // The dispatch path's rules, below, word for word: last, still inside the
      // synchronous stretch, isolated so a failed write cannot cost the card its
      // start. Present only when the plan kept it — a fresh first start after a
      // switch, with a briefing built (`main/index.ts` wires the hook).
      if (arrived && plan.openingContext) {
        let sent = false;
        try {
          sent = manager.submitPrompt(record.id, plan.openingContext);
          if (!sent) log.error('a switched-to session would not take its briefing', { cardId: opts.cardId });
        } catch (err) {
          log.error('briefing a switched-to session threw; the session is live anyway', {
            cardId: opts.cardId,
            error: errorText(err),
          });
        }
        try {
          const now = deps.persist.list().find((s) => s.id === opts.cardId);
          if (now) {
            deps.persist.upsert({
              ...now,
              aiSwitches: sent
                ? markArrived(now.aiSwitches, arrived.id, arrivedAt, {
                    turnsSummarised: briefing?.turnsSummarised,
                    briefingRef: briefing?.briefingRef,
                    ...(briefing?.summaryPartial ? { summaryPartial: true } : {}),
                  })
                : // built and then not taken: the AI has no context, say so
                  patchMark(now.aiSwitches, arrived.id, { briefingFailed: true }),
            });
          }
        } catch (err) {
          log.error('could not record the briefing on the card', { cardId: opts.cardId, error: errorText(err) });
        }
      }
      if (arrived) departedFeeds.delete(opts.cardId);
      // THE DIVIDER, LIVE (#1295). It was placed above from the mark as it stood
      // before this start, so it does not yet know what the arrival turned out
      // to be — briefed, resumed, or started without context. Re-drawn from the
      // stamped mark now, in the same synchronous stretch, so the panel's first
      // backlog read already has it (and any listener gets the update).
      if (arrived && record.transport === 'stream' && deps.streamFeed) {
        try {
          const stamped = deps.persist
            .list()
            .find((s) => s.id === opts.cardId)
            ?.aiSwitches?.find((m) => m.id === arrived.id);
          if (stamped) deps.streamFeed.updateMarker(record.id, { kind: 'ai-switch', aiSwitch: stamped });
        } catch (err) {
          log.warn('could not update the AI-switch divider', { cardId: opts.cardId, error: errorText(err) });
        }
      }
      // ── THE DISPATCHED SESSION'S OWN FIRST PROMPT (P2-E13-03, §5.15) ─────
      //
      // The item's done-when: *"the briefing arrives as the session's own first
      // prompt, NOT as a sibling message needing a keypress"*. §5.4's
      // never-auto-execute rule is about messages arriving at a session a human is
      // working in; this is a session that does not exist until this call, whose
      // whole reason for existing is this text, and the human already pressed the
      // button. So it goes in as a prompt — `delivery.ts`'s hold/submit split is
      // deliberately not on this path at all.
      //
      // LAST, and that ordering is the load-bearing part. Everything above has run:
      // the transcript watch is armed, the Feed is wired, the record is persisted
      // and the card is bound. Submitting earlier would race the first assistant
      // frame against the wiring that is supposed to render it — and the comment on
      // `replayResumedHistory` above makes the same argument from the other side
      // ("nothing has yielded to the event loop since the spawn").
      //
      // STILL INSIDE THE SYNCHRONOUS STRETCH, so no `await` and no `then`:
      // `submitPrompt` writes to the stream handle, which exists the moment the
      // process is spawned, and the CLI queues stdin until it is ready (S-11
      // watched a mid-turn message picked up 144 s later). There is nothing to wait
      // for and nothing to poll for — waiting for `system:init` would be a second
      // readiness model beside the one the transport already has.
      // ⚠️ ISOLATED, because this is the LAST thing on the spawn path and the
      // session is already live and bound by the time it runs. `submitPrompt`
      // writes to a freshly spawned process's stdin; a throw from there — a pipe
      // that died between the spawn and this line, an adapter that throws — would
      // leave this handler, the broker would reject `sessions:create`, and the
      // renderer would paint "Session ended — never started" over a session that
      // is running. That is the exact inversion this file argues against twice
      // (#347's note above `manager.create`, and the reap loop's fail-open): a
      // briefing that could not be delivered must not cost the card its start.
      if (dispatch) {
        try {
          const prompt = buildDispatchPrompt(dispatch.context, dispatch.template);
          const sent = manager.submitPrompt(record.id, prompt);
          if (sent) {
          // The deny-writes story, and it is narrow: an `ExitPlanMode` request from
          // this session is refused at once rather than held for five minutes and
          // then refused. Measured, not assumed — #948's probe, written up in
          // `spike/findings/e13-948-plan-unattended.md`.
          //
          // AFTER the submit, so a session that could not be briefed is not marked
          // as one nobody is watching: if the prompt did not land, the user is going
          // to have to come and look at this card, and the ordinary hold is what
          // tells them to.
            deps.streamPermissions?.setDispatched(record.id);
            // ...and the other half of "nobody is sitting in front of this": the
            // author it owes a result to (P2-E13-05). The same moment, because
            // the same fact starts both — and AFTER the submit for the same
            // reason, since a session that could not be briefed has nothing to
            // report and an event promising the author a review would be a lie
            // this module is in a position to know about.
            //
            // `dispatch.from` has been sitting in `PendingDispatch` since #948
            // labelled "for #951's lineage to pick up later". #950 got here
            // first; #951 will want it persisted, which is its call to make.
            deps.dispatchResults?.dispatched(record.id, dispatch.from, {
              reviewerName: identity.title,
              templateName: dispatch.template.name,
            });
            log.info('dispatch briefed', {
              sessionId: record.id,
              cardId: opts.cardId,
              templateId: dispatch.template.id,
              from: dispatch.from,
              source: dispatch.context.source,
            });
          } else {
          // NOT REACHABLE THROUGH THE REFUSAL ABOVE, which already turned away any
          // dispatch whose spawn transport was not `stream`. What is left is an
          // adapter that ANSWERED with a PTY recipe despite being asked for a
          // stream — only the fake providers do that today, both behind the
          // test/e2e gate. `error`, because the card is now live, wearing a role and
          // a colour, with no instruction in it: the one outcome that looks like a
          // dispatch which worked.
            log.error('a dispatched session would not take its briefing', {
              sessionId: record.id,
              cardId: opts.cardId,
              templateId: dispatch.template.id,
              transport: record.transport,
            });
          }
        } catch (err) {
          // The card is LIVE and bound; only the briefing failed. `error`, because
          // the outcome is the same one the `sent === false` branch above reports —
          // a session wearing a role with no instruction in it — reached a different
          // way, and nothing else in the app will notice.
          log.error('briefing a dispatched session threw; the session is live anyway', {
            sessionId: record.id,
            cardId: opts.cardId,
            templateId: dispatch.template.id,
            error: errorText(err),
          });
        }
      }
      // ── A SESSION ANOTHER SESSION STARTED (#1800) ────────────────────────
      //
      // The dispatch path's rules, above, word for word: the task goes in as
      // the session's own first prompt, last, inside the synchronous stretch,
      // and isolated so a failed write cannot cost the card its start. The
      // start is spent in `began` whether or not the prompt went in; when it
      // did not, the session that asked is told.
      if (started) {
        const liveId = record.id;
        const cardId = opts.cardId;
        // The starter's allow-all (issue 1824), before the task goes in, and
        // pushed to the window so the grant shows on the card, where the user
        // can take it back like any other.
        if (started.allowAll) {
          streamPermissions?.setAllowAll(liveId);
          pushGrants(liveId);
        }
        /** the task, then the record of it; `problems` is what it would not run on */
        const hand = (problems: string[]): void => {
          let sent = false;
          try {
            if (noCommand === undefined) sent = manager.submitPrompt(liveId, started.prompt);
            else log.warn('a start command does not exist in this session; nothing was sent', { cardId, command: noCommand });
            if (!sent && noCommand === undefined) log.error('a started session would not take its task', { cardId });
          } catch (err) {
            log.error('handing a started session its task threw; the session is live anyway', {
              cardId,
              error: errorText(err),
            });
          }
          try {
            deps.startedSessions?.began(started.startId, cardId, liveId, sent, problems, noCommand);
            // It died while its model and effort were being set. Its exit came
            // before the link existed, so nobody was told; now that there is a
            // link, say it ended rather than leave "sitting idle" standing.
            const now = manager.get(liveId);
            if (!sent && (!now || now.exitCode !== null)) deps.startedSessions?.ended(liveId);
            // The user typed into it while the command was being looked for:
            // it went to work before the link existed, so nobody heard that it
            // has something to do after all (issue 2145).
            else if (noCommand !== undefined && now?.status === 'working') deps.startedSessions?.statusChanged(liveId, 'working');
          } catch (err) {
            log.error('could not record a started session', { cardId, error: errorText(err) });
          }
        };
        // THE MODEL AND EFFORT IT WAS ASKED TO RUN ON (#1809) GO IN BEFORE THE
        // TASK, so its first turn is already on them. They were sent right
        // after the bind (`settling`, above). That takes control round-trips,
        // so this is the one place the task is NOT handed over in the
        // synchronous stretch: the start is claimed here (no second card can
        // take it meanwhile), this handler returns as it always did, and the
        // task follows when the settings have answered. Nothing above depends
        // on the order: by now the Feed is wired and the card is bound. A
        // setting that does not take never costs the session its task
        // (fail-open): it runs on its default, and the starter is told.
        if (settling) {
          deps.startedSessions?.claim(started.startId);
          void settling.then(hand, (err: unknown) => {
            // unreachable (it never throws), and the task must go in regardless
            log.error('applying a started session\'s model and effort threw', { cardId, error: errorText(err) });
            hand(['switchboard could not set the model and effort you asked for, so it may or may not be on them']);
          });
        } else {
          hand([]);
        }
      }
      try {
        deps.startedSessions?.opened?.(opts.cardId, record.id, !!plan.resumeSessionId);
      } catch (err) {
        log.warn('saying that a session has begun threw', { cardId: opts.cardId, error: errorText(err) });
      }
      // seed the card's display from the persisted record so nothing reads
      // empty while resuming
      //
      // ⚠️ RE-READ, rather than `prior` (#886). `prior` is the snapshot taken
      // before any of this ran, and the store hands out deep copies — so it
      // still carries the label `clearAutoLabel` just dropped, and returning it
      // would put the dead conversation's name straight back on the card.
      //
      // AND THE REPLY IS THE ONE THAT HAS TO BE RIGHT, rather than the push. A
      // first cut of this reasoned about ordering — the `sessions:taskLabel`
      // push goes out synchronously inside the handler, so the renderer clears
      // the header before this reply lands and `SessionGrid`'s
      // `if (record.taskLabel)` re-seeds it. True, but it is the weaker claim:
      // Electron does not document ordering between a `send` and an `invoke`
      // reply, and a card whose subscription mounts after this call misses the
      // push outright. A truthful reply needs neither guarantee.
      //
      // Reading the record the upsert just wrote is also what the line above
      // has always claimed to do; `prior` was a near-miss of it that nothing
      // could tell apart until a label started changing inside this handler.
      const shown = deps.persist.list().find((s) => s.id === opts.cardId);
      return {
        ...record,
        cardId: opts.cardId,
        priorUsage: prior?.usage,
        priorModel: prior?.model,
        priorCliCost: prior?.cliCost,
        priorEstimateUsd: priceOfCard(prior),
        autonomy,
        taskLabel: shown && visibleTaskLabel(shown, deps.autoLabels()),
      };
    };
  /** starts that wait for an answer about their folder, by card; a close reaches them here */
  const lookingForFolder = new Map<string, Set<{ closed: boolean }>>();
  /**
   * The folder is looked at first, and never by a question the whole app waits
   * for: a dead network share holds one for up to 21 seconds (issue 2190). On
   * the system's own disk one stat is as good, and the start stays one step,
   * unless an AI has settings of the folder's to read first.
   */
  const startCard = (e: Parameters<typeof createCard>[0], opts: Parameters<typeof createCard>[1]): ReturnType<typeof createCard> | Promise<ReturnType<typeof createCard>> => {
    const folder: unknown = opts?.folder;
    if (typeof folder !== 'string' || typeof opts.cardId !== 'string' || opts.cardId === '') return createCard(e, opts);
    const { cardId } = opts;
    // closed or removed while the start waited: going on would start a session on a
    // card the user closed, or write a card that is gone again
    const waiting = async <T>(until: Promise<T>, then: (got: T) => ReturnType<typeof startCard>): Promise<ReturnType<typeof createCard>> => {
      const start = { closed: false };
      const held = lookingForFolder.get(cardId) ?? new Set();
      lookingForFolder.set(cardId, held.add(start));
      let got: T;
      try {
        got = await until;
      } finally {
        held.delete(start);
        if (held.size === 0 && lookingForFolder.get(cardId) === held) lookingForFolder.delete(cardId);
      }
      if (start.closed) return refuse('sessions:create', 'the card was closed before its session began', { cardId });
      return then(got);
    };
    /** `gone`: as `createCard` takes it */
    const start = (gone?: { state: FolderState; else?: string }): ReturnType<typeof startCard> => {
      // the AI `start-plan.ts` will take, as far as it is known here
      const chosen = opts.dispatchId !== undefined || opts.startId !== undefined; // may name an AI of its own: all are asked
      const ai = deps.persist.list().find((s) => s.id === cardId)?.identity.providerId ?? (chosen ? undefined : deps.defaultProviderId());
      const look = gone && gone.else === undefined ? undefined : manager.lookBefore(gone?.else ?? folder, ai);
      return look ? waiting(look, (looked) => createCard(e, opts, gone, looked)) : createCard(e, opts, gone);
    };
    const own = onSystemDisk(folder) ? stateOnSystemDisk(folder) : undefined;
    if (own === 'there') return start();
    const recorded = deps.persist.list().find((s) => s.id === cardId)?.identity.folder;
    const other = recorded !== undefined && recorded !== folder ? recorded : undefined;
    const go = (state: FolderState, there: boolean): ReturnType<typeof startCard> =>
      state === 'there' ? start() : start({ state, ...(there ? { else: other } : {}) });
    if (own && (other === undefined || onSystemDisk(other))) return go(own, other !== undefined && isDirectorySync(other));
    const looked = async (): Promise<[FolderState, boolean]> => {
      const state = own ?? (await folderState(folder));
      return [state, state !== 'there' && other !== undefined && (await isDirectory(other))];
    };
    return waiting(looked(), ([state, there]) => go(state, there));
  };
  broker.handle('sessions:create', (e, opts: Parameters<typeof createCard>[1]) => {
    // a start that did not come about must not keep the next message from being sent (issue 2254),
    // nor leave a sleeping session to be started by being looked at (issue 2377)
    const answered = (): void => {
      if (typeof opts?.startId === 'string') deps.startedSessions?.startAnswered?.(opts.startId);
      if (typeof opts?.cardId === 'string') deps.startedSessions?.cardAnswered?.(opts.cardId);
    };
    let later = false;
    try {
      const answer = startCard(e, opts);
      if (!(answer instanceof Promise)) return answer;
      later = true;
      return answer.finally(answered);
    } finally {
      if (!later) answered();
    }
  });

  broker.handle('sessions:list', () => manager.list());

  // The composer's `@` popup (P2-E11-07). NOT `sessions:list` mapped in the
  // renderer: `summariesFrom` is the function the bus's `list_sessions` answers
  // from (`main/index.ts`), so the composer and the agents are handed the same
  // names, the same `exited` flag and the same colours — one derivation, not two.
  broker.handle('sessions:summaries', () => deps.summaries?.() ?? summariesFrom(manager));

  // The composer's `@Name` at send (P2-E11-08). The draft goes in; the prompt
  // to send — or the reasons it must not go — comes back. The work is
  // `mention-resolve.ts`; this is the boundary, so it checks what the renderer
  // sent and turns a throw into an answer (#347). `null` means the lookup did
  // not happen, and the composer then sends the draft as typed and SAYS so.
  // The context chip's drop dialog (P2-E11-10, §5.5). ONE build of ONE package
  // answers both halves the dialog needs — the size of each fidelity and the
  // text each would inject — so the number the user chose from and the block
  // that lands cannot be two different reads of a live transcript.
  //
  // `null` rather than an empty offer when it cannot be built: "there is no
  // such session" and "that session has nothing to hand over" are different
  // facts, and only the second one is an offer. The composer refuses out loud
  // rather than opening a dialog with nothing in it.
  // "See what it was told" (#1295): the exact text an AI was briefed with when
  // a card switched to it. The ref is the renderer's and untrusted (§5.29);
  // the host checks its shape before it becomes a path. Never rejects.
  broker.handle('sessions:briefingText', (_e, ref: unknown): BriefingTextResult => {
    if (!deps.briefingText) return { ok: false, reason: 'gone' };
    try {
      return deps.briefingText(ref);
    } catch (err) {
      log.warn('sessions:briefingText failed', { error: errorText(err) });
      return { ok: false, reason: 'gone' };
    }
  });

  broker.handle('sessions:contextOffer', (_e, ref: unknown) => {
    if (typeof ref !== 'string' || ref.trim() === '') {
      return refuse('sessions:contextOffer', 'a session reference is required');
    }
    if (!deps.contextOffer) return null;
    try {
      return deps.contextOffer(ref);
    } catch (err) {
      // P6: a package build that threw must not reject the renderer's promise.
      // The drop is refused with a notice and the session is untouched.
      log.warn('sessions:contextOffer failed; the drop will be refused', {
        ref,
        error: errorText(err),
      });
      return null;
    }
  });

  // ONE handler for the two channels (#1126): the plain send, and the send that
  // first asks each named session to write its own handoff. They differ in one
  // flag and in the capability each channel needs — see `capabilities.ts` for
  // why the second is a channel of its own rather than an argument to the first.
  const resolveMentionsOn =
    (channel: 'sessions:resolveMentions' | 'sessions:resolveMentionsWithHandoff', selfWritten: boolean) =>
    (_e: unknown, sessionId: unknown, text: unknown) => {
      if (typeof sessionId !== 'string' || typeof text !== 'string') {
        return refuse(channel, 'sessionId and text are required');
      }
      if (!deps.resolveMentions) return { ok: true, prompt: text } satisfies MentionPrompt;
      const failed = (err: unknown): null => {
        log.warn(`${channel} failed; the draft will be sent as typed`, {
          sessionId,
          error: errorText(err),
        });
        return null;
      };
      try {
        // A wiring may answer LATER (#1092: the real one looks up each mentioned
        // folder's git state first; #1126: it may wait on another session's
        // turn). A rejection is the same fail-open as a throw.
        const answer = deps.resolveMentions(text, sessionId, selfWritten ? { selfWritten: true } : undefined);
        // any thenable, not only a native Promise
        return typeof (answer as { then?: unknown } | null)?.then === 'function'
          ? Promise.resolve(answer).catch(failed)
          : answer;
      } catch (err) {
        return failed(err);
      }
    };
  broker.handle('sessions:resolveMentions', resolveMentionsOn('sessions:resolveMentions', false));
  broker.handle(
    'sessions:resolveMentionsWithHandoff',
    resolveMentionsOn('sessions:resolveMentionsWithHandoff', true)
  );
  // The composer's Cancel while it waits (#1126). `true` = there was something
  // to stop waiting for. The named sessions are not interrupted.
  broker.handle('sessions:cancelHandoff', (_e, sessionId: unknown) => {
    if (typeof sessionId !== 'string') return refuse('sessions:cancelHandoff', 'sessionId is required');
    try {
      return (deps.cancelHandoff?.(sessionId) ?? 0) > 0;
    } catch (err) {
      log.warn('sessions:cancelHandoff failed', { sessionId, error: errorText(err) });
      return false;
    }
  });

  // Session history (P2-E20-01, §5.33): a folder's past conversations, each
  // described well enough to recognise. The work is `transcripts/history.ts`;
  // this is the boundary.
  //
  // ASYNC so the renderer's call yields before the scan runs. The scan itself is
  // synchronous and bounded (300 rows, 400 directories, one capped head read
  // each) — the honest statement is that it is short, not that it is
  // interruptible. `transcripts:search` is async for the same reason.
  //
  // It asks the DEFAULT provider, because a picker opened before any session
  // exists has no card to take a provider from. That is also why nothing new was
  // wired into `main/index.ts`: the root and the title reader are read off the
  // capabilities the session IPC already holds, so there is no second source for
  // them to disagree with.
  // Which rows are the asking card's own (#1550): the conversation it is in and
  // the one it left at its last history pick. Ids off the workspace file are
  // narrowed here, where they are used — it is hand-editable.
  //
  // Never throws: like `claimed`, a failed read costs the marks, not the list.
  // And no marks for a card on another AI than the one the list is read from
  // (see below): its conversations are not in this list at all.
  const hereFor = (cardId: unknown): { current?: string; left?: string } | undefined => {
    if (typeof cardId !== 'string' || !cardId) return undefined;
    try {
      const card = deps.persist.list().find((s) => s.id === cardId);
      if (!card || card.identity.providerId !== deps.defaultProviderId()) return undefined;
      const id = (v: unknown): string | undefined => (typeof v === 'string' && isConversationId(v) ? v : undefined);
      return { current: id(card.nativeSessionId), left: id(card.leftNativeId) };
    } catch (err) {
      log.warn('transcripts:history could not read the asking card', { error: errorText(err) });
      return undefined;
    }
  };
  // Rows whose folder is gone (#1643): one stat per distinct folder, bounded,
  // and fail-open — a folder we could not stat for another reason is treated
  // as there, so a row is only ever marked when it is really missing.
  //
  // OFF THE MAIN THREAD AND ON LOCAL DISKS ONLY: the stats are async, raced
  // against `GONE_CHECK_MS` together, and a network path (`\\server\share`,
  // or a mapped drive Node cannot tell apart is still bounded by the race) is
  // never asked at all — an offline share must not freeze every window, and a
  // transcript's `cwd` must not make us open an SMB connection to its host.
  //
  // ONE BUDGET PER ANSWER (issue 1748): the listed rows' folders are checked
  // WHILE the unlisted pins are looked up, against the same deadline, so the
  // two waits never add up.
  const GONE_CHECK_MS = 1_500;
  /** `work`'s answer, or `null` when it is still running at `deadline` (epoch ms). */
  const byDeadline = async <T>(work: Promise<T>, deadline: number): Promise<T | null> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), Math.max(0, deadline - Date.now()));
    });
    try {
      return await Promise.race([work, timedOut]);
    } finally {
      clearTimeout(timer);
    }
  };
  /**
   * The folders the check asks about: EVERY PINNED ROW'S, then the first
   * `MAX_GONE_CHECKS` of the rest (issue 1748). Pinned rows found past the row
   * cap are listed last, so a plain first-N-folders cut missed exactly them in
   * a list spanning more folders than the bound; they are bounded by the pins
   * themselves. `skip`: folders already asked about.
   */
  const foldersToCheck = (rows: readonly ConversationRow[], skip: ReadonlySet<string> = new Set()): string[] => {
    const pinned = new Set(rows.filter((r) => r.pinned && !skip.has(r.folder)).map((r) => r.folder));
    const others = [...new Set(rows.map((r) => r.folder))]
      .filter((f) => !pinned.has(f) && !skip.has(f))
      .filter(isAbsoluteLocal)
      .slice(0, MAX_GONE_CHECKS);
    return [...[...pinned].filter(isAbsoluteLocal), ...others];
  };
  /** Which of `folders` are gone, each with where to offer reopening it. Never rejects. */
  const goneFolders = async (folders: readonly string[], deadline: number): Promise<Map<string, string | undefined>> => {
    const gone = new Map<string, string | undefined>();
    if (folders.length === 0) return gone;
    const missing = (f: string): Promise<boolean> =>
      fs.promises.stat(f).then(
        () => false,
        (err: unknown) => (err as NodeJS.ErrnoException)?.code === 'ENOENT'
      );
    const answers = await byDeadline(Promise.all(folders.map(missing)), deadline);
    if (answers === null) {
      log.warn('transcripts:history gave up checking which folders are gone', { folders: folders.length });
      return gone;
    }
    folders.forEach((f, i) => {
      if (!answers[i]) return;
      let reopenIn: string | undefined;
      try {
        reopenIn = deps.reopenFolderFor?.(f);
      } catch (err) {
        log.warn('transcripts:history could not suggest a folder for a gone one', { error: errorText(err) });
      }
      gone.set(f, reopenIn);
    });
    return gone;
  };
  const withGoneMarks = (rows: ConversationRow[], gone: ReadonlyMap<string, string | undefined>): ConversationRow[] =>
    gone.size === 0
      ? rows
      : rows.map((row) => {
          if (!gone.has(row.folder)) return row;
          const reopenIn = gone.get(row.folder);
          return { ...row, folderGone: true as const, ...(reopenIn ? { reopenIn } : {}) };
        });

  // The pins of the scope asked about (issue 1657): one folder's, or every
  // folder's for the all-projects list. Fail-open: a store that throws costs
  // the Pinned section, never the list.
  const pinsFor = (folder: string | undefined): Map<string, number> => {
    const out = new Map<string, number>();
    try {
      for (const p of deps.conversationPins?.list(folder) ?? []) out.set(p.nativeId, p.pinnedAt);
    } catch (err) {
      log.warn('transcripts:history could not read the pinned conversations', { error: errorText(err) });
    }
    return out;
  };
  // A pin whose transcript is gone is dropped QUIETLY, the next time the list
  // loads (issue 1657). Only the pins the answer did not list are checked, at
  // most `PIN_GONE_CHECKS` of them in All projects (every folder's pins), and
  // only a certain "no such file in any project directory" drops one
  // (`findConversations`). The drop is never waited on: it lands whenever the
  // sweep finishes.
  //
  // THE SAME SWEEP FINDS A PIN THE CLI MOVED (issue 1748). In the folder list,
  // a pinned conversation whose agent entered a worktree is filed under the
  // worktree now, so the folder's own listing does not have it. A pin is a
  // promise that the row stays where the user put it: the folder list waits
  // for the sweep (until the answer's deadline) and lists what it found, under
  // the folder each one now lives in. Every one of the folder's pins is looked
  // up (they are capped at `MAX_PINS_PER_FOLDER`). A sweep that runs late costs
  // those rows on this opening, never the list; the drop still happens when it
  // finishes. All projects already lists every conversation once and does not
  // wait.
  //
  // Where each one was found is REMEMBERED (`pinFiledAt`), so the next opening
  // checks that one file instead of sweeping every project directory again.
  const PIN_GONE_CHECKS = 20;
  const pinFiledAt = new Map<string, string>();
  const PIN_FILED_MAX = 1_000;
  const lookUpUnlistedPins = async (
    projectsRoot: string,
    pins: Map<string, number>,
    rows: readonly ConversationRow[],
    showFoundIn: { folder: string; deps: HistoryDeps } | undefined,
    deadline: number
  ): Promise<ConversationRow[]> => {
    const store = deps.conversationPins;
    if (!store || pins.size === 0) return [];
    const listed = new Set(rows.map((r) => r.nativeId));
    const unlisted = [...pins.keys()]
      .filter((id) => !listed.has(id))
      .slice(0, showFoundIn ? MAX_PINS_PER_FOLDER : PIN_GONE_CHECKS);
    if (unlisted.length === 0) return [];
    const sweep = findConversations(projectsRoot, unlisted, { hints: pinFiledAt });
    void sweep
      .then(({ found, gone }) => {
        const at = new Map(found.map((f) => [f.nativeId, f.file]));
        if (pinFiledAt.size + at.size > PIN_FILED_MAX) pinFiledAt.clear();
        for (const id of unlisted) {
          const file = at.get(id);
          if (file) pinFiledAt.set(id, file);
          else pinFiledAt.delete(id);
        }
        if (gone.length === 0) return;
        const dropped = store.drop(gone);
        log.info('transcripts:history dropped pins whose conversations are gone', { dropped });
      })
      .catch((err: unknown) => {
        log.warn('transcripts:history could not check the pinned conversations', { error: errorText(err) });
      });
    if (!showFoundIn) return [];
    let result: Awaited<typeof sweep> | null;
    try {
      result = await byDeadline(sweep, deadline);
    } catch {
      return []; // said once, by the `.catch` above
    }
    if (result === null) {
      log.warn('transcripts:history gave up looking for pinned conversations filed elsewhere', {
        pins: unlisted.length,
      });
      return [];
    }
    if (result.found.length === 0) return [];
    // fail-open: a row that will not describe costs the moved pins, never the list
    try {
      return pinnedRowsElsewhere(showFoundIn.folder, result.found, showFoundIn.deps);
    } catch (err) {
      log.warn('transcripts:history could not describe a pinned conversation filed elsewhere', {
        error: errorText(err),
      });
      return [];
    }
  };

  broker.handle('transcripts:history', async (_e, req: unknown) => {
    const r = (req ?? {}) as Partial<ConversationHistoryRequest>;
    // §5.29 — narrow at the boundary. An unknown scope is the folder one, not a
    // refusal: the widening toggle is a convenience and a malformed one should
    // cost the user the toggle, never the list.
    const scope = r.scope === 'all' ? 'all' : 'folder';
    const folder = typeof r.folder === 'string' && r.folder ? r.folder : undefined;
    if (scope === 'folder' && !folder) {
      return refuse('transcripts:history', 'the folder scope needs a folder');
    }
    const caps = deps.capabilitiesOf(deps.defaultProviderId());
    let projectsRoot = '';
    try {
      projectsRoot = caps?.transcripts?.projectsRoot() ?? '';
    } catch (err) {
      log.warn('transcripts:history could not resolve the transcripts root', {
        error: errorText(err),
      });
    }
    // A provider that declares no transcripts has no history to show, and that
    // is a STATUS rather than a refusal — the picker says "nothing to list here"
    // instead of looking broken.
    if (!projectsRoot) {
      return { status: 'unknown' as const, reason: 'this provider does not keep transcripts' };
    }
    await Promise.resolve();
    // Two sets of pins (issue 1787). `ownPins` are the ones made IN this scope:
    // they are what the lookup below goes looking for when the list did not
    // reach them. `pins` mark the rows, and those are EVERY folder's: a pin
    // names one conversation, so a conversation pinned under the main folder
    // whose transcript now lives in a worktree is pinned in the worktree's own
    // list too. Marking it there with only the worktree's pins showed it as
    // unpinned, and pinning it there "worked" (it was already pinned) and was
    // gone again on the next opening. The all-projects scope already reads
    // every folder's.
    const ownPins = pinsFor(scope === 'all' ? undefined : folder);
    const pins = scope === 'all' ? ownPins : pinsFor(undefined);
    try {
      const historyDeps: HistoryDeps = {
        projectsRoot,
        readTitle: caps?.titles ? (line) => caps.titles!.titleFrom(line) : undefined,
        // Exactly `sessions:create`'s own expression, ceded ids included
        // (#539): a conversation another card holds must be marked here for
        // the same reason the repair sweep may not adopt one — plain
        // `--resume` appends, so two cards in one conversation write one file.
        claimed: () =>
          deps.persist
            .list()
            .flatMap((s) => heldNativeIds(s)),
        here: hereFor(r.cardId),
        pinned: pins,
      };
      const answer = listHistory(
        // `isFinite`, not `typeof === 'number'`: `NaN` survives the typeof check,
        // and `Math.min(NaN, …)` is `NaN`, and `slice(0, NaN)` is `[]` — so a
        // malformed limit would render as "no previous conversations" rather
        // than as a clamped list. Not reachable from our own renderer; it is
        // exactly the Phase-4 caller the broker exists to be strict about.
        { scope, folder, ...(Number.isFinite(r.limit) ? { limit: r.limit } : {}) },
        historyDeps
      );
      if (answer.status !== 'ok') return answer;
      // One deadline for both waits (issue 1748): the listed rows' folders are
      // checked while the pins are looked up, then only the folders of the
      // rows that lookup added.
      const deadline = Date.now() + GONE_CHECK_MS;
      const listedFolders = foldersToCheck(answer.rows);
      const listedGone = goneFolders(listedFolders, deadline);
      const extra = await lookUpUnlistedPins(
        projectsRoot,
        ownPins,
        answer.rows,
        scope === 'folder' && folder ? { folder, deps: historyDeps } : undefined,
        deadline
      );
      const extraGone = await goneFolders(foldersToCheck(extra, new Set(listedFolders)), deadline);
      const gone = new Map([...(await listedGone), ...extraGone]);
      return { ...answer, rows: withGoneMarks([...answer.rows, ...extra], gone) };
    } catch (err) {
      // P6: a scan that threw must not reject the renderer's promise. The picker
      // shows the reason and the user can still start a new session.
      log.warn('transcripts:history failed', { scope, folder, error: errorText(err) });
      return { status: 'unknown' as const, reason: errorText(err) };
    }
  });

  // Pin or unpin one conversation in History (issue 1657). `true` = the pin
  // is now as asked (pinning one already pinned is still `true`); `false` =
  // the store would not keep it; `null` = refused at the boundary. Narrowed
  // here, §5.29: the id goes into a path when the pin is later checked, and the
  // folder is stored verbatim.
  broker.handle('transcripts:pin', (_e, req: unknown) => {
    const r = (req ?? {}) as Partial<ConversationPinRequest>;
    if (typeof r.nativeId !== 'string' || !isConversationId(r.nativeId)) {
      return refuse('transcripts:pin', 'nativeId must be a conversation id');
    }
    if (typeof r.pinned !== 'boolean') return refuse('transcripts:pin', 'pinned must be true or false');
    const folder = typeof r.folder === 'string' ? r.folder : '';
    if (r.pinned && (!folder || folder.length > MAX_PIN_FOLDER_CHARS)) {
      return refuse('transcripts:pin', 'pinning needs the folder the conversation belongs to');
    }
    const store = deps.conversationPins;
    if (!store) return refuse('transcripts:pin', 'pins are not kept by this host');
    try {
      store.set(folder, r.nativeId, r.pinned);
      const now = store.list().some((p) => p.nativeId === r.nativeId);
      return now === r.pinned;
    } catch (err) {
      log.warn('transcripts:pin failed', { error: errorText(err) });
      return false;
    }
  });

  // composer slash-command autocomplete (E10-07): builtins + the session
  // folder's and user's own commands/skills. Scan errors fail open in the
  // scanner; an unknown live id just returns nothing.
  //
  // In stream mode the CLI advertises its REAL list (P2-E18-09), so that
  // becomes the set and the scan becomes a description-and-provenance lookup
  // over it. The scan still runs either way: it is what knows that `/startup`
  // is a project skill called "Load project context", which `system:init` —
  // being names-only — cannot tell us.
  //
  // Three states, and the middle one is normal rather than exceptional: no
  // stream list at all (a PTY session, or a stream session that has not sent
  // its first prompt yet — the CLI emits nothing at spawn, S-11) falls back to
  // the curated list; a stream list replaces it.
  broker.handle('sessions:slashCommands', async (_e, liveId: string) => {
    if (typeof liveId !== 'string') return [];
    const rec = manager.get(liveId);
    if (!rec) {
      // An empty answer renders an empty popup, which looks exactly like a popup
      // that never opened — say which it was (#145). `warn`, not `debug`: debug
      // is off unless SWITCHBOARD_DEBUG names this subsystem, which nothing in
      // CI or a default install sets, so a debug line here would be written
      // exactly never — and this is a should-not-happen, not routine chatter.
      log.warn('slash commands requested for an unknown session', { sessionId: liveId });
      return [];
    }
    // The scan fails open internally, but a rejection here would now throw away
    // a CLI list we already hold — belt and braces, and P6 for free.
    const known = await deps
      .slashCommands(rec.identity.folder, rec.identity.providerId)
      .catch((err) => {
        log.warn('slash-command scan failed', { sessionId: liveId, error: errorText(err) });
        return [] as SlashCommand[];
      });
    const cli = streamCommands?.commandsFor(liveId);
    // Whose those commands can be (issue 1662): the MCP servers and plugins
    // the CLI named on `init`, so a skill a server serves carries its name.
    const origins = streamCommands?.originsFor(liveId) ?? null;
    // An EMPTY advertised list falls back too, not just a missing one. The
    // store keeps the two apart because they are different facts; here they
    // deserve the same answer. The done-when is "falls back … rather than
    // showing nothing", and a popup with nothing in it is nothing in it
    // whichever fact produced it — while a real CLI always has builtins, so an
    // empty list means something went wrong upstream far more often than it
    // means this session genuinely has no commands.
    return cli?.length ? commandsFromCli(cli, known, origins) : known;
  });

  // Why some of the user's skills are not in that popup (#1328). A separate
  // channel rather than a second field on the list above: the list is a bare
  // array that every caller and test already reads, and the hint is
  // decoration — a failure here must cost the hint, never the commands.
  //
  // LOGGED ONCE PER SESSION at info, so the next "my skills are gone" is one
  // grep: the folder and the count, not on every `/`.
  const slashHintsLogged = new Set<string>();
  broker.handle('sessions:slashHints', async (_e, liveId: string) => {
    if (typeof liveId !== 'string' || !deps.slashHints) return [];
    const rec = manager.get(liveId);
    if (!rec) return [];
    // The same test the list above uses to fall back (issue 1662): no list, or
    // an empty one, means the popup is showing the one we built.
    const liveList = (streamCommands?.commandsFor(liveId)?.length ?? 0) > 0;
    const hints = await deps
      .slashHints(rec.identity.folder, rec.identity.providerId, { liveList })
      .catch((err) => {
        log.warn('skill layout check failed', { sessionId: liveId, error: errorText(err) });
        return [] as SlashHint[];
      });
    const misplaced = hints.filter(isMisplacedHint);
    if (misplaced.length > 0 && !slashHintsLogged.has(liveId)) {
      slashHintsLogged.add(liveId);
      for (const h of misplaced) {
        log.info('skills not loaded: loose .md files in a skills folder', {
          sessionId: liveId,
          folder: h.scope === 'project' ? rec.identity.folder : '~',
          dir: h.shownDir,
          count: h.files.length,
        });
      }
    }
    return hints;
  });

  // Which repository a card's folder is in (E12-05): same key, same repository.
  // Cached per folder; a repo root beats the folder path so sibling checkouts
  // of one repo (subdirs) share a key.
  const autoKeyCache = new Map<string, string>();
  const autoKeyFor = async (folder: string): Promise<string> => {
    const norm = folder.replace(/[\\/]+$/, '').toLowerCase();
    const hit = autoKeyCache.get(norm);
    if (hit) return hit;
    let key = norm;
    try {
      const root = await deps.repoRoot(folder);
      if (root) key = root.replace(/[\\/]+$/, '').toLowerCase();
    } catch {
      /* not a repo / no git — folder path is the key */
    }
    autoKeyCache.set(norm, key);
    return key;
  };

  // project keys (E42, #1637): the folder's git common dir, in `pathKey` form,
  // so every worktree of one repo shares a key. Cached per folder like the
  // auto key, and fail-open the same way: no answer, no key, no project.
  //
  // Only a FOUND key is kept for good. "No key" is remembered for
  // REPO_KEY_MISS_MS and then asked again (#1637 review): a one-off spawn
  // failure, a folder that did not exist yet, or a later `git init` must not
  // keep a session out of its project until restart. The miss window keeps a
  // plain folder from costing one git spawn per `sessions:cards`.
  const REPO_KEY_MISS_MS = 30_000;
  const repoKeyCache = new Map<string, string>();
  const repoKeyMiss = new Map<string, number>();
  const repoKeyFor = async (folder: string): Promise<string | undefined> => {
    if (!deps.repoCommonDir) return undefined;
    const norm = pathKey(folder);
    const hit = repoKeyCache.get(norm);
    if (hit) return hit;
    const missedAt = repoKeyMiss.get(norm);
    if (missedAt !== undefined && Date.now() - missedAt < REPO_KEY_MISS_MS) return undefined;
    let key: string | null = null;
    try {
      const dir = await deps.repoCommonDir(folder);
      if (dir) key = pathKey(dir);
    } catch {
      /* not a repo / no git */
    }
    if (key) {
      repoKeyCache.set(norm, key);
      repoKeyMiss.delete(norm);
      return key;
    }
    repoKeyMiss.set(norm, Date.now());
    return undefined;
  };

  /**
   * A card's `conversation` (#1694), or nothing. The provider's resume check
   * and transcript root are asked exactly as `sessions:switchConversation`
   * asks them, and a found one is remembered (`FoundConversations`: this runs
   * for every card on every refresh). Any throw leaves the card without one
   * (P6: the menu dims, the list still loads), and is logged once per card, not
   * once per refresh.
   */
  const foundConversations = new FoundConversations();
  const conversationWarned = new Set<string>();
  const conversationFieldOf = (card: PersistedSession): Pick<SessionCardWire, 'conversation'> => {
    try {
      const providerId = card.identity.providerId;
      if (!providerId) return {};
      const caps = deps.capabilitiesOf(providerId);
      const resume = caps?.resume;
      const id = foundConversations.resolve(card.id, card, {
        canResume: resume ? (q) => resume.canResume(q) : undefined,
        locate: resume?.locate ? (q) => resume.locate!(q) : undefined,
        projectsRoot: caps?.transcripts?.projectsRoot(),
      });
      const handle = conversationHandle(card, id, catalogEntryForProvider(providerId), process.platform);
      return handle ? { conversation: handle } : {};
    } catch (err) {
      if (!conversationWarned.has(card.id)) {
        conversationWarned.add(card.id);
        log.warn('sessions:cards could not read a conversation id', { cardId: card.id, error: errorText(err) });
      }
      return {};
    }
  };

  // joined view for the rail: every persisted card, with its live status if
  // running, 'ended' if its process has exited cleanly (#1362), or 'suspended'
  // if restored-but-not-yet-resumed (E7-05)
  //
  // KEEP THE SNAPSHOT SYNCHRONOUS. The renderer drops a `cards` response that a
  // later-issued one has already overtaken (#251, lib/latest-wins), and that
  // guard is only meaningful because "issued later" implies "read later" —
  // which holds only while `manager.list()`, `deps.persist.list()` and every
  // `rec.status` below are read in the tick the invoke arrives. The single
  // `await` is `autoKeyFor` (and `repoKeyFor` beside it, #1637), evaluated AFTER `status` in the object
  // literal. Hoist any resolution above those reads and the renderer's ordering
  // guard silently degrades to a coin flip, with every test still green.
  // The RETURN TYPE is the drift pin (#618). `SessionCardWire` is what the
  // preload declares too, so a `status` widened back to `string` fails `tsc`
  // here instead of at a renderer that compares against a value nobody sends.
  //
  // The pin on EXTRA fields is the annotation on the `map` callback below, not
  // this one: an object literal returned from an unannotated callback loses its
  // freshness before it meets this type, so excess-property checking never
  // runs and a field added here and not to `SessionCardWire` would compile.
  broker.handle('sessions:cards', async (): Promise<SessionCardWire[]> => {
    const live = manager.list();
    // The reverse of `cardOfLive`, and no longer a tie-break: a card holds ONE
    // binding since #187, because `sessions:create` reaps a dead session before
    // binding the one that replaces it.
    //
    // The single exception is that the reap fails open, so a corpse whose
    // teardown threw stays bound beside the live session. Last-wins still picks
    // the right one there, and that is now provable rather than lucky:
    // `bindLive` has exactly one call site, at the END of `sessions:create`, so
    // a replacement is always inserted AFTER the corpse it replaces. What was
    // wrong before #187 was not the outcome — it was that the outcome rested on
    // an emergent property of a Map nobody had written down.
    const liveByCard = new Map<string, string>(); // cardId -> liveId
    for (const [liveId, cardId] of cardOfLive) liveByCard.set(cardId, liveId);
    return Promise.all(
      // ANNOTATED, and the annotation is load-bearing (#618) — see the note on
      // the handler above. Without it, an extra field on this literal compiles
      // and arrives in the renderer undeclared, which is the drift the shared
      // type exists to stop.
      deps.persist.list().map(async (card): Promise<SessionCardWire> => {
        const liveId = liveByCard.get(card.id);
        const rec = liveId ? live.find((r) => r.id === liveId) : undefined;
        // asleep, whatever became of the process it had (issue 2377)
        const asleep =
          card.sleep && !(rec && rec.exitCode === null) ? asleepOf(card.sleep, deps.startedSessions?.sleepHold?.(card.id)) : undefined;
        const unread = unreadOf(card.sleep);
        const owed = deps.startedSessions?.waitsFor?.(card.id) ?? 0;
        const held = card.startedBy && deps.startedSessions?.held?.(card.id);
        return {
          cardId: card.id,
          // the rail shows (and renames) the session title; the task label is a
          // separate card-only detail, so they don't shadow each other
          title: card.identity.title,
          folder: card.identity.folder,
          accent: card.identity.accentColor,
          // the AI the icon shows (#1293): what is running now, else what ran
          // last; '' (a card never started) is "no answer", not an id
          providerId: rec?.identity.providerId || card.identity.providerId || undefined,
          // 'suspended' with no live record, 'ended' once its process has
          // exited cleanly (#1362) — never the leftover `done`, which every
          // surface reads as "waiting for you"
          status: asleep ? 'suspended' : cardStatusOf(rec),
          ...(asleep ? { asleep } : {}),
          ...(unread ? { unread } : {}),
          ...(owed > 0 ? { owed } : {}),
          ...(deps.startedSessions?.awakeForSchedule?.(card.id) ? { scheduled: true as const } : {}),
          // one that does not run says it when it is refused its start
          ...(held?.why === 'limit' && rec?.exitCode === null ? { heldOn: held.ai } : {}),
          ...(held?.pmGone ? { heldPmGone: true as const } : {}),
          ...(!rec && deps.startedSessions?.isIdlePm?.(card.id) ? { notStarted: true as const } : {}),
          ...(asleep ? {} : { liveId }),
          // The transport this card's next session will be ASKED for, by the SAME
          // precedence `sessions:create` applies. Read it off `card`, above the
          // await below, so it comes from the same synchronous snapshot as
          // everything else here.
          //
          // ONE TERM LEFT OF THREE (#952): the env override is gone, and #397's
          // consumer — the trust chip, which asked "can Claude Code ever raise a
          // trust question for this card?" — is gone with it, because the answer
          // is permanently no. What is left is the card's stored choice over the
          // default, published because `SessionRecordWire` declares the field and
          // a second provider's transport is exactly what would go here.
          //
          // Deliberately NOT `rec?.transport`, which is what a running session
          // happens to be on. The two differ while a transport change waits for a
          // restart, and this field is about the NEXT spawn. Keeping that
          // distinction costs nothing and is the thing #445 was a scar about.
          transport: card.transport ?? DEFAULT_SESSION_TRANSPORT,
          // What the session menu copies (#1694): the conversation a start
          // would resume, by the provider's own check, and the catalog's line
          // for reopening it in a terminal. Synchronous, ABOVE the awaits, so
          // it is read in the same snapshot as everything else here.
          ...conversationFieldOf(card),
          // Where the agent works NOW, when it moved (#1616) — and the keys
          // below are that folder's, so the card sits in the worktree it is
          // working in rather than the one it started in.
          ...(card.workFolder ? { workFolder: card.workFolder } : {}),
          autoKey: await autoKeyFor(workFolderOf(card)),
          repoKey: await repoKeyFor(workFolderOf(card)),
          // Through the switch (P2-E7-06): a suppressed auto label must not
          // reach the renderer at all, or it renders in the rail for a
          // screen-share to read.
          taskLabel: visibleTaskLabel(card, deps.autoLabels()),
          // `providerId` is set ONCE, above (#1293's live-else-card answer), and
          // the AI chip (#1294) reads that same field — the train kept one.
          switchBack: switchBackOf(card),
          // what the live session was started with (issue 1651)
          ...(rec?.extraArgs?.length ? { extraArgs: [...rec.extraArgs] } : {}),
        };
      })
    );
  });

  // cards with a persisted record — the renderer keeps these on boot, prunes
  // any restored panel that has no record (truly gone)
  broker.handle('sessions:knownCards', () => deps.persist.list().map((s) => ({ cardId: s.id, identity: s.identity })));

  // kill the live session under a card, keeping the persisted record. A card
  // holds at most one binding since #187, so this loop is really a lookup — it
  // stays a loop because that is the version that keeps working if the
  // invariant is ever broken, and deleting the entry the iterator is standing
  // on is well-defined.
  const dropLiveForCard = (cardId: string, why?: TearDownWhy): void => {
    for (const [liveId, cid] of cardOfLive) if (cid === cardId) tearDownLive(liveId, why);
  };

  /** Can this AI be started in this run? Unreadable is no. */
  const registeredHere = (providerId: string): boolean => {
    try {
      return deps.isRegisteredProvider(providerId);
    } catch {
      return false;
    }
  };

  /** What an AI is called that may be gone: by the registry, else by the card's own switches. */
  const aiNameOf = (providerId: string, card: PersistedSession): string => {
    let name: string | undefined;
    try {
      name = deps.providerName?.(providerId);
    } catch {
      name = undefined;
    }
    return name || card.aiSwitches?.findLast((m) => m.to.providerId === providerId)?.to.name || providerId;
  };

  /** Was this session started by a PM that runs on another AI than Claude (issue 2345)? */
  const pmOnOther = (card: PersistedSession | undefined): boolean => {
    const pm = card?.startedBy && deps.persist.list().find((s) => s.id === card.startedBy?.cardId);
    return pm?.pm === true && pm.identity.providerId !== CLAUDE_PROVIDER_ID;
  };

  /** The way back the card's overlay offers (#1294), off its latest switch. */
  const switchBackOf = (card: PersistedSession): SessionCardWire['switchBack'] => {
    const last = card.aiSwitches?.[card.aiSwitches.length - 1];
    if (!last || last.to.providerId !== card.identity.providerId) return undefined;
    return {
      providerId: last.from.providerId,
      name: last.from.name,
      resumes: !!card.conversations?.[last.from.providerId],
    };
  };

  const endForClose = (cardId: string): void => {
    for (const start of lookingForFolder.get(cardId) ?? []) start.closed = true;
    dropLiveForCard(cardId, 'closed');
  };

  // close a card: kill its live session AND forget it (won't come back)
  broker.handle('sessions:closeCard', (_e, cardId: string) => {
    // A PM of a project stays in the list (issue 2254): closing it ends the process
    // and leaves the rest, and opening it again goes on in the same conversation.
    // One that is to go is removed (`ProjectPms.remove`).
    if (deps.isProjectPm?.(cardId)) {
      endForClose(cardId);
      cardsChanged();
      return;
    }
    closeForGood(cardId);
  });

  // Nothing in here waits, so all of it lands in one save (issue 2380).
  const closeForGood = (cardId: string): void => {
    endForClose(cardId);
    // AFTER the teardown (a starter told live that its worker ended is not
    // owed it again) and BEFORE the record goes: a report or an "it stopped"
    // its starter never got moves to the starter's card (issue 1865)
    try {
      deps.startedSessions?.cardClosing?.(cardId);
    } catch (err) {
      log.warn('could not keep a closed card\'s news for its starter', { cardId, error: errorText(err) });
    }
    deps.persist.remove(cardId);
    // a card with no session running ends none, so nothing else says it is gone
    // and its row stayed in the list (issue 2183)
    cardsChanged();
    // the worktrees it made (issue 1884): card ids are reused
    if (worktreeClaims.forget(cardId)) {
      const gone: WorktreeClaimsChange = { cardId, claims: [] };
      send('sessions:worktreeClaims', gone);
    }
    // …and what its AI switches kept (#1295): the Feed taken for a pending
    // briefing, and the briefings it was told. Card ids are reused (below).
    departedFeeds.delete(cardId);
    try {
      deps.forgetBriefings?.(cardId);
    } catch (err) {
      log.warn('could not forget a closed card\'s briefings', { cardId, error: errorText(err) });
    }
    // #758's throttle memory dies with the card. Card ids are reused by the
    // renderer, so leaving it would hand a brand-new card the closed one's
    // `lastRunAt` and silently suppress its first label for up to ten minutes.
    // A run still in flight re-creates the entry in its own `.finally`; that is
    // harmless (the `.then` already bails on a card that no longer exists) and
    // the next close clears it again.
    aiLabelState.delete(cardId);
  };

  // drop only the live session (restart): keep the record so it can respawn.
  // `restarted`: the user pressed that; a closed pop-out window comes here too,
  // and says nothing (issue 2223)
  broker.handle('sessions:dropLive', (_e, cardId: string, restarted?: unknown) => {
    dropLiveForCard(cardId, restarted === true ? 'restarted' : undefined);
    if (restarted === true) deps.startedSessions?.letStart?.(cardId);
  });

  // ── A PAST CONVERSATION, OPENED IN THE CARD THE USER PICKED IT FROM (#1090) ──
  //
  // §5.33 as amended 2026-10-04. The picker used to open a NEW card every time
  // ("going back should never cost the session you are in"), and the owner's
  // experience of that was a second session he did not know he was in. So a
  // pick made from a card's own history button now REPLACES that card's
  // conversation, and this is the one place that is allowed to happen.
  //
  // IT IS ITS OWN CHANNEL, NOT A FLAG ON `sessions:create`, and the reason is
  // the fence in `start-plan.ts`: a `requestedConversationId` is honoured only
  // for a card with no conversation of its own, precisely so that no message
  // can move an existing card into another conversation as a side effect of
  // starting it. That stays true. Moving a card is this handler's whole job,
  // it does nothing else, and everything it could get wrong is checked BEFORE
  // the card is touched — a refusal leaves the session exactly as it was.
  //
  // WHAT HAPPENS TO THE CONVERSATION THE CARD WAS IN: nothing. Its transcript
  // is the CLI's and stays on disk. The card lets go of its whole chain rather
  // than demoting it to an ancestor, because a conversation this card still
  // claimed would show in the history list as "open in a card" and could not
  // be picked — the way back would be the one row that does not work.
  //
  // The renderer re-arms the card's lazy spawn on `ok`, and that start resumes
  // the picked id as the card's OWN stored conversation, by the ordinary path.
  //
  // ── "STOP IT AND OPEN THAT CONVERSATION" (#1127) ────────────────────────────
  //
  // A busy card used to be a dead end: refused, and the user had to stop the
  // session and pick again. The owner approved an offer instead (2026-10-06):
  // the refusal comes back saying WHAT it is busy with, the picker asks, and a
  // yes sends the same request again with `stopFirst: true`.
  //
  // `stopFirst` LIFTS ONE REFUSAL AND NOTHING ELSE. Opening a conversation in
  // a card already ends that card's session (`dropLiveForCard`, below the point
  // of no return) — so "stop it" needs no new machinery, only permission to
  // reach that line while the session is working. Every OTHER check still runs
  // first and still refuses with the session untouched: a conversation another
  // card took in the meantime, or one that is not there, does not cost the user
  // the work they had just agreed to give up for it.
  //
  // `=== true`, not truthiness: it is a decision to throw work away, and it is
  // made by a confirmation the user answered, not by whatever the renderer
  // happened to send.
  broker.handle('sessions:switchConversation', (_e, req: unknown): SwitchConversationResult => {
    const { cardId, conversationId, stopFirst } = (req ?? {}) as {
      cardId?: unknown;
      conversationId?: unknown;
      stopFirst?: unknown;
    };
    const no = (reason: SwitchConversationRefusal): SwitchConversationResult => {
      log.warn(`sessions:switchConversation refused: ${reason}`, {
        cardId: typeof cardId === 'string' ? cardId.slice(0, 80) : typeof cardId,
      });
      return { ok: false, reason };
    };
    if (typeof cardId !== 'string' || typeof conversationId !== 'string') return no('bad-request');
    // an id crossing from the renderer is untrusted input (§5.29)
    if (!isConversationId(conversationId)) return no('bad-request');
    const card = deps.persist.list().find((s) => s.id === cardId);
    if (!card) return no('no-card');
    // already there — nothing to do, and not worth restarting a session over
    if (card.nativeSessionId === conversationId) return { ok: true, changed: false };

    // A session in the middle of something is not interrupted — UNLESS THE USER
    // SAID TO (#1127). The turn in flight would be lost, and a held permission
    // would be answered by a kill, so the first ask is always refused, with
    // which of the two it is; only a request carrying the user's yes goes on.
    // `starting` is NOT busy: nothing has been asked of it yet, and a card that
    // was only just opened is exactly where "no, the other one" gets said.
    if (stopFirst !== true) {
      for (const [liveId, cid] of cardOfLive) {
        if (cid !== cardId) continue;
        const status = manager.get(liveId)?.status;
        if (status === 'working' || status === 'needs-permission' || status === 'needs-input') {
          log.warn('sessions:switchConversation refused: busy', { cardId: cardId.slice(0, 80), status });
          return { ok: false, reason: 'busy', busy: status === 'working' ? 'working' : 'waiting' };
        }
      }
    }

    // ONE CARD PER CONVERSATION — `sessions:create`'s guard for a pick, word
    // for word, ceded ids included (#539).
    const heldByAnother = deps.persist
      .list()
      .some(
        (s) =>
          s.id !== cardId &&
          heldNativeIds(s).includes(conversationId)
      );
    if (heldByAnother) return no('held');

    // …and it has to really be there, IN THIS CARD'S FOLDER. A card is bound to
    // its folder, so a conversation from another project is not something this
    // card can become; the renderer opens those in a card of their own.
    let resumable = false;
    try {
      const caps = deps.capabilitiesOf(card.identity.providerId);
      const root = caps?.transcripts?.projectsRoot();
      resumable =
        !!caps?.resume &&
        caps.resume.canResume({
          projectsRoot: root ?? '',
          folder: card.identity.folder,
          nativeSessionId: conversationId,
        }) === true;
    } catch (err) {
      log.warn('sessions:switchConversation could not ask the provider', { error: errorText(err) });
    }
    if (!resumable) return no('unavailable');

    // Point of no return. The live session goes first, so nothing is still
    // writing the old conversation's id back onto the card while it changes.
    dropLiveForCard(cardId);
    deps.startedSessions?.letStart?.(cardId);
    // …and if anything below throws, SAY SO rather than rejecting. The session
    // is already gone by here, and since #1127 that can be a session the user
    // agreed to stop for this: an unhandled throw would leave the picker
    // waiting on an answer that never comes, over a card with nothing in it.
    // `unavailable` is the truthful word — it was not opened — and the card's
    // own "session ended" then says the rest.
    try {
      const fresh = deps.persist.list().find((s) => s.id === cardId) ?? card;
      // an id this card is being handed is not one it has given away
      const ceded = (fresh.cededNativeIds ?? []).filter((id) => id !== conversationId);
      deps.persist.upsert({
        ...fresh,
        nativeSessionId: conversationId,
        nativeSessionLineage: undefined,
        // `undefined`, never `[]` — the shape the store loads (see `recordNativeId`)
        cededNativeIds: ceded.length > 0 ? ceded : undefined,
        // …and the way back (#1550): the history list marks this row and puts
        // it first. The conversation is otherwise let go of, exactly as above.
        leftNativeId: fresh.nativeSessionId ?? fresh.leftNativeId,
        // The numbers were the conversation it left. `sessions:create` hands a
        // card's stored usage back as the strip's starting point, so keeping
        // them would show the old conversation's totals over the new one until
        // its first snapshot.
        usage: undefined,
        cliCost: undefined,
      });
      // The label described the conversation the card just left (#886's rule).
      clearAutoLabel(cardId, 'the card was moved to another conversation');
      cardsChanged();
      log.info('sessions:switchConversation moved a card', { cardId, conversation: conversationId });
    } catch (err) {
      log.error('sessions:switchConversation ended the session and then could not move the card', {
        cardId: cardId.slice(0, 80),
        error: errorText(err),
      });
      return { ok: false, reason: 'unavailable' };
    }
    return { ok: true, changed: true };
  });

  // ── SWITCH THIS CARD TO ANOTHER AI (E40 item 11, #1294) ───────────────────
  //
  // `sessions:switchConversation`'s twin, one level up: that one moves a card to
  // another conversation with the SAME AI, this one moves it to another AI. Its
  // own channel for the same reason — `sessions:create` must never move a card as
  // a side effect of starting it — and the same shape: everything that could
  // refuse is checked before the card is touched, then the live session goes,
  // then the card is re-pointed, and the renderer re-arms the lazy spawn.
  //
  // WHAT HAPPENS TO THE CONVERSATION IT LEAVES: it is PARKED under the AI it
  // belongs to (`ai-switch.ts`), never dropped. Switching back un-parks it into
  // the head, and the ordinary start resumes it through that AI's own `resume`
  // capability — the real resume, and the only switch the UI calls one. A
  // target with nothing parked starts fresh; that is the first switch, which
  // #1295 briefs through `aiSwitchBriefing`.
  //
  // ASKING FIRST is #1127's offer, unchanged: a busy card is refused with what it
  // is busy with, the composer's menu asks, and only a request carrying the
  // user's yes (`stopFirst === true`, never truthiness) stops the turn.
  broker.handle('sessions:switchAi', (_e, req: unknown): SwitchAiResult | Promise<SwitchAiResult> => {
    const { cardId, providerId } = (req ?? {}) as { cardId?: unknown; providerId?: unknown };
    // A PM goes only to an AI that can be one (issue 2345). Whether it is signed in may
    // have to be looked at again, so this one waits; every other card is answered at once.
    if (typeof cardId === 'string' && isProviderIdShape(providerId) && deps.startedSessions?.noPmOn && deps.startedSessions.isPmCard?.(cardId)) {
      const on = deps.persist.list().find((s) => s.id === cardId)?.identity.providerId;
      if (on !== providerId && registeredHere(providerId)) {
        return deps.startedSessions.noPmOn(providerId).then((why): SwitchAiResult => {
          if (!why) return switchAi(req);
          log.warn('sessions:switchAi refused: not-for-pm', { cardId: cardId.slice(0, 80), providerId, why });
          return { ok: false, reason: 'not-for-pm', no: why };
        });
      }
    }
    return switchAi(req);
  });

  const switchAi = (req: unknown): SwitchAiResult => {
    const { cardId, providerId, stopFirst } = (req ?? {}) as {
      cardId?: unknown;
      providerId?: unknown;
      stopFirst?: unknown;
    };
    const no = (reason: SwitchAiRefusal): SwitchAiResult => {
      log.warn(`sessions:switchAi refused: ${reason}`, {
        cardId: typeof cardId === 'string' ? cardId.slice(0, 80) : typeof cardId,
        providerId: typeof providerId === 'string' ? providerId.slice(0, 100) : typeof providerId,
      });
      return { ok: false, reason };
    };
    // §5.29: both cross from the renderer and are untrusted
    if (typeof cardId !== 'string' || !isProviderIdShape(providerId)) return no('bad-request');
    const card = deps.persist.list().find((s) => s.id === cardId);
    if (!card) return no('no-card');
    // already there — nothing to do, and not worth stopping a session over
    if (card.identity.providerId === providerId) return { ok: true, changed: false };
    // The target has to be something this run can start. Asked BEFORE the
    // card is touched: a switch to an AI that is not here would leave the card
    // on nothing, and `start-plan.ts` would quietly fall back to the default —
    // the opposite of what the user picked.
    let registered = false;
    try {
      registered = deps.isRegisteredProvider(providerId);
    } catch (err) {
      log.warn('sessions:switchAi could not ask the registry', { error: errorText(err) });
    }
    if (!registered) return no('unavailable');

    // A PM nobody has written to has nothing to hand over and nothing to go back to: it
    // is on another AI, and that is all (issue 2345).
    if (deps.startedSessions?.isIdlePm?.(cardId)) {
      deps.persist.upsert({
        ...card,
        identity: { ...card.identity, providerId },
        model: undefined,
        conversationSettings: undefined,
        aiSwitches: undefined,
      });
      cardsChanged();
      log.info('sessions:switchAi: a PM that has not started is on another AI', { cardId, to: providerId });
      return { ok: true, changed: true };
    }

    if (stopFirst !== true) {
      for (const [liveId, cid] of cardOfLive) {
        if (cid !== cardId) continue;
        const status = manager.get(liveId)?.status;
        if (status === 'working' || status === 'needs-permission' || status === 'needs-input') {
          log.warn('sessions:switchAi refused: busy', { cardId: cardId.slice(0, 80), status });
          return { ok: false, reason: 'busy', busy: status === 'working' ? 'working' : 'waiting' };
        }
      }
    }

    const nameOf = (id: string): string => {
      try {
        return deps.providerName?.(id) || id;
      } catch {
        return id;
      }
    };
    // The Feed of the session being left, BEFORE it is torn down (#1295): for
    // an AI with no transcript, it is the only record of the conversation the
    // briefing can summarise. A copy of the list, not the live buffer.
    const markId = globalThis.crypto.randomUUID();
    departedFeeds.delete(cardId);
    try {
      for (const [liveId, cid] of cardOfLive) {
        if (cid !== cardId) continue;
        // kept even when EMPTY: a live session with nothing in its Feed is a
        // conversation with nothing to hand over, which is not the same as one
        // that was not open and could not be read (the host's distinction)
        if (!deps.streamFeed) break;
        departedFeeds.set(cardId, { markId, ...deps.streamFeed.read(liveId) });
        break;
      }
    } catch (err) {
      log.warn('could not keep the Feed of the session being left', { error: errorText(err) });
    }
    // Point of no return. The live session goes first, so nothing is still
    // writing the old AI's conversation id onto the card while it moves.
    dropLiveForCard(cardId, 'switched-ai');
    deps.startedSessions?.letStart?.(cardId);
    try {
      const fresh = deps.persist.list().find((s) => s.id === cardId) ?? card;
      const at = new Date().toISOString();
      deps.persist.upsert(
        switchCardAi(
          fresh,
          { providerId: fresh.identity.providerId, name: nameOf(fresh.identity.providerId) },
          { providerId, name: nameOf(providerId) },
          at,
          markId
        )
      );
      // before anything can start it: what it is told then is decided here
      deps.startedSessions?.pmMoved?.(cardId, fresh.identity.providerId, !!fresh.conversations?.[providerId]);
      cardsChanged();
      log.info('sessions:switchAi moved a card', {
        cardId,
        from: fresh.identity.providerId,
        to: providerId,
        // whether it is going BACK to a conversation it has with that AI
        returning: !!fresh.conversations?.[providerId],
      });
    } catch (err) {
      // The session is already gone, and it may be one the user agreed to stop.
      // Say so rather than reject: the card's own "session ended" says the rest,
      // and it is still on the AI it was on, with its conversation in place.
      log.error('sessions:switchAi ended the session and then could not move the card', {
        cardId: cardId.slice(0, 80),
        error: errorText(err),
      });
      return { ok: false, reason: 'unavailable' };
    }
    const limitGone = !!card.startedBy?.cardId && deps.startedSessions?.limited?.(providerId) === false;
    return { ok: true, changed: true, ...(limitGone ? { limitGone } : {}) };
  };

  // ── `sessions:setTransport` IS GONE (#952) ─────────────────────────────────
  //
  // Per-card transport (P2-E18-08b), driven by the grid's ⋯ menu. #873 removed
  // that menu item, leaving a channel with no caller; this item removed the other
  // value it could be set to, leaving a channel that could only ever refuse
  // `'pty'` as `bad-value` or write `'stream'` over `'stream'`.
  //
  // TWO THINGS IT TAUGHT ARE STILL LIVE ELSEWHERE, which is why they are recorded
  // here rather than deleted with the code:
  //
  // 1. It ACCEPTED always and applied on the next spawn, like
  //    `sessions:setAutonomy` below, which has the identical constraint (the CLI
  //    cannot change either on a live session). The first version REFUSED while a
  //    session was live, and Dan hit two problems within minutes: it contradicted
  //    the control immediately above it in the same menu, and it said "stop this
  //    session first" when a live session has no stop control at all. The concern
  //    — a card's stored answer disagreeing with the running process — is real and
  //    is answered by SAYING SO (`pending: true`), never by refusing. Autonomy has
  //    carried that trade since E10-05 and still does.
  // 2. It called `cardsChanged()`, and it was the documented exception to the note
  //    above that function: a renderer-initiated change to the persisted half
  //    normally needs no push because the caller refreshes at its own call site —
  //    true of renaming a card, whose caller is the rail — but the ⋯ menu had no
  //    route to the rail's refresh. Any future write reached from the grid rather
  //    than the rail needs the same push.
  //
  // The stored `PersistedSession.transport` field STAYS. See its docblock in
  // `workspace/store.ts`: it is the persistence half of §5.3's adapter contract,
  // it is what a second provider's transport would be recorded in, and a v3
  // migration whose only job is deleting a field that already means what absent
  // means would be churn. What is gone is the ability to SET it to something this
  // host cannot host.

  // per-card autonomy (E10-05): persists to the record; the CLI can't change
  // mode mid-flight, so it applies on the NEXT spawn/resume of this card
  /** Answers with the mode the card has now: not always the one that was picked (issue 2430). */
  broker.handle('sessions:setAutonomy', (_e, cardId: string, autonomy: string): AutonomyMode | undefined => {
    if (typeof cardId !== 'string') return;
    // §5.29: untrusted renderer input, so the parameter stays `string` and the
    // vocabulary is checked at runtime. The check is the SHARED guard as of
    // #618 — it was an inline `['plan', 'ask', …]` array, which is the one copy
    // of the list whose going stale means silently refusing a mode the chips
    // still offer.
    if (!isAutonomyMode(autonomy)) return;
    return setCardMode(cardId, autonomy);
  });

  const setCardMode = (cardId: string, wanted: AutonomyMode): AutonomyMode => {
    const prior = deps.persist.list().find((s) => s.id === cardId);
    const pmCard = prior && (prior.identity.providerId !== CLAUDE_PROVIDER_ID || pmOnOther(prior)) ? prior.startedBy?.cardId : undefined;
    const autonomy = (pmCard !== undefined && deps.startedSessions?.workerMode?.(pmCard, wanted)) || wanted;
    if (prior) {
      deps.persist.upsert({ ...prior, autonomy });
      publishCardMode(cardId, autonomy);
    }
    deps.startedSessions?.modePicked?.(cardId);
    // …and NOW, on the live session, when its AI has a live switch (E40 item
    // 06, #1289: ACP's `session/set_mode`). Claude's has none, so for Claude
    // this is a no-op and the stored choice still applies at the next start.
    // Fire-and-forget: the AI announces the mode it is really in through
    // `mode` events, which is what the chip's live state reads.
    for (const [liveId, cid] of cardOfLive) {
      if (cid === cardId) void manager.setMode(liveId, autonomy);
    }
    return autonomy;
  };

  // Freeform task label for a card (E7-03), persisted across restarts — and
  // since P2-E7-06 the act that PINS it: typing makes the label the user's and
  // no later `ai-title` may touch it, clearing the field hands it back to auto.
  // `typedLabel` owns both halves of that rule.
  broker.handle('sessions:setTaskLabel', (_e, cardId: string, label: string) => {
    if (typeof cardId !== 'string' || typeof label !== 'string') return;
    const prior = deps.persist.list().find((s) => s.id === cardId);
    if (!prior) return;
    const typed = typedLabel(label);
    deps.persist.upsert({ ...prior, ...typed });
    // Echoed even though the renderer initiated it: a card's label renders in
    // the grid header AND the rail row, and only one of the two was the caller.
    publishLabel(cardId, typed.taskLabel);
  });

  // The auto-label switch (P2-E7-06, §5.11 litmus #4). It lives HERE rather
  // than beside `settings:setAutoTrust` in `index.ts` because flipping it has
  // to move what is on screen, and the label plumbing that does that is this
  // module's.
  broker.handle('settings:getAutoLabels', () => deps.autoLabels());
  broker.handle('settings:setAutoLabels', (_e, on: boolean) => {
    deps.setAutoLabels(on === true);
    const enabled = deps.autoLabels();
    // Re-publish EVERY card's label under the new setting: off takes the auto
    // ones off screen, on puts them straight back from a value we never
    // deleted. Waiting for the next `ai-title` line would work — the CLI
    // re-emits every turn — but "every turn" is minutes on an idle session, and
    // a switch you flip that appears to do nothing is a switch nobody trusts.
    //
    // Every card, not every LIVE one. A suspended card still has a panel and a
    // rail row, both showing the label it was left with, and neither has a live
    // session behind it — so walking `cardOfLive` would leave exactly the cards
    // nobody is looking at still displaying a phrase from a prompt, which is
    // the one thing this switch exists to prevent.
    for (const card of deps.persist.list()) {
      publishLabel(card.id, visibleTaskLabel(card, enabled));
    }
    return enabled;
  });

  // The AI-label switch (#758). Beside the one above because they govern the
  // same field, but they are NOT the same kind of switch and the difference is
  // the whole reason this one exists separately: `autoLabels` decides whether a
  // phrase we already have is SHOWN, and costs nothing either way; this decides
  // whether the app may SPEND the owner's subscription to write a new one.
  //
  // So there is no re-publish sweep here. Turning it on makes no label appear
  // until a turn ends — nothing has been generated yet — and turning it off
  // takes nothing off screen, because a label already written is a perfectly
  // good auto label and the screen-share switch above is what hides those.
  broker.handle('settings:getAiLabels', () => deps.aiLabels?.() ?? false);
  broker.handle('settings:setAiLabels', (_e, on: boolean) => {
    // A wiring with no setter answers "still off" rather than pretending, which
    // is what `took()` on the renderer side reads as a refusal (#440).
    deps.setAiLabels?.(on === true);
    return deps.aiLabels?.() ?? false;
  });

  // How much label is shown (#877). A preference about RENDERING, so unlike the
  // switch above it spends nothing and needs no re-publish: the renderer clamps
  // what it already holds.
  broker.handle('settings:getTaskLabelSize', () => deps.taskLabelSize?.() ?? DEFAULT_TASK_LABEL_SIZE);
  broker.handle('settings:setTaskLabelSize', (_e, size: unknown) => {
    // §5.29: untrusted renderer input, so the vocabulary is checked at runtime
    // against the SHARED guard — an inline copy of the list is the one thing
    // that can go stale and silently refuse a size the dialog still offers.
    if (isTaskLabelSize(size)) deps.setTaskLabelSize?.(size);
    return deps.taskLabelSize?.() ?? DEFAULT_TASK_LABEL_SIZE;
  });

  // rename a card by cardId (works for suspended cards too) — updates the
  // persisted title and the live session if one is running
  broker.handle('sessions:renameCard', (_e, cardId: string, title: string) => {
    if (typeof cardId !== 'string' || typeof title !== 'string') return;
    // A BLANK NAME IS NOT A RENAME (#294), and this is the half of that rule
    // that survives a restart. `manager.rename` already refuses one — but only
    // for the LIVE record, so an empty title reaching here still went into the
    // persisted store, where every reader downstream had to defend against it.
    // The guard belongs on both sides of the boundary anyway: the rail's is
    // what makes the field behave, this is what makes `''` impossible.
    const clean = clipCodeUnits(title.trim(), 120);
    if (!clean) return;
    const prior = deps.persist.list().find((s) => s.id === cardId);
    if (prior) deps.persist.upsert({ ...prior, identity: { ...prior.identity, title: clean } });
    for (const [liveId, cid] of cardOfLive) if (cid === cardId) manager.rename(liveId, clean);
  });

  // Rename by LIVE id. Nothing in the renderer calls this yet — the rail and the
  // palette rename by CARD id, above — which is exactly why it is the channel
  // #347 is really about: it validated nothing, so a non-string title reached
  // `title.trim()` (a TypeError) and an unknown id reached `mustGet` (a throw),
  // and the first caller written against it would have inherited both over an
  // uncaught `.then`. It answers `null` for a rename that did not happen and the
  // record for one that did (#347).
  broker.handle('sessions:rename', (_e, liveId: string, title: string) => {
    if (typeof liveId !== 'string') return refuse('sessions:rename', 'session id must be a string');
    if (typeof title !== 'string')
      return refuse('sessions:rename', 'title must be a string', { sessionId: liveId });
    // A blank title is not a refusal to warn about: `manager.rename` drops it
    // and says so, the same rule `sessions:renameCard` applies (#294).
    manager.rename(liveId, title);
    const r = manager.get(liveId);
    // persist the rename so it survives a restart
    const cardId = cardOfLive.get(liveId);
    if (cardId && r) {
      const prior = deps.persist.list().find((s) => s.id === cardId);
      if (prior) deps.persist.upsert({ ...prior, identity: { ...prior.identity, title: r.identity.title } });
    }
    // `null`, not `undefined`, for a session that is not there: "nothing
    // changed" is then one value across the whole non-throwing contract rather
    // than two that a caller has to test for separately (#347).
    return r ?? null;
  });

  // ── THE TERMINAL IPC IS GONE (#952) ──────────────────────────────────────────
  //
  // Six channels went with the PTY transport, and they are worth naming because
  // each one was load-bearing for something that no longer has a mechanism:
  //
  //   pty:attach    replayed the scrollback and then streamed, minting the #117
  //                 EPOCH. Subscribing and snapshotting had to stay in one
  //                 synchronous tick, which is what made the handover exact:
  //                 every byte up to that instant in the snapshot, every byte
  //                 after it on `pty:data:<id>` stamped with the epoch.
  //   pty:snapshot  a READ of the same ring buffer for find (#517, §5.31),
  //                 deliberately NOT attach — attach replaced the session's
  //                 single feed, so answering find through it would have cut the
  //                 stream to the pane the user was looking at.
  //   pty:data:<id> the byte feed itself.
  //   pty:detach / pty:input / pty:resize
  //
  // NOTHING REPLACES THEM AND NOTHING SHOULD. A Direct session's output is
  // already structured when it arrives — typed stream-json messages become feed
  // blocks (`sessions:feedEvent`) — so there is no byte stream to attach to, no
  // scrollback ring to search, and no terminal geometry to resize. §5.31's find
  // lost its Terminal group with the surface it searched (#873 took the pane,
  // this took the buffer); the Feed group is what remains and it searches
  // rendered blocks, which is a better answer than raw bytes ever was.
  //
  // The epoch protocol is the one piece worth remembering: it existed because a
  // snapshot and a live stream are two sources that can overlap, and the renderer
  // needed to know which bytes it had twice. A typed message stream has no such
  // ambiguity, which is why deleting it costs nothing rather than leaving a gap.

  return {
    labelFor,
    // The live -> card binding, read-only, for the one consumer OUTSIDE the
    // renderer that needs it: the notification rules engine (P2-E14-03). A
    // rule is scoped to a CARD (it has to survive the session it was written
    // for), while a feed event carries the LIVE id — and this map is the only
    // place that join exists. Returned rather than exported as a module-level
    // map so it stays one-per-registration, like everything else in here.
    cardIdFor: (liveSessionId: string) => cardOfLive.get(liveSessionId) ?? null,
    /** the other direction (#1800): the session running on a card, or null */
    liveIdFor: (cardId: string): string | null => {
      for (const [liveId, c] of cardOfLive) if (c === cardId) return liveId;
      return null;
    },
    closeForGood,
    putToSleep: (cardId: string): void => dropLiveForCard(cardId, 'asleep'),
    endForRestart: (cardId: string): void => {
      dropLiveForCard(cardId, 'restarted');
      deps.startedSessions?.letStart?.(cardId);
    },
    setCardMode: (cardId: string, mode: AutonomyMode): void => void setCardMode(cardId, mode),
    canResume: (cardId: string): boolean => {
      const card = deps.persist.list().find((s) => s.id === cardId);
      return !!card && conversationFieldOf(card).conversation !== undefined;
    },
    allowAll: (liveId: string): void => {
      streamPermissions?.setAllowAll(liveId);
      pushGrants(liveId);
    },
    // The other two consumers outside the renderer, both P2-E14-04's toast:
    // what is being asked, and the one function that answers it.
    pendingPermissionFor,
    decidePermission,
  };
}

/**
 * The model and effort this card kept for the conversation it is about to
 * resume (#1317), or nothing. Only for a plain resume of the SAME conversation
 * the settings were kept for: a fresh start has none to restore, a fork is a
 * new conversation, and a card whose head has moved on must not carry the old
 * conversation's choice into the new one.
 */
export function keptSettingsFor(
  card: Pick<PersistedSession, 'conversationSettings'> | undefined,
  resumeSessionId: string | undefined,
  forkSession: boolean | undefined
): { model?: string; effort?: string; brief?: string } | undefined {
  const kept = card?.conversationSettings;
  if (!kept || !resumeSessionId || forkSession || kept.conversation !== resumeSessionId) return undefined;
  const out = {
    ...(kept.model ? { model: kept.model } : {}),
    ...(kept.effort ? { effort: kept.effort } : {}),
    ...(kept.brief ? { brief: kept.brief } : {}),
  };
  return Object.keys(out).length > 0 ? out : undefined;
}
