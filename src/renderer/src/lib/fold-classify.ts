// Files people almost never read line by line (issue 1827).
//
// After an agent runs `npm install`, a 4,000-line lockfile diff can take the
// whole first screen of the all-changes panel and push the code you need to
// read below it. So two kinds of file start folded there, each with its own
// one-line reason, and neither spends the panel's allowance for opening files:
//
// - LOCKFILES, by a fixed list of file names. A name rather than a pattern: a
//   pattern like `*.lock` would also fold a file someone wrote by hand.
// - Files the repository itself marks GENERATED in `.gitattributes`
//   (`linguist-generated`, or `-diff`). Git reads the attributes; main asks it
//   once per change set (`git:generatedPaths`), and that answer arrives here as
//   a set of paths.
//
// Pure: no React, no bridge, so the rule is a unit test.

/** Why a file starts folded on account of what KIND of file it is. */
export type FoldKind = 'lockfile' | 'generated';

/**
 * The lockfiles, by exact file name (case-sensitive, as the tools that write
 * them are). Every one is written by a package manager, never by a person.
 */
export const LOCKFILE_NAMES: ReadonlySet<string> = new Set([
  // JavaScript
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'bun.lockb',
  'bun.lock',
  'deno.lock',
  // Rust, Go
  'Cargo.lock',
  'go.sum',
  'go.work.sum',
  // Python
  'poetry.lock',
  'Pipfile.lock',
  'pdm.lock',
  'uv.lock',
  // Ruby, PHP, Elixir, Dart
  'Gemfile.lock',
  'composer.lock',
  'mix.lock',
  'pubspec.lock',
  // Apple, .NET, JVM, Nix
  'Package.resolved',
  'Podfile.lock',
  'packages.lock.json',
  'gradle.lockfile',
  'flake.lock',
]);

/** The last segment of a repository path, whichever slash it uses. */
function baseName(path: string): string {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return cut >= 0 ? path.slice(cut + 1) : path;
}

/** Is this path a lockfile, by its file name alone? */
export function isLockfile(path: string): boolean {
  return LOCKFILE_NAMES.has(baseName(path));
}

/**
 * The fold kind for one path, or `null` for an ordinary file.
 *
 * LOCKFILE FIRST: a lockfile the repository also marks generated is still a
 * lockfile, and that is the more specific thing to tell the reader.
 * `generated` is main's answer for this change set; an empty set (git could
 * not say, or nothing is marked) leaves the filename list working alone, which
 * is the fail-open the issue asks for.
 */
export function foldKind(path: string, generated: ReadonlySet<string>): FoldKind | null {
  if (isLockfile(path)) return 'lockfile';
  if (generated.has(path)) return 'generated';
  return null;
}

/** Main's answer, or an empty set for anything that is not a list of strings. */
export function parseGeneratedPaths(raw: unknown): ReadonlySet<string> {
  if (!Array.isArray(raw)) return new Set();
  return new Set(raw.filter((p): p is string => typeof p === 'string'));
}
