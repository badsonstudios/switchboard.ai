// The schedules a session has set itself (Claude's `CronCreate`), as its card keeps
// them (issue 2377). They end with the process, and Claude Code sets them again when
// it resumes the conversation, without a word on the stream: so a card remembers them.

export interface SessionSchedule {
  id: string;
  /** epoch ms: over by then, also when nothing says so */
  until?: number;
  /** kept in the project's own file, which the list at the end of a turn leaves out */
  durable?: true;
  /** we know it only from the list at the end of a turn: `until` is a guess, and each list renews it */
  listed?: true;
}

/** More than Claude Code allows at once (50). */
const MAX = 100;

/** A value read back from disk; ragged entries are dropped, none at all is undefined. */
export function sessionSchedulesOf(raw: unknown): SessionSchedule[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: SessionSchedule[] = [];
  for (const one of raw as unknown[]) {
    if (!one || typeof one !== 'object') continue;
    const r = one as Record<string, unknown>;
    if (typeof r.id !== 'string' || r.id === '' || r.id.length > 100) continue;
    out.push({
      id: r.id,
      ...(typeof r.until === 'number' && Number.isFinite(r.until) ? { until: r.until } : {}),
      ...(r.durable === true ? { durable: true as const } : {}),
      ...(r.listed === true ? { listed: true as const } : {}),
    });
  }
  return out.length > 0 ? out.slice(0, MAX) : undefined;
}
