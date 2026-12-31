// The renderer's state authority (P2-E15-07, AR-P1-4).
//
// Before this, cross-cutting renderer state lived in three different places
// and none of them were a state layer:
//
//   • module-level mutable Maps and Sets in SessionGrid.tsx — app state in
//     module scope, invisible to React and untestable without mounting a tree;
//   • a DOM CustomEvent bus used to nudge App into re-reading, i.e. a pub/sub system built out of the window object;
//   • refs in App.tsx shadowing state, so keyboard handlers could read a value
//     React had not committed yet.
//
// THE REFS WERE RIGHT. A keydown handler runs outside React's batching, and it
// must see what is true NOW — two Ctrl+Space presses in one frame have to
// advance two steps, not batch into one. That requirement does not go away; it
// just belongs to a store with a synchronous `getState()` rather than to a pile
// of refs each component has to remember to keep in sync.
//
// Plain class + useSyncExternalStore. No new dependency: what we need is a
// synchronous read and a subscription, and that is the whole of it.
import { pmsOf, projectOfPm } from '../../../shared/project-pms';
import { EventDto, RailProject, RailSession } from '../model/types';
import type { BackgroundTask } from '../../../shared/background-tasks';
import {
  DEFAULT_TASK_LABEL_SIZE,
  taskLabelSizeOf,
  type TaskLabelSize,
} from '../../../shared/task-label-size';
import { NO_STARTERS, placeOf, railOrder, RailOrderResult, withPlace, type RowPlace } from '../lib/list-order';
import { NO_PARENTS, NO_WORK, NONE_STAY, sameWork, stayingOf, type WorkByPm } from '../lib/session-tree';
import { HOME, sameWorkspaces, workspacesOf, type WorkspaceId } from '../lib/workspaces';
import {
  LineageMap,
  NO_LINEAGE,
  persistableLineage,
  pruneLineage,
  withoutCard,
  withParent,
} from '../lib/dispatch-lineage';
import {
  DEFAULT_DISPATCH_RETIRE,
  dispatchRetireOf,
  isDispatchRetirePolicy,
  type DispatchRetirePolicy,
} from '../lib/dispatch-ephemeral';
import {
  attentionQueue,
  callingCards,
  callOf,
  finishedCards,
  NO_CALLS,
  type CallingCards,
  nextInQueue,
  withoutBackground,
  withVisit,
} from '../lib/queue';
import {
  CardPresentation,
  DEFAULT_PRESENTATION,
  PersistedPresentation,
  persistablePresentation,
  persistedChanged,
  prunePresentation,
  samePresentation,
} from '../lib/presentation';
import { markLit, pruneLit, startBeat, UrgencyMarks } from '../lib/urgency';
import {
  DEFAULT_LAYOUT,
  forgetLayoutCard,
  LayoutState,
  persistableLayout,
  pruneLayout,
} from '../lib/layout-mode';
import {
  attentionEvents,
  DEFAULT_FOCUS_BOOK,
  FocusBook,
  FocusPolicy,
  persistableFocusPolicies,
  pruneFocusPolicies,
  resolveFocusPolicy,
} from '../lib/focus-policy';
import {
  chooseBatch,
  PermissionBatch,
  sameBatch,
} from '../lib/permission-batches';
import { dropRetired } from '../lib/held-permissions';
import type { PermissionRequestDto } from '../../../shared/ipc/permissions';
import { ASK_USER_QUESTION_TOOL } from '../../../shared/ask-user-question';
import {
  isPinned,
  NO_PINS,
  persistablePins,
  PinSet,
  prunePins,
  sortPinnedFirst,
  togglePin,
  withPin,
} from '../lib/pinning';
import {
  NO_PLAIN_ORDER,
  NO_PMS,
  stepReorder,
} from '../lib/rail-order';

/**
 * A snapshot. Every field is `readonly` deliberately: identity IS the change
 * signal, so `getState().events.push(e)` would mutate live state, render
 * nothing (the reference did not change) and leave the derived queue stale.
 * Making that a compile error costs nothing at the call sites.
 */
export interface SessionState {
  /** card ids in the grid */
  readonly cards: readonly string[];
  /** the card the grid is showing */
  readonly activeCard: string | null;
  /**
   * The last SESSION that was active, which an active document or diff panel
   * does not clear (E43). What the Explorer follows: a click in its tree makes
   * the opened file the active panel, and the tree must not empty under it.
   */
  readonly lastActiveCard: string | null;
  readonly sessions: readonly RailSession[];
  /** projects (E42, #1637), with their worktrees as last read */
  readonly projects: readonly RailProject[];
  /** has the list of projects been read at all? An empty one says nothing until it has */
  readonly projectsRead: boolean;
  /** whose workspace is on screen (issue 2252): a project's id, or HOME */
  readonly showing: WorkspaceId;
  readonly events: readonly EventDto[];
  /** where the attention walk has been, BY EVENT ID (see lib/queue) */
  readonly visited: ReadonlySet<number>;
  /** per-card view tab / ladder rung / dock slot (P2-E15-08) */
  readonly presentation: ReadonlyMap<string, CardPresentation>;
  /**
   * The delayed urgency reset (P2-E9-04, §5.8): card id -> the epoch ms at
   * which its lamp stops being lit, or `null` for a lamp that has been marked
   * but not yet painted (#320 — the beat runs from first paint). Deliberately
   * deadlines rather than a plain Set plus a timer — a deadline is a fact the
   * render can read, so the timer only has to schedule a re-render and can
   * never be the authority on what is lit. NOT persisted: "which session called
   * you 1.5 seconds ago" is not a fact a relaunch can inherit.
   */
  readonly urgency: UrgencyMarks;
  /**
   * §5.8's focus-stealing policy (P2-E9-10): the global setting plus the
   * per-session overrides. In `state` because the card's own menu RENDERS
   * from it, and the reveal-on-attention effect
   * reads it while deciding what an incoming event may do.
   */
  readonly focusPolicies: FocusBook;
  /**
   * §5.8's layout mode + the maximize it can be holding (P2-E9-07). In `state`
   * for the same pair of reasons `presentation` is: the titlebar chip and the
   * palette RENDER from it, and the sweep that applies it runs from a keydown
   * handler outside React's commit and has to read what is true now.
   */
  readonly layout: LayoutState;
  /**
   * §5.8's pinning contract (P2-E9-09): the pinned CARD ids.
   *
   * In `state` rather than one of the imperative registries below because rail
   * order is DERIVED from it — a pinned session sorts first — and derived values
   * here are recomputed on mutation. It is read synchronously by the submit
   * sweep and by close-all as well, both of which run outside React's commit.
   */
  readonly pinned: PinSet;
  /**
   * The order the user put the plain sessions in (#559): card ids. What it does
   * not name comes after it, in arrival order.
   *
   * In `state` for the same reason `pinned` is, and it is the same sentence:
   * rail order is DERIVED from it, and derived values here are recomputed on
   * mutation. It is read synchronously by the reorder commands too, which run
   * from a keydown handler outside React's commit.
   */
  readonly plainOrder: readonly string[];
  /**
   * Which session dispatched which (#951, §5.15) — child card id -> author card
   * id.
   *
   * In `state` for the reason `pinned` and `plainOrder` are, and it is the same
   * sentence a third time: rail order is DERIVED from it, and derived values here
   * are recomputed on mutation. The rail's nesting, `Ctrl+1..9`'s numbering and
   * the reorder commands all read the one derive.
   */
  readonly lineage: LineageMap;
  /**
   * Who started whom (#1800): card id -> the starter's card id. A MIRROR, with
   * one writer: `lib/started-sessions`, which owns the links, hands its map
   * here on every change. In `state` for the reason `lineage` is: rail order
   * is derived from it (issue 1869: a worktree holding only an open starter's
   * workers is placed by the app, not by the saved order).
   */
  readonly starters: ReadonlyMap<string, string>;
  /**
   * The cards that are PM sessions (issue 2144). A MIRROR like `starters`, with
   * one writer, `lib/pm-records`: an older version's PM stands first among
   * the plain sessions, and
   * the sessions it started are drawn under it.
   */
  readonly pmCards: ReadonlySet<string>;
  /**
   * Review session -> the worker session it reviews (issue 2183), from the PM
   * sessions' job records. A MIRROR like `pmCards`, with the same one writer.
   */
  readonly reviews: ReadonlyMap<string, string>;
  /**
   * What each PM has running, item by item, and the sessions of items that have
   * ended (issue 2256). A MIRROR of the job records like `reviews`, with the
   * same one writer: the Sessions list has a line for each of the first, and
   * none for the second.
   */
  readonly pmWork: WorkByPm;
  /**
   * What happens to a dispatched session that owes nothing (#951, §5.15's
   * "ephemeral by default").
   *
   * In `state` rather than a registry because the retire effect reads it while
   * deciding what an incoming `dispatch-result` may do — the same requirement
   * `focusPolicies` has one surface over. Global only: the per-card override is
   * the PIN, which `lib/dispatch-ephemeral` explains at length.
   */
  readonly dispatchRetire: DispatchRetirePolicy;
  /**
   * Every permission request main is currently holding, ACROSS every session
   * (P2-E9-11, §5.8's batch bullet).
   *
   * The cards already keep their own copies — `SessionCardPanel`'s `permQueue`,
   * one per card, each filtered to its own `cardId`. This is not a second
   * authority over those: it is the first place anything in the renderer can
   * see the requests TOGETHER, which is the one thing a grouped prompt needs
   * and a per-card queue can never provide. Main is the authority over both,
   * and both are fed by the same three primitives (`permissionRequest`,
   * `permissionResolved`, and the `pendingPermissions` replay).
   *
   * It has to be a whole-fleet view for a second reason: dockview mounts only
   * the panels it is showing, so the card holding the sibling question usually
   * is not mounted at all. Its request exists in main and in nothing on screen.
   *
   * In `state` and not one of the imperative registries below because a surface
   * RENDERS from it — that is the same test `pinned` passes.
   */
  readonly pendingPermissions: readonly PermissionRequestDto[];
  /**
   * How much task label to show (#877).
   *
   * In `state` because a surface RENDERS from it — the same test `pinned`
   * passes. It lives here rather than being threaded down as a prop
   * because the card header is a DOCKVIEW PANEL: its params are fixed when the
   * panel is created, so a preference that can change while cards are open
   * could not reach it that way. The rail takes it as a prop because App
   * renders the rail directly; both read the same stored value.
   */
  readonly taskLabelSize: TaskLabelSize;
  /**
   * "Waiting" the user dismissed (#1413): card id -> WHICH finished turn they
   * dismissed — the `at` of its `done`/`ready` row in the feed, or, when the
   * feed had no row for it yet, the moment of the dismissal (`WaitDismissal`).
   *
   * A RENDERER-SIDE ACKNOWLEDGEMENT, NOT A STATUS. Main's record stays `done`
   * (the state machine is the CLI's, and a finished turn is still finished);
   * every surface asks `isWaitDismissed` through `shownStatus`, which paints a
   * dismissed `done` as calm. The entry goes the moment that turn is over: the
   * status leaves `done`, or the feed carries a different finished turn
   * (`set`'s prune), so the next turn that finishes is "waiting" again.
   *
   * In `state` because surfaces RENDER from it. NOT persisted: "waiting" does
   * not outlive the app either — a relaunched card comes back suspended, and
   * the feed its turn was recorded in is in main's memory.
   */
  readonly waitDismissed: ReadonlyMap<string, WaitDismissal>;
  /**
   * What each card has running in the BACKGROUND (#1752): card id -> the
   * engine's task list, from `sessions:background`. A card with nothing
   * running has no entry.
   *
   * A FACT FROM MAIN, NOT A STATUS. Main's record stays `done` when a turn
   * ends with something still running; every surface asks `isInBackground`
   * through `shownStatus`, which paints `done` plus a non-empty list as
   * "background" instead of "waiting for you". In `state` because surfaces
   * RENDER from it.
   */
  readonly backgroundTasks: ReadonlyMap<string, readonly BackgroundTask[]>;
}

/** Which finished turn a dismissal was for (#1413): see `waitDismissed`. */
export interface WaitDismissal {
  /** the `at` of the turn's feed row, when the feed had one */
  readonly at?: string;
  /** epoch ms of the click: what a row that arrives LATER is compared to */
  readonly dismissedAt: number;
}

const EMPTY: SessionState = {
  cards: [],
  activeCard: null,
  lastActiveCard: null,
  sessions: [],
  projects: [],
  projectsRead: false,
  showing: HOME,
  events: [],
  visited: new Set(),
  presentation: new Map(),
  urgency: new Map(),
  focusPolicies: DEFAULT_FOCUS_BOOK,
  layout: DEFAULT_LAYOUT,
  pinned: NO_PINS,
  plainOrder: NO_PLAIN_ORDER,
  lineage: NO_LINEAGE,
  starters: NO_STARTERS,
  pmCards: NO_PMS,
  reviews: NO_PARENTS,
  pmWork: NO_WORK,
  dispatchRetire: DEFAULT_DISPATCH_RETIRE,
  pendingPermissions: [],
  taskLabelSize: DEFAULT_TASK_LABEL_SIZE,
  waitDismissed: new Map(),
  backgroundTasks: new Map(),
};

function sameCalls(a: CallingCards, b: CallingCards): boolean {
  return a.size === b.size && [...a].every(([card, call]) => b.get(card) === call);
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

/** The same items in the same order: a re-derived list that changed nothing. */
function sameItems<T>(a: readonly T[], b: readonly T[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

/** "Nothing running", once: a `useSyncExternalStore` reader compares by identity. */
const NO_BACKGROUND: readonly BackgroundTask[] = Object.freeze([]);

/** The "no batch" snapshot, once. `useSyncExternalStore` compares by identity,
 *  so a fresh `new Set()` per read would re-render every subscriber forever. */
const NO_BATCHED_IDS: ReadonlySet<string> = new Set();

/**
 * Do two not-started rows (#687) say the same thing?
 *
 * Only the four fields `markCardNotStarted` fills are compared, because they
 * are the only four such a row HAS — it is built from the card's own panel
 * params, not from a wire record, so there is no accent, badge, live id or
 * transport to differ in. `status` is a constant on that path and is not worth
 * a comparison that can only ever be true.
 */
function sameNotStartedRow(a: RailSession, b: RailSession): boolean {
  return a.id === b.id && a.title === b.title && a.folder === b.folder;
}

export class SessionStore {
  private state: SessionState = EMPTY;
  private listeners = new Set<() => void>();

  // Derived values are recomputed ON MUTATION, not in the selector.
  // useSyncExternalStore compares getSnapshot() by identity and loops forever
  // if it returns a fresh object each call — so a derived array has to be a
  // stored value with a stable reference, not a computation.
  private derivedRail: RailOrderResult<RailSession> = railOrder<RailSession>([]);
  private derivedQueue: EventDto[] = [];
  // The feed minus the finished rows of sessions still running something in
  // the background (#1773): what the queue
  // below is built from. The raw feed still holds those rows, because main
  // needs them (`BackgroundDoneHold`); a session the rail calls "background" is
  // not "waiting for you" in the list or the walk either.
  private derivedListed: readonly EventDto[] = [];
  // The listed feed minus the sessions whose focus policy is `none` (P2-E9-10) — the
  // list every queue reader works from. Kept beside the ordered queue because
  // `advanceQueue` and the visited-set prune need the UNORDERED subset, and
  // recomputing the filter at each of those call sites is how two of them end
  // up disagreeing about which sessions are silenced.
  private derivedAttention: readonly EventDto[] = [];
  // The cards that call the user, and why (#621, issue 2341): one per session
  // with an outstanding row in the feed.
  //
  // Derived from the RAW feed, not from `derivedAttention`: `lib/focus-policy`
  // states in as many words that a `none` session's rail row, lamp and "N need
  // you" count keep reporting it, because `none` silences the WORKSPACE
  // response, not the session's existence. Filtering here would make a held
  // permission invisible rather than quiet — §4's fail-open rule.
  private derivedCalls: CallingCards = NO_CALLS;
  /** the cards whose session holds an approval or a question now: always in `derivedCalls` */
  private asking: ReadonlySet<string> = new Set();
  private derivedStaying: ReadonlySet<string> = NONE_STAY;
  /** finished work nobody has looked at (#1219): never overlaps `derivedCalls` */
  private derivedFinished: ReadonlySet<string> = new Set();
  /** the same, before dismissed "waiting" is taken out of it (#1413) */
  private feedFinished: ReadonlySet<string> = this.derivedFinished;
  // §5.8's batch prompt (P2-E9-11): the ONE group currently on screen, and the
  // request ids it has taken responsibility for. Derived on mutation like the
  // rest, and — unlike the rest — deliberately identity-STABLE across a
  // recompute that changes nothing (`sameBatch`), because a new object here
  // would replace the card the user is mid-click on.
  private derivedBatch: PermissionBatch | null = null;
  private derivedBatchedIds: ReadonlySet<string> = NO_BATCHED_IDS;

  // ── live session id -> stable card id ───────────────────────────────────
  // The rail tracks LIVE sessions; cards are the durable unit. A live id
  // churns on every resume, so this mapping is how "focus the session that
  // just asked for permission" finds a card that outlives it.
  private readonly liveToCard = new Map<string, string>();
  // LIVE session ids granted "Allow all (this session)" — keyed by the
  // ephemeral id ON PURPOSE, so a respawn prompts again (review P0#2).
  // Released with the binding that named the id (`forgetCardLiveIds`, #224):
  // the key is ephemeral but nothing used to drop it, so a grant outlived its
  // session — and its card — for the whole app run.
  private readonly allowAllByLive = new Set<string>();
  // Cards whose panel is being removed BY US to hide it, as opposed to the user
  // closing it: dockview cannot tell the difference and they mean opposite
  // things — hiding keeps the record and the running session, closing forgets
  // both (P2-E15-08).
  private readonly hidingCards = new Set<string>();
  // Cards whose panel is being MOVED by us, for a ladder change (P2-E9-05).
  // Same shape and same reason as hidingCards: dockview fires the very events a
  // user tab-drag fires, and one of our listeners reads a popout leaving its
  // window as "the user closed it" and suspends the session. That is not true of
  // a rung change, and presentation must never write session data.
  private readonly movingCards = new Set<string>();

  /** The current state. Synchronous and always current — that is the point. */
  getState(): Readonly<SessionState> {
    return this.state;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Rail order — the numbering authority for Ctrl+1..9 AND what the rail
   *  renders, so the eye and the keyboard can never disagree. */
  getRailOrder(): RailOrderResult<RailSession> {
    return this.derivedRail;
  }

  /** The attention queue, in priority order (E9-03), minus the sessions whose
   *  focus policy silenced them (E9-10). */
  getQueue(): EventDto[] {
    return this.derivedQueue;
  }

  /**
   * The cards that call the user, and why: what the project summaries, the
   * footer of the list, the strip and the badge all count (#621). Only `needs`
   * is said as "needs you" (issue 2341).
   *
   * A stored map with a stable identity, like every other derived value here:
   * three `useSyncExternalStore` readers compare it by reference.
   */
  getCalls(): CallingCards {
    return this.derivedCalls;
  }

  /** The sessions of ended items that are in the list all the same (issue 2256): `stayingOf`. */
  getStaying(): ReadonlySet<string> {
    return this.derivedStaying;
  }

  /**
   * Is what this card is holding a QUESTION rather than an approval (#1351)?
   *
   * A Direct session's question arrives as a `can_use_tool` request for the
   * CLI's own question tool, so main gives it the same `needs-permission`
   * status an approval has (and no clock, #570). The words "approval" and
   * "question" are the whole point of #1351, so the surfaces ask this and say
   * which. A boolean, so a `useSyncExternalStore` reader re-renders only when
   * the answer changes.
   */
  hasHeldQuestion(cardId: string): boolean {
    // EVERY held request, not any: a card holding an approval AND a question
    // is waiting on an approval, which is the one with a clock (#1202)
    let any = false;
    for (const r of this.state.pendingPermissions) {
      if (r.cardId !== cardId) continue;
      if (r.tool !== ASK_USER_QUESTION_TOOL) return false;
      any = true;
    }
    return any;
  }

  /**
   * The cards with FINISHED work nobody has looked at: what every "N finished"
   * readout counts (#1219). Never overlaps `getCalls`.
   */
  getFinishedCards(): ReadonlySet<string> {
    return this.derivedFinished;
  }

  /**
   * The live session ids whose `done` is still unlooked-at on this card: what
   * to acknowledge when the user looks at it or presses its "seen" mark.
   * Usually one; a card that was resumed can briefly hold an old one too.
   *
   * Answers for a card in EITHER count: a card that also has a call on it (a
   * returned review beside its own finished turn) is counted for that,
   * and a direct ask still clears its `done`. The watch in lib/seen only asks
   * about cards in the finished count, so for such a card looking clears
   * nothing until the demand is dealt with.
   */
  unseenDoneFor(cardId: string): string[] {
    if (!this.derivedFinished.has(cardId) && !this.derivedCalls.has(cardId)) return [];
    const out: string[] = [];
    for (const e of this.state.events) {
      if (e.kind === 'done' && this.cardIdForLive(e.sessionId) === cardId) out.push(e.sessionId);
    }
    return out;
  }

  /**
   * The rows by which this card calls the user for something that is NOT an
   * approval or a question: a crash, a loop, a returned review (issue 2334).
   * What "Mark as seen" takes out of the counts beside finished work.
   */
  unseenCallsFor(cardId: string): number[] {
    if (!this.derivedCalls.has(cardId)) return [];
    const out: number[] = [];
    for (const e of this.state.events) {
      const call = callOf(e);
      if (call !== undefined && call !== 'needs' && this.cardIdForLive(e.sessionId) === cardId) out.push(e.id);
    }
    return out;
  }

  // ── dismissed "waiting" (#1413) ──────────────────────────────────────────

  /**
   * The `at` of this card's finished turn as the feed records it: its status
   * row while that row is `done` (unlooked-at) or `ready` (looked at — main's
   * `acknowledge` keeps the `at`). Undefined when the feed has no such row.
   */
  private finishedTurnAt(cardId: string): string | undefined {
    // the NEWEST such row: main appends, and a card that was resumed can
    // briefly hold a row from its previous live session as well
    const events = this.state.events;
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i];
      if ((e.kind === 'done' || e.kind === 'ready') && this.cardIdForLive(e.sessionId) === cardId) {
        return e.at;
      }
    }
    return undefined;
  }

  /**
   * Has the user dismissed this card's "waiting" (#1413)? True only while the
   * card is still `done` on the turn they dismissed. A boolean, so a
   * `useSyncExternalStore` reader settles by value.
   */
  isWaitDismissed(cardId: string | undefined): boolean {
    if (!cardId || !this.state.waitDismissed.has(cardId)) return false;
    return this.getCardStatus(cardId) === 'done';
  }

  /**
   * Is there a "waiting" on this card that a dismiss would clear? `done` and
   * not already dismissed. What decides whether the waiting word is a button
   * and whether a menu offers "Mark as seen".
   */
  canDismissWait(cardId: string | undefined): boolean {
    // not while it reads "background" (#1752): it is not waiting yet, and a
    // dismissal recorded now would turn the "waiting for you" that follows
    // into "calm"
    return (
      !!cardId && this.getCardStatus(cardId) === 'done' && !this.isWaitDismissed(cardId) && !this.isInBackground(cardId)
    );
  }

  /**
   * Dismiss this card's "waiting" (#1413): from here until its next turn
   * finishes it reads as calm everywhere, and it is out of every waiting
   * count. Returns whether anything changed. Pair it with the feed's
   * acknowledgement (`lib/seen`'s `dismissWaiting` does both) — this half is
   * the tint and the word, that half is the "N finished" count in main.
   */
  dismissWait(cardId: string | undefined): boolean {
    if (!cardId || !this.canDismissWait(cardId)) return false;
    const map = new Map(this.state.waitDismissed);
    const at = this.finishedTurnAt(cardId);
    map.set(cardId, Object.freeze({ ...(at !== undefined ? { at } : {}), dismissedAt: Date.now() }));
    this.set({ waitDismissed: map });
    return true;
  }

  /**
   * Drop every dismissal whose turn is over: the card is no longer `done`
   * (it took a prompt, ended, crashed, was closed), or the feed now records a
   * DIFFERENT finished turn for it. The second test is what re-arms a turn
   * that started and finished between two pushes of the session list, which
   * then never showed the card as anything but `done`.
   *
   * A dismissal recorded with NO feed row (the list said `done` before the
   * feed's row for that turn arrived) keeps a row that turns up LATER only if
   * the row is from no later than the click: that is the late delivery of the
   * turn the user dismissed. A row stamped after it is a new turn.
   */
  private prunedWaitDismissed(): ReadonlyMap<string, WaitDismissal> {
    const cur = this.state.waitDismissed;
    let next: Map<string, WaitDismissal> | null = null;
    for (const [cardId, d] of cur) {
      const now = this.finishedTurnAt(cardId);
      const newTurn =
        now !== undefined &&
        (d.at !== undefined ? now !== d.at : !(Date.parse(now) <= d.dismissedAt));
      const over = this.getCardStatus(cardId) !== 'done' || newTurn;
      if (!over) continue;
      next ??= new Map(cur);
      next.delete(cardId);
    }
    return next ?? cur;
  }

  // ── background tasks (#1752) ─────────────────────────────────────────────

  /** What this card has running in the background. The same empty list for none. */
  backgroundTasksFor(cardId: string | undefined): readonly BackgroundTask[] {
    return (cardId !== undefined && this.state.backgroundTasks.get(cardId)) || NO_BACKGROUND;
  }

  /**
   * Is this card's turn over with something still running in the background
   * (#1752)? `done` and a non-empty list: the derived "background" every
   * surface paints in place of "waiting for you". A boolean, so a
   * `useSyncExternalStore` reader settles by value.
   */
  isInBackground(cardId: string | undefined): boolean {
    if (!cardId || !this.state.backgroundTasks.has(cardId)) return false;
    return this.getCardStatus(cardId) === 'done';
  }

  /** A card's list changed (`sessions:background`). Empty = nothing running. */
  setBackgroundTasks(cardId: string, tasks: readonly BackgroundTask[]): void {
    const had = this.state.backgroundTasks.has(cardId);
    if (!had && tasks.length === 0) return;
    const map = new Map(this.state.backgroundTasks);
    if (tasks.length > 0) map.set(cardId, tasks);
    else map.delete(cardId);
    this.set({ backgroundTasks: map });
  }

  /** The window's first pull (`sessions:backgroundTasks`): every card at once. */
  initBackgroundTasks(byCard: Readonly<Record<string, readonly BackgroundTask[]>>): void {
    const map = new Map(this.state.backgroundTasks);
    for (const [cardId, tasks] of Object.entries(byCard)) {
      // a push that landed while the pull was in flight is newer: keep it
      if (map.has(cardId) || !Array.isArray(tasks) || tasks.length === 0) continue;
      map.set(cardId, tasks);
    }
    if (map.size !== this.state.backgroundTasks.size) this.set({ backgroundTasks: map });
  }

  private set(patch: Partial<SessionState>): void {
    this.state = { ...this.state, ...patch };
    // a dismissed "waiting" lasts exactly as long as the turn it dismissed
    // (#1413). Pruned BEFORE the derives below, so "N finished" and every
    // surface read the same answer in this same notify.
    let waitChanged = 'waitDismissed' in patch;
    if (('sessions' in patch || 'events' in patch) && this.state.waitDismissed.size > 0) {
      const pruned = this.prunedWaitDismissed();
      if (pruned !== this.state.waitDismissed) {
        this.state = { ...this.state, waitDismissed: pruned };
        waitChanged = true;
      }
    }
    // whose workspace each session is in (issue 2252): the same three facts
    // the Sessions list places a row by
    // (nobody is in one before the projects have been read: until then every
    // session would look like it is outside all of them)
    if (this.state.projectsRead && ('sessions' in patch || 'projects' in patch || 'lineage' in patch)) {
      const next = workspacesOf(this.state.sessions, this.state.projects, this.state.lineage);
      if (!sameWorkspaces(this.derivedWorkspaces, next)) this.derivedWorkspaces = next;
    }
    // The queue is derived from the SILENCED-FILTERED feed (P2-E9-10), so it
    // has to be recomputed when the focus book changes as well as when events
    // do: setting a session to `none` must take it off the to-do list the same
    // moment, not at the next event push.
    const askingChanged = 'sessions' in patch && this.rederiveAsking();
    if ('events' in patch || 'focusPolicies' in patch) this.rederiveAttention();
    // ...and when a dismissed "waiting" comes or goes (#1413): a dismissed
    // card is out of "N finished" on the same click, not a round trip later.
    // Only the finished set: nothing else here reads the dismissals.
    else if (
      waitChanged ||
      'backgroundTasks' in patch ||
      ('sessions' in patch && this.state.backgroundTasks.size > 0)
    ) {
      // ...and when background work comes or goes (#1752): a finished turn with
      // something still running is "background", not finished-and-waiting.
      // A status change matters too, but only while some card has a list.
      // The listed feed and the queue follow (#1773), and only when the rows
      // they leave out actually changed, so a status push re-renders nobody.
      if (('backgroundTasks' in patch || 'sessions' in patch) && this.relist()) this.rederiveQueue();
      this.refilterFinished();
    }
    // an approval or a question opened or was answered: counted by the session's
    // own status as well as by the feed (issue 2341)
    if (askingChanged) this.rederiveCalls();
    // who of the ended items' sessions stays in the list (issue 2256): it asks
    // who needs the user, so it comes after that, and rail order after it
    const stayChanged =
      ('sessions' in patch ||
        'pmWork' in patch ||
        'pinned' in patch ||
        'events' in patch ||
        'backgroundTasks' in patch ||
        'pendingPermissions' in patch) &&
      this.rederiveStaying();
    // KEY presence, not truthiness: `setEvents([])` must still recompute, and
    // a future optional-param setter must not silently skip the derive
    // `pinned` is in the condition because a pinned session sorts first (E9-09):
    // rail order is a function of all three, and a pin that did not re-derive it
    // would leave the rail, Ctrl+1..9 and both strips reading last order.
    // `plainOrder` joins the condition for the reason `pinned` did: rail order
    // is a function of all four now, and an arrangement that did not re-derive
    // it would be an order the user made and the rail never painted (#559).
    // `lineage` joins it for the same reason a fifth time (#951): the nesting IS
    // rail order, so a dispatch whose parentage did not re-derive would leave the
    // reviewer sitting at the bottom of the list until the next status change
    // happened to recompute it.
    if (
      'sessions' in patch ||
      'projects' in patch ||
      'pinned' in patch ||
      'plainOrder' in patch ||
      'lineage' in patch ||
      'starters' in patch ||
      'pmCards' in patch ||
      'reviews' in patch ||
      'pmWork' in patch ||
      stayChanged
    ) {
      this.rederiveRail();
    }
    if ('pendingPermissions' in patch) this.rederiveBatch();
    this.notifyListeners();
  }

  private rederiveRail(): void {
    this.derivedRail = railOrder(
      this.state.sessions,
      this.state.pinned,
      this.state.plainOrder,
      this.state.lineage,
      this.state.projects,
      this.state.starters,
      this.state.pmCards,
      this.state.reviews,
      this.state.pmWork,
      this.derivedStaying,
      this.derivedWorkspaces
    );
  }

  /** True when it changed; the old set is kept when it did not. */
  private rederiveStaying(): boolean {
    const next = stayingOf(this.state.sessions, this.state.pmWork, {
      pinned: this.state.pinned,
      calling: this.derivedCalls,
      background: this.state.backgroundTasks,
      held: this.state.pendingPermissions,
    });
    if (sameSet(next, this.derivedStaying)) return false;
    this.derivedStaying = next;
    return true;
  }

  /** A live id was bound to a card, or let go of: whose the events are has changed. */
  private rederiveOwners(): void {
    this.rederiveAttention();
    if (this.rederiveStaying()) this.rederiveRail();
  }

  /** Tell every subscriber something changed — `set`'s tail, and the one way a
   *  registry outside `state` (the allow-all mirror, #1434) can be seen. */
  private notifyListeners(): void {
    for (const l of this.listeners) {
      try {
        l();
      } catch (err) {
        // a broken subscriber costs itself, not every other listener
        console.error('[store] subscriber threw', err);
      }
    }
  }

  /**
   * Recompute the filtered feed and the queue over it (P2-E9-10).
   *
   * THREE inputs, not two: the events, the focus book, and `liveToCard` — the
   * filter is applied per CARD, and events carry the live id. The first two live
   * in `state` and arrive through `set()`; the third is a registry deliberately
   * outside the notify path, which is why binding a live id calls this by hand.
   * Without that call a session bound AFTER its first event landed (a spawn that
   * crashes or finishes before `sessions:create` resolves) would sit in the
   * queue unfiltered until the next feed push.
   */
  private rederiveAttention(): void {
    this.relist();
    this.rederiveQueue();
    // …and the counters' set, off the UNfiltered feed — see `derivedCalls`.
    // Same three inputs as above, so it belongs in the same recompute: a card
    // bound after its first event landed would otherwise be counted under the
    // live id `cardIdForLive` falls back to, which no rail row carries.
    this.rederiveCalls();
  }

  /** Who calls the user: the feed, and the sessions that ask something now, whether their entry is still in it or not. */
  private rederiveCalls(): void {
    const cardOf = (liveId: string): string => this.cardIdForLive(liveId);
    const calls = callingCards(this.state.events, cardOf, this.asking);
    if (!sameCalls(calls, this.derivedCalls)) this.derivedCalls = calls;
    // ...and its quieter sibling (#1219), from the same feed in the same
    // recompute, so "N need you" and "N finished" can never be a push apart
    this.feedFinished = finishedCards(this.state.events, cardOf, this.asking);
    this.refilterFinished();
  }

  /** The cards whose session holds an approval or a question. True when they changed. */
  private rederiveAsking(): boolean {
    const next = new Set(
      this.state.sessions.filter((s) => s.status === 'needs-permission' || s.status === 'needs-input').map((s) => s.id)
    );
    if (sameSet(next, this.asking)) return false;
    this.asking = next;
    return true;
  }

  /**
   * Recompute what the queue is built from (#1773): the feed minus the finished
   * row of a card that is in the background. True when the rows changed; the
   * old array is kept when they did not, since readers compare by identity.
   * Its inputs are the feed, the background lists, the cards' statuses and
   * `liveToCard`, so `set` calls it on the second and third as well as through
   * `rederiveAttention`.
   */
  private relist(): boolean {
    const next = withoutBackground(this.state.events, (liveId) =>
      this.isInBackground(this.cardIdForLive(liveId))
    );
    if (next === this.derivedListed || sameItems(next, this.derivedListed)) return false;
    this.derivedListed = next;
    return true;
  }

  /** The queue over the listed feed, minus the `none` sessions (E9-10). */
  private rederiveQueue(): void {
    this.derivedAttention = attentionEvents(this.derivedListed, (liveId) =>
      this.focusPolicyFor(this.cardIdForLive(liveId))
    );
    this.derivedQueue = attentionQueue(this.derivedAttention);
  }

  /**
   * The finished set minus the cards whose "waiting" was dismissed (#1413):
   * such a card is not finished-and-unlooked-at, whether or not main's
   * acknowledgement has come back yet. The feed's own set, identity and all,
   * whenever no dismissal takes anything out of it.
   */
  private refilterFinished(): void {
    const raw = this.feedFinished;
    if ((this.state.waitDismissed.size === 0 && this.state.backgroundTasks.size === 0) || raw.size === 0) {
      this.derivedFinished = raw;
      return;
    }
    const kept = new Set<string>();
    // ...and minus a card in the background (#1752): its turn is over, but
    // what it started is still running, so it is not waiting for you yet
    for (const c of raw) if (!this.isWaitDismissed(c) && !this.isInBackground(c)) kept.add(c);
    if (kept.size === raw.size) this.derivedFinished = raw;
    // the same members as last time: keep its identity, so a status push that
    // changed nothing here re-renders nobody (#1752 runs this per push)
    else if (!sameSet(kept, this.derivedFinished)) this.derivedFinished = kept;
  }

  /**
   * Recompute §5.8's grouped prompt (P2-E9-11).
   *
   * Sticky on the CURRENT key, so a group already on screen keeps the card as
   * long as two sessions are still asking it — see `chooseBatch`.
   *
   * The early return is not an optimisation. The batch and the batched-id set
   * are read through `useSyncExternalStore`, which compares by identity: a new
   * object on every unrelated permission event would re-render the shell and
   * every mounted card, and would swap the grouped card's buttons for
   * identical-looking new ones between a user's read and their click.
   */
  private rederiveBatch(): void {
    const next = chooseBatch(this.state.pendingPermissions, this.derivedBatch?.key ?? null);
    if (sameBatch(next, this.derivedBatch)) return;
    this.derivedBatch = next;
    this.derivedBatchedIds = next
      ? new Set(next.members.map((m) => m.requestId))
      : NO_BATCHED_IDS;
  }

  /** The grouped prompt on screen right now, or null when nothing groups. */
  getPermissionBatch(): PermissionBatch | null {
    return this.derivedBatch;
  }

  /**
   * The requests the grouped card has taken responsibility for.
   *
   * A card's own review bar SKIPS these (`SessionGrid`), so one question is
   * asked in exactly one place. The direction of that coupling is the safe one:
   * this set only ever names requests a rendered group is holding, and it
   * empties the moment the group dissolves, so the worst a mistake here can do
   * is show a question twice. Nothing can make a held request appear nowhere.
   */
  getBatchedRequestIds(): ReadonlySet<string> {
    return this.derivedBatchedIds;
  }

  /**
   * Take one held request into the whole-fleet ledger.
   *
   * Idempotent by request id, because the two feeds overlap by design: the
   * `pendingPermissions` replay a mounting renderer asks for can race the live
   * push of the same request (E10-04 review P0#3 chose that overlap on purpose
   * — a missed push must never park the CLI).
   */
  addPendingPermission(r: PermissionRequestDto): void {
    this.addPendingPermissions([r]);
  }

  /**
   * Take a whole replay in ONE write.
   *
   * The `pendingPermissions` replay hands back everything main is holding, and
   * adding them one at a time would re-key the entire ledger and re-render
   * every subscriber once per request — a fleet coming back from a reload
   * paying N full renders for one answer that has not changed since the first.
   *
   * A duplicate is dropped, because the two feeds overlap BY DESIGN: the replay
   * races the live push of the same request (E10-04 review P0#3 chose that
   * overlap on purpose — a missed push must never park the CLI). Dropped with
   * one exception — a copy that carries a `cardId` the held one lacks WINS.
   * Main stamps the card id from `cardOfLive` at send time, so a push that beat
   * the binding carries none, and keeping the older copy would leave that
   * member reading "unnamed session" for the rest of the run.
   *
   * That last sentence is now DEFENSIVE rather than descriptive (#333). Main
   * binds the card in the same synchronous stretch that spawns the session, and
   * as of #333 a stream request for an unbound session is declined outright
   * rather than pushed — so a push with no `cardId` should no longer be
   * reachable at all. The rule stays because it costs one comparison and is the
   * right answer if that ever changes; do not read it as evidence that the race
   * exists. `permission-batches.sameBatch` carries the same wording and the same
   * caveat.
   */
  addPendingPermissions(incoming: readonly PermissionRequestDto[]): void {
    let next = this.state.pendingPermissions;
    for (const r of incoming) {
      const at = next.findIndex((p) => p.requestId === r.requestId);
      if (at < 0) {
        next = [...next, r];
      } else if (next[at].cardId === undefined && r.cardId !== undefined) {
        next = next.map((p, i) => (i === at ? r : p));
      }
    }
    if (next === this.state.pendingPermissions) return;
    this.set({ pendingPermissions: next });
  }

  /** Answered, released, or timed out — main said so. */
  removePendingPermission(requestId: string): void {
    const next = this.state.pendingPermissions.filter((p) => p.requestId !== requestId);
    if (next.length === this.state.pendingPermissions.length) return;
    this.set({ pendingPermissions: next });
  }

  /**
   * The session died; its questions die with it (#239).
   *
   * The same rule the cards apply, through the same function, for the reason
   * `dropRetired`'s docblock gives: main's release is explicitly best-effort,
   * and a ledger whose only correction comes from another process cannot repair
   * itself when that correction is what went missing. A grouped card holding a
   * dead session's question would offer an Allow that decides nothing and count
   * a session that is gone.
   */
  dropPendingPermissionsForLive(retiredLiveId: string): void {
    const next = dropRetired(this.state.pendingPermissions, retiredLiveId);
    if (next === this.state.pendingPermissions) return;
    this.set({ pendingPermissions: next });
  }

  setCards(cards: string[]): void {
    this.set({ cards });
  }
  setActiveCard(activeCard: string | null): void {
    this.set({ activeCard, lastActiveCard: activeCard ?? this.state.lastActiveCard });
  }
  /** What `sessions:cards` last reported — main's half of `state.sessions`. */
  setSessions(sessions: RailSession[]): void {
    this.rawSessions = sessions;
    this.publishSessions();
  }
  /** Cards that were dropped here. Their ids are not used again. */
  private readonly dropped = new Set<string>();
  /** Was it removed? A start that was asked for before that has nowhere to go any more. */
  wasDropped(cardId: string): boolean {
    return this.dropped.has(cardId);
  }
  /** This card is gone in main, and its row goes now: the next list says the same (issue 2380). */
  dropSession(cardId: string): void {
    this.dropped.add(cardId);
    this.rawSessions = this.rawSessions.filter((s) => s.id !== cardId);
    if (this.notStarted.has(cardId)) this.notStarted = new Map([...this.notStarted].filter(([id]) => id !== cardId));
    this.publishSessions();
    this.prunePlainOrder(this.state.plainOrder.filter((id) => id !== cardId));
  }
  /** Projects and their worktrees (E42, #1637). */
  setProjects(projects: RailProject[]): void {
    this.set({ projects, projectsRead: true });
  }

  // ── a workspace for each project (issue 2252) ─────────────────────────────
  private derivedWorkspaces: ReadonlyMap<string, WorkspaceId> = new Map();

  /** Which workspace every session is in, by card id. */
  getWorkspaces(): ReadonlyMap<string, WorkspaceId> {
    return this.derivedWorkspaces;
  }
  /** Is this card a PM of a project in the list (issues 2254 and 2352)? */
  isProjectPm(cardId: string | undefined): boolean {
    return projectOfPm(this.state.projects, cardId) !== undefined;
  }
  /** A PM that is not running, with a card that says so instead of starting it (issue 2380). */
  isPmShownClosed(cardId: string | undefined): boolean {
    return cardId !== undefined && this.isProjectPm(cardId) && this.getPresentation(cardId).suspended;
  }
  /** Undefined for a card no list has named yet: one that was made a moment ago. */
  workspaceOf(cardId: string): WorkspaceId | undefined {
    return this.derivedWorkspaces.get(cardId);
  }
  /**
   * Is this session's project one that is NOT on screen? No, while that is not
   * known, and never for a pinned one: its card stays on screen whichever
   * project is showing (issue 2253).
   */
  isElsewhere(cardId: string): boolean {
    if (this.isPinned(cardId)) return false;
    const ws = this.derivedWorkspaces.get(cardId);
    return ws !== undefined && ws !== this.state.showing;
  }
  private numbered: { of: unknown[]; list: RailSession[] } | null = null;
  /**
   * The sessions Ctrl+1 to Ctrl+9 count, in that order: the pinned ones first,
   * then the showing project's (issues 2252 and 2253). Not one that is not in
   * the list (its item has ended, issue 2256): nobody can count that one. The
   * one place that says so, for the keys and for the numbers drawn beside the names.
   */
  getNumbered(): RailSession[] {
    const { listed } = this.getRailOrder();
    const of = [listed, this.derivedWorkspaces, this.state.showing, this.state.pinned];
    if (!this.numbered || of.some((x, i) => x !== this.numbered?.of[i])) {
      this.numbered = { of, list: sortPinnedFirst(listed.filter((s) => !this.isElsewhere(s.id)), this.state.pinned) };
    }
    return this.numbered.list;
  }
  /** The one writer is `components/grid-workspaces`, which swaps the cards with it. */
  setShowing(showing: WorkspaceId): void {
    if (showing !== this.state.showing) this.set({ showing });
  }

  // ── cards main has never heard of (#687) ──────────────────────────────────
  //
  // `state.sessions` is a JOIN, and this is the half that does not come off the
  // wire. A card is minted in the renderer — `addSessionCardTo` generates the
  // id and adds the dockview panel — and main only learns of it when
  // `sessions:create` gets as far as `persist.upsert`, which sits AFTER the
  // spawn. Every refusal returns before it: bad input, an empty card id, a
  // folder that is not a directory, and a spawn that threw. So the card is on
  // screen, drawing #355's "Session didn't start" overlay, and `sessions:cards`
  // — built from `persist.list()` — cannot list it.
  //
  // That absence was not one missing row. `getRailOrder().flat` feeds
  // `layoutCards()`, so the card was invisible to `heldMaximize` (maximize and
  // Ctrl+Shift+M declined to rearrange around it), to Ctrl+1..9, to the
  // collapsed strip, to pinning and to close-all — while `docs/manual`
  // called the Sessions list "the complete inventory".
  //
  // WHY THE RENDERER AND NOT MAIN. The one-line alternative was to move
  // `persist.upsert` above the spawn so every card gets a record. It was
  // rejected for three reasons: a never-started card would then survive a
  // relaunch (today the `knownCards` sweep in `SessionGrid`'s `onReady` prunes
  // a restored panel with no record, deliberately); it edits the stretch of
  // `sessions:create` whose comments say three times that nothing may yield
  // inside it; and it breaks main's invariant that a persisted record means a
  // session really ran.
  private rawSessions: readonly RailSession[] = [];
  private notStarted: ReadonlyMap<string, RailSession> = new Map();

  /**
   * Main's list plus the cards only this window knows about.
   *
   * THE FILTER IS THE LOAD-BEARING LINE, and it is not defensive coding. A
   * card that was persisted by an EARLIER successful start and whose folder has
   * since gone reaches `startFailed` on the next look at it — `sessions:create`
   * refuses "folder is not a directory" — so it is marked here while ALSO being
   * in main's list, where it reads 'suspended'. Without the filter that card
   * gets two rows in the rail, two entries in `layoutCards()`, and two Ctrl+1..9
   * positions. Main wins: it has the accent, the badge, the group and the real
   * status, and this half has a title and a folder.
   *
   * IT IS ALSO WHAT MAKES `status === 'not-started'` MEAN SOMETHING DOWNSTREAM.
   * A row leaves here carrying that status only when main has no record of the
   * card, so `SessionsRail` can read the status off its props and know it is
   * looking at a card whose main-side actions would silently do nothing —
   * without asking the store, and without a second copy of this rule.
   * Self-correcting for the same reason: a retry that succeeds puts the card in
   * main's list, and this filter stops publishing our row from the next
   * `sessions:cards` refresh, whether or not anything cleared the mark.
   *
   * WHAT THE MINTED ROW DOES NOT CARRY, deliberately: an accent, a badge and an
   * `autoKey`. The first two are main's to assign at spawn — there is no
   * session to assign them for — and the rail already falls back to the neutral
   * edge for a row without one. The `autoKey` is the interesting absence: main
   * resolves it from the folder's git root (`sessions:cards` awaits `repoRoot`
   * per card), so whatever asks a row for its repository gets no answer for a
   * not-started card. Left that way on purpose — the renderer has no route to a
   * git root, and inventing a second answer to "which repo is this" is how two
   * surfaces start disagreeing.
   */
  /**
   * Every card id this window has ever had in its list (#774 review).
   *
   * UNION-ONLY, NEVER SUBTRACTED, and that is the point: it is what lets
   * `mayHoldForCard` tell "this card was closed" from "I have never heard of
   * this card", which are the same value in `sessions` and must not be the
   * same answer. Fed from the PUBLISHED join rather than from `setSessions`, so
   * a card minted locally and not yet known to main (#687) counts as seen.
   *
   * Unbounded in principle, bounded in practice by the cards opened in one run
   * of the app — a few dozen uuid strings.
   */
  private readonly everSeen = new Set<string>();

  private publishSessions(): void {
    for (const s of this.rawSessions) this.everSeen.add(s.id);
    for (const s of this.notStarted.values()) this.everSeen.add(s.id);
    if (this.notStarted.size === 0) {
      // the overwhelmingly common case — no copy, and `sessions` keeps the
      // identity `setSessions` handed us
      this.set({ sessions: this.rawSessions });
      return;
    }
    const known = new Set(this.rawSessions.map((s) => s.id));
    const extra = [...this.notStarted.values()].filter((s) => !known.has(s.id));
    this.set({ sessions: extra.length === 0 ? this.rawSessions : [...this.rawSessions, ...extra] });
  }

  /**
   * This card's `sessions:create` was refused — give it a row anyway (#687).
   *
   * Idempotent by VALUE, not merely by key: the lazy-spawn effect can re-run,
   * and re-publishing an identical row would hand `useSyncExternalStore` a new
   * array every time.
   */
  markCardNotStarted(card: { id: string; title: string; folder?: string }): void {
    const prior = this.notStarted.get(card.id);
    const row: RailSession = { ...card, status: 'not-started' };
    if (prior && sameNotStartedRow(prior, row)) return;
    // ...and nor is a mark the dedupe would swallow whole: main already lists
    // this card, so publishing would rebuild the rail order and notify every
    // subscriber for a list that cannot change. The MARK still has to be
    // recorded — `setSessions` can drop the card later — which is why this
    // returns after the write rather than before it, and why it is a second
    // early-out rather than a clause on the one above.
    const swallowed = this.rawSessions.some((s) => s.id === card.id);
    const next = new Map(this.notStarted);
    next.set(card.id, row);
    this.notStarted = next;
    if (!swallowed) this.publishSessions();
  }

  /**
   * It started, or it is gone — either way this row is no longer ours to draw.
   *
   * Called from the successful `sessions:create` branch, from both card-close
   * paths (`onDidRemovePanel` and `retireCard`'s panel-less branch), and it is
   * safe to call for a card that was never marked, which is why none of them
   * tests first.
   */
  clearCardNotStarted(cardId: string): void {
    if (!this.notStarted.has(cardId)) return;
    const next = new Map(this.notStarted);
    next.delete(cardId);
    this.notStarted = next;
    this.publishSessions();
  }

  /**
   * One card's task label, from main's push (P2-E7-06).
   *
   * A targeted patch rather than a re-read of `sessions:cards`: the label is the
   * only field that moved, and a refresh would resolve a git root per card every
   * time the CLI revised a title. Unknown cards are ignored — a push for a card
   * this window has not listed yet is answered by the list itself when it
   * arrives, and inventing a row from one field would put a session with no
   * title, folder or status in the rail.
   *
   * PATCHES THE RAW LIST, not `state.sessions` (#687). The published list is a
   * join now, and writing the joined array back as the raw one would bake every
   * not-started row into main's half — where the next `setSessions` could no
   * longer replace it and the dedupe above could no longer see it. A label only
   * ever arrives for a card main knows, so the miss is not a case to handle.
   */
  setTaskLabel(cardId: string, taskLabel: string | undefined): void {
    const i = this.rawSessions.findIndex((s) => s.id === cardId);
    if (i < 0 || this.rawSessions[i].taskLabel === taskLabel) return;
    const sessions = [...this.rawSessions];
    sessions[i] = { ...sessions[i], taskLabel };
    this.rawSessions = sessions;
    this.publishSessions();
  }
  /** How much task label the card header may draw (#877). */
  getTaskLabelSize(): TaskLabelSize {
    return this.getState().taskLabelSize;
  }

  /**
   * The owner changed the size — tell every card.
   *
   * Tolerant of junk for the same reason the loader is: an unreadable value is
   * one nobody chose, so it lands on the default rather than on the smallest.
   */
  setTaskLabelSize(size: unknown): void {
    const next = taskLabelSizeOf(size);
    if (next === this.getState().taskLabelSize) return;
    this.set({ taskLabelSize: next });
  }

  /** Replace the event list (a push from main, or the initial list). */
  setEvents(events: EventDto[]): void {
    this.feedDelivered = true;
    this.set({ events });
  }

  // Has the feed ever handed us a list? NOT the same as `events.length > 0`:
  // the store starts with an empty array, and E9-05's reveal-on-attention has
  // to tell "the feed has not spoken yet" from "the feed says nothing is
  // waiting". Getting that wrong makes the FIRST real list look like a burst of
  // new events and unfolds every session that was blocked when you quit
  // (P2-E9-05 review, blocker 2). Outside the notify path — nothing renders
  // from it; the events array's own identity change is what re-runs readers.
  private feedDelivered = false;
  hasFeed(): boolean {
    return this.feedDelivered;
  }

  /**
   * Advance the attention walk one step and return where to go.
   *
   * Reads and writes `visited` SYNCHRONOUSLY. Two presses in one frame must
   * advance two steps: if this waited for a React commit between them, the
   * second press would recompute from the same visited set and hand back the
   * same session. That is the entire reason this is a store and not useState.
   */
  advanceQueue(): EventDto | null {
    const { next, visited } = nextInQueue(this.derivedAttention, this.state.visited);
    // an empty queue is a no-op: nextInQueue still hands back a fresh Set, and
    // storing it would re-render the whole App on every dead press
    if (!next && visited.size === 0 && this.state.visited.size === 0) return null;
    this.set({ visited });
    return next;
  }

  /**
   * The user went to this card for what it asks, from its line in Needs you: a
   * visit, as a press of Ctrl+Space is, so the next press goes on from there.
   * Only for the approval or question itself, not for a review or a loop that
   * is on the card as well. No other way of going to a session is a visit.
   */
  visitAsking(cardId: string): void {
    for (const e of this.derivedAttention) {
      if (callOf(e) !== 'needs' || this.cardIdForLive(e.sessionId) !== cardId) continue;
      this.set({ visited: withVisit(this.state.visited, this.derivedAttention, e.id) });
    }
  }

  // ── presentation (P2-E15-08) ────────────────────────────────────────────
  // Part of `state`, unlike the registries below: cards RENDER from this, and
  // E9-07's layout modes will drive every card's rung at once.
  //
  // Persistence is INJECTED rather than imported. The store writing to the ui
  // blob directly would put the preload bridge on its dependency path, and the
  // point of P2-E15-07 was a state layer that can be tested on its own.
  private persistPresentation: (blob: Record<string, PersistedPresentation>) => void = () => {};

  setPresentationPersister(fn: (blob: Record<string, PersistedPresentation>) => void): void {
    this.persistPresentation = fn;
  }

  /** One card's presentation. Unknown cards share ONE frozen default object,
   *  so a `useSyncExternalStore` snapshot for a card with no record is stable. */
  getPresentation(cardId: string | undefined): CardPresentation {
    return (cardId ? this.state.presentation.get(cardId) : undefined) ?? DEFAULT_PRESENTATION;
  }

  /**
   * One card's CURRENT title, or undefined if nothing here knows it (#196).
   *
   * Here rather than as a `.find()` at each call site because a card's title is
   * about to have more than one reader: it names the Session view's landmark,
   * and `PanelContext.title` offers it to every other panel that has to say
   * which session it belongs to.
   *
   * A `string | undefined` snapshot, so `useSyncExternalStore` settles it by
   * value — this is the exception to the recompute-on-mutation rule the derived
   * arrays above follow, which exists only because a fresh OBJECT per call
   * loops React forever.
   */
  getCardTitle(cardId: string | undefined): string | undefined {
    if (!cardId) return undefined;
    return this.state.sessions.find((s) => s.id === cardId)?.title;
  }

  /**
   * One card's accent colour, or undefined if this card has none (#312).
   *
   * Here for `getCardTitle`'s reason, and read by the tab strip: §5.11 says a
   * session's identity renders IDENTICALLY everywhere it appears, and the card
   * TAB was the one place that painted a grey dot for every session while the
   * card header — the same component, further down the same file — drew that
   * session's real accent on its border.
   *
   * Deliberately NOT one `getCardIdentity()` returning `{accent, provider}`: a
   * fresh object per call re-renders `useSyncExternalStore` forever. Scalar
   * snapshots settle by value, which is the same exception `getCardTitle`
   * documents above.
   */
  getCardAccent(cardId: string | undefined): string | undefined {
    if (!cardId) return undefined;
    return this.state.sessions.find((s) => s.id === cardId)?.accent;
  }

  /** Where one card's agent works now, when it moved into a worktree (#1616),
   *  or undefined. Scalar, for the reason `getCardAccent` documents. */
  getCardWorkFolder(cardId: string | undefined): string | undefined {
    if (!cardId) return undefined;
    return this.state.sessions.find((s) => s.id === cardId)?.workFolder;
  }

  /** Which AI one card is on (#1293; the AI chip's too, #1294), or undefined.
   *  Scalar, for the reason `getCardAccent` documents. */
  getCardProvider(cardId: string | undefined): string | undefined {
    if (!cardId) return undefined;
    return this.state.sessions.find((s) => s.id === cardId)?.providerId;
  }

  /** The STORED object, as `getCardSwitchBack`'s; undefined when it is not asleep (issue 2377). */
  getCardAsleep(cardId: string | undefined): RailSession['asleep'] {
    if (!cardId) return undefined;
    return this.state.sessions.find((s) => s.id === cardId)?.asleep;
  }

  /** The AI of a running session that only the user may write to (issue 2344). */
  getCardHeldOn(cardId: string | undefined): string | undefined {
    if (!cardId) return undefined;
    return this.state.sessions.find((s) => s.id === cardId)?.heldOn;
  }

  /** ...or that sleeps, and whose PM is gone: only another AI helps. */
  isCardHeldForGood(cardId: string | undefined): boolean {
    return cardId !== undefined && this.state.sessions.find((s) => s.id === cardId)?.heldPmGone === true;
  }

  /** Its PM is in no project: closing that one ends it and removes it, so it cannot be closed for now and opened again. */
  isPmOfNoProject(cardId: string | undefined): boolean {
    const pm = cardId === undefined ? undefined : this.state.starters.get(cardId);
    return pm !== undefined && this.state.projectsRead && !this.isProjectPm(pm);
  }

  /** How much waits for one card: a PM the user closed (issue 2432). 0 for any other. */
  getCardOwed(cardId: string | undefined): number {
    return (cardId && this.state.sessions.find((s) => s.id === cardId)?.owed) || 0;
  }

  /**
   * The way back after an AI switch (#1294). The STORED object, never a fresh
   * one, so `useSyncExternalStore` settles: it only changes identity when
   * `sessions:cards` is read again.
   */
  getCardSwitchBack(cardId: string | undefined): RailSession['switchBack'] {
    if (!cardId) return undefined;
    return this.state.sessions.find((s) => s.id === cardId)?.switchBack;
  }

  /**
   * The person's own Claude options a card's live session was started with
   * (issue 1651), one line each, joined for the hover. A STRING, so
   * `useSyncExternalStore` settles on equal values; '' when there are none.
   */
  getCardExtraArgs(cardId: string | undefined): string {
    if (!cardId) return '';
    return (this.state.sessions.find((s) => s.id === cardId)?.extraArgs ?? []).join('  ');
  }

  /** One card's status as the rail sees it (#1293: the tab's ring), or
   *  undefined. Scalar, like the accent and provider above. */
  getCardStatus(cardId: string | undefined): string | undefined {
    if (!cardId) return undefined;
    return this.state.sessions.find((s) => s.id === cardId)?.status;
  }

  /** Seed the map from the ui blob at boot. Does not persist — it just read it. */
  initPresentation(map: ReadonlyMap<string, CardPresentation>): void {
    this.set({ presentation: new Map(map) });
  }

  setPresentation(cardId: string | undefined, patch: Partial<CardPresentation>): void {
    if (!cardId) return; // a panel with no card id has no durable identity
    const cur = this.getPresentation(cardId);
    const to = { ...cur, ...patch };
    // opened again, whichever way: nothing keeps it closed any more (issue 2259)
    const next: CardPresentation = Object.freeze({ ...to, keptClosed: to.keptClosed && to.suspended });
    // a no-op write must not publish a new object: slots are recaptured on
    // every layout change, and identity is what tells React to re-render
    if (samePresentation(cur, next)) return;
    const map = new Map(this.state.presentation);
    map.set(cardId, next);
    this.set({ presentation: map });
    if (persistedChanged(cur, next)) this.persistPresentation(persistablePresentation(map));
  }

  isHidden(cardId: string | undefined): boolean {
    return this.getPresentation(cardId).ladder === 'hidden';
  }

  /** Started by another session and never opened (issue 1892): see
   *  `CardPresentation.unopened`. */
  isUnopened(cardId: string | undefined): boolean {
    return this.getPresentation(cardId).unopened;
  }

  /** The card is gone for good — retire its record at that moment rather than
   *  waiting for the next boot's prune. */
  forgetPresentation(cardId: string): void {
    if (!this.state.presentation.has(cardId)) return;
    const map = new Map(this.state.presentation);
    map.delete(cardId);
    this.set({ presentation: map });
    this.persistPresentation(persistablePresentation(map));
  }

  /**
   * Forget every card's remembered `slot` and `home` — the LAYOUT did not come
   * back (#657).
   *
   * A slot names a dockview group by its id, and those ids are minted per
   * dockview instance ("1", "2", ...). While the saved layout restores they
   * round-trip with it and a remembered id means what it meant last launch. If
   * it does NOT restore — nothing was saved, or `fromJSON` threw on a corrupt
   * blob — the grid starts minting from the beginning, and a persisted
   * `groupId: '2'` now names a group that belongs to somebody else entirely.
   * `homeGroupId`/`placeAt` can refuse an id that is GONE; neither can see a
   * live id that is a coincidence.
   *
   * So the records are dropped at exactly the moment they stopped meaning
   * anything, rather than read later and half-trusted. The user loses nothing
   * they can see: without the layout there are no slots to go back to.
   */
  forgetSlots(): void {
    let changed = false;
    const map = new Map(this.state.presentation);
    for (const [cardId, p] of map) {
      if (!p.slot && !p.home) continue;
      map.set(cardId, Object.freeze({ ...p, slot: null, home: null }));
      changed = true;
    }
    if (!changed) return;
    this.set({ presentation: map });
    this.persistPresentation(persistablePresentation(map));
  }

  /** Forget records for cards that no longer exist (called after boot, when the
   *  known-card list is in). */
  prunePresentation(knownCardIds: Iterable<string>): void {
    const next = prunePresentation(this.state.presentation, knownCardIds);
    if (!next) return;
    this.set({ presentation: next });
    this.persistPresentation(persistablePresentation(next));
  }

  // ── focus-stealing policy (P2-E9-10) ────────────────────────────────────
  // Persistence is INJECTED, exactly as it is for presentation above: the store
  // writing to the ui blob directly would put the preload bridge on its
  // dependency path, and the point of P2-E15-07 was a state layer testable on
  // its own. Global + per-session, no groups, because §5.8 specifies exactly
  // that for this setting.
  private persistFocusPolicies: (blob: Record<string, unknown> | null) => void = () => {};

  setFocusPolicyPersister(fn: (blob: Record<string, unknown> | null) => void): void {
    this.persistFocusPolicies = fn;
  }

  getFocusPolicies(): FocusBook {
    return this.state.focusPolicies;
  }

  /** Seed the book from the ui blob at boot. Does not persist — it just read it. */
  initFocusPolicies(book: FocusBook): void {
    this.set({ focusPolicies: book });
  }

  /** Replace the book (the pure edits live in lib/focus-policy). */
  setFocusPolicies(book: FocusBook): void {
    if (book === this.state.focusPolicies) return;
    this.set({ focusPolicies: book });
    this.persistFocusPolicies(persistableFocusPolicies(book));
  }

  /** The focus policy governing this card, its override resolved. */
  focusPolicyFor(cardId: string | undefined): FocusPolicy {
    return resolveFocusPolicy(this.state.focusPolicies, cardId);
  }

  /** Forget overrides for cards that no longer exist. Called from the same
   *  place `prunePresentation` is, and for the same reason. */
  pruneFocusPolicies(knownCardIds: Iterable<string>): void {
    const next = pruneFocusPolicies(this.state.focusPolicies, knownCardIds);
    if (!next) return;
    this.set({ focusPolicies: next });
    this.persistFocusPolicies(persistableFocusPolicies(next));
  }

  // ── layout mode (P2-E9-07) ──────────────────────────────────────────────
  // Persistence is INJECTED, exactly as it is for presentation and the focus
  // policy above, and for the same reason: the store must not have the preload
  // bridge on its dependency path (P2-E15-07).
  private persistLayout: (blob: Record<string, unknown> | null) => void = () => {};

  setLayoutPersister(fn: (blob: Record<string, unknown> | null) => void): void {
    this.persistLayout = fn;
  }

  getLayout(): LayoutState {
    return this.state.layout;
  }

  /** Seed from the ui blob at boot. Does not persist — it just read it. */
  initLayout(layout: LayoutState): void {
    this.set({ layout });
  }

  /** Replace the layout state (the pure edits live in lib/layout-mode). */
  setLayout(layout: LayoutState): void {
    if (layout === this.state.layout) return;
    this.set({ layout });
    this.persistLayout(persistableLayout(layout));
  }

  /** Forget a maximize (and its snapshot) whose card is gone. Called from the
   *  same place `prunePresentation` is, and for the same reason. */
  pruneLayout(knownCardIds: Iterable<string>): void {
    this.writeLayout(pruneLayout(this.state.layout, knownCardIds));
  }

  /** The card is gone for good — retire its layout records at that moment
   *  rather than waiting for the next boot's prune, exactly as
   *  `forgetPresentation` does and at the same call sites. */
  forgetLayoutCard(cardId: string): void {
    this.writeLayout(forgetLayoutCard(this.state.layout, cardId));
  }

  private writeLayout(next: LayoutState | null): void {
    if (!next) return; // nothing stale: no write, no re-render
    this.set({ layout: next });
    this.persistLayout(persistableLayout(next));
  }

  // ── pinning (P2-E9-09) ──────────────────────────────────────────────────
  // Persistence is INJECTED, exactly as it is for presentation, the focus
  // policy and layout above, and for the same reason: the store must not have
  // the preload bridge on its dependency path (P2-E15-07). The rules are
  // lib/pinning's.
  private persistPins: (blob: string[] | null) => void = () => {};

  setPinPersister(fn: (blob: string[] | null) => void): void {
    this.persistPins = fn;
  }

  getPins(): PinSet {
    return this.state.pinned;
  }

  /** Is this card pinned? Delegated to lib/pinning rather than asking the Set
   *  directly, so "pinned" has ONE definition — the exemptions all reach it
   *  through here or through the same function. */
  isPinned(cardId: string | undefined): boolean {
    return isPinned(this.state.pinned, cardId);
  }

  /** Seed from the ui blob at boot. Does not persist — it just read it. */
  initPins(pins: PinSet): void {
    this.set({ pinned: pins });
  }

  /** Pin or unpin one card — §5.8's one gesture, both ways. A no-op is skipped
   *  entirely: `withPin` hands the same set back, and re-deriving rail order
   *  over it would re-render every row for nothing. */
  setPinned(cardId: string, pinned: boolean): void {
    this.writePins(withPin(this.state.pinned, cardId, pinned));
  }

  togglePin(cardId: string): void {
    this.writePins(togglePin(this.state.pinned, cardId));
  }

  /** The card is gone for good — retire its pin at that moment rather than
   *  waiting for the next boot's prune, exactly as `forgetPresentation` does
   *  and at the same call sites. */
  forgetPin(cardId: string): void {
    this.setPinned(cardId, false);
  }

  /** Forget pins for cards that no longer exist. Called from the same place
   *  `prunePresentation` is, and for the same reason. */
  prunePins(knownCardIds: Iterable<string>): void {
    const next = prunePins(this.state.pinned, knownCardIds);
    if (next) this.writePins(next);
  }

  private writePins(next: PinSet): void {
    if (next === this.state.pinned) return;
    this.set({ pinned: next });
    this.persistPins(persistablePins(next));
  }

  // ── the order of the plain sessions (#559) ────────────────────────────────
  // Persistence is INJECTED, exactly as it is for pins above and for the same
  // reason (P2-E15-07). The RULES are lib/rail-order's — including the one that
  // decides what happens when an arrangement meets a pin.
  private persistPlainOrder: (ids: string[]) => void = () => {};

  setPlainOrderPersister(fn: (ids: string[]) => void): void {
    this.persistPlainOrder = fn;
  }

  /** Is the order on record? The first one is shown before it is sure (issue 2257). */
  private plainOrderOnRecord = true;

  /**
   * Seed from the ui blob at boot, or with the first order (`seedPlainOrder`).
   * Does not persist. `onRecord` false: shown only, so that no tidying up may
   * write it down.
   */
  initPlainOrder(ids: readonly string[], onRecord = true): void {
    this.plainOrderOnRecord = onRecord;
    if (!sameItems(ids, this.state.plainOrder)) this.set({ plainOrder: ids });
  }

  /** The WHOLE list as it is to stand, not a delta: what a drop, or a step, lands in. */
  setPlainOrder(ids: readonly string[]): void {
    if (sameItems(ids, this.state.plainOrder)) return;
    this.set({ plainOrder: ids });
    this.plainOrderOnRecord = true;
    this.persistPlainOrder([...ids]);
  }

  /** Main's half of a PM's place, injected as `persistPlainOrder` is. */
  private persistPmOrder: (projectId: string, ids: string[]) => void = () => {};

  setPmOrderPersister(fn: (projectId: string, ids: string[]) => void): void {
    this.persistPmOrder = fn;
  }

  /**
   * The rows of one place in another order (issue 2354): what a drop, or a step,
   * lands in. A project's PMs are listed in its record, which is main's; the
   * user's own sessions, of whichever place, are the one plain order.
   */
  arrange(place: Pick<RowPlace, 'of' | 'project'>, ids: readonly string[]): void {
    if (place.of === 'own') return this.setPlainOrder(withPlace(this.derivedRail.plainIds, ids));
    const project = this.state.projects.find((p) => p.id === place.project);
    if (!project) return;
    const pms = withPlace(pmsOf(project), ids);
    if (sameItems(pms, pmsOf(project))) return;
    // shown at once; main writes it, and the next read of the projects says what it wrote
    this.set({ projects: this.state.projects.map((p) => (p === project ? { ...p, pms } : p)) });
    this.persistPmOrder(project.id, pms);
  }

  /**
   * Move one row a step up or down in its place — the keyboard's whole
   * vocabulary (§5.32: a drag is never the only way to do something).
   *
   * Answers whether it moved, so the caller can announce a real change and stay
   * silent about a no-op. The rail's derived order is the list it steps in, so
   * the keyboard and the eye cannot disagree about what "up" meant — and the
   * pin rule is enforced by `stepReorder` rather than re-guessed here.
   */
  reorderSession(cardId: string, delta: -1 | 1): boolean {
    const place = placeOf(this.derivedRail, cardId);
    if (!place) return false;
    const { links, carried } = this.derivedRail.nesting;
    // among PMs there is nothing that stands first but a pin
    const pms = place.of === 'pms' ? NO_PMS : this.state.pmCards;
    const next = stepReorder(place.ids, cardId, delta, this.state.pinned, links, pms, carried);
    if (!next) return false;
    this.arrange(place, next);
    return true;
  }

  /** Forget cards that no longer exist. Called from the same boot sweep
   *  `prunePins` is, and for the same reason. */
  prunePlainOrder(knownCardIds: Iterable<string>): void {
    const known = new Set(knownCardIds);
    const kept = this.state.plainOrder.filter((id) => known.has(id));
    if (this.plainOrderOnRecord) this.setPlainOrder(kept);
    else this.initPlainOrder(kept, false);
  }

  // ── dispatch lineage + ephemerality (#951, §5.15) ────────────────────────
  // Both ride the ui-blob edge `pinned` and `plainOrder` do, and the lineage is
  // in `state` for the same reason they are: the rail's NESTING is rail order, so
  // it has to re-derive on a write.

  private persistLineage: (blob: Record<string, string> | null) => void = () => {};

  setLineagePersister(fn: (blob: Record<string, string> | null) => void): void {
    this.persistLineage = fn;
  }

  getLineage(): LineageMap {
    return this.state.lineage;
  }

  /** Who started whom (issue 1869's mirror of `lib/started-sessions`). */
  getStarters(): ReadonlyMap<string, string> {
    return this.state.starters;
  }

  /** The one writer is `lib/started-sessions`; an unchanged map changes nothing. */
  setStarters(starters: ReadonlyMap<string, string>): void {
    const now = this.state.starters;
    if (now.size === starters.size && [...starters].every(([k, v]) => now.get(k) === v)) return;
    this.set({ starters });
  }

  /** Which cards are PM sessions (issue 2144's mirror of `lib/pm-records`). */
  getPmCards(): ReadonlySet<string> {
    return this.state.pmCards;
  }

  /** The one writer is `lib/pm-records`; an unchanged set changes nothing. */
  setPmCards(pmCards: ReadonlySet<string>): void {
    const now = this.state.pmCards;
    if (now.size === pmCards.size && [...pmCards].every((id) => now.has(id))) return;
    this.set({ pmCards });
  }

  /** Which session reviews which worker session (issue 2183's mirror of `lib/pm-records`). */
  getReviews(): ReadonlyMap<string, string> {
    return this.state.reviews;
  }

  /** The one writer is `lib/pm-records`; an unchanged map changes nothing. */
  setReviews(reviews: ReadonlyMap<string, string>): void {
    const now = this.state.reviews;
    if (now.size === reviews.size && [...reviews].every(([k, v]) => now.get(k) === v)) return;
    this.set({ reviews });
  }

  /** What each PM has running (issue 2256's mirror of `lib/pm-records`). */
  getPmWork(): WorkByPm {
    return this.state.pmWork;
  }

  /** The one writer is `lib/pm-records`; the same work changes nothing. */
  setPmWork(pmWork: WorkByPm): void {
    if (!sameWork(this.state.pmWork, pmWork)) this.set({ pmWork });
  }

  /** Seed from the ui blob at boot. Does not persist — it just read it. */
  initLineage(lineage: LineageMap): void {
    this.set({ lineage });
  }

  /**
   * Record that `childCardId` was dispatched by `parentCardId`.
   *
   * CARD ids on both sides, which is the whole of why this is persisted state and
   * not a lookup: the live ids at either end churn on every resume, and §5.15's
   * nesting has to survive a relaunch.
   */
  setDispatchParent(childCardId: string, parentCardId: string): void {
    this.writeLineage(withParent(this.state.lineage, childCardId, parentCardId));
  }

  /**
   * A card went away — forget it as a child AND as a parent.
   *
   * Called from `forgetClosedCard`, the one list both close paths run. Forgetting
   * the parent direction is what makes the done-when's *"the author being closed
   * first leaves the child as an ordinary top-level session rather than an orphan
   * with a dangling ↳"* a fact about the DATA as well as about the paint — the
   * nesting pass already renders such a child flat, so this is the record catching
   * up with what the user can see.
   */
  forgetDispatchLineage(cardId: string): void {
    const next = withoutCard(this.state.lineage, cardId);
    if (next) this.writeLineage(next);
  }

  /** Forget records naming cards that no longer exist. Called from the same boot
   *  sweep `prunePins` is, and for the same reason. */
  pruneLineage(knownCardIds: Iterable<string>): void {
    const next = pruneLineage(this.state.lineage, knownCardIds);
    if (next) this.writeLineage(next);
  }

  private writeLineage(next: LineageMap): void {
    if (next === this.state.lineage) return;
    this.set({ lineage: next });
    this.persistLineage(persistableLineage(next));
  }

  private persistDispatchRetire: (value: DispatchRetirePolicy) => void = () => {};

  setDispatchRetirePersister(fn: (value: DispatchRetirePolicy) => void): void {
    this.persistDispatchRetire = fn;
  }

  getDispatchRetire(): DispatchRetirePolicy {
    return this.state.dispatchRetire;
  }

  /** Seed from the ui blob at boot. Does not persist — it just read it. */
  initDispatchRetire(value: unknown): void {
    this.set({ dispatchRetire: dispatchRetireOf(value) });
  }

  /**
   * The setting changed.
   *
   * ⚠️ AN UNRECOGNISED VALUE IS IGNORED, NOT DEFAULTED (review). Running it
   * through `dispatchRetireOf` here would make a bad WRITE overwrite a choice the
   * user really made — `auto-close` plus one junk call lands on `linger`, which is
   * a setting they never picked. The default belongs on the READ path, where
   * `initDispatchRetire` already puts it: there, "we cannot read this" and "nobody
   * has chosen" genuinely are the same thing.
   */
  setDispatchRetire(value: unknown): void {
    if (!isDispatchRetirePolicy(value)) return;
    if (value === this.state.dispatchRetire) return;
    this.set({ dispatchRetire: value });
    this.persistDispatchRetire(value);
  }

  // ── urgency strip (P2-E9-04) ────────────────────────────────────────────
  // Part of `state`, like presentation and unlike the registries below: the
  // strip RENDERS from it, and the attention jump writes it from a keydown
  // handler that runs outside React's commit — the same synchronous-read
  // requirement that made this a store in the first place.

  /**
   * The lamp for this card just took a jump: light it, so the user can see
   * WHICH session called them after they arrive (§5.8's delayed urgency reset).
   * Takes a CARD id — a live id churns on every resume, and a lamp that went
   * dark because the session respawned would defeat the whole point.
   *
   * It does NOT start the beat — `startUrgencyBeat` does, from the paint. `now`
   * is only the sweep's clock here, and stays injectable so the rule is
   * unit-testable without a fake one.
   */
  markUrgency(cardId: string, now: number = Date.now()): void {
    if (!cardId) return;
    this.set({ urgency: markLit(this.state.urgency, cardId, now) });
  }

  /**
   * The strip has PAINTED these lamps lit — start their beat (#320, Dan
   * 2026-08-10). Called from the frame after the commit that drew them, so the
   * ~1.5s a human gets to read the lamp is 1.5s of the lamp being on the
   * screen, not 1.5s that may have been spent getting there.
   *
   * A no-op write is skipped entirely, exactly as `expireUrgency`'s is: this
   * runs after the paint of every urgency change, and most of them have nothing
   * waiting on one.
   */
  startUrgencyBeat(cardIds: Iterable<string>, now: number = Date.now()): void {
    const next = startBeat(this.state.urgency, cardIds, now);
    if (!next) return;
    this.set({ urgency: next });
  }

  /** The beat has passed — put the expired lamps out. A no-op write is skipped
   *  entirely: the strip arms a timer per lit lamp, and a stray fire must not
   *  re-render every card. */
  expireUrgency(now: number = Date.now()): void {
    const next = pruneLit(this.state.urgency, now);
    if (!next) return;
    this.set({ urgency: next });
  }

  // ── imperative registries ───────────────────────────────────────────────
  // Everything below is deliberately OUTSIDE the notify path: nothing renders
  // from it, so a write must not cost a re-render. Do not build a
  // useSyncExternalStore selector over any of it — it would never update.
  //
  // ── live-id ↔ card mapping ──────────────────────────────────────────────
  /**
   * Bind a live session to its card — and unbind whatever was bound to that
   * card before, so the invariant is ONE live id per card.
   *
   * The sweep mirrors main's reap (#187 → PR #199): a crash-respawn gives the
   * card a fresh live id, and without this the corpse's entry stayed for the
   * rest of the run — one more per crash-respawn cycle, released only when the
   * card is closed (`forgetCardLiveIds`). It is a forward map, so a leftover
   * could not misroute anything; it was unbounded growth, plus a dead id that
   * went on resolving to a live card long after main had stopped believing it.
   *
   * Sweeping here rather than at the call site is deliberate: `mapLiveToCard`
   * is the only way a binding is created, so the invariant cannot be forgotten
   * by a future second caller.
   */
  mapLiveToCard(liveId: string, cardId: string): void {
    // Re-binding the IDENTICAL pair happens on every remount over a still-
    // running session (hide/reveal, a ladder move, a pop-out): `sessions:create`
    // adopts the running session and hands back its own id (main's pass 2,
    // #187). Since #224 the sweep below releases the grant too, so it must not
    // run here — that would revoke a LIVE session's allow-all. By the
    // one-live-id-per-card invariant this method establishes, the sweep would
    // have found this entry and nothing else, so returning is equivalent for
    // the map itself.
    if (this.liveToCard.get(liveId) === cardId) return;
    // Through `forgetCardLiveIds` rather than a second loop, so "unbind this
    // card" has ONE implementation — and so a respawn releases everything else
    // keyed by the corpse's id, not just the binding.
    this.forgetCardLiveIds(cardId);
    this.liveToCard.set(liveId, cardId);
    // the silenced-feed filter is keyed by card and reads this map (E9-10)
    this.rederiveOwners();
    // a grant that landed before its id was bound now belongs to a card (#1434)
    if (this.allowAllByLive.has(liveId)) this.notifyListeners();
  }
  cardIdForLive(liveId: string): string {
    return this.liveToCard.get(liveId) ?? liveId;
  }

  /**
   * Does this card still exist? (#774)
   *
   * ⚠️ ONLY MEANINGFUL ONCE `sessionsLoaded()` IS TRUE — before that it answers
   * false for every card in existence. Its caller must not read that as "gone";
   * see the guard at the sibling-message listener in `App.tsx`.
   *
   * ⚠️ `sessions`, NOT `cards`, AND THE DIFFERENCE IS THE WHOLE REASON THIS IS
   * A METHOD. `state.cards` is dockview's PANEL list: hiding a card removes its
   * panel (`removePanelKeepingSlot`), so a collapsed or hidden card is absent
   * from it while being very much still there. `state.sessions` is the
   * card-keyed join from main plus the locally-minted cards main has not heard
   * of yet (#687), and it loses a card only when the card is really closed.
   *
   * Its caller is the sibling-message push, which refuses a message whose card
   * has gone — and the card most likely to be holding an unread message is
   * exactly the hidden one. Asking `cards` there would answer "gone" for the
   * case the feature exists to serve, so the choice is named once, here, rather
   * than being re-made correctly at each call site.
   */
  hasCard(cardId: string): boolean {
    return this.state.sessions.some((s) => s.id === cardId);
  }

  /**
   * May a message from another session be HELD for this card? (#774)
   *
   * The predicate the `sessions:siblingMessage` listener passes to
   * `receiveSiblingMessage`. It lives here, not at that call site, because it
   * is the difference between two questions that look like one, and answering
   * the wrong one destroys a live session's message.
   *
   *   **"Is it in the list?" is not "has it been closed?"**
   *
   * Refusing is only honest for a card this window has SEEN and then lost.
   * A card it has never listed is one it does not know about — which is not
   * the same as one that is gone, and there are two ordinary ways to be in
   * that state:
   *
   *   1. the boot window. This listener is live from the first commit, while
   *      `sessions` arrives on a round trip that resolves a git root per card.
   *      A renderer reload sits here with every session in main still running.
   *   2. ⚠️ A CARD MAIN HAS BOUND AND THIS LIST HAS NOT CAUGHT UP WITH — the
   *      case the first version of this fix missed (#774 review round 2).
   *      `sessions:create` binds the card at its END and the refresh follows;
   *      a `send_to_session` at a just-spawned sibling lands inside that gap,
   *      which is exactly the orchestrator-and-workers pattern this app is
   *      built for. And if `sessions:cards` starts failing, `latestWins`
   *      rightly declines to apply the answer — so the list FREEZES while main
   *      keeps minting cards, and "not in my list" would then condemn every
   *      new card for ever. Our own breakage must never block a session.
   *
   * Hence `everSeen`: union-only, never subtracted. Errs toward HOLDING, the
   * direction this whole delivery design errs in — a message wrongly held
   * waits in a card the user can open, and a message wrongly refused is a
   * confident lie about work that went nowhere.
   */
  mayHoldForCard(cardId: string): boolean {
    return !this.everSeen.has(cardId) || this.hasCard(cardId);
  }
  /**
   * Release the card's binding — and everything else keyed by the live id that
   * binding named. Since `mapLiveToCard` sweeps, there is at most one to find —
   * but it is a FORWARD map, so finding it is still a scan. Delete-while-
   * iterating is safe on a Map: an entry removed before it is reached is simply
   * never visited.
   *
   * This is the one place a BOUND live id stops being current, so it is where
   * the per-live-id registries are released (#224). Every caller has already
   * ended that session — card close, the dropLive suspend on a popout window
   * close, restart, and the respawn sweep in `mapLiveToCard`. HIDING
   * deliberately does not come through here (it keeps the record and the
   * running session), so a hidden card keeps its grant — correct, since the
   * session it was granted to is still running.
   *
   * The registries this store owns are released HERE; the ones other surfaces
   * own are told, via `subscribeLiveRetired` below (#239). #224 left that as a
   * residual — `setAllowAll` could still be handed an id this map never held,
   * because the review bar went on offering a torn-down session's question and
   * "Allow all" answered it. The signal closes that for the teardowns which come
   * through here, which is every renderer-side one; a session that dies on its
   * own never reaches this method, and the grid drops its held requests off
   * `sessions:exited` instead.
   */
  forgetCardLiveIds(cardId: string): void {
    const retired: string[] = [];
    let droppedAllowAll = false;
    for (const [liveId, cid] of this.liveToCard) {
      if (cid !== cardId) continue;
      this.liveToCard.delete(liveId);
      if (this.allowAllByLive.delete(liveId)) droppedAllowAll = true;
      retired.push(liveId);
    }
    // Batched, so the loop over `liveToCard` is finished before any subscriber
    // can re-enter this store. (With the one-live-id-per-card invariant there
    // is at most one id here, so nothing today can observe the difference —
    // this is what keeps that from becoming a constraint on the invariant.)
    for (const liveId of retired) this.notifyLiveRetired(liveId);
    // #1434: a card's allow-all goes with the session it was granted to.
    // After the retire signals, so readers see the re-derived attention too.
    if (droppedAllowAll) this.notifyListeners();
  }

  // ── a live session was retired (#239) ───────────────────────────────────
  //
  // The counterpart to the releases above, for state this store does NOT hold.
  // The card's held-permission queue is React state inside `SessionGrid`, and
  // it is keyed by live session id: Restart and the popout-close suspend both
  // leave that component mounted with its queue intact, so the next session's
  // review bar would open holding the corpse's question.
  //
  // A signal rather than a fifth Set here, because the queue is the grid's to
  // own — and rather than a `live === null` check at the two call sites,
  // because "this id is retired" and "I don't know this card's id yet" are
  // different states and only the first one may drop a hold. A fresh mount's
  // `pendingPermissions` replay CAN land before the spawn binds `live` (both
  // are async and neither waits for the other), and those holds must survive —
  // E10-04 review P0#3: a missed push must never park the CLI.
  //
  // Its own listener set, outside the notify path, for the same reason
  // membership and prompt-submit have one: this means "something happened",
  // not "state changed".
  private liveRetiredListeners = new Set<(liveId: string) => void>();

  subscribeLiveRetired(listener: (liveId: string) => void): () => void {
    this.liveRetiredListeners.add(listener);
    return () => this.liveRetiredListeners.delete(listener);
  }

  private notifyLiveRetired(liveId: string): void {
    for (const l of this.liveRetiredListeners) {
      try {
        l(liveId);
      } catch (err) {
        // a broken subscriber costs itself, not the rest of the teardown
        console.error('[store] live-retired subscriber threw', err);
      }
    }
    this.rederiveOwners(); // same reason as mapLiveToCard's (E9-10)
  }

  // ── allow-all, keyed by LIVE id ─────────────────────────────────────────
  //
  // ⚠️ THIS IS A SECOND COPY OF A GRANT MAIN ALSO HOLDS, and #974's review found
  // out what that costs. Main's `StreamPermissions.allowAllSessions` answers
  // future calls at the server; this set answers a request that was ALREADY in
  // flight when the grant was written (`held-permissions`'s `intakePermission`,
  // and `ledgerAdmits` for the grouped card). Both are needed and neither is
  // redundant — but until #974 nothing could take the grant BACK, so the two
  // could only ever be set, and "they can never disagree" was true by accident.
  //
  // The moment a revoke existed, they could: `revokeAllowAll` cleared main's set,
  // `offer` began holding and pushing again, and THIS set silently answered every
  // one of them with an allow. The user would have revoked the grant, watched the
  // list empty, and still never been asked. The one-way door would have moved one
  // process to the left.
  //
  // So `setAllowAllFromMain` below is the correction: main pushes its own truth
  // after EVERY mutation (`sessions:standingGrantsChanged`) and the shell mirrors
  // it. `setAllowAll` is kept because the click still needs to take effect
  // locally in the same tick — the in-flight request it exists for can be sitting
  // in the queue right now — and the push that follows confirms it.
  setAllowAll(liveId: string): void {
    if (this.allowAllByLive.has(liveId)) return;
    this.allowAllByLive.add(liveId);
    // subscribers hear it: #1434 added this for a tab/row/pill mark, which
    // went in #1462; kept, because a change in what is answered is news
    this.notifyListeners();
  }
  /**
   * Mirror main's answer, which is the ONE that decides (#974).
   *
   * Called from the `standingGrantsChanged` push and from nowhere else. It is
   * the only writer that can CLEAR the set short of the live id retiring, and
   * that is deliberate: a renderer that decided locally to forget a grant would
   * start showing bars for calls main is still answering at the server.
   */
  setAllowAllFromMain(liveId: string, allowAll: boolean): void {
    const had = this.allowAllByLive.has(liveId);
    if (had === allowAll) return;
    if (allowAll) this.allowAllByLive.add(liveId);
    else this.allowAllByLive.delete(liveId);
    // Attention is derived from what is HELD, and a grant going away means the
    // next request will be held rather than swallowed — same reason
    // `notifyLiveRetired` re-derives.
    this.rederiveAttention();
    // ...and subscribers hear it: `rederiveAttention` recomputes but does not
    // notify. (#1434 added this for a tab/row/pill mark, removed in #1462.)
    this.notifyListeners();
  }
  isAllowAll(liveId: string): boolean {
    return this.allowAllByLive.has(liveId);
  }

  // ── hide vs close (P2-E15-08) ───────────────────────────────────────────
  /** Set around the removePanel call that hides a card, so the grid's
   *  onDidRemovePanel doesn't read it as the user closing the card and wipe
   *  the persisted record. Same shape as the teardown flag, per card. */
  setHiding(cardId: string, v: boolean): void {
    if (v) this.hidingCards.add(cardId);
    else this.hidingCards.delete(cardId);
  }
  isHiding(cardId: string): boolean {
    return this.hidingCards.has(cardId);
  }

  // ── our move vs the user's drag (P2-E9-05) ──────────────────────────────
  /** Set around a `moveTo` (or a reveal's addPanel) that a LADDER change is
   *  making, so the membership-adoption and popout-close listeners can tell it
   *  from a user drag. Not a rung and not persisted: it is true for the length
   *  of one dockview call. */
  setMoving(cardId: string, v: boolean): void {
    if (v) this.movingCards.add(cardId);
    else this.movingCards.delete(cardId);
  }
  isMoving(cardId: string): boolean {
    return this.movingCards.has(cardId);
  }

  // ── dockview lifecycle flags ────────────────────────────────────────────
  // Written by SessionGrid, READ BY SessionCardPanel — cross-component, which
  // is why they cannot be instance refs. Not part of `state`: nothing renders
  // from them, and a re-render per flag flip during teardown is the last thing
  // a closing window needs.
  private tearingDown = false;
  private restoringLayout = false;

  /** The window is closing: dockview disposal must NOT be read as the user
   *  closing cards, which would wipe persisted records. */
  setTearingDown(v: boolean): void {
    this.tearingDown = v;
  }
  isTearingDown(): boolean {
    return this.tearingDown;
  }
  /** A saved layout is being replayed: those group-change events are restore
   *  mechanics, not user drags — never adopt membership from them. */
  setRestoringLayout(v: boolean): void {
    this.restoringLayout = v;
  }
  isRestoringLayout(): boolean {
    return this.restoringLayout;
  }

  // ── "open the MCP manager" (§5.17, #632) ────────────────────────────────
  //
  // A SIGNAL AND NOT A PROP, for the reason this store exists at all (see the
  // file header): the request comes from the composer, which dockview renders
  // inside a session panel, and the dialog is App state. Threading a callback
  // down through `SessionGrid` -> `SessionCardPanel` -> `FeedView` for one menu
  // item would put a piece of App's UI state on the props of three components
  // that have no other reason to know about it — and one of them is rendered by
  // dockview, which is what made the old refs-and-CustomEvents pile necessary
  // in the first place.
  //
  // Modelled on `membershipListeners` directly above, including its
  // fail-isolated fan-out: a throwing subscriber costs itself, not the caller.
  // Carries NO payload — which session's servers to show is a question App
  // already answers from the active card, and passing a second answer here
  // would be a second authority on "the session you are in".
  private mcpOpenListeners = new Set<() => void>();

  subscribeMcpOpen(listener: () => void): () => void {
    this.mcpOpenListeners.add(listener);
    return () => this.mcpOpenListeners.delete(listener);
  }

  /** Something typed `/mcp` — App should open the manager (§5.17). */
  notifyMcpOpenRequested(): void {
    for (const l of this.mcpOpenListeners) {
      try {
        l();
      } catch (err) {
        console.error('[store] mcp-open subscriber threw', err);
      }
    }
  }

  // ── `/model` typed in a composer (#721/#633) ────────────────────────────
  //
  // Its own signal rather than a parameter on the one above, because the two
  // carry different payloads: the MCP manager is opened for the ACTIVE card and
  // needs nothing, while the picker acts on the session the command was typed
  // in — which, with popouts and split grids, is not reliably the focused one.
  private modelOpenListeners = new Set<(liveId: string) => void>();

  subscribeModelOpen(listener: (liveId: string) => void): () => void {
    this.modelOpenListeners.add(listener);
    return () => this.modelOpenListeners.delete(listener);
  }

  /** Something typed `/model` in this LIVE session — App should open the picker. */
  notifyModelOpenRequested(liveId: string): void {
    for (const l of this.modelOpenListeners) {
      try {
        l(liveId);
      } catch (err) {
        console.error('[store] model-open subscriber threw', err);
      }
    }
  }

}

/** The app's store. One window, one store. */
export const sessionStore = new SessionStore();
