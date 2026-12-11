// #1782: which sessions have Remote Control on, and why the last attempt failed.
import { describe, expect, it, vi } from 'vitest';
import { StreamRemoteControl, type RemoteControlRun } from './stream-remote-control';
import type { ControlVerdict } from '../../shared/control';
import type { RemoteControlView } from '../../shared/remote-control';
import type { Logger } from '../log/logger';

const on = (link?: string, epoch = 1): ControlVerdict => ({
  ok: true,
  response: { on: true, ...(link ? { link } : {}), epoch },
});
const off: ControlVerdict = { ok: true, response: { on: false } };
const refused = (message: string): ControlVerdict => ({ ok: false, reason: 'refused', message });
const answers =
  (...verdicts: ControlVerdict[]): RemoteControlRun =>
  async () =>
    verdicts.shift()!;
const link = (state: string, epoch?: number, detail?: string, more: { failureKind?: string; recovered?: boolean } = {}) => ({
  type: 'remote-control' as const,
  kind: 'link' as const,
  state,
  ...(epoch !== undefined ? { epoch } : {}),
  ...(detail ? { detail } : {}),
  ...more,
});

type TestLog = Logger & { lines: Array<[string, string]>; fields: string[] };
function logger(): TestLog {
  const lines: Array<[string, string]> = [];
  const fields: string[] = [];
  const at = (level: string) => (msg: string, f?: unknown) => {
    lines.push([level, msg]);
    fields.push(JSON.stringify(f ?? {}));
  };
  return { lines, fields, debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') } as unknown as TestLog;
}

describe('StreamRemoteControl (#1782)', () => {
  it('says "connecting" at the click and "on" only at the answer', async () => {
    const store = new StreamRemoteControl();
    const seen: RemoteControlView[] = [];
    store.onChange((_id, v) => seen.push(v));
    const view = await store.set('s', true, 'Work', answers(on('https://claude.ai/code/session_x')));
    expect(seen).toEqual([
      { state: { status: 'connecting', name: 'Work' } },
      { state: { status: 'on', name: 'Work', link: 'https://claude.ai/code/session_x' } },
    ]);
    expect(view).toEqual(seen[1]);
    expect(store.all().get('s')).toEqual(seen[1]);
  });

  it("a refused turn-on is off, with the CLI's reason", async () => {
    const log = logger();
    const store = new StreamRemoteControl(log);
    const view = await store.set('s', true, 'Work', answers(refused('Remote Control initialization failed')));
    expect(view).toEqual({ state: null, error: { during: 'turn-on', reason: 'Remote Control initialization failed' } });
    expect(log.lines).toContainEqual(['warn', 'remote control could not be turned on']);
  });

  it('turning off clears the badge only when the CLI says it is off', async () => {
    const store = new StreamRemoteControl();
    await store.set('s', true, 'Work', answers(on()));
    const seen: RemoteControlView[] = [];
    store.onChange((_id, v) => seen.push(v));
    const view = await store.set('s', false, 'Work', answers(off));
    expect(view).toEqual({ state: null });
    // no "off" before the answer: the only push is the final one
    expect(seen).toEqual([{ state: null }]);
    expect(store.all().size).toBe(0);
  });

  it('a FAILED turn-off leaves it shown as on, with the reason', async () => {
    const store = new StreamRemoteControl();
    await store.set('s', true, 'Work', answers(on()));
    const view = await store.set('s', false, 'Work', answers({ ok: false, reason: 'timed-out', message: 'the session did not answer' }));
    expect(view).toEqual({
      state: { status: 'on', name: 'Work' },
      error: { during: 'turn-off', reason: 'the session did not answer' },
    });
  });

  it('a turn-off that finds the session gone is off', async () => {
    const store = new StreamRemoteControl();
    await store.set('s', true, 'Work', answers(on()));
    const view = await store.set('s', false, 'Work', answers({ ok: false, reason: 'session-gone', message: 'gone' }));
    expect(view).toEqual({ state: null });
  });

  it('a dropped link for THIS epoch takes it off with the detail', async () => {
    const store = new StreamRemoteControl();
    await store.set('s', true, 'Work', answers(on(undefined, 2)));
    store.ingest('s', link('failed', 1, 'old link')); // another link's news
    expect(store.viewFor('s').state?.status).toBe('on');
    store.ingest('s', link('connected', 2));
    expect(store.viewFor('s').state?.status).toBe('on');
    store.ingest('s', link('failed', 2, 'the connection to claude.ai was lost'));
    expect(store.viewFor('s')).toEqual({
      state: null,
      error: { during: 'dropped', reason: 'the connection to claude.ai was lost' },
    });
  });

  it('policy_disabled with no epoch and no detail still takes it off, and says why', async () => {
    const store = new StreamRemoteControl();
    await store.set('s', true, 'Work', answers(on()));
    store.ingest('s', link('policy_disabled'));
    expect(store.viewFor('s').error).toEqual({ during: 'dropped', reason: 'Remote Control is turned off by a policy' });
  });

  it('a link event for a session that is off changes nothing', () => {
    const store = new StreamRemoteControl();
    const fn = vi.fn();
    store.onChange(fn);
    store.ingest('s', link('failed', 1, 'x'));
    expect(fn).not.toHaveBeenCalled();
  });

  it('a failure the CLI keeps the link through is RECONNECTING: the badge stays, and comes back on', async () => {
    const store = new StreamRemoteControl();
    await store.set('s', true, 'Work', answers(on('https://claude.ai/code/session_x', 2)));
    store.ingest('s', link('failed', 2, 'reconnecting', { failureKind: 'auth' }));
    expect(store.viewFor('s')).toEqual({
      state: { status: 'reconnecting', name: 'Work', link: 'https://claude.ai/code/session_x' },
    });
    store.ingest('s', link('connected', 2, undefined, { recovered: true }));
    expect(store.viewFor('s')).toEqual({ state: { status: 'on', name: 'Work', link: 'https://claude.ai/code/session_x' } });
    // a terminal failure while reconnecting does take it off
    store.ingest('s', link('failed', 2, 'x', { failureKind: 'auth' }));
    store.ingest('s', link('failed', 2, 'gave up', { failureKind: 'terminal' }));
    expect(store.viewFor('s')).toEqual({ state: null, error: { during: 'dropped', reason: 'gave up' } });
  });

  it('the badge comes back if the CLI says the link is up after a drop', async () => {
    const store = new StreamRemoteControl();
    await store.set('s', true, 'Work', answers(on('https://claude.ai/code/session_x', 2)));
    store.ingest('s', link('failed', 2, 'lost', { failureKind: 'terminal' }));
    expect(store.viewFor('s').state).toBeNull();
    store.ingest('s', link('connected', 1)); // an older link: nothing
    expect(store.viewFor('s').state).toBeNull();
    store.ingest('s', link('connected', 2, undefined, { recovered: true }));
    expect(store.viewFor('s')).toEqual({ state: { status: 'on', name: 'Work', link: 'https://claude.ai/code/session_x' } });
  });

  it('a turn-on that timed out on our side is shown on when the CLI says it connected', async () => {
    const store = new StreamRemoteControl();
    await store.set('s', true, 'Work', answers({ ok: false, reason: 'timed-out', message: 'no answer in 30 s' }));
    expect(store.viewFor('s').error?.during).toBe('turn-on');
    store.ingest('s', link('ready'));
    expect(store.viewFor('s')).toEqual({ state: { status: 'on', name: 'Work' } });
    store.ingest('s', link('connected', 1));
    expect(store.viewFor('s')).toEqual({ state: { status: 'on', name: 'Work' } });
    // and the link it is now known by is the one later drops are matched to
    store.ingest('s', link('failed', 1, 'lost'));
    expect(store.viewFor('s').error).toEqual({ during: 'dropped', reason: 'lost' });
  });

  it("the person's own turn-off is not undone by news of the link it ended; a newer link is shown", async () => {
    const store = new StreamRemoteControl();
    await store.set('s', true, 'Work', answers(on(undefined, 2)));
    await store.set('s', false, 'Work', answers(off));
    store.ingest('s', link('connected', 2));
    store.ingest('s', link('connected', 1));
    expect(store.viewFor('s')).toEqual({ state: null });
    store.ingest('s', link('connected', 3));
    expect(store.viewFor('s')).toEqual({ state: { status: 'on', name: 'Work' } });
  });

  it('a link event before any click changes nothing', () => {
    const store = new StreamRemoteControl();
    const fn = vi.fn();
    store.onChange(fn);
    store.ingest('s', link('connected', 1));
    expect(fn).not.toHaveBeenCalled();
  });

  it('a later click supersedes an answer still in flight', async () => {
    const store = new StreamRemoteControl();
    let release!: (v: ControlVerdict) => void;
    const slowOn: RemoteControlRun = () => new Promise((r) => (release = r));
    const first = store.set('s', true, 'Work', slowOn);
    await store.set('s', false, 'Work', answers(off));
    release(on('https://claude.ai/code/session_late'));
    await first;
    expect(store.viewFor('s')).toEqual({ state: null });
    // ...but if the CLI went on anyway (the turn-off reached it first and
    // found nothing to end), its own word puts the badge back
    store.ingest('s', link('connected', 1));
    expect(store.viewFor('s')).toEqual({ state: { status: 'on', name: 'Work' } });
  });

  it('the session ending takes it off, and a late answer cannot bring it back', async () => {
    const store = new StreamRemoteControl();
    const seen: RemoteControlView[] = [];
    store.onChange((_id, v) => seen.push(v));
    let release!: (v: ControlVerdict) => void;
    const pending = store.set('s', true, 'Work', () => new Promise((r) => (release = r)));
    store.forgetSession('s');
    release(on());
    await pending;
    expect(store.viewFor('s')).toEqual({ state: null });
    expect(seen.at(-1)).toEqual({ state: null });
    // and nothing can switch it on for that process again
    await store.set('s', true, 'Work', answers(on()));
    expect(store.viewFor('s')).toEqual({ state: null });
  });

  it('dismissing the error keeps the state', async () => {
    const store = new StreamRemoteControl();
    await store.set('s', true, 'Work', answers(refused('no')));
    store.dismissError('s');
    expect(store.viewFor('s')).toEqual({ state: null });
    expect(store.all().size).toBe(0);
  });

  it('a run that throws is a refusal, not a rejection', async () => {
    const store = new StreamRemoteControl();
    const view = await store.set('s', true, 'Work', () => Promise.reject(new Error('boom')));
    expect(view.state).toBeNull();
    expect(view.error?.during).toBe('turn-on');
  });

  it('logs a refused engine ask at warn, and never the name or the link', async () => {
    const log = logger();
    const store = new StreamRemoteControl(log);
    store.ingest('s', { type: 'remote-control', kind: 'refused-ask', what: 'work-secret' });
    expect(log.lines).toEqual([['warn', 'remote control: refused a request the engine sent']]);
    await store.set('s', true, 'Secret project', answers(on('https://claude.ai/code/session_x')));
    store.ingest('s', link('failed', 1, 'x', { failureKind: 'auth' }));
    store.ingest('s', link('connected', 1, undefined, { recovered: true }));
    await store.set('s', false, 'Secret project', answers(off));
    expect(log.lines.map(([, m]) => m)).toContain('remote control on');
    expect(log.lines.map(([, m]) => m)).toContain('remote control on: the engine says the link is up');
    const all = JSON.stringify(log.fields);
    expect(all).not.toContain('Secret project');
    expect(all).not.toContain('session_x');
  });

  it('a listener that throws costs only its own line', async () => {
    const log = logger();
    const store = new StreamRemoteControl(log);
    const good = vi.fn();
    store.onChange(() => {
      throw new Error('bad');
    });
    store.onChange(good);
    await store.set('s', true, 'Work', answers(on()));
    expect(good).toHaveBeenCalledTimes(2);
    expect(log.lines.filter(([l]) => l === 'error')).toHaveLength(2);
  });
});
