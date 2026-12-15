// The session card's prompt-cache countdown (#1613): what it says at a given
// moment, and the ONE clock every card shares.
//
// The fact (when the cache was last touched, and its lifetime) comes from main,
// read from the transcript (`main/transcripts/prompt-cache.ts`). This file only
// does the arithmetic against "now" and decides when to look again.
//
// ONE CLOCK, NOT A TIMER PER CARD, AND IT ONLY WAKES WHEN A LABEL CHANGES. The
// label is in whole minutes, so each card's next change is a known instant (the
// next minute boundary, or the expiry). The clock keeps one timeout, set for the
// earliest of those across every card that is watching, and on waking tells only
// the cards whose instant has come. "cache cold" never changes again, so a card
// showing it asks for nothing, and with no warm card the clock holds no timer.
import { PROMPT_CACHE_TTL_MS, type PromptCacheFact } from '../../../shared/prompt-cache';

const MINUTE = 60_000;

/**
 * How far in the FUTURE a start may be before we call the clock wrong and say
 * nothing. The transcript is written by the CLI on the same machine, so any
 * real gap is a clock that moved; a small one is rounding between processes.
 */
export const FUTURE_SKEW_MS = 60_000;

export type CacheReadout = { state: 'warm'; minutes: number; ttl: PromptCacheFact['ttl'] } | { state: 'cold' };

/** What the card says now, or null for nothing (no fact, or an odd one). */
export function cacheReadout(fact: PromptCacheFact | undefined, now: number): CacheReadout | null {
  if (!fact) return null;
  const start = Date.parse(fact.at);
  if (!Number.isFinite(start) || !Number.isFinite(now)) return null;
  if (start - now > FUTURE_SKEW_MS) return null;
  const ttl = PROMPT_CACHE_TTL_MS[fact.ttl];
  const remaining = start + ttl - now;
  if (remaining <= 0) return { state: 'cold' };
  // whole minutes, rounded DOWN: "3m" means at least three minutes are left
  return { state: 'warm', minutes: Math.floor(Math.min(remaining, ttl) / MINUTE), ttl: fact.ttl };
}

/** The readout as one comparable string, for `useSyncExternalStore`. */
export function readoutKey(r: CacheReadout | null): string {
  if (!r) return '';
  return r.state === 'cold' ? 'cold' : `warm:${r.minutes}:${r.ttl}`;
}

/** The next instant `cacheReadout` can change its answer, or null for never. */
export function nextChangeAt(fact: PromptCacheFact | undefined, now: number): number | null {
  if (!fact) return null;
  const start = Date.parse(fact.at);
  if (!Number.isFinite(start) || !Number.isFinite(now)) return null;
  // a start in the future says nothing until it is no longer too far ahead
  if (start - now > FUTURE_SKEW_MS) return start - FUTURE_SKEW_MS;
  const ttl = PROMPT_CACHE_TTL_MS[fact.ttl];
  const expires = start + ttl;
  if (now >= expires) return null;
  const minutes = Math.floor(Math.min(expires - now, ttl) / MINUTE);
  // the label drops a minute just AFTER the boundary (floor), and turns cold AT expiry
  return minutes === 0 ? expires : expires - minutes * MINUTE + 1;
}

export interface ClockTimers {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

interface Watch {
  nextChange: (now: number) => number | null;
  fn: () => void;
  due: number | null;
}

export class PromptCacheClock {
  private readonly watches = new Set<Watch>();
  private handle: unknown = null;
  private armedFor: number | null = null;

  constructor(private readonly timers: ClockTimers) {}

  now(): number {
    return this.timers.now();
  }

  /** Whether a timeout is pending. False whenever no card is counting down. */
  get ticking(): boolean {
    return this.handle !== null;
  }

  /**
   * Call `fn` at each instant `nextChange` names (asked again after each).
   * Returns the unsubscribe.
   */
  watch(nextChange: (now: number) => number | null, fn: () => void): () => void {
    const w: Watch = { nextChange, fn, due: nextChange(this.now()) };
    this.watches.add(w);
    this.arm();
    return () => {
      this.watches.delete(w);
      this.arm();
    };
  }

  private arm(): void {
    let earliest: number | null = null;
    for (const w of this.watches) {
      if (w.due !== null && (earliest === null || w.due < earliest)) earliest = w.due;
    }
    if (earliest !== null && earliest === this.armedFor && this.handle !== null) return;
    if (this.handle !== null) this.timers.clearTimeout(this.handle);
    this.handle = null;
    this.armedFor = null;
    if (earliest === null) return;
    this.armedFor = earliest;
    this.handle = this.timers.setTimeout(() => this.tick(), Math.max(0, earliest - this.now()));
  }

  private tick(): void {
    this.handle = null;
    this.armedFor = null;
    const now = this.now();
    const fire: Array<() => void> = [];
    for (const w of this.watches) {
      if (w.due !== null && w.due <= now) {
        w.due = w.nextChange(now);
        fire.push(w.fn);
      }
    }
    this.arm();
    for (const fn of fire) {
      try {
        fn();
      } catch {
        /* fail-open: one card's error costs that card's update */
      }
    }
  }
}

/** The app's one clock. Tests make their own with fake timers. */
export const promptCacheClock = new PromptCacheClock({
  now: () => Date.now(),
  setTimeout: (fn, ms) => window.setTimeout(fn, ms),
  clearTimeout: (h) => window.clearTimeout(h as number),
});
