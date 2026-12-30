// Everything a refused git step could have changed in a checkout, as one value to compare
// before and after (issue 2399).
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim();

/** Every file with its text, what the index has, where the branch stands, and whether a merge is stopped there. */
export function checkoutState(folder: string): unknown {
  const files: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const e of fs.readdirSync(path.join(folder, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (rel === '.git') continue;
      if (e.isDirectory()) walk(rel);
      else files[rel] = e.isFile() ? fs.readFileSync(path.join(folder, rel)).toString('base64') : 'link';
    }
  };
  walk('');
  const gitDir = path.resolve(folder, git(folder, 'rev-parse', '--git-dir'));
  return {
    files,
    index: git(folder, 'ls-files', '-s', '-v'),
    head: [fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8'), git(folder, 'rev-parse', 'HEAD')],
    branches: git(folder, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads'),
    merging: fs.existsSync(path.join(gitDir, 'MERGE_HEAD')),
    copies: fs.existsSync(path.resolve(folder, git(folder, 'rev-parse', '--git-common-dir'), 'switchboard-kept')),
  };
}
