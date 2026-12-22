// @vitest-environment jsdom
// The language list, and what Settings shows of it (issue 2096). Whether the text
// is really recoloured is `e2e/language-picker.spec.ts`'s.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import {
  FILE_LANGUAGES_KEY,
  getFileLanguages,
  resetPickedLanguages,
  setFileLanguage,
  useFileLanguage,
} from '../lib/language-memory';
import { uiSet } from '../lib/ui-state';
import { LanguageItem } from './LanguagePicker';
import { FileLanguagesSection } from './settings/FileLanguagesSection';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root;
let host: HTMLElement;

function File(props: { path: string; text?: string }): React.JSX.Element {
  const language = useFileLanguage(props.path, props.text ?? '');
  return (
    <div data-file={props.path} data-id={language.id}>
      <LanguageItem language={language} />
    </div>
  );
}

const q = <T extends HTMLElement = HTMLElement>(sel: string): T | null => host.querySelector<T>(sel);
const id = (path: string): string | undefined => q(`[data-file="${path}"]`)?.dataset.id;
const picker = (): HTMLElement | null => q('[data-testid="language-picker"]');
const search = (): HTMLInputElement => q<HTMLInputElement>('[data-testid="language-search"]')!;
const forAll = (): HTMLInputElement | null => q<HTMLInputElement>('[data-testid="language-for-all"]');
const highlighted = (): string | undefined => q('[role="option"][aria-selected="true"]')?.dataset.language;

const show = (...files: React.JSX.Element[]): Promise<void> => act(async () => root.render(<>{files}</>));
const click = (el: Element | null): Promise<void> => act(async () => (el as HTMLElement).click());
const open = (path: string): Promise<void> => click(q(`[data-file="${path}"] [data-testid="doc-language-button"]`));
const choose = (language: string): Promise<void> => click(q(`[data-language="${language}"]`));
const press = (key: string): Promise<void> =>
  act(async () => {
    search().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });
const type = (text: string): Promise<void> =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search(), text);
    search().dispatchEvent(new Event('input', { bubbles: true }));
  });

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  resetPickedLanguages();
  uiSet(FILE_LANGUAGES_KEY, undefined);
  await initI18nForTests();
});
afterEach(() => act(async () => root.unmount()));

describe('the language in the status bar', () => {
  it('asks for one only where the extension means nothing', async () => {
    const said = async (path: string, text = ''): Promise<string | null | undefined> => {
      await show(<File key={path} path={path} text={text} />);
      return q('[data-testid="doc-language"]')?.textContent;
    };
    expect(await said('/p/a.xyz')).toBe('Choose a language');
    expect(await said('/p/a.xyz', '#!/bin/sh\n')).toBe('Shell');
    expect(await said('/p/a.csv')).toBe('Plain text');
    expect(await said('/p/LICENSE')).toBe('Plain text');
    expect(await said('/p/a.cs')).toBe('C#');
  });

  it('opens over the button, ending where it ends', async () => {
    await show(<File key="a" path="/p/a.cs" />);
    const button = q('[data-testid="doc-language-button"]')!;
    button.getBoundingClientRect = () => new DOMRect(700, 500, 90, 16);
    const page = document.documentElement;
    Object.defineProperty(page, 'clientWidth', { value: 1000, configurable: true });
    Object.defineProperty(page, 'clientHeight', { value: 560, configurable: true });
    await open('/p/a.cs');
    // jsdom lays nothing out, so the list has no size of its own to take off
    expect(picker()!.style.insetInlineStart).toBe('790px');
  });

  it.each([
    // [the window's height, the button's top, the list's height]
    [700, 680, 340],
    [404, 385, 242],
    [220, 201, 180],
    [160, 141, 133],
  ])('in a window %i high it leaves some of the text to see, and stays off its button', async (high, top, height) => {
    await show(<File key="a" path="/p/a.cs" />);
    q('[data-testid="doc-language-button"]')!.getBoundingClientRect = () => new DOMRect(200, top, 90, 16);
    Object.defineProperty(document.documentElement, 'clientWidth', { value: 310, configurable: true });
    Object.defineProperty(document.documentElement, 'clientHeight', { value: high, configurable: true });
    await open('/p/a.cs');
    const { blockSize, insetBlockStart } = picker()!.style;
    expect(blockSize).toBe(`${height}px`);
    expect(parseFloat(insetBlockStart) + height).toBe(top - 4);
  });

  it('opens at the file’s language, with the keyboard in the search box', async () => {
    await show(<File key="a" path="/p/a.cs" />);
    await open('/p/a.cs');
    expect(document.activeElement).toBe(search());
    expect(highlighted()).toBe('csharp');
    expect(q('[aria-current="true"]')?.dataset.language).toBe('csharp');
    expect(search().getAttribute('aria-activedescendant')).toBe(q('[aria-selected="true"]')!.id);
  });
});

describe('picking', () => {
  it('by keyboard: type, Enter; the list stays for the tick box, and Enter again closes it', async () => {
    await show(<File key="a" path="/p/a.xyz" />, <File key="b" path="/p/b.xyz" />);
    await open('/p/a.xyz');
    await type('pyth');
    expect(highlighted()).toBe('python');
    await press('Enter');
    expect(id('/p/a.xyz')).toBe('python');
    expect(id('/p/b.xyz')).toBe('plaintext');
    expect(picker()).not.toBeNull();
    await press('Enter');
    expect(picker()).toBeNull();
    expect(document.activeElement).toBe(q('[data-file="/p/a.xyz"] button'));
  });

  it('the arrows walk the list round, a page at a time too', async () => {
    await show(<File key="a" path="/p/a.txt" />);
    await open('/p/a.txt');
    expect(highlighted()).toBe('plaintext');
    await press('ArrowUp');
    expect(highlighted()).toBe('yaml');
    await press('ArrowDown');
    expect(highlighted()).toBe('plaintext');
    await press('PageUp');
    expect(highlighted()).toBe('plaintext');
    await press('PageDown');
    expect(highlighted()).not.toBe('plaintext');
  });

  it('Escape, a press elsewhere and leaving it close the list; a press in it does not', async () => {
    await show(<File key="a" path="/p/a.cs" />);
    const down = (el: Element): Promise<void> =>
      act(async () => void el.dispatchEvent(new Event('pointerdown', { bubbles: true })));
    await open('/p/a.cs');
    await down(q('[role="listbox"]')!);
    expect(picker()).not.toBeNull();
    await down(document.body);
    expect(picker()).toBeNull();
    await open('/p/a.cs');
    await press('Escape');
    expect(picker()).toBeNull();
    const elsewhere = document.body.appendChild(document.createElement('button'));
    await open('/p/a.cs');
    await act(async () => elsewhere.focus());
    expect(picker()).toBeNull();
  });

  it('a press on words keeps the keyboard in the list; one in a box does what it always does', async () => {
    await show(<File key="a" path="/p/a.xyz" />);
    await open('/p/a.xyz');
    const kept = (el: Element): boolean =>
      !el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(kept(q('[data-language="python"]')!)).toBe(true);
    expect(kept(forAll()!.nextElementSibling!)).toBe(true);
    expect(kept(forAll()!)).toBe(false);
    expect(kept(search())).toBe(false);
  });

  it('plain text can be chosen for a file nobody knows, and the question goes', async () => {
    await show(<File key="a" path="/p/a.xyz" />);
    await open('/p/a.xyz');
    await choose('plaintext');
    expect(q('[data-testid="doc-language"]')?.textContent).toBe('Plain text');
  });

  it('says so when nothing matches', async () => {
    await show(<File key="a" path="/p/a.cs" />);
    await open('/p/a.cs');
    await type('zzqq');
    expect(host.querySelectorAll('[role="option"]')).toHaveLength(0);
    expect(picker()!.querySelector('[role="status"]')!.textContent).toBe('No language matches');
    await press('Enter');
    expect(id('/p/a.cs')).toBe('csharp');
  });
});

describe('use for all', () => {
  it('reaches the open files of that type, except one with a choice of its own; clearing it takes it back', async () => {
    const files = ['/p/a.xyz', '/p/b.XYZ', '/p/mine.xyz', '/p/other.abc'];
    await show(...files.map((f) => <File key={f} path={f} />));
    await open('/p/mine.xyz');
    await choose('lua');
    await press('Escape');
    await open('/p/a.xyz');
    await choose('python');
    expect(forAll()!.checked).toBe(false);
    expect(forAll()!.parentElement!.textContent).toBe('Use Python for all .xyz files');
    await click(forAll());
    expect(forAll()!.checked).toBe(true);
    expect(files.map(id)).toEqual(['python', 'python', 'lua', 'plaintext']);
    await click(forAll());
    expect(getFileLanguages().size).toBe(0);
    // the file it was picked for keeps it
    expect(files.map(id)).toEqual(['python', 'plaintext', 'lua', 'plaintext']);
  });

  it('is not on for a language that is not the remembered one, and says which is', async () => {
    setFileLanguage('*.xyz', 'python');
    await show(<File key="a" path="/p/a.xyz" />);
    await open('/p/a.xyz');
    expect(forAll()!.checked).toBe(true);
    await choose('ruby');
    expect(forAll()!.checked).toBe(false);
    expect(picker()!.textContent).toContain('They use Python now');
    expect(getFileLanguages().get('*.xyz')).toBe('python');
  });

  it('a file with no extension offers its name', async () => {
    await show(<File key="a" path="/p/Makefile" />, <File key="b" path="/q/Makefile" />);
    await open('/p/Makefile');
    await choose('shell');
    expect(forAll()!.parentElement!.textContent).toBe('Use Shell for all files named Makefile');
    await click(forAll());
    expect(id('/q/Makefile')).toBe('shell');
  });

  it('is not offered where it would change nothing, and the keyboard is not lost with it', async () => {
    await show(<File key="a" path="/p/a.cs" />);
    await open('/p/a.cs');
    expect(forAll()).toBeNull();
    expect(picker()!.textContent).toContain('.cs files are C# already');
    await act(async () => setFileLanguage('*.cs', 'csharp'));
    await act(async () => forAll()!.focus());
    await click(forAll());
    expect(forAll()).toBeNull();
    expect(document.activeElement).toBe(search());
  });
});

describe('in Settings', () => {
  const row = (key: string): HTMLElement => q(`[data-file-language="${key}"]`)!;
  it('a remembered type can be given another language, or removed, and an open file follows', async () => {
    setFileLanguage('*.xyz', 'python');
    setFileLanguage('makefile', 'shell');
    await show(<File key="a" path="/p/a.xyz" />, <FileLanguagesSection key="s" />);
    expect([...host.querySelectorAll('[data-file-language]')].map((r) => r.querySelector('span')!.textContent)).toEqual([
      '.xyz',
      'makefile',
    ]);
    const select = row('*.xyz').querySelector('select')!;
    expect(select.value).toBe('python');
    await act(async () => {
      select.value = 'ruby';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(id('/p/a.xyz')).toBe('ruby');
    await click(row('*.xyz').querySelector('button'));
    expect(id('/p/a.xyz')).toBe('plaintext');
    // the next row's button, so a keyboard user is still in the list
    expect(document.activeElement).toBe(row('makefile').querySelector('button'));
    await click(row('makefile').querySelector('button'));
    expect(host.textContent).toContain('None yet');
    expect(document.activeElement).toBe(q('[role="list"]'));
  });
});
