// P2-E18-05 — session status and lifecycle from the stream.
import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { cleanupTempDirs, tempDir } from '../../test-temp-dirs';
import { SessionManager, StatusChange } from './session-manager';
import { transition } from './state-machine';
import { streamStatusEvent } from './stream-status';
import { claudeEvents, translateClaudeFrame } from '../providers/claude-events';
import { claudeControls } from '../providers/claude-controls';
import type { SessionEvent } from './state-machine';
import { ContributionRegistry } from '../../shared/extensibility/registry';
import { MainContributions } from '../extensibility/contributions';
import { SessionTransport, TransportSpawnOptions } from '../transport/transport';
import type { TransportKind } from '../../shared/transport';
import { LogSink, createLogger } from '../log/logger';
import { StreamPermissions } from './stream-permissions';
import { EventFeed } from '../events/feed';

// ---- the mapper, pure -------------------------------------------------------
//
// Since #1286 the mapper reads NEUTRAL events and Claude's translator decides
// what each frame means. These cases keep the real frames and run them
// through both, which is the path the pump takes.
const statusOf = (frame: Record<string, unknown>): SessionEvent | null => {
  const out = (translateClaudeFrame(frame) ?? [])
    .map(streamStatusEvent)
    .filter((e): e is SessionEvent => e !== null);
  // one frame moves the status at most once — the property the mapper had
  // when it read frames itself
  expect(out.length).toBeLessThanOrEqual(1);
  return out[0] ?? null;
};

describe('streamStatusEvent — which messages mean anything (P2-E18-05)', () => {
  // THE trap. `system:init` reads like "the session started", and it is emitted
  // ONCE PER TURN (S-11: 4 turns -> 4 inits), ~10-20ms after a prompt WE sent.
  // A host that transitions on it re-initialises every single turn.
  it('system:init means NOTHING — it is a per-turn marker, not a session start', () => {
    expect(statusOf({ type: 'system', subtype: 'init', session_id: 'x' })).toBeNull();
  });

  it('other system subtypes are informational too', () => {
    expect(statusOf({ type: 'system', subtype: 'status' })).toBeNull();
    expect(statusOf({ type: 'system', subtype: 'commands_changed' })).toBeNull();
  });

  it('assistant output and deltas mean a turn is running', () => {
    expect(statusOf({ type: 'assistant' })).toEqual({
      kind: 'stream',
      signal: 'output',
      label: 'assistant',
    });
    expect(statusOf({ type: 'stream_event' })?.kind).toBe('stream');
  });

  it('result ends the turn, and carries its subtype', () => {
    expect(statusOf({ type: 'result', subtype: 'success' })).toEqual({
      kind: 'stream',
      signal: 'turn-end',
      label: 'result:success',
    });
  });

  // Issue 1962: the turn-end's `failed` flag reaches the manager, which tells
  // a late `Interrupt` hook from this turn's own by it. The frame is the one a
  // live 2.1.352 Stop ended with (spike/findings/1706-interrupt-hook.md).
  it('an interrupted turn ends FAILED, and only a failed end says so', () => {
    expect(statusOf({ type: 'result', subtype: 'error_during_execution', is_error: true })).toEqual({
      kind: 'stream',
      signal: 'turn-end',
      label: 'result:error_during_execution',
      failed: true,
    });
    expect(statusOf({ type: 'result', subtype: 'success', is_error: false })).not.toHaveProperty('failed');
  });

  it('a can_use_tool control request is a held permission', () => {
    expect(
      statusOf({ type: 'control_request', request: { subtype: 'can_use_tool' } })
    ).toEqual({ kind: 'permission-held' });
  });

  // hook_callback and mcp_message ride the same channel; treating every control
  // request as a permission would park a working session on needs-permission
  // with nothing to answer.
  it('other control requests do NOT touch status', () => {
    expect(
      statusOf({ type: 'control_request', request: { subtype: 'hook_callback' } })
    ).toBeNull();
    expect(
      statusOf({ type: 'control_request', request: { subtype: 'mcp_message' } })
    ).toBeNull();
    expect(statusOf({ type: 'control_request' })).toBeNull();
  });

  it('content and telemetry messages are not lifecycle signals', () => {
    for (const type of ['rate_limit_event', 'transcript_mirror', 'active_goal', 'keep_alive', 'user']) {
      expect(statusOf({ type })).toBeNull();
    }
  });

  it('a message with no type at all is ignored rather than throwing', () => {
    expect(statusOf({})).toBeNull();
    expect(statusOf({ type: 42 })).toBeNull();
  });
});

// ---- the transitions --------------------------------------------------------

describe('stream transitions (P2-E18-05)', () => {
  it('transport-ready promotes starting -> idle', () => {
    expect(transition('starting', { kind: 'transport-ready' })).toMatchObject({
      status: 'idle',
      changed: true,
    });
  });

  // A late or duplicated ready must never drag a running turn backwards.
  it('transport-ready does NOTHING once the session has moved on', () => {
    for (const from of ['working', 'needs-permission', 'done', 'idle'] as const) {
      expect(transition(from, { kind: 'transport-ready' }).changed).toBe(false);
    }
  });

  it('prompt-sent starts a turn, including out of done', () => {
    expect(transition('idle', { kind: 'prompt-sent' })).toMatchObject({ status: 'working' });
    expect(transition('done', { kind: 'prompt-sent' })).toMatchObject({ status: 'working' });
  });

  it('result ends the turn', () => {
    expect(transition('working', { kind: 'stream', signal: 'turn-end', label: 'result:success' })).toMatchObject({
      status: 'done',
    });
  });

  // A failed turn is FINISHED, not running. The error belongs in the feed, not
  // in a badge that says the session is still busy.
  it('an ERROR result also ends the turn', () => {
    expect(
      transition('working', { kind: 'stream', signal: 'turn-end', label: 'result:error_during_execution' })
    ).toMatchObject({ status: 'done' });
  });

  // S-11 watched a message written during a 150s stall get picked up 144s after
  // we resumed reading — a turn we never saw begin.
  it('output arriving revives a done session even with no prompt-sent', () => {
    expect(transition('done', { kind: 'stream', signal: 'output', label: 'assistant' })).toMatchObject({
      status: 'working',
    });
  });

  // An unknown FRAME never reaches the state machine at all since #1286: the
  // translator reports it (once per type) and drops it, so nothing can
  // transition on it — the same §5.26 posture, one layer earlier.
  it('an unknown stream frame is logged, never transitioned (§5.26 posture)', () => {
    const unknown: string[] = [];
    const translate = claudeEvents.createTranslator({ onUnknown: (t) => unknown.push(t) });
    expect(translate({ type: 'something_new' })).toEqual([]);
    expect(translate({ type: 'something_new' })).toEqual([]);
    expect(unknown).toEqual(['something_new']);
  });

  it('crashed stays terminal against stream traffic too', () => {
    expect(transition('crashed', { kind: 'stream', signal: 'output', label: 'assistant' }).changed).toBe(false);
    expect(transition('crashed', { kind: 'transport-ready' }).changed).toBe(false);
  });
});

// ---- the manager wiring -----------------------------------------------------

class MessageTransport implements SessionTransport {
  listeners = new Map<string, (m: Record<string, unknown>) => void>();
  exits = new Map<string, (c: number) => void>();
  spawn(opts: TransportSpawnOptions) {
    return {
      pid: 1,
      onExit: (l: (c: number) => void) => {
        this.exits.set(opts.id, l);
        return () => {};
      },
      onMessage: (l: (m: Record<string, unknown>) => void) => {
        this.listeners.set(opts.id, l);
        return () => {};
      },
      kill: () => {},
    };
  }
  remove(): void {}
  emit(id: string, m: Record<string, unknown>): void {
    this.listeners.get(id)?.(m);
  }
}

/** A PTY-shaped transport: bytes, no typed messages. */
class SilentTransport implements SessionTransport {
  spawn() {
    return { pid: 2, onExit: () => () => {}, kill: () => {} };
  }
  remove(): void {}
}

function registryFor(transport: TransportKind): ContributionRegistry<MainContributions> {
  const r = new ContributionRegistry<MainContributions>();
  r.register('provider-adapter', {
    manifest: { id: 'fake', displayName: 'Fake', version: '0', capabilities: ['sessions.spawn'] },
    // these sessions speak Claude's frames, so they declare its translator
    // (#1286) and its controls (#1287)
    capabilities: { events: claudeEvents, controls: claudeControls },
    buildSpawn: () => ({ command: 'cli', args: [], env: {}, transport }),
  });
  return r;
}

const identity = { title: 't', folder: 'C:/tmp/x', providerId: 'fake' };
const tick = (): Promise<void> => new Promise((r) => setImmediate(r));

let dir: string;
let stream: MessageTransport;
let changes: StatusChange[];

beforeEach(() => {
  dir = tempDir('sb-sl-');
  stream = new MessageTransport();
  changes = [];
});
afterEach(() => cleanupTempDirs()); // one per test, gone at the end of it (#213)

function streamManager(): SessionManager {
  const sink = new LogSink({ dir });
  const mgr = new SessionManager(
    registryFor('stream'),
    new SilentTransport(),
    createLogger(sink, 'sessions'),
    dir,
    { stream }
  );
  mgr.onStatusChange((c) => changes.push(c));
  return mgr;
}

describe('a stream session, end to end (P2-E18-05)', () => {
  // MEASURED (S-11): the CLI emits nothing between spawn and our first prompt,
  // so if readiness did not come from the spawn a session would sit on
  // 'starting' until the user typed.
  it('becomes idle on spawn, with no message from the CLI at all', () => {
    const mgr = streamManager();
    const rec = mgr.create(identity);

    expect(mgr.get(rec.id)!.status).toBe('idle');
    expect(changes[0].cause).toBe('transport-ready');
  });

  // The RETURNED record must already say idle. The renderer learns a session's
  // id from this response, so anything pushed before it lands is filtered out
  // for an id nobody knows yet — that is exactly how a stream card sat on
  // 'starting' for ever and grew a "start-up dialog" bar at 8s (#153
  // follow-up). A deferred transition is unobservable to the only consumer that
  // matters.
  it('the RETURNED record already reports idle, not starting', () => {
    const mgr = streamManager();
    expect(mgr.create(identity).status).toBe('idle');
  });

  // NOT MARKED READY WITHOUT A TYPED MESSAGE SAYING SO (#952 reworded it).
  //
  // The old name was "a PTY session is NOT marked ready this way — it still waits
  // for hooks", and a TUI was the example: it has to boot, and can stop on a trust
  // dialog, so `starting` is the honest answer until `SessionStart` says
  // otherwise. The transport is gone; the rule is not. A handle that emits no
  // typed messages cannot report readiness, and guessing on its behalf is the
  // thing this pins against.
  it('a session with no typed messages is NOT marked ready — it stays starting', () => {
    const sink = new LogSink({ dir });
    const mgr = new SessionManager(
      registryFor('stream'),
      new SilentTransport(),
      createLogger(sink, 'sessions'),
      dir
    );
    const rec = mgr.create(identity);
    // a TUI still has to boot, and can stop on a trust dialog: 'starting' is
    // the honest answer until SessionStart says otherwise
    expect(mgr.get(rec.id)!.status).toBe('starting');
  });

  it('walks idle -> working -> done across a whole turn', async () => {
    const mgr = streamManager();
    const rec = mgr.create(identity);
    await tick();

    mgr.apply(rec.id, { kind: 'prompt-sent' });
    expect(mgr.get(rec.id)!.status).toBe('working');

    stream.emit(rec.id, { type: 'system', subtype: 'init' });
    stream.emit(rec.id, { type: 'stream_event' });
    stream.emit(rec.id, { type: 'assistant' });
    expect(mgr.get(rec.id)!.status).toBe('working');

    stream.emit(rec.id, { type: 'result', subtype: 'success' });
    expect(mgr.get(rec.id)!.status).toBe('done');
  });

  // The headline trap at the end-to-end level. NOTE what actually guards it:
  // mapping init to `transport-ready` does NOT fail this test, because
  // `transport-ready` only promotes out of 'starting' — two independent
  // defences, and this one is the second. The test that catches a wrong mapping
  // directly is 'system:init means NOTHING' above. Recorded so nobody deletes
  // that one believing this covers it.
  it('three turns produce three inits and NO spurious transitions', async () => {
    const mgr = streamManager();
    const rec = mgr.create(identity);
    await tick();
    changes.length = 0;

    for (let i = 0; i < 3; i++) {
      mgr.apply(rec.id, { kind: 'prompt-sent' });
      stream.emit(rec.id, { type: 'system', subtype: 'init' }); // once per TURN
      stream.emit(rec.id, { type: 'assistant' });
      stream.emit(rec.id, { type: 'result', subtype: 'success' });
    }

    // exactly working/done per turn — no init-driven detour
    expect(changes.map((c) => `${c.from}->${c.to}`)).toEqual([
      'idle->working',
      'working->done',
      'done->working',
      'working->done',
      'done->working',
      'working->done',
    ]);
  });

  it('a can_use_tool request parks the session on needs-permission', async () => {
    const mgr = streamManager();
    const rec = mgr.create(identity);
    await tick();
    mgr.apply(rec.id, { kind: 'prompt-sent' });

    stream.emit(rec.id, {
      type: 'control_request',
      request: { subtype: 'can_use_tool', tool_name: 'Write' },
    });

    expect(mgr.get(rec.id)!.status).toBe('needs-permission');
  });

  it('the transition log says stream:, not hook:', async () => {
    const mgr = streamManager();
    const rec = mgr.create(identity);
    await tick();
    mgr.apply(rec.id, { kind: 'prompt-sent' });
    stream.emit(rec.id, { type: 'result', subtype: 'success' });

    const causes = mgr.transitions(rec.id).map((t) => t.cause);
    expect(causes).toContain('stream:result:success');
    expect(causes.some((c) => c.startsWith('hook:'))).toBe(false);
  });

  it('a stream session that dies is still a crash, not a wind-down', async () => {
    const mgr = streamManager();
    const rec = mgr.create(identity);
    await tick();

    stream.exits.get(rec.id)!(1);

    expect(mgr.get(rec.id)!.status).toBe('crashed');
  });

  // This test used to assert the OPPOSITE — that the transition landed AFTER
  // create() returned — which is what `setImmediate` bought and what broke the
  // renderer (#153 follow-up). What actually matters is that a listener firing
  // DURING create() sees a COMPLETE session, not that it fires late.
  it('a listener firing during create() sees a complete record', () => {
    const mgr = streamManager();
    let seen: { status: string; pid?: number } | undefined;
    mgr.onStatusChange((c) => {
      const r = mgr.get(c.sessionId);
      seen = r && { status: r.status, pid: r.pid };
    });

    const rec = mgr.create(identity);

    expect(seen).toBeTruthy();
    expect(seen!.pid).toBe(1); // the record is in the map WITH its pid
    expect(mgr.get(rec.id)!.status).toBe('idle');
  });
});

// #319 — "Allow all (this session)" has to mean it in Direct mode too.
//
// `HookListener.setAllowAll`'s docblock has promised "no hold, no
// needs-permission event, and no beep" since P2. Direct mode honoured none of
// it: `streamStatusEvent` maps every `can_use_tool` to `permission-held`, this
// pump applies it, and `apply` fans it out to `feed.ingest` -> ATTENTION ->
// `shell.beep()` + taskbar flash + an Events row. Per gated call, in a session
// the user had explicitly told us to stop asking about.
//
// The suppression cannot live in `StreamPermissions`, which is where the
// allow-all verdict is actually given: the status is applied on the line ABOVE
// the fan-out that reaches the router, so by then the bell has rung. The only
// place that can suppress a hold is the place that applies it — which is what
// these tests pin.
describe('allow-all suppresses the hold at the status apply (#319)', () => {
  const canUseTool = {
    type: 'control_request',
    request_id: 'req-1',
    request: { subtype: 'can_use_tool', tool_name: 'Write' },
  };

  it('an allow-all session never enters needs-permission, and raises no change', async () => {
    const mgr = streamManager();
    const rec = mgr.create(identity);
    await tick();
    mgr.apply(rec.id, { kind: 'prompt-sent' });
    mgr.setPermissionHoldSuppressor((id) => id === rec.id);
    changes.length = 0;

    stream.emit(rec.id, canUseTool);

    // The status is the thing the beep hangs off (`onStatusChange` ->
    // `feed.ingest` -> ATTENTION), so no change IS "no beep and no Events row".
    expect(mgr.get(rec.id)!.status).toBe('working');
    expect(changes).toEqual([]);
  });

  it('suppression is per SESSION — the card next to it still asks', async () => {
    const mgr = streamManager();
    const quiet = mgr.create(identity);
    const asking = mgr.create(identity);
    await tick();
    mgr.apply(quiet.id, { kind: 'prompt-sent' });
    mgr.apply(asking.id, { kind: 'prompt-sent' });
    mgr.setPermissionHoldSuppressor((id) => id === quiet.id);

    stream.emit(quiet.id, canUseTool);
    stream.emit(asking.id, canUseTool);

    expect(mgr.get(quiet.id)!.status).toBe('working');
    expect(mgr.get(asking.id)!.status).toBe('needs-permission');
  });

  // The narrowest claim in the file, and the one worth a test of its own: a
  // predicate that suppressed anything else would silently stop an allow-all
  // session reporting that it is working, that its turn ended, or that it died.
  it('suppresses permission-held and NOTHING else', async () => {
    const mgr = streamManager();
    const rec = mgr.create(identity);
    await tick();
    mgr.setPermissionHoldSuppressor(() => true);
    changes.length = 0;

    stream.emit(rec.id, { type: 'assistant' });
    stream.emit(rec.id, canUseTool); // the only one dropped
    stream.emit(rec.id, { type: 'result', subtype: 'success' });

    expect(changes.map((c) => `${c.from}->${c.to}`)).toEqual(['idle->working', 'working->done']);
  });

  // "I can't tell" must fall back to the HONEST status, not to silence. A
  // suppressed hold that nobody is answering leaves the card reading `working`
  // while the CLI sits blocked on a question — strictly worse than a beep.
  it('a suppressor that throws holds the session anyway', async () => {
    const mgr = streamManager();
    const rec = mgr.create(identity);
    await tick();
    mgr.apply(rec.id, { kind: 'prompt-sent' });
    mgr.setPermissionHoldSuppressor(() => {
      throw new Error('the allow-all set exploded');
    });

    expect(() => stream.emit(rec.id, canUseTool)).not.toThrow();
    expect(mgr.get(rec.id)!.status).toBe('needs-permission');
  });

  // and with nothing wired at all — every existing host, and every test above
  it('no suppressor means the pre-#319 behaviour, unchanged', async () => {
    const mgr = streamManager();
    const rec = mgr.create(identity);
    await tick();
    mgr.apply(rec.id, { kind: 'prompt-sent' });

    stream.emit(rec.id, canUseTool);

    expect(mgr.get(rec.id)!.status).toBe('needs-permission');
  });
});

// #404 — the resume identity comes off the stream itself, not the hooks.
//
// E18-05's done-when said "the native session id is learned from
// `system:init.session_id`" and closed without it: the only writer was the
// hook listener's SessionStart. Hooks DO fire under `--input-format
// stream-json` (measured 2026-08-10, claude 2.1.226), so nothing was visibly
// broken — but E18-15 deletes that listener, and a Direct session's `--resume`
// id must not die with it. These pin the stream pump as a writer in its own
// right.
describe('the native session id is learned from system:init (#404, E18-05)', () => {
  const init = (sessionId: string): Record<string, unknown> => ({
    type: 'system',
    subtype: 'init',
    session_id: sessionId,
  });

  it("system:init teaches the manager the conversation's id", () => {
    const mgr = streamManager();
    const rec = mgr.create(identity);
    const learned: Array<{ nativeId: string; cause?: string }> = [];
    mgr.onNativeSessionId((_id, nativeId, cause) => learned.push({ nativeId, cause }));

    stream.emit(rec.id, init('native-1'));

    expect(mgr.get(rec.id)!.nativeSessionId).toBe('native-1');
    expect(learned).toEqual([{ nativeId: 'native-1', cause: undefined }]);
  });

  // Named for the finding (S-11: 26 inits for 25 turns): init is a TURN
  // event, not a session event. A listener that re-fired per turn would
  // re-persist the card and re-tighten the watcher binding every prompt.
  it('a second system:init with the SAME id — the next turn — changes nothing', () => {
    const mgr = streamManager();
    const rec = mgr.create(identity);
    const learned: string[] = [];
    mgr.onNativeSessionId((_id, nativeId) => learned.push(nativeId));

    stream.emit(rec.id, init('native-1'));
    stream.emit(rec.id, init('native-1'));
    stream.emit(rec.id, init('native-1'));

    expect(learned).toEqual(['native-1']);
  });

  // THE BACKSTOP, since #753 — kept rather than replaced (`stream-feed.ts`
  // makes the same call). A CLI build that stops emitting `conversation_reset`
  // degrades to this: wrong only for the FIRST clear, instead of to no tag at
  // all. That is why the #753 describe below has no second copy of this test.
  it("an id CHANGE mid-session is a /clear — fired with cause 'clear'", () => {
    const mgr = streamManager();
    const rec = mgr.create(identity);
    const learned: Array<{ nativeId: string; cause?: string }> = [];
    mgr.onNativeSessionId((_id, nativeId, cause) => learned.push({ nativeId, cause }));

    stream.emit(rec.id, init('native-1'));
    stream.emit(rec.id, init('native-2'));

    expect(learned).toEqual([
      { nativeId: 'native-1', cause: undefined },
      { nativeId: 'native-2', cause: 'clear' },
    ]);
    expect(mgr.get(rec.id)!.nativeSessionId).toBe('native-2');
  });

  // A resumed session's first init carries the NEW id the CLI minted for the
  // resumed conversation. `create()` never seeds the record's id, so that
  // first init must land as a learn, not a 'clear' — the marker the cause
  // drives says "conversation cleared", which a resume is not.
  //
  // TITLE AMENDED BY #753. It used to read "whatever id it carries", which the
  // fix deliberately made false: a first init PRECEDED BY a `conversation_reset`
  // frame IS tagged, which is the whole of #753. The invariant that survives is
  // the one that mattered — absent that frame, a first init teaches, it does
  // not wipe. The #753 describe below owns the other half.
  it("a session's FIRST init is never tagged 'clear' — absent a reset frame", () => {
    const mgr = streamManager();
    const rec = mgr.create(identity);
    const causes: Array<string | undefined> = [];
    mgr.onNativeSessionId((_id, _n, cause) => causes.push(cause));

    stream.emit(rec.id, init('minted-by-resume'));

    expect(causes).toEqual([undefined]);
  });

  it('a system message that is not an init teaches nothing', () => {
    const mgr = streamManager();
    const rec = mgr.create(identity);

    stream.emit(rec.id, { type: 'system', subtype: 'status', session_id: 'native-1' });
    stream.emit(rec.id, { type: 'system', subtype: 'init' }); // no session_id
    stream.emit(rec.id, { type: 'system', subtype: 'init', session_id: 42 }); // not a string

    expect(mgr.get(rec.id)!.nativeSessionId).toBeUndefined();
  });

  // An empty string is a string, and learning it would falsely tag the first
  // REAL id as a 'clear' (`'' !== 'native-1'`). Both sibling consumers of the
  // field reject it by truthiness (hook-listener, stream-feed); so does this.
  it("an EMPTY session_id teaches nothing, and the next real id is not a 'clear'", () => {
    const mgr = streamManager();
    const rec = mgr.create(identity);
    const learned: Array<{ nativeId: string; cause?: string }> = [];
    mgr.onNativeSessionId((_id, nativeId, cause) => learned.push({ nativeId, cause }));

    stream.emit(rec.id, init(''));
    stream.emit(rec.id, init('native-1'));

    expect(learned).toEqual([{ nativeId: 'native-1', cause: undefined }]);
  });

  // The pump's closure outlives `remove()`; a late init must hit the missing
  // record and stop, like every other post-removal event this class tolerates.
  it('an init arriving after remove() is dropped, not a throw', () => {
    const mgr = streamManager();
    const rec = mgr.create(identity);
    mgr.remove(rec.id);

    expect(() => stream.emit(rec.id, init('native-1'))).not.toThrow();
    expect(mgr.get(rec.id)).toBeUndefined();
  });
});

// #753 — the first `/clear` must be tagged, and the id comparison above cannot
// do it.
//
// `prior !== undefined` needs an id to have been learned, and NOTHING announces
// one until the first TURN (measured, #748 probe 2).
//
// FOUR of these go RED against the pre-fix pump, and they are named so nobody
// has to re-derive which: "a clear on a TURN-LESS session", "a RESUMED spawn",
// "an unusable init does not spend the latch", and "the latch does not leak
// between sessions". The rest are CONTROLS — they pass against the pre-fix code
// by construction, and that is their job. An earlier draft of this header
// claimed "the first four", which was wrong in a way worth recording: the very
// first test in the describe is one of the controls and says so in its own
// comment, so the file contradicted itself two comments apart.
//
// The sequence is the one #748 measured against claude 2.1.245 and
// `fake-stream-protocol.ts` reproduces: `conversation_reset` naming the OLD
// conversation at +16 ms, then `system:init` naming the NEW one at +36 ms.
describe("the /clear tag comes from `conversation_reset`, not an id change (#753)", () => {
  const init = (sessionId: string): Record<string, unknown> => ({
    type: 'system',
    subtype: 'init',
    session_id: sessionId,
  });
  /** The frame as the CLI sends it: the id it names is the one being DISCARDED. */
  const reset = (gone: string, minted = 'decoy-id'): Record<string, unknown> => ({
    type: 'conversation_reset',
    session_id: gone,
    new_conversation_id: minted,
  });
  const causesOf = (mgr: SessionManager, out: Array<string | undefined>): (() => void) =>
    mgr.onNativeSessionId((_id, _n, cause) => out.push(cause));

  // CONTROL, not the finding. A card whose session has run a turn, then
  // `/clear`: the old code tagged this one correctly via the id change, and it
  // must still be tagged now that a frame arms it as well. Without this, "the
  // fix tags clears" would be consistent with a fix that tags ONLY the ones the
  // old code missed.
  it("a clear AFTER a turn is tagged — the case that already worked", () => {
    const mgr = streamManager();
    const rec = mgr.create(identity);
    const causes: Array<string | undefined> = [];
    causesOf(mgr, causes);

    stream.emit(rec.id, init('native-1'));
    stream.emit(rec.id, reset('native-1'));
    stream.emit(rec.id, init('native-2'));

    expect(causes).toEqual([undefined, 'clear']);
  });

  // The FIRST clear on a session that has never announced an id. Untagged
  // before this fix, because there was nothing to compare against.
  it("a clear on a TURN-LESS session is tagged 'clear' — no prior id needed", () => {
    const mgr = streamManager();
    const rec = mgr.create(identity);
    const causes: Array<string | undefined> = [];
    causesOf(mgr, causes);

    stream.emit(rec.id, reset('never-announced'));
    stream.emit(rec.id, init('native-1'));

    expect(causes).toEqual(['clear']);
    expect(mgr.get(rec.id)!.nativeSessionId).toBe('native-1');
  });

  // A `--resume` spawn does not seed the record's id either, so at the manager
  // seam a resumed card is the same shape as a turn-less one. What differs is
  // downstream, in the watcher: it IS bound, with the old native id in its
  // snapshot, so an untagged rebind there logs `transcript mis-bind corrected
  // (same-cwd race)` at warn for something that is not a mis-bind and skips
  // `conversationStarted = false`. (Those two branches are already pinned in
  // `transcripts/watcher.test.ts`; what was missing was the cause reaching
  // them.)
  //
  // SCOPE OF THE ASSERTION, because the ticket's framing is broader than what
  // this can show. No hook listener is wired here, and in the running app
  // `SessionStart` fires at CLI LAUNCH and reaches `setNativeSessionId` about a
  // second after every card spawns — so on a real resumed card `prior` is
  // normally already set by the time anyone types `/clear`, and the backstop
  // would have covered it. This pins the manager's own behaviour, which is what
  // E18-15 leaves standing when it deletes that listener.
  it("a RESUMED spawn does not seed the record's id — so its first clear needs the frame", () => {
    const mgr = streamManager();
    const rec = mgr.create(identity, { resumeSessionId: 'resumed-from' });
    const causes: Array<string | undefined> = [];
    causesOf(mgr, causes);

    expect(mgr.get(rec.id)!.nativeSessionId).toBeUndefined(); // the premise
    stream.emit(rec.id, reset('resumed-from'));
    stream.emit(rec.id, init('minted-by-clear'));

    expect(causes).toEqual(['clear']);
  });

  // ANTI-REGRESSION, not coverage — no line in the fix reads this field, so no
  // mutation of the fix can fail this test. It exists because adopting the
  // field is the obvious next "improvement": `new_conversation_id` was measured
  // naming NEITHER side of one exchange (#748 probe 4, three distinct ids), so
  // adopting it would teach the card an id no transcript will ever be written
  // under. Labelled so nobody later counts it as a test of the latch.
  it('`new_conversation_id` is NOT adopted — the init supplies the id', () => {
    const mgr = streamManager();
    const rec = mgr.create(identity);
    const learned: string[] = [];
    mgr.onNativeSessionId((_id, nativeId) => learned.push(nativeId));

    stream.emit(rec.id, reset('gone', 'the-decoy'));
    expect(mgr.get(rec.id)!.nativeSessionId).toBeUndefined(); // the frame taught nothing
    stream.emit(rec.id, init('what-actually-followed'));

    expect(learned).toEqual(['what-actually-followed']);
  });

  // An init the guard REJECTS taught us nothing, so it cannot have been the
  // clear's init — spending the latch on it would drop the tag on the floor.
  it('an unusable init does not spend the latch', () => {
    const mgr = streamManager();
    const rec = mgr.create(identity);
    const causes: Array<string | undefined> = [];
    causesOf(mgr, causes);

    stream.emit(rec.id, reset('gone'));
    stream.emit(rec.id, { type: 'system', subtype: 'init' }); // no session_id
    stream.emit(rec.id, init('')); // empty string
    stream.emit(rec.id, { type: 'system', subtype: 'init', session_id: 42 }); // not a string
    stream.emit(rec.id, init('native-1'));

    expect(causes).toEqual(['clear']);
  });

  // NO TEST FOR "the latch is spent", deliberately — there was one and it was
  // VACUOUS. Removing `clearPending = false` altogether leaves all 47 tests
  // green, because a stale latch only ever agrees with the backstop: every
  // later init that could read it is either the SAME id (which
  // `setNativeSessionId` drops before the cause is looked at) or a CHANGED one,
  // which the backstop tags `'clear'` on its own. The consumption is therefore
  // unobservable through this seam and is kept as a correctness invariant
  // rather than a behaviour — see the source comment. WHERE it happens is very
  // much observable, and that is the test above.

  // THE SAFETY CLAIM the source comment makes, pinned rather than asserted in
  // prose. The CLI's zod description names plan-mode exit and "fresh-session
  // flows" as emitters too, and #748 measured plan-mode exit emitting zero
  // frames AND not rotating `session_id`. This says we do not have to rely on
  // that second measurement: a reset the id does not follow reaches nobody,
  // because the id is unchanged and `setNativeSessionId` returns before the
  // cause is looked at. Dies if that early return goes.
  it('a reset with no id rotation behind it fires nothing at all', () => {
    const mgr = streamManager();
    const rec = mgr.create(identity);
    const causes: Array<string | undefined> = [];
    causesOf(mgr, causes);

    stream.emit(rec.id, init('native-1'));
    stream.emit(rec.id, reset('native-1')); // a frame we did not ask for
    stream.emit(rec.id, init('native-1')); // ... and the id did not move

    expect(causes).toEqual([undefined]);
  });

  // NO COPY OF THE BACKSTOP HERE, and none of "a first init with no reset is
  // untagged" either. Both were written and both were straight duplicates of
  // tests in the `#404` describe above ("an id CHANGE mid-session…" and "a
  // session's FIRST init is never tagged…"), which assert strictly more. Two
  // describes pinning one behaviour is how a suite grows a mutant score it has
  // not earned — the "backstop dropped" mutant killed two tests for one fact.
  // The rationale each duplicate carried has been moved onto the original.

  // The latch is a closure per spawned session, not shared manager state: two
  // concurrent Direct cards must not leak a clear into each other.
  it('the latch does not leak between sessions', () => {
    const mgr = streamManager();
    const a = mgr.create(identity);
    const b = mgr.create(identity);
    const seen: Array<{ id: string; cause?: string }> = [];
    mgr.onNativeSessionId((id, _n, cause) => seen.push({ id, cause }));

    stream.emit(a.id, reset('a-gone'));
    stream.emit(b.id, init('b-first'));
    stream.emit(a.id, init('a-fresh'));

    expect(seen).toEqual([
      { id: b.id, cause: undefined },
      { id: a.id, cause: 'clear' },
    ]);
  });

  // SHAPE GUARD, and it pins nothing today: `clearPending = true` is a local
  // assignment that cannot throw, so no mutation of the current fix fails this.
  // It is here for the implementation that comes next — the reset frame is now
  // handled BEFORE any record lookup in that callback, so the first version of
  // this that reaches for `record` or the watcher will crash on a dead session,
  // and this is what catches it.
  it('a reset arriving after remove() is dropped, not a throw', () => {
    const mgr = streamManager();
    const rec = mgr.create(identity);
    mgr.remove(rec.id);

    expect(() => stream.emit(rec.id, reset('gone'))).not.toThrow();
    expect(() => stream.emit(rec.id, init('native-1'))).not.toThrow();
    expect(mgr.get(rec.id)).toBeUndefined();
  });
});
// #1258 — a held request keeps the session waiting.
//
// The owner's log, 2026-10-12 18:31:35 UTC:
//
//     working -> needs-permission   cause: permission-held
//     needs-permission -> working   cause: stream:stream_event   (same second)
//     ...the approval was answered 35 seconds later
//
// 51 of 305 held requests went that way (16 of them questions), and every
// "N need you" readout hangs off this status by way of the Events list.
// #1340 -- where a WITHDRAWN request leaves the card: wherever the main turn is.
describe('a withdrawn request (#1340)', () => {
  const withdrawn = { kind: 'permission-withdrawn' } as const;

  for (const waiting of ['needs-permission', 'needs-input'] as const) {
    it(`${waiting}: a running turn goes back to working`, () => {
      expect(transition(waiting, withdrawn, { turn: 'open' }).status).toBe('working');
    });
    it(`${waiting}: with the last turn over, done`, () => {
      expect(transition(waiting, withdrawn, { turn: 'closed' })).toMatchObject({
        status: 'done',
        note: 'withdrawn-no-turn',
      });
    });
    it(`${waiting}: with no turn ever run, idle`, () => {
      expect(transition(waiting, withdrawn, { turn: 'none' }).status).toBe('idle');
    });
    // "nobody can say" is the behaviour every release before this one had
    it(`${waiting}: nobody can say, working`, () => {
      expect(transition(waiting, withdrawn).status).toBe('working');
    });
    it(`${waiting}: another request still held keeps it waiting`, () => {
      expect(transition(waiting, withdrawn, { held: true, turn: 'closed' })).toMatchObject({
        status: waiting,
        note: 'request-still-held',
      });
    });
  }

  it('a status that was not waiting is left alone', () => {
    for (const s of ['working', 'idle', 'done', 'starting'] as const) {
      expect(transition(s, withdrawn, { turn: 'closed' }).changed).toBe(false);
    }
    expect(transition('crashed', withdrawn).status).toBe('crashed');
  });
});

describe('a held request pins the wait (#1258)', () => {
  const held = { held: true };

  describe('transition, told that something is held', () => {
    // every one of these is in the log as a cause, or is the same thing by
    // another road: none of them is an ANSWER
    const notAnAnswer: Array<[string, Parameters<typeof transition>[1]]> = [
      ['a stream_event frame', { kind: 'stream', signal: 'output', label: 'stream_event' }],
      ['an assistant frame', { kind: 'stream', signal: 'output', label: 'assistant' }],
      ['a tool finishing beside the held one', { kind: 'hook', event: 'PostToolUse' }],
      ['a tool starting beside it', { kind: 'hook', event: 'PreToolUse', tool: 'Read' }],
      ['a prompt typed into the composer', { kind: 'prompt-sent' }],
      ['the prompt hook', { kind: 'hook', event: 'UserPromptSubmit' }],
      ["the CLI's idle nag", { kind: 'hook', event: 'Notification', message: 'Claude is waiting for your input' }],
      ['a late start-up hook', { kind: 'hook', event: 'SessionStart', source: 'resume' }],
      ['the Stop hook of a turn that is still asking', { kind: 'hook', event: 'Stop' }],
      ['an answer to ONE of two requests', { kind: 'permission-resolved' }],
    ];
    for (const [what, ev] of notAnAnswer) {
      it(`${what} does not end it`, () => {
        for (const waiting of ['needs-permission', 'needs-input'] as const) {
          const r = transition(waiting, ev, held);
          expect(r).toMatchObject({ status: waiting, changed: false, note: 'request-still-held' });
        }
      });
    }

    it('another request is still a request', () => {
      expect(transition('needs-permission', { kind: 'permission-held' }, held).status).toBe(
        'needs-permission'
      );
      expect(transition('needs-input', { kind: 'permission-held' }, held).status).toBe(
        'needs-permission'
      );
    });

    // Pinning here would strand the card: the deadline that finally clears the
    // request would walk a FINISHED session to `working`, with nothing left to
    // end it.
    it('the turn ENDING still ends it', () => {
      const r = transition('needs-permission', { kind: 'stream', signal: 'turn-end', label: 'result:success' }, held);
      expect(r.status).toBe('done');
    });

    it('a crash and an exit always win', () => {
      expect(transition('needs-permission', { kind: 'exit', code: 1 }, held).status).toBe('crashed');
      expect(transition('needs-permission', { kind: 'exit', code: 0 }, held).status).toBe('done');
    });

    // the pin is about WAITING. A session that is not waiting is not held in
    // place by a request that has just been raised and not yet registered.
    it('only a waiting session is pinned', () => {
      expect(transition('working', { kind: 'stream', signal: 'turn-end', label: 'result' }, held).status).toBe('done');
      expect(transition('idle', { kind: 'prompt-sent' }, held).status).toBe('working');
      expect(transition('done', { kind: 'stream', signal: 'output', label: 'assistant' }, held).status).toBe('working');
    });

    it('with nothing held, every one of them behaves exactly as before', () => {
      expect(transition('needs-permission', { kind: 'stream', signal: 'output', label: 'stream_event' }).status).toBe('working');
      expect(transition('needs-permission', { kind: 'permission-resolved' }).status).toBe('working');
      expect(transition('needs-input', { kind: 'hook', event: 'PostToolUse' }, { held: false }).status).toBe(
        'working'
      );
    });
  });

  // THE WHOLE CHAIN IN MAIN, wired as `index.ts` wires it: the pump, the real
  // router, the real feed. What the renderer counts is `feed.list()`.
  describe('the pump, the router and the Events list together', () => {
    const ask = (requestId: string, tool = 'Bash') => ({
      type: 'control_request',
      request_id: requestId,
      request: { subtype: 'can_use_tool', tool_name: tool, input: { command: 'gh issue list' } },
    });

    function wired(): { mgr: SessionManager; perms: StreamPermissions; feed: EventFeed } {
      const mgr = streamManager();
      const perms = new StreamPermissions(
        () => true,
        (sessionId, ev) => mgr.apply(sessionId, ev),
        createLogger(new LogSink({ dir }), 'perm'),
        { hasLiveWindow: () => true }
      );
      perms.setAnswerSurfaceProbe(() => true);
      mgr.onEngineEvent((sessionId, ev) => perms.ingest(sessionId, ev));
      mgr.setHeldRequestProbe((sessionId) => perms.holdsRequestFor(sessionId));
      const feed = new EventFeed();
      feed.setHeldRequestProbe((sessionId) => perms.holdsRequestFor(sessionId));
      mgr.onStatusChange((c) => feed.ingest(c));
      return { mgr, perms, feed };
    }
    const kinds = (feed: EventFeed): string[] => feed.list().map((e) => e.kind);

    it('the frames that follow an approval leave it counted, until it is answered', async () => {
      const { mgr, perms, feed } = wired();
      const rec = mgr.create(identity);
      await tick();
      mgr.apply(rec.id, { kind: 'prompt-sent' });

      stream.emit(rec.id, ask('req-1'));
      expect(mgr.get(rec.id)!.status).toBe('needs-permission');
      const row = feed.list()[0];

      // exactly what the log shows arriving next, and then some
      for (let i = 0; i < 12; i++) {
        stream.emit(rec.id, { type: 'stream_event' });
        stream.emit(rec.id, { type: 'assistant' });
      }
      mgr.apply(rec.id, { kind: 'hook', event: 'PostToolUse', tool: 'Read' });

      expect(mgr.get(rec.id)!.status).toBe('needs-permission');
      expect(feed.list()).toEqual([row]); // the same row: nothing re-announced

      expect(perms.decide(`stream:${rec.id}:req-1`, 'allow')).toBe(true);
      expect(mgr.get(rec.id)!.status).toBe('working');
      expect(kinds(feed)).toEqual([]);
    });

    it('a question takes the same road', async () => {
      const { mgr, perms, feed } = wired();
      const rec = mgr.create(identity);
      await tick();
      mgr.apply(rec.id, { kind: 'prompt-sent' });

      stream.emit(rec.id, ask('q-1', 'AskUserQuestion'));
      stream.emit(rec.id, { type: 'stream_event' });
      stream.emit(rec.id, { type: 'assistant' });

      expect(mgr.get(rec.id)!.status).toBe('needs-permission');
      expect(kinds(feed)).toEqual(['needs-permission']);
      perms.decide(`stream:${rec.id}:q-1`, 'deny');
      expect(kinds(feed)).toEqual([]);
    });

    it('two asked at once: answering one leaves the other counted, and streaming does not uncount it', async () => {
      const { mgr, perms, feed } = wired();
      const rec = mgr.create(identity);
      await tick();
      mgr.apply(rec.id, { kind: 'prompt-sent' });

      stream.emit(rec.id, ask('req-1'));
      stream.emit(rec.id, { type: 'stream_event' });
      stream.emit(rec.id, ask('req-2'));
      perms.decide(`stream:${rec.id}:req-1`, 'allow');
      stream.emit(rec.id, { type: 'assistant' });

      expect(mgr.get(rec.id)!.status).toBe('needs-permission');
      expect(kinds(feed)).toEqual(['needs-permission']);

      perms.decide(`stream:${rec.id}:req-2`, 'allow');
      expect(mgr.get(rec.id)!.status).toBe('working');
      expect(kinds(feed)).toEqual([]);
    });

    it('the turn ending while something is held finishes the session, and the late answer does not un-finish it', async () => {
      const { mgr, perms, feed } = wired();
      const rec = mgr.create(identity);
      await tick();
      mgr.apply(rec.id, { kind: 'prompt-sent' });

      stream.emit(rec.id, ask('req-1'));
      stream.emit(rec.id, { type: 'result', subtype: 'error_during_execution' });
      expect(mgr.get(rec.id)!.status).toBe('done');
      expect(kinds(feed)).toEqual(['done']);

      perms.releaseHeld('the deadline');
      expect(mgr.get(rec.id)!.status).toBe('done');
    });

    it('a request the CLI withdraws un-pins the session and leaves the count', async () => {
      const { mgr, perms, feed } = wired();
      const rec = mgr.create(identity);
      await tick();
      mgr.apply(rec.id, { kind: 'prompt-sent' });

      stream.emit(rec.id, ask('req-1'));
      stream.emit(rec.id, { type: 'stream_event' });
      expect(kinds(feed)).toEqual(['needs-permission']);

      stream.emit(rec.id, { type: 'control_cancel_request', request_id: 'req-1' });

      expect(perms.holdsRequestFor(rec.id)).toBe(false);
      expect(mgr.get(rec.id)!.status).toBe('working');
      expect(kinds(feed)).toEqual([]);
      // and the next frame is an ordinary frame again
      stream.emit(rec.id, { type: 'result', subtype: 'success' });
      expect(mgr.get(rec.id)!.status).toBe('done');
    });

    // #1268 — the frames the PATH CLI actually sent after an interrupt with a
    // request held, in order (2.1.288, `spike/findings/1268-held-request-on-
    // interrupt.md`). The cancel comes FIRST, ahead of the interrupt's own ack
    // and the result; the same for an approval and for a question.
    for (const tool of ['Write', 'AskUserQuestion']) {
      it(`Stop with a ${tool} held: the CLI's cancel lets it go, the count goes down, the turn ends`, async () => {
        const { mgr, perms, feed } = wired();
        const resolved: string[] = [];
        perms.onPermissionResolved((id) => resolved.push(id));
        const rec = mgr.create(identity);
        await tick();
        mgr.apply(rec.id, { kind: 'prompt-sent' });

        stream.emit(rec.id, ask('held-1', tool));
        stream.emit(rec.id, { type: 'stream_event' });
        expect(kinds(feed)).toEqual(['needs-permission']);

        // what came back, measured
        stream.emit(rec.id, { type: 'control_cancel_request', request_id: 'held-1' });
        stream.emit(rec.id, {
          type: 'control_response',
          response: { subtype: 'success', request_id: 'int-1', response: { still_queued: [] } },
        });
        stream.emit(rec.id, {
          type: 'user',
          message: { role: 'user', content: [{ type: 'tool_result', content: 'rejected', is_error: true }] },
          parent_tool_use_id: null,
        });
        stream.emit(rec.id, {
          type: 'user',
          message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user for tool use]' }] },
          parent_tool_use_id: null,
        });
        stream.emit(rec.id, { type: 'result', subtype: 'error_during_execution', is_error: true });

        expect(perms.holdsRequestFor(rec.id)).toBe(false);
        expect(perms.pendingRequests()).toEqual([]);
        expect(resolved).toEqual([`stream:${rec.id}:held-1`]); // the bar is told
        expect(kinds(feed)).toEqual(['done']); // nobody is counted as needing you
        expect(mgr.get(rec.id)!.status).toBe('done');
        // a click on a bar that was slow to close answers nothing
        expect(perms.decide(`stream:${rec.id}:held-1`, 'allow')).toBe(false);
      });
    }

    // A turn's END is not what ends a hold, and the probe is why: a BACKGROUND
    // subagent asked 137 ms AFTER its parent turn's `result`, and that request
    // was genuinely waiting. Dropping holds at turn end would have denied it.
    //
    // The measured sequence, in order (`captures/subagent.json`), including
    // the subagent's own `assistant` frame between the `result` and its request
    // -- which walks the card to `working`, so "the status before it asked"
    // could not have told this apart from a running turn.
    //
    // #1340: and the status is ASSERTED now. The CLI sends no `result` after
    // the cancel -- there is no turn left to end -- so `working` here was for
    // good. With no main turn running, a withdrawal ends at `done`.
    it("a request raised after the turn's result is held and counted, until the CLI takes it back, and the card ends done", async () => {
      const { mgr, perms, feed } = wired();
      const rec = mgr.create(identity);
      await tick();
      mgr.apply(rec.id, { kind: 'prompt-sent' });

      stream.emit(rec.id, { type: 'result', subtype: 'success' });
      expect(mgr.get(rec.id)!.status).toBe('done');

      // the background subagent's own frames: it is the session working
      stream.emit(rec.id, { type: 'assistant', message: { content: [] }, parent_tool_use_id: 'toolu_bg' });
      stream.emit(rec.id, { type: 'system', subtype: 'task_progress' });
      expect(mgr.get(rec.id)!.status).toBe('working');

      // 137 ms after the result in the capture: the background subagent asks
      stream.emit(rec.id, ask('sub-1', 'Write'));
      expect(mgr.get(rec.id)!.status).toBe('needs-permission');
      expect(kinds(feed)).toContain('needs-permission');
      expect(perms.pendingRequests().map((r) => r.requestId)).toEqual([`stream:${rec.id}:sub-1`]);

      // what the interrupt brought back, measured: the cancel, the task
      // killed, the ack, the subagent's `user` messages -- and NO result
      stream.emit(rec.id, { type: 'control_cancel_request', request_id: 'sub-1' });
      stream.emit(rec.id, { type: 'system', subtype: 'background_tasks_changed' });
      stream.emit(rec.id, { type: 'system', subtype: 'task_updated' });
      stream.emit(rec.id, { type: 'system', subtype: 'task_notification' });
      stream.emit(rec.id, {
        type: 'control_response',
        response: { subtype: 'success', request_id: 'int-1', response: { still_queued: [] } },
      });
      stream.emit(rec.id, {
        type: 'user',
        message: { role: 'user', content: [{ type: 'tool_result', content: 'rejected', is_error: true }] },
        parent_tool_use_id: 'toolu_bg',
      });
      expect(perms.holdsRequestFor(rec.id)).toBe(false);
      expect(kinds(feed)).not.toContain('needs-permission');
      expect(mgr.get(rec.id)!.status).toBe('done');
    });

    // #1340: the same withdrawal MID-turn still walks to `working` -- the
    // turn's own `result` is what ends it, ~20 ms later (measured)
    it('withdrawn mid-turn: working until the turn ends, never done early', async () => {
      const { mgr } = wired();
      const rec = mgr.create(identity);
      await tick();
      mgr.apply(rec.id, { kind: 'prompt-sent' });
      stream.emit(rec.id, ask('held-1', 'Write'));
      stream.emit(rec.id, { type: 'control_cancel_request', request_id: 'held-1' });
      expect(mgr.get(rec.id)!.status).toBe('working');
      stream.emit(rec.id, { type: 'result', subtype: 'error_during_execution', is_error: true });
      expect(mgr.get(rec.id)!.status).toBe('done');
    });

    // #1340: a prompt sent while a post-turn request is held opens a turn
    // beside it, and a withdrawal must not call that turn finished. (That the
    // CLI owes that prompt a `result` after an INTERRUPT is unmeasured: #1268
    // measured the queued prompt running once the hold was ANSWERED. See
    // `SessionManager.trackTurn`.)
    // #1340: a turn we did not send (a resumed conversation continuing) is
    // opened by the MAIN conversation's output, not only by our prompt
    it('main output with no prompt of ours opens a turn: the withdrawal leaves it working', async () => {
      const { mgr } = wired();
      const rec = mgr.create(identity);
      await tick();
      stream.emit(rec.id, { type: 'assistant', message: { content: [] }, parent_tool_use_id: null });
      expect(mgr.get(rec.id)!.status).toBe('working');
      stream.emit(rec.id, ask('held-1', 'Write'));
      stream.emit(rec.id, { type: 'control_cancel_request', request_id: 'held-1' });
      expect(mgr.get(rec.id)!.status).toBe('working');
    });

    it('a prompt sent while the late request is held: the withdrawal leaves it working', async () => {
      const { mgr } = wired();
      const rec = mgr.create(identity);
      await tick();
      mgr.apply(rec.id, { kind: 'prompt-sent' });
      stream.emit(rec.id, { type: 'result', subtype: 'success' });
      stream.emit(rec.id, ask('sub-1', 'Write'));
      mgr.apply(rec.id, { kind: 'prompt-sent' }); // pinned: the card still waits
      expect(mgr.get(rec.id)!.status).toBe('needs-permission');
      stream.emit(rec.id, { type: 'control_cancel_request', request_id: 'sub-1' });
      expect(mgr.get(rec.id)!.status).toBe('working');
    });

    it('the session next door is untouched by any of it', async () => {
      const { mgr, feed } = wired();
      const asking = mgr.create(identity);
      const busy = mgr.create(identity);
      await tick();
      mgr.apply(asking.id, { kind: 'prompt-sent' });
      mgr.apply(busy.id, { kind: 'prompt-sent' });

      stream.emit(asking.id, ask('req-1'));
      stream.emit(busy.id, { type: 'assistant' });
      stream.emit(busy.id, { type: 'result', subtype: 'success' });

      expect(mgr.get(busy.id)!.status).toBe('done');
      expect(feed.list().map((e) => `${e.sessionId === asking.id ? 'asking' : 'busy'}:${e.kind}`)).toEqual([
        'asking:needs-permission',
        'busy:done',
      ]);
    });
  });

  describe('the probe itself', () => {
    const ask = {
      type: 'control_request',
      request_id: 'req-1',
      request: { subtype: 'can_use_tool', tool_name: 'Write' },
    };

    // "I can't tell" must be the behaviour every release before this had, not
    // a card that can never leave needs-permission
    it('a probe that throws pins nothing', async () => {
      const mgr = streamManager();
      const rec = mgr.create(identity);
      await tick();
      mgr.setHeldRequestProbe(() => {
        throw new Error('the router exploded');
      });
      stream.emit(rec.id, ask);
      expect(() => stream.emit(rec.id, { type: 'assistant' })).not.toThrow();
      expect(mgr.get(rec.id)!.status).toBe('working');
    });

    it('no probe at all is the old behaviour, unchanged', async () => {
      const mgr = streamManager();
      const rec = mgr.create(identity);
      await tick();
      stream.emit(rec.id, ask);
      stream.emit(rec.id, { type: 'assistant' });
      expect(mgr.get(rec.id)!.status).toBe('working');
    });
  });
});

// #1359 -- a late helper request that is ANSWERED, or runs out of time. #1340
// routed the WITHDRAWN case by the main turn; an answer still sent the card to
// `working` with nothing left to end it. Now the router says which answer
// went, and a deny (a deadline is a deny) routes exactly where a withdrawal
// does. An allow goes to `working` -- the helper is running -- and the
// engine's empty background-task list is what ends it.
describe('a held request that is answered (#1359)', () => {
  const allow = { kind: 'permission-resolved', answer: 'allow' } as const;
  const deny = { kind: 'permission-resolved', answer: 'deny' } as const;
  const withdrawn = { kind: 'permission-withdrawn' } as const;

  for (const waiting of ['needs-permission', 'needs-input'] as const) {
    for (const turn of ['open', 'closed', 'none', undefined] as const) {
      const ctx = turn === undefined ? {} : { turn };
      const label = turn ?? 'unknown';
      it(`${waiting}, main turn ${label}: a deny goes where a withdrawal goes`, () => {
        expect(transition(waiting, deny, ctx).status).toBe(transition(waiting, withdrawn, ctx).status);
      });
      it(`${waiting}, main turn ${label}: an allow goes to working`, () => {
        expect(transition(waiting, allow, ctx).status).toBe('working');
      });
    }
    it(`${waiting}: the deny with no turn says why in the log`, () => {
      expect(transition(waiting, deny, { turn: 'closed' })).toMatchObject({ status: 'done', note: 'denied-no-turn' });
      expect(transition(waiting, deny, { turn: 'none' })).toMatchObject({ status: 'idle', note: 'denied-no-turn' });
    });
    it(`${waiting}: another request still held keeps it waiting, whatever the answer`, () => {
      for (const ev of [allow, deny]) {
        expect(transition(waiting, ev, { held: true, turn: 'closed' }).status).toBe(waiting);
      }
    });
  }

  it('an answer with no `answer` reads as an allow -- the rule before #1359', () => {
    expect(transition('needs-permission', { kind: 'permission-resolved' }, { turn: 'closed' }).status).toBe(
      'working'
    );
  });

  it('a deny on a card that was not waiting leaves it where it is, with no turn running', () => {
    for (const s of ['working', 'idle', 'starting'] as const) {
      expect(transition(s, deny, { turn: 'closed' }).changed).toBe(false);
    }
    expect(transition('done', deny, { turn: 'closed' }).status).toBe('done');
  });
});

describe('the engine says no background work is left (#1359)', () => {
  const idle = { kind: 'background-work', running: 0 } as const;
  const busy = { kind: 'background-work', running: 1 } as const;

  it('a card left at working with no main turn running is done -- or idle if no turn ever ran', () => {
    expect(transition('working', idle, { turn: 'closed' })).toMatchObject({ status: 'done', note: 'helpers-done' });
    expect(transition('working', idle, { turn: 'none' }).status).toBe('idle');
  });

  it('a main turn running ends itself: the empty list moves nothing', () => {
    expect(transition('working', idle, { turn: 'open' }).changed).toBe(false);
    expect(transition('working', idle).changed).toBe(false); // nobody can say = running
  });

  it('helpers still running move nothing', () => {
    expect(transition('working', busy, { turn: 'closed' }).changed).toBe(false);
  });

  it('only a working card is moved: a wait is ended by its request, and a calm card has nowhere to go', () => {
    for (const s of ['needs-permission', 'needs-input', 'idle', 'done', 'starting'] as const) {
      expect(transition(s, idle, { turn: 'closed' }).changed, s).toBe(false);
    }
  });

  it("Claude's frame is read: the length of the list, and a list that is not one says nothing", () => {
    expect(translateClaudeFrame({ type: 'system', subtype: 'background_tasks_changed', tasks: [] })).toEqual([
      { type: 'background-work', running: 0, tasks: [] },
    ]);
    expect(
      translateClaudeFrame({
        type: 'system',
        subtype: 'background_tasks_changed',
        tasks: [{ task_id: 'a', task_type: 'local_agent', description: 'x' }],
      })
    ).toEqual([
      { type: 'background-work', running: 1, tasks: [{ id: 'a', kind: 'local_agent', description: 'x', startedAt: 0 }] },
    ]);
    expect(translateClaudeFrame({ type: 'system', subtype: 'background_tasks_changed' })).toEqual([]);
    expect(statusOf({ type: 'system', subtype: 'background_tasks_changed', tasks: [] })).toEqual(idle);
  });
});

// The measured late request (#1268's capture): the parent turn's `result`, the
// background subagent's own frames, then its `can_use_tool` 137 ms later. Each
// of the three ways it can be settled, with and without a main turn running.
describe('a late helper request, answered, through the pump and the router (#1359)', () => {
  const ask = (requestId: string) => ({
    type: 'control_request',
    request_id: requestId,
    request: { subtype: 'can_use_tool', tool_name: 'Write', input: { file_path: 'sub.txt' } },
  });
  const tasks = (n: number) => ({
    type: 'system',
    subtype: 'background_tasks_changed',
    tasks: Array.from({ length: n }, (_, i) => ({ task_id: `t${i}`, task_type: 'local_agent', description: 'x' })),
  });

  function wired(holdTimeoutMs?: number): { mgr: SessionManager; perms: StreamPermissions; feed: EventFeed } {
    const mgr = streamManager();
    const perms = new StreamPermissions(
      () => true,
      (sessionId, ev) => mgr.apply(sessionId, ev),
      createLogger(new LogSink({ dir }), 'perm'),
      { hasLiveWindow: () => true, ...(holdTimeoutMs !== undefined ? { holdTimeoutMs } : {}) }
    );
    perms.setAnswerSurfaceProbe(() => true);
    mgr.onEngineEvent((sessionId, ev) => perms.ingest(sessionId, ev));
    mgr.setHeldRequestProbe((sessionId) => perms.holdsRequestFor(sessionId));
    const feed = new EventFeed();
    feed.setHeldRequestProbe((sessionId) => perms.holdsRequestFor(sessionId));
    mgr.onStatusChange((c) => feed.ingest(c));
    return { mgr, perms, feed };
  }

  /** a session whose turn has ENDED, with a backgrounded helper asking */
  async function lateAsk(holdTimeoutMs?: number) {
    const w = wired(holdTimeoutMs);
    const rec = w.mgr.create(identity);
    await tick();
    w.mgr.apply(rec.id, { kind: 'prompt-sent' });
    stream.emit(rec.id, tasks(1));
    stream.emit(rec.id, { type: 'result', subtype: 'success' });
    stream.emit(rec.id, { type: 'assistant', message: { content: [] }, parent_tool_use_id: 'toolu_bg' });
    stream.emit(rec.id, ask('sub-1'));
    expect(w.mgr.get(rec.id)!.status).toBe('needs-permission');
    return { ...w, id: rec.id };
  }

  /** the same, with a main turn running beside it: a prompt of ours is out */
  async function askMidTurn(holdTimeoutMs?: number) {
    const w = wired(holdTimeoutMs);
    const rec = w.mgr.create(identity);
    await tick();
    w.mgr.apply(rec.id, { kind: 'prompt-sent' });
    stream.emit(rec.id, ask('req-1'));
    expect(w.mgr.get(rec.id)!.status).toBe('needs-permission');
    return { ...w, id: rec.id };
  }

  describe('no main turn running', () => {
    it('DENIED: the card ends done, and nobody is counted as needing you', async () => {
      const { mgr, perms, feed, id } = await lateAsk();
      expect(perms.decide(`stream:${id}:sub-1`, 'deny', 'no')).toBe(true);
      expect(mgr.get(id)!.status).toBe('done');
      expect(feed.list().map((e) => e.kind)).not.toContain('needs-permission');
    });

    it('TIMED OUT: the deadline is a deny, and the card ends done', async () => {
      const { mgr, perms, id } = await lateAsk(20);
      await new Promise((r) => setTimeout(r, 80));
      expect(perms.holdsRequestFor(id)).toBe(false);
      expect(mgr.get(id)!.status).toBe('done');
    });

    it('ALLOWED: working while the helper runs, done when the engine says it has none left', async () => {
      const { mgr, perms, id } = await lateAsk();
      perms.decide(`stream:${id}:sub-1`, 'allow');
      expect(mgr.get(id)!.status).toBe('working');
      // the helper's own frames keep it there
      stream.emit(id, { type: 'assistant', message: { content: [] }, parent_tool_use_id: 'toolu_bg' });
      expect(mgr.get(id)!.status).toBe('working');
      stream.emit(id, tasks(0));
      expect(mgr.get(id)!.status).toBe('done');
    });

    it('DENIED, and the helper carries on regardless: its frames walk it to working, the empty list ends it', async () => {
      const { mgr, perms, id } = await lateAsk();
      perms.decide(`stream:${id}:sub-1`, 'deny', 'no');
      expect(mgr.get(id)!.status).toBe('done');
      stream.emit(id, { type: 'assistant', message: { content: [] }, parent_tool_use_id: 'toolu_bg' });
      expect(mgr.get(id)!.status).toBe('working');
      stream.emit(id, tasks(0));
      expect(mgr.get(id)!.status).toBe('done');
    });

    it('a turn the CLI starts on its own after the helper (a main frame) is not ended by the empty list', async () => {
      const { mgr, perms, id } = await lateAsk();
      perms.decide(`stream:${id}:sub-1`, 'allow');
      stream.emit(id, { type: 'assistant', message: { content: [] }, parent_tool_use_id: null });
      stream.emit(id, tasks(0));
      expect(mgr.get(id)!.status).toBe('working');
      stream.emit(id, { type: 'result', subtype: 'success' });
      expect(mgr.get(id)!.status).toBe('done');
    });
  });

  describe('a main turn running', () => {
    for (const answer of ['allow', 'deny'] as const) {
      it(`${answer.toUpperCase()}: working until the turn's own result, as before`, async () => {
        const { mgr, perms, id } = await askMidTurn();
        perms.decide(`stream:${id}:req-1`, answer, answer === 'deny' ? 'no' : undefined);
        expect(mgr.get(id)!.status).toBe('working');
        stream.emit(id, tasks(0)); // a helper finishing mid-turn ends nothing
        expect(mgr.get(id)!.status).toBe('working');
        stream.emit(id, { type: 'result', subtype: 'success' });
        expect(mgr.get(id)!.status).toBe('done');
      });
    }

    it('TIMED OUT: working until the turn ends, never done early', async () => {
      const { mgr, perms, id } = await askMidTurn(20);
      await new Promise((r) => setTimeout(r, 80));
      expect(perms.holdsRequestFor(id)).toBe(false);
      expect(mgr.get(id)!.status).toBe('working');
    });
  });
});
