// Monaco's half of `selected-text.ts`. Imported for its side effect, like
// `monaco-worker.ts`, by the two components that make code editors. A diff is two
// of them, and `getEditors` answers with both.
import * as monaco from 'monaco-editor/esm/vs/editor/edcore.main';
import { setEditorSelection } from './selected-text';

setEditorSelection(() => {
  const editor = monaco.editor.getEditors().find((e) => e.hasTextFocus());
  if (!editor) return null;
  const selection = editor.getSelection();
  return (selection && editor.getModel()?.getValueInRange(selection)) ?? '';
});
