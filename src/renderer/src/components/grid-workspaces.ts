// A WORKSPACE FOR EACH PROJECT, the half that moves panels (issue 2252, DESIGN
// §5.40 part I). `lib/workspaces` says whose workspace a session is in and
// `lib/workspace-arrangement` what a workspace remembers; this takes the one on
// screen down and puts another one up.
//
// ONE DOCK, AND WHAT IS IN IT IS SWAPPED. A session that leaves the screen this
// way is put away and nothing more, exactly as folding it away is: its panel is
// taken out, it runs on in the main process, its record and its rung are not
// touched. So everywhere else "has a panel in the main window" goes on meaning
// "is in the workspace on screen", which every rule in SessionGrid is written
// against.
//
// NEVER `api.fromJSON`: it closes every popped-out window on the way in, and a
// pop-out stays put through a switch. The panes are built with the dock's
// ordinary calls instead, as `grid-presets.ts` does.
import { pmsOf } from '../../../shared/project-pms';
import type { DockviewApi, IDockviewPanel } from 'dockview-react';
import type { SlotRef } from '../lib/dock-slot';
import { isDocumentPanelId, renameDocumentPanel } from '../lib/document-panels';
import { bufferOf } from '../lib/edit-buffer';
import { pathAfter } from '../lib/file-changes';
import { hasPanel } from '../lib/ladder';
import { restorableRungs, withArrangement } from '../lib/layout-mode';
import { createOffScreenStarts } from '../lib/off-screen-starts';
import { restoredStarts } from '../lib/start-queue';
import {
  cardOfPanel,
  emptyArrangement,
  inViewIn,
  isBare,
  ownerOfPanel,
  panesOf,
  panelsIn,
  pruneTree,
  readDock,
  recordOf,
  sessionPanelId,
  waitingPanes,
  withJoining,
  withoutPanels,
  type Arrangement,
  type PaneNode,
  type SavedWorkspaces,
  type StoredPanel,
} from '../lib/workspace-arrangement';
import { HOME, workspaceOfFolder, type WorkspaceId } from '../lib/workspaces';
import type { Ladder } from '../lib/presentation';
import { getPinnedCards } from '../lib/pinned-cards';
import { sessionStore } from '../store/session-store';
import { canGo, during, inMainWindow, isSwapping, resetSwapping, type Pane } from './dock-swap';
import { areaWidthOnScreen, fillsTheDock, isPinnedArea, keepAreaWidth, settlePinnedArea } from './pinned-area';

export { isSwapping };

/** The arrangements that are not on screen. The one that is, is the dock. */
const kept = new Map<WorkspaceId, Arrangement>();
/** Session cards made here whose project was a guess: no list has named them yet. */
const fresh = new Set<string>();
/** The projects the arrangements were last sorted by; null = not sorted yet this run. */
let sortedBy: string | null = null;
/** Has the one workspace been split by project: in the file that was read, or by now? */
let split = false;
/** The panel of the main window the user was last in: a pop-out is in front of it as often as not. */
let lastDocked: string | null = null;
/** A saved pop-out's window is still being opened: when to look again, and how often it was. */
let retry: ReturnType<typeof setTimeout> | undefined;
let retries = 0;
const RETRY_MS = 100;
const MAX_RETRIES = 50;

/** What the grid does after a swap, and after a record changed without one. */
export interface WorkspaceHooks {
  /** other cards are on screen: say so, save it, and let the layout mode act */
  swapped: (api: DockviewApi, trigger: 'switch' | 'react') => void;
  /** only what is kept changed */
  changed: () => void;
  /** is a card on its way in or out at this moment? */
  moving: () => boolean;
  /** main has no such card any more: take it out of everything here */
  gone: (cardId: string) => void;
  /** start the session of a card that is not on screen, from what its card would be made of */
  start: (cardId: string, title: string | undefined, params: Record<string, unknown>) => Promise<unknown>;
}
const NO_HOOKS: WorkspaceHooks = { swapped: () => {}, changed: () => {}, moving: () => false, gone: () => {}, start: () => Promise.resolve() };
let hooks = NO_HOOKS;

/** The sessions of the projects that are not on screen, after a relaunch. */
const offScreen = createOffScreenStarts();
let startsBegun = false;
let startsTimer: ReturnType<typeof setTimeout> | undefined;
let offQueue: (() => void) | undefined;
/** The cards the restore put on screen ask for their start from their first effect: they go first. */
export const OFF_SCREEN_AFTER_MS = 300;

/** A grid came up. Its records start empty; `openWorkspaces` fills them. */
export function startWorkspaces(next: WorkspaceHooks): void {
  hooks = next;
  kept.clear();
  fresh.clear();
  resetSwapping();
  sortedBy = null;
  split = false;
  lastDocked = null;
  clearTimeout(retry);
  retries = 0;
  clearTimeout(viewTimer);
  noView = null;
  pms.clear();
  stopStarts();
}

/** The grid is gone, and nothing may still be waiting for it. */
export function stopWorkspaces(): void {
  clearTimeout(retry);
  clearTimeout(viewTimer);
  stopStarts();
  hooks = NO_HOOKS;
}

function stopStarts(): void {
  clearTimeout(startsTimer);
  startsBegun = false;
  offQueue?.();
  offQueue = undefined;
  offScreen.stop();
}

/**
 * The layout is back: the sessions of the projects that are not on screen start
 * as well, a few at a time and after the ones that are.
 */
export function startOffScreenSessions(): void {
  clearTimeout(startsTimer);
  startsTimer = setTimeout(() => {
    startsBegun = true;
    // a card that left the screen while it waited for its turn gave its place
    // up, which only the queue says; not inside the queue's own round of telling
    offQueue ??= restoredStarts.subscribe(() => queueMicrotask(updateStarts));
    updateStarts();
  }, OFF_SCREEN_AFTER_MS);
}

/** Tell the starts what is off screen now. */
export function updateStarts(): void {
  if (!startsBegun || sessionStore.isTearingDown()) return;
  const inView = new Map<string, () => Promise<unknown>>();
  const all = new Set<string>();
  // (a pinned card is on screen, whatever spot another project keeps for it)
  const offCard = (id: string): string | undefined => (isPinnedPanel(id) ? undefined : cardOfPanel(id));
  for (const a of kept.values()) {
    for (const id of panelsIn(a)) {
      const cardId = offCard(id);
      if (cardId) all.add(cardId);
    }
    for (const id of inViewIn(a, stillOpen)) {
      const cardId = offCard(id);
      const wanted = (): boolean => !sessionStore.getPresentation(cardId).suspended && stillOpen(id);
      if (!cardId || !wanted()) continue;
      const made = panelOf(id, a.panels[id]);
      // asked again when its turn comes: it may have been folded away meanwhile
      if (made) inView.set(cardId, () => (wanted() ? hooks.start(cardId, made.title, made.params) : Promise.resolve()));
    }
  }
  offScreen.update(inView, all);
}

/** Other cards are on screen. */
function didSwap(api: DockviewApi, trigger: 'switch' | 'react'): void {
  settlePinnedArea(api);
  hooks.swapped(api, trigger);
  updateStarts();
}

/** Only what is kept changed. */
function didChange(): void {
  hooks.changed();
  updateStarts();
}

/** In the main window, and part of the project's workspace: the pinned area is no project's. */
const inWorkspace = (p: Pane): boolean => inMainWindow(p) && !isPinnedArea(p);
const isPinnedPanel = (panelId: string): boolean => sessionStore.isPinned(cardOfPanel(panelId));
/** Is a saved pop-out still waiting for its window? */
const isOpening = (api: DockviewApi): boolean =>
  api.groups.some((g) => g.api.location.type === 'grid' && !g.element.isConnected);
const placeOf = (cardId: string): WorkspaceId => sessionStore.workspaceOf(cardId) ?? sessionStore.getState().showing;
/**
 * The workspace a panel goes with, by the session that owns it. A PINNED session
 * is in none (issue 2253): its card is on screen in all of them, and a file or
 * Changes panel opened from it stays where it was opened.
 */
const workspaceOfOwner = (owner: string | undefined): WorkspaceId | undefined =>
  owner === undefined || sessionStore.isPinned(owner) ? undefined : sessionStore.workspaceOf(owner);
const recordFor = (ws: WorkspaceId): Arrangement => kept.get(ws) ?? emptyArrangement();

/** Is this card in the main window's dock, whichever workspace it belongs in? */
export function isDocked(api: DockviewApi | null, cardId: string): boolean {
  const panel = api?.getPanel(sessionPanelId(cardId));
  return !!panel && inMainWindow(panel.group);
}

/** The user is in this panel now. */
export function noteInFront(panel: IDockviewPanel | undefined): void {
  if (panel && inWorkspace(panel.group)) lastDocked = panel.id;
}

// ── taking it down ──────────────────────────────────────────────────────────

/** Take these panels out of the dock. They were closed by nobody. */
function clearPanels(api: DockviewApi, ids: Iterable<string>): void {
  during(() => {
    for (const id of ids) {
      const panel = api.getPanel(id);
      if (!panel) continue;
      const cardId = cardOfPanel(id);
      if (cardId) sessionStore.setHiding(cardId, true);
      try {
        api.removePanel(panel);
      } catch (err) {
        console.error('[workspace] could not take a panel down', id, err);
      } finally {
        if (cardId) sessionStore.setHiding(cardId, false);
      }
    }
  });
}

/** Every panel docked in the workspace on screen. */
const dockedIds = (api: DockviewApi): string[] =>
  api.groups.filter(inWorkspace).flatMap((g) => g.panels.map((p) => p.id));

/**
 * Sort out panels on screen whose session belongs to another workspace, into
 * the records of the workspaces they go with.
 *
 * A workspace nobody has arranged yet starts as this one with the other
 * projects' cards taken out, which is the one-time upgrade's rule and what
 * opening a project does with the sessions that were already on screen. One
 * that has an arrangement keeps it, and the panel comes in the next time.
 */
function sortOut(api: DockviewApi, isStranger: (panelId: string) => WorkspaceId | null): string[] {
  const dock = readDock(api.toJSON());
  const going = new Map<WorkspaceId, Set<string>>();
  for (const id of panesOf(dock.tree).flatMap((p) => p.views)) {
    const ws = isStranger(id);
    if (ws !== null) going.set(ws, (going.get(ws) ?? new Set()).add(id));
  }
  for (const [ws, ids] of going) {
    const has = kept.get(ws);
    if (!has || !has.tree) {
      // (a card that asked for the user there meanwhile is only on its way in)
      const start = recordOf(dock, (id) => ids.has(id));
      const coming = (has?.joining ?? []).filter((id) => !ids.has(id));
      kept.set(ws, coming.reduce((a, id) => withJoining(a, id, has?.panels[id]), { ...start, ...(has ? { mode: has.mode } : {}) }));
    } else {
      kept.set(ws, [...ids].reduce((a, id) => withJoining(a, id, dock.panels[id]), has));
    }
  }
  return [...going.values()].flatMap((ids) => [...ids]);
}

/** The workspace a docked panel goes with, when that is not `here`. `orphans`:
 *  where one goes that no session opened, when it cannot stay. */
function strangerTo(
  api: DockviewApi,
  here: WorkspaceId,
  orphans: WorkspaceId = here
): (panelId: string) => WorkspaceId | null {
  return (panelId) => {
    const ws = workspaceOfOwner(ownerOfPanel(panelId, api.getPanel(panelId)?.params)) ?? orphans;
    return ws === here ? null : ws;
  };
}

const isKnown = (ws: WorkspaceId): boolean =>
  ws === HOME || sessionStore.getState().projects.some((p) => p.id === ws);

/**
 * The empty, hidden panes in the dock that wait for a popped-out session of
 * this workspace. One that waits for another project's only happens to be here.
 */
function waitingFor(json: unknown, api: DockviewApi, ws: WorkspaceId): Set<string> {
  const out = new Set<string>();
  for (const [paneId, panels] of waitingPanes(json)) {
    const mine = panels.some((id) => {
      const owner = ownerOfPanel(id, api.getPanel(id)?.params);
      return owner !== undefined && !sessionStore.isPinned(owner) && placeOf(owner) === ws;
    });
    if (mine) out.add(paneId);
  }
  return out;
}

/** Record the workspace on screen, as it is. */
function record(api: DockviewApi, ws: WorkspaceId): Arrangement {
  const json = api.toJSON();
  const layout = sessionStore.getLayout();
  const waiting = waitingFor(json, api, ws);
  // in a popped-out window by now? then the one here they were in before it
  const active = api.activePanel;
  // (or in the pinned area, which is no part of what is recorded)
  const front = active && inWorkspace(active.group) ? active : api.getPanel(lastDocked ?? '');
  const inArea = (id: string): boolean => isPinnedArea(api.getPanel(id)?.group);
  return {
    ...recordOf(readDock(json), (id) => !inArea(id), (paneId) => waiting.has(paneId)),
    lastIn: front && inWorkspace(front.group) ? front.id : null,
    mode: layout.mode,
    maximized: layout.maximized,
    restore: { ...layout.restore },
  };
}

// ── putting it up ───────────────────────────────────────────────────────────

/** Is a panel still one to put up? A card that was folded away or closed meanwhile is not. */
function stillOpen(panelId: string): boolean {
  const cardId = cardOfPanel(panelId);
  return cardId === undefined || hasPanel(sessionStore.getPresentation(cardId).ladder);
}

/**
 * ...and is its place in the workspace? A pinned card's is in the pinned area,
 * whatever a record from before says. And a card that has a window of its own is
 * nowhere else.
 */
const placeable = (api: DockviewApi, panelId: string): boolean =>
  stillOpen(panelId) && !api.getPanel(panelId) && !(getPinnedCards() === 'area' && isPinnedPanel(panelId));

/**
 * With pinned cards INSIDE each workspace: a record that has no spot for one yet
 * takes it in, or it would not be on screen in every project.
 */
function withPinned(api: DockviewApi, a: Arrangement, from: Arrangement): Arrangement {
  if (getPinnedCards() !== 'inside') return a;
  return [...sessionStore.getPins()]
    .map(sessionPanelId)
    .filter((id) => placeable(api, id) && !panelsIn(a).includes(id))
    .reduce((next, id) => withJoining(next, id, from.panels[id]), a);
}

/** Give a pane its share, along one axis. */
const setSize = (pane: Pane, row: boolean, size: number): void =>
  pane.api.setSize(row ? { width: Math.round(size) } : { height: Math.round(size) });

interface Built {
  /** recorded pane id -> the pane that stands for it now */
  panes: Map<string, Pane>;
  /** the dock's own panes that wait for a popped-out window, by id */
  waiting: ReadonlyMap<string, Pane>;
}

const waitingPane = (node: PaneNode, out: Built): Pane | undefined =>
  node.kind === 'pane' && node.views.length === 0 ? out.waiting.get(node.id) : undefined;

/**
 * Build the panes of `node` out of `into`, an empty pane that has the room they
 * share. Sized on the way down, while each pane still stands for everything
 * that will be split out of it: the dock can only size a pane, not a split.
 */
function build(api: DockviewApi, node: PaneNode, into: Pane, box: { width: number; height: number }, out: Built): void {
  if (node.kind === 'pane') {
    out.panes.set(node.id, waitingPane(node, out) ?? into);
    return;
  }
  const row = node.dir === 'row';
  const made = node.children.map((child, i) => ({ child, pane: into, waits: waitingPane(child, out), i }));
  for (const m of made.slice(1)) {
    m.pane = api.addGroup({
      referenceGroup: made[m.i - 1].pane,
      direction: row ? 'right' : 'below',
      skipSetActive: true,
    });
  }
  const across = row ? box.width : box.height;
  const total = node.children.reduce((n, c) => n + c.size, 0);
  const share = (size: number, of: number): number => (of > 0 ? (across * size) / of : across / node.children.length);
  // a pane that waits for a popped-out window is not made anew, it is moved
  // here: the window names it by its id, and comes home to it
  for (const m of made) {
    if (!m.waits) continue;
    const spare = m.pane;
    m.waits.api.setVisible(true);
    m.waits.api.moveTo({ group: spare, position: row ? 'right' : 'bottom', skipSetActive: true });
    build(api, m.child, m.waits, box, out);
    api.removeGroup(spare);
    setSize(m.waits, row, share(m.child.size, total));
    m.waits.api.setVisible(false);
  }
  const shown = made.filter((m) => !m.waits);
  const shownTotal = shown.reduce((n, m) => n + m.child.size, 0);
  // twice, for `equalizeGrid`'s reason: each takes its size from its neighbours
  for (let pass = 0; pass < 2; pass++) for (const m of shown) setSize(m.pane, row, share(m.child.size, shownTotal));
  for (const m of shown) {
    const size = share(m.child.size, shownTotal);
    build(api, m.child, m.pane, row ? { ...box, width: size } : { ...box, height: size }, out);
  }
}

/**
 * A file panel is put up on the file its unsaved text is in. The panel may have
 * followed a link since it was opened, or the file was renamed, and a viewer
 * that comes up on any other file lets go of that text.
 */
function onItsText(id: string, stored: StoredPanel | undefined): StoredPanel | undefined {
  if (!stored || !isDocumentPanelId(id)) return stored;
  const path = bufferOf(id)?.loaded.path;
  if (!path || path === stored.params?.path) return stored;
  renameDocumentPanel(id, path);
  return { ...stored, params: { ...stored.params, path } };
}

/** What a panel is made of. Null when nothing says enough to make it. */
function panelOf(
  id: string,
  stored: StoredPanel | undefined
): { component: string; title: string | undefined; params: Record<string, unknown> } | null {
  const cardId = cardOfPanel(id);
  const row = cardId === undefined ? undefined : sessionStore.getState().sessions.find((s) => s.id === cardId);
  // a session is built from its row in the list when the record has nothing:
  // it asked for the user while its project was not on screen
  if (!stored && !(row && row.folder)) return null;
  const title = row?.title || stored?.title;
  return {
    component: stored?.component ?? 'sessionCard',
    title,
    params: row
      ? { cardId, folder: row.folder, ...stored?.params, title, groupId: row.groupId }
      : (stored?.params ?? {}),
  };
}

function addStored(api: DockviewApi, id: string, was: StoredPanel | undefined, into: Pane): IDockviewPanel | null {
  if (api.getPanel(id)) return null; // popped out: it is in its own window already
  const made = panelOf(id, onItsText(id, was));
  if (!made) return null;
  try {
    return api.addPanel({
      id,
      component: made.component,
      ...(made.title ? { title: made.title } : {}),
      params: made.params,
      position: { referenceGroup: into },
      inactive: true,
    });
  } catch (err) {
    // one panel that will not come must not cost the others
    console.error('[workspace] could not put a panel up', id, err);
    return null;
  }
}

/** Bring a tab to the front of its own pane, without making that pane the active one. */
function toFront(panel: IDockviewPanel | undefined): void {
  if (!panel) return;
  try {
    panel.group.model.openPanel(panel, { skipSetGroupActive: true });
  } catch {
    /* fail-open: a tab behind another is still a tab you can click */
  }
}

/** The slot a card comes home to in the main window. */
function homeSlot(cardId: string): SlotRef | null {
  const { slot, home } = sessionStore.getPresentation(cardId);
  return slot?.location === 'grid' ? slot : home;
}

/**
 * Put a record up in the dock, which holds nothing but `into`.
 *
 * Every pane is a NEW pane with an id of its own, so what the cards of this
 * workspace remember of the old ones (`slot`, `home`) is put on the new ids. An
 * id the record does not have is a pane that is gone, and it is renamed so that
 * no pane made later can be mistaken for it: the dock hands out the same small
 * numbers again and again.
 */
function put(api: DockviewApi, ws: WorkspaceId, a: Arrangement, into: Pane, goingTo?: string): void {
  const mayCome = (id: string): boolean => placeable(api, id);
  const joining = a.joining.filter(mayCome);
  // a pinned card of another project: the slot it remembers is in that one's
  const apart = (id: string): boolean => isPinnedPanel(id) && placeOf(cardOfPanel(id) ?? '') !== ws;
  const slotFor = (id: string): SlotRef | null => (apart(id) ? null : homeSlot(cardOfPanel(id) ?? ''));
  const comesHomeTo = new Set(joining.map((id) => slotFor(id)?.groupId));
  const mine = waitingFor(api.toJSON(), api, ws);
  const waiting = new Map(
    api.groups.filter((g) => mine.has(g.id) && inMainWindow(g) && g.panels.length === 0).map((g) => [g.id, g])
  );
  const out: Built = { panes: new Map(), waiting };
  const tree = pruneTree(a.tree, mayCome, (paneId) => comesHomeTo.has(paneId) || waiting.has(paneId));
  if (tree) build(api, tree, into, { width: api.width - areaWidthOnScreen(api), height: api.height }, out);
  for (const pane of panesOf(tree)) {
    const target = out.panes.get(pane.id);
    if (!target) continue;
    for (const id of pane.views) addStored(api, id, a.panels[id], target);
    const front = pane.front ?? pane.views[pane.views.length - 1];
    toFront(target.panels.find((p) => p.id === front) ?? target.panels[target.panels.length - 1]);
  }

  // who was in which pane, before the slots are put on the new ids: sessions
  // that shared a pane that is gone get ONE new pane between them
  const instead = new Map<string, Pane>();
  for (const id of joining) {
    const slot = slotFor(id);
    const known = slot ? out.panes.get(slot.groupId) : undefined;
    let target = known ?? (slot ? instead.get(slot.groupId) : undefined);
    if (!target) {
      const visible = api.groups.filter((g) => inWorkspace(g) && g.api.isVisible);
      const room = visible.find((g) => g.panels.length === 0);
      target =
        room ??
        (slot || apart(id) ? api.addGroup({ referenceGroup: visible[visible.length - 1], direction: 'right', skipSetActive: true }) : visible[0]) ??
        into;
      if (slot) instead.set(slot.groupId, target);
    }
    if (!target.api.isVisible) target.api.setVisible(true);
    const panel = addStored(api, id, a.panels[id], target);
    if (panel && !target.activePanel) toFront(panel);
  }

  const renamed = (slot: SlotRef | null): SlotRef | null => {
    if (!slot || slot.location !== 'grid') return slot;
    const now = out.panes.get(slot.groupId) ?? instead.get(slot.groupId);
    if (now) return { ...slot, groupId: now.id };
    return slot.groupId.startsWith('gone-') ? slot : { ...slot, groupId: `gone-${ws}-${slot.groupId}` };
  };
  for (const [cardId, place] of sessionStore.getWorkspaces()) {
    if (place !== ws) continue;
    const { slot, home } = sessionStore.getPresentation(cardId);
    if (slot || home) sessionStore.setPresentation(cardId, { slot: renamed(slot), home: renamed(home) });
  }

  // land in the session gone to, else in the one the user was last in
  // (one in a window of its own is gone to there, and this one shows as it was)
  const inOwnWindow = goingTo !== undefined && !!api.getPanel(sessionPanelId(goingTo)) && !isDocked(api, goingTo);
  const wanted = goingTo === undefined || inOwnWindow ? a.lastIn : sessionPanelId(goingTo);
  const land = wanted ? api.getPanel(wanted) : undefined;
  if (land && inMainWindow(land.group)) {
    land.api.setActive();
    return;
  }
  if (goingTo !== undefined && !inOwnWindow) return; // it is on its way: whoever asked brings it
  const first = api.groups.find((g) => inWorkspace(g) && g.api.isVisible && g.panels.length > 0);
  first?.activePanel?.api.setActive();
}

/**
 * Change what is on screen to `to`. False when it was there already.
 *
 * `goingTo`: the session the user is going to, which is the one to land in.
 */
export function showWorkspace(api: DockviewApi | null, to: WorkspaceId, goingTo?: string): boolean {
  const from = sessionStore.getState().showing;
  if (!api || from === to || sessionStore.isTearingDown() || isSwapping()) return false;
  // a card pinned a moment ago is in the area before the rest is taken down
  settlePinnedArea(api);
  console.log(`[workspace] showing ${to} (was ${from})`);
  let trigger: 'switch' | 'react' = 'react';
  during(() => {
    // a panel whose session has moved to another project since goes with it
    const strangers = new Set(sortOut(api, strangerTo(api, from, isKnown(from) ? from : to)));
    const left = withoutPanels(record(api, from), (id) => strangers.has(id));
    // a pane to stand on: the dock makes some OTHER pane the active one when
    // the active one goes, and with nothing else left that is a popped-out
    // window, which would come forward by itself
    const into = api.addGroup({ direction: 'left', skipSetActive: true });
    into.api.setActive();
    clearPanels(api, dockedIds(api));
    for (const g of [...api.groups]) {
      if (g === into || !inWorkspace(g) || g.panels.length > 0 || !g.api.isVisible) continue;
      api.removeGroup(g);
    }
    if (isKnown(from)) kept.set(from, left);
    const next = withPinned(api, gather(to), left);
    kept.delete(to);
    // before its cards are up: each of them asks for its own start
    updateStarts();
    sessionStore.setShowing(to);
    const layout = sessionStore.getLayout();
    // the mode is one for the whole app: changed meanwhile, it still has to act
    // on this workspace, and it let go of every maximize when it changed
    const changed = next.mode !== null && next.mode !== layout.mode;
    if (changed || (next.mode === null && layout.mode !== 'grid')) trigger = 'switch';
    sessionStore.setLayout(withArrangement(layout, changed ? null : next.maximized, next.restore));
    keepAreaWidth(api);
    try {
      put(api, to, next, into, goingTo);
    } catch (err) {
      // fail-open: what did come up is on screen, and every session is in the list
      console.error('[workspace] could not put all of it back', to, err);
    }
    // (beside the pinned area it stays: a project with nothing open still has its
    // side, unless a pinned card is maximized there)
    const alone = areaWidthOnScreen(api) > 0 && !fillsTheDock() && !api.groups.some((g) => g !== into && inWorkspace(g) && g.api.isVisible);
    if (into.panels.length === 0 && !alone && api.groups.includes(into) && canGo(api, into)) api.removeGroup(into);
  });
  split = true;
  lastDocked = null;
  noteInFront(api.activePanel);
  // somebody is on the way in, and brings a card of their own
  noView = goingTo !== undefined && !api.getPanel(sessionPanelId(goingTo)) ? to : null;
  didSwap(api, trigger);
  checkStartView(api);
  return true;
}

/**
 * The record of a workspace that is about to be shown, with the sessions that
 * have come to belong to it since they were put in another one.
 */
function gather(ws: WorkspaceId): Arrangement {
  let a = recordFor(ws);
  for (const [other, has] of [...kept]) {
    if (other === ws) continue;
    const mine = panelsIn(has).filter((id) => workspaceOfOwner(ownerOfPanel(id, has.panels[id]?.params)) === ws);
    if (mine.length === 0) continue;
    for (const id of mine) a = withJoining(a, id, has.panels[id]);
    kept.set(other, withoutPanels(has, (id) => mine.includes(id)));
  }
  // ...and leaves those that belong elsewhere by now to that workspace
  for (const id of panelsIn(a)) {
    const place = workspaceOfOwner(ownerOfPanel(id, a.panels[id]?.params));
    if (place === undefined || place === ws) continue;
    kept.set(place, withJoining(recordFor(place), id, a.panels[id]));
    a = withoutPanels(a, (x) => x === id);
  }
  return a;
}

// ── a project with nothing in it: its PM's card ─────────────────────────────

/** The project whose starting view does not come now: its PM was put away there, or a card is on its way in. */
let noView: WorkspaceId | null = null;
let viewTimer: ReturnType<typeof setTimeout> | undefined;
/** Long enough for a card that comes back when another one goes. */
export const START_VIEW_AFTER_MS = 120;
/** The PMs there have been in this run. */
const pms = new Set<string>();

/**
 * What is on screen may have changed. A project that shows nothing shows its
 * PM's card, alone and so at full size (issue 2254), the first one's when it has
 * several: one that was never arranged, and one where the user put away the last
 * card. Showing it does not start the PM. With no PM (issue 2352) it stays empty.
 */
export function checkStartView(api: DockviewApi | null): void {
  // at once, and not when the screen has settled: a project can be gone by then
  for (const id of sessionStore.getState().projects.flatMap(pmsOf)) pms.add(id);
  clearTimeout(viewTimer);
  viewTimer = setTimeout(() => startView(api), START_VIEW_AFTER_MS);
}

/**
 * A card was closed or folded away here. When it is a PM's own, that one does not
 * come straight back. Any other had arrived, however short it was here, so
 * nobody is on the way in any more.
 */
export function notePutAway(cardId: string): void {
  const { showing } = sessionStore.getState();
  if (isSwapping() || placeOf(cardId) !== showing) return;
  noView = sessionStore.isProjectPm(cardId) ? showing : null;
}

function startView(api: DockviewApi | null): void {
  if (!api || sessionStore.isTearingDown() || isSwapping()) return;
  dropGonePms();
  // not sorted yet, or a card is just being moved: look again
  if (sortedBy === null || hooks.moving() || isOpening(api)) return checkStartView(api);
  putNewPmsAway(api);
  const { projects, sessions, showing } = sessionStore.getState();
  if (api.groups.some((g) => inWorkspace(g) && g.api.isVisible && g.panels.length > 0)) {
    noView = null;
    return;
  }
  const here = projects.find((p) => p.id === showing);
  const cardId = here && pmsOf(here).find((id) => sessions.some((s) => s.id === id));
  if (cardId === undefined || noView === showing) return;
  // a Queue with nothing waiting is empty on purpose
  if (sessionStore.getLayout().mode === 'queue') return;
  // one of its cards is in a window of its own: that is where the user has it
  const apart = [...sessionStore.getWorkspaces()].some(([id, ws]) => ws === showing && api.getPanel(sessionPanelId(id)));
  if (apart) return;
  sessionStore.setPresentation(cardId, { ladder: 'expanded', unopened: false });
  addStored(api, sessionPanelId(cardId), undefined, anyPane(api))?.api.setActive();
}

/**
 * A PM that has not started and that the user never opened. Either it is put
 * away already, or nobody has put its card anywhere yet: it counts as on screen
 * and has no card in any workspace. `putNewPmsAway` waits for a screen that is
 * still, and a layout mode picked before that must not take it for an open card
 * (issue 2326).
 */
export function isNewPm(api: DockviewApi | null, cardId: string): boolean {
  const { sessions } = sessionStore.getState();
  if (!sessionStore.isProjectPm(cardId) || sessions.find((s) => s.id === cardId)?.status !== 'not-started') return false;
  const { ladder, unopened } = sessionStore.getPresentation(cardId);
  if (unopened) return true;
  const id = sessionPanelId(cardId);
  return ladder === 'expanded' && !api?.getPanel(id) && ![...kept.values()].some((a) => panelsIn(a).includes(id));
}

/**
 * A PM that main made has a row and no card. A card nobody has put anywhere
 * counts as on screen: it is put away until the user opens it, as a session
 * another session starts is (issue 1892).
 */
function putNewPmsAway(api: DockviewApi): void {
  for (const pm of sessionStore.getState().projects.flatMap(pmsOf)) {
    if (sessionStore.isUnopened(pm) || !isNewPm(api, pm)) continue;
    sessionStore.setPresentation(pm, { ladder: 'hidden', slot: null, unopened: true });
  }
}

/** A project was taken out of the list, and main took its PMs with it that nobody had written to; or the user removed one. */
function dropGonePms(): void {
  const { sessions } = sessionStore.getState();
  for (const cardId of pms) {
    if (sessionStore.isProjectPm(cardId) || sessions.some((s) => s.id === cardId)) continue;
    pms.delete(cardId);
    hooks.gone(cardId);
  }
}

// ── going to a session, and what may not move the screen ────────────────────

/** Show the workspace a session is in: every way of going to one on purpose. A pinned one is here already. */
export function goToWorkspaceOf(api: DockviewApi | null, cardId: string): boolean {
  const ws = workspaceOfOwner(cardId);
  return ws !== undefined && showWorkspace(api, ws, cardId);
}

/**
 * Show the workspace a NEW session in this folder will be in.
 *
 * By the folder alone, because no list has the session yet. When that turns out
 * wrong (a worktree nobody has read), `settleNew` puts it right.
 */
export function goToWorkspaceOfFolder(api: DockviewApi | null, folder: string): void {
  const { projects } = sessionStore.getState();
  showWorkspace(api, workspaceOfFolder(folder, projects), '');
}

/** Show a project's workspace as it was left: nobody is on the way in yet. */
export function goToWorkspace(api: DockviewApi | null, ws: WorkspaceId): void {
  if (isKnown(ws)) showWorkspace(api, ws);
}

/** A session card was just made: `settleNew` checks where it belongs once a list names it. */
export function noteNewCard(cardId: string): void {
  fresh.add(cardId);
}

/**
 * Bring a session's card back into a workspace that is NOT on screen: it asked
 * for the user there. Nothing on screen changes. It will be there, at the slot
 * it left, the next time that workspace is shown.
 *
 * False when it belongs to the workspace on screen, so the caller does it there.
 */
export function joinElsewhere(api: DockviewApi | null, cardId: string): boolean {
  const ws = workspaceOfOwner(cardId);
  if (!api || ws === undefined || ws === sessionStore.getState().showing) return false;
  const panelId = sessionPanelId(cardId);
  if (api.getPanel(panelId)) return true; // popped out, or still docked here: it has its place
  const a = recordFor(ws);
  const rung = sessionStore.getPresentation(cardId).ladder;
  sessionStore.setPresentation(cardId, { ladder: 'expanded', unopened: false });
  // one that is open there already stays where it is, unless it was in the tab
  // stack: coming back from that means going home to its own pane
  if (hasPanel(rung) && rung !== 'tabbed' && panelsIn(a).includes(panelId)) return true;
  kept.set(ws, withJoining(a, panelId));
  didChange();
  return true;
}

/**
 * A docked card whose project is not on screen goes to its own workspace: a
 * popped-out window was docked back while another project was showing, or a
 * session was unpinned there.
 */
export function sendToOwnWorkspace(api: DockviewApi, cardId: string, home: SlotRef | null): boolean {
  if (!sessionStore.isElsewhere(cardId) || !isDocked(api, cardId)) return false;
  const ws = placeOf(cardId);
  const panelId = sessionPanelId(cardId);
  const stored = readDock(api.toJSON()).panels[panelId];
  const there = recordFor(ws);
  // pinned from here, it still has the spot it had there
  if (!panelsIn(there).includes(panelId)) {
    kept.set(ws, withJoining(there, panelId, stored));
    // it was behind another tab here; there it has a place of its own
    if (sessionStore.getPresentation(cardId).ladder === 'tabbed') sessionStore.setPresentation(cardId, { ladder: 'expanded' });
  }
  sessionStore.setPresentation(cardId, { slot: home, poppedOut: false });
  during(() => {
    // it came home as the panel in front. Somebody else here has to be that
    // first, or the dock picks a pane by itself, and that may be a pop-out's
    const pane = api.getPanel(panelId)?.group;
    if (pane && pane.panels.length === 1 && api.activeGroup === pane) {
      const last = lastDocked === panelId ? undefined : api.getPanel(lastDocked ?? '');
      const next =
        last && inMainWindow(last.group) && last.group.api.isVisible
          ? last
          : api.groups.find((g) => g !== pane && inMainWindow(g) && g.api.isVisible && g.panels.length > 0)?.activePanel;
      if (next) next.api.setActive();
      else api.addGroup({ direction: 'left', skipSetActive: true }).api.setActive();
    }
    clearPanels(api, [panelId]);
  });
  // who is in front was not said while it went
  didSwap(api, 'react');
  return true;
}

/**
 * A NEW session's card in a workspace that is not on screen: its worktree took
 * minutes to build, and the user has gone to another project meanwhile.
 * False when that workspace is on screen by now, so the caller does it there.
 */
export function addElsewhere(ws: WorkspaceId, cardId: string, folder: string, title: string): boolean {
  if (ws === sessionStore.getState().showing) return false;
  sessionStore.setPresentation(cardId, { ladder: 'expanded', unopened: false });
  kept.set(
    ws,
    withJoining(recordFor(ws), sessionPanelId(cardId), {
      component: 'sessionCard',
      title,
      params: { cardId, folder, title },
    })
  );
  didChange();
  return true;
}

/**
 * A layout sweep was still moving cards when the user went to another project.
 * What it had left to do is done to the record, so the project is not found
 * half arranged. True when the card is not on screen, and this did it.
 */
export function moveElsewhere(api: DockviewApi, cardId: string, rung: Ladder): boolean {
  if (!sessionStore.isElsewhere(cardId) || isDocked(api, cardId)) return false;
  if (hasPanel(rung)) joinElsewhere(api, cardId);
  sessionStore.setPresentation(cardId, { ladder: rung });
  didChange();
  return true;
}

/** The theme changed. A file or Changes panel has it as a param, on screen or not. */
export function repaintElsewhere(colorScheme: string): void {
  patchPanels((_id, p) => (p.params && 'colorScheme' in p.params ? { ...p, params: { ...p.params, colorScheme } } : p));
}

/** A file was renamed. The panels on screen follow by themselves; these are not there to hear it. */
export function movedElsewhere(from: string, to: string): void {
  patchPanels((id, p) => {
    const path = p.params?.path;
    if (!isDocumentPanelId(id) || typeof path !== 'string') return p;
    const now = pathAfter(path, from, to);
    if (now === path) return p;
    renameDocumentPanel(id, now);
    return { ...p, params: { ...p.params, path: now } };
  });
}

function patchPanels(patch: (id: string, p: StoredPanel) => StoredPanel): void {
  for (const [ws, a] of kept) {
    kept.set(ws, { ...a, panels: Object.fromEntries(Object.entries(a.panels).map(([id, p]) => [id, patch(id, p)])) });
  }
}

/**
 * A session was unpinned: the spots it had in the other projects' workspaces go,
 * and where it was maximized the cards that were folded for it come back first.
 */
export function forgetPinnedSpots(api: DockviewApi, cardId: string): void {
  const own = placeOf(cardId);
  let changed = false;
  endMaximizeElsewhere(api, cardId);
  for (const [ws, a] of [...kept]) {
    if (ws === own) continue;
    const next = withoutPanels(a, (id) => id === sessionPanelId(cardId));
    changed ||= next !== a;
    kept.set(ws, next);
  }
  if (changed) didChange();
}

/**
 * This card is unpinned or closed. Where it was maximized in a project that is
 * not on screen, the cards that were folded for it come back there. Asked while
 * the card still has its rung: that says whether the maximize still stands.
 */
export function endMaximizeElsewhere(api: DockviewApi, cardId: string): void {
  for (const [ws, a] of [...kept]) if (a.maximized === cardId) undoMaximizeIn(api, ws, a, cardId);
}

/** The undo of a maximize, for a project that is not on screen: done to its record. */
function undoMaximizeIn(api: DockviewApi, ws: WorkspaceId, a: Arrangement, maximized: string): void {
  const mine = [...sessionStore.getWorkspaces()].filter(([, place]) => place === ws).map(([id]) => id);
  // (the maximized one may be another project's, pinned, or in no list any more)
  const cards = [...new Set([...mine, maximized])]
    .map((id) => ({ cardId: id, ladder: sessionStore.getPresentation(id).ladder, needsAttention: false, poppedOut: false }));
  const back = restorableRungs({ mode: 'grid', maximized: a.maximized, restore: a.restore }, cards);
  kept.set(ws, { ...a, maximized: null, restore: {} });
  for (const [id, rung] of Object.entries(back)) {
    if (sessionStore.getPresentation(id).ladder !== rung) moveElsewhere(api, id, rung);
  }
}

/** A card was closed: it is in no workspace any more. */
export function forgetInWorkspaces(cardId: string): void {
  fresh.delete(cardId);
  let changed = false;
  for (const [ws, a] of [...kept]) {
    const next = withoutPanels(a, (id) => id === sessionPanelId(cardId));
    if (next === a) continue;
    kept.set(ws, next);
    changed = true;
  }
  if (changed) didChange();
}

/**
 * A panel that is open in a workspace not on screen, brought to this one: a
 * file is open once, whichever project it was asked for from. Null when no
 * record holds it.
 */
export function bringPanel(api: DockviewApi, panelId: string, into: () => Pane): IDockviewPanel | null {
  for (const [ws, a] of kept) {
    const stored = a.panels[panelId];
    if (!stored || !panelsIn(a).includes(panelId)) continue;
    kept.set(ws, withoutPanels(a, (id) => id === panelId));
    const panel = addStored(api, panelId, stored, into());
    didChange();
    return panel;
  }
  return null;
}

// ── projects that come and go, and the one-time split ───────────────────────

/**
 * Sort the cards by project again when the PROJECTS changed: one was opened or
 * taken out of the list, or this is the first time the lists are in, which is
 * the one-time upgrade when the workspace has never been split.
 *
 * A session that changed project by itself is NOT a reason: a card does not
 * leave the screen under the user. It goes with the next switch.
 *
 * It follows the session the user is in. If that is now in another workspace,
 * that is the one shown.
 */
export function settleProjects(api: DockviewApi | null): void {
  const { projectsRead, projects, sessions, showing } = sessionStore.getState();
  if (!api || !projectsRead || sessionStore.isTearingDown() || isSwapping()) return;
  // no session list yet: every card on screen would look like it is in none
  if (sessions.length === 0 && dockedIds(api).some((id) => cardOfPanel(id))) return;
  const now = projects.map((p) => p.id).sort().join('|');
  if (now === sortedBy) return;
  // a saved pop-out has no window yet, and the pane it left is not known for
  // that before it has one
  if (isOpening(api) && retries < MAX_RETRIES) {
    clearTimeout(retry);
    retry = setTimeout(() => {
      retries += 1;
      settleProjects(api);
    }, RETRY_MS);
    return;
  }
  sortedBy = now;
  split = true;
  // a project that was taken out of the list: its sessions are in Home now
  for (const [ws, a] of [...kept]) {
    if (isKnown(ws)) continue;
    kept.delete(ws);
    for (const id of panelsIn(a)) {
      if (isPinnedPanel(id)) continue; // on screen, and only its spot here goes
      const place = workspaceOfOwner(ownerOfPanel(id, a.panels[id]?.params)) ?? HOME;
      if (place !== showing) kept.set(place, withJoining(recordFor(place), id, a.panels[id]));
      else if (stillOpen(id)) addStored(api, id, a.panels[id], anyPane(api));
    }
  }
  const to = whereTheUserIs(api) ?? (isKnown(showing) ? showing : HOME);
  splitMaximize(to);
  if (to !== showing) {
    showWorkspace(api, to);
    return;
  }
  const strangers = sortOut(api, strangerTo(api, showing));
  clearPanels(api, strangers);
  if (strangers.length > 0) didSwap(api, 'react');
  else didChange();
}

/**
 * The workspace of the session the user is in, going by what is on screen in
 * the main window: the card in front, or with a pop-out in front, the project
 * of that one if it has a card here, or else what the first pane shows.
 */
function whereTheUserIs(api: DockviewApi): WorkspaceId | undefined {
  const placeOfPanel = (p: IDockviewPanel | undefined): WorkspaceId | undefined =>
    workspaceOfOwner(p && ownerOfPanel(p.id, p.params));
  const panes = api.groups.filter((g) => inMainWindow(g) && g.api.isVisible);
  const here = new Set(panes.flatMap((g) => g.panels).map(placeOfPanel));
  const last = api.getPanel(lastDocked ?? '');
  const candidates = [api.activePanel, last && inMainWindow(last.group) ? last : undefined, ...panes.map((g) => g.activePanel)];
  return candidates.map(placeOfPanel).find((ws) => ws !== undefined && here.has(ws));
}

function anyPane(api: DockviewApi): Pane {
  return (
    api.groups.find((g) => inWorkspace(g) && g.api.isVisible) ??
    api.addGroup({ direction: 'left', skipSetActive: true })
  );
}

/**
 * A standing maximize folded every other card away, the other projects' too.
 * They get their rung back, in their own workspace; the maximize stays with the
 * project it was made in.
 */
function splitMaximize(stays: WorkspaceId): void {
  const layout = sessionStore.getLayout();
  if (!layout.maximized || placeOf(layout.maximized) !== stays) return;
  const restore = { ...layout.restore };
  for (const [cardId, rung] of Object.entries(layout.restore)) {
    const ws = placeOf(cardId);
    if (ws === stays || sessionStore.isPinned(cardId)) continue;
    delete restore[cardId];
    if (!hasPanel(rung) || hasPanel(sessionStore.getPresentation(cardId).ladder)) continue;
    sessionStore.setPresentation(cardId, { ladder: 'expanded' });
    kept.set(ws, withJoining(recordFor(ws), sessionPanelId(cardId)));
  }
  sessionStore.setLayout(withArrangement(layout, layout.maximized, restore));
}

/**
 * The lists have named a session that was made a moment ago. When it belongs to
 * another workspace than the one it was put in, the user follows it there if it
 * is the one they are in; they made it. Otherwise it goes by itself.
 */
export function settleNew(api: DockviewApi | null): void {
  if (!api || fresh.size === 0 || isSwapping() || sessionStore.isTearingDown()) return;
  for (const cardId of [...fresh]) {
    const row = sessionStore.getState().sessions.find((s) => s.id === cardId);
    if (!row || (!row.liveId && !row.repoKey)) continue; // no answer from git yet
    fresh.delete(cardId);
    if (!sessionStore.isElsewhere(cardId) || !isDocked(api, cardId)) continue;
    if (api.activePanel?.id === sessionPanelId(cardId)) goToWorkspaceOf(api, cardId);
    else sendToOwnWorkspace(api, cardId, null);
  }
}

// ── the workspace file ──────────────────────────────────────────────────────

/** Null until the first sort: what is on screen is not split yet, and must not be saved as if it were. */
export function savedWorkspaces(): SavedWorkspaces | null {
  if (!split) return null;
  const out = [...kept].filter(([, a]) => !isBare(a) || a.tree !== null);
  return { showing: sessionStore.getState().showing, kept: Object.fromEntries(out) };
}

/** What the file had. The dock already holds the workspace that was on screen. */
export function openWorkspaces(saved: SavedWorkspaces | null): void {
  kept.clear();
  if (!saved) return;
  split = true;
  for (const [ws, a] of Object.entries(saved.kept)) kept.set(ws, a);
  offScreen.restored(
    [...kept.values()]
      .flatMap(panelsIn)
      .map(cardOfPanel)
      .filter((id): id is string => id !== undefined && !sessionStore.isPinned(id))
  );
  sessionStore.setShowing(saved.showing);
}
