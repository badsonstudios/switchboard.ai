// After a relaunch, the sessions of the projects that are NOT on screen start too
// (issue 2252).
//
// A restored card starts its session when it is first shown (`SessionCard`'s
// resume-on-focus effect). A project that is not on screen has no cards, only
// the record of where they were, so left to that rule its sessions would sit
// stopped until the user happened to go there. Hidden is not closed: the ones
// that would be in view in their own workspace are started from here, without a
// card, through the queue the cards on screen use (`start-queue`).
//
// ONE PLACE IN THE LINE PER CARD. A card that comes on screen while it waits
// here gives its place up and asks for itself. One main has asked for as well (a
// PM session's job, `wake-cards`) waits for that to be over and asks after it:
// `sessions:create` hands a session that is running to whoever asks second.
import { restoredStarts, type StartQueue } from './start-queue';

type Queue = Pick<StartQueue, 'hold' | 'request' | 'isHeld' | 'isWaiting' | 'subscribe'>;

export interface OffScreenStarts {
  /** Cards the workspace file had in the projects that are not on screen. */
  restored(cardIds: Iterable<string>): void;
  /**
   * What is off screen now. `inView`: the cards that would be in view in their
   * own workspace, and how each is started. `all`: those and the ones behind them.
   */
  update(inView: ReadonlyMap<string, () => Promise<unknown>>, all: ReadonlySet<string>): void;
  /** The grid is gone: nothing that still waits is started. */
  stop(): void;
}

export function createOffScreenStarts(queue: Queue = restoredStarts): OffScreenStarts {
  /** came back with the file, and neither started nor on screen since */
  const due = new Set<string>();
  /** in line because this asked, and how to take each out again */
  const asked = new Map<string, () => void>();

  return {
    restored(cardIds) {
      const ids = [...cardIds];
      for (const id of ids) due.add(id);
      queue.hold(ids);
    },

    update(inView, all) {
      for (const [id, cancel] of [...asked]) {
        if (inView.has(id)) continue;
        asked.delete(id);
        cancel();
      }
      // on screen now, or closed: from there on its card says when it starts
      for (const id of [...due]) if (!all.has(id)) due.delete(id);
      for (const [id, start] of inView) {
        if (asked.has(id) || !(due.has(id) || queue.isHeld(id)) || queue.isWaiting(id)) continue;
        due.delete(id);
        queue.hold([id]);
        let begun = false;
        const cancel = queue.request(id, () => {
          begun = true;
          asked.delete(id);
          return start();
        });
        if (!begun) asked.set(id, cancel);
      }
    },

    stop() {
      due.clear();
      for (const cancel of asked.values()) cancel();
      asked.clear();
    },
  };
}
