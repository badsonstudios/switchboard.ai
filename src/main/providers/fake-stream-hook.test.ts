import { describe, it, expect, afterEach } from 'vitest';
import { spawn } from 'child_process';
import { cleanupTempDirs, tempDir } from '../../test-temp-dirs';
import { HookListener } from '../hooks/hook-listener';
import { LogSink, createLogger } from '../log/logger';
import { SessionEvent } from '../sessions/state-machine';
import { hookSpawnFor, HookSpawn } from './fake-stream-hook';

afterEach(() => cleanupTempDirs());

describe('hookSpawnFor: the two forms the listener writes (issue 1681)', () => {
  const env = { KEEP: 'me' };

  it('exec form: command is the executable, args go through untouched, no shell', () => {
    const s = hookSpawnFor({ command: 'C:/node/node.exe', args: ['a b', '"c"', '$HOME'] }, env);
    expect(s).toEqual({ file: 'C:/node/node.exe', args: ['a b', '"c"', '$HOME'], shell: false, env });
  });

  it('shell form: the command line runs through a shell', () => {
    const s = hookSpawnFor({ command: '"node" "fwd.cjs" 123 "tok"' }, env);
    expect(s).toEqual({ file: '"node" "fwd.cjs" 123 "tok"', args: [], shell: true, env });
  });

  it('shell form: a leading VAR=value is lifted into the environment', () => {
    const s = hookSpawnFor({ command: 'ELECTRON_RUN_AS_NODE=1 "app.exe" "fwd.cjs" 1 "t"' }, env);
    expect(s?.file).toBe('"app.exe" "fwd.cjs" 1 "t"');
    expect(s?.shell).toBe(true);
    expect(s?.env).toEqual({ KEEP: 'me', ELECTRON_RUN_AS_NODE: '1' });
  });

  it('never mutates the environment it was given', () => {
    hookSpawnFor({ command: 'X=1 prog' }, env);
    expect(env).toEqual({ KEEP: 'me' });
  });

  it('a malformed args is the shell form, not a coerced argv', () => {
    expect(hookSpawnFor({ command: 'prog', args: 'x' }, env)?.shell).toBe(true);
    expect(hookSpawnFor({ command: 'prog', args: ['x', 1] }, env)?.shell).toBe(true);
  });

  it('nothing to run is null', () => {
    expect(hookSpawnFor(undefined, env)).toBeNull();
    expect(hookSpawnFor({}, env)).toBeNull();
    expect(hookSpawnFor({ command: '' }, env)).toBeNull();
    expect(hookSpawnFor({ command: 42 }, env)).toBeNull();
  });
});

// THE REGRESSION ITSELF: each form, as the real listener writes it, run the way
// the fake runs it, reaches the real listener. Before issue 1681 the exec-form
// case spawned a bare `node` that read the payload as a script and posted
// nothing, which is what a dev desktop with a current `claude` on PATH got.
//
// `spawn`, not the fake's `spawnSync`: the listener lives in THIS process, and a
// synchronous spawn would block the very event loop that has to answer it.
describe('a Notification hook reaches the listener in either form (issue 1681)', () => {
  let listener: HookListener | undefined;
  afterEach(() => listener?.stop());

  const run = (s: HookSpawn, input: string): Promise<number | null> =>
    new Promise((resolve, reject) => {
      const child = spawn(s.file, s.args, { shell: s.shell, env: s.env, stdio: ['pipe', 'ignore', 'ignore'] });
      child.on('error', reject);
      child.on('exit', (code) => resolve(code));
      child.stdin.end(input);
    });

  for (const [form, version, exec] of [
    ['exec', '2.1.322', true],
    ['shell', '2.1.300', false],
  ] as const) {
    it(`${form} form`, async () => {
      const dir = tempDir('sb-fake-hook-');
      const applied: Array<{ sessionId: string; ev: SessionEvent }> = [];
      listener = new HookListener({
        stateDir: dir,
        cliVersion: () => Promise.resolve(version),
        log: createLogger(new LogSink({ dir }), 'hooks'),
        manager: { apply: (sessionId, ev) => applied.push({ sessionId, ev }), setNativeSessionId: () => {} },
      });
      await listener.start();
      await listener.versionChecked;
      const settings = listener.buildHookSettings('s1') as {
        hooks: Record<string, Array<{ hooks: Array<{ command?: unknown; args?: unknown }> }>>;
      };
      const entry = settings.hooks.Notification[0].hooks[0];
      // the listener really wrote the form this case is about, or the case
      // proves nothing (node is on PATH wherever the tests run)
      expect(Array.isArray(entry.args)).toBe(exec);

      const s = hookSpawnFor(entry, process.env)!;
      const payload = {
        hook_event_name: 'Notification',
        notification_type: 'idle',
        message: 'Claude is waiting for your input',
        session_id: 'native-1',
      };
      expect(await run(s, JSON.stringify(payload))).toBe(0);
      expect(applied.map((a) => a.sessionId)).toContain('s1');
    });
  }
});
