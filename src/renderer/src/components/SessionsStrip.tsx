// The sessions strip across the top (#1143).
//
// The other place the sessions can be listed: one line of controls and, under
// it, one row that holds the projects and then the plain sessions. While it is
// on, the left rail, the lamps row and the collapsed row are all gone; this
// strip is what replaces the three of them:
//
//  - the RAIL, by listing every session: a project is an entry that drops down
//    a list of its sessions as full rows (the rail's own `SessionRow`), and a
//    plain session is a pill;
//  - the LAMPS ROW, by carrying the one "N need you" total and by lighting the
//    entry the last jump landed on (App times that highlight, #1164);
//  - the COLLAPSED ROW, by drawing a folded-away session with a dashed edge —
//    its pill, or its row in a project's list, with the project saying how many —
//    and bringing it back on a click.
//
// PUT AWAY (Ctrl+B), IT IS SIMPLY NOT THERE, and nothing takes its place:
// the lamps row and the collapsed row no longer exist in the app at all
// (#1164, the owner's call).
//
// The row scrolls sideways when it does not fit, and a fixed cell at each end
// says what is past that edge — in amber, with a number, when it is a session
// that needs you.
//
// RIGHT-CLICK IS THE MENU, everywhere on the strip, and there is no menu icon:
// on a session (its pill, or its row in an open list), on a project, and on an
// empty part of the strip. None of the three has an ordering item — order is
// by dragging.
//
// DRAGGING IS THE ORDER: a pill, sideways, moves among the pills. A line shows
// where it will land, and nothing is ever shown that the drop would then not do:
// "may I drop here" is answered by the same function the drop itself calls
// (`planReorder`), which is the rail's.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { RailProject, RailSession } from '../model/types';
import type { RailOrderResult, RowPlace } from '../lib/list-order';
import { sortPinnedFirst } from '../lib/pinning';
import { planReorder } from '../lib/rail-order';
import { getDraggedCard } from '../lib/drag-context';
import { DND_TYPE } from '../lib/rail-dnd';
import { edgeAtX, insertIndex } from '../lib/strip-drag';
import type { CallingCards } from '../lib/queue';
import { callTotal, finishedCount, needCount } from '../lib/rail-view';
import { canMarkSeen, dismissWaiting, markAllSeen } from '../lib/seen';
import { sessionStore } from '../store/session-store';
import { useWaitingCounts } from '../lib/sibling-inbox';
import { edgesByCall, sameEdgesByCall, type EdgesByCall } from '../lib/strip-overflow';
import { callsText } from '../lib/pm-view';
import { isLit, UrgencyMarks } from '../lib/urgency';
import { tint } from '../lib/tint';
import { directionOf } from '../lib/writing-direction';
import type { SessionCall } from '../../../shared/pm-board';
import type { SessionsPlacement } from '../lib/sessions-placement';
import { RailGroupMenu, RailGroupMenuItem } from './RailGroupMenu';
import { StripRenameBox } from './StripRenameBox';
import { copyText, sessionMenuItems } from '../lib/session-menu';
import { projectWorkItems } from '../lib/pm-role';
import { OtherCalls } from './CallCounts';
import { SessionRow } from './SessionRow';
import { LAST_CHORD, StripProjectEntry } from './StripProjectEntry';
import { StripPill } from './StripPill';
import { useDragEdgeScroll } from '../lib/drag-edge-scroll';

/** the list's width: the rail's default, so a row reads the same in both */
const LIST_WIDTH = 286;

/**
 * Where the list's inline-START edge goes: under the entry's own start edge,
 * in whichever direction that is, but always wholly inside the window.
 *
 * Clamped at BOTH ends. An entry half scrolled off the start of the row has a
 * negative edge, and a list hung from it would open partly off-window — with
 * the cut-off side being the one that carries the shortcut number and the
 * start of every name.
 */
export function listStart(
  box: { left: number; right: number },
  rtl: boolean,
  windowWidth: number
): number {
  const margin = 8;
  const want = rtl ? windowWidth - box.right : box.left;
  const room = Math.max(margin, windowWidth - LIST_WIDTH - margin);
  return Math.max(margin, Math.min(want, room));
}

/** An id made safe to put in an `id` attribute: the rail's own escape (#197). */
const idSafe = (key: string): string =>
  key.replace(/[^A-Za-z0-9-]/g, (c) => `_${c.charCodeAt(0).toString(16)}_`);

export interface SessionsStripProps {
  /**
   * Gated INSIDE, like the banners in the shell column: App renders this
   * unconditionally and says whether it is wanted, so the shell's children stay
   * a flat list `always-visible-notices.test.ts` can read off the file.
   */
  shown: boolean;
  /** Projects (E42, #1637): name and colour. Each is one box on the strip holding every session in it. */
  projects?: readonly RailProject[];
  /**
   * The store's ONE derivation of who is where (`getRailOrder()`), the same
   * object the rail's order and `Ctrl+1..9` come from. Handed in rather than
   * recomputed so the strip cannot come to disagree with the keyboard about
   * which session is third.
   */
  order: RailOrderResult<RailSession>;
  /** the cards with an outstanding demand (#621) — REQUIRED for the rail's reason */
  calls: CallingCards;
  /** finished work nobody has looked at (#1219); absent = none */
  finished?: ReadonlySet<string>;
  pinned: ReadonlySet<string>;
  /** the cards that are collapsed or hidden: not on screen until asked for */
  folded: ReadonlySet<string>;
  /** card id -> when its post-jump highlight expires (store state, §5.8) */
  urgency: UrgencyMarks;
  /** the card the grid is currently showing */
  selectedId?: string | null;
  /** how many lines a task label may take in a list's rows (#877) */
  labelLines?: number;
  onNewSession: () => void;
  onFocus: (cardId: string) => void;
  /** end a session (the app confirms first — it forgets the record) */
  onClose: (cardId: string) => void;
  // ── what the menus do. Each is the SAME handler the rail is given, so a
  // ── gesture means one thing whichever list it was made in.
  onDiff: (s: RailSession) => void;
  onRename: (cardId: string, title: string) => void;
  onTogglePin: (cardId: string) => void;
  /** bring every one of these cards back into the workspace */
  onOpenAll: (cardIds: readonly string[]) => void;
  /** + PM… for a project (issue 2352); absent = not offered */
  onAddPm?: (projectId: string) => void;
  /** list the sessions somewhere else — the strip's own door to the setting */
  onPlace: (placement: SessionsPlacement) => void;
  // ── dragging
  /** the plain sessions in their new order, after a drag */
  onReorder: (place: RowPlace, orderedIds: string[]) => void;
  /** the cards that are PM sessions, which stand first (issue 2144); absent = none */
  pms?: ReadonlySet<string>;
}

/** which of the strip's three menus is open, and where it was asked for */
type StripMenu = { x: number; y: number } & (
  | { kind: 'session'; id: string; from: 'pill' | 'row' }
  | { kind: 'project'; id: string }
  | { kind: 'strip' }
);

/**
 * Where a menu opens: at the pointer, or — for Shift+F10 and the ContextMenu
 * key, which fire the same event with no pointer and report (0, 0) — just
 * inside the inline-start edge of the thing it is for, under it. The rail's
 * rule (#526, #642), for the rail's reason: otherwise the keyboard's menu opens
 * in the window's top-left corner.
 */
function menuPoint(e: React.MouseEvent<HTMLElement>): { x: number; y: number } {
  if (e.clientX !== 0 || e.clientY !== 0) return { x: e.clientX, y: e.clientY };
  const box = e.currentTarget.getBoundingClientRect();
  const rtl = directionOf(e.currentTarget) === 'rtl';
  return { x: rtl ? box.right - 12 : box.left + 12, y: box.bottom };
}

/** a text box owes its user the EDIT menu before it owes anyone ours (#526) */
const inTextBox = (e: React.MouseEvent<HTMLElement>): boolean =>
  (e.target as HTMLElement).closest?.('input, textarea, [contenteditable="true"]') != null;

export function SessionsStrip(props: SessionsStripProps): React.JSX.Element | null {
  if (!props.shown) return null;
  return <Strip {...props} />;
}

const NO_EDGES = edgesByCall([], 0, 0);
/** how many sessions that call the user are past this end, for each reason */
const callsPast = (edges: EdgesByCall, end: 'before' | 'after'): Record<SessionCall, number> => ({
  needs: edges.needs[end].need,
  crashed: edges.crashed[end].need,
  looping: edges.looping[end].need,
  waiting: edges.waiting[end].need,
});

/**
 * The fixed cell at one end of the row: what is past that edge.
 *
 * Amber with a number when a session that calls you is off that way; quiet
 * when sessions are cut off but none is waiting; inert when nothing is. A
 * click scrolls that way. It is a sibling of the scrolling row, never laid
 * over it, so it cannot sit on top of a pill.
 */
function EdgeCell(props: {
  side: 'start' | 'end';
  /** something is past this end */
  cut: boolean;
  /** ...and how many of it call the user, for each reason */
  calls: Record<SessionCall, number>;
  onScroll: () => void;
  /** something is being dragged over it: nudge the row along, so a drop
   *  target that is off this edge can be reached without letting go */
  onDragNear: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { cut, calls } = props;
  const need = callTotal(calls);
  const amber = 'var(--status-needs-input)';
  return (
    <button
      type="button"
      data-strip-edge={props.side}
      onDragOver={(e) => {
        // only for something that can be dropped on the strip: a folder from
        // Explorer crossing this cell on its way in must not move the row
        const t = e.dataTransfer.types;
        if (cut && (t.includes(DND_TYPE) || getDraggedCard())) {
          props.onDragNear();
        }
      }}
      data-strip-edge-need={need}
      aria-disabled={cut ? undefined : true}
      aria-label={
        need > 0
          ? t('strip.edgeCalls', { calls: callsText(t, calls) })
          : cut
            ? t('strip.edgeMore')
            : t('strip.edgeNone')
      }
      onClick={() => {
        if (cut) props.onScroll();
      }}
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 1,
        flexShrink: 0,
        inlineSize: 30,
        marginBlock: 4,
        marginInline: 4,
        padding: 0,
        borderRadius: 6,
        border: `1px solid ${need > 0 ? tint(amber, 55) : 'var(--border)'}`,
        background: need > 0 ? tint(amber, 18) : 'transparent',
        color: need > 0 ? 'var(--status-needs-input-ink)' : cut ? 'var(--muted)' : 'var(--faint)',
        fontFamily: 'var(--font-ui)',
        fontSize: 11,
        fontWeight: 700,
        lineHeight: 1.1,
        cursor: cut ? 'pointer' : 'default',
      }}
    >
      <span aria-hidden>{t(props.side === 'start' ? 'strip.edgeStartIcon' : 'strip.edgeEndIcon')}</span>
      {need > 0 && <span aria-hidden>{need}</span>}
    </button>
  );
}

const subscribeStore = (cb: () => void): (() => void) => sessionStore.subscribe(cb);

/** one project on the strip */
interface Entry {
  id: string;
  name: string;
  color: string;
  members: RailSession[];
}

function Strip(props: SessionsStripProps): React.JSX.Element {
  const { t } = useTranslation();
  const { order } = props;
  const stripRef = React.useRef<HTMLDivElement | null>(null);
  const listRef = React.useRef<HTMLDivElement | null>(null);
  const scrollerRef = React.useRef<HTMLDivElement | null>(null);
  // a drag held near either end of the row scrolls it along (issue 1727),
  // as the list on the left does up and down; the end cells' nudge stays
  useDragEdgeScroll(scrollerRef, 'x');
  // what is past each end of the row, by INLINE direction: `before` is the
  // start edge, wherever that is
  const [edges, setEdges] = React.useState(NO_EDGES);
  const [rtl, setRtl] = React.useState(false);
  const [menu, setMenu] = React.useState<StripMenu | null>(null);
  // ── dragging ───────────────────────────────────────────────────────────────
  //
  // WHAT is in flight is kept in a ref, because the browser will not say:
  // `dataTransfer.getData` answers '' during dragover (Chromium's protected
  // mode), so a handler that needs to know which thing is being dragged has
  // to have been told at dragstart. The rail does the same (#559).
  const dragging = React.useRef<string | null>(null);
  /** the pill a reorder would land against, and which side */
  const [dropAt, setDropAt] = React.useState<{ id: string; edge: 'before' | 'after' } | null>(null);
  const endDrag = (): void => {
    dragging.current = null;
    setDropAt(null);
  };
  const lastNudge = React.useRef(0);
  // HOWEVER THE DRAG ENDS, IT ENDS. `dragend` is dispatched at the element the
  // drag started on, and that element may be gone by then: a pill unmounts
  // mid-drag when its session closes.
  // Its `onDragEnd` then never runs, and a ref left saying "pill X is in
  // flight" would be read by the NEXT drag. The window hears
  // every drag end and every drop, wherever they land. (The rail does the
  // same, for the same reason.)
  React.useEffect(() => {
    const over = (): void => {
      dragging.current = null;
      setDropAt(null);
    };
    window.addEventListener('dragend', over);
    window.addEventListener('drop', over);
    return () => {
      window.removeEventListener('dragend', over);
      window.removeEventListener('drop', over);
    };
  }, []);
  // The keyboard goes back to what was acted on. A menu item usually changes
  // the very thing it was opened from — a pin re-sorts the pills, a rename swaps a box for a pill — so the element that
  // had focus is gone by the time the action lands, and focus would fall to
  // <body>. This holds WHO should have it, and the effect below hands it
  // over once they are on screen again. It expires, so a session that never
  // comes back cannot grab the keyboard minutes later.
  const refocus = React.useRef<{ kind: 'session' | 'project' | 'strip'; id: string; at: number } | null>(
    null
  );
  // What is being renamed, and where its box is: a pill
  // is REPLACED by a box (`StripRenameBox`); a row in a list edits in place,
  // with its draft held here for the reason `SessionRow`'s field gives.
  const [renaming, setRenaming] = React.useState<{
    where: 'pill' | 'row';
    id: string;
  } | null>(null);
  const [draft, setDraft] = React.useState('');

  // One render's worth of "now", for the reason the lamps row gives: reading
  // the clock per entry could put two of them on opposite sides of the same
  // deadline within a single paint.
  const now = Date.now();
  const flashing = (id: string): boolean => isLit(props.urgency, id, now);
  // #654: an id is generated, never published — a literal one is a name that
  // rendered content could take away from the element it was meant for
  const uid = React.useId();
  const listIdOf = (key: string): string => `${uid}list-${idSafe(key)}`;
  // Which project's list is open, and where it was put. The place is measured
  // once, when it opens: the list is `position: fixed` so the row's sideways
  // scroll cannot clip it, which also means nothing moves it afterwards — so
  // anything that would leave it pointing at the wrong spot closes it instead.
  const [open, setOpen] = React.useState<{ id: string; top: number; start: number } | null>(null);

  const waiting = useWaitingCounts(order.flat);
  // the number each session has for the keys: pinned first, then the showing
  // project's, as `getNumbered` counts them (issues 2252 and 2253)
  const showing = React.useSyncExternalStore(subscribeStore, () => sessionStore.getState().showing);
  const workspaces = React.useSyncExternalStore(subscribeStore, () => sessionStore.getWorkspaces());
  const ordinalOf = React.useMemo(() => {
    const here = order.listed.filter((s) => props.pinned.has(s.id) || (workspaces.get(s.id) ?? showing) === showing);
    return new Map(sortPinnedFirst(here, props.pinned).map((s, i) => [s.id, i + 1]));
  }, [order.listed, props.pinned, showing, workspaces]);

  // The projects first, exactly the rail's order, which is the order `Ctrl+1..9`
  // counts in. The ORDER decides which there are and who is in them;
  // `props.projects` is only asked what each one is called and what colour it is.
  const namedProjects = new Map((props.projects ?? []).map((p) => [p.id, p]));
  const entries: Entry[] = order.projects.map((p) => ({
    id: p.id,
    name: namedProjects.get(p.id)?.name ?? '',
    color: namedProjects.get(p.id)?.color ?? 'var(--muted)',
    members: p.members,
  }));
  const openEntry = open ? entries.find((e) => e.id === open.id) : undefined;

  // the open key again, for handlers that must read it without being rebuilt
  const openKeyRef = React.useRef<string | null>(null);
  openKeyRef.current = open?.id ?? null;

  /** the open project's own button — the thing Escape hands the keyboard back to */
  const openerOf = (id: string): HTMLElement | undefined =>
    Array.from(
      stripRef.current?.querySelectorAll<HTMLElement>('[data-strip-project-open]') ?? []
    ).find((el) => el.dataset.stripProjectOpen === id);

  const close = React.useCallback((restoreFocus: boolean): void => {
    const was = openKeyRef.current;
    setOpen(null);
    // a row being renamed goes with its list; a pill does not
    setRenaming((r) => (r?.where === 'row' ? null : r));
    // outside the state updater, which must stay pure
    if (was !== null && restoreFocus) openerOf(was)?.focus();
  }, []);

  // A project that was removed while its list was open.
  const openKey = open?.id;
  const openStillThere = openEntry !== undefined;
  React.useEffect(() => {
    if (openKey !== undefined && !openStillThere) close(false);
  }, [openKey, openStillThere, close]);

  // You went somewhere — by `Ctrl+N`, the palette, a lamp, anything. The list
  // was a way of choosing where to go; left open it would sit over the card
  // you just arrived at.
  const selectedId = props.selectedId;
  const selectedAtOpen = React.useRef(selectedId);
  React.useEffect(() => {
    if (openKey === undefined) {
      selectedAtOpen.current = selectedId;
      return;
    }
    if (selectedId === selectedAtOpen.current) return;
    // …unless the place you went is IN this list and you got there by the
    // jump that lights things up: then the list is showing you where you
    // landed, and its row is the thing that is lit.
    const landedHere =
      selectedId != null &&
      props.urgency.has(selectedId) &&
      (openEntry?.members.some((m) => m.id === selectedId) ?? false);
    if (landedHere) {
      selectedAtOpen.current = selectedId;
      return;
    }
    close(false);
    // `openEntry` and the marks are read as of the selection change, on purpose
  }, [openKey, selectedId, close]);

  // Outside clicks, Escape, and anything that moves the entry out from under
  // the list. `mousedown` rather than `click`, so the list is gone before the
  // thing that was clicked acts — the idiom the rail's context menu uses.
  React.useEffect(() => {
    if (openKey === undefined) return;
    /** is this node part of the open list, or of the entry it hangs from */
    const ours = (at: Node | null): boolean => {
      if (listRef.current?.contains(at)) return true;
      // a menu opened from a row belongs to the list: choosing Rename in it
      // must not close the list the row being renamed is in
      if ((at as HTMLElement | null)?.closest?.('[data-testid="strip-menu"]')) return true;
      const cell = (at as HTMLElement | null)?.closest?.<HTMLElement>('[data-strip-project]');
      return cell?.dataset.stripProject === openKey;
    };
    const onDown = (e: MouseEvent): void => {
      // the entry's own buttons toggle; closing here first would reopen it
      if (!ours(e.target as Node | null)) close(false);
    };
    // ESCAPE IS NOT GRABBED. This listens on the document because the list is
    // not an ancestor of its entry, but it acts only on an Escape that is OURS
    // — pressed in the list or on the entry — and only that one is stopped.
    // Anything else on screen (a dialog opened by a chord while the list was
    // up, the palette) gets its own Escape untouched; taking it would close
    // this list and leave that dialog one that will not close. An Escape with
    // focus stranded on <body> is nobody's, so it may as well put the list
    // away, without being stopped.
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      const at = e.target as Node | null;
      // a rename box and a menu each own their Escape: that ends the edit or
      // the menu, not the list under them
      if ((at as HTMLElement | null)?.closest?.('input, textarea, [role="menu"]')) return;
      if (ours(at)) {
        e.stopPropagation();
        close(true);
      } else if (at === document.body) {
        close(false);
      }
    };
    const onMove = (): void => close(false);
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', onMove);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', onMove);
    };
  }, [openKey, close]);

  // Opened: put the keyboard in the list, on its first row. Without this a
  // keyboard user opens a list and is still standing on the entry, with the
  // rows somewhere after every other control on the page.
  React.useEffect(() => {
    if (openKey === undefined) return;
    listRef.current?.querySelector<HTMLElement>('[data-rail-open]')?.focus();
  }, [openKey]);

  const toggle = (id: string, anchor: HTMLElement): void => {
    if (open?.id === id) {
      close(false);
      return;
    }
    const box = anchor.getBoundingClientRect();
    setOpen({
      id,
      top: box.bottom + 3,
      start: listStart(box, directionOf(anchor) === 'rtl', window.innerWidth),
    });
  };

  const lineButton: React.CSSProperties = {
    background: 'transparent',
    color: 'var(--muted)',
    border: '1px solid var(--control-edge)',
    borderRadius: 'var(--radius-chip)',
    padding: '1px 8px',
    cursor: 'pointer',
    fontFamily: 'var(--font-ui)',
    fontSize: 10.5,
    whiteSpace: 'nowrap',
  };

  // ── what is past each end ──────────────────────────────────────────────────
  //
  // Measured, because it cannot be derived: it depends on how wide the window
  // is, how long each name is and how far the row has been scrolled. Each entry
  // carries `stripCallAttrs`, how many sessions that call the user it stands for, so
  // the measurement reads the same numbers the entry is showing.
  const measure = React.useCallback((): void => {
    const sc = scrollerRef.current;
    if (!sc) return;
    const view = sc.getBoundingClientRect();
    const items = Array.from(sc.querySelectorAll<HTMLElement>('[data-strip-item-need]')).map((el) => {
      const r = el.getBoundingClientRect();
      return { from: r.left, to: r.right, calls: JSON.parse(el.dataset.stripItemCalls ?? '{}') as Partial<Record<SessionCall, number>> };
    });
    const next = edgesByCall(items, view.left, view.right);
    setEdges((was) => (sameEdgesByCall(was, next) ? was : next));
    // the arithmetic is in pixels, left to right; "start" is the right-hand
    // end when the page reads the other way
    setRtl(directionOf(sc) === 'rtl');
  }, []);
  // Re-measured when something that MOVES A BOX changed — who is where and
  // what they are called (`order`), who is lit, folded, pinned or has messages
  // waiting, and the cells themselves appearing — none of which is a resize
  // or a scroll. Not on every render: this reads layout, and App re-renders
  // this component for reasons that have nothing to do with the row.
  // `setEdges` keeps the old object when nothing changed, so this settles.
  React.useLayoutEffect(() => {
    measure();
  }, [measure, order, props.calls, props.finished, props.folded, props.pinned, waiting, edges]);
  React.useEffect(() => {
    window.addEventListener('resize', measure);
    // fail-open: no ResizeObserver costs the re-measure when a banner above
    // changes the layout, and the next render or scroll catches that up
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    if (ro && scrollerRef.current) ro.observe(scrollerRef.current);
    return () => {
      window.removeEventListener('resize', measure);
      ro?.disconnect();
    };
  }, [measure]);
  const [startEnd, endEnd] = rtl ? (['after', 'before'] as const) : (['before', 'after'] as const);
  // what is cut off is the same whichever kind is counted
  const { before, after } = edges.needs;
  const overflowing = before.cut || after.cut;
  const scrollToward = (side: 'start' | 'end', share = 0.8): void => {
    const sc = scrollerRef.current;
    if (!sc) return;
    // most of a screenful, so something you just read is still in view
    const step = Math.max(120, sc.clientWidth * share);
    const towardRight = (side === 'end') !== (directionOf(sc) === 'rtl');
    sc.scrollBy?.({ left: towardRight ? step : -step, behavior: 'smooth' });
  };

  // ── the jump lands somewhere you can see ───────────────────────────────────
  //
  // A jump lights the entry it landed on; if that entry is scrolled out of
  // the row, the light is on something off screen. So a NEW mark also brings
  // its entry into view: the pill, or the project that holds the session.
  const seenMarks = React.useRef<ReadonlySet<string>>(new Set());
  React.useEffect(() => {
    const sc = scrollerRef.current;
    const fresh = [...props.urgency.keys()].filter((id) => !seenMarks.current.has(id));
    seenMarks.current = new Set(props.urgency.keys());
    if (!sc || fresh.length === 0) return;
    const id = fresh[fresh.length - 1];
    const holder = entries.find((e) => e.members.some((m) => m.id === id));
    const el = holder
      ? Array.from(sc.querySelectorAll<HTMLElement>('[data-strip-project]')).find(
          (n) => n.dataset.stripProject === holder.id
        )
      : Array.from(sc.querySelectorAll<HTMLElement>('[data-strip-pill]')).find(
          (n) => n.dataset.stripPill === id
        );
    if (!el) return;
    // by hand, on this one scroller: `scrollIntoView` also scrolls every
    // scrollable ancestor, and the only thing that should move is the row
    const view = sc.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    if (box.left < view.left) sc.scrollLeft -= view.left - box.left + 8;
    else if (box.right > view.right) sc.scrollLeft += box.right - view.right + 8;
    // `entries` is rebuilt every render and deliberately not a dependency:
    // this runs when a mark ARRIVES, and reads whatever the row holds then
  }, [props.urgency]);

  // ── what a drag would do ───────────────────────────────────────────────────
  // a worker session under an older version's PM (issue 2144) is in `plain` and
  // is placed by the app: no pill to reorder
  const plainPlace = order.places.find((p) => p.of === 'own' && p.project === undefined);
  const plainIds = plainPlace?.ids ?? [];
  const rtlOf = (el: Element): boolean => directionOf(el) === 'rtl';
  const setDropAtIfNew = (id: string, edge: 'before' | 'after'): void =>
    setDropAt((was) => (was?.id === id && was.edge === edge ? was : { id, edge }));

  /** the pills' new order if the dragged PILL were dropped on this side of
   *  `pillId`, or `null`. A reorder is within the pills, full stop: a session
   *  dragged out of somewhere else answers `null` here. `planReorder` re-applies
   *  the pin sort and keeps a dispatched session with its parent, so a drop
   *  aimed past a pinned pill settles against it rather than displacing it. */
  const planPillDrop = (
    types: readonly string[],
    pillId: string,
    edge: 'before' | 'after'
  ): string[] | null => {
    // ONLY a drag that started on one of this strip's pills, and says so. A
    // tab from the workspace, a folder from Explorer, or anything else over a
    // pill is not a reorder — and the ref alone must never be believed, since
    // it describes the last drag that began here, not necessarily this one.
    if (!types.includes(DND_TYPE)) return null;
    const d = dragging.current;
    if (!d || d === pillId || !plainIds.includes(d) || !plainIds.includes(pillId)) return null;
    return planReorder(plainIds, d, insertIndex(plainIds, d, pillId, edge), props.pinned, order.nesting.links, props.pms, order.nesting.carried);
  };
  const pillDrag = (s: RailSession): React.ButtonHTMLAttributes<HTMLButtonElement> => ({
    draggable: true,
    onDragStart: (ev) => {
      ev.dataTransfer.setData(DND_TYPE, s.id);
      ev.dataTransfer.effectAllowed = 'move';
      dragging.current = s.id;
    },
    onDragOver: (ev) => {
      const edge = edgeAtX(ev.currentTarget.getBoundingClientRect(), ev.clientX, rtlOf(ev.currentTarget));
      if (!planPillDrop(ev.dataTransfer.types, s.id, edge)) {
        setDropAt((was) => (was?.id === s.id ? null : was));
        return;
      }
      ev.preventDefault();
      ev.dataTransfer.dropEffect = 'move';
      setDropAtIfNew(s.id, edge);
    },
    onDragLeave: (ev) => {
      if (ev.currentTarget.contains(ev.relatedTarget as Node | null)) return;
      setDropAt((was) => (was?.id === s.id ? null : was));
    },
    onDrop: (ev) => {
      const dragged = dragging.current;
      const next = planPillDrop(
        ev.dataTransfer.types,
        s.id,
        edgeAtX(ev.currentTarget.getBoundingClientRect(), ev.clientX, rtlOf(ev.currentTarget))
      );
      endDrag();
      if (!next || !dragged || !plainPlace) return;
      ev.preventDefault();
      ran('session', dragged);
      props.onReorder(plainPlace, next);
    },
    onDragEnd: endDrag,
  });

  /** something dragged is held against an end cell: move the row along a
   *  little, and not on every one of the dozens of dragovers a second */
  const nudge = (side: 'start' | 'end'): void => {
    const now = Date.now();
    if (now - lastNudge.current < 350) return;
    lastNudge.current = now;
    scrollToward(side, 0.35);
  };

  /** the control that stands for a session or a project, wherever it is now */
  const controlOf = (kind: 'session' | 'project' | 'strip', id: string): HTMLElement | undefined => {
    const within = stripRef.current;
    if (kind === 'strip') return within?.querySelector<HTMLElement>('[data-strip-add-session]') ?? undefined;
    if (kind === 'project') return openerOf(id);
    const find = (sel: string, attr: string): HTMLElement | undefined =>
      Array.from(within?.querySelectorAll<HTMLElement>(sel) ?? []).find(
        (el) => el.getAttribute(attr) === id
      );
    return find('[data-strip-pill]', 'data-strip-pill') ?? find('[data-rail-open]', 'data-rail-open');
  };
  const focusTarget = (m: StripMenu): void => {
    if (m.kind === 'session') controlOf('session', m.id)?.focus();
    else if (m.kind === 'project') controlOf('project', m.id)?.focus();
    else controlOf('strip', '')?.focus();
  };
  /** ask for the keyboard back on this once it is (back) on screen */
  const ran = (kind: 'session' | 'project' | 'strip', id: string): void => {
    refocus.current = { kind, id, at: Date.now() };
  };
  React.useEffect(() => {
    const want = refocus.current;
    if (!want) return;
    if (Date.now() - want.at > 2000) {
      refocus.current = null;
      return;
    }
    // never out of a text box: a rename that just opened is where it belongs
    if ((document.activeElement as HTMLElement | null)?.closest?.('input, textarea')) return;
    const el = controlOf(want.kind, want.id);
    if (!el) return;
    refocus.current = null;
    el.focus();
  });

  // ── nothing may outlive what it was about ──────────────────────────────────
  //
  // A rename box and a menu are both ABOUT one thing on the strip, and that
  // thing can leave without anyone touching it: a session
  // closes; a list closes under its row. Left set, the state would come back
  // to life when the thing does — a rename box reappearing with focus in the
  // middle of whatever you were typing, or a menu redrawn at old coordinates.
  // So each is dropped the moment its target is not where it was.
  const renamingStillThere =
    renaming === null ||
    (renaming.where === 'pill' && order.plain.some((s) => s.id === renaming.id)) ||
    (renaming.where === 'row' && (openEntry?.members.some((m) => m.id === renaming.id) ?? false));
  React.useEffect(() => {
    if (!renamingStillThere) setRenaming(null);
  }, [renamingStillThere]);

  // ── the three menus ────────────────────────────────────────────────────────
  //
  // Built when one is open, from what the strip holds NOW: a session that was
  // closed, or a project that was removed, while its menu was up yields no items
  // and the menu is simply not drawn.
  const menuItems = ((): { label: string; items: RailGroupMenuItem[] } | null => {
    if (!menu) return null;
    if (menu.kind === 'session') {
      const s = order.flat.find((x) => x.id === menu.id);
      if (!s) return null;
      // #687: a card main has never heard of cannot be renamed: main declines
      // the write for a card it has no record of. Dimmed
      // here for the reason the rail dims them: an item must never be offered
      // and then do nothing.
      // ONE builder for the rail, the strip and the tab (#1281): the items,
      // their words, their dimming and their ticks are decided there; what
      // is said here is only what running each one means on the strip.
      const items = sessionMenuItems(
        {
          session: s,
          pinned: props.pinned.has(s.id),
          // ...or a "waiting" to dismiss: the same action since #1413
          // ...and a crash, a loop or a returned review (issue 2334)
          finished: (props.finished?.has(s.id) ?? false) || canMarkSeen(s.id),
        },
        {
          diff: () => {
            ran('session', s.id);
            props.onDiff(s);
          },
          rename: () => {
            // a row can only be edited in a list that is still open: it may
            // have closed under this menu (a jump, a scroll) with no click
            if (menu.from === 'row' && !openEntry?.members.some((m) => m.id === s.id)) return;
            setDraft(s.title);
            setRenaming({ where: menu.from, id: s.id });
          },
          pin: () => {
            ran('session', s.id);
            props.onTogglePin(s.id);
          },
          close: () => {
            // if you answer "no" to the question, you are back where you were
            ran('session', s.id);
            props.onClose(s.id);
          },
          seen: () => {
            ran('session', s.id);
            dismissWaiting(s.id);
          },
          back: () => controlOf('session', s.id)?.focus(),
          copy: (text) => {
            ran('session', s.id);
            copyText(window, text);
          },
        },
        t
      );
      return { label: t('rail.menuLabel', { title: s.title }), items };
    }
    if (menu.kind === 'project') {
      const e = entries.find((x) => x.id === menu.id);
      if (!e) return null;
      const away = e.members.filter((m) => props.folded.has(m.id)).map((m) => m.id);
      return {
        label: t('projects.menuLabel', { name: e.name }),
        items: [
          {
            id: 'open-all',
            label: t('strip.menuOpenAll'),
            // ONLY the ones that are folded away, and dimmed when none is: a
            // session that is on screen, or behind a tab you can see, is not
            // something to "open", and pulling a tabbed one out of its stack
            // would be rearranging the workspace under the name of un-folding it
            can: away.length > 0,
            run: () => {
              ran('project', e.id);
              props.onOpenAll(away);
            },
          },
          ...(props.onAddPm
            ? [{ id: 'add-pm', label: t('projects.addPm'), title: t('projects.addPmHint'), can: true, run: () => props.onAddPm?.(e.id) }]
            : []),
          // what goes for all its PMs at once, as in the list's menu (issue 2353)
          ...projectWorkItems(e.id, t).map((item, i) => ({
            ...item,
            ...(i === 0 ? { heading: t('projects.allPmsMenu') } : {}),
            run: () => {
              ran('project', e.id);
              item.run();
            },
          })),
        ],
      };
    }
    return {
      label: t('strip.menuLabel'),
      items: [
        {
          id: 'place:left',
          label: t('strip.menuPlaceLeft'),
          can: true,
          checked: false,
          run: () => props.onPlace('left'),
        },
        { id: 'place:top', label: t('strip.menuPlaceTop'), can: true, checked: true, run: () => {} },
        { id: 'new-session', label: t('strip.menuNewSession'), can: true, divider: true, run: props.onNewSession },
      ],
    };
  })();

  const menuHasNothing = menu !== null && menuItems === null;
  React.useEffect(() => {
    if (menuHasNothing) setMenu(null);
  }, [menuHasNothing]);

  const total = needCount(order.listed, props.calls);
  const totalFinished = props.finished ? finishedCount(order.listed, props.finished) : 0;
  const nothing = entries.length === 0 && order.plain.length === 0;

  const row = (s: RailSession): React.JSX.Element => {
    const n = ordinalOf.get(s.id);
    return (
      <SessionRow
        key={s.id}
        session={s}
        call={props.calls.get(s.id)}
        finished={props.finished?.has(s.id)}
        selected={s.id === props.selectedId}
        pinned={props.pinned.has(s.id)}
        waiting={waiting.get(s.id) ?? 0}
        treeDepth={order.depthOf.get(s.id)}
        treeIndent
        line={order.leads.has(s.id)}
        labelLines={props.labelLines}
        isPm={props.pms?.has(s.id)}
        underPm={order.underPm.get(s.id)?.pm}
        ordinal={n !== undefined && n <= LAST_CHORD ? n : undefined}
        flash={flashing(s.id)}
        folded={props.folded.has(s.id)}
        // RENAME IS THE MENU'S HERE, never a double-click: in this list the
        // first click of a double-click is "go to this session", which closes
        // the list before the second click lands. So `onStartRename` (the
        // row's double-click) does nothing, and the menu sets `renaming`.
        editing={renaming?.where === 'row' && renaming.id === s.id}
        draft={draft}
        onDraftChange={setDraft}
        onContextMenu={(e) => {
          if (inTextBox(e)) return;
          e.preventDefault();
          e.stopPropagation();
          setMenu({ kind: 'session', id: s.id, from: 'row', ...menuPoint(e) });
        }}
        onFocus={() => {
          // Going to a session is what the list was opened for, so it closes:
          // left open it would sit over the very card you just asked for.
          props.onFocus(s.id);
          close(false);
        }}
        onClose={() => props.onClose(s.id)}
        onRename={(name) => props.onRename(s.id, name)}
        onStartRename={() => {}}
        onEndRename={() => {
          ran('session', s.id);
          setRenaming(null);
        }}
      />
    );
  };

  /**
   * A list's rows, with the pinned ones held in view.
   *
   * The rail's rule (#295), kept: pins sort first (the order already did that)
   * and never scroll out of sight, so they are lifted into one sticky block and
   * the rest slide under it. In a list short enough not to scroll this is
   * invisible, which is most of them.
   */
  const rows = (list: readonly RailSession[]): React.JSX.Element[] => {
    const cut = list.findIndex((m) => !props.pinned.has(m.id));
    const pins = cut === -1 ? list : list.slice(0, cut);
    const rest = cut === -1 ? [] : list.slice(cut);
    const out = rest.map(row);
    if (pins.length === 0) return out;
    out.unshift(
      <div
        key="__pinned"
        data-pinned-block
        style={{ position: 'sticky', insetBlockStart: 0, zIndex: 1, background: 'var(--rail-card)' }}
      >
        {pins.map(row)}
      </div>
    );
    return out;
  };

  return (
    <div
      ref={stripRef}
      data-testid="sessions-strip"
      onContextMenu={(e) => {
        // the line above the row, and anything else that is not an entry: the
        // strip's own menu. Entries, pills, rows and the row's empty part have
        // already taken theirs and stopped it; a menu and a text box are left
        // to themselves.
        if (inTextBox(e) || (e.target as HTMLElement).closest?.('[role="menu"]')) return;
        e.preventDefault();
        setMenu({ kind: 'strip', ...menuPoint(e) });
      }}
      role="group"
      aria-label={t('strip.label')}
      style={{
        display: 'flex',
        flexDirection: 'column',
        // never give up height (#274): this is the only list of sessions on
        // screen while it is on, and the shell column squeezes its auto-basis
        // children first
        flexShrink: 0,
        background: 'var(--panel2)',
        borderBlockEnd: '1px solid var(--border)',
      }}
    >
      {/* THE LINE ABOVE: "+ session", then the totals. It does not scroll — the
          row below does, and "7 need you" sliding off the edge is exactly when it
          starts to matter. */}
      <div
        data-strip-line
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          paddingInline: 8,
          paddingBlock: 3,
          minBlockSize: 23,
        }}
      >
        <button
          type="button"
          data-strip-add-session
          title={t('rail.addSessionHint')}
          onClick={props.onNewSession}
          style={lineButton}
        >
          {t('rail.addSession')}
        </button>
        {total > 0 && (
          <span
            data-strip-need
            style={{
              borderRadius: 'var(--radius-chip)',
              padding: '1px 8px',
              fontFamily: 'var(--font-ui)',
              fontSize: 10.5,
              fontWeight: 700,
              whiteSpace: 'nowrap',
              color: 'var(--status-needs-input-ink)',
              background: tint('var(--status-needs-input)', 18),
              border: `1px solid ${tint('var(--status-needs-input)', 45)}`,
            }}
          >
            {t('urgency.needYou', { n: total })}
          </span>
        )}
        <OtherCalls />
        {totalFinished > 0 && (
          // THE SECOND NUMBER (#1219), and the quieter one: no tint, the
          // waiting gold its rows are washed in (#1351), never yellow. A
          // BUTTON, because it is also the one place to say "I have seen all
          // of these" at once.
          <button
            type="button"
            data-strip-finished={totalFinished}
            title={t('seen.clearAllHint')}
            onClick={markAllSeen}
            style={{ ...lineButton, color: 'var(--status-waiting-ink)', fontWeight: 600 }}
          >
            {t('urgency.finished', { n: totalFinished })}
          </button>
        )}
      </div>
      {/* THE ROW: the projects first, then the plain sessions, scrolling sideways when
          they do not fit, with a fixed cell at each end for what is past it. */}
      <div
        data-strip-row
        style={{
          display: 'flex',
          alignItems: 'stretch',
          minBlockSize: 53,
          borderBlockStart: '1px solid var(--border)',
        }}
      >
        {overflowing && (
          <EdgeCell
            side="start"
            cut={edges.needs[startEnd].cut}
            calls={callsPast(edges, startEnd)}
            onScroll={() => scrollToward('start')}
            onDragNear={() => nudge('start')}
          />
        )}
        <div
          ref={scrollerRef}
          data-strip-scroller
          onContextMenu={(e) => {
            // an EMPTY part of the row: the entries and pills take their own
            // right-click and stop it before it gets here
            if (inTextBox(e)) return;
            e.preventDefault();
            setMenu({ kind: 'strip', ...menuPoint(e) });
          }}
          onScroll={() => {
            // a list that stayed open while its entry scrolled away would be
            // pointing at nothing
            if (open) close(false);
            measure();
          }}
          onWheel={(e) => {
            // a plain mouse wheel only has an up-and-down: here that means
            // along the row, which is the only way this row goes
            if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
            // wheel-down is "further along the row", which is leftward when
            // the page reads right to left
            const along = directionOf(e.currentTarget) === 'rtl' ? -e.deltaY : e.deltaY;
            e.currentTarget.scrollLeft += along;
          }}
          style={{
            flex: 1,
            minInlineSize: 0,
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            paddingInline: 8,
            paddingBlock: 4,
            overflowX: 'auto',
            // the cells at each end are the scrollbar: they say what is there
            // to scroll to, which a bar under the row cannot
            scrollbarWidth: 'none',
          }}
        >
          {entries.map((e) => (
            <StripProjectEntry
              key={e.id}
              projectId={e.id}
              name={e.name}
              color={e.color}
              members={e.members}
              calls={props.calls}
              finished={props.finished}
              waiting={waiting}
              ordinalOf={ordinalOf}
              open={open?.id === e.id}
              flash={e.members.some((m) => flashing(m.id))}
              folded={props.folded}
              listId={listIdOf(e.id)}
              onToggle={(anchor) => toggle(e.id, anchor)}
              onContextMenu={(ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                setMenu({ kind: 'project', id: e.id, ...menuPoint(ev) });
              }}
            />
          ))}
          {entries.length > 0 && order.plain.length > 0 && (
            // projects | plain sessions: two kinds of thing, one hairline apart
            <span
              aria-hidden
              style={{
                alignSelf: 'stretch',
                inlineSize: 1,
                flexShrink: 0,
                marginInline: 3,
                background: 'var(--border)',
              }}
            />
          )}
          {order.plain.map((s) =>
            renaming?.where === 'pill' && renaming.id === s.id ? (
              <StripRenameBox
                key={s.id}
                target={s.id}
                label={t('strip.renameSessionLabel', { name: s.title })}
                initial={s.title}
                onRename={(name) => props.onRename(s.id, name)}
                onEnd={() => {
                  ran('session', s.id);
                  setRenaming(null);
                }}
              />
            ) : (
              <StripPill
                key={s.id}
                session={s}
                call={props.calls.get(s.id)}
                finished={props.finished?.has(s.id)}
                selected={s.id === props.selectedId}
                pinned={props.pinned.has(s.id)}
                waiting={waiting.get(s.id) ?? 0}
                // THE ORDER'S OWN ANSWER, as in the rail: `depthOf` holds a
                // session only if the order really put it straight after the
                // one that dispatched it, so the mark never points at a pill
                // that is not the one before it
                nested={order.depthOf.has(s.id) && !order.underPm.has(s.id)}
                folded={props.folded.has(s.id)}
                flash={flashing(s.id)}
                onFocus={() => props.onFocus(s.id)}
                dragProps={pillDrag(s)}
                {...(dropAt?.id === s.id ? { dropEdge: dropAt.edge } : {})}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setMenu({ kind: 'session', id: s.id, from: 'pill', ...menuPoint(e) });
                }}
              />
            )
          )}
          {nothing && (
            <span data-strip-empty="none" style={{ color: 'var(--muted)', fontSize: 11 }}>
              {t('rail.empty')}
            </span>
          )}
        </div>
        {overflowing && (
          <EdgeCell
            side="end"
            cut={edges.needs[endEnd].cut}
            calls={callsPast(edges, endEnd)}
            onScroll={() => scrollToward('end')}
            onDragNear={() => nudge('end')}
          />
        )}
      </div>
      {menu && menuItems && (
        <RailGroupMenu
          testId="strip-menu"
          x={menu.x}
          y={menu.y}
          label={menuItems.label}
          items={menuItems.items}
          onClose={(restoreFocus) => {
            const was = menu;
            setMenu(null);
            // Escape hands the keyboard back to what the menu was opened on.
            // (A click elsewhere does not: the click chose where focus goes.
            // An item that ran asks for it back itself — see `ran` below.)
            if (restoreFocus) focusTarget(was);
          }}
        />
      )}
      {open && openEntry && (
        <div
          ref={listRef}
          id={listIdOf(openEntry.id)}
          data-strip-list={openEntry.id}
          onContextMenu={(e) => {
            // its rows take their own right-click. The list's heading and
            // padding are not "an empty part of the strip", so they must not
            // open the strip's menu over the list; they open nothing.
            if (inTextBox(e)) return;
            e.preventDefault();
            e.stopPropagation();
          }}
          role="group"
          aria-label={t('strip.listLabel', { name: openEntry.name })}
          style={{
            position: 'fixed',
            insetBlockStart: open.top,
            insetInlineStart: open.start,
            inlineSize: LIST_WIDTH,
            maxBlockSize: '60vh',
            overflowY: 'auto',
            zIndex: 50,
            background: 'var(--rail-card)',
            border: `1px solid ${openEntry.color}`,
            borderRadius: 8,
            boxShadow: 'var(--tab-lift)',
            padding: 5,
          }}
        >
          {/* The list says whose it is. It hangs under its entry, but with
              several projects on the strip and the entry possibly half off the
              edge, "which project is this" should not need looking up. */}
          <div
            aria-hidden
            data-strip-list-head
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 6,
              padding: '3px 8px 6px',
              fontSize: 11,
              fontWeight: 600,
              color: 'var(--text)',
            }}
          >
            <span style={{ flex: 1, minInlineSize: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {openEntry.name}
            </span>
            <span style={{ fontWeight: 400, color: 'var(--muted)' }}>
              {t('rail.footerSessions', { count: openEntry.members.length })}
            </span>
          </div>
          {openEntry.members.length === 0 ? (
            <div
              data-strip-list-empty
              style={{ color: 'var(--muted)', fontSize: 11, padding: '6px 8px' }}
            >
              {t('rail.empty')}
            </div>
          ) : (
            rows(openEntry.members)
          )}
        </div>
      )}
    </div>
  );
}
