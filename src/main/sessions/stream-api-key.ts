// Which credential is this session billing? (issue 1920)
//
// Claude Code's `system:init` says where the credential for its API requests
// came from: `none` on the user's Claude login (the subscription), or the
// source of an API key (`ANTHROPIC_API_KEY`, `apiKeyHelper`, `/login managed
// key`). Read off the PATH CLI 2.1.337, not run: the values, what each means
// and the greps are in `spike/findings/1920-api-key-source.md`.
//
// A stray `ANTHROPIC_API_KEY` in a shell profile quietly moves a session from
// the subscription onto per-token billing, and nothing on screen said so. This
// store keeps what the CLI said, so the session footer can show a quiet badge.
//
// `stream-mode.ts`'s shape, for the same kind of fact: something only the CLI
// knows, announced unprompted on the stream (on every turn's init), that
// nothing can ask for. Push on a CHANGE only, plus a pull for a card that
// mounts after the announcement (a reloaded window, a popout).
//
// IT DECIDES NOTHING. It holds the CLI's own word, unknown values included;
// whether a word means "show the badge" is the renderer's call
// (`renderer/src/lib/api-key-billing.ts`). An init with no usable value never
// becomes an event, so whatever was known stands: the CLI's silence is not
// "back on the subscription".
import { errorText } from '../../shared/error-text';
import { Logger } from '../log/logger';
import type { EngineEvent } from './engine-events';

export class StreamApiKey {
  private readonly bySession = new Map<string, string>();
  private readonly listeners = new Set<(sessionId: string, source: string) => void>();

  /** Optional so a test can construct one bare; the app always passes it. */
  constructor(private readonly log?: Logger) {}

  /** Told when a session's reported source CHANGES. Returns its own unsubscribe. */
  onChange(fn: (sessionId: string, source: string) => void): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  /** Feed one engine event: the `api-key` source it reports. Ignores everything else. */
  ingest(sessionId: string, ev: EngineEvent): void {
    if (ev.type !== 'api-key') return;
    const source = ev.source;
    // one IPC message per real change, not one per turn's init
    if (this.bySession.get(sessionId) === source) return;
    this.bySession.set(sessionId, source);
    // the source's NAME only, never a key: the CLI does not send one here
    if (source !== 'none') this.log?.info('session reports an API key source', { sessionId, source });
    for (const fn of this.listeners) {
      try {
        fn(sessionId, source);
      } catch (err) {
        // a listener that throws must not cost the store its write
        this.log?.error('stream api key listener threw', { sessionId, error: errorText(err) });
      }
    }
  }

  /** What this session last reported, or `null` for "it has not said". */
  sourceFor(sessionId: string): string | null {
    return this.bySession.get(sessionId) ?? null;
  }

  /** The session is gone; so is what it said. Silent, like `StreamMode`'s. */
  forgetSession(sessionId: string): void {
    this.bySession.delete(sessionId);
  }
}
