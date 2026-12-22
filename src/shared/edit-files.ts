// May files be edited and saved in the app at all (E43, §5.37)?
//
// Yes, in every build, since step 6c (issue 2108). This is still the ONE switch:
// main asks it before it says a file can be edited and again before every write,
// and hands the answer to the window it opens, so the interface and the check
// cannot disagree. If a release ever has to go out with editing off, `return
// false` here is all of it.
export function editingAllowed(): boolean {
  return true;
}
