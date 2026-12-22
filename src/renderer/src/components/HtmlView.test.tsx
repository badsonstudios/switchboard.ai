// @vitest-environment jsdom
// What the HTML preview says, and what it passes on (issue 2090). The page itself,
// its picture and the box round it are `e2e/html-preview.spec.ts`'s.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { HtmlPreviewEvent, HtmlPreviewState } from '../../../shared/html-preview';
import type { EditorStatusItem, EditorViewContext } from '../extensibility/contributions';
import { initI18nForTests } from '../i18n/test-i18n';
import { drawPicture } from '../lib/html-surface';
import { HtmlView } from './HtmlView';

vi.mock('../lib/html-surface', async (original) => ({ ...(await original<object>()), drawPicture: vi.fn() }));
vi.mock('../lib/use-view-pane', () => {
  const pane = { width: 400, height: 300, ratio: 1 };
  return { useViewPane: () => ({ pane }) };
});

let host: HTMLDivElement;
let root: Root;
let status: readonly EditorStatusItem[];
let emit: (event: HtmlPreviewEvent) => void;
let remoteAnswer: boolean;
const open = vi.fn();
const handle = { resize: vi.fn(), input: vi.fn(), drawn: vi.fn(), reload: vi.fn(), copy: vi.fn(), setRemote: vi.fn(), close: vi.fn() };

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
  vi.useFakeTimers();
  vi.clearAllMocks();
  remoteAnswer = true;
  handle.setRemote.mockImplementation(async () => remoteAnswer);
  open.mockImplementation((_request: unknown, onEvent: typeof emit) => {
    emit = onEvent;
    return handle;
  });
  vi.stubGlobal('switchboard', { htmlPreview: { open } });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  status = [];
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const setStatus = (items: readonly EditorStatusItem[]): void => void (status = items);
const memory: { value?: unknown } = {};
const render = (extra: Partial<EditorViewContext> = {}): void =>
  act(() =>
    root.render(<HtmlView ctx={{ path: '/p/a.html', moved: 0, unsaved: false, memory, setStatus, ...extra } as EditorViewContext} />)
  );
const says = (state: Partial<HtmlPreviewState>): void =>
  act(() =>
    emit({
      kind: 'state',
      state: { phase: 'shown', remote: false, remoteEnded: false, blockedHosts: [], scroll: { x: 0, y: 0 }, ...state },
    })
  );
const find = (id: string): HTMLElement | null => host.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const press = async (el: HTMLElement | null): Promise<void> => {
  await act(async () => el!.click());
};

it('shows one page for as long as it is up, and closes it after', () => {
  render();
  render({ moved: 1 });
  expect(open).toHaveBeenCalledTimes(1);
  expect(open.mock.calls[0][0]).toMatchObject({ path: '/p/a.html', surface: { width: 400, height: 300, ratio: 1 } });
  render({ path: '/p/b.html' });
  expect(handle.close).toHaveBeenCalledTimes(1);
  expect(open).toHaveBeenCalledTimes(2);
  act(() => root.render(null));
  expect(handle.close).toHaveBeenCalledTimes(2);
});

it('comes back to where the reader was', () => {
  render();
  says({ scroll: { x: 0, y: 640 } });
  act(() => root.render(null));
  render();
  expect(open.mock.calls[1][0]).toMatchObject({ scroll: { x: 0, y: 640 } });
});

it('names what was blocked, and says what allowing it means before it is allowed', async () => {
  render();
  says({});
  expect(find('html-blocked')).toBeNull();
  says({ blockedHosts: ['a.example', 'b.example', 'c.example', 'd.example', 'e.example'] });
  const notice = find('html-blocked')!;
  expect(notice.textContent).toContain('Remote content blocked: a.example, b.example, c.example and 2 more.');
  expect(notice.textContent).toContain('An allowed page can also send');
  await press(notice.querySelector('button'));
  expect(handle.setRemote).toHaveBeenLastCalledWith(true);
  says({ remote: true });
  expect(find('html-blocked')).toBeNull();
  await press(find('html-remote-on')!.querySelector('button'));
  expect(handle.setRemote).toHaveBeenLastCalledWith(false);
});

it('says so when a change ended it, or got in before it', async () => {
  render();
  says({ remoteEnded: true });
  expect(find('html-blocked')!.textContent).toContain('A file this page uses has changed');
  says({ blockedHosts: ['a.example'] });
  expect(find('html-blocked')!.textContent).not.toContain('has changed');
  remoteAnswer = false;
  await press(find('html-blocked')!.querySelector('button'));
  expect(find('html-blocked')!.textContent).toContain('A file this page uses has changed');
});

it('says when it is not showing what is being typed', () => {
  render();
  expect(find('html-unsaved')).toBeNull();
  render({ unsaved: true });
  expect(find('html-unsaved')!.textContent).toMatch(/last saved/);
  expect(open).toHaveBeenCalledTimes(1);
});

it('says why a page stopped, and starts it again', async () => {
  render();
  says({ phase: 'stopped', stop: 'hung' });
  expect(find('html-stopped')!.textContent).toContain('stopped answering');
  await press(find('html-stopped')!.querySelector('button'));
  expect(handle.reload).toHaveBeenCalled();
});

it('asks for the next picture even when one could not be drawn', () => {
  render();
  vi.mocked(drawPicture).mockImplementationOnce(() => {
    throw new Error('no');
  });
  expect(() => emit({ kind: 'picture', picture: {} as never })).toThrow();
  expect(handle.drawn).toHaveBeenCalledTimes(1);
});

it('sends keys and clicks on, leaves chords alone, and puts moves together', () => {
  render();
  const stage = find('html-stage')!;
  const key = (init: KeyboardEventInit): KeyboardEvent => {
    const e = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    act(() => void stage.dispatchEvent(e));
    return e;
  };
  expect(key({ key: 'x' }).defaultPrevented).toBe(true);
  expect(key({ key: 'p', ctrlKey: true }).defaultPrevented).toBe(false);
  expect(key({ key: 'Tab' }).defaultPrevented).toBe(false);
  expect(key({ key: 'Escape' }).defaultPrevented).toBe(false);
  key({ key: 'a', ctrlKey: true });
  key({ key: 'c', ctrlKey: true });
  expect(handle.copy).toHaveBeenCalledTimes(1);
  expect(handle.input.mock.invocationCallOrder[0]).toBeLessThan(handle.copy.mock.invocationCallOrder[0]);
  for (const x of [1, 2, 3]) {
    act(() => void stage.dispatchEvent(new MouseEvent('pointermove', { bubbles: true, clientX: x, clientY: 9 })));
  }
  act(() => void stage.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 3, clientY: 9, detail: 2 })));
  act(() => void stage.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 2 })));
  act(() => void vi.advanceTimersByTime(20));
  expect(handle.input.mock.calls.flat(2)).toMatchObject([
    { type: 'key', key: 'x' },
    { type: 'key', key: 'Escape' },
    { type: 'select-all' },
    { type: 'move', x: 3, y: 9 },
    { type: 'down', x: 3, y: 9, clicks: 2 },
  ]);
});

it('puts the address under the pointer in the status bar', () => {
  render();
  act(() => emit({ kind: 'link', url: 'https://example.com/' }));
  expect(status).toEqual([{ id: 'link', text: 'https://example.com/' }]);
  act(() => root.render(null));
  expect(status).toEqual([]);
});

it('says it cannot, where there is nothing to draw it', () => {
  vi.stubGlobal('switchboard', {});
  render();
  expect(find('html-stopped')!.textContent).toMatch(/couldn't be started/);
});
