// Keep-awake's wiring (#1670): what it listens to, the IPC it answers, and the
// one test seam. The decisions are `keep-awake.ts`'s; this only connects them,
// so `index.ts` stays a few lines.
import type { NotificationPrefs } from '../../shared/notifications';
import type { StatusChange } from '../../shared/sessions';
import type { Translate } from '../../shared/i18n';
import { inQuietHours } from '../events/notifier';
import type { IpcBroker } from '../ipc/broker';
import type { Logger } from '../log/logger';
import {
  KeepAwake,
  parseBatteryReading,
  workingSessions,
  type KeepAwakeState,
  type PowerBlocker,
  type PowerSource,
  type SessionLike,
} from './keep-awake';

/**
 * THE TEST SEAM. `SWITCHBOARD_FAKE_POWER=ac` (or `battery`) on an unpackaged
 * build swaps in a power source that always says that, and a blocker that
 * only counts: an e2e can watch the indicator without the OS ever being asked
 * to stay awake. A packaged build ignores it.
 */
export const FAKE_POWER_ENV = 'SWITCHBOARD_FAKE_POWER';

export function fakePowerOf(env: NodeJS.ProcessEnv, packaged: boolean): 'ac' | 'battery' | null {
  if (packaged) return null;
  const v = env[FAKE_POWER_ENV];
  return v === 'ac' || v === 'battery' ? v : null;
}

/**
 * Should the battery warning be SHOWN? The notifications master switch and
 * quiet hours, the same two gates every person-facing signal obeys. Answers
 * why not, for the log.
 */
export function batteryWarningGate(prefs: NotificationPrefs, now: Date): 'show' | 'notifications-off' | 'quiet-hours' {
  if (!prefs.enabled) return 'notifications-off';
  if (inQuietHours(prefs, now)) return 'quiet-hours';
  return 'show';
}

export interface KeepAwakeWiringDeps {
  manager: {
    list(): SessionLike[];
    onStatusChange(l: (c: StatusChange) => void): unknown;
    onSessionExit(l: (e: { sessionId: string }) => void): unknown;
  };
  background: {
    tasksFor(sessionId: string): readonly unknown[];
    onChange(l: (sessionId: string, tasks: readonly unknown[]) => void): unknown;
  };
  /** `powerMonitor`: the source and its two events */
  powerMonitor: { isOnBatteryPower(): boolean; on(event: 'on-ac' | 'on-battery', l: () => void): unknown };
  /** `powerSaveBlocker` */
  powerSaveBlocker: {
    start(type: 'prevent-app-suspension'): number;
    stop(id: number): void;
  };
  setting: { on(): boolean; setOn(on: boolean): void };
  notificationPrefs(): NotificationPrefs;
  /** put one OS notification on the desktop (muted under e2e by the caller) */
  showToast(title: string, body: string): void;
  t: Translate;
  push(state: KeepAwakeState): void;
  broker: Pick<IpcBroker, 'handle'>;
  env: NodeJS.ProcessEnv;
  packaged: boolean;
  log: Logger;
}

export function wireKeepAwake(d: KeepAwakeWiringDeps): KeepAwake {
  const fake = fakePowerOf(d.env, d.packaged);
  let fakeIds = 0;
  const blocker: PowerBlocker = fake
    ? { start: () => ++fakeIds, stop: () => {} }
    : {
        start: () => d.powerSaveBlocker.start('prevent-app-suspension'),
        stop: (id) => d.powerSaveBlocker.stop(id),
      };
  const power: PowerSource = fake ? { onBattery: () => fake === 'battery' } : { onBattery: () => d.powerMonitor.isOnBatteryPower() };
  if (fake) d.log.info('keep-awake is using a fake power source and blocker', { fake });

  const keepAwake = new KeepAwake({
    blocker,
    power,
    enabled: () => d.setting.on(),
    working: () => workingSessions(d.manager.list(), (id) => d.background.tasksFor(id).length > 0),
    warn: (percent, sessions) => {
      const gate = batteryWarningGate(d.notificationPrefs(), new Date());
      d.log.info('battery warning', { gate, percent, sessions });
      if (gate !== 'show') return;
      d.showToast(d.t('keepAwake.batteryTitle'), d.t('keepAwake.batteryBody', { percent, count: sessions }));
    },
    publish: (state) => d.push(state),
    log: d.log,
  });

  const refresh = (): void => keepAwake.refresh();
  d.manager.onStatusChange(refresh);
  d.manager.onSessionExit(refresh);
  d.background.onChange(refresh);
  if (!fake) {
    d.powerMonitor.on('on-ac', refresh);
    d.powerMonitor.on('on-battery', refresh);
  }

  d.broker.handle('settings:getKeepAwake', (): boolean => d.setting.on());
  d.broker.handle('settings:setKeepAwake', (_e, on: unknown): boolean => {
    if (typeof on === 'boolean') {
      d.setting.setOn(on);
      d.log.info('keep-awake setting', { on });
      refresh();
    }
    return d.setting.on();
  });
  d.broker.handle('power:keepAwake', (): KeepAwakeState => keepAwake.state());
  d.broker.handle('power:battery', (_e, raw: unknown): boolean => {
    const r = parseBatteryReading(raw);
    if (!r.ok) return false;
    keepAwake.battery(r.level);
    return true;
  });

  refresh();
  return keepAwake;
}
