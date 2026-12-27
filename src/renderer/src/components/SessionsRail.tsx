// The sessions rail (design_handoff_sessions_rail, §5.8/§5.11/§5.13).
//
// The left panel: every live session, organized into user-made groups. Two
// questions have to be answerable at a glance — which group is a session in,
// and which sessions need me right now — and the whole visual budget is spent
// on those two.
//
// Three deliberate rules from the approved design, none of which should be
// softened without going back to it:
//
//  1. Sessions have NO icon. Earlier rounds tried folder icons, language
//     glyphs, monograms, provider marks and identicons; all read as noise. The
//     colored left edge bar IS the identity mark, so every session name starts
//     at one flush left margin and the NAME becomes the thing you scan.
//     Groups DO get a folder icon — the group glyph and the session rows must
//     read as different kinds of thing.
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
// A rail row CONTAINS controls — the ✕, and (on a group header) the recolor
// dot and three action buttons. So neither `role="option"` nor a `<button>`
// wrapper is available for the row itself: both take presentational children,
// which is the same ARIA lie #174 was filed over. What every row gets instead
// is a REAL button on the thing it is (`rail-row-open` over the name block,
// `rail-head-toggle` over the group's NAME — the chevron beside it stays an
// 8px decoration, and `aria-expanded` is the fact it was drawing), with the row div kept
// as a plain, role-less mouse convenience that duplicates it. Enter and Space
// then come from the platform, and the focus ring in tokens.css makes the
// keyboard path visible.
//
// The right-click menu is part of that path, not an extra: `contextmenu` is
// what the ContextMenu key and Shift+F10 fire, so a focusable row can already
// summon it — which is exactly why the menu below is operable (roving arrows,
// Escape, focus restored to the row) rather than a wall of divs a keyboard
// could open and then be stuck inside.
//
// #559 added the second interaction of that shape: a session can be dragged UP
// AND DOWN inside its own group. Its keyboard answer was `Move up` / `Move
// down` on this menu until #1168, when the owner chose one short session menu
// for both placements; it is now the `Ctrl+Alt+Up` / `Ctrl+Alt+Down` chord and
// the two commands in the command list, through the store's `reorderSession`.
// The order lives in the workspace store (lib/rail-order), which also holds
// the decision about what happens when an arrangement meets a pin: the pin
// wins.
//
// It is also where the sweep's ONE remaining gap was closed (#253). Moving a
// session between groups was drag-only — an interaction with no keyboard
// equivalent at all, which is WCAG 2.1.1 for the whole feature and not a
// labelling detail. The fix is a `Move to group` radio set in that same menu:
// one choice out of a known set, walked by the arrows already here, committing
// through the SAME `onMoveToGroup` prop the drop handler calls. See the section
// near the bottom of this file for why it is radios and not a submenu.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { RailGroup, RailProject, RailSession } from '../model/types';
import { drawnGroupColour, useGroupColours } from '../lib/group-colours';
import { autoGroupDrop, autoGroupName, railOrder, worktreeOfSession, type ItemLine as WorkOfItem } from '../lib/groups';
import type { WorkByPm } from '../lib/session-tree';
import { jumpToAgentSoon } from '../lib/prompt-port';
import { setStarterOpener } from '../lib/started-sessions';
import {
  LOOSE_BUCKET,
  ManualOrder,
  type DropSpot,
  planDrop,
} from '../lib/rail-order';
import { LineageMap, MAX_RAIL_DEPTH, NO_LINEAGE } from '../lib/dispatch-lineage';
import { mostUrgent, NeedMark, needKind, type NeedKind } from './NeedMark';
import { AwaitingPrs } from './AwaitingPrs';
import { NeedsYou } from './NeedsYou';
import {
  attentionPaint,
  finishedCount,
  needCount,
  rollupLead,
  shownStatus,
  waitRollup,
  ROLLUP_TOKEN,
  WAIT_WASH,
} from '../lib/rail-view';
import { rollupWords } from '../lib/rollup-words';
import { sessionStore } from '../store/session-store';
import { StatusMark } from './StatusMark';
import {
  approvalAttrs,
  approvalHint,
  NO_APPROVAL,
  waitingOnApproval,
} from '../lib/approval-watch';
import { useApprovalLookup } from '../lib/use-approval-watch';
import { dismissWaiting, markAllSeen } from '../lib/seen';
import { useWaitDismissed } from '../lib/use-wait-dismissed';
import { useInBackground } from '../lib/use-background';
import { tint } from '../lib/tint';
import { uiGet, uiSet } from '../lib/ui-state';
import { useHeldCounts } from '../lib/sibling-inbox';
import { getDraggedCard, setDraggedCard } from '../lib/drag-context';
import { DND_TYPE, GROUP_DND_TYPE, PROJECT_DND_TYPE, WORKTREE_DND_TYPE } from '../lib/rail-dnd';
import { isLit, UrgencyMarks } from '../lib/urgency';
import { MenuPlacement, placeMenu } from '../lib/menu-placement';
import { applyGroupMove, dropGroup, GroupMove, stepGroup } from '../lib/group-order';
import { RailGroupMenu, RailGroupMenuItem } from './RailGroupMenu';
import { ProjectCard } from './ProjectCard';
import { placeClicked, type Clicked } from '../lib/clicked-place';
import { pathKey, type ProjectPullRequests, type ProjectStats } from '../../../shared/projects';
import { copyText, sessionMenuItems } from '../lib/session-menu';
import { DropLine, SessionRow } from './SessionRow';
import { ItemLine } from './ItemLine';
import { HelperRows } from './WorkerRow';
import type { PmFoldProps } from './PmRow';
import { FolderGlyph } from './FolderGlyph';
import { directionOf } from '../lib/writing-direction';
import { useColumnWidth } from '../lib/use-column-width';
import { ColumnResizeEdge } from './ColumnResizeEdge';
import { srOnly } from './sr-only';
import { useGroupStyle } from '../lib/group-style';
import { ListLookContext, useStoredListLook } from '../lib/list-look';
import { useProjectGroupStyle } from '../lib/project-group-style';
import { ProjectGroupClose, ProjectGroupHeader, ProjectGroupNamePrompt } from './ProjectGroupHeader';
import {
  arrange,
  arrangementKey,
  dropTarget as projectDropTarget,
  flatten,
  groupOfProject,
  moveItem,
  projectGroupFoldKey,
  sameRef,
  shownSpot,
  stepTarget,
  type ProjectDropSpot,
  type ProjectGroupRecord,
  type ProjectMoveTarget,
  type ProjectTopRef,
} from '../../../shared/project-groups';
import { useDragEdgeScroll } from '../lib/drag-edge-scroll';
import {
  canFold,
  foldKeys,
  type FoldState,
  pmFoldKey,
  treeFoldKey,
  projectFoldKey,
  foldedIn,
  helpersKey,
  worktreesKey,
} from '../lib/rail-collapse';

export type { RailSession, RailGroup } from '../model/types';

/**
 * A group key made safe to put in an `id` (#197). An auto-group's key is a
 * FOLDER PATH — `auto:C:\Projects\x` — and an IDREF list is space-separated, so
 * a raw key would break `aria-controls` on exactly the cards that have one.
 * The escape is reversible (every non-token character becomes `_<hex>_`), so
 * two different groups can never be handed the same id.
 */
const bodyKey = (key: string): string =>
  key.replace(/[^A-Za-z0-9-]/g, (c) => `_${c.charCodeAt(0).toString(16)}_`);

/** A context-menu row. Shared because the commands and the policy radios are
 *  the same row in two roles, and they used to drift a property at a time. */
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

/** The eyebrow over a group of menu rows. Shared for the same reason the row
 *  style is: there are two of these sections now (#253) and a heading that
 *  drifts a property from its neighbour reads as an accident. */
const menuSectionStyle: React.CSSProperties = {
  marginBlockStart: 4,
  paddingBlock: '4px 2px',
  paddingInline: 9,
  borderBlockStart: '1px solid var(--border)',
  color: 'var(--muted)',
  fontSize: 9.5,
  textTransform: 'uppercase',
  letterSpacing: 0.4,
};

/**
 * A keyboard move (Move up / Move down) waiting for main's answer. `from` is
 * the order it was asked from, `to` the order it asked for (issue 1731): the
 * effect that announces it fires on the first order that is not `from`, and
 * says something only if that order is the one `to` describes.
 */
interface PendingMove {
  id: string;
  /** ids are UUIDs main minted, so a comma cannot occur inside one */
  from: string;
  to: readonly string[] | null;
}

function pendingMoveOf(ids: readonly string[], move: GroupMove): PendingMove {
  return { id: move.id, from: ids.join(','), to: applyGroupMove(ids, move) };
}

/**
 * Did the order that arrived come from this move? Compared over the ids both
 * lists have: a group or project added or removed while the move was on its
 * way does not make a move that landed look refused. A refused move leaves
 * the moved item where it was, so the order then differs from `to`, and the
 * change that arrived is somebody else's (issue 1731).
 */
function moveLanded(p: PendingMove, now: readonly string[]): boolean {
  if (!p.to || !now.includes(p.id)) return false;
  const want = p.to;
  const shared = (xs: readonly string[], other: readonly string[]): string[] => xs.filter((x) => other.includes(x));
  return shared(want, now).join(',') === shared(now, want).join(',');
}

/* The rail's live region is invisible rather than absent (#253). The
   declarations moved to `./sr-only` when P2-E14-01 became the third copy, which
   is what #367 said would happen. */

/** From this width of the list on, a PM's tag fits beside its name (issue 2193). */
const PM_BESIDE_NAME = 270;

export function SessionsRail(props: {
  sessions: readonly RailSession[];
  groups: readonly RailGroup[];
  /**
   * The cards with an outstanding demand — what the group summaries and the
   * footer count (#621). The store's `getNeedingCards()`, so the rail, the
   * urgency strip and the Events window are three views of one derivation.
   *
   * REQUIRED, and deliberately not defaulted to "every needy status": a mount
   * that forgot it would silently go back to counting statuses, which is the
   * bug — the counters would ignore dismissal again and nothing would fail.
   */
  needing: ReadonlySet<string>;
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
  onCreateGroup: (name: string) => void;
  /**
   * Open a new session (#1163). The button used to sit in a bar above the
   * workspace; it is here now, beside "+ group", because this is the list of
   * sessions and that is where you look to add one.
   *
   * Optional, and absent draws no button: a render test that is not about
   * opening sessions has no reason to supply it.
   */
  onNewSession?: () => void;
  /** a project, a worktree box, a session or a group was clicked: where Ctrl+Shift+N makes a worktree (issue 2237) */
  onPlaceClicked?: (what: Clicked) => void;
  onRenameGroup: (id: string, name: string) => void;
  onRecolorGroup: (id: string, color: string) => void;
  onDeleteGroup: (id: string) => void;
  /**
   * Reorder the groups (#1144): put `id` just before `beforeId`, or last when
   * that is `null`. Optional so a caller with no way to persist an order
   * offers neither the menu items nor the drag.
   */
  onMoveGroup?: (id: string, beforeId: string | null) => void;
  /** open a NEW session inside this group (E12-03) */
  onOpenInGroup: (id: string) => void;
  /** an AUTOMATIC group's ⊕ (#1603): a new session in its folder, no picker */
  onOpenInFolder?: (folder: string) => void;
  /**
   * Projects (E42, #1637), drawn above the groups. Optional: a caller without
   * them draws the list exactly as before. The callbacks come as one object so
   * "has projects" is one question, not six.
   */
  projects?: readonly RailProject[];
  /** project groups (#1801): which projects sit under one heading. Absent or empty: the block is as it was */
  projectGroups?: readonly ProjectGroupRecord[];
  projectActions?: {
    open: () => void;
    newSessionIn: (folder: string) => void;
    rename: (id: string, name: string) => void;
    recolor: (id: string, color: string) => void;
    setHidden: (id: string, hiddenWorktrees: string[]) => void;
    remove: (id: string) => void;
    /**
     * Save the order of a project's worktree sections (issue 1869): every
     * section the user moves, by folder, in order. Absent: they do not move.
     */
    setWorktreeOrder?: (id: string, order: string[]) => void;
    /**
     * Reorder the project cards (#1714): `id` just before `beforeId`, or last
     * on `null` — `onMoveGroup`'s contract. Absent offers neither the drag nor
     * Move up / Move down.
     */
    move?: (id: string, beforeId: string | null) => void;
    /**
     * Project groups (#1801). `arrange` moves a project or a group anywhere in
     * the block and replaces `move` when present; the rest make, fill, rename
     * and delete groups. All absent: no group can be made and none is drawn.
     */
    arrange?: (item: ProjectTopRef, to: ProjectMoveTarget) => void;
    setGroup?: (projectId: string, groupId: string | null) => void;
    createGroup?: (name: string, projectId: string) => void;
    renameGroup?: (id: string, name: string) => void;
    recolorGroup?: (id: string, color: string) => void;
    removeGroup?: (id: string) => void;
    // step 2 (#1506)
    newWorktree?: (id: string) => void;
    /** Clean up finished worktrees… on a project (#1666) */
    cleanupWorktrees?: (id: string) => void;
    /** Project settings… on a project: its worktrees and its rules (issue 2248) */
    settings?: (id: string) => void;
    /** absent when no editor resolves */
    openInEditor?: (id: string, folder: string) => void;
    startJob?: (jobId: string) => void;
    dismissJob?: (jobId: string, notes?: string[]) => void;
    discardJob?: (jobId: string) => void;
    // step 3 (#1638): finishing a worktree
    updateWorktree?: (id: string, folder: string) => void;
    openPr?: (id: string, folder: string) => void;
    mergeLocal?: (id: string, folder: string) => void;
    removeWorktree?: (id: string, folder: string) => void;
    /** open a worktree's pull request in the browser (issue 1667); absent, the label is not clickable */
    openPullRequest?: (url: string) => void;
  };
  /** per project: ahead/behind and line counts per worktree, and whether it has a remote (#1638) */
  projectStats?: ReadonlyMap<string, ProjectStats>;
  /** worktrees being removed right now, by `pathKey` (issue 2184) */
  removingWorktrees?: ReadonlySet<string>;
  /** per project: each worktree branch's pull request (issue 1667); a project absent here shows no labels */
  projectPrs?: ReadonlyMap<string, ProjectPullRequests>;
  /**
   * A session dropped on an AUTOMATIC group (#1603): make it a group you own,
   * holding its members in order and then the dropped one. Without it, an
   * automatic group refuses drops as it always did.
   */
  onPromoteAutoGroup?: (name: string, memberIds: string[], cardId: string) => void;
  /** move a session between groups / to ungrouped (E12-04, rail DnD) */
  onMoveToGroup: (cardId: string, groupId: string | null) => void;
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
   * The order the user arranged each group into by hand (#559).
   *
   * A prop and not a store read for the reason `pinned` is one: the rail is a
   * pure function of what it is handed, so a test can arrange a workspace
   * without a store and the popped-out copies of this component cannot drift
   * from the main window's.
   */
  manualOrder: ManualOrder;
  /**
   * Which session dispatched which (#951, §5.15) — a child card id to its
   * author's. One rule with `starters` (issue 2256): it sits one step in, under it.
   *
   * A prop for `manualOrder`'s reason exactly: the rail is a pure function of what
   * it is handed, so a test can arrange a dispatched workspace without a store.
   *
   * OPTIONAL, and the omission reads as "nothing was dispatched" — which is the
   * truth for every render test that predates this, and is a state the app itself
   * is in until the first dispatch. Unlike `needing`, forgetting it cannot make
   * the rail quietly answer a different question: there is simply no nesting.
   */
  lineage?: LineageMap;
  /**
   * Who started whom (#1800), card id -> starter card id: the store's mirror.
   * Absent: every session is the user's own.
   */
  starters?: ReadonlyMap<string, string>;
  /**
   * The cards that are PMs (issue 2144): the store's mirror. A project's row is
   * its own PM; another one (an older version's) stands first in its place, with
   * its work under it. Absent: there are none but the projects'.
   */
  pms?: ReadonlySet<string>;
  /** review session -> the worker session it reviews (issue 2183): the store's mirror. Absent: none. */
  reviews?: ReadonlyMap<string, string>;
  /** what each PM has running, item by item (issue 2256): the store's mirror. Absent: nothing. */
  work?: WorkByPm;
  /** the whole of one group's new order, after a drag */
  onReorder: (bucketKey: string, orderedIds: string[]) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  // a dismissed "waiting" is calm in every group's roll-up too (#1413)
  const waitDismissed = useWaitDismissed();
  const inBackground = useInBackground(); // #1752: its own count, not "waiting"
  const [editing, setEditing] = React.useState<string | null>(null);
  const [draft, setDraft] = React.useState('');
  const [editingGroup, setEditingGroup] = React.useState<string | null>(null);
  const [groupDraft, setGroupDraft] = React.useState('');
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
  // collapsed group ids — persisted UI state (E12-08; localStorage resets
  // per launch in packaged builds because the loopback origin's port churns)
  // How group cards look (#1556). Classic is the inline styles below, applied
  // only while it is on; every other style is CSS keyed on the <nav>'s
  // `data-group-style` (tokens.css, "group styles in the sessions list").
  //
  // ...and only in the boxed look of the list (issue 2198): the two looks with
  // no boxes draw every group the same way, so the style is not on the <nav>
  // there and none of its rules apply.
  const listLook = useStoredListLook();
  const plain = listLook !== 'boxed';
  const groupStyle = useGroupStyle();
  const groupColours = useGroupColours();
  const classic = !plain && groupStyle === 'classic';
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
  // issue 1884: an empty worktree box names the open session that made it
  const sessionById = React.useMemo(() => new Map(props.sessions.map((s) => [s.id, s])), [props.sessions]);
  const sessionOf = React.useCallback(
    (cardId: string): { title: string; repoKey?: string } | undefined => {
      const s = sessionById.get(cardId);
      return s ? { title: s.title, ...(s.repoKey ? { repoKey: s.repoKey } : {}) } : undefined;
    },
    [sessionById]
  );
  // #1202: the approval cue for a CLOSED group's header (the rows have their own)
  const approvalOf = useApprovalLookup(
    collapsed.size > 0 && waitingOnApproval(props.sessions, props.needing).length > 0
  );
  /** the mark for sessions out of sight (issue 2198): the one a row of the most urgent of them would wear */
  const needOf = (members: readonly RailSession[]): NeedKind | undefined =>
    mostUrgent(
      members.map((m) =>
        needKind(attentionPaint(shownStatus(m.status, sessionStore.hasHeldQuestion(m.id)), props.needing.has(m.id)))
      )
    );
  // the group card a drag is currently hovering — highlighted so "this is
  // where it lands" is answerable before you let go
  const [dropTarget, setDropTarget] = React.useState<string | null>(null);
  // #559: which row a rail drag started on. A REF and not state — nothing
  // re-renders because of it, and a dragover handler has to read what is true
  // now. `getDraggedCard()` is the dockview half of the same question and is
  // consulted beside it, exactly as the group card's handlers do.
  const dragCard = React.useRef<string | null>(null);
  // #559: where the insertion line is drawn — the row it is against and which
  // side. Anchored to a ROW rather than to an index so the line survives the
  // list changing under a slow drag; where the row lands is worked out from the
  // live bucket at both dragover and drop, by one function (`planDrop`), so the
  // line and the landing can never disagree.
  const [dropAt, setDropAt] = React.useState<DropSpot | null>(null);
  // ── reordering GROUPS (#1144) ────────────────────────────────────────────
  // The group's own right-click menu. Groups had none: this is the first thing
  // a group can do that does not fit as a button on its header.
  const [groupMenu, setGroupMenu] = React.useState<{
    group: RailGroup;
    x: number;
    y: number;
  } | null>(null);
  // Which group a header drag picked up. A ref for #559's reason: `getData`
  // answers '' during dragover, so the hit test has to have been told.
  const dragGroup = React.useRef<string | null>(null);
  // where a dragged group would land: above or below this group's card
  const [groupDropAt, setGroupDropAt] = React.useState<{
    groupId: string;
    edge: 'before' | 'after';
  } | null>(null);
  // A move made from the menu re-orders the list under the keyboard. Once the
  // new order arrives, focus goes back to the group that moved — and it is
  // said aloud, because otherwise the move is a fact carried by the screen.
  // It holds the order it is WAITING FOR (issue 1731): main may refuse the
  // move, and then the next order change is somebody else's, which must not
  // be announced as this one.
  const pendingGroupMove = React.useRef<PendingMove | null>(null);
  // ── reordering PROJECT cards (#1714): the group machinery, one list up ──
  // Since #1801 the thing in flight is a project OR a project group, and where
  // it is held is a card, a group's heading or a group's closing mark.
  const dragProject = React.useRef<ProjectTopRef | null>(null);
  const [projectDropAt, setProjectDropAt] = React.useState<ProjectDropSpot | null>(null);
  const pendingArrange = React.useRef<{ item: ProjectTopRef; from: string; expect: string } | null>(null);
  // project groups (#1801): the heading being renamed, its open menu, and the
  // "New project group…" name box
  const [renamingProjectGroup, setRenamingProjectGroup] = React.useState<string | null>(null);
  const [projectGroupMenu, setProjectGroupMenu] = React.useState<{ id: string; x: number; y: number } | null>(null);
  const [namingProjectGroup, setNamingProjectGroup] = React.useState<{
    projectId: string;
    x: number;
    y: number;
  } | null>(null);
  const projectGroupLook = useProjectGroupStyle();
  // The rail's own element, so the effects below query WITHIN it and from ITS
  // document. #197's blocker was a `document.activeElement` read that answered
  // for the wrong window; a container ref makes that class of bug unavailable.
  const navRef = React.useRef<HTMLElement | null>(null);
  // the left column's width, shared with whatever else can fill it (E43)
  const column = useColumnWidth(navRef);
  const narrow = column.width < PM_BESIDE_NAME;
  const lookHere = React.useMemo(() => ({ look: listLook, narrow }), [listLook, narrow]);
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
   * the CONTAINER, from the measured height of the block belonging to the
   * focused row's own bucket, and then one explicit `scrollIntoView`.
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
   * to 0 in that case, so a bucket without pins never inherits another one's
   * offset. jsdom has no layout, so every rect is zero and this is a no-op
   * there, which is why the e2e case is the test that means anything.
   */
  const keepClearOfPins = (e: React.FocusEvent<HTMLDivElement>): void => {
    const scroll = scrollRef.current;
    const target = e.target as HTMLElement;
    if (!scroll || typeof target.closest !== 'function') return;
    const block = target
      .closest('[data-rail-body]')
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
  // A move the MENU started, held until the store agrees it landed. It cannot
  // be finished synchronously: `onMoveToGroup` is a round trip through IPC, and
  // the row is re-parented into a different group card when the answer comes
  // back — so the button this menu was opened from is a detached node by then,
  // and focusing it would strand the keyboard on <body>.
  const pendingMove = React.useRef<{
    cardId: string;
    to: string | null;
    /** the destination card's key, for when the row itself can't take focus */
    destKey: string;
    said: string;
  } | null>(null);
  /**
   * A PIN the menu started, held for the same reason `pendingMove` is (#295).
   *
   * Pinning used to be safe to restore focus from synchronously — the sort only
   * reordered siblings under one parent, so the button the menu was opened from
   * survived it. #295 changed that: a bucket's pinned rows now live in their own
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
      setDropTarget(null);
      setDropAt(null);
      dragCard.current = null;
      // a project card's drag too (#1714): its header may have unmounted
      // mid-drag, and then its own dragend never fires
      setProjectDropAt(null);
      dragProject.current = null;
      // ...and a group's (issue 1731), for the same reason: a group drag that
      // ended outside the list would otherwise leave its drop line behind
      setGroupDropAt(null);
      dragGroup.current = null;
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

  const groupIds = props.groups.map((g) => g.id);
  // ids are UUIDs main minted, so a comma cannot occur inside one
  const groupOrderKey = groupIds.join(',');
  /** ask for a group move, and remember to follow it with focus and a word */
  const moveGroup = (move: { id: string; beforeId: string | null } | null, fromKeyboard: boolean): void => {
    if (!move || !props.onMoveGroup) return;
    // a move by drag owes nobody a word, and it supersedes any keyboard move
    // still waiting: that one can no longer land as it asked
    pendingGroupMove.current = fromKeyboard ? pendingMoveOf(groupIds, move) : null;
    props.onMoveGroup(move.id, move.beforeId);
  };
  React.useEffect(() => {
    const p = pendingGroupMove.current;
    const nav = navRef.current;
    // "the order is no longer the one I left" is the condition — a value, not
    // an event, for the reason the pin and the cross-group move give
    if (!p || !nav || p.from === groupOrderKey) return;
    pendingGroupMove.current = null;
    // ...and it is the order this move asked for. Any other one is a refusal
    // followed by somebody else's change (issue 1731): nothing to say.
    if (!moveLanded(p, groupIds)) return;
    const at = groupIds.indexOf(p.id);
    const group = props.groups[at];
    if (!group) return;
    setMoveSaid(
      t('rail.groupReordered', { name: group.name, position: at + 1, count: groupIds.length })
    );
    // never yank focus back from wherever the user has since gone
    const doc = nav.ownerDocument;
    const active = doc.activeElement as HTMLElement | null;
    if (active && active !== doc.body && !nav.contains(active)) return;
    Array.from(nav.querySelectorAll<HTMLElement>('[data-rail-group-toggle]'))
      .find((el) => el.getAttribute('data-rail-group-toggle') === p.id)
      ?.focus();
    // keyed on the ORDER alone: the names and the translator ride along
  }, [groupOrderKey]);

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
  // #559's `Order in this group` section is what made that real here (the menu
  // grew ~72px and the bottom radio landed off the windows-latest runner's
  // 655px viewport), but the menu was one taller section away from this at any
  // window size, so the fix belongs to the placement and not to that section.
  // (That section, and two more, left the menu in #1168. The placement stays:
  // a short window still cuts a short menu off.)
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

  /**
   * Finish a keyboard move once the store says it happened (#253) — announce
   * it, and put the keyboard back on the row in its new home.
   *
   * Both halves have to wait for the props, not for the click:
   *
   * - the WORDS would otherwise be a claim about a round trip that hadn't
   *   returned yet, and a live region that lies is worse than a silent one;
   * - the FOCUS would land on the row where it used to be, and be thrown to
   *   <body> a moment later when React re-parents it into the new card.
   *
   * Values are compared, not events counted: the condition is "the session is
   * where I asked it to go", which is also true if something else moved it
   * there first — in which case there is nothing left to do anyway.
   */
  React.useEffect(() => {
    const p = pendingMove.current;
    const nav = navRef.current;
    if (!p || !nav) return;
    const s = props.sessions.find((x) => x.id === p.cardId);
    // the row is gone (the session ended mid-move): drop the whole errand
    if (!s) {
      pendingMove.current = null;
      return;
    }
    if ((s.groupId ?? null) !== p.to) return; // hasn't landed yet
    pendingMove.current = null;
    setMoveSaid(p.said);

    // Don't yank focus from wherever the user has since gone under their own
    // steam — a restore is owed only to the keyboard that started this.
    const doc = nav.ownerDocument;
    const active = doc.activeElement as HTMLElement | null;
    if (active && active !== doc.body && !nav.contains(active)) return;

    // Attribute selectors, not string interpolation: a card id is not ours to
    // assume is CSS-safe, and `CSS.escape` is a lot of ceremony for one lookup.
    const at = (attr: string, value: string): HTMLElement | null =>
      Array.from(nav.querySelectorAll<HTMLElement>(`[${attr}]`)).find(
        (el) => el.getAttribute(attr) === value
      ) ?? null;
    const row = at('data-rail-open', p.cardId);
    // A collapsed destination hides the row, and focus() on a display:none
    // element does nothing at all — so land on the group it went into instead.
    // Better than expanding the group behind the user's back: `aria-expanded`
    // on the header they arrive at already says the rest of the story.
    const target = row && !row.closest('[hidden]') ? row : at('data-rail-group-toggle', p.destKey);
    target?.focus();
  }, [props.sessions]);

  /** The pin half of the same errand (#295) — see `pendingPin`. Values, not
   *  events: "the pin is where I asked it to be" is the condition, and it is
   *  equally true if something else got there first. */
  React.useEffect(() => {
    const p = pendingPin.current;
    const nav = navRef.current;
    if (!p || !nav) return;
    if (props.pinned.has(p.cardId) !== p.want) return; // hasn't landed yet
    pendingPin.current = null;
    // the same courtesy the move makes: never yank focus back from wherever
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

  // one ordering function for the rail AND for Ctrl+1..9 (E9-01): persistent
  // groups and their members, then emergent auto-groups (E12-05), then loose
  // `props.pinned` and not a second sort here: §5.8's "sorts first" is one rule,
  // and the store derives the SAME call for Ctrl+1..9 and both strips (E9-09).
  // `props.manualOrder` joins it for #559 and lands BETWEEN membership and the
  // pin sort — lib/rail-order says why that is the layering.
  // `props.lineage` joins them for #951 and lands LAST, after the pin sort —
  // lib/dispatch-lineage says why, and why the depth it reports is a fact about
  // the PLACEMENT rather than about the lineage.
  const lineage = props.lineage ?? NO_LINEAGE;
  const order = railOrder(
    props.sessions,
    props.groups,
    props.pinned,
    props.manualOrder,
    lineage,
    props.projects ?? [],
    props.starters,
    props.pms,
    props.reviews,
    props.work
  );
  // the sessions the list has a row for: not those of items that have ended
  const listed = order.offList.size === 0 ? props.sessions : props.sessions.filter((s) => !order.offList.has(s.id));
  // ── the tree (issue 2183): which rows are under which, and what is folded ──
  const projectOfPm = new Map(order.projects.flatMap((p) => (p.pm ? [[p.pm.id, p.id] as const] : [])));
  const foldKeyOf = (cardId: string): string => {
    const project = projectOfPm.get(cardId);
    return project !== undefined ? projectFoldKey(project) : props.pms?.has(cardId) ? pmFoldKey(cardId) : treeFoldKey(cardId);
  };
  /** is there anything under this row: a session, or an item with none */
  const hasUnder = (cardId: string): boolean =>
    order.childrenOf.has(cardId) || (order.bodyOf.get(cardId)?.lines.length ?? 0) > 0;
  /** every row under this one, at any depth, as they are listed */
  const allUnder = (cardId: string): RailSession[] =>
    (order.childrenOf.get(cardId) ?? []).flatMap((c) => [c, ...allUnder(c.id)]);
  const grouped = new Map(order.groups.map((g) => [g.id, g.members]));
  /** placed by the app, as a project's row or under another session: group moves do not apply to it */
  const inProject = (cardId: string): boolean => order.parentOf.has(cardId) || projectOfPm.has(cardId);

  // ── arranging the PROJECTS block (#1714, and project groups, #1801) ───────
  // The cards in the order they are DRAWN, which is main's stored order (the
  // projects list is drawn as it arrives), and the groups laid over it. The
  // menu, the drop line and the landing all ask `shared/project-groups` the
  // same question, so they are one answer.
  const projectIds = props.projectActions ? order.projects.map((p) => p.id) : [];
  const arrangement = arrange(projectIds, props.projectActions ? (props.projectGroups ?? []) : []);
  const arrangementNow = arrangementKey(arrangement);
  const canArrange = !!props.projectActions?.arrange;
  const canMoveProjects = (canArrange || !!props.projectActions?.move) && projectIds.length > 1;
  const projectNameOf = (ref: ProjectTopRef): string =>
    (ref.kind === 'project'
      ? props.projects?.find((x) => x.id === ref.id)?.name
      : arrangement.groups.find((g) => g.id === ref.id)?.name) ?? '';
  /** ask for a move, and remember to follow it with focus and a word */
  const moveProjectItem = (item: ProjectTopRef, to: ProjectMoveTarget | null, fromKeyboard: boolean): void => {
    const actions = props.projectActions;
    const next = to ? moveItem(arrangement, item, to) : null;
    if (!to || !next || !actions) return;
    pendingArrange.current = fromKeyboard ? { item, from: arrangementNow, expect: arrangementKey(next) } : null;
    if (actions.arrange) actions.arrange(item, to);
    else if (actions.move && item.kind === 'project') {
      // a caller from before project groups: the flat order is the whole story
      const flat = flatten(next);
      actions.move(item.id, flat[flat.indexOf(item.id) + 1] ?? null);
    }
  };
  // `pendingGroupMove`'s effect, for the projects block: once the new
  // arrangement arrives, say where the thing went and put the keyboard back
  // on its header
  React.useEffect(() => {
    const p = pendingArrange.current;
    const nav = navRef.current;
    if (!p || !nav || p.from === arrangementNow) return;
    pendingArrange.current = null;
    // a refused move, then somebody else's change: not this move (issue 1731)
    if (p.expect !== arrangementNow) return;
    const inGroup = p.item.kind === 'project' ? groupOfProject(arrangement, p.item.id) : null;
    const list: ProjectTopRef[] = inGroup
      ? inGroup.projectIds.map((id) => ({ kind: 'project', id }))
      : [...arrangement.top];
    const at = list.findIndex((r) => sameRef(r, p.item));
    const name = projectNameOf(p.item);
    if (at < 0 || !name) return;
    setMoveSaid(
      t(p.item.kind === 'project' ? 'projects.reordered' : 'projectGroups.reordered', {
        name,
        position: at + 1,
        count: list.length,
      })
    );
    const doc = nav.ownerDocument;
    const active = doc.activeElement as HTMLElement | null;
    if (active && active !== doc.body && !nav.contains(active)) return;
    const handle = p.item.kind === 'project' ? 'data-project-toggle' : 'data-project-group-toggle';
    Array.from(nav.querySelectorAll<HTMLElement>(`[${handle}]`))
      .find((el) => el.getAttribute(handle) === p.item.id)
      ?.focus();
    // keyed on the ARRANGEMENT alone, as the groups' is on their order
  }, [arrangementNow]);

  /** a project card or a group heading being picked up */
  const projectDragStart = (item: ProjectTopRef) => ({
    onDragStart: (e: React.DragEvent<HTMLElement>) => {
      e.dataTransfer.setData(PROJECT_DND_TYPE, item.id);
      e.dataTransfer.effectAllowed = 'move';
      dragProject.current = item;
      // no session or group is in flight, whatever an earlier drag
      // that ended off-window left behind
      dragCard.current = null;
      dragGroup.current = null;
      setDraggedCard(null);
    },
    onDragEnd: () => {
      dragProject.current = null;
      setProjectDropAt(null);
    },
  });
  /** somewhere a dragged project or group can land; it takes THOSE drags only */
  const projectDropZone = (on: ProjectDropSpot['on'], id: string) => {
    const spotAt = (e: React.DragEvent<HTMLElement>): ProjectDropSpot =>
      on === 'groupEnd' ? { on, id } : { on, id, edge: edgeAt(e.currentTarget, e.clientY) };
    return {
      onDragOver: (e: React.DragEvent<HTMLElement>) => {
        // anything else (a session, a group, a dockview tab) is not ours:
        // left to bubble exactly as it did before projects could move
        if (!e.dataTransfer.types.includes(PROJECT_DND_TYPE)) return;
        e.stopPropagation();
        const dragged = dragProject.current;
        const spot = spotAt(e);
        if (!dragged || !projectDropTarget(arrangement, dragged, spot)) {
          setProjectDropAt(null);
          return;
        }
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        // the line goes where the thing will LAND, which for a dragged group
        // is the edge of the group under the pointer, not the card under it
        const shown = shownSpot(arrangement, dragged, spot, (gid) => !collapsed.has(projectGroupFoldKey(gid)));
        setProjectDropAt((prev) => (sameSpot(prev, shown) ? prev : shown));
      },
      onDragLeave: (e: React.DragEvent<HTMLElement>) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setProjectDropAt(null);
      },
      onDrop: (e: React.DragEvent<HTMLElement>) => {
        if (!e.dataTransfer.types.includes(PROJECT_DND_TYPE)) return;
        e.stopPropagation();
        e.preventDefault();
        // recomputed from the live list by the function the line was drawn
        // from, so the line and the landing cannot disagree
        const dragged = dragProject.current;
        const spot = spotAt(e);
        dragProject.current = null;
        setProjectDropAt(null);
        if (dragged) moveProjectItem(dragged, projectDropTarget(arrangement, dragged, spot), false);
      },
    };
  };
  const sameSpot = (a: ProjectDropSpot | null, b: ProjectDropSpot): boolean =>
    !!a && a.on === b.on && a.id === b.id && (a.on === 'groupEnd' || b.on === 'groupEnd' || a.edge === b.edge);
  const dropAtOf = (on: ProjectDropSpot['on'], id: string): ProjectDropSpot | null =>
    projectDropAt?.on === on && projectDropAt.id === id ? projectDropAt : null;

  /** A project card's drag and drop (#1714): it takes PROJECT drags only. */
  const projectReorder = (id: string) => {
    if (!canMoveProjects) return undefined;
    const at = dropAtOf('project', id);
    return {
      draggable: true,
      dropEdge: at && at.on === 'project' ? at.edge : null,
      ...projectDragStart({ kind: 'project', id }),
      ...projectDropZone('project', id),
    };
  };
  /** Move up / Move down for a ⋯ menu: dimmed exactly when a step would do nothing */
  const projectMoveItems = (item: ProjectTopRef): RailGroupMenuItem[] =>
    canMoveProjects
      ? (['up', 'down'] as const).map((direction) => {
          const to = stepTarget(arrangement, item, direction);
          return {
            id: `move-${direction}`,
            label: t(direction === 'up' ? 'projects.moveUp' : 'projects.moveDown'),
            can: to !== null,
            run: () => moveProjectItem(item, to, true),
          };
        })
      : [];
  /**
   * The "Project group" section of a project's ⋯ menu (#1801): which group it
   * is in, as one choice out of a set, and the way to make a new one. This
   * menu is the only place a group is made: the list gets no button for it.
   */
  const projectGroupItems = (id: string): RailGroupMenuItem[] => {
    const actions = props.projectActions;
    const setGroup = actions?.setGroup;
    if (!setGroup || !actions?.createGroup) return [];
    const mine = groupOfProject(arrangement, id)?.id ?? null;
    return [
      {
        id: 'project-group-none',
        heading: t('projectGroups.menuHeading'),
        label: t('projectGroups.none'),
        can: true,
        checked: mine === null,
        run: () => setGroup(id, null),
      },
      ...arrangement.groups.map((g) => ({
        id: `project-group-${g.id}`,
        label: g.name,
        can: true,
        checked: mine === g.id,
        run: () => setGroup(id, g.id),
      })),
      {
        id: 'project-group-new',
        label: t('projectGroups.new'),
        can: true,
        run: () => {
          const card = Array.from(
            navRef.current?.querySelectorAll<HTMLElement>('[data-project-card]') ?? []
          ).find((el) => el.getAttribute('data-project-card') === id);
          const box = card?.getBoundingClientRect();
          setNamingProjectGroup({ projectId: id, x: (box?.left ?? 0) + 12, y: (box?.top ?? 0) + 26 });
        },
      },
    ];
  };
  /** the keyboard back on a group's heading, once what took it away has gone */
  const focusProjectGroup = (id: string): void => {
    const nav = navRef.current;
    nav?.ownerDocument.defaultView?.setTimeout(() => {
      Array.from(nav.querySelectorAll<HTMLElement>('[data-project-group-toggle]'))
        .find((el) => el.getAttribute('data-project-group-toggle') === id)
        ?.focus();
    }, 0);
  };
  /** a group heading's own menu: rename, colour, move, and remove (which keeps its projects) */
  const projectGroupMenuItems = (g: ProjectGroupRecord): RailGroupMenuItem[] => {
    const actions = props.projectActions;
    const palette = props.palette;
    return [
      {
        id: 'rename',
        label: t('projectGroups.rename'),
        can: !!actions?.renameGroup,
        run: () => setRenamingProjectGroup(g.id),
      },
      {
        id: 'recolor',
        label: t('projectGroups.recolor'),
        can: !!actions?.recolorGroup && palette.length > 0,
        run: () => {
          actions?.recolorGroup?.(g.id, palette[(palette.indexOf(g.color.toLowerCase()) + 1) % palette.length]);
          focusProjectGroup(g.id);
        },
      },
      ...projectMoveItems({ kind: 'projectGroup', id: g.id }).map((item, i) =>
        i === 0 ? { ...item, divider: true } : item
      ),
      {
        id: 'remove',
        divider: true,
        label: t('projectGroups.remove'),
        hint: t('projectGroups.removeHint'),
        can: !!actions?.removeGroup,
        run: () => actions?.removeGroup?.(g.id),
      },
    ];
  };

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
  const waitingCounts = useHeldCounts(props.sessions.map((s) => s.id));

  /**
   * The order this drag would leave `bucket` in and the line that shows it, or
   * `null` for a drop that would change nothing. One function for the dragover
   * and for the drop, and `planDrop` reads the line off the order, so the line
   * can never point somewhere the release does not land. `planReorder`
   * re-applies §5.8's pin sort, so a drop
   * aimed past a pinned session settles against it rather than displacing it —
   * and answers `null` when that leaves the row where it started. `null` is
   * what stops the insertion line being drawn, so the rail never offers a
   * gesture it is about to ignore.
   *
   * A REORDER IS WITHIN ONE BUCKET, full stop. A row belonging to another
   * group answers `null` here and the dragover bubbles to the group card, whose
   * membership drop is unchanged from E12-04 — so dragging across groups still
   * means exactly what it meant yesterday (join, at the end), and the two
   * gestures never have to arbitrate.
   */
  const planRowDrop = (
    bucket: string,
    rowId: string,
    edge: 'before' | 'after'
  ): ReturnType<typeof planDrop> => {
    const dragged = dragCard.current ?? getDraggedCard();
    if (!dragged) return null;
    // a worker session under its PM session is no place to land beside
    if (order.bucketOf.get(dragged) !== bucket || order.bucketOf.get(rowId) !== bucket) return null;
    const ids = order.buckets.get(bucket) ?? [];
    return planDrop(ids, dragged, { rowId, edge }, props.pinned, order.nesting.links, props.pms, order.nesting.carried);
  };

  /**
   * May the card currently under the pointer change its group membership (#687)?
   *
   * The menu's Move-to-group set is absent for a not-started row because every
   * entry would reach `store.setSessionGroup`'s `if (!s) return`. The DRAG is
   * the same command with no label on it, and leaving it enabled would let the
   * user watch a drop target light up and then do nothing — so it is refused
   * the way an auto-group is, by declining to `preventDefault` so the cursor
   * shows no-drop rather than by accepting and discarding.
   *
   * TRUE WHEN THE DRAGGED CARD IS UNKNOWN, which is the fail-open direction:
   * `dataTransfer.getData` is unreadable during `dragover` by design, so this
   * leans on the same two sources `planRowDrop` does, and a drag we cannot
   * identify must not be refused on a guess.
   */
  const draggedCanRegroup = (): boolean => {
    const dragged = dragCard.current ?? getDraggedCard();
    if (!dragged) return true;
    const s = props.sessions.find((x) => x.id === dragged);
    // a project member is placed by its project (#1637 review): a group drop
    // would change a `groupId` nobody can see, so it is refused like #687's
    return s?.status !== 'not-started' && !inProject(dragged);
  };

  /** which half of the row the pointer is in — above the middle means "land
   *  before this one", below it means "after" */
  const edgeAt = (el: HTMLElement, clientY: number): 'before' | 'after' => {
    const box = el.getBoundingClientRect();
    return clientY < box.top + box.height / 2 ? 'before' : 'after';
  };

  const now = Date.now();
  const sessionRow = (
    s: RailSession,
    bucket: string,
    pm: {
      fold?: PmFoldProps;
      /** folded: the sessions out of sight, whose marks this row carries, as a closed group's header does */
      hides?: readonly RailSession[];
      /** the row is its item's line (issue 2256) */
      line?: boolean;
      helpers: { open: boolean; controls: string; onToggle: () => void };
    }
  ): React.JSX.Element => (
    <SessionRow
      key={s.id}
      session={s}
      isPm={props.pms?.has(s.id)}
      {...(pm.fold ? { fold: pm.fold } : {})}
      {...(pm.hides
        ? {
            hides: {
              needing: pm.hides.filter((w) => props.needing.has(w.id)).map((w) => w.id),
              approval: approvalOf(waitingOnApproval(pm.hides, props.needing)),
              need: needOf(pm.hides),
            },
          }
        : {})}
      {...(order.underPm.has(s.id) ? { underPm: order.underPm.get(s.id)!.pm } : {})}
      {...(pm.line ? { line: true } : {})}
      helpers={pm.helpers}
      needsYou={props.needing.has(s.id)}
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
      // after a row with others under it is after all of them: their block's line
      dropEdge={dropAt?.rowId === s.id && !(dropAt.edge === 'after' && hasUnder(s.id)) ? dropAt.edge : undefined}
      onFocus={() => props.onFocus(s.id)}
      onClose={() => props.onClose(s.id)}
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
        // card is in flight has to have been told. The group card's
        // membership drop reads the payload at drop time and is unaffected.
        dragCard.current = s.id;
      }}
      onDragOver={(e) => {
        // a worktree in flight (issue 1869) is never a session, whatever
        // an earlier drag left in `dragCard`
        if (e.dataTransfer.types.includes(WORKTREE_DND_TYPE)) return;
        const edge = edgeAt(e.currentTarget, e.clientY);
        // no reorder to offer — let it bubble to the group card, whose
        // membership drop is what a cross-group drag has always meant
        const plan = planRowDrop(bucket, s.id, edge);
        if (!plan) return;
        e.preventDefault();
        e.stopPropagation();
        setDropAt(plan.line);
      }}
      onDrop={(e) => {
        if (e.dataTransfer.types.includes(WORKTREE_DND_TYPE)) return;
        const edge = edgeAt(e.currentTarget, e.clientY);
        const plan = planRowDrop(bucket, s.id, edge);
        setDropAt(null);
        dragCard.current = null;
        if (!plan) return; // never claimed it; the card below is welcome to it
        e.preventDefault();
        e.stopPropagation();
        setDropTarget(null);
        props.onReorder(bucket, plan.ids);
      }}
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
   * This is it: a bucket's pinned rows are lifted into ONE `position: sticky`
   * block, so scrolling slides the unpinned rows underneath them instead of
   * carrying them away.
   *
   * ── THE FOUR DECISIONS, and they are all vetoable by taste ───────────────
   *
   * 1. STICKY ROWS, NOT A PINNED SHELF. The other structural option was a
   *    "Pinned" section hoisted above the scroll region. `lib/groups`' own
   *    `railOrder` already rejected hoisting once, in writing, and the reasons
   *    still hold: it empties the count on the header the user deliberately
   *    filed the session under, it fights the stored group order, and rail
   *    order IS what Ctrl+1..9 counts against. Sticky moves NO session — the
   *    rows render in the same order, in the same bucket, from the same list.
   *
   * 2. STACKING: ONE BLOCK PER BUCKET, not one sticky row each. Two pins in one
   *    group park as a pair in their own order; they can never overlap each
   *    other, and no per-row offset has to be measured. That is affordable
   *    because `sortPinnedFirst` (through `railOrder`, and again through
   *    `planReorder`) makes a bucket's pins a contiguous PREFIX - proved in
   *    `lib/groups.test` and `lib/pinning.test`, not re-proved here. The prefix
   *    is taken with `slice` rather than `filter` so this code READS as leaning
   *    on that invariant instead of quietly re-deriving it; for every input the
   *    component can be handed the two are the same list.
   *
   * 3. THE GROUP HEADER IS NOT STICKY, so a stuck pin outlives its group's NAME.
   *    (They never overlap, note: the block's containing block is the body,
   *    which starts below the header, so the header has already scrolled off by
   *    the time the block sticks. The `zIndex` is for the frame in between.) A
   *    sticky header would need the pins offset by its measured height, and then
   *    two groups' worth of sticky furniture would compete for the top of a
   *    286px rail. The pin glyph is on the row, so a stuck row is still legible
   *    as "the one you pinned"; losing the group name while its header is off
   *    screen is the honest cost of not moving the session.
   *
   * 4. KEYBOARD: A ROW MAY NOT BE FOCUSED UNDERNEATH THE BLOCK. See
   *    `keepClearOfPins` below — the browser scrolls a focused row to the top
   *    edge of the scrollport, which is exactly where the stuck block is, so
   *    Tab would otherwise walk into rows nobody can see.
   *
   * ── THE LIMIT, stated rather than glossed ────────────────────────────────
   *
   * A sticky box cannot leave its containing block. With NO groups — the
   * default and commonest shape — the loose list IS the whole scroll content,
   * so a pinned session is visible at every scroll position, full stop. Inside
   * a GROUP card the guarantee is "while that card is on screen": scroll past
   * the whole group and its pins go with it. Getting past that means taking the
   * pin out of its group, which is decision 1 in reverse. Flagged on the PR.
   */
  const bucketRows = (
    members: readonly RailSession[],
    bucket: string,
    /** the opaque surface the block paints, so rows slide UNDER it, not through */
    surface: string
  ): React.JSX.Element[] => {
    // A row brings the sessions under it along (issues 2144, 2183), as one
    // block: they are not members of their own, so the pinned prefix is read
    // without them.
    const own = members.filter((m) => !order.parentOf.has(m.id));
    const cut = own.findIndex((m) => !props.pinned.has(m.id));
    const pins = cut === -1 ? own : own.slice(0, cut);
    const rest = cut === -1 ? [] : own.slice(cut);
    const row = (m: RailSession): React.JSX.Element => treeRow(m, bucket);
    const out = rest.map(row);
    if (pins.length === 0) return out;
    out.unshift(
      <div
        key="__pinned"
        data-pinned-block={bucket}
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
        {pins.map(row)}
      </div>
    );
    return out;
  };

  /**
   * One session, its helpers, and every row under it (issues 2183 and 2256).
   * One list holds the helpers' lines and the rows under it, so that one line
   * joins them; each has a fold of its own.
   */
  const treeRow = (m: RailSession, bucket: string, line = false): React.JSX.Element => {
    const isPm = !!props.pms?.has(m.id);
    const under = hasUnder(m.id);
    const folded = under && collapsed.has(foldKeyOf(m.id));
    const helped = !foldedIn(helpersKey(m.id), collapsed);
    const listId = `rail-under-${bodyKey(m.id)}`;
    const el = sessionRow(m, bucket, {
      line,
      helpers: { open: helped, controls: listId, onToggle: () => toggleCollapsed(helpersKey(m.id)) },
      ...(under
        ? { fold: { of: isPm ? 'pm' : 'session', folded, controls: listId, onToggle: () => toggleCollapsed(foldKeyOf(m.id)) } }
        : {}),
      ...(folded ? { hides: allUnder(m.id) } : {}),
    });
    if (!under && !helped) return el;
    const lineAfter = dropAt?.rowId === m.id && dropAt.edge === 'after';
    return (
      <div
        key={m.id}
        data-tree-block={m.id}
        data-pm-block={isPm ? m.id : undefined}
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
          data-pm-workers={isPm ? m.id : undefined}
          style={plain ? ({ '--lvl': Math.min((order.depthOf.get(m.id) ?? 0) + 1, MAX_RAIL_DEPTH) } as React.CSSProperties) : undefined}
        >
          {helped && <HelperRows cardId={m.id} sessionTitle={m.title} onOpen={openWorker} />}
          {folded || !under ? null : rowsUnder(m, bucket)}
        </div>
      </div>
    );
  };
  /** The rows under a session, or a PM's work: its items that are running, then what else it started. */
  const rowsUnder = (m: RailSession, bucket: string): React.JSX.Element[] => {
    const body = order.bodyOf.get(m.id);
    if (!body) return (order.childrenOf.get(m.id) ?? []).map((k) => treeRow(k, bucket));
    return [
      ...body.lines.map((l) => (l.lead ? treeRow(l.lead, bucket, true) : itemWithNone(m, l, bucket))),
      ...body.rest.map((k) => treeRow(k, bucket)),
    ];
  };
  /** An item with no worker session open: a line of its own, and what is left of its sessions under it. */
  const itemWithNone = (pm: RailSession, l: WorkOfItem<RailSession>, bucket: string): React.JSX.Element => {
    const el = <ItemLine key={l.key} pm={pm.id} itemKey={l.key} depth={1} />;
    if (l.under.length === 0) return el;
    return (
      <div key={l.key} data-tree-block={l.key} style={plain ? ({ '--lvl': 1 } as React.CSSProperties) : undefined}>
        {el}
        <div role="group" aria-label={t('rail.tree.under', { name: l.key.slice(l.key.indexOf('/') + 1) })} data-rail-children={l.key} data-tree-level={2}>
          {l.under.map((k) => treeRow(k, bucket))}
        </div>
      </div>
    );
  };

  /**
   * A group card. Three kinds share this shape, and telling them apart at a
   * glance is the point (Dan 2026-07-26 round 3: two of his four cards refused
   * drops and it "took a while to figure out" they were automatic):
   *
   *  - `group`      — yours. A colored DOT, because a group you named is a
   *                   label you applied, not a place on disk. Droppable,
   *                   renameable, recolorable (click the dot), deletable.
   *  - `auto`       — emergent, one per repo/folder (E12-05). A solid FOLDER
   *                   in the auto color, its own surface, and the word "auto",
   *                   because it literally IS a folder and its membership is
   *                   computed. **Refuses drops** — see onDragOver.
   *  - `ungrouped`  — the trailing bucket. No icon; it is an absence, not a
   *                   thing. Droppable, since dropping here means "ungroup".
   */
  const groupCard = (opts: {
    key: string;
    name: string;
    color: string;
    members: RailSession[];
    group?: RailGroup;
    kind: 'group' | 'auto' | 'ungrouped';
    title?: string;
    showEmpty?: boolean;
    /** an automatic group's folder key (#1603) */
    autoKey?: string;
  }): React.JSX.Element => {
    const isCollapsed = collapsed.has(opts.key);
    // WHAT IS INSIDE, BY STATE (#1351, #1196): "1 approval · 1 waiting", else
    // "2 working", else "calm" — the same words the strip's group box uses,
    // from the same function. It used to be "N need you" / "N finished" /
    // "calm", and a closed group said "calm" over a session that was working.
    const rollup = waitRollup(
      opts.members,
      (id) => props.needing.has(id) || (props.finished?.has(id) ?? false),
      (id) => sessionStore.hasHeldQuestion(id),
      waitDismissed,
      inBackground
    );
    const lead = rollupLead(rollup);
    const leadToken = lead === undefined ? undefined : lead === 'working' ? 'working' : ROLLUP_TOKEN[lead];
    // a CLOSED group is the only thing on screen for the sessions inside it, so
    // it wears the most urgent one's colour: an edge, and the summary washed.
    // An open one leaves that to its rows — two marks for one session is noise.
    const washHead = isCollapsed && lead !== undefined && lead !== 'working';
    // ...and, closed, the working mark and handle the strip's group box has
    // (#1179), so the six "working" looks paint this header too
    const workingHead = isCollapsed && lead === 'working';
    // #1202: a CLOSED group draws no rows, so its header is the only place the
    // approval cue can be. An open one leaves it to the rows: two things
    // pulsing for one request is noise.
    const approval = isCollapsed
      ? approvalOf(waitingOnApproval(opts.members, props.needing))
      : NO_APPROVAL;
    // #774 review: a COLLAPSED group renders no member rows at all, so the row
    // mark — "the one surface a card you cannot see still has" — is not in the
    // DOM either, and the header said "calm" over five unread messages. The
    // attention count already rolls up for exactly this reason; this is the
    // same rule for the same reason, and it is what lets the manual and the
    // sentence main tells a sending agent both stay true.
    const waitingHere = opts.members.reduce((n, m) => n + (waitingCounts.get(m.id) ?? 0), 0);
    // FOR A GROUP THAT IS CLOSED, the header is all there is (#1164). Its rows
    // are not drawn, so the dashed edge and the after-jump outline have
    // nothing to sit on — and the Collapsed strip and the lamps, which used
    // to show both whatever the group was doing, are gone. So the header
    // carries them: how many of its sessions are folded away, and an outline
    // when the last jump landed on one of them. The strip across the top
    // does exactly this on a group's box.
    const foldedHere = props.folded ? opts.members.filter((m) => props.folded!.has(m.id)).length : 0;
    const flashHere = props.urgency
      ? opts.members.some((m) => isLit(props.urgency!, m.id, now))
      : false;
    const g = opts.group;
    const isAuto = opts.kind === 'auto';
    // #1599: with group colours off, a group you made is drawn in the neutral
    // ink and its "working" look in the plain working colour. Its own colour
    // is untouched: this is drawing, not data.
    const color = drawnGroupColour(opts.kind, opts.color, groupColours);
    const workAccent = opts.kind === 'group' && !groupColours ? 'var(--status-working)' : opts.color;
    // Membership in an auto-group is DERIVED from the session's folder, so a
    // drop there either takes a same-folder session out of its group or turns
    // the auto-group into one you own (#1603). Which, if either, is asked of
    // the session in flight: `autoDrop` below. With no way to promote, it
    // refuses, as it always did.
    const droppable = !isAuto || !!props.onPromoteAutoGroup;
    const autoDrop = (cardId: string | null) =>
      cardId && isAuto && opts.autoKey !== undefined && !order.underPm.has(cardId)
        ? autoGroupDrop(
            props.sessions.find((s) => s.id === cardId),
            { key: opts.autoKey, memberIds: opts.members.map((m) => m.id) }
          )
        : 'none';
    // only a real group's color is user data needing the per-theme darkening;
    // the other two already use theme tokens
    const ink = opts.kind === 'group' ? 'rail-group-ink' : undefined;
    const isDropTarget = dropTarget === opts.key;
    const need = plain && isCollapsed ? needOf(opts.members) : undefined;
    // the disclosure's target (#197). `aria-controls` has to point at an
    // element that EXISTS, so the body below is always rendered and merely
    // `hidden` when collapsed — a dangling reference is worse than none.
    const bodyId = `rail-body-${bodyKey(opts.key)}`;
    return (
      <div
        key={opts.key}
        data-group-card={opts.key}
        data-group-kind={opts.kind}
        data-flash={flashHere ? 'true' : undefined}
        data-drop-target={isDropTarget ? 'true' : undefined}
        // THE WHOLE CARD is the drop target, not just the header (Dan: "I have
        // to drag it to the little folder icon when really I should just be
        // able to drag it right into the group window anywhere"). The header
        // needs no handler of its own — a drop there bubbles to here.
        onDragOver={(e) => {
          // A GROUP in flight (#1144) is a different gesture with a different
          // answer, and it is settled before anything about sessions is asked.
          if (e.dataTransfer.types.includes(GROUP_DND_TYPE)) {
            // over an auto-group, Ungrouped, or nowhere a move would change
            // anything: no line, and no `preventDefault`, so the cursor says no
            e.stopPropagation();
            const dragged = dragGroup.current;
            const edge = edgeAt(e.currentTarget, e.clientY);
            const move =
              g && dragged ? dropGroup(groupIds, dragged, g.id, edge === 'after') : null;
            if (!move) {
              setGroupDropAt(null);
              return;
            }
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            setGroupDropAt((prev) =>
              prev?.groupId === g!.id && prev.edge === edge ? prev : { groupId: g!.id, edge }
            );
            return;
          }
          // accept rail-row drags (our type) AND dockview tab drags
          // (published via drag-context — Dan's E12-04 eyeball find)
          if (!e.dataTransfer.types.includes(DND_TYPE) && !getDraggedCard()) return;
          // Reaching the CARD means no row claimed this position, so #559's
          // insertion line is stale — the pointer has left the rows for the
          // header or the padding, where a release means "join this group" and
          // not "land here". Two promises on screen at once is one too many.
          setDropAt(null);
          // `draggedCanRegroup` (#687) joins the auto-group rule here rather
          // than in `droppable`, because it is a fact about the card being
          // DRAGGED and `droppable` is computed at render, before any drag
          // exists. Same refusal, same reason: a target that lights up and then
          // does nothing is what wasted Dan's time the first time.
          if (
            !droppable ||
            !draggedCanRegroup() ||
            (isAuto && autoDrop(dragCard.current ?? getDraggedCard()) === 'none')
          ) {
            // Swallow it WITHOUT preventDefault: the browser only fires `drop`
            // where dragover was prevented, so this gives a real no-drop
            // cursor. stopPropagation matters just as much — the nav behind us
            // accepts drags (that is the ungroup target), and letting this
            // bubble would make a release over an auto-group silently ungroup
            // the session instead of refusing.
            e.stopPropagation();
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          setDropTarget(opts.key);
        }}
        onDragLeave={(e) => {
          // dragging between the card's own children fires dragleave on the
          // one being left — only a pointer that has actually left the CARD
          // should clear the highlight
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setDropTarget(null);
            setGroupDropAt((prev) => (prev?.groupId === g?.id ? null : prev));
          }
        }}
        onDrop={(e) => {
          e.stopPropagation(); // don't bubble to the nav's ungroup drop
          e.preventDefault(); // claim it from dockview's own drop targets
          if (e.dataTransfer.types.includes(GROUP_DND_TYPE)) {
            // recomputed from the live list, by the same function the line was
            // drawn from, so the line and the landing cannot disagree
            const dragged = dragGroup.current;
            const edge = edgeAt(e.currentTarget, e.clientY);
            dragGroup.current = null;
            setGroupDropAt(null);
            if (g && dragged) moveGroup(dropGroup(groupIds, dragged, g.id, edge === 'after'), false);
            return;
          }
          const cardId = e.dataTransfer.getData(DND_TYPE) || getDraggedCard();
          setDraggedCard(null);
          setDropTarget(null);
          if (!cardId || inProject(cardId)) return;
          if (isAuto) {
            const what = autoDrop(cardId);
            if (what === 'ungroup') props.onMoveToGroup(cardId, null);
            else if (what === 'promote')
              props.onPromoteAutoGroup?.(opts.name, opts.members.map((m) => m.id), cardId);
            return;
          }
          // dropping on Ungrouped means exactly that: no membership
          const to = g?.id ?? null;
          // a drop back into the group it already belongs to is a no-op, not a
          // round trip through IPC and a grid reshuffle
          const from = props.sessions.find((s) => s.id === cardId)?.groupId ?? null;
          if (from !== to) props.onMoveToGroup(cardId, to);
        }}
        data-collapsed={isCollapsed ? 'true' : undefined}
        style={{
          // the group's colour, for the group styles' frames and tints (#1556)
          ['--g' as string]: color,
          // the post-jump beat, on a group whose row for that session may not
          // be drawn: the focus accent, as on a row
          ...(flashHere && !plain ? { outline: '2px solid var(--status-working-ink)', outlineOffset: -2 } : {}),
          ...(classic
            ? {
                // an auto-group gets its own surface, not just its own icon — a
                // card you cannot drop into should not look like one you can
                background: isAuto ? 'var(--auto-surface)' : 'var(--rail-card)',
                // the same edge the grid's session groups get — one container
                // treatment across the app
                border: '1px solid var(--group-frame)',
                borderRadius: 8,
                marginBlockEnd: 9,
              }
            : {}),
          // for the group drop line below, which sits in the gap between cards
          position: 'relative',
          // NO `overflow: hidden` here, and that is load-bearing (#295):
          // `overflow` other than `visible` makes this box a scroll container,
          // and a `position: sticky` descendant is measured against its NEAREST
          // scroll container — so the clip that used to round the header's
          // corners would have pinned the pinned rows to a box that never
          // scrolls, i.e. to nothing. The header rounds its own two corners
          // instead (`.rail-head` below); no other child reaches an edge.
          // the other styles draw their own edges, and a lift under a card
          // that is not a box (the folder's tab beside empty space) would
          // outline nothing; the drop ring stays, in every style
          boxShadow: plain
            ? undefined
            : classic
            ? isDropTarget
              ? `0 0 0 2px ${color}, var(--group-lift)`
              : 'var(--group-lift)'
            : isDropTarget
              ? // a 1px gap first: against a frame in the same colour, a ring
                // touching it read as a slightly thicker frame
                `0 0 0 1px var(--rail-canvas), 0 0 0 3px ${color}`
              : undefined,
        }}
      >
        {g && groupDropAt?.groupId === g.id && (
          // WHERE THE DRAGGED GROUP WILL LAND (#1144): the same 2px line, in
          // the same ink, that #559 draws between rows — one way of saying
          // "here", one level up. In the gap above or below this card, not on
          // it, because a group goes BETWEEN groups.
          <span
            aria-hidden
            data-group-drop-line={groupDropAt.edge}
            style={{
              position: 'absolute',
              insetInline: 0,
              [groupDropAt.edge === 'before' ? 'insetBlockStart' : 'insetBlockEnd']: -6,
              blockSize: 2,
              borderRadius: 1,
              background: 'var(--status-working-ink)',
              pointerEvents: 'none',
            }}
          />
        )}
        <div
          className="rail-head"
          // #1202: on the HEADER, not the card. The header is all a closed
          // group shows, and an automatic group's header is opaque, so a cue
          // painted on the card behind it would not be seen at all.
          {...approvalAttrs(approval)}
          // #1351: what the closed group is washed for — the roll-up's lead,
          // which can be `crashed` as well as the three waiting states, so it
          // is not `data-wait-state` — and the "working" looks' handle (#1196),
          // both only while it is closed
          data-rollup-lead={washHead ? lead : undefined}
          data-session-status={workingHead ? 'working' : undefined}
          onClick={() => toggleCollapsed(opts.key)}
          title={
            approval.active
              ? approvalHint(t, approval)
              : (opts.title ?? (isCollapsed ? t('rail.expand') : t('rail.collapse')))
          }
          // ── reorder (#1144) ──────────────────────────────────────────────
          // Only a group you MADE, and only when there is somewhere to save
          // the order: an auto-group's place is derived from its folder, and
          // Ungrouped is always last. A collapsed group drags the same as an
          // open one — the header is the handle either way.
          data-group-head={g?.id}
          draggable={!!g && !!props.onMoveGroup && editingGroup !== g.id && props.groups.length > 1}
          onDragStart={(e) => {
            if (!g) return;
            // the header only: a ROW inside the card starts its own drag and
            // its event must not be relabelled as the group's on the way up
            if (e.target !== e.currentTarget && (e.target as HTMLElement).closest('.rail-row'))
              return;
            e.dataTransfer.setData(GROUP_DND_TYPE, g.id);
            e.dataTransfer.effectAllowed = 'move';
            dragGroup.current = g.id;
            // belt and braces: no session is in flight, whatever an earlier
            // drag that ended off-window left behind
            dragCard.current = null;
          }}
          onDragEnd={() => {
            dragGroup.current = null;
            setGroupDropAt(null);
          }}
          onContextMenu={(e) => {
            if (!g || !props.onMoveGroup) return;
            e.preventDefault();
            e.stopPropagation();
            setGroupMenu({ group: g, x: e.clientX, y: e.clientY });
          }}
          style={
            plain ? ({ '--g': color } as React.CSSProperties) : {
              // TWO LINES (#1455), not one flex row. In one row the name was the
              // only item that could shrink — the count, the roll-up, the
              // waiting chip, the folded-away pill and the three buttons are all
              // `flexShrink: 0` — so on a normal list width it went to "IT…" or
              // to nothing, and a group you cannot read is a group you cannot
              // find. Line 1 is caret | mark | NAME | buttons; line 2 is the
              // chips, in the name's column so they start under it whatever
              // leads the row (a dot, a folder, or — "No group" — nothing; the
              // empty mark column is 0 wide, which is why the spacing is
              // margins and not `columnGap`).
              display: 'grid',
              gridTemplateColumns: 'auto auto minmax(0, 1fr) auto',
              alignItems: 'center',
              rowGap: 4,
              ...(classic
                ? {
                    padding: '8px 9px 8px 10px',
                    background: isAuto ? 'var(--auto-head)' : tint(color, 7),
                    // what the card's `overflow: hidden` used to do for it
                    // (#295). 7px, not 8: the radius of the INSIDE of a 1px
                    // border.
                    borderStartStartRadius: 7,
                    borderStartEndRadius: 7,
                    // ...and when the group is COLLAPSED the body is
                    // display:none, so this strip is the card's bottom edge too
                    // and owes it the other two. Without them a collapsed card
                    // wears two square nubs over its own rounded corners.
                    borderEndStartRadius: isCollapsed ? 7 : 0,
                    borderEndEndRadius: isCollapsed ? 7 : 0,
                    borderBlockEnd: '1px solid var(--rail-divider)',
                  }
                : {}),
              // for the waiting edge below, and the looks' layers
              position: 'relative',
              // the group's own colour, for whichever "working" look is in force
              '--work-accent': workAccent,
              // --g feeds .rail-group-ink, which darkens the color per theme so
              // the name clears AA on the white card (see tokens.css)
              '--g': color,
            } as React.CSSProperties
          }
        >
          {need && <NeedMark kind={need} />}
          {!plain && washHead && leadToken && (
            // THE EDGE, in the most urgent state's colour, as a waiting row has
            // (#1351). Absolutely placed so the header does not move a pixel.
            <span
              aria-hidden
              data-rail-group-edge
              style={{
                position: 'absolute',
                insetInlineStart: 0,
                insetBlock: 3,
                inlineSize: 4,
                // logical corners: the edge is on the inline-start side, so
                // its rounded corners are the end ones, in either direction
                borderStartEndRadius: 2,
                borderEndEndRadius: 2,
                background: `var(--status-${leadToken})`,
              }}
            />
          )}
          <span
            aria-hidden
            data-rail-group-chevron
            style={{
              gridColumn: 1,
              gridRow: 1,
              marginInlineEnd: 7,
              fontSize: 8,
              color: 'var(--muted)',
              inlineSize: 8,
              flexShrink: 0,
              display: 'inline-block',
              transform: isCollapsed ? 'rotate(-90deg)' : 'rotate(0deg)',
              transition: 'transform 0.12s',
            }}
          >
            {t('rail.chevron')}
          </span>
          {opts.kind === 'group' && (
            // A group you made is a LABEL you applied, so it gets a dot, not a
            // folder — the folder is reserved for the cards that really are a
            // folder on disk. The dot is also the recolor target, so it is a
            // real button (#197) and not a span that only a mouse can reach.
            <button
              type="button"
              className="rail-dot"
              onClick={(e) => {
                // stopped FIRST, before the guard: a dot with nothing to cycle
                // must be inert, not a second way to collapse the group —
                // which is what a bubbled Enter on this button would be
                e.stopPropagation();
                if (!g || props.palette.length === 0) return;
                const i = props.palette.indexOf(g.color);
                props.onRecolorGroup(g.id, props.palette[(i + 1) % props.palette.length]);
              }}
              title={t('rail.recolorGroup')}
              aria-label={t('rail.recolorGroup')}
              style={{
                gridColumn: 2,
                gridRow: 1,
                marginInlineEnd: 7,
                inlineSize: 9,
                blockSize: 9,
                padding: 0,
                border: 'none',
                borderRadius: '50%',
                background: color,
                flexShrink: 0,
                cursor: 'pointer',
              }}
            />
          )}
          {isAuto && (
            // solid, in the auto color, at the same size a group's dot occupies
            // — "this one is a directory, and I made it, not you"
            <span
              data-rail-group-folder
              style={{
                gridColumn: 2,
                gridRow: 1,
                marginInlineEnd: 7,
                color: 'var(--auto-ink)',
                display: 'flex',
                alignItems: 'center',
                flexShrink: 0,
              }}
            >
              <FolderGlyph />
            </span>
          )}
          {g && editingGroup === g.id ? (
            <input
              autoFocus
              value={groupDraft}
              onClick={(e) => e.stopPropagation()}
              onChange={(e) => setGroupDraft(e.target.value)}
              onBlur={() => setEditingGroup(null)}
              /* A BLANK NAME IS NOT A RENAME (#311) — the same rule the session
                 field 380 lines above got in #294, in the same idiom, because
                 two sibling fields in one file drifting apart is how a user
                 learns the app is unpredictable.
                 The asymmetry with #294 is worth stating so nobody "fixes" it
                 twice: main's `groups:update` ALREADY refuses a blank and trims
                 (`cleanName`, group-ipc.ts), so unlike `sessions:renameCard`
                 there was never a path to a persisted `''`. What the unguarded
                 draft actually did was hand main a name it THREW on, and App's
                 `void bridge.groups.update(...).then(...)` has no catch — so an
                 erased group name produced an unhandled rejection and a field
                 that closed with no explanation. (#326 took the throw away too:
                 `groups:*` now answers `null` for a change it refuses. Both
                 halves stay — this one keeps the pointless round trip from
                 happening at all, and keeps the field's behaviour identical to
                 the session field above it.) This makes the FIELD
                 behave, in the idiom it already has for an edit that goes
                 nowhere: Escape and blur both end the edit and leave the name
                 that was there, and so does this. A rejection the user cannot
                 dismiss is a trap. Trimming here for the same reason main does
                 — surrounding whitespace is never what was meant, and it is
                 what makes "blank" one rule instead of two. */
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  const name = groupDraft.trim();
                  if (name) props.onRenameGroup(g.id, name);
                  setEditingGroup(null);
                }
                if (e.key === 'Escape') setEditingGroup(null);
              }}
              style={{
                gridColumn: 3,
                gridRow: 1,
                inlineSize: '100%',
                // #295. This field used to be one flex item among eight
                // (chevron, dot, count chip, AUTO badge, the calm/need line,
                // three buttons — every one of them `flexShrink: 0`), and a
                // flex item's automatic minimum size is its own intrinsic
                // width until this is set (CSS Sizing 3 5.2). Since #1455 it
                // is a grid item in the name's `minmax(0, 1fr)` column, whose
                // fixed 0 minimum makes this redundant but harmless. At ~150px
                // against ~70px of room it overflowed the header; the card's
                // `overflow: hidden` was hiding it, and that clip had to go so
                // the pinned block could stick. Same reason the card header's
                // name carried this pair until #905 took the name out of the
                // header - and it matters more here, because
                // `.rail-scroll` sets only `overflow-y`, which makes the x axis
                // `auto`: an overflowing header is a horizontal scrollbar on
                // the whole rail.
                minInlineSize: 0,
                background: 'var(--panel2)',
                color: 'var(--text)',
                border: '1px solid var(--control-edge)',
                borderRadius: 4,
                fontSize: 11.5,
                fontFamily: 'var(--font-ui)',
              }}
            />
          ) : (
            // The header's real control (#197): the NAME, not the chevron. The
            // chevron is 8px and stays decoration — its rotation is the same
            // fact `aria-expanded` carries, and a focus ring around it would be
            // a ring around nothing. Putting the disclosure on the name gives
            // the button its accessible name for free and moves no pixels.
            <button
              type="button"
              className={ink ? `rail-head-toggle ${ink}` : 'rail-head-toggle'}
              data-rail-group-toggle={opts.key}
              aria-expanded={!isCollapsed}
              aria-controls={bodyId}
              // …and what is waiting inside it (#774 review round 2). The chip
              // further along this header is a role-less span, which is
              // decoration to a screen reader exactly as the row marks are — so
              // without this, collapsing a group would take the count away from
              // a screen-reader user completely, on the one surface that exists
              // BECAUSE the rows are gone. `aria-label` replaces the button's
              // contents, so the name has to be carried too.
              aria-label={
                waitingHere > 0
                  ? t('rail.groupLabelWaiting', { name: opts.name, count: waitingHere })
                  : undefined
              }
              onClick={(e) => {
                // the header div toggles too (the whole strip is a mouse
                // target); without this a click here would toggle twice
                e.stopPropagation();
                toggleCollapsed(opts.key);
              }}
              onDoubleClick={(e) => {
                if (!g) return;
                e.stopPropagation();
                setEditingGroup(g.id);
                setGroupDraft(g.name);
              }}
              // The same menu from the keyboard (#1144), where a right-click
              // opens it: the Menu key and Shift+F10, which is what the session
              // rows answer to. Opened at the button, since there is no pointer.
              onKeyDown={(e) => {
                if (!g || !props.onMoveGroup) return;
                if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return;
                e.preventDefault();
                e.stopPropagation();
                const box = e.currentTarget.getBoundingClientRect();
                setGroupMenu({ group: g, x: box.left, y: box.bottom });
              }}
              // the FULL name (#1455): it has its line to itself now, but a long
              // enough name still ends in an ellipsis, and this is where the
              // rest of it is. A held approval's hint (#1202) comes with it: the
              // name is most of what a closed header is, and a tooltip that
              // only shows over its empty end is one nobody finds.
              title={
                approval.active
                  ? `${opts.name}\n${approvalHint(t, approval)}`
                  : g
                    ? t('rail.renameGroup', { name: opts.name })
                    : opts.title
                      ? `${opts.name}\n${opts.title}`
                      : opts.name
              }
              style={plain ? undefined : {
                gridColumn: 3,
                gridRow: 1,
                // its own width, not the column's: a click on the empty end of
                // line 1 lands on the header, which toggles just the same
                justifySelf: 'start',
                maxInlineSize: '100%',
                minInlineSize: 0,
                fontSize: 11.5,
                fontWeight: 600,
                fontFamily: 'var(--font-ui)',
                color: ink ? undefined : color,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                background: 'transparent',
                border: 'none',
                padding: 0,
                margin: 0,
                textAlign: 'start',
                cursor: 'pointer',
              }}
            >
              {opts.name}
            </button>
          )}
          {/* Line 2 (#1455): what the group holds and how it is doing, under
              the name. It may wrap at a very narrow list rather than push the
              header wider than the rail; it never takes the name's room.
              With no boxes it is at the end of line 1, after a thin rule, and
              goes under the name as soon as the two do not fit. */}
          {plain && <i aria-hidden data-look-rule />}
          <span
            data-rail-group-line="chips"
            style={plain ? undefined : {
              gridColumn: '3 / 5',
              gridRow: 2,
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 5,
              minInlineSize: 0,
            }}
          >
            {opts.members.length > 0 && (
              <span
                className={ink}
                data-rail-group-count
                style={plain ? undefined : {
                  fontFamily: 'var(--font-mono)',
                  fontWeight: 600,
                  fontSize: 9,
                  color: ink ? undefined : color,
                  background: tint(color, 12),
                  borderRadius: 4,
                  padding: '1px 5px',
                  flexShrink: 0,
                }}
              >
                {opts.members.length}
              </span>
            )}
            {isAuto && (
              // the word, so nothing is left to infer from styling alone
              <span
                title={t('rail.autoGroupHint')}
                data-rail-group-auto
                style={plain ? undefined : {
                  fontFamily: 'var(--font-mono)',
                  fontSize: 8.5,
                  letterSpacing: 0.5,
                  textTransform: 'uppercase',
                  color: 'var(--auto-ink)',
                  border: '1px solid var(--auto-ink)',
                  borderRadius: 3,
                  padding: '0 3px',
                  flexShrink: 0,
                }}
              >
                {t('rail.autoBadge')}
              </span>
            )}
            {workingHead && (
              // the spinner (or, in look 6, the bars) a working session has, for
              // a closed group with one inside — the strip's group box's own mark
              <span aria-hidden style={{ display: 'flex', flexShrink: 0 }}>
                <StatusMark status="working" needsYou={false} />
              </span>
            )}
            <span
              data-rail-group-summary={opts.key}
              // its own opaque wash, in the state's ink: a group style that
              // recolours the header's words must leave this one alone (#1556)
              data-washed={washHead && leadToken ? 'true' : undefined}
              style={plain ? { color: leadToken ? `var(--status-${leadToken}-ink)` : undefined, fontWeight: lead ? 700 : undefined } : {
                fontFamily: 'var(--font-ui)',
                fontWeight: lead && lead !== 'working' ? 700 : 600,
                fontSize: 9,
                whiteSpace: 'nowrap',
                // the most urgent state's INK (#1351), the working ink while
                // something runs, quiet when the group is calm
                color: leadToken ? `var(--status-${leadToken}-ink)` : 'var(--muted)',
                // closed and waiting: the summary is washed in that colour, the
                // mockup's count chip — the header's own fill stays the group's,
                // which is what its name is measured against. OPAQUE, over the
                // card: on an automatic group's darker header a see-through wash
                // took the words under AA (tokens.drift measured 4.07:1)
                ...(washHead && leadToken
                  ? {
                      background: `color-mix(in srgb, var(--status-${leadToken}) ${WAIT_WASH}%, var(--rail-card))`,
                      borderRadius: 7,
                      paddingInline: 5,
                      paddingBlock: 1,
                    }
                  : {}),
              }}
            >
              {rollupWords(t, rollup)}
            </span>
            {/* …and what siblings have left inside it (#774 review). AFTER the
                need summary and in its own chip rather than folded into that
                text: "two of these want you" and "somebody left you a note in
                here" are different claims, and the first must not be diluted by
                the second. Shown collapsed or not — the count is about the group
                either way, and when it is open the rows carry their own marks. */}
            {waitingHere > 0 && (
              <span
                data-rail-group-waiting={opts.key}
                // its OWN hint, not the row's: the row's says "open it to read
                // and send", and on a heading "it" points at nothing — there are
                // N sessions in there.
                title={t('rail.groupWaitingHint', { count: waitingHere })}
                style={{
                  fontFamily: 'var(--font-ui)',
                  fontWeight: 700,
                  fontSize: 9,
                  lineHeight: 1,
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                  paddingInline: 4,
                  paddingBlock: 2,
                  borderRadius: 7,
                  color: 'var(--status-working-ink)',
                  // OPAQUE, over the card (#1556): see-through, it took on
                  // whatever header it sat on, and measured 4.40:1 on
                  // Classic's tint and 4.10:1 on the folder tab. Over the card
                  // it clears 4.5:1 in every theme (tokens.drift.test.ts)
                  background: 'color-mix(in srgb, var(--status-working) 14%, var(--rail-card))',
                }}
              >
                {t('rail.waitingChip', { count: waitingHere })}
              </span>
            )}
            {foldedHere > 0 && (
              <span
                data-rail-group-folded={opts.key}
                title={t('rail.groupFoldedHint', { count: foldedHere })}
                style={plain ? undefined : {
                  fontFamily: 'var(--font-ui)',
                  fontSize: 9,
                  lineHeight: 1,
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                  paddingInline: 4,
                  paddingBlock: 2,
                  borderRadius: 7,
                  color: 'var(--muted)',
                  border: '1px dashed var(--group-frame)',
                }}
              >
                {t('rail.groupFolded', { count: foldedHere })}
              </span>
            )}
          </span>
          {isAuto && opts.autoKey !== undefined && props.onOpenInFolder && (
            // an automatic group's ⊕ (#1603): the same place and look as a
            // made group's, with no ✕ beside it (there is nothing to delete)
            <span
              data-rail-group-buttons
              style={plain ? undefined : {
                gridColumn: 4,
                gridRow: 1,
                display: 'flex',
                flexShrink: 0,
                alignItems: 'center',
                marginInlineStart: 7,
              }}
            >
              <button
                className="rail-x"
                data-rail-open-in-folder
                onClick={(e) => {
                  e.stopPropagation();
                  // a member's REAL folder, not the key: the key is the repo
                  // root, lower-cased, and may not be where the sessions work
                  const folder = opts.members.find((m) => m.folder)?.folder;
                  if (folder) props.onOpenInFolder?.(folder);
                }}
                title={t('rail.openInFolder')}
                aria-label={t('rail.openInFolder')}
                style={{ fontSize: 10 }}
              >
                {t('rail.openInGroupIcon')}
              </button>
            </span>
          )}
          {g && (
            // line 1's right end (#1455): last in the DOM, so last in tab
            // order as before, but placed beside the name
            <span
              data-rail-group-buttons
              style={plain ? undefined : {
                gridColumn: 4,
                gridRow: 1,
                display: 'flex',
                gap: 2,
                flexShrink: 0,
                alignItems: 'center',
                marginInlineStart: 7,
              }}
            >
              <button
                className="rail-x"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onOpenInGroup(g.id);
                }}
                title={t('rail.openInGroup')}
                style={{ fontSize: 10 }}
              >
                {t('rail.openInGroupIcon')}
              </button>
              <button
                className="rail-x"
                onClick={(e) => {
                  e.stopPropagation();
                  props.onDeleteGroup(g.id);
                }}
                title={t('rail.deleteGroup')}
                style={{ fontSize: 10 }}
              >
                {t('rail.deleteGroupIcon')}
              </button>
            </span>
          )}
        </div>
        {/* Always in the DOM so the header's `aria-controls` always resolves;
            `hidden` (display:none) when collapsed, so nothing is rendered,
            measured or focusable — the members themselves are still skipped. */}
        <div
          id={bodyId}
          data-rail-body
          hidden={isCollapsed}
          // Classic's padding inline; every other style sets it in CSS (#1556),
          // where an inline value would beat the style's own indent
          style={classic ? { padding: 5 } : undefined}
        >
          {isCollapsed ? null : opts.members.length === 0 && opts.showEmpty ? (
            <div style={{ color: 'var(--muted)', fontSize: 10, padding: '4px 8px' }}>
              {t('rail.groupEmpty')}
            </div>
          ) : (
            bucketRows(
              opts.members,
              opts.key,
              // every other style paints the body itself and names its surface
              // `--rail-surface`, so the pinned block matches it (#295)
              // (the fallback: a style that forgot to name one still paints
              // an opaque block, never rows sliding visibly under the pins)
              classic
                ? isAuto
                  ? 'var(--auto-surface)'
                  : 'var(--rail-card)'
                : 'var(--rail-surface, var(--rail-card))'
            )
          )}
        </div>
      </div>
    );
  };

  const totalNeed = needCount(listed, props.needing);
  const totalFinished = props.finished ? finishedCount(listed, props.finished) : 0;
  // The Ungrouped bucket only earns a header when there is a group to
  // distinguish it FROM — on a fresh workspace it would be pure chrome.
  const hasOtherCards = props.groups.length > 0 || order.autoGroups.length > 0;
  // ── what can fold, by kind (issue 1725) ──────────────────────────────────
  // Only what is DRAWN, and "is there anything to do" is asked of the same
  // lists the actions fold, so an item is dimmed exactly when choosing it
  // would change no fold. (What is inside a folded card counts: folding it
  // shows the next time the card is opened.)
  const drawnProjects = props.projectActions
    ? order.projects.filter((op) => props.projects?.some((p) => p.id === op.id))
    : [];
  // a project group's fold is one more thing "the projects" fold to (#1801):
  // with no groups this is the cards' keys alone, as before
  const projectKeys = [
    ...arrangement.groups.map((g) => projectGroupFoldKey(g.id)),
    ...drawnProjects.map((op) => projectFoldKey(op.id)),
  ];
  const worktreeKeys = drawnProjects.filter((op) => op.worktrees.length > 0).map((op) => worktreesKey(op.id));
  // every group card with a header: yours, the automatic ones, and "No group"
  // when it has one (with nothing else in the list it is headerless)
  const groupKeys = [
    ...props.groups.map((g) => g.id),
    ...order.autoGroups.map((ag) => `auto:${ag.key}`),
    ...(order.loose.length > 0 && hasOtherCards ? ['ungrouped'] : []),
  ];
  // ...and every session with sessions under it to fold away (issues 2144, 2183)
  const treeKeys = [...new Set([...order.childrenOf.keys(), ...order.bodyOf.keys()])]
    .filter((id) => !projectOfPm.has(id) && hasUnder(id))
    .map(foldKeyOf);
  const everyKey = [...projectKeys, ...worktreeKeys, ...groupKeys, ...treeKeys];
  // The heading counts PROJECTS (#1801 review): one is out of sight when its
  // own card is folded or the group it is in is. With no groups that is the
  // cards' own folds, as before.
  const projectHidden = drawnProjects.map((op) => {
    const g = groupOfProject(arrangement, op.id);
    return collapsed.has(projectFoldKey(op.id)) || (!!g && collapsed.has(projectGroupFoldKey(g.id)));
  });
  const projectsFolded = projectHidden.filter(Boolean).length;
  const projectsFold: FoldState =
    projectHidden.length === 0
      ? 'none'
      : projectsFolded === 0
        ? 'open'
        : projectsFolded === projectHidden.length
          ? 'folded'
          : 'mixed';
  /** how many sessions of the user's own the heading counts; the ones under them are theirs. None without a projects block to tell it from. */
  const plainCount =
    drawnProjects.length === 0
      ? 0
      : [...order.groups, ...order.autoGroups, { members: order.loose }].reduce(
          (n, g) => n + g.members.filter((m) => !order.parentOf.has(m.id)).length,
          0
        );
  /**
   * The sessions at work in one of a project's worktrees, listed or not: one
   * whose item is over is still open there. Not the project's PM: it is always
   * in the main folder, and its row is the project's.
   */
  const sessionsIn = (project: RailProject, folder: string): RailSession[] =>
    props.sessions.filter(
      (s) =>
        s.id !== project.pm &&
        s.repoKey === pathKey(project.commonDir) &&
        pathKey(worktreeOfSession(s, project.worktrees) ?? '') === pathKey(folder)
    );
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
        id: 'fold-groups',
        label: t('rail.foldGroups'),
        can: canFold(groupKeys, collapsed, true),
        run: run(groupKeys, true),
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
   * It gates the two row actions whose main-side handlers are `if (prior)` /
   * `if (!s) return` — Rename and Move to group. Everything else in this menu
   * is renderer state and works: Pin, Close, the reorder pair, and both policy
   * submenus. The row's other two doors to the same two commands are gated at
   * their own handlers: the double-click rename, and the drag
   * (`draggedCanRegroup`).
   *
   * `of` IS THE SNAPSHOT taken when the menu opened, so a card that
   * starts while the menu stands open keeps the gating until it is reopened.
   * Deliberate and not worth a live read: the whole menu is that snapshot —
   * `from` a few lines down is the one value that re-reads `props.sessions`,
   * because a membership tick pointing at the wrong group is wrong ON SCREEN,
   * where this is at worst one dimmed item on a card that just came alive.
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
      groupId: live ? live.groupId : of.groupId,
      // what is copied is what main says NOW (#1694), like the group
      conversation: live ? live.conversation : of.conversation,
      // ...and the AI it is on NOW, which a switch can have changed
      providerId: live ? live.providerId : of.providerId,
    };
    return sessionMenuItems(
      {
        session,
        groups: props.groups,
        pinned: props.pinned.has(of.id),
        inProject: inProject(of.id),
        // ...or a "waiting" to dismiss: the same action since #1413
        finished:
          (props.finished?.has(of.id) ?? false) ||
          sessionStore.canDismissWait(of.id),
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
          close(false);
          props.onClose(of.id);
        },
        seen: () => {
          const id = of.id;
          close(true);
          dismissWaiting(id);
        },
        move: (gid, here) => {
          if (here) {
            // already there: close, and give the row its focus back
            close(true);
            return;
          }
          const label = gid ? (props.groups.find((g) => g.id === gid)?.name ?? '') : '';
          pendingMove.current = {
            cardId: of.id,
            to: gid,
            destKey: gid ?? 'ungrouped',
            said: gid
              ? t('rail.movedTo', { title: of.title, group: label })
              : t('rail.movedOut', { title: of.title }),
          };
          // Restore focus NOW as well as when it lands: this puts the
          // keyboard on the row it is about to move rather than on
          // <body> for the length of the round trip — and if the move
          // never lands, that is still where it should be.
          close(true);
          props.onMoveToGroup(of.id, gid);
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
      data-group-style={plain ? undefined : groupStyle}
      data-group-colours={groupColours ? 'on' : 'off'}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(DND_TYPE) && !getDraggedCard()) return;
        // the same staleness the group card clears, for a list or a project's
        // card with no group card between a row and this. Before the refusal
        // below: a place that takes no drop shows no line either
        setDropAt(null);
        // the ungroup target, and therefore the same command as the group
        // cards' (#687) — `setSessionGroup(card, null)` is still a write main
        // declines for a card it has no record of
        if (!draggedCanRegroup()) return;
        e.preventDefault();
      }}
      onDragLeave={(e) => {
        // out of the list altogether, where letting go moves no row in it
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropAt(null);
      }}
      onDrop={(e) => {
        // a drop on the rail background (not a group header) ungroups
        e.preventDefault();
        const cardId = e.dataTransfer.getData(DND_TYPE) || getDraggedCard();
        setDraggedCard(null);
        if (!cardId || inProject(cardId)) return;
        // a session that is already in no group has nowhere to be moved out of
        // (#582): the group card's own drop has always had this guard, and
        // without it this one paid a round trip to main and a reshuffle of
        // the workspace for nothing
        const from = props.sessions.find((s) => s.id === cardId)?.groupId ?? null;
        if (from !== null) props.onMoveToGroup(cardId, null);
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
          the first, the "+" buttons on the second. On one line the three "+"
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
            className="rail-add-group"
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
        {/* Project, session, group: Dan's order (issue 2193), and the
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
              className="rail-add-group"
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
              className="rail-add-group"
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
          <button
            className="rail-add-group"
            onClick={() => props.onCreateGroup(t('rail.newGroup'))}
            title={t('rail.addGroupHint')}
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
            {t('rail.addGroup')}
          </button>
        </div>
      </div>

      {/* over the part that scrolls: what waits is in view wherever the list stands */}
      <div className="rail-waits">
        <NeedsYou />
        <AwaitingPrs known={props.projectPrs} onOpen={props.projectActions?.openPullRequest} />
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
              aria-controls={[
                ...arrangement.groups
                  .filter((g) => !collapsed.has(projectGroupFoldKey(g.id)))
                  .map((g) => `project-group-body-${g.id}`),
                ...drawnProjects
                  .filter((op) => {
                    const g = groupOfProject(arrangement, op.id);
                    return !g || !collapsed.has(projectGroupFoldKey(g.id));
                  })
                  .map((op) => `project-body-${op.id}`),
              ].join(' ')}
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
                  {t('projects.sectionMixed', { folded: projectsFolded, count: projectHidden.length })}
                </span>
              )}
            </button>
          </div>
        )}
        {props.projectActions &&
          arrangement.top.map((ref) => {
            const actions = props.projectActions!;
            const cardOf = (id: string): React.JSX.Element | null => {
            const op = drawnProjects.find((x) => x.id === id);
            const project = props.projects?.find((p) => p.id === id);
            if (!op || !project) return null;
            const key = projectFoldKey(op.id);
            const folded = collapsed.has(key);
            const treesKey = worktreesKey(op.id);
            const pm = op.pm;
            const under = op.members.slice(1);
            /** a fold inside the card, reached from its row: the card opens with it */
            const toggleInside = (k: string): void => {
              if (!folded) return toggleCollapsed(k);
              toggleCollapsed(key);
              foldMany([k], false);
            };
            const helped = !!pm && !foldedIn(helpersKey(pm.id), collapsed);
            return (
              <ProjectCard
                key={key}
                project={project}
                {...(pm
                  ? {
                      pm: {
                        session: pm,
                        needsYou: props.needing.has(pm.id),
                        finished: props.finished?.has(pm.id) ?? false,
                        selected: pm.id === props.selectedId,
                        pinned: props.pinned.has(pm.id),
                        waiting: [pm, ...(folded ? under : [])].reduce((n, m) => n + (waitingCounts.get(m.id) ?? 0), 0),
                        flash: props.urgency ? [pm, ...(folded ? under : [])].some((m) => isLit(props.urgency!, m.id, now)) : false,
                        away: props.folded?.has(pm.id) ?? false,
                        ...(folded
                          ? {
                              hides: {
                                needing: under.filter((m) => props.needing.has(m.id)).length,
                                approval: approvalOf(waitingOnApproval(under, props.needing)),
                                need: needOf(under),
                              },
                            }
                          : {}),
                        helpers: { open: helped && !folded, onToggle: () => toggleInside(helpersKey(pm.id)) },
                        onOpen: () => props.onFocus(pm.id),
                        onRename: (title: string) => props.onRename(pm.id, title),
                        // the menu closes itself, and the row it was opened on stays where it is
                        menuItems: (rename: () => void) => itemsOf(pm, () => undefined, rename),
                      },
                    }
                  : {})}
                rows={
                  pm && !folded && (hasUnder(pm.id) || helped) ? (
                    <>
                      {helped && <HelperRows cardId={pm.id} sessionTitle={project.name} onOpen={openWorker} />}
                      {rowsUnder(pm, '')}
                    </>
                  ) : undefined
                }
                collapsed={folded}
                onToggle={() => toggleCollapsed(key)}
                worktrees={op.worktrees}
                worktreesOpen={!folded && !foldedIn(treesKey, collapsed)}
                onToggleWorktrees={() => toggleInside(treesKey)}
                sessionsIn={(folder) => sessionsIn(project, folder)}
                sessionOf={sessionOf}
                onGoToSession={props.onFocus}
                palette={props.palette}
                onNewSessionIn={actions.newSessionIn}
                onRename={(name) => actions.rename(op.id, name)}
                onRecolor={(color) => actions.recolor(op.id, color)}
                onSetHidden={(h) => actions.setHidden(op.id, h)}
                onRemove={() => actions.remove(op.id)}
                {...(actions.setWorktreeOrder
                  ? { onMoveWorktrees: (order: string[]) => actions.setWorktreeOrder?.(op.id, order) }
                  : {})}
                moveItems={projectMoveItems({ kind: 'project', id: op.id })}
                groupItems={projectGroupItems(op.id)}
                {...(canMoveProjects ? { reorder: projectReorder(op.id) } : {})}
                {...(actions.newWorktree ? { onNewWorktree: () => actions.newWorktree?.(op.id) } : {})}
                {...(actions.cleanupWorktrees ? { onCleanupWorktrees: () => actions.cleanupWorktrees?.(op.id) } : {})}
                {...(actions.settings ? { onSettings: () => actions.settings?.(op.id) } : {})}
                {...(actions.openInEditor
                  ? { onOpenInEditor: (folder: string) => actions.openInEditor?.(op.id, folder) }
                  : {})}
                {...(actions.startJob ? { onStartJob: actions.startJob } : {})}
                {...(actions.dismissJob ? { onDismissJob: actions.dismissJob } : {})}
                {...(actions.discardJob ? { onDiscardJob: actions.discardJob } : {})}
                stats={props.projectStats?.get(op.id) ?? null}
                {...(props.removingWorktrees ? { removing: props.removingWorktrees } : {})}
                pullRequests={props.projectPrs?.get(op.id) ?? null}
                {...(actions.openPullRequest ? { onOpenPullRequest: actions.openPullRequest } : {})}
                {...(actions.updateWorktree
                  ? { onUpdateWorktree: (folder: string) => actions.updateWorktree?.(op.id, folder) }
                  : {})}
                {...(actions.openPr ? { onOpenPr: (folder: string) => actions.openPr?.(op.id, folder) } : {})}
                {...(actions.mergeLocal
                  ? { onMergeLocal: (folder: string) => actions.mergeLocal?.(op.id, folder) }
                  : {})}
                {...(actions.removeWorktree
                  ? { onRemoveWorktree: (folder: string) => actions.removeWorktree?.(op.id, folder) }
                  : {})}
              />
            );
            };
            if (ref.kind === 'project') return cardOf(ref.id);
            // ── a project group (#1801): a heading, its cards, a closing mark ──
            const g = arrangement.groups.find((x) => x.id === ref.id);
            if (!g) return null;
            const foldKey = projectGroupFoldKey(g.id);
            const folded = collapsed.has(foldKey);
            const memberOps = g.projectIds.flatMap((pid) => {
              const op = drawnProjects.find((x) => x.id === pid);
              return op ? [op] : [];
            });
            const sessionsOf = (op: (typeof memberOps)[number]): RailSession[] => op.members;
            const members = memberOps.flatMap(sessionsOf);
            const colour = drawnGroupColour('group', g.color, groupColours);
            const headAt = dropAtOf('groupHeader', g.id);
            const bodyId = `project-group-body-${g.id}`;
            return (
              <React.Fragment key={foldKey}>
                <ProjectGroupHeader
                  groupId={g.id}
                  name={g.name}
                  color={colour}
                  look={projectGroupLook}
                  collapsed={folded}
                  onToggle={() => toggleCollapsed(foldKey)}
                  projects={memberOps.length}
                  projectIds={memberOps.map((op) => op.id)}
                  sessions={members.length}
                  need={members.filter((m) => props.needing.has(m.id)).length}
                  approval={approvalOf(waitingOnApproval(members, props.needing))}
                  hint={memberOps
                    .map((op) =>
                      t('projectGroups.hintLine', {
                        name: projectNameOf({ kind: 'project', id: op.id }),
                        sessions: sessionsOf(op).length,
                      })
                    )
                    .join('\n')}
                  controls={bodyId}
                  onMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const box = e.currentTarget.getBoundingClientRect();
                    // a keyboard-opened menu carries no pointer: anchor to the control
                    const kb = e.clientX === 0 && e.clientY === 0;
                    setProjectGroupMenu({ id: g.id, x: kb ? box.left : e.clientX, y: kb ? box.bottom : e.clientY });
                  }}
                  editing={renamingProjectGroup === g.id}
                  onEditEnd={(byKey) => {
                    setRenamingProjectGroup(null);
                    // Enter or Escape: the keyboard stays with the heading. A
                    // click away took it somewhere on purpose.
                    if (byKey) focusProjectGroup(g.id);
                  }}
                  {...(actions.renameGroup
                    ? {
                        onRename: (name: string) => actions.renameGroup?.(g.id, name),
                        onStartRename: () => setRenamingProjectGroup(g.id),
                      }
                    : {})}
                  drop={
                    headAt && headAt.on === 'groupHeader'
                      ? dragProject.current?.kind === 'project' && headAt.edge === 'after'
                        ? 'into'
                        : headAt.edge
                      : null
                  }
                  {...(canMoveProjects
                    ? {
                        drag: {
                          ...projectDragStart({ kind: 'projectGroup', id: g.id }),
                          ...projectDropZone('groupHeader', g.id),
                        },
                      }
                    : {})}
                />
                {!folded && (
                  <div id={bodyId} data-project-group-body={g.id}>
                    {g.projectIds.map(cardOf)}
                    <ProjectGroupClose
                      groupId={g.id}
                      color={colour}
                      look={projectGroupLook}
                      drop={dropAtOf('groupEnd', g.id) !== null}
                      {...(canMoveProjects ? projectDropZone('groupEnd', g.id) : {})}
                    />
                  </div>
                )}
              </React.Fragment>
            );
          })}
        {plainCount > 0 && (
          // under the projects (issue 2256): every session the user started
          // themselves, whichever folder it is in
          <div data-plain-heading role="heading" aria-level={2}>{t('rail.plainHeading', { count: plainCount })}</div>
        )}
        {props.groups.map((g) =>
          groupCard({
            key: g.id,
            name: g.name,
            color: g.color,
            members: grouped.get(g.id) ?? [],
            group: g,
            kind: 'group',
            showEmpty: true,
          })
        )}
        {order.autoGroups.map((ag) =>
          groupCard({
            key: `auto:${ag.key}`,
            // the folder's own name is what makes an emergent group legible
            name: autoGroupName(ag.key),
            color: 'var(--auto-ink)',
            members: ag.members,
            kind: 'auto',
            title: t('rail.autoGroupHint'),
            autoKey: ag.key,
          })
        )}
        {order.loose.length > 0 &&
          (hasOtherCards
            ? groupCard({
                key: 'ungrouped',
                name: t('rail.ungrouped'),
                color: 'var(--muted)',
                members: order.loose,
                kind: 'ungrouped',
              })
            : // no groups at all: the sessions ARE the list, so skip the header.
              // The same box in every group style (#1556): with no groups there
              // is nothing for a style to tell apart.
              (
                <div
                  key="ungrouped"
                  data-rail-body
                  data-rail-loose
                  style={plain ? undefined : {
                    background: 'var(--rail-card)',
                    border: '1px solid var(--group-frame)',
                    borderRadius: 8,
                    boxShadow: 'var(--group-lift)',
                    padding: 5,
                  }}
                >
                  {/* the headerless shape, and the one where #295's guarantee
                      is unconditional: this box IS the scroll content, so a
                      sticky pin inside it is on screen at every scroll
                      position, not only while some card is */}
                  {bucketRows(order.loose, LOOSE_BUCKET, plain ? 'var(--rail-canvas)' : 'var(--rail-card)')}
                </div>
              ))}
        {props.groups.length === 0 && props.sessions.length === 0 && order.projects.length === 0 && (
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

      {/* A move made from the keyboard is otherwise SILENT: the row simply
          appears under a different card, which is a fact carried entirely by
          the screen. Rendered unconditionally and empty, so the region exists
          before its words do — one that is inserted already holding its text is
          announced by almost nothing (#222, #168; the same trick, same reason).
          Polite by definition, which is right: the user asked for this. */}
      <div role="status" style={srOnly}>
        {moveSaid}
      </div>

      {projectGroupMenu &&
        (() => {
          const g = arrangement.groups.find((x) => x.id === projectGroupMenu.id);
          const back = (): void =>
            Array.from(navRef.current?.querySelectorAll<HTMLElement>('[data-project-group-toggle]') ?? [])
              .find((el) => el.getAttribute('data-project-group-toggle') === projectGroupMenu.id)
              ?.focus();
          return g ? (
            <RailGroupMenu
              x={projectGroupMenu.x}
              y={projectGroupMenu.y}
              label={t('projectGroups.menuLabel', { name: g.name })}
              testId="project-group-menu"
              items={projectGroupMenuItems(g)}
              onClose={(restoreFocus) => {
                setProjectGroupMenu(null);
                if (restoreFocus) back();
              }}
            />
          ) : null;
        })()}
      {namingProjectGroup && (
        <ProjectGroupNamePrompt
          x={namingProjectGroup.x}
          y={namingProjectGroup.y}
          onDone={(name) => {
            const { projectId } = namingProjectGroup;
            setNamingProjectGroup(null);
            if (name) props.projectActions?.createGroup?.(name, projectId);
          }}
        />
      )}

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

      {groupMenu && (
        <RailGroupMenu
          x={groupMenu.x}
          y={groupMenu.y}
          label={t('rail.groupMenuLabel', { name: groupMenu.group.name })}
          onClose={(restoreFocus) => {
            const id = groupMenu.group.id;
            setGroupMenu(null);
            if (!restoreFocus) return;
            Array.from(
              navRef.current?.querySelectorAll<HTMLElement>('[data-rail-group-toggle]') ?? []
            )
              .find((el) => el.getAttribute('data-rail-group-toggle') === id)
              ?.focus();
          }}
          items={(['up', 'down'] as const).map((direction) => {
            // the SAME function the drop uses for "is there anywhere to go",
            // so an item is dimmed exactly when choosing it would do nothing
            const move = stepGroup(groupIds, groupMenu.group.id, direction);
            return {
              id: direction,
              label: t(direction === 'up' ? 'rail.groupMoveUp' : 'rail.groupMoveDown'),
              can: move !== null,
              run: () => moveGroup(move, true),
            };
          })}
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
                the effect that watches `props.pinned`, as a cross-group move
                is.
              * MOVE TO GROUP (#253) is the keyboard's way to do what only a
                drag could do — RADIOS, not a submenu, so they join the arrow
                ring for free. It calls `onMoveToGroup`, the prop the drop
                handler calls, and repeats the drop's guard that a move to
                where you already are is a no-op. Membership is read LIVE (the
                menu's session is a snapshot from when it opened, and a card
                dragged in another window meanwhile would leave the tick on a
                group it has already left). */}
          {(() => {
            const items = itemsOf(menu.session, closeMenu, () => {
              setEditing(menu.session.id);
              setDraft(menu.session.title);
            });
            const button = (item: RailGroupMenuItem): React.JSX.Element => {
              const moveTo = item.id.startsWith('move:') ? item.id.slice('move:'.length) : null;
              return (
                <button
                  key={item.id}
                  type="button"
                  role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
                  aria-checked={item.checked}
                  // `aria-disabled` and not `disabled`: the arrow walk focuses
                  // `[role^="menuitem"]` and `focus()` on a disabled button does
                  // nothing, so a hard disable would break the ring at this item.
                  aria-disabled={!item.can}
                  title={item.title}
                  className="rail-menu-item"
                  data-rail-menu-item={item.id}
                  {...(item.id === 'seen' ? { 'data-rail-menu-seen': true } : {})}
                  {...(moveTo !== null ? { 'data-move-item': moveTo === 'none' ? 'ungrouped' : moveTo } : {})}
                  onClick={() => {
                    if (!item.can) return; // aria-disabled is a claim; this is the fact
                    item.run();
                  }}
                  // dimmed, and still in the ring: see `aria-disabled` above
                  style={{
                    ...menuItemStyle,
                    opacity: item.can ? 1 : 0.45,
                    ...(item.checked === undefined ? {} : { fontWeight: item.checked ? 700 : 400 }),
                  }}
                >
                  {item.checked !== undefined && (
                    // the tick keeps its column whether or not it is drawn
                    <span aria-hidden style={{ display: 'inline-block', inlineSize: 12 }}>
                      {item.checked ? '✓' : ''}
                    </span>
                  )}
                  {item.label}
                </button>
              );
            };
            const moves = items.filter((i) => i.id.startsWith('move:'));
            return (
              <>
                {items.filter((i) => !i.id.startsWith('move:')).map(button)}
                {moves.length > 0 && (
                  <div role="group" aria-label={t('rail.menuMove')}>
                    <div aria-hidden style={menuSectionStyle}>
                      {moves[0].heading}
                    </div>
                    {moves.map(button)}
                  </div>
                )}
              </>
            );
          })()}
        </div>
      )}
    </nav>
    </ListLookContext.Provider>
  );
}
