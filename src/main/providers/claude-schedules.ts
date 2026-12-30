// Claude's `CronCreate` and `CronDelete`, as neutral `schedule` events (issue 2377).
//
// READ, not measured: the tools' own zod schemas and code in the CLI 2.1.332 of the
// VS Code extension; the same strings are in 2.1.358. A create's result is
//   tool_use_result: {id, humanSchedule, recurring, durable?, nextFireAt?, maxAgeMs?}
// with `nextFireAt` in epoch ms and `maxAgeMs` 0 for "never ends". A delete's is
// {id}, which any tool could answer, so the CALL is read for it, as a stopped
// wake-up's is. A schedule that is refused has no such result.
//
// A one-time job goes when it fires, a recurring one after its last time, and
// neither is said by id. Both start a turn, and the `Stop` hook at the end of
// every turn lists what is still set (`session_crons`): `StreamSchedules.listed`.
//
// A subagent's are read too: they fire in this session, and end with its process.
import type { EngineEvent } from '../sessions/engine-events';

/** What a recurring job lasts when the CLI does not say: its own default. */
const RECURRING_MS = 7 * 24 * 60 * 60_000;
/** A job may fire some time after the time it named. */
const LATE_MS = 60 * 60_000;

function record(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : {};
}

export function schedules(m: Record<string, unknown>, now: number = Date.now()): EngineEvent[] {
  if (m.type === 'user') {
    const r = record(m.tool_use_result);
    if (typeof r.id !== 'string' || r.id === '' || typeof r.humanSchedule !== 'string' || typeof r.recurring !== 'boolean') return [];
    const until = ((): number | undefined => {
      if (!r.recurring) return typeof r.nextFireAt === 'number' ? r.nextFireAt + LATE_MS : undefined;
      if (r.maxAgeMs === 0) return undefined;
      return now + (typeof r.maxAgeMs === 'number' ? r.maxAgeMs : RECURRING_MS) + LATE_MS;
    })();
    return [
      {
        type: 'schedule',
        op: 'set',
        id: r.id,
        ...(until !== undefined && Number.isFinite(until) ? { until } : {}),
        ...(r.durable === true ? { durable: true as const } : {}),
      },
    ];
  }
  if (m.type !== 'assistant') return [];
  const content = record(m.message).content;
  if (!Array.isArray(content)) return [];
  return (content as unknown[]).map(record).flatMap((b): EngineEvent[] => {
    const id = record(b.input).id;
    return b.type === 'tool_use' && b.name === 'CronDelete' && typeof id === 'string' ? [{ type: 'schedule', op: 'gone', id }] : [];
  });
}

/**
 * The jobs in a `Stop` hook's `session_crons`; undefined when this CLI does not send
 * them, or names one in a way we cannot read. A list with a hole in it is not known: it
 * would take the schedules we do know away, and the session would sleep (issue 2432).
 */
export function sessionCronsOf(hook: Record<string, unknown>): string[] | undefined {
  if (!Array.isArray(hook.session_crons)) return undefined;
  const ids = (hook.session_crons as unknown[]).map((c) => record(c).id);
  return ids.every((id): id is string => typeof id === 'string' && id !== '') ? ids : undefined;
}
