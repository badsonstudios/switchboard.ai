// Typing in an editor whose panel is in its own window (E43 step 5, §5.37).
//
// Monaco asks "is my text box focused?" by looking at the focused element of the
// MAIN page. A popped-out panel is in another page, so its answer there is always
// no, and an editor that believes it is not focused takes the next key as text
// pasted from nowhere: one letter put the whole file in again. Monaco has a list
// of extra windows for this and does not export the way to add to it.
//
// So the question is asked of the page the text box is really in. In the main
// window that is the same answer as before.
import { TextAreaWrapper } from 'monaco-editor/esm/vs/editor/browser/controller/editContext/textArea/textAreaEditContextInput.js';

export function isFocusedInItsPage(el: HTMLElement): boolean {
  return el.isConnected && (el.getRootNode() as Document | ShadowRoot).activeElement === el;
}

let installed = false;

/** Called before the first editor that can be typed in is built. */
export function letPoppedOutEditorsType(): void {
  if (installed) return;
  installed = true;
  TextAreaWrapper.prototype.hasFocus = function hasFocus(this: { _actual: HTMLElement }): boolean {
    return isFocusedInItsPage(this._actual);
  };
}
