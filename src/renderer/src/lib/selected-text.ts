// The words selected on screen, for a search to start from (issue 2094, §5.37).
//
// Monaco keeps its own selection, which the page knows nothing about, and it is
// loaded only when a file is first shown. So the code editor hands its reader in
// (`lib/monaco-selection.ts`) and nobody has to load Monaco to ask.

/** Longer than this is a passage, not something to look for. */
const MAX_CHARS = 500;

/** What is selected in the code editor that has the keyboard, or null when none has. */
type Reader = () => string | null;
let editorSelection: Reader = () => null;

export function setEditorSelection(read: Reader): void {
  editorSelection = read;
}

/** One line of selected text, or ''. */
export function selectedText(page: Document = document): string {
  let text = editorSelection();
  if (text === null) {
    const box = page.activeElement;
    const typing = box?.tagName === 'TEXTAREA' || (box?.tagName === 'INPUT' && (box as HTMLInputElement).type === 'text');
    if (typing) {
      const { value, selectionStart, selectionEnd } = box as HTMLInputElement | HTMLTextAreaElement;
      text = value.slice(selectionStart ?? 0, selectionEnd ?? 0);
    } else text = page.getSelection()?.toString() ?? '';
  }
  return text.trim() === '' || text.length > MAX_CHARS || /[\r\n]/.test(text) ? '' : text;
}
