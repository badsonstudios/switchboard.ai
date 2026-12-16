// @vitest-environment jsdom
// Issue 1607: the continue the user scheduled went out when the usage limit
// reset. One quiet line, placed by main only after the send.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { feedBlockRenderers } from './feed-blocks';
import type { FeedBlockDto } from '../lib/feed';
import { blockVisible } from '../lib/feed';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

let root: Root;
let host: HTMLElement;

beforeAll(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  await initI18nForTests();
});
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const block = (at: string): FeedBlockDto => ({ seq: 1, kind: 'reset-continue', resetContinue: { at }, sidechain: false });

function renderBlock(b: FeedBlockDto): Element | null {
  const r = feedBlockRenderers.filter((x) => x.matches(b)).sort((a, z) => a.order - z.order)[0];
  act(() => root.render(<>{r.render(b)}</>));
  return host.querySelector('[data-reset-continue-line]');
}

describe('the reset-continue line', () => {
  it('says the limit reset and the scheduled message went, with when', () => {
    const line = renderBlock(block(new Date(2026, 11, 15, 15, 41).toISOString()))!;
    expect(line.textContent).toContain('Usage limit reset');
    expect(line.textContent).toContain('sent your scheduled message');
    expect(line.textContent).toContain('3:41');
  });

  it('a mark with no readable time draws nothing', () => {
    expect(renderBlock(block('not a date'))).toBeNull();
    expect(host.textContent).toBe('');
  });

  it('is shown at every Feed setting', () => {
    for (const v of ['quiet', 'normal', 'firehose'] as const) {
      expect(blockVisible(block('2026-12-15T15:41:00.000Z'), v)).toBe(true);
    }
  });
});
