// The modes of a session a PM started on another AI than Claude (issue 2430).
import { describe, expect, it } from 'vitest';
import type { AutonomyMode } from '../../shared/sessions';
import type { Logger } from '../log/logger';
import { CODEX_STARTED_MODE_MAP } from '../providers/codex/codex-provider';
import { StartedModes, type StartedModesDeps } from './started-modes';

const log = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } as unknown as Logger;
const MODES: AutonomyMode[] = ['plan', 'ask', 'auto-edit', 'full-auto'];

function world(over: Partial<StartedModesDeps> = {}) {
  const live: Record<string, AutonomyMode> = {};
  const stored: Record<string, AutonomyMode> = {};
  const set: [string, AutonomyMode][] = [];
  const m = new StartedModes({
    cards: () => [
      { cardId: 'w1', pmCard: 'pm' },
      { cardId: 'w2', pmCard: 'pm' },
      { cardId: 'w3', pmCard: 'other-pm' },
    ],
    liveIdFor: (c) => (live[c] ? c : null),
    modeOf: (id) => live[id] ?? null,
    storedMode: (c) => stored[c],
    set: (c, mode) => {
      set.push([c, mode]);
      live[c] = mode;
    },
    table: (ai) => (ai === 'codex' ? CODEX_STARTED_MODE_MAP : undefined),
    log,
    ...over,
  });
  return { m, live, stored, set };
}

describe('what a session may be started in', () => {
  it('every mode of an AI with a table, and full-auto alone on one without', () => {
    const { m } = world();
    expect(MODES.filter((x) => m.allows('codex', x))).toEqual(MODES);
    expect(MODES.filter((x) => m.allows('my-own', x))).toEqual(['full-auto']);
  });

  it('never more than its PM has now, and ask at most when that cannot be read', () => {
    const w = world();
    w.live.pm = 'auto-edit';
    expect(MODES.map((x) => w.m.cap('pm', x))).toEqual(['plan', 'ask', 'auto-edit', 'auto-edit']);
    delete w.live.pm;
    expect(w.m.cap('pm', 'full-auto')).toBe('ask');
    // not running: what it starts in next
    w.stored.pm = 'full-auto';
    expect(w.m.cap('pm', 'full-auto')).toBe('full-auto');
    expect(w.m.cap('pm', undefined)).toBe('ask');
    const broken = world({ liveIdFor: () => { throw new Error('boom'); } });
    expect(broken.m.cap('pm', 'full-auto')).toBe('ask');
  });
});

describe('when the PM changes its mode', () => {
  it('its running workers follow it down, and nobody else’s do', () => {
    const w = world();
    Object.assign(w.live, { pm: 'ask', w1: 'full-auto', w2: 'plan', w3: 'full-auto' });
    w.m.moved('pm');
    expect(w.set).toEqual([['w1', 'ask']]);
  });

  it('one that takes a mode only at its start is given it for then, once (issue 2345)', () => {
    const w = world({ cards: () => [{ cardId: 'w1', pmCard: 'pm', atStart: true }] });
    Object.assign(w.live, { pm: 'ask', w1: 'full-auto' });
    // what it runs in does not change; what it starts in next does
    w.m = new StartedModes({
      cards: () => [{ cardId: 'w1', pmCard: 'pm', atStart: true }],
      liveIdFor: (c) => (w.live[c] ? c : null),
      modeOf: (id) => w.live[id] ?? null,
      storedMode: (c) => w.stored[c],
      set: (c, mode) => {
        w.set.push([c, mode]);
        w.stored[c] = mode;
      },
      table: () => undefined,
      log,
    });
    w.m.moved('pm');
    w.m.moved('pm');
    expect(w.set).toEqual([['w1', 'ask']]);
  });

  it('one that takes a mode only at its start is said to go on in the one it has (issue 2345)', () => {
    const stays: [string, AutonomyMode][] = [];
    const w = world({ cards: () => [{ cardId: 'w1', pmCard: 'pm', atStart: true }, { cardId: 'w2', pmCard: 'pm' }], stays: (id, m) => void stays.push([id, m]) });
    Object.assign(w.live, { pm: 'ask', w1: 'full-auto', w2: 'full-auto' });
    w.m.moved('pm');
    expect(w.set).toEqual([['w1', 'ask'], ['w2', 'ask']]);
    expect(stays).toEqual([['w1', 'full-auto']]);
  });

  it('a mode picked for a PM that runs counts at once; for one that does not, at its start (issue 2345)', () => {
    const w = world();
    Object.assign(w.live, { pm: 'ask', w1: 'full-auto' });
    w.m.picked('pm');
    expect(w.set).toEqual([['w1', 'ask']]);
    const off = world();
    off.live.w1 = 'full-auto';
    off.stored.pm = 'ask';
    off.m.picked('pm');
    expect(off.set).toEqual([]);
    expect(() => world({ liveIdFor: () => { throw new Error('boom'); } }).m.picked('pm')).not.toThrow();
  });

  it('they do not follow it up, and one that is not running is left for its start', () => {
    const w = world();
    Object.assign(w.live, { pm: 'full-auto', w1: 'ask' });
    w.m.moved('pm');
    w.live.pm = 'plan';
    delete w.live.w1;
    w.m.moved('pm');
    expect(w.set).toEqual([]);
  });
});
