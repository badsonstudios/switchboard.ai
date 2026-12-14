import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { cleanupTempDirs, tempDir } from '../../test-temp-dirs';
import { SessionManager, PtyLike } from './session-manager';
import { transition, SessionStatus } from './state-machine';
import { ContributionRegistry } from '../../shared/extensibility/registry';
import { MainContributions } from '../extensibility/contributions';
import { LogSink, Logger, createLogger } from '../log/logger';

// ---- fakes ------------------------------------------------------------------
function fakeRegistry(): ContributionRegistry<MainContributions> {
  const r = new ContributionRegistry<MainContributions>();
  r.register('provider-adapter', {
    manifest: { id: 'fake', displayName: 'Fake', version: '0', capabilities: ['sessions.spawn'] },
    buildSpawn: (o) => ({ command: 'fake-cli', args: o.resumeSessionId ? ['--resume', o.resumeSessionId] : [], env: {} }),
  });
  return r;
}

class FakePtys implements PtyLike {
  spawned: Array<{ id: string; command: string; args: string[] }> = [];
  exitHandlers = new Map<string, (code: number) => void>();
  removed: string[] = [];
  /** what every spawned process "wrote to stderr" (issue 1651) */
  stderr = '';
  spawn(opts: { id: string; command: string; args: string[] }) {
    this.spawned.push(opts);
    return {
      pid: 1000 + this.spawned.length,
      lastStderr: () => this.stderr,
      onExit: (l: (code: number) => void) => {
        this.exitHandlers.set(opts.id, l);
        return () => {};
      },
      kill: () => this.exitHandlers.get(opts.id)?.(0),
    };
  }
  remove(id: string): void {
    this.removed.push(id);
    this.exitHandlers.get(id)?.(0);
  }
}

let dir: string;
let ptys: FakePtys;
let mgr: SessionManager;
beforeEach(() => {
  dir = tempDir('sb-sm-');
  ptys = new FakePtys();
  const sink = new LogSink({ dir });
  mgr = new SessionManager(fakeRegistry(), ptys, createLogger(sink, 'sessions'), dir);
});
// One state dir per test, deleted at the end of it (#213). The ptys are fakes,
// so nothing outlives the test to hold the folder open.
afterEach(() => cleanupTempDirs());

const identity = { title: 't', folder: 'C:/tmp/x', providerId: 'fake' };

// ---- the REAL recorded work cycle from the S-06 spike run -------------------
// spike/findings/artifacts/s06/transitions.json: SessionStart ->
// UserPromptSubmit -> Notification(permission_prompt) -> Stop
const S06_REAL_CYCLE = [
  { ev: { kind: 'hook', event: 'SessionStart' } as const, expect: 'idle' }, // ready-not-working (2026-07-22)
  { ev: { kind: 'hook', event: 'UserPromptSubmit' } as const, expect: 'working' },
  {
    ev: { kind: 'hook', event: 'Notification', notificationType: 'permission_prompt', message: 'Claude needs your permission' } as const,
    expect: 'needs-permission',
  },
  { ev: { kind: 'hook', event: 'Stop' } as const, expect: 'done' },
];

describe('state machine vs the recorded real cycle (S-06 artifact)', () => {
  it('replays the spike transitions exactly', () => {
    let status: SessionStatus = 'starting';
    for (const step of S06_REAL_CYCLE) {
      status = transition(status, step.ev).status;
      expect(status).toBe(step.expect);
    }
  });

  it('SubagentStop is transient; unknown hooks never transition', () => {
    expect(transition('working', { kind: 'hook', event: 'SubagentStop' })).toMatchObject({
      changed: false,
      note: 'subagent-done',
    });
    expect(transition('working', { kind: 'hook', event: 'FutureThing' })).toMatchObject({
      changed: false,
      note: 'unknown-hook:FutureThing',
    });
  });

  // Issue 1706: the Interrupt hook says WHO stopped the turn, not that it
  // ended. The stream's turn end is still the done authority, and a held
  // request still pins its wait (1268, 1340): the manager reads `source`.
  it('Interrupt never moves the status, from any status', () => {
    for (const from of ['working', 'needs-permission', 'needs-input', 'idle', 'done'] as const) {
      const r = transition(from, { kind: 'hook', event: 'Interrupt', source: 'user' });
      expect(r.changed).toBe(false);
      expect(r.status).toBe(from);
    }
    expect(transition('working', { kind: 'hook', event: 'Interrupt', source: 'session' }).note).toBe('interrupted');
    expect(
      transition('needs-permission', { kind: 'hook', event: 'Interrupt', source: 'user' }, { held: true }).note
    ).toBe('request-still-held');
  });

  it('exit codes: 0 -> done, nonzero -> crashed, after done -> done', () => {
    expect(transition('working', { kind: 'exit', code: 1 }).status).toBe('crashed');
    expect(transition('working', { kind: 'exit', code: 0 }).status).toBe('done');
    expect(transition('done', { kind: 'exit', code: -1073741510 }).status).toBe('done');
  });

  it('permission hold/resolve (the E2-05+ authority path)', () => {
    expect(transition('working', { kind: 'permission-held' }).status).toBe('needs-permission');
    expect(transition('needs-permission', { kind: 'permission-resolved' }).status).toBe('working');
  });

  it('auto-compact SessionStart never interrupts a turn (review P1 #11)', () => {
    // the CLI fires SessionStart(source:'compact') MID-TURN during
    // auto-compaction; the turn resumes right after — status must hold
    expect(transition('working', { kind: 'hook', event: 'SessionStart', source: 'compact' })).toMatchObject({
      status: 'working',
      changed: false,
      note: 'compacting',
    });
    // a `/clear` finishing, and a SessionStart that names no source, still read idle
    expect(transition('working', { kind: 'hook', event: 'SessionStart', source: 'clear' }).status).toBe('idle');
    expect(transition('working', { kind: 'hook', event: 'SessionStart' }).status).toBe('idle');
  });

  it('a prompt sent while the CLI is still starting stays "working" when start-up reports in (#1003)', () => {
    // The reported sequence, read off the diagnostic bundle: a resumed card is
    // promoted to idle at the spawn, the user presses Clear 5 s later, and the
    // CLI — still loading the conversation — reports its start-up 1.6 s after
    // that. The `/clear` is queued, not dropped, so the card must not say
    // "ready" while it is outstanding.
    let status = transition('starting', { kind: 'transport-ready' }).status;
    expect(status).toBe('idle');
    status = transition(status, { kind: 'prompt-sent' }).status;
    expect(status).toBe('working');
    for (const source of ['resume', 'startup']) {
      expect(transition(status, { kind: 'hook', event: 'SessionStart', source })).toMatchObject({
        status: 'working',
        changed: false,
        note: 'prompt-queued-during-startup',
      });
    }
    // …and the queued `/clear` finishing is what ends it
    expect(transition(status, { kind: 'hook', event: 'SessionStart', source: 'clear' }).status).toBe('idle');
    expect(transition(status, { kind: 'stream', signal: 'turn-end', label: 'result' }).status).toBe('done');
  });

  it('start-up with nothing queued still reads idle (Dan 2026-07-22: resumed sessions claimed to be working at boot)', () => {
    for (const from of ['starting', 'idle'] as const) {
      expect(transition(from, { kind: 'hook', event: 'SessionStart', source: 'resume' }).status).toBe('idle');
      expect(transition(from, { kind: 'hook', event: 'SessionStart', source: 'startup' }).status).toBe('idle');
    }
  });

  it('done is turn-terminal: idle notifications and keystrokes never revive it', () => {
    // the real ClaudeMon bug: done -> needs-input -> working via a stray key
    expect(
      transition('done', { kind: 'hook', event: 'Notification', message: 'Claude is waiting' })
    ).toMatchObject({ status: 'done', changed: false });
    expect(transition('done', { kind: 'user-input' })).toMatchObject({ status: 'done', changed: false });
    expect(transition('done', { kind: 'hook', event: 'SubagentStop' })).toMatchObject({ status: 'done' });
    expect(transition('done', { kind: 'hook', event: 'PostToolUse' })).toMatchObject({ status: 'done' });
    // ...but a genuinely new turn (UserPromptSubmit) does leave done
    expect(transition('done', { kind: 'hook', event: 'UserPromptSubmit' }).status).toBe('working');
  });

  it('a keystroke never forces working (it is not a submitted prompt)', () => {
    expect(transition('needs-input', { kind: 'user-input' })).toMatchObject({ status: 'needs-input', changed: false });
    expect(transition('working', { kind: 'user-input' })).toMatchObject({ status: 'working', changed: false });
  });
});

describe('interactive question tools block on a human (#92)', () => {
  // Probed against real claude 2.1.220 in a PTY (-p mode never offers the
  // tool): the question arrives, and ~6s later the CLI's debounced nudge
  // arrives as notification_type 'permission_prompt'. (The two tests that drove
  // the question in as a `PreToolUse` hook went with that arm, issue 1674: the
  // CLI is no longer registered to send it.)

  it("the CLI's late permission_prompt does not relabel a pending question", () => {
    // it calls every on-screen dialog a permission prompt; demoting here would
    // show "needs permission" with no approval bar, because nothing was held
    const r = transition('needs-input', {
      kind: 'hook',
      event: 'Notification',
      notificationType: 'permission_prompt',
      message: 'Claude needs your permission',
    });
    expect(r.status).toBe('needs-input');
    expect(r.changed).toBe(false);
  });

  it('a genuine permission prompt from working still flips to needs-permission', () => {
    expect(
      transition('working', {
        kind: 'hook',
        event: 'Notification',
        notificationType: 'permission_prompt',
        message: 'Claude needs your permission',
      }).status
    ).toBe('needs-permission');
  });

  it('answering the question resumes the turn', () => {
    expect(transition('needs-input', { kind: 'hook', event: 'PostToolUse' }).status).toBe('working');
  });
});

describe('SessionManager (done-when: observable transitions through the cycle)', () => {
  it('create -> real cycle -> transitions logged and queryable', () => {
    const seen: string[] = [];
    mgr.onStatusChange((c) => seen.push(`${c.from}->${c.to}`));
    const s = mgr.create(identity);
    for (const step of S06_REAL_CYCLE) mgr.apply(s.id, step.ev);

    expect(mgr.get(s.id)!.status).toBe('done');
    const t = mgr.transitions(s.id);
    expect(t.map((x) => x.to)).toEqual(['idle', 'working', 'needs-permission', 'done']);
    expect(t.every((x) => x.sessionId === s.id)).toBe(true);
    expect(seen).toEqual(['starting->idle', 'idle->working', 'working->needs-permission', 'needs-permission->done']);
    // and the log file carries it, sessionId-filterable (E1-05 contract)
    const lines = fs
      .readFileSync(path.join(dir, 'switchboard.log'), 'utf8')
      .trim()
      .split('\n')
      // `JSON.parse` hands back `any`; this is where that stops. Reading the
      // log line as `Record<string, unknown>` keeps the filter and the
      // assertion below checked instead of letting an `any` walk through them.
      .map((l) => JSON.parse(l) as Record<string, unknown>)
      .filter((r) => r.sessionId === s.id && r.msg === 'session status');
    expect(lines.map((r) => r.to)).toEqual(['idle', 'working', 'needs-permission', 'done']);
  });

  it('kill flips to done via exit(0); crash via nonzero', () => {
    const a = mgr.create(identity);
    mgr.kill(a.id);
    expect(mgr.get(a.id)!.status).toBe('done');

    const b = mgr.create(identity);
    ptys.exitHandlers.get(b.id)!(1);
    expect(mgr.get(b.id)!.status).toBe('crashed');
  });

  it('late events for removed sessions are dropped silently', () => {
    expect(() => mgr.apply('ghost', { kind: 'hook', event: 'Stop' })).not.toThrow();
  });

  it('onSessionExit fires: kill = not crashed, nonzero-without-kill = crashed', () => {
    const exits: Array<{ crashed: boolean; code: number }> = [];
    mgr.onSessionExit((e) => exits.push({ crashed: e.crashed, code: e.code }));

    const a = mgr.create(identity);
    mgr.kill(a.id); // FakePtys.kill -> exit(0)
    expect(exits.at(-1)).toEqual({ crashed: false, code: 0 });

    const b = mgr.create(identity);
    ptys.exitHandlers.get(b.id)!(1); // spontaneous nonzero exit = a crash
    expect(exits.at(-1)).toEqual({ crashed: true, code: 1 });
  });

  it("issue 1651: records the person's own options, hands them to the adapter, and a crash names them", () => {
    const seen: Array<readonly string[] | undefined> = [];
    const reg = new ContributionRegistry<MainContributions>();
    reg.register('provider-adapter', {
      manifest: { id: 'fake', displayName: 'Fake', version: '0', capabilities: ['sessions.spawn'] },
      buildSpawn: (o) => {
        seen.push(o.extraArgs);
        return { command: 'fake-cli', args: [], env: {} };
      },
    });
    const m = new SessionManager(reg, ptys, createLogger(new LogSink({ dir }), 'sessions'), dir);
    const exits: unknown[] = [];
    m.onSessionExit((e) => exits.push(e));

    // none: the adapter sees no field at all, and the record carries none
    const plain = m.create(identity);
    expect(seen.at(-1)).toBeUndefined();
    expect(plain.extraArgs).toBeUndefined();
    ptys.exitHandlers.get(plain.id)!(1);
    expect(exits.at(-1)).toEqual({ sessionId: plain.id, code: 1, crashed: true });

    // some: on the record (what the card shows) and handed to the adapter
    const a = m.create(identity, { extraArgs: ['--model opus', '--zz-nope'] });
    expect(seen.at(-1)).toEqual(['--model opus', '--zz-nope']);
    expect(m.get(a.id)?.extraArgs).toEqual(['--model opus', '--zz-nope']);
    // the CLI refused one: the exit lists them and names that one
    ptys.stderr = "error: unknown option '--zz-nope'\n";
    ptys.exitHandlers.get(a.id)!(1);
    expect(exits.at(-1)).toEqual({
      sessionId: a.id,
      code: 1,
      crashed: true,
      extraArgs: ['--model opus', '--zz-nope'],
      refusedExtraArg: '--zz-nope',
    });

    // a crash the CLI did not blame on any of them: listed, none named
    ptys.stderr = 'something else broke';
    const b2 = m.create(identity, { extraArgs: ['--brief'] });
    ptys.exitHandlers.get(b2.id)!(3);
    expect(exits.at(-1)).toEqual({ sessionId: b2.id, code: 3, crashed: true, extraArgs: ['--brief'] });

    // an ending nobody would call a crash says nothing about them
    const c = m.create(identity, { extraArgs: ['--brief'] });
    m.kill(c.id);
    expect(exits.at(-1)).toEqual({ sessionId: c.id, code: 0, crashed: false });
  });

  it('remove drops the record so it leaves the list (card closed)', () => {
    const a = mgr.create(identity);
    expect(mgr.get(a.id)).toBeDefined();
    mgr.remove(a.id);
    expect(mgr.get(a.id)).toBeUndefined();
    expect(mgr.list().find((s) => s.id === a.id)).toBeUndefined();
  });
});

// An unknown session id is a LOGGED NO-OP everywhere in this class (issue 347).
//
// `kill` and `rename` went through a private `mustGet` that threw
// `unknown session "<id>"`; every other method has always tolerated an id it
// does not know (`apply`: "late events for removed sessions are dropped, not
// fatal", plus `remove`, `setNativeSessionId`, `submitPrompt`, `interrupt`,
// `get`). So the throw was the outlier inside the class, and it was the one that
// could reach the renderer: `sessions:rename` handed it whatever id it was given
// over a bridge call nobody catches.
//
// Both ways to get here are races, not defects — a session that exited or was
// closed while a rename was in flight, and `hook-check` killing a process that
// has already died — so they are dropped and logged rather than thrown.
describe('an unknown session id is answered, never thrown (issue 347)', () => {
  /** the same manager, wired to a log a test can read */
  function withLog(): { m: SessionManager; warnings: string[] } {
    const warnings: string[] = [];
    const log: Logger = {
      debug: () => {},
      info: () => {},
      warn: (msg: string) => warnings.push(msg),
      error: () => {},
      child: () => log,
    };
    return { m: new SessionManager(fakeRegistry(), ptys, log, dir), warnings };
  }

  it('renaming a session that is not there does nothing, loudly', () => {
    const { m, warnings } = withLog();

    expect(() => m.rename('ghost', 'a better name')).not.toThrow();

    expect(warnings).toEqual(['rename for an unknown session — ignored']);
    expect(m.get('ghost')).toBeUndefined();
  });

  it('killing a session that is not there does nothing, loudly — and reaches no transport', () => {
    const { m, warnings } = withLog();

    expect(() => m.kill('ghost')).not.toThrow();

    expect(warnings).toEqual(['kill for an unknown session — ignored']);
    // the important half: nothing was asked to die
    expect(ptys.removed).toEqual([]);
  });

  it('a non-string title is dropped instead of becoming a TypeError in trim()', () => {
    const { m } = withLog();
    const a = m.create(identity);

    expect(() => m.rename(a.id, 42 as unknown as string)).not.toThrow();

    expect(m.get(a.id)!.identity.title).toBe('t');
  });

  it('still renames and still kills a session it knows, and says nothing about it', () => {
    const { m, warnings } = withLog();
    const a = m.create(identity);

    m.rename(a.id, '  renamed  ');
    m.kill(a.id);

    expect(m.get(a.id)!.identity.title).toBe('renamed'); // trimmed, as before
    expect(ptys.removed).toEqual([a.id]);
    expect(warnings).toEqual([]);
  });

  it('a blank rename is still dropped, and is not a warning', () => {
    // #294's rule, unchanged: a blank title is an edit that went nowhere
    const { m, warnings } = withLog();
    const a = m.create(identity);

    m.rename(a.id, '   ');

    expect(m.get(a.id)!.identity.title).toBe('t');
    expect(warnings).toEqual([]);
  });
});
