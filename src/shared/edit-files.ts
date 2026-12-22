// May files be edited and saved in the app at all (E43 step 5, §5.37)?
//
// OFF, until the whole clash guard is in (step 6: the bar is, compare and merge
// is issue 2107, the rest is issue 2108): an editor that can lose the AI's
// write, or yours, must not reach a release. This function is the ONE switch.
// Main asks it before it says a file can be edited and again before every write,
// and hands the answer to the window it opens, so the interface and the check
// cannot disagree.
//
// ISSUE 2108: make the body `return true` and drop the parameters.

/** The environment variable that turns editing on in a development build. */
export const EDIT_FILES_ENV = 'SWITCHBOARD_EDIT_FILES';

export function editingAllowed(env: Readonly<Record<string, string | undefined>>, packaged: boolean): boolean {
  return !packaged && env[EDIT_FILES_ENV] === '1';
}
