// #1776: going to a worker's messages in a conversation that may not be on
// screen yet.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { jumpToAgentSoon, registerPromptPort, type PromptPort } from './prompt-port';

const port = (jumpToAgent: PromptPort['jumpToAgent']): PromptPort => ({
  prompts: () => [],
  truncated: () => false,
  jump: () => false,
  jumpToAgent,
  recall: () => {},
});

describe('jumpToAgentSoon (#1776)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('jumps at once when the conversation is there and has the agent', () => {
    const jump = vi.fn(() => true);
    const release = registerPromptPort('live-1', port(jump));
    jumpToAgentSoon('live-1', 'agent-a');
    expect(jump).toHaveBeenCalledExactlyOnceWith('agent-a');
    vi.advanceTimersByTime(5_000);
    expect(jump).toHaveBeenCalledTimes(1);
    release();
  });

  it('waits for a conversation that mounts a beat later', () => {
    const jump = vi.fn(() => true);
    jumpToAgentSoon('live-2', 'agent-a');
    vi.advanceTimersByTime(300);
    const release = registerPromptPort('live-2', port(jump));
    vi.advanceTimersByTime(300);
    expect(jump).toHaveBeenCalledExactlyOnceWith('agent-a');
    release();
  });

  it('gives up quietly when the agent never has a message', () => {
    const jump = vi.fn(() => false);
    const release = registerPromptPort('live-3', port(jump));
    jumpToAgentSoon('live-3', 'agent-a');
    vi.advanceTimersByTime(60_000);
    expect(jump.mock.calls.length).toBeGreaterThan(1);
    expect(jump.mock.calls.length).toBeLessThan(20);
    release();
  });

  it('stops when the person has gone somewhere else, and when it is cancelled', () => {
    const jump = vi.fn(() => false);
    const release = registerPromptPort('live-4', port(jump));
    let wanted = true;
    jumpToAgentSoon('live-4', 'agent-a', () => wanted);
    expect(jump).toHaveBeenCalledTimes(1);
    wanted = false;
    vi.advanceTimersByTime(60_000);
    expect(jump).toHaveBeenCalledTimes(1);

    const cancel = jumpToAgentSoon('live-4', 'agent-b');
    cancel();
    vi.advanceTimersByTime(60_000);
    expect(jump).toHaveBeenCalledTimes(2);
    release();
  });

  it('does nothing for a session that is not running', () => {
    expect(() => jumpToAgentSoon(undefined, 'agent-a')()).not.toThrow();
  });
});
