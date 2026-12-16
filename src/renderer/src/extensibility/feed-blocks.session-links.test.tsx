// @vitest-environment jsdom
// Issue 1693: another session's name in an AI reply, in the block that draws
// it. `lib/feed-session-links.test.ts` owns what is found and what a link
// carries; this owns what a click, Enter and a hover do, that the reply is
// drawn again when a card it names opens or closes, and that a reply in a
// popped-out window (a second document) reaches the same focus action.
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { feedBlockRenderers } from './feed-blocks';
import { FeedSurfaceContext } from '../lib/feed-surface';
import type { FeedBlockDto } from '../lib/feed';
import { FEED_SESSION_ATTR } from '../lib/feed-paths';
import { resetSessionOpenerForTest, setSessionOpener } from '../lib/session-link';
import { sessionStore } from '../store/session-store';
import type { RailSession } from '../model/types';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const prose = feedBlockRenderers.find((r) => r.manifest.id === 'feed-block-markdown')!;
const TRADING: RailSession = {
  id: 'card-trading',
  title: 'TradingApp',
  accent: 'var(--accent-teal)',
  status: 'working',
  liveId: 'live-t',
  folder: 'C:\\work\\trading',
};
const SELF: RailSession = { id: 'card-self', title: 'Switchboard', status: 'working', liveId: 'live-s' };

let roots: Root[];
let opened: Array<[string, string]>;

function mount(text: string, opts: { streaming?: boolean; doc?: Document } = {}): HTMLElement {
  const doc = opts.doc ?? document;
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  const b = { seq: 1, kind: 'assistant', text, streaming: opts.streaming ?? false } as unknown as FeedBlockDto;
  act(() => {
    root.render(<FeedSurfaceContext.Provider value={{ cardId: SELF.id }}>{prose.render(b)}</FeedSurfaceContext.Provider>);
  });
  return host;
}
const link = (host: HTMLElement): HTMLElement | null => host.querySelector<HTMLElement>(`[${FEED_SESSION_ATTR}]`);

beforeAll(async () => {
  await initI18nForTests();
});
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  roots = [];
  opened = [];
  sessionStore.setSessions([TRADING, SELF]);
  setSessionOpener((cardId, via) => opened.push([cardId, via]));
});
afterEach(() => {
  while (roots.length) {
    const r = roots.pop()!;
    act(() => r.unmount());
  }
  sessionStore.setSessions([]);
  resetSessionOpenerForTest();
  document.body.innerHTML = '';
});

describe('a session name in a reply (issue 1693)', () => {
  it('a click brings that session forward, through the focus action the Sessions list uses', () => {
    const host = mount('The question is waiting in @TradingApp.');
    const el = link(host)!;
    expect(el.textContent).toBe('@TradingApp');
    const e = new MouseEvent('click', { bubbles: true, cancelable: true });
    act(() => {
      el.dispatchEvent(e);
    });
    expect(opened).toEqual([['card-trading', 'reply-link']]);
    expect(e.defaultPrevented).toBe(true);
  });

  it('Enter on it does the same (the arrow keys reach it; it is a role="link" span)', () => {
    const host = mount('See `TradingApp`.');
    const el = link(host)!;
    const e = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    act(() => {
      el.dispatchEvent(e);
    });
    expect(opened).toEqual([['card-trading', 'reply-link-key']]);
    expect(e.defaultPrevented).toBe(true);
  });

  it('the hover says how the session is NOW, read when the pointer arrives', () => {
    const host = mount('@TradingApp');
    expect(link(host)!.getAttribute('title')).toBe('Go to TradingApp (working). Folder: C:\\work\\trading');
    act(() => sessionStore.setSessions([{ ...TRADING, status: 'done' }, SELF]));
    act(() => {
      link(host)!.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    });
    expect(link(host)!.getAttribute('title')).toBe('Go to TradingApp (waiting for you). Folder: C:\\work\\trading');
  });

  it('the arrow keys reaching the link refresh it too (its title is what a screen reader reads)', () => {
    const host = mount('@TradingApp');
    act(() => sessionStore.setSessions([{ ...TRADING, status: 'done' }, SELF]));
    act(() => link(host)!.focus());
    expect(link(host)!.getAttribute('title')).toBe('Go to TradingApp (waiting for you). Folder: C:\\work\\trading');
  });

  it('a state change alone does NOT draw the reply again (a selection in it survives)', () => {
    const host = mount('@TradingApp');
    const before = link(host);
    act(() => sessionStore.setSessions([{ ...TRADING, status: 'done' }, SELF]));
    act(() => sessionStore.setSessions([{ ...TRADING, status: 'working' }, SELF]));
    expect(link(host)).toBe(before);
  });

  it('a card that opens AFTER the reply was drawn: the reply is drawn again, with the link', () => {
    sessionStore.setSessions([SELF]);
    const host = mount('Ask @TradingApp.');
    expect(link(host)).toBeNull();
    act(() => sessionStore.setSessions([TRADING, SELF]));
    expect(link(host)?.getAttribute(FEED_SESSION_ATTR)).toBe('card-trading');
    // ...and closing it takes the link away again
    act(() => sessionStore.setSessions([SELF]));
    expect(link(host)).toBeNull();
    expect(host.textContent).toContain('Ask @TradingApp.');
  });

  it('the session exits: the link stays, greyed, with the exited hint, and still goes there', () => {
    const host = mount('@TradingApp');
    act(() => sessionStore.setSessions([{ ...TRADING, status: 'ended', liveId: undefined }, SELF]));
    const el = link(host)!;
    expect(el.getAttribute('data-feed-session-state')).toBe('exited');
    expect(el.getAttribute('data-feed-session-hint')).toBe('exited');
    act(() => el.click());
    expect(opened).toEqual([['card-trading', 'reply-link']]);
  });

  it('a second card with the same name opens: the name is ambiguous now, and plain text', () => {
    const host = mount('@TradingApp');
    act(() => sessionStore.setSessions([TRADING, { ...TRADING, id: 'card-twin', liveId: 'live-twin' }, SELF]));
    expect(link(host)).toBeNull();
  });

  it('the reply’s own session is not linked', () => {
    expect(link(mount('I am @Switchboard.'))).toBeNull();
  });

  it('a reply still being written has no links', () => {
    expect(link(mount('@TradingApp', { streaming: true }))).toBeNull();
  });

  it('a user message is not decorated: this is for the AI’s replies', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push(root);
    const b = { seq: 1, kind: 'user', text: '@TradingApp', streaming: false } as unknown as FeedBlockDto;
    const r = feedBlockRenderers.find((x) => x.matches(b))!;
    act(() => root.render(r.render(b)));
    expect(link(host)).toBeNull();
  });

  it('in a popped-out window (a second document) the click reaches the same focus action', () => {
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    const host = mount('@TradingApp', { doc });
    const el = link(host)!;
    expect(el.ownerDocument).toBe(doc);
    act(() => el.click());
    expect(opened).toEqual([['card-trading', 'reply-link']]);
  });
});
