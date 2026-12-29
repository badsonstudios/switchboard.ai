// @vitest-environment jsdom
// Files a session sent (issue 2358), in the block that shows them. Which files
// may be shown at all is main's (`main/feed/sent-file*.test.ts`); that one is
// really drawn is the real app's (`e2e/feed-sent-files.spec.ts`).
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { feedBlockRenderers } from './feed-blocks';
import { FEED_STOP_SELECTOR } from '../lib/feed-keys';
import { blockVisible, type FeedBlockDto } from '../lib/feed';
import { foldKind } from '../lib/feed-folds';
import { setDocumentOpener } from '../lib/document-open';
import type { SentFileLook, SentFileOpen } from '../../../shared/sent-file';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let n = 0;
/** a handle nobody used before: what a file was is remembered by it */
const handle = (): string => `aaaaaaaa-2222-4333-8444-${String(++n).padStart(12, '0')}`;
let root: Root;
let host: HTMLElement;
let looks: Record<string, SentFileLook>;
let opens: Record<string, SentFileOpen>;
const openViewable = vi.fn<(p: string) => Promise<boolean>>();
const openFromReply = vi.fn<(p: string) => Promise<unknown>>();
const opener = vi.fn<(p: string) => void>();

const rendererFor = (b: FeedBlockDto) =>
  [...feedBlockRenderers].sort((x, y) => x.order - y.order).find((r) => r.matches(b))!;
async function mount(b: FeedBlockDto): Promise<void> {
  await act(async () => root.render(rendererFor(b).render(b)));
}
const sent = (files: Array<{ id: string; name: string }>, extra: object = {}): FeedBlockDto =>
  ({
    seq: 1,
    kind: 'tool',
    sidechain: false,
    tool: {
      name: 'SendUserFile',
      category: 'other',
      summary: '',
      detail: '{"files":[]}',
      out: '1 file delivered to user.',
      caption: 'The start screen',
      sent: { files },
      ...extra,
    },
  }) as unknown as FeedBlockDto;
const press = async (): Promise<void> => {
  await act(async () => host.querySelector<HTMLButtonElement>('button[data-sent-file]')!.click());
};

beforeAll(async () => {
  await initI18nForTests();
});
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  looks = {};
  opens = {};
  openViewable.mockReset().mockResolvedValue(true);
  openFromReply.mockReset().mockResolvedValue('opened');
  opener.mockReset();
  setDocumentOpener(opener);
  (window as unknown as { switchboard: unknown }).switchboard = {
    transcripts: {
      sentFile: (id: string) => Promise.resolve(looks[id] ?? { state: 'gone' }),
      openSentFile: (id: string) => Promise.resolve(opens[id] ?? { ok: false, look: { state: 'gone' } }),
    },
    files: { openViewable, openFromReply },
  };
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  setDocumentOpener(null);
});

describe('a sent picture', () => {
  it('is drawn without a press, by handle, at its own shape under the caps, with its caption', async () => {
    const id = handle();
    looks[id] = { state: 'picture', width: 1280, height: 1680 };
    await mount(sent([{ id, name: 'screen.png' }]));
    const img = host.querySelector('img')!;
    expect(img.getAttribute('src')).toBe(`sb-doc-image://sent/?id=${id}`);
    expect([img.getAttribute('width'), img.getAttribute('height')]).toEqual(['320', '420']);
    expect(img.getAttribute('alt')).toBe('screen.png');
    expect(host.querySelector('[data-sent-caption]')!.textContent).toBe('The start screen');
    expect(host.textContent).toContain('Sent you a file');
    const button = host.querySelector('button[data-sent-file]')!;
    expect(button.getAttribute('aria-label')).toBe('Open screen.png at full size');
    expect(button.getAttribute('tabindex')).toBe('-1');
    expect(button.matches(FEED_STOP_SELECTOR)).toBe(true);
  });

  it('a press opens it where the conversation’s other pictures open, and does not unfold the box', async () => {
    const id = handle();
    looks[id] = { state: 'picture', width: 2, height: 1 };
    opens[id] = { ok: true, path: '/tmp/screen.png' };
    await mount(sent([{ id, name: 'screen.png' }]));
    await press();
    expect(openViewable).toHaveBeenCalledWith('/tmp/screen.png');
    expect(opener).not.toHaveBeenCalled();
    expect(host.querySelector('[data-feed-expander]')!.getAttribute('aria-expanded')).toBe('false');
  });

  it('a drawing that can carry a script opens in the viewer, never in the browser', async () => {
    const id = handle();
    looks[id] = { state: 'picture' };
    opens[id] = { ok: true, path: '/tmp/plan.svg' };
    await mount(sent([{ id, name: 'plan.svg' }]));
    await press();
    expect(opener).toHaveBeenCalledWith('/tmp/plan.svg', undefined);
    expect(openViewable).not.toHaveBeenCalled();
    expect(openFromReply).not.toHaveBeenCalled();
  });

  it('that will not draw is no broken picture: the sentence when it has gone, a card when it has not', async () => {
    for (const [now, selector] of [
      [{ state: 'gone' }, '[data-sent-file-gone="gone"]'],
      [{ state: 'picture', width: 2, height: 1 }, 'button.feed-sent-card'],
    ] as const) {
      const id = handle();
      looks[id] = { state: 'picture', width: 2, height: 1 };
      await mount(sent([{ id, name: 'a.png' }]));
      looks[id] = now;
      await act(async () => host.querySelector('img')!.dispatchEvent(new Event('error')));
      expect(host.querySelector('img')).toBeNull();
      expect(host.querySelector(selector)).not.toBeNull();
    }
  });
});

describe('any other sent file', () => {
  it('is a card with its name and size that opens in the viewer; two files are two', async () => {
    const [a, b] = [handle(), handle()];
    looks[a] = { state: 'file', size: 2048 };
    looks[b] = { state: 'picture', width: 2, height: 1 };
    opens[a] = { ok: true, path: '/tmp/report.md' };
    await mount(sent([{ id: a, name: 'report.md' }, { id: b, name: 'b.png' }]));
    expect(host.textContent).toContain('Sent you 2 files');
    const card = host.querySelector('.feed-sent-card')!;
    expect(card.textContent).toContain('report.md');
    expect(card.textContent).toContain('2.0 KB');
    expect(host.querySelectorAll('img')).toHaveLength(1);
    await press();
    expect(opener).toHaveBeenCalledWith('/tmp/report.md', undefined);
  });

  it('that the viewer has nothing to show of goes to the route that never runs a program', async () => {
    const id = handle();
    looks[id] = { state: 'file', size: 1 };
    opens[id] = { ok: true, path: '/tmp/setup.exe' };
    await mount(sent([{ id, name: 'setup.exe' }]));
    await press();
    expect(openFromReply).toHaveBeenCalledWith('/tmp/setup.exe');
    expect(opener).not.toHaveBeenCalled();
    expect(openViewable).not.toHaveBeenCalled();
  });

  it('that went away says so in a sentence, when it is drawn and when it is pressed', async () => {
    const [early, late] = [handle(), handle()];
    await mount(sent([{ id: early, name: 'early.md' }]));
    expect(host.querySelector('[data-sent-file-gone="gone"]')!.textContent).toContain('This file is no longer there.');
    expect(host.querySelector('button[data-sent-file]')).toBeNull();
    looks[late] = { state: 'file', size: 1 };
    await mount(sent([{ id: late, name: 'late.md' }]));
    await press();
    expect(host.querySelector('[data-sent-file-gone="gone"]')!.textContent).toContain('late.md');
  });

  it.each([
    ['unknown-place', 'without saying which folder'],
    ['network', 'on another computer'],
    ['not-a-file', 'not a file'],
    ['unreadable', 'could not be read'],
  ] as const)('%s has a sentence of its own', async (state, words) => {
    const id = handle();
    looks[id] = { state };
    await mount(sent([{ id, name: 'x' }]));
    expect(host.textContent).toContain(words);
  });

  it('files past the limit are counted', async () => {
    const id = handle();
    await mount(sent([{ id, name: 'x' }], { sent: { files: [{ id, name: 'x' }], more: 3 } }));
    expect(host.textContent).toContain('Sent you 4 files');
    expect(host.textContent).toContain('3 more files were sent');
  });
});

describe('where it stands in the conversation', () => {
  it('is in no tool group and shown at every setting; a call that sent nothing is the plain row', () => {
    const b = sent([{ id: handle(), name: 'x' }]);
    expect(foldKind(b)).toBeNull();
    for (const v of ['quiet', 'normal', 'firehose'] as const) expect(blockVisible(b, v)).toBe(true);
    const failed = sent([], { sent: undefined, failed: true });
    expect(rendererFor(failed).manifest.id).toBe('feed-block-tool');
    expect(blockVisible(failed, 'quiet')).toBe(false);
  });

  it('the call itself is behind the expander', async () => {
    await mount(sent([{ id: handle(), name: 'x' }]));
    expect(host.querySelector('pre')).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-feed-expander]')!.click());
    expect(host.querySelector('pre')!.textContent).toContain('1 file delivered to user.');
  });
});
