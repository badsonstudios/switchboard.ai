// P2-E18-03 — StreamService against a REAL spawned child.
//
// Deliberately not a mocked child_process. The failure modes this item exists
// to prevent (a partial line dropped at a chunk boundary, an exit that never
// resolves, a write to a dead pipe crashing the process) all live in the seam
// between a real pipe and our decoder, which is precisely what a mock removes.
// The stand-in CLI is `process.execPath` running a generated script, so the
// suite needs no `claude` login and no network — the same property the PTY
// fake gives the e2e suite.
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { cleanupTempDirs, tempDir } from '../../test-temp-dirs';
import {
  StreamService,
  StreamSession,
  StreamSpawnOptions,
  StreamDiagnostic,
} from './stream-service';
import type { SessionTransport } from './transport';

let dir: string;
let svc: StreamService;
/**
 * EVERY child this file starts, tracked individually rather than via the
 * services that own them. Two holes that closes: `beforeEach` throws the
 * previous service away, so earlier tests' children would go unreaped; and
 * `remove()` DELETES a session from its service's map while the child is still
 * dying, so anything asking the service would not see it at all. See `reapAll`.
 */
const sessions: StreamSession[] = [];
const diagnostics: StreamDiagnostic[] = [];

/** `svc.spawn`, plus the bookkeeping teardown needs. Every spawn goes through it. */
function spawnTracked(opts: StreamSpawnOptions): StreamSession {
  const s = svc.spawn(opts); // throws on a duplicate id — nothing to track then
  sessions.push(s);
  return s;
}

/** Write a throwaway node script and return its path. */
function script(body: string): string {
  const p = path.join(dir, `s${Math.random().toString(36).slice(2)}.cjs`);
  fs.writeFileSync(p, body);
  return p;
}

function run(body: string, id = 'sess'): StreamSession {
  return spawnTracked({
    id,
    command: process.execPath,
    args: [script(body)],
    cwd: dir,
    onDiagnostic: (d) => diagnostics.push(d),
  });
}

/**
 * Resolve when `check` holds, or reject on timeout — no arbitrary sleeps.
 *
 * The `ms` passed here must stay STRICTLY BELOW the enclosing test's timeout,
 * or vitest kills the test first and reports its own generic message instead of
 * ours. The default is 4 s against vitest's default 5 s; tests that spawn real
 * children raise BOTH, together. (First version had 10–30 s waits under a 5 s
 * test timeout — the waits could never fire, so every slow-machine failure
 * would have surfaced as an unexplained timeout rather than a named condition.)
 */
function until(check: () => boolean, ms = 4_000): Promise<void> {
  return new Promise((res, rej) => {
    const t0 = Date.now();
    const tick = (): void => {
      if (check()) return res();
      if (Date.now() - t0 > ms) return rej(new Error('timed out waiting for condition'));
      setTimeout(tick, 10);
    };
    tick();
  });
}

/**
 * How long to wait for a KILLED child's exit to arrive (issue 1937).
 *
 * Each kill that uses it rides the backstop: a 200 ms grace, then the tree
 * kill, which on Windows is a `taskkill` process of its own. Under load that
 * is the slow part. Timed on the dev desktop in seven unit runs with other
 * suites going (CPU up to 100%, up to 240 node processes), these waits took
 * at most 2.3 s against `until`'s 4 s default, and another worker on the same
 * machine saw a kill backstop test here time out once. 10 s is four times the
 * worst measured, and still well inside the 30 s every test that uses it has.
 */
const KILLED_MS = 10_000;

/**
 * Kill every child this file started and WAIT for the OS to finish reaping it.
 *
 * `kill()` only *asks*. On Windows a process holds a lock on its `cwd` — which
 * for every session here is the temp `dir` — and that lock outlives the kill
 * request by however long the kernel takes to tear the process down. An
 * `rmSync` issued straight after therefore races it and throws EBUSY on the
 * directory itself. Vitest attributes a hook throw to the FILE, so the suite
 * reported "1 file failed" with ZERO failing tests: a phantom failure that
 * reads as a broken test run and isn't one (#167). Reproduced 20/20 locally
 * with a bare spawn-kill-rmSync loop; in this file it needed the children of
 * the *last* test still dying, which is why it only showed up ~2 runs in 20.
 *
 * Waiting on `exitCode` is the real fix: it settles from the child's 'exit'
 * event, which libuv raises off the process handle — i.e. once the process
 * object is genuinely signalled and its handles, cwd lock included, are gone.
 */
async function reapAll(): Promise<void> {
  for (const s of sessions) s.kill();
  try {
    // 5 s, and the headroom matters: vitest's default hook timeout is 10 s, so
    // a 10 s wait here could only ever be cut short by vitest — reporting `Hook
    // timed out` against the FILE, i.e. the very phantom this exists to remove,
    // and the fail-open below would never run. Same trap `until` documents
    // against test timeouts above. The hooks also ask for 20 s explicitly.
    await until(() => sessions.every((s) => s.exitCode !== null), 5_000);
  } catch {
    // A straggler must not fail the file — the retrying rm is the net.
  }
  // Drop what is proven dead; anything still alive stays for the next reap.
  // Also unpins the finished tests' rings, which hold up to ~1.2 MB of payload.
  const alive = sessions.filter((s) => s.exitCode === null);
  sessions.length = 0;
  sessions.push(...alive);
}

beforeAll(() => {
  // One directory for the whole FILE — every child spawned here has it as its
  // cwd — so there is deliberately no `afterEach` sweep (it would delete the
  // scripts under the remaining tests). Registered with #213's registry, so
  // even a `beforeAll` that throws half-way leaves nothing behind (#360).
  dir = tempDir('sb-stream-');
});
afterEach(async () => {
  // Reap per test rather than only at the end, so a child never outlives the
  // test that spawned it and the wait is over one test's worth of processes.
  await reapAll();
}, 20_000);
afterAll(async () => {
  await reapAll();
  // Second layer. `cleanupTempDirs()` carries the retries this used to spell
  // out itself (a virus scanner or the search indexer can hold a transient
  // handle on a file it just saw appear, and `maxRetries` covers exactly those
  // codes) AND — unlike the bare `rmSync` that was here — it cannot throw out
  // of this hook, which vitest would report as a failed FILE with zero failing
  // tests (#167). Called explicitly rather than left to `test-setup.ts`'s net
  // so the delete still happens straight after the reap, with the ordering the
  // comment above `reapAll` depends on; the net then retries anything Windows
  // was still holding.
  cleanupTempDirs();
}, 20_000);
beforeEach(() => {
  // A short kill grace (#719). Most children here never read stdin, so the
  // graceful half of `kill()` cannot end them and every kill rides the
  // backstop. At the 3 s default, each of those is 3 s of nothing.
  svc = new StreamService({ killGraceMs: 200 });
  diagnostics.length = 0;
});

describe('StreamService — a real child over real pipes (P2-E18-03)', () => {
  it('reads NDJSON messages off stdout', async () => {
    const got: unknown[] = [];
    const s = run(`
      process.stdout.write('{"type":"system","subtype":"init"}\\n');
      process.stdout.write('{"type":"result","subtype":"success"}\\n');
    `);
    s.onMessage((m) => got.push(m));

    await until(() => got.length === 2);
    expect(got).toEqual([
      { type: 'system', subtype: 'init' },
      { type: 'result', subtype: 'success' },
    ]);
  });

  it('reassembles a message the child wrote in pieces', async () => {
    const got: Record<string, unknown>[] = [];
    const s = run(`
      process.stdout.write('{"type":"assi');
      setTimeout(() => process.stdout.write('stant","n":7}\\n'), 30);
    `);
    s.onMessage((m) => got.push(m));

    await until(() => got.length === 1);
    expect(got[0]).toEqual({ type: 'assistant', n: 7 });
  });

  // The pipe hands us ~64 KB at a time, so this genuinely crosses many chunk
  // boundaries rather than simulating it.
  it('carries a ~500 KB message across real chunk boundaries', async () => {
    const got: { text: string }[] = [];
    const s = run(`
      const big = 'x'.repeat(500 * 1024);
      process.stdout.write(JSON.stringify({ type: 'assistant', text: big }) + '\\n');
    `);
    s.onMessage((m) => got.push(m as { text: string }));

    await until(() => got.length === 1, 20_000);
    expect(got[0].text).toHaveLength(500 * 1024);
    expect(s.health.parseFailures).toBe(0);
  }, 30_000);

  // The S-10 probes do `chunk.toString('utf8')` per chunk, which is subtly
  // wrong: a multi-byte character straddling a pipe read decodes to two
  // replacement characters and corrupts the JSON line. At 500 KB of 4-byte
  // characters, a boundary lands mid-character many times over — so this fails
  // loudly if the StringDecoder is ever dropped.
  it('does not corrupt multi-byte characters split across pipe reads', async () => {
    const got: { text: string }[] = [];
    const s = run(`
      const s = '\\u{1F600}\\u{1F680}\\u00e9\\u4e2d'.repeat(30000);
      process.stdout.write(JSON.stringify({ type: 'assistant', text: s }) + '\\n');
    `);
    s.onMessage((m) => got.push(m as { text: string }));

    await until(() => got.length === 1, 20_000);
    expect(s.health.parseFailures).toBe(0);
    expect(got[0].text).toBe('\u{1F600}\u{1F680}é中'.repeat(30000));
    expect(got[0].text).not.toContain('�'); // no replacement characters
  }, 30_000);

  it('a garbage line costs one message and the session keeps reading', async () => {
    const got: Record<string, unknown>[] = [];
    const s = run(`
      process.stdout.write('{"n":1}\\n');
      process.stdout.write('this is not json\\n');
      process.stdout.write('{"n":2}\\n');
    `);
    s.onMessage((m) => got.push(m));

    await until(() => got.length === 2);
    expect(got).toEqual([{ n: 1 }, { n: 2 }]);
    expect(s.health.parseFailures).toBe(1);
    expect(diagnostics.some((d) => d.kind === 'parse-failure')).toBe(true);
  });

  it('round-trips a message written to the child on stdin', async () => {
    const got: Record<string, unknown>[] = [];
    const s = run(`
      let buf = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (d) => {
        buf += d;
        let i;
        while ((i = buf.indexOf('\\n')) >= 0) {
          const line = buf.slice(0, i); buf = buf.slice(i + 1);
          if (!line.trim()) continue;
          process.stdout.write(JSON.stringify({ type: 'echo', got: JSON.parse(line) }) + '\\n');
        }
      });
    `);
    s.onMessage((m) => got.push(m));

    s.send({ type: 'user', message: { role: 'user', content: 'hello' } });

    await until(() => got.length === 1);
    expect(got[0]).toEqual({
      type: 'echo',
      got: { type: 'user', message: { role: 'user', content: 'hello' } },
    });
  });

  it('captures stderr separately — it is never mistaken for a message', async () => {
    const got: unknown[] = [];
    const s = run(`
      process.stderr.write('a warning about settings\\n');
      process.stdout.write('{"n":1}\\n');
    `);
    s.onMessage((m) => got.push(m));

    await until(() => got.length === 1 && s.stderrSnapshot.length > 0);
    expect(got).toEqual([{ n: 1 }]);
    expect(s.stderrSnapshot).toContain('a warning about settings');
    expect(s.health.parseFailures).toBe(0);
  });

  it('resolves onExit with the child’s code', async () => {
    let code: number | null = null;
    const s = run(`process.exit(3);`);
    s.onExit((c) => (code = c));

    await until(() => code !== null);
    expect(code).toBe(3);
    expect(s.exitCode).toBe(3);
  });

  it('kill() resolves onExit', async () => {
    let exited = false;
    const s = run(`setInterval(() => {}, 1000);`); // never ends on its own
    s.onExit(() => (exited = true));

    await until(() => s.pid > 0);
    s.kill();

    await until(() => exited, KILLED_MS);
    expect(s.exitCode).not.toBeNull();
  });

  it('onExit fires ONCE even though exit and close both do', async () => {
    let calls = 0;
    const s = run(`process.exit(0);`);
    s.onExit(() => calls++);

    await until(() => calls > 0);
    await new Promise((r) => setTimeout(r, 150)); // give 'close' time to follow 'exit'
    expect(calls).toBe(1);
  });

  // The S-01 lesson PtyService records for PTY writes: writing to a dead pipe
  // raises ASYNC errors, and an unhandled 'error' on a stream takes the whole
  // process down.
  it('sending to a dead child is a no-op, not a throw or a crash', async () => {
    const s = run(`process.exit(0);`);
    await until(() => s.exitCode !== null);

    expect(() => s.send({ type: 'user' })).not.toThrow();
  });

  it('a spawn failure settles instead of hanging for ever', async () => {
    const s = spawnTracked({
      id: 'nope',
      command: path.join(dir, 'definitely-not-an-executable'),
      args: [],
      cwd: dir,
      onDiagnostic: (d) => diagnostics.push(d),
    });
    let exited = false;
    s.onExit(() => (exited = true));

    await until(() => exited);
    expect(s.exitCode).toBe(1);
  });

  it('the ring keeps the most recent messages and reports what it dropped', async () => {
    const s = spawnTracked({
      id: 'ring',
      command: process.execPath,
      args: [script(`for (let i = 0; i < 50; i++) process.stdout.write(JSON.stringify({ i }) + '\\n');`)],
      cwd: dir,
      ringCapacity: 10,
    });

    await until(() => s.messages.droppedCount >= 40);
    const snap = s.messages.snapshot();
    expect(snap).toHaveLength(10);
    expect(snap[snap.length - 1]).toEqual({ i: 49 }); // newest retained
    expect(s.messages.droppedCount).toBe(40);
  });
  // Suite ceiling, 30 s rather than vitest's 5 s default: every case here
  // spawns a real node over real pipes. Two cases already said so one at a
  // time; #512 (a sub-second local test that took 7123 ms on a loaded windows
  // runner and died of the default) is the reason it now covers the suite.
}, 30_000);

// #449: `onDiagnostic` was produced and wired to nothing for four items,
// because the only real caller reaches this class through `SessionTransport`
// and that seam cannot carry a stream-only spawn field. The sink therefore
// lives on the SERVICE, and these pin that it survives the trip.
describe('service-level diagnostics (#449)', () => {
  it('reaches sessions spawned through the transport seam, which cannot pass one', async () => {
    const seen: StreamDiagnostic[] = [];
    svc = new StreamService({ onDiagnostic: (d) => seen.push(d) });
    // Typed as the seam on purpose: `TransportSpawnOptions` has no
    // `onDiagnostic`, so this is exactly the call `SessionManager` makes, and
    // it would not compile if the sink had to travel per spawn.
    const seam: SessionTransport = svc;
    const s = seam.spawn({
      id: 'seam',
      command: process.execPath,
      args: [script(`process.stdout.write('not json at all\\n');`)],
      cwd: dir,
    }) as StreamSession;
    sessions.push(s);

    await until(() => seen.length > 0);
    expect(seen[0]).toMatchObject({ sessionId: 'seam', kind: 'parse-failure' });
  });

  it('a per-spawn sink still wins over the service one', async () => {
    const service: StreamDiagnostic[] = [];
    svc = new StreamService({ onDiagnostic: (d) => service.push(d) });
    run(`process.stdout.write('still not json\\n');`, 'override'); // `run` passes its own sink

    await until(() => diagnostics.length > 0);
    await new Promise((r) => setTimeout(r, 50)); // the service sink had its chance
    expect(diagnostics[0]).toMatchObject({ sessionId: 'override', kind: 'parse-failure' });
    expect(service).toEqual([]);
  });

  // Three of the four emit sites are inside stream event handlers, where an
  // escaping exception is an uncaught exception on the MAIN process — a broken
  // log sink must not be how a session dies (P6, fail-open).
  it('a throwing sink neither crashes the pump nor costs the next message', async () => {
    let threw = 0;
    svc = new StreamService({
      onDiagnostic: () => {
        threw++;
        throw new Error('sink is broken');
      },
    });
    const got: unknown[] = [];
    const s = spawnTracked({
      id: 'throwing-sink',
      command: process.execPath,
      args: [
        // ONE write, so both lines land in one chunk and the decoder loop that
        // raises the diagnostic is the same loop that must still deliver the
        // good message. Two writes would usually arrive as two chunks and the
        // second would survive by accident, which is not what this is pinning.
        script(`process.stdout.write('{ this is not json\\n{"type":"result","ok":true}\\n');`),
      ],
      cwd: dir,
    });
    s.onMessage((m) => got.push(m));

    await until(() => got.length === 1);
    expect(threw).toBeGreaterThan(0);
    expect(got[0]).toEqual({ type: 'result', ok: true });
  });
});

// THE COVERAGE THAT USED TO NEED ITS OWN ELECTRON ENTRY POINT, and now does not.
//
// P1's `pty/lifecycle-check.ts` was a separate `electron --run-as-node` script
// with its own npm script and its own CI job, purely because node-pty was a
// NATIVE module and could not load under vitest. `StreamService` has no native
// dependency (`child_process` is core), so the same concurrency coverage runs
// HERE, on all three CI legs, rather than only where someone remembers to invoke
// a script. #952 deleted the script, the job and the module — this is what
// replaced it, and it had already been doing the work.
describe('concurrency — the shape the product actually runs (P2-E18-03)', () => {
  it('12 concurrent sessions each frame their own stream, then all exit', async () => {
    const N = 12;
    const got = new Map<number, string[]>();
    for (let i = 0; i < N; i++) {
      got.set(i, []);
      const s = spawnTracked({
        id: `c${i}`,
        command: process.execPath,
        // a big payload per session, so the chunk boundaries are real and the
        // sessions genuinely interleave rather than completing one at a time
        args: [
          script(`
            const pad = 'p'.repeat(64 * 1024);
            process.stdout.write(JSON.stringify({ who: ${i}, pad }) + '\\n');
            process.stdout.write(JSON.stringify({ who: ${i}, done: true }) + '\\n');
          `),
        ],
        cwd: dir,
      });
      s.onMessage((m) => {
        const rec = m as { who: number; done?: boolean };
        if (rec.done) got.get(i)!.push('done');
      });
    }

    await until(() => [...got.values()].every((v) => v.includes('done')), 30_000);

    // no session picked up another's bytes
    for (let i = 0; i < N; i++) {
      const snap = svc.get(`c${i}`)!.messages.snapshot() as Array<{ who: number }>;
      expect(snap.every((m) => m.who === i)).toBe(true);
      expect(svc.get(`c${i}`)!.health.parseFailures).toBe(0);
    }

    svc.killAll();
    await until(() => svc.list().every((s) => s.exitCode !== null), 15_000);
  }, 60_000);
});

describe('StreamService bookkeeping (P2-E18-03)', () => {
  it('refuses to reuse a live session id', () => {
    run(`setInterval(() => {}, 1000);`, 'dup');
    expect(() => run(`setInterval(() => {}, 1000);`, 'dup')).toThrow(/already exists/);
  });

  it('remove() kills a live session and forgets it', async () => {
    const s = run(`setInterval(() => {}, 1000);`, 'gone');
    await until(() => s.pid > 0);

    svc.remove('gone');

    await until(() => s.exitCode !== null, KILLED_MS);
    expect(svc.get('gone')).toBeUndefined();
  });
  // Both cases spawn; same ceiling and same reason as above (#512).
}, 30_000);

// #700. `remove()` deleted the session from the map and killed the child, and
// stopped there: the stdout `data` handler and every `messageListeners`
// subscriber stayed attached, so bytes already in the buffer when the user hit
// Restart went on being decoded and fanned out against a retired session. That
// is the documented source of the stragglers `StreamPermissions.offer` has a
// branch for.
describe('a retired session stops talking: detach (#700)', () => {
  /** a child that writes one numbered message every 20ms, for ever */
  const chatty = `let n = 0; setInterval(() => process.stdout.write(JSON.stringify({ type: 'tick', n: n++ }) + '\\n'), 20);`;

  /** let the chatty child produce several more messages, if anything is listening */
  const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 300));

  it('detach() stops ingestion while the child is STILL WRITING', async () => {
    // The child is deliberately left ALIVE. A test that killed it first would
    // pass whether or not detach did anything — nothing was going to arrive
    // either way — which is the vacuous shape this has to avoid.
    const s = run(chatty, 'chatty');
    const seen: unknown[] = [];
    s.onMessage((m) => seen.push(m));
    await until(() => seen.length >= 2);

    s.detach();
    const atDetach = seen.length;
    const ringAtDetach = s.messages.size;
    await settle(); // ~15 more ticks written by a child that is still running

    expect(seen.length).toBe(atDetach); // no subscriber heard any of them
    expect(s.messages.size).toBe(ringAtDetach); // and none reached the ring
    expect(s.exitCode).toBeNull(); // the control: it really was still writing
  });

  it('remove() detaches too — the buffered straggler never reaches a subscriber', async () => {
    // THE REAL SHAPE, and the reason this test cannot just reuse `chatty`:
    // `remove` kills the child, so a slow writer stops producing either way and
    // the assertion would pass with the fix reverted. (It did, on the first
    // version of this test.) A straggler is not "a message written later" — it
    // is a message written ALREADY, sitting in the pipe behind us, arriving a
    // tick after the session was retired.
    //
    // So: a child that dumps ~1 MB and leaves. Node hands that up over many
    // chunks and many ticks, so at the moment `remove` lands there are
    // thousands of messages still behind us. Detached, not one more is
    // decoded; attached, they all are.
    const TOTAL = 20_000;
    const burst = `for (let n = 0; n < ${TOTAL}; n++) process.stdout.write(JSON.stringify({ type: 'bulk', n }) + '\\n');`;
    const s = run(burst, 'bulk');
    const seen: unknown[] = [];
    s.onMessage((m) => seen.push(m));
    await until(() => seen.length >= 1);

    svc.remove('bulk');
    const atRemove = seen.length;
    await settle();

    expect(seen.length).toBe(atRemove); // nothing behind us was decoded
    // …and the control: there really WAS a backlog. Without this the test
    // passes on a child that happened to finish early, proving nothing.
    expect(atRemove).toBeLessThan(TOTAL);
  });

  it('but the EXIT path survives it — this is a message detach, not a teardown', async () => {
    // The one way this fix can do damage. `SessionManager.remove` relies on the
    // exit landing after it has dropped the record ("the exit LISTENERS fire
    // either way — they live in the onExit closure"), and that closure is what
    // deletes the session's state directory and announces the death. Detach the
    // exit wiring along with the data handlers and a closed card leaks its state
    // dir and its corpse is never reported.
    const s = run(chatty, 'chatty3');
    const exits: number[] = [];
    s.onExit((code) => exits.push(code));
    await until(() => s.pid > 0);

    svc.remove('chatty3');

    await until(() => exits.length === 1, KILLED_MS);
    expect(s.exitCode).not.toBeNull();
  });

  // MEASURED, and it is why there is no "already exited WITH a backlog" test
  // here (#699 review, second pass). The obvious one — burst 20k lines, let the
  // child exit, then `remove` — cannot be written: Node delivers every stdout
  // chunk to our `data` handler BEFORE it emits `exit`, so by the time
  // `exitCode` is set the backlog is always zero. Two attempts at that test
  // passed with the fix reverted (the first also asserted on `messages.size`,
  // which saturates at the ring's 2000 cap and could never have moved).
  //
  // So the unconditional `s?.detach()` in `remove` is DEFENCE, not a path with a
  // reproduction: it costs nothing and it is correct if the ordering above ever
  // changes. `remove`'s comment says so in those words rather than claiming a
  // straggler it cannot produce. The two tests above cover the case that IS
  // real — a live session with bytes behind it.

  it('detach is idempotent, survives remove() on a corpse, and refuses new subscribers', async () => {
    const s = run(chatty, 'idem');
    await until(() => s.pid > 0);

    expect(() => {
      s.detach();
      s.detach();
    }).not.toThrow();

    // …and a corpse takes it too: `remove` detaches unconditionally, so this
    // reaches an already-detached, already-dead session and must be quiet.
    const dead = run(`process.stdout.write('{"type":"bye"}\\n');`, 'corpse');
    await until(() => dead.exitCode !== null);
    expect(() => svc.remove('corpse')).not.toThrow();

    // a listener added after the detach would be promised a stream that can
    // never arrive; the unsubscriber it gets back still has to be callable
    const late: unknown[] = [];
    const off = s.onMessage((m) => late.push(m));
    await settle();
    expect(late).toEqual([]);
    expect(off).toBeTypeOf('function');
    expect(() => off()).not.toThrow();
  });

  it('stderr KEEPS its handler — killing a session must not delete the reason it died', async () => {
    // The first version of `detach` muted stderr too, which froze `stderrTail`
    // at the moment of the kill. That is precisely the window the #593 exit
    // summary exists to capture: whatever the CLI complains about between the
    // signal and its actual death.
    const s = run(
      `process.stderr.write('before\\n'); setInterval(() => process.stderr.write('after the detach\\n'), 20);`,
      'noisy'
    );
    await until(() => s.stderrSnapshot.includes('before'));

    s.detach(); // deliberately not remove(): the child must stay alive to write
    await settle();

    expect(s.stderrSnapshot).toContain('after the detach');
    expect(diagnostics.some((d) => d.kind === 'stderr' && d.detail.includes('after the detach'))).toBe(
      true
    );
  });
}, 30_000);

// #593: `stderrSnapshot` and `health` were the other two produced-and-dropped
// shapes — maintained on every chunk, read by nothing in the app. They are
// wired (not deleted) into ONE end-of-life summary on the diagnostics channel
// #449 already pointed at the log, because each carries something no other
// vantage point has: the tail survives the live stderr throttle (which keeps
// the FIRST chunks, never the fatal last one), and `pendingBytes` at exit is
// the only record that a message was cut off mid-line.
describe('the exit summary (#593)', () => {
  const summary = (): StreamDiagnostic | undefined => diagnostics.find((d) => d.kind === 'exit');

  it('carries the stderr tail — including what the live throttle dropped', async () => {
    const s = run(`
      // 40 chunks: the live 'stderr' diagnostic logs occurrences 1, 2, 4, 8,
      // 16 and 32 — so the LAST line, the one that explains the death, is
      // exactly what the throttle discards and what the tail must hold.
      let i = 0;
      const t = setInterval(() => {
        if (++i < 40) return process.stderr.write('noise ' + i + '\\n');
        clearInterval(t);
        process.stderr.write('FATAL: the reason it died\\n');
        process.exit(2);
      }, 1);
    `);

    await until(() => s.exitCode !== null, 10_000);
    await until(() => summary() !== undefined);
    expect(summary()!.detail).toContain('FATAL: the reason it died');
    expect(summary()!.detail).toContain('exit 2');
  }, 20_000);

  it('carries the framing counters, including a line the child never finished', async () => {
    const s = run(`
      process.stdout.write('this is not json\\n');
      process.stdout.write('{"type":"assistant","half":'); // no newline, ever
      process.exit(1);
    `);

    await until(() => s.exitCode !== null);
    await until(() => summary() !== undefined);
    expect(summary()!.detail).toContain('parseFailures=1');
    // The truncated line is still sitting in the decoder: a message we will
    // never see, which raised no parse failure (it was never a complete line)
    // and produced no `result`.
    expect(summary()!.detail).toMatch(/pendingBytes=[1-9]/);
  });

  it('says nothing about a clean session — silence is the normal case', async () => {
    const s = run(`process.stdout.write('{"n":1}\\n');`);

    await until(() => s.exitCode !== null);
    await new Promise((r) => setTimeout(r, 50)); // the summary had its chance
    expect(summary()).toBeUndefined();
    expect(diagnostics).toEqual([]);
  });

  // `kill()` settles as code 1 (a signalled child reports no exit code), so
  // without the gate above EVERY card the user closes would log a warning.
  it('says nothing when a healthy session is killed', async () => {
    const s = run(`setInterval(() => {}, 1000);`, 'killed-clean');
    await until(() => s.pid > 0);

    s.kill();

    await until(() => s.exitCode !== null, KILLED_MS);
    await new Promise((r) => setTimeout(r, 50));
    expect(s.exitCode).toBe(1); // the code that would have made this noisy
    expect(summary()).toBeUndefined();
  });

  it('is emitted once, even when exit and error both land', async () => {
    const s = run(`process.stderr.write('something\\n'); process.exit(1);`);

    await until(() => s.exitCode !== null);
    await until(() => summary() !== undefined);
    await new Promise((r) => setTimeout(r, 50));
    expect(diagnostics.filter((d) => d.kind === 'exit')).toHaveLength(1);
  });
  // Every case spawns a real child; same ceiling and same reason as the suites
  // above (#512).
}, 30_000);

// #719: `kill()` closes stdin and waits, and only then takes the whole tree.
// The real CLI exits on EOF in ~200 ms and reaps its own MCP servers
// (`spike/probes/719-kill-tree/`). The tree kill is the backstop for one that
// does not exit. Each case below fails against the old `proc.kill()`.
describe('kill(): graceful first, the tree after a grace (#719)', () => {
  /** alive by PID, which is all a stranded grandchild leaves us to ask about */
  const alive = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };

  it('closes stdin first, so a child that exits on EOF exits in its own way', async () => {
    // A long grace, so the only thing that can end this child in time is the
    // EOF. Code 7 proves it was the child's own exit. A signal reads as 1.
    svc = new StreamService({ killGraceMs: 30_000 });
    const s = run(`
      process.stdin.on('end', () => process.exit(7));
      process.stdin.resume();
      setInterval(() => {}, 1000);
    `);
    await until(() => s.pid > 0);

    s.kill();

    await until(() => s.exitCode !== null);
    expect(s.exitCode).toBe(7);
  });

  it('force-ends a child that ignores EOF, and not before the grace', async () => {
    svc = new StreamService({ killGraceMs: 400 });
    const s = run(`setInterval(() => {}, 1000);`); // never reads stdin
    await until(() => s.pid > 0);

    const t0 = Date.now();
    s.kill();
    await new Promise((r) => setTimeout(r, 200));
    expect(s.exitCode).toBeNull(); // still inside the grace

    await until(() => s.exitCode !== null, KILLED_MS);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(400);
    expect(s.exitCode).toBe(1); // what the #593 summary gate expects of a kill
  });

  it('is idempotent, and a no-op on a child that already exited', async () => {
    const s = run(`setInterval(() => {}, 1000);`);
    await until(() => s.pid > 0);
    expect(() => {
      s.kill();
      s.kill(); // must not re-arm or double the backstop
    }).not.toThrow();
    await until(() => s.exitCode !== null, KILLED_MS);

    const done = run(`process.exit(0);`, 'done');
    await until(() => done.exitCode !== null);
    expect(() => done.kill()).not.toThrow();
    expect(done.exitCode).toBe(0);
  });

  // The launcher case, built the way the app builds it. The stream transport
  // runs `claude.cmd` through cmd.exe (`launchSpec`), so the handle we hold is
  // cmd.exe and the CLI is its CHILD. A hung CLI must not outlive the kill.
  //
  // It has to be a real .cmd launcher, not node → node. libuv puts every child
  // it spawns in a kill-on-close job object, so a node grandchild dies with its
  // node parent whatever we do. The first version of this test passed against a
  // plain `proc.kill()` for exactly that reason. cmd.exe is not a libuv process,
  // and that is the gap the tree kill covers. POSIX has no launcher layer, and
  // `killTree` is a plain kill there, so this is Windows only.
  it.runIf(process.platform === 'win32')(
    'the backstop takes the process behind a cmd.exe launcher, not just the launcher',
    async () => {
      const got: { worker?: number }[] = [];
      const worker = script(`
        process.stdout.write(JSON.stringify({ worker: process.pid }) + '\\n');
        setInterval(() => {}, 1000); // ignores EOF: only the backstop ends it
      `);
      const launcher = path.join(dir, `l${Math.random().toString(36).slice(2)}.cmd`);
      fs.writeFileSync(launcher, `@"${process.execPath}" "${worker}"\r\n`);
      const s = spawnTracked({
        id: 'launched',
        command: launcher,
        args: [],
        cwd: dir,
        onDiagnostic: (d) => diagnostics.push(d),
      });
      s.onMessage((m) => got.push(m));
      await until(() => got.length === 1);
      const pid = got[0].worker!;
      try {
        expect(pid).not.toBe(s.pid); // it really is behind a launcher

        s.kill();

        await until(() => s.exitCode !== null, KILLED_MS);
        await until(() => !alive(pid), 5_000);
      } finally {
        // never leave one on the machine, whatever the assertions said
        if (alive(pid)) process.kill(pid);
      }
    },
    30_000
  );
}, 30_000);

// #719: app quit. `kill()`'s backstop is a timer that an exiting app never
// runs, so `shutdownAll` waits the grace out itself and finishes the job.
describe('shutdownAll: what app quit waits on (#719)', () => {
  const alive = (pid: number): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  const exitsOnEof = `
    process.stdin.on('end', () => process.exit(0));
    process.stdin.resume();
    setInterval(() => {}, 1000);
  `;

  it('hasLive: what quit asks before holding the app, removed-but-dying included', async () => {
    // Quit holds the app only when this says yes. A false yes would delay every
    // quit, and a false no would skip the drain.
    svc = new StreamService({ killGraceMs: 30_000 });
    expect(svc.hasLive()).toBe(false);
    const s = run(`setInterval(() => {}, 1000);`, 'h');
    await until(() => s.pid > 0);
    expect(svc.hasLive()).toBe(true);
    svc.remove('h'); // out of the map, still inside its grace
    expect(svc.hasLive()).toBe(true);
    s.killNow();
    await until(() => s.exitCode !== null, KILLED_MS);
    expect(svc.hasLive()).toBe(false);
  });

  it('resolves at once with nothing running', async () => {
    // A ten-minute grace: waiting any of it would time the test out, so
    // resolving at all is the assertion. No stopwatch for load to spend (#651).
    await svc.shutdownAll(600_000);
  });

  /**
   * Assert a child ended by its own exit, and make a failure name the cause
   * (#1889). Exit 1 alone cannot say: it is both what one of our kills leaves
   * (on Windows `taskkill /F` gives code 1 and no signal) and what a child
   * that failed by itself returns. So the assertion carries whether a kill
   * path ran (`kill()`'s backstop and `shutdownAll`'s both go through
   * `killNow`), and the message carries the child's stderr. Stderr is shown,
   * not asserted empty: a runner whose node prints a warning has not failed.
   * Call it before the kill, so the spy sees it; it returns the check.
   */
  const expectOwnExit = (s: StreamSession): (() => void) => {
    const killNow = vi.spyOn(s, 'killNow');
    return () =>
      expect(
        { exitCode: s.exitCode, killPathRan: killNow.mock.calls.length > 0 },
        `child '${s.id}' ended; its stderr: ${JSON.stringify(s.stderrSnapshot.trim())}`
      ).toEqual({ exitCode: 0, killPathRan: false });
  };

  it('lets CLIs that honour EOF end themselves, without waiting out the grace', async () => {
    // Both graces are longer than the test. The file's 200 ms session grace
    // used to apply here, and `kill()` arms that backstop when `shutdownAll`
    // closes stdin: a child a loaded runner had not yet brought to its 'end'
    // handler was tree-killed 200 ms later and exited 1, whatever grace
    // `shutdownAll` was given. That reproduces the one sighting (#1889,
    // release build of 0.8.153: exit 1, nothing else recorded) every time
    // with a slow starter. With 30 s, nothing but the children's own EOF
    // handling can end them in time.
    svc = new StreamService({ killGraceMs: 30_000 });
    const a = run(exitsOnEof, 'a');
    // The slow start, made certain rather than left to the runner: this one
    // listens a second after it is spawned, long after its EOF has been sent.
    const b = run(
      `
      setTimeout(() => {
        process.stdin.on('end', () => process.exit(0));
        process.stdin.resume();
      }, 1000);
      setInterval(() => {}, 1000);
    `,
      'b'
    );
    const checkA = expectOwnExit(a);
    const checkB = expectOwnExit(b);
    await until(() => a.pid > 0 && b.pid > 0);

    // a ten-minute grace, for the reason the case above gives (#651)
    await svc.shutdownAll(600_000);

    // their own exit, not a kill
    checkA();
    checkB();
  }, 20_000);

  it('ends one that ignores EOF once the grace is up', async () => {
    // A 30 s session grace stands in for the app exiting: kill()'s own timer
    // never fires, so only shutdownAll can end this child.
    svc = new StreamService({ killGraceMs: 30_000 });
    const s = run(`setInterval(() => {}, 1000);`);
    await until(() => s.pid > 0);

    await svc.shutdownAll(300);

    // the kill is carried out; the exit's arrival is the OS's (#651)
    await until(() => s.exitCode !== null, 10_000);
  }, 20_000);

  it('also finishes a session removed a moment before quit, still inside its grace', async () => {
    // A 30 s kill grace: left to its own timer this child would outlive the
    // test. Only `shutdownAll` knowing about removed-but-dying sessions ends it.
    svc = new StreamService({ killGraceMs: 30_000 });
    const s = run(`setInterval(() => {}, 1000);`, 'closed');
    await until(() => s.pid > 0);
    svc.remove('closed');

    await svc.shutdownAll(300);

    await until(() => s.exitCode !== null, 10_000);
  }, 20_000);

  // Windows: the survivor sits behind a cmd.exe launcher, as a real CLI does,
  // and by the time shutdownAll resolves, the tree kill has been CARRIED OUT,
  // not just started. That is the property quit depends on, because the
  // killer dies with the app.
  it.runIf(process.platform === 'win32')(
    'has taken the process behind the launcher by the time it resolves',
    async () => {
      // A 30 s session grace stands in for the app exiting: kill()'s own
      // timer never fires, so only shutdownAll can end this child.
      svc = new StreamService({ killGraceMs: 30_000 });
      const got: { worker?: number }[] = [];
      const worker = script(`
        process.stdout.write(JSON.stringify({ worker: process.pid }) + '\\n');
        setInterval(() => {}, 1000);
      `);
      const launcher = path.join(dir, `q${Math.random().toString(36).slice(2)}.cmd`);
      fs.writeFileSync(launcher, `@"${process.execPath}" "${worker}"\r\n`);
      const s = spawnTracked({ id: 'quit', command: launcher, args: [], cwd: dir });
      s.onMessage((m) => got.push(m));
      await until(() => got.length === 1);
      const pid = got[0].worker!;
      try {
        await svc.shutdownAll(300);
        // a few ms for the kernel to finish tearing down what taskkill ended
        await until(() => !alive(pid), 1_000);
      } finally {
        if (alive(pid)) process.kill(pid);
      }
    },
    20_000
  );
}, 30_000);
