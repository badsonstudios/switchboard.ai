// @vitest-environment jsdom
// Issue 1706: who stopped the turn that ended here — you, another session, or
// Claude Code itself. One quiet line, placed by main only for a stopped turn.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { feedBlockRenderers } from './feed-blocks';
import type { FeedBlockDto } from '../lib/feed';
import { blockVisible } from '../lib/feed';
import { headerPillFor } from '../components/SessionGrid';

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

const block = (by: string): FeedBlockDto =>
  ({ seq: 1, kind: 'stopped', stopped: { by }, sidechain: false }) as FeedBlockDto;

function renderBlock(b: FeedBlockDto): Element | null {
  const r = feedBlockRenderers.filter((x) => x.matches(b)).sort((a, z) => a.order - z.order)[0];
  act(() => root.render(<>{r.render(b)}</>));
  return host.querySelector('[data-stopped-line]');
}

describe('the stopped line', () => {
  it.each([
    ['you', 'Stopped by you', 'you stopped it'],
    ['session', 'Stopped by another session', "another session's Claude"],
    ['claude-code', 'Stopped by Claude Code', 'Claude Code stopped it by itself'],
  ])('%s', (by, text, hint) => {
    const line = renderBlock(block(by))!;
    expect(line.getAttribute('data-stopped-by')).toBe(by);
    expect(line.textContent).toBe(text);
    expect(line.getAttribute('title')).toContain(hint);
  });

  it('a stopper this build does not know draws nothing', () => {
    expect(renderBlock(block('robot'))).toBeNull();
    expect(host.textContent).toBe('');
  });

  it('is shown at every Feed setting', () => {
    for (const v of ['quiet', 'normal', 'firehose'] as const) expect(blockVisible(block('you'), v)).toBe(true);
  });
});

describe("the card's pill says who stopped the turn", () => {
  it('a stopped turn waiting for you names the stopper, in the waiting colour', () => {
    expect(headerPillFor(null, 'done', 'you')).toEqual({ status: 'done', labelKey: 'status.stoppedBy.you' });
    expect(headerPillFor(null, 'done', 'session')).toEqual({ status: 'done', labelKey: 'status.stoppedBy.session' });
    expect(headerPillFor(null, 'done', 'claude-code')).toEqual({
      status: 'done',
      labelKey: 'status.stoppedBy.claude-code',
    });
  });

  it('a finished turn, a dismissed card and a working one are as before', () => {
    expect(headerPillFor(null, 'done')).toEqual({ status: 'done', labelKey: 'status.done' });
    expect(headerPillFor(null, 'idle', 'you')).toEqual({ status: 'idle', labelKey: 'status.idle' });
    expect(headerPillFor(null, 'working', 'you')).toEqual({ status: 'working', labelKey: 'status.working' });
  });

  it('an ended session still says ended', () => {
    expect(headerPillFor({ kind: 'exited', code: 0, crashed: false }, 'done', 'you').labelKey).toBe('status.ended');
  });
});
