// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { selectedText, setEditorSelection } from './selected-text';

afterEach(() => {
  setEditorSelection(() => null);
  document.body.innerHTML = '';
  document.getSelection()?.removeAllRanges();
});

const box = (tag: 'input' | 'textarea', value: string, from: number, to: number, type = 'text'): void => {
  const el = document.createElement(tag);
  if (tag === 'input') (el as HTMLInputElement).type = type;
  document.body.append(el);
  el.value = value;
  el.focus();
  if (type === 'text') el.setSelectionRange(from, to);
};

describe('selectedText', () => {
  it('is what the code editor with the keyboard has selected, before anything on the page', () => {
    box('input', 'in a box', 0, 8);
    setEditorSelection(() => 'openDocument');
    expect(selectedText()).toBe('openDocument');
    // an editor with nothing selected is an answer too
    setEditorSelection(() => '');
    expect(selectedText()).toBe('');
  });

  it('is part of a text box', () => {
    box('textarea', 'look for this one', 9, 13);
    expect(selectedText()).toBe('this');
  });

  it('is never a password, and a box of another kind has none', () => {
    box('input', 'secret', 0, 6, 'password');
    expect(selectedText()).toBe('');
  });

  it('is what is marked on the page', () => {
    document.body.innerHTML = '<p>some words here</p>';
    const range = document.createRange();
    range.setStart(document.querySelector('p')!.firstChild!, 5);
    range.setEnd(document.querySelector('p')!.firstChild!, 10);
    document.getSelection()!.addRange(range);
    expect(selectedText()).toBe('words');
  });

  it.each([
    ['two lines', ['one', 'two'].join(String.fromCharCode(10))],
    ['only spaces', '   '],
    ['a whole passage', 'x'.repeat(501)],
  ])('%s is nothing to look for', (_what, text) => {
    setEditorSelection(() => text);
    expect(selectedText()).toBe('');
  });
});
