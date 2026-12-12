// @vitest-environment jsdom
// The prompt box folds while an answer waits in a short pane (#1777).
//
// jsdom lays nothing out, so the heights are STATED: the card column's
// `clientHeight` and every element's `offsetHeight` are stubbed, and the
// composer's own height depends on whether it is folded, the way a real one's
// does. What is pinned here is the wiring — when it folds, what folding hides
// and keeps, what brings it back. The arithmetic is `lib/composer-fold.test.ts`'s
// and the real geometry is `e2e/question-short-pane.spec.ts`'s.
//
// Rendered through the PANEL CONTRIBUTION, as `FeedView.stop-while-held.test.tsx`
// is (whose harness this copies), so the threading from the card to the
// composer is what is under test.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { sessionPanels } from '../extensibility/panels';
import { PanelContext } from '../extensibility/contributions';
import { ENGINE_CONTROLS } from '../../../shared/engine-controls';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

function stubBridge(): void {
  (window as unknown as { switchboard: unknown }).switchboard = {
    transcripts: {
      blocks: () => Promise.resolve([]),
      onBlock: () => () => {},
      onReset: () => () => {},
    },
    pty: { input: () => {} },
    sessions: {
      slashCommands: () => Promise.resolve([]),
      submitPrompt: () => Promise.resolve(true),
      interrupt: () => Promise.resolve(true),
      controls: () => Promise.resolve({ ai: 'Claude Code', has: [...ENGINE_CONTROLS] }),
      effort: () =>
        Promise.resolve({ ok: true, response: { effort: 'medium', levels: ['low', 'medium'], model: null } }),
      contextUsage: () =>
        Promise.resolve({
          ok: true,
          response: { percentage: 40, totalTokens: 40, maxTokens: 100, autoCompactAt: null },
        }),
    },
  };
}

const feedPanel = sessionPanels.find((p) => p.id === 'feed')!;

function ctx(over: Partial<PanelContext>): PanelContext {
  return {
    sessionId: 'live-1',
    cardId: 'card-1',
    title: 'acme-web',
    visible: true,
    dockEpoch: 0,
    theme: 'nordic',
    colorScheme: 'dark',
    changed: 0,
    status: 'needs-input',
    controlsLock: null,
    transport: 'stream',
    model: 'gpt-6-luna',
    setView: () => {},
    ...over,
  };
}

const QUESTION = {
  requestId: 'stream:live-1:q-1',
  tool: 'AskUserQuestion',
  input: {
    questions: [
      { question: 'Which?', header: 'Pick', options: [{ label: 'A' }, { label: 'B' }], multiSelect: false },
    ],
  },
};
const PERMISSION = { requestId: 'stream:live-1:req-1', tool: 'Write', input: { file_path: 'C:/p/x.txt' } };

/** the card column's height, per test: 200 is the owner's two-row layout */
let columnHeight = 200;

/** The stated layout. The column is the composer's parent; the composer is
 *  73px unfolded and 42px folded, as measured in the app; everything else is a
 *  20px strip (the answer's own height is never read, which is the point). */
function stubLayout(): void {
  const isColumn = (el: HTMLElement) => !!el.querySelector(':scope > [data-composer-folded]');
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return isColumn(this) ? columnHeight : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    const folded = this.getAttribute('data-composer-folded');
    if (folded !== null) return folded === 'true' ? 42 : 73;
    return 20;
  });
}

const roots: Root[] = [];
let root: Root;
let host: HTMLElement;

async function render(over: Partial<PanelContext>): Promise<void> {
  await act(async () => {
    root.render(feedPanel.render(ctx(over)));
  });
  await act(async () => {
    await Promise.resolve();
  });
}

const composer = () => host.querySelector<HTMLElement>('[data-composer-folded]')!;
const box = () => composer().querySelector<HTMLTextAreaElement>('textarea')!;
const options = () => host.querySelector<HTMLElement>('[data-testid="composer-options"]')!;

/** every ResizeObserver callback made, so a test can fire a resize tick */
let observers: Array<(entries: unknown[]) => void> = [];

const folded = () => composer().getAttribute('data-composer-folded');

/** a click on an element, as the pointer gives it: press, focus, release */
async function press(el: HTMLElement): Promise<void> {
  await act(async () => {
    el.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    el.focus();
    el.dispatchEvent(new Event('pointerup', { bubbles: true }));
  });
}

/** type into the controlled textarea the way a user's input event does */
async function type(text: string): Promise<void> {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!;
  await act(async () => {
    descriptor.set!.call(box(), text);
    box().dispatchEvent(new Event('input', { bubbles: true }));
  });
}

beforeEach(async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  document.body.innerHTML = '';
  columnHeight = 200;
  stubBridge();
  observers = [];
  const RO = class {
    constructor(cb: (entries: unknown[]) => void) {
      observers.push(cb);
    }
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
  vi.stubGlobal('ResizeObserver', RO);
  // the fold asks the box's OWN window, which is jsdom's window object
  (document.defaultView as unknown as { ResizeObserver: unknown }).ResizeObserver = RO;
  stubLayout();
  await initI18nForTests();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  roots.push(root);
});

afterEach(async () => {
  while (roots.length) {
    const r = roots.pop()!;
    await act(async () => r.unmount());
  }
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (document.defaultView as unknown as { ResizeObserver?: unknown }).ResizeObserver;
});

describe('the prompt box folds while an answer waits in a short pane (issue 1777)', () => {
  it('a question in a short pane: one line, the options row hidden, nothing unmounted', async () => {
    await render({ status: 'idle', approval: null });
    await press(box());
    await type('half a thought');
    expect(composer().getAttribute('data-composer-folded')).toBe('false');
    // and then the user goes and reads the conversation: the box is left
    const feed = host.querySelector<HTMLElement>('[data-feed-region]')!;
    await act(async () => feed.focus());

    await render({ approval: QUESTION, onDecide: () => {} });
    expect(composer().getAttribute('data-composer-folded')).toBe('true');
    expect(options().style.display).toBe('none');
    // the draft is the same box, with the same words in it
    expect(box().value).toBe('half a thought');
    // the cap is the floor: one line
    expect(box().style.minBlockSize).not.toBe('');
    expect(box().style.maxBlockSize).toBe(box().style.minBlockSize);
  });

  it('a resize tick while folded does not unfold it: the fold is not its own input', async () => {
    // A column where the answer would get a little under 180 with the box
    // unfolded (73px) and over 180 if the FOLDED box (42px) were taken for its
    // full height: the one geometry where reading the fold back would flip it.
    columnHeight = 260;
    await render({ approval: QUESTION, onDecide: () => {} });
    expect(folded()).toBe('true');
    // the folded box now measures 42 (the stub follows the attribute); every
    // observer fires, the way the browser does when the fold moved things
    await act(async () => {
      for (const cb of observers) cb([]);
    });
    expect(folded()).toBe('true');
  });

  it('sent from the box with Enter, focus still in it: the question that follows folds it (review)', async () => {
    await render({ status: 'idle', approval: null });
    await press(box());
    await type('do the thing');
    await act(async () => {
      box().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(box());
    await render({ approval: QUESTION, onDecide: () => {} });
    expect(folded()).toBe('true');
    // and the next key typed there wakes it
    await act(async () => {
      box().dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    });
    expect(folded()).toBe('false');
  });

  it('typing a draft while the question arrives: it stays open under the fingers', async () => {
    await render({ status: 'working', approval: null });
    await press(box());
    await type('still writing');
    await render({ approval: QUESTION, onDecide: () => {} });
    expect(folded()).toBe('false');
  });

  it('a permission bar in a short pane folds it the same way', async () => {
    await render({ status: 'needs-permission', approval: PERMISSION, onDecide: () => {} });
    expect(composer().getAttribute('data-composer-folded')).toBe('true');
  });

  it('a click unfolds it, and leaving folds it again', async () => {
    await render({ approval: QUESTION, onDecide: () => {} });
    expect(composer().getAttribute('data-composer-folded')).toBe('true');
    await press(box());
    expect(composer().getAttribute('data-composer-folded')).toBe('false');
    expect(options().style.display).toBe('flex');
    await type('typed while it waits');
    expect(box().value).toBe('typed while it waits');
    // into the question panel: the box gives its room back
    const option = host.querySelector<HTMLElement>('[data-question-option]')!;
    await act(async () => option.focus());
    expect(composer().getAttribute('data-composer-folded')).toBe('true');
    expect(box().value).toBe('typed while it waits');
  });

  it('leaving by a click elsewhere folds it only once the click is done (review: a lost click)', async () => {
    await render({ approval: QUESTION, onDecide: () => {} });
    await press(box());
    expect(folded()).toBe('false');
    // THE FOLD WAITS ON A TIMER after the release (the browser dispatches the
    // click in the same task as the release, so a timer lands after it). That
    // timer is HELD here, so "not yet" is a fact and not a race. Waiting a
    // real 0ms instead raced React's own act, which yields through
    // setImmediate: on Windows CI the fold's timer fired inside that yield
    // and "not yet" read "already" (run 48955049532). Only setTimeout is
    // faked, so act's own queue still runs.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const option = host.querySelector<HTMLElement>('[data-question-option]')!;
    // pressed and not yet released: folding now would move the option out
    // from under the pointer before the release, and the click would be lost
    await act(async () => {
      option.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      option.focus();
    });
    expect(folded()).toBe('false');
    // released: the click goes to the option, and the fold waits on its timer
    await act(async () => {
      option.dispatchEvent(new Event('pointerup', { bubbles: true }));
      option.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(folded()).toBe('false');
    // the timer the release set: now the fold lands
    await act(async () => {
      vi.runOnlyPendingTimers();
    });
    expect(folded()).toBe('true');
  });

  it('back in the box before the release: no fold', async () => {
    await render({ approval: QUESTION, onDecide: () => {} });
    await press(box());
    // the fold's timer is held (see the test above), then run to the end
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const option = host.querySelector<HTMLElement>('[data-question-option]')!;
    await act(async () => {
      option.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      option.focus();
    });
    await press(box());
    await act(async () => {
      vi.runOnlyPendingTimers();
    });
    expect(folded()).toBe('false');
  });

  it('Tab from the question into the box unfolds it', async () => {
    await render({ approval: QUESTION, onDecide: () => {} });
    const option = host.querySelector<HTMLElement>('[data-question-option]')!;
    await act(async () => option.focus());
    expect(folded()).toBe('true');
    // focus arriving FROM another element: what Tab does
    await act(async () => box().focus());
    expect(folded()).toBe('false');
  });

  it('a focus from nowhere (the window coming back) does not unfold it', async () => {
    await render({ approval: QUESTION, onDecide: () => {} });
    expect(document.activeElement).toBe(document.body);
    await act(async () => box().focus());
    expect(folded()).toBe('true');
  });

  it('the answer goes: the box comes back by itself', async () => {
    await render({ approval: QUESTION, onDecide: () => {} });
    expect(composer().getAttribute('data-composer-folded')).toBe('true');
    await render({ status: 'working', approval: null });
    expect(composer().getAttribute('data-composer-folded')).toBe('false');
    expect(options().style.display).toBe('flex');
  });

  it('a pane of normal height: nothing changes', async () => {
    columnHeight = 560;
    await render({ approval: QUESTION, onDecide: () => {} });
    expect(composer().getAttribute('data-composer-folded')).toBe('false');
    expect(options().style.display).toBe('flex');
  });

  it('a short pane with nothing waiting: nothing changes', async () => {
    await render({ status: 'idle', approval: null });
    expect(composer().getAttribute('data-composer-folded')).toBe('false');
  });

  it('a request answered in the grouped prompt, not on this card: nothing changes', async () => {
    await render({ status: 'needs-permission', approval: null, approvalBatched: true });
    expect(composer().getAttribute('data-composer-folded')).toBe('false');
  });
});
