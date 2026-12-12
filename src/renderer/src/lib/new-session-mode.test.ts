// Settings ▸ Sessions ▸ New sessions start in (#1804): what is offered, how a
// stored value is read, where it is kept, and which new cards follow it.
import { describe, it, expect, beforeEach, vi } from 'vitest';

const stored = new Map<string, unknown>();
vi.mock('./ui-state', () => ({
  uiGet: (key: string, fallback: unknown) => (stored.has(key) ? stored.get(key) : fallback),
  uiSet: (key: string, value: unknown) => stored.set(key, value),
}));

import {
  NEW_SESSION_MODE_KEY,
  NEW_SESSION_MODES,
  followsNewSessionMode,
  getNewSessionMode,
  initNewSessionMode,
  newSessionModeOf,
  setNewSessionMode,
} from './new-session-mode';
import { AUTONOMIES } from './autonomy';

beforeEach(() => {
  stored.clear();
  initNewSessionMode();
});

describe('what is offered', () => {
  it('is ask, plan and auto-edit, in the chip menu`s order, and never full-auto', () => {
    expect(NEW_SESSION_MODES).toEqual(['ask', 'plan', 'auto-edit']);
    expect(NEW_SESSION_MODES).not.toContain('full-auto');
    // the chip menu's order, so the two lists read the same way down
    expect(NEW_SESSION_MODES).toEqual(AUTONOMIES.filter((m) => NEW_SESSION_MODES.includes(m)));
  });
});

describe('reading a stored value', () => {
  it('a fresh profile starts new sessions at ask', () => {
    expect(getNewSessionMode()).toBe('ask');
  });

  it('reads each offered mode back as itself', () => {
    for (const m of NEW_SESSION_MODES) expect(newSessionModeOf(m)).toBe(m);
  });

  it('reads garbage, a missing value and full-auto as ask (fail-open to the safe default)', () => {
    for (const junk of [undefined, null, '', 'yolo', 'Plan', 'bypassPermissions', 7, {}, 'full-auto']) {
      expect(newSessionModeOf(junk)).toBe('ask');
    }
  });

  it('garbage in the stored key reads as ask at boot', () => {
    stored.set(NEW_SESSION_MODE_KEY, 'yolo');
    initNewSessionMode();
    expect(getNewSessionMode()).toBe('ask');
    stored.set(NEW_SESSION_MODE_KEY, 'full-auto');
    initNewSessionMode();
    expect(getNewSessionMode()).toBe('ask');
  });

  it('a stored choice survives a relaunch', () => {
    stored.set(NEW_SESSION_MODE_KEY, 'plan');
    initNewSessionMode();
    expect(getNewSessionMode()).toBe('plan');
  });

  it('ignores the `autonomy` key the removed title-bar chip wrote (#1434)', () => {
    stored.set('autonomy', 'plan');
    initNewSessionMode();
    expect(getNewSessionMode()).toBe('ask');
    expect(NEW_SESSION_MODE_KEY).not.toBe('autonomy');
  });
});

describe('writing it', () => {
  it('stores the choice under the new key, and nothing under the old one', () => {
    setNewSessionMode('auto-edit');
    expect(getNewSessionMode()).toBe('auto-edit');
    expect(stored.get(NEW_SESSION_MODE_KEY)).toBe('auto-edit');
    expect(stored.has('autonomy')).toBe(false);
  });

  it('ignores a value it does not offer, rather than overwriting a real choice with ask', () => {
    setNewSessionMode('plan');
    for (const bad of ['full-auto', 'yolo', undefined, 3]) setNewSessionMode(bad);
    expect(getNewSessionMode()).toBe('plan');
    expect(stored.get(NEW_SESSION_MODE_KEY)).toBe('plan');
  });
});

describe('which new cards follow it', () => {
  it('a plain new session does', () => {
    expect(followsNewSessionMode({})).toBe(true);
  });

  it.each([
    ['a conversation opened from history', { resumeConversationId: 'conv-1' }],
    ['a Fork', { forkFrom: { sourceSessionId: 's', sourceFolder: 'f' } }],
    ['a dispatched session', { dispatchId: 'd-1' }],
    ['a session another session started', { startId: 'st-1' }],
    ['a Duplicate', { duplicate: true }],
  ])('%s does not', (_name, opts) => {
    expect(followsNewSessionMode(opts)).toBe(false);
  });
});
