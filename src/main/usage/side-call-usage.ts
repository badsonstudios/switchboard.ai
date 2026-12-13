// What switchboard spends on its own side calls (#1618), counted beside the
// sessions so the status bar's total includes it.
//
// A side call is not a session: it writes no transcript (`--no-session-
// persistence`), so the transcript ledger never sees it. It reports its own
// tokens instead (`OneShotResult.usage`), and this adds them up and hands the
// total over on the same `sessions:usage` channel under a reserved id that no
// live session can have. The window sums every entry into the workspace total
// and looks nothing else up by this id.
//
// Priced per call, by the provider that ran it, as it lands: one total can
// hold calls from different AIs, and each prices its own tokens (#1288). A
// call that could not be priced makes the whole total "no price" rather than
// a figure that leaves it out silently; the window counts that as a partial
// total, which is the truth.
//
// Not persisted, like every other figure in that total: a relaunch starts the
// count again. A window RELOAD is not a relaunch (#1880): main still holds the
// tally, and the new window asks for it (`current()`, over
// `sessions:sideCallUsage`) rather than waiting for the next side call.
//
// Two side calls feed it: the automatic idle note (#1618) and the AI task
// label (#758, counted since #1880).
import type { UsageReport, UsageTokens } from '../../shared/usage-report';

/** The reserved id. Not a live session id shape, so it cannot collide with one. */
export const SIDE_CALLS_USAGE_ID = 'switchboard:side-calls';

export class SideCallUsage {
  private readonly tokens: Required<UsageTokens> = { input: 0, output: 0, cacheRead: 0, cacheCreate: 0, thinking: 0 };
  private usd = 0;
  private unpriced = false;
  private model: string | undefined;
  private calls = 0;

  /** Add one call; answers the report to send. `estimateUsd` undefined = no price. */
  absorb(tokens: UsageTokens, model: string | undefined, estimateUsd: number | undefined): UsageReport {
    this.calls += 1;
    this.tokens.input += tokens.input;
    this.tokens.output += tokens.output;
    this.tokens.cacheRead += tokens.cacheRead;
    this.tokens.cacheCreate += tokens.cacheCreate;
    this.tokens.thinking += tokens.thinking ?? 0;
    if (estimateUsd === undefined) this.unpriced = true;
    else this.usd += estimateUsd;
    if (model) this.model = model;
    return this.report();
  }

  /**
   * What a freshly loaded window is handed (#1880): the report, or `null` when
   * no side call has been counted yet, so the window adds no entry at all
   * rather than a zero one.
   */
  current(): UsageReport | null {
    return this.calls === 0 ? null : this.report();
  }

  report(): UsageReport {
    return {
      sessionId: SIDE_CALLS_USAGE_ID,
      usage: { ...this.tokens },
      ...(this.model ? { model: this.model } : {}),
      ...(this.unpriced ? {} : { estimateUsd: this.usd }),
    };
  }
}
