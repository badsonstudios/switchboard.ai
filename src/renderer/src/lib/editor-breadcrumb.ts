// The folders in an editor's breadcrumb (E43 step 2, §5.37). Pure.
//
// Relative to the session's folder when the file is inside it, which is how the
// session itself talks about the file; the whole path when it is not (a file
// picked with Open File…, or one from another folder).
import { directoryName } from './document-kind';
import { documentKey } from './document-panels';

/** `src`, `Payments` for `C:\proj\src\Payments\Payout.cs` under `C:\proj`. */
export function breadcrumbFolders(filePath: string, roots: readonly (string | undefined)[] = []): string[] {
  const dir = directoryName(filePath);
  const parts = (p: string): string[] => p.split(/[\\/]+/).filter((s) => s !== '');
  const all = parts(dir);
  // the host's own case rule, and either slash: the same test "already open" uses
  const key = parts(documentKey(dir));
  let skip = 0;
  for (const root of roots) {
    if (!root) continue;
    const r = parts(documentKey(root));
    // the deepest root that holds the file: a worktree can sit inside its project
    if (r.length > skip && r.length <= key.length && r.every((s, i) => s === key[i])) skip = r.length;
  }
  return all.slice(skip);
}
