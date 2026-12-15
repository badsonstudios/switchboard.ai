// When the prompt cache was last touched, and for how long that keeps it warm
// (#1613). Read from the transcript's own usage records, never guessed from
// idleness (owner, 2026-12-14: "a quiet cache countdown from the transcript's
// own timestamps, never guessed from idleness").
//
// THE RULE IS THE CLI'S OWN, READ FROM THE BINARY (2.1.337 on PATH, read only).
// It already makes this exact judgement for itself:
//
//   function EAt(e){ if((e?.cache_creation?.ephemeral_5m_input_tokens??0)>0)
//     return"5m"; return(e?.cache_creation?.ephemeral_1h_input_tokens??0)>0
//     ?"1h":void 0 }
//   function kwa(e){ for(let o of e.toReversed()){ let s=o.type==="assistant"
//     ?EAt(o.message.usage):void 0; if(s!==void 0) return s==="1h"?HP:VK }
//     return null }                            // HP=3600000, VK=300000
//   function g6n(e,o,s){ let g=FK(e)?.timestamp, h=kwa(e)??o;
//     return !(g!==void 0 && s-Date.parse(g)<h) }   // "expired?"
//
// where `FK` is the last assistant message whose model is not `<synthetic>`.
// So the TTL is the one the NEWEST response that WROTE cache asked for, a
// response with both buckets counts as 5 minutes (the 5-minute part goes
// first, and that is when re-writing starts), and the clock runs from the
// last real response, a read included: a read refreshes the entry.
//
// Where this is STRICTER than the CLI, on purpose (the owner's rule is "show
// nothing rather than a wrong warm"):
// - the clock starts at a response that actually touched cache (a read or a
//   write), not at any response;
// - from the FIRST copy of a response's lines, the one closest to the request,
//   not the last (streaming writes one line per content block, minutes apart
//   on a long answer, and the cache was used when the request arrived);
// - no write seen yet in this conversation means no TTL, so nothing: the CLI
//   falls back to its configured TTL, which is not in the transcript;
// - a write with no per-TTL breakdown, a timestamp that does not parse, or one
//   earlier than the previous touch, makes it say nothing until the next good
//   touch.
//
// What it cannot see: the CLI keeps an in-memory journal of main-thread
// requests (`lastMainThreadCacheRenewedAt`) that includes calls it never writes
// to the transcript. Those can renew the cache behind our back, which can only
// make this say "cold" early, never "warm" wrongly.

import type { PromptCacheFact, PromptCacheTtl } from '../../shared/prompt-cache';

export type { PromptCacheFact, PromptCacheTtl };

function count(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0;
}

/**
 * The TTL a response WROTE at, `null` when it wrote nothing, or `'unknown'`
 * when it wrote without saying which (an older CLI, or a breakdown of zeros
 * beside a non-zero total).
 */
export function writeTtlOf(usage: Record<string, unknown>): PromptCacheTtl | 'unknown' | null {
  const split = usage.cache_creation;
  const s = split && typeof split === 'object' ? (split as Record<string, unknown>) : undefined;
  const fiveMin = count(s?.ephemeral_5m_input_tokens);
  const oneHour = count(s?.ephemeral_1h_input_tokens);
  // 5m first, as the CLI's `EAt` does: with both, the 5-minute part expires first
  if (fiveMin > 0) return '5m';
  if (oneHour > 0) return '1h';
  return count(usage.cache_creation_input_tokens) > 0 ? 'unknown' : null;
}

/** Whether a response read or wrote the prompt cache at all. */
export function touchesCache(usage: Record<string, unknown>): boolean {
  return count(usage.cache_read_input_tokens) > 0 || writeTtlOf(usage) !== null;
}

/**
 * One conversation's cache clock. Lives exactly as long as the snapshot (and
 * the usage ledger) does, so a `/clear` or a rebind starts it blank.
 */
export class PromptCacheTracker {
  /** TTL of the newest write; undefined until one is seen */
  private ttl: PromptCacheTtl | 'unknown' | undefined;
  private atIso: string | undefined;
  private atMs = Number.NEGATIVE_INFINITY;
  private key: string | undefined;
  /** the newest touch had no usable timestamp */
  private unstamped = false;
  /** the newest touch is earlier than the one before it */
  private backwards = false;

  /**
   * One usage-bearing line of the MAIN conversation (the caller filters out
   * subagent files, sidechains and `<synthetic>` lines).
   */
  absorb(usage: Record<string, unknown>, key: string | undefined, timestamp: unknown): void {
    if (!touchesCache(usage)) return;
    const wrote = writeTtlOf(usage);
    if (wrote !== null) this.ttl = wrote;
    // a later copy of the response the clock already runs from: the first
    // copy's time stands (it is the closest to the request). Unless the first
    // copy had no time at all, in which case a later copy's is the best fact.
    if (key !== undefined && key === this.key && !this.unstamped) return;
    this.key = key;
    const ms = typeof timestamp === 'string' ? Date.parse(timestamp) : NaN;
    if (!Number.isFinite(ms)) {
      this.unstamped = true;
      return;
    }
    this.unstamped = false;
    // a clock that went backwards: say nothing until the next sane touch
    this.backwards = ms < this.atMs;
    this.atMs = ms;
    this.atIso = timestamp as string;
  }

  /** A compaction: the next request writes a new prefix whatever the clock says. */
  reset(): void {
    this.ttl = undefined;
    this.atIso = undefined;
    this.atMs = Number.NEGATIVE_INFINITY;
    this.key = undefined;
    this.unstamped = false;
    this.backwards = false;
  }

  /** The fact, or undefined when there is none worth showing. */
  current(): PromptCacheFact | undefined {
    if (this.unstamped || this.backwards || this.atIso === undefined) return undefined;
    if (this.ttl === undefined || this.ttl === 'unknown') return undefined;
    return { at: this.atIso, ttl: this.ttl };
  }
}
