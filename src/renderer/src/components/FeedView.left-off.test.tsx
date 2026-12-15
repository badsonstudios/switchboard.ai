// @vitest-environment jsdom
// Issue 1871: "New since you last looked" and "Where I left off".
//
// Where the line goes is `lib/left-off`'s and tested there. This file owns what
// only the mounted Feed can answer: leaving (the window loses the focus, or the
// view is unmounted for another tab) and coming back draws the line above the
// first new block; nothing new draws nothing; your next message and the
// setting take it away; a folded reply holds the line on its row; and the
// button takes you there and hands the keyboard to the conversation.
//
// jsdom lays nothing out, so every rect is zero and the line always reads as
// off screen: the button shows whenever there is a line. The real geometry is
// `e2e/feed-left-off.spec.ts`'s.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import type { FeedBlockDto } from '../lib/feed';
import { FEED_SEQ_ATTR } from '../lib/feed-reveal';
import { uiAll, uiDelete } from '../lib/ui-state';
import { saveReplyFolds } from '../lib/reply-fold-store';
import { resetLeftOffMemory } from '../lib/left-off';
import { setLeftOffMarker } from '../lib/left-off-pref';

const { FeedView } = await import('./FeedView');

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const prompt = (seq: number, text: string): FeedBlockDto => ({ seq, kind: 'user', text, sidechain: false, turnId: `u-${seq}` });
const say = (seq: number, text: string): FeedBlockDto => ({ seq, kind: 'assistant', text, sidechain: false });
const read = (seq: number, summary: string): FeedBlockDto => ({
  seq,
  kind: 'tool',
  sidechain: false,
  tool: { name: 'Read', category: 'read', summary, detail: `{"q":"${summary}"}`, out: 'ok' },
});

let BLOCKS: FeedBlockDto[] = [];
let onBlock: ((p: { sessionId: string; block: FeedBlockDto }) => void) | null = null;
let onReset: ((p: { sessionId: string; cause?: string }) => void) | null = null;

function stubBridge(): void {
  (window as unknown as { switchboard: unknown }).switchboard = {
    transcripts: {
      blocks: () => Promise.resolve(BLOCKS),
      onBlock: (fn: typeof onBlock) => {
        onBlock = fn;
        return () => {
          onBlock = null;
        };
      },
      onReset: (fn: typeof onReset) => {
        onReset = fn;
        return () => {
          onReset = null;
        };
      },
    },
    sessions: { slashCommands: () => Promise.resolve([]) },
    workspace: { getUi: () => Promise.resolve({}), setUi: () => {} },
  };
}

const roots: Root[] = [];

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

async function mount(): Promise<{ host: HTMLElement; root: Root }> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  await act(async () => {
    root.render(<FeedView sessionId="live-1" cardId="card-1" visible controlsLock={null} />);
  });
  await settle();
  return { host, root };
}

async function push(...blocks: FeedBlockDto[]): Promise<void> {
  await act(async () => {
    for (const block of blocks) onBlock?.({ sessionId: 'live-1', block });
  });
}

async function away(): Promise<void> {
  await act(async () => {
    window.dispatchEvent(new Event('blur'));
  });
}
async function back(): Promise<void> {
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
  });
}

const line = (host: HTMLElement): HTMLElement | null => host.querySelector('[data-feed-left-off]');
const button = (host: HTMLElement): HTMLButtonElement | null =>
  host.querySelector<HTMLButtonElement>('[data-feed-left-off-jump]');
const block = (host: HTMLElement, seq: number): HTMLElement | null => host.querySelector(`[${FEED_SEQ_ATTR}="${seq}"]`);
const before = (a: Node, b: Node): boolean => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  BLOCKS = [prompt(1, 'fix the build'), say(2, 'FIRST_ANSWER')];
  document.body.innerHTML = '';
  uiDelete(Object.keys(uiAll()));
  resetLeftOffMemory();
  setLeftOffMarker(true);
  stubBridge();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  );
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    cb(0);
    return 0;
  });
  Element.prototype.scrollIntoView = () => {};
  await initI18nForTests();
});

afterEach(async () => {
  while (roots.length) {
    const r = roots.pop()!;
    await act(async () => r.unmount());
  }
  vi.unstubAllGlobals();
  setLeftOffMarker(true);
});

describe('"New since you last looked" (issue 1871)', () => {
  it('output while you were away: the line above the first new block, and the button beside Jump to latest', async () => {
    const { host } = await mount();
    expect(line(host)).toBeNull();
    await away();
    await push(say(3, 'WHILE_AWAY'), say(4, 'STILL_AWAY'));
    // not drawn while you are still away
    expect(line(host)).toBeNull();
    await back();
    const l = line(host)!;
    expect(l).not.toBeNull();
    expect(l.textContent).toBe('New since you last looked');
    expect(before(block(host, 2)!, l)).toBe(true);
    expect(before(l, block(host, 3)!)).toBe(true);
    expect(button(host)!.textContent).toBe('↑ Where I left off');
  });

  it('nothing new arrived: nothing is drawn', async () => {
    const { host } = await mount();
    await away();
    await back();
    expect(line(host)).toBeNull();
    expect(button(host)).toBeNull();
  });

  it('output while you are looking draws nothing', async () => {
    const { host } = await mount();
    await push(say(3, 'WATCHED'));
    expect(line(host)).toBeNull();
  });

  it('your next message takes it away', async () => {
    const { host } = await mount();
    await away();
    await push(say(3, 'WHILE_AWAY'));
    await back();
    expect(line(host)).not.toBeNull();
    // more output while looking keeps it
    await push(say(4, 'MORE'));
    expect(line(host)).not.toBeNull();
    await push(prompt(5, 'thanks, next'));
    expect(line(host)).toBeNull();
    expect(button(host)).toBeNull();
  });

  it('a line you did not read is kept at the older point when you leave again', async () => {
    const { host } = await mount();
    await away();
    await push(say(3, 'FIRST_BATCH'));
    await back();
    await away();
    await push(say(4, 'SECOND_BATCH'));
    await back();
    expect(before(line(host)!, block(host, 3)!)).toBe(true);
    expect(before(block(host, 2)!, line(host)!)).toBe(true);
  });

  it('leaving for another tab (the view unmounts) counts as leaving', async () => {
    const first = await mount();
    await act(async () => first.root.unmount());
    roots.splice(roots.indexOf(first.root), 1);
    BLOCKS = [...BLOCKS, say(3, 'WHILE_ON_CHANGES')];
    const { host } = await mount();
    expect(line(host)).not.toBeNull();
    expect(before(line(host)!, block(host, 3)!)).toBe(true);
  });

  it('the button goes to the line and gives the conversation the keyboard', async () => {
    const { host } = await mount();
    await away();
    await push(say(3, 'WHILE_AWAY'));
    await back();
    await act(async () => {
      button(host)!.click();
    });
    expect(button(host)).toBeNull();
    expect(document.activeElement?.hasAttribute('data-feed-region')).toBe(true);
    // the line stays until it is scrolled past or you send a message
    expect(line(host)).not.toBeNull();
  });

  it('off in Settings: nothing drawn', async () => {
    const { host } = await mount();
    await away();
    await push(say(3, 'WHILE_AWAY'));
    await back();
    expect(line(host)).not.toBeNull();
    await act(async () => setLeftOffMarker(false));
    expect(line(host)).toBeNull();
    expect(button(host)).toBeNull();
    // and nothing is kept for later
    await away();
    await push(say(4, 'MORE'));
    await back();
    expect(line(host)).toBeNull();
  });

  it('only hidden blocks arrived (thinking, below firehose): no line, and none for what you then watch arrive', async () => {
    const { host } = await mount();
    await away();
    await push({ seq: 3, kind: 'thinking', text: 'HIDDEN_THOUGHT', sidechain: false });
    await back();
    expect(line(host)).toBeNull();
    await push(say(4, 'WATCHED_ARRIVE'));
    expect(line(host)).toBeNull();
    expect(button(host)).toBeNull();
  });

  it('after a reset (/clear) the next away-and-back still draws the line', async () => {
    const { host } = await mount();
    await act(async () => onReset?.({ sessionId: 'live-1', cause: 'clear' }));
    await push(say(1, 'AFTER_CLEAR'));
    await away();
    await push(say(2, 'NEW_AFTER_CLEAR'));
    await back();
    expect(line(host)).not.toBeNull();
    expect(before(line(host)!, block(host, 2)!)).toBe(true);
  });

  it('the first new block inside a folded reply: the line sits on that reply\'s row', async () => {
    // reply 1 is folded (kept per card); the new blocks finish it, then a new prompt
    saveReplyFolds('card-1', new Set(['id:u-1']));
    const { host } = await mount();
    await away();
    await push(read(3, 'src/a.ts'), say(4, 'NEW_IN_FOLDED_REPLY'), prompt(5, 'next'), say(6, 'LATEST'));
    await back();
    const row = host.querySelector('[data-reply-fold="1"]')!;
    expect(row.hasAttribute('data-reply-fold-folded')).toBe(true);
    expect(host.textContent).not.toContain('NEW_IN_FOLDED_REPLY');
    const l = line(host)!;
    expect(l).not.toBeNull();
    // between the prompt and its folded row: nothing was unfolded for it
    expect(before(block(host, 1)!, l)).toBe(true);
    expect(before(l, row)).toBe(true);
  });
});
