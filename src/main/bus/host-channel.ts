// The HOST end of the bus channel (P2-E11-02, §5.4) — Electron main's side.
//
// A stdio MCP server's stdin/stdout belong to the CLI that spawned it, so the
// bus child cannot answer `list_sessions` on its own. AR-P1-6 decided the
// AGENT↔BUS transport (stdio) and is silent on CHILD↔HOST; the owner decided
// that one on 2026-09-07: a named pipe / unix domain socket. No port, no HTTP,
// no network stack — which preserves the "there is no door to guard" property
// that made stdio worth choosing, rather than re-admitting §5.29's localhost
// attack class on a channel that never needed it. Reusing `HookListener`'s
// loopback HTTP was the cheaper build and was considered and rejected.
//
// ── THE TOKEN DECIDES IDENTITY, NOT THE CHILD ──────────────────────────────
//
// The child is passed `--session` on argv (#760 measured it arrives verbatim),
// but argv is world-readable and a child process is not a trusted narrator of
// who it is. So the map here is TOKEN → SESSION ID, exactly as
// `HookListener.tokens` is, and every answer is computed for the session the
// token belongs to. A child cannot ask about a session it is not. That is what
// makes §5.4's identity-at-spawn a property rather than an honour system.
//
// ── ONE ENDPOINT PER SESSION ───────────────────────────────────────────────
//
// Not one shared endpoint with the token as the only discriminator. This keeps
// the symmetry §5.4 chose stdio for — one server process per session at the
// agent end, one endpoint per session at the host end — and means a child
// cannot address a sibling's endpoint even if it wanted to. The cost is one
// listener per live session, which is tens of handles at the scale this app
// runs at.
import { errorText } from '../../shared/error-text';
import crypto from 'crypto';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { busEndpointFor, busTokenPath } from './bus-paths';
import { busLaunch, type BusLaunch } from './launch';
import {
  CHANNEL_VERSION,
  DETAIL_ARG,
  KEY_ARG,
  MESSAGE_ARG,
  NOTE_TEXT_ARG,
  SESSION_ARG,
  VALUE_ARG,
  isBusOp,
  type BusOp,
} from './channel';
import { LineReader, MAX_LINE_BYTES } from './protocol';
import type { Logger } from '../log/logger';
import type { SessionQueries } from '../sessions/queries';
import type { BusDelivery } from '../sessions/delivery';
import type { Blackboard } from '../sessions/blackboard';
import type { BusStarts } from '../sessions/started-sessions';
import type { BusPm } from '../pm/pm-sessions';
import { OLD_REPORT_TOOL, REPORT_OUTCOME_ARG, REPORT_SUMMARY_ARG, REPORT_TOOL } from '../../shared/started-sessions';

/**
 * Just enough of `SessionQueries` to be callable with a test double.
 *
 * WIDENED BY #764 RATHER THAN RE-DECLARED, which is the point of the `Pick`:
 * `main/index.ts` passes a whole `SessionQueries` and needed no edit, and a
 * method dropped from the query core is a typecheck failure here rather than a
 * tool that answers "unknown request" at runtime.
 */
export type BusQueries = Pick<
  SessionQueries,
  'listSessions' | 'listTargets' | 'sessionOutput' | 'sessionDiff' | 'sessionContextFor'
>;

/**
 * `set_session_note`'s host side (#1544). Takes the CALLER's live id, from the
 * token, and the text as the agent sent it; the implementation owns every
 * check and the cap (`main/sessions/note-ipc.ts`).
 */
export interface BusNotes {
  set(callerLiveId: string, text: unknown): { ok: true; value: unknown } | { ok: false; reason: string };
  /** `set_waiting_note` (#1544 part 4): the caller's own automatic waiting note. */
  setWaiting(callerLiveId: string, text: unknown): { ok: true; value: unknown } | { ok: false; reason: string };
}

export interface BusHostOptions {
  /** Same directory `HookListener` writes `hook-token` into. */
  stateDir: string;
  queries: BusQueries;
  /**
   * Where `send_to_session` goes (#765) — the delivery POLICY lives there, not
   * here, for the reason every answer lives in `SessionQueries`: this file is
   * transport.
   *
   * REQUIRED, not optional, and that was a choice. Its only production caller
   * is `main/index.ts`, which has no tests; an optional field there could be
   * left out and the app would ship a `send_to_session` that refuses every
   * call, with the whole suite green. Required makes that a compile error.
   */
  delivery: BusDelivery;
  /**
   * The shared scratchpad (#796). REQUIRED for `delivery`'s reason, and it is
   * the same reasoning worth repeating: its only production caller is
   * `main/index.ts`, which has no tests, so an optional field there could be
   * left out and the app would ship a blackboard that refused every call with
   * the whole suite green. Required makes that a compile error.
   */
  blackboard: Blackboard;
  /**
   * The caller's own card note (#1544). REQUIRED for `delivery`'s reason: an
   * optional field left out in `main/index.ts` would ship a tool that refuses
   * every call with the whole suite green.
   */
  notes: BusNotes;
  /**
   * Sessions starting sessions (#1800). REQUIRED for `delivery`'s reason: left
   * out in `main/index.ts`, the app would ship two tools that refuse every
   * call with the whole suite green.
   */
  starts: BusStarts;
  /** the PM tools (issue 2143): a PM session's own job, and a worker session's own item */
  pm: BusPm;
  log: Logger;
  /**
   * How long a replied-to connection may linger. Absent = `REPLY_LINGER_MS`.
   *
   * A test seam, and the only reason it is an option at all — the same
   * justification `HookListener.sweepBudgetMs` carries. The alternative was
   * fake timers over real sockets, which is what the first version of the
   * reclaim test did: `vi.advanceTimersByTimeAsync` does not drive libuv, so
   * the test passed against a mutant that had removed the reclaim entirely.
   */
  replyLingerMs?: number;
  /** How long a connection may sit without completing a request. Absent =
   *  `IDLE_TIMEOUT_MS`. A test seam, for the same reason as `replyLingerMs`. */
  idleTimeoutMs?: number;
  /** How long the host gives its own answer. Absent = `ANSWER_DEADLINE_MS`.
   *  A test seam: the real value is twelve seconds, which no unit test may
   *  wait out, and fake timers do not drive libuv over a real socket. */
  answerDeadlineMs?: number;
  /**
   * The socket backstop behind that race. Absent = `ANSWER_BACKSTOP_MS`.
   *
   * ALSO the in-flight slot's ceiling since #772 — one "the machinery itself
   * failed" horizon rather than two. A test that shrinks it to exercise the
   * socket also writes off slots early; nothing in the suite depends on the
   * two being separate, and one that does should split this.
   */
  answerBackstopMs?: number;
  /**
   * Where the COMPILED bus server is. Absent = resolve it (`busServerPath`).
   *
   * A seam, and unlike the two above it is not only for tests: `busServerPath`
   * answers from `__dirname` against the BUILD OUTPUT, so under vitest — which
   * runs the TypeScript in `src/` — it correctly finds nothing and throws. That
   * would make `attachSession` answer `null` in every unit test, i.e. the whole
   * attach path would be untestable while looking fine, which is precisely the
   * "a platform-skipped test is an unrun test" failure #762 ended on.
   *
   * Production passes nothing and resolves for real.
   */
  busServerPath?: string;
}

export interface BusEndpoint {
  pipePath: string;
  tokenPath: string;
}

/**
 * How long a replied-to connection may linger before we take it back.
 *
 * Generous on purpose: the reply is already flushed by `end()`, so this is not
 * a delivery deadline — it is only the window in which a well-behaved child
 * closes its own side. Anything shorter would be racing a child that is merely
 * busy, for no gain.
 */
export const REPLY_LINGER_MS = 5_000;

/**
 * How long a connection may sit without completing a request.
 *
 * A child connects and writes immediately — `askHost` does both in the same
 * tick — so this is generous by orders of magnitude for the legitimate case and
 * still bounds the one that is not.
 */
export const IDLE_TIMEOUT_MS = 10_000;

/**
 * How long the host gives its OWN answer before saying so (#764 review).
 *
 * A different deadline with a different motive from `IDLE_TIMEOUT_MS`, which is
 * why it is a second constant rather than a reuse: that one bounds a client
 * that never speaks, this one bounds US. It exists because `answer()` can now
 * await `git`, `execFile` carries no timeout of its own, and a wedged git on an
 * unresponsive filesystem would otherwise hold a socket and a promise for the
 * life of the app — reachable deliberately, and repeatedly, by anything that
 * can read the token.
 *
 * Sized against a measurement rather than a feeling: `git diff` on this
 * repository (a ~97 KB diff, Windows, warm) runs ~370 ms, and `sessionDiff`
 * makes three git calls, so a realistic worst case is one to two seconds and a
 * genuinely enormous repository is several. 12 s sits well above that and BELOW
 * the 15 s the child allows a diff, so the host's own message — which knows
 * what it was doing — is the one that normally reaches the model.
 *
 * #772 REPLACED THAT ONE DATA POINT WITH A TABLE (`spike/findings/
 * e11-772-bus-cost.md`): repository size barely moves it — 100,000 files diff
 * clean in 88 ms — and diff size does: 1.8 MB ≈ 0.2 s, 9 MB ≈ 0.6 s, and the
 * largest answerable (just under `maxBuffer`) ≈ 2 s. Sixteen concurrent 9 MB
 * diffs took 3.7 s each. The guess held. Since #772 git is also KILLED at
 * `DIFF_BUDGET_MS` (10 s), inside this, so for a diff this is a backstop.
 */
export const ANSWER_DEADLINE_MS = 12_000;

/**
 * The socket's backstop while we work — deliberately slack.
 *
 * The race in `answerAndReply` is what should fire; this catches only the case
 * where that machinery itself did not, and it must never be the thing that
 * pre-empts a working answer.
 */
export const ANSWER_BACKSTOP_MS = ANSWER_DEADLINE_MS * 2;

/**
 * The most requests one session's endpoint works on at once (#772).
 *
 * `ANSWER_DEADLINE_MS` bounds ONE answer; nothing bounded N of them, and a
 * burst of reads is how a sibling shapes the responsiveness of the user's UI —
 * P6 inverted. #772's probe measured it: sixteen `get_session_output` calls
 * landing together stalled Electron main for 186 ms in a single block.
 *
 * WHY FOUR. The CLI runs an MCP tool concurrently only when it declares
 * `readOnlyHint` (`isConcurrencySafe(){return v.annotations?.readOnlyHint??!1}`,
 * read out of the PATH binary, 2.1.261), and ours declare none — so ONE agent
 * loop's bus calls arrive one at a time. What produces real concurrency on one
 * endpoint is parallel subagents sharing their parent's MCP client, and a
 * handful of those is the ordinary case. Four admits that and still turns
 * sixteen into four.
 *
 * REFUSED, NOT QUEUED — #772's own words, and the right trade: a queued agent
 * sits in a tool call waiting on work it cannot see; a refused one reads why
 * and carries on or retries. A queue would also have to answer "how long", and
 * every answer to that is a new deadline inside the cascade.
 */
export const MAX_IN_FLIGHT_PER_SESSION = 4;

/**
 * What a child gets back. `ok:false` carries a reason the AGENT will read.
 *
 * ONE FIELD PER OP RATHER THAN A UNIFORM `data`, decided in #764. Folding
 * `list_sessions`'s `sessions` into a shared envelope would have been tidier
 * and would have changed a wire shape that works, for nothing a reader gains —
 * the discriminant a consumer actually switches on is the OP IT SENT, which it
 * already knows. Additive means the only way to get this wrong is to read a
 * field that is absent, which is `undefined` and renders as the empty answer.
 */
type HostReply =
  | { ok: true; callerId: string; sessions: unknown }
  | { ok: true; callerId: string; output: unknown }
  | { ok: true; callerId: string; diff: unknown }
  | { ok: true; callerId: string; context: unknown }
  | { ok: true; callerId: string; published: unknown }
  | { ok: true; callerId: string; board: unknown }
  | { ok: true; callerId: string; removal: unknown }
  | { ok: true; callerId: string; delivery: unknown }
  | { ok: true; callerId: string; note: unknown }
  | { ok: true; callerId: string; start: unknown }
  | { ok: true; callerId: string; report: unknown }
  | { ok: true; callerId: string; close: unknown }
  | { ok: true; callerId: string; told: unknown }
  | { ok: true; callerId: string; added: unknown }
  | { ok: true; callerId: string; item: unknown }
  | { ok: true; callerId: string; ended: unknown }
  | { ok: true; callerId: string; job: unknown }
  | { ok: true; callerId: string; stage: unknown }
  | { ok: true; callerId: string; result: unknown }
  /**
   * `uncertain` (#765 review): this refusal is "I gave up waiting", not "the
   * answer is no". For a read the two cost the same; for a WRITE they differ —
   * a send the host stopped waiting on may already be in a composer — so the
   * child must not render it as "NOT delivered".
   */
  | { ok: false; reason: string; uncertain?: true };

interface Registration {
  token: string;
  server: net.Server;
  endpoint: BusEndpoint;
  /** Live connections on THIS session's endpoint, so teardown drops its own
   *  children and nobody else's. A single host-wide set would have made one
   *  session closing cut every other session's in-flight tool call. */
  sockets: Set<net.Socket>;
  /**
   * Requests on this endpoint that have been admitted and whose WORK has not
   * yet settled (#772). Not "whose answer has not been sent": see `answer`.
   * Per registration, so a restart starts from zero and a late release from
   * the previous life decrements the object it came from.
   */
  inFlight: number;
}

export class BusHost {
  private readonly bySession = new Map<string, Registration>();
  /** token → sessionId. The only thing that decides who is calling. */
  private readonly byToken = new Map<string, string>();
  /** Registrations that have started and not yet landed in `bySession`. */
  private readonly pending = new Map<string, Promise<BusEndpoint>>();
  /** Sessions torn down while their registration was still in flight. */
  private readonly cancelled = new Set<string>();

  constructor(private readonly opts: BusHostOptions) {}

  /**
   * Mint this session's token and open its endpoint.
   *
   * Idempotent per session, and idempotent ACROSS AN IN-FLIGHT CALL — the
   * second half is the part review had to find, because every test awaited the
   * first call before making the second and so could not see it.
   * `SessionManager`'s restart paths call teardown and setup in orders that are
   * not always obvious, and two overlapping registrations used to: both miss
   * the map (which is written after the await), both mint a token, the second
   * OVERWRITE the token file, then fail `listen` with `EADDRINUSE` — leaving
   * the file holding a token that is in no map. Every `list_sessions` for that
   * session then answered "not authorized" for the rest of its life, with
   * nothing in any log to explain it.
   *
   * So the in-flight promise is the memo, not the map.
   */
  registerSession(sessionId: string): Promise<BusEndpoint> {
    const existing = this.bySession.get(sessionId);
    if (existing) return Promise.resolve(existing.endpoint);
    const inFlight = this.pending.get(sessionId);
    if (inFlight) return inFlight;
    const opening = this.openEndpoint(sessionId).finally(() => {
      this.pending.delete(sessionId);
      this.cancelled.delete(sessionId);
    });
    this.pending.set(sessionId, opening);
    return opening;
  }

  private async openEndpoint(sessionId: string): Promise<BusEndpoint> {
    // THE SAME DERIVATION #763's `--mcp-config` writer uses, deliberately (see
    // `busEndpointFor`). The config file naming one path while this binds
    // another would surface as a child dialling an address nothing listens on —
    // a tool that times out with both sides individually looking correct.
    const { pipePath, tokenPath } = busEndpointFor(this.opts.stateDir, sessionId);
    const sockets = new Set<net.Socket>();
    const server = net.createServer((sock) => this.serve(sessionId, sock, sockets));
    // A listener that throws after `listen` resolves would otherwise reach the
    // process's uncaught handler and take the app down over a broken pipe.
    server.on('error', (err) =>
      this.opts.log.warn('bus endpoint error', { sessionId, error: errorText(err) })
    );

    try {
      await new Promise<void>((resolve, reject) => {
        const onError = (err: Error): void => reject(err);
        server.once('error', onError);
        server.listen(pipePath, () => {
          server.off('error', onError);
          resolve();
        });
      });
    } catch (err) {
      // NOTHING PARTIAL SURVIVES A FAILED OPEN. The token file is deliberately
      // not written until after this point, so there is nothing on disk to
      // strip; the listener is the only thing to reclaim.
      try {
        server.close();
      } catch {
        /* never listened */
      }
      // Rethrown rather than swallowed into a null endpoint: "this session has
      // no bus" and "this session's bus failed to open" are different facts,
      // and only the caller knows whether a session should still start. #763
      // owns that decision (P6 says it must start anyway) and MUST catch this.
      throw new Error(`could not open the session bus endpoint: ${errorText(err)}`);
    }

    // `/tmp` is world-writable on Linux, so the socket file is narrowed the
    // moment it exists. Best-effort: the token is what actually decides, and a
    // filesystem that cannot chmod is not a reason to deny the session its bus.
    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(pipePath, 0o600);
      } catch (err) {
        this.opts.log.warn('could not restrict the bus socket file', { sessionId, error: errorText(err) });
      }
    }

    // THE TOKEN FILE IS WRITTEN LAST, once there is an endpoint it can open.
    // Written first, a failed `listen` left a live credential on disk for a
    // listener that never existed.
    fs.mkdirSync(path.dirname(tokenPath), { recursive: true });
    const token = crypto.randomBytes(32).toString('hex');
    // mode 0600 is a no-op on Windows; the real protection there is stateDir
    // living under the user profile (same-user ACL). Same reasoning, same
    // shape, and the same sentence as `HookListener.registerSession` — this is
    // deliberately the second instance of one pattern, not a new one.
    fs.writeFileSync(tokenPath, token, { mode: 0o600 });

    const endpoint = { pipePath, tokenPath };

    // TEARDOWN LANDED WHILE WE WERE OPENING. `unregisterSession` found nothing
    // in `bySession` — it is not written until the line below — so it returned
    // early and did nothing. Without this check the registration would then
    // complete and install a live endpoint and a live token for a session that
    // no longer exists, contradicting this class's own "the token leaves memory
    // first" invariant and leaving both until app quit.
    if (this.cancelled.has(sessionId)) {
      this.opts.log.info('bus endpoint discarded — the session was torn down while it was opening', {
        sessionId,
      });
      try {
        server.close();
      } catch {
        /* nothing to close */
      }
      this.removeTokenFile(sessionId);
      this.removeSocketFile(pipePath);
      throw new Error('the session was torn down while its bus endpoint was opening');
    }

    this.bySession.set(sessionId, { token, server, endpoint, sockets, inFlight: 0 });
    this.byToken.set(token, sessionId);
    this.opts.log.info('bus endpoint up', { sessionId });
    return endpoint;
  }

  /**
   * Close this session's endpoint and kill its token.
   *
   * Order matters, and it is `HookListener.unregisterSession`'s: the token
   * leaves memory FIRST, so nothing can authenticate for the moments the
   * listener takes to close. Everything after that is hygiene.
   */
  unregisterSession(sessionId: string): void {
    // Mark FIRST, and unconditionally. A teardown that arrives while
    // `openEndpoint` is awaiting `listen` finds nothing in `bySession` and
    // would otherwise be a silent no-op that the in-flight registration then
    // undoes by installing a live endpoint for a dead session.
    if (this.pending.has(sessionId)) this.cancelled.add(sessionId);
    const reg = this.bySession.get(sessionId);
    if (!reg) return;
    this.byToken.delete(reg.token);
    this.bySession.delete(sessionId);
    try {
      reg.server.close();
    } catch (err) {
      this.opts.log.warn('could not close the bus endpoint', { sessionId, error: errorText(err) });
    }
    // `close()` stops new connections but leaves established ones running, and
    // a child mid-call would otherwise hold the handle open indefinitely. It
    // gets the dead-host path, which is a path it is built for. THIS session's
    // connections only — a sibling mid-call is none of this teardown's business.
    for (const sock of reg.sockets) sock.destroy();
    this.removeTokenFile(sessionId);
    this.removeSocketFile(reg.endpoint.pipePath);
  }

  /**
   * Give back what `attachSession` took, for a session that never started.
   *
   * Deliberately the same body as `unregisterSession` and deliberately a
   * different NAME — exactly the shape `HookListener.releaseHookSettings` has
   * over its own `unregisterSession`, and for the same reason: a session dies
   * the same death whether it ran or never got off the ground, but the CALLER
   * is answering a different question, and a call site reading
   * `unregisterSession` inside `abandonStart` invites "was this session ever
   * registered?" every time it is read.
   *
   * Idempotent and safe for an id that never attached, which is what makes it
   * callable from a cleanup path that cannot know how far the start got.
   */
  releaseSession(sessionId: string): void {
    this.unregisterSession(sessionId);
  }

  /** Every endpoint down. Called on app quit. */
  stop(): void {
    for (const sessionId of [...this.bySession.keys()]) this.unregisterSession(sessionId);
  }

  /** The endpoint for a session, if it has one — i.e. one that is really listening. */
  endpointFor(sessionId: string): BusEndpoint | null {
    return this.bySession.get(sessionId)?.endpoint ?? null;
  }

  /**
   * Attach this session to the bus and hand back how to launch its server
   * (P2-E11-03) — SYNCHRONOUSLY, which is the whole point.
   *
   * ── WHY THIS DOES NOT AWAIT `registerSession` ──────────────────────────────
   *
   * Its only caller runs inside `SessionManager.create`, which is synchronous
   * end to end and must stay that way. `sessions/ipc.ts` documents one reason
   * (no `await` between `bindLive` and `persist.upsert`, or the renderer pulls a
   * live binding whose card is not written yet); planning #763 found a worse
   * one — an `await` anywhere before `create` lets two lazy-spawn calls both
   * pass the reap, which breaks ONE LIVE SESSION PER CARD (P2-E15-08), and the
   * grid's spawn effect firing twice on remount is an ordinary path, not a
   * contrived one.
   *
   * So the registration is STARTED here and not waited on. That is sound rather
   * than hopeful, for two reasons that are both properties of merged code:
   *
   *   1. The endpoint's paths are DERIVED, not discovered (`busEndpointFor`), so
   *      the config can name them before anything listens.
   *   2. The child does not connect at spawn. `pipe-client.ts` reads the token
   *      file and dials inside `askHost` — at the first TOOL CALL, seconds
   *      later at the very least — while the promise below settles on the next
   *      tick of the loop.
   *
   * ── AND WHY A FAILURE STILL RETURNS A LAUNCH ───────────────────────────────
   *
   * `registerSession` rejects rather than resolving null (#762's deliberate
   * choice: only the caller knows whether a session should still start). It is
   * caught here and the session gets its config anyway, because the alternative
   * failure modes are worse than the one this leaves. A bus that never opened
   * makes `list_sessions` answer with a readable error — the dead-host path
   * #762 built and timed — whereas withholding the config would make the tool
   * VANISH, and an agent cannot report the absence of something it was never
   * offered. P6: our breakage degrades the session, it does not shape it.
   */
  attachSession(sessionId: string): BusLaunch | null {
    let launch: BusLaunch;
    try {
      // Throws only if the compiled server is missing (`busServerPath`), which
      // is a broken build, not a runtime condition — and is exactly the case
      // where attaching nothing is right: there is no server to reach.
      // A plain pass-through: `busLaunch`'s default parameter fires exactly when
      // this is `undefined`, so production resolves for real. (An earlier
      // version spread a conditional array here to "avoid passing undefined on",
      // which review correctly called a no-op with an incorrect comment
      // attached — the worst kind, since it invites the next reader to preserve
      // a subtlety that was never there.)
      launch = busLaunch(
        sessionId,
        busEndpointFor(this.opts.stateDir, sessionId),
        this.opts.busServerPath
      );
    } catch (err) {
      this.opts.log.error('the session bus could not be attached', {
        sessionId,
        error: errorText(err),
      });
      return null;
    }
    void this.registerSession(sessionId).catch((err: unknown) => {
      // The session is already starting by the time this lands. Nothing to
      // unwind and nobody to tell but the log — the agent finds out the honest
      // way, by calling a tool that answers with a reason.
      //
      // A TEARDOWN THAT RACED THE OPEN IS NOT A FAULT. `openEndpoint` rejects
      // with this exact message when `unregisterSession` arrived mid-flight,
      // which is an ordinary restart, so logging it at `error` would put
      // "this session has no siblings" in front of the user on a path where
      // nothing went wrong (review of #763).
      const cancelled = errorText(err).includes('torn down while its bus endpoint was opening');
      const level = cancelled ? 'info' : 'error';
      this.opts.log[level](
        cancelled
          ? 'bus attach abandoned — the session was torn down while it was opening'
          : 'the session bus endpoint failed to open — this session has no siblings',
        { sessionId, error: errorText(err) }
      );
    });
    return launch;
  }

  /**
   * How many connections this session's endpoint is currently holding.
   *
   * Exists because the reclaim below is otherwise UNOBSERVABLE from outside.
   * The first version of its test watched the client for a 'close' — which a
   * client cannot see: an `allowHalfOpen` socket stays up by its own choice no
   * matter what the peer does, so the assertion could never pass on posix and
   * the test failed on its first-ever run (Linux CI; it is `runIf(posix)` and
   * had been skipped on Windows). The thing that actually matters is that the
   * HOST let go of the handle, and that is what this reports.
   */
  connectionCount(sessionId: string): number {
    return this.bySession.get(sessionId)?.sockets.size ?? 0;
  }

  /** Admitted requests whose work has not settled (#772). Observability, for
   *  the same reason `connectionCount` exists: the bound is otherwise visible
   *  only as refusals, which cannot show a slot that was never given back. */
  inFlightCount(sessionId: string): number {
    return this.bySession.get(sessionId)?.inFlight ?? 0;
  }

  private removeTokenFile(sessionId: string): void {
    try {
      fs.unlinkSync(busTokenPath(this.opts.stateDir, sessionId));
    } catch (err) {
      // ENOENT is ordinary — a session torn down before it ever registered, or
      // one whose whole state directory `SessionManager` already removed (#290).
      // A crash leaves the file behind, and it is INERT: tokens live in memory,
      // so nothing on disk can authenticate against a process that is gone, and
      // #290's directory sweep takes it in the end. That is why there is no
      // start-up sweep here to match `HookListener`'s (#282).
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.opts.log.warn('could not remove the bus token file', { sessionId, error: errorText(err) });
      }
    }
  }

  private removeSocketFile(pipePath: string): void {
    // Windows named pipes are kernel objects — the last handle closing drops
    // them and there is no file to unlink. A unix socket leaves a real file
    // that would block the next `bind` on the same derived name, which is
    // exactly what a session restart does.
    if (process.platform === 'win32') return;
    try {
      fs.unlinkSync(pipePath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.opts.log.warn('could not remove the bus socket file', { error: errorText(err) });
      }
    }
  }

  /**
   * Serve one child connection: authenticate, answer ONCE, close.
   *
   * ONE REQUEST PER CONNECTION, enforced rather than assumed. This used to keep
   * reading after `reply()`, and all three consequences were real: a child that
   * pipelined N lines in one chunk ran N synchronous `listSessions()` calls on
   * Electron's MAIN THREAD; the second `reply()` was a write-after-end, which
   * emits `'error'`, which the handler below turns into `destroy()` — and
   * `destroy` discards buffered writes, so the reply we had already sent could
   * be truncated into exactly the bare close that `reply()` exists to avoid;
   * and each `reply()` added another `'close'` listener, so past ten the app
   * logged a MaxListeners warning out of main. The oversized-line path walked
   * straight through all of it, passing only because a 45-byte reply usually
   * flushes before the next chunk arrives.
   */
  private serve(sessionId: string, sock: net.Socket, sockets: Set<net.Socket>): void {
    sockets.add(sock);
    sock.on('close', () => sockets.delete(sock));
    // A child that dies mid-write is not the host's problem, but an unhandled
    // 'error' on a socket is a process-level crash.
    sock.on('error', () => sock.destroy());

    // AN IDLE DEADLINE, because a raw `net.Server` has none. The precedent this
    // mirrors got it for free: `HookListener` is an `http.Server`, which brings
    // `headersTimeout`/`requestTimeout` defaults with it. A connection that
    // opens and never sends a byte would otherwise sit in `sockets` until the
    // session ends — and the endpoint is reachable by any process running as
    // this user, which is precisely the case worth bounding.
    sock.setTimeout(this.opts.idleTimeoutMs ?? IDLE_TIMEOUT_MS);
    sock.on('timeout', () => {
      this.opts.log.debug('bus connection idle — dropping it', { sessionId });
      sock.destroy();
    });

    const reader = new LineReader(MAX_LINE_BYTES);
    sock.setEncoding('utf8');
    let replied = false;
    sock.on('data', (chunk: string) => {
      if (replied) return;
      for (const line of reader.feed(chunk)) {
        replied = true;
        // `pause` before the answer: nothing after the first complete request
        // on this connection is ours to act on, and a paused socket cannot
        // deliver another 'data' event while we are answering this one.
        sock.pause();
        // THE IDLE DEADLINE IS DONE ITS JOB — SWAP IT, DO NOT DROP IT (#764).
        // It exists to bound a connection that opens and never sends a byte,
        // and this one has now sent a whole request. Left as it was it becomes
        // something else entirely once `answer` can await: `get_session_diff`
        // shells out to `git diff` against a folder ANOTHER AGENT is writing,
        // and a socket with no traffic on it is exactly what a slow diff looks
        // like — so `destroy()` mid-answer would reach the model as
        // "switchboard could not be reached", a confident wrong answer about
        // our own availability for a request that was about to succeed.
        //
        // ⚠️ The first cut of this cleared the deadline outright
        // (`setTimeout(0)`), which review correctly called a hole rather than a
        // fix: between reading a request and writing a reply the host then had
        // NO bound at all, so a query that never settles — a wedged `git`, an
        // unresponsive filesystem — held a socket and a promise until the app
        // quit, and anything that could read the token could do it on purpose.
        // The right answer is a longer, differently-motivated deadline, not
        // none. `answerAndReply` owns what happens when it fires.
        sock.setTimeout(this.opts.answerBackstopMs ?? ANSWER_BACKSTOP_MS);
        void this.answerAndReply(sessionId, sock, line);
        return;
      }
      if (reader.hasOverflowed()) {
        this.opts.log.warn('bus client exceeded the frame limit — dropping it', { sessionId });
        replied = true;
        sock.pause();
        this.reply(sock, { ok: false, reason: 'the request was too large' });
      }
    });
  }

  /**
   * Await the answer, then reply — if there is still anybody to reply to.
   *
   * ── THE ORDERING QUESTION #762 LEFT TO #764 ─────────────────────────────────
   *
   * `answer` became async here, and an await opens a window that did not exist
   * before: between the request arriving and the reply being written, the
   * session can be torn down (`unregisterSession` destroys every socket on its
   * endpoint) or the child can give up on its own 5-second deadline and destroy
   * its end. Both are ORDINARY, not exotic — a restart during a long diff is
   * the daily case.
   *
   * Writing to a destroyed socket is not a throw `reply`'s try/catch would
   * catch; it is an asynchronous `'error'` event, which the handler in `serve`
   * turns into another `destroy()`, and the log line it leaves behind describes
   * a fault that did not happen. So the socket is checked after the await
   * rather than after the fact.
   *
   * `answer` never rejects by contract — every arm catches — but this catches
   * anyway, because that contract belongs to a method a future op will edit and
   * an unhandled rejection out of Electron main is a worse way to find out.
   */
  private async answerAndReply(sessionId: string, sock: net.Socket, line: string): Promise<void> {
    let reply: HostReply;
    try {
      reply = await this.withDeadline(sessionId, this.answer(sessionId, line));
    } catch (err) {
      this.opts.log.error('bus answer threw', { sessionId, error: errorText(err) });
      // `uncertain`: a throw says nothing about how far a WRITE got.
      reply = { ok: false, reason: 'switchboard could not answer this request', uncertain: true };
    }
    if (sock.destroyed) {
      // Not a warning. The child hanging up is how a cancelled tool call looks
      // from here, and a session torn down mid-call is a restart.
      this.opts.log.debug('bus client went away before its answer was ready', { sessionId });
      return;
    }
    this.reply(sock, reply);
  }

  /**
   * Bound our own answer, and SAY SO rather than going quiet.
   *
   * Resolving to a refusal instead of rejecting is the point: the alternative
   * is letting the socket backstop destroy the connection, which reaches the
   * child as a bare close and reaches the model as "the host closed the
   * connection without answering" — true, and useless. This says which
   * operation ran long, from the only layer that knows.
   *
   * ⚠️ It does NOT cancel the work. `execFile` is already running and will
   * finish or hang on its own; what this bounds is how long the socket, the
   * connection slot and the agent's turn are held hostage to it. Killing the
   * child git is a bigger question than this item, and pretending otherwise in
   * a comment is how the next reader stops looking.
   */
  private withDeadline(sessionId: string, work: Promise<HostReply>): Promise<HostReply> {
    const ms = this.opts.answerDeadlineMs ?? ANSWER_DEADLINE_MS;
    return new Promise<HostReply>((resolve) => {
      const timer = setTimeout(() => {
        this.opts.log.warn('a bus answer exceeded its deadline', { sessionId, ms });
        resolve({
          ok: false,
          reason: `switchboard took longer than ${Math.round(ms / 1000)}s to gather this and gave up`,
          // Unreachable for a send today — `DELIVERY_ACK_TIMEOUT_MS` (8 s)
          // settles first — and marked anyway, because "today" is an ordering
          // of two constants in two files, not a property of this code.
          uncertain: true,
        });
      }, ms);
      timer.unref?.();
      work.then(
        (reply) => {
          clearTimeout(timer);
          resolve(reply);
        },
        (err: unknown) => {
          clearTimeout(timer);
          this.opts.log.error('bus answer rejected', { sessionId, error: errorText(err) });
          resolve({ ok: false, reason: 'switchboard could not answer this request', uncertain: true });
        }
      );
    });
  }

  /**
   * Answer, or REFUSE WITH A REASON and hang up.
   *
   * Refusing in silence would be marginally tidier from a security point of
   * view and is the wrong trade: the child would then wait out its full
   * deadline for a verdict we already reached, which is the stall this channel
   * is built to avoid. Say no, immediately, and drop the connection.
   *
   * ASYNC SINCE #764, which is what `get_session_diff` costs: it shells out to
   * git. Everything before the dispatch at the foot of this method is still
   * synchronous and still runs before any await — parse, authenticate, version,
   * vocabulary, and since #772 the in-flight bound — so a request that is going
   * to be refused is refused in the same tick it arrived in, and only a request
   * we are actually going to answer can hold the connection open.
   * `answerAndReply` owns what the await window costs.
   */
  private async answer(sessionId: string, line: string): Promise<HostReply> {
    let req: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(line);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object');
      req = parsed as Record<string, unknown>;
    } catch {
      this.opts.log.warn('bus request unparseable', { sessionId });
      return { ok: false, reason: 'the request could not be read' };
    }

    const caller = this.callerFor(req.token);
    if (!caller) {
      this.opts.log.warn('bus request rejected: invalid token', { sessionId });
      return { ok: false, reason: 'not authorized' };
    }
    // The token is valid but belongs to a DIFFERENT session than the endpoint
    // it arrived on. Not reachable today — each endpoint's name is a digest of
    // its own session id — but "reachable today" is not the property worth
    // relying on when the answer would be another session's data. Both facts
    // have to agree.
    if (caller !== sessionId) {
      this.opts.log.error('bus token presented on another session endpoint', {
        sessionId,
        callerId: caller,
      });
      return { ok: false, reason: 'not authorized' };
    }

    // The version stamp, actually READ. It was decorative until review pointed
    // out nothing inspected it — a stamp no receiver checks is a compatibility
    // story rather than a compatibility mechanism, and #764 was going to widen
    // the payload and discover the gate had never existed. Checked AFTER auth,
    // so an unauthenticated client learns nothing about our versioning.
    if (req.v !== CHANNEL_VERSION) {
      this.opts.log.warn('bus request with an unknown channel version', { sessionId, version: req.v });
      return { ok: false, reason: `unsupported bus protocol version: ${String(req.v)}` };
    }

    if (!isBusOp(req.op)) {
      return { ok: false, reason: `unknown request: ${String(req.op)}` };
    }
    const op = req.op;
    // TORN DOWN WHILE THIS WAS IN THE PIPE. Cheap, and it matters more now that
    // an answer can read a 4 MB transcript or shell out to git: without it a
    // session ending mid-request still pays for the whole answer, for a socket
    // that is already gone.
    const reg = this.bySession.get(sessionId);
    if (!reg) {
      return { ok: false, reason: 'this session is shutting down' };
    }

    // ── THE IN-FLIGHT BOUND (#772) ─────────────────────────────────────────
    //
    // `list_sessions` IS EXEMPT (#772 review). It is a map over an in-memory
    // list — refusing it saves the main thread nothing — and it is how an agent
    // gets its bearings, so it is the one call that should still answer when
    // four slow ones are holding the rest.
    if (op === 'list_sessions') return this.dispatch(sessionId, caller, op, req);

    // Checked LAST among the refusals, so a request that was going to be
    // refused anyway never costs a slot, and a refusal here is never `uncertain`:
    // nothing was started, so for a send "NOT delivered" is simply true.
    if (reg.inFlight >= MAX_IN_FLIGHT_PER_SESSION) {
      this.opts.log.warn('bus request refused — this endpoint is at its in-flight bound', {
        sessionId,
        op,
        inFlight: reg.inFlight,
      });
      // Written to the AGENT, which reads it after the child's per-tool prefix
      // ("Your message was NOT delivered: …"). "You" rather than "this session",
      // which next to a sibling's name reads as being about the sibling; and
      // it names subagents because they are the ordinary way to get here.
      return {
        ok: false,
        reason:
          `you already have ${reg.inFlight} requests to switchboard in progress (from this ` +
          'session or its subagents), so this one was not started — wait for one of them to ' +
          'finish, then try again',
      };
    }
    reg.inFlight++;
    // Given back exactly once — by the work settling, or by the ceiling below,
    // whichever comes first.
    let released = false;
    const release = (): void => {
      if (released) return;
      released = true;
      reg.inFlight--;
    };
    // A CEILING ON THE SLOT (#772 review). Holding it until the work settles
    // is right — but "the work settles" is a property of every dependency under
    // it, and one that never does (a git stuck in the kernel on a dead network
    // share survives even a kill; a future op's bug) would hold the slot for
    // the life of the session. Four of those and this session's bus refuses
    // everything, for ever, telling the agent to wait for something that will
    // never finish. So past the socket's own backstop the slot is written off,
    // loudly: by then the answer went out long ago and nothing is waiting on it.
    const ceiling = setTimeout(() => {
      this.opts.log.error('a bus request is still running past its backstop — giving its slot back', {
        sessionId,
        op,
      });
      release();
    }, this.opts.answerBackstopMs ?? ANSWER_BACKSTOP_MS);
    ceiling.unref?.();
    try {
      // ⚠️ THE YIELD IS WHAT MAKES THE BOUND REAL FOR THE SYNC READ. Without
      // it this counter could never pass 1 for `get_session_output`: that
      // answer is synchronous, so each request would take its slot, do all its
      // work and give the slot back inside its own 'data' event — and libuv
      // runs every ready socket's 'data' in ONE poll phase, back to back. That
      // is exactly the 186 ms stall #772 measured, and a counter that never
      // trips would have sat on top of it looking like a fix. Deferring to the
      // check phase means every request that arrived in the same turn is
      // COUNTED before any of them runs, so the fifth is refused instead of
      // queued behind four others on the main thread.
      await new Promise<void>((resolve) => setImmediate(resolve));
      // The session can end during that turn, same as during any other await —
      // AND COME BACK: `listen` on a pipe settles on the next tick, so a restart
      // (unregister, register) fits inside one yield. `has` would then see the
      // NEW registration and run this request, which arrived on the old one's
      // now-destroyed socket. Identity, not membership (#772 review).
      if (this.bySession.get(sessionId) !== reg) {
        return { ok: false, reason: 'this session is shutting down' };
      }
      return await this.dispatch(sessionId, caller, op, req);
    } finally {
      // ON SETTLE, NOT ON ANSWER. `withDeadline` can reply "gave up" while the
      // work is still running; releasing then would let a retry start a
      // second `git` beside the first, and a wedged repository would collect
      // one per retry. The slot tracks WORK. It is bounded because every piece
      // of work under it is — the transcript read is synchronous, `git` is
      // killed at `DIFF_BUDGET_MS`, a send settles at its ack deadline — and
      // the ceiling above is for the day one of those stops being true.
      //
      // `reg`, the registration this request was ADMITTED on — never a fresh
      // lookup, which after a restart would decrement the new one.
      clearTimeout(ceiling);
      release();
    }
  }

  /** Run one admitted request. Only `answer` calls this, inside its slot. */
  private async dispatch(
    sessionId: string,
    caller: string,
    op: BusOp,
    req: Record<string, unknown>
  ): Promise<HostReply> {
    // The MCP tool's own arguments, exactly as the model wrote them. NOT
    // validated here beyond being an object: `SessionQueries.resolve` type-
    // guards `ref` itself and refuses with a reason an agent can act on, and a
    // second validator at this layer would be a second answer to one question —
    // the drift `queries.ts` exists to prevent.
    const args = req.args && typeof req.args === 'object' && !Array.isArray(req.args)
      ? (req.args as Record<string, unknown>)
      : {};
    // A CAST OVER A GUARD WE DELIBERATELY DO NOT WRITE. `ref` really can be a
    // number, an object or absent — it is JSON a language model composed — and
    // `SessionQueries.resolve` type-guards it there, refusing with a reason
    // that names the sessions which DO exist. A second check here would refuse
    // with a worse reason and put one question's answer in two places.
    const ref = args[SESSION_ARG] as string;

    // #761's module owns every answer and every cap; this is transport, not
    // policy. The queries never throw by contract — the try is because that
    // contract belongs to a module this one does not own, and a throw here
    // would take down Electron main from a child's request.
    try {
      switch (op) {
        case 'list_sessions': {
          // `listTargets`, not `listSessions` (issue 2002): cards with no
          // session running are listed too, by card id, because a message to
          // one waits on its card. The read tools still resolve live only.
          const result = this.opts.queries.listTargets();
          if (!result.ok) return { ok: false, reason: result.reason };
          return { ok: true, callerId: caller, sessions: result.value };
        }
        case 'get_session_output': {
          // `lastN` goes through UNTOUCHED, including when it is absent or
          // nonsense. `sessionOutput` clamps it to `MAX_LAST_N` and falls back
          // to `DEFAULT_LAST_N`, and doing any of that here would put the cap
          // in two places — which is the one thing #761's done-when forbids and
          // the reason "thin" is this item's requirement rather than its taste.
          const result = this.opts.queries.sessionOutput(ref, args.lastN as number | undefined);
          if (!result.ok) return { ok: false, reason: result.reason };
          return { ok: true, callerId: caller, output: result.value };
        }
        case 'get_session_diff': {
          // THE ONLY AWAIT ON THIS PATH, and the reason the method is async.
          const result = await this.opts.queries.sessionDiff(ref);
          if (!result.ok) return { ok: false, reason: result.reason };
          return { ok: true, callerId: caller, diff: result.value };
        }
        case 'get_session_context': {
          // THE LEVEL GOES THROUGH UNTOUCHED, exactly as `lastN` does above and
          // for the same reason: the vocabulary, the default and the refusal
          // that names the valid words all live in the query core. Defaulting it
          // here would put the default in two places, and the day §5.5's changed,
          // the bus would keep handing out the old one.
          //
          // SYNCHRONOUS, and deliberately not on `SLOW_TOOLS`: the package is a
          // bounded two-window read measured at 9–11 ms on a 7.37 MB transcript.
          // What it IS subject to is the in-flight bound above — which is what
          // `sessionContext`'s own doc comment says this item is for, since a
          // burst of these is the one traffic shape that could stall main.
          const result = this.opts.queries.sessionContextFor(ref, args[DETAIL_ARG]);
          if (!result.ok) return { ok: false, reason: result.reason };
          return { ok: true, callerId: caller, context: result.value };
        }
        case 'blackboard_publish': {
          // `caller`, FROM THE TOKEN — never anything the child said about
          // itself. It is the attribution every future reader of this note will
          // be shown, so it is the one argument here that must not be a claim.
          // The key and the value go through untouched: `Blackboard` owns every
          // cap and every refusal, for the reason `ref` is not validated here.
          const result = this.opts.blackboard.publish(caller, args[KEY_ARG], args[VALUE_ARG]);
          if (!result.ok) return { ok: false, reason: result.reason };
          return { ok: true, callerId: caller, published: result.value };
        }
        case 'blackboard_read': {
          // ABSENT KEY IS THE DISCOVERY CALL, not a malformed read — §5.4's
          // "how does an agent that joined late find out what is there". Only
          // `undefined` takes that branch: a key that is present but wrong
          // (a number, an empty string) must reach the policy and be REFUSED
          // there, because silently listing the board for it would answer a
          // question the agent did not ask.
          const key = args[KEY_ARG];
          const result = key === undefined ? this.opts.blackboard.list() : this.opts.blackboard.read(key);
          if (!result.ok) return { ok: false, reason: result.reason };
          const board = Array.isArray(result.value)
            ? { kind: 'list', rows: result.value }
            : { kind: 'entry', ...result.value };
          return { ok: true, callerId: caller, board };
        }
        case 'blackboard_remove': {
          // `caller`, FROM THE TOKEN — and RECORDED, NEVER CHECKED. Every
          // session may remove every key, the same reach cross-session overwrite
          // already has, so nothing here compares the token to the note's
          // publisher. What the caller is for is the TOMBSTONE: a later reader
          // of that key is told who took it off, which is the half of #861's
          // legibility that does not reach the session that did the removing.
          // Attribution is therefore a property rather than a claim here for
          // `blackboard_publish`'s reason, even though nothing is gated on it.
          //
          // The key goes through untouched: `Blackboard` owns every guard, for
          // the reason `ref` is not validated here.
          const result = this.opts.blackboard.remove(caller, args[KEY_ARG]);
          if (!result.ok) return { ok: false, reason: result.reason };
          return { ok: true, callerId: caller, removal: result.value };
        }
        case 'set_session_note': {
          // `caller`, FROM THE TOKEN, and that IS the whole permission model: a
          // session can write exactly one note, its own, and there is no
          // argument through which it could name another (#1544).
          const result = this.opts.notes.set(caller, args[NOTE_TEXT_ARG]);
          if (!result.ok) return { ok: false, reason: result.reason };
          return { ok: true, callerId: caller, note: result.value };
        }
        case 'set_waiting_note': {
          // `caller` from the token, for `set_session_note`'s reason (#1544)
          const result = this.opts.notes.setWaiting(caller, args[NOTE_TEXT_ARG]);
          if (!result.ok) return { ok: false, reason: result.reason };
          return { ok: true, callerId: caller, note: result.value };
        }
        case 'start_session': {
          // `caller` from the TOKEN: it is who the new session is started by,
          // and whose repository bounds where it may run. The arguments go
          // through untouched; `StartedSessions` owns every check.
          const result = await this.opts.starts.start(caller, args);
          if (!result.ok) return { ok: false, reason: result.reason };
          return { ok: true, callerId: caller, start: result.value };
        }
        case REPORT_TOOL:
        case OLD_REPORT_TOOL: {
          // `caller` from the TOKEN, and that is the whole permission model:
          // a session can only report for itself.
          const result = this.opts.starts.report(caller, args[REPORT_OUTCOME_ARG], args[REPORT_SUMMARY_ARG]);
          if (!result.ok) return { ok: false, reason: result.reason };
          return { ok: true, callerId: caller, report: result.value };
        }
        case 'close_session': {
          // `caller` from the TOKEN: a session can only close one IT started,
          // and `StartedSessions` owns that check and every other (#1844).
          const result = await this.opts.starts.close(caller, ref, args);
          if (!result.ok) return { ok: false, reason: result.reason };
          return { ok: true, callerId: caller, close: result.value };
        }
        // The PM's tools (issue 2143). `caller` from the TOKEN decides whose
        // job and whose item: `PmSessions` refuses a caller with the wrong role,
        // and there is no argument through which one could name another's.
        case 'start_job': {
          const result = await this.opts.pm.startJob(caller, args);
          if (!result.ok) return { ok: false, reason: result.reason };
          return { ok: true, callerId: caller, told: result.value };
        }
        case 'update_job': {
          const result = await this.opts.pm.updateJob(caller, args);
          if (!result.ok) return { ok: false, reason: result.reason };
          return { ok: true, callerId: caller, told: result.value };
        }
        case 'add_items': {
          const result = this.opts.pm.addItems(caller, args);
          if (!result.ok) return { ok: false, reason: result.reason };
          return { ok: true, callerId: caller, added: result.value };
        }
        case 'update_item': {
          const result = this.opts.pm.updateItem(caller, args);
          if (!result.ok) return { ok: false, reason: result.reason };
          return { ok: true, callerId: caller, item: result.value };
        }
        case 'merge_item': {
          const result = await this.opts.pm.mergeItem(caller, args);
          if (!result.ok) return { ok: false, reason: result.reason };
          return { ok: true, callerId: caller, told: result.value };
        }
        case 'end_item': {
          const result = this.opts.pm.endItem(caller, args);
          if (!result.ok) return { ok: false, reason: result.reason };
          return { ok: true, callerId: caller, ended: result.value };
        }
        case 'read_job': {
          const result = this.opts.pm.readJob(caller, args);
          if (!result.ok) return { ok: false, reason: result.reason };
          return { ok: true, callerId: caller, job: result.value };
        }
        case 'set_item_stage': {
          const result = this.opts.pm.setItemStage(caller, args);
          if (!result.ok) return { ok: false, reason: result.reason };
          return { ok: true, callerId: caller, stage: result.value };
        }
        case 'command_result': {
          const result = this.opts.pm.commandResult(caller, args);
          if (!result.ok) return { ok: false, reason: result.reason };
          return { ok: true, callerId: caller, result: result.value };
        }
        case 'send_to_session': {
          // `caller`, from the TOKEN — never anything the child said about
          // itself. It is who the message will be attributed to in the target's
          // composer, so it is the one argument here that must not be a claim.
          // The message itself goes through untouched; `SiblingDelivery` owns
          // every check on it, for the reason `ref` is not validated here.
          const result = await this.opts.delivery.send(caller, ref, args[MESSAGE_ARG]);
          if (!result.ok) return { ok: false, reason: result.reason };
          return { ok: true, callerId: caller, delivery: result.value };
        }
        default: {
          // Exhaustive over `BusOp` — `isBusOp` gated it above, so TypeScript
          // narrows `op` to `never` here. A word added to `BUS_OPS` with no case
          // for it is therefore a COMPILE error rather than a tool that reaches
          // the host and is told it does not exist.
          const unhandled: never = op;
          return { ok: false, reason: `unknown request: ${String(unhandled)}` };
        }
      }
    } catch (err) {
      this.opts.log.error('session query threw on the bus path', { sessionId, op, error: errorText(err) });
      // `uncertain` for the reason the deadline's refusal carries it: a throw
      // after a successful submit is a write that WENT, reported as a failure.
      return { ok: false, reason: `switchboard could not answer ${op}`, uncertain: true };
    }
  }

  /**
   * Resolve a presented token to a session id, in constant time.
   *
   * `timingSafeEqual` over every live token rather than a map lookup: a `Map`
   * hit/miss is not constant-time, and the tokens are 32 bytes of randomness
   * guarding another session's transcript contents. The loop is over live
   * sessions — tens — on a path a child hits once per tool call.
   *
   * DELIBERATELY UNLIKE `hook-listener.ts`'s `this.tokens.get(token)`, which is
   * a plain map lookup. That is not an oversight there or an inconsistency
   * here: a hook token gates *status events about your own session*, this one
   * gates *reading another session's work*. Noting the divergence so it does
   * not later read as an accident and get "tidied" into a lookup.
   */
  private callerFor(presented: unknown): string | null {
    if (typeof presented !== 'string' || presented === '') return null;
    const given = Buffer.from(presented);
    let found: string | null = null;
    for (const [token, sessionId] of this.byToken) {
      const known = Buffer.from(token);
      // Length is not a secret and `timingSafeEqual` throws on a mismatch.
      if (known.length !== given.length) continue;
      if (crypto.timingSafeEqual(known, given)) found = sessionId;
    }
    return found;
  }

  /**
   * One request, one reply, one connection.
   *
   * `end(payload)` rather than `write` then `destroy`: `destroy` tears the
   * socket down without waiting for the write to flush, so a refusal could be
   * delivered as a bare close — and a bare close is indistinguishable, at the
   * child, from a host that died. The child would then report "the host closed
   * the connection without answering" for a request we in fact answered
   * precisely. `end` flushes, then FINs.
   */
  private reply(sock: net.Socket, reply: HostReply): void {
    try {
      sock.end(JSON.stringify(reply) + '\n');
    } catch (err) {
      this.opts.log.debug('bus reply could not be written', { error: errorText(err) });
      sock.destroy();
      return;
    }
    // `end` is a HALF-close: we have sent our FIN, and a peer that never sends
    // its own leaves this socket held open indefinitely. A well-behaved child
    // destroys the moment it has read its answer, so this only ever fires for
    // one that does not — which is exactly the case worth bounding, since the
    // endpoint is reachable by any process running as this user.
    //
    // POSIX ONLY IN PRACTICE, measured 2026-09-08: on a Windows named pipe the
    // server socket fully closes ~67ms after `end()` even against a peer that
    // is `allowHalfOpen` and never closes, so 'close' clears this timer before
    // it can fire. Kept unconditional anyway — a platform check here would be a
    // second place for the two behaviours to drift, and an unfired timer costs
    // nothing.
    const reclaim = setTimeout(() => sock.destroy(), this.opts.replyLingerMs ?? REPLY_LINGER_MS);
    reclaim.unref?.();
    sock.on('close', () => clearTimeout(reclaim));
  }
}
