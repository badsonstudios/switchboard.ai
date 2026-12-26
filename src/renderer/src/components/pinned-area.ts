// THE PINNED AREA (issue 2253, DESIGN §5.40 part I): the strip at the right side
// of the workspace where pinned cards sit together, one above another. It keeps
// its place and its size while the project beside it is swapped for another.
//
// It is made of ORDINARY PANES of the one dock: the last thing in the dock's
// outermost row, holding pinned cards and nothing else. (dockview has "edge
// groups" of its own, which show one card at a time and cannot be split.) So a
// card in it is dragged, tabbed, popped out and folded like any other.
//
// ONE RULE, ONE FUNCTION: `settlePinnedArea` looks at the dock and puts right
// what is not so. It runs after every change to the layout, whoever made it, and
// does nothing when nothing is pinned. Where a card lands on its way in is
// therefore never critical; `newAreaPane` only spares it the detour.
import type { DockviewApi, IDockviewPanel } from 'dockview-react';
import { hasPanel } from '../lib/ladder';
import { areaWidth, getPinnedCards, noteAreaWidth } from '../lib/pinned-cards';
import {
  cardOfPanel,
  panesOf,
  pruneTree,
  readDock,
  sessionPanelId,
  type PaneLeaf,
  type PaneNode,
} from '../lib/workspace-arrangement';
import { sessionStore } from '../store/session-store';
import { canGo, during, inMainWindow, isSwapping, type Pane } from './dock-swap';

/** The panes of the area: the ones on screen, and any that waits for a popped-out pinned card. */
let areaIds: ReadonlySet<string> = new Set();
/** The empty pane that stands for the project when it has nothing open. */
let filler: string | null = null;
/** How it was last seen: tab ids per pane, top to bottom, and how high each pane was. */
let stack: { views: string[]; height: number }[] = [];
/** What the dock looked like when it would not give the area its width: not asked again until that changes. */
let refused = '';
/** The maximized card that was given the area's height, which is to be taken back. */
let grown: string | null = null;
/** The user has hold of a divider: sizes are theirs until they let go. */
let dragging = false;
/** ...and how wide the area was when they took it. */
let heldAt = 0;
let scheduled = false;
let resized: { dispose(): void } | undefined;
/** Moves made without the app coming to rest in between: a dock that will not have it is left alone. */
let rounds = 0;
let roundsTimer: ReturnType<typeof setTimeout> | undefined;
const MAX_ROUNDS = 8;
let offPointer: (() => void) | undefined;

/** Is this pane part of the pinned area? Nothing else may be put into it. */
export const isPinnedArea = (pane: { id: string } | null | undefined): boolean => !!pane && areaIds.has(pane.id);

/** Does this session's card sit in the pinned area, whenever it is docked? */
export const sitsInArea = (cardId: string | undefined): boolean =>
  getPinnedCards() === 'area' && sessionStore.isPinned(cardId);

const isPinnedPanel = (panelId: string): boolean => sessionStore.isPinned(cardOfPanel(panelId));
const visiblePanes = (api: DockviewApi): Pane[] => api.groups.filter((g) => inMainWindow(g) && g.api.isVisible);

/** A pinned card is maximized: it has the whole workspace until that is undone. */
export function fillsTheDock(): boolean {
  const { maximized } = sessionStore.getLayout();
  return !!maximized && sitsInArea(maximized) && sessionStore.getPresentation(maximized).ladder === 'expanded';
}

// ── what is there ───────────────────────────────────────────────────────────

/** The area's panes, top to bottom: the last piece of the outermost row, when it is all pinned cards. */
function areaIn(tree: PaneNode | null): PaneLeaf[] | null {
  if (!tree) return null;
  const last = tree.kind === 'split' && tree.dir === 'row' ? tree.children[tree.children.length - 1] : tree;
  const panes = panesOf(last);
  const oneStack = last.kind === 'pane' || (last.dir === 'column' && last.children.every((c) => c.kind === 'pane'));
  return oneStack && panes.every((p) => p.views.length > 0 && p.views.every(isPinnedPanel)) ? panes : null;
}

/** ...of the dock as it is on screen: hidden panes take no room and are at no edge. */
function readArea(api: DockviewApi): PaneLeaf[] | null {
  const shown = new Set(visiblePanes(api).map((g) => g.id));
  return areaIn(pruneTree(readDock(api.toJSON()).tree, () => true, (id) => shown.has(id)));
}

const paneOf = (api: DockviewApi, id: string): Pane | undefined => api.groups.find((g) => g.id === id);

/** How wide the area is on screen; 0 without one. */
export function areaWidthOnScreen(api: DockviewApi): number {
  return visiblePanes(api).find(isPinnedArea)?.api.width ?? 0;
}

// ── putting it right ────────────────────────────────────────────────────────

/**
 * Pinned cards into their area, nothing else in it, at the right edge, and as
 * wide as the user left it. Cheap when all of that is so already.
 */
export function settlePinnedArea(api: DockviewApi | null): void {
  if (!api || dragging || isSwapping() || sessionStore.isTearingDown() || sessionStore.isRestoringLayout()) return;
  const cards =
    getPinnedCards() === 'area' ? api.panels.filter((p) => isPinnedPanel(p.id) && inMainWindow(p.group)) : [];
  if (cards.length === 0 && areaIds.size === 0 && filler === null) return;
  if (rounds > MAX_ROUNDS) return;
  try {
    during(() => settle(api, cards));
  } catch (err) {
    // fail-open: a pinned card somewhere else is still a card you can use
    console.error('[pinned] could not put the pinned area right', err);
  }
}

function settle(api: DockviewApi, cards: readonly IDockviewPanel[]): void {
  dropEmpties(api);
  const there = readArea(api);
  const inPlace = new Set((there ?? []).flatMap((p) => p.views));
  const strays = cards.filter((p) => !inPlace.has(p.id));
  if (strays.length > 0) {
    noteRound();
    collect(api, strays, there);
  }
  const area = cards.length > 0 ? readArea(api) : null;
  const shown = new Set((area ?? []).map((p) => p.id));
  // an empty pane that waits for a popped-out pinned card is still the area's
  const waiting = getPinnedCards() === 'area' ? api.groups.filter((g) => isPinnedArea(g) && isHusk(g)).map((g) => g.id) : [];
  areaIds = new Set([...shown, ...waiting]);

  const fills = fillsTheDock();
  holdRoom(api, shown.size > 0 && !fills);
  const first = area?.[0] && paneOf(api, area[0].id);
  watchSize(api, first);
  if (!area || !first) {
    stack = [];
    return;
  }
  if (!fills) giveWidth(api, first);
  shareHeight(api, area, fills);
  if (!fills) stack = area.map((p) => ({ views: p.views, height: paneOf(api, p.id)?.api.height ?? 0 }));
}

/**
 * A maximized pinned card gets the height as well. The other pinned cards stay
 * on screen under or above it, as low as a pane goes, and have their height back
 * when it is undone. Done once each way: a height the user sets meanwhile stays.
 */
function shareHeight(api: DockviewApi, area: readonly PaneLeaf[], fills: boolean): void {
  const maximized = fills ? sessionStore.getLayout().maximized : null;
  if (maximized === grown) return;
  grown = maximized;
  if (maximized) {
    const pane = area.find((p) => p.views.includes(sessionPanelId(maximized)));
    if (pane && area.length > 1) paneOf(api, pane.id)?.api.setSize({ height: api.height });
    return;
  }
  for (const p of area) {
    const was = stack.find((s) => s.views.some((v) => p.views.includes(v)))?.height ?? 0;
    if (was > 0) paneOf(api, p.id)?.api.setSize({ height: was });
  }
}

const isHusk = (g: Pane): boolean => inMainWindow(g) && !g.api.isVisible && g.panels.length === 0;

/** A pane made for a card that never came. */
function dropEmpties(api: DockviewApi): void {
  for (const g of visiblePanes(api)) {
    if (isPinnedArea(g) && g.panels.length === 0 && canGo(api, g)) api.removeGroup(g);
  }
}

function noteRound(): void {
  rounds += 1;
  if (rounds > MAX_ROUNDS) console.warn('[pinned] the pinned cards will not stay in their area; leaving them');
  clearTimeout(roundsTimer);
  roundsTimer = setTimeout(() => (rounds = 0), 1000);
}

/** Move these cards into the area, making it when there is none (left). */
function collect(api: DockviewApi, strays: readonly IDockviewPanel[], there: readonly PaneLeaf[] | null): void {
  // cards that shared a pane of the area go on sharing one; any other gets its own
  const lots: IDockviewPanel[][] = [];
  const was = stack.map((s) => s.views);
  const place = (p: IDockviewPanel): number => {
    const at = was.flat().indexOf(p.id);
    return at < 0 ? was.flat().length : at;
  };
  for (const p of [...strays].sort((a, b) => place(a) - place(b))) {
    const mates = lots.find((lot) => lot[0].group === p.group && isPinnedArea(p.group));
    if (mates) mates.push(p);
    else lots.push([p]);
  }
  const active = api.activePanel;
  const fronts = new Set(lots.map((lot) => lot[0].group.activePanel?.id));
  const typing = document.activeElement as HTMLElement | null;
  let last = there && there.length > 0 ? paneOf(api, there[there.length - 1].id) : undefined;
  const made: { pane: Pane; views: string[] }[] = [];
  for (const lot of lots) {
    const pane: Pane = last
      ? api.addGroup({ referenceGroup: last, direction: 'below', skipSetActive: true })
      : api.addGroup({ direction: 'right', skipSetActive: true });
    last = pane;
    made.push({ pane, views: lot.map((p) => p.id) });
    for (const panel of lot) moveInto(panel, pane, panel === active);
    const front = lot.find((p) => fronts.has(p.id));
    if (front && pane.activePanel !== front) pane.model.openPanel(front, { skipSetGroupActive: true });
  }
  // made anew because something else stood at the edge: as high as they were
  if (!there) {
    const heights = made.map((m) => stack.find((s) => m.views.includes(s.views[0]))?.height ?? 0);
    if (heights.every((h) => h > 0)) for (const [i, m] of made.entries()) m.pane.api.setSize({ height: heights[i] });
  }
  // nobody has moved: the user is still in the card they were in
  if (active && api.activePanel !== active && inMainWindow(active.group)) active.api.setActive();
  if (typing && typing !== document.body && typing.isConnected && document.activeElement !== typing) typing.focus();
}

/** OUR move, not a user drag (see the store's `setMoving`). */
function moveInto(panel: IDockviewPanel, pane: Pane, isActive: boolean): void {
  const cardId = cardOfPanel(panel.id);
  if (!cardId) return;
  sessionStore.setMoving(cardId, true);
  try {
    // the one the user is in stays the active one all the way: the dock would
    // pick another meanwhile, and that may be a popped-out window
    panel.api.moveTo({ group: pane, skipSetActive: !isActive });
    if (!pane.activePanel) pane.model.openPanel(panel, { skipSetGroupActive: true });
  } finally {
    sessionStore.setMoving(cardId, false);
  }
  // it has a pane of its own now, so it is not in the tab stack any more
  if (sessionStore.getPresentation(cardId).ladder !== 'expanded') {
    sessionStore.setPresentation(cardId, { ladder: 'expanded' });
  }
}

/**
 * The project's side of the dock stays when it has nothing open, or the area
 * would spread over all of it. An empty pane does that, and says so the way an
 * empty workspace always has.
 */
function holdRoom(api: DockviewApi, wanted: boolean): void {
  const beside = visiblePanes(api).filter((g) => !areaIds.has(g.id));
  // one that came back with a restart, or that a switch of project left
  if (areaIds.size > 0 && beside.length === 1 && beside[0].panels.length === 0) filler = beside[0].id;
  if (wanted && beside.length === 0) {
    filler = api.addGroup({ direction: 'left', skipSetActive: true }).id;
    return;
  }
  const pane = filler === null ? undefined : beside.find((g) => g.id === filler);
  if (wanted && pane && beside.length === 1 && pane.panels.length === 0) return;
  if (pane && pane.panels.length === 0) {
    if (!canGo(api, pane)) return;
    api.removeGroup(pane);
  }
  filler = null;
}

/** ...in the middle of a switch of project, before the room beside it is divided. */
export function keepAreaWidth(api: DockviewApi): void {
  const first = visiblePanes(api).find(isPinnedArea);
  if (first && !fillsTheDock()) giveWidth(api, first);
}

function giveWidth(api: DockviewApi, first: Pane): void {
  const want = areaWidth(api.width);
  const short = (): boolean => Math.abs(first.api.width - want) > 1;
  const look = (): string =>
    [api.width, want, ...visiblePanes(api).map((g) => `${g.id}:${Math.round(g.api.width)}`)].join(' ');
  if (!short() || refused === look()) return;
  // twice: it takes the room from its neighbours, and the first try can fall short
  for (let i = 0; i < 2 && short(); i++) first.api.setSize({ width: want });
  // The panes beside it are as narrow as a pane goes, and it still has not got
  // its width. The dock tells of a change for every try, and that brings us back
  // here: asking again for what it just refused would never end.
  refused = short() ? look() : '';
}

/** The window was resized: the dock scales everything in it, and this is not to be. */
function watchSize(api: DockviewApi, first: Pane | undefined): void {
  resized?.dispose();
  resized = first?.api.onDidDimensionsChange(() => {
    if (scheduled || dragging || isSwapping()) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      settlePinnedArea(api);
    });
  });
}

// ── for the code that places cards ──────────────────────────────────────────

/** A new pane at the bottom of the area (or the area itself) for a pinned card that comes on screen. */
export function newAreaPane(api: DockviewApi): Pane {
  return during(() => {
    const area = readArea(api);
    const last = area && paneOf(api, area[area.length - 1].id);
    const pane = last
      ? api.addGroup({ referenceGroup: last, direction: 'below', skipSetActive: true })
      : api.addGroup({ direction: 'right', skipSetActive: true });
    areaIds = new Set([...areaIds, pane.id]);
    return pane;
  });
}

/** Every pinned session whose card is to be on screen and is not. `folded`: those that were folded away too. */
export function missingPinned(api: DockviewApi, folded: boolean): string[] {
  const order = sessionStore.getRailOrder().flat.map((s) => s.id);
  return [...sessionStore.getPins()]
    .sort((a, b) => order.indexOf(a) - order.indexOf(b))
    .filter((id) => !api.getPanel(sessionPanelId(id)))
    .filter((id) => folded || hasPanel(sessionStore.getPresentation(id).ladder));
}

// ── a grid comes and goes ───────────────────────────────────────────────────

export function startPinnedArea(api: DockviewApi): void {
  stopPinnedArea();
  // which divider it is does not matter: any of them can end up moving the area
  const down = (e: Event): void => {
    if (areaIds.size === 0 || !(e.target as Element | null)?.closest?.('.dv-sash')) return;
    dragging = true;
    heldAt = areaWidthOnScreen(api);
  };
  const up = (): void => {
    if (!dragging) return;
    // after the dock's own listener has had it
    setTimeout(() => {
      dragging = false;
      const now = areaWidthOnScreen(api);
      // the divider they moved may be another one, and the area narrower than it
      // should be for want of room: that is no choice of theirs
      if (now > 0 && heldAt > 0 && !fillsTheDock() && Math.abs(now - heldAt) > 1) noteAreaWidth(now);
      settlePinnedArea(api);
    }, 0);
  };
  document.addEventListener('pointerdown', down, true);
  const ends = ['pointerup', 'pointercancel', 'contextmenu'] as const;
  for (const end of ends) document.addEventListener(end, up, true);
  offPointer = () => {
    document.removeEventListener('pointerdown', down, true);
    for (const end of ends) document.removeEventListener(end, up, true);
  };
}

export function stopPinnedArea(): void {
  offPointer?.();
  offPointer = undefined;
  resized?.dispose();
  resized = undefined;
  clearTimeout(roundsTimer);
  areaIds = new Set();
  filler = null;
  stack = [];
  refused = '';
  grown = null;
  dragging = false;
  rounds = 0;
}
