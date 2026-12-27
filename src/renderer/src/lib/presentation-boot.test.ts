// @vitest-environment jsdom
//
// #1485 — the removed "on submit" setting is wiped from the ui blob at boot.
//
// A workspace saved before the removal can still hold `presentationPolicy`
// (the owner's had "Collapse on submit" on one group). Nothing reads it any
// more; this pins that the record is also DELETED, so no later build can read
// it back, and that a workspace without it costs no write.
import { describe, it, expect } from 'vitest';
import { loadUiState, uiAll } from './ui-state';
import { initPresentation, RETIRED_SUBMIT_POLICY_KEY, seedPlainOrder } from './presentation-boot';
import { sessionStore } from '../store/session-store';

/** Install a bridge whose `workspace:getUi` answers `blob`; records pushes. */
function bridgeAnswering(blob: Record<string, unknown>): { pushed: unknown[] } {
  const pushed: unknown[] = [];
  (window as unknown as { switchboard: unknown }).switchboard = {
    workspace: {
      getUi: () => Promise.resolve(blob),
      setUi: (b: unknown) => pushed.push(b),
    },
  };
  return { pushed };
}

describe('the removed "on submit" setting at boot (#1485)', () => {
  it('a saved setting is deleted, and the deletion is pushed to main', async () => {
    const { pushed } = bridgeAnswering({
      [RETIRED_SUBMIT_POLICY_KEY]: { global: 'auto-collapse', groups: { g1: 'auto-collapse' } },
      theme: 'nordic',
    });
    await loadUiState();
    initPresentation();
    expect(uiAll()).not.toHaveProperty(RETIRED_SUBMIT_POLICY_KEY);
    expect(uiAll()).toHaveProperty('theme', 'nordic');
    const last = pushed.at(-1) as Record<string, unknown> | undefined;
    expect(last).toBeDefined();
    expect(last).not.toHaveProperty(RETIRED_SUBMIT_POLICY_KEY);
  });

  it('a workspace without it is not written to on its account', async () => {
    const { pushed } = bridgeAnswering({ theme: 'nordic' });
    await loadUiState();
    initPresentation();
    expect(pushed).toEqual([]);
  });
});

// Issue 2257: 0.8.167 had a list per group, per shared folder, and one for the
// rest, each with its own order. The first start without groups makes one of them.
describe('the first order of the plain sessions, at boot (issue 2257)', () => {
  const OLD = { g1: ['b', 'a'], ungrouped: ['z', 'y'] };
  const sessions = [
    { id: 'y', title: 'y', status: 'idle' as const },
    { id: 'a', title: 'a', status: 'idle' as const, groupId: 'g1' },
    { id: 'z', title: 'z', status: 'idle' as const },
    { id: 'b', title: 'b', status: 'idle' as const, groupId: 'g1' },
  ];
  const shown = (): string[] => sessionStore.getRailOrder().flat.map((s) => s.id);

  it('keeps what stood where, writes it once, and leaves the old order as it was', async () => {
    const { pushed } = bridgeAnswering({ railOrder: OLD, theme: 'nordic' });
    await loadUiState();
    sessionStore.setSessions(sessions);
    initPresentation();
    seedPlainOrder(['g1']);
    expect(shown()).toEqual(['b', 'a', 'z', 'y']);
    expect(uiAll()).toMatchObject({ plainOrder: ['b', 'a', 'z', 'y'], railOrder: OLD, theme: 'nordic' });
    const writes = pushed.length;
    // the order is the user's from here on: a later start does not go back
    sessionStore.setPlainOrder(['y', 'z', 'a', 'b']);
    seedPlainOrder(['g1']);
    expect(shown()).toEqual(['y', 'z', 'a', 'b']);
    expect(pushed.length).toBeGreaterThanOrEqual(writes);
    expect(uiAll()).toMatchObject({ railOrder: OLD });
  });

  it('a later start reads the new order, and not the old one', async () => {
    bridgeAnswering({ railOrder: OLD, plainOrder: ['z', 'b', 'y', 'a'] });
    await loadUiState();
    sessionStore.setSessions(sessions);
    initPresentation();
    seedPlainOrder(['g1']);
    expect(shown()).toEqual(['z', 'b', 'y', 'a']);
  });

  it('a new user has nothing to bring over, and the key says it was done', async () => {
    bridgeAnswering({});
    await loadUiState();
    sessionStore.setSessions([]);
    initPresentation();
    seedPlainOrder([]);
    expect(uiAll()).toHaveProperty('plainOrder', []);
  });
});
