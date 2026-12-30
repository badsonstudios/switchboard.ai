// The sessions rail (design_handoff_sessions_rail, §5.8/§5.11/§5.13).
//
// The left panel: every project, with its work that is still running under it,
// and then the user's own sessions in one list, "Plain sessions" (issues 2256
// and 2257). One question has to be answerable at a glance, which sessions need
// me right now, and the whole visual budget is spent on it.
//
// Three deliberate rules from the approved design, none of which should be
// softened without going back to it:
//
//  1. Sessions have NO icon. Earlier rounds tried folder icons, language
//     glyphs, monograms, provider marks and identicons; all read as noise. The
//     colored left edge bar IS the identity mark, so every session name starts
//     at one flush left margin and the NAME becomes the thing you scan.
//     This is the rule #337 was filed against, and the rule WON: `IdentityChip`
//     (a dot + a badge in front of the name) is exactly the composition the
//     handoff forbids here, so the chip's docstring stopped claiming the rail
//     as a consumer instead of the rail growing a chip. Do not "finish" the
//     adoption — see IdentityChip.tsx's header for the quoted paragraph.
//  2. A session that needs you is loud: status-tinted row, 4px status-colored
//     bar, name at 700, and its sub-label replaced by what it is actually
//     asking for. Calm sessions stay plain. The contrast is the point.
//  3. A WORKING session is the only thing that moves: the ring, and since #718
//     whichever of the six looks is chosen in Settings. (The rest of this
//     rule was written when that was the ring alone.) The working ring is the
//     ONLY animation. Blinking status dots were an
//     explicit rejection.
//
// KEYBOARD & SCREEN READER (#197, §5.32), following #174's rule:
//
// A rail row CONTAINS controls, the ✕ for one. So neither `role="option"` nor a
// `<button>` wrapper is available for the row itself: both take presentational
// children, which is the same ARIA lie #174 was filed over. What every row gets
// instead is a REAL button on the thing it is (`rail-row-open` over the name
// block), with the row div kept as a plain, role-less mouse convenience that
// duplicates it. Enter and Space then come from the platform, and the focus ring
// in tokens.css makes the keyboard path visible.
//
// The right-click menu is part of that path, not an extra: `contextmenu` is
// what the ContextMenu key and Shift+F10 fire, so a focusable row can already
// summon it — which is exactly why the menu below is operable (roving arrows,
// Escape, focus restored to the row) rather than a wall of divs a keyboard
// could open and then be stuck inside.
//
// #559 added the second interaction of that shape: a session can be dragged UP
// AND DOWN among the plain sessions. Its keyboard answer was `Move up` / `Move
// down` on this menu until #1168, when the owner chose one short session menu
// for both placements; it is now the `Ctrl+Alt+Up` / `Ctrl+Alt+Down` chord and
// the two commands in the command list, through the store's `reorderSession`.
// The order lives in the workspace store (lib/rail-order), which also holds
// the decision about what happens when an arrangement meets a pin: the pin
// wins.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { RailProject, RailSession } from '../model/types';
import { placeOf, railOrder, type ItemLine as WorkOfItem, type RowPlace } from '../lib/list-order';
import type { WorkByPm } from '../lib/session-tree';
import { jumpToAgentSoon } from '../lib/prompt-port';
import { setStarterOpener } from '../lib/started-sessions';
import { type DropSpot, planDrop } from '../lib/rail-order';
import { LineageMap, MAX_RAIL_DEPTH, NO_LINEAGE } from '../lib/dispatch-lineage';
import { OtherCalls } from './CallCounts';
import { PlainHeading } from './PlainHeading';
import { mostUrgent, needKind, type NeedKind } from './NeedMark';
import { AwaitingPrs } from './AwaitingPrs';
import { NeedsYou } from './NeedsYou';
import type { CallingCards } from '../lib/queue';
import { attentionPaint, callCounts, finishedCount, needCount, shownStatus } from '../lib/rail-view';
import { sessionStore } from '../store/session-store';
import { waitingOnApproval } from '../lib/approval-watch';
import { useApprovalLookup } from '../lib/use-approval-watch';
import { canMarkSeen, dismissWaiting, markAllSeen } from '../lib/seen';
import { uiGet, uiSet } from '../lib/ui-state';
import { useWaitingCounts } from '../lib/sibling-inbox';
import { getDraggedCard, setDraggedCard } from '../lib/drag-context';
import { DND_TYPE, PROJECT_DND_TYPE } from '../lib/rail-dnd';
import { isLit, UrgencyMarks } from '../lib/urgency';
import { MenuPlacement, placeMenu } from '../lib/menu-placement';
import {
  dropProject,
  moveLanded,
  orderKey,
  pendingMoveOf,
  stepProject,
  type PendingMove,
  type ProjectMove,
} from '../lib/project-order';
import { RailGroupMenu, RailGroupMenuItem } from './RailGroupMenu';
import { ProjectCard, type ProjectCardProps, type ProjectHides } from './ProjectCard';
import { placeClicked, type Clicked } from '../lib/clicked-place';
import { hasNoPm } from '../../../shared/project-pms';
import type { ProjectPullRequests } from '../../../shared/projects';
import { copyText, sessionMenuItems } from '../lib/session-menu';
import { DropLine, SessionRow } from './SessionRow';
import { ItemLine } from './ItemLine';
import { HelperRows } from './WorkerRow';
import type { PmFoldProps } from './PmRow';
import { directionOf } from '../lib/writing-direction';
import { useColumnWidth } from '../lib/use-column-width';
import { ColumnResizeEdge } from './ColumnResizeEdge';
import { srOnly } from './sr-only';
import { ListLookContext, useStoredListLook } from '../lib/list-look';
import { keepKeyboardAt, useKeyboardStays } from '../lib/list-keyboard';
import { useDragEdgeScroll } from '../lib/drag-edge-scroll';
import {
  AWAITING_PRS_KEY,
  PLAIN_KEY,
  canFold,
  foldKeys,
  foldState,
  pmFoldKey,
  treeFoldKey,
  projectFoldKey,
  foldedIn,
  helpersKey,
} from '../lib/rail-collapse';

export type { RailSession } from '../model/types';

/**
 * A card id made safe to put in an `id` (#197): an IDREF list is
 * space-separated, and an id is not ours to assume anything about. The escape is
 * reversible (every other character becomes `_<hex>_`), so two rows can never be
 * handed the same id.
 */
const bodyKey = (key: string): string =>
  key.replace(/[^A-Za-z0-9-]/g, (c) => `_${c.charCodeAt(0).toString(16)}_`);

/** the plain sessions' rows, which their heading folds */
const PLAIN_BODY = 'rail-plain-body';

/** A context-menu row. */
const menuItemStyle: React.CSSProperties = {
  display: 'block',
  inlineSize: '100%',
  padding: '5px 9px',
  borderRadius: 4,
  border: 'none',
  // background deliberately NOT set here: `.rail-menu-item` owns it, so the
  // hover and focus fills in tokens.css are not outranked by an inline value
  cursor: 'pointer',
  color: 'var(--text)',
  whiteSpace: 'nowrap',
  textAlign: 'start',
  fontSize: 11,
  fontFamily: 'var(--font-ui)',
};

/* The rail's live region is invisible rather than absent (#253). The
   declarations moved to `./sr-only` when P2-E14-01 became the third copy, which
   is what #367 said would happen. */

export function SessionsRail(props: {
  sessions: readonly RailSession[];
  /**
   * The cards that call the user, and why: what lights a row, and what a folded
   * row's marks and the footer count (#621). The store's `getCalls()`, so the rail, the
   * strip and the badge are three views of one derivation.
   *
   * REQUIRED, and deliberately not defaulted to "every needy status": a mount
   * that forgot it would silently go back to counting statuses, which is the
   * bug — the counters would ignore dismissal again and nothing would fail.
   */
  calls: CallingCards;
  /** finished work nobody has looked at (#1219); absent = none */
  finished?: ReadonlySet<string>;
  onRename: (id: string, title: string) => void;
  onFocus: (id: string) => void;
  onDiff: (s: RailSession) => void;
  /** end a session from the row ✕ / context menu (confirms — it forgets the record) */
  onClose: (id: string) => void;
  /** the card the grid is currently showing, for the selected-row tint */
  selectedId?: string | null;
  /**
   * How many lines the task label may take (#877) — `LABEL_LINES` from the
   * shared size vocabulary, never a number invented here.
   *
   * A COUNT rather than the size name, because the rail's job (through
   * `SessionRow`, which draws the clamp) is not to interpret a preference: `shared/task-label-size.ts` owns
   * what "full" means, so the rail and the card header cannot come to disagree.
   *
   * Optional, and the omission reads as the DEFAULT size — which is the truth
   * for the render tests that predate this and never mention it. The same call
   * the labels chip makes for `aiLabels`.
   */
  labelLines?: number;
  /** palette for the recolor cycle — persisted data owned by the main process */
  palette: string[];
  /**
   * The cards that are collapsed or hidden: not on screen until asked for
   * (#1164). Their rows get a dashed edge, the same mark the strip across the
   * top gives them. The Collapsed strip used to be what said this; it is gone,
   * and without the mark nothing in this placement would say which sessions
   * are folded away.
   *
   * Optional, and the omission reads as "nothing is folded" — the truth for
   * every render test that predates it.
   */
  folded?: ReadonlySet<string>;
  /**
   * Card id -> when its post-jump highlight runs out (store state, §5.8). The
   * row the last "go to the next session that needs you" landed on is
   * outlined for a beat, which is what the row of lamps used to do (#1164).
   * Optional for the same reason. The TIMING is App's; this only reads it.
   */
  urgency?: UrgencyMarks;
  /**
   * Open a new session (#1163). The button used to sit in a bar above the
   * workspace; it is here now, because this is the list of sessions and that is
   * where you look to add one.
   *
   * Optional, and absent draws no button: a render test that is not about
   * opening sessions has no reason to supply it.
   */
  onNewSession?: () => void;
  /** a project or a session was clicked: where Ctrl+Shift+N makes a worktree (issue 2237) */
  onPlaceClicked?: (what: Clicked) => void;
  /**
   * Projects (E42, #1637), drawn first. Optional: a caller without
   * them draws the list exactly as before. The callbacks come as one object so
   * "has projects" is one question, not six.
   */
  projects?: readonly RailProject[];
  projectActions?: {
    open: () => void;
    rename: (id: string, name: string) => void;
    recolor: (id: string, color: string) => void;
    remove: (id: string) => void;
    /** Show project: its workspace, as it was left (issue 2352) */
    show?: (id: string) => void;
    /** + PM… on a project (issue 2352) */
    addPm?: (id: string) => void;
    /**
     * Reorder the project cards (#1714): `id` just before `beforeId`, or last
     * on `null`. Absent offers neither the drag nor Move up / Move down.
     */
    move?: (id: string, beforeId: string | null) => void;
    /** Manage worktrees… on a project: the window with all of them (issue 2257) */
    worktrees?: (id: string) => void;
    // step 2 (#1506)
    newWorktree?: (id: string) => void;
    /** Clean up finished worktrees… on a project (#1666) */
    cleanupWorktrees?: (id: string) => void;
    /** Project settings… on a project: its worktrees and its rules (issue 2248) */
    settings?: (id: string) => void;
    startJob?: (jobId: string) => void;
    dismissJob?: (jobId: string, notes?: string[]) => void;
    discardJob?: (jobId: string) => void;
    /** open a pull request in the browser, from Awaiting PRs (issue 1667) */
    openPullRequest?: (url: string) => void;
  };
  /** per project: each worktree branch's pull request (issue 1667), for Awaiting PRs */
  projectPrs?: ReadonlyMap<string, ProjectPullRequests>;
  /**
   * §5.8's pinning contract (E9-09) — the pinned CARD ids.
   *
   * The rail is where pinning belongs for the reason the policy overrides are
   * here: it is the surface the guarantee is ABOUT ("sorts first in the rail"),
   * so the control and its effect are one place apart.
   */
  pinned: ReadonlySet<string>;
  /** pin or unpin one session — one gesture, both ways (§5.8) */
  onTogglePin: (cardId: string) => void;
  /**
   * The order the user arranged the plain sessions into by hand (#559).
   *
   * A prop and not a store read for the reason `pinned` is one: the rail is a
   * pure function of what it is handed, so a test can arrange a workspace
   * without a store and the popped-out copies of this component cannot drift
   * from the main window's.
   */
  plainOrder: readonly string[];
  /**
   * Which session dispatched which (#951, §5.15) — a child card id to its
   * author's. One rule with `starters` (issue 2256): it sits one step in, under it.
   *
   * A prop for `plainOrder`'s reason exactly: the rail is a pure function of what
   * it is handed, so a test can arrange a dispatched workspace without a store.
   *
   * OPTIONAL, and the omission reads as "nothing was dispatched" — which is the
   * truth for every render test that predates this, and is a state the app itself
   * is in until the first dispatch. Unlike `calls`, forgetting it cannot make
   * the rail quietly answer a different question: there is simply no nesting.
   */
  lineage?: LineageMap;
  /**
   * Who started whom (#1800), card id -> starter card id: the store's mirror.
   * Absent: every session is the user's own.
   */
  starters?: ReadonlyMap<string, string>;
  /**
   * The cards that are PMs (issue 2144): the store's mirror. A project's stand
   * under its heading; one of no project stands first in its place. Either way its
   * work is under it. Absent: there are none but the projects'.
   */
  pms?: ReadonlySet<string>;
  /** review session -> the worker session it reviews (issue 2183): the store's mirror. Absent: none. */
  reviews?: ReadonlyMap<string, string>;
  /** what each PM has running, item by item (issue 2256): the store's mirror. Absent: nothing. */
  work?: WorkByPm;
  /** the sessions of ended items that are listed all the same: `stayingOf` */
  staying?: ReadonlySet<string>;
  /** which project each session is in, for the ones that are in one: `getWorkspaces`. Absent: in none. */
  inProject?: ReadonlyMap<string, string>;
  /** the whole new order of the rows in one place, after a drag */
  onReorder: (place: RowPlace, orderedIds: string[]) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const [editing, setEditing] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState('');
  // right-click menu: the design's clean row has no room for a diff link, so
  // the affordance moves here (README lists the context menu as implied but
  // not mocked). Anchored in viewport coords — it renders position:fixed.
  const [menu, setMenu] = React.useState<{ session: RailSession; x: number; y: number } | null>(
    null
  );
  const menuRef = React.useRef<HTMLDivElement | null>(null);
  // Where the menu ENDED UP, once it has been measured against the window
  // (#641). `menu.x/y` stays the request; this is the answer, and it is null
  // for exactly one un-painted commit while the natural size is measured.
  const [menuPlace, setMenuPlace] = React.useState<MenuPlacement | null>(null);
  // where focus goes when the menu closes: the control that opened it. A ref
  // rather than menu state, so closing can restore focus WITHOUT doing it from
  // inside a setState updater — StrictMode invokes updaters twice, and an
  // updater that moves focus is not a pure function (same call the rail already
  // makes for the resize width).
  const menuAnchor = React.useRef<HTMLElement | null>(null);
  const listLook = useStoredListLook();
  const plain = listLook !== 'boxed';
  // what is folded: persisted UI state (E12-08; localStorage resets per launch
  // in packaged builds because the loopback origin's port churns)
  const [collapsed, setCollapsed] = React.useState<Set<string>>(
    () => new Set(uiGet<string[]>('railCollapsed', []))
  );
  // A helper's line (#1776): open the session that started it, then go to that
  // helper's messages in its conversation. The jump
  // waits for the conversation to be on screen; a second click replaces it.
  const cancelWorkerJump = React.useRef<(() => void) | null>(null);
  // a worker's "started by" line opens its starter (#1800): the rows are drawn
  // in several places, so the way to bring a card forward is registered once
  const focusCard = React.useRef(props.onFocus);
  focusCard.current = props.onFocus;
  React.useEffect(() => {
    setStarterOpener((cardId) => focusCard.current(cardId));
    return () => setStarterOpener(null);
  }, []);
  React.useEffect(() => {
    return () => cancelWorkerJump.current?.();
  }, []);
  const selectedNow = React.useRef(props.selectedId);
  selectedNow.current = props.selectedId;
  const openWorker = (cardId: string, workerId: string): void => {
    cancelWorkerJump.current?.();
    props.onFocus(cardId);
    const liveId = props.sessions.find((x) => x.id === cardId)?.liveId;
    // the first try runs before the selection has moved, so "nothing selected
    // yet" and "this one" both count; any OTHER session means they moved on
    let asked = false;
    cancelWorkerJump.current = jumpToAgentSoon(liveId, workerId, () => {
      const ok = !asked || selectedNow.current === cardId;
      asked = true;
      return ok;
    });
  };
  // #1202: the approval cue of what is folded away (the rows have their own)
  const approvalOf = useApprovalLookup(
    collapsed.size > 0 && waitingOnApproval(props.sessions, props.calls).length > 0
  );
  /** the mark for sessions out of sight (issue 2198): the one a row of the most urgent of them would wear */
  const needOf = (members: readonly RailSession[]): NeedKind | undefined =>
    mostUrgent(
      members.map((m) =>
        needKind(attentionPaint(shownStatus(m.status, sessionStore.hasHeldQuestion(m.id)), props.calls.get(m.id)))
      )
    );
  // #559: which row a rail drag started on. A REF and not state — nothing
  // re-renders because of it, and a dragover handler has to read what is true
  // now. `getDraggedCard()` is the dockview half of the same question and is
  // consulted beside it.
  const dragCard = React.useRef<string | null>(null);
  // #559: where the insertion line is drawn — the row it is against and which
  // side. Anchored to a ROW rather than to an index so the line survives the
  // list changing under a slow drag; where the row lands is worked out from the
  // live bucket at both dragover and drop, by one function (`planDrop`), so the
  // line and the landing can never disagree.
  const [dropAt, setDropAt] = React.useState<DropSpot | null>(null);
  // ── reordering PROJECTS (#1714) ──────────────────────────────────────────
  // Which one a header drag picked up. A ref for #559's reason: `getData`
  // answers '' during dragover, so the hit test has to have been told.
  const dragProject = React.useRef<string | null>(null);
  // where it would land: above or below this project's card
  const [projectDropAt, setProjectDropAt] = React.useState<{ id: string; edge: 'before' | 'after' } | null>(null);
  // A move made from the menu re-orders the list under the keyboard. Once the
  // new order arrives, focus goes back to the project that moved, and it is
  // said aloud, because otherwise the move is a fact carried by the screen.
  // It holds the order it is WAITING FOR (issue 1731): main may refuse the
  // move, and then the next order change is somebody else's, which must not
  // be announced as this one.
  const pendingProjectMove = React.useRef<PendingMove | null>(null);
  // The rail's own element, so the effects below query WITHIN it and from ITS
  // document. #197's blocker was a `document.activeElement` read that answered
  // for the wrong window; a container ref makes that class of bug unavailable.
  const navRef = React.useRef<HTMLElement | null>(null);
  useKeyboardStays(navRef);
  // the left column's width, shared with whatever else can fill it (E43)
  const column = useColumnWidth(navRef);
  const lookHere = React.useMemo(() => ({ look: listLook }), [listLook]);
  // The scroll container itself (#295) — the one box `keepClearOfPins` may move.
  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  // A drag held near its top or bottom edge scrolls it (issue 1727): one
  // mechanism for the list, whatever is being dragged in it.
  useDragEdgeScroll(scrollRef, 'y');
  /**
   * #295, decision 4: a row may not be focused UNDERNEATH a stuck pinned block.
   *
   * Focusing an element inside a scroll container scrolls it into view, and the
   * browser's idea of "in view" is the SCROLLPORT — which is exactly where a
   * `position: sticky` block is parked. So Tab (and `scrollIntoView` from the
   * palette, and a click that lands mid-scroll) would walk the keyboard into
   * rows hidden behind the pins: focused, operable, invisible. That is WCAG
   * 2.4.11's "focus not obscured" and it is created by the sticky block, so it
   * is fixed here rather than left for the next reader to discover.
   *
   * It does it with `scroll-padding-block-start`, the property that exists for
   * precisely this ("the top N pixels of my scrollport are furniture") - set on
   * the CONTAINER, from the measured height of the block over the
   * focused row's own list, and then one explicit `scrollIntoView`.
   *
   * Both halves earn their place. The arithmetic version this replaced
   * (`scrollTop -= overhang`) fixes the position but tells the ENGINE nothing,
   * and Blink runs its own scroll-into-view pass AFTER `focusin` - so on a short
   * rail, where the row is taller than the gap below the block, the browser
   * would put it straight back under. With the padding set, that later pass
   * agrees with us instead of fighting; the explicit call is what makes it a
   * no-op rather than a correction the user watches happen. And the padding is
   * read at the one moment it matters, so no ResizeObserver has to keep a stale
   * copy of a height in sync.
   *
   * It measures the ROW, not the focused button: the button is inset by the
   * row's 8px padding and the status edge bar sits outside it, so aligning the
   * button leaves the top of the row still behind the block.
   *
   * Two guards keep it inert where it should be: a target inside the block is
   * already visible, and no block means nothing to clear - the padding goes back
   * to 0 in that case, so a list without pins never inherits another one's
   * offset. jsdom has no layout, so every rect is zero and this is a no-op
   * there, which is why the e2e case is the test that means anything.
   */
  const keepClearOfPins = (e: React.FocusEvent<HTMLDivElement>): void => {
    const scroll = scrollRef.current;
    const target = e.target as HTMLElement;
    if (!scroll || typeof target.closest !== 'function') return;
    const block = target
      .closest('[data-rail-body], [data-project-own]')
      ?.querySelector<HTMLElement>('[data-pinned-block]');
    if (block?.contains(target)) return;
    // The block's OVERHANG below the top of the scrollport, not the block's own
    // height: `.rail-scroll` has 10px of padding and Chromium insets a sticky
    // box by its scroll container's padding, so a stuck block's bottom edge is
    // `port.top + padding + height`. Passing the bare height left every focused
    // row exactly one padding behind the block - close enough to look right and
    // wrong enough to fail, which is how the e2e found it. Measuring the gap
    // that actually exists needs no arithmetic about padding at all.
    scroll.style.scrollPaddingBlockStart = block
      ? `${Math.max(0, Math.ceil(block.getBoundingClientRect().bottom - scroll.getBoundingClientRect().top))}px`
      : '0px';
    if (!block) return;
    (target.closest<HTMLElement>('.rail-row') ?? target).scrollIntoView({ block: 'nearest' });
  };
  // #253: what the last keyboard-driven move should say, once it has actually
  // happened. Empty until then — the region itself is always in the DOM.
  const [moveSaid, setMoveSaid] = React.useState('');
  /**
   * A PIN the menu started, held until the store agrees it landed (#295).
   *
   * Pinning used to be safe to restore focus from synchronously — the sort only
   * reordered siblings under one parent, so the button the menu was opened from
   * survived it. #295 changed that: the pinned rows now live in their own
   * sticky block, and a child that changes PARENT ELEMENT cannot reuse its
   * fiber, so React unmounts and remounts the row. `menuAnchor.current` is a
   * detached node by the time the store answers, and focusing it strands the
   * keyboard on <body> — which is exactly what the menu item's comment promises
   * does not happen.
   *
   * `undefined` here means "no pin in flight"; the boolean is the state we are
   * waiting for the store to agree with, so a pin somebody else took first
   * settles the errand rather than leaving it open.
   */
  const pendingPin = React.useRef<{ cardId: string; want: boolean } | null>(null);

  const toggleCollapsed = (id: string): void => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      uiSet('railCollapsed', [...next]);
      return next;
    });
  };
  /**
   * Fold (or open) many cards at once (issue 1725): a bulk EDIT of the same
   * set the single toggle writes, persisted the same way, so after "collapse
   * all" one card still opens by hand and nothing has two answers.
   */
  const foldMany = (keys: readonly string[], fold: boolean): void => {
    setCollapsed((prev) => {
      const next = foldKeys(prev, keys, fold);
      if (!next) return prev;
      uiSet('railCollapsed', [...next]);
      return next;
    });
  };
  // the Sessions list's own ⋯ menu (issue 1725), and the button it goes back to
  const [listMenu, setListMenu] = React.useState<{ x: number; y: number } | null>(null);
  const listMenuButton = React.useRef<HTMLButtonElement | null>(null);

  // an abandoned drag (Escape, or a drop outside any window) fires dragend but
  // no dragleave on the card, which would otherwise leave it lit up forever
  React.useEffect(() => {
    const clear = (): void => {
      setDropAt(null);
      dragCard.current = null;
      // a project card's drag too (#1714): its header may have unmounted
      // mid-drag, and then its own dragend never fires
      setProjectDropAt(null);
      dragProject.current = null;
    };
    window.addEventListener('dragend', clear);
    window.addEventListener('drop', clear);
    return () => {
      window.removeEventListener('dragend', clear);
      window.removeEventListener('drop', clear);
    };
  }, []);

  /** close the menu, and hand focus back to whatever opened it (#197) */
  const closeMenu = React.useCallback((restoreFocus: boolean): void => {
    setMenu(null);
    setMenuPlace(null);
    if (restoreFocus) menuAnchor.current?.focus();
  }, []);

  // dismiss the context menu on any click elsewhere, Escape, or a window resize
  React.useEffect(() => {
    if (!menu) return;
    const close = (): void => closeMenu(false);
    const onKey = (e: KeyboardEvent): void => {
      // Escape is the keyboard's way out, so it is also the one dismissal that
      // owes the user their place back — a menu that closes into nowhere
      // strands the keyboard at the top of the document
      if (e.key === 'Escape') closeMenu(true);
    };
    // A resize invalidates the placement outright, and the menu is measured
    // once, when it opens (#642). Under `dir="rtl"` it is anchored to the RIGHT
    // edge, so a drag of the window's corner would physically walk the open
    // menu across the screen, away from the row it belongs to. Dismissing is
    // both cheaper than re-placing and the more honest answer: the menu was
    // opened at a pointer that is no longer where it was pointing.
    window.addEventListener('pointerdown', close);
    window.addEventListener('resize', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('resize', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu, closeMenu]);

  // Fit the menu to the WINDOW before anyone sees it (#641). `contextmenu`
  // hands over a point, not a placement: it cannot know how tall the menu is,
  // and a `position: fixed` box that runs past the bottom edge has nothing to
  // scroll — its last items are unreachable to a mouse and to a test alike.
  // #559's order section is what made that real here (the menu grew ~72px and
  // the bottom radio landed off the windows-latest runner's 655px viewport), but
  // the menu was one taller section away from this at any window size, so the
  // fix belongs to the placement and not to that section. (That section, and
  // three more, have left the menu. The placement stays: a short window still
  // cuts a short menu off.)
  //
  // A layout effect and not a render-time guess because the height is a fact
  // about laid-out text: measured here, the resulting setState re-renders
  // synchronously, and the browser paints once — at the corrected position.
  React.useLayoutEffect(() => {
    const el = menuRef.current;
    if (!menu || !el) return;
    // The MENU's own direction, not the row's: `insetInlineStart` resolves
    // against the box it is set on, so that element is the only authority on
    // which edge it counts from. `clientX` is physical whichever way the menu
    // reads, so `placeMenu` is told the direction and hands back an
    // inline-start offset (#642).
    const direction = directionOf(el);
    // `documentElement.clientWidth/Height`, not `window.inner*`: the former is
    // the containing block a `position: fixed` box is actually laid out in —
    // the latter includes any root scrollbar, which Chromium puts on the LEFT
    // under rtl, i.e. on the very edge the inline answer is measured from.
    const root = el.ownerDocument.documentElement;
    setMenuPlace(
      placeMenu(
        { x: menu.x, y: menu.y },
        // the NATURAL size: this pass runs before `maxBlockSize` is applied,
        // so the box has not been clamped by a previous answer
        { width: el.offsetWidth, height: el.offsetHeight },
        { width: root.clientWidth, height: root.clientHeight },
        { direction }
      )
    );
  }, [menu]);

  // A menu you can open with Shift+F10 and not walk is worse than no menu, so
  // the first item takes focus as it opens. Layout effect, not an effect: the
  // menu is `position: fixed` and focusing it after a paint would scroll-jump.
  // Gated on the placement for the same reason: focusing an item that is still
  // hanging off the window edge is exactly the scroll-jump this is avoiding.
  React.useLayoutEffect(() => {
    if (!menu || !menuPlace) return;
    menuRef.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus();
  }, [menu, menuPlace]);

  /** Finish a pin the menu started (#295) — see `pendingPin`. Values, not
   *  events: "the pin is where I asked it to be" is the condition, and it is
   *  equally true if something else got there first. */
  React.useEffect(() => {
    const p = pendingPin.current;
    const nav = navRef.current;
    if (!p || !nav) return;
    if (props.pinned.has(p.cardId) !== p.want) return; // hasn't landed yet
    pendingPin.current = null;
    // never yank focus back from wherever
    // the user has since gone under their own steam
    const doc = nav.ownerDocument;
    const active = doc.activeElement as HTMLElement | null;
    if (active && active !== doc.body && !nav.contains(active)) return;
    const row =
      Array.from(nav.querySelectorAll<HTMLElement>('[data-rail-open]')).find(
        (el) => el.getAttribute('data-rail-open') === p.cardId
      ) ?? null;
    if (row && !row.closest('[hidden]')) row.focus();
  }, [props.pinned]);

  // one ordering function for the rail AND for Ctrl+1..9 (E9-01): the projects
  // and what runs under them, then the plain sessions
  // `props.pinned` and not a second sort here: §5.8's "sorts first" is one rule,
  // and the store derives the SAME call for Ctrl+1..9 and the strip (E9-09).
  // `props.plainOrder` joins it for #559 and lands BEFORE the pin sort: lib/rail-order
  // says why that is the layering.
  // `props.lineage` joins them for #951 and lands LAST, after the pin sort —
  // lib/dispatch-lineage says why, and why the depth it reports is a fact about
  // the PLACEMENT rather than about the lineage.
  const lineage = props.lineage ?? NO_LINEAGE;
  const order = railOrder(
    props.sessions,
    props.pinned,
    props.plainOrder,
    lineage,
    props.projects ?? [],
    props.starters,
    props.pms,
    props.reviews,
    props.work,
    props.staying,
    props.inProject
  );
  const { listed } = order;
  // ── the tree (issue 2183): which rows are under which, and what is folded ──
  const isPm = (cardId: string): boolean => !!props.pms?.has(cardId) || order.bodyOf.has(cardId);
  const foldKeyOf = (cardId: string): string => (isPm(cardId) ? pmFoldKey(cardId) : treeFoldKey(cardId));
  /** is there anything under this row: a session, or an item with none */
  const hasUnder = (cardId: string): boolean =>
    order.childrenOf.has(cardId) || (order.bodyOf.get(cardId)?.lines.length ?? 0) > 0;
  /** every row under this one, at any depth, as they are listed */
  const allUnder = (cardId: string): RailSession[] =>
    (order.childrenOf.get(cardId) ?? []).flatMap((c) => [c, ...allUnder(c.id)]);

  // ── arranging the PROJECTS block (#1714) ──────────────────────────────────
  // The cards in the order they are DRAWN, which is main's stored order. The
  // menu, the drop line and the landing all ask `lib/project-order` the same
  // question, so they are one answer.
  const projectIds = props.projectActions ? order.projects.map((p) => p.id) : [];
  const projectsNow = orderKey(projectIds);
  const canMoveProjects = !!props.projectActions?.move && projectIds.length > 1;
  /** ask for a move, and remember to follow it with focus and a word */
  const moveProject = (move: ProjectMove | null, fromKeyboard: boolean): void => {
    if (!move || !props.projectActions?.move) return;
    // a move by drag owes nobody a word, and it supersedes any keyboard move
    // still waiting: that one can no longer land as it asked
    pendingProjectMove.current = fromKeyboard ? pendingMoveOf(projectIds, move) : null;
    props.projectActions.move(move.id, move.beforeId);
  };
  React.useEffect(() => {
    const p = pendingProjectMove.current;
    const nav = navRef.current;
    // "the order is no longer the one I left" is the condition: a value, not an
    // event, for the reason the pin gives
    if (!p || !nav || p.from === projectsNow) return;
    pendingProjectMove.current = null;
    // a refused move, then somebody else's change: not this move (issue 1731)
    if (!moveLanded(p, projectIds)) return;
    const name = props.projects?.find((x) => x.id === p.id)?.name;
    if (!name) return;
    setMoveSaid(t('projects.reordered', { name, position: projectIds.indexOf(p.id) + 1, count: projectIds.length }));
    // never yank focus back from wherever the user has since gone
    const doc = nav.ownerDocument;
    const active = doc.activeElement as HTMLElement | null;
    if (active && active !== doc.body && !nav.contains(active)) return;
    Array.from(nav.querySelectorAll<HTMLElement>('[data-project-toggle]'))
      .find((el) => el.getAttribute('data-project-toggle') === p.id)
      ?.focus();
    // keyed on the ORDER alone: the names and the translator ride along
  }, [projectsNow]);

  /** A project card's drag and drop (#1714): it takes PROJECT drags only. */
  const projectReorder = (id: string): ProjectCardProps['reorder'] => {
    if (!canMoveProjects) return undefined;
    const target = (edge: 'before' | 'after'): ProjectMove | null =>
      dragProject.current ? dropProject(projectIds, dragProject.current, id, edge === 'after') : null;
    return {
      draggable: true,
      dropEdge: projectDropAt?.id === id ? projectDropAt.edge : null,
      onDragStart: (e) => {
        e.dataTransfer.setData(PROJECT_DND_TYPE, id);
        e.dataTransfer.effectAllowed = 'move';
        dragProject.current = id;
        // no session is in flight, whatever an earlier drag that ended
        // off-window left behind
        dragCard.current = null;
        setDraggedCard(null);
      },
      onDragEnd: () => {
        dragProject.current = null;
        setProjectDropAt(null);
      },
      onDragOver: (e) => {
        // anything else (a session, a dockview tab) is not ours: left to bubble
        if (!e.dataTransfer.types.includes(PROJECT_DND_TYPE)) return;
        e.stopPropagation();
        const edge = edgeAt(e.currentTarget, e.clientY);
        if (!target(edge)) {
          setProjectDropAt(null);
          return;
        }
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        setProjectDropAt((prev) => (prev?.id === id && prev.edge === edge ? prev : { id, edge }));
      },
      onDragLeave: (e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setProjectDropAt(null);
      },
      onDrop: (e) => {
        if (!e.dataTransfer.types.includes(PROJECT_DND_TYPE)) return;
        e.stopPropagation();
        e.preventDefault();
        // recomputed from the live list by the function the line was drawn
        // from, so the line and the landing cannot disagree
        const move = target(edgeAt(e.currentTarget, e.clientY));
        dragProject.current = null;
        setProjectDropAt(null);
        moveProject(move, false);
      },
    };
  };
  /** Move up / Move down for a ⋯ menu: dimmed exactly when a step would do nothing */
  const projectMoveItems = (id: string): RailGroupMenuItem[] =>
    canMoveProjects
      ? (['up', 'down'] as const).map((direction) => {
          const move = stepProject(projectIds, id, direction);
          return {
            id: `move-${direction}`,
            label: t(direction === 'up' ? 'projects.moveUp' : 'projects.moveDown'),
            can: move !== null,
            run: () => moveProject(move, true),
          };
        })
      : [];

  /**
   * Messages other sessions have sent, per card, waiting for the user (#774).
   *
   * THE SIGNAL FOR A CARD YOU CANNOT SEE. #765 put the count on the card's own
   * Session tab, which answers nothing for a card that is collapsed or hidden —
   * the ladder's lower rungs remove the panel outright — and nothing at all for
   * a user looking at a different card. The rail row is the one surface such a
   * card still has.
   *
   * ONE call for every row, and it subscribes as an OBSERVER: what makes a card
   * count as "shown" to the sending agent is a mounted COMPOSER, and a rail that
   * subscribed the ordinary way would report all fifty of them as shown. See
   * `useHeldCounts`.
   *
   * It deliberately does NOT light the attention lamp. The lamp is the channel
   * for a session asking ITS user for something; letting any sibling ring it
   * would let one agent make noise about a session the user never asked about,
   * and the whole delivery design is built on a sibling never being able to act
   * without a human keypress. A quiet mark you find when you look is the right
   * loudness for "somebody left you a note".
   */
  const waitingCounts = useWaitingCounts(props.sessions);

  /**
   * The order this drag would leave the plain sessions in and the line that
   * shows it, or `null` for a drop that would change nothing. One function for
   * the dragover and for the drop, and `planDrop` reads the line off the order,
   * so the line can never point somewhere the release does not land.
   * `planReorder` re-applies §5.8's pin sort, so a drop aimed past a pinned
   * session settles against it rather than displacing it — and answers `null`
   * when that leaves the row where it started. `null` is what stops the
   * insertion line being drawn, so the rail never offers a gesture it is about
   * to ignore.
   *
   * Only among its own kind in its own place (issue 2354): a project's PMs, the
   * user's own sessions in it, the plain sessions. A row under a PM is placed by
   * the app, so it does not move, and to the PM being dragged it is part of the PM
   * it is under: after it is after all of that one's work.
   */
  const planRowDrop = (rowId: string, edge: 'before' | 'after'): (NonNullable<ReturnType<typeof planDrop>> & { place: RowPlace }) | null => {
    const dragged = dragCard.current ?? getDraggedCard();
    const place = dragged ? placeOf(order, dragged) : undefined;
    if (!dragged || !place) return null;
    const pm = place.of === 'pms' ? order.underPm.get(rowId)?.pm : undefined;
    const spot: DropSpot = pm !== undefined ? { rowId: pm, edge: 'after' } : { rowId, edge };
    const plan =
      place.of === 'pms'
        ? planDrop(place.ids, dragged, spot, props.pinned)
        : planDrop(place.ids, dragged, spot, props.pinned, order.nesting.links, props.pms, order.nesting.carried);
    return plan && { ...plan, place };
  };

  /** which half of the row the pointer is in — above the middle means "land
   *  before this one", below it means "after" */
  const edgeAt = (el: HTMLElement, clientY: number): 'before' | 'after' => {
    const box = el.getBoundingClientRect();
    return clientY < box.top + box.height / 2 ? 'before' : 'after';
  };

  /** what a row offers a drag that is over it, and does with one let go there */
  const dropOn = (rowId: string, edge: (e: React.DragEvent<HTMLDivElement>) => 'before' | 'after' | null) => ({
    onDragOver: (e: React.DragEvent<HTMLDivElement>): void => {
      const at = edge(e);
      const plan = at && planRowDrop(rowId, at);
      // no reorder to offer: left to the list, which takes the line away
      if (!plan) return;
      e.preventDefault();
      e.stopPropagation();
      setDropAt(plan.line);
    },
    onDrop: (e: React.DragEvent<HTMLDivElement>): void => {
      const at = edge(e);
      const plan = at && planRowDrop(rowId, at);
      setDropAt(null);
      dragCard.current = null;
      if (!plan) return;
      e.preventDefault();
      e.stopPropagation();
      props.onReorder(plan.place, plan.ids);
    },
  });
  /**
   * Is it drawn as a block, a row and a list under it? A PM always is, work or
   * not: there is a line between two of them.
   */
  const isBlock = (id: string): boolean => hasUnder(id) || !foldedIn(helpersKey(id), collapsed) || isPm(id);

  const now = Date.now();
  const sessionRow = (
    s: RailSession,
    pm: {
      fold?: PmFoldProps;
      /** folded: the sessions out of sight, whose marks this row carries */
      hides?: readonly RailSession[];
      /** the row is its item's line (issue 2256) */
      line?: boolean;
      helpers: { open: boolean; controls: string; onToggle: () => void };
    }
  ): React.JSX.Element => (
    <SessionRow
      key={s.id}
      session={s}
      isPm={isPm(s.id)}
      {...(pm.fold ? { fold: pm.fold } : {})}
      {...(pm.hides
        ? {
            hides: {
              calls: callCounts(pm.hides, props.calls),
              approval: approvalOf(waitingOnApproval(pm.hides, props.calls)),
              need: needOf(pm.hides),
            },
          }
        : {})}
      {...(order.underPm.has(s.id) ? { underPm: order.underPm.get(s.id)!.pm } : {})}
      {...(pm.line ? { line: true } : {})}
      helpers={pm.helpers}
      call={props.calls.get(s.id)}
      finished={props.finished?.has(s.id)}
      selected={s.id === props.selectedId}
      pinned={props.pinned.has(s.id)}
      waiting={[s, ...(pm.hides ?? [])].reduce((n, m) => n + (waitingCounts.get(m.id) ?? 0), 0)}
      // how deep it is drawn; how far in that is, is the list's containers'
      treeDepth={order.depthOf.get(s.id)}
      labelLines={props.labelLines}
      folded={props.folded?.has(s.id) ?? false}
      // one render's worth of "now", read once above: reading the clock per
      // row could put two rows on opposite sides of the same deadline
      flash={props.urgency ? [s, ...(pm.hides ?? [])].some((m) => isLit(props.urgency!, m.id, now)) : false}
      editing={editing === s.id}
      draft={draft}
      onDraftChange={setDraft}
      // after a row with a list under it is after all of that: the block's line
      dropEdge={dropAt?.rowId === s.id && !(dropAt.edge === 'after' && isBlock(s.id)) ? dropAt.edge : undefined}
      onFocus={() => props.onFocus(s.id)}
      onClose={() => {
        keepKeyboardAt(s.id);
        props.onClose(s.id);
      }}
      onRename={(name) => props.onRename(s.id, name)}
      onStartRename={() => {
        setEditing(s.id);
        setDraft(s.title);
      }}
      onEndRename={() => setEditing(null)}
      onDragStart={(e) => {
        e.dataTransfer.setData(DND_TYPE, s.id);
        e.dataTransfer.effectAllowed = 'move';
        // #559: `dataTransfer.getData` answers '' during dragover in
        // Chromium's protected mode, so a hit test that needs to know WHICH
        // card is in flight has to have been told.
        dragCard.current = s.id;
      }}
      {...dropOn(s.id, (e) => edgeAt(e.currentTarget, e.clientY))}
      onContextMenu={(e) => {
        // The RENAME BOX is inside this row, and a text box owes its user the
        // edit menu before it owes anyone a session menu (#526). Chromium
        // stops emitting the browser-process `context-menu` event the moment
        // the page calls `preventDefault`, so without this early return the
        // one place in the app you cannot Cut/Copy/Paste with the mouse is a
        // field whose entire purpose is editing text.
        if ((e.target as HTMLElement).closest?.('input, textarea, [contenteditable="true"]'))
          return;
        e.preventDefault();
        // Shift+F10 and the ContextMenu key fire this same event, which is
        // what gives the menu a keyboard path at all — but they carry no
        // pointer, and Chromium reports (0, 0) for it. Anchor to the row
        // instead, or the menu opens in the window's top-left corner.
        const kb = e.clientX === 0 && e.clientY === 0;
        const box = e.currentTarget.getBoundingClientRect();
        // the ROW's inline-start edge, a little way in — the same offset the
        // pointer would have landed at, mirrored so the keyboard's menu opens
        // over the grid in both directions rather than off the far side of
        // the rail. The row is the right element to ask here for the same
        // reason the menu is the right one to ask at placement time: this is
        // a fact about where the ROW's edges are (#642).
        const kbX = directionOf(e.currentTarget) === 'rtl' ? box.right - 12 : box.left + 12;
        menuAnchor.current = (e.target as HTMLElement).closest<HTMLElement>('button');
        // the previous answer describes a menu that is about to be replaced
        setMenuPlace(null);
        setMenu({
          session: s,
          x: kb ? kbX : e.clientX,
          y: kb ? box.bottom : e.clientY,
        });
      }}
    />
  );

  /**
   * §5.8's pinning contract, the OVERFLOW clause (#295, deferred from #78):
   *
   *   "a pinned session sorts first in the rail, NEVER SCROLLS OUT OF VIEW
   *    UNDER OVERFLOW, and is exempt from EVERY bulk operation"
   *
   * #78/#287 shipped the sort and the exemptions and said plainly that this
   * clause was the unfinished one (`lib/pinning.ts`, "WHAT IS NOT IMPLEMENTED").
   * This is it: the plain sessions' pinned rows are lifted into ONE
   * `position: sticky` block, so scrolling slides the unpinned rows underneath
   * them instead of carrying them away.
   *
   * ── THE DECISIONS, and they are all vetoable by taste ────────────────────
   *
   * 1. STICKY ROWS, NOT A PINNED SHELF. The other structural option was a
   *    "Pinned" section hoisted above the scroll region. Rail order IS what
   *    Ctrl+1..9 counts against. Sticky moves NO session — the rows render in
   *    the same order, from the same list.
   *
   * 2. STACKING: ONE BLOCK, not one sticky row each. Two pins park as a pair in
   *    their own order; they can never overlap each other, and no per-row
   *    offset has to be measured. That is affordable because the pin sort
   *    (through `railOrder`, and again through `planReorder`) makes the pins a
   *    contiguous PREFIX - proved in `lib/list-order.test` and
   *    `lib/pinning.test`, not re-proved here. The prefix is taken with `slice`
   *    rather than `filter` so this code READS as leaning on that invariant
   *    instead of quietly re-deriving it; for every input the component can be
   *    handed the two are the same list.
   *
   * 3. KEYBOARD: A ROW MAY NOT BE FOCUSED UNDERNEATH THE BLOCK. See
   *    `keepClearOfPins` above — the browser scrolls a focused row to the top
   *    edge of the scrollport, which is exactly where the stuck block is, so
   *    Tab would otherwise walk into rows nobody can see.
   *
   * ── THE LIMIT, stated rather than glossed ────────────────────────────────
   *
   * A sticky box cannot leave its containing block. With NO projects the plain
   * list IS the whole scroll content, so a pinned session is visible at every
   * scroll position, full stop. Under projects the guarantee starts where the
   * plain sessions do; and for the user's own sessions in a project, which are
   * drawn the same way (issue 2354), it is the project's own part of the list.
   */
  const ownRows = (
    drawn: readonly RailSession[],
    /** the opaque surface the block paints, so rows slide UNDER it, not through */
    surface: string
  ): React.JSX.Element[] => {
    // A row brings the sessions under it along (issues 2144, 2183), as one
    // block: they are not members of their own, so the pinned prefix is read
    // without them.
    const own = drawn.filter((m) => !order.parentOf.has(m.id));
    const cut = own.findIndex((m) => !props.pinned.has(m.id));
    const pins = cut === -1 ? own : own.slice(0, cut);
    const rest = cut === -1 ? [] : own.slice(cut);
    const out = rest.map((m) => treeRow(m));
    if (pins.length === 0) return out;
    out.unshift(
      <div
        key="__pinned"
        data-pinned-block
        style={{
          position: 'sticky',
          insetBlockStart: 0,
          // a positioned box already paints over the un-positioned header; the
          // z-index says so on purpose rather than by luck. Over the tree's
          // lines too, which are over the rows, in the looks that have them
          zIndex: plain ? 3 : 1,
          background: surface,
        }}
      >
        {pins.map((m) => treeRow(m))}
      </div>
    );
    return out;
  };

  /**
   * One session, its helpers, and every row under it (issues 2183 and 2256).
   * One list holds the helpers' lines and the rows under it, so that one line
   * joins them; each has a fold of its own.
   */
  const treeRow = (m: RailSession, line = false): React.JSX.Element => {
    const pmRow = isPm(m.id);
    const under = hasUnder(m.id);
    const folded = under && collapsed.has(foldKeyOf(m.id));
    const helped = !foldedIn(helpersKey(m.id), collapsed);
    const listId = `rail-under-${bodyKey(m.id)}`;
    const el = sessionRow(m, {
      line,
      helpers: { open: helped, controls: listId, onToggle: () => toggleCollapsed(helpersKey(m.id)) },
      ...(under
        ? { fold: { of: pmRow ? 'pm' : 'session', folded, controls: listId, onToggle: () => toggleCollapsed(foldKeyOf(m.id)) } }
        : {}),
      ...(folded ? { hides: allUnder(m.id) } : {}),
    });
    if (!isBlock(m.id)) return el;
    const lineAfter = dropAt?.rowId === m.id && dropAt.edge === 'after';
    return (
      <div
        key={m.id}
        data-tree-block={m.id}
        data-pm-block={pmRow ? m.id : undefined}
        // an item with nobody on it, and a helper, take no drop themselves: past them is past this PM
        {...(pmRow ? dropOn(m.id, (e) => ((e.target as Element).closest('[data-last-prompt-for]') ? null : 'after')) : {})}
        // how far in its line is, in the looks with no boxes (list-look.css)
        style={{
          ...(plain ? { ['--lvl' as string]: Math.min(order.depthOf.get(m.id) ?? 0, MAX_RAIL_DEPTH) } : {}),
          // for the line below, which is at the end of the block
          ...(lineAfter ? { position: 'relative' } : {}),
        }}
      >
        {lineAfter && <DropLine edge="after" />}
        {el}
        <div
          id={listId}
          hidden={!helped && (folded || !under)}
          // the level, for a screen reader: groups inside groups, each named
          // by the session its rows are under
          role="group"
          aria-label={t('rail.tree.under', { name: m.title })}
          data-rail-children={m.id}
          // how far in they are drawn is the stylesheet's, and it stops
          // moving right after a few levels (pm-board.css)
          data-tree-level={(order.depthOf.get(m.id) ?? 0) + 1}
          data-pm-workers={pmRow ? m.id : undefined}
          style={plain ? ({ '--lvl': Math.min((order.depthOf.get(m.id) ?? 0) + 1, MAX_RAIL_DEPTH) } as React.CSSProperties) : undefined}
        >
          {helped && <HelperRows cardId={m.id} sessionTitle={m.title} onOpen={openWorker} />}
          {folded || !under ? null : rowsUnder(m)}
        </div>
      </div>
    );
  };
  /** The rows under a session, or a PM's work: its items that are running, then what else it started. */
  const rowsUnder = (m: RailSession): React.JSX.Element[] => {
    const body = order.bodyOf.get(m.id);
    if (!body) return (order.childrenOf.get(m.id) ?? []).map((k) => treeRow(k));
    return [
      ...body.lines.map((l) => (l.lead ? treeRow(l.lead, true) : itemWithNone(m, l))),
      ...body.rest.map((k) => treeRow(k)),
    ];
  };
  /** An item with no worker session open: a line of its own, and what is left of its sessions under it. */
  const itemWithNone = (pm: RailSession, l: WorkOfItem<RailSession>): React.JSX.Element => {
    const el = <ItemLine key={l.key} pm={pm.id} itemKey={l.key} depth={1} />;
    if (l.under.length === 0) return el;
    return (
      <div key={l.key} data-tree-block={l.key} style={plain ? ({ '--lvl': 1 } as React.CSSProperties) : undefined}>
        {el}
        <div role="group" aria-label={t('rail.tree.under', { name: l.key.slice(l.key.indexOf('/') + 1) })} data-rail-children={l.key} data-tree-level={2}>
          {l.under.map((k) => treeRow(k))}
        </div>
      </div>
    );
  };

  const totalNeed = needCount(listed, props.calls);
  const totalFinished = props.finished ? finishedCount(listed, props.finished) : 0;
  // ── what can fold, by kind (issue 1725) ──────────────────────────────────
  // Only what is DRAWN, and "is there anything to do" is asked of the same
  // lists the actions fold, so an item is dimmed exactly when choosing it
  // would change no fold. (What is inside a folded card counts: folding it
  // shows the next time the card is opened.)
  const drawnProjects = props.projectActions
    ? order.projects.filter((op) => props.projects?.some((p) => p.id === op.id))
    : [];
  const projectKeys = drawnProjects.map((op) => projectFoldKey(op.id));
  // ...and every session with sessions under it to fold away (issues 2144, 2183)
  const treeKeys = [...new Set([...order.childrenOf.keys(), ...order.bodyOf.keys()])]
    .filter(hasUnder)
    .map(foldKeyOf);
  const projectsFolded = projectKeys.filter((k) => collapsed.has(k)).length;
  const projectsFold = foldState(projectKeys, collapsed);
  /** how many sessions of the user's own the heading counts; the ones under them are theirs. None without a projects block to tell it from. */
  const plainCount =
    drawnProjects.length === 0 ? 0 : order.plain.filter((m) => !order.parentOf.has(m.id)).length;
  // only under its heading (issue 2374): without one there is nothing to open it with
  const plainFolded = plainCount > 0 && collapsed.has(PLAIN_KEY);
  const everyKey = [...projectKeys, ...treeKeys, ...(plainCount > 0 ? [PLAIN_KEY] : [])];
  /** what is out of sight while these are folded away, for the heading over them to say */
  const hidesOf = (members: readonly RailSession[]): ProjectHides => ({
    approval: approvalOf(waitingOnApproval(members, props.calls)),
    need: needOf(members),
    waiting: members.reduce((n, m) => n + (waitingCounts.get(m.id) ?? 0), 0),
    owed: members.reduce((n, m) => n + (m.owed ?? 0), 0),
    flash: !!props.urgency && members.some((m) => isLit(props.urgency!, m.id, now)),
  });
  /** the list ⋯ menu's items: each dimmed when it would do nothing */
  const listMenuItems = (): RailGroupMenuItem[] => {
    // the menu closes as an item runs; the keyboard goes back to its button
    const run = (keys: readonly string[], fold: boolean) => (): void => {
      foldMany(keys, fold);
      listMenuButton.current?.focus();
    };
    return [
      {
        id: 'fold-projects',
        label: t('rail.foldProjects'),
        can: canFold(projectKeys, collapsed, true),
        run: run(projectKeys, true),
      },
      {
        id: 'fold-everything',
        divider: true,
        label: t('rail.foldEverything'),
        can: canFold(everyKey, collapsed, true),
        run: run(everyKey, true),
      },
      {
        id: 'unfold-everything',
        label: t('rail.unfoldEverything'),
        can: canFold(everyKey, collapsed, false),
        run: run(everyKey, false),
      },
    ];
  };
  /**
   * Is the row this menu was opened on a card main has never heard of (#687)?
   *
   * Read off the STATUS rather than asked of the store, which keeps this
   * component a pure function of its props — and the two are the same question:
   * `SessionStore.publishSessions` drops a not-started row the moment main's
   * list has that card, so a 'not-started' status arriving here IS "main has no
   * record". Nothing else can mint the value; it cannot travel `sessions:cards`
   * (see `RailCardStatus`).
   *
   * It gates the row action whose main-side handler is `if (prior)`: Rename.
   * Everything else in this menu is renderer state and works: Pin and Close. The
   * row's other door to the same command, the double-click, is gated at its own
   * handler.
   *
   * `of` IS THE SNAPSHOT taken when the menu opened, so a card that
   * starts while the menu stands open keeps the gating until it is reopened.
   * Deliberate and not worth a live read: at worst it is one dimmed item on a
   * card that just came alive.
   */
  /**
   * What the menu of this session's row offers, and what each item does in THIS
   * list. `close` shuts the menu it is in, `rename` opens the field: a project's
   * row has both of its own (issue 2256).
   */
  const itemsOf = (of: RailSession, close: (restoreFocus: boolean) => void, rename: () => void): RailGroupMenuItem[] => {
    const live = props.sessions.find((s) => s.id === of.id);
    const session = {
      // #687's gating stays the SNAPSHOT's (see above)
      ...of,
      // what is copied is what main says NOW (#1694)
      conversation: live ? live.conversation : of.conversation,
      // ...and the AI it is on NOW, which a switch can have changed
      providerId: live ? live.providerId : of.providerId,
    };
    return sessionMenuItems(
      {
        session,
        pinned: props.pinned.has(of.id),
        // ...or a "waiting" to dismiss: the same action since #1413
        finished:
          (props.finished?.has(of.id) ?? false) ||
          // ...and a crash, a loop or a returned review (issue 2334)
          canMarkSeen(of.id),
      },
      {
        diff: () => {
          close(true);
          props.onDiff(of);
        },
        rename: () => {
          close(false);
          rename();
        },
        pin: () => {
          close(false);
          pendingPin.current = {
            cardId: of.id,
            want: !props.pinned.has(of.id),
          };
          props.onTogglePin(of.id);
        },
        close: () => {
          // back on the row first: that is where it stays when the user says no
          close(true);
          keepKeyboardAt(of.id);
          props.onClose(of.id);
        },
        seen: () => {
          const id = of.id;
          close(true);
          dismissWaiting(id);
        },
        back: () => close(true),
        copy: (text) => {
          // the row gets its focus back: nothing about the list changed
          close(true);
          copyText(window, text);
        },
      },
      t
    );
  };

  return (
    <ListLookContext.Provider value={lookHere}>
    <nav
      ref={navRef}
      data-list-look={listLook}
      // the two looks with no boxes, for the rules they share (list-look.css)
      data-plain-list={plain ? 'true' : undefined}
      onDragOver={(e) => {
        // no row of the list takes this one (a row that does stops it): nowhere
        // it would land, so no line
        if (e.dataTransfer.types.includes(DND_TYPE) || getDraggedCard()) setDropAt(null);
      }}
      onDragLeave={(e) => {
        // out of the list altogether, where letting go moves no row in it
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropAt(null);
      }}
      style={{
        position: 'relative',
        inlineSize: column.width,
        // the design's 286px is the rail's TOTAL footprint, border included —
        // otherwise a dragged width and the width on screen differ by 1px
        boxSizing: 'border-box',
        flexShrink: 0,
        display: 'flex',
        flexDirection: 'column',
        minBlockSize: 0,
        background: 'var(--rail-canvas)',
        borderInlineEnd: '1px solid var(--border)',
      }}
    >
      {/* The header is two lines (issue 1761): the list's name with its ⋯ on
          the first, the "+" buttons on the second. On one line the "+"
          buttons and the ⋯ left "SESSIONS · N" about 40px at the default
          width, and it read "SESSI…". The name and the menu that acts on the
          whole list belong together, the way a card's name and its ⋯ do. */}
      <div
        data-rail-header
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
          padding: '8px 13px',
          flexShrink: 0,
          background: 'var(--rail-card)',
          borderBlockEnd: '1px solid var(--border)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <span
            data-rail-eyebrow
            style={{
              fontFamily: 'var(--font-mono)',
              fontWeight: 600,
              fontSize: 9,
              letterSpacing: 1.4,
              textTransform: 'uppercase',
              color: 'var(--muted)',
              // the line is the name's own now, so this ellipsis is a last
              // resort that no width the list can be dragged to reaches
              minInlineSize: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {t('rail.eyebrow', { count: listed.length })}
          </span>
          {/* the list's own ⋯ (issue 1725): fold or open many cards at once.
              Not among the "+" buttons: those each make something. */}
          <button
            ref={listMenuButton}
            className="rail-add"
            data-rail-list-menu
            aria-haspopup="menu"
            aria-expanded={listMenu !== null}
            title={t('rail.listMenuButton')}
            aria-label={t('rail.listMenuButton')}
            onClick={(e) => {
              const box = e.currentTarget.getBoundingClientRect();
              setListMenu({ x: box.left, y: box.bottom });
            }}
            style={{
              fontFamily: 'var(--font-ui)',
              fontSize: 10.5,
              color: 'var(--muted)',
              background: 'transparent',
              border: '1px solid var(--control-edge)',
              borderRadius: 5,
              padding: '2px 6px',
              cursor: 'pointer',
              whiteSpace: 'nowrap',
              flexShrink: 0,
            }}
          >
            {t('rail.listMenuIcon')}
          </button>
        </div>
        {/* Project, then session: Dan's order (issue 2193), and the
            order in the page, so Tab and a screen reader follow it. The strip
            across the top has its own two in their own order. */}
        {/* Never squeezed: a button whose label has folded onto two lines is
            a broken-looking header. In a narrow list they are wider than the
            line, so the last ones wrap onto a line of their own rather than
            running off the side of the list (issue 1761). */}
        <div
          data-rail-add-buttons
          // "safe": a button wider than its whole line (a long translation)
          // overflows off the end, where it can still be reached, never the start
          style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'safe flex-end', gap: 6 }}
        >
          {props.projectActions && (
            <button
              className="rail-add"
              data-rail-open-project
              onClick={props.projectActions.open}
              title={t('projects.openHint')}
              style={{
                fontFamily: 'var(--font-ui)',
                fontSize: 10.5,
                color: 'var(--muted)',
                background: 'transparent',
                border: '1px solid var(--control-edge)',
                borderRadius: 5,
                padding: '2px 8px',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {t('projects.open')}
            </button>
          )}
          {props.onNewSession && (
            <button
              className="rail-add"
              data-rail-add-session
              onClick={props.onNewSession}
              title={t('rail.addSessionHint')}
              style={{
                fontFamily: 'var(--font-ui)',
                fontSize: 10.5,
                color: 'var(--muted)',
                background: 'transparent',
                border: '1px solid var(--control-edge)',
                borderRadius: 5,
                padding: '2px 8px',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {t('rail.addSession')}
            </button>
          )}
        </div>
      </div>

      {/* over the part that scrolls: what waits is in view wherever the list stands */}
      <div className="rail-waits">
        <NeedsYou />
        <AwaitingPrs
          known={props.projectPrs}
          onOpen={props.projectActions?.openPullRequest}
          folded={collapsed.has(AWAITING_PRS_KEY)}
          onToggle={() => toggleCollapsed(AWAITING_PRS_KEY)}
        />
      </div>

      <div
        className="rail-scroll"
        ref={scrollRef}
        onFocus={keepClearOfPins}
        // a key press on a button is a click too. CAPTURE: most of what is in
        // here stops its own clicks
        onClickCapture={(e) => {
          const clicked = placeClicked(e.target as Element);
          if (clicked !== undefined) props.onPlaceClicked?.(clicked);
        }}
        // The scrollbar's room is kept whether there is one or not (8px, `tokens.css`,
        // and 2 more: 10 like the other side). Else every row jumps sideways when the
        // list gets one line too long, or when a block above it takes some of its height.
        style={{ flex: 1, overflowY: 'auto', paddingBlock: 10, paddingInline: '10px 2px', scrollbarGutter: 'stable' }}
      >
        {drawnProjects.length > 0 && (
          // The project cards' own heading (issue 1725): the block had none, so
          // there was nothing to fold "the projects" from. Its chevron folds or
          // opens every card; it is a bulk edit of the cards' own folds, so a
          // card opened by hand afterwards shows here as a mixed state.
          <div data-projects-heading={projectsFold} style={{ marginBlockEnd: 6 }}>
            <button
              type="button"
              data-projects-toggle
              aria-expanded={projectsFold !== 'folded'}
              aria-controls={drawnProjects.map((op) => `project-body-${op.id}`).join(' ')}
              title={
                projectsFold === 'mixed'
                  ? t('projects.sectionMixedHint')
                  : projectsFold === 'folded'
                    ? t('rail.expand')
                    : t('rail.collapse')
              }
              onClick={() => foldMany(projectKeys, projectsFold !== 'folded')}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                inlineSize: '100%',
                minInlineSize: 0,
                padding: '1px 2px',
                background: 'transparent',
                border: 'none',
                cursor: 'pointer',
                fontFamily: 'var(--font-mono)',
                fontWeight: 600,
                fontSize: 9,
                letterSpacing: 1.4,
                textTransform: 'uppercase',
                color: 'var(--muted)',
                textAlign: 'start',
              }}
            >
              <span
                aria-hidden
                data-projects-chevron
                style={{
                  fontSize: 8,
                  inlineSize: 8,
                  flexShrink: 0,
                  display: 'inline-block',
                  // a quarter turn folded, half of one for "some of each"
                  transform:
                    projectsFold === 'folded'
                      ? 'rotate(-90deg)'
                      : projectsFold === 'mixed'
                        ? 'rotate(-45deg)'
                        : 'rotate(0deg)',
                  transition: 'transform 0.12s',
                }}
              >
                {t('rail.chevron')}
              </span>
              <span style={{ flexShrink: 0 }}>{t('projects.sectionHeading', { count: drawnProjects.length })}</span>
              {projectsFold === 'mixed' && (
                <span
                  data-projects-mixed
                  style={{
                    minInlineSize: 0,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    textTransform: 'none',
                    letterSpacing: 0,
                    fontFamily: 'var(--font-ui)',
                    fontWeight: 400,
                    fontSize: 10,
                  }}
                >
                  {t('projects.sectionMixed', { folded: projectsFolded, count: drawnProjects.length })}
                </span>
              )}
            </button>
          </div>
        )}
        {props.projectActions &&
          drawnProjects.map((op) => {
            const actions = props.projectActions!;
            const project = props.projects!.find((p) => p.id === op.id)!;
            const key = projectFoldKey(op.id);
            const folded = collapsed.has(key);
            const none = hasNoPm(project);
            return (
              <ProjectCard
                key={key}
                project={project}
                {...(folded ? { hides: hidesOf(op.members) } : {})}
                noPm={none}
                {...(actions.addPm ? { onAddPm: () => actions.addPm?.(op.id) } : {})}
                {...(actions.show ? { onShow: () => actions.show?.(op.id) } : {})}
                rows={
                  !folded && op.members.length > 0 ? (
                    <>
                      {op.pms.map((m) => treeRow(m))}
                      {op.own.length > 0 && (
                        <div role="group" aria-label={t('projects.ownSessions', { name: project.name })} data-project-own>
                          {ownRows(op.own, 'var(--rail-card)')}
                        </div>
                      )}
                    </>
                  ) : undefined
                }
                collapsed={folded}
                onToggle={() => toggleCollapsed(key)}
                palette={props.palette}
                onRename={(name) => actions.rename(op.id, name)}
                onRecolor={(color) => actions.recolor(op.id, color)}
                onRemove={() => actions.remove(op.id)}
                moveItems={projectMoveItems(op.id)}
                {...(canMoveProjects ? { reorder: projectReorder(op.id) } : {})}
                {...(actions.newWorktree ? { onNewWorktree: () => actions.newWorktree?.(op.id) } : {})}
                {...(actions.worktrees ? { onWorktrees: () => actions.worktrees?.(op.id) } : {})}
                {...(actions.cleanupWorktrees ? { onCleanupWorktrees: () => actions.cleanupWorktrees?.(op.id) } : {})}
                {...(actions.settings ? { onSettings: () => actions.settings?.(op.id) } : {})}
                {...(actions.startJob ? { onStartJob: actions.startJob } : {})}
                {...(actions.dismissJob ? { onDismissJob: actions.dismissJob } : {})}
                {...(actions.discardJob ? { onDiscardJob: actions.discardJob } : {})}
              />
            );
          })}
        {plainCount > 0 && (
          // under the projects (issue 2256): every session the user started
          // themselves, whichever folder it is in
          <PlainHeading
            count={plainCount}
            bodyId={PLAIN_BODY}
            {...(plainFolded ? { hides: hidesOf(order.plain), cards: order.plain.map((m) => m.id) } : {})}
            onToggle={() => toggleCollapsed(PLAIN_KEY)}
          />
        )}
        {order.plain.length > 0 && (
          <div
            id={PLAIN_BODY}
            data-rail-body
            hidden={plainFolded}
            style={plain ? undefined : {
              background: 'var(--rail-card)',
              border: '1px solid var(--group-frame)',
              borderRadius: 8,
              boxShadow: 'var(--group-lift)',
              padding: 5,
            }}
          >
            {!plainFolded && ownRows(order.plain, plain ? 'var(--rail-canvas)' : 'var(--rail-card)')}
          </div>
        )}
        {props.sessions.length === 0 && order.projects.length === 0 && (
          <div style={{ color: 'var(--muted)', fontSize: 11 }}>{t('rail.empty')}</div>
        )}
      </div>

      <div
        style={{
          flexShrink: 0,
          borderBlockStart: '1px solid var(--border)',
          background: 'var(--rail-card)',
          padding: '8px 13px',
          fontFamily: 'var(--font-mono)',
          fontSize: 10,
          color: 'var(--muted)',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            // ONE LINE, at any width the list can be dragged to: a third item
            // (#1219) must not grow the footer by a line on a narrow list.
            // The session count gives way first; the totals never do.
            whiteSpace: 'nowrap',
            gap: 8,
          }}
        >
          <span style={{ minInlineSize: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {t('rail.footerSessions', { count: listed.length })}
          </span>
          {/* the two totals sit together at the end of the line (#1219) */}
          <span style={{ display: 'flex', gap: 10, flexShrink: 0 }}>
            {totalNeed > 0 && (
              // the ONE total in this placement since the lamps row went (#1164);
              // named so a spec can read the count without parsing the words
              <span data-rail-need={totalNeed} style={{ color: 'var(--status-needs-input-ink)' }}>
                {t('rail.footerNeed', { count: totalNeed })}
              </span>
            )}
            {totalFinished > 0 && (
              // the second number (#1219), quieter, and a BUTTON: the one place
              // to say "I have seen all of these" at once
              <button
                type="button"
                className="rail-footer-finished"
                data-rail-finished={totalFinished}
                title={t('seen.clearAllHint')}
                onClick={markAllSeen}
              >
                {t('rail.footerFinished', { count: totalFinished })}
              </button>
            )}
          </span>
        </div>
        {/* what else calls the user (issue 2341): quieter, on a line of its own, so it cuts none of these short */}
        <OtherCalls />
      </div>

      {/* A move made from the keyboard is otherwise SILENT: the project simply
          appears in another place, which is a fact carried entirely by
          the screen. Rendered unconditionally and empty, so the region exists
          before its words do — one that is inserted already holding its text is
          announced by almost nothing (#222, #168; the same trick, same reason).
          Polite by definition, which is right: the user asked for this. */}
      <div role="status" style={srOnly}>
        {moveSaid}
      </div>

      {listMenu && (
        <RailGroupMenu
          x={listMenu.x}
          y={listMenu.y}
          label={t('rail.listMenuLabel')}
          testId="rail-list-menu"
          items={listMenuItems()}
          onClose={(restoreFocus) => {
            setListMenu(null);
            if (restoreFocus) listMenuButton.current?.focus();
          }}
        />
      )}

      <ColumnResizeEdge column={column} title={t('rail.resize')} />

      {menu && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={t('rail.menuLabel', { title: menu.session.title })}
          onPointerDown={(e) => e.stopPropagation()}
          // The menu owns the arrows while it is open (#197). Every item is a
          // real button, so Enter and Space are the platform's; all this adds is
          // the walk between them, which is the one thing a menu has to have and
          // that nothing else can supply.
          onKeyDown={(e) => {
            // Tab out of an open menu closes it (APG). Not prevented — focus
            // carries on to whatever is next; what must not happen is the menu
            // staying up with the keyboard somewhere else entirely.
            if (e.key === 'Tab') {
              closeMenu(false);
              return;
            }
            const items = Array.from(
              e.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"]')
            );
            if (items.length === 0) return;
            const at = items.indexOf(e.currentTarget.ownerDocument.activeElement as HTMLElement);
            const go = (i: number): void => {
              e.preventDefault();
              // wrap: a context menu is a closed ring, and a Down that does
              // nothing on the last item reads as a stuck key
              items[(i + items.length) % items.length].focus();
            };
            if (e.key === 'ArrowDown') go(at + 1);
            else if (e.key === 'ArrowUp') go(at <= 0 ? items.length - 1 : at - 1);
            else if (e.key === 'Home') go(0);
            else if (e.key === 'End') go(items.length - 1);
          }}
          style={{
            position: 'fixed',
            // Before the measuring pass above has answered, the menu is parked
            // in the corner rather than at the pointer, and NOT because the
            // corner is a sensible place for it: this render exists only to be
            // measured (the layout effect's setState re-renders synchronously,
            // so the browser paints once, already placed). At `0` the box has
            // the whole window to lay out in and reports its NATURAL size,
            // where an inset taken from the pointer squeezes it against the far
            // edge and measures something narrower and taller than the menu the
            // user will see. It is also the only value that needs no direction:
            // `menu.x` is physical and this property is logical (#642).
            insetInlineStart: menuPlace ? menuPlace.insetInlineStart : 0,
            insetBlockStart: menuPlace ? menuPlace.insetBlockStart : 0,
            // ...and not shown until it has been. A hidden box still lays out,
            // so the measurement is unaffected, and the argument above stops
            // being an argument: if the placement ever failed to land, the menu
            // would be absent rather than sitting in the wrong corner — which
            // is a loud failure instead of a quiet one.
            visibility: menuPlace ? undefined : 'hidden',
            // only ever reached by a menu taller than the whole window; with a
            // scroll container of its own, `scrollIntoView` can finally do
            // something for the items past the fold
            maxBlockSize: menuPlace?.maxBlockSize,
            overflowY: 'auto',
            zIndex: 50,
            minInlineSize: 150,
            background: 'var(--rail-card)',
            border: '1px solid var(--border)',
            borderRadius: 6,
            boxShadow: 'var(--window-shadow)',
            padding: 4,
            fontSize: 11,
          }}
        >
          {/* THE ITEMS ARE `sessionMenuItems`' (#1281), the one builder the
              strip and the tab use too, so the three cannot drift. What is
              said here is only what running each one means in THIS list —
              chiefly where the keyboard goes afterwards (#197):

              * Open changes and Mark as seen hand focus back to the row: they
                change something elsewhere, and without the restore a keyboard
                user would be left standing at the top of the document.
              * Rename and Close move focus themselves — Rename autofocuses its
                field, and Close is about to remove the row.
              * PIN restores focus to the row whose pin you just changed — but
                NOT synchronously, and #295 is why: the row is re-parented into
                (or out of) the sticky pinned block, which unmounts and
                remounts it, so the node this menu was opened from is detached
                by then. The errand is handed to `pendingPin` and finished by
                the effect that watches `props.pinned`. */}
          {(() => {
            const items = itemsOf(menu.session, closeMenu, () => {
              setEditing(menu.session.id);
              setDraft(menu.session.title);
            });
            return items.map((item) => (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                // `aria-disabled` and not `disabled`: the arrow walk focuses
                // `[role^="menuitem"]` and `focus()` on a disabled button does
                // nothing, so a hard disable would break the ring at this item.
                aria-disabled={!item.can}
                title={item.title}
                className="rail-menu-item"
                data-rail-menu-item={item.id}
                {...(item.id === 'seen' ? { 'data-rail-menu-seen': true } : {})}
                onClick={() => {
                  if (!item.can) return; // aria-disabled is a claim; this is the fact
                  item.run();
                }}
                // dimmed, and still in the ring: see `aria-disabled` above
                style={{ ...menuItemStyle, opacity: item.can ? 1 : 0.45 }}
              >
                {item.label}
              </button>
            ));
          })()}
        </div>
      )}
    </nav>
    </ListLookContext.Provider>
  );
}
