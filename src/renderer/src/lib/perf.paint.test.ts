// @vitest-environment jsdom
/**
 * Issue 2041 — a session switch is timed to the next paint, and a window that
 * is hidden in between must not be filed as a slow switch.
 *
 * Chromium does not run `requestAnimationFrame` callbacks while a window is
 * minimised or occluded. So a switch that starts (or goes) hidden resolves only
 * once the window is back, and the whole time away looks like one switch.
 * Issue 1007's capture reported a worst session switch of 103 s; this is the
 * mechanism, and these tests hold the instrument to dropping it.
 *
 * The frame is held by hand here: the question is what `measureToPaint`
 * RECORDS for a given order of frame and visibility events, and the platform
 * delivering those events is not ours to test.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  flushPerf,
  installPerf,
  measureToPaint,
  resetPerfForTests,
  uninstallPerf,
} from './perf';
import type { PerfBatch } from '../../../shared/perf';

let batches: PerfBatch[];
/** frames asked for and not yet delivered */
let frames: FrameRequestCallback[];
let realRaf: typeof requestAnimationFrame;
let realObserver: typeof PerformanceObserver;

function setVisibility(state: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

/** deliver every held frame, then let the task queued inside it run */
async function paint(): Promise<void> {
  const due = frames.splice(0);
  for (const cb of due) cb(0);
  await new Promise((r) => setTimeout(r, 0));
}

function recorded(): string[] {
  flushPerf();
  return batches.flatMap((b) => b.interactions).map((s) => s.name);
}

beforeEach(() => {
  batches = [];
  frames = [];
  realRaf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = (cb: FrameRequestCallback): number => {
    frames.push(cb);
    return frames.length;
  };
  // jsdom has no PerformanceObserver; tier 1 only needs one that accepts calls
  realObserver = globalThis.PerformanceObserver;
  globalThis.PerformanceObserver = class {
    observe(): void {}
    disconnect(): void {}
  } as unknown as typeof PerformanceObserver;
  setVisibility('visible');
  resetPerfForTests();
  installPerf({ record: (b) => batches.push(b), mainStats: () => Promise.resolve(null) });
});

afterEach(() => {
  uninstallPerf();
  resetPerfForTests();
  globalThis.requestAnimationFrame = realRaf;
  globalThis.PerformanceObserver = realObserver;
  setVisibility('visible');
});

describe('measureToPaint and a hidden window (issue 2041)', () => {
  it('records a switch that painted while the window stayed visible', async () => {
    measureToPaint('session-switch');
    await paint();
    expect(recorded()).toEqual(['session-switch']);
  });

  it('drops a switch whose window went hidden and came back before the frame', async () => {
    // The 103 s shape: the switch raised another OS window, this one was
    // occluded, and the frame arrived only once the person came back to it.
    // At that moment the window IS visible, so a check made only when the
    // sample resolves sees nothing wrong.
    measureToPaint('session-switch');
    setVisibility('hidden');
    setVisibility('visible');
    await paint();
    expect(recorded()).toEqual([]);
  });

  it('drops a switch that was asked for while the window was hidden', async () => {
    // A toast or a mention opens a session while this window is minimised;
    // the paint waits for the window to be restored.
    setVisibility('hidden');
    measureToPaint('session-switch');
    setVisibility('visible');
    await paint();
    expect(recorded()).toEqual([]);
  });

  it('still drops a sample that resolves while hidden', async () => {
    measureToPaint('session-switch');
    setVisibility('hidden');
    await paint();
    expect(recorded()).toEqual([]);
  });

  it('a hidden spell during one switch does not cost the next one', async () => {
    measureToPaint('session-switch');
    setVisibility('hidden');
    setVisibility('visible');
    await paint();

    measureToPaint('session-switch');
    await paint();
    expect(recorded()).toEqual(['session-switch']);
  });
});
