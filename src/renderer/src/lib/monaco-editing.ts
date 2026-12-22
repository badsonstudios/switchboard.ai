// What an editor you can type in adds (E43 step 5, §5.37): the source view's, and
// the editable side of Compare and merge.
import type * as monaco from 'monaco-editor/esm/vs/editor/edcore.main';

/**
 * Its suggestions would be every word in the file, over the line being typed, on
 * Enter: not wanted in prose, and the issue asks for none. `editContext` off: the
 * older hidden text box is the one that can be made to take keys in a popped-out
 * window (`lib/monaco-popout.ts`).
 */
export const EDITING: monaco.editor.IEditorOptions & monaco.editor.IGlobalEditorOptions = {
  editContext: false,
  quickSuggestions: false,
  suggestOnTriggerCharacters: false,
  wordBasedSuggestions: 'off',
  // a dropped file opens in the app; it is not text to insert
  dropIntoEditor: { enabled: false },
  pasteAs: { enabled: false },
  // U+2028 and its kind are left where they are, without a question
  unusualLineTerminators: 'off',
};
