// Which folders were open, per session folder (E43 step 1).
//
// The Explorer has one tree and re-roots it on every change of focus, so what
// was open has to be kept somewhere that outlives a root. Keyed by FOLDER, not
// by session: two sessions in one folder are looking at the same files.
//
// For as long as the app runs, not across a restart. Bounded, because a long
// day visits many worktrees; the oldest folder goes first.
import { isAt, pathAfter, subscribeFileChanges } from './file-changes';

const MAX_FOLDERS = 100;

const open = new Map<string, readonly string[]>();

export function rememberOpenDirs(folder: string, dirs: readonly string[]): void {
  open.delete(folder); // re-inserted last, so eviction is by last use
  if (dirs.length === 0) return;
  open.set(folder, dirs);
  if (open.size > MAX_FOLDERS) open.delete(open.keys().next().value as string);
}

export function rememberedOpenDirs(folder: string): readonly string[] {
  return open.get(folder) ?? [];
}

subscribeFileChanges((c) => {
  if (c.type === 'made') return;
  for (const [folder, dirs] of open) {
    open.set(
      folder,
      c.type === 'moved'
        ? dirs.map((d) => pathAfter(d, c.from, c.to))
        : dirs.filter((d) => !c.paths.some((p) => isAt(d, p)))
    );
  }
});

/** Test seam. */
export function resetExplorerMemory(): void {
  open.clear();
}
