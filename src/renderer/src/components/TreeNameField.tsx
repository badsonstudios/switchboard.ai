// Typing a name in the tree (E43 step 8, §5.37): for a new file or folder, or a
// new name for one that is there.
//
// ENTER IS THE ONLY WAY A NAME IS TAKEN. Escape gives up, and so does going
// somewhere else: a click that was meant for something else must not rename a file.
// Another window coming to the front is not going somewhere else.
//
// THE KEYBOARD IS THE USER'S. Only Escape hands it back to the tree. Whoever went
// somewhere else is there, and what they type next must not land on a row, where
// Delete and Enter mean something.
//
// A name that cannot be used keeps the field open, with what is wrong under it.
import React from 'react';
import { useTranslation } from 'react-i18next';
import type { Naming } from '../lib/file-tree-model';

export function TreeNameField(props: {
  naming: Naming;
  /** px before the field: the row's own indent */
  indent: number;
  level: number;
  /** null when it is done; otherwise what is wrong, in words. `here`: is the user still at it? */
  onName: (name: string, here: () => boolean) => Promise<string | null>;
  /** `back`: the keyboard is to go back to the tree */
  onCancel: (back: boolean) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const { naming } = props;
  const was = naming.type === 'rename' ? naming.name : '';
  const input = React.useRef<HTMLInputElement | null>(null);
  const problemId = React.useId();
  const [value, setValue] = React.useState(was);
  const [problem, setProblem] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  /** asked for or given up: the field going away must not count as a second answer */
  const settled = React.useRef(false);
  /** the user went somewhere else while main was asked */
  const away = React.useRef(false);

  React.useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.focus();
    // the name without its extension is what is usually changed
    const dot = naming.kind === 'dir' ? -1 : was.lastIndexOf('.');
    el.setSelectionRange(0, dot > 0 ? dot : was.length);
    el.scrollIntoView?.({ block: 'nearest' });
  }, []);

  const cancel = (back: boolean): void => {
    if (settled.current) {
      away.current = !back;
      return;
    }
    settled.current = true;
    props.onCancel(back);
  };
  const submit = (): void => {
    if (settled.current) return;
    settled.current = true;
    setBusy(true);
    void props.onName(value, () => !away.current).then((wrong) => {
      if (wrong === null) return; // the field is gone
      settled.current = false;
      setBusy(false);
      setProblem(wrong);
      // it stays to say why, and is given up like any other once it is clicked and left
      if (!away.current) input.current?.focus();
    });
  };

  const label =
    naming.type === 'rename'
      ? t('explorer.renameLabel', { name: naming.name })
      : t(naming.kind === 'dir' ? 'explorer.newFolderLabel' : 'explorer.newFileLabel');

  return (
    <div
      role="treeitem"
      aria-level={props.level}
      aria-label={label}
      style={{ paddingInlineStart: props.indent, paddingInlineEnd: 8, paddingBlock: 1 }}
      data-testid="file-tree-naming"
    >
      <input
        ref={input}
        type="text"
        value={value}
        aria-label={label}
        aria-invalid={problem !== null || undefined}
        aria-describedby={problem !== null ? problemId : undefined}
        aria-busy={busy || undefined}
        readOnly={busy}
        spellCheck={false}
        autoComplete="off"
        data-testid="file-tree-name"
        onChange={(e) => {
          setValue(e.target.value);
          setProblem(null);
        }}
        onKeyDown={(e) => {
          // F2, Delete and the arrows are the field's while it is open
          e.stopPropagation();
          // an input method's own Enter picks a word
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter') {
            e.preventDefault();
            submit();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            cancel(true);
          }
        }}
        onFocus={() => {
          away.current = false;
        }}
        // the system's own menu, with Paste in it, and not the tree's
        onContextMenu={(e) => e.stopPropagation()}
        onBlur={(e) => {
          // still the active element: it is the window that lost the keyboard
          if (e.currentTarget.ownerDocument.activeElement !== e.currentTarget) cancel(false);
        }}
        style={{
          boxSizing: 'border-box',
          inlineSize: '100%',
          padding: '1px 5px',
          border: `1px solid ${problem === null ? 'var(--control-edge)' : 'var(--status-crashed-ink)'}`,
          borderRadius: 3,
          background: 'var(--panel2)',
          color: 'var(--text)',
          fontFamily: 'var(--font-ui)',
          fontSize: 12,
        }}
      />
      {problem !== null ? (
        <div
          id={problemId}
          role="alert"
          data-testid="file-tree-name-problem"
          style={{ paddingBlock: '3px 2px', fontSize: 11, color: 'var(--status-crashed-ink)', overflowWrap: 'anywhere' }}
        >
          {problem}
        </div>
      ) : null}
    </div>
  );
}
