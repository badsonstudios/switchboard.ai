// WHAT A WORKSPACE REMEMBERS while it is not on screen (issue 2252, DESIGN
// §5.40 part I): which cards and file panels it has open, where each one sits
// and how big it is, which are stacked as tabs and which tab is in front, and
// the one the user was last in.
//
// The dock holds ONE workspace at a time, the one on screen, and says what it
// holds as JSON. This module turns that JSON into a record, takes records
// apart by project, and reads them back from the workspace file. It touches no
// panel: `components/grid-workspaces.ts` does.
//
// OUR OWN TREE and not dockview's JSON, for two reasons. `api.fromJSON`, the
// only thing that takes that JSON back, closes every popped-out window on the
// way, and a pop-out has to stay put through a switch. And a tree taken apart
// by project has to be tidied, which is easier to get right on a shape that
// says what it means.
import type { Ladder } from './presentation';

export interface PaneLeaf {
  kind: 'pane';
  /** the dock's own id for the pane when it was recorded: what a card's
   *  remembered slot names it by */
  id: string;
  /** panel ids, in tab order */
  views: string[];
  /** the tab in front */
  front?: string;
  /** along the split it is in */
  size: number;
}
export interface PaneSplit {
  kind: 'split';
  /** `row` stands its children side by side, `column` one above the other */
  dir: 'row' | 'column';
  size: number;
  children: PaneNode[];
}
export type PaneNode = PaneLeaf | PaneSplit;

export interface StoredPanel {
  component: string;
  title?: string;
  params?: Record<string, unknown>;
}

export interface Arrangement {
  tree: PaneNode | null;
  panels: Record<string, StoredPanel>;
  /** the panel the user was last in */
  lastIn: string | null;
  /**
   * Panels that come in the next time it is shown: a session that asked for
   * the user meanwhile, a popped-out one that was docked back. They have no
   * pane yet, only the slot their card remembers.
   */
  joining: string[];
  /** the layout mode it was last on screen in; null = never shown yet */
  mode: string | null;
  /** §5.8's maximize, which belongs to the cards it folded away */
  maximized: string | null;
  restore: Record<string, Ladder>;
}

export const emptyArrangement = (): Arrangement => ({
  tree: null,
  panels: {},
  lastIn: null,
  joining: [],
  mode: null,
  maximized: null,
  restore: {},
});

export const sessionPanelId = (cardId: string): string => `session-${cardId}`;
export const cardOfPanel = (panelId: string): string | undefined => /^session-(.+)$/.exec(panelId)?.[1];

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const sizeOf = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);

/**
 * The session a panel goes with. A Files or Changes panel goes with the session
 * it was opened from; one opened from none (File > Open file) has no owner and
 * stays in the workspace it is in.
 */
export function ownerOfPanel(panelId: string, params: Record<string, unknown> | undefined): string | undefined {
  const card = cardOfPanel(panelId) ?? /^(?:diff|allchanges)-(.+)$/.exec(panelId)?.[1];
  if (card) return card;
  const target = params?.target;
  return str(params?.sessionId) ?? (isRecord(target) ? str(target.attributionCardId) : undefined);
}

// ── the tree ────────────────────────────────────────────────────────────────

function readNode(node: unknown, dir: 'row' | 'column'): PaneNode | null {
  if (!isRecord(node)) return null;
  const size = sizeOf(node.size);
  if (node.type === 'branch') {
    if (!Array.isArray(node.data)) return null;
    const under = dir === 'row' ? 'column' : 'row';
    const children = node.data.map((c) => readNode(c, under)).filter((c): c is PaneNode => c !== null);
    return { kind: 'split', dir, size, children };
  }
  if (!isRecord(node.data)) return null;
  const id = str(node.data.id);
  if (!id) return null;
  const views = Array.isArray(node.data.views) ? node.data.views.filter((v): v is string => typeof v === 'string') : [];
  const front = str(node.data.activeView);
  return { kind: 'pane', id, views, size, ...(front && views.includes(front) ? { front } : {}) };
}

/**
 * Take out what is not kept, and close the gaps: a split with one child left is
 * that child, and a split inside another of the same direction is part of it.
 */
function tidy(node: PaneNode, keepsPane: (id: string) => boolean): PaneNode | null {
  if (node.kind === 'pane') return node.views.length > 0 || keepsPane(node.id) ? node : null;
  const children: PaneNode[] = [];
  for (const child of node.children) {
    const c = tidy(child, keepsPane);
    if (!c) continue;
    if (c.kind === 'split' && c.dir === node.dir) {
      const total = c.children.reduce((n, x) => n + x.size, 0);
      for (const x of c.children) children.push({ ...x, size: total > 0 ? (x.size * c.size) / total : c.size / c.children.length });
    } else children.push(c);
  }
  if (children.length === 0) return null;
  if (children.length === 1) return { ...children[0], size: node.size };
  return { ...node, children };
}

/** The tree with only the panels `keeps` says yes to. `keepsPane`: a pane that stays though it is empty. */
export function pruneTree(
  tree: PaneNode | null,
  keeps: (panelId: string) => boolean,
  keepsPane: (paneId: string) => boolean = () => false
): PaneNode | null {
  if (!tree) return null;
  const cut = (node: PaneNode): PaneNode => {
    if (node.kind === 'split') return { ...node, children: node.children.map(cut) };
    const views = node.views.filter(keeps);
    const { front, ...rest } = node;
    return { ...rest, views, ...(front && views.includes(front) ? { front } : {}) };
  };
  return tidy(cut(tree), keepsPane);
}

export function panesOf(tree: PaneNode | null): PaneLeaf[] {
  if (!tree) return [];
  return tree.kind === 'pane' ? [tree] : tree.children.flatMap(panesOf);
}

/** Every panel a record holds, placed or waiting to come in. */
export function panelsIn(a: Arrangement): string[] {
  return [...new Set([...panesOf(a.tree).flatMap((p) => p.views), ...a.joining])];
}

/**
 * The panels whose session is to run though the record is not on screen: the tab
 * in front of each pane, and every one that is to come in, also where that will
 * be behind another tab. It asked for the user, or came over from another
 * workspace, and it may not sit stopped for that. `isOpen`: a card that
 * was folded away meanwhile is not put up (`grid-workspaces`' `put`).
 */
export function inViewIn(a: Arrangement, isOpen: (panelId: string) => boolean): string[] {
  const fronts = panesOf(a.tree).map((p) => {
    const front = p.front ?? p.views[p.views.length - 1];
    const open = p.views.filter(isOpen);
    return open.includes(front) ? front : open[open.length - 1];
  });
  return [...new Set([...fronts.filter((id) => id !== undefined), ...a.joining.filter(isOpen)])];
}

// ── the dock's JSON ─────────────────────────────────────────────────────────

/** What the dock holds in the main window: popped-out windows are not in it. */
export interface DockContents {
  tree: PaneNode | null;
  panels: Record<string, StoredPanel>;
}

export function readDock(json: unknown): DockContents {
  const none: DockContents = { tree: null, panels: {} };
  if (!isRecord(json) || !isRecord(json.grid)) return none;
  const raw = readNode(json.grid.root, json.grid.orientation === 'VERTICAL' ? 'column' : 'row');
  if (!raw) return none;
  const all = isRecord(json.panels) ? json.panels : {};
  const panels: Record<string, StoredPanel> = {};
  for (const id of panesOf(raw).flatMap((p) => p.views)) {
    const p = all[id];
    const component = isRecord(p) ? str(p.contentComponent) : undefined;
    if (!isRecord(p) || !component) continue;
    const title = str(p.title);
    panels[id] = { component, ...(title ? { title } : {}), ...(isRecord(p.params) ? { params: p.params } : {}) };
  }
  return { tree: raw, panels };
}

/**
 * The panes that wait, empty and out of sight, for a popped-out window to come
 * home: pane id -> the panels in that window.
 */
export function waitingPanes(json: unknown): Map<string, string[]> {
  const out = new Map<string, string[]>();
  if (!isRecord(json) || !Array.isArray(json.popoutGroups)) return out;
  for (const p of json.popoutGroups) {
    if (!isRecord(p)) continue;
    const pane = str(p.gridReferenceGroup);
    if (!pane) continue;
    const nested = isRecord(p.grid) ? readNode(p.grid.root, 'row') : null;
    const own = isRecord(p.data) && Array.isArray(p.data.views) ? p.data.views : [];
    const views = nested ? panesOf(nested).flatMap((x) => x.views) : own.filter((v): v is string => typeof v === 'string');
    out.set(pane, [...(out.get(pane) ?? []), ...views]);
  }
  return out;
}

// ── records ─────────────────────────────────────────────────────────────────

/** The part of what the dock holds that `keeps` says yes to, as a record. */
export function recordOf(
  dock: DockContents,
  keeps: (panelId: string) => boolean,
  keepsPane: (paneId: string) => boolean = () => false
): Arrangement {
  const tree = pruneTree(dock.tree, keeps, keepsPane);
  const panels: Record<string, StoredPanel> = {};
  for (const id of panesOf(tree).flatMap((p) => p.views)) if (dock.panels[id]) panels[id] = dock.panels[id];
  return { ...emptyArrangement(), tree, panels };
}

/** Take panels out of a record. The same object when it held none of them. */
export function withoutPanels(a: Arrangement, gone: (panelId: string) => boolean): Arrangement {
  const held = panelsIn(a).filter(gone);
  const cards = [...Object.keys(a.restore), ...(a.maximized ? [a.maximized] : [])];
  const goneCards = cards.filter((id) => gone(sessionPanelId(id)));
  if (held.length === 0 && goneCards.length === 0) return a;
  const panels = Object.fromEntries(Object.entries(a.panels).filter(([id]) => !gone(id)));
  const maximized = a.maximized && goneCards.includes(a.maximized) ? null : a.maximized;
  // a pane that was empty already is waiting for a popped-out window: it stays
  const waiting = new Set(panesOf(a.tree).filter((p) => p.views.length === 0).map((p) => p.id));
  return {
    ...a,
    tree: pruneTree(a.tree, (id) => !gone(id), (id) => waiting.has(id)),
    panels,
    joining: a.joining.filter((id) => !gone(id)),
    lastIn: a.lastIn && gone(a.lastIn) ? null : a.lastIn,
    maximized,
    // the snapshot belongs to the maximize: losing one loses the other
    restore: maximized
      ? Object.fromEntries(Object.entries(a.restore).filter(([id]) => !goneCards.includes(id)))
      : {},
  };
}

/** Have a panel come in the next time the record is shown. */
export function withJoining(a: Arrangement, panelId: string, stored?: StoredPanel): Arrangement {
  const cut = withoutPanels(a, (id) => id === panelId);
  const panel = stored ?? a.panels[panelId];
  return {
    ...cut,
    // a maximize the panel had a part in stays: it is coming back, not leaving
    maximized: a.maximized,
    restore: a.restore,
    joining: [...cut.joining, panelId],
    panels: panel ? { ...cut.panels, [panelId]: panel } : cut.panels,
  };
}

/** Is there nothing in it, now or to come? */
export const isBare = (a: Arrangement): boolean => panelsIn(a).length === 0 && !a.maximized;

// ── the workspace file ──────────────────────────────────────────────────────

export interface SavedWorkspaces {
  /** the workspace on screen: its cards are in the saved layout, not here */
  showing: string;
  kept: Record<string, Arrangement>;
}

function loadNode(v: unknown): PaneNode | null {
  if (!isRecord(v)) return null;
  const size = sizeOf(v.size);
  if (v.kind === 'split') {
    if (!Array.isArray(v.children)) return null;
    const children = v.children.map(loadNode).filter((c): c is PaneNode => c !== null);
    return { kind: 'split', dir: v.dir === 'column' ? 'column' : 'row', size, children };
  }
  const id = str(v.id);
  if (v.kind !== 'pane' || !id) return null;
  const views = Array.isArray(v.views) ? v.views.filter((x): x is string => typeof x === 'string') : [];
  const front = str(v.front);
  return { kind: 'pane', id, views, size, ...(front ? { front } : {}) };
}

const LADDERS: readonly unknown[] = ['expanded', 'collapsed', 'tabbed', 'hidden'];

/** One record off a hand-editable file. `keeps`: the panels that are coming back. */
function loadArrangement(raw: unknown, keeps: (panelId: string) => boolean): Arrangement {
  if (!isRecord(raw)) return emptyArrangement();
  const panels: Record<string, StoredPanel> = {};
  for (const [id, p] of Object.entries(isRecord(raw.panels) ? raw.panels : {})) {
    const component = isRecord(p) ? str(p.component) : undefined;
    if (!isRecord(p) || !component || !keeps(id)) continue;
    const title = str(p.title);
    panels[id] = { component, ...(title ? { title } : {}), ...(isRecord(p.params) ? { params: p.params } : {}) };
  }
  const maximized = str(raw.maximized) ?? null;
  const restore = Object.fromEntries(
    Object.entries(isRecord(raw.restore) ? raw.restore : {}).filter((e): e is [string, Ladder] => LADDERS.includes(e[1]))
  );
  const read: Arrangement = {
    // an empty pane stays: a popped-out window may be waiting to come back to it
    tree: loadNode(raw.tree),
    panels,
    lastIn: str(raw.lastIn) ?? null,
    joining: Array.isArray(raw.joining) ? raw.joining.filter((x): x is string => typeof x === 'string') : [],
    mode: str(raw.mode) ?? null,
    maximized,
    restore: maximized ? restore : {},
  };
  const cut = withoutPanels(read, (id) => !keeps(id));
  return cut === read ? { ...read, tree: pruneTree(read.tree, () => true, () => true) } : cut;
}

/** Null when the file has none yet: today's one workspace is still to be split. */
export function loadWorkspaces(raw: unknown, keeps: (panelId: string) => boolean): SavedWorkspaces | null {
  if (!isRecord(raw)) return null;
  const showing = str(raw.showing);
  if (!showing) return null;
  const kept = Object.entries(isRecord(raw.kept) ? raw.kept : {}).filter(([id]) => id !== showing);
  return { showing, kept: Object.fromEntries(kept.map(([id, a]) => [id, loadArrangement(a, keeps)])) };
}
