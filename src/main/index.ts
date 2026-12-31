import { parseClaudeVersion } from './providers/claude-detect';
import { resolveCliPath } from './providers/claude-cli-path';
import { runCapture } from './transport/run-capture';
import { errorText } from '../shared/error-text';
import { saidWithOtherAi } from '../shared/ai-switch';
import { dispatchedIn } from '../shared/dispatch-lineage';
import { keptClosedIn } from '../shared/kept-closed';
import { savedEffortIn } from '../shared/effort';
import { applyBadge, parseBadgeRequest } from './app-badge';
import { customProgramOk, detectEditors, editorPrefOf, launchEditor, realEditorEnv, resolveEditor } from './editor/editor-launch';
import {
  app,
  BrowserWindow,
  clipboard,
  Menu,
  nativeImage,
  net,
  Notification,
  powerMonitor,
  powerSaveBlocker,
  protocol,
  safeStorage,
  screen,
  session,
  shell,
} from 'electron';
import { E2E_MONITOR_ENV, placeOnTestDisplay } from '../shared/test-display';
import path from 'path';
import fs from 'fs';
import {
  ArrangementMemories,
  isOnAnyDisplay,
  metricsChangeRestores,
  planDisplayRestore,
  rescueOffscreen,
  windowOptionsFrom,
  WindowState,
} from './window-state';
import { MINIMIZED_IS_REACHABLE, gateUnreachable, unreachableReason } from './window-reach';
import { rectText, watchMainWindowPlacement } from './window-placement-log';
import { WorkspaceStore, displayFingerprint } from './workspace/store';
import { flushAtQuit } from './workspace/quit-flush';
import os from 'os';
import { LogSink, createLogger } from './log/logger';
import { noNameLookups } from './no-name-lookups';
import { registerBuiltinContributions, registerCustomAi, unregisterCustomAi } from './bootstrap';
import { AisStore } from './ai-catalog/ais-store';
import { AiCatalogService } from './ai-catalog/service';
import { registerAisIpc } from './ai-catalog/ipc';
import { readTestDisplayState, registerTestDisplayIpc, snapshotScreens } from './test-display';
import { showOsToast, toastsMuted } from './events/os-toast';
import { checkRegistry, lastRegistryCheck } from './ai-catalog/registry-refresh';
import { testAcpCommand } from './providers/acp/custom-acp';
import { registry } from './extensibility';
import { StreamService } from './transport/stream-service';
import { createDiagnosticLogger } from './transport/diagnostics';
import { CpuHeartbeat } from './diagnostics/cpu-heartbeat';
import { wireKeepAwake } from './power/keep-awake-wiring';
import { wireRepeatedFailure } from './events/repeated-failure-wiring';
import { ProcessCensus } from './diagnostics/process-census';
import { liveChildren, takeGitStarts } from './diagnostics/live-children';
import { registerReportIpc } from './diagnostics/report-ipc';
import { registerFeatureRequestIpc } from './feedback/feature-request-ipc';
import { EventLoopDelay } from './diagnostics/event-loop';
import { PerfCapture } from './diagnostics/perf-capture';
import type { PerfBatch } from '../shared/perf';
import { StreamPermissions } from './sessions/stream-permissions';
import type { PermissionRequest } from '../shared/ipc/permissions';
import { StreamCommands } from './sessions/stream-commands';
import { StreamModel } from './sessions/stream-model';
import { modeNow } from './sessions/mode-now';
import { StreamMode } from './sessions/stream-mode';
import { StreamApiKey } from './sessions/stream-api-key';
import { StreamFastMode } from './sessions/stream-fast-mode';
import { StreamPlanLimit } from './sessions/stream-plan-limit';
import { ContinueAtReset } from './sessions/continue-at-reset';
import { StreamBackground } from './sessions/stream-background';
import { StreamWakeups } from './sessions/stream-wakeups';
import { StreamWorkers } from './sessions/stream-workers';
import { StreamFileEdits } from './sessions/stream-file-edits';
import type { PlaceCandidate } from '../shared/session-workers';
import { isInside, pathKey } from '../shared/projects';
import { StreamSuggestions } from './sessions/stream-suggestions';
import { StreamRemoteControl } from './sessions/stream-remote-control';
import { StreamFeed } from './feed/stream-feed';
import { ContextRefs } from './feed/context-refs';
import { SessionManager } from './sessions/session-manager';
import { HookListener } from './hooks/hook-listener';
import { TranscriptWatcher } from './transcripts/watcher';
import { HistoryRepairLog } from './sessions/history-repair-log';
import { FolderSettingsNotices } from './sessions/folder-settings-notices';
import { folderDecisions } from './providers/codex/folder-decisions';
import { claudeFolders } from './providers/claude-folder-settings';
import { registerSessionIpc, SessionIpcHandle } from './sessions/ipc';
import { registerGroupIpc } from './workspace/group-ipc';
import { registerProjectIpc } from './workspace/project-ipc';
import { defaultWorktreeRoot, longSpelling, reopenFolderIn, WorktreeJobs } from './workspace/worktree-jobs';
import { startOffersOf } from '../shared/models';
import { LastTurnFailed } from './sessions/last-turn';
import { HeldWorkers, heldRefusal, heldWords } from './sessions/held-workers';
import { StartedModes } from './sessions/started-modes';
import { StartedSessions } from './sessions/started-sessions';
import { WorkerAis } from './sessions/worker-ais';
import { WorkerRefusals } from './sessions/worker-refusals';
import { closeCardResultOf, startedStateOf, type StartedByChange } from '../shared/started-sessions';
import { pmInTurn } from './pm/job-ends';
import { AiWeeks } from './pm/ai-weeks';
import { PmAis } from './pm/pm-ais';
import { PmRefused } from './pm/pm-refused';
import { PmSessions } from './pm/pm-sessions';
import { checkoutAt, hasRemoteAt } from './pm/checkout';
import { ProjectPms } from './pm/project-pm';
import { projectHolding } from './pm/phone-name';
import { ProjectCommands } from './pm/project-commands';
import { hasCommand } from './pm/start-command';
import { PmRulesFiles } from './pm/pm-rules-file';
import { PmTexts } from './pm/pm-texts';
import { reportLine } from './pm/report-line';
import { JobCopies } from './pm/job-copy';
import { hasCiConfig } from './pm/ci-config';
import { withPmStarts } from './pm/card-starts';
import { lookAtFolder } from './pm/folder-look';
import { CardWaker } from './sessions/card-waker';
import { WorkerSleep, withSleeping, type SleepRow } from './sessions/worker-sleep';
import { isAtWork, keepSleep, onlyScheduled, windowSaysOf, type WorkFacts } from './sessions/sleep-facts';
import { StreamSchedules } from './sessions/stream-schedules';
import type { WakeAnswer } from '../shared/worker-sleep';
import { limitReachedUntil } from '../shared/plan-limit';
import { registerPmIpc } from './pm/pm-ipc';
import type { WorktreeJob } from '../shared/projects';
import { refOfBranch } from '../shared/pm-branch';
import { WorktreeFinisher } from './workspace/worktree-finish';
import { RepoGitQueue } from './workspace/repo-git-queue';
import { MovedFolders, registerMovedFolderIpc } from './sessions/moved-folder';
import { fakeGhOf, prsForBranch, runGh } from './workspace/gh-cli';
import { registerMcpIpc } from './mcp/ipc';
import { samePath } from './project-key';
import { registerFsIpc } from './fs/ipc';
import { registerFileSearchIpc } from './fs/search/ipc';
import { ripgrepBinary } from './fs/search/rg-binary';
import type { ToolWrite } from './fs/file-writers';
import { knowersOf } from './fs/file-knowers';
import { isSameOrigin } from './same-origin';
import type { FileWriter } from '../shared/ipc/fs';
import { fileAppLinkStore, permissionAllowed, registerAppLinksIpc } from './app-links';
import { registerDocImageProtocol } from './fs/doc-image';
import { createPageShots, electronPageRenderer } from './fs/page-snapshot';
import { registerHtmlPreviewIpc } from './html-preview/ipc';
import { HTML_PREVIEW_SCHEME } from '../shared/html-preview';
import { feedPictures } from './feed/pictures';
import { compactionSummaries, compactionSummaryAnswer } from './feed/compaction-summaries';
import { createFeedPictureAnswer, emptyFeedPictureDir, openFeedPicture, type DrawThumbnail } from './feed/picture-serve';
import { sentFiles } from './feed/sent-files';
import { createSentFiles } from './feed/sent-file-serve';
import { SENT_PICTURE_MAX_HEIGHT, SENT_PICTURE_MAX_WIDTH } from '../shared/sent-file';
import { FEED_THUMB_HEIGHT, FEED_THUMB_WIDTH } from '../shared/feed-picture';
import { bundledManualDir } from './fs/manual-dir';
import { ReadScope } from './fs/read-scope';
import { holdClose, UnsavedFiles } from './unsaved-files';
import { savesLanded, savesRunning } from './fs/write-file';
import { editingAllowed } from '../shared/edit-files';
import { IpcBroker } from './ipc/broker';
import { allCapabilities, Channel } from '../shared/ipc/capabilities';
import { EventFeed } from './events/feed';
import { Notifier, inQuietHours, quietWindowOf } from './events/notifier';
import { BackgroundDoneHold } from './events/background-done-hold';
import {
  ACTION_NEEDS_YOU_SOUND,
  ACTION_OS_TOAST,
  ACTION_PUSH,
  ACTION_SOUND,
  ACTION_SPEAK,
  ACTION_WEBHOOK,
  defaultRules,
  inQuietWindow,
  visibilityAcross,
  type WindowVisibility,
} from './events/rules';
import type { QuietState } from '../shared/quiet-hours';
import type { NotificationPrefs } from '../shared/notifications';
import { RuleActionRegistry, RulesEngine } from './events/rules-engine';
import { NeedsYouReminder } from './events/needs-you-reminder';
import {
  PermissionToasts,
  toastActionsSupported,
  toastButtonActions,
  toastTag,
} from './events/permission-toast';
import { permissionToastText } from './events/permission-toast-text';
import { stampToastActivator, startMenuShortcutPath } from './toast-shortcut';
import { notificationBody, sessionNameAmong } from './events/notification-text';
import { createMainI18n } from './i18n';
import { languageFromUi } from '../shared/i18n';
import {
  APP_USER_MODEL_ID,
  DEV_TOAST_ACTIVATOR_CLSID,
  START_MENU_SHORTCUT_NAME,
  TOAST_ACTIVATOR_CLSID,
} from '../shared/app-identity';
import { registerRulesIpc } from './events/rules-ipc';
import { registerDigestIpc } from './events/digest-ipc';
import { DEFAULT_SOUND } from '../shared/sounds';
import { siblingSenderId } from '../shared/sibling-message';
import { SoundActions } from './events/sound-actions';
import { createRendererAudioSink } from './events/audio-sink';
import { registerSoundIpc } from './events/sound-ipc';
import { PushActions } from './events/push-actions';
import { registerPushIpc } from './events/push-ipc';
import { SecretStore } from './secrets/store';
import { GitService } from './git/git-service';
import { attrPathList } from './git/git-attributes';
import { isCommitRef, isLogQuery, isRev } from './git/git-log';
import { type GitWriteResult, asPathList } from './git/git-write';
import { BusHost, type BusNotes, type BusQueries } from './bus/host-channel';
import { SessionQueries, assistantLabelFor, feedOf, summariesFrom } from './sessions/queries';
import { resolveMentionsWithHandoffs } from './sessions/mention-handoff';
import { HandoffRequests } from './sessions/handoff-request';
import { createMentionGitLookup, createMentionTreeLookup, MENTION_GIT_BUDGET_MS } from './sessions/mention-git';
import { buildContextOffer } from './sessions/context-drop';
import { createBriefingHost } from './sessions/ai-briefing-host';
import { quoted, renderOutput } from './bus/bus-tools';
import { SiblingDelivery } from './sessions/delivery';
import { Blackboard } from './sessions/blackboard';
import { pushSiblingMessage, registerDeliveryIpc } from './sessions/delivery-ipc';
import { registerDispatchIpc } from './sessions/dispatch-ipc';
import {
  WAITING_NOTE_CONTEXT,
  aiNoteClearer,
  busNotes,
  registerNoteIpc,
  waitingNoteClearer,
} from './sessions/note-ipc';
import { IdleNoteHost, type IdleCard } from './sessions/idle-note-host';
import { statusChangeIsActivity } from './sessions/idle-note';
import { SideCallUsage } from './usage/side-call-usage';
import type { OneShotUsage, ProviderCapabilities } from './extensibility/contributions';
import { priceUsage } from './usage/price';
import { conversationFile } from './transcripts/paths';
import { runUpgrade } from './upgrade/run';
import { cardStatusOf, isMidTurn, type AutonomyMode } from '../shared/sessions';
import type { SessionNoteChange } from '../shared/session-note';
import { DispatchResults } from './sessions/dispatch-results';
import { runPreflight } from './preflight';
import { slashCommandsFor, slashHintsFor } from './slash-commands-for';
import { startStaticServer, StaticServer } from './static-server';
import { installCspHeaders } from './csp';
import { parsePopoutFeatures } from './popout-bounds';
import { buildMenuTemplate } from './app-menu';
import { UpdateService, FEED_ENV, isAllowedReleaseUrl } from './update/service';
import { UpdateInstaller, UPDATE_DIR_NAME, resolveHandshake, resolveOffer } from './update/install';
import { launchInstaller } from './update/installer';
import { handOver } from './update/hand-over';
import { tokenSourcesFor } from './update/token';
import type { UpdateHandshake, UpdateInstallStatus } from '../shared/update';
import { ServiceHealthService } from './health/service';
import { SERVICE_STATUS_FEED_ENV } from './health/statuspage';
import { installTerminalAccelerators, makeAcceleratorDeps } from './terminal-accelerators';
import { installWindowZoom, type ZoomDeps } from './window-zoom';
import type { ContextMenuDeps } from './context-menu';
import { installContextMenu, makeContextMenuDeps, sanitizeContextMenuLabels } from './context-menu';
import { CLAUDE_PROVIDER_ID } from '../shared/claude-extra-args';
import type { ContextMenuLabels } from '../shared/context-menu';
import { DEFAULT_CONTEXT_MENU_LABELS } from '../shared/context-menu';
import { PopoutCloses } from './popout-closes';
import {
  Box,
  groupIdFromFrameName,
  isUsableBox,
  LivePopout,
  patchPopoutPositions,
  resolvePopoutBounds,
} from './popout-geometry';
import { dialog } from 'electron';
import { buildIdentity, isReleaseBuild, windowTitle } from '../shared/build-identity';
import { clearDeadHttpCache } from './http-cache';
import { retryFailedRendererLoad } from './renderer-load-retry';
import { acquireInstanceLock, focusRunningWindow, sleepSync } from './single-instance';
import {
  childWindowOptions,
  noActivate,
  noActivateRequested,
  raiseForAttention,
  isSteppedAside,
  revealChildWindow,
  revealWindow,
  setNoActivate,
} from './window-activation';
import { refocusAfterDialog } from './dialog-refocus';
import { performUserRaise } from './user-raise';
import { ForegroundTracker, isFlashing } from './foreground';
import {
  FrontAtEvent,
  logRaise,
  RAISE_EVENT_KINDS,
  performAttentionRaise,
  planAttentionRaise,
  type RaiseRecord,
} from './attention-raise';

/* ---- ONE switchboard per user profile (#289) -------------------------------
 *
 * FIRST, deliberately — above every other statement in this file, because the
 * only thing that makes the lock worth having is that it is taken before
 * anything touches `userData`. Nothing below this point may move above it, and
 * `single-instance.test.ts` pins that textually.
 *
 * What a second instance does WITHOUT the lock is not "two windows, mildly
 * confusing": both instances derive the same fixed `stateDir` from `userData`,
 * so the newcomer's startup sweep deletes the first instance's LIVE hook token
 * files (#282). The first app keeps running and looks fine, but every hook the
 * CLI fires at it now 401s — no status flips, no native-id binding, no
 * permission holds — and the only symptom is a log full of `hook request
 * rejected`. Fail-open becomes fail-BLIND. The workspace store is the same
 * story with a slower fuse: two processes with the same `workspace.json` open,
 * last writer wins, layouts and session records silently lost on quit.
 *
 * The lock is scoped to the userData directory (Chromium's ProcessSingleton),
 * which is why the e2e fixture's per-test isolated homes each get their own and
 * the suite is unaffected — see `e2e/single-instance.spec.ts`.
 */
const isPrimaryInstance = acquireInstanceLock({
  tryLock: () => app.requestSingleInstanceLock(),
  sleep: sleepSync,
  // `process.env` and not the `DEV_URL` const below: this runs during module
  // evaluation, where that const is still in its temporal dead zone. Same
  // variable, and it is set by exactly one thing — electron-vite's dev server —
  // which is exactly the case that needs the retry (see acquireInstanceLock).
  retryForMs: process.env.ELECTRON_RENDERER_URL ? 3_000 : 0,
});
if (!isPrimaryInstance) {
  // `requestSingleInstanceLock()` has ALREADY told the primary we are here (the
  // notification is part of taking the lock, not of quitting), so there is
  // nothing left to do but leave — before a log file is opened, before the
  // workspace store is read, before the hook listener sweeps anything.
  // Pre-message-loop, Electron's `quit()` exits the process outright; the guard
  // at the top of `whenReady` below is the belt to this pair of braces.
  app.quit();
} else {
  app.on('second-instance', () => {
    try {
      // The window is the answer 99% of the time. `currentWindow` is set by
      // createWindow() and nulled when it closes, so this is also the "still
      // booting" case — null until the first window exists.
      if (focusRunningWindow(currentWindow)) {
        if (sink) log.app.info('second launch focused the running window');
        return;
      }
      // No window to raise. On macOS the app survives its last window and only
      // `activate` reopens one — a second launch is the other way a user asks
      // for that, and doing nothing would look like a dead app.
      if (firstWindowMade) reopenWindow();
      else if (sink) log.app.info('second launch while the app is starting: its window is on the way');
    } catch (err) {
      // A second launch must never be able to take the running app down. The
      // log line is best-effort too: `sink` does not exist until `whenReady`.
      if (sink) log.app.warn('second-instance handling failed', { error: errorText(err) });
    }
  });
}

/** Stamped in at build time (P2-E15-15); constant for the process lifetime. */
const BUILD_IDENTITY = buildIdentity();
/** The name the OS window carries when there is nothing unusual to report. */
const APP_NAME = 'switchboard.ai';

// Safe-by-default for every window this app will ever open (§5.29 posture).
app.enableSandbox();
// A page somebody else wrote cannot have a name looked up (issue 2126). Here, before
// `ready`, because every process has to be started with it.
noNameLookups(app.commandLine);

// Tell Windows who we are BEFORE anything can raise a notification (#471; found
// in #422's self-review). Without this, every toast is filed in the Action
// Center under Electron's default identity — Electron's name, Electron's icon,
// pooled with every other unconfigured Electron app. The value is the same
// `appId` the NSIS installer stamps onto the Start-Menu shortcut, which is what
// Windows matches a toast against; `shared/app-identity.ts` says why at length
// and `packaging.test.ts` keeps the two from drifting.
//
// At module scope, not inside `whenReady`: it is a process-wide identity, it is
// documented as safe before ready, and a toast must never be able to beat it.
// A no-op everywhere but win32 — Electron ignores it on the other platforms, so
// there is no platform branch to get wrong.
app.setAppUserModelId(APP_USER_MODEL_ID);
// #675: the COM class Windows calls for a toast pressed in the Action Center.
// FIXED, where Electron would pick a random one per run (and leave a registry
// key behind each time). Before any toast, which is what bakes it in. The
// installed app and an unpackaged run claim different ones, so a dev run never
// answers for the installed app's toasts. `app-identity.ts` has the rest.
const toastActivatorClsid = app.isPackaged ? TOAST_ACTIVATOR_CLSID : DEV_TOAST_ACTIVATOR_CLSID;
if (process.platform === 'win32') {
  try {
    app.setToastActivatorCLSID(toastActivatorClsid);
  } catch {
    // fail-open: the Action Center path is lost, the on-screen toast is not
  }
}

function logsDir(): string {
  try {
    return app.getPath('logs');
  } catch {
    return path.join(app.getPath('userData'), 'logs');
  }
}
let sink: LogSink;
const log = {
  get app() {
    return createLogger(sink, 'app');
  },
  get ui() {
    return createLogger(sink, 'ui');
  },
};

const DEV_URL = process.env.ELECTRON_RENDERER_URL;
// In production the renderer is served over loopback http (not file://) so
// dockview's same-origin-http pop-out works (E8). Set at startup.
let RENDERER_ORIGIN: string | null = null;
let staticServer: StaticServer | null = null;

/** The origin the renderer is served from (dev server or our loopback http). */
function rendererOrigin(): string | null {
  if (DEV_URL) return new URL(DEV_URL).origin;
  return RENDERER_ORIGIN;
}

function isSafeExternalUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

/** How many popout groups a serialized dockview layout carries. */
function popoutGroupCount(layout: unknown): number {
  const groups = (layout as { popoutGroups?: unknown } | null)?.popoutGroups;
  return Array.isArray(groups) ? groups.length : 0;
}

/** dockview's popout window: our own same-origin popout.html. */
function isPopoutUrl(url: string): boolean {
  try {
    const u = new URL(url);
    if (!u.pathname.endsWith('popout.html')) return false;
    const origin = rendererOrigin();
    return !!origin && u.origin === origin;
  } catch {
    return false;
  }
}

let workspace: WorkspaceStore;
let currentWindow: BrowserWindow | null = null;
/**
 * Which of our windows REALLY holds the OS foreground (#1379). Electron's
 * `isFocused()` / `getFocusedWindow()` say "focused" after a refused `focus()`
 * and keep saying it; this reads what Windows tells each window instead. Every
 * window is tracked from birth: the main window in `createWindow`, popouts in
 * `did-create-window`. Off Windows it answers the old way.
 */
const foreground = new ForegroundTracker({ anyFocused: () => BrowserWindow.getFocusedWindow() !== null });
/**
 * **The notification stack's one clock** (P2-E14-05b).
 *
 * Quiet hours made time a rule CONDITION, and a condition that each consumer
 * read from its own `new Date()` would be a condition that three code paths can
 * disagree about — the beep, the rules and the record all deciding
 * independently whether it is 06:59 or 07:00. `RulesEngine` and `Notifier` both
 * take this function, and the trigger carries the Date it returned, so the pure
 * evaluator never calls a clock at all and every case is a table test.
 */
const clock = (): Date => new Date();
// Called when the main window's renderer is gone — closed OR crashed. Module-
// level rather than wired once in the bootstrap because createWindow() runs
// again on macOS `activate`, and the second window needs the same teardown as
// the first (P2-E15-09).
let onRendererLost: ((reason: string) => void) | null = null;
// E40 item 08 (#1291): the AI detection run waits for the FIRST main window
// to be shown — after first paint, so startup paint time is unchanged by
// construction. Taken (and nulled) by the first `ready-to-show`; a later
// window (macOS `activate`) does not run it again.
let onFirstWindowShown: (() => void) | null = null;
// set by the bootstrap once the broker exists; createWindow() runs again on
// macOS `activate`, so a second window must be granted too (P2-E15-04)
let grantFirstParty: ((win: BrowserWindow) => void) | null = null;
// Outbound pushes from module-level helpers. Set by the bootstrap alongside
// the broker: "every channel goes through the broker, in both directions" is
// only true if the helpers obey it too (P2-E15-04).
let pushToRenderer: ((win: BrowserWindow | null, channel: Channel, payload?: unknown) => void) | null =
  null;
// live popout windows, tagged with the dockview group each one hosts (#86).
// The GROUP ID is what matches them to the serialized layout — creation order
// famously doesn't, because dockview registers a popout when its window has
// finished loading, not when it opened.
const popoutWindows: Array<{ win: BrowserWindow; groupId?: string }> = [];
/**
 * Can the user see the app, and are they IN it (§5.9) — the rules engine's
 * visibility condition, across every window (a popped-out card is a window the
 * user can be looking at while the main one is minimized). "In it" is the OS's
 * answer (#1468), not Electron's `isFocused()`, which a refused raise leaves
 * saying true for a window behind another app.
 */
const appVisibility = (): WindowVisibility =>
  visibilityAcross([currentWindow, ...popoutWindows.map((p) => p.win)], (w) => foreground.isFront(w));
// true while a saved layout is being restored: dockview reopens popouts ~100ms
// apart, so a geometry nudge during that window would make the renderer
// serialize a layout that is missing the popouts still to come (#86)
let restoringLayout = false;
// #864: true while the displays are settling after a hotplug, sleep or wake.
// Geometry saving is suspended for that window, because where the OS has just
// shoved the main window is not where the user put it — and recording it would
// overwrite the very note the restore is about to read.
let displaySettling = false;
/** a restore deferred because the window was minimized or fullscreen (#864) */
let retryWhenVisible = false;
/**
 * Has the current main window been shown yet? (#1277) It is created with
 * `show: false` and shown on `ready-to-show`, so for the first beat of every
 * launch it is legitimately invisible — and the reachability gate must not read
 * "not shown yet" as "nobody can see it".
 */
let mainWindowShown = false;
/** set once the display handlers exist; runs a deferred restore (#864) */
let onWindowBecameVisible: (() => void) | null = null;
/**
 * Re-judge whether the current main window is on an attached display (#1277),
 * from a DISPLAY event rather than a window one — see `PlacementWatch.recheck`.
 */
let recheckMainPlacement: (() => void) | null = null;
let busySessions: () => string[] = () => [];
let quitConfirmed = false;
/** the problem reports: a Windows shutdown comes with no `quit` */
let reportsRef: { quitting: () => void } | null = null;
/** Windows may be signing out or shutting down (`maybe`), or is (`now`): sessions that end then ended with it */
let systemEnding: { maybe(): void; now(): void } | null = null;

function workAreas() {
  return screen.getAllDisplays().map((d) => d.workArea);
}

/** A positive millisecond count from an env var, or undefined. Junk and
 *  negatives fall through to the caller's default rather than disabling a
 *  timeout by accident. */
function positiveMs(raw: string | undefined): number | undefined {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/**
 * Is a scripted quit in charge? Then nothing may be put in front of it.
 *
 * TWO vars, deliberately, because the old single one could not express what an
 * automated run actually needs (#185):
 *
 * - `SWITCHBOARD_AUTOCLOSE=<seconds>` arms a TIMED self-quit (smoke checks).
 *   It implies "don't prompt" — a quit nobody is watching must not stop at a
 *   modal — but you cannot ask for the suppression alone without also arming
 *   the timer, and the one value that would (`0`) reads as "off" to anyone
 *   who sees it.
 * - `SWITCHBOARD_NO_QUIT_CONFIRM=1` is the suppression BY ITSELF. This is what
 *   a test harness wants: the app lives until the harness closes it, and the
 *   close is never intercepted. The e2e fixtures set it on every launch.
 *
 * Both are dev/test-only escape hatches; neither is documented to users, and a
 * real install has neither set, so the dialog behaves exactly as before.
 */
function scriptedQuit(): boolean {
  return !!process.env.SWITCHBOARD_NO_QUIT_CONFIRM || !!process.env.SWITCHBOARD_AUTOCLOSE;
}

/**
 * `SWITCHBOARD_MUTE_AUDIO=1` — behave exactly as though the cue was played, and
 * play nothing (P2-E14-05a). For the e2e suite, which runs on the machine its
 * owner is sitting at.
 *
 * NON-PACKAGED BUILDS ONLY, the rule `SWITCHBOARD_BIND_GIVEUP_MS` and the
 * update feed already follow: a stray variable in a user's environment must
 * never be able to silence the shipped app's notifications.
 */
function audioMuted(): boolean {
  return !app.isPackaged && !!process.env.SWITCHBOARD_MUTE_AUDIO;
}

// `SWITCHBOARD_MUTE_TOASTS=1`: build, track and log every OS toast, and show
// none (#1338). The audio mute's twin, for the same suite; see `events/os-toast.ts`.
const toastMuted = toastsMuted(process.env, app.isPackaged);

// `SWITCHBOARD_E2E_NO_ACTIVATE=1`: show every window without taking the OS
// foreground (#1332). Non-packaged only; see `window-activation.ts`.
setNoActivate(noActivateRequested(process.env, app.isPackaged));

// Quit protection (P1-E6-02): intercept the WINDOW close — on Windows the X
// destroys the sole window before before-quit, so guarding there strands
// headless PTYs. Prompt here, then destroy + quit only on confirm.
function confirmCloseWithBusySessions(win: BrowserWindow): boolean {
  if (quitConfirmed) return true;
  if (scriptedQuit()) return true; // scripted smoke / e2e: never block
  const busy = busySessions();
  if (busy.length === 0) return true;
  const choice = dialog.showMessageBoxSync(win, {
    type: 'warning',
    buttons: ['Quit anyway', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    title: 'Sessions are mid-task',
    message: `${busy.length} session(s) are mid-task:\n\n${busy.join('\n')}\n\nQuit anyway?`,
  });
  return choice === 0;
}

// Unsaved files (E43 step 5): the window reports them, closing the app asks.
const unsavedFiles = new UnsavedFiles({
  ask: (box) => {
    const win = currentWindow;
    return win && !win.isDestroyed() ? dialog.showMessageBoxSync(win, box) : dialog.showMessageBoxSync(box);
  },
  requestSave: (id) => {
    const win = currentWindow;
    if (!pushToRenderer || !win || win.isDestroyed() || win.webContents.isCrashed()) return false;
    pushToRenderer(win, 'fs:saveAll', { id });
    return true;
  },
  writes: { running: savesRunning, landed: savesLanded },
  log: {
    // `log.app` is set by the bootstrap, after this line runs
    info: (m, f) => log.app.info(m, f),
    warn: (m, f) => log.app.warn(m, f),
  },
});
/** the close now being answered came from a quit, so the quit goes on after it */
let quitAsked = false;
/** who closed a popped-out window: the user, or an exit (issue 2316) */
const popoutCloses = new PopoutCloses(() => quitConfirmed);
app.on('before-quit', () => {
  quitAsked = true;
  popoutCloses.exitAsked();
});

/**
 * How a claimed chord (#90) gets from the browser process to the command
 * registry. It always goes to the MAIN window, popout or not: a popout has no
 * preload and runs no JS of its own — dockview adopts the group's DOM into it
 * while the script keeps running in the opener — so the opener is the only
 * place a command can be run at all. `fromPopout` tells the renderer where the
 * keystroke came from, which is what decides whether running the command should
 * pull the main window forward.
 *
 * `acceleratorReadyFor` is the webContents that has actually subscribed. Until
 * it matches the live window, no chord is claimed at all and the keystroke goes
 * where it always would — including for the whole of startup, and for ever if
 * the preload bridge is missing.
 */
let acceleratorReadyFor: number | null = null;
/** Ctrl+= / Ctrl+- / Ctrl+0 (#1114) — claimed per window, like the chords above. */
const zoomDeps: ZoomDeps = {
  platform: process.platform === 'darwin' ? 'darwin' : 'other',
  onError: (err) => log.ui.warn('zoom chord failed', { error: errorText(err) }),
};
const acceleratorDeps = makeAcceleratorDeps({
  platform: process.platform === 'darwin' ? 'darwin' : 'other',
  renderer: () => {
    const win = currentWindow;
    if (!win || win.isDestroyed()) return { id: null, alive: false };
    return { id: win.webContents.id, alive: !win.webContents.isCrashed() };
  },
  ready: () => acceleratorReadyFor,
  send: (commandId, fromPopout) => {
    if (!pushToRenderer) return false;
    pushToRenderer(currentWindow, 'app:accelerator', { commandId, fromPopout });
    return true;
  },
  onError: (err) => log.app.warn('terminal accelerator failed', { error: errorText(err) }),
});

/**
 * Right-click edit menus (#526).
 *
 * The labels are the renderer's — it owns i18next — and arrive on
 * `app:contextMenuLabels` at boot and on every language change. English until
 * then: a window exists before its renderer has mounted, and a right-click in
 * that gap must still get a working menu.
 */
let contextMenuLabels: ContextMenuLabels = DEFAULT_CONTEXT_MENU_LABELS;
// The menu is anchored to the window that was clicked. The ROLES act on the
// FOCUSED webContents — which is that same window, popout included, because
// clicking it focused it.
const contextMenuDeps: ContextMenuDeps = makeContextMenuDeps({
  labels: () => contextMenuLabels,
  windowFor: (contents) => BrowserWindow.fromWebContents(contents),
  build: (template) => Menu.buildFromTemplate(template),
  onError: (err) => log.ui.warn('context menu failed', { error: errorText(err) }),
});

function trackWindowGeometry(win: BrowserWindow): void {
  let lastNormalBounds = win.getNormalBounds();
  const save = (force = false) => {
    if (win.isDestroyed()) return;
    // #864: while the displays are settling, the window's position is the OS's
    // doing and not the user's. Saving it would bury the remembered rectangle
    // under the shoved one — under the fingerprint of the arrangement we are
    // about to restore INTO, which is what would make the restore a no-op.
    // The close path forces it: a quit mid-settle must still persist something.
    if (displaySettling && !force) return;
    workspace.setWindow({
      bounds: win.isMaximized() ? lastNormalBounds : win.getNormalBounds(),
      isMaximized: win.isMaximized(),
      displayFingerprint: displayFingerprint(workAreas()),
    });
  };
  const onChange = () => {
    // not even lastNormalBounds: a shuffle must leave no trace to save later
    if (displaySettling) return;
    if (!win.isMaximized()) lastNormalBounds = win.getNormalBounds();
    save();
  };
  win.on('resize', onChange);
  win.on('move', onChange);
  // wrapped, not passed directly: these hand the listener an event object,
  // which as a positional argument would read as `force`
  win.on('maximize', () => save());
  win.on('unmaximize', () => save());
  // #864: a window that was minimized or fullscreen when the displays changed
  // could not be placed then. Try again the moment it becomes placeable.
  win.on('restore', () => onWindowBecameVisible?.());
  win.on('leave-full-screen', () => onWindowBecameVisible?.());
  win.on('close', () => {
    save(true);
    workspace.save(); // flush the debounce before the process dies
  });
}

// Popout positions as they were on disk AT BOOT. Snapshotted because the
// renderer rewrites the layout while it restores — and at that moment the
// popout windows don't exist yet, so the stored positions are momentarily gone.
// Reading them later would find nothing to match against (#86).
let bootPopoutBoxes: Box[] = [];
/** dockview staggers popout restores ~100ms apart; allow generous slack */
const RESTORE_SETTLE_MS = 10_000;
/** How long one read of a repo's worktrees serves worker placement (#1776), and how long git gets. */
const WORKER_WORKTREES_FRESH_MS = 3_000;
const WORKER_WORKTREES_BUDGET_MS = 5_000;

function snapshotPopoutBoxes(): void {
  try {
    const layout = workspace.getLayout() as { popoutGroups?: Array<{ position?: Box | null }> } | null;
    bootPopoutBoxes = (layout?.popoutGroups ?? []).map((g) => g.position).filter(isUsableBox);
  } catch {
    bootPopoutBoxes = []; // geometry is a nicety — never block startup
  }
  // The snapshot only exists to recognise the restore burst. Keeping it around
  // would let a pop-out torn off an hour later collide with a dead popout's old
  // rect and teleport onto it, so it expires with the restore.
  restoringLayout = bootPopoutBoxes.length > 0;
  if (restoringLayout) {
    const done = setTimeout(() => {
      bootPopoutBoxes = [];
      restoringLayout = false;
    }, RESTORE_SETTLE_MS);
    done.unref?.();
  }
}

/** would this rect land on a display the user actually has? */
function boundsOnAnyDisplay(b: Partial<{ x: number; y: number; width: number; height: number }>): boolean {
  if (typeof b.x !== 'number' || typeof b.y !== 'number') return true; // nothing to judge
  const w = typeof b.width === 'number' ? b.width : 0;
  const h = typeof b.height === 'number' ? b.height : 0;
  return workAreas().some(
    (a) => b.x! < a.x + a.width - 80 && b.x! + w > a.x + 80 && b.y! < a.y + a.height - 40 && b.y! + h > a.y + 20
  );
}

/** popout positions as last persisted, in the order dockview restores them */
function storedPopoutBoxes(): Box[] {
  return bootPopoutBoxes;
}

/**
 * Tell the renderer a popout moved or resized, so it re-serializes the layout
 * with fresh geometry (#86). Debounced: a drag emits a burst of events, and
 * each notification costs a full layout serialize + store write.
 *
 * We deliberately send a bare nudge rather than the bounds themselves — the
 * renderer owns the mapping from OS window to dockview popout group, and
 * asking it to re-read its own truth keeps one source of that truth.
 */
function watchPopoutGeometry(child: BrowserWindow): void {
  let timer: NodeJS.Timeout | undefined;
  const nudge = (): void => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      // during a restore the renderer would serialize a layout missing the
      // popouts still to come — the flush at close covers that window instead
      if (restoringLayout) return;
      const win = currentWindow;
      pushToRenderer?.(win, 'app:popoutGeometryChanged');
    }, 250);
    timer.unref?.();
  };
  // moved/resized are the settled events but are darwin+win32 only; move/resize
  // fire everywhere (and continuously), which the debounce above absorbs
  child.on('moved', nudge);
  child.on('resized', nudge);
  child.on('move', nudge);
  child.on('resize', nudge);
  child.on('closed', () => clearTimeout(timer));
}

/**
 * Hard-exit backstop (#85). Twice now the main process has survived its own
 * `quit`: no windows, no sockets, teardown done, `app quit` logged — and still
 * breathing, leaving the launcher console open. Unreproducible on demand (a
 * native-handle race: ConPTY threads or a Chromium handle), and invisible to
 * the e2e suite, whose harness force-kills the process tree anyway.
 *
 * Everything durable is already flushed by the time `quit` fires — window
 * geometry saves on close, and workspace.save() flushes its debounce there —
 * so lingering buys nothing. Wait a beat for a graceful exit; if we're still
 * here, say so in the log (recurrence stays visible) and exit hard.
 */
function scheduleForcedExit(): void {
  const timer = setTimeout(() => {
    log.app.warn('still alive after quit — forcing exit', { pid: process.pid });
    app.exit(0);
  }, 1500);
  // never let the backstop itself be the reason the process stays up
  timer.unref?.();
}

/**
 * The e2e suite's test screen (#1353): the first window is CREATED there, so it
 * never appears on the developer's working screen first. The fixture hands the
 * setting over as `SWITCHBOARD_E2E_MONITOR` (the app cannot read the per-machine
 * file; its HOME is the isolated profile). NON-PACKAGED ONLY, the rule every
 * e2e switch follows: a stray variable must never move the shipped app's window.
 * Fail-open: any trouble leaves the options as they were.
 */
function bornOnTestDisplay<O extends { width: number; height: number; x?: number; y?: number }>(opts: O): O {
  const monitor = process.env[E2E_MONITOR_ENV];
  if (app.isPackaged || !monitor?.trim()) return opts;
  try {
    const box = placeOnTestDisplay(
      opts,
      screen.getAllDisplays().map((d) => ({ id: d.id, workArea: d.workArea })),
      screen.getPrimaryDisplay().id,
      monitor,
      (b) => screen.getDisplayMatching(b).id
    );
    return box ? { ...opts, ...box } : opts;
  } catch (err) {
    log.app.warn('could not place the window on the test screen', { error: errorText(err) });
    return opts;
  }
}

/** Set by the start, when it has made the app's first window. */
let firstWindowMade = false;

/**
 * A window for whoever asks for one from outside the start: a second launch, the
 * dock. NEVER BEFORE THE START HAS MADE ITS OWN (issue 2260). Until then nothing
 * answers a page: a window that early is an app with no sessions in it, and the
 * first setting changed there is saved over every view setting there is. The start
 * can take a while, because the upgrade waits for a file that somebody has open.
 *
 * `createWindow()` is called here and by the start, and nowhere else
 * (`single-instance.test.ts`). A start that fails before its window ends the
 * process, so nobody is left waiting for a window that never comes.
 */
function reopenWindow(): void {
  if (firstWindowMade && BrowserWindow.getAllWindows().length === 0) createWindow();
}

function createWindow(): BrowserWindow {
  // A window can close WITHOUT the app quitting (macOS keeps running; the dock
  // icon reopens one). Reset the close-time state or the second window would
  // inherit "we're quitting": layout writes silently dropped for the rest of
  // the session, the busy-sessions prompt skipped, and a boot snapshot that no
  // longer describes what's on disk.
  quitConfirmed = false;
  popoutCloses.started();
  mainWindowShown = false;
  snapshotPopoutBoxes();
  const state: WindowState = workspace.restoreWindow(workAreas());
  const win = new BrowserWindow({
    ...bornOnTestDisplay(windowOptionsFrom(state)),
    minWidth: 800,
    minHeight: 600,
    show: false,
    // pre-paint only: --bg (nordic) from tokens.css. A daylight or
    // high-contrast user still gets one dark frame here before the renderer
    // paints. Main can now READ the choice — P2-E15-06 moved it into this
    // store — but not its color: `--bg` lives in the renderer's tokens.css and
    // theme JSON, so closing this needs the token maps somewhere both
    // processes can see. Not worth that today; recorded so the next person
    // knows the blocker moved.
    backgroundColor: '#242933',
    // "Which build is this?" answerable from the TASKBAR, without focusing the
    // window (P2-E15-15). A clean `main` build gets the bare app name; anything
    // else — feature branch, dirty tree, detached, unknown provenance — says so.
    title: windowTitle(APP_NAME, BUILD_IDENTITY),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      additionalArguments: [
        `--switchboard-version=${app.getVersion()}`,
        `--switchboard-seed-panels=${process.env.SWITCHBOARD_SEED_PANELS ?? 0}`,
        `--switchboard-seed-session=${process.env.SWITCHBOARD_SEED_SESSION ?? ''}`,
        `--switchboard-seed-document=${process.env.SWITCHBOARD_SEED_DOCUMENT ?? ''}`,
        // issue 2040: how long a restored card's start slot stays taken after
        // main answers. A test seam (the e2e stretches it so the waiting state
        // holds still long enough to click); never read in a packaged build.
        `--switchboard-restore-start-gap-ms=${app.isPackaged ? '' : (process.env.SWITCHBOARD_RESTORE_START_GAP_MS ?? '')}`,
        // The renderer plays two cues main never sends it — the card menu's
        // preview and the "hear what you just turned on" sample — so the mute
        // has to reach this side too, or a muted e2e run still makes a noise.
        `--switchboard-mute-audio=${audioMuted() ? 1 : 0}`,
        // E43 step 5: whether files can be edited here (`shared/edit-files.ts`)
        `--switchboard-edit-files=${editingAllowed() ? 1 : 0}`,
      ],
    },
  });

  // The document's <title> would otherwise land on top of the identity above
  // the moment index.html parses — Electron mirrors the page title onto the
  // window by default. Vetoing that is what makes the build suffix survive a
  // load, and it costs nothing: our renderer never sets a title of its own.
  // Scoped to THIS window; popouts keep dockview's page-driven titles.
  win.on('page-title-updated', (e) => {
    e.preventDefault();
  });
  // before the first show, so its first activation is seen (#1379)
  foreground.track(win);

  if (state.isMaximized) win.maximize();
  currentWindow = win;
  // First-party holds EVERYTHING. Narrowing our own renderer is a different
  // argument with real behaviour changes; this item's contract is that nothing
  // changes at runtime. Phase 4 grants a plugin host its manifest's set here
  // instead (P2-E15-04).
  grantFirstParty?.(win);
  // The two chords that must survive terminal focus (#90). Installed on the
  // window's contents, so the claim ends at our own windows.
  installTerminalAccelerators(win.webContents, acceleratorDeps(false));
  // Ctrl+= zooms (#1114): the menu's stock role only ever answered Ctrl+Plus.
  installWindowZoom(win.webContents, zoomDeps);
  // Cut/Copy/Paste/Select All on right-click (#526). Electron provides no
  // default menu, so without this every right-click in the app does nothing.
  installContextMenu(win.webContents, contextMenuDeps);
  // A navigating renderer has torn its listener down; nothing may be claimed
  // again until the new one says it is listening.
  win.webContents.on('did-start-loading', () => {
    acceleratorReadyFor = null;
  });
  trackWindowGeometry(win);
  // Every minimize / restore / hide / show / move of this window, with its
  // bounds and display, in `ui` (#1277). Before this, a window that wandered off
  // left no trace at all, and every report of one was a guess.
  const placement = watchMainWindowPlacement(win, {
    log: log.ui,
    workAreas,
    displayIdOf: (b) => {
      try {
        return screen.getDisplayMatching(b).id;
      } catch {
        return null;
      }
    },
  });
  recheckMainPlacement = () => {
    if (win === currentWindow) placement.recheck();
  };
  win.on('close', (e) => {
    const quitting = quitAsked;
    quitAsked = false;
    if (!confirmCloseWithBusySessions(win)) {
      e.preventDefault();
      popoutCloses.exitRefused();
      return;
    }
    // Unsaved files are asked about second, and saving takes a moment: this
    // close is refused and a new one made once nothing is left to lose.
    const closeAgain = (agreed: boolean): void => {
      if (win.isDestroyed()) return;
      quitConfirmed = agreed;
      if (quitting) app.quit();
      else win.close();
    };
    if (!quitConfirmed && !scriptedQuit() && holdClose(unsavedFiles, closeAgain)) {
      e.preventDefault();
      popoutCloses.exitRefused();
      return;
    }
    quitConfirmed = true;
    // Every card's bound conversation, saved and said in the log (#1664) — so
    // a restart that reopens a card on an older conversation can be told
    // apart: was the newer binding on disk at quit, or was it not resumed?
    flushAtQuit(workspace, log.app, 'window-close');
    // Last word on popout geometry (#86). The renderer's own save races the
    // teardown — and dockview's position poll may not have caught the last
    // drag at all — so stamp the live rects over the stored layout here, where
    // we own both the windows and the store. Content rects, because the popout
    // is reopened with useContentSize.
    try {
      const live: LivePopout[] = popoutWindows
        .filter((p) => !p.win.isDestroyed())
        .map((p) => {
          // Mixed on purpose, matching what dockview stores and what Electron
          // consumes on restore: OUTER origin (window.screenX) with the CONTENT
          // size (innerWidth/innerHeight), reopened with useContentSize.
          const outer = p.win.getBounds();
          const content = p.win.getContentBounds();
          return {
            groupId: p.groupId,
            box: { left: outer.x, top: outer.y, width: content.width, height: content.height },
          };
        });
      if (live.length > 0) {
        const stored = popoutGroupCount(workspace.getLayout());
        workspace.setLayout(patchPopoutPositions(workspace.getLayout(), live));
        workspace.save(); // the store debounces; nothing else will flush this
        // The flush can only PATCH popout entries the renderer already sent us;
        // it cannot invent one. dockview registers a popout when the child
        // window finishes LOADING, so a quit that beats that registration
        // persists a layout with no popout at all and the window does not come
        // back. Silent before — and indistinguishable from "restore failed" in
        // a log — so say which of the two happened (#165).
        log.ui.info('popout geometry flushed', { live: live.length, stored });
        if (stored < live.length) {
          log.ui.warn('quit beat popout registration — popouts will not be restored', {
            live: live.length,
            stored,
          });
        }
      }
    } catch (err) {
      // geometry is a nicety; never let it block a close
      log.app.warn('popout geometry flush failed', { error: errorText(err) });
    }
  });
  // Windows shutting down, restarting or signing out (#1664): Electron ends
  // the process after this with no `close` and no `quit`, so this is the only
  // chance to put a pending (debounced) save on disk.
  win.on('query-session-end', (e) => {
    // Windows asks first, and shows the user which app is holding it up. Their
    // unsaved text would otherwise go with no question at all (E43 step 5).
    if (!scriptedQuit() && unsavedFiles.any()) e.preventDefault();
    else systemEnding?.maybe();
  });
  win.on('session-end', () => {
    // no `will-quit` comes after this, and the sessions' processes are ending
    systemEnding?.now();
    reportsRef?.quitting();
    flushAtQuit(workspace, log.app, 'session-end');
  });
  // A window that can no longer answer a permission hold has to say so.
  // Sessions keep running (the PTYs live in main), so anything already parked
  // must fail open right here — otherwise it sits out the full 300s with
  // nothing able to decide it (P2-E15-09).
  //
  // TWO ways to lose the renderer, and only one of them closes the window:
  win.on('closed', () => {
    // guard on identity: a stray second window must not release the live
    // window's holds, and the app shouldn't keep a destroyed BrowserWindow
    if (win !== currentWindow) return;
    currentWindow = null;
    unsavedFiles.windowLost();
    onRendererLost?.('main window closed');
  });
  // a CRASHED renderer leaves the window open with dead contents — hasLiveWindow
  // catches later calls, but this is what frees the ones already parked
  win.webContents.on('render-process-gone', (_e, details) => {
    if (win !== currentWindow) return;
    unsavedFiles.windowLost();
    onRendererLost?.(`renderer gone: ${details.reason}`);
  });
  win.once('ready-to-show', () => {
    revealWindow(win);
    if (win === currentWindow) mainWindowShown = true;
    log.ui.info('window shown', { restored: !!state.bounds, maximized: state.isMaximized });
    const afterPaint = onFirstWindowShown;
    onFirstWindowShown = null;
    // A turn later, so nothing it does is on the show() path.
    if (afterPaint) setImmediate(afterPaint);
  });

  // external links open in the OS browser (http/https only), never in-app.
  // The ONE in-app window we allow is dockview's same-origin popout window
  // (tearing a session card into its own OS window, E8) — scoped narrowly to
  // our own popout.html so this stays a controlled allowance, not an open door.
  win.webContents.setWindowOpenHandler(({ url, features }) => {
    const popout = isPopoutUrl(url);
    // Electron ignores the position/size in window.open's `features` string
    // unless we copy them onto the created window. dockview passes screen-
    // absolute left/top/width/height there, so without this a popout cascades
    // to a default spot and ignores its saved position (E8-04 multi-monitor).
    const asked = popout ? parsePopoutFeatures(features) : {};
    // dockview adds the opener's origin to the SAVED (already absolute)
    // position when restoring — see resolvePopoutBounds (#86)
    // getBounds(), not getContentBounds(): dockview reads the opener's
    // `window.screenX`, which Electron reports as the OUTER frame origin
    const opener = win.isDestroyed() ? { x: 0, y: 0 } : win.getBounds();
    const resolved = popout
      ? resolvePopoutBounds(asked, opener, storedPopoutBoxes())
      : { bounds: asked, matchedIndex: -1 };
    const { matchedIndex } = resolved;
    // Sanity net, independent of the matching above: if the rect we're about to
    // use sits on no display at all, drop the position and let the OS place the
    // window. Better a window in the wrong place than one you can't reach.
    const bounds =
      popout && !boundsOnAnyDisplay(resolved.bounds)
        ? { width: resolved.bounds.width, height: resolved.bounds.height }
        : resolved.bounds;
    log.ui.info('window-open requested', { url, popout, asked, bounds, restored: matchedIndex >= 0 });
    if (popout) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          backgroundColor: '#242933',
          ...bounds,
          // `{}` unless the e2e quiet mode is on (#1332), which creates the
          // popout hidden and unfocusable so nothing — `did-create-window`'s
          // show, or dockview's own `window.focus()` — can activate it
          ...childWindowOptions(),
          // dockview persists the popout's INNER size (innerWidth/innerHeight);
          // without this Electron would read those as the OUTER frame size and
          // the window would lose the frame's worth of pixels on every
          // save/restore cycle — a popout that shrinks a little each launch (#86)
          useContentSize: true,
          // NO preload here, deliberately. dockview adopts the group's DOM
          // into this window while the JS keeps running in the OPENER, so a
          // popout never makes an IPC call of its own — which is why it is
          // never granted capabilities (P2-E15-04). Adding a preload would make
          // it an ungranted caller, and since #346 that fails QUIETLY: every
          // `invoke` RESOLVES an `IpcRefusal` (`shared/ipc/refusal.ts`) that the
          // renderer's code is not checking for, so a card list arrives as a
          // refusal object rather than as a rejection, and `on`-channels are
          // dropped with only a log line. Grant it here if you ever add one.
          webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
        },
      };
    }
    // http(s) ONLY, on purpose, also since #1658: a link to another app must be
    // asked about first, and only the feed's own click handler can ask
    if (isSafeExternalUrl(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  // Popout geometry is only durable if something notices the window moved.
  // dockview notices via a debounced requestAnimationFrame poll of screenX —
  // which throttles in a backgrounded window, i.e. exactly while you drag a
  // popout on another monitor. Quit before it fires and the STALE (usually
  // open-time) position is what gets restored: #86, a popout coming back
  // straddling two monitors. Electron's own move/resize events are
  // authoritative and fire regardless of focus, so drive the save from those.
  win.webContents.on('did-create-window', (child, details) => {
    if (!isPopoutUrl(details.url)) return;
    // #1658: the main window's two doors, on the popout too. A click no
    // handler caught must not navigate the popout off our own page (an app
    // link's href survives the sanitizer now), and a window it asks to open
    // follows the main window's rule: http(s) to the browser, nothing else.
    child.webContents.on('will-navigate', (event, url) => {
      const origin = rendererOrigin();
      if (!isSameOrigin(url, origin)) event.preventDefault();
    });
    child.webContents.setWindowOpenHandler(({ url }) => {
      if (isSafeExternalUrl(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });
    const entry = { win: child, groupId: groupIdFromFrameName(details.frameName) };
    popoutWindows.push(entry);
    popoutCloses.watch(child);
    foreground.track(child); // #1379: seeded, it was activated before we got it
    revealChildWindow(child); // no-op unless `childWindowOptions` hid it (#1332)
    // A popped-out session is still a session: the palette and the attention
    // jump have to work from its terminal too (#90, §5.8 — tearing a card off
    // must not remove capability). The claim is per-window, so this window
    // needs its own.
    installTerminalAccelerators(child.webContents, acceleratorDeps(true));
    // …and the zoom chords (#1114). The LEVEL is shared with the main window
    // either way — Chromium keeps it per host — so an unwired popout would
    // change size when the main window zooms and ignore the chord itself.
    installWindowZoom(child.webContents, zoomDeps);
    // ...and its right-click menus (#526). `context-menu` is per-webContents
    // too, so a popped-out composer would otherwise be the one text box in the
    // app you cannot paste into with the mouse.
    installContextMenu(child.webContents, contextMenuDeps);
    child.on('closed', () => {
      const i = popoutWindows.indexOf(entry);
      if (i >= 0) popoutWindows.splice(i, 1);
    });
    watchPopoutGeometry(child);
  });
  // surface renderer console into the main log (E8 diagnostic + general debug)
  win.webContents.on('console-message', (...args: unknown[]) => {
    const d = args[0] as { message?: string; level?: unknown } | undefined;
    const message = typeof d === 'object' && d?.message !== undefined ? d.message : args[1];
    log.ui.info('renderer console', { message: String(message).slice(0, 500) });
  });
  // no top-frame navigation away from our own content
  win.webContents.on('will-navigate', (event, url) => {
    const origin = rendererOrigin();
    if (!isSameOrigin(url, origin)) event.preventDefault();
  });

  // A load that fails leaves Chromium's error page in the window, and with it
  // a blank app (#1592): log why, and load the page again. The rejection is
  // swallowed here because `did-fail-load` is where it is reported.
  const loadPage = (): Promise<void> => {
    if (DEV_URL) return win.loadURL(DEV_URL);
    if (RENDERER_ORIGIN) return win.loadURL(`${RENDERER_ORIGIN}/index.html`);
    return win.loadFile(path.join(__dirname, '../renderer/index.html')); // fallback
  };
  retryFailedRendererLoad(win.webContents, { load: loadPage, log: log.ui });
  loadPage().catch(() => undefined);
  return win;
}

// The HTML preview's scheme (issue 2090). `standard`, so a page's relative
// addresses work; `corsEnabled`, or its modules and fonts do not load. Not
// `secure`: a previewed page gets none of the powers browsers keep for those.
// ELECTRON TAKES THIS CALL ONCE, before it is ready, and a second one replaces the
// first: another scheme goes in this list.
protocol.registerSchemesAsPrivileged([
  { scheme: HTML_PREVIEW_SCHEME, privileges: { standard: true, corsEnabled: true } },
]);

app
  .whenReady()
  .then(async () => {
    // A losing instance must not reach ONE line of this: the very next
    // statement creates a log file under `userData`, and everything after it
    // reads or writes state the running instance owns (#289). Belt to the
    // `app.quit()` above — which, called before the message loop starts, exits
    // the process outright, so in practice this is never reached. It is here
    // because "in practice" is doing a lot of work in that sentence, and the
    // cost of being wrong is the silent hook-blinding this item exists to fix.
    if (!isPrimaryInstance) return;
    sink = new LogSink({ dir: logsDir() });
    // The build stamp goes in the FIRST log line (P2-E15-15): when a bug report
    // arrives as a log file, "which build produced this?" must be answerable
    // from the top of it rather than inferred from what the code did.
    log.app.info('app ready', {
      version: app.getVersion(),
      platform: process.platform,
      commit: BUILD_IDENTITY.commit ?? 'unknown',
      branch: BUILD_IDENTITY.branch ?? 'detached',
      dirty: BUILD_IDENTITY.dirty,
      builtAt: BUILD_IDENTITY.builtAt ?? 'unknown',
      release: isReleaseBuild(BUILD_IDENTITY),
    });
    // The browser cache holds nothing this app can reuse (#744, `http-cache.ts`):
    // empty it. NOT awaited: it must never stand between the user and the
    // window, and nothing the window loads is cacheable any more.
    void clearDeadHttpCache(session.defaultSession, log.app);
    // serve the packaged renderer over loopback http so dockview pop-out works
    if (!DEV_URL) {
      try {
        staticServer = await startStaticServer(path.join(__dirname, '../renderer'));
        RENDERER_ORIGIN = staticServer.origin;
        log.app.info('renderer served over loopback', { origin: RENDERER_ORIGIN });
      } catch (err) {
        log.app.error('static server failed; falling back to file://', { error: errorText(err) });
      }
    }
    // Header-based CSP for every window in the default session — main and
    // dockview's popout, dev server and loopback server alike (P2-E15-12,
    // §5.29). Installed before the first window loads: a policy that arrives
    // after the document has parsed is not a policy. The <meta> tag it replaces
    // only ever worked in dev by accident of Vite's injection order.
    installCspHeaders(
      session.defaultSession,
      rendererOrigin,
      !!DEV_URL,
      (err) => log.app.error('csp header listener failed', { error: errorText(err) })
    );
    // The IPC choke point (P2-E15-04). Every channel registers through it, in
    // both directions; it refuses a call whose caller does not hold the
    // channel's capability. Created BEFORE any registration, and before the
    // first window, so no channel can exist outside it.
    const broker = new IpcBroker(createLogger(sink, 'ipc'));
    grantFirstParty = (win) =>
      broker.grant(win.webContents, { id: 'renderer', capabilities: allCapabilities() });
    pushToRenderer = (win, channel, payload) => broker.send(win, channel, payload);
    workspace = new WorkspaceStore(
      path.join(app.getPath('userData'), 'workspace.json'),
      createLogger(sink, 'workspace'),
      // Saving started failing, or started working again (#207). Pushed rather
      // than polled because — unlike read-only, which latches at load — this
      // changes while the user is looking at the window, and the notice has to
      // come DOWN as well as up. `currentWindow` is read at call time, so a
      // change before the window exists simply has nowhere to go; the window
      // reads `workspace:saveState` when it mounts and catches up.
      (state) => pushToRenderer?.(currentWindow, 'workspace:saveStateChanged', state)
    );
    // THE ONE UPGRADE, from 0.8.167 (issue 2260) and from 0.9.0 (issue 2356): before anything below reads the
    // store, and before there is a window. Nothing is saved until it is over.
    workspace.load({ hold: true });
    await runUpgrade({
      store: workspace,
      dataDir: app.getPath('userData'),
      log: createLogger(sink, 'workspace'),
    });
    // Main's own translator (#471, §5.21). AFTER `workspace.load()`, because
    // the language preference lives in the workspace `ui` blob — the same
    // value the renderer's language switcher writes — and BEFORE anything that
    // can raise a notification, which is everything below.
    //
    // NO IPC CHANNEL AND NO SUBSCRIPTION: the thunk is called afresh on every
    // string, so a language changed at 10:31 is spoken by the toast that fires
    // at 10:31.0001. `main/i18n.ts` explains why that beats `changeLanguage`.
    const i18nLog = createLogger(sink, 'i18n');
    const i18n = await createMainI18n({
      language: () => languageFromUi(workspace.getUi()),
      log: i18nLog,
    });
    // Said out loud for the same reason the context-menu labels are (#526): if
    // this quietly failed, the symptom is "the notifications are in English",
    // which is indistinguishable from a missing translation. It is also the
    // only assertion an e2e can make that the REAL, bundled main process — CJS,
    // `require('i18next-icu')`, no Vite — got its interpolator (`e2e/boot.spec.ts`).
    i18nLog.info('main i18n ready', {
      ready: i18n.ready,
      language: languageFromUi(workspace.getUi()),
    });
    // WHAT WE REPAIRED ABOUT A CARD'S HISTORY, ON SCREEN (#539). Created after
    // the load so the untangle's verdicts can be poured straight in, and given
    // the push so an adoption that happens minutes later reaches the same slot.
    // `currentWindow` is read at call time, so a repair with no window yet
    // simply waits in the list for `sessions:historyRepairs`.
    const historyRepairs = new HistoryRepairLog(workspace, (notice) =>
      pushToRenderer?.(currentWindow, 'sessions:historyRepair', notice)
    );
    for (const c of workspace.listUntangled()) {
      historyRepairs.add({
        kind: 'ceded',
        cardId: c.cardId,
        cardTitle: c.cardTitle,
        nativeSessionId: c.nativeSessionId,
        keptByTitle: c.keptByTitle,
      });
    }
    broker.handle('sessions:historyRepairs', () => historyRepairs.list());
    broker.on('sessions:dismissHistoryRepair', (_e, id: unknown) => {
      if (typeof id === 'string' && id) historyRepairs.dismiss(id);
    });
    // A folder's own Codex or Claude settings: used after the user said so, asked about on the
    // card until then. Read before any session can start; the answers come from the
    // window and from nowhere else.
    folderDecisions.open(app.getPath('userData'), log.app);
    claudeFolders.open(app.getPath('userData'), log.app);
    const folderSettings = new FolderSettingsNotices(
      { decide: (ask, use) => (ask.claude ? claudeFolders : folderDecisions).decide(ask, use) },
      (list) => pushToRenderer?.(currentWindow, 'sessions:folderSettingsChanged', list)
    );
    const allFolderDecisions = () => [...claudeFolders.list(), ...folderDecisions.list()];
    broker.handle('sessions:folderSettings', () => folderSettings.list());
    broker.handle('sessions:decideFolderSettings', (_e, id: unknown, use: unknown) =>
      typeof id === 'string' && typeof use === 'boolean' ? folderSettings.decide(id, use) : false
    );
    broker.handle('sessions:folderDecisions', allFolderDecisions);
    broker.handle('sessions:forgetFolderDecision', (_e, key: unknown) => {
      const its = [claudeFolders, folderDecisions].find((a) => a.list().some((d) => d.key === key));
      if (typeof key === 'string') its?.forget(key);
      return allFolderDecisions();
    });
    // renderer <-> workspace layout persistence (E3-01)
    broker.handle('workspace:getLayout', () => workspace.getLayout());
    broker.on('workspace:setLayout', (_e, layout: unknown) => {
      // Once the close is confirmed, the main process has already stamped the
      // authoritative popout geometry (#86). A renderer tearing down still
      // emits layout changes as dockview disposes, and those carry the stale
      // positions we just corrected — ignore them.
      // A layout the renderer sent just BEFORE the close can still be in flight
      // and get dropped here — considered, and deliberately still dropped
      // (#165). Taking it back would mean guessing "fresh" from "teardown
      // remnant" by shape, and a remnant arrives mid-disposal: popouts still
      // listed while grid panels have already gone. Persisting one of those
      // would lose real cards on EVERY quit to save a popout only in the rare
      // case of quitting in the same breath as tearing one off. Say when it
      // happens instead — it was silent, and a dropped layout is one of the few
      // ways a popout can fail to come back.
      if (quitConfirmed) {
        const dropped = popoutGroupCount(layout);
        if (dropped > 0) log.ui.info('layout dropped after quit', { popouts: dropped });
        return;
      }
      workspace.setLayout(layout);
    });
    // a workspace for each project (issue 2252): what the ones not on screen hold
    broker.handle('workspace:getWorkspaces', () => workspace.getWorkspaces());
    broker.on('workspace:setWorkspaces', (_e, workspaces: unknown) => {
      // it says which workspace the layout is of, so the two are dropped together
      if (!quitConfirmed) workspace.setWorkspaces(workspaces);
    });
    // The file on disk came from a NEWER switchboard.ai, so the store loaded it
    // read-only and will refuse every write this run (#110). That refusal was
    // log-only, which is the silent half of a data-loss story — the renderer
    // reads this to say so on screen instead (#168). Latched at load, so one
    // read at boot is the whole answer; nothing pushes a change.
    broker.handle('workspace:isReadOnly', () => workspace.isReadOnly());
    // ...and why (issue 2260): the file is from a newer version, or the upgrade was not done
    broker.handle('workspace:whyReadOnly', () => workspace.whyReadOnly() ?? null);
    broker.handle('workspace:upgradeSummary', () => workspace.upgradeSummary() ?? null);
    broker.on('workspace:upgradeRead', () => workspace.upgradeRead());
    // The other half of the same story (#207): the file is writable in
    // principle, but the writes are failing — a full disk, a permission, an
    // anti-virus sitting on the folder. Unlike read-only this comes and goes,
    // so it is pushed on `workspace:saveStateChanged` too; this read is what a
    // window that opened mid-failure uses to catch up.
    broker.handle('workspace:saveState', () => workspace.saveState());
    // renderer-owned UI state (E12-08): focus, view tabs, prefs
    broker.handle('workspace:getUi', () => workspace.getUi());
    broker.on('workspace:setUi', (_e, ui: unknown) => workspace.setUi(ui));
    // the renderer is listening for claimed chords (#90) — until this arrives,
    // nothing is taken from the page
    broker.on('app:acceleratorReady', (e) => {
      acceleratorReadyFor = e.sender.id;
    });
    // A renderer confirm/alert closed (#909): without this, Windows leaves the
    // page taking clicks but no keys. Ours = the main window and every popout,
    // and only the one that already has focus is touched.
    broker.on('app:refocusAfterDialog', () => {
      const ours = [currentWindow, ...popoutWindows.map((p) => p.win)].filter(
        (w): w is BrowserWindow => !!w
      );
      const outcome = refocusAfterDialog(process.platform, BrowserWindow.getFocusedWindow(), ours);
      // `lost` means blur() handed the foreground away and Windows refused to
      // give it back: exactly the case someone will grep for
      if (outcome === 'lost') log.ui.warn('refocus after dialog: focus did not come back');
      else log.ui.debug('refocus after dialog', { outcome });
    });
    // The four right-click labels, already translated (#526). Main has no
    // i18n; the renderer publishes them at boot and on every language change.
    // Sanitized rather than trusted — they become items in a NATIVE menu.
    broker.on('app:contextMenuLabels', (_e, raw: unknown) => {
      contextMenuLabels = sanitizeContextMenuLabels(raw);
      // Said out loud because the failure is otherwise SILENT: a renamed
      // channel, a caller without `app.window`, a preload that did not load —
      // every one of them leaves the menus in English for ever with nothing
      // anywhere to read. One line at boot answers "did the labels arrive?".
      log.ui.info('context menu labels received', { paste: contextMenuLabels.paste });
    });
    // display work areas — for popout-position rescue on restore (E8-02)
    broker.handle('app:workAreas', () => screen.getAllDisplays().map((d) => d.workArea));
    const tellRendererDisplaysChanged = (): void => {
      const win = currentWindow;
      if (win && !win.isDestroyed()) {
        pushToRenderer?.(
          win,
          'app:displaysChanged',
          screen.getAllDisplays().map((d) => d.workArea)
        );
      }
    };
    /**
     * Put the MAIN window back on the monitor it was on (#864).
     *
     * Popouts have had display-departure rescue and a display-return offer
     * since E8-02/E8-06; the main window had a boot-time restore and nothing in
     * between. A monitor going to sleep is usually a real detach (DisplayPort
     * drops off the bus), Windows shoves our window onto the primary, and
     * because geometry saves on every move that shoved position quietly became
     * the window's new truth — permanently, if the app closed before the
     * monitor came back.
     *
     * AUTOMATIC, deliberately unlike the popout offer's consent gate (E8-06
     * §7). Returning the main window to the monitor it was already on is what
     * every other window on the machine does; an offer after every monitor wake
     * would be more intrusive than the defect. `planDisplayRestore` is what
     * keeps that safe — it only ever returns the window to an arrangement it
     * has already lived on, so a genuinely new display (the projector §7 worries
     * about) still never attracts it.
     *
     * THE ORDER IS THE WHOLE FIX, and getting it wrong makes this a silent
     * no-op on exactly the hardware it exists for. The memory is snapshotted
     * when the display event ARRIVES, and geometry saving is suspended until
     * the restore has run, because `trackWindowGeometry` recomputes the
     * fingerprint on every move: without that, the OS's post-hotplug shuffle
     * writes the shoved rectangle under the arrangement we are about to restore
     * INTO, the restore then reads its own overwritten note, concludes the
     * window is already where it belongs, and does nothing — having destroyed
     * the evidence on the way past.
     */
    const restoreMainWindowPosition = (memories: ArrangementMemories): void => {
      const win = currentWindow;
      if (!win || win.isDestroyed()) return;
      // Minimized or fullscreen: nothing meaningful to place, and moving a
      // window the user cannot see is a surprise saved up for later. Deferred
      // rather than dropped — `onWindowBecameVisible` picks it back up.
      if (win.isMinimized() || win.isFullScreen()) {
        retryWhenVisible = true;
        return;
      }
      const areas = workAreas();
      const fingerprint = displayFingerprint(areas);
      const plan = planDisplayRestore({
        memories,
        fingerprint,
        currentBounds: win.getNormalBounds(),
        workAreas: areas,
        isMaximized: win.isMaximized(),
        // THE CLAMP SAYS SO (#1277): a note nobody could reach is refused, and
        // the refusal is the line a future report needs to find.
        onRefused: (why, bounds) =>
          log.ui.warn('main window NOT returned to the remembered position', {
            why,
            remembered: rectText(bounds),
            arrangement: fingerprint,
          }),
        onClamped: (from, to) =>
          log.ui.info('remembered position slid back within reach', {
            remembered: rectText(from),
            placed: rectText(to),
            arrangement: fingerprint,
          }),
      });
      // Saving reopens BEFORE the verbs below, deliberately: the move and
      // resize they raise are the ordinary path recording where the window
      // ended up, which is exactly what we want written.
      displaySettling = false;
      if (!plan) {
        // NO NOTE TO RETURN TO, AND NOWHERE ANYONE CAN SEE (#1277). #864 only
        // ever moved the window to a note, so a window the OS left off every
        // display stayed there for good — and the permission gate then denies
        // everything, because nobody can see it. Bring it back the way the boot
        // rescue does: same size where it fits, centred on the primary.
        let primary: Electron.Rectangle | null = null;
        try {
          primary = screen.getPrimaryDisplay().workArea;
        } catch {
          // diagnostics-grade lookup; without it there is nowhere to rescue to
        }
        // A MAXIMIZED window that fills an attached display is reachable whatever
        // its normal bounds say; unmaximizing it to "rescue" those would be the
        // app moving a window nobody lost.
        if (win.isMaximized() && isOnAnyDisplay(win.getBounds(), areas)) return;
        const rescue = primary ? rescueOffscreen(win.getNormalBounds(), areas, primary) : null;
        if (!rescue) return;
        if (win.isMaximized()) win.unmaximize();
        win.setBounds(rescue.bounds);
        log.ui.warn(
          rescue.how === 'centred'
            ? 'main window was off every attached display — brought back to the primary'
            : 'main window title bar was out of reach — slid back within reach',
          { bounds: rectText(rescue.bounds), arrangement: fingerprint }
        );
        return;
      }
      if (plan.unmaximizeFirst) win.unmaximize();
      win.setBounds(plan.bounds);
      if (plan.maximizeAfter) win.maximize();
      let displayId: number | null = null;
      try {
        displayId = screen.getDisplayMatching(plan.bounds).id;
      } catch {
        // diagnostics only
      }
      log.ui.info('main window returned to its remembered display', {
        bounds: rectText(plan.bounds),
        maximized: plan.maximizeAfter,
        displayId,
        arrangement: fingerprint,
      });
    };
    /**
     * How long to let the OS finish shuffling before we place the window.
     *
     * 2.5 s, up from #864's 600 ms, and the owner's log is why (#1277). A
     * monitor waking is not one burst but two, about a second apart: the
     * display arrives, and THEN its taskbar does, which shrinks the work area
     * and changes the fingerprint (his workspace file holds both, `…2560,1440…`
     * and `…2560,1392…`, for the same monitors). With 600 ms the first restore
     * had already run when the second burst arrived, so every wake placed the
     * window TWICE, from two different notes — `-2296,-21 1996x674`, then
     * `640,296 1280x800` a second later — and for hours the two notes
     * ping-ponged, growing the window one pixel per round. That was the "second
     * writer": the same restore, run again on the second half of one wake. A
     * settle that outlasts the gap makes it one restore, at the arrangement the
     * displays actually settle on. The env var still overrides.
     */
    const displaySettleMs = positiveMs(process.env.SWITCHBOARD_DISPLAY_SETTLE_MS) ?? 2500;
    let displaySettleTimer: NodeJS.Timeout | undefined;
    let pendingMemories: ArrangementMemories | null = null;
    const scheduleMainWindowRestore = (): void => {
      // The FIRST event of a burst wins: the snapshot has to predate the
      // shuffle, and a later event in the same burst has already lost that race.
      if (!pendingMemories) pendingMemories = workspace.rememberedArrangements();
      displaySettling = true;
      clearTimeout(displaySettleTimer);
      // The OS keeps moving windows for a beat AFTER it announces the display,
      // and a hotplug emits a burst of events — placing into that settles
      // nothing. One restore per burst, once the dust is down.
      displaySettleTimer = setTimeout(() => {
        const memories = pendingMemories ?? {};
        pendingMemories = null;
        try {
          restoreMainWindowPosition(memories);
        } finally {
          displaySettling = false; // never leave saving suspended
        }
      }, displaySettleMs);
      displaySettleTimer.unref?.();
    };
    onWindowBecameVisible = () => {
      if (!retryWhenVisible) return;
      retryWhenVisible = false;
      scheduleMainWindowRestore();
    };
    // Display reconnected (docking back at the desk, or a monitor waking). The
    // renderer may offer to restore rescued popouts; that offer NEVER restores
    // automatically (E8-06, §7). The main window is the exception, above.
    //
    // ONLY THIS EVENT TELLS THE RENDERER, and the other two deliberately do
    // not. The reconnect offer is raised whenever a stashed popout box overlaps
    // a current work area, so pushing on a taskbar resize or a DPI change would
    // raise "restore your popouts?" with nothing having reconnected — and would
    // re-raise it after the user dismissed it, because the stash is only
    // cleared when the offer is accepted. The popout flow stays as it was.
    // Every display event is logged, with the arrangement it leaves behind
    // (#1277): a window that moved with no display event beside it is a
    // different bug from one the OS shuffled, and the log has to be able to
    // tell them apart.
    const logDisplayEvent = (what: string, d: Electron.Display, extra: Record<string, unknown> = {}): void => {
      try {
        log.ui.info(`display ${what}`, {
          displayId: d.id,
          bounds: rectText(d.bounds),
          workArea: rectText(d.workArea),
          scaleFactor: d.scaleFactor,
          ...extra,
          arrangement: displayFingerprint(workAreas()),
        });
        // a detach can strand the window without the window raising anything
        recheckMainPlacement?.();
      } catch {
        // diagnostics must never be why a display handler throws
      }
    };
    // Settings → Advanced → Testing lists the attached screens (#1331); any
    // hotplug or rearrangement re-reads them so an unplugged one disappears.
    // Its own push, not `app:displaysChanged`: that one deliberately fires on
    // `display-added` only (the reconnect offer, below), and this needs all three.
    const tellTestDisplayChanged = (): void => {
      const win = currentWindow;
      if (!win || win.isDestroyed()) return;
      try {
        pushToRenderer?.(win, 'testDisplay:changed', readTestDisplayState(snapshotScreens(screen)));
      } catch (err) {
        // a developer setting must never be why a hotplug handler throws
        log.app.warn('test display push failed', { error: errorText(err) });
      }
    };
    screen.on('display-added', (_e, d) => {
      logDisplayEvent('added', d);
      tellRendererDisplaysChanged();
      scheduleMainWindowRestore();
      tellTestDisplayChanged();
    });
    // A display LEAVING had no handler at all before #864, which is half of why
    // the main window forgot where it lived: the shove that follows was being
    // recorded as the user's own choice. Suspending saves is most of the value
    // here; placing the window matters too, for the arrangement you drop INTO
    // when you unplug at the desk.
    screen.on('display-removed', (_e, d) => {
      logDisplayEvent('removed', d);
      scheduleMainWindowRestore();
      tellTestDisplayChanged();
    });
    // A resolution or scale change is the same class of event as a hotplug — a
    // monitor waking at a different resolution looks exactly like this — and it
    // changes the fingerprint, so the same decision applies.
    //
    // ⚠️ A WORK-AREA-ONLY CHANGE IS NOT (#1277). That is a taskbar appearing,
    // moving, resizing or auto-hiding, and a taskbar never moves a window from
    // one monitor to another — but it does mint a new fingerprint, so treating
    // it as a hotplug restored the window to whatever note that fingerprint held.
    // It was the second half of every wake (the taskbar lands a beat after its
    // monitor), and on its own it meant a taskbar toggle could yank the window
    // across the desk.
    //
    // AN EMPTY LIST IS NOT EITHER. Measured on the owner's desktop while
    // writing this (three monitors at 150%): Electron raises this event at
    // EVERY BOOT, once per display, with `changed: []`. Nothing changed, so
    // there is nothing to restore, and treating it as a hotplug suspended
    // geometry saving and held the reachability gate open for the first
    // seconds of every launch.
    screen.on('display-metrics-changed', (_e, d, changed) => {
      const moves = metricsChangeRestores(changed);
      logDisplayEvent('metrics changed', d, { changed, restores: moves });
      // the Testing picker follows every real change, a work-area one included
      // (its resolver reads work areas); the boot-time empty ones are skipped
      if (Array.isArray(changed) && changed.length > 0) tellTestDisplayChanged();
      if (!moves) return;
      scheduleMainWindowRestore();
    });
    // move a popout window to a restored display (E8-06 accept). Done here:
    // the DOM's window.moveTo clamps to currently-known screens mid-hotplug,
    // BrowserWindow.setBounds does not. The popout is identified by its
    // current position, which the renderer reads off the DOM window it owns.
    // Bring a popped-out window to the front (#571).
    //
    // THE RENDERER CANNOT DO THIS, and that is the whole bug. `focusSession`
    // has asked for it since E9-01 — it calls `location.getWindow()?.focus()`
    // on the popout's DOM window — but `window.focus()` does not raise an OS
    // window on Windows, so clicking a popped-out session in the rail focused
    // the panel inside a window that stayed buried. The intent was right and
    // the mechanism was never able to carry it.
    //
    // `groupId` names a window MAIN ITSELF made: `popoutWindows` is filled from
    // `did-create-window` and keyed by the dockview group in the frame name, so
    // a renderer-supplied id can only ever select a window we already opened, or
    // nothing (#531's rule, reused rather than re-argued).
    //
    // NOTHING HERE TOUCHES THE OTHER DIRECTION, deliberately: focusing the main
    // window still leaves popouts where they are. The owner asked for that to
    // stay, and it stays because raising is only ever done on an explicit
    // request for a particular session — never on window focus.
    //
    // #1456: the id is the WINDOW's key (the group in its frame name), which the
    // renderer reads off the popout's `window.name`. It used to send the panel's
    // own group, which misses every session not in the window's first group —
    // so each step is logged at debug (`SWITCHBOARD_DEBUG=focus`), and a miss
    // says which ids it had, so a sighting can be read back from the log.
    const focusLog = createLogger(sink, 'focus');
    // #1379: every change of "which window is really in front", and what
    // Electron claimed at the time — a sighting of a skipped raise can be read
    // back from the log
    foreground.onChange((c) => focusLog.debug('foreground', { ...c }));
    // The e2e's window onto "is the user in switchboard" (#1468). The rules
    // read the OS's answer now, and a Playwright run cannot honestly give our
    // window the desktop foreground (it would take the developer's keyboard),
    // nor read the answer through Electron's `isFocused()`, which is the lie the
    // tracker replaces. So a spec READS what the rules would see, and a spec
    // whose precondition is "the user is in this window" PINS it, out loud
    // (`e2e/fixtures/app.ts`: `appVisibility`, `pretendForeground`).
    // Non-packaged builds only, the rule every test seam in this file follows.
    if (!app.isPackaged) {
      (
        globalThis as {
          __switchboardForeground?: {
            visibility: () => WindowVisibility;
            setOverride: (id: number | null | undefined) => void;
          };
        }
      ).__switchboardForeground = {
        visibility: appVisibility,
        setOverride: (id) => foreground.setOverride(id),
      };
    }
    const traceOf = (t: unknown): Record<string, string> => {
      const out: Record<string, string> = {};
      if (t && typeof t === 'object') {
        for (const k of ['cardId', 'via', 'panelGroupId'] as const) {
          const v = (t as Record<string, unknown>)[k];
          if (typeof v === 'string' && v) out[k] = v.slice(0, 120);
        }
      }
      return out;
    };
    // #1379: the OS's answer, not `getFocusedWindow()`, which a refused focus()
    // leaves pointing at a window that is not in front
    const ourWindowHasFocus = (): boolean => foreground.appHasForeground();
    broker.handle('app:popoutClosedByExit', () => popoutCloses.byExit());
    broker.handle('app:raisePopout', async (_e, groupId: unknown, trace?: unknown) => {
      const t = traceOf(trace);
      if (typeof groupId !== 'string' || !groupId) return false;
      const hit = popoutWindows.find((p) => p.groupId === groupId);
      const win = hit && !hit.win.isDestroyed() ? hit.win : null;
      focusLog.debug('raise popout: located', {
        ...t,
        windowKey: groupId,
        found: win !== null,
        ...(win ? {} : { known: popoutWindows.map((p) => p.groupId ?? '?').join(',') }),
      });
      if (!win) return false;
      // minimized counts as "behind": `raiseWindow` (inside) restores before
      // raising, or focus() on a minimized window is a taskbar flash and nothing
      // else. A refusal blinks the taskbar button instead (`user-raise.ts`).
      const appHadForeground = ourWindowHasFocus();
      const r = await performUserRaise(win, {
        appHadForeground,
        wait: (ms) => new Promise((res) => setTimeout(res, ms)),
        isFront: () => foreground.isFront(win),
      });
      focusLog.debug('raise popout: result', { ...t, ...r, appHadForeground });
      return r.outcome !== 'no-window';
    });
    // ...AND THE OTHER DIRECTION, ON AN EXPLICIT REQUEST ONLY (P2-E13-03).
    //
    // The note above says "nothing here touches the other direction, deliberately",
    // and the rule it states is the one that matters: raising is only ever done on
    // an explicit request, never on window focus. This is such a request, and the
    // same sentence licenses it — the owner's objection was to popouts being
    // dropped behind whenever the main window took focus, which nothing here does.
    //
    // ⚠️ IT EXISTS BECAUSE `window.focus()` DOES NOT RAISE A WINDOW ON WINDOWS, which
    // this app measured for #571: `raisePopoutWindow` calls both the DOM `focus()`
    // and `app:raisePopout`, and the comment there says in as many words that "the
    // IPC is the one that actually works on the owner's" machine. A dockview popout
    // shares this renderer's JS context, so `window` inside a handler triggered from
    // one is the MAIN window's — which is exactly the cross-window case that
    // measurement covers. The dispatch dialog renders into the main window's DOM, so
    // without this, `Dispatch…` from a popped-out card would put a modal in a window
    // the user cannot see and look like it did nothing.
    broker.handle('app:raiseMain', async (_e, trace?: unknown) => {
      const win = currentWindow;
      if (!win || win.isDestroyed()) return false;
      // Minimized counts as "behind": `raiseWindow` restores before raising, or
      // `focus()` on a minimized window is a taskbar flash and nothing else
      // (`app:raisePopout`'s own lesson, reused rather than re-learned) — and a
      // refusal blinks the taskbar button (#1456, `user-raise.ts`).
      const appHadForeground = ourWindowHasFocus();
      const r = await performUserRaise(win, {
        appHadForeground,
        wait: (ms) => new Promise((res) => setTimeout(res, ms)),
        isFront: () => foreground.isFront(win),
      });
      focusLog.debug('raise main: result', { ...traceOf(trace), ...r, appHadForeground });
      return r.outcome !== 'no-window';
    });
    broker.handle('app:movePopout',
      (_e, from: { x: number; y: number }, to: { left: number; top: number; width: number; height: number }) => {
        if (
          typeof from?.x !== 'number' ||
          typeof from?.y !== 'number' ||
          typeof to?.left !== 'number' ||
          typeof to?.top !== 'number' ||
          !Number.isFinite(to.width) ||
          !Number.isFinite(to.height)
        )
          return false;
        const candidates = BrowserWindow.getAllWindows().filter((w) => w !== currentWindow && !w.isDestroyed());
        const hit = candidates.find((w) => {
          const b = w.getBounds();
          return Math.abs(b.x - from.x) <= 40 && Math.abs(b.y - from.y) <= 40;
        });
        if (!hit) return false;
        // the move must survive a quit that follows immediately (#86)
        setTimeout(() => {
          const w = currentWindow;
          pushToRenderer?.(w, 'app:popoutGeometryChanged');
        }, 300).unref?.();
        hit.setBounds({
          x: Math.round(to.left),
          y: Math.round(to.top),
          width: Math.round(to.width),
          height: Math.round(to.height),
        });
        return true;
      }
    );
    // the old groups, read only, and the palette (issue 2257)
    registerGroupIpc(workspace, broker);
    // the MCP Manager's read half (§5.17, #632)
    //
    // `isSessionFolder` is the §5.29 gate, and it is the SAME pair of lists
    // `ReadScope` is built from below — live sessions plus the persisted cards,
    // so a suspended card's folder still answers. It is deliberately not
    // `knownFolder` (live only): the manager is for looking at a workspace, and
    // a card you have not resumed yet is exactly the one you want to check the
    // servers of. The folder decides which `.mcp.json` is read AND which
    // directory `claude mcp list` is spawned in, so it may never be an
    // arbitrary caller-supplied path.
    registerMcpIpc({
      broker,
      log: createLogger(sink, 'mcp'),
      // COMPARED BY RESOLUTION, not by spelling. `read-scope.ts` carries the
      // scar tissue for this: a spelling pre-check was written once and CI
      // killed it, because GitHub's Windows runners hand out 8.3 short names
      // (`C:\Users\RUNNER~1\…`) — "a path has many true spellings and exactly
      // one resolution". Without the resolve, `mcp:list` refuses a folder
      // `fs:read` serves happily, on the same machine, for the same session.
      isSessionFolder: (folder) => {
        const want = path.resolve(folder);
        return [
          ...manager.list().map((s) => s.identity.folder),
          ...workspace.listSessions().map((s) => s.identity.folder),
        ].some((f) => samePath(path.resolve(f), want));
      },
      // ── the write half's extra seam (#714) ───────────────────────────────
      //
      // The folder is returned so a channel taking a `liveId` can check it
      // against the one that passed the gate — otherwise the gate covers a folder
      // while the action reaches any live session in the app.
      //
      // IT USED TO RETURN THE TRANSPORT TOO, and the reason is worth keeping even
      // though the field is gone (#952): `mcp:reconnect` needed the LIVE record's
      // transport, never `SessionCardWire.transport`, which is what the card's
      // NEXT spawn will use. #445 is the scar from reading one for the other —
      // the two legitimately disagree while a transport change waits for a
      // restart. That distinction is the thing to remember if a future adapter
      // brings a second transport back.
      liveSession: (liveId) => {
        const rec = manager.list().find((s) => s.id === liveId);
        return rec ? { folder: rec.identity.folder } : null;
      },
      // WHOSE list (#1288): the first AI, among the ones this folder's sessions
      // and cards run on, that keeps an MCP list we can read. Live sessions
      // first, because that is the provider actually running there now. Null —
      // the Manager's honest "this AI has no MCP list" — when none does.
      managerFor: (folder) => {
        const want = path.resolve(folder);
        const ids = [
          ...manager.list().map((s) => s.identity),
          ...workspace.listSessions().map((s) => s.identity),
        ]
          .filter((i) => samePath(path.resolve(i.folder), want))
          .map((i) => i.providerId);
        for (const id of new Set(ids)) {
          const m = registry.resolve('provider-adapter', id)?.capabilities?.mcpManager;
          if (m) return m;
        }
        return null;
      },
      // NO `typeIntoPty` (#952) — there is no PTY to type into, and the handler
      // that used it (`mcp:reconnect`) is gone. `mcpReconnect` below is the
      // control-channel verb that does the job properly.
      // The control channel, for the one question the config files cannot
      // answer (#729). `manager.mcpStatus` already refuses a session it does not
      // hold, so this is a straight pass-through rather than another guard.
      mcpStatus: (liveId) => manager.mcpStatus(liveId),
      // The two verbs #632 and #714 concluded did not exist (#729 PR 2).
      // `name`/`enabled` stay untyped through to `mcpToggleRequest`, which is
      // the single place they are validated — see `McpIpcDeps.mcpToggle`.
      mcpToggle: (liveId, name, enabled) => manager.mcpToggle(liveId, name, enabled),
      mcpReconnect: (liveId, name) => manager.mcpReconnect(liveId, name),
      // Sign in and out of a remote server (#734) — the pair #729's probes
      // missed because they invented verb names instead of reading the list
      // that was already recorded.
      mcpAuthenticate: (liveId, name) => manager.mcpAuthenticate(liveId, name),
      // #1420: Claude Code hands the sign-in address back; the HOST opens it.
      // Looked up per call (not `shell.openExternal` captured here) so an e2e
      // can replace it, the way `feed.spec.ts` does for links.
      openExternal: (url) => shell.openExternal(url),
      mcpClearAuth: (liveId, name) => manager.mcpClearAuth(liveId, name),
    });
    registerBuiltinContributions();

    // ── the AIs (E40 item 08, #1291; `ai-catalog/`) ──────────────────────
    // `ais.json` (custom AIs + the chosen default) is read BEFORE any card can
    // start, so a card on a "Something else" AI finds its provider registered.
    // Fail-open: a corrupt file is set aside and the app starts with none.
    const aisStore = new AisStore(app.getPath('userData'), log.app);
    try {
      aisStore.load();
    } catch (err) {
      log.app.warn('AIs settings could not be read; starting with none', { error: errorText(err) });
    }
    const aiCatalog = new AiCatalogService({
      store: aisStore,
      providers: () =>
        registry.list('provider-adapter').map((p) => ({
          id: p.manifest.id,
          displayName: p.manifest.displayName,
          ...(p.capabilities?.detect ? { detect: p.capabilities.detect } : {}),
          ...(p.manifest.id === CLAUDE_PROVIDER_ID || p.capabilities?.startedModes ? { pmLimits: true as const } : {}),
          // Claude's alone: the Claude app on the phone (issue 2345)
          ...(p.manifest.id === CLAUDE_PROVIDER_ID ? { remoteControl: true as const } : {}),
          ...(p.manifest.id === CLAUDE_PROVIDER_ID || p.capabilities?.readsLimits ? { weekLimit: true as const } : {}),
        })),
      registerCustom: (ai) => registerCustomAi(ai, app.getVersion()),
      unregisterCustom: (id) => unregisterCustomAi(id),
      testCommand: (cmd, opts) => testAcpCommand(cmd, { ...opts, clientVersion: app.getVersion() }),
      checkRegistry: () => checkRegistry({ userDataDir: app.getPath('userData') }),
      lastRegistryCheck: () => lastRegistryCheck({ userDataDir: app.getPath('userData') }),
      push: (snapshot) => pushToRenderer?.(currentWindow, 'ais:changed', snapshot),
      log: log.app,
    });
    aiCatalog.registerPersisted();
    log.app.info('contributions registered', { manifests: registry.manifests() });
    // Detection runs after the first window is SHOWN, never before.
    const startDetection = (): void => {
      void aiCatalog.detectAll('startup');
    };
    onFirstWindowShown = startDetection;

    // Which provider a brand-new card runs on: the user's chosen default AI
    // when it is registered, else the first REGISTERED adapter (Claude in
    // production). Registration order is precedence (P2-E15-02), and bootstrap
    // is the only module that registers. `ai-catalog/default-ai.ts` has the
    // rule. Existing cards keep the provider they were created with (see
    // planSessionStart).
    const defaultProviderId = (): string => aiCatalog.defaultProviderId();
    // the AIs a PM can run on (issue 2345); `workerAis` is made below
    const pmAis = new PmAis({
      items: () => aiCatalog.list(),
      check: (ai) => aiCatalog.check(ai),
      nameOf: (ai) => workerAis.nameOf(ai),
      defaultAi: defaultProviderId,
      log: log.app,
    });
    const onOtherAi = (cardId: string): boolean => {
      const on = workspace.listSessions().find((s) => s.id === cardId)?.identity.providerId;
      return on !== undefined && on !== CLAUDE_PROVIDER_ID;
    };

    // session core (E2) bootstrap
    const stateDir = path.join(app.getPath('userData'), 'sessions');
    // The stream transport, and since #952 the ONLY one. It was constructed
    // beside `new PtyService()` from P2-E18-08a until this item deleted the
    // other half — "beside" was the whole shape of the migration, and the
    // migration is over.
    // ...with its diagnostics pointed at the log (#449). Every parse failure,
    // overlong line, stderr byte and dead-pipe write this transport noticed
    // between E18-03 and now was produced and dropped, because nothing ever
    // passed the callback. `transport/diagnostics.ts` records the reasoning for
    // the log rather than the user's own list, and why deleting the emitter would
    // have been the wrong half of the choice.
    const streams = new StreamService({
      onDiagnostic: createDiagnosticLogger(createLogger(sink, 'transport')),
    });
    const manager = new SessionManager(
      registry,
      streams,
      createLogger(sink, 'sessions'),
      stateDir
    );
    // Last run's session state directories, taken NOW (#290) — before
    // `registerSessionIpc` (far below), which is the only door a session can be
    // spawned through, so no session of ours can exist and no directory on disk
    // can belong to a live process. That placement is the sweep's safety
    // argument together with the single-instance lock this bootstrap takes at
    // its first statement, and it is NOT free to move below
    // `registerSessionIpc`; `single-instance.test.ts` pins the order.
    //
    // Wrapped for the same reason the seed-root probe and `resolveHandshake`
    // below are: this runs inside the bootstrap's promise chain, whose `.catch`
    // exits the process. Disk housekeeping must never be the thing that stops
    // the app from starting, and that guarantee should not depend on
    // `session-state.ts` staying throw-free for ever.
    //
    // `HookListener.start` sweeps the same tree for stray `hook-token` files a
    // beat later — that one still earns its place, for the directories this
    // sweep is too young to take.
    try {
      manager.sweepOrphanStateDirs();
    } catch (err) {
      log.app.warn('session state dir sweep failed', { error: errorText(err) });
    }
    // Is there anyone to ask? A destroyed window or a crashed renderer means no
    // (P2-E15-09). A RELOADING renderer is neither, so the pending-holds replay
    // path still gets its chance — that case must not regress.
    //
    // ONE expression, shared by both permission channels (#319). They ask the
    // same question and must not be able to answer it differently: two copies
    // that drifted would mean one channel failing open while the other parked
    // the CLI, which is the exact bug #319 exists to close.
    const hasLiveWindow = (): boolean => {
      const w = currentWindow;
      return !!w && !w.isDestroyed() && !w.webContents.isCrashed();
    };
    // …and could a PERSON get to it? (#1277) `hasLiveWindow` answers "does a
    // window exist", which an off-screen window passes. `window-reach.ts` says
    // what counts, and `gateUnreachable` why a window that is not shown yet, or
    // one mid-hotplug, still counts as reachable.
    //
    // ANY visible popout counts, for every session: popouts share the main
    // window's renderer, and this is the side that fails toward HOLDING.
    const windowUnreachable = (): string | null => {
      const w = currentWindow;
      return gateUnreachable(
        { exists: !!w && !w.isDestroyed(), shown: mainWindowShown, settling: displaySettling },
        () =>
          unreachableReason(
            w!,
            popoutWindows.map((p) => p.win).filter((p) => !p.isDestroyed()),
            workAreas(),
            {
              minimizedIsReachable: MINIMIZED_IS_REACHABLE,
              appHiddenByUser: process.platform === 'darwin' && app.isHidden(),
            }
          )
      );
    };
    // E43 step 6c: which file each session is writing now, for a viewer that has
    // it open. FIRST in line for the events, because the router below can answer a
    // request the moment it gets it. Late-bound: `fsIpc` is made further down.
    let sessionEditsFiles: (liveId: string, files: readonly string[]) => void = () => {};
    const fileEdits = new StreamFileEdits((liveId, files) => sessionEditsFiles(liveId, files), createLogger(sink, 'fs'));
    manager.onEngineEvent((sessionId, ev) => fileEdits.ingest(sessionId, ev));
    manager.onSessionExit((e) => fileEdits.forget(e.sessionId));
    // A permission request -> the approval bar (P2-E18-07). Answers go back
    // through the session's provider (its `approvals` control, #1287), which
    // only the manager can reach.
    const streamPermissions = new StreamPermissions(
      (sessionId, requestId, decision, no) => {
        const sent = manager.answerPermission(sessionId, requestId, decision, no);
        if (sent) fileEdits.answered(sessionId, requestId, decision.behavior === 'allow');
        return sent;
      },
      // …and the answer ends `needs-permission` immediately, rather than when
      // the CLI next speaks (#310). Same collaborator the hook path gets.
      (sessionId, ev) => manager.apply(sessionId, ev),
      createLogger(sink, 'permissions'),
      // …and it fails open like a hook hold does (#319). Without these a closed
      // window parked a `can_use_tool` for EVER — no timeout, no liveness gate,
      // and nothing to release what was already held.
      {
        hasLiveWindow,
        windowUnreachable,
        // A per-file grant has to resolve a relative path against the session's
        // own directory, and the router only ever sees a session id (#974).
        // Null for a session the manager has forgotten, which
        // StreamPermissions.grantKey reads as 'cannot resolve' and fails CLOSED
        // on: an unresolvable grant that matched would be a standing auto-allow
        // on a file the user never saw.
        folderOf: (sessionId) => manager.get(sessionId)?.identity.folder ?? null,
      }
    );
    // NEUTRAL events, not frames (#1287): the router reads no provider's wire.
    manager.onEngineEvent((sessionId, ev) => streamPermissions.ingest(sessionId, ev));
    // "Allow all (this session)" means no hold, no needs-permission event and
    // no beep — including in Direct mode (#319). The router answers the call;
    // only the pump can stop the status that rings the bell. See
    // `setPermissionHoldSuppressor`.
    manager.setPermissionHoldSuppressor((sessionId, ev) =>
      // WILL-AUTO-ALLOW, not IS-ALLOW-ALL (#974). The two were the same
      // question while allow-all was the only standing grant; a per-file one
      // is a property of the REQUEST, so the id alone cannot answer it.
      streamPermissions.willAutoAllow(sessionId, ev)
    );
    // A held request keeps the session waiting, whatever else streams in
    // (#1258). Only the router knows what it is holding; see
    // `setHeldRequestProbe`.
    manager.setHeldRequestProbe((sessionId) => streamPermissions.holdsRequestFor(sessionId));
    // the CLI's own slash-command list, off the same stream (P2-E18-09).
    //
    // A SEPARATE subscription, not a second call inside the one above: the
    // manager wraps each listener in its own try/catch so "a broken subscriber
    // must never take the pump down" (P6). Two offers sharing one listener
    // would put them back in the same blast radius — a throw from the
    // permission router would silently stop the command list updating, for ever
    // and with no symptom but a stale popup.
    const streamCommands = new StreamCommands(createLogger(sink, 'sessions'));
    manager.onEngineEvent((sessionId, ev) => streamCommands.ingest(sessionId, ev));
    // Which model each session is actually running (#721). Same shape as the
    // command store above and for the same reason: `system:init` is the only
    // message that carries it, it arrives once per TURN, and nothing can ask
    // for it.
    const streamModel = new StreamModel(createLogger(sink, 'sessions'));
    manager.onEngineEvent((sessionId, ev) => streamModel.ingest(sessionId, ev));
    // Which MODE each session says it is in (#1072): the CLI leaves plan mode
    // by itself when a plan is approved, and announces it in a `status`
    // message nothing used to read. Its own subscription, like the others.
    const streamMode = new StreamMode(createLogger(sink, 'sessions'));
    manager.onEngineEvent((sessionId, ev) => streamMode.ingest(sessionId, ev));
    // Which credential each session bills (issue 1920): the subscription, or an
    // API key and where it came from. Shown as a quiet footer badge.
    const streamApiKey = new StreamApiKey(createLogger(sink, 'sessions'));
    manager.onEngineEvent((sessionId, ev) => streamApiKey.ingest(sessionId, ev));
    // Whether fast mode serves each session (issue 1793): on a subscription it
    // draws from usage credits. Shown as a quiet footer badge beside the one above.
    const streamFastMode = new StreamFastMode(createLogger(sink, 'sessions'));
    manager.onEngineEvent((sessionId, ev) => streamFastMode.ingest(sessionId, ev));
    // What each session has running in the BACKGROUND (#1752): the list the
    // CLI re-sends whenever it changes. The window paints a finished turn with
    // something still running as "background" rather than "waiting for you".
    const streamBackground = new StreamBackground(createLogger(sink, 'sessions'));
    manager.onEngineEvent((sessionId, ev) => streamBackground.ingest(sessionId, ev));
    // ...and the wakeup its AI set itself, which that list never has (issue 2200)
    const streamWakeups = new StreamWakeups();
    manager.onEngineEvent((sessionId, ev) => streamWakeups.ingest(sessionId, ev));
    manager.onSessionExit((e) => streamWakeups.forgetSession(e.sessionId));
    // The WORKERS each session started (#1776): its subagents, and the worktree
    // each works in, so a project card can show an orchestrator's run. The
    // worktrees are git's own list for the session's folder, read when a
    // worker starts (a worktree made a second ago is in it) and kept a few
    // seconds, because an orchestrator starts several workers in one message.
    const workerGit = new GitService();
    const workerWorktrees = new Map<string, { at: number; list: Promise<readonly PlaceCandidate[]> }>();
    const streamWorkers = new StreamWorkers((sessionId, fresh) => {
      const folder = manager.get(sessionId)?.identity.folder;
      if (!folder) return Promise.resolve([]);
      const key = pathKey(folder);
      const had = workerWorktrees.get(key);
      // a retry after a miss must not be answered from before the worktree existed
      if (!fresh && had && Date.now() - had.at < WORKER_WORKTREES_FRESH_MS) return had.list;
      const list = workerGit
        .worktreeList(folder, WORKER_WORKTREES_BUDGET_MS)
        .then((found) =>
          (found ?? [])
            .filter((w) => !w.bare && !w.prunable)
            // the worktree the session itself is in is where the ORCHESTRATOR
            // works (it may be a linked one): a worker there has no row of its
            // own, and a prompt that names a handoff file in it places nobody
            .map((w) => (isInside(folder, w.path) ? { ...w, primary: true } : w))
        );
      workerWorktrees.set(key, { at: Date.now(), list });
      if (workerWorktrees.size > 64) workerWorktrees.delete(workerWorktrees.keys().next().value as string);
      return list;
    }, createLogger(sink, 'sessions'));
    manager.onEngineEvent((sessionId, ev) => streamWorkers.ingest(sessionId, ev));
    // The AI's suggested next prompt (#1635): asked for at each spawn while
    // "Suggest my next prompt" is on, kept per session, cleared on a send, a
    // busy status, an exit, or the window's dismiss. `stream-suggestions.ts`.
    manager.setPromptSuggestionsWanted(() => workspace.getPromptSuggestions());
    const streamSuggestions = new StreamSuggestions(createLogger(sink, 'sessions'), () =>
      workspace.getPromptSuggestions()
    );
    manager.onEngineEvent((sessionId, ev) => streamSuggestions.ingest(sessionId, ev));
    manager.onPromptSent((sessionId) => streamSuggestions.promptSent(sessionId));
    manager.onStatusChange((c) => streamSuggestions.statusChanged(c.sessionId, c.to));
    manager.onSessionExit((e) => streamSuggestions.forgetSession(e.sessionId));
    // Which sessions have Remote Control on (#1782): switched from the window,
    // taken away by the engine when its link drops.
    const streamRemoteControl = new StreamRemoteControl(createLogger(sink, 'sessions'));
    manager.onEngineEvent((sessionId, ev) => streamRemoteControl.ingest(sessionId, ev));
    // The Feed, off the same stream (P2-E18-10). A THIRD subscription, for the
    // reason spelled out above: one listener per consumer, one blast radius
    // each. This one carries the most traffic by far — S-11 counted 719
    // `stream_event`s against 27 `assistant` messages in a working day.
    // #830's forgery register, shared by the two things that must agree about
    // it: `resolveMentions` MINTS a ref per injected section, and both Feed
    // derivations ask whether a marker they found is one of them. One instance,
    // because a second register would say no to refs the first minted — and
    // saying no is invisible (the section just renders expanded).
    const contextRefs = new ContextRefs();
    const streamFeed = new StreamFeed(createLogger(sink, 'sessions'), contextRefs);
    // NEUTRAL events, not frames (#1286): the Feed reads no provider's wire.
    manager.onEngineEvent((sessionId, ev) => streamFeed.ingest(sessionId, ev));
    // A turn that never produced a `result` must not leave a block claiming to
    // still be filling in (#140). The session's exit is the last honest moment
    // to say so.
    manager.onSessionExit((e) => streamFeed.finalize(e.sessionId));
    // The plan's usage limit, as each session last reported it (issue 1607):
    // the card's "usage limit reached · resets …" line reads it, and so does
    // the user's own "Continue when it resets", which re-checks it before it
    // sends. ONE timer per session, only ever started by the user on that card;
    // no setting starts one. Any prompt into the session, or the session
    // ending, cancels it — it never reaches the held-message path (issue 1634).
    const streamPlanLimit = new StreamPlanLimit(createLogger(sink, 'sessions'));
    manager.onEngineEvent((sessionId, ev) => streamPlanLimit.ingest(sessionId, ev));
    const continueAtReset = new ContinueAtReset({
      limits: streamPlanLimit,
      isLive: (sessionId) => {
        const r = manager.get(sessionId);
        return !!r && r.exitCode === null && r.status !== 'crashed';
      },
      submit: (sessionId, text) => {
        const during = isMidTurn(manager.get(sessionId)?.status);
        const sent = manager.submitPrompt(sessionId, text);
        // the user's own words, sent when they asked for them to be (issue 2144)
        const cardId = sent ? cardIdForLive(sessionId) : null;
        if (cardId) pmSessions.heard(cardId, 'user', during, true);
        return sent;
      },
      record: (sessionId, at) =>
        streamFeed.placeMarker(
          sessionId,
          { kind: 'reset-continue', resetContinue: { at: new Date(at).toISOString() }, ts: new Date(at).toISOString() },
          'live'
        ),
      log: createLogger(sink, 'sessions'),
    });
    manager.onPromptSent((sessionId) => continueAtReset.promptSent(sessionId));
    manager.onSessionExit((e) => continueAtReset.sessionEnded(e.sessionId));
    app.once('will-quit', () => continueAtReset.dispose());
    // ── provider service health (P2-E14-07, §5.14) ────────────────────────
    //
    // The FOURTH subscription to the same stream, for the reason spelled out
    // above: one listener per consumer, one blast radius each. This one reads
    // exactly one thing — whether a turn ended in an error — because "several
    // sessions failing at once" is the local half of "is it me or is it them?",
    // and a failed turn is otherwise indistinguishable from a finished one.
    const health = new ServiceHealthService({
      getPrefs: () => workspace.getServiceHealthPrefs(),
      // `currentWindow` is reassigned on macOS re-activate, so this reads it
      // fresh — the convention every other push in this file follows.
      push: (status) => pushToRenderer?.(currentWindow, 'health:status', status),
      log: createLogger(sink, 'health'),
      // Dev/test only, and the reason no test in this repo ever reaches the
      // real status page. Same P2-E15-10 rule as the update feed: a packaged
      // build has no environment variable that can move a user-visible
      // endpoint.
      feedOverride: app.isPackaged ? undefined : process.env[SERVICE_STATUS_FEED_ENV],
      // WHICH page (#1288): the default provider's own, read per poll. One with
      // no `statusPage` capability is never polled, and the dot says so.
      statusPage: () => {
        const adapter = registry.resolve('provider-adapter', defaultProviderId());
        const page = adapter?.capabilities?.statusPage;
        return page
          ? { base: page.base, name: page.name || adapter?.manifest.displayName || undefined }
          : { none: true as const, providerName: adapter?.manifest.displayName ?? '' };
      },
      // "no polling when offline is detected" (§5.14). Electron's own answer,
      // not a heuristic of ours.
      isOnline: () => net.isOnline(),
      probeDeps: { userAgent: app.getVersion() },
    });
    manager.onEngineEvent((sessionId, ev) => health.noteEvent(sessionId, ev));
    // A session that is gone stops corroborating anything.
    manager.onSessionExit((e) => health.forgetSession(e.sessionId));
    // late-bound: assigned once the bus host exists, and no hook fires before then
    let hasNoteBus: (liveId: string) => boolean = () => false;
    let clearNotesForLive: (liveId: string, source: 'prompt-sent' | 'prompt-started') => void = () => {};
    // the same, for the clash guard (E43 step 6a): assigned with `fsIpc`
    let sessionWroteFile: (liveId: string, write: ToolWrite) => void = () => {};
    // late-bound: the PMs are wired far below, and no prompt runs before that
    let pmContext: (cardId: string) => string | undefined = () => undefined;
    // the schedules a session's AI set itself (issue 2377): they end with its process,
    // so a worker session with one is not put to sleep. Its card keeps them
    const streamSchedules = new StreamSchedules({
      kept: (sessionId) => {
        const cardId = cardIdForLive(sessionId);
        return cardId ? workspace.cardSchedules(cardId) : undefined;
      },
      keep: (sessionId, list) => {
        const cardId = cardIdForLive(sessionId);
        if (cardId) workspace.setCardSchedules(cardId, list);
      },
    });
    manager.onEngineEvent((sessionId, ev) => streamSchedules.ingest(sessionId, ev));
    manager.onSessionExit((e) => streamSchedules.forgetSession(e.sessionId));
    const hooks = new HookListener({
      stateDir,
      // #1612: exec-form hooks only on a CLI known to understand them
      cliVersion: async () => {
        const cli = resolveCliPath();
        if (!cli) return undefined;
        const r = await runCapture(cli, ['--version']);
        return r.code === 0 ? parseClaudeVersion(r.stdout) : undefined;
      },
      // issue 1962: the file asked, so this run can start from the last answer
      cliIdentity: () => {
        const cli = resolveCliPath();
        if (!cli) return undefined;
        const st = fs.statSync(cli);
        return `${cli}|${st.size}|${st.mtimeMs}`;
      },
      manager,
      log: createLogger(sink, 'hooks'),
      // waiting notes (#1544 part 4): each prompt's hook carries the one line
      // that asks the AI to leave one, while the switch is on and the session
      // has the tool to do it with. Read per prompt, so a flip applies at once.
      // A PM whose conversation is from before issue 2254 hears here how work
      // reaches it now, until it has read that for itself.
      promptContext: (sessionId) => {
        const cardId = cardIdForLive(sessionId);
        const says = [
          workspace.getWaitingNotes() && hasNoteBus(sessionId) ? WAITING_NOTE_CONTEXT : undefined,
          cardId ? pmContext(cardId) : undefined,
        ].filter((s) => s !== undefined);
        return says.length > 0 ? says.join('\n\n') : undefined;
      },
      // ...and a turn that really starts clears the last one's waiting note,
      // and a sticky note the AI wrote (issue 1987)
      onPromptStarted: (sessionId) => clearNotesForLive(sessionId, 'prompt-started'),
      onFileWritten: (sessionId, write) => sessionWroteFile(sessionId, write),
      onSchedulesListed: (sessionId, ids) => streamSchedules.listed(sessionId, ids),
      // NOTHING ABOUT PERMISSIONS (#952). This used to pass `autonomyFor`,
      // `cwdFor`, `transportFor` and `hasLiveWindow` for the hold policy. The
      // listener is a STATUS channel now — `Stop` is the done authority (S-06) —
      // and every permission rides `can_use_tool`.
    });
    // ONE CHANNEL NOW (#952), and the shape is deliberately kept.
    //
    // #319 made this run for BOTH channels: the hook path had failed open on a
    // lost renderer since P2-E15-09, while the stream path had no equivalent at
    // all, so a closed window left its `can_use_tool` parked with no deadline
    // behind it. The hook half went with the transport; the stream half is the one
    // that mattered, and it is still the one holding a blocked caller.
    //
    // The loop and the try/catch stay rather than collapsing to a bare call. This
    // runs while the window is going away, on behalf of somebody who is BLOCKED,
    // and #319's lesson was precisely that a throw out of one release must not be
    // why another never happens. A second channel is one line here, and the day
    // §5.3's adapter contract brings one, the isolation should already exist
    // rather than be remembered.
    onRendererLost = (reason) => {
      for (const [what, release] of [
        ['stream', () => streamPermissions.releaseHeld(reason)],
      ] as const) {
        try {
          release();
        } catch (err) {
          log.app.error('releasing held permissions failed', { channel: what, error: errorText(err) });
        }
      }
    };
    // Only the DEFAULT provider's root, and only as a seed for "files that were
    // already on disk before we started" — every session brings the root its own
    // provider declared (P2-E15-01). Undefined when the default provider has no
    // transcripts, in which case nothing is watched anyway. Guarded because this
    // is contributor code running before the first window exists: an adapter
    // that throws here would take startup down with it.
    let seedRoot: string | undefined;
    try {
      seedRoot = registry
        .resolve('provider-adapter', defaultProviderId())
        ?.capabilities?.transcripts?.projectsRoot();
    } catch (err) {
      log.app.warn('default provider transcripts root failed', { error: errorText(err) });
    }
    const transcripts = new TranscriptWatcher({
      projectsRoot: seedRoot,
      log: createLogger(sink, 'transcripts'),
      // Subagent lines from a stream session's transcript go into the STREAM
      // Feed's buffer, not the watcher's (#977). One buffer per session, because
      // two of them both number from seq 1 and the renderer upserts on seq — see
      // `TranscriptWatcherOptions.sidechainSink`, and `StreamFeed.hydrate`,
      // which makes the same argument about the same hazard for the replay.
      // Each arrives already read by the session's provider (#1303).
      sidechainSink: (sessionId, entry) => streamFeed.absorbSidechain(sessionId, entry),
      // The SAME register the stream Feed reads (#830) — see its construction.
      contextRefs,
      // Test-only: the real deadline is 45s, which no e2e should sit through.
      // Read only in a dev/test build, so the shipped binary has no env var
      // that can move a user-visible deadline (P2-E15-10).
      bindGiveUpMs: app.isPackaged ? undefined : positiveMs(process.env.SWITCHBOARD_BIND_GIVEUP_MS),
    });
    void hooks.start().catch((err) => {
      // hooks are an accelerator, not the authority — start-failure degrades
      log.app.error('hook listener failed to start', { error: errorText(err) });
    });
    // ── update checks (P2-E19-03, §E19) ──────────────────────────────────
    //
    // The ONE outbound network call this app makes, and the only host it may
    // reach is the release feed. Everything about it is fail-open: no token
    // means no checks (silently), a dead feed means a log line, and a check in
    // flight at quit writes nothing.
    const feedOverride = app.isPackaged ? undefined : process.env[FEED_ENV];
    // `off` is a switch, not a feed. Only a URL widens what the installer is
    // allowed to talk to (see `allowLoopback` below).
    const feedUrlOverride = feedOverride && feedOverride.trim() !== 'off' ? feedOverride : undefined;
    const updateLog = createLogger(sink, 'updates');
    // ── the OS credential store (P2-E14-06, §5.29) ───────────────────────────
    //
    // Assembled here, above the update block, because THREE subsystems read the
    // same GitHub token out of it and #856 is what happens when they do not:
    // the report dialog (Help ▸ Report a problem…) stored a pasted token and
    // filed issues with it, while update checks and the installer resolved a
    // chain whose credential-store entry was a no-op — one token, two
    // subsystems, opposite answers, and nothing on screen connecting them.
    //
    // ONE INSTANCE, and that is load-bearing. `SecretStore.get()` caches a MISS
    // for the life of the object and only `set()` on the same object repairs
    // it, so a token pasted mid-session is visible to the next update check
    // through *this* store and no other; a second one built for the update side
    // would go on reading the miss it had already cached.
    //
    // It is built here rather than beside the push actions it used to live with
    // (~450 lines below) only because of that ordering. It still belongs in
    // this file either way: `safeStorage` is an electron singleton and this is
    // where those are assembled. Nothing is read at construction —
    // `secrets.json` is opened lazily on the first `get` — so moving it up
    // costs the bootstrap nothing. Its logger is its own, not the
    // push channel it used to borrow: a store serving push, reports and updates
    // should not file its lines under one of the three.
    const secretStore = new SecretStore({
      dir: app.getPath('userData'),
      crypto: safeStorage,
      log: createLogger(sink, 'secrets'),
    });
    // The credential chain for everything that talks to the release feed. The
    // ORDER is `token.ts`'s and is written down exactly once, there — the whole
    // of #856 was that decision living in two heads. Both the CHECK and the
    // DOWNLOAD get it: wiring only the check would offer an update that then
    // failed to fetch, which is worse than the honest "no credentials" it
    // replaced, because it puts a dialog on screen first.
    const updateTokenSources = tokenSourcesFor(secretStore);
    // ── the post-update handshake (E19-04) ───────────────────────────────
    //
    // FIRST, before anything else in this block: it reads and clears a flag the
    // PREVIOUS run wrote just before it quit, and it is the only evidence that
    // the install went through — the process that could have reported it is the
    // one that was replaced. Held in a local for the renderer to collect when
    // it mounts.
    //
    // Wrapped, like the provider-adapter probe above and for the same reason:
    // this runs inside the bootstrap's promise chain, whose `.catch` exits the
    // process. Nothing in the update path is allowed to be the thing that stops
    // the app from starting.
    let handshake: UpdateHandshake | null = null;
    try {
      handshake = resolveHandshake({
        currentVersion: app.getVersion(),
        getPrefs: () => workspace.getUpdatePrefs(),
        setPrefs: (patch) => workspace.setUpdatePrefs(patch),
        log: updateLog,
      });
    } catch (err) {
      log.app.warn('the post-update handshake could not be resolved', { error: errorText(err) });
    }
    // The download/verify/install half (E19-04). Constructed before the
    // service, which asks it whether an install is running before it prompts.
    // One definition: the directory we stage into is also the ONLY directory
    // `launchInstaller` will execute from, and two spellings of it would make
    // that containment check a coincidence rather than a guarantee.
    const updateDir = path.join(app.getPath('temp'), UPDATE_DIR_NAME);
    const installer = new UpdateInstaller({
      currentVersion: app.getVersion(),
      updateDir,
      getPrefs: () => workspace.getUpdatePrefs(),
      setPrefs: (patch) => workspace.setUpdatePrefs(patch),
      push: (status) => pushToRenderer?.(currentWindow, 'update:installStatus', status),
      log: updateLog,
      // A stub feed serves its assets over http on loopback and wants no
      // credentials. Both are gated on a feed override that names a URL —
      // `off` disables checks entirely and must not quietly widen what the
      // downloader will talk to. A packaged build can set neither, so the
      // shipped app downloads over https from the API host only, with a
      // locally-resolved token, exactly as §E19 requires.
      allowLoopback: !!feedUrlOverride,
      // `feedOverride`, not `feedUrlOverride` — the two are deliberately
      // different here (review, #856). Loopback is widened only by a URL. But
      // `off` also means "no update traffic this run", and since this chain now
      // reaches the machine's REAL credential store, an `off` run configured to
      // resolve it would leave "no test touches a real credential" resting on a
      // guard in another file — `update:install` needs an offer, and `off`
      // never produces one. True today, and nothing re-checks it. Making the
      // property local costs one word.
      skipToken: !!feedOverride,
      // #856 — the download half, wired for the runs that are NOT overridden.
      tokenSources: updateTokenSources,
      quitAndRun: (file) =>
        handOver(file, {
          // An update is a quit, so it asks the same question the X button asks
          // — a mid-task session deserves the same warning either way. Answering
          // "cancel" here means nothing is executed at all (`install.ts` rolls
          // the pending version back), which is why the confirmation comes
          // BEFORE the spawn and not after it.
          confirmBusy: () => {
            const win = currentWindow;
            return !win || win.isDestroyed() || confirmCloseWithBusySessions(win);
          },
          settleFiles: () => (scriptedQuit() ? Promise.resolve(true) : unsavedFiles.settle()),
          // The e2e seam. Non-packaged builds only, like every other one: the
          // suite drives this path end to end and must not actually run an
          // installer or take the app down mid-suite.
          suppressed: () => {
            if (app.isPackaged || !process.env.SWITCHBOARD_UPDATE_NO_LAUNCH) return false;
            updateLog.info('install launch suppressed by the test seam', { file });
            return true;
          },
          // FLUSH, before anything can replace this process. `setUpdatePrefs`
          // debounces by 500ms, and the pending version is the whole handshake:
          // relying on some other subsystem's close handler to get it to disk
          // would make the feature's core deliverable depend on an unrelated
          // refactor never happening.
          flush: () => workspace.save(),
          launch: (f) => launchInstaller(f, { updateDir }),
          quit: () => {
            quitConfirmed = true;
            app.quit();
          },
        }),
    });
    // Stale installers are ~120 MB each. Nothing can be downloading yet — this
    // runs before the first window — so the sweep is unconditional.
    void installer
      .sweep()
      .catch((err: unknown) => log.app.warn('the installer sweep failed', { error: errorText(err) }));
    const updates = new UpdateService({
      currentVersion: app.getVersion(),
      getPrefs: () => workspace.getUpdatePrefs(),
      setPrefs: (patch) => workspace.setUpdatePrefs(patch),
      // `currentWindow` is reassigned on macOS re-activate, so this reads it
      // fresh — the convention every other push in this file follows.
      push: (status) => pushToRenderer?.(currentWindow, 'update:status', status),
      log: updateLog,
      // Dev/test only. A packaged build has no environment variable that can
      // move its update feed (the P2-E15-10 rule for SWITCHBOARD_BIND_GIVEUP_MS).
      feedOverride,
      // #856 — the check half. Without this the service resolved
      // `DEFAULT_TOKEN_SOURCES` (`gh` alone) and a pasted token was invisible.
      tokenSources: updateTokenSources,
      installBusy: () => installer.busy(),
    });
    updates.start();
    // #719 — the app pegs the owner's laptop, has done so four times, and has
    // been captured zero times: it happens on a machine we cannot reproduce on,
    // and while it happens the mouse barely moves, so "look at Task Manager"
    // asks the impossible of the one person present. This writes a per-process
    // CPU line every minute so the next occurrence names its own burner with no
    // user action at all.
    //
    // `percentCPUUsage` is a share of the WHOLE MACHINE (measured — probe 719),
    // so the service converts to cores' worth; `cores` goes on every line so the
    // laptop's numbers and this desktop's can be read against each other.
    const processCensus = new ProcessCensus({ log: createLogger(sink, 'cpu') });
    // E21 tier 1 (#923). A blocked MAIN process makes every window feel
    // sluggish at once, which is a different symptom from a slow renderer and
    // has to be told apart from it — the renderer can only ever report on
    // itself. It rides the heartbeat below rather than owning a timer.
    const eventLoop = new EventLoopDelay();
    eventLoop.start();
    const perfCapture = new PerfCapture({
      dir: app.getPath('userData'),
      version: app.getVersion(),
      log: createLogger(sink, 'perf'),
    });
    perfCapture.setEnabled(workspace.getPerfCapture());
    const cpuHeartbeat = new CpuHeartbeat({
      getMetrics: () =>
        app.getAppMetrics().map((m) => {
          // A plain `?? 0` would admit NaN, and ONE NaN poisons the whole line:
          // the total becomes NaN, JSON.stringify writes it as null, and every
          // comparison against NaN is false — so the busiest minute of the run
          // would be recorded as a quiet one.
          const pct = m.cpu.percentCPUUsage;
          // Working set, guarded the same way and for the same reason (#1031):
          // Electron types `memory` as always present, but a metrics entry for a
          // process that exited between the call and the read has been seen to
          // carry less than the type promises, and one NaN here would poison the
          // app-wide total exactly as one NaN percentage would.
          const ws = m.memory?.workingSetSize;
          return {
            pid: m.pid,
            type: m.type,
            name: m.name,
            percent: Number.isFinite(pct) ? pct : 0,
            ...(typeof ws === 'number' && Number.isFinite(ws) ? { workingSetKb: ws } : {}),
          };
        }),
      log: createLogger(sink, 'cpu'),
      coreCount: os.cpus().length,
      // #1031. Monotonic, so a stall and a suspended machine stop reading the
      // same — `mono`'s docblock has the argument. `performance.now()` in main is
      // Node's, which is monotonic from process start.
      mono: () => performance.now(),
      // #1031. Seconds since the last user input: the field that says whether a
      // lag reading is a slowdown anyone experienced or a quiet machine's
      // arithmetic. Fail-open — a throw here must cost the field, not the beat,
      // and `CpuHeartbeat` already treats it that way.
      idleSec: () => powerMonitor.getSystemIdleTime(),
      // Load, beside the burn. "2 cores' worth" cannot be read without knowing
      // whether the app was hosting twelve sessions or none at the time.
      counters: () => ({
        windows: BrowserWindow.getAllWindows().length,
        // No `ptys` counter since #952: there is one transport, and a column
        // that is structurally always 0 in a capture the owner is asked to read
        // is worse than no column. `streams` is the session count now.
        streams: streams.list().length,
        // #719, 2026-09-22: 122 `node.exe` sat on the laptop at idle and nobody
        // could say whose they were. `children` is what WE have running, by
        // who started it. The whole machine's count is a line of its own, and
        // only when there is a reason for one (issue 2448, `process-census.ts`).
        children: liveChildren(),
        // Issue 2376: `children.git` is one look a minute. This is the whole
        // minute, and what starting them cost the main thread.
        git: takeGitStarts(),
        // E21 (#923). The heartbeat already wakes once a minute and already
        // writes one line; adding a second timer to report on SCHEDULING would
        // be a diagnostic that costs a wakeup to say the machine is busy.
        // Reading resets the window, so each line describes its own minute —
        // which is the only shape that can show a burst.
        ...(loopFields() ?? {}),
      }),
      onSlow: () => processCensus.noteSlow(),
    });
    /**
     * Read main's event-loop delay for the heartbeat, and copy it into the
     * capture file on the way past. One read, two consumers: reading twice
     * would reset the histogram under the other one.
     */
    function loopFields(): Record<string, number> | null {
      const fields = eventLoop.fields();
      const latest = eventLoop.latest();
      if (latest) perfCapture.recordLoop(latest);
      return fields as unknown as Record<string, number> | null;
    }
    cpuHeartbeat.start();
    // The lag gauge cannot tell a SUSPENDED machine from a WEDGED one — both
    // look like "no timer fired for hours" — so the OS is asked rather than
    // guessed. Without this, every morning on a laptop writes one warn line
    // claiming the app hung all night, and the laptop is the only machine that
    // has ever shown #719.
    powerMonitor.on('resume', () => cpuHeartbeat.clockJumped());
    // ── E21's capture channel (#923) ──────────────────────────────────────
    //
    // `on`, not `handle`: a flush is fire-and-forget. Making the renderer await
    // main's acknowledgement would put an IPC round trip on the process we are
    // trying to time, which is the failure this whole item exists to avoid.
    broker.on('perf:record', (_e, batch: PerfBatch) => {
      perfCapture.record(batch);
    });
    broker.handle('perf:mainStats', () => eventLoop.latest());
    broker.handle('perf:hasCapture', () => fs.existsSync(perfCapture.path()));
    broker.handle('perf:reveal', () => {
      // The file is the deliverable of E21-02 — he has to be able to find it to
      // attach it. Nothing to reveal until the switch has been on at least once.
      if (!fs.existsSync(perfCapture.path())) return false;
      shell.showItemInFolder(perfCapture.path());
      return true;
    });
    // ── Settings → Advanced → Testing (#1331) ─────────────────────────────
    // Which screen this project's own e2e windows open on, and whether they
    // take focus (#1335). Main owns the file; the renderer names a screen or a
    // yes/no. The push half is `testDisplay:changed`, sent from the display
    // listeners above.
    registerTestDisplayIpc({ broker, snapshot: () => snapshotScreens(screen) });
    broker.handle('update:check', (_e, opts: { manual?: boolean } = {}) =>
      // `push: false` — this caller gets the answer as the return value, and
      // pushing as well would open the dialog twice.
      updates.check(opts?.manual === true, { push: false })
    );
    // ── the install (E19-04) ─────────────────────────────────────────────
    //
    // No arguments: main installs the release IT found. The renderer asking
    // "install this URL" would be the renderer choosing what gets executed, and
    // the whole capability is built the other way round.
    broker.handle('update:install', async (): Promise<UpdateInstallStatus> => {
      const offered = updates.lastResult();
      // The renderer's dialog is showing something main no longer believes — a
      // window left open across a release being withdrawn (#315). Answer
      // honestly, and with the RIGHT reason: `no-offer` says the offer is gone,
      // where the `no-asset` this used to return blamed the release's files.
      const decision = resolveOffer(offered);
      if (!decision.ok) {
        updateLog.warn('an install was requested with no release on offer', {
          // The distinction the UI does not carry, kept where it is useful.
          state: offered?.state ?? 'never-checked',
          reason: offered?.reason,
        });
        return decision.status;
      }
      return installer.install(decision.offer);
    });
    broker.handle('update:cancelInstall', () => {
      installer.cancel();
    });
    broker.handle('update:handshake', () => {
      // ONE-SHOT. A second window (macOS re-activate, a reopened popout) is not
      // a second update, and being congratulated twice for one install reads as
      // a bug in the thing whose whole job is to be trustworthy about versions.
      const answer = handshake;
      handshake = null;
      return answer;
    });
    broker.handle('update:getPrefs', () => workspace.getUpdatePrefs());
    type UpdatePrefsPatch = { autoCheck?: boolean; betaChannel?: boolean; skippedVersion?: string };
    broker.handle('update:setPrefs', (_e, p: UpdatePrefsPatch) => {
      // Narrowed by hand rather than passed through: `lastCheck` is the
      // service's own bookkeeping and must not be settable from the renderer.
      if (typeof p?.autoCheck === 'boolean') workspace.setUpdatePrefs({ autoCheck: p.autoCheck });
      // #1380. Only a real CHANGE resets the service: re-saying the same value
      // must not throw away an offer the user is looking at.
      if (typeof p?.betaChannel === 'boolean') {
        const was = workspace.getUpdatePrefs().betaChannel === true;
        workspace.setUpdatePrefs({ betaChannel: p.betaChannel });
        if (was !== p.betaChannel) {
          updates.channelChanged();
          updateLog.info('beta channel switched', { on: p.betaChannel });
        }
      }
      if (typeof p?.skippedVersion === 'string') updates.skip(p.skippedVersion);
      return workspace.getUpdatePrefs();
    });
    // ── provider service health (P2-E14-07) ──────────────────────────────
    //
    // A mounting window asks once; everything after that arrives on
    // `health:status`. `start()` polls immediately, so the first answer is on
    // its way before the window has finished asking.
    broker.handle('health:get', () => health.current());
    broker.handle('health:getPrefs', () => workspace.getServiceHealthPrefs());
    broker.handle('health:setPrefs', (_e, p: { poll?: boolean }) => {
      if (typeof p?.poll === 'boolean') {
        workspace.setServiceHealthPrefs({ poll: p.poll });
        // start or stop the timer to match — turning it off must actually stop
        // the traffic, not just grey out a checkbox
        health.prefsChanged();
      }
      return workspace.getServiceHealthPrefs();
    });
    health.start();
    broker.handle('update:openExternal', (_e, url: string) => {
      // The strings that reach here came out of a release body we rendered, so
      // the allowlist is tight and lives next to the checker (§5.29).
      if (!isAllowedReleaseUrl(url)) {
        log.app.warn('refused to open a link from the update dialog', { url: String(url).slice(0, 200) });
        return false;
      }
      // `openExternal` REJECTS when the OS has no handler for the scheme. An
      // unhandled rejection in main is an "A JavaScript error occurred" modal
      // — the exact opposite of fail-open, from a button whose worst case
      // should be "nothing happened".
      void shell
        .openExternal(url)
        .catch((err: unknown) => log.app.warn('could not open the release page', { error: errorText(err) }));
      return true;
    });

    // own the menu BEFORE the first window: Electron's default one registers
    // Ctrl+W (closes the window and every session in it) and Ctrl+R (reloads
    // the renderer mid-session) in the browser process, ahead of the
    // renderer's command registry (E9-01)
    Menu.setApplicationMenu(
      Menu.buildFromTemplate(
        buildMenuTemplate(process.platform, {
          // A menu click has no return path to the caller, so this one PUSHES
          // — and swallows its own failure: `push` reaches `webContents.send`,
          // which throws if the window died between the click and the answer,
          // and an unhandled rejection in main is an error modal.
          // File > Open File… (#569) rides the ACCELERATOR CHANNEL, which
          // already exists to do exactly this: carry a command id from the
          // browser process to the renderer, which runs it from the registry
          // (#90). So the menu item and the palette entry are the same command
          // — one dialog, one read-scope grant, one placement rule — rather
          // than a second copy of the sequence living up here.
          openFile: (from) => {
            // THROUGH THE SAME GATE THE CHORDS USE, not around it (#569 review).
            // `deliver` refuses until the renderer has actually subscribed
            // (`acceleratorReadyFor`), which is a real window: one exists before
            // its renderer mounts, and `did-start-loading` resets the flag on
            // every reload. Pushing directly skipped that check, so a click
            // during startup landed nowhere and said nothing.
            //
            // `fromPopout` is computed from the window Electron reports, not
            // assumed: the application menu is SHARED with popped-out session
            // windows, so File > Open File… exists in them too, and a click
            // there must not open a viewer in a main window nobody is looking
            // at.
            const fromPopout = !!from && from !== currentWindow;
            if (!acceleratorDeps(fromPopout).deliver('view.openFile')) {
              // Not a crash and not silence: a menu item that did nothing is
              // exactly what someone greps for afterwards.
              log.app.warn('menu open-file could not reach the renderer', { fromPopout });
            }
          },
          // File > Settings… (#908): `openFile`'s path. Settings lives in the
          // MAIN renderer (a popout runs no app code of its own), so it always
          // opens there; `fromPopout` only decides whether that window is
          // brought forward, as the palette's Settings… does.
          settings: (from) => {
            const fromPopout = !!from && from !== currentWindow;
            if (!acceleratorDeps(fromPopout).deliver('view.settings')) {
              log.app.warn('menu settings could not reach the renderer', { fromPopout });
            }
          },
          checkForUpdates: () =>
            void updates
              .check(true, { push: true })
              .catch((err: unknown) =>
                log.app.warn('menu update check failed', { error: errorText(err) })
              ),
          // Help ▸ Report a problem… (#815). THROUGH THE COMMAND REGISTRY, for
          // `openFile`'s reason: the dialog belongs to the renderer, and a menu
          // item that opened its own would be a second path to one action.
          // `fromPopout: false` — the click came from the application menu,
          // which belongs to the main window.
          reportProblem: () => {
            if (!acceleratorDeps(false).deliver('app.reportProblem')) {
              log.app.warn('menu report-problem could not reach the renderer');
            }
          },
          // Help ▸ User manual. The line above, for its reason — the viewer is
          // the renderer's, and `fs:manual` is what grants the folder.
          userManual: () => {
            if (!acceleratorDeps(false).deliver('app.userManual')) {
              log.app.warn('menu user-manual could not reach the renderer');
            }
          },
          ...(workspace.upgradeSummary()
            ? {
                whatChanged: () => {
                  if (!acceleratorDeps(false).deliver('app.whatChanged')) {
                    log.app.warn('menu what-changed could not reach the renderer');
                  }
                },
              }
            : {}),
          // Help ▸ Feature request… (#1008). The line above, for its reason.
          featureRequest: () => {
            if (!acceleratorDeps(false).deliver('app.featureRequest')) {
              log.app.warn('menu feature-request could not reach the renderer');
            }
          },
        })
      )
    );
    snapshotPopoutBoxes(); // before the renderer can rewrite the layout (#86)
    createWindow(); // sets currentWindow; IPC/notifier read it via closure
    firstWindowMade = true;
    const feed = new EventFeed();
    feed.setWakeupProbe((sessionId) => streamWakeups.dueAt(sessionId));
    // …and the feed does not drop a demand main is still holding (#1258):
    // the same question, asked a second time on purpose. See `EventFeed.ingest`.
    feed.setHeldRequestProbe((sessionId) => streamPermissions.holdsRequestFor(sessionId));
    streamPermissions.onPermissionResolved(() => feed.releaseHeld());
    // "<session> has hit the same failure 8 times" (#1668): read from the Feed
    // blocks main already builds; files one quiet row, never touches a session
    wireRepeatedFailure({
      feed,
      sources: [streamFeed, transcripts],
      manager,
      setting: {
        get: () => workspace.getRepeatedFailure(),
        set: (next) => workspace.setRepeatedFailure(next),
      },
      broker,
      log: createLogger(sink, 'events'),
    });

    // ── the notification rules engine (P2-E14-03, §5.9) ──────────────────
    //
    // Assembled here because this is the only file allowed to touch
    // `Notification`; everything above it (`events/rules.ts`,
    // `events/rules-engine.ts`) is pure and testable without electron.
    const rulesLog = createLogger(sink, 'rules');

    // ── P2-E14-04: the toast can ANSWER, not just announce ────────────────
    //
    // Late-bound onto `sessionIpc` exactly like `cardIdForLive` below, for the
    // same reason: the toast's decision must be the app's ONE decision path
    // (`sessions/ipc.ts`), and that closure does not exist until
    // `registerSessionIpc` returns a few dozen lines further down. Nothing can
    // ask before then — a toast needs a permission, a permission needs a
    // session, and no session exists yet.
    let sessionIpcRef: SessionIpcHandle | null = null;
    const permissionToasts = new PermissionToasts({
      decide: (requestId, decision) =>
        sessionIpcRef?.decidePermission(requestId, decision) ?? false,
      reveal: (cardId) => {
        // Raise the window FIRST (the same helper a second launch uses, which
        // is the one place that knows restore-then-show-then-focus is three
        // different fixes), then tell the renderer which card to land on.
        focusRunningWindow(currentWindow);
        if (cardId) broker.send(currentWindow, 'sessions:revealCard', { cardId });
      },
      log: rulesLog,
    });
    // A verdict from ANY surface — the approval bar, "Needs you" in the Sessions
    // list, the batch band, a session teardown releasing its holds, or the
    // toast itself — withdraws the toast. ONE router since #952: it used to be
    // subscribed on both, because a permission rode whichever transport its
    // session was on and the toast could not tell. There is one transport, so
    // there is one place a verdict can come from.
    streamPermissions.onPermissionResolved((requestId) =>
      permissionToasts.withdraw(requestId)
    );
    // #675: a press in the Action Center, after the toast left the screen,
    // arrives HERE (COM, through the activator CLSID above) and nowhere else.
    // Electron also reports presses on live toasts here; `activated` and the
    // `isLive` guards on the toast's own events make one press one verdict.
    if (process.platform === 'win32') {
      try {
        Notification.handleActivation((details) => permissionToasts.activated(details));
      } catch (err) {
        rulesLog.warn('could not listen for Action Center presses', { error: errorText(err) });
      }
      // ...and the Start-menu shortcut has to name that CLSID, which the
      // installer cannot write. An installed build only: a dev run has no
      // shortcut of its own, and must not touch the installed app's.
      if (app.isPackaged) {
        const outcome = stampToastActivator(
          {
            read: (file) => shell.readShortcutLink(file),
            // the link's OWN fields go back with ours: `target` is required by the
            // type, and an empty one is not guaranteed to mean 'leave it'
            update: (file, fields, link) => shell.writeShortcutLink(file, 'update', { ...link, ...fields }),
          },
          startMenuShortcutPath(app.getPath('appData'), START_MENU_SHORTCUT_NAME),
          toastActivatorClsid,
          APP_USER_MODEL_ID
        );
        rulesLog.info('toast activator on the Start-menu shortcut', { outcome });
      }
    }

    const ruleActions = new RuleActionRegistry(rulesLog);
    ruleActions.register(ACTION_OS_TOAST, (action, ctx) => {
      // P2-E14-04. The request this toast is about, if it is about one at all.
      // Resolved at SHOW TIME rather than carried on the rule, because whether a
      // permission is still held is a fact about right now: between the event
      // and the toast the bar may already have answered it, and a toast
      // offering Allow for a question nobody is holding is worse than no toast.
      //
      // The rule can opt OUT (`buttons: false`) and nothing else about the
      // payload changes — deliberately not opt-in, because the payload is also
      // the dedup key (`plannedActions`), and a default rule that carried
      // `buttons` while a user's hand-written toast rule did not would produce
      // TWO toasts for one permission. Opt-out also happens to be the right
      // default: there is no sane rule that says "tell me, but do not let me
      // answer".
      const wantsRequest = ctx.event.kind === 'needs-permission' && action.buttons !== false;
      const heldRequest = (): PermissionRequest | null =>
        wantsRequest ? (sessionIpcRef?.pendingPermissionFor(ctx.event.sessionId) ?? null) : null;

      const emit = (req: PermissionRequest | null): void => {
      // Whether the OS can display a notification at all is an ENVIRONMENT
      // fact, not a decision this rule made: a Linux box with no notification
      // daemon (a CI container, say) reports `false` here forever. So the two
      // facts are logged separately — the rule fired, and this is whether the
      // desktop took it. A silent early return was the one outcome that could
      // not be debugged, and "why didn't it pop?" is a real support question.
      const shown = Notification.isSupported();
      // THE TEXT AND THE BUTTONS COME FROM THE SAME REQUEST (issue 2397), and
      // not the text from `ctx.body`: that was made when the rule fired, which is
      // before a request is registered (see the end of this handler) and can be
      // before the one ahead of it was answered. An Allow under those words
      // would allow something they do not say.
      const says = req ? permissionToastText(req, i18n.t) : null;
      const buttons = says && toastActionsSupported(process.platform) ? says.buttons : [];
      let muted = false;
      if (shown) {
        const toast = new Notification({
          // the Windows Tag an Action Center press names us by (#675)
          ...(req ? { id: toastTag(req.requestId) } : {}),
          title: ctx.title,
          body: says?.body ?? ctx.body,
          silent: true, // the Notifier's beep is the sound cue
          // Labels resolved per toast, never hoisted to a module constant
          // (#471): they have to be in the language the user is in NOW, and
          // anything computed once at boot would still be saying "Allow" after
          // they switched.
          ...(buttons.length > 0 ? { actions: toastButtonActions(buttons, i18n.t) } : {}),
        });
        // A toast the desktop refused is not a toast: without this line the
        // failure is invisible, and "it worked yesterday" has nowhere to look.
        toast.on('failed', (_e, error) =>
          rulesLog.warn('the desktop refused an OS toast', { ruleId: ctx.rule.id, error })
        );
        if (req) {
          const requestId = req.requestId;
          // `details.actionIndex` rather than the positional argument, which
          // electron.d.ts marks deprecated.
          if (buttons.length > 0) {
            // ...unless the COM report of the same press got there first (#675)
            toast.on('action', (details) => permissionToasts.pressed(requestId, details.actionIndex));
          }
          // Clicking the BODY is a shortcut, never a verdict — wired on every
          // platform, because it is the whole gesture on Linux and the fallback
          // wherever the buttons do not render.
          toast.on('click', () => permissionToasts.clicked(requestId));
          // Deliberately NOT unhooked on `close`: a Windows toast that times
          // out fires `close` and then sits in the Action Center, where
          // `close()` still removes it. See `PermissionToasts.withdraw`.
          permissionToasts.track(requestId, toast, ctx.cardId ?? null, buttons);
        }
        // the one `show()` in main — muted under e2e, everything above still ran
        muted = showOsToast(toast, { muted: toastMuted }).muted;
      }
      // The e2e proof that a rule reached the toast action
      // (`e2e/rules.spec.ts`, `e2e/permission-toast.spec.ts`) — and the line to
      // grep after "why did/didn't it pop".
      rulesLog.info('os toast rule fired', {
        kind: ctx.event.kind,
        cardId: ctx.cardId ?? '',
        visibility: ctx.visibility,
        ruleId: ctx.rule.id,
        // `shown` is whether the DESKTOP can take a toast; `muted` is whether
        // the e2e mute kept this one off it (#1338). Both, so a muted run
        // still proves the platform half and says why nothing popped.
        shown,
        muted,
        // How many buttons went on it, which ones, and which request they
        // answer. Zero with a requestId present means this desktop cannot
        // carry buttons — the click path is what the user gets.
        buttons: buttons.length,
        offers: buttons.join(','),
        requestId: req?.requestId ?? '',
      });
      };

      // ⚠️ ONE TURN LATER WHEN THE JOIN WOULD BE EMPTY, AND THE ORDER IS THE
      // REASON (#952, found by porting `permission-toast.spec.ts` off the hook path).
      //
      // The pump applies the status event and THEN runs its engine-event
      // listeners (`session-manager.ts`): `streamStatusEvent` maps the
      // `permission-request` event (Claude's `can_use_tool`) to
      // `permission-held`, which walks the card to `needs-permission`, which fires
      // the rules — all before `StreamPermissions.ingest()` has registered the
      // request. So `pendingPermissionFor` answers null and the toast goes out with
      // no request attached: no Allow/Deny buttons, and a body click that cannot
      // raise the question. That is §5.9's safety half failing silently, and on the
      // deleted hook path it could not happen, because the hold was registered
      // before the notification that announced it.
      //
      // Deferring the RESOLUTION is the fix rather than reordering the pump.
      // `StreamPermissions` documents its dependence on `permission-held` having
      // been applied already — its plan-mode refusal and both deny branches END
      // that state, and if `apply` ran after them the badge would stick. So the
      // pump keeps its order and the toast stops reading too early.
      //
      // Deferred ONLY when the answer would be null, so the ordinary case is
      // unchanged and a permission answered before the toast is built still
      // produces a buttonless toast rather than a stale one.
      if (wantsRequest && !heldRequest()) setImmediate(() => emit(heldRequest()));
      else emit(heldRequest());
    });
    // ── the two channels that leave the machine (P2-E14-06, §5.9 + §5.29) ──
    //
    // Assembled here for the same reason the toast is: this file owns the
    // electron singletons. (The `safeStorage` half of that went up to the
    // credential store's new site in the update block — see #856.) Everything
    // hung off them — the store, the senders, the deciding — is plain
    // TypeScript that a unit test drives with a fake crypto and a fake `fetch`.
    //
    // Both actions are registered UNCONDITIONALLY, configured or not: an
    // unregistered type is logged as "this build has no handler for it" on
    // every event, which is a lie about the build. The handlers themselves
    // resolve to "not configured" in silence, which is the truth about the
    // machine.
    const pushLog = createLogger(sink, 'push');
    // `secretStore` is built up in the update block, not here — three
    // subsystems share the one instance and the update block runs first (#856).
    const pushActions = new PushActions({
      secrets: secretStore,
      getPrefs: () => workspace.getPushPrefs(),
      log: pushLog,
      userAgent: app.getVersion(),
    });
    ruleActions.register(ACTION_PUSH, pushActions.pushHandler);
    ruleActions.register(ACTION_WEBHOOK, pushActions.webhookHandler);
    // Help ▸ Report a problem… (#815). Registered HERE because it needs the
    // same `secretStore` the push credentials use — one store, one set of
    // rules about what may read it. `bundleDeps` is a thunk because uptime and
    // the log paths are read fresh for every report, not captured at startup.
    const reports = registerReportIpc({
      broker,
      log: createLogger(sink, 'report'),
      secrets: secretStore,
      bundleDeps: () => ({
        logsDir: logsDir(),
        userDataDir: app.getPath('userData'),
        outDir: app.getPath('userData'),
        version: app.getVersion(),
        identity: BUILD_IDENTITY,
        uptimeMs: Math.round(process.uptime() * 1000),
      }),
      programs: () => processCensus.forReport(),
    });
    reportsRef = reports;
    app.once('quit', () => reports.quitting());
    // Help ▸ Feature request… (#1008). Report-a-problem's twin minus the
    // evidence: no zip, no credential, no network call of ours — just the
    // user's words handed to their own mail client or browser, pre-filled,
    // waiting on a Send button we do not own.
    registerFeatureRequestIpc({ broker, log: createLogger(sink, 'feedback') });
    // ── the two channels that stay in the room (P2-E14-05a, §5.9 + §5.11) ──
    //
    // A cue that says WHICH card wants you, and a voice that says it out loud.
    // Both are drop-ins on the same seam as the four above: no rule field, no
    // change to the matcher. The noise itself happens in a renderer window —
    // main has no audio device, Chromium does (`events/audio-sink.ts`).
    //
    // `SWITCHBOARD_MUTE_AUDIO=1` makes the sink log instead of sounding, for
    // the e2e suite, which runs on the machine its owner is sitting at.
    // Non-packaged builds only — the same rule `SWITCHBOARD_BIND_GIVEUP_MS`
    // and the update feed follow, so a stray variable in a user's environment
    // can never silence the shipped app.
    const audioSink = createRendererAudioSink<{
      isDestroyed: () => boolean;
      isCrashed: () => boolean;
      win: BrowserWindow;
    }>({
      // The MAIN window only, and this is not an oversight. A dockview popout
      // (E8) loads `popout.html`, which ships no script of ours on purpose —
      // dockview adopts the group's DOM into it from the opener, so the JS that
      // would receive `audio:play` lives in the main window's realm and nowhere
      // else. Listing a popout here would make the sink answer "taken" for a
      // window that cannot play anything, which is worse than answering
      // "nobody took it": the latter beeps.
      windows: () => [
        currentWindow
          ? {
              isDestroyed: () => currentWindow!.isDestroyed(),
              // a renderer that died leaves this window object alive; see
              // `AudioWindow`. Read through a wrapper because `webContents`
              // itself throws once the window really is destroyed.
              isCrashed: () => currentWindow!.webContents.isCrashed(),
              win: currentWindow,
            }
          : null,
      ],
      send: (w, channel, payload) => broker.send(w.win, channel as 'audio:play', payload),
      muted: audioMuted(),
      log: rulesLog,
    });
    const soundActions = new SoundActions({
      sink: audioSink,
      soundFor: (cardId) => (cardId ? workspace.cardSound(cardId).id : DEFAULT_SOUND.id),
      // The beep the notifier stopped making while cues are on. Without it, an
      // event whose cue reached nobody would be completely silent.
      // muted (#1536): a muted sink never sends anything here, but a fallback
      // is exactly the path a later change could reach without the sink
      fallback: () => {
        if (!audioMuted()) shell.beep();
      },
      // The spoken announcement follows the language chip too (#471) — it would
      // otherwise be the only notification channel left in English.
      t: i18n.t,
      // #1206: the voice says the session's NAME (what its row in the list of
      // sessions says), and adds the task label only when two open sessions
      // share that name and the name alone would not say which.
      sessionNameFor: (liveId) =>
        sessionNameAmong(
          manager.list().map((s) => ({ id: s.id, title: s.identity.title })),
          liveId
        ),
      log: rulesLog,
    });
    ruleActions.register(ACTION_SOUND, soundActions.soundHandler);
    ruleActions.register(ACTION_SPEAK, soundActions.speakHandler);
    ruleActions.register(ACTION_NEEDS_YOU_SOUND, soundActions.needsYouHandler);
    // WHICH CARD IS IN FRONT (#1267), as the window last reported it: the
    // needs-you rule does not ring for the session the user is in. Only the
    // renderer knows which card that is (the active card in the main window,
    // or the open tab of a focused pop-out). Null until the first report, and
    // null is "no card is in front" — the side that rings rather than the side
    // that stays silent (P6). A report lost after an earlier one leaves the
    // card before in place, which costs that card the cue (it gets the plain
    // beep), never the sound; a reloaded window reports again as it mounts.
    let frontCard: string | null = null;
    broker.handle('notifications:setFrontCard', (_e, cardId: unknown) => {
      frontCard = typeof cardId === 'string' && cardId ? cardId.slice(0, 200) : null;
      // debug, not info: it moves on every tab change. The e2e turns the
      // `rules` subsystem on and waits for this line instead of a sleep.
      rulesLog.debug('front card reported', { cardId: frontCard ?? '' });
      return true;
    });
    // Assigned the moment `registerSessionIpc` returns, a few dozen lines
    // below; until then no session exists, so no event can ask.
    let cardIdForLive: (liveId: string) => string | null = () => null;
    let liveIdForCard: (cardId: string) => string | null = () => null;
    // P2-E7-06 x P2-E14-03 integration (train/2026-08-13): toast titles
    // prefer the card's task label over the session title — the label answers
    // WHAT is waiting, the title answers WHICH. Late-bound exactly like
    // cardIdForLive above; a suppressed auto label returns undefined here too.
    let labelForLive: (sessionId: string) => string | undefined = () => undefined;
    const rules = new RulesEngine({
      getRules: () => workspace.listRules(),
      // ── quiet hours (P2-E14-05b, §5.9) ──
      //
      // The window is read per event like the rules are, so editing it in the
      // dialog takes effect on the next event with nothing to restart. WHICH
      // channels it holds is not decided here — it is per action audience, in
      // `rules.ts` (`quietHolds`), where a table test can reach it.
      getQuietWindow: () => quietWindowOf(workspace.getNotificationPrefs()),
      now: clock,
      // Held events are written down for the missed-events digest (P2-E14-05c).
      // Bounded FIFO in the store; the engine only hands over the record.
      //
      // RECORDING WINS. The push that follows is for a digest already on screen
      // — a drawer open at 03:00 while the window holds another one — and it is
      // wrapped because #483's done-when is that digest breakage never blocks or
      // delays a live event. A dead renderer, a window mid-teardown, a
      // serialization fault: none of them may cost the record that is already
      // safely in the store.
      onSuppressed: (record) => {
        // The STORED row is what gets pushed, never the argument: the store can
        // refuse this record (unloadable, duplicate id) or keep a clamped copy,
        // and a renderer shown something the file does not hold would disagree
        // with `quietState.heldCount` until the next mount.
        const stored = workspace.recordSuppressed(record);
        if (!stored) return;
        try {
          pushToRenderer?.(currentWindow, 'notifications:suppressed', stored);
        } catch (err) {
          rulesLog.warn('suppressed push failed; the record is still held', {
            id: record.id,
            error: errorText(err),
          });
        }
      },
      // The built-ins are synthesized per event from the switches, push and
      // webhook included — so turning the phone on in the setup dialog takes
      // effect on the next event with nothing to persist and no rule to write.
      getDefaultRules: () => {
        const push = workspace.getPushPrefs();
        // `sounds` and `speak` ride in on the spread — they are notification
        // prefs, so flipping either chip changes the next event with nothing
        // persisted and no rule rewritten, exactly like the toast switch.
        return defaultRules({
          ...workspace.getNotificationPrefs(),
          push: push.push,
          webhook: push.webhook,
        });
      },
      cardIdFor: (liveId) => cardIdForLive(liveId),
      // Every window, not just the main one: a popped-out card (E8) is a
      // window the user can be looking at while the main one is minimized.
      //
      // "Focused" is the OS's answer (#1468), not Electron's `isFocused()`,
      // which a refused raise leaves saying true for a window behind another app.
      getVisibility: appVisibility,
      isInFront: (cardId) => cardId !== null && cardId === frontCard,
      titleFor: (e) =>
        labelForLive(e.sessionId) ??
        manager.get(e.sessionId)?.identity.title ??
        'switchboard.ai',
      // P2-E14-04: a permission toast NAMES what it would allow. "needs
      // permission" beside an Allow button asks the user to grant a tool call
      // they cannot see, which is the one thing an off-screen decision path may
      // not do — the promise is that answering from the toast is the same
      // decision they would have made at the bar (§5.9, P6). Every other kind
      // keeps the plain wording.
      //
      // Both halves speak the user's language since #471, and both reach
      // further than the desktop: `push.ts` and the webhook forward this body
      // verbatim, so the phone gets the same sentence in the same language.
      bodyFor: (e) => {
        if (e.kind === 'needs-permission') {
          const req = sessionIpcRef?.pendingPermissionFor(e.sessionId);
          if (req) return permissionToastText(req, i18n.t).body;
        }
        // a finished job is told by the PM session's own "done" (issue 2147):
        // the first line of its report says more than "finished"
        if (e.kind === 'done') {
          const cardId = cardIdForLive(e.sessionId);
          const said = cardId && pmSessions.reportWritten(cardId) ? reportLine(streamFeed.blocks(e.sessionId)) : undefined;
          if (said) return said;
        }
        return notificationBody(e.kind, i18n.t);
      },
      registry: ruleActions,
      log: rulesLog,
    });
    registerRulesIpc({
      broker,
      log: rulesLog,
      store: workspace,
      knownCard: (cardId) => workspace.listSessions().some((s) => s.id === cardId),
    });
    registerSoundIpc({
      broker,
      log: rulesLog,
      store: workspace,
      knownCard: (cardId) => workspace.listSessions().some((s) => s.id === cardId),
      onUnplayable: (channel) => soundActions.unplayable(channel),
    });
    // The digest's read half (P2-E14-05c) — the list `notifications:quietState`
    // only counts, and the review that empties it.
    registerDigestIpc({ broker, log: rulesLog, store: workspace });
    registerPushIpc({
      broker,
      log: pushLog,
      store: workspace,
      secrets: secretStore,
      actions: pushActions,
    });

    const notifier = new Notifier({
      getWindow: () => currentWindow,
      getPrefs: () => workspace.getNotificationPrefs(),
      // #1379: a refused focus() must not silence the taskbar flash
      isFront: (w) => foreground.isFront(w),
      rules,
      // The same `clock` the engine got: the beep and the rules deciding it is
      // a different time of day is the kind of bug nobody would think to look
      // for (P2-E14-05b).
      now: clock,
      // the e2e suite's mute switch reaches the beep too (#1536)
      muted: audioMuted(),
    });
    // #756: which of our windows held the foreground a moment before a session
    // called. Read HERE, at event time, and never at raise time — see
    // `FrontAtEvent` for the measured reason (a refused focus() makes
    // `isFocused()` lie, and the in-app jump can issue one for a popout).
    const frontAtEvent = new FrontAtEvent();
    // A turn that ends with a background job still running is not announced
    // as finished (#1764): the window calls it "background", and the CLI's own
    // wake turn, when the job ends, is what gets announced. See the class for
    // the one fallback (a job whose end starts no turn). A held row that is
    // released is filed again, so it comes back through the listener below.
    const backgroundDone = new BackgroundDoneHold({
      inBackground: (sessionId) => streamBackground.tasksFor(sessionId).length > 0,
      statusOf: (sessionId) => manager.get(sessionId)?.status,
      refile: (sessionId) => feed.refileDone(sessionId) !== null,
      log: rulesLog,
    });
    streamBackground.onChange((sessionId, tasks) => backgroundDone.backgroundChanged(sessionId, tasks.length));
    manager.onEngineEvent((sessionId, ev) => backgroundDone.engineEvent(sessionId, ev));
    manager.onStatusChange((c) => backgroundDone.statusChanged(c.sessionId, c.to));
    manager.onSessionExit((e) => backgroundDone.forget(e.sessionId));
    app.once('will-quit', () => backgroundDone.dispose());
    // Keep the computer awake while a session works, and one battery warning
    // per discharge (#1670). The rules and the wiring are `power/`; the
    // blocker is always released on quit.
    const keepAwake = wireKeepAwake({
      manager,
      background: streamBackground,
      powerMonitor,
      powerSaveBlocker,
      setting: { on: () => workspace.getKeepAwake(), setOn: (on) => workspace.setKeepAwake(on) },
      notificationPrefs: () => workspace.getNotificationPrefs(),
      showToast: (title, body) => void showOsToast(new Notification({ title, body }), { muted: toastMuted }),
      t: i18n.t,
      push: (state) => pushToRenderer?.(currentWindow, 'power:keepAwakeChanged', state),
      broker,
      env: process.env,
      packaged: app.isPackaged,
      log: createLogger(sink, 'power'),
    });
    app.once('will-quit', () => keepAwake.dispose());
    feed.onEvent((e) => {
      if (e && RAISE_EVENT_KINDS.includes(e.kind)) {
        const card = cardIdForLive(e.sessionId);
        if (card) {
          const frontId = foreground.frontWindowId(() => BrowserWindow.getFocusedWindow()?.id ?? null);
          frontAtEvent.note(card, frontId, Date.now());
        }
      }
      // null = pure removal, nothing to announce
      if (e && !backgroundDone.offer(e)) notifier.handle(e);
    });
    // The OS half of §5.8's focus-stealing policy (#756). The renderer asks,
    // once its own resolution of the session's policy has said "this one may
    // take you there" (`raisesHostWindow`); main applies the gates only it can
    // know and does the raise. `groupId` names a popout MAIN made (#531's rule,
    // as `app:raisePopout`): a renderer-supplied id selects one of our windows
    // or nothing. Absent = the main window.
    const raiseLog = createLogger(sink, 'attention');
    const raiseReach = (w: BrowserWindow, which: 'main' | 'popout'): string | null => {
      if (which === 'main' && !mainWindowShown) return 'not shown yet';
      // mid-hotplug the #864 restore is about to place it; a raise now would
      // show it wherever the OS dropped it
      if (displaySettling) return 'displays are settling';
      // hidden for 150 ms by another window's swoop, not by the person (#1468):
      // read as hidden it would get no raise and no flash
      if (isSteppedAside(w)) return null;
      try {
        return unreachableReason(w, [], workAreas(), {
          minimizedIsReachable: MINIMIZED_IS_REACHABLE,
          appHiddenByUser: process.platform === 'darwin' && app.isHidden(),
        });
      } catch {
        return 'could not be checked';
      }
    };
    // The "N need you" count on the app icon (#1605): the window counts and
    // draws, this sets it. Logged only when what was done changes, so a busy
    // afternoon is not a log line per approval.
    const badgeLog = createLogger(sink, 'badge');
    let lastBadge = '';
    broker.handle('app:setAttentionBadge', (_e, raw: unknown): boolean => {
      const parsed = parseBadgeRequest(raw);
      if (!parsed.ok) {
        badgeLog.warn(`app:setAttentionBadge refused: ${parsed.reason}`);
        return false;
      }
      try {
        const did = applyBadge(
          {
            platform: process.platform,
            window: () => currentWindow,
            image: (url) => nativeImage.createFromDataURL(url),
            setBadgeCount: (n) => app.setBadgeCount(n),
          },
          parsed.req
        );
        if (did !== lastBadge) badgeLog.info('attention badge', { did, count: parsed.req.count });
        lastBadge = did;
        return did !== 'no-window' && did !== 'no-picture';
      } catch (err) {
        badgeLog.warn('attention badge failed', { error: errorText(err) });
        return false;
      }
    });
    // "Open folder in editor" (#1608): the choice lives here, the folder is
    // the card's own, and the editor is spawned with no shell.
    const editorLog = createLogger(sink, 'editor');
    broker.handle('editor:get', () => {
      const env = realEditorEnv();
      const pref = workspace.getEditor();
      return { ...pref, installed: detectEditors(env), resolved: resolveEditor(pref, env) };
    });
    // The window picks a CHOICE, never a program (review, #1608): a path it
    // sent would let a compromised window name anything on disk, including a
    // file the agent just wrote, as the "editor". `custom` keeps the program
    // already stored, which only `editor:pickCustom` (main's own dialog, the
    // user's own click) can set.
    broker.handle('editor:set', (_e, raw: unknown): boolean => {
      const { choice } = editorPrefOf(raw);
      const now = workspace.getEditor();
      workspace.setEditor(choice === 'custom' ? { choice, customPath: now.customPath } : { choice });
      editorLog.info('editor chosen', { choice });
      return true;
    });
    broker.handle('editor:pickCustom', async (): Promise<boolean> => {
      const win = currentWindow && !currentWindow.isDestroyed() ? currentWindow : undefined;
      const opts: Electron.OpenDialogOptions = {
        properties: ['openFile'],
        ...(process.platform === 'win32' ? { filters: [{ name: 'Programs', extensions: ['exe'] }] } : {}),
      };
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts);
      const picked = r.canceled ? undefined : r.filePaths[0];
      if (!picked || !customProgramOk(picked, realEditorEnv())) {
        if (picked) editorLog.warn('editor:pickCustom refused: not a program', { file: path.basename(picked) });
        return false;
      }
      workspace.setEditor({ choice: 'custom', customPath: picked });
      editorLog.info('editor chosen', { choice: 'custom', program: path.basename(picked) });
      return true;
    });
    broker.handle('editor:openFolder', (_e, cardId: unknown): 'opened' | 'no-editor' | 'no-folder' => {
      const card = typeof cardId === 'string' ? workspace.listSessions().find((s) => s.id === cardId) : undefined;
      const folder = card?.identity.folder;
      if (!folder || !fs.existsSync(folder)) {
        editorLog.warn('editor:openFolder refused: no folder', { cardId: String(cardId).slice(0, 80) });
        return 'no-folder';
      }
      const program = resolveEditor(workspace.getEditor(), realEditorEnv());
      if (!program) {
        editorLog.warn('editor:openFolder: no editor found', { choice: workspace.getEditor().choice });
        return 'no-editor';
      }
      launchEditor(program, folder, (err) => editorLog.warn('editor failed to start', { program, error: errorText(err) }));
      editorLog.info('folder opened in editor', { program: path.basename(program) });
      return 'opened';
    });
    // One file from the Explorer, in the same editor (E43 step 8). The path is the
    // window's, so it is held to the read scope, and the REAL path is what is opened.
    broker.handle('editor:openFile', (_e, target: unknown): 'opened' | 'no-editor' | 'no-file' => {
      const at = readScope.resolve(target);
      const isFile = at.ok && fs.statSync(at.path, { throwIfNoEntry: false })?.isFile() === true;
      if (!at.ok || !isFile) {
        editorLog.warn(`editor:openFile refused: ${at.ok ? 'not-a-file' : at.reason}`, {
          path: String(target).slice(0, 200),
        });
        return 'no-file';
      }
      const program = resolveEditor(workspace.getEditor(), realEditorEnv());
      if (!program) {
        editorLog.warn('editor:openFile: no editor found', { choice: workspace.getEditor().choice });
        return 'no-editor';
      }
      launchEditor(program, at.path, (err) => editorLog.warn('editor failed to start', { program, error: errorText(err) }));
      editorLog.info('file opened in editor', { program: path.basename(program) });
      return 'opened';
    });
    broker.handle('app:attentionRaise', async (_e, req: unknown) => {
      const r = (req && typeof req === 'object' ? req : {}) as { groupId?: unknown; cardId?: unknown };
      const groupId = typeof r.groupId === 'string' && r.groupId ? r.groupId : null;
      const cardId = typeof r.cardId === 'string' && r.cardId ? r.cardId : undefined;
      const which = groupId ? 'popout' : 'main';
      const found = groupId ? popoutWindows.find((p) => p.groupId === groupId)?.win : currentWindow;
      const win = found && !found.isDestroyed() ? found : null;
      const prefs = workspace.getNotificationPrefs();
      const front = cardId ? frontAtEvent.frontFor(cardId, Date.now()) : undefined;
      const plan = planAttentionRaise({
        notificationsOn: prefs.enabled,
        inQuietHours: inQuietHours(prefs, clock()),
        hasWindow: win !== null,
        hadEvent: front !== undefined,
        unreachable: win ? raiseReach(win, which) : null,
        noActivate: noActivate(),
        wasFront: !!win && front?.windowId === win.id,
      });
      let rec: RaiseRecord;
      if (!plan.go) {
        rec = { outcome: plan.outcome, window: which, ...(plan.detail ? { detail: plan.detail } : {}) };
      } else {
        const done = await performAttentionRaise(win!, {
          // one of OUR windows in front: the plain raise between our own
          // windows (measured); another app in front: the swoop, with our
          // other windows stepped aside, without which it never wins (#1468)
          raise: (w) =>
            raiseForAttention(w, {
              appHasForeground: front?.windowId != null,
              // not if the person has come back to switchboard since the
              // event: the window they are typing in must not blink out
              others: foreground.appHasForeground()
                ? []
                : [currentWindow, ...popoutWindows.map((p) => p.win)].filter(
                    (o): o is BrowserWindow => o !== null
                  ),
              // a taskbar blink nobody has seen yet survives the step aside
              blinking: (o) => isFlashing(o),
            }),
          wait: (ms) => new Promise((res) => setTimeout(res, ms)),
          isFront: () => foreground.isFront(win!),
        });
        rec = { outcome: done.outcome, window: which, technique: done.technique };
      }
      logRaise(raiseLog, rec, cardId);
      // The e2e's window onto this (#756): Playwright cannot see OS focus move
      // between windows, so a spec reads what was REQUESTED and decided here.
      // Non-packaged builds only, the rule every test seam in this file follows.
      if (!app.isPackaged) {
        const g = globalThis as { __switchboardAttentionRaises?: RaiseRecord[] };
        (g.__switchboardAttentionRaises ??= []).push(rec);
      }
      return rec.outcome;
    });
    // The needs-you cue's one repeat, a minute before a held approval's
    // deadline (#1267). This decides WHEN only: at that moment the rule is
    // asked again, for its own action and nothing else, so a session the user
    // has since gone to, an app they have since left, or a cue they have since
    // switched off all stay silent. The master switch is checked here because
    // it sits above the engine (`Notifier`), and this path does not go through
    // the notifier.
    //
    // The lead is a test seam in non-packaged builds only, the rule
    // `SWITCHBOARD_BIND_GIVEUP_MS` follows: the real hold is five minutes,
    // which no e2e should sit through.
    const needsYouReminder = new NeedsYouReminder({
      leadMs: app.isPackaged ? undefined : positiveMs(process.env.SWITCHBOARD_NEEDS_YOU_LEAD_MS),
      remind: (sessionId) => {
        if (!workspace.getNotificationPrefs().enabled) return;
        rules.fire(
          { id: 0, sessionId, kind: 'needs-permission', at: new Date().toISOString() },
          { only: [ACTION_NEEDS_YOU_SOUND], reason: 'reminder' }
        );
      },
      log: rulesLog,
    });
    streamPermissions.onPermissionRequest((r) => needsYouReminder.requested(r));
    streamPermissions.onPermissionResolved((requestId) => needsYouReminder.resolved(requestId));
    app.once('will-quit', () => needsYouReminder.dispose());
    // Every registered AI checks itself (#1288); the answer the banner and the
    // status-bar version read is the DEFAULT provider's, so with Claude alone
    // registered this is exactly the check it always was.
    broker.handle('preflight:check', () =>
      runPreflight(
        registry.list('provider-adapter').map((a) => ({
          providerId: a.manifest.id,
          name: a.manifest.displayName,
          capabilities: a.capabilities,
        })),
        defaultProviderId(),
        (msg, meta) => log.app.warn(msg, meta)
      )
    );
    // `workerAis` is made below, and nothing asks before then
    registerAisIpc(broker, aiCatalog, (ai) => workerAis.offers(ai));
    busySessions = () =>
      manager
        .list()
        .filter((s) => ['working', 'needs-input', 'needs-permission'].includes(s.status))
        .map((s) => `• ${s.identity.title} (${s.status})`);

    // git handlers are scoped to KNOWN session folders (§5.29): a compromised
    // renderer must not turn these into an arbitrary-file-read primitive
    // A live session's folder — or the worktree its agent moved itself into
    // (#1616), which its Changes, history and diff views now read.
    const knownFolder = (folder: string): boolean => {
      const want = path.resolve(folder);
      if (manager.list().some((s) => path.resolve(s.identity.folder) === want)) return true;
      return workspace.listSessions().some((c) => !!c.workFolder && path.resolve(c.workFolder) === want);
    };
    const gitService = new GitService();
    // projects (E42, #1637): a repo's worktrees and their sessions. NOT scoped
    // to known session folders like the git handlers above: the Open project
    // dialog asks about a folder no session has yet. What it can learn is
    // limited to `rev-parse` and `worktree list` (paths and branch names), never
    // file contents, and the folder is one the user just picked.
    // Step 2 (#1506): worktree builds run here in main and report each step to
    // the window, which starts the session once one is ready.
    const projectLog = createLogger(sink, 'workspace');
    const worktreeRootDefault = defaultWorktreeRoot();
    let worktreeJobChanged: (job: WorktreeJob) => void = () => undefined;
    // ONE queue for every git step that writes `.git/worktrees/` (issue 1770):
    // a build's add and a finish's remove in one repository take turns
    const worktreeGitQueue = new RepoGitQueue();
    const worktreeJobs = new WorktreeJobs({
      queue: worktreeGitQueue,
      git: gitService,
      store: workspace,
      root: () => workspace.getProjectDefaults().worktreeRoot ?? worktreeRootDefault,
      log: projectLog,
      emit: (job) => {
        pushToRenderer?.(currentWindow, 'projects:jobChanged', job);
        // a worktree another session asked for (#1800): a failed build is news for it
        worktreeJobChanged(job);
      },
    });
    // Step 3 (#1638): finishing a worktree (update, PR via `gh`, local merge
    // without a remote, safe removal), every action re-checked against git.
    // the e2e seam (issue 1667): a stand-in that only lists PRs, unpackaged only
    const gh = fakeGhOf(process.env, app.isPackaged) ?? runGh;
    const worktreeFinisher = new WorktreeFinisher({
      queue: worktreeGitQueue,
      git: gitService,
      gh,
      store: workspace,
      // `pmSessions` is made below, and nothing asks before then
      ownBase: (folder) => pmSessions.baseOfFolder(folder),
      log: projectLog,
    });
    // the PMs of every project (issue 2352); `pmSessions` is made below, and nothing
    // here asks for it before then
    const projectPms = new ProjectPms({
      store: workspace,
      ais: pmAis,
      commonDir: (folder) => gitService.commonDir(folder, 5_000),
      worktrees: async (p) => {
        const list = await gitService.worktreeList(p.primaryPath, 5_000);
        return list ? list.filter((w) => !w.bare && !w.prunable).map((w) => w.path) : null;
      },
      isIdle: (cardId) => pmSessions.isIdle(cardId),
      isStarting: (cardId) => pmSessions.isStarting(cardId),
      dispatched: (cardId) => dispatchedIn(workspace.getUi(), cardId),
      changed: () => broker.send(currentWindow, 'sessions:cardsChanged', undefined),
      role: (cardId, on) => pmSessions.roleMoved(cardId, on),
      atWork: (cardId) => ['working', 'needs-input', 'needs-permission'].includes(liveNow(cardId)?.status ?? ''),
      restart: (cardId) => {
        if (liveNow(cardId) === null) return;
        sessionIpc.endForRestart(cardId);
        void cardWaker.wake(cardId, false);
      },
      // both made below, and nothing here asks for them before then
      copyJobs: (jobs, pmName) => jobs.forEach((job) => jobCopies.write(job, pmName)),
      closeForGood: (cardId) => sessionIpc.closeForGood(cardId),
      log: projectLog,
    });
    registerProjectIpc(workspace, gitService, broker, projectLog, {
      pms: projectPms,
      jobs: worktreeJobs,
      finisher: worktreeFinisher,
      defaultRoot: worktreeRootDefault,
      git: {
        root: (folder, ms) => gitService.root(folder, ms),
        branches: (folder, ms, setting) => gitService.branches(folder, ms, setting),
        isIgnored: (folder, rel, ms) => gitService.isIgnored(folder, rel, ms),
        status: (folder, ms) => gitService.status(folder, ms),
      },
      openInEditor: (folder) => {
        const program = resolveEditor(workspace.getEditor(), realEditorEnv());
        if (!program) return 'no-editor';
        launchEditor(program, folder, (err) =>
          projectLog.warn('editor failed to start', { program, error: errorText(err) })
        );
        projectLog.info('worktree opened in editor', { program: path.basename(program) });
        return 'opened';
      },
    });
    // the branch a mentioned session's folder is on, for its brief (#1092)
    const mentionGit = createMentionGitLookup((folder) => gitService.status(folder));
    const mentionTree = createMentionTreeLookup((folder) => gitService.root(folder, MENTION_GIT_BUDGET_MS));

    // ── the Session Bus (§5.4; #761 built the answers, #762 the channel, #763
    //    is the first wiring of either) ──────────────────────────────────────
    //
    // Both existed as tested modules with NO CALLER until this item. That was
    // deliberate rather than an oversight — a host with nothing attached to it
    // is untestable dead weight — and this is the item that gives them one.
    //
    // Built HERE, below `gitService`, purely because it needs it. Everything
    // else it wants (`manager`, `transcripts`, `stateDir`) has existed for
    // hundreds of lines.
    //
    // `list()` answers from SESSIONS, never cards — `summariesFrom` owns that
    // decision and the reasoning, and it lives in `sessions/queries.ts` rather
    // than here precisely because this file has no tests (#763 review: every
    // mutation of an inline mapping survived the suite).
    const busLog = createLogger(sink, 'bus');
    // #1365: the label on a non-Claude AI's replies in what a sibling reads —
    // the catalog's name for it (custom AIs included), else the adapter's own.
    // ONE function since #1419, handed to the AI label excerpt as well, so the
    // two readers of a conversation cannot name the same AI differently.
    const aiNameFor = (providerId: string): string | undefined =>
      aiCatalog.list().find((i) => i.providerId === providerId)?.entry.name ??
      registry.resolve('provider-adapter', providerId)?.manifest.displayName;
    // A named const since #765, because `SiblingDelivery` resolves session
    // references through the SAME instance the read tools use — so `@Beta`
    // means one session whether you are reading it or writing to it.
    /** every card, with what runs on it, and whether it is a finished worker session that sleeps (issue 2377) */
    const cardRows = (): (SleepRow & { oneAi: boolean })[] =>
      workspace.listSessions().map((c) => ({
        cardId: c.id,
        liveId: liveIdForCard(c.id),
        identity: c.identity,
        asleep: workerSleep.isAsleep(c.id),
        oneAi: saidWithOtherAi(c.aiSwitches),
      }));
    const sleepingTranscript = (cardId: string): string | null => {
      const s = workspace.listSessions().find((x) => x.id === cardId);
      if (!s || !workerSleep.isAsleep(cardId)) return null;
      const { folder, providerId } = s.identity;
      return idleTranscriptFor({ id: s.id, folder, providerId, ...(s.nativeSessionId ? { nativeSessionId: s.nativeSessionId } : {}) });
    };
    const sessionQueries = new SessionQueries({
      list: () => withSleeping(summariesFrom(manager), cardRows()),
      // The HOST's answer, not one re-derived inside the query module — the
      // same rule #432 established for `resume`. The watcher already resolved
      // this path from the provider's own declared root.
      transcriptFor: (sessionId) => transcripts.transcriptFile(sessionId) ?? sleepingTranscript(sessionId),
      // ...and the Feed for a session that has no file: an AI that keeps its
      // conversations to itself (issue 2347)
      feedOf: (sessionId) =>
        feedOf(sessionId, {
          transportOf: (id) => manager.get(id)?.transport,
          stream: streamFeed,
          terminal: transcripts,
          keepsFiles: (id) => {
            const session = manager.get(id);
            return !!session && !!registry.resolve('provider-adapter', session.identity.providerId)?.capabilities?.transcripts;
          },
        }),
      // `GitService.diff` was written for exactly this (#761), including the
      // `--no-ext-diff` hardening — which matters most here, because #764
      // points it at a folder another agent controls.
      git: gitService,
      aiNameFor,
      // Every card with the session running under it, or none (issue 2002).
      // Only `list_sessions` and `send_to_session` read card rows; a card
      // whose session ended before a restart has no live id left, so this is
      // the only way a message can still be addressed to it.
      cards: () => cardRows().map(({ asleep, ...c }) => (asleep ? { ...c, liveId: c.cardId } : c)),
    });
    // A PM goes on using the id it was given when it started a session. One that
    // slept has another by now (issue 2377).
    const busQueries: BusQueries = {
      listSessions: () => sessionQueries.listSessions(),
      listTargets: () => sessionQueries.listTargets(),
      sessionOutput: (ref, ...rest) => sessionQueries.sessionOutput(workerSleep.refOf(ref), ...rest),
      sessionDiff: (ref) => sessionQueries.sessionDiff(workerSleep.refOf(ref)),
      sessionContextFor: (ref, level) => sessionQueries.sessionContextFor(workerSleep.refOf(ref), level),
    };
    // `send_to_session`'s policy (P2-E11-05). Every dependency is a function
    // for the reason `sessions/delivery.ts` gives, and each one is the thing
    // the rest of the app already uses for the same job:
    //   * `cardIdForLive` is late-bound onto `sessionIpc` below, exactly as
    //     the rules engine uses it — no tool call can arrive before a session
    //     exists, and no session exists before `registerSessionIpc` has run.
    //   * `submit` is `SessionManager.submitPrompt`, the function the
    //     composer's Enter reaches through `sessions:submitPrompt` — so an
    //     automatic send is byte-for-byte a user's send, and a Terminal-mode
    //     session answers false and the message is held instead.
    //   * `push` goes to the MAIN window only; see `pushSiblingMessage`.
    const siblingDelivery = new SiblingDelivery({
      resolve: (ref) => sessionQueries.resolve(ref),
      // the target may be a card with no session running (issue 2002)
      resolveTarget: (ref) => sessionQueries.resolveTarget(workerSleep.refOf(ref)),
      cardIdFor: (liveId) => cardIdForLive(liveId),
      acceptsSiblings: (cardId) => workspace.cardAcceptsSiblings(cardId),
      // a session takes its starter's messages without a keypress (#1800)
      startedBy: (callerId, cardId) => startedSessions.owns(callerId, cardId),
      moreWork: (callerId, cardId) => startedSessions.moreWork(callerId, cardId),
      held: (cardId) => {
        const held = heldWorkers.held(cardId);
        return held && heldRefusal(held);
      },
      submit: (liveId, text) => {
        const sent = submitForApp(liveId, text);
        // a worker session on a job may have heard from its PM session (issue 2144)
        const cardId = sent ? cardIdForLive(liveId) : null;
        const session = siblingSenderId(text);
        if (cardId && session !== null) pmSessions.heard(cardId, { session });
        return sent;
      },
      push: (message) => pushSiblingMessage(broker, currentWindow, message),
      sleeper: { send: (cardId, from, text, waitMs) => workerSleep.send(cardId, from, text, waitMs) },
      log: busLog,
    });
    registerDeliveryIpc({
      broker,
      log: busLog,
      store: workspace,
      knownCard: (cardId) => workspace.listSessions().some((s) => s.id === cardId),
      delivery: siblingDelivery,
    });
    // The e2e seam (#765). Non-packaged builds only, like every other one. The
    // fake provider declares no `mcp` capability, so no bus child ever runs in
    // the e2e suite — and without this the only things a spec could drive are
    // the renderer half, while THIS FILE, which has no tests, holds every
    // dependency `SiblingDelivery` is given. The seam enters at `send`, one hop
    // below the pipe `check:bus` already proves, so everything from the
    // resolver to the composer and back is the production object graph.
    if (!app.isPackaged && process.env.SWITCHBOARD_E2E_SIBLING_SEND) {
      (globalThis as { __switchboardSendToSession?: SiblingDelivery['send'] }).__switchboardSendToSession = (
        callerId,
        ref,
        message
      ) => siblingDelivery.send(callerId, ref, message);
    }
    // The shared scratchpad (#796). In-memory for the life of the app and owned
    // here, so it dies with the process it belongs to — see `blackboard.ts` for
    // why it is deliberately not in the workspace store. It reads the session
    // list through the SAME query core the bus answers `list_sessions` from, so
    // a publisher's name on the board and in that list cannot disagree. (That
    // list is `listTargets` since issue 2002: the same live rows, plus cards
    // with no session running, which cannot publish.)
    const blackboard = new Blackboard({ sessions: () => sessionQueries.listSessions() });
    const notesLog = createLogger(sink, 'notes');
    const pushNote = (change: SessionNoteChange): void => broker.send(currentWindow, 'sessions:noteChanged', change);
    // the automatic waiting note (#1544 part 4): its own store slot, its own push
    const waitingNotes = {
      on: () => workspace.getWaitingNotes(),
      setOn: (on: boolean) => workspace.setWaitingNotes(on),
      store: workspace,
      push: (change: SessionNoteChange) => broker.send(currentWindow, 'sessions:waitingNoteChanged', change),
    };
    // a prompt to a session, from ANY source, clears its waiting note; so does
    // an answer given inside the turn, and a turn that ends past its note
    // (#1717). The rules and their logging (#1600) live in `waitingNoteClearer`.
    const waitingClearer = waitingNoteClearer({
      waiting: waitingNotes,
      cardFor: (liveId) => cardIdForLive(liveId),
      log: notesLog,
    });
    // the same prompt takes down a sticky note the AI wrote; the user's stays
    // (issue 1987). Its rules sit beside the waiting note's in `note-ipc.ts`.
    const aiNotesClearer = aiNoteClearer({
      store: workspace,
      push: pushNote,
      cardFor: (liveId) => cardIdForLive(liveId),
      log: notesLog,
    });
    clearNotesForLive = (liveId, source) => {
      waitingClearer.clear(liveId, source);
      aiNotesClearer.clear(liveId, source);
    };
    // when a prompt is sent; the hook clears them again when the turn starts
    manager.onPromptSent((liveId) => clearNotesForLive(liveId, 'prompt-sent'));
    // a question or a permission answered by a person, wherever they clicked
    streamPermissions.onPermissionAnswered((a) => waitingClearer.answered(a.sessionId, a.kind));
    // `done` is `transition()`'s answer to both the stream `result` and `Stop`
    manager.onStatusChange((change) => {
      if (change.to === 'done') waitingClearer.turnEnded(change.sessionId);
    });
    hasNoteBus = (liveId) => busHost.endpointFor(liveId) !== null;
    const aiNotes = busNotes({
      store: workspace,
      push: pushNote,
      log: notesLog,
      cardFor: (id) => cardIdForLive(id),
      waiting: waitingNotes,
    });
    // ── THE AUTOMATIC IDLE NOTE (#1618) ──────────────────────────────────
    // A card in the sessions list that sits idle past the threshold, with no
    // note and no waiting note, gets one written by a SEPARATE contained side
    // call over its transcript (approach B, the owner's decision). The rules
    // are `sessions/idle-note.ts`; the sweep is `sessions/idle-note-host.ts`.
    // Calm: the write is the same quiet `noteChanged` push a typed note sends.
    const idleNoteLog = createLogger(sink, 'idle-note');
    // ONE tally for every side call the app makes on its own: this idle note
    // and the AI task label (#1880). Priced per call by the AI that ran it.
    const sideCallUsage = new SideCallUsage();
    const countSideCall = (usage: OneShotUsage, providerId: string, warn: (msg: string, meta?: Record<string, unknown>) => void): void => {
      let caps: ProviderCapabilities | undefined;
      try {
        caps = registry.resolve('provider-adapter', providerId)?.capabilities;
      } catch {
        caps = undefined;
      }
      const usd = priceUsage(caps, usage.tokens, usage.model, warn);
      broker.send(currentWindow, 'sessions:usage', sideCallUsage.absorb(usage.tokens, usage.model, usd));
    };
    // A reloaded window starts with an empty total and asks for this once
    // (#1880); without it the side calls were missing until the next one ran.
    broker.handle('sessions:sideCallUsage', () => sideCallUsage.current());
    // where a card's transcript is, cached: finding one that is not bound to
    // a live session lists the projects root, and the sweep runs every minute
    const idleTranscriptCache = new Map<string, string>();
    // ...and a miss is not looked for again for ten minutes (a card whose
    // conversation was never written, or is filed somewhere we cannot see)
    const idleTranscriptMiss = new Map<string, number>();
    const idleTranscriptFor = (card: IdleCard): string | null => {
      const liveId = liveIdForCard(card.id);
      const bound = liveId ? transcripts.transcriptFile(liveId) : null;
      if (bound) return bound;
      const nativeId = card.nativeSessionId;
      if (!nativeId) return null;
      const persisted = workspace.listSessions().find((s) => s.id === card.id);
      const root = registry.resolve('provider-adapter', card.providerId)?.capabilities?.transcripts?.projectsRoot();
      if (!root) return null;
      const key = `${root}|${nativeId}`;
      const cached = idleTranscriptCache.get(key);
      if (cached && fs.existsSync(cached)) return cached;
      idleTranscriptCache.delete(key);
      const missedAt = idleTranscriptMiss.get(key);
      if (missedAt !== undefined && Date.now() - missedAt < 10 * 60_000) return null;
      // filed under the folder the agent last worked in, else where it started
      for (const folder of [persisted?.filedUnder, persisted?.workFolder, card.folder]) {
        if (!folder) continue;
        const file = conversationFile(root, folder, nativeId);
        if (file) {
          idleTranscriptCache.set(key, file);
          idleTranscriptMiss.delete(key);
          return file;
        }
      }
      idleTranscriptMiss.set(key, Date.now());
      return null;
    };
    const idleNotes = new IdleNoteHost({
      log: idleNoteLog,
      settings: () => workspace.getIdleNotes(),
      cards: () =>
        workspace.listSessions().map((s) => ({
          id: s.id,
          folder: s.identity.folder,
          providerId: s.identity.providerId,
          ...(s.nativeSessionId ? { nativeSessionId: s.nativeSessionId } : {}),
        })),
      statusOf: (cardId) => {
        const liveId = liveIdForCard(cardId);
        return cardStatusOf(liveId ? manager.get(liveId) : undefined);
      },
      transcriptFor: idleTranscriptFor,
      // the card's OWN AI's contained one-shot, as the labeler uses: no
      // conversation is sent to another AI to be summed up
      runnerFor: (providerId) => {
        const labels = registry.resolve('provider-adapter', providerId)?.capabilities?.labels;
        return labels ? (req) => labels.run(req, { log: idleNoteLog }) : undefined;
      },
      speakerFor: (providerId) => assistantLabelFor(providerId, aiNameFor(providerId)),
      notes: {
        cardNote: (cardId) => workspace.cardNote(cardId),
        cardWaitingNote: (cardId) => workspace.cardWaitingNote(cardId),
        write: (cardId, note) => {
          const stored = workspace.setCardNote(cardId, note);
          pushNote({ cardId, ...(stored ? { note: stored } : {}) });
        },
      },
      stretch: {
        get: (cardId) => workspace.cardIdleNoteStretch(cardId),
        set: (cardId, at) => workspace.setCardIdleNoteStretch(cardId, at),
      },
      // counted in the status bar's total, priced by the AI that ran it
      onUsage: (usage, providerId) => countSideCall(usage, providerId, (msg, meta) => idleNoteLog.warn(msg, meta)),
    });
    // activity: a prompt, an answer given inside a turn, a turn starting or
    // ending, a question or approval arriving, the user starting the session
    const idleActivity = (liveId: string): void => {
      const cardId = cardIdForLive(liveId);
      if (cardId) idleNotes.activity(cardId);
      if (cardId) workerSleep.activity(cardId);
    };
    manager.onPromptSent(idleActivity);
    streamPermissions.onPermissionAnswered((a) => idleActivity(a.sessionId));
    manager.onStatusChange((change) => {
      if (statusChangeIsActivity(change.from, change.to)) idleActivity(change.sessionId);
    });
    idleNotes.start();
    // ── SESSIONS STARTED BY SESSIONS (#1800) ─────────────────────────────
    // `start_session` and `report_to_pm`. The window still owns
    // cards: main holds the task, asks the window for a card, and hands the
    // task over inside `sessions:create`.
    const projectOfFolder = async (folder: string) => {
      const common = await gitService.commonDir(folder, 5_000);
      if (!common) return null;
      return workspace.listProjects().find((p) => pathKey(p.commonDir) === pathKey(common)) ?? null;
    };
    // ── PM SESSIONS (issue 2143) ─────────────────────────────────────────
    // The role, the job record, its tools and its settings. `StartedSessions`
    // asks it what a PM session may start; it asks the store, the session
    // manager and git for everything it knows.
    const pmLog = createLogger(sink, 'pm');
    const pmDir = path.join(app.getPath('userData'), 'pm-sessions');
    const pmTexts = new PmTexts(pmDir, pmLog);
    const pmRules = new PmRulesFiles(() => workspace.listProjects(), pmLog);
    const jobCopies = new JobCopies(path.join(pmDir, 'jobs'), pmLog);
    const liveNow = (cardId: string) => {
      const liveId = liveIdForCard(cardId);
      const record = liveId ? manager.get(liveId) : undefined;
      return liveId && record && record.exitCode === null ? { liveId, status: record.status } : null;
    };
    // The e2e seam (like #1544's, below): the fake provider has no bus, so a
    // spec plays the tool calls through the production handlers, and a session
    // counts as having the tools. Non-packaged builds only.
    const e2ePm = !app.isPackaged && !!process.env.SWITCHBOARD_E2E_PM;
    // The project's finish and wrap-up commands (issue 2145). Which commands a
    // session has is what it said at its last turn; one that has had none is asked.
    const projectCommands = new ProjectCommands({
      live: liveNow,
      wake: (cardId) => workerSleep.wake(cardId, 'command'),
      userIsIn: (cardId) => pmSessions.userIsIn(cardId),
      unsentIn: (cardId) => startedSessions.unsentIn(cardId),
      isHeld: (liveId) => streamPermissions.pendingRequests().some((r) => r.sessionId === liveId),
      gotNoTask: (cardId) => workspace.cardStartedBy(cardId)?.noTask === true,
      otherAi: onOtherAi,
      hasCommand: async (liveId, name) => {
        const said = streamCommands.commandsFor(liveId);
        return said && said.length > 0 ? said.some((c) => c.name === name) : hasCommand(manager, liveId, name);
      },
      submit: (liveId, text, promptId) => manager.submitPrompt(liveId, text, [], promptId),
      log: pmLog,
    });
    manager.onEngineEvent((sessionId, ev) => projectCommands.ingest(sessionId, ev));
    // the weekly limits of the other AIs, for a PM that runs on one (issue 2345)
    const aiWeeks = new AiWeeks();
    // An agent says when it opens whether it can go on with a conversation later: whether it can be a PM's.
    manager.onEngineEvent((liveId, ev) => {
      const ai = ev.type === 'engine-info' ? manager.get(liveId)?.identity.providerId : undefined;
      if (ai !== undefined && ev.type === 'engine-info') aiCatalog.learned(ai, { reopens: ev.reopens });
    });
    // Claude hears it from its hook (`promptContext`); another AI, in front of the message
    manager.setBeside((liveId) => {
      const cardId = cardIdForLive(liveId);
      return cardId ? pmContext(cardId) : undefined;
    });
    const pmSessions: PmSessions = new PmSessions({
      hooks: projectCommands,
      store: {
        card: (cardId) => {
          const s = workspace.listSessions().find((x) => x.id === cardId);
          return s
            ? {
                providerId: s.identity.providerId,
                name: s.identity.title,
                folder: s.identity.folder,
                ...(s.startedBy ? { startedBy: s.startedBy } : {}),
                // ...with whichever AI (issue 2345)
                begun:
                  s.nativeSessionId !== undefined ||
                  (s.nativeSessionLineage?.length ?? 0) > 0 ||
                  Object.keys(s.conversations ?? {}).length > 0,
                ...(Object.keys(s.conversations ?? {}).some((ai) => ai !== s.identity.providerId) ? { others: true as const } : {}),
              }
            : undefined;
        },
        pmCards: () => workspace.pmCards(),
        boards: () => workspace.pmRecordCards(),
        record: (cardId) => workspace.pmRecord(cardId),
        setRecord: (record) => workspace.setPmRecord(record),
        settings: () => workspace.getPmSettings(),
      },
      cardIdFor: (liveId) => cardIdForLive(liveId),
      yours: (cardId, on) => {
        const link = workspace.cardStartedBy(cardId);
        if (!link || (link.yours === true) === on) return;
        const next = { ...link };
        if (on) next.yours = true;
        else delete next.yours;
        const startedBy = workspace.setCardStartedBy(cardId, next);
        if (startedBy) broker.send(currentWindow, 'sessions:startedByChanged', { cardId, startedBy });
      },
      runningFor: (cardId) => liveNow(cardId)?.liveId ?? null,
      text: (key) => pmTexts.read(key).text,
      pmAis,
      aiWords: (ai) => workerAis.words(ai),
      aiName: (ai) => workerAis.nameOf(ai),
      aiId: (name) => workerAis.idOf(name),
      hasCi: async (folder) => hasCiConfig((await gitService.root(folder, 5_000)) ?? folder),
      projectOf: async (folder) => {
        const p = await projectOfFolder(folder);
        return p ? { id: p.id, name: p.name } : null;
      },
      projects: () => workspace.listProjects(),
      merge: (projectId, item) => worktreeFinisher.mergeItem(projectId, item),
      rules: (projectId) => pmRules.read(projectId),
      isFolder: (folder) => {
        try {
          return fs.statSync(folder).isDirectory();
        } catch {
          return false;
        }
      },
      checkout: checkoutAt,
      hasRemote: hasRemoteAt,
      treeMadeAt: (folder) => {
        try {
          return fs.statSync(path.join(folder, '.git')).birthtimeMs;
        } catch {
          return undefined;
        }
      },
      stateOf: (cardId) => {
        const link = workspace.cardStartedBy(cardId);
        const live = liveNow(cardId);
        // on its way back after a relaunch: it has its item, and its place
        if (link && !live && !link.reported && cardWaker.isWaking(cardId)) return 'working';
        return link ? startedStateOf(link, live?.status, live !== null) : 'closed';
      },
      inTurn: (cardId) => pmInTurn(liveNow(cardId)?.status),
      tell: (cardId, text, onSent, onLost, wanted) => startedSessions.tell(cardId, text, onSent, onLost, wanted),
      closeWorker: (pmCard, workerCard, remove) => startedSessions.closeForItem(pmCard, workerCard, remove),
      limits: () => streamPlanLimit.all(),
      limitsOf: (ai) => aiWeeks.of(ai),
      // picking a job up after a relaunch (issue 2148)
      resume: {
        wake: (cardId, onlyResume) => cardWaker.wake(cardId, onlyResume),
        link: (cardId) => workspace.cardStartedBy(cardId),
        closedUntold: (pmCard) => startedSessions.closedUntold(pmCard),
        closedForReport: (pmCard) => startedSessions.closedForReport(pmCard),
        stoppedUntold: (pmCard) => startedSessions.stoppedUntold(pmCard),
        idleOwed: (workerCard) => startedSessions.isIdleOwed(workerCard),
        restarted: (workerCard) => startedSessions.wasRestarted(workerCard),
        held: (workerCard) => {
          const held = heldWorkers.held(workerCard);
          return held && heldWords(held);
        },
        briefed: (pmCard) => cardWaker.briefed(pmCard),
        reports: (pmCard) => startedSessions.owedReports(pmCard),
        said: (workerCard, pmCard, what) => startedSessions.saidOf(workerCard, pmCard, what),
        look: (folder) =>
          lookAtFolder(folder, {
            status: (f) => gitService.status(f),
            base: async (f) => {
              const own = pmSessions.baseOfFolder(f);
              const b = await gitService.branches(f, 5_000, (await projectOfFolder(f))?.baseRef);
              if (own !== undefined) return b ? refOfBranch(own, b) : undefined;
              return b ? (b.projectBase ?? b.defaultBase) : null;
            },
            countNotOn: (f, rev, base) => gitService.countNotOn(f, rev, base, 5_000),
            prs: (f, branch) => prsForBranch(gh, f, branch, 10_000),
          }),
        quiet: (liveId) => {
          const status = manager.get(liveId)?.status;
          return (status === 'done' || status === 'idle') && streamBackground.tasksFor(liveId).length === 0;
        },
        limitedUntil: (liveId) => limitReachedUntil(streamPlanLimit.reportFor(liveId), Date.now()),
      },
      keptClosed: (cardId) => keptClosedIn(workspace.getUi(), cardId),
      waitsChanged: () => broker.send(currentWindow, 'sessions:cardsChanged', undefined),
      copy: (job, pmName) => jobCopies.write(job, pmName),
      push: (change) => {
        broker.send(currentWindow, 'pm:changed', change);
        // what was held back may go in now, or may not any more (issue 2377)
        workerSleep.workChanged();
        // ...and a PM whose work was held up is told what it was not told then
        heldWorkers.look();
      },
      spell: longSpelling,
      log: pmLog,
    });
    // A card starts its session when it is shown. These are started unseen: the
    // sessions of a job that was running when the app closed (issue 2148).
    const cardWaker: CardWaker = new CardWaker({
      card: (cardId) => {
        const s = workspace.listSessions().find((x) => x.id === cardId);
        return s && { folder: s.identity.folder, title: s.identity.title };
      },
      runningFor: (cardId) => liveNow(cardId)?.liveId ?? null,
      push: (req) => {
        const win = currentWindow;
        try {
          if (!win || win.isDestroyed() || win.webContents.isDestroyed() || win.webContents.isCrashed()) return false;
        } catch {
          return false;
        }
        broker.send(win, 'sessions:wakeCard', req);
        return true;
      },
      log: pmLog,
    });
    broker.handle('sessions:wakeReady', () => cardWaker.windowReady());
    broker.handle('sessions:wakeCardDone', (_e, cardId: unknown): void => {
      if (typeof cardId === 'string') cardWaker.done(cardId);
    });
    pmContext = (cardId) => pmSessions.context(cardId);
    if (e2ePm) {
      Object.assign(globalThis, {
        __switchboardPm: pmSessions,
        // a session with the role as version 0.8.167 gave it: a spec that needs a PM
        // at work, and is not about how a project gets one, starts from there
        __switchboardOldPm: (cardId: string): void => {
          const s = workspace.listSessions().find((x) => x.id === cardId);
          if (s) workspace.upsertSession({ ...s, pm: true });
        },
      });
    }
    registerPmIpc({
      broker,
      pm: pmSessions,
      pms: projectPms,
      texts: pmTexts,
      rules: pmRules,
      handOver: {
        queries: sessionQueries,
      },
      store: workspace,
      pushSettings: (settings) => {
        broker.send(currentWindow, 'pm:settingsChanged', settings);
        // the weekly threshold may be the one that moved
        pmSessions.weekChanged();
      },
      openFile: (file, where) => {
        if (where === 'folder') {
          shell.showItemInFolder(file);
          return true;
        }
        const program = resolveEditor(workspace.getEditor(), realEditorEnv());
        if (!program) return false;
        launchEditor(program, file, (err) => pmLog.warn('editor failed to start', { program, error: errorText(err) }));
        return true;
      },
      log: pmLog,
    });
    // the two files exist before the first job, so they can be found and edited;
    // after this stretch, so writing them cannot hold the window up
    if (!workspace.isReadOnly()) setImmediate(() => pmTexts.ensure());
    const modeNowOf = (liveId: string): AutonomyMode | null => {
      const live = manager.get(liveId);
      const cardId = cardIdForLive(liveId);
      return modeNow({
        said: streamMode.modeFor(liveId),
        startedAt: live ? (live.autonomy ?? 'ask') : null,
        noModes: manager.hasNoModes(liveId),
        onCard: cardId === null ? undefined : workspace.listSessions().find((s) => s.id === cardId)?.autonomy,
      });
    };
    // the modes of a PM's sessions on other AIs than Claude (issue 2430)
    const startedModes = new StartedModes({
      cards: () =>
        workspace
          .listSessions()
          .flatMap((s) => {
            const atStart = s.identity.providerId === CLAUDE_PROVIDER_ID;
            return s.startedBy && (!atStart || onOtherAi(s.startedBy.cardId)) ? [{ cardId: s.id, pmCard: s.startedBy.cardId, atStart }] : [];
          }),
      liveIdFor: (cardId) => liveIdForCard(cardId),
      modeOf: modeNowOf,
      storedMode: (cardId) => workspace.listSessions().find((s) => s.id === cardId)?.autonomy,
      set: (cardId, mode) => sessionIpcRef?.setCardMode(cardId, mode),
      stays: (liveId, mode) => streamMode.stays(liveId, mode),
      table: (ai) => registry.resolve('provider-adapter', ai)?.capabilities?.startedModes,
      log: busLog,
    });
    streamMode.onChange((liveId) => {
      const cardId = cardIdForLive(liveId);
      if (!cardId) return;
      startedModes.moved(cardId);
      heldWorkers.look();
    });
    // the AIs a PM may start a worker session on (issue 2344)
    const workerAis = new WorkerAis({
      items: () => aiCatalog.list(),
      check: (ai) => aiCatalog.check(ai),
      adapter: (ai) => {
        const a = registry.resolve('provider-adapter', ai);
        return a && { displayName: a.manifest.displayName, ...(a.capabilities ? { capabilities: a.capabilities } : {}) };
      },
      runningOn: (ai) => manager.list().flatMap((s) => (s.identity.providerId === ai ? [s.id] : [])),
      offersOf: async (liveId) => {
        const v = await manager.listModels(liveId);
        if (!v.ok) return null;
        // its list has no effort levels; those of the model it is on stand for them all
        const e = await manager.effort(liveId);
        const levels = e.ok && Array.isArray(e.response.levels) ? e.response.levels.filter((l): l is string => typeof l === 'string') : [];
        return startOffersOf(v.response).map((o) => (o.efforts.length > 0 ? o : { ...o, efforts: levels }));
      },
      log: busLog,
    });
    // the ones nothing but the user may set going (issue 2344)
    const heldWorkers: HeldWorkers = new HeldWorkers({
      cards: () =>
        workspace
          .listSessions()
          .flatMap((s) =>
            s.startedBy ? [{ cardId: s.id, ai: s.identity.providerId, startedBy: s.startedBy, title: s.identity.title }] : []
          ),
      cardIdFor: (liveId) => cardIdForLive(liveId),
      setLink: (cardId, link) => {
        const kept = workspace.setCardStartedBy(cardId, link);
        if (kept) broker.send(currentWindow, 'sessions:startedByChanged', { cardId, startedBy: kept } satisfies StartedByChange);
      },
      running: (cardId) => liveNow(cardId) !== null,
      registered: (ai) => registry.resolve('provider-adapter', ai) !== undefined,
      limited: (ai) => workerAis.limited(ai),
      nameOf: (ai) => workerAis.nameOf(ai),
      inFullAuto: (pmCard) => startedModes.cap(pmCard, 'full-auto') === 'full-auto',
      pmThere: (pmCard) => workspace.listSessions().some((s) => s.id === pmCard),
      takesModes: (pmCard) => onOtherAi(pmCard),
      waits: (pmCard) => pmSessions.isPickingUp(pmCard) || pmSessions.onHold(pmCard) !== undefined,
      itemOver: (cardId) => pmSessions.holdOn(cardId) === 'over',
      tell: (pmCard, text, onSent, onLost, wanted) => startedSessions.tell(pmCard, text, onSent, onLost, wanted),
      changed: () => broker.send(currentWindow, 'sessions:cardsChanged', undefined),
      freed: () => workerSleep.workChanged(),
      log: busLog,
    });
    // what the app itself, or another session, says to a session. The one door for it
    const submitForApp = (liveId: string, text: string, promptId?: string): boolean => {
      const goes = (): boolean => heldWorkers.mayWrite(liveId);
      return goes() && manager.submitPrompt(liveId, text, [], promptId, goes);
    };
    const lastTurnFailed = new LastTurnFailed();
    const startedSessions: StartedSessions = new StartedSessions({
      pm: pmSessions,
      inBackground: (liveId) => streamBackground.tasksFor(liveId).length > 0,
      isWaking: (cardId) => cardWaker.isWaking(cardId),
      unreadFrom: (cardId) => (workspace.cardSleep(cardId)?.mail ?? []).filter((m) => m.from?.starter).map((m) => m.text),
      resolve: (ref) => sessionQueries.resolve(ref),
      cardIdFor: (liveId) => cardIdForLive(liveId),
      liveIdFor: (cardId) => liveIdForCard(cardId),
      store: {
        cardStartedBy: (cardId) => workspace.cardStartedBy(cardId),
        setCardStartedBy: (cardId, by) => workspace.setCardStartedBy(cardId, by),
        startedCards: () =>
          workspace
            .listSessions()
            .flatMap((s) => (s.startedBy ? [{ cardId: s.id, startedBy: s.startedBy, title: s.identity.title }] : [])),
        keptNews: (starterCard) => workspace.cardKeptNews(starterCard),
        setKeptNews: (starterCard, list) => workspace.setCardKeptNews(starterCard, list),
      },
      worktrees: async (folder) => {
        const list = await gitService.worktreeList(folder, 5_000);
        return list ? list.filter((w) => !w.bare && !w.prunable) : null;
      },
      projectFor: projectOfFolder,
      dispatched: (cardId) => dispatchedIn(workspace.getUi(), cardId),
      projectPms: async (folder) => {
        // git may be too slow to answer, or the folder gone: then by the folders the app knows
        const p = (await projectOfFolder(folder)) ?? projectHolding(workspace.listProjects(), folder);
        if (!p) return null;
        await projectPms.ensure(p.id);
        return { pms: projectPms.namesIn(p.id) };
      },
      branches: async (folder) => gitService.branches(folder, 5_000, (await projectOfFolder(folder))?.baseRef),
      remotes: (folder) => gitService.remoteNames(folder, 5_000),
      countNotOn: (folder, rev, base) => gitService.countNotOn(folder, rev, base, 5_000),
      startJob: (req) => worktreeJobs.start(req),
      pushCard: (req) => {
        const win = currentWindow;
        try {
          if (!win || win.isDestroyed() || win.webContents.isDestroyed() || win.webContents.isCrashed()) return false;
        } catch {
          return false;
        }
        broker.send(win, 'sessions:startCard', req);
        return true;
      },
      submit: (liveId, text, promptId) => submitForApp(liveId, text, promptId),
      queuesPrompts: (liveId) => manager.queuesPrompts(liveId),
      // Issue 1824: the mode a starter is in NOW (`modeNowOf`). What it last said (the CLI
      // leaves plan mode by itself), else what this run of it was started at;
      // one started with no mode runs at the default, which is ask. NOT the
      // card's stored mode: for Claude a mode picked on the chip waits for the
      // next start, so the card can name a looser mode than the one running.
      modeOf: modeNowOf,
      allowAllOf: (liveId) => streamPermissions.isAllowAll(liveId),
      // issue 1821: who is already running in a folder a session is started in
      list: () => {
        const all = sessionQueries.listSessions();
        return all.ok ? all.value : [];
      },
      heldFor: (liveId) => {
        const held = streamPermissions.pendingRequests().find((r) => r.sessionId === liveId);
        return held ? { tool: held.tool, question: held.deadline === undefined, id: held.requestId } : null;
      },
      // ── a session on another AI (issues 2430 and 2344) ──
      ais: workerAis,
      modeAllowed: (ai, mode) => startedModes.allows(ai, mode),
      noEndsTurn: (liveId) => (manager.get(liveId)?.identity.providerId ?? CLAUDE_PROVIDER_ID) !== CLAUDE_PROVIDER_ID,
      lastTurnFailed: (liveId) => lastTurnFailed.has(liveId),
      // #1844: the window owns cards, so it is the window that closes one
      pushClose: (req) => {
        const win = currentWindow;
        try {
          if (!win || win.isDestroyed() || win.webContents.isDestroyed() || win.webContents.isCrashed()) return false;
        } catch {
          return false;
        }
        broker.send(win, 'sessions:closeStarted', req);
        return true;
      },
      // #1809: the caller's own model list is what a requested model is checked against
      offers: async (liveId) => {
        const v = await manager.listModels(liveId);
        return v.ok ? startOffersOf(v.response) : null;
      },
      push: (change: StartedByChange) => broker.send(currentWindow, 'sessions:startedByChanged', change),
      spell: longSpelling,
      log: busLog,
    });
    // ── A NO THAT ENDS A WORKER'S TURN (issue 2430) ──────────────────────
    const workerRefusals = new WorkerRefusals({
      cardIdFor: (liveId) => cardIdForLive(liveId),
      liveIdFor: (cardId) => liveIdForCard(cardId),
      statusOf: (liveId) => manager.get(liveId)?.status,
      wasStopped: (liveId) => manager.get(liveId)?.stoppedBy !== undefined,
      linkOf: (cardId) => workspace.cardStartedBy(cardId),
      setLink: (cardId, link) => {
        const kept = workspace.setCardStartedBy(cardId, link);
        if (kept) broker.send(currentWindow, 'sessions:startedByChanged', { cardId, startedBy: kept } satisfies StartedByChange);
      },
      startedCards: () =>
        workspace.listSessions().flatMap((s) => (s.startedBy ? [{ cardId: s.id, startedBy: s.startedBy, title: s.identity.title }] : [])),
      onHold: (pmCard) => pmSessions.onHold(pmCard),
      itemOver: (cardId) => pmSessions.holdOn(cardId) === 'over',
      isHeld: (cardId) => heldWorkers.held(cardId) !== undefined,
      isPickingUp: (pmCard) => pmSessions.isPickingUp(pmCard),
      hasComing: (cardId) => startedSessions.hasComing(cardId),
      submit: (liveId, text) => submitForApp(liveId, text),
      tell: (pmCard, text, onSent, onLost, wanted) => startedSessions.tell(pmCard, text, onSent, onLost, wanted),
      log: busLog,
    });
    // ...and a PM's own (issue 2345), when it runs on an AI that ends its turn there
    const pmRefused = new PmRefused({
      isPm: (liveId) => {
        const cardId = cardIdForLive(liveId);
        return cardId !== null && pmSessions.isPm(cardId);
      },
      hasComing: (liveId) => {
        const cardId = cardIdForLive(liveId);
        return cardId !== null && startedSessions.hasComing(cardId);
      },
      wasStopped: (liveId) => manager.get(liveId)?.stoppedBy !== undefined,
      onHold: (liveId) => {
        const cardId = cardIdForLive(liveId);
        return cardId !== null && pmSessions.onHold(cardId) !== undefined;
      },
      submit: (liveId, text) => submitForApp(liveId, text),
      log: busLog,
    });
    manager.setRefusalAnswer({
      takes: (liveId, refused) => workerRefusals.takes(liveId, refused) || pmRefused.takes(liveId, refused),
      send: (liveId) => workerRefusals.send(liveId) || pmRefused.send(liveId),
    });
    manager.onEngineEvent((liveId, ev) => {
      if (ev.type !== 'turn-end') return;
      lastTurnFailed.turnEnded(liveId, ev, manager.get(liveId)?.stoppedBy !== undefined);
      workerRefusals.turnEnded(liveId, ev);
      pmRefused.turnEnded(liveId, ev);
    });
    manager.onPromptSent((liveId) => workerRefusals.promptSent(liveId));
    manager.onSessionExit((e) => {
      lastTurnFailed.ended(e.sessionId);
      pmRefused.ended(e.sessionId);
    });
    // ── A FINISHED WORKER SESSION SLEEPS (issue 2377) ────────────────────
    // made below, with the reviews one session asks another for
    let owedReview: (liveId: string) => boolean = () => false;
    // What decides is `sessions/worker-sleep.ts`; this is where it finds its facts.
    const e2eSleepMs = app.isPackaged ? undefined : positiveMs(process.env.SWITCHBOARD_E2E_SLEEP_AFTER_MS);
    const workFacts: WorkFacts = {
      background: (id) => streamBackground.tasksFor(id),
      workers: (id) => streamWorkers.workersFor(id),
      wakeupDue: (id) => streamWakeups.dueAt(id),
      scheduled: (id) => streamSchedules.isSet(id),
      continues: (id) => continueAtReset.pendingFor(id),
      owedReview: (id) => owedReview(id),
    };
    const workerSleep: WorkerSleep = new WorkerSleep({
      on: () => !workspace.isReadOnly() && workspace.getPmSettings().sleepFinished,
      started: () => workspace.listSessions().flatMap((s) => (s.startedBy ? [{ cardId: s.id, startedBy: s.startedBy }] : [])),
      sleepOf: (cardId) => workspace.cardSleep(cardId),
      setSleep: (cardId, sleep) => keepSleep(workspace, cardId, sleep),
      cardOf: (liveId) => cardIdForLive(liveId),
      live: liveNow,
      isPm: (cardId) => workspace.pmCards().includes(cardId),
      atWork: (liveId) => isAtWork(liveId, workFacts),
      scheduled: (liveId) => onlyScheduled(liveId, workFacts),
      holdOf: (cardId) => (heldWorkers.held(cardId) ? 'held' : pmSessions.holdOn(cardId, true)),
      isHeld: (liveId) => streamPermissions.holdsRequestFor(liveId),
      kept: (cardId) => pmSessions.userIsIn(cardId) || pmSessions.isAsking(cardId) || pmSessions.finishing(cardId),
      underWay: (cardId) => cardWaker.isWaking(cardId) || startedSessions.hasComing(cardId),
      canResume: (cardId) => sessionIpcRef?.canResume(cardId) === true,
      window: async (cardId) => windowSaysOf(await startedSessions.lookAt(cardId)),
      end: (cardId) => sessionIpcRef?.putToSleep(cardId),
      open: (cardId) => cardWaker.wake(cardId, true),
      folderThere: (cardId) => {
        const s = workspace.listSessions().find((x) => x.id === cardId);
        try {
          return !!s && fs.statSync(s.identity.folder).isDirectory();
        } catch {
          return false;
        }
      },
      limitedUntil: () => streamPlanLimit.reachedUntilAnywhere(Date.now()),
      submit: (liveId, text, promptId, ours) =>
        ours ? submitForApp(liveId, text, promptId) : manager.submitPrompt(liveId, text, [], promptId),
      names: (cardId) => workspace.listSessions().find((x) => x.id === cardId)?.identity.providerId === CLAUDE_PROVIDER_ID,
      allowsAll: (liveId) => streamPermissions.isAllowAll(liveId),
      allowAll: (liveId) => sessionIpcRef?.allowAll(liveId),
      moreWork: (starterCard, workerCard) => startedSessions.moreWorkFrom(starterCard, workerCard, true),
      heard: (cardId, from) => pmSessions.heard(cardId, from),
      tell: (starterCard, text) => void startedSessions.tell(starterCard, text),
      nameOf: (cardId) => workspace.listSessions().find((x) => x.id === cardId)?.identity.title ?? '',
      changed: () => broker.send(currentWindow, 'sessions:cardsChanged', undefined),
      log: createLogger(sink, 'worker-sleep'),
      ...(e2eSleepMs !== undefined ? { afterMs: e2eSleepMs, lookMs: Math.max(100, e2eSleepMs / 4) } : {}),
    });
    // the session says which prompts it has taken: only then is a message off the card
    manager.onEngineEvent((liveId, ev) => {
      if (ev.type === 'prompt-over') {
        startedSessions.promptsOver(liveId, ev.ids);
        for (const id of ev.ids) workerSleep.taken(liveId, id);
      } else if ('echoId' in ev && ev.echoId !== undefined) workerSleep.taken(liveId, ev.echoId);
    });
    manager.onPromptSent((liveId) => workerSleep.promptSent(liveId));
    manager.onPromptsDropped((liveId, ids, stopped) => workerSleep.dropped(liveId, ids, stopped));
    broker.handle('sessions:wakeAsleep', (_e, cardId: unknown, text: unknown): Promise<WakeAnswer> | WakeAnswer =>
      typeof cardId === 'string' ? workerSleep.wakeByUser(cardId, typeof text === 'string' ? text : undefined) : { ok: false }
    );
    worktreeJobChanged = (job) => startedSessions.jobChanged(job);
    // the window's answer to a close a starter asked for (#1844)
    broker.handle('sessions:closeStartedDone', (_e, result: unknown): void => {
      startedSessions.closeDone(closeCardResultOf(result));
    });
    // a quit ends every session; none of those exits is news for a starter
    const noMoreNews = (): void => {
      pmSessions.stop();
      startedSessions.stop();
      workerRefusals.stop();
      heldWorkers.stop();
      workerSleep.stop();
      cardWaker.stop();
    };
    app.once('will-quit', noMoreNews);
    systemEnding = { maybe: () => pmSessions.quitSoon(), now: noMoreNews };
    // a job pauses itself by the week, and an ended item's sessions are closed
    // when what kept them is over (issue 2147)
    streamPlanLimit.onChange(() => pmSessions.weekChanged());
    manager.onEngineEvent((liveId, ev) => {
      const ai = manager.get(liveId)?.identity.providerId;
      if (ai !== undefined && aiWeeks.ingest(ai, ev)) pmSessions.weekChanged();
    });
    // Typed on the phone, over Remote Control: it reaches the CLI past this app,
    // and only its echo says that the user is in that session (issue 2147). The
    // turn it began, and one that was running before it, look the same by then:
    // taken as the latter, which leaves the session with the user.
    streamFeed.onPrompt((sessionId, echoId) => {
      const cardId = manager.isOwnPrompt(sessionId, echoId) ? null : cardIdForLive(sessionId);
      if (cardId) pmSessions.heard(cardId, 'user', isMidTurn(manager.get(sessionId)?.status));
    });
    streamPermissions.onPermissionAnswered((a) => {
      pmSessions.questionAnswered(a.sessionId);
      const cardId = a.kind === 'question' && a.decision === 'allow' ? cardIdForLive(a.sessionId) : null;
      if (cardId) pmSessions.userWrote(cardId);
    });
    streamPermissions.onPermissionWithdrawn((sessionId) => pmSessions.questionAnswered(sessionId));
    streamBackground.onChange((sessionId) => pmSessions.backgroundChanged(sessionId));
    manager.onNativeSessionId((sessionId, _nativeId, cause) => {
      const cardId = cause === 'clear' ? cardIdForLive(sessionId) : null;
      if (cardId) pmSessions.cleared(cardId);
    });
    if (!workspace.isReadOnly()) {
      pmSessions.recover();
      workerSleep.start();
    }
    void projectPms.ensureAll();
    if (!app.isPackaged && process.env.SWITCHBOARD_E2E_SIBLING_SEND) {
      const g = globalThis as {
        __switchboardStartSession?: StartedSessions['start'];
        __switchboardStartAsBefore?: StartedSessions['start'];
        __switchboardWorkerReport?: StartedSessions['report'];
        __switchboardCloseSession?: StartedSessions['close'];
      };
      g.__switchboardCloseSession = (callerId, ref, args) => startedSessions.close(callerId, workerSleep.refOf(ref), args);
      g.__switchboardStartSession = (callerId, args) => startedSessions.start(callerId, args);
      // A session that was started by a plain one, which version 0.8.167 still let
      // it do (issue 2258): the caller is a PM for the length of the call. What such
      // a session looks like, and how it reports, has to go on working.
      g.__switchboardStartAsBefore = async (callerId, args) => {
        const find = () => workspace.listSessions().find((x) => x.id === cardIdForLive(callerId));
        const card = find();
        if (!card || card.pm) return startedSessions.start(callerId, args);
        workspace.upsertSession({ ...card, pm: true });
        try {
          return await startedSessions.start(callerId, args);
        } finally {
          const now = { ...(find() ?? card) };
          delete now.pm;
          workspace.upsertSession(now);
        }
      };
      g.__switchboardWorkerReport = (callerId, outcome, summary) => startedSessions.report(callerId, outcome, summary);
    }
    const busHost = new BusHost({
      starts: {
        start: (callerId, args) => startedSessions.start(callerId, args),
        report: (callerId, outcome, summary) => startedSessions.report(callerId, outcome, summary),
        close: (callerId, ref, args) => startedSessions.close(callerId, workerSleep.refOf(ref), args),
      },
      pm: pmSessions,
      stateDir,
      queries: busQueries,
      delivery: siblingDelivery,
      blackboard,
      // a session's AI writes its OWN card's note (#1544); `cardIdForLive` is
      // late-bound, and no bus call can arrive before a session exists
      notes: aiNotes,
      log: busLog,
    });
    // The e2e seam for the AI's half of the note (#1544), like #765's above:
    // the fake provider has no bus, so a spec plays the agent's tool call here,
    // through the production handler. `SWITCHBOARD_E2E_NOTE_BUS` also tells
    // "Let Claude write it" that the session has the tools, so its prompt is
    // really sent. Non-packaged builds only.
    const e2eNoteBus = !app.isPackaged && !!process.env.SWITCHBOARD_E2E_NOTE_BUS;
    if (e2eNoteBus) {
      (globalThis as { __switchboardSetSessionNote?: BusNotes['set'] }).__switchboardSetSessionNote = (liveId, text) =>
        aiNotes.set(liveId, text);
      // and the agent's `set_waiting_note` (#1544 part 4), refused while the switch is off
      (globalThis as { __switchboardSetWaitingNote?: BusNotes['setWaiting'] }).__switchboardSetWaitingNote = (
        liveId,
        text
      ) => aiNotes.setWaiting(liveId, text);
    }
    // A card's sticky note (#1544). Main window only, like the sibling push:
    // a popout renders in the opener's realm, so one push reaches both.
    registerNoteIpc({
      broker,
      log: notesLog,
      store: workspace,
      knownCard: (cardId) => workspace.listSessions().some((s) => s.id === cardId),
      push: pushNote,
      waiting: waitingNotes,
      // the idle note's switch and threshold (#1618)
      idle: {
        get: () => workspace.getIdleNotes(),
        set: (next) => workspace.setIdleNotes(next),
      },
      // "Let Claude write it": only a session whose AI has the switchboard tools
      ask: {
        cardFor: (liveId) => cardIdForLive(liveId),
        hasBus: (liveId) => e2eNoteBus || busHost.endpointFor(liveId) !== null,
        submit: (liveId, text) => {
          // a click on the card is a person watching it, exactly as a typed
          // prompt is (`sessions:submitPrompt`): a dispatched session stops
          // being treated as unattended (P2-E13-03)
          streamPermissions.clearDispatched(liveId);
          return Promise.resolve(manager.submitPrompt(liveId, text));
        },
      },
    });

    broker.handle('git:status', (_e, folder: string, withStats?: unknown) =>
      knownFolder(folder)
        ? // `withStats` is the Changes tab asking for the per-file `+/−` (E24 Git
          // v2 item 7). Opt-in because this channel is also the card header's
          // changed-count poll, which draws no numbers — see `status()`'s own
          // note. Coerced rather than trusted: it decides whether two more `git
          // diff` invocations run, and nothing else.
          gitService.status(folder, undefined, withStats === true)
        : // A REFUSAL, AND IT SAYS SO (#785 review). This was a bare
          // `{ isRepo: false }`, which the pane drew as "Not a git repository"
          // for a folder switchboard declined to read — the same lie #785 is
          // about, sitting one layer above the fix. Low reachability (the
          // renderer only asks about folders in this workspace), which is
          // exactly how it survived the ticket that named it.
          {
            isRepo: false,
            unreadable: 'switchboard only reads git for folders it has open as a session',
            files: [],
          }
    );
    // Which changed files `.gitattributes` marks generated (issue 1827), so the
    // all-changes panel can start them folded. Scoped like `git:status`; a
    // folder it may not read, a list it will not take, or a git that could not
    // say all answer `null`, and the panel folds by filename alone (fail-open).
    broker.handle('git:generatedPaths', (_e, folder: string, paths: unknown) => {
      const list = attrPathList(paths);
      return knownFolder(folder) && list ? gitService.generatedPaths(folder, list) : null;
    });
    // What changed inside ONE submodule (issue 1615), asked when the Changes
    // tab's submodule row is expanded. Scoped like `git:status`; the path is a
    // claim the service checks against the index, and it refuses with a reason.
    broker.handle('git:submodule', (_e, folder: string, subPath: unknown) =>
      knownFolder(folder)
        ? gitService.submoduleChanges(folder, subPath)
        : { state: 'unreadable', reason: 'switchboard only reads git for folders it has open as a session' }
    );
    // The commit history (E24 Git v2 item 1, §5.7) — the History tab's engine.
    //
    // Scoped by `knownFolder` like `git:status`, and it REFUSES WITH A REASON for
    // the same cause #785 gave above: a bare empty answer here would draw as
    // "this repository has no history", which is a confident wrong answer about
    // the user's project rather than an admission that switchboard declined.
    //
    // The query is caller-supplied and every field of it is clamped or validated
    // in `logArgs` — the limit against `MAX_LOG_LIMIT`, the refs against a
    // pattern, the path forced behind `--`. Nothing from the renderer reaches
    // argv unchecked.
    broker.handle('git:log', (_e, folder: string, query: unknown) =>
      knownFolder(folder)
        ? gitService.log(folder, isLogQuery(query) ? query : {})
        : {
            isRepo: false,
            unreadable: 'switchboard only reads git for folders it has open as a session',
            commits: [],
          }
    );
    // What one commit changed (E24 Git v2 item 4). Scoped like its siblings, and
    // it REFUSES WITH A REASON rather than an empty list: a bare `[]` would draw
    // as "this commit changed nothing", which is the confident wrong answer the
    // empty-tree fallback exists to avoid two layers down.
    broker.handle('git:commitFiles', (_e, folder: string, commit: unknown) =>
      knownFolder(folder) && isCommitRef(commit)
        ? gitService.commitFiles(folder, commit)
        : {
            files: [],
            unreadable: knownFolder(folder)
              ? 'switchboard could not read that commit reference'
              : 'switchboard only reads git for folders it has open as a session',
          }
    );
    // One file at two revisions. Path-scoped exactly as `git:fileVersions` is —
    // the revisions are validated rather than trusted, because they reach argv.
    broker.handle(
      'git:fileVersionsAt',
      (_e, folder: string, file: string, left: unknown, right: unknown) => {
        if (!knownFolder(folder)) return { original: '', modified: '' };
        if (!isRev(left) || !isRev(right)) return { original: '', modified: '' };
        const resolved = path.resolve(folder, file);
        if (
          resolved !== path.resolve(folder) &&
          !resolved.startsWith(path.resolve(folder) + path.sep)
        ) {
          return { original: '', modified: '' };
        }
        return gitService.fileVersionsAt(folder, file, left, right);
      }
    );
    // ── THE WRITE HALF (E24 Git v2 item 12) ─────────────────────────────────
    //
    // ⚠️ **SCOPED BY `knownFolder` LIKE EVERY READ, AND THE SAME SENTENCE IS THE
    // REFUSAL** — but the shape of the answer is different: a read that is
    // refused hands back an empty-but-valid payload so a pane can draw nothing,
    // while a write that is refused must say SO, because the user pressed a
    // button and something has to tell them it did not happen.
    //
    // ⚠️ **AND THE PATHS ARE VALIDATED IN THE SERVICE, NOT HERE.** `writePaths`
    // refuses a path that leaves the folder or that git would read as pathspec
    // magic, all-or-nothing, and it does so at the one place that knows what a
    // refusal means for a write. Re-stating the rule in this file would be the
    // second copy that `git-paths.ts` exists to prevent.
    const writeScope = (folder: string): GitWriteResult | null =>
      knownFolder(folder)
        ? null
        : {
            ok: false,
            applied: 0,
            reason: 'switchboard only runs git for folders it has open as a session',
          };
    broker.handle('git:stage', (_e, folder: string, paths: unknown) => {
      const refusal = writeScope(folder);
      if (refusal) return refusal;
      return gitService.stage(folder, asPathList(paths));
    });
    broker.handle('git:unstage', (_e, folder: string, paths: unknown) => {
      const refusal = writeScope(folder);
      if (refusal) return refusal;
      return gitService.unstage(folder, asPathList(paths));
    });
    // ⚠️ **THE DESTRUCTIVE ONE.** The confirm lives in the renderer (it is a
    // question for a human, and main has no one to ask), and what main owes is
    // that nothing ambiguous gets through: `discard` re-reads `status` itself to
    // classify, refuses a conflicted path by name, and never passes `-d` to
    // `clean` so a directory cannot be removed.
    broker.handle('git:discard', (_e, folder: string, paths: unknown) => {
      const refusal = writeScope(folder);
      if (refusal) return refusal;
      return gitService.discard(folder, asPathList(paths));
    });
    // The commit itself (E24 Git v2 item 13). The message is a string here and
    // becomes git's STDIN in the service — never argv.
    broker.handle('git:commit', (_e, folder: string, message: unknown, opts: unknown) => {
      const refusal = writeScope(folder);
      if (refusal) return refusal;
      // ⚠️ **THE FLAGS ARE READ AS BOOLEANS, ONE AT A TIME, RATHER THAN SPREAD.**
      // Spreading whatever arrived would let a renderer bug — or a Phase-4
      // contribution — put any key into `CommitOptions`, and the first one that
      // became a git flag would be an argv injection. `--amend` in particular
      // rewrites history, so it has to be something that was explicitly asked
      // for and not something that merely appeared in an object.
      const o = (opts ?? {}) as Record<string, unknown>;
      return gitService.commit(folder, message, {
        amend: o.amend === true,
        signoff: o.signoff === true,
        noVerify: o.noVerify === true,
      });
    });
    // Partial staging (E24 Git v2 item 14). `hunks` reads the diff a patch is
    // synthesised from; `applyPatch` stages it into the INDEX ONLY.
    // ── Branch and sync (E24 Git v2 item 15) ────────────────────────────────
    //
    // ⚠️ **THE THREE NETWORK VERBS ARE SCOPED BY `knownFolder` LIKE EVERYTHING
    // ELSE, AND THAT IS WHAT STOPS THEM BEING A GENERAL-PURPOSE NETWORK DOOR.**
    // They talk to whatever remote the user's own repository names — not to a URL
    // anybody can pass in, because there is no URL parameter anywhere here. That
    // is deliberate: `remote add` is not offered, so the set of hosts switchboard
    // can reach is exactly the set the user already configured with git.
    broker.handle('git:fetch', (_e, folder: string) => {
      const refusal = writeScope(folder);
      return refusal ?? gitService.fetch(folder);
    });
    broker.handle('git:pull', (_e, folder: string) => {
      const refusal = writeScope(folder);
      return refusal ?? gitService.pull(folder);
    });
    broker.handle('git:push', (_e, folder: string, opts: unknown) => {
      const refusal = writeScope(folder);
      if (refusal) return refusal;
      // One flag, read as a boolean — the rule `git:commit` records. Publishing a
      // branch is not something that should happen because a key appeared in an
      // object.
      const o = (opts ?? {}) as Record<string, unknown>;
      return gitService.push(folder, { setUpstream: o.setUpstream === true });
    });
    broker.handle('git:checkout', (_e, folder: string, branch: unknown) => {
      const refusal = writeScope(folder);
      return refusal ?? gitService.checkout(folder, branch);
    });
    broker.handle('git:createBranch', (_e, folder: string, name: unknown, from: unknown) => {
      const refusal = writeScope(folder);
      // The NAME and the SOURCE are both validated in the service, which is where
      // the branch-name rule lives — re-stating it here would be the second copy
      // `git-paths.ts` exists to argue against.
      return refusal ?? gitService.createBranch(folder, name, from);
    });
    broker.handle('git:hunks', (_e, folder: string, file: string) =>
      knownFolder(folder)
        ? gitService.hunks(folder, file)
        : {
            unreadable: 'switchboard only runs git for folders it has open as a session',
            hunks: [],
          }
    );
    broker.handle('git:applyPatch', (_e, folder: string, patch: unknown, opts: unknown) => {
      const refusal = writeScope(folder);
      if (refusal) return refusal;
      // ⚠️ **THE FLAGS ARE READ ONE AT A TIME, never spread** — the same rule
      // `git:commit` records. `--unidiff-zero` in particular disables apply's
      // context check, so it must be something explicitly asked for and not
      // something that merely appeared in an object.
      const o = (opts ?? {}) as Record<string, unknown>;
      return gitService.applyPatch(folder, typeof patch === 'string' ? patch : '', {
        reverse: o.reverse === true,
        zeroContext: o.zeroContext === true,
      });
    });
    broker.handle('git:fileVersions', (_e, folder: string, file: string) => {
      // scope to a known folder AND forbid escaping it (path traversal)
      if (!knownFolder(folder)) return { original: '', modified: '' };
      const resolved = path.resolve(folder, file);
      if (resolved !== path.resolve(folder) && !resolved.startsWith(path.resolve(folder) + path.sep)) {
        return { original: '', modified: '' };
      }
      return gitService.fileVersions(folder, file);
    });
    // `fs:read` — the document viewer's door to a file (P2-E16-01, §5.30).
    //
    // The roots are the folders of the sessions that are OPEN, and "open" here
    // means EVERY CARD in the workspace, not just the ones with a live process:
    // the daily case this epic exists for is reading `PROGRESS.md` for a
    // project whose card is sitting there suspended, and a scope built from
    // `manager.list()` alone would refuse exactly that. `knownFolder` above is
    // narrower on purpose — a git status shells out against a live session's
    // repo — and the two are different questions, so they are two lists.
    const fsLog = createLogger(sink, 'fs');
    const readScope = new ReadScope({
      sessionFolders: () => [
        ...manager.list().map((s) => s.identity.folder),
        ...workspace.listSessions().flatMap((s) => (s.workFolder ? [s.identity.folder, s.workFolder] : [s.identity.folder])),
      ],
      log: fsLog,
    });
    // P2-E16-02 hands the same object the picker: `Open file…` is the only
    // thing that widens this scope, so the widening lives WITH the scope rather
    // than in a second module that would need a reference to it. `getWindow` is
    // the modal's parent, and is a thunk for the reason every other one here is
    // — `currentWindow` is reassigned on macOS re-activate.
    // …and P2-E16-04 hands back a handle, because the live-re-render watch owns
    // OS resources (one directory watch and one stat timer per open document)
    // that have to go down with the app like every other watcher here.
    const fsIpc = registerFsIpc({
      broker,
      log: fsLog,
      scope: readScope,
      git: gitService,
      editingAllowed,
      appData: () => app.getPath('userData'),
      knownBy: (real) =>
        knowersOf(
          real,
          manager.list().flatMap((s) => {
            const writer = writerFor(s.id);
            return writer
              ? [{ liveId: s.id, writer, folder: s.identity.folder, blocks: streamFeed.blocks(s.id) }]
              : [];
          }),
          (f) => {
            const at = readScope.resolve(f);
            return at.ok ? at.path : null;
          }
        ),
      getWindow: () => currentWindow,
      // Help ▸ User manual. The installer copies `docs/manual` beside the app
      // as REAL FILES (`extraResources` in electron-builder.js) rather than
      // into the asar: the read scope decides on `realpath`, the viewer follows
      // the file with a directory watch, and Open externally hands a path to
      // another program — none of which an archive member can answer. A dev run
      // reads the repo's own copy, so the page being written is the page shown.
      manualDir: () =>
        bundledManualDir({
          packaged: app.isPackaged,
          resourcesPath: process.resourcesPath,
          appPath: app.getAppPath(),
        }),
    });
    // the Search view (issue 2094); its processes go down with the app
    const fileSearch = registerFileSearchIpc({
      broker,
      log: fsLog,
      scope: readScope,
      getWindow: () => currentWindow,
      binary: () =>
        ripgrepBinary({
          packaged: app.isPackaged,
          resourcesPath: process.resourcesPath,
          appPath: app.getAppPath(),
        }),
    });
    app.on('will-quit', () => fileSearch.stopAll());
    // E43 step 4c: web pages, each in a boxed window of its own (issue 2090)
    const htmlPreviews = registerHtmlPreviewIpc({
      broker,
      log: fsLog,
      scope: readScope,
      getWindow: () => currentWindow,
      fromPartition: (name) => session.fromPartition(name),
      createWindow: (options) => new BrowserWindow(options),
      // looked up per call, so an e2e stub in main is what runs
      openExternal: (url) => shell.openExternal(url),
      writeClipboard: (text) => clipboard.writeText(text),
      processMemory: () => app.getAppMetrics(),
    });
    app.on('quit', () => htmlPreviews.closeAll());
    // E43 step 6a: which session wrote a file that is open here, by the name on its card
    const writerFor = (liveId: string): FileWriter | null => {
      const card = cardIdForLive(liveId);
      const name =
        workspace.listSessions().find((s) => s.id === card)?.identity.title ?? manager.get(liveId)?.identity.title;
      return name ? { session: card ?? liveId, name } : null;
    };
    sessionWroteFile = (liveId, write) => {
      const writer = writerFor(liveId);
      if (writer) void fsIpc.sessionWrote(writer, write);
    };
    // E43 step 6c: and which files it is writing at this moment. A session with no
    // name any more still has to be able to say that it is done.
    sessionEditsFiles = (liveId, files) => {
      const folder = manager.get(liveId)?.identity.folder;
      fsIpc.sessionEditing({
        liveId,
        writer: writerFor(liveId) ?? { session: liveId, name: '' },
        files: files.flatMap((f) => (path.isAbsolute(f) ? [f] : folder ? [path.resolve(folder, f)] : [])),
      });
    };
    // E43 step 5: the closing question's two halves (`unsaved-files.ts`)
    broker.handle('fs:unsaved', (_e, files: unknown) => unsavedFiles.report(files));
    broker.handle('fs:saveAllDone', (_e, answer: unknown) => {
      const { id, left } = (answer ?? {}) as { id?: unknown; left?: unknown };
      unsavedFiles.saved(id, left);
    });
    // Links to other apps in a reply (#1658): asked the first time, then only
    // the kinds the user said "Always" to. `shell.openExternal` looked up per
    // call, never captured, so the e2e suite's stub in main is what runs.
    registerAppLinksIpc({
      broker,
      log: createLogger(sink, 'links'),
      store: fileAppLinkStore(app.getPath('userData')),
      openExternal: (url) => shell.openExternal(url),
    });
    // …and the backstop: Chromium's OWN way of handing a link to another app
    // (a navigation to an unknown scheme that no handler prevented) asks this
    // permission, and Electron grants it when nobody answers. Refused, so the
    // only road to another app is `links:openApp` above. Every other
    // permission is answered exactly as before (granted).
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) =>
      callback(permissionAllowed(permission))
    );
    // Pictures inside a rendered document (#1080, §5.30): the one scheme
    // `img-src` allows beyond our own origin, answered from the SAME read scope
    // `fs:read` uses. On the default session's protocol, which is the session
    // the main window and every dockview popout live in. Fail-open: if the
    // registration throws, pictures fall back to chips and nothing else moves.
    //
    // A WEB PAGE asked for through it is answered with a picture main draws
    // (#1239), in a hidden window that runs no script and reaches no network:
    // `fs/page-snapshot.ts`. The window is made on first use, not here.
    try {
      const pageShots = createPageShots({
        render: electronPageRenderer({
          fromPartition: (partition) => session.fromPartition(partition),
          createWindow: (options) => new BrowserWindow(options),
          scope: readScope,
          log: fsLog,
        }),
        log: fsLog,
      });
      // A PICTURE FROM THE CONVERSATION (#1240) is answered on the same scheme
      // by handle, as a thumbnail drawn here: twice the box it is shown in, so
      // it is sharp on a dense display and still a few kilobytes.
      const drawIn =
        (boxWidth: number, boxHeight: number): DrawThumbnail =>
        (bytes, type) => {
          const picture = nativeImage.createFromBuffer(bytes);
          if (picture.isEmpty()) return null;
          const { width, height } = picture.getSize();
          const scale = Math.min(1, (boxWidth * 2) / width, (boxHeight * 2) / height);
          // already small: what arrived is the thumbnail
          if (scale >= 1) return { body: bytes, mime: type };
          const small = picture.resize({
            width: Math.max(1, Math.round(width * scale)),
            height: Math.max(1, Math.round(height * scale)),
            quality: 'good',
          });
          return type === 'image/jpeg'
            ? { body: small.toJPEG(85), mime: 'image/jpeg' }
            : { body: small.toPNG(), mime: 'image/png' };
        };
      const feed = createFeedPictureAnswer({
        store: feedPictures,
        log: fsLog,
        draw: drawIn(FEED_THUMB_WIDTH, FEED_THUMB_HEIGHT),
      });
      // A FILE A SESSION SENT (issue 2358): named by handle as well, found in the
      // list main wrote from the CLI's own call, and drawn larger.
      const sentFileService = createSentFiles({
        store: sentFiles,
        log: fsLog,
        draw: drawIn(SENT_PICTURE_MAX_WIDTH, SENT_PICTURE_MAX_HEIGHT),
        grant: (real) => readScope.addSent(real),
      });
      broker.handle('feed:sentFile', (_e, id: unknown) => sentFileService.look(id));
      broker.handle('feed:openSentFile', (_e, id: unknown) => sentFileService.open(id));
      registerDocImageProtocol(protocol, {
        scope: readScope,
        log: fsLog,
        page: pageShots,
        feed,
        sent: (url) => sentFileService.picture(url),
      });
    } catch (err) {
      fsLog.warn('document image scheme could not be registered', { error: errorText(err) });
    }
    // ...and opened at full size by handle. The copy the system's viewer reads
    // is written under the app's own data folder (never the shared temp
    // folder, which on Linux anybody can write to), and the folder is emptied
    // now and again at quit.
    const feedPictureDir = path.join(app.getPath('userData'), 'feed-pictures');
    emptyFeedPictureDir(feedPictureDir);
    app.once('quit', () => emptyFeedPictureDir(feedPictureDir));
    broker.handle('feed:openPicture', (_e, id: unknown) =>
      openFeedPicture(id, {
        store: feedPictures,
        dir: feedPictureDir,
        openPath: (file) => shell.openPath(file),
        log: fsLog,
      })
    );
    // the CLI's summary behind a compaction divider, on request (#1374)
    broker.handle('feed:compactionSummary', (_e, id: unknown) => compactionSummaryAnswer(compactionSummaries, id));
    broker.handle('notifications:getPrefs', () => workspace.getNotificationPrefs());
    broker.handle('notifications:setPrefs', (_e, p: Partial<NotificationPrefs>) => {
      workspace.setNotificationPrefs(p);
      return workspace.getNotificationPrefs();
    });
    // P2-E14-05b. Quiet hours' whole job is to do nothing, which makes it the
    // one feature a user cannot tell is working — so the dialog can ask whether
    // the window is open RIGHT NOW (main owns the clock) and how many events it
    // has held. The list itself belongs to #483's digest; this is the count.
    broker.handle('notifications:quietState', (): QuietState => {
      const prefs = workspace.getNotificationPrefs();
      const window = quietWindowOf(prefs);
      return {
        window,
        active: inQuietWindow(window, clock()),
        heldCount: workspace.countSuppressed(),
      };
    });
    // NO `settings:*AutoTrust` (#952). The pair read and wrote the folder-trust
    // setting for the title-bar chip. Both the chip and the setting's only
    // consumer — the `~/.claude.json` pre-write, which ran for PTY spawns alone —
    // went with the transport, so an open channel over an unread value would have
    // been an invitation to wire it back up.
    // §5.5 Level 3, experimental and off by default (P2-E11-12). `=== true` for
    // the reason every setter on this file uses it: an absent or non-boolean
    // argument must read as OFF rather than as truthy — the `mcp_toggle` hazard
    // `providers/claude-protocol.ts` documents, applied to our own wire.
    broker.handle('settings:getExperimentalFork', () => workspace.getExperimentalFork());
    broker.handle('settings:setExperimentalFork', (_e, on: boolean) => {
      workspace.setExperimentalFork(on === true);
      return workspace.getExperimentalFork();
    });
    // Detailed performance capture (#923), same `=== true` coercion and the
    // same "answer with what was stored" contract.
    broker.handle('settings:getPerfCapture', () => workspace.getPerfCapture());
    broker.handle('settings:setPerfCapture', (_e, on: boolean) => {
      workspace.setPerfCapture(on === true);
      const now = workspace.getPerfCapture();
      // The file follows the switch immediately rather than at the next launch:
      // the owner flips this on BECAUSE something is slow right now, and a
      // capture that only starts after a restart misses exactly that.
      perfCapture.setEnabled(now);
      return now;
    });
    // ── MANUAL DISPATCH (P2-E13-03, §5.15 Trigger 1) ────────────────────────
    //
    // BEFORE `registerSessionIpc`, because the spawn path collects briefings from
    // the registry this returns — and only the two of them together make a
    // dispatch: this half composes one, that half runs it.
    //
    // Every dependency is the thing the rest of the app already uses for the same
    // job, which is `SiblingDelivery`'s rule two hundred lines up and matters more
    // here: the whole premise of #947's briefing is that a dispatched session is
    // handed the SAME text an agent pulling context would get, so a second
    // derivation of any of this would be a second answer to one question.
    //
    //   * `queries` is `sessionQueries` — the one instance `@Name`, the bus's
    //     `list_sessions` and `get_session_diff` all resolve through, so `@Beta`
    //     means one session whether you dispatch to it, read it or write to it.
    //   * `experimentalFork` is the SAME THUNK `sessions:create` is given below.
    //     `DispatchGates.forkEnabled` warns that the failure mode is not a missing
    //     flag but a CACHED `true` — a menu offering a row that refuses the moment
    //     it is clicked — and one thunk read at both moments is how that stays
    //     impossible rather than merely unlikely.
    //   * `conversationIdFor` reads the LIVE record, not the persisted card: a
    //     fork adopts the conversation this session is in right now, and the
    //     record is the only thing that knows the CLI's own id for it.
    //   * `providers` is the registry's own list (#1296, "Run it on"). This
    //     replaced a `targetProviderId` pinned to `defaultProviderId`, which was
    //     right while a dispatch had no AI choice: the target is now the user's
    //     pick or the author's own AI, refused if it is not on this list, and
    //     carried to `sessions:create` on the pending dispatch. `fork-adoption`
    //     still refuses a provider mismatch (§5.5 — transcript formats are not
    //     interchangeable), now against the real target rather than the default.
    //   * `loginStateOf` reads the AI CATALOG's last detection (#1291) — the
    //     same answer Settings → AIs shows, produced by each provider's own
    //     `detect` at startup and after an in-app login. A read, not a probe: no
    //     child process per dialog open. No detection yet (startup still
    //     running, or an AI with no `detect`) is `unknown`: not dimmed, not
    //     refused.
    const dispatches = registerDispatchIpc({
      broker,
      log: createLogger(sink, 'dispatch'),
      listTemplates: () => workspace.listDispatchTemplates(),
      contextDeps: {
        queries: sessionQueries,
        experimentalFork: () => workspace.getExperimentalFork(),
        conversationIdFor: (sessionId) => manager.get(sessionId)?.nativeSessionId ?? null,
      },
      taskStatementOf: (sessionId) => {
        const answer = sessionQueries.taskStatement(sessionId);
        return answer.ok ? answer.value.text : undefined;
      },
      experimentalFork: () => workspace.getExperimentalFork(),
      providers: () =>
        registry
          .list('provider-adapter')
          .map((p) => ({ id: p.manifest.id, name: p.manifest.displayName })),
      loginStateOf: (providerId) =>
        Promise.resolve(
          aiCatalog.list().find((i) => i.providerId === providerId)?.detection?.login ?? 'unknown'
        ),
      // The e2e seam for the briefing's lifetime (#1378): the real one is 15
      // minutes, which no spec can wait out. Non-packaged builds only — the rule
      // `SWITCHBOARD_BIND_GIVEUP_MS` follows.
      ttlMs: app.isPackaged ? undefined : positiveMs(process.env.SWITCHBOARD_DISPATCH_TTL_MS),
    });
    // ── THE ROUND-TRIP (P2-E13-05, §5.15) — Phase 2 exit criterion 5 ────────
    //
    // Here rather than inside `registerSessionIpc` because it is the join of two
    // things that file does not have together: the reviewer's Feed blocks and
    // the sibling delivery that carries the report to the author. The session IPC
    // gets a narrowed `Pick` of it for the three moments only it can see (a
    // briefing landing, a status ending, a teardown).
    //
    //   * `blocks` is `streamFeed.blocks` — THE SAME BLOCKS ON THE REVIEWER'S
    //     CARD, so what is injected is what the user can read. A dispatch is
    //     refused before the spawn unless its transport is `stream` (#948), which
    //     is what makes that source safe to assume.
    //   * `raise` is `EventFeed.dispatchResult`, which files the row under the
    //     AUTHOR — the item's first done-when, and the reason the feed grew a
    //     kind that is not a status.
    //   * `send` is `siblingDelivery.send`, unchanged and unwrapped: §5.4's
    //     never-auto-execute rule, #765's auto-accept toggle, the loop breaker
    //     and the forgery-proof header all apply to an injected finding exactly
    //     as they apply to anything else one session sends another.
    const dispatchResults = new DispatchResults({
      blocks: (sessionId) => streamFeed.blocks(sessionId),
      raise: (author, dispatch) => feed.dispatchResult(author, dispatch),
      stillUp: (author, reviewer) => feed.resultIsUp(author, reviewer),
      send: (from, to, text) => siblingDelivery.send(from, to, text),
      log: createLogger(sink, 'dispatch'),
    });
    // The row's one button. A handle in, a receipt out; everything it can refuse
    // is refused with a reason the row prints, which is #765's "never silently
    // dropped" applied to the same delivery from the other end.
    owedReview = (liveId) => dispatchResults.owes(liveId);
    broker.handle('dispatch:inject', (_e, reviewer: unknown) => dispatchResults.inject(reviewer));
    // A session writing its own `@Name` handoff (#1126). The same two things
    // Dispatch's round-trip stands on — the manager's `submitPrompt` and the
    // Feed's own blocks — and reachable only from the composer's IPC below:
    // nothing on the bus can ask a session to do this.
    const handoffs = new HandoffRequests({
      // ⚠️ UNDEFINED FOR A SESSION WHOSE PROCESS HAS GONE, whatever its record's
      // last status says — see `HandoffDeps.status`. A cleanly exited session
      // still reads `done` and still has a handle that swallows a send.
      status: (sessionId) => {
        const record = manager.get(sessionId);
        return record && record.exitCode === null ? record.status : undefined;
      },
      submit: (sessionId, text) => manager.submitPrompt(sessionId, text),
      blocks: (sessionId) => streamFeed.blocks(sessionId),
      log: createLogger(sink, 'handoff'),
    });
    manager.onStatusChange((change) => handoffs.noteStatus(change));
    manager.onSessionExit((e) => handoffs.noteGone(e.sessionId));
    // The labeler's own log subsystem: see `labelerFor` below.
    const aiLabelLog = createLogger(sink, 'ai-label');
    // a card whose folder was renamed or moved, taken to its new one (issue 2190)
    const movedFolders = new MovedFolders({
      cards: {
        list: () => workspace.listSessions(),
        upsert: (s) => workspace.upsertSession(s),
        saveNow: () => workspace.save(),
      },
      running: (cardId) => liveNow(cardId) !== null,
      capabilitiesOf: (providerId) => registry.resolve('provider-adapter', providerId)?.capabilities,
      providerName: (providerId) => registry.resolve('provider-adapter', providerId)?.manifest.displayName,
      git: gitService,
      queue: worktreeGitQueue,
      projects: { list: () => workspace.listProjects(), upsert: (p) => workspace.upsertProject(p) },
      movePins: (where) => workspace.movePinnedFolders(where),
      movePmJobs: (moved, where) =>
        pmSessions.foldersMoved(
          workspace.listSessions().map((s) => s.id),
          moved,
          where
        ),
      changed: () => broker.send(currentWindow, 'sessions:cardsChanged', undefined),
      log: createLogger(sink, 'moved-folder'),
    });
    registerMovedFolderIpc(broker, movedFolders);
    const sessionIpc: SessionIpcHandle = registerSessionIpc({
      manager,
      // the context meter's instruction-file list opens in the viewer (#1739)
      grantInstructionFiles: (paths) => readScope.addReported(paths),
      streamPermissions,
      streamCommands,
      streamModel,
      streamMode,
      streamApiKey,
      streamFastMode,
      streamPlanLimit,
      continueAtReset,
      streamBackground,
      streamWorkers,
      startedSessions: withPmStarts(startedSessions, pmSessions, cardWaker, workerSleep, streamSchedules, {
        refusals: workerRefusals,
        modes: startedModes,
        ais: workerAis,
        held: heldWorkers,
      }),
      onUserPrompt: (cardId, from, during) => pmSessions.heard(cardId, from, during),
      noteRepo: (cardId, folder) => movedFolders.noteStarted(cardId, folder),
      streamSuggestions,
      promptSuggestions: {
        on: () => workspace.getPromptSuggestions(),
        setOn: (on: boolean) => workspace.setPromptSuggestions(on),
      },
      streamRemoteControl,
      phoneName: (cardId) => pmSessions.phoneName(cardId),
      remoteControlAuto: {
        on: () => workspace.getRemoteControlAuto(),
        setOn: (on: boolean) => workspace.setRemoteControlAuto(on),
      },
      // Settings ▸ AIs ▸ Claude ▸ Extra command-line options (issue 1651)
      claudeExtraArgs: {
        get: () => workspace.getClaudeExtraArgs(),
        set: (lines: string[]) => workspace.setClaudeExtraArgs(lines),
      },
      // the card's kept level, from the same persisted blob the window writes (issue 1875)
      savedEffort: (cardId: string) => savedEffortIn(workspace.getUi(), cardId),
      streamFeed,
      hooks,
      bus: busHost,
      transcripts,
      feed,
      broker,
      log: createLogger(sink, 'ipc'),
      getWindow: () => currentWindow, // reassigned on macOS re-activate
      // #531: a folder picker opened from a popped-out session is parented to
      // THAT window. `popoutWindows` is main's own registry, filled from
      // `did-create-window` and keyed by the dockview group in the frame name
      // — so a renderer-supplied id can only ever select a window we already
      // made, or nothing.
      getPopoutWindow: (groupId) => {
        const hit = popoutWindows.find((p) => p.groupId === groupId);
        return hit && !hit.win.isDestroyed() ? hit.win : null;
      },
      autoLabels: () => workspace.getAutoLabels(),
      setAutoLabels: (on) => workspace.setAutoLabels(on),
      // AI-written task labels (#758). A thunk for `experimentalFork`'s reason
      // and one more: this one SPENDS the owner's subscription, so the value
      // read at the moment a turn ends is the only one that may authorise a
      // run — never a copy taken when the app started.
      aiLabels: () => workspace.getAiLabels(),
      setAiLabels: (on) => workspace.setAiLabels(on),
      // #877. Thunks for the same reason as the pair above: the size can change
      // while cards are on screen, and the next render must see that rather than
      // a value read at wiring time.
      taskLabelSize: () => workspace.getTaskLabelSize(),
      setTaskLabelSize: (size) => workspace.setTaskLabelSize(size),
      // Its own log subsystem, not `ipc`: a labeler that starts failing (a rate
      // limit, a CLI upgrade that renames a flag) should be findable without
      // reading every IPC line, and this is the one path that spends money.
      //
      // Through the card's own provider since #1288 (`labels` capability; Claude's
      // is the contained `claude -p` on haiku). An AI without one gets no AI label.
      //
      // The logger is built ONCE, above, not per call: a label run happens on
      // every finished turn across every open session, and minting a logger
      // each time is pure churn for the life of the app.
      labelerFor: (providerId: string) => {
        const labels = registry.resolve('provider-adapter', providerId)?.capabilities?.labels;
        return labels ? (req: Parameters<typeof labels.run>[0]) => labels.run(req, { log: aiLabelLog }) : undefined;
      },
      // ...and what each run spent goes into the status bar's total, in the
      // same tally as the automatic idle note's (#1880)
      onSideCallUsage: (usage, providerId) => countSideCall(usage, providerId, (msg, meta) => aiLabelLog.warn(msg, meta)),
      // #1419: the excerpt the labeler reads names the AI's replies the way
      // `get_session_output` does — the same function, not a copy of it.
      aiNameFor,
      // §5.5 Level 3 (P2-E11-12). A thunk, not a snapshot: the flag can be
      // turned off while cards are open, and the next fork request must see
      // that rather than a value read at wiring time.
      experimentalFork: () => workspace.getExperimentalFork(),
      // Where the spawn path collects a prepared briefing (P2-E13-03). `peek` then
      // `consume`, and the split is why it is the whole registry rather than one
      // function — see `DispatchRegistry`.
      dispatches,
      // ...and where the round-trip is opened, harvested and closed (P2-E13-05).
      dispatchResults,
      isProjectPm: (cardId) => projectPms.isProjectPm(cardId),
      persist: {
        list: () => workspace.listSessions(),
        upsert: (s) => workspace.upsertSession(s),
        remove: (cardId) => workspace.removeSession(cardId),
        // a change of a card's conversation reaches the disk at once (#1664)
        saveNow: () => workspace.save(),
      },
      capabilitiesOf: (providerId) =>
        registry.resolve('provider-adapter', providerId)?.capabilities,
      isRegisteredProvider: (providerId) => !!registry.resolve('provider-adapter', providerId),
      // what the AI-switch divider calls each AI (#1294)
      providerName: (providerId) => registry.resolve('provider-adapter', providerId)?.manifest.displayName,
      // THE BRIEFING (#1295): the §5.5 Level-2 handoff, mechanical, built from
      // the conversation the card left and kept byte-exact for "see what it was
      // told". Through each provider's declared capabilities only.
      ...(() => {
        const briefings = createBriefingHost({
          root: path.join(app.getPath('userData'), 'briefings'),
          capabilitiesOf: (providerId) => registry.resolve('provider-adapter', providerId)?.capabilities,
          cardTitle: (cardId) => workspace.listSessions().find((s) => s.id === cardId)?.identity.title,
          isPm: (cardId) => pmSessions.isPm(cardId),
          log: createLogger(sink, 'briefing'),
        });
        return {
          aiSwitchBriefing: (req: Parameters<typeof briefings.brief>[0]) => briefings.brief(req),
          briefingText: (ref: unknown) => briefings.read(ref),
          forgetBriefings: (cardId: string) => briefings.forgetCard(cardId),
        };
      })(),
      defaultProviderId,
      repoRoot: (folder) => gitService.root(folder),
      // bounded (#1637 review): this sits under `sessions:cards`, and a git
      // hung on a network drive must not stall every card
      repoCommonDir: (folder) => gitService.commonDir(folder, 5_000),
      // A conversation whose folder is gone (#1643): offer its project's main
      // folder — `reopenFolderIn` has the rule.
      reopenFolderFor: (gone) =>
        reopenFolderIn(gone, workspace.listProjects(), workspace.getProjectDefaults().worktreeRoot ?? worktreeRootDefault),
      // Conversations pinned in History (issue 1657), kept in the workspace file.
      conversationPins: {
        list: (folder) => workspace.pinnedConversations(folder),
        set: (folder, nativeId, pinned) => workspace.setConversationPinned(folder, nativeId, pinned),
        drop: (nativeIds) => workspace.dropPinnedConversations(nativeIds),
      },
      // The user's own command FILES are the provider's to find (#1288,
      // `commandFiles`; Claude's read `.claude/`). Without the capability the
      // composer lists the builtins alone.
      //
      // `warn`: everything this callback carries is a scan that failed and fell
      // open to a shorter list. The line you grep for after "my commands
      // vanished" should not sit at info among routine chatter.
      slashCommands: (folder, providerId) =>
        slashCommandsFor(registry.resolve('provider-adapter', providerId), folder, (msg, meta) =>
          log.app.warn(msg, meta)
        ),
      // why some skills are missing from that popup (#1328) — the provider's to
      // say, through the same capability that scans them
      slashHints: (folder, providerId, opts) =>
        slashHintsFor(
          registry.resolve('provider-adapter', providerId),
          folder,
          (msg, meta) => log.app.warn(msg, meta),
          opts
        ),
      // NO `preferredTransport` (#952). `SWITCHBOARD_TRANSPORT` was the app-wide
      // override — below a card's own choice, above the default (#381) — and it
      // was the last route to the PTY after #873 took the ⋯ menu away. With one
      // transport there is nothing for it to select, so the variable and its
      // parser are gone rather than silently ignored.
      // the sweep reattached a card to a conversation nobody asked it to (#539)
      onHistoryRepair: (repair) => historyRepairs.add(repair),
      // what this start left out of its folder's own settings, or that it left out nothing
      onFolderSettings: (cardId, providerId, ask) => folderSettings.started(cardId, aiNameFor(providerId) ?? providerId, ask),
      // The composer's `@Name` at send (P2-E11-08) — the SAME `sessionQueries`
      // the bus tools answer from, and `renderOutput`'s wording, so a mention
      // and `get_session_output` cannot disagree about a session.
      // The ref is minted against the RECEIVING session (#830): that is the
      // session whose Feed will be asked to fold the block, and a register keyed
      // by anything else would answer a question nobody asked.
      //
      // ASYNC since #1092, for one reason: a brief states which BRANCH the
      // mentioned session's folder is on and how many files it has uncommitted,
      // and asking git is not instant. `mention-git.ts` owns the rules — one
      // read per folder, a short budget, and a folder that does not answer in
      // time is simply not described. Only mentioned sessions are asked about,
      // so a draft with no `@` costs nothing.
      //
      // …and which WORKING TREE each one is in (#1098), the reader's included:
      // "it shares your working tree" is true of `repo/packages/a` and `repo`,
      // and comparing the two folder names cannot see it. Both lookups run side
      // by side under the one budget, so this adds no wait of its own.
      // The ORDER of this — ask nobody if the send will be refused, read each
      // session before asking it, look up git after the wait — is
      // `mention-handoff.ts`, where it has tests. Without the switch it is the
      // plain resolve it always was.
      summaries: () => withSleeping(summariesFrom(manager), cardRows()),
      resolveMentions: (text, ownSessionId, opts) =>
        resolveMentionsWithHandoffs(
          {
            queries: sessionQueries,
            render: renderOutput,
            request: (sourceId, readerId, askedBy) => handoffs.request(sourceId, readerId, askedBy),
            lookup: async (folders, readerFolder) => {
              const [git, tree] = await Promise.all([
                mentionGit.lookup(folders),
                mentionTree.lookup(readerFolder && folders.length > 0 ? [...folders, readerFolder] : []),
              ]);
              return { git: (folder) => git.get(folder), tree: (folder) => tree.get(folder) };
            },
            mint: () => contextRefs.mint(ownSessionId),
            fence: quoted,
          },
          text,
          ownSessionId,
          opts
        ),
      cancelHandoff: (ownSessionId) => handoffs.cancel(ownSessionId),
      handoffTurnEnded: (liveId) => handoffs.consumeHandoffTurn(liveId),
      // The context chip's drop dialog (P2-E11-10) — the SAME `sessionQueries`
      // the bus tools, `@Name` and `get_session_output` answer from, so a chip
      // dragged across the screen and an agent asking about the same session
      // cannot come back with different accounts of it.
      contextOffer: (ref) => {
        const got = sessionQueries.sessionContext(ref);
        return got.ok ? buildContextOffer(got.value) : null;
      },
    });
    // the live -> card join the rules engine scopes by (P2-E14-03)
    cardIdForLive = sessionIpc.cardIdFor;
    liveIdForCard = sessionIpc.liveIdFor;
    labelForLive = sessionIpc.labelFor;
    // …and the permission half a toast needs to name and answer a hold
    // (P2-E14-04). Same late binding, same reason.
    sessionIpcRef = sessionIpc;
    // #719: hold the quit until every Direct session's CLI has shut down.
    // Closing stdin lets the CLI end itself and reap its own MCP servers
    // (~200 ms, measured). One that hangs is tree-killed after the grace. Both
    // need the app still ALIVE: `kill()`'s backstop is a timer, and the tree
    // kill is a child of ours that dies with us. `will-quit` fires after every
    // window has closed, so this adds up to ~3 s of wait behind a window that
    // is already gone, and only when a session was still running.
    //
    // Two things measured the hard way (e2e quit-confirm). Nothing to wait for
    // means no preventDefault at all: the quit is not delayed. And the second
    // `app.quit()` is issued on a fresh TICK. Called from a promise continuation
    // straight after `will-quit`, Electron dropped it silently, with no second
    // `will-quit` and no `quit`, and the app hung for ever with no windows.
    let streamsDrained = false;
    app.on('will-quit', (e) => {
      if (streamsDrained || !streams.hasLive()) return;
      streamsDrained = true;
      e.preventDefault();
      streams
        .shutdownAll()
        .catch(() => {
          /* never rejects; and a quit must not stall on its own cleanup */
        })
        .finally(() => setTimeout(() => app.quit(), 0));
    });
    app.on('quit', () => {
      // The LAST save (#1664). The window's close saved too, but the sessions
      // were still shutting down then (`will-quit` above waits for them), and
      // anything they changed since sat in a debounce that an exiting process
      // never fires: a store save timer is unref'd by design.
      flushAtQuit(workspace, log.app, 'app-quit');
      // A toast offering Allow for a session that is being torn down is a
      // button that can only disappoint. Take them down with the app.
      permissionToasts.withdrawAll();
      streams.killAll();
      hooks.stop();
      // Every bus endpoint down, every token file gone (P2-E11-03). The tokens
      // live in memory, so a crash that skips this leaves only inert files —
      // but a clean quit should not need #290's sweep to finish its job.
      busHost.stop();
      transcripts.stop();
      fsIpc.stop(); // the document viewers' file watches (P2-E16-04)
      updates.stop(); // kills the daily timer; a check in flight becomes a no-op
      health.stop(); // same, for the status-page poll
      cpuHeartbeat.stop(); // the #719 per-process CPU line, and its lag gauge
      eventLoop.stop(); // E21's event-loop histogram (#923)
      processCensus.stop(); // …and the machine-wide process count it asks for
      aiCatalog.dispose(); // a Test or sign-in in flight: abort it, killing what it started
      staticServer?.close();
      scheduleForcedExit();
    });
    app.on('activate', reopenWindow);

    // SWITCHBOARD_AUTOCLOSE=<seconds>: scripted smoke checks (spike pattern)
    const autoclose = Number(process.env.SWITCHBOARD_AUTOCLOSE);
    if (Number.isFinite(autoclose) && autoclose > 0) {
      setTimeout(() => app.quit(), autoclose * 1000);
    }
  })
  .catch((err) => {
    console.error('fatal: app failed to start', err);
    app.exit(1);
  });

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
app.on('quit', () => {
  if (sink) log.app.info('app quit');
});
