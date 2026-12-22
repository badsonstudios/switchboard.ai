// `git ls-files` for quick-open (issue 2093, §5.37): the arguments and the parser.
//
// TWO runs, side by side. The index answers in milliseconds; looking for untracked
// files walks the whole folder, and git prints none of the index until that walk
// is over. In one run, a walk that ran out of time cost every tracked file too.
//
// `-t` tags every line and `-s` adds the mode to an index entry, which is what
// tells a file from a submodule or a stored link. Measured on git 2.51, `-z`:
//
//   ? src/new.cs                     untracked
//   ? nested/                        an untracked repository: a folder, not a file
//   H 100644 <sha> 0<TAB>src/a.cs    in the index
//   R 100644 <sha> 0<TAB>src/a.cs    ...and gone from disk (it also has its H line)
//   S 100644 <sha> 0<TAB>src/b.cs    skip-worktree: git does not look for it on disk
//
// Paths are relative to the folder git ran in, and only that folder's are listed.

/** Folders nobody opens a file from, tracked or not. */
export const NEVER_LISTED_FOLDERS = ['.git', '.svn', '.hg', 'node_modules', 'bower_components'] as const;

export const LS_TRACKED_ARGS: readonly string[] = ['ls-files', '-z', '-t', '-s', '--cached', '--deleted'];

export const LS_UNTRACKED_ARGS: readonly string[] = [
  'ls-files',
  '-z',
  '-t',
  '--others',
  '--exclude-standard',
  // so that a repository that forgot to ignore it does not spend the whole
  // budget there; this reaches untracked files only
  ...NEVER_LISTED_FOLDERS.map((name) => `--exclude=${name}`),
];

/** What git printed, the index first, and why it stopped early if it did. */
export interface LsFilesRun {
  readonly out: string;
  readonly cut: 'count' | 'time' | null;
}

export interface LsFiles {
  /** in the index and on disk, by git's own look */
  readonly tracked: string[];
  /** names git did not look at the way we must: see `list-files.ts` */
  readonly unproven: string[];
  /** folders with a repository of their own */
  readonly repos: string[];
}

const NUL = String.fromCharCode(0);
const TAB = String.fromCharCode(9);
const GITLINK = '160000';
const SYMLINK = '120000';

export function parseLsFiles(out: string): LsFiles {
  const tracked = new Set<string>();
  const unproven = new Set<string>();
  const repos = new Set<string>();
  const deleted: string[] = [];
  let from = 0;
  for (;;) {
    const end = out.indexOf(NUL, from);
    // what follows the last NUL is nothing, or an entry cut in half
    if (end === -1) break;
    const entry = out.slice(from, end);
    from = end + 1;
    const tag = entry[0];
    if (tag === '?') {
      const name = entry.slice(2);
      if (name.endsWith('/')) repos.add(name.slice(0, -1));
      else if (name) unproven.add(name);
      continue;
    }
    const tab = entry.indexOf(TAB);
    if (tab === -1) continue;
    const name = entry.slice(tab + 1);
    const mode = entry.slice(2, 8);
    if (tag === 'R') deleted.push(name);
    else if (mode === GITLINK) repos.add(name);
    else if (mode === SYMLINK) continue;
    else if (tag === 'S') unproven.add(name);
    else tracked.add(name);
  }
  for (const name of deleted) tracked.delete(name);
  return { tracked: [...tracked], unproven: [...unproven], repos: [...repos] };
}
