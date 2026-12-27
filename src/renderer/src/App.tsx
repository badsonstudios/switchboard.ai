import React, { useEffect, useState, useSyncExternalStore } from 'react';
import {
  applyPreference,
  applyTheme,
  followSystemTheme,
  loadPreference,
  resolveTheme,
  ThemeDefinition,
  ThemePreference,
} from './theme/theme';
import { listThemes } from './extensibility/themes';
import { LanguageChoice, loadLanguage, setLanguage } from './i18n';
import i18next from 'i18next';
import { TitleBar, StatusBar } from './components/chrome';
import { SessionsRail, RailGroup, RailSession } from './components/SessionsRail';
import { OpenProjectDialog } from './components/OpenProjectDialog';
import { rememberEffortSet } from './components/EffortChip';
import { NewWorktreeDialog } from './components/NewWorktreeDialog';
import { ProjectSettingsDialog } from './components/ProjectSettingsDialog';
import { BusyFolderDialog } from './components/BusyFolderDialog';
import { newWorktreeProject, useLastClicked } from './lib/clicked-place';
import { watchSessionUse } from './lib/session-use';
import { takeBackFirst } from './lib/pm-first';
import { isPmCard, openPmOnly } from './lib/hand-to-pm';
import { PullRequestDialog, RemoveWorktreeDialog, UpdateStoppedDialog, refusalWords } from './components/FinishWorktreeDialogs';
import { conflictFileLines, handOffSession, sessionsInWorktree } from './lib/worktree-finish';
import { bulkRemoveWords, removeEach, removeWorktreeSteps, type RemoveStepsOutcome } from './lib/worktree-remove';
import { CleanupWorktreesDialog, type CleanupRemoval } from './components/CleanupWorktreesDialog';
import { submitPrompt } from './lib/composer';
import { nativeAlert, nativeConfirm } from './lib/native-dialog';
import { applyJob, getJobs, setJobs } from './lib/worktree-jobs';
import { initWorkers, setWorkers } from './lib/session-workers';
import { initWorktreeClaims, setWorktreeClaims } from './lib/worktree-claims';
import { initStarted, setFinishedCloser, setStartedBy, startedCloseBlock } from './lib/started-sessions';
import { initPmRecords, setPmRecord, setPmSettings } from './lib/pm-records';
import { setSessionOpener } from './lib/session-link';
import { loadStashedAttachments } from './lib/composer-attachment-draft';
import { hasDraft } from './lib/composer-draft';
import { heldMessages, isSendInFlight } from './lib/sibling-inbox';
import { isAt } from './lib/file-changes';
import { closeStartedCard, forgetGone, type StartedCloseDeps } from './lib/started-close';
import { bulkClose } from './lib/pinning';
import { getBusyFolder, initBusyFolder, liveInCheckout, recommendWorktree, setBusyFolder } from './lib/busy-folder';
import { setBusyFolderGate } from './components/SessionGrid';
import { SessionsStrip } from './components/SessionsStrip';
import {
  DEFAULT_SESSIONS_PLACEMENT,
  placementClick,
  SESSIONS_PLACEMENT_KEY,
  sessionsPlacementOf,
  type SessionsPlacement,
} from './lib/sessions-placement';
import {
  ACTIVITY_VIEW_KEY,
  columnView,
  listShown,
  placeList,
  storedView,
  toggleList,
  toggleView,
  viewShown,
  type ActivityViewId,
  type LeftColumnState,
  SEARCH_VIEW,
} from './lib/activity-bar';
import { listActivityViews, viewEnabled } from './extensibility/activity-views';
import { ActivityBar } from './components/ActivityBar';
import { ActivityViewHost } from './components/ActivityColumn';
import { SessionGrid, GridController } from './components/SessionGrid';
import type { SwitchboardApi } from '../../preload';
import type { HistoryRepairNotice } from '../../shared/history-repair';
import { EventDto } from './components/EventsPanel';
import { EventsDrawer } from './components/EventsDrawer';
import { Usage, CliCost, addUsage, sumCostUsd, ZERO_USAGE, seedUsageEntry, applyUsagePush } from './lib/usage';
import type { PlanLimitWindow } from '../../shared/usage-report';
import { loadUiState, uiGet, uiSet } from './lib/ui-state';
import { initNotePlacement } from './lib/session-notes';
import { holdSiblingMessage } from './lib/sibling-hold';
import { initPresentation } from './lib/presentation-boot';
import { boxOnAnyDisplay, type LostDispatch, RescuedPopout } from './lib/layout';
import { rendererRegistry } from './extensibility/registry-instance';
import { buildContributedCommands } from './extensibility/commands';
import { bindingFor, classifyTarget, dispatch, dispatchAccelerator, formatBinding, Platform } from './lib/commands';
import { focusedElementIn } from './lib/focus-target';
import { sessionStore } from './store/session-store';
import { handoffTargets, openHandoffPicker } from './lib/context-handoff';
import { CommandPalette } from './components/CommandPalette';
import { QuickOpen } from './components/QuickOpen';
import { AboutPanel } from './components/AboutPanel';
import { PerfSummaryPanel } from './components/PerfSummaryPanel';
import {
  installPerf,
  measureToPaint,
  perfSummary,
  recordColdStart,
  setDetailEnabled,
} from './lib/perf';
import type { PerfSummary } from '../../shared/perf';
import { UpdateDialog } from './components/UpdateDialog';
import type { UpdateInstallStatus, UpdateStatus } from '../../shared/update';
import { BatchApprovalBar } from './components/BatchApprovalBar';
import { answerHeld } from './lib/answer-held';
import { memberViews } from './lib/permission-batches';
import type { PermissionRequestDto } from '../../shared/ipc/permissions';
import { ledgerAdmits } from './lib/held-permissions';
import type { EventsFilter } from './lib/events-v2';
import type { SuppressedEvent } from '../../shared/suppressed';
import { buildDigest } from './lib/digest';
import { PinsNotice } from './components/PinsNotice';
import { WorkspaceNoticeBanner } from './components/WorkspaceNoticeBanner';
import { PreflightBanner } from './components/PreflightBanner';
import { ServiceHealthBanner } from './components/ServiceHealthBanner';
import type { ServiceHealthStatus } from '../../shared/service-health';
import {
  installAnnouncer,
  listVoices,
  setAudioMuted,
  setVoicePreference,
  sharedAnnouncer,
} from './lib/announcer';
// ...and its namesake for the OTHER sense (#581): `lib/announcer` is the sound,
// `LiveRegion` is the words a screen reader reads.
import { LiveRegion } from './components/LiveRegion';
import { PopoutSurfaces } from './components/PopoutSurfaces';
import { AppLinkPromptHost } from './components/AppLinkPrompt';
import { announce, holdAnnouncements } from './lib/live-region';
import { onFoldersMoved } from './lib/moved-folder';
import {
  sayPinToggled,
  sayReordered,
  setLadderAloud,
  stepLadderAloud,
  sayArranged,
  sayEvened,
} from './lib/session-voice';
import type { LayoutPreset } from './lib/layout-presets';
import {
  DEFAULT_WORKING_LOOK,
  WORKING_LOOK_KEY,
  workingLookOf,
  type WorkingLook,
} from './lib/working-look';
import { initGroupColours } from './lib/group-colours';
import { initAppBadge, useAttentionBadge } from './lib/app-badge';
import { refreshEditor, useEditorState } from './lib/editor';
import { needCount } from './lib/rail-view';
import { initGroupStyle } from './lib/group-style';
import { initListLook } from './lib/list-look';
import { initProjectGroupStyle } from './lib/project-group-style';
import {
  arrange,
  flatten,
  moveItem,
  removeProjectGroup,
  setProjectGroup,
  type ProjectArrangement,
  type ProjectMoveTarget,
  type ProjectTopRef,
} from '../../shared/project-groups';
import { initNoteColours } from './lib/note-colours';
import { initQuickPhrases } from './lib/quick-phrases';
import { initNewSessionMode } from './lib/new-session-mode';
import { initPinnedCards } from './lib/pinned-cards';
import { billsApiKey, initApiKeyBadge } from './lib/api-key-billing';
import {
  CONTEXT_METER_KEY,
  DEFAULT_CONTEXT_METER_FORM,
  contextMeterFormOf,
  type ContextMeterForm,
} from './lib/context-meter';
import { refusedIn, sayManualMissing, sayUnavailable, stillOpen } from './lib/command-voice';
import { LastPromptHover } from './components/LastPromptHover';
import { DEFAULT_SOUND } from '../../shared/sounds';
// #440: a refused call RESOLVES a truthy object — read every bridge answer
// through one of these, never as a bare boolean. See shared/ipc/refusal.ts.
import { answered, took } from '../../shared/ipc/refusal';
import { SettingsDialog, type SettingsItemRequest } from './components/SettingsDialog';
import type { SettingsSection } from './lib/settings-sections';
import { registerSettingsOpener } from './lib/settings-port';
import { ReportProblemDialog } from './components/ReportProblemDialog';
import {
  unavailableReport,
  unknownReportStatus,
  type ReportDraft,
  type ReportStatus,
  type ReportWriteResult,
} from '../../shared/diagnostics';
import { FeatureRequestDialog } from './components/FeatureRequestDialog';
import {
  unavailableFeedback,
  type FeatureRequestDraft,
  type FeedbackResult,
} from '../../shared/feedback';
import { McpManagerDialog } from './components/McpManagerDialog';
import { ModelPickerDialog } from './components/ModelPickerDialog';
import type { QuietState } from '../../shared/quiet-hours';
import {
  DEFAULT_TASK_LABEL_SIZE,
  LABEL_LINES,
  taskLabelSizeOf,
  type TaskLabelSize,
} from '../../shared/task-label-size';
import { unavailablePushConfig } from '../../shared/push';
import type {
  PushConfig,
  PushSecretKey,
  PushSendResult,
  PushWriteResult,
} from '../../shared/push';
import type { RevealPlan } from './lib/ladder';
import { raiseOf, RevealWatch } from './lib/reveal-watch';
import { pmOfWorker, startedByAnother } from './lib/worker-asks';
import { useUrgencyBeat } from './lib/use-urgency-beat';
import { installSeenWatch, noteBroughtForward } from './lib/seen';
import { installFrontCardReport } from './lib/front-card';
import { GuardedRefresh, latestWins } from './lib/latest-wins';
import { TURN_END_REFRESH_MS, turnEndedInProject } from './lib/turn-ended-in-project';
import { groupChangeLanded, workFolderOf } from './lib/groups';
import { groupBucket } from './lib/rail-order';
import { interpretPushAnswer } from './lib/push-answer';
import {
  FocusPolicy,
  quieterPolicy,
  withFocusCard,
  withFocusGlobal,
} from './lib/focus-policy';
import { buildIdentity } from '../../shared/build-identity';
import { applyTabRows, loadTabRows, syncDocumentFlags, toggleTabRows } from './lib/tab-rows';
import { toggleDiffLayout } from './lib/diff-layout';
import { isModalOpen } from './lib/modal-layer';
import { isOutlineOffered, toggleDocumentOutline } from './lib/document-outline';
import { bufferOf, canEditFiles, saveEverything, unsavedFiles } from './lib/edit-buffer';
import { isMeasureOffered, toggleDocumentMeasure } from './lib/document-measure';
import { openPopoutWindows, subscribePopoutWindows } from './lib/popout-windows';
import { openFindBar } from './lib/find-bar-state';
import { setDocumentOpener } from './lib/document-open';
import { openingFromNow, openQuickOpen, type QuickOpenTarget } from './lib/quick-open';
import { setSearchScope, summonSearch } from './lib/file-search';
import { selectedText } from './lib/selected-text';
import { setDiffOpener } from './lib/diff-open';
import { setAllChangesOpener } from './lib/allchanges-open';
import { setFileHistoryOpener } from './lib/file-history';
import { openFileStartFolder, rememberOpenedFile } from './lib/open-file-start';
import { isDocumentPanelId } from './lib/document-panels';
import { baseName } from './lib/document-kind';
import { isGitPanelId } from './lib/diff-panels';
import {
  isInside,
  isPullRequestUrl,
  pathKey,
  prefillPullRequest,
  worktreeFor,
  type CheckoutInfo,
  type ProjectPullRequests,
  type ProjectStats,
  type RemoveOutcome,
  type UpdateOutcome,
  type WorktreeJob,
} from '../../shared/projects';

// One stable subscribe identity for every useSyncExternalStore call below.
// An inline arrow is a new function each render, and React unsubscribes and
// resubscribes whenever `subscribe` changes — six times per render, forever.
const subscribeStore = (cb: () => void): (() => void) => sessionStore.subscribe(cb);

// Compiled in at build time and constant for the process lifetime (E15-15), so
// it is read once at module scope rather than per render.
const BUILD_IDENTITY = buildIdentity();
/** the ways to a session that only show it, when it is a project's PM (issue 2256) */
const OPENS_ONLY: ReadonlySet<string> = new Set(['rail', 'tabs', 'palette', 'command']);

/** Install phases that still have something happening (E19-04). */
const LIVE_INSTALL: ReadonlySet<UpdateInstallStatus['phase']> = new Set([
  'downloading',
  'verifying',
  'launching',
]);

/**
 * What the shell may actually be handed — as opposed to what preload promises.
 *
 * `SwitchboardApi` declares every namespace present, and every one of them IS
 * present when preload ran. The fallback below is the other case: a stub with
 * the identity fields and nothing else, which is exactly why every call in this
 * file is written `bridge.x?.y?.()`. Against `SwitchboardApi` those chains are
 * decoration — the compiler believes `bridge.push` can never be missing, so
 * `bridge.push?.getConfig?.()` types as a plain `Promise` and every "no
 * namespace" guard below is provably dead code. That is what made #255's
 * `no-misused-promises` fire on three of them: a bare `Promise` in a boolean
 * conditional is normally a forgotten `await`.
 *
 * So say it in the type instead of in the punctuation. The four IDENTITY
 * fields the stub really supplies stay required; every namespace becomes
 * optional, the optional chains start meaning something, and the guards become
 * live code. Nothing about the runtime changes — this is the shape App already
 * coded to.
 *
 * `workspace` is deliberately NOT in the required half even though the stub
 * carries a two-method version of it: it is a namespace like the rest, App
 * never reads it, and requiring it would put the same "the compiler believes a
 * partial stub is the whole api" lie back one field further down.
 */
type BridgeIdentity = 'platform' | 'appVersion' | 'seedPanels' | 'seedSessionFolder';
type ShellBridge = Pick<SwitchboardApi, BridgeIdentity> &
  Partial<Omit<SwitchboardApi, BridgeIdentity>>;

/**
 * The setting that governs an attention reveal: the card's that comes forward,
 * and also the one's that asks when that is another card (a worker of a PM
 * session, issue 2200). Read from the STORE, not from a rendered value: a
 * policy set in the same commit must not be one render stale when a session
 * calls.
 */
function revealPolicyFor(cardId: string, askerId?: string): FocusPolicy {
  const own = sessionStore.focusPolicyFor(cardId);
  return askerId ? quieterPolicy(own, sessionStore.focusPolicyFor(askerId)) : own;
}

// Control-room shell (P1-E3-01): titlebar / rail / grid / statusbar.
// Terminals (E3-02), identity kit (E3-03), and live badges (E3-05) land next.
export function App(): React.JSX.Element {
  // fail-open: a broken preload bridge must degrade, not blank the window.
  // Typed `ShellBridge` (above), not `SwitchboardApi`, because this stub is the
  // living proof that the namespaces can be absent.
  //
  // `getLayout` is a deliberately empty entry, not a forgotten `await`: the
  // contract is the RETURN TYPE, so `Promise.resolve` satisfies it without the
  // `async` that `require-await` reads as a mistake (the same call T1 made in
  // `update/token.ts`, where `credentialStoreTokenFrom` still resolves this
  // way). Put `async` back the day it has a body with an `await` in it.
  const bridge: ShellBridge =
    window.switchboard ??
    ({
      platform: 'bridge unavailable',
      appVersion: '?',
      seedPanels: 0,
      seedSessionFolder: '',
      workspace: { getLayout: () => Promise.resolve(null), setLayout: () => {} },
    } as unknown as ShellBridge);
  // Themes are contributions now (§5.20/§5.23): the registry is filled at the
  // entry point, before the first render, so resolving once here is safe — and
  // a memo rather than module scope, which would read an empty registry at
  // import time.
  const themes = React.useMemo(() => listThemes(rendererRegistry), []);
  const [pref, setPref] = useState<ThemePreference>(() => loadPreference(themes));
  // paint at boot, do NOT persist: writing back what we merely resolved would
  // overwrite a good preference the one time it failed to resolve
  const [theme, setTheme] = useState<ThemeDefinition>(() =>
    applyTheme(resolveTheme(loadPreference(themes), themes))
  );
  const [lang, setLang] = useState<LanguageChoice>(() => loadLanguage());
  // cards + the active card live in the store like everything else: it claims
  // to be the state authority, and a field it never receives would hand any
  // future reader an empty list forever
  const cards = useSyncExternalStore(subscribeStore, () => sessionStore.getState().cards);
  // which card the grid is showing — reflected as the rail's selected row
  const activeCard = useSyncExternalStore(
    subscribeStore,
    () => sessionStore.getState().activeCard
  );
  // what was last clicked in the Sessions list, for Ctrl+Shift+N (issue 2237).
  // Here and not in the list, which goes away when another view is shown
  const lastClicked = useLastClicked(activeCard);
  useEffect(() => {
    return watchSessionUse(lastClicked);
  }, [lastClicked]);
  // sessions + groups live in the store: the rail renders from them, the
  // keyboard numbers from them, and one derivation means they cannot disagree
  const sessions = useSyncExternalStore(subscribeStore, () => sessionStore.getState().sessions);
  const groups = useSyncExternalStore(subscribeStore, () => sessionStore.getState().groups);
  const projects = useSyncExternalStore(subscribeStore, () => sessionStore.getState().projects);
  const projectGroups = useSyncExternalStore(subscribeStore, () => sessionStore.getState().projectGroups);
  // the Open project dialog (E42, #1637)
  const [openingProject, setOpeningProject] = useState(false);
  // step 2 (#1506): the new-worktree dialog, project settings, the busy-folder prompt
  // (`project: null`: open, and it asks which project, issue 2237)
  const [newWorktreeFor, setNewWorktreeFor] = useState<{ project: string | null } | null>(null);
  /** the project whose Clean up finished worktrees dialog is open (#1666) */
  const [cleanupFor, setCleanupFor] = useState<string | null>(null);
  const [settingsFor, setSettingsFor] = useState<string | null>(null);
  const [projectRoot, setProjectRoot] = useState<string | null>(null);
  // step 3 (#1638): numbers per worktree, and the finish dialog that is open
  const [projectStats, setProjectStats] = useState<ReadonlyMap<string, ProjectStats>>(() => new Map());
  // worktrees being removed right now, by `pathKey` (issue 2184)
  const [removingWorktrees, setRemovingWorktrees] = useState<ReadonlySet<string>>(() => new Set());
  // each worktree branch's pull request (issue 1667), and when to ask again
  const [projectPrs, setProjectPrs] = useState<ReadonlyMap<string, ProjectPullRequests>>(() => new Map());
  const [prReads, setPrReads] = useState(0);
  const [finishing, setFinishing] = useState<
    | { kind: 'remove' | 'pr'; projectId: string; folder: string }
    | {
        kind: 'stopped';
        action: 'update' | 'merge';
        projectId: string;
        folder: string;
        outcome: Extract<UpdateOutcome, { kind: 'conflicts' | 'refused' }>;
      }
    | null
  >(null);
  const [busyAsk, setBusyAsk] = useState<{
    info: CheckoutInfo;
    others: RailSession[];
    resolve: (choice: 'worktree' | 'share' | null) => void;
  } | null>(null);
  const editorState = useEditorState();
  // the busy-folder question, read through a ref by the drop handler and the grid
  const busyGateRef = React.useRef<(folder: string) => Promise<boolean>>(() => Promise.resolve(true));
  // worktree jobs being claimed now, and the claim itself (set further down)
  const claiming = React.useRef(new Set<string>());
  const startJobRef = React.useRef<(jobId: string) => void>(() => undefined);
  // dismissed "waiting" (#1413): only the layout effect reads it (#1427). A new
  // map identity on every dismissal and every prune, never on a no-op set.
  const waitDismissed = useSyncExternalStore(subscribeStore, () => sessionStore.getState().waitDismissed);
  // what is running in the background (#1752): a finished turn with a job
  // still going is not held up as needing you, and is again once it ends
  const backgroundTasks = useSyncExternalStore(subscribeStore, () => sessionStore.getState().backgroundTasks);
  const [palette, setPalette] = useState<string[]>([]);
  const [notifEnabled, setNotifEnabled] = useState(true);
  // Per-session cues and spoken announcements (P2-E14-05a, §5.9). Both start
  // FALSE and are corrected by the read below — the safe direction for a chip
  // that governs noise: a moment showing "off" for something that is on is a
  // wrong label, a moment showing "on" for something that is off is a user
  // waiting for a sound that never comes.
  const [soundsOn, setSoundsOn] = useState(false);
  const [speakOn, setSpeakOn] = useState(false);
  // gate the shell on the persisted UI state (E12-08): reads are sync after
  const [uiReady, setUiReady] = useState(false);
  // What is down the left, and where the sessions are listed (E43, #1143): one
  // value, because every gesture on it moves more than one part. Persisted like
  // the other renderer prefs, read once the ui blob has loaded; the rules are
  // `lib/activity-bar`'s.
  const [left, setLeft] = useState<LeftColumnState>({
    placement: DEFAULT_SESSIONS_PLACEMENT,
    listHidden: false,
    view: null,
  });
  // the last session that was active: what the Explorer follows
  const lastActiveCard = useSyncExternalStore(
    subscribeStore,
    () => sessionStore.getState().lastActiveCard
  );
  // How a working session looks in the list and on the strip (#718): one of
  // six, chosen in Settings. It goes on the DOCUMENT as an attribute and the
  // stylesheet does the rest, so no row or pill is told which look is on.
  const [workingLook, setWorkingLook] = useState<WorkingLook>(DEFAULT_WORKING_LOOK);
  useEffect(() => {
    document.documentElement.dataset.workingLook = workingLook;
  }, [workingLook]);
  // The context meter's form (#715): the same document-attribute route.
  const [contextMeter, setContextMeter] = useState<ContextMeterForm>(DEFAULT_CONTEXT_METER_FORM);
  useEffect(() => {
    document.documentElement.dataset.contextMeter = contextMeter;
    syncDocumentFlags(); // popped-out cards draw it too
  }, [contextMeter]);
  const chooseContextMeter = React.useCallback((form: ContextMeterForm) => {
    uiSet(CONTEXT_METER_KEY, form);
    setContextMeter(form);
  }, []);
  const chooseWorkingLook = React.useCallback((look: WorkingLook) => {
    uiSet(WORKING_LOOK_KEY, look);
    setWorkingLook(look);
  }, []);
  // The events drawer (P2-E14-01, Shape B). Collapsed by default and, unlike
  // the rail, DELIBERATELY NOT PERSISTED: the rail is a layout preference, this
  // is a surface you open to read the queue and shut again — the same category
  // as the find bar and the palette, neither of which comes back on relaunch.
  // Not persisting is also what makes "default collapsed" true of every launch
  // rather than only of the first one.
  const [eventsOpen, setEventsOpen] = useState(false);
  // command palette (E9-02) — deliberately NOT persisted: it opens on demand
  const [paletteOpen, setPaletteOpen] = useState(false);
  // About / build identity (E15-15) — same deal, on demand only
  const [aboutOpen, setAboutOpen] = useState(false);
  // ── update checks (E19-03) ───────────────────────────────────────────────
  // The dialog is driven by a STATUS, not by a boolean: main decides whether
  // there is anything to show (`prompt`) because only main knows which version
  // was skipped, and the renderer's job is to obey that decision.
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null);
  const [updateOpen, setUpdateOpen] = useState(false);
  const [autoCheckUpdates, setAutoCheckUpdates] = useState(true);
  // #1380 — "Get beta releases". Main's workspace store is the authority;
  // this is the box's picture of it, refreshed from every answer main gives.
  const [betaUpdates, setBetaUpdates] = useState(false);
  // ── the install (E19-04) ─────────────────────────────────────────────────
  // Progress lives here rather than in the dialog because it OUTLIVES the
  // dialog: a cancelled download leaves the offer standing in the events
  // panel, and the panel is App's to render.
  const [installStatus, setInstallStatus] = useState<UpdateInstallStatus | null>(null);
  // The one-shot "you're now on vX" the previous run earned, and the "still on
  // offer" nudge. Both render in the events panel; both are dismissible and
  // neither survives a relaunch (the handshake is consumed by main on read).
  const [updateNotice, setUpdateNotice] = useState<{
    kind: 'installed' | 'available';
    version: string;
  } | null>(null);
  // "Ignore" means NOT THIS RUN, and that is all it means — nothing is
  // persisted, so a relaunch offers the release again. It lives in a ref
  // rather than the store because it is deliberately not durable: "Skip this
  // version" is the durable answer, and conflating the two would leave a user
  // who clicked the soft option unable to find the release again.
  const ignoredVersion = React.useRef<string | null>(null);
  // ── provider service health (E14-07, §5.14) ──────────────────────────────
  // One record, two halves: what the status page says and what this machine
  // has noticed. Local state, like the update status above — it is pushed, not
  // stored, and nothing else in the app reads it.
  const [serviceHealth, setServiceHealth] = useState<ServiceHealthStatus | null>(null);
  const [statusPolling, setStatusPolling] = useState(true);
  // ── phone push + webhooks (E14-06, §5.9 + §5.29) ─────────────────────────
  // On demand, like About. The config is fetched when the dialog opens rather
  // than at mount: it is two booleans and four "is it set" flags that nothing
  // else on screen reads, and asking main for them on every launch would be a
  // read of the credential store nobody asked for.
  // ── settings (#885) ──────────────────────────────────────────────────────
  //
  // ONE modal where there were three. It is open-or-not plus the section to
  // scroll to, and opening it is what fetches the two on-demand values below —
  // push config and the quiet window — for the reason each of them gives: they
  // are read by nothing else on screen, and asking main for them at every
  // launch would be a read of the credential store nobody asked for.
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection | null>(null);
  /** one setting on that tab to scroll to (#1712), or null for the tab as it was */
  const [settingsItem, setSettingsItem] = useState<SettingsItemRequest | null>(null);
  /** numbers each item request, so the same one asked twice is two asks */
  const settingsItemAsks = React.useRef(0);
  const [pushConfig, setPushConfig] = useState<PushConfig | null>(null);
  // The last write main REFUSED, for the field it was aimed at. Cleared on the
  // next successful write and on every re-open.
  const [pushWrite, setPushWrite] = useState<{ key: string; problem: string } | null>(null);
  // The MCP Manager (§5.17, #632). Read-only in PR 1.
  const [mcpOpen, setMcpOpen] = useState(false);
  // Help ▸ Report a problem… (#815). `null` status means "main has not said
  // yet", which the dialog renders as unknown rather than as "no credential".
  const [reportOpen, setReportOpen] = useState(false);
  const [reportStatus, setReportStatus] = useState<ReportStatus | null>(null);
  // Help ▸ Feature request… (#1008). No status to fetch — unlike the report
  // dialog there is no credential involved and nothing to ask main about
  // before the window opens, because neither channel posts anything.
  const [featureOpen, setFeatureOpen] = useState(false);
  // ...and the other door to it: `/mcp` typed in a composer (#632). The signal
  // comes off the store rather than a prop, because the composer is rendered by
  // dockview three levels down — see `subscribeMcpOpen`.
  React.useEffect(() => {
    // block body per the house rule: an expression body would return the
    // unsubscribe by accident rather than on purpose, and the two read
    // identically right up until someone adds a second statement
    return sessionStore.subscribeMcpOpen(() => {
      // RAISE THIS WINDOW FIRST. Popped-out sessions share this React tree, so
      // a `/mcp` typed in one arrives here fine — but the dialog renders into
      // the MAIN window's DOM, so from the popout the observable result would
      // be "my draft vanished and nothing happened". The popout key bridge
      // makes the same move for the same reason (see `find.open`'s note).
      // Harmless when this window is already frontmost.
      window.focus();
      setMcpOpen(true);
    });
  }, []);
  // The model picker (#721) — `/model` typed in a composer.
  //
  // It carries the LIVE ID, unlike `/mcp`: the picker acts on the session the
  // command was typed in, and with popouts and split grids that is not reliably
  // the focused card.
  const [modelFor, setModelFor] = useState<string | null>(null);
  React.useEffect(() => {
    return sessionStore.subscribeModelOpen((liveId) => {
      // Raise this window first, for `subscribeMcpOpen`'s reason: a popout
      // shares this React tree but the dialog renders into the MAIN window's
      // DOM, so from a popout the observable result would be "my draft vanished
      // and nothing happened".
      window.focus();
      setModelFor(liveId);
    });
  }, []);
  const [quietState, setQuietState] = useState<QuietState | null>(null);
  // Attention events (E9-03). This subscription used to live inside
  // EventsPanel; it moved up here because the queue is the SINGLE ordering
  // authority — two independent subscriptions to events:changed could hand the
  // panel and the Ctrl+Space walk different lists, and then the highlighted
  // "next" row would not be where the hotkey actually takes you.
  // Events and the walk cursor live in the STORE (P2-E15-07). They used to be
  // state plus a shadowing ref, because a keydown arriving before React
  // re-rendered had to see the session that just called. The store's
  // getState() is synchronous, so the requirement is met by the state layer
  // rather than by every component remembering to keep a ref in sync.
  const events = useSyncExternalStore(subscribeStore, () => sessionStore.getState().events);
  const visited = useSyncExternalStore(subscribeStore, () => sessionStore.getState().visited);
  // What the Events panel LISTS (#1773): the feed minus the finished row of a
  // session still running something in the background, which the rail calls
  // "background" and not "waiting for you". The reveal below keeps the raw
  // feed on purpose: it marks that row seen so it never acts on it later.
  const listedEvents = useSyncExternalStore(subscribeStore, () => sessionStore.getListedEvents());
  // The same list minus the sessions silenced by E9-10's `none` — what the
  // panel's next-up highlight has to be computed from, or it would point at a
  // row Ctrl+Space will skip. The panel still LISTS them: the feed is the log.
  const attentionFeed = useSyncExternalStore(subscribeStore, () =>
    sessionStore.getAttentionEvents()
  );
  // ...and its DEPTH, for §5.14's status-bar readout (P2-E14-01). The store's
  // own memoized queue rather than a length counted here, so the bar, the
  // drawer's tab and `commandContext`'s `attentionCount` are all the same
  // number from the same authority — the identity is stable between pushes,
  // which is what useSyncExternalStore requires.
  const attentionDepth = useSyncExternalStore(
    subscribeStore,
    () => sessionStore.getQueue().length
  );
  // ...and its HEAD's kind, so the bar is tinted by the same fact the drawer's
  // tab is. Both snapshots are primitives off the one memoized queue, so
  // neither can hand useSyncExternalStore a fresh identity on every render.
  const attentionHottest = useSyncExternalStore(
    subscribeStore,
    () => sessionStore.getQueue()[0]?.kind ?? null
  );
  // The cards with an outstanding demand (#621) — the ONE input behind every
  // "N need you" readout: the rail's per-group summaries, the rail footer and
  // the urgency strip's aggregate. Off the store's own memoized set rather than
  // recomputed here, for the reason `attentionDepth` is: three readers compare
  // it by identity, and it has to move on the same push the Events list does,
  // or a dismissal would clear the list and leave the counters behind — which
  // is exactly what it did before.
  const needing = useSyncExternalStore(subscribeStore, () => sessionStore.getNeedingCards());
  // ...and the second count (#1219): finished work nobody has looked at
  const finished = useSyncExternalStore(subscribeStore, () => sessionStore.getFinishedCards());
  // looking at a finished session is what clears it (lib/seen)
  useEffect(() => {
    return installSeenWatch();
  }, []);
  // which session the user is in, told to main so the needs-you cue does not
  // ring for it (#1267)
  useEffect(() => {
    return installFrontCardReport(window.switchboard?.notifications);
  }, []);
  // The whole derivation, for the strip (#1143): which sessions each group
  // holds, which are loose, and the order `Ctrl+1..9` counts in — one object,
  // so the strip draws from exactly what the keyboard jumps by. Its identity is
  // stable (it is derived again only when what it is made of changes), which is
  // what useSyncExternalStore requires.
  const railOrderNow = useSyncExternalStore(subscribeStore, () => sessionStore.getRailOrder());
  const railFlat = railOrderNow.flat;
  // automatic groups being promoted right now (#1603), so a second drop waits
  const promoting = React.useRef(new Set<string>());
  // #1605: the window's own "N need you", on the app icon too, over the sessions the list has a row for
  useAttentionBadge(needCount(railOrderNow.listed, needing), (n) => String(i18next.t('appBadge.label', { count: n })));
  const urgency = useSyncExternalStore(subscribeStore, () => sessionStore.getState().urgency);
  const expireUrgency = React.useCallback(() => sessionStore.expireUrgency(), []);
  // #320: the marks that have just been PAINTED — that is where their 1.5s
  // beat starts, so a slow frame delays the beat instead of eating it.
  const startUrgencyBeat = React.useCallback(
    (cardIds: readonly string[]) => sessionStore.startUrgencyBeat(cardIds),
    []
  );
  // THE BEAT IS RUN HERE, ONCE (#1164). It used to be run by whichever row was
  // on screen — the lamps row, then the strip — and that was two callers kept
  // from overlapping by a switch, with a third state (the list put away) that
  // needed a caller of its own. App is always mounted and there is one of it,
  // so the highlight a jump starts always ends, wherever the sessions are
  // listed and whether or not they are listed at all.
  useUrgencyBeat(urgency, expireUrgency, startUrgencyBeat);
  // §5.8's ladder (E9-05): which rung each card is on.
  const presentation = useSyncExternalStore(
    subscribeStore,
    () => sessionStore.getState().presentation
  );
  // §5.8's pinning contract (E9-09). From the store for the reason the ladder
  // and the policy are: the rail RENDERS from it, rail order is DERIVED from it,
  // and the submit sweep + close-all read it synchronously outside React's
  // commit.
  const pinned = useSyncExternalStore(subscribeStore, () => sessionStore.getPins());
  const togglePin = React.useCallback((cardId: string) => sessionStore.togglePin(cardId), []);
  // #559's manual rail order. From the store for the reasons the pin set is:
  // the rail RENDERS from it, rail order is DERIVED from it, and the reorder
  // commands read it synchronously from a keydown handler.
  const manualOrder = useSyncExternalStore(subscribeStore, () => sessionStore.getManualOrder());
  // #951's dispatch lineage. From the store for the same three reasons, and the
  // rail nests from it — §5.15's "↳ Review of X".
  const lineage = useSyncExternalStore(subscribeStore, () => sessionStore.getLineage());
  // who started whom (#1800): the order of a project's worktree sections reads it (issue 1869)
  const starters = useSyncExternalStore(subscribeStore, () => sessionStore.getStarters());
  const pmCards = useSyncExternalStore(subscribeStore, () => sessionStore.getPmCards());
  const reviews = useSyncExternalStore(subscribeStore, () => sessionStore.getReviews());
  const pmWork = useSyncExternalStore(subscribeStore, () => sessionStore.getPmWork());
  const staying = useSyncExternalStore(subscribeStore, () => sessionStore.getStaying());
  // §5.15's ephemerality setting (#951). Straight from the store, like the rail
  // order beside it: the settings screen renders it and the grid's retire effect
  // reads it synchronously, so there is one value and no local copy to fall behind.
  const dispatchRetire = useSyncExternalStore(subscribeStore, () =>
    sessionStore.getDispatchRetire()
  );
  const reorderBucket = React.useCallback(
    (bucket: string, ids: string[]) => sessionStore.setBucketOrder(bucket, ids),
    []
  );
  const reorderSession = React.useCallback(
    (cardId: string, dir: 'up' | 'down') => sessionStore.reorderSession(cardId, dir === 'up' ? -1 : 1),
    []
  );
  // The cards that are not on screen until asked for (#1143): drawn with a
  // dashed edge wherever the sessions are listed. Collapsed and hidden, and
  // not tabbed — a tabbed card is one click away on a tab you can see. Since
  // #1164 this mark is the ONLY thing that says a session is folded away: the
  // Collapsed strip that used to list them is gone.
  const foldedCards = React.useMemo(() => {
    const out = new Set<string>();
    for (const s of railFlat) {
      const rung = presentation.get(s.id)?.ladder;
      if (rung === 'collapsed' || rung === 'hidden') out.add(s.id);
    }
    return out;
  }, [railFlat, presentation]);
  // §5.8's batch permission prompt (P2-E9-11). The store keeps the whole-fleet
  // ledger of held requests and derives the ONE group on screen; App owns the
  // subscription that fills it, because it is the only component that is always
  // mounted — a card is not (dockview mounts what it shows), and the sibling
  // session asking the same question is usually behind a card that is not.
  const permissionBatch = useSyncExternalStore(subscribeStore, () =>
    sessionStore.getPermissionBatch()
  );
  const batchMembers = React.useMemo(
    () => (permissionBatch ? memberViews(permissionBatch, sessions) : []),
    [permissionBatch, sessions]
  );
  // Answer ONE held request from a surface that is not its card — the grouped
  // card (P2-E9-11) and the Events rows (P2-E14-02). One function, so the two
  // cannot disagree about what a `false`, a refusal or a rejection means.
  const decideHeld = React.useCallback(
    (
      requestId: string,
      decision: 'allow' | 'deny',
      /**
       * The user's objection text on a deny (#973). THIS PARAMETER NOT EXISTING
       * was the whole of the deny-with-feedback gap: `decidePermission` has
       * accepted a `reason` since the stream transport landed and main has
       * always sent it as the denial `message`, and this signature — the one
       * every non-card surface funnels through — dropped it on the floor.
       * `decideBatch` below deliberately never passes one; see its header.
       */
      reason?: string
    ) => {
      // what each answer means, and why nothing is dropped here: `lib/answer-held`
      void answerHeld(bridge.sessions, requestId, decision, reason);
    },
    [bridge]
  );
  const decideBatch = React.useCallback(
    (requestIds: readonly string[], decision: 'allow' | 'deny') => {
      // One call PER REQUEST, on the same channel the card's own bar uses
      // (E10-04) — there is no batch verb in main and there must not be: each
      // held request is a separate CLI blocked on a separate answer, and main
      // routing them one by one is what keeps a partly-failed batch honest.
      // Deliberately NOT `allowAllSession`: see BatchApprovalBar's header.
      //
      // AND DELIBERATELY NO `reason` (#973). One objection text cannot honestly
      // speak for N different requests from N different sessions — it would be
      // attributed to the user, in their own words, on every one of them, and on
      // at least N-1 it would be about something else. The batch bar's own
      // header carries the long version.
      for (const requestId of requestIds) decideHeld(requestId, decision);
    },
    [decideHeld]
  );
  // An Events row's "Allow all" (P2-E14-02): the card bar's "Allow all (this
  // session)", from outside the card. The same two writes the card makes, in
  // the same order: the renderer's grant first, so a request already in
  // flight is auto-allowed by the card's intake when it lands, then main's, so
  // future ones are answered at the server with no bar, event or beep.
  //
  // Then EVERY request the session is already holding, not only the one on the
  // row. The card's bar only has to answer its head, because its queue shows
  // the rest one by one; the row shows one and a "+N more", and an "Allow all"
  // that left the other N parked would be a lie told in the button's own name.
  // Questions are not in `requestIds` (`heldFor` keeps them out): a standing
  // grant does not answer a question (#563).
  //
  // One session only, which is what separates this from the grouped card's
  // refusal to offer it: that card would write N grants from one click.
  const allowAllFromEvents = React.useCallback(
    (liveId: string, requestIds: readonly string[]) => {
      sessionStore.setAllowAll(liveId);
      void bridge.sessions?.allowAllSession?.(liveId)?.catch(() => {});
      for (const requestId of requestIds) decideHeld(requestId, 'allow');
    },
    [bridge, decideHeld]
  );
  // The whole ledger, for the Events rows to join by live id (P2-E14-02).
  const heldPermissions = useSyncExternalStore(
    subscribeStore,
    () => sessionStore.getState().pendingPermissions
  );
  // §5.12's filters. Here, not in the panel, because the drawer unmounts the
  // panel whenever it shuts and a choice that reset on every open would not be
  // a choice. Not persisted: it is a view of right now.
  const [eventsFilter, setEventsFilter] = React.useState<EventsFilter>('all');
  const railCardIds = React.useMemo(() => railFlat.map((s) => s.id), [railFlat]);
  // The one subscription behind the ledger. Deliberately the same three
  // primitives the cards use — a live push, a resolution, and the replay for
  // whatever arrived before we subscribed (E10-04 review P0#3: a missed push
  // must never park the CLI) — plus the store's own live-retired signal, so a
  // dead session's question leaves the group the moment the renderer knows,
  // without waiting on main's best-effort release (#239).
  useEffect(() => {
    // Not an allow-all session's requests, except its questions — the rule and
    // its reasons are `ledgerAdmits` (lib/held-permissions).
    const groupable = (r: PermissionRequestDto): boolean =>
      ledgerAdmits(r, (id) => sessionStore.isAllowAll(id));
    const take = (r: PermissionRequestDto): void => {
      if (groupable(r)) sessionStore.addPendingPermission(r);
    };
    const offReq = bridge.sessions?.onPermissionRequest?.(take);
    const offRes = bridge.sessions?.onPermissionResolved?.((r) =>
      sessionStore.removePendingPermission(r.requestId)
    );
    const offRetired = sessionStore.subscribeLiveRetired((liveId) =>
      sessionStore.dropPendingPermissionsForLive(liveId)
    );
    // ⚠️ MAIN'S STANDING GRANTS ARE MIRRORED HERE, and #974's review is why.
    // The shell keeps its own allow-all set so that a request ALREADY in flight
    // when the grant was written is answered rather than queued
    // (`ledgerAdmits` / `intakePermission`). Until #974 a grant could only ever
    // be SET, so the two copies could not disagree. With a revoke they can — and
    // without this line the revoke would have been a lie: main would start
    // holding and pushing again, and this window would silently allow every one
    // of them. Subscribed once, in the shell, for the same reason the permission
    // ledger is: it is the only component that is always mounted.
    const offGrants = bridge.sessions?.onStandingGrants?.((g) =>
      sessionStore.setAllowAllFromMain(g.sessionId, g.allowAll)
    );
    void bridge.sessions
      ?.pendingPermissions?.()
      // one write for the whole replay, not one per request
      // `answered` first (#650): a refused replay would reach `.filter` as the
      // brand and throw `list.filter is not a function` inside a `.then` this
      // call drives with `void` - an unhandled rejection instead of the
      // fail-open the next comment promises. An empty replay IS the fail-open.
      .then((list) => sessionStore.addPendingPermissions((answered(list) ?? []).filter(groupable)))
      // fail-open: a ledger that never fills costs the grouped card, not a
      // session — every one of these requests is still on its own card's bar
      .catch(() => {});
    return () => {
      offReq?.();
      offRes?.();
      offRetired();
      offGrants?.();
    };
    // bridge is resolved once per mount and stable for the process
  }, []);
  // There is no "on submit" policy any more (#1485): sending a prompt never
  // moves a card. Only the user folds a session away.
  // §5.8's focus-stealing policy (E9-10). The book itself is read from the
  // store where it is used: by the reveal effect, per event, and by the card's
  // own menu (#1168), which is where the per-session choice is made now.
  const setGlobalFocusPolicy = React.useCallback(
    (p: FocusPolicy) =>
      sessionStore.setFocusPolicies(withFocusGlobal(sessionStore.getFocusPolicies(), p)),
    []
  );
  const setSessionFocusPolicy = React.useCallback(
    (cardId: string, p: FocusPolicy | undefined) =>
      sessionStore.setFocusPolicies(withFocusCard(sessionStore.getFocusPolicies(), cardId, p)),
    []
  );
  // §5.8's layout mode (E9-07). In the store for the reason the ladder and the
  // focus policy are: the chip renders from it AND the sweep reads it synchronously
  // from a keydown handler, outside React's commit.
  const layout = useSyncExternalStore(subscribeStore, () => sessionStore.getState().layout);
  useEffect(() => {
    void loadUiState().then(() => {
      // before anything can write presentation state, and before the grid
      // mounts (uiReady gates it): an early write would persist an empty map
      // over the saved one (P2-E15-08)
      initPresentation();
      setLeft({
        placement: sessionsPlacementOf(uiGet<unknown>(SESSIONS_PLACEMENT_KEY, undefined)),
        listHidden: uiGet('railHidden', false),
        view: storedView(
          uiGet<unknown>(ACTIVITY_VIEW_KEY, null),
          listActivityViews(rendererRegistry).filter(viewEnabled).map((v) => v.id)
        ),
      });
      setWorkingLook(workingLookOf(uiGet<unknown>(WORKING_LOOK_KEY, undefined)));
      initNotePlacement(); // where every card draws its sticky note (#1544)
      initListLook(); // boxes, tree lines or a status column (#2198)
      initGroupStyle(); // how groups look in the sessions list (#1556)
      initProjectGroupStyle(); // and how project groups do (#1801)
      initGroupColours(); // and whether they wear their colours (#1599)
      initBusyFolder(); // what a plain session in a busy checkout does (#1506)
      initNoteColours(); // the notes' picked colours (#1601)
      initQuickPhrases(); // the composer's one-click phrases (#1712)
      initNewSessionMode(); // the mode a brand-new session starts at (#1804)
      initPinnedCards(); // where pinned cards sit, and how wide their area is (issue 2253)
      initApiKeyBadge(); // whether the footer shows "Billing an API key" (issue 1920)
      initAppBadge(); // the count on the app icon (#1605)
      void refreshEditor(); // is there an editor to open folders in (#1608)
      setContextMeter(contextMeterFormOf(uiGet<unknown>(CONTEXT_METER_KEY, undefined)));
      applyTabRows(loadTabRows()); // multi-row tab strip, default on (#84)
      setUiReady(true);
    });
  }, []);
  const [preflightOk, setPreflightOk] = useState(true);
  const [cliVersion, setCliVersion] = useState<string | null>(null);
  // Folder-trust state went with the title-bar chip (#952) — see `chrome.tsx`.
  const [autoLabels, setAutoLabels] = useState(true);
  // AI-written task labels (#758) — ON as of #883, matching the store.
  //
  // The flicker argument that put this at `false` has INVERTED with the default:
  // this value is what the bar draws for the instant before main answers, and
  // starting it off would now flash the wrong state on every launch. `took`
  // below still resolves a REFUSAL to off, which is the safe direction when main
  // declines to say.
  const [aiLabels, setAiLabels] = useState(true);
  // How much task label to show (#877). Starts at the DEFAULT rather than the
  // smallest: this is what the bar and the rail draw for the instant before main
  // answers, and starting compact would flash a denser layout on every launch
  // and then reflow.
  const [taskLabelSize, setTaskLabelSize] = useState<TaskLabelSize>(DEFAULT_TASK_LABEL_SIZE);
  // §5.5 Level 3 — fork adoption (P2-E11-12). The one chip that starts OFF, and
  // it starts off here as well as in the store: this initial value is what the
  // bar draws for the instant before main answers, and an experiment that
  // flickered ON during that frame would be the one place the UI overstated
  // what the app does.
  const [experimentalFork, setExperimentalFork] = useState(false);
  // E21's detailed capture (#923). Off is both the default and what a refusal
  // must read as — the tier-2 module is only ever loaded on a `true` we got an
  // answer for, so a broken bridge leaves the instrumentation absent rather
  // than half-installed.
  const [perfCapture, setPerfCapture] = useState(false);
  const [perfSummaryOpen, setPerfSummaryOpen] = useState(false);
  // Whether a capture file exists yet — the reveal button's enabled state.
  // Unlike a switch, a button that opens a folder genuinely has nothing to do
  // before the first capture, and greying it says so.
  const [hasCapture, setHasCapture] = useState(false);
  const [perfSummaryData, setPerfSummaryData] = useState<PerfSummary | null>(null);
  const [usageByLive, setUsageByLive] = useState<
    Map<string, { usage: Usage; estimateUsd?: number; cliCost?: CliCost; limits?: PlanLimitWindow[] }>
  >(new Map());
  const grid = React.useRef<GridController | null>(null);

  /**
   * §5.15's dispatch roles, for the palette's one-entry-per-template (P2-E13-03).
   *
   * READ ONCE, at mount, and the bound on that is deliberate rather than lazy —
   * `CommandDeps.dispatchTemplates` states it in full. The short version: the three
   * built-ins are code and the user's are rows in `workspace.json`, so this list
   * only moves when somebody hand-edits that file; a poll would spend an IPC call
   * per interval for the rest of the app's life to notice something that happens
   * approximately never, and the ⋯ menu's `Dispatch…` row re-reads it every time it
   * opens anyway.
   *
   * `''` as the session argument: `dispatch:options` takes one only to fill the
   * task line's default, and there is no session in view at mount. It never
   * refuses, so an empty reference simply comes back without that field.
   */
  const [dispatchTemplates, setDispatchTemplates] = useState<
    ReadonlyArray<{ id: string; name: string }>
  >([]);
  useEffect(() => {
    let live = true;
    void bridge.dispatch
      ?.options('')
      .then((raw) => {
        // A window can close while an `invoke` is in flight; setting state after
        // that is a React warning and a leak, not a crash — but it is noise in a
        // devtools console, which is where real problems are supposed to stand out.
        if (!live) return;
        // LAUNDERED AT THE BOUNDARY (#346/#440). A brokered call the capability
        // layer refuses RESOLVES an `IpcRefusal` object, which is TRUTHY — so
        // reading `.templates` off it would answer `undefined` and `.map` would
        // throw inside a `.then`, on the app's boot path. `?? []` is the site's own
        // empty answer: no palette entries, which is what a refused read honestly
        // produced.
        const answer = answered(raw);
        setDispatchTemplates(answer?.templates.map((x) => ({ id: x.id, name: x.name })) ?? []);
      })
      // A palette missing three entries is worse than a console line and better
      // than a white screen. Fail-open, like every other optional read in App.
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  // §5.30's "opened from wherever a path already appears" (P2-E16-02). The
  // surfaces that show a path — the Changes tab's file list today, a feed block
  // and the §5.7 tree later — reach the dock through this module rather than
  // through a prop each. Installed once the grid controller exists, removed on
  // unmount so a torn-down window's dock is never called into.
  useEffect(() => {
    // `sessionId` forwarded, not swallowed (P2-E16-03): the surface that asked
    // is the only thing that knows which session a path belongs to, and §5.24's
    // attribution is exactly that answer travelling with the request.
    setDocumentOpener((file, attributionCardId, side) => grid.current?.openDocument(file, attributionCardId, side));
    // The same seam for a `gitdiff-` panel (E24 Git v2 item 5). Installed here,
    // beside its twin, so the two have one lifetime: a torn-down window must
    // leave neither arm behind.
    setDiffOpener((target) => grid.current?.openGitDiff(target));
    // ⏱ — "show me this file's history" (E24 Git v2 item 10). The gesture starts
    // in the Changes tab and lands in the History tab, which is a DIFFERENT tab
    // on the same card, so it needs the one verb a panel cannot reach.
    // ⚠️ `setCardView`, NOT `toggleCardView` (found in review): asked for the view
    // a card is already on, the toggle returns to the Session view — so "show me
    // this file's history" could show the conversation instead. The module's
    // contract is "switch to it", and only the non-toggling verb can keep it.
    setFileHistoryOpener((cardId) => grid.current?.setCardView(cardId, 'history'));
    // ⧉ — "everything that changed, in one scroll" (E24 Git v2 item 9). One panel
    // per card, so the verb takes a card rather than a comparison.
    setAllChangesOpener((cardId, folder, title) =>
      grid.current?.openAllChanges(cardId, folder, title)
    );
    return () => {
      setDocumentOpener(null);
      setDiffOpener(null);
      setFileHistoryOpener(null);
      setAllChangesOpener(null);
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const entryOf = (snap: unknown) => {
      const s = snap as {
        sessionId: string;
        usage: Usage;
        estimateUsd?: number;
        cliCost?: CliCost;
        limits?: PlanLimitWindow[];
      };
      // `estimateUsd` is the PROVIDER's price, worked out in main (#1288);
      // absent means no price, and `sumCostUsd` counts it rather than guessing.
      return {
        id: s.sessionId,
        entry: { usage: s.usage, estimateUsd: s.estimateUsd, cliCost: s.cliCost, limits: s.limits },
      };
    };
    // A push for a session that has exited (`ended`, #1916) stays out of the
    // total, as the exit below and the load-time pull keep it out
    const offUsage = bridge.sessions?.onUsage?.((snap) => {
      const { id, entry } = entryOf(snap);
      const ended = (snap as { ended?: unknown }).ended === true;
      setUsageByLive((prev) => applyUsagePush(prev, id, entry, ended));
    });
    // The app's own side calls (#1880): main keeps that tally across a window
    // reload, but only PUSHES it when another side call runs, so a reloaded
    // window asks for it once. Fail-open: no answer leaves the total as it
    // was before this existed, short until the next side call.
    void bridge.sessions
      ?.sideCallUsage?.()
      .then((reply) => {
        // `answered` first (#650): a refused pull resolves an IpcRefusal
        // object, which would otherwise read as a report
        const snap = answered(reply);
        if (!snap || !alive || typeof snap !== 'object') return;
        const { id, entry } = entryOf(snap);
        if (typeof id !== 'string' || !entry.usage) return;
        setUsageByLive((prev) => seedUsageEntry(prev, id, entry));
      })
      .catch(() => {});
    // ...and every live session's own figure (#1897), for the same reason:
    // main pushes a session's usage only when it counts something new, so a
    // reloaded window's total stayed empty until each session spent again.
    // Same rules: a push that beat the answer wins, and no answer leaves the
    // total to the pushes.
    void bridge.sessions
      ?.usageAll?.()
      .then((reply) => {
        const list = answered(reply);
        if (!alive || !Array.isArray(list)) return;
        setUsageByLive((prev) => {
          let next = prev;
          for (const snap of list) {
            if (!snap || typeof snap !== 'object') continue;
            const { id, entry } = entryOf(snap);
            if (typeof id !== 'string' || !entry.usage) continue;
            next = seedUsageEntry(next, id, entry);
          }
          return next;
        });
      })
      .catch(() => {});
    // prune a dead live id so the workspace total doesn't double-count after a
    // resume (the resumed session re-reads the full conversation) or a close
    const offExit = bridge.sessions?.onExited?.((e) => {
      const x = e as { sessionId: string };
      setUsageByLive((prev) => {
        if (!prev.has(x.sessionId)) return prev;
        const next = new Map(prev);
        next.delete(x.sessionId);
        return next;
      });
    });
    return () => {
      alive = false;
      offUsage?.();
      offExit?.();
    };
    // eslint's exhaustive-deps plugin isn't installed; bridge is stable
  }, []);

  // WHICH CREDENTIAL EACH SESSION IN THE TOTAL BILLS (issue 1932): the CLI's
  // `apiKeySource`, by the card's own route (issue 1920). The push, plus one
  // pull per live id the total has not asked about yet, because the CLI says
  // it only on a turn's init and a reloaded window missed that. A push that
  // landed while the question was out is at least as new, so it wins.
  // Fail-open: a preload without either channel leaves the total as it was.
  const [apiKeyByLive, setApiKeyByLive] = useState<Map<string, string>>(new Map());
  const askedApiKey = React.useRef(new Set<string>());
  useEffect(() => {
    const offSource = bridge.sessions?.onApiKeySource?.((m) => {
      if (typeof m.sessionId !== 'string' || typeof m.source !== 'string') return;
      setApiKeyByLive((prev) =>
        prev.get(m.sessionId) === m.source ? prev : new Map(prev).set(m.sessionId, m.source)
      );
    });
    // the usage effect above drops an exited id from the total; drop its
    // word too, so the map does not grow for the life of the window
    const offExit = bridge.sessions?.onExited?.((e) => {
      const id = (e as { sessionId: string }).sessionId;
      askedApiKey.current.delete(id);
      setApiKeyByLive((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Map(prev);
        next.delete(id);
        return next;
      });
    });
    return () => {
      offSource?.();
      offExit?.();
    };
  }, []);
  useEffect(() => {
    for (const id of usageByLive.keys()) {
      if (askedApiKey.current.has(id)) continue;
      askedApiKey.current.add(id);
      void bridge.sessions
        ?.currentApiKeySource?.(id)
        .then((raw) => {
          const s = answered(raw);
          // not a string: no word yet; not asked any more: it exited meanwhile
          if (typeof s !== 'string' || !askedApiKey.current.has(id)) return;
          setApiKeyByLive((prev) => (prev.has(id) ? prev : new Map(prev).set(id, s)));
        })
        .catch(() => {});
    }
  }, [usageByLive]);

  const workspaceUsage = [...usageByLive.values()].reduce(
    (acc, v) => addUsage(acc, v.usage),
    ZERO_USAGE
  );
  // `sumCostUsd`, not a local reduce over `estimateCostUsd` (#787, found in
  // review). This was the one caller re-deriving the choice `usage.ts` claims
  // to own: it summed estimates and dropped `cliCost` on the floor, so a
  // session whose card showed Claude Code's exact figure still contributed our
  // guess to the total. The rule lives in `usage.ts` now, where a test reaches
  // it — inlined here, a mutation round showed nothing could.
  const workspaceCost = sumCostUsd(
    [...usageByLive].map(([id, v]) => ({ ...v, apiKey: billsApiKey(apiKeyByLive.get(id)) }))
  );
  // Plan-limit windows are ACCOUNT-wide, so they are never summed: for each
  // window id, the session latest in `usageByLive`'s order (roughly the newest
  // session, since a Map keeps first-insertion order) speaks for it (#1288).
  // Sessions on one account report the same windows, so which one wins is a
  // question of freshness by seconds, not of correctness. Claude reports none.
  const workspaceLimits = (() => {
    const byId = new Map<string, PlanLimitWindow>();
    for (const v of usageByLive.values()) for (const w of v.limits ?? []) byId.set(w.id, w);
    return [...byId.values()];
  })();

  // The speaker for main's cues (P2-E14-05a). This window and no other: a
  // dockview popout ships no script of ours, so `main/events/audio-sink.ts`
  // only ever sends here.
  useEffect(() => {
    setAudioMuted(bridge.sounds?.muted === true);
    // Start Chromium loading the OS voices now (#1390): `getVoices()` is empty
    // until they have loaded, and the first announcement should not be the
    // call that finds the chosen voice missing.
    listVoices();
    return installAnnouncer(bridge.sounds, sharedAnnouncer());
  }, []);

  useEffect(() => {
    void bridge.notifications?.getPrefs?.().then((raw) => {
      // A refusal is not a prefs record (#650). Reading `.enabled` off the
      // brand answers `undefined`, which lands in the state as "off" without
      // anything having been read - so learn nothing, change nothing, and
      // leave the three toggles on the defaults this component mounted with.
      const p = answered(raw);
      if (!p) return;
      setNotifEnabled(p.enabled);
      setSoundsOn(p.sounds === true);
      setSpeakOn(p.speak === true);
      // #1390: which OS voice says it; absent is the system default
      setVoicePreference(p.speakVoice);
    });
    // `took`, not the setter point-free (#440). These two answers become the
    // state behind a CHIP: a truthy refusal draws auto-trust as ON, and the
    // first click then computes `!autoTrust` and writes the opposite of what
    // main actually holds. A refusal means we could not read the setting, and
    // the honest default for a setting we could not read is off.
    void bridge.settings?.getAutoLabels?.().then((on) => setAutoLabels(took(on)));
    // #758: `took` is doing real work here too. A refusal must read as OFF,
    // because off is what main assumes — and this is the one setting where a
    // chip wrongly showing ON would claim the app is spending the owner's
    // subscription when it is not.
    void bridge.settings?.getAiLabels?.().then((on) => setAiLabels(took(on)));
    // #877. No `took` here: this is not a boolean where a refusal has a safe
    // direction — it is a vocabulary, and `taskLabelSizeOf` already answers the
    // default for anything it cannot read, including the `undefined` a refused
    // call resolves to.
    void bridge.settings?.getTaskLabelSize?.().then((size) => {
      // `answered` FIRST, then normalise: a refusal resolves an `IpcRefusal`
      // OBJECT (#346/#650), and while `taskLabelSizeOf` would reject that
      // object like any other non-member, laundering at the boundary is the
      // house rule and `scripts/refusal-truthiness.js` enforces it — a reader
      // should not have to know this particular normaliser is total.
      const next = taskLabelSizeOf(answered(size));
      setTaskLabelSize(next); // the rail takes it as a prop from here…
      // …and the cards read it from the store, because a dockview panel's params
      // are fixed at creation and could never see a later change (#877).
      sessionStore.setTaskLabelSize(next);
    });
    // `took` matters more here than anywhere else in this block: a refusal must
    // read as OFF, and off is also what main assumes — so a setting we could not
    // read can never leave the bar advertising a gesture main will refuse.
    void bridge.settings
      ?.getExperimentalFork?.()
      .then((on) => setExperimentalFork(took(on)));
    // #923. Tier 1 is installed unconditionally (it only reads what the
    // platform already measured); tier 2 is reached ONLY through this answer,
    // and only when it is literally `true`.
    installPerf({
      record: (batch) => bridge.perf?.record?.(batch),
      mainStats: async () => answered(await bridge.perf?.mainStats?.()) ?? null,
      // #1031: how many sessions were mid-reply when a long task ran. #1013's
      // central claim is that renderer cost follows STREAMING activity rather
      // than how many sessions are open, and this is the number that settles it.
      //
      // Read through `getState()` rather than from a `useSyncExternalStore`
      // value, which is what lets this closure live in a `[]`-deps effect and
      // still be current: the store is synchronous by design (see its header).
      // It is called only from the long-task observer, so a card arriving or
      // leaving costs nothing.
      //
      // `'working'` only. `'starting'` is also non-idle and a session streaming
      // its first token may read as that for a moment, so this is a slight
      // undercount at the very start of a reply — the right primary signal for
      // #1013's claim, and worth knowing before reading a 0 as "nothing was
      // replying".
      replyingCount: () =>
        sessionStore.getState().sessions.filter((s) => s.status === 'working').length,
    });
    recordColdStart();
    void bridge.settings?.getPerfCapture?.().then((on) => {
      const enabled = took(on);
      setPerfCapture(enabled);
      void setDetailEnabled(enabled);
    });
    void bridge.perf?.hasCapture?.().then((yes) => setHasCapture(took(yes)));
    void bridge.preflight?.check?.().then((answer) => {
      // Same as above (#650): `r.ok` off a refusal is `undefined`, which would
      // paint the CLI as BROKEN on the strength of a call we were not allowed
      // to make. Not knowing is not the same as a failed preflight.
      const r = answered(answer);
      if (!r) return;
      setPreflightOk(r.ok);
      setCliVersion(r.version);
    });
    // eslint's exhaustive-deps plugin isn't installed; bridge is stable
  }, []);

  // ── update checks (E19-03, §E19) ─────────────────────────────────────────
  //
  // Every route into the dialog lands here: the startup check below, the daily
  // timer's push, the Help menu's push, and the three manual buttons. One
  // decision function, so "when does this appear" has a single answer.
  const applyUpdateStatus = React.useCallback((s: UpdateStatus | null | undefined) => {
    if (!s?.result) return;
    setUpdateStatus(s);
    // A fresh answer retires the last install's OUTCOME — the failure message
    // from ten minutes ago must not be what the dialog opens showing. But not a
    // live one: the daily timer keeps ticking during a download, and clearing
    // here would swap the progress bar for the offer while the transfer is
    // still running.
    setInstallStatus((prev) => (prev && LIVE_INSTALL.has(prev.phase) ? prev : null));
    // A manual check always shows something — up to date and "couldn't check"
    // included. An automatic one shows the dialog only when main says prompt,
    // and not for a version dismissed with Ignore this run.
    if (s.manual) return void setUpdateOpen(true);
    if (!s.prompt) return;
    if (s.result.latestVersion && s.result.latestVersion === ignoredVersion.current) return;
    setUpdateOpen(true);
  }, []);

  useEffect(() => {
    // The pushes: a check nobody in this window asked for (the daily timer, or
    // the menu item, which has no return path to a caller).
    const off = bridge.update?.onStatus?.((s) => applyUpdateStatus(s));
    // Progress for a download this window started (E19-04). Subscribed here
    // rather than around the call so a status that lands while the dialog is
    // being re-rendered is not dropped.
    const offInstall = bridge.update?.onInstallStatus?.((s) => setInstallStatus(s));
    // THE HANDSHAKE. Main resolved it before the first window existed and is
    // holding the answer; this is the only thing that ever asks for it.
    void bridge.update
      ?.handshake?.()
      .then((answer) => {
        // #650: `h?.updatedTo` on a refusal reads `undefined` off the brand,
        // which happens to be the right branch by luck. Say it on purpose.
        const h = answered(answer);
        if (h?.updatedTo) setUpdateNotice({ kind: 'installed', version: h.updatedTo });
      })
      .catch(() => {});
    void bridge.update
      ?.getPrefs?.()
      .then((answer) => {
        // #650: `undefined !== false` is `true`, so a refusal would tick the
        // auto-check box as if main had said so. Leave it as it was.
        const p = answered(answer);
        if (p) setAutoCheckUpdates(p.autoCheck !== false);
        if (p) setBetaUpdates(p.betaChannel === true);
      })
      .catch(() => {});
    // THE STARTUP CHECK. Driven from here rather than from main's bootstrap
    // for one reason: this is the first moment a window provably exists to
    // receive the answer. A check fired at boot would race the window it wants
    // to talk to and lose that race silently on a slow machine. Main
    // coalesces repeats, so a second mount costs no second API call.
    void bridge.update
      ?.check?.({ manual: false })
      // #650: `applyUpdateStatus` reads `.state` off its argument, so a refusal
      // would render as a status with no state - a dialog saying nothing.
      .then((s) => {
        const status = answered(s);
        if (status) applyUpdateStatus(status);
      })
      // fail-open, and this is the load-bearing one: a rejected update check
      // must never reach the console as an unhandled rejection, let alone stop
      // the shell from mounting
      .catch(() => {});
    return () => {
      off?.();
      offInstall?.();
    };
    // eslint's exhaustive-deps plugin isn't installed; bridge is stable
  }, [applyUpdateStatus]);

  // ── provider service health (E14-07) ─────────────────────────────────────
  //
  // Subscribe FIRST, then read: main starts polling before the first window
  // exists, so a push can land between this mount and the answer to `get`.
  // Subscribing second would drop it and leave the dot blank until the next
  // poll — the same lost-push shape the read-only notice fixed (#207).
  //
  // Every call is optional-chained and swallowed. This is a dot: a bridge
  // without it, or a main that refuses, must cost the shell nothing.
  useEffect(() => {
    const off = bridge.health?.onStatus?.((s) => setServiceHealth(s));
    void bridge.health
      ?.get?.()
      .then((s) => {
        // #650: the brand as the health record draws the dot off an unread
        // field. No answer means no dot, which is what this starts as.
        const status = answered(s);
        if (status) setServiceHealth((prev) => prev ?? status);
      })
      .catch(() => {});
    void bridge.health
      ?.getPrefs?.()
      // #650: `undefined !== false` is `true` - see the update prefs above
      .then((answer) => {
        const p = answered(answer);
        if (p) setStatusPolling(p.poll !== false);
      })
      .catch(() => {});
    return () => off?.();
  }, []);

  const checkForUpdates = React.useCallback(() => {
    void bridge.update
      ?.check?.({ manual: true })
      // #650, as above - a refused manual check leaves the dialog where it was
      .then((s) => {
        const status = answered(s);
        if (status) applyUpdateStatus(status);
      })
      .catch(() => {});
    // eslint's exhaustive-deps plugin isn't installed; bridge is stable
  }, [applyUpdateStatus]);

  // ── phone push + webhooks (E14-06, §5.29) ────────────────────────────────
  //
  // Every call is optional-chained and swallowed, and `config` stays null when
  // the bridge has no `push` namespace — the dialog then renders with its
  // fields disabled rather than throwing out of an event handler. #444's lesson
  // (a notification nicety must never be able to white-screen the shell), and
  // the reason the whole family is written this way.
  const refreshPush = React.useCallback(() => {
    setPushWrite(null);
    const answer = bridge.push?.getConfig?.();
    // No `push` namespace at all: show the dialog as UNREACHABLE rather than as
    // an empty working one. A Save button that silently does nothing is worse
    // than a disabled one that says why (review finding).
    if (!answer) return setPushConfig(unavailablePushConfig());
    // #650: a refusal is the same thing as no `push` namespace — we could not
    // ask — so it takes the branch two lines up rather than becoming the config.
    // `PushConfig`'s own contract says why: the dialog computes
    // `available = cfg?.storeAvailable !== false`, and the brand has no
    // `storeAvailable`, so an unlaundered refusal renders a WORKING, empty
    // setup form with Save enabled — the one state that comment forbids.
    void answer
      .then((c) => setPushConfig(answered(c) ?? unavailablePushConfig()))
      .catch(() => setPushConfig(unavailablePushConfig()));
    // eslint's exhaustive-deps plugin isn't installed; bridge is stable
  }, []);
  // ── quiet hours (E14-05b, §5.9) ──────────────────────────────────────────
  //
  // Optional-chained and swallowed like the push family above, and for the same
  // #444 reason: a notification nicety must never be able to white-screen the
  // shell. A bridge with no `quietState` leaves the state null, which the dialog
  // renders as "cannot tell" rather than as a working empty form.
  const refreshQuiet = React.useCallback(() => {
    const answer = bridge.notifications?.quietState?.();
    if (!answer) return setQuietState(null);
    // #650: `null` is this state's designed "cannot tell", and it is already
    // what the `.catch` and the line above answer. A refusal is a third way of
    // not being told, not a quiet state with an undefined `heldCount`.
    void answer.then((s) => setQuietState(answered(s) ?? null)).catch(() => setQuietState(null));
    // eslint's exhaustive-deps plugin isn't installed; bridge is stable
  }, []);
  // ── the performance summary (#923) ──────────────────────────────
  //
  // Opened blank and filled when the numbers arrive, rather than awaited before
  // opening: `perfSummary` asks MAIN for its event-loop figures, and a palette
  // command that appeared to do nothing for a round trip would be a
  // responsiveness feature that felt unresponsive.
  const openPerfSummary = React.useCallback(() => {
    setPerfSummaryData(null);
    setPerfSummaryOpen(true);
    void perfSummary()
      .then(setPerfSummaryData)
      .catch(() => setPerfSummaryData(null));
  }, []);
  // ── report a problem (#815) ──────────────────────────────────────────────
  //
  // Optional-chained and swallowed like the push family above, for the same
  // #444 reason: a diagnostic must never be able to white-screen the shell. A
  // bridge with no `diagnostics` namespace leaves the status null, which the
  // dialog renders as "not known yet" rather than as a working form.
  const refreshReportStatus = React.useCallback(() => {
    const answer = bridge.diagnostics?.reportStatus?.();
    if (!answer) return setReportStatus(null);
    // #650: a refusal is a third way of not being told, not a status whose
    // every flag happens to be undefined.
    void answer
      .then((s) => setReportStatus(answered(s) ?? null))
      .catch(() => setReportStatus(null));
    // eslint's exhaustive-deps plugin isn't installed; bridge is stable
  }, []);
  const openReportProblem = React.useCallback(() => {
    // Cleared FIRST, so the dialog cannot show last time's answer while this
    // one is in flight — the `openSettings` rule, for its reason.
    setReportStatus(null);
    setReportOpen(true);
    // THE TWIN CLOSES (#1008). Defensive since #1020: the keyboard guard now
    // refuses the other Help item while either is open, and only the top of
    // any stack is `aria-modal` (`lib/modal-layer`). Kept because they are
    // two errands with identical chrome, and you are only on one of them.
    setFeatureOpen(false);
    refreshReportStatus();
  }, [refreshReportStatus]);
  /** Help ▸ Feature request… (#1008) — and its twin closes, for the same reason */
  const openFeatureRequest = React.useCallback(() => {
    setReportOpen(false);
    setFeatureOpen(true);
  }, []);
  /**
   * Open Settings, optionally at a section (#885).
   *
   * THE CLEAR-THEN-FETCH IS LOAD-BEARING and it is quiet hours' rule, kept
   * exactly: `setQuietState(null)` FIRST, so the section's one-shot seeding
   * cannot take a stale answer from the last time the screen was open. `null`
   * means "main has not said yet", and the section waits for the real answer
   * rather than showing default times over somebody's configured window.
   *
   * Both on-demand values are fetched on every opening, not just the section
   * you asked for: the screen shows all of them at once now, so fetching only
   * the one you navigated to would leave the others rendering last week's
   * answer a scroll away.
   */
  const openSettings = React.useCallback(
    (section: SettingsSection | null = null, item: string | null = null) => {
      // #923. One mark per open, resolved at the next paint — nothing per
      // keystroke, nothing in a render path.
      measureToPaint('settings-open');
      setQuietState(null);
      setSettingsSection(section);
      setSettingsItem(item ? { name: item, n: ++settingsItemAsks.current } : null);
      setSettingsOpen(true);
      refreshQuiet();
      refreshPush();
    },
    [refreshQuiet, refreshPush]
  );
  // "Manage AIs…" in a card's AI menu reaches Settings through this (#1294)
  React.useEffect(() => {
    return registerSettingsOpener(openSettings);
  }, [openSettings]);
  /**
   * Store a new task label size (#877) and put it on screen at once.
   *
   * TWO consumers, both updated here: React state feeds the rail as a prop, and
   * `sessionStore` feeds every card header through `useSyncExternalStore` —
   * dockview fixes a panel's params at creation, so a card that is already open
   * can only be reached through the store. Optimistic, then corrected by what
   * main says it actually stored; `taskLabelSizeOf` resolves a refusal (or any
   * other non-answer) to the default, which is the direction that shows MORE
   * rather than silently cropping somebody's labels.
   */
  const applyTaskLabelSize = React.useCallback((size: TaskLabelSize) => {
    const show = (next: TaskLabelSize): void => {
      setTaskLabelSize(next);
      sessionStore.setTaskLabelSize(next);
    };
    show(size);
    void bridge.settings
      ?.setTaskLabelSize?.(size)
      ?.then((stored) => show(taskLabelSizeOf(answered(stored))))
      ?.catch(() => {});
  }, []);
  const setQuietWindow = React.useCallback(
    (win: { start: string; end: string } | null) => {
      // Both ends go together, because half a window is not a window. Clearing
      // sends EMPTY STRINGS rather than `undefined`: the store's sanitizer
      // drops anything that is not an "HH:MM" either way, and an empty string
      // survives every serializer between here and main without my having to be
      // right about how this one treats `undefined` in an object.
      const patch = win
        ? { quietStart: win.start, quietEnd: win.end }
        : { quietStart: '', quietEnd: '' };
      const answer = bridge.notifications?.setPrefs?.(patch);
      if (!answer) return;
      // Re-read AFTER the write: main is the authority on what it stored and on
      // whether the window is open right now, and the dialog's status line is
      // only worth showing if it is main's answer rather than the renderer's
      // hope.
      void answer.then(() => refreshQuiet()).catch(() => {});
    },
    [refreshQuiet]
  );
  const applyPushAnswer = React.useCallback(
    (key: string, p: Promise<PushWriteResult> | undefined) => {
      if (!p) return setPushConfig(unavailablePushConfig());
      void p
        .then((answer) => {
          // #650's laundering, #677's extraction: the promise arrives here as a
          // parameter, which no scanner can trace and no App-level test can
          // reach, so everything that INTERPRETS the answer — including the
          // refusal branch — lives in `lib/push-answer.ts` under its own pin.
          // This callback is only the pair of setters.
          const out = interpretPushAnswer(key, answer);
          setPushConfig(out.config);
          setPushWrite(out.write);
        })
        .catch(() => setPushWrite({ key, problem: 'refused' }));
    },
    []
  );
  const testPush = React.useCallback(
    (channel: 'push' | 'webhook'): Promise<PushSendResult> =>
      // #650, and this one is the worst of the family because the brand carries
      // a field the reader USES: the dialog renders
      // `t('push.reason.' + (r.reason ?? 'network'))`, and a refusal's `reason`
      // is `'capability-not-held'` — no such key exists, so the literal string
      // `push.reason.capability-not-held` goes on screen. `refused` is the key
      // this list already has for "main would not do it".
      bridge.push
        ?.test?.(channel)
        .then((r) => answered(r) ?? { ok: false, reason: 'refused' }) ??
      Promise.resolve({ ok: false, reason: 'not-configured' }),
    []
  );

  /**
   * The Update button (E19-04).
   *
   * Two paths, and the RESULT decides which — not the button. A release with a
   * verifiable installer downloads in place; one without (an older release, a
   * platform we do not package for) opens its page in the browser, which is
   * exactly what E19-03 shipped and remains the fallback for every failure.
   */
  const startUpdate = React.useCallback(() => {
    const result = updateStatus?.result;
    if (!result) return;
    const install = bridge.update?.install;
    // No bridge, no progress bar. Checked BEFORE the optimistic status below:
    // the dialog is deliberately inescapable while a download is running, so
    // showing that face for an install that was never started would trap the
    // user behind a Cancel button with nothing to cancel.
    if (!result.download || typeof install !== 'function') {
      if (result.url) void bridge.update?.openExternal?.(result.url)?.catch(() => {});
      setUpdateOpen(false);
      return;
    }
    // Optimistic, so the dialog becomes a progress bar on the click rather than
    // on the first byte: main's own `downloading` push replaces this within
    // milliseconds, and a button that looks inert while a token is resolved is
    // a button people press twice.
    setInstallStatus({
      phase: 'downloading',
      version: result.latestVersion ?? '',
      received: 0,
      total: result.download.size,
      ...(result.url ? { url: result.url } : {}),
    });
    void install()
      .then((s) => setInstallStatus(s))
      // Fail-open: a rejected invoke (a broker refusal, a main-side crash) must
      // leave the user with a dialog they can close, not a progress bar that
      // never moves.
      .catch(() => setInstallStatus(null));
  }, [updateStatus]);

  /**
   * Closing the dialog without answering leaves the offer standing.
   *
   * Escape, click-away and a cancelled download all land here; Ignore and Skip
   * do not, because those ARE answers. This is the item's "the persistent
   * update available affordance remains".
   */
  const closeUpdateDialog = React.useCallback(() => {
    setUpdateOpen(false);
    const result = updateStatus?.result;
    const version = result?.latestVersion;
    if (result?.state !== 'available' || !version) return;
    if (version === ignoredVersion.current) return;
    // Not after a failed install: the user has just been sent to the release
    // page in their browser, and "ready to install" in the corner would be
    // both wrong and a second thing to dismiss.
    if (installStatus?.phase === 'failed') return;
    setUpdateNotice({ kind: 'available', version });
  }, [updateStatus, installStatus]);

  // eslint-disable-next-line no-restricted-syntax -- returns its unsubscribe
  useEffect(() => followSystemTheme(themes, setTheme), [themes]);

  // drag-a-folder-onto-window -> running session (E3-04)
  useEffect(() => {
    const onDragOver = (e: DragEvent) => e.preventDefault();
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      const p = window.switchboard.pathForFile(file);
      if (!p) return;
      // `took`, not truthiness (#440): a refused `sessions:isDirectory`
      // resolves an object, and an object is a yes — so a dropped FILE would
      // open a session card on a path that is not a folder.
      void window.switchboard.sessions.isDirectory(p).then((isDir) => {
        // a person starting a session: it asks for the name (#1282)
        if (!took(isDir)) return;
        // another live session in this checkout? (#1506)
        void busyGateRef
          .current(p)
          .catch(() => true)
          .then((go) => {
            if (go) void grid.current?.newSessionInFolder(p);
          });
      });
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, []);

  // Both list refreshes are async round-trips with SEVERAL independent triggers
  // (see the effects below), so two are routinely in flight at once — and the
  // one that resolves last is not necessarily the one that was issued last.
  // `latestWins` drops a response that a newer one has already overtaken;
  // without it a stale snapshot can permanently overwrite a terminal status
  // like `needs-permission`, and nothing ever arrives to heal it (#251). The
  // events list at the bottom of this file guards the neighbouring case — a
  // PUSH beating a `list()` still in flight — and keeps its own guard; this one
  // is pull-vs-pull and the two are not interchangeable.
  //
  // Each guard is built by a `useState` INITIALIZER rather than a `useMemo`,
  // because the guard's sequence counters are state and `useMemo` is a cache
  // React is allowed to throw away — a discarded guard is no guard. React's
  // contract for an initializer is exactly what is needed here: called once,
  // and the value it returns is stable for the component's lifetime. That
  // stability is also what keeps the dependency arrays below honest, as the
  // `useCallback`s these replace did.
  const [refreshSessions] = useState<GuardedRefresh>(() =>
    // bridge is stable for the window's lifetime
    latestWins(
      // card-keyed view: includes SUSPENDED cards (restored, not yet resumed)
      () => bridge.sessions?.cards?.(),
      (list) =>
        sessionStore.setSessions(
          list.map((c) => ({
            id: c.cardId,
            title: c.title,
            folder: c.folder,
            accent: c.accent,
            providerId: c.providerId,
            // a PM nobody has written to: no process, and none that ended either (issue 2254)
            status: c.notStarted ? 'not-started' : c.status,
            groupId: c.groupId,
            autoKey: c.autoKey,
            repoKey: c.repoKey,
            ...(c.workFolder ? { workFolder: c.workFolder } : {}),
            liveId: c.liveId,
            taskLabel: c.taskLabel,
            transport: c.transport,
            switchBack: c.switchBack,
            ...(c.conversation ? { conversation: c.conversation } : {}),
            // issue 1651: the options the live session was started with
            ...(c.extraArgs?.length ? { extraArgs: c.extraArgs } : {}),
          }))
        )
    )
  );

  const [refreshGroups] = useState<GuardedRefresh>(() =>
    latestWins(
      () => bridge.groups?.list?.(),
      (list) => sessionStore.setGroups(list as RailGroup[])
    )
  );

  // Projects (E42, #1637): the records, then each one's worktrees read fresh.
  // A project whose worktrees cannot be read still draws (worktrees: null),
  // so one broken repo never empties the others (P6).
  // Bumped by every arrangement edit made here (#1801). A read that STARTED
  // before the edit is of the list as it was: landing it would put a card the
  // user just dropped back where it came from until the next read. Such a read
  // is thrown away; the edit's own re-read follows it.
  const [projectEdits] = useState(() => ({ n: 0 }));
  const [refreshProjects] = useState<GuardedRefresh>(() =>
    latestWins(
      async () => {
        const startedAt = projectEdits.n;
        const list = answered(await bridge.projects?.list?.());
        if (!list) return undefined;
        // project groups (#1801) ride along: they name projects, so the two
        // must land together or a header would be drawn over the wrong cards.
        // A read of them that failed keeps the ones on screen.
        const groups =
          answered(await bridge.projects?.groups?.().catch(() => undefined)) ??
          (bridge.projects?.groups ? [...sessionStore.getState().projectGroups] : []);
        const projects = await Promise.all(
          list.map(async (p) => {
            const wt = await bridge.projects?.worktrees?.(p.id).catch(() => null);
            return { ...p, worktrees: answered(wt)?.worktrees ?? null };
          })
        );
        if (startedAt !== projectEdits.n) return undefined;
        return { projects, groups };
      },
      (got) => {
        sessionStore.setProjectGroups(got.groups);
        sessionStore.setProjects(got.projects);
      }
    )
  );
  useEffect(() => {
    void refreshProjects();
    // a worktree added or removed outside the app shows up when you come back
    const onFocus = (): void => void refreshProjects();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refreshProjects]);
  // a card was taken to its new folder, and its project with it (issue 2190)
  useEffect(() => {
    return onFoldersMoved(() => void refreshProjects());
  }, [refreshProjects]);
  // A session in a project's repo but in no worktree we have read (#1637
  // review): a worktree made while the window kept focus, or one the AI moved
  // the session into (#1616). Re-read once per new such session, rather than
  // leaving it under "somewhere in this repo" until the next focus.
  const strayKey = sessions
    .filter((s) => {
      if (!s.repoKey) return false;
      const p = projects.find((x) => pathKey(x.commonDir) === s.repoKey);
      if (!p?.worktrees) return false;
      const top = s.autoKey ? pathKey(s.autoKey) : null;
      if (top && p.worktrees.some((w) => pathKey(w.path) === top)) return false;
      const at = workFolderOf(s);
      return !(at && worktreeFor(at, p.worktrees));
    })
    .map((s) => s.id)
    .sort()
    .join('|');
  useEffect(() => {
    if (strayKey) void refreshProjects();
  }, [strayKey, refreshProjects]);
  // A session can add or remove a worktree while the window keeps focus
  // (#1815): `git worktree remove` in a turn, /orchestrate, start_session.
  // None of the triggers above sees that, so re-read when a session in a
  // project's repo ends a turn, which is when such a change has just happened.
  // Refs, so the one subscription reads the lists as they are when it fires.
  // ONE re-read for a burst: an orchestrator's workers stop within moments of
  // each other, and a session that asks for approval leaves `working` several
  // times a turn. Each re-read runs git per project and the stats after it.
  const turnWatch = React.useRef({ sessions, projects });
  turnWatch.current = { sessions, projects };
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = bridge.sessions?.onStatus?.((change) => {
      const now = turnWatch.current;
      const repoKeys = new Set(now.projects.map((p) => pathKey(p.commonDir)));
      if (!turnEndedInProject(change, now.sessions, repoKeys)) return;
      clearTimeout(timer);
      timer = setTimeout(() => void refreshProjects(), TURN_END_REFRESH_MS);
    });
    return () => {
      clearTimeout(timer);
      off?.();
    };
  }, [refreshProjects]);

  // Ahead/behind and line counts per worktree (#1638): read after every
  // refresh of the list, separately, so a slow repo never holds the card back.
  // A project whose numbers cannot be read simply shows none (P6).
  useEffect(() => {
    if (!bridge.projects?.worktreeStats || projects.length === 0) return;
    let live = true;
    void Promise.all(
      projects.map(async (p) => answered(await bridge.projects?.worktreeStats?.(p.id).catch(() => null)) ?? null)
    ).then((all) => {
      if (!live) return;
      setProjectStats(new Map(all.filter((x): x is ProjectStats => !!x).map((x) => [x.projectId, x])));
    });
    return () => {
      live = false;
    };
  }, [projects]);

  // Each worktree's pull request (issue 1667): one `gh pr list` per project,
  // asked on app start, on coming back to the window, after a finish action
  // and when a project is added. NOT on every list refresh (a turn ending is
  // not a reason to ask GitHub) and never polled. Its own read, so a slow or
  // missing `gh` never holds the card back; a project gh cannot answer for
  // simply has no labels.
  useEffect(() => {
    const onFocus = (): void => setPrReads((n) => n + 1);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);
  // the ids, as one string: a list refresh makes a new array of the same projects
  const prProjectKey = JSON.stringify(projects.map((p) => p.id));
  useEffect(() => {
    const ids = JSON.parse(prProjectKey) as string[];
    if (!bridge.projects?.worktreePrs || ids.length === 0) return;
    let live = true;
    // each project's labels as its answer lands: one slow repo holds back no other
    for (const id of ids) {
      void bridge.projects
        .worktreePrs(id)
        .catch(() => null)
        .then((got) => {
          if (!live) return;
          const x = answered(got) ?? null;
          setProjectPrs((prev) => {
            const next = new Map([...prev].filter(([k]) => ids.includes(k)));
            if (x) next.set(id, x);
            else next.delete(id);
            return next;
          });
        });
    }
    return () => {
      live = false;
    };
  }, [prProjectKey, prReads]);

  useEffect(() => {
    void refreshGroups();
    // #440: a refusal is truthy, so it would become `palette: string[]` — and
    // the rail's recolour menu calls `.indexOf` on it, which is a TypeError in
    // a click handler rather than a missing colour.
    void bridge.groups?.palette?.().then((p) => setPalette(answered(p) ?? []));
  }, [refreshGroups]);

  // display reconnected: OFFER to restore rescued popouts — never automatic
  // (the new display might be a projector, E8-06/§7)
  const [reconnectOffer, setReconnectOffer] = useState(false);
  useEffect(() => {
    const off = bridge.onDisplaysChanged?.((areas) => {
      const stash = uiGet<RescuedPopout[]>('rescuedPopouts', []);
      if (stash.some((r) => boxOnAnyDisplay(r.box, areas))) setReconnectOffer(true);
    });
    return () => off?.();
  }, []);

  // WHAT THE APP CHANGED ABOUT A CARD'S CONVERSATION HISTORY (#539) — a
  // conversation the repair sweep adopted for an orphaned card, or one a card
  // ceded because two cards pointed at it.
  //
  // ASKED FOR AND SUBSCRIBED TO, because the two producers straddle this
  // window's life: a cede is decided during the workspace load, before any
  // window exists, so it is already true at mount; an adoption happens when a
  // card starts, which can be minutes later. MAIN holds the durable list — this
  // is a view of it — and `dismissHistoryRepair` is what empties it, so a notice
  // survives a quit the user never noticed it and a dismissal survives a
  // relaunch.
  const [historyRepairs, setHistoryRepairs] = useState<HistoryRepairNotice[]>([]);
  useEffect(() => {
    void bridge.sessions
      ?.historyRepairs?.()
      // `answered` before `??` (#440): a refusal is neither null nor undefined,
      // so it walks straight through `?? []` and lands in state as the list —
      // and the next render maps over it.
      .then((list) => setHistoryRepairs(answered(list) ?? []))
      // a refused channel is a missing notice, never an unhandled rejection —
      // and never a reason to drop one a push has already delivered
      .catch(() => undefined);
    const off = bridge.sessions?.onHistoryRepair?.((notice) =>
      // de-duplicated by id: a push that raced the initial read would otherwise
      // put the same notice in the slot twice
      setHistoryRepairs((prev) => (prev.some((n) => n.id === notice.id) ? prev : [...prev, notice]))
    );
    return () => off?.();
  }, []);

  // DISPATCHES LOST BEFORE THEY STARTED (#1417) — a dispatched card that never
  // started before the quit has no record, so this launch's restore dropped it.
  // The grid reports them once; this is the only place they are kept. Nothing
  // is written down, by decision: the notice is for THIS relaunch, and "Got
  // it" is the whole of its life.
  const [lostDispatches, setLostDispatches] = useState<LostDispatch[]>([]);

  // WHAT QUIET HOURS HELD WHILE NOBODY WAS TOLD (P2-E14-05c) — the missed-events
  // digest, read from the durable list #482 writes.
  //
  // The same straddle as the repairs above, and more so: almost every record in
  // this list was written while no window existed at all, which is the whole
  // point of a digest. So it is ASKED FOR at mount, and SUBSCRIBED TO for the
  // case that looks odd until you have seen it — a drawer left open at 03:00
  // while the window is still holding things.
  const [held, setHeld] = useState<SuppressedEvent[]>([]);
  useEffect(() => {
    void bridge.notifications
      ?.listSuppressed?.()
      // `answered` before `??` (#440), as the repairs do
      .then((list) => setHeld(answered(list) ?? []))
      // A digest that cannot be read is a digest that is not shown. It is never
      // an unhandled rejection and never a reason the panel below it fails to
      // render — "digest breakage never blocks or delays live events" (#483).
      .catch(() => undefined);
    const off = bridge.notifications?.onSuppressed?.((rec) =>
      // de-duplicated by id, for the push-races-the-read reason above. The ids
      // are unique across restarts precisely so this comparison is sound.
      setHeld((prev) => (prev.some((e) => e.id === rec.id) ? prev : [...prev, rec]))
    );
    return () => off?.();
  }, []);

  const digest = React.useMemo(() => buildDigest(held), [held]);

  /**
   * Review the digest: clear exactly the ids it accounted for.
   *
   * Optimistic, then reconciled with main's answer. The optimism is what keeps
   * a 200-row clear from feeling broken; the reconciliation is what makes a
   * REFUSED clear correct — main answers with the list that survived, so a
   * malformed ask puts the digest straight back rather than leaving the UI
   * asserting an emptiness the store never agreed to.
   */
  const reloadHeld = React.useCallback(() => {
    void bridge.notifications
      ?.listSuppressed?.()
      .then((list) => setHeld(answered(list) ?? []))
      .catch(() => undefined);
  }, []);

  const clearDigest = React.useCallback(
    (ids: readonly string[]) => {
      if (ids.length === 0) return;
      const drop = new Set(ids);
      setHeld((prev) => prev.filter((e) => !drop.has(e.id)));
      void bridge.notifications
        ?.clearSuppressed?.(ids)
        .then((res) => {
          const answer = answered(res);
          if (answer) setHeld(answer.remaining);
          // A REFUSAL is not an answer (#440: `answered` gives `undefined` for
          // one), and neither is a channel that is not there. The optimistic
          // drop has already happened, so doing nothing here would leave the UI
          // asserting an emptiness the store never agreed to — the exact failure
          // the reconcile exists to prevent. Re-read instead.
          else reloadHeld();
        })
        // Same for a rejected invoke. Never an unhandled rejection, and never a
        // digest silently blanked by a call that did not land.
        .catch(() => reloadHeld());
    },
    [reloadHeld]
  );

  // grid drags change membership in the main process (E12-04) — re-read
  useEffect(() => {
    const h = (): void => {
      void refreshSessions();
      void refreshGroups();
    };
    return sessionStore.subscribeMembership(h);
  }, [refreshSessions, refreshGroups]);

  useEffect(() => {
    void refreshSessions();
    const offStatus = bridge.sessions?.onStatus?.(() => void refreshSessions());
    const offExit = bridge.sessions?.onExited?.(() => void refreshSessions());
    // …and when a card gains or loses its live session without any status
    // having changed — a resume (#170). Same refresh, third trigger.
    const offCards = bridge.sessions?.onCardsChanged?.(() => void refreshSessions());
    // A task label filled itself from the CLI's own title (P2-E7-06). Patched
    // into the store rather than triggering the refresh above: the label is the
    // only field that moved, and this fires on a card whose title the CLI keeps
    // revising — a full `cards()` re-read per revision would walk a git root per
    // session for one string.
    const offLabel = bridge.sessions?.onTaskLabel?.((p) =>
      sessionStore.setTaskLabel(p.cardId, p.label)
    );
    return () => {
      offStatus?.();
      offExit?.();
      offCards?.();
      offLabel?.();
    };
  }, [cards, refreshSessions]); // re-sync when the grid's cards change

  // ── attention queue (E9-03, §5.8) ────────────────────────────────────────
  useEffect(() => {
    // a push landing while list() is in flight must not be overwritten by the
    // stale snapshot (review P1 #15) — pushes always win
    let gotPush = false;
    const off = window.switchboard?.events?.onChanged?.((l) => {
      gotPush = true;
      sessionStore.setEvents(l as EventDto[]);
    });
    void window.switchboard?.events?.list?.().then((l) => {
      // `answered` BEFORE the cast (#650). `events:list` is declared
      // `Promise<unknown[]>`, so the cast is the only thing standing between
      // the wire and a typed store - and a refusal would be cast straight into
      // it and `.map`ped on the next render. An empty attention queue is the
      // fail-open: no badges, no crash.
      if (!gotPush) sessionStore.setEvents((answered(l) ?? []) as EventDto[]);
    });
    return off;
  }, []);

  // ── background tasks (#1752) ─────────────────────────────────────────────
  // What each card has running in the background: the derived "background"
  // word and the background note read it. The push keeps it current; the pull
  // covers a window that loaded after the pushes went out (the store keeps a
  // card a push already answered for).
  useEffect(() => {
    const sessions = window.switchboard?.sessions;
    const off = sessions?.onBackground?.((c) => {
      if (c && typeof c.cardId === 'string' && Array.isArray(c.tasks)) sessionStore.setBackgroundTasks(c.cardId, c.tasks);
    });
    void sessions
      ?.backgroundTasks?.()
      .then((all) => {
        const byCard = answered(all);
        if (byCard && typeof byCard === 'object') sessionStore.initBackgroundTasks(byCard);
      })
      .catch(() => {
        /* fail-open: nothing reads as background until the next push */
      });
    return off;
  }, []);
  // The workers each card's session started (#1776): the project card's
  // worker rows and a session row's count read them. Push, then the pull for
  // a window that loaded after the pushes went out.
  useEffect(() => {
    const sessions = window.switchboard?.sessions;
    const off = sessions?.onWorkers?.((c) => {
      if (c && typeof c.cardId === 'string' && Array.isArray(c.workers)) setWorkers(c.cardId, c.workers);
    });
    void sessions
      ?.workersAll?.()
      .then((all) => {
        const byCard = answered(all);
        if (byCard && typeof byCard === 'object') initWorkers(byCard);
      })
      .catch(() => {
        /* fail-open: no worker rows until the next push */
      });
    return off;
  }, []);
  // PM sessions and their jobs (issue 2144): the rows, the boards and the
  // list's order read them. Push, then the pull for a window that loaded late;
  // the settings beside them, for a board's default layout and merge policy.
  useEffect(() => {
    const pm = window.switchboard?.pm;
    const offRecord = pm?.onChanged?.((c) => {
      setPmRecord(c);
      if (takeBackFirst(c)) announce(String(i18next.t('pm.first.notTaken')));
    });
    const offSettings = pm?.onSettingsChanged?.((s) => setPmSettings(s));
    void pm
      ?.all?.()
      .then((all) => {
        const list = answered(all);
        if (Array.isArray(list)) initPmRecords(list);
      })
      .catch(() => {
        /* fail-open: PM sessions look like ordinary ones until the next push */
      });
    void pm
      ?.getSettings?.()
      .then((s) => {
        const held = answered(s);
        if (held) setPmSettings(held);
      })
      .catch(() => undefined);
    return () => {
      offRecord?.();
      offSettings?.();
    };
  }, []);
  // The worktrees each card's session made (issue 1884): an empty worktree
  // box names its maker. Push, then the pull for a window that loaded late.
  useEffect(() => {
    const sessions = window.switchboard?.sessions;
    const off = sessions?.onWorktreeClaims?.((c) => {
      if (c && typeof c.cardId === 'string' && Array.isArray(c.claims)) setWorktreeClaims(c.cardId, c.claims);
    });
    void sessions
      ?.worktreeClaimsAll?.()
      .then((all) => {
        const byCard = answered(all);
        if (byCard && typeof byCard === 'object') initWorktreeClaims(byCard);
      })
      .catch(() => {
        /* fail-open: no maker is named until the next push */
      });
    return off;
  }, []);

  // Sessions started by sessions (#1800): who started which card (the pull,
  // then the pushes), and main asking for a card when a session calls
  // `start_session` on a worktree that already exists.
  //
  // CLOSING THEM (#1844). The row's "Close finished worker sessions" is the grid's
  // (it asks first, with the bulk closes' own question). A starter's
  // `close_session` arrives from main already decided; what it needs of this
  // window is below the removal path, so it is read through a ref.
  const startedClose = React.useRef<Omit<StartedCloseDeps, 'answer'> | null>(null);
  const leavingCards = React.useRef(new Set<string>());
  useEffect(() => {
    return sessionStore.subscribe(() => forgetGone(leavingCards.current, sessionStore.getState().sessions));
  }, []);
  useEffect(() => {
    setFinishedCloser((starterCard, inWindow) => grid.current?.closeFinishedWorkers(starterCard, inWindow));
    return () => setFinishedCloser(null);
  }, []);
  useEffect(() => {
    const sessions = window.switchboard?.sessions;
    const offClose = sessions?.onCloseStarted?.((r) => {
      if (!r || typeof r.requestId !== 'string' || typeof r.cardId !== 'string') return;
      const answer: StartedCloseDeps['answer'] = (result) => {
        void sessions?.closeStartedDone?.(result)?.catch(() => undefined);
      };
      const deps = startedClose.current;
      if (!deps) return answer({ requestId: r.requestId, closed: false, notClosed: 'gone' });
      void closeStartedCard({ ...deps, answer }, { ...r, removeWorktree: r.removeWorktree === true });
    });
    const offLinks = sessions?.onStartedByChanged?.((c) => setStartedBy(c));
    const offStart = sessions?.onStartCard?.((r) => {
      if (!r || typeof r.folder !== 'string' || typeof r.startId !== 'string') return;
      const title = typeof r.title === 'string' && r.title !== '' ? r.title : r.folder;
      void grid.current
        ?.addNamedSessionCard(r.folder, title, r.startId)
        .then(() => refreshProjects())
        .catch(() => undefined);
    });
    void sessions
      ?.startedAll?.()
      .then((all) => {
        const list = answered(all);
        if (Array.isArray(list)) initStarted(list);
      })
      .catch(() => {
        /* fail-open: no "started by" until the next push */
      });
    return () => {
      offClose?.();
      offLinks?.();
      offStart?.();
    };
  }, [refreshProjects]);
  // A started session's effort (issue 1860): main put it on the level its
  // starter asked for, and the card keeps that level like a hand-picked one,
  // so a restart of the worker puts it back. Here, not in the chip: the
  // worker's tab is usually not open.
  useEffect(() => {
    const off = window.switchboard?.sessions?.onEffortSet?.((e) => void rememberEffortSet(e));
    return off;
  }, []);

  // ── reveal (and focus) on needs-attention (E9-05 + E9-10, §5.8) ──────────
  //
  // "Reveal triggers: needs-attention (permission / input / done) or user click
  // anywhere." The click half has worked since E15-08 — every click path lands
  // in GridController.focusSession, which reveals a card that has no panel.
  // This is the other half: a session that is collapsed, tabbed or hidden comes
  // BACK ON ITS OWN, into exactly the slot it left, the moment it needs a human.
  //
  // E9-05 shipped this taking focus from nobody, ever, and left the second
  // question — MAY it take the cursor? — to E9-10's focus-stealing policy. That
  // policy now answers it per session (lib/focus-policy), and its answer is
  // also what decides whether the reveal happens at all: `urgent` and `none`
  // leave the workspace alone entirely.
  //
  // The rules are pure and unit-tested (lib/focus-policy's `attentionResponse`
  // decides, lib/ladder's `revealTargets` walks the feed), and so is when each
  // event is decided and what the log says of it (lib/reveal-watch). Here is
  // only the wiring: what the rules ask the window, and what a plan does to it.
  const carryOutReveal = React.useRef<(plan: RevealPlan) => Promise<void> | void>(() => undefined);
  const [revealWatch] = useState(() => {
    return new RevealWatch({
      cardIdFor: (liveId) => sessionStore.cardIdForLive(liveId),
      // dockview's answer, not the rung's: §5.8's `smart` turns on the word
      // "visible", and an `expanded` card can still be an unselected tab.
      onScreen: (cardId) => grid.current?.isCardOnScreen(cardId) ?? false,
      // the list alone: see `revealTargets` for why not `isInBackground`
      inBackground: (cardId) => sessionStore.backgroundTasksFor(cardId).length > 0,
      startedByAnother,
      pmOf: pmOfWorker,
      typing: () => {
        const here = document.hasFocus() ? document : { activeElement: null };
        return classifyTarget(focusedElementIn(openPopoutWindows(), here)).typing;
      },
      wouldSee: (cardId, focus) => grid.current?.wouldCardShow(cardId, focus) ?? false,
      policyFor: revealPolicyFor,
      // A worker nobody has opened (issue 1892) is only marked, whatever the
      // policy: the view is the user's to open.
      unopened: (cardId) => sessionStore.isUnopened(cardId),
      elsewhere: (cardId) => sessionStore.isElsewhere(cardId),
      minimized: (cardId) => sessionStore.getPresentation(cardId).ladder !== 'expanded',
      carryOut: (plan) => carryOutReveal.current(plan),
      // forwarded into switchboard.log at info, like the ladder's own lines
      log: (line) => console.log(line),
    });
  });
  useEffect(() => {
    // the timer goes with the window
    return () => revealWatch.dispose();
  }, [revealWatch]);
  carryOutReveal.current = (plan) => {
    // Two verbs, because they are two different things to a card that is
    // already on screen: placing it would move a panel for nothing (and would
    // drag a tabbed card out of its stack), while focusing it is the whole of
    // what `smart` does for a card you can see. The two lists are DISJOINT by
    // construction — revealTargets only lists a card for placing when it is off
    // screen — so the guard below is a statement of that, not a de-duplication.
    //
    // ORDER WITHIN ONE BATCH is deliberately not defined: if a single feed push
    // brought two sessions that both may focus, the last one to land wins, and
    // which that is depends on `revealCard` being async while `focusSession` is
    // not. Two sessions calling in the same frame is a coin toss either way, and
    // inventing a tie-break here would only make the coin look loaded.
    const placing = new Set(plan.cardIds);
    const focusing = new Set(plan.focusIds);
    // SAID BEFORE THE FOCUS, so the "I looked at it" watch knows this card is
    // about to be in front by OUR doing (#1258). Without it a session that
    // finished in a pane beside the one being typed in was marked as seen in
    // the same frame it was counted, and "1 finished" was a flicker.
    for (const cardId of plan.focusIds) noteBroughtForward(cardId);
    const reveals = plan.cardIds.map(
      (cardId) => grid.current?.revealCard(cardId, focusing.has(cardId)) ?? Promise.resolve()
    );
    for (const cardId of plan.focusIds) {
      // through App's own wrapper, not grid's: it records that a DIFFERENT OS
      // window was raised, which the popout key bridge below has to know.
      // `raiseWindow: false` — a popout's OS raise is the one below, behind
      // the gates; this one used to raise it unconditionally, quiet hours
      // included (#756).
      if (!placing.has(cardId)) focusSession(cardId, { raiseWindow: false });
    }
    // ...AND THE WINDOW HOSTING IT (#756), the second level of "pop it to the
    // forefront". Decided by the SAME resolved policy as the jump above
    // (`raisesHostWindow`: `focus` only — see its note on why `smart` stays
    // in-app), so the two levels cannot disagree about a session. Main has the
    // last word: master switch, quiet hours, reachability, the no-activate e2e
    // seam, and the OS's own foreground lock (it flashes when refused).
    //
    // ONE window per batch, the last card's — the same coin toss the ordering
    // note above declines to load. Asked after the reveals settle, because a
    // card coming back from hidden only has a host once it has a panel.
    const raise = raiseOf(plan, revealPolicyFor);
    // allSettled: one reveal that fails must not cost the raise (or surface
    // as an unhandled rejection) — the card may still have a host
    const settled = Promise.allSettled(reveals);
    if (raise) {
      const raiseFor = raise.cardId;
      void settled.then(async () => {
        const host = grid.current?.hostWindowOf(raiseFor);
        if (!host) return;
        let outcome: string | undefined;
        try {
          // laundered: a refused call resolves an IpcRefusal, not a string (#346)
          outcome = answered(
            await window.switchboard?.attentionRaise?.({
              groupId: host.popoutGroupId,
              // the session that CALLED: main raises only for one it heard
              // call, and has what was in front at that moment under its id
              cardId: raise.caller,
            })
          );
        } catch {
          return; // a window torn down mid-request: the jump has done what it can
        }
        // §5.8's delayed urgency reset applies when focus is stolen FOR you:
        // the lamp stays lit a beat after the window comes forward, so you can
        // see which session yanked you there. Only when it DID come forward —
        // a declined raise (quiet hours, already in front) stole nothing, and
        // a refused one leaves the session's own needs-you mark to carry it.
        // The beat starts at the lamp's first paint (#320), which a window that
        // has just been raised gives it at once.
        if (outcome === 'raised') sessionStore.markUrgency(raiseFor);
      });
    }
    return settled.then(() => undefined);
  };
  useEffect(() => {
    // Two things must be TRUE before this may act, and both are about not
    // reacting to a list nobody sent:
    //
    //  • the feed has actually delivered. The store starts with an empty events
    //    array, so this effect runs once before any IPC lands — spending the
    //    "seed, don't act" pass on a list that was never a list, and letting the
    //    first REAL one arrive looking like a burst of new events.
    //  • the grid exists. Marking ids seen with nobody to reveal them would
    //    retire the event for good, and that session would never come back for
    //    it.
    if (!sessionStore.hasFeed() || !grid.current) return;
    revealWatch.update(events);
  }, [events, revealWatch]);

  // ── layout modes react to the workspace (E9-07, §5.8) ────────────────────
  //
  // A mode is not a one-off rearrangement: `queue` has to expand a session THE
  // INSTANT it needs attention (the item's done-when, verbatim) and `focus` has
  // to move its big card to whatever you click. Both are "something moved
  // underneath the mode", which is exactly this effect — the sessions list (the
  // status machine's output) and the focused card.
  //
  // It is a no-op unless a mode is actually enforcing (lib/layout-mode's
  // `isEnforced`), and that is load-bearing: the DEFAULT mode is `grid`, whose
  // plan is "every session gets a card", so a standing grid sweep would
  // re-expand every card the user collapsed by hand on the next status change.
  // Grid is applied when you switch INTO it and never again.
  //
  // ...and a dismissed "waiting" (#1427): queue mode holds up a finished
  // session only until its word is dismissed, and the dismissal changes the
  // store's `waitDismissed`, not the sessions list.
  // ...and background work (#1752): a finished turn whose job is still
  // running reads "background", not "waiting for you", and its list moving
  // changes `backgroundTasks`, not the sessions list.
  useEffect(() => {
    grid.current?.applyLayout('react');
  }, [layout, sessions, activeCard, waitDismissed, backgroundTasks]);

  // ── keyboard commands (E9-01) ────────────────────────────────────────────
  // One document-level listener owns every binding; lib/commands decides
  // whether a key is ours to take (never in a text input, NEVER in a terminal).
  // Rail order is the numbering authority for Ctrl+1..9 — the same function the
  // rail renders from (collapsed groups included: collapsing hides rows, it
  // doesn't renumber the workspace).
  // the store derives rail order from the same sessions+groups the rail
  // renders, so Ctrl+1..9 numbering and the eye can never disagree
  const leftRef = React.useRef(left);
  // Read by the dispatcher: an open modal swallows the app's accelerators.
  // ANY modal, not just the palette (E15-15 added the About panel) — including
  // the two chords the browser process claims before the page sees them, which
  // would otherwise jump to a session hidden behind the dialog.
  const modalOpenRef = React.useRef(false);
  /**
   * Is a modal in the way of a command (#1020)? ONE question for both routes
   * a command arrives by, so they cannot disagree.
   *
   * The ref is this component's nine dialogs. Four more keep their state
   * inside a card or the grid (a session's history window, Dispatch, the
   * context hand-off, the new-session picker) and it never knew about them,
   * so a chord pressed with one of those open opened a second dialog over it.
   * Every dialog registers in `lib/modal-layer`, so that is asked too:
   *
   *   - of THIS window, always: nearly every command acts here, and a chord
   *     pressed in a popout that ran would raise this window over its dialog;
   *   - and of the window the key was pressed in, when that is a popout with
   *     a dialog of its own.
   *
   * A dialog that is only in a popped-out window does not silence this one.
   */
  const modalBlocks = React.useCallback((pressedIn?: Window): boolean => {
    if (modalOpenRef.current || isModalOpen(document)) return true;
    try {
      return pressedIn ? isModalOpen(pressedIn.document) : false;
    } catch {
      return false; // a window torn down under the key press
    }
  }, []);
  useEffect(() => {
    leftRef.current = left;
    modalOpenRef.current =
      paletteOpen ||
      aboutOpen ||
      updateOpen ||
      settingsOpen ||
      mcpOpen ||
      reportOpen ||
      featureOpen ||
      perfSummaryOpen ||
      modelFor !== null;
  });

  // Set when a command deliberately raised a DIFFERENT OS window (jumping to a
  // popped-out session). The popout key bridge below reads it: without it,
  // focusing a popout and then pulling the main window forward would bury the
  // very session you asked for.
  const raisedOtherWindowRef = React.useRef(false);
  // ...and when it acted on the popped-out session it was pressed IN (#1214):
  // pin, close and find mean the same thing there as on a docked card, and
  // pulling the main window forward would bury the window the user is in.
  const actedInPopoutRef = React.useRef(false);
  const focusSession = React.useCallback((sessionId: string, opts?: { raiseWindow?: boolean; via?: string }): boolean => {
    // #923. Click in the rail to the card painted — #904's second named
    // interaction, and the one the owner notices after typing.
    measureToPaint('session-switch');
    // A project's row, its tab in the strip, the palette and the number keys open
    // its PM and never start one the user closed (issue 2256): that one is shown
    // with Resume. The board's Start, a message and Resume are what start it.
    if (opts?.via && OPENS_ONLY.has(opts.via) && sessionStore.isProjectPm(sessionId)) openPmOnly(sessionId);
    const raised = grid.current?.focusSession(sessionId, opts) ?? false;
    if (raised) raisedOtherWindowRef.current = true;
    return raised;
  }, []);
  // issue 1705: a session named in the conversation (a mention chip) is
  // brought forward by this same action, popped-out windows included
  useEffect(() => {
    // the unregister is the cleanup, on purpose
    return setSessionOpener((cardId, via) => void focusSession(cardId, { via }));
  }, [focusSession]);


  // The mouse path for the layout mode (E9-07) — the titlebar chip. It cycles
  // rather than opening a picker, and the label always says which one you are on:
  // Grid, Focus, Queue.
  const cycleLayoutMode = React.useCallback(() => grid.current?.cycleLayoutMode(), []);
  // #1147 — the one-click arrangements. Both SAY what they did: nothing else
  // tells a screen reader the workspace was rearranged, and "already even"
  // is the answer to a click that visibly changed nothing.
  const applyLayoutPreset = React.useCallback((preset: LayoutPreset) => {
    // async: an arrangement asked for while Focus or Queue is on waits for
    // the switch back to Grid to finish first
    void (grid.current?.applyPreset(preset) ?? Promise.resolve(0)).then((places) =>
      sayArranged(`layout.preset.${preset}`, places)
    );
  }, []);
  // how many panels the main workspace holds — the grid's own count, because
  // "sessions minus folded" counts a popped-out window and misses a document
  const [arrangeable, setArrangeable] = useState(0);
  const equalizeLayout = React.useCallback(() => {
    sayEvened(grid.current?.equalize() ?? false);
  }, []);

  const jumpToNextAttention = React.useCallback(() => {
    // synchronous read AND write: two presses in one frame advance two steps
    const next = sessionStore.advanceQueue();
    if (!next) return; // empty queue: a no-op, never a focus change
    // focusSession maps a live session id to its card itself, and passes any
    // id it doesn't recognise straight through
    focusSession(next.sessionId, { via: 'attention-jump' });
    // §5.8's delayed urgency reset: keep the arrived-at lamp lit for a beat so
    // you can still see WHICH session called you. Keyed by CARD id — the event
    // carries the live id, which churns on every resume, and a lamp that went
    // dark because the session respawned would defeat the whole point.
    //
    // This only LIGHTS it. The beat itself starts when the strip paints the lit
    // lamp (#320) — measuring it from here meant a slow frame could spend the
    // whole 1.5s before anything was drawn, and the user saw no lamp at all.
    sessionStore.markUrgency(sessionStore.cardIdForLive(next.sessionId));
    // "Done." relaxes to "Ready" — you have now looked at it. Every other kind
    // is untouched by ack and leaves the queue only when actually answered,
    // which is exactly why the visited set above has to exist.
    void window.switchboard?.events?.ack?.(next.sessionId);
  }, [focusSession]);
  // a theme switch must reach the popped-out windows too — they're separate
  // documents that don't inherit our <html> flags (#84)
  useEffect(() => {
    syncDocumentFlags();
  }, [theme.id]);
  const platform: Platform = bridge.platform === 'darwin' ? 'darwin' : 'other';
  const applyLeft = React.useCallback((next: LeftColumnState) => {
    leftRef.current = next;
    uiSet('railHidden', next.listHidden);
    uiSet(SESSIONS_PLACEMENT_KEY, next.placement);
    uiSet(ACTIVITY_VIEW_KEY, next.view);
    setLeft(next);
  }, []);
  const toggleRail = React.useCallback(() => applyLeft(toggleList(leftRef.current)), [applyLeft]);
  const toggleActivityView = React.useCallback(
    (id: ActivityViewId) => {
      const next = toggleView(leftRef.current, id);
      applyLeft(next);
      // opened to be typed in; the icon has the focus by now, and is no place to go back to
      if (id === SEARCH_VIEW && next.view === id) summonSearch(null, '');
    },
    [applyLeft]
  );
  // Ctrl+Shift+F (issue 2094). From a popped-out session it is that session's folder,
  // and the view is here, in the main window, like the file finder.
  const searchFiles = React.useCallback(
    (popoutCardId: string | null, page?: Document) => {
      const from = openingFromNow() ?? (document.activeElement as HTMLElement | null);
      const text = selectedText(page);
      if (popoutCardId) {
        const under = sessionStore.getState().lastActiveCard;
        setSearchScope({ pick: popoutCardId === under ? null : { cardId: popoutCardId, under } });
      }
      applyLeft({ ...leftRef.current, view: SEARCH_VIEW });
      summonSearch(from, text, page !== undefined);
    },
    [applyLeft]
  );
  // #1143. Choosing a placement SHOWS the list there: nobody picks where a
  // thing goes in order to go on not seeing it, and a choice made in Settings
  // with the list hidden would otherwise change nothing on screen.
  const placeSessions = React.useCallback(
    (placement: SessionsPlacement, hidden = false) =>
      applyLeft(placeList(leftRef.current, placement, hidden)),
    [applyLeft]
  );
  // Whose folder Ctrl+P searches (issue 2093): the session in the popped-out
  // window it was pressed in, else the one the Explorer follows. Asked of the
  // STORE when the key is pressed, and by the "is there one" half as well.
  const finderTarget = React.useCallback((popoutCardId: string | null): QuickOpenTarget | null => {
    const { sessions: open, lastActiveCard: last } = sessionStore.getState();
    const session = open.find((s) => s.id === (popoutCardId ?? last));
    if (session) {
      const folder = workFolderOf(session);
      return folder ? { folder, cardId: session.id, title: session.title } : null;
    }
    // The store's list arrives on a poll, so for the first moments of a window
    // (and of a new session) the card is on screen and not in it. The grid knows.
    const cardId = popoutCardId ? null : (grid.current?.activeCardId() ?? null);
    const folder = cardId && grid.current?.activeSessionFolder();
    return folder ? { folder, cardId, title: baseName(folder) } : null;
  }, []);
  // Contributed commands, not imported ones (§5.23): App knows the app's
  // callbacks, the registry knows who wants them. Adding a command set means
  // registering it in bootstrap.ts — no edit here.
  const commands = React.useMemo(
    () =>
      buildContributedCommands(rendererRegistry, {
          focusCard: (cardId) => focusSession(cardId, { via: 'command' }),
          // The whole gesture belongs to the grid (#531): picking a folder and
          // placing the card are one decision, because BOTH depend on which
          // window the ask came from — the dialog is parented to it and the
          // card lands in it. Mod+N pressed inside a popped-out session
          // arrives here through the popout key bridge below, so this is not a
          // main-window-only path however much it looks like one.
          newSession: () => {
            // ...and when that window is a popout, say so BEFORE starting, the
            // same way `focusSession` does. The key bridge pulls this window
            // forward after any command that ran, which here would bury the
            // popout the user is working in — underneath the folder dialog we
            // deliberately parented to it. Asked synchronously because the
            // bridge reads the flag the moment `run` returns, long before the
            // dialog resolves.
            if (grid.current?.newSessionTargetsPopout()) raisedOtherWindowRef.current = true;
            void grid.current?.newSession();
          },
          openProject: () => setOpeningProject(true),
          newWorktree: () => newWorktreeFromHere(),
          closeCard: (cardId, fromItsOwnWindow) => grid.current?.closeCard(cardId, fromItsOwnWindow),
          closeAllCards: () => grid.current?.closeAllCards(),
          // #581 — the three families that were silent to a screen reader.
          //
          // The voice is wrapped around the COMMAND rather than baked into the
          // callback, and `togglePin` is why: the rail is handed the same function
          // as `onTogglePin`, and its menu already finishes that errand its own way
          // — it restores focus to the row, whose accessible name carries "pinned"
          // (`rail.rowLabelPinned`). Announcing inside the shared callback would
          // make one menu click produce both, read back to back.
          togglePin: (cardId) => {
            togglePin(cardId); // synchronous — the store already holds the answer
            sayPinToggled(cardId);
          },
          reorderSession: (cardId, dir) => {
            const moved = reorderSession(cardId, dir);
            sayReordered(cardId, moved);
            return moved;
          },
          toggleCardView: (cardId, view) => grid.current?.toggleCardView(cardId, view),
          popOutCard: (cardId) => grid.current?.popOutCard(cardId),
          // #941 — the four palette commands that jump straight to a named rung,
          // given the voice #581 gave the two step chords one door over. Wrapped
          // here rather than in the grid for the reason the step is: the grid's
          // verbs are also driven by the card header, the strip row and E9-07's
          // layout sweeps, and none of those is a gesture that should speak.
          hideCard: (cardId) =>
            setLadderAloud(cardId, 'hidden', () => grid.current?.hideCard(cardId)),
          setLadder: (cardId, rung) =>
            setLadderAloud(cardId, rung, () => grid.current?.setLadder(cardId, rung)),
          // the one family whose outcome arrives after the command returns — the
          // grid hands back a promise that resolves when the transition is over,
          // and `stepLadderAloud` reads the rung then rather than predicting it
          stepLadder: (cardId, dir) =>
            stepLadderAloud(cardId, dir, () => grid.current?.stepLadder(cardId, dir)),
          setGlobalFocusPolicy,
          setSessionFocusPolicy,
          setLayoutMode: (mode) => grid.current?.setLayoutMode(mode),
          cycleLayoutMode: () => grid.current?.cycleLayoutMode(),
          applyLayoutPreset,
          equalizeLayout,
          toggleMaximize: (cardId) => grid.current?.toggleMaximize(cardId),
          toggleRail,
          toggleActivityView,
          // A toggle, not an open: the same chord that shows the queue puts it
          // away again, which is what every other view toggle in this set does.
          toggleEventsDrawer: () => setEventsOpen((v) => !v),
          openPalette: () => {
            measureToPaint('palette-open'); // #923
            setPaletteOpen(true);
          },
          // The bar itself is rendered by the CARD (SessionGrid) — this only
          // publishes which card is asking, because a keydown handler has no
          // way into another dockview panel's tree (§5.31, lib/find-bar-state).
          //
          // POPPED-OUT CARDS (#1214): Ctrl+F pressed IN a popped-out session's
          // window opens the bar over that session, in that window. The card
          // renders its own bar, so it travelled with the card; the command is
          // handed `popoutCardId`, and the key bridge leaves that window in
          // front (`actsInPopout`). From the MAIN window `activeCardId()` still
          // answers null for a popped-out card, so a command typed here never
          // acts on a card that is in another window.
          //
          // POPPED-OUT DOCUMENTS ARE THE EXCEPTION, and #533 had to answer that
          // §5.8 question for them: `activeDocumentId()` DOES claim a popped-out
          // viewer, because its bar renders inside the panel dockview moved into
          // that window — the bar really is over there. So the raise the bridge
          // does by default would bury the window the user is reading in, and
          // this borrows the "we already put the right window in front" flag to
          // suppress it. In the main window the flag costs nothing: the call it
          // suppresses is `window.focus()` on the window that already has focus.
          openFind: (targetId) => {
            openFindBar(targetId);
            // Asked ONLY of a document, because only a document's id is a panel
            // id: a card's is the bare uuid and its panel is `session-<uuid>`,
            // so passing one here would be a lookup that can only ever miss.
            // (It would answer "not popped out", and for a popped-out card
            // that is wrong; nothing needs the answer, because the key bridge
            // already keeps a popped-out session's window in front, #1214.)
            //
            // A `gitdiff-` DIFF PANEL is the same case (#1054): its id is a
            // panel id too, and Monaco's find opens in the window the panel is
            // in. So is the `allchanges-` stack (issue 1656), whose bar renders
            // inside the panel wherever dockview put it.
            if (
              (isDocumentPanelId(targetId) || isGitPanelId(targetId)) &&
              grid.current?.isPanelPoppedOut(targetId)
            ) {
              raisedOtherWindowRef.current = true;
            }
          },
          ...(canEditFiles()
            ? {
                canSaveFile: (panelId: string) => bufferOf(panelId) !== undefined,
                saveFile: (panelId: string) => {
                  void bufferOf(panelId)?.save();
                  // typed in a popped-out editor: that window stays in front
                  if (grid.current?.isPanelPoppedOut(panelId)) raisedOtherWindowRef.current = true;
                },
              }
            : {}),
          toggleTabRows: () => {
            toggleTabRows();
          },
          // Every open Changes tab, in this window and in any popout, reads
          // the one workspace value — so this needs no card and takes none
          // (#532, lib/diff-layout).
          toggleDiffLayout: () => {
            toggleDiffLayout();
          },
          // one workspace value, read by every open viewer (#1017)
          toggleDocumentOutline: () => {
            toggleDocumentOutline();
          },
          // the same, for Readable width (#1408)
          toggleDocumentMeasure: () => {
            toggleDocumentMeasure();
          },
          jumpToNextAttention,
          openAbout: () => setAboutOpen(true),
          // #885. ONE dep where push, quiet hours and task label size each had
          // their own; the three commands that named them are aliases onto it.
          openSettings,
          // §5.17's manager (#632). An inline thunk over a `useState` setter,
          // which is stable — so it needs no entry in the dependency list below.
          openMcpManager: () => setMcpOpen(true),
          // #815. The Help menu delivers `app.reportProblem` to this same
          // command, so the menu and the palette are one implementation.
          reportProblem: openReportProblem,
          // #1008. The Help menu delivers `app.featureRequest` to this same
          // command, so the menu and the palette are one implementation.
          featureRequest: openFeatureRequest,
          showPerfSummary: openPerfSummary,
          checkForUpdates,
          // §5.30's `Open file…`. Picking a file in the native dialog is also
          // what GRANTS it: main widens the `fs.read` scope with the chosen
          // path before answering, which is the one sanctioned way that scope
          // grows (P2-E16-02).
          canGoToFile: (cardId) => finderTarget(cardId) !== null,
          goToFile: (cardId) => {
            const on = finderTarget(cardId);
            if (on) openQuickOpen(on);
          },
          searchFiles,
          openFile: () => {
            // WHERE THE DIALOG OPENS (#569): the folder last browsed to, else
            // the focused session's own folder — its "working folder", which is
            // what the owner asked for. A hint only; picking the file is still
            // what grants read access to it.
            // The folder of the session being looked at — asked of the GRID and
            // not of the rail store, because the store's list arrives on a poll
            // and is empty for the first seconds of a window's life, which is
            // exactly when someone opens the app and reaches for File > Open
            // File. See `activeSessionFolder`.
            const folder = grid.current?.activeSessionFolder() ?? null;
            void bridge.files
              ?.pickFile?.(openFileStartFolder(folder))
              .then((picked) => {
                // #440: a refusal is a truthy object, so `if (!file)` would let
                // one past and hand it to `openDocument` as a path.
                const file = answered(picked);
                if (!file) return;
                rememberOpenedFile(file);
                grid.current?.openDocument(file);
              })
              // the one call in the app that ends in a native modal: an IPC
              // refusal resolves rather than rejects, so this is defensive — but
              // an unhandled rejection behind a dialog is a bad place to learn
              .catch(() => {});
          },
          // Help ▸ User manual. Main answers where the bundled manual's first
          // page is and grants its FOLDER, so the links between pages open in
          // the viewer like any other. Null means this build has no manual on
          // disk: main has logged why, and the live region says so here — a
          // menu item that did nothing at all is indistinguishable from one
          // that is broken (#942's argument, for a command that DID run).
          userManual: () => {
            void bridge.files
              ?.manual?.()
              .then((page) => {
                // #440: a refusal is a truthy object, not a path.
                const file = answered(page);
                if (file) grid.current?.openDocument(file);
                else sayManualMissing();
              })
              .catch(() => {});
          },
          closeAllDocuments: () => grid.current?.closeAllDocuments(),
          // §5.15's dispatch targets (P2-E13-03) — one palette entry per role. The
          // list is DATA rather than a callback because the entries themselves
          // depend on it; `CommandDeps.dispatchTemplates` has the reasoning and
          // the one staleness this accepts.
          dispatchTemplates,
          isPm: isPmCard,
          dispatchFrom: (templateId) => grid.current?.dispatchFrom(templateId),
          // §5.5's hand-off from the keyboard (#851): the chip's own picker, opened
          // on the focused card, which renders it
          handContext: (cardId) => openHandoffPicker(cardId),
          // a running source, and someone the picker would actually offer
          canHandContext: (cardId) =>
            !!sessionStore.getState().sessions.find((s) => s.id === cardId)?.liveId &&
            handoffTargets(sessionStore.getRailOrder().flat, cardId).length > 0,
      }),
    [
      dispatchTemplates,
      toggleRail,
      toggleActivityView,
      searchFiles,
      jumpToNextAttention,
      setGlobalFocusPolicy,
      setSessionFocusPolicy,
      togglePin,
      reorderSession,
      checkForUpdates,
      openSettings,
    ], // other deps read live state through refs; grid.current is stable
  );
  // chips advertise their own binding, derived from the registry so a tooltip
  // can never drift from the key that actually works
  // Whose MCP servers the manager shows (#632): the session you are IN.
  //
  // Off the STORE's rail list rather than `grid.activeSessionFolder()`, which
  // answers for the focused PANEL — the manager is opened from the palette and
  // from the composer, and both of those can run while a Changes tab holds
  // focus. `null` when nothing is active is a real state the dialog draws its
  // own line for, not an empty list pretending to be "no servers".
  const activeSession = sessions.find((s) => s.id === activeCard) ?? null;
  // where it WORKS (#1616): the worktree its agent moved into, else its folder
  const activeSessionFolder = (activeSession && workFolderOf(activeSession)) ?? null;
  const activeSessionTitle = activeSession?.title;
  /**
   * The title of the session the MODEL PICKER is acting on (#721).
   *
   * Looked up by LIVE ID, not from `activeSession`, and the difference is
   * visible the first time anyone tests this: `/model` typed in a POPPED-OUT
   * session raises the main window and opens the dialog for that session's live
   * id — while `activeCard` still names whatever is focused in the main window.
   * Using the active title there would have the dialog change one session's
   * model under another session's name, in the header AND in the confirmation.
   */
  const modelSessionTitle = modelFor
    ? (sessions.find((s) => s.liveId === modelFor)?.title ?? undefined)
    : undefined;
  const railBindingLabel = formatBinding(bindingFor(commands, 'view.rail'), platform);
  const paletteBindingLabel = formatBinding(bindingFor(commands, 'palette.open'), platform);
  const queueBindingLabel = formatBinding(bindingFor(commands, 'attention.next'), platform);
  const eventsBindingLabel = formatBinding(bindingFor(commands, 'view.events'), platform);
  const layoutBindingLabel = formatBinding(bindingFor(commands, 'layout.cycleMode'), platform);
  // the palette reads the SAME context the dispatcher does, at open time
  // ONE builder for both readers (the palette at open time, the dispatcher at
  // keypress time). They used to construct this separately, which is how a
  // command ends up enabled in the palette and dead on the keyboard.
  const commandContext = React.useCallback((sourceWindow?: Window) => {
    // read from the store, not a ref: this runs on KEYDOWN, outside React's
    // commit, so it has to see what is true now
    // the session in the popped-out window the key was pressed in (#1214)
    const popoutCardId = grid.current?.popoutCardId(sourceWindow) ?? null;
    // ⚠️ IN A SESSION'S OWN WINDOW THERE IS NO "ACTIVE CARD". Dockview's active
    // panel does not follow the user into another OS window, so without this
    // a chord pressed in a popout could pin the popped-out session and, on the
    // next press, collapse whichever docked card happened to be active behind
    // it: two chords, back to back, on two different sessions. From a popout
    // the answer is that popout's session or nothing.
    const activeCardId = popoutCardId ? null : (grid.current?.activeCardId() ?? null);
    const all = sessionStore.getRailOrder().flat;
    return {
      sessions: all,
      // the keys that count sessions count the pinned ones, then the showing project's
      showing: sessionStore.getNumbered(),
      activeCardId,
      popoutCardId,
      page: sourceWindow?.document,
      // The other thing that can have the user's attention (#533): a §5.30
      // document viewer is its own panel with no session behind it, and
      // `find.open` is the one command that takes either.
      //
      // `sourceWindow` is the one argument this builder takes, and only a
      // popped-out DOCUMENT needs it: dockview's active panel does not follow
      // the user into another OS window, so a keystroke typed in a viewer's own
      // window has to say where it came from. Absent (this window, and the
      // palette) means "the active panel", which is the answer it always was.
      activeDocumentId: grid.current?.activeDocumentId(sourceWindow) ?? null,
      // …and the third (#1054): a `gitdiff-` diff panel, by the same rule.
      activeDiffPanelId: grid.current?.activeDiffPanelId(sourceWindow) ?? null,
      // How many documents `Close all documents` would take (#543) — asked of
      // the grid for the same reason `activeGroupId` is resolved here: the
      // palette's enabled state and the keyboard's come from ONE read, so an
      // entry can never be offered and then do nothing. Deliberately NOT
      // window-scoped by `sourceWindow`: the command closes docked viewers in
      // the main window's document area wherever it was invoked from, and the
      // popped-out ones it spares are the same set from every window.
      closableDocumentCount: grid.current?.closableDocumentCount() ?? 0,
      // the viewer's Outline chip is greyed by this same answer (#1017)
      documentOutlineOffered: isOutlineOffered(),
      // ...and its Readable width chip by this one (#1408)
      documentMeasureOffered: isMeasureOffered(),
      // resolved HERE, once, so the palette's enabled state and the keyboard's
      // both come from the same read (for any command about the group)
      activeGroupId: activeCardId
        ? (sessionStore.getState().sessions.find((s) => s.id === activeCardId)?.groupId ?? null)
        : null,
      attentionCount: sessionStore.getQueue().length,
    };
  }, []);
  // Closing the app over unsaved files (E43 step 5): main asks, this saves. Told
  // once at start too, so a list from before a reload is not one main still holds.
  useEffect(() => {
    if (!canEditFiles()) return;
    window.switchboard?.files?.setUnsaved?.(unsavedFiles());
    return window.switchboard?.files?.onSaveAll?.(saveEverything, unsavedFiles);
  }, []);
  // `via` names the list it was picked from, for the focus log (#1456)
  const focusCard = React.useCallback(
    (cardId: string, via = 'palette') => focusSession(cardId, { via }),
    [focusSession]
  );
  // P2-E14-04: main asks for a card to be brought forward. Today's only sender
  // is a click on the OS toast for a held permission — main has already raised
  // the WINDOW by then, and this is the second half: land on the card that is
  // actually asking, so the gesture ends at the approval bar rather than at
  // whichever tab happened to be active. Defensive about the bridge for the
  // same reason #421's checkbox is (a partial `window.switchboard` in a unit
  // test must not throw out of a passive effect and tear the app down).
  useEffect(() => {
    const off = window.switchboard?.sessions?.onRevealCard?.((r) => {
      if (r?.cardId) focusCard(r.cardId, 'toast');
    });
    return off;
  }, [focusCard]);
  // P2-E11-05: another session sent a card a message. HOLD it — file it in the
  // card's inbox, where its composer shows it for the user to send or dismiss —
  // and tell main what became of it, because main is waiting to tell the
  // SENDING agent. Here in the app shell, not in the composer, so a message to
  // a card whose conversation is not mounted still lands and still answers.
  // Nothing in this handler submits anything; `lib/sibling-inbox.ts` has no
  // way to, and the payload has no field that could ask it to.
  useEffect(() => {
    const api = window.switchboard?.sessions;
    const off = api?.onSiblingMessage?.((m) => {
      // IS THAT CARD STILL THERE? (#774) Main resolved the target, then this
      // travelled over IPC; a card closed in between would otherwise be filed
      // under, acked as waiting, and swept at the next boot — with the sending
      // agent told for the whole session that a person had it.
      //
      // `hasCard` rather than a `some()` over the `cards` binding above, and
      // that method's docstring is where the reasoning lives: the obvious list
      // is the wrong one, and a rule spelled out at its call site is a rule
      // waiting to be spelled differently at the next one.
      //
      // ASKED OF THE STORE, not of the binding: this runs on an IPC callback,
      // outside React's commit, so it has to see what is true now rather than
      // what was true when this effect last ran. Its deps are empty
      // deliberately — re-subscribing the push channel on every card change
      // would be a far bigger hazard than a stale read.
      //
      // The body is `lib/sibling-hold.ts`, not three lines here, because the
      // interesting mistake is in the JOIN between the inbox and the card list
      // — and a join reachable only from inside this component is one no test
      // can stand in front of (#774 review round 2).
      const ack = holdSiblingMessage(m);
      // No ack for a payload that was not a message: main's own deadline then
      // reports it as unconfirmed, which is the truth.
      if (ack && typeof m?.deliveryId === 'string') {
        void api.ackSiblingMessage?.(m.deliveryId, ack)?.catch?.(() => {
          /* main times the send out and says so — nothing to add from here */
        });
      }
    });
    return off;
  }, []);
  const popoutKeysRef = React.useRef(new Map<Window, (e: KeyboardEvent) => void>());
  useEffect(() => {
    // Returns whether a command RAN — the popout bridge below needs the REAL
    // answer, not a guess from e.defaultPrevented: the composer preventDefaults
    // its own Enter, and mistaking that for a command would yank this window in
    // front of the one being typed in.
    //
    // `outcome === 'ran'` and not the truthiness of the answer, since #942 gave
    // the dispatcher three named outcomes instead of `Command | null`. A chord
    // that matched a DISABLED command must not raise this window: it speaks, but
    // it changed nothing here, and the window the user is typing in stays where
    // it is.
    const onKey = (e: KeyboardEvent, sourceWindow?: Window): boolean => {
      // while a modal owns the screen, nothing underneath it fires —
      // regardless of where focus ended up inside the modal.
      //
      if (modalBlocks(sourceWindow)) return false;
      const ctx = commandContext(sourceWindow);
      const result = dispatch(
        {
          key: e.key,
          ctrlKey: e.ctrlKey,
          metaKey: e.metaKey,
          shiftKey: e.shiftKey,
          altKey: e.altKey,
          code: e.code,
          isComposing: e.isComposing,
          repeat: e.repeat,
          target: e.target as Element | null,
          preventDefault: () => e.preventDefault(),
        },
        commands,
        ctx,
        platform,
        // fail-open: a broken command logs and is forgotten, never an uncaught
        // error in the keydown handler (the main process tails this console)
        (err, id) => console.error(`[commands] ${id} failed`, err),
      );
      // #942 — the chord matched a real binding and the command behind it is
      // disabled right now. The palette dims that entry and renders the reason;
      // a chord has no affordance at all, so the reason is spoken instead.
      if (result.outcome === 'unavailable') sayUnavailable(refusedIn(result.command, ctx));
      // it acted on the popped-out session it was pressed in (#1214): the
      // bridge below must leave that window in front
      actedInPopoutRef.current =
        result.outcome === 'ran' && !!result.command.actsInPopout && !!ctx.popoutCardId;
      return result.outcome === 'ran';
    };
    // Bubble phase, so a component that stops propagation keeps its keys. The
    // real protection for text inputs is classifyTarget in lib/commands — the
    // composer only calls preventDefault, it never stops propagation.
    window.addEventListener('keydown', onKey);

    // Popped-out sessions live in their own OS windows, but their JS runs here
    // (dockview adopts the DOM). Without this they'd be deaf to every shortcut
    // — and the palette's whole promise is that capability is never out of
    // reach (§5.8). Most of what the commands touch is in THIS window, so a
    // command that actually RUNS brings this window forward with it; an
    // ordinary keystroke in the popout never does.
    //
    // The exception is a command that jumped to ANOTHER popped-out session:
    // it already raised that window, and pulling the main window forward
    // afterwards would bury the session the user just asked for. The attention
    // jump makes this routine — the queue targets whatever is blocked, and
    // blocked sessions are exactly the ones people pop out.
    //
    // The window→handler map lives in a ref, not this closure: if the effect
    // ever re-runs (a new dep), popouts opened earlier must be re-attached,
    // not silently deafened. It maps a window to ITS handler and nothing more —
    // which windows are open is `lib/popout-windows`' answer, not a second copy
    // kept here (#227).
    const popoutKeys = popoutKeysRef.current;
    const attach = (win: Window): void => {
      if (popoutKeys.has(win)) return;
      const handler = (e: KeyboardEvent): void => {
        raisedOtherWindowRef.current = false;
        // WHERE WHAT IT DID IS SAID (#1022). The command speaks in the middle
        // of this, while the popout still has the keyboard; whether the main
        // window is about to come forward is only known once it has run. So
        // its sentences are held and released to the window the user will be
        // in: the main one if it is raised, this popout if the chord was
        // refused or did nothing here. (A command that raised ANOTHER popout
        // names no window, and falls to whichever has the keyboard by then.)
        const say = holdAnnouncements();
        let raiseMain = false;
        try {
          // `win` — which window this was typed in. A popped-out DOCUMENT is the
          // one thing a command can act on THERE rather than here (#533), and
          // dockview's active panel cannot tell us which window that is.
          actedInPopoutRef.current = false;
          raiseMain = onKey(e, win) && !raisedOtherWindowRef.current && !actedInPopoutRef.current;
          if (raiseMain) window.focus();
        } finally {
          say(raiseMain ? window : raisedOtherWindowRef.current ? undefined : stillOpen(win));
        }
      };
      popoutKeys.set(win, handler);
      win.addEventListener('keydown', handler);
    };
    const detach = (win: Window): void => {
      const handler = popoutKeys.get(win);
      if (!handler) return;
      // Forget it FIRST, then try to unhook. Since #279 this runs routinely for
      // a window that is definitively closed — the registry now drops those
      // itself, which is what sends them down here — and a dead Window is only
      // ALMOST certainly still a working EventTarget. If it ever were not, doing
      // these the other way round would keep the handler and the dead window in
      // this map forever, which is precisely the leak #279 closed, and (in the
      // loop below, outside any try) would abort the effect before it
      // subscribes, leaving every popout deaf.
      popoutKeys.delete(win);
      try {
        win.removeEventListener('keydown', handler);
      } catch {
        /* nothing left to detach from — fail open, the listener died with it */
      }
    };
    // Re-attach anything open before this (re-)run, from the REGISTRY rather
    // than from our own leftovers — that is the authority on what exists, and
    // this map is only "what I have a handler for". They can differ in one
    // direction: a popout closed while this effect was torn down leaves a key
    // behind that no `removed` will ever come for, so drop those first (dead
    // Windows are inert, but they are still retained forever).
    const open = new Set(openPopoutWindows());
    for (const win of [...popoutKeys.keys()]) if (!open.has(win)) detach(win);
    for (const win of open) {
      detach(win);
      attach(win);
    }
    const offPopouts = subscribePopoutWindows({
      added: (win) => {
        attach(win); // no-op for a window re-announced with its handler intact
        // a popout is its own document: give it our theme + tab-row flags (#84).
        // Unconditionally, including on a re-announcement — a reused window is a
        // fresh document with neither flag nor token overlay on it, and an
        // unthemed popout is the failure this call exists to prevent.
        syncDocumentFlags([win]);
      },
      removed: detach,
    });

    return () => {
      window.removeEventListener('keydown', onKey);
      offPopouts();
      // detach the LISTENERS but keep the window keys: a re-run re-attaches
      // them above with fresh handlers. (A popout closed during app teardown
      // may not fire its remove event — a dead Window in the map is inert.)
      for (const [win, handler] of popoutKeys) win.removeEventListener('keydown', handler);
    };
  }, [commands, platform, commandContext]);

  // ── the two chords claimed ABOVE the renderer (#90) ───────────────────────
  // The palette and the attention jump have to work from inside a session
  // terminal — §5.8's invariant is that capability never goes away, and from an
  // xterm every accelerator is deaf by design (the CLI owns every key it sees).
  // So the browser process claims exactly those two chords in
  // before-input-event, where nothing competes with the PTY, and sends the
  // COMMAND ID here. They therefore never arrive as a keydown at all; this is
  // their only path in the running app, and it runs the same registered
  // command the palette and the keyboard run.
  useEffect(() => {
    return bridge.onAccelerator?.(({ commandId, fromPopout }) => {
      // while a modal owns the screen, nothing underneath it fires: the
      // same guard the keydown dispatcher applies, asked of the same windows
      // (#1020). Only the popouts we know about are searched for where the
      // key was pressed.
      const pressedIn = fromPopout
        ? (focusedElementIn(openPopoutWindows(), document)?.ownerDocument.defaultView ?? undefined)
        : undefined;
      if (modalBlocks(pressedIn)) return;
      // Only the popouts we know about are searched — the registry is filled by
      // SessionGrid from dockview's own event (#227), so a window that somehow
      // missed it lands on the fallback and simply behaves as if nothing were
      // focused.
      const target = fromPopout ? focusedElementIn(openPopoutWindows(), document) : document.activeElement;
      raisedOtherWindowRef.current = false;
      // The SAME source window the keydown bridge passes (#533), so the two
      // routes to a command cannot disagree about which surface it acts on:
      // Ctrl+Shift+P → "Find in session" from inside a popped-out viewer has to
      // reach that viewer, not whatever is sitting in the grid behind it. Only
      // when the keystroke really came from a popout — `document.activeElement`
      // in THIS window would name a window that is not one, and
      // `activeDocumentId` would answer null for a docked viewer.
      const sourceWindow = fromPopout ? (target?.ownerDocument.defaultView ?? undefined) : undefined;
      // held until we know which window the user ends up in: the keydown
      // bridge's rule, for its reason (#1022)
      const say = fromPopout ? holdAnnouncements() : undefined;
      let raiseMain = false;
      try {
        const ctx = commandContext(sourceWindow);
        const result = dispatchAccelerator(
          commandId,
          commands,
          ctx,
          target,
          (err, id) => console.error(`[commands] ${id} failed`, err),
        );
        // #942, and this is the path that needs it most: these two chords are
        // claimed above the renderer precisely so they reach a user who is inside
        // a session terminal, where nothing else they press has any effect at all.
        if (result.outcome === 'unavailable') sayUnavailable(refusedIn(result.command, ctx));
        const ran = result.outcome === 'ran';
        const actedInPopout = ran && !!result.command.actsInPopout && !!ctx.popoutCardId;
        // Pressed in a popped-out window: what these commands show — the palette,
        // the grid — is in THIS window, so bring it forward. Unless the command
        // deliberately raised a different one (jumping to another popped-out
        // session), which is the same exception the keydown bridge makes.
        raiseMain = fromPopout && ran && !raisedOtherWindowRef.current && !actedInPopout;
        if (raiseMain) window.focus();
      } finally {
        say?.(raiseMain ? window : raisedOtherWindowRef.current ? undefined : stillOpen(sourceWindow));
      }
    });
    // eslint's exhaustive-deps plugin isn't installed; bridge is stable
  }, [commands, commandContext]);

  // worktree builds (#1506) and the busy-folder question: hooks, so above the gate
  useEffect(() => {
    const api = bridge.projects;
    if (!api?.jobs || !api.onJobChanged) return;
    const take = (j: WorktreeJob): void => {
      applyJob(j);
      // the worktree exists from here on: draw it
      if (j.phase === 'copying' || j.phase === 'failed' || j.phase === 'setup-failed') void refreshProjects();
      if (j.phase === 'ready') startJobRef.current(j.id);
    };
    const off = api.onJobChanged(take);
    void api
      .jobs()
      .then((list) => {
        const l = answered(list);
        if (!l) return;
        setJobs(l);
        // a build that finished while this window was loading
        for (const j of l) if (j.phase === 'ready') startJobRef.current(j.id);
      })
      .catch(() => undefined);
    return off;
  }, [refreshProjects]);
  useEffect(() => {
    setBusyFolderGate((folder) => busyGateRef.current(folder));
    return () => setBusyFolderGate(null);
  }, []);
  if (!uiReady) return <div style={{ blockSize: '100vh' }} />; // one-frame gate while UI state loads

  // Shared by the rail and the strip (#1143): "+ group" is one gesture wherever
  // the sessions are listed, so it is one function rather than two copies.
  //
  // It is one of the `groups:*` calls that come back with an ANSWER, and like
  // every other bridge call in this file it is uncaught (#326). It no longer
  // needs to be caught: main resolves `null` instead of throwing when it
  // refuses a change, so a refusal is a value to read rather than a rejection
  // nobody is listening for. `groupChangeLanded` reads it; the refresh runs
  // either way, which is what makes a refused edit revert to the truth.
  // …and so are these two: renaming a session and opening one inside a group
  // are the same gestures from a row in the rail and a row in a strip list.
  const renameCard = (cardId: string, title: string): void => {
    void bridge.sessions?.renameCard?.(cardId, title).then(() => refreshSessions());
  };
  const openInGroup = (gid: string): void => {
    void bridge.sessions?.pickFolder?.().then((picked) => {
      const folder = answered(picked); // #440: a refusal is truthy
      // a person starting a session: it asks for the name (#1282)
      if (folder) void grid.current?.newSessionInFolder(folder, gid);
    });
  };
  const activityViewList = listActivityViews(rendererRegistry);
  // The left column: whichever contributed view is showing, or nothing. The
  // sessions list arrives as an element, wired below where its props live.
  const leftColumn = (sessionsList: React.ReactNode): React.ReactNode => {
    const shown = columnView(left);
    const view = activityViewList.find((v) => v.id === shown);
    if (!view) return null;
    const context = { sessions, focusedCardId: lastActiveCard, sessionsList };
    // keyed, so each view mounts fresh and picks up the column's saved width
    return <ActivityViewHost key={view.id} view={view} context={context} />;
  };
  // #1143. The strip is what is on screen: the sessions are listed across the
  // top and the list has not been put away.
  const stripShown = left.placement === 'top' && listShown(left);
  // The rest of what a list of sessions can ask for, each defined once for the
  // reason `createGroup` is: the strip's menus (#1143) are the rail's gestures
  // made somewhere else, so they are the rail's functions.
  const openChanges = (s: RailSession): void => {
    const at = workFolderOf(s);
    if (at) grid.current?.openDiff(s.id, at, s.title);
  };
  const renameGroup = (id: string, name: string): void => {
    void bridge.groups?.update?.(id, { name }).then((next) => {
      groupChangeLanded('rename', answered(next)); // #650, as `createGroup` below
      return refreshGroups();
    });
  };
  const recolorGroup = (id: string, color: string): void => {
    void bridge.groups?.update?.(id, { color }).then((next) => {
      groupChangeLanded('recolor', answered(next)); // #650, as `createGroup` below
      return refreshGroups();
    });
  };
  const moveToGroup = (cardId: string, gid: string | null): void => {
    // it lands at the BOTTOM of the group it joins (#582). Written before the
    // move is sent, from the order on screen; every way of moving a session
    // (a drop in the list, a drop on the strip, the menu, the keyboard) comes
    // through here, so they all land the same way.
    sessionStore.landAtEndOf(cardId, gid);
    void bridge.groups?.setSessionGroup?.(cardId, gid).then(() => {
      grid.current?.moveCardToGroup(cardId, gid);
      void refreshSessions();
    });
  };
  // An AUTOMATIC folder group's two gestures (#1603). The ⊕ opens a session in
  // its folder, with no picker: the new session is ungrouped and in that
  // folder, so the folder rule puts it in the group by itself.
  const openInFolder = (folder: string): void => {
    void grid.current?.newSessionInFolder(folder);
  };
  // ── step 2 (#1506): make a worktree ──
  // Ctrl+Shift+N and the palette: the project clicked or worked in last (issue
  // 2237), and the dialog asks when that is none of several. With no project
  // there is nothing to make one in yet, so the Open project dialog.
  const newWorktreeFromHere = (): void => {
    const st = sessionStore.getState();
    if (st.projects.length === 0) return setOpeningProject(true);
    setNewWorktreeFor({ project: newWorktreeProject({ ...st, clicked: lastClicked.read() })?.id ?? null });
  };
  const goToProject = (id: string): void => grid.current?.goToProject(id);
  const createWorktree = (req: Parameters<NonNullable<typeof bridge.projects>['createWorktree']>[0]): void => {
    setNewWorktreeFor(null);
    // the session is asked for NOW, so this is when its project is shown: what
    // main says when the worktree is ready must not move the screen (issue 2252)
    goToProject(req.projectId);
    void bridge.projects
      ?.createWorktree?.(req)
      .then((job) => {
        const j = answered(job);
        if (j) applyJob(j);
        else announce(String(i18next.t('worktrees.job.refused')));
      })
      .catch(() => announce(String(i18next.t('worktrees.job.refused'))));
  };
  // A job main says is ready: claim it (once, main decides) and start its
  // session. Also the "Start session anyway" of a failed setup.
  const startJob = (jobId: string): void => {
    if (claiming.current.has(jobId)) return;
    claiming.current.add(jobId);
    void bridge.projects
      ?.claimJob?.(jobId)
      .then(async (claimed) => {
        const j = answered(claimed);
        if (!j) return;
        // `done`, or `noted`: kept on the card for its warnings (#1709)
        applyJob(j);
        await refreshProjects();
        // `startId`: another session asked for this worktree (#1800), and its
        // session takes the task main is holding
        await grid.current?.addNamedSessionCard(j.path, j.title, j.startId, j.projectId);
      })
      .catch(() => undefined)
      .finally(() => claiming.current.delete(jobId));
  };
  startJobRef.current = startJob;
  const openProjectSettings = (id: string): void => {
    setNewWorktreeFor(null);
    setSettingsFor(id);
    void bridge.projects
      ?.defaults?.()
      .then((d) => {
        const v = answered(d);
        setProjectRoot(v ? v.worktreeRoot ?? v.defaultRoot ?? null : null);
      })
      .catch(() => undefined);
  };
  // The busy-folder question (decision 6; `lib/busy-folder`). Never makes a
  // worktree itself: "new worktree" opens the dialog, prefilled.
  const busyGate = async (folder: string): Promise<boolean> => {
    const pref = getBusyFolder();
    if (pref === 'share' || !bridge.projects?.checkout) return true;
    const info = answered(await bridge.projects.checkout(folder).catch(() => null));
    if (!info) return true;
    const others = liveInCheckout(sessionStore.getState().sessions, info.toplevel);
    if (others.length === 0) return true;
    const pick =
      pref === 'worktree'
        ? 'worktree'
        : await new Promise<'worktree' | 'share' | null>((resolve) =>
            // a second question (two quick drops) answers the first "cancel",
            // so no caller is left waiting for ever (#1506 review)
            setBusyAsk((prev) => {
              prev?.resolve(null);
              return { info, others, resolve };
            })
          );
    if (pick === null) return false;
    if (pick === 'share') return true;
    let project = sessionStore.getState().projects.find((p) => pathKey(p.commonDir) === pathKey(info.commonDir));
    if (!project) {
      // a worktree needs a project: open the repo as one (nothing is created by that)
      const opened = answered(await bridge.projects.open?.({ folder: info.toplevel }).catch(() => null));
      await refreshProjects();
      project = opened ? sessionStore.getState().projects.find((p) => p.id === opened.id) : undefined;
    }
    if (project) setNewWorktreeFor({ project: project.id });
    return false;
  };
  busyGateRef.current = busyGate;
  const answerBusy = (choice: 'worktree' | 'share' | null, remember = false): void => {
    if (choice && remember) setBusyFolder(choice);
    busyAsk?.resolve(choice);
    setBusyAsk(null);
  };
  // ── finishing a worktree (#1638) ──
  const branchOf = (projectId: string, folder: string): string => {
    const wt = projects.find((p) => p.id === projectId)?.worktrees?.find((w) => pathKey(w.path) === pathKey(folder));
    return wt?.branch ?? folder.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? folder;
  };
  const hereSessions = (projectId: string, folder: string): RailSession[] =>
    sessionsInWorktree(
      sessionStore.getState().sessions,
      projects.find((p) => p.id === projectId)?.worktrees ?? null,
      folder
    );
  const afterFinish = (): void => {
    void refreshProjects();
    // a PR opened or a worktree removed: its label is news
    setPrReads((n) => n + 1);
  };
  const tr = (k: string, o?: Record<string, unknown>): string => String(i18next.t(k, o));
  const updateWorktree = (projectId: string, folder: string): void => {
    const branch = branchOf(projectId, folder);
    announce(tr('worktrees.finish.update.working', { branch, base: projectStats.get(projectId)?.base ?? 'main' }));
    void bridge.projects
      ?.updateWorktree?.(projectId, folder)
      .then((r) => {
        const o = answered(r);
        if (!o) announce(tr('worktrees.finish.refusal.git-failed', { detail: '' }));
        else if (o.kind === 'up-to-date') announce(tr('worktrees.finish.update.upToDate', { branch, base: o.base }));
        else if (o.kind === 'merged') announce(tr('worktrees.finish.update.merged', { branch, base: o.base }));
        else setFinishing({ kind: 'stopped', action: 'update', projectId, folder, outcome: o });
      })
      .catch(() => announce(tr('worktrees.finish.refusal.git-failed', { detail: '' })))
      .finally(afterFinish);
  };
  const mergeLocal = (projectId: string, folder: string): void => {
    const branch = branchOf(projectId, folder);
    const base = projectStats.get(projectId)?.base ?? 'main';
    if (!nativeConfirm(tr('worktrees.finish.merge.confirm', { branch, base }))) return;
    void bridge.projects
      ?.mergeLocal?.(projectId, folder)
      .then((r) => {
        const o = answered(r);
        if (o?.kind === 'merged') announce(tr('worktrees.finish.merge.merged', { branch, base: o.base }));
        else if (o) setFinishing({ kind: 'stopped', action: 'merge', projectId, folder, outcome: o });
        else announce(tr('worktrees.finish.refusal.git-failed', { detail: '' }));
      })
      .catch(() => announce(tr('worktrees.finish.refusal.git-failed', { detail: '' })))
      .finally(afterFinish);
  };
  const askSessionToResolve = (projectId: string, folder: string, files: readonly string[], base: string): void => {
    const target = handOffSession(hereSessions(projectId, folder), grid.current?.activeCardId() ?? null);
    setFinishing(null);
    const liveId = target?.liveId;
    if (!target || !liveId) return;
    const text = tr('worktrees.finish.update.prompt', {
      base,
      files: conflictFileLines(files, (n) => tr('worktrees.finish.update.moreFiles', { n })),
    });
    void submitPrompt(liveId, text).then((ok) => {
      announce(tr(ok ? 'worktrees.finish.update.sent' : 'worktrees.finish.update.notSent', { name: target.title }));
      if (ok) grid.current?.focusSession(liveId, { via: 'worktree-conflicts' });
    });
  };
  // The steps of removing one worktree (lib/worktree-remove): a dry run that
  // re-checks EVERYTHING first, so no session is closed for a removal that
  // would then be refused (#1638 review); then the worktree's sessions are
  // closed and waited for, so no process holds the folder and no card comes
  // back into a folder that is gone (their conversations stay in History);
  // then the removal. `closed`: cards the caller has just closed itself
  // (#1746), waited for but not closed a second time.
  const removeSteps = (
    projectId: string,
    folder: string,
    opts: { force: boolean; keepBranch: boolean; finish?: string; expectHead?: string },
    closed: readonly string[],
    onWorking?: () => void
  ) => {
    // on the card until it has been read again: it can take a minute, and the
    // card would say that the removal had stopped half way (issue 2184)
    const key = pathKey(folder);
    setRemovingWorktrees((now) => new Set(now).add(key));
    return removeWorktreeSteps(
      {
        removeWorktree: async (req) => answered(await bridge.projects?.removeWorktree?.(req)) ?? null,
        sessionsHere: () => hereSessions(projectId, folder),
        allSessions: () => sessionStore.getState().sessions,
        retireCards: (ids) => grid.current?.retireCards(ids),
        wait: (ms) => new Promise((r) => setTimeout(r, ms)),
        onWorking,
      },
      projectId,
      folder,
      opts,
      closed
    ).finally(() => {
      void refreshProjects().finally(() =>
        setRemovingWorktrees((now) => new Set([...now].filter((k) => k !== key)))
      );
    });
  };
  const removeWorktreeNow = async (
    projectId: string,
    folder: string,
    opts: { force: boolean; keepBranch: boolean; finish?: string },
    closed: readonly string[] = []
  ): Promise<void> => {
    setFinishing(null);
    const branch = branchOf(projectId, folder);
    const r = await removeSteps(projectId, folder, opts, closed, () =>
      announce(tr('worktrees.finish.remove.working'))
    );
    if (r.kind === 'removed') {
      const said = r.branchKept
        ? tr('worktrees.finish.remove.removedKept', { branch: r.branchKept })
        : tr('worktrees.finish.remove.removed', { branch });
      announce(said);
      // a folder that had to stay is the user's to delete: say which (issue 2184)
      if (r.detail) nativeAlert(`${said} ${r.detail}`);
    } else if (r.kind === 'refused') {
      nativeAlert(refusalWords(tr, r.code, r.detail));
      // there is more than they agreed to: the box again, with that in it (issue 2184)
      if (r.code === 'rest-changed') setFinishing({ kind: 'remove', projectId, folder });
    }
    // a process still holds the folder: on Windows git would half-delete it
    else if (r.kind === 'still-open') nativeAlert(tr('worktrees.finish.remove.stillOpen'));
    else announce(tr('worktrees.finish.remove.failed'));
    // the card is re-read whatever happened (since #1746 also after a refused
    // dry run, which used to skip it: a re-read shows what is really there)
    afterFinish();
  };
  // The bulk closes' removals (#1746): the ticked worktrees one after another,
  // each through the same steps, never forced, the branch always kept. One
  // that fails does not stop the next; the lot is said ONCE at the end (one
  // announcement for what went, one message for what did not).
  const removeWorktreesAfterBulkClose = async (
    list: readonly { projectId: string; folder: string }[],
    closed: readonly string[]
  ): Promise<void> => {
    let working = false;
    const results = await removeEach(list, ({ projectId, folder }) =>
      removeSteps(projectId, folder, { force: false, keepBranch: true }, closed, () => {
        if (!working) announce(tr('worktrees.finish.remove.working'));
        working = true;
      })
    );
    afterFinish();
    const { said, problems } = bulkRemoveWords(results, tr, (code, detail) => refusalWords(tr, code, detail));
    if (said) announce(said);
    if (problems) nativeAlert(problems);
  };
  // Clean up finished worktrees (#1666): the ticked ones one after another,
  // each through the same steps as Remove worktree, never forced, and only
  // on the commit the list was read on. The lot is said ONCE at the end,
  // like the bulk closes' removals.
  const cleanUpWorktrees = async (projectId: string, list: readonly CleanupRemoval[]): Promise<void> => {
    setCleanupFor(null);
    let working = false;
    const asked = new Map(list.map((x) => [pathKey(x.folder), x]));
    const results = await removeEach(
      list.map((x) => ({ projectId, folder: x.folder })),
      ({ folder }) => {
        const one = asked.get(pathKey(folder));
        // Offered because it was EMPTY. A session that turned up since (by hand,
        // or started by an orchestrator while earlier rows were going) was never
        // named to anyone, so it is not closed: the worktree is left alone.
        if (hereSessions(projectId, folder).length > 0)
          return Promise.resolve<RemoveStepsOutcome>({ kind: 'session-opened' });
        return removeSteps(
          projectId,
          folder,
          // never forced; and only on the commit the list was read on
          { force: false, keepBranch: one?.keepBranch !== false, ...(one?.head ? { expectHead: one.head } : {}) },
          [],
          () => {
            if (!working) announce(tr('worktrees.finish.remove.working'));
            working = true;
          }
        );
      }
    );
    afterFinish();
    const { said, problems } = bulkRemoveWords(
      results,
      tr,
      (code, detail) => refusalWords(tr, code, detail),
      'worktrees.cleanup.notRemoved'
    );
    if (said) announce(said);
    if (problems) nativeAlert(problems);
  };
  // Closing the last session in a worktree (#1728): the grid asks, and reads
  // what Remove worktree… reads (the check, and a dry run that is never
  // forced); a tick runs the same `removeWorktreeNow`, never forced either.
  // The bulk closes (#1746) read the same, once per worktree they list.
  const closeWorktree = bridge.projects?.removeWorktree
    ? {
        load: async (projectId: string, folder: string, live: () => boolean) => {
          const dryRun = (): Promise<RemoveOutcome | null> =>
            Promise.resolve(
              bridge.projects?.removeWorktree?.({ projectId, path: folder, force: false, keepBranch: true, dryRun: true })
            )
              .then((d) => answered(d) ?? null)
              .catch(() => null);
          const [check, first] = await Promise.all([
            Promise.resolve(bridge.projects?.removeCheck?.(projectId, folder))
              .then((c) => answered(c) ?? null)
              .catch(() => null),
            dryRun(),
          ]);
          // main runs one action per worktree at a time, and a dry run is one:
          // the dialog closed and opened again quickly finds its own last dry
          // run still going. That clears in moments; anything longer is said.
          // Not once the dialog has gone: its retries would be the next one's busy.
          let dry = first;
          for (let i = 0; i < 12 && live() && dry?.kind === 'refused' && dry.code === 'busy'; i++) {
            await new Promise((r) => setTimeout(r, 250));
            dry = await dryRun();
          }
          return { check, dry };
        },
        remove: (projectId: string, folder: string, keepBranch: boolean, closed: readonly string[]) =>
          void removeWorktreeNow(projectId, folder, { force: false, keepBranch }, closed),
        removeMany: (list: readonly { projectId: string; folder: string }[], closed: readonly string[]) =>
          void removeWorktreesAfterBulkClose(list, closed),
      }
    : undefined;

  // A starter's `close_session` (#1844): the same reads and the same steps as
  // the close question, with no question (main decided; see `started-close`).
  startedClose.current = {
    sessions: () => sessionStore.getState().sessions,
    projects: () => sessionStore.getState().projects,
    pinned: (cardId) => bulkClose([cardId], sessionStore.getPins()).doomed.length === 0,
    // a prompt that is on its way has left the box and not reached the session
    busy: (cardId) => startedCloseBlock(cardId) !== null || isSendInFlight(cardId),
    draft: (cardId) =>
      hasDraft(cardId) || loadStashedAttachments(cardId).length > 0 || heldMessages(cardId).length > 0 || isSendInFlight(cardId),
    leaving: leavingCards.current,
    // `isAt` knows the file's real path too, when it was opened through a link
    unsaved: (names) => unsavedFiles().some((file) => names.some((folder) => isInside(file, folder) || isAt(file, folder))),
    retire: (cardId) => {
      if (!grid.current) return false;
      grid.current.retireCards([cardId]);
      return true;
    },
    load: closeWorktree ? (projectId, folder) => closeWorktree.load(projectId, folder, () => true) : null,
    // The dialogs' steps, with ONE difference: nobody was asked about any
    // other session, so this removal closes none (`closesNone`). One that turns
    // up in the worktree meanwhile, running or not yet, keeps the folder.
    remove: (projectId, folder, closed, names) =>
      removeWorktreeSteps(
        {
          // asked again right before the folder goes: no answer is "not removed"
          removeWorktree: async (req) =>
            !req.dryRun && startedClose.current?.unsaved(names)
              ? null
              : (answered(await bridge.projects?.removeWorktree?.(req)) ?? null),
          sessionsHere: () => hereSessions(projectId, folder),
          allSessions: () => sessionStore.getState().sessions,
          retireCards: () => undefined,
          closesNone: true,
          wait: (ms) => new Promise((r) => setTimeout(r, ms)),
        },
        projectId,
        folder,
        { force: false, keepBranch: true },
        closed
      ).finally(() => afterFinish()),
  };

  // Projects (E42, #1637). Every edit re-reads the list either way, so a
  // refused one simply shows what is really there (the groups idiom, #650).
  /**
   * Show a project-group edit at once (#1801): the same rules main applies,
   * run here on what the window holds, so a drop does not wait on git. Main's
   * answer is re-read straight after, so a refused edit snaps back.
   */
  const applyArrangement = (edit: (a: ProjectArrangement) => ProjectArrangement | null): void => {
    const now = sessionStore.getState();
    const next = edit(arrange(now.projects.map((p) => p.id), now.projectGroups));
    if (!next) return;
    const byId = new Map(now.projects.map((p) => [p.id, p]));
    const moved = flatten(next).flatMap((id) => {
      const p = byId.get(id);
      return p ? [p] : [];
    });
    if (moved.length !== now.projects.length) return;
    projectEdits.n++;
    sessionStore.setProjectGroups([...next.groups]);
    sessionStore.setProjects(moved);
  };
  const projectActions = {
    open: () => setOpeningProject(true),
    newSessionIn: openInFolder,
    newWorktree: (id: string) => setNewWorktreeFor({ project: id }),
    ...(bridge.projects?.cleanupList ? { cleanupWorktrees: (id: string) => setCleanupFor(id) } : {}),
    settings: openProjectSettings,
    ...(editorState?.resolved
      ? {
          openInEditor: (id: string, folder: string) =>
            void bridge.projects?.openInEditor?.(id, folder).then((r) => {
              if (answered(r) === 'no-editor') announce(String(i18next.t('editor.noEditor')));
            }),
        }
      : {}),
    // Start it anyway, pressed on its project: going there on purpose (issue 2252)
    startJob: (jobId: string) => {
      const j = getJobs().find((x) => x.id === jobId);
      if (j) goToProject(j.projectId);
      startJob(jobId);
    },
    dismissJob: (jobId: string, notes?: string[]) => void bridge.projects?.dismissJob?.(jobId, notes),
    discardJob: (jobId: string) =>
      void bridge.projects?.discardJob?.(jobId).then(() => refreshProjects()),
    ...(bridge.projects?.updateWorktree
      ? {
          updateWorktree,
          mergeLocal,
          openPr: (projectId: string, folder: string) => setFinishing({ kind: 'pr', projectId, folder }),
          removeWorktree: (projectId: string, folder: string) => setFinishing({ kind: 'remove', projectId, folder }),
        }
      : {}),
    // issue 1667: the label's click. gh's answer is untrusted, so only a
    // GitHub PR page goes on to the house external-link path
    ...(bridge.files?.openExternal
      ? {
          openPullRequest: (url: string) => {
            if (isPullRequestUrl(url)) void bridge.files?.openExternal?.(url)?.catch(() => false);
          },
        }
      : {}),
    rename: (id: string, name: string) =>
      void bridge.projects?.update?.(id, { name }).then(() => refreshProjects()),
    recolor: (id: string, color: string) =>
      void bridge.projects?.update?.(id, { color }).then(() => refreshProjects()),
    setHidden: (id: string, hiddenWorktrees: string[]) =>
      void bridge.projects?.update?.(id, { hiddenWorktrees }).then(() => refreshProjects()),
    // issue 1869: the worktree sections' order. The card moves at once, for
    // the reason `move` gives below; main's answer is the record as kept, and
    // a refused one is put right by the re-read that follows either way.
    ...(bridge.projects?.update
      ? {
          setWorktreeOrder: (id: string, worktreeOrder: string[]) => {
            const now = sessionStore.getState().projects;
            if (!now.some((p) => p.id === id)) return;
            projectEdits.n++;
            sessionStore.setProjects(now.map((p) => (p.id === id ? { ...p, worktreeOrder } : p)));
            void bridge.projects?.update?.(id, { worktreeOrder }).then(() => refreshProjects());
          },
        }
      : {}),
    // #1714: the order lives in main, like the groups'; the cards redraw from
    // what main answers, so a refused move leaves them where they were.
    // Main's answer IS the new order, so the cards move at once: the refresh
    // after it runs git per project, and waiting on that made a drop look
    // as if it had not taken.
    ...(bridge.projects?.move
      ? {
          move: (id: string, beforeId: string | null) =>
            void bridge.projects?.move?.(id, beforeId).then((order) => {
              const ids = answered(order);
              const now = sessionStore.getState().projects;
              if (ids && ids.length === now.length) {
                const byId = new Map(now.map((p) => [p.id, p]));
                const moved = ids.flatMap((pid) => {
                  const p = byId.get(pid);
                  return p ? [p] : [];
                });
                // a project added or removed meanwhile: leave it to the refresh
                if (moved.length === now.length) sessionStore.setProjects(moved);
              }
              return refreshProjects();
            }),
        }
      : {}),
    // Project groups (#1801). Each answer is followed by one re-read of both
    // lists; `applyArrangement` moves the cards first, for the reason `move`
    // gives.
    ...(bridge.projects?.arrange
      ? {
          arrange: (item: ProjectTopRef, to: ProjectMoveTarget) => {
            applyArrangement((a) => moveItem(a, item, to));
            void bridge.projects?.arrange?.(item, to).then(() => refreshProjects());
          },
          setGroup: (projectId: string, groupId: string | null) => {
            applyArrangement((a) => setProjectGroup(a, projectId, groupId));
            void bridge.projects?.setGroup?.(projectId, groupId).then(() => refreshProjects());
          },
          createGroup: (name: string, projectId: string) =>
            void bridge.projects?.createGroup?.(name, projectId).then(() => refreshProjects()),
          renameGroup: (id: string, name: string) =>
            void bridge.projects?.updateGroup?.(id, { name }).then(() => refreshProjects()),
          recolorGroup: (id: string, color: string) =>
            void bridge.projects?.updateGroup?.(id, { color }).then(() => refreshProjects()),
          removeGroup: (id: string) => {
            applyArrangement((a) => removeProjectGroup(a, id));
            void bridge.projects?.removeGroup?.(id).then(() => refreshProjects());
          },
        }
      : {}),
    remove: (id: string) => {
      const name = projects.find((p) => p.id === id)?.name ?? '';
      void bridge.projects?.remove?.(id).then((ok) => {
        if (answered(ok)) announce(String(i18next.t('projects.removed', { name })));
        return refreshProjects();
      });
    },
  };
  const confirmOpenProject = (folder: string, name: string): void => {
    setOpeningProject(false);
    void bridge.projects?.open?.({ folder, name }).then(() => refreshProjects());
  };
  // A session dropped on one turns it into a group you own (Dan, 2026-11-17):
  // the folder's name, its members in their order, the dropped one last. One
  // call to main, so a refusal leaves everything as it was.
  const promoteAutoGroup = (name: string, memberIds: string[], cardId: string): void => {
    // a second drop while the first is still on its way would make a second
    // group of the same name; the members say which auto group this is
    const key = [...memberIds].sort().join('|');
    if (promoting.current.has(key)) return;
    promoting.current.add(key);
    const ids = [...memberIds.filter((id) => id !== cardId), cardId];
    void bridge.groups?.createWithSessions?.({ name, cardIds: ids }).then((made) => {
      const group = answered(made);
      if (groupChangeLanded('promote', group) && group) {
        // the order on screen survives: the new group's list is seeded with it
        sessionStore.setBucketOrder(groupBucket(group.id), ids);
        for (const id of ids) grid.current?.moveCardToGroup(id, group.id);
        announce(String(i18next.t('rail.autoPromoted', { name: group.name })));
      }
      void refreshGroups();
      void refreshSessions();
    }).finally(() => promoting.current.delete(key));
  };
  const moveGroup = (id: string, beforeId: string | null): void => {
    // #1144. The order lives in main; the list redraws from what main
    // answers, so a refused move simply leaves it as it was.
    void bridge.groups?.move?.(id, beforeId).then((order) => {
      groupChangeLanded('move', answered(order)); // #650, as `createGroup` below
      return refreshGroups();
    });
  };
  const deleteGroup = (id: string): void => {
    // members fall back to ungrouped, so the session list changes too
    void bridge.groups?.remove?.(id).then(() => {
      void refreshGroups();
      void refreshSessions();
    });
  };
  const createGroup = (name: string): void => {
    void bridge.groups?.create?.({ name }).then((made) => {
      // `answered` (#650): `groupChangeLanded` calls a change refused
      // when its argument is null/undefined, and the brand is
      // neither - so a broker refusal would log "created" for a group
      // that is not there. The refresh below reverts the rail anyway.
      groupChangeLanded('create', answered(made));
      return refreshGroups();
    });
  };

  return (
    <div style={{ blockSize: '100vh', display: 'flex', flexDirection: 'column' }}>
      {/* #581 — the app's one live region outside any surface, so the window-scoped
          chords have somewhere to speak. First child of the root and mounted
          unconditionally: it has to pre-date the news, and it belongs to no panel
          that could be collapsed out of the tree the way P2-E14-01's notices were. */}
      <LiveRegion />
      {/* ...and the same again in each popped-out window, with the last-prompt
          box: a popout is a document of its own (#1022) */}
      <PopoutSurfaces />
      {/* "Open this link in another app?" (#1658), drawn in whichever window
          the link was clicked in */}
      <AppLinkPromptHost />
      <TitleBar
        version={bridge.appVersion}
        identity={BUILD_IDENTITY}
        onOpenAbout={() => setAboutOpen(true)}
        notifEnabled={notifEnabled}
        onToggleNotif={() => {
          const next = !notifEnabled;
          setNotifEnabled(next);
          void bridge.notifications?.setPrefs?.({ enabled: next });
        }}
        layoutMode={layout.mode}
        layoutMaximized={layout.maximized !== null}
        onCycleLayoutMode={cycleLayoutMode}
        onLayoutPreset={applyLayoutPreset}
        onEqualizeLayout={equalizeLayout}
        layoutArrangeable={arrangeable >= 2}
        layoutBinding={layoutBindingLabel}
        soundsOn={soundsOn}
        onToggleSounds={() => {
          const next = !soundsOn;
          setSoundsOn(next); // optimistic; main answers with what it stored
          void bridge.notifications?.setPrefs?.({ sounds: next }).then((answer) => {
            // #650: a refused write stored nothing, so main has no answer to
            // win with. Keep the optimistic chip (what every other failure
            // here already does - the sibling calls swallow rejections) and
            // above all do not play a cue for a setting nobody changed.
            const p = answered(answer);
            if (!p) return;
            const on = p.sounds === true;
            setSoundsOn(on);
            if (on) sharedAnnouncer().play(DEFAULT_SOUND.id); // hear what you turned on
          });
        }}
        speakOn={speakOn}
        // The sample sentence is handed UP from the title bar because that is
        // the component holding `t`; App has no translator of its own.
        onToggleSpeak={(sample) => {
          const next = !speakOn;
          setSpeakOn(next);
          void bridge.notifications?.setPrefs?.({ speak: next }).then((answer) => {
            // #650, as for sounds above
            const p = answered(answer);
            if (!p) return;
            const on = p.speak === true;
            setSpeakOn(on);
            // A voice switch you cannot hear until the next event is a switch
            // you cannot test. Saying the words on the way ON is the whole
            // demonstration; saying anything on the way OFF would be a joke at
            // the user's expense.
            if (on) sharedAnnouncer().say(sample);
          });
        }}
        autoLabels={autoLabels}
        aiLabels={aiLabels}
        onCycleLabels={() => {
          // auto → AI → off → auto, mapped onto the two booleans that already
          // exist, so nothing in main, the store or the IPC changes shape.
          // Cheap first, spending second, hidden last: the state that bills the
          // owner is never the one a stray click lands on from the default.
          //
          // ⚠️ THE SCREEN-SHARE STATE IS NOW TWO CLICKS from the default rather
          // than one (§5.11, litmus #4), and that is the real cost of folding
          // two chips into one. Accepted deliberately: the bar cannot take
          // another control (#879 — 675px of overflow at the CI width), and the
          // chip says which state it is in, so the second click is informed
          // rather than hunted for.
          // ✨ AI labels → 🏷 auto labels → 🏷 labels off → ✨ AI labels (#883).
          // The DEFAULT state reads first, and the screen-share state stays two
          // clicks away from it exactly as it was before the reorder.
          const next = !autoLabels ? 'ai' : aiLabels ? 'auto' : 'off';
          const wantAuto = next !== 'off';
          const wantAi = next === 'ai';
          setAutoLabels(wantAuto); // optimistic: the chip must move on the click…
          setAiLabels(wantAi);
          // …and main answers with what it actually STORED, for both halves —
          // the first also re-publishes every visible label under the new
          // setting. `took` (#440) so a refusal reads as OFF, which is the safe
          // direction and matters most for the half that authorises spending.
          void bridge.settings?.setAutoLabels?.(wantAuto).then((on) => setAutoLabels(took(on)));
          void bridge.settings?.setAiLabels?.(wantAi).then((on) => setAiLabels(took(on)));
        }}
        railHidden={!listShown(left)}
        sessionsPlacement={left.placement}
        onPlacementClick={(clicked) => {
          const next = placementClick({ placement: left.placement, hidden: !listShown(left) }, clicked);
          placeSessions(next.placement, next.hidden);
        }}
        railBinding={railBindingLabel}
        onOpenPalette={() => {
          measureToPaint('palette-open'); // #923
          setPaletteOpen(true);
        }}
        paletteBinding={paletteBindingLabel}
      />
      {/* E21's on-screen reading (#923). Read-only, no live updates: it is a
          snapshot of what this window has measured, which is the question
          "is it better than before?" and not a dashboard. */}
      <PerfSummaryPanel
        open={perfSummaryOpen}
        onClose={() => setPerfSummaryOpen(false)}
        summary={perfSummaryData}
      />
      <AboutPanel
        open={aboutOpen}
        onClose={() => setAboutOpen(false)}
        version={bridge.appVersion}
        identity={BUILD_IDENTITY}
        platform={bridge.platform}
        onCheckForUpdates={checkForUpdates}
        onOpenSettings={() => openSettings(null)}
      />
      {/* Settings (#885) — the one modal that absorbed quiet hours, phone push
          and task label size, and took eight controls off the title bar with
          them. Rendered BEFORE `SessionGrid`, like the dialogs it replaced, so
          the ids inside it are never later in tree order than feed or viewer
          content (#654 — `PushSection.tsx` carries the argument). */}
      {/* hover a session to see its last prompt (#631): one listener on the
          document, a portal, no ids */}
      <LastPromptHover />
      <SettingsDialog
        open={settingsOpen}
        section={settingsSection}
        item={settingsItem}
        onClose={() => setSettingsOpen(false)}
        pref={pref}
        themes={themes}
        onTheme={(p) => {
          setPref(p);
          setTheme(applyPreference(p, themes));
        }}
        lang={lang}
        onLang={(l) => {
          setLang(l);
          void setLanguage(l);
        }}
        taskLabelSize={taskLabelSize}
        onSetTaskLabelSize={applyTaskLabelSize}
        sessionsPlacement={left.placement}
        onSetSessionsPlacement={(placement) => placeSessions(placement)}
        workingLook={workingLook}
        onSetWorkingLook={chooseWorkingLook}
        contextMeter={contextMeter}
        onSetContextMeter={chooseContextMeter}
        dispatchRetire={dispatchRetire}
        onSetDispatchRetire={(policy) => sessionStore.setDispatchRetire(policy)}
        quiet={quietState}
        onSetQuietWindow={setQuietWindow}
        push={pushConfig}
        pushWrite={pushWrite}
        onSetPushPrefs={(p) =>
          applyPushAnswer(p.ntfyServer !== undefined ? 'ntfyServer' : 'prefs', bridge.push?.setPrefs?.(p))
        }
        onSetPushSecret={(key: PushSecretKey, value: string) =>
          applyPushAnswer(key, bridge.push?.setSecret?.(key, value))
        }
        onTestPush={testPush}
        experimentalFork={experimentalFork}
        onToggleExperimentalFork={() => {
          const next = !experimentalFork;
          setExperimentalFork(next); // optimistic: the box must move on the click…
          // …and main answers with what it actually STORED. `took` (#440) so a
          // refusal reads as off rather than as a truthy object — the same
          // convention as auto-trust and auto-labels, and the direction that
          // matters most for an experiment nobody has switched on yet.
          void bridge.settings
            ?.setExperimentalFork?.(next)
            .then((on) => setExperimentalFork(took(on)));
        }}
        autoCheckUpdates={autoCheckUpdates}
        onToggleAutoCheckUpdates={(on) => {
          setAutoCheckUpdates(on); // optimistic, so the tick moves at once…
          void bridge.update
            ?.setPrefs?.({ autoCheck: on })
            // …then main's sanitized answer wins: it is the authority, and a
            // refused write must not leave the box saying otherwise
            .then((answer) => {
              // #650: a refused write is not an answer to be overruled by
              const p = answered(answer);
              if (p) setAutoCheckUpdates(p.autoCheck !== false);
            })
            .catch(() => {});
        }}
        betaUpdates={betaUpdates}
        onToggleBetaUpdates={(on) => {
          setBetaUpdates(on); // optimistic, like the auto-check box above…
          void bridge.update
            ?.setPrefs?.({ betaChannel: on })
            .then((answer) => {
              // …then main's stored value wins (#650: a refusal is not an answer)
              const p = answered(answer);
              if (p) setBetaUpdates(p.betaChannel === true);
            })
            .catch(() => {});
        }}
        {...(/-/.test(bridge.appVersion) ? { runningBeta: bridge.appVersion } : {})}
        statusPolling={statusPolling}
        onToggleStatusPolling={(on) => {
          setStatusPolling(on); // optimistic, like the auto-check box above…
          void bridge.health
            ?.setPrefs?.({ poll: on })
            // …then main's answer wins: it is the authority on what it will do
            .then((answer) => {
              // #650, as above
              const p = answered(answer);
              if (p) setStatusPolling(p.poll !== false);
            })
            .catch(() => {});
        }}
        perfCapture={perfCapture}
        onTogglePerfCapture={(on) => {
          // NOT optimistic about the INSTRUMENTATION, only about the tick box.
          // Main is the authority on what it stored, and the tier-2 module is
          // loaded or unloaded on that answer rather than on the click —
          // switching on something that patches prototypes because a write we
          // have not confirmed probably succeeded is the wrong way round.
          setPerfCapture(on);
          void bridge.settings
            ?.setPerfCapture?.(on)
            .then((stored) => {
              const enabled = took(stored);
              setPerfCapture(enabled);
              return setDetailEnabled(enabled);
            })
            // Main writes the run header the instant the switch flips, so the
            // file exists NOW. Without this re-read, "Show the file" stays
            // greyed out for the rest of the session after you turn capture on
            // — and the only thing that refreshes it is a click on the button
            // being greyed out.
            .then(() => bridge.perf?.hasCapture?.())
            .then((yes) => setHasCapture(took(yes)))
            .catch(() => {});
        }}
        {...(bridge.perf?.reveal
          ? {
              onRevealCapture: () => {
                void bridge.perf?.reveal?.().then((ok) => setHasCapture(took(ok)));
              },
            }
          : {})}
        hasCapture={hasCapture}
      />
      <McpManagerDialog
        open={mcpOpen}
        onClose={() => setMcpOpen(false)}
        folder={activeSessionFolder}
        {...(activeSessionTitle ? { sessionTitle: activeSessionTitle } : {})}
        // The LIVE session under the active card, for Reconnect (#714), and
        // `null` is a real state rather than a missing value: a suspended card
        // has servers to list and nothing to type into. Main is what decides
        // whether typing means anything on that session's transport — this only
        // says which session it is.
        liveId={activeSession?.liveId ?? null}
      />
      <ModelPickerDialog
        open={modelFor !== null}
        onClose={() => setModelFor(null)}
        // The session `/model` was typed in — NOT the active card. `open` is
        // derived from the same state so the two can never disagree about which
        // session the dialog on screen belongs to.
        liveId={modelFor}
        {...(modelSessionTitle ? { sessionTitle: modelSessionTitle } : {})}
      />
      <ReportProblemDialog
        open={reportOpen}
        onClose={() => setReportOpen(false)}
        status={reportStatus}
        onSubmit={async (draft) => {
          // E21's numbers join the report HERE rather than in the dialog (#927).
          // The dialog's job is a subject and a description; it does not need to
          // know this feature exists, and the bridge call is already here.
          //
          // Swallowed on failure, deliberately: a report about the app feeling
          // slow is the last thing that should be lost to a failure in the code
          // that measures slowness. Main prints "not collected" rather than
          // nothing, so an absent section is still a stated fact.
          let perf: PerfSummary | undefined;
          try {
            perf = await perfSummary();
          } catch {
            perf = undefined;
          }
          const full: ReportDraft = { ...draft, ...(perf ? { perf } : {}) };

          const answer = bridge.diagnostics?.submit?.(full);
          // No namespace, or a refusal: a real result saying nothing was sent,
          // rather than a rejected promise the dialog would have to catch.
          if (!answer) return unavailableReport(draft.destination);
          return answer
            .then((r) => answered(r) ?? unavailableReport(draft.destination))
            .catch(() => unavailableReport(draft.destination));
        }}
        onSetToken={(value) => {
          const answer = bridge.diagnostics?.setGitHubToken?.(value);
          // A write we could not even attempt is `ok: false` — the dialog says
          // so rather than clearing the field as though it had landed.
          const refused = (): ReportWriteResult => ({
            status: reportStatus ?? unknownReportStatus(),
            ok: false,
          });
          if (!answer) return Promise.resolve(refused());
          return answer
            .then((r) => {
              const laundered = answered(r);
              if (!laundered) return refused();
              const next = laundered.status;
              // THE WHOLE POINT OF THE ROUND TRIP. Without this the panel goes
              // on saying "no GitHub sign-in was found — paste a token below"
              // after a save that WORKED, while holding the fresh answer in
              // hand. It is the only setup gesture in the feature, and it is
              // aimed squarely at the machine where `gh` is absent — which is
              // never this one, so hand-testing here would never show it.
              setReportStatus(next);
              return laundered;
            })
            .catch(() => refused());
        }}
        // THE SAME GATE the update dialog's links go through
        // (`update:openExternal` → `isAllowedReleaseUrl`), which refuses
        // anything that is not https on github.com. A filed issue's URL is
        // exactly that, so this needs no door of its own — and opening one
        // would be a second, weaker path to the browser.
        onOpenIssue={(url) => void bridge.update?.openExternal?.(url)?.catch(() => {})}
      />
      {/* Help ▸ Feature request… (#1008). Report a problem's twin, and note
          what it does NOT have beside it: no status fetch, no perf summary, no
          `onOpenIssue`. The dialog hands main three strings; main composes the
          address and opens the user's own mail client or browser with the form
          already filled in. Nothing is posted from here, which is why there is
          no URL for this side to be handed back. */}
      <FeatureRequestDialog
        open={featureOpen}
        onClose={() => setFeatureOpen(false)}
        onSubmit={(draft: FeatureRequestDraft): Promise<FeedbackResult> => {
          const answer = bridge.feedback?.featureRequest?.(draft);
          // No namespace, or a refusal: a real result saying nothing was sent,
          // rather than a rejected promise the dialog would have to catch.
          if (!answer) return Promise.resolve(unavailableFeedback(draft.channel));
          return answer
            .then((r) => answered(r) ?? unavailableFeedback(draft.channel))
            .catch(() => unavailableFeedback(draft.channel));
        }}
      />
      <UpdateDialog
        open={updateOpen}
        status={updateStatus}
        install={installStatus}
        onClose={closeUpdateDialog}
        onUpdate={startUpdate}
        onOpenUrl={(url) => void bridge.update?.openExternal?.(url)?.catch(() => {})}
        onCancelInstall={() => void bridge.update?.cancelInstall?.()?.catch(() => {})}
        onIgnore={(version) => {
          ignoredVersion.current = version;
          // An answer, so the corner nudge goes too — including one left over
          // from an earlier close of the same release.
          setUpdateNotice(null);
        }}
        onSkip={(version) => {
          setUpdateNotice(null);
          void bridge.update?.setPrefs?.({ skippedVersion: version })?.catch(() => {});
        }}
      />
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        commands={commands}
        contextOf={commandContext}
        focusCard={focusCard}
        platform={platform}
      />
      <QuickOpen platform={platform} />
      {/* shows nothing unless the workspace cannot be saved — either the file
          is from a newer build (#168) or the writes themselves keep failing
          (#207). It reads and follows both itself */}
      <WorkspaceNoticeBanner />
      {/* rendered unconditionally, and gated INSIDE: its live region has to
          exist before the preflight answer lands or the warning is announced to
          nobody (#222). Same reason as its sibling above. */}
      <PreflightBanner shown={!preflightOk} />
      {/* §5.14's local corroboration. Rendered unconditionally and gated
          INSIDE, exactly like the two banners above: its live region has to
          exist before the push lands or the one sentence that says "this may
          not be you" is announced to nobody. */}
      <ServiceHealthBanner status={serviceHealth} />
      {/* one time, after the update that gave a pin its new meaning (issue 2253) */}
      <PinsNotice />
      {/* #1143: the sessions, listed across the top instead of down the left.
          Gated INSIDE like the banners above so the shell column stays a
          flat list.

          NOTHING ELSE LISTS SESSIONS UP HERE ANY MORE (#1164). There used to
          be a row of lamps and a Collapsed strip in this spot, in every
          placement; the owner had both removed outright. What they did is
          done by the list that is on screen — the rail or this strip: the
          "N need you" total, one click to any session, a dashed edge on a
          session that is folded away, and the outline on the one the last
          jump landed on. With the list put away, none of that is on screen,
          by his choice. */}
      <SessionsStrip
        shown={stripShown}
        folded={foldedCards}
        urgency={urgency}
        groups={groups}
        projects={projects}
        projectGroups={projectGroups}
        order={railOrderNow}
        pms={pmCards}
        needing={needing}
        finished={finished}
        pinned={pinned}
        selectedId={activeCard}
        labelLines={LABEL_LINES[taskLabelSize]}
        onCreateGroup={createGroup}
        onNewSession={() => void grid.current?.newSessionHere()}
        onOpenInGroup={openInGroup}
        onOpenInFolder={openInFolder}
        onPromoteAutoGroup={promoteAutoGroup}
        onFocus={(cardId) => focusSession(cardId, { via: 'tabs' })}
        onClose={(cardId) => grid.current?.closeCard(cardId)}
        onDiff={openChanges}
        onRename={renameCard}
        onTogglePin={togglePin}
        onMoveToGroup={moveToGroup}
        onRenameGroup={renameGroup}
        palette={palette}
        onRecolorGroup={recolorGroup}
        onDeleteGroup={deleteGroup}
        onOpenAll={(cardIds) => {
          // The strip sends only the cards that are folded away. Each goes back
          // to its full card in the slot it left — "undo the folding", not a
          // rearrangement — and ONE AT A TIME: two transitions in flight race
          // on the slot's group (see `jumpCardLadder`), which is why the layout
          // sweep awaits each move too. Focus ends on the last one opened.
          void (async () => {
            for (const id of cardIds) {
              // several projects' sessions: one switch, to the last one's, and
              // the others are open when the user goes there (issue 2252)
              if (id !== cardIds[cardIds.length - 1] && grid.current?.openElsewhere(id)) continue;
              await grid.current?.setLadder(id, 'expanded');
            }
          })();
        }}
        onPlace={(placement) => placeSessions(placement)}
        onReorder={reorderBucket}
        onMoveGroup={moveGroup}
      />
      {/* §5.8's batch prompt (P2-E9-11). LAST in the stack of bands, directly
          above the workspace, on purpose: it is the only one of them that comes
          and goes with events rather than with the user's own actions, and
          anywhere higher it would shove the two permanent strips down the
          screen every time a fleet parked. Renders nothing when nothing groups.
          Outside the grid for the reason the strips are — a group spans cards,
          and dockview has not mounted most of them. */}
      <BatchApprovalBar
        batch={permissionBatch}
        members={batchMembers}
        onDecide={decideBatch}
        colorScheme={theme.colorScheme}
      />
      {/* The one child of this column that is MEANT to give. `flex: 1` is
          `flex: 1 1 0%` — a basis of ZERO — and a flex container shares out
          negative free space in proportion to each item's shrink factor times
          its basis, so this absorbs NOTHING: in a window too short for the
          stack, every missing pixel comes off the auto-basis bars above and
          below instead. That is the intent (the workspace is what should be
          squeezed), and it is also why every one of those bars has to opt out
          by hand with `flexShrink: 0`. always-visible-notices.test.ts rosters
          them; this is the line that makes the roster necessary. */}
      {/* `position: relative` is load-bearing (P2-E14-01): it is what the
          events drawer's `position: absolute` is measured against. Without it
          the drawer would resolve to the nearest positioned ancestor — the
          viewport — and hang over the status bar and the strips, covering the
          very readouts that are supposed to stay legible while it is open.
          `always-visible-notices.test.ts` pins the pair. */}
      <div style={{ flex: 1, display: 'flex', minBlockSize: 0, position: 'relative' }}>
        <ActivityBar
          views={activityViewList}
          isShown={(id) => viewShown(left, id)}
          onToggle={toggleActivityView}
          bindingFor={(id) => formatBinding(bindingFor(commands, id), platform)}
        />
        {leftColumn(
          <SessionsRail
            sessions={sessions}
            groups={groups}
            needing={needing}
            finished={finished}
            palette={palette}
            // #877 — the shared table turns the owner's chosen size into a line
            // count, so "full" cannot mean three lines here and two on a card.
            labelLines={LABEL_LINES[taskLabelSize]}
            onRename={renameCard}
            onFocus={(cardId) => focusSession(cardId, { via: 'rail' })}
            onDiff={openChanges}
            onClose={(cardId) => grid.current?.closeCard(cardId)}
            selectedId={activeCard}
            /* These three (`createGroup` is the first, above the return) are
               the `groups:*` calls that come back with an
               ANSWER, and like every other bridge call in this file they are
               uncaught (#326). They no longer need to be caught: main resolves
               `null` instead of throwing when it refuses a change, so a refusal
               is a value to read rather than a rejection nobody is listening
               for. `groupChangeLanded` reads it; the refresh runs either way,
               which is what makes a refused edit revert to the truth.
               `remove` and `setSessionGroup` below answer nothing and refuse
               the same way — quietly, with a line in the log. */
            folded={foldedCards}
            urgency={urgency}
            onCreateGroup={createGroup}
            onNewSession={() => void grid.current?.newSessionHere()}
            onPlaceClicked={lastClicked.note}
            onRenameGroup={renameGroup}
            onRecolorGroup={recolorGroup}
            pinned={pinned}
            onTogglePin={togglePin}
            manualOrder={manualOrder}
            lineage={lineage}
            starters={starters}
            pms={pmCards}
            reviews={reviews}
            work={pmWork}
            staying={staying}
            onReorder={reorderBucket}
            onMoveToGroup={moveToGroup}
            onOpenInGroup={openInGroup}
            onOpenInFolder={openInFolder}
            onPromoteAutoGroup={promoteAutoGroup}
            onMoveGroup={moveGroup}
            onDeleteGroup={deleteGroup}
            projects={projects}
            projectGroups={projectGroups}
            projectActions={bridge.projects ? projectActions : undefined}
            projectStats={projectStats}
            removingWorktrees={removingWorktrees}
            projectPrs={projectPrs}
          />
        )}
        {openingProject && (
          <OpenProjectDialog
            pickFolder={async () => answered(await bridge.sessions?.pickFolder?.()) ?? null}
            inspect={async (folder) => answered(await bridge.projects?.inspect?.(folder)) ?? null}
            sessionRepoKeys={sessions.map((s) => s.repoKey)}
            projectNames={new Map(projects.map((p) => [p.id, p.name]))}
            onConfirm={confirmOpenProject}
            onCancel={() => setOpeningProject(false)}
          />
        )}
        {(() => {
          const id = newWorktreeFor?.project;
          const p = id ? projects.find((x) => x.id === id) : undefined;
          return newWorktreeFor && (p || !id) ? (
            <NewWorktreeDialog
              key={id ?? 'ask'}
              project={p}
              projects={projects}
              loadBranches={async (of) => answered(await bridge.projects?.branches?.(of)) ?? null}
              onCreate={createWorktree}
              onCancel={() => setNewWorktreeFor(null)}
              onOpenSettings={openProjectSettings}
            />
          ) : null;
        })()}
        {(() => {
          const p = settingsFor ? projects.find((x) => x.id === settingsFor) : undefined;
          return p ? (
            <ProjectSettingsDialog
              key={p.id}
              project={p}
              appRoot={projectRoot}
              loadBranches={async () => answered(await bridge.projects?.branches?.(p.id)) ?? null}
              pickFolder={async () => answered(await window.switchboard.sessions.pickFolder()) ?? null}
              onSave={async (patch) => {
                const r = answered(await bridge.projects?.configure?.(p.id, patch));
                await refreshProjects();
                return r ? r.problems : null;
              }}
              onClose={() => setSettingsFor(null)}
            />
          ) : null;
        })()}
        {(() => {
          const p = cleanupFor ? projects.find((x) => x.id === cleanupFor) : undefined;
          return p ? (
            <CleanupWorktreesDialog
              key={p.id}
              projectName={p.name}
              load={async () => answered(await bridge.projects?.cleanupList?.(p.id)) ?? null}
              openSessions={(folder) => hereSessions(p.id, folder).length}
              onConfirm={(list) => void cleanUpWorktrees(p.id, list)}
              onCancel={() => setCleanupFor(null)}
            />
          ) : null;
        })()}
        {finishing?.kind === 'remove' && (
          <RemoveWorktreeDialog
            key={`${finishing.projectId}:${finishing.folder}`}
            branch={branchOf(finishing.projectId, finishing.folder)}
            load={async () => answered(await bridge.projects?.removeCheck?.(finishing.projectId, finishing.folder)) ?? null}
            sessions={hereSessions(finishing.projectId, finishing.folder).map((s) => s.title)}
            onConfirm={(opts) => void removeWorktreeNow(finishing.projectId, finishing.folder, opts)}
            onCancel={() => setFinishing(null)}
          />
        )}
        {finishing?.kind === 'pr' &&
          (() => {
            const { projectId, folder } = finishing;
            const p = projects.find((x) => x.id === projectId);
            const fill = prefillPullRequest({
              purpose: p?.purposes?.[pathKey(folder)],
              branch: branchOf(projectId, folder),
              sessions: hereSessions(projectId, folder).map((s) => ({ title: s.title, taskLabel: s.taskLabel })),
              sessionsHeading: tr('worktrees.finish.pr.sessionsHeading'),
            });
            return (
              <PullRequestDialog
                key={`${projectId}:${folder}`}
                load={async () => answered(await bridge.projects?.prContext?.(projectId, folder)) ?? null}
                initialTitle={fill.title}
                initialBody={fill.body}
                onSubmit={async (req) => {
                  const r = answered(await bridge.projects?.openPr?.({ projectId, path: folder, ...req }).catch(() => null));
                  if (r?.kind === 'opened') {
                    announce(tr('worktrees.finish.pr.opened', { number: r.pr.number }));
                    void bridge.files?.openExternal?.(r.pr.url)?.catch(() => false);
                    setFinishing(null);
                    afterFinish();
                    return null;
                  }
                  return r ? refusalWords(tr, r.code, r.detail) : tr('worktrees.finish.refusal.gh-failed', { detail: '' });
                }}
                onClose={() => setFinishing(null)}
              />
            );
          })()}
        {finishing?.kind === 'stopped' &&
          (() => {
            const { projectId, folder, outcome, action } = finishing;
            const target = handOffSession(hereSessions(projectId, folder), grid.current?.activeCardId() ?? null);
            return (
              <UpdateStoppedDialog
                key={`${projectId}:${folder}`}
                branch={branchOf(projectId, folder)}
                action={action}
                outcome={outcome}
                sessionName={target?.title ?? null}
                onAskSession={() =>
                  askSessionToResolve(
                    projectId,
                    folder,
                    outcome.files ?? [],
                    outcome.kind === 'conflicts' ? outcome.base : (projectStats.get(projectId)?.base ?? 'main')
                  )
                }
                onAbort={() => {
                  setFinishing(null);
                  const branch = branchOf(projectId, folder);
                  void bridge.projects
                    ?.abortUpdate?.(projectId, folder)
                    .then((ok) =>
                      announce(
                        answered(ok)
                          ? tr('worktrees.finish.update.aborted', { branch })
                          : tr('worktrees.finish.update.abortFailed')
                      )
                    )
                    .finally(afterFinish);
                }}
                onClose={() => setFinishing(null)}
              />
            );
          })()}
        {busyAsk && (
          <BusyFolderDialog
            others={busyAsk.others.map((o) => o.title)}
            working={busyAsk.others.some((o) => o.status === 'working')}
            branch={busyAsk.info.branch}
            dirty={busyAsk.info.dirty}
            recommendWorktree={recommendWorktree(busyAsk.others, busyAsk.info.dirty)}
            onChoose={(c, remember) => answerBusy(c, remember)}
            onCancel={() => answerBusy(null)}
          />
        )}
        <SessionGrid
          colorScheme={theme.colorScheme}
          seedPanels={bridge.seedPanels ?? 0}
          onCardsChanged={(c) => sessionStore.setCards(c)}
          onArrangeableChanged={setArrangeable}
          onActiveCardChanged={(c) => sessionStore.setActiveCard(c)}
          controller={grid}
          // a tab's right-click menu (#1281): the lists' own gestures
          sessionMenu={{ rename: renameCard, diff: openChanges, moveToGroup, togglePin }}
          onDispatchesLost={setLostDispatches}
          closeWorktree={closeWorktree}
        />
        {/* Shape B: the panel's content, in an overlay drawer that is shut by
            default. It is the LAST child of the workspace row and out of flow,
            so the grid above it is laid out as if it were not there — which is
            the item: the 220px this used to hold goes to the session grid in
            every layout mode. App still owns the subscription and the walk
            cursor (E9-03); the drawer is a shape, not a new home for state. */}
        <EventsDrawer
          open={eventsOpen}
          onOpen={() => setEventsOpen(true)}
          onClose={() => setEventsOpen(false)}
          drawerBinding={eventsBindingLabel}
          sessions={sessions}
          events={listedEvents}
          queueEvents={attentionFeed}
          visited={visited}
          queueBinding={queueBindingLabel}
          onFocus={(id) => focusSession(id, { via: 'events' })}
          onVisit={(eventId) => sessionStore.visit(eventId)}
          held={heldPermissions}
          onDecidePermission={decideHeld}
          onAllowAllSession={allowAllFromEvents}
          filter={eventsFilter}
          onFilterChange={setEventsFilter}
          railOrder={railCardIds}
          reconnectOffer={reconnectOffer}
          onRestoreLayout={() => {
            grid.current?.restoreRescuedPopouts();
            setReconnectOffer(false);
          }}
          onDismissOffer={() => setReconnectOffer(false)}
          updateNotice={updateNotice}
          onUpdateNow={() => {
            setUpdateNotice(null);
            setUpdateOpen(true);
          }}
          onDismissUpdateNotice={() => setUpdateNotice(null)}
          incidents={serviceHealth?.incidents}
          historyRepairs={historyRepairs}
          onDismissHistoryRepair={(id) => {
            // main owns the list — it outlives this window, so the dismissal has
            // to as well. The local drop is what makes the click feel immediate.
            bridge.sessions?.dismissHistoryRepair?.(id);
            setHistoryRepairs((prev) => prev.filter((n) => n.id !== id));
          }}
          lostDispatches={lostDispatches}
          onDismissLostDispatch={(cardId) =>
            setLostDispatches((prev) => prev.filter((d) => d.cardId !== cardId))
          }
          digest={digest}
          onClearDigest={clearDigest}
        />
      </div>
      <StatusBar
        // SESSIONS, not `cards` (#1084). `cards` is dockview's PANEL list, and an
        // open document or diff is a panel: one session beside one README read
        // "2 sessions" down here while the rail's footer, a few inches up, said
        // 1. Same list the rail counts, so the two cannot disagree: the rows it
        // has, so not the sessions of items that are over (issue 2256).
        count={railOrderNow.listed.length}
        theme={theme}
        serviceHealth={serviceHealth}
        cliVersion={cliVersion}
        totalOutputTokens={workspaceUsage.output}
        totalCostUsd={workspaceCost.usd}
        unpricedSessions={workspaceCost.unpriced}
        apiKeySessions={workspaceCost.apiKeySessions}
        apiKeyCostUsd={workspaceCost.apiKeyUsd}
        {...(workspaceLimits.length ? { planLimits: workspaceLimits } : {})}
        attentionCount={attentionDepth}
        attentionHottest={attentionHottest}
        attentionBinding={queueBindingLabel}
      />
    </div>
  );
}
