// @vitest-environment jsdom
// Issue 1660: a notice Claude Code sent about the conversation itself, drawn
// as one calm, persistent line in the CLI's own words. Today the only kind is
// "a resumed session's earlier messages weren't loaded".
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { feedBlockRenderers } from './feed-blocks';
import type { FeedBlockDto } from '../lib/feed';
import { blockVisible } from '../lib/feed';
import { CLI_NOTICE_TEXT_MAX } from '../../../shared/cli-notice';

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

const SENTENCE =
  "Messages in this session from before Dec 14, 3:05 PM weren't loaded. Claude won't see them, so repeat anything it still needs.";

const block = (cliNotice: unknown): FeedBlockDto =>
  ({ seq: 1, kind: 'cli-notice', cliNotice, sidechain: false }) as FeedBlockDto;

function renderBlock(b: FeedBlockDto): HTMLElement | null {
  const r = feedBlockRenderers.filter((x) => x.matches(b)).sort((a, z) => a.order - z.order)[0];
  act(() => root.render(<>{r.render(b)}</>));
  return host.querySelector<HTMLElement>('[data-cli-notice]');
}

describe('the Claude Code notice line', () => {
  it('"earlier messages weren\'t loaded": the CLI\'s sentence, a hint, and its kind', () => {
    const line = renderBlock(block({ kind: 'history-not-loaded', text: SENTENCE }))!;
    expect(line.getAttribute('data-cli-notice-kind')).toBe('history-not-loaded');
    expect(line.textContent).toBe(SENTENCE);
    expect(line.getAttribute('role')).toBe('note');
    expect(line.getAttribute('aria-label')).toBe('Notice from Claude Code');
    expect(line.getAttribute('title')).toContain('without its earlier messages');
  });

  it('is drawn by its own renderer, not the prose fallback', () => {
    const b = block({ kind: 'history-not-loaded', text: SENTENCE });
    const r = feedBlockRenderers.filter((x) => x.matches(b)).sort((a, z) => a.order - z.order)[0];
    expect(r.manifest.id).toBe('feed-block-cli-notice');
  });

  it('the text is text: markup in it is not markup', () => {
    const line = renderBlock(block({ kind: 'history-not-loaded', text: '<b>bold</b> **not bold**' }))!;
    expect(line.querySelector('b')).toBeNull();
    expect(line.textContent).toBe('<b>bold</b> **not bold**');
  });

  it('the text is bounded', () => {
    const line = renderBlock(block({ kind: 'history-not-loaded', text: 'x'.repeat(CLI_NOTICE_TEXT_MAX + 50) }))!;
    expect(line.textContent).toHaveLength(CLI_NOTICE_TEXT_MAX);
  });

  it.each([
    ['a kind this build does not know', { kind: 'conversation-not-saved', text: SENTENCE }],
    ['no notice at all', undefined],
    ['text that is not a string', { kind: 'history-not-loaded', text: 7 }],
    ['empty text', { kind: 'history-not-loaded', text: '  ' }],
  ])('%s draws nothing', (_what, n) => {
    expect(renderBlock(block(n))).toBeNull();
    expect(host.textContent).toBe('');
  });

  it('is shown at every Feed setting', () => {
    const b = block({ kind: 'history-not-loaded', text: SENTENCE });
    for (const v of ['quiet', 'normal', 'firehose'] as const) expect(blockVisible(b, v)).toBe(true);
  });
});
