import { afterEach, describe, expect, it, vi } from 'vitest';
import { runSliced, sliced, type Work } from './sliced-work';

/** Work whose every step takes `ms` of a clock the test holds. */
function* steps(count: number, ms: number): Work<string> {
  for (let i = 0; i < count; i += 1) {
    now += ms;
    yield;
  }
  return 'done';
}
let now = 0;
const clock = (): void => {
  now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
};
afterEach(() => {
  vi.restoreAllMocks();
});

describe('work in slices', () => {
  it('that fits in one is done before the call returns', () => {
    clock();
    const done = vi.fn();
    runSliced(steps(3, 1), done);
    expect(done).toHaveBeenCalledExactlyOnceWith('done');
  });

  it('that does not fit lets other things run, then finishes', async () => {
    clock();
    const done = vi.fn();
    runSliced(steps(50, 5), done);
    expect(done).not.toHaveBeenCalled();
    expect(now).toBeLessThan(20);
    await vi.waitFor(() => expect(done).toHaveBeenCalledExactlyOnceWith('done'));
  });

  it('that was stopped never answers', async () => {
    clock();
    const done = vi.fn();
    const stop = runSliced(steps(50, 5), done);
    stop();
    const at = now;
    await new Promise((r) => setTimeout(r, 20));
    expect(done).not.toHaveBeenCalled();
    expect(now).toBe(at);
  });

  it('a caller that waits hears null when it was stopped', async () => {
    clock();
    const control = new AbortController();
    const answer = sliced(steps(50, 5), control.signal);
    control.abort();
    expect(await answer).toBeNull();
    expect(await sliced(steps(1, 1), control.signal)).toBeNull();
    expect(await sliced(steps(50, 5), new AbortController().signal)).toBe('done');
  });
});
