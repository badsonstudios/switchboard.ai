// A `ScheduleWakeup` of Claude's, as a neutral `wakeup` event (issue 2200).
//
// `system:background_tasks_changed` never lists a pending wakeup and nothing
// else is sent while one is pending (`spike/findings/1752-background-tasks.md`).
// What does say it is the call's own result, measured on CLI 2.1.337
// (`spike/probes/1752/captures/wakeup.json`): a `user` frame with
//   tool_use_result: {scheduledFor: <epoch ms>, clampedDelaySeconds, wasClamped}
//
// THAT IT FIRED IS READ TOO, never worked out from the clock: in that capture
// it fired 42 seconds BEFORE `scheduledFor` (a `command_lifecycle` with
// `state: "started"` and a `wakeup_source`), and the turn it started was over
// long before the hour it had named.
//
// `stop: true` in the call (the tool's own description) ends the loop. Its
// result was not captured, so the CALL is what is read for it.
//
// Beside `toolRuns` and for its reason. Stateless. A subagent's frames are
// left out: what it schedules is not the session's own turn to come.
import type { EngineEvent } from '../sessions/engine-events';

function record(v: unknown): Record<string, unknown> {
  return v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : {};
}

export function wakeups(m: Record<string, unknown>): EngineEvent[] {
  if (m.parent_tool_use_id) return [];
  if (m.type === 'command_lifecycle') {
    // any source: when in doubt nothing is pending, and the session is shown
    return m.state === 'started' && m.wakeup_source ? [{ type: 'wakeup', at: null }] : [];
  }
  if (m.type === 'user') {
    const r = record(m.tool_use_result);
    // both fields: one word alone could be another tool's result one day
    if (typeof r.clampedDelaySeconds !== 'number') return [];
    return typeof r.scheduledFor === 'number' && Number.isFinite(r.scheduledFor)
      ? [{ type: 'wakeup', at: r.scheduledFor }]
      : [];
  }
  if (m.type !== 'assistant') return [];
  const content = record(m.message).content;
  if (!Array.isArray(content)) return [];
  const stops = (content as unknown[]).map(record).some(
    (b) => b.type === 'tool_use' && b.name === 'ScheduleWakeup' && record(b.input).stop === true
  );
  return stops ? [{ type: 'wakeup', at: null }] : [];
}
