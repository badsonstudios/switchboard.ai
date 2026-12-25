// Workspace store (P1-E2-04, §5.25/§7): the single persisted picture of the
// workspace — session records (identity, layout slot, provider-native id for
// resume) and window geometry with a display fingerprint. Restore-on-launch
// yields SUSPENDED session records; actual relaunch is resume-on-focus
// (§5.25) — the UI layer (E3) turns a touched suspended card into
// SessionManager.create({...identity}, {resumeSessionId: nativeSessionId}).
//
// Persistence rules: tolerant load (corrupt file -> backed aside under a
// timestamped, write-once name, fresh start — never crash on our own state, and
// never destroy an earlier post-mortem: #349; when that copy FAILS the damaged
// file is the only evidence left, so the first save is held back and tries
// again rather than overwriting it: #352) but never a SILENT one: every repair
// load makes, up to and including throwing the whole file away, writes a warn
// naming what it cost (#344). Atomic save (tmp + rename), which RETRIES on
// failure and — once it has failed enough times in a row to mean something —
// says so on screen rather than only in the log (#207),
// debounced save-soon for churny callers, and a version dispatch on the way in
// (§5.26) — a file from a FUTURE version is shown but never written back.
import { DEFAULT_EDITOR_PREF, editorPrefOf, type EditorPref } from '../editor/editor-launch';
import { errorText } from '../../shared/error-text';
import { clipCodeUnits } from '../../shared/clip-text';
import fs from 'fs';
import path from 'path';
import { Rectangle } from 'electron';
import { LogFields, Logger } from '../log/logger';
import { writeFileDurable } from '../fs/durable-write';
import { SessionIdentity } from '../sessions/session-manager';
import { sanitizeLineage, type ParkedConversation } from '../sessions/lineage';
import { MAX_AI_SWITCHES, isProviderIdShape, isSaneAiSwitchMark, type AiSwitchMark } from '../../shared/ai-switch';
import { ACCENTS, RETIRED_ACCENTS } from '../../shared/accents';
import { GROUP_PALETTE, RETIRED_GROUP_COLORS } from '../../shared/group-palette';
import {
  arrange,
  createProjectGroup as createGroupIn,
  flatten,
  moveItem,
  projectGroupNameOf,
  removeProjectGroup as removeGroupIn,
  sameArrangement,
  sanitizeProjectGroups,
  setProjectGroup as setGroupIn,
  type ProjectArrangement,
  type ProjectGroupRecord,
  type ProjectMoveTarget,
  type ProjectTopRef,
} from '../../shared/project-groups';
import { outOfReserved } from '../../shared/reserved-hue';
import { UntangleChange, untangleDuplicateConversations } from '../sessions/untangle';
// #877: the size is a NAMED value shared with the renderer, so the rail and the
// card header cannot come to disagree about what "full" means.
import {
  DEFAULT_TASK_LABEL_SIZE,
  taskLabelSizeOf,
  type TaskLabelSize,
} from '../../shared/task-label-size';
import {
  HistoryRepairNotice,
  isSaneHistoryRepair,
  MAX_HISTORY_REPAIR_NOTICES,
} from '../../shared/history-repair';
import {
  ArrangementMemories,
  MAX_REMEMBERED_ARRANGEMENTS,
  WindowState,
  clampIntoArrangement,
  isOnAnyDisplay,
  looksLikeBootRescue,
  mergeState,
  rememberArrangement,
  workAreasOfFingerprint,
} from '../window-state';
import type { CliCost } from '../../shared/transcripts';
import { UpdatePrefs } from '../../shared/update';
import { ServiceHealthPrefs } from '../../shared/service-health';
import { DEFAULT_PUSH_PREFS, PushPrefs } from '../../shared/push';
import { WorkspaceSaveState } from '../../shared/workspace';
import { storedExtraArgLines } from '../../shared/claude-extra-args';
import { DEFAULT_SOUND, isSoundId, soundForIndex } from '../../shared/sounds';
import {
  SUPPRESSED_CAP,
  SuppressedEvent,
  clampSuppressed,
  isSaneSuppressedEvent,
} from '../../shared/suppressed';
import { Rule, isSaneRule } from '../events/rules';
import { RoleTemplate, isSaneRoleTemplate } from '../../shared/dispatch';
import { isUsableQuietWindow } from '../../shared/quiet-hours';
import type { AutonomyMode } from '../../shared/sessions';
import { DEFAULT_SESSION_TRANSPORT, type TransportKind } from '../../shared/transport';
import type { NotificationPrefs } from '../../shared/notifications';
import {
  REPEATED_FAILURE_DEFAULTS,
  repeatedFailureSettingsOf,
  type RepeatedFailureSettings,
} from '../../shared/repeated-failure';
import {
  IDLE_NOTE_DEFAULTS,
  idleNoteSettingsOf,
  sanitizeNote,
  type IdleNoteSettings,
  type SessionNote,
} from '../../shared/session-note';
import {
  keptNewsOf,
  startedByOf,
  startedSessionsOnOf,
  type KeptNews,
  type StartedBy,
} from '../../shared/started-sessions';
import {
  PM_SETTINGS_DEFAULTS,
  pmDefaults,
  pmRecordsOf,
  pmSettingsOf,
  type PmRecord,
  type PmSettings,
} from '../../shared/pm';

import { sanitizeWorkPlace } from '../sessions/work-folder';
import {
  cleanRelative,
  isInsideRelative,
  pathKey,
  PROJECT_LIST_MAX,
  SETUP_COMMAND_MAX,
  type ProjectRecord,
} from '../../shared/projects';
import { worktreeOrderOf } from '../../shared/worktree-order';
import {
  MAX_PIN_FOLDER_CHARS,
  MAX_PINNED_FOLDERS,
  MAX_PINS_PER_FOLDER,
  type PinnedConversation,
} from '../../shared/session-history';
import type { RepoMark } from '../../shared/moved-folder';
import { isConversationId } from '../transcripts/paths';
import { samePath } from '../project-key';

/**
 * The settings an engine asked the host to keep with one conversation (#1317):
 * an ACP agent's model and effort, in the engine's own ids. `session/load`
 * resets both to the agent's defaults (measured on Codex), so these are
 * handed back at the next resume of THAT conversation, and only that one.
 */
export interface ConversationSettings {
  /** the native conversation they belong to — a `nativeSessionId` */
  conversation: string;
  model?: string;
  effort?: string;
}

export interface PersistedSession {
  id: string;
  identity: SessionIdentity;
  layoutSlot: number;
  nativeSessionId?: string;
  /**
   * The model and effort chosen for the card's conversation (#1317), kept
   * because an ACP `session/load` forgets them. Tagged with the conversation
   * they belong to, so a card that has moved on to another conversation never
   * applies them there. **Absent: the agent's defaults**, which is what every
   * card written before this field got, and what a Claude card always gets
   * (Claude keeps its own; no `settings` event is ever sent for it).
   *
   * ONE slot, for the head: a resume that falls back to an ancestor in the
   * lineage gets nothing (the tag does not match), which is the agent's
   * defaults. No version bump: an older v4 build saves the head's field
   * through untouched (it drops a parked one, and never updates the slot, so
   * a downgrade can leave an older choice behind — fail-safe either way).
   */
  conversationSettings?: ConversationSettings;
  /**
   * The conversations this card descends from, newest first (#484).
   *
   * A card's id is recorded when the CLI announces one, and the CLI writes no
   * transcript until a real turn happens — so a card whose last session got no
   * prompt points at a file that does not exist. Keeping the ids it was known
   * by before is what lets the next launch fall back to the conversation that
   * IS on disk instead of starting fresh over the top of it. See
   * `sessions/lineage.ts` — that module is the only thing that writes this.
   */
  nativeSessionLineage?: string[];
  /**
   * Conversations this card gave up because another card holds them (#539).
   *
   * Two cards pointing at one conversation is a state #484's repair sweep is
   * fenced against creating but could not undo, so the load unties it: one card
   * keeps the conversation and the others record it here — out of the resume
   * walk, never deleted. See `sessions/untangle.ts` for the policy and
   * `sessions/lineage.ts` for why this is not part of the chain.
   */
  cededNativeIds?: string[];
  /**
   * The conversation this card was in before its last history pick (#1550) —
   * what the history list marks "you were just here" and puts first.
   *
   * NOT part of the chain and never resumed from: the switch let go of that
   * conversation on purpose, so another card may take it, and the list's
   * `claimed` mark still decides whether it can be picked. Only a pointer for
   * the way back, overwritten by the next switch. Narrowed where it is read.
   */
  leftNativeId?: string;
  /**
   * Where the card's agent is working NOW, when that is not `identity.folder`
   * (#1616): Claude's own `EnterWorktree` moved it into a worktree. The
   * Changes, history and diff views and the card's project section follow
   * this; the session still STARTS in `identity.folder` (the CLI puts a
   * resumed session back in its worktree itself, measured). Absent = never
   * moved, or came back. Additive, no version bump; `sessions/work-folder.ts`
   * owns the rules and the sanitizer.
   */
  workFolder?: string;
  /**
   * The folder whose transcript directory holds this card's conversation, when
   * it is not one the card runs in (#1643). See `sessions/work-folder.ts`.
   */
  filedUnder?: string;
  /**
   * Which repository the card's folder was at its last start (issue 2190), so
   * that a new folder picked for it can be told from another project. Read
   * through `repoMarkOf`; absent = not known, and then nothing is asked.
   */
  repoMark?: RepoMark;
  suspendedAt: string;
  /** last-known token totals + model, so usage survives a resume/restart */
  // `thinking` is optional: every workspace.json written before #789 lacks it
  usage?: { input: number; output: number; cacheRead: number; cacheCreate: number; thinking?: number };
  model?: string;
  /**
   * The CLI's own cost figure for this card's last conversation (#787).
   *
   * Persisted for a sharper reason than `usage` is: this number is written
   * ONCE, on the CLI's exit path, and the watcher that read it stops watching
   * immediately afterwards. If it were not stored, the one moment it exists
   * would also be the moment it is lost — the card would fall back to the
   * estimate the instant the app restarted.
   */
  cliCost?: CliCost;
  /** autonomy mode this card runs at (stable across resumes) */
  autonomy?: AutonomyMode;
  /**
   * This card's OWN command-line options for Claude (issue 1651), one option
   * per line, chosen in the new-session dialog. Kept across resumes like
   * `autonomy`. Absent means "follow Settings ▸ AIs ▸ Claude" at each start,
   * and an empty list means "none, whatever the setting says". Read through
   * `storedExtraArgLines` and checked again before any of it reaches an argv.
   */
  claudeExtraArgs?: string[];
  /**
   * Words this card's sessions get in their system prompt, on every start
   * (issue 2145): what a worker session with a start command was told. KEPT,
   * because the CLI must be given the same words each time it is launched, and
   * the job they came from may be over by then.
   */
  standing?: string;
  /**
   * Which transport this card's sessions run on (P2-E18-08b). Stored per CARD,
   * not per live session, so the choice survives a resume the same way autonomy
   * does.
   *
   * **Absent means "this card has never chosen", NOT "chose the PTY"** — so an
   * absent field follows `DEFAULT_SESSION_TRANSPORT` (`main/transport/
   * transport.ts`) at the moment the session starts, whatever that is then.
   * Which is how #381 moved every untouched card to Direct in one line, and how
   * a future change of default would move them again. Cards that predate the
   * setting are exactly this population.
   *
   * It said "absent = `pty`, stream mode ships OPT-IN" until #381 flipped the
   * default; only the default changed, not the meaning of the field. A card
   * with a VALUE here keeps it, Terminal included — that is the promise that
   * makes the default safe to flip, and `sessions:create` is where the two are
   * ordered.
   */
  transport?: TransportKind;
  /** freeform "what is this doing" label, distinct from the folder title */
  taskLabel?: string;
  /**
   * Who set `taskLabel` (P2-E7-06, §5.11): the user typed it, or it was filled
   * from the CLI's own conversation title. `'user'` is sticky for ever;
   * `'auto'` keeps tracking.
   *
   * ABSENT ON EVERY CARD WRITTEN BEFORE THIS FEATURE, and the meaning of that
   * absence matters — those cards may carry a label the user typed under E7-03.
   * `sessions/auto-label.ts` reads it, and treats "absent with text in it" as
   * the user's; nothing here needs a migration because that rule is exact.
   */
  labelSource?: 'auto' | 'user';
  /** persistent-group membership (E12); absent/null = ungrouped */
  groupId?: string;
  /**
   * The notification cue this card rings (P2-E14-05a, §5.9 + §5.11) — a name
   * from `shared/sounds.ts`, never a file path or a recipe.
   *
   * **Absent means "auto", not "silent".** A card with nothing here takes the
   * cue at its position in the workspace (`soundForIndex`), which is what makes
   * two sessions ring differently before anyone configures anything; a card
   * with a value keeps it wherever it moves and whatever is deleted around it.
   * Same shape and same reasoning as `transport` above: stored per CARD, so the
   * choice survives a resume.
   */
  sound?: string;
  /**
   * "Accept messages from other sessions automatically" (P2-E11-05, §5.4).
   *
   * When true, a sibling's `send_to_session` may be SUBMITTED to this card's
   * session without anyone pressing Enter — the one thing §5.4's delivery
   * policy exists to prevent by default. **Absent means off**, and so does any
   * value that is not literally `true`: the reader is `cardAcceptsSiblings`,
   * and a hand-edited `"yes"` must not be the thing that switches a safety
   * gate open. Stored per CARD so a deliberate pipeline survives a resume.
   */
  acceptFromSiblings?: boolean;
  /**
   * The card's sticky note (#1544): one short line saying where the user left
   * off. **Absent means no note**, which is every card written before it.
   * Stored per CARD, so it survives restart and resume; never sent to the AI.
   * No version bump: an older build saves an unknown field through untouched.
   */
  note?: SessionNote;
  /**
   * The automatic WAITING note (#1544 part 4): what this card's AI said it is
   * waiting on when it last stopped, written only through its own
   * `set_waiting_note` and only while the workspace's `waitingNotes` is on.
   * Separate from `note` (the user's sticky note), shown in yellow, and
   * cleared the moment the next prompt is sent. Absent = none.
   */
  waitingNote?: SessionNote;
  /**
   * The idle stretch the automatic note has already had its one look at
   * (#1618): the epoch ms of that stretch's last activity. While the card's
   * last activity is still at or before this, the stretch is spent, whether a
   * note was written, one was already there, or the side call failed. Stored
   * so a deleted automatic note does not come back after a restart. Absent =
   * no stretch spent yet.
   */
  idleNoteStretch?: number;
  /**
   * Who started this session (#1800): set when another session started it
   * through `start_session`, with its one report once it has made it. Absent
   * for every session a person started. Per CARD, so the "started by" chip and
   * the once-only report survive a restart.
   */
  startedBy?: StartedBy;
  /**
   * News about sessions THIS card started whose own cards were closed before
   * the news went in (issue 1865): a report it was never given, or that one
   * stopped without reporting. Kept here so it outlives the worker's card and
   * goes with this one; read by the catch-up when this card's session is next
   * running, and dropped entry by entry once really given. Absent = none.
   */
  keptNews?: KeptNews[];
  /** the PM role (issue 2143); absent = an ordinary session. Its jobs are in `pmRecords`. */
  pm?: true;
  /**
   * The conversations this card has with the AIs it is NOT on (E40 item 11,
   * #1294), keyed by provider id — parked by a switch, put back by switching
   * back. The AI it IS on keeps its conversation in the fields above, exactly as
   * before; see `sessions/ai-switch.ts` for why it is not stored here twice.
   *
   * New in v4. An older build (v3) that opens a v4 file takes the newer-file
   * rule below — read-only, never written back — so it cannot lose these, and
   * its cards still name the AI they are on and that AI's conversation.
   */
  conversations?: Record<string, PersistedParked>;
  /**
   * Every AI switch this card has made, oldest first, bounded
   * (`MAX_AI_SWITCHES`) — the Feed's divider data, persisted so the divider
   * survives a relaunch (#1294; #1295 fills in the briefing fields).
   */
  aiSwitches?: AiSwitchMark[];
}

/**
 * One parked conversation (#1294): the lineage fields, plus the usage numbers
 * the strip showed for it, so switching back shows that conversation's totals
 * rather than the other AI's.
 */
export interface PersistedParked extends ParkedConversation {
  usage?: PersistedSession['usage'];
  model?: string;
  cliCost?: CliCost;
  /** the parked conversation's kept settings (#1317), put back with it */
  conversationSettings?: ConversationSettings;
}

/**
 * A persistent group (E12, DESIGN "Persistent groups as containers"): a
 * durable first-class container — it exists independently of its members and
 * survives being empty. Distinct from emergent repo/folder auto-groups,
 * which are computed and never persisted.
 */
export interface PersistedGroup {
  id: string;
  name: string;
  color: string;
  /** notification scoping consumed by the E14 rules engine; stored now so the record is complete */
  notifyScope?: 'all' | 'important' | 'muted';
}

export interface PersistedWindow extends WindowState {
  displayFingerprint: string;
  /**
   * Where the window sat on each display arrangement we have seen (#864).
   *
   * `bounds`/`displayFingerprint` above are the LAST save, whatever the
   * monitors were doing at the time; this is the per-arrangement memory that
   * survives one of them going to sleep. Optional because every workspace file
   * written before this existed has no such key, and a first launch has nothing
   * to remember.
   */
  arrangements?: ArrangementMemories;
}

// The notification prefs record moved to `shared/notifications.ts` in #618,
// losing the `State` suffix on the way (it was `NotificationPrefsState` here).
// `notifications:getPrefs` returns it verbatim, so the preload held a second
// hand-written copy and nothing compared the two.
//
// Persisted shape and wire shape are the same fields — there is no main-only
// half to add — so this is an import rather than an `extends`, and there is no
// alias either: one record, one name, in both processes. Re-exported because
// every existing importer says `from './workspace/store'`.
export type { NotificationPrefs };

export interface WorkspaceState {
  version: typeof CURRENT_VERSION;
  sessions: PersistedSession[];
  groups: PersistedGroup[];
  window: PersistedWindow | null;
  /** opaque grid-layout JSON owned by the renderer (Dockview serialization) */
  layout: unknown;
  /**
   * A workspace for each project (issue 2252): which one is on screen, and the
   * arrangement of every other one. Opaque and renderer-owned, like `layout`,
   * which holds the arrangement that IS on screen. Null until the renderer has
   * split today's one workspace by project, which it does once.
   */
  workspaces: unknown;
  /** opaque renderer-owned UI state (focus, per-card view tabs, prefs —
   *  §5.25). Lives here, not localStorage: the packaged renderer's loopback
   *  origin changes port per launch, so localStorage resets every run. */
  ui: unknown;
  notifications: NotificationPrefs;
  /**
   * Notification rules (P2-E14-03, §5.9) — `when [event] in [session | any] ->
   * [actions]`. A TOP-LEVEL typed field for the same reason `updates` is one:
   * MAIN is the reader (the engine runs with no renderer involved), and the
   * renderer rewrites the opaque `ui` blob wholesale.
   *
   * Only USER rules live here. The built-ins are synthesized from the
   * notification prefs on every event (`events/rules.ts` → `defaultRules`), so
   * flipping a pref never has to rewrite anyone's data.
   */
  rules: Rule[];
  /**
   * The user's dispatch role templates (P2-E13-01, §5.15).
   *
   * **The three built-ins are NOT in here.** They are code
   * (`shared/dispatch.ts` → `BUILT_IN_TEMPLATES`), for the same reason
   * `defaultRules` is: a built-in synthesized from the build improves for
   * everybody on upgrade, while a built-in copied into everyone's
   * `workspace.json` on first launch improves only for installs created
   * afterwards. Editing a built-in produces a user template here
   * (`copyOfBuiltIn`); the built-in itself has no mutation path, and
   * `isSaneRoleTemplate` refuses a `builtin:` id so nothing can be stored where
   * one would resolve.
   *
   * A top-level TYPED field for the `rules` reason: MAIN is the reader — #948
   * spawns from a template with no renderer involved — and the renderer rewrites
   * the opaque `ui` blob wholesale.
   */
  dispatchTemplates: RoleTemplate[];
  /** auto-trust a folder on session open (picking a folder = trusting it) */
  /**
   * Folder-trust preference — PERSISTED BUT UNREAD since #952.
   *
   * Its only consumer was the `~/.claude.json` pre-write, which ran for PTY
   * spawns alone and went with the transport; the title-bar chip that set it went
   * with it. Kept rather than migrated away because it is one boolean, and
   * §5.3's adapter contract admits a provider whose CLI does draw a trust prompt
   * — at which point this is the preference it reads. `providers/trust.ts` and the
   * `trust` capability are kept for the same reason.
   */
  autoTrust: boolean;
  /**
   * Fill a blank task label from the CLI's own conversation title (P2-E7-06,
   * §5.11). Default ON — it is the feature.
   *
   * The off-switch exists for one concrete reason and it is not squeamishness:
   * the label is derived from what the user asked the agent, and it renders on
   * the card, in the rail and in OS toasts, which is to say it leaves the app
   * window and lands in a screen-share. Turning it off hides every auto label
   * at once and drops toast text back to the session title.
   *
   * A workspace setting beside `autoTrust`, not a notification pref, even though
   * §5.11 files it under §5.9: notification prefs are about notifications, and
   * this governs the card first and the toast second.
   */
  autoLabels: boolean;
  /**
   * AI-written task labels (#758, §5.11) — **ON by default as of #883**.
   *
   * ⚠️ THIS REVERSES #758, DELIBERATELY AND ON THE OWNER'S INSTRUCTION
   * (2026-09-20). That item shipped it opt-in with the argument that a feature
   * spending the user's subscription is one they should switch on themselves —
   * and the owner, having then used it in v0.8.92, asked for the opposite:
   * "AI labels should be on by default unless the user turns them off." He is
   * better placed to weigh that than the note he wrote before trying it, so the
   * default moved and the old reasoning is recorded here rather than deleted.
   *
   * It still SPENDS: a contained `claude -p` over the recent transcript, ~14 s
   * and a few hundred tokens, when a turn ends and the work has moved on. What
   * makes that acceptable as a default is the cadence, not the price — an idle
   * session costs nothing at all, and `sessions/ai-label.ts` is almost entirely
   * about refusing to run.
   *
   * It is a SECOND SOURCE, not a replacement: with both on, the AI label wins
   * because it follows the work; with this off, the CLI's own title still
   * fills a blank label exactly as it does today.
   */
  aiLabels: boolean;
  /**
   * Automatic waiting notes (#1544 part 4). When on, each prompt's hook tells
   * the session's AI to leave a one-line note with `set_waiting_note` if it
   * ends the turn needing something from the user. OFF by default: it changes
   * what the AI is asked to do, and costs a little on every prompt.
   */
  waitingNotes: boolean;
  /**
   * "Write a note when a session has been idle for [60] minutes" (#1618). ON
   * by default (the owner's ask). Global only. When on, a card that sits idle
   * past the threshold with no note gets one written by a separate side call
   * over its transcript; the conversation itself is never prompted.
   */
  idleNotes: IdleNoteSettings;
  /**
   * Keep the computer awake while a session is working (#1670), with its
   * indicator and its one battery warning. ON by default (Dan, 2026-12-14);
   * this one switch turns all of it off.
   */
  keepAwake: boolean;
  /**
   * "Tell me when a session keeps hitting the same failure" (#1668): on, at 8
   * identical failures in a row inside 20 minutes, by default.
   */
  repeatedFailure: RepeatedFailureSettings;
  /**
   * "Suggest my next prompt" (#1635). When on, each new session asks its AI
   * for a suggested next prompt, shown as ghost text in an empty composer. ON
   * by default (Dan's approval). Each suggestion is an extra model request the
   * CLI makes, which the Settings switch says.
   */
  promptSuggestions: boolean;
  /**
   * "Turn Remote Control on for every Claude session" (#1847). When on, each
   * Claude session is made reachable from the user's Claude account the moment
   * it starts, where before it took a click per session (#1782). ON by default
   * (Dan, 2026-12-12: another tool of his reaches sessions only this way).
   */
  remoteControlAuto: boolean;
  /**
   * Settings ▸ AIs ▸ Claude ▸ Extra command-line options (issue 1651): one
   * option per line, appended to every Claude session that has no options of
   * its own. Empty by default. Stored as typed; checked before use.
   */
  claudeExtraArgs: string[];
  /**
   * Whether a session may start other sessions (#1800). On by default. Issue
   * 1922 removed the count it replaced (`maxStartedSessions`, read on load).
   */
  startedSessionsOn: boolean;
  /** Settings > PM sessions (issue 2143); the two texts are files of their own (`pm-texts.ts`). */
  pmSettings: PmSettings;
  /**
   * Each PM session's jobs (issue 2143), by card. Beside the cards and not on
   * them: `listSessions` copies every card on every call, and a job can be long.
   */
  pmRecords: PmRecord[];
  /**
   * Which editor "Open folder in editor" uses (#1608): detected (`auto`), a
   * known one, or a program of the user's own. Kept HERE, in main, because it
   * names a program to run: the window can only change it through
   * `editor:set`, which keeps only a known choice.
   */
  editor: EditorPref;
  /**
   * How much task label is shown (#877) — `full` (3 lines), `medium` (2) or
   * `compact` (1, which is exactly the pre-#877 behaviour).
   *
   * A NAMED SIZE rather than a line count, so the rail and the card header
   * cannot come to mean different things by it; `shared/task-label-size.ts`
   * owns the mapping and the reasoning.
   */
  taskLabelSize: TaskLabelSize;
  /**
   * §5.5 Level 3 — fork adoption, EXPERIMENTAL and OFF BY DEFAULT (P2-E11-12).
   *
   * One of the two prefs in this file whose default is `false` (`perfCapture`
   * is the other), and the reason is the one §5.5 gives: Level 3 leans on CLI
   * behaviour that no documentation promises. It is measured (`spike/findings/e11-801-fork-adoption.md`, claude
   * 2.1.272) rather than guessed, but "measured against one version" is exactly
   * the drift class DESIGN §5.2 describes, and an off switch is what makes that
   * honest instead of optimistic.
   *
   * OFF MEANS THE SURFACE IS ABSENT, NOT DISABLED — the done-when, and the
   * right call for an experiment: a greyed control advertises a feature the
   * user cannot evaluate and invites a support question we would answer with
   * "yes, but not really".
   */
  experimentalFork: boolean;
  /**
   * Detailed performance capture — E21's tier 2, OFF BY DEFAULT (P2-E21-01).
   *
   * A top-level TYPED field rather than a key in the opaque `ui` blob because
   * MAIN is a reader: main owns the capture file, and it has to know at boot
   * whether to open one at all. The renderer rewrites `ui` wholesale, which
   * would clobber that.
   *
   * OFF MEANS THE INSTRUMENTATION IS ABSENT, NOT SKIPPED — the done-when, and
   * the whole point. This tier measures the keystroke path, so a build that
   * merely branches per keystroke would be measuring itself. Off, the tier-2
   * module is never imported, no listener is attached and no prototype is
   * patched; `perf-detail.ts` is the enforcement and its test is the proof.
   */
  perfCapture: boolean;
  /**
   * Update-check preferences (P2-E19-03). A top-level TYPED field rather than
   * a key in the opaque `ui` blob, because MAIN is the reader: the daily timer
   * and the skip decision run with no renderer involved, and the renderer
   * rewrites `ui` wholesale — which would clobber a `lastCheck` main had just
   * written.
   */
  updates: UpdatePrefs;
  /**
   * Provider service-health polling (P2-E14-07). A typed top-level field for
   * the `updates` reason: MAIN is the reader — the poll timer runs with no
   * renderer involved, and the renderer rewrites `ui` wholesale.
   */
  health: ServiceHealthPrefs;
  /**
   * Phone push + webhook (P2-E14-06, §5.9). A typed top-level field, for the
   * `health` and `updates` reason: MAIN is the reader — the rules engine
   * synthesizes the default rules from these switches with no renderer
   * involved.
   *
   * **The non-secret half only.** The ntfy topic, the Pushover keys and the
   * webhook URL are credentials and live in the OS credential store
   * (`main/secrets/store.ts`, §5.29) — this field holds two booleans, a service
   * name and an optional self-hosted server address, and there is a test that
   * writes a credential and then asserts the workspace file does not contain
   * it.
   */
  push: PushPrefs;
  /**
   * Attention events quiet hours held back (P2-E14-05b, §5.9) — the input to
   * the missed-events digest (#483).
   *
   * **Persisted, and that is the point.** Quiet hours run overnight; the app
   * gets closed, the machine gets rebooted. A held list that lived in memory
   * would be empty exactly when the digest is supposed to have something to
   * say. Bounded at `SUPPRESSED_CAP`, oldest dropped first, so leaving quiet
   * hours on for a month cannot grow this file without limit.
   *
   * A top-level TYPED field for the `rules` reason: main is the writer, with no
   * renderer involved, and the renderer rewrites the opaque `ui` blob wholesale.
   */
  suppressed: SuppressedEvent[];
  /**
   * History repairs the user has not acknowledged yet (#539) — a card the sweep
   * reattached, or one that gave a duplicated conversation up.
   *
   * **Persisted, and that is the point.** Both repairs happen exactly once and
   * then the state that produced them is gone, so nothing would ever re-announce
   * them. Held in memory they would be lost the first time the user worked a
   * session and quit without opening the events drawer — leaving the app having
   * silently rewritten which conversation a card is in, which is the state the
   * notice exists to make impossible. Bounded at
   * `MAX_HISTORY_REPAIR_NOTICES`; a dismissal is what removes one.
   *
   * A top-level TYPED field for the `suppressed` reason: MAIN is the writer,
   * with no renderer involved, and the renderer rewrites the opaque `ui` blob
   * wholesale.
   */
  historyRepairs: HistoryRepairNotice[];
  /**
   * Projects (E42, #1637): one record per repo the user opened as a project.
   * The ORDER of this list is the order the rail draws them in.
   *
   * Additive and optional on disk, so no schema bump: a file written before
   * this has no key and loads as no projects, and an older build reading a
   * newer file simply ignores the key (it rewrites the file without it, which
   * loses the projects but nothing else; P6). Session membership is derived
   * from folders, never stored here, so losing this list costs only the cards.
   */
  projects: ProjectRecord[];
  /**
   * Project groups (#1801): several projects under one heading that folds.
   * The order of the Projects block is still the order of `projects` above; a
   * group's projects sit together in it (`shared/project-groups.ts`). Absent
   * in every file written before this: no groups. An older build rewrites the
   * file without the key, which loses the groups and nothing else.
   */
  projectGroups: ProjectGroupRecord[];
  /**
   * The app-wide project settings (#1506): where new worktrees go when a
   * project does not say. Unset = `~/switchboard-worktrees`. Additive.
   */
  projectDefaults: { worktreeRoot?: string };
  /**
   * Conversations the user pinned in History (issue 1657), per folder: the
   * conversation id and when it was pinned. Nothing else, and never the
   * transcript: a pin is the app's own note about a conversation the CLI
   * owns.
   *
   * A top-level TYPED field for the `historyRepairs` reason: MAIN reads it
   * (`transcripts:history` marks the rows) and the renderer rewrites the opaque
   * `ui` blob wholesale. Additive, like `projects`: an older file has no key
   * and loads as no pins. Ordered least recently pinned-in first, so the
   * folder cap drops the stalest folder.
   */
  pinnedConversations: PinnedFolder[];
}

/** One folder's pins (issue 1657). `folder` is spelled as it was first pinned. */
export interface PinnedFolder {
  folder: string;
  pins: PinnedConversation[];
}

/** The schema version this build writes. Bump it and add a MIGRATIONS entry. */
export const CURRENT_VERSION = 4;

/**
 * Version dispatch (P2-E15-13, §5.26, AR-P2-9).
 *
 * Keyed by the version found IN THE FILE; each entry lifts that shape **all the
 * way to the current one** — entries are not chained. The field-by-field
 * sanitization in `load()` then runs unchanged: the migration decides *what the
 * fields mean*, the sanitizer decides *whether they are usable*. That
 * belt-and-braces split is deliberate — a migration can be wrong about a
 * hand-edited file, the sanitizer never is.
 *
 * **The rule when you add v3:** bump `CURRENT_VERSION`, add `3: (raw) => raw`
 * as the new identity, and rewrite `1:` and `2:` to lift a file of that version
 * *directly* to v3 — every version below `CURRENT_VERSION` keeps an entry, and
 * each is rewritten (not composed) on the next bump. Nothing outside this table
 * moves.
 */
type Migration = (raw: Record<string, unknown>) => Record<string, unknown>;

/**
 * v1 -> v2 (#873): the Terminal tab and the ⋯ transport switch are gone, so a
 * card still carrying `transport: 'pty'` would spawn a CLI with no surface
 * anywhere in the app that could show it — running where nobody can see it.
 *
 * The stored choice is CLEARED rather than rewritten to `'stream'`. Absent
 * means "never chose", which is exactly what is true once the control that did
 * the choosing is gone; it leaves the card following `DEFAULT_SESSION_TRANSPORT`
 * (Direct) AND still honouring a `SWITCHBOARD_TRANSPORT` override. Pinning
 * `'stream'` would instead dead-end the one route PTY has left, which E18-16
 * requires to keep working while Direct mode is under test.
 *
 * Pure and silent on purpose: `load()` counts what this changed and reports it,
 * because `fileNotes` is this file's one reporting channel.
 */
/**
 * v2 -> v3 (#952): the PTY transport is DELETED, not merely unreachable.
 *
 * ⚠️ WHY A SECOND MIGRATION FOR THE SAME FIELD. `dropPtyTransport` ran for v1
 * files only, and a v2 file could still be carrying `transport: 'pty'` — the
 * store's own note records that a developer running `SWITCHBOARD_TRANSPORT=pty`
 * re-persisted it on every spawn, and `sessions:create`'s `upsert({ ...prior })`
 * then carried it forward for ever.
 *
 * That was harmless while the PTY existed. It is not harmless now: the card's
 * stored kind is what `sessions:create` asks the adapter for, so such a card
 * would refuse every dispatch, publish a transport the type says cannot exist,
 * and — before the fake adapter was hardened in the same item — be handed a bare
 * shell over the stream protocol.
 *
 * Written as "drop anything that is not the one kind we implement" rather than
 * "drop `'pty'`", because the hazard is an UNHOSTABLE value, and the next one
 * will not be spelled `pty`.
 */
function dropUnknownTransport(raw: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(raw.sessions)) return raw;
  const sessions = raw.sessions as unknown[];
  let lifted = false;
  const next = sessions.map((v): unknown => {
    if (!v || typeof v !== 'object') return v;
    const rec = v as Record<string, unknown>;
    if (rec.transport === undefined || rec.transport === DEFAULT_SESSION_TRANSPORT) return v;
    lifted = true;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { transport: _removed, ...rest } = rec;
    return rest;
  });
  return lifted ? { ...raw, sessions: next } : raw;
}

function dropPtyTransport(raw: Record<string, unknown>): Record<string, unknown> {
  if (!Array.isArray(raw.sessions)) return raw;
  // `unknown[]`, not the `any[]` the guard leaves behind: every entry here came
  // off a hand-editable file, and the sanitizer downstream is what decides
  // whether any of it is usable. Typing the callback's return keeps that
  // honesty instead of laundering the file's contents into `any`.
  const sessions = raw.sessions as unknown[];
  let lifted = false;
  const next = sessions.map((s): unknown => {
    if (!s || typeof s !== 'object') return s;
    const rec = s as Record<string, unknown>;
    if (rec.transport !== 'pty') return s;
    lifted = true;
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { transport: _removed, ...rest } = rec;
    return rest;
  });
  return lifted ? { ...raw, sessions: next } : raw;
}

/**
 * v3 -> v4 (E40 item 11, #1294): a card can hold one conversation PER AI.
 *
 * ⚠️ AN IDENTITY ON PURPOSE, and the reason is the shape, not laziness. The AI a
 * card is on keeps its conversation in the head fields every build already
 * reads (`identity.providerId`, `nativeSessionId`, its lineage), and only the
 * AIs it is NOT on go in the new `conversations` map. A v3 card is therefore
 * already a valid v4 card that has never switched: one AI, its conversation in
 * the head, nothing parked. Copying the head into `conversations` as well would
 * give one conversation two copies that the lineage writer updates one of.
 *
 * What v4 buys is the OTHER direction: a v3 build that opens a v4 file takes
 * the newer-file rule in `load()` — read-only, never written back — so it
 * cannot save over the parked conversations it does not know about. Its cards
 * still load with their `providerId` and `nativeSessionId` intact (unknown
 * fields ride through `keepSane`), so it shows the user the AI each card is on.
 */
function liftToPerAiConversations(raw: Record<string, unknown>): Record<string, unknown> {
  return raw;
}

const MIGRATIONS: Record<number, Migration | undefined> = {
  // Each entry lifts its version ALL THE WAY to the current one — they are not
  // chained. v1 needs both passes: #873's `'pty'` clear, then #952's sweep of
  // anything else this host cannot spawn. Composed here rather than made one
  // function so each keeps its own reason.
  1: (raw) => liftToPerAiConversations(dropUnknownTransport(dropPtyTransport(raw))),
  // v2 -> v4: the transport kind is gone (#952), then the per-AI lift (#1294)
  2: (raw) => liftToPerAiConversations(dropUnknownTransport(raw)),
  3: liftToPerAiConversations, // v3 -> v4 (#1294): see above — no card changes
  4: (raw) => raw, // identity: v4 IS the current shape
};

/** No entry for this version (a future file, or a table gap): read it as-is. */
const passthrough: Migration = (raw) => raw;

/**
 * The file's declared version, normalized.
 *
 * Absent and `0` mean **v1** — that is what a file predating the field is. A
 * numeric STRING is coerced (`"2"` is a v2 file with a sloppy writer, and the
 * expensive mistake would be to call it v1 and overwrite it). Anything else
 * that cannot be a version — `null`, `"abc"`, an object — falls back to v1,
 * where the tolerant field-by-field reader can still make something of it.
 * Only a well-formed number ABOVE `CURRENT_VERSION` counts as "from the future".
 */
function detectVersion(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
}

const EMPTY: WorkspaceState = {
  version: CURRENT_VERSION,
  sessions: [],
  groups: [],
  window: null,
  layout: null,
  workspaces: null,
  ui: null,
  // Every boolean pref spelled out, not left absent: `sanitizeNotifications`
  // fills each one in on load, so an EMPTY that omitted them would fail the
  // "quit -> relaunch reproduces exactly" round-trip on the first launch.
  notifications: { enabled: true, osToasts: false, sounds: false, speak: false, needsYouSound: true },
  rules: [],
  // Empty is the correct FIRST LAUNCH state, not a missing default: the three
  // §5.15 built-ins are code, so a fresh install already has them (#946).
  dispatchTemplates: [],
  autoTrust: true,
  autoLabels: true,
  // ON as of #883 (owner, 2026-09-20), reversing #758's opt-in. See the field's
  // note for why he changed it after using it.
  aiLabels: true,
  // #1544 part 4: off until the owner turns it on
  waitingNotes: false,
  // #1618: on, at an hour
  idleNotes: { ...IDLE_NOTE_DEFAULTS },
  // #1670: on
  keepAwake: true,
  // #1668: on, at 8
  repeatedFailure: { ...REPEATED_FAILURE_DEFAULTS },
  // #1635: on, as the VS Code extension has it
  promptSuggestions: true,
  remoteControlAuto: true,
  // issue 1651: none
  claudeExtraArgs: [],
  startedSessionsOn: true,
  pmSettings: PM_SETTINGS_DEFAULTS,
  pmRecords: [],
  // #1608: whatever editor is installed
  editor: { ...DEFAULT_EDITOR_PREF },
  // #877: the owner asked for the space filled by default, with smaller sizes
  // available for anyone who wants the rail dense instead.
  taskLabelSize: DEFAULT_TASK_LABEL_SIZE,
  // the two default-OFF prefs — an experiment leaning on undocumented CLI
  // behaviour may not arrive switched on, and neither may instrumentation that
  // costs something to run.
  experimentalFork: false,
  perfCapture: false,
  updates: { autoCheck: true },
  health: { poll: true },
  push: { ...DEFAULT_PUSH_PREFS },
  suppressed: [],
  historyRepairs: [],
  projects: [],
  projectGroups: [],
  projectDefaults: {},
  pinnedConversations: [],
};

/** Stable identity for a display arrangement (§7). */
export function displayFingerprint(workAreas: Rectangle[]): string {
  return workAreas
    .map((a) => `${a.x},${a.y},${a.width},${a.height}`)
    .sort()
    .join('|');
}

/** Where the last good copy of a workspace file is kept (#1410). */
export function backupPathOf(file: string): string {
  return `${file}.bak`;
}

/**
 * The workspace file as it was before each project got a workspace of its own
 * (issue 2252): `workspace.before-projects.json`. Written once and never again,
 * unlike the `.bak` beside it, which every save replaces.
 */
export function beforeProjectsPathOf(file: string): string {
  return `${file.replace(/\.json$/, '')}.before-projects.json`;
}

/** A fresh empty state — never the shared `EMPTY`, whose arrays are mutable. */
function emptyState(): WorkspaceState {
  return {
    ...EMPTY,
    sessions: [],
    groups: [],
    rules: [],
    dispatchTemplates: [],
    suppressed: [],
    historyRepairs: [],
    projects: [],
    projectGroups: [],
    projectDefaults: {},
    pinnedConversations: [],
    pmSettings: pmDefaults(),
    pmRecords: [],
    notifications: { ...EMPTY.notifications },
    updates: { ...EMPTY.updates },
    health: { ...EMPTY.health },
    push: { ...EMPTY.push },
  };
}

export class WorkspaceStore {
  private state: WorkspaceState = emptyState();
  private saveTimer: NodeJS.Timeout | null = null;
  private readOnly = false;
  /** what the last `load()` untied (#539) — empty on every ordinary launch */
  private untangleChanges: UntangleChange[] = [];
  /**
   * The damaged workspace file this load could NOT set aside, kept so the first
   * save does not destroy the only copy of it (#352). Null on every normal run
   * — and null again the moment the copy lands or is given up on.
   */
  private unsavedPostMortem: PendingPostMortem | null = null;
  /**
   * The last workspace bytes this run KNOWS are good — what `load()` read
   * cleanly, then each body a save wrote. The next save keeps it as the backup
   * (#1410). Null until something good has been seen: a run that started empty
   * has nothing worth backing up yet.
   */
  private backupBody: string | null = null;
  /** what the backup file holds, as far as this run wrote it — skips rewriting it */
  private backupWritten: string | null = null;
  /** a failed backup write is said once per run, not once per save */
  private backupWarned = false;
  /** consecutive `save()` attempts that threw; zero the moment one works */
  private saveFailures = 0;
  /** the streak has gone on long enough to be worth a banner (#207) */
  private saveFailing = false;
  /** how long the next retry waits — doubles per failure, capped */
  private saveRetryMs = 0;

  /**
   * @param onSaveState called whenever the answer to "can this workspace still
   * be saved?" CHANGES (#207) — main forwards it to the renderer, which puts a
   * notice on screen. Never called for a one-off failure, and never called at
   * all on a run where saving works. Optional: the store is fully functional
   * without a listener, and a listener that throws is swallowed (P6).
   */
  constructor(
    private readonly file: string,
    private readonly log?: Logger,
    private readonly onSaveState?: (state: WorkspaceSaveState) => void
  ) {}

  load(): WorkspaceState {
    this.readOnly = false;
    this.untangleChanges = [];
    // Both of these describe the file THIS load found; a re-load starts from
    // neither of them.
    this.unsavedPostMortem = null;
    // …and so does the save health: whatever the last file's writes were doing
    // says nothing about this one's. The timer goes with it — a retry armed
    // against the file we are replacing would fire against the new one, which
    // is harmless today (one `load()` per process) and is exactly the sort of
    // thing that stops being harmless quietly.
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.clearSaveFailures();
    // Everything this load has to say, COLLECTED rather than logged where it is
    // found (#344) and emitted at the bottom. A warn raised inside the `try`
    // below would, if the logger ever threw, land in the corrupt-file `catch` —
    // a diagnostic that destroys the workspace it was diagnosing, which
    // fail-open (P6) says must not be possible.
    //
    // Two lists, because that `catch` treats them differently: what is true of
    // the FILE stands whatever happens next, while a repair describes the state
    // being built — and the catch throws that state away.
    const fileNotes: LoadNote[] = [];
    const repairNotes: LoadNote[] = [];
    /**
     * Note a repair. Silent while READ-ONLY: a file from the future is not
     * damaged, this build just cannot read all of it, nothing is written back,
     * and the read-only line already says so — "those cards do not come back"
     * would be a lie about a file that still has them.
     */
    const note = (msg: string, fields?: LogFields): void => {
      if (!this.readOnly) repairNotes.push({ msg, fields });
    };
    // Held outside the try so the catch can keep what was read: if the copy
    // below fails, these bytes are the only post-mortem left anywhere (#352).
    // Null when the READ is what failed — then there is nothing to hold.
    let rawBytes: Buffer | null = null;
    // the backup stands behind the main file again only once this load says so
    this.backupBody = null;
    this.backupWritten = null;
    let restored = false;
    try {
      rawBytes = fs.readFileSync(this.file);
      this.state = this.parseWorkspace(rawBytes, fileNotes, note);
      // Known good: these are the bytes the next save keeps as the backup (#1410).
      this.backupBody = rawBytes.toString('utf8');
    } catch (err) {
      // corrupt/missing: back the corpse aside (post-mortem material), then try
      // the last good backup, and only start fresh when that fails too (#1410)
      //
      // This used to be `void err;` — the reason, the fact, and the set-aside
      // path all thrown away (#344). It is the loudest thing this store can do
      // to a user (every card, group and pane gone, a workspace that looks
      // factory-fresh) and it was the only failure here with nothing written
      // anywhere. Nothing is surfaced in the UI yet — that posture question is
      // #207's — so the log line is the whole diagnosis.
      //
      // THE BACKUP (#1410). On 2026-10-21 a video-driver crash left this file as
      // 28,581 zero bytes, and starting fresh cost the owner every session,
      // group and setting he had. The save now flushes before it renames, which
      // closes that hole; the backup is for the next one nobody has thought of
      // (a drive that acknowledges a flush it never made, a sector gone bad).
      // It is read by exactly the same reader as the main file, so a restored
      // workspace gets every repair a normal load does.
      repairNotes.length = 0; // they described a state this catch just binned
      this.untangleChanges = []; // …and so did these (#539)
      const present = fs.existsSync(this.file);
      const aside = present ? this.setAsideCorruptFile(rawBytes) : {};
      const why = {
        // the stack, not just the message: this catch is also the net for a
        // sanitizer that chokes on a hand-edited file, and there the frame
        // IS the diagnosis (a JSON syntax error reads the same either way)
        error: err instanceof Error && err.stack ? err.stack : errorText(err),
        ...aside,
      };
      // READ-ONLY DESCRIBES THE FILE ACTUALLY LOADED. A newer-version main file
      // that choked says nothing about the backup, so the backup is read from a
      // clean slate (and sets the flag itself if it is from the future too). If
      // the backup fails as well, the main file's answer is put back — staying
      // read-only is the safe half of that failure, as it was before #1410 —
      // and a flag the failed backup raised does not outlive its notes.
      const mainReadOnly = this.readOnly;
      this.readOnly = false;
      const backup = this.readBackup(note);
      if (!backup.state) this.readOnly = mainReadOnly;
      if (backup.state) {
        this.state = backup.state;
        restored = true;
        fileNotes.push(
          {
            msg: present
              ? 'workspace file could not be read — restored the sessions, groups and settings from the last good backup'
              : 'workspace file was missing — restored the sessions, groups and settings from the last good backup',
            fields: { ...(present ? why : {}), backup: backup.file, backupSavedAt: backup.savedAt },
          },
          ...backup.notes
        );
      } else {
        repairNotes.length = 0; // the backup's own repairs, for a state not kept
        this.untangleChanges = [];
        if (present)
          fileNotes.push({
            msg: 'workspace file could not be read — starting with an empty workspace; the sessions, groups and layout it held are not restored',
            fields: { ...why, ...(backup.error ? { backup: backup.file, backupError: backup.error } : {}) },
          });
        // A file that is simply ABSENT, with no backup either, is first launch,
        // not a fault: no warn.
        this.state = emptyState();
      }
    }
    // Out here, not where each note was made: a throw INSIDE the try above
    // would have been read as a corrupt file. (`warn` itself cannot throw.)
    for (const n of [...fileNotes, ...repairNotes]) this.warn(n.msg, n.fields);
    // A cede that only ever lived in memory would be undone by the next launch,
    // and the notice the user just read would be a lie. Scheduled rather than
    // written straight through, so it joins whatever else the first seconds of
    // the run change — and `saveSoon` is a no-op while read-only, which is the
    // same guard the untangle itself is behind.
    if (this.untangleChanges.length > 0) this.saveSoon();
    // A restored workspace is written back at once, so the main file is
    // whole again before anything else can go wrong (#1410).
    if (restored) this.saveSoon();
    this.keepBeforeProjects();
    return this.snapshot();
  }

  /**
   * Keep a copy of the file from before the one workspace is split by project
   * (issue 2252). Here and not when the split is saved: the renderer writes
   * other things first, and the copy has to be of what the user had.
   */
  private keepBeforeProjects(): void {
    const { workspaces, layout } = this.state;
    if (this.readOnly || this.backupBody === null || workspaces !== null || layout === null) return;
    const file = beforeProjectsPathOf(this.file);
    try {
      if (fs.existsSync(file)) return;
      writeFileDurable(file, `${file}.tmp`, this.backupBody);
    } catch (err) {
      // fail-open: the split loses nothing by itself, it only moves cards
      this.warn('could not keep a copy of the workspace from before it was split by project', {
        file,
        error: errorText(err),
      });
    }
  }

  /**
   * Turn the bytes of a workspace file into a state, or throw — the one reader
   * both the main file and its backup go through (#1410). Notes about the
   * FILE go in `fileNotes`, repairs to the state through `note`; the caller
   * decides which survive.
   */
  private parseWorkspace(
    rawBytes: Buffer,
    fileNotes: LoadNote[],
    note: (msg: string, fields?: LogFields) => void
  ): WorkspaceState {
    const parsed: unknown = JSON.parse(rawBytes.toString('utf8'));
    // `null`, a bare number, an array: valid JSON, not a workspace. Throwing
    // here keeps the pre-existing corrupt-file path (back the corpse aside,
    // start fresh) — reading fields off it would just yield a silent empty
    // workspace and lose the post-mortem material.
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('workspace file is not a JSON object');
    }
    const obj = parsed as Record<string, unknown>;
    const fileVersion = detectVersion(obj.version);
    if (fileVersion > CURRENT_VERSION) {
      // Written by a NEWER switchboard.ai. Fail-open says boot anyway, so we
      // read what we recognize — but saving would rewrite their file at THIS
      // build's version (v2 today) and destroy whatever it cannot see. So:
      // display it, never write it.
      this.readOnly = true;
      fileNotes.push({
        msg: 'workspace file was written by a newer version of switchboard.ai — loading it read-only; changes made this run will NOT be saved',
        fields: { fileVersion, supportedVersion: CURRENT_VERSION },
      });
    }
    // Unknown future versions have no migration; fall through to the current
    // reader and let the sanitizer keep whatever still makes sense. (Nothing
    // below is reset in the `catch` on purpose: if the sanitizer ever chokes
    // on a future file, staying read-only is the safe half of the failure.)
    // #873: one line when the lift actually moved cards off the removed
    // Terminal transport — and SILENCE otherwise.
    //
    // Measured as a DIFFERENCE across the dispatch rather than as a count of
    // what went in. The first version counted `obj.sessions` before the table
    // ran, which made the note a claim about the input instead of about the
    // migration, and it was wrong in three ways that all reach real users:
    // a v2 file with a hand-edited `'pty'` kept the PTY while being told it
    // had moved; a file from the FUTURE is `passthrough` + read-only, so the
    // line contradicted the "will NOT be saved" note pushed just above it;
    // and a developer running `SWITCHBOARD_TRANSPORT=pty` re-persists `'pty'`
    // on every spawn, so the line would have fired on every launch, for ever,
    // about a card that never moved.
    //
    // A difference cannot say any of those: the identity entries and
    // `passthrough` leave the count untouched, so it is zero exactly when
    // nothing happened. `fileNotes` rather than `note()` because this must be
    // audible on a file that loaded read-only too — though by construction it
    // no longer fires on one.
    // WIDENED BY #952 from "counts `'pty'`" to "counts a kind this host cannot
    // spawn". The difference is still what makes the note honest, and the
    // widening is what makes it keep working: v2 files can carry `'pty'`, and
    // the next unhostable value will not be spelled `pty` either.
    const countUnhostable = (v: unknown): number =>
      Array.isArray(v)
        ? v.filter((x) => {
            if (!x || typeof x !== 'object') return false;
            const t = (x as Record<string, unknown>).transport;
            return t !== undefined && t !== DEFAULT_SESSION_TRANSPORT;
          }).length
        : 0;
    const unhostableBefore = countUnhostable(obj.sessions);
    const migrated = (MIGRATIONS[fileVersion] ?? passthrough)(obj);
    const raw = migrated as Partial<WorkspaceState>;
    const lifted = unhostableBefore - countUnhostable(migrated.sessions);
    if (lifted > 0) {
      fileNotes.push({
        msg: 'sessions were moved off the removed Terminal transport and now follow the Direct default (#873, #952)',
        fields: { sessions: lifted },
      });
    }
    // YELLOW AND ORANGE MEAN "A SESSION NEEDS YOU" (#1165). Groups and
    // sessions are saved with their colour, so a workspace from before the
    // rule carries colours no palette offers any more. They are moved here,
    // once, as the file is read: a retired colour to its named successor,
    // anything else in the reserved family to the nearest allowed colour.
    // Idempotent (a colour that is not reserved comes back as the same
    // string), so it costs one pass and changes nothing on every launch
    // after the first. Not `note`d: it is the app changing its own palette,
    // not a damaged file, and a warning on every upgraded workspace would be
    // noise about nothing the user did.
    const accentValues = ACCENTS.map((a) => a.value);
    const groups = keepSane(raw.groups, isSaneGroup, 'group', note).map((g0) => {
      const moved = outOfReserved(g0.color, GROUP_PALETTE, RETIRED_GROUP_COLORS);
      const g = moved === g0.color ? g0 : { ...g0, color: moved };
      const repaired = repairGroupName(g);
      // identity compare: the repair hands BACK the same object when the
      // name was fine, so a new one means it stepped in
      if (repaired !== g)
        note('a group in the workspace file had a blank name — using a placeholder', {
          groupId: g.id,
          name: PLACEHOLDER_GROUP_NAME,
        });
      return repaired;
    });
    const groupIds = new Set(groups.map((g) => g.id));
    // a dangling groupId (group gone, e.g. hand-edited file) degrades to ungrouped
    const orphaned: string[] = [];
    const loaded = keepSane(raw.sessions, isSaneSession, 'session', note).map((s0) => {
      // the session's own colour, off the reserved family (see the groups above)
      const accent = s0.identity.accentColor;
      const movedAccent =
        typeof accent === 'string' ? outOfReserved(accent, accentValues, RETIRED_ACCENTS) : accent;
      const s =
        movedAccent === accent
          ? s0
          : { ...s0, identity: { ...s0.identity, accentColor: movedAccent } };
      // Normalized on the way IN, once, so nothing downstream has to defend
      // against a hand-edited chain (#484). Silent rather than `note`d: an
      // absent or ragged lineage is the NORMAL state of every card written
      // before the field existed, and warning about it would fire on every
      // launch for months. `cededNativeIds` (#539) is the same list of ids in
      // a different role, so it gets the same sanitizer.
      const withLineage =
        s.nativeSessionLineage === undefined && s.cededNativeIds === undefined
          ? s
          : {
              ...s,
              nativeSessionLineage: sanitizeLineage(s.nativeSessionLineage),
              cededNativeIds: sanitizeLineage(s.cededNativeIds),
            };
      // The per-AI half (#1294), normalized the same way and for the same
      // reason: every resume after a switch back reads it. Silent, like the
      // lineage — absence is the normal state of every card that never
      // switched, and a ragged entry is dropped rather than warned about.
      const withAis =
        withLineage.conversations === undefined && withLineage.aiSwitches === undefined
          ? withLineage
          : {
              ...withLineage,
              conversations: sanitizeParked(withLineage.conversations, withLineage.identity.providerId),
              aiSwitches: sanitizeAiSwitches(withLineage.aiSwitches),
            };
      // Kept settings (#1317): named fields only, or none. Absent is the
      // normal state of every card written before them, so silent.
      const withSettings =
        withAis.conversationSettings === undefined
          ? withAis
          : { ...withAis, conversationSettings: sanitizeConversationSettings(withAis.conversationSettings) };
      // The sticky note (#1544): a hand-edited one is cleaned or dropped, so the
      // card never shows text the setter would have refused. Silent: absence is
      // the normal state.
      const withSticky =
        withSettings.note === undefined ? withSettings : { ...withSettings, note: sanitizeNote(withSettings.note) };
      const withNote =
        withSticky.waitingNote === undefined
          ? withSticky
          : { ...withSticky, waitingNote: sanitizeNote(withSticky.waitingNote) };
      // Where the agent works, and where its conversation is filed (#1616,
      // #1643): a ragged or start-folder value is dropped, silently — absence
      // is the normal state of every card.
      // Who started it (#1800): a ragged link is dropped, silently.
      const withStarter =
        withNote.startedBy === undefined ? withNote : dropUndefinedStarter(withNote);
      // ...and what it keeps for the sessions it started (issue 1865): ragged
      // entries dropped, the list capped, an empty one removed. Silent.
      const withKept = withStarter.keptNews === undefined ? withStarter : withKeptNews(withStarter);
      // the PM role (issue 2143): only a literal `true` is it
      const withRole = withKept.pm === undefined || withKept.pm === true ? withKept : withoutRole(withKept);
      const withPlace = sanitizeWorkPlace(withRole);
      if (!withPlace.groupId || groupIds.has(withPlace.groupId)) return withPlace;
      orphaned.push(withPlace.id);
      return { ...withPlace, groupId: undefined };
    });
    // TWO CARDS, ONE CONVERSATION — untied here, once, at the only moment the
    // whole card list is in one place (#539). The policy and every reason for
    // it live in `sessions/untangle.ts`; this is just where it runs.
    //
    // Not behind a migration flag: it is idempotent and returns the SAME array
    // when nothing collided, so on every ordinary launch it costs one pass and
    // changes nothing. A one-shot flag would instead have to be right about a
    // state that can recur (a hand-edited file, a restored backup).
    //
    // SKIPPED WHILE READ-ONLY, like every other repair on this path: a file
    // from the future is not damaged, this build simply cannot read all of it,
    // and rewriting its cards' conversation pointers would act on a reading we
    // already know is partial.
    const untangled = this.readOnly
      ? { cards: loaded, changes: [] as UntangleChange[] }
      : untangleDuplicateConversations(loaded);
    const sessions = untangled.cards as typeof loaded;
    this.untangleChanges = untangled.changes;
    for (const c of untangled.changes.slice(0, MAX_LISTED_IDS))
      note(
        'two cards pointed at the same conversation — one of them has given it up and can be reattached to its own',
        { cardId: c.cardId, gaveUp: c.nativeSessionId, keptBy: c.keptByCardId }
      );
    if (orphaned.length > 0)
      note(
        'sessions in the workspace file named a group that is not in it — loading them ungrouped',
        // bounded like everything else this file writes: one bad `groups`
        // entry can orphan every session in the workspace
        { sessionIds: orphaned.slice(0, MAX_LISTED_IDS), count: orphaned.length }
      );

    const window = sanitizeWindow(raw.window);
    if (window.repaired.length > 0)
      note(
        // the consequence differs: losing the whole record (or the rect)
        // centres the window, losing only `isMaximized` does not move it
        window.value?.bounds
          ? 'part of the saved window state in the workspace file was unusable — using the default for it'
          : 'the saved window position in the workspace file was unusable — opening centred at the default size',
        { unusable: window.repaired }
      );

    const notifications = sanitizeNotifications(raw.notifications);
    if (notifications.repaired.length > 0)
      note('notification settings in the workspace file were unusable — using the defaults', {
        unusable: notifications.repaired,
      });

    const updates = sanitizeUpdates(raw.updates);
    if (updates.repaired.length > 0)
      note('update settings in the workspace file were unusable — using the defaults', {
        unusable: updates.repaired,
      });

    // A rule this build cannot read is dropped, not repaired: a half-understood
    // rule would fire the wrong channel at the wrong moment, which is worse
    // than not firing (P6 fail-open cuts this way for notifications).
    const rules = keepSane(raw.rules, isSaneRule, 'rule', note);
    // A template this build cannot read is dropped for a blunter reason than a
    // rule is: it names an autonomy and a context amount, and a half-understood
    // one would dispatch a session with the wrong amount of the author's work
    // at the wrong autonomy. The built-in three are unaffected — they are code
    // and are never in this list (#946).
    const dispatchTemplates = keepSane(
      raw.dispatchTemplates,
      isSaneRoleTemplate,
      'dispatch template',
      note
    );
    // Trimmed on the way IN as well as on the way out: a hand-edited or
    // older-build file could carry more than the cap, and the digest is not
    // the place to discover that the workspace file grew unbounded.
    const suppressed = keepSane(
      raw.suppressed,
      isSaneSuppressedEvent,
      'held notification',
      note
    ).slice(-SUPPRESSED_CAP);
    const health = sanitizeHealth(raw.health);
    if (health.repaired.length > 0)
      note('the provider-status setting in the workspace file was unusable — leaving polling on', {
        unusable: health.repaired,
      });

    const push = sanitizePush(raw.push);
    if (push.repaired.length > 0)
      note('the phone-push settings in the workspace file were unusable — leaving them off', {
        unusable: push.repaired,
      });

    if (wrongType(raw, 'autoTrust', 'boolean'))
      note('the auto-trust setting in the workspace file was not true or false — leaving it on');

    if (wrongType(raw, 'autoLabels', 'boolean'))
      note('the auto-label setting in the workspace file was not true or false — leaving it on');

    if (wrongType(raw, 'aiLabels', 'boolean'))
      note('the AI-label setting in the workspace file was not true or false — leaving it on');

    // #923. Audible for the same reason as the three above (#344), but the
    // sentence ends the other way: this one defaults OFF, so the repair the
    // user needs told about is that their capture is NOT running.
    if (wrongType(raw, 'perfCapture', 'boolean'))
      note(
        'the detailed performance capture setting in the workspace file was not true or false — leaving it off'
      );

    return {
      version: CURRENT_VERSION,
      sessions,
      groups,
      window: window.value,
      layout: raw.layout ?? null,
      workspaces: raw.workspaces ?? null,
      ui: raw.ui ?? null,
      notifications: notifications.value,
      rules,
      dispatchTemplates,
      autoTrust: raw.autoTrust !== false, // default on
      autoLabels: raw.autoLabels !== false, // default on — same shape, same reason
      // `aiLabels` reads "on unless explicitly off" as of #883 — the owner
      // reversed #758's opt-in after using it, so a workspace file that
      // predates the feature (and every fresh install) gets it ON. A file
      // that says `false` is a choice and is honoured.
      aiLabels: raw.aiLabels !== false,
      // only a literal true turns it on: it changes what the AI is asked to do
      waitingNotes: raw.waitingNotes === true,
      // #1618: on at 60 unless the file says otherwise; a ragged value is the default
      idleNotes: idleNoteSettingsOf(raw.idleNotes),
      // #1670: on unless a file says `false`
      keepAwake: raw.keepAwake !== false,
      // #1668: the defaults unless a file says otherwise; a ragged value keeps them
      repeatedFailure: repeatedFailureSettingsOf(raw.repeatedFailure),
      // on unless a file says `false`: a file from before #1635 gets it
      promptSuggestions: raw.promptSuggestions !== false,
      remoteControlAuto: raw.remoteControlAuto !== false,
      // issue 1651: only strings survive the read; the deny-list runs at use
      claudeExtraArgs: storedExtraArgLines(raw.claudeExtraArgs),
      // issue 1922: the switch, or the count a file from 0.8.155 or older
      // holds (any count is on, its 0 is off). See the helper.
      startedSessionsOn: startedSessionsOnOf(
        raw.startedSessionsOn ?? (migrated as { maxStartedSessions?: unknown }).maxStartedSessions
      ),
      // issue 2143: each setting that cannot be read is its default; a record
      // whose card is gone, or that is not one, is dropped
      pmSettings: pmSettingsOf(raw.pmSettings),
      pmRecords: pmRecordsOf(raw.pmRecords, (cardId) => sessions.some((s) => s.id === cardId)),
      editor: editorPrefOf(raw.editor),
      // Tolerant by design: an unreadable size is one nobody chose, so it
      // lands on the default rather than on the smallest. See the helper.
      taskLabelSize: taskLabelSizeOf(raw.taskLabelSize),
      // ⚠️ THE OPPOSITE SHAPE — `=== true`, not `!== false`. An experiment
      // must read "off unless explicitly on", so a missing key, a hand-edited
      // string, or a file written by an older build all land OFF rather than
      // silently enabling something nobody asked for.
      experimentalFork: raw.experimentalFork === true,
      // Same shape, same reason (#923). This one is stricter than an
      // experiment: tier-2 instrumentation costs main-thread time on the very
      // path E21 exists to measure, so an unreadable value must never be the
      // thing that turns it on.
      perfCapture: raw.perfCapture === true,
      updates: updates.value,
      health: health.value,
      push: push.value,
      suppressed,
      // Same all-or-nothing sanitize as everything else here: a record this
      // build cannot render is dropped rather than repaired, because a notice
      // with `undefined` in the middle of its sentence is worse than no
      // notice. Trimmed on the way IN as well as out — a hand-edited file
      // could carry more than the cap.
      historyRepairs: keepSane(
        raw.historyRepairs,
        isSaneHistoryRepair,
        'history repair notice',
        note
      ).slice(0, MAX_HISTORY_REPAIR_NOTICES),
      ...projectsAndGroupsOf(
        dedupeProjects(keepSane(raw.projects, isSaneProject, 'project', note)),
        raw.projectGroups
      ),
      projectDefaults: projectDefaultsOf(raw.projectDefaults),
      pinnedConversations: pinnedFoldersOf(
        keepSane(raw.pinnedConversations, isSanePinnedFolder, 'pinned conversation folder', note)
      ),
    };
  }

  /**
   * Read `workspace.json.bak` (#1410). `state` is null when there is none or it
   * cannot be read either; `error` says which. Its file notes are returned
   * rather than pushed, so a backup that fails halfway leaves nothing behind.
   */
  private readBackup(note: (msg: string, fields?: LogFields) => void): {
    state: WorkspaceState | null;
    file: string;
    savedAt?: string;
    error?: string;
    notes: LoadNote[];
  } {
    const file = backupPathOf(this.file);
    const notes: LoadNote[] = [];
    let bytes: Buffer;
    try {
      bytes = fs.readFileSync(file);
    } catch {
      return { state: null, file, notes }; // no backup: nothing to say
    }
    try {
      const state = this.parseWorkspace(bytes, notes, note);
      let savedAt: string | undefined;
      try {
        savedAt = fs.statSync(file).mtime.toISOString();
      } catch {
        /* the age is a nicety; the contents are what was asked for */
      }
      // the bytes now standing behind this run's state, as for a normal load
      this.backupBody = bytes.toString('utf8');
      return { state, file, savedAt, notes };
    } catch (err) {
      return { state: null, file, error: errorText(err), notes: [] };
    }
  }

  /**
   * Say something about this file, without the saying ever becoming the failure
   * (P6) — a logger that throws must not cost the caller its workspace.
   */
  private warn(msg: string, fields?: LogFields): void {
    this.say('warn', msg, fields);
  }

  /** `warn`'s counterpart for good news — saving working again is not a fault. */
  private info(msg: string, fields?: LogFields): void {
    this.say('info', msg, fields);
  }

  private say(level: 'warn' | 'info', msg: string, fields?: LogFields): void {
    try {
      this.log?.[level](msg, { file: this.file, ...fields });
    } catch {
      // nothing left to try: the reporting channel is the thing that broke
    }
  }

  /**
   * Set the unreadable workspace file aside for the post-mortem, under a name
   * nothing has used before (#349).
   *
   * The set-aside used to be one fixed path, `workspace.json.corrupt`, which a
   * SECOND bad load overwrote — destroying the copy of the ORIGINAL corruption,
   * the one that explains how this started. So each set-aside gets its own
   * timestamped name and is written with `COPYFILE_EXCL`: this path can create a
   * post-mortem, and can delete an old one by retention policy, but it can never
   * overwrite one — not even if the clock repeats a millisecond or runs
   * backwards (a VM snapshot, an NTP correction, a user fixing a wrong clock).
   *
   * Write-once naming rather than rotating `.corrupt` → `.corrupt.1` (the
   * logger's idiom) on purpose: rotation has to RENAME existing files on the one
   * code path that runs when the disk is already misbehaving, and a rename that
   * fails there loses the very file it was protecting. And the name carries the
   * *when*, which survives being copied into a bug report — an mtime does not.
   *
   * Fail-open (P6): every failure here becomes a field on the warn `load()` is
   * already writing. Nothing throws, and nothing stops the empty-workspace boot.
   * A failure is also REMEMBERED — see `rescuePostMortem` (#352).
   */
  private setAsideCorruptFile(bytes: Buffer | null): LogFields {
    const stamp = new Date().toISOString().replace(/:/g, '-'); // ':' is illegal on Windows
    const landed = this.intoFreshSetAside(stamp, (dest) =>
      fs.copyFileSync(this.file, dest, fs.constants.COPYFILE_EXCL)
    );
    // Prune only once a NEW post-mortem is safely on disk — spending the
    // history to make room for a copy that never happened would be the bug
    // this fixed, with extra steps — and OUTSIDE the copy's try/catch, so a
    // prune that somehow throws cannot be reported as a failed copy.
    if (landed.dest) return { setAside: landed.dest, ...this.pruneSetAsides(landed.dest) };
    // Read-only, so no save will ever reach that file: there is nothing to
    // protect it FROM, and promising a retry that can never run (never mind
    // pinning its bytes for the life of the process) would be a lie in the log.
    // Reachable only via the future-version file whose reader then throws —
    // see the `catch` this was called from.
    if (this.readOnly) return { setAsideError: landed.error };
    // The copy failed, so the damaged file is STILL the only copy of the
    // evidence — and it is exactly the file the next save writes over (#352).
    // Keep what we managed to read and try again before that happens.
    this.unsavedPostMortem = {
      stamp,
      // Bounded: this is pinned for as long as the rescue takes, and a real
      // workspace.json is a few KB. A file too big to hold is not held — the
      // copy and move routes below need no bytes at all.
      bytes: bytes && bytes.length <= MAX_HELD_POST_MORTEM_BYTES ? bytes : null,
      attempts: 0,
    };
    return { setAsideError: landed.error, setAsideRetry: true };
  }

  /**
   * Put a post-mortem at the first `…corrupt-<stamp>` name nothing has used,
   * with whatever `put` does.
   *
   * `put` MUST refuse an existing name with `EEXIST` rather than overwrite it —
   * that refusal is the whole guarantee #349 bought, and every caller here has
   * one: `COPYFILE_EXCL`, the `wx` write flag, and the explicit check the move
   * makes. A stamp already on disk means the clock repeated (or went back);
   * take a single-digit suffix rather than the file someone else already wrote.
   */
  private intoFreshSetAside(
    stamp: string,
    put: (dest: string) => void
  ): { dest?: string; error?: string } {
    const base = `${this.file}.corrupt-${stamp}`;
    for (let attempt = 1; attempt <= MAX_STAMP_ATTEMPTS; attempt++) {
      const dest = attempt === 1 ? base : `${base}.${attempt}`;
      try {
        put(dest);
        return { dest };
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue;
        return { error: errorText(err) }; // best-effort, but no longer secret
      }
    }
    return { error: `no unused set-aside name beside ${base}` };
  }

  /**
   * Last chance to keep the evidence, run immediately before the write that
   * would destroy it (#352).
   *
   * #349 made the SUCCESS path safe; this is the failure path. When the copy at
   * load time did not land, the damaged `workspace.json` is the only remaining
   * record of what went wrong — on exactly the class of machine (full disk,
   * anti-virus holding a handle) whose owner most needs one — and the first
   * `saveSoon()` of the fresh empty workspace lands on top of it.
   *
   * Three ways in, tried in order, because the reason the first copy failed is
   * not known (the first two are alternatives — whether the bytes were held
   * decides which of them is even possible):
   *
   * 1. **write the bytes we read** — the most faithful copy, and the only one
   *    that still works if the damaged file has since become unreadable;
   * 2. **copy it** — for when the READ is what failed, so there are no bytes;
   * 3. **move it** — last, and the one that works on a FULL disk, where nothing
   *    can be written but a rename inside a directory costs nothing. Safe here
   *    and nowhere else in this file: we are one statement from destroying that
   *    file anyway, so moving it can only be an improvement.
   *
   * Returns whether the save may proceed. `false` means "not yet" — the save is
   * re-armed and the state stays in memory; boot, the UI and every session are
   * untouched, which is what fail-open asks for here. Nothing is held back
   * forever: after `MAX_RESCUE_ATTEMPTS` the workspace wins and the loss is
   * said out loud, because a workspace that can never be saved again would be a
   * worse bug than the one this fixes.
   *
   * The one thing a deferral can cost: `save()` is also the quit-time FLUSH
   * (`win.on('close')`, and the update handshake), and a flush deferred is a
   * flush lost — the process does not live long enough for the retry. That is
   * still the right trade, and it is why neither call site gets a bypass. The
   * evidence is not lost by quitting: the damaged file is untouched on disk, so
   * the next launch diagnoses it and sets it aside all over again. What is lost
   * is one run's workspace — a run that by definition started empty, seconds
   * ago, and whose save said in the log that it was being held (#165).
   */
  private rescuePostMortem(): boolean {
    const held = this.unsavedPostMortem;
    if (!held) return true;
    // Nothing left to protect: no bytes in hand, and the damaged file itself is
    // gone (a user moved it, or an earlier rescue's move did).
    if (!held.bytes && !fs.existsSync(this.file)) {
      this.unsavedPostMortem = null;
      return true;
    }
    const fields = this.retrySetAside(held);
    if (fields.setAside) {
      this.unsavedPostMortem = null;
      this.warn(
        // "the workspace", not "the empty workspace": since #1410 it may be one
        // restored from the backup
        'the damaged workspace file was set aside on a later try — saving the workspace over it now',
        fields
      );
      return true;
    }
    held.attempts++;
    if (held.attempts < MAX_RESCUE_ATTEMPTS) {
      // Said once, on the first deferral: a run whose saves are being held back
      // is not something to discover only by their absence.
      if (held.attempts === 1)
        this.warn(
          'not saving over the damaged workspace file yet — it is the only copy of what went wrong and it could not be set aside; retrying',
          fields
        );
      this.saveTimer = setTimeout(() => this.save(), RESCUE_RETRY_MS);
      this.saveTimer.unref?.();
      return false;
    }
    this.unsavedPostMortem = null;
    this.warn(
      'could not set the damaged workspace file aside — saving over it; there will be no copy of it to look at',
      { ...fields, attempts: held.attempts }
    );
    return true;
  }

  /** `rescuePostMortem`'s routes, in order — at most two of the three apply to
   *  any one attempt. Reported the way the first attempt was: one `setAside`
   *  (plus how it got there), or one collected `setAsideError`. */
  private retrySetAside(held: PendingPostMortem): LogFields {
    const bytes = held.bytes;
    // The two routes that go through the damaged FILE are only offered while
    // there is one; otherwise they contribute an `ENOENT` apiece to every
    // report, which reads like a disk problem and is not one.
    const stillThere = fs.existsSync(this.file);
    const routes: Route[] = [];
    if (bytes) routes.push(['written-from-memory', (dest) => writeNew(dest, bytes)]);
    else if (stillThere)
      routes.push(['copied', (dest) => fs.copyFileSync(this.file, dest, fs.constants.COPYFILE_EXCL)]);
    if (stillThere)
      routes.push([
        'moved',
        (dest) => {
          // `renameSync` REPLACES an existing destination on both platforms —
          // the only operation in this file that could destroy an older
          // post-mortem — so the name is checked first. Nothing else writes
          // these names (#289's single-instance lock), which is what makes a
          // check-then-act enough here.
          if (fs.existsSync(dest))
            throw Object.assign(new Error(`EEXIST: ${dest} exists`), { code: 'EEXIST' });
          fs.renameSync(this.file, dest);
        },
      ]);
    const errors: string[] = [];
    for (const [how, put] of routes) {
      const landed = this.intoFreshSetAside(held.stamp, put);
      if (landed.dest)
        return { setAside: landed.dest, setAsideHow: how, ...this.pruneSetAsides(landed.dest) };
      errors.push(`${how}: ${landed.error}`);
    }
    return { setAsideError: errors.join('; ') };
  }

  /**
   * Bound the post-mortems on disk to `MAX_SET_ASIDES`, so a workspace file that
   * fails to load on every launch cannot fill a disk.
   *
   * **The oldest one is never pruned.** It is the copy of the corruption that
   * STARTED this — the whole reason #349 exists — so what goes is the middle:
   * the newest few (the current symptom) and the first (the origin) both stay.
   *
   * `justWritten` is excluded from the candidates rather than trusted to sort
   * last: if the clock ran backwards, this load's own set-aside would otherwise
   * be a prune candidate, and the one log line would name a file it had just
   * deleted.
   *
   * Only names this code itself writes are considered — the prefix AND a
   * well-formed stamp, files only. A bare `workspace.json.corrupt` from an older
   * build, a `workspace.json.corrupt-KEEP-THIS` the user renamed, and a stray
   * directory are all left exactly where they are.
   */
  private pruneSetAsides(justWritten: string): LogFields {
    const dir = path.dirname(this.file);
    const prefix = `${path.basename(this.file)}.corrupt-`;
    const mine = path.basename(justWritten);
    let names: string[];
    try {
      names = fs
        .readdirSync(dir, { withFileTypes: true })
        .filter(
          (e) =>
            e.isFile() &&
            e.name !== mine &&
            e.name.startsWith(prefix) &&
            STAMPED_SUFFIX.test(e.name.slice(prefix.length))
        )
        .map((e) => e.name)
        .sort(); // fixed-width ISO stamps: name order IS chronological order
    } catch (readErr) {
      return { pruneListError: errorText(readErr) }; // distinct from a failed DELETE
    }
    // Two of the five slots are already committed — `justWritten` and the spared
    // oldest — so the newest survivors number MAX_SET_ASIDES - 2, and starting
    // the slice at 1 is what spares that oldest.
    const doomed = names.slice(1, Math.max(1, names.length - (MAX_SET_ASIDES - 2)));
    const pruned: string[] = [];
    const errors: string[] = [];
    for (const name of doomed) {
      try {
        fs.rmSync(path.join(dir, name));
        pruned.push(path.join(dir, name));
      } catch (rmErr) {
        // a file someone else already deleted is not a failure to delete it
        if ((rmErr as NodeJS.ErrnoException).code === 'ENOENT') continue;
        errors.push(errorText(rmErr));
      }
    }
    return {
      // deleting a post-mortem is a real loss, so it rides along on the same
      // line rather than going unsaid — bounded like every other list here
      ...(pruned.length > 0
        ? { pruned: pruned.slice(0, MAX_LISTED_IDS), prunedCount: pruned.length }
        : {}),
      ...(errors.length > 0
        ? {
            pruneError: errors.slice(0, MAX_LISTED_ERRORS).join('; '),
            pruneErrorCount: errors.length,
          }
        : {}),
    };
  }

  snapshot(): WorkspaceState {
    return JSON.parse(JSON.stringify(this.state)) as WorkspaceState;
  }

  listSessions(): PersistedSession[] {
    return this.state.sessions.map((s) => JSON.parse(JSON.stringify(s)) as PersistedSession);
  }

  upsertSession(s: PersistedSession): void {
    const copy = JSON.parse(JSON.stringify(s)) as PersistedSession; // no shared refs with callers
    const i = this.state.sessions.findIndex((x) => x.id === s.id);
    if (i >= 0) this.state.sessions[i] = copy;
    else this.state.sessions.push(copy);
    this.saveSoon();
  }

  removeSession(id: string): void {
    this.state.sessions = this.state.sessions.filter((x) => x.id !== id);
    // A closed card takes its rules with it. Nothing else ever would: rules are
    // scoped by card id, and a card id is never reused, so a rule left behind
    // is a row in the file that can never fire again — and, once a rules
    // EDITOR exists (E14 follow-ups), a row the user cannot explain.
    this.state.rules = this.state.rules.filter((r) => r.session !== id);
    // ...and its jobs (issue 2143); the readable copies of them stay on disk
    this.state.pmRecords = this.state.pmRecords.filter((r) => r.cardId !== id);
    this.saveSoon();
  }

  listGroups(): PersistedGroup[] {
    return this.state.groups.map((g) => ({ ...g }));
  }

  upsertGroup(g: PersistedGroup): void {
    const copy = { ...g };
    const i = this.state.groups.findIndex((x) => x.id === g.id);
    if (i >= 0) this.state.groups[i] = copy;
    else this.state.groups.push(copy);
    this.saveSoon();
  }

  /**
   * Move a group to sit just BEFORE another one, or to the end (#1144).
   *
   * The order of `state.groups` IS the order the rail draws them in — there is
   * no separate index to keep in step, which is why this is a splice and not a
   * field. `beforeId: null` means "last".
   *
   * "Before this group" rather than "to index N" because an index means two
   * different things depending on whether the moved group has been taken out
   * yet, and the caller is a renderer whose copy of the list may be a refresh
   * behind. A neighbour's id cannot be off by one.
   *
   * Returns false, and changes nothing, for a group that does not exist, a
   * neighbour that does not exist, or a group moved before itself. Members are
   * untouched: membership is `groupId` on the session, not position here.
   */
  moveGroup(id: string, beforeId: string | null): boolean {
    const from = this.state.groups.findIndex((g) => g.id === id);
    if (from < 0 || beforeId === id) return false;
    if (beforeId !== null && !this.state.groups.some((g) => g.id === beforeId)) return false;
    const next = this.state.groups.slice();
    const [moved] = next.splice(from, 1);
    const to = beforeId === null ? next.length : next.findIndex((g) => g.id === beforeId);
    next.splice(to, 0, moved);
    // a move to where it already is writes nothing
    if (next.every((g, i) => g === this.state.groups[i])) return true;
    this.state.groups = next;
    this.saveSoon();
    return true;
  }

  /** Delete a group; its members fall back to ungrouped (empty ≠ gone, delete = gone). */
  removeGroup(id: string): void {
    this.state.groups = this.state.groups.filter((g) => g.id !== id);
    for (const s of this.state.sessions) if (s.groupId === id) s.groupId = undefined;
    this.saveSoon();
  }

  listProjects(): ProjectRecord[] {
    return this.state.projects.map(copyProject);
  }

  /**
   * Add or replace a project (#1637). Refuses (false, nothing written) a NEW
   * record for a repo that is already a project: one card per repo.
   */
  upsertProject(p: ProjectRecord): boolean {
    const copy = copyProject(p);
    const i = this.state.projects.findIndex((x) => x.id === p.id);
    if (i < 0 && this.state.projects.some((x) => pathKey(x.commonDir) === pathKey(p.commonDir)))
      return false;
    if (i >= 0) this.state.projects[i] = copy;
    else this.state.projects.push(copy);
    this.saveSoon();
    return true;
  }

  /**
   * Move a project card to sit just BEFORE another one, or last (#1714).
   *
   * `moveGroup`'s rule exactly, for the same reasons: the order of
   * `state.projects` IS the order the Sessions list draws the cards in, so
   * this is a splice and not a field. Nothing goes on the per-project record
   * (its settings stay what they are), and there is no separate list of ids
   * that could name a project that is gone: a new project lands last because
   * `upsertProject` appends, and a removed one simply leaves the list.
   *
   * Returns false, and changes nothing, for a project or a neighbour that does
   * not exist (removed while a menu was open), or a move before itself.
   */
  moveProject(id: string, beforeId: string | null): boolean {
    const from = this.state.projects.findIndex((p) => p.id === id);
    if (from < 0 || beforeId === id) return false;
    if (beforeId !== null && !this.state.projects.some((p) => p.id === beforeId)) return false;
    const next = this.state.projects.slice();
    const [moved] = next.splice(from, 1);
    const to = beforeId === null ? next.length : next.findIndex((p) => p.id === beforeId);
    next.splice(to, 0, moved);
    // a move to where it already is writes nothing
    if (next.every((p, i) => p === this.state.projects[i])) return true;
    // a group's projects stay together whatever a plain splice did (#1801)
    this.state.projects = projectsAndGroupsOf(next, this.state.projectGroups).projects;
    this.saveSoon();
    return true;
  }

  // ── project groups (#1801) ────────────────────────────────────────────────
  // Every change is made on the ARRANGEMENT (`shared/project-groups.ts`) and
  // written back as the two things kept here: the order of `projects`, and
  // the groups. So no change can leave a group's projects apart, a project in
  // two groups, or a group with none.

  listProjectGroups(): ProjectGroupRecord[] {
    return this.state.projectGroups.map((g) => ({ ...g, projectIds: [...g.projectIds] }));
  }

  private projectArrangement(): ProjectArrangement {
    return arrange(
      this.state.projects.map((p) => p.id),
      this.state.projectGroups
    );
  }

  /** Keep `next` if it is a real change. FALSE for null (a refused change). */
  private keepArrangement(next: ProjectArrangement | null): boolean {
    if (!next) return false;
    const now = this.projectArrangement();
    if (sameArrangement(now, next) && next.groups.length === this.state.projectGroups.length) return true;
    const byId = new Map(this.state.projects.map((p) => [p.id, p]));
    const projects = flatten(next).flatMap((id) => {
      const p = byId.get(id);
      return p ? [p] : [];
    });
    // never lose a project to a bad arrangement
    if (projects.length !== this.state.projects.length) return false;
    this.state.projects = projects;
    this.state.projectGroups = next.groups.map((g) => ({ ...g, projectIds: [...g.projectIds] }));
    this.saveSoon();
    return true;
  }

  /** A new group holding `projectId`. NULL when the project is not there or the name is empty. */
  createProjectGroup(group: { id: string; name: string; color: string }, projectId: string): ProjectGroupRecord | null {
    const name = projectGroupNameOf(group.name);
    if (!name) return null;
    if (!this.keepArrangement(createGroupIn(this.projectArrangement(), { ...group, name }, projectId))) return null;
    return this.listProjectGroups().find((g) => g.id === group.id) ?? null;
  }

  /** Rename or recolour a group. NULL when it is not there, or the new name is empty. */
  updateProjectGroup(id: string, patch: { name?: string; color?: string }): ProjectGroupRecord | null {
    const g = this.state.projectGroups.find((x) => x.id === id);
    if (!g) return null;
    if (patch.name !== undefined) {
      const name = projectGroupNameOf(patch.name);
      if (!name) return null;
      g.name = name;
    }
    if (patch.color !== undefined) g.color = patch.color;
    this.saveSoon();
    return { ...g, projectIds: [...g.projectIds] };
  }

  /** Delete a group; its projects stay, ungrouped, where it was. */
  removeProjectGroup(id: string): boolean {
    return this.keepArrangement(removeGroupIn(this.projectArrangement(), id));
  }

  /** Put a project in a group (last), or take it out with `null`. An emptied group goes. */
  setProjectGroup(projectId: string, groupId: string | null): boolean {
    return this.keepArrangement(setGroupIn(this.projectArrangement(), projectId, groupId));
  }

  /** Move a project or a group: into a group or to the top level, before something or last. */
  moveProjectItem(item: ProjectTopRef, to: ProjectMoveTarget): boolean {
    return this.keepArrangement(moveItem(this.projectArrangement(), item, to));
  }

  /** The app-wide project settings (#1506). */
  getProjectDefaults(): { worktreeRoot?: string } {
    return { ...this.state.projectDefaults };
  }

  setProjectDefaults(d: { worktreeRoot?: string }): void {
    this.state.projectDefaults = projectDefaultsOf(d);
    this.saveSoon();
  }

  /** Remove a project from the rail. Its sessions are untouched (membership is derived). */
  removeProject(id: string): boolean {
    const before = this.state.projects.length;
    this.state.projects = this.state.projects.filter((p) => p.id !== id);
    if (this.state.projects.length === before) return false;
    // it leaves its group with it, and a group left empty goes (#1801)
    this.state.projectGroups = projectsAndGroupsOf(this.state.projects, this.state.projectGroups).projectGroups;
    this.saveSoon();
    return true;
  }

  /** Set (or clear, with null) a session card's group membership. */
  setSessionGroup(cardId: string, groupId: string | null): void {
    const s = this.state.sessions.find((x) => x.id === cardId);
    if (!s) return;
    if (groupId !== null && !this.state.groups.some((g) => g.id === groupId)) return; // unknown group: no-op
    s.groupId = groupId ?? undefined;
    this.saveSoon();
  }

  setWindow(w: PersistedWindow): void {
    // The per-arrangement map is the STORE's to keep, not the caller's to
    // supply, and that is what closes #864's permanent half. Every save during
    // a monitor shuffle carries the fingerprint of the arrangement it is
    // actually on, so a shoved-onto-the-primary position can only ever
    // overwrite the PRIMARY's own note. The two-monitor rectangle survives the
    // interlude untouched, because nothing that happens while that monitor is
    // asleep is ever written under its key.
    //
    // No bounds (a rescued window centred by Electron) records nothing: there
    // is no position worth remembering, and writing one would teach the map a
    // rectangle the user never chose.
    //
    // ⚠️ AND NOR DOES A RECTANGLE THAT IS NOT ON THE ARRANGEMENT IT IS FILED
    // UNDER (#1277). The paragraph above claimed every save "carries the
    // fingerprint of the arrangement it is actually on", and the owner's own
    // workspace file disproved it: the note for his primary monitor ALONE held
    // `x: -2296`, a position on a monitor that arrangement does not have. A
    // save fires on whatever event comes next — a resize, a maximize, the
    // forced save at close — and the fingerprint is computed fresh while the
    // window is still where the old arrangement left it. That note was then
    // restored to. The fingerprint IS the list of work areas, so the check is
    // exact; one we cannot read (an old or hand-edited file) is left to the old
    // behaviour, since we have no opinion about it.
    //
    // VISIBLE is the bar, not "title bar reachable": a window parked half off an
    // edge is a position people choose, and the read side clamps it back into
    // reach if it ever needs to. And not the boot rescue's default, which is a
    // position nobody chose (`looksLikeBootRescue`) — the owner's desk note was
    // exactly that.
    const areas = w.bounds ? workAreasOfFingerprint(w.displayFingerprint) : null;
    const belongs =
      !!w.bounds &&
      (areas === null || (isOnAnyDisplay(w.bounds, areas) && !looksLikeBootRescue(w.bounds, areas)));
    const arrangements = belongs && w.bounds
      ? rememberArrangement(this.state.window?.arrangements ?? {}, w.displayFingerprint, {
          bounds: w.bounds,
          isMaximized: w.isMaximized,
        })
      : (this.state.window?.arrangements ?? {});
    // Omitted rather than written as `{}` — a workspace file from before this
    // existed should round-trip unchanged, and `save()` serializes this object
    // verbatim, so an empty map here would put the key on disk anyway.
    this.state.window = {
      ...w,
      ...(Object.keys(arrangements).length > 0 ? { arrangements } : {}),
    };
    this.saveSoon();
  }

  setLayout(layout: unknown): void {
    this.state.layout = layout;
    this.saveSoon();
  }

  getLayout(): unknown {
    return this.state.layout;
  }

  setWorkspaces(workspaces: unknown): void {
    this.state.workspaces = workspaces ?? null;
    this.saveSoon();
  }

  getWorkspaces(): unknown {
    return this.state.workspaces;
  }

  setUi(ui: unknown): void {
    this.state.ui = ui;
    this.saveSoon();
  }

  getUi(): unknown {
    return this.state.ui;
  }

  getNotificationPrefs(): NotificationPrefs {
    return { ...this.state.notifications };
  }

  setNotificationPrefs(p: Partial<NotificationPrefs>): void {
    // merge-patch semantics: the enabled-toggle must not reset osToasts /
    // quiet hours to defaults (review P1 #13 — replace-then-sanitize wiped
    // every pref the caller didn't send)
    this.state.notifications = sanitizeNotifications({ ...this.state.notifications, ...p }).value;
    this.saveSoon();
  }

  /**
   * The cue this card rings (P2-E14-05a) and whether the user pinned it.
   *
   * Resolved HERE rather than at write time because "auto" has to stay auto: a
   * card that took cue 3 by position must keep taking whatever its position
   * hands it, not have that answer frozen into its record the first time
   * anything asks. An unknown card gets the bank's first cue rather than
   * silence — a sound is a fail-open channel (P6), and the one outcome worth
   * avoiding is the user hearing nothing and concluding the app is broken.
   */
  cardSound(cardId: string): { id: string; pinned: boolean } {
    const i = this.state.sessions.findIndex((s) => s.id === cardId);
    if (i < 0) return { id: DEFAULT_SOUND.id, pinned: false };
    const own = this.state.sessions[i].sound;
    if (isSoundId(own)) return { id: own, pinned: true };
    return { id: soundForIndex(i).id, pinned: false };
  }

  /** Pin a card's cue, or hand it back to auto with `null`. */
  setCardSound(cardId: string, sound: string | null): void {
    const s = this.state.sessions.find((x) => x.id === cardId);
    if (!s) return;
    if (sound !== null && !isSoundId(sound)) return; // a cue this build cannot play: no-op
    s.sound = sound ?? undefined;
    this.saveSoon();
  }

  /**
   * Does this card take siblings' messages without review? (P2-E11-05)
   *
   * `=== true` and nothing looser — see `PersistedSession.acceptFromSiblings`.
   * An unknown card is false, which is the safe answer rather than merely the
   * quiet one: every caller is asking "may I skip the human?".
   */
  cardAcceptsSiblings(cardId: string): boolean {
    return this.state.sessions.find((s) => s.id === cardId)?.acceptFromSiblings === true;
  }

  /**
   * Switch it. Answers the state the store now holds, so a refused write (an
   * unknown card) leaves the menu showing the truth. Off DELETES the field, so
   * a workspace nobody has changed carries nothing new.
   */
  setCardAcceptsSiblings(cardId: string, on: boolean): boolean {
    const s = this.state.sessions.find((x) => x.id === cardId);
    if (!s) return false;
    if (on) s.acceptFromSiblings = true;
    else delete s.acceptFromSiblings;
    this.saveSoon();
    return s.acceptFromSiblings === true;
  }

  /** The card's sticky note (#1544), or undefined: an unknown card has none. */
  cardNote(cardId: string): SessionNote | undefined {
    const n = this.state.sessions.find((s) => s.id === cardId)?.note;
    return n ? { ...n } : undefined;
  }

  /**
   * Write it, or delete it with `undefined`. Answers what the store now holds,
   * so a refused write (an unknown card) reads back as the truth. The caller
   * has already cleaned the text (`cleanNoteText`); this does not re-check.
   */
  setCardNote(cardId: string, note: SessionNote | undefined): SessionNote | undefined {
    const s = this.state.sessions.find((x) => x.id === cardId);
    if (!s) return undefined;
    if (note) s.note = { ...note };
    else delete s.note;
    this.saveSoon();
    return this.cardNote(cardId);
  }

  /** The USER rules (P2-E14-03). The built-ins are not in here — see the field. */
  listRules(): Rule[] {
    return this.state.rules.map((r) => JSON.parse(JSON.stringify(r)) as Rule);
  }

  /** Add or replace a rule by id. Refuses one this build could not load back. */
  upsertRule(rule: Rule): boolean {
    if (!isSaneRule(rule)) return false;
    const copy = JSON.parse(JSON.stringify(rule)) as Rule; // no shared refs with callers
    const i = this.state.rules.findIndex((r) => r.id === rule.id);
    if (i >= 0) this.state.rules[i] = copy;
    else this.state.rules.push(copy);
    this.saveSoon();
    return true;
  }

  /** Remove a rule by id. `false` = there was nothing by that id. */
  removeRule(id: string): boolean {
    const before = this.state.rules.length;
    this.state.rules = this.state.rules.filter((r) => r.id !== id);
    if (this.state.rules.length === before) return false;
    this.saveSoon();
    return true;
  }

  /**
   * The USER's dispatch templates (P2-E13-01). The built-in three are NOT in
   * here — see the field. `shared/dispatch.ts` → `allTemplates` is what joins
   * them for a caller that wants everything on offer.
   */
  listDispatchTemplates(): RoleTemplate[] {
    return this.state.dispatchTemplates.map((t) => JSON.parse(JSON.stringify(t)) as RoleTemplate);
  }

  /**
   * Add or replace a template by id.
   *
   * Refuses one this build could not load back — including one carrying a
   * `builtin:` id, which is where "a user who edits a built-in gets a copy, the
   * built-in is not mutated" stops being a UI convention and becomes a property
   * of the store (`isSaneRoleTemplate`).
   */
  upsertDispatchTemplate(template: RoleTemplate): boolean {
    if (!isSaneRoleTemplate(template)) return false;
    const copy = JSON.parse(JSON.stringify(template)) as RoleTemplate; // no shared refs with callers
    const i = this.state.dispatchTemplates.findIndex((t) => t.id === template.id);
    if (i >= 0) this.state.dispatchTemplates[i] = copy;
    else this.state.dispatchTemplates.push(copy);
    this.saveSoon();
    return true;
  }

  /** Remove a template by id. `false` = there was nothing by that id. */
  removeDispatchTemplate(id: string): boolean {
    const before = this.state.dispatchTemplates.length;
    this.state.dispatchTemplates = this.state.dispatchTemplates.filter((t) => t.id !== id);
    if (this.state.dispatchTemplates.length === before) return false;
    this.saveSoon();
    return true;
  }

  /**
   * Write down one attention event quiet hours held (P2-E14-05b).
   *
   * FIFO at `SUPPRESSED_CAP`: append, drop from the front. Silently — a digest
   * losing its oldest line is the cap working, not a fault, and a warn per
   * event once the list is full would be a log flood every night.
   *
   * `saveSoon`, never a synchronous write: this runs on the event path, which
   * an overnight batch of them must not slow down.
   */
  /**
   * Returns WHAT WAS STORED, or null when nothing was (P2-E14-05c).
   *
   * Originally `void`, which was right while the digest only ever read the list
   * back. It does not: `notifications:suppressed` pushes a held record to a
   * drawer that is already open, and three of the paths below mean the record
   * the caller handed over is not the row this store now holds — it can be
   * dropped outright (unloadable, or a duplicate id), or kept as a CLAMPED copy
   * with shorter text. A push of the caller's object would put a row on screen
   * that the file does not contain, or one whose text is longer than what
   * persists, and `countSuppressed` would disagree with what the user can see.
   * So the caller pushes this, not its own argument.
   */
  recordSuppressed(e: SuppressedEvent): SuppressedEvent | null {
    if (!isSaneSuppressedEvent(e)) return null; // an unloadable record is not worth writing
    // Ids must stay unique because the digest CLEARS BY ID — a duplicate would
    // take the wrong digest row with it. The engine's counter makes that true in
    // the ordinary case; this covers the ones it cannot see (a clock stepped
    // backwards, a record replayed).
    if (this.state.suppressed.some((s) => s.id === e.id)) return null;
    const stored = clampSuppressed(e);
    this.state.suppressed.push(stored);
    if (this.state.suppressed.length > SUPPRESSED_CAP)
      this.state.suppressed.splice(0, this.state.suppressed.length - SUPPRESSED_CAP);
    this.saveSoon();
    // Evicted by its own arrival — only reachable if the cap were ever 0, but
    // answering "stored" about a row that is already gone is exactly the lie
    // this return value exists to stop telling.
    return this.state.suppressed.includes(stored) ? { ...stored } : null;
  }

  /** The held list, oldest first. Copies out — #483 renders it, never mutates it. */
  listSuppressed(): SuppressedEvent[] {
    return this.state.suppressed.map((e) => ({ ...e, actions: [...e.actions], ruleIds: [...e.ruleIds] }));
  }

  /** Just how many. The quiet-hours dialog wants the number, not 200 copies. */
  countSuppressed(): number {
    return this.state.suppressed.length;
  }

  /**
   * Clear held events — all of them, or the named ids (#483's "mark as read").
   *
   * Returns how many went, so a caller can tell "there was nothing" from "it
   * did not work".
   */
  clearSuppressed(ids?: readonly string[]): number {
    const before = this.state.suppressed.length;
    if (ids === undefined) this.state.suppressed = [];
    else {
      const drop = new Set(ids);
      this.state.suppressed = this.state.suppressed.filter((e) => !drop.has(e.id));
    }
    const gone = before - this.state.suppressed.length;
    if (gone > 0) this.saveSoon();
    return gone;
  }

  getUpdatePrefs(): UpdatePrefs {
    return { ...this.state.updates };
  }

  /** Merge-patch, for the reason the notification prefs are (review P1 #13). */
  setUpdatePrefs(p: Partial<UpdatePrefs>): void {
    this.state.updates = sanitizeUpdates({ ...this.state.updates, ...p }).value;
    this.saveSoon();
  }

  getServiceHealthPrefs(): ServiceHealthPrefs {
    return { ...this.state.health };
  }

  /** Merge-patch, like the update and notification prefs above. */
  setServiceHealthPrefs(p: Partial<ServiceHealthPrefs>): void {
    this.state.health = sanitizeHealth({ ...this.state.health, ...p }).value;
    this.saveSoon();
  }

  /** Phone push + webhook, non-secret half (P2-E14-06). */
  getPushPrefs(): PushPrefs {
    return { ...this.state.push };
  }

  /** Merge-patch, like every pref above it. */
  setPushPrefs(p: Partial<PushPrefs>): PushPrefs {
    this.state.push = sanitizePush({ ...this.state.push, ...p }).value;
    this.saveSoon();
    return { ...this.state.push };
  }

  // `getAutoTrust` / `setAutoTrust` went with the chip and the pre-write (#952).
  // The FIELD is still read off disk and written back (see `autoTrust` in the
  // sanitizer): dropping it would mean a migration to delete a boolean that costs
  // nothing and that a future provider-declared trust prompt would want back.

  getAutoLabels(): boolean {
    return this.state.autoLabels;
  }

  setAutoLabels(on: boolean): void {
    this.state.autoLabels = on;
    this.saveSoon();
  }

  getTaskLabelSize(): TaskLabelSize {
    return this.state.taskLabelSize;
  }

  setTaskLabelSize(size: TaskLabelSize): void {
    this.state.taskLabelSize = size;
    this.saveSoon();
  }

  getAiLabels(): boolean {
    return this.state.aiLabels;
  }

  getWaitingNotes(): boolean {
    return this.state.waitingNotes;
  }

  setWaitingNotes(on: boolean): void {
    this.state.waitingNotes = on;
    this.saveSoon();
  }

  /** The idle-note switch and threshold (#1618). */
  getIdleNotes(): IdleNoteSettings {
    return { ...this.state.idleNotes };
  }

  /** Answers what is now held: a ragged request keeps what it did not name. */
  setIdleNotes(next: Partial<IdleNoteSettings>): IdleNoteSettings {
    this.state.idleNotes = idleNoteSettingsOf(next, this.state.idleNotes);
    this.saveSoon();
    return this.getIdleNotes();
  }

  /** "Keep the computer awake while a session is working" (#1670). */
  getKeepAwake(): boolean {
    return this.state.keepAwake;
  }

  setKeepAwake(on: boolean): void {
    this.state.keepAwake = on;
    this.saveSoon();
  }

  /** "Tell me when a session keeps hitting the same failure" (#1668). */
  getRepeatedFailure(): RepeatedFailureSettings {
    return { ...this.state.repeatedFailure };
  }

  /** Answers what is now held: a ragged request keeps what it did not name. */
  setRepeatedFailure(next: unknown): RepeatedFailureSettings {
    this.state.repeatedFailure = repeatedFailureSettingsOf(next, this.state.repeatedFailure);
    this.saveSoon();
    return this.getRepeatedFailure();
  }

  /** The idle stretch already spent on this card (#1618), or undefined. */
  cardIdleNoteStretch(cardId: string): number | undefined {
    const v = this.state.sessions.find((s) => s.id === cardId)?.idleNoteStretch;
    return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
  }

  setCardIdleNoteStretch(cardId: string, at: number): void {
    const s = this.state.sessions.find((x) => x.id === cardId);
    if (!s || !Number.isFinite(at) || s.idleNoteStretch === at) return;
    s.idleNoteStretch = at;
    this.saveSoon();
  }

  /** "Suggest my next prompt" (#1635). */
  getPromptSuggestions(): boolean {
    return this.state.promptSuggestions;
  }

  setPromptSuggestions(on: boolean): void {
    this.state.promptSuggestions = on;
    this.saveSoon();
  }

  /** "Turn Remote Control on for every Claude session" (#1847). */
  getRemoteControlAuto(): boolean {
    return this.state.remoteControlAuto;
  }

  setRemoteControlAuto(on: boolean): void {
    this.state.remoteControlAuto = on;
    this.saveSoon();
  }

  /** Settings ▸ AIs ▸ Claude ▸ Extra command-line options (issue 1651). */
  getClaudeExtraArgs(): string[] {
    return [...this.state.claudeExtraArgs];
  }

  /** Stored as given: the caller (`settings:setClaudeExtraArgs`) has checked it. */
  setClaudeExtraArgs(lines: readonly string[]): void {
    this.state.claudeExtraArgs = [...lines];
    this.saveSoon();
  }

  /** "Open folder in editor"'s editor (#1608). */
  getEditor(): EditorPref {
    return { ...this.state.editor };
  }

  setEditor(pref: EditorPref): void {
    this.state.editor = editorPrefOf(pref);
    this.saveSoon();
  }

  /** Whether a session may start other sessions (#1800; a switch since issue 1922). */
  getStartedSessionsOn(): boolean {
    return this.state.startedSessionsOn;
  }

  setStartedSessionsOn(on: boolean): void {
    this.state.startedSessionsOn = on === true;
    this.saveSoon();
  }

  // ── PM sessions (issue 2143) ──────────────────────────────────────────────

  getPmSettings(): PmSettings {
    return pmSettingsOf({}, this.state.pmSettings);
  }

  setPmSettings(next: PmSettings): PmSettings {
    this.state.pmSettings = pmSettingsOf(next, this.state.pmSettings);
    this.saveSoon();
    return this.getPmSettings();
  }

  /** Every card with the PM role. */
  pmCards(): string[] {
    return this.state.sessions.filter((s) => s.pm === true).map((s) => s.id);
  }

  setCardPm(cardId: string, on: boolean): void {
    const s = this.state.sessions.find((x) => x.id === cardId);
    if (!s || (s.pm === true) === on) return;
    if (on) s.pm = true;
    else delete s.pm;
    this.saveSoon();
  }

  pmRecord(cardId: string): PmRecord | undefined {
    const r = this.state.pmRecords.find((x) => x.cardId === cardId);
    return r ? (JSON.parse(JSON.stringify(r)) as PmRecord) : undefined;
  }

  /** Nothing is kept for a card that is not there. */
  setPmRecord(record: PmRecord): void {
    if (!this.state.sessions.some((s) => s.id === record.cardId)) return;
    const copy = JSON.parse(JSON.stringify(record)) as PmRecord;
    this.state.pmRecords = [...this.state.pmRecords.filter((r) => r.cardId !== record.cardId), copy];
    this.saveSoon();
  }

  /** Who started this card's session (#1800), or undefined. */
  cardStartedBy(cardId: string): StartedBy | undefined {
    const b = this.state.sessions.find((s) => s.id === cardId)?.startedBy;
    return b ? { ...b } : undefined;
  }

  /** Write the link, or delete it with `undefined`; answers what is now held. */
  setCardStartedBy(cardId: string, by: StartedBy | undefined): StartedBy | undefined {
    const s = this.state.sessions.find((x) => x.id === cardId);
    if (!s) return undefined;
    if (!by && !s.startedBy) return undefined;
    if (by) s.startedBy = { ...by };
    else delete s.startedBy;
    this.saveSoon();
    return this.cardStartedBy(cardId);
  }

  /** What this card keeps for the sessions it started (issue 1865); empty for none. */
  cardKeptNews(cardId: string): KeptNews[] {
    const k = this.state.sessions.find((s) => s.id === cardId)?.keptNews;
    return k ? k.map((e) => ({ ...e })) : [];
  }

  /**
   * Write the list (capped), or delete it with an empty one. FALSE when the
   * card is not there: a starter whose card is gone has nobody to keep it for.
   */
  setCardKeptNews(cardId: string, list: readonly KeptNews[]): boolean {
    const s = this.state.sessions.find((x) => x.id === cardId);
    if (!s) return false;
    if (list.length === 0 && !s.keptNews) return true;
    if (list.length > 0) s.keptNews = keptNewsOf(list);
    else delete s.keptNews;
    this.saveSoon();
    return true;
  }

  /** The card's automatic waiting note (#1544 part 4), or undefined. */
  cardWaitingNote(cardId: string): SessionNote | undefined {
    const n = this.state.sessions.find((s) => s.id === cardId)?.waitingNote;
    return n ? { ...n } : undefined;
  }

  /** Write it, or delete it with `undefined`; answers what is now held. */
  setCardWaitingNote(cardId: string, note: SessionNote | undefined): SessionNote | undefined {
    const s = this.state.sessions.find((x) => x.id === cardId);
    if (!s) return undefined;
    if (!note && !s.waitingNote) return undefined; // nothing to clear: no save
    if (note) s.waitingNote = { ...note };
    else delete s.waitingNote;
    this.saveSoon();
    return this.cardWaitingNote(cardId);
  }

  setAiLabels(on: boolean): void {
    this.state.aiLabels = on;
    this.saveSoon();
  }

  getExperimentalFork(): boolean {
    return this.state.experimentalFork;
  }

  setExperimentalFork(on: boolean): void {
    this.state.experimentalFork = on;
    this.saveSoon();
  }

  getPerfCapture(): boolean {
    return this.state.perfCapture;
  }

  setPerfCapture(on: boolean): void {
    this.state.perfCapture = on;
    this.saveSoon();
  }

  /**
   * Geometry to restore for the current display arrangement. A saved position
   * on a missing display rescues to centered-on-primary (bounds: null).
   */
  restoreWindow(currentWorkAreas: Rectangle[]): WindowState {
    const w = this.state.window;
    if (!w) return { bounds: null, isMaximized: false };
    const fingerprint = displayFingerprint(currentWorkAreas);
    const sameArrangement = w.displayFingerprint === fingerprint;
    // A note earned on the arrangement we are booting INTO beats the last-saved
    // rectangle, and that gap is #864's persistence half: quit while the
    // monitors are asleep and the last save is the shoved primary position, but
    // the note for this arrangement still remembers where the window lived.
    // Only consulted when the arrangement differs — if it matches, the last
    // save was made on these very displays and is the better answer.
    const remembered = w.arrangements?.[fingerprint];
    // THE CLAMP (#1277), the same one the runtime restore applies: a rectangle
    // is only restored to if it is visible on a display that is attached now,
    // and one whose title bar is out of reach is slid back into it, size kept.
    // The same-arrangement branch used to skip the check altogether, on the
    // theory that a save made on these very displays must fit them — the write
    // path above shows how that theory fails. A note that is only the boot
    // rescue's default is not a place anybody chose (`looksLikeBootRescue`).
    const note =
      !sameArrangement && remembered && !looksLikeBootRescue(remembered.bounds, currentWorkAreas)
        ? clampIntoArrangement(remembered.bounds, currentWorkAreas)
        : null;
    if (note && remembered) return { bounds: note, isMaximized: remembered.isMaximized };
    const last = w.bounds ? clampIntoArrangement(w.bounds, currentWorkAreas) : null;
    if (last) return { bounds: last, isMaximized: w.isMaximized };
    return { bounds: null, isMaximized: w.isMaximized }; // rescue, keep maximized
  }

  /**
   * Bounds remembered per display arrangement (#864) — read by the runtime
   * restore when a display comes back. Deep-copied: callers must not be able to
   * edit the store's memory in place.
   */
  rememberedArrangements(): ArrangementMemories {
    const from = this.state.window?.arrangements ?? {};
    const out: ArrangementMemories = {};
    for (const [fp, entry] of Object.entries(from)) {
      out[fp] = { bounds: { ...entry.bounds }, isMaximized: entry.isMaximized };
    }
    return out;
  }

  /**
   * True when the loaded file came from a newer schema version than this build
   * understands. The workspace is usable in memory; nothing is persisted.
   */
  isReadOnly(): boolean {
    return this.readOnly;
  }

  /**
   * The duplicate conversation pointers this load untied (#539) — read once by
   * the app so it can say so on screen, since a repair the user cannot see is
   * indistinguishable from the bug it repairs.
   *
   * A copy, and `load()` is the only writer: this is a fact about the file that
   * was read, not a queue.
   */
  listUntangled(): UntangleChange[] {
    return this.untangleChanges.map((c) => ({ ...c }));
  }

  /**
   * The history repairs the user has not acknowledged yet (#539).
   *
   * A read-modify-write pair rather than add/remove methods: the dedupe, the cap
   * and the derived id are ONE policy and it lives in `HistoryRepairLog`, which
   * is the thing with tests about it. The store's job is that the list survives
   * a quit.
   */
  listHistoryRepairs(): HistoryRepairNotice[] {
    return this.state.historyRepairs.map((n) => ({ ...n }));
  }

  setHistoryRepairs(notices: HistoryRepairNotice[]): void {
    this.state.historyRepairs = notices
      .filter(isSaneHistoryRepair)
      .slice(0, MAX_HISTORY_REPAIR_NOTICES)
      .map((n) => ({ ...n })); // no shared refs with callers
    this.saveSoon();
  }

  /**
   * The pinned conversations of one folder (issue 1657), or of every folder
   * when none is named. Folders are compared the way `samePath` does, so a
   * folder pinned as `C:\work\app` is the one History asks about as
   * `c:/work/app`. One id pinned under two spellings answers once.
   */
  pinnedConversations(folder?: string): PinnedConversation[] {
    const seen = new Set<string>();
    const out: PinnedConversation[] = [];
    for (const f of this.state.pinnedConversations) {
      if (folder !== undefined && !samePath(f.folder, folder)) continue;
      for (const p of f.pins) {
        if (seen.has(p.nativeId)) continue;
        seen.add(p.nativeId);
        out.push({ ...p });
      }
    }
    return out;
  }

  /**
   * Pin or unpin one conversation (issue 1657). Answers whether anything
   * changed.
   *
   * UNPIN TAKES IT OUT OF EVERY FOLDER: an id names one conversation, and the
   * CLI re-files a conversation under a worktree when its agent enters one, so
   * the row asking to unpin may name a different folder than the pin was made
   * in. Pinning an id already pinned anywhere changes nothing.
   */
  setConversationPinned(folder: string, nativeId: string, pinned: boolean, now = Date.now()): boolean {
    if (!pinned) {
      let changed = false;
      for (const f of this.state.pinnedConversations) {
        const before = f.pins.length;
        f.pins = f.pins.filter((p) => p.nativeId !== nativeId);
        if (f.pins.length !== before) changed = true;
      }
      if (!changed) return false;
      this.state.pinnedConversations = this.state.pinnedConversations.filter((f) => f.pins.length > 0);
      this.saveSoon();
      return true;
    }
    if (!folder || folder.length > MAX_PIN_FOLDER_CHARS || !isConversationId(nativeId)) return false;
    if (this.state.pinnedConversations.some((f) => f.pins.some((p) => p.nativeId === nativeId))) return false;
    const at = this.state.pinnedConversations.findIndex((f) => samePath(f.folder, folder));
    const entry = at >= 0 ? this.state.pinnedConversations.splice(at, 1)[0] : { folder, pins: [] };
    // the newest pin last, and the oldest one dropped past the cap
    entry.pins = [...entry.pins, { nativeId, pinnedAt: now }].slice(-MAX_PINS_PER_FOLDER);
    // the folder pinned in most recently goes last, so the folder cap drops the stalest
    this.state.pinnedConversations = [...this.state.pinnedConversations, entry].slice(-MAX_PINNED_FOLDERS);
    this.saveSoon();
    return true;
  }

  /**
   * The folder these pins were made in is somewhere else now (issue 2190).
   * `where` answers a folder's new place, or `undefined` for one that stays.
   * What comes back takes just these pins to where they were.
   */
  movePinnedFolders(where: (folder: string) => string | undefined): () => () => void {
    const out: PinnedFolder[] = [];
    const moved: PinnedFolder[] = [];
    for (const f of this.state.pinnedConversations) {
      const to = where(f.folder);
      const folder = to !== undefined && to.length <= MAX_PIN_FOLDER_CHARS ? to : f.folder;
      if (folder !== f.folder) moved.push({ folder: f.folder, pins: [...f.pins] });
      const there = out.find((o) => samePath(o.folder, folder));
      if (!there) out.push({ folder, pins: f.pins });
      else there.pins = [...there.pins, ...f.pins].sort((a, b) => a.pinnedAt - b.pinnedAt).slice(-MAX_PINS_PER_FOLDER);
    }
    if (moved.length === 0) return () => () => {};
    this.state.pinnedConversations = out;
    this.saveSoon();
    return () => {
      const before = this.state.pinnedConversations;
      // one taken off or pinned elsewhere in the meantime is the user's
      const still = new Set(this.state.pinnedConversations.flatMap((f) => f.pins.map((p) => p.nativeId)));
      const back = moved.map((f) => ({ ...f, pins: f.pins.filter((p) => still.has(p.nativeId)) }));
      const ids = new Set(back.flatMap((f) => f.pins.map((p) => p.nativeId)));
      this.state.pinnedConversations = [
        ...this.state.pinnedConversations.map((f) => ({ ...f, pins: f.pins.filter((p) => !ids.has(p.nativeId)) })),
        ...back,
      ].filter((f) => f.pins.length > 0);
      this.saveSoon();
      return () => {
        this.state.pinnedConversations = before;
        this.saveSoon();
      };
    };
  }

  /**
   * Forget pins whose conversations are gone from disk (issue 1657). The
   * caller has checked; this only removes. Answers how many went.
   */
  dropPinnedConversations(nativeIds: readonly string[]): number {
    if (nativeIds.length === 0) return 0;
    const gone = new Set(nativeIds);
    let dropped = 0;
    for (const f of this.state.pinnedConversations) {
      const before = f.pins.length;
      f.pins = f.pins.filter((p) => !gone.has(p.nativeId));
      dropped += before - f.pins.length;
    }
    if (dropped === 0) return 0;
    this.state.pinnedConversations = this.state.pinnedConversations.filter((f) => f.pins.length > 0);
    this.saveSoon();
    return dropped;
  }

  /**
   * Whether saving is currently failing, for a window that wants to say so
   * (#207). The push is `onSaveState`; this is the read a window makes when it
   * opens, because a window that starts up mid-failure has missed the change.
   */
  saveState(): WorkspaceSaveState {
    return { failing: this.saveFailing, file: this.file };
  }

  /**
   * Write the workspace now. Returns whether the write LANDED (#1664): false
   * for a read-only store, a deferred save, and a write that threw. The quit
   * path logs it, so a restart that comes back stale can say whether the last
   * save before it ever reached the disk.
   */
  save(): boolean {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (this.readOnly) return false; // never downgrade a future-version file to ours
    // A damaged file that a failed set-aside left behind is still sitting at
    // `this.file`, and the rename below is what destroys it (#352). Nothing
    // pending is the normal case, and it answers instantly.
    //
    // A DEFERRAL IS NOT A FAILURE. This returns before the try, so a held-back
    // save never counts towards the streak below — deliberately (#207): the
    // hold is bounded, self-resolving, and ends in a save that works, so
    // counting it would flash a "saving is failing" notice at a user whose
    // saving is about to be fine. When the hold gives up and the disk really is
    // broken, the write below fails on its own and IS counted — which is how
    // #352's give-up reaches the screen, in the only case where it means
    // something to the person looking at it.
    if (!this.rescuePostMortem()) return false;
    const tmp = `${this.file}.tmp`;
    const body = JSON.stringify(this.state, null, 2);
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      // flushed before the rename: a system crash must never leave the new
      // name on a file whose bytes never reached the disk (#1410)
      writeFileDurable(this.file, tmp, body);
    } catch (err) {
      this.saveFailed(err);
      return false;
    }
    this.saveSucceeded();
    this.keepBackup(body);
    return true;
  }

  /**
   * After a save lands, keep what the file held BEFORE it as
   * `workspace.json.bak` (#1410) — the copy `load()` falls back to when the
   * main file cannot be read.
   *
   * Only ever bytes this run KNOWS are good: the file `load()` read cleanly, or
   * a body this store wrote itself. A file that would not load is never
   * promoted to the backup. Written after the main save, not before, so a
   * failing disk keeps exactly the failure semantics it had (#207); the backup
   * is a second line, and its own failure is said once and never retried.
   */
  private keepBackup(body: string): void {
    const previous = this.backupBody;
    this.backupBody = body;
    if (previous === null || previous === this.backupWritten) return;
    const bak = backupPathOf(this.file);
    try {
      writeFileDurable(bak, `${bak}.tmp`, previous);
      this.backupWritten = previous;
    } catch (err) {
      if (this.backupWarned) return;
      this.backupWarned = true;
      this.warn('could not keep the workspace backup — saving itself is unaffected', {
        backup: bak,
        error: errorText(err),
      });
    }
  }

  /**
   * The write threw (#165, #207).
   *
   * Persistence is best-effort — never take the app down (fail-open, P6). But
   * it was also SILENT, and this is the write that carries the whole layout:
   * every card, every group, every popped-out window. A failure here means the
   * next launch quietly restores a stale workspace with no hint as to why,
   * which is indistinguishable from the app forgetting on purpose.
   *
   * Two things happen, and the order matters less than the reason for each.
   *
   * **It is tried again.** The usual cause on Windows is a scanner or an
   * indexer holding the file for a moment (EPERM/EBUSY), and that is over in
   * well under a second. Without a retry the run's work sat unsaved until the
   * user happened to change something else — and with the app idle, that could
   * be never. Retries back off (1s, 2s, 4s… to `MAX_SAVE_RETRY_MS`) and do not
   * stop, because they are the only thing that can still save this run's work
   * AND the only thing that can notice the disk recovering. One small write
   * every ten seconds on an unref'd timer is a price worth paying for both.
   *
   * **After `SAVE_FAILURES_BEFORE_NOTICE` in a row it goes on screen.** Not on
   * the first: with the backoff above, a streak of three means saving has been
   * failing for about three seconds, which no transient handle survives. That
   * threshold is the whole difference between a notice that means something and
   * a banner that blinks at every anti-virus scan.
   */
  private saveFailed(err: unknown): void {
    this.saveFailures++;
    const error = errorText(err);
    // #165's line, unchanged, and still said the first time. Not repeated per
    // retry: a disk that has stopped taking writes would otherwise fill the log
    // with one identical line every ten seconds for the life of the process.
    if (this.saveFailures === 1)
      this.warn('workspace save failed — this run will not be restored', { error });
    if (!this.saveFailing && this.saveFailures >= SAVE_FAILURES_BEFORE_NOTICE) {
      this.saveFailing = true;
      this.warn('workspace saving keeps failing — saying so on screen', {
        error,
        attempts: this.saveFailures,
      });
      this.announceSaveState();
    }
    this.saveRetryMs = Math.min(
      this.saveRetryMs > 0 ? this.saveRetryMs * 2 : SAVE_RETRY_MS,
      MAX_SAVE_RETRY_MS
    );
    this.saveTimer = setTimeout(() => this.save(), this.saveRetryMs);
    this.saveTimer.unref?.();
  }

  /** The write landed. Silent on the overwhelmingly common path — there is
   *  nothing to undo and nothing to say. */
  private saveSucceeded(): void {
    const attempts = this.saveFailures;
    if (attempts === 0) return;
    this.clearSaveFailures();
    this.info('workspace saving recovered — this run will be restored after all', { attempts });
  }

  /**
   * Forget a failure streak, telling anyone watching if the SURFACED answer
   * changed. Recovery is the half of #207 the read-only notice never needed:
   * that condition lasts the whole run by definition, this one is expected to
   * end, and a notice that outlives its condition teaches people to ignore
   * notices.
   *
   * **No minimum display time, deliberately.** Saving that is genuinely
   * intermittent can raise the notice and drop it again — and in a popped-out
   * window that costs a dockview re-layout and a terminal re-fit each way (see
   * `WorkspaceNoticeBanner`). Holding the notice up for a grace period would
   * smooth that, and was rejected: it would mean `saveState()` reporting
   * `failing: true` over a store that is saving perfectly well, which is the
   * same class of lie this whole item exists to remove. Flapping is also
   * information — "your disk is intermittent" is worth seeing — and the
   * threshold already costs three consecutive failures, so the cycle floor is
   * seconds, not a strobe.
   */
  private clearSaveFailures(): void {
    this.saveFailures = 0;
    this.saveRetryMs = 0;
    if (!this.saveFailing) return;
    this.saveFailing = false;
    this.announceSaveState();
  }

  /** Tell the listener, without the telling ever becoming the failure (P6) —
   *  the same rule `warn` follows, for the same reason: this is called from
   *  inside `save()`, and a throw here would be a notice that costs a write. */
  private announceSaveState(): void {
    try {
      this.onSaveState?.(this.saveState());
    } catch {
      // a window that cannot be told is a missing notice; a save that dies
      // trying to tell it is the data loss the notice exists to report
    }
  }

  saveSoon(): void {
    if (this.readOnly) return;
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.save(), 500);
    this.saveTimer.unref?.();
  }
}

/**
 * What a sanitizer produced, plus the field names it had to step in on (#344).
 *
 * The sanitizers stay pure and stay the single place that knows what "usable"
 * means; `load()` is the only caller that turns a repair into a log line —
 * `setNotificationPrefs`/`setUpdatePrefs` run the same code on live IPC input,
 * where a rejected field is the API working, not a file going wrong.
 */
interface Repaired<T> {
  value: T;
  /** field names that were present but unusable — empty means nothing moved */
  repaired: string[];
}

/**
 * Is `key` present in `o` but of the wrong type — i.e. a REPAIR rather than a
 * default? `undefined` and `null` are "not saved" and never count: a first
 * launch, an older file that predates a field, and an explicit null all mean
 * the same thing to the reader, and warning about them would make every launch
 * noisy for nothing.
 */
function wrongType(o: object, key: string, type: 'string' | 'boolean'): boolean {
  const v = (o as Record<string, unknown>)[key];
  return v !== undefined && v !== null && typeof v !== type;
}

/** A warn `load()` decided on, emitted once the load is over. See `load()`. */
interface LoadNote {
  msg: string;
  fields?: LogFields;
}

/**
 * A post-mortem that has not made it to disk yet — the record `rescuePostMortem`
 * works from (#352). Its mere existence means "the damaged file must not be
 * overwritten yet".
 */
interface PendingPostMortem {
  /** the stamp the load picked, so the copy is named for WHEN the damage was
   *  found rather than for whenever the disk finally cooperated */
  stamp: string;
  /** the damaged file's bytes, when the read succeeded and they were small
   *  enough to hold; null means the rescue has to work from the file itself */
  bytes: Buffer | null;
  /** saves held back so far; see `MAX_RESCUE_ATTEMPTS` */
  attempts: number;
}

/** One way of getting a post-mortem onto disk: what to call it in the log, and
 *  what to do. See `retrySetAside`. */
type Route = [how: string, put: (dest: string) => void];

/**
 * Write `bytes` to a name nothing has used, leaving no half-file behind if the
 * write dies partway.
 *
 * Necessary because an `ENOSPC` two thirds of the way through leaves a
 * TRUNCATED post-mortem on the honest name — worse than none, and it would push
 * the route that does work onto `.2`.
 *
 * Whether the name was free BEFORE the attempt is what makes the cleanup safe,
 * and checking it is not paranoia: `wx` cannot truncate an existing file, but
 * it does not always come back as `EEXIST` either — Windows answers an existing
 * hidden or read-only file with `EPERM`/`EACCES`. Deleting on that would make
 * this the one function in the file that destroys a post-mortem it found.
 */
function writeNew(dest: string, bytes: Buffer): void {
  const wasFree = !fs.existsSync(dest);
  try {
    fs.writeFileSync(dest, bytes, { flag: 'wx' });
  } catch (err) {
    if (wasFree && (err as NodeJS.ErrnoException).code !== 'EEXIST') {
      try {
        fs.rmSync(dest, { force: true });
      } catch {
        // the disk is refusing everything; the throw below is the report
      }
    }
    throw err;
  }
}

/** How many ids one log line may name before it just carries the count. */
const MAX_LISTED_IDS = 20;

/**
 * How many `workspace.json.corrupt-<stamp>` post-mortems are kept beside the
 * workspace file (#349). Five, matching the log sink's rotated-file default for
 * the same reason: enough history to see a repeating failure, bounded so one
 * cannot fill a disk. Each is a few KB. Which five: see `pruneSetAsides`.
 */
const MAX_SET_ASIDES = 5;

/** Names `pruneSetAsides` will act on — the stamp `setAsideCorruptFile` writes,
 *  with the optional collision suffix. Anything else in that namespace is a
 *  human's file and is never touched. */
const STAMPED_SUFFIX = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z(\.\d)?$/;

/** Names tried for one set-aside before giving up: the stamp, then `.2`…`.9`. */
const MAX_STAMP_ATTEMPTS = 9;

/**
 * How many saves may be held back while a failed set-aside is retried (#352),
 * one attempt per save — a budget in SAVES, not in seconds, so a churny run
 * spends it faster than a quiet one (the retry timer only sets the floor:
 * roughly two to five seconds of grace for a transient handle). After that the
 * live workspace wins, because "never saves again" is a worse failure than "no
 * post-mortem".
 *
 * Reaching this is already unlikely to cost anything: a directory that refuses
 * to take a copy, a write and a rename will refuse the save's own tmp file too.
 */
const MAX_RESCUE_ATTEMPTS = 5;

/** Spacing of those retries — long enough that a busy scanner can finish. */
const RESCUE_RETRY_MS = 1000;

/**
 * Consecutive failed saves before the user is told on screen (#207).
 *
 * THREE, not one. A single EPERM/EBUSY from a backup agent or an indexer
 * touching `workspace.json` for a moment is an ordinary event on Windows and
 * the very next save works — a banner for that would be noise, and noise is
 * how a warning stops being read. With the backoff below, a third consecutive
 * failure means saving has been failing for roughly three seconds, which no
 * momentary handle survives.
 */
const SAVE_FAILURES_BEFORE_NOTICE = 3;

/** First retry after a failed save; doubles each time up to the cap. */
const SAVE_RETRY_MS = 1000;

/**
 * The slowest the retry gets. Retrying does not stop while saving is broken —
 * it is what eventually saves the run's work, and what notices the disk
 * recovering so the notice can come down — so the cadence has to settle
 * somewhere that costs nothing. Ten seconds is also the longest a user should
 * wait to see the banner clear after they fix whatever it was.
 */
const MAX_SAVE_RETRY_MS = 10_000;

/**
 * The largest unreadable workspace file whose bytes are pinned in memory while
 * the set-aside is retried (#352). A real one is a few KB; something orders of
 * magnitude bigger is not worth carrying for the life of the process, and the
 * copy/move routes rescue it without any bytes at all.
 */
const MAX_HELD_POST_MORTEM_BYTES = 4 * 1024 * 1024;

/** How many failures one log field spells out; the rest are just counted. Lower
 *  than `MAX_LISTED_IDS` because each of these is a whole error string. */
const MAX_LISTED_ERRORS = 3;

/** What each list costs the user when entries in it cannot be read. */
type SaneList =
  | 'session'
  | 'group'
  | 'rule'
  | 'dispatch template'
  | 'held notification'
  | 'history repair notice'
  | 'project'
  | 'pinned conversation folder';

const LOST: Record<SaneList, string> = {
  session: 'those cards do not come back',
  group: 'any sessions in them load ungrouped',
  rule: 'those notifications stop firing',
  // Names the floor rather than the loss, because there IS a floor: the three
  // built-ins are code, so a user who loses every template of their own can
  // still dispatch (#946).
  'dispatch template': 'those dispatch targets go back to the built-in three',
  'held notification': 'they will not appear in the missed-events digest',
  'history repair notice':
    'you will not be told which card had its conversation changed — the change itself stands',
  project: 'those projects leave the sessions list; their sessions stay, as plain sessions',
  'pinned conversation folder':
    'those conversations are no longer pinned in History; the conversations themselves are untouched',
};

/**
 * Keep the entries of a persisted list this build can actually use, noting what
 * was thrown away (#344).
 *
 * Absent or `null` is an empty workspace, not a repair — a first launch must
 * stay silent. A non-list where a list belongs IS one, and the LOUDER of the
 * two: it costs the user everything the list held, not some of it.
 */
function keepSane<T>(
  raw: unknown,
  sane: (v: unknown) => v is T,
  what: SaneList,
  note: (msg: string, fields?: LogFields) => void
): T[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    note(`the ${what} list in the workspace file was not a list — ignoring all of it; ${LOST[what]}`);
    return [];
  }
  const kept = (raw as unknown[]).filter(sane);
  if (kept.length < raw.length)
    note(
      `some ${what} entries in the workspace file were unusable and were dropped — ${LOST[what]}`,
      { dropped: raw.length - kept.length, kept: kept.length }
    );
  return kept;
}

/** A project record this build can draw (#1637). */
export function isSaneProject(p: unknown): p is ProjectRecord {
  const x = p as Partial<ProjectRecord>;
  return (
    typeof x?.id === 'string' &&
    x.id.length > 0 &&
    typeof x.name === 'string' &&
    x.name.trim().length > 0 &&
    typeof x.color === 'string' &&
    typeof x.commonDir === 'string' &&
    x.commonDir.length > 0 &&
    typeof x.primaryPath === 'string' &&
    Array.isArray(x.hiddenWorktrees) &&
    // the #1506 settings are repaired, not judged here (`saneProjectSettings`)
    x.hiddenWorktrees.every((h) => typeof h === 'string')
  );
}

/**
 * One card per repo: a hand-edited file (or a race between two Open project
 * dialogs) could carry two records for one common dir, and two cards would
 * each claim the same sessions. The first one in the list wins.
 */
/**
 * The projects and their groups as they are kept (#1801), from what a file
 * held: the groups made sane (`sanitizeProjectGroups`: a project that is gone
 * is dropped, a group left empty is dropped, a project in two groups stays in
 * the first), and the projects put in the order that keeps each group's
 * members together. With no groups the projects come back exactly as given.
 */
function projectsAndGroupsOf(
  projects: ProjectRecord[],
  rawGroups: unknown
): { projects: ProjectRecord[]; projectGroups: ProjectGroupRecord[] } {
  const palette = GROUP_PALETTE as readonly string[];
  const groups = sanitizeProjectGroups(
    rawGroups,
    projects.map((p) => p.id),
    (c) => typeof c === 'string' && palette.includes(c.toLowerCase()),
    GROUP_PALETTE[0]
  );
  if (groups.length === 0) return { projects, projectGroups: [] };
  const a = arrange(
    projects.map((p) => p.id),
    groups
  );
  const byId = new Map(projects.map((p) => [p.id, p]));
  return {
    projects: flatten(a).flatMap((id) => {
      const p = byId.get(id);
      return p ? [p] : [];
    }),
    projectGroups: a.groups,
  };
}

function dedupeProjects(list: ProjectRecord[]): ProjectRecord[] {
  const seen = new Set<string>();
  const ids = new Set<string>();
  const palette = GROUP_PALETTE as readonly string[];
  return list
    .filter((p) => {
      const k = pathKey(p.commonDir);
      // one record per repo, and one per id: two cards sharing an id would
      // share a React key and each edit would land on whichever came first
      if (seen.has(k) || ids.has(p.id)) return false;
      seen.add(k);
      ids.add(p.id);
      return true;
    })
    .map((p, i) =>
      // a hand-edited colour reaches CSS otherwise (#1637 review): off the
      // palette, the record takes a palette colour instead of being dropped
      palette.includes(p.color.toLowerCase())
        ? p
        : { ...p, color: palette[i % palette.length] }
    )
    .map(saneProjectSettings);
}

/** A list of short strings, or nothing: what every project list setting is on disk. */
function stringList(v: unknown, keep: (s: string) => boolean): string[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const out = v.filter((x): x is string => typeof x === 'string' && keep(x)).slice(0, PROJECT_LIST_MAX);
  return out.length > 0 ? [...new Set(out)] : undefined;
}

/**
 * The #1506 settings on a project, repaired rather than dropped: a hand-edited
 * entry that is not a path inside the checkout (an absolute path, a `..`) is
 * left out, and the project keeps everything else. The copy and share lists
 * are joined onto the checkout and the new worktree, so that check is the one
 * that matters.
 */
function saneProjectSettings(p: ProjectRecord): ProjectRecord {
  const {
    made: rawMade,
    copyFiles: rawCopy,
    sharedDirs: rawShared,
    setupCommand: rawSetup,
    baseRef: rawBase,
    worktreeRoot: rawRoot,
    purposes: rawPurposes,
    worktreeOrder: rawOrder,
    pmCopyInRepo: rawCopyInRepo,
    ...rest
  } = p;
  const made = stringList(rawMade, (s) => s.length > 0 && s.length <= 1024);
  const copyFiles = stringList(rawCopy, isInsideRelative)?.map(cleanRelative);
  const sharedDirs = stringList(rawShared, isInsideRelative)?.map(cleanRelative);
  const setupCommand =
    typeof rawSetup === 'string' && rawSetup.trim() !== '' ? clipCodeUnits(rawSetup, SETUP_COMMAND_MAX) : undefined;
  const baseRef = typeof rawBase === 'string' && rawBase.trim() !== '' ? rawBase : undefined;
  const worktreeRoot = typeof rawRoot === 'string' && rawRoot.trim() !== '' ? rawRoot : undefined;
  const purposes = purposeMap(rawPurposes);
  // issue 1869: a hand-edited order is repaired, never the reason a project is lost
  const worktreeOrder = worktreeOrderOf(rawOrder);
  return {
    ...rest,
    ...(baseRef ? { baseRef } : {}),
    ...(worktreeRoot ? { worktreeRoot } : {}),
    ...(made ? { made } : {}),
    ...(copyFiles ? { copyFiles } : {}),
    ...(sharedDirs ? { sharedDirs } : {}),
    ...(setupCommand ? { setupCommand } : {}),
    ...(purposes ? { purposes } : {}),
    ...(worktreeOrder ? { worktreeOrder } : {}),
    // issue 2143: it writes a file into the repository, so only a literal `true` turns it on
    ...(rawCopyInRepo === true ? { pmCopyInRepo: true as const } : {}),
  };
}

/** What each made worktree is for (#1638): short strings keyed by a path key. */
function purposeMap(v: unknown): Record<string, string> | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, PROJECT_LIST_MAX)) {
    if (k.length > 0 && k.length <= 1024 && typeof x === 'string' && x.trim() !== '') out[k] = clipCodeUnits(x, 200);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** A project record with every list copied, so a caller's edit never reaches the store. */
function copyProject(p: ProjectRecord): ProjectRecord {
  return {
    ...p,
    hiddenWorktrees: [...p.hiddenWorktrees],
    ...(p.made ? { made: [...p.made] } : {}),
    ...(p.copyFiles ? { copyFiles: [...p.copyFiles] } : {}),
    ...(p.sharedDirs ? { sharedDirs: [...p.sharedDirs] } : {}),
    ...(p.purposes ? { purposes: { ...p.purposes } } : {}),
    ...(p.worktreeOrder ? { worktreeOrder: [...p.worktreeOrder] } : {}),
  };
}

/** The app-wide project settings as read off disk: only a string folder survives. */
export function projectDefaultsOf(raw: unknown): { worktreeRoot?: string } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as { worktreeRoot?: unknown };
  return typeof r.worktreeRoot === 'string' && r.worktreeRoot.trim() !== ''
    ? { worktreeRoot: r.worktreeRoot.slice(0, 1024) }
    : {};
}

/** A pinned folder this build can use (issue 1657): a folder string and a list. */
function isSanePinnedFolder(v: unknown): v is PinnedFolder {
  const x = v as Partial<PinnedFolder> | null;
  return (
    typeof x?.folder === 'string' &&
    x.folder.length > 0 &&
    x.folder.length <= MAX_PIN_FOLDER_CHARS &&
    Array.isArray(x.pins)
  );
}

/**
 * Pinned folders as read off the file (issue 1657): only real conversation
 * ids with a usable time, each id once across the whole list, each folder
 * capped, empty folders gone, and the folder count capped (oldest first out).
 * Named fields only: nothing else off a hand-editable file rides along.
 */
export function pinnedFoldersOf(folders: readonly PinnedFolder[]): PinnedFolder[] {
  const seen = new Set<string>();
  const out: PinnedFolder[] = [];
  for (const f of folders) {
    const pins: PinnedConversation[] = [];
    for (const p of f.pins as unknown[]) {
      const x = p as Partial<PinnedConversation> | null;
      if (typeof x?.nativeId !== 'string' || !isConversationId(x.nativeId)) continue;
      if (typeof x.pinnedAt !== 'number' || !Number.isFinite(x.pinnedAt)) continue;
      if (seen.has(x.nativeId)) continue;
      seen.add(x.nativeId);
      pins.push({ nativeId: x.nativeId, pinnedAt: x.pinnedAt });
    }
    if (pins.length > 0) out.push({ folder: f.folder, pins: pins.slice(-MAX_PINS_PER_FOLDER) });
  }
  return out.slice(-MAX_PINNED_FOLDERS);
}

function isSaneSession(s: unknown): s is PersistedSession {
  const x = s as Partial<PersistedSession>;
  return (
    typeof x?.id === 'string' &&
    typeof x?.identity?.folder === 'string' &&
    typeof x?.identity?.providerId === 'string' &&
    typeof x?.layoutSlot === 'number'
  );
}

/**
 * A card's parked conversations as read off the file (#1294): only
 * provider-id-shaped keys, only entries with a real conversation id, lineages
 * through the same sanitizer as the head's. An entry under the AI the card is
 * ON is dropped as well — that AI's conversation is the head, and a second copy
 * here would be the one a switch away overwrites the head with.
 */
function sanitizeParked(v: unknown, currentProvider: string): Record<string, PersistedParked> | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: Record<string, PersistedParked> = {};
  for (const [providerId, raw] of Object.entries(v as Record<string, unknown>)) {
    if (!isProviderIdShape(providerId) || providerId === currentProvider) continue;
    if (!raw || typeof raw !== 'object') continue;
    const p = raw as Partial<PersistedParked>;
    if (typeof p.nativeSessionId !== 'string' || !p.nativeSessionId) continue;
    // Named fields only — nothing else off a hand-editable file rides along to
    // the renderer when the conversation is put back.
    const usage = p.usage && typeof p.usage === 'object' && ['input', 'output', 'cacheRead', 'cacheCreate'].every((k) => typeof (p.usage as Record<string, unknown>)[k] === 'number') ? p.usage : undefined;
    out[providerId] = {
      nativeSessionId: p.nativeSessionId,
      nativeSessionLineage: sanitizeLineage(p.nativeSessionLineage),
      cededNativeIds: sanitizeLineage(p.cededNativeIds),
      parkedAt: typeof p.parkedAt === 'string' ? p.parkedAt : '',
      ...(usage ? { usage } : {}),
      ...(typeof p.model === 'string' ? { model: p.model } : {}),
      ...(p.cliCost && typeof p.cliCost === 'object' ? { cliCost: p.cliCost } : {}),
      ...withConversationSettings(p.conversationSettings),
    };
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Longest model or effort id kept off the file: ids, not prose. */
const MAX_SETTING_ID = 200;

/**
 * Kept conversation settings as read off the file (#1317): a conversation id
 * and short string ids, nothing else. Anything ragged is dropped — which is
 * the agent's defaults, today's behaviour, never an error.
 */
export function sanitizeConversationSettings(v: unknown): ConversationSettings | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  const id = (x: unknown): string | undefined =>
    typeof x === 'string' && x.trim() && x.length <= MAX_SETTING_ID ? x : undefined;
  if (!id(o.conversation)) return undefined;
  const model = id(o.model);
  const effort = id(o.effort);
  if (!model && !effort) return undefined;
  return { conversation: o.conversation as string, ...(model ? { model } : {}), ...(effort ? { effort } : {}) };
}

function withConversationSettings(v: unknown): { conversationSettings?: ConversationSettings } {
  const s = sanitizeConversationSettings(v);
  return s ? { conversationSettings: s } : {};
}

/** A card's switch marks as read off the file: the sane ones, newest kept. */
function sanitizeAiSwitches(v: unknown): AiSwitchMark[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const kept = v.filter(isSaneAiSwitchMark).slice(-MAX_AI_SWITCHES);
  return kept.length > 0 ? kept : undefined;
}

function isSaneGroup(g: unknown): g is PersistedGroup {
  const x = g as Partial<PersistedGroup>;
  return typeof x?.id === 'string' && typeof x?.name === 'string' && typeof x?.color === 'string';
}

/**
 * Stand-in name for a group that arrived nameless (#327). Hardcoded English
 * like the rest of main (see `app-menu.ts`) — i18n lives in the renderer, and
 * this is DATA on its way into the store, not a rendered label.
 */
export const PLACEHOLDER_GROUP_NAME = 'Untitled group';

/**
 * Give a blank-named group a name on the way in (#327).
 *
 * `groups:create` and `groups:update` have always refused an empty name, so
 * this cannot come from the app — but a hand-edited or half-written
 * `workspace.json` can still carry `name: ""`, and the group's name IS its
 * button in the sessions rail: blank renders zero-width, and double-click to
 * rename lands on nothing. The invariant "no group has a blank name" has to
 * hold on the way in too, not only on the write paths.
 *
 * REPAIR, not reject. Dropping the group would take its membership with it —
 * every session inside it silently degrades to ungrouped (see the dangling-id
 * mapping in `load`) — so one bad field would cost the user real structure.
 * Fail-open (P6): the same call this file makes for a bad window rectangle or
 * a nonsense notification pref, which are sanitized rather than fatal.
 *
 * Only a BLANK name is touched. Padding is left exactly as written: the write
 * path trims, but a name with spaces around it still renders and still has
 * something to grab, and rewriting a user's file beyond the defect is not this
 * function's business.
 */
function repairGroupName(g: PersistedGroup): PersistedGroup {
  return g.name.trim().length > 0 ? g : { ...g, name: PLACEHOLDER_GROUP_NAME };
}

/** Which of `keys` are present in `o` but the wrong type, in the order given. */
function badFields(o: object, keys: readonly [string, 'string' | 'boolean'][]): string[] {
  return keys.filter(([k, t]) => wrongType(o, k, t)).map(([k]) => k);
}

/** A storable `speakVoice` (#1390): a non-empty string no longer than any real
 *  voice URI. Anything else is dropped and the OS default speaks. */
function isVoiceName(v: unknown): v is string {
  return typeof v === 'string' && v.trim().length > 0 && v.length <= 512;
}

function sanitizeNotifications(n: unknown): Repaired<NotificationPrefs> {
  // A whole block that is not an object (an ARRAY is not one either) loses
  // every setting in it at once, so it is named as one repair rather than
  // field by field.
  if (typeof n !== 'object' || n === null || Array.isArray(n))
    return { value: { enabled: true }, repaired: n == null ? [] : ['notifications'] };
  const x = n as Partial<NotificationPrefs>;
  const usable = isUsableQuietWindow(x.quietStart, x.quietEnd);
  return {
    value: {
      enabled: x.enabled !== false,
      osToasts: x.osToasts === true, // default OFF
      sounds: x.sounds === true, // default OFF (P2-E14-05a)
      speak: x.speak === true, // default OFF
      // default ON (#1267): absent is a file from before the field, and the
      // owner chose ON for everyone, existing workspaces included
      needsYouSound: x.needsYouSound !== false,
      // #1390: a voice name is free text from the OS, so the only test is
      // "a non-empty string of a sane length"; absent is the OS default
      ...(isVoiceName(x.speakVoice) ? { speakVoice: x.speakVoice } : {}),
      // The window is all-or-nothing (P2-E14-05b), and the test is the SAME one
      // the dialog and the evaluator use: both ends present, both parseable,
      // and not equal. Half a window is not a window — a `quietEnd` sitting
      // alone would read as "configured" to anyone inspecting the file while
      // silencing nothing. Neither is `"10pm"`, which used to survive here, nor
      // an equal pair, which is a window of zero length wearing the costume of
      // a 24-hour one.
      ...(usable ? { quietStart: x.quietStart, quietEnd: x.quietEnd } : {}),
    },
    repaired: [
      ...badFields(n, [
        ['enabled', 'boolean'],
        ['osToasts', 'boolean'],
        ['sounds', 'boolean'],
        ['speak', 'boolean'],
        ['needsYouSound', 'boolean'],
        ['speakVoice', 'string'],
        ['quietStart', 'string'],
        ['quietEnd', 'string'],
      ]),
      // Everything the all-or-nothing rule above THREW AWAY, named — #344's
      // rule is that no repair is silent, and the two interesting cases are
      // both silent without this: a string that is not "HH:MM" (which
      // `badFields` cannot see, since it IS a string), and a perfectly good
      // time dropped because its partner was missing or unusable.
      //
      // Cannot double-report: `badFields` fires only for a non-string, and the
      // filter below requires a string.
      ...(usable
        ? []
        : (['quietStart', 'quietEnd'] as const).filter((k) => typeof x[k] === 'string')),
      // a voice that IS a string but not a usable one (empty, absurdly long)
      ...(typeof x.speakVoice === 'string' && !isVoiceName(x.speakVoice) ? ['speakVoice'] : []),
    ],
  };
}

/**
 * Update prefs, read tolerantly (P2-E19-03).
 *
 * `autoCheck` defaults ON, the same "!== false" shape as `autoTrust`. The two
 * string fields are dropped unless they really are non-empty strings: a
 * `skippedVersion` of `null` from a hand-edited file must not become the string
 * "null" and quietly suppress a release nobody skipped.
 */
function sanitizeUpdates(u: unknown): Repaired<UpdatePrefs> {
  if (typeof u !== 'object' || u === null || Array.isArray(u))
    return { value: { autoCheck: true }, repaired: u == null ? [] : ['updates'] };
  const x = u as Partial<UpdatePrefs>;
  const value: UpdatePrefs = {
    autoCheck: x.autoCheck !== false,
    // #1380 — the OPPOSITE default to `autoCheck`, and deliberately so: only a
    // literal `true` opts in. A file that predates the field, or a hand-edit
    // that mangled it, leaves the install on production releases, which is the
    // direction to be wrong in. Off is written as ABSENT, so a file that never
    // opted in looks exactly as it did before the field existed.
    ...(x.betaChannel === true ? { betaChannel: true } : {}),
    // Bounded: the value arrives over IPC from the renderer, and every other
    // sanitizer in this file refuses to write something arbitrary to disk. A
    // version string is never anywhere near this long.
    ...(typeof x.skippedVersion === 'string' && x.skippedVersion
      ? { skippedVersion: x.skippedVersion.slice(0, 64) }
      : {}),
    ...(typeof x.lastCheck === 'string' && x.lastCheck ? { lastCheck: x.lastCheck } : {}),
    // E19-04's handshake. Bounded like `skippedVersion`, and an empty string
    // drops the key entirely — that is how `resolveHandshake` clears it, so
    // "cleared" has to mean absent on disk rather than a lingering `""`.
    ...(typeof x.pendingUpdateVersion === 'string' && x.pendingUpdateVersion
      ? { pendingUpdateVersion: x.pendingUpdateVersion.slice(0, 64) }
      : {}),
  };
  return {
    value,
    repaired: badFields(u, [
      ['autoCheck', 'boolean'],
      ['betaChannel', 'boolean'],
      ['skippedVersion', 'string'],
      ['lastCheck', 'string'],
      ['pendingUpdateVersion', 'string'],
    ]),
  };
}

/**
 * Service-health prefs (P2-E14-07). `poll` defaults ON, the `!== false` shape
 * `autoCheck` and `autoTrust` use: a file that predates this field, or one a
 * hand-edit mangled, leaves the feature working rather than silently off.
 */
function sanitizeHealth(h: unknown): Repaired<ServiceHealthPrefs> {
  if (typeof h !== 'object' || h === null || Array.isArray(h))
    return { value: { poll: true }, repaired: h == null ? [] : ['health'] };
  const x = h as Partial<ServiceHealthPrefs>;
  return { value: { poll: x.poll !== false }, repaired: badFields(h, [['poll', 'boolean']]) };
}

/**
 * Phone push + webhook prefs (P2-E14-06). Both switches default **OFF**, the
 * opposite of `poll` and `autoCheck` above and deliberately so: those default
 * on because the feature is harmless and useful; these send data to a
 * third-party service, and a mangled field must never be the reason something
 * left the machine.
 *
 * A field that could hold a SECRET is not read here at all — a hand-edited file
 * with a `topic` in it contributes nothing, because this shape has nowhere to
 * put one.
 */
function sanitizePush(p: unknown): Repaired<PushPrefs> {
  if (typeof p !== 'object' || p === null || Array.isArray(p))
    return { value: { ...DEFAULT_PUSH_PREFS }, repaired: p == null ? [] : ['push'] };
  const x = p as Partial<PushPrefs>;
  const service = x.service === 'pushover' ? 'pushover' : 'ntfy';
  return {
    value: {
      push: x.push === true,
      service,
      webhook: x.webhook === true,
      ...(typeof x.ntfyServer === 'string' && x.ntfyServer ? { ntfyServer: x.ntfyServer } : {}),
    },
    repaired: [
      ...badFields(p, [
        ['push', 'boolean'],
        ['webhook', 'boolean'],
        ['ntfyServer', 'string'],
      ]),
      // an unknown service name is not a type error, and it is still a value we
      // could not use — it would have silently become ntfy otherwise
      ...(x.service !== undefined && x.service !== 'ntfy' && x.service !== 'pushover'
        ? ['service']
        : []),
    ],
  };
}

/**
 * The per-arrangement map, entry by entry (#864).
 *
 * `mergeState` is reused as the per-entry judge rather than re-deriving what a
 * usable rectangle is — it already enforces finite numbers, the minimum window
 * size, and integer rounding, and having two answers to that question is how
 * they drift apart. An entry that fails is dropped alone; the rest of the map
 * is still good, and losing every remembered monitor because one key rotted
 * would be a worse trade than saying so in the log.
 */
function sanitizeArrangements(raw: unknown): Repaired<ArrangementMemories> {
  if (raw === undefined || raw === null) return { value: {}, repaired: [] };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { value: {}, repaired: ['arrangements'] };
  const out: ArrangementMemories = {};
  let dropped = false;
  for (const [fp, entry] of Object.entries(raw as Record<string, unknown>)) {
    const merged = mergeState(entry);
    if (!fp || !merged.bounds) {
      dropped = true;
      continue;
    }
    out[fp] = { bounds: merged.bounds, isMaximized: merged.isMaximized };
  }
  // A hand-edited file could carry more arrangements than we would ever write.
  const keys = Object.keys(out);
  const overflow = keys.slice(0, Math.max(0, keys.length - MAX_REMEMBERED_ARRANGEMENTS));
  for (const stale of overflow) delete out[stale];
  return { value: out, repaired: dropped || overflow.length > 0 ? ['arrangements'] : [] };
}

function sanitizeWindow(w: unknown): Repaired<PersistedWindow | null> {
  // No saved window at all — a first launch. Not a repair.
  if (w === undefined || w === null) return { value: null, repaired: [] };
  // Present but not a window record: the whole saved position is lost.
  if (typeof w !== 'object' || Array.isArray(w)) return { value: null, repaired: ['window'] };
  const fp = (w as { displayFingerprint?: unknown }).displayFingerprint;
  if (typeof fp !== 'string') return { value: null, repaired: ['displayFingerprint'] };
  const merged = mergeState(w);
  const bounds = (w as { bounds?: unknown }).bounds;
  const repaired = badFields(w, [['isMaximized', 'boolean']]);
  // `bounds: null` is a legitimate saved value (a rescued window); only bounds
  // that were WRITTEN and came back unusable — non-finite, or below the minimum
  // size mergeState enforces — count as a repair.
  if (bounds !== undefined && bounds !== null && merged.bounds === null) repaired.unshift('bounds');
  const arrangements = sanitizeArrangements((w as { arrangements?: unknown }).arrangements);
  return {
    value: {
      ...merged,
      displayFingerprint: fp,
      // omitted rather than written as `{}` — a file from before #864 should
      // round-trip unchanged, not grow an empty key on its first load
      ...(Object.keys(arrangements.value).length > 0 ? { arrangements: arrangements.value } : {}),
    },
    repaired: [...repaired, ...arrangements.repaired],
  };
}

/** A card's saved `keptNews` as it reads back (issue 1865); none at all loses the field. */
function withKeptNews<T extends { keptNews?: KeptNews[] }>(card: T): T {
  const kept = keptNewsOf(card.keptNews);
  if (kept.length > 0) return { ...card, keptNews: kept };
  const rest = { ...card };
  delete rest.keptNews;
  return rest;
}

/** A card whose saved PM role is not a plain `true` is an ordinary session (issue 2143). */
function withoutRole<T extends { pm?: true }>(card: T): T {
  const rest = { ...card };
  delete rest.pm;
  return rest;
}

/** A card whose saved `startedBy` does not read back loses the field (#1800). */
function dropUndefinedStarter<T extends { startedBy?: StartedBy }>(card: T): T {
  const by = startedByOf(card.startedBy);
  if (by) return { ...card, startedBy: by };
  const rest = { ...card };
  delete rest.startedBy;
  return rest;
}
