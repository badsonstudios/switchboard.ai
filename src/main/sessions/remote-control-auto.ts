// Remote Control on for every session, without a click (#1847).
//
// Dan, 2026-12-12: another tool of his (Claude Duet) can only talk to Claude
// Code sessions that have Remote Control on, and #1782 made that a switch per
// session that is forgotten at every restart. So there is now ONE setting,
// "Turn Remote Control on for every Claude session", on by default, and this
// is the whole of what it does.
//
// THIS REVERSES A LINE #1782 DREW ("switchboard never turns it on by itself"),
// on the owner's say-so, and narrowly:
//   * It is still only the APP that turns it on, from main, for the user's own
//     setting. Nothing on the session bus or the MCP server reaches this.
//   * It goes through `StreamRemoteControl.set`, the same door the click uses,
//     so the badge, the "connecting" state, the reason on a refusal and every
//     rule in that file hold unchanged. The badge still shows wherever the
//     session is, for as long as it might be reachable.
//
// WHEN: once per live session, the moment it has started. MEASURED on the
// PATH CLI 2.1.337 (`spike/findings/1847-remote-control-at-start.md`):
// `remote_control` written straight after the spawn, with no `initialize`
// before it and no wait, is answered `success` like any other. It cannot wait
// for an engine event instead: the CLI says nothing between the spawn and the
// first prompt, and a session nobody has typed in yet is exactly the one
// another tool needs to reach.
//
// ONCE means once: a person who turns one session off by hand is not
// overruled later. A restart is a new live session and starts again, which is
// the point of the setting.
//
// ONLY WHERE IT EXISTS: a session whose AI declares no `remoteControl` control
// (another AI, a terminal session) is left alone and gets no notice about it.
//
// FAIL-OPEN: a refusal (signed out, an organisation's policy, no network) is
// the store's ordinary "could not be turned on" notice on that session, and
// the session carries on. Nothing here can throw into the event stream.
//
// ONE MORE TRY, at the end of that session's next turn. The app is often
// started before the network is up (a laptop waking), and then every session
// is refused at once; without this they would stay unreachable until each was
// restarted. One retry, not a loop: a refusal that is a policy or a signed-out
// account answers the same the second time, and then it is left alone.
import { errorText } from '../../shared/error-text';
import type { RemoteControlView } from '../../shared/remote-control';
import type { Logger } from '../log/logger';
import type { EngineEvent } from './engine-events';

export interface RemoteControlAutoDeps {
  /** the setting, read at the moment it matters */
  wanted: () => boolean;
  /** does this live session's AI have Remote Control at all? */
  supports: (sessionId: string) => boolean;
  /** what to list the session under: its own name, or a PM's and its worker sessions' (issue 2251) */
  nameOf: (sessionId: string) => string;
  /** is it already on, or being turned on? (the click may have got there first) */
  isOn: (sessionId: string) => boolean;
  /**
   * The click's own door: `StreamRemoteControl.set` with the session's
   * control. Resolves the view it ended at (`state: null` = it did not take).
   */
  turnOn: (sessionId: string, name: string) => Promise<RemoteControlView | null | undefined>;
  log?: Logger;
}

export class RemoteControlAuto {
  /** sessions whose attempt did not take, owed one more at their next turn's end */
  private readonly retry = new Set<string>();

  constructor(private readonly deps: RemoteControlAutoDeps) {}

  /**
   * A live session has just started (new, resumed or restarted): its attempt.
   * `name`: what to list it under when `nameOf` cannot know yet (issue 2251).
   */
  started(sessionId: string, name?: string): void {
    this.attempt(sessionId, true, name);
  }

  /** Fed every engine event: the end of a turn is when a failed attempt is retried, once. */
  ingest(sessionId: string, ev: EngineEvent): void {
    if (ev.type !== 'turn-end' || !this.retry.delete(sessionId)) return;
    this.attempt(sessionId, false);
  }

  /** The session's process ended: nothing is owed to it. */
  forget(sessionId: string): void {
    this.retry.delete(sessionId);
  }

  /**
   * The setting was just switched ON: the sessions already open get it too.
   * One a person turned off by hand earlier is turned on again; they have
   * just asked for "every".
   */
  switchedOn(liveSessionIds: readonly string[]): void {
    for (const id of liveSessionIds) this.attempt(id, true);
  }

  private attempt(sessionId: string, mayRetry: boolean, as?: string): void {
    try {
      this.retry.delete(sessionId);
      if (this.deps.wanted() !== true) return;
      if (!this.deps.supports(sessionId) || this.deps.isOn(sessionId)) return;
      const name = as ?? this.deps.nameOf(sessionId);
      // no name in the log: it is a file people attach to bug reports
      this.deps.log?.info('asking for remote control, by the setting', { sessionId, retry: String(!mayRetry) });
      void Promise.resolve(this.deps.turnOn(sessionId, name))
        .then((view) => {
          // it did not take (the store has put its notice up): once more, later
          if (mayRetry && view && view.state === null) this.retry.add(sessionId);
        })
        .catch((err) => {
          this.deps.log?.warn('remote control by the setting failed', { sessionId, error: errorText(err) });
        });
    } catch (err) {
      this.deps.log?.warn('remote control by the setting failed', { sessionId, error: errorText(err) });
    }
  }
}
