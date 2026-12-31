// Session grid (P1-E3-01): Dockview-powered card grid. Cards are placeholders
// until E3-02 wires terminals in. Layout serializes to the workspace store on
// every change and restores on boot.
import { editorAvailable, openFolderInEditor } from '../lib/editor';
import { errorText } from '../../../shared/error-text';
import React, { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DockviewReact,
  DockviewReadyEvent,
  DockviewApi,
  DockviewGroupPanel,
  DockviewTheme,
  IDockviewPanel,
  IDockviewPanelProps,
  PopoutGroup,
} from 'dockview-react';
import 'dockview-react/dist/styles/dockview.css';
// AFTER dockview's own sheet: binds every --dv-* variable to our tokens so the
// shell, popups and popout windows can't fall back to a foreign theme (#84)
import '../theme/dockview-tokens.css';
import { setNoteSession, startEditingNote, useSessionNote } from '../lib/session-notes';
import { useSessionAi } from '../lib/session-ai';
import {
  SessionBackgroundChip,
  SessionNoteChip,
  SessionNoteCorner,
  SessionNoteLine,
  SessionWaitingChip,
} from './SessionNoteStrip';
import { nativeAlert, nativeConfirm } from '../lib/native-dialog';
import { restoredSessionCardIds, restoredStarts } from '../lib/start-queue';
import { onCardWoken, startWaking } from '../lib/wake-cards';
import { placeMenuAtBox, type MenuPlacement } from '../lib/menu-placement';
import { EmptyWorkspace, EmptyWorkspaceActions } from './EmptyWorkspace';
import { ROOT_EDGE_DROP, rootEdgeDropAllowed } from '../lib/root-edge-drop';
import { directionOf } from '../lib/writing-direction';
import { rendererRegistry } from '../extensibility/registry-instance';
import { sessionStore } from '../store/session-store';
import { LABEL_LINES } from '../../../shared/task-label-size';
import { DEFAULT_PANEL_ID, PanelContext, PanelId, type PmAway } from '../extensibility/contributions';
import { panelBadge, panelEnabled, panelsFor } from '../extensibility/panels';
import { usePmItemCount } from '../lib/pm-records';
import { closeOrRemovePm, removePm, setPmRetirer } from '../lib/close-pm';
import { firstStartOver, firstStartUnderWay } from '../lib/pm-first';
import { handToPm, isPmCard, pmHasStarted, pmsToHandTo, setPmKeeper } from '../lib/hand-to-pm';
import { BOARD_PANEL_ID, PmAwayTabs } from './PmAwayTabs';
import { OwedToClosedPm, PmNotStarted, PausedInClosedPm, UnsentToClosedPm } from './PmNotStarted';
import { SleepingCard } from './SleepingCard';
import { sessionExited } from '../lib/session-link';
import { ContributionBoundary } from '../extensibility/boundary';
import { FileSymbol } from './FileSymbol';
import { IdentityChip, identityWash } from './IdentityChip';
import { CardPolicyRows } from './CardPolicyRows';
import { applyPreset, arrangeablePanels, equalizeGrid } from './grid-presets';
import type { LayoutPreset } from '../lib/layout-presets';
import { DiffPane } from './DiffPane';
import {
  StandingGrantsSection,
  grantCount,
  useStandingGrants,
} from './StandingGrants';
import { DocumentViewer, documentReopened } from './DocumentViewer';
import type { DocumentAttribution } from './EditorBreadcrumb';
import { SessionHistoryDialog, type HistoryPick } from './SessionHistoryDialog';
import { goneFolderQuestion } from '../lib/history-gone';
import { useMovedFolder } from './MovedFolder';
import { ContextHandoffPicker } from './ContextHandoffPicker';
import { NameSessionDialog } from './NameSessionDialog';
import { CLAUDE_PROVIDER_ID } from '../../../shared/claude-extra-args';
import { getAisState } from '../lib/ais-store';
import { CloseSessionDialog, type CloseWorktreeFacts } from './CloseSessionDialog';
import { BulkCloseDialog } from './BulkCloseDialog';
import { pathKey } from '../../../shared/projects';
import {
  closeWorktreeOffer,
  closeWorktreeOffers,
  setCloseRemovesWorktree,
  getCloseRemovesWorktree,
  type CloseWorktreeOffer,
} from '../lib/close-worktree';
import { createPortal } from 'react-dom';
import { RailGroupMenu, RailGroupMenuItem } from './RailGroupMenu';
import { StripRenameBox } from './StripRenameBox';
import { canMarkSeen, dismissWaiting } from '../lib/seen';
import { CardNotices } from './CardNotices';
import {
  copyText,
  plainTabMenuItems,
  SessionMenuActions,
  SessionMenuActionsContext,
  sessionTabMenuItems,
} from '../lib/session-menu';
import { DispatchDialog, dispatchedTitle } from './DispatchDialog';
import type { DispatchOptions, DispatchPrepared } from '../../../shared/dispatch-wire';
import { baseName } from '../lib/document-kind';
import {
  closableDocuments,
  forgetDocumentPanel,
  renameDocumentPanel,
  isDocumentPanelId,
  planDocumentOpen,
} from '../lib/document-panels';
import { noteOpenedFile } from '../lib/recent-files';
import { pathAfter, subscribeFileChanges } from '../lib/file-changes';
import { bufferOf, closeBuffer, isUnsaved, moveBuffer, subscribeBuffers } from '../lib/edit-buffer';
import { beforeLosing } from '../lib/unsaved-ask';
import { UnsavedChangesHost } from './UnsavedChangesDialog';
import { AllChangesView } from './AllChangesView';
import { GitDiffView, diffPanelTitle } from './GitDiffView';
import {
  ALL_CHANGES_PREFIX,
  DIFF_PANEL_PREFIX,
  allChangesPanelId,
  forgetDiffPanel,
  isDiffPanelId,
  isGitPanelId,
  planDiffOpen,
  type DiffTarget,
} from '../lib/diff-panels';
import { getDiffLayout, subscribeDiffLayout } from '../lib/diff-layout';
import { forgetDiffPlace } from '../lib/diff-places';
import { forgetCardFileHistory } from '../lib/file-history';
import { GitContext } from './GitContext';
import { CacheCountdownChip } from './CacheCountdownChip';
import { UsageLimitLine } from './UsageLimitLine';
import type { GitStatusDto } from '../lib/git-status';
import { Usage, ZERO_USAGE } from '../lib/usage';
import type { BindingDiagnostics, BindingState, CliCost } from '../../../shared/transcripts';
import {
  Box,
  boxOnAnyDisplay,
  isDerivedPanelId,
  type LostDispatch,
  lostDispatches,
  prunePopoutGroups,
  RescuedPopout,
  sanitizePopoutLayout,
} from '../lib/layout';
import type { SlotRef } from '../lib/dock-slot';
import {
  captureSlot,
  homeGroupId,
  keepsInheritedGroup,
  openerRelative,
  placeAt,
} from '../lib/dock-slot';
import { hasPanel, slotIsLive, stepDown, stepUp } from '../lib/ladder';
import { isAutonomy, type Autonomy } from '../lib/autonomy';
import { followsNewSessionMode, getNewSessionMode, newSessionModeOf } from '../lib/new-session-mode';
import { bulkClose } from '../lib/pinning';
import { finishedWorkerIds } from '../lib/started-sessions';
import { pmOfWorker, startedByAnother } from '../lib/worker-asks';
import {
  mayRetire,
  owesAsAuthor,
  retirableReviewerCards,
  retireDelayMs,
} from '../lib/dispatch-ephemeral';
import { newSessionHostGroup } from '../lib/new-session-target';
import { createSweeper, SweepPort, SweepRequest } from '../lib/layout-sweep';
import { sharedAnnouncer } from '../lib/announcer';
import { CardSound, nextCardSound } from '../../../shared/sounds';
// #440: a refused call RESOLVES a truthy object — read a bridge answer through
// `answered()` (or `took()`), never as a bare truthiness test.
import { answered, isIpcRefusal } from '../../../shared/ipc/refusal';
import type { SessionExitWire } from '../../../shared/sessions';
import {
  cycleMode,
  isEnforced,
  LayoutCard,
  LayoutMode,
  type LayoutState,
  LayoutTrigger,
  plan as layoutPlan,
  snapshotRungs,
  isMaximizeStanding,
  restorableRungs,
  withMaximized,
  withMode,
  withoutMaximized,
} from '../lib/layout-mode';
import { attentionPaint, presentStatus, shownStatus as derivedStatus, tabWordFor, waitPaint } from '../lib/rail-view';
import { useShownStatus } from '../lib/use-shown-status';
import { tabStripAction } from '../lib/tabstrip-keys';
import { cardHeaderTitle } from '../lib/card-title';
import { StatusPill } from './StatusPill';
import { useBackgroundTasks } from '../lib/use-background';
import { backgroundTooltip } from '../lib/background-view';
import { AiBadge } from './AiBadge';
import { AiSwitchChip } from './AiSwitchChip';
import { RemoteControlBadge, RemoteControlMenuRows } from './RemoteControl';
import { CONTEXT_DND_TYPE } from '../../../shared/context-drop';
import {
  closeHandoffPicker,
  handoffTargets,
  openHandoffPicker,
  requestHandoff,
  subscribeHandoff,
  takeLatestHandoff,
  useHandoffPickerOpen,
} from '../lib/context-handoff';
import { subscribeFilesForPrompt, takeAskedCard } from '../lib/file-drag';
import type { Ladder } from '../lib/presentation';
import { addPopoutWindow, removePopoutWindow, subscribePopoutWindows } from '../lib/popout-windows';
import { strandedByGroup } from '../lib/popout-rescue';
import { uiGet, uiSet } from '../lib/ui-state';
import { loadDraft, pruneDrafts } from '../lib/composer-draft';
import { pruneInboxes, useHeldCount } from '../lib/sibling-inbox';
import { WaitingOnClosedCard } from './SiblingMessages';
import { AUTO_ACCEPT_LIMIT, AUTO_ACCEPT_WINDOW_MS } from '../../../shared/sibling-message';
import { pruneAttachmentDrafts } from '../lib/composer-attachment-draft';
import { pruneReplyFolds } from '../lib/reply-fold-store';
import { setDraggedCard } from '../lib/drag-context';
import { findBarState, subscribeFindBar } from '../lib/find-bar-state';
import { activeStandalonePanelId } from '../lib/standalone-panels';
import { FindBar } from './FindBar';
import { NotSentByEndedSession } from './NotSentByEndedSession';
import {
  clearConversation,
  compactConversation,
  lockReasonKey,
  sessionControlLock,
} from '../lib/session-controls';
import { controlUnavailable, useAiControls } from '../lib/ai-controls';
import { afterSwitchAiAnswer, MANAGE_AIS_TAB, type SwitchAiNext } from '../lib/ai-switch-view';
import { sayOfWorker, sayOfWorkerMode, workerModeNow } from '../lib/worker-notices';
import { openSettingsFrom } from '../lib/settings-port';
import { isSessionNotStarted, type SessionNotStarted } from '../../../shared/sessions';
import { parentOf } from '../lib/dispatch-lineage';
import { type TransportKind } from '../../../shared/transport';
import type {
  AutonomyMode,
  DispatchFacts,
  SessionStatus,
  SuggestedTitle,
  SwitchBusyState,
  SwitchConversationRefusal,
  SwitchConversationResult,
  TurnStopper,
} from '../../../shared/sessions';
import { srOnly } from './sr-only';
import { popoutWindowKey } from '../lib/popout-window-key';
import {
  bringPanel,
  endMaximizeElsewhere,
  forgetInWorkspaces,
  goToWorkspaceOf,
  addElsewhere,
  forgetPinnedSpots,
  goToWorkspace,
  goToWorkspaceOfFolder,
  moveElsewhere,
  movedElsewhere,
  noteInFront,
  repaintElsewhere,
  isDocked,
  isNewPm,
  isSwapping,
  joinElsewhere,
  noteNewCard,
  openWorkspaces,
  savedWorkspaces,
  sendToOwnWorkspace,
  checkStartView,
  notePutAway,
  settleNew,
  settleProjects,
  startOffScreenSessions,
  startWorkspaces,
  stopWorkspaces,
  updateStarts,
} from './grid-workspaces';
import {
  isPinnedArea,
  missingPinned,
  newAreaPane,
  settlePinnedArea,
  sitsInArea,
  startPinnedArea,
  stopPinnedArea,
} from './pinned-area';
import { subscribePinnedCards, takePinsOnScreen } from '../lib/pinned-cards';
import { loadWorkspaces } from '../lib/workspace-arrangement';
import { workspaceOfFolder, type WorkspaceId } from '../lib/workspaces';
import { flashLanding } from '../lib/landing-flash';
import {
  dropRetired,
  dropAnswered,
  enqueueHeld,
  HeldPermission,
  IncomingPermission,
  intakePermission,
} from '../lib/held-permissions';

/** Subscribe helper for useSyncExternalStore — module-level so its identity is
 *  stable across renders (a fresh function resubscribes every commit). */
const subscribeStore = (cb: () => void): (() => void) => sessionStore.subscribe(cb);

// The DURABLE unit is the card (cardId + folder). The live claude session
// under it is ephemeral: spawned — or --resumed — lazily the first time the
// card is visible (resume-on-focus, §5.25). Params carry only stable data so
// they survive Dockview layout serialization across restarts.
export interface CardParams {
  cardId: string;
  folder: string;
  title?: string;
  /**
   * A past conversation this card was opened ON (P2-E20-01, §5.33).
   *
   * Set only by the history picker, and read exactly once — by the lazy-spawn
   * effect, on the first `sessions:create` this card makes. It is params rather
   * than state because dockview freezes params into the panel, which is what
   * makes the resume survive the card being hidden and revealed before it ever
   * becomes visible enough to spawn.
   */
  resumeConversationId?: string;
  /**
   * Where that picked conversation is filed, when its own folder is gone
   * (#1643): it is being reopened HERE, in another folder. Params for
   * `resumeConversationId`'s reason; main persists it on the card after the
   * first start, so later restarts keep finding the conversation.
   */
  filedUnder?: string;
  /**
   * Another session's conversation this card ADOPTED by forking it (§5.5
   * Level 3, P2-E11-12) — experimental, and only ever set while the flag is on.
   *
   * Params rather than state for `resumeConversationId`'s reason: dockview
   * freezes params into the panel, so the intent survives a card being hidden
   * and revealed before it is ever visible enough to spawn.
   *
   * ⚠️ AND THAT IS ALSO WHY MAIN RE-CHECKS THE FLAG. Params are serialized into
   * the saved layout, so this can arrive on a later launch — after the
   * experiment was switched off — and must be refused then rather than honoured
   * because it was legitimate when it was written.
   *
   * `sourceFolder` travels with the id because the source may live in a
   * different project folder; that is the case the feature exists for.
   */
  forkFrom?: { sourceSessionId: string; sourceFolder: string };
  /**
   * A prepared dispatch this card is the target of (§5.15, P2-E13-03).
   *
   * OPAQUE: the briefing it names never leaves main. Params rather than state for
   * `resumeConversationId`'s reason — dockview freezes params into the panel, so
   * the intent survives a card being hidden and revealed before it is ever visible
   * enough to spawn.
   *
   * ⚠️ AND THAT IS ALSO WHY MAIN SPENDS IT ON FIRST USE. Params are re-sent on
   * every remount and serialized into the saved layout, so this arrives again when
   * a card is hidden and revealed, when its session crashes and restarts, and on a
   * launch days later. Main consumes the entry the first time (`dispatch-ipc.ts`),
   * which makes a second briefing impossible rather than unlikely; an id that no
   * longer resolves starts an ordinary session and says so in the log.
   */
  dispatchId?: string;
  /**
   * Another session started this card's session (#1800): the start main is
   * holding for it. Opaque and single use. While it is set the card starts
   * without waiting to be shown (the session that asked is waiting on it), and
   * the card drops it once main has answered, so a relaunch does not start a
   * hidden card.
   *
   * Since issue 1892 a session ANOTHER session started has no card made for it
   * (`startCardUnopened`). A card gets it for the first message to a project's
   * PM (issue 2254), which main hands to the session it starts.
   */
  startId?: string;
  /**
   * The mode this card's FIRST session starts at (#1804): Settings ▸ Sessions
   * ▸ New sessions start in, as it stood when the card was made. Stamped by
   * `addSessionCardTo` on a plain new session only (`followsNewSessionMode`);
   * absent means ask, which is what every other card has always started at.
   *
   * Params, so a card made as a background tab, or relaunched before it ever
   * started, still starts at the mode chosen when it was made. (A card folded
   * away and revealed before it started is rebuilt without it and starts at
   * ask, the safe direction.) Read through `newSessionModeOf`, because the
   * saved layout is a file a person can edit: full-auto or junk here reads as
   * ask.
   *
   * SPENT ON THE FIRST START that main answers with a session, like
   * `startId`. From then on main keeps the card's own mode (its record wins
   * over anything sent), and dropping the stamp means that if that record were
   * ever lost the card would fall back to ask, as every card did before this
   * setting, rather than to a more permissive mode the user had since changed.
   */
  startMode?: Autonomy;
  /**
   * This new card's OWN command-line options for Claude (issue 1651), one per
   * line, from the new-session dialog. Sent with the first start; main keeps
   * them on the card from then on (and checks them), so they are SPENT on the
   * first start main answers with a session, like `startMode`. Absent: the
   * session follows Settings ▸ AIs.
   */
  claudeExtraArgs?: string[];
  /**
   * This card's dispatch briefing EXPIRED before it started (#1378), as main
   * reported it. Written into the params the moment main says so, because main
   * only remembers an expired briefing for the life of the process: after a
   * relaunch the same `dispatchId` would read as one main never held, and that
   * one is fail-open — an ordinary session on the default AI, no briefing,
   * which is the very thing this card was refused to avoid. With it, the card
   * shows the same message on every later mount and never asks main to start.
   */
  dispatchExpired?: BriefingExpired;
  /**
   * What this card was dispatched AS (#1400): the AI, the role, the sender —
   * never the briefing. Written at dispatch time, beside `dispatchId`, and sent
   * with every `sessions:create`. It matters in one case: the card never tried
   * to start before the app was quit, and the relaunch's restore kept its panel
   * anyway (it is normally dropped, having no record; kept only when the
   * known-cards read is refused, #650). Main never held this `dispatchId`
   * (briefings live in memory), so without these facts the card fell open into
   * a plain session on the default AI; with them main refuses it by name,
   * exactly like #1378's expired briefing, and the overlay offers Dispatch
   * again.
   */
  dispatchedAs?: DispatchFacts;
}

/** What a card whose dispatch briefing expired knows (#1378) — all descriptive. */
export interface BriefingExpired {
  /** the AI it was dispatched to — named, never swapped for the default */
  ai?: string;
  /** the session that sent it, by name, for "dispatch it again from …" */
  from?: string;
  /** that session's live id when it dispatched (a fallback for finding it) */
  fromId?: string;
  /** the role, so Dispatch again opens on it */
  templateId?: string;
}

/**
 * The facts a dispatched card keeps about its dispatch (#1400), from main's
 * prepared answer and the dialog's author. Main's resolved values win; the
 * dialog's are the fallback for an older main that does not send them.
 * `undefined` when nothing is known, which leaves the card's old fail-open.
 */
export function dispatchFactsFor(
  prepared: Extract<DispatchPrepared, { ok: true }>,
  author: { fromId?: string; fromName?: string }
): DispatchFacts | undefined {
  const out: DispatchFacts = {};
  const aiName = prepared.aiName;
  const fromId = prepared.fromId || author.fromId;
  const fromName = prepared.fromName || author.fromName;
  if (aiName) out.aiName = aiName;
  if (prepared.templateId) out.templateId = prepared.templateId;
  if (fromId) out.fromId = fromId;
  if (fromName) out.fromName = fromName;
  return Object.keys(out).length > 0 ? out : undefined;
}

interface Live {
  id: string;
  accent?: string;
  /** which AI it is on (#1293) — the header's icon, and the AI chip (#1294) */
  providerId?: string;
  autonomy?: AutonomyMode;
  /** the record's status at bind time — a card that ADOPTED a running session
   *  (reveal, P2-E15-08) must not claim 'starting': no further push is coming
   *  for an idle session, and the card would sit there lying about it */
  status?: SessionStatus;
  /** who stopped its last turn, at bind time (issue 1706) — see `headerPillFor` */
  stoppedBy?: TurnStopper;
  /** which transport hosts it (P2-E18-08b) — the Terminal tab needs to know.
   *  Not optional: a live session always has one (#445), and an optional field
   *  here is an invitation to invent a default for it. */
  transport: TransportKind;
  /**
   * The CLI's own id for the conversation this session is in (§5.5 Level 3).
   *
   * OPTIONAL, and genuinely absent much of the time: the CLI does not announce
   * an id until it has one, so a session that has just started and taken no
   * turn has none. That is exactly why the fork control is gated on it rather
   * than on the session merely being alive — there is nothing to fork from yet,
   * and a control that looked ready would fail at the far end for a reason the
   * user could not have guessed. (The context chip above makes the same
   * argument about suspended cards.)
   */
  nativeSessionId?: string;
}

/**
 * Why a card is showing the "there is no session here" overlay (#355).
 *
 * Two states that used to be one. A session that RAN and then exited is not the
 * same thing as a session that never started — the card used to say "Session
 * ended — Exited unexpectedly (code -1)" for both, and for the second one every
 * word of that is false: nothing ended, nothing exited, and the `-1` is a code
 * this renderer made up because it had nowhere to get a real one.
 *
 * `never-started` carries nothing, deliberately. The REASON lives in the app log
 * (#347): `sessions:create` answers `null` for a start it refused and logs which
 * card, which folder and why, and widening the IPC result to carry that back
 * would be re-architecting the lifecycle for a sentence. The overlay says what
 * it honestly knows and the log says the rest — which is exactly what the
 * manual's troubleshooting entry sends the user to.
 */
export type CardEnded =
  | {
      kind: 'exited';
      code: number;
      crashed: boolean;
      /** the person's own Claude options it was started with, on a crash (issue 1651) */
      extraArgs?: readonly string[];
      /** ...the one Claude Code's own error named */
      refusedExtraArg?: string;
      /** ...which main took out of the card's own options, so Restart works */
      refusedExtraArgDropped?: boolean;
    }
  | {
      kind: 'never-started';
      /**
       * This card was opened ON a conversation picked out of history, and that
       * conversation could not be opened (P2-E20-01, §5.33).
       *
       * It exists because the generic not-started copy NAMES THE WRONG CAUSE
       * here — "the folder may have been renamed, deleted, or be on a drive
       * that isn't connected" — and because §5.33 requires that an entry which
       * cannot be resumed "says so and why, and is never a dead click". Main
       * deliberately refuses this start rather than opening a fresh session
       * (see `start-plan.ts`'s `requestedUnavailable`), and that refusal is only
       * defensible if the user is told. Without this the card offered neither
       * the conversation, nor a session, nor a reason.
       */
      pickRefused?: boolean;
      /**
       * A DISPATCHED card whose chosen AI is no longer set up (#1318) — the
       * AI's name, as the dispatch was prepared with it. Main refused the
       * start rather than running the role on some other AI, and the generic
       * hint (a moved folder) is the wrong cause; this card names the AI and
       * offers Settings → AIs. The briefing is kept for Try again.
       */
      aiMissing?: string;
      /** the same for a session a PM started, whose AI is not set up here any more (issue 2344): it goes on on another one */
      workerAiMissing?: string;
      /** the same for a PM (issue 2345) */
      pmAiMissing?: string;
      /** a session a PM started on this AI, which nothing limits, and the PM is not in full-auto (issue 2344) */
      pmStricter?: { ai: string; pmGone?: true; /** in no project, asked as it is shown */ pmLoose?: boolean };
      /**
       * The card's folder is not there (issue 2190): main's own answer, never
       * read out of words. Only then does the card offer to choose a new one.
       */
      folderMissing?: { folder: string; drive?: true; noAnswer?: true };
      /**
       * A DISPATCHED card whose briefing expired before it started (#1378).
       * Main refused rather than start an ordinary session on the default AI;
       * the card says so, names the AI, and offers to dispatch again from the
       * session that sent it. No Try again: it can never succeed.
       */
      briefingExpired?: BriefingExpired;
      /** a project's PM that nobody has written to (issue 2254): not a failure, and its first message starts it */
      pmIdle?: true;
      /** a finished worker session that sleeps (issue 2377): its own view (`SleepingCard`) */
      asleep?: true;
    };

/**
 * Is a picked conversation's folder this card's folder (#1090)?
 *
 * Separators and case are folded because the two strings come from different
 * places — the card's from the dialog that created it, the row's from the
 * transcript directory's own record — and on Windows one path has several
 * spellings. A wrong "no" only costs the old behaviour (a new card); main
 * decides for real, on the provider's answer.
 */
export function samePickFolder(a: string, b: string | undefined): boolean {
  if (!a || !b) return false;
  const fold = (p: string): string => p.replace(/[\\/]+/g, '/').replace(/\/+$/, '').toLowerCase();
  return fold(a) === fold(b);
}

/** The sentence for a pick main refused (#1090). */
export function switchRefusalKey(reason: SwitchConversationRefusal): string {
  if (reason === 'busy') return 'sessionHistory.switchBusy';
  // Its OWN sentence, not `claimedHint` (#1099). That one is the hover text of a
  // greyed-out row — it describes a row you are pointing at. This is said after
  // a pick that looked available and was not: the row was free when the list
  // was drawn and another card has taken the conversation since.
  if (reason === 'held') return 'sessionHistory.switchHeld';
  return 'sessionHistory.openFailed';
}

/**
 * What to do with main's answer to "open this conversation in this card"
 * (#1127) — the whole decision, with no component in it.
 *
 * Pure and exported for the reason `switchRefusalKey` is: the panel that calls
 * it needs a live dockview and cannot be mounted in a unit test, and every
 * branch here is one that matters — two of them are the difference between
 * asking before a session's work is thrown away and not asking.
 *
 *  - `ask`    main will not stop a busy session unasked; put the question.
 *             ONLY for a request that did not already carry the yes. A `busy`
 *             that comes back to one that did is not a second question — main
 *             lifts that refusal for it, so this can only be an older main —
 *             and it falls to the notice, which still says what to do.
 *  - `notice` refused; nothing about the session changed. Say why.
 *  - `close`  already in that conversation: nothing to do.
 *  - `rearm`  main moved the card and ended its session: start the new one.
 *
 * No answer at all (a rejected or refused invoke) is `unavailable`.
 */
export type SwitchNext =
  | { kind: 'ask'; busy: SwitchBusyState }
  | { kind: 'notice'; reason: SwitchConversationRefusal }
  | { kind: 'close' }
  | { kind: 'rearm' };

export function afterSwitchAnswer(
  answer: SwitchConversationResult | null | undefined,
  stopFirst: boolean
): SwitchNext {
  if (!answer) return { kind: 'notice', reason: 'unavailable' };
  if (answer.ok) return answer.changed ? { kind: 'rearm' } : { kind: 'close' };
  if (answer.reason === 'busy' && answer.busy && !stopFirst) return { kind: 'ask', busy: answer.busy };
  return { kind: 'notice', reason: answer.reason };
}

/**
 * The i18n keys the ended overlay renders, for one `CardEnded` (#355).
 *
 * A pure function and an export because the overlay itself is unreachable in
 * unit-land — `SessionCardPanel` needs a live dockview — and the thing worth
 * pinning is precisely the mapping: which words go with which state. The
 * component does the `t()` calls; this decides what to translate.
 */
export function endedCopy(ended: CardEnded): {
  heading: string;
  detail: string;
  /** ICU args for `detail`, when it takes any */
  detailVars?: Record<string, unknown>;
  /**
   * the primary button — "Restart" only makes sense for something that ran.
   * ABSENT where pressing it could never work (#1378's expired briefing).
   */
  action?: string;
  /** a second button that opens Settings → AIs, when the cause is an AI (#1318) */
  aiSettings?: string;
  /** a button that re-opens the dispatch box from the source session (#1378) */
  redispatch?: string;
  /** a button that picks the folder's new place (issue 2190) */
  chooseFolder?: string;
  /** a button with the list of AIs, to move the card to another one (issue 2344) */
  otherAi?: string;
} {
  if (ended.kind === 'never-started') {
    // its own view has the box (`PmNotStarted`); these are for the card's live region
    if (ended.pmIdle) return { heading: 'pm.first.title', detail: 'pm.first.body' };
    if (ended.asleep) return { heading: 'asleep.title', detail: 'asleep.body' };
    // the briefing expired (#1378): say so in plain words, name the AI it was
    // for, and point at the session to dispatch again from — never "Try again",
    // which main would refuse for ever
    if (ended.briefingExpired !== undefined) {
      const { ai, from } = ended.briefingExpired;
      return {
        heading: 'grid.sessionNotStarted',
        detail: from ? 'grid.notStartedBriefingExpired' : 'grid.notStartedBriefingExpiredNoSource',
        detailVars: { ai: ai ?? '', from: from ?? '' },
        redispatch: 'grid.dispatchAgain',
      };
    }
    // a session a PM started stays on its AI until the user says otherwise (issue 2344)
    if (ended.pmStricter !== undefined) {
      const { ai, pmGone, pmLoose } = ended.pmStricter;
      return {
        heading: 'grid.sessionNotStarted',
        detail: pmGone ? 'grid.notStartedPmGone' : pmLoose ? 'grid.notStartedPmLoose' : 'grid.notStartedPmStricter',
        detailVars: { ai },
        // with its PM gone it would only be refused again
        ...(pmGone ? {} : { action: 'grid.tryAgain' }),
        otherAi: 'grid.otherAi',
      };
    }
    if (ended.workerAiMissing !== undefined) {
      return {
        heading: 'grid.sessionNotStarted',
        detail: 'grid.notStartedWorkerAiMissing',
        detailVars: { ai: ended.workerAiMissing },
        action: 'grid.tryAgain',
        otherAi: 'grid.otherAi',
        aiSettings: 'grid.openAiSettings',
      };
    }
    // a PM too: it is started on no other AI by itself (issue 2345)
    if (ended.pmAiMissing !== undefined) {
      return {
        heading: 'grid.sessionNotStarted',
        detail: 'grid.notStartedPmAiMissing',
        detailVars: { ai: ended.pmAiMissing },
        action: 'grid.tryAgain',
        otherAi: 'grid.otherAi',
        aiSettings: 'grid.openAiSettings',
      };
    }
    // the AI a dispatch chose is gone (#1318): say which, and where to fix it
    if (ended.aiMissing !== undefined) {
      return {
        heading: 'grid.sessionNotStarted',
        detail: 'grid.notStartedAiMissing',
        detailVars: { ai: ended.aiMissing },
        action: 'grid.tryAgain',
        aiSettings: 'grid.openAiSettings',
      };
    }
    // its folder is gone (issue 2190). Try again stays first: a drive that is
    // only disconnected looks the same
    if (ended.folderMissing !== undefined) {
      const { folder, drive, noAnswer } = ended.folderMissing;
      return {
        heading: 'grid.sessionNotStarted',
        detail: noAnswer
          ? 'grid.notStartedNoAnswer'
          : drive
            ? 'grid.notStartedDriveMissing'
            : 'grid.notStartedFolderMissing',
        detailVars: { folder },
        action: 'grid.tryAgain',
        chooseFolder: 'movedFolder.choose',
      };
    }
    return {
      heading: 'grid.sessionNotStarted',
      // The picked-conversation refusal gets its OWN sentence: the generic hint
      // below explains a folder that moved, which is not what happened and
      // sends the reader looking in the wrong place (P2-E20-01, §5.33).
      detail: ended.pickRefused ? 'sessionHistory.openFailed' : 'grid.notStartedHint',
      action: 'grid.tryAgain',
    };
  }
  // A crash of a session started with the person's own Claude options names
  // them, and the one Claude Code refused when it said (issue 1651). Where
  // to take it out is said too, with a button there when it is the setting.
  if (ended.crashed && ended.refusedExtraArg) {
    return {
      heading: 'grid.sessionEnded',
      detail: ended.refusedExtraArgDropped ? 'grid.exitRefusedExtraArgDropped' : 'grid.exitRefusedExtraArg',
      detailVars: { code: ended.code, option: ended.refusedExtraArg },
      action: 'grid.restart',
      ...(ended.refusedExtraArgDropped ? {} : { aiSettings: 'grid.openAiSettings' }),
    };
  }
  if (ended.crashed && ended.extraArgs?.length) {
    return {
      heading: 'grid.sessionEnded',
      detail: 'grid.exitExtraArgs',
      detailVars: { code: ended.code, options: ended.extraArgs.join('  ') },
      action: 'grid.restart',
      aiSettings: 'grid.openAiSettings',
    };
  }
  return {
    heading: 'grid.sessionEnded',
    detail: ended.crashed ? 'grid.exitCrashed' : 'grid.exitClean',
    detailVars: { code: ended.code },
    action: 'grid.restart',
  };
}

/**
 * The status pill an ENDED card's header wears (#606).
 *
 * Separate from `endedCopy` and not another field on it: that one is the
 * OVERLAY's words, it is asserted with `toEqual`, and a pill is a different
 * register — the overlay explains, the pill names the state in one word, the
 * way every other header does.
 *
 * WHICH ARM ACTUALLY REACHES THIS, and it is narrower than the type suggests:
 * a session that RAN and then died keeps `live` (`onExited` sets `ended` and
 * deliberately does not clear the record — see the comment there), so a crashed
 * card renders through the LIVE arm, which has always had a header and takes
 * `status` for its pill. The headerless arm this exists for is the one where
 * `live` is null and `ended` is not, and today that is `never-started` alone.
 * The `exited` answers below are therefore the total function's honest ones
 * rather than a claim about pixels: they are here so that routing the live
 * header through this — the obvious next step if anyone wants ONE pill rule for
 * dead cards - is a one-line change and not a decision to re-take.
 *
 * The word comes out of the SAME vocabulary the rail rows, the urgency lamps
 * and the collapsed rows read (`presentStatus`), so a dead card cannot look
 * like one state here and another one in the list beside it:
 *
 *   • a session that ran and CRASHED  → `crashed`, the ramp's alarm position;
 *   • a session that closed cleanly   → **ended**, on the neutral position.
 *     It said `done` until #1351, when `done` became "waiting" — the word for
 *     a finished turn whose next prompt is yours — and a session whose process
 *     has ENDED is not waiting for a prompt: it has to be started again;
 *   • a session that NEVER STARTED    → the neutral `idle` position, with its
 *     own word. It is not "idle" — nothing is sitting there waiting — but the
 *     ramp has no seventh colour and inventing one would paint a hue the
 *     contrast tests never measured (#221). The colour says "nothing is
 *     happening"; the word says which nothing.
 */
export function endedPill(ended: CardEnded): { status: string; labelKey: string } {
  if (ended.kind === 'never-started') return { status: 'idle', labelKey: ended.asleep ? 'status.asleep' : 'status.notStarted' };
  return ended.crashed
    ? { status: 'crashed', labelKey: 'status.crashed' }
    : { status: 'idle', labelKey: 'status.ended' };
}

/**
 * The pill a LIVE card's header wears — its status, unless its process has
 * exited (#1362).
 *
 * THE SAME RULE `sessions:cards` follows (`cardStatusOf` in `shared/sessions`),
 * so the header cannot say one thing while the tab, the row and the pill say
 * another: once the process has exited, the session is **ended** unless the
 * state machine called it `crashed`.
 *
 * That is narrower than the exit's own `crashed` flag on purpose. The flag is
 * "nonzero and nobody asked for it"; the state machine also calls an exit that
 * comes AFTER a finished turn a wind-down (`transition`: from `done`, any exit
 * stays `done`). This used to follow the flag, so that case — a finished
 * session whose CLI then went away with a nonzero code — wore the "waiting" of
 * its leftover `done`. The overlay under it still reports the real code
 * ("Exited unexpectedly (code N)"); the pill names the state.
 */
export function headerPillFor(
  ended: CardEnded | null,
  shownStatus: string,
  stoppedBy?: TurnStopper
): { status: string; labelKey: string } {
  if (ended?.kind === 'exited' && shownStatus !== 'crashed') {
    return endedPill({ kind: 'exited', code: ended.code, crashed: false });
  }
  // A turn that was STOPPED rather than finished (issue 1706) says who
  // stopped it, in the waiting colour: it is still the user's move. Only while
  // it is shown as `done` — a dismissed card is calm, and says nothing.
  if (shownStatus === 'done' && stoppedBy) {
    return { status: shownStatus, labelKey: `status.stoppedBy.${stoppedBy}` };
  }
  return { status: shownStatus, labelKey: `status.${shownStatus}` };
}

/**
 * What the card's live region should be SAYING right now — the keys, not the
 * words (#358).
 *
 * Both card overlays were silent to a screen reader: they arrive as plain divs
 * with no live region, so a user who is not sitting on the card learns nothing
 * when a session dies, refuses to start, or suspends. #355 made that worse by
 * making the two ended messages worth distinguishing.
 *
 * This exists as an exported pure function for the same reason `endedCopy` does:
 * the overlay needs a live dockview and is unreachable in unit-land, and the
 * part worth pinning is the DECISION — which overlay is on screen, and therefore
 * what the region must not contradict. It mirrors the render's branch order
 * exactly (live→ended over the panel, else suspended, else ended), because a
 * region that announces the suspended copy while the ended panel is drawn is a
 * worse bug than saying nothing.
 *
 * `null` for the "Resuming…" state deliberately: that is the card's ordinary
 * boot, not an event, and it is already gone by the time a polite region would
 * get to it.
 */
export function overlaySaid(card: {
  live: boolean;
  suspended: boolean;
  ended: CardEnded | null;
  /** a project's PM: its card says that the PM is closed (issue 2380) */
  pm?: boolean;
}): { heading: string; detail: string; detailVars?: Record<string, unknown> } | null {
  // an ended session's panel wins while the card is live (it is drawn OVER the
  // views); once it is not, `suspended` is the branch that renders
  if (card.ended && (card.live || !card.suspended)) {
    const { heading, detail, detailVars } = endedCopy(card.ended);
    return { heading, detail, detailVars };
  }
  if (!card.live && card.suspended) {
    return card.pm ? { heading: 'pm.closed.title', detail: 'pm.closed.body' } : { heading: 'grid.suspended', detail: 'grid.suspendedHint' };
  }
  return null;
}

/** the card's "⋯" menu: over the dock's splitter bars, under its drag overlays
 *  (999). See the note at the menu's click-away layer. */
const CARD_MENU_Z = 101;

/**
 * Card id -> the conversation a Fork from that card's TAB would continue
 * (#1281). Published by the card while its ⋯ menu would show Fork (the
 * experiment on, and a native conversation id to fork from), and only then:
 * the tab cannot see the card's live session, and offering Fork where the
 * ⋯ menu does not would be two answers to one question.
 */
const forkSources = new Map<string, string>();
function forkSourceOf(cardId: string): string | undefined {
  return forkSources.get(cardId);
}

export function IdentityTab(props: IDockviewPanelProps<CardParams>): React.JSX.Element {
  const { t } = useTranslation();
  const cardId = props.params?.cardId;
  // What the TAB calls the session, on screen and in its close confirmation
  // (#264) — the store's copy first, exactly as the card header does it.
  // dockview is told a CARD's title once, at `addPanel`, so `props.api.title` is
  // the name that tab was born with: a rename from the rail reaches the record,
  // the rail and the header, and stops at this strip.
  //
  // A DERIVED tab (diff) carries no cardId, so the store has no answer for it
  // and its dockview title still wins — which is right: nobody renames a diff.
  const storeTitle = React.useSyncExternalStore(subscribeStore, () =>
    sessionStore.getCardTitle(cardId)
  );
  // A DOCUMENT's does change: a link followed in it, or its file renamed (issue
  // 2095). dockview tells its listeners and does not draw the tab again.
  const [, retitled] = React.useReducer((n: number) => n + 1, 0);
  const tabApi = props.api;
  React.useEffect(() => {
    const d = tabApi.onDidTitleChange?.(retitled);
    return () => d?.dispose();
  }, [tabApi]);
  const title = cardHeaderTitle(
    storeTitle,
    props.api.title || props.params?.title,
    props.params?.folder
  );
  // ...and the rest of the identity, from the same place (#312). `IdentityChip`
  // has rendered an accent dot since it was written, and this — the only site
  // in src/ — did not pass the accent, so every card tab painted the
  // same grey dot while the header below it drew the card's real accent. §5.11:
  // one identity, rendered IDENTICALLY everywhere it appears.
  //
  // A STORE read, not a `CardParams` field: params are frozen into the dockview
  // layout blob at `addPanel` and survive restarts, so an accent threaded
  // through them would be a second copy that a re-assignment could not reach —
  // the exact bug `storeTitle` above exists to undo. The store's copy comes from
  // `sessions:cards`, whose `accent` is `record.identity.accentColor`: the same
  // field, from the same record, that the header's border reads.
  const accent = React.useSyncExternalStore(subscribeStore, () =>
    sessionStore.getCardAccent(cardId)
  );
  // Which AI, and what it is doing (#1293): the AI's icon in a status ring
  // stands where the accent dot was. Store reads, for the reason above, and
  // the SAME three facts the rail row paints from — provider, status, and
  // whether this card is one of the N that need you.
  const providerId = React.useSyncExternalStore(subscribeStore, () =>
    sessionStore.getCardProvider(cardId)
  );
  // AN EDITOR TAB WEARS ITS SESSION'S COLOUR (E43 step 2, §5.24): a stripe along
  // its top, so two sessions' files in one group stay apart. The session is the
  // one the file was opened from (`params.sessionId`, which holds a CARD id: see
  // `openDocumentPanel`). Grey once that session has closed: its colour can be
  // the next session's.
  const editorTab = isDocumentPanelId(props.api.id ?? '');
  const unsaved = React.useSyncExternalStore(subscribeBuffers, () => isUnsaved(props.api.id));
  const ownerId =
    (editorTab && (props.params as { sessionId?: string | null } | undefined)?.sessionId) || undefined;
  const ownerAccent = React.useSyncExternalStore(subscribeStore, () =>
    sessionStore.getCardAccent(ownerId)
  );
  const ownerName = React.useSyncExternalStore(subscribeStore, () => sessionStore.getCardTitle(ownerId));
  const lastOwnerName = React.useRef(ownerName);
  if (ownerName) lastOwnerName.current = ownerName;
  const storeStatus = React.useSyncExternalStore(subscribeStore, () =>
    sessionStore.getCardStatus(cardId)
  );
  // as SHOWN: a held question is "question", not "approval" (#1351)
  const cardStatus = useShownStatus(cardId, storeStatus);
  const call = React.useSyncExternalStore(subscribeStore, () =>
    cardId ? sessionStore.getCalls().get(cardId) : undefined
  );
  // WAITING ON YOU, ON THE TAB (#1351): the same rule the row and the pill
  // read, so a session cannot be waiting in the list and calm on its tab. It
  // is said in a WORD since #1405, not a fill: a gold wash on every waiting
  // tab hid which one was open (dockview-tokens.css has the whole story).
  const wait = cardId ? waitPaint(cardStatus, attentionPaint(cardStatus, call)) : undefined;
  // the word: the state's, for a waiting session; "working" quietly while it
  // works, as the list says it; "ended" quietly once its process has gone
  // (#1362); nothing for a calm one, which keeps a calm tab the width it
  // always was. The rule is `tabWordFor`, unit-tested beside the row's.
  const tabWord = cardId ? tabWordFor(cardStatus, wait) : undefined;
  // WHAT THE ✕ ACTUALLY DOES, said in three strings rather than one (#543).
  //
  // Every tab in the app used to be titled "Close (ends the session)", which is
  // true of a session card and false of everything else this same component
  // draws a tab for: a `doc-` viewer closes no session, and neither does a
  // `diff-` Changes tab. #530 made the first one load-bearing — the ✕ is now
  // the ONLY way to close a document — but the second was always wrong, and the
  // rule below fixes the sentence rather than one instance of it.
  //
  // The condition is the one the click handler already branches on: `cardId` is
  // exactly "closing this ends a session", which is why it is also what decides
  // whether we confirm. A tab with no card is then a document or a derived
  // panel, told apart by the id prefix — `isDocumentPanelId`, the same
  // authority commands use.
  //
  // `?? ''` because a unit fake may hand this component a panel api with no id;
  // dockview always sets one.
  const closeLabelKey = cardId
    ? 'grid.closeTab'
    : editorTab
      ? 'grid.closeDocumentTab'
      : 'grid.closeDerivedTab';
  /**
   * Close this tab. ONE ROUTINE, TWO TRIGGERS (#619): the ✕ and a
   * middle-click both come here.
   *
   * For a session card this ends the session AND forgets the record
   * (onDidRemovePanel -> closeCard), so it CONFIRMS first (Dan 2026-07-22),
   * whichever way it was asked for; derived tabs (a diff, a document) just
   * close.
   *
   * The question is the grid's `askToClose` (#1728), the same one the
   * Sessions list's ✕ asks: the plain confirm, or the offer to remove a
   * worktree this was the last session in. Its answer can come later (a
   * dialog), by which time the tab may have gone another way.
   */
  const closeThisTab = (): void => {
    if (cardId) {
      // asked in the window this tab is IN (#1214): its own, when popped out
      const loc = props.api.location;
      const tabWindow = loc?.type === 'popout' ? loc.getWindow() : undefined;
      const ask = actions?.askToClose;
      if (ask) {
        const panelId = props.api.id;
        ask(cardId, title, tabWindow, () => {
          // gone already (closed another way while the dialog was up): nothing to do
          const dock = props.containerApi as Partial<Pick<typeof props.containerApi, 'getPanel'>> | undefined;
          if (!panelId || !dock?.getPanel || dock.getPanel(panelId)) props.api.close();
        });
        return;
      }
      if (!nativeConfirm(t('grid.closeConfirm', { title }) + unreadLost(t, [cardId]), tabWindow)) return;
    }
    closeEditors([props.api.id ?? ''], () => props.api.close());
  };
  /** Close editor tabs, once any unsaved text in them has been asked about (E43 step 5). */
  const closeEditors = (ids: readonly string[], close: () => void): void => {
    const loc = props.api.location;
    beforeLosing(ids, loc?.type === 'popout' ? loc.getWindow() : undefined, close);
  };
  // ── THE TAB'S RIGHT-CLICK MENU (#1281) ────────────────────────────────────
  //
  // A session's tab had no menu at all: dockview only draws one when a
  // context-menu module is registered, nothing here registers one, and the
  // Electron fallback offers Cut/Copy/Paste on text boxes only. The menu is
  // the SAME one the rail row and the strip pill show — `sessionTabMenuItems`
  // is `sessionMenuItems` plus what is about the tab — so the three cannot
  // drift. A document or diff tab gets the short one: no session items.
  const actions = React.useContext(SessionMenuActionsContext);
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const [menu, setMenu] = React.useState<{ x: number; y: number; doc: Document } | null>(null);
  const [renaming, setRenaming] = React.useState(false);
  // NOT in the list of tabs that did not fit, for middle-click's reason: that
  // drop-down shuts on `click` only, so a menu opened from one of its rows
  // would act on a tab and leave the row behind
  const inOverflowList = (props as { tabLocation?: string }).tabLocation === 'headerOverflow';
  /** dockview's own tab element: what holds focus, and what Shift+F10 fires at */
  const tabEl = (): HTMLElement | null =>
    (rootRef.current?.closest?.('.dv-tab') as HTMLElement | null) ?? rootRef.current;
  /**
   * Hand the keyboard back to the tab — but only if nothing else has taken it
   * by then. An item that opened something (the Changes tab) or a click away
   * from the rename box put focus where the user wanted it; an item that just
   * did its work leaves it on nothing, which for a keyboard user is the top of
   * the document. Asked a beat later, once that has settled.
   */
  const backIfLost = (): void => {
    setTimeout(() => {
      const el = tabEl();
      const active = el?.ownerDocument.activeElement;
      if (el && (!active || active === el.ownerDocument.body)) el.focus();
    }, 0);
  };
  // THE TAB MOVES BETWEEN DOCUMENTS without this component remounting: a
  // pop-out (or a drag into another group) hands the same rendered part to a
  // new dockview tab, in a new window's document. So where the listeners sit
  // is worked out again whenever the panel changes group or window.
  const [placedAt, setPlacedAt] = React.useState(0);
  React.useEffect(() => {
    const api = props.api as Partial<Pick<typeof props.api, 'onDidLocationChange' | 'onDidGroupChange'>>;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // after dockview has finished moving the DOM, not while it is
    const again = (): void => {
      // a menu open while the tab moved belongs to where it WAS (and to a
      // window that may be gone)
      setMenu(null);
      clearTimeout(timer);
      timer = setTimeout(() => setPlacedAt((n) => n + 1), 0);
    };
    const subs = [api.onDidLocationChange?.(again), api.onDidGroupChange?.(again)];
    return () => {
      clearTimeout(timer);
      for (const s of subs) s?.dispose();
    };
  }, [props.api]);
  React.useEffect(() => {
    if (inOverflowList) return;
    const root = rootRef.current;
    if (!root) return;
    const open = (e: MouseEvent, anchor: HTMLElement): void => {
      // a text box owes its user the EDIT menu before it owes anyone ours (#526)
      if ((e.target as HTMLElement | null)?.closest?.('input, textarea')) return;
      e.preventDefault();
      e.stopPropagation();
      let x = e.clientX;
      let y = e.clientY;
      // the keyboard reports (0, 0): open under the tab, at its start edge,
      // the rail's rule (#526, #642) — not in the window's corner
      if (x === 0 && y === 0) {
        const box = anchor.getBoundingClientRect();
        x = directionOf(anchor) === 'rtl' ? box.right - 12 : box.left + 12;
        y = box.bottom;
      }
      // the menu is drawn in the document the tab is IN: a popped-out tab's
      // menu opens in its own window
      setMenu({ x, y, doc: anchor.ownerDocument });
    };
    // A RIGHT-CLICK lands on this box, wherever the tab is now.
    const onBox = (e: MouseEvent): void => open(e, tabEl() ?? root);
    // THE KEYBOARD'S MENU (Shift+F10, the ContextMenu key) is fired at what
    // has focus, and that is dockview's tab element ABOVE this box — so it is
    // heard at the document, and only for the tab this box is drawn in.
    // Duck-typed, never `instanceof`: a popout's nodes belong to another
    // window's classes.
    const onDoc = (e: MouseEvent): void => {
      const at = e.target as HTMLElement | null;
      if (!at || at.closest?.('.dv-tab') !== at || !at.contains?.(root)) return;
      open(e, at);
    };
    const doc = root.ownerDocument;
    root.addEventListener('contextmenu', onBox);
    doc.addEventListener('contextmenu', onDoc);
    return () => {
      root.removeEventListener('contextmenu', onBox);
      doc.removeEventListener('contextmenu', onDoc);
    };
  }, [inOverflowList, placedAt]);
  // stable, so the open menu's window listeners are not re-bound every render
  const closeMenu = React.useCallback((restoreFocus: boolean): void => {
    setMenu(null);
    if (restoreFocus) {
      const el = (rootRef.current?.closest?.('.dv-tab') as HTMLElement | null) ?? rootRef.current;
      el?.focus();
    }
  }, []);
  /** built when the menu is open, from what is true NOW */
  const menuItems = ((): RailGroupMenuItem[] => {
    if (!menu) return [];
    const api = props.api;
    // a unit fake may hand this component a panel api with no group/location
    const group = (api.group as DockviewApi['groups'][number] | undefined) ?? null;
    const loc = api.location as typeof api.location | undefined;
    const poppedOut = loc?.type === 'popout';
    const tabWindow = loc?.type === 'popout' ? loc.getWindow() : undefined;
    const others = group?.panels.filter((p) => p.id !== api.id) ?? [];
    const closeOthers = {
      can: others.length > 0,
      run: (): void => {
        // closing a session's tab ends it, so ONE question first when any of
        // the others is a session — asked in the window this tab is in (#1214)
        const cardIds = others
          .map((p) => (p.params as CardParams | undefined)?.cardId)
          .filter((id): id is string => !!id);
        const closeThem = (): string[] => {
          // answered later (a dialog): only the tabs still there are closed
          const dock = props.containerApi as Partial<Pick<typeof props.containerApi, 'getPanel'>> | undefined;
          const closed: string[] = [];
          for (const p of others) {
            if (dock?.getPanel && !dock.getPanel(p.id)) continue;
            const id = (p.params as CardParams | undefined)?.cardId;
            if (id) closed.push(id);
            p.api.close();
          }
          backIfLost();
          return closed;
        };
        if (cardIds.length === 0) {
          closeEditors(others.map((p) => p.id), closeThem);
          return;
        }
        const question = t('tabMenu.closeOthersConfirm', { count: others.length, sessions: cardIds.length });
        closeEditors(others.map((p) => p.id), () => {
          // the bulk question (#1746): this confirm, or the worktrees it would
          // leave empty, with the offer to remove them
          if (actions?.askToCloseMany) actions.askToCloseMany(cardIds, question, tabWindow, closeThem);
          else if (nativeConfirm(question, tabWindow)) closeThem();
        });
      },
    };
    const back = backIfLost;
    if (!cardId) {
      const id = api.id ?? '';
      // the tabs that already have a window of their own to go to
      const canPop = isDocumentPanelId(id) || isGitPanelId(id);
      return plainTabMenuItems(
        {
          close: closeThisTab,
          closeOthers,
          ...(canPop
            ? { popOut: { poppedOut, run: () => popOutDocumentPanel(props.containerApi, id) } }
            : {}),
        },
        t
      );
    }
    const state = sessionStore.getState();
    const rec = state.sessions.find((s) => s.id === cardId);
    const folder = props.params?.folder ?? rec?.folder;
    const forkFrom = forkSourceOf(cardId);
    const bridgeNow = window.switchboard as typeof window.switchboard | undefined;
    return sessionTabMenuItems(
      {
        // a card main has no record of yet is "not started" for the rules'
        // purpose (#687): renaming it is a write main declines
        session: {
          id: cardId,
          title,
          status: rec ? rec.status : 'not-started',
          providerId: rec?.providerId,
          conversation: rec?.conversation,
        },
        pinned: sessionStore.isPinned(cardId),
        ...(tabWindow ? { view: tabWindow } : {}),
        // ...or a "waiting" to dismiss: the same action since #1413
        // ...and a crash, a loop or a returned review (issue 2334)
        finished: canMarkSeen(cardId),
      },
      {
        diff: () => {
          actions?.diff(rec ?? { id: cardId, title, folder });
          back();
        },
        rename: () => setRenaming(true),
        pin: () => {
          actions?.togglePin(cardId);
          back();
        },
        close: closeThisTab,
        seen: () => {
          dismissWaiting(cardId);
          back();
        },
        back: () => tabEl()?.focus(),
        // the TAB's window, as Copy folder path below: a popped-out tab's
        // document is the focused one, and the only one allowed to write
        copy: (text) => {
          copyText(menu.doc.defaultView ?? window, text);
          back();
        },
      },
      {
        // A FRESH session in the same folder, beside this
        // one — `addSessionCardTo` without `forkFrom`, through the naming
        // dialog every human start goes through (#1282)
        duplicate: folder
          ? () =>
              void actions?.askName?.(folder, {
                into: group,
                // starts at ask, not at Settings' new-session mode (#1804)
                duplicate: true,
              })
          : undefined,
        // exactly the ⋯ menu's Fork, offered exactly when it offers it
        fork:
          forkFrom && folder
            ? () =>
                void addSessionCardTo(props.containerApi, folder, {
                  into: poppedOut ? group : null,
                  forkFrom: { sourceSessionId: forkFrom, sourceFolder: folder },
                })
            : undefined,
        popOut: { poppedOut, run: () => popOutCardPanel(props.containerApi, cardId) },
        copyPath: folder
          ? () => {
              // the TAB's window: Chromium refuses a clipboard write from a
              // document that does not have focus, and a popped-out tab's does
              copyText(menu.doc.defaultView ?? window, folder);
              back();
            }
          : undefined,
        reveal: folder
          ? {
              platform: bridgeNow?.platform,
              run: () => {
                void bridgeNow?.files?.reveal?.(folder);
                back();
              },
            }
          : undefined,
        closeOthers,
      },
      t
    );
  })();
  return (
    <>
    {/* `--tab-wash` rides on THIS element because a custom property only flows
        down: `.dv-tab` is dockview's, above us, and cannot read a value set here.
        So the open tab's wash is painted by this box (dockview-tokens.css, #905)
        and dockview's own padding moves onto it: 16 = its 0.5rem plus the 8 this
        box always had, so a tab is exactly as wide as before. */}
    <div
      ref={rootRef}
      className="identity-tab"
      // a SESSION's tab shows its last prompt on hover (#631); a document or
      // diff tab has no card and so no attribute
      data-last-prompt-for={cardId}
      // MIDDLE-CLICK CLOSES (#619), as it does in every browser and editor.
      //
      // `auxclick`, not `mousedown`: Chromium sends it for the middle button
      // on RELEASE, and only when press and release were both over the tab.
      // So pressing the wheel and dragging off cancels, and a press that
      // started somewhere else and ended here does nothing.
      onAuxClick={(e) => {
        if (e.button !== 1) return; // the right button is the context menu
        // NOT in the list of tabs that did not fit (found in review). Dockview
        // draws this same component in each row of that drop-down and shuts the
        // drop-down on `click` only, so a middle-click there would close the
        // tab and leave its row behind, pointing at nothing. Pick the row, then
        // close the tab; or use its ✕.
        if ((props as { tabLocation?: string }).tabLocation === 'headerOverflow') return;
        e.preventDefault(); // no paste-on-middle-click on Linux
        e.stopPropagation();
        closeThisTab();
      }}
      // the middle press itself: without this Windows starts its autoscroll
      // (the round four-way cursor) under a tab that is about to close. The
      // left button is left alone: it is dockview's tab drag.
      onMouseDown={(e) => {
        if (e.button === 1) e.preventDefault();
      }}
      // which of the three waiting states, if any — what a spec asks. Nothing
      // paints from it since #1405: the word below says it.
      data-wait-state={wait?.state}
      data-editor-stripe={ownerId ? '' : undefined}
      // the stripe in words, for a reader who cannot tell the colours apart
      title={
        ownerId && lastOwnerName.current
          ? t(ownerName ? 'document.openedFromLabel' : 'document.openedFromClosedLabel', { name: lastOwnerName.current })
          : undefined
      }
      style={
        {
          '--tab-wash': identityWash(accent),
          ...(ownerId ? { '--tab-stripe': ownerAccent ?? 'var(--faint)' } : {}),
          paddingInline: 16,
          display: 'flex',
          alignItems: 'center',
          gap: 4,
          blockSize: '100%',
        } as React.CSSProperties
      }
    >
      {renaming && cardId ? (
        // RENAME, IN THE TAB (#1281): the strip's box, framed for a tab so the
        // tab bar keeps its height. Its presses and keys stop HERE: below this
        // is dockview's tab, whose pointerdown activates the panel (taking
        // focus out of the field, which ends the edit) and whose mousedown
        // starts a tab drag.
        <span
          data-tab-rename={cardId}
          onPointerDown={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          // a middle-click in the field is a paste, not the tab's close
          onAuxClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
        >
          <StripRenameBox
            compact
            target={cardId}
            label={t('strip.renameSessionLabel', { name: title })}
            initial={title}
            onRename={(name) => actions?.rename(cardId, name)}
            onEnd={() => {
              setRenaming(false);
              // Enter and Esc leave the keyboard on nothing; a click away
              // put it somewhere, and that is not ours to take back
              backIfLost();
            }}
          />
        </span>
      ) : (
        <>
      {/* an undefined accent is passed through as undefined on purpose: the
          chip's own fallback (the grey dot) stays the behaviour for a derived
          tab and for a card the store has not answered for yet. */}
      <IdentityChip
        title={title}
        accent={accent}
        compact
        // a session's tab only: a document or a diff has no AI and no status.
        // It SPINS while the session works (#1279, folded into #1351): it stood
        // still until then, the one surface whose ring did not move, so the tab
        // you were looking at was the one place that could not say "busy".
        mark={
          cardId ? (
            <AiBadge
              providerId={providerId}
              status={cardStatus}
              call={call}
              // the tab's name stays the session's name (see the prop)
              decorative
              // the session's colour, which the dot this replaced carried (#1319)
              accent={accent}
            />
          ) : editorTab ? (
            // the file's type symbol, the one the Explorer draws (§5.37, #2087)
            <span data-testid="editor-tab-symbol" aria-hidden style={{ display: 'inline-flex', flexShrink: 0 }}>
              <FileSymbol name={title} />
            </span>
          ) : undefined
        }
      />
      {/* unsaved changes (E43 step 5): in the tab's name for a screen reader too */}
      {unsaved && (
        <span
          className="editor-tab-dirty"
          data-testid="editor-tab-dirty"
          role="img"
          aria-label={t('document.unsaved.dot')}
          title={t('document.unsaved.dot')}
        />
      )}
      {/* Remote Control is on (#1782): the phone, on the tab as everywhere */}
      {cardId && <RemoteControlBadge cardId={cardId} />}
      {/* No allow-all mark here: #1434 put a ✓✓ on the tab, and Dan removed it
          (#1462) — the mode chip under the prompt box is where that is said. */}
      {tabWord && tabWord.state === 'waiting' && cardId ? (
        // WAITING IS A BUTTON (#1413): a click dismisses it, here and on every
        // other surface, and the click still selects the tab (nothing here
        // stops the press dockview selects on). Named for what it does, and
        // reachable by keyboard; the tab's own name is still the session's.
        // Same look and box as the word below: the stylesheet's field, and
        // nothing a button adds of its own.
        <button
          type="button"
          data-tab-state={tabWord.state}
          data-dismiss-waiting="tab"
          aria-label={t('rail.dismissWaiting', { name: title })}
          title={t('rail.dismissWaitingHint')}
          onClick={() => dismissWaiting(cardId)}
          style={{
            flexShrink: 0,
            marginInlineStart: 2,
            marginBlock: 0,
            marginInlineEnd: 0,
            border: 'none',
            fontFamily: 'var(--font-ui)',
            fontSize: 9.5,
            lineHeight: 1,
            fontWeight: 700,
            color: tabWord.ink ?? 'inherit',
            whiteSpace: 'nowrap',
            cursor: 'pointer',
          }}
        >
          {t(tabWord.key)}
        </button>
      ) : tabWord && (
        // The state in a word, after the name (#1351) — never colour alone, and
        // since #1405 the ONLY place a tab says it is waiting. Its `--panel2`
        // field is the stylesheet's (`.identity-tab [data-tab-state]`).
        // `aria-hidden` for the reason the badge is decorative here: dockview's
        // `role="tab"` takes its name from its content, and the tab's name is
        // the session's. The card header's pill and the rail row say the state
        // to a screen reader.
        <span
          aria-hidden
          data-tab-state={tabWord.state}
          style={{
            flexShrink: 0,
            marginInlineStart: 2,
            fontFamily: 'var(--font-ui)',
            fontSize: 9.5,
            lineHeight: 1,
            fontWeight: tabWord.ink ? 700 : 500,
            color: tabWord.ink ?? 'inherit',
            whiteSpace: 'nowrap',
          }}
        >
          {t(tabWord.key)}
        </span>
      )}
        </>
      )}
      <button
        onClick={(e) => {
          e.stopPropagation();
          closeThisTab();
        }}
        onMouseDown={(e) => {
          e.stopPropagation(); // don't start a tab drag
          if (e.button === 1) e.preventDefault(); // see the tab's own handler
        }}
        title={t(closeLabelKey)}
        style={{
          background: 'transparent',
          border: 'none',
          // the tab's own ink (#905): `--faint` on the open tab's wash measured
          // 1.58:1 on nordic — a control nobody could find
          color: 'inherit',
          cursor: 'pointer',
          fontSize: 10,
          lineHeight: 1,
          padding: '0 3px 6px',
          borderRadius: 3,
          // pushed up-and-right, away from the click path to the tab itself
          marginInlineStart: 14,
          alignSelf: 'flex-start',
        }}
      >
        {t('grid.closeTabIcon')}
      </button>
    </div>
    {menu &&
      menuItems.length > 0 &&
      // in the tab's OWN document (a popout is a second document, not a
      // second renderer), and outside the tab's box so nothing pressed in the
      // menu reaches the tab's middle-click or dockview's drag
      createPortal(
        <RailGroupMenu
          testId="tab-menu"
          x={menu.x}
          y={menu.y}
          label={t('rail.menuLabel', { title })}
          items={menuItems}
          onClose={closeMenu}
        />,
        menu.doc.body
      )}
    </>
  );
}

/**
 * The cards whose session ended or never started, by card id. The card draws it
 * from its own state; this is for the card that is taken down with its
 * workspace and built again when that comes back (issue 2252). Hiding a card and
 * bringing it back starts its session, as it always has.
 */
const endedCards = new Map<string, CardEnded>();

const endedBy = (e: SessionExitWire): CardEnded => ({
  kind: 'exited',
  code: e.code,
  crashed: e.crashed,
  // issue 1651: a session started with the person's own options says so
  ...(e.extraArgs?.length ? { extraArgs: e.extraArgs } : {}),
  ...(e.refusedExtraArg ? { refusedExtraArg: e.refusedExtraArg } : {}),
  ...(e.refusedExtraArgDropped ? { refusedExtraArgDropped: true } : {}),
});

type StartRequest = Parameters<typeof window.switchboard.sessions.create>[0];

/**
 * What a card's start asks main for, from what the card was made with. One
 * answer for a card that starts itself and for one that is started while its
 * project is not on screen (issue 2252).
 */
function startOf(params: CardParams, title: string): StartRequest {
  return {
    cardId: params.cardId,
    folder: params.folder,
    title,
    // A NEW card starts at the mode Settings ▸ Sessions chose when it was made
    // (#1804), stamped into its params; every other card at ask. Main keeps a
    // card's own autonomy across resumes and a dispatched session's template
    // autonomy (`prior ?? template ?? this`), so this is only ever the
    // brand-new card's answer. The `autonomy` key the removed title-bar chip
    // wrote to the ui blob (#1434) is deliberately not read.
    autonomy: newSessionModeOf(params.startMode),
    // The conversation this card was opened ON, when it came from the
    // history picker (P2-E20-01). Absent for every ordinary card, which is
    // the byte-identical pre-E20 start.
    resumeConversationId: params.resumeConversationId,
    // where that conversation is filed, when its own folder is gone (#1643)
    ...(params.filedUnder ? { filedUnder: params.filedUnder } : {}),
    // ⚠️ A PRE-EXISTING BUG, FIXED HERE (found while building #948).
    //
    // `forkFrom` has been written into this card's params since #801 — the ⋯
    // menu's Fork entry sets it — and this call never forwarded it. So every
    // "fork this conversation" since that item landed has started an ORDINARY
    // session in the same folder: the card appeared, it worked, and it carried
    // none of the history the gesture exists for. Main's whole fork path
    // (`planSessionStart`'s `requestedFork`, `plan.forkUnavailable`, the
    // source-transcript replay) was unreachable from the UI.
    //
    // It is fixed here rather than filed because #948 needs the identical
    // forwarding one field along for its `full` context policy, and shipping
    // the new one beside a broken copy of the same line would be one rule with
    // two answers.
    forkFrom: params.forkFrom,
    // §5.15's dispatch (P2-E13-03). Opaque, single-use, and fail-open when it
    // no longer resolves — see `CardParams.dispatchId`.
    dispatchId: params.dispatchId,
    // #1400: what it was dispatched as, for main's refusal after a relaunch
    ...(params.dispatchedAs ? { dispatchedAs: params.dispatchedAs } : {}),
    ...(params.startId ? { startId: params.startId } : {}),
    ...(params.claudeExtraArgs ? { claudeExtraArgs: params.claudeExtraArgs } : {}),
  };
}

function SessionCardPanel(props: IDockviewPanelProps<CardParams>): React.JSX.Element {
  const { t } = useTranslation();
  const [visible, setVisible] = React.useState<boolean>(props.api.isVisible);
  const [live, setLive] = React.useState<Live | null>(null);
  // Why this card has no session: it ended, or it never started (#355). Named
  // `ended` and not `exited` because the second case did not exit.
  // (a card that comes back with its workspace says what it said: it ended, and
  // coming to look at it is not a Restart, issue 2252)
  const [ended, setEnded] = React.useState<CardEnded | null>(
    () => endedCards.get(props.params?.cardId ?? '') ?? null
  );
  React.useEffect(() => {
    const id = props.params?.cardId;
    if (!id) return;
    if (ended) endedCards.set(id, ended);
    else endedCards.delete(id);
  }, [ended, props.params?.cardId]);
  const [usage, setUsage] = React.useState<{
    usage: Usage;
    model?: string;
    /** the provider's price, from main; absent = no price (#1288) */
    estimateUsd?: number;
    cliCost?: CliCost;
  } | null>(null);
  const [binding, setBinding] = React.useState<{
    binding: BindingState;
    bindingDiag: BindingDiagnostics | null;
  } | null>(null);
  const [plan, setPlan] = React.useState<{ total: number; completed: number; inProgress: number } | null>(null);
  const [taskLabel, setTaskLabel] = React.useState<string>('');
  /**
   * How many lines that label may take (#877).
   *
   * Through the STORE rather than as a panel param: dockview fixes a panel's
   * params when it is created, so a preference the owner can change while cards
   * are open could never reach an existing card that way. `LABEL_LINES` is the
   * shared table, so this and the rail cannot disagree about what "full" means.
   */
  const labelLines = React.useSyncExternalStore(subscribeStore, () =>
    LABEL_LINES[sessionStore.getTaskLabelSize()]
  );
  const [editingLabel, setEditingLabel] = React.useState(false);
  // which view tab the keyboard is on, when it is not the selected one (#197).
  // `null` = focus is outside the strip, so the roving stop sits on the
  // selection again.
  const [tabFocus, setTabFocus] = React.useState<string | null>(null);
  const [status, setStatus] = React.useState<SessionStatus>('starting');
  // who stopped the last turn, when one was stopped (issue 1706)
  const [stoppedBy, setStoppedBy] = React.useState<TurnStopper | undefined>(undefined);
  // The session-history picker, open over THIS card (P2-E20-01, §5.33).
  // Component-local because it is a gesture rather than presentation state:
  // nothing outside this card opens it, and a card that unmounts while it is up
  // has taken the surface it was anchored to with it.
  const [historyOpen, setHistoryOpen] = React.useState(false);
  // why the last pick from this card's history did not happen (#1090)
  const [historyNotice, setHistoryNotice] = React.useState<string | undefined>(undefined);
  // A pick that needs a yes (#1127): this card's session is in the middle of
  // something, and opening the conversation here would stop it. Holds the pick
  // being asked about, so "yes" opens THAT one whatever is highlighted by then.
  const [historyStop, setHistoryStop] = React.useState<{
    conversationId: string;
    busy: SwitchBusyState;
    /** what the list called it, so the question names what it is about */
    description?: string;
  } | null>(null);
  // Is the picker open RIGHT NOW? Read by an answer that arrives late: a
  // question about a pick from a picker the user has since closed must not be
  // waiting for them the next time they open it.
  const historyOpenNow = React.useRef(false);
  historyOpenNow.current = historyOpen;
  // A pick whose folder is GONE (#1643): asked where to reopen it, in the
  // dialog, before any card is made — a card in a missing folder cannot start.
  const [historyGone, setHistoryGone] = React.useState<HistoryPick | null>(null);
  // the folder picker for it is open: a second press must not open a second
  const choosingGone = React.useRef(false);
  // (`openHere`, below the refs it uses, is what a pick and a "yes" both call.)
  // A pick main has not answered yet. A second pick in that gap is dropped:
  // the busy check would pass it (the old session is already gone) and its
  // re-arm could race the start the first one caused.
  const pickPending = React.useRef(false);
  // The live session a pick is switching AWAY from. Main ends it before this
  // component has let go of it, so its exit arrives while `live` still names
  // it — and must not be read as "the session died".
  const switchingFrom = React.useRef<string | null>(null);
  /**
   * Open a past conversation IN THIS CARD — what a pick from its history does,
   * and what the "stop it and open that conversation" answer does (#1127).
   *
   * The dialog STAYS OPEN until main answers: a refusal changes nothing about
   * the session, and the dialog is where the reason can be said next to the
   * list it is about. `busy` is not a refusal any more but a QUESTION — main
   * says what the session is in the middle of and the dialog asks; only that
   * question's "yes" calls this with `stopFirst`.
   */
  const openHere = (conversationId: string, stopFirst: boolean, description?: string): void => {
    if (!cardId || pickPending.current) return;
    pickPending.current = true;
    switchingFrom.current = live?.id ?? null;
    setHistoryNotice(undefined);
    const settle = (answer: SwitchConversationResult | null | undefined): void => {
      const next = afterSwitchAnswer(answer, stopFirst);
      pickPending.current = false;
      if (next.kind !== 'rearm') switchingFrom.current = null;
      switch (next.kind) {
        case 'ask':
          // only into a picker that is still open — see `historyOpenNow`
          if (historyOpenNow.current) setHistoryStop({ conversationId, busy: next.busy, description });
          return;
        case 'notice':
          setHistoryNotice(t(switchRefusalKey(next.reason)));
          return;
        case 'close':
          setHistoryOpen(false);
          return;
        case 'rearm':
          setHistoryOpen(false);
          // MAIN ALREADY ENDED THE OLD SESSION, so this is the renderer's half
          // of a restart and nothing more: let go of the old binding and re-arm
          // the lazy spawn, which resumes the picked conversation as the card's
          // own. Not `restartSelf` — its `dropLive` would be a second kill sent
          // after the fact, with nothing left for it to end but whatever starts
          // next.
          sessionStore.forgetCardLiveIds(cardId);
          setEnded(null);
          setLive(null);
          spawning.current = false;
          return;
      }
    };
    void window.switchboard.sessions
      .switchConversation(cardId, conversationId, stopFirst ? { stopFirst: true } : {})
      .then((answer) => settle(answered(answer)))
      .catch(() => settle(null));
  };
  /** what the overlay's "Switch back to …" was refused with, if it was (#1294) */
  const [switchBackNotice, setSwitchBackNotice] = React.useState<string | null>(null);
  /**
   * Switch THIS card to another AI (E40 item 11, #1294) — `openHere`'s twin.
   *
   * Main decides and answers; this only does the renderer's half of the
   * restart on `rearm`, exactly as a history pick does, and the start that
   * follows resumes the target's own conversation or starts fresh on it.
   * `ask` is handed back to the menu, which puts the question in place.
   */
  const switchAiHere = async (providerId: string, stopFirst: boolean): Promise<SwitchAiNext> => {
    if (!cardId) return { kind: 'notice', key: 'aiSwitch.refusedFailed' };
    // a switch or a pick already on the wire: this one is a no-op, not a failure
    if (pickPending.current) return { kind: 'close' };
    pickPending.current = true;
    setSwitchBackNotice(null);
    switchingFrom.current = live?.id ?? null;
    let next: SwitchAiNext;
    try {
      const answer = answered(
        await window.switchboard.sessions.switchAi(cardId, providerId, stopFirst ? { stopFirst: true } : {})
      );
      next = afterSwitchAiAnswer(answer, stopFirst);
      // what was said of the AI it was on is over
      if (next.kind === 'rearm') sayOfWorker(cardId, answer?.ok && answer.limitGone ? { kind: 'limit-gone', ai: providerId } : null);
    } catch {
      next = { kind: 'notice', key: 'aiSwitch.refusedFailed' };
    }
    pickPending.current = false;
    if (next.kind !== 'rearm') {
      switchingFrom.current = null;
      return next;
    }
    sessionStore.forgetCardLiveIds(cardId);
    setEnded(null);
    setLive(null);
    spawning.current = false;
    return next;
  };

  const cardId = props.params?.cardId;
  // §5.5's "Hand this session's context to…" picker (#851), open over THIS
  // card. In a module store rather than component state because the palette
  // command opens it too, from outside the card; see `lib/context-handoff.ts`.
  const handoffOpen = useHandoffPickerOpen(cardId);
  // Waiting for a start slot after a relaunch (issue 2040): the restored
  // layout's cards start a few at a time, and this one has not had its turn.
  const waitingToStart = React.useSyncExternalStore(restoredStarts.subscribe, () =>
    cardId ? restoredStarts.isWaiting(cardId) : false
  );
  const contextChip = React.useRef<HTMLButtonElement | null>(null);
  // PRESENTATION STATE LIVES IN THE STORE (P2-E15-08, AR-P1-5), not here.
  //
  // The view tab, the popped-out flag and the suspended flag all have to
  // outlive this panel: hiding a card unmounts it, and §5.8's reveal contract
  // is "restores it to exactly where it was". They also have to be writable by
  // things that are not this card — the palette, and E9-07's layout modes,
  // which rearrange every session at once.
  //
  // The Session view is the default (§5.10; the internal view id stays 'feed').
  // The Terminal is ALWAYS present as the LAST tab (owner reversal 2026-07-22 —
  // hide-by-default lasted one day of dogfooding).
  const presentation = React.useSyncExternalStore(subscribeStore, () =>
    sessionStore.getPresentation(cardId)
  );
  // The session's CURRENT title, for panels that have to name themselves
  // (#196 — the Session view's landmark). Read from the store rather than from
  // `props.api.title`: dockview is told a panel's title once, when the card is
  // created, and a rename from the rail goes to the main process and comes
  // back through `setSessions` — so the panel api's copy is the title the card
  // had at birth.
  const cardTitle = React.useSyncExternalStore(subscribeStore, () =>
    sessionStore.getCardTitle(cardId)
  );
  // The rest of the identity, for the header a card draws while it has NO live
  // session (#216, the suspended state). `live.accent` below is the same field
  // off the session record; this is the card record's copy, which is the one
  // that still exists when the session does not — the same value, from the same
  // `sessions:cards` push, that the card TAB reads.
  const cardAccent = React.useSyncExternalStore(subscribeStore, () =>
    sessionStore.getCardAccent(cardId)
  );
  // ...and which AI it is on — the header's AI icon (#1293) and the AI chip
  // (#1294), off the CARD so it is there with no session running and after a
  // relaunch — plus the way back after a switch (#1294), and whether it is one
  // of the N that need you (the icon's ring, painted by the rule the rail row
  // and the tab use).
  const cardProvider = React.useSyncExternalStore(subscribeStore, () =>
    sessionStore.getCardProvider(cardId)
  );
  const cardSwitchBack = React.useSyncExternalStore(subscribeStore, () =>
    sessionStore.getCardSwitchBack(cardId)
  );
  // the person's own Claude options its session was started with (issue 1651)
  const cardExtraArgs = React.useSyncExternalStore(subscribeStore, () => sessionStore.getCardExtraArgs(cardId));
  // the row's word on its sleep (issue 2377), which is what it was a moment ago
  const cardAsleep = React.useSyncExternalStore(subscribeStore, () => sessionStore.getCardAsleep(cardId));
  const wasAsleep = React.useRef(!!cardAsleep);
  const cardCall = React.useSyncExternalStore(subscribeStore, () =>
    cardId ? sessionStore.getCalls().get(cardId) : undefined
  );
  // the header's word and ring as SHOWN: a held question is "question" (#1351)
  const shownStatus = useShownStatus(cardId, status);
  // the note editor's "Let Claude write it" needs the live session (#1544)
  const noteAiName = useSessionAi(live?.providerId).name;
  React.useEffect(() => {
    if (!cardId) return;
    setNoteSession(cardId, live ? { liveId: live.id, status, aiName: noteAiName || undefined } : null);
  }, [cardId, live, status, noteAiName]);
  React.useEffect(() => {
    return () => {
      if (cardId) setNoteSession(cardId, null);
    };
  }, [cardId]);
  // ...and a session whose process has gone says "ended", not the "waiting"
  // its leftover `done` status would read as (#1351) — by the rule the tab,
  // the row and the pill follow (#1362, `headerPillFor`)
  const headerPill = headerPillFor(ended, shownStatus, stoppedBy);
  const headerBackground = useBackgroundTasks(cardId);
  const view = presentation.view;
  const poppedOut = presentation.poppedOut;
  const suspended = presentation.suspended;
  const isPm = React.useSyncExternalStore(
    (l) => sessionStore.subscribe(l),
    () => sessionStore.isProjectPm(cardId)
  );
  // A panel with no cardId (the dev seed panels) has no durable identity, so
  // its writes are dropped by the store — it also never reaches the tab strip,
  // which only renders for a live session.
  const setView = (v: PanelId): void => sessionStore.setPresentation(cardId, { view: v });
  // per-card autonomy for the composer options row (E10-05): persists to the
  // record and applies on the NEXT spawn/resume (the CLI can't switch live)
  const [cardAutonomy, setCardAutonomy] = React.useState<string | undefined>(undefined);
  // Main says each mode it stores on this card, in order (issue 2345): `told` is the last
  // since a pick or a start began. While a pick is on its way (`picks`) the screen keeps
  // what was picked, so one that main stored just before it does not come back over it.
  const cardMode = React.useRef<{ picks: number; told?: AutonomyMode }>({ picks: 0 });
  React.useEffect(() => {
    if (!cardId) return;
    return window.switchboard.sessions.onCardMode?.((e) => {
      if (e.cardId !== cardId || !isAutonomy(e.mode)) return;
      cardMode.current.told = e.mode;
      if (cardMode.current.picks > 0) return;
      setCardAutonomy(e.mode);
      workerModeNow(cardId, e.mode);
    });
  }, [cardId]);
  // ...set from the mode chip's menu (#1462); a click cycled it until then
  const setCardAutonomyTo = (next: Autonomy): void => {
    if (!cardId) return;
    setCardAutonomy(next);
    cardMode.current.picks += 1;
    cardMode.current.told = undefined;
    // a session that a PM started on another AI gets no more than its PM has
    // (issue 2430), and its card says that this is why the chip went back (issue 2344)
    void Promise.resolve(window.switchboard.sessions.setAutonomy(cardId, next))
      .catch(() => undefined)
      .then((raw) => {
        const kept = answered(raw);
        const back = isAutonomy(kept) && kept !== next;
        cardMode.current.picks -= 1;
        // of two picks right after each other the second one's answer counts
        const now = cardMode.current.told ?? kept;
        if (cardMode.current.picks === 0 && isAutonomy(now)) setCardAutonomy(now);
        sayOfWorkerMode(cardId, back ? kept : null);
      });
  };
  // The per-card transport state (P2-E18-08b) lived here: the current mode, the
  // pending-restart flag, and the toggle that drove `sessions:setTransport`.
  // All three were the ⋯ menu switch's backing store, and went with it (#873);
  // the channel behind them went with the transport (#952).
  // Per-session "notify when done" (P2-E14-03, §5.9). It lives in this menu
  // rather than the composer's options row because it is a durable property of
  // the CARD — as the transport switch above it used to be — not a choice
  // about the next prompt, and because the composer is gone entirely from the
  // Terminal tab and from a collapsed card, where the setting must still be
  // reachable. Its whole implementation in main is a RULE; the checkbox is
  // just the rule's on/off.
  //
  // The state is main's, not this component's: it is read back after every
  // write so a refused write (an unknown card, a store that cannot save)
  // reverts the tick instead of leaving it lying about what will happen.
  // The bridge is TYPED as always-present and is, in the shipped app — but this
  // component also mounts against partial bridges (the renderer unit harnesses
  // install the namespaces they need), and a preload older than this API would
  // be another. Read it as optional and let the tick-box simply not appear:
  // "notify when done" is a notification nicety, and P6 says our breakage never
  // costs the user their session. A missing namespace must not throw out of an
  // effect and take the whole card down with it — which is exactly what it did
  // to 14 of #444's transport tests before this guard existed.
  const rulesApi = window.switchboard?.rules as typeof window.switchboard.rules | undefined;
  const [notifyWhenDone, setNotifyWhenDone] = React.useState(false);
  React.useEffect(() => {
    if (!cardId || !rulesApi) return;
    let alive = true;
    void rulesApi
      .notifyWhenDone(cardId)
      .then((on) => {
        if (alive) setNotifyWhenDone(on === true);
      })
      .catch(() => {
        /* fail-open: an unreadable rule shows as off, which is the quiet answer */
      });
    return () => {
      alive = false;
    };
  }, [cardId, rulesApi]);
  const toggleNotifyWhenDone = (): void => {
    if (!cardId || !rulesApi) return;
    const next = !notifyWhenDone;
    setNotifyWhenDone(next); // optimistic; the answer below is the truth
    void rulesApi
      .setNotifyWhenDone(cardId, next)
      .then((on) => setNotifyWhenDone(on === true))
      .catch(() => setNotifyWhenDone(!next));
  };
  // "Accept messages from other sessions automatically" (P2-E11-05, §5.4).
  // The notify-when-done shape exactly — main's state, read back after every
  // write, optional bridge — with ONE difference in the failure direction: an
  // unreadable or refused answer shows OFF, and off is also what main assumes.
  // A tick that claimed "on" when main held "off" would be the menu lying
  // about a safety gate, in the reassuring direction for the wrong reason.
  const siblingApi = window.switchboard?.sessions as typeof window.switchboard.sessions | undefined;
  const canAcceptSiblings = typeof siblingApi?.acceptFromSiblings === 'function';
  const [acceptSiblings, setAcceptSiblings] = React.useState(false);
  React.useEffect(() => {
    if (!cardId || !siblingApi || !canAcceptSiblings) return;
    let alive = true;
    void siblingApi
      .acceptFromSiblings(cardId)
      .then((on) => {
        if (alive) setAcceptSiblings(on === true);
      })
      .catch(() => {
        /* fail-safe: shows off, which is what main assumes too */
      });
    return () => {
      alive = false;
    };
  }, [cardId, canAcceptSiblings, siblingApi]);
  // §5.5 Level 3 — fork adoption (P2-E11-12). EXPERIMENTAL, off by default.
  //
  // Read once per mount, not subscribed: this is a workspace-wide experiment
  // switch, not a per-card preference, and a card mounted while it was off stays
  // that way until it remounts. Fail-safe in the same direction as the sibling
  // toggle above — an unreadable or refused answer shows OFF, which is also what
  // main assumes, so the menu can never advertise a gesture main will refuse.
  //
  // Whether the entry is DRAWN is decided here; whether a fork is ALLOWED is
  // decided in main, which re-checks the flag on every request. The absence is a
  // kindness to the user, not the enforcement (see `sessions:create`).
  const settingsApi = window.switchboard?.settings as
    | typeof window.switchboard.settings
    | undefined;
  const [forkOn, setForkOn] = React.useState(false);
  React.useEffect(() => {
    if (typeof settingsApi?.getExperimentalFork !== 'function') return;
    let alive = true;
    void settingsApi
      .getExperimentalFork()
      .then((on) => {
        if (alive) setForkOn(on === true);
      })
      .catch(() => {
        /* fail-safe: stays off, which is what main assumes too */
      });
    return () => {
      alive = false;
    };
  }, [settingsApi]);
  // ...and the tab's menu offers Fork exactly when the ⋯ menu below does (#1281)
  const forkSession = forkOn && props.params?.folder ? live?.nativeSessionId : undefined;
  React.useEffect(() => {
    if (!cardId) return;
    if (!forkSession) return;
    forkSources.set(cardId, forkSession);
    return () => {
      // only what THIS copy wrote: a remount can publish before we clean up
      if (forkSources.get(cardId) === forkSession) forkSources.delete(cardId);
    };
  }, [cardId, forkSession]);
  // …and how many of their messages are waiting in this card's composer, for
  // the Session tab's badge. An OBSERVER subscription — the card chrome is
  // mounted whether or not the composer is, and must not make the card count
  // as "shown" to the sender (`lib/sibling-inbox.ts`).
  const heldCount = useHeldCount(cardId);
  const toggleAcceptSiblings = (): void => {
    if (!cardId || !siblingApi || !canAcceptSiblings) return;
    const next = !acceptSiblings;
    setAcceptSiblings(next); // optimistic; the answer below is the truth
    void siblingApi
      .setAcceptFromSiblings(cardId, next)
      .then((on) => setAcceptSiblings(on === true))
      .catch(() => setAcceptSiblings(false));
  };
  // held permissions awaiting decisions (E10-04) — a QUEUE, not a slot:
  // parallel tool calls each hold their own request (review P0#4)
  // The entry shape moved to `lib/held-permissions` with the rules that build
  // and prune it (#310), so the queue and its reducers cannot drift apart.
  const [permQueue, setPermQueue] = React.useState<HeldPermission[]>([]);
  // …minus whatever §5.8's grouped prompt is currently asking on behalf of
  // several sessions at once (P2-E9-11). One question, one place to answer it:
  // a card that also drew its own bar for a grouped request would show the user
  // the same question twice with two different button sets, and let them answer
  // for one session in a card headed "2 sessions want…".
  //
  // The direction of this coupling is the safe one, and it is the only reason a
  // shell surface is allowed to take a question off a card at all: the set only
  // ever names requests a RENDERED group is holding, and it empties the instant
  // that group dissolves — so the worst a bug in it can do is ask twice.
  // NOTHING here can make a held request appear nowhere. The queue itself is
  // untouched; a request that leaves the group is back on this bar on the next
  // render, still held, still answerable.
  //
  // EXCEPT in a pop-out. The grouped card lives in the app shell, and a
  // popped-out panel is portalled into a DIFFERENT WINDOW that has no shell —
  // so for a user working in that window, suppressing here would take the
  // question off the only screen they are looking at. This card keeps its own
  // bar there and the group keeps its row: two windows, two placements of one
  // question (§5.16 names three, and calls placement a preference). Both
  // answer through the same request id, so whichever is used resolves the other.
  const batchedIds = React.useSyncExternalStore(subscribeStore, () =>
    sessionStore.getBatchedRequestIds()
  );
  const cardQueue = React.useMemo(
    () => (poppedOut ? permQueue : permQueue.filter((p) => !batchedIds.has(p.requestId))),
    [permQueue, batchedIds, poppedOut]
  );
  const perm = cardQueue[0] ?? null;
  // this card has a held question, and the grouped prompt is the one asking it.
  // The handoff bar reads this: "no bar here" must not become "switchboard
  // can't answer it, go to the terminal" when switchboard is answering it eight
  // pixels lower (#125's defect, one surface over).
  const permBatched = cardQueue.length < permQueue.length;
  // "an answer just went out" — the window that keeps the terminal-handoff bar
  // off the screen while the resolution makes its IPC round trip. Declared HERE,
  // above both of its writers: the intake effect (auto-allow, #310) opens it too,
  // and a setter read before its own `useState` line is a hazard nobody should
  // have to reason about. Its timer and its clear live with `decide`.
  //
  // ── THE "RECENTLY DECIDED" WINDOW WENT WITH ITS ONLY CONSUMER (#952) ───────
  //
  // `decidedSeq` / `recentlyDecided` / `noteDecided` and a 2s timer existed for
  // ONE reader: the terminal-handoff bar. The queue pops synchronously while
  // `permission-resolved` only comes back after a full IPC round trip, so for a
  // frame or two a card read "needs-permission with nothing held" — exactly the
  // state the bar rendered on — and answering a permission flashed "switchboard
  // can't answer it for you" where the button had just been (#125 review).
  //
  // ⚠️ THE RACE IS STILL THERE. It is only the SURFACE that is gone. Anything
  // added later that renders off `status === 'needs-permission' && !approval`
  // inherits this exact flash, and will need this window back. #310's lesson
  // comes with it: it has to be a COUNTER, not a boolean — setting a boolean
  // that is already `true` is a React bail-out, so no re-render, no effect
  // re-run, and the timer keeps its ORIGINAL deadline. Survivable when only
  // manual Allow/Deny opened the window; wrong for an allow-all session, which
  // opens it on every gated call, where the second call would inherit whatever
  // was left of the first one's.
  // ⋯ session-controls menu (E10-07, §5.17): GUI sugar that TYPES the real
  // slash command into the PTY — the CLI stays the source of truth
  const [menuOpen, setMenuOpen] = React.useState(false);
  // What this session has been told it may do without asking (#974). Read here
  // rather than inside the menu because the ⋯ BUTTON needs the count too: a
  // session that has stopped asking should say so from the card, not only once
  // you have opened something. Cheap — one IPC read per live id, then pushes.
  const standingGrants = useStandingGrants(live?.id ?? null);
  const standingCount = grantCount(standingGrants);
  const stopAllowAll = React.useCallback((): void => {
    if (!live) return;
    // main's push is the only writer of the new state (StandingGrants.tsx's
    // `revoke` makes the same argument), so nothing is cleared locally here
    void window.switchboard.sessions.revokeStandingGrant(live.id, 'all').catch(() => false);
  }, [live]);
  const [confirmClear, setConfirmClear] = React.useState(false);
  // WHERE THE "⋯" MENU GOES (#695): see `placeMenuAtBox`. A layout effect,
  // because the place is a fact about laid-out boxes and correcting it after
  // a paint is a visible jump. Re-taken when what is IN the menu changes its
  // height (the Clear confirm swaps the list for two buttons) and when the
  // window is resized under it.
  const cardMenuBox = React.useRef<HTMLDivElement | null>(null);
  const [cardMenuPlace, setCardMenuPlace] = React.useState<MenuPlacement | null>(null);
  React.useLayoutEffect(() => {
    if (!menuOpen) {
      setCardMenuPlace(null);
      return;
    }
    const first = cardMenuBox.current;
    if (!first) return;
    const place = (): void => {
      // read afresh each time: the card can be popped out (another
      // document) or its header redrawn while the menu is open
      const el = cardMenuBox.current;
      const button = el?.parentElement?.querySelector<HTMLElement>(
        '[data-testid="card-menu-button"]'
      );
      if (!el || !button || !button.isConnected) return;
      // `ownerDocument`, not the global one: a popped-out card lives in
      // another window, and that window's size is the one that counts
      const root = el.ownerDocument.documentElement;
      const b = button.getBoundingClientRect();
      setCardMenuPlace(
        placeMenuAtBox(
          { left: b.left, top: b.top, right: b.right, bottom: b.bottom },
          // its natural size: `scrollHeight` is the whole list even when a
          // previous placement capped the box
          { width: el.offsetWidth, height: el.scrollHeight + (el.offsetHeight - el.clientHeight) },
          { width: root.clientWidth, height: root.clientHeight },
          { direction: directionOf(el) }
        )
      );
    };
    place();
    const view = first.ownerDocument.defaultView;
    view?.addEventListener('resize', place);
    // THE MENU CHANGES HEIGHT AFTER IT OPENS (found in review): its sound row
    // is fetched BECAUSE it opened and arrives a moment later. Placed above
    // the button from the shorter height, the taller menu would grow down
    // over the button. An identical place gives an identical box, so this
    // cannot loop.
    const sizes = typeof ResizeObserver === 'function' ? new ResizeObserver(place) : null;
    sizes?.observe(first);
    return () => {
      view?.removeEventListener('resize', place);
      sizes?.disconnect();
    };
  }, [menuOpen, confirmClear]);
  /**
   * Whatever went wrong creating a session from THIS card's ＋ (#531).
   *
   * Local to the card and not the grid's `error`, because the grid's banner is
   * painted in the MAIN window — and the ＋ only exists while this card is out
   * in a popout, i.e. exactly when the user cannot see that banner. Our
   * breakage has to be visible where it happened (fail-open), which means in
   * the window that asked.
   */
  const [cardError, setCardError] = React.useState<string | null>(null);
  /**
   * A session asked for from THIS card's ＋, waiting for its name (#1282).
   *
   * Local for `cardError`'s reason: the ＋ exists only while this card is in a
   * popout, so the dialog has to be drawn in THAT window, and a card's own
   * subtree is the one thing of ours dockview puts there.
   */
  const [cardNaming, setCardNaming] = React.useState<NamingAsk | null>(null);
  // ── this card's notification cue (P2-E14-05a, §5.9 + §5.11) ───────────────
  //
  // Same defensive bridge read as `rulesApi` above and for the same reason: a
  // namespace a partial bridge does not install must not throw out of an effect
  // and take the card down with it (#444).
  const soundsApi = window.switchboard?.sounds as typeof window.switchboard.sounds | undefined;
  const [cardSound, setCardSound] = React.useState<CardSound | null>(null);
  /** newest write wins — two fast clicks must not repaint in the wrong order */
  const soundSeq = React.useRef(0);
  // Read when the MENU OPENS, not once on mount. A card mounts before
  // `sessions:create` has persisted its record, so a mount-time read asks about
  // a card main does not have yet and is answered `null` — and with no other
  // trigger the entry would then stay hidden for the life of the card. Opening
  // the menu is also the only moment the answer is looked at, which makes this
  // the cheapest possible fix for the staleness #421 flagged: nothing else in
  // the app can change a cue behind this view without it being re-read.
  React.useEffect(() => {
    if (!cardId || !soundsApi || !menuOpen) return;
    let alive = true;
    const seq = ++soundSeq.current;
    void soundsApi
      .get(cardId)
      .then((s) => {
        // #440: `?? null` does not catch a refusal — it is an object, not
        // nullish — so it would land in state and the menu would read `.id`
        // off the brand.
        if (alive && seq === soundSeq.current) setCardSound(answered(s) ?? null);
      })
      .catch(() => {
        /* fail-open: an unreadable cue shows nothing rather than a wrong one */
      });
    return () => {
      alive = false;
    };
  }, [cardId, soundsApi, menuOpen]);
  /**
   * Step to the next cue and PLAY it.
   *
   * A cycling button, like the transport entry above and the title bar's
   * autonomy and layout chips — this codebase's shape for "one of a short
   * closed list". A dropdown of eight would be a second menu inside a menu that
   * is not even a real one (see the ARIA note below).
   *
   * The preview is not a nicety: a list of eight words — chime, bell, knock —
   * tells nobody what they will hear, and this is the only place in the app
   * where a sound can be auditioned on purpose rather than waited for.
   *
   * The cycle has NINE steps, not eight: past the last cue it comes back to
   * **automatic**, because a control you can only walk one way is a trap. There
   * is no preview for that step — "automatic" is not a sound, and playing the
   * cue it happens to resolve to would say the opposite of what was chosen.
   */
  /** A cue's name for the menu; `null` is the automatic step. */
  const soundName = (id: string | null): string =>
    id ? t(`sounds.${id}`) : t('sounds.auto');
  const cycleSound = (): void => {
    if (!cardId || !soundsApi) return;
    const next = nextCardSound(cardSound);
    setCardSound(next ? { id: next, pinned: true } : null); // optimistic
    if (next) sharedAnnouncer().play(next);
    const seq = ++soundSeq.current;
    void soundsApi
      .set(cardId, next)
      .then((s) => {
        if (seq !== soundSeq.current) return; // a later click already answered
        // A REFUSED write answers `null`, which is also what "back to auto"
        // answers — so ask rather than guess, and let the menu show the truth
        // instead of the thing that was just clicked. (A refusal from the
        // BROKER is a third thing again, and `answered` folds it in here —
        // #440: without it the truthy brand would be set as the cue.)
        const cue = answered(s);
        if (cue) setCardSound(cue);
        else void soundsApi.get(cardId).then((truth) => setCardSound(answered(truth) ?? null));
      })
      .catch(() => {
        /* leave the optimistic value: the next menu open re-reads the truth */
      });
  };
  // Locked while starting (§5.10 startup-dialog rule) or once the live session
  // is gone — a PTY write to a dead session is a silent no-op. The RULE lives
  // in `lib/session-controls` because the composer's buttons (#903) obey the
  // same one; it is computed HERE because `ended` is the card's own record and
  // no panel can see it.
  const controlsLock = sessionControlLock(status, ended);
  const controlsLocked = controlsLock !== null;
  // …and whether this session's AI runs slash commands at all (#1287): the
  // composer's Compact and Clear grey out by the same declaration, with the
  // same "Not available with <AI>." `null` for Claude and while unknown.
  const aiControls = useAiControls(live?.id ?? '');
  const noSlashCommands = controlUnavailable(aiControls, 'slashCommands', t);
  const slashLocked = controlsLocked || noSlashCommands !== null;
  const spawning = React.useRef(false);
  const folder = props.params?.folder;
  // Where the agent WORKS (#1616): the worktree its own `EnterWorktree` moved
  // it into, else the folder the card starts in. The card's git line and its
  // Changes, history and diff panels read this; spawning still uses `folder`
  // (the CLI puts a resumed session back in its worktree itself).
  const movedTo = React.useSyncExternalStore(subscribeStore, () => sessionStore.getCardWorkFolder(cardId));
  const workFolder = movedTo ?? folder;
  // What the card CALLS itself, on screen (#250). The store's copy first, so a
  // rename from the rail reaches the header — `props.api.title` alone is the
  // name the card was born with. Chain and its empty-is-absent rule live in
  // lib/card-title.
  const headerTitle = cardHeaderTitle(cardTitle, props.api.title, folder);

  React.useEffect(() => {
    const d = props.api.onDidVisibilityChange((e) => setVisible(e.isVisible));
    return () => d.dispose();
  }, [props.api]);

  // "dockview just moved your DOM" (#555) — see `PanelContext.dockEpoch`.
  //
  // Activating a group re-runs dockview's `openPanel`, which DETACHES this
  // panel's content element and appends it again; a move between groups
  // relocates the whole subtree. Neither is a render — the same elements come
  // back, so React is not involved — but the browser resets the `scrollTop` of
  // every scroll container inside them on the way through, and fires nothing.
  //
  // MEASURED (#555, two docked groups, click a card's own rail row): the feed
  // went from scrollTop 1491 to 0, and the only observer that saw anything at
  // all was a `MutationObserver` on the whole document. An `IntersectionObserver`
  // on the scroller delivered its initial reading and never fired again, and a
  // `ResizeObserver` never fired because the panel comes back at exactly the
  // size it left — which also takes out the detach backstop living inside the
  // feed's own resize handler.
  //
  // So the card, which is the thing dockview actually talks to, passes the fact
  // down. All three events are subscribed rather than the one that happens to
  // fire today: they are rare, the handler is a counter, and a panel that
  // reconciles a scroll position it is already sitting at has done nothing.
  const [dockEpoch, setDockEpoch] = React.useState(0);
  React.useEffect(() => {
    const bump = (): void => setDockEpoch((n) => n + 1);
    const ds = [
      props.api.onDidActiveChange(bump),
      props.api.onDidGroupChange(bump),
      props.api.onDidLocationChange(bump),
    ];
    return () => ds.forEach((d) => d.dispose());
    // props.api is stable for the panel's lifetime
  }, [props.api]);

  // dockview is the authority on WHERE the panel is; the store mirrors it so
  // that layout modes and the palette can ask without mounting the card. Sync
  // on mount, because a revealed panel is created directly into its slot.
  React.useEffect(() => {
    const poppedOut = props.api.location.type === 'popout';
    // A MOUNTED PANEL IS IN THE WORKSPACE, whatever the blob says. The rung is
    // written before dockview's (microtask-buffered) layout save, so a quit in
    // between could restore a card that has a panel AND claims a panel-less
    // rung — and nothing else would ever correct it, because reveal
    // early-returns when a panel already exists. Dockview wins.
    //
    // `hasPanel` and not an `=== 'hidden'` test (P2-E9-05): `collapsed` is the
    // second panel-less rung and would otherwise leave a card mounted in the
    // grid AND listed in the collapsed strip — visibly in two places at once.
    const rung = sessionStore.getPresentation(cardId).ladder;
    sessionStore.setPresentation(
      cardId,
      // ...and a card with a panel has been opened (issue 1892): a worker
      // started with no view is an ordinary card from its first mount on
      hasPanel(rung) ? { poppedOut, unopened: false } : { poppedOut, ladder: 'expanded', unopened: false }
    );
  }, [cardId, props.api]);

  /** the start main is holding for a PM's first message, sent from this card */
  const firstStart = React.useRef<Pick<CardParams, 'startId' | 'startMode'>>({});
  // resume-on-focus: spawn (or --resume) the session when the card first
  // becomes visible. Background restored cards stay suspended until touched.
  React.useEffect(() => {
    // a card another session asked for starts unseen (#1800): that session is waiting on it
    const wanted = visible || !!props.params?.startId;
    if (!wanted || live || ended || suspended || spawning.current || !cardId || !folder) return;
    spawning.current = true;
    // A start that did not happen, from either of the two ways to learn that
    // (#347). `sessions:create` used to REJECT for everything — bad input, a
    // folder that is gone, a spawn that failed — and this effect's `.catch` was
    // the only thing between that and an unhandled renderer rejection. Main now
    // ANSWERS `null` for a start it refused or could not do, so the ordinary
    // cases are a value to read; the `.catch` stays for the extraordinary one
    // (a throw from the wiring after the session is already live) and for the
    // broker's capability refusal, which rejects every channel by design.
    //
    // Both land here, because the card's answer to "it did not start" is one
    // answer: show the overlay with Try again and Close. The console line is for
    // whoever is looking at devtools; the REASON is in the app log, which is the
    // half that did not exist before this change.
    //
    // `never-started` and not the `exited` state the overlay used to be given
    // (#355): the card is showing this because no session ever ran in it, so
    // "Session ended — Exited unexpectedly (code -1)" was three false claims and
    // an invented exit code. The `.catch` branch says the same thing, and it is
    // the one worth arguing: a throw from the wiring AFTER a successful spawn
    // could in principle leave a live session this card never bound to. It is
    // not reachable today — #347 audited those three steps and none of them
    // throws — and the two refusals that ARE reachable (main declining, the
    // broker declining a capability) both mean nothing started. If a
    // post-spawn throw is ever introduced, that is the bug to fix, not this copy.
    //
    // AND THE REST OF THE APP HAS TO BE TOLD (#687). `setEnded` is component
    // state: it draws this card's overlay and reaches nothing else. Main has no
    // record of a card whose create it refused, so `sessions:cards` cannot list
    // it, so until this line the card had no rail row at all — and because
    // `layoutCards()` is built from the rail order, no maximize, no Ctrl+1..9,
    // no collapsed-strip entry and no pin either. The store's not-started half
    // is where a card main has never heard of becomes a session the workspace
    // can see. The title comes from the panel rather than the params, so a
    // rename that landed before the start failed is the one that shows.
    const startFailed = (why: unknown, named?: SessionNotStarted['notStarted']): void => {
      firstStartOver(cardId, false);
      // closed or removed while it was starting: there is nothing to say it on
      if (closedMeanwhile(cardId)) return;
      // showing it is not a try to start it, so there is nothing to report
      if (named?.reason === 'pm-idle') return setEnded({ kind: 'never-started', pmIdle: true });
      if (named?.reason === 'asleep') return setEnded({ kind: 'never-started', asleep: true });
      if (named?.reason === 'pm-stricter') return markNeverStarted(why, { pmStricter: { ai: named.aiName, ...(named.pmGone ? { pmGone: true } : {}) } });
      if (named?.reason === 'ai-missing' && named.started) return markNeverStarted(why, { workerAiMissing: named.aiName });
      if (named?.reason === 'ai-missing' && named.pm) return markNeverStarted(why, { pmAiMissing: named.aiName });
      const aiMissing = named?.reason === 'ai-missing' ? named.aiName : undefined;
      // #1378: the briefing expired — remembered in the card's own params so a
      // relaunch shows this again instead of falling through to main's fail-open
      if (named?.reason === 'briefing-expired') {
        const expired: BriefingExpired = {
          ...(named.aiName ? { ai: named.aiName } : {}),
          ...(named.fromName ? { from: named.fromName } : {}),
          ...(named.fromId ? { fromId: named.fromId } : {}),
          ...(named.templateId ? { templateId: named.templateId } : {}),
        };
        props.api.updateParameters({ dispatchExpired: expired });
        return markNeverStarted(why, { briefingExpired: expired });
      }
      if (named?.reason === 'folder-missing') {
        const { folder: gone, driveMissing, noAnswer } = named;
        return markNeverStarted(why, {
          folderMissing: { folder: gone, ...(driveMissing ? { drive: true } : {}), ...(noAnswer ? { noAnswer } : {}) },
        });
      }
      return markNeverStarted(
        why,
        aiMissing !== undefined
          ? { aiMissing }
          : props.params?.resumeConversationId
            ? { pickRefused: true }
            : {}
      );
    };
    const markNeverStarted = (
      why: unknown,
      cause: Omit<Extract<CardEnded, { kind: 'never-started' }>, 'kind'>
    ): void => {
      console.warn(`[sessions] session did not start for ${cardId} — see the app log`, why ?? '');
      // A card opened FROM the history picker says why in its own words
      // (P2-E20-01). Every reachable failure on that path is about the
      // conversation — main refuses the create when it cannot be resumed or
      // another card holds it — and the sentence covers a missing folder too,
      // so it is more accurate than the generic hint even for the rarer causes.
      // A dispatched card whose AI is gone names it (#1318); main only says so
      // for a dispatch, which is never also a history pick.
      setEnded({ kind: 'never-started', ...cause });
      if (cardId) {
        sessionStore.markCardNotStarted({
          id: cardId,
          // THE CARD'S OWN FUNCTION, so the row and the card cannot disagree
          // about what this session is called: `props.api.title ?? folder`
          // would put a whole path in the rail where the tab shows a
          // basename, and would let `''` through as a title. The store slot is
          // deliberately `undefined` — it is the row we are about to write.
          title: cardHeaderTitle(undefined, props.api.title, folder),
          folder,
        });
      }
    };
    // A card already told its briefing expired (#1378) does not ask again: after
    // a relaunch main no longer knows, and its answer would be the fail-open
    // ordinary start this card exists to refuse. Same overlay, no spawn.
    const expiredBefore = props.params?.dispatchExpired;
    if (expiredBefore) {
      markNeverStarted(null, { briefingExpired: expiredBefore });
      // nothing is in flight: say so, rather than leave a spawn "running" (review)
      spawning.current = false;
      return;
    }
    // The start itself, run now or when the restored-start queue gives this
    // card its turn (issue 2040). Nothing in it changed: the queue decides
    // WHEN this `sessions:create` goes out, never what it asks for.
    const begin = (): Promise<void> => window.switchboard.sessions
      .create(startOf({ ...props.params, cardId, folder, ...firstStart.current }, props.api.title ?? folder))
      .then((answer) => {
        firstStart.current = {};
        // main has answered: the start is spent (or was never held). Dropped
        // from the saved layout so a relaunch starts this card when it is
        // shown, like any other.
        if (props.params?.startId) props.api.updateParameters({ startId: undefined });
        // #440: a refused `sessions:create` resolves a truthy brand, so
        // `if (!record)` would sail past `startFailed` and then throw on
        // `record.identity` from inside a `.then` — a card stuck on "starting"
        // instead of the honest "never started".
        const record = answered(answer);
        if (!record) return startFailed(null);
        // a refusal main could NAME (#1318): the AI this dispatch chose is gone
        if (isSessionNotStarted(record)) return startFailed(record, record.notStarted);
        // it started, so main owns this card's row from here — drop ours (#687).
        // Unconditional: a retry that succeeds comes through this branch, and
        // `clearCardNotStarted` is a no-op for a card that was never marked.
        // Unless the user closed the PM meanwhile, and then it is over again
        // (issue 2316).
        if (!startLanded(cardId, record.id)) return firstStartOver(cardId, false);
        firstStartOver(cardId, true);
        // main knew where this card had moved to and the saved layout did not
        // (issue 2190)
        if (record.identity.folder && record.identity.folder !== folder) {
          props.api.updateParameters({ folder: record.identity.folder });
        }
        // the new-session mode is spent: main holds the card's own mode now
        // (#1804, see `CardParams.startMode`). Only on a start that happened,
        // so Try again after a failed one still starts at the chosen mode.
        if (props.params?.startMode) props.api.updateParameters({ startMode: undefined });
        // ...and so are this card's own options: main keeps them now (issue 1651)
        if (props.params?.claudeExtraArgs) props.api.updateParameters({ claudeExtraArgs: undefined });
        setLive({
          id: record.id,
          accent: record.identity.accentColor,
          providerId: record.identity.providerId,
          autonomy: record.autonomy,
          status: record.status,
          stoppedBy: record.stoppedBy,
          transport: record.transport,
          // §5.5 Level 3 — what a fork would be forked FROM. Often undefined
          // here: a session that has just spawned has not been told its
          // conversation id yet, and the fork control stays absent until it is.
          nativeSessionId: record.nativeSessionId,
        });
        // show the usage strip from the start (zeros until the first prompt),
        // so it's visibly present rather than appearing only after activity
        setUsage({
          usage: record.priorUsage ?? ZERO_USAGE,
          model: record.priorModel,
          estimateUsd: record.priorEstimateUsd,
          cliCost: record.priorCliCost,
        });
        if (record.taskLabel) setTaskLabel(record.taskLabel);
        // unless main has said a newer one since, or the user is picking one
        if (cardMode.current.picks === 0) setCardAutonomy(cardMode.current.told ?? record.autonomy ?? 'ask');
        // The card's stored transport was seeded into component state here, so
        // the ⋯ menu could label which mode the next spawn would use. Both the
        // menu and that state are gone (#873). `record.transport` itself is
        // still carried — it is published with the card above, where the
        // handoff rule and the trust chip read it.
      })
      .catch((err: unknown) => {
        // A start that FAILED is spent too (#1809 review): the `.then` above
        // never ran, so the id stayed in the saved layout, and after a
        // relaunch (main holds no start across one) the card started unseen,
        // as if a session were waiting on it, with no task to do.
        if (props.params?.startId) props.api.updateParameters({ startId: undefined });
        firstStart.current = {};
        startFailed(err);
      })
      .finally(() => {
        spawning.current = false;
      });
    // A card the restored layout brought back waits for a slot; every other
    // card starts at once, as it always has. The one the user is looking at
    // (the active panel) skips the line, and so does one another session is
    // waiting on.
    let begun = false;
    const cancel = restoredStarts.request(
      cardId,
      () => {
        begun = true;
        cardMode.current.told = undefined;
        return begin();
      },
      { now: !!props.params?.startId || props.api.isActive }
    );
    return () => {
      if (begun) return;
      // hidden or unmounted while it waited: out of the line, and the next
      // showing asks again
      cancel();
      spawning.current = false;
    };
  }, [visible, live, ended, suspended, cardId, folder, props.api.title]);

  // OPENING a waiting card starts it at once (issue 2040): a click into it
  // makes it the active panel.
  React.useEffect(() => {
    if (!cardId) return;
    const d = props.api.onDidActiveChange((e) => {
      if (e.isActive) restoredStarts.promote(cardId);
    });
    return () => d.dispose();
  }, [props.api, cardId]);

  // Its session ended while the card was here, and main has opened it again (a
  // PM session's Resume, issue 2172). Let go of the old one, and the effect
  // above asks for the card's session as for any card: it is handed the one
  // that is running. A card that is starting by itself has neither, and is
  // left to it.
  React.useEffect(() => {
    if (!cardId || (!ended && !live)) return;
    return onCardWoken((id, liveId) => {
      if (id !== cardId || (!ended && live?.id === liveId)) return;
      setEnded(null);
      setLive(null);
      spawning.current = false;
    });
  }, [cardId, ended, live]);

  // It went to sleep, or woke, while this card was here behind another tab
  // (issue 2377). Only the CHANGE counts: at the start main says it, in its answer
  // to `sessions:create`.
  React.useEffect(() => {
    const was = wasAsleep.current;
    wasAsleep.current = !!cardAsleep;
    if (!cardId || was === !!cardAsleep) return;
    if (cardAsleep) {
      if (!live && !ended) return;
      sessionStore.forgetCardLiveIds(cardId);
      setLive(null);
      setEnded({ kind: 'never-started', asleep: true });
    } else if (ended?.kind === 'never-started' && ended.asleep) {
      setEnded(null);
    } else return;
    spawning.current = false;
  }, [cardId, cardAsleep, ended, live]);

  // The label can fill itself from the CLI's own conversation title (P2-E7-06),
  // and it can do it minutes after this card mounted — observed as late as line
  // 510 of a transcript. Nothing in this component asked for it, so main pushes
  // it; the header reserves its space either way, so a late arrival never
  // reflows the row.
  //
  // Bound to the CARD, not the live session: the label outlives a restart, and
  // this is also the echo of the user's own edit below (the rail shows the same
  // label and is not the caller when the grid is).
  React.useEffect(() => {
    if (!cardId) return;
    return window.switchboard.sessions.onTaskLabel?.((p) => {
      if (p.cardId === cardId) setTaskLabel(p.label ?? '');
    });
  }, [cardId]);

  // a dead session's card must be dismissable, not a stuck blank terminal
  React.useEffect(() => {
    if (!live) return;
    return window.switchboard.sessions.onExited((e) => {
      if (e.sessionId !== live.id) return;
      // ended on purpose, by a pick from this card's history (#1090)
      if (e.sessionId === switchingFrom.current) return;
      setEnded(endedBy(e));
      // The THIRD way a session's held requests stop being answerable, and the
      // one that reaches neither `forgetCardLiveIds` nor main's teardown (#239):
      // a session that dies on its own keeps its binding and its record until
      // the user restarts or closes the card. The exited overlay covers the
      // review bar for the MOUSE only — the Allow / Allow all / Deny buttons
      // stay mounted, tab-reachable and read out by a screen reader — so the
      // click this issue exists to prevent is still one Tab away. The CLI
      // process is gone, so nothing here can reach it: the honest thing is to
      // stop offering the question.
      //
      // THIS IS THE UI HALF ONLY. Main does not release a self-exited session's
      // holds — `unregisterSession` runs from `tearDownLive` and a plain exit
      // never gets there — so the parked request and its timer live on in main
      // until the 300s fail-open, and `sessions:pendingPermissions` goes on
      // advertising it to any card that mounts meanwhile. Closing that belongs
      // in main, next to `manager.onSessionExit`, and is not this change.
      setPermQueue((prev) => dropRetired(prev, e.sessionId));
    });
  }, [live]);

  // live token usage for this session (P2-E7-01), and — riding the same
  // snapshot — its transcript binding state (P2-E15-10)
  React.useEffect(() => {
    if (!live) return;
    return window.switchboard.sessions.onUsage((snap) => {
      const s = snap as {
        sessionId: string;
        usage: Usage;
        model?: string;
        estimateUsd?: number;
        cliCost?: CliCost;
        plan?: { total: number; completed: number; inProgress: number };
        binding?: BindingState;
        bindingDiag?: BindingDiagnostics;
      };
      if (s.sessionId !== live.id) return;
      // `cliCost` is taken straight from the snapshot, undefined included: a
      // `/clear` blanks it along with the token totals, and the card must stop
      // showing the discarded conversation's figure at the same moment (#787).
      // `estimateUsd` likewise: absent on this snapshot means no price NOW.
      setUsage({ usage: s.usage, model: s.model, estimateUsd: s.estimateUsd, cliCost: s.cliCost });
      setPlan(s.plan && s.plan.total > 0 ? s.plan : null);
      if (s.binding) setBinding({ binding: s.binding, bindingDiag: s.bindingDiag ?? null });
    });
  }, [live]);

  // WHICH MODEL this session is running (#746) — the picker's answer, not the
  // transcript's.
  //
  // Deliberately NOT `usage.model`, which is what the footer used to read: that
  // is the last-seen `message.model` on an assistant transcript line, kept for
  // cost estimation, and it cannot move until the session next REPLIES. So
  // switching model left the footer on the old name for a whole turn, which
  // reads as a switch that did not take. The cost figure still uses the
  // transcript's field, because "what was actually billed" is a transcript
  // question.
  //
  // PUSH PLUS PULL, and both are needed. The push only fires on a CHANGE, so a
  // card that mounts mid-session missed the announcement turns ago; the pull is
  // what makes an already-running session show its model at all. Same pairing,
  // and the same reason, as the binding effect directly below.
  // WHICH MODE THE SESSION SAYS IT IS IN (#1072). `live.autonomy` is the mode
  // it was STARTED at, and for every change we make that is the whole story —
  // a changed setting applies at the next start. But the CLI changes mode by
  // itself: approve a plan and it leaves plan mode, announcing it in a status
  // message. Until this existed nothing read that, and the header badge went on
  // saying **plan** over a session that had started asking about each write.
  // (That badge is gone, #1490; the composer chip reads this via `liveAutonomy`.)
  //
  // Push plus pull, cleared first, for exactly the reasons the model effect
  // below gives. `?.` on both calls: a window whose preload predates the
  // channel shows the started-at mode, as it always did (fail-open).
  const [liveMode, setLiveMode] = React.useState<AutonomyMode | null>(null);
  React.useEffect(() => {
    setLiveMode(null);
    if (!live) return;
    let alive = true;
    void window.switchboard.sessions.currentMode?.(live.id).then((raw) => {
      const m = answered(raw);
      if (alive) setLiveMode((prev) => prev ?? (isAutonomy(m) ? m : null));
    });
    const off = window.switchboard.sessions.onMode?.((m) => {
      if (m.sessionId === live.id && isAutonomy(m.mode)) setLiveMode(m.mode);
    });
    return () => {
      alive = false;
      off?.();
    };
  }, [live]);
  // WHICH CREDENTIAL THE SESSION SAYS IT BILLS (issue 1920): `none` on the
  // subscription, else where an API key came from, in the CLI's own word.
  // Push plus pull, cleared first, for the mode effect's reasons above: the
  // pull is what makes a reloaded window or a popout right, since the CLI
  // only says it on a turn's init. `?.` on both: a preload without the
  // channel shows no badge (fail-open, and quiet).
  const [apiKeySource, setApiKeySource] = React.useState<string | null>(null);
  React.useEffect(() => {
    setApiKeySource(null);
    if (!live) return;
    let alive = true;
    void window.switchboard.sessions.currentApiKeySource?.(live.id).then((raw) => {
      const s = answered(raw);
      if (alive) setApiKeySource((prev) => prev ?? (typeof s === 'string' ? s : null));
    });
    const off = window.switchboard.sessions.onApiKeySource?.((m) => {
      if (m.sessionId === live.id && typeof m.source === 'string') setApiKeySource(m.source);
    });
    return () => {
      alive = false;
      off?.();
    };
  }, [live]);
  // WHETHER FAST MODE SERVES THE SESSION (issue 1793): `on`, `cooldown` or
  // `off`, in the CLI's own word, off every turn's init and result. Push
  // plus pull, cleared first, exactly as the API-key source above and for
  // its reasons. `?.` on both: a preload without the channel shows no badge.
  const [fastModeState, setFastModeState] = React.useState<string | null>(null);
  React.useEffect(() => {
    setFastModeState(null);
    if (!live) return;
    let alive = true;
    void window.switchboard.sessions.currentFastMode?.(live.id).then((raw) => {
      const s = answered(raw);
      if (alive) setFastModeState((prev) => prev ?? (typeof s === 'string' ? s : null));
    });
    const off = window.switchboard.sessions.onFastMode?.((m) => {
      if (m.sessionId === live.id && typeof m.state === 'string') setFastModeState(m.state);
    });
    return () => {
      alive = false;
      off?.();
    };
  }, [live]);
  const [model, setModel] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!live) {
      setModel(null);
      return;
    }
    // Cleared FIRST: a restarted or resumed card gets a brand-new live id, and
    // carrying the previous session's model across would be the same staleness
    // this item exists to remove, just from a different direction.
    setModel(null);
    let alive = true;
    void window.switchboard.sessions.currentModel(live.id).then((raw) => {
      // `answered` launders a capability REFUSAL, whose `.ok` is `undefined`
      // and therefore falsy — an unlaundered read fails closed silently rather
      // than loudly. The house rule, enforced by `refusal-truthiness`.
      const m = answered(raw);
      // A push that landed while the pull was in flight is NEWER than the pull
      // — never let the older answer overwrite it.
      if (alive) setModel((prev) => prev ?? (typeof m === 'string' ? m : null));
    });
    const off = window.switchboard.sessions.onModel((m) => {
      if (m.sessionId !== live.id) return;
      setModel(m.model);
    });
    return () => {
      alive = false;
      off();
    };
  }, [live]);

  // Binding state for a card that MOUNTS after the fact: a session that failed
  // to bind ten minutes ago will never push another snapshot, and without this
  // pull its pane would claim "no conversation yet" for the rest of the run.
  React.useEffect(() => {
    if (!live) return;
    // Drop the OLD session's answer first. A card whose session was restarted
    // or resumed gets a brand-new live id, and without this the `prev ??`
    // below — which exists to protect a newer live push from a slower reply —
    // would preserve the DEAD session's state instead, so a fresh healthy
    // session would inherit the red "couldn't find this transcript" banner
    // from the one it replaced, with no push coming to clear it.
    setBinding(null);
    let cancelled = false;
    void window.switchboard.transcripts.binding(live.id).then((answer) => {
      // A live push that landed while this was in flight is NEWER than what we
      // asked for — it must not be overwritten by the reply.
      const b = answered(answer); // #440: a refusal is truthy, and has no `.binding`
      if (!cancelled && b) setBinding((prev) => prev ?? { binding: b.binding, bindingDiag: b.bindingDiag });
    });
    return () => {
      cancelled = true;
    };
  }, [live]);

  // git context (P2-E7-02): refresh when the card is shown and after each
  // turn ends (Stop -> done), since that's when files have changed
  const [git, setGit] = React.useState<GitStatusDto | null>(null);
  React.useEffect(() => {
    if (!live || !visible || !workFolder) return;
    let cancelled = false;
    const refresh = () => {
      void window.switchboard.git.status(workFolder).then((s) => {
        // `answered` BEFORE the cast (#650): `git:status` is declared
        // `Promise<unknown>`, and the brand cast into `GitStatusDto` is read
        // for `.files.length` by `GitContext` on the next render. Keeping the
        // previous status (or `null`, which draws no context line at all) is
        // the fail-open - a card must not lose its pane over a git read.
        const next = answered(s) as GitStatusDto | undefined;
        if (!cancelled && next) setGit(next);
      });
    };
    refresh();
    // No cast since #618: `onStatus` hands over a typed `StatusChange`, so
    // `to === 'done'` is checked against the union main can actually emit
    // rather than against `string` (which would have compiled for any typo).
    const off = window.switchboard.sessions.onStatus((change) => {
      if (change.sessionId === live.id && change.to === 'done') refresh();
    });
    return () => {
      cancelled = true;
      off();
    };
  }, [live, visible, workFolder]);

  // live status for the header pill (E8-05). Backend emits a `StatusChange`.
  // Spawn starts at the RECORD's status — never assume "working" (Dan
  // 2026-07-22: resumed sessions showed the working banner doing nothing).
  //
  // The `c as { …; to?: string }` cast this used to open with was #618's second
  // widening site, and the optional `to` in it was the tell: `to` is required
  // and is a `SessionStatus`, so the `if (s.to)` guard it forced was dead code
  // guarding against a shape main cannot send.
  React.useEffect(() => {
    if (!live) return;
    setStatus(live.status ?? 'starting');
    setStoppedBy(live.stoppedBy);
    const offStatus = window.switchboard.sessions.onStatus((change) => {
      if (change.sessionId !== live.id) return;
      setStatus(change.to);
      // leaving `done` is the next thing happening: the stop is history
      if (change.from === 'done') setStoppedBy(undefined);
    });
    // Who stopped the turn (issue 1706), often a beat after the `done` it
    // explains. Read as optional: the unit harnesses install partial bridges,
    // and a missing method must cost the card a word, never the card.
    const api = window.switchboard.sessions as Partial<typeof window.switchboard.sessions>;
    const offStopped = api.onStopped?.((stopped) => {
      if (stopped.sessionId === live.id) setStoppedBy(stopped.by);
    });
    return () => {
      offStatus();
      offStopped?.();
    };
  }, [live]);

  // inline approvals (E10-04): held PreToolUse requests for THIS card queue
  // into a review bar; allow-all answers future ones for the LIVE session
  // only (review P0#2 — a respawn must prompt again). A hold needs eyes, so
  // it surfaces the Session tab whatever tab is active (review P0#5).
  React.useEffect(() => {
    if (!cardId) return;
    // The RULE (and, since #310, the whole handler's wiring) lives in
    // `lib/held-permissions`; this is the adapter that hands it the card's
    // ports. See `intakePermission` for why the allow-all branch suppresses the
    // handoff bar on its way out.
    const enqueue = (r: IncomingPermission): void =>
      intakePermission(r, cardId, {
        isAllowAll: (sessionId) => sessionStore.isAllowAll(sessionId),
        decide: (requestId, decision) => {
          void window.switchboard.sessions.decidePermission(requestId, decision);
        },
        queue: (req) => setPermQueue((prev) => enqueueHeld(prev, req)),
        surface: () => setView(DEFAULT_PANEL_ID),
      });
    const offReq = window.switchboard.sessions.onPermissionRequest(enqueue);
    const offRes = window.switchboard.sessions.onPermissionResolved((r) => {
      setPermQueue((prev) => prev.filter((p) => p.requestId !== r.requestId));
    });
    // replay holds that arrived before this card subscribed (reload / mount
    // race) — a missed push must never park the CLI (review P0#3)
    // `answered` (#650): a refused replay would reach `.forEach` as the brand
    // and throw inside a `.then` driven with `void`. Replaying nothing is the
    // fail-open - the bar on each card still shows its own live request.
    void window.switchboard.sessions
      .pendingPermissions()
      .then((list) => (answered(list) ?? []).forEach(enqueue));
    return () => {
      offReq();
      offRes();
    };
    // setView identity is stable enough here; cardId is the real key (the
    // exhaustive-deps plugin isn't installed in this repo)
  }, [cardId]);
  // A held request belongs to the LIVE session that raised it and dies with it
  // (#239). Restart and the popout-close suspend both end the session while
  // leaving this component MOUNTED with its queue intact, so when main's release
  // is lost the next session's review bar opens holding the corpse's question:
  // `Allow` decides a request that no longer exists, and `Allow all` writes a
  // grant keyed by an id no map holds — #224's leak again, by user clicks.
  //
  // Main normally gets there first: tearing a session down releases what it is
  // holding (`tearDownLive` → `unregisterSession` / `forgetSession`) and the
  // resulting `permissionResolved` push is what usually empties this queue. This
  // is the renderer's OWN guarantee, not a second copy of that one, because
  // main's is explicitly best-effort — every step of `tearDownLive` is allowed
  // to fail and be skipped, and `tearDownStep`'s docblock names this exact
  // consequence: "a card showing a permission bar for a session that no longer
  // exists" (#219). A queue whose only correction arrives from another process
  // cannot repair itself when the correction is the thing that went missing.
  //
  // Local only — no `decidePermission` here. The request is already answered or
  // already dead; sending a verdict for it would be a decision the user never
  // made, aimed at a session that cannot receive it.
  React.useEffect(() => {
    return sessionStore.subscribeLiveRetired((liveId) => {
      setPermQueue((prev) => dropRetired(prev, liveId));
    });
  }, []);
  const decide = (
    decision: 'allow' | 'deny',
    allowAll = false,
    updatedInput?: unknown,
    /**
     * The user's objection text on a deny (#973). Threaded, not dropped — this
     * parameter was accepted the whole way down to `{ behavior: 'deny', message }`
     * for two epics and no renderer surface ever supplied one, which is the
     * entirety of why "deny with feedback" did not exist.
     */
    reason?: string,
    /** answer THIS request rather than the queue's head — see below */
    target?: IncomingPermission
  ): void => {
    // the head of the bar's OWN list, not of the raw queue: a grouped request
    // is answered on the grouped card, and this button must never decide one
    // the user cannot see (P2-E9-11)
    //
    // ⚠️ `target` OVERRIDES IT, and the honest reason is narrower than the one
    // review suggested. Every synchronous caller wants the head and passes
    // nothing. `approveFile` awaits an IPC round trip before answering, and the
    // queue CAN move in between (`permissionResolved` from an OS toast, the
    // batch card, the 300s fail-open; or `subscribeLiveRetired`) — but a
    // deferred `decide()` would still answer the right request, because it
    // closes over the `cardQueue` of the render the click happened in.
    // MEASURED: a test that moves the queue mid-flight passes with or without
    // this parameter.
    //
    // It is here anyway, and stays, because that safety is an accident of where
    // `decide` is declared. Anything that made it a `useCallback`, moved the
    // queue into a ref, or hoisted it would silently convert "the request the
    // user clicked" into "whatever is head now" — with no type error and no
    // failing test. One argument buys the invariant outright instead of
    // inheriting it from a closure.
    const head = target ?? cardQueue[0];
    if (!head) return;
    if (allowAll) {
      // main answers future gated calls at the server — no hold/event/beep
      // (P2 #19). The local set still drains anything ALREADY queued here.
      sessionStore.setAllowAll(head.sessionId);
      void window.switchboard.sessions.allowAllSession(head.sessionId);
    }
    // `updatedInput` is the answered `AskUserQuestion` input (#563) — undefined
    // for every other surface, and main ignores it for any tool but that one.
    void window.switchboard.sessions.decidePermission(head.requestId, decision, reason, updatedInput);
    // BY ID, not `slice(1)` (P2-E9-11). The head the user answered is the head
    // of the FILTERED list, and a grouped sibling ahead of it in the raw queue
    // makes those two different entries — `slice(1)` would answer this one and
    // silently delete that one, which is still held. See `dropAnswered`.
    // The resolved event prunes too; both are idempotent.
    setPermQueue((prev) => dropAnswered(prev, head.requestId));
  };

  /**
   * §5.16's middle rung (#974): grant this file for the live session, then
   * answer the request that asked about it.
   *
   * THE ORDER IS LOAD-BEARING AND IT IS "GRANT FIRST", as in `decide`'s allow-all
   * above: the CLI can raise its next gated call the instant this one is
   * answered, and a grant that landed after it would leave that call holding a
   * bar the user believed they had just dismissed for this file.
   *
   * ⚠️ NO OPTIMISTIC LOCAL COPY, unlike allow-all. `sessionStore.setAllowAll`
   * exists because the CARD'S OWN intake has to auto-allow a request that was
   * already in flight when the grant was made (`intakePermission`'s allow-all
   * branch), and that is a per-SESSION question the store can answer. A per-file
   * grant is a per-REQUEST question whose answer lives in main — main resolves
   * the path against the session's folder and folds it with the host's rule —
   * and a second copy of that arithmetic in the renderer is precisely how a
   * button would come to grant one path while the router matched another. The
   * cost is that a request ALREADY queued on this card still shows its bar; it
   * is one request, the user is looking at it, and answering it is one click.
   */
  const approveFile = (filePath: string): void => {
    const head = cardQueue[0];
    if (!head) return;
    void window.switchboard.sessions
      .allowFileForSession(head.sessionId, filePath)
      // Fail-open, and quietly: main logs the refusal with the reason. An
      // unresolvable path grants nothing, and the answer below still happens —
      // the user pressed a button that means "yes, and stop asking about this
      // file", and the half we can honour is the yes.
      .catch(() => null)
      // `head`, PASSED EXPLICITLY — see `decide`'s note. Today's closure would
      // get this right on its own; the argument is what stops a later refactor
      // taking that away in silence.
      .finally(() => decide('allow', false, undefined, undefined, head));
  };

  // Track popout location + implement the two dock-back semantics (E8-04):
  // the pop-out BUTTON toggling in keeps the session alive; the user closing
  // the OS window suspends it (keep the card + record, resume on reopen).
  React.useEffect(() => {
    const prev = { type: props.api.location.type as string };
    const d = props.api.onDidLocationChange(() => {
      const now = props.api.location.type as string;
      const wasPopout = prev.type === 'popout';
      prev.type = now;
      sessionStore.setPresentation(cardId, { poppedOut: now === 'popout' });
      // App quit tears popouts down — not a user close. If this ever loses the
      // race with beforeunload the only effect is the session ending a few ms
      // early: dropLive keeps the persisted record, so the card still resumes
      // next launch. Harmless either way (E8-04 review).
      if (sessionStore.isTearingDown()) return;
      const cameHome = wasPopout && now !== 'popout' && !!cardId;
      // THE NOTE THE SETTLE READS (#656/#657), taken before the guards below
      // because it is bookkeeping and not a decision, and because one of the
      // gestures they exclude — the lone ⤡ — is exactly one of these. See the
      // block comment on `settleDockedBackCards` for why this listener is the
      // one place the answer is still true.
      if (cameHome && isDockviewReturn(cardId)) noteCardCameHome(cardId);
      // hiding a popped-out card removes its panel, which closes the window —
      // that is US, not the user, and it must NOT suspend the session (E15-08)
      if (cardId && sessionStore.isHiding(cardId)) return;
      // ...and neither is a LADDER move (P2-E9-05), NOR EITHER ⤡ (E8-04,
      // #656). Moving a popped-out card into the grid to expand or stack it
      // takes its window down, which looks exactly like the user closing it —
      // and would suspend a session for a rung change. Since #656 both halves
      // of the dock-back button arm this flag as well, which is what replaced
      // E8-04's separate `markDockingBack`: one gesture, one mechanism, and
      // no flag left armed for a window that is going nowhere. Nothing marks
      // that flag any more, so it has gone from the store with it.
      if (cardId && sessionStore.isMoving(cardId)) return;
      if (cameHome) {
        // Nothing of ours is moving this card and it is out of its window: the
        // user closed it. Suspend, keeping the card and the record, so it
        // resumes when it is next looked at (E8-04).
        void window.switchboard.sessions.dropLive(cardId);
        sessionStore.forgetCardLiveIds(cardId);
        setLive(null);
        closedWithItsWindow(cardId);
      }
    });
    return () => d.dispose();
  }, [props.api, cardId]);

  const menuActions = React.useContext(SessionMenuActionsContext);
  const closeSelf = (): void => {
    const close = (): void => {
      const panel = props.containerApi.getPanel(props.api.id);
      if (panel) props.containerApi.removePanel(panel); // onDidRemovePanel -> closeCard
    };
    // nothing runs here, so nothing is asked, unless messages nobody has read go with it (issue 2377)
    if (!cardId || !menuActions?.askToClose || unreadLost(t, [cardId]) === '') return close();
    const loc = props.api.location;
    menuActions.askToClose(cardId, headerTitle, loc.type === 'popout' ? loc.getWindow() : undefined, close);
  };
  // The pop-out toggle is a MODULE function (P2-E15-08): a command may target a
  // card that is not mounted — hidden, or being rearranged by a layout mode —
  // so it cannot live in this component's closure. The header button and the
  // command path now call one implementation.
  const popOutToggle = (): void => {
    if (cardId) popOutCardPanel(props.containerApi, cardId);
  };

  /** A PM's: closing it is a question, as from its tab and its row (issue 2380). */
  const askToCloseSelf = (e: React.MouseEvent<HTMLElement>): void => {
    if (!cardId || !sessionStore.isProjectPm(cardId)) return closeSelf();
    void closeOrRemovePm(cardId, e.currentTarget.ownerDocument.defaultView ?? undefined, closeSelf);
  };

  const resumeSelf = (): void => {
    // clear the suspended gate; the lazy-spawn effect re-fires while visible
    sessionStore.setPresentation(cardId, { suspended: false });
    setEnded(null);
    spawning.current = false;
  };
  const restartSelf = (): void => {
    // drop the dead live session (keep the card record), then re-arm the lazy
    // spawn so the card respawns/resumes
    //
    // IT DELIBERATELY DOES NOT CLEAR THE NOT-STARTED MARK (#687). Try again is
    // one click from another refusal — a folder on a drive that is still not
    // plugged in — and clearing here would take the row out of the rail and put
    // it back a moment later, renumbering Ctrl+1..9 twice for nothing. So the
    // row survives the attempt, saying the last thing we actually know. The two
    // ends both close: the success branch of `sessions:create` clears the mark,
    // and the store's own dedupe (`publishSessions`) stops publishing our row
    // the moment main's list has the card — so a card that starts stops being
    // ours whether or not anything cleared it. A second refusal re-marks with
    // an identical row, which the store drops as a no-op.
    //
    // Both halves under ONE `if (cardId)` (#239). They used to disagree: main
    // was told unconditionally while the renderer only unbound `if (live)`,
    // which admits the state where main has torn the session down and this
    // store still holds its binding, its grant and — since this issue — its
    // queued holds. `forgetCardLiveIds` is idempotent, so the guard bought
    // nothing, and `cardId ?? ''` was a sweep for a card that cannot exist.
    if (cardId) {
      void window.switchboard.sessions.dropLive(cardId, true);
      sessionStore.forgetCardLiveIds(cardId);
    }
    // a PM whose board was opened without it (issue 2255) carries this gate too
    if (sessionStore.getPresentation(cardId).suspended) sessionStore.setPresentation(cardId, { suspended: false });
    setEnded(null);
    setLive(null);
    spawning.current = false;
  };
  /**
   * The same conversation in a new session: what the folder's own settings need
   * (`CardNotices`). Asked first when something is going on that would stop.
   */
  const reopenSelf = (go: () => Promise<boolean>): void => {
    const lost = unreadLost(t, [cardId ?? '']);
    const status = sessionStore.getState().sessions.find((s) => s.id === cardId)?.status;
    const busy = status === 'working' || status === 'needs-input' || status === 'needs-permission';
    const loc = props.api.location;
    const inWindow = loc.type === 'popout' ? loc.getWindow() : undefined;
    if ((busy || lost) && !nativeConfirm(t('folderSettings.reopenConfirm', { title: headerTitle }) + lost, inWindow)) return;
    void go().then((ok) => ok && restartNow.current());
  };
  // "Choose its new folder…" (issue 2190). Main moves the cards; the panels
  // here still carry the folder they start in, so each is told.
  const movedFolder = useMovedFolder({
    cardId,
    folder,
    popoutGroupId: () => popoutWindowKey(props.api.location.type === 'popout' ? props.api.group : null) ?? undefined,
    onMoved: (moved) => {
      for (const m of moved) {
        const panel = props.containerApi.getPanel(`session-${m.cardId}`);
        panel?.api.updateParameters({
          folder: m.folder,
          // a card made from a History pick that never started: main has no
          // record of where the conversation is filed, so the card says it
          ...(m.cardId === cardId && props.params?.resumeConversationId && !props.params.filedUnder
            ? { filedUnder: folder }
            : {}),
        });
      }
    },
    onStart: restartSelf,
    button: overlayBtn,
  });
  // A card that showed "its folder is gone" and has another one now starts
  // there, whichever card was asked. `restartSelf` is this render's own.
  const lastFolder = React.useRef(folder);
  React.useEffect(() => {
    if (lastFolder.current === folder) return;
    lastFolder.current = folder;
    if (ended?.kind === 'never-started' && (ended.folderMissing || (ended.asleep && cardAsleep?.failed))) restartSelf();
  }, [folder]);
  // Its drive did not answer: a disk that was asleep needs some ten seconds
  // (issue 2190). Main looks on, once for every card on it, and each starts
  // itself. Not for ever, and never while the user is choosing a folder here.
  const silent = ended?.kind === 'never-started' && ended.folderMissing?.noAnswer ? ended.folderMissing.folder : undefined;
  const looks = React.useRef(0);
  const [looking, setLooking] = React.useState(false);
  const choosing = React.useRef(false);
  choosing.current = movedFolder.busy || movedFolder.view !== null;
  const restartNow = React.useRef(restartSelf);
  restartNow.current = restartSelf;
  React.useEffect(() => {
    if (silent === undefined || looks.current >= 3) return;
    looks.current += 1;
    let on = true;
    setLooking(true);
    window.switchboard.sessions.driveAnswers(silent).then(
      (state) => {
        if (!on) return;
        setLooking(false);
        if (choosing.current) return;
        if (state === 'answers') restartNow.current();
        else if (state === 'drive-gone') setEnded({ kind: 'never-started', folderMissing: { folder: silent, drive: true } });
      },
      () => on && setLooking(false)
    );
    return () => {
      on = false;
      setLooking(false);
    };
  }, [ended]);
  // One overlay, two truths (#355). `endedCopy` picks the words; the buttons are
  // the same two either way — `restartSelf` re-arms the lazy spawn, which is
  // "start it again" for a session that died and "try that again" for one that
  // never got going. `maxInlineSize` matches the suspended overlay: the
  // never-started line is a sentence, not a code.
  const pmLoose = React.useSyncExternalStore((l) => sessionStore.subscribe(l), () => sessionStore.isPmOfNoProject(cardId));
  const endedNow: CardEnded | null =
    ended?.kind === 'never-started' && ended.pmStricter ? { ...ended, pmStricter: { ...ended.pmStricter, pmLoose } } : ended;
  const overlayCopy = endedNow ? endedCopy(endedNow) : null;
  /**
   * Where "Dispatch again" opens the dialog from (#1378): the session that sent
   * this card, if it is still running. Found by the card's own LINEAGE first —
   * card ids, which survive a resume and a relaunch — and by the live id main
   * recorded at prepare time second. `null` hides the button, and the sentence
   * above it still says where to go.
   */
  const redispatchSource = (): { id: string; name: string } | null => {
    const info = ended?.kind === 'never-started' ? ended.briefingExpired : undefined;
    if (!info) return null;
    const rows = sessionStore.getState().sessions;
    const parentCard = parentOf(sessionStore.getLineage(), cardId);
    const row =
      (parentCard ? rows.find((r) => r.id === parentCard) : undefined) ??
      (info.fromId ? rows.find((r) => r.liveId === info.fromId) : undefined);
    // through `cardHeaderTitle`, as the ⋯ menu and the palette do — a raw empty
    // stored title would name the new card "Code Reviewer of " (review)
    // a session that has become a PM is not dispatched from any more (issue 2259)
    if (!row?.liveId || isPmCard(row.id)) return null;
    return { id: row.liveId, name: cardHeaderTitle(row.title, undefined, row.folder) };
  };
  const redispatchFrom = overlayCopy?.redispatch ? redispatchSource() : null;
  // the way out for a session a PM started that cannot go on on its AI (issue 2344)
  const otherAi =
    cardId && cardProvider ? (
      <AiSwitchChip
        cardId={cardId}
        providerId={cardProvider}
        aiName={overlayCopy?.detailVars?.ai as string | undefined}
        onSwitch={switchAiHere}
        asButton={{ label: t('grid.otherAi'), style: overlayBtn(false) }}
      />
    ) : null;
  // ...and the one word the header above it wears (#606)
  const pill = ended ? endedPill(ended) : null;
  const endedOverlay = overlayCopy ? (
    // `card-overlay` (#358): the SEEN panel, as opposed to the card's live
    // region, which now holds the same words for the screen reader. A bare
    // `getByText('Session suspended')` matches both — an sr-only element is
    // 1×1 and clipped, which Playwright still counts as visible — so a spec
    // that means the panel has to say so. Same reason `view-tabs` carries one.
    <div data-testid="card-overlay">
      {overlayCopy.chooseFolder && movedFolder.view ? (
        movedFolder.view
      ) : (
      <>
      <div style={{ color: 'var(--text)', fontSize: 13, marginBlockEnd: 4 }}>{t(overlayCopy.heading)}</div>
      <div
        style={{
          color: 'var(--muted)',
          fontSize: 11,
          marginBlockEnd: 12,
          // three buttons are wider than two, and the sentence holds a path
          maxInlineSize: overlayCopy.chooseFolder ? 340 : 260,
          ...(overlayCopy.chooseFolder ? { overflowWrap: 'anywhere', marginInline: 'auto' } : {}),
        }}
      >
        {t(overlayCopy.detail, overlayCopy.detailVars)}
        {looking && <div style={{ marginBlockStart: 6 }}>{t('grid.notStartedLooking')}</div>}
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
        {overlayCopy.action && (
          <button
            onClick={() => {
              looks.current = 0;
              restartSelf();
            }}
            disabled={movedFolder.busy}
            style={overlayBtn(true)}
          >
            {t(overlayCopy.action)}
          </button>
        )}
        {overlayCopy.chooseFolder && (
          <button
            ref={movedFolder.chooseRef}
            data-testid="card-choose-folder"
            onClick={movedFolder.choose}
            disabled={movedFolder.busy}
            style={overlayBtn(false)}
          >
            {t(overlayCopy.chooseFolder)}
          </button>
        )}
        {/* ...and for a PM whose AI did not start, or stopped: it is a PM on any of them (issue 2345) */}
        {(overlayCopy.otherAi || (isPm && ended)) && otherAi}
        {/* the briefing expired (#1378): the same dialog, from the same session,
            on the same role — a NEW card; this one is then only for closing */}
        {overlayCopy.redispatch && redispatchFrom && (
          <button
            data-testid="card-dispatch-again"
            onClick={() => {
              const from = redispatchSource();
              if (!from) return;
              const info = ended?.kind === 'never-started' ? ended.briefingExpired : undefined;
              openDispatchDialog?.(from, {
                into: props.api.location.type === 'popout' ? props.api.group : null,
                ...(info?.templateId ? { templateId: info.templateId } : {}),
              });
            }}
            title={t('grid.dispatchAgainHint', { from: redispatchFrom.name })}
            style={overlayBtn(true)}
          >
            {t(overlayCopy.redispatch)}
          </button>
        )}
        {/* the AI a dispatch chose is gone (#1318): one press to where it is
            set up again, then Try again carries the kept briefing */}
        {overlayCopy.aiSettings && (
          <button
            data-testid="card-open-ai-settings"
            // a popped-out card: Settings is the main window's, which comes
            // forward with it (#1745)
            onClick={(e) =>
              openSettingsFrom(e.currentTarget, MANAGE_AIS_TAB, undefined, { via: 'card-ai-settings' })
            }
            style={overlayBtn(false)}
          >
            {t(overlayCopy.aiSettings)}
          </button>
        )}
        {/* THE WAY BACK (#1294): a card switched to an AI that would not run
            here is one press from the AI it came from, in the conversation it
            had there — never stranded on a Retry that keeps failing. */}
        {cardSwitchBack && (
          <button
            data-testid="card-switch-back"
            onClick={() =>
              void switchAiHere(cardSwitchBack.providerId, true).then((next) => {
                if (next.kind === 'notice') setSwitchBackNotice(t(next.key, { ai: cardSwitchBack.name }));
              })
            }
            // "resumes" only when there IS a conversation to go back to (§5.5)
            title={t(cardSwitchBack.resumes ? 'aiSwitch.switchBackHint' : 'aiSwitch.switchBackFreshHint', {
              ai: cardSwitchBack.name,
            })}
            style={overlayBtn(false)}
          >
            {t('aiSwitch.switchBack', { ai: cardSwitchBack.name })}
          </button>
        )}
        {/* it crashed, and it is still counted for that: the way out of the
            counts for someone who wants neither a restart nor the card gone
            (issue 2334). It goes once it has been pressed. */}
        {cardCall === 'crashed' && (
          <button
            data-testid="card-crash-seen"
            title={t('grid.crashSeenHint')}
            onClick={() => dismissWaiting(cardId)}
            style={overlayBtn(false)}
          >
            {t('rail.menuSeen')}
          </button>
        )}
        <button onClick={askToCloseSelf} style={overlayBtn(false)}>
          {t('grid.close')}
        </button>
      </div>
      {overlayCopy.chooseFolder && movedFolder.notice && (
        <div role="status" style={{ color: 'var(--status-crashed-ink)', fontSize: 11, marginBlockStart: 8 }}>
          {movedFolder.notice}
        </div>
      )}
      </>
      )}
      {switchBackNotice && (
        <div role="status" style={{ color: 'var(--status-crashed-ink)', fontSize: 11, marginBlockStart: 8, maxInlineSize: 260 }}>
          {switchBackNotice}
        </div>
      )}
      {isPm && <OwedToClosedPm cardId={cardId} />}
      {/* messages another session sent after it ended (#1634): they wait here
          until a Restart, then in the composer for the user's Enter */}
      <WaitingOnClosedCard cardId={cardId} button={isPm ? t(overlayCopy.action ?? 'pm.closed.open') : undefined} />
      <UnsentToClosedPm cardId={cardId} />
      <NotSentByEndedSession sessionId={ended?.kind === 'exited' ? live?.id : undefined} />
    </div>
  ) : null;
  // A closed PM says that it is the PM that is closed, and never "Resume": that
  // is the word for paused work (issue 2380).
  const suspendedOverlay = suspended ? (
    <div data-testid="card-overlay">
      <div style={{ color: 'var(--text)', fontSize: 13, marginBlockEnd: 4 }}>
        {t(isPm ? 'pm.closed.title' : 'grid.suspended')}
      </div>
      <div style={{ color: 'var(--muted)', fontSize: 11, marginBlockEnd: 12, maxInlineSize: 260, marginInline: 'auto' }}>
        {t(isPm ? 'pm.closed.body' : 'grid.suspendedHint')}
        {isPm && <PausedInClosedPm cardId={cardId} />}
      </div>
      {isPm && <OwedToClosedPm cardId={cardId} />}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
        <button onClick={resumeSelf} style={overlayBtn(true)}>
          {t(isPm ? 'pm.closed.open' : 'grid.resume')}
        </button>
        {isPm ? (
          <button onClick={(e) => void removePm(cardId, e.currentTarget.ownerDocument.defaultView ?? undefined)} style={overlayBtn(false)}>
            {t('pm.close.remove')}
          </button>
        ) : (
          <button onClick={closeSelf} style={overlayBtn(false)}>
            {t('grid.close')}
          </button>
        )}
      </div>
      {/* messages other sessions sent while it was closed (#1634) */}
      <WaitingOnClosedCard cardId={cardId} button={isPm ? t('pm.closed.open') : undefined} />
      <UnsentToClosedPm cardId={cardId} />
    </div>
  ) : null;
  // ...and what the card's live region says about whichever of them is up
  // (#358). Computed from the same three values the branch below switches on,
  // through the one function that knows their order.
  const said = overlaySaid({ live: !!live, suspended, ended: endedNow, pm: isPm });
  /**
   * §5.8's maximize, verbatim: "double-click a session header (or one command)
   * toggles maximize and restores the prior layout on repeat". The command is
   * the keyboard path — hiding chrome never removes capability, and a
   * double-click has none.
   *
   * Anything in the header that owns its own clicks keeps them: the task label
   * is click-to-edit and the buttons act on one press, so a second press there
   * is not a request to rearrange the workspace. Controls opt out by BEING one
   * (a button, a field) or by marking themselves — the marker is what covers
   * the click-to-edit task label, which is a plain span and would otherwise
   * depend on React having swapped its input in between the two clicks.
   *
   * One handler for both headers this card can draw (#216): the suspended one
   * has no controls to exempt today, and the exemptions are the part that must
   * not be re-derived if it ever grows one.
   *
   * A dialog or popover drawn INSIDE the header (the History window, a
   * confirm box) is exempt by its role, not by remembering the marker (#1724):
   * its plain rows and text are not header, and a double-click on one is a
   * pick, never a request to hide every other session. The marker stays for
   * the header's own non-control parts (the task label) and for older dialogs
   * that carry it already.
   */
  const maximizeOnDoubleClick = (e: React.MouseEvent): void => {
    const el = e.target as HTMLElement;
    if (el.closest(NO_MAXIMIZE_TARGETS)) return;
    if (cardId) toggleMaximizeCard(props.containerApi, cardId);
  };
  // ONE identity for whichever header is drawn (§5.11). The live session's copy
  // first — it is the record this card is bound to right now — and the card
  // record's copy under it, which is the one that still exists when the session
  // does not. They cannot disagree for long (main reuses `prior?.identity` on
  // every resume), but they DO differ for a frame or two: a card restored at
  // boot renders before the first `sessions:cards` push lands, and reading only
  // one of them there is a grey border that pops to the real accent in front of
  // the user.
  const headerAccent = live?.accent ?? cardAccent;
  const headerProvider = live?.providerId ?? cardProvider;
  // The Changes tab's badge. THE THIRD READER OF `git:status` (#785 review) —
  // `unreadable` arrives with `files: []`, so this quietly counts zero, which is
  // the same silence `GitContext` chooses on purpose and is therefore right by
  // accident rather than by decision. Named here so the NEXT state added to the
  // DTO is not landed on unnoticed: anything that should not be counted has to
  // be checked for, not inferred from an empty array.
  const changed = git?.unreadable ? 0 : (git?.files.length ?? 0);
  // Contributed view tabs (§5.23). The strip and the panel bodies below both
  // render from this list, so a new tab is a contribution plus a bootstrap
  // line — this file is not edited again.
  const pmItems = usePmItemCount(cardId);
  // The board is the project's: it is there without the PM's session (issue
  // 2255). It says so, with one button that starts the PM, or the way to the
  // Session tab when there is more to it than one press. Not "Resume": the board
  // has a button of that name, which lets paused work go on.
  const pmIdle = ended?.kind === 'never-started' && !!ended.pmIdle;
  const sleeping = ended?.kind === 'never-started' && !!ended.asleep;
  const toSessionTab = (): void => setView(DEFAULT_PANEL_ID);
  // what this session has to tell its user beside its conversation, in every
  // state the card has a header in (issue 2334)
  const [noticeMark, setNoticeMark] = React.useState<HTMLElement | null>(null);
  const cardNotices = cardId ? (
    <CardNotices
      cardId={cardId}
      title={headerTitle}
      visible={visible}
      asking={cardCall === 'needs'}
      mark={noticeMark}
      showConversation={toSessionTab}
      reopen={reopenSelf}
    />
  ) : null;
  const pmAway: PmAway | undefined =
    pmItems === undefined || !(ended || (!live && suspended))
      ? undefined
      : pmIdle
        ? { why: 'not-started', label: t('pmBoard.away.write'), run: toSessionTab }
        : !ended
          ? { why: 'not-running', label: t('pmBoard.away.start'), run: resumeSelf }
          : overlayCopy?.action
            ? { why: 'not-running', label: t('pmBoard.away.start'), run: () => ((looks.current = 0), restartSelf()) }
            : { why: 'not-running', label: t('pmBoard.away.look'), run: toSessionTab };
  /** What a card without a session shows, with the board beside it when it is a PM's. */
  const besideBoard = (said: React.JSX.Element): React.JSX.Element =>
    pmAway ? (
      <PmAwayTabs
        cardId={cardId}
        title={headerTitle}
        view={view}
        onView={setView}
        onKeys={onTabKeys}
        tabStyle={(selected) => vtabStyle(selected, false, headerAccent)}
        visible={visible}
        colorScheme={docTheme().colorScheme}
        away={pmAway}
      >
        {said}
      </PmAwayTabs>
    ) : (
      said
    );
  const panelCtx: PanelContext = {
    pmItems,
    pmAway,
    sessionId: live?.id ?? '',
    cardId,
    // The store's answer first; `props.api.title` only as the boot-order net
    // (a card mounts before the first `setSessions` lands). Deliberately NOT
    // falling through to `folder` after that: an absolute path is a poor thing
    // to hear announced, and a panel with no title at all says the honest
    // generic instead.
    title: cardTitle ?? props.api.title,
    visible,
    dockEpoch,
    // where the agent works (#1616), so every panel follows it into a worktree
    folder: workFolder,
    ...docTheme(),
    status,
    // Why the session controls are locked, or null (#903). NOT derivable from
    // `status` alone — see `sessionControlLock` — so the card computes it and
    // every panel that offers those controls obeys the card's answer.
    controlsLock,
    transport: live?.transport,
    autonomy: cardAutonomy,
    liveAutonomy: liveMode ?? undefined,
    // The picker's answer FIRST, the transcript's as the fallback (#746).
    //
    // Not `model` alone, and the difference is a whole transport: `StreamModel`
    // is fed only from the stream's `model` events (`main/index.ts`), so a **Terminal-mode
    // session never produces one at all** — and neither does a stream session
    // before its first `system:init`, which includes every resumed card at the
    // moment it appears (`priorModel` seeds `usage` for exactly that reason).
    // Reading `model` alone would have replaced "stale for one turn" with
    // "blank for ever, for anyone not in Direct mode", which is the worse lie.
    //
    // The order is what keeps the fix: `noteSet` runs synchronously inside the
    // `sessions:setModel` handler, so a switch has already pushed before any
    // usage snapshot could answer, and the stale value can never win.
    model: model ?? usage?.model,
    // what the CLI said it bills (issue 1920); the footer decides the badge
    apiKeySource: apiKeySource ?? undefined,
    // whether fast mode serves it (issue 1793); the footer decides the badge
    fastModeState: fastModeState ?? undefined,
    binding: binding?.binding,
    bindingDiag: binding?.bindingDiag ?? null,
    changed,
    waiting: heldCount,
    approval: perm,
    approvalQueued: Math.max(0, cardQueue.length - 1),
    approvalBatched: permBatched,
    onDecide: decide,
    onAllowFile: approveFile,
    onSetAutonomy: setCardAutonomyTo,
    standingGrants,
    onStopAllowAll: live ? stopAllowAll : undefined,
    providerId: live?.providerId ?? cardProvider,
    onSwitchAi: cardId ? switchAiHere : undefined,
    setView,
  };
  const panels = panelsFor(rendererRegistry, panelCtx);
  // is the find bar open on THIS card? (P2-E17-02) — published by the Ctrl+F
  // command, which runs in App's keydown handler and cannot reach this tree
  const findBar = React.useSyncExternalStore(subscribeFindBar, findBarState);
  // ids for the tab <-> panel wiring (#197). `useId` because a workspace shows
  // many cards at once and every one of them renders the same four tab names —
  // hand-rolled ids would collide the moment a second card is open, and an
  // `aria-controls` pointing at another card's panel is worse than none.
  const tabsId = React.useId();
  const tabId = (id: string): string => `${tabsId}tab-${id}`;
  const tabPanelId = (id: string): string => `${tabsId}panel-${id}`;
  // The persisted view id may name a panel that no longer exists (an id from a
  // removed contribution, or a future one — both outlive a ui blob), or one
  // that is currently disabled (Changes on a card whose folder went away).
  // Either way, fall back to the first panel rather than rendering a blank
  // card with no tab highlighted and nothing to explain it.
  const active = panels.find((p) => p.id === view && panelEnabled(p, panelCtx)) ?? panels[0];

  /**
   * The tablist's arrow keys (#197). Focus moves; Enter/Space select — manual
   * activation, because arrowing past Changes must not build a Monaco diff for
   * a tab the user is only walking through (see lib/tabstrip-keys).
   *
   * The DOM is the list, exactly as the feed's navigation does it: the strip
   * already holds every tab in the order the eye reads them, and a registry of
   * our own would only be a second copy to get out of step with §5.23's
   * contributions.
   */
  const onTabKeys = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    // `ownerDocument`, NOT the global `document`: a popped-out card portals this
    // whole strip into another window, whose focus the main document knows
    // nothing about. With the global, every arrow in a popout would compute
    // `current = -1` and Enter would find no tab at all — while preventDefault
    // had already eaten the button's own activation, leaving the popout's tabs
    // strictly worse off than before the tablist existed.
    const doc = e.currentTarget.ownerDocument;
    const tabs = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]'));
    const action = tabStripAction(e.key, {
      count: tabs.length,
      current: tabs.indexOf(doc.activeElement as HTMLElement),
    });
    if (!action) return;
    e.preventDefault();
    if (action.kind === 'focus') {
      tabs[action.index].focus();
      return;
    }
    const id = (doc.activeElement as HTMLElement | null)?.dataset.vtab;
    const p = panels.find((x) => x.id === id);
    // a "soon" tab is in the walk but has nothing to show yet
    if (p && panelEnabled(p, panelCtx)) setView(p.id);
  };

  return (
    <div
      style={{
        blockSize: '100%',
        background: 'var(--card-bg)',
        color: 'var(--muted)',
        fontSize: 11,
        position: 'relative',
        display: 'flex',
      }}
    >
      {/* THE CARD'S ONE LIVE REGION (#358). Both overlays used to appear in
          silence — the panel is the whole message, and a user not sitting on
          this card was told nothing when a session died, refused to start, or
          suspended.

          `role="status"`, which is polite by definition and is how the rest of
          this app spells a live region (PreflightBanner, WorkspaceNoticeBanner,
          the rail's move notice). `aria-live="polite"` alongside it is strictly
          redundant and written anyway, belt-and-braces, since the attribute is the part a reader recognises, and
          the one thing this element must never quietly stop being is live.

          Polite and not `alert`/assertive: a card stopping is worth knowing and
          is not worth cutting across the sentence someone is in the middle of.

          The region is rendered HERE, unconditionally, rather than on the
          overlay's own container. That is the whole trick and it is not
          cosmetic: a live region INSERTED already holding its text is announced
          by almost nothing, and every overlay in this file mounts with its
          words in the same commit (a whole branch of the tree swaps). Putting
          the role on the overlay would look like a fix and announce nothing.
          The card root is the one element that outlives every branch, so a
          region parked here exists — empty — from the card's first frame, and
          the overlay's arrival is a text change INSIDE it, which is the
          mutation screen readers watch. `e2e/session.spec.ts` asserts that
          emptiness on a live card, which is the only assertion in the suite
          that fails if someone "tidies" this into `{said && <div …>}`.

          Deliberately NO one-commit `spoken` defer, unlike PreflightBanner. That
          trick exists to make a region announce state that was already true at
          mount; here that would be wrong. `suspended` comes off the store, so a
          restored card mounts already suspended — and eight restored cards
          announcing themselves at boot is noise, not news. Falling out of the
          plain read: a state that CHANGES while the card is up is announced, one
          that was already true when it mounted is not. `ended` starts null in
          every case, so it is always the first kind.

          It names the session first. With several cards up, "Session ended" on
          its own does not say whose — the same reason #196 named each card's
          conversation landmark. Three block children rather than one joined
          string: no ICU fragment-concatenation, and the reader gets a pause
          between the name, the heading and the sentence. Known and accepted:
          `role="status"` is atomic, so RENAMING a card while its panel is up
          re-reads the whole thing. Rare, harmless, and cheaper than memoising
          around it.

          The words are duplicated in the visible panel below, and that is
          accepted rather than papered over: `aria-hidden` on the panel's text
          would leave the overlay with NOTHING in the accessibility tree if this
          region ever regressed — strictly worse than today's bug. The buttons
          are not repeated here; they are focusable and announce themselves. */}
      <div role="status" aria-live="polite" data-testid="card-announcer" style={srOnly}>
        {said ? (
          <>
            <div>{headerTitle}</div>
            <div>{t(said.heading)}</div>
            <div>{t(said.detail, said.detailVars)}</div>
          </>
        ) : null}
      </div>
      {live ? (
        <div style={cardColumn}>
          {/* card header (.chead) — accent border, identity, status, window controls */}
          <div
            data-testid="card-header"
            title={t('layout.maximizeHint')}
            onDoubleClick={maximizeOnDoubleClick}
            style={cheadStyle(headerAccent)}
          >
            {/* WHICH AI, FIRST (#1293, the mockup's screen 1): the same icon and
                ring the tab above draws, standing still — the pill at the end
                of this row says the state in a word, as it always has. */}
            <AiBadge
              providerId={headerProvider}
              status={shownStatus}
              call={cardCall}
              spin={false}
              extraArgs={cardExtraArgs}
            />
            {/* THE NAME, FIRST AND BOLD (#1405, reversing #905's "no name
                here"): "<name> · <task label>", so the pane under a tab says
                whose it is. */}
            <HeaderSessionName name={headerTitle} />
            {/* Remote Control is on (#1782): said beside the name it is listed under */}
            {cardId && <RemoteControlBadge cardId={cardId} />}
            {taskLabel && !editingLabel && (
              <span aria-hidden style={{ flexShrink: 0, color: 'var(--text)', fontSize: 11 }}>
                {t('grid.headerNameSeparator')}
              </span>
            )}
            {editingLabel ? (
              <input
                autoFocus
                data-no-maximize
                defaultValue={taskLabel}
                onBlur={(e) => {
                  const v = e.target.value.trim();
                  setTaskLabel(v);
                  if (cardId) void window.switchboard.sessions.setTaskLabel(cardId, v);
                  setEditingLabel(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                  if (e.key === 'Escape') setEditingLabel(false);
                }}
                style={{
                  background: 'var(--panel)',
                  color: 'var(--text)',
                  border: '1px solid var(--control-edge)',
                  borderRadius: 4,
                  fontSize: 11,
                  fontFamily: 'var(--font-ui)',
                  minInlineSize: 140,
                }}
              />
            ) : (
              <span
                data-no-maximize
                // A stable handle: the label's TEXT is the thing under test in
                // e2e/task-label.spec.ts, and §5.11 has it render in the rail
                // as well — so locating it by its words finds two elements.
                data-testid="card-task-label"
                onClick={() => setEditingLabel(true)}
                title={t('grid.taskLabelHint')}
                style={{
                  cursor: 'text',
                  // free to shrink beside the name (#1405), never to push the
                  // buttons out
                  minInlineSize: 0,
                  fontSize: 11,
                  lineHeight: 1.35,
                  fontFamily: 'var(--font-ui)',
                  // #905: the label sits on the identity wash, where only
                  // `--text` is AA; the empty prompt gets its own field instead
                  ...(taskLabel ? { color: 'var(--text)' } : cheadPrompt),
                  // #877: up to `labelLines`, not one ellipsised line. A longer
                  // label is the point now — the model is asked for a phrase
                  // rather than six words — and a header that shows only the
                  // first forty characters of it is the old problem with more
                  // words behind it.
                  //
                  // ⚠️ THIS CAN MAKE THE HEADER TALLER, which pushes the card's
                  // content down. That is the cost of the owner's "both
                  // surfaces" call, and `compact` restores exactly the old
                  // single-line behaviour for anyone who does not want it.
                  display: '-webkit-box',
                  WebkitLineClamp: labelLines,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                }}
              >
                {taskLabel || t('grid.taskLabelEmpty')}
              </span>
            )}
            <span style={{ flex: 1, minInlineSize: 8 }} />
            {/* No mode badge here (#1490). The header used to repeat the mode
                (plan / auto-edit / full-auto, and "ask · allow all") that the
                chip under the prompt box already shows and sets; Dan removed
                it so the task label gets the width. The chip is now the one
                place a never-asks session is flagged in warning ink. */}
            <span ref={setNoticeMark} style={{ display: 'contents' }} />
            <StatusPill
              status={headerPill.status}
              label={t(headerPill.labelKey)}
              // what it is waiting on, when that is background work (#1752)
              title={headerPill.status === 'background' ? backgroundTooltip(t, headerBackground) : undefined}
              // WAITING IS A BUTTON HERE (#1413): a click dismisses it — the
              // tint, the word and every count, on every surface at once. Only
              // a finished turn: `headerPill.status` is the shown one, so an
              // ended session (its own pill) and a dismissed one (calm) are not
              {...(headerPill.status === 'done' && cardId
                ? {
                    onDismiss: () => dismissWaiting(cardId),
                    dismissLabel: t('rail.dismissWaiting', { name: headerTitle }),
                    dismissHint: t('rail.dismissWaitingHint'),
                  }
                : {})}
            />
            {/* §5.8's ladder, one rung down (P2-E9-05). A mouse gesture for the
                thing the two bindings and the palette also do — the card gives
                its slot back and becomes a row in the collapsed strip, still
                running, one click from coming straight back here. */}
            {/* §5.33's entry point on the card: this folder's past
                conversations. Picking one opens a NEW card resumed into it —
                this card is never re-pointed, because "go back to a previous
                session" must not cost the one you are in.

                `data-no-maximize` for the reason the task label carries it: the
                header's double-click maximizes, and a button that opens a modal
                must not also be a way to swallow the layout. */}
            {/* §5.5's CONTEXT CHIP (P2-E11-10) — the handle for the signature
                gesture: drag it onto another session's prompt box and that
                session is offered this one's context at a chosen fidelity.

                ONLY ON A CARD WITH A LIVE SESSION, which this arm already
                guarantees. A package is built by resolving a LIVE id
                (`sessionContext` → `summariesFrom`), and a suspended card has
                none — so a chip there would be a handle on nothing, and the
                drop would fail at the far end for a reason the user could not
                have guessed from a control that looked ready.

                `data-no-maximize` for the reason the task label carries it: the
                header's double-click maximizes, and starting a drag from a
                child that also swallows clicks must not fold the workspace.

                A REAL BUTTON SINCE #851, and still the drag handle. It was a
                span, on the reasoning that it was a handle rather than a
                control — which left dragging as the ONLY way to start the
                gesture, against §5.32's fifth rule. Now a click, Enter or Space
                opens the "Hand this session's context to…" picker, and the drag
                is the mouse's shortcut past it. `draggable` on a `button` was
                the worry the old comment named; in Electron's Chromium it
                drags, and `context-drop.spec` performs a real pointer drag from
                this element so that stays a measured fact. The header is a
                role-less `div`, so this is not a control inside a control. */}
            <button
              ref={contextChip}
              type="button"
              data-testid="card-context-chip"
              data-no-maximize
              draggable
              onDragStart={(e) => {
                // The LIVE id, which is what `resolve` matches first and
                // exactly. The card title would be ambiguous precisely when it
                // matters — two checkouts of one repo share a name, and that is
                // the ordinary way to end up with two sessions worth handing
                // context between.
                e.dataTransfer.setData(CONTEXT_DND_TYPE, live.id);
                // `copy`, not `move`: the source session keeps its context. A
                // `move` cursor over the target would promise otherwise.
                e.dataTransfer.effectAllowed = 'copy';
              }}
              onClick={() => {
                if (cardId) openHandoffPicker(cardId);
              }}
              aria-haspopup="dialog"
              title={t('grid.contextChipHint')}
              aria-label={t('grid.contextChipHint')}
              style={{
                fontSize: 9.5,
                fontFamily: 'var(--font-mono)',
                color: 'var(--muted)',
                background: 'var(--panel2)', // its own field on the wash (#905)
                border: '1px solid var(--border)',
                borderRadius: 'var(--radius-chip)',
                paddingInline: 5,
                paddingBlock: 1,
                cursor: 'grab',
                flexShrink: 0,
                lineHeight: 'inherit',
              }}
            >
              {t('grid.contextChip')}
            </button>
            {handoffOpen && cardId && (
              <ContextHandoffPicker
                fromName={headerTitle}
                // Read when it opens, in RAIL order: the order the user already
                // knows the sessions in, and the order Ctrl+1..9 counts.
                targets={handoffTargets(sessionStore.getRailOrder().flat, cardId).map((s) => ({
                  id: s.id,
                  title: s.title,
                  folder: s.folder,
                }))}
                onCancel={closeHandoffPicker}
                onChoose={(target) => requestHandoff(target, live.id)}
                fallbackFocus={() => contextChip.current}
              />
            )}
            {/* the sticky note, placement D: a chip that opens it in a popover */}
            {/* and the automatic waiting note's own yellow chip (#1544 part 4) */}
            {cardId && <SessionBackgroundChip cardId={cardId} />}
            {cardId && <SessionWaitingChip cardId={cardId} aiName={noteAiName || undefined} />}
            {cardId && <SessionNoteChip cardId={cardId} />}
            {cardId && (
              // placements A and C live on the Session tab: show it first, or
              // the editor would open hidden behind Changes
              <NoteButton cardId={cardId} onOpen={() => setView(DEFAULT_PANEL_ID)} />
            )}
            <button
              data-testid="card-history"
              data-no-maximize
              onClick={() => {
                setHistoryNotice(undefined);
                setHistoryStop(null);
                setHistoryOpen(true);
              }}
              title={t('sessionHistory.open')}
              aria-label={t('sessionHistory.open')}
              style={cheadBtn}
            >
              {t('sessionHistory.openIcon')}
            </button>
            {historyOpen && folder && (
              <SessionHistoryDialog
                open
                folder={folder}
                // the second tab: this session's own prompts (#1237)
                promptSession={live?.id ?? ''}
                cardId={cardId ?? undefined}
                notice={historyNotice}
                onClose={() => {
                  setHistoryStop(null);
                  setHistoryGone(null);
                  setHistoryOpen(false);
                }}
                confirm={
                  historyGone
                    ? goneFolderQuestion(historyGone, t, {
                        reopen: (target) => {
                          const gone = historyGone;
                          setHistoryGone(null);
                          setHistoryOpen(false);
                          void addSessionCardTo(props.containerApi, target, {
                            into: poppedOut ? props.api.group : null,
                            resumeConversationId: gone.nativeId,
                            filedUnder: gone.folder,
                          });
                        },
                        choose: () => {
                          const gone = historyGone;
                          if (choosingGone.current) return;
                          choosingGone.current = true;
                          void (async () => {
                            const picked = answered(
                              await window.switchboard.sessions
                                .pickFolder(popoutWindowKey(poppedOut ? props.api.group : null) ?? undefined)
                                .finally(() => {
                                  choosingGone.current = false;
                                })
                            );
                            if (typeof picked !== 'string' || !picked) return; // cancelled: still asking
                            setHistoryGone(null);
                            setHistoryOpen(false);
                            void addSessionCardTo(props.containerApi, picked, {
                              into: poppedOut ? props.api.group : null,
                              resumeConversationId: gone.nativeId,
                              filedUnder: gone.folder,
                            });
                          })();
                        },
                        cancel: () => setHistoryGone(null),
                      })
                    : historyStop
                    ? {
                        title: t('sessionHistory.stopTitle'),
                        // NAMED, so the question is about one conversation and
                        // says which — "that conversation" could be any row.
                        message: t(
                          historyStop.busy === 'working' ? 'sessionHistory.stopWorking' : 'sessionHistory.stopWaiting',
                          { name: historyStop.description?.trim() || t('sessionHistory.stopUnnamed') }
                        ),
                        confirmLabel: t('sessionHistory.stopConfirm'),
                        cancelLabel: t('sessionHistory.stopCancel'),
                        // THE YES: the same request again, carrying it. Main
                        // still checks everything else first, so a pick that
                        // can no longer be opened is refused with the session
                        // untouched — and that reason is then what is shown.
                        onConfirm: () => {
                          const { conversationId, description } = historyStop;
                          setHistoryStop(null);
                          openHere(conversationId, true, description);
                        },
                        onCancel: () => setHistoryStop(null),
                      }
                    : undefined
                }
                onPick={(pick) => {
                  // IN THIS CARD (#1090, §5.33 as amended 2026-10-04). The owner
                  // picked from a card's history and found himself in a second
                  // session he had not asked for — so a pick made HERE replaces
                  // this card's conversation. The one it was in stays in history.
                  //
                  // A conversation from ANOTHER project still gets a card of its
                  // own: a card is bound to its folder, and a session cannot be
                  // moved to a different one.
                  // ITS FOLDER IS GONE (#1643): ask where to reopen it.
                  if (pick.folderGone) {
                    setHistoryStop(null);
                    setHistoryGone(pick);
                    return;
                  }
                  setHistoryGone(null);
                  if (!cardId || !samePickFolder(pick.folder, folder)) {
                    setHistoryStop(null);
                    setHistoryOpen(false);
                    void addSessionCardTo(props.containerApi, pick.folder, {
                      into: poppedOut ? props.api.group : null,
                      resumeConversationId: pick.nativeId,
                    });
                    return;
                  }
                  // a different row picked while a question was up answers it "no"
                  setHistoryStop(null);
                  openHere(pick.nativeId, false, pick.description);
                }}
              />
            )}
            <button
              data-testid="card-collapse"
              onClick={() => cardId && setCardLadder(props.containerApi, cardId, 'collapsed')}
              title={t('ladder.collapse')}
              aria-label={t('ladder.collapse')}
              style={cheadBtn}
            >
              {t('ladder.collapseIcon')}
            </button>
            {/* #531. ONLY while this card is out in its own window: the main
                window has `+ session` in its own chrome, and a second ⊕ on
                every card header there would be clutter offering nothing new.
                A popout has no chrome of ours at all — dockview adopts the
                group's DOM into an otherwise empty document — so the card
                header is the only surface in that window we can put it on.

                It names its OWN group rather than asking which window has
                focus: a click IS the answer to "where", and inferring it back
                from focus would be strictly worse information. */}
            {poppedOut && (
              <>
                {/* The error rides WITH the ＋, inside the same guard: dock the
                    card back and this header is in the main window, where the
                    grid's own banner is the right surface and a leftover line
                    about a folder you picked in another window is noise. */}
                {cardError && (
                  <span
                    role="status"
                    data-testid="card-new-session-error"
                    style={{
                      color: 'var(--status-crashed-ink)',
                      // its own field (#905): the ink is 3.31:1 on nordic's wash
                      background: 'var(--panel2)',
                      borderRadius: 'var(--radius-chip)',
                      paddingInline: 5,
                      fontSize: 10,
                    }}
                  >
                    {cardError}
                  </span>
                )}
                <button
                  data-testid="card-new-session"
                  onClick={() => {
                    setCardError(null); // a retry starts clean
                    void newSessionIn(props.containerApi, props.api.group, setCardError, (folder, into) =>
                      beginNaming(props.containerApi, folder, { into }, setCardNaming)
                    );
                  }}
                  title={t('grid.newSessionHere')}
                  aria-label={t('grid.newSessionHere')}
                  style={cheadBtn}
                >
                  {t('grid.newSessionHereIcon')}
                </button>
                {/* In THIS window's body, not inside the header: the header's
                    tooltip and dockview's view transforms are no place for a
                    modal (`inWindowOf`, the grid path's own answer). */}
                {cardNaming &&
                  inWindowOf(
                    props.api.group,
                    <NameSessionDialog
                      key={`${cardNaming.folder}|${cardNaming.initial}`}
                      folder={cardNaming.folder}
                      initial={cardNaming.initial}
                      check={checkNewSessionTitle}
                      onCancel={() => setCardNaming(null)}
                      claudeOptions={offersClaudeOptions()}
                      onConfirm={(name, claudeExtraArgs) => {
                        setCardNaming(null);
                        addNamedSessionCard(props.containerApi, cardNaming, name, setCardError, claudeExtraArgs);
                      }}
                    />
                  )}
              </>
            )}
            <button onClick={popOutToggle} title={poppedOut ? t('grid.dockIn') : t('grid.popOut')} style={cheadBtn}>
              {poppedOut ? t('grid.dockInIcon') : t('grid.popOutIcon')}
            </button>
            <span
              style={{ position: 'relative' }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setMenuOpen(false);
                  setConfirmClear(false);
                  // back to the button that opened it (#1168). The manual now
                  // sends a keyboard user into this menu for two settings, and
                  // closing it used to drop them on the page with nowhere to be.
                  e.currentTarget
                    .querySelector<HTMLElement>('[data-testid="card-menu-button"]')
                    ?.focus();
                }
              }}
            >
              <button
                data-testid="card-menu-button"
                /* THE MENU BUTTON SAYS WHEN SOMETHING IS STANDING (#974). A
                   session under "Always allow" cannot ask, so it has no other
                   way to tell you why it stopped — which is the half of the
                   one-way-door defect that is invisible even once a revoke
                   exists. The marker is in the NAME as well as the glyph:
                   a coloured dot alone is not information. */
                title={standingCount > 0 ? t('grants.menuHint', { count: standingCount }) : t('grid.menu')}
                aria-label={standingCount > 0 ? t('grants.menuHint', { count: standingCount }) : t('grid.menu')}
                onClick={() => {
                  setMenuOpen((o) => !o);
                  setConfirmClear(false);
                }}
                style={{ ...cheadBtn, position: 'relative' }}
              >
                {t('grid.menuIcon')}
                {standingCount > 0 && (
                  <span
                    data-testid="card-menu-grant-dot"
                    aria-hidden="true"
                    style={{
                      position: 'absolute',
                      insetBlockStart: 1,
                      insetInlineEnd: 1,
                      inlineSize: 5,
                      blockSize: 5,
                      borderRadius: '50%',
                      background: 'var(--status-working)',
                    }}
                  />
                )}
              </button>
              {menuOpen && (
                <>
                  {/* click-away closes; sits under the menu itself.

                      ABOVE THE DOCK'S SPLITTERS, both of them (#695). The bars
                      between cards have a `z-index` (theme/dockview-tokens.css),
                      and nothing between here and them makes a layer of its own,
                      so at 30 and 31 a splitter was drawn OVER the menu: an entry
                      lying on the line between two rows could not be clicked
                      (found by e2e/card-menu-fit.spec.ts). It went unnoticed
                      while the menu could only hang inside its own card. */}
                  <div
                    onClick={() => setMenuOpen(false)}
                    style={{ position: 'fixed', inset: 0, zIndex: CARD_MENU_Z - 1 }}
                  />
                  <div
                    // NAMES this menu (#903). Its Clear and Compact entries now
                    // share their accessible names with the composer's buttons
                    // one row down, which is the point — they are the same two
                    // actions — but it leaves "the button called Clear
                    // conversation" ambiguous to a test. A spec that means the
                    // MENU one scopes to this.
                    data-testid="card-menu"
                    ref={cardMenuBox}
                    style={{
                      // FIXED, and placed from the button's box (#695). It used
                      // to be `absolute` under the button, inside the card: on
                      // a short window split into rows the bottom card's menu
                      // ran a hundred pixels off the window, and its last
                      // entries could not be reached. `placeMenuAtBox` puts it
                      // under the button, or over it, or lets it scroll.
                      position: 'fixed',
                      insetInlineStart: cardMenuPlace?.insetInlineStart ?? 0,
                      insetBlockStart: cardMenuPlace?.insetBlockStart ?? 0,
                      maxBlockSize: cardMenuPlace?.maxBlockSize,
                      // the cap is on the WHOLE box, edge and padding included:
                      // without this it is ten pixels taller than the room it
                      // was given, off the window or over the button (review)
                      boxSizing: 'border-box',
                      overflowY: 'auto',
                      // measured before it is shown: one frame at the wrong
                      // place would be a visible jump
                      visibility: cardMenuPlace ? 'visible' : 'hidden',
                      zIndex: CARD_MENU_Z,
                      minInlineSize: 200,
                      background: 'var(--panel)',
                      border: '1px solid var(--border)',
                      borderRadius: 8,
                      boxShadow: 'var(--tab-lift)',
                      padding: 4,
                      fontSize: 11,
                      fontFamily: 'var(--font-ui)',
                    }}
                  >
                    {/* session controls send the REAL slash command to the
                        session, on whichever transport it is on (#381 — they
                        went straight to the PTY before, and did nothing at all
                        in Direct mode). Locked while 'starting' — the CLI may
                        still be in a startup TUI dialog the composer can't see
                        (§5.10 startup-dialog rule) — and once the session is
                        dead (crashed/exited): the send would be a silent no-op.
                        'done' stays live — the session is idle, not gone. */}
                    {confirmClear && !controlsLocked ? (
                      <div style={{ padding: '4px 8px' }}>
                        <div style={{ color: 'var(--text)', marginBlockEnd: 6 }}>
                          {t('grid.menuClearConfirm')}
                        </div>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            onClick={() => {
                              void clearConversation(live.id);
                              setMenuOpen(false);
                              setConfirmClear(false);
                            }}
                            style={menuConfirmBtn(true)}
                          >
                            {t('grid.menuClearGo')}
                          </button>
                          <button onClick={() => setConfirmClear(false)} style={menuConfirmBtn(false)}>
                            {t('grid.menuClearCancel')}
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        {/* THE TRANSPORT SWITCH WAS HERE (#153), AND IS GONE
                            (#873, owner call 2026-09-19): *"we don't need the
                            option to switch to Terminal in the menu."* With it
                            went its pending-restart affordance, which existed
                            only because a switch needed a way to take effect.

                            The transport itself is untouched: `setTransport`
                            still exists on the IPC channel, and
                            `SWITCHBOARD_TRANSPORT=pty` still reaches the PTY,
                            which E18-16 requires while Direct mode is under
                            test. What is gone is the user-facing choice — so a
                            card's transport is now the Direct default unless a
                            developer overrides it for the whole app. */}
                        {/* A STATEFUL entry, not a command — a screen reader
                            has to be told this one has an on/off, and the box
                            glyph is the same fact for everyone else (never
                            color alone, §5.32).

                            `aria-pressed`, NOT `menuitemcheckbox`, and the
                            difference is the container: this dropdown is a
                            plain div of buttons with only Escape on it. A
                            `menuitemcheckbox` is only valid when a `role=menu`
                            OWNS it, and in this codebase a `role=menu` is a
                            promise of roving arrow keys the rail's menu keeps
                            (#197) and this one does not — claiming the role
                            here would announce a menu that the arrows then
                            refuse to walk. A toggle button is valid in any
                            container and carries the same state. Promoting
                            this whole menu to a real APG menu is worth doing,
                            but it is a menu-wide job, not this checkbox's.

                            Not locked with the session controls above: those
                            type a slash command into a live CLI, this writes a
                            preference, and a suspended or crashed card is
                            exactly when you want to arm it. */}
                        {rulesApi && (
                          <button
                            aria-pressed={notifyWhenDone}
                            data-testid="card-notify-when-done"
                            onClick={toggleNotifyWhenDone}
                            title={t('grid.menuNotifyWhenDoneHint')}
                            style={menuItemStyle(false)}
                          >
                            <span aria-hidden="true" style={{ marginInlineEnd: 6 }}>
                              {notifyWhenDone ? t('grid.checkedIcon') : t('grid.uncheckedIcon')}
                            </span>
                            {t('grid.menuNotifyWhenDone')}
                          </button>
                        )}
                        {/* P2-E11-05. The same toggle-button shape as the entry
                            above and for the same reasons — including NOT being
                            locked with the session controls: it is a preference,
                            and setting up a pipeline before the session starts is
                            a normal thing to do. The hint quotes the loop
                            breaker's real numbers, from the constant main
                            enforces. */}
                        {canAcceptSiblings && (
                          <button
                            aria-pressed={acceptSiblings}
                            data-testid="card-accept-siblings"
                            onClick={toggleAcceptSiblings}
                            title={t('grid.menuAcceptFromSiblingsHint', {
                              count: AUTO_ACCEPT_LIMIT,
                              minutes: Math.round(AUTO_ACCEPT_WINDOW_MS / 60_000),
                            })}
                            style={menuItemStyle(false)}
                          >
                            <span aria-hidden="true" style={{ marginInlineEnd: 6 }}>
                              {acceptSiblings ? t('grid.checkedIcon') : t('grid.uncheckedIcon')}
                            </span>
                            {t('grid.menuAcceptFromSiblings')}
                          </button>
                        )}
                        {/* Fork this conversation into a new session (§5.5
                            Level 3, P2-E11-12). EXPERIMENTAL.

                            ABSENT, NOT DISABLED, when the experiment is off —
                            the item's done-when, and the right call for an
                            experiment: a greyed entry advertises a feature the
                            user cannot evaluate and invites a support question
                            answered with "yes, but not really".

                            Gated on a NATIVE CONVERSATION ID and not merely on
                            a live session, for the context chip's reason one
                            door along: the CLI announces no id until the
                            session has one, so a card that has taken no turn
                            has nothing to fork FROM, and a control that looked
                            ready would fail at the far end for a reason the
                            user could not have guessed.

                            A COMMAND, not a toggle — it makes a new card — so
                            it reads as an action and its hint says what will
                            happen, the lesson #153 taught the transport entry. */}
                        {forkOn && live?.nativeSessionId && folder && (
                          <button
                            data-testid="card-fork"
                            onClick={() => {
                              // A NEW card, in this card's own folder, placed
                              // the way the history picker places one: into
                              // this window when the card is popped out, and by
                              // the grid's own rules when it is not (#531).
                              //
                              // The menu SHUTS first (#695): a new card moves
                              // this one, and a menu that is now placed in the
                              // window rather than under its button would be
                              // left where the button used to be.
                              setMenuOpen(false);
                              void addSessionCardTo(props.containerApi, folder, {
                                into: poppedOut ? props.api.group : null,
                                forkFrom: {
                                  sourceSessionId: live.nativeSessionId!,
                                  sourceFolder: folder,
                                },
                              });
                            }}
                            title={t('grid.menuForkHint')}
                            style={menuItemStyle(false)}
                          >
                            {t('grid.menuFork')}
                          </button>
                        )}
                        {/* This card's sound (P2-E14-05a). A COMMAND, not a
                            toggle — it has eight states, not two — so it says
                            what it is now and what clicking does, the lesson
                            #153 taught the transport entry two items up. */}
                        {/* §5.15 Trigger 1 — hand this session's work to a fresh
                            session in a role (P2-E13-03).

                            ONE ROW, not a submenu with a row per template, and
                            that is the decision this menu makes. §5.15 writes the
                            gesture as "Dispatch → <template>", which reads like a
                            submenu — but the dialog behind this row is where the
                            TASK LINE is, and #947's measurement says the task
                            statement is `"do it."` for any session started from a
                            slash command. A submenu would let someone dispatch a
                            clean-room reviewer past that in one click. The palette
                            still names each template (`session.dispatch.*`), which
                            is where "→ <template>" lives; both land in the same
                            dialog.

                            Gated on a LIVE session, like the fork entry above and
                            for the same reason one door along: there is nothing to
                            hand over from a session that does not exist yet, and a
                            control that looked ready would fail at the far end. Not
                            gated on `controlsLocked` — that lock is about typing
                            into THIS session's CLI, and a dispatch writes to a
                            different session entirely. Dispatching a review of work
                            a crashed session finished is a reasonable thing to do.

                            NOT ON A PM (issue 2259): it is handed work and starts
                            the sessions for it itself. A plain session of its
                            project has "Hand to the PM…" here instead. */}
                        {live?.id && !isPmCard(cardId) && (
                          <button
                            data-testid="card-dispatch"
                            onClick={() => {
                              setMenuOpen(false);
                              // `headerTitle`, NOT the task label. Found in review:
                              // the first version passed `cardHeaderTitle(taskLabel,
                              // …)`, so the dialog header and the new card's title
                              // read "Code Reviewer of Add keyboard nav to the rail"
                              // — a mutable auto-generated label rather than the
                              // session's NAME, and a different answer from the one
                              // the palette path gives for the same card.
                              openDispatchDialog?.(
                                { id: live.id, name: headerTitle },
                                { into: poppedOut ? props.api.group : null }
                              );
                            }}
                            title={t('dispatch.menuHint')}
                            style={menuItemStyle(false)}
                          >
                            {t('dispatch.menu')}
                          </button>
                        )}
                        {cardId && live?.id && pmsToHandTo(cardId).length > 0 && (
                          <button
                            data-testid="card-hand-to-pm"
                            onClick={(e) => {
                              setMenuOpen(false);
                              void handToPm(cardId, e.currentTarget.ownerDocument.defaultView ?? undefined);
                            }}
                            title={t('pm.hand.menuHint')}
                            style={menuItemStyle(false)}
                          >
                            {t('pm.hand.menu')}
                          </button>
                        )}
                        {/* Remote Control (#1782): reachable from the phone.
                            Only for an AI that declares the control, and only
                            while the session can take a control request. */}
                        {live?.id && !controlsLocked && aiControls?.has.includes('remoteControl') && (
                          <RemoteControlMenuRows
                            liveId={live.id}
                            cardId={cardId}
                            onDone={() => setMenuOpen(false)}
                            itemStyle={menuItemStyle}
                          />
                        )}
                        {cardId && (
                          // #1608: the session's folder in the user's editor.
                          // Read when the menu opens, so a choice made in
                          // Settings since is what it offers.
                          <button
                            data-testid="card-open-editor"
                            disabled={!editorAvailable()}
                            onClick={() => {
                              openFolderInEditor(cardId);
                              setMenuOpen(false);
                            }}
                            title={editorAvailable() ? undefined : t('editor.noEditor')}
                            style={menuItemStyle(!editorAvailable())}
                          >
                            {t('editor.openFolder')}
                          </button>
                        )}
                        {soundsApi && cardSound && (
                          <button
                            data-testid="card-sound"
                            onClick={cycleSound}
                            title={t('grid.menuSoundHint')}
                            style={menuItemStyle(false)}
                          >
                            {t('grid.menuSound', {
                              // "Automatic (Knock)" while nobody has chosen —
                              // naming the cue you will actually hear, because
                              // "Automatic" alone answers the wrong question.
                              now: cardSound.pinned
                                ? t(`sounds.${cardSound.id}`)
                                : t('sounds.autoNow', { name: t(`sounds.${cardSound.id}`) }),
                              next: soundName(nextCardSound(cardSound)),
                            })}
                          </button>
                        )}
                        {/* The setting about THIS session (#1168): when it
                            needs you. It moved here from the left list's
                            right-click menu so that menu could be the same
                            short one the strip has. Not locked with the session
                            controls: it writes a preference, not a slash
                            command. */}
                        {cardId && (
                          <>
                            <div style={{ borderBlockStart: '1px solid var(--border)', marginBlock: 3 }} />
                            <CardPolicyRows cardId={cardId} />
                          </>
                        )}
                        {/* §5.16's door back out (#974). ALWAYS rendered for a
                            live session, empty or not — the defect being fixed
                            is a grant you cannot see, and a section that showed
                            up only when there was something in it would be
                            indistinguishable from the feature not existing.
                            NOT locked with the session controls below: those
                            type a slash command into a live CLI, this takes back
                            a permission, and a card whose session is wedged is
                            exactly when you want to be able to. */}
                        <div style={{ borderBlockStart: '1px solid var(--border)', marginBlock: 3 }} />
                        <StandingGrantsSection liveId={live.id} grants={standingGrants} />
                        <div style={{ borderBlockEnd: '1px solid var(--border)', marginBlock: 3 }} />
                        <button
                          disabled={slashLocked}
                          title={noSlashCommands ?? t(lockReasonKey(controlsLock) ?? 'grid.menuClearHint')}
                          data-unavailable={noSlashCommands !== null ? 'slashCommands' : undefined}
                          onClick={() => setConfirmClear(true)}
                          style={menuItemStyle(slashLocked)}
                        >
                          {t('grid.menuClear')}
                        </button>
                        <button
                          disabled={slashLocked}
                          title={noSlashCommands ?? t(lockReasonKey(controlsLock) ?? 'grid.menuCompactHint')}
                          data-unavailable={noSlashCommands !== null ? 'slashCommands' : undefined}
                          onClick={() => {
                            void compactConversation(live.id);
                            setMenuOpen(false);
                          }}
                          style={menuItemStyle(slashLocked)}
                        >
                          {t('grid.menuCompact')}
                        </button>
                      </>
                    )}
                  </div>
                </>
              )}
            </span>
          </div>
          {/* the sticky note, placement B: one line under the title bar (#1544) */}
          {cardId && <SessionNoteLine cardId={cardId} aiName={noteAiName || undefined} />}
          {/* the plan's usage limit, only while the AI says it is reached, and
              the user's own "Continue when it resets" (issue 1607) */}
          <UsageLimitLine sessionId={live.id} ended={ended !== null} />
          {cardNotices}
          {/* view tabs (.vtabs). Order/default per DESIGN §5.10: Feed is the
              first tab and the eventual default view — it's a "soon" placeholder
              until the Feed renderer lands (E12), so Terminal is the interim
              default. Terminal + Diff are live today. */}
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-end',
              gap: 3,
              paddingInline: 8,
              paddingBlock: 0,
              paddingBlockStart: 5,
              borderBlockEnd: '1px solid var(--border)',
              background: 'var(--panel2)',
            }}
          >

            {/* A REAL tablist (#197). Only the tabs are inside it — the plan
                counter and the git chip share the strip's row but are
                readouts, and a tablist that contained them would be
                telling a screen reader they are tabs. */}
            <div
              role="tablist"
              // dockview publishes a `tablist` of its own for the session cards,
              // so "the tab strip" is ambiguous to a role query — the testid is
              // how a spec names THIS one
              data-testid="view-tabs"
              aria-label={t('grid.viewTabs')}
              onKeyDown={onTabKeys}
              // the strip's own focus bookkeeping: the roving stop follows
              // whichever tab the arrows put focus on, and goes back to the
              // selected one the moment focus leaves the strip entirely
              onFocus={(e) => setTabFocus((e.target as HTMLElement).dataset.vtab ?? null)}
              onBlur={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget)) setTabFocus(null);
              }}
              // THE TABS KEEP THEIR SIZE, AND THE READOUTS GIVE WAY (#1083). This
              // was `minInlineSize: 0`, so on a narrow card the strip shrank
              // while its tabs did not: the last one was drawn straight over the
              // plan counter beside it. The tabs are how you get around the card
              // and the readouts are things to glance at, so it is the readouts
              // that are cut short — see the wrapper below.
              style={{ display: 'flex', alignItems: 'flex-end', gap: 3, flexShrink: 0 }}
            >
              {panels.map((p) => {
                const on = panelEnabled(p, panelCtx);
                const badge = panelBadge(p, panelCtx);
                const selected = active?.id === p.id;
                // a disabled panel still SHOWS — §5.8: you can always see what
                // exists, even when it isn't ready. It stays a tab, and stays in
                // the arrow-key walk, with `aria-disabled` rather than the
                // `disabled` attribute: the whole point is that you can find out
                // it exists, and `disabled` would take it out of the strip.
                return (
                  <button
                    key={p.id}
                    type="button"
                    role="tab"
                    id={tabId(p.id)}
                    data-vtab={p.id}
                    aria-selected={selected}
                    aria-disabled={on ? undefined : true}
                    // only tabs whose panel is actually in the DOM point at one:
                    // a keepMounted panel is always there (merely hidden), the
                    // rest mount only while selected, and an `aria-controls`
                    // naming an element that does not exist is a dead end
                    aria-controls={selected || p.keepMounted ? tabPanelId(p.id) : undefined}
                    // The roving tab stop a tablist owes: one Tab reaches the
                    // strip, arrows move inside it. It follows FOCUS, not
                    // selection — with manual activation the two come apart the
                    // moment you arrow anywhere, and a stop left behind on the
                    // selected tab would lose your place on the way back in.
                    tabIndex={(panels.some((q) => q.id === tabFocus) ? tabFocus : active?.id) === p.id ? 0 : -1}
                    title={on ? undefined : t(p.disabledTitleKey ?? 'grid.viewSoon')}
                    style={vtabStyle(selected, !on, live.accent)}
                    onClick={() => on && setView(p.id)}
                  >
                    {t(p.titleKey)}
                    {badge !== null && (
                      <span style={{ color: 'var(--status-working-ink)', marginInlineStart: 4 }}>{badge}</span>
                    )}
                  </button>
                );
              })}
            </div>

            <span style={{ flex: 1, minInlineSize: 8 }} />
            {/* The readouts, as ONE item that may be narrower than what is in it
                (#1083). On a card with room this changes nothing. On a narrow
                one the branch name shortens first (it is the only one that
                already knows how, in `GitContext`), then the row is cut at its
                end — and nothing wraps onto a second line or lands on a tab. */}
            <span
              data-testid="view-readouts"
              style={{
                display: 'flex',
                alignItems: 'flex-end',
                gap: 3,
                flex: '0 1 auto',
                minInlineSize: 0,
                overflow: 'hidden',
                whiteSpace: 'nowrap',
              }}
            >
              {plan && (
                <span
                  title={t('grid.planTitle')}
                  style={{
                    color: 'var(--status-working-ink)',
                    fontSize: 10,
                    fontFamily: 'var(--font-mono)',
                    flexShrink: 0,
                  }}
                >
                  {t('grid.plan', { done: plan.completed, total: plan.total })}
                </span>
              )}
              <GitContext status={git} worktree={movedTo} />
              <CacheCountdownChip sessionId={live.id} running={!ended} />
              {/* NO USAGE STRIP HERE, SINCE #1145 — retired from the header by
                  owner directive (2026-10-07), "for now": the tokens, the
                  thinking share and the spend are to come back somewhere else.
                  The strip component itself was deleted (issue 1961, owner
                  decision); the `usage` state above is kept (it still seeds
                  the model chip). Do not restore it here as a regression —
                  DESIGN §5.13 records the decision. */}
            </span>
          </div>
          {/* active view */}
          <div style={{ flex: 1, minBlockSize: 0, position: 'relative' }}>
            {/* the sticky note, placement C: taped over the conversation's corner */}
            {cardId && active?.id === DEFAULT_PANEL_ID && (
              <SessionNoteCorner cardId={cardId} aiName={noteAiName || undefined} />
            )}
            {panels.map((p) =>
              // keepMounted panels stay in the tree and hide; everything else
              // mounts only while it is the active tab. Nothing claims the flag
              // since #873 took the Terminal panel (which would otherwise have
              // lost its xterm view), so today this is the second branch every
              // time — the first is kept for the next panel that needs it
              // a contributed panel that throws must cost that panel, not the
              // window — there is no other error boundary in the renderer
              p.keepMounted ? (
                <div
                  key={p.id}
                  role="tabpanel"
                  id={tabPanelId(p.id)}
                  aria-labelledby={tabId(p.id)}
                  style={{ blockSize: '100%', display: active?.id === p.id ? 'block' : 'none' }}
                >
                  <ContributionBoundary id={p.manifest.id}>
                    {p.render({ ...panelCtx, visible: visible && active?.id === p.id })}
                  </ContributionBoundary>
                </div>
              ) : active?.id === p.id ? (
                // the mounted-only panels get the same wrapper, so the tab that
                // named it has something to name (a ContributionBoundary is not
                // an element and cannot carry the role)
                <div
                  key={p.id}
                  role="tabpanel"
                  id={tabPanelId(p.id)}
                  aria-labelledby={tabId(p.id)}
                  style={{ blockSize: '100%' }}
                >
                  <ContributionBoundary id={p.manifest.id}>
                    {p.render({ ...panelCtx, visible })}
                  </ContributionBoundary>
                </div>
              ) : null
            )}
            {/* Session find (P2-E17-02, §5.31). It lives in THIS card, over
                THIS card's active panel — which is what makes "Ctrl+F never
                matches text in another session" a fact about the wiring
                rather than a filter someone has to maintain. Absolutely
                positioned inside this already-relative box, so opening it
                moves nothing underneath. */}
            {findBar.openOn === cardId && active && (
              <FindBar
                sessionId={live.id}
                cardId={cardId}
                panelId={active.id}
                panelTitleKey={active.titleKey}
              />
            )}
            {/* not over a PM's board, which says it for itself */}
            {endedOverlay && !(pmAway && active?.id === BOARD_PANEL_ID) && <div style={overlayBackdrop}>{endedOverlay}</div>}
          </div>
        </div>
      ) : suspended ? (
        <div style={cardColumn}>
          {/* THE SUSPENDED CARD'S HEADER (#216). A restored-not-yet-resumed
              session drew no header at all, so §5.8's "double-click a session
              header toggles maximize" had nothing to land on — the one gesture
              in the ladder that a suspended card could not be given, while the
              binding and the palette command worked on it the whole time. The
              manual had to write that exception down; this is the exception
              going away.

              The SUSPENDED-APPROPRIATE SUBSET of the live header, and nothing
              else: identity (the accent — §5.11's one identity — and the
              name, back since #1405), the
              state in a word, and the maximize gesture. Deliberately NOT the
              controls: the collapse/pop-out/⋯ buttons act on a running session,
              and the two things this card genuinely offers — Resume and Close —
              are already the overlay's own buttons, two centimetres below.
              Repeating them in the header would be a second way to do the same
              thing on the smallest surface the card has.

              The pill says `suspended` from the branch rather than from the
              status state, which is still whatever the session last reported
              (or `starting`, for a card restored this launch). Same token the
              rail row and the urgency lamp use for this card right now —
              presentStatus is the one vocabulary, so the card cannot look like
              two different states in two places. */}
          <div
            data-testid="card-header"
            title={t('layout.maximizeHint')}
            onDoubleClick={maximizeOnDoubleClick}
            style={cheadStyle(headerAccent)}
          >
            <AiBadge providerId={headerProvider} status={isPm ? 'closed' : 'suspended'} call={cardCall} spin={false} />
            <HeaderSessionName name={headerTitle} />
            <span style={{ flex: 1, minInlineSize: 8 }} />
            <span ref={setNoticeMark} style={{ display: 'contents' }} />
            <StatusPill status="suspended" label={t(isPm ? 'status.closed' : 'status.suspended')} />
          </div>
          {cardNotices}
          {besideBoard(<div style={{ ...overlayBackdrop, position: 'relative', flex: 1 }}>{suspendedOverlay}</div>)}
        </div>
      ) : ended ? (
        // spawn/resume failed before a terminal existed — still recoverable, and
        // this is the branch a never-started card lands on (#355)
        <div style={cardColumn}>
          {/* THE ENDED CARD'S HEADER (#606) — the last card state that drew
              none, and the same gap #216 closed for suspended.

              WHICH CARD THIS IS, precisely: one whose session NEVER STARTED.
              A session that ran and then died keeps its record (`onExited`
              sets `ended` and leaves `live` alone, on purpose), so it renders
              through the live arm above with the header it always had. This arm
              is the `live === null && ended` one, and until now it drew the
              overlay and nothing else — so §5.8's "double-click a session header
              toggles maximize" had no target on it, while `Ctrl+Shift+M` and the
              palette command worked on it the whole time. A gesture that works
              from the keyboard and not from the mouse, on one card state out of
              four, is exactly the kind of exception the manual ends up writing
              down.

              WHAT THE GESTURE DOES HERE: the full maximize, since #687. A card
              whose `sessions:create` was refused used to be in no session list,
              so `lib/layout-mode`'s `heldMaximize` resolved a maximize on it to
              nobody and the sweep declined it. The store gives such a card a row
              now, so it is in rail order and a maximize resolves like any other
              (SessionGrid.test's #687 block holds both halves of that).

              Deliberately the SAME subset as the suspended header, through the
              same module-scope pieces (`cheadStyle`, `maximizeOnDoubleClick`):
              identity, the state in a word, and the
              maximize target — and no controls. Restart/Try again and Close are
              the overlay's own buttons a couple of centimetres below, and a
              header copy of them would be a second way to do the same thing on
              the smallest surface the card has. */}
          <div
            data-testid="card-header"
            title={t('layout.maximizeHint')}
            onDoubleClick={maximizeOnDoubleClick}
            style={cheadStyle(headerAccent)}
          >
            <AiBadge
              providerId={headerProvider}
              // the rail's twin of the pill's never-started word (#687)
              status={sleeping ? 'asleep' : ended?.kind === 'never-started' ? 'not-started' : pill?.status}
              call={cardCall}
              spin={false}
            />
            <HeaderSessionName name={headerTitle} />
            <span style={{ flex: 1, minInlineSize: 8 }} />
            <span ref={setNoticeMark} style={{ display: 'contents' }} />
            {pill && <StatusPill status={pill.status} label={t(sleeping && cardAsleep?.failed ? 'status.asleepFailed' : pill.labelKey)} />}
          </div>
          {cardNotices}
          {sleeping && cardId ? (
            <SleepingCard
              cardId={cardId}
              name={headerTitle}
              asleep={cardAsleep}
              movedFolder={movedFolder}
              waiting={<WaitingOnClosedCard cardId={cardId} />}
              otherAi={otherAi}
              onClose={closeSelf}
              button={overlayBtn}
            />
          ) : pmIdle ? besideBoard(
            <div style={{ flex: 1, minBlockSize: 0, overflow: 'auto', background: 'var(--bg)' }}>
              <PmNotStarted
                cardId={cardId}
                name={headerTitle}
                onStart={(startId) => {
                  // in the params too: the panel may be built again before main has answered
                  // and it starts in the mode new sessions do, as every session of the user's
                  firstStart.current = { startId, startMode: getNewSessionMode() };
                  props.api.updateParameters(firstStart.current);
                  setEnded(null);
                }}
                onStartUnseen={(startId) => void startFirstUnseen({ cardId, folder: folder ?? '', title: headerTitle, startId })}
              />
            </div>
          ) : (
            besideBoard(<div style={{ ...overlayBackdrop, position: 'relative', flex: 1 }}>{endedOverlay}</div>)
          )}
        </div>
      ) : waitingToStart && cardId ? (
        // A restored card whose turn has not come yet (issue 2040). Said
        // plainly, with the one thing worth doing about it.
        <div
          data-testid="card-waiting-to-start"
          data-card-id={cardId}
          style={{ margin: 'auto', textAlign: 'center', padding: 16 }}
        >
          <div style={{ color: 'var(--text)', fontSize: 13, marginBlockEnd: 4 }}>{t('grid.waitingToStart')}</div>
          <div style={{ color: 'var(--muted)', fontSize: 11, marginBlockEnd: 12, maxInlineSize: 260 }}>
            {t('grid.waitingToStartHint', { title: headerTitle })}
          </div>
          <button type="button" onClick={() => restoredStarts.promote(cardId)} style={overlayBtn(true)}>
            {t('grid.startNow')}
          </button>
        </div>
      ) : (
        <span style={{ margin: 'auto' }}>
          {t(isPm ? 'pm.closed.opening' : 'grid.resuming', { title: headerTitle })}
        </span>
      )}
    </div>
  );
}

// The active theme, read off <html> — a dockview panel is mounted outside this
// component's props, so the document is the one place both can see (P2-E15-05
// puts the id and the light/dark verdict there beside the base preset).
//
// KNOWN AND UNCHANGED BY P2-E15-05: this is a read, not a subscription, so an
// in-card Changes tab keeps the value it last rendered with until something
// else re-renders that card. The standalone Changes TAB is corrected on every
// switch (the colorScheme effect below); the in-card one would need the active
// theme to live somewhere a panel can subscribe to, which is a state-layer
// change rather than a theming one. In practice Monaco's theme is process-
// GLOBAL, so an in-card editor often follows anyway the moment any diff editor
// is re-created — that is luck, not a guarantee, and it is why this is written
// down rather than relied on.
function docTheme(): { theme: string; colorScheme: 'light' | 'dark' } {
  const d = document.documentElement.dataset;
  return {
    theme: d.themeId ?? d.theme ?? 'nordic',
    colorScheme: d.colorScheme === 'light' ? 'light' : 'dark',
  };
}

/**
 * The card header row (.chead) — accent border, identity, status.
 *
 * A function at module scope rather than an object literal inside the render
 * because a card has THREE headers to draw (#216, #606): the live one, with its
 * window controls, and the suspended and ended ones, which are the same row
 * minus every control that would act on a session that is not running. §5.11's "one identity,
 * rendered identically everywhere" is a promise about pixels, and the way that
 * promise rots is a second copy of the row drifting from the first.
 *
 * The accent is a parameter because it comes from two places: the live session
 * record while there is one, and the card record in the store while there is
 * not. Same field (`identity.accentColor`), two routes to it.
 */
function cheadStyle(accent?: string): React.CSSProperties {
  return {
    display: 'flex',
    alignItems: 'center',
    gap: 9,
    paddingInline: 10,
    paddingBlock: 7,
    borderBlockEnd: '1px solid var(--border)',
    borderInlineStart: `3px solid ${accent ?? 'var(--faint)'}`,
    // #905: the same wash as the open tab above, so the two read as one piece.
    // Words on it are `--text`, or sit on their own `--panel2` field (the
    // status pill, the chips, the prompt) — `--muted` is not AA on the wash.
    background: identityWash(accent),
  };
}

/**
 * WHOSE WINDOW THIS IS (#1405): the session's name, bold, first in the header.
 *
 * #905 took it out — the tab right above said it — and two waiting tabs that
 * looked identical then left the owner typing into the wrong session with
 * nothing below the strip to catch it. The name is back, on all three headers,
 * so the pane says whose it is wherever you look at it.
 *
 * It TRUNCATES, never overflows: at most 40% of the header and free to shrink
 * to nothing, so a long name gives way to the task label and the buttons on a
 * narrow card rather than pushing them out (Linux CI's fonts are ~5% wider).
 * `--text`, because nothing else is AA on the identity wash.
 */
function HeaderSessionName(props: { name: string }): React.JSX.Element {
  return (
    <span
      data-testid="card-session-name"
      title={props.name}
      style={{
        flex: '0 1 auto',
        minInlineSize: 0,
        maxInlineSize: '40%',
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        fontSize: 11.5,
        lineHeight: 1.35,
        fontWeight: 700,
        fontFamily: 'var(--font-ui)',
        color: 'var(--text)',
      }}
    >
      {props.name}
    </span>
  );
}

/** The column a card's header and body share — all three branches that draw a
 *  header (live, #216's suspended one, #606's ended one) are this box. */
const cardColumn: React.CSSProperties = {
  flex: 1,
  minInlineSize: 0,
  display: 'flex',
  flexDirection: 'column',
  position: 'relative',
};

/**
 * The "+ task label" prompt, on a header that has no label yet (#905).
 *
 * It used to be `--faint` text straight on the header — already under AA
 * (2.50:1 on nordic's `--panel2`), and 1.58:1 once the header took the identity
 * wash. Its own opaque `--panel2` field puts it back on the surface `--muted`
 * is measured against, and the dashed edge says what it is: a place to type.
 */
const cheadPrompt: React.CSSProperties = {
  color: 'var(--muted)',
  background: 'var(--panel2)',
  border: '1px dashed var(--border)',
  borderRadius: 'var(--radius-chip)',
  paddingInline: 6,
};

/**
 * The card's 📝 button (#1544): adds the sticky note, or edits the one there.
 * Its own component so only it re-renders when a note moves.
 */
function NoteButton(props: { cardId: string; onOpen: () => void }): React.JSX.Element {
  const { t } = useTranslation();
  const { note, editing } = useSessionNote(props.cardId);
  const label = note ? t('sessionNote.edit') : t('sessionNote.add');
  return (
    <button
      data-testid="card-note"
      data-note-button={props.cardId}
      data-no-maximize
      data-has-note={note ? 'true' : 'false'}
      aria-expanded={editing}
      onClick={() => {
        props.onOpen();
        startEditingNote(props.cardId);
      }}
      title={label}
      aria-label={label}
      style={cheadBtn}
    >
      {t('sessionNote.buttonIcon')}
    </button>
  );
}

const cheadBtn: React.CSSProperties = {
  background: 'transparent',
  border: 'none',
  // `--text`, not `--muted` (#905): these sit straight on the identity wash
  color: 'var(--text)',
  cursor: 'pointer',
  fontSize: 15,
  lineHeight: 1,
  padding: '2px 4px',
};

// ⋯ session-controls menu (E10-07)
function menuItemStyle(disabled: boolean): React.CSSProperties {
  return {
    display: 'block',
    inlineSize: '100%',
    textAlign: 'start',
    background: 'transparent',
    border: 'none',
    borderRadius: 5,
    padding: '5px 8px',
    fontSize: 11,
    fontFamily: 'var(--font-ui)',
    color: disabled ? 'var(--faint)' : 'var(--text)',
    cursor: disabled ? 'default' : 'pointer',
  };
}
function menuConfirmBtn(primary: boolean): React.CSSProperties {
  return {
    background: primary ? 'var(--btn-primary-bg)' : 'var(--panel)',
    color: primary ? 'var(--btn-primary-text)' : 'var(--text)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-chip)',
    padding: '3px 10px',
    cursor: 'pointer',
    fontFamily: 'var(--font-ui)',
    fontSize: 11,
  };
}

function vtabStyle(active: boolean, disabled: boolean, accent?: string): React.CSSProperties {
  const edge = accent ?? 'var(--status-working)';
  // The active tab has to read clearly at a glance across 7–8 cards: an accent
  // top stripe, an elevated (card-colored) fill that seams into the view below,
  // bolder text, and a lift shadow — inactive/soon tabs stay flat and muted.
  return {
    padding: active ? '5px 12px 7px' : '4px 11px 6px',
    borderStartStartRadius: 6,
    borderStartEndRadius: 6,
    fontSize: 11,
    fontFamily: 'var(--font-ui)',
    fontWeight: active ? 650 : 500,
    cursor: disabled ? 'default' : 'pointer',
    color: disabled ? 'var(--faint)' : active ? 'var(--text)' : 'var(--muted)',
    background: active ? 'var(--card-bg)' : 'transparent',
    borderInline: active ? '1px solid var(--border)' : '1px solid transparent',
    borderBlockStart: active ? `2px solid ${edge}` : '2px solid transparent',
    borderBlockEnd: active ? '1px solid var(--card-bg)' : '1px solid transparent',
    marginBlockEnd: active ? -1 : 0, // overlap the strip's bottom border to "connect"
    boxShadow: active ? 'var(--tab-lift)' : 'none',
    opacity: disabled ? 0.5 : 1,
  };
}

/* The card's overlay announcer is invisible rather than absent (#358). The
   declarations moved to `./sr-only` when P2-E14-01 became the third copy, which
   is what #367 said would happen. */

const overlayBackdrop: React.CSSProperties = {
  position: 'absolute',
  inset: 0,
  background: 'color-mix(in srgb, var(--bg) 82%, transparent)',
  display: 'grid',
  placeItems: 'center',
  textAlign: 'center',
};

function overlayBtn(primary: boolean): React.CSSProperties {
  return {
    background: primary ? 'var(--btn-primary-bg)' : 'var(--panel)',
    color: primary ? 'var(--btn-primary-text)' : 'var(--text)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-chip)',
    padding: '4px 14px',
    cursor: 'pointer',
    fontFamily: 'var(--font-ui)',
    fontSize: 12,
  };
}

function DiffPanel(
  props: IDockviewPanelProps<{ folder?: string; colorScheme?: string }>
): React.JSX.Element {
  // FROM THE PANEL ID, not a new param. `openDiff` encodes the card in
  // `diff-<cardId>` and reading it back costs nothing, where threading a param
  // would leave every Changes tab already in a restored layout without it. The
  // id is the fact; the param would be a copy.
  const cardId = /^diff-(.+)$/.exec(props.api.id)?.[1];
  return (
    <DiffPane
      folder={props.params?.folder ?? ''}
      colorScheme={props.params?.colorScheme === 'light' ? 'light' : 'dark'}
      // ⚠️ **`cardId` WAS MISSING HERE, SO THIS SURFACE HAD NO ⏱ (found in review
      // of item 10).** `ScmSidebar` draws the clock only with a card to switch,
      // so the relocated Changes pane had ⧉ and ↗ and silently not the third
      // verb, with nothing explaining the difference. The id already held the
      // answer.
      cardId={cardId}
      // ...and the same card is who a file opened from here is attributed to
      // (§5.24). This line was once removed in review as a bug, because the prop
      // was called `sessionId` and the value is a card id; `document-peek.spec.ts`
      // went red on the missing chip. #1055 renamed the prop.
      attributionCardId={cardId}
    />
  );
}

/**
 * The §5.30 document viewer as a dockview panel (P2-E16-02).
 *
 * A DERIVED panel like `diffPane` — no `cardId`, so `IdentityTab` falls back to
 * the dockview title and the store never tries to rename it. Its params are the
 * file path and the colour scheme, both primitives, because params are frozen
 * into the layout blob.
 *
 * The tab title follows relative-link navigation: `onTitleChange` calls
 * dockview's `setTitle`, which is the one place a panel's title is allowed to
 * move after `addPanel`.
 */
/** A viewer's tab says the file's name; the panel's own header says the path. */
function documentTabTitle(filePath: string): string {
  return baseName(filePath) || filePath;
}

/**
 * Is this group the document area — does a viewer live in it?
 *
 * Named once and read from both sides of the same sentence: a viewer PREFERS
 * this group (there is one document area, not one per file), and a session card
 * REFUSES it (#462, the mirror rule). One predicate so the two answers cannot
 * drift apart — not one policy: which of them wants a `true` here is the whole
 * difference between them.
 */
const isDocumentArea = (g: DockviewGroupPanel): boolean =>
  // ⚠️ **A `gitdiff-` PANEL COUNTS, AND LEAVING IT OUT WAS TWO BUGS (E24 Git v2
  // item 5, found in review).** Both halves of the sentence above broke for a
  // group that held only diff panels:
  //
  //  * a NEW SESSION CARD could land as a tab on top of the diff you were
  //    reading, because `sessionCardHome` refuses `isDocumentArea(g)` and this
  //    said no — which is #462's rule failing for a surface it should cover;
  //  * the SECOND ⧉ could open in a different group from the first, because
  //    `documentHomeGroup` prefers `isDocumentArea` and then falls through to
  //    `api.groups[0]` — so `openGitDiffPanel`'s promise to land "beside whatever
  //    is already open" held only once a *document* was open.
  //
  // One predicate, read from both sides, is exactly why this was one fix.
  g.panels.some((p) => p.id.startsWith('doc-') || isGitPanelId(p.id));

/**
 * The DOCUMENT AREA: the group a viewer may open into (§5.30, P2-E16-03).
 *
 * "A viewer never displaces a session. It opens into the document area or its
 * own window — never as a tab inside a session's group." Two ways to break that
 * rule, and this closes both:
 *
 *  1. THE POPOUT. dockview's `addPanel` defaults to the ACTIVE group, which
 *     becomes a popout the moment a card is torn off — so a file opened while a
 *     popped-out session had focus would land as a tab inside that session's
 *     window. That is the E8-04 defect in mirror image, and it now has a second
 *     face: once a VIEWER can have its own window, that viewer's popout is just
 *     as wrong a home for the next one. Only `grid` groups are considered, so
 *     both are excluded by the same line.
 *  2. THE SESSION'S GROUP. P2-E16-02 took the first grid group, which with one
 *     session open IS that session's group — the viewer arrived as a tab beside
 *     the card, and switching to it hid the session. Group membership is the
 *     test, not group count, and a Changes tab counts: pop a card out of a
 *     group that also holds its `diff-` tab and only the card moves, leaving a
 *     group that has no `session-` panel in it and is still, unmistakably, that
 *     session's — dockview merges the card straight back into it on dock-back.
 *
 *  3. THE INVISIBLE PLACEHOLDER, which is the one that costs an hour. Popping
 *     out a panel that is ALONE in its group leaves the original group in the
 *     grid, EMPTY and `setVisible(false)`, because that shell is how the group
 *     docks back later (dockview's `_doAddPopoutGroup`). It is a grid group
 *     with no session panel and no doc panel, so it matches every predicate
 *     above — and `addPanel` does not un-hide it. The viewer would be in the
 *     DOM, in the layout, and 0px tall. `isVisible` is the whole fix; nothing
 *     else in this app hides a grid group.
 *
 * Preference order: the group already holding viewers (there IS one document
 * area, not one per file), then any other eligible group, then a new one —
 * which is what puts the document area on screen the first time, beside the
 * sessions rather than over them.
 *
 * `openDiff` does not go through this, and SHOULD NOT — a Changes tab is a
 * session's own surface. It goes to the session's own group when that is on
 * screen, and otherwise through `sessionCardHome` (#434's `gridRefGroup`,
 * narrowed by #504 to refuse the document area): the same E8-04 rule with the
 * opposite husk policy. A diff may revive a session's dock-back husk (it IS
 * that session's surface) — except while a viewer or a diff panel is out in
 * its own window, when `sessionCardHome` refuses every empty shell for a card
 * and a Changes tab alike. A viewer never revives one (the husk is still,
 * unmistakably, a session's group).
 */
function documentHomeGroup(api: DockviewApi): DockviewGroupPanel {
  const eligible = api.groups.filter(mayHoldDocuments);
  const existing = eligible.find(isDocumentArea) ?? eligible[0];
  if (existing) return existing;
  // NOTHING TO OPEN INTO, so one is made — and WHERE is the whole of #569.
  //
  // `api.addGroup()` with no argument puts the new group wherever dockview
  // pleases, which is how a file opened from a session on the left could arrive
  // somewhere the user was not looking. The owner's ask: "it opens into the same
  // doc area as the active session, just the doc section it's in… like you would
  // if you opened another new session in that dock section."
  //
  // So: BESIDE the active session's group, splitting that region — not inside
  // it. §5.30's rule survives intact and is the reason for the `direction`
  // rather than a `referenceGroup` tab: "a viewer never displaces a session. It
  // opens into the document area or its own window — never as a tab inside a
  // session's group." Next to it on screen, and never in its tab strip.
  const beside = activeSessionGroup(api);
  return beside ? api.addGroup({ referenceGroup: beside, direction: 'right' }) : api.addGroup();
}

/** The rule `documentHomeGroup`'s note argues for, for every way in. */
function mayHoldDocuments(g: DockviewGroupPanel): boolean {
  return (
    g.api.location.type === 'grid' &&
    g.api.isVisible &&
    // A session's own panels, both kinds. The preference in `documentHomeGroup`
    // applies the same predicate, so a viewer dragged into a session's group by
    // hand never turns that group into the permanent document area.
    !g.panels.some((p) => /^(session|diff)-/.test(p.id))
  );
}

/**
 * "Open to the side" (issue 2093): the document group that is not the one in
 * use, made to its right the first time. Reused after that, or every use would
 * halve a panel. With no document open yet the ordinary home already IS beside
 * the session.
 */
function documentSideGroup(api: DockviewApi): DockviewGroupPanel {
  const areas = api.groups.filter((g) => mayHoldDocuments(g) && isDocumentArea(g));
  if (areas.length === 0) return documentHomeGroup(api);
  const using = areas.find((g) => g === api.activeGroup) ?? areas[0];
  return areas.find((g) => g !== using) ?? api.addGroup({ referenceGroup: using, direction: 'right' });
}

/**
 * The grid group holding the session the user is actually looking at (#569).
 *
 * `api.activeGroup` is the authority on focus, but it answers for popouts too —
 * and a group in another OS window is not a place to split a document into, so
 * the grid check stays. A group with no session panels is not a session either;
 * the caller has already preferred those, so reaching here with one means the
 * user's focus is somewhere that tells us nothing about where a document
 * belongs, and `null` lets dockview choose as it always did.
 */
function activeSessionGroup(api: DockviewApi): DockviewGroupPanel | null {
  // (the pinned area is not split for a document: it goes beside the project's)
  const active = api.activeGroup;
  if (
    active &&
    !isPinnedArea(active) &&
    active.api.location.type === 'grid' &&
    active.api.isVisible &&
    active.panels.some((p) => /^session-/.test(p.id))
  ) {
    return active;
  }
  // No active session — the owner's words were "its own little dock section…
  // or just the first dock section, it doesn't matter to me". The first VISIBLE
  // session's group is the nearest thing to "where the work is", and falling
  // through to null (dockview's own choice) is the honest answer when there is
  // no session at all. NOTE "first" is dockview's INSERTION order, not
  // left-to-right: after a drag it can be the rightmost group on screen. Fine
  // for a fallback nobody asked to be precise about — but it is not a spatial
  // claim, and reading it as one would be wrong.
  return (
    api.groups.find(
      (g) =>
        !isPinnedArea(g) &&
        g.api.location.type === 'grid' &&
        g.api.isVisible &&
        g.panels.some((p) => /^session-/.test(p.id))
    ) ?? null
  );
}

/**
 * The group a panel that belongs in the MAIN WINDOW must be added to — the
 * E8-04 rule in one place (#434, extended by #462).
 *
 * dockview's `addPanel` defaults to the ACTIVE group, and the active group
 * becomes a popout the moment a card is torn off — so a panel opened while a
 * popped-out session had focus lands as a tab inside that session's OS window,
 * where the user never asked for it and cannot find it. Pin it to a group the
 * user can actually see in the main grid instead — reviving or making one when
 * there is none.
 *
 * `eligible` narrows WHICH grid groups will do. Its one caller is
 * `sessionCardHome`, which a session card AND its Changes tab both go through
 * (#504 — the tab used to take any grid group, and landed among the
 * documents): it refuses the document area and — while a viewer is out in its
 * own window — every empty shell with it (#462). It
 * filters the husk fallback too, on purpose: that is the ONLY line the second
 * of those rules can act on, since a shell has no panels to recognise it by.
 */
function gridRefGroup(
  api: DockviewApi,
  eligible: (g: DockviewGroupPanel) => boolean
): DockviewApi['groups'][number] {
  const candidates = api.groups.filter((g) => g.api.location.type === 'grid' && eligible(g));
  const visible = candidates.find((g) => g.api.isVisible);
  if (visible) return visible;
  // Nothing VISIBLE is left in the grid, which is not the same as nothing being
  // left in it. We pop a CARD out, not a whole group, and dockview's answer to
  // that is to move the panel into a window and keep the group it came from —
  // in the grid, still `location.type === 'grid'`, but hidden
  // (`_doAddPopoutGroup`: `referenceGroup.api.setVisible(false)`), so the card
  // has a slot to come home to. Its leaf is `width: 0px`, and a panel added to
  // it is in the DOM, on the right window, and invisible — measured (#434), and
  // exactly what a `location`-only test walks into. Show the husk again rather
  // than adding a group beside it: it holds the geometry the card used to
  // occupy, and the card rejoins it as a sibling tab when it docks back.
  const husk = candidates[0];
  if (husk) {
    husk.api.setVisible(true);
    return husk;
  }
  return api.addGroup();
}

/**
 * Where a NEW OR RETURNING SESSION CARD lands (#462) — `gridRefGroup` plus the
 * mirror of the viewer's invariant.
 *
 * Two rules, and a card breaks both the same way. dockview's `addPanel`
 * defaults to the ACTIVE group, so:
 *
 *  * MAIN WINDOW, VISIBLY. Not a tab inside whatever popout is active, and not
 *    the hidden dock-back shell a popout leaves behind in the grid — that husk
 *    still reports `location.type === 'grid'`, so the location-only lookup this
 *    replaces would put a brand new session in a 0px leaf. Measured at 1.33px
 *    on the viewer side of the same bug (#434, #411); `toBeVisible()` passes
 *    there, which is why the e2e measures width. Reviving the husk is right for
 *    a card in a way it is not for a viewer: the husk IS a session's slot, it
 *    holds the geometry the popped-out card used to occupy, and that card
 *    rejoins as a sibling tab when it docks back.
 *  * NOT THE DOCUMENT AREA. "A viewer never displaces a session" (§5.30) has an
 *    obverse the day the document area became real (P2-E16-02/03): a session
 *    must not displace what you are reading either. Without this the card would
 *    open as a tab over the viewer — because with every card popped out, the
 *    document area is the only VISIBLE grid group left, and #434's picker would
 *    hand it straight over.
 *
 * ...and the two rules meet in the husk, which is why the second one cannot be
 * `isDocumentArea` alone: a shell is EMPTY by construction, so nothing about it
 * says whether the panel that left was a card or a viewer. Revive a VIEWER's
 * shell and the card takes the document area by the back door — and dockview
 * hands the viewer back into that same group when its window closes, i.e. as a
 * tab beside the card. dockview does not expose which group a popout will
 * return to, so the honest question is the coarse one: while a viewer is out in
 * its own window, refuse every shell and pay for a fresh group instead.
 *
 * `exclude` is one group this card may NOT be sent to, and it has exactly one
 * caller: the settle that re-places a card dockview has already dropped into a
 * slot it never earned (#657). Without it the answer would be the group the
 * card is standing in — dockview un-hides the dock-back husk on the way in
 * (`disposePopoutWindow`), so by the time we look, the wrong slot is a visible
 * grid group holding this very card, and "the first visible grid group" would
 * hand it straight back.
 */
function sessionCardHome(
  api: DockviewApi,
  exclude?: DockviewApi['groups'][number] | null
): DockviewApi['groups'][number] {
  const viewerIsOut = viewerIsPoppedOut(api);
  return gridRefGroup(
    api,
    // nor the pinned area (issue 2253): only a pinned card sits there
    (g) =>
      g !== exclude && !isDocumentArea(g) && !isPinnedArea(g) && !(viewerIsOut && g.panels.length === 0)
  );
}

/**
 * Does the grid slot this card remembers say where it goes NOW? A slot is a
 * place in its OWN project's workspace, and a pinned card (issue 2253) is on
 * screen without being there: in the pinned area, or in another project's.
 */
const slotCounts = (cardId: string): boolean =>
  !sessionStore.isPinned(cardId) ||
  (!sitsInArea(cardId) &&
    (sessionStore.workspaceOf(cardId) ?? sessionStore.getState().showing) === sessionStore.getState().showing);

/** The slot to put a card back at: a window of its own always is one. */
function slotNow(cardId: string): SlotRef | null {
  const { slot } = sessionStore.getPresentation(cardId);
  return slot?.location === 'popout' || slotCounts(cardId) ? slot : null;
}

/** What to remember of where a card is, before it leaves there. */
function slotToKeep(cardId: string, panel: IDockviewPanel): SlotRef | null {
  const cur = sessionStore.getPresentation(cardId);
  // in the tab stack it is not at its home slot, so reading the dock would
  // record the stack as home and strand it there
  if (!slotIsLive(cur.ladder)) return cur.slot;
  const slot = captureSlot(panel, popoutBoxOf(panel));
  return slot?.location === 'grid' && !slotCounts(cardId) ? cur.slot : slot;
}

/** Where a pinned card goes whose slot does not count here: the pinned area, or a pane of its own. */
function pinnedPane(api: DockviewApi, cardId: string): DockviewGroupPanel {
  if (sitsInArea(cardId)) return newAreaPane(api);
  const shown = api.groups.filter((g) => g.api.location.type === 'grid' && g.api.isVisible);
  return (
    shown.find((g) => g.panels.length === 0) ??
    api.addGroup(
      shown.length > 0
        ? { referenceGroup: shown[shown.length - 1], direction: 'right', skipSetActive: true }
        : { direction: 'right', skipSetActive: true }
    )
  );
}

/**
 * The live grid group a remembered slot names, or `undefined` (#502).
 *
 * `homeGroupId` is the RULE and is pure — gone, popped out, or become the
 * document area all mean "not a slot any more"; an invisible grid group does
 * NOT, because that is the dock-back husk the card itself left behind and it
 * still holds the geometry. This is only the dockview half: the id resolved
 * back to a group.
 *
 * Shared by the two gestures that place a card from a record — ⤡ reading
 * `home` (#558) and the ladder reading `slot` (#502) — so the husk and
 * document-area rules cannot drift apart again. They were separate copies, and
 * one of them was missing both.
 */
function slotGroup(
  api: DockviewApi,
  slot: SlotRef | null | undefined
): DockviewApi['groups'][number] | undefined {
  const id = homeGroupId(
    slot,
    api.groups.map((g) => ({
      id: g.id,
      location: g.api.location.type,
      hasDocument: isDocumentArea(g),
    }))
  );
  return id ? api.groups.find((g) => g.id === id) : undefined;
}

/** Is a document viewer out in its own OS window? Named once because two
 *  placements refuse an empty shell on the strength of it — see the paragraph
 *  above about why the question has to be this coarse. */
function viewerIsPoppedOut(api: DockviewApi): boolean {
  // `gitdiff-` here too, and for the reason the paragraph above gives: a
  // popped-out diff leaves an empty dock-back husk in the grid, and a card
  // allowed to revive that husk gets the diff handed back to it as a tab beside
  // itself the moment the window closes — which is the scenario this function
  // exists to prevent, for the other popped-out surface (review).
  return api.panels.some(
    (p) =>
      (p.id.startsWith('doc-') || isGitPanelId(p.id)) &&
      p.group.api.location.type === 'popout'
  );
}

/**
 * Where a card DOCKING BACK from a popout lands (#558).
 *
 * Its own slot when it still has one, and `sessionCardHome`'s ordinary rules
 * when it does not — the second half being the whole of the owner's bug. A
 * popout window carries ONE dock-back reference, the group it was torn from,
 * and every card in it inherits that on the way home. The card born inside the
 * window (#531) never had a slot in the grid, so it was handed its opener's:
 * the opener came home to whatever group was visible, and the newcomer took the
 * half of the screen the opener used to own.
 *
 * `homeGroupId` is the decision and is pure; the dockview verbs are here.
 * The `setVisible` is the same husk revival `gridRefGroup` does and for the
 * same reason: a card's slot survives its absence as an empty hidden group with
 * the geometry still on it, and landing in one without un-hiding it puts the
 * card in the DOM, in the right window, and 0px wide (#434). `revived` is
 * reported back so a move that then fails can put the shell away again rather
 * than leaving an empty pane on screen.
 *
 * A NAMED SLOT DOES NOT BEAT THE VIEWER RULE, which is the one place this could
 * quietly undo #462. `sessionCardHome` refuses EVERY empty shell while a viewer
 * is out in its own window, because a shell is empty by construction and
 * nothing about it says whether a card or a viewer left it — and dockview hands
 * that viewer back into the same group when its window closes. A card's claim
 * on its own slot says nothing about that, since the two can have shared a
 * group; so the coarse rule is applied here too and the card pays for a group
 * of its own until the viewer is home.
 *
 * `exclude` is passed straight to `sessionCardHome` and is documented there: it
 * is the settle's way of saying "anywhere but the slot you were just dropped
 * into" (#657). It deliberately does NOT disqualify the card's own `home` —
 * a card whose home IS where it landed never reaches this function.
 *
 * `home` IS PASSED IN rather than read from the store, and that is not tidiness.
 * One caller asks before the card has moved and one asks after, and after is too
 * late to read the record: `captureSlots` runs on the layout change dockview's
 * own return fires, sees the card sitting in a real grid group, and banks that
 * group as its home — the very slot it did not earn. See `noteCardCameHome`.
 */
function dockBackTarget(
  api: DockviewApi,
  home: SlotRef | null,
  exclude?: DockviewApi['groups'][number] | null
): { group: DockviewApi['groups'][number]; index: number; revived: boolean } {
  const group = slotGroup(api, home);
  if (!group || (group.panels.length === 0 && viewerIsPoppedOut(api))) {
    return { group: sessionCardHome(api, exclude), index: -1, revived: false };
  }
  const revived = !group.api.isVisible;
  if (revived) group.api.setVisible(true);
  return { group, index: home?.index ?? -1, revived };
}

/**
 * The popped-out group whose OS window has focus, or null (#531).
 *
 * The rule is `lib/new-session-target`'s and is unit-pinned there; this is the
 * dockview half — asking each popout group's own Window whether the OS is
 * pointing at it. `hasFocus()` and not `api.activeGroup`, for the reason that
 * module's header gives: a group can be dockview-active while its window sits
 * behind three others, and #434 is precisely the bug of trusting that.
 */
function focusedPopoutGroup(api: DockviewApi): DockviewApi['groups'][number] | null {
  const shapes = api.groups.map((g) => {
    const loc = g.api.location;
    let focused = false;
    if (loc.type === 'popout') {
      try {
        focused = loc.getWindow()?.document?.hasFocus() === true;
      } catch {
        // a window closing under us — fail open, it simply is not the target
      }
    }
    return { id: g.id, isPopout: loc.type === 'popout', focused, group: g };
  });
  return newSessionHostGroup(shapes)?.group ?? null;
}

/** A card's default name: the folder's own name, without the path. */
function folderTitle(folder: string): string {
  return folder.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || folder;
}

/**
 * A new session waiting to be named (#1282): where it will run, what the field
 * starts with, and where its card goes once it has a name.
 */
export interface NamingAsk {
  folder: string;
  /** main's suggestion — the name it would get with no edits */
  initial: string;
  into: DockviewApi['groups'][number] | null;
  /** the ⋯ menu's Duplicate (#1804): starts at ask, as it did before the setting */
  duplicate?: boolean;
}

/**
 * The name main would give a session asking for `wanted` — or null when it
 * cannot say. FAIL-OPEN: a bridge without the channel (a unit harness), a
 * refusal or a rejection all answer null, and the caller carries on with the
 * folder's name; `sessions:create` de-duplicates at start whatever happens here.
 */
async function suggestNewSessionTitle(wanted: string): Promise<SuggestedTitle | null> {
  try {
    // #440: a refusal resolves a truthy object — laundered before it is read
    return answered(await window.switchboard.sessions.suggestTitle?.(wanted)) ?? null;
  } catch {
    return null;
  }
}

/** What the dialog asks as the user types: just the name, or null. */
const checkNewSessionTitle = async (name: string): Promise<string | null> =>
  (await suggestNewSessionTitle(name))?.title ?? null;

/**
 * The naming step of every human "new session" gesture (#1282): ask main what
 * the folder's session would be called, then put the dialog up with that.
 *
 * `show` is the caller's own dialog state — the grid's, or a popped-out card's
 * (whose dialog has to be drawn in ITS window). Under the test-harness escape
 * hatch (`ask: false`) nothing is shown and the card is added exactly as it was
 * before naming existed: no title passed, so it is the folder's name and main
 * de-dups it, byte for byte the old start.
 */
export async function beginNaming(
  api: DockviewApi | null,
  folder: string,
  place: { into: DockviewApi['groups'][number] | null; duplicate?: boolean },
  show: (ask: NamingAsk) => void
): Promise<void> {
  const base = folderTitle(folder);
  const suggested = await suggestNewSessionTitle(base);
  if (suggested && !suggested.ask) {
    await addSessionCardTo(api, folder, {
      into: place.into,
      ...(place.duplicate ? { duplicate: true } : {}),
    });
    return;
  }
  show({
    folder,
    initial: suggested?.title ?? base,
    into: place.into,
    ...(place.duplicate ? { duplicate: true } : {}),
  });
}

/**
 * Draw `dialog` in the window a new card is bound for (#1282).
 *
 * Mod+N pressed in a popped-out session asks for a card IN that popout (#531),
 * and the question has to be asked there too: drawn in the main window, it
 * would sit behind the window the user is looking at, and raising the main
 * window to show it would bury the popout the card then lands in - the very
 * thing `newSessionTargetsPopout` exists to prevent. A popout is a second
 * DOCUMENT with the theme copied onto its root (`copyThemeOverlay`), so its
 * body is a place a dialog of ours renders correctly; React portals carry the
 * events across, as they do for every card dockview puts there.
 */
function inWindowOf(
  into: DockviewApi['groups'][number] | null,
  dialog: React.JSX.Element
): React.ReactNode {
  return inDocument(into?.element?.ownerDocument ?? null, dialog);
}

/** `inWindowOf` for a document already in hand (the close question, #1728). */
function inDocument(doc: Document | null, dialog: React.JSX.Element): React.ReactNode {
  return doc && doc !== document && doc.body ? createPortal(dialog, doc.body) : dialog;
}

/**
 * Does the new-session dialog offer "Use different Claude options for this
 * session" (issue 1651)? When a new session starts on Claude, or the AIs list
 * has not said which AI that is yet (shown rather than hidden: main applies
 * the options to a Claude session only, whatever the box held).
 */
function offersClaudeOptions(): boolean {
  const id = getAisState().defaultId;
  return id === null || id === CLAUDE_PROVIDER_ID;
}

/** The card a NAMED new session gets — the name exactly as the user OK'd it. */
export function addNamedSessionCard(
  api: DockviewApi | null,
  ask: NamingAsk,
  name: string,
  onError: (message: string) => void,
  /** this session's own Claude options, when the person chose some (issue 1651) */
  claudeExtraArgs?: string[]
): void {
  addSessionCardTo(api, ask.folder, {
    into: ask.into,
    title: name,
    ...(ask.duplicate ? { duplicate: true } : {}),
    ...(claudeExtraArgs ? { claudeExtraArgs } : {}),
  }).catch((e) =>
    // fail-open, and visible: a card that could not be added says why
    onError(errorText(e))
  );
}

/**
 * Create a session in `folder` and add its card.
 *
 * Module-level, like `popOutCardPanel` and `setCardLadder`, and for the same
 * reason: three surfaces drive it now — the `+ session` button, the palette,
 * and (since #531) a popped-out card's own header — and a `useCallback` closed
 * over the component cannot be reached from a panel that dockview renders.
 *
 * `into` is an EXPLICIT destination group and beats every inference below it.
 * That is #531: a card asked for from inside a popped-out window lands as a
 * tab in that window. Everything else still goes through `sessionCardHome`,
 * which is #434/#462's rule and stays exactly as strict as it was — the
 * difference is that this destination was NAMED, not guessed from whichever
 * group dockview happened to have activated.
 */
export function addSessionCardTo(...args: Parameters<typeof mintSessionCard>): Promise<string | null> {
  // a promise, so that a layout that refuses is a rejection for its callers and
  // never an exception thrown into a click handler
  return new Promise((resolve) => resolve(mintSessionCard(...args)));
}

function mintSessionCard(
  api: DockviewApi | null,
  folder: string,
  opts: {
    into?: DockviewApi['groups'][number] | null;
    /** open the new card ON a conversation picked from history (P2-E20-01) */
    resumeConversationId?: string;
    /** ...whose own folder is gone, filed under this one (#1643) */
    filedUnder?: string;
    /** open the new card as a FORK of another session's conversation (§5.5
     *  Level 3, P2-E11-12) — experimental, and main re-checks the flag */
    forkFrom?: { sourceSessionId: string; sourceFolder: string };
    /** the briefing main is holding for this card (§5.15, P2-E13-03) — opaque
     *  and single-use; see `CardParams.dispatchId` */
    dispatchId?: string;
    /** what that dispatch was (#1400) — see `CardParams.dispatchedAs` */
    dispatchedAs?: DispatchFacts;
    /**
     * The ⋯ menu's Duplicate (#1804). It starts at ask whatever Settings ▸
     * Sessions says, which is what it did before that setting existed; the
     * issue kept Duplicate and Fork out of the setting's reach.
     */
    duplicate?: boolean;
    /**
     * Override the card's title.
     *
     * The default is the folder's basename, which is right for every ordinary
     * card and wrong for a dispatched one: a Code Reviewer opened on the author's
     * own folder would be the second card in the grid called `Switchboard.ai`,
     * and the done-when asks for one that is "visibly not the author".
     */
    title?: string;
    /** its workspace is on screen already, whatever the folder says (issue 2252) */
    stay?: boolean;
    /** this new card's own Claude options (issue 1651); see `CardParams.claudeExtraArgs` */
    claudeExtraArgs?: string[];
  } = {}
): string | null {
  if (!api) return null;
  const { resumeConversationId, filedUnder, forkFrom, dispatchId, dispatchedAs } = opts;
  // asked for from a pinned card's tab: a new session is not pinned, so it opens
  // in its project like any other
  const into = isPinnedArea(opts.into) ? null : opts.into;
  const title = opts.title ?? folderTitle(folder);
  const cardId = crypto.randomUUID();
  // Settings ▸ Sessions ▸ New sessions start in (#1804), read once, here, for
  // a plain new session only: every human "new session" gesture ends in this
  // function, and the cards that must not follow it are the ones made with
  // one of the options `followsNewSessionMode` names.
  const startMode = followsNewSessionMode(opts) ? getNewSessionMode() : undefined;
  // It opens in its project's workspace, so that one is shown first (issue
  // 2252). Not for one that lands in a popped-out window, which is part of no
  // workspace, and not for a dispatched one, which goes with its sender.
  if (!into && !dispatchId && !opts.stay) goToWorkspaceOfFolder(api, folder);
  // A new session must land in the MAIN window, visibly, and not on top of the
  // document you are reading — `sessionCardHome` is all three rules (E8-04,
  // #462). It used to be a location-only `find`, which is blind to the hidden
  // dock-back husk a popout leaves in the grid.
  //
  // Asked LAST, because it is not a pure question: it can un-hide a group or
  // mint one, and asked first it would leave that brand new group behind in the
  // grid, empty, for ever.
  // A NAMED destination still has to be ALIVE. `newSessionIn` checks this before
  // it calls us, but the naming dialog (#1282) can sit open for as long as the
  // user reads it, and a command or a layout mode driven from the main window
  // can dock the card back and dispose the group underneath it meanwhile. The
  // check belongs here, where every caller inherits it, rather than in the one
  // that happened to think of it first — handing `addPanel` a disposed group is
  // the corpse `newSessionIn` already refuses to pass.
  const liveInto = into && api.groups.includes(into) ? into : null;
  const refGroup = liveInto ?? sessionCardHome(api);
  noteNewCard(cardId);
  api.addPanel({
    id: `session-${cardId}`,
    component: 'sessionCard',
    title,
    params: {
      cardId,
      folder,
      title,
      resumeConversationId,
      ...(filedUnder ? { filedUnder } : {}),
      forkFrom,
      dispatchId,
      dispatchedAs,
      ...(startMode ? { startMode } : {}),
      ...(opts.claudeExtraArgs ? { claudeExtraArgs: opts.claudeExtraArgs } : {}),
    } satisfies CardParams,
    // (A session another session started used to arrive here as a tab behind
    // what the pane was showing, #1800. Since issue 1892 it gets no card in the
    // workspace at all: `startCardUnopened`.)
    // NO `direction` — `within` (the default) is the only target dockview
    // resolves against the reference group itself. Any of the four directions
    // sends it through `getGridLocation(referenceGroup.element)` against the
    // MAIN gridview, and a popout group's element is not in that grid
    // (dockviewComponent.js `addPanel`, the `center` branch vs the rest).
    position: { referenceGroup: refGroup },
  });
  // THE NEW CARD'S ID, for a caller that has something to record ABOUT it —
  // #951's dispatch lineage is the first. It was minted here and thrown away,
  // which left the dispatch path with no way to name the card it had just made
  // except by re-deriving it from the panel list a tick later. `null` means no
  // card was made (no api), which is the one case a caller must not treat as a
  // card id.
  return cardId;
}

/**
 * Start a session another session asked for, WITH NO VIEW (issue 1892).
 *
 * Dan, watching five workers start: "I see it in the session list, but you also
 * open it over here as a full session window. Don't need that." So the card is
 * born on the ladder's `hidden` rung — a row in the Sessions list and nothing in
 * the workspace — and is marked `unopened`, which keeps the attention reveal
 * from putting a view up when it finishes a turn or waits on you
 * (`CardPresentation.unopened`). A click on its row is the reveal every hidden
 * card already has: the panel is built from main's record, and the card's own
 * `sessions:create` ADOPTS the running session (main's pass 2), so it opens on
 * the whole conversation and on whatever approval is held.
 *
 * The spawn is made HERE rather than by a mounted card, which is the point:
 * the card component starts its session when it is shown, and a worker is
 * never shown. Everything a running session needs lives in main — the task
 * (`began`), its model and effort (issue 1875), the stream, held approvals and
 * questions, the attention rows and notices, the report — so the only
 * window-side bookkeeping a start needs is the live-id binding below.
 *
 * Resolves to the card id, or null when there is no api.
 */
export async function startCardUnopened(
  api: DockviewApi | null,
  folder: string,
  title: string,
  startId: string
): Promise<string | null> {
  if (!api) return null;
  const cardId = crypto.randomUUID();
  // BEFORE the create: main lists the card as soon as it has a record, and a
  // row that arrives meanwhile must already read as hidden and unopened
  sessionStore.setPresentation(cardId, { ladder: 'hidden', slot: null, unopened: true });
  // a started session's mode is decided in main (its starter's); the card's
  // own answer is the one every card that does not follow the setting gives
  await startWithoutCard({ cardId, folder, title, autonomy: newSessionModeOf(undefined), startId });
  return cardId;
}

/**
 * Start a session the USER asked for, in a project that is not on screen any
 * more (issue 2252): its worktree took a while to build, and they went elsewhere.
 * It runs from now on, and its card is there when they go to that project.
 */
export async function startCardElsewhere(
  api: DockviewApi | null,
  ws: WorkspaceId,
  folder: string,
  title: string
): Promise<string | null> {
  if (!api) return null;
  const cardId = crypto.randomUUID();
  sessionStore.setPresentation(cardId, { ladder: 'hidden', slot: null });
  await startWithoutCard({ cardId, folder, title, autonomy: newSessionModeOf(getNewSessionMode()) });
  // closed by its row while it started: there is no card to put anywhere
  if (!sessionStore.getState().presentation.has(cardId)) return null;
  // the card only now: shown before its session is there, it would start one too
  if (!addElsewhere(ws, cardId, folder, title)) await revealCardPanel(api, cardId, false);
  return cardId;
}

/** A session's start, made here because no card is up to make it. */
async function startWithoutCard(request: StartRequest): Promise<boolean> {
  const { cardId, folder, title } = request;
  try {
    const answer = await window.switchboard.sessions.create(request);
    const record = answered(answer);
    if (record && !isSessionNotStarted(record)) {
      return startLanded(cardId, record.id);
    }
    if (closedMeanwhile(cardId)) return false;
    console.warn(`[sessions] a started session did not start for ${cardId} — see the app log`);
  } catch (err) {
    console.warn(`[sessions] a started session did not start for ${cardId} — see the app log`, err);
    if (closedMeanwhile(cardId)) return false;
  }
  // Not started. Main has told the starter (its start was never claimed, or
  // failed); the row is what tells the user, as it does for any card that never
  // started (#687), and a click on it builds the card to try again.
  sessionStore.markCardNotStarted({ id: cardId, title, folder });
  return false;
}

/**
 * Start a PM with its first message, when its card went off the screen between
 * the sending and main's answer (issue 2254). What was sent is not taken back:
 * the PM runs, and its card is there when the user goes to it.
 */
export async function startFirstUnseen(p: { cardId: string; folder: string; title: string; startId: string }): Promise<void> {
  firstStartOver(p.cardId, await startWithoutCard({ ...p, autonomy: newSessionModeOf(getNewSessionMode()) }));
}

/**
 * Start a session that came back with the app, in a project that is not on
 * screen (issue 2252): what its card would have done, had it been in view.
 */
export async function startOffScreen(
  cardId: string,
  title: string | undefined,
  made: Record<string, unknown>
): Promise<void> {
  const params = { ...made, cardId } as CardParams;
  // one that main opened again for its job and that has ended since says so
  // when it is looked at: starting it is Restart's to do, here as on screen
  if (!params.folder || endedCards.has(cardId)) return;
  // its briefing is gone: no start, and a row that says it never did (#1378)
  if (params.dispatchExpired) {
    const { folder } = params;
    sessionStore.markCardNotStarted({ id: cardId, title: title ?? folder, folder });
    return;
  }
  await startWithoutCard(startOf(params, title ?? params.folder));
}

/**
 * The whole ⊕ gesture: pick a folder, then put the card somewhere (#531).
 *
 * `into` is the window the ASK came from — a popped-out card's own group, or
 * null for the main window. It is used twice and both matter: it places the
 * card, and it parents the folder dialog. A dialog parented to the main window
 * while the user is working in a popout yanks the whole app forward and
 * answers a question they asked somewhere else.
 */
async function newSessionIn(
  api: DockviewApi | null,
  into: DockviewApi['groups'][number] | null,
  onError: (message: string) => void,
  /**
   * The naming step (#1282): once the folder is known, ask what to call the
   * session. It takes over — it puts the dialog up, and the dialog adds the
   * card. The folder dialog is a NATIVE modal, so this is the only seam in this
   * flow where a surface of ours can exist at all.
   *
   * It is the slot §5.33's history picker used to occupy. That offer is gone
   * (Dan, 2026-10-15): a new session always starts a fresh conversation, and
   * an earlier one is reached from the card's own history button.
   *
   * REQUIRED: every caller of this function is a person's gesture, and a
   * person's new session is always named. The starts nobody is at the keyboard
   * for call `addSessionCardTo` directly.
   */
  askName: (folder: string, into: DockviewApi['groups'][number] | null) => Promise<void>
): Promise<void> {
  if (!api) return;
  try {
    // INSIDE the try, unlike the `addCard` this replaces: both call sites drive
    // this with `void`, so a rejection out here was an unhandled rejection
    // rather than a message anyone saw.
    // `answered` (#440): a refused picker resolves a truthy object, which would
    // reach `addSessionCardTo` as the folder path.
    // named by its WINDOW's key (#1456): `into` may be a popout's second group,
    // which main's registry has never heard of
    const folder = answered(await window.switchboard.sessions.pickFolder(popoutWindowKey(into) ?? undefined));
    if (!folder) return;
    // `into` was sampled BEFORE the picker opened, and a group can die while it
    // is up: the dialog is modal to that popout, so the user cannot close it
    // from there, but a command or a layout mode driven from the main window
    // can dock the card back and dispose the group under us. A disposed group
    // is not a destination — fall through to the grid's own placement rules
    // rather than handing `addPanel` a corpse.
    // another live session already in this checkout: new worktree, or share?
    if (!(await passesBusyFolderGate(folder))) return;
    // asked AFTER both waits: the group can die under either of them
    const stillOpen = into && api.groups.includes(into) ? into : null;
    await askName(folder, stillOpen);
  } catch (e) {
    // our breakage must be visible, not mute (fail-open)
    onError(errorText(e));
  }
}

/**
 * Open a document viewer on `filePath` — a NEW TAB every time (#530, §5.30).
 *
 * A module-level function taking the api, like every other imperative verb in
 * this file, so the scripted-check seam in `onReady` can call the same code the
 * controller does — through the controller it would race the effect that
 * installs it.
 *
 * The DECISION (focus / create) is `lib/document-panels`'; this is only the
 * dockview half of it, and since #530 removed the peek slot the dockview half
 * is a `focus` or an `addPanel` and nothing else. No panel is ever re-pointed,
 * so a viewer shows one document for its whole life and closes by its own ✕.
 * `documentHomeGroup` is what makes the new tab land BESIDE the ones already
 * open rather than in a group of its own each time.
 */
function openDocumentPanel(
  api: DockviewApi | null,
  filePath: string,
  colorScheme: 'light' | 'dark',
  attributionCardId?: string,
  side = false
): void {
  if (!api || !filePath) return;
  // a file goes with the session it was opened from (issue 2252)
  if (attributionCardId) goToWorkspaceOf(api, attributionCardId);
  noteOpenedFile(filePath);
  const plan = planDocumentOpen(filePath, attributionCardId);
  if (plan.action === 'focus') {
    // ...open in another project's workspace, when it is not here: it comes over,
    // unsaved text and all
    const panel = api.getPanel(plan.id) ?? bringPanel(api, plan.id, () => documentHomeGroup(api));
    if (panel) {
      // one panel per file (#530), so "to the side" MOVES it: unless it is a
      // window of its own, or alone in its group and so beside the rest already
      if (side && panel.api.location.type === 'grid' && panel.group.panels.length > 1) {
        const group = documentSideGroup(api);
        if (group !== panel.group) panel.api.moveTo({ group });
      }
      panel.focus();
      // if that viewer had stopped following its file, this is the reader
      // asking for it back (#506)
      documentReopened(plan.id, filePath);
      // ...AND RAISE THE WINDOW IT LIVES IN, if that is not this one. `focus()`
      // ends in "make this panel active in its group", and a popped-out viewer
      // is alone in its group and therefore already active — so asking for a
      // file that is open in a viewer WINDOW used to be a literal no-op: no new
      // tab (correct), and nothing whatsoever on screen (not). That is the only
      // rule this registry still exists for, failing in the one case where the
      // document the user asked for is somewhere they may not be looking.
      const loc = panel.api.location;
      if (loc.type === 'popout') raisePopoutWindow(panel, loc.getWindow());
      return;
    }
    // The registry believes in a panel dockview does not have — only reachable
    // if a removal never reported. Correct the registry and open properly
    // rather than dropping the user's click on the floor (fail-open).
    forgetDocumentPanel(plan.id);
    openDocumentPanel(api, filePath, colorScheme, attributionCardId, side);
    return;
  }
  try {
    api.addPanel({
      id: plan.id,
      component: 'documentViewer',
      title: documentTabTitle(filePath),
      // ⚠️ THE ONE PLACE THE OLD NAME IS KEPT, DELIBERATELY (#1055). `params` is
      // frozen into the saved layout, so `sessionId` here is a key on disk in
      // every workspace written since the viewer shipped. Renaming it would
      // need a reader that accepts both for ever, to save one line from saying
      // what this comment says — and a reader that knew only the new key would
      // drop the attribution of every restored viewer, silently, which is the
      // very failure the rename exists to end. So: the WIRE name is `sessionId`,
      // the value is a CARD id, and this line and `DocumentViewerPanel`'s read
      // of it are the only two places that have to know.
      params: { path: filePath, colorScheme, sessionId: attributionCardId ?? null },
      position: { referenceGroup: side ? documentSideGroup(api) : documentHomeGroup(api) },
    });
  } catch (err) {
    // `addPanel` throwing means no panel was ever created, so `onDidRemovePanel`
    // will never fire for it — the registry would keep an entry for a panel that
    // does not exist, and the next request for that same file would `focus` a
    // ghost instead of opening it (it self-heals through the branch above, but a
    // click later). Reachable: `seq` restarts at 0 each renderer, and a
    // `fromJSON` that throws part-way through restore can leave a `doc-1` behind
    // for the prune to miss.
    forgetDocumentPanel(plan.id);
    console.error('[document] could not open a viewer', err);
  }
}

/**
 * Pop a viewer out to its own OS window, or dock it back (P2-E16-03, §5.30).
 *
 * "Pop it open in its own window is the same `addPopoutGroup` a session card
 * uses" — so this is `popOutCardPanel` with the session bookkeeping removed,
 * and the removal is the whole difference: a card's popout carries the two
 * dock-back semantics (a button toggle keeps the session alive, a window close
 * suspends it) because there is a CHILD PROCESS on the other end of it. A
 * viewer is a file on disk. Closing its window means "put it back", every time,
 * and dockview's own teardown does exactly that — the group returns to the
 * reference group it left. Nothing to disambiguate, so nothing is flagged.
 *
 * That reasoning is about the VIEWER, not about the window. A user can drag a
 * session card into a viewer's window, and docking back from here then closes
 * the window under that card too — with nothing arming the card's own
 * dock-back flag, so its session suspends. Deliberate: it is bit-for-bit what pressing the window's own ✕
 * does, and a viewer's control has no business deciding a session's fate.
 */
export function popOutDocumentPanel(api: DockviewApi | null, panelId: string): void {
  const panel = api?.getPanel(panelId);
  if (!api || !panel) return;
  const loc = panel.api.location;
  if (loc.type === 'popout') {
    loc.getWindow()?.close();
    return;
  }
  const popoutUrl = new URL('popout.html', window.location.href).toString();
  void api.addPopoutGroup(panel, { popoutUrl });
}

/**
 * The viewers "Close all documents" may take, in dockview's terms (#543).
 *
 * The RULE — which ones, and why a popped-out one is spared — is
 * `lib/document-panels`' `closableDocuments`, unit-pinned there. This is only
 * the dockview half: asking each panel where it currently lives. Written as one
 * function because both the command's ENABLED state and its RUN need the same
 * answer, and two reads of it are how a palette entry ends up offered and then
 * doing nothing.
 */
function closableDocumentIds(api: DockviewApi | null): string[] {
  if (!api) return [];
  return closableDocuments(
    api.panels.map((p) => ({ id: p.id, poppedOut: p.api.location.type === 'popout' }))
  );
}

/**
 * Pop a diff panel out to its own OS window, or dock it back (E24 Git v2 item 5).
 *
 * `popOutDocumentPanel` with nothing changed but the name, and the duplication is
 * deliberate rather than lazy: the two are the same four lines today and the
 * reasons they might diverge are different (a document has back/forward state to
 * preserve; a diff has two editor models to keep alive), so a shared helper would
 * be a joint nobody could safely cut later. The tab's right-click menu
 * (#1281) offers the same move as "Pop out to a new window" — dockview's own
 * tab menu is not registered in this build, so there is no native "Move to New
 * Window" — and this is the explicit button design §3 asks for, "for
 * discoverability".
 */
export function popOutDiffPanel(api: DockviewApi | null, panelId: string): void {
  const panel = api?.getPanel(panelId);
  if (!api || !panel) return;
  const loc = panel.api.location;
  if (loc.type === 'popout') {
    loc.getWindow()?.close();
    return;
  }
  const popoutUrl = new URL('popout.html', window.location.href).toString();
  void api.addPopoutGroup(panel, { popoutUrl });
}

/**
 * Open a `gitdiff-` panel for one comparison (E24 Git v2 item 5, design §3).
 *
 * The shape is `openDocumentPanel`'s, down to the self-heal: the DECISION
 * (focus / create) is `lib/diff-panels`', and this is only the dockview half.
 *
 * `documentHomeGroup` is what makes it land BESIDE whatever is already open in
 * the document area rather than in a group of its own each time — and the reason
 * `gitdiff-` is not spelled `diff-` is that this function would otherwise never
 * find that group. See `DIFF_PANEL_PREFIX`.
 */
function openGitDiffPanel(
  api: DockviewApi | null,
  target: DiffTarget,
  colorScheme: 'light' | 'dark'
): void {
  if (!api || !target.folder) return;
  if (target.attributionCardId) goToWorkspaceOf(api, target.attributionCardId);
  const plan = planDiffOpen(target);
  if (plan.action === 'focus') {
    const panel = api.getPanel(plan.id) ?? bringPanel(api, plan.id, () => documentHomeGroup(api));
    if (panel) {
      panel.focus();
      // ...AND RAISE THE WINDOW IT LIVES IN, if that is not this one. `focus()`
      // ends in "make this panel active in its group", and a popped-out panel is
      // alone in its group and therefore already active — so asking for a
      // comparison that is open in another WINDOW would be a literal no-op: no
      // second tab (correct) and nothing whatsoever on screen (not). The same
      // case `openDocumentPanel` records, and the same fix.
      const loc = panel.api.location;
      if (loc.type === 'popout') raisePopoutWindow(panel, loc.getWindow());
      return;
    }
    // The registry believes in a panel dockview does not have — only reachable
    // if a removal never reported. Correct the registry and open properly rather
    // than dropping the user's click on the floor (fail-open).
    forgetDiffPanel(plan.id);
    openGitDiffPanel(api, target, colorScheme);
    return;
  }
  try {
    api.addPanel({
      id: plan.id,
      component: 'gitDiffPanel',
      title: diffPanelTitle(target),
      params: { target, colorScheme },
      position: { referenceGroup: documentHomeGroup(api) },
    });
  } catch (err) {
    // `addPanel` throwing means no panel was ever created, so `onDidRemovePanel`
    // will never fire for it — the registry would keep an entry for a panel that
    // does not exist, and the next request for that same comparison would
    // `focus` a ghost instead of opening it.
    forgetDiffPanel(plan.id);
    console.error('[diff] could not open a diff panel', err);
  }
}

/**
 * The diff panel's dockview wrapper.
 *
 * `DocumentViewerPanel` minus everything a comparison does not have: no history
 * stack, no session attribution (a `gitdiff-` panel can be of a commit with no
 * session behind it), no title to set from inside. What is left is the two facts
 * only dockview knows — where the panel IS, and how to move it.
 */
function GitDiffPanelHost(
  props: IDockviewPanelProps<{ target?: DiffTarget; colorScheme?: string }>
): React.JSX.Element {
  const api = props.api;
  const containerApi = props.containerApi;
  // Where the panel IS, kept live: the toolbar's one control has to read "dock
  // back" the instant the window opens, and dockview is the authority on that.
  const [poppedOut, setPoppedOut] = React.useState(() => api.location.type === 'popout');
  React.useEffect(() => {
    setPoppedOut(api.location.type === 'popout');
    const d = api.onDidLocationChange(() => setPoppedOut(api.location.type === 'popout'));
    return () => d.dispose();
  }, [api]);
  const onPopoutToggle = React.useCallback(
    () => popOutDiffPanel(containerApi, api.id),
    [api, containerApi]
  );
  const layoutPref = React.useSyncExternalStore(subscribeDiffLayout, getDiffLayout);
  // Is the find bar open on THIS panel (#1054)? Published by `find.open`, with
  // the `gitdiff-` panel id in the cardId role — `DocumentViewerPanel`'s shape.
  const findBar = React.useSyncExternalStore(subscribeFindBar, findBarState);
  const target = props.params?.target;
  // A panel with no target is unreachable — `openGitDiffPanel` is the only thing
  // that mints one and it refuses a folderless target — but a layout restored
  // from disk hands `params` back verbatim, and an empty panel is better than a
  // throw that blanks the window.
  if (!target?.folder) return <div />;
  return (
    // POSITIONED, because the bar is absolute and must move nothing underneath
    // it — the same box `DocumentViewerPanel` puts it in.
    <div style={{ position: 'relative', blockSize: '100%' }}>
      {/* The same `ContributionBoundary` argument `DocumentViewerPanel` records:
          a dockview panel has no other boundary above it but the renderer ROOT,
          so a throw in here would blank every session pane in the window. */}
      <ContributionBoundary id="git-diff-panel">
        <GitDiffView
          target={target}
          colorScheme={props.params?.colorScheme === 'light' ? 'light' : 'dark'}
          poppedOut={poppedOut}
          onPopoutToggle={onPopoutToggle}
          panelId={api.id}
          layoutPref={layoutPref}
        />
      </ContributionBoundary>
      {/* Find over the diff (#1054, §5.31). The provider is DELEGATED, so what
          this mounts hands straight to Monaco's own find and closes itself;
          the bar is only ever SEEN greyed, saying the diff has not loaded.
          No `sessionId` — a diff panel can be of a commit with no session
          behind it. Outside the boundary, as the document's is. */}
      {findBar.openOn === api.id && (
        <FindBar
          cardId={api.id}
          panelId="gitdiff"
          panelTitleKey="grid.viewDiff"
          // clear of `.diff-toolbar`, whose controls are the only ones here
          insetBlockStart={34}
        />
      )}
    </div>
  );
}

/**
 * Open (or focus) the all-changes panel for a card (E24 Git v2 item 9).
 *
 * ⚠️ **NO REGISTRY, UNLIKE `gitdiff-`, AND THAT IS THE SHAPE OF THE THING.** There
 * is exactly one "everything that changed" per card, so the id is derivable —
 * `allchanges-<cardId>` — and `getPanel` is the whole lookup. A `gitdiff-` panel
 * is per COMPARISON and a card can want several at once, which is why that family
 * needs a map; keeping a second copy of the truth here could only go stale.
 */
function openAllChangesPanel(
  api: DockviewApi | null,
  cardId: string,
  folder: string,
  colorScheme: 'light' | 'dark',
  // The tab's label, passed in because this is module scope and `t` comes from
  // `useTranslation` — the same reason `openGitDiffPanel` takes a pure
  // `diffPanelTitle` rather than translating in here.
  title: string
): void {
  if (!api || !cardId || !folder) return;
  goToWorkspaceOf(api, cardId);
  const id = allChangesPanelId(cardId);
  const existing = api.getPanel(id) ?? bringPanel(api, id, () => documentHomeGroup(api));
  if (existing) {
    existing.focus();
    // ...AND RAISE ITS WINDOW, the case `openGitDiffPanel` records: a popped-out
    // panel is alone in its group and therefore already active, so `focus()`
    // alone would be a literal no-op with nothing on screen.
    const loc = existing.api.location;
    if (loc.type === 'popout') raisePopoutWindow(existing, loc.getWindow());
    return;
  }
  try {
    api.addPanel({
      id,
      component: 'allChangesPanel',
      title,
      // ⚠️ **`sessionId`, AND ON NO ACCOUNT `cardId`.** `IdentityTab` reads
      // `params.cardId` to mean "this tab IS that card's", and resolves the
      // store's title from it — so a `cardId` here made the panel's tab render
      // the SESSION's name, identical to the session card's own tab beside it.
      // Two tabs with one name, which is the collision item 5's prefix rename
      // was about, in the tab strip instead of the id space. `IdentityTab`'s own
      // comment states the rule ("a DERIVED tab carries no cardId, so its
      // dockview title still wins") and an e2e is what caught me breaking it.
      // The value is the same card id either way — see `lib/document-open.ts`
      // on why this chain calls one `sessionId`.
      params: { folder, colorScheme, sessionId: cardId },
      position: { referenceGroup: documentHomeGroup(api) },
    });
  } catch (err) {
    console.error('[diff] could not open the all-changes panel', err);
  }
}

/** The all-changes panel's dockview wrapper — `GitDiffPanelHost`'s twin. */
function AllChangesPanelHost(
  props: IDockviewPanelProps<{ folder?: string; colorScheme?: string; sessionId?: string }>
): React.JSX.Element {
  const api = props.api;
  const containerApi = props.containerApi;
  const [poppedOut, setPoppedOut] = React.useState(() => api.location.type === 'popout');
  React.useEffect(() => {
    setPoppedOut(api.location.type === 'popout');
    const d = api.onDidLocationChange(() => setPoppedOut(api.location.type === 'popout'));
    return () => d.dispose();
  }, [api]);
  const onPopoutToggle = React.useCallback(
    () => popOutDiffPanel(containerApi, api.id),
    [api, containerApi]
  );
  const layoutPref = React.useSyncExternalStore(subscribeDiffLayout, getDiffLayout);
  // Is the find bar open on THIS panel (issue 1656)? `GitDiffPanelHost`'s
  // shape: the `allchanges-` panel id plays the cardId role.
  const findBar = React.useSyncExternalStore(subscribeFindBar, findBarState);
  const folder = props.params?.folder;
  // Unreachable through `openAllChangesPanel`, which refuses a folderless card —
  // but a layout restored from disk hands `params` back verbatim, and an empty
  // panel is better than a throw that blanks the window.
  if (!folder) return <div />;
  return (
    // POSITIONED, because the bar is absolute and must move nothing underneath
    // it — the box `GitDiffPanelHost` and `DocumentViewerPanel` put it in.
    <div style={{ position: 'relative', blockSize: '100%' }}>
      <ContributionBoundary id="all-changes-panel">
        <AllChangesView
          folder={folder}
          colorScheme={props.params?.colorScheme === 'light' ? 'light' : 'dark'}
          poppedOut={poppedOut}
          onPopoutToggle={onPopoutToggle}
          panelId={api.id}
          layoutPref={layoutPref}
          cardId={props.params?.sessionId}
        />
      </ContributionBoundary>
      {/* Find over every file in the stack (issue 1656, §5.31). A `bar`
          provider, unlike the diff panel's: one box, one count, for all of
          them. No `sessionId`, as for a diff panel — the Session group is not
          one of this bar's. Outside the boundary, as the others are. */}
      {findBar.openOn === api.id && (
        <FindBar
          cardId={api.id}
          panelId="allchanges"
          panelTitleKey="allChanges.title"
          // clear of `.diff-toolbar`, whose controls are the only ones here
          insetBlockStart={34}
        />
      )}
    </div>
  );
}

function DocumentViewerPanel(
  props: IDockviewPanelProps<{
    path?: string;
    colorScheme?: string;
    sessionId?: string | null;
    // NO `pinned`, and its absence is a decision (#530). A saved layout written
    // before this change carries one, and `fromJSON` hands the whole params
    // blob back verbatim — so the key still ARRIVES here. It is simply never
    // read: dockview does not validate params, nothing draws a pin any more,
    // and the restore drops every `doc-` panel moments later anyway (see
    // `onReady`). A stale pin therefore cannot crash and cannot resurrect the
    // behaviour, which `document-peek.spec` proves by planting one.
  }>
): React.JSX.Element {
  const api = props.api;
  const containerApi = props.containerApi;
  // Stable identity: the viewer holds this in an effect's deps, so an inline
  // arrow would re-run `setTitle` on every render of the panel.
  const setTitle = React.useCallback((title: string) => api.setTitle(title), [api]);

  // The file was renamed (E43 step 8): the panel is still on it, by its new name,
  // for the next "open this file", for a rebuild, and for the saved layout.
  // From the props: `api.getParameters()` is empty until something updates them.
  const pathNow = React.useRef(props.params?.path);
  pathNow.current = props.params?.path;
  React.useEffect(() => {
    return subscribeFileChanges((c) => {
      const path = pathNow.current;
      if (c.type !== 'moved' || !path) return;
      const to = pathAfter(path, c.from, c.to);
      if (to === path) return;
      pathNow.current = to;
      renameDocumentPanel(api.id, to);
      api.updateParameters({ path: to });
    });
  }, [api]);

  // Where the panel IS, kept live: the header's one control has to read "dock
  // back" the instant the window opens, and dockview is the authority on that
  // (the same `onDidLocationChange` a card uses for its own toggle).
  const [poppedOut, setPoppedOut] = React.useState(() => api.location.type === 'popout');
  React.useEffect(() => {
    setPoppedOut(api.location.type === 'popout');
    const d = api.onDidLocationChange(() => setPoppedOut(api.location.type === 'popout'));
    return () => d.dispose();
  }, [api]);

  // "dockview just moved your DOM" (#562) — the document panel's own copy of
  // the signal `SessionCardPanel` raises for a card's panels (#555).
  //
  // A DOCUMENT PANEL IS NOT A CARD PANEL, and that is the whole reason this is
  // here rather than threaded through a prop: `PanelContext.dockEpoch` is built
  // by `SessionCardPanel` and handed to the panel CONTRIBUTIONS. A viewer is a
  // top-level dockview panel with no card and no context, so it had no route to
  // this fact at all — measured, two documents in one group: read halfway down
  // one, glance at the other, come back, 722 -> 0.
  //
  // All three events, like the card's, rather than the one that happens to fire
  // today: they are rare, the handler is a counter, and re-applying a scroll
  // position the pane is already at is a no-op.
  const [dockEpoch, setDockEpoch] = React.useState(0);
  React.useEffect(() => {
    const bump = (): void => setDockEpoch((n) => n + 1);
    const ds = [api.onDidActiveChange(bump), api.onDidGroupChange(bump), api.onDidLocationChange(bump)];
    return () => ds.forEach((d) => d.dispose());
  }, [api]);

  // §5.24 attribution, resolved from the STORE and not from params — the same
  // argument `IdentityTab` records: a rename or a re-assigned accent has to
  // reach a viewer that has been on screen for an hour, and a copy frozen into
  // the layout blob at `addPanel` never could.
  //
  // `params.sessionId` is the persisted key and it holds a CARD id — see
  // `openDocumentPanel` for why the key kept its old name (#1055).
  const attributionCardId = props.params?.sessionId ?? null;
  const sessionName = React.useSyncExternalStore(subscribeStore, () =>
    attributionCardId ? sessionStore.getCardTitle(attributionCardId) : undefined
  );
  const sessionAccent = React.useSyncExternalStore(subscribeStore, () =>
    attributionCardId ? sessionStore.getCardAccent(attributionCardId) : undefined
  );
  // Where that session works, for a breadcrumb relative to it: the project, and
  // the worktree when the agent moved into one. Two scalars, so each settles.
  const sessionFolder = React.useSyncExternalStore(subscribeStore, () =>
    attributionCardId
      ? sessionStore.getState().sessions.find((s) => s.id === attributionCardId)?.folder
      : undefined
  );
  const sessionWorkFolder = React.useSyncExternalStore(subscribeStore, () =>
    attributionCardId ? sessionStore.getCardWorkFolder(attributionCardId) : undefined
  );
  // AN EDITOR OUTLIVES THE SESSION IT WAS OPENED FROM (§5.30), and says so
  // (§5.37): once the store stops answering for the card, the last name it gave
  // is kept and marked closed. A card that never had one (the store has not
  // answered yet) gets no chip, never a raw card id.
  const lastSession = React.useRef<DocumentAttribution | undefined>(undefined);
  const session = React.useMemo((): DocumentAttribution | undefined => {
    if (attributionCardId && sessionName) {
      return {
        name: sessionName,
        accent: sessionAccent,
        folders: [sessionFolder, sessionWorkFolder].filter((f): f is string => !!f),
      };
    }
    return lastSession.current ? { ...lastSession.current, closed: true } : undefined;
  }, [attributionCardId, sessionName, sessionAccent, sessionFolder, sessionWorkFolder]);
  React.useEffect(() => {
    if (session && !session.closed) lastSession.current = session;
  }, [session]);

  const onPopoutToggle = React.useCallback(
    () => popOutDocumentPanel(containerApi, api.id),
    [api, containerApi]
  );

  // Is the find bar open on THIS viewer (#533)? Published by `find.open`, which
  // runs in App's keydown handler and cannot reach this tree — the same
  // publish/subscribe a session card uses, with the `doc-` panel id in the
  // cardId role.
  const findBar = React.useSyncExternalStore(subscribeFindBar, findBarState);

  return (
    // §5.30's litmus #3, in one wrapper: "read-only and out of band, wrapped in
    // `ContributionBoundary`; a viewer that throws cannot touch a session".
    // Without it a throw from the viewer's render or an effect propagates to the
    // renderer ROOT — there is no other boundary above a dockview panel — and
    // blanks every session pane in the window. The panel is not a contribution,
    // but the containment argument is the same one, and so is the component.
    // NOT KEYED ANY MORE (#530). P2-E16-03 keyed this on the path because
    // `ContributionBoundary` latched `failed` with no reset, and under a
    // REUSABLE peek slot one document that threw would poison the slot for
    // every glance after it. Nothing re-points a panel now — `path` is fixed
    // for the panel's life, the only later `updateParameters` on a `doc-` panel
    // being the theme heal, which merges — so the key could never change and
    // the remount it bought is unreachable.
    //
    // WHAT THAT COSTS, said plainly rather than left to be discovered: the
    // boundary renders NOTHING on failure (see `boundary.tsx`), so a viewer
    // that throws is a BLANK panel with a live tab title. It no longer stays
    // blank for the life of the panel, though — #463 gave the boundary a reset,
    // and this component re-renders often enough (the find bar opening, the
    // session store answering, a dock move, a pop-out) that a viewer which
    // threw once is retried by the next one of those. A viewer that throws
    // three times in a row is out of retries and blank for good; the recovery
    // then is the gesture it always was — close the tab and open the file
    // again, which is a fresh panel and a fresh boundary.
    // POSITIONED, because the bar is absolute and must move nothing underneath
    // it (§5.31 litmus 5) — the same box `SessionCardPanel` puts it in.
    <div style={{ position: 'relative', blockSize: '100%' }}>
      <ContributionBoundary id="document-viewer">
        <DocumentViewer
          path={props.params?.path ?? ''}
          panelId={api.id}
          colorScheme={props.params?.colorScheme === 'light' ? 'light' : 'dark'}
          onTitleChange={setTitle}
          poppedOut={poppedOut}
          onPopoutToggle={onPopoutToggle}
          session={session}
          // the reader's place, across a dockview move (#562)
          dockEpoch={dockEpoch}
        />
      </ContributionBoundary>
      {/* Document find (#533, §5.31). NO `sessionId`: a viewer is
          session-ATTRIBUTED and not session-owned, so there is no live session
          to search and `find-session` excludes itself from the groups. OUTSIDE
          the boundary, like the card's is: the bar is ours, not the viewer's,
          and a viewer that throws withdraws its surface — which the bar already
          knows how to say out loud (a greyed "nothing to search here") rather
          than vanishing along with it. */}
      {findBar.openOn === api.id && (
        <FindBar
          cardId={api.id}
          panelId="document"
          panelTitleKey="find.group.document"
          // clear of `.doc-header` and the breadcrumb under it — see the
          // prop's own note
          insetBlockStart={58}
        />
      )}
    </div>
  );
}

const components = {
  sessionCard: SessionCardPanel,
  diffPane: DiffPanel,
  documentViewer: DocumentViewerPanel,
  gitDiffPanel: GitDiffPanelHost,
  allChangesPanel: AllChangesPanelHost,
};

/**
 * The grid's dispatch-dialog opener, reachable from a card (P2-E13-03).
 *
 * ⚠️ MODULE-LEVEL, AND IT HAS TO BE. `components` above is module-level — dockview
 * is handed the component map once — so `SessionCardPanel` receives
 * `IDockviewPanelProps<CardParams>` and nothing else. It cannot see the grid's
 * state, which is where the dialog lives, and the dialog lives there for the
 * picker's reason: the card it will create does not exist yet.
 *
 * The alternative was a second dialog instance per card, which is a second copy of
 * the gesture and one dialog per open session in the DOM.
 *
 * ONE GRID PER RENDERER makes this safe: a dockview popout is another WINDOW but
 * the same document and the same module instance, which is the same assumption the
 * dock-back arms in this file already rest on. Installed and cleared by the grid's
 * own effect, so a torn-down grid leaves no arm behind.
 */
let openDispatchDialog: DispatchOpener | null = null;

/**
 * The busy-folder question (E42 step 2, #1506; `lib/busy-folder.ts`), asked
 * after the folder picker and before the naming dialog. Answers true to go on
 * with a plain session in that folder, false when the person chose a new
 * worktree instead (or cancelled). Installed by App; none installed (a test
 * harness) means go on, which is today's behaviour. Fail-open: a gate that
 * throws is a gate that said yes.
 */
export type BusyFolderGate = (folder: string) => Promise<boolean>;
let busyFolderGate: BusyFolderGate | null = null;

export function setBusyFolderGate(gate: BusyFolderGate | null): void {
  busyFolderGate = gate;
}

async function passesBusyFolderGate(folder: string): Promise<boolean> {
  if (!busyFolderGate) return true;
  try {
    return await busyFolderGate(folder);
  } catch {
    return true;
  }
}

type DispatchOpener = (
  from: { id: string; name: string },
  opts?: { into?: DockviewApi['groups'][number] | null; templateId?: string }
) => void;

/** Our dockview theme (#84) — one definition, applied at ready and on switch. */
function dockviewTheme(colorScheme: 'light' | 'dark'): DockviewTheme {
  return {
    name: 'switchboard',
    className: 'dockview-theme-switchboard',
    colorScheme,
    tabGroupIndicator: 'none',
  };
}

// live-id mapping, allow-all and per-card presentation all live in the store
// now (P2-E15-07, P2-E15-08) — see store/session-store.ts.

// ── WHEN A POPOUT WINDOW EMPTIES, WHERE DOES ITS LAST CARD GO? (#656, #657) ──
//
// dockview returns EVERY member of a closing popout window through ONE
// reference — `disposePopoutWindow` does `moveGroupWithoutDestroying({ from:
// group, to: referenceGroup })`, and `referenceGroup` is the group the window
// was torn from, recorded once when it opened. #558 gave the gesture we drive
// ourselves (⤡ with company) a proper answer via `dockBackTarget`. These three
// functions give the same answer to the returns DOCKVIEW drives, which #558
// could not touch and #657 is: the window closed from the OS, the ⤡ that
// empties it, a card left holding a window its opener made.
//
// THE CORRECTION IS A SECOND MOVE, AFTER THE PANEL IS SAFELY IN THE GRID, and
// that is not a detail — it is the whole reason this shape exists rather than
// the obvious one. Moving the LAST panel out of a popout group destroys the
// group, which closes its OS window, which makes Chromium strip every listener
// off the document it tears down — including React's, on the card DOM dockview
// adopted into that window. The card comes home rendering perfectly and
// answering nothing (#292 from the other side; it cost #564 an entire attempt).
// A grid→grid move is not that move and is perfectly safe.
//
// WHAT TELLS A RETURN FROM A DRAG is the ORDER of two dockview events, read off
// dockviewComponent.js rather than guessed:
//
//   * a window closing does `moveGroupWithoutDestroying` FIRST — which sets the
//     panel's group, firing `onDidLocationChange` — and only then
//     `doRemoveGroup(group)`, which removes the popout service entry and fires
//     `onDidRemovePopoutGroup`;
//   * a user dragging the last tab out does it the other way round:
//     `_doMoveGroupOrPanel` removes the panel, sees the group empty, calls
//     `doRemoveGroup` (→ `onDidRemovePopoutGroup`) while the panel is in LIMBO,
//     and re-opens it at the user's drop target afterwards.
//
// So: the location handler notes a card that has already come home, and
// `onDidRemovePopoutGroup` reads that note. A dragged card has not landed yet
// when the note is read, so it is never in it — which is exactly right, because
// a card the user dropped somewhere is not a card that needs placing.

/**
 * Cards whose `setMoving` the lone ⤡ armed, with the watchdog that releases it.
 *
 * The flag has to outlive the click: `w.close()` does not tear the window down
 * synchronously (the unload is a later task), so there is no `finally` to
 * release it in. The settle is the ordinary release; the watchdog is for the
 * window that never comes back at all — a card left permanently `isMoving`
 * would stop suspending when its window is closed, which is a worse bug than
 * the one this fixes.
 */
const armedDockBacks = new Map<string, ReturnType<typeof setTimeout>>();
/**
 * Cards dockview has just moved out of a popout and into the grid, waiting for
 * the `onDidRemovePopoutGroup` that confirms the window is gone — each with the
 * `home` it had AT THAT MOMENT.
 *
 * The snapshot is the whole reason this is a map and not a set, and it was
 * measured rather than reasoned: without it the fix silently did nothing.
 * dockview's return fires a layout change, `captureSlots` runs on it, sees the
 * card in a perfectly real grid group and banks that group as the card's home —
 * so by the time the settle asks "is this slot yours?", the answer has become
 * yes for the one card the question exists for. The record taken as the card
 * crossed back is the honest one.
 *
 * Entries live for ONE TASK — see `noteCardCameHome` for why an unread note is
 * a live hazard rather than a harmless leftover.
 */
const cameHomeFromPopout = new Map<string, SlotRef | null>();
/** Long enough that a slow window teardown is never mistaken for a lost one,
 *  short enough that a card is not stuck in that state for a working day. */
const DOCK_BACK_WATCHDOG_MS = 10_000;

function armDockBack(cardId: string): void {
  disarmDockBack(cardId);
  sessionStore.setMoving(cardId, true);
  armedDockBacks.set(
    cardId,
    setTimeout(() => {
      armedDockBacks.delete(cardId);
      sessionStore.setMoving(cardId, false);
      console.warn('[popout] a card never came home from its dock-back; releasing it');
    }, DOCK_BACK_WATCHDOG_MS)
  );
}

function disarmDockBack(cardId: string): void {
  const timer = armedDockBacks.get(cardId);
  if (timer === undefined) return;
  clearTimeout(timer);
  armedDockBacks.delete(cardId);
  sessionStore.setMoving(cardId, false);
}

/**
 * Drop every dock-back arm and note — the grid they belong to is going away.
 *
 * A `setMoving` flag that outlives its dockview instance is a card that will
 * never suspend when its window is closed,
 * and no gesture would ever clear it: the settle that normally does is driven
 * by an event that instance will not fire again.
 */
export function forgetDockBacks(): void {
  for (const cardId of [...armedDockBacks.keys()]) disarmDockBack(cardId);
  cameHomeFromPopout.clear();
}

/**
 * Is this popout→grid transition dockview handing the card back?
 *
 * The two moves we make ourselves are excluded, because both have already
 * decided where the card goes: the ⤡-with-company branch `moveTo`s it, and
 * hiding removes the panel outright (there is not even a panel left to place).
 * The lone ⤡ arms `isMoving` as well and IS one of dockview's returns —
 * `armedDockBacks` is how it says so.
 *
 * Exported with the rest of the mechanism: it is the RULE half of the
 * discriminator, and the one part of it a unit test can ask directly.
 */
export function isDockviewReturn(cardId: string): boolean {
  if (sessionStore.isHiding(cardId)) return false;
  return armedDockBacks.has(cardId) || !sessionStore.isMoving(cardId);
}

/**
 * The location handler's half of the note — see the block comment above.
 *
 * Exported with `settleDockedBackCards` because the PAIR is the mechanism and
 * neither half means anything alone: the note is what makes a dockview return
 * distinguishable from a user drag, and the settle is what reads it. The unit
 * tests drive both against `fakeGrid`; the real event ORDER that fills the note
 * is only observable in e2e, and `popout-dock-back.spec.ts` is where it is
 * pinned.
 */
export function noteCardCameHome(cardId: string): void {
  cameHomeFromPopout.set(cardId, sessionStore.getPresentation(cardId).home);
  // ...AND IT EXPIRES IN THIS TASK, which is the other half of the
  // discriminator and not a tidy-up. A note is only ever read by the
  // `onDidRemovePopoutGroup` dockview fires LATER IN THE SAME SYNCHRONOUS
  // OPERATION — `disposePopoutWindow` moves the panels home and then removes
  // the group — so a microtask is comfortably after every honest reader.
  //
  // THREE OTHER popout→grid moves leave a note nothing will ever drain, and
  // the list is exhaustive against `dockviewComponent.js` rather than plausible:
  //
  //  1. a tab dragged out of a window that SURVIVES — no group is removed, so
  //     `onDidRemovePopoutGroup` never fires at all;
  //  2. the drag that EMPTIES one — `_doMoveGroupOrPanel` removes the group
  //     while the panel is still in limbo, so the settle runs before the note
  //     exists;
  //  3. a window whose reference group is gone (`disposePopoutWindow`'s
  //     `else if (anchorPresent && ...)` branch, :1268): `doRemoveGroup` runs
  //     at :1292 and the location only becomes `grid` at :1297, so again the
  //     settle is first. This one is a REAL close that gets no placement, and
  //     it is deliberately left alone: that branch re-docks the whole popout
  //     group into the grid intact (`doAddGroup(group, [0])`), so nobody is
  //     routed through a reference and there is no unearned slot to correct.
  //     Covering it would need a second trigger; it wants its own ticket.
  //
  // Left in the map, any of the three would be drained by an unrelated window
  // closing minutes later and would teleport a card the user had deliberately
  // placed, on a `home` snapshot taken before they placed it.
  queueMicrotask(() => cameHomeFromPopout.delete(cardId));
}

/**
 * Place every card a just-closed popout window handed back (#656, #657).
 *
 * Deferred by a microtask for `rescueStrandedPopouts`' reason: dockview fires
 * `onDidRemovePopoutGroup` from INSIDE its own teardown, and moving a panel
 * there is moving furniture out from under it. A microtask lands after the
 * whole synchronous disposal, when the layout has settled.
 *
 * Exported for the unit tests, which drive it against `fakeGrid` — the real
 * ordering is e2e's, this is the placement.
 */
export function settleDockedBackCards(api: DockviewApi): void {
  const cards = [...cameHomeFromPopout];
  cameHomeFromPopout.clear();
  if (cards.length === 0) return;
  // A QUIT IS NOT A DOCK-BACK. The layout being written on the way out is the
  // one WITH the popout in it, and §5.25 promises that window comes back; the
  // same is true of a restore, which is that layout being rebuilt. Cards are
  // still disarmed, because the flag must never outlive the gesture.
  const settle = !sessionStore.isTearingDown() && !sessionStore.isRestoringLayout();
  queueMicrotask(() => {
    for (const [cardId, home] of cards) {
      try {
        if (settle) placeCardComingHome(api, cardId, home);
      } catch (err) {
        // fail-open, per card: one card we cannot place must not cost the
        // others their placement, and none of this may throw into dockview
        console.error('[popout] could not place a card coming home', err);
      } finally {
        disarmDockBack(cardId);
      }
    }
  });
}

/**
 * One card: keep where dockview put it, or move it to where it belongs.
 *
 * `home` is the record the card carried across, NOT the one in the store — see
 * `cameHomeFromPopout` for the layout-change race that makes the difference
 * between this fix working and this fix being a no-op.
 */
function placeCardComingHome(api: DockviewApi, cardId: string, home: SlotRef | null): void {
  const panel = api.getPanel(`session-${cardId}`);
  if (!panel) return; // hidden, closed, or it went down with its window
  // its project is not on screen: it goes to that one's workspace (issue 2252)
  if (sendToOwnWorkspace(api, cardId, home)) return;
  // a pinned card is not of this project: it stays where the window handed it
  // back, or goes to the pinned area (issue 2253)
  if (!slotCounts(cardId)) {
    settlePinnedArea(api);
    return;
  }
  const landing = panel.group;
  // It is in ANOTHER window — dragged on somewhere while we waited a
  // microtask, or restored into a popout. Not ours to move.
  if (landing.api.location.type !== 'grid') return;
  const homeGroup = slotGroup(api, home);
  if (
    keepsInheritedGroup({
      landingGroupId: landing.id,
      landingGroupSize: landing.panels.length,
      homeId: homeGroup?.id ?? null,
    })
  ) {
    return;
  }
  // It is alone in a slot that is not its own: the reference it inherited. The
  // landing group is EXCLUDED from the fallback — dockview un-hides the husk on
  // the way in, so "the first visible grid group" is now the wrong slot itself.
  const dest = dockBackTarget(api, home, landing);
  if (dest.group === landing) return;
  // OUR move, not a user drag (see setMoving) — and note the emptied landing
  // group goes with it: dockview destroys a group whose last panel leaves,
  // which is what clears the abandoned sliver off the screen.
  sessionStore.setMoving(cardId, true);
  try {
    panel.api.moveTo({ group: dest.group, ...(dest.index >= 0 ? { index: dest.index } : {}) });
  } catch (err) {
    console.error('[popout] could not place a card coming home', err);
    // ...and put the slot away again, exactly as the ⤡ branch does: an empty
    // shell left visible is a blank pane the user has to look at.
    if (dest.revived && dest.group.panels.length === 0) dest.group.api.setVisible(false);
  } finally {
    sessionStore.setMoving(cardId, false);
  }
}

/**
 * Pop a card out to its own OS window, or dock it back in.
 *
 * Takes the container api and a card id rather than a mounted panel's props:
 * commands and layout modes drive cards that may not be mounted, and there
 * must be exactly ONE implementation of the toggle — the two dock-back
 * semantics below are subtle enough without a second copy.
 */
export function popOutCardPanel(api: DockviewApi | null, cardId: string): void {
  // asked of a session whose project is not on screen (its row's menu): there
  // is a card to move only in its own workspace
  if (!api?.getPanel(`session-${cardId}`)) goToWorkspaceOf(api, cardId);
  const panel = api?.getPanel(`session-${cardId}`);
  if (!api || !panel) return;
  const loc = panel.api.location;
  if (loc.type === 'popout') {
    const w = loc.getWindow();
    // ── ⤡ WITH COMPANY MEANS "BRING THIS CARD HOME", NOT "CLOSE THE WINDOW" ──
    //
    // Dock-back is normally a window close, and that was exact while a session
    // popout held exactly one card. It is not any more (#531): dockview hands
    // EVERY member of a closing popout back to the grid, and each one arrives
    // at the location handler above with no dock-back flag of its own — so
    // it is indistinguishable from the user closing the window, and gets
    // `dropLive`d and suspended. Docking one card back would tear down the live
    // session sitting next to it. #531 made that the ordinary shape rather than
    // something you could only reach by dragging a tab across windows.
    //
    // So when this card has company, move the PANEL and leave the window
    // standing. The question asked is "would closing this drag anyone else
    // home?", which is about the WINDOW and not this panel's group — a split
    // inside a popout, or a document viewer sharing it, counts the same way.
    //
    // `dockBackTarget` picks where it lands: the card's OWN slot when it still
    // has one, and otherwise #501's placement rules, in one place — a card that
    // never lived in the grid arrives where a new one would, never in the
    // document area and never inside somebody else's hidden husk.
    const company =
      !!w &&
      api.panels.some((p) => {
        if (p === panel) return false;
        const l = p.api.location;
        return l.type === 'popout' && l.getWindow() === w;
      });
    if (company) {
      const { home } = sessionStore.getPresentation(cardId);
      const dest = slotCounts(cardId)
        ? dockBackTarget(api, home)
        : { group: pinnedPane(api, cardId), index: -1, revived: false };
      // `setMoving`, which replaced E8-04's separate `markDockingBack` flag.
      // Both kept the session alive across the location change — the handler
      // bails before the suspend either way.
      sessionStore.setMoving(cardId, true);
      try {
        panel.api.moveTo({ group: dest.group, ...(dest.index >= 0 ? { index: dest.index } : {}) });
      } catch (err) {
        // The group died between the lookup and the move. `moveTo` is
        // synchronous, so this is an exception and would otherwise escape a
        // click handler; the card stays in its window instead, which is a
        // dock-back that visibly did nothing — hence the log, so it is not also
        // an INVISIBLE one.
        console.error('[popout] could not dock the card back', err);
        // ...and put the slot away again. We un-hid it to land in, and an empty
        // shell left visible is a blank pane the user has to look at.
        if (dest.revived && dest.group.panels.length === 0) dest.group.api.setVisible(false);
      } finally {
        sessionStore.setMoving(cardId, false);
      }
      sendToOwnWorkspace(api, cardId, home);
      return;
    }
    // ── THE LAST CARD OUT STILL LEAVES BY CLOSING THE WINDOW ────────────────
    //
    // and it must, which is worth writing down because the obvious symmetry —
    // `moveTo` here as well, then close the empty window — is a trap that has
    // already cost one attempt at this issue (#564). dockview's
    // `_doMoveGroupOrPanel` removes the panel from its group, then destroys the
    // now-empty group BEFORE re-opening the panel at its destination
    // (`doRemoveGroup(sourceGroup)` sits between the two, outside the moving
    // lock). Destroying a popout group closes its OS window, and Chromium
    // strips every listener off the document it tears down — including React's,
    // on the card DOM dockview had adopted into that window. The card arrives
    // home rendering perfectly and answering nothing: #292's story, reached
    // from the other side. The window-close path does the move from INSIDE the
    // window's own teardown, while the document is still alive, which is why it
    // is the one that keeps a session usable.
    //
    // dockview then hands the panel to the group the WINDOW was created from,
    // which for the card that tore that window off IS its own slot: the two
    // placements agree on the case this branch actually serves. Where they
    // disagree — the card born in the window (#531) left holding a reference it
    // never earned, or a home that has moved on — `settleDockedBackCards`
    // corrects it AFTER the panel is safely in the grid (#656/#657). That is
    // the "second move" the previous version of this comment said needed its
    // own ticket; the ticket is done, and the correction is a grid→grid move,
    // which is the safe kind. Only the LAST-PANEL-OUT move is fatal.
    //
    // `setMoving`, and not the one-shot dock-back flag this branch used to
    // arm — the same swap the company branch made, for the same two reasons.
    // Both keep the session alive across the location change (the handler bails
    // before the suspend either way); this one ALSO covers the settle's own
    // corrective move below.
    //
    // The flag is released by the settle, or by its watchdog if the window
    // never comes back at all.
    //
    // only arm it when a window actually exists to close, else the flag would
    // be armed for a card that is going nowhere (E8-04's review made the same
    // point about the flag this replaces).
    if (w) armDockBack(cardId);
    w?.close();
    return;
  }
  // Drop a dock-back arm this card is still carrying — a window that never
  // came home (see `armedDockBacks`) must not leave the card flagged as moving now
  // that it is being popped out again.
  disarmDockBack(cardId);
  // same-origin popout.html; the terminal keeps running because its JS stays
  // in this window while its DOM is adopted into the new OS window (E8)
  const popoutUrl = new URL('popout.html', window.location.href).toString();
  void api.addPopoutGroup(panel, { popoutUrl });
}

/** Open a stranded editor again in the main window, on the same unsaved text. */
function rescueUnsavedEditor(api: DockviewApi, panel: DockviewApi['panels'][number]): void {
  // the file being edited: the panel may have followed a link since it opened
  const path = bufferOf(panel.id)?.loaded.path;
  if (!path) return;
  // Listed under the file it is on now, so opening that file finds this tab.
  // Unless another tab is on it already: this text must not land in that one's
  // place, so it gets a tab of its own beside it.
  const { sessionId } = (panel.params ?? {}) as { sessionId?: string | null };
  forgetDocumentPanel(panel.id);
  const plan = planDocumentOpen(path, sessionId ?? undefined);
  const id = plan.action === 'create' ? plan.id : `${panel.id}-rescued`;
  // out of the old panel first: removing it forgets whatever text it still has
  moveBuffer(panel.id, id);
  const params = { ...(panel.params), path };
  api.removePanel(panel);
  api.addPanel({
    id,
    component: 'documentViewer',
    title: documentTabTitle(path),
    params,
    position: { referenceGroup: documentHomeGroup(api) },
  });
}

/**
 * Bring home every card whose popout window died without telling anyone (#292).
 *
 * #279 taught the registry to notice a window that closed with no event — the
 * task bar's close, a crash, the OS taking it. That stopped the bookkeeping
 * lying; it did not give the user their session back. dockview still has the
 * card in a popout group whose window is a corpse, so the card is in no window
 * at all: not in the grid, not on screen, and reachable only by closing the
 * card outright. This is the half that puts it back.
 *
 * THE CARD IS REBUILT, NOT MOVED, and that is the fact the whole shape hangs
 * on. dockview ADOPTS a popped-out card's DOM into the other window's document,
 * and when the OS destroys that window Chromium strips every event listener off
 * every node in the document it is tearing down — React's included. Carrying
 * those nodes back into the main window gives you a card that renders perfectly
 * and answers no clicks: a picture of a session, with a Resume button that does
 * nothing. (That was this function's first draft; the e2e below is what caught
 * it, and no unit test could have.) So the dead panel is taken away and the card
 * is built again from its record — the ladder's hidden rung and a reveal, both
 * of which already exist and are how every panel-less card comes back.
 *
 * AND IT SUSPENDS, exactly as a clean close does. To the user a window taken by
 * the OS and a window closed with its own X are the same event; whether dockview
 * happened to hear about it is our implementation detail, and "closing a popout
 * suspends the session — unless we missed the close" is not a rule anybody could
 * hold in their head. The card's own `onDidLocationChange` handler would
 * normally do this (E8-04), and cannot here: it never sees a location change,
 * because its panel goes straight from the dead window to nowhere. So the two
 * store writes and `dropLive` are made here instead, deliberately mirroring it.
 *
 * Not during teardown or a layout restore: both are moments when dockview's own
 * popout state is mid-flight, and a rescue then would rewrite the layout being
 * saved — quitting with a dead popout would lose the window arrangement it
 * should come back with. Neither costs the user the card: a quit leaves the
 * popout in the saved layout, so the next launch just reopens the window, and a
 * restore is where those windows are being created in the first place.
 */
export function rescueStrandedPopouts(api: DockviewApi | null): void {
  if (!api || sessionStore.isTearingDown() || sessionStore.isRestoringLayout()) return;
  try {
    for (const stranded of strandedByGroup(api.panels).values()) {
      for (const panel of stranded) {
        try {
          const cardId = /^session-(.+)$/.exec(panel.id)?.[1];
          // A DERIVED tab went into the window with its card, and both kinds are
          // DROPPED rather than rebuilt beside a suspended session.
          //
          // A diff has no record and no state worth keeping — the card's
          // Changes tab rebuilds it whenever it is asked for again.
          //
          // A VIEWER (P2-E16-03) could be rebuilt — the registry still knows its
          // path — and is deliberately not. §5.30 lists display-rescue among the
          // machinery a viewer inherits, so this is a divergence and is called
          // one: a rescued viewer would arrive UNASKED, a tab appearing in the
          // main window because a monitor went away. (Until #530 it was worse
          // than unasked — it would also have spent the peek slot, replacing
          // whatever the user was reading. That half of the argument is gone
          // with the slot; the unasked half is the whole of it now, and it is
          // enough.) "Restoring open viewers" is E16's *Not in scope* line, and
          // this is the same question in miniature; the file is one click away
          // and the click is the user's. Revisit with that item.
          if (!cardId) {
            // …EXCEPT ONE WITH UNSAVED TEXT (E43 step 5), which exists nowhere
            // else: it comes back to the main window, asked for or not.
            if (isUnsaved(panel.id)) rescueUnsavedEditor(api, panel);
            else api.removePanel(panel);
            continue;
          }
          rescueStrandedCard(api, cardId);
        } catch (err) {
          // fail-open, and the loop continues: one card that cannot be rebuilt
          // must not cost the others their rescue.
          console.error('[popout] could not bring a stranded card home', err);
        }
      }
    }
  } catch (err) {
    // The registry calls its listeners inside its own try (popout-windows'
    // `fire`), but the microtask that makes this rescue safe to run also puts
    // it OUTSIDE that protection — and `api.panels` on a dockview that is
    // mid-teardown is exactly the read `saveLayout` already guards against. An
    // uncaught rejection from a janitor would be a worse bug than the one it
    // fixes.
    console.error('[popout] the stranded-card sweep failed', err);
  }
}

/** One card: take the dead panel away, suspend, build it again in the grid. */
function rescueStrandedCard(api: DockviewApi, cardId: string): void {
  // The ladder's own "take the panel away, and this is NOT the user closing the
  // card": it flags the removal so `onDidRemovePanel` keeps the record, banks
  // the slot, and clears `poppedOut`. Removing the last panel of the popout
  // group is also what makes dockview forget the window and the empty shell it
  // left in the grid, so the ghost goes with it.
  removePanelKeepingSlot(api, cardId, 'hidden');
  // Then exactly what the card's own location handler does when a popout window
  // closes (E8-04) — because that is what happened. The card cannot do it for
  // itself here: it is being unmounted, and it never saw a location change,
  // since the panel went straight from the dead window to nowhere.
  closedWithItsWindow(cardId);
  sessionStore.forgetCardLiveIds(cardId);
  console.log(`[popout] window gone — rebuilding session-${cardId} in the grid`);
  // And build it again. NOT a move: when the OS destroys a window, Chromium
  // strips every event listener from the document it is destroying — including
  // the ones React put on the card's DOM, which dockview had adopted into that
  // window. Carrying those nodes back into the main window gives you a card
  // that RENDERS and answers no clicks: the Resume button below would be a
  // picture of a button. Only a fresh mount is a working card, which is why
  // this is the hidden rung and a reveal rather than `moveTo`.
  //
  // WITH focus, which the attention reveal deliberately does not take. Two
  // reasons, and neither is "it looked nicer": a clean close activates the
  // group it hands back, so this is parity again; and a reveal without focus
  // adds the panel INACTIVE, which for the card's own fresh group means a
  // rescued card that is present, correct, and drawn by nobody. The window that
  // just died is overwhelmingly the one the user was looking at.
  // nobody went to it: with another project on screen it waits in its own
  if (joinElsewhere(api, cardId)) {
    void window.switchboard.sessions.dropLive(cardId);
    return;
  }
  void revealCardPanel(api, cardId, true).catch((err) => {
    console.error('[popout] the rescued card could not be rebuilt', err);
  });
  // Last, because it is the only step that leaves this window: main lets the
  // session go, the same suspend a bare window close performs. Everything the
  // user can see is already right if this never comes back.
  void window.switchboard.sessions.dropLive(cardId);
}

/**
 * Bring the OS window a popped-out panel lives in to the FRONT (#571).
 *
 * THE RENDERER CANNOT DO THIS ON ITS OWN, which is why clicking a popped-out
 * session in the rail appeared to do nothing: `window.focus()` on another
 * window does not raise it on Windows. The intent has been in `focusSession`
 * since E9-01 and the mechanism was never able to carry it — so main does the
 * raising, keyed by the dockview group id it already tracks per popout window
 * (#531's registry).
 *
 * Both are attempted, in this order and deliberately: `window.focus()` is
 * synchronous, costs nothing and is enough on some platforms; the IPC is the one
 * that actually works on the owner's. Neither is load-bearing on the other.
 *
 * ONE DIRECTION ONLY. This raises a popout when the user asked for THAT session
 * — a rail click, the attention jump, a document opened by name. Focusing the
 * main window still leaves popouts exactly where they are, which the owner asked
 * for explicitly and which nothing here touches.
 */
function raisePopoutWindow(
  panel: IDockviewPanel,
  domWindow: Window | undefined,
  trace?: { cardId?: string; via?: string }
): void {
  domWindow?.focus();
  // THE WINDOW'S key, not the panel's group (#1456): a popout window can hold
  // several groups and main only knows it by the first one's id. Asking with
  // `panel.group.id` raised nothing for a session split beside another inside
  // a popout — the bug the issue's probe reproduced.
  const groupId = popoutWindowKey(panel.group);
  if (!groupId) return;
  const sent = { ...trace, panelGroupId: panel.group?.id };
  void window.switchboard?.raisePopout?.(groupId, sent)?.catch?.(() => {
    // a window that closed between the click and the answer: the click has
    // already done everything it can, and a rejection here would be an
    // unhandled one in a click handler
  });
}

/**
 * Whether a `focusSession` request LANDS (#1456): flashes the pane, and brings
 * the main window forward for a docked card.
 *
 * OPT-IN, by naming the list a person picked from (`via`). Every list in App
 * passes one; the attention auto-focus passes none (and `raiseWindow: false`).
 * Derived the other way round — "lands unless told not to raise" — the next
 * automatic caller that forgot the flag would flash AND take the foreground
 * outside #756's gates.
 */
export function landsFor(opts: { raiseWindow?: boolean; via?: string } | undefined): boolean {
  return !!opts?.via && opts.raiseWindow !== false;
}

/**
 * "Hand to the PM…" and "Show the board" (issue 2255) go to the PM's card, and
 * showing a card starts its session (issue 2259). One that is not running is
 * shown closed instead, with the button that opens it again, until the app is started again (one the USER
 * closed stays closed after that too: `putPmAway`). One that says why it is not
 * running goes on saying it. A PM that has had no message starts nothing by being
 * shown, and one that is waiting in line since the relaunch is starting already.
 */
export function keepClosed(cardId: string): void {
  const row = sessionStore.getState().sessions.find((s) => s.id === cardId);
  if (!row || endedCards.has(cardId) || restoredStarts.isWaiting(cardId)) return;
  if (!sessionExited(row) && row.status !== 'crashed') return;
  if (row.status === 'not-started' && !row.conversation) return;
  sessionStore.setPresentation(cardId, { suspended: true });
}

/** PMs whose own window has just closed, until main has said who closed it: see `closedWithItsWindow` */
const windowClosed = new Set<string>();

/** Is there a PM's session to close? Not while nobody has written to it. */
function hasSessionToClose(cardId: string): boolean {
  const row = sessionStore.getState().sessions.find((s) => s.id === cardId);
  return !!row && (!(row.status === 'not-started' && !row.conversation) || firstStartUnderWay(cardId));
}

/**
 * A popped-out card's window was closed: its session ends and the card stays,
 * suspended (E8-04). For a PM that is the user closing it, so it stays closed
 * after a restart too (issue 2316). Unless the app was asked to exit: its windows
 * go then, also when the exit is cancelled, and nobody closed the PM. Main knows
 * which of the two it was; without its answer nothing is marked.
 */
export function closedWithItsWindow(cardId: string): void {
  if (!sessionStore.isProjectPm(cardId)) return sessionStore.setPresentation(cardId, { suspended: true });
  // nobody has written to it: its card goes on waiting for the first message
  if (!hasSessionToClose(cardId)) return;
  sessionStore.setPresentation(cardId, { suspended: true });
  windowClosed.add(cardId);
  void windowClosedByUser().then((byUser) => {
    windowClosed.delete(cardId);
    if (!byUser || sessionStore.isTearingDown() || !sessionStore.isProjectPm(cardId)) return;
    if (sessionStore.getPresentation(cardId).suspended) sessionStore.setPresentation(cardId, { keptClosed: true });
  });
}

async function windowClosedByUser(): Promise<boolean> {
  try {
    return answered(await window.switchboard.popoutClosedByExit()) === false;
  } catch (err) {
    console.warn(`[popout] who closed the window was not answered: ${errorText(err)}`);
    return false;
  }
}

/** Did the user close this PM, or remove it, while its session was starting? */
function closedMeanwhile(cardId: string): boolean {
  if (sessionStore.wasDropped(cardId)) return true;
  const { keptClosed, suspended } = sessionStore.getPresentation(cardId);
  return keptClosed || (suspended && windowClosed.has(cardId));
}

/**
 * A card's session has come up. False when the user closed the PM meanwhile
 * (issue 2316): then the session ends, and the card stays closed. One that was
 * only shown closed (`keepClosed`) while its start was under way runs after all.
 */
function startLanded(cardId: string, liveId: string): boolean {
  if (closedMeanwhile(cardId)) {
    console.log(`[dock] session-${cardId} was closed while it started, so it ends again`);
    void window.switchboard.sessions.closeCard(cardId);
    return false;
  }
  sessionStore.clearCardNotStarted(cardId);
  sessionStore.mapLiveToCard(liveId, cardId);
  pmHasStarted(cardId);
  if (sessionStore.getPresentation(cardId).suspended) sessionStore.setPresentation(cardId, { suspended: false });
  return true;
}

/** How `focusCardIn` was asked. */
export interface FocusCardOpts {
  /** false: do not raise a popped-out card's OS window (the attention jump,
   *  which asks main through its own gated raise, #756) */
  raiseWindow?: boolean;
  /**
   * A PERSON asked for this card — a list click, the palette, a toast (#1456).
   * Only then does it LAND: the pane flashes, and a docked card's main window
   * comes forward if it was behind. Unset for every focus change the person did
   * not ask for (the attention auto-focus, auto-placement, the launch restore).
   */
  land?: boolean;
  /** which list the person picked it from — for the log line only */
  via?: string;
}

/**
 * Bring a card in front of the user — the body of the grid's `focusSession`, by
 * CARD id. Module-level so it is testable with a stand-in grid.
 *
 * Answers true when it raised a DIFFERENT window (a popped-out card): the
 * popout keyboard bridge must not then pull the main window in front of it.
 */
export function focusCardIn(
  api: Pick<DockviewApi, 'getPanel'> | null | undefined,
  cardId: string,
  opts: FocusCardOpts | undefined,
  reveal: (cardId: string) => Promise<void>
): boolean {
  const panel = api?.getPanel(`session-${cardId}`);
  const trace = { cardId, ...(opts?.via ? { via: opts.via } : {}) };
  // A docked card is in THIS window. Picked from somewhere that is not this
  // window (the palette run from a popout, a toast), this window may be behind,
  // and `window.focus()` alone does not raise it on Windows (#571), so main
  // does, as it does for `openDispatch`.
  // (The DOM `focus()` is the existing pattern — `openDispatch`, the hand-off —
  // and is not gated by the e2e no-activate seam; it is only reached when this
  // document has no focus, which Playwright never reports.)
  const bringForward = (): void => {
    if (document.hasFocus()) return;
    window.focus();
    void window.switchboard?.raiseMain?.(trace)?.catch?.(() => {});
  };
  // §5.8: "reveal triggers: ... user click anywhere (sidebar, event,
  // lamp)". Every one of those paths lands here, so a hidden card comes
  // back rather than the click doing nothing.
  if (!panel) {
    const shown = reveal(cardId);
    if (opts?.land) {
      // ...and it is still the card you asked for: once it is there, flash it,
      // and bring its window forward (one that came back in a window of its own
      // has just been opened, in front)
      void shown
        .then(() => {
          const back = api?.getPanel(`session-${cardId}`);
          if (!back) return;
          if (back.group?.api?.location?.type !== 'popout') bringForward();
          flashLanding(back.group?.element);
        })
        .catch(() => {
          // the reveal reports its own failures; the flash is decoration
        });
    }
    return false;
  }
  panel.focus();
  const loc = panel.group.api.location;
  if (loc.type !== 'popout') {
    if (opts?.land) {
      bringForward();
      flashLanding(panel.group.element);
    }
    return false;
  }
  // a popped-out card is in another OS window — focusing the panel alone
  // leaves it buried behind this one, so raise its window too (E9-01)
  if (opts?.raiseWindow !== false) raisePopoutWindow(panel, loc.getWindow(), trace);
  if (opts?.land) flashLanding(panel.group.element);
  return true;
}

/** The popout window's rect on screen, when this panel is in one. */
function popoutBoxOf(panel: IDockviewPanel): Box | null {
  const loc = panel.api.location;
  if (loc.type !== 'popout') return null;
  const w = loc.getWindow();
  // A CLOSED window is as good as no window (#292). Its proxy still answers,
  // with zeroes, and this rect becomes the card's remembered monitor — so a
  // layout change in the seconds between a popout dying and the sweep noticing
  // would quietly overwrite "where you left it" with a 0×0 box at the origin.
  if (!w || w.closed) return null;
  return { left: w.screenX, top: w.screenY, width: w.outerWidth, height: w.outerHeight };
}

/**
 * Remember where every session card currently sits (P2-E15-08).
 *
 * Runs on layout change beside the layout save, for the same reason: dockview
 * knows a card's slot only while its panel exists, and a hidden card's panel
 * does not. Writes that change nothing are dropped by the store, so this is
 * cheap despite firing on every drag frame's settle.
 */
export function captureSlots(api: DockviewApi): void {
  // Never during teardown: quit removes panels one at a time, so the survivors'
  // index inside a shrinking group keeps changing and we would persist that
  // churn as the LAST write before exit. Same guard as its two neighbours.
  if (sessionStore.isTearingDown() || isSwapping()) return;
  for (const panel of api.panels) {
    const m = /^session-(.+)$/.exec(panel.id);
    if (!m) continue;
    // A TABBED card's panel is in the shared stack, which is not where it came
    // from (P2-E9-05). Recording that as its slot would overwrite home with the
    // stack on the very next layout change — and then stepping back up would
    // "restore" it to where it already is, permanently. Its remembered slot is
    // the one captured on the way in; only a card that is actually AT its slot
    // may write one.
    if (!slotIsLive(sessionStore.getPresentation(m[1]).ladder)) continue;
    const slot = captureSlot(panel, popoutBoxOf(panel));
    // a pinned card in the pinned area, or in another project's workspace, is
    // not at its place in its own: that one is what it goes back to (issue 2253)
    if (slot?.location === 'grid' && !slotCounts(m[1])) continue;
    // A GRID slot is also this card's HOME — the thing ⤡ brings it back to
    // (#558). Written here rather than in `popOutCardPanel` because the button
    // is not the only way into a window: a tab dragged across, a reveal that
    // re-opens a popout and a layout restore all get there too, and a home
    // recorded on only one of those routes is a home that is missing exactly
    // when it is needed. A popout slot never overwrites it — a card in another
    // OS window has not moved house, it has gone out.
    //
    // `isConnected` is the guard, and it earns its place: a saved popout is
    // rebuilt by `fromJSON` as an ordinary group that reports `location: 'grid'`
    // and does not become a popout until dockview's restoration timer fires
    // ~100ms later (#494 measured that window from the other side). It is a
    // grid slot in every way this loop can see, and it is not one — it is in no
    // document at all, because the OS window it belongs to has not been opened
    // yet. Recording it would REPLACE the real home the blob just restored, and
    // nothing would ever put that back: `slot` is corrected by the very next
    // layout change, once the group is honestly a popout, but a home is only
    // ever written from the grid, so the correction never comes.
    const settled = slot?.location === 'grid' && panel.group.element.isConnected;
    if (slot) sessionStore.setPresentation(m[1], { slot, ...(settled ? { home: slot } : {}) });
  }
}

/**
 * The dockview group holding the tabbed cards, or null when there isn't one yet.
 *
 * Found by asking the store which OTHER cards are tabbed and looking up their
 * panels, rather than by keeping a group id of our own: dockview mints group
 * ids and round-trips them through the layout JSON, so a stack that survives a
 * relaunch is found again for free, and there is no second record of "which
 * group is the stack" to fall out of date.
 *
 * Popped-out groups are skipped — a card sent to the tab stack should join the
 * cards in the main window, not get swept into somebody's second monitor.
 */
function tabStackGroup(api: DockviewApi, exceptCardId: string): DockviewApi['groups'][number] | null {
  for (const [cardId, p] of sessionStore.getState().presentation) {
    if (cardId === exceptCardId || p.ladder !== 'tabbed') continue;
    // the pinned area has a stack of its own (issue 2253)
    if (sitsInArea(cardId) !== sitsInArea(exceptCardId)) continue;
    const panel = api.getPanel(`session-${cardId}`);
    if (panel && panel.group.api.location.type === 'grid') return panel.group;
  }
  return null;
}

/**
 * A card is really going away: forget every record keyed by it, and tell main
 * to end its session. THE ONE LIST of per-card forgets.
 *
 * Both close paths come here — dockview's `onDidRemovePanel` for a card with a
 * panel, and `retireCard` for a HIDDEN card, which has no panel to remove. They
 * used to be two hand-written copies of this list, which `retireCard`'s own
 * docblock warned is how a new per-card record ends up retired on one path and
 * leaked on the other. #813 added a reason of its own: the close breadcrumb has
 * to be on both paths, or closing a hidden card is the one removal the log
 * cannot explain.
 */
export function forgetClosedCard(cardId: string, api: DockviewApi | null = null): void {
  // first, while the card still has the rung that says whether it stands
  if (api) endMaximizeOf(api, cardId);
  if (sessionStore.isProjectPm(cardId)) return putPmAway(cardId);
  // #813's breadcrumb, closing half: a hide says why in moveCardToRung, and
  // this is the removal that really is the card going away
  console.log(`[dock] session-${cardId} closed — its record is forgotten`);
  sessionStore.forgetCardLiveIds(cardId);
  endedCards.delete(cardId);
  sessionStore.forgetPresentation(cardId);
  // ...and its place in a workspace that is not on screen (issue 2252)
  forgetInWorkspaces(cardId);
  // ...including a maximize held for it: a stale one would leave the chip
  // saying "maximized" about nothing, and the next toggle restoring a snapshot
  // taken around a card that is gone (E9-07)
  sessionStore.forgetLayoutCard(cardId);
  // ...and its pin (E9-09), which would otherwise keep protecting — and
  // sorting first — a card that no longer exists
  sessionStore.forgetPin(cardId);
  // ...and #951's dispatch lineage, in BOTH directions: this card as somebody's
  // reviewer, and this card as somebody's author. The second is the done-when's
  // "closing the author leaves the child top-level rather than an orphan with a
  // dangling ↳" — the nesting pass already paints such a child flat, and this is
  // the record catching up with the screen.
  sessionStore.forgetDispatchLineage(cardId);
  // ...and the not-started row, if this was a card main never heard of (#687).
  // The store's half of `state.sessions` is the ONE per-card record `closeCard`
  // below cannot retire for us: main has nothing to forget. Left behind, it is
  // a rail row for a card with no panel.
  sessionStore.clearCardNotStarted(cardId);
  // ...and its pinned file-history request (E24 Git v2 item 10). A module seam
  // rather than the store, but the same shape of per-card record, and a map
  // nothing prunes is the kind of leak only a profiler ever reports.
  forgetCardFileHistory(cardId);
  void window.switchboard.sessions.closeCard(cardId);
}

/**
 * A PM of a project stays in the list (issue 2254) until it is removed (issue
 * 2380): closing its card ends the session, and the card stays, folded away. That the user closed it is saved with it, and
 * this is the only place that says so (issue 2256): however its card comes on
 * screen after that, it says so and starts nothing. One nobody has written to
 * has no session to close: its card waits for the first message.
 */
export function putPmAway(cardId: string): void {
  console.log(`[dock] session-${cardId} is a project's PM: its session ends and its card is folded away`);
  sessionStore.forgetCardLiveIds(cardId);
  endedCards.delete(cardId);
  const closed = hasSessionToClose(cardId);
  sessionStore.setPresentation(cardId, { ladder: 'hidden', poppedOut: false, suspended: closed, keptClosed: closed });
  forgetInWorkspaces(cardId);
  sessionStore.forgetLayoutCard(cardId);
  sessionStore.clearCardNotStarted(cardId);
  void window.switchboard.sessions.closeCard(cardId);
}

// ── §5.8's presentation ladder (P2-E9-05) ───────────────────────────────────
//
// ONE verb drives all four rungs, and that is the point: E9-06's presentation
// policy and E9-07's layout modes both need to put a NAMED session on a NAMED
// rung from outside the card, so a layout mode is nothing but a map of
// card -> rung applied through setCardLadder, not a fourth way to rearrange
// the workspace.
//
// The dockview work each rung needs falls out of the two questions lib/ladder
// answers — does the rung have a panel, and is the card's slot its home:
//
//   expanded   panel, at its own slot          -> place it back at the slot
//   collapsed  no panel, a row in the strip    -> capture slot, remove panel
//   tabbed     panel, in the SHARED tab stack  -> capture slot, then move it
//   hidden     no panel, no row                -> capture slot, remove panel
//
// None of them ends anything: the session runs on in the main process, the
// record survives, and the rail and the counts still have it.
// That is the whole difference between the bottom rung and a close.
//
// Module functions on (api, cardId), like popOutCardPanel above and for the
// same reason — commands, the card header and layout modes all drive cards
// that may not be mounted, and a second copy of these rules is how the ladder
// starts disagreeing with itself.

/**
 * Transitions in flight, by card id.
 *
 * A re-entrancy guard, not app state — which is why it is allowed in module
 * scope after P2-E15-07 moved the app's state into the store. Every transition
 * below has an `await` in it, and the panel-exists check happens BEFORE that
 * await: two clicks inside one `sessions:cards` round-trip would both get past
 * it and the second would hit dockview's duplicate-panel-id throw, an uncaught
 * rejection on an ordinary double-click.
 */
const laddering = new Set<string>();

/** Take a card's panel out of the workspace, remembering where it was. Shared
 *  by the two panel-less rungs, which differ only in what is left behind. */
function removePanelKeepingSlot(api: DockviewApi, cardId: string, rung: Ladder): void {
  const panel = api.getPanel(`session-${cardId}`);
  sessionStore.setPresentation(cardId, {
    ladder: rung,
    ...(panel ? { slot: slotToKeep(cardId, panel) } : {}),
    // a card with no panel is in no window; poppedOut reflects dockview's truth
    // and must not keep asserting one that no longer exists
    poppedOut: false,
  });
  if (!panel) return;
  // dockview cannot tell our removal from the user closing the tab, and the two
  // mean opposite things — the flag is how onDidRemovePanel (and the popout
  // location handler) tell them apart
  sessionStore.setHiding(cardId, true);
  try {
    api.removePanel(panel);
  } finally {
    sessionStore.setHiding(cardId, false);
  }
}

/**
 * Does this card's STATUS say it needs a person, as every surface paints it?
 *
 * Through `shownStatus`, the derived value the tab, the header pill, the rail
 * row and the strip pill read (#1413): a finished turn whose "waiting" the user
 * dismissed is calm there, so it is calm to the layout rules too (#1427, Dan's
 * call) — queue mode stops holding it up. The
 * entry is dropped when that turn is over, so the next finished turn holds the
 * card on screen again.
 */
function cardShowsNeedsYou(cardId: string, status: string | undefined): boolean {
  return presentStatus(
    derivedStatus(
      status,
      sessionStore.hasHeldQuestion(cardId),
      sessionStore.isWaitDismissed(cardId),
      // a finished turn with background work still running is not waiting on
      // you (#1752), so queue mode does not hold it up either
      sessionStore.backgroundTasksFor(cardId).length > 0
    )
  ).needsYou;
}

/**
 * A card that came back WITHOUT taking focus is still shown (#1258).
 *
 * An attention reveal adds the panel `inactive`, so it does not pull the tab
 * out from under whatever the user is typing in. dockview takes that
 * literally: in a pane where nothing else is showing, the panel is a tab with
 * a blank rectangle under it. Measured in the real app: a hidden session
 * holding an approval came "back" as a label over "No sessions open", with no
 * approval bar anywhere on screen.
 *
 * Selecting it INSIDE its own pane is not a focus steal. `skipSetGroupActive`
 * leaves the active pane, and so the keyboard, where they were; and it is
 * only done when the pane has no selected tab, so it never changes what a
 * pane was showing.
 *
 * `group.model.openPanel` is dockview's model API, read against dockview-core
 * 7.0.2: for a panel already in the group it adds nothing and reorders
 * nothing, it only selects. Re-read it when that version moves.
 */
/**
 * Old pane id -> the pane that was opened to stand in for it (#1258), so
 * cards that shared a home come back TOGETHER rather than in a pane each.
 * Module state like `laddering`: a note about transitions in this run, not
 * something anything renders from. A stale entry is harmless, because it is
 * only followed when the pane it names still exists.
 */
const rehomed = new Map<string, string>();

function showIfPaneIsBlank(panel: IDockviewPanel): void {
  const group = panel.group;
  if (group.activePanel) return;
  try {
    group.model.openPanel(panel, { skipSetGroupActive: true });
  } catch {
    /* fail-open: a tab with nothing under it is still a tab you can click */
  }
}

/**
 * Put a card on a named rung, and RESOLVE WHEN IT IS THERE.
 *
 * The awaitable form exists for E9-07's layout sweep, which moves several cards
 * in one pass: a card comes home to the dock slot it remembers, so two
 * transitions running at once read that slot's group while the other is still
 * creating (or destroying) it. `setCardLadder` below is the fire-and-forget
 * entry point every single-card caller uses, and `jumpCardLadder` beside it is
 * the null-safe awaitable one #941's announcement needs — one implementation,
 * three doors, each named for what its caller needs to know.
 *
 * `focus` is false for a sweep: §5.8 makes showing and focusing two different
 * questions, and a layout mode moving cards around must not also decide where
 * the user is looking.
 */
export function moveCardToRung(
  api: DockviewApi,
  cardId: string,
  rung: Ladder,
  focus: boolean,
  why: string
): Promise<void> {
  // A transition for this card is already in flight. Without this, a collapse
  // issued while a reveal is awaiting `sessions.cards()` would write its rung,
  // find no panel, return — and then the in-flight reveal would add the panel
  // and write `expanded` on top, silently discarding the user's command.
  if (laddering.has(cardId)) return Promise.resolve();
  const from = sessionStore.getPresentation(cardId).ladder;
  if (from === rung) return Promise.resolve(); // already there
  // THE BREADCRUMB (#813). A card leaving the workspace looks exactly like a
  // crash to the person watching it, and until this line nothing said which
  // rule had moved it: #813's log bundle held the fingerprints of eight
  // restores and not one word about what had folded the card each time. The
  // renderer console is forwarded into switchboard.log, so this is the answer
  // the next report of that shape carries with it. Logged as the move STARTS:
  // it records which rule decided, not that dockview carried it out.
  console.log(`[ladder] moving session-${cardId}: ${from} → ${rung} (${why})`);
  if (rung === 'expanded') return revealCardPanel(api, cardId, focus);
  if (rung === 'tabbed') return toTabbed(api, cardId);
  removePanelKeepingSlot(api, cardId, rung);
  return Promise.resolve();
}

/**
 * Put a card on a named rung, TOLERATING A NULL API, and resolve when the
 * transition is over.
 *
 * `moveCardToRung` above is the implementation and is already awaitable; what
 * this adds is the guard every caller outside a mounted grid needs. It exists as
 * its own export because of #941: the four palette commands that jump straight
 * to a rung have to SAY the rung they reached, and `expanded` and `tabbed` are
 * round trips whose outcome is not known when the call returns — the same reason
 * `stepCardLadder` below is awaitable for #581. This is the jump to that step.
 *
 * `setCardLadder` beside it stays `void` so the callers that have nothing to
 * announce are unmoved (and so `no-floating-promises` has nothing to say about
 * them). One implementation, three doors, each named for what its caller needs.
 */
export function jumpCardLadder(
  api: DockviewApi | null,
  cardId: string,
  rung: Ladder,
  why = 'command'
): Promise<void> {
  if (!api || !cardId) return Promise.resolve();
  // asked to be seen, so its project is what has to be on screen (issue 2252)
  if (hasPanel(rung)) goToWorkspaceOf(api, cardId);
  return moveCardToRung(api, cardId, rung, true, why);
}

/** Put a card on a named rung, fire and forget. Safe on a card with no panel —
 *  that is the point. `why` goes into the breadcrumb; everything the user drives
 *  directly is a `command`, and the rules that move cards on their own name
 *  themselves. */
export function setCardLadder(
  api: DockviewApi | null,
  cardId: string,
  rung: Ladder,
  why = 'command'
): void {
  void jumpCardLadder(api, cardId, rung, why);
}

/**
 * Step a card one rung down (collapse) or up (expand).
 *
 * The current rung is read HERE rather than in the command, which keeps
 * lib/command-set free of presentation state: it knows what the app can do, not
 * what the app is currently doing.
 *
 * AWAITABLE, unlike `setCardLadder` beside it, and #581 is why: the chord has to
 * SAY what rung the card reached, and the only honest moment to read that is when
 * the transition is over — including when it bailed without writing anything
 * (`toTabbed`'s vanished record, `revealCardPanel`'s in-flight guard). Handing
 * back `moveCardToRung`'s own promise is the whole mechanism; the first attempt
 * watched the store instead and left a listener armed after a failed move, which
 * then announced the NEXT rung change as if this keypress had caused it.
 *
 * `moveCardToRung` directly rather than through `setCardLadder`, so this is one
 * more door onto the same implementation rather than a second `void`-ing of it.
 */
export function stepCardLadder(
  api: DockviewApi | null,
  cardId: string,
  dir: 'down' | 'up'
): Promise<void> {
  if (!api || !cardId) return Promise.resolve();
  const cur = sessionStore.getPresentation(cardId).ladder;
  const next = dir === 'down' ? stepDown(cur) : stepUp(cur);
  if (hasPanel(next)) goToWorkspaceOf(api, cardId);
  return moveCardToRung(api, cardId, next, true, 'command');
}

// ── §5.8's layout modes (P2-E9-07) ──────────────────────────────────────────
//
// A mode is a map of card -> rung applied through `setCardLadder`, exactly as
// the ladder's header promised: there is no second layout engine here, and a
// rung a mode put a card on is the same rung the palette puts it on. Every RULE
// is in lib/layout-mode (pure, unit-tested); this is the dockview half.

/**
 * The cards a plan is computed over — rail order, current rung, and the two
 * facts that exempt a card from being folded away.
 *
 * RAIL ORDER and not the panel list, for the reason the collapsed strip and the
 * lamps use it: it is the numbering authority for Ctrl+1..9, and a card that is
 * third in one list and first in another is how two surfaces disagree. It also
 * includes cards with NO PANEL, which is the whole point — a mode has to be
 * able to bring a hidden session back.
 */
function layoutCards(api: DockviewApi | null, also: readonly (string | null)[] = []): LayoutCard[] {
  // the workspace on screen, and no other: a mode never touches a session of a
  // project that is not showing (issue 2252). Nor a pinned one, which stays on
  // screen whatever the rest does (issue 2253). `also`: a pinned card counts in
  // its own maximize, which is a thing done to that card and not a mode
  const rows = sessionStore
    .getRailOrder()
    .flat.filter((s) =>
      sessionStore.isPinned(s.id) ? also.includes(s.id) : !sessionStore.isElsewhere(s.id) || isDocked(api, s.id)
    )
    // nor a project's PM that has not started and was never opened: Grid is "every
    // session gets a card", and that one is no session yet (issue 2254)
    .filter((s) => !isNewPm(api, s.id));
  // the same two rules as the attention reveal (issue 2200): a request holds up
  // the PM session and not the worker when the user can see it there, and a
  // session another one started is not held up by its own finished turn
  const pmFor = new Map<string, string>();
  for (const s of rows) {
    if (s.status !== 'needs-permission' && s.status !== 'needs-input') continue;
    const pm = pmOfWorker(s.id);
    // without focus: a sweep never takes it (see `applyMove`)
    if (pm?.shows && cardWouldShow(api, pm.cardId, false)) pmFor.set(s.id, pm.cardId);
  }
  const asked = new Set(pmFor.values());
  return rows.map((s) => {
    const p = sessionStore.getPresentation(s.id);
    return {
      cardId: s.id,
      ladder: p.ladder,
      // the same vocabulary the rail rows and the lamps use,
      // read through `shownStatus` like them: a dismissed "waiting" no longer
      // holds the card on screen (#1427)
      needsAttention:
        asked.has(s.id) ||
        (cardShowsNeedsYou(s.id, s.status) && !pmFor.has(s.id) && !(s.status === 'done' && startedByAnother(s.id))),
      poppedOut: p.poppedOut,
    };
  });
}

/**
 * One sweep — the dockview grid it moves cards in, carried on the request.
 *
 * lib/layout-sweep owns the machine (one sweep at a time, at most one queued,
 * moves in order, abort on teardown) and knows nothing about dockview, which is
 * how that machine gets unit tests instead of only e2e ones. The api rides
 * along rather than being read from module scope so a drained sweep provably
 * runs against the grid it was asked for.
 */
interface LayoutSweep extends SweepRequest {
  api: DockviewApi;
}

/**
 * Has the grid finished coming up?
 *
 * A boot restore replays the arrangement the user quit with, rung by rung
 * (E15-08 persists them), and most of it is `await`ed — so `isRestoringLayout`,
 * which only spans the synchronous `fromJSON`, is not enough of a fence. A
 * sweep landing inside that window would race `addPanel` against panels the
 * restore is still placing. Nothing may sweep until the restore is done, and
 * onReady sweeps ONCE at the end so a restored mode is applied deterministically
 * rather than whenever the first session refresh happens to arrive.
 */
let gridReady = false;

/**
 * The dockview half of the sweep: every effect lib/layout-sweep is not allowed
 * to know about, in one object.
 *
 * Exported for `SessionGrid.test.tsx`, which asserts the two halves are wired
 * to each other correctly — that `needed` really is "grid is not enforced on a
 * reactive pass" and that `plan` really is computed over the rail order — none
 * of which is reachable through `applyLayout` without a live grid.
 */
export const layoutSweepPort: SweepPort<LayoutSweep> = {
  // `gridReady` is the fence a boot restore needs; the other two are the
  // teardown and restore windows dockview must not be touched in.
  ready: () => gridReady && !sessionStore.isTearingDown() && !sessionStore.isRestoringLayout(),

  // The cheap early-out, before building the card list. GRID IS NOT ENFORCED ON
  // `react` (lib/layout-mode's `LayoutTrigger` says why); an un-maximize always
  // has work, because its whole payload is work.
  needed: (req) => req.trigger !== 'react' || !!req.restore || isEnforced(sessionStore.getLayout()),

  plan: (req) =>
    layoutPlan({
      state: sessionStore.getLayout(),
      cards: layoutCards(req.api, req.trigger === 'switch' ? [sessionStore.getLayout().maximized] : []),
      activeCardId: sessionStore.getState().activeCard,
      trigger: req.trigger,
      ...(req.restore ? { restore: req.restore } : {}),
    }),

  // WITHOUT FOCUS: `focus` mode moves the big card to whatever you are already
  // in, so grabbing focus would be the layout telling the user where to look.
  // Single-card commands focus, because there the move IS the gesture.
  applyMove: (move, req) => {
    // the user went to another project while this sweep ran
    if (moveElsewhere(req.api, move.cardId, move.rung)) return Promise.resolve();
    const layout = sessionStore.getLayout();
    // a maximize only ever moves cards on the switch that takes it (#813), so
    // only a switch names it — a fold by a maximize must not read as the mode's
    const held = req.trigger === 'switch' && layout.maximized ? ', maximize' : '';
    const why = req.restore
      ? 'layout sweep: un-maximize restore'
      : `layout sweep: ${req.trigger}, ${layout.mode} mode${held}`;
    return moveCardToRung(req.api, move.cardId, move.rung, false, why);
  },

  aborted: () => sessionStore.isTearingDown(),

  onError: (err) => console.error('[layout] sweep failed', err),
};

const layoutSweeper = createSweeper(layoutSweepPort);

/**
 * Put every session where the current layout mode wants it.
 *
 * `restore` is the un-maximize path: the rungs to put back, exactly (see
 * lib/layout-mode's `plan`).
 */
export function applyLayout(
  api: DockviewApi | null,
  trigger: LayoutTrigger,
  restore?: Readonly<Record<string, Ladder>>
): void {
  if (!api) return;
  // Nothing awaits a sweep: a click that changes the mode is done the moment
  // the mode is written, and the cards catch up. The promise exists for tests.
  // ⚠️ `restore` MAY BE AN EMPTY OBJECT, AND `{}` MUST STILL BE PASSED (#818).
  // `restorableRungs` legitimately returns `{}` when the whole snapshot is
  // stale, and `plan` reads the PRESENCE of a restore as "this is the whole
  // plan". Tightening this to `Object.keys(restore).length > 0` would drop the
  // key, `plan` would fall through to the mode, and a grid switch would
  // re-expand the entire workspace — #818 exactly, back again. It works because
  // `{}` is truthy; that is load-bearing, not incidental.
  void layoutSweeper.request({ api, trigger, ...(restore ? { restore } : {}) });
}

/** Switch the workspace to a named layout mode (§5.8). */
export function setLayoutMode(api: DockviewApi | null, mode: LayoutMode): void {
  const cur = sessionStore.getLayout();
  if (cur.mode === mode && !cur.maximized) return;
  sessionStore.setLayout(withMode(mode));
  applyLayout(api, 'switch');
}

/**
 * Rearrange what is open into a named shape (#1147).
 *
 * FENCED LIKE A SWEEP (`layoutSweepPort.ready`): a boot restore replays the
 * saved arrangement over several awaits, and a command landing inside that
 * window would move panels the restore is still adding.
 *
 * AN ARRANGEMENT IS MADE IN THE PLAIN GRID. If Focus or Queue is on, or a
 * session is maximized, the workspace is first switched to Grid the ordinary
 * way — which brings back what the mode folded away, exactly as clicking the
 * chip would — and only then arranged. Setting the mode without that sweep
 * (the first version, found in review) left the folded sessions folded with
 * the snapshot that would have restored them thrown away.
 */
export async function arrangeWorkspace(
  api: DockviewApi | null,
  preset: LayoutPreset
): Promise<number> {
  if (!api || !layoutSweepPort.ready()) return 0;
  const cur = sessionStore.getLayout();
  if (cur.mode !== 'grid' || cur.maximized) {
    sessionStore.setLayout(withMode('grid'));
    await layoutSweeper.request({ api, trigger: 'switch' });
    if (!layoutSweepPort.ready()) return 0; // torn down while it ran
  }
  return applyPreset(api, preset);
}

/** Next mode in the cycle — the binding and the titlebar chip. */
export function cycleLayoutMode(api: DockviewApi | null): void {
  setLayoutMode(api, cycleMode(sessionStore.getLayout().mode));
}

/**
 * What a double-click in a card header must NOT maximize for (§5.8, #1724):
 * anything that owns its own clicks (a button, a field), anything marked
 * `data-no-maximize`, and anything inside a dialog drawn in the header,
 * marked or not. Exported so the one place this list lives is the one the
 * tests read.
 *
 * The role selectors are UNQUOTED on purpose (the same CSS): `modal-layer.test`
 * finds every dialog by a quoted role in the source, and this file draws none.
 */
export const NO_MAXIMIZE_TARGETS =
  'button, input, textarea, select, [data-no-maximize], [role=dialog], [role=alertdialog]';

/**
 * §5.8's maximize: "double-clicking a session header toggles maximize and
 * restores the prior layout on repeat".
 *
 * The restore is the SNAPSHOT taken on the way in, not a re-application of the
 * current mode — a card the user had hidden before maximizing is hidden again
 * afterwards, which is what "the prior layout" means.
 */
export function toggleMaximizeCard(api: DockviewApi | null, cardId: string): void {
  if (!api || !cardId) return;
  goToWorkspaceOf(api, cardId);
  const cur = sessionStore.getLayout();
  // ONE read of the rungs for both questions below — asking twice could see two
  // different workspaces if anything landed between them.
  const cards = layoutCards(api, [cardId, cur.maximized]);
  const standing = isMaximizeStanding(cur, cards);
  // UNDO ONLY A MAXIMIZE THAT IS STILL STANDING (#818). A held maximize whose
  // card the user has since collapsed, tabbed or hidden is not something this
  // gesture can "put back" — they are asking to blow this card up, which is what
  // the fall-through does.
  if (cur.maximized === cardId && standing) {
    undoMaximize(api, cur, cards);
    return;
  }
  // LET GO OF A STALE MAXIMIZE BEFORE TAKING THE NEW ONE, and this line is the
  // whole fix working or silently not working: `withMaximized` keeps the
  // ORIGINAL snapshot when one is already held (so moving a maximize from card
  // to card still restores the arrangement before the first blow-up). Hand it
  // `cur` with a stale maximize still set and the days-old snapshot is inherited
  // by the new maximize — the exact arrangement we just declined to restore,
  // back again one gesture later.
  const base = standing ? cur : withoutMaximized(cur);
  sessionStore.setLayout(withMaximized(base, cardId, snapshotRungs(cards)));
  applyLayout(api, 'switch');
}

function undoMaximize(api: DockviewApi, cur: LayoutState, cards: readonly LayoutCard[]): void {
  // read BEFORE the edit forgets it, and filtered to the part of the
  // arrangement the workspace has not moved on from
  const restore = restorableRungs(cur, cards);
  sessionStore.setLayout(withoutMaximized(cur));
  applyLayout(api, 'switch', restore);
}

/** What a maximize that ended with its card brings back, in the tick that card was closed in. */
let comingBack: Record<string, Ladder> | null = null;

/**
 * The maximized card is being closed (issue 2285). That ends the maximize, and
 * the cards it folded away come back as they do when the user undoes it: in the
 * project on screen, and in the record of one that is not.
 */
function endMaximizeOf(api: DockviewApi, cardId: string): void {
  if (comingBack) delete comingBack[cardId];
  endMaximizeElsewhere(api, cardId);
  const cur = sessionStore.getLayout();
  if (cur.maximized !== cardId) return;
  const { ladder, poppedOut } = sessionStore.getPresentation(cardId);
  const others = layoutCards(api).filter((c) => c.cardId !== cardId);
  const back = restorableRungs(cur, [...others, { cardId, ladder, poppedOut, needsAttention: false }]);
  delete back[cardId];
  sessionStore.setLayout(withoutMaximized(cur));
  if (Object.keys(back).length === 0) return;
  comingBack = back;
  // not at once: several can be closed in one go, and one of those is not to
  // come back on its way out
  queueMicrotask(() => {
    if (comingBack === back) comingBack = null;
    applyLayout(api, 'switch', back);
  });
}

// ── a pin keeps a card on screen (issue 2253) ───────────────────────────────

/** Pinned cards that are to be on screen and are not come back, one at a time and without the focus. */
async function bringPinnedCards(api: DockviewApi, cardIds: readonly string[]): Promise<void> {
  for (const cardId of cardIds) {
    if (!sessionStore.isPinned(cardId) || api.getPanel(`session-${cardId}`)) continue;
    sessionStore.setPresentation(cardId, { unopened: false });
    try {
      await revealCardPanel(api, cardId, false);
    } catch (err) {
      console.error('[pinned] could not bring a pinned card on screen', cardId, err);
    }
  }
}

/** The grid is up: the pinned cards are on screen, and the first time ever that includes the folded ones. */
function showPinnedCards(api: DockviewApi): void {
  const first = takePinsOnScreen(sessionStore.getPins().size);
  void bringPinnedCards(api, missingPinned(api, first));
}

/** Somebody pinned or unpinned these sessions. */
export function settlePins(api: DockviewApi, pinned: readonly string[], unpinned: readonly string[]): void {
  for (const cardId of unpinned) {
    if (sessionStore.isPinned(cardId)) continue; // and pinned again since
    forgetPinnedSpots(api, cardId);
    const panel = api.getPanel(`session-${cardId}`);
    // folded away, or in a window of its own: there is nothing on screen to take back
    if (!panel || !isDocked(api, cardId)) continue;
    const layout = sessionStore.getLayout();
    if (layout.maximized === cardId) undoMaximize(api, layout, layoutCards(api, [cardId]));
    const { slot, home } = sessionStore.getPresentation(cardId);
    // without a place it had there (it was pinned before there was one to
    // remember), the place it gets is a pane, and not a tab behind another card
    const place = (slot?.location === 'grid' ? slot : home) ?? { location: 'grid', groupId: `gone-pinned-${cardId}`, index: 0 };
    if (sendToOwnWorkspace(api, cardId, place)) continue;
    if (isPinnedArea(panel.group)) leaveArea(api, cardId, panel);
  }
  settlePinnedArea(api);
  void bringPinnedCards(
    api,
    pinned.filter((id) => !api.getPanel(`session-${id}`))
  );
}

/** An unpinned card of the project on screen: out of the pinned area, to the place it had or one of its own. */
function leaveArea(api: DockviewApi, cardId: string, panel: IDockviewPanel): void {
  const { slot, home } = sessionStore.getPresentation(cardId);
  const back = slotGroup(api, slot?.location === 'grid' ? slot : home);
  const beside = api.groups.filter((g) => g.api.location.type === 'grid' && g.api.isVisible && !isPinnedArea(g));
  const target =
    (back && !isPinnedArea(back) ? back : undefined) ??
    beside.find((g) => g.panels.length === 0) ??
    api.addGroup(
      beside.length > 0
        ? { referenceGroup: beside[beside.length - 1], direction: 'right', skipSetActive: true }
        : { direction: 'left', skipSetActive: true }
    );
  if (!target.api.isVisible) target.api.setVisible(true);
  sessionStore.setMoving(cardId, true);
  try {
    panel.api.moveTo({
      group: target,
      ...(target === back && slot && slot.index >= 0 ? { index: slot.index } : {}),
      skipSetActive: api.activePanel !== panel,
    });
    // it was on screen, and it still is: not a tab behind the one it comes back beside
    target.model.openPanel(panel, { skipSetGroupActive: true });
  } catch (err) {
    console.error('[pinned] could not take the card out of the pinned area', cardId, err);
  } finally {
    sessionStore.setMoving(cardId, false);
  }
  sessionStore.setPresentation(cardId, { ladder: 'expanded' });
}

/**
 * Bring a card back to `expanded`, in exactly the slot it left.
 *
 * `focus` is false for an ATTENTION reveal. §5.8 makes reveal and focus two
 * different questions — whether a session that needs you may grab the screen is
 * the focus-stealing policy's call (E9-10: `smart`, the default, is "focus if
 * its card is visible, else mark urgent"), and a blocked session yanking the
 * cursor out of the card you are typing in is precisely what that setting
 * exists to prevent. Reveal puts it back where you can see it; the lamp and the
 * queue are what say it wants you.
 */
export async function revealCardPanel(
  api: DockviewApi | null,
  cardId: string,
  focus = true
): Promise<void> {
  if (!api || laddering.has(cardId)) return;
  // THE SCREEN NEVER SWITCHES PROJECT BY ITSELF (issue 2252): somebody going to
  // a session is shown its project's workspace, and a session that only asks
  // for somebody comes back in its own, off screen
  if (focus) goToWorkspaceOf(api, cardId);
  else if (joinElsewhere(api, cardId)) return;
  const existing = api.getPanel(`session-${cardId}`);
  if (existing && sessionStore.getPresentation(cardId).ladder !== 'tabbed') {
    // A MOUNTED PANEL IS IN THE WORKSPACE, so heal the rung on the way past.
    // SessionCardPanel's mount effect says the same thing, but dockview's
    // default renderer only mounts a panel when it becomes visible — an
    // inactive restored tab whose blob says `collapsed` would otherwise show as
    // BOTH a tab and a strip row until somebody clicked it.
    sessionStore.setPresentation(cardId, { ladder: 'expanded' });
    if (focus) existing.focus(); // already in the workspace: reveal means "show me"
    return;
  }
  laddering.add(cardId);
  try {
    // A TABBED card is a panel too, buried in the shared stack — expanding it
    // has to move it home, not merely select its tab, or the ladder would have
    // a rung with no way back up.
    if (existing) moveHome(api, cardId, existing, focus);
    else await revealNow(api, cardId, focus);
  } finally {
    laddering.delete(cardId);
  }
}

/**
 * Move a card into the SHARED tab stack (§5.8's third rung).
 *
 * All tabbed cards share one dockview group, so together they cost one slot and
 * only the selected one is on screen — dockview's own tab group IS i3's tabbed
 * layout, so this rung is a move rather than a new widget. The stack is found
 * by looking for another tabbed card's group (tabStackGroup), so it survives a
 * relaunch for free and there is no "which group is the stack" record of our
 * own to keep true.
 *
 * A card with no panel (collapsed or hidden) is placed back first: you cannot
 * move what is not there, and stepping UP from hidden to tabbed has to arrive
 * somewhere.
 */
async function toTabbed(api: DockviewApi, cardId: string): Promise<void> {
  if (laddering.has(cardId)) return;
  laddering.add(cardId);
  try {
    let panel = api.getPanel(`session-${cardId}`);
    if (!panel) {
      // land it at home first: that establishes the slot the stack has to give
      // back later, and reuses the one reveal path rather than a second copy
      await revealNow(api, cardId, false);
      panel = api.getPanel(`session-${cardId}`);
      if (!panel) return; // record gone mid-flight — revealNow already bailed
    }
    // capture home BEFORE the move, and only while the card still is at home
    const slot = slotToKeep(cardId, panel);
    const stack = tabStackGroup(api, cardId);
    if (stack && stack !== panel.group) {
      // OUR move, not a user drag — see setMoving.
      sessionStore.setMoving(cardId, true);
      try {
        panel.api.moveTo({ group: stack });
      } catch {
        // a stack that vanished between the lookup and the move: the card stays
        // where it is and still counts as tabbed. The wrong group beats an
        // uncaught rejection on a layout command.
      } finally {
        sessionStore.setMoving(cardId, false);
      }
    }
    sessionStore.setPresentation(cardId, { ladder: 'tabbed', slot, poppedOut: false });
  } finally {
    laddering.delete(cardId);
  }
}

/** The pane a TABBED card goes back to, or undefined when it needs a new one. */
function stackHome(api: DockviewApi, cardId: string): DockviewGroupPanel | undefined {
  // `slotGroup` and not the location-blind `find` this replaces (#502). It is
  // the same husk blindness #501 closed on the `+ session` and reveal doors,
  // one path over — and this was the third sighting of the pattern:
  //
  //  * a remembered group that has become a HUSK is still this card's slot, and
  //    is reported here so the move can un-hide it. Landing in a hidden leaf
  //    puts the card in the DOM, in the right window, and ~1px wide — which
  //    `toBeVisible()` cannot see, hence the e2e measuring geometry;
  //  * one that has become the DOCUMENT AREA is refused: a session never
  //    displaces what you are reading (#462/#501), even when the group used to
  //    be its own;
  //  * one that is now a POPOUT is refused too, which the old code did not do
  //    at all — a rung change would have moved the card into another OS window,
  //    the exact surprise the fresh-group branch below already argues against.
  const home = slotGroup(api, sessionStore.getPresentation(cardId).slot);
  // Is the card's remembered home the tab stack itself? It is for the card that
  // SEEDED the stack: the first card tabbed finds no stack to join, stays put,
  // and records the group it is standing in as home. Expanding it would then
  // find home == its current group, move nothing, and leave it stacked with the
  // tabbed cards while claiming to be expanded — the rung as a lie, which is
  // exactly what `moveHome`'s fresh-group branch exists to prevent.
  const homeIsStack =
    !!home &&
    home.panels.some((p) => {
      const m = /^session-(.+)$/.exec(p.id);
      return !!m && m[1] !== cardId && sessionStore.getPresentation(m[1]).ladder === 'tabbed';
    });
  return homeIsStack ? undefined : home;
}

/**
 * Put a card that HAS a panel back at its home slot, and mark it expanded.
 *
 * Synchronous, and says so (#255 T2). There was never an `await` in the body —
 * that is what `require-await` fired on — and nothing it calls hands back a
 * promise to lose, which `no-floating-promises` has checked for this file
 * since #255's T0 put the renderer on the typed preset. So
 * the `async` bought exactly one thing: a microtask between the last move and
 * the caller's `finally`. Dropping it means `revealCardPanel` clears its
 * `laddering` guard in the same tick as the move it was guarding, rather than
 * one turn of the microtask queue later.
 */
function moveHome(
  api: DockviewApi,
  cardId: string,
  panel: IDockviewPanel,
  focus: boolean
): void {
  const slot = sessionStore.getPresentation(cardId).slot;
  const counts = slotCounts(cardId);
  // a pinned card that has its pane to itself is home (issue 2253)
  const target = counts ? stackHome(api, cardId) : panel.group.panels.length === 1 ? panel.group : undefined;
  // OUR move, not a user drag — see setMoving.
  sessionStore.setMoving(cardId, true);
  try {
    if (target && target !== panel.group) {
      // The husk is un-hidden BEFORE the move, the same revival `gridRefGroup`
      // and `dockBackTarget` do with the same shell and for the same reason:
      // the group holds the geometry this card used to occupy, and it is a slot
      // again the moment it is on screen.
      const revived = !target.api.isVisible;
      if (revived) target.api.setVisible(true);
      try {
        panel.api.moveTo({
          group: target,
          ...(slot && slot.index >= 0 ? { index: slot.index } : {}),
          skipSetActive: !focus,
        });
      } catch {
        // FAIL-OPEN, and unlike `revealNow`'s identically-shaped catch this one
        // really does lose the move: there the panel had already been ADDED to
        // the target and only the reposition failed, so the card was in the
        // right group either way. Here the `moveTo` IS the arrival — the card
        // stays in the stack, still marked expanded, which is a rung that
        // visibly did nothing rather than a card that has gone missing.
        //
        // So put the shell away again if we un-hid it and nothing arrived: the
        // two other revival sites do exactly this, and an empty visible pane is
        // a blank rectangle the user has to look at.
        if (revived && target.panels.length === 0) target.api.setVisible(false);
      }
    } else if (!target) {
      // Home is gone, unusable (see `slotGroup` above), was never recorded, or
      // IS the stack. Give it a group of its own in the grid rather than
      // leaving it where it is.
      //
      // `api.addGroup()` and deliberately NOT `sessionCardHome`, which is the
      // fallback its two sibling paths use: a card stepping OUT of the tab
      // stack is standing in a group that satisfies every one of that
      // function's rules — visible, in the grid, not the document area — so it
      // would frequently be handed the stack straight back, and "expanded"
      // would be a rung that moved nothing. A fresh group is visible and is
      // neither a husk nor the document area, so #501's contract holds either
      // way; the difference is only that this branch needs somewhere NEW.
      //
      // A popout home is NOT re-opened here, unlike revealNow's placement: a
      // tabbed card is by definition sitting in the main window's stack, and
      // having a rung change spawn an OS window is a bigger surprise than
      // landing in the grid. The slot record is untouched, so the monitor is
      // still what a later hide-and-click restores.
      try {
        // without focus the new pane must not become the active one either
        // (#1258): see `revealNow`'s note on `skipSetActive`
        const fresh = !counts
          ? pinnedPane(api, cardId)
          : focus
          ? api.addGroup()
          : api.addGroup({ referenceGroup: panel.group, direction: 'right', skipSetActive: true });
        panel.api.moveTo({ group: fresh, skipSetActive: !focus });
      } catch {
        /* fail-open: it stays in the stack, still marked expanded */
      }
    }
  } finally {
    sessionStore.setMoving(cardId, false);
  }
  // Home may BE the group it is already in — a card tabbed while it was already
  // sharing a group with neighbours that are NOT tabbed. Then the rung change is
  // the whole transition, which is why both branches above can be skipped.
  sessionStore.setPresentation(cardId, { ladder: 'expanded' });
  if (focus) panel.focus();
  // a fresh group reached with `skipSetActive` has no selected tab (#1258)
  else showIfPaneIsBlank(panel);
}

/**
 * Is this card's panel on screen right now? See `GridController.isCardOnScreen`.
 */
export function cardOnScreen(api: DockviewApi | null, cardId: string): boolean {
  const panel = api?.getPanel(`session-${cardId}`);
  // No panel at all (collapsed, tabbed-away, hidden) is trivially not on
  // screen. `api.isVisible` is false for the unselected tabs of a group,
  // which is exactly the distinction the policy needs and the one a rung
  // cannot make.
  if (!panel?.api.isVisible) return false;
  // A POPPED-OUT panel is where dockview's answer stops being the user's.
  // `isVisible` stays true for the active tab of a popout group whatever
  // that OS window is doing — behind this one, minimised, on another
  // virtual desktop — because dockview has no way to know. Taking it at
  // face value would let `smart`, the DEFAULT, raise a whole other window
  // over whatever the user is looking at, which is the loudest thing the
  // app can do and precisely what this setting exists to gate. So the
  // popout answers for itself: on screen means it already has focus, in
  // which case focusing it is a no-op and nothing is stolen.
  return groupInView(panel.group);
}

/** What the question about closing these cards says of messages their sessions have not read (issue 2377); '' for none. */
export function unreadLost(t: (key: string, values: { count: number }) => string, cardIds: readonly string[]): string {
  const ids = new Set(cardIds);
  const count = sessionStore.getState().sessions.reduce((n, s) => n + (ids.has(s.id) ? (s.unread?.count ?? 0) : 0), 0);
  return count === 0 ? '' : ` ${t('grid.closeUnread', { count })}`;
}

/**
 * Is this card open where the user can look at it (issue 2377)? Unlike
 * `cardOnScreen`, a window of its own counts whether or not it has the keyboard:
 * it can stand on a second screen, and the question here is what may be taken
 * away, not what may come to the front.
 */
export function cardShown(api: DockviewApi | null, cardId: string): boolean {
  return !!sessionStore.getPresentation(cardId).poppedOut || !!api?.getPanel(`session-${cardId}`)?.api.isVisible;
}

/** Can what this pane has in front be seen? In the main window it can; in a
 *  popped-out one only while that has the keyboard, as above. */
function groupInView(group: DockviewGroupPanel): boolean {
  const loc = group.api.location;
  if (loc.type !== 'popout') return true;
  try {
    return loc.getWindow()?.document.hasFocus() ?? false;
  } catch {
    // a window torn down between the lookup and the read: not on screen
    return false;
  }
}

/**
 * Would the user SEE this card if it were brought back now, with or without
 * the focus (issue 2200)? A PM session comes forward in its worker's place only
 * when it does, so that a request is never answered with a tab behind another
 * one. The attention reveal and queue mode ask the same function.
 *
 * It follows `revealCardPanel` branch by branch and moves nothing. What they
 * share: a card brought back WITHOUT focus is in front only of a pane that has
 * nothing in front, or of a pane of its own.
 */
export function cardWouldShow(api: DockviewApi | null, cardId: string, focus: boolean): boolean {
  if (!api) return false;
  if (cardOnScreen(api, cardId)) return true;
  // it would come back in a workspace that is not on screen
  if (sessionStore.isElsewhere(cardId) && !api.getPanel(`session-${cardId}`)) return false;
  const inFrontOf = (g: DockviewGroupPanel): boolean => groupInView(g) && (focus || !g.activePanel);
  const panel = api.getPanel(`session-${cardId}`);
  if (panel) {
    // in the workspace already: without focus nothing moves at all
    if (sessionStore.getPresentation(cardId).ladder !== 'tabbed') return focus && groupInView(panel.group);
    if (!slotCounts(cardId)) return true; // a pane of its own (issue 2253)
    const home = stackHome(api, cardId);
    return home ? inFrontOf(home) : true; // none: it gets a pane of its own
  }
  const slot = slotNow(cardId);
  const place = placeAt(
    slot,
    api.groups.map((g) => g.id)
  );
  // a new window of its own comes up in front, and takes the keyboard: not
  // something to do to somebody who was not to be moved
  if (place.popout) return focus;
  const lands = api.groups.find((g) => g.id === (place.groupId ?? (slot ? rehomed.get(slot.groupId) : undefined)));
  return lands ? inFrontOf(lands) : true; // its pane is gone: it gets one again
}

/** Create a card's panel at its remembered slot (or monitor). */
async function revealNow(api: DockviewApi, cardId: string, focus = true): Promise<void> {
  const cards = answered(await window.switchboard.sessions.cards()) ?? []; // #650
  // the user went to another project meanwhile: it is there when they are back
  if (joinElsewhere(api, cardId)) return;
  const known = cards.find((c) => c.cardId === cardId);
  // ...AND THE CARD MAIN HAS NO RECORD OF (#687), which this rebuild has to be
  // able to place or the issue's own fix becomes a trap. Reaching it is not
  // exotic: giving such a card a rail row put it into `layoutCards()`, so
  // maximizing ANY OTHER card now collapses it — `removePanelKeepingSlot`,
  // panel gone — and every way back (the rail row, Ctrl+1..9, the collapsed
  // strip, the palette, un-maximize) lands here. Returning empty-handed would
  // leave a row you can see, can click, and cannot open, with the overlay's own
  // Try again button unreachable behind it. That is a worse card than the
  // invisible one this issue started with.
  //
  // The store's row carries exactly the fields `CardParams` wants,
  // because `markCardNotStarted` is fed from the panel's own params. A row with
  // no folder cannot be rebuilt into a card that could ever spawn, so it is not
  // a candidate — and cannot occur, since the spawn effect never runs without
  // one.
  const ghost = known
    ? undefined
    : sessionStore
        .getState()
        .sessions.find((s) => s.id === cardId && s.status === 'not-started' && !!s.folder);
  const card = known ?? (ghost && { title: ghost.title, folder: ghost.folder! });
  if (!card) {
    // the record is gone — there is nothing to reveal. SAID OUT LOUD since
    // #687: this is the branch that eats a click, and it used to do it in
    // silence, which is why the trap above went unnoticed until review.
    console.warn(`[layout] nothing to reveal for ${cardId} — no card record`);
    return;
  }
  const slot = slotNow(cardId);
  const place = placeAt(
    slot,
    api.groups.map((g) => g.id)
  );
  const target = place.groupId ? api.groups.find((g) => g.id === place.groupId) : undefined;
  // a pinned card with no place of its own here (issue 2253) gets one, focus or not
  const pinnedTo = !target && !place.popout && !slotCounts(cardId) ? pinnedPane(api, cardId) : undefined;
  // its old group may have died with it (removing a group's last panel destroys
  // the group) — land it in the grid rather than nowhere. The fallback is the
  // same one `addSessionCard` uses (#462): a card coming back from `hidden` has
  // exactly the same claim to a VISIBLE group that is not the document area,
  // and the old location-only `find` had the same husk blindness.
  const fallback = target || pinnedTo ? undefined : sessionCardHome(api);
  // A PANE OF ITS OWN, WHEN THE ONE IT LEFT IS GONE AND NOBODY IS TAKING IT TO
  // THE FRONT (#1258).
  //
  // `fallback` is some OTHER card's pane. Landing there with `focus` is fine:
  // the user clicked, the card becomes the selected tab, they are looking at
  // it. Landing there WITHOUT focus makes it an unselected tab behind that
  // other card, which is a card that is "back" and cannot be seen: the
  // approval bar it came back to show is one more thing to go looking for.
  // That is what an arrangement of panes side by side did to every reveal,
  // since a card alone in its pane takes the pane with it when it is hidden.
  //
  // So it gets a pane again. Not the same geometry (dockview keeps none for a
  // group that no longer exists), but its own, visible, and nobody's cursor
  // moves. `moveHome`'s fresh-group branch makes the same call for the same
  // reason. An EMPTY fallback is simply used: a second pane beside a blank
  // one would be the blank rectangle again.
  //
  // ONE NEW PANE PER HOME THAT WENT AWAY, not one per card. Three sessions
  // that were tabs in one pane, all hidden, all asking: the first gets the
  // pane back and the others rejoin it as tabs behind it, which is what they
  // were. `rehomed` remembers which new pane stands in for which old one.
  const goneHome = pinnedTo ? undefined : slot?.groupId;
  const standIn = goneHome ? api.groups.find((g) => g.id === rehomed.get(goneHome)) : undefined;
  const ownPane =
    !focus && !place.popout && !standIn && !!fallback && fallback.panels.length > 0;
  let refGroup = target ?? pinnedTo ?? fallback ?? api.addGroup();
  if (!target && !focus && !place.popout && standIn) refGroup = standIn;
  else if (ownPane && fallback) {
    // `skipSetActive`, and it needs the reference to be honoured: a bare
    // `addGroup()` ALWAYS makes the new pane the active one (dockview-core
    // 7.0.2, `addGroup`'s last branch), which moves the selected row, the
    // card the keyboard commands act on and "the card in front" to a session
    // nobody went to, while the caret stays where it was. Found in review.
    refGroup = api.addGroup({ referenceGroup: fallback, direction: 'right', skipSetActive: true });
    if (goneHome) rehomed.set(goneHome, refGroup.id);
  }
  // ...and the REMEMBERED group can be that same hidden shell: hide card A, pop
  // its group-mate B out, and the group A calls home survives as B's dock-back
  // husk. Revive it rather than landing A at home and 0px wide — exactly what
  // `gridRefGroup` does with the same shell, for the same reason.
  //
  // NOT when the slot is a popout: the card is added here only to be torn out
  // again below, and dockview's PANEL popout does not re-hide the group it left
  // (`_doAddPopoutGroup` hides only in the whole-group branch), so revived-then-
  // abandoned would leave an empty pane on screen where a hidden shell was.
  if (!place.popout && refGroup.api.location.type === 'grid' && !refGroup.api.isVisible) {
    refGroup.api.setVisible(true);
  }
  const panel = api.addPanel({
    id: `session-${cardId}`,
    component: 'sessionCard',
    title: card.title,
    params: {
      cardId,
      folder: card.folder,
      title: card.title,
    } satisfies CardParams,
    position: { referenceGroup: refGroup },
    // dockview activates a newly added panel by default, which for an ATTENTION
    // reveal is precisely the focus steal this path exists to avoid: the card
    // has to come back visible WITHOUT pulling the tab out from under whatever
    // the user is typing in. `focus` is the caller's answer to that question.
    inactive: !focus,
  });
  if (target && place.index >= 0) {
    // OUR move (see setMoving). addPanel above carries the card's own groupId
    // in its params, so the create path is already right; this reposition would
    // otherwise adopt whatever the slot's neighbours belong to.
    sessionStore.setMoving(cardId, true);
    try {
      // skipSetActive for the same reason as `inactive` above: the move must
      // not undo the very thing that flag just bought
      panel.api.moveTo({ group: target, index: place.index, skipSetActive: !focus });
    } catch {
      // the group has fewer tabs than it did; being in the right group at the
      // wrong index beats refusing to come back
    } finally {
      sessionStore.setMoving(cardId, false);
    }
  }
  sessionStore.setPresentation(cardId, { ladder: 'expanded' });
  if (!focus && !place.popout) showIfPaneIsBlank(panel);
  if (place.popout) {
    // It was in its own window and that window is gone: open a new one at the
    // remembered rect, opener-relative (#86). The rect is absolute screen
    // coordinates from a previous session, so it gets the same display check a
    // restored layout gets (E8-02) — a monitor that has since been unplugged
    // must not swallow the card. No position = dockview opens it on top of the
    // main window, which is exactly the E8-02 rescue.
    // #650: `.some` on the brand throws. No display list means we cannot
    // prove the remembered rect is on a monitor, so take the rescue below -
    // opening on top of the main window is visible, and off-screen is not.
    const areas = answered(await window.switchboard.workAreas()) ?? [];
    const onScreen = boxOnAnyDisplay(place.popout, areas);
    void api.addPopoutGroup(panel, {
      popoutUrl: new URL('popout.html', window.location.href).toString(),
      ...(onScreen ? { position: openerRelative(place.popout, window) } : {}),
    });
  } else if (focus) {
    panel.focus();
  }
}

export interface GridController {
  /** create a session in `folder` and add its card (drag-drop, rail actions) */
  addSessionCard: (folder: string) => Promise<void>;
  /**
   * A PERSON starting a session in a folder that is already known - one dropped
   * on the window, or picked from a project's row (#1282). The same card as
   * `addSessionCard`, after the naming dialog. `addSessionCard` stays the
   * no-questions start for the seams with nobody at the keyboard.
   */
  newSessionInFolder: (folder: string) => Promise<void>;
  /**
   * Start a session with its name already given (#1506): a worktree the
   * new-worktree dialog asked for has finished building, and the dialog
   * already said what the session is for. No naming dialog, no busy-folder
   * question (the worktree is new and empty).
   *
   * With a `startId`, ANOTHER SESSION asked for it (#1800) and no card is added
   * to the workspace at all (issue 1892): the session starts with a row in the
   * Sessions list and no view, until the row is clicked (`startCardUnopened`).
   *
   * `projectId`: whose worktree it is, when the caller knows. The folder alone
   * does not say so while git has not listed it.
   */
  addNamedSessionCard: (folder: string, title: string, startId?: string, projectId?: string) => Promise<void>;
  /** Show a project's workspace: a worktree and its session are asked for there (issue 2252). */
  goToProject: (projectId: string) => void;
  /**
   * The whole ⊕ gesture — pick a folder, then add the card (E3-02/E3-04).
   *
   * Lands in the popped-out window the user is IN, when there is one, and in
   * the grid otherwise (#531). The palette's `New session…` runs this, so the
   * command is window-aware without a second entry in the list whose title
   * would also read "new session".
   */
  newSession: () => Promise<void>;
  /**
   * The same gesture, asked for by a BUTTON IN THE MAIN WINDOW — "+ session" in
   * the sessions list or on the strip (#1163).
   *
   * It does not ask which window has focus, because it does not need to: a
   * click on a button that only exists in this window says where the card
   * goes. `newSession` has to infer that, since a keystroke carries no such
   * information — and inferring it here would put #434/#462 back within reach
   * of a window manager that reports focus a moment late.
   */
  newSessionHere: () => Promise<void>;
  /**
   * Would `newSession()` land its card in a popped-out window right now?
   *
   * Synchronous on purpose, and asked BEFORE the gesture starts: App's popout
   * key bridge pulls the main window forward after any command that ran, and
   * it reads that decision the instant `run` returns — long before a folder
   * dialog could resolve. Answering late would be answering never (#531).
   */
  newSessionTargetsPopout: () => boolean;
  /**
   * Open §5.15's dispatch dialog for the ACTIVE card (P2-E13-03).
   *
   * `templateId` preselects a role — the palette's `session.dispatch.*` entries
   * name one, the ⋯ menu's single `Dispatch…` row does not. A no-op when no card
   * is active, when the active panel is a popped-out card, or when the active
   * card's session has not started: there is nothing to hand over from a session
   * that has never had a turn.
   *
   * It does NOT dispatch. It opens the dialog, and the dialog is where the task
   * line is edited and a policy refusal becomes readable — see `DispatchDialog`.
   */
  dispatchFrom: (templateId?: string) => void;
  /** focus an existing session's card */
  /** focus a card by card id or live session id; true if it raised ANOTHER
   *  OS window (the card was popped out) — see the popout key bridge in App.
   *  `raiseWindow: false` skips that raise (the return value still says the
   *  card is popped out): the attention jump asks main for its raise through
   *  `attentionRaise` instead, behind the focus-stealing gates (#756). */
  focusSession: (sessionId: string, opts?: { raiseWindow?: boolean; via?: string }) => boolean;
  /**
   * Which OS window HOSTS this card's panel right now (#756): `popoutGroupId`
   * names a popped-out window (main's registry key), null is the main window.
   * Null overall when the card has no panel.
   */
  hostWindowOf: (cardId: string) => { popoutGroupId: string | null } | null;
  /** re-pop rescued popouts at their stashed positions (E8-06 accept) */
  restoreRescuedPopouts: () => void;
  /** open (or focus) the per-session diff tab (E5-02) */
  openDiff: (sessionId: string, folder: string, title: string) => void;
  /**
   * Open a §5.30 document viewer on an absolute path (P2-E16-02/03, #530).
   *
   * A NEW TAB every time, docked beside the documents already open; a file that
   * is already open is focused rather than opened twice. Nothing is replaced.
   * `sessionId` attributes the viewer to the card the request came from (§5.24)
   * — a tint and a chip, never ownership. It never lands in a session's group,
   * nor in a popped-out viewer's window — see the implementation's note.
   */
  openDocument: (absolutePath: string, attributionCardId?: string, side?: boolean) => void;
  /**
   * Open one COMPARISON as its own dock panel (E24 Git v2 item 5, design §3).
   *
   * The same contract as `openDocument` and for the same reasons: a new panel
   * beside the ones already open, a comparison that is already open is FOCUSED
   * rather than opened twice, and nothing is ever replaced. What identifies it is
   * `folder + path + left..right` — see `diffKey` — so one file's working-tree
   * diff and the same file at a commit are two panels, deliberately.
   *
   * ⚠️ NOT the same thing as `openDiff`, two verbs above, and the names are
   * uncomfortably close: that one relocates a session's whole CHANGES TAB into
   * the document area (#504, `diff-<cardId>`), while this one opens ONE
   * comparison (`gitdiff-<n>`) and may have no session behind it at all.
   */
  openGitDiff: (target: DiffTarget) => void;
  /**
   * Open (or focus) the card's all-changes panel (E24 Git v2 item 9, screen 5).
   *
   * ONE per card, which is why this takes a card rather than a target: there is
   * exactly one "everything that changed" for a folder, so asking twice focuses
   * the panel you have. Contrast `openGitDiff`, which is per COMPARISON.
   */
  openAllChanges: (cardId: string, folder: string, title: string) => void;
  /** card id of the active session panel, or null (E9-01 command context) */
  activeCardId: () => string | null;
  /**
   * The project folder of the session the user is looking at, or null (#569).
   *
   * Read off the PANEL, not the rail store: the store's session list is filled
   * by a poll, so it is empty for the first seconds of a window's life — which
   * is exactly when someone opens the app and reaches for File > Open File. The
   * panel's own params are populated the moment it mounts and cannot lag.
   *
   * Falls back to the first visible session panel, matching the placement rule
   * (`activeSessionGroup`): with nothing focused, "where the work is".
   */
  activeSessionFolder: () => string | null;
  /**
   * Panel id of the active DOCUMENT viewer, or null (#533 command context).
   *
   * The §5.8 question `find-providers.ts` used to record as a blocker: what is
   * "the focused surface" when it is not a session card? A `doc-` panel, and
   * this is how a command names one.
   *
   * `sourceWindow` is the OS window the keystroke was typed in, when it was not
   * this one — see the implementation for why that is passed rather than
   * inferred.
   */
  activeDocumentId: (sourceWindow?: Window) => string | null;
  /**
   * The focused git panel's id — a `gitdiff-` diff panel (#1054) or the
   * `allchanges-` stack (issue 1656) — or null. `activeDocumentId` for the
   * other kind of panel that is neither a card nor a session's tab: the same
   * rule, including which window the keystroke came from.
   */
  activeDiffPanelId: (sourceWindow?: Window) => string | null;
  /**
   * The session card showing in the popped-out window a keystroke came from,
   * or null (#1214). `activeCardId` for the one case it refuses: the window is
   * an argument, as it is for a document, and never a guess.
   */
  popoutCardId: (sourceWindow?: Window) => string | null;
  /** is this panel in its own OS window right now? (#533 — see App's openFind) */
  isPanelPoppedOut: (panelId: string) => boolean;
  /** close a card the way the tab ✕ does — including its confirm (E9-01) */
  /**
   * `fromItsOwnWindow` (#1214): asked for from inside the popped-out window
   * the card is in, so the confirm is that window's. Otherwise it is asked
   * here, in the main window, where the gesture was made.
   */
  closeCard: (cardId: string, fromItsOwnWindow?: boolean) => void;
  /**
   * Close these cards WITHOUT a confirm of their own (#1638): the caller has
   * already asked, in one dialog that named them (Remove worktree…). Ends each
   * session and forgets the card, exactly as the tab ✕ does after its confirm;
   * the conversation stays in History.
   */
  retireCards: (cardIds: readonly string[]) => void;
  /** close EVERY session at once, sparing the pinned ones (§5.8's pinning
   *  contract, E9-09). One confirm for the lot, not one per card. */
  closeAllCards: () => void;
  /**
   * "Close finished worker sessions" (#1844): close every session `starterCardId`
   * started that has reported or ended, sparing the pinned ones. One question
   * for the lot: the bulk closes' own, so worktrees it would leave empty are
   * listed with their unticked boxes.
   */
  closeFinishedWorkers: (starterCardId: string, inWindow?: Window) => void;
  /** close every DOCKED §5.30 viewer at once — the answer to tab accretion that
   *  #530 left open (#543). Popped-out documents are spared; see
   *  `lib/document-panels`' `closableDocuments` for why. */
  closeAllDocuments: () => void;
  /** how many documents `closeAllDocuments` would actually take, so the
   *  palette's enabled state and the command's effect are one read (#543) */
  closableDocumentCount: () => number;
  /** switch a card's active view tab; passing the ALREADY-ACTIVE id toggles
   *  back to the Session view (E9-01). `view.terminal` was the original caller
   *  and went with its tab in #873 — `view.changes` is what uses it now. */
  toggleCardView: (cardId: string, view: PanelId) => void;
  /**
   * Switch a card's view and do NOT toggle — the verb for a caller that means
   * "be on this tab" rather than "flip this tab".
   *
   * ⚠️ **ITEM 10's ⏱ WAS INSTALLED ON THE TOGGLE, SO "SHOW ME THE HISTORY" COULD
   * SHOW THE CONVERSATION (found in review).** `file-history`'s contract is *pin
   * this path and switch to it*, and the toggle cannot keep that promise: asked
   * for the view a card is already on, it returns to the Session view instead.
   * Not reachable from the Changes tab, because the first click unmounts the row
   * that would send the second — but reachable from the relocated Changes panel,
   * which can be on screen while the card's view is already `history`, and from
   * any future caller (a command, the Explorer, a dispatch).
   */
  setCardView: (cardId: string, view: PanelId) => void;
  /** pop the card out to its own window, or dock it back in (E9-01) */
  popOutCard: (cardId: string) => void;
  /** take the card out of the workspace, remembering its slot (§5.8 ladder).
   *  The session KEEPS RUNNING and the record survives — this is not a close.
   *  Resolves when the transition is OVER, which is the moment #941's
   *  announcement may read the rung it actually reached. */
  hideCard: (cardId: string) => Promise<void>;
  /** put a card back where it was (§5.8's reveal contract). `focus` is false
   *  for an ATTENTION reveal — see revealCard's own note on why showing and
   *  focusing are two questions. */
  revealCard: (cardId: string, focus?: boolean) => Promise<void>;
  /**
   * Is this card's panel ON SCREEN right now (E9-10)?
   *
   * dockview's answer, not a rung: an `expanded` card can still be the
   * unselected tab of a stack. §5.8's focus-stealing policy turns on the word
   * "visible", and the only honest reading of it is "the user can see it",
   * which is a question only the dock can answer — except for a popped-out
   * card, where dockview cannot know and the window is asked instead.
   */
  isCardOnScreen: (cardId: string) => boolean;
  /** ...or in a window of its own, whether that has the keyboard or not (issue 2377) */
  isCardShown: (cardId: string) => boolean;
  /** Would the user see it, if `revealCard` were called now? (issue 2200) */
  wouldCardShow: (cardId: string, focus: boolean) => boolean;
  /**
   * Put a card on a named rung of §5.8's ladder (P2-E9-05).
   *
   * The general form of hide/reveal, and the seam E9-06's presentation policy
   * and E9-07's layout modes are meant to drive: a layout MODE is a map of card
   * -> rung applied through this, not a fourth way to rearrange the workspace.
   * Safe on a card with no panel — that is most of the point.
   *
   * Resolves when the transition is OVER, for `stepLadder`'s reason below: the
   * four palette commands that drive this have to say the rung they reached
   * (#941), and two of the four rungs are round trips.
   */
  setLadder: (cardId: string, rung: Ladder) => Promise<void>;
  /** Have a card open the next time its project is shown. False when that is the one on screen (issue 2252). */
  openElsewhere: (cardId: string) => boolean;
  /** Step the card one rung down (collapse) or up (expand) — the two bindings.
   *  Resolves when the transition is OVER, which is the moment #581's
   *  announcement may read the rung it actually reached (see `stepCardLadder`). */
  stepLadder: (cardId: string, dir: 'down' | 'up') => Promise<void>;
  // ── §5.8's layout modes (P2-E9-07) ──────────────────────────────────────
  /** put the workspace in a named mode — grid · focus · queue */
  setLayoutMode: (mode: LayoutMode) => void;
  /** next mode in the cycle (the titlebar chip and the binding) */
  cycleLayoutMode: () => void;
  /** blow one session up to fill the workspace, or put the prior layout back */
  toggleMaximize: (cardId: string) => void;
  /** rearrange what is open into a named shape (#1147); how many places the
   *  result has, 0 when there was nothing to arrange */
  applyPreset: (preset: LayoutPreset) => Promise<number>;
  /** make every split even without moving anything (#1147); false when it
   *  already was */
  equalize: () => boolean;
  /**
   * Re-apply the mode after something moved underneath it — a session started
   * needing a human, focus changed, a card arrived. A no-op unless a mode is
   * actually holding the workspace in shape (lib/layout-mode's `isEnforced`),
   * which is what keeps the default `grid` from undoing the ladder.
   */
  applyLayout: (trigger: LayoutTrigger) => void;
}

export function SessionGrid(props: {
  /** the light/dark verdict dockview and Monaco need */
  colorScheme: 'light' | 'dark';
  seedPanels: number;
  onCardsChanged: (ids: string[]) => void;
  /** how many panels are in the main workspace (not popped out, not folded
   *  away): fewer than two and there is nothing to arrange (#1147) */
  onArrangeableChanged?: (count: number) => void;
  /** which card the grid is showing — the rail paints it as the selected row */
  onActiveCardChanged?: (cardId: string | null) => void;
  controller?: React.MutableRefObject<GridController | null>;
  /**
   * App's half of what a tab's right-click menu can do (#1281): the same
   * rename, open-changes, move and pin the lists of sessions are given.
   */
  sessionMenu?: Omit<SessionMenuActions, 'askName'>;
  /**
   * The dispatched cards this launch's restore dropped because they never
   * started before the quit (#1417) — called once, after the restore, only
   * when there is at least one. Read at that moment, like `seedPanels`, so the
   * caller passes something stable (a state setter).
   */
  onDispatchesLost?: (lost: LostDispatch[]) => void;
  /**
   * App's half of closing the last session in a worktree (#1728): what the
   * offer reads (the Remove worktree check and a dry run), and the removal
   * itself, which is App's `removeWorktreeNow`. Absent: every close is the
   * plain confirm.
   */
  closeWorktree?: {
    load: (projectId: string, folder: string, live: () => boolean) => Promise<CloseWorktreeFacts>;
    /** `closed`: the cards the close just retired, waited for but not closed again */
    remove: (projectId: string, folder: string, keepBranch: boolean, closed: readonly string[]) => void;
    /** the bulk closes' ticked worktrees (#1746): one after another, said once */
    removeMany: (list: readonly { projectId: string; folder: string }[], closed: readonly string[]) => void;
  };
}): React.JSX.Element {
  const { t } = useTranslation();
  const apiRef = useRef<DockviewApi | null>(null);
  const counter = useRef(0);

  // Add a NEW card in the main window's grid — the drag-drop / rail path,
  // where the folder is already known. `newSession` is the ⊕ gesture.
  const startTitledCard = useCallback(async (folder: string, title: string, startId?: string, projectId?: string): Promise<void> => {
    const { projects } = sessionStore.getState();
    const ws = projects.find((p) => p.id === projectId)?.id ?? workspaceOfFolder(folder, projects);
    // a session another session started gets a row and no view (issue 1892)
    if (startId) await startCardUnopened(apiRef.current, folder, title, startId);
    // asked for a while ago, and the user is in another project now: the
    // screen does not switch by itself (issue 2252)
    else if (ws !== sessionStore.getState().showing) await startCardElsewhere(apiRef.current, ws, folder, title);
    else await addSessionCardTo(apiRef.current, folder, { title, stay: true });
  }, []);

  const addSessionCard = useCallback(
    // The card id `addSessionCardTo` now returns (#951) is dropped here on purpose:
    // `GridController.addSessionCard` is the drag-drop and rail entry point and has
    // nothing to record about the card, and widening the controller's contract for
    // one caller that does would put the handle in every call site's way.
    async (folder: string): Promise<void> => {
      await addSessionCardTo(apiRef.current, folder);
    },
    []
  );

  // Declared HERE and not further down, beside what calls it: the
  // controller effect below lists it in a dep array, which is evaluated during
  // render, and a `const` further down the component would still be in its
  // temporal dead zone when that array is built.
  const [error, setError] = React.useState<string | null>(null);
  // ⊕ flow: pick a folder, spawn, bind the card (E3-02/E3-04) — in whichever
  // window the ask came from (#531). The `+ session` button is in the MAIN
  // window's chrome, so from it `focusedPopoutGroup` is null by construction
  // and nothing about that path changes; what can answer otherwise is Mod+N
  // pressed inside a popped-out session, which App's key bridge dispatches
  // here, and the ＋ on a popped-out card's header — which does not ask this
  // question at all, because it already knows its own group.
  // The new session waiting for its name (#1282). It replaced §5.33's
  // `+ session` history picker in this exact slot, for that picker's reason:
  // MOUNTED AT THE GRID, because the card it creates does not exist yet.
  const [naming, setNaming] = React.useState<NamingAsk | null>(null);
  /**
   * THE CLOSE QUESTION (#1728). ONE routine behind every ✕: the tab's (and its
   * middle-click and menu item), the Sessions list row's, Mod+W and the
   * command list. Nothing about the worktree: today's plain confirm, in the
   * same window, synchronously, exactly as before. The last session in a
   * project worktree: the dialog that offers to remove it too, drawn in the
   * window the question belongs to (`inWindow`: a popped-out tab's own).
   * Ticked, the session closes first and then App's `removeWorktreeNow` runs:
   * the very path the project card's Remove worktree… runs. (Close others and
   * Close all ask `askToCloseMany`, below.)
   */
  const [closeAsk, setCloseAsk] = React.useState<{
    cardId: string;
    title: string;
    offer: CloseWorktreeOffer;
    doc: Document | null;
    close: () => void;
  } | null>(null);
  const closeWorktreeRef = useRef(props.closeWorktree);
  closeWorktreeRef.current = props.closeWorktree;
  const askToClose = useCallback(
    (cardId: string, title: string, inWindow: Window | undefined, close: () => void): void => {
      if (sessionStore.isProjectPm(cardId)) {
        // close it for now, or remove it (issue 2380)
        void closeOrRemovePm(cardId, inWindow, close);
        return;
      }
      const st = sessionStore.getState();
      const offer = closeWorktreeRef.current ? closeWorktreeOffer(cardId, st.sessions, st.projects) : null;
      if (!offer) {
        if (nativeConfirm(t('grid.closeConfirm', { title }) + unreadLost(t, [cardId]), inWindow)) close();
        return;
      }
      // a second ask replaces the first (its window may have gone meanwhile)
      const ask = { cardId, title, offer, doc: inWindow?.document ?? null, close };
      setCloseAsk(ask);
      // asked in a popped-out window that then closes (docked back, or shut):
      // the question goes with it rather than waiting in a document that is gone
      inWindow?.addEventListener('pagehide', () => setCloseAsk((now) => (now === ask ? null : now)), { once: true });
    },
    [t]
  );
  /**
   * THE BULK CLOSES' QUESTION (#1746): Close all sessions, and a tab's Close
   * other tabs in this group. `question` is the bulk close's own confirm
   * sentence. No worktree left empty: that native confirm, exactly as before.
   * One or more: the dialog that lists them, each with the single close's
   * "Also remove the worktree" box (never pre-ticked), in the window asked
   * from. `close` closes the lot; then the ticked worktrees go through App's
   * removal path one after another.
   */
  const [bulkAsk, setBulkAsk] = React.useState<{
    cardIds: readonly string[];
    question: string;
    offers: CloseWorktreeOffer[];
    doc: Document | null;
    close: () => readonly string[];
    seq: number;
  } | null>(null);
  const bulkSeq = useRef(0);
  const askToCloseMany = useCallback(
    (
      cardIds: readonly string[],
      sentence: string,
      inWindow: Window | undefined,
      close: () => readonly string[]
    ): void => {
      const question = sentence + unreadLost(t, cardIds);
      const st = sessionStore.getState();
      const offers = closeWorktreeRef.current ? closeWorktreeOffers(cardIds, st.sessions, st.projects) : [];
      if (offers.length === 0) {
        if (nativeConfirm(question, inWindow)) close();
        return;
      }
      const ask = { cardIds, question, offers, doc: inWindow?.document ?? null, close, seq: ++bulkSeq.current };
      setBulkAsk(ask);
      // the popped-out window it was asked in went away: so does the question
      inWindow?.addEventListener('pagehide', () => setBulkAsk((now) => (now === ask ? null : now)), { once: true });
    },
    [t]
  );
  /**
   * §5.15's dispatch gesture, mid-flight (P2-E13-03).
   *
   * MOUNTED AT THE GRID, like the naming dialog above and for the same
   * reason: the card it will create does not exist yet, so there is nothing else
   * for the dialog to hang off. It also means both entry points — the ⋯ menu and
   * the palette — open one dialog instance rather than one per card.
   *
   * `into` is carried for #531: a dispatch asked for from inside a popped-out
   * window puts its new card in that window, exactly as the fork control does.
   */
  const [dispatching, setDispatching] = React.useState<{
    /** the AUTHOR session's live id — what `dispatch:prepare` resolves */
    fromId: string;
    fromName: string;
    into: DockviewApi['groups'][number] | null;
    options: DispatchOptions;
    initialTemplateId?: string;
  } | null>(null);

  /**
   * Open the dispatch dialog for a session, reading its options first.
   *
   * ASYNC AND SILENT ON FAILURE, deliberately: `dispatch:options` never refuses
   * (`dispatch-ipc.ts`), so the only way here is the bridge itself being absent —
   * a renderer unit harness that installed no `dispatch` namespace — and a menu
   * item that does nothing in a harness is better than one that throws into a
   * click handler. The real refusals all live on `prepare`, where the dialog is
   * already open and has somewhere to show them.
   */
  const openDispatch = useCallback(
    async (
      from: { id: string; name: string },
      opts: { into?: DockviewApi['groups'][number] | null; templateId?: string } = {}
    ): Promise<void> => {
      // whichever way it was asked for (issue 2259)
      if (isPmCard(sessionStore.cardIdForLive(from.id))) return;
      // ⚠️ RAISE THIS WINDOW FIRST, and it is not politeness — it is the whole
      // difference between the gesture working and appearing to do nothing.
      //
      // A dockview popout is a separate OS window with its own document, but it
      // shares this React tree, so a ⋯ menu clicked inside one reaches here fine.
      // The dialog, however, renders into the MAIN window's DOM (it is mounted at
      // the grid — see `dispatching`), so from a popout the observable result of
      // clicking `Dispatch…` would be: the menu closes, and nothing else happens
      // — with a modal sitting in a window behind the one being looked at.
      //
      // ⚠️ AND `window.focus()` ALONE IS NOT ENOUGH ON WINDOWS — review, and this
      // app measured it for #571. `raisePopoutWindow` in this very file calls BOTH
      // the DOM `focus()` and `app:raisePopout`, and says why: *"window.focus() on
      // another window does not raise it on Windows … the IPC is the one that
      // actually works on the owner's"*. A popout shares this renderer's JS context,
      // so `window` here IS the main window's — the cross-window case that
      // measurement covers. `/mcp`'s opener makes the DOM call alone and has the
      // same gap; copying it would have copied an unverified mechanism.
      //
      // Both, in the same order and for the same reasons as the popout path: the DOM
      // call is synchronous and costs nothing, the IPC is the one that lands. Neither
      // is awaited — the dialog does not depend on the raise having finished, and a
      // wiring with no `app` namespace (the unit harness) simply does the first.
      //
      // The new CARD still lands where the ask came from (`opts.into`, #531) — that
      // rule is about where a session goes, not about where a modal can be drawn,
      // and the two answers are allowed to differ.
      window.focus();
      void window.switchboard.raiseMain?.()?.catch?.(() => {});
      // LAUNDERED AT THE BOUNDARY (#346/#440), and the `!options` guard is exactly
      // the shape that rule exists for: a brokered call the capability layer refuses
      // RESOLVES an `IpcRefusal` object, which is TRUTHY — so a refused read would
      // sail past the guard and open a dialog whose `templates` is `undefined`.
      const options = answered(await window.switchboard.dispatch?.options(from.id));
      if (!options) return;
      setDispatching({
        fromId: from.id,
        fromName: from.name,
        into: opts.into ?? null,
        options,
        ...(opts.templateId === undefined ? {} : { initialTemplateId: opts.templateId }),
      });
    },
    []
  );
  /**
   * The naming step every human "new session" gesture in this window shares
   * (#1282) - see `beginNaming`. The dialog is drawn in the window the card is
   * bound for (see where `naming` is rendered), so nothing needs raising.
   */
  const askName = useCallback(
    (
      folder: string,
      place: { into: DockviewApi['groups'][number] | null; duplicate?: boolean }
    ): Promise<void> => beginNaming(apiRef.current, folder, place, setNaming),
    []
  );
  const askNameInto = useCallback(
    (folder: string, into: DockviewApi['groups'][number] | null) => askName(folder, { into }),
    [askName]
  );
  const newSession = useCallback(async () => {
    const api = apiRef.current;
    // A RETRY STARTS CLEAN (#1163). The reason the last one failed used to sit
    // in a bar that was on screen anyway; now it has a line of its own that
    // exists only while there is something to say, so it has to stop saying it.
    // Clearing first also means the same failure twice is announced twice.
    setError(null);
    await newSessionIn(api, api ? focusedPopoutGroup(api) : null, setError, askNameInto);
  }, [askNameInto]);
  // The main window's own chrome does not INFER a destination — it knows one.
  // `newSession` above has to ask which window has focus because a keystroke
  // carries no such information; a click on a button that only exists in this
  // window carries it, and asking anyway would put #434/#462's regression back
  // within reach of a window manager that reports focus a moment late. Same
  // argument the card ＋ makes by naming its own group (lib/new-session-target).
  const newSessionInGrid = useCallback(() => {
    setError(null); // a retry starts clean, as above
    return newSessionIn(apiRef.current, null, setError, askNameInto);
  }, [askNameInto]);
  // A folder that is ALREADY known - dropped on the window, or picked from a
  // group's (+) - still gets its name asked (#1282): both are a person starting
  // a session. The seed seam and every non-human start use `addSessionCard`
  // (which is stamped with Settings' new-session mode like any plain start,
  // #1804; today only the seed seam calls it).
  const newSessionInFolder = useCallback(
    async (folder: string): Promise<void> => {
      setError(null); // a retry starts clean, as above
      try {
        await askName(folder, { into: null });
      } catch (e) {
        setError(errorText(e)); // fail-open, and visible
      }
    },
    [askName]
  );
  // the empty workspace's button: the same gesture as "+ session" in the list
  const emptyWorkspaceActions = React.useMemo(
    () => ({ onNewSession: () => void newSessionInGrid() }),
    [newSessionInGrid]
  );
  // What a tab's menu can ask for (#1281). STABLE, so the tabs subscribed to
  // it do not all re-render whenever App does: App's handlers are read
  // through a ref at the moment an item runs.
  const sessionMenuRef = useRef(props.sessionMenu);
  sessionMenuRef.current = props.sessionMenu;
  const sessionMenuActions = React.useMemo<SessionMenuActions>(
    () => ({
      rename: (cardId, name) => sessionMenuRef.current?.rename(cardId, name),
      diff: (s) => sessionMenuRef.current?.diff(s),
      togglePin: (cardId) => sessionMenuRef.current?.togglePin(cardId),
      askToClose,
      askToCloseMany,
      // Duplicate: a person starting a session, so it is named first (#1282)
      askName: async (folder, place) => {
        setError(null); // a retry starts clean, as above
        try {
          await askName(folder, place);
        } catch (e) {
          setError(errorText(e)); // fail-open, and visible
        }
      },
    }),
    [askName, askToClose, askToCloseMany]
  );

  // §5.8's presentation ladder (P2-E9-05). The verbs are MODULE functions on
  // (api, cardId) — see setCardLadder — for the reason popOutCardPanel is one:
  // commands, the card header and E9-07's layout modes all drive cards that may
  // not be mounted, and there must be exactly one implementation. These are the
  // component's handles on them.
  // `jumpCardLadder` rather than `setCardLadder` for the first two: #941 wraps
  // both of these in an announcement that may only read the rung once the
  // transition is over, so the controller has to hand the promise out.
  const setLadder = useCallback(
    (cardId: string, rung: Ladder) => jumpCardLadder(apiRef.current, cardId, rung),
    []
  );
  const stepLadder = useCallback(
    (cardId: string, dir: 'down' | 'up') => stepCardLadder(apiRef.current, cardId, dir),
    []
  );
  const hideCard = useCallback(
    (cardId: string) => jumpCardLadder(apiRef.current, cardId, 'hidden'),
    []
  );
  const revealCard = useCallback(
    (cardId: string, focus = true) => revealCardPanel(apiRef.current, cardId, focus),
    []
  );

  // Projects come and go, and a new session is named by the lists a moment after
  // it is made (issue 2252). A microtask later, so that the workspace is never
  // swapped from inside the store telling everybody something else changed.
  React.useEffect(() => {
    let seen = sessionStore.getState();
    return sessionStore.subscribe(() => {
      const now = sessionStore.getState();
      if (now.projects === seen.projects && now.sessions === seen.sessions && now.projectsRead === seen.projectsRead)
        return;
      seen = now;
      queueMicrotask(() => {
        if (!gridReady) return; // `onReady` sorts them itself once it is done
        settleProjects(apiRef.current);
        settleNew(apiRef.current);
        updateStarts();
        checkStartView(apiRef.current);
      });
    });
  }, []);
  // A pin was set or taken off, or the setting for where pinned cards sit
  // changed (issue 2253). A microtask later, for the reason above.
  React.useEffect(() => {
    let pins = sessionStore.getPins();
    const later = (what: (api: DockviewApi) => void): void =>
      queueMicrotask(() => {
        // `onReady` puts the pinned cards up itself once it is done
        if (gridReady && apiRef.current && !sessionStore.isTearingDown()) what(apiRef.current);
      });
    const offPins = sessionStore.subscribe(() => {
      const now = sessionStore.getPins();
      if (now === pins) return;
      const was = pins;
      pins = now;
      const pinned = [...now].filter((id) => !was.has(id));
      const unpinned = [...was].filter((id) => !now.has(id));
      later((api) => settlePins(api, pinned, unpinned));
    });
    const offSetting = subscribePinnedCards(() => later((api) => settlePinnedArea(api)));
    return () => {
      offPins();
      offSetting();
      stopPinnedArea();
    };
  }, []);
  // What a card on screen hears for itself, heard for the ones that are not.
  React.useEffect(() => {
    const offMoved = subscribeFileChanges((c) => {
      if (c.type === 'moved') movedElsewhere(c.from, c.to);
    });
    const offExited = window.switchboard?.sessions?.onExited?.((e) => {
      const cardId = sessionStore.cardIdForLive(e.sessionId);
      if (!cardId || !sessionStore.isElsewhere(cardId) || apiRef.current?.getPanel(`session-${cardId}`)) return;
      // open in its own workspace. One that is folded away resumes on a click, there as here
      if (hasPanel(sessionStore.getPresentation(cardId).ladder)) endedCards.set(cardId, endedBy(e));
    });
    const offWoken = onCardWoken((cardId) => void endedCards.delete(cardId));
    return () => {
      offMoved();
      offExited?.();
      offWoken();
      stopWorkspaces();
    };
  }, []);

  /**
   * Bring a card in front of the user — the body of `focusSession`, by CARD id.
   *
   * Answers true when it raised a DIFFERENT window (a popped-out card): the
   * popout keyboard bridge must not then pull the main window in front of it.
   */
  const focusCardPanel = useCallback(
    (cardId: string, opts?: FocusCardOpts): boolean => {
      // every way of going to a session on purpose comes through here
      goToWorkspaceOf(apiRef.current, cardId);
      return focusCardIn(apiRef.current, cardId, opts, (id) => revealCard(id));
    },
    [revealCard]
  );

  /**
   * §5.5's hand-off from the keyboard (#851): a target was picked, so bring
   * its PROMPT BOX forward — the Session view, on a card in front of the user.
   *
   * The drop never needed this, because you can only drop on what you can see.
   * A picked target may be a background tab (only the active tab of a group is
   * rendered), on its Changes view (no composer at all), or hidden — and the
   * composer is what answers the request (`FeedView` takes it on mount). So
   * this is the half that makes the composer exist; nothing is offered here.
   */
  React.useEffect(() => {
    return subscribeHandoff(() => {
      const req = takeLatestHandoff();
      if (!req) return;
      if (sessionStore.getPresentation(req.target).view !== DEFAULT_PANEL_ID) {
        sessionStore.setPresentation(req.target, { view: DEFAULT_PANEL_ID });
      }
      // From a popped-out source the target is usually in THIS window, which
      // is behind the popout the user picked in; focusing a panel does not
      // raise its window, so raise it — the dialog opens here.
      if (!focusCardPanel(req.target) && !document.hasFocus()) window.focus();
    });
  }, [focusCardPanel]);
  React.useEffect(() => {
    // the unregister is the cleanup, on purpose
    return setPmKeeper(keepClosed);
  }, []);
  /** The same for files the Explorer's menu sent to a prompt (E43 step 8). */
  React.useEffect(() => {
    return subscribeFilesForPrompt(() => {
      const card = takeAskedCard();
      if (!card) return;
      if (sessionStore.getPresentation(card).view !== DEFAULT_PANEL_ID) {
        sessionStore.setPresentation(card, { view: DEFAULT_PANEL_ID });
      }
      focusCardPanel(card);
    });
  }, [focusCardPanel]);

  /**
   * End one session and forget every record keyed by its card — WITHOUT asking.
   *
   * The confirm belongs to the GESTURE, not to this: `closeCard` asks about one
   * card, `closeAllCards` asks once about the lot, and both then do exactly the
   * same thing per card. Extracted at E9-09 because the second caller made the
   * duplication a correctness problem rather than a tidiness one — the by-hand
   * branch was a hand-written copy of what `onDidRemovePanel` does, and two
   * copies of that list is how a new per-card record (a pin, say) ends up
   * retired on one close path and leaked on the other. Both now run
   * `forgetClosedCard` (#813).
   *
   * A card WITH a panel is closed by removing it, because dockview's
   * `onDidRemovePanel` runs the same forgets; a HIDDEN card has no panel to
   * remove (§5.8's invariant: hiding chrome never removes capability, so
   * closing has to work on a card that isn't in the workspace) and is done by
   * hand here.
   */
  React.useEffect(() => {
    return setPmRetirer((cardId) => retireCard(cardId));
  }, []);
  const retireCard = useCallback((cardId: string) => {
    const api = apiRef.current;
    const panel = api?.getPanel(`session-${cardId}`);
    if (api && panel) {
      api.removePanel(panel); // onDidRemovePanel -> the forgets below
      return;
    }
    forgetClosedCard(cardId, api); // the same list onDidRemovePanel runs
  }, []);

  /**
   * §5.15's EPHEMERAL BY DEFAULT (#951): a dispatched session that owes nothing
   * retires itself.
   *
   * ⚠️ NO NEW IPC, and that is the shape worth noticing. The signal already
   * arrives: `DispatchResults.inject` raises the author's row again with the
   * `delivered` outcome the moment the report has been handed over, and the store
   * holds that row like every other event. So the trigger is a store read, and —
   * crucially — it happens strictly AFTER `SiblingDelivery` resolved the sender's
   * name off the reviewer's live id. That ordering is the answer to the warning
   * `main/sessions/dispatch-results.ts` left for this item: the reviewer is alive
   * at the one moment attribution is taken, so ephemerality never costs
   * attribution. `lib/dispatch-ephemeral` carries the full argument.
   *
   * ⚠️ AND MAIN COULD NOT DO THIS. A card is a dockview panel, so only the
   * renderer can close one — the same asymmetry `dispatch-ipc.ts` gives for why
   * the spawn is two phases.
   *
   * The DECISIONS are both pure and both in lib: which cards are candidates
   * (`retirableReviewerCards`, asked on every store change) and whether one may
   * really go (`mayRetire`, asked at FIRE time, so a pin or a keystroke inside the
   * linger spares it).
   */
  /**
   * Retires waiting on a timer, and the verdicts already reached — both keyed by the
   * `dispatch-result` row that asked the question (`RetireCandidate.eventId`).
   *
   * ⚠️ THE `judged` HALF IS NOT TIDINESS, it is the fix for a real defect review
   * found. A `delivered` row lives in main's feed for as long as the author's card
   * does, so "is a timer pending" alone is not idempotent across a SPARED card: a
   * reviewer the user pinned, or typed at, re-entered the candidate list on the next
   * store notification and was armed again — and would have closed thirty seconds
   * after the turn the user deliberately continued, taking an unsent draft with it.
   * Recording the verdict against the row makes each spent report get exactly one
   * answer; re-raising a result mints a new event id, so a genuinely new report
   * re-opens the question.
   *
   * Lazily allocated: `useRef(new Map())` builds a throwaway on every render of the
   * grid, which is not free in the component E21 is about.
   */
  const retireState = React.useRef<{
    timers: Map<number, ReturnType<typeof setTimeout>>;
    judged: Set<number>;
  } | null>(null);
  React.useEffect(() => {
    retireState.current ??= { timers: new Map(), judged: new Set() };
    const { timers, judged } = retireState.current;
    const fire = (cardId: string, eventId: number): void => {
      timers.delete(eventId);
      // THE VERDICT IS RECORDED WHICHEVER WAY IT GOES. A spared card must not be
      // re-armed for the same report — see the ref's docblock.
      judged.add(eventId);
      const st = sessionStore.getState();
      const me = st.sessions.find((x) => x.id === cardId);
      // RE-ASKED HERE, thirty seconds later than the schedule: the user may have
      // pinned the card (§5.8's protection contract, through `lib/pinning`'s
      // `closableCards` seam), closed it by hand, typed at it, left a draft in it,
      // switched the setting to `keep`, or dispatched a session of its own whose
      // findings are still waiting. Every one of those spares it.
      const may = mayRetire({
        cardId,
        pins: st.pinned,
        policy: st.dispatchRetire,
        known: new Set(st.sessions.map((x) => x.id)),
        // ⚠️ BOTH DIRECTIONS OF "OWES NOTHING" (review). A dispatched session can
        // have dispatched one of its own; closing it would delete that report and
        // its row together. `lib/dispatch-ephemeral`'s header has the A → B → C
        // sequence.
        owesAsAuthor: owesAsAuthor(st.events, me?.liveId),
        // §5.6's "the user interacted with it", in the half a status cannot see.
        hasDraft: loadDraft(cardId).trim() !== '',
        ...(me?.status === undefined ? {} : { status: me.status }),
      });
      if (!may) return;
      console.log(`[dispatch] ${cardId} retiring — its report has been handed over`);
      retireCard(cardId);
    };
    const tick = (): void => {
      const st = sessionStore.getState();
      // TWO CHEAP EXITS BEFORE ANY WALK, and the first is a perf decision rather
      // than a guard: this runs on EVERY store notification — which is every status
      // change anywhere in the fleet — and a workspace that has never dispatched
      // must not pay a pass over its event list for a feature it is not using.
      // E21's whole subject is work like this.
      if (st.lineage.size === 0) return;
      const delay = retireDelayMs(st.dispatchRetire);
      if (delay === null) {
        // `keep`. Nothing is scheduled — and anything already counting down is
        // CANCELLED, so switching back to `linger` later restarts the clock rather
        // than resuming a stale one. The verdicts are NOT cleared: a report already
        // judged stays judged. `mayRetire` re-reads the policy as well, which is the
        // belt for a timer that fires in the same tick the setting changed.
        for (const t of timers.values()) clearTimeout(t);
        timers.clear();
        return;
      }
      for (const { cardId, eventId } of retirableReviewerCards({
        events: st.events,
        sessions: st.sessions,
        lineage: st.lineage,
      })) {
        // ONE TIMER AND ONE VERDICT PER ROW. The feed is pushed to the window
        // on every change anywhere in the fleet, so this runs many times for one
        // spent report; without both guards each push would arm another close.
        if (timers.has(eventId) || judged.has(eventId)) continue;
        // ALWAYS THROUGH A TIMER, even for `auto-close`'s zero delay. We are
        // inside a store notification, which can be raised from the middle of a
        // component's own update — removing a panel synchronously from here would
        // tear a panel out from under React while it is still updating.
        timers.set(
          eventId,
          setTimeout(() => fire(cardId, eventId), delay)
        );
      }
    };
    tick();
    const off = sessionStore.subscribe(tick);
    return () => {
      off();
      // A teardown inside the linger must not call into a disposed dockview api.
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
    };
  }, [retireCard]);

  // The remount half of `forgetDockBacks` (the quit half is a `beforeunload`
  // listener in `onReady`). A dev HMR pass — or anything later that remounts
  // the grid — leaves module-level arms behind, and an arm outlives its own
  // release: the settle that would clear it is driven by an event the disposed
  // dockview will never fire again.
  React.useEffect(() => {
    return () => forgetDockBacks();
  }, []);

  // The arm a card's ⋯ menu reaches the dispatch dialog through (P2-E13-03) — see
  // `openDispatchDialog` for why it cannot be a prop. Cleared on unmount, like the
  // dock-back arms above: an arm that outlived its grid would hold a `setState` on
  // a component React has finished with.
  React.useEffect(() => {
    openDispatchDialog = (from, opts) => void openDispatch(from, opts);
    return () => {
      openDispatchDialog = null;
    };
  }, [openDispatch]);

  React.useEffect(() => {
    if (!props.controller) return;
    props.controller.current = {
      addSessionCard,
      addNamedSessionCard: startTitledCard,
      goToProject: (projectId) => goToWorkspace(apiRef.current, projectId),
      newSessionInFolder,
      newSession,
      newSessionHere: newSessionInGrid,
      // Reads `apiRef` at call time rather than closing over an api, so it
      // cannot answer from a stale grid; `focusedPopoutGroup` is the same
      // question `newSession` itself asks a tick later.
      newSessionTargetsPopout: () => {
        const api = apiRef.current;
        return !!api && focusedPopoutGroup(api) !== null;
      },
      // §5.15 Trigger 1 from the PALETTE (P2-E13-03). The ⋯ menu calls
      // `openDispatch` directly — it already knows which session it is on; this
      // entry point has to work out which session the user means, and the answer
      // is the same one every other card-scoped command uses: the active card.
      //
      // The dialog needs the AUTHOR's live session id, not its card id, because
      // that is what `@name` and every query resolve against
      // (`SessionSummary.id`). A card whose session has not started has no live
      // id and nothing to hand over, so there is nothing to dispatch — the
      // command is simply inert there, which is the same answer the context chip
      // gives for a card that has never had a turn.
      dispatchFrom: (templateId) => {
        const panel = apiRef.current?.activePanel;
        // A POPPED-OUT card lives in another OS window; a command typed in this
        // one must not act on it — `activeCardId`'s own rule, one door over.
        if (!panel || panel.group.api.location.type !== 'grid') return;
        const cardId = /^session-(.+)$/.exec(panel.id)?.[1];
        if (!cardId) return;
        // THE RAIL'S ROW, because it is the one place that joins a card id to its
        // live session id and its title. A card with no `liveId` has not started
        // and has nothing to hand over, so the command is inert — the same answer
        // the context chip gives for a card that has never had a turn.
        const row = sessionStore.getState().sessions.find((s) => s.id === cardId);
        if (!row?.liveId) return;
        void openDispatch(
          {
            id: row.liveId,
            // THROUGH `cardHeaderTitle`, so this path and the ⋯ menu's give the SAME
            // answer for the same card. Review caught the raw `row.title`: an empty
            // stored title is still reachable (`lib/card-title` — "a workspace
            // written before that fix can still hold one"), and such a card would
            // have titled its reviewer "Code Reviewer of " here while the menu path
            // fell back to the folder name.
            name: cardHeaderTitle(row.title, undefined, row.folder),
          },
          {
            // A dispatch asked for inside a popped-out window lands its card
            // there (#531) — the same rule the fork control follows.
            //
            // DEFENSIVE ON THIS PATH, and review is right that it cannot fire:
            // `dispatchFrom` has already returned for a non-grid active panel, and
            // `focusedPopoutGroup` keys off a popout document's own `hasFocus()`,
            // which cannot be true while the main window's palette is running a
            // command. Kept rather than hardcoded `null` so the two entry points
            // read the same and a future keyboard route into a popout inherits it.
            into: apiRef.current ? focusedPopoutGroup(apiRef.current) : null,
            ...(templateId === undefined ? {} : { templateId }),
          }
        );
      },
      hideCard,
      revealCard: (cardId, focus) => revealCard(cardId, focus ?? true),
      hostWindowOf: (cardId) => {
        const panel = apiRef.current?.getPanel(`session-${cardId}`);
        if (!panel) return null;
        if (panel.group.api.location.type !== 'popout') return { popoutGroupId: null };
        // the WINDOW's key, not the panel's group (#1456 — see popout-window-key)
        const groupId = popoutWindowKey(panel.group);
        return groupId ? { popoutGroupId: groupId } : null;
      },
      isCardOnScreen: (cardId) => cardOnScreen(apiRef.current, cardId),
      isCardShown: (cardId) => cardShown(apiRef.current, cardId),
      wouldCardShow: (cardId, focus) => cardWouldShow(apiRef.current, cardId, focus),
      setLadder,
      openElsewhere: (cardId) => joinElsewhere(apiRef.current, cardId),
      stepLadder,
      setLayoutMode: (mode) => setLayoutMode(apiRef.current, mode),
      cycleLayoutMode: () => cycleLayoutMode(apiRef.current),
      toggleMaximize: (cardId) => toggleMaximizeCard(apiRef.current, cardId),
      applyPreset: (preset) => arrangeWorkspace(apiRef.current, preset),
      equalize: () => (layoutSweepPort.ready() ? equalizeGrid(apiRef.current) : false),
      applyLayout: (trigger) => applyLayout(apiRef.current, trigger),
      // It LANDS (the flash, and the main window brought forward, #1456) only
      // when the caller says which list a person picked it from — see `landsFor`.
      focusSession: (liveId, opts) =>
        focusCardPanel(sessionStore.cardIdForLive(liveId), { ...opts, land: landsFor(opts) }),
      activeCardId: () => {
        const panel = apiRef.current?.activePanel;
        // a popped-out card lives in ANOTHER OS window; commands typed in this
        // one must never act on it (you'd confirm-close a card you can't see)
        if (!panel || panel.group.api.location.type !== 'grid') return null;
        const m = /^session-(.+)$/.exec(panel.id);
        return m ? m[1] : null;
      },
      activeSessionFolder: () => {
        const api = apiRef.current;
        if (!api) return null;
        const folderOf = (p: { id: string; params?: Record<string, unknown> } | undefined): string | null => {
          if (!p || !/^session-/.test(p.id)) return null;
          const f = p.params?.folder;
          return typeof f === 'string' && f ? f : null;
        };
        const active = api.activePanel;
        // A POPPED-OUT session answers nothing here and falls through to the
        // first grid session below — deliberately, and unlike `activeCardId`
        // just above, which returns null in the same situation. That one names
        // the card a COMMAND will act on, where being wrong destroys something;
        // this is a hint about where a file browser should open, where being
        // vague is free and "nowhere" is worse than "the folder of the work in
        // the main window".
        const fromActive =
          active && active.group.api.location.type === 'grid' ? folderOf(active) : null;
        if (fromActive) return fromActive;
        for (const p of api.panels) {
          if (p.group.api.location.type !== 'grid' || !p.group.api.isVisible) continue;
          const f = folderOf(p);
          if (f) return f;
        }
        return null;
      },
      // A DOCUMENT, unlike a card, is reachable in EITHER window (#533).
      //
      // `activeCardId` refuses a popped-out panel because a card command acts
      // on things that live in THIS window — you would confirm-close a card you
      // cannot see. Every reason for that rule is absent here: find acts on the
      // viewer's own DOM, and the bar renders inside the same panel, which
      // dockview has re-parented into the popout window along with it. Refusing
      // would mean Ctrl+F in a viewer's own window did nothing, which is the
      // exact bug this issue closed.
      //
      // WHICH WINDOW THE KEYSTROKE CAME FROM IS AN ARGUMENT, not a guess, and
      // that is the whole subtlety here. `activePanel` does NOT follow the user
      // into another OS window: pop a viewer out and dockview leaves the grid's
      // own panel active, so a Ctrl+F typed in the viewer's window would
      // resolve to whatever is sitting behind it. Proven, not assumed — the
      // popped-out case of `document-find.spec` failed exactly that way first.
      //
      // `document.hasFocus()` was the obvious fix and is the wrong one: it is
      // what `isCardOnScreen` asks a popout, but here it decides which of two
      // windows a keystroke belongs to, and getting that backwards would send a
      // Ctrl+F typed over a session card to a document in another window. The
      // popout key bridge already knows the answer — it attached the listener
      // to that window — so it passes it, and there is nothing to infer.
      //
      // A source window we cannot place among the popout groups answers null,
      // NOT "the grid's active panel": a keystroke from a window holding a
      // session card must keep behaving exactly as it did before (#533 changed
      // documents, not cards).
      activeDocumentId: (sourceWindow) =>
        activeStandalonePanelId(apiRef.current, sourceWindow, isDocumentPanelId),
      // A DIFF PANEL, by the document's rule exactly (#1054): its find is
      // Monaco's own, inside the panel dockview moved, so it is reachable in
      // either window and the window the keystroke came from is an argument.
      // A separate method rather than a wider `isDocumentPanelId`, because the
      // callers that close and count documents read that predicate too.
      //
      // BOTH git panel families since issue 1656: the all-changes stack has
      // its own find bar now, reached exactly the way a diff panel's is. Only
      // `find.open` reads this, so widening it widens nothing else.
      activeDiffPanelId: (sourceWindow) =>
        activeStandalonePanelId(apiRef.current, sourceWindow, isGitPanelId),
      // ONLY with a source window: without one this is the main window asking,
      // and its answer for a popped-out card is `activeCardId`'s null.
      popoutCardId: (sourceWindow) => {
        if (!sourceWindow) return null;
        const panelId = activeStandalonePanelId(apiRef.current, sourceWindow, (id) => /^session-/.test(id));
        return panelId ? panelId.replace(/^session-/, '') : null;
      },
      isPanelPoppedOut: (panelId) =>
        apiRef.current?.getPanel(panelId)?.api.location.type === 'popout',
      closeCard: (cardId, fromItsOwnWindow) => {
        const panel = apiRef.current?.getPanel(`session-${cardId}`);
        // same contract as the tab ✕ (Dan 2026-07-22): confirm, because this
        // ends the session and forgets the record
        // store FIRST (#264): the panel's title is dockview's birth-time copy
        // and is always set, so asking it first meant a renamed session was
        // confirmed away under its old name — the record was only ever reached
        // for a HIDDEN card, which has no panel.
        const title = cardHeaderTitle(
          sessionStore.getCardTitle(cardId),
          panel?.title,
          (panel?.params as CardParams | undefined)?.folder
        );
        // THE QUESTION IS ASKED WHERE THE GESTURE WAS MADE (#1214). Pressed in
        // the card's own popped-out window, that is its window. From anywhere
        // else (the ✕ on its row in the Sessions list, the command list) it is
        // THIS window: the user is here, and a confirm opened over a window on
        // another monitor is a question nobody sees. That mistake was made
        // first, and the real-app tests caught it: closing a popped-out
        // session from the list asked in the popout.
        const loc = panel?.group.api.location;
        const cardWindow = fromItsOwnWindow && loc?.type === 'popout' ? loc.getWindow() : undefined;
        // the confirm belongs to the gesture; retireCard (E9-09) does what
        // main's inline removePanel/by-hand branch did, for both call sites.
        // The question is the tab's own (#1728): plain, or the worktree offer.
        askToClose(cardId, title, cardWindow, () => retireCard(cardId));
      },
      retireCards: (cardIds) => {
        for (const cardId of cardIds) retireCard(cardId);
      },
      closeAllCards: () => {
        // RAIL ORDER, and the DECISION through lib/pinning's `bulkClose` rather
        // than a `filter` here: that function is §5.8's pinning exemption
        // itself, and routing every bulk operation through it is what stops the
        // next one — the eviction policy §5.8 anticipates — from having to
        // remember the rule. What is left in this function is only the dialogs
        // and the loop, which is all a component should own (E9-09).
        const { doomed, spared } = bulkClose(
          // (a PM that has not started has nothing to close)
          sessionStore.getRailOrder().flat.filter((s) => !(s.status === 'not-started' && sessionStore.isProjectPm(s.id))).map((s) => s.id),
          sessionStore.getPins()
        );
        if (doomed.length === 0) {
          // every session is pinned: say so rather than opening a confirm for
          // an empty list, which reads as the command being broken
          nativeAlert(t('grid.closeAllNothing', { count: spared }));
          return;
        }
        // the bulk question (#1746): this confirm, or the list of worktrees it
        // would leave empty. Answered later (a dialog), only what is still
        // open is closed: a card that went another way meanwhile is not asked
        // to close twice.
        askToCloseMany(doomed, t('grid.closeAllConfirm', { count: doomed.length, spared }), undefined, () => {
          // ...nor is one pinned while the dialog was up: pinned means kept
          const open = new Set(sessionStore.getRailOrder().flat.map((s) => s.id));
          const still = bulkClose(
            doomed.filter((id) => open.has(id)),
            sessionStore.getPins()
          ).doomed;
          for (const cardId of still) retireCard(cardId);
          return still;
        });
      },
      closeFinishedWorkers: (starterCardId, inWindow) => {
        // what is finished is read when asked AND when answered: a worker that
        // was restarted while the question was up is running again, and is kept
        const plan = (): { doomed: string[]; spared: number } =>
          bulkClose(finishedWorkerIds(starterCardId), sessionStore.getPins());
        const { doomed, spared } = plan();
        if (doomed.length === 0) {
          if (spared > 0) nativeAlert(t('started.closeFinishedNothing', { count: spared }));
          return;
        }
        // asked in the window the menu was in (#1214): from a popped-out tab,
        // a question in the main window is a question nobody sees
        askToCloseMany(doomed, t('started.closeFinishedConfirm', { count: doomed.length, spared }), inWindow, () => {
          const asked = new Set(doomed);
          const still = plan().doomed.filter((id) => asked.has(id));
          for (const cardId of still) retireCard(cardId);
          return still;
        });
      },
      closableDocumentCount: () => closableDocumentIds(apiRef.current).length,
      closeAllDocuments: () => {
        const api = apiRef.current;
        if (!api) return;
        // NO CONFIRM, and unlike `closeAllCards` above that is deliberate
        // (#543). A card's confirm is not about the count — it is there because
        // closing one ENDS A CHILD PROCESS and forgets its record, which no
        // amount of clicking undoes. A viewer is a read-only lens on a file:
        // closing thirty of them costs re-opening the ones you still wanted,
        // and #530's own argument for accretion is that a visible mess you can
        // undo beats a document that vanishes. A modal on the command whose
        // entire purpose is to remove friction would be ceremony.
        //
        // IDS SNAPSHOTTED FIRST: `api.panels` is live and `removePanel` mutates
        // it, so iterating it directly skips every other panel. The registry
        // half is `onDidRemovePanel`'s `forgetDocumentPanel`, which fires for
        // each of these — nothing to forget by hand, and deliberately not a
        // second copy of that list (the lesson `retireCard` records).
        //
        // One question all the same, and only when some have unsaved text (E43
        // step 5): that text is not a re-opening away.
        const ids = closableDocumentIds(api);
        beforeLosing(ids, undefined, () => {
          for (const id of ids) {
            const panel = api.getPanel(id);
            if (panel) api.removePanel(panel);
          }
        });
      },
      toggleCardView: (cardId, view) => {
        // straight at the store: this used to go through a handle the card
        // registered only while LIVE, so a suspended or hidden card silently
        // ignored the command. Now the tab is set and is right when it returns.
        // toggling: a second press on the same view returns to the Session view
        const current = sessionStore.getPresentation(cardId).view;
        sessionStore.setPresentation(cardId, {
          view: current === view && view !== DEFAULT_PANEL_ID ? DEFAULT_PANEL_ID : view,
        });
      },
      // The non-toggling twin, and the same straight-at-the-store route — see
      // the interface for why ⏱ needed it.
      setCardView: (cardId, view) => {
        sessionStore.setPresentation(cardId, { view });
      },
      popOutCard: (cardId) => popOutCardPanel(apiRef.current, cardId),
      restoreRescuedPopouts: () => {
        const api = apiRef.current;
        if (!api) return;
        const stash = uiGet<RescuedPopout[]>('rescuedPopouts', []);
        // docked back into a project that is not on screen: its place on the
        // display is kept for the next time (issue 2252)
        const later: RescuedPopout[] = [];
        const popoutUrl = new URL('popout.html', window.location.href).toString();
        for (const r of stash) {
          for (const pid of r.panelIds) {
            const panel = api.getPanel(pid);
            if (!panel) {
              // (else the card was closed since the rescue — leave it be)
              if (sessionStore.isElsewhere(pid.replace(/^session-/, ''))) later.push({ ...r, panelIds: [pid] });
              continue;
            }
            const loc = panel.group.api.location;
            if (loc.type === 'popout') {
              // the rescue reopened it near the main window (E8-02): move that
              // window back to its stashed spot on the returned display. The
              // move happens in the main process — DOM moveTo clamps to the
              // screens Chromium knew at open time.
              const win = loc.getWindow();
              if (win) {
                void window.switchboard.movePopout({ x: win.screenX, y: win.screenY }, r.box);
              }
            } else if (loc.type === 'grid') {
              // docked back since (suspend/dock-in): pop it out fresh, in place
              // dockview opens at `opener.screenX + position.left`, so hand it
              // an opener-RELATIVE box or the stashed absolute rect gets the
              // main window's origin added to it (#86)
              void api.addPopoutGroup(panel, {
                popoutUrl,
                position: {
                  left: r.box.left - window.screenX,
                  top: r.box.top - window.screenY,
                  width: r.box.width,
                  height: r.box.height,
                },
              });
            }
          }
        }
        uiSet('rescuedPopouts', later);
      },
      openDiff: (liveId, folder, title) => {
        const api = apiRef.current;
        if (!api) return;
        const cardId = sessionStore.cardIdForLive(liveId);
        goToWorkspaceOf(api, cardId);
        const existing = api.getPanel(`diff-${cardId}`) ?? bringPanel(api, `diff-${cardId}`, () => sessionCardHome(api));
        if (existing) return existing.focus();
        // A Changes tab is opened from the rail, which lives in the MAIN window
        // — so it must open there, not inside whatever popout dockview last
        // made active (E8-04, #434). Only when the active group is NOT in the
        // grid, though: while it is, `addPanel`'s own default is the group the
        // user is looking at, which is where a diff belongs in a split layout,
        // and dockview reads a `position` of `undefined` as no position at all
        // (`_doAddPanel`: `if (options.position) … else activeGroup`). So the
        // main-window case comes out byte-identical to before.
        //
        // `isVisible` as well as `location`, for the reason `gridRefGroup`
        // spells out: the group a popped-out card came from stays in the grid,
        // hidden, and defaulting into THAT one is how the tab ends up on the
        // right window and one pixel wide.
        //
        // …AND NOT THE DOCUMENT AREA (#504, #411's discovery 3). A document
        // area is a visible grid group, so the test above passed it and the
        // default put a session's Changes tab AMONG THE DOCUMENTS whenever a
        // viewer or a diff panel had focus — the mirror rule #462 gave session
        // cards ("a session must not displace what you are reading"), broken
        // by the one session surface that did not go through it.
        //
        // WHEN THE ACTIVE GROUP WILL NOT DO, THE SESSION'S OWN GROUP IS ASKED
        // FIRST (found in review). `sessionCardHome` answers "the first visible
        // session group", which with two session groups side by side is not
        // necessarily THIS session's — and for a group the user built by
        // dragging a document in beside the card, it refuses the very group the
        // card is sitting in and makes a new one. The card's own group, when it
        // is on screen in the grid, is the one place that is always right.
        // `sessionCardHome` is what is left: the card is popped out or hidden,
        // so the tab goes where a card of that session would.
        const active = api.activeGroup;
        const onScreen = (g: DockviewGroupPanel | undefined): g is DockviewGroupPanel =>
          !!g && g.api.location.type === 'grid' && g.api.isVisible;
        // (nor in the pinned area, where the card may be: issue 2253)
        const inSessionGrid = onScreen(active) && !isDocumentArea(active) && !isPinnedArea(active);
        const card = api.getPanel(`session-${cardId}`)?.group;
        const own = isPinnedArea(card) ? undefined : card;
        api.addPanel({
          id: `diff-${cardId}`,
          component: 'diffPane',
          title: t('diff.tabTitle', { title }),
          params: { folder, colorScheme: props.colorScheme },
          position: inSessionGrid
            ? undefined
            : { referenceGroup: onScreen(own) ? own : sessionCardHome(api) },
        });
      },
      openDocument: (filePath, attributionCardId, side) =>
        openDocumentPanel(apiRef.current, filePath, props.colorScheme, attributionCardId, side),
      openGitDiff: (target) => openGitDiffPanel(apiRef.current, target, props.colorScheme),
      openAllChanges: (cardId, folder, title) =>
        openAllChangesPanel(apiRef.current, cardId, folder, props.colorScheme, title),
    };
    // eslint's exhaustive-deps plugin isn't installed; deps kept accurate by hand
  }, [props.controller, addSessionCard, startTitledCard, newSessionInFolder, newSession, newSessionInGrid, hideCard, revealCard, focusCardPanel, setLadder, stepLadder, askToClose, askToCloseMany, props.colorScheme, t]);

  // Dockview learns the light/dark verdict in onReady, which runs ONCE — so a
  // theme switch after mount left it on the scheme the app booted with. Every
  // dockview COLOR comes from our tokens (theme/dockview-tokens.css), so this
  // only drives its own scheme-dependent chrome, but "only cosmetic" is what
  // the last four #84 bugs were called too.
  React.useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    api.updateOptions({ theme: dockviewTheme(props.colorScheme) });
    repaintElsewhere(props.colorScheme);
    // An OPEN Changes tab took its scheme as a panel PARAM when it opened, so
    // without this it keeps whatever skin it was born with through every later
    // switch. Only the LIVE case needs covering: a restore drops every diff
    // panel on purpose (see restoreLayout below), so none survives a relaunch
    // to be healed here. `updateParameters` MERGES, so this names one key.
    for (const panel of api.panels) {
      // A document viewer took its scheme the same way and needs the same heal
      // — Monaco's theme in its source body is scheme-dependent.
      // `gitdiff-` as well as `diff-` (E24 Git v2 item 5): a per-comparison
      // panel takes its scheme as a param at `addPanel` exactly as the other two
      // do, so without this a diff panel keeps whatever skin it was born with
      // through every later theme switch — and Monaco's diff theme is
      // scheme-dependent.
      if (
        panel.id.startsWith('diff-') ||
        panel.id.startsWith('doc-') ||
        panel.id.startsWith(DIFF_PANEL_PREFIX) ||
        panel.id.startsWith(ALL_CHANGES_PREFIX)
      ) {
        panel.api.updateParameters({ colorScheme: props.colorScheme });
      }
    }
  }, [props.colorScheme]);

  const onReady = useCallback(
    async (event: DockviewReadyEvent) => {
      const api = event.api;
      apiRef.current = api;
      // A fresh grid is coming up: no layout sweep may run until its restore is
      // finished (see gridReady). Reset rather than assume, so a remount — dev
      // HMR today, anything else later — cannot start with the flag left true
      // from the grid before it.
      gridReady = false;

      // Own the theme outright (#84). dockview stamps its theme class on the
      // SHELL — an element we don't render — and defaults to `abyss`; that's
      // why the tab-overflow dropdown (a popup mounted on the shell) came out
      // dark inside our light app. Registering our own theme puts OUR class up
      // there, so every dockview surface, popups and popout containers
      // included, resolves the variables in theme/dockview-tokens.css.
      api.updateOptions({ theme: dockviewTheme(props.colorScheme) });

      const report = () => {
        props.onCardsChanged(api.panels.map((p) => p.id));
        // what the arrangement buttons ask before offering anything (#1147)
        props.onArrangeableChanged?.(arrangeablePanels(api));
      };
      const saveLayout = () => {
        // half taken down is nobody's arrangement
        if (isSwapping()) return;
        try {
          window.switchboard.workspace.setLayout(api.toJSON());
          // with it, always: it says whose workspace that layout is
          const workspaces = savedWorkspaces();
          if (workspaces) window.switchboard.workspace.setWorkspaces?.(workspaces);
        } catch {
          // a nudge arriving mid-teardown finds a disposed dockview; the
          // geometry is nice-to-have, never a reason to throw in an IPC callback
        }
      };
      startPinnedArea(api);
      startWorkspaces({
        swapped: (_api, trigger) => {
          report();
          saveLayout();
          // held back while the panels were coming and going: this is where it ended
          noteActive(api.activePanel?.id);
          if (gridReady) applyLayout(api, trigger);
        },
        changed: saveLayout,
        moving: () => laddering.size > 0,
        gone: retireCard,
        start: startOffScreen,
      });
      // THE WORKSPACE-EDGE DROP (#731): wide along the sides, where it gives a
      // dragged session a full-height column; kept narrow along the top and
      // bottom, where a card's row of tabs lives. `lib/root-edge-drop.ts` has
      // the measurements and why both halves are needed.
      //
      // `?.`: FAIL OPEN. A dock that has no such event (an older library, a
      // test's stand-in) simply keeps the library's own zones; it must not
      // stop the workspace from starting.
      api.onWillShowOverlay?.((e) => {
        if (e.kind !== 'edge') return;
        const native = e.nativeEvent;
        const under = native.target as Element | null;
        // `.dv-dockview` is the same box the library measures its zones
        // against today (its host element's only child)
        const dock = under?.closest?.('.dv-dockview');
        // no box to measure against: leave the library's decision alone
        if (!dock) return;
        const overTabRow = !!under?.closest?.('.dv-tabs-and-actions-container');
        const allowed = rootEdgeDropAllowed(
          e.position,
          { x: native.clientX, y: native.clientY },
          dock.getBoundingClientRect(),
          overTabRow
        );
        if (!allowed) e.preventDefault();
      });
      api.onDidLayoutChange(() => {
        // before anything reads it: a pinned card is in its area (issue 2253)
        if (gridReady) settlePinnedArea(api);
        report();
        saveLayout();
        // remember where each card sits WHILE it still has a panel to ask —
        // a hidden card has none, and reveal has to know (P2-E15-08)
        captureSlots(api);
        checkStartView(api);
      });
      // Moving/resizing a popped-out window isn't a layout mutation, so persist
      // its geometry on those events too — else a dragged popout forgets its
      // spot on relaunch (E8-04 multi-monitor).
      //
      // These dockview events are kept, but they are NOT sufficient: dockview
      // detects the move with a debounced requestAnimationFrame poll of
      // screenX, and rAF throttles in a backgrounded window — precisely the
      // state this window is in while you drag a popout across monitors. Quit
      // before the poll catches up and the stale open-time position is what
      // gets restored (#86). Electron's own move/resize events don't care about
      // focus, so the main process nudges us and we re-read the truth here.
      // a moved/resized popout changes a card's SLOT as well as the layout —
      // its monitor is exactly what §5.8's reveal contract promises to restore
      const saveGeometry = (): void => {
        saveLayout();
        captureSlots(api);
      };
      api.onDidPopoutGroupPositionChange?.(saveGeometry);
      api.onDidPopoutGroupSizeChange?.(saveGeometry);
      const offPopoutGeometry = window.switchboard.onPopoutGeometryChanged?.(saveGeometry);
      window.addEventListener('beforeunload', () => offPopoutGeometry?.());
      // dockview tab drags don't carry our dataTransfer type — publish the
      // in-flight card so the rail's group headers can accept the drop
      api.onWillDragPanel?.((e) => {
        const m = /^session-(.+)$/.exec(e.panel?.id ?? '');
        setDraggedCard(m ? m[1] : null);
      });
      window.addEventListener('dragend', () => setDraggedCard(null));
      // remember which card has focus (E12-08); restored below after fromJSON
      const noteActive = (panelId: string | undefined): void => {
        const m = panelId ? /^session-(.+)$/.exec(panelId) : null;
        if (m && !sessionStore.isRestoringLayout() && !sessionStore.isTearingDown())
          uiSet('focusedCardId', m[1]);
        // the rail's selected tint follows the grid even mid-restore: it is a
        // read-only reflection, not persisted state
        props.onActiveCardChanged?.(m ? m[1] : null);
      };
      api.onDidActivePanelChange((e) => {
        if (isSwapping()) return;
        noteInFront(e.panel);
        noteActive(e.panel?.id);
      });
      // E8 diagnostics: surface popout success/failure
      api.onDidOpenPopoutWindowFail?.(() => console.error('[popout] onDidOpenPopoutWindowFail'));
      // Publish popout windows to the shared registry (#227): their DOM lives
      // in another OS window, their JS lives here, and three features need to
      // know which ones are open — the keyboard dispatcher (E9-02), the theme
      // and tab-row flags (#84), the read-only notice (#208). dockview is the
      // authority on which popouts exist; this is the one place that says so.
      api.onDidAddPopoutGroup?.((e: PopoutGroup) => {
        console.log('[popout] onDidAddPopoutGroup (opened OK)');
        if (e.window) addPopoutWindow(e.window);
      });
      api.onDidRemovePopoutGroup?.((e: PopoutGroup) => {
        if (e.window) removePopoutWindow(e.window);
        // ...and the cards that window handed back get placed where they
        // BELONG rather than wherever its one dock-back reference pointed
        // (#656/#657). This event is the discriminator as well as the trigger:
        // the block comment on `settleDockedBackCards` has the two dockview
        // orderings it reads.
        settleDockedBackCards(api);
      });
      // ...and when one of those windows turns out to have died on its own
      // (#292), the card it was hosting comes home. The registry's own liveness
      // sweep (#279) is the trigger: it is already the one thing in the app that
      // asks whether a popout window is still there, so there is no second timer
      // and no second definition of "gone".
      //
      // ANY membership change, not just a removal. A removal is the one that
      // matters — that is the sweep reporting a corpse — but `changed` also
      // covers a card popped out while another one is stranded, which is the
      // same "honest moment" #279 sweeps on and costs a walk of a list that is
      // never more than a handful long. An ordinary close reaches here too and
      // finds nothing to do: dockview has already put that card back by then,
      // which is what makes this safe to hang off every change rather than
      // needing to know which kind it was.
      //
      // Deferred by a microtask because dockview fires these from INSIDE its own
      // removal, with the panel momentarily still in the group being torn down.
      // Rescuing there would be moving furniture out from under it; a microtask
      // lands after the whole synchronous teardown, when the answer is settled.
      const offRescue = subscribePopoutWindows({
        changed: () => queueMicrotask(() => rescueStrandedPopouts(api)),
      });
      window.addEventListener('beforeunload', () => offRescue());
      // window teardown must not be mistaken for the user closing cards
      window.addEventListener('beforeunload', () => {
        sessionStore.setTearingDown(true);
      });
      // ...and the dock-back bookkeeping goes with the grid that owns it: an
      // armed card carries a `setMoving` flag AND a live 10s timer, neither of
      // which should outlive the dockview instance that armed it. This listener
      // is the QUIT half only — `beforeunload` never fires for a remount, which
      // is why the component also drops them from an effect teardown.
      window.addEventListener('beforeunload', () => forgetDockBacks());
      // closing a card (tab X or the overlay) forgets it — it will NOT come
      // back next launch. Quitting keeps the record so sessions DO come back,
      // so we skip this during teardown (belt-and-suspenders vs Dockview
      // disposal ever firing removes).
      api.onDidRemovePanel((panel) => {
        if (sessionStore.isTearingDown()) return;
        // put away with its workspace, and closed by nobody (issue 2252)
        if (isSwapping()) return;
        // A closed viewer leaves the registry (P2-E16-03) — otherwise it keeps
        // an entry for a panel dockview no longer has, and asking for that file
        // again would `focus` a ghost instead of opening it.
        // The same for a closed diff panel (E24 Git v2 item 5): without it the
        // registry keeps an entry for a panel dockview no longer has, and asking
        // for that comparison again would `focus` a ghost. `openGitDiffPanel`
        // self-heals through its own `forgetDiffPanel`, but a click later.
        if (isDiffPanelId(panel.id)) {
          forgetDiffPanel(panel.id);
          // ⚠️ **AND ITS REMEMBERED SCROLL PLACE (found in review).** `diff-places`
          // is capped at twenty entries, oldest first, and it is now shared
          // between CARD ids and PANEL ids — so without this, about twenty
          // open/close cycles of diff panels would silently evict every card's
          // remembered Changes-tab position. A panel that is gone has no place to
          // keep; a card that is still open does.
          forgetDiffPlace(panel.id);
        }
        if (panel.id.startsWith('doc-')) {
          forgetDocumentPanel(panel.id);
          // whoever closed it has asked about its unsaved text
          closeBuffer(panel.id);
          return;
        }
        const m = /^session-(.+)$/.exec(panel.id);
        if (!m) return;
        endedCards.delete(m[1]);
        notePutAway(m[1]);
        // hiding removes the panel too, and means the opposite: keep the record
        // AND the running session (P2-E15-08)
        if (sessionStore.isHiding(m[1])) return;
        forgetClosedCard(m[1], api);
      });

      // FAIL-OPEN, and specifically: whatever happens in here, layout sweeps
      // must end up armed. Two awaits below can reject — reading the saved
      // workspace, and spawning the scripted-check seed session — and an early
      // exit through either used to leave `gridReady` false for the life of the
      // window, which silently turned the layout chip, all four palette entries
      // and both bindings into no-ops. A layout mode is a convenience; it must
      // never be able to fail QUIETLY (E9-07).
      try {
        // `answered` (#440): a refused `workspace:getLayout` is a truthy
        // object, and handing it to `fromJSON` would report itself as a corrupt
        // layout — the one failure mode this whole block is written to avoid.
        const layoutAnswer = await window.switchboard.workspace.getLayout();
        const saved = answered(layoutAnswer);
        // A REFUSAL IS COUNTED WITH "no layout", and that is the opposite of
        // what the `#650` comments below do three times — so it needs saying.
        // Those prunes delete USER DATA keyed by card (drafts, pins, the manual
        // order), and "we could not ask" must never be allowed to look like
        // "you have none". A slot is not that: it is a POINTER INTO A LAYOUT,
        // by a group id this dockview mints from `1` on every fresh grid. If
        // `fromJSON` did not run — refused, absent, or thrown — the ids are
        // re-minted and a persisted `groupId: '2'` names a stranger's group.
        // `homeGroupId`/`placeAt` can refuse an id that is GONE; neither can
        // see one that is a coincidence. So all three of those outcomes forget,
        // and the thing forgotten is a pointer to a workspace that is not on
        // screen (#657).
        const layoutRefused = isIpcRefusal(layoutAnswer);
        const savedSplit = answered(await window.switchboard.workspace.getWorkspaces?.());
        if (layoutRefused) console.warn('[layout] the saved layout was refused; forgetting slots');
        if (saved) {
          try {
            // WHICH PANELS ARE NOT COMING BACK, decided once and used twice
            // (#494): the popout groups are filtered by it before `fromJSON`
            // opens their windows, and the grid is swept by it afterwards.
            // Read BEFORE the restore for that reason — a second spelling of
            // this rule, or a second moment for it, is the bug.
            //
            //  * session cards that still have a persisted record stay (they
            //    resume-on-focus); one with no record behind it goes.
            //  * diff panes and document viewers are DERIVED — always dropped,
            //    the user reopens them. "Restoring open viewers across
            //    relaunch" is named in E16's *Not in scope*, and a viewer
            //    restored blind would also re-read a file whose folder may no
            //    longer be in the read scope.
            // #650: `.map` on the brand throws, but degrading to an EMPTY set would be worse
            // than the throw — it says "no card has a record" and prunes every
            // session panel out of the restored layout. `null` says "we could
            // not ask", and prunes no session. Derived panels are dropped
            // either way: that verdict never depended on the answer.
            const cardRecords = answered(await window.switchboard.sessions.knownCards());
            const known = cardRecords ? new Set(cardRecords.map((c) => c.cardId)) : null;
            const willBePruned = (panelId: string): boolean => {
              const s = /^session-(.+)$/.exec(panelId);
              return isDerivedPanelId(panelId) || (!!s && known !== null && !known.has(s[1]));
            };
            // popouts persist in the layout, but their stored url has last
            // launch's (random) loopback port and their position may be on a
            // now-missing monitor — fix both before restoring (E8-02)
            // #650: an empty list makes `sanitizePopoutLayout` skip the
            // rescue entirely (it guards on `workAreas.length > 0`), so a
            // refusal moves no window rather than moving all of them on the
            // strength of a display list we never received.
            //
            // NOTE THE ASYMMETRY with `revealNow`, which degrades the same
            // refusal to `[]` and thereby DOES rescue (an empty list makes
            // `boxOnAnyDisplay` false, so the remembered rect is dropped and
            // the window opens over the opener). Neither is a copy of the
            // other's mistake: both fall onto the behaviour their own callee
            // already had for an empty display list, and that behaviour differs
            // because `sanitizePopoutLayout` guards on length and
            // `boxOnAnyDisplay` does not. Restoring a whole saved layout is
            // also the wrong moment to relocate every popout on a non-answer,
            // where reopening one card's window is cheap to get wrong.
            const workAreas = answered(await window.switchboard.workAreas()) ?? [];
            const rescuedNow: RescuedPopout[] = [];
            // ...and no popout window is restored holding a panel that verdict
            // condemns (#494): a window left with nothing is not opened at all,
            // and one that survives comes back without those tabs. Opening a
            // window only to empty it races dockview's deferred popout
            // restoration and strands it on screen. FIRST, so a window we are
            // not reopening is never offered to the reconnect prompt either.
            const sane = sanitizePopoutLayout(
              prunePopoutGroups(saved, willBePruned),
              window.location.origin,
              workAreas,
              rescuedNow
            );
            // How many popouts the saved layout asked for, before dockview tries
            // to reopen them. Pairs with the main process's "popout geometry
            // flushed" line to say which side of the quit lost one (#165).
            const asked = (sane as { popoutGroups?: unknown[] })?.popoutGroups?.length ?? 0;
            if (asked > 0) console.log(`[layout] restoring ${asked} popout(s)`);
            // the cards this restore brings back start a few at a time, not all
            // in the tick their panels mount (issue 2040). BEFORE `fromJSON`:
            // a card asks for its start from its first effect.
            restoredStarts.hold(restoredSessionCardIds(sane));
            // what the other projects had open (issue 2252), by the same verdict.
            // BEFORE `fromJSON`: a layout that will not load costs this project's
            // arrangement, and must not cost the others theirs
            openWorkspaces(loadWorkspaces(savedSplit, (id) => !willBePruned(id)));
            sessionStore.setRestoringLayout(true);
            try {
              api.fromJSON(sane as Parameters<DockviewApi['fromJSON']>[0]);
            } finally {
              sessionStore.setRestoringLayout(false);
            }
            // stash what was rescued so the display-reconnect offer (E8-06) can
            // put it back — appended, cleared only by an accepted restore
            if (rescuedNow.length > 0) {
              uiSet('rescuedPopouts', [...uiGet<RescuedPopout[]>('rescuedPopouts', []), ...rescuedNow]);
            }
            // #650: EVERY prune below deletes records whose card is not in
            // `known`, so a refused `knownCards` read must prune nothing at
            // all — the identical argument the group-override comment inside
            // makes for a failed group list, and the reason `known` is `null`
            // rather than an empty set.
            //
            // Named precisely, because the size of the claim is the argument:
            // presentation, policies, layout, focus policies, pins and manual
            // order all delete unconditionally, so an empty set wipes every one
            // of them for every session. The two DRAFT prunes would survive —
            // `staleDraftKeys` and `staleAttachmentDraftKeys` already return
            // early on an empty set (`composer-draft.ts`,
            // `composer-attachment-draft.ts`). That is the same hazard, spotted
            // once for the two biggest payloads and never generalised; the
            // guard here is the generalisation, and it is the only thing
            // standing between a refused read and the other six.
            if (known !== null) {
              // presentation records outlive their panels by design (that is the
              // point of hiding), so the only thing that can retire one is the card
              // itself being gone — otherwise the blob grows for ever
              sessionStore.prunePresentation(known);
              // and E9-07's maximize, which names a card and snapshots every other
              // card's rung: a maximize held for a session that has since been
              // closed would keep the workspace blown up around nothing.
              sessionStore.pruneLayout(known);
              // E9-10's per-session focus overrides are card-keyed and outlive
              // their cards exactly as the presentation overrides above do.
              sessionStore.pruneFocusPolicies(known);
              // and E9-09's pins, keyed the same way and outliving their cards
              // the same way.
              sessionStore.prunePins(known);
              // ...and #559's order of the plain sessions, which names cards the same way
              // and would otherwise keep ranking sessions that no longer exist.
              sessionStore.prunePlainOrder(known);
              // ...and #951's dispatch lineage, which names TWO cards per record
              // and so is dropped when either end is gone — a parentage pointing
              // at nothing is not a weaker version of one, it is a dangling
              // reference (`lib/dispatch-lineage`'s `pruneLineage` says why that
              // differs from the manual order's rule).
              sessionStore.pruneLineage(known);
              // ...and #485's unsent prompts. The same rule, and the one with the
              // biggest payload: a draft is whatever the user pasted.
              pruneDrafts(known);
              // and #546's half of the same draft — the NAMES of the files that
              // were attached to it, plus the retained bytes those names refer
              // to. Same key shape, same rule, so the two halves of one draft
              // cannot end up with different lifetimes.
              pruneAttachmentDrafts(known);
              // ...and E11-05's messages from other sessions, waiting in the
              // composer of a card that has since been closed.
              pruneInboxes(known);
              // ...and issue 1609's folded replies, kept per card the same way.
              pruneReplyFolds(known);
            }
            // The same verdict, on the grid this time. Only GRID panels reach
            // here, and that is now guaranteed rather than usual:
            // `prunePopoutGroups` (#494) already took every condemned id out of
            // the layout's popout groups. It matters because `fromJSON` builds
            // grid groups SYNCHRONOUSLY while it opens popout windows on a
            // timer — removing a panel from a popout that has not finished
            // opening strands that window on screen, empty, for ever.
            for (const p of [...api.panels]) if (willBePruned(p.id)) api.removePanel(p);
            // ...and say which of the dropped cards were DISPATCHES (#1417): one
            // that never started before the quit has no record, so it went with
            // the rest, and the session that sent it has no way to know. Read
            // off the layout as it was SAVED (`saved`, not the pruned copy) by
            // the same verdict — so a refused known-cards read, which prunes
            // nothing, reports nothing either. Only the AI's and the sender's
            // names leave here; the layout holds no briefing to leak.
            // Its own try: a failure here is a missing notice, never a "restore
            // failed" that forgets every slot and skips the focus below.
            try {
              const lost = lostDispatches(saved, willBePruned);
              if (lost.length > 0) {
                console.log(`[layout] ${lost.length} dispatched card(s) never started and were dropped`);
                props.onDispatchesLost?.(lost);
              }
            } catch (err) {
              console.warn(`[layout] lost-dispatch report failed: ${errorText(err)}`);
            }
            // land the user exactly where they were (§5.25): refocus the saved
            // card — resume-on-focus then brings that session back first
            const focused = uiGet<string | null>('focusedCardId', null);
            if (focused) api.getPanel(`session-${focused}`)?.focus();
          } catch (err) {
            // Fail-open: unusable layout JSON -> fresh grid, never a crash. But
            // SILENT fail-open was indistinguishable from "the saved layout had
            // nothing in it" — the two look identical from outside, and a restore
            // that throws part-way loses every popout with it. Say so; the
            // renderer console is forwarded into switchboard.log (#165).
            console.error(`[layout] restore failed: ${errorText(err)}`);
            // ...and every remembered slot went with it (#657) — see below.
            sessionStore.forgetSlots();
          }
        } else {
          // NO LAYOUT CAME BACK, so no remembered slot means anything any more
          // (#657). A `slot` or a `home` names a dockview group by an id that
          // is minted per grid — "1", "2", ... — and those ids only mean what
          // they meant last launch because `fromJSON` restores them with the
          // layout. Without it the grid mints from the beginning, and a
          // persisted `groupId: '2'` names whichever group happens to get there
          // first: a stranger's. `homeGroupId` and `placeAt` can both refuse an
          // id that is GONE; neither can see one that is a coincidence, so the
          // records are dropped at the moment they stopped meaning anything
          // instead of being read later and half-trusted. Nothing visible is
          // lost — with no layout there are no slots to go back to.
          sessionStore.forgetSlots();
          // the other projects' arrangements did (issue 2252): not loading them
          // would have the next save write over them
          openWorkspaces(loadWorkspaces(savedSplit, (id) => !isDerivedPanelId(id)));
        }
        for (let i = api.panels.length; i < props.seedPanels; i++) {
          counter.current += 1;
          api.addPanel({
            id: `seed-${counter.current}`,
            component: 'sessionCard',
            title: t('grid.cardTitle', { n: i + 1 }),
          });
        }
        // scripted-check seam: one REAL session without the folder dialog
        const seedFolder = window.switchboard.seedSessionFolder;
        if (seedFolder) {
          await addSessionCard(seedFolder);
        }
        // scripted-check seam: one document viewer without the file dialog
        // (P2-E16-02). AFTER the session above, and that order is the point —
        // the seam grants nothing, so the file is only readable because its
        // folder is now an open session's folder.
        const seedDoc = window.switchboard.seedDocument;
        if (seedDoc) openDocumentPanel(api, seedDoc, props.colorScheme);
        report();
      } catch (err) {
        // the renderer console is forwarded into switchboard.log (#165)
        console.error(`[grid] bring-up failed: ${errorText(err)}`);
      } finally {
        // The grid is up and the restore is finished: layout sweeps may run
        // (E9-07). One 'react' pass now applies a restored mode
        // deterministically, instead of leaving it to whenever the first
        // session refresh lands — 'react' and not 'switch' because the default
        // mode's plan is "every session gets a card", and re-expanding at boot
        // everything the user collapsed before quitting is the opposite of
        // §5.25.
        gridReady = true;
        settlePinnedArea(api);
        settleProjects(api);
        applyLayout(api, 'react');
        showPinnedCards(api);
        startWaking();
        startOffScreenSessions();
      }
    },
    [] // onReady fires exactly once; props.seedPanels is read at that moment
  );

  return (
    <main style={{ flex: 1, display: 'flex', flexDirection: 'column', minInlineSize: 0 }}>
      {/* NO BAR ABOVE THE CARDS (#1163, the owner: "we don't need that bar").
          It used to hold "+ session", which now lives beside "+ group" in
          whichever list of sessions is on screen, and the workspace has the
          height back. What is left is the one thing the bar also carried and
          nothing else does: the reason a session could not be opened. It
          takes a line only while there is something to say. */}
      {error && (
        <div
          data-testid="grid-error"
          role="alert"
          style={{
            padding: 'var(--grid-pad)',
            paddingBlockEnd: 0,
            color: 'var(--status-crashed-ink)',
            fontSize: 11,
          }}
        >
          {error}
        </div>
      )}
      <div style={{ flex: 1, padding: 'var(--grid-pad)' }}>
        {/* what the workspace says when nothing at all is open (#1166). The
            dock draws its watermark exactly then; the context is how that
            component reaches this grid's own "new session". */}
        <EmptyWorkspaceActions.Provider value={emptyWorkspaceActions}>
        <SessionMenuActionsContext.Provider value={sessionMenuActions}>
        <DockviewReact
          components={components}
          defaultTabComponent={IdentityTab}
          watermarkComponent={EmptyWorkspace}
          dndEdges={ROOT_EDGE_DROP}
          onReady={(e: DockviewReadyEvent) => void onReady(e)}
          /* the theme lives on the SHELL, set via api.updateOptions in onReady
             (#84) — a class here never reached the popups */
        />
        </SessionMenuActionsContext.Provider>
        </EmptyWorkspaceActions.Provider>
      </div>
      {/* The naming dialog (#1282). Mounted at the GRID rather than inside a
          card: the folder has been chosen but no card exists yet, so there is
          nothing else for it to hang off. (A popped-out card's own header +
          draws its own, in its own window.) */}
      {naming &&
        inWindowOf(
          naming.into,
          <NameSessionDialog
            // a fresh field per ask: `useState` initialisers do not re-run
            key={`${naming.folder}|${naming.initial}`}
            folder={naming.folder}
            initial={naming.initial}
            check={checkNewSessionTitle}
            onCancel={() => setNaming(null)}
            claudeOptions={offersClaudeOptions()}
            onConfirm={(name, claudeExtraArgs) => {
              setNaming(null);
              addNamedSessionCard(apiRef.current, naming, name, setError, claudeExtraArgs);
            }}
          />
        )}
      {/* The close question for the last session in a worktree (#1728), in
          the window it was asked in. */}
      {closeAsk &&
        inDocument(
          closeAsk.doc,
          <CloseSessionDialog
            // a fresh dialog per ask: what it read belongs to that worktree
            key={`${closeAsk.cardId}|${closeAsk.offer.folder}`}
            title={closeAsk.title}
            offer={closeAsk.offer}
            lost={unreadLost(t, [closeAsk.cardId]).trim()}
            initialRemove={getCloseRemovesWorktree()}
            load={async (live) =>
              (await closeWorktreeRef.current?.load(closeAsk.offer.projectId, closeAsk.offer.folder, live)) ?? {
                check: null,
                dry: null,
              }
            }
            onCancel={() => setCloseAsk(null)}
            onConfirm={({ remove, remember }) => {
              const { cardId, offer, close } = closeAsk;
              setCloseAsk(null);
              if (remember !== null) setCloseRemovesWorktree(remember);
              // asked again NOW: a session started in that worktree while the
              // dialog was up (a popout leaves the main window usable) would
              // otherwise be closed by the removal without being asked about
              const st = sessionStore.getState();
              const still = closeWorktreeOffer(cardId, st.sessions, st.projects);
              close();
              if (remove && still && pathKey(still.folder) === pathKey(offer.folder)) {
                // this card was just closed: the removal waits for it, and
                // does not send it a second close (#1746)
                closeWorktreeRef.current?.remove(offer.projectId, offer.folder, remove.keepBranch, [cardId]);
              }
            }}
          />
        )}
      {/* unsaved text in a tab being closed (E43 step 5), wherever it was asked */}
      <UnsavedChangesHost />
      {/* The bulk closes' question when they leave worktrees empty (#1746),
          in the window it was asked in. */}
      {bulkAsk &&
        inDocument(
          bulkAsk.doc,
          <BulkCloseDialog
            // a fresh dialog per ask: what it read belongs to those worktrees
            key={bulkAsk.seq}
            question={bulkAsk.question}
            offers={bulkAsk.offers}
            load={async (offer, live) =>
              (await closeWorktreeRef.current?.load(offer.projectId, offer.folder, live)) ?? { check: null, dry: null }
            }
            onCancel={() => setBulkAsk(null)}
            onConfirm={(ticked) => {
              const { close } = bulkAsk;
              setBulkAsk(null);
              // asked again NOW, for the dialog's reason: a session started in
              // one of those worktrees meanwhile takes it off the list, so the
              // removal never closes a session nobody was asked about. Read
              // against what was open BEFORE the close, of the cards the close
              // really closed (one gone or pinned meanwhile is not among them).
              const { sessions, projects } = sessionStore.getState();
              const closed = close();
              const still = new Set(
                closeWorktreeOffers(closed, sessions, projects).map((o) => pathKey(o.folder))
              );
              const remove = ticked
                .filter((o) => still.has(pathKey(o.folder)))
                .map((o) => ({ projectId: o.projectId, folder: o.folder }));
              if (remove.length > 0) closeWorktreeRef.current?.removeMany(remove, closed);
            }}
          />
        )}
      {/* §5.15's dispatch gesture (P2-E13-03). Mounted at the GRID for the
          picker's reason above — the card it creates does not exist yet — and so
          that the ⋯ menu and the palette open ONE dialog rather than one per card. */}
      {dispatching && (
        <DispatchDialog
          // KEYED BY THE AUTHOR, so a dialog reopened on a different session is a
          // fresh component rather than one carrying the previous author's typed
          // task: `useState` initialisers do not re-run on a prop change, and the
          // task line is initialised from `options`. Hard to reach through the
          // scrim; a key makes it impossible rather than unlikely.
          key={dispatching.fromId}
          fromName={dispatching.fromName}
          options={dispatching.options}
          {...(dispatching.initialTemplateId === undefined
            ? {}
            : { initialTemplateId: dispatching.initialTemplateId })}
          onCancel={() => setDispatching(null)}
          onPrepare={async (req) => {
            const raw = await window.switchboard.dispatch.prepare({
              from: dispatching.fromId,
              templateId: req.templateId,
              // TRIMMED HERE, ONCE, so main sees what the user meant rather than
              // whatever whitespace the field held.
              //
              // ABSENT STAYS ABSENT, and EMPTY IS FORWARDED AS EMPTY. Three states,
              // not two, and `dispatch-context.ts` acts differently on each: the
              // dialog omits the field entirely for a policy that does not read it
              // (main then reads the transcript), and sends `''` when the user
              // cleared the line (main then says "not known" rather than quietly
              // restoring the `"do it."` they just deleted).
              ...(req.taskStatement === undefined
                ? {}
                : { taskStatement: req.taskStatement.trim() }),
              // Criteria collapse to two states: absent and empty mean the same
              // thing, and the bundle's own sentence ("none were given") is better
              // than an empty heading. The task line is the asymmetric one.
              ...(req.acceptanceCriteria === undefined || req.acceptanceCriteria.trim() === ''
                ? {}
                : { acceptanceCriteria: req.acceptanceCriteria.trim() }),
              // "Run it on" (#1296): absent means the author's own AI.
              ...(req.targetProviderId === undefined ? {} : { targetProviderId: req.targetProviderId }),
            });
            // LAUNDERED (#346/#440). A brokered refusal is a TRUTHY object with no
            // `ok`, so returning it unchecked would show the dialog's failure box
            // with an undefined reason in it — the confident-wrong-answer shape,
            // about our own plumbing. THROWN rather than returned as a refusal,
            // because the dialog's `reasonKey` channel is for things the USER can
            // act on and a capability the broker declined is not one of them: it is
            // a wiring fault, and its sentence belongs in the same place a rejected
            // bridge call's does.
            const answer = answered(raw);
            if (!answer) throw new Error('switchboard declined the dispatch call');
            return answer;
          }}
          onDispatch={(prepared) => {
            setDispatching(null);
            // THE CARD IS MADE THE ORDINARY WAY. `dispatchId` rides the panel
            // exactly as `forkFrom` and `resumeConversationId` do, and the card's
            // own lazy-spawn effect is what turns it into a session — so a
            // dispatched card is a card in every other respect, which is §5.15's
            // "a full peer, not a subagent" expressed as one less code path.
            // ⚠️ THE AUTHOR'S **CARD** ID, RESOLVED HERE AND NOT CARRIED IN
            // `dispatching` (#951). The dialog's whole contract is the author's
            // LIVE session id — that is what `dispatch:prepare` resolves and what
            // `@name` and every query answer against — but §5.15's lineage has to
            // be keyed by card, because a live id churns on every resume and a
            // nesting that vanished the first time either end restarted would not
            // survive the relaunch the done-when asks about.
            //
            // The rail row is the one place that joins the two, which is the same
            // sentence the palette's `dispatchFrom` entry point already carries one
            // screen up. Read at THIS moment rather than at dialog-open: the dialog
            // can sit open, and the card the row names is the card the lineage means.
            const authorCard = sessionStore
              .getState()
              .sessions.find((s) => s.liveId === dispatching.fromId)?.id;
            // ⚠️ CAUGHT, not `void`ed with a `.then` hanging off it (review). The
            // pre-existing `void addSessionCardTo(…)` already had no rejection arm
            // and `addPanel` can throw; adding a `.then` would have made that two
            // unhandled promises on the path that starts a session. P4: our
            // bookkeeping must not cost a card its start, and a failure nobody logs
            // is the one shape that costs it silently.
            void (async () => {
              try {
                const childCard = await addSessionCardTo(apiRef.current, prepared.folder, {
                  into: dispatching.into,
                  dispatchId: prepared.dispatchId,
                  // #1400: the AI, the role and the sender, so the card can still
                  // be refused by name if the app is quit before it ever starts
                  dispatchedAs: dispatchFactsFor(prepared, dispatching),
                  // The role, then whose work it is. Passed as the panel TITLE rather
                  // than derived in main because the connecting word is catalogue text
                  // and main has no `t` (§5.21).
                  title: dispatchedTitle(t, prepared.templateName, dispatching.fromName),
                });
                // FAIL-OPEN ON A MISSING EITHER END (P6): a dispatch whose author
                // card could not be named still gets its session. The cost is one
                // un-nested row, and a card that started is worth more than a
                // connector — which is the same trade `dispatch-ipc.ts` makes about a
                // stale `dispatchId` losing a briefing rather than a start.
                if (childCard && authorCard) sessionStore.setDispatchParent(childCard, authorCard);
              } catch (err) {
                console.error('[dispatch] the card for a prepared dispatch could not be made', err);
              }
            })();
          }}
        />
      )}
    </main>
  );
}
