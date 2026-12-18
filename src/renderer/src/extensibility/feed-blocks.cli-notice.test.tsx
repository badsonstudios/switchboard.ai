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
import {
  BLOCKED_REASON_MAX,
  BLOCKED_STEPS_MAX,
  BLOCKED_TARGET_MAX,
  CLI_NOTICE_TEXT_MAX,
} from '../../../shared/cli-notice';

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

// Issue 2006: the CLI's API-error message in place of a reply. It stays an
// `assistant` block (from the stream and the transcript) and wears the notice.
const THRASHING =
  'Autocompact is thrashing: the context refilled to the limit within 3 turns of the previous compact, 3 times in a row.';

const reply = (cliNotice: unknown, text = THRASHING): FeedBlockDto =>
  ({ seq: 2, kind: 'assistant', text, cliNotice, sidechain: false }) as FeedBlockDto;

const rendererFor = (b: FeedBlockDto) => feedBlockRenderers.filter((x) => x.matches(b)).sort((a, z) => a.order - z.order)[0];

describe('"autocompact is thrashing" as a notice line (issue 2006)', () => {
  it('an assistant block wearing the notice draws as the Claude Code line, in its words', () => {
    const b = reply({ kind: 'autocompact-thrashing', text: THRASHING });
    expect(rendererFor(b).manifest.id).toBe('feed-block-cli-notice');
    const line = renderBlock(b)!;
    expect(line.getAttribute('data-cli-notice-kind')).toBe('autocompact-thrashing');
    expect(line.textContent).toBe(THRASHING);
    expect(line.getAttribute('title')).toContain('automatic compaction');
  });

  it('an ordinary reply is not touched', () => {
    expect(rendererFor(reply(undefined, 'Done.')).manifest.id).not.toBe('feed-block-cli-notice');
  });

  it('a notice kind this build does not know leaves the reply to the reply renderer, so its words still show', () => {
    expect(rendererFor(reply({ kind: 'some-future-kind', text: THRASHING })).manifest.id).not.toBe('feed-block-cli-notice');
  });

  it('a notice that would draw nothing on a reply (a list kind, or no text) leaves the reply to the reply renderer', () => {
    expect(rendererFor(reply({ kind: 'auto-mode-blocked', text: '' }, 'Done.')).manifest.id).not.toBe(
      'feed-block-cli-notice'
    );
    expect(rendererFor(reply({ kind: 'autocompact-thrashing', text: '  ' }, 'Done.')).manifest.id).not.toBe(
      'feed-block-cli-notice'
    );
  });

  it('is shown at every Feed setting', () => {
    const b = reply({ kind: 'autocompact-thrashing', text: THRASHING });
    for (const v of ['quiet', 'normal', 'firehose'] as const) expect(blockVisible(b, v)).toBe(true);
  });
});

// Issue 2015: the steps Claude Code's auto mode refused, at the turn's end.
const blocked = (steps: unknown): FeedBlockDto => block({ kind: 'auto-mode-blocked', text: '', steps });

describe('"auto mode blocked these steps" (issue 2015)', () => {
  it('names each step (tool, then what it would act on) and the CLI\'s reason, then where the choice lives', () => {
    const line = renderBlock(
      blocked([
        { tool: 'Bash', target: 'rm -rf build', reason: 'Deletes a folder outside the task' },
        { tool: 'Edit', target: 'C:/repo/package.json' },
      ])
    )!;
    expect(line.getAttribute('data-cli-notice-kind')).toBe('auto-mode-blocked');
    expect(line.textContent).toContain("Claude Code's auto mode blocked these 2 steps");
    const items = [...line.querySelectorAll('[data-blocked-step]')].map((li) => li.textContent);
    expect(items).toEqual(['Bash: rm -rf buildReason: Deletes a folder outside the task', 'Edit: C:/repo/package.json']);
    expect(line.textContent).toContain("Switchboard can't allow it from here");
    expect(line.getAttribute('title')).toContain('does not judge them');
  });

  it('one step reads in the singular', () => {
    const line = renderBlock(blocked([{ tool: 'WebFetch' }]))!;
    expect(line.textContent).toContain("Claude Code's auto mode blocked this step");
    expect(line.querySelector('[data-blocked-step]')?.textContent).toBe('WebFetch');
  });

  it('offers no Allow button of its own: the approval bar is where a handed-over choice is answered', () => {
    const line = renderBlock(blocked([{ tool: 'Bash', target: 'ls' }]))!;
    expect(line.querySelector('button')).toBeNull();
  });

  it('the words are text, and bounded', () => {
    const line = renderBlock(
      blocked([{ tool: '<b>Bash</b>', target: 'x'.repeat(BLOCKED_TARGET_MAX + 40), reason: 'y'.repeat(BLOCKED_REASON_MAX + 40) }])
    )!;
    expect(line.querySelector('b')).toBeNull();
    expect(line.textContent).toContain('<b>Bash</b>');
    expect(line.textContent).not.toContain('x'.repeat(BLOCKED_TARGET_MAX + 1));
    expect(line.textContent).not.toContain('y'.repeat(BLOCKED_REASON_MAX + 1));
  });

  it('past the cap, the rest are counted, not drawn', () => {
    const many = Array.from({ length: BLOCKED_STEPS_MAX + 3 }, (_, i) => ({ tool: 'Bash', target: `cmd ${i}` }));
    const line = renderBlock(blocked(many))!;
    expect(line.querySelectorAll('[data-blocked-step]')).toHaveLength(BLOCKED_STEPS_MAX);
    expect(line.textContent).toContain('and 3 more');
  });

  it.each([
    ['no steps', undefined],
    ['steps that are not a list', 'Bash'],
    ['an empty list', []],
    ['steps with no tool', [{ target: 'ls' }, null, 7]],
  ])('%s draws nothing', (_what, steps) => {
    expect(renderBlock(blocked(steps))).toBeNull();
  });

  it('is shown at every Feed setting', () => {
    const b = blocked([{ tool: 'Bash' }]);
    for (const v of ['quiet', 'normal', 'firehose'] as const) expect(blockVisible(b, v)).toBe(true);
  });
});
