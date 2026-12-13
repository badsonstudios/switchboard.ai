// What is in flight when something in a list of sessions is dragged.
//
// These were private to `SessionsRail` until the sessions strip (#1143) became a
// second list you can drag in. They are the SAME two types in both on purpose:
// a session dragged from one is a session wherever it is dropped, and nothing
// has to translate.

/** A SESSION being dragged: the payload is its card id. */
export const DND_TYPE = 'application/x-switchboard-card';

/**
 * A GROUP being dragged by its header (#1144).
 *
 * ITS OWN TYPE, and that is the whole of how a group drag and a session drag
 * stay out of each other's way: every session-drop handler tests for `DND_TYPE`
 * (or a dockview tab in flight) before it does anything, so a group passing
 * over a row, a card or a list's background is simply not a thing those
 * handlers see. A group can never be read as "a session dropped into the group
 * next door" (#582's worry), because it never carries a card.
 */
export const GROUP_DND_TYPE = 'application/x-switchboard-group';

/**
 * A PROJECT card being dragged by its header (#1714).
 *
 * A third type rather than `GROUP_DND_TYPE` again, for the reason that one is
 * not `DND_TYPE`: projects move among projects and groups among groups, and a
 * handler that tests for its own type cannot mistake the other for itself. A
 * group card sees a project in flight as nothing at all, and a project card
 * sees a group or a session the same way.
 */
export const PROJECT_DND_TYPE = 'application/x-switchboard-project';

/**
 * A WORKTREE SECTION being dragged by its header inside a project card (issue
 * 1869). A fourth type for the third's reason: a section moves among its own
 * card's sections only, and nothing else in the list may read it as a session,
 * a group or a project.
 */
export const WORKTREE_DND_TYPE = 'application/x-switchboard-worktree';
