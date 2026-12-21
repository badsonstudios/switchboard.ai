// @vitest-environment jsdom
// Issue 2041: a session switch ran one session-store listener per feed block.
//
// Every block of every open feed calls `useFeedSessionLinks`, and each used to
// subscribe to the session store itself: eight cards at the 1,000-block cap is
// 8,000 listeners, all run on every store change — two per session switch, one
// per status move while a turn streams. The probe in `spike/probes/2041/`
// measured it at the top of a switch's script time. These tests hold the hook
// to ONE store listener however many blocks there are, and to telling a block
// only when what it draws could have changed.
//
// What a reply's links look like, and when a reply is drawn again, are
// `feed-session-links.test.ts` and `extensibility/feed-blocks.session-links.test.tsx`;
// both still pass through this hook unchanged.
import * as React from 'react';
import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { initI18nForTests } from '../i18n/test-i18n';
import { feedSessionLinkListenersForTest, useFeedSessionLinks } from './use-feed-session-links';
import { sessionStore } from '../store/session-store';
import type { RailSession } from '../model/types';

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

const TRADING: RailSession = { id: 'card-trading', title: 'TradingApp', status: 'working', liveId: 'live-t' };
const SELF: RailSession = { id: 'card-self', title: 'Switchboard', status: 'working', liveId: 'live-s' };

/** the store's own listener count, read off its private set */
const storeListeners = (): number =>
  (sessionStore as unknown as { listeners: Set<unknown> }).listeners.size;

let roots: Root[];
/** renders per block, by index */
let renders: number[];
/** the key each block last rendered with, by index */
let keys: string[];

function Block(props: { i: number; text: string; on: boolean }): React.ReactElement {
  const links = useFeedSessionLinks(props.text, props.on, SELF.id);
  renders[props.i] = (renders[props.i] ?? 0) + 1;
  keys[props.i] = links.key;
  return <span>{props.text}</span>;
}

function mountBlocks(count: number, text: string, on: boolean): Root {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => {
    root.render(
      <>
        {Array.from({ length: count }, (_, i) => (
          <Block key={i} i={i} text={text} on={on} />
        ))}
      </>
    );
  });
  return root;
}

beforeAll(async () => {
  await initI18nForTests();
});
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  roots = [];
  renders = [];
  keys = [];
  sessionStore.setSessions([TRADING, SELF]);
});
afterEach(() => {
  while (roots.length) {
    const r = roots.pop()!;
    act(() => r.unmount());
  }
  sessionStore.setSessions([]);
  sessionStore.setActiveCard(null);
  document.body.innerHTML = '';
});

describe('one store listener, however many blocks (issue 2041)', () => {
  it('two hundred finished replies add ONE listener to the session store', () => {
    const before = storeListeners();
    mountBlocks(200, 'Ask @TradingApp about it.', true);
    expect(storeListeners() - before).toBe(1);
    expect(feedSessionLinkListenersForTest()).toBe(200);
  });

  it('a block that is not a finished AI reply does not listen at all', () => {
    const before = storeListeners();
    mountBlocks(50, 'Ask @TradingApp about it.', false);
    expect(storeListeners()).toBe(before);
    expect(feedSessionLinkListenersForTest()).toBe(0);
  });

  it('the shared listener goes when the last block does', () => {
    const before = storeListeners();
    const root = mountBlocks(20, 'Ask @TradingApp about it.', true);
    act(() => root.unmount());
    roots.pop();
    expect(storeListeners()).toBe(before);
    expect(feedSessionLinkListenersForTest()).toBe(0);
  });
});

describe('a block hears only what could change its links (issue 2041)', () => {
  it('a session switch re-renders no block', () => {
    mountBlocks(30, 'Ask @TradingApp about it.', true);
    const was = [...renders];
    act(() => sessionStore.setActiveCard(TRADING.id));
    act(() => sessionStore.setCards(['session-card-trading', 'session-card-self']));
    expect(renders).toEqual(was);
  });

  it('a status move re-renders no block: the hover reads the state when the pointer arrives', () => {
    mountBlocks(30, 'Ask @TradingApp about it.', true);
    const was = [...renders];
    act(() => sessionStore.setSessions([{ ...TRADING, status: 'done' }, SELF]));
    expect(renders).toEqual(was);
  });

  it('a rename the reply spells still reaches every block', () => {
    mountBlocks(5, 'Ask @TradingApp about it.', true);
    const was = [...keys];
    expect(was.every((k) => k !== '')).toBe(true);
    act(() => sessionStore.setSessions([{ ...TRADING, title: 'Elsewhere' }, SELF]));
    expect(keys.every((k, i) => k !== was[i])).toBe(true);
  });

  it('blocks mounted again after a rename made while none were listening still hear the next one', () => {
    // The shared listener goes with the last block and comes back with the
    // next; what it last told the blocks must be re-read then, or the first
    // change after it returns could be mistaken for no change.
    const first = mountBlocks(3, 'Ask @TradingApp about it.', true);
    act(() => first.unmount());
    roots.pop();
    act(() => sessionStore.setSessions([{ ...TRADING, title: 'Elsewhere' }, SELF]));
    mountBlocks(3, 'Ask @TradingApp about it.', true);
    const was = [...keys];
    act(() => sessionStore.setSessions([TRADING, SELF]));
    expect(keys.every((k, i) => k !== was[i])).toBe(true);
  });
});
