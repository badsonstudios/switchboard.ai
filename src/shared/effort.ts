// How hard the model thinks (#1115): the NEUTRAL half.
//
// What `sessions:effort` answers. Reading and setting it is a provider
// control (E40 item 04, #1287): Claude's verbs and the readers of their
// answers are `main/providers/claude-effort.ts`, which has the measured
// contract.

/** What `sessions:effort` answers, inside a success verdict's `response`. */
export interface EffortState {
  /** the level in force, or `null` when this session's model has none */
  effort: string | null;
  /** the levels this session's model accepts, lowest first, from the CLI */
  levels: string[];
}

/**
 * The ui-blob key a card's effort level is kept under: picked on its chip, or
 * the one a `start_session` asked for and the session confirmed (issue 1860).
 *
 * SHARED because both sides read it (issue 1875). The window writes it; main
 * reads it from the persisted blob when the card's session is spawned and
 * puts the level back before the session's first turn.
 */
export const effortKey = (cardId: string): string => `effort.${cardId}`;

/** The level a card keeps, out of the ui blob; undefined for none or anything malformed. */
export function savedEffortIn(ui: unknown, cardId: string): string | undefined {
  if (!ui || typeof ui !== 'object' || Array.isArray(ui) || !cardId) return undefined;
  const v = (ui as Record<string, unknown>)[effortKey(cardId)];
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}
