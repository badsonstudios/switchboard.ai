// Remote Control: a session you can pick up from your phone (#1782).
//
// The engine (Claude Code: the `remote_control` control request) registers the
// session with claude.ai, so the Claude mobile app and claude.ai/code can see
// it and drive it. These are the words main and the window share about it:
// whether it is on for a card, under which name, the address of the remote
// session, and why the last attempt failed. In `shared/` because they cross
// IPC (main answers and pushes, the preload declares, the renderer draws).
//
// SECURITY POSTURE, and it is why the shape is this small: turning it on makes
// the session drivable from outside this computer. So it is only ever the
// person at the keyboard, per session, through the window's own IPC, or the
// app itself following that person's setting as a session starts (#1847, on
// by default at the owner's request); nothing on the session bus or the MCP
// server can reach either. No session's own on/off is remembered across a
// restart (the setting is what turns it on again), and every surface that
// shows the session shows the badge while it is on.

/** Remote Control while it is on, or on its way on. */
export interface RemoteControlOn {
  /**
   * `connecting` between the click and the engine's answer; `reconnecting`
   * while the engine says the link dropped and it is trying again (it keeps
   * the remote session meanwhile, so the badge stays)
   */
  status: 'connecting' | 'on' | 'reconnecting';
  /** the name the remote session is listed under in the Claude app */
  name: string;
  /** the remote session's address on claude.ai, when the engine gave one */
  link?: string;
}

/** When a Remote Control failure happened. */
export type RemoteControlFailure = 'turn-on' | 'turn-off' | 'dropped';

/** Why the last attempt failed, or why the link dropped. */
export interface RemoteControlError {
  during: RemoteControlFailure;
  /** the engine's own sentence, passed through */
  reason: string;
}

/**
 * What a card's Remote Control looks like now. `state: null` is off. `error`
 * stays until the next attempt or until it is dismissed.
 *
 * A failed turn-OFF leaves `state` as it was, on purpose: nobody knows whether
 * the session is still reachable, and the badge must not go away while it
 * might be.
 */
export interface RemoteControlView {
  state: RemoteControlOn | null;
  error?: RemoteControlError;
}

/** The push: one card's Remote Control changed. */
export interface RemoteControlChange {
  cardId: string;
  view: RemoteControlView;
}

/**
 * The longest name sent. The Claude app lists sessions in one line; a name
 * past this is a paste accident, not a name.
 */
export const REMOTE_CONTROL_NAME_MAX = 80;

/**
 * A usable name, or `null`: a string, whitespace folded, trimmed, capped at
 * `REMOTE_CONTROL_NAME_MAX`. Anything else, or nothing left, is `null`, and
 * the caller falls back to the session's own name.
 */
export function remoteControlName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = raw.replace(/\s+/g, ' ').trim();
  if (!name) return null;
  return name.length > REMOTE_CONTROL_NAME_MAX ? name.slice(0, REMOTE_CONTROL_NAME_MAX).trimEnd() : name;
}

/**
 * Is this an address the window may offer to copy? `https:` only: it is a
 * link to the remote session on claude.ai, and anything else on that wire is
 * not one.
 */
export function isRemoteControlLink(raw: unknown): raw is string {
  if (typeof raw !== 'string' || raw.length > 2048) return false;
  try {
    return new URL(raw).protocol === 'https:';
  } catch {
    return false;
  }
}

/** A view off the wire, or `null` when it is not one (fail-open: draw nothing). */
export function readRemoteControlView(raw: unknown): RemoteControlView | null {
  if (!raw || typeof raw !== 'object') return null;
  const v = raw as Record<string, unknown>;
  const error = readError(v.error);
  if (v.state === null || v.state === undefined) return error ? { state: null, error } : { state: null };
  if (typeof v.state !== 'object') return null;
  const s = v.state as Record<string, unknown>;
  if (s.status !== 'connecting' && s.status !== 'on' && s.status !== 'reconnecting') return null;
  const name = remoteControlName(s.name);
  if (!name) return null;
  const state: RemoteControlOn = { status: s.status, name };
  if (isRemoteControlLink(s.link)) state.link = s.link;
  return error ? { state, error } : { state };
}

const FAILURES: readonly RemoteControlFailure[] = ['turn-on', 'turn-off', 'dropped'];

function readError(raw: unknown): RemoteControlError | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const e = raw as Record<string, unknown>;
  if (!FAILURES.includes(e.during as RemoteControlFailure)) return undefined;
  const reason = typeof e.reason === 'string' ? e.reason.trim() : '';
  return { during: e.during as RemoteControlFailure, reason };
}
