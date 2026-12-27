// The one impure edge of presentation state (P2-E15-08): the ui blob on one
// side, the store on the other. Kept out of both — lib/presentation.ts stays
// pure so its rules are testable, and the store stays free of the preload
// bridge (P2-E15-07's whole point).
//
// Call this ONCE, after loadUiState() and before anything can write: an early
// setPresentation would persist an empty blob over the saved one.
import { sessionStore } from '../store/session-store';
import { loadPresentation, persistablePresentation, PRESENTATION_KEY } from './presentation';
import { FOCUS_POLICY_KEY, loadFocusBook } from './focus-policy';
import { LAYOUT_KEY, loadLayout } from './layout-mode';
import { loadPins, PIN_KEY } from './pinning';
import { PLAIN_ORDER_KEY, plainOrderFrom } from './rail-order';
import { firstPlainOrder, OLD_ORDER_KEY, unansweredFolders, type OldArrangement } from './plain-order';
import { LINEAGE_KEY, loadLineage } from './dispatch-lineage';
import { DISPATCH_RETIRE_KEY } from './dispatch-ephemeral';
import type { OrderFrom } from '../../../shared/upgrade';
import { uiAll, uiDelete, uiGet, uiSet } from './ui-state';

/** Where the removed "on submit" setting used to live (#1485). */
export const RETIRED_SUBMIT_POLICY_KEY = 'presentationPolicy';

export function initPresentation(): void {
  const { map, legacyKeys } = loadPresentation(uiAll());
  sessionStore.initPresentation(map);
  sessionStore.setPresentationPersister((blob) => uiSet(PRESENTATION_KEY, blob));
  // #1485: THE "ON SUBMIT" SETTING IS GONE. It folded a card away when you
  // sent it a prompt, and a workspace saved by an older build may still hold
  // it (the owner's had "Collapse on submit" on one group for weeks without
  // having chosen it). Forgotten here, once, so no later build can read it back.
  if (uiGet<unknown>(RETIRED_SUBMIT_POLICY_KEY, null) !== null) {
    uiDelete([RETIRED_SUBMIT_POLICY_KEY]);
  }
  // §5.8's FOCUS-STEALING policy (P2-E9-10) rides the same edge, and must be
  // seeded in the same pass: a policy read before the blob has loaded answers `smart` for a user who chose
  // `urgent`, and the very first session to finish would take the cursor out of
  // whatever they were typing in — the one thing that setting exists to stop.
  sessionStore.initFocusPolicies(loadFocusBook(uiGet<unknown>(FOCUS_POLICY_KEY, null)));
  sessionStore.setFocusPolicyPersister((blob) => {
    if (blob) uiSet(FOCUS_POLICY_KEY, blob);
    else uiDelete([FOCUS_POLICY_KEY]);
  });
  // §5.8's layout MODE (P2-E9-07) rides the same edge and is seeded in the same
  // pass: the grid restores its cards from the saved dockview layout at boot,
  // and a mode read after that would have the workspace briefly arranged one
  // way and then swept into another in front of the user.
  sessionStore.initLayout(loadLayout(uiGet<unknown>(LAYOUT_KEY, null)));
  sessionStore.setLayoutPersister((blob) => {
    if (blob) uiSet(LAYOUT_KEY, blob);
    else uiDelete([LAYOUT_KEY]);
  });
  // §5.8's PINNING contract (P2-E9-09) rides the same edge and is seeded in the
  // same pass. Seeding EARLY matters here in a way it does not for the three
  // above: rail order is derived from the pins, so a pin that arrived after the
  // first session list would paint the rail — and number Ctrl+1..9 — in the
  // unpinned order and reshuffle it in front of the user a moment later.
  //
  // That is a nicety rather than the guarantee, and worth being honest about:
  // this runs inside `loadUiState().then(...)` while the first session refresh
  // is a separate effect, so nothing ORDERS the two. The actual guarantee is the
  // store's derive — `set()` recomputes rail order on a `pinned` write as well
  // as on a `sessions` one, so whichever lands second, the order is right.
  sessionStore.initPins(loadPins(uiGet<unknown>(PIN_KEY, null)));
  sessionStore.setPinPersister((blob) => {
    if (blob) uiSet(PIN_KEY, blob);
    else uiDelete([PIN_KEY]);
  });
  // THE ORDER OF THE PLAIN SESSIONS (#559) rides the same edge, and is seeded
  // here for the pin's reason exactly.
  const plain = uiGet<unknown>(PLAIN_ORDER_KEY, null);
  sessionStore.initPlainOrder(plainOrderFrom(plain), plain !== null);
  sessionStore.setPlainOrderPersister((ids) => uiSet(PLAIN_ORDER_KEY, ids));
  // #951's DISPATCH LINEAGE rides the same edge, and is seeded here for the pin's
  // reason a third time: the rail's nesting IS rail order, so a parentage that
  // arrived after the first session list would paint a reviewer at the bottom of
  // the list and slide it under its author a moment later, in front of the user.
  // The real guarantee is the same one too — the store re-derives rail order on a
  // `lineage` write as well as on a `sessions` one, so whichever lands second, the
  // nesting is right.
  sessionStore.initLineage(loadLineage(uiGet<unknown>(LINEAGE_KEY, null)));
  sessionStore.setLineagePersister((blob) => {
    if (blob) uiSet(LINEAGE_KEY, blob);
    else uiDelete([LINEAGE_KEY]);
  });
  // …and #951's EPHEMERALITY setting, which is not derived from and so only needs
  // to be read before the first `dispatch-result` could arrive. Seeded here anyway
  // rather than in a second pass, because the cost of the one that got away is a
  // card closing itself for a user who had chosen `keep`.
  sessionStore.initDispatchRetire(uiGet<unknown>(DISPATCH_RETIRE_KEY, null));
  sessionStore.setDispatchRetirePersister((value) => uiSet(DISPATCH_RETIRE_KEY, value));
  if (legacyKeys.length > 0) {
    // WRITE THE NEW HOME FIRST. initPresentation deliberately doesn't persist
    // (it only read the blob), so deleting the legacy keys on their own would
    // leave the migrated tabs in renderer memory and nowhere else until some
    // later write happened to save them.
    uiSet(PRESENTATION_KEY, persistablePresentation(map));
    // and only then forget the old home: one fact, one place
    uiDelete(legacyKeys);
  }
}

/** Is the order of the plain sessions on record, the first one or one the user made? */
export const hasPlainOrder = (): boolean => uiGet<unknown>(PLAIN_ORDER_KEY, null) !== null;

/**
 * The first start of a version without groups (issue 2257): put the plain
 * sessions in the order they had on the screen, and keep that order. Once, and
 * the key being there is what says it was done, so an empty list is written too.
 * The old order is read and left alone.
 *
 * NEVER A GUESS ON RECORD. While git has not said where a session is, and still
 * may (`unansweredFolders`), the order is shown and not written, and the next
 * answer makes it again. `gone`: is this folder certainly not there any more?
 * Nothing it says then counts when the sessions or the projects moved meanwhile.
 *
 * Answers whether the order is on record.
 */
export async function seedPlainOrder(
  from: OrderFrom | null,
  gone: (folder: string) => Promise<boolean>
): Promise<boolean> {
  if (hasPlainOrder()) return true;
  const { sessions, projects, starters, reviews, pmCards } = sessionStore.getState();
  const order = uiGet<unknown>(OLD_ORDER_KEY, null);
  // The upgrade has changed who is a PM, who started whom and what is a project
  // (issue 2260), so the order is made from how that was, and of who was there
  const was = from && {
    sessions: sessions.filter((s) => from.cards.includes(s.id)).map((s) => ({ ...s, groupId: from.groupOf[s.id] })),
    old: {
      groupIds: from.groups,
      order,
      projects: projects.filter((p) => from.projects.includes(p.id)),
      starters: new Map(Object.entries(from.starters)),
      reviews,
      pms: new Set(from.pms),
    },
  };
  const old: OldArrangement = was?.old ?? { groupIds: [], order, projects, starters, reviews, pms: pmCards };
  const members = was?.sessions ?? sessions;
  const ids = firstPlainOrder(members, old);
  sessionStore.initPlainOrder(ids, false);
  const open = unansweredFolders(members, old);
  if (open.length > 0) {
    const answers = await Promise.all(open.map((f) => gone(f).catch(() => false)));
    const now = sessionStore.getState();
    const moved = now.sessions !== sessions || now.projects !== projects || now.starters !== starters;
    if (moved || !answers.every(Boolean)) return hasPlainOrder();
    // the user moved a session while the disk was asked: that is the order
    if (hasPlainOrder()) return true;
  }
  sessionStore.initPlainOrder(ids);
  uiSet(PLAIN_ORDER_KEY, ids);
  return true;
}
