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
