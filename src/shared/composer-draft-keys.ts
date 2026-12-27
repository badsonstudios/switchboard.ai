// Where a card's unsent text is in the ui blob. The window owns it
// (`lib/composer-draft`); main puts words there once, in the upgrade (issue 2260).

/** One key per card, and the text behind it. */
export const draftKeyOf = (cardId: string): string => `composerDraft.${cardId}`;

/** No longer one is kept: `lib/composer-draft` says why. */
export const MAX_DRAFT_CHARS = 100_000;
