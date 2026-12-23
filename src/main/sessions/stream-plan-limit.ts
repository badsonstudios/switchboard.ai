// What each session last said about the plan's usage limit (issue 1607).
//
// Claude Code sends `rate_limit_event` whenever its view of the plan's limits
// changes, including the moment requests start being refused, with the time
// the limiting window resets (`spike/findings/1607-rate-limit-event.md`). The
// translator turns it into a `plan-limit` event; this store keeps the last one
// per session so the card can say "usage limit reached · resets 3:40 PM", and
// so a scheduled continue (`continue-at-reset.ts`) can re-check before it sends.
//
// `stream-fast-mode.ts`'s shape (issue 1793): something only the CLI knows,
// announced unprompted on the stream, that nothing can ask for. Push on a
// CHANGE only, plus a pull for a card that mounts after the announcement (a
// reloaded window, a popout).
//
// The plan meter (E26, issue 1510) is the natural second reader: it can show
// `warning` and the window's name from the same store.
//
// IT DECIDES NOTHING. It keeps the CLI's word; whether that means "show the
// line" is `shared/plan-limit.ts`'s `limitReachedUntil`.
import { errorText } from '../../shared/error-text';
import type { PlanLimitReport } from '../../shared/plan-limit';
import { Logger } from '../log/logger';
import type { EngineEvent } from './engine-events';

export class StreamPlanLimit {
  private readonly bySession = new Map<string, PlanLimitReport>();
  private readonly listeners = new Set<(sessionId: string, report: PlanLimitReport) => void>();

  /** Optional so a test can construct one bare; the app always passes it. */
  constructor(private readonly log?: Logger) {}

  /** Told when a session's report CHANGES. Returns its own unsubscribe. */
  onChange(fn: (sessionId: string, report: PlanLimitReport) => void): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  /** Feed one engine event: the `plan-limit` report it carries. Ignores everything else. */
  ingest(sessionId: string, ev: EngineEvent): void {
    if (ev.type !== 'plan-limit') return;
    const report: PlanLimitReport = { state: ev.state };
    if (ev.resetsAt !== undefined) report.resetsAt = ev.resetsAt;
    if (ev.window !== undefined) report.window = ev.window;
    if (ev.used !== undefined) report.used = ev.used;
    const before = this.bySession.get(sessionId);
    if (before && sameReport(before, report)) return;
    this.bySession.set(sessionId, report);
    // the limit being reached is worth a line; the routine allowed/warning churn is not
    if (report.state === 'reached' || before?.state === 'reached') {
      this.log?.info('session reports the plan limit', {
        sessionId,
        state: report.state,
        resetsAt: report.resetsAt === undefined ? 'unknown' : new Date(report.resetsAt).toISOString(),
        window: report.window ?? 'unknown',
      });
    }
    for (const fn of this.listeners) {
      try {
        fn(sessionId, { ...report });
      } catch (err) {
        // a listener that throws must not cost the store its write
        this.log?.error('stream plan limit listener threw', { sessionId, error: errorText(err) });
      }
    }
  }

  /** What this session last reported, or `null` for "it has not said". */
  reportFor(sessionId: string): PlanLimitReport | null {
    const r = this.bySession.get(sessionId);
    return r ? { ...r } : null;
  }

  /** What every session last reported: the limit is the account's, so any of them may know best (issue 2147). */
  all(): PlanLimitReport[] {
    return [...this.bySession.values()].map((r) => ({ ...r }));
  }

  /**
   * The latest reset any session says the limit is reached until, if it is
   * still ahead of `now`; else `null`. The limit is the ACCOUNT's, so a later
   * report from another session is news for every session waiting on it.
   */
  reachedUntilAnywhere(now: number): number | null {
    let latest: number | null = null;
    for (const r of this.bySession.values()) {
      if (r.state !== 'reached' || r.resetsAt === undefined || r.resetsAt <= now) continue;
      if (latest === null || r.resetsAt > latest) latest = r.resetsAt;
    }
    return latest;
  }

  /** The session is gone; so is what it said. Silent, like `StreamFastMode`'s. */
  forgetSession(sessionId: string): void {
    this.bySession.delete(sessionId);
  }
}

function sameReport(a: PlanLimitReport, b: PlanLimitReport): boolean {
  return a.state === b.state && a.resetsAt === b.resetsAt && a.window === b.window && a.used === b.used;
}
