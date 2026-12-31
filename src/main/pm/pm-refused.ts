// What becomes of a PM whose turn ended because of a no (issue 2345). `WorkerRefusals`
// (issue 2430) says why some AIs end their turn there and what a worker session is told;
// this is the same for the PM itself, which nobody started and whose user is right there.
//
//  * The first no: it is told so, and to go on with the rest of its work.
//  * The next one IN A ROW: nothing. The user has said no twice and is the one to say
//    what now. A turn that ended by itself begins the count again.
//
// Nothing is sent after a Stop, or while another message is on its way in. IN MEMORY
// ONLY: after a restart a PM with work open is told where everything stands anyway.
import { errorText } from '../../shared/error-text';
import type { Logger } from '../log/logger';
import type { TurnEndEvent } from '../sessions/engine-events';
import { refusedNo } from '../sessions/worker-refusals';

type Refused = NonNullable<TurnEndEvent['refused']>;

export interface PmRefusedDeps {
  /** is this live session a PM's? */
  isPm(liveId: string): boolean;
  /** something of the app's is on its way to it */
  hasComing(liveId: string): boolean;
  wasStopped(liveId: string): boolean;
  /** its work is paused or stopped */
  onHold?(liveId: string): boolean;
  submit(liveId: string, text: string): boolean;
  log: Pick<Logger, 'warn' | 'info'>;
}

export const pmRefusedWords = (r: Pick<Refused, 'what' | 'by' | 'reason'>, onHold = false): string =>
  `[switchboard: ${refusedNo(r)} ${
    onHold ? 'Your work is paused, so start nothing new. Finish your answer without it' : 'Go on with the rest of your work without it'
  }, and tell the user what is left undone because of it. Do not try to get the same thing done another way.]`;

export class PmRefused {
  /** by live session: how many in a row, and the one it is still to be told of */
  private readonly nos = new Map<string, { n: number; owed?: Refused }>();

  constructor(private readonly deps: PmRefusedDeps) {}

  /** Will the app answer this one itself, right away? Changes nothing. */
  takes(liveId: string, refused: Refused): boolean {
    return !refused.next && !this.nos.has(liveId) && this.free(liveId);
  }

  turnEnded(liveId: string, ev: TurnEndEvent): void {
    if (!ev.refused) {
      if (!ev.failed && !this.deps.wasStopped(liveId)) this.nos.delete(liveId);
      return;
    }
    if (!this.isPm(liveId)) return;
    const n = (this.nos.get(liveId)?.n ?? 0) + 1;
    this.nos.set(liveId, { n, ...(n === 1 && !ev.refused.next ? { owed: ev.refused } : {}) });
    this.deps.log.info('a PM was refused something, which ended its turn', { sessionId: liveId, by: ev.refused.by, inARow: n });
  }

  /** Tell it what `turnEnded` noted. False when nothing went in. */
  send(liveId: string): boolean {
    const no = this.nos.get(liveId);
    if (!no?.owed || !this.free(liveId)) return false;
    const { owed } = no;
    this.nos.set(liveId, { n: no.n });
    try {
      return this.deps.submit(liveId, pmRefusedWords(owed, this.deps.onHold?.(liveId) === true));
    } catch (err) {
      this.deps.log.warn('telling a PM of a refusal threw', { sessionId: liveId, error: errorText(err) });
      return false;
    }
  }

  ended(liveId: string): void {
    this.nos.delete(liveId);
  }

  private free(liveId: string): boolean {
    try {
      return this.isPm(liveId) && !this.deps.hasComing(liveId);
    } catch (err) {
      this.deps.log.warn('a refused PM could not be looked at', { sessionId: liveId, error: errorText(err) });
      return false;
    }
  }

  private isPm(liveId: string): boolean {
    try {
      return this.deps.isPm(liveId);
    } catch {
      return false;
    }
  }
}
