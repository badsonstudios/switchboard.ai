// A key that a read-only editor drops (E43 step 6c, issue 2108). Monaco says so for
// text that is typed or pasted, and says nothing for Undo, Backspace and the other
// keys whose commands are simply switched off.
import type * as monaco from 'monaco-editor/esm/vs/editor/edcore.main';

type Key = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

/** Would this key change the text, if the text could be changed? */
export function changesText(e: Key): boolean {
  const erases = e.key === 'Backspace' || e.key === 'Delete' || e.key === 'Enter';
  if (e.ctrlKey || e.metaKey) {
    if (e.altKey) return false;
    // undo, redo, cut, paste; comment, indent; delete the line
    return erases || /^[zyxv/[\]]$/i.test(e.key) || (e.shiftKey && /^k$/i.test(e.key));
  }
  // the line moved or copied up and down
  if (e.altKey) return e.key === 'ArrowUp' || e.key === 'ArrowDown';
  return erases || e.key === 'Tab';
}

/** Calls back for each key a read-only editor drops, sometimes twice for the same one. */
export function whenReadOnlyRefuses(
  editor: monaco.editor.ICodeEditor,
  refused: () => void
): { dispose(): void } {
  const subs = [
    editor.onDidAttemptReadOnlyEdit(refused),
    editor.onKeyDown((e) => {
      if (editor.getRawOptions().readOnly && changesText(e.browserEvent)) refused();
    }),
  ];
  return { dispose: () => subs.forEach((s) => s.dispose()) };
}
