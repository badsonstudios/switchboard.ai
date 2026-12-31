import type { StartOffer } from '../shared/models';
import type {
  CheckoutInfo,
  NewWorktreeRequest,
  ProjectBranches,
  ProjectDefaults,
  ProjectInspection,
  ProjectRecord,
  ProjectSettingProblem,
  ProjectWorktrees,
  WorktreeJob,
  LocalMergeOutcome,
  PullRequestContext,
  PullRequestOutcome,
  PullRequestRequest,
  CleanupList,
  RemoveCheck,
  RemoveOutcome,
  RemoveRequest,
  UpdateOutcome,
  ProjectPullRequests,
  ProjectStats,
} from '../shared/projects';
import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { HtmlInput, HtmlPreviewEvent, HtmlPreviewMessage, HtmlPreviewRequest, HtmlSurface } from '../shared/html-preview';
import type { OrderFrom, ReadOnlyWhy, UpgradeSummary } from '../shared/upgrade';
import type { ContextMenuLabels } from '../shared/context-menu';
import type { SessionNote, SessionNoteChange } from '../shared/session-note';
import type { SentFileLook, SentFileOpen } from '../shared/sent-file';
import type { BackgroundTask, BackgroundTasksChange } from '../shared/background-tasks';
import type { SessionWorker, SessionWorkersChange } from '../shared/session-workers';
import type { WorktreeClaim, WorktreeClaimsChange } from '../shared/worktree-maker';
import type { CloseCardRequest, CloseCardResult, StartCardRequest, StartedByChange, WakeCardRequest } from '../shared/started-sessions';
import type { WakeAnswer } from '../shared/worker-sleep';
import type {
  FirstMessage,
  HandOver,
  JobControl,
  JobControlled,
  ProjectControlled,
  PmAnswer,
  PmChange,
  PmRecord,
  PmSettings,
  PmSettingsKey,
  PmSettingsSave,
  PmText,
  PmTextKey,
  PmTextOpenIn,
  PmTextOpened,
  PmTextSave,
} from '../shared/pm';
import type { NewPm } from '../shared/project-pms';
import type { PmRulesFile, PmRulesSave, ProjectRules } from '../shared/pm-rules';
import type { RemoteControlChange, RemoteControlView } from '../shared/remote-control';
import type { KeepAwakeState } from '../shared/keep-awake';
import type { ClaudeExtraArgsSave } from '../shared/claude-extra-args';
import type { SlashCommand, SlashHint } from '../shared/slash-commands';
import type { MentionPrompt } from '../shared/mention-prompt';
import type { ContextOffer } from '../shared/context-drop';
import type {
  DispatchOptions,
  DispatchPrepared,
  DispatchRequestWire,
} from '../shared/dispatch-wire';
import type { DispatchInjectResult } from '../shared/dispatch-result';
import type {
  ConversationHistory,
  ConversationHistoryRequest,
  ConversationPinRequest,
} from '../shared/session-history';
import type { PromptAttachment } from '../shared/prompt-attachments';
import type { TaskLabelSize } from '../shared/task-label-size';
import type { SiblingAck, SiblingMessage } from '../shared/sibling-message';
import type {
  BindingSnapshot,
  CliCost,
  ResetCause,
  TranscriptSearchRequest,
  TranscriptSearchResult,
} from '../shared/transcripts';
import type { PermissionRequestDto, StandingGrants } from '../shared/ipc/permissions';
import type {
  DirListResult,
  FileListResult,
  FileReadOptions,
  FileReadResult,
  FileWatchNotice,
  FileKnower,
  FileWriteRequest,
  FileWriteResult,
} from '../shared/ipc/fs';
import type {
  FileAttachmentResult,
  FileCreateRequest,
  FileCreateResult,
  FileRenameRequest,
  FileRenameResult,
  FileTrashRequest,
  FileTrashResult,
} from '../shared/ipc/file-ops';
import type { FileSearchEvent, FileSearchRequest, FileSearchStart } from '../shared/ipc/file-search';
import type { PdfReadResult } from '../shared/pdf';
import type { AppLinkChoice, OpenAppLinkResult } from '../shared/app-links';
import type {
  McpAddRequest,
  McpHealthWire,
  McpInventoryWire,
  McpStatusWire,
  McpMutationResult,
  McpScope,
} from '../shared/mcp';
import type {
  UpdateHandshake,
  UpdateInstallStatus,
  UpdatePrefs,
  UpdateStatus,
} from '../shared/update';
import type {
  AutonomyMode,
  DispatchFacts,
  SessionCardWire,
  SessionExitWire,
  SwitchConversationResult,
  SessionNotStarted,
  SessionRecordWire,
  SessionSummary,
  StatusChange,
  SuggestedTitle,
  TurnStopped,
} from '../shared/sessions';
import type { BriefingTextResult, SwitchAiResult } from '../shared/ai-switch';
import type { CompactionSummaryResult } from '../shared/compaction';
import type {
  ReportDraft,
  ReportResult,
  ReportStatus,
  ReportWriteResult,
} from '../shared/diagnostics';
import type { FeatureRequestDraft, FeedbackResult } from '../shared/feedback';
import type { PerfBatch, PerfLoopDelay } from '../shared/perf';
import type { TestDisplaySetResult, TestDisplayState } from '../shared/test-display';
import type { ControlVerdict } from '../shared/control';
import type { SessionControlsWire } from '../shared/engine-controls';
import type { NotificationPrefs } from '../shared/notifications';
import type { WorkspaceSaveState } from '../shared/workspace';
import type { HistoryRepairNotice } from '../shared/history-repair';
import type { FolderSettingsDecision, FolderSettingsNotice } from '../shared/folder-ai-settings';
import type { FileVersions } from '../shared/file-versions';
import type { ServiceHealthPrefs, ServiceHealthStatus } from '../shared/service-health';
import type {
  AiListItem,
  AiLoginResult,
  AisSnapshot,
  CustomAiAddResult,
  CustomAiDraft,
  CustomAiTestResult,
  DefaultAiState,
  RegistryCheckResult,
} from '../shared/ais';
import type {
  PushConfig,
  PushPrefs,
  PushSecretKey,
  PushSendResult,
  PushWriteResult,
} from '../shared/push';
import type { QuietState } from '../shared/quiet-hours';
import type { ContinueChange, PendingContinue, PlanLimitReport } from '../shared/plan-limit';
import type { ClearSuppressedResult, SuppressedEvent } from '../shared/suppressed';
import type { AudioChannelName, AudioPlayCue, AudioSpeakCue, CardSound } from '../shared/sounds';
import type {
  DriveAnswer,
  MovedFolderAsk,
  MovedFolderLookResult,
  MovedFolderMove,
  MovedFolderMoveResult,
} from '../shared/moved-folder';
import { AUDIO_FAILED_CHANNEL, AUDIO_PLAY_CHANNEL, AUDIO_SPEAK_CHANNEL } from '../shared/sounds';

// The notification prefs (`notifications:*`, below) were a hand-written
// `NotifPrefs` interface here until #618, and inlined three times before
// P2-E14-05a named them. Naming them fixed the three inline copies against each
// other and left the gap that mattered open: nothing compared this file's copy
// to main's, and `notifications:getPrefs` returns
// `workspace.getNotificationPrefs()` VERBATIM, so the two were one record
// described twice. `NotificationPrefs` in `shared/notifications.ts` is now the
// only declaration, and `main/workspace/store.ts` uses the same one.

const versionArg = process.argv.find((a) => a.startsWith('--switchboard-version='));
const seedArg = process.argv.find((a) => a.startsWith('--switchboard-seed-panels='));
const seedSessionArg = process.argv.find((a) => a.startsWith('--switchboard-seed-session='));
const seedDocArg = process.argv.find((a) => a.startsWith('--switchboard-seed-document='));
const muteAudioArg = process.argv.find((a) => a.startsWith('--switchboard-mute-audio='));
const editFilesArg = process.argv.find((a) => a.startsWith('--switchboard-edit-files='));
const restoreGapArg = process.argv.find((a) => a.startsWith('--switchboard-restore-start-gap-ms='));

/** Distinguishes one viewer's file watch from another's (P2-E16-04). Minted
 *  here, opaque to main, and never reused — a token that came back round would
 *  deliver a dead panel's notices to a live one. */
let watchSeq = 0;

/**
 * Open file watches, by token (P2-E16-04).
 *
 * ONE `ipcRenderer` listener for the whole window, not one per viewer.
 * `ipcRenderer` is an EventEmitter with Node's default ceiling of ten, and §5.30
 * lets a user pin as many documents as they like — so a listener per panel is a
 * `MaxListenersExceededWarning` in the console of anyone who reads eleven files,
 * and a warning nobody can act on is noise that hides the ones they can.
 */
const fileWatchers = new Map<string, (notice: FileWatchNotice) => void>();
ipcRenderer.on('fs:changed', (_e, notice: FileWatchNotice) => {
  // A notice for a token that has already unsubscribed is ordinary: main may
  // have pushed it before the unwatch landed.
  fileWatchers.get(notice?.token)?.(notice);
});

/** Open HTML previews, by name (issue 2090). One listener for the window, for `fileWatchers`' reason. */
let previewSeq = 0;
const previewListeners = new Map<string, (event: HtmlPreviewEvent) => void>();
ipcRenderer.on('htmlPreview:event', (_e, message: HtmlPreviewMessage) => {
  previewListeners.get(message?.id)?.(message.event);
});

/**
 * A LIVE session record, exactly as main puts it on the wire.
 *
 * DERIVED, not mirrored (#590). This used to be a hand-written copy of
 * `SessionRecord` in `main/sessions/session-manager.ts`, and nothing compiled
 * the two against each other — an IPC boundary carries JSON, not types, so the
 * compiler had no reason to look. It drifted twice: `transport` was optional
 * here while required there (#445, which made SessionGrid invent a second
 * default for a field that is never missing), and `status` said `string` where
 * the record says `SessionStatus`. Both copies are now one declaration in
 * `shared/sessions.ts`, which main's record extends and this alias IS.
 *
 * Main's own bookkeeping (`killRequested`) is deliberately not declared here —
 * it lives on `SessionRecord`. Undeclared, NOT withheld: main returns the
 * record verbatim and structured clone carries every property, so the value
 * still arrives; nothing can read it without adding it here first. `create()`
 * below shows the same thing from the other side, re-declaring `autonomy` for
 * the one caller that needs it.
 *
 * NOT the persisted CARD returned by `cards()` below. That one describes what
 * the user set up and survives a restart; this describes a process running
 * right now. Their `transport` fields differ ON PURPOSE — the card's is
 * optional because absence means "never chose", this one is required because a
 * live session is always hosted on something. Don't merge them.
 */
export type SessionRecordDto = SessionRecordWire;

// The bridge grows with each subsystem. Every surface is promise/event based.
//
// WHAT THE RETURN TYPES BELOW PROMISE (#346). They describe what the HANDLER
// answers, and they are exact for THIS bridge: the broker answers an
// `IpcRefusal` instead when a caller lacks the channel's capability, and this
// renderer is granted every capability, so it cannot be refused. They are
// deliberately not widened by `| IpcRefusal` — see `shared/ipc/refusal.ts` for
// the argument. If this preload ever stops being first-party, or first-party
// stops holding `allCapabilities()`, these types become a lie and an
// `isIpcRefusal` check belongs here.
const api = {
  appVersion: versionArg ? versionArg.split('=')[1] : 'unknown',
  platform: process.platform,
  /** scripted-check seam: pre-populate N placeholder cards at boot */
  seedPanels: seedArg ? Number(seedArg.split('=')[1]) || 0 : 0,
  /**
   * scripted-check seam (issue 2040): the restored-start queue's gap, in ms.
   * Absent unless a dev/test build was launched with
   * `SWITCHBOARD_RESTORE_START_GAP_MS`; main never passes it when packaged.
   */
  restoreStartGapMs: ((): number | undefined => {
    const n = restoreGapArg ? Number(restoreGapArg.split('=')[1]) : NaN;
    return Number.isFinite(n) && n > 0 ? n : undefined;
  })(),
  /** scripted-check seam: auto-create one real session in this folder */
  seedSessionFolder: seedSessionArg ? seedSessionArg.split('=').slice(1).join('=') : '',
  /**
   * scripted-check seam: open one document viewer at boot (P2-E16-02).
   *
   * It grants NOTHING — the path still has to be inside the read scope, so a
   * spec seeds a session folder and points this at a file within it. That is
   * deliberate: a seam that widened the scope would be a seam that could be
   * used to test the scope away.
   */
  seedDocument: seedDocArg ? seedDocArg.split('=').slice(1).join('=') : '',
  workspace: {
    getLayout: (): Promise<unknown> => ipcRenderer.invoke('workspace:getLayout'),
    setLayout: (layout: unknown): void => ipcRenderer.send('workspace:setLayout', layout),
    /** A workspace for each project (issue 2252): the arrangements not on screen. */
    getWorkspaces: (): Promise<unknown> => ipcRenderer.invoke('workspace:getWorkspaces'),
    setWorkspaces: (workspaces: unknown): void => ipcRenderer.send('workspace:setWorkspaces', workspaces),
    getUi: (): Promise<unknown> => ipcRenderer.invoke('workspace:getUi'),
    setUi: (ui: unknown): void => ipcRenderer.send('workspace:setUi', ui),
    /**
     * The workspace file was written by a newer switchboard.ai, so nothing
     * this run changes will be saved (#110/#168). Fixed at load — one read.
     */
    isReadOnly: (): Promise<boolean> => ipcRenderer.invoke('workspace:isReadOnly'),
    /** why this run saves nothing; null when it does (issue 2260) */
    whyReadOnly: (): Promise<ReadOnlyWhy | null> => ipcRenderer.invoke('workspace:whyReadOnly'),
    /** what the one upgrade from 0.8.167 changed here; null = nothing to tell */
    upgradeSummary: (): Promise<UpgradeSummary | null> => ipcRenderer.invoke('workspace:upgradeSummary'),
    upgradeRead: (): void => ipcRenderer.send('workspace:upgradeRead'),
    /**
     * Can the workspace file still be written? (#207)
     *
     * Not the same question as `isReadOnly`, which is about the file being
     * from the future and is fixed for the run. This one is about the WRITES
     * failing — a full disk, a permission, something holding the file — and it
     * comes and goes, so read it once on mount and then follow
     * `onSaveStateChanged`.
     */
    saveState: (): Promise<WorkspaceSaveState> => ipcRenderer.invoke('workspace:saveState'),
    /** saving started failing, or started working again (#207) */
    onSaveStateChanged: (cb: (s: WorkspaceSaveState) => void): (() => void) => {
      const h = (_e: unknown, s: WorkspaceSaveState): void => cb(s);
      ipcRenderer.on('workspace:saveStateChanged', h);
      return () => ipcRenderer.removeListener('workspace:saveStateChanged', h);
    },
  },
  /**
   * Hand main the four right-click menu labels, translated (#526).
   *
   * The menu itself is built in the browser process — only it can offer a real
   * Cut/Copy/Paste — but only the renderer has i18next, so the strings travel
   * the other way. Sent at boot and again on every language change; main keeps
   * the last set and falls back to English before the first one arrives.
   */
  setContextMenuLabels: (labels: ContextMenuLabels): void =>
    ipcRenderer.send('app:contextMenuLabels', labels),
  /**
   * A `window.confirm` / `window.alert` just closed: have main put the keyboard
   * back (#909). On Windows the page otherwise takes clicks but no keys until
   * you switch apps. Fire-and-forget; main acts only on a focused window of
   * ours. Callers go through `lib/native-dialog.ts`, never this directly.
   */
  refocusAfterDialog: (): void => ipcRenderer.send('app:refocusAfterDialog'),
  /** display work areas, for popout-position rescue on restore (E8-02) */
  workAreas: (): Promise<Array<{ x: number; y: number; width: number; height: number }>> =>
    ipcRenderer.invoke('app:workAreas'),
  /** move the popout window currently at `from` to `to` (E8-06 restore) */
  movePopout: (
    from: { x: number; y: number },
    to: { left: number; top: number; width: number; height: number }
  ): Promise<boolean> => ipcRenderer.invoke('app:movePopout', from, to),
  /** the popped-out window that closed last: did it go because the app was asked to exit, whether or not it did (issue 2316)? */
  popoutClosedByExit: (): Promise<boolean> => ipcRenderer.invoke('app:popoutClosedByExit'),
  /**
   * Bring a popped-out window to the front (#571).
   *
   * ONLY MAIN CAN DO THIS. The renderer holds a `Window` for its popout and
   * `window.focus()` on it does not raise an OS window on Windows — which is
   * why clicking a popped-out session in the rail appeared to do nothing even
   * though the code had asked for exactly that since E9-01.
   *
   * `groupId` selects among windows MAIN ITSELF made: its registry is keyed by
   * the dockview group in the frame name, so a renderer-supplied id can only
   * ever name a window we already opened, or nothing (#531's rule, reused).
   * Name it with the WINDOW's key (`lib/popout-window-key`), never a panel's
   * own group: a popout can hold several groups (#1456).
   *
   * `trace` is for the log only (`SWITCHBOARD_DEBUG=focus`): which card, picked
   * from which list, and the group the panel is really in. It selects nothing.
   */
  raisePopout: (
    groupId: string,
    trace?: { cardId?: string; via?: string; panelGroupId?: string }
  ): Promise<boolean> => ipcRenderer.invoke('app:raisePopout', groupId, trace),
  /**
   * Bring the MAIN window forward (P2-E13-03).
   *
   * The mirror of `raisePopout`, and it exists for the same measured reason: a
   * renderer's own `window.focus()` does not raise a window on Windows (#571), and a
   * dockview popout shares this renderer's context — so a dialog that renders into
   * the main window's DOM, asked for from a popout, needs main to do the raising.
   */
  raiseMain: (trace?: { cardId?: string; via?: string }): Promise<boolean> =>
    ipcRenderer.invoke('app:raiseMain', trace),
  /**
   * A session that needs you may bring the window hosting it to the front
   * (#756) — the main window, or the popout `groupId` names. Asked only when
   * the session's focus-stealing policy allows it (`raisesHostWindow`); main
   * still gates it on the master switch, quiet hours and whether the window can
   * be reached, and resolves what happened (`raised`, `refused`, `quiet-hours`…).
   */
  attentionRaise: (req: { groupId?: string | null; cardId?: string }): Promise<string> =>
    ipcRenderer.invoke('app:attentionRaise', req),
  /**
   * The "N need you" count on the app icon (#1605). `count` 0 clears it; on
   * Windows `png` is the overlay picture and `label` its spoken words.
   */
  setAttentionBadge: (req: { count: number; png?: string; label?: string }): Promise<boolean> =>
    ipcRenderer.invoke('app:setAttentionBadge', req),
  /**
   * Keep-awake (#1670): whether the computer is being kept awake for working
   * sessions and which ones (`keepAwake`, pushed on every change through
   * `onKeepAwake`), and the battery level this window can read and main
   * cannot (`reportBattery`, a level from 0 to 1, or null for none).
   */
  keepAwake: (): Promise<KeepAwakeState> => ipcRenderer.invoke('power:keepAwake'),
  onKeepAwake: (cb: (s: KeepAwakeState) => void): (() => void) => {
    const h = (_e: unknown, s: KeepAwakeState): void => cb(s);
    ipcRenderer.on('power:keepAwakeChanged', h);
    return () => ipcRenderer.removeListener('power:keepAwakeChanged', h);
  },
  reportBattery: (level: number | null): Promise<boolean> => ipcRenderer.invoke('power:battery', level),
  /**
   * "Open folder in editor" (#1608). `get` answers the choice and which known
   * editors this machine has; `set` stores a choice; `openFolder` opens the
   * CARD's own folder (main reads it) and answers what happened.
   */
  editor: {
    get: (): Promise<{ choice: string; customPath?: string; installed: string[]; resolved: string | null }> =>
      ipcRenderer.invoke('editor:get'),
    /** a CHOICE only; a custom program is set by `pickCustom`, never sent */
    set: (pref: { choice: string }): Promise<boolean> => ipcRenderer.invoke('editor:set', pref),
    /** main's own file dialog for a custom program; resolves whether one was set */
    pickCustom: (): Promise<boolean> => ipcRenderer.invoke('editor:pickCustom'),
    openFolder: (cardId: string): Promise<'opened' | 'no-editor' | 'no-folder'> =>
      ipcRenderer.invoke('editor:openFolder', cardId),
    /** One file, in the same editor (E43 step 8). Main refuses one the app could not read itself. */
    openFile: (p: string): Promise<'opened' | 'no-editor' | 'no-file'> => ipcRenderer.invoke('editor:openFile', p),
  },
  /** a display was (re)connected — new work areas (E8-06 reconnect offer) */
  onDisplaysChanged: (
    cb: (areas: Array<{ x: number; y: number; width: number; height: number }>) => void
  ): (() => void) => {
    const h = (_e: unknown, areas: Array<{ x: number; y: number; width: number; height: number }>) =>
      cb(areas);
    ipcRenderer.on('app:displaysChanged', h);
    return () => ipcRenderer.removeListener('app:displaysChanged', h);
  },
  /**
   * One of the two chords claimed above the renderer was pressed (#90) — in
   * this window or in a popout, which runs no JS of its own. The payload names
   * a command in the registry; the renderer runs it there.
   */
  onAccelerator: (
    cb: (p: { commandId: string; fromPopout: boolean }) => void
  ): (() => void) => {
    const h = (_e: unknown, p: { commandId: string; fromPopout: boolean }): void => cb(p);
    ipcRenderer.on('app:accelerator', h);
    // Tell main someone is listening. Until this lands it claims no chord at
    // all, so a keystroke is never taken from the page with nothing to act on
    // it — the fail-open rule, at the one moment it is easy to break (#90).
    ipcRenderer.send('app:acceleratorReady');
    return () => ipcRenderer.removeListener('app:accelerator', h);
  },
  /** a popout window was moved or resized — re-save the layout (#86) */
  onPopoutGeometryChanged: (cb: () => void): (() => void) => {
    const h = (): void => cb();
    ipcRenderer.on('app:popoutGeometryChanged', h);
    return () => ipcRenderer.removeListener('app:popoutGeometryChanged', h);
  },
  /** sandbox-safe path for a dropped File (drag-folder-onto-window, E3-04) */
  pathForFile: (file: File): string => webUtils.getPathForFile(file),
  /**
   * Sessions and their cards. These do NOT reject when main refuses (#347, and
   * #326 for `groups:*`): a call main declines RESOLVES `null`, having logged
   * why, so a caller that forgets a `.catch()` — which is most callers in this
   * app — cannot turn an ordinary UI gesture into an unhandled renderer
   * rejection. `null` means "nothing happened"; re-read the truth and show it.
   * Why this shape and not a `.catch()` policy: `main/sessions/ipc.ts`, top of
   * file. Most of this surface was already shaped that way — `setTransport`
   * answers `{ ok, reason }`, `submitPrompt` and `interrupt` answer `false`.
   */
  sessions: {
    /**
     * Pick a project folder.
     *
     * `popoutGroupId` is the dockview group id of a popped-out window, and it
     * parents the dialog to THAT window instead of the main one (#531): a
     * modal that opens behind the window you clicked in — or drags the whole
     * app forward on top of it — is not a dialog, it is a jump scare. Main
     * falls back to the main window when the id names nothing it knows, so a
     * window that closed mid-click still gets a usable picker.
     */
    pickFolder: (popoutGroupId?: string, near?: string): Promise<string | null> =>
      // `near`: a folder that is gone (issue 2190); the picker opens in the
      // nearest folder above it that is there
      ipcRenderer.invoke('sessions:pickFolder', popoutGroupId, near),
    /**
     * A card whose folder was renamed or moved (issue 2190). `look` changes
     * nothing and says what to ask first; `move` checks it all again and does it.
     */
    movedFolderLook: (ask: MovedFolderAsk): Promise<MovedFolderLookResult> =>
      ipcRenderer.invoke('sessions:movedFolderLook', ask),
    movedFolderMove: (req: MovedFolderMove): Promise<MovedFolderMoveResult> =>
      ipcRenderer.invoke('sessions:movedFolderMove', req),
    /** The drive a card's folder is on did not answer: main looks on for a minute, once for all cards on it. */
    driveAnswers: (folder: string): Promise<DriveAnswer> => ipcRenderer.invoke('sessions:driveAnswers', folder),
    isDirectory: (p: string): Promise<boolean> => ipcRenderer.invoke('sessions:isDirectory', p),
    /**
     * The name a new session asking for `wanted` would be given — `wanted`, or
     * `wanted-N` when that is taken — and whether to ask the user at all
     * (#1282). Main's own rule, so the naming dialog shows the real final name.
     * Null for a blank or non-string `wanted`.
     */
    suggestTitle: (wanted: string): Promise<SuggestedTitle | null> =>
      ipcRenderer.invoke('sessions:suggestTitle', wanted),
    /**
     * Start (or `--resume`) the live session for a card.
     *
     * Resolves NULL when the session did not start: `cardId`/`folder` missing,
     * a folder that is not a directory (a card whose folder was moved, deleted
     * or unplugged — the reachable one), or a spawn the provider could not do.
     * The reason is in the app log. It can still REJECT if the wiring AFTER a
     * successful spawn fails, which is a bug rather than a refusal and would
     * leave a live session behind, so callers keep a `.catch` too —
     * `SessionGrid`'s spawn effect reads both and treats them the same.
     */
    create: (opts: {
      cardId: string;
      folder: string;
      title: string;
      autonomy?: AutonomyMode;
      /**
       * Open this card ON a conversation picked out of the history list
       * (P2-E20-01, §5.33) — rather than on whatever the card's own lineage
       * points at, which is what every other start does.
       *
       * Only honoured for a card that holds no conversation of its own, and
       * refused (a `null` answer) when the conversation cannot be resumed or
       * another card already has it.
       */
      resumeConversationId?: string;
      /**
       * Where that picked conversation is filed, when its own folder is gone
       * (#1643). Only a place for main to LOOK; main still checks it is there.
       */
      filedUnder?: string;
      /**
       * A prepared dispatch this card is the target of (P2-E13-03, §5.15).
       *
       * Opaque: the briefing it names never leaves main — the renderer carries a
       * handle, not a document. SINGLE USE, which is what stops a remounted card
       * being briefed twice, and fail-open when unknown: the card starts as an
       * ordinary session rather than refusing to start at all.
       */
      dispatchId?: string;
      /**
       * What this card knows about its dispatch (#1400) — the AI, the role,
       * the sender; never the briefing. Main uses it only for a FIRST start
       * whose `dispatchId` it never held (a relaunch), to refuse by name.
       */
      dispatchedAs?: DispatchFacts;
      /** a start main is holding for this card (#1800): opaque, single use */
      startId?: string;
      /**
       * This new card's own command-line options for Claude, one per line
       * (issue 1651). Main checks them and keeps them on the card.
       */
      claudeExtraArgs?: string[];
      /**
       * Open this card as a FORK of another session's conversation (§5.5
       * Level 3, P2-E11-12) — it starts carrying that conversation's whole
       * history, and the original is left untouched.
       *
       * Experimental and off by default; main refuses this outright when the
       * flag is off, rather than trusting the renderer not to send it.
       *
       * `sourceFolder` travels because the source may live in a DIFFERENT
       * project folder from this card — that is the case the feature exists for.
       */
      forkFrom?: { sourceSessionId: string; sourceFolder: string };
    }): Promise<
      | (SessionRecordDto & {
          cardId: string;
          priorUsage?: {
            input: number;
            output: number;
            cacheRead: number;
            cacheCreate: number;
            thinking?: number;
          };
          priorModel?: string;
          /** the CLI's own cost figure for this card's last conversation (#787) */
          priorCliCost?: CliCost;
          /** the provider's price for `priorUsage`; absent = no price (#1288) */
          priorEstimateUsd?: number;
          autonomy?: AutonomyMode;
          taskLabel?: string;
        })
      // a refusal the card can name — a dispatched card's AI is gone (#1318)
      | SessionNotStarted
      | null
    > => ipcRenderer.invoke('sessions:create', opts),
    list: (): Promise<SessionRecordDto[]> => ipcRenderer.invoke('sessions:list'),
    /** composer autocomplete data (E10-07): builtins + project/user commands */
    slashCommands: (liveId: string): Promise<SlashCommand[]> =>
      ipcRenderer.invoke('sessions:slashCommands', liveId),
    /** why some skills are not in that list: loose files the AI ignores (#1328),
     *  and MCP server skills not listed yet (issue 1662) */
    slashHints: (liveId: string): Promise<SlashHint[]> =>
      ipcRenderer.invoke('sessions:slashHints', liveId),
    /** the composer's `@` popup list (P2-E11-07) — the bus's own `summariesFrom` */
    summaries: (): Promise<SessionSummary[]> => ipcRenderer.invoke('sessions:summaries'),
    /**
     * The prompt a draft with `@Name` mentions actually sends, or the reasons it
     * must not go (P2-E11-08). `null` = main refused the call itself.
     */
    resolveMentions: (liveId: string, text: string): Promise<MentionPrompt | null> =>
      ipcRenderer.invoke('sessions:resolveMentions', liveId, text),
    /**
     * The same, after ASKING each named session to write its own handoff
     * (#1126). Slow on purpose — it resolves when they have answered, or after
     * the wait gives up — and `handoffs` on the answer says how each came out.
     */
    resolveMentionsWithHandoff: (liveId: string, text: string): Promise<MentionPrompt | null> =>
      ipcRenderer.invoke('sessions:resolveMentionsWithHandoff', liveId, text),
    /** stop waiting for the handoffs this session asked for; the send then does not go */
    cancelHandoff: (liveId: string): Promise<boolean> =>
      ipcRenderer.invoke('sessions:cancelHandoff', liveId),
    /**
     * What a dropped context chip is offering (P2-E11-10, §5.5): the three
     * fidelities, the size of each, and the text each would inject — all from
     * one build of one package, so the number shown and the block delivered
     * describe the same read. `null` = no offer could be made.
     */
    contextOffer: (ref: string): Promise<ContextOffer | null> =>
      ipcRenderer.invoke('sessions:contextOffer', ref),
    /**
     * Every persisted CARD, with its live status joined on (E7-05).
     *
     * DERIVED, not mirrored (#618) — the same treatment `SessionRecordDto`
     * got in #590, for the same reason and one shape over. This was written out
     * inline here AND inline in the `sessions:cards` handler, and the copies
     * had already parted: `status` said `string` where main answers a
     * `SessionStatus` or the card-only `'suspended'`, so a renderer comparing
     * against a status nothing can produce compiled fine and never fired. Main
     * now ANNOTATES the handler with the same type, so a field added on one
     * side alone fails `tsc` there.
     *
     * NOT `SessionRecordDto`. A card is what the user set up and survives a
     * restart; a record is a process running right now. Their `transport`
     * fields are different fields on purpose — the card's is optional because
     * absence means "never chose" (#445) — and the note that says so lives with
     * the two declarations in `shared/sessions.ts`.
     */
    cards: (): Promise<SessionCardWire[]> => ipcRenderer.invoke('sessions:cards'),
    knownCards: (): Promise<Array<{ cardId: string; identity: SessionRecordDto['identity'] }>> =>
      ipcRenderer.invoke('sessions:knownCards'),
    renameCard: (cardId: string, title: string): Promise<void> =>
      ipcRenderer.invoke('sessions:renameCard', cardId, title),
    closeCard: (cardId: string): Promise<void> => ipcRenderer.invoke('sessions:closeCard', cardId),
    /** End the card's live session and keep the card. `restarted`: because the user is restarting it. */
    dropLive: (cardId: string, restarted?: boolean): Promise<void> =>
      ipcRenderer.invoke('sessions:dropLive', cardId, restarted),
    /**
     * Open a past conversation IN this card (#1090). Refused, with the reason,
     * while the card is busy, when another card holds the conversation, or when
     * it is not there to resume — and a refusal changes nothing.
     */
    switchConversation: (
      cardId: string,
      conversationId: string,
      /** `stopFirst`: the user was asked and said to stop a working session for this (#1127) */
      opts: { stopFirst?: boolean } = {}
    ): Promise<SwitchConversationResult> =>
      ipcRenderer.invoke('sessions:switchConversation', {
        cardId,
        conversationId,
        ...(opts.stopFirst === true ? { stopFirst: true } : {}),
      }),
    /**
     * Switch this card to another AI (E40 item 11, #1294). The conversation it
     * leaves is parked, never dropped; switching back resumes it. Refused, with
     * the reason, while the card is busy (ask, then send `stopFirst`) or when
     * that AI is not here — and a refusal changes nothing.
     */
    switchAi: (
      cardId: string,
      providerId: string,
      opts: { stopFirst?: boolean } = {}
    ): Promise<SwitchAiResult> =>
      ipcRenderer.invoke('sessions:switchAi', {
        cardId,
        providerId,
        ...(opts.stopFirst === true ? { stopFirst: true } : {}),
      }),
    /**
     * The exact text an AI was briefed with when a card switched to it (E40
     * item 12, #1295) — "see what it was told". `ref` is the mark's
     * `briefingRef`. Never rejects: a missing file answers `gone`.
     */
    briefingText: (ref: string): Promise<BriefingTextResult> =>
      ipcRenderer.invoke('sessions:briefingText', ref),
    setTaskLabel: (cardId: string, label: string): Promise<void> =>
      ipcRenderer.invoke('sessions:setTaskLabel', cardId, label),
    setAutonomy: (cardId: string, autonomy: AutonomyMode): Promise<AutonomyMode | undefined> =>
      ipcRenderer.invoke('sessions:setAutonomy', cardId, autonomy),
    // NO `setTransport` (#952). It chose a card's transport (P2-E18-08b) and
    // applied to the NEXT spawn, like autonomy — the CLI cannot change either on a
    // live session — reporting `pending` when a session was running under the card
    // so the UI could say the change was queued rather than implying it took
    // effect. #873 removed the ⋯ menu item that called it; this item removed the
    // other value it could carry. `sessions/ipc.ts` keeps the parts of its design
    // that still apply elsewhere.
    /**
     * Rename a LIVE session by its live id.
     *
     * Resolves NULL when nothing was renamed — an id this app does not know, or
     * an argument main refused (#347). No caller yet: the rail and the palette
     * rename by CARD id via `renameCard`, which is what survives a restart.
     */
    rename: (id: string, title: string): Promise<SessionRecordDto | null> =>
      ipcRenderer.invoke('sessions:rename', id, title),
    /**
     * A live session moved (#618) — `main/sessions/ipc.ts` sends the manager's
     * `StatusChange` verbatim.
     *
     * TYPED, and this is the #590 defect one channel over: the callback took
     * `change: unknown` and both readers in `SessionGrid` cast it back to
     * `{ sessionId: string; to: string }`. `to` is a `SessionStatus`, so a
     * `string` there let `change.to === 'complete'` — a status no state machine
     * produces — compile and silently never fire. The union is now the
     * declaration on both sides of the wire.
     *
     * The CARD id is not in here: `sessionId` is the LIVE id, and a card that
     * wants the change looks it up (`SessionGrid` compares against `live.id`).
     */
    onStatus: (cb: (change: StatusChange) => void): (() => void) => {
      const h = (_e: unknown, c: StatusChange) => cb(c);
      ipcRenderer.on('sessions:status', h);
      return () => ipcRenderer.removeListener('sessions:status', h);
    },
    /**
     * A live session's turn was STOPPED, and this is who stopped it (issue
     * 1706): you, another session, or Claude Code. At most once per turn, and
     * often just after the `done` it explains (the CLI's own word arrives on
     * the hook listener, a beat behind the stream). `sessionId` is the LIVE id.
     */
    onStopped: (cb: (stopped: TurnStopped) => void): (() => void) => {
      const h = (_e: unknown, s: TurnStopped) => cb(s);
      ipcRenderer.on('sessions:stopped', h);
      return () => ipcRenderer.removeListener('sessions:stopped', h);
    },
    /**
     * A card gained or lost its live session (#170) — re-read `cards()`.
     *
     * Signal only: no payload, because the list is `cards()` and nothing else.
     * Why this exists at all is in `main/sessions/ipc.ts`, above `bindLive`.
     */
    onCardsChanged: (cb: () => void): (() => void) => {
      const h = (): void => cb();
      ipcRenderer.on('sessions:cardsChanged', h);
      return () => ipcRenderer.removeListener('sessions:cardsChanged', h);
    },
    /**
     * What the app repaired about a card's conversation history this run (#539):
     * a conversation ADOPTED by the repair sweep, or one CEDED because two cards
     * pointed at it.
     *
     * Both halves, because the two producers straddle the window's lifetime —
     * the cede happens at workspace load, before this window existed, so a
     * mounting window asks `historyRepairs()` for what it missed and subscribes
     * for what comes next. Main holds the list in the workspace file, so a
     * notice survives a quit the user never noticed it and `dismissHistoryRepair`
     * is the only thing that takes one away.
     */
    historyRepairs: (): Promise<HistoryRepairNotice[]> =>
      ipcRenderer.invoke('sessions:historyRepairs'),
    /** acknowledge one — it is gone for good, including across a restart */
    dismissHistoryRepair: (id: string): void =>
      ipcRenderer.send('sessions:dismissHistoryRepair', id),
    onHistoryRepair: (cb: (notice: HistoryRepairNotice) => void): (() => void) => {
      const h = (_e: unknown, n: HistoryRepairNotice): void => cb(n);
      ipcRenderer.on('sessions:historyRepair', h);
      return () => ipcRenderer.removeListener('sessions:historyRepair', h);
    },
    /** what the cards say about a folder's own settings that were left out of their session */
    folderSettings: (): Promise<FolderSettingsNotice[]> => ipcRenderer.invoke('sessions:folderSettings'),
    onFolderSettings: (cb: (all: FolderSettingsNotice[]) => void): (() => void) => {
      const h = (_e: unknown, all: FolderSettingsNotice[]): void => cb(all);
      ipcRenderer.on('sessions:folderSettingsChanged', h);
      return () => ipcRenderer.removeListener('sessions:folderSettingsChanged', h);
    },
    /** the user's answer to one; true when the settings are used from the next start on */
    decideFolderSettings: (id: string, use: boolean): Promise<boolean> =>
      ipcRenderer.invoke('sessions:decideFolderSettings', id, use),
    /** the answers so far, and taking one back: that folder is asked about again */
    folderDecisions: (): Promise<FolderSettingsDecision[]> => ipcRenderer.invoke('sessions:folderDecisions'),
    forgetFolderDecision: (key: string): Promise<FolderSettingsDecision[]> =>
      ipcRenderer.invoke('sessions:forgetFolderDecision', key),
    /**
     * A card's task label changed (P2-E7-06) — usually because the CLI wrote a
     * title into its transcript and nothing in the renderer asked for it.
     *
     * Carries the value, unlike `onCardsChanged`: the grid's card header keeps
     * its label in local state, so there is nothing there to re-read, and
     * `cards()` resolves a git root per card — far too expensive to run every
     * time one string moves. `label` is undefined when the card has none to
     * show, which includes an auto label the user has switched off.
     */
    onTaskLabel: (cb: (p: { cardId: string; label?: string }) => void): (() => void) => {
      const h = (_e: unknown, p: { cardId: string; label?: string }) => cb(p);
      ipcRenderer.on('sessions:taskLabel', h);
      return () => ipcRenderer.removeListener('sessions:taskLabel', h);
    },
    /**
     * A session's model changed (#746).
     *
     * Complements `currentModel`, which is the pull a surface needs when it
     * MOUNTS: this only fires on a change, and a card opened mid-session missed
     * the announcement turns ago.
     */
    onModel: (cb: (e: { sessionId: string; model: string }) => void): (() => void) => {
      const h = (_e: unknown, m: { sessionId: string; model: string }) => cb(m);
      ipcRenderer.on('sessions:model', h);
      return () => ipcRenderer.removeListener('sessions:model', h);
    },
    /**
     * Main set a session's effort itself (#1809): a session another session
     * started, put on the level its starter asked for. The effort chip reads
     * the level when its card appears, which can be before this; it asks again
     * on hearing it. The chip's own read is the one answer for what is in
     * force; `cardId` and `level` come only when the session confirmed the
     * level, for the card to keep it like a hand-picked one (issue 1860).
     */
    onEffortSet: (cb: (e: { sessionId: string; cardId?: string; level?: string }) => void): (() => void) => {
      const h = (_e: unknown, m: { sessionId: string; cardId?: string; level?: string }) => cb(m);
      ipcRenderer.on('sessions:effortSet', h);
      return () => ipcRenderer.removeListener('sessions:effortSet', h);
    },
    /**
     * The CLI changed a session's permission mode by itself (#1072) — it
     * leaves plan mode when a plan is approved. Complements `currentMode`.
     */
    onMode: (cb: (e: { sessionId: string; mode: AutonomyMode }) => void): (() => void) => {
      const h = (_e: unknown, m: { sessionId: string; mode: AutonomyMode }) => cb(m);
      ipcRenderer.on('sessions:mode', h);
      return () => ipcRenderer.removeListener('sessions:mode', h);
    },
    /**
     * The mode stored on a card changed (issue 2345): picked on it, or put there by the
     * app, as when a PM gets a stricter mode. In the order they were stored: the last
     * one is what the card has.
     */
    onCardMode: (cb: (e: { cardId: string; mode: AutonomyMode }) => void): (() => void) => {
      const h = (_e: unknown, m: { cardId: string; mode: AutonomyMode }) => cb(m);
      ipcRenderer.on('sessions:cardMode', h);
      return () => ipcRenderer.removeListener('sessions:cardMode', h);
    },
    /**
     * Where a session's billing credential came from changed (issue 1920):
     * `none` is the subscription, anything else an API key's source, in the
     * CLI's own word. Complements `currentApiKeySource`.
     */
    onApiKeySource: (cb: (e: { sessionId: string; source: string }) => void): (() => void) => {
      const h = (_e: unknown, m: { sessionId: string; source: string }) => cb(m);
      ipcRenderer.on('sessions:apiKeySource', h);
      return () => ipcRenderer.removeListener('sessions:apiKeySource', h);
    },
    /**
     * Whether fast mode serves a session changed (issue 1793): `on`,
     * `cooldown` or `off`, in the CLI's own word. Complements
     * `currentFastMode`.
     */
    onFastMode: (cb: (e: { sessionId: string; state: string }) => void): (() => void) => {
      const h = (_e: unknown, m: { sessionId: string; state: string }) => cb(m);
      ipcRenderer.on('sessions:fastMode', h);
      return () => ipcRenderer.removeListener('sessions:fastMode', h);
    },
    /**
     * What a session said about the plan's usage limit changed (issue 1607).
     * Complements `currentPlanLimit`.
     */
    onPlanLimit: (cb: (e: { sessionId: string; report: PlanLimitReport }) => void): (() => void) => {
      const h = (_e: unknown, m: { sessionId: string; report: PlanLimitReport }) => cb(m);
      ipcRenderer.on('sessions:planLimit', h);
      return () => ipcRenderer.removeListener('sessions:planLimit', h);
    },
    /**
     * A session's scheduled "continue when it resets" started, moved or ended
     * (issue 1607). Complements `currentContinueAtReset`.
     */
    onContinueAtReset: (cb: (e: ContinueChange) => void): (() => void) => {
      const h = (_e: unknown, m: ContinueChange) => cb(m);
      ipcRenderer.on('sessions:continueAtReset', h);
      return () => ipcRenderer.removeListener('sessions:continueAtReset', h);
    },
    /**
     * What every card has running in the background right now (#1752), card
     * id -> its tasks. The pull a window makes once; `onBackground` keeps it
     * current.
     */
    backgroundTasks: (): Promise<Record<string, BackgroundTask[]>> =>
      ipcRenderer.invoke('sessions:backgroundTasks'),
    /** A card's background-task list changed (#1752). Empty = nothing running. */
    onBackground: (cb: (c: BackgroundTasksChange) => void): (() => void) => {
      const h = (_e: unknown, c: BackgroundTasksChange) => cb(c);
      ipcRenderer.on('sessions:background', h);
      return () => ipcRenderer.removeListener('sessions:background', h);
    },
    /**
     * The workers every card has started (#1776), card id -> its workers. The
     * pull a window makes once; `onWorkers` keeps it current.
     */
    workersAll: (): Promise<Record<string, SessionWorker[]>> => ipcRenderer.invoke('sessions:workersAll'),
    /**
     * The worktrees each card's session made (issue 1884), card id -> its
     * claims. The pull a window makes once; `onWorktreeClaims` keeps it current.
     */
    worktreeClaimsAll: (): Promise<Record<string, WorktreeClaim[]>> => ipcRenderer.invoke('sessions:worktreeClaimsAll'),
    /** A card's session made a worktree, or the card closed (issue 1884). Empty = it has none. */
    onWorktreeClaims: (cb: (c: WorktreeClaimsChange) => void): (() => void) => {
      const h = (_e: unknown, c: WorktreeClaimsChange) => cb(c);
      ipcRenderer.on('sessions:worktreeClaims', h);
      return () => ipcRenderer.removeListener('sessions:worktreeClaims', h);
    },
    /** Every card another session started (#1800); `onStartedByChanged` keeps it current. */
    startedAll: (): Promise<StartedByChange[]> => ipcRenderer.invoke('sessions:startedAll'),
    /** A card's "started by" link was made or changed (#1800). */
    onStartedByChanged: (cb: (c: StartedByChange) => void): (() => void) => {
      const h = (_e: unknown, c: StartedByChange) => cb(c);
      ipcRenderer.on('sessions:startedByChanged', h);
      return () => ipcRenderer.removeListener('sessions:startedByChanged', h);
    },
    /** Main asks for a card: a session another session started (#1800). */
    onStartCard: (cb: (r: StartCardRequest) => void): (() => void) => {
      const h = (_e: unknown, r: StartCardRequest) => cb(r);
      ipcRenderer.on('sessions:startCard', h);
      return () => ipcRenderer.removeListener('sessions:startCard', h);
    },
    /** Main asks for a card's session to be opened again, unseen (issue 2148). */
    onWakeCard: (cb: (r: WakeCardRequest) => void): (() => void) => {
      const h = (_e: unknown, r: WakeCardRequest) => cb(r);
      ipcRenderer.on('sessions:wakeCard', h);
      return () => ipcRenderer.removeListener('sessions:wakeCard', h);
    },
    /** This window can start cards now; answers the ones that are waiting for it. */
    wakeReady: (): Promise<WakeCardRequest[]> => ipcRenderer.invoke('sessions:wakeReady'),
    /** The card main asked for has started, or could not. */
    wakeCardDone: (cardId: string): Promise<void> => ipcRenderer.invoke('sessions:wakeCardDone', cardId),
    /** The user opens a finished worker session that sleeps; `text`: their message for it (issue 2377). */
    wakeAsleep: (cardId: string, text?: string): Promise<WakeAnswer> => ipcRenderer.invoke('sessions:wakeAsleep', cardId, text),
    /** Main asks for a card to be closed: its starter called `close_session` (#1844). */
    onCloseStarted: (cb: (r: CloseCardRequest) => void): (() => void) => {
      const h = (_e: unknown, r: CloseCardRequest) => cb(r);
      ipcRenderer.on('sessions:closeStarted', h);
      return () => ipcRenderer.removeListener('sessions:closeStarted', h);
    },
    /** ...and what became of it. May be sent twice: closed and removing, then how the removal ended. */
    closeStartedDone: (r: CloseCardResult): Promise<void> => ipcRenderer.invoke('sessions:closeStartedDone', r),
    /** A card's workers changed (#1776). Empty = it has none. */
    onWorkers: (cb: (c: SessionWorkersChange) => void): (() => void) => {
      const h = (_e: unknown, c: SessionWorkersChange) => cb(c);
      ipcRenderer.on('sessions:workers', h);
      return () => ipcRenderer.removeListener('sessions:workers', h);
    },
    /**
     * Turn Remote Control on or off for one live session (#1782): the
     * session becomes reachable from the Claude app and claude.ai/code under
     * `name`, or with `''` under the name main gives it. Answers the view it
     * ended at (`null`: not asked).
     */
    setRemoteControl: (liveId: string, enabled: boolean, name: string): Promise<RemoteControlView | null> =>
      ipcRenderer.invoke('sessions:setRemoteControl', liveId, enabled, name),
    /** Forget the last Remote Control error shown for a session (#1782). */
    dismissRemoteControlError: (liveId: string): Promise<boolean> =>
      ipcRenderer.invoke('sessions:dismissRemoteControlError', liveId),
    /** Every card with Remote Control on, connecting or failed (#1782). */
    remoteControlAll: (): Promise<Record<string, RemoteControlView>> => ipcRenderer.invoke('sessions:remoteControlAll'),
    /** A card's Remote Control changed (#1782). */
    onRemoteControl: (cb: (c: RemoteControlChange) => void): (() => void) => {
      const h = (_e: unknown, c: RemoteControlChange) => cb(c);
      ipcRenderer.on('sessions:remoteControl', h);
      return () => ipcRenderer.removeListener('sessions:remoteControl', h);
    },
    onUsage: (cb: (snap: unknown) => void): (() => void) => {
      const h = (_e: unknown, s: unknown) => cb(s);
      ipcRenderer.on('sessions:usage', h);
      return () => ipcRenderer.removeListener('sessions:usage', h);
    },
    /**
     * What the app's own side calls have spent so far (#1880), in the shape a
     * `sessions:usage` push carries; `null` before the first one. Asked once
     * when the window loads, so a reload does not drop them from the total.
     */
    sideCallUsage: (): Promise<unknown> => ipcRenderer.invoke('sessions:sideCallUsage'),
    /**
     * Every live session's usage as it stands (#1897), each in the shape a
     * `sessions:usage` push carries. Asked once when the window loads, so a
     * reload does not empty the total until each session spends again.
     */
    usageAll: (): Promise<unknown> => ipcRenderer.invoke('sessions:usageAll'),
    onPermissionRequest: (cb: (r: PermissionRequestDto) => void): (() => void) => {
      const h = (_e: unknown, r: PermissionRequestDto) => cb(r);
      ipcRenderer.on('sessions:permissionRequest', h);
      return () => ipcRenderer.removeListener('sessions:permissionRequest', h);
    },
    /**
     * Answer one held request.
     *
     * `reason` is the user's objection text on a deny (#973) — the second
     * renderer -> CLI payload in this bridge, and vetted on the same side as the
     * first: `StreamPermissions.sanitizeDenialReason` strips control characters
     * and clamps to `MAX_DENIAL_REASON_CHARS`. It is CARRIED, not substituted —
     * main always sends the "the user decided this, do not route around it"
     * framing and appends these words under an attribution. Ignored entirely on
     * an allow, which has no message field to put it in.
     *
     * `updatedInput` is the `AskUserQuestion` answer (#563) and nothing else:
     * main accepts it ONLY for that tool, only on an allow, and only as a
     * bounded plain object (`StreamPermissions.sanitizeUpdatedInput`). It is the
     * one payload in this bridge that travels renderer -> CLI rather than the
     * other way, which is exactly why the vetting is on main's side of the wire
     * and not here.
     */
    decidePermission: (
      requestId: string,
      decision: 'allow' | 'deny',
      reason?: string,
      updatedInput?: unknown
    ): Promise<boolean> =>
      ipcRenderer.invoke('sessions:decidePermission', requestId, decision, reason, updatedInput),
    /**
     * Submit a prompt on the session's OWN transport (P2-E18-08a).
     *
     * Resolves FALSE when that session has no typed-message transport — i.e.
     * the PTY, which needs the bracketed paste and delayed CR instead. The
     * caller falls back. Deliberately shaped as try-then-fall-back so the
     * renderer never has to know which transport a session is on.
     *
     * `images` (P2-E10-09) are inline base64 image blocks — the shape the CLI
     * takes on stdin. Also FALSE if main refuses them, and then the caller must
     * NOT fall back to the PTY: a keystroke transport cannot carry a bitmap, so
     * the fallback would send the words and silently drop the picture.
     */
    submitPrompt: (
      sessionId: string,
      text: string,
      attachments?: readonly PromptAttachment[],
      /** switchboard sends this by itself: it is no sign that somebody is at the session */
      unattended?: boolean
    ): Promise<boolean> => ipcRenderer.invoke('sessions:submitPrompt', sessionId, text, attachments, unattended),
    /**
     * Interrupt the running turn (#154). Resolves FALSE for a PTY session,
     * whose interrupt is an Esc keystroke; the caller falls back.
     */
    interrupt: (sessionId: string): Promise<boolean> =>
      ipcRenderer.invoke('sessions:interrupt', sessionId),
    /**
     * The models this session will accept (#721).
     *
     * A VERDICT, not a list, and the difference is the point: a PTY session
     * answers `not-stream`, a closed one `session-gone`, a silent one
     * `timed-out`, and a CLI that refuses says so in its own words. The models
     * themselves are `response.models` on a success — read them with
     * `readModels` rather than by hand.
     *
     * Nothing in the answer marks which model is CURRENT; the CLI has no field
     * for it. `system:init.model` is the only source and it arrives once per
     * turn.
     */
    listModels: (sessionId: string): Promise<ControlVerdict> =>
      ipcRenderer.invoke('sessions:listModels', sessionId),
    /**
     * Switch this session's model, mid-session, no restart (#721).
     *
     * An empty or non-string `model` is refused before it reaches the CLI — it
     * answers `success` for a missing one and changes nothing, so an unchecked
     * call reports a change that never happened.
     */
    setModel: (sessionId: string, model: string): Promise<ControlVerdict> =>
      ipcRenderer.invoke('sessions:setModel', sessionId, model),
    /**
     * How hard this session's model is thinking, and what it could be set to
     * (#1115). A success carries `{effort, levels}` (`EffortState` in
     * `shared/effort.ts`); `effort: null` means this model has no effort
     * levels, and the surface shows nothing. It also carries `model`, the
     * model the session said it is on (or `null`): main seeds the model
     * store from the same answer (#1174), so asking this is what makes a
     * fresh card show its model.
     */
    effort: (sessionId: string): Promise<ControlVerdict> =>
      ipcRenderer.invoke('sessions:effort', sessionId),
    /**
     * Set the effort level, mid-session (#1115). Verified by reading it back:
     * a level that did not take answers `refused`, never a hollow success.
     */
    setEffort: (sessionId: string, level: string): Promise<ControlVerdict> =>
      ipcRenderer.invoke('sessions:setEffort', sessionId, level),
    /**
     * How full this session's context window is (#715). A success carries
     * `ContextUsage` (`shared/context-usage.ts`; measured in `main/providers/claude-context-usage.ts`): the percentage by the
     * CLI's own count, and the token counts behind it. Only those numbers
     * cross: the CLI's full answer names files on the user's machine.
     */
    contextUsage: (sessionId: string): Promise<ControlVerdict> =>
      ipcRenderer.invoke('sessions:contextUsage', sessionId),
    /**
     * Which model this session is running — or `null` for "it has not said
     * yet" (#721).
     *
     * NULL IS A REAL ANSWER and must not be rendered as a default. The model
     * appears only on `system:init`, which arrives once per TURN, so a session
     * that has run no turn has genuinely never reported one. That is the
     * common case for a picker: a fresh card.
     */
    currentModel: (sessionId: string): Promise<string | null> =>
      ipcRenderer.invoke('sessions:currentModel', sessionId),
    /**
     * The mode this session last said it is in (#1072), or `null` when it has
     * said nothing — in which case it is in the mode it was started at.
     */
    currentMode: (sessionId: string): Promise<AutonomyMode | null> =>
      ipcRenderer.invoke('sessions:currentMode', sessionId),
    /**
     * Where this session's billing credential came from, as its CLI last said
     * (issue 1920), or `null` when it has said nothing.
     */
    currentApiKeySource: (sessionId: string): Promise<string | null> =>
      ipcRenderer.invoke('sessions:currentApiKeySource', sessionId),
    /**
     * Whether fast mode serves this session, as its CLI last said (issue
     * 1793), or `null` when it has said nothing.
     */
    currentFastMode: (sessionId: string): Promise<string | null> =>
      ipcRenderer.invoke('sessions:currentFastMode', sessionId),
    /**
     * What this session last said about the plan's usage limit (issue 1607),
     * or `null` when it has said nothing.
     */
    currentPlanLimit: (sessionId: string): Promise<PlanLimitReport | null> =>
      ipcRenderer.invoke('sessions:currentPlanLimit', sessionId),
    /**
     * Schedule the user's own text to be sent to this session when the usage
     * limit resets (issue 1607). Refused with a reason unless the limit is
     * reached and the session is live.
     */
    scheduleContinueAtReset: (
      sessionId: string,
      text: string
    ): Promise<{ ok: true; pending: PendingContinue } | { ok: false; reason: string }> =>
      ipcRenderer.invoke('sessions:scheduleContinueAtReset', sessionId, text),
    /** Cancel this session's scheduled continue (issue 1607). */
    cancelContinueAtReset: (sessionId: string): Promise<boolean> =>
      ipcRenderer.invoke('sessions:cancelContinueAtReset', sessionId),
    /** This session's scheduled continue, or `null` (issue 1607). */
    currentContinueAtReset: (sessionId: string): Promise<PendingContinue | null> =>
      ipcRenderer.invoke('sessions:currentContinueAtReset', sessionId),
    /**
     * The AI's suggested next prompt for this live session (#1635), or
     * `null`. The pull a composer makes when it mounts; `onPromptSuggestion`
     * keeps it current.
     */
    currentPromptSuggestion: (sessionId: string): Promise<string | null> =>
      ipcRenderer.invoke('sessions:currentPromptSuggestion', sessionId),
    /** The user typed, took or dismissed the suggestion (#1635): it is gone for every surface. */
    dismissPromptSuggestion: (sessionId: string): Promise<boolean> =>
      ipcRenderer.invoke('sessions:dismissPromptSuggestion', sessionId),
    /** A session's suggested next prompt appeared, changed, or went (`text: null`) (#1635). */
    onPromptSuggestion: (cb: (e: { sessionId: string; text: string | null }) => void): (() => void) => {
      const h = (_e: unknown, m: { sessionId: string; text: string | null }) => cb(m);
      ipcRenderer.on('sessions:promptSuggestion', h);
      return () => ipcRenderer.removeListener('sessions:promptSuggestion', h);
    },
    /**
     * Which controls this live session's AI has, and its name (E40 item 04,
     * #1287): a control not in `has` is greyed out with "Not available with
     * <ai>". `null` for a session main does not hold — grey nothing out.
     */
    controls: (sessionId: string): Promise<SessionControlsWire | null> =>
      ipcRenderer.invoke('sessions:controls', sessionId),
    /** future gated calls for this LIVE session answer 'allow' in main (P2 #19) */
    allowAllSession: (liveId: string): Promise<void> =>
      ipcRenderer.invoke('sessions:allowAllSession', liveId),
    /**
     * §5.16's middle rung (#974): approve everything this LIVE session does to
     * ONE file. Resolves to the path main is actually matching on, or `null`
     * when it could not resolve one — never a bare boolean, because a surface
     * that listed the spelling the user clicked would be listing something other
     * than the grant in force.
     */
    allowFileForSession: (liveId: string, filePath: string): Promise<string | null> =>
      ipcRenderer.invoke('sessions:allowFileForSession', liveId, filePath),
    /**
     * Both at once for one held request (issue 2195): allow it, and every later
     * change its session makes to the same file. `false`: main holds it no more,
     * and then nothing was granted either.
     */
    allowHeldFile: (requestId: string): Promise<boolean> =>
      ipcRenderer.invoke('sessions:allowHeldFile', requestId),
    /**
     * Take a standing grant back — `'all'` for "Always allow for this session",
     * `'file'` plus a path for one per-file grant.
     *
     * ⚠️ Until #974 there was no way to do this AT ALL: the blanket grant was
     * cleared only when the session died, so a mis-click on a bar was a one-way
     * door. Two kinds on one channel, and `kind` is validated on main's side.
     */
    revokeStandingGrant: (
      liveId: string,
      kind: 'all' | 'file',
      filePath?: string
    ): Promise<boolean> =>
      ipcRenderer.invoke('sessions:revokeStandingGrant', liveId, kind, filePath),
    /** what this LIVE session is standing on right now (#974) */
    standingGrants: (liveId: string): Promise<StandingGrants> =>
      ipcRenderer.invoke('sessions:standingGrants', liveId),
    /**
     * A grant changed — pushed after EVERY mutation, including the renderer's
     * own. A surface that refreshed only when it was the one asking would go
     * stale the moment anything else moved a grant (the OS toast's Allow-all, a
     * teardown), and a stale list of standing approvals is the defect #974 is.
     */
    onStandingGrants: (
      cb: (g: StandingGrants & { sessionId: string }) => void
    ): (() => void) => {
      const h = (_e: unknown, g: StandingGrants & { sessionId: string }) => cb(g);
      ipcRenderer.on('sessions:standingGrantsChanged', h);
      return () => ipcRenderer.removeListener('sessions:standingGrantsChanged', h);
    },
    pendingPermissions: (): Promise<PermissionRequestDto[]> =>
      ipcRenderer.invoke('sessions:pendingPermissions'),
    onPermissionResolved: (cb: (r: { requestId: string }) => void): (() => void) => {
      const h = (_e: unknown, r: { requestId: string }) => cb(r);
      ipcRenderer.on('sessions:permissionResolved', h);
      return () => ipcRenderer.removeListener('sessions:permissionResolved', h);
    },
    /**
     * Main asks for a card to be brought to the front (P2-E14-04).
     *
     * Today's only sender is a click on the OS toast for a held permission —
     * the gesture that has to work when the app is not focused, and the only
     * gesture at all on a desktop whose toasts cannot carry buttons. It is a
     * request to move the SCREEN; it never carries a verdict.
     */
    onRevealCard: (cb: (r: { cardId: string }) => void): (() => void) => {
      const h = (_e: unknown, r: { cardId: string }) => cb(r);
      ipcRenderer.on('sessions:revealCard', h);
      return () => ipcRenderer.removeListener('sessions:revealCard', h);
    },
    /**
     * Another session sent this card a message (P2-E11-05, §5.4) — HOLD it.
     *
     * The payload is something to show. It has no field that means "send", and
     * nothing on this bridge can send it except the user's own Enter through
     * `submitPrompt`; `shared/sibling-message.ts` explains why that is the
     * design rather than an omission.
     */
    onSiblingMessage: (cb: (m: SiblingMessage) => void): (() => void) => {
      const h = (_e: unknown, m: SiblingMessage) => cb(m);
      ipcRenderer.on('sessions:siblingMessage', h);
      return () => ipcRenderer.removeListener('sessions:siblingMessage', h);
    },
    /** Tell main what became of a held message. Its answer goes to the SENDING agent. */
    ackSiblingMessage: (deliveryId: string, ack: SiblingAck): Promise<boolean> =>
      ipcRenderer.invoke('sessions:siblingMessageAck', deliveryId, ack),
    /** Does this card accept siblings' messages without review? Off unless set. */
    acceptFromSiblings: (cardId: string): Promise<boolean> =>
      ipcRenderer.invoke('sessions:acceptFromSiblings', cardId),
    /** Switch it. Resolves the state main now holds, not the one asked for. */
    setAcceptFromSiblings: (cardId: string, on: boolean): Promise<boolean> =>
      ipcRenderer.invoke('sessions:setAcceptFromSiblings', cardId, on),
    /** A card's sticky note (#1544), or null. Never sent to the AI. */
    note: (cardId: string): Promise<SessionNote | null> => ipcRenderer.invoke('sessions:note', cardId),
    /** Write it; empty text deletes it. Resolves what main now holds. */
    setNote: (cardId: string, text: string): Promise<SessionNote | null> =>
      ipcRenderer.invoke('sessions:setNote', cardId, text),
    /**
     * "Let Claude write it" (#1544): send the live session the prompt that asks
     * its AI to set the note. The window asks first when the session is busy.
     */
    askForNote: (
      liveId: string
    ): Promise<{ ok: true } | { ok: false; reason: 'no-session' | 'no-tools' | 'not-sent' }> =>
      ipcRenderer.invoke('sessions:askForNote', liveId),
    /** The card's automatic waiting note (#1544 part 4), or null. */
    waitingNote: (cardId: string): Promise<SessionNote | null> => ipcRenderer.invoke('sessions:waitingNote', cardId),
    /** × on the waiting note: delete it. */
    dismissWaitingNote: (cardId: string): Promise<boolean> =>
      ipcRenderer.invoke('sessions:dismissWaitingNote', cardId),
    /** A card's waiting note was left, dismissed, or cleared by a new prompt. */
    onWaitingNoteChanged: (cb: (c: SessionNoteChange) => void): (() => void) => {
      const h = (_e: unknown, c: SessionNoteChange) => cb(c);
      ipcRenderer.on('sessions:waitingNoteChanged', h);
      return () => ipcRenderer.removeListener('sessions:waitingNoteChanged', h);
    },
    /** A card's note changed, by this window or anyone else. */
    onNoteChanged: (cb: (c: SessionNoteChange) => void): (() => void) => {
      const h = (_e: unknown, c: SessionNoteChange) => cb(c);
      ipcRenderer.on('sessions:noteChanged', h);
      return () => ipcRenderer.removeListener('sessions:noteChanged', h);
    },
    onExited: (cb: (e: SessionExitWire) => void): (() => void) => {
      const h = (_e: unknown, x: SessionExitWire) => cb(x);
      ipcRenderer.on('sessions:exited', h);
      return () => ipcRenderer.removeListener('sessions:exited', h);
    },
  },
  /**
   * Manual dispatch — §5.15's Trigger 1 (P2-E13-03).
   *
   * TWO CALLS AND NEITHER OF THEM SPAWNS. `options` is what the dialog needs to
   * offer anything; `prepare` builds the briefing and hands back an opaque handle.
   * The session itself starts through `sessions.create`, which is the one place a
   * session starts in this app — the handle rides there as `dispatchId`.
   *
   * ⚠️ NOTE WHAT IS NOT HERE: the briefing text, and a role template. The
   * briefing stays in main (a clean-room bundle is defined by what it withholds,
   * and a dockview param would put the author's diff into the saved layout on
   * disk); a template travels inward as an ID only, because
   * `isSaneRoleTemplate` refuses the `builtin:` namespace and so could not
   * validate an object describing one of the three built-ins.
   */
  dispatch: {
    /** the templates on offer, plus the task line's default. Never refuses. */
    options: (sessionId: string): Promise<DispatchOptions> =>
      ipcRenderer.invoke('dispatch:options', sessionId),
    /** build the briefing and hold it; `ok: false` carries an i18n `reasonKey` */
    prepare: (req: DispatchRequestWire): Promise<DispatchPrepared> =>
      ipcRenderer.invoke('dispatch:prepare', req),
    /**
     * Hand a finished dispatch's report to the author's composer (P2-E13-05).
     *
     * The handle is the DISPATCHED session's live id, which is what the Feed row
     * carries — main holds at most one outstanding report per dispatched session,
     * so the session is the key and a second opaque id would be a second name for
     * one thing. The report text is never on this wire in either direction; see
     * `shared/dispatch-result.ts`.
     *
     * `submitted` is true only when the author's card has #765's auto-accept
     * toggle on. Every other success is a block waiting in the composer for a
     * person to press Enter, which is §5.4's rule and is not negotiable here.
     */
    inject: (reviewerSessionId: string): Promise<DispatchInjectResult> =>
      ipcRenderer.invoke('dispatch:inject', reviewerSessionId),
  },
  /** Groups are gone (issue 2257): the old ones, to read, and the colours a project can have. */
  groups: {
    /** who was where before the upgrade, for the first order of the plain sessions; `from` null = there is nothing to go by */
    orderFrom: (): Promise<{ from: OrderFrom | null }> => ipcRenderer.invoke('groups:orderFrom'),
    palette: (): Promise<string[]> => ipcRenderer.invoke('groups:palette'),
  },
  /**
   * Projects (E42, #1637): a repo opened once, holding its worktrees and the
   * sessions in them. Refusals resolve NULL (or false), never reject.
   */
  projects: {
    list: (): Promise<ProjectRecord[]> => ipcRenderer.invoke('projects:list'),
    /** what a folder is as a project; NULL when it is not in a git repo */
    inspect: (folder: string): Promise<ProjectInspection | null> =>
      ipcRenderer.invoke('projects:inspect', folder),
    /** open a repo as a project (or answer the one it already is) */
    open: (opts: { folder: string; name?: string }): Promise<ProjectRecord | null> =>
      ipcRenderer.invoke('projects:open', opts),
    update: (
      id: string,
      patch: {
        name?: string;
        color?: string;
        hiddenWorktrees?: string[];
      }
    ): Promise<ProjectRecord | null> => ipcRenderer.invoke('projects:update', id, patch),
    /** take it off the sessions list; its sessions keep running */
    remove: (id: string): Promise<boolean> => ipcRenderer.invoke('projects:remove', id),
    /**
     * Put a project card just before another, or last with `null` (#1714).
     * Resolves the new order as ids, or NULL when either project is unknown.
     */
    move: (id: string, beforeId: string | null): Promise<string[] | null> =>
      ipcRenderer.invoke('projects:move', id, beforeId),
    /** a project's PMs in another order (issue 2354); false when nothing was written */
    orderPms: (id: string, cardIds: string[]): Promise<boolean> => ipcRenderer.invoke('projects:orderPms', id, cardIds),
    worktrees: (id: string): Promise<ProjectWorktrees | null> =>
      ipcRenderer.invoke('projects:worktrees', id),
    // ── step 2 (#1506): make a worktree ──
    /** the branches the new-worktree dialog offers, and the default base */
    branches: (id: string): Promise<ProjectBranches | null> => ipcRenderer.invoke('projects:branches', id),
    /** start a background build; its steps arrive on `onJobChanged` */
    createWorktree: (req: NewWorktreeRequest): Promise<WorktreeJob | null> =>
      ipcRenderer.invoke('projects:createWorktree', req),
    jobs: (): Promise<WorktreeJob[]> => ipcRenderer.invoke('projects:jobs'),
    /** the window starts the session: answers the job once, null after */
    claimJob: (id: string): Promise<WorktreeJob | null> => ipcRenderer.invoke('projects:claimJob', id),
    /** `notes`: only these of a finished build's warnings (`warningKey`); absent, the whole job */
    dismissJob: (id: string, notes?: string[]): Promise<boolean> => ipcRenderer.invoke('projects:dismissJob', id, notes),
    /** throw away a build whose setup failed (shared folders are unlinked first) */
    discardJob: (id: string): Promise<boolean> => ipcRenderer.invoke('projects:discardJob', id),
    onJobChanged: (cb: (job: WorktreeJob) => void): (() => void) => {
      const h = (_e: unknown, job: WorktreeJob): void => cb(job);
      ipcRenderer.on('projects:jobChanged', h);
      return () => ipcRenderer.removeListener('projects:jobChanged', h);
    },
    /** project settings; answers the saved project and what it would not keep */
    configure: (
      id: string,
      patch: {
        baseRef?: string | null;
        worktreeRoot?: string | null;
        copyFiles?: string[];
        sharedDirs?: string[];
        setupCommand?: string | null;
      }
    ): Promise<{ project: ProjectRecord; problems: ProjectSettingProblem[] } | null> =>
      ipcRenderer.invoke('projects:configure', id, patch),
    defaults: (): Promise<ProjectDefaults> => ipcRenderer.invoke('projects:defaults'),
    setDefaults: (d: { worktreeRoot: string | null }): Promise<ProjectDefaults | null> =>
      ipcRenderer.invoke('projects:setDefaults', d),
    /** a folder's checkout, branch and changed files (the busy-folder prompt) */
    checkout: (folder: string): Promise<CheckoutInfo | null> => ipcRenderer.invoke('projects:checkout', folder),
    openInEditor: (id: string, folder: string): Promise<'opened' | 'no-editor' | 'no-folder' | false> =>
      ipcRenderer.invoke('projects:openInEditor', id, folder),
    // ── step 3 (#1638): finish a worktree ──
    /** ahead/behind the base and lines changed, per worktree; NULL when git could not be read */
    worktreeStats: (id: string): Promise<ProjectStats | null> => ipcRenderer.invoke('projects:worktreeStats', id),
    /** each worktree branch's pull request (issue 1667); NULL when `gh` is missing, signed out or slow */
    worktreePrs: (id: string): Promise<ProjectPullRequests | null> => ipcRenderer.invoke('projects:worktreePrs', id),
    /** merge the base in; on conflicts the folder is LEFT mid-merge and the files are listed */
    updateWorktree: (id: string, folder: string): Promise<UpdateOutcome> =>
      ipcRenderer.invoke('projects:updateWorktree', id, folder),
    abortUpdate: (id: string, folder: string): Promise<boolean> =>
      ipcRenderer.invoke('projects:abortUpdate', id, folder),
    prContext: (id: string, folder: string): Promise<PullRequestContext | null> =>
      ipcRenderer.invoke('projects:prContext', id, folder),
    openPr: (req: PullRequestRequest): Promise<PullRequestOutcome> => ipcRenderer.invoke('projects:openPr', req),
    /** only for a repo with no remote */
    mergeLocal: (id: string, folder: string): Promise<LocalMergeOutcome> =>
      ipcRenderer.invoke('projects:mergeLocal', id, folder),
    removeCheck: (id: string, folder: string): Promise<RemoveCheck | null> =>
      ipcRenderer.invoke('projects:removeCheck', id, folder),
    removeWorktree: (req: RemoveRequest): Promise<RemoveOutcome> =>
      ipcRenderer.invoke('projects:removeWorktree', req),
    /** every worktree but the main folder, checked for the clean-up list (#1666); NULL when git could not be read */
    cleanupList: (id: string): Promise<CleanupList | null> => ipcRenderer.invoke('projects:cleanupList', id),
  },
  /**
   * The MCP Manager's read half (§5.17, #632).
   *
   * TWO CALLS, NOT ONE, and the split is the contract rather than an
   * implementation detail: `list` is two local file reads and is what the pane
   * draws from, while `health` SPAWNS THE CLI and connects to every configured
   * server — seconds, when a remote endpoint is behind a VPN that is off. A
   * caller that awaits both before rendering has built the hang this shape
   * exists to prevent.
   *
   * Both echo the `folder` they were asked about, so an answer that arrives
   * after the user switched sessions can be discarded rather than painted onto
   * the wrong pane.
   */
  mcp: {
    /** Every server this folder's session has CONFIGURED, across all three
     *  scopes — NOT every server it can use: connectors and plugin servers are
     *  in no file and never appear here (#723). Answers an empty inventory for
     *  a folder main declines to look at. */
    list: (folder: string): Promise<McpInventoryWire> =>
      ipcRenderer.invoke('mcp:list', folder),
    /**
     * Every server the SESSION really has, over its control channel (#729).
     *
     * THE ONE THAT CAN SEE EVERYTHING. `list` reads three config files and
     * therefore reaches three of the CLI's eight runtime scopes; this asks the
     * session, which knows about claude.ai connectors and plugin-supplied
     * servers too — the two blocs that dominate a real machine and appear in no
     * file. 3 shown against 16 actual is what #723 measured on the config path.
     *
     * NEEDS A LIVE STREAM SESSION, and says so rather than implying it: a
     * suspended card and a Terminal-transport session both answer with a
     * `reason` and an empty list, so the pane can fall back to `list` and
     * explain why instead of drawing "no servers".
     *
     * ASK AGAIN WHILE ANYTHING IS `pending`. The answer settles — a fresh
     * session reports `pending` with no tool list for a few seconds before it
     * reports `connected` (measured). This is one round trip, not a
     * subscription.
     */
    status: (folder: string, liveId: string): Promise<McpStatusWire> =>
      ipcRenderer.invoke('mcp:status', folder, liveId),
    /** Ask the CLI what it is actually connected to. SLOW — see above. Answers
     *  an empty map for every failure, with `ok: false` to say the check did
     *  not run — which is a different fact from "that server is unknown".
     *
     *  STILL THE RIGHT CALL FOR A CARD WITH NO LIVE SESSION, which is why
     *  `status` did not replace it: it spawns its own CLI and therefore works
     *  where the control channel does not exist at all. */
    health: (folder: string): Promise<McpHealthWire> =>
      ipcRenderer.invoke('mcp:health', folder),
    /**
     * The write half (§5.17, #714) — `mcp.write`, never implied by `mcp.read`.
     *
     * ALL THREE MUTATIONS GO THROUGH THE REAL CLI and none of them edits a
     * config file directly: §5.17 is "read the real config files; mutate via
     * the real CLI", and the CLI owns the schema, the merge rules and the
     * approval lists. They RESOLVE a verdict rather than rejecting — every
     * caller is a button in a modal, and an exception there is a button that
     * does nothing and says nothing.
     */
    add: (folder: string, request: McpAddRequest): Promise<McpMutationResult> =>
      ipcRenderer.invoke('mcp:add', folder, request),
    /** The scope comes off the ROW, never inferred: the CLI's scopeless remove
     *  deletes from "whichever scope has it", and the pane deliberately lists
     *  one name twice when two scopes define it. */
    remove: (folder: string, name: string, scope: McpScope): Promise<McpMutationResult> =>
      ipcRenderer.invoke('mcp:remove', folder, name, scope),
    /** `claude mcp reset-project-choices` — PROJECT-WIDE and blunt. It resets
     *  every approved AND rejected `.mcp.json` server at once; there is no
     *  per-server verb (probed twice, 2026-08-25 and 2026-08-26). */
    resetApprovals: (folder: string): Promise<McpMutationResult> =>
      ipcRenderer.invoke('mcp:resetApprovals', folder),
    // NO `reconnect` (#952). It typed `/mcp` into a live session, and MAIN decided
    // whether that meant anything — which was the entire reason it was not a
    // `sessions.submitPrompt` call here. On the Terminal transport the CLI's picker
    // opened in a terminal the user was looking at; on Direct there is none, so the
    // same keystrokes opened a picker nobody could see and the session sat there,
    // the dead end #632's `/mcp` intercept exists to remove. Main answered
    // `restart-required` and sent nothing.
    //
    // With the Terminal transport deleted that was the only possible answer, so the
    // channel went and the dialog says `restart-required` itself. `reconnectServer`
    // below is the verb that actually reconnects a server, over the control channel,
    // with no terminal and no restart.
    /**
     * Turn one MCP server on or off (#729 PR 2) — the verb #632 and #714 both
     * concluded did not exist. It does; it is just not a `claude mcp`
     * subcommand, it is a control request.
     *
     * ⚠️ **IT PERSISTS.** This writes `disabledMcpServers` into
     * `~/.claude.json` for the folder — measured, not assumed — so it is not a
     * "just for this session" switch and a surface must not imply that. It also
     * survives a restart, which is the whole reason it is worth having.
     *
     * `enabled` IS VALIDATED AS A STRICT BOOLEAN before the wire, because the
     * CLI reads an ABSENT `enabled` as "disable" and answers success. Sending a
     * dropped field would turn a server off and report that it worked.
     */
    toggle: (
      folder: string,
      liveId: string,
      name: string,
      enabled: boolean
    ): Promise<ControlVerdict> =>
      ipcRenderer.invoke('mcp:toggle', folder, liveId, name, enabled),
    /**
     * Re-resolve ONE server — no terminal, no restart (#729 PR 2).
     *
     * TWO JOBS, both measured: it reconnects a server that dropped, AND it
     * pulls in one the session never loaded. `mcp_status` is frozen at spawn,
     * so a server added with `claude mcp add` mid-session is invisible to the
     * running session until this runs. That is what lets the pane offer a
     * button where #714 could only say "restart the session".
     *
     * NOT the same channel as `reconnect` above, which types `/mcp` into a PTY.
     * That one is for a Terminal session with no control channel; this one is
     * for everything else.
     */
    reconnectServer: (folder: string, liveId: string, name: string): Promise<ControlVerdict> =>
      ipcRenderer.invoke('mcp:reconnectServer', folder, liveId, name),
    /**
     * Start a remote server's OAuth sign-in (#734).
     *
     * ⚠️ **`ok: true` IS NOT "SIGNED IN".** Since #1420 main opens the
     * browser from the CLI's answer and returns only the outcome as
     * `response.signIn`; the row's own status is what says the sign-in worked.
     * The answer may take up to thirty seconds (#1425): it waits on the
     * server's authorisation side.
     *
     * Refused by TYPE for a stdio server, which is why the row only offers it
     * when the transport is not definitely stdio.
     */
    authenticate: (folder: string, liveId: string, name: string): Promise<ControlVerdict> =>
      ipcRenderer.invoke('mcp:authenticate', folder, liveId, name),
    /** Forget a remote server's stored credentials — the way back out of a
     *  sign-in that did not finish (#734). Also refused by type for stdio. */
    clearAuth: (folder: string, liveId: string, name: string): Promise<ControlVerdict> =>
      ipcRenderer.invoke('mcp:clearAuth', folder, liveId, name),
  },
  /**
   * PM sessions (issue 2143, epic 2142): a Claude session that runs a job
   * through worker sessions. Main owns the record and the settings; the window
   * draws what it is sent. An ask answers `{ok: false, reason, message}` when
   * it was not done, and never rejects.
   */
  pm: {
    /** every PM session's record, for a window that has just opened */
    all: (): Promise<PmRecord[]> => ipcRenderer.invoke('pm:all'),
    /** what the user typed to a PM that has not started: start its card with this `startId` */
    firstMessage: (cardId: string, text: string): Promise<PmAnswer<FirstMessage>> => ipcRenderer.invoke('pm:firstMessage', cardId, text),
    /** a plain session's conversation as a message for a PM of its project; nothing is sent */
    handOver: (sessionId: string): Promise<HandOver> => ipcRenderer.invoke('pm:handOver', sessionId),
    /** + PM: another one for this project, not started */
    add: (projectId: string, ask: NewPm): Promise<PmAnswer<{ cardId: string }>> => ipcRenderer.invoke('pm:add', projectId, ask),
    /** Make this a PM, and Make this a plain session: the conversation and the board stay with the session */
    make: (cardId: string): Promise<PmAnswer> => ipcRenderer.invoke('pm:make', cardId),
    unmake: (cardId: string): Promise<PmAnswer> => ipcRenderer.invoke('pm:unmake', cardId),
    /** Remove this PM: its session ends, and its card and board go. Refused while it has a job open */
    remove: (cardId: string): Promise<PmAnswer> => ipcRenderer.invoke('pm:remove', cardId),
    /** worker sessions at once, for this PM */
    setAtOnce: (cardId: string, atOnce: number): Promise<PmAnswer> => ipcRenderer.invoke('pm:setAtOnce', cardId, atOnce),
    /** Pause, Resume or Stop this PM's work */
    control: (cardId: string, what: JobControl): Promise<PmAnswer<JobControlled>> =>
      ipcRenderer.invoke('pm:control', cardId, what),
    /** the same for every PM of a project (issue 2353) */
    controlProject: (projectId: string, what: JobControl): Promise<PmAnswer<ProjectControlled>> =>
      ipcRenderer.invoke('pm:controlProject', projectId, what),
    /** one card's role or record moved; no `record` = it is not a PM session (any more) */
    onChanged: (cb: (change: PmChange) => void): (() => void) => {
      const h = (_e: unknown, change: PmChange): void => cb(change);
      ipcRenderer.on('pm:changed', h);
      return () => ipcRenderer.removeListener('pm:changed', h);
    },
    getSettings: (): Promise<PmSettings> => ipcRenderer.invoke('pm:getSettings'),
    /** only the keys given; one that is not usable is named in `refused` and keeps what it had */
    setSettings: (patch: Partial<PmSettings>): Promise<PmSettingsSave> => ipcRenderer.invoke('pm:setSettings', patch),
    /** the named settings back to their defaults, or all of them */
    resetSettings: (keys?: PmSettingsKey[]): Promise<PmSettings> => ipcRenderer.invoke('pm:resetSettings', keys),
    onSettingsChanged: (cb: (settings: PmSettings) => void): (() => void) => {
      const h = (_e: unknown, settings: PmSettings): void => cb(settings);
      ipcRenderer.on('pm:settingsChanged', h);
      return () => ipcRenderer.removeListener('pm:settingsChanged', h);
    },
    /** the playbook and the worker brief, read from their files now */
    getTexts: (): Promise<PmText[]> => ipcRenderer.invoke('pm:getTexts'),
    /** `seen`: the text the user had been shown. A file that says something else by now is not written. */
    setText: (key: PmTextKey, text: string, seen?: string): Promise<PmTextSave | null> =>
      ipcRenderer.invoke('pm:setText', key, text, seen),
    resetText: (key: PmTextKey, seen?: string): Promise<PmTextSave | null> => ipcRenderer.invoke('pm:resetText', key, seen),
    /** the file itself, in the user's editor or in its folder */
    openText: (key: PmTextKey, where: PmTextOpenIn): Promise<PmTextOpened> => ipcRenderer.invoke('pm:openText', key, where),
    /** a project's own rules, read from its file now; null = no such project */
    getRules: (projectId: string): Promise<PmRulesFile | null> => ipcRenderer.invoke('pm:getRules', projectId),
    /** `seen`: the file's text as it was shown. A file that says something else by now is not written. */
    setRules: (projectId: string, rules: ProjectRules, seen: string): Promise<PmRulesSave | null> =>
      ipcRenderer.invoke('pm:setRules', projectId, rules, seen),
    openRules: (projectId: string, where: PmTextOpenIn): Promise<PmTextOpened> =>
      ipcRenderer.invoke('pm:openRules', projectId, where),
  },
  settings: {
    // `getAutoTrust` / `setAutoTrust` went with the folder-trust chip (#952).
    /** Fill blank task labels from the CLI's own conversation title (P2-E7-06).
     *  Off hides every auto label at once and drops toast text back to the
     *  session title — the screen-share switch (§5.11). */
    getAutoLabels: (): Promise<boolean> => ipcRenderer.invoke('settings:getAutoLabels'),
    setAutoLabels: (on: boolean): Promise<boolean> =>
      ipcRenderer.invoke('settings:setAutoLabels', on),
    /**
     * AI-written task labels (#758, §5.11) — OFF by default, because unlike
     * `autoLabels` above this one spends the owner's subscription: it runs a
     * contained `claude -p` over the recent transcript when a turn ends.
     *
     * Main does not trust the renderer's copy — the flag is re-read at the
     * moment a turn ends, which is the only moment it can authorise a run.
     */
    getAiLabels: (): Promise<boolean> => ipcRenderer.invoke('settings:getAiLabels'),
    /** Automatic waiting notes on/off (#1544 part 4). Resolves what main now holds. */
    getWaitingNotes: (): Promise<boolean> => ipcRenderer.invoke('settings:getWaitingNotes'),
    setWaitingNotes: (on: boolean): Promise<boolean> => ipcRenderer.invoke('settings:setWaitingNotes', on),
    /** "Write a note when a session has been idle for N minutes" (#1618). Resolves what main now holds. */
    getIdleNotes: (): Promise<{ on: boolean; minutes: number }> => ipcRenderer.invoke('settings:getIdleNotes'),
    setIdleNotes: (next: { on?: boolean; minutes?: number }): Promise<{ on: boolean; minutes: number }> =>
      ipcRenderer.invoke('settings:setIdleNotes', next),
    /** "Keep the computer awake while a session is working" (#1670). Resolves what main now holds. */
    getKeepAwake: (): Promise<boolean> => ipcRenderer.invoke('settings:getKeepAwake'),
    setKeepAwake: (on: boolean): Promise<boolean> => ipcRenderer.invoke('settings:setKeepAwake', on),
    /** "Tell me when a session keeps hitting the same failure" (#1668). Resolves what main now holds. */
    getRepeatedFailure: (): Promise<{ on: boolean; times: number }> =>
      ipcRenderer.invoke('settings:getRepeatedFailure'),
    setRepeatedFailure: (next: { on?: boolean; times?: number }): Promise<{ on: boolean; times: number }> =>
      ipcRenderer.invoke('settings:setRepeatedFailure', next),
    /** "Suggest my next prompt" on/off (#1635). Resolves what main now holds. */
    getPromptSuggestions: (): Promise<boolean> => ipcRenderer.invoke('settings:getPromptSuggestions'),
    setPromptSuggestions: (on: boolean): Promise<boolean> =>
      ipcRenderer.invoke('settings:setPromptSuggestions', on),
    /** "Turn Remote Control on for every Claude session" (#1847). */
    getRemoteControlAuto: (): Promise<boolean> => ipcRenderer.invoke('settings:getRemoteControlAuto'),
    setRemoteControlAuto: (on: boolean): Promise<boolean> =>
      ipcRenderer.invoke('settings:setRemoteControlAuto', on),
    /** Extra command-line options for Claude sessions, one per line (issue 1651). */
    getClaudeExtraArgs: (): Promise<string[]> => ipcRenderer.invoke('settings:getClaudeExtraArgs'),
    /** Saved only when every line passes; otherwise the refused lines and why. */
    setClaudeExtraArgs: (lines: string[]): Promise<ClaudeExtraArgsSave> =>
      ipcRenderer.invoke('settings:setClaudeExtraArgs', lines),
    setAiLabels: (on: boolean): Promise<boolean> =>
      ipcRenderer.invoke('settings:setAiLabels', on),
    /**
     * How much task label to show (#877) — `full` (3 lines), `medium` (2) or
     * `compact` (1, the pre-#877 behaviour).
     *
     * Main answers with what it actually STORED, so a refused or unrecognised
     * size comes back as the value still in force rather than as the one the
     * renderer hoped for.
     */
    getTaskLabelSize: (): Promise<TaskLabelSize> =>
      ipcRenderer.invoke('settings:getTaskLabelSize'),
    setTaskLabelSize: (size: TaskLabelSize): Promise<TaskLabelSize> =>
      ipcRenderer.invoke('settings:setTaskLabelSize', size),
    /**
     * §5.5 Level 3 — fork adoption (P2-E11-12). EXPERIMENTAL, off by default.
     *
     * When off the fork surface is ABSENT rather than disabled, so this is what
     * the renderer asks before drawing it at all. Main does not trust the
     * answer: it re-checks the flag before acting on any fork request.
     */
    getExperimentalFork: (): Promise<boolean> =>
      ipcRenderer.invoke('settings:getExperimentalFork'),
    setExperimentalFork: (on: boolean): Promise<boolean> =>
      ipcRenderer.invoke('settings:setExperimentalFork', on),
    /**
     * Detailed performance capture — E21 tier 2 (#923). Off by default.
     *
     * Read once at renderer boot, and again on every change: OFF must mean the
     * tier-2 module was never imported, so this answer is what decides whether
     * a dynamic `import()` happens at all rather than what a hot path branches
     * on. Main answers with what it STORED, not what was asked for.
     */
    getPerfCapture: (): Promise<boolean> => ipcRenderer.invoke('settings:getPerfCapture'),
    setPerfCapture: (on: boolean): Promise<boolean> =>
      ipcRenderer.invoke('settings:setPerfCapture', on),
  },
  preflight: {
    check: (): Promise<{
      cliPath: string | null;
      version: string | null;
      configPresent: boolean;
      ok: boolean;
    }> => ipcRenderer.invoke('preflight:check'),
  },
  /**
   * The AIs (E40 item 08, #1291): which exist, which are installed and signed
   * in, the default for new sessions, and "Something else" entries. Detection
   * runs in main after first paint on every startup; `onChanged` hears it
   * finish, and every other change. Nothing here touches the network except
   * `checkRegistry`, which only a button should call.
   */
  ais: {
    list: (): Promise<AiListItem[]> => ipcRenderer.invoke('ais:list'),
    default: (): Promise<DefaultAiState> => ipcRenderer.invoke('ais:default'),
    setDefault: (
      providerId: string
    ): Promise<{ ok: true; default: DefaultAiState } | { ok: false; error: string }> =>
      ipcRenderer.invoke('ais:setDefault', providerId),
    lookAgain: (): Promise<AisSnapshot> => ipcRenderer.invoke('ais:lookAgain'),
    /** the models an AI offers a worker session, with their effort levels; null = it could not say (issue 2344) */
    startOffers: (ai: string): Promise<StartOffer[] | null> => ipcRenderer.invoke('ais:startOffers', ai),
    checkRegistry: (): Promise<RegistryCheckResult> => ipcRenderer.invoke('ais:checkRegistry'),
    lastRegistryCheck: (): Promise<RegistryCheckResult | null> =>
      ipcRenderer.invoke('ais:lastRegistryCheck'),
    custom: {
      add: (draft: CustomAiDraft): Promise<CustomAiAddResult> => ipcRenderer.invoke('ais:customAdd', draft),
      remove: (id: string): Promise<boolean> => ipcRenderer.invoke('ais:customRemove', id),
      test: (draft: CustomAiDraft): Promise<CustomAiTestResult> => ipcRenderer.invoke('ais:customTest', draft),
    },
    login: (providerId: string, methodId?: string): Promise<AiLoginResult> =>
      ipcRenderer.invoke('ais:login', providerId, methodId),
    onChanged: (cb: (s: AisSnapshot) => void): (() => void) => {
      const h = (_e: unknown, s: AisSnapshot): void => cb(s);
      ipcRenderer.on('ais:changed', h);
      return () => ipcRenderer.removeListener('ais:changed', h);
    },
  },
  /**
   * Update checks (P2-E19-03). `check` runs one and RESOLVES with the answer;
   * `onStatus` hears the ones nobody in this window asked for — the daily
   * timer, and the Help ▸ Check for Updates… menu item.
   */
  update: {
    check: (opts: { manual?: boolean } = {}): Promise<UpdateStatus> =>
      ipcRenderer.invoke('update:check', opts),
    onStatus: (cb: (s: UpdateStatus) => void): (() => void) => {
      const h = (_e: unknown, s: UpdateStatus): void => cb(s);
      ipcRenderer.on('update:status', h);
      return () => ipcRenderer.removeListener('update:status', h);
    },
    getPrefs: (): Promise<UpdatePrefs> => ipcRenderer.invoke('update:getPrefs'),
    /** merge-patch; `lastCheck` is main's own bookkeeping and is not settable */
    setPrefs: (p: {
      autoCheck?: boolean;
      /** #1380 — "Get beta releases" */
      betaChannel?: boolean;
      skippedVersion?: string;
    }): Promise<UpdatePrefs> =>
      ipcRenderer.invoke('update:setPrefs', p),
    /** resolves FALSE for anything that is not an https GitHub URL */
    openExternal: (url: string): Promise<boolean> =>
      ipcRenderer.invoke('update:openExternal', url),
    /**
     * Download, verify and install the release main last offered (E19-04).
     *
     * Takes NO arguments on purpose. The renderer does not choose what gets
     * downloaded or executed — main installs the release it found itself, and
     * a URL crossing this bridge would be a URL the renderer could choose.
     *
     * Resolves with the terminal status; progress arrives on `onInstallStatus`.
     */
    install: (): Promise<UpdateInstallStatus> => ipcRenderer.invoke('update:install'),
    /** stop the download in flight; a no-op when there is none */
    cancelInstall: (): Promise<void> => ipcRenderer.invoke('update:cancelInstall'),
    onInstallStatus: (cb: (s: UpdateInstallStatus) => void): (() => void) => {
      const h = (_e: unknown, s: UpdateInstallStatus): void => cb(s);
      ipcRenderer.on('update:installStatus', h);
      return () => ipcRenderer.removeListener('update:installStatus', h);
    },
    /**
     * The previous run installed something — what happened? Null on an
     * ordinary launch. Main clears the flag at startup, so this answers the
     * same for every window and for every call within one run.
     */
    handshake: (): Promise<UpdateHandshake | null> => ipcRenderer.invoke('update:handshake'),
  },
  /**
   * Files, read-only and scope-checked in main (P2-E16-01, §5.30).
   *
   * This one does NOT follow the `null`-and-log convention: it answers a result
   * union, because "that file is gone" and "you may not read that" are
   * different things for the viewer to say and a bare null collapses them.
   * Every refusal is already in the app log by the time this resolves — the
   * caller does not have to log it again, only render it.
   */
  files: {
    /**
     * absolute path in, at most `MAX_FILE_READ_BYTES` of decoded text out. `opts`
     * carries the reader's encoding choice for a file that is not UTF-8 (issue 2022).
     */
    read: (p: string, opts?: FileReadOptions): Promise<FileReadResult> =>
      ipcRenderer.invoke('fs:read', p, opts),
    /** A whole PDF, up to `MAX_PDF_BYTES` (issue 2088). Main refuses any other kind of file. */
    readPdf: (p: string): Promise<PdfReadResult> => ipcRenderer.invoke('fs:readPdf', p),
    /**
     * Can files be edited in this build (E43 step 5, §5.37)? Main's answer to
     * `shared/edit-files.ts`, so what the window offers and what main accepts
     * cannot disagree.
     */
    canEdit: editFilesArg?.split('=')[1] === '1',
    /**
     * Save an edited file. Main checks everything `read` checks, then that the
     * file is inside `root` and `root` inside an open session's folder, and it
     * refuses if the copy on disk is not the one named by `base`. The file is
     * replaced whole or not at all.
     */
    write: (req: FileWriteRequest): Promise<FileWriteResult> => ipcRenderer.invoke('fs:write', req),
    /**
     * Make an empty file or a folder, give one another name, put some in the
     * Recycle Bin (E43 step 8, §5.37). Main checks what it checks for `write`,
     * overwrites nothing and deletes nothing for good; a refusal says why.
     */
    create: (req: FileCreateRequest): Promise<FileCreateResult> => ipcRenderer.invoke('fs:create', req),
    rename: (req: FileRenameRequest): Promise<FileRenameResult> => ipcRenderer.invoke('fs:rename', req),
    trash: (req: FileTrashRequest): Promise<FileTrashResult> => ipcRenderer.invoke('fs:trash', req),
    /** A file's bytes, to attach to a prompt. `read`'s scope, and no more than a prompt can carry. */
    readAttachment: (p: string): Promise<FileAttachmentResult> => ipcRenderer.invoke('fs:readAttachment', p),
    /** The running sessions that have read or changed this file in their conversation (E43 step 6c). */
    knownBy: (p: string): Promise<FileKnower[]> => ipcRenderer.invoke('fs:knownBy', p),
    /**
     * Every file with unsaved text, sent whenever that list changes: main asks
     * about them when the app closes, and cannot see into the window.
     */
    setUnsaved: (files: string[]): void => {
      void ipcRenderer.invoke('fs:unsaved', files).catch(() => {});
    },
    /**
     * The app is closing and the user chose Save: save everything, and resolve
     * with the files that are STILL unsaved. A throw counts as "all of them".
     */
    onSaveAll: (saveAll: () => Promise<string[]>, unsaved: () => string[]): (() => void) => {
      const h = (_e: unknown, req: { id: number }): void => {
        void saveAll()
          .catch(() => unsaved())
          .then((left) => ipcRenderer.invoke('fs:saveAllDone', { id: req.id, left }))
          .catch(() => {});
      };
      ipcRenderer.on('fs:saveAll', h);
      return () => ipcRenderer.removeListener('fs:saveAll', h);
    },
    /**
     * ONE LEVEL of one directory, for the Explorer (#521 layer 2, §5.35).
     *
     * `root` is the folder the caller is browsing and `dir` the folder inside it
     * to list — and **`root` grants nothing**. Main checks both against the same
     * read scope `read` uses and then requires `dir` to be inside `root`, so
     * naming a root can only ever refuse more. Omit `dir` for the root itself.
     *
     * Links are not followed: a symlink or a Windows junction comes back as
     * `kind: 'link'` and has no children. Capped at `MAX_DIR_ENTRIES` entries,
     * with `truncated` set when there were more — the cap is something to SAY,
     * not to apply quietly.
     */
    listDir: (root: string, dir?: string): Promise<DirListResult> =>
      ipcRenderer.invoke('fs:listDir', { root, path: dir }),
    /**
     * Every file under `root`, for quick-open (issue 2093). What git ignores is
     * left out, links are not followed, and `cut` says when the list is short.
     */
    listFiles: (root: string): Promise<FileListResult> => ipcRenderer.invoke('fs:listFiles', root),
    /**
     * Find text in the files of open sessions (issue 2094). Main looks only in
     * folders that ARE open sessions' folders. The hits come to `onSearch`, under
     * the request's `id`; one search per window, so a new one ends the last.
     */
    search: (req: FileSearchRequest): Promise<FileSearchStart> => ipcRenderer.invoke('fs:search', req),
    /** Stop this search. Nothing more is sent for it. */
    cancelSearch: (id: string): void => {
      void ipcRenderer.invoke('fs:searchCancel', id).catch(() => {});
    },
    onSearch: (cb: (event: FileSearchEvent) => void): (() => void) => {
      const h = (_e: unknown, event: FileSearchEvent): void => cb(event);
      ipcRenderer.on('fs:searchResults', h);
      return () => ipcRenderer.removeListener('fs:searchResults', h);
    },
    /**
     * The native `Open file…` dialog (P2-E16-02). Resolves the chosen path, or
     * null if the user cancelled. Choosing a file also GRANTS it: main adds it
     * to the read scope before answering, so the `read` that follows succeeds.
     */
    /**
     * Browse for a file to open (§5.30, #569).
     *
     * `startIn` is a HINT ONLY — where the dialog opens. Picking the file is
     * what grants read access to it, exactly as before; a hint grants nothing,
     * is not checked against the read scope, and is dropped by main unless it is
     * an absolute, non-UNC path.
     */
    pickFile: (startIn?: string): Promise<string | null> =>
      ipcRenderer.invoke('fs:pickFile', startIn),
    /**
     * Help ▸ User manual. Resolves the path of the bundled manual's first
     * page, or null if this build has no manual on disk. Takes no argument on
     * purpose: main grants read access to its own manual folder — so the links
     * between pages work — and a caller cannot point that grant anywhere.
     */
    manual: (): Promise<string | null> => ipcRenderer.invoke('fs:manual'),
    /**
     * A link out of a rendered document, into the user's browser. Resolves
     * FALSE for any scheme but `http`, `https` and `mailto` — a `javascript:`
     * or `file:` href does nothing at all.
     */
    openExternal: (url: string): Promise<boolean> => ipcRenderer.invoke('fs:openExternal', url),
    /**
     * A link to ANOTHER APP in a reply (#1658): `vscode://…`, `obsidian://…`.
     * Without a choice, main opens it only if the user already said "Always"
     * for its kind and otherwise answers `'ask'`; `'once'` and `'always'` are
     * the prompt's two Open buttons. Hard-denied schemes are refused on every
     * path, whatever is stored.
     */
    openAppLink: (url: string, choice?: AppLinkChoice): Promise<OpenAppLinkResult> =>
      ipcRenderer.invoke('links:openApp', url, choice),
    /** The kinds of app link the user said "Always" to (Settings ▸ General). */
    appLinkKinds: (): Promise<string[]> => ipcRenderer.invoke('links:appKinds'),
    /** Take one back: the next link of that kind asks again. Answers the new list. */
    forgetAppLinkKind: (scheme: string): Promise<string[]> =>
      ipcRenderer.invoke('links:forgetAppKind', scheme),
    /**
     * §5.30's escape hatch: hand the file to whatever the OS has registered for
     * it. Scope-checked in main against the same roots as `read`, so this can
     * only be aimed at a file the caller could already have read.
     */
    openPath: (p: string): Promise<boolean> => ipcRenderer.invoke('fs:openPath', p),
    /**
     * Open a picture or a web page a reply in the conversation offered (#1235).
     * Main refuses anything else, whatever the path is spelled like: it checks
     * the type of the file the path RESOLVES to.
     */
    openViewable: (p: string): Promise<boolean> => ipcRenderer.invoke('fs:openViewable', p),
    /**
     * Open a path a reply in the conversation named (#1611): a folder in the
     * file manager, a file in its associated app. Anything that can be RUN is
     * never run: main shows it in its folder instead. Resolves what main did,
     * or false when it refused.
     */
    openFromReply: (p: string): Promise<'opened' | 'folder' | 'revealed' | false> =>
      ipcRenderer.invoke('fs:openFromReply', p),
    /**
     * Which of these paths are files, which are folders, and which are neither
     * (null) — inside the read scope only, at most `MAX_LINK_STATS` per call
     * (#1611). What decides whether a path in a reply is drawn as a link.
     */
    statForLinks: (paths: readonly string[]): Promise<Array<'file' | 'dir' | null>> =>
      ipcRenderer.invoke('fs:statForLinks', paths),
    /** Show the file in the OS file manager. Scope-checked like `openPath`. */
    reveal: (p: string): Promise<boolean> => ipcRenderer.invoke('fs:reveal', p),
    /**
     * Follow `p` and call back when it changes or disappears (P2-E16-04, §5.30).
     *
     * Returns the UNSUBSCRIBE, so the caller's teardown is one call and cannot
     * forget the second half — "the watch is torn down when the panel closes"
     * is the done-when, and a leaked watcher per opened file is what only shows
     * up at session 12.
     *
     * The notice carries no bytes: answer a `changed` by calling `read` again,
     * which is the one path that checks the scope and applies the cap.
     *
     * The TOKEN is minted here rather than in main so that this function can be
     * the whole API. Ordering is the transport's guarantee — `invoke` calls from
     * one renderer reach main in the order they were made — so an unwatch issued
     * immediately after a watch cannot arrive first and strand a live watch.
     */
    watch: (
      p: string,
      onChange: (notice: FileWatchNotice) => void,
      onAnswer?: (answer: unknown) => void
    ): (() => void) => {
      const token = `doc-${++watchSeq}`;
      fileWatchers.set(token, onChange);
      // Fire-and-forget in BOTH directions, with the rejection swallowed: a
      // caller's teardown has nobody left to tell, and an unhandled rejection in
      // the renderer over a file watch would be our breakage costing the user
      // their session, which is the one thing fail-open forbids.
      //
      // `onAnswer` (#506) is for the one caller that DOES have somebody to tell:
      // a viewer asking to follow a file again needs to know whether main said
      // yes, and inferring it from a read was wrong in both directions. Still
      // nothing to await, and a rejection is reported as `null` rather than
      // thrown. A callback that throws is the caller's own, and is swallowed
      // with the rest.
      void ipcRenderer
        .invoke('fs:watch', { token, path: p })
        .then(
          (answer: unknown) => onAnswer?.(answer),
          () => onAnswer?.(null)
        )
        .catch(() => {});
      return () => {
        fileWatchers.delete(token);
        void ipcRenderer.invoke('fs:unwatch', { token }).catch(() => {});
      };
    },
  },
  git: {
    /**
     * The working tree's state.
     *
     * `withStats` asks for the per-file `+/−` as well (E24 Git v2 item 7) — two
     * extra `git diff` invocations, so the card header's poll leaves it off and
     * only the Changes tab pays. Declared `Promise<unknown>` for the #650 reason
     * every value channel is.
     */
    status: (folder: string, withStats?: boolean): Promise<unknown> =>
      ipcRenderer.invoke('git:status', folder, withStats === true),
    /**
     * Which of `paths` `.gitattributes` marks generated (issue 1827) — a list,
     * or `null` when git could not say. `Promise<unknown>` for #650.
     */
    generatedPaths: (folder: string, paths: readonly string[]): Promise<unknown> =>
      ipcRenderer.invoke('git:generatedPaths', folder, paths),
    /**
     * What changed inside one submodule (issue 1615), for the Changes tab's
     * expanded row. `Promise<unknown>` for #650.
     */
    submodule: (folder: string, subPath: string): Promise<unknown> =>
      ipcRenderer.invoke('git:submodule', folder, subPath),
    /**
     * The commit history (E24 Git v2 item 1, §5.7).
     *
     * `Promise<unknown>` for the same reason `status` above is (#650): a channel
     * can answer with a REFUSAL instead of its payload, so the declared type has
     * to be the thing that is actually on the wire. Every caller runs `answered()`
     * and treats a missing field as "learn nothing" rather than as a value.
     */
    log: (folder: string, query?: unknown): Promise<unknown> =>
      ipcRenderer.invoke('git:log', folder, query ?? {}),
    /** HEAD vs disk; `skipped` instead of the texts for a huge or binary file (#1655) */
    fileVersions: (folder: string, file: string): Promise<FileVersions> =>
      ipcRenderer.invoke('git:fileVersions', folder, file),
    /** What one commit changed (E24 Git v2 item 4) — `Promise<unknown>` for #650 */
    commitFiles: (folder: string, commit: unknown): Promise<unknown> =>
      ipcRenderer.invoke('git:commitFiles', folder, commit),
    /** one file at two revisions — the `fileVersions` twin for a commit */
    fileVersionsAt: (
      folder: string,
      file: string,
      left: string,
      right: string
    ): Promise<FileVersions> =>
      ipcRenderer.invoke('git:fileVersionsAt', folder, file, left, right),
    // ── THE WRITE HALF (E24 Git v2 item 12) ─────────────────────────────────
    //
    // `Promise<unknown>` like every other channel here, for #650's reason: a
    // channel can answer with a REFUSAL instead of its payload, so the consumer
    // runs `answered()` first and treats a missing field as "learn nothing"
    // rather than as a value. That matters more for a write than for a read — a
    // refusal mistaken for success would leave the surface saying "staged" about
    // something that is not.
    stage: (folder: string, paths: readonly string[]): Promise<unknown> =>
      ipcRenderer.invoke('git:stage', folder, paths),
    unstage: (folder: string, paths: readonly string[]): Promise<unknown> =>
      ipcRenderer.invoke('git:unstage', folder, paths),
    /** ⚠️ DESTRUCTIVE — the confirm is the renderer's, and it is not optional. */
    discard: (folder: string, paths: readonly string[]): Promise<unknown> =>
      ipcRenderer.invoke('git:discard', folder, paths),
    /**
     * Make a commit (E24 Git v2 item 13).
     *
     * The MESSAGE crosses as a string and is written to git's stdin in main —
     * never onto a command line, which is the design record's §2.1 finding about
     * a multi-line body with quotes in it on Windows.
     */
    commit: (
      folder: string,
      message: string,
      opts?: { amend?: boolean; signoff?: boolean; noVerify?: boolean }
    ): Promise<unknown> => ipcRenderer.invoke('git:commit', folder, message, opts),
    /** One file's hunks, for partial staging (E24 Git v2 item 14) */
    hunks: (folder: string, file: string): Promise<unknown> =>
      ipcRenderer.invoke('git:hunks', folder, file),
    /**
     * Apply a synthesised patch to the INDEX ONLY.
     *
     * ⚠️ The working tree is never written, which is why this needs no confirm —
     * unlike `discard`, nothing reachable through here can be lost.
     */
    applyPatch: (
      folder: string,
      patch: string,
      opts?: { reverse?: boolean; zeroContext?: boolean }
    ): Promise<unknown> => ipcRenderer.invoke('git:applyPatch', folder, patch, opts),
    // ── branch and sync (E24 Git v2 item 15) ──
    //
    // The three network verbs can take a while — somebody else's server is the
    // bound — and main holds a long budget for them. Nothing here can hang the
    // renderer: every one is an `invoke` that resolves with an outcome.
    fetch: (folder: string): Promise<unknown> => ipcRenderer.invoke('git:fetch', folder),
    pull: (folder: string): Promise<unknown> => ipcRenderer.invoke('git:pull', folder),
    push: (folder: string, opts?: { setUpstream?: boolean }): Promise<unknown> =>
      ipcRenderer.invoke('git:push', folder, opts),
    checkout: (folder: string, branch: string): Promise<unknown> =>
      ipcRenderer.invoke('git:checkout', folder, branch),
    createBranch: (folder: string, name: string, from?: string): Promise<unknown> =>
      ipcRenderer.invoke('git:createBranch', folder, name, from),
  },
  notifications: {
    getPrefs: (): Promise<NotificationPrefs> => ipcRenderer.invoke('notifications:getPrefs'),
    // merge-patch: send only the prefs you're changing (review P1 #13)
    setPrefs: (p: Partial<NotificationPrefs>): Promise<NotificationPrefs> =>
      ipcRenderer.invoke('notifications:setPrefs', p),
    /**
     * Is the quiet window open right now, and how much has it held
     * (P2-E14-05b)?
     *
     * Asked of MAIN rather than worked out in the renderer from `getPrefs`,
     * even though the arithmetic is four lines: main owns the clock the rules
     * are actually evaluated against, and a dialog that computed its own answer
     * would be free to disagree with the engine about whether it is 07:00 yet.
     */
    quietState: (): Promise<QuietState> => ipcRenderer.invoke('notifications:quietState'),
    /**
     * Tell main which card is in front of the user, or null (#1267). The
     * needs-you cue does not ring for that one. Sent on change, by
     * `lib/front-card.ts`.
     */
    setFrontCard: (cardId: string | null): Promise<boolean> =>
      ipcRenderer.invoke('notifications:setFrontCard', cardId),
    /**
     * The missed-events digest's list (P2-E14-05c) — what quiet hours held.
     *
     * The rows `quietState` only counts. Read at mount, because a digest's whole
     * job is to be true about a night the window was not open for.
     */
    listSuppressed: (): Promise<SuppressedEvent[]> =>
      ipcRenderer.invoke('notifications:listSuppressed'),
    /**
     * Mark held events reviewed, BY ID.
     *
     * The ids the digest drew, never "all": a clear is pressed against a list
     * the user has read, and an event held between the render and the click is
     * not one of them. Answers what is left, so the renderer never has to guess
     * at its own state after a refusal.
     */
    clearSuppressed: (ids: readonly string[]): Promise<ClearSuppressedResult> =>
      ipcRenderer.invoke('notifications:clearSuppressed', ids),
    /** main: quiet hours just held another one, while this window was open */
    onSuppressed: (cb: (e: SuppressedEvent) => void): (() => void) => {
      const h = (_e: unknown, rec: SuppressedEvent): void => cb(rec);
      ipcRenderer.on('notifications:suppressed', h);
      return () => ipcRenderer.removeListener('notifications:suppressed', h);
    },
  },
  /**
   * Per-session sounds and spoken announcements (P2-E14-05a, §5.9 + §5.11).
   *
   * Three of these four are ordinary asks. `onPlay` / `onSpeak` are the
   * opposite direction — main telling THIS window to make a noise, because
   * main has no audio device and Chromium does.
   */
  sounds: {
    /**
     * Play nothing, anywhere (P2-E14-05a). Main's own mute covers the cues it
     * pushes; this covers the two the renderer plays by itself — the card
     * menu's preview and the sample on switching announcements on.
     */
    muted: muteAudioArg?.split('=')[1] === '1',
    /** which cue this card rings, and whether the user pinned it */
    get: (cardId: string): Promise<CardSound | null> => ipcRenderer.invoke('sounds:get', cardId),
    /** pin a cue, or `null` to hand the card back to auto; resolves to the truth */
    set: (cardId: string, sound: string | null): Promise<CardSound | null> =>
      ipcRenderer.invoke('sounds:set', cardId, sound),
    /** "I took that and could not play it" — main answers with a plain beep */
    failed: (channel: AudioChannelName): Promise<boolean> =>
      ipcRenderer.invoke(AUDIO_FAILED_CHANNEL, channel),
    onPlay: (cb: (c: AudioPlayCue) => void): (() => void) => {
      const h = (_e: unknown, c: AudioPlayCue): void => cb(c);
      ipcRenderer.on(AUDIO_PLAY_CHANNEL, h);
      return () => ipcRenderer.removeListener(AUDIO_PLAY_CHANNEL, h);
    },
    onSpeak: (cb: (c: AudioSpeakCue) => void): (() => void) => {
      const h = (_e: unknown, c: AudioSpeakCue): void => cb(c);
      ipcRenderer.on(AUDIO_SPEAK_CHANNEL, h);
      return () => ipcRenderer.removeListener(AUDIO_SPEAK_CHANNEL, h);
    },
  },
  /**
   * Notification rules (P2-E14-03, §5.9). The renderer's whole write surface
   * in v1 is the per-session "notify when done" checkbox — main mints the rule
   * itself, so the renderer never names an event, a condition or an action.
   */
  rules: {
    list: (): Promise<unknown[]> => ipcRenderer.invoke('rules:list'),
    /** is this card's "notify when done" box ticked? */
    notifyWhenDone: (cardId: string): Promise<boolean> =>
      ipcRenderer.invoke('rules:notifyWhenDone', cardId),
    /** tick/untick it; resolves to the state the STORE now holds */
    setNotifyWhenDone: (cardId: string, on: boolean): Promise<boolean> =>
      ipcRenderer.invoke('rules:setNotifyWhenDone', cardId, on),
  },
  events: {
    list: (): Promise<unknown[]> => ipcRenderer.invoke('events:list'),
    ack: (sessionId: string): Promise<void> => ipcRenderer.invoke('events:ack', sessionId),
    /** "Mark as seen" on ONE crash, loop or returned review: out of the counts, its notice stays */
    seen: (eventId: number): Promise<void> => ipcRenderer.invoke('events:seen', eventId),
    /** "Got it" on ONE loop or returned review: its notice goes. By row: a session can own several */
    dismiss: (eventId: number): Promise<void> => ipcRenderer.invoke('events:dismiss', eventId),
    /** the FULL current list on every change (adds, replacements, removals) */
    onChanged: (cb: (list: unknown[]) => void): (() => void) => {
      const h = (_e: unknown, l: unknown[]) => cb(l);
      ipcRenderer.on('events:changed', h);
      return () => ipcRenderer.removeListener('events:changed', h);
    },
  },
  /**
   * Provider service health (P2-E14-07, §5.14) — "is it me or is it them?".
   *
   * READ-ONLY, both halves: the status page's own verdict and this machine's
   * corroboration arrive in one record. `get` is what a mounting window asks;
   * everything after that arrives on `onStatus`.
   */
  health: {
    get: (): Promise<ServiceHealthStatus> => ipcRenderer.invoke('health:get'),
    onStatus: (cb: (s: ServiceHealthStatus) => void): (() => void) => {
      const h = (_e: unknown, s: ServiceHealthStatus): void => cb(s);
      ipcRenderer.on('health:status', h);
      return () => ipcRenderer.removeListener('health:status', h);
    },
    getPrefs: (): Promise<ServiceHealthPrefs> => ipcRenderer.invoke('health:getPrefs'),
    setPrefs: (p: { poll?: boolean }): Promise<ServiceHealthPrefs> =>
      ipcRenderer.invoke('health:setPrefs', p),
  },
  /**
   * Phone push + webhook (P2-E14-06, §5.9 + §5.29).
   *
   * **Write-only for credentials.** `setSecret` puts a value into the OS
   * credential store and there is no call that reads one back — `getConfig`
   * answers with booleans. That is the point of the boundary: this side of it
   * renders documents it did not write, and a compromise here must not be able
   * to walk off with the user's Pushover token.
   */
  /**
   * Help ▸ Report a problem… (#815).
   *
   * **There is no `getGitHubToken`, and there will not be one** — the same
   * contract `push` keeps below, for the same reason. `reportStatus` answers
   * WHETHER a credential can be resolved; it can never say what it is.
   *
   * `submit` does the network call in MAIN, not here: this process cannot
   * reach the internet at all (`connect-src 'self'`), so the window's whole job
   * is to collect a subject and a description.
   */
  /**
   * E21's local performance capture (#923).
   *
   * Separate from `diagnostics` above, and the separation is the point: that
   * one SENDS a report to GitHub, this one appends durations to a file on this
   * machine and can reach nothing else. `record` is fire-and-forget — a flush
   * that main refused must never make the renderer wait, because the renderer
   * is the thing being timed.
   */
  perf: {
    record: (batch: PerfBatch): void => {
      ipcRenderer.send('perf:record', batch);
    },
    mainStats: (): Promise<PerfLoopDelay | null> => ipcRenderer.invoke('perf:mainStats'),
    /** is there a file to show yet? Answers the Settings button's enabled state. */
    hasCapture: (): Promise<boolean> => ipcRenderer.invoke('perf:hasCapture'),
    /** show the capture file in the OS file manager, so it can be attached */
    reveal: (): Promise<boolean> => ipcRenderer.invoke('perf:reveal'),
  },
  /**
   * Settings → Advanced → Testing (#1331): which screen this project's own
   * automated tests open their windows on. `set` takes a SCREEN id (or `null`
   * for the primary) — never a path or a value; main owns the file.
   */
  testDisplay: {
    get: (): Promise<TestDisplayState> => ipcRenderer.invoke('testDisplay:get'),
    set: (screenId: number | null): Promise<TestDisplaySetResult> =>
      ipcRenderer.invoke('testDisplay:set', screenId),
    /** open the test windows without taking focus (#1335) */
    setNoActivate: (on: boolean): Promise<TestDisplaySetResult> =>
      ipcRenderer.invoke('testDisplay:setNoActivate', on),
    onChanged: (cb: (state: TestDisplayState) => void): (() => void) => {
      const h = (_e: unknown, state: TestDisplayState) => cb(state);
      ipcRenderer.on('testDisplay:changed', h);
      return () => ipcRenderer.removeListener('testDisplay:changed', h);
    },
  },
  diagnostics: {
    reportStatus: (): Promise<ReportStatus> => ipcRenderer.invoke('diag:reportStatus'),
    submit: (draft: ReportDraft): Promise<ReportResult> => ipcRenderer.invoke('diag:submit', draft),
    /** Take back the report being sent: nothing goes out that has not gone out yet. */
    cancel: (): Promise<void> => ipcRenderer.invoke('diag:cancel'),
    /**
     * Store a GitHub token; an empty string forgets it. Answers the status the
     * store now holds AND whether the write happened — a machine with no
     * keyring refuses, and the dialog has to be able to say so.
     */
    setGitHubToken: (value: string): Promise<ReportWriteResult> =>
      ipcRenderer.invoke('diag:setGitHubToken', value),
  },
  /**
   * Help ▸ Feature request… (#1008).
   *
   * Its own namespace rather than a fourth member of `diagnostics`, and the
   * split is the same one `perf` makes above: `diagnostics` SENDS — it builds a
   * zip and posts an issue with a credential — while this one hands a pre-filled
   * form to an application the user already owns and waits for them to press
   * Send in it. Nothing here can post anything.
   *
   * It takes TEXT, never a URL. Main composes the address from the constants it
   * holds, so a compromised renderer cannot name a destination for
   * `shell.openExternal` (`main/feedback/feature-request-ipc.ts`).
   */
  feedback: {
    featureRequest: (draft: FeatureRequestDraft): Promise<FeedbackResult> =>
      ipcRenderer.invoke('feedback:featureRequest', draft),
  },
  /**
   * A web page from a session's folder, drawn in a boxed window in main (issue
   * 2090, §5.37). What arrives is pictures of it. `close` is the whole teardown.
   */
  htmlPreview: {
    open: (request: HtmlPreviewRequest, onEvent: (event: HtmlPreviewEvent) => void) => {
      const id = `html-${++previewSeq}`;
      previewListeners.set(id, onEvent);
      const say = (channel: string, ...args: unknown[]): void =>
        void ipcRenderer.invoke(channel, id, ...args).catch(() => {});
      say('htmlPreview:open', request);
      return {
        resize: (surface: HtmlSurface, visible: boolean): void => say('htmlPreview:resize', surface, visible),
        input: (inputs: readonly HtmlInput[]): void => say('htmlPreview:input', inputs),
        /** the last picture is on screen; the next one waits for this */
        drawn: (): void => say('htmlPreview:drawn'),
        reload: (): void => say('htmlPreview:reload'),
        copy: (): void => say('htmlPreview:copy'),
        /** Let it load things from the web, or stop it. Not `true`: it has changed since it was drawn. */
        setRemote: (on: boolean): Promise<unknown> => ipcRenderer.invoke('htmlPreview:remote', id, on),
        close: (): void => {
          previewListeners.delete(id);
          say('htmlPreview:close');
        },
      };
    },
  },
  push: {
    getConfig: (): Promise<PushConfig> => ipcRenderer.invoke('push:getConfig'),
    /** answers the new config AND whether the write happened — see PushWriteResult */
    setPrefs: (p: Partial<PushPrefs>): Promise<PushWriteResult> =>
      ipcRenderer.invoke('push:setPrefs', p),
    /** store one credential; an empty string forgets it */
    setSecret: (key: PushSecretKey, value: string): Promise<PushWriteResult> =>
      ipcRenderer.invoke('push:setSecret', key, value),
    /** send one now, whatever the switches say — the dialog's Send test */
    test: (channel: 'push' | 'webhook'): Promise<PushSendResult> =>
      ipcRenderer.invoke('push:test', channel),
  },
  transcripts: {
    blocks: (liveId: string): Promise<unknown[]> => ipcRenderer.invoke('transcripts:blocks', liveId),
    /**
     * Open a picture from the conversation at full size (#1240), by the handle
     * its block carries. Resolves false when the picture is no longer held.
     */
    openPicture: (id: string): Promise<boolean> => ipcRenderer.invoke('feed:openPicture', id),
    /** What a file a session sent is now (issue 2358), by the handle its block carries. */
    sentFile: (id: string): Promise<SentFileLook> => ipcRenderer.invoke('feed:sentFile', id),
    /**
     * Let this one sent file be opened, and say where it is. The caller then
     * uses the ordinary routes: `files.openViewable`, the viewer, `files.openFromReply`.
     */
    openSentFile: (id: string): Promise<SentFileOpen> => ipcRenderer.invoke('feed:openSentFile', id),
    /**
     * The CLI's own summary behind a compaction divider (#1374), by the handle
     * the divider carries (`CompactionMark.summaryId`). Asked only when the
     * user opens it; `{ok: false}` when main no longer holds it.
     */
    compactionSummary: (id: string): Promise<CompactionSummaryResult> =>
      ipcRenderer.invoke('feed:compactionSummary', id),
    /**
     * The last thing the user asked this session (#631), for the hover on its
     * tab, row or pill: `{text, cut, attachmentOnly}`, with `text: null` when
     * it has not been asked anything. Asked on hover, not kept up to date.
     */
    lastPrompt: (liveId: string): Promise<unknown> =>
      ipcRenderer.invoke('transcripts:lastPrompt', liveId),
    // binding state for a (re)mounting panel — the live pushes ride
    // `sessions:usage`, but a panel that mounts between transitions would
    // otherwise show "no conversation yet" over a session that failed to bind
    // half an hour ago (P2-E15-10)
    binding: (liveId: string): Promise<BindingSnapshot | null> =>
      ipcRenderer.invoke('transcripts:binding', liveId),
    /**
     * Session find (P2-E17-01, §5.31) — scan the transcript FILE in main.
     *
     * Scope is the `sessionIds` list, so §10's cross-session search is this
     * call with more ids rather than a second channel. A hit that carries no
     * `seq` is in a block the view buffer has evicted: readable in the results
     * list, not jump-to-able in place (the recorded v1 boundary).
     */
    search: (req: TranscriptSearchRequest): Promise<TranscriptSearchResult> =>
      ipcRenderer.invoke('transcripts:search', req),
    /**
     * A folder's past conversations, described (P2-E20-01, §5.33).
     *
     * `scope: 'folder'` is the default the picker opens on; `'all'` widens it to
     * every project on the machine, and rows then carry the folder they belong
     * to. `null` = main refused the call itself. An `unknown` status inside the
     * answer is a different thing from that: it means we LOOKED and could not
     * list — an unreadable directory, or one past the 500 entries the scan
     * will do — and the picker says which rather than showing an empty list.
     */
    history: (req: ConversationHistoryRequest): Promise<ConversationHistory | null> =>
      ipcRenderer.invoke('transcripts:history', req),
    /**
     * Pin (or unpin) a conversation in History (issue 1657). `true` = it is
     * now as asked, `false` = it could not be kept, `null` = main refused the
     * call. Kept in the app's workspace file; the transcript is not touched.
     */
    pin: (req: ConversationPinRequest): Promise<boolean | null> =>
      ipcRenderer.invoke('transcripts:pin', req),
    onBlock: (cb: (payload: { sessionId: string; block: unknown }) => void): (() => void) => {
      const h = (_e: unknown, p: { sessionId: string; block: unknown }) => cb(p);
      ipcRenderer.on('sessions:feedBlock', h);
      return () => ipcRenderer.removeListener('sessions:feedBlock', h);
    },
    onReset: (cb: (payload: { sessionId: string; cause?: ResetCause }) => void): (() => void) => {
      const h = (_e: unknown, p: { sessionId: string; cause?: ResetCause }) => cb(p);
      ipcRenderer.on('sessions:feedReset', h);
      return () => ipcRenderer.removeListener('sessions:feedReset', h);
    },
  },
  // NO `pty` NAMESPACE (#952). It carried `attach`/`snapshot`/`detach`/`input`/
  // `resize`/`onData` and the #117 epoch protocol, and the whole bridge went
  // with the transport — there is no PTY in main to attach to. Nothing replaces
  // it: a Direct session's output arrives as typed feed messages
  // (`sessions:feedEvent`), not as bytes, so the renderer never needs a byte
  // channel again.
};

contextBridge.exposeInMainWorld('switchboard', api);

export type SwitchboardApi = typeof api;
