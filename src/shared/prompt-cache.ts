// The prompt-cache fact main reads from a transcript and the card counts down
// from (#1613). The rule that produces it is in
// `main/transcripts/prompt-cache.ts`; this is only its shape, shared by both
// sides of the IPC.

export type PromptCacheTtl = '5m' | '1h';

/** When the prompt cache was last touched, and for how long that keeps it. */
export interface PromptCacheFact {
  /** ISO timestamp of the cache-touching response the clock runs from */
  at: string;
  ttl: PromptCacheTtl;
}

/** The two lifetimes, as the CLI holds them (2.1.337: 300000 and 3600000). */
export const PROMPT_CACHE_TTL_MS: Record<PromptCacheTtl, number> = {
  '5m': 300_000,
  '1h': 3_600_000,
};

/** A fact from across the IPC, checked, or undefined. */
export function promptCacheFactOf(raw: unknown): PromptCacheFact | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.at !== 'string' || !Number.isFinite(Date.parse(r.at))) return undefined;
  if (r.ttl !== '5m' && r.ttl !== '1h') return undefined;
  return { at: r.at, ttl: r.ttl };
}
