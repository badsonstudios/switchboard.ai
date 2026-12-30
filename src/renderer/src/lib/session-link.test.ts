// @vitest-environment jsdom
// Issue 1705: the reusable "a session's name as something you can go to" piece.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { findSessionLink, openSessionLink, sameSessionName, setSessionOpener, resetSessionOpenerForTest } from './session-link';
import { sessionStore } from '../store/session-store';
import type { RailSession } from '../model/types';

const TRADING: RailSession = {
  id: 'card-a',
  title: 'TradingApp',
  accent: 'var(--accent-teal)',
  status: 'working',
  liveId: 'live-a',
};
const BRAIN: RailSession = { id: 'card-d', title: 'BrainHarbor', status: 'idle', liveId: 'live-d' };

beforeEach(() => {
  sessionStore.setSessions([TRADING, BRAIN]);
  resetSessionOpenerForTest();
});

afterEach(() => {
  sessionStore.setSessions([]);
  resetSessionOpenerForTest();
});

describe('findSessionLink', () => {
  it('finds a running session by its live id, with its colour, not exited', () => {
    expect(findSessionLink([TRADING, BRAIN], { name: 'TradingApp', liveId: 'live-a' })).toEqual({
      cardId: 'card-a',
      title: 'TradingApp',
      accent: 'var(--accent-teal)',
      exited: false,
    });
  });

  it('one that sleeps has not exited, though nothing runs in it (issue 2377)', () => {
    const { liveId: _gone, ...rest } = TRADING;
    void _gone;
    expect(findSessionLink([{ ...rest, status: 'asleep' }], { name: 'TradingApp' })?.exited).toBe(false);
    expect(findSessionLink([{ ...rest, status: 'suspended' }], { name: 'TradingApp' })?.exited).toBe(true);
  });

  it('the live id wins over the name: a renamed card is still the one the brief was about', () => {
    const renamed = { ...TRADING, title: 'Renamed' };
    expect(findSessionLink([renamed, BRAIN], { name: 'TradingApp', liveId: 'live-a' })?.cardId).toBe('card-a');
    // …and a name that now belongs to ANOTHER card does not steal it
    const impostor = { ...BRAIN, title: 'TradingApp' };
    expect(findSessionLink([renamed, impostor], { name: 'TradingApp', liveId: 'live-a' })?.cardId).toBe('card-a');
  });

  it('falls back to the name when the live id churned (a resume), case-insensitively', () => {
    const resumed = { ...TRADING, liveId: 'live-a2' };
    expect(findSessionLink([resumed, BRAIN], { name: 'tradingapp', liveId: 'live-a' })?.cardId).toBe('card-a');
    expect(findSessionLink([resumed, BRAIN], { name: 'TRADINGAPP' })?.cardId).toBe('card-a');
  });

  it('a name two cards share is NO answer: going to either would be a guess', () => {
    const twin = { ...BRAIN, id: 'card-z', title: 'TradingApp', liveId: 'live-z' };
    expect(findSessionLink([TRADING, twin], { name: 'TradingApp' })).toBeNull();
    // …unless the live id says which
    expect(findSessionLink([TRADING, twin], { name: 'TradingApp', liveId: 'live-z' })?.cardId).toBe('card-z');
  });

  it('a closed session (no card) is null', () => {
    expect(findSessionLink([BRAIN], { name: 'TradingApp', liveId: 'live-a' })).toBeNull();
    expect(findSessionLink([], { name: 'TradingApp' })).toBeNull();
    expect(findSessionLink([TRADING], { name: '   ' })).toBeNull();
  });

  it('an open card whose session is not running is found, and marked exited', () => {
    for (const s of [
      { ...TRADING, status: 'ended' as const },
      { ...TRADING, status: 'suspended' as const },
      { ...TRADING, status: 'not-started' as const },
      { ...TRADING, liveId: undefined },
    ]) {
      expect(findSessionLink([s], { name: 'TradingApp' })).toMatchObject({ cardId: 'card-a', exited: true });
    }
  });

  it('a card with no colour says so by leaving accent out', () => {
    expect(findSessionLink([BRAIN], { name: 'BrainHarbor' })).toEqual({
      cardId: 'card-d',
      title: 'BrainHarbor',
      exited: false,
    });
  });
});

describe('sameSessionName', () => {
  it('reads a name that has been through a prompt (cleaned) as the title it came from', () => {
    // the marker escapes @-words and turns quotes into apostrophes
    expect(sameSessionName('Bump \\@types/node', 'Bump @types/node')).toBe(true);
    expect(sameSessionName("say 'hi'", 'say "hi"')).toBe(true);
    expect(sameSessionName('Trading  App', 'Trading App')).toBe(true);
    expect(sameSessionName('TradingApp', 'TradingAp')).toBe(false);
  });
});

describe('openSessionLink', () => {
  it('asks the registered opener for the CARD, with the gesture named', () => {
    const open = vi.fn();
    setSessionOpener(open);
    expect(openSessionLink('card-a', 'mention-chip')).toBe(true);
    expect(open).toHaveBeenCalledWith('card-a', 'mention-chip');
  });

  it('does nothing, and says so, when nobody registered an opener', () => {
    expect(openSessionLink('card-a', 'mention-chip')).toBe(false);
  });

  it('re-checks at the click: a card closed since the link was drawn is not opened', () => {
    const open = vi.fn();
    setSessionOpener(open);
    sessionStore.setSessions([BRAIN]);
    expect(openSessionLink('card-a', 'mention-chip')).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it('an unregister from an OLDER registration does not remove the newer one', () => {
    const first = vi.fn();
    const second = vi.fn();
    const undoFirst = setSessionOpener(first);
    setSessionOpener(second);
    undoFirst();
    expect(openSessionLink('card-a', 'mention-chip')).toBe(true);
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });
});
