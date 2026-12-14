// Keep-awake in the window (#1670): the indicator's state, and the battery
// level main cannot read for itself.
//
// MAIN DECIDES. It holds the OS request and pushes `{ active, sessions }`
// whenever that changes; this keeps the last answer for the status bar.
//
// THE BATTERY LEVEL is read here because Electron's main process has no charge
// level (only on-battery / on-mains), and Chromium's `navigator.getBattery()`
// does. Each change is reported to main, which decides whether to warn. Where
// there is no `getBattery`, or it fails, main is told "no level" once and there
// is no battery warning on that machine.
//
// Started lazily by the first reader (the status-bar item, which is always on
// screen), and never stopped: it is a fact about the app run.
//
// FAIL-OPEN: a missing bridge or a failed call leaves the indicator hidden.
// `globalThis`, not `window`, so a pure test of this module can run.
import type { KeepAwakeState } from '../../../shared/keep-awake';

interface KeepAwakeBridge {
  keepAwake?: () => Promise<KeepAwakeState>;
  onKeepAwake?: (cb: (s: KeepAwakeState) => void) => () => void;
  reportBattery?: (level: number | null) => Promise<boolean>;
}

/** What `navigator.getBattery()` resolves to, the parts read here. */
export interface BatteryLike {
  level: number;
  addEventListener(type: 'levelchange' | 'chargingchange', l: () => void): void;
}

const OFF: KeepAwakeState = { active: false, sessions: [] };

/** A pushed state, cleaned: anything malformed reads as "not active". */
export function keepAwakeStateOf(raw: unknown): KeepAwakeState {
  if (!raw || typeof raw !== 'object') return OFF;
  const r = raw as { active?: unknown; sessions?: unknown };
  if (r.active !== true) return OFF;
  const sessions = Array.isArray(r.sessions) ? r.sessions.filter((s): s is string => typeof s === 'string') : [];
  return { active: true, sessions };
}

/**
 * Read the battery and report every change. `report(null)` once when there is
 * no level to read here.
 */
export async function startBatterySensor(
  nav: { getBattery?: () => Promise<BatteryLike> } | undefined,
  report: (level: number | null) => void
): Promise<void> {
  const get = nav?.getBattery;
  if (typeof get !== 'function') {
    report(null);
    return;
  }
  try {
    const battery = await get.call(nav);
    const send = (): void => report(Number.isFinite(battery.level) ? battery.level : null);
    battery.addEventListener('levelchange', send);
    battery.addEventListener('chargingchange', send);
    send();
  } catch {
    report(null);
  }
}

let current: KeepAwakeState = OFF;
let started = false;
const listeners = new Set<() => void>();

function set(next: KeepAwakeState): void {
  current = next;
  for (const l of listeners) l();
}

function bridge(): KeepAwakeBridge | undefined {
  return (globalThis as { window?: { switchboard?: KeepAwakeBridge } }).window?.switchboard;
}

function start(): void {
  if (started) return;
  started = true;
  const api = bridge();
  if (!api) return;
  api.onKeepAwake?.((s) => set(keepAwakeStateOf(s)));
  void api
    .keepAwake?.()
    .then((s) => set(keepAwakeStateOf(s)))
    .catch(() => {});
  const nav = (globalThis as { navigator?: { getBattery?: () => Promise<BatteryLike> } }).navigator;
  void startBatterySensor(nav, (level) => {
    void api.reportBattery?.(level).catch(() => {});
  });
}

export function subscribeKeepAwake(l: () => void): () => void {
  start();
  listeners.add(l);
  return () => void listeners.delete(l);
}

export function getKeepAwake(): KeepAwakeState {
  return current;
}

/** Tests only. */
export function resetKeepAwakeForTests(state: KeepAwakeState = OFF): void {
  started = true;
  set(state);
}
