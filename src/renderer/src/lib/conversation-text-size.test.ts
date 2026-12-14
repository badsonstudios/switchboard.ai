// @vitest-environment jsdom
//
// #1663 — the conversation text size: what a stored value means, where a press
// lands, and that the store is the ui blob (so it survives a restart).
import { describe, it, expect, beforeEach } from 'vitest';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { act } from 'react';
import {
  CONVERSATION_TEXT_SIZES,
  CONVERSATION_TEXT_SIZE_KEY,
  DEFAULT_CONVERSATION_TEXT_SIZE,
  MAX_CONVERSATION_TEXT_SIZE,
  MIN_CONVERSATION_TEXT_SIZE,
  canChangeConversationText,
  conversationTextScale,
  conversationTextSizeOf,
  getConversationTextSize,
  nextConversationTextSize,
  setConversationTextSize,
  stepConversationTextSize,
  useConversationTextSize,
} from './conversation-text-size';
import { loadUiState, uiDelete, uiGet, uiSet } from './ui-state';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let pushed: Array<Record<string, unknown>> = [];

beforeEach(async () => {
  pushed = [];
  (window as unknown as { switchboard: unknown }).switchboard = {
    workspace: {
      getUi: () => Promise.resolve({}),
      setUi: (blob: Record<string, unknown>) => pushed.push({ ...blob }),
    },
  };
  await loadUiState();
  setConversationTextSize(DEFAULT_CONVERSATION_TEXT_SIZE);
  uiDelete([CONVERSATION_TEXT_SIZE_KEY]);
  pushed = [];
});

describe('a stored value (#1663)', () => {
  it('the default is 100%, today’s look exactly', () => {
    expect(DEFAULT_CONVERSATION_TEXT_SIZE).toBe(100);
    expect(conversationTextScale(DEFAULT_CONVERSATION_TEXT_SIZE)).toBe(1);
    expect(getConversationTextSize()).toBe(100);
  });

  it('anything that is not a number is the default — nobody chose it', () => {
    [undefined, null, '150', {}, [], NaN, Infinity, true].forEach((junk, i) => {
      expect(conversationTextSizeOf(junk), `junk #${i}`).toBe(100);
    });
  });

  it('a number out of range is clamped, not thrown away', () => {
    expect(conversationTextSizeOf(500)).toBe(MAX_CONVERSATION_TEXT_SIZE);
    expect(conversationTextSizeOf(10)).toBe(MIN_CONVERSATION_TEXT_SIZE);
    expect(conversationTextSizeOf(-3)).toBe(MIN_CONVERSATION_TEXT_SIZE);
  });

  it('a number between steps snaps to the nearest step', () => {
    expect(conversationTextSizeOf(113)).toBe(110);
    expect(conversationTextSizeOf(120)).toBe(125);
    expect(conversationTextSizeOf(100.4)).toBe(100);
  });

  it('every step is itself', () => {
    for (const s of CONVERSATION_TEXT_SIZES) expect(conversationTextSizeOf(s)).toBe(s);
  });

  it('a junk value in the blob reads as the default', () => {
    uiSet(CONVERSATION_TEXT_SIZE_KEY, 'huge');
    expect(getConversationTextSize()).toBe(100);
    uiSet(CONVERSATION_TEXT_SIZE_KEY, 9000);
    expect(getConversationTextSize()).toBe(MAX_CONVERSATION_TEXT_SIZE);
  });
});

describe('one press', () => {
  it('bigger and smaller walk the steps one at a time', () => {
    expect(nextConversationTextSize(100, 'bigger')).toBe(110);
    expect(nextConversationTextSize(110, 'bigger')).toBe(125);
    expect(nextConversationTextSize(100, 'smaller')).toBe(90);
    expect(nextConversationTextSize(90, 'smaller')).toBe(80);
  });

  it('pressing the other way comes back to where you were', () => {
    for (const s of CONVERSATION_TEXT_SIZES.slice(1, -1)) {
      expect(nextConversationTextSize(nextConversationTextSize(s, 'bigger'), 'smaller')).toBe(s);
    }
  });

  it('stops at the bounds, and says it cannot go further', () => {
    expect(nextConversationTextSize(MAX_CONVERSATION_TEXT_SIZE, 'bigger')).toBe(MAX_CONVERSATION_TEXT_SIZE);
    expect(nextConversationTextSize(MIN_CONVERSATION_TEXT_SIZE, 'smaller')).toBe(MIN_CONVERSATION_TEXT_SIZE);
    expect(canChangeConversationText(MAX_CONVERSATION_TEXT_SIZE, 'bigger')).toBe(false);
    expect(canChangeConversationText(MIN_CONVERSATION_TEXT_SIZE, 'smaller')).toBe(false);
    expect(canChangeConversationText(MAX_CONVERSATION_TEXT_SIZE, 'smaller')).toBe(true);
  });

  it('reset goes to the default from anywhere, and is a no-op at the default', () => {
    for (const s of CONVERSATION_TEXT_SIZES) expect(nextConversationTextSize(s, 'reset')).toBe(100);
    expect(canChangeConversationText(100, 'reset')).toBe(false);
    expect(canChangeConversationText(125, 'reset')).toBe(true);
  });
});

describe('the store', () => {
  it('a step is written to the ui blob, which main persists', () => {
    expect(stepConversationTextSize('bigger')).toBe(110);
    expect(uiGet(CONVERSATION_TEXT_SIZE_KEY, undefined)).toBe(110);
    expect(pushed.at(-1)?.[CONVERSATION_TEXT_SIZE_KEY]).toBe(110);
  });

  it('a value from a relaunch is what is read back', async () => {
    (window as unknown as { switchboard: unknown }).switchboard = {
      workspace: {
        getUi: () => Promise.resolve({ [CONVERSATION_TEXT_SIZE_KEY]: 150 }),
        setUi: () => undefined,
      },
    };
    await loadUiState();
    expect(getConversationTextSize()).toBe(150);
  });

  it('setting the size it already is pushes nothing', () => {
    setConversationTextSize(100);
    expect(pushed).toEqual([]);
  });

  it('a component re-renders with the new size', () => {
    const seen: number[] = [];
    function Probe(): null {
      seen.push(useConversationTextSize());
      return null;
    }
    const host = document.createElement('div');
    const root = createRoot(host);
    act(() => root.render(React.createElement(Probe)));
    act(() => {
      stepConversationTextSize('bigger');
    });
    act(() => {
      stepConversationTextSize('reset');
    });
    expect(seen.at(0)).toBe(100);
    expect(seen).toContain(110);
    expect(seen.at(-1)).toBe(100);
    act(() => root.unmount());
  });
});
