// The AI's suggested next prompt, per session (#1635), off the neutral
// `prompt-suggestion` events (Claude's `prompt_suggestion`).
//
// `stream-background.ts`'s shape: something the engine announces unprompted,
// kept here and pushed to the window when it changes. The composer shows it
// as ghost text; anything else that wants "what Claude thinks you will say
// next" (a quick-phrases menu, one day) reads the same store.
//
// ONE PER SESSION, THE LATEST. The CLI sends at most one per turn, ~1.2 s
// after the turn's `result` (`spike/findings/1635-prompt-suggestions.md`).
//
// WHEN IT STOPS APPLYING — each of these clears it, and says so:
//  * a prompt is sent to the session, from anywhere (`promptSent`);
//  * the session goes busy: its status leaves `idle`/`done` (`statusChanged`) —
//    a turn the AI started by itself makes the old guess stale too;
//  * the user types in the box, accepts it, or dismisses it (`dismiss`, from
//    the window);
//  * the session's process exits (`forgetSession`). A restart is a new live
//    id, so the old session's guess can never show on the new one, and one
//    session's guess is never another's: everything is keyed by live id.
//  * the user switches suggestions off (`clearAll`); while off, new ones are
//    dropped on arrival (`enabled`).
//
// FAIL-OPEN: a listener that throws costs nothing but its own line in the log.
import { errorText } from '../../shared/error-text';
import type { SessionStatus } from '../../shared/sessions';
import { Logger } from '../log/logger';
import type { EngineEvent } from './engine-events';

/** The statuses a suggestion survives: the turn is over and nothing is asked. */
const RESTING: ReadonlySet<SessionStatus> = new Set<SessionStatus>(['idle', 'done']);

export class StreamSuggestions {
  private readonly bySession = new Map<string, string>();
  /** Sessions whose process has gone; a frame still draining must not land. */
  private readonly ended = new Set<string>();
  private readonly listeners = new Set<(sessionId: string, text: string | null) => void>();

  /** `enabled` is the workspace's switch, asked as each suggestion arrives. */
  constructor(
    private readonly log?: Logger,
    private readonly enabled: () => boolean = () => true
  ) {}

  /** Told when a session's suggestion appears, changes, or goes (`null`). */
  onChange(fn: (sessionId: string, text: string | null) => void): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  /** Feed one engine event. Ignores everything but `prompt-suggestion`. */
  ingest(sessionId: string, ev: EngineEvent): void {
    if (ev.type !== 'prompt-suggestion' || this.ended.has(sessionId)) return;
    if (!this.isEnabled()) return;
    if (this.bySession.get(sessionId) === ev.text) return;
    this.bySession.set(sessionId, ev.text);
    this.log?.info('prompt suggestion arrived', { sessionId, length: ev.text.length });
    this.emit(sessionId, ev.text);
  }

  /** A prompt went to the session: its guess was either used or overtaken. */
  promptSent(sessionId: string): void {
    this.clear(sessionId, 'prompt sent');
  }

  /** The session's status moved. Anything but resting clears it. */
  statusChanged(sessionId: string, to: SessionStatus): void {
    if (RESTING.has(to)) return;
    this.clear(sessionId, `status ${to}`);
  }

  /** The window says the user typed, accepted it, or dismissed it. */
  dismiss(sessionId: string): boolean {
    return this.clear(sessionId, 'dismissed in the window');
  }

  /** The user switched suggestions off: every session's goes now. */
  clearAll(): void {
    for (const sessionId of [...this.bySession.keys()]) this.clear(sessionId, 'switched off');
  }

  /** The session's process is gone, and its guess with it. */
  forgetSession(sessionId: string): void {
    this.ended.add(sessionId);
    this.clear(sessionId, 'session exited');
  }

  /** This session's suggestion now, or `null`. */
  suggestionFor(sessionId: string): string | null {
    return this.bySession.get(sessionId) ?? null;
  }

  private isEnabled(): boolean {
    try {
      return this.enabled() === true;
    } catch (err) {
      this.log?.error('prompt-suggestions switch threw: treated as off', { error: errorText(err) });
      return false;
    }
  }

  private clear(sessionId: string, why: string): boolean {
    if (!this.bySession.delete(sessionId)) return false;
    this.log?.debug('prompt suggestion cleared', { sessionId, why });
    this.emit(sessionId, null);
    return true;
  }

  private emit(sessionId: string, text: string | null): void {
    for (const fn of this.listeners) {
      try {
        fn(sessionId, text);
      } catch (err) {
        this.log?.error('prompt suggestion listener threw', { sessionId, error: errorText(err) });
      }
    }
  }
}
