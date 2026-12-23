// The plan's usage limit, as the AI reports it, and a session's scheduled
// "continue when it resets" (issue 1607).
//
// WHAT THE AI SAYS. Claude Code sends `rate_limit_event` on its stream
// whenever its view of the plan's limits changes, including the moment
// requests start being refused. Read off the PATH CLI 2.1.337, not run:
// `spike/findings/1607-rate-limit-event.md`. Main turns it into a
// `PlanLimitReport` in the host's words; nothing here is Claude-specific.
//
// THE PLAN METER (E26, issue 1510) is the natural second reader: it can show
// `warning` and the window's name. This ticket only acts on `reached`.
//
// Shared because both sides read it: main keeps it, the card draws it.

/**
 * Whether the AI's requests are being served.
 *
 * - `allowed`: yes.
 * - `warning`: yes, but the plan is past a warning threshold.
 * - `reached`: no — the limit is reached and requests are refused until
 *   `resetsAt`. (Claude's top-level `rejected`; a single window marked
 *   rejected does not mean requests are refused, so only the top level is read.)
 */
export type PlanLimitState = 'allowed' | 'warning' | 'reached';

export interface PlanLimitReport {
  state: PlanLimitState;
  /** When the limiting window resets, epoch MILLISECONDS. Absent when the AI did not say. */
  resetsAt?: number;
  /**
   * The AI's own name for the limiting window (Claude: `seven_day`,
   * `five_hour`, …). Optional, and never assumed: a plan may have no
   * five-hour window at all.
   */
  window?: string;
  /**
   * How much of that window is used, 0 to 1 (over 1 when past it). Absent when
   * the AI did not say, which is usual while there is plenty left.
   */
  used?: number;
}

/** The longest window name kept. The CLI's own names are well under it. */
export const PLAN_LIMIT_WINDOW_MAX = 40;

/**
 * The reset this report says the session is waiting for: the time, when the
 * limit is reached and the reset is still ahead of `now`; otherwise `null`.
 *
 * A reset in the past means the limit has (by the AI's last word) lifted, so
 * the card stops saying it is reached even though no new report has come: the
 * AI only reports again when it next makes a request.
 */
export function limitReachedUntil(report: PlanLimitReport | null | undefined, now: number): number | null {
  if (!report || report.state !== 'reached') return null;
  const r = report.resetsAt;
  return typeof r === 'number' && Number.isFinite(r) && r > now ? r : null;
}

/**
 * A continue the user scheduled on one session (issue 1607). In memory only:
 * an app quit cancels it.
 */
export interface PendingContinue {
  sessionId: string;
  /** the user's own words, exactly as they typed them */
  text: string;
  /** the reset it is waiting for, epoch ms */
  resetsAt: number;
  /** when it will be sent, epoch ms (a short margin after `resetsAt`) */
  fireAt: number;
}

/**
 * Why a pending continue ended without being sent. `sent` is the one way it
 * ends WITH a send.
 */
export type ContinueEnd =
  | 'sent'
  | 'cancelled' // the user pressed Cancel
  | 'prompt-sent' // the user (or anything else) sent the session a prompt first
  | 'session-ended' // the session exited, crashed or was closed
  | 'not-sent'; // the session would not take the prompt at fire time

/** What a push about one session's pending continue says. `pending: null` = none. */
export interface ContinueChange {
  sessionId: string;
  pending: PendingContinue | null;
  /** how the previous one ended, when one did */
  ended?: ContinueEnd;
}

/**
 * The longest continue text accepted. It is a nudge, not a document; the
 * composer is the place for a long prompt.
 */
export const CONTINUE_TEXT_MAX = 2000;

/**
 * How long after the reset the continue is sent. The CLI's own waiter also
 * adds a little after the reset; sending on the exact second risks arriving
 * before the server has rolled the window over.
 */
export const CONTINUE_MARGIN_MS = 30_000;
