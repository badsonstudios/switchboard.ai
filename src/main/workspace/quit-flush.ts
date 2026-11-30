// The last workspace save before the app goes away, and the log line that says
// what it held (#1664).
//
// A session that comes back on an OLDER conversation after a restart has two
// possible stories, and the log could tell neither: the card was bound to the
// newer conversation and the binding never reached the disk, or it reached the
// disk and the next start did not resume it. This line answers the first half
// for every card: which conversation it was bound to as the app quit, and
// whether that save landed. The second half is `session started for card`
// (`sessions/ipc.ts`), which says which conversation the next start resumed
// and which newer ones it passed over.
//
// Fail-open: a quit must never stall or throw on its own bookkeeping (P6).
import { errorText } from '../../shared/error-text';

/** The moment of the quit this flush ran at. */
export type QuitStage =
  /** the main window closing: every ordinary quit passes here first */
  | 'window-close'
  /** the app's final `quit`, after the sessions were shut down */
  | 'app-quit'
  /** Windows ending the session (shutdown, restart, sign-out): no `close` follows */
  | 'session-end';

/** The parts of `WorkspaceStore` this reads. */
export interface QuitFlushStore {
  save(): boolean;
  listSessions(): ReadonlyArray<{ id: string; nativeSessionId?: string }>;
}

export interface QuitFlushLog {
  info(msg: string, fields?: Record<string, unknown>): void;
  warn(msg: string, fields?: Record<string, unknown>): void;
}

/** Save now, and log every card's bound conversation and whether the save landed. */
export function flushAtQuit(store: QuitFlushStore, log: QuitFlushLog, stage: QuitStage): boolean {
  let saved = false;
  let error: string | undefined;
  try {
    saved = store.save();
  } catch (err) {
    error = errorText(err);
  }
  let cards: { card: string; conversation: string | null }[] = [];
  try {
    cards = store.listSessions().map((s) => ({ card: s.id, conversation: s.nativeSessionId ?? null }));
  } catch {
    // the list is for the reader; the save above is what mattered
  }
  try {
    if (saved) log.info('workspace saved at quit', { stage, cards });
    else log.warn('workspace NOT saved at quit', { stage, cards, ...(error ? { error } : {}) });
  } catch {
    // a log that cannot be written must not take the quit down with it
  }
  return saved;
}
