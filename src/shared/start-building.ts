// How `start_session`'s answer begins when switchboard is BUILDING a worktree
// for the branch it was given (issue 1884). Constant-only, no imports, so it is
// safe in the bus child's graph: the bus writes the answer with it, and main's
// stream reader (`providers/claude-worktree-made`) knows from it that the
// calling session made that worktree. One string, so the two cannot drift.
export const START_BUILDING_WORDS = 'switchboard is building a worktree for branch';
