/**
 * Is this card a PM the user closed for now (issue 2432)? Out of the ui blob, where the
 * window saves it with the card (`renderer/lib/presentation`); false for anything malformed.
 *
 * SHARED for the reason `dispatchedIn` is: the window writes it, and main asks at launch,
 * because a PM the user closed is not opened again by a restart.
 */
export function keptClosedIn(ui: unknown, cardId: string): boolean {
  const at = (from: unknown, key: string): unknown =>
    from && typeof from === 'object' && Object.hasOwn(from, key) ? (from as Record<string, unknown>)[key] : undefined;
  return at(at(at(ui, PRESENTATION_KEY), cardId), 'keptClosed') === true;
}

/** The ui-blob key for how each card is shown. */
export const PRESENTATION_KEY = 'presentation';
