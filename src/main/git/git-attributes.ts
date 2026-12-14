// Which changed files the repository itself marks as generated (issue 1827).
//
// The all-changes panel starts these folded, so a regenerated client or a
// snapshot does not take the first screen from the edits a person wrote. The
// repository says so in `.gitattributes`, and git is the one that reads it:
// `check-attr` applies every `.gitattributes` in the tree, the info/attributes
// file and macros exactly as git itself would, which a parser of our own would
// get wrong at the edges.
//
// ONE CALL PER ASK, with the paths on stdin rather than argv: a change set can
// name thousands of files, and Windows caps a whole command line at 32 767
// characters. `-z` because a path may contain anything but NUL. The guard's
// `--literal-pathspecs` is accepted here (measured; `check-ignore` is the one
// that refuses it), and `check-attr` runs no filters, hooks or drivers.

/** The argv after the guard. Paths go on stdin, NUL-terminated. */
export const CHECK_ATTR_ARGS: readonly string[] = [
  'check-attr',
  '--stdin',
  '-z',
  'linguist-generated',
  'diff',
];

/**
 * How many paths one ask may name. Far above any change set a person reads in
 * one scroll; a list longer than this is refused (the panel then folds by
 * filename only), so a renderer cannot hand main an unbounded job.
 */
export const MAX_ATTR_PATHS = 20_000;

/** A list of repository paths the renderer may ask about, or null. */
export function attrPathList(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_ATTR_PATHS) return null;
  const out: string[] = [];
  for (const p of raw) {
    // NUL is the record separator on stdin; a path carrying one would let a
    // caller split one path into two. Empty means nothing.
    if (typeof p !== 'string' || p === '' || p.includes('\0')) return null;
    out.push(p);
  }
  return out;
}

/** The stdin `check-attr --stdin -z` reads: every path NUL-terminated. */
export function checkAttrInput(paths: readonly string[]): string {
  return paths.map((p) => `${p}\0`).join('');
}

/**
 * Parse `git check-attr -z` output into the paths that are generated.
 *
 * The format is three NUL-terminated fields per record: path, attribute,
 * value. A path is generated when
 * - `linguist-generated` is set (`set`, or `true`), the marker GitHub's own
 *   diff view folds by; or
 * - `diff` is unset (`-diff` in `.gitattributes`, which the `binary` macro
 *   also does): the repository has said this file is not to be read as a diff.
 *
 * `linguist-generated=false`, a custom `diff=<driver>` and `unspecified` are
 * all NOT generated. A record that is cut short is dropped rather than read.
 */
export function parseCheckAttr(out: string): string[] {
  const fields = out.split('\0');
  const generated = new Set<string>();
  for (let i = 0; i + 2 < fields.length; i += 3) {
    const [file, attr, value] = [fields[i], fields[i + 1], fields[i + 2]];
    if (attr === 'linguist-generated' && (value === 'set' || value === 'true')) generated.add(file);
    else if (attr === 'diff' && value === 'unset') generated.add(file);
  }
  return [...generated];
}
