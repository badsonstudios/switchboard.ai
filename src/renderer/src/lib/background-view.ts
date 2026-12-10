// The words for a session's background work (#1752): the tooltip on the
// "background" status word, and the lines of the background note.
//
// Pure, and keyed by i18n so the unit tests read the rules rather than a
// screen. Built from the CLI's own task descriptions: no AI call, no prompt.
import type { BackgroundTask } from '../../../shared/background-tasks';

type T = (key: string, vars?: Record<string, string | number>) => string;

/** How many tasks the tooltip and the note name before "+N more". */
export const BACKGROUND_SHOWN = 3;

/**
 * How long a task has been running, coarse on purpose: the note is read at a
 * glance, and a seconds counter would tick for nothing. "under a minute",
 * "12 min", "1 h 5 min".
 */
export function backgroundElapsed(t: T, startedAt: number, nowMs: number): string {
  const minutes = Math.max(0, Math.floor((nowMs - startedAt) / 60_000));
  if (minutes < 1) return t('backgroundNote.underAMinute');
  if (minutes < 60) return t('backgroundNote.minutes', { count: minutes });
  return t('backgroundNote.hours', { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
}

/**
 * The status word's tooltip: "Waiting on: <description>", one line per task,
 * "+N more" past `BACKGROUND_SHOWN`. Undefined for an empty list.
 */
export function backgroundTooltip(t: T, tasks: readonly BackgroundTask[]): string | undefined {
  if (tasks.length === 0) return undefined;
  const lines = tasks
    .slice(0, BACKGROUND_SHOWN)
    .map((task) => t('backgroundNote.waitingOn', { what: task.description }));
  const more = tasks.length - BACKGROUND_SHOWN;
  if (more > 0) lines.push(t('backgroundNote.more', { count: more }));
  return lines.join('\n');
}

/** One line of the note per task shown: what, and for how long. */
export interface BackgroundNoteLine {
  id: string;
  what: string;
  elapsed: string;
}

/** The note's lines, and how many tasks were left off them. */
export function backgroundNoteLines(
  t: T,
  tasks: readonly BackgroundTask[],
  nowMs: number
): { lines: BackgroundNoteLine[]; more: number } {
  return {
    lines: tasks.slice(0, BACKGROUND_SHOWN).map((task) => ({
      id: task.id,
      what: task.description,
      elapsed: backgroundElapsed(t, task.startedAt, nowMs),
    })),
    more: Math.max(0, tasks.length - BACKGROUND_SHOWN),
  };
}
