// The card's usage-limit line and its "Continue when it resets" (issue 1607),
// the parts that are not React: when to show it, and how to say the time.
//
// WHAT IT SHOWS. Only what the AI said: the limit is reached, and when it
// resets. No report, a report it cannot read, or a reset already past →
// nothing, and the card behaves as it always did (P6). The plan's weekly limit
// can reset days away, so a reset that is not today says the day too.
import i18next from 'i18next';
import { limitReachedUntil, type PendingContinue, type PlanLimitReport } from '../../../shared/plan-limit';

/** Is this value a report main could have sent? Anything else reads as "nothing said". */
export function asPlanLimitReport(raw: unknown): PlanLimitReport | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.state !== 'allowed' && r.state !== 'warning' && r.state !== 'reached') return null;
  const out: PlanLimitReport = { state: r.state };
  if (typeof r.resetsAt === 'number' && Number.isFinite(r.resetsAt)) out.resetsAt = r.resetsAt;
  if (typeof r.window === 'string') out.window = r.window;
  if (typeof r.used === 'number' && Number.isFinite(r.used) && r.used >= 0) out.used = r.used;
  return out;
}

/** Is this value a pending continue main could have sent? */
export function asPendingContinue(raw: unknown): PendingContinue | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  if (typeof p.sessionId !== 'string' || typeof p.text !== 'string') return null;
  if (typeof p.resetsAt !== 'number' || !Number.isFinite(p.resetsAt)) return null;
  if (typeof p.fireAt !== 'number' || !Number.isFinite(p.fireAt)) return null;
  return { sessionId: p.sessionId, text: p.text, resetsAt: p.resetsAt, fireAt: p.fireAt };
}

export { limitReachedUntil };

/**
 * When a reset happens, at the precision that helps: a clock time today, a
 * day and a time otherwise. In the APP's language, falling back to the
 * platform's for a tag `Intl` will not take (the pseudo-locale).
 */
export function resetWhen(atMs: number, nowMs: number): string {
  const d = new Date(atMs);
  const now = new Date(nowMs);
  const sameDay =
    d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  const opts: Intl.DateTimeFormatOptions = sameDay
    ? { hour: 'numeric', minute: '2-digit' }
    : { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' };
  try {
    return d.toLocaleString(i18next.language || undefined, opts);
  } catch {
    return d.toLocaleString(undefined, opts);
  }
}

/** The longest stretch of the user's text the pending line quotes before cutting it. */
export const PENDING_QUOTE_MAX = 60;

/** The user's text as the pending line quotes it: one line, cut with an ellipsis. */
export function quoteForLine(text: string): string {
  const one = text.replace(/\s+/g, ' ').trim();
  return one.length > PENDING_QUOTE_MAX ? `${one.slice(0, PENDING_QUOTE_MAX - 1)}…` : one;
}
