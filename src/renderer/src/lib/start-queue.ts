// Restored sessions start a few at a time (issue 2040).
//
// A card starts its session when it is first shown (`SessionCard`'s
// resume-on-focus effect). After a relaunch that is EVERY card the saved layout
// puts on screen, in the same tick: eight tiled cards meant eight `claude`
// processes, each with its MCP servers, launched together while the window was
// trying to draw its first frame (the responsiveness umbrella, issue 1013,
// item 7: "8 sessions together means 24 MCP servers launching at the same
// moment, which pushes slow servers past the MCP connect timeout").
//
// So the cards the layout restore brings back are HELD: each waits here for a
// slot, and at most `START_BATCH` of them are starting at once. Everything
// else starts the moment it asks, exactly as before:
//
//  * a card that was not in the restored layout (a new session, a card revealed
//    from the rail later) is not held at all;
//  * a card the user OPENS — the focused panel, a click on it, its "Start now"
//    button — is promoted past the queue and starts at once;
//  * a card another session is waiting on (`startId`) asks with `now`.
//
// WHEN A SLOT FREES. A stream session reports ready at spawn (the CLI says
// nothing until its first prompt — `session-manager`'s transport-ready note),
// so there is no "it has finished booting" signal to wait for. A slot is held
// from the start until main has answered it, plus `START_GAP_MS` for the
// process to get going, and never longer than `START_CAP_MS` whatever main
// does: a start that hangs must not hold the rest back (fail-open).
//
// Module state, one queue for the app: popout windows share this renderer's
// JS context, so a popped-out restored card waits in the same line.

/** how many held cards may be starting at once */
export const START_BATCH = 3;
/** a slot stays taken this long after main answers the start */
export const START_GAP_MS = 1_500;
/** ...and never longer than this from the start, answered or not */
export const START_CAP_MS = 15_000;

type Run = () => Promise<unknown>;

interface Waiter {
  cardId: string;
  run: Run;
}

export interface StartQueueOptions {
  batch?: number;
  gapMs?: number;
  capMs?: number;
  /** injectable for tests */
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export interface StartQueue {
  /** The restored layout's cards: each waits its turn when it asks to start. */
  hold(cardIds: Iterable<string>): void;
  /**
   * A card asks to start. `run` is called now, or when a slot frees; it must
   * return the start's promise. `now` skips the line (the card was opened).
   * Returns a cancel for a card that stops wanting to start while it waits
   * (hidden, unmounted); a no-op once `run` has been called.
   */
  request(cardId: string, run: Run, opts?: { now?: boolean }): () => void;
  /** The user opened this card: start it at once if it is waiting. */
  promote(cardId: string): void;
  /** Did the restored layout bring this card back, and has it not started yet nor got in line? */
  isHeld(cardId: string): boolean;
  /** Is this card waiting for a slot right now? */
  isWaiting(cardId: string): boolean;
  /** How many cards are waiting (for the probe and the log). */
  waitingCount(): number;
  /** a property, not a method: handed to `useSyncExternalStore` unbound */
  subscribe: (listener: () => void) => () => void;
}

export function createStartQueue(opts: StartQueueOptions = {}): StartQueue {
  const batch = Math.max(1, opts.batch ?? START_BATCH);
  const gapMs = opts.gapMs ?? START_GAP_MS;
  const capMs = opts.capMs ?? START_CAP_MS;
  const setTimer = opts.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));

  const held = new Set<string>();
  const waiting: Waiter[] = [];
  const listeners = new Set<() => void>();
  let inFlight = 0;

  const notify = (): void => {
    for (const l of [...listeners]) {
      try {
        l();
      } catch {
        /* a listener's failure is its own */
      }
    }
  };

  /** Run a held card's start in a slot. The slot frees once, whichever comes first. */
  const runInSlot = (w: Waiter): void => {
    inFlight += 1;
    let freed = false;
    const free = (): void => {
      if (freed) return;
      freed = true;
      clearTimer(cap);
      inFlight -= 1;
      pump();
    };
    const cap = setTimer(free, capMs);
    let started: Promise<unknown>;
    try {
      started = Promise.resolve(w.run());
    } catch {
      started = Promise.resolve();
    }
    // answered (or failed): the process is on its way; give it the gap
    void started.then(
      () => setTimer(free, gapMs),
      () => setTimer(free, gapMs)
    );
  };

  const pump = (): void => {
    let changed = false;
    while (inFlight < batch && waiting.length > 0) {
      const w = waiting.shift() as Waiter;
      changed = true;
      runInSlot(w);
    }
    if (changed) notify();
  };

  return {
    hold(cardIds) {
      for (const id of cardIds) held.add(id);
    },

    request(cardId, run, req) {
      if (!held.has(cardId)) {
        // not from the restored layout: starts as it always has
        void run();
        return () => undefined;
      }
      held.delete(cardId);
      const w: Waiter = { cardId, run };
      if (req?.now) {
        // opened: it starts now, and counts against the slots so the queue
        // behind it does not pile on top
        runInSlot(w);
        return () => undefined;
      }
      waiting.push(w);
      pump();
      if (waiting.includes(w)) notify();
      return () => {
        const i = waiting.indexOf(w);
        if (i < 0) return;
        waiting.splice(i, 1);
        // still a restored card that has not started: it waits again next time
        held.add(cardId);
        notify();
      };
    },

    promote(cardId) {
      const i = waiting.findIndex((w) => w.cardId === cardId);
      if (i < 0) {
        // not asked yet (a hidden tab): when it does ask, it goes straight in
        held.delete(cardId);
        return;
      }
      const [w] = waiting.splice(i, 1);
      runInSlot(w);
      notify();
    },

    isHeld(cardId) {
      return held.has(cardId);
    },

    isWaiting(cardId) {
      return waiting.some((w) => w.cardId === cardId);
    },

    waitingCount() {
      return waiting.length;
    },

    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/**
 * The session cards a saved dockview layout is about to bring back: every
 * `session-<cardId>` panel, grid and popout alike (dockview's `panels` record
 * holds them all). Anything unreadable is no cards, which holds nothing back.
 */
export function restoredSessionCardIds(layout: unknown): string[] {
  const panels = (layout as { panels?: unknown } | null | undefined)?.panels;
  if (!panels || typeof panels !== 'object') return [];
  const ids: string[] = [];
  for (const panelId of Object.keys(panels)) {
    const m = /^session-(.+)$/.exec(panelId);
    if (m) ids.push(m[1]);
  }
  return ids;
}

/**
 * The gap a test build was launched with (`SWITCHBOARD_RESTORE_START_GAP_MS`,
 * never passed when packaged): the e2e stretches it so a waiting card holds
 * still long enough to be clicked. Absent everywhere else.
 */
function seamGapMs(): number | undefined {
  if (typeof window === 'undefined') return undefined;
  const bridge = (window as { switchboard?: { restoreStartGapMs?: unknown } }).switchboard;
  const ms = bridge?.restoreStartGapMs;
  return typeof ms === 'number' && ms > 0 ? ms : undefined;
}

/** The app's one queue: armed by the layout restore, asked by every card. */
export const restoredStarts: StartQueue = createStartQueue({ gapMs: seamGapMs() });
