// Issue 1847: Remote Control on for every session by the setting.
import { describe, it, expect, vi } from 'vitest';
import { RemoteControlAuto, type RemoteControlAutoDeps } from './remote-control-auto';

function make(over: Partial<RemoteControlAutoDeps> = {}) {
  const turnOn = vi.fn(() => Promise.resolve(null));
  const deps: RemoteControlAutoDeps = {
    wanted: () => true,
    supports: () => true,
    nameOf: (id) => `name of ${id}`,
    isOn: () => false,
    turnOn,
    ...over,
  };
  return { auto: new RemoteControlAuto(deps), turnOn: deps.turnOn as ReturnType<typeof vi.fn> };
}

describe('Remote Control by the setting (issue 1847)', () => {
  it('turns it on when a session starts, under the session’s name', () => {
    const { auto, turnOn } = make();
    auto.started('s1');
    expect(turnOn).toHaveBeenCalledExactlyOnceWith('s1', 'name of s1');
  });

  it('issue 2251: a name that came with the start is used, and the retry asks for the name again', async () => {
    const refused = { state: null } as never;
    const { auto, turnOn } = make({ turnOn: vi.fn(() => Promise.resolve(refused)) });
    auto.started('s1', 'ClaudeMon · 14 · footer fix');
    await Promise.resolve();
    await Promise.resolve();
    auto.ingest('s1', { type: 'turn-end', failed: false, label: '' });
    expect(turnOn.mock.calls).toEqual([
      ['s1', 'ClaudeMon · 14 · footer fix'],
      ['s1', 'name of s1'],
    ]);
  });

  it('does nothing with the setting off', () => {
    const { auto, turnOn } = make({ wanted: () => false });
    auto.started('s1');
    expect(turnOn).not.toHaveBeenCalled();
  });

  it('only a real true counts as on', () => {
    const { auto, turnOn } = make({ wanted: () => 'yes' as unknown as boolean });
    auto.started('s1');
    expect(turnOn).not.toHaveBeenCalled();
  });

  it('leaves alone a session whose AI has no Remote Control: no call, so no notice', () => {
    const { auto, turnOn } = make({ supports: (id) => id === 'claude' });
    auto.started('codex');
    auto.started('claude');
    expect(turnOn).toHaveBeenCalledExactlyOnceWith('claude', 'name of claude');
  });

  it('does not ask again for one already on or connecting', () => {
    const { auto, turnOn } = make({ isOn: () => true });
    auto.started('s1');
    expect(turnOn).not.toHaveBeenCalled();
  });

  it('switching the setting on reaches every session already open that is not on yet', () => {
    let on = false;
    const { auto, turnOn } = make({ wanted: () => on, isOn: (id) => id === 'already' });
    auto.started('a');
    auto.started('b');
    expect(turnOn).not.toHaveBeenCalled();
    on = true;
    auto.switchedOn(['a', 'b', 'already']);
    expect(turnOn.mock.calls.map((c): unknown => c[0])).toEqual(['a', 'b']);
  });

  it('an attempt that did not take is tried once more when that session’s next turn ends, and no more', async () => {
    const refused = { state: null, error: { kind: 'on', message: 'offline' } } as never;
    const { auto, turnOn } = make({ turnOn: vi.fn(() => Promise.resolve(refused)) });
    auto.started('s1');
    await Promise.resolve();
    await Promise.resolve();
    auto.ingest('s1', { type: 'chunk' } as never);
    expect(turnOn).toHaveBeenCalledTimes(1);
    auto.ingest('s1', { type: 'turn-end', failed: false, label: '' });
    expect(turnOn).toHaveBeenCalledTimes(2);
    await Promise.resolve();
    await Promise.resolve();
    // refused again: left alone
    auto.ingest('s1', { type: 'turn-end', failed: false, label: '' });
    expect(turnOn).toHaveBeenCalledTimes(2);
  });

  it('one that took is not retried, and a session that ended is owed nothing', async () => {
    const on = { state: { status: 'on', name: 'n' } } as never;
    const ok = make({ turnOn: vi.fn(() => Promise.resolve(on)) });
    ok.auto.started('s1');
    await Promise.resolve();
    await Promise.resolve();
    ok.auto.ingest('s1', { type: 'turn-end', failed: false, label: '' });
    expect(ok.turnOn).toHaveBeenCalledTimes(1);

    const refused = { state: null } as never;
    const gone = make({ turnOn: vi.fn(() => Promise.resolve(refused)) });
    gone.auto.started('s2');
    await Promise.resolve();
    await Promise.resolve();
    gone.auto.forget('s2');
    gone.auto.ingest('s2', { type: 'turn-end', failed: false, label: '' });
    expect(gone.turnOn).toHaveBeenCalledTimes(1);
  });

  it('fail-open: a throwing dependency or a rejected turn-on never escapes', async () => {
    const boom = make({
      nameOf: () => {
        throw new Error('no name');
      },
    });
    expect(() => boom.auto.started('s1')).not.toThrow();
    const rejects = make({ turnOn: vi.fn(() => Promise.reject(new Error('offline'))) });
    expect(() => rejects.auto.started('s1')).not.toThrow();
    await Promise.resolve();
  });
});
