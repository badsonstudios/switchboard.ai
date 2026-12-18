// Issue 1706 — who stopped a turn: you, another session, or Claude Code.
//
// Two witnesses, either of which may come first: the turn's END on the stream,
// and the CLI's `Interrupt` hook on the hook listener (2.1.335 and later),
// which the CLI spawns at the end of the turn without waiting on it, so it
// usually lands just after the `result`. The app's own Stop is known without
// the CLI. Once per turn; an ordinary finished turn says nothing.
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanupTempDirs, tempDir } from '../../test-temp-dirs';
import { SessionManager, stopperFromCli } from './session-manager';
import { ContributionRegistry } from '../../shared/extensibility/registry';
import { MainContributions } from '../extensibility/contributions';
import { claudeEvents } from '../providers/claude-events';
import { claudeControls } from '../providers/claude-controls';
import { SessionTransport } from '../transport/transport';
import { LogSink, createLogger } from '../log/logger';
import type { SessionEvent } from './state-machine';
import type { TurnStopped } from '../../shared/sessions';

class SendingTransport implements SessionTransport {
  sent: unknown[] = [];
  spawn() {
    return {
      pid: 1,
      onExit: () => () => {},
      onMessage: () => () => {},
      send: (m: unknown) => {
        this.sent.push(m);
      },
      kill: () => {},
    };
  }
  remove(): void {}
}

/** PTY-shaped: bytes only, no typed send — so no interrupt either */
class ByteTransport implements SessionTransport {
  spawn() {
    return { pid: 2, onExit: () => () => {}, kill: () => {} };
  }
  remove(): void {}
}

function registry(): ContributionRegistry<MainContributions> {
  const r = new ContributionRegistry<MainContributions>();
  r.register('provider-adapter', {
    manifest: { id: 'fake', displayName: 'Fake', version: '0', capabilities: ['sessions.spawn'] },
    capabilities: { events: claudeEvents, controls: claudeControls },
    buildSpawn: () => ({ command: 'cli', args: [], env: {}, transport: 'stream' }),
  });
  return r;
}

const identity = { title: 't', folder: 'C:/tmp/x', providerId: 'fake' };
let dir: string;

beforeEach(() => {
  dir = tempDir('sb-1706-');
});
afterEach(() => cleanupTempDirs());

const promptSent: SessionEvent = { kind: 'prompt-sent' };
const output: SessionEvent = { kind: 'stream', signal: 'output', label: 'assistant' };
// how a stopped turn ends: in an error (issue 1962, seen live on 2.1.352)
const turnEnd: SessionEvent = {
  kind: 'stream',
  signal: 'turn-end',
  label: 'result:error_during_execution',
  failed: true,
};
const finished: SessionEvent = { kind: 'stream', signal: 'turn-end', label: 'result:success' };
const interruptHook = (source?: string): SessionEvent => ({ kind: 'hook', event: 'Interrupt', source });

function setup(): { mgr: SessionManager; id: string; told: TurnStopped[] } {
  const mgr = new SessionManager(
    registry(),
    new ByteTransport(),
    createLogger(new LogSink({ dir }), 'sessions'),
    dir,
    { stream: new SendingTransport() }
  );
  const told: TurnStopped[] = [];
  mgr.onTurnStopped((s) => told.push(s));
  const id = mgr.create(identity).id;
  return { mgr, id, told };
}

describe('who stopped the turn (issue 1706)', () => {
  it("the app's own Stop says \"you\" at the turn's end, with no Interrupt hook at all (an older CLI)", () => {
    const { mgr, id, told } = setup();
    mgr.apply(id, promptSent);
    mgr.apply(id, output);
    expect(mgr.interrupt(id)).toBe(true);
    expect(told).toEqual([]); // not yet: the turn has not ended
    mgr.apply(id, turnEnd);
    expect(told.map((t) => t.by)).toEqual(['you']);
    expect(told[0].sessionId).toBe(id);
    expect(mgr.get(id)!.status).toBe('done');
    expect(mgr.get(id)!.stoppedBy).toBe('you');
  });

  it("the app's own Stop is \"you\" even when the CLI's hook says otherwise, and is said once", () => {
    const { mgr, id, told } = setup();
    mgr.apply(id, promptSent);
    mgr.interrupt(id);
    mgr.apply(id, turnEnd);
    mgr.apply(id, interruptHook('user')); // the hook landing after the result
    expect(told.map((t) => t.by)).toEqual(['you']);
  });

  it('the hook landing BEFORE the result is attributed once, and the status is the stream\'s to move', () => {
    const { mgr, id, told } = setup();
    mgr.apply(id, promptSent);
    mgr.interrupt(id);
    mgr.apply(id, interruptHook('user'));
    expect(told.map((t) => t.by)).toEqual(['you']);
    expect(mgr.get(id)!.status).toBe('working');
    mgr.apply(id, turnEnd);
    expect(told).toHaveLength(1);
    expect(mgr.get(id)!.status).toBe('done');
    expect(mgr.get(id)!.stoppedBy).toBe('you');
  });

  it.each([
    ['session', 'session'],
    ['system', 'claude-code'],
    ['user', 'you'],
  ] as const)("a stop the app did not send takes the CLI's word: source %s -> %s", (source, by) => {
    const { mgr, id, told } = setup();
    mgr.apply(id, promptSent);
    mgr.apply(id, turnEnd);
    mgr.apply(id, interruptHook(source));
    expect(told.map((t) => t.by)).toEqual([by]);
    expect(mgr.get(id)!.stoppedBy).toBe(by);
  });

  it('a source this build does not know, or none, says nothing (fail open)', () => {
    const { mgr, id, told } = setup();
    mgr.apply(id, promptSent);
    mgr.apply(id, turnEnd);
    mgr.apply(id, interruptHook('robot'));
    mgr.apply(id, interruptHook(undefined));
    expect(told).toEqual([]);
    expect(mgr.get(id)!.stoppedBy).toBeUndefined();
  });

  it('an ordinary finished turn says nothing', () => {
    const { mgr, id, told } = setup();
    mgr.apply(id, promptSent);
    mgr.apply(id, output);
    mgr.apply(id, finished);
    expect(told).toEqual([]);
    expect(mgr.get(id)!.status).toBe('done');
    expect(mgr.get(id)!.stoppedBy).toBeUndefined();
  });

  it('a Stop pressed on a calm session ends nothing, and does not label the next turn', () => {
    const { mgr, id, told } = setup();
    mgr.interrupt(id); // no turn running
    mgr.apply(id, promptSent);
    mgr.apply(id, finished);
    expect(told).toEqual([]);
  });

  it('the next turn starts clean: its stop is told again, and the old one is forgotten', () => {
    const { mgr, id, told } = setup();
    mgr.apply(id, promptSent);
    mgr.interrupt(id);
    mgr.apply(id, turnEnd);
    mgr.apply(id, interruptHook('user')); // the first turn's own hook
    expect(mgr.get(id)!.stoppedBy).toBe('you');
    mgr.apply(id, promptSent);
    expect(mgr.get(id)!.stoppedBy).toBeUndefined();
    mgr.apply(id, turnEnd);
    mgr.apply(id, interruptHook('session'));
    expect(told.map((t) => t.by)).toEqual(['you', 'session']);
  });

  // The review's two cases: the CLI keeps queued prompts across a stop, so the
  // stopped turn's hook can land in the NEXT turn, or after it has finished.
  it("Stop pressed again in the queued turn: the first turn's late hook is absorbed, the second is told at its end", () => {
    const { mgr, id, told } = setup();
    mgr.apply(id, promptSent);
    mgr.interrupt(id);
    mgr.apply(id, turnEnd);
    mgr.apply(id, output); // the queued prompt's turn
    mgr.interrupt(id);
    mgr.apply(id, interruptHook('user')); // the FIRST turn's hook, late
    expect(told).toHaveLength(1);
    mgr.apply(id, turnEnd);
    expect(told.map((t) => t.by)).toEqual(['you', 'you']);
    mgr.apply(id, interruptHook('user')); // the second turn's own
    expect(told).toHaveLength(2);
  });

  it("a queued turn that FINISHES before the stopped turn's hook lands is not called stopped", () => {
    const { mgr, id, told } = setup();
    mgr.apply(id, promptSent);
    mgr.interrupt(id);
    mgr.apply(id, turnEnd);
    mgr.apply(id, output);
    mgr.apply(id, finished);
    mgr.apply(id, interruptHook('user')); // the first turn's, very late
    expect(told.map((t) => t.by)).toEqual(['you']);
    expect(mgr.get(id)!.stoppedBy).toBeUndefined();
  });

  it('a hook owed for longer than the window is not absorbed: it is a new stop', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-14T10:00:00Z'));
      const { mgr, id, told } = setup();
      mgr.apply(id, promptSent);
      mgr.interrupt(id);
      mgr.apply(id, turnEnd); // its hook never comes (registered after a slow version check)
      mgr.apply(id, promptSent);
      mgr.apply(id, turnEnd);
      vi.setSystemTime(new Date('2026-12-14T10:00:11Z'));
      mgr.apply(id, interruptHook('system'));
      expect(told.map((t) => t.by)).toEqual(['you', 'claude-code']);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a late hook landing after the CLI started the next (queued) turn is dropped, not pinned on it", () => {
    const { mgr, id, told } = setup();
    mgr.apply(id, promptSent);
    mgr.apply(id, turnEnd); // stopped by someone else; the queued prompt runs at once
    mgr.apply(id, output);
    mgr.apply(id, interruptHook('session')); // the first turn's hook, late
    mgr.apply(id, finished);
    expect(told).toEqual([]);
    expect(mgr.get(id)!.stoppedBy).toBeUndefined();
  });

  // Issue 1962: the edge 1706 left. The queued turn starts AND finishes before
  // the stopped turn's hook lands, so the hook finds no turn running; the
  // queued turn ended on its own (not failed), so the hook is not its.
  it.each(['session', 'system', 'user'])(
    "a stop the app did not send, then a queued turn done before its hook lands: nothing is pinned on the quick turn (%s)",
    (source) => {
      const { mgr, id, told } = setup();
      mgr.apply(id, promptSent);
      mgr.apply(id, output);
      mgr.apply(id, turnEnd); // stopped by Claude Code or another session
      mgr.apply(id, output); // the queued prompt's turn, a local command say
      mgr.apply(id, finished); // ...over in well under 0.1 s
      mgr.apply(id, interruptHook(source)); // the FIRST turn's hook, late
      expect(told).toEqual([]);
      expect(mgr.get(id)!.stoppedBy).toBeUndefined();
    }
  );

  it('a clean end only covers its own turn: the next stopped turn is told again', () => {
    const { mgr, id, told } = setup();
    mgr.apply(id, promptSent);
    mgr.apply(id, finished);
    mgr.apply(id, promptSent);
    mgr.apply(id, turnEnd);
    mgr.apply(id, interruptHook('system'));
    expect(told.map((t) => t.by)).toEqual(['claude-code']);
  });

  it('a hook after an EXIT is not judged by the turn before it', () => {
    const { mgr, id, told } = setup();
    mgr.apply(id, promptSent);
    mgr.apply(id, finished);
    mgr.apply(id, promptSent);
    mgr.apply(id, { kind: 'exit', code: 1 });
    mgr.apply(id, interruptHook('session'));
    expect(told.map((t) => t.by)).toEqual(['session']);
  });

  it("...and after the app's own Stop, the late hook does not tell it twice", () => {
    const { mgr, id, told } = setup();
    mgr.apply(id, promptSent);
    mgr.interrupt(id);
    mgr.apply(id, turnEnd);
    mgr.apply(id, output); // the queued prompt's turn
    mgr.apply(id, interruptHook('user'));
    mgr.apply(id, finished);
    expect(told.map((t) => t.by)).toEqual(['you']);
    // the queued turn finished on its own: its card says nothing about a stop
    expect(mgr.get(id)!.stoppedBy).toBeUndefined();
  });

  it('the stop is told after the status change it explains', () => {
    const { mgr, id } = setup();
    const order: string[] = [];
    mgr.onStatusChange((c) => order.push(`status:${c.to}`));
    mgr.onTurnStopped((s) => order.push(`stopped:${s.by}`));
    mgr.apply(id, promptSent);
    mgr.interrupt(id);
    mgr.apply(id, turnEnd);
    expect(order.slice(-2)).toEqual(['status:done', 'stopped:you']);
  });

  it('a throwing listener costs nothing', () => {
    const { mgr, id, told } = setup();
    mgr.onTurnStopped(() => {
      throw new Error('boom');
    });
    mgr.apply(id, promptSent);
    mgr.interrupt(id);
    expect(() => mgr.apply(id, turnEnd)).not.toThrow();
    expect(told).toHaveLength(1);
  });

  it('stopperFromCli maps only the three documented values', () => {
    expect(stopperFromCli('user')).toBe('you');
    expect(stopperFromCli('session')).toBe('session');
    expect(stopperFromCli('system')).toBe('claude-code');
    expect(stopperFromCli('User')).toBeUndefined();
    expect(stopperFromCli(undefined)).toBeUndefined();
  });
});
