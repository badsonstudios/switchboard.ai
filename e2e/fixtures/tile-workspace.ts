// A tiled workspace of many visible session cards, for the relaunch tests of
// issue 2040 (`e2e/staggered-relaunch.spec.ts`) and its measurement probe
// (`spike/probes/2040/`).
//
// Made the way `split.spec.ts` makes its two groups: boot once with ONE real
// card, then doctor the saved file — clone the card, tile the layout — and boot
// again. The persisted layout is a supported entry point and is what a real
// user's workspace restores from anyway.
import { randomUUID } from 'crypto';
import { PersistedGridNode, persistedLayout, readWorkspaceFile, writeWorkspaceFile } from './app';

/** the fields that tie a card to ITS conversation; a clone starts a fresh one */
const CONVERSATION_FIELDS = [
  'nativeSessionId',
  'nativeSessionLineage',
  'conversationSettings',
  'cededNativeIds',
  'leftNativeId',
  'taskLabel',
];

/**
 * Rewrite a one-card workspace into `count` cards tiled two rows deep, each in
 * its own group, so every one is on screen when the app comes back. The first
 * card keeps its conversation; the clones start fresh ones (two cards may not
 * hold the same conversation). The first group is the active one.
 *
 * Returns the card ids, first card first.
 */
export function tileWorkspace(home: string, count: number): string[] {
  const ws = readWorkspaceFile(home);
  const layout = persistedLayout(ws);
  const sessions = (ws as unknown as { sessions?: Array<Record<string, unknown>> }).sessions ?? [];
  if (sessions.length !== 1) throw new Error(`tileWorkspace wants a one-card workspace, got ${sessions.length}`);
  const original = sessions[0];
  const origPanel = layout.panels?.[`session-${String(original.id)}`];
  if (!origPanel) throw new Error('the card is not in the saved layout');

  const ids = [String(original.id)];
  for (let i = 1; i < count; i++) ids.push(randomUUID());
  const identity = original.identity as Record<string, unknown>;
  (ws as unknown as { sessions: unknown[] }).sessions = ids.map((id, i) => {
    const rec: Record<string, unknown> = {
      ...original,
      id,
      identity: { ...identity, title: `tile ${i + 1}` },
      layoutSlot: i,
    };
    if (i > 0) for (const k of CONVERSATION_FIELDS) delete rec[k];
    return rec;
  });

  const panels: Record<string, { id?: string; params?: Record<string, unknown> }> = {};
  ids.forEach((id, i) => {
    panels[`session-${id}`] = {
      ...origPanel,
      id: `session-${id}`,
      params: { ...(origPanel.params ?? {}), cardId: id, title: `tile ${i + 1}` },
    };
  });
  layout.panels = panels;

  const width = layout.grid.width;
  const height = layout.grid.height ?? 600;
  const perRow = Math.ceil(count / 2);
  const leaf = (n: number): PersistedGridNode => ({
    type: 'leaf',
    size: Math.floor(width / perRow),
    data: { views: [`session-${ids[n]}`], activeView: `session-${ids[n]}`, id: String(n + 1) },
  });
  const row = (from: number): PersistedGridNode => ({
    type: 'branch',
    size: Math.floor(height / 2),
    data: Array.from({ length: Math.min(perRow, count - from) }, (_, k) => leaf(from + k)),
  });
  layout.grid.orientation = 'VERTICAL';
  layout.grid.root = { type: 'branch', data: count > perRow ? [row(0), row(perRow)] : [row(0)] };
  (layout as unknown as { activeGroup?: string }).activeGroup = '1';
  writeWorkspaceFile(home, ws);
  return ids;
}
