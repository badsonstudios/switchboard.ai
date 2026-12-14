// #1670: keep the computer awake while a session works, and warn once per
// discharge. Every test here uses a FAKE blocker and a FAKE power source: no
// test may take a real OS power blocker.
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  BATTERY_WARN_BELOW,
  KeepAwake,
  batteryStep,
  parseBatteryReading,
  shouldHold,
  workingSessions,
  type KeepAwakeState,
  type SessionLike,
  type WorkingSession,
} from './keep-awake';
import type { SessionStatus } from '../../shared/sessions';

const rec = (id: string, status: SessionStatus, exitCode: number | null = null): SessionLike => ({
  id,
  identity: { title: `title-${id}` },
  status,
  exitCode,
});

describe('workingSessions: the attention model own "working", no second notion', () => {
  it('counts a live session mid-turn', () => {
    expect(workingSessions([rec('a', 'working')], () => false)).toEqual([{ id: 'a', title: 'title-a' }]);
  });

  it('counts a session with something running in the background, whatever its status', () => {
    const bg = (id: string) => id === 'b';
    expect(workingSessions([rec('a', 'done'), rec('b', 'done'), rec('c', 'idle')], bg).map((w) => w.id)).toEqual(['b']);
  });

  it('does not count idle, done, waiting on the user, starting or crashed sessions', () => {
    const all: SessionStatus[] = ['starting', 'needs-input', 'needs-permission', 'idle', 'done', 'crashed'];
    expect(workingSessions(all.map((s, i) => rec(String(i), s)), () => false)).toEqual([]);
  });

  it('does not count a session whose process has exited', () => {
    expect(workingSessions([rec('a', 'working', 0)], () => true)).toEqual([]);
  });
});

describe('shouldHold: the setting, the power source and the working count', () => {
  const cases: Array<[boolean, boolean, number, boolean]> = [
    // enabled, onBattery, working → hold
    [true, false, 1, true],
    [true, false, 3, true],
    [true, false, 0, false],
    [true, true, 2, false],
    [false, false, 2, false],
    [false, true, 2, false],
  ];
  it.each(cases)('enabled=%s onBattery=%s working=%s → %s', (enabled, onBattery, working, hold) => {
    expect(shouldHold({ enabled, onBattery, working })).toBe(hold);
  });
});

describe('batteryStep: one warning per discharge', () => {
  const low = BATTERY_WARN_BELOW - 0.03;
  const on = { enabled: true, onBattery: true, working: 2, level: low };

  it('warns below the threshold on battery with sessions working, and disarms', () => {
    expect(batteryStep(true, on)).toEqual({ armed: false, warn: true });
  });

  it('does not warn twice in one discharge', () => {
    expect(batteryStep(false, { ...on, level: 0.05 })).toEqual({ armed: false, warn: false });
  });

  it('mains re-arms it', () => {
    expect(batteryStep(false, { ...on, onBattery: false })).toEqual({ armed: true, warn: false });
  });

  it('warns at 14%, not at exactly 15% or above', () => {
    expect(batteryStep(true, { ...on, level: 0.14 }).warn).toBe(true);
    expect(batteryStep(true, { ...on, level: 0.15 }).warn).toBe(false);
    expect(batteryStep(true, { ...on, level: 0.5 }).warn).toBe(false);
  });

  it('stays armed when nothing is working, the setting is off, or no level is known', () => {
    expect(batteryStep(true, { ...on, working: 0 })).toEqual({ armed: true, warn: false });
    expect(batteryStep(true, { ...on, enabled: false })).toEqual({ armed: true, warn: false });
    expect(batteryStep(true, { ...on, level: null })).toEqual({ armed: true, warn: false });
  });
});

describe('the words say the same threshold the rule uses', () => {
  it('the setting note and the manual name 15%, which is BATTERY_WARN_BELOW', () => {
    const percent = `${Math.round(BATTERY_WARN_BELOW * 100)}%`;
    const en = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'src/shared/i18n/locales/en.json'), 'utf8')) as {
      keepAwake: { note: string };
    };
    expect(en.keepAwake.note).toContain(percent);
    expect(fs.readFileSync(path.join(process.cwd(), 'docs/manual/30-keep-awake.md'), 'utf8')).toContain(percent);
  });
});

describe('parseBatteryReading: window input is untrusted', () => {
  it('takes a level from 0 to 1, or null for none', () => {
    expect(parseBatteryReading(0.42)).toEqual({ ok: true, level: 0.42 });
    expect(parseBatteryReading(0)).toEqual({ ok: true, level: 0 });
    expect(parseBatteryReading(1)).toEqual({ ok: true, level: 1 });
    expect(parseBatteryReading(null)).toEqual({ ok: true, level: null });
  });
  it('refuses anything else', () => {
    for (const bad of [-0.1, 1.5, NaN, Infinity, '0.5', undefined, {}, []]) expect(parseBatteryReading(bad)).toEqual({ ok: false });
  });
});

/** A fake world: a blocker that records, a power source the test flips. */
function world(opts: { working?: WorkingSession[]; enabled?: boolean; onBattery?: boolean } = {}) {
  const s = {
    working: opts.working ?? [],
    enabled: opts.enabled ?? true,
    onBattery: opts.onBattery ?? false,
    startThrows: false,
    stopThrows: false,
    powerThrows: false,
  };
  const live = new Set<number>();
  let nextId = 1;
  const calls: string[] = [];
  const warnings: Array<[number, number]> = [];
  const published: KeepAwakeState[] = [];
  const logs: string[] = [];
  const log = {
    debug: () => {},
    info: (m: string) => logs.push(`info ${m}`),
    warn: (m: string) => logs.push(`warn ${m}`),
    error: (m: string) => logs.push(`error ${m}`),
    child: () => log,
  };
  const ka = new KeepAwake({
    blocker: {
      start: () => {
        calls.push('start');
        if (s.startThrows) throw new Error('no blocker');
        const id = nextId++;
        live.add(id);
        return id;
      },
      stop: (id) => {
        calls.push(`stop ${id}`);
        if (s.stopThrows) throw new Error('no stop');
        live.delete(id);
      },
    },
    power: {
      onBattery: () => {
        if (s.powerThrows) throw new Error('no power monitor');
        return s.onBattery;
      },
    },
    enabled: () => s.enabled,
    working: () => s.working,
    warn: (p, n) => warnings.push([p, n]),
    publish: (st) => published.push(st),
    log,
  });
  return { s, ka, live, calls, warnings, published, logs };
}

const A: WorkingSession = { id: 'a', title: 'Alpha' };
const B: WorkingSession = { id: 'b', title: 'Beta' };

describe('KeepAwake: one blocker, held while the working count is above zero', () => {
  it('takes one blocker when a session starts working and releases it when none is', () => {
    const w = world();
    w.ka.refresh();
    expect(w.live.size).toBe(0);
    w.s.working = [A];
    w.ka.refresh();
    w.s.working = [A, B];
    w.ka.refresh();
    expect(w.calls).toEqual(['start']);
    expect(w.live.size).toBe(1);
    expect(w.ka.state()).toEqual({ active: true, sessions: ['Alpha', 'Beta'] });
    w.s.working = [];
    w.ka.refresh();
    expect(w.live.size).toBe(0);
    expect(w.ka.state()).toEqual({ active: false, sessions: [] });
  });

  it('publishes only when the indicator changes, naming the sessions', () => {
    const w = world({ working: [A] });
    w.ka.refresh();
    w.ka.refresh();
    w.s.working = [A, B];
    w.ka.refresh();
    w.s.working = [];
    w.ka.refresh();
    expect(w.published).toEqual([
      { active: true, sessions: ['Alpha'] },
      { active: true, sessions: ['Alpha', 'Beta'] },
      { active: false, sessions: [] },
    ]);
  });

  it('releases on battery and takes it again back on mains while sessions work', () => {
    const w = world({ working: [A] });
    w.ka.refresh();
    expect(w.live.size).toBe(1);
    w.s.onBattery = true;
    w.ka.refresh();
    expect(w.live.size).toBe(0);
    expect(w.ka.state().active).toBe(false);
    w.s.onBattery = false;
    w.ka.refresh();
    expect(w.live.size).toBe(1);
    expect(w.calls).toEqual(['start', 'stop 1', 'start']);
  });

  it('the one setting turns it off at once, and on again', () => {
    const w = world({ working: [A] });
    w.ka.refresh();
    w.s.enabled = false;
    w.ka.refresh();
    expect(w.live.size).toBe(0);
    expect(w.ka.state()).toEqual({ active: false, sessions: [] });
    w.s.enabled = true;
    w.ka.refresh();
    expect(w.live.size).toBe(1);
  });

  it('always releases on quit, and takes nothing after', () => {
    const w = world({ working: [A] });
    w.ka.refresh();
    w.ka.dispose();
    expect(w.live.size).toBe(0);
    w.ka.refresh();
    expect(w.live.size).toBe(0);
  });
});

describe('KeepAwake: the battery warning', () => {
  it('warns once per discharge, through the notify path, with the percent and the count', () => {
    const w = world({ working: [A, B, { id: 'c', title: 'Gamma' }], onBattery: true });
    w.ka.battery(0.2);
    expect(w.warnings).toEqual([]);
    w.ka.battery(0.12);
    w.ka.battery(0.1);
    w.ka.battery(0.05);
    expect(w.warnings).toEqual([[12, 3]]);
    // back on mains re-arms it; the next discharge may warn again
    w.s.onBattery = false;
    w.ka.refresh();
    w.s.onBattery = true;
    w.ka.battery(0.11);
    expect(w.warnings).toEqual([
      [12, 3],
      [11, 3],
    ]);
  });

  it('says nothing when the setting is off or nothing is working', () => {
    const off = world({ working: [A], onBattery: true, enabled: false });
    off.ka.battery(0.05);
    const idle = world({ onBattery: true });
    idle.ka.battery(0.05);
    expect([...off.warnings, ...idle.warnings]).toEqual([]);
  });

  it('with no level on this machine there is no warning, and that is logged once', () => {
    const w = world({ working: [A], onBattery: true });
    w.ka.battery(null);
    w.ka.battery(null);
    expect(w.warnings).toEqual([]);
    expect(w.logs.filter((l) => l.includes('no battery level'))).toHaveLength(1);
  });
});

describe('KeepAwake: fail open', () => {
  it('a blocker that will not start is logged once and shows no indicator', () => {
    const w = world({ working: [A] });
    w.s.startThrows = true;
    w.ka.refresh();
    w.ka.refresh();
    expect(w.ka.state().active).toBe(false);
    expect(w.logs.filter((l) => l.startsWith('warn'))).toHaveLength(1);
    w.s.startThrows = false;
    w.ka.refresh();
    expect(w.ka.state().active).toBe(true);
  });

  it('a blocker that will not stop is logged once and the state still says released', () => {
    const w = world({ working: [A] });
    w.ka.refresh();
    w.s.stopThrows = true;
    w.s.working = [];
    w.ka.refresh();
    expect(w.ka.state().active).toBe(false);
    expect(w.logs.filter((l) => l.startsWith('warn'))).toHaveLength(1);
  });

  it('a power source that throws reads as mains, logged once', () => {
    const w = world({ working: [A] });
    w.s.powerThrows = true;
    w.ka.refresh();
    w.ka.refresh();
    expect(w.ka.state().active).toBe(true);
    expect(w.logs.filter((l) => l.startsWith('warn'))).toHaveLength(1);
  });
});
