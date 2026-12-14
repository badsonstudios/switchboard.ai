// Is fast mode serving this session? (issue 1793)
//
// Claude Code's `system:init` and every turn's `result` carry
// `fast_mode_state`: `on`, `cooldown` (on, paused after a rate limit) or
// `off`, computed from the session's live state each time. Read off the PATH
// CLI 2.1.337, not run: the values, where they ride and the greps are in
// `spike/findings/1793-fast-mode-state.md`.
//
// On a subscription, fast mode draws from usage credits. With many sessions
// open nothing on screen said which ones had it on. This store keeps what the
// CLI said, so the session footer can show a quiet badge.
//
// `stream-api-key.ts`'s shape (issue 1920), for the same kind of fact:
// something only the CLI knows, announced unprompted on the stream, that
// nothing can ask for. Push on a CHANGE only, plus a pull for a card that
// mounts after the announcement (a reloaded window, a popout).
//
// IT DECIDES NOTHING. It holds the CLI's own word, unknown values included;
// whether a word means "show the badge" is the renderer's call
// (`renderer/src/lib/fast-mode.ts`). A frame with no usable value never
// becomes an event, so whatever was known stands.
import { errorText } from '../../shared/error-text';
import { Logger } from '../log/logger';
import type { EngineEvent } from './engine-events';

export class StreamFastMode {
  private readonly bySession = new Map<string, string>();
  private readonly listeners = new Set<(sessionId: string, state: string) => void>();

  /** Optional so a test can construct one bare; the app always passes it. */
  constructor(private readonly log?: Logger) {}

  /** Told when a session's reported state CHANGES. Returns its own unsubscribe. */
  onChange(fn: (sessionId: string, state: string) => void): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  /** Feed one engine event: the `fast-mode` state it reports. Ignores everything else. */
  ingest(sessionId: string, ev: EngineEvent): void {
    if (ev.type !== 'fast-mode') return;
    const state = ev.state;
    // one IPC message per real change, not one per turn's init and result
    if (this.bySession.get(sessionId) === state) return;
    const before = this.bySession.get(sessionId) ?? null;
    this.bySession.set(sessionId, state);
    // the first `off` is the normal case and not worth a line
    if (!(before === null && state === 'off')) this.log?.info('session reports fast mode', { sessionId, state, before });
    for (const fn of this.listeners) {
      try {
        fn(sessionId, state);
      } catch (err) {
        // a listener that throws must not cost the store its write
        this.log?.error('stream fast mode listener threw', { sessionId, error: errorText(err) });
      }
    }
  }

  /** What this session last reported, or `null` for "it has not said". */
  stateFor(sessionId: string): string | null {
    return this.bySession.get(sessionId) ?? null;
  }

  /** The session is gone; so is what it said. Silent, like `StreamApiKey`'s. */
  forgetSession(sessionId: string): void {
    this.bySession.delete(sessionId);
  }
}
