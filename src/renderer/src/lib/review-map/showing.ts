// Which cards have their Review map on screen right now (issue 1116, found in
// review).
//
// The tab is greyed while the folder has nothing uncommitted (§5.36: "disabled
// until the session has changed something"), and the strip drops a card back to
// its first tab when the selected one greys. Without this, a session that
// committed while you were reading the map threw you onto the Session tab, and
// one failed status poll (git holding `index.lock`) unmounted the map and
// rebuilt it from scratch. So a map that is SHOWING keeps its tab; the pane says
// "nothing to map" itself on the next draw.
//
// A module rather than a `PanelContext` field: the context is a contract every
// panel shares, and this is one panel's business. Not reactive, and it does not
// need to be: the pane marks itself on mount, before any later poll can grey it.
const showing = new Set<string>();

export function markMapShowing(cardId: string | undefined, on: boolean): void {
  if (!cardId) return;
  if (on) showing.add(cardId);
  else showing.delete(cardId);
}

export function isMapShowing(cardId: string | undefined): boolean {
  return cardId !== undefined && showing.has(cardId);
}
