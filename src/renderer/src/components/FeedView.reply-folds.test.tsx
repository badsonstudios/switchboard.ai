// @vitest-environment jsdom
// Issue 1609: a whole reply folds under its prompt.
//
// What a reply is, what it counts and when it may fold are `lib/reply-folds`'s
// and tested there. This file owns what only the mounted Feed can answer:
//
//   * the control sits beside the prompt, not inside it, and the default view
//     has no new row in it
//   * folding leaves the prompt and one row; unfolding puts every block back
//   * "Fold all earlier replies" leaves the prompts and the latest answer
//   * find lands inside a folded reply (it opens)
//   * the latest reply never folds, so a held approval is never inside a fold
//   * the controls are stops on the arrow-key walk; the fold is kept per card
//   * the burst folds still work inside an open reply
import React from 'react';
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { sessionPanels } from '../extensibility/panels';
import { registerBuiltinContributions } from '../bootstrap';
import { rendererRegistry } from '../extensibility/registry-instance';
import type { PanelContext } from '../extensibility/contributions';
import type { FeedBlockDto } from '../lib/feed';
import { findSurfaceFor, findSurfaceKey, resetFindSurfaces, type FeedFindSurface } from '../lib/find-surfaces';
import { FEED_SEQ_ATTR } from '../lib/feed-reveal';
import { FEED_STOP_SELECTOR } from '../lib/feed-keys';
import { uiAll, uiDelete, uiGet } from '../lib/ui-state';
import { saveReplyFolds } from '../lib/reply-fold-store';

const { FeedView } = await import('./FeedView');

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const feedPanel = sessionPanels.find((p) => p.id === 'feed')!;

const prompt = (seq: number, text: string): FeedBlockDto => ({ seq, kind: 'user', text, sidechain: false, turnId: `u-${seq}` });
const say = (seq: number, text: string): FeedBlockDto => ({ seq, kind: 'assistant', text, sidechain: false });
const bash = (seq: number, summary: string, failed = false): FeedBlockDto => ({
  seq,
  kind: 'tool',
  sidechain: false,
  tool: { name: 'Bash', category: 'shell', summary, out: failed ? 'exit 1' : 'ok', failed },
});
const read = (seq: number, summary: string): FeedBlockDto => ({
  seq,
  kind: 'tool',
  sidechain: false,
  tool: { name: 'Read', category: 'read', summary, detail: `{"q":"${summary}"}`, out: 'ok' },
});
const edit = (seq: number, path: string): FeedBlockDto => ({
  seq,
  kind: 'tool',
  sidechain: false,
  tool: { name: 'Edit', category: 'edit', summary: path, editPath: path, filePath: path, oldString: 'a', newString: 'b', out: 'ok' },
});

/** three turns: the first did real work, with one failed command and a needle */
const CONVERSATION: FeedBlockDto[] = [
  prompt(1, 'fix the build'),
  say(2, 'Looking.'),
  read(3, 'src/a.ts'),
  read(4, 'src/b.ts'),
  read(5, 'NEEDLE_IN_A_REPLY'),
  bash(6, 'npm test', true),
  edit(7, 'src/a.ts'),
  edit(8, 'src/b.ts'),
  say(9, 'FIRST_ANSWER'),
  prompt(10, 'now the docs'),
  say(11, 'SECOND_ANSWER'),
  prompt(12, 'and the changelog'),
  say(13, 'LATEST_ANSWER'),
];

let BLOCKS: FeedBlockDto[] = CONVERSATION;

function stubBridge(): void {
  (window as unknown as { switchboard: unknown }).switchboard = {
    transcripts: {
      blocks: () => Promise.resolve(BLOCKS),
      onBlock: () => () => {},
      onReset: () => () => {},
    },
    sessions: { slashCommands: () => Promise.resolve([]) },
    workspace: { getUi: () => Promise.resolve({}), setUi: () => {} },
  };
}

function ctx(): PanelContext {
  return {
    sessionId: 'live-1',
    cardId: 'card-1',
    title: 'demo',
    visible: true,
    dockEpoch: 0,
    theme: 'nordic',
    colorScheme: 'dark',
    changed: 0,
    controlsLock: null,
    setView: () => {},
  };
}

const roots: Root[] = [];

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

async function mountFeed(): Promise<HTMLElement> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  await act(async () => {
    root.render(feedPanel.render(ctx()));
  });
  await settle();
  return host;
}

/** the FeedView itself, so a test can hold an approval */
async function mountHeld(held: boolean): Promise<{ host: HTMLElement; rerender: (held: boolean) => Promise<void> }> {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  const draw = (h: boolean): React.JSX.Element => (
    <FeedView
      sessionId="live-1"
      cardId="card-1"
      visible
      controlsLock={null}
      approval={h ? { requestId: 'r1', tool: 'Bash', input: { command: 'rm -rf build' } } : undefined}
      onDecide={() => {}}
    />
  );
  await act(async () => root.render(draw(held)));
  await settle();
  return {
    host,
    rerender: async (h) => {
      await act(async () => root.render(draw(h)));
      await settle();
    },
  };
}

const seqs = (host: HTMLElement): number[] =>
  [...host.querySelectorAll<HTMLElement>(`[${FEED_SEQ_ATTR}]`)].map((el) => Number(el.getAttribute(FEED_SEQ_ATTR)));
const row = (host: HTMLElement, head: number): HTMLElement | null =>
  host.querySelector<HTMLElement>(`[data-reply-fold="${head}"]`);
const toggle = (host: HTMLElement, head: number): HTMLButtonElement =>
  row(host, head)!.querySelector<HTMLButtonElement>('button[data-feed-expander]')!;
const foldAll = (host: HTMLElement, head: number): HTMLButtonElement =>
  row(host, head)!.querySelector<HTMLButtonElement>('button[data-reply-fold-all]')!;
async function click(el: HTMLElement): Promise<void> {
  await act(async () => {
    el.click();
  });
}

function surface(): FeedFindSurface {
  const s = findSurfaceFor(findSurfaceKey('card-1', 'feed'));
  if (!s) throw new Error('the feed published no find surface');
  return s as FeedFindSurface;
}

beforeAll(() => registerBuiltinContributions(rendererRegistry));

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  BLOCKS = CONVERSATION;
  document.body.innerHTML = '';
  resetFindSurfaces();
  uiDelete(Object.keys(uiAll()));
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
});

describe('the fold control beside a prompt (issue 1609)', () => {
  it('the default view is unchanged: every block is drawn, and the control takes no room', async () => {
    const host = await mountFeed();
    expect(seqs(host)).toEqual([1, 2, 6, 7, 8, 9, 10, 11, 12, 13]);
    for (const head of [1, 10]) {
      const r = row(host, head)!;
      expect(r).not.toBeNull();
      expect(r.hasAttribute('data-reply-fold-folded')).toBe(false);
      expect(toggle(host, head).textContent).toBe('Fold reply');
      expect(toggle(host, head).getAttribute('aria-expanded')).toBe('true');
    }
    // the latest reply is the turn in progress: it offers only "Fold all earlier"
    expect(row(host, 12)!.querySelector('button[data-feed-expander]')).toBeNull();
    expect(foldAll(host, 12).textContent).toBe('Fold all earlier replies');
  });

  it('⚠️ a conversation with one reply is exactly as it was: no control at all', async () => {
    BLOCKS = [prompt(1, 'only'), say(2, 'answer')];
    const host = await mountFeed();
    expect(host.querySelector('[data-reply-fold]')).toBeNull();
  });

  it('⚠️ sits AFTER the prompt’s block, never inside it, and is not a block', async () => {
    const host = await mountFeed();
    const r = row(host, 1)!;
    expect(r.previousElementSibling?.getAttribute(FEED_SEQ_ATTR)).toBe('1');
    expect(host.querySelector(`[${FEED_SEQ_ATTR}="1"] [data-reply-fold]`)).toBeNull();
    expect(r.hasAttribute('data-feed-block')).toBe(false);
    expect(r.hasAttribute(FEED_SEQ_ATTR)).toBe(false);
    expect(r.parentElement?.hasAttribute('data-feed-group')).toBe(true);
  });

  it('a prompt with no reply yet has no control', async () => {
    BLOCKS = [...CONVERSATION, prompt(14, 'one more thing')];
    const host = await mountFeed();
    expect(row(host, 14)).toBeNull();
  });
});

describe('folding one reply (issue 1609)', () => {
  it('leaves the prompt and one row that counts what the AI did; clicking again puts it all back', async () => {
    const host = await mountFeed();
    await click(toggle(host, 1));
    expect(seqs(host)).toEqual([1, 10, 11, 12, 13]);
    const r = row(host, 1)!;
    expect(r.hasAttribute('data-reply-fold-folded')).toBe(true);
    expect(r.textContent).toContain('Reply');
    expect(r.querySelector('[data-reply-fold-count]')!.textContent).toBe('6 steps, 2 files changed');
    expect(toggle(host, 1).getAttribute('aria-expanded')).toBe('false');
    expect(host.textContent).not.toContain('FIRST_ANSWER');

    await click(toggle(host, 1));
    expect(seqs(host)).toEqual([1, 2, 6, 7, 8, 9, 10, 11, 12, 13]);
    expect(host.textContent).toContain('FIRST_ANSWER');
  });

  it('⚠️ a failure inside is on the folded row', async () => {
    const host = await mountFeed();
    await click(toggle(host, 1));
    expect(row(host, 1)!.querySelector('[data-reply-fold-failed]')!.textContent).toBe('1 failed');
    // a reply with no failure says nothing of the kind
    await click(toggle(host, 10));
    expect(row(host, 10)!.querySelector('[data-reply-fold-failed]')).toBeNull();
    expect(row(host, 10)!.querySelector('[data-reply-fold-count]')!.textContent).toBe('1 message');
  });

  it('is kept per card, by the prompt’s message id', async () => {
    const host = await mountFeed();
    await click(toggle(host, 1));
    expect(uiGet('feedReplyFolds.card-1', null)).toEqual(['id:u-1']);
    // a relaunch: a new Feed on the same card reads it back
    const again = await mountFeed();
    expect(row(again, 1)!.hasAttribute('data-reply-fold-folded')).toBe(true);
  });

  it('the burst folds still fold inside a reply that is open', async () => {
    const host = await mountFeed();
    expect(host.querySelectorAll('[data-feed-fold]')).toHaveLength(1);
    await click(toggle(host, 1));
    expect(host.querySelectorAll('[data-feed-fold]')).toHaveLength(0);
  });
});

describe('"Fold all earlier replies" (issue 1609)', () => {
  it('leaves just the prompts and the latest answer; "Unfold all" puts everything back', async () => {
    const host = await mountFeed();
    await click(foldAll(host, 12));
    expect(seqs(host)).toEqual([1, 10, 12, 13]);
    expect(host.textContent).toContain('LATEST_ANSWER');
    expect(row(host, 12)!.hasAttribute('data-reply-fold-folded')).toBe(false);

    // on a folded row the same button reads "Unfold all"
    expect(foldAll(host, 1).textContent).toBe('Unfold all');
    expect(foldAll(host, 10).textContent).toBe('Unfold all');
    await click(foldAll(host, 10));
    expect(seqs(host)).toEqual([1, 2, 6, 7, 8, 9, 10, 11, 12, 13]);
  });

  it('a prompt just sent: the reply before it folds with the rest', async () => {
    BLOCKS = [...CONVERSATION, prompt(14, 'one more thing')];
    const host = await mountFeed();
    await click(foldAll(host, 12));
    expect(seqs(host)).toEqual([1, 10, 12, 14]);
  });
});

describe('find reaches inside a folded reply (issue 1609)', () => {
  it('a jump to a block in a folded reply opens it and lands on the block', async () => {
    const host = await mountFeed();
    await click(toggle(host, 1));
    expect(host.querySelector(`[${FEED_SEQ_ATTR}="5"]`)).toBeNull();
    let jumped = false;
    await act(async () => {
      jumped = surface().jumpTo(5);
    });
    expect(jumped).toBe(true);
    expect(host.querySelector(`[${FEED_SEQ_ATTR}="5"]`)!.textContent).toContain('NEEDLE_IN_A_REPLY');
    expect(toggle(host, 1).getAttribute('aria-expanded')).toBe('true');
  });
});

describe('⚠️ something waiting on you is never folded away (issue 1609)', () => {
  it('a held request is in the latest reply, which no fold reaches, not even one remembered for it', async () => {
    // a fold remembered for the latest prompt (a hand-edited file, an old build)
    saveReplyFolds('card-1', ['id:u-12']);
    const { host, rerender } = await mountHeld(true);
    expect(host.textContent).toContain('LATEST_ANSWER');
    expect(row(host, 12)!.hasAttribute('data-reply-fold-folded')).toBe(false);
    expect(row(host, 12)!.querySelector('button[data-feed-expander]')).toBeNull();
    // "Fold all earlier replies" leaves it too
    await click(foldAll(host, 12));
    expect(host.textContent).toContain('LATEST_ANSWER');
    expect(seqs(host)).toEqual([1, 10, 12, 13]);
    await rerender(false);
    expect(host.textContent).toContain('LATEST_ANSWER');
  });
});

describe('the controls and the keyboard (issue 1609)', () => {
  it('both are stops on the arrow-key walk, and take no Tab stop', async () => {
    const host = await mountFeed();
    const stops = [...host.querySelectorAll<HTMLElement>(FEED_STOP_SELECTOR)];
    for (const el of [toggle(host, 1), foldAll(host, 1)]) {
      expect(stops).toContain(el);
      expect(el.tabIndex).toBe(-1);
      expect(el.tagName).toBe('BUTTON');
    }
  });

  it('⚠️ folding keeps the keyboard on the control it pressed', async () => {
    const host = await mountFeed();
    const button = toggle(host, 1);
    button.focus();
    await click(button);
    expect(toggle(host, 1)).toBe(button);
    expect(document.activeElement).toBe(button);
  });
});
