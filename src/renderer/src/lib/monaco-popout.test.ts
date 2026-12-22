// @vitest-environment jsdom
// The one place this app changes Monaco (E43 step 5). The real class is loaded,
// so an upgrade that renames what is changed fails here and not in a popout.
import { expect, it } from 'vitest';
import { TextAreaWrapper } from 'monaco-editor/esm/vs/editor/browser/controller/editContext/textArea/textAreaEditContextInput.js';
import { letPoppedOutEditorsType } from './monaco-popout';

it('a text box focused in another page counts as focused; one that is not does not', () => {
  const frame = document.body.appendChild(document.createElement('iframe'));
  const there = frame.contentDocument!;
  const box = there.body.appendChild(there.createElement('textarea'));
  const other = there.body.appendChild(there.createElement('textarea'));
  const wrapper = new TextAreaWrapper(box);
  box.focus();
  expect(there.activeElement).toBe(box);
  // Monaco's own answer, and why this exists: when this fails, delete the file
  expect(wrapper.hasFocus()).toBe(false);

  letPoppedOutEditorsType();
  expect(wrapper.hasFocus()).toBe(true);
  other.focus();
  expect(wrapper.hasFocus()).toBe(false);

  const here = document.body.appendChild(document.createElement('textarea'));
  const main = new TextAreaWrapper(here);
  expect(main.hasFocus()).toBe(false);
  here.focus();
  expect(main.hasFocus()).toBe(true);
  here.remove();
  expect(main.hasFocus()).toBe(false);
});
