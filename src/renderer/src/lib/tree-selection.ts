// Which rows of the Explorer are selected (E43 step 8, §5.37). Pure: the tree says
// what was pressed and in what order its rows are, this says what is selected then.
//
// The rules are the ones a file manager has. A plain press selects one; Ctrl (Cmd
// on a Mac) adds or takes away one; Shift selects from the last row that was
// pressed without it, however often it is pressed after.
import type { DirEntryKind } from '../../../shared/ipc/fs';
import { anyOf, pathAfter, type FileChange } from './file-changes';

/** A row, as the things that can be done to it need it. */
export interface TreeItem {
  readonly path: string;
  readonly name: string;
  readonly kind: DirEntryKind;
}

export interface TreeSelection {
  readonly items: readonly TreeItem[];
  /** where a Shift press selects from */
  readonly anchor: string | null;
}

export const NOTHING_SELECTED: TreeSelection = Object.freeze({ items: [], anchor: null });

export type SelectHow = 'only' | 'toggle' | 'range';

export function isSelected(sel: TreeSelection, path: string): boolean {
  return sel.items.some((i) => i.path === path);
}

/** What is selected once `item` was pressed. `rows` is every row, top to bottom. */
export function select(sel: TreeSelection, how: SelectHow, item: TreeItem, rows: readonly TreeItem[]): TreeSelection {
  if (how === 'toggle') {
    const items = isSelected(sel, item.path)
      ? sel.items.filter((i) => i.path !== item.path)
      : [...sel.items, item];
    return { items, anchor: item.path };
  }
  const from = how === 'range' ? rows.findIndex((r) => r.path === sel.anchor) : -1;
  const to = rows.findIndex((r) => r.path === item.path);
  if (from < 0 || to < 0) return { items: [item], anchor: item.path };
  return { items: rows.slice(Math.min(from, to), Math.max(from, to) + 1), anchor: sel.anchor };
}

/** The same rows after a rename or a delete. The same object when it is not about them. */
export function selectionAfter(sel: TreeSelection, change: FileChange): TreeSelection {
  if (change.type === 'made') return sel;
  const items: TreeItem[] = [];
  const isGone = change.type === 'gone' ? anyOf(change.paths) : null;
  let same = true;
  for (const item of sel.items) {
    if (change.type === 'gone') {
      if (isGone?.(item.path)) same = false;
      else items.push(item);
      continue;
    }
    const path = pathAfter(item.path, change.from, change.to);
    if (path !== item.path) same = false;
    items.push(path === item.path ? item : { ...item, path, name: nameOf(path) });
  }
  if (same) return sel;
  const anchor = sel.anchor === null || change.type === 'gone' ? null : pathAfter(sel.anchor, change.from, change.to);
  return { items, anchor };
}

const cutOf = (path: string): number => Math.max(path.lastIndexOf('/'), path.lastIndexOf(String.fromCharCode(92)));

/** The last part of a path from main, which never ends in a slash unless it is a drive. */
export const nameOf = (path: string): string => path.slice(cutOf(path) + 1);

/** The folder it is in. The slash stays for a drive or `/`: `C:` alone is another place. */
export function folderOf(path: string): string {
  const cut = cutOf(path);
  const folder = path.slice(0, cut);
  return folder === '' || /^[A-Za-z]:$/.test(folder) ? path.slice(0, cut + 1) : folder;
}
