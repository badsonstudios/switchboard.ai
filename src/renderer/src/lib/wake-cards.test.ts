// @vitest-environment jsdom
// Opening a card's session again with nobody looking at it (issue 2148).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WakeCardRequest } from '../../../shared/started-sessions';
import { sessionStore } from '../store/session-store';
import { createStartQueue } from './start-queue';
import { keepPmClosed, openPmOnly, setPmKeeper } from './hand-to-pm';
import { onCardWoken, startWaking, wakeCard } from './wake-cards';

const req = (cardId: string, onlyResume = true): WakeCardRequest => ({ cardId, folder: `/f/${cardId}`, title: cardId, onlyResume });
const settle = () => vi.advanceTimersByTimeAsync(0);

let create: ReturnType<typeof vi.fn>;
let done: ReturnType<typeof vi.fn>;
let push: ((r: WakeCardRequest) => void) | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  create = vi.fn((o: { cardId: string }) => Promise.resolve({ id: `live-${o.cardId}`, identity: {}, status: 'idle' }));
  done = vi.fn(() => Promise.resolve());
  push = undefined;
  (window as unknown as { switchboard: unknown }).switchboard = {
    sessions: {
      create,
      wakeCardDone: done,
      wakeReady: () => Promise.resolve([req('waiting')]),
      onWakeCard: (cb: typeof push) => {
        push = cb;
        return () => (push = undefined);
      },
    },
  };
  sessionStore.setSessions([]);
  sessionStore.initPresentation(new Map());
});

describe('wakeCard', () => {
  it('starts the session, ties it to its card, and leaves the layout alone', async () => {
    sessionStore.setPresentation('a', { ladder: 'hidden', suspended: true });
    wakeCard(req('a'), createStartQueue());
    await settle();
    expect(create).toHaveBeenCalledWith({ cardId: 'a', folder: '/f/a', title: 'a', autonomy: 'ask', onlyResume: true });
    expect(sessionStore.cardIdForLive('live-a')).toBe('a');
    expect(sessionStore.getPresentation('a')).toMatchObject({ ladder: 'hidden', suspended: false });
    expect(done).toHaveBeenCalledWith('a');
  });

  it('says which session a card has now, and says nothing of one that did not start', async () => {
    const woken = vi.fn();
    const off = onCardWoken(woken);
    wakeCard(req('a'), createStartQueue());
    await settle();
    expect(woken.mock.calls).toEqual([['a', 'live-a']]);
    create.mockResolvedValueOnce(null);
    wakeCard(req('b'), createStartQueue());
    await settle();
    off();
    wakeCard(req('c'), createStartQueue());
    await settle();
    expect(woken).toHaveBeenCalledTimes(1);
  });

  it('one that main refused is said to be over, and leaves its card as it was', async () => {
    create.mockResolvedValueOnce(null);
    sessionStore.setPresentation('a', { suspended: true });
    wakeCard(req('a', false), createStartQueue());
    await settle();
    expect(create.mock.calls[0][0]).not.toHaveProperty('onlyResume');
    expect(sessionStore.getPresentation('a').suspended).toBe(true);
    expect(done).toHaveBeenCalledWith('a');
    create.mockRejectedValueOnce(new Error('no'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    wakeCard(req('b'), createStartQueue());
    await settle();
    expect(done).toHaveBeenCalledWith('b');
  });

  it('one the user closed while it came up ends again, and stays closed (issue 2316)', async () => {
    const closeCard = vi.fn(() => Promise.resolve());
    (window as unknown as { switchboard: { sessions: object } }).switchboard.sessions = { create, wakeCardDone: done, closeCard };
    const closed = { suspended: true, keptClosed: true };
    let answer = (): void => {};
    create.mockImplementationOnce(async () => {
      await new Promise<void>((go) => (answer = go));
      return { id: 'live-a', identity: {}, status: 'idle' };
    });
    wakeCard(req('a'), createStartQueue());
    await settle();
    sessionStore.setPresentation('a', closed);
    answer();
    await settle();
    expect(sessionStore.getPresentation('a')).toMatchObject(closed);
    expect(closeCard).toHaveBeenCalledWith('a');
    expect(done).toHaveBeenCalledWith('a');
    // closed before: that is what it is opened from
    sessionStore.setPresentation('b', closed);
    wakeCard(req('b'), createStartQueue());
    await settle();
    expect(sessionStore.getPresentation('b')).toMatchObject({ suspended: false, keptClosed: false });
    expect(closeCard).toHaveBeenCalledTimes(1);
  });

  it('one that was only shown closed, and has run since, stays closed when it is closed after that (issue 2316)', async () => {
    const off = setPmKeeper((id) => sessionStore.setPresentation(id, { suspended: true }));
    keepPmClosed('a');
    wakeCard(req('a'), createStartQueue());
    await settle();
    expect(sessionStore.getPresentation('a').suspended).toBe(false);
    sessionStore.setPresentation('a', { suspended: true });
    openPmOnly('a');
    off();
    expect(sessionStore.getPresentation('a').suspended).toBe(true);
  });

  it('a PM that was removed is not opened, and one removed while it came up ends again (issue 2380)', async () => {
    const closeCard = vi.fn(() => Promise.resolve());
    (window as unknown as { switchboard: { sessions: object } }).switchboard.sessions = { create, wakeCardDone: done, closeCard };
    const queue = createStartQueue({ batch: 1, gapMs: 100 });
    let answer = (): void => {};
    create.mockImplementationOnce(async () => {
      await new Promise<void>((go) => (answer = go));
      return { id: 'live-gone-1', identity: {}, status: 'idle' };
    });
    wakeCard(req('gone-1'), queue);
    wakeCard(req('gone-2'), queue);
    await settle();
    sessionStore.dropSession('gone-1');
    sessionStore.dropSession('gone-2');
    answer();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(create.mock.calls.map((c) => (c[0] as { cardId: string }).cardId)).toEqual(['gone-1']);
    expect(closeCard.mock.calls).toEqual([['gone-1']]);
    expect(sessionStore.cardIdForLive('live-gone-1')).not.toBe('gone-1');
    // main waits for the answer for both, also for the one that was skipped (issue 2423)
    expect(done.mock.calls).toEqual([['gone-1'], ['gone-2']]);
  });

  it('they start a few at a time, however many there are', async () => {
    const queue = createStartQueue({ batch: 2, gapMs: 100 });
    for (const id of ['a', 'b', 'c', 'd']) wakeCard(req(id), queue);
    await settle();
    expect(create).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(101);
    expect(create).toHaveBeenCalledTimes(4);
  });

  it('a card that waits for its own start keeps its place, and is asked for after it, also when it gave that up', async () => {
    const queue = createStartQueue({ batch: 1, gapMs: 100 });
    queue.hold(['x', 'a']);
    queue.request('x', () => Promise.resolve());
    const own = vi.fn(() => Promise.resolve());
    const cancel = queue.request('a', own);
    wakeCard(req('a'), queue);
    await settle();
    expect(create).not.toHaveBeenCalled();
    // its tab was hidden before its turn came
    cancel();
    await vi.advanceTimersByTimeAsync(101);
    expect(own).not.toHaveBeenCalled();
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe('startWaking', () => {
  it('starts what waits for the window, and what is asked for later, once each', async () => {
    startWaking();
    startWaking();
    await vi.advanceTimersByTimeAsync(5_000);
    push?.(req('later'));
    await vi.advanceTimersByTimeAsync(5_000);
    const ids = create.mock.calls.map((c) => (c[0] as { cardId: string }).cardId);
    expect(ids.filter((i) => i === 'later')).toHaveLength(1);
    expect(ids).toContain('waiting');
  });
});
