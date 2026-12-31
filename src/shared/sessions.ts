// The LIVE session record's wire shape (#590).
//
// Same argument as `shared/transport.ts`: `main/sessions/session-manager.ts`
// owns the session — spawning it, killing it, walking its status machine — and
// that is main's business and nobody else's. What lives here is the part that
// leaves the main process: the fields `sessions:create`, `sessions:list` and
// `sessions:rename` put on the wire, and the vocabulary the renderer paints
// them with.
//
// WHY IT IS HERE AND NOT MIRRORED IN THE PRELOAD. It was mirrored, by hand,
// until #590. Nothing compiled the two copies against each other, so they
// drifted: #445 found `transport?` optional on the DTO while it was required on
// the record, which made every renderer that read it invent an answer for
// "missing" — and SessionGrid's answer was a second, contradictory default.
// #445 fixed that one field and pinned it with a type assertion; this file
// removes the class of bug by removing the second copy. `status` had drifted
// too, quietly: the DTO said `string` where the record says `SessionStatus`.
//
// So: one declaration, imported by both sides. `SessionRecord` in the manager
// extends it with its own bookkeeping (see there); the preload's
// `SessionRecordDto` IS it.
//
// WHAT THIS IS NOT: a runtime filter. `sessions:list` returns `manager.list()`
// verbatim (`main/sessions/ipc.ts`) and structured clone carries every own
// property, so a field on `SessionRecord` and not on this shape still ARRIVES
// in the renderer — it is simply not declared, so nothing can read it without
// saying so. `sessions:create` in fact re-publishes one (`autonomy`) in its own
// return type. Treat this as the DECLARED contract, not an exposure boundary:
// nothing secret should ride on a live record on the strength of being left
// out here.
//
// NOT the persisted CARD, which is a different contract: a card describes what
// the user set up and survives a restart; a record describes a process that is
// running right now. Their `transport` fields in particular are NOT the same
// field — see below — and merging the two shapes would be a bug, not a tidy-up.
//
// The card's own wire shape (`SessionCardWire`) IS in this file as of #618, and
// that is not a reversal of the paragraph above. It was inline in the
// `sessions:cards` handler and hand-copied in the preload, which is the same
// class of defect one shape over — its `status` said `string`. Giving it its
// own NAME next to the record's is what keeps them apart; it is being nameless
// that lets a reader assume they are the same thing. The rule the two shapes
// must obey is written once, between them, instead of twice in two files.
//
// (`PersistedSession` in `main/workspace/store.ts` is a third shape again: what
// goes in the workspace FILE. `sessions:cards` projects it — flattening the
// identity, joining the live status on — so it is not this and does not want
// to be.)
import type { TransportKind } from './transport';
import type { CardAsleep, CardUnread } from './worker-sleep';

/**
 * Where a live session is in its lifecycle (P1-E2-03).
 *
 * Defined here rather than in `main/sessions/state-machine.ts` because the
 * renderer paints it; the state machine that PRODUCES the values re-exports
 * this so main-side imports are unchanged. 'idle' is currently only reachable
 * via future idle-detection (Notification "waiting" classifies to needs-input
 * today); it stays in the union because the spec names it and the UI ships a
 * badge for it.
 *
 * A card that has been restored but not resumed has no live record and so no
 * status from here at all: that is `CardStatus` below, this union plus
 * 'suspended'. The rail's `RailStatusName` was a hand-written copy of those
 * eight names until #618; it is `RailCardStatus` — `CardStatus` plus the one
 * name the renderer mints for itself — as of #687.
 */
/**
 * Why a card could not be moved to a picked conversation (#1090, §5.33).
 *
 * Every one of these is decided BEFORE the card is touched, so a refusal
 * leaves the session exactly as it was — the renderer only has to say why.
 */
export type SwitchConversationRefusal =
  /** not a card id and a conversation id — nothing was looked at */
  | 'bad-request'
  /** main has no such card */
  | 'no-card'
  /** the card's session is working, or waiting on an answer from the user */
  | 'busy'
  /** another card has that conversation open */
  | 'held'
  /** the conversation is not there to resume, in this card's folder */
  | 'unavailable';

/**
 * What a `busy` card is in the middle of (#1127) — the two are different things
 * to throw away, and the offer to stop it says which: `working` loses the turn
 * in flight; `waiting` leaves a question or a permission unanswered.
 */
export type SwitchBusyState = 'working' | 'waiting';

/** What `sessions:switchConversation` answers. */
export type SwitchConversationResult =
  | { readonly ok: true; readonly changed: boolean }
  | {
      readonly ok: false;
      readonly reason: SwitchConversationRefusal;
      /** present on `busy` only: what the session would be stopped in the middle of */
      readonly busy?: SwitchBusyState;
    };

export type SessionStatus =
  | 'starting'
  | 'working'
  | 'needs-input'
  | 'needs-permission'
  | 'idle'
  | 'done'
  | 'crashed';

/**
 * The longest name a session record carries (#1282 moved it here so the naming
 * dialog's field and main's cut are one number). The RULE for what a new
 * session is called stays in main — `main/sessions/session-title.ts`.
 */
export const MAX_SESSION_TITLE = 120;

/** `sessions:suggestTitle`'s answer (#1282). */
export interface SuggestedTitle {
  /** the name `sessions:create` would give a session asking for the one checked */
  title: string;
  /** false only under the test-harness escape hatch: start without asking */
  ask: boolean;
}

/** Who a session is, as the rail and the title bar need to show it. */
export interface SessionIdentity {
  title: string;
  folder: string;
  accentColor?: string;
  /**
   * LEGACY, read and ignored (#1433). The project-type badge ("TS", "Rs", or
   * "·") that once sat beside the name; the owner had it removed. Nothing sets
   * it any more and nothing shows it (an old value rides along on a copied
   * identity until the session next starts), but workspace files saved before then
   * carry it, and they must keep loading unchanged — so it stays declared,
   * optional, rather than becoming an unknown key. No schema bump, no migration.
   */
  langBadge?: string;
  providerId: string;
}

/**
 * The fields of a live session record the renderer is TYPED to see.
 *
 * Adding a field here declares it to the renderer. A field main keeps to
 * itself goes on `SessionRecord` instead, and `transport-seam.test.ts` makes
 * that a deliberate choice rather than an accident: it pins the record's key
 * set against this shape plus a named main-only list, so a new field fails
 * `tsc` until someone says which side it belongs on.
 *
 * "Keeps to itself" means undeclared, not withheld — see the header.
 */
export interface SessionRecordWire {
  id: string;
  identity: SessionIdentity;
  status: SessionStatus;
  createdAt: string;
  nativeSessionId?: string;
  pid?: number;
  exitCode: number | null;
  /**
   * Which transport is hosting this session (P2-E18-02/#445).
   *
   * REQUIRED: recorded at spawn from the resolved recipe and never changed —
   * a live session cannot move between transports, and `kill()` must reach the
   * same service that spawned it. There is no live session without one, so no
   * reader should ever default it.
   *
   * NOT the same field as `PersistedSession.transport` / the `transport?` on
   * `sessions:cards`, which IS genuinely optional: absence there means "this
   * CARD has never chosen", and main resolves it through
   * `DEFAULT_SESSION_TRANSPORT` before a live record exists. One is a running
   * fact, the other is a stored preference for the next spawn; while a
   * transport change waits for a restart the two legitimately disagree.
   */
  transport: TransportKind;
  /**
   * Who stopped the last turn, when it was stopped rather than finished (issue
   * 1706). Set once per turn by `SessionManager`; gone when the session
   * starts its next turn. Absent for a turn that finished on its own, and for a stop
   * nobody could attribute (an older CLI, a stop the app did not send).
   */
  stoppedBy?: TurnStopper;
  /**
   * The person's own command-line options this session was started with
   * (issue 1651), one option per line, as they typed them. Only the lines that
   * passed the check; absent when there were none.
   */
  extraArgs?: string[];
}

/**
 * A session's process ended — the `sessions:exited` push payload. Main's
 * `SessionManager` emits it and `sessions/ipc.ts` sends it verbatim.
 */
export interface SessionExitWire {
  /** the LIVE session id */
  sessionId: string;
  code: number;
  /** a nonzero exit nobody asked for */
  crashed: boolean;
  /**
   * The person's own options this session was started with (issue 1651), on
   * a CRASH only: the card says so, so a session that would not start points
   * at them. Absent when it had none, or ended on purpose.
   */
  extraArgs?: string[];
  /** ...and the one the CLI's own error named, when it named one of them */
  refusedExtraArg?: string;
  /**
   * ...which main then took out of the CARD's own options (they came from the
   * new-session dialog, not the setting), so Restart starts without it.
   */
  refusedExtraArgDropped?: boolean;
}

/**
 * Who stopped a turn (issue 1706).
 *
 *  - `you`: the app's own Stop button, or the CLI's `source: "user"` (a
 *    person, wherever they pressed it);
 *  - `session`: the CLI's `source: "session"` — another session's Claude;
 *  - `claude-code`: the CLI's `source: "system"` — a hook, a plugin, a
 *    permission check, or a service acting by itself.
 */
export type TurnStopper = 'you' | 'session' | 'claude-code';

/** The `sessions:stopped` push payload (issue 1706). `sessionId` is the LIVE id. */
export interface TurnStopped {
  sessionId: string;
  by: TurnStopper;
  /** ISO timestamp */
  at: string;
}

/**
 * A session's status CHANGED — the `sessions:status` push payload (#618).
 *
 * Declared here for the reason `SessionRecordWire` is: `main/sessions/ipc.ts`
 * sends `manager.onStatusChange`'s argument verbatim, so main's event type and
 * the renderer's picture of it are the same object and there is no room for two
 * declarations to be right. There WERE two — the preload took `change: unknown`
 * and both readers in `SessionGrid` cast it back by hand, one to
 * `{ sessionId: string; to: string }` and one to `{ …; to?: string }`. That is
 * the exact #590 defect one level out, twice: `to` is a REQUIRED
 * `SessionStatus`, so the `string` let a comparison against a status no state
 * machine can produce compile and silently never fire, and the optional
 * spelling bought a truthiness guard against a shape main cannot send.
 *
 * `main/sessions/session-manager.ts` re-exports this as `StatusChange` for its
 * own importers; `main/events/feed.ts` ingests it.
 */
export interface StatusChange {
  /** the LIVE session id (`SessionRecordWire.id`), not the card id */
  sessionId: string;
  from: SessionStatus;
  to: SessionStatus;
  /** free text for the log and the Feed — a reason, not a vocabulary */
  cause: string;
  /** ISO timestamp */
  at: string;
}

/**
 * What a CARD's status can be: every live status, plus 'suspended' and 'ended'.
 *
 * A card outlives its session. `sessions:cards` answers `cardStatusOf(rec)`
 * (below), so neither extra name is a state the state machine can reach —
 * each is a fact about the PROCESS, named. That is why this union is here and
 * not in `SessionStatus`: nothing in main may TRANSITION to either.
 *
 *  - 'suspended' — the card has no live record at all: restored from the
 *    workspace and not resumed, or its popout was closed.
 *  - 'ended' (#1362) — the card HAS a live record and its process has exited,
 *    and the state machine did not call that exit a crash. The record's status
 *    is then the leftover `done` (`transition`: `exit` with code 0, or any exit
 *    after a finished turn → `done`), which every surface reads as "waiting"
 *    since #1351 — and a session whose CLI has gone is not waiting for a
 *    prompt: it has to be started again.
 *
 * The rail's `RailStatusName` (`renderer/src/lib/rail-view.ts`) is `RailCardStatus`
 * below, which is this type plus the one status the renderer mints for itself.
 */
export type CardStatus = SessionStatus | 'suspended' | 'ended';

/**
 * A card's status from its live record, if it has one (#1362) — the ONE rule
 * `sessions:cards` and the card header's pill both follow, so the header cannot
 * say "ended" while the tab, the row and the pill say "waiting".
 *
 * `exitCode` is set in exactly one place (the transport's exit) and never
 * cleared, so `!== null` is "the process is gone" — the same test #765's
 * `SessionSummary.exited` reads. A crash keeps its own word: `crashed` is a
 * demand (it is in "N need you") and `ended` is not.
 */
export function cardStatusOf(
  rec: { readonly status: SessionStatus; readonly exitCode: number | null } | undefined
): CardStatus {
  if (!rec) return 'suspended';
  return rec.exitCode !== null && rec.status !== 'crashed' ? 'ended' : rec.status;
}

/**
 * What the RAIL's status can be: `CardStatus` plus 'not-started' (#687) and
 * 'asleep' (issue 2377), which the window makes of a flag beside the status.
 *
 * THE SPLIT IS THE POINT, so read the direction before adding to either half.
 * `CardStatus` is what MAIN puts on the wire — `SessionCardWire.status` is
 * typed with it, and it stays that way. 'not-started' can never travel that
 * wire, because the whole defect #687 names is that main has never heard of the
 * card: `sessions:create` refused it, so `persist.upsert` never ran, so
 * `sessions:cards` (built from `persist.list()`) cannot list it. The renderer
 * is the only side that knows such a card exists — it is holding its dockview
 * panel — so the renderer is the side that names its status.
 *
 * Widening `CardStatus` itself would have been one word shorter and would have
 * declared a status main is structurally incapable of sending, which is exactly
 * the kind of contract-that-lies #618 spent an issue removing.
 */
export type RailCardStatus = CardStatus | 'not-started' | 'asleep';

/**
 * How much a session may do unprompted (§5.9) — the four autonomy profiles.
 *
 * Hand-written NINE TIMES until #618, on both sides of the IPC boundary and in
 * the workspace file: the card's persisted choice (`PersistedSession`), the
 * spawn option (`SpawnOptions`, `SessionManager.create`), the live record
 * (`SessionRecord`), the `sessions:create` argument in main and again in the
 * preload, the result the preload re-publishes, the keys of
 * `AUTONOMY_PERMISSION_MODE`, and the renderer's own `Autonomy` — plus two
 * RUNTIME copies of the same list: the inline array in `sessions:setAutonomy`'s
 * validator and the renderer's `AUTONOMIES`. One name now, because a fifth
 * profile added to eight of those nine is a bug that compiles, and one added to
 * the types but not the runtime list is a mode the chips never offer.
 *
 * THE VALUES ARE THE DEFINITION and the type is derived from them, following
 * `STATUS_TOKENS` in `renderer/src/lib/rail-view.ts`: a fifth entry added to a
 * hand-written union would type-check while going unvalidated by
 * `isAutonomyMode` below.
 *
 * The ORDER is the renderer's cycle order — least to most autonomous, with
 * `plan` second because it is the one mode that grants LESS than the default,
 * so a user walking the chip meets "safe" and "safer" before anything starts
 * running on its own. It lives here rather than in the renderer only because a
 * list has to have one; `renderer/src/lib/autonomy.ts` is still where the
 * default, the walk and the tooltip copy are, and `main/providers/claude.ts`
 * still owns the mapping to the CLI's `--permission-mode`
 * (`AUTONOMY_PERMISSION_MODE`, whose keys are this type — so a new profile
 * fails `tsc` there until someone says what the CLI should be told).
 */
export const AUTONOMY_MODES = ['ask', 'plan', 'auto-edit', 'full-auto'] as const;

export type AutonomyMode = (typeof AUTONOMY_MODES)[number];

/**
 * Is this stored/IPC value a profile we still recognise?
 *
 * BOTH sides need this and for different jobs, which is why it is here and not
 * a predicate in either process. Main validates untrusted renderer input with
 * it (§5.29: `sessions:setAutonomy` drops anything else on the floor) — and
 * that check was a literal `['plan', 'ask', 'auto-edit', 'full-auto']` array
 * inline in the handler until #618 — a copy of the vocabulary in the one place
 * where being out of date means silently refusing a mode the rest of the app
 * offers. The renderer needs it because a workspace blob outlives the
 * code that wrote it, and an unrecognised value must fall back to the default
 * rather than render as a missing translation key.
 */
export function isAutonomyMode(v: unknown): v is AutonomyMode {
  return typeof v === 'string' && (AUTONOMY_MODES as readonly string[]).includes(v);
}

/**
 * A persisted CARD, as `sessions:cards` puts it on the wire.
 *
 * NOT `SessionRecordWire`, and the two must not be merged — see the header of
 * this file. A card is what the user set up and survives a restart; a record is
 * a process running right now. They are declared next to each other so that the
 * one thing everybody gets wrong about them is written down in one place rather
 * than inferred from two files.
 *
 * `transport` in particular is a DIFFERENT FIELD from the record's, and #445's
 * note stands: it is optional ON PURPOSE. Absence means "this card has never
 * chosen", which `lib/trust-reach.ts` resolves through
 * `DEFAULT_SESSION_TRANSPORT`; the record's is required because a live session
 * is always hosted on something. Same word, two contracts.
 *
 * What #618 changed is only that the card is now DECLARED ONCE instead of
 * inline in the handler and again in the preload: `main/sessions/ipc.ts`
 * annotates its `sessions:cards` handler with this type, so a field added on
 * one side and not the other fails `tsc` at the handler.
 */
export interface SessionCardWire {
  cardId: string;
  title: string;
  folder: string;
  accent?: string;
  /**
   * Which AI this card is on (E40 item 10, #1293): the live session's
   * provider, else the one the card was last started on. What the tab, the
   * rail card and the header draw the AI's icon from. Optional: a card main
   * has never started has no provider of its own yet, and the renderer then
   * draws the neutral glyph rather than guessing one. The AI chip (#1294)
   * reads the same field, so it can name the AI while no session is running.
   */
  providerId?: string;
  /**
   * the live session's status, 'ended' when its process has exited cleanly, or
   * 'suspended' when the card has no session (`cardStatusOf`)
   */
  status: CardStatus;
  /** a PM nobody has written to yet (issue 2254); its `status` is 'suspended', as that of every card with no session */
  notStarted?: true;
  /** a finished worker session that sleeps (issue 2377); its `status` is 'suspended' too */
  asleep?: CardAsleep;
  /** messages its session has not taken yet, asleep or awake: they go with the card */
  unread?: CardUnread;
  /** a PM the user closed: how many messages it is given when they open it (issue 2432) */
  owed?: number;
  /** a finished worker session that does not sleep because a timer or a schedule of its own is set (issue 2432) */
  scheduled?: true;
  /**
   * The name of the AI, for a session a PM started on one that Switchboard cannot limit
   * while that PM is not in full-auto (issue 2344): only the user writes to it, and it is not started again.
   */
  heldOn?: string;
  /** ...and that PM is gone, also for one that sleeps: only another AI helps */
  heldPmGone?: true;
  /** the live session under this card, if any */
  liveId?: string;
  groupId?: string;
  /** which repository its folder is in (E12-05): same key, same repository.
   *  A repo root beats the folder path, so sibling checkouts of one repo share
   *  a key. Always present in practice; its readers fall back to `folder`. */
  autoKey?: string;
  /**
   * The folder's git COMMON dir in `pathKey` form (E42, #1637): every worktree
   * of one repo shares it, which is how a card finds its project. Absent when
   * the folder is not a repo or git could not answer; the card then renders
   * exactly as it did before projects.
   */
  repoKey?: string;
  /**
   * Where the card's agent is working NOW, when that is not `folder` (#1616):
   * Claude's own `EnterWorktree` moved it into a worktree. `folder` stays the
   * folder the card starts in; the Changes, history and diff views, the
   * card's worktree line and its project section read this one. Absent: it
   * works where it started. `autoKey` and `repoKey` are already this folder's.
   */
  workFolder?: string;
  taskLabel?: string;
  /**
   * The transport this card's NEXT session will be asked for (#397): the card's
   * own choice, then the env override, then the default.
   *
   * Not `rec?.transport`, which is what a session is currently hosted on: the
   * renderer's consumer asks "can this card ever raise a trust question?", and
   * trust is consulted at SPAWN, so the honest answer is the transport the next
   * spawn will use. The two differ while a transport change waits for a restart.
   *
   * OPTIONAL ON PURPOSE (#445, and left that way by #590 and #618) — DO NOT
   * make this required to match `SessionRecordWire.transport`. That field is
   * required because a live session cannot exist without a transport; this one
   * describes a stored preference, and `PersistedSession.transport` is genuinely
   * absent for every card that has never chosen. `lib/trust-reach.ts` reads
   * absence as `DEFAULT_SESSION_TRANSPORT`, which is the same resolution
   * `sessions:create` applies, and that is the ONLY safe reading — the bug #445
   * fixed was a renderer answering `'pty'` instead.
   *
   * Worth knowing, and deliberately not changed here: the `sessions:cards`
   * handler resolves the chain before it sends, so on THIS channel a value
   * always arrives today. The question mark is what keeps a consumer from
   * assuming otherwise if that ever stops being true, and it costs one `??`
   * that already agrees with main.
   */
  transport?: TransportKind;
  /**
   * The way back (#1294): present when the card's latest AI switch brought it to
   * the AI it is on now. `resumes` says whether the card has a conversation
   * parked with that AI — only then does going back RESUME anything (§5.5).
   */
  switchBack?: CardSwitchBack;
  /**
   * The conversation this card would reopen, and the line that reopens it in a
   * plain terminal (#1694): what the session menu's "Copy conversation ID" and
   * "Copy resume command" put on the clipboard. Absent: no conversation yet
   * (never talked to), and both items are dimmed. Main resolves it with the
   * same resume check a start makes (`main/sessions/resume-command.ts`).
   */
  conversation?: ConversationHandle;
  /**
   * The person's own command-line options the LIVE session was started with
   * (issue 1651): what the card header's AI icon lists on hover. Absent with
   * no live session, or one started without any.
   */
  extraArgs?: string[];
}

/** A card's conversation, as the session menu copies it (#1694). */
export interface ConversationHandle {
  /** the CLI's own id for the conversation */
  id: string;
  /** one line, for `shell`, that reopens it in the card's folder */
  resumeCommand?: string;
  /** which shell `resumeCommand` is written for (by OS: PowerShell on Windows) */
  shell?: 'powershell' | 'posix';
  /**
   * Why there is no `resumeCommand`: `ai` = this AI has no confirmed terminal
   * resume form in the catalog; `folder` = the folder cannot be written safely
   * on one command line; `id` = nor can the id (not a plain word or a UUID);
   * `cmd` = Windows, and the folder's name has a character (`& | < > ^ % "`)
   * that would make the line run something else if pasted into cmd.exe.
   */
  noCommand?: 'ai' | 'folder' | 'id' | 'cmd';
}

/**
 * `sessions:create`'s answer for a start it refused for a reason the card can
 * NAME (#1318), as opposed to the bare `null` of every other refusal (#347).
 *
 * One reason today: a dispatched card's chosen AI ("Run it on", #1296) stopped
 * being set up between the dialog and the spawn — a "Something else" AI removed
 * in Settings while the app ran (P3-E40-08). The generic not-started sentence
 * blames a missing folder, which is not what happened and sends the reader
 * looking in the wrong place; the card names the AI and offers Settings → AIs.
 *
 * `aiName` is the name the dispatch was PREPARED with, carried on the pending
 * dispatch, because once a custom AI is removed nothing else still knows it.
 * Additive and narrow on purpose: a null answer still means "did not start, the
 * log has why", and every other refusal keeps answering exactly that.
 */
export interface SessionNotStarted {
  notStarted:
    | NotStartedAiMissing
    | NotStartedBriefingExpired
    | NotStartedFolderMissing
    | NotStartedPmIdle
    | NotStartedAsleep
    | NotStartedPmStricter;
}

/**
 * A session a PM started, on an AI Switchboard cannot limit, while that PM is not in
 * full-auto (issue 2344). The card offers another AI.
 */
export interface NotStartedPmStricter {
  reason: 'pm-stricter';
  aiName: string;
  /** the PM is not in the list any more, so nobody can put it in full-auto */
  pmGone?: true;
}

/** A finished worker session that sleeps (issue 2377): showing its card does not start it. */
export interface NotStartedAsleep {
  reason: 'asleep';
}

/**
 * A project's PM that nobody has written to (issue 2254). Not a failure: showing
 * its card starts nothing, and its first message does (`pm:firstMessage`).
 */
export interface NotStartedPmIdle {
  reason: 'pm-idle';
}

export interface NotStartedAiMissing {
  reason: 'ai-missing';
  aiName: string;
  /** the card is a PM (issue 2345): it is not started on another AI by itself either */
  pm?: true;
  /** a session a PM started (issue 2344), and no dispatch: nothing is kept for it but its card */
  started?: true;
}

/**
 * The second named reason (#1378): a dispatched card's briefing EXPIRED before
 * the card started — main keeps a prepared briefing for a bounded time
 * (`DISPATCH_TTL_MS`). Refused rather than started as an ordinary session on
 * the default AI, which is what it used to do with only a log line to say so.
 *
 * Everything but `reason` is optional and DESCRIPTIVE: the card names the AI
 * and the session it came from when it can, and offers to dispatch again from
 * that session with the same role (`fromId` is the author's live id at prepare
 * time, a fallback — the card's own lineage is the first way it finds the
 * author; `templateId` preselects the role).
 */
export interface NotStartedBriefingExpired {
  reason: 'briefing-expired';
  aiName?: string;
  fromName?: string;
  fromId?: string;
  templateId?: string;
}

/**
 * The third (issue 2190): the card's folder is not there. Only then does the
 * card offer to choose its new folder; a folder that is there and may not be
 * read keeps the bare `null`.
 */
export interface NotStartedFolderMissing {
  reason: 'folder-missing';
  folder: string;
  /** neither is the drive or network share it is on: it may not be connected */
  driveMissing?: true;
  /** that drive or share did not answer in time */
  noAnswer?: true;
}

const optString = (v: unknown): boolean => v === undefined || typeof v === 'string';

/**
 * What a dispatched card knows about its own dispatch (#1400): the AI it was
 * sent to, the role, and who sent it. DESCRIPTIVE ONLY, never the briefing.
 *
 * Written into the card's panel params at dispatch time and sent with
 * `sessions:create`, because main keeps a briefing (and #1378's tombstone for
 * an expired one) only in memory. Dispatch, quit before the card ever tried to
 * start, relaunch: main never held that id, and without these facts the card
 * fell open into a plain session on the DEFAULT AI. With them, main refuses
 * it with the same named `briefing-expired` answer #1378 gives.
 */
export type DispatchFacts = Omit<NotStartedBriefingExpired, 'reason'>;

/** Longest a descriptive dispatch fact may be: a name or an id, never a text. */
const MAX_DISPATCH_FACT = 300;

/**
 * `DispatchFacts` from untrusted input (§5.29): each field kept only if it is a
 * non-empty string of a sane length. `undefined` for anything that is not an
 * object or keeps no field at all, so a card dispatched before #1400 (no
 * facts) keeps its old fail-open start.
 */
export function dispatchFactsOf(v: unknown): DispatchFacts | undefined {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return undefined;
  const r = v as Record<string, unknown>;
  const out: DispatchFacts = {};
  for (const k of ['aiName', 'fromName', 'fromId', 'templateId'] as const) {
    const x = r[k];
    if (typeof x === 'string' && x.trim() !== '' && x.length <= MAX_DISPATCH_FACT) out[k] = x;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Is this `sessions:create` answer a named refusal rather than a record? */
export function isSessionNotStarted(v: unknown): v is SessionNotStarted {
  if (typeof v !== 'object' || v === null) return false;
  const n = (v as Record<string, unknown>).notStarted;
  if (typeof n !== 'object' || n === null) return false;
  const r = n as Record<string, unknown>;
  if (r.reason === 'pm-idle' || r.reason === 'asleep') return true;
  if (r.reason === 'ai-missing') return typeof r.aiName === 'string' && (r.started === undefined || r.started === true) && (r.pm === undefined || r.pm === true);
  if (r.reason === 'pm-stricter') return typeof r.aiName === 'string' && (r.pmGone === undefined || r.pmGone === true);
  if (r.reason === 'folder-missing') {
    const flag = (v: unknown): boolean => v === undefined || v === true;
    return typeof r.folder === 'string' && flag(r.driveMissing) && flag(r.noAnswer);
  }
  if (r.reason === 'briefing-expired') {
    return optString(r.aiName) && optString(r.fromName) && optString(r.fromId) && optString(r.templateId);
  }
  return false;
}

/** The AI a card was switched FROM, as its overlay offers to go back (#1294). */
export interface CardSwitchBack {
  providerId: string;
  name: string;
  resumes: boolean;
}

/**
 * One session, as a sibling sees it (§5.4 `list_sessions`), and as the
 * composer's `@` popup lists it (P2-E11-07).
 *
 * MOVED HERE FROM `main/sessions/queries.ts` (#797) for the reason at the top
 * of this file: the renderer needs it, and a hand-copied twin is the defect
 * #590 and #618 each removed once already. `queries.ts` re-exports it, so no
 * main-side import changed. The bus and the composer read the SAME shape from
 * the SAME `summariesFrom`, which is #761's point: one question, one answer.
 */
export interface SessionSummary {
  id: string;
  /**
   * The display title — what `@name` resolves against.
   *
   * This is the app's `identity.title` under a different name, because the
   * surface it serves is `@name` rather than a window caption. The mapping
   * lives wherever `SessionQueryDeps.list` is wired and nowhere else.
   */
  name: string;
  folder: string;
  providerId: string;
  status: SessionStatus;
  /**
   * The session's process has ended (#765).
   *
   * ⚠️ `status` CANNOT TELL YOU THIS, which is why it is a field of its own.
   * `'done'` is what the state machine calls BOTH a finished turn and a clean
   * exit (`transition`: `exit` with code 0 → `'done'`), so a sibling that
   * wrapped up its turn and one whose CLI has gone away look identical there.
   * `send_to_session` must not deliver to the second, and `list_sessions` must
   * not describe it as merely "done". Derived from the record's `exitCode`,
   * which is set in exactly one place — the transport's exit — and never
   * cleared.
   *
   * REQUIRED, not optional: an absent flag reads as falsy, i.e. "alive", which
   * is the one default a delivery check must never get for free.
   */
  exited: boolean;
  /**
   * The card's accent colour, e.g. `var(--accent-teal)` (#797: the `@` popup
   * shows a session by name AND colour).
   *
   * OPTIONAL, copied straight from `identity.accentColor`, which is optional on
   * the record. Unlike `exited` above, absence has one honest reading here:
   * `sessions:create` always ASSIGNS a colour, so a missing one is a backstop
   * case, and every surface that paints a session row already resolves it where
   * it paints (`?? 'var(--faint)'`). Defaulting it here instead would put a CSS
   * token into data the bus also receives.
   *
   * It never reaches another session's model: `renderSessions`
   * (`bus/bus-tools.ts`) builds each `list_sessions` line from named fields,
   * and this is not one of them.
   */
  accentColor?: string;
  /**
   * This row is a CARD with no session running under it (issue 2002), and
   * `id` is the card's own id, not a live session id.
   *
   * Every card that ended before an app restart is one (it comes back with no
   * live record), and so is one suspended in this run. Only the bus's
   * `list_sessions` and `send_to_session` see these rows
   * (`SessionQueries.listTargets` / `resolveTarget`): a message to one waits
   * on its card like one to an exited session. Always set with
   * `exited: true`. Absent on every live session's row.
   */
  suspended?: true;
  /**
   * This row is a finished worker session that sleeps (issue 2377): it has no
   * process, `id` is its card's, and a message from the session that started it
   * wakes it. Unlike a `suspended` one it is not `exited`: what it said can be read.
   */
  asleep?: true;
}

/** Is a turn running, so that a message sent now reaches it half way, or after it? */
export function isMidTurn(status: SessionStatus | undefined): boolean {
  return status === 'working' || status === 'needs-permission';
}
