// Issue 2015: the steps Claude Code's auto mode refused in a turn, said at the
// turn's end, and the turn counted as "needs you". Frame shapes read off the
// 2.1.332 binary's code, confirmed in the PATH CLI 2.1.352's strings
// (`spike/findings/2015-auto-mode-blocked.md`). No real turn was spent.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { autoModeBlocks, blockedTarget } from './claude-auto-mode-blocks';
import { claudeEvents } from './claude-events';
import { claudeControls } from './claude-controls';
import { streamStatusEvent } from '../sessions/stream-status';
import { transition, type SessionEvent } from '../sessions/state-machine';
import { SessionManager, type StatusChange } from '../sessions/session-manager';
import type { EngineEvent } from '../sessions/engine-events';
import type { SessionTransport, TransportSpawnOptions } from '../transport/transport';
import { ContributionRegistry } from '../../shared/extensibility/registry';
import type { MainContributions } from '../extensibility/contributions';
import { LogSink, createLogger } from '../log/logger';
import { cleanupTempDirs, tempDir } from '../../test-temp-dirs';
import { BLOCKED_TARGET_MAX } from '../../shared/cli-notice';

/** `system/permission_denied`, as the CLI's `canUseTool` wrapper builds it. */
const denied = (id: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  type: 'system',
  subtype: 'permission_denied',
  tool_name: 'Bash',
  tool_use_id: id,
  decision_reason_type: 'classifier',
  decision_reason: 'Deletes files outside what the user asked for',
  message: 'Permission for this action has been denied. Reason: ...',
  uuid: `u-${id}`,
  session_id: 'conv-1',
  ...extra,
});

/** The turn's `result`, with its authoritative list of denials. */
const result = (denials: unknown, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  result: 'I could not run that.',
  permission_denials: denials,
  session_id: 'conv-1',
  uuid: 'r-1',
  ...extra,
});

const denial = (id: string, tool = 'Bash', tool_input: unknown = { command: 'rm -rf build' }) => ({
  tool_name: tool,
  tool_use_id: id,
  tool_input,
});

function run(frames: Record<string, unknown>[]): EngineEvent[] {
  const t = autoModeBlocks();
  return frames.flatMap((f) => t(f));
}

describe('which refusals are listed (issue 2015)', () => {
  it('a step auto mode refused, confirmed by the result: tool, what it would act on, and the CLI\'s reason', () => {
    expect(run([denied('t1'), result([denial('t1')])])).toEqual([
      {
        type: 'cli-notice',
        notice: {
          kind: 'auto-mode-blocked',
          text: '',
          steps: [{ tool: 'Bash', target: 'rm -rf build', reason: 'Deletes files outside what the user asked for' }],
        },
      },
    ]);
  });

  it('several, in the order the result lists them', () => {
    const out = run([
      denied('t1'),
      denied('t2', { tool_name: 'Edit', decision_reason: 'Edits a config file' }),
      result([denial('t2', 'Edit', { file_path: 'C:/repo/package.json', old_string: 'a' }), denial('t1')]),
    ]);
    const steps = out[0]?.type === 'cli-notice' ? out[0].notice.steps : undefined;
    expect(steps).toEqual([
      { tool: 'Edit', target: 'C:/repo/package.json', reason: 'Edits a config file' },
      { tool: 'Bash', target: 'rm -rf build', reason: 'Deletes files outside what the user asked for' },
    ]);
  });

  it('a refusal that is not auto mode\'s (a deny rule) is not this notice', () => {
    expect(run([denied('t1', { decision_reason_type: 'rule' }), result([denial('t1')])])).toEqual([]);
  });

  it('a denial the result lists with no auto-mode frame (a person said no, a rule) is not listed', () => {
    expect(run([denied('t1'), result([denial('t2')])])).toEqual([]);
  });

  it('an auto-mode frame the result does not confirm is not listed', () => {
    expect(run([denied('t1'), result([])])).toEqual([]);
  });

  it('a turn with no refusals says nothing', () => {
    expect(run([result([denial('t1')])])).toEqual([]);
    expect(run([result([])])).toEqual([]);
  });

  it('a turn\'s refusals are that turn\'s: the next turn starts clean', () => {
    const t = autoModeBlocks();
    t(denied('t1'));
    expect(t(result([]))).toEqual([]);
    expect(t(result([denial('t1')]))).toEqual([]);
  });

  it('no reason from the CLI: the step is still listed, without one', () => {
    const out = run([denied('t1', { decision_reason: undefined }), result([denial('t1')])]);
    expect(out[0]?.type === 'cli-notice' && out[0].notice.steps).toEqual([{ tool: 'Bash', target: 'rm -rf build' }]);
  });

  it.each([
    ['permission_denials missing (an older CLI)', result(undefined)],
    ['permission_denials not a list', result('t1')],
    ['entries that are not objects', result([null, 7, 'x'])],
    ['an entry with no id', result([{ tool_name: 'Bash' }])],
  ])('fail-open: %s says nothing and throws nothing', (_what, end) => {
    const skips: string[] = [];
    const t = autoModeBlocks((msg) => skips.push(msg));
    t(denied('t1'));
    expect(t(end)).toEqual([]);
  });

  it('a refusal frame with no id is skipped, and said', () => {
    const skips: string[] = [];
    const t = autoModeBlocks((msg) => skips.push(msg));
    expect(t(denied('', { tool_use_id: 42 }))).toEqual([]);
    expect(skips).toEqual(['auto mode refusal ignored: no tool_use_id']);
  });

  it('the words are bounded and on one line', () => {
    const long = `echo ${'x'.repeat(BLOCKED_TARGET_MAX + 50)}`;
    const out = run([denied('t1', { decision_reason: 'line one\n  line two' }), result([denial('t1', 'Bash', { command: long })])]);
    const step = out[0]?.type === 'cli-notice' ? out[0].notice.steps?.[0] : undefined;
    expect(step?.target?.length).toBeLessThanOrEqual(BLOCKED_TARGET_MAX);
    expect(step?.reason).toBe('line one line two');
  });
});

describe('what a refused call would have acted on', () => {
  it.each([
    [{ command: 'npm publish' }, 'npm publish'],
    [{ file_path: '/a/b.ts', content: 'x' }, '/a/b.ts'],
    [{ notebook_path: '/a/n.ipynb' }, '/a/n.ipynb'],
    [{ url: 'https://example.com' }, 'https://example.com'],
    [{ query: 'something' }, undefined],
    [null, undefined],
    ['rm -rf /', undefined],
    [{ command: '   ' }, undefined],
  ])('%j -> %s', (input, want) => {
    expect(blockedTarget(input)).toBe(want);
  });
});

describe('through the Claude translator and the status machine', () => {
  const translate = (): ((f: Record<string, unknown>) => EngineEvent[]) => claudeEvents.createTranslator({});

  it('the turn ends exactly as it always did, THEN the notice: the Feed draws it after the turn', () => {
    const t = translate();
    expect(t(denied('t1'))).toEqual([]);
    const out = t(result([denial('t1')]));
    expect(out.map((e) => e.type)).toEqual(['turn-end', 'cli-notice']);
    expect(out[0]).toEqual({ type: 'turn-end', failed: false, label: 'result:success' });
  });

  it('a turn with no refusals ends exactly as it always did', () => {
    const out = translate()(result([]));
    expect(out).toEqual([{ type: 'turn-end', failed: false, label: 'result:success' }]);
  });

  it('for status: done first, then blocked-steps; every other notice stays silent', () => {
    const t = translate();
    t(denied('t1'));
    const statuses = t(result([denial('t1')]))
      .map(streamStatusEvent)
      .filter((e): e is SessionEvent => e !== null);
    expect(statuses).toEqual([{ kind: 'stream', signal: 'turn-end', label: 'result:success' }, { kind: 'blocked-steps' }]);
    expect(
      streamStatusEvent({ type: 'cli-notice', notice: { kind: 'history-not-loaded', text: 'x' } })
    ).toBeNull();
  });

  it('blocked-steps moves only a FINISHED card', () => {
    expect(transition('done', { kind: 'blocked-steps' })).toEqual({ status: 'needs-input', changed: true, note: 'blocked-steps' });
    for (const s of ['working', 'needs-permission', 'idle', 'starting'] as const) {
      expect(transition(s, { kind: 'blocked-steps' }).status).toBe(s);
    }
    expect(transition('crashed', { kind: 'blocked-steps' }).status).toBe('crashed');
  });

  describe('the wait holds against the CLI\'s own end-of-turn traffic (blockedWait)', () => {
    const wait = { blockedWait: true, turn: 'closed' as const };
    it.each<[string, SessionEvent]>([
      ['a late Stop hook', { kind: 'hook', event: 'Stop' }],
      ['a late async PostToolUse', { kind: 'hook', event: 'PostToolUse', tool: 'Bash' }],
      ['the idle nag', { kind: 'hook', event: 'Notification', message: 'Claude is waiting for your input' }],
      ['a background subagent\'s output', { kind: 'stream', signal: 'output', label: 'assistant', sidechain: true }],
      ['a keystroke', { kind: 'user-input' }],
      ['the helper list emptying', { kind: 'background-work', running: 0 }],
    ])('%s does not move it', (_what, ev) => {
      expect(transition('needs-input', ev, wait).status).toBe('needs-input');
    });

    it.each<[string, SessionEvent, string]>([
      ['our prompt', { kind: 'prompt-sent' }, 'working'],
      ['a prompt typed in a terminal', { kind: 'hook', event: 'UserPromptSubmit' }, 'working'],
      ['main output (a new turn)', { kind: 'stream', signal: 'output', label: 'assistant' }, 'working'],
      ['the CLI offering the choice as a request', { kind: 'permission-held' }, 'needs-permission'],
      ['the process ending', { kind: 'exit', code: 0 }, 'done'],
    ])('%s ends it', (_what, ev, want) => {
      expect(transition('needs-input', ev, wait).status).toBe(want);
    });

    it('without the wait, needs-input behaves as it always did (a Stop finishes it)', () => {
      expect(transition('needs-input', { kind: 'hook', event: 'Stop' }).status).toBe('done');
    });
  });
});

// ---- the manager, end to end ------------------------------------------------
//
// The Stop hook is synchronous, so it normally lands BEFORE the `result`; it
// can also land after. Both orders end at needs-input.

class MessageTransport implements SessionTransport {
  listeners = new Map<string, (m: Record<string, unknown>) => void>();
  spawn(opts: TransportSpawnOptions) {
    return {
      pid: 1,
      onExit: () => () => {},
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

class SilentTransport implements SessionTransport {
  spawn() {
    return { pid: 2, onExit: () => () => {}, kill: () => {} };
  }
  remove(): void {}
}

describe('a stream session whose turn auto mode blocked (issue 2015)', () => {
  let dir: string;
  let stream: MessageTransport;
  let changes: StatusChange[];

  beforeEach(() => {
    dir = tempDir('sb-2015-');
    stream = new MessageTransport();
    changes = [];
  });
  afterEach(() => cleanupTempDirs());

  function start(): { mgr: SessionManager; id: string } {
    const r = new ContributionRegistry<MainContributions>();
    r.register('provider-adapter', {
      manifest: { id: 'fake', displayName: 'Fake', version: '0', capabilities: ['sessions.spawn'] },
      capabilities: { events: claudeEvents, controls: claudeControls },
      buildSpawn: () => ({ command: 'cli', args: [], env: {}, transport: 'stream' }),
    });
    const mgr = new SessionManager(r, new SilentTransport(), createLogger(new LogSink({ dir }), 'sessions'), dir, {
      stream,
    });
    mgr.onStatusChange((c) => changes.push(c));
    const id = mgr.create({ title: 't', folder: 'C:/tmp/x', providerId: 'fake' }).id;
    mgr.apply(id, { kind: 'prompt-sent' });
    stream.emit(id, { type: 'assistant' });
    stream.emit(id, denied('t1'));
    changes.length = 0;
    return { mgr, id };
  }

  const path = () => changes.map((c) => `${c.from}->${c.to}`);

  it('Stop hook first (the usual order): done, then needs-input; the result changes nothing more', () => {
    const { mgr, id } = start();
    mgr.apply(id, { kind: 'hook', event: 'Stop' });
    stream.emit(id, result([denial('t1')]));
    expect(path()).toEqual(['working->done', 'done->needs-input']);
    expect(mgr.get(id)!.status).toBe('needs-input');
  });

  it('result first, then a late Stop hook and a late PostToolUse: still needs-input', () => {
    const { mgr, id } = start();
    stream.emit(id, result([denial('t1')]));
    mgr.apply(id, { kind: 'hook', event: 'Stop' });
    mgr.apply(id, { kind: 'hook', event: 'PostToolUse', tool: 'Read' });
    expect(path()).toEqual(['working->done', 'done->needs-input']);
    expect(mgr.get(id)!.status).toBe('needs-input');
  });

  it('the next prompt clears it, and that turn ends at done as usual', () => {
    const { mgr, id } = start();
    stream.emit(id, result([denial('t1')]));
    mgr.apply(id, { kind: 'prompt-sent' });
    stream.emit(id, { type: 'assistant' });
    stream.emit(id, result([]));
    mgr.apply(id, { kind: 'hook', event: 'Stop' });
    expect(path()).toEqual(['working->done', 'done->needs-input', 'needs-input->working', 'working->done']);
  });

  it('a turn with nothing refused ends at done, as always', () => {
    const { mgr, id } = start();
    stream.emit(id, result([]));
    expect(path()).toEqual(['working->done']);
    expect(mgr.get(id)!.status).toBe('done');
  });
});
