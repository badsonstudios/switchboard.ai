// Long work on the one thread every session is drawn on (issue 2089): done in
// slices, so a key pressed in another panel waits for one slice and not for the
// whole of a 2 MB file.
//
// The work is a generator that yields often; how often is its own business. The
// gaps are message ports and not timers, which a covered or minimised window
// holds back to one a second, and a popped-out panel's code runs in that window.

/** Work that can be put down at each `yield` and picked up again. */
export type Work<T> = Generator<void, T, void>;

/** Half a frame. */
export const SLICE_MS = 8;

/** All of it, now. For tests, and for work known to be small. */
export function runNow<T>(work: Work<T>): T {
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}

/**
 * The first slice runs before this returns, so work that fits in one has called
 * `done` already and nothing was drawn without it. The answer stops the rest.
 */
export function runSliced<T>(work: Work<T>, done: (value: T) => void): () => void {
  let stopped = false;
  let port: MessageChannel | null = null;
  const finish = (): void => {
    stopped = true;
    port?.port1.close();
    port = null;
  };
  const slice = (): void => {
    if (stopped) return;
    const until = performance.now() + SLICE_MS;
    do {
      const step = work.next();
      if (step.done) {
        finish();
        done(step.value);
        return;
      }
    } while (performance.now() < until);
    if (!port) {
      port = new MessageChannel();
      port.port1.onmessage = slice;
    }
    port.port2.postMessage(null);
  };
  slice();
  return finish;
}

/** The same, for a caller that waits. `null` when it was stopped. */
export function sliced<T>(work: Work<T>, signal: AbortSignal): Promise<T | null> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(null);
      return;
    }
    const stop = runSliced(work, resolve);
    signal.addEventListener(
      'abort',
      () => {
        stop();
        resolve(null);
      },
      { once: true }
    );
  });
}
