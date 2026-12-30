// "Tell me when a busy session is going in circles" (#1668): the setting, its
// defaults, and the one payload a `looping` row of the feed carries. Shared because
// main holds the setting and runs the detector, and the window draws both.
//
// Dan, 2026-12-14: "One quiet Events item when a session hits the same failure
// many times; Peek and Stop only, it never stops anything by itself."

/** What Settings ▸ Notifications holds. */
export interface RepeatedFailureSettings {
  /** the switch: off means the detector counts nothing at all */
  on: boolean;
  /** how many identical failures in a row before the row is filed */
  times: number;
}

/** The counts the setting offers. Conservative on purpose: the smallest is 5. */
export const REPEATED_FAILURE_CHOICES: readonly number[] = [5, 8, 12, 20];

/** On, at 8 (the issue's own example, and the middle of the choices). */
export const REPEATED_FAILURE_DEFAULTS: RepeatedFailureSettings = { on: true, times: 8 };

/**
 * The window the failures must fall inside. Fixed, not a setting: one number
 * is enough to choose, and "8 times in 20 minutes" reads as a sentence.
 */
export const REPEATED_FAILURE_WINDOW_MINUTES = 20;

/** The longest error line a row quotes. The line is untrusted text. */
export const REPEATED_FAILURE_QUOTE_CAP = 160;

/**
 * Read a setting from anywhere (a saved file, an IPC payload): a ragged value
 * keeps what `base` holds, and a count that is not one of the choices snaps to
 * the nearest one, so the select can always show what is held.
 */
export function repeatedFailureSettingsOf(
  raw: unknown,
  base: RepeatedFailureSettings = REPEATED_FAILURE_DEFAULTS
): RepeatedFailureSettings {
  const r = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const on = typeof r.on === 'boolean' ? r.on : base.on;
  const t = r.times;
  const times = typeof t === 'number' && Number.isFinite(t) ? nearestChoice(t) : base.times;
  return { on, times };
}

function nearestChoice(n: number): number {
  let best = REPEATED_FAILURE_CHOICES[0];
  for (const c of REPEATED_FAILURE_CHOICES) if (Math.abs(c - n) < Math.abs(best - n)) best = c;
  return best;
}

/** What the notice on the session's card says, and where Peek goes. */
export interface LoopingDto {
  /** identical failures inside the window, so far */
  count: number;
  /** the window, in minutes ("in the last 20 minutes") */
  windowMinutes: number;
  /** the tool that keeps failing, as the CLI names it ("Bash") */
  tool: string;
  /** the repeated error line, as it last appeared: plain text, at most `REPEATED_FAILURE_QUOTE_CAP` */
  line: string;
  /** the Feed block of the LATEST failure: Peek's target */
  seq: number;
}
