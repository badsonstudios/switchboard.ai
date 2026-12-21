// Whose folder the Explorer shows (E43 step 1, DESIGN §5.37). Pure.
//
// It follows the focused session. The picker in its session row is an OVERRIDE
// made under one focus, and it ends when focus moves to another session: "follow
// the focused session" is the rule, and a pick that outlived it would leave the
// tree on a folder nobody is working with.

export interface ExplorerPick {
  /** the session to browse instead */
  readonly cardId: string;
  /** the session that was focused when it was picked */
  readonly under: string | null;
}

/** The pick, or null once focus has moved on. */
export function livePick(pick: ExplorerPick | null, focused: string | null): ExplorerPick | null {
  return pick && pick.under === focused ? pick : null;
}

/** The session whose folder to show, or null when there is none to show. */
export function explorerTarget<S extends { id: string }>(
  sessions: readonly S[],
  focused: string | null,
  pick: ExplorerPick | null
): S | null {
  const find = (id: string | null | undefined): S | undefined =>
    id ? sessions.find((s) => s.id === id) : undefined;
  // a picked session that has since closed falls back to the focused one
  return find(livePick(pick, focused)?.cardId) ?? find(focused) ?? null;
}
