// Did a running session's last turn fail (issue 2430)? A PM whose worker sits idle
// is told so, because what it does next is not the same: a worker that hit an error
// has nothing to say and only has to be told to go on.
import type { TurnEndEvent } from './engine-events';

export class LastTurnFailed {
  private readonly failed = new Set<string>();

  /** `stopped`: somebody pressed Stop. That is not a failure, whatever the engine calls it. */
  turnEnded(liveId: string, ev: TurnEndEvent, stopped: boolean): void {
    if (ev.failed && !ev.refused && !stopped) this.failed.add(liveId);
    else this.failed.delete(liveId);
  }

  has(liveId: string): boolean {
    return this.failed.has(liveId);
  }

  ended(liveId: string): void {
    this.failed.delete(liveId);
  }
}
