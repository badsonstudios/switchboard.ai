// Claude's Remote Control, on the wire (#1782).
//
// MEASURED on the PATH CLI 2.1.337 (`spike/findings/1782-remote-control.md`,
// probe `spike/probes/1782/`), and read off the binary's own handler and the
// VS Code extension 2.1.332 that uses the same verb:
//
//   -> {subtype:"remote_control", enabled:true, name}
//   <- system:bridge_state {state:"ready"}
//   <- success {session_url, connect_url, environment_id, bridge_epoch,
//               bridge_session_id, keeps_session_on_exit}      ~0.4-0.6 s
//   <- system:bridge_state {state:"connected", bridge_epoch}
//   -> {subtype:"remote_control", enabled:false}
//   <- success, NO `response` key, and NO bridge_state frame at all
//
// THE TRAP, read off the handler: `if (ye.enabled)` — truthiness. A dropped
// or mistyped `enabled` that happened to be a non-empty string would switch
// Remote Control ON, making the session drivable from outside this computer.
// So `enabled` is a STRICT boolean or nothing is sent (the `mcp_toggle`
// lesson, `docs/reference-implementations.md`).
//
// WHAT IS NEVER SENT, ON PURPOSE:
//   * `keep_session_on_exit` — unset, the CLI archives the remote session when
//     the local one ends (`neverArchive: keep_session_on_exit === true`). That
//     is the app's choice: ending the session in switchboard ends it on the
//     phone too.
//   * `reattach_session_id` — Remote Control is off after a restart; nothing
//     is remembered to reattach to.
//   * `work_secret` — and so the CLI never has a reason to ask us for one. If
//     it asks anyway (`remote_control_work_secret`), the answer is an error,
//     which is what the extension itself answers when it holds no refresh
//     callback ("refreshWorkSecret callback is not provided.").
import { controlRequest, type StreamControlRequest } from './claude-protocol';
import { isRemoteControlLink, remoteControlName } from '../../shared/remote-control';

/**
 * How long `remote_control` gets. Like `mcp_authenticate`, its answer waits on
 * somebody else's server (it registers the session with claude.ai): measured
 * at 0.4-0.6 s here, and a slow network is not a session that stopped
 * answering.
 */
export const REMOTE_CONTROL_TIMEOUT_MS = 30_000;

/**
 * `remote_control`, or `null` when the arguments are not usable.
 *
 * `enabled` must be a real boolean (see the header). The `name` is optional;
 * an unusable one is left out rather than refusing the request, and the CLI
 * picks its own (`--remote-control-session-name-prefix`, the hostname).
 */
export function remoteControlRequest(
  requestId: string,
  enabled: unknown,
  name?: unknown
): StreamControlRequest | null {
  if (typeof enabled !== 'boolean') return null;
  if (!enabled) return controlRequest(requestId, { subtype: 'remote_control', enabled: false });
  const clean = remoteControlName(name);
  return controlRequest(requestId, {
    subtype: 'remote_control',
    enabled: true,
    ...(clean ? { name: clean } : {}),
  });
}

/** What the app keeps from the CLI's answer to turning it on. */
export interface RemoteControlAnswer {
  /** `session_url`: the remote session on claude.ai, when it is an https address */
  link?: string;
  /** `bridge_epoch`: which link a later `bridge_state` is about */
  epoch?: number;
}

/**
 * The parts of the answer the app uses. `bridge_session_id`,
 * `environment_id` and `connect_url` are not kept: nothing here reattaches,
 * and the session's own address is the one worth copying.
 */
export function readRemoteControlAnswer(response: Record<string, unknown>): RemoteControlAnswer {
  const out: RemoteControlAnswer = {};
  if (isRemoteControlLink(response.session_url)) out.link = response.session_url;
  if (typeof response.bridge_epoch === 'number' && Number.isFinite(response.bridge_epoch)) {
    out.epoch = response.bridge_epoch;
  }
  return out;
}

/** The subtype of the one inbound Remote Control request we may be sent. */
export const WORK_SECRET_REQUEST = 'remote_control_work_secret';

/**
 * The `request_id` of a `remote_control_work_secret` the CLI sent us, or
 * `null` for any other frame. The id is at the TOP level on this direction,
 * as it is on `can_use_tool` (the reply is where it nests).
 */
export function workSecretRequestId(frame: Record<string, unknown>): string | null {
  if (frame.type !== 'control_request') return null;
  const req = frame.request as Record<string, unknown> | undefined;
  if (req?.subtype !== WORK_SECRET_REQUEST) return null;
  return typeof frame.request_id === 'string' && frame.request_id ? frame.request_id : null;
}

/** What we answer it: an error, written for the CLI's log. */
export const WORK_SECRET_REFUSAL = 'switchboard holds no Remote Control work secret';

export function workSecretRefusal(requestId: string): Record<string, unknown> {
  return {
    type: 'control_response',
    response: { subtype: 'error', request_id: requestId, error: WORK_SECRET_REFUSAL },
  };
}
