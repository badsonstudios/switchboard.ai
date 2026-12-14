// #1670: keep-awake's wiring — what it listens to, the IPC it answers, the
// test seam, and the gates on the battery warning. FAKE blocker and FAKE power
// monitor throughout: no test may take a real OS power blocker.
import { describe, expect, it } from 'vitest';
import type { NotificationPrefs } from '../../shared/notifications';
import type { SessionStatus, StatusChange } from '../../shared/sessions';
import { batteryWarningGate, fakePowerOf, wireKeepAwake, FAKE_POWER_ENV } from './keep-awake-wiring';
import type { KeepAwakeState, SessionLike } from './keep-awake';

describe('fakePowerOf: the e2e seam is never live in a packaged build', () => {
  it('reads ac or battery on a dev build', () => {
    expect(fakePowerOf({ [FAKE_POWER_ENV]: 'ac' }, false)).toBe('ac');
    expect(fakePowerOf({ [FAKE_POWER_ENV]: 'battery' }, false)).toBe('battery');
  });
  it('ignores anything else, and everything when packaged', () => {
    expect(fakePowerOf({ [FAKE_POWER_ENV]: 'yes' }, false)).toBeNull();
    expect(fakePowerOf({}, false)).toBeNull();
    expect(fakePowerOf({ [FAKE_POWER_ENV]: 'ac' }, true)).toBeNull();
  });
});

describe('batteryWarningGate: the master switch and quiet hours', () => {
  const noon = new Date(2026, 11, 14, 12, 0);
  const night = new Date(2026, 11, 14, 23, 30);
  const prefs = (p: Partial<NotificationPrefs>): NotificationPrefs => ({ enabled: true, osToasts: false, ...p });
  it('shows with notifications on and outside quiet hours, whatever the pop-up setting', () => {
    expect(batteryWarningGate(prefs({}), noon)).toBe('show');
  });
  it('holds with notifications off', () => {
    expect(batteryWarningGate(prefs({ enabled: false }), noon)).toBe('notifications-off');
  });
  it('holds inside quiet hours', () => {
    const quiet = prefs({ quietStart: '22:00', quietEnd: '07:00' });
    expect(batteryWarningGate(quiet, night)).toBe('quiet-hours');
    expect(batteryWarningGate(quiet, noon)).toBe('show');
  });
});

function rig(opts: { onBattery?: boolean; env?: NodeJS.ProcessEnv; prefs?: Partial<NotificationPrefs> } = {}) {
  const sessions: SessionLike[] = [];
  const bg = new Map<string, number>();
  const statusLs: Array<(c: StatusChange) => void> = [];
  const exitLs: Array<(e: { sessionId: string }) => void> = [];
  const bgLs: Array<(id: string, t: readonly unknown[]) => void> = [];
  const powerLs = new Map<string, () => void>();
  const handlers = new Map<string, (e: unknown, ...a: unknown[]) => unknown>();
  const blocker = { live: new Set<number>(), next: 1, starts: 0 };
  let onBattery = opts.onBattery ?? false;
  let setting = true;
  const pushed: KeepAwakeState[] = [];
  const toasts: Array<[string, string]> = [];
  const log = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, child: () => log };
  const keepAwake = wireKeepAwake({
    manager: {
      list: () => sessions,
      onStatusChange: (l) => statusLs.push(l),
      onSessionExit: (l) => exitLs.push(l),
    },
    background: {
      tasksFor: (id) => Array.from({ length: bg.get(id) ?? 0 }),
      onChange: (l) => bgLs.push(l),
    },
    powerMonitor: {
      isOnBatteryPower: () => onBattery,
      on: (ev, l) => powerLs.set(ev, l),
    },
    powerSaveBlocker: {
      start: () => {
        blocker.starts++;
        const id = blocker.next++;
        blocker.live.add(id);
        return id;
      },
      stop: (id) => void blocker.live.delete(id),
    },
    setting: { on: () => setting, setOn: (on) => (setting = on) },
    notificationPrefs: () => ({ enabled: true, osToasts: false, ...opts.prefs }),
    showToast: (title, body) => toasts.push([title, body]),
    t: (key, vars) => `${key}${vars ? ' ' + JSON.stringify(vars) : ''}`,
    push: (s) => pushed.push(s),
    broker: { handle: ((ch: string, h: (e: unknown, ...a: unknown[]) => unknown) => void handlers.set(ch, h)) as never },
    env: opts.env ?? {},
    packaged: false,
    log,
  });
  const status = (id: string, to: SessionStatus): void => {
    const r = sessions.find((s) => s.id === id);
    if (r) r.status = to;
    else sessions.push({ id, identity: { title: `T-${id}` }, status: to, exitCode: null });
    for (const l of statusLs) l({ sessionId: id, to } as StatusChange);
  };
  return {
    keepAwake,
    blocker,
    pushed,
    toasts,
    handlers,
    status,
    background: (id: string, n: number) => {
      bg.set(id, n);
      for (const l of bgLs) l(id, Array.from({ length: n }));
    },
    exit: (id: string) => {
      const r = sessions.find((s) => s.id === id)!;
      r.exitCode = 0;
      for (const l of exitLs) l({ sessionId: id });
    },
    power: (battery: boolean) => {
      onBattery = battery;
      powerLs.get(battery ? 'on-battery' : 'on-ac')?.();
    },
    call: (ch: string, ...a: unknown[]) => handlers.get(ch)!({}, ...a),
  };
}

describe('wireKeepAwake: driven by the session events main already has', () => {
  it('a status change to working takes the blocker; back to idle releases it', () => {
    const r = rig();
    r.status('a', 'working');
    expect(r.blocker.live.size).toBe(1);
    expect(r.pushed.at(-1)).toEqual({ active: true, sessions: ['T-a'] });
    r.status('a', 'idle');
    expect(r.blocker.live.size).toBe(0);
    expect(r.pushed.at(-1)).toEqual({ active: false, sessions: [] });
  });

  it('a background job keeps it held after the turn ends; its end releases it', () => {
    const r = rig();
    r.status('a', 'working');
    r.background('a', 1);
    r.status('a', 'done');
    expect(r.blocker.live.size).toBe(1);
    r.background('a', 0);
    expect(r.blocker.live.size).toBe(0);
  });

  it('a session exiting mid-turn releases it', () => {
    const r = rig();
    r.status('a', 'working');
    r.exit('a');
    expect(r.blocker.live.size).toBe(0);
  });

  it('on-battery releases, on-ac takes it again', () => {
    const r = rig();
    r.status('a', 'working');
    r.power(true);
    expect(r.blocker.live.size).toBe(0);
    r.power(false);
    expect(r.blocker.live.size).toBe(1);
  });

  it('the setting turns it all off through IPC, and answers what main holds', () => {
    const r = rig();
    r.status('a', 'working');
    expect(r.call('settings:getKeepAwake')).toBe(true);
    expect(r.call('settings:setKeepAwake', false)).toBe(false);
    expect(r.blocker.live.size).toBe(0);
    expect(r.call('power:keepAwake')).toEqual({ active: false, sessions: [] });
    expect(r.call('settings:setKeepAwake', 'no')).toBe(false);
    expect(r.call('settings:setKeepAwake', true)).toBe(true);
    expect(r.blocker.live.size).toBe(1);
  });

  it('a battery reading from the window: validated, then one warning through the toast', () => {
    const r = rig({ onBattery: true });
    r.status('a', 'working');
    r.status('b', 'working');
    r.status('c', 'working');
    expect(r.call('power:battery', 7)).toBe(false);
    expect(r.call('power:battery', 0.12)).toBe(true);
    r.call('power:battery', 0.08);
    expect(r.toasts).toEqual([['keepAwake.batteryTitle', 'keepAwake.batteryBody {"percent":12,"count":3}']]);
  });

  it('notifications off hold the warning, and it does not come back later in that discharge', () => {
    const r = rig({ onBattery: true, prefs: { enabled: false } });
    r.status('a', 'working');
    r.call('power:battery', 0.1);
    r.call('power:battery', 0.05);
    expect(r.toasts).toEqual([]);
  });

  it('with the fake power source no real blocker is ever asked for', () => {
    const r = rig({ env: { [FAKE_POWER_ENV]: 'ac' } });
    r.status('a', 'working');
    expect(r.blocker.starts).toBe(0);
    expect(r.call('power:keepAwake')).toEqual({ active: true, sessions: ['T-a'] });
  });

  it('dispose releases it', () => {
    const r = rig();
    r.status('a', 'working');
    r.keepAwake.dispose();
    expect(r.blocker.live.size).toBe(0);
  });
});
