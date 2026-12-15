// #1668: the wiring — blocks in from both sources, rows out to the feed, the
// turn ending clears, the setting round-trips and "off" clears at once.
import { describe, it, expect, vi } from 'vitest';
import type { FeedBlock } from '../feed/blocks';
import type { StatusChange } from '../../shared/sessions';
import { repeatedFailureSettingsOf, type RepeatedFailureSettings } from '../../shared/repeated-failure';
import { EventFeed } from './feed';
import { wireRepeatedFailure } from './repeated-failure-wiring';

type BlockListener = (sessionId: string, b: FeedBlock) => void;

function setup(initial: RepeatedFailureSettings = { on: true, times: 5 }) {
  const feed = new EventFeed();
  const streamListeners: BlockListener[] = [];
  const transcriptListeners: BlockListener[] = [];
  const resetListeners: Array<(sessionId: string) => void> = [];
  const statusListeners: Array<(c: StatusChange) => void> = [];
  const exitListeners: Array<(e: { sessionId: string }) => void> = [];
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  let held = { ...initial };
  const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), child: vi.fn() };
  let seq = 0;
  const statusById = new Map<string, string>();
  wireRepeatedFailure({
    feed,
    sources: [
      { onBlock: (l) => streamListeners.push(l), onReset: (l) => resetListeners.push(l) },
      undefined,
      { onBlock: (l) => transcriptListeners.push(l) },
    ],
    manager: {
      get: (sessionId) => ({ status: statusById.get(sessionId) ?? 'working' }),
      onStatusChange: (l) => statusListeners.push(l),
      onSessionExit: (l) => exitListeners.push(l),
    },
    setting: {
      get: () => held,
      set: (next) => {
        held = repeatedFailureSettingsOf(next, held);
        return held;
      },
    },
    broker: { handle: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn) } as never,
    log,
  });
  const fail = (listeners: BlockListener[], sessionId = 'S1', out = 'Error: boom'): void => {
    const block = {
      seq: ++seq,
      kind: 'tool',
      ts: new Date().toISOString(),
      tool: { name: 'Bash', category: 'shell', summary: 'npm test', out, failed: true },
    } as FeedBlock;
    for (const l of listeners) l(sessionId, block);
  };
  const status = (sessionId: string, to: string): void => {
    statusById.set(sessionId, to);
    for (const l of statusListeners) l({ sessionId, from: 'working', to: to as StatusChange['to'], cause: 't', at: '' });
  };
  return { feed, streamListeners, transcriptListeners, resetListeners, exitListeners, handlers, fail, status, log };
}

describe('wireRepeatedFailure', () => {
  it('reads blocks from the stream Feed AND the transcript watcher', () => {
    const w = setup();
    for (let i = 0; i < 5; i++) w.fail(w.streamListeners, 'A');
    for (let i = 0; i < 5; i++) w.fail(w.transcriptListeners, 'B');
    expect(w.feed.list().map((e) => `${e.sessionId}:${e.kind}`)).toEqual(['A:looping', 'B:looping']);
    expect(w.feed.list()[0].looping).toMatchObject({ count: 5, line: 'Error: boom', windowMinutes: 20 });
  });

  it('the turn ending (done, idle, crashed) clears the row; a permission mid-loop does not', () => {
    const w = setup();
    for (let i = 0; i < 5; i++) w.fail(w.streamListeners);
    w.status('S1', 'needs-permission');
    w.status('S1', 'working');
    expect(w.feed.list().filter((e) => e.kind === 'looping')).toHaveLength(1);
    w.status('S1', 'idle');
    expect(w.feed.list().filter((e) => e.kind === 'looping')).toHaveLength(0);
  });

  it('files nothing for a session that is not on a turn (a transcript replayed at launch)', () => {
    const w = setup();
    w.status('S1', 'idle');
    for (let i = 0; i < 8; i++) w.fail(w.transcriptListeners);
    expect(w.feed.list()).toHaveLength(0);
  });

  it('a Feed reset (a /clear) clears the row and starts the count again', () => {
    const w = setup();
    for (let i = 0; i < 5; i++) w.fail(w.streamListeners);
    expect(w.feed.list()).toHaveLength(1);
    for (const l of w.resetListeners) l('S1');
    expect(w.feed.list()).toHaveLength(0);
    for (let i = 0; i < 4; i++) w.fail(w.streamListeners);
    expect(w.feed.list()).toHaveLength(0);
  });

  it('the setting round-trips, and turning it off clears every row at once', () => {
    const w = setup();
    expect(w.handlers.get('settings:getRepeatedFailure')?.()).toEqual({ on: true, times: 5 });
    expect(w.handlers.get('settings:setRepeatedFailure')?.({}, { times: 12 })).toEqual({ on: true, times: 12 });
    for (let i = 0; i < 12; i++) w.fail(w.streamListeners);
    expect(w.feed.list()).toHaveLength(1);
    expect(w.handlers.get('settings:setRepeatedFailure')?.({}, { on: false })).toEqual({ on: false, times: 12 });
    expect(w.feed.list()).toHaveLength(0);
    for (let i = 0; i < 12; i++) w.fail(w.streamListeners);
    expect(w.feed.list()).toHaveLength(0);
  });

  it('a ragged write keeps what is held', () => {
    const w = setup();
    expect(w.handlers.get('settings:setRepeatedFailure')?.({}, 'nonsense')).toEqual({ on: true, times: 5 });
    expect(w.handlers.get('settings:setRepeatedFailure')?.({}, { times: 7 })).toEqual({ on: true, times: 8 });
  });
});
