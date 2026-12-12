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
import { errorText } from '../../shared/error-text';
import type { ControlVerdict } from '../../shared/control';
import type { RemoteControlView } from '../../shared/remote-control';
import type { Logger } from '../log/logger';

export interface RemoteControlAutoDeps {
  /** the setting, read at the moment it matters */
  wanted: () => boolean;
  /** does this live session's AI have Remote Control at all? */
  supports: (sessionId: string) => boolean;
  /** what to list the session under: its name in the Sessions list */
  nameOf: (sessionId: string) => string;
  /** is it already on, or being turned on? (the click may have got there first) */
  isOn: (sessionId: string) => boolean;
  /** the click's own door: `StreamRemoteControl.set` with the session's control */
  turnOn: (sessionId: string, name: string) => Promise<RemoteControlView | ControlVerdict | null | void>;
  log?: Logger;
}

export class RemoteControlAuto {
  constructor(private readonly deps: RemoteControlAutoDeps) {}

  /** A live session has just started (new, resumed or restarted): its one attempt. */
  started(sessionId: string): void {
    this.attempt(sessionId);
  }

  /**
   * The setting was just switched ON: the sessions already open get it too.
   * One a person turned off by hand earlier is turned on again; they have
   * just asked for "every".
   */
  switchedOn(liveSessionIds: readonly string[]): void {
    for (const id of liveSessionIds) this.attempt(id);
  }

  private attempt(sessionId: string): void {
    try {
      if (this.deps.wanted() !== true) return;
      if (!this.deps.supports(sessionId) || this.deps.isOn(sessionId)) return;
      const name = this.deps.nameOf(sessionId);
      // no name in the log: it is a file people attach to bug reports
      this.deps.log?.info('remote control turned on by the setting', { sessionId });
      void Promise.resolve(this.deps.turnOn(sessionId, name)).catch((err) => {
        this.deps.log?.warn('remote control by the setting failed', { sessionId, error: errorText(err) });
      });
    } catch (err) {
      this.deps.log?.warn('remote control by the setting failed', { sessionId, error: errorText(err) });
    }
  }
}
