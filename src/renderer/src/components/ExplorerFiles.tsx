// The Explorer's tree with everything that can be done to a file in it (E43 step 8,
// §5.37). `FileTree` says what was pressed on which row; what that means is here,
// and what may happen is main's to say (`main/fs/write-place.ts`).
//
// One of these per folder: another session's folder is another selection, and a
// name half typed or a question half answered does not follow the user there.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { fileNameProblem } from '../../../shared/file-name';
import { editorAvailable, openFileInEditor, useEditorState } from '../lib/editor';
import { createEntry, refusedText, renameEntry } from '../lib/file-actions';
import { anyOf, subscribeFileChanges } from '../lib/file-changes';
import { askFilesIntoPrompt } from '../lib/file-drag';
import type { Naming } from '../lib/file-tree-model';
import { rememberedOpenDirs, rememberOpenDirs } from '../lib/explorer-memory';
import { copyText } from '../lib/session-menu';
import {
  folderOf,
  isSelected,
  nameOf,
  NOTHING_SELECTED,
  select,
  selectionAfter,
  type TreeItem,
  type TreeSelection,
} from '../lib/tree-selection';
import { DeleteFilesDialog } from './DeleteFilesDialog';
import { FileTree, type TreeOps } from './FileTree';
import { RailGroupMenu, type RailGroupMenuItem } from './RailGroupMenu';

/** For the header's two buttons, which are the host's. */
export interface ExplorerFilesHandle {
  startNew(kind: 'file' | 'dir'): void;
}

const platform = (): NodeJS.Platform =>
  ((globalThis as { switchboard?: { platform?: NodeJS.Platform } }).switchboard?.platform ?? 'linux');

interface MenuAt {
  readonly x: number;
  readonly y: number;
  /** none: the empty part of the tree, which is the folder itself */
  readonly items: readonly TreeItem[];
  readonly rows: readonly TreeItem[];
  /** the folder as main spells it, which every row's path begins with */
  readonly root: string;
}

export function ExplorerFiles(props: {
  folder: string;
  /** whose folder it is: where "Add to prompt" goes */
  cardId: string;
  refreshSignal: number;
  onOpenFile: (path: string) => void;
  handle: React.RefObject<ExplorerFilesHandle | null>;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { folder, cardId, onOpenFile } = props;
  const [selection, setSelection] = React.useState<TreeSelection>(NOTHING_SELECTED);
  const [naming, setNaming] = React.useState<Naming | null>(null);
  const [menu, setMenu] = React.useState<MenuAt | null>(null);
  const [deleting, setDeleting] = React.useState<{ items: readonly TreeItem[]; then: string | null } | null>(null);
  const [focus, setFocus] = React.useState<TreeOps['focus']>(null);
  useEditorState(); // "Open in editor" is dimmed while there is none

  const focusRow = React.useCallback((path: string | null): void => {
    setFocus((f) => ({ path, n: (f?.n ?? 0) + 1 }));
  }, []);
  React.useEffect(() => {
    return subscribeFileChanges((c) => setSelection((s) => selectionAfter(s, c)));
  }, []);

  /** a name was taken and main is asked: another one waits, or its answer would land in that one's field */
  const asking = React.useRef(false);
  /** a refused name is open that the user has left */
  const leftOpen = React.useRef(false);
  const startNaming = (next: Naming | null): void => {
    if (asking.current) return;
    leftOpen.current = false;
    setNaming(next);
  };
  /** Where something new goes: in the folder pressed last, or beside the file. */
  const startNew = (kind: 'file' | 'dir', at: TreeItem | undefined): void => {
    startNaming({ type: 'new', kind, dir: !at ? folder : at.kind === 'dir' ? at.path : folderOf(at.path) });
  };
  React.useImperativeHandle(props.handle, () => ({
    startNew: (kind) => startNew(kind, selection.items.at(-1)),
  }));

  const onName = async (name: string, here: () => boolean): Promise<string | null> => {
    if (!naming) return null;
    if (naming.type === 'rename' && name === naming.name) {
      setNaming(null);
      focusRow(naming.path);
      return null;
    }
    const wrong = fileNameProblem(name, platform());
    if (wrong) return refusedText(t, { ok: false, reason: wrong }, name);
    asking.current = true;
    const done = await (naming.type === 'new'
      ? createEntry({ root: folder, dir: naming.dir, name, kind: naming.kind })
      : renameEntry({ root: folder, path: naming.path, name })
    ).finally(() => {
      asking.current = false;
    });
    const stayed = here();
    if (!done.ok) {
      leftOpen.current = !stayed;
      return refusedText(t, done, name);
    }
    setNaming(null);
    if (naming.type === 'new') {
      const item: TreeItem = { path: done.path, name, kind: naming.kind };
      if (stayed) setSelection(select(NOTHING_SELECTED, 'only', item, []));
      if (naming.kind === 'file') onOpenFile(done.path);
    }
    // on another row by now, the next key is meant for that one
    if (stayed) focusRow(done.path);
    return null;
  };

  const askDelete = (items: readonly TreeItem[], rows: readonly TreeItem[]): void => {
    const isGone = anyOf(items.map((i) => i.path));
    const goes = (r: TreeItem): boolean => isGone(r.path);
    const last = rows.findLastIndex(goes);
    // the keyboard goes to the row that takes their place, or to the one before
    const next = rows.slice(last + 1).find((r) => !goes(r)) ?? rows.slice(0, last + 1).findLast((r) => !goes(r));
    setDeleting({ items, then: next?.path ?? null });
  };
  /** What a key or the menu acts on: everything selected, if this row is part of it. */
  const actsOn = (item: TreeItem): readonly TreeItem[] =>
    isSelected(selection, item.path) ? selection.items : [item];

  const rename = (item: TreeItem): void =>
    startNaming({ type: 'rename', path: item.path, name: item.name, kind: item.kind });

  const ops: TreeOps = {
    selection,
    naming,
    focus,
    onSelect: (how, item, rows) => {
      setSelection((s) => select(s, how, item, rows));
      // a refused name that was left open: the user is on something else now
      startNaming(null);
    },
    onName,
    onNoPlace: () => setNaming((n) => (n?.type !== 'new' ? n : leftOpen.current ? null : { ...n, dir: folder })),
    onNameCancel: (back) => {
      setNaming(null);
      if (!back) return;
      if (naming?.type === 'rename') focusRow(naming.path);
      else focusRow(selection.items.at(-1)?.path ?? null);
    },
    onMenu: (at, item, rows, root) => {
      if (item && !isSelected(selection, item.path)) setSelection(select(selection, 'only', item, rows));
      setMenu({ ...at, items: item ? actsOn(item) : [], rows, root });
    },
    onRename: rename,
    onTrash: (item, rows) => askDelete(actsOn(item), rows),
    dragged: actsOn,
  };

  const menuItems = ({ items, rows, root }: MenuAt): RailGroupMenuItem[] => {
    const one = items.length === 1 ? items[0] : null;
    const files = window.switchboard?.files;
    const paths = items.length > 0 ? items.map((i) => i.path) : [root];
    const copy = (text: string): void => copyText(window, text);
    const out: RailGroupMenuItem[] = [];
    const add = (id: string, run: () => void, more: Partial<RailGroupMenuItem> = {}): void => {
      out.push({ id, label: t(`explorer.menu.${id}`), can: true, run, ...more });
    };
    if (items.length < 2) {
      add('newFile', () => startNew('file', one ?? undefined));
      add('newFolder', () => startNew('dir', one ?? undefined));
    }
    const sendable = items.filter((i) => i.kind === 'file' || i.kind === 'dir');
    if (sendable.length > 0) {
      add('addToPrompt', () => askFilesIntoPrompt(cardId, sendable), { divider: out.length > 0 });
    }
    if (one?.kind === 'file') {
      const can = editorAvailable();
      add('openInEditor', () => openFileInEditor(one.path), { can, title: can ? undefined : t('editor.noEditor') });
    }
    add('copyPath', () => copy(paths.join('\n')), { divider: true });
    if (items.length > 0) add('copyRelativePath', () => copy(paths.map((p) => below(p, root)).join('\n')));
    // a link is not followed, and showing one in its folder would follow it
    if (!one ? items.length === 0 : one.kind !== 'link') add('reveal', () => void files?.reveal(paths[0]));
    if (one) add('rename', () => rename(one), { divider: true, hint: 'F2' });
    if (items.length > 0) {
      add('delete', () => askDelete(items, rows), {
        divider: !one,
        danger: true,
        hint: platform() === 'darwin' ? '⌘⌫' : 'Del',
        ...(one ? {} : { label: t('explorer.menu.deleteMany', { count: items.length }) }),
      });
    }
    return out;
  };

  return (
    <>
      <FileTree
        root={folder}
        refreshSignal={props.refreshSignal}
        initialExpanded={rememberedOpenDirs(folder)}
        onExpandedChange={rememberOpenDirs}
        onOpenFile={onOpenFile}
        ops={ops}
      />
      {menu ? (
        <RailGroupMenu
          x={menu.x}
          y={menu.y}
          label={t('explorer.menuFor', {
            name:
              menu.items.length > 1
                ? t('explorer.countItems', { count: menu.items.length })
                : (menu.items[0]?.name ?? nameOf(menu.root)),
          })}
          items={menuItems(menu)}
          testId="file-tree-menu"
          onClose={(restore) => {
            setMenu(null);
            if (restore) focusRow(menu.items.at(-1)?.path ?? null);
          }}
        />
      ) : null}
      {deleting ? (
        <DeleteFilesDialog
          root={folder}
          items={deleting.items}
          onClose={(went) => {
            setDeleting(null);
            focusRow(went ? deleting.then : (deleting.items.at(-1)?.path ?? null));
          }}
        />
      ) : null}
    </>
  );
}

/** `path` as it is from `root`, in this system's own slashes. */
const below = (path: string, root: string): string => path.slice(root.length).replace(/^[\\/]/, '');
