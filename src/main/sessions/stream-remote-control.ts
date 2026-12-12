// Which sessions have Remote Control on (#1782), and why the last attempt
// failed — the one place that knows.
//
// `stream-background.ts`'s shape: one record per LIVE session, a listener the
// session IPC turns into a per-card push, and a pull for a window that loads
// late. What is different is who moves it. Background work is only ever
// announced by the engine; Remote Control is switched through `set`, by the
// person at the keyboard (the window's own IPC) or by the app's own setting as
// a session starts (#1847, `remote-control-auto.ts`), and by nothing else; the
// engine's
// own `bridge_state` frames only ever make the badge MORE visible than the
// answers alone would, or take it away when the engine says the link is gone.
//
// THE RULES, and the measurement or decision behind each
// (`spike/findings/1782-remote-control.md`):
//
//  * ON is the engine's answer, not the click. Between the two the badge says
//    "connecting", so a session is never drawn as reachable before it is,
//    and a refusal never flickers "on".
//  * OFF on a successful turn-off. The CLI sends no frame when it turns off
//    (measured), so the answer is the only signal.
//  * A FAILED turn-off leaves it ON, with the reason. Nobody knows whether the
//    session is still reachable, and the badge is the one thing that must not
//    go away while it might be. (The VS Code extension treats a failed
//    turn-off as off; that is the right call for an editor's toggle, and the
//    wrong one for the badge this app promises is visible while it is on.)
//  * A `bridge_state` `failed` with a `failure_kind` other than `terminal`
//    is RECONNECTING, not off: 2.1.337 keeps the link on such a failure and
//    rejoins (read off its code), so the session may still be reachable and
//    the badge stays. A `terminal` failure, one naming no kind, or
//    `policy_disabled`, for the current link, takes it OFF with the CLI's
//    `detail` (the extension's rule, epoch and all).
//  * A `bridge_state` `connected` (or `ready`) puts the badge back, whatever
//    the answers said: the CLI's own word that the link is up wins over a
//    turn-on that timed out on our side, a drop it recovered from, or a
//    turn-on overtaken by a turn-off it then outlived. The one exception is
//    a frame about the link the user's own turn-off already ended (same or
//    older epoch). Showing the badge when it might not be needed is the safe
//    way to be wrong; hiding it while the session is reachable is not.
//  * The session's process ending takes it OFF, and the CLI ends the remote
//    session with it (`keep_session_on_exit` is never sent). Nothing is kept
//    across a restart: a new process is a new live id, starting with nothing.
//  * A later click supersedes an earlier one still in flight: its answer is
//    ignored for the badge, so the last thing the user asked for is what shows.
//
// FAIL-OPEN: a listener that throws costs only its own log line.
import { errorText } from '../../shared/error-text';
import type { ControlVerdict } from '../../shared/control';
import type { RemoteControlError, RemoteControlView } from '../../shared/remote-control';
import type { Logger } from '../log/logger';
import type { EngineEvent } from './engine-events';

/** What a turn-on or turn-off runs: the session's own `remoteControl` control. */
export type RemoteControlRun = (enabled: boolean, name: string) => Promise<ControlVerdict>;

interface Entry {
  view: RemoteControlView;
  /** which link `bridge_state` frames are about, from the turn-on answer */
  epoch?: number;
  /** bumped per `set`, so a superseded answer is recognised */
  generation: number;
  /** the name it was last turned on under: what a revived badge says */
  name?: string;
  /** the last link the engine gave, for the epoch it gave it with */
  link?: string;
  /** what the person last asked for: on (true) or off (false) */
  wanted?: boolean;
}

/** The engine's words for "the link is gone" (`bridge_state.state`). */
const DROPPED = new Set(['failed', 'policy_disabled']);
/** The engine's words for "the link is up" (`bridge_state.state`). */
const UP = new Set(['ready', 'connected']);

const OFF: RemoteControlView = Object.freeze({ state: null });

export class StreamRemoteControl {
  private readonly bySession = new Map<string, Entry>();
  /** Sessions whose process has gone: an answer still in flight must not revive one. */
  private readonly ended = new Set<string>();
  private readonly listeners = new Set<(sessionId: string, view: RemoteControlView) => void>();

  constructor(private readonly log?: Logger) {}

  /** Told whenever a session's view changes. */
  onChange(fn: (sessionId: string, view: RemoteControlView) => void): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  /** This session's view now; off for one never switched on. */
  viewFor(sessionId: string): RemoteControlView {
    return this.bySession.get(sessionId)?.view ?? OFF;
  }

  /** Every session with something to show (on, connecting, or an error). */
  all(): ReadonlyMap<string, RemoteControlView> {
    const out = new Map<string, RemoteControlView>();
    for (const [id, e] of this.bySession) if (e.view.state || e.view.error) out.set(id, e.view);
    return out;
  }

  /**
   * Turn Remote Control on or off for one session, through `run`. Resolves
   * the view it ends at; never rejects.
   */
  async set(sessionId: string, enabled: boolean, name: string, run: RemoteControlRun): Promise<RemoteControlView> {
    if (this.ended.has(sessionId)) return this.viewFor(sessionId);
    const prev = this.bySession.get(sessionId);
    const generation = (prev?.generation ?? 0) + 1;
    if (enabled) {
      this.put(sessionId, { ...prev, view: { state: { status: 'connecting', name } }, generation, name, wanted: true });
    } else {
      // nothing on screen changes until the CLI says it is off (see the header)
      this.put(sessionId, { ...prev, view: { state: prev?.view.state ?? null }, generation, wanted: false }, false);
    }

    let verdict: ControlVerdict;
    try {
      verdict = await run(enabled, name);
    } catch (err) {
      verdict = { ok: false, reason: 'refused', message: errorText(err) };
    }
    const now = this.bySession.get(sessionId);
    if (this.ended.has(sessionId) || !now || now.generation !== generation) {
      // superseded, or the session went while we waited: the newer state stands
      return this.viewFor(sessionId);
    }

    if (enabled) {
      if (verdict.ok) {
        const link = typeof verdict.response.link === 'string' ? verdict.response.link : undefined;
        const epoch = typeof verdict.response.epoch === 'number' ? verdict.response.epoch : undefined;
        this.put(sessionId, {
          ...now,
          view: { state: { status: 'on', name, ...(link ? { link } : {}) } },
          epoch: epoch ?? now.epoch,
          link,
        });
        // no name and no link in the log: the log is a file people attach to
        // bug reports, and the link is the address of their session
        this.log?.info('remote control on', { sessionId, hasLink: String(!!link) });
      } else {
        this.put(sessionId, { ...now, view: { state: null, error: failure('turn-on', verdict) } });
        this.log?.warn('remote control could not be turned on', { sessionId, reason: verdict.reason, message: verdict.message });
      }
      return this.viewFor(sessionId);
    }

    if (verdict.ok || verdict.reason === 'session-gone') {
      // a session that is gone took its remote session with it
      this.put(sessionId, { ...now, view: { state: null } });
      this.log?.info('remote control off', { sessionId });
    } else {
      this.put(sessionId, { ...now, view: { state: now.view.state, error: failure('turn-off', verdict) } });
      this.log?.warn('remote control could not be turned off', { sessionId, reason: verdict.reason, message: verdict.message });
    }
    return this.viewFor(sessionId);
  }

  /** Feed one engine event. Ignores everything but `remote-control`. */
  ingest(sessionId: string, ev: EngineEvent): void {
    if (ev.type !== 'remote-control') return;
    if (ev.kind === 'refused-ask') {
      this.log?.warn('remote control: refused a request the engine sent', { sessionId, what: ev.what });
      return;
    }
    const e = this.bySession.get(sessionId);
    if (!e || this.ended.has(sessionId)) return;
    const s = e.view.state;
    if (UP.has(ev.state)) {
      // `connecting`: the turn-on's own answer will say what happened
      if (s?.status === 'connecting' || !e.name) return;
      if (s?.status === 'on') {
        // the same link, now known by its epoch (or a newer one): later
        // drops are matched against it
        if (ev.epoch !== undefined && (e.epoch === undefined || ev.epoch > e.epoch)) {
          this.put(sessionId, { ...e, epoch: ev.epoch }, false);
        }
        return;
      }
      if (ev.epoch !== undefined && e.epoch !== undefined) {
        // a link older than the one we know of says nothing about it
        if (ev.epoch < e.epoch) return;
        // the link the person's own turn-off ended
        if (!s && e.wanted === false && ev.epoch <= e.epoch) return;
      }
      const sameLink = ev.epoch === undefined || ev.epoch === e.epoch;
      const link = sameLink ? e.link : undefined;
      this.put(sessionId, {
        ...e,
        view: { state: { status: 'on', name: e.name, ...(link ? { link } : {}) } },
        epoch: ev.epoch ?? e.epoch,
        link,
      });
      this.log?.info('remote control on: the engine says the link is up', {
        sessionId,
        recovered: String(!!ev.recovered),
        hasLink: String(!!link),
      });
      return;
    }
    if (!DROPPED.has(ev.state) || !s) return;
    // the extension's rule: a drop is about THIS link when it names no epoch,
    // or names the one the turn-on answered with
    if (ev.epoch !== undefined && e.epoch !== undefined && ev.epoch !== e.epoch) return;
    // `connecting`: the turn-on's own answer will say what happened
    if (s.status === 'connecting') return;
    if (ev.state === 'failed' && ev.failureKind !== undefined && ev.failureKind !== 'terminal') {
      // the CLI keeps the link and rejoins: still reachable, so still shown
      if (s.status === 'reconnecting') return;
      this.put(sessionId, { ...e, view: { state: { ...s, status: 'reconnecting' } } });
      this.log?.warn('remote control reconnecting', { sessionId, failureKind: ev.failureKind });
      return;
    }
    const reason = ev.detail ?? (ev.state === 'policy_disabled' ? 'Remote Control is turned off by a policy' : '');
    this.put(sessionId, {
      ...e,
      view: { state: null, error: { during: 'dropped', reason } },
      generation: e.generation + 1,
    });
    this.log?.warn('remote control dropped', { sessionId, state: ev.state });
  }

  /** The window dismissed the last error. */
  dismissError(sessionId: string): void {
    const e = this.bySession.get(sessionId);
    if (!e?.view.error) return;
    this.put(sessionId, { ...e, view: { state: e.view.state } });
  }

  /**
   * The session's process is gone, and with it the remote session (the CLI
   * archives it on exit, since `keep_session_on_exit` is never sent).
   */
  forgetSession(sessionId: string): void {
    this.ended.add(sessionId);
    if (!this.bySession.delete(sessionId)) return;
    this.emit(sessionId, OFF);
  }

  private put(sessionId: string, entry: Entry, announce = true): void {
    if (!entry.view.state && !entry.view.error) {
      // nothing to show: keep the generation so a late answer is still known
      // to be stale, but let the pull leave this session out
      this.bySession.set(sessionId, { ...entry, view: OFF });
    } else {
      this.bySession.set(sessionId, entry);
    }
    if (announce) this.emit(sessionId, this.viewFor(sessionId));
  }

  private emit(sessionId: string, view: RemoteControlView): void {
    for (const fn of this.listeners) {
      try {
        fn(sessionId, view);
      } catch (err) {
        this.log?.error('remote control listener threw', { sessionId, error: errorText(err) });
      }
    }
  }
}

function failure(during: RemoteControlError['during'], v: ControlVerdict): RemoteControlError {
  return { during, reason: v.ok ? '' : v.message };
}
