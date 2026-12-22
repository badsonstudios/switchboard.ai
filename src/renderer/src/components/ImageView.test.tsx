// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_DOC_IMAGE_BYTES, docImagePath } from '../../../shared/doc-image';
import type { EditorStatusItem, EditorViewContext } from '../extensibility/contributions';
import { initI18nForTests } from '../i18n/test-i18n';
import { ImageView } from './ImageView';

/** jsdom loads no pictures, so each probe waits here to be answered. */
let probes: Array<{ src: string; onload?: (() => void) | null; onerror?: (() => void) | null; naturalWidth: number; naturalHeight: number }>;
let host: HTMLDivElement;
let root: Root;
let status: readonly EditorStatusItem[];

const context = (path: string, extra: Partial<EditorViewContext> = {}): EditorViewContext => ({
  path,
  version: 1,
  moved: 0,
  text: '',
  unsaved: false,
  truncated: false,
  unfinished: false,
  showSource: () => {},
  beside: false,
  memory: {},
  size: 2048,
  openExternally: () => {},
  revealInFolder: () => {},
  setStatus: (items) => void (status = items),
  setFind: () => {},
  openFind: () => {},
  ...extra,
});
const show = (ctx: EditorViewContext): Promise<void> => act(async () => root.render(<ImageView ctx={ctx} />));
const loads = (width: number, height: number): Promise<void> =>
  act(async () => {
    const p = probes[probes.length - 1];
    p.naturalWidth = width;
    p.naturalHeight = height;
    p.onload?.();
  });
const card = (): string | null | undefined => host.querySelector('[data-testid="doc-card-reason"]')?.textContent;
const picture = (): HTMLImageElement | null => host.querySelector('img');

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
  probes = [];
  status = [];
  vi.stubGlobal(
    'Image',
    class {
      src = '';
      naturalWidth = 0;
      naturalHeight = 0;
      constructor() {
        probes.push(this);
      }
    }
  );
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe('ImageView (issue 2088)', () => {
  it('asks the scoped handler for the file, and says its size in the status bar', async () => {
    await show(context('/p/logo.png'));
    expect(picture()).toBeNull();
    await loads(1200, 800);
    expect(docImagePath(picture()!.src)).toBe('/p/logo.png');
    expect(status.map((s) => s.text)).toEqual(['1,200 × 800', '2.0 KB']);
  });

  it('fits until asked for 100%', async () => {
    await show(context('/p/logo.png'));
    await loads(10, 10);
    const stage = (): string | null => host.querySelector('[data-testid="image-stage"]')!.getAttribute('data-fit');
    expect(stage()).toBe('true');
    await act(async () => [...host.querySelectorAll('button')].find((b) => b.textContent === '100%')!.click());
    expect(stage()).toBe('false');
  });

  it('never asks for a file over the limit', async () => {
    await show(context('/p/huge.png', { size: MAX_DOC_IMAGE_BYTES + 1 }));
    expect(probes).toEqual([]);
    expect(card()).toContain('20 MB');
  });

  it('does not put a small file with enormous dimensions on the page', async () => {
    await show(context('/p/bomb.png'));
    await loads(30_000, 30_000);
    expect(picture()).toBeNull();
    expect(card()).toContain('30,000 × 30,000');
    expect(status).toEqual([]);
  });

  it('does not hold an SVG to that: it has no pixels of its own', async () => {
    await show(context('/p/plan.svg'));
    await loads(30_000, 30_000);
    expect(picture()).not.toBeNull();
  });

  it('says so when the bytes are not a picture', async () => {
    await show(context('/p/liar.png'));
    await act(async () => probes[0].onerror?.());
    expect(card()).toContain("couldn't be read");
  });

  it('fetches again under a new address when the file changed, keeping the old one until then', async () => {
    await show(context('/p/logo.png'));
    await loads(10, 10);
    const first = picture()!.src;
    await show(context('/p/logo.png', { version: 2 }));
    expect(picture()!.src).toBe(first);
    await loads(20, 20);
    expect(picture()!.src).not.toBe(first);
    expect(status[0].text).toBe('20 × 20');
  });

  it('takes its facts back when it goes', async () => {
    await show(context('/p/logo.png'));
    await loads(10, 10);
    await act(async () => root.render(<></>));
    expect(status).toEqual([]);
  });
});
