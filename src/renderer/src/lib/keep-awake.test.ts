// #1670: the window's half of keep-awake — what a pushed state is taken to
// mean, and how the battery level is read and reported.
import { describe, expect, it } from 'vitest';
import { keepAwakeStateOf, startBatterySensor, type BatteryLike } from './keep-awake';

describe('keepAwakeStateOf: a malformed push reads as "not active"', () => {
  it('keeps an active state and its session names', () => {
    expect(keepAwakeStateOf({ active: true, sessions: ['Alpha', 'Beta'] })).toEqual({
      active: true,
      sessions: ['Alpha', 'Beta'],
    });
  });
  it('drops anything that is not a name', () => {
    expect(keepAwakeStateOf({ active: true, sessions: ['Alpha', 3, null] })).toEqual({ active: true, sessions: ['Alpha'] });
  });
  it('anything else is off', () => {
    for (const raw of [null, undefined, 'x', {}, { active: 'yes' }, { active: false, sessions: ['A'] }])
      expect(keepAwakeStateOf(raw)).toEqual({ active: false, sessions: [] });
  });
});

function fakeBattery(level: number) {
  const handlers = new Map<string, () => void>();
  const b: BatteryLike & { fire(type: string): void } = {
    level,
    addEventListener: (type, l) => void handlers.set(type, l),
    fire: (type) => handlers.get(type)?.(),
  };
  return b;
}

describe('startBatterySensor', () => {
  it('reports the level at once and on every change', async () => {
    const seen: Array<number | null> = [];
    const b = fakeBattery(0.5);
    await startBatterySensor({ getBattery: () => Promise.resolve(b) }, (l) => seen.push(l));
    b.level = 0.14;
    b.fire('levelchange');
    b.fire('chargingchange');
    expect(seen).toEqual([0.5, 0.14, 0.14]);
  });

  it('no getBattery here: says "no level" once', async () => {
    const seen: Array<number | null> = [];
    await startBatterySensor({}, (l) => seen.push(l));
    await startBatterySensor(undefined, (l) => seen.push(l));
    expect(seen).toEqual([null, null]);
  });

  it('a getBattery that fails: says "no level"', async () => {
    const seen: Array<number | null> = [];
    await startBatterySensor({ getBattery: () => Promise.reject(new Error('blocked')) }, (l) => seen.push(l));
    expect(seen).toEqual([null]);
  });
});
