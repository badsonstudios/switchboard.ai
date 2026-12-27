/**
 * The ui-blob key for which card dispatched which (`renderer/lib/dispatch-lineage`).
 *
 * SHARED because both sides read it, as with `effortKey`: the window writes it,
 * and main tells a session what its own menu offers (issue 2259).
 */
export const LINEAGE_KEY = 'dispatchLineage';

/** Was this card dispatched by another one? Out of the ui blob; false for anything malformed. */
export function dispatchedIn(ui: unknown, cardId: string): boolean {
  const all = ui && typeof ui === 'object' ? (ui as Record<string, unknown>)[LINEAGE_KEY] : undefined;
  if (!all || typeof all !== 'object' || Array.isArray(all) || !Object.hasOwn(all, cardId)) return false;
  const by = (all as Record<string, unknown>)[cardId];
  return typeof by === 'string' && by !== '' && by !== cardId;
}
