// How much of an AI's week is used, for the AIs that are not Claude (issue 2345).
//
// Claude says it on its own stream (`StreamPlanLimit`). An AI whose plan limits the app
// can read (`readsLimits`; Codex) gives its windows after a turn, in a `usage` event. A
// PM on such an AI pauses for that week as one on Claude does for Claude's.
//
// The limit is the ACCOUNT's, so the last word of any session on that AI counts for
// all of them. Kept in memory: after a restart it is not known until a session says it
// again, and not knowing never pauses anything.
import type { PlanLimitReport } from '../../shared/plan-limit';
import type { EngineEvent } from '../sessions/engine-events';

const WEEK_MINUTES = 7 * 24 * 60;

export class AiWeeks {
  private readonly byAi = new Map<string, PlanLimitReport>();

  /** True when what is known of this AI's week has changed. */
  ingest(ai: string, ev: EngineEvent): boolean {
    if (ev.type !== 'usage') return false;
    const week = ev.limits?.find((w) => w.windowMinutes === WEEK_MINUTES);
    const resetsAt = week?.resetsAt === undefined ? NaN : Date.parse(week.resetsAt);
    // without a reset time nobody could say when it is over
    if (!week || !Number.isFinite(week.usedPercent) || !Number.isFinite(resetsAt)) return false;
    const next: PlanLimitReport = {
      state: week.usedPercent >= 100 ? 'reached' : 'allowed',
      window: 'seven_day',
      used: week.usedPercent / 100,
      resetsAt,
    };
    const had = this.byAi.get(ai);
    if (had && had.used === next.used && had.resetsAt === next.resetsAt) return false;
    this.byAi.set(ai, next);
    return true;
  }

  /** What is known of this AI's week, as `weekOver` reads it. */
  of(ai: string): PlanLimitReport[] {
    const r = this.byAi.get(ai);
    return r ? [{ ...r }] : [];
  }
}
