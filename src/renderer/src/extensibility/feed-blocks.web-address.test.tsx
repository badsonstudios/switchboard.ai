// @vitest-environment jsdom
// A web address the AI wrote in code type, in the block that renders it
// (#1665): a click and Enter both reach the bridge's opener through the one
// link handler, and nothing else does. `lib/markdown-links.web-address.test.ts`
// owns what counts as an address; `e2e/feed-web-address.spec.ts` owns the
// round trip to main.
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { feedBlockRenderers } from './feed-blocks';
import { FeedSurfaceContext } from '../lib/feed-surface';
import type { FeedBlockDto } from '../lib/feed';
import { FEED_WEB_ADDRESS_ATTR } from '../lib/feed-paths';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const prose = feedBlockRenderers.find((r) => r.manifest.id === 'feed-block-markdown')!;
let root: Root;
let host: HTMLElement;
let openExternal: ReturnType<typeof vi.fn<(u: string) => Promise<boolean>>>;

async function mount(
  text: string,
  opts: { kind?: string; streaming?: boolean; folder?: string } = {}
): Promise<void> {
  const b = { seq: 1, kind: opts.kind ?? 'assistant', text, streaming: opts.streaming ?? false } as unknown as FeedBlockDto;
  await act(async () => {
    root.render(
      <FeedSurfaceContext.Provider value={{ folder: opts.folder }}>{prose.render(b)}</FeedSurfaceContext.Provider>
    );
  });
}
const web = (): HTMLElement | null => host.querySelector<HTMLElement>(`a[${FEED_WEB_ADDRESS_ATTR}]`);
async function fire(el: Element, e: Event): Promise<Event> {
  await act(async () => {
    el.dispatchEvent(e);
  });
  // the handler awaits the bridge before it is done
  await act(async () => {
    await Promise.resolve();
  });
  return e;
}

beforeAll(async () => {
  await initI18nForTests();
});
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  openExternal = vi.fn(async () => true);
  (window as unknown as { switchboard: unknown }).switchboard = {
    files: { openExternal, statForLinks: vi.fn(async (p: readonly string[]) => p.map(() => null)) },
  };
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe('a web address in code type, in its block (#1665)', () => {
  it('is a link in code type, titled with where it goes, even with no session folder', async () => {
    await mount('The preview is at `http://localhost:5173`.');
    const a = web();
    expect(a).not.toBeNull();
    expect(a!.querySelector('code')?.textContent).toBe('http://localhost:5173');
    expect(a!.getAttribute('title')).toBe('Open http://localhost:5173 in your browser');
  });

  it('a click on it opens exactly that address through the bridge, and does not navigate', async () => {
    await mount('Preview: `http://localhost:5173/app`', { folder: 'C:\\work\\app' });
    const e = await fire(web()!.querySelector('code')!, new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(e.defaultPrevented).toBe(true);
    expect(openExternal.mock.calls).toEqual([['http://localhost:5173/app']]);
  });

  it('Enter on it (the arrow walk’s stop) opens it, once, and the browser’s own Enter-click is prevented', async () => {
    await mount('Preview: `https://localhost:5173/`');
    const e = await fire(web()!, new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(e.defaultPrevented).toBe(true);
    expect(openExternal.mock.calls).toEqual([['https://localhost:5173/']]);
  });

  it('a held-down Enter opens it once, not once per repeat', async () => {
    await mount('Preview: `https://localhost:5173/`');
    await fire(web()!, new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    const repeat = await fire(
      web()!,
      new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true })
    );
    expect(repeat.defaultPrevented).toBe(true);
    expect(openExternal).toHaveBeenCalledTimes(1);
  });

  it('other keys on it do nothing', async () => {
    await mount('Preview: `https://localhost:5173/`');
    const e = await fire(web()!, new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }));
    expect(e.defaultPrevented).toBe(false);
    expect(openExternal).not.toHaveBeenCalled();
  });

  it('Enter on an ordinary link in a reply is left to the browser, as before', async () => {
    await mount('See [the docs](https://links.test/docs).');
    const e = await fire(host.querySelector('a')!, new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(e.defaultPrevented).toBe(false);
    expect(openExternal).not.toHaveBeenCalled();
  });

  it('a command, a fence, and a non-web scheme in code type stay plain code', async () => {
    await mount(
      'Run `curl http://localhost:3000`, not `javascript:alert(1)` or `file:///C:/x.exe`.\n\n```\nhttp://localhost:3000\n```\n'
    );
    expect(web()).toBeNull();
    expect(host.querySelector('a')).toBeNull();
  });

  it('nothing in a reply still arriving, and nothing in the user’s own words', async () => {
    await mount('At `http://localhost:5173`', { streaming: true });
    expect(web()).toBeNull();
    await mount('At `http://localhost:5173`', { kind: 'user' });
    expect(web()).toBeNull();
  });
});
