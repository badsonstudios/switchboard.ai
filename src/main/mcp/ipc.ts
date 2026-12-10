// The MCP Manager's IPC seam (§5.17, #632 read, #714 write).
//
// Ten channels. Three answer questions about a folder, three change something
// through the CLI, and four go over the session's control channel. An eleventh,
// `mcp:reconnect`, TYPED `/mcp` into a session and went with the PTY transport
// (#952) — see where it used to be, at the bottom of this file:
//
//   mcp:list            the servers, off the config files. Cheap — two file reads.
//   mcp:status          the servers the SESSION really has, over the control
//                       channel (#729). The only source that can see claude.ai
//                       connectors and plugin servers, and the only one that
//                       needs a live session.
//   mcp:health          whether the CLI is connected to them. Expensive — it
//                       connects to every server, so it is a SEPARATE call the
//                       pane makes after it has already drawn. STILL HERE, and
//                       #729's summary line saying `mcp_status` retires it is
//                       true only for a live session: a SUSPENDED card has no
//                       control channel, and this is its only status source.
//                       Deleting it would cost those cards a column they have.
//   mcp:add             `claude mcp add-json … -` (secrets on stdin, #1629), or
//                       `claude mcp add …` on an older CLI
//   mcp:remove          `claude mcp remove <name> -s <scope>`
//   mcp:resetApprovals  `claude mcp reset-project-choices` — PROJECT-WIDE
//   mcp:toggle          `mcp_toggle` over the control channel (#729) — the verb
//                       #632 and #714 concluded did not exist, measured
//   mcp:reconnectServer `mcp_reconnect` — reconnects ONE server with no
//                       terminal and no restart, and pulls in one the session
//                       never loaded
//   mcp:authenticate    `mcp_authenticate` — start a remote server's OAuth flow
//   mcp:clearAuth       `mcp_clear_auth` — forget its stored credentials
//
// HOW THIS SEAM SAYS NO: by resolving, never by throwing — the house shape
// `group-ipc.ts`'s header argues for at length. `mcp:list` answers an inventory
// with `unreadable` scopes named in it; `mcp:health` answers an empty map with
// `ok: false`; the writes answer `{ ok: false, reason }`. Nothing here has a
// failure mode that reaches the renderer as a rejection, which matters more in
// this family than in most because every one of them is driven from a modal the
// user opened deliberately: an exception behind a dialog is a dialog that does
// nothing.
//
// THE FOLDER GATE RUNS ON ALL OF THEM (§5.29). It mattered on the read channels
// because the folder decides which `.mcp.json` is read and where a child
// process is spawned. It matters MORE on the write channels, where the same
// folder decides which repo's checked-in `.mcp.json` gets a new server written
// into it — so an ungated `mcp:add` would be a way to plant a program that runs
// on a teammate's machine when they next clone.
import path from 'path';
import { IpcBroker } from '../ipc/broker';
import { Logger } from '../log/logger';
import { samePath } from '../project-key';
import { readMcpStatus } from './status';
import { carryOutSignIn } from './sign-in';
import { enrichRuntime, notLoaded } from './merge';
import { validateAdd, validateRemoveName, validateScope } from '../../shared/mcp-args';
import type { McpManagerCapability } from '../extensibility/contributions';
import { errorText } from '../../shared/error-text';
import type {
  McpAddRequest,
  McpHealthWire,
  McpInventoryWire,
  McpMutationResult,
  McpScope,
  McpStatusWire,
} from '../../shared/mcp';
import type { ControlVerdict } from '../../shared/control';

/** What main needs to know about a live session to gate a call against it. */
export interface McpLiveSession {
  /** the folder it is running in — checked against the gated folder so a
   *  caller cannot pair an allowed folder with somebody else's session id */
  folder: string;
  // NO `transport` FIELD SINCE #952. It carried which transport was hosting the
  // session RIGHT NOW — the live record's field, never the card's stored
  // preference, #445 being the scar: those two disagree while a transport change
  // waits for a restart, and reading the wrong one would have typed `/mcp` into a
  // session with no terminal to show it in. `mcp:reconnect` was its only reader
  // and there is one transport now, so the distinction has nothing left to decide.
}

export interface McpIpcDeps {
  broker: IpcBroker;
  log: Logger;
  /**
   * Is this a folder we are allowed to answer about?
   *
   * §5.29: the folder arrives from the renderer, and it decides which
   * `.mcp.json` gets read and written and which directory a child process is
   * spawned in. Neither may be an arbitrary caller-supplied path. The gate is
   * the same one the rest of the app uses — the folders of the sessions that
   * actually exist — so this cannot become a way to probe the disk, to run the
   * CLI somewhere it was never invited, or to write a server definition into a
   * repo the user has not opened.
   */
  isSessionFolder: (folder: string) => boolean;
  /**
   * WHOSE MCP list this folder has (#1288): the `mcpManager` capability of the
   * AI the folder's sessions run on, or null when none of them declares one.
   *
   * The config files and the CLI that edits them are the PROVIDER's — Claude's
   * are `~/.claude.json`, `.mcp.json` and `claude mcp`, in
   * `providers/claude-mcp-*.ts` — so nothing in this module reads a file or
   * spawns a program itself any more. Null is an honest empty state, not an
   * error: the list answers `unsupported`, health answers `ok: false`, and
   * the writes are refused.
   */
  managerFor: (folder: string) => McpManagerCapability | null;
  /**
   * The live session behind an id, or null. Absent in a read-only wiring (and
   * in #632's tests), which is why every handler that takes a `liveId` treats
   * its absence as "no session" rather than assuming it is there.
   */
  liveSession?: (liveId: string) => McpLiveSession | null;
  /**
   * Ask a live session for its real MCP inventory (#729).
   *
   * `SessionManager.mcpStatus`, narrowed to a function so this module stays
   * testable without a process tree — the same trade `ControlPort` makes. Its
   * absence is a read-only wiring, and `mcp:status` answers `unavailable`
   * rather than assuming a channel exists.
   */
  mcpStatus?: (liveId: string) => Promise<ControlVerdict>;
  /**
   * Turn one server on or off (#729 PR 2).
   *
   * `name` and `enabled` stay `unknown` all the way to `mcpToggleRequest`,
   * which is the ONLY thing that validates them. Narrowing here would create a
   * second, weaker gate for the same measured hazard — the CLI reads an absent
   * `enabled` as "disable" and answers success.
   */
  mcpToggle?: (liveId: string, name: unknown, enabled: unknown) => Promise<ControlVerdict>;
  /** Re-resolve one server — including one the session never loaded (#729). */
  mcpReconnect?: (liveId: string, name: unknown) => Promise<ControlVerdict>;
  /**
   * Start the OAuth flow for one server (#734).
   *
   * `name` stays `unknown` for the same reason the toggle's arguments do:
   * `mcpAuthenticateRequest` is the only thing that validates it, so a second
   * weaker gate here could only ever disagree with the real one.
   */
  mcpAuthenticate?: (liveId: string, name: unknown) => Promise<ControlVerdict>;
  /**
   * Open a sign-in address in the user's browser (#1420) — `shell.openExternal`
   * in the app, looked up when it is CALLED so an e2e can replace it.
   *
   * Claude Code does not open the browser in the transport we host; its
   * `mcp_authenticate` answer carries an `authUrl` and the host opens it (see
   * `sign-in.ts`). Absent = nothing can be opened, and the pane says so.
   */
  openExternal?: (url: string) => Promise<void>;
  /** Forget one server's stored credentials — the way out of a wedged flow. */
  mcpClearAuth?: (liveId: string, name: unknown) => Promise<ControlVerdict>;
}

/**
 * The empty answer, shaped.
 *
 * A refusal still has to be an inventory, because the pane renders whatever it
 * is handed — and "no servers, nothing unreadable" is the honest thing to draw
 * for a folder we decline to look at. The REASON goes to the log, at the same
 * level `groups:*` and `sessions:*` use, so one filter finds every refused call
 * in the app.
 */
const empty = (folder: string): McpInventoryWire => ({ folder, servers: [], unreadable: [] });

/** A write the provider could not attempt, said the way every other refusal is. */
const REFUSED: McpMutationResult = { ok: false, reason: 'refused' };

/** The empty answer for a folder whose AI keeps no MCP list we can read (#1288). */
const unsupported = (folder: string): McpInventoryWire => ({ ...empty(folder), unsupported: true });

/**
 * Every value in a request that must never come back on screen.
 *
 * DEFENSIVE ABOUT THE SHAPE, and that is not paranoia — it is a bug this
 * function exists because of. `validateAdd` checks `env` only on the stdio
 * branch and `headers` only on the remote one, so THE OTHER FIELD IS NEVER
 * VALIDATED and arrives here as any structured-clonable value the renderer
 * liked. The first version of this spread both directly, so
 * `{ transport: 'stdio', headers: 5 }` threw `TypeError: not iterable` — which
 * `broker.handle` deliberately does not catch, so the channel REJECTED, which
 * is the one thing this family promises never happens. Caught in review, one
 * field over from the `Array.isArray` guards added for exactly this.
 *
 * THE URL'S USERINFO COUNTS TOO. `https://user:token@host/mcp` is a documented
 * remote-MCP form and `validateAdd` accepts it, so a rejection quoting the URL
 * back would put the token on screen. Only the credential parts are collected,
 * not the whole address — the address is what makes the CLI's message useful.
 */
function secretsIn(request: McpAddRequest): string[] {
  const list = (v: unknown): readonly unknown[] => (Array.isArray(v) ? (v as unknown[]) : []);
  const pairs = [...list(request.env), ...list(request.headers)];
  const out = pairs
    .map((p) => (p as { value?: unknown } | null)?.value)
    .filter((v): v is string => typeof v === 'string');
  if (typeof request.target === 'string') {
    try {
      const url = new URL(request.target);
      for (const part of [url.password, url.username]) if (part) out.push(part);
    } catch {
      /* not a URL — the stdio case, where the target is a command */
    }
  }
  return out;
}

export function registerMcpIpc(deps: McpIpcDeps): void {
  const { broker, log } = deps;

  /**
   * The folder's MCP manager, fail-open: a lookup that throws is "this AI has
   * none", logged, rather than a channel that rejects behind a modal.
   */
  const managerOf = (channel: string, folder: string): McpManagerCapability | null => {
    try {
      return deps.managerFor(folder);
    } catch (err) {
      log.warn(`${channel}: could not ask the provider for its MCP list`, { error: errorText(err) });
      return null;
    }
  };

  /**
   * Run one of the provider's MCP calls without letting it reject. The
   * capability promises never to; this keeps "nothing here reaches the
   * renderer as a rejection" true for a provider that breaks the promise,
   * synchronously or not.
   */
  const settled = async <T>(channel: string, fallback: T, run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (err) {
      log.warn(`${channel}: the provider's MCP call threw`, { error: errorText(err) });
      return fallback;
    }
  };

  /** One gate, every channel — so they cannot drift into disagreeing about
   *  which folders are answerable. */
  const allowed = (channel: string, folder: unknown): folder is string => {
    if (typeof folder !== 'string' || !folder) {
      log.warn(`${channel} refused: folder must be a non-empty string`);
      return false;
    }
    if (!deps.isSessionFolder(folder)) {
      log.warn(`${channel} refused: not a session folder`, { folder });
      return false;
    }
    return true;
  };

  // The listing. Synchronous work behind an async channel: two `readFileSync`
  // calls on small local JSON files, which is the same trade `sessions:cards`
  // already makes. If either ever becomes slow enough to matter, the fix is a
  // watch-and-cache, not a thread.
  broker.handle('mcp:list', (_e, folder: unknown): McpInventoryWire => {
    if (!allowed('mcp:list', folder)) return empty(typeof folder === 'string' ? folder : '');
    const manager = managerOf('mcp:list', folder);
    if (!manager) return unsupported(folder);
    try {
      return manager.inventory(folder, log);
    } catch (err) {
      // The capability promises not to throw; this is the belt on the braces.
      log.warn('mcp:list: the provider could not read its MCP list', { error: errorText(err) });
      return empty(folder);
    }
  });

  // The health check. It SPAWNS THE CLI, which is why it is its own channel and
  // why the pane calls it after painting: a remote server behind a VPN that is
  // off does not fail fast. `checkHealth` owns the timeout and never rejects,
  // so there is nothing here to catch — but the folder gate still runs first,
  // because this is one of the paths that starts a process in a caller-named
  // directory.
  broker.handle('mcp:health', async (_e, folder: unknown): Promise<McpHealthWire> => {
    if (!allowed('mcp:health', folder)) {
      // `ok: false` for a refusal too, and deliberately: from the pane's side
      // "we declined to look" and "the check did not run" are the same fact,
      // and the difference is already in the log where it belongs.
      return { folder: typeof folder === 'string' ? folder : '', states: {}, ok: false };
    }
    const manager = managerOf('mcp:health', folder);
    if (!manager) return { folder, states: {}, ok: false };
    const result = await settled('mcp:health', { ok: false, states: {} }, () => manager.health(folder));
    return { folder, states: result.states, ok: result.ok };
  });

  /**
   * The REAL inventory, over the session's control channel (#729).
   *
   * TWO GATES, NOT ONE, and the second is the one that matters. The folder gate
   * is the house rule; the session-belongs-to-the-folder check is what stops a
   * caller pairing a folder it is allowed to name with the id of any live
   * session in the app and reading ITS servers back. `mcp:reconnect` carries the
   * same check for the same reason, and this channel returns data rather than
   * typing a keystroke, so skipping it here would be the more useful hole.
   *
   * EVERY FAILURE IS A NAMED REASON, never an empty list on its own. An empty
   * `servers` means four different things — the session has none, it is a PTY
   * with no control channel, there is no live session, or the CLI did not answer
   * — and #723 exists because "no servers configured" was rendered for a case
   * that actually meant "we cannot see them".
   */
  broker.handle(
    'mcp:status',
    async (_e, folder: unknown, liveId: unknown): Promise<McpStatusWire> => {
      const id = typeof liveId === 'string' ? liveId : '';
      // A REFUSAL IS `unavailable`, NOT `no-session`, and the difference is a
      // sentence the user reads. `no-session` renders as "start this session to
      // see everything it really has" — advice about a session that is running
      // perfectly well, which is exactly the conflation the `reason` field
      // exists to prevent. `mcp:health` makes the same call by collapsing every
      // refusal into `ok: false`.
      const empty = (reason: McpStatusWire['reason']): McpStatusWire => ({
        sessionId: id,
        servers: [],
        notLoaded: [],
        reason,
      });
      if (!allowed('mcp:status', folder)) return empty('unavailable');
      if (!id) return empty('no-session');
      const session = deps.liveSession?.(id) ?? null;
      if (!session) return empty('no-session');
      if (!samePath(path.resolve(session.folder), path.resolve(folder))) {
        log.warn('mcp:status refused: session does not belong to that folder', { folder });
        return empty('unavailable');
      }
      if (!deps.mcpStatus) return empty('unavailable');
      const verdict = await deps.mcpStatus(id);
      if (!verdict.ok) {
        // `not-stream` IS ITS OWN ANSWER and not an error. It means the session
        // is on the PTY transport, which has no control channel at all — a
        // permanent property of that session, not a failure of this call, and
        // the pane says something different for it (fall back to the files)
        // than for a CLI that went quiet.
        if (verdict.reason === 'not-stream') return empty('not-stream');
        // …and neither is `unsupported` (#1287): this session's AI has no live
        // MCP controls at all. Not a CLI that went quiet, so not a warning —
        // and its own reason (#1288), so the pane can say THAT instead of
        // "the session didn't answer".
        if (verdict.reason === 'unsupported') return empty('unsupported');
        log.warn('mcp:status did not answer', { liveId: id, reason: verdict.reason });
        return empty(verdict.reason === 'session-gone' ? 'no-session' : 'unavailable');
      }
      // THE CONFIG READ HAPPENS HERE, NOT IN THE RENDERER, and that is what
      // makes the join testable. Four facts only the files know — is this row
      // removable, with which scope, what env/header keys it carries and its
      // approval state — are folded in before the wire, so the pane draws a row
      // rather than computing one. Two local file reads on a call that has
      // already paid for a process round trip.
      // No manager: the session's own list still shows, with no row marked as
      // file-backed — there is no file to edit, so nothing is removable.
      const manager = managerOf('mcp:status', folder);
      let configured: McpInventoryWire['servers'] = [];
      try {
        configured = manager ? manager.inventory(folder, log).servers : [];
      } catch (err) {
        log.warn('mcp:status: the provider could not read its MCP list', { error: errorText(err) });
      }
      const servers = enrichRuntime(readMcpStatus(verdict.response), configured);
      return {
        sessionId: id,
        servers,
        // ...and the servers the session has NOT loaded, which is what makes
        // the Add button mean anything: `mcp_status` is frozen at spawn, so a
        // server added a moment ago appears here and nowhere else until the
        // session reconnects. See `notLoaded`.
        notLoaded: notLoaded(servers, configured),
        reason: 'ok',
      };
    }
  );

  // ── The write half (#714) ──────────────────────────────────────────────────
  //
  // All three follow the same three steps in the same order: gate the folder,
  // validate the request, then hand a built argv to `runMcp`. Validation is
  // main's job and not the form's — the renderer's checks are a courtesy that
  // makes the error appear before the round trip, and a caller that skips them
  // must not get further than a caller that does not.

  broker.handle('mcp:add', async (_e, folder: unknown, req: unknown): Promise<McpMutationResult> => {
    if (!allowed('mcp:add', folder)) return { ok: false, reason: 'refused' };
    if (typeof req !== 'object' || req === null) {
      log.warn('mcp:add refused: request must be an object');
      return { ok: false, reason: 'refused' };
    }
    const request = req as McpAddRequest;
    // A quote in an env or header VALUE passes here (#1747): the route is
    // chosen by the provider, after this, and only its command-line route
    // cannot carry one (`claude-mcp-add.ts` refuses it there, with a reason).
    const error = validateAdd(request, { quotesInValues: true });
    if (error) {
      // At `warn` with the FIELD and never the value: an env value is a live
      // credential, and the app log is a file the user shares when reporting a
      // bug. `at` is a key name, which is the same thing `envKeys` already
      // exposes on the read side.
      log.warn('mcp:add refused: invalid request', { field: error.field, code: error.code });
      return { ok: false, reason: 'invalid', error };
    }
    // THE SECRETS GO IN WITH THE CALL, not out of the answer afterwards. This
    // is the one channel whose request carries credentials, and `runMcp`
    // redacts them out of the CLI's words BEFORE it applies the length bound —
    // the other order let a secret straddling the 600th character survive as a
    // prefix (`claude-mcp-cli.ts`'s `detailFrom`).
    const manager = managerOf('mcp:add', folder);
    if (!manager) return { ok: false, reason: 'refused' };
    const result = await settled('mcp:add', REFUSED, () =>
      manager.add(folder, request, secretsIn(request), log)
    );
    if (result.ok) log.info('mcp server added', { name: request.name, scope: request.scope });
    else log.warn('mcp:add failed', { name: request.name, reason: result.reason });
    return result;
  });

  broker.handle(
    'mcp:remove',
    async (_e, folder: unknown, name: unknown, scope: unknown): Promise<McpMutationResult> => {
      if (!allowed('mcp:remove', folder)) return { ok: false, reason: 'refused' };
      // The LAX name check, on purpose: this name came off a row the pane read
      // out of a config file, not out of a form, and a manager that refuses to
      // delete what it just listed is one that can get you into a state it
      // cannot get you out of. See `validateRemoveName`.
      const nameError = validateRemoveName(name);
      if (nameError) {
        log.warn('mcp:remove refused: invalid name', { code: nameError.code });
        return { ok: false, reason: 'invalid', error: nameError };
      }
      const scopeError = validateScope(scope);
      if (scopeError) {
        log.warn('mcp:remove refused: invalid scope');
        return { ok: false, reason: 'invalid', error: scopeError };
      }
      const manager = managerOf('mcp:remove', folder);
      if (!manager) return { ok: false, reason: 'refused' };
      const result = await settled('mcp:remove', REFUSED, () =>
        manager.remove(folder, name as string, scope as McpScope)
      );
      if (result.ok) log.info('mcp server removed', { name, scope });
      else log.warn('mcp:remove failed', { name, scope, reason: result.reason });
      return result;
    }
  );

  // PROJECT-WIDE AND BLUNT, and the naming here is the honest part. There is no
  // approve verb and no per-server toggle — the full subcommand set is `add`,
  // `add-from-claude-desktop`, `add-json`, `get`, `list`, `login`, `logout`,
  // `remove`, `reset-project-choices`, `serve` (probed 2026-08-25, re-probed
  // 2026-08-26). This resets every approved AND rejected `.mcp.json` server for
  // the folder at once, so the next session asks about all of them again. The
  // alternative was writing `enabledMcpjsonServers` ourselves — config the CLI
  // owns, on a shape it can change under us — which was declined on P7.
  broker.handle('mcp:resetApprovals', async (_e, folder: unknown): Promise<McpMutationResult> => {
    if (!allowed('mcp:resetApprovals', folder)) return { ok: false, reason: 'refused' };
    const manager = managerOf('mcp:resetApprovals', folder);
    if (!manager) return { ok: false, reason: 'refused' };
    const result = await settled('mcp:resetApprovals', REFUSED, () => manager.resetApprovals(folder));
    if (result.ok) log.info('mcp project approvals reset', { folder });
    else log.warn('mcp:resetApprovals failed', { folder, reason: result.reason });
    return result;
  });

  // ── The control-channel write half (#729 PR 2) ─────────────────────────────
  //
  // BOTH GO THROUGH THE SAME TWO GATES as `mcp:status`: the folder, and then
  // the session-belongs-to-that-folder check. These are mutations, so skipping
  // the second would let a caller pair a folder it may name with any live
  // session in the app and turn ITS servers off.
  //
  // Neither validates its payload here — `mcpToggleRequest` and
  // `mcpReconnectRequest` do, before the wire, and that is deliberate rather
  // than lazy: the CLI's `mcp_toggle` treats an ABSENT `enabled` as "disable"
  // and answers success, so the check has to live where the message is built or
  // it can be bypassed by a second caller.

  /**
   * A shared gate for the two control-channel mutations.
   *
   * Returns the live id to act on, or a verdict explaining why not — so each
   * channel below is its one line of actual work.
   */
  const gateSession = (
    channel: string,
    folder: unknown,
    liveId: unknown
  ): { id: string } | ControlVerdict => {
    if (!allowed(channel, folder)) {
      return { ok: false, reason: 'invalid', message: 'that folder is not available' };
    }
    if (typeof liveId !== 'string' || !liveId) {
      log.warn(`${channel} refused: liveId must be a non-empty string`);
      return { ok: false, reason: 'invalid', message: 'no session' };
    }
    const session = deps.liveSession?.(liveId) ?? null;
    if (!session) return { ok: false, reason: 'session-gone', message: 'the session has stopped' };
    if (!samePath(path.resolve(session.folder), path.resolve(folder))) {
      log.warn(`${channel} refused: session does not belong to that folder`, { folder });
      return { ok: false, reason: 'invalid', message: 'that session is not in this folder' };
    }
    return { id: liveId };
  };

  broker.handle(
    'mcp:toggle',
    async (_e, folder: unknown, liveId: unknown, name: unknown, enabled: unknown) => {
      const gate = gateSession('mcp:toggle', folder, liveId);
      if (!('id' in gate)) return gate;
      if (!deps.mcpToggle) {
        return { ok: false, reason: 'not-stream', message: 'this session has no control channel' };
      }
      return deps.mcpToggle(gate.id, name, enabled);
    }
  );

  broker.handle(
    'mcp:reconnectServer',
    async (_e, folder: unknown, liveId: unknown, name: unknown) => {
      const gate = gateSession('mcp:reconnectServer', folder, liveId);
      if (!('id' in gate)) return gate;
      if (!deps.mcpReconnect) {
        return { ok: false, reason: 'not-stream', message: 'this session has no control channel' };
      }
      return deps.mcpReconnect(gate.id, name);
    }
  );

  // ── Sign in and out of a remote server (#734) ───────────────────────────────
  //
  // THE SAME TWO GATES, and here the second one earns its keep more plainly
  // than anywhere else in the file: these verbs act on somebody's ACCOUNT. An
  // ungated `mcp:authenticate` would let a caller pair a folder it may name with
  // any live session in the app and start an OAuth flow in it; an ungated
  // `mcp:clearAuth` would let it sign that session out of a connector the user
  // is actively using.
  //
  // Neither validates the name here — the request builders do, before the wire,
  // which is the same division `mcp:toggle` documents above.

  broker.handle(
    'mcp:authenticate',
    async (_e, folder: unknown, liveId: unknown, name: unknown) => {
      const gate = gateSession('mcp:authenticate', folder, liveId);
      if (!('id' in gate)) return gate;
      if (!deps.mcpAuthenticate) {
        return { ok: false, reason: 'not-stream', message: 'this session has no control channel' };
      }
      const verdict = await deps.mcpAuthenticate(gate.id, name);
      if (!verdict.ok) return verdict;
      // THE HOST OPENS THE BROWSER (#1420), not the CLI. The answer that goes
      // back is the OUTCOME alone: the address stays in main, and is never
      // logged — nor is the server name, in any line (Dan's privacy rule; log
      // lines carry timestamps). `ipc.test.ts` pins it.
      const open = deps.openExternal;
      const signIn = await carryOutSignIn(
        verdict.response,
        open ? (url) => open(url) : () => Promise.reject(new Error('no browser seam'))
      );
      if (signIn === 'open-failed') {
        log.warn('mcp sign-in: the browser could not be opened', { sessionId: gate.id });
      }
      return { ok: true, response: { signIn } };
    }
  );

  broker.handle('mcp:clearAuth', async (_e, folder: unknown, liveId: unknown, name: unknown) => {
    const gate = gateSession('mcp:clearAuth', folder, liveId);
    if (!('id' in gate)) return gate;
    if (!deps.mcpClearAuth) {
      return { ok: false, reason: 'not-stream', message: 'this session has no control channel' };
    }
    return deps.mcpClearAuth(gate.id, name);
  });

  // ── `mcp:reconnect` IS GONE (#952) ───────────────────────────────────────────
  //
  // It typed `/mcp` into a live session, and §5.17's *"injects `/mcp` into that
  // session's input route — we type, not fake"* was true on exactly one
  // transport. This handler existed to know which: on the PTY the CLI's picker
  // opened in a terminal the user was looking at, and on stream there was no
  // terminal, so typing `/mcp` opened a picker nobody could see and left the
  // session sitting there — the exact dead end #632's `/mcp` intercept was built
  // to remove. Main sent NOTHING and answered `restart-required`.
  //
  // With the PTY transport deleted, every call could only take the second branch,
  // so the handler had one possible answer and the IPC round trip bought nothing.
  // The renderer now says `restart-required` itself for a session with no control
  // channel, which is the same sentence from one place instead of two.
  //
  // WHAT REPLACES IT FOR A LIVE SESSION IS BETTER THAN WHAT IT DID, and that is
  // why this is a deletion and not a loss: `mcp:reconnectServer` (`mcp_reconnect`,
  // #729/#734) reconnects a named server over the control channel with no terminal
  // and no restart, and pulls in one the session never loaded. §5.17's design
  // intent — reconnect a server without leaving the app — is met by the channel
  // the CLI delegates it on, rather than by typing at a picker.
  //
  // `typeIntoPty`, `RECONNECT_TEXT`, the separate `CR` and `SUBMIT_DELAY_MS` went
  // with it. The S-03 finding those constants encoded (text and a carriage return
  // written together register as a PASTE and never submit) still holds and still
  // matters — `lib/composer.ts` carries it, which is why it was duplicated here
  // rather than shared.
}
