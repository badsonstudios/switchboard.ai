// Two questions that were up together and both got a no are ONE refusal (issue
// 2344): the turn ends once, and whoever is told of it has to hear of both.
import { REFUSED_REASON_MAX, REFUSED_TEXT_MAX } from '../../../shared/started-sessions';
import type { Refusal } from '../../sessions/engine-events';

/** A question the app passed a no on to, and what it was about. */
export type SaidNo = Refusal & { what: string };

/** Of more than this many the rest is counted. */
const NAMED = 3;

export function bothNos(nos: readonly SaidNo[]): SaidNo | undefined {
  if (nos.length < 2) return nos[0];
  const reasons = [...new Set(nos.flatMap((n) => (n.reason ? [n.reason] : [])))];
  return {
    // one the user answered is the user's, whatever became of the other
    by: nos.some((n) => n.by === 'user') ? 'user' : 'nobody',
    what: joined([...new Set(nos.map((n) => n.what))], ' and ', REFUSED_TEXT_MAX),
    ...(reasons.length > 0 ? { reason: joined(reasons, ' / ', REFUSED_REASON_MAX) } : {}),
  };
}

/** Each gets its share of the room, so that a long one never pushes another out. */
function joined(all: readonly string[], by: string, max: number): string {
  const rest = all.length > NAMED ? `${by}${all.length - NAMED} more` : '';
  const parts = all.slice(0, NAMED);
  const room = max - rest.length - by.length * (parts.length - 1);
  const whole = parts.reduce((n, p) => n + p.length, 0) <= room;
  return parts.map((p) => (whole ? p : clip(p, Math.floor(room / parts.length)))).join(by) + rest;
}

function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  // what is quoted stays quoted
  const end = s.endsWith('"') ? '…"' : '…';
  return s.slice(0, max - end.length) + end;
}
