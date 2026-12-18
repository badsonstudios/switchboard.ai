// Build a git fixture ONCE per test file, then hand each test its own copy
// (issue 1972).
//
// WHY. A `beforeEach` that builds a repo with real git pays for every git
// process again before every test, and on a loaded desktop a git process can
// take seconds to start: `worktree-finish.test.ts`'s eleven-process hook took
// up to 48 s of its 60 s with other workers' suites running. A copy of the
// finished fixture is file I/O and ONE git process, whatever the fixture took
// to build.
//
// WHAT A COPY NEEDS, and why each step is here:
//   - Every `.git/config` that names a path inside the fixture is pointed at
//     the copy. A remote added as an absolute path would otherwise still be the
//     TEMPLATE's remote, and one test's push would land in every later test.
//   - Every work tree's index is refreshed. The index caches each file's stat
//     data, and a copied file has a new inode and change time, so plumbing
//     that does not refresh for itself (`git diff-index`, which GitService
//     runs) would report clean files as changed.
//
// Linked worktrees are not supported: their `.git` files and the common dir's
// `worktrees/` records hold absolute paths both ways. Add them in the test,
// after the copy.
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { tempDir } from './test-temp-dirs';

/** A path the way git writes it into a config value: backslashes doubled. */
const asConfigText = (p: string): string => p.replace(/\\/g, '\\\\');

/**
 * Copy `template` (a directory made with `tempDir`) into a fresh temp dir and
 * make the git repositories at `repos` (paths relative to it) usable there.
 * Returns the new directory; the registry deletes it like any other.
 */
export function copyGitFixture(template: string, prefix: string, repos: readonly string[]): string {
  const dir = tempDir(prefix);
  fs.cpSync(template, dir, { recursive: true });
  for (const rel of repos) {
    const repo = path.join(dir, rel);
    const config = path.join(repo, '.git', 'config');
    const text = fs.readFileSync(config, 'utf8');
    const moved = text.split(asConfigText(template)).join(asConfigText(dir));
    if (moved !== text) fs.writeFileSync(config, moved);
    execFileSync('git', ['update-index', '-q', '--refresh'], { cwd: repo, stdio: 'ignore', windowsHide: true });
  }
  return dir;
}
