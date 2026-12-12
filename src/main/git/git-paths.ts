// One definition of "is this path safe to hand git?" (E24 Git v2).
//
// ⚠️ **EXTRACTED FROM `git-log.ts` WHEN LAYER 2 ARRIVED, AND THE REASON IS THE
// ASYMMETRY BETWEEN THE TWO HALVES.** The read half's own comment says a refused
// path there is answered with the *unfiltered* history — "a wider answer and
// never a wrong one". For a WRITE that bargain inverts completely: a wider answer
// means staging, or **discarding**, files the user did not name. So the rule had
// to be shared rather than re-stated, because a second copy of it is a second
// thing that can be relaxed by somebody who only reads the read half's comment.
//
// WHAT GETS THROUGH A `--`, MEASURED, and the reason this function exists at all:
//
//  - **`..` escapes the session folder**, because git resolves a pathspec against
//    the cwd rather than the repository root. In `<repo>/sub`, `-- ../secret.txt`
//    reaches a file the session was never scoped to.
//  - **an absolute path** reaches anywhere in the repository for the same reason,
//    and on Windows it can be spelled `C:/…` as well as `/…`.
//  - **a leading `:` is pathspec MAGIC** — `:(exclude)src/**`, `:!src` — read as
//    magic even after the `--`. On a write that is not a wrong answer, it is a
//    different *operation*: `:(exclude)` on a discard inverts which files are
//    thrown away.
//
// (Wildcards are handled elsewhere and globally: `--literal-pathspecs` rides in
// `guardArgs()` on every invocation, because a filename is not a pattern. That
// finding is recorded there.)

/**
 * A Windows separator turned into git's, ON WINDOWS ONLY (issue 1780).
 *
 * ⚠️ **ON macOS AND LINUX A BACKSLASH IS PART OF THE NAME, AND IS KEPT.** This
 * used to fold everywhere, a loss that was stated and accepted while the status
 * read handed such a file over in git's quoted form (`"a\\b.txt"`), which
 * matched nothing anyway. Once the status read unquoted it, the fold turned the
 * real name `a\b.txt` into `a/b.txt` — a DIFFERENT file, and on a discard the
 * one this module exists to never touch. Windows cannot have a backslash in a
 * name, so there the fold is always right; elsewhere it is always wrong.
 *
 * Nothing in the refusals below depends on the fold off Windows: `..` and an
 * absolute path are only those things with a `/` there, and a leading `:` is
 * checked on the result either way.
 */
export function foldSeparators(raw: string, platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? raw.split('\\').join('/') : raw;
}

/** git speaks forward slashes everywhere, including on Windows. */
export function toGitPath(raw: string, platform: NodeJS.Platform = process.platform): string {
  return foldSeparators(raw, platform).replace(/^\.\//, '');
}

/**
 * The path git will be given, or `undefined` if we will not pass it.
 *
 * `undefined` rather than a throw: both halves have something sensible to do with
 * a refusal, and they are different things — the read half widens and SAYS it
 * widened (`GitLog.pathRefused`), the write half refuses the whole operation.
 */
export function safeGitPath(
  raw: string | undefined,
  platform: NodeJS.Platform = process.platform
): string | undefined {
  if (!raw) return undefined;
  const p = toGitPath(raw, platform);
  if (p === '' || p.startsWith(':')) return undefined;
  // Absolute in either spelling: POSIX root, a UNC share, or a drive letter.
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p)) return undefined;
  if (p.split('/').includes('..')) return undefined;
  return p;
}

/**
 * Every path, or `undefined` if ANY of them is refused.
 *
 * ⚠️ **ALL OR NOTHING, AND FOR A WRITE THAT IS THE ONLY DEFENSIBLE CHOICE.**
 * Filtering the bad ones out would mean a "stage these six files" that staged
 * five, or — far worse — a "discard these six" that discarded five and reported
 * success. A partial destructive operation the user was not told about is the
 * worst outcome available here, so one bad entry refuses the batch and the caller
 * says so.
 */
export function safeGitPaths(raw: readonly string[] | undefined): string[] | undefined {
  if (!raw || raw.length === 0) return undefined;
  const out: string[] = [];
  for (const one of raw) {
    const safe = safeGitPath(one);
    if (safe === undefined) return undefined;
    out.push(safe);
  }
  return out;
}
