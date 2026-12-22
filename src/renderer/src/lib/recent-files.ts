// The files opened lately, from any door (issue 2093): quick-open lists them first.
//
// Until the app quits and not across a restart, as the owner chose for where
// Open File… starts (`open-file-start.ts`): one less list of paths in the
// workspace file.
import { documentKey } from './document-panels';
import { pathAfter, subscribeFileChanges } from './file-changes';

const MAX_RECENT = 50;

/** absolute paths as they were opened, newest first */
let recent: string[] = [];

export function noteOpenedFile(absolutePath: string): void {
  const key = documentKey(absolutePath);
  recent = [absolutePath, ...recent.filter((p) => documentKey(p) !== key)].slice(0, MAX_RECENT);
}

// a renamed file keeps its place under its new name
subscribeFileChanges((c) => {
  if (c.type === 'moved') recent = recent.map((p) => pathAfter(p, c.from, c.to));
});

/**
 * Those of `files` (relative to `root`) that were opened lately, newest first
 * and spelled as in `files`. A file since deleted or ignored is not in the list,
 * so it is not offered.
 */
export function recentUnder(root: string, files: readonly { readonly path: string }[]): string[] {
  const base = `${documentKey(root).replace(/\/+$/, '')}/`;
  const wanted = new Map<string, number>();
  recent.forEach((p, i) => {
    const key = documentKey(p);
    if (key.startsWith(base)) wanted.set(key.slice(base.length), i);
  });
  if (wanted.size === 0) return [];
  const found: Array<{ path: string; at: number }> = [];
  for (const { path } of files) {
    const at = wanted.get(documentKey(path));
    if (at !== undefined) found.push({ path, at });
  }
  return found.sort((a, b) => a.at - b.at).map((f) => f.path);
}

/** Test seam. */
export function resetRecentFiles(): void {
  recent = [];
}
